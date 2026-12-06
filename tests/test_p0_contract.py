"""P0 后端增量对齐验收脚本（纯标准库 + 假模型，不发真实外网请求）

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_p0_contract.py

覆盖 docs/api-contract.md 的 P0 契约：
    1. system_prompt 真正覆盖内置 SYSTEM_PROMPT；不传 / 全空白时回退默认
    2. /chat/stream 产出 status(thinking -> tool_running -> responding) + trace + delta + done，
       且这些事件带一致的 run_id 与 bot_id；tool_result 带 duration_ms
    3. 旧请求体（只传 question）事件序列与 P0 之前完全一致（没有 status）

和 tests/test_stream.py 一样，LLM 从 Provider 边界注入，绝不联网。
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app.agents.skybot as skybot_module
from app.agents.skybot import Skybot
from app.core.llm import SYSTEM_PROMPT
from app.core.llm.types import (
    LLMResponse,
    StreamDoneEvent,
    TextDeltaEvent,
    ToolCallData,
    ToolCallsReadyEvent,
)
from app.memory.session_memory import SessionMemory

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = ""):
    if not cond:
        raise AssertionError(f"[FAIL] {name} {detail}")
    PASSED.append(name)


# ---------- 假 Provider：脚本化「第几轮返回什么」，并记录收到的 messages ----------

TOOL_CALL = ToolCallData(
    id="call_1", name="local_calculate", raw_arguments='{"expression": "6 * 7"}'
)


class _ScriptedProvider:
    """按轮次返回预设事件；非流式返回预设文本。故意记录 messages 供人设断言。"""

    def __init__(self, rounds: int = 2):
        self.rounds = rounds
        self.requests: list[list[dict]] = []
        self._stream_round = 0
        self._generate_round = 0

    def generate(self, request, profile):
        self.requests.append(list(request.messages))
        index = self._generate_round
        self._generate_round += 1
        if index == 0 and self.rounds > 1:
            return LLMResponse(content="", tool_calls=[TOOL_CALL])
        return LLMResponse(content="回答")

    def stream(self, request, profile):
        self.requests.append(list(request.messages))
        index = self._stream_round
        self._stream_round += 1
        if index == 0 and self.rounds > 1:
            # 第一轮：模型要看工具结果，不产出正文
            return [ToolCallsReadyEvent(tool_calls=[TOOL_CALL]), StreamDoneEvent()]
        return [TextDeltaEvent(text="42"), StreamDoneEvent()]


def install(rounds: int = 2):
    """把假 Provider 装到 skybot_module.get_provider 上，返回它方便断言。"""
    provider = _ScriptedProvider(rounds=rounds)
    skybot_module.get_provider = lambda profile: provider
    return provider


ORIGINAL_GET_PROVIDER = skybot_module.get_provider
ORIGINAL_MCP = skybot_module.aihot_mcp.get_tools_definition


def restore():
    skybot_module.get_provider = ORIGINAL_GET_PROVIDER
    skybot_module.aihot_mcp.get_tools_definition = ORIGINAL_MCP


def build_skybot():
    """造一个不碰 MCP 的 Skybot：工具定义留空，只保留内部工具。"""
    skybot = Skybot(memory=SessionMemory(max_rounds=5))
    skybot._tools = []
    skybot._mcp_available = False
    return skybot


def parse_sse(raw: str) -> list[tuple[str, dict]]:
    """把 SSE 文本拆成 [(事件名, data)]，和前端逐帧解析的方式一致。"""
    frames = []
    for frame in raw.split("\n\n"):
        if not frame.strip():
            continue
        name = data = None
        for line in frame.split("\n"):
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data = json.loads(line[5:].strip())
        if name:
            frames.append((name, data))
    return frames


# ---------- 1. system_prompt 覆盖 / 回退 ----------


def test_system_prompt_override_and_fallback():
    skybot_module.aihot_mcp.get_tools_definition = lambda: []
    try:
        # 1a. 传了人设：第一条 system 消息必须换成本次传入的内容
        provider = install(rounds=1)
        skybot = build_skybot()
        skybot.chat(question="你是谁", system_prompt="你是汐汐，一个只说实话的助手。")
        sent = provider.requests[-1]
        check(
            "system_prompt 覆盖默认人设",
            sent[0]["role"] == "system" and sent[0]["content"] == "你是汐汐，一个只说实话的助手。",
            str(sent[0]),
        )

        # 1b. 不传：回退内置 SYSTEM_PROMPT
        provider = install(rounds=1)
        skybot = build_skybot()
        skybot.chat(question="你是谁")
        sent = provider.requests[-1]
        check(
            "不传 system_prompt 回退默认",
            sent[0]["content"] == SYSTEM_PROMPT,
            str(sent[0]),
        )

        # 1c. 传了全空白：仍回退默认（不能把人设清成空串）
        provider = install(rounds=1)
        skybot = build_skybot()
        skybot.chat(question="你是谁", system_prompt="   \n\t ")
        sent = provider.requests[-1]
        check(
            "空白 system_prompt 回退默认",
            sent[0]["content"] == SYSTEM_PROMPT,
            str(sent[0]),
        )
    finally:
        restore()


# ---------- 2. 带 bot_id 的流：状态机 + meta + 耗时 ----------


def test_stream_status_envelope():
    from fastapi.testclient import TestClient

    from app.main import app, sessions

    skybot_module.aihot_mcp.get_tools_definition = lambda: []
    install(rounds=2)
    session_id = "p0-envelope"
    try:
        client = TestClient(app)
        r = client.post(
            "/chat/stream",
            json={
                "question": "算一下 6*7",
                "session_id": session_id,
                "bot_id": "skybot-test",
                "system_prompt": "你是测试人设",
                "mode": "group",
            },
        )
        check("/chat/stream 200", r.status_code == 200, str(r.status_code))
        frames = parse_sse(r.content.decode("utf-8"))
        names = [name for name, _ in frames]
        payloads = [data for _, data in frames]

        # 2a. 事件名齐全，且旧事件一个没少
        check("事件名含 status", names.count("status") >= 3, str(names))
        check("事件名含 trace", "trace" in names, str(names))
        check("事件名含 delta", "delta" in names, str(names))
        check("事件名含 done", names[-1] == "done", str(names))

        # 2b. 状态机顺序：thinking 最先，tool_running 在工具执行前，responding 在首个 delta 前
        phases = [data["phase"] for name, data in frames if name == "status"]
        first_thinking = phases.index("thinking")
        first_tool = phases.index("tool_running")
        first_responding = phases.index("responding")
        check(
            "status 顺序 thinking -> tool_running -> responding",
            first_thinking < first_tool < first_responding,
            str(phases),
        )
        tool_status = [d for n, d in frames if n == "status" and d["phase"] == "tool_running"][0]
        check("tool_running 带工具名", tool_status.get("detail") == "local_calculate", str(tool_status))
        first_delta = names.index("delta")
        responding_at = [
            i for i, (n, d) in enumerate(frames) if n == "status" and d["phase"] == "responding"
        ][0]
        check("responding 在首个 delta 之前", responding_at < first_delta, str(names))

        # 2c. 所有事件共用同一份 meta
        run_ids = {data.get("run_id") for data in payloads}
        bot_ids = {data.get("bot_id") for data in payloads}
        check("run_id 形状正确且一致", len(run_ids) == 1 and len(next(iter(run_ids))) == 12, str(run_ids))
        check("bot_id 一致", bot_ids == {"skybot-test"}, str(bot_ids))

        # 2d. 工具轨迹：tool_call 无耗时，tool_result 带 duration_ms >= 0
        items = [data["item"] for name, data in frames if name == "trace"]
        call_item = [i for i in items if i["type"] == "tool_call"][0]
        result_item = [i for i in items if i["type"] == "tool_result"][0]
        check("tool_call 有参数", call_item["args"] == {"expression": "6 * 7"}, str(call_item))
        check(
            "tool_result 带 duration_ms",
            isinstance(result_item.get("duration_ms"), int) and result_item["duration_ms"] >= 0,
            str(result_item),
        )
        check("工具结果正确", result_item["content"] == "42", str(result_item))

        # 2e. done 仍然带完整答案 + trace（旧字段一个不少）
        done = payloads[-1]
        check("done 带 answer", done.get("answer") == "42", str(done))
        check("done 带 trace", len(done.get("trace") or []) == 2, str(done.get("trace")))
    finally:
        restore()
        sessions.delete_session(session_id)


# ---------- 3. 旧请求体向后兼容 ----------


def test_legacy_request_unchanged():
    from fastapi.testclient import TestClient

    from app.main import app, sessions

    skybot_module.aihot_mcp.get_tools_definition = lambda: []
    install(rounds=1)
    session_id = "p0-legacy"
    try:
        client = TestClient(app)

        # 3a. 只传 question：事件序列和 P0 之前逐帧一致（没有 status）
        r = client.post("/chat/stream", json={"question": "你好", "session_id": session_id})
        check("旧请求 /chat/stream 200", r.status_code == 200, str(r.status_code))
        frames = parse_sse(r.content.decode("utf-8"))
        names = [name for name, _ in frames]
        check("旧请求事件序列不变", names == ["delta", "done"], str(names))
        check("旧请求 done 带 answer", frames[-1][1].get("answer") == "42", str(frames[-1]))
        check(
            "旧请求 delta 文本不变",
            [d["text"] for n, d in frames if n == "delta"] == ["42"],
            str(frames),
        )

        # 3b. 只传 question 的非流式也照旧（含工具耗时，属于附加字段）
        install(rounds=2)
        r2 = client.post("/chat", json={"question": "你好", "session_id": session_id})
        check("旧请求 /chat 200", r2.status_code == 200, str(r2.status_code))
        body = r2.json()
        check("/chat 仍返回 answer", body.get("answer") == "回答", str(body))
        check(
            "/chat trace 带 duration_ms",
            body["trace"] and body["trace"][-1].get("duration_ms") >= 0,
            str(body.get("trace")),
        )
    finally:
        restore()
        sessions.delete_session(session_id)


def main():
    test_system_prompt_override_and_fallback()
    test_stream_status_envelope()
    test_legacy_request_unchanged()

    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
