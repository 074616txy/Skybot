"""本机用量账本（Usage Ledger）与模型运行态健康度真源。

定位（v1.1 增补 2）：
  · 每次 API LLM（OpenAI / DeepSeek / 兼容中转）或本地 CLI（agy / codex / claude / gemini / opencode）
    调用结束后，统一追加一条结构化 JSONL 到仓库外 ~/.skybot/usage_ledger.jsonl；
  · 实时刷新内存级「最近一次真实调用成功/失败」健康度缓存并触发监听器，
    为模型推荐引擎与第二批「用量与成本」页提供唯一真源；
  · 账本读写异常仅记 warning，绝不阻塞对话链路。
"""

from __future__ import annotations

import json
import logging
import os
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Literal

from app.core.secrets_vault import DEFAULT_SKYBOT_HOME, assert_outside_repo

logger = logging.getLogger(__name__)

DEFAULT_USAGE_LEDGER_PATH = DEFAULT_SKYBOT_HOME / "usage_ledger.jsonl"

# 轻量百万 token 估算单价（USD / 1M tokens: (input_per_m, output_per_m)）
_API_PRICING_PER_M: tuple[tuple[str, float, float], ...] = (
    ("deepseek-reasoner", 0.55, 2.19),
    ("deepseek-chat", 0.27, 1.10),
    ("gpt-5", 1.25, 10.00),
    ("gpt-4.1", 2.00, 8.00),
    ("gpt-4o-mini", 0.15, 0.60),
    ("gpt-4o", 2.50, 10.00),
    ("o3", 2.00, 8.00),
    ("o1", 15.00, 60.00),
    ("claude-opus", 15.00, 75.00),
    ("claude-sonnet", 3.00, 15.00),
    ("gemini-2.5-pro", 1.25, 10.00),
    ("gemini-2.5-flash", 0.15, 0.60),
)


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _safe_int(value: Any, default: int = 0) -> int:
    try:
        v = int(value or 0)
        return max(0, v)
    except (TypeError, ValueError):
        return default


def estimate_cost_usd(
    *,
    channel: str,
    model_id: str,
    input_tokens: int,
    output_tokens: int,
    reasoning_tokens: int = 0,
    cache_read_tokens: int = 0,
) -> float:
    """估算单次调用美元成本；本机订阅 CLI 固定 0.0。"""
    if channel == "local_cli":
        return 0.0
    if input_tokens <= 0 and output_tokens <= 0 and reasoning_tokens <= 0:
        return 0.0
    lower = (model_id or "").lower()
    for prefix, in_price, out_price in _API_PRICING_PER_M:
        if prefix in lower:
            billable_in = max(0, input_tokens - cache_read_tokens)
            cached_in_cost = (cache_read_tokens / 1_000_000.0) * (in_price * 0.25)
            in_cost = (billable_in / 1_000_000.0) * in_price
            out_cost = ((output_tokens + reasoning_tokens) / 1_000_000.0) * out_price
            return round(in_cost + cached_in_cost + out_cost, 6)
    return 0.0


class UsageLedger:
    """管理仓库外 ~/.skybot/usage_ledger.jsonl 的追加写入与实时健康度缓存。"""

    def __init__(self, storage_path: str | os.PathLike | None = None):
        self._explicit_path = Path(storage_path) if storage_path is not None else None
        self._lock = threading.Lock()
        self._latest_health: dict[tuple[str, str, str], dict[str, Any]] = {}
        self._warmed_path: str | None = None
        self._listeners: list[Callable[[dict[str, Any]], None]] = []
        assert_outside_repo(self.storage_path)

    @property
    def storage_path(self) -> Path:
        raw = self._explicit_path if self._explicit_path is not None else Path(
            os.getenv("SKYBOT_USAGE_LEDGER_PATH") or DEFAULT_USAGE_LEDGER_PATH
        )
        return assert_outside_repo(raw)

    def add_listener(self, fn: Callable[[dict[str, Any]], None]) -> None:
        with self._lock:
            if fn not in self._listeners:
                self._listeners.append(fn)

    def remove_listener(self, fn: Callable[[dict[str, Any]], None]) -> None:
        with self._lock:
            if fn in self._listeners:
                self._listeners.remove(fn)

    def _ensure_warmed_unlocked(self) -> Path:
        path = self.storage_path
        path_key = str(path)
        if self._warmed_path == path_key:
            return path
        self._latest_health = {}
        self._warmed_path = path_key
        if not path.is_file():
            return path
        try:
            lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
            for raw_line in lines[-500:]:
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    entry = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(entry, dict):
                    self._update_health_unlocked(entry)
        except OSError as exc:
            logger.warning(f"[UsageLedger] 预热健康度缓存失败：{type(exc).__name__}: {exc}")
        return path

    def _update_health_unlocked(self, entry: dict[str, Any]) -> None:
        channel = str(entry.get("channel") or "api")
        agent_id = str(entry.get("agent_id") or "")
        model_id = str(entry.get("model_id") or "")
        if not model_id:
            return
        self._latest_health[(channel, agent_id, model_id)] = {
            "channel": channel,
            "agent_id": agent_id or None,
            "model_id": model_id,
            "status": str(entry.get("status") or "ok"),
            "error_code": entry.get("error_code"),
            "timestamp": entry.get("timestamp"),
            "duration_ms": _safe_int(entry.get("duration_ms")),
        }

    def record(
        self,
        *,
        channel: Literal["local_cli", "api"],
        model_id: str,
        status: Literal["ok", "error"],
        duration_ms: int,
        bot_id: str | None = None,
        session_id: str | None = None,
        project_id: str | None = None,
        agent_id: str | None = None,
        reasoning_effort: str | None = None,
        workspace_mode: Literal["flow", "studio"] | None = None,
        input_tokens: int = 0,
        output_tokens: int = 0,
        reasoning_tokens: int = 0,
        cache_read_tokens: int = 0,
        cache_write_tokens: int = 0,
        estimated_cost_usd: float | None = None,
        error_code: str | None = None,
    ) -> dict[str, Any]:
        eff_workspace_mode: Literal["flow", "studio"] = (
            "studio"
            if workspace_mode == "studio" or (workspace_mode not in ("flow", "studio") and bool(project_id))
            else "flow"
        )
        in_tok = _safe_int(input_tokens)
        out_tok = _safe_int(output_tokens)
        rs_tok = _safe_int(reasoning_tokens)
        cr_tok = _safe_int(cache_read_tokens)
        cw_tok = _safe_int(cache_write_tokens)
        dur = _safe_int(duration_ms)
        eff_cost = (
            float(estimated_cost_usd)
            if estimated_cost_usd is not None
            else estimate_cost_usd(
                channel=channel,
                model_id=model_id,
                input_tokens=in_tok,
                output_tokens=out_tok,
                reasoning_tokens=rs_tok,
                cache_read_tokens=cr_tok,
            )
        )
        if channel == "local_cli":
            eff_cost = 0.0

        entry: dict[str, Any] = {
            "call_id": f"call_{uuid.uuid4().hex[:12]}",
            "timestamp": _utc_now(),
            "bot_id": bot_id or None,
            "session_id": session_id or None,
            "project_id": project_id or None,
            "workspace_mode": eff_workspace_mode,
            "agent_id": agent_id or None,
            "model_id": str(model_id or "default"),
            "channel": "local_cli" if channel == "local_cli" else "api",
            "reasoning_effort": (str(reasoning_effort).lower() if reasoning_effort else None),
            "status": "error" if status == "error" else "ok",
            "duration_ms": dur,
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "reasoning_tokens": rs_tok,
            "cache_read_tokens": cr_tok,
            "cache_write_tokens": cw_tok,
            "estimated_cost_usd": round(eff_cost, 6),
        }
        if error_code:
            entry["error_code"] = str(error_code)

        listeners: list[Callable[[dict[str, Any]], None]] = []
        with self._lock:
            path = self._ensure_warmed_unlocked()
            self._update_health_unlocked(entry)
            listeners = list(self._listeners)
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                with open(path, "a", encoding="utf-8") as f:
                    f.write(json.dumps(entry, ensure_ascii=False) + "\n")
            except OSError as exc:
                logger.warning(f"[UsageLedger] 追加账本失败：{type(exc).__name__}: {exc}")

        for fn in listeners:
            try:
                fn(dict(entry))
            except Exception as exc:  # noqa: BLE001
                logger.warning(f"[UsageLedger] 健康度监听器异常：{type(exc).__name__}: {exc}")
        return entry

    def get_latest_health(
        self,
        channel: str,
        model_id: str,
        agent_id: str | None = None,
    ) -> dict[str, Any] | None:
        with self._lock:
            self._ensure_warmed_unlocked()
            exact = self._latest_health.get((channel, agent_id or "", model_id))
            if exact is not None:
                return dict(exact)
            if agent_id is None:
                for (ch, _ag, mid), val in self._latest_health.items():
                    if ch == channel and mid == model_id:
                        return dict(val)
            return None

    def get_all_health(self) -> list[dict[str, Any]]:
        with self._lock:
            self._ensure_warmed_unlocked()
            return [dict(v) for v in self._latest_health.values()]

    def read_recent(self, limit: int = 100) -> list[dict[str, Any]]:
        clamped = max(1, min(1000, int(limit)))
        with self._lock:
            path = self._ensure_warmed_unlocked()
            if not path.is_file():
                return []
            try:
                lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
            except OSError as exc:
                logger.warning(f"[UsageLedger] 读取账本失败：{type(exc).__name__}: {exc}")
                return []
            items: list[dict[str, Any]] = []
            for raw in lines[-clamped:]:
                line = raw.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                    if isinstance(obj, dict):
                        items.append(obj)
                except json.JSONDecodeError:
                    continue
            return items


usage_ledger = UsageLedger()
