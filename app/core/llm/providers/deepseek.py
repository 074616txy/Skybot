"""DeepSeek 特化（按设计稿 app/core/llm/providers/deepseek.py）。

差异点（1F）：
  · deepseek-reasoner 不接受自定义 sampling 参数，构建请求时剔除 temperature；
  · reasoning_content 只作为独立字段 / ReasoningDeltaEvent 交给上层，
    绝不并入正文；按主人要求也不写回历史消息；
  · 高峰期过载错误识别为可重试的服务繁忙。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.llm.errors import LLMServiceUnavailableError
from app.core.llm.providers.openai_compat import OpenAICompatibleProvider
from app.core.llm.types import LLMRequest

if TYPE_CHECKING:
    from app.core.models import ModelProfile

_OVERLOAD_MARKERS = ("overload", "server is busy", "too busy", "过载", "服务器繁忙")


class DeepSeekProvider(OpenAICompatibleProvider):
    provider_name = "deepseek"

    def _build_payload(
        self, request: LLMRequest, profile: "ModelProfile", *, stream: bool
    ) -> dict[str, Any]:
        payload = super()._build_payload(request, profile, stream=stream)
        if "reasoner" in (profile.model or "").lower():
            payload.pop("temperature", None)
        return payload

    def _normalize_error(
        self, exc: BaseException, profile: "ModelProfile", *, emitted_any: bool = False
    ) -> BaseException:
        error = super()._normalize_error(exc, profile, emitted_any=emitted_any)
        if isinstance(error, LLMServiceUnavailableError):
            text = f"{error.detail}".lower()
            if any(marker in text for marker in _OVERLOAD_MARKERS):
                return LLMServiceUnavailableError(
                    code="llm_overloaded",
                    user_message="模型服务当前繁忙，请稍后重试或切换模型。",
                    retryable=True,
                    detail=error.detail,
                    provider=error.provider,
                    upstream_status=error.upstream_status,
                )
        return error
