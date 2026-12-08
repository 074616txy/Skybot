"""P2（种子版）后端验收脚本：多 Bot 群聊、@路由、local_handoff 接力与防死循环。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_p2_group_orchestration.py
"""

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient

import app.agents.skybot as skybot_module
import app.main as main_module
import app.orchestration.group_runner as group_runner_module
from app.bots.store import BotStore
from app.core.llm.types import StreamDoneEvent, TextDeltaEvent, ToolCallData, ToolCallsReadyEvent
from app.groups.store import GroupStore
from app.inbox.store import InboxStore
from app.orchestration.group_runner import MAX_HANDOFF_DEPTH, resolve_initial_targets
from app.projects.store import ProjectStore

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = ""):
    if not cond:
        raise AssertionError(f"[FAIL] {name} {detail}")
    PASSED.append(name)


def parse_sse(raw: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for frame in raw.split("\n\n"):
        if not frame.strip():
            continue
        ev_name = ""
        data = None
        for line in frame.split("\n"):
            if line.startswith("event:"):
                ev_name = line[6:].strip()
            elif line.startswith("data:"):
                data = json.loads(line[5:].strip())
        if ev_name and data is not None:
            events.append((ev_name, data))
    return events


class _ScriptedStreamProvider:
    """按系统提示词识别当前发言的 Bot，返回可预测的流式事件或工具调用。"""

    def __init__(self, handler):
        self._handler = handler

    def stream(self, request, profile):
        yield from self._handler(request, profile)


def test_router_unit():
    members = [
        {"id": "bot", "name": "bot", "is_leader": False},
        {"id": "bot-2", "name": "助手二号", "is_leader": True},
        {"id": "planner", "name": "规划官", "is_leader": False},
    ]
    # 无 @ 时群主排第 1，其余成员依次跟进
    t0 = resolve_initial_targets("大家来讨论一下架构", members)
    check("未 @ 时群主最先发言、全员依次跟进", [b["id"] for b in t0] == ["bot-2", "bot", "planner"], str(t0))

    # 单个 @名称
    t1 = resolve_initial_targets("请 @规划官 先整理一下", members)
    check("单个 @名称精准命中", [b["id"] for b in t1] == ["planner"], str(t1))

    # 多个 @ 保持书写顺序且不发生前缀误判（@bot-2 不误命中 @bot）
    t2 = resolve_initial_targets("先让 @bot-2 评估，再让 @规划官 汇总", members)
    check("多个 @ 按顺序命中且无前缀串台", [b["id"] for b in t2] == ["bot-2", "planner"], str(t2))

    # 无 Leader 时回退首位并全员依次跟进
    no_leader = [{"id": "a", "name": "A", "is_leader": False}, {"id": "b", "name": "B", "is_leader": False}]
    t3 = resolve_initial_targets("随便聊两句", no_leader)
    check("无 Leader 时首位领衔全员跟进", [b["id"] for b in t3] == ["a", "b"], str(t3))

    # 群级 leader_id 优先于全局 is_leader，并排在第 1 位
    t4 = resolve_initial_targets("大家开会", members, leader_id="planner")
    check("群级 leader_id 优先排首位并带全员跟进", [b["id"] for b in t4] == ["planner", "bot", "bot-2"], str(t4))


def run_integration_tests():
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        orig_bot_store = main_module.bot_store
        orig_group_store = main_module.group_store
        orig_project_store = main_module.project_store
        orig_inbox_store = main_module.inbox_store
        orig_provider = skybot_module.get_provider
        orig_tools = skybot_module.aihot_mcp.get_tools_definition
        orig_cli_stream = group_runner_module.stream_local_cli_chat

        try:
            main_module.bot_store = BotStore(base_dir=tmp_path / "bots")
            main_module.group_store = GroupStore(base_dir=tmp_path / "groups")
            main_module.project_store = ProjectStore(base_dir=tmp_path / "projects")
            main_module.inbox_store = InboxStore(storage_path=tmp_path / "inbox" / "items.json")
            skybot_module.aihot_mcp.get_tools_definition = lambda: []

            client = TestClient(main_module.app)

            # 准备 2 个 Bot：alpha（Leader）与 beta
            client.post("/bots", json={"id": "alpha", "name": "阿尔法", "role": "规划", "is_leader": True})
            client.post("/bots", json={"id": "beta", "name": "贝塔", "role": "执行"})

            # 1. 默认主群聊种子化 + 自定义群聊 CRUD
            g_list = client.get("/groups")
            check("GET /groups 200", g_list.status_code == 200, g_list.text)
            groups = g_list.json()["groups"]
            check("首次自动种子化 team-main", len(groups) == 1 and groups[0]["id"] == "team-main", str(groups))

            created = client.post("/groups", json={"id": "sprint-1", "name": "冲刺小组", "member_ids": ["alpha", "beta"]})
            check(
                "POST /groups 创建成功且自动默认首位为群主 leader_id",
                created.status_code == 201
                and created.json()["member_ids"] == ["alpha", "beta"]
                and created.json()["leader_id"] == "alpha",
                created.text,
            )

            patched_leader = client.patch("/groups/sprint-1", json={"leader_id": "beta"})
            check(
                "PATCH /groups/{id} 切换群主 leader_id 成功",
                patched_leader.status_code == 200 and patched_leader.json()["leader_id"] == "beta",
                patched_leader.text,
            )
            # 切回 alpha 供后续 handoff 测试按原剧本执行
            client.patch("/groups/sprint-1", json={"leader_id": "alpha"})

            bad = client.post("/groups", json={"id": "../hack", "name": "越界"})
            check("非法 group_id 返回 400", bad.status_code == 400)

            # 2. 多 @ 顺序发言 + 持久化回放
            def _multi_at_handler(request, profile):
                sys_text = request.messages[0]["content"]
                has_tool = any(m.get("role") == "tool" for m in request.messages)
                if "你的身份是 **阿尔法**（id: `alpha`）" in sys_text:
                    yield TextDeltaEvent(text="阿尔法已收到。")
                    yield StreamDoneEvent()
                elif "你的身份是 **贝塔**（id: `beta`）" in sys_text:
                    yield TextDeltaEvent(text="贝塔补充完成。")
                    yield StreamDoneEvent()
                else:
                    yield TextDeltaEvent(text=f"默认回复({has_tool})")
                    yield StreamDoneEvent()

            skybot_module.get_provider = lambda profile: _ScriptedStreamProvider(_multi_at_handler)
            r_multi = client.post(
                "/groups/sprint-1/chat/stream",
                json={"question": "@阿尔法 和 @贝塔 请依次报到"},
            )
            check("多 @ 群聊流式 200", r_multi.status_code == 200, r_multi.text)
            evs = parse_sse(r_multi.content.decode("utf-8"))
            bot_dones = [d for name, d in evs if name == "bot_done"]
            check("两位被 @ 的 Bot 依次完成发言", [d["bot_id"] for d in bot_dones] == ["alpha", "beta"], str(bot_dones))
            final_done = [d for name, d in evs if name == "done"][-1]
            check("最终 done 统计 turns=2, handoffs=0", final_done["turns"] == 2 and final_done["handoffs"] == 0, str(final_done))

            # 2b. 未 @ 问“群主是谁”：群主最先回应且 System Prompt 明确告知各自群主身份，全员依次回复
            seen_prompts: dict[str, str] = {}

            def _who_is_leader_handler(request, profile):
                sys_text = request.messages[0]["content"]
                if "你的身份是 **阿尔法**（id: `alpha`）" in sys_text:
                    seen_prompts["alpha"] = sys_text
                    yield TextDeltaEvent(text="我是本群群主阿尔法，请问有什么安排？")
                    yield StreamDoneEvent()
                else:
                    seen_prompts["beta"] = sys_text
                    yield TextDeltaEvent(text="本群群主是阿尔法，我随时配合执行。")
                    yield StreamDoneEvent()

            skybot_module.get_provider = lambda profile: _ScriptedStreamProvider(_who_is_leader_handler)
            r_all = client.post("/groups/sprint-1/chat/stream", json={"question": "群主是谁"})
            check("未 @ 全员群聊流式 200", r_all.status_code == 200, r_all.text)
            all_evs = parse_sse(r_all.content.decode("utf-8"))
            all_dones = [d for n, d in all_evs if n == "bot_done"]
            check("未 @ 时群主最先回答、全员依次跟进", [d["bot_id"] for d in all_dones] == ["alpha", "beta"], str(all_dones))
            check(
                "群主与成员 System Prompt 明确注入本群群主身份",
                "你在本群的职位是：**群主（Leader）**" in seen_prompts.get("alpha", "")
                and "本群的群主（Leader）是 **阿尔法**" in seen_prompts.get("beta", ""),
                str(seen_prompts),
            )

            # 3. 真实 local_handoff 交接接力（alpha -> beta）
            def _handoff_handler(request, profile):
                sys_text = request.messages[0]["content"]
                has_tool = any(m.get("role") == "tool" for m in request.messages)
                if "你的身份是 **阿尔法**（id: `alpha`）" in sys_text:
                    if not has_tool:
                        yield ToolCallsReadyEvent(
                            tool_calls=[
                                ToolCallData(
                                    id="call_ho_1",
                                    name="local_handoff",
                                    raw_arguments=json.dumps(
                                        {"to_bot": "beta", "task": "算出 6*7 并回报", "reason": "贝塔擅长执行"},
                                        ensure_ascii=False,
                                    ),
                                )
                            ]
                        )
                        yield StreamDoneEvent()
                    else:
                        yield TextDeltaEvent(text="好的，我已把任务移交给贝塔。")
                        yield StreamDoneEvent()
                else:
                    yield TextDeltaEvent(text="贝塔接手完成：结果是 42。")
                    yield StreamDoneEvent()

            skybot_module.get_provider = lambda profile: _ScriptedStreamProvider(_handoff_handler)
            r_ho = client.post(
                "/groups/sprint-1/chat/stream",
                json={"question": "请先拆解再交给执行同学算一下"},
            )
            check("handoff 群聊流式 200", r_ho.status_code == 200)
            ho_evs = parse_sse(r_ho.content.decode("utf-8"))
            ho_names = [n for n, _ in ho_evs]
            check("包含 handoff 事件", "handoff" in ho_names, str(ho_names))
            ho_event = [d for n, d in ho_evs if n == "handoff"][0]
            check(
                "handoff 载荷含 from_bot/to_bot/task",
                ho_event["from_bot"] == "alpha" and ho_event["to_bot"] == "beta" and "6*7" in ho_event["task"],
                str(ho_event),
            )
            ho_dones = [d for n, d in ho_evs if n == "bot_done"]
            check("alpha 交接后自动唤醒 beta 接力发言", [d["bot_id"] for d in ho_dones] == ["alpha", "beta"], str(ho_dones))
            check("handoff 最终 done 统计 handoffs=1", [d for n, d in ho_evs if n == "done"][-1]["handoffs"] == 1)

            # 4. 群聊历史持久化与刷新回放
            detail = client.get("/groups/sprint-1").json()
            kinds = [m["kind"] for m in detail["messages"]]
            check("群聊磁盘保存了 user/bot/handoff 全链路记录", "user" in kinds and "bot" in kinds and "handoff" in kinds, str(kinds))

            # 5. 防死循环测试：alpha 和 beta 试图无限互相 handoff，必须在 MAX_HANDOFF_DEPTH 截断
            def _pingpong_handler(request, profile):
                sys_text = request.messages[0]["content"]
                has_tool = any(m.get("role") == "tool" for m in request.messages)
                has_handoff_tool = any(
                    t.get("function", {}).get("name") == "local_handoff" for t in (request.tools or [])
                )
                if has_handoff_tool and not has_tool:
                    target = "beta" if "你的身份是 **阿尔法**（id: `alpha`）" in sys_text else "alpha"
                    yield ToolCallsReadyEvent(
                        tool_calls=[
                            ToolCallData(
                                id="call_loop",
                                name="local_handoff",
                                raw_arguments=json.dumps({"to_bot": target, "task": "继续接力"}, ensure_ascii=False),
                            )
                        ]
                    )
                    yield StreamDoneEvent()
                else:
                    yield TextDeltaEvent(text="本步收尾。")
                    yield StreamDoneEvent()

            skybot_module.get_provider = lambda profile: _ScriptedStreamProvider(_pingpong_handler)
            r_loop = client.post("/groups/sprint-1/chat/stream", json={"question": "测试防死循环"})
            loop_evs = parse_sse(r_loop.content.decode("utf-8"))
            loop_done = [d for n, d in loop_evs if n == "done"][-1]
            check(
                f"互相移交严格截断在 {MAX_HANDOFF_DEPTH} 跳以内",
                loop_done["handoffs"] == MAX_HANDOFF_DEPTH and loop_done["turns"] == MAX_HANDOFF_DEPTH + 1,
                str(loop_done),
            )

            # 6. 群聊项目工作目录透传 + 本地 CLI Bot ([SKYBOT_ASK_OWNER] + [SKYBOT_HANDOFF]) + API Bot 混合接力
            proj_dir = tmp_path / "demo-proj"
            proj_dir.mkdir()
            p_res = client.post(
                "/projects",
                json={"id": "proj-alpha", "name": "Demo项目", "workspace_path": str(proj_dir)},
            )
            check("创建带工作目录的项目成功", p_res.status_code == 201, p_res.text)

            client.post(
                "/bots",
                json={"id": "cli-lead", "name": "CLI队长", "role": "架构", "cli_agent": "agy", "is_leader": True},
            )
            g_mix = client.post(
                "/groups",
                json={
                    "id": "mix-team",
                    "name": "混合实战群",
                    "project_id": "proj-alpha",
                    "member_ids": ["cli-lead", "beta"],
                },
            )
            check("创建混合 CLI+API 项目群聊成功", g_mix.status_code == 201, g_mix.text)

            cli_calls: list[dict] = []

            def _fake_cli_stream(**kwargs):
                cli_calls.append(kwargs)
                yield {"type": "status", "phase": "thinking"}
                raw_reply = (
                    "我已查完项目目录，需要主人确认部署环境，同时先让贝塔准备脚本。\n"
                    "[SKYBOT_ASK_OWNER]{\"title\":\"确认是否发布到测试环境\",\"context\":\"本地构建已通过\",\"ask_type\":\"decision\",\"options\":[\"同意发布\",\"暂缓\"]}[/SKYBOT_ASK_OWNER]\n"
                    "[SKYBOT_HANDOFF]{\"to_bot\":\"beta\",\"task\":\"整理发布检查清单\",\"reason\":\"贝塔负责执行清单\"}[/SKYBOT_HANDOFF]"
                )
                yield {"type": "delta", "text": "我已查完项目目录，需要主人确认部署环境，同时先让贝塔准备脚本。"}
                yield {"type": "done", "answer": raw_reply, "trace": []}

            group_runner_module.stream_local_cli_chat = _fake_cli_stream
            skybot_module.get_provider = lambda profile: _ScriptedStreamProvider(_multi_at_handler)

            r_mix = client.post(
                "/groups/mix-team/chat/stream",
                json={"question": "@CLI队长 检查一下项目并交接", "permission_mode": "readonly"},
            )
            check("混合群聊流式 200", r_mix.status_code == 200, r_mix.text)
            mix_evs = parse_sse(r_mix.content.decode("utf-8"))
            check(
                "CLI Bot 收到项目工作目录与权限档位",
                len(cli_calls) == 1
                and cli_calls[0]["agent_id"] == "agy"
                and cli_calls[0]["workspace_root"] == str(proj_dir)
                and cli_calls[0]["permission_mode"] == "readonly",
                str(cli_calls),
            )
            inbox_evs = [d for n, d in mix_evs if n == "inbox_created"]
            check("CLI Bot 群聊触发 inbox_created 事件", len(inbox_evs) == 1 and inbox_evs[0]["bot_id"] == "cli-lead", str(inbox_evs))
            mix_handoffs = [d for n, d in mix_evs if n == "handoff"]
            check(
                "CLI Bot [SKYBOT_HANDOFF] 成功接力给 API Bot beta",
                len(mix_handoffs) == 1 and mix_handoffs[0]["from_bot"] == "cli-lead" and mix_handoffs[0]["to_bot"] == "beta",
                str(mix_handoffs),
            )
            mix_dones = [d for n, d in mix_evs if n == "bot_done"]
            check(
                "CLI Bot 与 API Bot 依次完成且协议块已剥离",
                [d["bot_id"] for d in mix_dones] == ["cli-lead", "beta"]
                and "[SKYBOT_ASK_OWNER]" not in mix_dones[0]["answer"]
                and "[SKYBOT_HANDOFF]" not in mix_dones[0]["answer"],
                str(mix_dones),
            )
            inbox_list = client.get("/inbox").json()["items"]
            check(
                "群聊主动请示已落盘进收件箱并关联 group_id 与 project_id",
                any(i["group_id"] == "mix-team" and i["project_id"] == "proj-alpha" and i["status"] == "needs_you" for i in inbox_list),
                str(inbox_list),
            )

            # 7. 清空群聊消息 + 删除自定义群聊
            cleared = client.delete("/groups/sprint-1/messages")
            check("DELETE /groups/{id}/messages 清空历史成功", cleared.status_code == 200 and cleared.json()["messages"] == [])
            deleted = client.delete("/groups/sprint-1")
            check("DELETE /groups/{id} 删除群聊成功", deleted.status_code == 200 and deleted.json()["deleted"] is True)
        finally:
            main_module.bot_store = orig_bot_store
            main_module.group_store = orig_group_store
            main_module.project_store = orig_project_store
            main_module.inbox_store = orig_inbox_store
            skybot_module.get_provider = orig_provider
            skybot_module.aihot_mcp.get_tools_definition = orig_tools
            group_runner_module.stream_local_cli_chat = orig_cli_stream


if __name__ == "__main__":
    test_router_unit()
    run_integration_tests()
    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")
