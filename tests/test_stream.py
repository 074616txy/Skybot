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
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app.agents.skybot as skybot_module
import app.core.llm.registry as llm_registry
from app.agents.skybot import Skybot
from app.memory.session_memory import SessionMemory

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
    def __init__(self, content=None, tool_calls=None, reasoning_content=None):
        self.content = content
        self.tool_calls = tool_calls
        self.reasoning_content = reasoning_content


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


class _FakeCompletions:
    """把脚本化流包装成 OpenAI SDK 的 completions 接口。

    流式返回 stream_factory 造的 FakeStream；非流式返回固定回答。
    这样测试仍然从 Provider 边界往里灌原始分片，能覆盖 1C 的组装逻辑。
    """

    def __init__(self, stream_factory):
        self._stream_factory = stream_factory

    def create(self, *, model, messages, tools=None, stream=False, **kwargs):
        if stream:
            return self._stream_factory(messages, tools or [], **kwargs)
        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(content="非流式回答", tool_calls=None),
                    finish_reason="stop",
                )
            ]
        )


class _FakeClient:
    def __init__(self, stream_factory):
        self.chat = SimpleNamespace(completions=_FakeCompletions(stream_factory))


def build_skybot(stream_factory):
    """造一个 Skybot：工具列表空（不碰 MCP），LLM 换成脚本化流。"""
    skybot = Skybot(memory=SessionMemory(max_rounds=5))
    skybot._tools = []          # 跳过 MCP 拉取
    skybot._mcp_available = False
    # 1C：流式也走 Provider，测试替身从 chat_with_tools_stream 迁到 llm_registry.create_client
    llm_registry.create_client = lambda profile: _FakeClient(stream_factory)
    return skybot


ORIGINAL_CLIENT = llm_registry.create_client


def restore():
    llm_registry.create_client = ORIGINAL_CLIENT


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
    check(
        "失败发 error 事件",
        events[-1]["type"] == "error" and "生成中途中断" in events[-1]["message"],
        str(events[-1]),
    )
    check("错误带统一 code", events[-1].get("code") == "llm_stream_interrupted", str(events[-1]))
    check("错误带 retryable", events[-1].get("retryable") is False, str(events[-1]))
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


def test_malformed_tool_json_soft_fails():
    """流式下坏 JSON 参数不抛异常：记 error 轨迹，回喂后继续生成。"""
    rounds: list[str] = []

    def stream_factory(messages, tools, **kwargs):
        if not rounds:
            rounds.append("tool")
            return FakeStream(
                [
                    tool_chunk(
                        0,
                        id="call_bad",
                        name="local_calculate",
                        arguments='{"expression":',
                    ),
                    _Chunk(_Delta(), finish_reason="tool_calls"),
                ]
            )
        rounds.append("answer")
        # 确认坏参数说明以 tool 消息回喂给了模型
        assert any(m.get("role") == "tool" for m in messages if isinstance(m, dict))
        return FakeStream([text_chunk("我重新算"), _Chunk(_Delta(), finish_reason="stop")])

    skybot = build_skybot(stream_factory)
    try:
        events = list(skybot.stream_chat("算一下"))
    finally:
        restore()

    errors = [
        event["item"]
        for event in events
        if event["type"] == "trace" and event["item"]["type"] == "error"
    ]
    check(
        "坏 JSON 发 error 轨迹",
        bool(errors) and "不是合法 JSON" in errors[0]["message"],
        str(errors),
    )
    check("坏 JSON 后仍能继续生成", any(e["type"] == "done" for e in events), str(events[-2:]))


# ---------- 7. 分片重复 ID / 推理隔离 / 真实 HTTP 断连 ----------


def test_duplicate_tool_id_last_wins():
    """Provider 层：同一 index 重复出现非空 ID 时，以最后一次为准。"""
    from app.core.llm.registry import get_provider, reset_providers
    from app.core.llm.types import LLMRequest, ToolCallsReadyEvent
    from app.core.models import ModelProfile

    chunks = [
        tool_chunk(0, id="call_old", name="local_calc", arguments='{"express'),
        tool_chunk(0, id="call_new", name="ulate", arguments='ion": "1+1"}'),
        _Chunk(_Delta(), finish_reason="tool_calls"),
    ]
    llm_registry.create_client = lambda profile: _FakeClient(
        lambda messages, tools, **kwargs: FakeStream(chunks)
    )
    reset_providers()
    try:
        profile = ModelProfile("dup-id", "重复 ID", "m", "https://relay.example/v1", "k")
        events = list(get_provider(profile).stream(LLMRequest(messages=[]), profile))
    finally:
        reset_providers()
        restore()

    ready = [event for event in events if isinstance(event, ToolCallsReadyEvent)]
    check("产出一 ToolCallsReady", len(ready) == 1, str(ready))
    call = ready[0].tool_calls[0]
    check("重复非空 ID 取最后一次", call.id == "call_new", call.id)
    check("分片名字拼回", call.name == "local_calculate", call.name)
    check(
        "分片参数拼回且保留原文",
        call.raw_arguments == '{"expression": "1+1"}',
        call.raw_arguments,
    )


def test_reasoning_isolated_in_stream():
    def stream_factory(messages, tools, **kwargs):
        return FakeStream(
            [
                _Chunk(_Delta(reasoning_content="内部推理")),
                text_chunk("干净回答"),
                _Chunk(_Delta(), finish_reason="stop"),
            ]
        )

    skybot = build_skybot(stream_factory)
    try:
        events = list(skybot.stream_chat("问题"))
    finally:
        restore()

    deltas = "".join(e["text"] for e in events if e["type"] == "delta")
    check("推理不进正文", deltas == "干净回答", deltas)
    check(
        "推理不进历史",
        "内部推理" not in json.dumps(skybot.memory.get_messages(), ensure_ascii=False),
    )


def test_http_disconnect_closes_upstream():
    """真实 HTTP 断连：响应层把 GeneratorExit 传到 Agent，再关闭上游流。"""
    import logging
    import socket
    import threading
    import time

    import uvicorn

    from app.main import app, sessions

    class SlowStream:
        """每 50ms 吐一段：客户端断开时服务端一定还在写。"""

        def __init__(self):
            self.closed = False
            self.yielded = 0

        def __iter__(self):
            for i in range(100):
                self.yielded += 1
                time.sleep(0.05)
                yield text_chunk(f"第{i}段")

        def close(self):
            self.closed = True

    holder: dict[str, SlowStream] = {}

    def stream_factory(messages, tools, **kwargs):
        holder["stream"] = SlowStream()
        return holder["stream"]

    logs: list[str] = []

    class _Collect(logging.Handler):
        def emit(self, record):
            logs.append(record.getMessage())

    handler = _Collect()
    agent_logger = logging.getLogger("app.agents.skybot")
    agent_logger.addHandler(handler)
    agent_logger.setLevel(logging.INFO)

    original_mcp = skybot_module.aihot_mcp.get_tools_definition
    skybot_module.aihot_mcp.get_tools_definition = lambda: []
    llm_registry.create_client = lambda profile: _FakeClient(stream_factory)

    server = None
    server_thread = None
    try:
        probe = socket.socket()
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
        probe.close()

        server = uvicorn.Server(
            uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
        )
        server_thread = threading.Thread(target=server.run, daemon=True)
        server_thread.start()
        deadline = time.time() + 10
        while not server.started and time.time() < deadline:
            time.sleep(0.05)
        check("测试服务器已启动", server.started)

        body = json.dumps({"question": "慢慢说", "session_id": "http-disconnect"}).encode("utf-8")
        request = (
            f"POST /chat/stream HTTP/1.1\r\n"
            f"Host: 127.0.0.1:{port}\r\n"
            "Content-Type: application/json\r\n"
            f"Content-Length: {len(body)}\r\n"
            "Connection: close\r\n\r\n"
        ).encode("ascii") + body

        client = socket.create_connection(("127.0.0.1", port), timeout=5)
        client.sendall(request)
        received = b""
        deadline = time.time() + 5
        while b"event: delta" not in received and time.time() < deadline:
            chunk = client.recv(4096)
            if not chunk:
                break
            received += chunk
        check("断连前已收到首个 delta", b"event: delta" in received, received[:120])

        started = time.time()
        client.close()  # 真实 TCP 断连

        deadline = time.time() + 4
        while time.time() < deadline:
            stream = holder.get("stream")
            if stream is not None and stream.closed:
                break
            time.sleep(0.05)
        elapsed = time.time() - started
        check("断连后上游流被关闭", bool(holder.get("stream")) and holder["stream"].closed)
        check("关闭及时（不是等自然结束）", elapsed < 3.0, f"{elapsed:.2f}s")
        check(
            "GeneratorExit 到达 Agent 未被吞",
            any("客户端断开" in message for message in logs),
            str(logs[-3:]),
        )
    finally:
        if server is not None:
            server.should_exit = True
        if server_thread is not None:
            server_thread.join(timeout=5)
        skybot_module.aihot_mcp.get_tools_definition = original_mcp
        agent_logger.removeHandler(handler)
        restore()
        sessions.delete_session("http-disconnect")


# ---------- 8. 接口层：SSE 事件格式 + /chat 兼容 ----------


def test_endpoints():
    from fastapi.testclient import TestClient
    from app.main import app, sessions

    def stream_factory(messages, tools, **kwargs):
        return FakeStream([text_chunk("流"), text_chunk("式"), _Chunk(_Delta(), finish_reason="stop")])

    llm_registry.create_client = lambda profile: _FakeClient(stream_factory)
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
    test_malformed_tool_json_soft_fails()
    test_duplicate_tool_id_last_wins()
    test_reasoning_isolated_in_stream()
    test_http_disconnect_closes_upstream()
    test_endpoints()

    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
