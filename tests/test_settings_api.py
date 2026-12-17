"""WO-05 offline checks. No application startup or vault dependencies."""
import json
from datetime import datetime, timedelta, timezone

from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
import pytest

from app import p1_router, settings_router
from app.settings_usage import record_done

ROOT = "/api/p1/settings"
PROVIDERS = ROOT + "/providers"
USAGE = "/api/p1/usage"
KEY = "fake-only-1234"
ENTRY = dict(id="one", name="One", api_key=KEY, base_url="https://example.invalid/v1",
             models=["first"], enabled=True)


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(p1_router, "ROOT", tmp_path)
    monkeypatch.delenv("SKYBOT_P1_WORKSPACE_BASE", raising=False)
    monkeypatch.setenv("SKYBOT_P1_DATA_ROOT", str(tmp_path / "data"))
    app = FastAPI()
    app.include_router(settings_router.router)
    with TestClient(app) as client:
        yield client


def test_settings(client, tmp_path, monkeypatch):
    work = tmp_path / "workspaces"
    assert not work.exists()
    initial = client.get(ROOT).json()
    assert work.is_dir() and initial["appearance"]["show_dynamic_island"] is True
    path = tmp_path / "data/settings/global.json"
    assert json.loads(path.read_bytes()) == initial
    initial["spaces"]["studio"]["workspace_base"] = "ignored"
    initial["plugins"]["connectors"]["one"] = True
    initial["agents"]["items"] = [{"id": "one", "thinking": True}]
    assert client.put(ROOT, json=initial).status_code == 200
    updated = client.put(ROOT, json={"plugins": {"connectors": {"two": False}},
                                     "appearance": {"language": "ja"}}).json()
    assert updated["plugins"]["connectors"] == {"one": True, "two": False}
    assert updated["agents"]["items"][0]["enabled"]
    assert updated["spaces"]["studio"]["workspace_base"] == str(work)
    assert updated["appearance"]["language"] == "ja"
    assert client.put(ROOT, json={"appearance": {"language": "invalid"}}).status_code == 422
    assert client.get(ROOT).json() == updated
    monkeypatch.setenv("SKYBOT_P1_WORKSPACE_BASE", str(tmp_path / "missing"))
    assert client.get(ROOT).status_code == 503
    assert not (tmp_path / "missing").exists()


def test_providers(client, tmp_path):
    url = PROVIDERS + "/one"
    assert client.get(PROVIDERS).json() == []
    created = client.post(PROVIDERS, json=ENTRY)
    assert created.status_code == 201 and KEY not in created.text
    assert created.json()["api_key"] == "sk-****1234"
    assert client.post(PROVIDERS, json=ENTRY).status_code == 409
    assert client.get(PROVIDERS).json() == [created.json()]
    assert client.post(PROVIDERS, json={**created.json(), "id": "copy"}).status_code == 422
    updated = client.put(url, json={**created.json(), "enabled": False})
    assert updated.json()["enabled"] is False and KEY not in updated.text
    assert client.put(url, json={"base_url": "https://other.invalid"}).status_code == 422
    assert client.put(url, json={"id": "change"}).status_code == 422
    path = tmp_path / "data/settings/providers.json"
    assert json.loads(path.read_bytes())[0]["api_key"] == KEY
    assert client.put(url, json={"api_key": "abc"}).json()["api_key"] == "****"
    assert client.delete(url).json() == {"deleted": True}
    assert client.delete(url).status_code == client.put(url, json={}).status_code == 404
    assert client.get(PROVIDERS).json() == []


def test_failed_save_keeps_original(client, monkeypatch):
    original = client.get(ROOT).json()

    def fail(*args):
        raise PermissionError("injected")

    monkeypatch.setattr(settings_router.os, "replace", fail)
    response = client.put(ROOT, json={"appearance": {"theme": "changed"}})
    assert response.status_code == 500 and "injected" not in response.text
    assert client.get(ROOT).json() == original


def test_combined_routes(client):
    paths = client.app.openapi()["paths"]
    new_routes = {
        "sessions": {"get", "post"},
        "sessions/{session_id}": {"patch", "delete"},
        "sessions/{session_id}/messages": {"get"},
        "shell-state": {"get", "put"}, "search": {"get"}, "tasks": {"get", "post"},
        "tasks/from-message": {"post"}, "tasks/{task_id}": {"patch"},
        "library": {"get"}, "library/mounts": {"post"},
        "library/mounts/{mount_id}/reindex": {"post"}, "library/upload": {"post"},
    }
    for path, methods in new_routes.items():
        assert set(paths["/api/p1/" + path]) == methods
    bot_paths = ("flow/bots/{bot_id}", "studio/projects/{project_id}/bots/{bot_id}")
    for base in bot_paths:
        for suffix in ("", "/memory/topics/{topic}"):
            assert set(paths["/api/p1/" + base + suffix]) == {"get", "put", "delete"}
    assert sum(len(ops) for ops in paths.values()) == 38 + sum(map(len, new_routes.values())) + 4
    assert set(paths[ROOT]) == {"get", "put"}
    assert set(paths[PROVIDERS + "/{provider_id}"]) == {"put", "delete"}


@pytest.mark.parametrize("url", ["file:///invalid", "https://user:secret@example.invalid",
                                 "https://example.invalid?secret", "https://example.invalid#secret"])
def test_invalid_endpoint(client, url):
    for path, payload in [(PROVIDERS, ENTRY), (PROVIDERS + "/scan", {"api_key": KEY})]:
        response = client.post(path, json={**payload, "base_url": url})
        assert response.status_code == 422 and KEY not in response.text and "secret" not in response.text


@pytest.mark.parametrize("case,status", [("ok", 200), ("redirect", 502), ("error", 502),
                                        ("echo", 502), ("timeout", 504), ("invalid", 502)])
def test_scan(client, monkeypatch, case, status):
    requests = []

    def handler(request):
        requests.append(request)
        if case == "redirect":
            return httpx.Response(307, headers={"Location": "https://other.invalid"})
        if case == "timeout":
            raise httpx.ReadTimeout(KEY)
        if case == "error":
            return httpx.Response(401, text=KEY)
        if case == "invalid":
            return httpx.Response(200, text=KEY)
        return httpx.Response(200, json={"data": [{"id": KEY if case == "echo" else "first"}]})

    original = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient",
                        lambda **kw: original(transport=httpx.MockTransport(handler), **kw))
    response = client.post(PROVIDERS + "/scan", json={"base_url": ENTRY["base_url"] + "/", "api_key": KEY})
    assert len(requests) == 1 and requests[0].url == ENTRY["base_url"] + "/models"
    assert requests[0].headers["authorization"] == "Bearer " + KEY
    assert response.status_code == status and KEY not in response.text
    if status == 200:
        assert response.json() == {"models": ["first"]}
    else:
        assert set(response.json()) == {"code", "message"}


@pytest.mark.parametrize("n", [1, 7, 30, 90])
def test_zero_usage(client, n):
    data = client.get(USAGE, params={"range": f"{n}d"}).json()
    assert len(data["daily_series"]) == n and not any(data["summary"].values())
    assert data["recent_calls"] == data["by_agent"] == []
    assert client.get(USAGE + "?range=2d").status_code == 422


def test_usage(client, tmp_path):
    path = tmp_path / "data/settings/usage_log.jsonl"
    record_done({"type": "error"}, "one", "a")
    assert not path.exists()
    for agent, model, amount in [("one", "a", 10), ("one", "a", 10), ("two", "b", 30)]:
        record_done(dict(type="done", answer="private", context_used_tokens=amount,
                         cache_read_tokens=2, uncached_input_tokens=6), agent, model)
    assert b"private" not in path.read_bytes()
    old = json.loads(path.read_bytes().splitlines()[0])
    old["timestamp"] = (datetime.now(timezone.utc) - timedelta(days=9)).isoformat()
    with path.open("ab") as stream:
        stream.write(json.dumps(old).encode() + b"\nbroken\n")
    data = client.get(USAGE).json()
    assert data["summary"] == dict(total_tokens=50, request_count=3, cache_hit_rate=.25, estimated_cost=0)
    assert data["recent_calls"][0]["model_id"] == "b"
    assert data["by_agent"][0] == dict(agent_id="two", total_tokens=30, share=.6)
    assert data["daily_series"][-2]["request_count"] == 2
    assert client.get(USAGE + "?range=30d").json()["summary"]["total_tokens"] == 60
    record_done({"type": "done"}, "one", "a", path)  # file cannot serve as data root
