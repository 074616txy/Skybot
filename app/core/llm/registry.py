"""Provider 注册表与自动识别。

两件事：
  1. 配置层：按 base_url 的 hostname 识别厂商，并给出该厂商的默认能力 / 超时；
  2. 运行层：登记各厂商的适配器工厂（1B 起由 providers/ 注册）。

为什么按 hostname 而不是整段字符串匹配？
  base_url 里可能有路径、端口、查询串，直接字符串包含会误判；
  urlparse 后再比主机名（含子域名）才稳。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable
from urllib.parse import urlparse

from app.core.llm.types import ModelCapabilities, Provider, TimeoutConfig


@dataclass(frozen=True)
class ProviderDefaults:
    """某个厂商的默认能力与超时。"""

    capabilities: ModelCapabilities
    timeouts: TimeoutConfig


# 默认值按"保守可用"来定：三家都支持工具和流式；
# 只有 DeepSeek 有 reasoning_content，读取空闲也给得更宽。
_PROVIDER_DEFAULTS: dict[Provider, ProviderDefaults] = {
    Provider.OPENAI: ProviderDefaults(
        capabilities=ModelCapabilities(
            supports_tools=True, supports_streaming=True, supports_reasoning=False
        ),
        timeouts=TimeoutConfig(connect_timeout=10.0, read_timeout=60.0),
    ),
    Provider.DEEPSEEK: ProviderDefaults(
        capabilities=ModelCapabilities(
            supports_tools=True, supports_streaming=True, supports_reasoning=True
        ),
        timeouts=TimeoutConfig(connect_timeout=10.0, read_timeout=120.0),
    ),
    Provider.OPENAI_COMPAT: ProviderDefaults(
        capabilities=ModelCapabilities(
            supports_tools=True, supports_streaming=True, supports_reasoning=False
        ),
        timeouts=TimeoutConfig(connect_timeout=10.0, read_timeout=60.0),
    ),
}


def default_capabilities(provider: Provider) -> ModelCapabilities:
    return _PROVIDER_DEFAULTS[provider].capabilities


def default_timeouts(provider: Provider) -> TimeoutConfig:
    return _PROVIDER_DEFAULTS[provider].timeouts


# 主机名后缀 -> 厂商；顺序即优先级
_HOST_SUFFIXES: tuple[tuple[str, Provider], ...] = (
    ("openai.com", Provider.OPENAI),
    ("deepseek.com", Provider.DEEPSEEK),
)

# 配置里可写的别名（大小写、下划线/连字符都归一化）
_PROVIDER_ALIASES: dict[str, Provider] = {
    "openai": Provider.OPENAI,
    "deepseek": Provider.DEEPSEEK,
    "openai_compat": Provider.OPENAI_COMPAT,
    "openai_compatible": Provider.OPENAI_COMPAT,
    "compatible": Provider.OPENAI_COMPAT,
    "relay": Provider.OPENAI_COMPAT,
}


def detect_provider(base_url: str | None) -> Provider:
    """按解析出的主机名识别厂商；认不出来都归兼容中转。"""
    host = (urlparse(str(base_url or "").strip()).hostname or "").lower().rstrip(".")
    for suffix, provider in _HOST_SUFFIXES:
        if host == suffix or host.endswith("." + suffix):
            return provider
    return Provider.OPENAI_COMPAT


def parse_provider(value: Any) -> Provider | None:
    """把配置里的 provider 字符串转成枚举；非法值返回 None 交给调用方降级。"""
    if value is None:
        return None
    key = str(value).strip().lower().replace("-", "_")
    if not key:
        return None
    return _PROVIDER_ALIASES.get(key)


# ---------- 适配器工厂（1B 起使用） ----------

ProviderFactory = Callable[[Any], Any]

_FACTORIES: dict[Provider, ProviderFactory] = {}


def register_provider(provider: Provider, factory: ProviderFactory) -> None:
    """登记某个厂商的适配器工厂。"""
    _FACTORIES[provider] = factory


def provider_factory(provider: Provider) -> ProviderFactory | None:
    return _FACTORIES.get(provider)


def create_provider(profile: Any) -> Any:
    """按档案的 provider 造适配器。"""
    provider = getattr(profile, "provider", Provider.OPENAI_COMPAT)
    factory = _FACTORIES.get(provider)
    if factory is None:
        raise LookupError(f"没有注册 {provider} 的 Provider 适配器")
    return factory(profile)


def clear_provider_registry() -> None:
    """清空工厂登记；测试用。"""
    _FACTORIES.clear()
