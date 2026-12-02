"""Provider 适配器集合。

openai_compat 是共享基类；openai / deepseek 只是覆盖厂商钩子的薄子类。
"""

from app.core.llm.providers.deepseek import DeepSeekProvider
from app.core.llm.providers.openai import OpenAIProvider
from app.core.llm.providers.openai_compat import OpenAICompatibleProvider

__all__ = ["OpenAICompatibleProvider", "OpenAIProvider", "DeepSeekProvider"]
