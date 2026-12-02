"""LLM 错误归类。

把各家 SDK 的异常统一成带 code / retryable 的自家异常，
HTTP/SSE 映射（1D）和重试决策（1E）只认这两个字段，
不再各自去猜 SDK 的错误类型。

1A 只定义结构，映射逻辑在后续步骤接入。
"""

from __future__ import annotations


class LLMError(Exception):
    """所有模型调用错误的基类。"""

    code = "llm_error"
    retryable = False

    def __init__(
        self,
        message: str,
        *,
        provider: str | None = None,
        retryable: bool | None = None,
    ):
        super().__init__(message)
        # provider 只用于日志/归类，不对外暴露地址和密钥
        self.provider = provider
        if retryable is not None:
            self.retryable = retryable


class ProviderError(LLMError):
    """Provider 侧的调用失败（上游返回错误、连接失败等）。"""

    code = "provider_error"


class ProviderTimeoutError(ProviderError):
    """连接或读取空闲超时，可重试。"""

    code = "timeout"
    retryable = True


class ProviderRateLimitError(ProviderError):
    """限流 / 配额，可退避重试。"""

    code = "rate_limit"
    retryable = True


class ProviderAuthError(ProviderError):
    """鉴权失败：重试没有意义，应直接暴露给运维配置。"""

    code = "auth"


class ProviderBadResponseError(ProviderError):
    """回包结构不符合协议（缺字段、无法解析等）。"""

    code = "bad_response"


class UnsupportedCapabilityError(LLMError):
    """档案不支持本次调用需要的能力（例如没有工具能力却传了 tools）。"""

    code = "unsupported_capability"
