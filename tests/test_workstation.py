from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import p1_router, settings_router
from app.goals.store import GoalStore
from app.inbox.store import InboxStore
from app.library import reference_text, save_agent_artifact
from app.memory.session_store import SessionStore
from app.settings_usage import record_done
from app.workstation import Runtime


@pytest.fixture
def live(tmp_path):
    inbox = InboxStore(tmp_path / "inbox.json")
    bots = [
        dict(id="skylo", name="general"),
        dict(id="coder", name="Python"),
        dict(id="other", name="Python", project_id="studio1"),
    ]

    def dispatch(**kw):
        assert kw["run_in_background"]
        item = inbox.create_item(
            kind="task",
            title=kw["title"],
            body=kw["task"],
            bot_id=kw["target_bot_id"],
            project_id=kw["project_id"],
        )
        return {"item": item}

    def resolve(key, body):
        inbox.resolve_item(key, decision=body.decision, reply_text=body.reply_text)

    return Runtime(
        SessionStore(tmp_path / "sessions"),
        inbox,
        GoalStore(tmp_path / "goals.json"),
        lambda: bots,
        dispatch,
        resolve,
    )


@pytest.fixture
def client(tmp_path, monkeypatch, live):
    monkeypatch.setattr(p1_router, "ROOT", tmp_path)
    monkeypatch.setenv("SKYBOT_P1_DATA_ROOT", str(tmp_path / "data"))
    monkeypatch.delenv("SKYBOT_P1_WORKSPACE_BASE", raising=False)
    app = FastAPI()
    app.state.workstation = lambda: live
    app.include_router(settings_router.router)
    with TestClient(app, base_url="http://testserver/api/p1/") as client:
        yield client


def ok(response):
    assert response.is_success, response.text
    return response.json()


def test_shell(client):
    initial = ok(client.get("shell-state"))
    assert initial == dict(
        active_space="flow",
        last_flow_session_id=None,
        last_studio_session_id=None,
        pinned_nav_items=["search", "chat", "tasks", "library"],
        show_nav_badges=True,
        dnd_mode=False,
        default_agent_id="skylo",
        default_model="gemini-4",
    )
    update = dict(
        pinned_nav_items=["archive", "chat", "search"],
        active_space="studio",
        default_model="example",
        last_flow_session_id="abc",
    )
    assert ok(client.put("shell-state", json=update)) == initial | update
    assert ok(client.get("settings"))["agents"]["default_model"] == "example"
    ok(client.put("settings", json={"agents": {"default_agent": "main"}}))
    for bad in [
        {"active_space": "bad"},
        {"pinned_nav_items": ["bad"]},
        {"dnd_mode": 1},
        {"active_space": None},
    ]:
        assert client.put("shell-state", json=bad).status_code == 422
    assert ok(client.get("shell-state")) == initial | update | {
        "default_agent_id": "main"
    }


def test_tasks(client, live):
    for space, agent in [("flow", "coder"), ("studio", "other")]:
        item = ok(
            client.post(
                "tasks", json=dict(space=space, title="Python", auto_dispatch=True)
            )
        )
        assert item["space"] == space and item["status"] == "running"
        assert [(s["agent_id"], s["status"]) for s in item["subtasks"]] == [
            (agent, "done"),
            (agent, "running"),
        ]
    live.sessions.save(
        "source", [dict(role="user", content="note\nmore", msg_id="abc")]
    )
    data = dict(session_id="source", message_id="abc", space="flow")
    assert (
        client.post("tasks/from-message", json=data | {"space": "studio"}).status_code
        == 404
    )
    task = ok(client.post("tasks/from-message", json=data))
    assert ok(client.get("tasks", params=data))["items"] == [task]
    assert ok(client.get("tasks", params=data | {"space": "studio"}))["items"] == []
    assert ok(client.post("tasks/from-message", json=data)) == task
    path = "tasks/" + task["id"]
    assert (
        client.patch(path, json=dict(space="studio", status="done")).status_code == 404
    )
    assert (
        client.patch(path, json=dict(space="flow", cron_expr="99 9 * * *")).status_code
        == 422
    )
    assert ok(
        client.patch(
            path, json=dict(space="flow", cron_expr="0 9 * * *", status="running")
        )
    )["cron_expr"]
    assert (
        ok(
            client.patch(
                path, json=dict(space="flow", cron_expr=None, reply_text="yes")
            )
        )["cron_expr"]
        is None
    )
    approval = live.inbox.create_item(title="approve", kind="approval", approval_id="a")
    path = "tasks/" + approval["id"]
    assert (
        client.patch(path, json=dict(space="flow", reply_text="no")).status_code == 400
    )
    assert (
        ok(
            client.patch(
                path, json=dict(space="flow", decision="rejected", reply_text="no")
            )
        )["decision"]
        == "rejected"
    )
    assert live.inbox.get_item(approval["id"])["resolution"]["reply_text"] == "no"
    response = ok(client.get("tasks?space=flow&status=pending"))
    assert response["items"] == [] and response["counts"] == dict(
        pending=0, running=2, info=0
    )


def test_search(client, live):
    for sid, pid in [("one", None), ("two", "project")]:
        live.sessions.save(
            sid,
            [
                dict(role="user", content="secretword <b>"),
                dict(role="assistant", content="last\nmessage"),
            ],
            project_id=pid,
            title=sid,
        )
    live.goals.create_goal(
        dict(title="plan", goal_text="secretword", project_id="project")
    )
    live.inbox.create_item(kind="task", title="secretword")
    visits = ok(client.get("search?q=%20"))["recent_visits"]
    assert len(visits) == 3 and [v["updated_at"] for v in visits] == sorted(
        (v["updated_at"] for v in visits), reverse=True
    )
    assert all("\n" not in v["snippet"] for v in visits)
    hits = ok(client.get("search?q=secretword"))["results"]
    assert len(hits) == 4
    assert all(
        "<mark>secretword</mark>" in h["highlight"] and "<b>" not in h["highlight"]
        for h in hits
    )
    assert len(ok(client.get("search?q=secretword&scope=studio"))["results"]) == 2
    assert ok(client.get("tasks?space=studio"))["items"][0]["subtasks"]
    assert client.get("search?scope=bogus").status_code == 422


def test_library(client, tmp_path):
    folder = tmp_path / "mount"
    folder.mkdir()
    doc = folder / "notes.md"
    doc.write_text("uniquephrase", encoding="utf8")
    mount = ok(client.post("library/mounts", json=dict(space="flow", path=str(folder))))
    path = "library/mounts/" + mount["id"] + "/reindex"
    assert client.post(path + "?space=studio").status_code == 404
    url = "search?q=uniquephrase&scope=library"
    hit = ok(client.get(url))["results"][0]
    assert hit["space"] == "flow" and "file_path" not in hit
    doc.write_text("different", encoding="utf8")
    ok(client.post(path + "?space=flow"))
    assert ok(client.get(url))["results"] == []
    assert ok(client.get("library?space=flow"))["items"][0]["id"] == hit["id"]
    doc.unlink()
    ok(client.post(path + "?space=flow"))
    assert not ok(client.get("library?space=flow"))["items"]
    body = {"space": "studio"}
    assert (
        client.post(
            "library/upload", data=body, files={"file": ("bad.exe", b"x")}
        ).status_code
        == 400
    )
    upload = ok(
        client.post(
            "library/upload", data=body, files={"file": ("one.txt", b"uniquephrase")}
        )
    )
    assert (
        Path(upload["file_path"]).read_bytes() == b"uniquephrase"
        and "text" not in upload
    )
    artifact = save_agent_artifact("studio", "report", "uniquephrase", "coder")
    mention = "@library:" + artifact.id
    assert "uniquephrase" in reference_text(tmp_path / "data", "studio", mention)
    assert not reference_text(tmp_path / "data", "flow", mention)
    assert ok(client.get("library?space=studio&category=artifact"))["items"] == [
        artifact.model_dump()
    ]
    assert len(ok(client.get(url))["results"]) == 2
    assert not ok(client.get("search?q=uniquephrase&scope=flow"))["results"]


def test_usage(client, monkeypatch, tmp_path):
    for model in ["one", "two"]:
        record_done({"type": "done"}, "codex", model)
    ok(
        client.post(
            "settings/providers",
            json=dict(
                id="deepseek",
                name="DeepSeek",
                api_key="offline-only",
                base_url="https://api.deepseek.com",
            ),
        )
    )

    def balance(url, **kwargs):
        assert url == "https://api.deepseek.com/user/balance"
        return httpx.Response(
            200,
            request=httpx.Request("GET", url),
            json={
                "is_available": True,
                "balance_infos": [dict(currency="CNY", total_balance="8.86")],
            },
        )

    monkeypatch.setattr(httpx, "get", balance)
    items = ok(client.get("usage"))["items"]
    assert len(items) == 2
    assert items[0] == dict(
        agent_id="codex",
        name="codex",
        provider="openai",
        billing_type="subscription",
        quota_5h_pct=0,
        quota_week_pct=0,
        reset_hint="",
        balance_amount=None,
        currency="CNY",
        status="unavailable",
    )
    assert items[1]["balance_amount"] == 8.86 and items[1]["status"] == "active"
    from app.local_json import save

    snapshot = items[0] | {"quota_5h_pct": 77, "quota_week_pct": 55, "status": "active"}
    save(tmp_path / "data/settings/agent_quotas.json", [snapshot])
    assert ok(client.get("usage"))["items"][0] == snapshot


def test_managed_history(client, live, tmp_path):
    from types import SimpleNamespace

    from app.space_store import Space
    from app.stream_session import StreamLease

    lease = StreamLease(SimpleNamespace(store=live.sessions, _sessions={}), "managed")
    lease.check(SimpleNamespace(workspace_mode="studio", project_id="p", bot_id="b"))
    lease.check_binding(SimpleNamespace(data_root=tmp_path / "data"), Space("p"), "b")
    assert lease.load() == []
    lease.save([dict(role="user", content="managedword")])
    assert (
        ok(client.get("search?scope=studio&q=managedword"))["results"][0]["id"]
        == "managed"
    )
    assert not ok(client.get("search?scope=flow&q=managedword"))["results"]
    item = ok(
        client.post(
            "tasks/from-message",
            json=dict(space="studio", session_id="managed", message_id="managed-0"),
        )
    )
    assert item["description"] == "managedword"
    assert ok(client.get("tasks?space=studio&session_id=managed&message_id=managed-0"))[
        "items"
    ] == [item]
    lease.index.unlink()
    assert not ok(client.get("search?scope=studio"))["recent_visits"]


def test_pdf(client):
    import importlib.util
    import io

    if importlib.util.find_spec("pypdf") is None:
        result = client.post(
            "library/upload",
            data={"space": "flow"},
            files={"file": ("doc.pdf", b"%PDF")},
        )
        assert result.status_code == 503 and "pypdf" in result.text
        return

    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    page = writer.add_blank_page(width=200, height=200)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page["/Resources"][NameObject("/Font")] = DictionaryObject(
        {NameObject("/F1"): font}
    )
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 12 Tf 10 10 Td (pdfkeyword) Tj ET")
    page[NameObject("/Contents")] = writer._add_object(stream)
    raw = io.BytesIO()
    writer.write(raw)
    ok(
        client.post(
            "library/upload",
            data={"space": "flow"},
            files={"file": ("doc.pdf", raw.getvalue())},
        )
    )
    assert ok(client.get("search?q=pdfkeyword"))["results"][0]["title"] == "doc.pdf"
