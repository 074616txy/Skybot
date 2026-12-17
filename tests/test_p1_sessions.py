import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import settings_router
from app.core.session_manager import SessionManager
from app.memory.session_store import SessionStore
from app.stream_session import StreamLease

FLOW = dict(workspace_mode="flow", bot_id="sky")
STUDIO = dict(workspace_mode="studio", project_id="alpha", bot_id="sky")
PROJECT = "studio/projects/alpha"


@pytest.fixture
def client(tmp_path, monkeypatch):
    work = tmp_path / "work"
    work.mkdir()
    monkeypatch.setenv("SKYBOT_P1_DATA_ROOT", str(tmp_path / "data"))
    monkeypatch.setenv("SKYBOT_P1_WORKSPACE_BASE", str(work))
    app = FastAPI()
    app.state.stream_sessions = SessionManager(store=SessionStore(tmp_path / "sessions"))
    app.include_router(settings_router.router)
    with TestClient(app, base_url="http://testserver/api/p1/") as c:
        for pid in ["alpha", "beta"]:
            fields = dict(project_id=pid, name=pid, workspace_root=str(work), permission_mode="ask")
            assert c.post("studio/projects", json=fields).status_code == 201
        for base in ["flow", PROJECT, "studio/projects/beta"]:
            assert c.post(base + "/bots", json=dict(id="sky", name="Sky")).status_code == 200
        yield c


def create(c, scope=FLOW):
    response = c.post("sessions", json=scope)
    assert response.status_code == 201, response.text
    assert response.headers["etag"] == '"1"'
    return "sessions/" + response.json()["session_id"]


def test_lifecycle(client):
    c = client
    first, second = create(c), create(c)
    assert first != second
    assert len(c.get("sessions", params=FLOW).json()["items"]) == 2
    assert c.get("sessions", params=dict(FLOW, bot_id="other")).json()["items"] == []
    assert c.get("sessions", params=dict(FLOW, project_id="alpha")).status_code == 422
    assert c.post("sessions", json=dict(workspace_mode="studio", bot_id="sky")).status_code == 422
    for scope in [STUDIO, dict(FLOW, bot_id="other")]:
        assert c.get(first + "/messages", params=scope).status_code == 403
        assert c.patch(first, params=scope, json=dict(version=1, archived=True)).status_code == 403
        assert c.delete(first, params=dict(scope, version=1)).status_code == 403
    body = dict(version=1, archived=True, title="Inbox")
    result = c.patch(first, params=FLOW, json=body)
    assert result.status_code == 200, result.text
    assert result.json()["version"] == 2
    assert c.get("sessions", params=dict(FLOW, archived=True)).json()["items"] == [result.json()]
    assert c.patch(first, params=FLOW, json=body).status_code == 409
    assert c.delete(first, params=dict(FLOW, version=1)).status_code == 409
    result = c.patch(first, params=FLOW, json=dict(archived=False), headers={"If-Match": '"2"'})
    assert result.json()["archived"] is False
    assert c.get(first + "/messages", params=FLOW).json() == dict(result.json(), messages=[])
    assert c.delete(first, params=dict(FLOW, version=3)).status_code == 204
    assert c.get(first + "/messages", params=FLOW).status_code == 404
    assert [r["session_id"] for r in c.get("sessions", params=FLOW).json()["items"]] == [
        second.split("/")[-1]]


def test_new_message_ids(client, tmp_path):
    path = create(client)
    manager = client.app.state.stream_sessions
    lease = StreamLease(manager, path.split("/")[-1])
    assert lease.try_acquire()
    try:
        from types import SimpleNamespace
        from app.space_store import Space

        lease.check(SimpleNamespace(**FLOW, project_id=None))
        lease.check_binding(SimpleNamespace(data_root=tmp_path / "data"), Space(), "sky")
        assert lease.load() == []
        lease.save([dict(role="user", content="hello"), dict(role="assistant", content="hello")])
        saved = json.loads(lease.history.read_bytes())["messages"]
        assert len({msg["message_id"] for msg in saved}) == 2
    finally:
        lease.close()
    for _ in range(2):
        response = client.get(path + "/messages", params=FLOW)
        assert response.json()["messages"] == saved and response.headers["etag"] == '"2"'


def test_old_history(client, tmp_path):
    c = client
    path = create(c)
    file = next((tmp_path / "sessions").rglob("*.history"))
    value = json.loads(file.read_bytes())
    messages = [dict(role="user", content="hi"), dict(role="assistant", content="hello")]
    file.write_text(json.dumps(dict(owner=value["owner"], messages=messages)))
    before = c.get(path + "/messages", params=FLOW).json()
    assert before["context_start_index"] == 0 and before["archived"] is False
    assert len({m["message_id"] for m in before["messages"]}) == 2
    assert c.patch(path, params=FLOW, json=dict(version=1, title="Old")).status_code == 200
    assert json.loads(file.read_bytes())["messages"] == before["messages"]
    assert c.get(path + "/messages", params=FLOW).json()["messages"] == before["messages"]
    value["owner"]["root"] = "foreign"
    file.write_text(json.dumps(value))
    assert c.get(path + "/messages", params=FLOW).status_code == 403
    assert c.get("sessions", params=FLOW).json()["items"] == []


@pytest.mark.parametrize("base,scope", [("flow", FLOW), (PROJECT, STUDIO)])
def test_delete_bot_and_topic(client, base, scope):
    c = client
    path = create(c, scope)
    bot = base + "/bots/sky"
    topic = bot + "/memory/topics/"
    tag = c.put(topic + "notes", json=dict(expected_etag=None, content="test")).json()["etag"]
    headers = {"If-Match": f'"{tag}"'}
    assert c.delete(topic + "MEMORY", headers=headers).status_code == 400
    assert c.delete(topic + "notes", params=dict(expected_etag="0"*64)).status_code == 409
    assert c.delete(topic + "notes", headers=headers).status_code == 204
    assert c.get(topic + "notes").status_code == 404
    assert c.get(bot + "/memory").status_code == 200
    assert c.delete(bot, headers=headers).status_code == 409
    headers = {"If-Match": c.get(bot).json()["etag"]}
    lease = StreamLease(c.app.state.stream_sessions, path.split("/")[-1])
    assert lease.try_acquire()
    try:
        assert c.delete(bot, headers=headers).status_code == 409
        assert c.delete(path, params=dict(scope, version=1)).status_code == 409
        assert c.patch(path, params=scope, json=dict(title="x", version=1)).status_code == 409
    finally:
        lease.close()
    assert c.delete(bot, headers=headers).status_code == 204
    assert c.get(bot).status_code == 404
    assert c.get(path + "/messages", params=scope).json()["bot_deleted"]
    assert c.get("sessions", params=scope).json()["items"][0]["bot_deleted"]


def test_project_purge(client):
    c = client
    other = dict(STUDIO, project_id="beta")
    targets = [(s, create(c, s)) for s in [FLOW, STUDIO, other]]
    assert c.get(targets[1][1] + "/messages", params=other).status_code == 403
    bot = PROJECT + "/bots/sky"
    tag = c.get(bot).json()["etag"]
    assert c.delete(bot, params=dict(delete_sessions=True, expected_etag=tag)).status_code == 204
    for scope, path in targets:
        assert c.get(path + "/messages", params=scope).status_code == (404 if scope == STUDIO else 200)


@pytest.mark.parametrize("reason", ["group_reference", "default_manager"])
def test_references(client, reason):
    c = client
    bot = PROJECT + "/bots/sky"
    if reason == "group_reference":
        assert c.post(PROJECT + "/groups", json=dict(group_id="g", name="G", bot_ids=["sky"])).is_success
    else:
        project = c.get(PROJECT).json()
        project.pop("project_id")
        project.update(expected_etag=project.pop("etag"), default_manager_bot="sky")
        assert c.put(PROJECT, json=project).is_success
    result = c.delete(bot, headers={"If-Match": c.get(bot).json()["etag"]})
    assert result.status_code == 409 and result.json()["code"] == reason
