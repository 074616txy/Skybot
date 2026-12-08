"""测试收件箱持久化、前哨灵动岛联动、双端审批同步与异常沉淀。

独立脚本运行：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_inbox_and_island.py
"""

from __future__ import annotations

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

from fastapi.testclient import TestClient

import app.agents.skybot as skybot_module
import app.main as main_module
from app.core.llm.errors import LLMError
from app.inbox import InboxStore
from app.main import app, approval_manager, sessions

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
    orig_inbox_store = main_module.inbox_store
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        inbox_file = tmp_path / "inbox" / "items.json"
        temp_store = InboxStore(storage_path=inbox_file, max_items=50)
        main_module.inbox_store = temp_store

        try:
            client = TestClient(app)

            print("\n=== 1. InboxStore 基础持久化与统计计数 ===")
            d1 = temp_store.create_item(
                kind="decision",
                priority="high",
                title="选择缓存方案",
                body="Redis vs 内存 LRU",
                project_id="skybot-workspace",
                project_name="Skybot",
                options=[
                    {"id": "opt-1", "label": "内存 LRU", "style": "primary", "recommended": True},
                    {"id": "opt-2", "label": "Redis", "style": "default", "recommended": False},
                ],
            )
            u1 = temp_store.create_item(
                kind="result",
                priority="normal",
                title="后台检索完成",
                body="已检索 12 份文档",
                project_id=None,
            )
            items, counts = temp_store.list_items()
            check("新建 decision 默认进入 needs_you，result 进入 unread", d1["status"] == "needs_you" and u1["status"] == "unread")
            check("counts 正确统计 needs_you / unread / badge", counts["needs_you"] == 1 and counts["unread"] == 1 and counts["badge"] == 2, str(counts))

            # mark_all_read 只清理 unread，保留 needs_you
            changed = temp_store.mark_all_read()
            _, counts_after_read = temp_store.list_items()
            check("mark_all_read 仅清理 unread 且保留 needs_you", changed == 1 and counts_after_read["needs_you"] == 1 and counts_after_read["unread"] == 0, str(counts_after_read))

            # 从磁盘重新加载依然保留完整状态
            reloaded_store = InboxStore(storage_path=inbox_file)
            reloaded_items, _ = reloaded_store.list_items()
            check("重新实例化 InboxStore 持久化不丢失", len(reloaded_items) == 2 and any(it["id"] == d1["id"] for it in reloaded_items))

            print("\n=== 2. 收件箱 REST API 全链路 ===")
            res_post = client.post(
                "/inbox",
                json={
                    "kind": "decision",
                    "priority": "high",
                    "title": "API 创建决策卡",
                    "body": "请确认是否合并 PR",
                    "options": [
                        {"id": "yes", "label": "确认合并", "style": "primary", "recommended": True},
                        {"id": "no", "label": "暂不合并", "style": "danger", "recommended": False},
                    ],
                },
            )
            check("POST /inbox 创建成功返回 201", res_post.status_code == 201, res_post.text)
            created_id = res_post.json()["id"]

            res_filter = client.get("/inbox", params={"status": "needs_you"})
            check("GET /inbox?status=needs_you 过滤正确", res_filter.status_code == 200 and all(it["status"] == "needs_you" for it in res_filter.json()["items"]))

            res_resolve = client.post(
                f"/inbox/{created_id}/resolve",
                json={"option_id": "yes", "reply_text": "立即合并"},
            )
            check(
                "POST /inbox/{id}/resolve 记录选项与自定义意见并标为 done",
                res_resolve.status_code == 200
                and res_resolve.json()["status"] == "done"
                and res_resolve.json()["resolution"]["option_label"] == "确认合并"
                and res_resolve.json()["resolution"]["reply_text"] == "立即合并",
                res_resolve.text,
            )

            res_patch = client.patch(f"/inbox/{created_id}", json={"status": "archived"})
            check("PATCH /inbox/{id} 切换归档状态成功", res_patch.status_code == 200 and res_patch.json()["status"] == "archived")

            res_del = client.delete(f"/inbox/{created_id}")
            check("DELETE /inbox/{id} 删除成功", res_del.status_code == 200 and res_del.json()["deleted"] is True)

            print("\n=== 3. 收件箱 / 灵动岛与 ApprovalManager 双向联动 ===")
            # 正向：后台挂起高危审批 -> 收件箱自动出现审批卡 -> 收件箱 resolve 放行并唤醒线程
            result_holder: dict[str, str] = {}
            pending = approval_manager.create(
                tool="ws_write_file",
                args={"path": "demo.txt", "content": "ok"},
                risk="write",
                summary="写入 demo.txt",
                bot_id="bot",
                session_id="skybot-bot",
                project_id="skybot-workspace",
            )

            def _wait_worker():
                result_holder["status"] = approval_manager.wait(pending.id, timeout=5.0)

            t_wait = threading.Thread(target=_wait_worker, daemon=True)
            t_wait.start()

            needs_list = client.get("/inbox", params={"status": "needs_you"}).json()["items"]
            apr_inbox = next((it for it in needs_list if it.get("approval_id") == pending.id), None)
            check("approval_manager.create 自动在收件箱生成高危审批卡", apr_inbox is not None and apr_inbox["kind"] == "approval", str(needs_list))

            assert apr_inbox is not None
            r_inb_ok = client.post(
                f"/inbox/{apr_inbox['id']}/resolve",
                json={"decision": "approved", "reply_text": "灵动岛前哨批准"},
            )
            t_wait.join(timeout=2.0)
            check("通过收件箱接口批准后，唤醒阻塞审批线程返回 approved", r_inb_ok.status_code == 200 and result_holder.get("status") == "approved", str(result_holder))
            check("通过收件箱批准后，卡片状态同步变为 done", r_inb_ok.json()["status"] == "done")

            # 反向：直接调 /approvals/{id} 拒绝 -> 收件箱卡片自动同步 done
            result_holder2: dict[str, str] = {}
            pending2 = approval_manager.create(
                tool="ws_run_command",
                args={"command": "dir"},
                risk="exec",
                summary="执行命令 dir",
                bot_id="bot",
                session_id="skybot-bot",
            )

            def _wait_worker2():
                result_holder2["status"] = approval_manager.wait(pending2.id, timeout=5.0)

            t_wait2 = threading.Thread(target=_wait_worker2, daemon=True)
            t_wait2.start()

            r_apr_no = client.post(
                f"/approvals/{pending2.id}",
                json={"decision": "rejected", "reason": "消息流卡片点击拒绝"},
            )
            t_wait2.join(timeout=2.0)
            check("在消息流调用 POST /approvals/{id} 拒绝成功唤醒线程", r_apr_no.status_code == 200 and result_holder2.get("status") == "rejected")

            all_items = client.get("/inbox").json()["items"]
            synced_item = next((it for it in all_items if it.get("approval_id") == pending2.id), None)
            check(
                "反向联动：/approvals/{id} 拒绝后，收件箱卡片自动同步为 done 且记录 rejected",
                synced_item is not None
                and synced_item["status"] == "done"
                and synced_item["resolution"]["decision"] == "rejected",
                str(synced_item),
            )

            print("\n=== 4. /chat/stream 异常自动沉淀进收件箱 ===")
            class _FailingProvider:
                def stream(self, request, profile):
                    raise LLMError(code="upstream_error", user_message="模拟上游接口失败", retryable=True)

            dummy_profile = SimpleNamespace(
                id="mock-model",
                label="Mock Model",
                provider="openai",
                model="mock-model",
                base_url="http://127.0.0.1:9999",
                api_key="dummy",
            )
            test_sid = "inbox-err-test-session"
            with (
                patch.object(main_module.bot_store, "get_bot", return_value=None),
                patch.object(main_module.bot_store, "build_bot_system_prompt", return_value=""),
                patch.object(main_module, "_resolve_profile", return_value=dummy_profile),
                patch.object(skybot_module, "get_provider", return_value=_FailingProvider()),
                patch.object(skybot_module.aihot_mcp, "get_tools_definition", return_value=[]),
            ):
                sse_res = client.post(
                    "/chat/stream",
                    json={"question": "触发一次错误", "session_id": test_sid, "bot_id": "bot"},
                )
            sessions.delete_session(test_sid)
            check("/chat/stream 返回 200 SSE 流并含 error 帧", sse_res.status_code == 200 and "event: error" in sse_res.text)

            err_items = client.get("/inbox", params={"kind": "error"}).json()["items"]
            check(
                "/chat/stream 的 error 自动沉淀进收件箱 unread 队列",
                any(it.get("session_id") == test_sid and it["status"] == "unread" and "模拟上游接口失败" in it["body"] for it in err_items),
                str(err_items),
            )

            cli_sid = "inbox-cli-err-test-session"
            with (
                patch.object(
                    main_module.bot_store,
                    "get_bot",
                    return_value={"id": "cli-test", "name": "CLI 助手", "cli_agent": "agy", "default_model": None},
                ),
                patch.object(main_module.bot_store, "build_bot_system_prompt", return_value=""),
                patch.object(
                    main_module,
                    "stream_local_cli_chat",
                    return_value=iter([{"type": "error", "message": "模拟本地 CLI 失败", "retryable": True}]),
                ),
            ):
                cli_res = client.post(
                    "/chat/stream",
                    json={"question": "触发本地 CLI 错误", "session_id": cli_sid, "bot_id": "cli-test"},
                )
            sessions.delete_session(cli_sid)
            check("CLI 路径 /chat/stream 返回 200 SSE 并含 error 帧", cli_res.status_code == 200 and "event: error" in cli_res.text)

            err_items_cli = client.get("/inbox", params={"kind": "error"}).json()["items"]
            check(
                "CLI 路径的 error 同样自动沉淀进收件箱 unread 队列",
                any(
                    it.get("session_id") == cli_sid
                    and it["status"] == "unread"
                    and "模拟本地 CLI 失败" in it["body"]
                    and it.get("bot_name") == "CLI 助手"
                    for it in err_items_cli
                ),
                str(err_items_cli),
            )
        finally:
            main_module.inbox_store = orig_inbox_store

    print(f"\n总结：{passed} 通过，{failed} 失败")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
