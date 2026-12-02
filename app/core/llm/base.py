"""Provider 适配器基类。

目标（1B 起兑现）：Agent 只通过这里的方法调模型，
不再直接碰 openai SDK 的 request / chunk 结构。
1A 只留抽象接口，现有调用仍走包外的兼容门面。
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Iterator

from app.core.llm.types import ChatResult, Provider


class LLMProvider(ABC):
    """一个档位对应的上游适配器。"""

    provider: Provider = Provider.OPENAI_COMPAT

    def __init__(self, profile: Any):
        # profile 用 Any 避免 models -> llm -> models 的循环导入；
        # 实际上传进来的就是 ModelProfile。
        self.profile = profile

    def supports(self, capability: str) -> bool:
        """按档案能力表判断是否支持某个能力（如 supports_tools）。"""
        return bool(getattr(getattr(self.profile, "capabilities", None), capability, False))

    @abstractmethod
    def chat(self, messages: list[dict], tools: list[dict] | None = None) -> ChatResult:
        """非流式调用，返回标准结果。"""
        raise NotImplementedError

    @abstractmethod
    def chat_stream(
        self, messages: list[dict], tools: list[dict] | None = None
    ) -> Iterator[Any]:
        """流式调用，返回标准事件迭代器。"""
        raise NotImplementedError

    def close(self) -> None:
        """释放底层客户端 / 连接；默认没有需要释放的资源。"""
