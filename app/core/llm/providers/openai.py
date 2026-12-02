"""OpenAI（ChatGPT）特化（按设计稿 app/core/llm/providers/openai.py）。

1F 在这里处理：
  · 推理系列模型的参数名（max_tokens -> max_completion_tokens）与 temperature 限制；
  · 429 配额 / 限流细分；
  · capabilities.tool_calling 为 False 时省略 tools。
"""

from __future__ import annotations

from app.core.llm.providers.openai_compat import OpenAICompatibleProvider


class OpenAIProvider(OpenAICompatibleProvider):
    provider_name = "openai"
