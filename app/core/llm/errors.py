"""统一 LLM 异常体系与友好文案映射（按设计稿 app/core/llm/errors.py）。

约定：
  · code / retryable / http_status 给接口层和重试层判断用；
  · user_message 是能直接给前端看的中文提示，绝不含密钥、地址和堆栈；
  · detail 只写服务端日志。

1A 只定义体系，SDK 异常 -> 这里的映射在 1D 接入。
"""

from __future__ import annotations


class LLMError(Exception):
    """所有模型调用错误的基类。"""

    def __init__(
        self,
        *,
        code: str,
        user_message: str,
        detail: str = "",
        retryable: bool = False,
        http_status: int = 502,
        provider: str = "",
        upstream_status: int | None = None,
    ):
        super().__init__(user_message)
        self.code = code
        self.user_message = user_message
        self.detail = detail
        self.retryable = retryable
        self.http_status = http_status
        self.provider = provider
        self.upstream_status = upstream_status


class _MappedLLMError(LLMError):
    """带默认 code / 文案 / HTTP 码的子类公共壳。

    子类只覆盖四个 default_*，构造时仍可显式改任意字段。
    """

    default_code = "llm_error"
    default_user_message = "模型调用失败，请稍后重试。"
    default_retryable = False
    default_http_status = 502

    def __init__(
        self,
        *,
        code: str | None = None,
        user_message: str | None = None,
        retryable: bool | None = None,
        http_status: int | None = None,
        **kwargs,
    ):
        super().__init__(
            code=code or self.default_code,
            user_message=user_message or self.default_user_message,
            retryable=self.default_retryable if retryable is None else retryable,
            http_status=http_status or self.default_http_status,
            **kwargs,
        )


class LLMTimeoutError(_MappedLLMError):
    default_code = "llm_timeout"
    default_user_message = "模型响应超时，请稍后重试或切换其他模型。"
    default_retryable = True  # 仅首包前可重试，由 retry 层守卫生效
    default_http_status = 504


class LLMRateLimitError(_MappedLLMError):
    default_code = "llm_rate_limit"
    default_user_message = "当前模型请求过于频繁，请稍后再试。"
    default_retryable = True
    default_http_status = 429


class LLMServiceUnavailableError(_MappedLLMError):
    default_code = "llm_unavailable"
    default_user_message = "模型服务暂时不可用，请稍后重试或切换模型。"
    default_retryable = True
    default_http_status = 503


class LLMAuthError(_MappedLLMError):
    default_code = "llm_auth_failed"
    default_user_message = "模型服务认证失败，请检查后端模型配置。"
    default_http_status = 502


class LLMContextLengthError(_MappedLLMError):
    default_code = "llm_context_exceeded"
    default_user_message = "当前对话过长，已超出模型上下文上限，请新建会话。"
    default_http_status = 400


class LLMInvalidRequestError(_MappedLLMError):
    default_code = "llm_invalid_request"
    default_user_message = "当前模型不支持此次请求参数，请尝试切换模型。"
    default_http_status = 400


class LLMStreamInterruptedError(_MappedLLMError):
    default_code = "llm_stream_interrupted"
    default_user_message = "回复生成中途中断，已显示的内容已保留，可直接重试。"
    default_http_status = 502
