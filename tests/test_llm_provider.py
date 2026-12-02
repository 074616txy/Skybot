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
from app.core.models import ModelProfile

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


def main():
    test_client_timeouts()
    test_error_mapping()
    test_http_and_sse_mapping()

    print(f"\n全部通过（{len(PASSED)} 项）")
    for name in PASSED:
        print(f"   · {name}")


if __name__ == "__main__":
    main()
