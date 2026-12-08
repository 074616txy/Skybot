"""测试本地已安装 CLI Agent 探测、开关持久化、Bot 绑定 cli_agent 与 JSON 流翻译。

独立脚本运行：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_local_cli_agents.py
"""

from __future__ import annotations

import io
import json
import sys
import tempfile
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.agents.local_cli import (
    _sanitize_antigravity_env,
    detect_local_agents,
    stream_local_cli_chat,
    update_local_agents_config,
)
from app.bots.store import BotStore

passed = 0
failed = 0


def check(name: str, condition: bool, detail: str = "") -> None:
    global passed, failed
    if condition:
        passed += 1
        print(f"  [PASS] {name}")
    else:
        failed += 1
        print(f"  [FAIL] {name}" + (f" -> {detail}" if detail else ""))


def main() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        cfg_file = tmp_path / "local_agents.json"

        print("\n=== 1. 本机 CLI 探测与开关持久化 ===")
        detected = detect_local_agents(config_path=cfg_file)
        check("detect_local_agents 返回合法结构", isinstance(detected.get("agents"), list) and len(detected["agents"]) >= 6)
        check("包含 claude 与 codex 条目", {a["id"] for a in detected["agents"]} >= {"claude", "codex", "agy", "gemini"})

        updated = update_local_agents_config(
            {"default_agent": "claude", "default_permission": "full_access", "enabled": {"codex": False}},
            config_path=cfg_file,
        )
        check("更新默认代理与权限成功", updated["default_agent"] == "claude" and updated["default_permission"] == "full_access")
        codex_row = next(a for a in updated["agents"] if a["id"] == "codex")
        check("codex 开关已持久化为关闭", codex_row["enabled"] is False)

        print("\n=== 2. BotStore 持久化 cli_agent 字段 ===")
        b_store = BotStore(base_dir=tmp_path / "bots")
        created = b_store.create_bot({"name": "Codex 助手", "cli_agent": "codex"})
        check("创建绑定 cli_agent 的 Bot 成功", created.get("cli_agent") == "codex")
        reloaded = b_store.get_bot(created["id"])
        check("重新读取保留 cli_agent='codex'", reloaded is not None and reloaded.get("cli_agent") == "codex")

        print("\n=== 3. Codex JSONL 输出翻译为 Skybot 标准 SSE ===")
        fake_codex_stdout = "\n".join(
            [
                json.dumps({"type": "thread.started", "thread_id": "t1"}),
                json.dumps({"type": "item.started", "item": {"type": "command_execution", "command": "dir"}}),
                json.dumps({"type": "item.completed", "item": {"type": "command_execution", "aggregated_output": "ok"}}),
                json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "你好，我是本地 Codex 订阅代理！"}}),
            ]
        ) + "\n"
        fake_proc = MagicMock()
        fake_proc.stdin = io.StringIO()
        fake_proc.stdout = io.StringIO(fake_codex_stdout)
        fake_proc.stderr = io.StringIO("")
        fake_proc.wait.return_value = 0
        fake_proc.poll.return_value = 0

        saved_answers: list[str] = []
        with (
            patch("app.agents.local_cli.resolve_executable", return_value="C:\\fake\\codex.cmd"),
            patch("app.agents.local_cli.subprocess.Popen", return_value=fake_proc),
        ):
            events = list(
                stream_local_cli_chat(
                    agent_id="codex",
                    question="你好",
                    history=[],
                    bot_id="codex-bot",
                    on_complete=saved_answers.append,
                )
            )

        ev_types = [e["type"] for e in events]
        done_ev = next((e for e in events if e["type"] == "done"), {})
        check("Codex 事件序列包含 status / trace / delta / done", {"status", "trace", "delta", "done"} <= set(ev_types), str(ev_types))
        check("Codex 文本正确输出并触发历史保存", "本地 Codex 订阅代理" in str(done_ev.get("answer")) and len(saved_answers) == 1)

        print("\n=== 4. Claude stream-json 输出翻译为 Skybot 标准 SSE ===")
        fake_claude_stdout = "\n".join(
            [
                json.dumps(
                    {
                        "type": "assistant",
                        "message": {
                            "content": [
                                {"type": "tool_use", "name": "Read", "input": {"file": "README.md"}},
                                {"type": "text", "text": "你好，我是本地 Claude 订阅代理！"},
                            ]
                        },
                    }
                ),
                json.dumps({"type": "result", "result": "你好，我是本地 Claude 订阅代理！"}),
            ]
        ) + "\n"
        fake_proc2 = MagicMock()
        fake_proc2.stdout = io.StringIO(fake_claude_stdout)
        fake_proc2.stderr = io.StringIO("")
        fake_proc2.wait.return_value = 0
        fake_proc2.poll.return_value = 0

        with (
            patch("app.agents.local_cli.resolve_executable", return_value="C:\\fake\\claude.exe"),
            patch("app.agents.local_cli.subprocess.Popen", return_value=fake_proc2),
        ):
            events2 = list(
                stream_local_cli_chat(
                    agent_id="claude",
                    question="你好",
                    history=[],
                    bot_id="claude-bot",
                )
            )
        done_ev2 = next((e for e in events2 if e["type"] == "done"), {})
        check("Claude stream-json 正确提取文本与工具轨迹", "本地 Claude 订阅代理" in str(done_ev2.get("answer")) and any(t.get("name") == "Read" for t in done_ev2.get("trace", [])))

        print("\n=== 5. Antigravity (agy acp) 环境变量清洗与 JSON-RPC 流式协议 ===")
        sanitized = _sanitize_antigravity_env(
            {
                "PATH": "C:\\Windows",
                "GEMINI_API_KEY": "should-be-removed",
                "GOOGLE_CLOUD_PROJECT": "should-be-removed",
                "AGY_ACP_TEST": "should-be-removed",
                "agy_cli_disable_auto_update": "false",
            }
        )
        check(
            "Antigravity 环境变量清洗移除冲突鉴权变量并设置禁用自动更新",
            "GEMINI_API_KEY" not in sanitized
            and "GOOGLE_CLOUD_PROJECT" not in sanitized
            and "AGY_ACP_TEST" not in sanitized
            and "agy_cli_disable_auto_update" not in sanitized
            and sanitized.get("AGY_CLI_DISABLE_AUTO_UPDATE") == "true",
            str(sanitized),
        )

        # 模拟 agy acp 服务端：初始化 -> 新建会话 -> 设置模型 -> 设置模式 -> 收到 prompt 后发出 delta + 权限询问 + done
        fake_acp_stdout = "\n".join(
            [
                json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"protocolVersion": 1, "agentInfo": {"name": "Antigravity ACP Server", "version": "1.5.25"}}}),
                json.dumps({
                    "jsonrpc": "2.0",
                    "id": 2,
                    "result": {
                        "sessionId": "sess-acp-1",
                        "configOptions": [
                            {"id": "model", "category": "model", "currentValue": "gemini-4-neon", "options": [{"value": "gemini-4-neon", "name": "Gemini 4 Neon"}]}
                        ],
                    },
                }),
                json.dumps({"jsonrpc": "2.0", "id": 3, "result": {"configOptions": []}}),
                json.dumps({"jsonrpc": "2.0", "id": 4, "result": {"configOptions": []}}),
                json.dumps({
                    "jsonrpc": "2.0",
                    "method": "session/update",
                    "params": {
                        "sessionId": "sess-acp-1",
                        "update": {"sessionUpdate": "tool_call", "toolCallId": "tc1", "title": "read_file", "rawInput": {"path": "README.md"}},
                    },
                }),
                json.dumps({
                    "jsonrpc": "2.0",
                    "id": 99,
                    "method": "session/request_permission",
                    "params": {
                        "sessionId": "sess-acp-1",
                        "toolCall": {"toolCallId": "tc2", "title": "run_command"},
                        "options": [{"optionId": "allow_1", "kind": "allow_once", "name": "Allow once"}],
                    },
                }),
                json.dumps({
                    "jsonrpc": "2.0",
                    "method": "session/update",
                    "params": {
                        "sessionId": "sess-acp-1",
                        "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "你好哥哥，我是 "}},
                    },
                }),
                json.dumps({
                    "jsonrpc": "2.0",
                    "method": "session/update",
                    "params": {
                        "sessionId": "sess-acp-1",
                        "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Antigravity Gemini 4 Neon！"}},
                    },
                }),
                json.dumps({"jsonrpc": "2.0", "id": 5, "result": {"stopReason": "end_turn"}}),
            ]
        ) + "\n"

        class _CaptureStdin(io.StringIO):
            def __init__(self) -> None:
                super().__init__()
                self.captured = ""

            def close(self) -> None:
                if not self.closed:
                    self.captured = self.getvalue()
                super().close()

        written_stdin = _CaptureStdin()
        fake_proc3 = MagicMock()
        fake_proc3.stdin = written_stdin
        fake_proc3.stdout = io.StringIO(fake_acp_stdout)
        fake_proc3.stderr = io.StringIO("")
        fake_proc3.poll.return_value = 0

        acp_saved: list[str] = []
        with (
            patch("app.agents.local_cli.resolve_executable", return_value="C:\\fake\\agy.exe"),
            patch("app.agents.local_cli.subprocess.Popen", return_value=fake_proc3),
        ):
            events3 = list(
                stream_local_cli_chat(
                    agent_id="agy",
                    question="你好，你是什么模型？",
                    history=[],
                    bot_id="agy-bot",
                    permission_mode="ask",
                    model_id="gemini-4-neon",
                    on_complete=acp_saved.append,
                )
            )

        done_ev3 = next((e for e in events3 if e["type"] == "done"), {})
        deltas3 = [e["text"] for e in events3 if e["type"] == "delta"]
        sent_frames = [json.loads(ln) for ln in (written_stdin.captured or written_stdin.getvalue()).splitlines() if ln.strip()]
        sent_methods = [f.get("method") for f in sent_frames if "method" in f]
        perm_reply = next((f for f in sent_frames if f.get("id") == 99), {})
        check(
            "Antigravity ACP 按序完成 initialize / session/new / set_config_option / prompt",
            sent_methods[:5] == ["initialize", "session/new", "session/set_config_option", "session/set_config_option", "session/prompt"],
            str(sent_methods),
        )
        check(
            "Antigravity ACP 实时拼接增量 delta 并保存历史",
            "".join(deltas3) == "你好哥哥，我是 Antigravity Gemini 4 Neon！"
            and done_ev3.get("answer") == "你好哥哥，我是 Antigravity Gemini 4 Neon！"
            and len(acp_saved) == 1,
            str(deltas3),
        )
        check(
            "ask 模式下收到 session/request_permission 安全拒绝 (cancelled)",
            perm_reply.get("result", {}).get("outcome", {}).get("outcome") == "cancelled",
            str(perm_reply),
        )

    print(f"\n总结：{passed} 通过，{failed} 失败")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
