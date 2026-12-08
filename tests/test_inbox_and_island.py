"""测试收件箱持久化、前哨灵动岛联动、双端审批同步与异常沉淀。

独立脚本运行：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_inbox_and_island.py
"""

from __future__ import annotations

import json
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
from app.core.llm.types import StreamDoneEvent, TextDeltaEvent, ToolCallData, ToolCallsReadyEvent
from app.inbox import InboxStore
from app.main import app, approval_manager, sessions
from app.tools.owner_ask import ASK_OWNER_TOOL_NAME, extract_cli_ask_owner_blocks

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

            print("\n=== 5. Bot 主动请示工具 / CLI 协议与后台唤醒续跑闭环 ===")
            raw_cli = (
                "环境变量已修正，但需要你重启软件才能继承新变量。\n\n"
                "[SKYBOT_ASK_OWNER]\n"
                "```json\n"
                '{"title":"请重启客户端继承新环境变量","context":"DEEPSEEK_API_KEY 已写入用户变量","ask_type":"action","options":["重启好了，继续","暂缓"]}\n'
                "```\n"
                "[/SKYBOT_ASK_OWNER]"
            )
            cleaned_cli, parsed_blocks = extract_cli_ask_owner_blocks(raw_cli)
            check(
                "extract_cli_ask_owner_blocks 正确提取 action 块并剥离原始标记",
                "[SKYBOT_ASK_OWNER]" not in cleaned_cli
                and "环境变量已修正" in cleaned_cli
                and len(parsed_blocks) == 1
                and parsed_blocks[0]["ask_type"] == "action"
                and parsed_blocks[0]["options"] == ["重启好了，继续", "暂缓"],
                f"cleaned={cleaned_cli!r}, blocks={parsed_blocks}",
            )

            # 模拟多轮主动协作 Provider：
            # Turn 1 (用户提问): 调用 local_ask_owner 发起 action
            # Turn 2 (主人回应 -> 后台续跑第1次): 再次调用 local_ask_owner 发起第2步 decision，测试原地切回 needs_you
            # Turn 3 (主人再次回应 -> 后台续跑第2次): 直接给出最终答复，测试推进到 unread
            class _ProactiveWorkflowProvider:
                def __init__(self) -> None:
                    self.stage = 0

                def stream(self, request, profile):
                    self.stage += 1
                    if self.stage == 1:
                        yield ToolCallsReadyEvent(
                            tool_calls=[
                                ToolCallData(
                                    id="call_ask_1",
                                    name=ASK_OWNER_TOOL_NAME,
                                    raw_arguments=json.dumps(
                                        {
                                            "title": "请重启 Orca 后通知我继续",
                                            "context": "已完成本地变量修正，需重启进程加载",
                                            "ask_type": "action",
                                            "options": ["已重启完成，继续", "稍后"],
                                            "recommended_index": 0,
                                        },
                                        ensure_ascii=False,
                                    ),
                                )
                            ]
                        )
                        yield StreamDoneEvent()
                        return
                    if self.stage == 2:
                        yield TextDeltaEvent(text="已创建需要你操作的事项，等待你回应后继续。")
                        yield StreamDoneEvent()
                        return
                    if self.stage == 3:
                        # 后台续跑第1轮：再次发起下一步方案选择
                        yield ToolCallsReadyEvent(
                            tool_calls=[
                                ToolCallData(
                                    id="call_ask_2",
                                    name=ASK_OWNER_TOOL_NAME,
                                    raw_arguments=json.dumps(
                                        {
                                            "title": "环境变量已生效，是否顺便运行集成验证？",
                                            "context": "检测到新变量已加载，是否立即跑一轮连通性检测？",
                                            "ask_type": "decision",
                                            "options": ["运行检测", "直接结束"],
                                            "recommended_index": 0,
                                        },
                                        ensure_ascii=False,
                                    ),
                                )
                            ]
                        )
                        yield StreamDoneEvent()
                        return
                    if self.stage == 4:
                        yield TextDeltaEvent(text="请决定是否运行检测。")
                        yield StreamDoneEvent()
                        return
                    # 后台续跑第2轮：最终完成
                    yield TextDeltaEvent(text="连通性检测全部通过（200 OK），本次故障已彻底闭环。")
                    yield StreamDoneEvent()

            proactive_provider = _ProactiveWorkflowProvider()
            wf_sid = "proactive-workflow-session"
            with (
                patch.object(
                    main_module.bot_store,
                    "get_bot",
                    return_value={"id": "bot", "name": "白珑", "provider": "any", "default_model": None, "cli_agent": None},
                ),
                patch.object(main_module.bot_store, "build_bot_system_prompt", return_value="你是协同助手"),
                patch.object(main_module, "_resolve_profile", return_value=dummy_profile),
                patch.object(skybot_module, "get_provider", return_value=proactive_provider),
                patch.object(skybot_module.aihot_mcp, "get_tools_definition", return_value=[]),
            ):
                wf_res = client.post(
                    "/chat/stream",
                    json={"question": "帮我修一下 DeepSeek 连接", "session_id": wf_sid, "bot_id": "bot"},
                )
                check(
                    "Bot 调用 local_ask_owner 时 SSE 下发 inbox_created 事件",
                    wf_res.status_code == 200 and "event: inbox_created" in wf_res.text,
                    wf_res.text[:300],
                )

                wf_needs = client.get("/inbox", params={"status": "needs_you"}).json()["items"]
                wf_item = next((it for it in wf_needs if it.get("session_id") == wf_sid and it["kind"] == "action"), None)
                check(
                    "收件箱创建 action 事项且带初始时间线",
                    wf_item is not None and len(wf_item.get("timeline", [])) == 1,
                    str(wf_needs),
                )
                assert wf_item is not None
                wf_id = wf_item["id"]

                # 主人第1次回应 -> 立即返回 in_progress 并触发后台第1次续跑（预期再次发起 decision 回到 needs_you）
                r_step1 = client.post(
                    f"/inbox/{wf_id}/resolve",
                    json={"option_id": "opt-1", "reply_text": "已经重启完啦", "resume_bot": True},
                )
                check(
                    "主人回应后事项立即变为 in_progress 等待后台续跑",
                    r_step1.status_code == 200 and r_step1.json()["status"] == "in_progress",
                    r_step1.text,
                )

                # 等待后台续跑第1轮完成（重新拉回 needs_you）
                cur = None
                deadline = time.time() + 4.0
                while time.time() < deadline:
                    all_now = client.get("/inbox").json()["items"]
                    cur = next((it for it in all_now if it["id"] == wf_id), None)
                    if cur and cur["status"] == "needs_you" and cur["kind"] == "decision":
                        break
                    time.sleep(0.03)
                check(
                    "后台续跑第1轮再次发起请求后，原地追加时间线并切回 needs_you",
                    cur is not None
                    and cur["status"] == "needs_you"
                    and cur["kind"] == "decision"
                    and len(cur.get("timeline", [])) >= 3,
                    str(cur),
                )

                # 主人第2次回应 -> 后台续跑第2轮产出最终答案 -> 切回 unread 通知主人验收
                r_step2 = client.post(
                    f"/inbox/{wf_id}/resolve",
                    json={"option_id": "opt-1", "resume_bot": True},
                )
                check("主人第2次回应后再次进入 in_progress", r_step2.status_code == 200 and r_step2.json()["status"] == "in_progress")

                final_item = None
                deadline2 = time.time() + 4.0
                while time.time() < deadline2:
                    all_now = client.get("/inbox").json()["items"]
                    final_item = next((it for it in all_now if it["id"] == wf_id), None)
                    if final_item and final_item["status"] == "unread":
                        break
                    time.sleep(0.03)
                check(
                    "后台续跑完成后写入最终 Bot 进展并转为 unread 等待验收",
                    final_item is not None
                    and final_item["status"] == "unread"
                    and len(final_item.get("timeline", [])) >= 5
                    and "200 OK" in final_item["timeline"][-1]["text"],
                    str(final_item),
                )

            sessions.delete_session(wf_sid)

            # resume_bot=False 时直接完结为 done
            no_resume_item = temp_store.create_item(
                kind="decision",
                title="仅记录不唤醒",
                body="无需唤醒 Bot",
                bot_id="bot",
            )
            r_no_resume = client.post(
                f"/inbox/{no_resume_item['id']}/resolve",
                json={"option_id": "confirm", "resume_bot": False},
            )
            check(
                "关闭 resume_bot 时直接标为 done 而不切 in_progress",
                r_no_resume.status_code == 200 and r_no_resume.json()["status"] == "done",
                r_no_resume.text,
            )
        finally:
            main_module.inbox_store = orig_inbox_store

    print(f"\n总结：{passed} 通过，{failed} 失败")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
