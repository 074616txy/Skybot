"""Real route + Agent, no production startup, credentials or external providers."""
import __future__
import ast
import asyncio
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
from unittest.mock import Mock, patch
import uuid

from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
import pytest
from starlette.concurrency import run_in_threadpool
from starlette.responses import StreamingResponse
import uvicorn

with tempfile.TemporaryDirectory() as temp, patch("dotenv.load_dotenv", return_value=False), patch.dict(
    os.environ, {"SKYBOT_VAULT_PATH": str(Path(temp) / "vault"),
                 "SKYBOT_SETTINGS_PATH": str(Path(temp) / "settings")}
):
    for key in tuple(os.environ):
        if key.startswith(("LLM_", "OPENAI_", "DEEPSEEK_", "ANTHROPIC_", "GEMINI_")):
            del os.environ[key]
    from app import stream_context as ctx
    from app.agents import skybot
    from app.core.llm.types import TextDeltaEvent, ToolCallData, ToolCallsReadyEvent
    from app.core.session_manager import SessionManager
    from app.memory.session_store import SessionStore
    from app.space_store import Kind, Ref, Space, SpaceStore

DEFAULT_BASE = ctx.api.get_workspace_base
URL = "/chat/stream"
FLOW = dict(question="你好", bot_id="sky", workspace_mode="flow", session_id="one")
STUDIO = dict(FLOW, workspace_mode="studio", project_id="a", session_id="two")


def functions():
    # Use the production handler with isolated globals. Never import app.main.
    source = (Path(__file__).resolve().parents[1] / "app/main.py").read_text(encoding="utf-8")
    tree = ast.parse(source)
    names = {"_sse", "_next_event", "_resolve_workspace_mode", "chat_stream"}
    tree.body = [f for f in tree.body if isinstance(f, ast.FunctionDef) and f.name in names]
    ns = dict(ChatRequest=ctx.ChatRequest, StreamingResponse=StreamingResponse, _STREAM_END=object(),
              time=time, uuid=uuid, run_in_threadpool=run_in_threadpool)
    exec(compile(tree, "app/main.py", "exec", flags=__future__.annotations.compiler_flag), ns)
    return ns


MAIN = functions()


def forbidden(*a, **kw):
    pytest.fail("unexpected legacy tool, MCP, network or storage")


class Provider:
    def __init__(self):
        self.calls = []
        self.tools = []
        self.fail = self.slow = False
        self.closed = threading.Event()
        self.block = threading.Event()
        self.block.set()

    def stream(self, request, profile):
        self.calls.append((deepcopy(request), profile))
        try:
            if self.tools and request.messages[-1]["role"] == "user":
                yield ToolCallsReadyEvent(tool_calls=[
                    ToolCallData(str(i), name, json.dumps(args))
                    for i, (name, args) in enumerate(self.tools)])
                return
            yield TextDeltaEvent(text="回答")
            self.block.wait(5)
            while self.slow:
                time.sleep(.005)
                yield TextDeltaEvent(text="后续")
            if self.fail:
                raise RuntimeError("private diagnostics")
        finally:
            self.closed.set()


def make_app(env):
    app = FastAPI()
    original = app.router.route_class
    env.endpoint = ctx.install_stream(app, app.post(URL), env.sessions, env.legacy, MAIN["_sse"])
    assert app.router.route_class is original
    app.dependency_overrides[ctx.store_factory] = lambda: env.factory
    return app


def change(store, ref, **updates):
    snap = store.read(ref)
    store.write(ref, {**snap.value, **updates}, expected_etag=snap.etag)


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("SKYBOT_P1_DATA_ROOT", str(tmp_path / "data"))
    work = tmp_path / "work"
    work.mkdir()
    store = SpaceStore(tmp_path / "data", work)
    def seed(ref, content):
        target = store.data_root.joinpath(*ref.parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content if isinstance(content, str) else json.dumps(content), encoding="utf-8")

    for pid in (None, "a", "b"):
        space = Space(pid)
        if pid:
            (work / pid).mkdir()
            (work / pid / "read.txt").write_text("file-" + pid)
            seed(Ref(space, Kind.PROJECT), dict(
                project_id=pid, name=pid, permission_mode="auto", workspace_root=str(work / pid),
                default_manager_bot="sky"))
        seed(Ref(space, Kind.BOT, "sky"), dict(
            id="sky", name="Sky", project_id=pid, scope="project" if pid else "personal",
            role=f"role-{pid}", permission_mode="same_as_chat", default_model=f"model-{pid}"))
        seed(Ref(space, Kind.SOUL, "sky"), f"soul-{pid}")
        seed(Ref(space, Kind.MEMORY, "sky"), f"memory-{pid}")
    provider = Provider()
    monkeypatch.setattr(ctx, "resolve", lambda mid: SimpleNamespace(id=mid, provider="openai"))
    monkeypatch.setattr(skybot, "get_provider", lambda profile: provider)
    monkeypatch.setattr(skybot.Skybot, "_load_tools", forbidden)
    monkeypatch.setattr(skybot.project_monitor_store, "record_audit_event", forbidden)
    monkeypatch.setattr(ctx.api, "get_data_root", forbidden)
    monkeypatch.setattr(ctx.api, "get_workspace_base", forbidden)
    sessions = SessionManager(store=SessionStore(tmp_path / "sessions"))
    e = SimpleNamespace(work=work, store=store, sessions=sessions, provider=provider,
                        factory=Mock(return_value=store), legacy=Mock(side_effect=forbidden))
    e.app = make_app(e)
    with TestClient(e.app) as client:
        e.client = client
        yield e
    # Windows refuses this if an open file/lock handle remains.
    if sessions.store.base_dir.exists():
        shutil.rmtree(sessions.store.base_dir)


def events(response):
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.headers["x-accel-buffering"] == "no"
    result = []
    for frame in response.text.strip().split("\n\n"):
        kind, data = frame.splitlines()
        value = json.loads(data.removeprefix("data: "))
        assert kind == "event: " + value["type"]
        result.append(value)
    return result


def reject(env, body, status, code):
    before = len(env.provider.calls)
    response = env.client.post(URL, json=body)
    assert response.status_code == status, response.text
    assert response.json().keys() == {"code", "message"}
    assert response.json()["code"] == code
    assert before == len(env.provider.calls)
    env.legacy.assert_not_called()


@pytest.mark.parametrize("channel", ["api", "local_cli"])
def test_legacy_null_and_omitted(env, channel, monkeypatch):
    calls = []

    def stream(**kw):
        calls.append(kw)
        yield {"type": "delta", "text": "保留"}
        yield {"type": "done", "answer": "保留", "trace": []}

    agent = SimpleNamespace(stream_chat=stream, memory=Mock(get_messages=lambda: []))
    monkeypatch.setattr(env.sessions, "get_session", Mock(return_value=agent))
    stubs = dict(sessions=env.sessions, _prepare_session_worktree=lambda r: (None, None),
                 _resolve_system_prompt=lambda r: r.system_prompt, _attach_goal_space_prompt=lambda p, s: p,
                 _attach_skill_prompt=lambda p, *a, **kw: p, _attach_proactive_guide=lambda p, **kw: p,
                 _merge_project_context=lambda p, c, **kw: c, _resolve_workspace_root=lambda *a, **kw: None,
                 _resolve_permission_mode=lambda r, **kw: r.permission_mode, _build_turn_config=lambda r: {},
                 _resolve_profile=lambda *a, **kw: SimpleNamespace(api_key="mock", base_url="mock"),
                 stream_local_cli_chat=stream, approval_manager=None, project_monitor_store=Mock(),
                 _process_cli_orchestration_blocks=lambda text, **kw: text,
                 _record_stream_inbox_event=Mock(), bot_store=Mock(resolve_bot=lambda *a, **kw: None),
                 _make_ask_owner_turn_tool=lambda **kw: (None, None))
    with patch.dict(MAIN, stubs):
        env.legacy.side_effect = MAIN["chat_stream"]
        body = dict(question="旧", project_id="old", system_prompt="persona", bot_id="legacy",
                    permission_mode="full_access", channel_override=channel, cli_agent_override="mock")
        first = env.client.post(URL, json=body)
        second = env.client.post(URL, json=dict(body, workspace_mode=None))
        assert first.content == second.content
        assert [f["type"] for f in events(first)] == ["delta", "done"]
        for call in calls:
            assert call["workspace_mode"] == "studio" and call["system_prompt"] == "persona"
            assert call["permission_mode"] == "full_access" and call["session_id"] == "default"
        assert len(calls) == 2
        assert "detail" in env.client.post(URL, json={"workspace_mode": None}).json()
        env.factory.assert_not_called()
        log = env.store.data_root / "settings/usage_log.jsonl"
        rows = [json.loads(line) for line in log.read_bytes().splitlines()]
        assert [row["agent_id"] for row in rows] == ["legacy", "legacy"]


def test_managed_usage_done(env):
    last = events(env.client.post(URL, json=FLOW))[-1]
    assert last["type"] == "done"
    path = env.store.data_root / "settings/usage_log.jsonl"
    row = json.loads(path.read_bytes())
    assert row["agent_id"] == FLOW["bot_id"] and row["model_id"] == "model-None"
    assert row["total_tokens"] == last["context_used_tokens"] and "answer" not in row
    path.unlink()
    path.mkdir()
    assert events(env.client.post(URL, json=FLOW))[-1]["type"] == "done"


@pytest.mark.parametrize("body", [FLOW, STUDIO, {k: v for k, v in STUDIO.items() if k != "bot_id"},
                                  dict(STUDIO, project_id="b", bot_id=None)])
def test_managed_messages_and_execution(env, body, monkeypatch):
    pid = body.get("project_id")
    env.provider.tools = [("local_calculate", {"expression": "6*7"}),
                          ("ws_read_file", {"path": "read.txt"}), ("ws_list_files", {})]
    execute = Mock(wraps=skybot.Skybot._execute_tool)
    monkeypatch.setattr(skybot.Skybot, "_execute_tool", lambda self, *a, **kw: execute(self, *a, **kw))
    frames = events(env.client.post(URL, json=dict(body, user_context={"nick": "foo"})))
    assert frames[0]["phase"] == "thinking" and frames[-1]["type"] == "done"
    assert len({f["run_id"] for f in frames}) == 1 and all(f["bot_id"] == "sky" for f in frames)
    req, profile = env.provider.calls[0]
    assert profile.id == f"model-{pid}" and req.telemetry["project_id"] == pid
    assert "foo" in req.messages[1]["content"]
    for part in ("role", "soul", "memory"):
        assert f"{part}-{pid}" in req.messages[0]["content"]
    results = [t["content"] for t in frames[-1]["trace"] if t["type"] == "tool_result"]
    assert "42" in results[0]
    if pid:
        assert f"file-{pid}" in results[1] and "read.txt" in results[2]
    else:
        assert len(results) == 1
    assert len(req.tools) == (3 if pid else 1)
    for call in execute.call_args_list:
        assert call.kwargs["workspace_root"] == (str(env.work / pid) if pid else None)
        assert call.kwargs["permission_mode"] == ("auto_approve" if pid else "own")
        assert call.kwargs["workspace_mode"] == body["workspace_mode"]

def test_library_reference_is_scoped_to_current_turn_and_space(env):
    from app.library import deposit

    doc = deposit(env.store, "flow", "note", b"reference-only", ".txt", "upload")
    question = f"read @library:{doc.id}"
    for body in (dict(FLOW, question=question), FLOW, dict(STUDIO, question=question)):
        events(env.client.post(URL, json=body))
    first, second, other = [req.messages for req, _ in env.provider.calls]
    assert first[-1]["role"] == "user" and "reference-only" in first[-1]["content"]
    assert "reference-only" not in str(first[:-1] + second + other)


@pytest.mark.parametrize("project,bot,requested,effective", [
    ("own", "full_access", "auto", "own"), ("ask", "same_as_chat", None, "ask"),
    ("accept-edits", "full_access", "auto", "accept_edits"),
    ("auto", "same_as_chat", "same_as_chat", "auto_approve"),
    ("full-access", "full_access", "full-access", "full_access"),
    ("full-access", "ask", "auto", "ask"), ("auto", "auto_approve", "own", "own"),
    ("auto", "same_as_chat", "accept-edits", "accept_edits")])
def test_permission_caps(env, project, bot, requested, effective, monkeypatch):
    change(env.store, Ref(Space("a"), Kind.PROJECT), permission_mode=project)
    change(env.store, Ref(Space("a"), Kind.BOT, "sky"), permission_mode=bot)
    real = skybot.Skybot.stream_chat
    def spy(self, **kw):
        assert kw["permission_mode"] == effective
        return real(self, **kw)
    monkeypatch.setattr(skybot.Skybot, "stream_chat", spy)
    env.provider.tools = [("ws_read_file", {"path": "read.txt"})]
    last = events(env.client.post(URL, json=dict(STUDIO, permission_mode=requested)))[-1]
    readable = effective not in ("ask", "own")
    assert last["type"] == "done"
    assert (last["trace"][-1]["type"] == "tool_result") == readable
    assert len(env.provider.calls[0][0].tools) == (3 if readable else 1)


@pytest.mark.parametrize("body", [FLOW, STUDIO])
def test_forged_tools(env, body, monkeypatch, tmp_path):
    outside = tmp_path / "sentinel"
    outside.write_text("unchanged")
    monkeypatch.setattr(skybot, "execute_workspace_tool", forbidden)
    env.provider.tools = [("ws_write_file", {"path": "oops", "content": "bad"}),
                          ("ws_run_command", {"command": "ignored"}), ("mcp_unknown", {}),
                          ("local_knowledge", {}), ("ask_owner", {}),
                          ("ws_read_file", {"path": "../../sentinel"}),
                          ("ws_read_file", {"path": str(outside)}),
                          ("ws_read_file", {"path": ".env.example"})]
    trace = events(env.client.post(URL, json=body))[-1]["trace"]
    assert sum(t["type"] == "error" for t in trace) == len(env.provider.tools)
    assert outside.read_text() == "unchanged" and not (env.work / "a/oops").exists()


@pytest.mark.parametrize("extra", [
    {"system_prompt": ""}, {"write_scope": "x"}, {"worktree_path": "x"}, {"worktree_branch": "main"},
    {"worktree_mode": "main"}, {"cli_agent_override": "x"}, {"channel_override": "local_cli"},
    {"project_id": "a"}, {"project_id": " "},
])
def test_forbidden_fields(env, extra):
    reject(env, {**FLOW, **extra}, 400, "invalid_value")
    env.factory.assert_not_called()


@pytest.mark.parametrize("body", [
    dict(FLOW, workspace_mode="other"), dict(FLOW, workspace_mode=False), dict(FLOW, bot_id=None),
    dict(FLOW, permission_mode="none"), dict(STUDIO, project_id=" "), dict(STUDIO, bot_id=""),
    dict(STUDIO, project_id=None), dict(FLOW, question=5), dict(FLOW, unknown="ignored", bot_id=" "),
])
def test_invalid_request(env, body):
    reject(env, body, 422, "invalid_request")
    env.factory.assert_not_called()


@pytest.mark.parametrize("body", [dict(FLOW, bot_id=".."), dict(STUDIO, project_id="CON"),
                                  dict(FLOW, session_id="../x"), dict(STUDIO, bot_id="a/b")])
def test_unsafe(env, body):
    reject(env, body, 400, "unsafe_path")


@pytest.mark.parametrize("body", [FLOW, STUDIO])
@pytest.mark.parametrize("kind", [Kind.BOT, Kind.SOUL, Kind.MEMORY])
def test_missing_documents(env, body, kind, monkeypatch):
    if body is STUDIO:
        change(env.store, Ref(Space("a"), Kind.PROJECT), default_manager_bot=None)
    target = Ref(Space(body.get("project_id")), kind, "sky")
    env.store.data_root.joinpath(*target.parts).unlink()
    monkeypatch.setattr(ctx.StreamLease, "load", forbidden)
    reject(env, body, 404, "not_found")
    assert not list(env.sessions.store.base_dir.rglob("*.owner"))


def test_manager_and_missing_project(env):
    reject(env, dict(STUDIO, project_id="missing"), 404, "not_found")
    reject(env, dict(STUDIO, bot_id="missing"), 404, "not_found")
    project = Ref(Space("a"), Kind.PROJECT)
    change(env.store, project, default_manager_bot=None)
    reject(env, dict(STUDIO, bot_id=None), 422, "invalid_request")
    change(env.store, project, default_manager_bot="sky")
    env.store.data_root.joinpath(*Ref(Space("a"), Kind.BOT, "sky").parts).unlink()
    reject(env, dict(STUDIO, bot_id=None), 403, "ownership_error")


@pytest.mark.parametrize("kind,change_to,code", [
    (Kind.PROJECT, {"permission_mode": "oops"}, "ownership_error"),
    (Kind.BOT, {"permission_mode": "oops"}, "ownership_error"),
    (Kind.BOT, {"project_id": "b"}, "ownership_error"),
    (Kind.BOT, {"scope": "personal"}, "ownership_error"),
    (Kind.PROJECT, {"workspace_root": "relative"}, "unsafe_path"),
    (Kind.PROJECT, {"workspace_root": "outside"}, "unsafe_path"),
    (Kind.PROJECT, {"workspace_root": "missing"}, "unsafe_path"),
])
def test_corrupt_store(env, kind, change_to, code):
    target = Ref(Space("a"), kind, "sky" if kind == Kind.BOT else None)
    path = env.store.data_root.joinpath(*target.parts)
    if change_to.get("workspace_root") == "outside":
        change_to = {"workspace_root": str(env.work.parent)}
    if change_to.get("workspace_root") == "missing":
        change_to = {"workspace_root": str(env.work / "missing")}
    path.write_text(json.dumps({**env.store.read(target).value, **change_to}), encoding="utf-8")
    reject(env, STUDIO, 403 if code == "ownership_error" else 400, code)


@pytest.mark.skipif(os.name != "nt", reason="Windows junction")
def test_junction(env):
    link = env.work / "a/alias"
    subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", str(link), str(env.work / "b")], check=True)
    try:
        env.provider.tools = [("ws_read_file", {"path": "alias/read.txt"})]
        assert events(env.client.post(URL, json=STUDIO))[-1]["trace"][-1]["type"] == "error"
        project = Ref(Space("a"), Kind.PROJECT)
        path = env.store.data_root.joinpath(*project.parts)
        path.write_text(json.dumps({**env.store.read(project).value, "workspace_root": str(link)}))
        reject(env, STUDIO, 400, "unsafe_path")
    finally:
        link.rmdir()


def test_bad_config_and_model(env, monkeypatch):
    original = env.factory
    env.factory = lambda: ctx.api.get_store(env.store.data_root, env.work / "missing")
    for body in (FLOW, STUDIO):
        reject(env, body, 503, "storage_not_configured")
    env.factory = original
    change(env.store, Ref(Space(), Kind.BOT, "sky"), provider="deepseek")
    reject(env, FLOW, 400, "invalid_value")
    monkeypatch.setattr(ctx, "resolve", Mock(side_effect=ValueError()))
    reject(env, STUDIO, 400, "invalid_value")
    env.factory = Mock(side_effect=RuntimeError("internal"))
    reject(env, FLOW, 500, "internal_error")


def test_default_factory(env, monkeypatch):
    env.app.dependency_overrides.clear()
    monkeypatch.setattr(ctx.api, "get_data_root", lambda: env.store.data_root)
    monkeypatch.setattr(ctx.api, "get_workspace_base", lambda: env.work)
    assert events(env.client.post(URL, json=FLOW))[-1]["type"] == "done"


def test_legacy_conflicts(env, monkeypatch):
    base = env.sessions.store.base_dir
    base.mkdir()
    (base / "old.json").write_bytes(b"legacy")
    env.sessions._sessions["cache"] = object()
    monkeypatch.setattr(ctx.StreamLease, "load", forbidden)
    for sid in ("old", "cache"):
        reject(env, dict(FLOW, session_id=sid), 403, "ownership_error")
    env.factory.assert_not_called()


def test_binding_restart_and_conflicts(env, monkeypatch):
    events(env.client.post(URL, json=STUDIO))
    env.sessions = SessionManager(store=SessionStore(env.sessions.store.base_dir))
    with TestClient(make_app(env)) as client:
        events(client.post(URL, json=dict(STUDIO, question="again")))
        assert [m["content"] for m in env.provider.calls[-1][0].messages[1:]] == ["你好", "回答", "again"]
    monkeypatch.setattr(ctx.StreamLease, "load", forbidden)
    for body in ({"question": "p0"}, dict(FLOW, workspace_mode=None), FLOW,
                 dict(STUDIO, project_id="b"), dict(STUDIO, bot_id="other")):
        reject(env, dict(body, session_id="two"), 403, "ownership_error")
    env.store.ensure_bot(Space("a"), "other", "new")
    change(env.store, Ref(Space("a"), Kind.PROJECT), default_manager_bot="other")
    reject(env, dict(STUDIO, bot_id=None), 403, "ownership_error")
    env.factory = lambda: SpaceStore(env.work.parent / "different", env.work)
    reject(env, STUDIO, 403, "ownership_error")


def test_parallel(env):
    def post(body):
        return env.client.post(URL, json=body)
    with ThreadPoolExecutor(2) as pool:
        responses = list(pool.map(post, [FLOW, dict(STUDIO, session_id="one")]))
        assert sorted(r.status_code for r in responses) == [200, 403]
        inputs = [dict(STUDIO, project_id=p, session_id=p) for p in "ab"]
        for response in pool.map(post, inputs):
            assert events(response)[-1]["type"] == "done"
        for response in pool.map(post, [STUDIO, STUDIO]):
            assert events(response)[-1]["type"] == "done"
    assert len(env.provider.calls[-1][0].messages) == 4
    for req, profile in env.provider.calls:
        assert "memory-" + str(req.telemetry["project_id"]) in req.messages[0]["content"]


def lock_probe(env, busy=False):
    lease = ctx.StreamLease(env.sessions, FLOW["session_id"])
    if not busy:
        assert lease.try_acquire(), "same-process lease still held"
        lease.close()
    code = """
import os, sys
with open(sys.argv[1], "a+b") as handle:
    handle.seek(0)
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        sys.exit(3)
"""
    probe = subprocess.run([sys.executable, "-I", "-c", code, str(lease.lock)], timeout=5)
    assert probe.returncode == (3 if busy else 0)


def assert_reusable(env):
    lock_probe(env)
    assert not list(env.sessions.store.base_dir.rglob("*.history"))
    env.provider.fail = env.provider.slow = False
    assert events(env.client.post(URL, json=FLOW))[-1]["type"] == "done"
    assert len(env.provider.calls[-1][0].messages) == 2
    lock_probe(env)
    shutil.rmtree(env.sessions.store.base_dir)


def test_never_iterated(env):
    async def run():
        response = await env.endpoint(ctx.ChatRequest(**FLOW), env.factory)
        lock_probe(env, busy=True)
        await response.aclose()
    asyncio.run(run())
    assert env.provider.calls == []
    assert_reusable(env)


def test_upstream_exception(env):
    env.provider.fail = True
    frames = events(env.client.post(URL, json=FLOW))
    assert [f["type"] for f in frames][-2:] == ["delta", "error"]
    assert "private" not in str(frames)
    assert env.provider.closed.is_set()
    assert_reusable(env)


def test_failed_save(env, monkeypatch):
    with monkeypatch.context() as mp:
        mp.setattr(ctx.StreamLease, "save", Mock(side_effect=OSError()))
        frames = events(env.client.post(URL, json=FLOW))
        assert frames[-1]["type"] == "error" and not any(f["type"] == "done" for f in frames)
    assert_reusable(env)


@pytest.mark.parametrize("stalled", [False, True])
def test_client_disconnect(env, monkeypatch, stalled):
    # TestClient buffers streams. Use a real local TCP client, no external traffic.
    released = threading.Event()
    close = ctx.StreamLease.close

    def observe(lease):
        close(lease)
        released.set()

    monkeypatch.setattr(ctx.StreamLease, "close", observe)
    env.provider.slow = True
    if stalled:
        env.provider.block.clear()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        config = uvicorn.Config(env.app, lifespan="off", log_level="error", ws="none", loop="asyncio")
        server = uvicorn.Server(config)
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 5
            while not server.started and time.monotonic() < deadline:
                time.sleep(.01)
            assert server.started
            url = f"http://127.0.0.1:{sock.getsockname()[1]}{URL}"
            with httpx.Client(trust_env=False, timeout=3) as client:
                with client.stream("POST", url, json=FLOW) as response:
                    assert response.status_code == 200
                    lines = response.iter_lines()
                    assert any(line == "event: delta" for line in lines)
                    lock_probe(env, busy=True)
                    assert not released.is_set()
                assert released.wait(1), "lock held after TCP disconnect"
                lock_probe(env)
                env.provider.block.set()
                assert env.provider.closed.wait(1)
                assert_reusable(env)
        finally:
            server.should_exit = True
            env.provider.block.set()
            env.provider.slow = False
            thread.join(5)
            assert not thread.is_alive()



def test_missing_default_workspace(env, monkeypatch):
    monkeypatch.setattr(ctx.api, "ROOT", env.work.parent)
    monkeypatch.delenv("SKYBOT_P1_WORKSPACE_BASE", raising=False)
    # Exercise production root parsing using only a temporary default.
    monkeypatch.setattr(ctx.api, "get_workspace_base", DEFAULT_BASE)
    monkeypatch.setattr(ctx.api, "get_data_root", lambda: env.store.data_root)
    env.app.dependency_overrides.clear()
    assert events(env.client.post(URL, json=FLOW))[-1]["type"] == "done"
    assert (env.work.parent / "workspaces").is_dir()
    monkeypatch.setenv("SKYBOT_P1_WORKSPACE_BASE", str(env.work.parent / "missing"))
    for body in (FLOW, STUDIO):
        reject(env, body, 503, "storage_not_configured")


@pytest.mark.parametrize("which", ["data", "sessions"])
def test_storage_overlap(env, which):
    env.factory = lambda: SpaceStore(env.store.data_root, env.work.parent)
    root = env.store.data_root if which == "data" else env.sessions.store.base_dir
    root.mkdir(exist_ok=True)
    ref = Ref(Space("a"), Kind.PROJECT)
    env.store.data_root.joinpath(*ref.parts).write_text(
        json.dumps({**env.store.read(ref).value, "workspace_root": str(root)}))
    reject(env, STUDIO, 400, "unsafe_path")


def test_incomplete_or_corrupt_binding(env):
    events(env.client.post(URL, json=FLOW))
    owner = next(env.sessions.store.base_dir.rglob("*.owner"))
    owner.write_bytes(b"{")
    reject(env, FLOW, 403, "ownership_error")
    owner.unlink()
    reject(env, dict(STUDIO, session_id="one"), 403, "ownership_error")
    reject(env, {"question": "p0", "session_id": "one"}, 403, "ownership_error")


def test_empty_docs_and_model_override(env):
    for kind in (Kind.SOUL, Kind.MEMORY):
        ref = Ref(Space(), kind, "sky")
        env.store.write(ref, "", expected_etag=env.store.read(ref).etag)
    events(env.client.post(URL, json=dict(FLOW, project_id="", model_id="override", channel_override="api")))
    msg, profile = env.provider.calls[0]
    assert profile.id == "override"
    assert "SOUL.md" in msg.messages[0]["content"] and "MEMORY.md" in msg.messages[0]["content"]
