"""Provider 工厂与实例缓存（按设计稿 app/core/llm/registry.py）。

两件事：
  · 自动识别厂商：配置里没写 provider 时，按 base_url 解析出的主机名推断；
  · 按 (provider, base_url, api_key, timeouts) 复用 Provider 实例，
    同一个服务的多个模型共用一条客户端 / 连接池。

1A 只建立工厂与缓存；真正的调用在 Provider 里由 1B、1C 接入。
"""

from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

import httpx
from openai import OpenAI

from app.core.llm.base import BaseLLMProvider
from app.core.llm.providers import DeepSeekProvider, OpenAICompatibleProvider, OpenAIProvider
from app.core.llm.types import ProviderKind

# provider 字符串 -> 适配器类。认不出来一律退回共享基类。
_PROVIDER_CLASSES: dict[str, type[BaseLLMProvider]] = {
    "openai": OpenAIProvider,
    "deepseek": DeepSeekProvider,
    "gemini": OpenAICompatibleProvider,
    "anthropic": OpenAICompatibleProvider,
    "openai_compat": OpenAICompatibleProvider,
}

PROVIDER_KINDS: tuple[ProviderKind, ...] = (
    "openai",
    "deepseek",
    "gemini",
    "anthropic",
    "openai_compat",
)

# 主机名后缀 -> 厂商；顺序即优先级
_HOST_SUFFIXES: tuple[tuple[str, ProviderKind], ...] = (
    ("openai.com", "openai"),
    ("deepseek.com", "deepseek"),
    ("googleapis.com", "gemini"),
    ("anthropic.com", "anthropic"),
)


def infer_provider(base_url: str | None) -> ProviderKind:
    """按解析出的主机名识别厂商；认不出来都归兼容中转。

    设计稿写的是 base_url 包含厂商域名，这里按 tasks.md 的验收口径
    细化成 hostname 后缀匹配，避免路径 / 查询串里出现域名时误判。
    """
    host = (urlparse(str(base_url or "").strip()).hostname or "").lower().rstrip(".")
    for suffix, provider in _HOST_SUFFIXES:
        if host == suffix or host.endswith("." + suffix):
            return provider
    return "openai_compat"


def normalize_provider(value: Any) -> ProviderKind | None:
    """把配置里的 provider 字符串归一化；非法值返回 None 交给调用方降级。"""
    if value is None:
        return None
    key = str(value).strip().lower().replace("-", "_")
    if key in PROVIDER_KINDS:
        return key  # type: ignore[return-value]
    return None


# ---------- Provider 实例缓存 ----------

_instances: dict[tuple, BaseLLMProvider] = {}
_clients: dict[tuple, OpenAI] = {}


def provider_cache_key(profile: Any) -> tuple:
    """连接池 / 客户端复用键：同 Provider、地址、凭据、超时才算同一条连接。"""
    return (
        profile.provider,
        profile.base_url,
        profile.api_key,
        profile.connect_timeout,
        profile.read_timeout,
    )


def create_client(profile: Any) -> OpenAI:
    """按档案建 OpenAI 客户端（带缓存）。

    1D：分段超时。connect 管建连，read 在流式下同时是首包超时与分片空闲超时，
    不会因为整轮回答耗时长而被误杀。
    1E：关闭 SDK 隐式重试（max_retries=0），重试完全由 retry.py 决定。
    测试通过替换本函数注入假客户端。
    """
    key = provider_cache_key(profile)
    client = _clients.get(key)
    if client is None:
        client = OpenAI(
            api_key=profile.api_key,
            base_url=profile.base_url,
            max_retries=0,
            timeout=httpx.Timeout(
                connect=profile.connect_timeout,
                read=profile.read_timeout,
                write=10.0,
                pool=10.0,
            ),
        )
        _clients[key] = client
    return client


def get_provider(profile: Any) -> BaseLLMProvider:
    """按档案取 Provider 实例（带缓存）。"""
    key = provider_cache_key(profile)
    provider = _instances.get(key)
    if provider is None:
        provider_cls = _PROVIDER_CLASSES.get(profile.provider, OpenAICompatibleProvider)
        provider = provider_cls(profile)
        _instances[key] = provider
    return provider


def reset_providers() -> None:
    """清空实例缓存与客户端缓存；测试改配置后要用它。"""
    _instances.clear()
    _clients.clear()
