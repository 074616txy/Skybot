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
from dataclasses import dataclass

from app.core import config

logger = logging.getLogger(__name__)

# 默认档的固定 ID：客户端不传 model_id 时就用它
DEFAULT_MODEL_ID = "default"


class UnknownModelError(ValueError):
    """请求里的 model_id 不在可选列表里。"""


@dataclass(frozen=True)
class ModelProfile:
    """一套"怎么调这个模型"的完整配置（含密钥，只在服务端流转）。"""

    id: str
    label: str
    model: str
    base_url: str
    api_key: str


def _default_profile() -> ModelProfile:
    """默认档：沿用项目原有的 LLM_API_KEY / LLM_BASE_URL / LLM_MODEL_ID。"""
    return ModelProfile(
        id=DEFAULT_MODEL_ID,
        label="默认模型",
        model=config.LLM_MODEL or "",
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
            )
        )
    return profiles


_registry: dict[str, ModelProfile] | None = None


def reset_registry() -> None:
    """清掉缓存，下次重新读配置。测试改环境变量后要用它。"""
    global _registry
    _registry = None


def registry() -> dict[str, ModelProfile]:
    """可选模型表：default 档 + LLM_MODELS 里的额外档（按配置顺序）。"""
    global _registry
    if _registry is None:
        profiles = {DEFAULT_MODEL_ID: _default_profile()}
        for profile in _parse_profiles(config.LLM_MODELS):
            if profile.id in profiles:
                logger.warning(f"[模型配置] 重复的模型 id，已跳过：{profile.id}")
                continue
            profiles[profile.id] = profile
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


def public_models() -> list[dict]:
    """对外暴露的列表：只有 id 和显示名，绝不带地址和密钥。"""
    return [{"id": p.id, "label": p.label} for p in registry().values()]
