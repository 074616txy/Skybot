"""OpenAI（ChatGPT）特化（按设计稿 app/core/llm/providers/openai.py）。

差异点（1F）：
  · 推理系列（o1 / o3 / o4 / gpt-5）用 max_completion_tokens，且不接受 temperature；
  · 429 区分“真限流（可退避）”和“额度耗尽（不可重试）”；
  · capabilities.tool_calling 为 False 时由基类省略 tools。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any

from app.core.llm.errors import LLMAuthError, LLMRateLimitError
from app.core.llm.providers.openai_compat import OpenAICompatibleProvider
from app.core.llm.types import LLMRequest

if TYPE_CHECKING:
    from app.core.models import ModelProfile

_REASONING_MODEL = re.compile(r"^(o1|o3|o4|gpt-5)")
_EFFORT_MAP: dict[str, str] = {
    "low": "low",
    "medium": "medium",
    "med": "medium",
    "high": "high",
    "max": "high",
}


class OpenAIProvider(OpenAICompatibleProvider):
    provider_name = "openai"

    def _build_payload(
        self, request: LLMRequest, profile: "ModelProfile", *, stream: bool
    ) -> dict[str, Any]:
        payload = super()._build_payload(request, profile, stream=stream)
        if self._is_reasoning_model(profile.model):
            # 推理模型参数名不同，且不支持自定义 temperature
            if "max_tokens" in payload:
                payload["max_completion_tokens"] = payload.pop("max_tokens")
            payload.pop("temperature", None)
            raw_effort = (getattr(request, "reasoning_effort", None) or "").strip().lower()
            mapped_effort = _EFFORT_MAP.get(raw_effort)
            if mapped_effort:
                payload["reasoning_effort"] = mapped_effort
        return payload

    @staticmethod
    def _is_reasoning_model(model: str) -> bool:
        return bool(_REASONING_MODEL.match((model or "").strip().lower()))

    def _normalize_error(
        self, exc: BaseException, profile: "ModelProfile", *, emitted_any: bool = False
    ) -> BaseException:
        error = super()._normalize_error(exc, profile, emitted_any=emitted_any)
        body = str(getattr(exc, "body", "") or "")
        text = f"{getattr(exc, 'code', '')} {body} {error.detail}".lower()
        is_rate_limit_quota = (
            isinstance(error, LLMRateLimitError)
            and error.code == "llm_rate_limit"
            and ("insufficient_quota" in text or "quota" in text)
        )
        is_forbidden_balance = isinstance(error, LLMAuthError) and any(
            marker in text for marker in ("insufficient_balance", "insufficient_quota", "account balance")
        )
        if is_rate_limit_quota or is_forbidden_balance:
            # 额度或余额耗尽重试没有意义，交给运维检查配置
            msg = (
                "模型额度或余额不足，请检查后端模型配置。"
                if is_forbidden_balance
                else "模型额度不足，请检查后端模型配置。"
            )
            return LLMRateLimitError(
                code="llm_quota_exceeded",
                user_message=msg,
                retryable=False,
                detail=error.detail,
                provider=error.provider,
                upstream_status=error.upstream_status,
            )
        return error
