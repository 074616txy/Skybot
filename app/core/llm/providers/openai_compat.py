"""OpenAI 兼容协议适配器（骨架）。

OpenAI、DeepSeek、自建/中转服务都走 chat.completions 这套协议，
所以先把公共壳子放在这里；厂商差异（参数、能力、错误映射）
由 1F 的钩子补。

1A 不改变任何现有调用路径，方法先留 NotImplementedError。
"""

from __future__ import annotations

from typing import Any, Iterator

from app.core.llm.base import LLMProvider
from app.core.llm.types import ChatResult, Provider


class OpenAICompatProvider(LLMProvider):
    provider = Provider.OPENAI_COMPAT

    def chat(self, messages: list[dict], tools: list[dict] | None = None) -> ChatResult:
        raise NotImplementedError("非流式 Provider 调用将在 1B 接入")

    def chat_stream(
        self, messages: list[dict], tools: list[dict] | None = None
    ) -> Iterator[Any]:
        raise NotImplementedError("流式 Provider 调用将在 1C 接入")
