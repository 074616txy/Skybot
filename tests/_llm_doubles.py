"""测试替身：把旧式 fake chat_with_tools 适配到 Provider 注入点。

1B 起 Agent 的非流式调用走 skybot_module.get_provider(...).generate(...)，
所以测试要 patch `skybot_module.get_provider` 才能拦住真实调用。
这里保留各套验收脚本原来的脚本化逻辑，只在边界上换成标准 LLMResponse。
"""

from __future__ import annotations

from typing import Any, Callable

from app.core.llm.types import LLMResponse, ToolCallData


class ChatDoubleProvider:
    """用旧的 fake chat_with_tools(messages, tools) 充当 Provider.generate。"""

    def __init__(self, fake_chat: Callable):
        self._fake_chat = fake_chat

    def generate(self, request: Any, profile: Any) -> LLMResponse:
        message = self._fake_chat(request.messages, request.tools or [], profile=profile)
        tool_calls = []
        for call in getattr(message, "tool_calls", None) or []:
            function = getattr(call, "function", None)
            tool_calls.append(
                ToolCallData(
                    id=getattr(call, "id", "") or "",
                    name=getattr(function, "name", "") or "",
                    raw_arguments=getattr(function, "arguments", "") or "",
                )
            )
        return LLMResponse(
            content=getattr(message, "content", None) or "",
            tool_calls=tool_calls,
        )


def install_provider(fake_chat: Callable) -> Callable:
    """返回可直接赋给 skybot_module.get_provider 的函数。"""
    provider = ChatDoubleProvider(fake_chat)
    return lambda profile: provider
