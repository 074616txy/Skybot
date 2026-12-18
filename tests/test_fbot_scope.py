"""Managed P1 allowlist and cancellation reporting, with offline CLI doubles."""
import asyncio
import json
from unittest.mock import Mock

import pytest

from test_fbot import AGY, CODEX, URL, Kind, Ref, Space, change, cli, ctx, env, events, fbot, process


def test_probe_only(env, monkeypatch):
    monkeypatch.setattr(cli, "resolve_executable", lambda name: name)
    probe = Mock(return_value=Mock(stdout="1.5.31"))
    monkeypatch.setattr(cli.subprocess, "run", probe)
    native, codex, agy = env.client.get("/api/p1/agents").json()["agents"]
    assert [call.args[0] for call in probe.call_args_list] == [["codex", "--version"], ["agy", "--version"]]
    assert native["implemented"] and codex["implemented"]
    assert codex["login_status"] == agy["login_status"] == "unknown"
    assert agy["installed"] and agy["version"] == "1.5.31" and not agy["implemented"]
    assert not any(agy["capabilities"].values())


@pytest.mark.parametrize("mode", [None, "ask", "read_only", "full_access", "full-access", "auto"])
def test_unsupported_agy(env, process, mode):
    change(env.store, Ref(Space("a"), Kind.PROJECT), permission_mode="full-access")
    body = dict(AGY, permission_mode=mode)
    frame, = events(env.client.post(URL, json=body))
    assert frame["type"] == "error" and frame["code"] == "unsupported"
    assert frame["retryable"] is False
    assert env.client.post(URL, json=dict(CODEX, cli_agent_override="agy")).status_code == 400
    assert env.client.post(URL, json=dict(body, workspace_mode=None)).status_code == 422
    process.assert_not_called()
    assert not env.provider.calls
    assert not list(env.sessions.store.base_dir.rglob("*.owner"))
    assert not list(env.sessions.store.base_dir.rglob("*.history"))


@pytest.mark.parametrize("cleanup", ["tree_unconfirmed", "stop_failed"])
def test_taskkill_failure(env, process, monkeypatch, cleanup):
    monkeypatch.setattr(fbot, "WINDOWS", True)
    monkeypatch.setattr(cli.subprocess, "run", Mock(side_effect=OSError()))

    async def run():
        response = await env.endpoint(ctx.ChatRequest(**CODEX), env.factory)
        try:
            async for chunk in response.body_iterator:
                frame = json.loads(chunk.decode().split("data: ")[1])
                if frame["type"] == "delta":
                    process.proc.poll.return_value = None
                    if cleanup == "stop_failed":
                        process.proc.kill.side_effect = OSError()
                    result = env.client.post("/api/p1/runs/" + frame["run_id"] + "/cancel").json()
                    assert result["cancelled"] and result["cleanup"] == cleanup
            assert frame["code"] == "cancelled" and frame["cleanup"] == cleanup
            process.proc.kill.assert_called_once()
        finally:
            await response.aclose()

    asyncio.run(run())
    assert not list(env.sessions.store.base_dir.rglob("*.history"))
    assert events(env.client.post(URL, json=CODEX))[-1]["type"] == "done"
