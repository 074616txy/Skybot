"""Provider 适配器骨架。

1A 只放结构；真正接入非流式（1B）和流式（1C）时在这里补实现。
"""

from app.core.llm.providers.openai_compat import OpenAICompatProvider

__all__ = ["OpenAICompatProvider"]
