"""Provider 抽象基类（按设计稿 app/core/llm/base.py）。

Agent 只通过 BaseLLMProvider 调模型：
  · generate() 非流式，返回 LLMResponse；
  · stream()   流式，返回 LLMStreamEvent 迭代器。

1A 只立接口；实现由 providers/ 在 1B、1C、1F 分层补齐。
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Iterator
from typing import TYPE_CHECKING

from app.core.llm.types import LLMRequest, LLMResponse, LLMStreamEvent

if TYPE_CHECKING:  # 避免 models -> llm -> models 的循环导入
    from app.core.models import ModelProfile


class BaseLLMProvider(ABC):
    """一个模型档案对应的上游适配器。"""

    provider_name: str = ""

    def __init__(self, profile: "ModelProfile | None" = None):
        self.profile = profile

    @abstractmethod
    def generate(self, request: LLMRequest, profile: "ModelProfile") -> LLMResponse:
        """非流式调用：内置超时、重试与异常归一化（1B 起实现）。"""
        raise NotImplementedError

    @abstractmethod
    def stream(
        self, request: LLMRequest, profile: "ModelProfile"
    ) -> Iterator[LLMStreamEvent]:
        """流式调用：首包产出前允许重试；产出首个事件后中断抛
        LLMStreamInterruptedError。调用方 close() 时 finally 必须关闭上游流。
        """
        raise NotImplementedError
