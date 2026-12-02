"""DeepSeek 特化（按设计稿 app/core/llm/providers/deepseek.py）。

1F 在这里处理：
  · deepseek-reasoner 不支持的采样参数；
  · reasoning_content 提取并转成 ReasoningDeltaEvent；
  · 高峰期过载报错识别。
"""

from __future__ import annotations

from app.core.llm.providers.openai_compat import OpenAICompatibleProvider


class DeepSeekProvider(OpenAICompatibleProvider):
    provider_name = "deepseek"
