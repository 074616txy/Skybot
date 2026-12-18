"""Offline tests reuse the isolated production stream route and P1 store."""
import asyncio
import io
import json
import threading
from unittest.mock import Mock

import pytest

from test_p1_chat_stream import FLOW, STUDIO, URL, Kind, Space, Ref, change, ctx, env, events
from app.agents import fbot
from app.agents.fbot import local_cli as cli

THREAD = "a1234567-1111-2222-3333-123456789012"
CODEX = dict(FLOW, agent_type="codex", permission_mode="read_only", prompt_envelope="prefix")
AGY = dict(STUDIO, agent_type="agy", permission_mode="ask")
MESSAGE = dict(type="item.completed", item=dict(type="agent_message", text="ok"))
SUCCESS = [dict(type="thread.started", thread_id=THREAD),
           dict(type="item.started", item=dict(type="command_execution", command="echo ok")),
           MESSAGE, dict(type="turn.completed")]
ACP = [dict(id=1, result={}), dict(id=2, result=dict(sessionId="s")),
       dict(id=17, method="session/request_permission",
            params=dict(toolCall=dict(title="edit"), options=[dict(kind="allow_once", optionId="yes")])),
       dict(method="session/update", params=dict(update=dict(
           sessionUpdate="agent_message_chunk", content=dict(type="text", text="ok")))),
       dict(id=3, result=dict(stopReason="end_turn"))]


@pytest.fixture
def process(monkeypatch):
    def spawn(cmd, **kwargs):
        proc = Mock(pid=12345)
        proc.stdin = Mock(closed=False)
        proc.stdout = iter(json.dumps(row) + "\n" for row in start.rows)
        proc.stderr = io.StringIO(start.stderr)
        proc.wait.return_value = start.exit
        proc.poll.return_value = start.exit
        start.proc = proc
        return proc

    start = Mock(side_effect=spawn, rows=SUCCESS, exit=0, stderr="")
    monkeypatch.setattr(cli, "resolve_executable", lambda name: name)
    monkeypatch.setattr(cli.subprocess, "Popen", start)
    monkeypatch.setattr(cli.usage_ledger, "record", Mock())
    return start


def test_agents(env, monkeypatch):
    monkeypatch.setattr(cli, "resolve_executable", lambda name: None if name == "agy" else name)
    monkeypatch.setattr(cli.subprocess, "run", Mock(return_value=Mock(stdout="codex-cli 0.178.0")))
    native, codex, agy = env.client.get("/api/p1/agents").json()["agents"]
    assert native["capabilities"]["interactive_approval"]
    assert codex["version"] == "0.178.0"
    assert codex["capabilities"]["permissions"] == ["read_only", "full_access"]
    assert not agy["installed"] and not agy["capabilities"]["stream"]


def test_codex(env, process):
    body = dict(CODEX, cwd=str(env.work))
    frames = events(env.client.post(URL, json=body))
    assert frames[-1]["type"] == "done" and frames[-1]["answer"] == "ok"
    assert {f["type"] for f in frames} == {"status", "trace", "delta", "done"}
    assert len({f["run_id"] for f in frames}) == 1
    assert process.call_args.args[0] == [
        "codex", "exec", "--json", "--skip-git-repo-check", "--sandbox", "read-only", "-"]
    assert process.call_args.kwargs["cwd"] == str(env.work)
    prompt = process.proc.stdin.write.call_args.args[0]
    assert "prefix" in prompt and "soul-" not in prompt and "memory-" not in prompt
    history = json.loads(next(env.sessions.store.base_dir.rglob("*.history")).read_bytes())
    assert [m["content"] for m in history["messages"]] == ["你好", "ok"]
    assert events(env.client.post(URL, json=body))[-1]["type"] == "done"
    assert process.call_args.args[0][-3:] == ["resume", THREAD, "-"]
    assert not env.provider.calls


@pytest.fixture
def registered_acp(agent, monkeypatch):
    """Exercise the existing ACP adapter without enabling it for managed P1 by default."""
    if agent == "agy":
        spec = fbot.AgentSpec(("ask", "full_access"), "ACP", cli_adapter=cli.stream_local_cli_chat)
        monkeypatch.setitem(fbot.AGENTS, agent, spec)


@pytest.mark.usefixtures("registered_acp")
@pytest.mark.parametrize("agent", ["codex", "agy"])
def test_full(env, process, agent):
    body = dict(STUDIO, agent_type=agent, permission_mode="full_access")
    assert events(env.client.post(URL, json=body))[-1]["code"] == "unsupported"
    process.assert_not_called()
    change(env.store, Ref(Space("a"), Kind.PROJECT), permission_mode="full-access")
    if agent == "agy":
        process.rows = ACP
    assert events(env.client.post(URL, json=body))[-1]["type"] == "done"
    if agent == "codex":
        assert "--dangerously-bypass-approvals-and-sandbox" in process.call_args.args[0]
    else:
        assert process.call_args.args[0] == ["agy", "acp"]
        assert "yes" in str(process.proc.stdin.write.call_args_list)


@pytest.mark.usefixtures("registered_acp")
@pytest.mark.parametrize("agent", ["native", "agy"])
def test_approval(env, process, agent, monkeypatch):
    process.rows = ACP
    env.provider.tools = [("ws_read_file", {"path": "read.txt"})]
    monkeypatch.setattr(fbot.approval_manager, "wait",
                        lambda key: fbot.approval_manager.resolve(key, "approved").status)
    frames = events(env.client.post(URL, json=dict(AGY, agent_type=agent, prompt_envelope="prefix")))
    assert [f["type"] for f in frames if "approval_id" in f] == ["approval_required", "approval_resolved"]
    assert frames[-1]["type"] == "done"
    if agent == "agy":
        assert process.call_args.kwargs["cwd"] == str(env.work / "a")
        assert "yes" in str(process.proc.stdin.write.call_args_list)
    else:
        prompt = env.provider.calls[0][0].messages[0]["content"]
        assert prompt.startswith("prefix") and "SOUL.md" in prompt and "MEMORY.md" in prompt
        assert frames[-1]["trace"][-1]["type"] == "tool_result"


def test_native_default(env, process):
    assert events(env.client.post(URL, json=FLOW))[-1]["answer"] == "回答"
    process.assert_not_called()


def test_invalid(env, process, monkeypatch):
    for path in (env.work / "absent", env.work / "a" / "read.txt", env.work / "b"):
        assert env.client.post(URL, json=dict(AGY, cwd=str(path))).status_code == 400
    for body in (dict(CODEX, permission_mode="ask"), dict(AGY, permission_mode="read_only")):
        assert events(env.client.post(URL, json=body))[-1]["code"] == "unsupported"
    monkeypatch.setattr(cli, "resolve_executable", lambda name: None)
    assert events(env.client.post(URL, json=CODEX))[-1]["code"] == "unavailable"
    process.assert_not_called()


@pytest.mark.parametrize("rows,exit_code,stderr,code", [
    ([MESSAGE], 0, "", "cli_failed"), (SUCCESS, 1, "not logged in", "not_logged_in"),
    ([dict(type="turn.failed", error="timeout")], 1, "", "timeout"),
    ([], 1, "private", "cli_failed")])
def test_failed(env, process, rows, exit_code, stderr, code):
    process.rows, process.exit, process.stderr = rows, exit_code, stderr
    frames = events(env.client.post(URL, json=CODEX))
    assert frames[-1]["code"] == code and "retryable" in frames[-1]
    assert "private" not in str(frames)
    assert not list(env.sessions.store.base_dir.rglob("*.history"))


@pytest.mark.usefixtures("registered_acp")
@pytest.mark.parametrize("agent", ["native", "codex", "agy"])
def test_cancel(env, process, monkeypatch, agent):
    kill = Mock()
    monkeypatch.setattr(cli.subprocess, "run", kill)
    monkeypatch.setattr(fbot, "WINDOWS", True)
    process.rows = ACP if agent == "agy" else SUCCESS
    body = {"native": FLOW, "codex": CODEX, "agy": AGY}[agent]

    async def run():
        response = await env.endpoint(ctx.ChatRequest(**body), env.factory)
        async for chunk in response.body_iterator:
            frame = json.loads(chunk.decode().split("data: ")[1])
            if frame["type"] == ("approval_required" if agent == "agy" else "delta"):
                if agent != "native":
                    process.proc.poll.return_value = None
                    kill.side_effect = lambda *a, **kw: setattr(process.proc.poll, "return_value", 1)
                url = "/api/p1/runs/" + frame["run_id"] + "/cancel"
                assert env.client.post(url).json()["cancelled"]
                assert env.client.post(url).status_code == 404
        assert frame["code"] == "cancelled"
        await response.aclose()

    asyncio.run(run())
    if agent != "native":
        assert kill.call_args.args[0][0].endswith("taskkill.exe")
        assert kill.call_args.args[0][1:] == ["/PID", "12345", "/T", "/F"]
    else:
        assert env.provider.closed.is_set()
    assert not fbot.approval_manager.list_pending()
    assert not list(env.sessions.store.base_dir.rglob("*.history"))
    assert events(env.client.post(URL, json=dict(body, agent_type="native", permission_mode=None)))[-1]["type"] == "done"


def test_cancel_while_provider_blocked(env):
    env.provider.block.clear()

    async def run():
        response = await env.endpoint(ctx.ChatRequest(**FLOW), env.factory)
        try:
            async for chunk in response.body_iterator:
                frame = json.loads(chunk.decode().split("data: ")[1])
                if frame["type"] == "delta":
                    break
            task = asyncio.create_task(anext(response.body_iterator))
            await asyncio.sleep(.05)
            assert env.client.post("/api/p1/runs/" + frame["run_id"] + "/cancel").status_code == 200
            assert b'"cancelled"' in await asyncio.wait_for(task, 1)
        finally:
            await response.aclose()
            env.provider.block.set()

    asyncio.run(run())
    assert env.provider.closed.wait(1)
    assert not list(env.sessions.store.base_dir.rglob("*.history"))
    assert events(env.client.post(URL, json=FLOW))[-1]["type"] == "done"


def test_deadline(env, process, monkeypatch):
    released = threading.Event()

    def blocked():
        released.wait(4)
        yield MESSAGE

    process.rows = blocked()
    process.exit = None
    monkeypatch.setattr(fbot, "CLI_TIMEOUT", .1)
    monkeypatch.setattr(fbot, "WINDOWS", True)

    def kill(*args, **kwargs):
        process.proc.poll.return_value = 1
        released.set()

    monkeypatch.setattr(cli.subprocess, "run", kill)
    frames = events(env.client.post(URL, json=CODEX))
    assert released.is_set() and frames[-1]["code"] == "timeout" and frames[-1]["retryable"]
    assert not list(env.sessions.store.base_dir.rglob("*.history"))


def test_acp_rejects_automatic_edits(env, process):
    process.rows = [ACP[0], dict(id=2, result=dict(sessionId="s", configOptions=[
        dict(id="mode", currentValue="accept-edits")]))]
    frames = events(env.client.post(URL, json=AGY))
    assert frames[-1]["code"] == "unsupported"
    assert "session/prompt" not in str(process.proc.stdin.write.call_args_list)


def test_native_read_only(env, process):
    env.provider.tools = [("ws_read_file", {"path": "read.txt"}), ("ws_write_file", {"path": "new"})]
    frames = events(env.client.post(URL, json=dict(STUDIO, agent_type="native", permission_mode="read_only")))
    assert [item["type"] for item in frames[-1]["trace"]] == ["tool_call", "tool_result", "tool_call", "error"]
    process.assert_not_called()
