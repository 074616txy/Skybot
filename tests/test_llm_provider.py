"""Provider 层专项验收（设计稿 P0-Step 2）

运行方式（项目根目录）：
    .venv\\Scripts\\python.exe -X utf8 tests\\test_llm_provider.py

覆盖：
  1D 超时与错误映射：分段超时、LLMError 归类、HTTP/SSE 映射、脱敏
  1E 显式重试：关闭 SDK 隐式重试、首包前重试、首包后禁重试、退避上限
  1F 厂商适配：OpenAI / DeepSeek 参数钩子、能力降级、reasoning 处理
"""

import json
import os
import socket
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx
import openai
import pytest


@contextmanager
def _offline_env():
    with patch.dict(os.environ), patch("dotenv.load_dotenv", return_value=False):
        for name in list(os.environ):
            if name.startswith(("LLM_", "OPENAI_", "DEEPSEEK_")):
                del os.environ[name]
        yield


if __name__ == "__main__" and "--live" in sys.argv[1:]:
    import app.core.config as config
else:
    with _offline_env():
        import app.core.config as config

import app.agents.skybot as skybot_module
import app.core.llm.registry as llm_registry
import app.core.models as models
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
from app.core.llm.registry import create_client, get_provider, reset_providers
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


@pytest.fixture(autouse=True)
def _offline(monkeypatch, tmp_path):
    def deny(*args, **kwargs):
        pytest.fail("离线测试禁止外网")

    connect = socket.socket.connect

    def loopback_only(sock, address):
        # Windows asyncio 用本机回环连接实现 socketpair。
        if isinstance(address, tuple) and address[0] in ("127.0.0.1", "::1"):
            return connect(sock, address)
        deny()

    with _offline_env():
        monkeypatch.setattr(socket.socket, "connect", loopback_only)
        monkeypatch.setattr(socket, "getaddrinfo", deny)
        monkeypatch.setattr(config, "LLM_API_KEY", "mock")
        monkeypatch.setattr(config, "LLM_MODEL", "mock-model")
        monkeypatch.setattr(config, "LLM_BASE_URL", "https://api.deepseek.com")
        for name in ("LLM_MODELS", "OPENAI_API_KEY", "OPENAI_MODEL_ID", "OPENAI_BASE_URL"):
            monkeypatch.setattr(config, name, None)
        monkeypatch.setattr(models, "_registry", None)
        monkeypatch.setattr(models, "_vault_profiles", lambda ids: [])
        for name in ("_clients", "_instances"):
            monkeypatch.setattr(llm_registry, name, {})
        monkeypatch.setattr(OpenAICompatibleProvider, "_record_ledger", lambda *a, **kw: None)
        monkeypatch.setattr(skybot_module.aihot_mcp, "get_tools_definition", lambda: [])
        import app.main as main_module
        from app.core.session_manager import SessionManager
        from app.memory.session_store import SessionStore

        monkeypatch.setattr(main_module, "sessions", SessionManager(store=SessionStore(base_dir=tmp_path)))
        try:
            yield
        finally:
            reset_providers()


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

    forbidden_balance = _status_error(
        openai.PermissionDeniedError,
        403,
        body={"code": "INSUFFICIENT_BALANCE", "message": "Insufficient account balance"},
    )
    oa_balance_err = OpenAIProvider(profile)._normalize_error(forbidden_balance, profile)
    check(
        "OpenAI 403 余额不足归类为额度耗尽",
        oa_balance_err.code == "llm_quota_exceeded" and oa_balance_err.retryable is False,
        f"code={oa_balance_err.code} retryable={oa_balance_err.retryable}",
    )


def test_openai_env_auto_registration():
    """Step 2：配置 OPENAI_API_KEY + OPENAI_MODEL_ID 时自动注册且 GET /models 脱敏。"""
    from fastapi.testclient import TestClient

    from app.main import app

    saved = (
        config.LLM_BASE_URL,
        config.LLM_MODELS,
        config.OPENAI_API_KEY,
        config.OPENAI_BASE_URL,
        config.OPENAI_MODEL_ID,
    )
    try:
        config.LLM_BASE_URL = "https://api.deepseek.com/v1"
        config.LLM_MODELS = None
        config.OPENAI_API_KEY = "sk-relay-secret-never-leak"
        config.OPENAI_BASE_URL = "https://relay.example/v1"
        config.OPENAI_MODEL_ID = "gpt-6.2-sol"
        models.reset_registry()
        reset_providers()

        reg = models.registry()
        check("OPENAI_* 自动发现写入模型表", "gpt-6.2-sol" in reg, str(list(reg)))
        profile = models.resolve("gpt-6.2-sol")
        check("自动发现档案归属 openai", profile.provider == "openai", str(profile.provider))
        check("自动发现档案使用指定地址", profile.base_url == "https://relay.example/v1", profile.base_url)

        client = TestClient(app)
        res = client.get("/models")
        check("GET /models 200", res.status_code == 200, str(res.status_code))
        items = {m["id"]: m for m in res.json()["models"]}
        check("GET /models 暴露 gpt-6.2-sol 且标为 openai", items.get("gpt-6.2-sol", {}).get("provider") == "openai", str(items))
        check("GET /models 不泄漏 OpenAI 密钥与中转地址", "sk-relay-secret" not in res.text and "relay.example" not in res.text)
    finally:
        (
            config.LLM_BASE_URL,
            config.LLM_MODELS,
            config.OPENAI_API_KEY,
            config.OPENAI_BASE_URL,
            config.OPENAI_MODEL_ID,
        ) = saved
        models.reset_registry()
        reset_providers()


def test_dual_provider_isolation_and_switch():
    """Step 2：DeepSeek + OpenAI 双厂商连接池隔离、跨端切换与同会话记忆共享（离线替身）。"""
    from fastapi.testclient import TestClient

    import app.main as main_module
    from app.core.session_manager import SessionManager
    from app.memory.session_store import SessionStore

    ds_profile = _profile(
        id="ds-chat",
        label="DeepSeek Chat",
        model="deepseek-chat",
        base_url="https://api.deepseek.com/v1",
        api_key="sk-ds-fake-secret",
        provider="deepseek",
    )
    oa_profile = _profile(
        id="gpt-6.2-sol",
        label="OpenAI（gpt-6.2-sol）",
        model="gpt-6.2-sol",
        base_url="https://relay.example/v1",
        api_key="sk-oa-fake-secret",
        provider="openai",
    )

    reset_providers()
    ds_provider = get_provider(ds_profile)
    oa_provider = get_provider(oa_profile)
    check("DeepSeek 命中 DeepSeekProvider", isinstance(ds_provider, DeepSeekProvider), type(ds_provider).__name__)
    check("OpenAI 命中 OpenAIProvider", isinstance(oa_provider, OpenAIProvider), type(oa_provider).__name__)
    check("双厂商客户端连接池隔离", create_client(ds_profile) is not create_client(oa_profile))
    reset_providers()

    call_log: list[tuple[str, str, bool]] = []

    class _ProviderClient:
        def __init__(self, tag: str):
            self.tag = tag
            self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

        def _create(self, *, model, messages, tools=None, stream=False, **kwargs):
            call_log.append((self.tag, model, bool(stream)))
            has_tool_result = any(
                (m.get("role") if isinstance(m, dict) else getattr(m, "role", None)) == "tool"
                for m in messages
            )
            seen_secret_echo = "暗号：SKYBOT-OFFLINE" in json.dumps(messages, ensure_ascii=False)
            if not stream:
                return SimpleNamespace(
                    choices=[
                        SimpleNamespace(
                            message=SimpleNamespace(
                                content=f"[{self.tag}:{model}] 已收到",
                                tool_calls=None,
                            ),
                            finish_reason="stop",
                        )
                    ]
                )

            def _gen():
                if not has_tool_result:
                    yield SimpleNamespace(
                        choices=[
                            SimpleNamespace(
                                delta=SimpleNamespace(
                                    content=None,
                                    reasoning_content=None,
                                    tool_calls=[
                                        SimpleNamespace(
                                            index=0,
                                            id="call_calc_1",
                                            function=SimpleNamespace(
                                                name="local_calculate",
                                                arguments='{"expression":"6*7"}',
                                            ),
                                        )
                                    ],
                                ),
                                finish_reason=None,
                            )
                        ]
                    )
                    yield SimpleNamespace(
                        choices=[SimpleNamespace(delta=SimpleNamespace(content=None, reasoning_content=None, tool_calls=None), finish_reason="tool_calls")]
                    )
                    return
                ans = f"[{self.tag}:{model}] 结果42，历史继承={seen_secret_echo}"
                yield SimpleNamespace(
                    choices=[SimpleNamespace(delta=SimpleNamespace(content=ans, reasoning_content=None, tool_calls=None), finish_reason=None)]
                )
                yield SimpleNamespace(
                    choices=[SimpleNamespace(delta=SimpleNamespace(content=None, reasoning_content=None, tool_calls=None), finish_reason="stop")]
                )

            return _gen()

    saved_cfg = (
        config.LLM_BASE_URL,
        config.LLM_MODELS,
        config.OPENAI_API_KEY,
        config.OPENAI_BASE_URL,
        config.OPENAI_MODEL_ID,
    )
    saved_create_client = llm_registry.create_client
    saved_tools = skybot_module.aihot_mcp.get_tools_definition
    saved_sessions = main_module.sessions

    with tempfile.TemporaryDirectory() as tmp:
        try:
            config.LLM_BASE_URL = "https://api.deepseek.com/v1"
            config.LLM_MODELS = json.dumps(
                [
                    {
                        "id": "ds-chat",
                        "label": "DeepSeek Chat",
                        "model": "deepseek-chat",
                        "base_url": "https://api.deepseek.com/v1",
                        "api_key": "sk-ds-fake-secret",
                        "provider": "deepseek",
                    }
                ]
            )
            config.OPENAI_API_KEY = "sk-oa-fake-secret"
            config.OPENAI_BASE_URL = "https://relay.example/v1"
            config.OPENAI_MODEL_ID = "gpt-6.2-sol"
            models.reset_registry()
            reset_providers()

            ds_client = _ProviderClient("deepseek")
            oa_client = _ProviderClient("openai")
            llm_registry.create_client = lambda p: oa_client if p.provider == "openai" else ds_client  # type: ignore[assignment]
            skybot_module.aihot_mcp.get_tools_definition = lambda: []
            main_module.sessions = SessionManager(store=SessionStore(base_dir=Path(tmp)))

            client = TestClient(main_module.app)
            r1 = client.post(
                "/chat",
                json={
                    "question": "记住暗号：SKYBOT-OFFLINE",
                    "session_id": "dual-switch",
                    "model_id": "ds-chat",
                },
            )
            check("双厂商同会话 DeepSeek /chat 成功", r1.status_code == 200 and "[deepseek:deepseek-chat]" in r1.json()["answer"], r1.text)

            r2 = client.post(
                "/chat/stream",
                json={
                    "question": "用计算器算 6*7 并确认历史记忆",
                    "session_id": "dual-switch",
                    "model_id": "gpt-6.2-sol",
                },
            )
            check("双厂商同会话切换 OpenAI /chat/stream 200", r2.status_code == 200, str(r2.status_code))
            text = r2.content.decode("utf-8")
            check("切换 OpenAI 后 SSE 工具轨迹与流式结果正常", "local_calculate" in text and "结果42" in text and "历史继承=True" in text, text[:300])
            check(
                "调用日志证实先走 DeepSeek 后走 OpenAI（工具两回合同模型）",
                call_log == [
                    ("deepseek", "deepseek-chat", False),
                    ("openai", "gpt-6.2-sol", True),
                    ("openai", "gpt-6.2-sol", True),
                ],
                str(call_log),
            )
        finally:
            (
                config.LLM_BASE_URL,
                config.LLM_MODELS,
                config.OPENAI_API_KEY,
                config.OPENAI_BASE_URL,
                config.OPENAI_MODEL_ID,
            ) = saved_cfg
            llm_registry.create_client = saved_create_client
            skybot_module.aihot_mcp.get_tools_definition = saved_tools
            main_module.sessions = saved_sessions
            models.reset_registry()
            reset_providers()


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


def _parse_sse(raw: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for frame in raw.split("\n\n"):
        if not frame.strip():
            continue
        name = data = None
        for line in frame.split("\n"):
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data = json.loads(line[5:].strip())
        if name and data is not None:
            events.append((name, data))
    return events


def run_live_dual_provider_check():
    """真实联调（仅当传 --live 时运行）：DeepSeek 与 OpenAI 各跑一次真实问答、流式工具与跨厂商切换。"""
    from fastapi.testclient import TestClient

    import app.main as main_module

    models.reset_registry()
    reset_providers()
    reg = models.registry()

    ds_id = next(
        (pid for pid, p in reg.items() if p.provider == "deepseek" and (p.api_key or "").strip()),
        None,
    )
    oa_id = next(
        (pid for pid, p in reg.items() if p.provider == "openai" and (p.api_key or "").strip()),
        None,
    )
    check("真实联调前提：已配置 DeepSeek 模型档案", ds_id is not None, str([(k, v.provider) for k, v in reg.items()]))
    check("真实联调前提：已配置 OpenAI 模型档案", oa_id is not None, str([(k, v.provider) for k, v in reg.items()]))
    assert ds_id and oa_id

    secret_tokens = [
        tok
        for tok in (
            (config.LLM_API_KEY or "").strip(),
            (config.OPENAI_API_KEY or "").strip(),
        )
        if len(tok) >= 8
    ]

    def _assert_no_secrets(text: str, label: str):
        for tok in secret_tokens:
            check(f"{label} 响应不泄漏密钥", tok not in text)

    saved_tools = skybot_module.aihot_mcp.get_tools_definition
    skybot_module.aihot_mcp.get_tools_definition = lambda: []
    live_sids = [
        "live-ds-chat",
        "live-oa-chat",
        "live-ds-stream",
        "live-oa-stream",
        "live-switch-session",
    ]
    client = TestClient(main_module.app)
    try:
        # 1. DeepSeek 真实非流式
        r_ds = client.post("/chat", json={"question": "请只回复 OK", "session_id": live_sids[0], "model_id": ds_id})
        check(f"[LIVE] DeepSeek ({ds_id}) /chat 200", r_ds.status_code == 200 and bool(r_ds.json().get("answer", "").strip()), r_ds.text[:240])
        _assert_no_secrets(r_ds.text, "DeepSeek /chat")

        # 2. OpenAI 真实非流式
        r_oa = client.post("/chat", json={"question": "请只回复 OK", "session_id": live_sids[1], "model_id": oa_id})
        check(f"[LIVE] OpenAI ({oa_id}) /chat 200", r_oa.status_code == 200 and bool(r_oa.json().get("answer", "").strip()), r_oa.text[:240])
        _assert_no_secrets(r_oa.text, "OpenAI /chat")

        # 3. DeepSeek 真实流式 + 工具调用
        r_ds_s = client.post(
            "/chat/stream",
            json={"question": "请务必调用 local_calculate 工具计算 13 * 17，并给出最终数字结果。", "session_id": live_sids[2], "model_id": ds_id},
        )
        check(f"[LIVE] DeepSeek ({ds_id}) /chat/stream 200", r_ds_s.status_code == 200, str(r_ds_s.status_code))
        ds_evs = _parse_sse(r_ds_s.content.decode("utf-8"))
        ds_done = [d for n, d in ds_evs if n == "done"]
        check(
            f"[LIVE] DeepSeek ({ds_id}) 流式工具调用成功含 221",
            bool(ds_done)
            and any(n == "trace" and d.get("item", {}).get("name") == "local_calculate" for n, d in ds_evs)
            and "221" in ds_done[-1].get("answer", ""),
            str(ds_evs)[:300],
        )

        # 4. OpenAI 真实流式 + 工具调用
        r_oa_s = client.post(
            "/chat/stream",
            json={"question": "请务必调用 local_calculate 工具计算 19 * 23，并给出最终数字结果。", "session_id": live_sids[3], "model_id": oa_id},
        )
        check(f"[LIVE] OpenAI ({oa_id}) /chat/stream 200", r_oa_s.status_code == 200, str(r_oa_s.status_code))
        oa_evs = _parse_sse(r_oa_s.content.decode("utf-8"))
        oa_done = [d for n, d in oa_evs if n == "done"]
        check(
            f"[LIVE] OpenAI ({oa_id}) 流式工具调用成功含 437",
            bool(oa_done)
            and any(n == "trace" and d.get("item", {}).get("name") == "local_calculate" for n, d in oa_evs)
            and "437" in oa_done[-1].get("answer", ""),
            str(oa_evs)[:300],
        )

        # 5. 跨供应商同会话切换
        r_sw1 = client.post(
            "/chat",
            json={
                "question": "记住本次对话暗号：SKYBOT-V1-ALPHA。不需要调用工具，请只回复「已记住」。",
                "session_id": live_sids[4],
                "model_id": ds_id,
            },
        )
        check("[LIVE] 同会话首轮 DeepSeek 记忆写入成功", r_sw1.status_code == 200, r_sw1.text[:240])
        r_sw2 = client.post(
            "/chat",
            json={
                "question": "刚才告诉你的暗号是什么？请直接原文输出暗号，不要调用工具。",
                "session_id": live_sids[4],
                "model_id": oa_id,
            },
        )
        check(
            f"[LIVE] 同会话切 OpenAI ({oa_id}) 成功召回暗号",
            r_sw2.status_code == 200 and "SKYBOT-V1-ALPHA" in r_sw2.json().get("answer", ""),
            r_sw2.text[:240],
        )
        _assert_no_secrets(r_sw2.text, "跨供应商切换")
    finally:
        skybot_module.aihot_mcp.get_tools_definition = saved_tools
        for sid in live_sids:
            main_module.sessions.delete_session(sid)


@pytest.mark.parametrize("vendor", [DeepSeekProvider, OpenAIProvider])
@pytest.mark.parametrize("finish", ["stop", None])
def test_vendor_delta_sequence(vendor, finish):
    profile = _profile(provider=vendor.provider_name)
    provider = vendor(profile)
    chunks = [_chunk(reasoning="想"), _chunk(text="你"), _chunk(), _chunk(text="好")]
    if finish:
        chunks.append(_chunk(finish=finish))
    provider._client_for = lambda p: _ScriptedClient(lambda **kw: _ScriptedStream(chunks))
    events = list(provider.stream(LLMRequest(messages=[]), profile))
    assert [e.type for e in events] == ["reasoning_delta", "text_delta", "text_delta", "done"]
    assert "".join(e.text for e in events if isinstance(e, TextDeltaEvent)) == "你好"
    # 按当前基线断言：静默 EOF 也被当作 stop，截断风险另立项。
    assert events[-1] == StreamDoneEvent(finish_reason="stop")


def test_interleaved_tool_fragments():
    def piece(index, ident, name, args):
        chunk = _chunk()
        chunk.choices[0].delta.tool_calls = [SimpleNamespace(
            index=index, id=ident, function=SimpleNamespace(name=name, arguments=args)
        )]
        return chunk

    chunks = [
        piece(1, "b", "pi", '{"x":'), piece(0, "old", "ad", '{"y":'),
        piece(1, "b", "ng", "2}"), piece(0, "a", "d", "1}"), _chunk(finish="tool_calls"),
    ]
    provider, profile = _provider_with(lambda **kw: _ScriptedStream(chunks))
    assert list(provider.stream(LLMRequest(messages=[]), profile)) == [
        ToolCallsReadyEvent(tool_calls=[ToolCallData("a", "add", '{"y":1}'), ToolCallData("b", "ping", '{"x":2}')]),
        StreamDoneEvent(finish_reason="tool_calls"),
    ]


@pytest.mark.parametrize("exc,code", [
    (httpx.ReadTimeout("first"), "llm_timeout"),
    (_status_error(openai.AuthenticationError, 401), "llm_auth_failed"),
    (_status_error(openai.RateLimitError, 429), "llm_rate_limit"),
    (openai.APIConnectionError(request=httpx.Request("POST", "https://mock.invalid")), "llm_unavailable"),
    # 按当前基线断言：首事件前原始 ReadError 回退为通用错误。
    (httpx.ReadError("closed"), "llm_error"),
])
def test_first_read_failure(exc, code):
    create = Mock(return_value=_ScriptedStream(error_after=0, error=exc))
    provider, profile = _provider_with(create)
    with pytest.raises(LLMError) as caught:
        next(provider.stream(LLMRequest(messages=[], allow_retry=False), profile))
    assert caught.value.code == code
    create.assert_called_once()


@pytest.mark.parametrize("recover", [True, False])
def test_retry_budget(recover):
    failure = httpx.ReadTimeout("first")
    success = _ScriptedStream([_chunk(text="OK"), _chunk(finish="stop")])
    create = Mock(side_effect=[failure, success] if recover else [failure] * 3)
    provider, profile = _provider_with(create)
    provider.retry_policy = RetryPolicy()
    with patch("app.core.llm.providers.openai_compat.time.sleep") as sleep:
        stream = provider.stream(LLMRequest(messages=[]), profile)
        if recover:
            assert list(stream) == [TextDeltaEvent(text="OK"), StreamDoneEvent()]
        else:
            with pytest.raises(LLMTimeoutError):
                next(stream)
        assert create.call_count == (2 if recover else 3)
        assert sleep.call_count == create.call_count - 1


@pytest.mark.parametrize("chunk", [_chunk(text="A"), _chunk(reasoning="R")])
@pytest.mark.parametrize("error", [httpx.ReadTimeout("idle"), httpx.ReadError("closed")])
def test_interrupted_sse(monkeypatch, chunk, error):
    from fastapi.testclient import TestClient
    from app.main import app

    create = Mock(return_value=_ScriptedStream([chunk], error_after=1, error=error))
    provider, _ = _provider_with(create)
    monkeypatch.setattr(skybot_module, "get_provider", lambda p: provider)
    response = TestClient(app).post("/chat/stream", json={"question": "test", "session_id": "interrupted"})
    names = [line[6:].strip() for line in response.text.splitlines() if line.startswith("event:")]
    assert names[-1:] == ["error"] and names.count("error") == 1 and "done" not in names
    assert "llm_stream_interrupted" in response.text
    create.assert_called_once()


@pytest.mark.parametrize("ds,oa", [(True, False), (False, True), (True, True), (False, False)])
def test_models_matrix(monkeypatch, ds, oa):
    from fastapi.testclient import TestClient
    from app.main import app

    if not ds:
        for name in ("LLM_API_KEY", "LLM_MODEL", "LLM_BASE_URL"):
            monkeypatch.setattr(config, name, None)
    if oa:
        monkeypatch.setattr(config, "OPENAI_API_KEY", "mock")
        monkeypatch.setattr(config, "OPENAI_MODEL_ID", "oa")
    models.reset_registry()
    response = TestClient(app).get("/models")
    assert response.status_code == 200
    payload = response.json()
    # 按当前基线断言：即使全空或仅有 OpenAI，仍保留并选中 default。
    assert payload["default"] == "default"
    expected = [("default", "deepseek" if ds else "openai_compat")]
    if oa:
        expected.append(("oa", "openai"))
    assert [(m["id"], m["provider"]) for m in payload["models"]] == expected
    assert all(set(m) == {"id", "label", "provider"} for m in payload["models"])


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
    test_openai_env_auto_registration()
    test_dual_provider_isolation_and_switch()

    if "--live" in sys.argv[1:]:
        run_live_dual_provider_check()

    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
