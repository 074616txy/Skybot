# app/core/models.py
# =====================================================
# 模型档案表：哪些模型可以选、每个怎么连。
#
# 为什么要单独一层？
#   "可选模型"不是写死在接口里的常量，而是配置：默认档沿用旧的 LLM_* 三个变量，
#   额外档用 LLM_MODELS（JSON 数组）声明。这样换模型/加模型不用改代码。
#
# 三条安全约定：
#   1. 密钥只留在服务端：ModelProfile 不出接口，对外只露 id / label；
#   2. 客户端只能传 id，不能传地址和密钥 —— 否则等于让调用方决定请求打到哪；
#   3. 非法 id 在"开始生成之前"就报错，不要等流开了再中断。
# =====================================================

import json
import logging
from dataclasses import dataclass, field

from app.core import config
from app.core.llm.registry import infer_provider, normalize_provider
from app.core.llm.types import ProviderKind
from app.core.secrets_vault import secrets_vault

logger = logging.getLogger(__name__)

# 默认档的固定 ID：客户端不传 model_id 时就用它
DEFAULT_MODEL_ID = "default"


class UnknownModelError(ValueError):
    """请求里的 model_id 不在可选列表里。"""


class ModelProviderMismatchError(ValueError):
    """所选模型所属厂商与 Bot 绑定的厂商不一致。"""


class ProviderNotConfiguredError(ValueError):
    """Bot 绑定了某个厂商，但服务端尚未配置该厂商的任何模型。"""


@dataclass(frozen=True)
class ModelCapabilities:
    """模型能力元数据（内部使用，P1 界面稿确认后再决定是否对外暴露）。

    tool_calling 供 1F 决定是否给请求带 tools；reasoning 预留给推理模型。
    """

    streaming: bool = True
    tool_calling: bool = True
    reasoning: bool = False


@dataclass(frozen=True)
class ModelProfile:
    """一套"怎么调这个模型"的完整配置（含密钥，只在服务端流转）。

    前五个字段是旧版就有的；新增字段全部带安全默认值，
    老配置、老测试用五个参数构造 ModelProfile 仍然可用。
    """

    id: str
    label: str
    model: str
    base_url: str
    api_key: str
    # 留空表示按 base_url 解析出的主机名自动推断；构造后一定是三选一
    provider: ProviderKind | None = None
    capabilities: ModelCapabilities = field(default_factory=ModelCapabilities)
    # 全局默认来自 config，可按档案覆盖；流式下 read 同时约束首包与分片空闲
    connect_timeout: float = config.LLM_CONNECT_TIMEOUT
    read_timeout: float = config.LLM_READ_TIMEOUT

    def __post_init__(self) -> None:
        """补齐派生字段：没写 provider 就按地址推断。

        frozen dataclass 不能直接赋值，只能用 object.__setattr__ 绕过只读限制。
        """
        provider = normalize_provider(self.provider) or infer_provider(self.base_url)
        object.__setattr__(self, "provider", provider)
        if self.capabilities is None:  # 调用方显式传 None 时也给回默认能力
            object.__setattr__(self, "capabilities", ModelCapabilities())


def _default_profile() -> ModelProfile:
    """默认档：沿用项目原有的 LLM_API_KEY / LLM_BASE_URL / LLM_MODEL_ID。"""
    model_name = (config.LLM_MODEL or "").strip()
    label = f"默认模型（{model_name}）" if model_name else "默认模型"
    return ModelProfile(
        id=DEFAULT_MODEL_ID,
        label=label,
        model=model_name,
        base_url=config.LLM_BASE_URL or "",
        api_key=config.LLM_API_KEY or "",
    )


def _parse_profiles(raw: str | None) -> list[ModelProfile]:
    """解析 LLM_MODELS。任何一条坏配置都只跳过并记 warning，不让服务起不来。"""
    if not raw:
        return []

    try:
        data = json.loads(raw)
    except json.JSONDecodeError as e:
        logger.warning(f"[模型配置] LLM_MODELS 不是合法 JSON，已忽略：{e}")
        return []

    if not isinstance(data, list):
        logger.warning("[模型配置] LLM_MODELS 必须是 JSON 数组，已忽略")
        return []

    profiles: list[ModelProfile] = []
    for item in data:
        if not isinstance(item, dict):
            logger.warning(f"[模型配置] 跳过非法条目（不是对象）：{item!r}")
            continue

        model_id = str(item.get("id") or "").strip()
        model = str(item.get("model") or "").strip()
        # base_url / api_key 允许省略：省略就继承默认档，方便"同一个服务换模型名"
        base_url = str(item.get("base_url") or config.LLM_BASE_URL or "").strip()
        api_key = str(item.get("api_key") or config.LLM_API_KEY or "").strip()

        # provider 也允许省略：省略就按（可能继承来的）base_url 自动推断。
        # 写了但拼错时不丢弃整条配置，只降级为自动推断，并留一条 warning。
        raw_provider = item.get("provider")
        provider = normalize_provider(raw_provider)
        if raw_provider not in (None, "") and provider is None:
            logger.warning(
                f"[模型配置] 未知的 provider：{raw_provider!r}，"
                f"已改为按服务地址自动推断：{model_id!r}"
            )

        if not model_id or model_id == DEFAULT_MODEL_ID:
            logger.warning(f"[模型配置] 跳过无效或与默认档冲突的 id：{model_id!r}")
            continue
        if not model:
            logger.warning(f"[模型配置] 跳过缺少 model 字段的配置：{model_id!r}")
            continue
        if not base_url:
            logger.warning(f"[模型配置] 跳过缺少服务地址的配置：{model_id!r}")
            continue

        profiles.append(
            ModelProfile(
                id=model_id,
                label=str(item.get("label") or model_id),
                model=model,
                base_url=base_url,
                api_key=api_key,
                provider=provider,
            )
        )
    return profiles


def _openai_env_profile() -> ModelProfile | None:
    """当 .env 配齐 OPENAI_API_KEY 与 OPENAI_MODEL_ID 时自动注册一套 OpenAI 模型档。"""
    api_key = (getattr(config, "OPENAI_API_KEY", None) or "").strip()
    model_id = (getattr(config, "OPENAI_MODEL_ID", None) or "").strip()
    if not api_key or not model_id or model_id == DEFAULT_MODEL_ID:
        return None
    base_url = (getattr(config, "OPENAI_BASE_URL", None) or "https://api.openai.com/v1").strip()
    return ModelProfile(
        id=model_id,
        label=f"OpenAI（{model_id}）",
        model=model_id,
        base_url=base_url or "https://api.openai.com/v1",
        api_key=api_key,
        provider="openai",
    )


def _vault_profiles(existing_ids: set[str]) -> list[ModelProfile]:
    """从仓库外 Vault 读取启用且填写了默认模型的条目，自动注册进服务端模型表。"""
    profiles: list[ModelProfile] = []
    seen = set(existing_ids)
    try:
        entries = secrets_vault.list_runtime_entries()
    except Exception as exc:  # noqa: BLE001
        logger.warning(f"[模型配置] 读取仓库外保险库失败：{type(exc).__name__}")
        return profiles

    for entry in entries:
        default_model = str(entry.get("default_model") or "").strip()
        base_url = str(entry.get("base_url") or "").strip()
        api_key = str(entry.get("api_key") or "").strip()
        if not default_model or not base_url or not api_key:
            continue

        provider = normalize_provider(entry.get("provider"))
        raw_id = default_model if default_model not in seen and default_model != DEFAULT_MODEL_ID else ""
        if not raw_id:
            suffix = str(entry.get("key_id") or "")[-4:] or "vault"
            raw_id = f"{default_model}-{suffix}"
        if raw_id in seen or raw_id == DEFAULT_MODEL_ID:
            raw_id = f"{raw_id}-{entry.get('key_id', 'v')}"
        seen.add(raw_id)

        raw_label = str(entry.get("label") or "").strip()
        prov_label = (provider or "openai_compat").upper()
        display_label = f"{raw_label}（{default_model}）" if raw_label else f"{prov_label}（{default_model}）"

        profiles.append(
            ModelProfile(
                id=raw_id,
                label=display_label,
                model=default_model,
                base_url=base_url,
                api_key=api_key,
                provider=provider,
            )
        )
    return profiles


def env_provider_summary() -> list[dict]:
    """统计来自 .env（default / LLM_MODELS / OPENAI_*，不含 Vault）的已配置厂商摘要，绝不暴露密钥与地址。"""
    env_profiles = [_default_profile(), *_parse_profiles(config.LLM_MODELS)]
    openai_profile = _openai_env_profile()
    if openai_profile is not None:
        env_profiles.append(openai_profile)

    by_provider: dict[str, dict] = {}
    seen_ids: set[str] = set()
    for p in env_profiles:
        if p.id in seen_ids:
            continue
        seen_ids.add(p.id)
        if not (p.api_key or "").strip() or not (p.base_url or "").strip():
            continue
        prov = str(p.provider or "openai_compat")
        bucket = by_provider.setdefault(
            prov,
            {"provider": prov, "model_count": 0, "model_labels": []},
        )
        bucket["model_count"] += 1
        bucket["model_labels"].append(p.label)
    return list(by_provider.values())


_registry: dict[str, ModelProfile] | None = None


def reset_registry() -> None:
    """清掉缓存，下次重新读配置。测试改环境变量或 Vault 变更后要用它。"""
    global _registry
    _registry = None


def registry() -> dict[str, ModelProfile]:
    """可选模型表：default 档 + LLM_MODELS + 可选 OPENAI_* + 仓库外 Vault 已启用档。"""
    global _registry
    if _registry is None:
        profiles = {DEFAULT_MODEL_ID: _default_profile()}
        for profile in _parse_profiles(config.LLM_MODELS):
            if profile.id in profiles:
                logger.warning(f"[模型配置] 重复的模型 id，已跳过：{profile.id}")
                continue
            profiles[profile.id] = profile
        openai_profile = _openai_env_profile()
        if openai_profile is not None and openai_profile.id not in profiles:
            profiles[openai_profile.id] = openai_profile
        for vault_profile in _vault_profiles(set(profiles.keys())):
            if vault_profile.id not in profiles:
                profiles[vault_profile.id] = vault_profile
        _registry = profiles
    return _registry


def resolve(model_id: str | None) -> ModelProfile:
    """把客户端传的 model_id 换成配置；None / 空串用默认档。"""
    if model_id is None or not str(model_id).strip():
        return registry()[DEFAULT_MODEL_ID]
    key = str(model_id).strip()
    profile = registry().get(key)
    if profile is None:
        raise UnknownModelError(f"未知的模型 ID：{key}")
    return profile


def resolve_for_bot(
    model_id: str | None,
    *,
    bot_provider: str | None = None,
    bot_default_model: str | None = None,
) -> ModelProfile:
    """按 Bot 的厂商绑定与默认模型解析实际 ModelProfile。

    - 未绑定厂商（None / "any"）：优先请求 model_id，其次 bot_default_model，最后服务端默认档；
    - 已锁定厂商（如 "gemini" / "openai" / "deepseek"）：
        · 显式传了其他厂商的 model_id 时拒绝（ModelProviderMismatchError）；
        · 未传 model_id 时优先用 bot_default_model（须匹配该厂商），否则取该厂商首个已配置模型；
        · 服务端无该厂商模型时报错（ProviderNotConfiguredError）。
    """
    locked_provider = bot_provider if bot_provider and bot_provider != "any" else None
    all_profiles = registry()

    if model_id is not None and str(model_id).strip():
        profile = resolve(model_id)
        if locked_provider and profile.provider != locked_provider:
            raise ModelProviderMismatchError(
                f"模型 {profile.label}（{profile.provider}）与当前 Bot 绑定的厂商 {locked_provider} 不匹配。"
            )
        return profile

    if locked_provider:
        if bot_default_model and bot_default_model in all_profiles:
            candidate = all_profiles[bot_default_model]
            if candidate.provider == locked_provider:
                return candidate
        for candidate in all_profiles.values():
            if candidate.provider == locked_provider:
                return candidate
        raise ProviderNotConfiguredError(
            f"当前 Bot 绑定了 {locked_provider} 厂商，但服务端尚未在 .env 配置该厂商模型。"
        )

    if bot_default_model and bot_default_model in all_profiles:
        return all_profiles[bot_default_model]
    return resolve(None)


def public_models(provider: str | None = None) -> list[dict]:
    """对外暴露的模型列表：只含 id、label、provider，绝不带地址和密钥。"""
    locked_provider = provider if provider and provider != "any" else None
    items = []
    for p in registry().values():
        if locked_provider and p.provider != locked_provider:
            continue
        items.append({"id": p.id, "label": p.label, "provider": p.provider})
    return items
