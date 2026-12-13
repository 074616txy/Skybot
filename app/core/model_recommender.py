"""三层叠加模型推荐引擎 + 轻量反馈闭环（P0-2）。

架构设计（零额外 token、毫秒级纯规则+运行态计算）：
  1. 标签层：随版本内置静态能力表（强制带 source 与 updated_at），支持读取仓库外
     ~/.skybot/model_capabilities_override.json 热覆盖，损坏或缺失自动回落内置表；
  2. 通道层：直接采集本机订阅 CLI（detect_local_agents）与 API Key（models.registry + Vault）
     双真源，叠加 ~/.skybot/usage_ledger.jsonl 的「最近一次真实调用成功/失败」唯一真源健康度；
  3. 推荐层：角色硬过滤 → 能力/成本/延迟/稳定性/历史偏好加权打分 → 由命中字段程序化拼接推荐理由；
     无满足条件的可用通道或把握不足时，进入 fallback_mode=True 只列可用模型、不硬推；
  4. 反馈闭环：记录用户选择/切换/失败反馈到 ~/.skybot/model_feedback.jsonl，提供轻量离线偏置。
"""

from __future__ import annotations

import json
import logging
import os
import threading
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Literal

from app.agents import local_cli as local_cli_module
from app.core import models as models_module
from app.core import usage_ledger as usage_ledger_module
from app.core.secrets_vault import (
    DEFAULT_SKYBOT_HOME,
    assert_outside_repo,
    quota_settings as default_quota_settings,
    secrets_vault as default_secrets_vault,
)

logger = logging.getLogger(__name__)

DEFAULT_CAPABILITY_OVERRIDE_PATH = DEFAULT_SKYBOT_HOME / "model_capabilities_override.json"
DEFAULT_FEEDBACK_PATH = DEFAULT_SKYBOT_HOME / "model_feedback.jsonl"

DEFAULT_UNHEALTHY_COOLDOWN_SECONDS = 15 * 60
_FATAL_ERROR_CODES: frozenset[str] = frozenset(
    {
        "llm_quota_exceeded",
        "llm_auth_failed",
        "cli_not_installed",
        "cli_chat_unsupported",
        "llm_invalid_request",
        "acp_init_failed",
    }
)

RecommendationRole = Literal["general", "orchestrator", "coding", "writing", "design", "analysis"]

_ROLE_ALIASES: dict[str, RecommendationRole] = {
    "general": "general",
    "chat": "general",
    "assistant": "general",
    "个人助手": "general",
    "综合": "general",
    "日常对话": "general",
    "orchestrator": "orchestrator",
    "leader": "orchestrator",
    "planner": "orchestrator",
    "pm": "orchestrator",
    "项目管理": "orchestrator",
    "项目经理": "orchestrator",
    "主脑": "orchestrator",
    "总控": "orchestrator",
    "规划": "orchestrator",
    "派活": "orchestrator",
    "主脑派活": "orchestrator",
    "coding": "coding",
    "code": "coding",
    "dev": "coding",
    "developer": "coding",
    "write_code": "coding",
    "写代码": "coding",
    "开发": "coding",
    "前端": "design",
    "frontend": "design",
    "ui前端": "design",
    "后端": "coding",
    "backend": "coding",
    "服务端": "coding",
    "工程": "coding",
    "测试": "analysis",
    "qa": "analysis",
    "测试验收": "analysis",
    "writing": "writing",
    "docs": "writing",
    "doc": "writing",
    "writer": "writing",
    "方案文档": "writing",
    "文档": "writing",
    "写作": "writing",
    "文案": "writing",
    "研究": "writing",
    "design": "design",
    "ui": "design",
    "ux": "design",
    "做设计": "design",
    "设计": "design",
    "视觉": "design",
    "analysis": "analysis",
    "data": "analysis",
    "analyst": "analysis",
    "分析": "analysis",
    "分析数据": "analysis",
    "推理": "analysis",
    "数据分析": "analysis",
}

_ROLE_WEIGHTS: dict[RecommendationRole, dict[str, int]] = {
    "orchestrator": {
        "orchestration": 18,
        "tool_calling": 14,
        "reasoning": 10,
        "coding": 6,
        "long_context": 6,
    },
    "coding": {
        "coding": 20,
        "tool_calling": 12,
        "reasoning": 10,
        "long_context": 6,
        "orchestration": 6,
    },
    "writing": {
        "writing": 20,
        "long_context": 12,
        "reasoning": 10,
        "analysis": 8,
        "general": 6,
    },
    "design": {
        "design": 20,
        "coding": 10,
        "writing": 8,
        "reasoning": 8,
        "general": 6,
    },
    "analysis": {
        "analysis": 18,
        "reasoning": 18,
        "tool_calling": 8,
        "long_context": 8,
        "coding": 4,
    },
    "general": {
        "general": 14,
        "tool_calling": 12,
        "fast_chat": 10,
        "coding": 8,
        "writing": 8,
        "reasoning": 6,
    },
}

_STRENGTH_REASON_PHRASES: dict[str, str] = {
    "orchestration": "派活与工具调用强",
    "tool_calling": "工具调用准确稳健",
    "coding": "代码生成与调试强",
    "reasoning": "复杂推理表现强",
    "writing": "方案与长文写作佳",
    "design": "界面与设计表达强",
    "analysis": "数据分析与归纳强",
    "long_context": "支持超长上下文",
    "fast_chat": "日常对话响应快",
    "general": "通用综合表现均衡",
}

_REASON_PRIORITY_ORDER: dict[RecommendationRole, tuple[str, ...]] = {
    "orchestrator": ("orchestration", "tool_calling", "reasoning", "long_context", "coding"),
    "coding": ("coding", "tool_calling", "reasoning", "long_context", "orchestration"),
    "writing": ("writing", "long_context", "reasoning", "analysis", "general"),
    "design": ("design", "coding", "writing", "reasoning", "general"),
    "analysis": ("analysis", "reasoning", "tool_calling", "long_context", "coding"),
    "general": ("general", "fast_chat", "tool_calling", "coding", "writing"),
}


@dataclass(frozen=True)
class ModelCapabilityTag:
    """内置静态能力标签结构（每条强制带 source 与 updated_at）。"""

    model_id: str
    provider: str
    channel: Literal["local_cli", "api", "both"]
    context_window: int
    modalities: tuple[str, ...]
    strengths: tuple[str, ...]
    weaknesses: tuple[str, ...]
    tool_calling: bool
    json_mode: bool
    cost_tier: Literal["free_subscription", "low", "medium", "high"]
    latency_tier: Literal["fast", "medium", "slow"]
    stability: float
    source: str
    updated_at: str
    display_name: str = ""

    def to_public_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["modalities"] = list(self.modalities)
        d["strengths"] = list(self.strengths)
        d["weaknesses"] = list(self.weaknesses)
        return d


def _tag(
    model_id: str,
    *,
    provider: str,
    channel: Literal["local_cli", "api", "both"],
    context_window: int,
    modalities: tuple[str, ...],
    strengths: tuple[str, ...],
    weaknesses: tuple[str, ...] = (),
    tool_calling: bool = True,
    json_mode: bool = True,
    cost_tier: Literal["free_subscription", "low", "medium", "high"] = "free_subscription",
    latency_tier: Literal["fast", "medium", "slow"] = "fast",
    stability: float = 0.92,
    display_name: str = "",
) -> ModelCapabilityTag:
    return ModelCapabilityTag(
        model_id=model_id,
        provider=provider,
        channel=channel,
        context_window=context_window,
        modalities=modalities,
        strengths=strengths,
        weaknesses=weaknesses,
        tool_calling=tool_calling,
        json_mode=json_mode,
        cost_tier=cost_tier,
        latency_tier=latency_tier,
        stability=stability,
        source="builtin:2026.12",
        updated_at="2026-12-08",
        display_name=display_name or model_id,
    )


MODEL_CAPABILITY_TABLE: tuple[ModelCapabilityTag, ...] = (
    # Antigravity (agy)
    _tag(
        "gemini-4-neon",
        provider="agy",
        channel="local_cli",
        context_window=1_000_000,
        modalities=("text", "vision", "code"),
        strengths=("orchestration", "tool_calling", "coding", "reasoning", "long_context", "design"),
        stability=0.95,
        display_name="Gemini 4 Neon",
    ),
    _tag(
        "gemini-4-carbon",
        provider="agy",
        channel="local_cli",
        context_window=1_000_000,
        modalities=("text", "vision", "code"),
        strengths=("orchestration", "tool_calling", "coding", "writing", "analysis", "long_context"),
        stability=0.93,
        display_name="Gemini 4 Carbon",
    ),
    _tag(
        "gemini-4-hydrogen",
        provider="agy",
        channel="local_cli",
        context_window=500_000,
        modalities=("text", "vision", "code"),
        strengths=("fast_chat", "general", "writing", "coding", "tool_calling"),
        stability=0.92,
        display_name="Gemini 4 Hydrogen",
    ),
    _tag(
        "gemini-pro-orchestrator-neon",
        provider="agy",
        channel="local_cli",
        context_window=1_000_000,
        modalities=("text", "vision", "code"),
        strengths=("orchestration", "tool_calling", "reasoning", "long_context", "analysis"),
        latency_tier="medium",
        stability=0.94,
        display_name="Orchestrator (Neon)",
    ),
    _tag(
        "gemini-pro-orchestrator",
        provider="agy",
        channel="local_cli",
        context_window=1_000_000,
        modalities=("text", "vision", "code"),
        strengths=("orchestration", "tool_calling", "reasoning", "long_context"),
        latency_tier="medium",
        stability=0.92,
        display_name="Orchestrator (Carbon)",
    ),
    _tag(
        "gemini-pro-orchestrator-argon",
        provider="agy",
        channel="local_cli",
        context_window=500_000,
        modalities=("text", "code"),
        strengths=("orchestration", "tool_calling", "fast_chat", "long_context"),
        stability=0.90,
        display_name="Orchestrator (Argon)",
    ),
    _tag(
        "claude-opus-5-5",
        provider="agy",
        channel="local_cli",
        context_window=200_000,
        modalities=("text", "vision", "code"),
        strengths=("coding", "reasoning", "writing", "design", "analysis", "orchestration", "tool_calling"),
        latency_tier="medium",
        stability=0.94,
        display_name="Claude Opus 5.5",
    ),
    _tag(
        "claude-sonnet-5-5",
        provider="agy",
        channel="local_cli",
        context_window=200_000,
        modalities=("text", "vision", "code"),
        strengths=("coding", "design", "writing", "tool_calling", "orchestration", "fast_chat"),
        stability=0.95,
        display_name="Claude Sonnet 5.5",
    ),
    # Claude Code CLI
    _tag(
        "claude-sonnet-4-6",
        provider="claude",
        channel="local_cli",
        context_window=200_000,
        modalities=("text", "vision", "code"),
        strengths=("coding", "design", "writing", "tool_calling", "orchestration", "fast_chat"),
        stability=0.95,
        display_name="Claude Sonnet 4.6",
    ),
    _tag(
        "claude-opus-4-6",
        provider="claude",
        channel="local_cli",
        context_window=200_000,
        modalities=("text", "vision", "code"),
        strengths=("coding", "reasoning", "writing", "orchestration", "analysis", "tool_calling"),
        latency_tier="medium",
        stability=0.94,
        display_name="Claude Opus 4.6",
    ),
    _tag(
        "claude-haiku-4-5",
        provider="claude",
        channel="local_cli",
        context_window=200_000,
        modalities=("text", "code"),
        strengths=("fast_chat", "general", "writing", "tool_calling"),
        stability=0.92,
        display_name="Claude Haiku 4.5",
    ),
    # Codex CLI & OpenAI
    _tag(
        "gpt-5.4",
        provider="codex",
        channel="both",
        context_window=256_000,
        modalities=("text", "vision", "code"),
        strengths=("coding", "reasoning", "orchestration", "tool_calling", "analysis"),
        cost_tier="free_subscription",
        latency_tier="medium",
        stability=0.94,
        display_name="GPT-5.4",
    ),
    _tag(
        "gpt-5.3-codex",
        provider="codex",
        channel="local_cli",
        context_window=256_000,
        modalities=("text", "code"),
        strengths=("coding", "tool_calling", "reasoning", "fast_chat"),
        stability=0.93,
        display_name="GPT-5.3 Codex",
    ),
    _tag(
        "o3",
        provider="openai",
        channel="both",
        context_window=200_000,
        modalities=("text", "code"),
        strengths=("reasoning", "analysis", "coding", "tool_calling"),
        weaknesses=("speed",),
        cost_tier="high",
        latency_tier="slow",
        stability=0.91,
        display_name="o3",
    ),
    _tag(
        "gpt-4.1",
        provider="openai",
        channel="both",
        context_window=1_000_000,
        modalities=("text", "vision", "code"),
        strengths=("coding", "tool_calling", "long_context", "writing", "general"),
        cost_tier="medium",
        latency_tier="fast",
        stability=0.94,
        display_name="GPT-4.1",
    ),
    # Gemini CLI & API
    _tag(
        "gemini-2.5-pro",
        provider="gemini",
        channel="both",
        context_window=1_000_000,
        modalities=("text", "vision", "code", "audio"),
        strengths=("long_context", "reasoning", "coding", "analysis", "design", "tool_calling"),
        cost_tier="medium",
        latency_tier="medium",
        stability=0.93,
        display_name="Gemini 2.5 Pro",
    ),
    _tag(
        "gemini-2.5-flash",
        provider="gemini",
        channel="both",
        context_window=1_000_000,
        modalities=("text", "vision", "code"),
        strengths=("fast_chat", "general", "long_context", "tool_calling"),
        cost_tier="low",
        latency_tier="fast",
        stability=0.92,
        display_name="Gemini 2.5 Flash",
    ),
    _tag(
        "gemini-2.0-flash",
        provider="gemini",
        channel="both",
        context_window=1_000_000,
        modalities=("text", "vision", "code"),
        strengths=("fast_chat", "general", "long_context"),
        cost_tier="low",
        latency_tier="fast",
        stability=0.90,
        display_name="Gemini 2.0 Flash",
    ),
    # OpenCode & DeepSeek API
    _tag(
        "deepseek/deepseek-chat",
        provider="opencode",
        channel="local_cli",
        context_window=128_000,
        modalities=("text", "code"),
        strengths=("general", "coding", "writing", "fast_chat", "tool_calling"),
        stability=0.91,
        display_name="DeepSeek Chat (OpenCode)",
    ),
    _tag(
        "deepseek/deepseek-reasoner",
        provider="opencode",
        channel="local_cli",
        context_window=128_000,
        modalities=("text", "code"),
        strengths=("reasoning", "analysis", "coding"),
        weaknesses=("tool_calling",),
        tool_calling=False,
        json_mode=False,
        latency_tier="slow",
        stability=0.88,
        display_name="DeepSeek Reasoner (OpenCode)",
    ),
    _tag(
        "deepseek-chat",
        provider="deepseek",
        channel="api",
        context_window=128_000,
        modalities=("text", "code"),
        strengths=("general", "coding", "writing", "fast_chat", "tool_calling"),
        cost_tier="low",
        latency_tier="fast",
        stability=0.92,
        display_name="DeepSeek Chat",
    ),
    _tag(
        "deepseek-reasoner",
        provider="deepseek",
        channel="api",
        context_window=128_000,
        modalities=("text", "code"),
        strengths=("reasoning", "analysis", "coding"),
        weaknesses=("tool_calling",),
        tool_calling=False,
        json_mode=False,
        cost_tier="low",
        latency_tier="slow",
        stability=0.89,
        display_name="DeepSeek Reasoner",
    ),
    # OpenAI / Relay API models
    _tag(
        "gpt-6.2-sol",
        provider="openai",
        channel="api",
        context_window=200_000,
        modalities=("text", "vision", "code"),
        strengths=("general", "coding", "writing", "design", "tool_calling", "fast_chat"),
        cost_tier="medium",
        latency_tier="fast",
        stability=0.93,
        display_name="GPT-6.2 Sol",
    ),
    _tag(
        "gpt-5",
        provider="openai",
        channel="api",
        context_window=256_000,
        modalities=("text", "vision", "code"),
        strengths=("orchestration", "reasoning", "coding", "tool_calling", "writing"),
        cost_tier="high",
        latency_tier="medium",
        stability=0.94,
        display_name="GPT-5",
    ),
    _tag(
        "gpt-4o",
        provider="openai",
        channel="api",
        context_window=128_000,
        modalities=("text", "vision", "code"),
        strengths=("general", "design", "writing", "tool_calling", "fast_chat"),
        cost_tier="medium",
        latency_tier="fast",
        stability=0.94,
        display_name="GPT-4o",
    ),
    _tag(
        "gpt-4o-mini",
        provider="openai",
        channel="api",
        context_window=128_000,
        modalities=("text", "vision", "code"),
        strengths=("fast_chat", "general", "tool_calling"),
        cost_tier="low",
        latency_tier="fast",
        stability=0.93,
        display_name="GPT-4o mini",
    ),
    _tag(
        "o1",
        provider="openai",
        channel="api",
        context_window=200_000,
        modalities=("text", "code"),
        strengths=("reasoning", "analysis", "coding"),
        weaknesses=("tool_calling", "speed"),
        tool_calling=False,
        cost_tier="high",
        latency_tier="slow",
        stability=0.90,
        display_name="o1",
    ),
    _tag(
        "o4-mini",
        provider="openai",
        channel="api",
        context_window=200_000,
        modalities=("text", "code"),
        strengths=("reasoning", "coding", "analysis", "tool_calling"),
        cost_tier="low",
        latency_tier="fast",
        stability=0.92,
        display_name="o4-mini",
    ),
)

_BUILTIN_MAP: dict[str, ModelCapabilityTag] = {t.model_id.lower(): t for t in MODEL_CAPABILITY_TABLE}

_FAMILY_PREFIX_TEMPLATE: tuple[tuple[str, str], ...] = (
    ("gpt-5", "gpt-5"),
    ("gpt-4.1", "gpt-4.1"),
    ("gpt-4o-mini", "gpt-4o-mini"),
    ("gpt-4o", "gpt-4o"),
    ("o4-mini", "o4-mini"),
    ("o3", "o3"),
    ("o1", "o1"),
    ("claude-opus", "claude-opus-4-6"),
    ("claude-sonnet", "claude-sonnet-4-6"),
    ("claude-haiku", "claude-haiku-4-5"),
    ("gemini-4", "gemini-4-neon"),
    ("gemini-2.5-pro", "gemini-2.5-pro"),
    ("gemini-2.5-flash", "gemini-2.5-flash"),
    ("deepseek-reasoner", "deepseek-reasoner"),
    ("deepseek-chat", "deepseek-chat"),
)


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_iso_datetime(value: str | None) -> datetime | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    try:
        if len(raw) == 10 and raw[4] == "-" and raw[7] == "-":
            return datetime.strptime(raw, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        norm = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
        dt = datetime.fromisoformat(norm)
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def is_tag_stale(updated_at: str | None, *, max_age_days: int = 90) -> bool:
    """检查模型能力标签是否超过有效期；缺失或不可解析一律视为过期。"""
    parsed = _parse_iso_datetime(updated_at)
    if parsed is None:
        return True
    return (datetime.now(timezone.utc) - parsed).days > max_age_days


def normalize_role(role: str | None) -> RecommendationRole:
    key = str(role or "").strip().lower()
    if key in _ROLE_ALIASES:
        return _ROLE_ALIASES[key]
    for alias, mapped in _ROLE_ALIASES.items():
        if alias and alias in key:
            return mapped
    return "general"


class ModelRecommender:
    """三层模型推荐引擎：标签表 + 通道/账本健康度 + 规则打分与反馈闭环。"""

    def __init__(
        self,
        *,
        override_path: str | os.PathLike | None = None,
        feedback_path: str | os.PathLike | None = None,
        ledger: usage_ledger_module.UsageLedger | None = None,
        cooldown_seconds: int = DEFAULT_UNHEALTHY_COOLDOWN_SECONDS,
    ):
        self._explicit_override_path = Path(override_path) if override_path is not None else None
        self._explicit_feedback_path = Path(feedback_path) if feedback_path is not None else None
        self._explicit_ledger = ledger
        self._cooldown_seconds = max(0, int(cooldown_seconds))
        self._lock = threading.Lock()
        self._selection_counts: dict[tuple[str, str], int] = {}
        self._warmed_feedback_path: str | None = None
        self._recent_ledger_hook_count = 0

        assert_outside_repo(self.override_path)
        assert_outside_repo(self.feedback_path)

        active_ledger = self._explicit_ledger or usage_ledger_module.usage_ledger
        active_ledger.add_listener(self._on_ledger_record)

    @property
    def override_path(self) -> Path:
        raw = (
            self._explicit_override_path
            if self._explicit_override_path is not None
            else Path(os.getenv("SKYBOT_CAPABILITY_OVERRIDE_PATH") or DEFAULT_CAPABILITY_OVERRIDE_PATH)
        )
        return assert_outside_repo(raw)

    @property
    def feedback_path(self) -> Path:
        raw = (
            self._explicit_feedback_path
            if self._explicit_feedback_path is not None
            else Path(os.getenv("SKYBOT_MODEL_FEEDBACK_PATH") or DEFAULT_FEEDBACK_PATH)
        )
        return assert_outside_repo(raw)

    def _on_ledger_record(self, _entry: dict[str, Any]) -> None:
        self._recent_ledger_hook_count += 1

    # ---------- 第一层：标签表加载 & 解析（支持热覆盖安全回落） ----------

    def _load_effective_table(
        self,
    ) -> tuple[dict[str, ModelCapabilityTag], Literal["builtin", "override", "builtin_fallback"]]:
        table = dict(_BUILTIN_MAP)
        path = self.override_path
        if not path.exists():
            return table, "builtin"
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError, ValueError) as exc:
            logger.warning(f"[ModelRecommender] 热覆盖标签表损坏，回落内置表：{type(exc).__name__}")
            return dict(_BUILTIN_MAP), "builtin_fallback"

        items = raw.get("models") if isinstance(raw, dict) else raw
        if not isinstance(items, list):
            logger.warning("[ModelRecommender] 热覆盖标签表结构错误，回落内置表")
            return dict(_BUILTIN_MAP), "builtin_fallback"

        applied = 0
        for row in items:
            parsed = self._parse_override_tag(row)
            if parsed is not None:
                table[parsed.model_id.lower()] = parsed
                applied += 1
        if items and applied == 0:
            logger.warning("[ModelRecommender] 热覆盖标签表无有效条目，回落内置表")
            return dict(_BUILTIN_MAP), "builtin_fallback"
        return table, "override"

    @staticmethod
    def _parse_override_tag(row: Any) -> ModelCapabilityTag | None:
        if not isinstance(row, dict):
            return None
        model_id = str(row.get("model_id") or "").strip()
        source = str(row.get("source") or "").strip()
        updated_at = str(row.get("updated_at") or "").strip()
        if not model_id or not source or not updated_at:
            return None
        channel = str(row.get("channel") or "both").strip()
        if channel not in ("local_cli", "api", "both"):
            channel = "both"
        cost = str(row.get("cost_tier") or ("free_subscription" if channel == "local_cli" else "medium"))
        if cost not in ("free_subscription", "low", "medium", "high"):
            cost = "medium"
        latency = str(row.get("latency_tier") or "medium")
        if latency not in ("fast", "medium", "slow"):
            latency = "medium"
        try:
            ctx = max(1024, int(row.get("context_window") or 128_000))
            stability = min(1.0, max(0.0, float(row.get("stability") or 0.9)))
        except (TypeError, ValueError):
            return None

        mods = tuple(str(x).strip() for x in (row.get("modalities") or ["text", "code"]) if str(x).strip())
        strs = tuple(str(x).strip() for x in (row.get("strengths") or ["general"]) if str(x).strip())
        weaks = tuple(str(x).strip() for x in (row.get("weaknesses") or []) if str(x).strip())
        return ModelCapabilityTag(
            model_id=model_id,
            provider=str(row.get("provider") or "openai_compat").strip() or "openai_compat",
            channel=channel,  # type: ignore[arg-type]
            context_window=ctx,
            modalities=mods or ("text",),
            strengths=strs or ("general",),
            weaknesses=weaks,
            tool_calling=bool(row.get("tool_calling", True)),
            json_mode=bool(row.get("json_mode", True)),
            cost_tier=cost,  # type: ignore[arg-type]
            latency_tier=latency,  # type: ignore[arg-type]
            stability=stability,
            source=source,
            updated_at=updated_at,
            display_name=str(row.get("display_name") or model_id),
        )

    @staticmethod
    def resolve_capability_tag(
        *,
        model_id: str,
        upstream_model: str | None = None,
        provider: str = "openai_compat",
        channel: Literal["local_cli", "api"] = "api",
        table: dict[str, ModelCapabilityTag] | None = None,
    ) -> ModelCapabilityTag:
        lookup = table if table is not None else _BUILTIN_MAP
        for candidate in (upstream_model, model_id):
            key = str(candidate or "").strip().lower()
            if key and key in lookup:
                return lookup[key]

        for candidate in (upstream_model, model_id):
            low = str(candidate or "").strip().lower()
            if not low:
                continue
            for prefix, template_key in _FAMILY_PREFIX_TEMPLATE:
                if prefix in low and template_key in lookup:
                    base = lookup[template_key]
                    return ModelCapabilityTag(
                        model_id=str(candidate),
                        provider=provider or base.provider,
                        channel=channel,
                        context_window=base.context_window,
                        modalities=base.modalities,
                        strengths=base.strengths,
                        weaknesses=base.weaknesses,
                        tool_calling=base.tool_calling,
                        json_mode=base.json_mode,
                        cost_tier="free_subscription" if channel == "local_cli" else base.cost_tier,
                        latency_tier=base.latency_tier,
                        stability=base.stability,
                        source=f"family:{base.model_id}",
                        updated_at=base.updated_at,
                        display_name=str(candidate),
                    )

        return ModelCapabilityTag(
            model_id=upstream_model or model_id,
            provider=provider or "openai_compat",
            channel=channel,
            context_window=32_000,
            modalities=("text",),
            strengths=("general",),
            weaknesses=(),
            tool_calling=(channel == "local_cli"),
            json_mode=False,
            cost_tier="free_subscription" if channel == "local_cli" else "medium",
            latency_tier="medium",
            stability=0.55,
            source="inferred:fallback",
            updated_at="2026-12-08",
            display_name=upstream_model or model_id,
        )

    # ---------- 反馈闭环：轻量日志与偏置计数 ----------

    def _ensure_feedback_warmed_unlocked(self) -> Path:
        path = self.feedback_path
        key = str(path)
        if self._warmed_feedback_path == key:
            return path
        self._selection_counts = {}
        self._warmed_feedback_path = key
        if not path.is_file():
            return path
        try:
            lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
            for raw in lines[-500:]:
                line = raw.strip()
                if not line:
                    continue
                try:
                    item = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(item, dict) and item.get("selected_model"):
                    r = normalize_role(str(item.get("role") or "general"))
                    m = str(item["selected_model"])
                    self._selection_counts[(r, m)] = self._selection_counts.get((r, m), 0) + 1
        except OSError as exc:
            logger.warning(f"[ModelRecommender] 读取反馈日志失败：{type(exc).__name__}: {exc}")
        return path

    def get_feedback_count(self, role: RecommendationRole, model_id: str) -> int:
        with self._lock:
            self._ensure_feedback_warmed_unlocked()
            return self._selection_counts.get((role, model_id), 0)

    def record_feedback(
        self,
        *,
        role: str = "general",
        bot_id: str | None = None,
        shown_models: list[str] | None = None,
        selected_model: str | None = None,
        selected_channel: Literal["local_cli", "api"] | None = None,
        switched_from: str | None = None,
        failed_model: str | None = None,
        reason: str | None = None,
    ) -> dict[str, Any]:
        norm_role = normalize_role(role)
        clean_selected = str(selected_model or "").strip() or None
        entry: dict[str, Any] = {
            "feedback_id": f"fb_{uuid.uuid4().hex[:10]}",
            "timestamp": _utc_now(),
            "role": norm_role,
            "bot_id": bot_id or None,
            "shown_models": [str(x) for x in (shown_models or []) if str(x).strip()],
            "selected_model": clean_selected,
            "selected_channel": selected_channel,
            "switched_from": switched_from or None,
            "failed_model": failed_model or None,
            "reason": reason or None,
        }
        with self._lock:
            path = self._ensure_feedback_warmed_unlocked()
            if clean_selected:
                self._selection_counts[(norm_role, clean_selected)] = (
                    self._selection_counts.get((norm_role, clean_selected), 0) + 1
                )
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                with open(path, "a", encoding="utf-8") as f:
                    f.write(json.dumps(entry, ensure_ascii=False) + "\n")
            except OSError as exc:
                logger.warning(f"[ModelRecommender] 写入反馈日志失败：{type(exc).__name__}: {exc}")
        return entry

    # ---------- 第二层：运行态健康度查询（与 usage_ledger 唯一真源联动） ----------

    def _evaluate_health(
        self,
        *,
        ledger: usage_ledger_module.UsageLedger,
        channel: Literal["local_cli", "api"],
        model_id: str,
        upstream_model: str,
        agent_id: str,
    ) -> tuple[Literal["ok", "unhealthy", "unknown"], str | None]:
        candidates: list[tuple[str, str | None]] = [
            (model_id, agent_id),
            (upstream_model, agent_id),
            (model_id, None),
        ]
        if channel == "local_cli" and agent_id:
            candidates.append((f"{agent_id}:default", agent_id))

        latest: dict[str, Any] | None = None
        for mid, ag in candidates:
            if not mid:
                continue
            hit = ledger.get_latest_health(channel, mid, ag)
            if hit is not None:
                latest = hit
                break

        if latest is None:
            return "unknown", None

        status = str(latest.get("status") or "")
        if status == "ok":
            return "ok", None

        if status == "error":
            err_code = str(latest.get("error_code") or "")
            if err_code in _FATAL_ERROR_CODES:
                return "unhealthy", f"最近调用失败（{err_code}）"
            ts = _parse_iso_datetime(latest.get("timestamp"))
            if ts is None or self._cooldown_seconds == 0:
                return "unhealthy", f"最近调用异常（{err_code or 'error'}）"
            age = (datetime.now(timezone.utc) - ts).total_seconds()
            if age <= self._cooldown_seconds:
                return "unhealthy", f"近期调用失败冷却中（{err_code or 'error'}）"
            return "unknown", None

        return "unknown", None

    # ---------- 第三层：综合推荐入口 ----------

    def recommend(
        self,
        *,
        role: str | None = "general",
        bot_id: str | None = None,
        channel: Literal["all", "local_cli", "api"] = "all",
        require_tools: bool = False,
        require_code: bool = False,
        min_context: int = 0,
        limit: int = 3,
        local_agents_data: dict[str, Any] | None = None,
        bot_store=None,
        vault=None,
        quota_settings=None,
        ledger: usage_ledger_module.UsageLedger | None = None,
    ) -> dict[str, Any]:
        table, table_source = self._load_effective_table()
        eff_ledger = ledger or self._explicit_ledger or usage_ledger_module.usage_ledger
        eff_vault = vault or default_secrets_vault
        eff_quota = quota_settings or default_quota_settings

        raw_role = str(role or "").strip()
        locked_provider: str | None = None
        locked_cli_agent: str | None = None
        if bot_id and bot_store is not None:
            try:
                bot = bot_store.get_bot(bot_id)
            except Exception:
                bot = None
            if isinstance(bot, dict):
                if not raw_role or raw_role.lower() in ("auto", "bot"):
                    if bot.get("is_leader"):
                        raw_role = "orchestrator"
                    elif bot.get("role"):
                        raw_role = str(bot["role"])
                bot_cli = str(bot.get("cli_agent") or "").strip()
                bot_prov = str(bot.get("provider") or "any").strip()
                if bot_cli:
                    locked_cli_agent = bot_cli
                elif bot_prov and bot_prov != "any":
                    locked_provider = bot_prov

        norm_role = normalize_role(raw_role)
        local_data = (
            local_agents_data
            if local_agents_data is not None
            else local_cli_module.detect_local_agents()
        )
        agents = local_data.get("agents") or []
        ready_count = int(local_data.get("ready_count") or sum(1 for a in agents if a.get("ready")))
        default_channel = eff_quota.get_default_channel(local_ready_count=ready_count)

        vault_state = eff_vault.list_keys_with_status()
        vault_failed_models: set[tuple[str, str]] = set()
        for vk in vault_state.get("keys") or []:
            if vk.get("last_test_status") == "error" and vk.get("default_model"):
                vault_failed_models.add((str(vk.get("provider") or ""), str(vk["default_model"])))

        excluded: list[dict[str, Any]] = []
        raw_candidates: list[dict[str, Any]] = []

        # 1. 本机订阅账号候选采集
        if channel in ("all", "local_cli"):
            for agent in agents:
                ag_id = str(agent.get("id") or "")
                ag_name = str(agent.get("name") or ag_id)
                if locked_cli_agent and ag_id != locked_cli_agent:
                    continue
                if not (agent.get("installed") and agent.get("enabled") and agent.get("chat_supported")):
                    continue
                if not agent.get("logged_in"):
                    excluded.append(
                        {
                            "model_id": ag_id,
                            "display_name": ag_name,
                            "channel": "local_cli",
                            "agent_id": ag_id,
                            "reason": "未检测到本地订阅登录态",
                        }
                    )
                    continue
                for m in agent.get("models") or []:
                    mid = str(m.get("id") or "")
                    mlabel = str(m.get("label") or mid)
                    if not mid:
                        continue
                    tag = self.resolve_capability_tag(
                        model_id=mid,
                        upstream_model=mid,
                        provider=ag_id,
                        channel="local_cli",
                        table=table,
                    )
                    health, err_reason = self._evaluate_health(
                        ledger=eff_ledger,
                        channel="local_cli",
                        model_id=mid,
                        upstream_model=mid,
                        agent_id=ag_id,
                    )
                    if health == "unhealthy":
                        excluded.append(
                            {
                                "model_id": mid,
                                "display_name": mlabel,
                                "channel": "local_cli",
                                "agent_id": ag_id,
                                "reason": err_reason or "最近调用失败",
                            }
                        )
                        continue
                    raw_candidates.append(
                        {
                            "model_id": mid,
                            "display_name": mlabel,
                            "channel": "local_cli",
                            "provider": ag_id,
                            "agent_id": ag_id,
                            "tag": tag,
                            "health_status": health,
                        }
                    )

        # 2. API Key 通道候选采集（已配置密钥且连通测试未报错）
        if channel in ("all", "api") and not locked_cli_agent:
            all_profiles = list(models_module.registry().values())
            # 优先保留具名档，避免 default 与具名档指向同一上游模型重复出现
            named_upstreams = {
                (p.provider, p.model.lower(), p.base_url.rstrip("/"))
                for p in all_profiles
                if p.id != models_module.DEFAULT_MODEL_ID and (p.api_key or "").strip() and (p.base_url or "").strip()
            }
            for profile in all_profiles:
                if not (profile.api_key or "").strip() or not (profile.base_url or "").strip():
                    continue
                prov = str(profile.provider or "openai_compat")
                if locked_provider and prov != locked_provider:
                    continue
                if (
                    profile.id == models_module.DEFAULT_MODEL_ID
                    and (prov, profile.model.lower(), profile.base_url.rstrip("/")) in named_upstreams
                ):
                    continue
                if (prov, profile.model) in vault_failed_models or (prov, profile.id) in vault_failed_models:
                    excluded.append(
                        {
                            "model_id": profile.id,
                            "display_name": profile.label,
                            "channel": "api",
                            "agent_id": prov,
                            "reason": "保险库连通测试未通过",
                        }
                    )
                    continue
                tag = self.resolve_capability_tag(
                    model_id=profile.id,
                    upstream_model=profile.model,
                    provider=prov,
                    channel="api",
                    table=table,
                )
                health, err_reason = self._evaluate_health(
                    ledger=eff_ledger,
                    channel="api",
                    model_id=profile.id,
                    upstream_model=profile.model,
                    agent_id=prov,
                )
                if health == "unhealthy":
                    excluded.append(
                        {
                            "model_id": profile.id,
                            "display_name": profile.label,
                            "channel": "api",
                            "agent_id": prov,
                            "reason": err_reason or "最近调用失败",
                        }
                    )
                    continue
                raw_candidates.append(
                    {
                        "model_id": profile.id,
                        "display_name": profile.label,
                        "channel": "api",
                        "provider": prov,
                        "agent_id": prov,
                        "tag": tag,
                        "health_status": health,
                    }
                )

        # 3. 硬过滤 + 打分 + 程序化拼接理由
        qualified: list[dict[str, Any]] = []
        filtered_out_available: list[dict[str, Any]] = []

        for cand in raw_candidates:
            tag: ModelCapabilityTag = cand["tag"]
            filter_reason = self._check_hard_filters(
                tag=tag,
                role=norm_role,
                require_tools=require_tools,
                require_code=require_code,
                min_context=min_context,
            )
            if filter_reason is not None:
                filtered_out_available.append(
                    {
                        "model_id": cand["model_id"],
                        "display_name": cand["display_name"],
                        "channel": cand["channel"],
                        "provider": cand["provider"],
                        "agent_id": cand["agent_id"],
                        "health_status": cand["health_status"],
                        "note": filter_reason,
                    }
                )
                excluded.append(
                    {
                        "model_id": cand["model_id"],
                        "display_name": cand["display_name"],
                        "channel": cand["channel"],
                        "agent_id": cand["agent_id"],
                        "reason": filter_reason,
                    }
                )
                continue

            scored = self._score_and_explain(
                cand=cand,
                role=norm_role,
                default_channel=default_channel,
            )
            qualified.append(scored)

        qualified.sort(
            key=lambda item: (
                -item["score"],
                0 if item["channel"] == "local_cli" else 1,
                item["model_id"],
            )
        )

        # 4. 把握不足或无合格模型 -> fallback_mode=True，只列可用不硬推
        low_confidence = (
            len(qualified) > 0
            and qualified[0]["tag_source"] == "inferred:fallback"
            and qualified[0]["score"] < 55
        )
        if not qualified or low_confidence:
            available_list = [
                {
                    "model_id": q["model_id"],
                    "display_name": q["display_name"],
                    "channel": q["channel"],
                    "provider": q["provider"],
                    "agent_id": q["agent_id"],
                    "health_status": q["health_status"],
                    "note": "已有可用通道（未作强推）",
                }
                for q in qualified
            ] + filtered_out_available

            if not available_list:
                guidance = "当前未检测到已登录的本机订阅账号或可用 API Key，请先在「设置 › 额度与通道」或「保险库」配置通道。"
            elif low_confidence:
                guidance = "当前可用模型缺少明确能力档案，为避免误导已切入保守模式，仅列出可用选项供你自选。"
            else:
                guidance = "当前没有满足该角色硬约束的模型；以下列出可用通道供手动挑选，或前往「额度与通道 / 保险库」补充配置。"

            return {
                "role": norm_role,
                "default_channel": default_channel,
                "table_source": table_source,
                "fallback_mode": True,
                "guidance": guidance,
                "recommended": [],
                "available_only": available_list,
                "excluded": excluded,
            }

        clamped_limit = max(1, min(10, int(limit)))
        recommended = qualified[:clamped_limit]
        remaining_available = [
            {
                "model_id": q["model_id"],
                "display_name": q["display_name"],
                "channel": q["channel"],
                "provider": q["provider"],
                "agent_id": q["agent_id"],
                "health_status": q["health_status"],
                "note": q["reason"],
            }
            for q in qualified[clamped_limit:]
        ] + filtered_out_available

        return {
            "role": norm_role,
            "default_channel": default_channel,
            "table_source": table_source,
            "fallback_mode": False,
            "guidance": None,
            "recommended": recommended,
            "available_only": remaining_available,
            "excluded": excluded,
        }

    @staticmethod
    def _check_hard_filters(
        *,
        tag: ModelCapabilityTag,
        role: RecommendationRole,
        require_tools: bool,
        require_code: bool,
        min_context: int,
    ) -> str | None:
        if require_tools and not tag.tool_calling:
            return "不满足工具调用要求"
        if require_code and "code" not in tag.modalities:
            return "不支持代码生成模态"
        if min_context > 0 and tag.context_window < min_context:
            return f"上下文窗口不足（{tag.context_window} < {min_context}）"

        if role == "orchestrator":
            if not tag.tool_calling:
                return "主脑派活需要稳定的工具调用能力"
            if tag.context_window < 64_000:
                return "主脑规划需要至少 64k 上下文"
        elif role == "coding":
            if not tag.tool_calling:
                return "编码助手需要工具调用能力"
            if "code" not in tag.modalities:
                return "未标注代码能力"
        elif role in ("writing", "design", "analysis"):
            if tag.context_window < 32_000:
                return "需要至少 32k 上下文"
        return None

    def _score_and_explain(
        self,
        *,
        cand: dict[str, Any],
        role: RecommendationRole,
        default_channel: Literal["local_cli", "api"],
    ) -> dict[str, Any]:
        tag: ModelCapabilityTag = cand["tag"]
        weights = _ROLE_WEIGHTS[role]

        role_score = min(40, sum(weights.get(s, 0) for s in tag.strengths))
        if cand["channel"] == "local_cli":
            cost_score = 25 if default_channel == "local_cli" else 20
        else:
            cost_map = {"free_subscription": 20, "low": 12, "medium": 7, "high": 3}
            cost_score = cost_map.get(tag.cost_tier, 7)

        latency_map = {"fast": 10, "medium": 6, "slow": 2}
        latency_score = latency_map.get(tag.latency_tier, 6)

        health_status: Literal["ok", "unknown"] = cand["health_status"]
        health_score = int(round(tag.stability * 8)) + (12 if health_status == "ok" else 0)
        feedback_bonus = min(5, self.get_feedback_count(role, cand["model_id"]))
        total_score = min(100, role_score + cost_score + latency_score + health_score + feedback_bonus)

        # 程序化理由拼接（绝不让大模型自由生成空话）
        factors: list[str] = []
        if cand["channel"] == "local_cli":
            factors.append("本机订阅零额外费用")
        elif tag.cost_tier == "low":
            factors.append("按量性价比高")

        ordered_strengths = list(_REASON_PRIORITY_ORDER.get(role, ())) + [
            s for s in tag.strengths if s not in _REASON_PRIORITY_ORDER.get(role, ())
        ]
        for s in ordered_strengths:
            if s in tag.strengths and s in _STRENGTH_REASON_PHRASES:
                phrase = _STRENGTH_REASON_PHRASES[s]
                if phrase not in factors:
                    factors.append(phrase)
                    break

        if health_status == "ok":
            factors.append("最近调用稳定")
        elif tag.latency_tier == "fast":
            factors.append("响应速度快")
        elif tag.stability >= 0.9:
            factors.append("综合稳定性高")

        if len(factors) < 3:
            for s in ordered_strengths:
                if s in tag.strengths and s in _STRENGTH_REASON_PHRASES:
                    phrase = _STRENGTH_REASON_PHRASES[s]
                    if phrase not in factors:
                        factors.append(phrase)
                        if len(factors) >= 3:
                            break

        matched_factors = factors[:3] or ["当前可用"]
        reason = " · ".join(matched_factors)

        return {
            "model_id": cand["model_id"],
            "display_name": cand["display_name"],
            "channel": cand["channel"],
            "provider": cand["provider"],
            "agent_id": cand["agent_id"],
            "score": total_score,
            "reason": reason,
            "matched_factors": matched_factors,
            "health_status": health_status,
            "cost_tier": tag.cost_tier,
            "latency_tier": tag.latency_tier,
            "tag_source": tag.source,
            "tag_updated_at": tag.updated_at,
            "tag_stale": is_tag_stale(tag.updated_at),
        }

    def recommend_engineering_team(
        self,
        *,
        roles: list[str] | None = None,
        channel: Literal["all", "local_cli", "api"] = "all",
        limit: int = 3,
        local_agents_data: dict[str, Any] | None = None,
        bot_store=None,
        vault=None,
        quota_settings=None,
        ledger: usage_ledger_module.UsageLedger | None = None,
    ) -> dict[str, Any]:
        """DS-2 Studio 工程舱：一次返回 PM / UI前端 / 后端 / 测试 四个工程角色的推荐编队方案。"""
        role_specs: dict[str, dict[str, Any]] = {
            "pm": {
                "label": "项目管理 PM",
                "default_bot_id": "pm",
                "default_bot_name": "项目经理 PM",
                "default_role_title": "项目管理与架构统筹",
                "default_color": "#06B6D4",
                "is_leader": True,
                "mapped_role": "orchestrator",
                "require_tools": True,
                "require_code": False,
                "soul_summary": "负责拆解工程任务、维护目录围栏与任务依赖、协调前后端与测试交接并守住验收标准。",
            },
            "frontend": {
                "label": "UI 前端",
                "default_bot_id": "ui-frontend",
                "default_bot_name": "前端工程师",
                "default_role_title": "UI 架构与交互实现",
                "default_color": "#A78BFA",
                "is_leader": False,
                "mapped_role": "design",
                "require_tools": True,
                "require_code": True,
                "soul_summary": "负责界面组件架构、样式精修、状态管理与接口集成落地，先读源码再动手。",
            },
            "backend": {
                "label": "后端工程",
                "default_bot_id": "backend-dev",
                "default_bot_name": "后端工程师",
                "default_role_title": "服务接口与数据逻辑",
                "default_color": "#10B981",
                "is_leader": False,
                "mapped_role": "coding",
                "require_tools": True,
                "require_code": True,
                "soul_summary": "负责 FastAPI 接口、存储隔离、安全围栏与核心业务逻辑实现。",
            },
            "qa": {
                "label": "测试验收",
                "default_bot_id": "qa-tester",
                "default_bot_name": "测试工程师",
                "default_role_title": "边界测试与质量验收",
                "default_color": "#F59E0B",
                "is_leader": False,
                "mapped_role": "analysis",
                "require_tools": True,
                "require_code": False,
                "soul_summary": "负责离线回归测试、边界校验、Git diff 审计与安全红线核查。",
            },
        }
        requested = [r.strip().lower() for r in (roles or ["pm", "frontend", "backend", "qa"]) if r.strip()]
        valid_roles: list[str] = []
        for r in requested:
            if r in role_specs and r not in valid_roles:
                valid_roles.append(r)
        if not valid_roles:
            valid_roles = ["pm", "frontend", "backend", "qa"]

        shared_agents = local_agents_data if local_agents_data is not None else local_cli_module.detect_local_agents()
        items: list[dict[str, Any]] = []
        default_channel: Literal["local_cli", "api"] = "local_cli"

        for eng_role in valid_roles:
            spec = role_specs[eng_role]
            rec = self.recommend(
                role=spec["mapped_role"],
                channel=channel,
                require_tools=spec["require_tools"],
                require_code=spec["require_code"],
                limit=limit,
                local_agents_data=shared_agents,
                bot_store=bot_store,
                vault=vault,
                quota_settings=quota_settings,
                ledger=ledger,
            )
            default_channel = rec["default_channel"]
            top_pick = rec["recommended"][0] if rec["recommended"] else (rec["available_only"][0] if rec["available_only"] else None)
            items.append(
                {
                    "engineering_role": eng_role,
                    "label": spec["label"],
                    "default_bot_id": spec["default_bot_id"],
                    "default_bot_name": spec["default_bot_name"],
                    "default_role_title": spec["default_role_title"],
                    "default_color": spec["default_color"],
                    "is_leader": spec["is_leader"],
                    "mapped_role": spec["mapped_role"],
                    "soul_summary": spec["soul_summary"],
                    "top_pick": top_pick,
                    "recommendation": rec,
                }
            )

        return {
            "mode": "batch",
            "roles": valid_roles,
            "default_channel": default_channel,
            "items": items,
        }


model_recommender = ModelRecommender()
