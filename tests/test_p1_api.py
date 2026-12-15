"""Offline P1 HTTP and contract checks. Never import the production application."""
import ast
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import re
import subprocess

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app import p1_router as api

ROOT = Path(__file__).resolve().parents[1]
PREFIX = "/api/p1"
PROJECTS = PREFIX + "/studio/projects"
A = PROJECTS + "/alpha"
FLOW = PREFIX + "/flow/bots"
STUDIO = A + "/bots"
GROUPS = A + "/groups"
BOT = {"id": "sky", "name": "天空"}
ZERO = "0" * 64


@pytest.fixture
def client(tmp_path, monkeypatch):
    data = tmp_path / "data"
    work = tmp_path / "work"
    work.mkdir()
    monkeypatch.setenv("SKYBOT_P1_DATA_ROOT", str(data))
    monkeypatch.setenv("SKYBOT_P1_WORKSPACE_BASE", str(work))
    app = FastAPI()
    app.include_router(api.router)
    app.dependency_overrides[api.get_data_root] = lambda: data
    app.dependency_overrides[api.get_workspace_base] = lambda: work
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def test_flow_legacy_and_invalid_neighbors(client, tmp_path):
    root = tmp_path / "data" / "personal" / "bots"
    for key, fields in {
        "sky": {}, "partial": {"scope": "personal"}, "nullable": {"project_id": None},
        "foreign": {"project_id": "alpha"}, "studio": {"scope": "project"},
        "invalid": {"scope": None}, "wrong": {"id": "sky"},
    }.items():
        home = root / key
        home.mkdir(parents=True)
        (home / "bot.json").write_bytes(json.dumps({**BOT, "id": key, **fields}).encode())
    (root / "broken").mkdir()
    (root / "broken" / "bot.json").write_bytes(b"{")
    legacy = root / "sky" / "bot.json"
    raw = legacy.read_bytes()
    assert ok(client.get(FLOW)) == {"ids": ["nullable", "partial", "sky"]}
    view = ok(client.get(FLOW + "/sky"))
    assert view["scope"] == "personal" and view["project_id"] is None
    assert view["etag"] == hashlib.sha256(raw).hexdigest()
    assert legacy.read_bytes() == raw
    for key in ("foreign", "studio", "invalid", "wrong", "broken"):
        failure(client.get(FLOW + "/" + key), 403, "ownership_error")


def project(tmp_path, pid="alpha"):
    return {"project_id": pid, "name": "示例", "workspace_root": str(tmp_path / "work"),
            "permission_mode": "accept-edits"}


def ok(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def failure(response, status, code):
    body = ok(response, status)
    assert body["code"] == code and body["message"]
    fields = {"code", "message"}
    if status == 409:
        fields.update(("expected_etag", "latest_etag"))
    assert set(body) == fields
    return body


def edit(view, **changes):
    keys = {"etag", "id", "project_id", "scope", "group_id"}
    return {**{k: v for k, v in view.items() if k not in keys},
            "expected_etag": view["etag"], **changes}


def test_studio(client, tmp_path):
    initial = project(tmp_path)
    p = ok(client.post(PROJECTS, json=initial), 201)
    assert p["default_manager_bot"] is None
    assert ok(client.get(A)) == p
    assert ok(client.get(PROJECTS)) == {"ids": ["alpha"]}
    conflict = failure(client.post(PROJECTS, json=initial), 409, "version_conflict")
    assert conflict["expected_etag"] is None and conflict["latest_etag"] == p["etag"]
    ok(client.post(STUDIO, json=BOT))
    change = edit(p, default_manager_bot="sky")
    updated = ok(client.put(A, json=change))
    assert updated["default_manager_bot"] == "sky"
    failure(client.put(A, json=change), 409, "version_conflict")
    body = {"name": "研发", "group_id": "team", "bot_ids": ["sky"]}
    group = ok(client.post(GROUPS, json=body), 201)
    failure(client.post(GROUPS, json=body), 409, "version_conflict")
    assert ok(client.get(GROUPS)) == {"ids": ["team"]}
    path = GROUPS + "/team"
    assert ok(client.get(path)) == group
    change = edit(group, name="设计")
    assert ok(client.put(path, json=change))["name"] == "设计"
    failure(client.put(path, json=change), 409, "version_conflict")


@pytest.mark.parametrize("base", [FLOW, STUDIO])
def test_bot_and_text(client, tmp_path, base):
    ok(client.post(PROJECTS, json=project(tmp_path)), 201)
    bot = ok(client.post(base, json=BOT))
    assert bot["project_id"] == ("alpha" if base == STUDIO else None)
    assert ok(client.get(base)) == {"ids": ["sky"]}
    path = base + "/sky"
    assert ok(client.get(path)) == bot
    change = edit(bot, name="编辑", provider="openai_compat")
    updated = ok(client.put(path, json=change))
    failure(client.put(path, json=change), 409, "version_conflict")
    topics = path + "/memory/topics"
    assert ok(client.get(topics)) == {"topics": []}
    for suffix, seed in [("/soul", "# 天空\n"), ("/memory", ""), ("/memory/topics/经历", None)]:
        url = path + suffix
        if seed is None:
            failure(client.get(url), 404, "not_found")
            missing = failure(client.put(url, json={"content": "", "expected_etag": ZERO}),
                              409, "version_conflict")
            assert missing["latest_etag"] is None
            old = ok(client.put(url, json={"content": "", "expected_etag": None}))
        else:
            old = ok(client.get(url))
            assert old["content"] == seed
        change = edit(old, content="中文")
        new = ok(client.put(url, json=change))
        conflict = failure(client.put(url, json=edit(old)), 409, "version_conflict")
        assert conflict["expected_etag"] == old["etag"]
        assert conflict["latest_etag"] == new["etag"]
        failure(client.put(url, json={"content": "", "expected_etag": None}), 409, "version_conflict")
        assert ok(client.post(base, json=BOT)) == updated
        assert ok(client.get(url)) == new
    assert ok(client.get(topics)) == {"topics": ["经历"]}


def test_isolation(client, tmp_path):
    for pid in ("alpha", "beta"):
        ok(client.post(PROJECTS, json=project(tmp_path, pid)), 201)
    other = PROJECTS + "/beta/bots"
    for base in (FLOW, other):
        ok(client.post(base, json=BOT))
    failure(client.get(STUDIO + "/sky"), 404, "not_found")
    p = ok(client.get(A))
    group = {"group_id": "g", "name": "G", "bot_ids": ["sky"]}
    for member in ("sky", "missing"):
        failure(client.put(A, json=edit(p, default_manager_bot=member)), 403, "ownership_error")
        failure(client.post(GROUPS, json=dict(group, bot_ids=[member])), 403, "ownership_error")
    ok(client.post(STUDIO, json=BOT))
    g = ok(client.post(GROUPS, json=group), 201)
    failure(client.put(GROUPS + "/g", json=edit(g, bot_ids=["missing"])), 403, "ownership_error")
    url = STUDIO + "/sky/memory"
    ok(client.put(url, json=edit(ok(client.get(url)), content="独立")))
    for base in (FLOW, other):
        assert ok(client.get(base + "/sky/memory"))["content"] == ""


@pytest.mark.parametrize("key", ["../bad", "CON", "x.y", "C:tmp", "a" * 65, "a\\b"])
def test_bad_key(client, key):
    failure(client.post(FLOW, json=dict(BOT, id=key)), 400, "unsafe_path")
    assert ok(client.get(FLOW)) == {"ids": []}


def test_invalid(client, tmp_path):
    headers = {"content-type": "application/json"}
    failure(client.post(FLOW, content=b"\xff", headers=headers), 400, "invalid_request")
    failure(client.post(FLOW, content=b"{", headers=headers), 422, "invalid_request")
    for extra in ({"permission_level": "ask"}, {"permission_mode": "accept_edits"},
                  {"default_manager_bot": "sky"}):
        failure(client.post(PROJECTS, json={**project(tmp_path), **extra}), 422, "invalid_request")
    failure(client.post(STUDIO, json=BOT), 404, "not_found")
    failure(client.post(FLOW, json=dict(BOT, project_id="alpha")), 422, "invalid_request")
    bot = ok(client.post(FLOW, json=BOT))
    failure(client.put(FLOW + "/sky", json=edit(bot, scope="project")), 422, "invalid_request")
    url = FLOW + "/sky/memory"
    failure(client.put(url, json={"content": "x"}), 422, "invalid_request")
    failure(client.put(url, json=edit(ok(client.get(url)), content="\ufeffx")), 400, "invalid_value")
    failure(client.get(url + "/topics/CON"), 400, "unsafe_path")
    assert client.get(url + "/topics/a%2Fb").status_code == 404


def test_default_missing(client, tmp_path, monkeypatch):
    client.app.dependency_overrides.clear()
    monkeypatch.setattr(api, "ROOT", tmp_path)
    monkeypatch.delenv("SKYBOT_P1_WORKSPACE_BASE")
    monkeypatch.delenv("SKYBOT_P1_DATA_ROOT")
    base = tmp_path / "workspaces"
    monkeypatch.setenv("SKYBOT_P1_WORKSPACE_BASE", str(base))
    failure(client.get(FLOW), 503, "storage_not_configured")
    assert not base.exists()
    monkeypatch.delenv("SKYBOT_P1_WORKSPACE_BASE")
    monkeypatch.setenv("SKYBOT_P1_DATA_ROOT", str(base / "data"))
    failure(client.get(FLOW), 503, "storage_not_configured")
    assert not base.exists()
    monkeypatch.delenv("SKYBOT_P1_DATA_ROOT")
    with monkeypatch.context() as patch:
        def denied(*args, **kwargs):
            raise PermissionError()
        patch.setattr(Path, "mkdir", denied)
        failure(client.get(FLOW), 503, "storage_not_configured")
    assert not base.exists()
    assert ok(client.get(FLOW)) == {"ids": []}
    assert base.is_dir()
    assert ok(client.get(FLOW)) == {"ids": []}
    assert (tmp_path / "data").is_dir()
    monkeypatch.setenv("SKYBOT_P1_DATA_ROOT", "relative")
    failure(client.get(FLOW), 503, "storage_not_configured")


def test_create_workspace(client, tmp_path):
    target = tmp_path / "work" / "nested" / "new"
    body = dict(project(tmp_path), workspace_root=str(target))
    failure(client.post(PROJECTS, json=body), 400, "unsafe_path")
    body["auto_create_workspace"] = False
    failure(client.post(PROJECTS, json=body), 400, "unsafe_path")
    body["auto_create_workspace"] = "true"
    failure(client.post(PROJECTS, json=body), 422, "invalid_request")
    assert not target.parent.exists()
    body["auto_create_workspace"] = True
    result = ok(client.post(PROJECTS, json=body), 201)
    assert target.is_dir() and result["workspace_root"] == str(target.resolve())
    assert "auto_create_workspace" not in result
    assert "auto_create_workspace" not in (tmp_path / "data/projects/alpha/project.json").read_text(encoding="utf8")
    assert ok(client.get(A)) == result
    body["workspace_root"] = str(target / "duplicate")
    failure(client.post(PROJECTS, json=body), 409, "version_conflict")
    assert not (target / "duplicate").exists()


def test_workspace_preflight(client, tmp_path):
    client.app.dependency_overrides[api.get_workspace_base] = lambda: tmp_path
    new = tmp_path / "new"
    outside = tmp_path.parent / (tmp_path.name + "-outside")
    data = tmp_path / "data"
    for path in (new / ".." / "escape", new / "CON", outside, "relative", data / "bad", tmp_path):
        body = dict(project(tmp_path), workspace_root=str(path), auto_create_workspace=True)
        failure(client.post(PROJECTS, json=body), 400, "unsafe_path")
    assert not any(p.exists() for p in (new, outside, data / "bad", tmp_path / "escape"))


def test_roots(client, tmp_path, monkeypatch):
    client.app.dependency_overrides.clear()
    other = tmp_path / "work2"
    other.mkdir()
    allowed = tmp_path / "work"
    for bad in ("", "relative", str(tmp_path / "missing"), str(allowed) + os.pathsep):
        monkeypatch.setenv("SKYBOT_P1_WORKSPACE_BASE", bad)
        err = failure(client.get(FLOW), 503, "storage_not_configured")
        assert "SKYBOT_P1_WORKSPACE_BASE" in err["message"]
        assert not (tmp_path / "data").exists()
    monkeypatch.setenv("SKYBOT_P1_WORKSPACE_BASE", str(allowed))
    for path in (other, allowed / ".." / "work2", "C:relative", "relative"):
        failure(client.post(PROJECTS, json=dict(project(tmp_path), workspace_root=str(path))),
                400, "unsafe_path")
    data = tmp_path / "data"
    monkeypatch.setenv("SKYBOT_P1_WORKSPACE_BASE", os.pathsep.join(map(str, [allowed, other, data])))
    failure(client.post(PROJECTS, json=dict(project(tmp_path), workspace_root=str(data))),
            400, "unsafe_path")
    ok(client.post(PROJECTS, json=dict(project(tmp_path), workspace_root=str(other))), 201)


@pytest.mark.skipif(os.name != "nt", reason="Windows drives")
def test_other_drive(client, tmp_path, monkeypatch):
    other = next((Path(f"{letter}:/") for letter in "CDE"
                  if f"{letter}:" != tmp_path.drive.upper() and Path(f"{letter}:/").is_dir()), None)
    if other is None:
        pytest.skip("No second local drive")
    client.app.dependency_overrides.clear()
    monkeypatch.setenv("SKYBOT_P1_WORKSPACE_BASE", str(other))
    failure(client.post(PROJECTS, json=project(tmp_path)), 400, "unsafe_path")
    monkeypatch.setenv("SKYBOT_P1_WORKSPACE_BASE", f"{other};{tmp_path / 'work'}")
    ok(client.post(PROJECTS, json=project(tmp_path)), 201)


@pytest.mark.skipif(os.name != "nt", reason="Windows junction")
def test_junction(client, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    sentinel = outside / "sentinel"
    sentinel.write_bytes(b"safe")
    link = tmp_path / "work" / "alias"
    subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", str(link), str(outside)], check=True)
    try:
        failure(client.post(PROJECTS, json=dict(project(tmp_path), workspace_root=str(link))),
                400, "unsafe_path")
        body = dict(project(tmp_path), workspace_root=str(link / "new"), auto_create_workspace=True)
        failure(client.post(PROJECTS, json=body), 400, "unsafe_path")
        assert not (outside / "new").exists()
        assert sentinel.read_bytes() == b"safe"
    finally:
        link.rmdir()


def test_race(client):
    ok(client.post(FLOW, json=BOT))
    url = FLOW + "/sky/soul"
    old = ok(client.get(url))
    with ThreadPoolExecutor(2) as pool:
        responses = list(pool.map(lambda s: client.put(url, json=edit(old, content=s)), ["a", "b"]))
    win, lost = sorted(responses, key=lambda r: r.status_code)
    assert ok(win) == ok(client.get(url))
    assert failure(lost, 409, "version_conflict")["latest_etag"] == win.json()["etag"]


def test_internal(client, monkeypatch):
    def broken(self):
        raise OSError("private")

    monkeypatch.setattr(api.SpaceStore, "list_projects", broken)
    body = failure(client.get(PROJECTS), 500, "internal_error")
    assert "private" not in body["message"]


def test_mount():
    tree = ast.parse((ROOT / "app/main.py").read_text(encoding="utf-8-sig"))
    calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)]
    includes = [n for n in calls if n.func.attr == "include_router"]
    assert len(includes) == 1 and ast.unparse(includes[0]) == "app.include_router(p1_router)"
    assert includes[0].lineno < min(n.lineno for n in calls if n.func.attr == "mount")
    routes = [(n.func.attr, n.args[0].value) for n in calls if isinstance(n.func.value, ast.Name)
              and n.func.value.id == "app" and n.args and isinstance(n.args[0], ast.Constant)]
    legacy = [("get", "/bots"), ("get", "/projects"), ("get", "/groups"), ("post", "/chat/stream")]
    assert [route for route in routes if route in legacy] == legacy


def test_contract(client):
    paths = client.app.openapi()["paths"]
    doc = (ROOT / "docs/p1-api-contract.md").read_text(encoding="utf-8")
    rows = re.findall(r"^\| (GET|POST|PUT) \| (\S+) \| (\S+) \| (\d+) (\w+) \|", doc, re.M)
    actual = []
    for path, methods in paths.items():
        for method, op in methods.items():
            assert all(p["in"] == "path" for p in op.get("parameters", []))
            responses = op["responses"]
            for status in ["400", "403", "404", "409", "422", "500", "503"]:
                schema = responses[status]["content"]["application/json"]["schema"]
                assert schema["$ref"].endswith("/ConflictBody" if status == "409" else "/ErrorBody")
            status = "201" if "201" in responses else "200"
            response = responses[status]["content"]["application/json"]["schema"]["$ref"]
            request = op.get("requestBody")
            name = request["content"]["application/json"]["schema"]["$ref"].split("/")[-1] if request else "-"
            actual.append((method.upper(), path, name, status, response.split("/")[-1]))
    assert len(actual) == 30 and sorted(rows) == sorted(actual)
