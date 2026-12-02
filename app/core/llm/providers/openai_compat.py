"""OpenAI 协议族的共享基类（按设计稿 app/core/llm/providers/openai_compat.py）。

OpenAI、DeepSeek 都走 Chat Completions 协议，公共部分放在这里：
  · 请求参数组装（_build_payload，1F 由厂商子类覆盖）；
  · 流式 tool_calls 按 index 分片组装（1C）；
  · 异常归一化（_normalize_error，1D）。

1A 只保留结构与钩子，不改变现有调用路径。
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import TYPE_CHECKING, Any

from app.core.llm.base import BaseLLMProvider
from app.core.llm.types import LLMRequest, LLMResponse, LLMStreamEvent

if TYPE_CHECKING:
    from app.core.models import ModelProfile


class OpenAICompatibleProvider(BaseLLMProvider):
    provider_name = "openai_compat"

    def generate(self, request: LLMRequest, profile: "ModelProfile") -> LLMResponse:
        raise NotImplementedError("非流式 Provider 调用将在 1B 接入")

    def stream(
        self, request: LLMRequest, profile: "ModelProfile"
    ) -> Iterator[LLMStreamEvent]:
        raise NotImplementedError("流式 Provider 调用将在 1C 接入")

    # ---------- 厂商钩子（1F 覆盖） ----------

    def _build_payload(
        self, request: LLMRequest, profile: "ModelProfile", *, stream: bool
    ) -> dict[str, Any]:
        """组装上游请求参数；不支持的参数 / 工具在这里剔除。"""
        raise NotImplementedError("厂商参数适配将在 1F 接入")

    def _normalize_error(
        self, exc: BaseException, profile: "ModelProfile", *, emitted_any: bool = False
    ) -> Exception:
        """把 SDK 异常转成 errors.py 里的标准异常。"""
        raise NotImplementedError("错误映射将在 1D 接入")
