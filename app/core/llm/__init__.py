"""LLM 调用的兼容门面（原 app/core/llm.py）。

1A 的原则是"迁包不迁行为"：
  · 原来 llm.py 的公开入口 client_for / chat / chat_with_tools /
    chat_with_tools_stream / chat_with_llm / SYSTEM_PROMPT 原样保留；
  · 函数签名、返回值、客户端缓存键都不变，调用方和测试替身不用改；
  · Provider 抽象放在子模块（types / errors / retry / base / registry /
    providers），由 1B、1C 逐步接管真正的调用路径。

注意：这里刻意不在模块顶层 import ModelProfile ——
models.py 要 import llm.types / llm.registry 来扩展档案字段，
顶层反向 import 会形成循环；所以只在函数内部按需取默认档。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from openai import OpenAI

if TYPE_CHECKING:  # 只给类型检查看，运行时不产生循环导入
    from app.core.models import ModelProfile

# OpenAI 客户端缓存：key=(base_url, api_key)
# 同一个服务的多个模型共用一条连接池；测试会替换 client_for 并清空这里。
_clients: dict[tuple[str, str], OpenAI] = {}

SYSTEM_PROMPT = "你是 Skybot，一个友好、清晰、可靠的 AI 助手。"


def client_for(profile: "ModelProfile") -> OpenAI:
    """按档案取客户端（带缓存）。密钥只在这里出现，不往日志和响应里写。"""
    key = (profile.base_url, profile.api_key)
    client = _clients.get(key)
    if client is None:
        client = OpenAI(api_key=profile.api_key, base_url=profile.base_url)
        _clients[key] = client
    return client


def _profile_or_default(profile: "ModelProfile | None") -> "ModelProfile":
    # profile=None 表示"用默认档"：老调用方（脚本、测试）不需要改
    from app.core.models import resolve as resolve_model

    return profile if profile is not None else resolve_model(None)


# 用完整的 messages 列表调用 LLM（支持携带对话历史）
def chat(messages: list, profile: "ModelProfile | None" = None) -> str:
    resolved = _profile_or_default(profile)
    response = client_for(resolved).chat.completions.create(
        model=resolved.model,
        messages=messages,
    )
    return response.choices[0].message.content


# 传入 tools= 调 LLM，返回原始响应
# （返回值要能同时读到 message.content 和 message.tool_calls，所以不取字符串，而取完整对象）
def chat_with_tools(
    messages: list, tools: list, profile: "ModelProfile | None" = None
) -> Any:
    resolved = _profile_or_default(profile)
    response = client_for(resolved).chat.completions.create(
        model=resolved.model,
        messages=messages,
        tools=tools,
    )
    return response.choices[0].message


# 流式版本：同样的参数，但 stream=True，返回一个"增量块"迭代器。
# 具体怎么拼由 agent 层负责（见 skybot.stream_chat），这里只负责"把流交出去"。
def chat_with_tools_stream(
    messages: list, tools: list, profile: "ModelProfile | None" = None
) -> Any:
    resolved = _profile_or_default(profile)
    return client_for(resolved).chat.completions.create(
        model=resolved.model,
        messages=messages,
        tools=tools,
        stream=True,
    )


# 最简单用法：只发一个问题时用这个
def chat_with_llm(question: str, profile: "ModelProfile | None" = None) -> str:
    return chat(
        [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": question},
        ],
        profile=profile,
    )
