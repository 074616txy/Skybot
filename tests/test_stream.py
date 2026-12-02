"""流式聊天（SSE）验收脚本（纯标准库 + mock，不联网）

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_stream.py

覆盖 docs/tasks.md 本阶段验收点：
    1. 首段文字在模型结束前就发出（边收边发，不是攒完再发）
    2. 分片到达的工具调用能按 index 拼回名字/ID/参数，并复用既有分发与校验
    3. 工具轨迹（tool_call / tool_result / error）作为事件及时发出
    4. 流中失败发 error 事件，不写记忆、已显示内容保留
    5. 完整成功的一轮只写一次记忆（user + assistant 各一条）
    6. /chat 的 JSON 行为不变；/chat/stream 走 text/event-stream
    7. 客户端断开时关闭上游流
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app.agents.skybot as skybot_module
from app.agents.skybot import Skybot
from app.memory.session_memory import SessionMemory
from tests._llm_doubles import install_provider

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = ""):
    if not cond:
        raise AssertionError(f"[FAIL] {name} {detail}")
    PASSED.append(name)


# ---------- 假的 OpenAI 流式块 ----------


class _Function:
    def __init__(self, name=None, arguments=None):
        self.name = name
        self.arguments = arguments


class _ToolPiece:
    def __init__(self, index, id=None, name=None, arguments=None):
        self.index = index
        self.id = id
        self.function = _Function(name=name, arguments=arguments)


class _Delta:
    def __init__(self, content=None, tool_calls=None):
        self.content = content
        self.tool_calls = tool_calls


class _Choice:
    def __init__(self, delta, finish_reason=None):
        self.delta = delta
        self.finish_reason = finish_reason


class _Chunk:
    def __init__(self, delta, finish_reason=None):
        self.choices = [_Choice(delta, finish_reason)]


def text_chunk(text):
    return _Chunk(_Delta(content=text))


def tool_chunk(index, id=None, name=None, arguments=None):
    return _Chunk(_Delta(tool_calls=[_ToolPiece(index, id, name, arguments)]), finish_reason="tool_calls")


class FakeStream:
    """模仿 SDK 流的对象：可迭代、可关闭，并记录是否被关闭。

    注意 __init__ 里不能把 chunks 转成 list：那样会立刻把生成器跑完，
    就测不出"边收边发"了。这里只保存迭代器，按需取值。
    """

    def __init__(self, chunks, error_after=None):
        self._iter = iter(chunks)
        self._error_after = error_after
        self.closed = False
        self.consumed = 0

    def __iter__(self):
        for chunk in self._iter:
            self.consumed += 1
            yield chunk
            if self._error_after is not None and self.consumed == self._error_after:
                raise RuntimeError("上游连接断了")

    def close(self):
        self.closed = True


def build_skybot(stream_factory):
    """造一个 Skybot：工具列表空（不碰 MCP），LLM 换成脚本化流。"""
    skybot = Skybot(memory=SessionMemory(max_rounds=5))
    skybot._tools = []          # 跳过 MCP 拉取
    skybot._mcp_available = False
    skybot_module.chat_with_tools_stream = stream_factory
    return skybot


ORIGINAL_STREAM = skybot_module.chat_with_tools_stream
ORIGINAL_PROVIDER = skybot_module.get_provider


def restore():
    skybot_module.chat_with_tools_stream = ORIGINAL_STREAM
    skybot_module.get_provider = ORIGINAL_PROVIDER


# ---------- 1. 边收边发 ----------


def test_first_delta_before_end():
    pulled: list[str] = []

    def stream_factory(messages, tools, **kwargs):
        def gen():
            pulled.append("chunk1")
            yield text_chunk("你")
            pulled.append("chunk2")
            yield text_chunk("好")
            pulled.append("chunk3")
            yield _Chunk(_Delta(), finish_reason="stop")

        return FakeStream(gen())

    skybot = build_skybot(stream_factory)
    try:
        events = skybot.stream_chat("打个招呼")
        first = next(events)
        check("首帧是 delta", first["type"] == "delta" and first["text"] == "你", str(first))
        # 关键：拿到第一帧时上游只被消费了一个块，说明是"边收边发"而不是攒完再发
        check("首段在模型结束前发出", pulled == ["chunk1"], str(pulled))
        rest = list(events)
        check("后续增量正常", [e["text"] for e in rest if e["type"] == "delta"] == ["好"])
        check("结束发 done", rest[-1]["type"] == "done")
    finally:
        restore()


# ---------- 2. 完整一轮：记忆只写一次 ----------


def test_text_only_and_memory():
    saved: list[list] = []

    def stream_factory(messages, tools, **kwargs):
        return FakeStream([text_chunk("你"), text_chunk("好"), _Chunk(_Delta(), finish_reason="stop")])

    skybot = build_skybot(stream_factory)
    skybot.memory = SessionMemory(max_rounds=5, on_change=lambda msgs: saved.append(list(msgs)))
    try:
        events = list(skybot.stream_chat("打个招呼"))
        done = events[-1]
        check("done 带完整答案", done["type"] == "done" and done["answer"] == "你好", str(done))
        check("done 带 trace（空）", done["trace"] == [])
        check("成功一轮写入两条消息", len(skybot.memory.get_messages()) == 2)
        check("记忆内容正确", skybot.memory.get_messages()[0]["content"] == "打个招呼")
        check("保存了两次（user、assistant 各一次）", len(saved) == 2, str(len(saved)))
        check("没有保存失败残片", all(len(s) <= 2 for s in saved))
    finally:
        restore()


# ---------- 3. 分片工具调用 ----------


def test_fragmented_tool_call():
    captured: list[list] = []

    def stream_factory(messages, tools, **kwargs):
        captured.append(list(messages))
        if len(captured) == 1:
            # 名字和参数都被切开，ID 只出现在第一片
            return FakeStream([
                tool_chunk(0, id="call_1", name="local_calc", arguments='{"express'),
                tool_chunk(0, name="ulate", arguments='ion": "7 * 8"}'),
            ])
        return FakeStream([text_chunk("56"), _Chunk(_Delta(), finish_reason="stop")])

    skybot = build_skybot(stream_factory)
    try:
        events = list(skybot.stream_chat("算一下"))
    finally:
        restore()

    trace_events = [e for e in events if e["type"] == "trace"]
    calls = [e["item"] for e in trace_events if e["item"]["type"] == "tool_call"]
    results = [e["item"] for e in trace_events if e["item"]["type"] == "tool_result"]

    check("分片名字拼回", calls and calls[0]["name"] == "local_calculate", str(calls))
    check("分片参数拼回", calls and calls[0]["args"] == {"expression": "7 * 8"}, str(calls))
    check("工具结果事件正确", results and results[0]["content"] == "56", str(results))
    check("工具结果后继续生成", events[-2]["type"] == "trace" or events[-1]["type"] == "done")
    check("最终答案来自第二轮", [e for e in events if e["type"] == "delta"][-1]["text"] == "56")

    # 第二轮请求里必须带上 assistant.tool_calls 和对应的 tool 消息，否则真实上游会报错
    second = captured[1]
    assistant_with_calls = [m for m in second if m.get("role") == "assistant" and m.get("tool_calls")]
    tool_messages = [m for m in second if m.get("role") == "tool"]
    check("历史里有 assistant.tool_calls", bool(assistant_with_calls))
    check("工具调用 ID 正确", assistant_with_calls[0]["tool_calls"][0]["id"] == "call_1")
    check("历史里有 tool 结果消息", bool(tool_messages) and tool_messages[0]["content"] == "56")


# ---------- 4. 工具参数错误：发 error 轨迹但不中断 ----------


def test_tool_error_event():
    def stream_factory(messages, tools, **kwargs):
        if not any(m.get("role") == "tool" for m in messages):
            # local_search_knowledge 多传 path，应被参数校验拒绝
            return FakeStream([
                tool_chunk(0, id="call_x", name="local_search_knowledge", arguments='{"query":"x","path":"../a.md"}'),
            ])
        return FakeStream([text_chunk("我换个方式回答"), _Chunk(_Delta(), finish_reason="stop")])

    skybot = build_skybot(stream_factory)
    try:
        events = list(skybot.stream_chat("查点什么"))
    finally:
        restore()

    errors = [e["item"] for e in events if e["type"] == "trace" and e["item"]["type"] == "error"]
    check("参数错误发 error 轨迹", bool(errors) and "多余字段" in errors[0]["message"], str(errors))
    check("错误后对话继续完成", events[-1]["type"] == "done", str(events[-1]))
    check("错误后仍写记忆", events[-1]["answer"] == "我换个方式回答")


# ---------- 5. 流中失败：error 事件、不写记忆 ----------


def test_stream_failure():
    def stream_factory(messages, tools, **kwargs):
        def gen():
            yield text_chunk("我先说")
            yield text_chunk("一半")
            raise RuntimeError("上游连接断了")

        return FakeStream(gen())

    skybot = build_skybot(stream_factory)
    try:
        events = list(skybot.stream_chat("说点什么"))
    finally:
        restore()

    deltas = [e["text"] for e in events if e["type"] == "delta"]
    check("失败前已发出的增量保留", deltas == ["我先说", "一半"], str(deltas))
    check("失败发 error 事件", events[-1]["type"] == "error" and "生成中断" in events[-1]["message"], str(events[-1]))
    check("失败不写记忆", skybot.memory.get_messages() == [], str(skybot.memory.get_messages()))
    check("失败不发 done", all(e["type"] != "done" for e in events))


# ---------- 6. 客户端断开：关闭上游流 ----------


def test_client_disconnect_closes_upstream():
    holder = {}

    def stream_factory(messages, tools, **kwargs):
        stream = FakeStream([text_chunk("第一段"), text_chunk("第二段"), _Chunk(_Delta(), finish_reason="stop")])
        holder["stream"] = stream
        return stream

    skybot = build_skybot(stream_factory)
    try:
        events = skybot.stream_chat("说点什么")
        next(events)          # 收到第一段后客户端"关页面"
        events.close()        # 触发 GeneratorExit
    finally:
        restore()

    check("断开后上游流被关闭", holder["stream"].closed is True)
    check("断开不写记忆", skybot.memory.get_messages() == [])


# ---------- 7. 接口层：SSE 事件格式 + /chat 兼容 ----------


def test_endpoints():
    from fastapi.testclient import TestClient
    from app.main import app, sessions

    def stream_factory(messages, tools, **kwargs):
        return FakeStream([text_chunk("流"), text_chunk("式"), _Chunk(_Delta(), finish_reason="stop")])

    class _Msg:
        content = "非流式回答"
        tool_calls = None

    skybot_module.chat_with_tools_stream = stream_factory
    skybot_module.get_provider = install_provider(
        lambda messages, tools, **kwargs: _Msg()
    )
    try:
        client = TestClient(app)

        r = client.post("/chat/stream", json={"question": "你好", "session_id": "sse-test"})
        check("/chat/stream 200", r.status_code == 200, str(r.status_code))
        check("Content-Type 是 event-stream", r.headers.get("content-type", "").startswith("text/event-stream"), r.headers.get("content-type"))
        raw = r.content.decode("utf-8")
        check("SSE 帧格式正确", "event: delta" in raw and "event: done" in raw, raw[:200])
        check("中文没有乱码", '"text": "流"' in raw, raw[:200])

        # 逐帧解析，确认事件顺序是 delta → delta → done
        frames = [f for f in raw.split("\n\n") if f.strip()]
        names = [line.split(":", 1)[1].strip() for f in frames for line in f.split("\n") if line.startswith("event:")]
        check("事件顺序正确", names == ["delta", "delta", "done"], str(names))
        done_payload = json.loads(frames[-1].split("data: ", 1)[1])
        check("done 事件带 answer", done_payload["answer"] == "流式")

        # 非流式接口原样保留
        r2 = client.post("/chat", json={"question": "你好", "session_id": "sse-test"})
        check("/chat 仍返回 JSON", r2.status_code == 200 and r2.json()["answer"] == "非流式回答")

        sessions.delete_session("sse-test")
    finally:
        restore()


def main():
    test_first_delta_before_end()
    test_text_only_and_memory()
    test_fragmented_tool_call()
    test_tool_error_event()
    test_stream_failure()
    test_client_disconnect_closes_upstream()
    test_endpoints()

    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
