"""B2-1 离线验收脚本：会话指令队列、引导 (Steer)、插队 (Jump)、撤回 (Recall) 与防烧费暂停保护。

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_b2_instruction_queue.py
"""

from __future__ import annotations

import atexit
import json
import os
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# 隔离仓库外用户目录 ~/.skybot，避免污染真实配置
_ISOLATED_TMP = tempfile.TemporaryDirectory(prefix="skybot-b2-queue-env-")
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
from app.core.llm.types import (  # noqa: E402
    StreamDoneEvent,
    TextDeltaEvent,
    ToolCallData,
    ToolCallsReadyEvent,
)
from app.core.session_manager import SessionManager  # noqa: E402
from app.core.session_queue import SessionQueueManager  # noqa: E402
from app.memory.session_store import SessionStore  # noqa: E402

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    if not cond:
        raise AssertionError(f"[FAIL] {name}" + (f" -> {detail}" if detail else ""))
    PASSED.append(name)


def parse_sse(raw: str) -> list[tuple[str, dict]]:
    frames: list[tuple[str, dict]] = []
    for frame in raw.split("\n\n"):
        if not frame.strip():
            continue
        name = data = None
        for line in frame.split("\n"):
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data = json.loads(line[5:].strip())
        if name and isinstance(data, dict):
            frames.append((name, data))
    return frames


def test_queue_crud_isolation_and_locking() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-b2-queue-crud-") as tmp:
        tmp_path = Path(tmp)
        orig_sessions = main_module.sessions
        orig_queue = main_module.session_queue
        orig_bot_store = main_module.bot_store
        try:
            main_module.sessions = SessionManager(store=SessionStore(base_dir=tmp_path / "sessions"))
            main_module.session_queue = SessionQueueManager()
            main_module.bot_store = BotStore(base_dir=tmp_path / "bots")
            client = TestClient(main_module.app)

            # 1. 非法 session_id 拒绝
            r_bad = client.get("/api/sessions/..evil/queue")
            check("非法 session_id 队列查询返回 400", r_bad.status_code == 400, r_bad.text)

            # 2. 空内容入队拒绝
            r_empty = client.post("/api/sessions/s-alpha/queue", json={"content": "   "})
            check("空指令入队返回 400", r_empty.status_code == 400, r_empty.text)

            # 3. 配置锁定与双会话隔离
            r1 = client.post(
                "/api/sessions/s-alpha/queue",
                json={
                    "content": "第1条普通排队",
                    "model": "gpt-5.4",
                    "channel": "local_cli",
                    "cli_agent": "codex",
                    "reasoning_effort": "high",
                    "mode": "queue",
                },
            )
            check("入队第1条返回 201", r1.status_code == 201, r1.text)
            q1 = r1.json()["item"]

            r2 = client.post(
                "/api/sessions/s-alpha/queue",
                json={
                    "content": "第2条后续排队",
                    "model": "deepseek-chat",
                    "channel": "api",
                    "reasoning_effort": "low",
                    "mode": "queue",
                },
            )
            check("入队第2条返回 201", r2.status_code == 201, r2.text)
            q2 = r2.json()["item"]

            # 另一会话 s-beta 完全隔离
            client.post("/api/sessions/s-beta/queue", json={"content": "B会话指令", "mode": "queue"})
            state_a = client.get("/api/sessions/s-alpha/queue").json()
            state_b = client.get("/api/sessions/s-beta/queue").json()
            check(
                "队列按 session_id 严格隔离",
                len(state_a["items"]) == 2 and len(state_b["items"]) == 1 and state_b["items"][0]["content"] == "B会话指令",
            )
            check(
                "已排队项锁定配置不被后续入队影响",
                state_a["items"][0]["model"] == "gpt-5.4"
                and state_a["items"][0]["channel"] == "local_cli"
                and state_a["items"][0]["cli_agent"] == "codex"
                and state_a["items"][0]["reasoning_effort"] == "high",
                str(state_a["items"][0]),
            )

            # 4. 引导（steer）置前于普通 queue 项；插队（jump）置最前
            r_steer = client.post(
                f"/api/sessions/s-alpha/queue/{q2['id']}/action",
                json={"action": "steer"},
            )
            check("转为引导成功", r_steer.status_code == 200 and r_steer.json()["item"]["mode"] == "steer")
            order_after_steer = [it["id"] for it in r_steer.json()["queue"]["items"]]
            check("引导项排在普通排队之前", order_after_steer == [q2["id"], q1["id"]], str(order_after_steer))

            r3 = client.post(
                "/api/sessions/s-alpha/queue",
                json={"content": "第3条再排尾", "mode": "queue"},
            )
            q3 = r3.json()["item"]

            # 上下调序 move
            r_mv = client.post(
                f"/api/sessions/s-alpha/queue/{q3['id']}/action",
                json={"action": "move", "direction": "up"},
            )
            check(
                "move direction=up 调整顺序生效",
                [it["id"] for it in r_mv.json()["queue"]["items"]] == [q2["id"], q3["id"], q1["id"]],
                str(r_mv.json()["queue"]["items"]),
            )

            # 插队 jump
            r_jump = client.post(
                f"/api/sessions/s-alpha/queue/{q1['id']}/action",
                json={"action": "jump"},
            )
            check(
                "插队将目标项推至队首",
                r_jump.json()["queue"]["items"][0]["id"] == q1["id"]
                and r_jump.json()["queue"]["items"][0]["mode"] == "jump",
            )

            # 撤回 recall
            r_recall = client.post(
                f"/api/sessions/s-alpha/queue/{q3['id']}/action",
                json={"action": "recall"},
            )
            check(
                "撤回返回原文本并移除队列项",
                r_recall.status_code == 200
                and r_recall.json()["item"]["content"] == "第3条再排尾"
                and all(it["id"] != q3["id"] for it in r_recall.json()["queue"]["items"]),
            )

            # 不存在的 item 返回 404
            r_404 = client.post(
                "/api/sessions/s-alpha/queue/q-missing/action",
                json={"action": "recall"},
            )
            check("不存在的排队项操作返回 404", r_404.status_code == 404)
        finally:
            main_module.sessions = orig_sessions
            main_module.session_queue = orig_queue
            main_module.bot_store = orig_bot_store


def test_anti_burn_pause_and_resume() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-b2-queue-pause-") as tmp:
        tmp_path = Path(tmp)
        orig_sessions = main_module.sessions
        orig_queue = main_module.session_queue
        try:
            main_module.sessions = SessionManager(store=SessionStore(base_dir=tmp_path / "sessions"))
            main_module.session_queue = SessionQueueManager()
            client = TestClient(main_module.app)

            client.post("/api/sessions/s-pause/queue", json={"content": "排队任务 A", "mode": "queue"})
            client.post("/api/sessions/s-pause/queue", json={"content": "排队任务 B", "mode": "queue"})

            r_pause = client.post(
                "/api/sessions/s-pause/queue/pause",
                json={"reason": "测试暂停原因"},
            )
            check(
                "手动暂停标记全部排队项为 paused",
                r_pause.status_code == 200
                and r_pause.json()["paused"] is True
                and all(it["status"] == "paused" for it in r_pause.json()["items"]),
            )

            r_deq_paused = client.post("/api/sessions/s-pause/queue/dequeue")
            check(
                "防烧费保护：暂停状态下 dequeue 返回 None",
                r_deq_paused.status_code == 200 and r_deq_paused.json()["item"] is None,
            )

            # 暂停状态下显式 jump 仍允许单独出队执行，其余项继续保持 paused
            r_jump = client.post(
                "/api/sessions/s-pause/queue",
                json={"content": "紧急插队项", "mode": "jump"},
            )
            check("暂停时显式 jump 入队状态为 queued", r_jump.json()["item"]["status"] == "queued")
            r_deq_jump = client.post("/api/sessions/s-pause/queue/dequeue")
            check(
                "暂停时允许取出显式插队项，其余普通项维持 paused",
                r_deq_jump.json()["item"]["content"] == "紧急插队项"
                and r_deq_jump.json()["queue"]["paused"] is True
                and len(r_deq_jump.json()["queue"]["items"]) == 2,
            )

            # 继续发送后允许出队 A，再全部撤回清空 B
            r_resume = client.post("/api/sessions/s-pause/queue/resume", json={"action": "resume"})
            check(
                "resume 后解除暂停状态",
                r_resume.status_code == 200 and r_resume.json()["queue"]["paused"] is False,
            )
            r_deq_a = client.post("/api/sessions/s-pause/queue/dequeue")
            check("解除暂停后成功出队任务 A", r_deq_a.json()["item"]["content"] == "排队任务 A")

            r_discard = client.post("/api/sessions/s-pause/queue/resume", json={"action": "discard"})
            check(
                "全部撤回返回被丢弃项并清空队列",
                r_discard.status_code == 200
                and [it["content"] for it in r_discard.json()["discarded_items"]] == ["排队任务 B"]
                and r_discard.json()["queue"]["items"] == [],
            )
        finally:
            main_module.sessions = orig_sessions
            main_module.session_queue = orig_queue


def test_mid_turn_steer_and_error_auto_pause() -> None:
    with tempfile.TemporaryDirectory(prefix="skybot-b2-queue-stream-") as tmp:
        tmp_path = Path(tmp)
        orig_sessions = main_module.sessions
        orig_queue = main_module.session_queue
        orig_bot_store = main_module.bot_store
        orig_get_provider = skybot_module.get_provider
        orig_mcp = skybot_module.aihot_mcp.get_tools_definition

        try:
            main_module.sessions = SessionManager(store=SessionStore(base_dir=tmp_path / "sessions"))
            main_module.session_queue = SessionQueueManager()
            main_module.bot_store = BotStore(base_dir=tmp_path / "bots")
            skybot_module.aihot_mcp.get_tools_definition = lambda: []
            client = TestClient(main_module.app)

            # 场景 1：工具轮中途注入 steer -> SSE 下发 steer_applied、下一轮上下文收到引导、持久记忆保留 is_steer=True
            captured_requests: list[list[dict]] = []

            class _SteerScriptedProvider:
                def __init__(self) -> None:
                    self.turn = 0

                def generate(self, request, profile):
                    raise NotImplementedError

                def stream(self, request, profile):
                    captured_requests.append(list(request.messages))
                    self.turn += 1
                    if self.turn == 1:
                        # 模拟运行中途用户发出一条引导（steer）入队
                        client.post(
                            "/api/sessions/s-steer-run/queue",
                            json={"content": "优先用中文要点总结", "mode": "steer"},
                        )
                        return [
                            ToolCallsReadyEvent(
                                tool_calls=[
                                    ToolCallData(
                                        id="call_steer_1",
                                        name="local_calculate",
                                        raw_arguments='{"expression": "6 * 7"}',
                                    )
                                ]
                            ),
                            StreamDoneEvent(),
                        ]
                    return [TextDeltaEvent(text="已完成引导总结：42"), StreamDoneEvent()]

            skybot_module.get_provider = lambda profile: _SteerScriptedProvider()
            r_sse = client.post(
                "/chat/stream",
                json={"question": "先算一下 6*7", "session_id": "s-steer-run", "bot_id": "bot"},
            )
            check("steer 场景 /chat/stream 返回 200", r_sse.status_code == 200, r_sse.text)
            frames = parse_sse(r_sse.content.decode("utf-8"))
            ev_names = [name for name, _ in frames]
            check("SSE 流包含 steer_applied 事件", "steer_applied" in ev_names, str(ev_names))
            steer_ev = [data for name, data in frames if name == "steer_applied"][0]
            check("steer_applied 内容正确", steer_ev["content"] == "优先用中文要点总结", str(steer_ev))

            second_round_msgs = captured_requests[1]
            check(
                "下一模型回合注入 [中途引导] 上下文",
                any("[中途引导] 优先用中文要点总结" in str(m.get("content")) for m in second_round_msgs),
                str(second_round_msgs),
            )
            q_after = client.get("/api/sessions/s-steer-run/queue").json()
            check("引导消费后队列已清空", q_after["items"] == [], str(q_after))

            hist = client.get("/api/sessions/s-steer-run/messages") if False else client.get("/sessions/s-steer-run/messages")
            check("/sessions/s-steer-run/messages 返回 200", hist.status_code == 200)
            msgs = hist.json()["messages"]
            check(
                "历史记录持久化引导消息且带 is_steer=True",
                any(m.get("role") == "user" and m.get("content") == "优先用中文要点总结" and m.get("is_steer") is True for m in msgs),
                str(msgs),
            )

            # 场景 2：流式报错时后端自动将同会话剩余排队指令置为暂停态（防烧费）
            client.post("/api/sessions/s-err-run/queue", json={"content": "排队项 1（绝不自动续发）", "mode": "queue"})

            class _ErrorProvider:
                def generate(self, request, profile):
                    raise NotImplementedError

                def stream(self, request, profile):
                    raise RuntimeError("模拟上游接口失败")

            skybot_module.get_provider = lambda profile: _ErrorProvider()
            r_err = client.post(
                "/chat/stream",
                json={"question": "触发报错", "session_id": "s-err-run", "bot_id": "bot"},
            )
            check("报错流返回 200 SSE", r_err.status_code == 200)
            err_frames = parse_sse(r_err.content.decode("utf-8"))
            check("报错流发出 error 事件", any(name == "error" for name, _ in err_frames))

            err_queue = client.get("/api/sessions/s-err-run/queue").json()
            check(
                "流报错后自动暂停同会话剩余队列（防烧费）",
                err_queue["paused"] is True
                and len(err_queue["items"]) == 1
                and err_queue["items"][0]["status"] == "paused",
                str(err_queue),
            )
        finally:
            skybot_module.get_provider = orig_get_provider
            skybot_module.aihot_mcp.get_tools_definition = orig_mcp
            main_module.sessions = orig_sessions
            main_module.session_queue = orig_queue
            main_module.bot_store = orig_bot_store


def test_frontend_b2_1_contract_and_bundle() -> None:
    src_dir = main_module.WEB_DIR / "src"
    queue_bar = (src_dir / "components" / "chat" / "InstructionQueueBar.tsx").read_text(encoding="utf-8")
    composer = (src_dir / "components" / "chat" / "ChatComposer.tsx").read_text(encoding="utf-8")
    store_ts = (src_dir / "stores" / "chatStreamStore.ts").read_text(encoding="utf-8")
    msg_stream = (src_dir / "components" / "chat" / "MessageStream.tsx").read_text(encoding="utf-8")
    workspace = (src_dir / "components" / "chat" / "ChatWorkspace.tsx").read_text(encoding="utf-8")
    api_ts = (src_dir / "api" / "skybotApi.ts").read_text(encoding="utf-8")

    for marker in (
        'data-queue-bar="true"',
        "data-queue-paused=",
        'data-queue-resume="true"',
        'data-queue-discard="true"',
        'data-queue-locked-config="true"',
        'data-queue-action="steer"',
        'data-queue-action="jump"',
        'data-queue-action="recall"',
        "draggable",
        "onDrop",
    ):
        check(f"InstructionQueueBar.tsx 包含 {marker!r}", marker in queue_bar)

    for marker in (
        "InstructionQueueBar",
        "e.key === 'Escape'",
        "e.key === 'ArrowUp'",
        'data-composer-steer="true"',
        'data-composer-jump="true"',
        'data-composer-stop="true"',
    ):
        check(f"ChatComposer.tsx 包含 {marker!r}", marker in composer)

    for marker in (
        "model_id: selectedModel",
        "queuesBySession",
        "activeSessionByRun",
        "abortReasonByBot",
        "enqueueMessage",
        "steerQueueItem",
        "jumpQueueItem",
        "recallQueueItem",
        "moveQueueItem",
        "resumeQueue",
        "discardQueue",
        "drainSessionQueue",
        "onSteerApplied",
    ):
        check(f"chatStreamStore.ts 包含 {marker!r}", marker in store_ts)

    check("MessageStream.tsx 支持渲染引导消息标签", 'data-steer-badge="true"' in msg_stream and "msg.isSteer" in msg_stream)
    check("ChatWorkspace.tsx 接入队列动作", "sessionQueueState" in workspace and "onEnqueue" in workspace)
    check("skybotApi.ts 封装队列接口与 steer_applied", "/queue/resume" in api_ts and "'steer_applied'" in api_ts)

    unsafe_files = [
        str(p.relative_to(main_module.WEB_DIR))
        for p in src_dir.rglob("*.ts*")
        if "dangerouslySetInnerHTML" in p.read_text(encoding="utf-8")
        or ".innerHTML" in p.read_text(encoding="utf-8")
    ]
    check("前端源码无 dangerouslySetInnerHTML / innerHTML", not unsafe_files, str(unsafe_files))

    check("dist 构建产物目录存在", main_module.DIST_DIR.is_dir(), str(main_module.DIST_DIR))
    client = TestClient(main_module.app)
    html = client.get("/ui").text
    js_match = re.search(r'src="(/ui/static/[^"]+\.js)"', html)
    check("入口 HTML 引入 JS 包", js_match is not None)
    bundle_js = client.get(js_match.group(1)).text
    for marker in ("指令队列", "队列已暂停", "全部撤回", "steer_applied", "空框按 Esc 立即插队"):
        check(f"前端构建包包含 B2-1 文案 {marker!r}", marker in bundle_js)


def main() -> None:
    test_queue_crud_isolation_and_locking()
    test_anti_burn_pause_and_resume()
    test_mid_turn_steer_and_error_auto_pause()
    test_frontend_b2_1_contract_and_bundle()
    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
