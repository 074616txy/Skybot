"""OpenAI 协议族的共享基类（按设计稿 app/core/llm/providers/openai_compat.py）。

OpenAI、DeepSeek 都走 Chat Completions 协议，公共部分放在这里：
  · 请求参数组装（_build_payload，1F 由厂商子类覆盖）；
  · 非流式调用与 SDK 响应 -> LLMResponse 的标准映射（1B）；
  · 流式 tool_calls 按 index 分片组装（1C）；
  · 异常归一化（_normalize_error，1D）。

1B 只接管非流式；流式仍走 app/core/llm/__init__.py 的兼容门面。
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import TYPE_CHECKING, Any

from app.core.llm.base import BaseLLMProvider
from app.core.llm.types import LLMRequest, LLMResponse, LLMStreamEvent, ToolCallData

if TYPE_CHECKING:
    from app.core.models import ModelProfile


class OpenAICompatibleProvider(BaseLLMProvider):
    provider_name = "openai_compat"

    def generate(self, request: LLMRequest, profile: "ModelProfile") -> LLMResponse:
        """非流式调用：调用上游并把 SDK 响应收敛成标准 LLMResponse。"""
        client = self._client_for(profile)
        payload = self._build_payload(request, profile, stream=False)
        try:
            response = client.chat.completions.create(**payload)
        except Exception as exc:  # noqa: BLE001 - 交给 _normalize_error 归类
            raise self._normalize_error(exc, profile, emitted_any=False) from exc
        return self._to_llm_response(response)

    def stream(
        self, request: LLMRequest, profile: "ModelProfile"
    ) -> Iterator[LLMStreamEvent]:
        raise NotImplementedError("流式 Provider 调用将在 1C 接入")

    # ---------- 内部步骤 ----------

    def _client_for(self, profile: "ModelProfile") -> Any:
        """复用兼容门面的客户端缓存。

        1B 先不重做连接池；1D 再按 Provider / 地址 / 凭据 / 超时拆分，
        届时测试替身也一起迁到新注入点。
        """
        from app.core import llm as llm_facade

        return llm_facade.client_for(profile)

    def _build_payload(
        self, request: LLMRequest, profile: "ModelProfile", *, stream: bool
    ) -> dict[str, Any]:
        """组装上游请求参数；1F 由厂商子类覆盖差异。"""
        payload: dict[str, Any] = {
            "model": profile.model,
            "messages": request.messages,
        }
        # 不支持工具的档案不传 tools，避免上游直接报 400
        supports_tools = getattr(profile.capabilities, "tool_calling", True)
        if request.tools and supports_tools:
            payload["tools"] = request.tools
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.max_tokens is not None:
            payload["max_tokens"] = request.max_tokens
        return payload

    def _to_llm_response(self, response: Any) -> LLMResponse:
        """SDK 响应 -> LLMResponse。

        reasoning_content 单独放进 LLMResponse 的对应字段：
        不并入 content，也不回写历史，保证正文与后续消息干净。
        """
        choice = response.choices[0]
        message = choice.message
        tool_calls = [
            ToolCallData(
                id=getattr(call, "id", "") or "",
                name=getattr(getattr(call, "function", None), "name", "") or "",
                # 保留上游原文，参数校验与自纠仍由 Agent 负责
                raw_arguments=(
                    getattr(getattr(call, "function", None), "arguments", "") or ""
                ),
            )
            for call in (getattr(message, "tool_calls", None) or [])
        ]
        return LLMResponse(
            content=getattr(message, "content", None) or "",
            tool_calls=tool_calls,
            reasoning_content=getattr(message, "reasoning_content", None),
            finish_reason=getattr(choice, "finish_reason", None) or "stop",
        )

    def _normalize_error(
        self, exc: BaseException, profile: "ModelProfile", *, emitted_any: bool = False
    ) -> BaseException:
        """把 SDK 异常转成 errors.py 里的标准异常（1D 接入）。"""
        return exc
