"""Provider 层专项验收（设计稿 P0-Step 2）

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_llm_provider.py

覆盖：
  1D 超时与错误映射：分段超时、LLMError 归类、HTTP/SSE 映射、脱敏
  1E 显式重试：关闭 SDK 隐式重试、首包前重试、首包后禁重试、退避上限
  1F 厂商适配：OpenAI / DeepSeek 参数钩子、能力降级、reasoning 处理
"""

import json
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx
import openai

import app.agents.skybot as skybot_module
from app.core.llm.errors import (
    LLMAuthError,
    LLMContextLengthError,
    LLMError,
    LLMInvalidRequestError,
    LLMRateLimitError,
    LLMServiceUnavailableError,
    LLMStreamInterruptedError,
    LLMTimeoutError,
)
from app.core.llm.providers import DeepSeekProvider, OpenAIProvider
from app.core.llm.providers.openai_compat import OpenAICompatibleProvider
from app.core.llm.registry import create_client, reset_providers
from app.core.llm.retry import RetryPolicy
from app.core.llm.types import (
    LLMRequest,
    ReasoningDeltaEvent,
    StreamDoneEvent,
    TextDeltaEvent,
    ToolCallData,
    ToolCallsReadyEvent,
)
from app.core.models import ModelCapabilities, ModelProfile

PASSED: list[str] = []


def check(name: str, cond: bool, detail: str = ""):
    if not cond:
        raise AssertionError(f"[FAIL] {name} {detail}")
    PASSED.append(name)


def _profile(**overrides) -> ModelProfile:
    data = {
        "id": "t",
        "label": "测试",
        "model": "m",
        "base_url": "https://relay.example/v1",
        "api_key": "sk-secret-key",
    }
    data.update(overrides)
    return ModelProfile(**data)


def _status_error(cls, status: int, message: str = "boom", body=None):
    request = httpx.Request("POST", "https://relay.example/v1/chat/completions")
    payload = body or {"error": {"message": message}}
    response = httpx.Response(status, request=request, json=payload)
    return cls(message, response=response, body=payload)


# ---------- 1D 分段超时 ----------


def test_client_timeouts():
    reset_providers()
    profile = _profile(connect_timeout=3.5, read_timeout=7.5)
    client = create_client(profile)
    check("连接超时按档案", client.timeout.connect == 3.5, str(client.timeout.connect))
    check("读取超时按档案", client.timeout.read == 7.5, str(client.timeout.read))
    check("同档案复用客户端", create_client(profile) is client)
    reset_providers()


# ---------- 1D 错误归类 ----------


def test_error_mapping():
    profile = _profile()
    provider = OpenAICompatibleProvider(profile)
    request = httpx.Request("POST", "https://relay.example/v1/chat/completions")

    cases = [
        (
            _status_error(openai.AuthenticationError, 401),
            LLMAuthError,
            "llm_auth_failed",
            502,
            False,
        ),
        (
            _status_error(openai.RateLimitError, 429),
            LLMRateLimitError,
            "llm_rate_limit",
            429,
            True,
        ),
        (
            _status_error(openai.InternalServerError, 503),
            LLMServiceUnavailableError,
            "llm_unavailable",
            503,
            True,
        ),
        (
            openai.APITimeoutError(request=request),
            LLMTimeoutError,
            "llm_timeout",
            504,
            True,
        ),
        (
            _status_error(
                openai.BadRequestError,
                400,
                body={"error": {"message": "maximum context length is 8192 tokens"}},
            ),
            LLMContextLengthError,
            "llm_context_exceeded",
            400,
            False,
        ),
        (
            _status_error(openai.BadRequestError, 400),
            LLMInvalidRequestError,
            "llm_invalid_request",
            400,
            False,
        ),
    ]
    for exc, cls, code, http_status, retryable in cases:
        error = provider._normalize_error(exc, profile)
        check(f"{type(exc).__name__} -> {cls.__name__}", isinstance(error, cls), type(error).__name__)
        check(f"{code} 状态码", error.http_status == http_status, str(error.http_status))
        check(f"{code} 可重试标记", error.retryable is retryable, str(error.retryable))
        check(f"{code} 文案不含密钥", "sk-secret" not in error.user_message and "relay.example" not in error.user_message)

    interrupted = provider._normalize_error(
        openai.APITimeoutError(request=request), profile, emitted_any=True
    )
    check(
        "已输出后中断不再可重试",
        isinstance(interrupted, LLMStreamInterruptedError) and interrupted.retryable is False,
        type(interrupted).__name__,
    )

    generic = provider._normalize_error(RuntimeError("raw boom"), profile)
    check("未知异常兜底成 LLMError", isinstance(generic, LLMError), type(generic).__name__)
    check("原始异常只进 detail", "raw boom" in generic.detail and "raw boom" not in generic.user_message)


# ---------- 1D HTTP / SSE 映射 ----------


def test_http_and_sse_mapping():
    from fastapi.testclient import TestClient

    from app.main import app, sessions

    class _FailProvider:
        def generate(self, request, profile):
            raise LLMAuthError(detail="upstream sk-secret-key 401")

        def stream(self, request, profile):
            raise LLMAuthError(detail="upstream sk-secret-key 401")
            yield  # pragma: no cover - 让函数成为生成器

    original_provider = skybot_module.get_provider
    skybot_module.get_provider = lambda profile: _FailProvider()
    client = TestClient(app)
    try:
        r = client.post("/chat", json={"question": "你好", "session_id": "llm-error-map"})
        check("/chat 认证失败映射 502", r.status_code == 502, str(r.status_code))
        check("/chat 文案不泄漏", "sk-secret" not in r.text and "relay.example" not in r.text)
        check("/chat 用 user_message", r.json()["detail"] == LLMAuthError().user_message, r.text)

        r2 = client.post("/chat/stream", json={"question": "你好", "session_id": "llm-error-map"})
        check("/chat/stream 仍 200 起流", r2.status_code == 200, str(r2.status_code))
        events = []
        for frame in r2.content.decode("utf-8").split("\n\n"):
            if not frame.strip():
                continue
            name = data = None
            for line in frame.split("\n"):
                if line.startswith("event:"):
                    name = line[6:].strip()
                elif line.startswith("data:"):
                    data = json.loads(line[5:].strip())
            if name:
                events.append((name, data))
        names = [name for name, _ in events]
        check("SSE 事件名保持 error", names == ["error"], str(names))
        payload = events[0][1]
        check("SSE error 保留 message", payload.get("message") == LLMAuthError().user_message)
        check("SSE error 追加 code", payload.get("code") == "llm_auth_failed")
        check("SSE error 追加 retryable", payload.get("retryable") is False)
        check("SSE error 不含 done", "done" not in names)
        check("SSE 文案不泄漏", "sk-secret" not in r2.text)
    finally:
        skybot_module.get_provider = original_provider
        sessions.delete_session("llm-error-map")


# ---------- 1E 显式重试 ----------


def _chunk(text=None, reasoning=None, finish=None):
    delta = SimpleNamespace(content=text, reasoning_content=reasoning, tool_calls=None)
    return SimpleNamespace(choices=[SimpleNamespace(delta=delta, finish_reason=finish)])


class _ScriptedStream:
    def __init__(self, chunks=(), error_after=None, error=None):
        self._chunks = list(chunks)
        self._error_after = error_after
        self._error = error
        self.closed = False
        self.consumed = 0

    def __iter__(self):
        for chunk in self._chunks:
            self.consumed += 1
            yield chunk
            if self._error_after is not None and self.consumed == self._error_after:
                raise self._error or RuntimeError("流断了")
        if self._error_after == 0:
            raise self._error or RuntimeError("流断了")

    def close(self):
        self.closed = True


class _ScriptedClient:
    def __init__(self, create):
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=create))


def _provider_with(create):
    profile = _profile()
    provider = OpenAICompatibleProvider(profile)
    provider._client_for = lambda p: _ScriptedClient(create)
    provider.retry_policy = RetryPolicy(base_delay=0.0, jitter=0.0)
    return provider, profile


def test_sdk_retry_disabled():
    reset_providers()
    client = create_client(_profile())
    check("SDK 隐式重试关闭", client.max_retries == 0, str(client.max_retries))
    reset_providers()


def test_retry_before_first_event():
    request = httpx.Request("POST", "https://relay.example/v1/chat/completions")
    calls = {"n": 0}

    def create(**kwargs):
        calls["n"] += 1
        if calls["n"] <= 2:
            raise openai.APITimeoutError(request=request)
        return _ScriptedStream([_chunk(text="重试后成功"), _chunk(finish="stop")])

    provider, profile = _provider_with(create)
    events = list(provider.stream(LLMRequest(messages=[]), profile))
    check("首包前失败重试两次", calls["n"] == 3, str(calls["n"]))
    check(
        "重试后正常产出文字",
        any(isinstance(e, TextDeltaEvent) and e.text == "重试后成功" for e in events),
        str(events),
    )
    check("重试后正常 done", isinstance(events[-1], StreamDoneEvent))


def test_failed_stream_closed_before_retry():
    request = httpx.Request("POST", "https://relay.example/v1/chat/completions")
    failed = _ScriptedStream([], error_after=0, error=openai.APITimeoutError(request=request))
    calls = {"n": 0}

    def create(**kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            return failed
        return _ScriptedStream([_chunk(text="ok"), _chunk(finish="stop")])

    provider, profile = _provider_with(create)
    events = list(provider.stream(LLMRequest(messages=[]), profile))
    check("失败流已关闭再重试", failed.closed is True)
    check("第二次请求成功", calls["n"] == 2 and any(isinstance(e, TextDeltaEvent) for e in events))


def test_no_retry_after_first_event():
    stream = _ScriptedStream([_chunk(text="已发")], error_after=1, error=RuntimeError("后段断了"))
    calls = {"n": 0}

    def create(**kwargs):
        calls["n"] += 1
        return stream

    provider, profile = _provider_with(create)
    error = None
    try:
        list(provider.stream(LLMRequest(messages=[]), profile))
    except LLMStreamInterruptedError as exc:
        error = exc
    check("已输出后中断抛 StreamInterrupted", error is not None, str(error))
    check("已输出后不重试", calls["n"] == 1, str(calls["n"]))
    check("中断后上游流仍被关闭", stream.closed is True)


def test_no_retry_when_prior_output():
    request = httpx.Request("POST", "https://relay.example/v1/chat/completions")
    calls = {"n": 0}

    def create(**kwargs):
        calls["n"] += 1
        raise openai.APITimeoutError(request=request)

    provider, profile = _provider_with(create)
    error = None
    try:
        list(provider.stream(LLMRequest(messages=[], allow_retry=False), profile))
    except LLMTimeoutError as exc:
        error = exc
    check("前序已发 trace 时后续回合不重试", calls["n"] == 1 and error is not None, str(calls["n"]))


def test_backoff_bounds():
    policy = RetryPolicy()
    check("退避上限 5 秒", policy.delay_for(10) <= 5.0, str(policy.delay_for(10)))
    delay = policy.delay_for(0)
    check("首次退避含抖动且不为负", 0.8 <= delay <= 1.2, str(delay))
    check("默认最多重试 2 次", policy.max_retries == 2, str(policy.max_retries))


def test_agent_passes_retry_flag_across_rounds():
    """Agent：首轮产出 trace 后，第二轮请求必须 allow_retry=False。"""
    from app.agents.skybot import Skybot
    from app.memory.session_memory import SessionMemory

    class _Provider:
        def __init__(self):
            self.flags = []

        def stream(self, request, profile):
            self.flags.append(request.allow_retry)
            if len(self.flags) == 1:
                yield ToolCallsReadyEvent(
                    tool_calls=[
                        ToolCallData(
                            id="call_1",
                            name="local_calculate",
                            raw_arguments='{"expression": "1+1"}',
                        )
                    ]
                )
                yield StreamDoneEvent(finish_reason="tool_calls")
                return
            yield TextDeltaEvent(text="答案是 2")
            yield StreamDoneEvent(finish_reason="stop")

    provider = _Provider()
    original_provider = skybot_module.get_provider
    skybot_module.get_provider = lambda profile: provider
    try:
        skybot = Skybot(memory=SessionMemory(max_rounds=5))
        skybot._tools = []
        skybot._mcp_available = False
        events = list(skybot.stream_chat("1+1"))
    finally:
        skybot_module.get_provider = original_provider

    check("首轮允许重试", provider.flags == [True, False], str(provider.flags))
    check("第二轮回合正常完成", any(e["type"] == "done" for e in events))


# ---------- 1F 厂商适配 ----------


def test_openai_payload_hooks():
    profile = _profile(provider="openai", model="o3-mini")
    provider = OpenAIProvider(profile)
    payload = provider._build_payload(
        LLMRequest(messages=[], temperature=0.7, max_tokens=99), profile, stream=False
    )
    check(
        "推理模型改用 max_completion_tokens",
        payload.get("max_completion_tokens") == 99 and "max_tokens" not in payload,
        str(payload),
    )
    check("推理模型不带 temperature", "temperature" not in payload, str(payload))

    normal_profile = _profile(provider="openai", model="gpt-4o-mini")
    normal = OpenAIProvider(normal_profile)._build_payload(
        LLMRequest(messages=[], temperature=0.7, max_tokens=99),
        normal_profile,
        stream=False,
    )
    check(
        "普通模型保留旧参数名",
        normal.get("max_tokens") == 99 and normal.get("temperature") == 0.7,
        str(normal),
    )


def test_deepseek_payload_hooks():
    profile = _profile(provider="deepseek", model="deepseek-reasoner")
    provider = DeepSeekProvider(profile)
    payload = provider._build_payload(
        LLMRequest(messages=[], temperature=0.5, max_tokens=50), profile, stream=False
    )
    check("reasoner 不带 temperature", "temperature" not in payload, str(payload))
    check("reasoner 保留 max_tokens", payload.get("max_tokens") == 50, str(payload))

    chat_profile = _profile(provider="deepseek", model="deepseek-chat")
    chat_payload = DeepSeekProvider(chat_profile)._build_payload(
        LLMRequest(messages=[], temperature=0.5), chat_profile, stream=False
    )
    check("普通 DeepSeek 保留 temperature", chat_payload.get("temperature") == 0.5)


def test_capability_disables_tools():
    profile = _profile(
        capabilities=ModelCapabilities(streaming=True, tool_calling=False, reasoning=False)
    )
    payload = OpenAICompatibleProvider(profile)._build_payload(
        LLMRequest(messages=[], tools=[{"type": "function"}]), profile, stream=False
    )
    check("不支持工具的档案省略 tools", "tools" not in payload, str(payload))


def test_vendor_error_mapping():
    profile = _profile(provider="openai")
    quota = _status_error(
        openai.RateLimitError,
        429,
        body={
            "error": {
                "message": "You exceeded your current quota",
                "type": "insufficient_quota",
                "code": "insufficient_quota",
            }
        },
    )
    error = OpenAIProvider(profile)._normalize_error(quota, profile)
    check("OpenAI 额度耗尽单独归类", error.code == "llm_quota_exceeded", error.code)
    check("额度耗尽不重试", error.retryable is False)

    ds_profile = _profile(provider="deepseek", model="deepseek-chat")
    overload = _status_error(
        openai.InternalServerError, 503, message="Server is overloaded"
    )
    ds_error = DeepSeekProvider(ds_profile)._normalize_error(overload, ds_profile)
    check("DeepSeek 过载单独归类", ds_error.code == "llm_overloaded", ds_error.code)
    check("DeepSeek 过载可重试", ds_error.retryable is True)


def test_reasoning_samples():
    # 非流式回包：reasoning_content 不进正文
    profile = _profile(provider="deepseek", model="deepseek-reasoner")
    provider = DeepSeekProvider(profile)
    message = SimpleNamespace(content="干净答案", reasoning_content="推理过程", tool_calls=None)
    response = SimpleNamespace(
        choices=[SimpleNamespace(message=message, finish_reason="stop")]
    )
    result = provider._to_llm_response(response)
    check("非流式正文不含推理", result.content == "干净答案", result.content)
    check("非流式推理单独存放", result.reasoning_content == "推理过程")

    # 流式回包：推理走 ReasoningDeltaEvent，正文只有 content
    class _Client:
        chat = SimpleNamespace(
            completions=SimpleNamespace(
                create=lambda **kwargs: _ScriptedStream(
                    [
                        _chunk(reasoning="推理过程"),
                        _chunk(text="干净答案"),
                        _chunk(finish="stop"),
                    ]
                )
            )
        )

    provider._client_for = lambda p: _Client()
    events = list(provider.stream(LLMRequest(messages=[]), profile))
    reasoning = [e.text for e in events if isinstance(e, ReasoningDeltaEvent)]
    texts = [e.text for e in events if isinstance(e, TextDeltaEvent)]
    check("流式推理单独成事件", reasoning == ["推理过程"], str(reasoning))
    check("流式正文不含推理", texts == ["干净答案"], str(texts))


def main():
    test_client_timeouts()
    test_error_mapping()
    test_http_and_sse_mapping()
    test_sdk_retry_disabled()
    test_retry_before_first_event()
    test_failed_stream_closed_before_retry()
    test_no_retry_after_first_event()
    test_no_retry_when_prior_output()
    test_backoff_bounds()
    test_agent_passes_retry_flag_across_rounds()
    test_openai_payload_hooks()
    test_deepseek_payload_hooks()
    test_capability_disables_tools()
    test_vendor_error_mapping()
    test_reasoning_samples()

    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
