"""B2-3 离线验收脚本：灵动岛全局悬停与就地直答（含三态审批）、真实上下文占用与 /compact 压缩。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_b2_island_and_compact.py
"""

from __future__ import annotations

import atexit
import json
import os
import re
import sys
import tempfile
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-b2-island-env-")
atexit.register(_ISOLATED_TMP.cleanup)
for _env_key, _filename in (
    ("SKYBOT_VAULT_PATH", "secrets.json"),
    ("SKYBOT_SETTINGS_PATH", "settings.json"),
    ("SKYBOT_USAGE_LEDGER_PATH", "usage_ledger.jsonl"),
    ("SKYBOT_MODEL_FEEDBACK_PATH", "model_feedback.jsonl"),
    ("SKYBOT_CAPABILITY_OVERRIDE_PATH", "model_capabilities_override.json"),
):
    os.environ.setdefault(_env_key, str(Path(_ISOLATED_TMP.name) / _filename))

from fastapi.testclient import TestClient  # noqa: E402

import app.agents.skybot as skybot_module  # noqa: E402
import app.main as main_module  # noqa: E402
from app.bots.store import BotStore  # noqa: E402
from app.core.approvals import ApprovalManager  # noqa: E402
from app.core.context_compact import build_context_metrics, compact_session_messages  # noqa: E402
from app.core.llm.types import (  # noqa: E402
    LLMUsage,
    StreamDoneEvent,
    TextDeltaEvent,
    ToolCallData,
    ToolCallsReadyEvent,
)
from app.core.session_manager import SessionManager  # noqa: E402
from app.inbox import InboxStore  # noqa: E402
from app.memory.session_store import SessionStore  # noqa: E402
from app.projects.store import ProjectStore  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def _parse_sse(raw: str) -> list[dict]:
    events: list[dict] = []
    for block in re.split(r"\r?\n\r?\n", raw):
        if not block.strip():
            continue
        data_lines = [line[5:].lstrip() for line in block.splitlines() if line.startswith("data:")]
        if not data_lines:
            continue
        try:
            events.append(json.loads("\n".join(data_lines)))
        except json.JSONDecodeError:
            continue
    return events


def main() -> int:
    print("\n=== 1. 三态审批：仅本次允许 / 本会话内允许 / 删除会话清理 ===")
    orig_sessions = main_module.sessions
    orig_projects = main_module.project_store
    orig_bots = main_module.bot_store
    orig_inbox = main_module.inbox_store
    orig_approval = main_module.approval_manager

    with tempfile.TemporaryDirectory(prefix="skybot-b2-3-") as tmp:
        tmp_path = Path(tmp)
        temp_store = SessionStore(base_dir=tmp_path / "sessions")
        temp_mgr = SessionManager(store=temp_store, max_rounds=10)
        temp_projects = ProjectStore(base_dir=tmp_path / "projects")
        temp_bots = BotStore(base_dir=tmp_path / "bots")
        temp_inbox = InboxStore(storage_path=tmp_path / "inbox.json")
        temp_approval = ApprovalManager(default_timeout=3.0)

        def _on_apr_created(item):
            temp_inbox.create_item(
                kind="approval",
                priority="high",
                title=f"需要审批 · {item.tool}",
                body=item.summary,
                bot_id=item.bot_id,
                session_id=item.session_id,
                project_id=item.project_id,
                approval_id=item.id,
                tool_name=item.tool,
                tool_args=item.args,
            )

        def _on_apr_resolved(item):
            linked = temp_inbox.find_by_approval_id(item.id)
            if linked and linked.get("status") == "needs_you":
                temp_inbox.resolve_item(
                    linked["id"],
                    option_id=("approved_session" if item.scope == "session" else item.status),
                    decision=("approved" if item.status == "approved" else "rejected"),
                    reply_text=item.reason,
                    mark_done=True,
                )

        temp_approval.add_listener(on_created=_on_apr_created, on_resolved=_on_apr_resolved)

        main_module.sessions = temp_mgr
        main_module.project_store = temp_projects
        main_module.bot_store = temp_bots
        main_module.inbox_store = temp_inbox
        main_module.approval_manager = temp_approval

        try:
            ws = tmp_path / "workspace"
            ws.mkdir(parents=True, exist_ok=True)
            proj = temp_projects.create_project({"name": "B2-3 项目", "workspace_path": str(ws)})
            pid = proj["id"]
            client = TestClient(main_module.app)

            # 1a. 单纯 scope="once" 两次仍会触发审批；scope="session" 之后免再次审批
            class _WriteToolProvider:
                def __init__(self, filename: str, content: str):
                    self.filename = filename
                    self.content = content
                    self.turn = 0

                def stream(self, request, profile):
                    self.turn += 1
                    if self.turn == 1:
                        yield ToolCallsReadyEvent(
                            tool_calls=[
                                ToolCallData(
                                    id=f"call_{self.turn}",
                                    name="ws_write_file",
                                    raw_arguments=json.dumps({"path": self.filename, "content": self.content}),
                                )
                            ]
                        )
                        yield StreamDoneEvent(
                            usage=LLMUsage(
                                input_tokens=100,
                                output_tokens=20,
                                cache_read_tokens=40,
                                cache_write_tokens=10,
                            )
                        )
                    else:
                        yield TextDeltaEvent(text=f"已写入 {self.filename}")
                        yield StreamDoneEvent(
                            usage=LLMUsage(
                                input_tokens=1200,
                                output_tokens=300,
                                cache_read_tokens=800,
                                cache_write_tokens=200,
                            )
                        )

            dummy_profile = SimpleNamespace(
                id="mock-claude",
                label="Claude",
                provider="anthropic",
                model="claude-sonnet-4-5",
                base_url="http://127.0.0.1:9999",
                api_key="dummy",
            )

            sid_a = "sess-approval-a"
            apr_once_seen: list[str] = []

            def _auto_approve_thread(target_scope: str, *, via_inbox: bool = False):
                deadline = time.time() + 3.0
                while time.time() < deadline:
                    pending = client.get("/approvals").json()["approvals"]
                    if pending:
                        aid = pending[0]["approval_id"]
                        apr_once_seen.append(aid)
                        if via_inbox:
                            items = client.get("/inbox", params={"status": "needs_you"}).json()["items"]
                            hit = next((it for it in items if it.get("approval_id") == aid), None)
                            if hit:
                                client.post(
                                    f"/inbox/{hit['id']}/resolve",
                                    json={
                                        "decision": "approved",
                                        "option_id": "approved_session" if target_scope == "session" else "approved",
                                        "approval_scope": target_scope,
                                    },
                                )
                                return
                        client.post(f"/approvals/{aid}", json={"decision": "approved", "scope": target_scope})
                        return
                    time.sleep(0.02)

            with (
                patch.object(main_module, "_resolve_profile", return_value=dummy_profile),
                patch.object(skybot_module, "get_provider", side_effect=lambda *_: _WriteToolProvider("a1.txt", "1")),
                patch.object(skybot_module.aihot_mcp, "get_tools_definition", return_value=[]),
            ):
                t1 = threading.Thread(target=_auto_approve_thread, args=("once",), daemon=True)
                t1.start()
                r1 = client.post(
                    "/chat/stream",
                    json={"question": "写 a1", "session_id": sid_a, "bot_id": "bot", "project_id": pid, "permission_mode": "accept_edits"},
                )
                t1.join(timeout=2.0)

            check("scope=once 第1次执行会触发审批并返回 200", r1.status_code == 200 and len(apr_once_seen) == 1 and (ws / "a1.txt").read_text(encoding="utf-8") == "1")

            # 第2次调用：仍会弹出审批；这次选 via_inbox=True + approval_scope="session"
            with (
                patch.object(main_module, "_resolve_profile", return_value=dummy_profile),
                patch.object(skybot_module, "get_provider", side_effect=lambda *_: _WriteToolProvider("a2.txt", "2")),
                patch.object(skybot_module.aihot_mcp, "get_tools_definition", return_value=[]),
            ):
                t2 = threading.Thread(target=_auto_approve_thread, args=("session",), kwargs={"via_inbox": True}, daemon=True)
                t2.start()
                r2 = client.post(
                    "/chat/stream",
                    json={"question": "写 a2", "session_id": sid_a, "bot_id": "bot", "project_id": pid, "permission_mode": "accept_edits"},
                )
                t2.join(timeout=2.0)

            check("scope=once 后第2次仍需审批，且收件箱 resolve scope=session 放行", r2.status_code == 200 and len(apr_once_seen) == 2 and (ws / "a2.txt").read_text(encoding="utf-8") == "2")
            check("会话 a 已记录 ws_write_file 白名单", temp_approval.is_session_allowed(sid_a, "ws_write_file"))

            # 第3次同会话调用：不启动任何审批线程也应直接放行！
            with (
                patch.object(main_module, "_resolve_profile", return_value=dummy_profile),
                patch.object(skybot_module, "get_provider", side_effect=lambda *_: _WriteToolProvider("a3.txt", "3")),
                patch.object(skybot_module.aihot_mcp, "get_tools_definition", return_value=[]),
            ):
                r3 = client.post(
                    "/chat/stream",
                    json={"question": "写 a3", "session_id": sid_a, "bot_id": "bot", "project_id": pid, "permission_mode": "accept_edits"},
                )
            events_r3 = _parse_sse(r3.text)
            check(
                "本会话内允许后第3次直接免审批执行",
                r3.status_code == 200
                and not any(ev.get("type") == "approval_required" for ev in events_r3)
                and (ws / "a3.txt").read_text(encoding="utf-8") == "3",
                str(events_r3),
            )

            # 另一独立会话 b 仍必须独立审批（作用域严格按 session 隔离）
            check("另一会话 b 不共享会话 a 的白名单", not temp_approval.is_session_allowed("sess-other-b", "ws_write_file"))

            # 删除会话后清除会话白名单
            del_res = client.delete(f"/sessions/{sid_a}")
            check(
                "DELETE /sessions/{id} 清理本会话审批白名单",
                del_res.status_code == 200 and not temp_approval.is_session_allowed(sid_a, "ws_write_file"),
            )

            print("\n=== 2. SSE done 事件返回真实上下文占用与缓存命中字段 ===")
            done_evs = [ev for ev in events_r3 if ev.get("type") == "done"]
            check("done 事件存在", len(done_evs) == 1, str(events_r3))
            done_ev = done_evs[0]
            check(
                "SSE done 包含准确 usage 衍生上下文与缓存指标",
                done_ev.get("context_used_tokens") == 1500
                and done_ev.get("context_limit_tokens") == 200_000
                and done_ev.get("cache_read_tokens") == 800
                and done_ev.get("cache_write_tokens") == 200
                and done_ev.get("uncached_input_tokens") == 200,
                str(done_ev),
            )

            cli_metrics = build_context_metrics(
                messages=[{"role": "user", "content": "你好"}, {"role": "assistant", "content": "我在"}],
                system_prompt=None,
                model_id="gemini-4-neon",
                provider="agy",
                usage=None,
            )
            check(
                "无上游 usage 时自动回落估算 context_used_tokens 与 1M 窗口",
                cli_metrics["context_used_tokens"] > 0 and cli_metrics["context_limit_tokens"] == 1_000_000,
                str(cli_metrics),
            )

            print("\n=== 3. /api/sessions/{id}/compact 压缩历史并持久化 compact_meta ===")
            cmp_sid = "compact-test-session"
            long_history = []
            for i in range(1, 9):
                long_history.append({"role": "user", "content": f"第{i}轮需求：" + ("详细设计方案与接口约束说明 " * 12)})
                long_history.append({"role": "assistant", "content": f"第{i}轮结论：" + ("已完成对应前后端改动与测试验证 " * 14)})
            temp_mgr.replace_session_messages(cmp_sid, long_history)

            cmp_res = client.post(
                f"/api/sessions/{cmp_sid}/compact",
                json={"keep_recent": 4, "reason": "manual", "model_id": "deepseek-chat"},
            )
            check("/api/sessions/{id}/compact 返回 200", cmp_res.status_code == 200, cmp_res.text)
            cmp_json = cmp_res.json()
            check(
                "压缩后 freed_tokens > 0 且 after_tokens < before_tokens",
                cmp_json["before_tokens"] > cmp_json["after_tokens"] > 0
                and cmp_json["freed_tokens"] == cmp_json["before_tokens"] - cmp_json["after_tokens"]
                and cmp_json["compacted_count"] == len(long_history) - 4
                and cmp_json["kept_count"] == 4,
                str(cmp_json),
            )

            # 重新从存储读取验证 compact_meta 持久化不丢，且普通消息 _sanitize 不掺杂多余 key
            msg_res = client.get(f"/sessions/{cmp_sid}/messages")
            loaded_msgs = msg_res.json()["messages"]
            check(
                "GET /sessions/{id}/messages 保留带 compact_meta 的压缩记录与最近 4 条原消息",
                len(loaded_msgs) == 5
                and loaded_msgs[0]["role"] == "assistant"
                and isinstance(loaded_msgs[0].get("compact_meta"), dict)
                and loaded_msgs[0]["compact_meta"]["freed_tokens"] == cmp_json["freed_tokens"],
                str(loaded_msgs),
            )
            sanitized_plain = SessionStore._sanitize([{"role": "user", "content": "plain"}], "check")
            check("普通消息 _sanitize 仍严格保持仅 role+content", sanitized_plain == [{"role": "user", "content": "plain"}], str(sanitized_plain))

            # 空会话 compact 兜底不报错
            empty_cmp = client.post("/api/sessions/empty-compact-session/compact", json={})
            check("空会话调用 compact 安全返回 0 释放", empty_cmp.status_code == 200 and empty_cmp.json()["freed_tokens"] == 0)

            print("\n=== 4. 前端 B2-3 组件静态契约与安全扫描 ===")
            island_src = (ROOT / "app" / "web" / "src" / "components" / "chat" / "StatusIsland.tsx").read_text(encoding="utf-8")
            composer_src = (ROOT / "app" / "web" / "src" / "components" / "chat" / "ChatComposer.tsx").read_text(encoding="utf-8")
            stream_src = (ROOT / "app" / "web" / "src" / "components" / "chat" / "MessageStream.tsx").read_text(encoding="utf-8")
            workspace_src = (ROOT / "app" / "web" / "src" / "components" / "chat" / "ChatWorkspace.tsx").read_text(encoding="utf-8")
            store_src = (ROOT / "app" / "web" / "src" / "stores" / "chatStreamStore.ts").read_text(encoding="utf-8")

            check("StatusIsland 保留 AUTO_POPPED_KEYS 与群主/悬停全局列表", "AUTO_POPPED_KEYS" in island_src and "data-island-active-sessions" in island_src and "sortGlobalIslandItems" in island_src)
            check("StatusIsland 含就地直答三态审批与去会话里回答", "仅本次允许" in island_src and "本会话内允许" in island_src and "去会话里回答" in island_src and "data-island-inline-reply" in island_src)
            check("ChatComposer 保留 draftRequest 静态字面量与真实上下文/缓存气泡", "setInput(draftRequest.text)" in composer_src and "data-context-popover" in composer_src and "缓存命中率" in composer_src and "压缩对话" in composer_src and "/compact" in composer_src)
            check("MessageStream 含压缩记录条与三态审批卡片", "data-compact-record" in stream_src and "仅本次允许" in stream_src and "本会话内允许" in stream_src)
            check("ChatWorkspace 移除 hardcoded 0.68 假电量并接入 compactSession", "useState(0.68)" not in workspace_src and "compactSession(" in workspace_src and "globalActiveSessions" in workspace_src)
            check("chatStreamStore 保留模型测试静态契约并支持 compactSession", "model_id: selectedModel" in store_src and "selectedModel: null" in store_src and "modelsError: true" in store_src and "compactSessionApi" in store_src)

            unsafe_hits = []
            for p in (ROOT / "app" / "web" / "src").rglob("*.ts*"):
                txt = p.read_text(encoding="utf-8")
                if "dangerouslySetInnerHTML" in txt or ".innerHTML" in txt:
                    unsafe_hits.append(str(p))
            check("前端源码零 dangerouslySetInnerHTML 与 .innerHTML", not unsafe_hits, str(unsafe_hits))

            print(f"\nALL PASSED: {len(PASSED)}/{len(PASSED)} checks")
            return 0
        finally:
            main_module.sessions = orig_sessions
            main_module.project_store = orig_projects
            main_module.bot_store = orig_bots
            main_module.inbox_store = orig_inbox
            main_module.approval_manager = orig_approval


if __name__ == "__main__":
    raise SystemExit(main())
