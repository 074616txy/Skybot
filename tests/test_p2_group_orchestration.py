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
from app.bots.store import BotStore
from app.core.llm.types import StreamDoneEvent, TextDeltaEvent, ToolCallData, ToolCallsReadyEvent
from app.groups.store import GroupStore
from app.orchestration.group_runner import MAX_HANDOFF_DEPTH, resolve_initial_targets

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
    # 无 @ 时默认 Leader
    t0 = resolve_initial_targets("大家来讨论一下架构", members)
    check("未 @ 时优先路由给 Leader", [b["id"] for b in t0] == ["bot-2"], str(t0))

    # 单个 @名称
    t1 = resolve_initial_targets("请 @规划官 先整理一下", members)
    check("单个 @名称精准命中", [b["id"] for b in t1] == ["planner"], str(t1))

    # 多个 @ 保持书写顺序且不发生前缀误判（@bot-2 不误命中 @bot）
    t2 = resolve_initial_targets("先让 @bot-2 评估，再让 @规划官 汇总", members)
    check("多个 @ 按顺序命中且无前缀串台", [b["id"] for b in t2] == ["bot-2", "planner"], str(t2))

    # 无 Leader 时回退首位
    no_leader = [{"id": "a", "name": "A", "is_leader": False}, {"id": "b", "name": "B", "is_leader": False}]
    t3 = resolve_initial_targets("随便聊两句", no_leader)
    check("无 Leader 时回退首位成员", [b["id"] for b in t3] == ["a"], str(t3))


def run_integration_tests():
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        orig_bot_store = main_module.bot_store
        orig_group_store = main_module.group_store
        orig_provider = skybot_module.get_provider
        orig_tools = skybot_module.aihot_mcp.get_tools_definition

        try:
            main_module.bot_store = BotStore(base_dir=tmp_path / "bots")
            main_module.group_store = GroupStore(base_dir=tmp_path / "groups")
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
            check("POST /groups 创建成功", created.status_code == 201 and created.json()["member_ids"] == ["alpha", "beta"], created.text)

            bad = client.post("/groups", json={"id": "../hack", "name": "越界"})
            check("非法 group_id 返回 400", bad.status_code == 400)

            # 2. 多 @ 顺序发言 + 持久化回放
            def _multi_at_handler(request, profile):
                sys_text = request.messages[0]["content"]
                has_tool = any(m.get("role") == "tool" for m in request.messages)
                if "id: `alpha`" in sys_text:
                    yield TextDeltaEvent(text="阿尔法已收到。")
                    yield StreamDoneEvent()
                elif "id: `beta`" in sys_text:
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

            # 3. 真实 local_handoff 交接接力（alpha -> beta）
            def _handoff_handler(request, profile):
                sys_text = request.messages[0]["content"]
                has_tool = any(m.get("role") == "tool" for m in request.messages)
                if "id: `alpha`" in sys_text:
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
                    target = "beta" if "id: `alpha`" in sys_text else "alpha"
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

            # 6. 清空群聊消息 + 删除自定义群聊
            cleared = client.delete("/groups/sprint-1/messages")
            check("DELETE /groups/{id}/messages 清空历史成功", cleared.status_code == 200 and cleared.json()["messages"] == [])
            deleted = client.delete("/groups/sprint-1")
            check("DELETE /groups/{id} 删除群聊成功", deleted.status_code == 200 and deleted.json()["deleted"] is True)
        finally:
            main_module.bot_store = orig_bot_store
            main_module.group_store = orig_group_store
            skybot_module.get_provider = orig_provider
            skybot_module.aihot_mcp.get_tools_definition = orig_tools


if __name__ == "__main__":
    test_router_unit()
    run_integration_tests()
    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")
