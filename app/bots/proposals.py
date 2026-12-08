"""P1-2 建助手提案卡持久化仓库（支持单个与批量多选提案）。"""

from __future__ import annotations

import copy
import json
import os
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PROPOSALS_FILE = _PROJECT_ROOT / "data" / "proposals" / "bot_proposals.json"

_PALETTE = ("#10B981", "#C4B5FD", "#93C5FD", "#FDBA74", "#FDA4AF", "#38BDF8")
_VALID_PROVIDERS = ("any", "deepseek", "openai", "gemini", "anthropic", "openai_compat")
_VALID_PERMISSIONS = ("same_as_chat", "ask", "accept_edits", "auto_approve", "full_access")


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _atomic_write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _default_soul(name: str, role: str, tagline: str, target_scope: str) -> str:
    desc = tagline.strip() or f"专注负责「{role}」相关工作。"
    return (
        f"# {name}\n\n"
        f"你是 {name}（{role}）。{desc}\n"
        f"默认工作作用域：{target_scope}。\n"
        "请用简洁、准确、诚实的中文汇报进展与结果；遇到需要拍板或高风险外部操作时及时向主人请示。\n"
    )


class BotProposalStore:
    """管理建助手提案的持久化读写与状态流转。"""

    def __init__(self, storage_path: Path | None = None, max_items: int = 200):
        self.storage_path = Path(storage_path) if storage_path else DEFAULT_PROPOSALS_FILE
        self.max_items = max(10, int(max_items))
        self._lock = threading.Lock()
        self._items: list[dict[str, Any]] = self._load_from_disk()

    def _load_from_disk(self) -> list[dict[str, Any]]:
        if not self.storage_path.exists():
            return []
        try:
            raw = json.loads(self.storage_path.read_text(encoding="utf-8"))
        except Exception:
            return []
        rows = raw.get("proposals") if isinstance(raw, dict) else raw
        if not isinstance(rows, list):
            return []
        return [r for r in rows if isinstance(r, dict) and r.get("proposal_id")]

    def _save_locked(self) -> None:
        _atomic_write_json(self.storage_path, {"proposals": self._items})

    @staticmethod
    def _normalize_item(
        raw: dict[str, Any],
        idx: int,
        *,
        fallback_scope: str,
        fallback_reason: str,
        fallback_initial_task: str | None,
        recommender_fn: Callable[[str, str], dict[str, Any] | None] | None,
    ) -> dict[str, Any]:
        bot_name = str(raw.get("bot_name") or "").strip()
        role = str(raw.get("role") or "个人助手").strip() or "个人助手"
        tagline = str(raw.get("tagline") or "").strip()
        target_scope = str(raw.get("target_scope") or fallback_scope or "当前工作空间").strip()
        reason = str(raw.get("reason") or fallback_reason or "").strip()
        raw_ch = raw.get("recommended_channel")
        explicit_channel = raw_ch if raw_ch in ("local_cli", "api") else None
        rec_channel = explicit_channel or "local_cli"
        rec_cli = str(raw.get("recommended_cli_agent") or "").strip() or None
        rec_prov = raw.get("recommended_provider") if raw.get("recommended_provider") in _VALID_PROVIDERS else "any"
        rec_model = str(raw.get("recommended_model") or "").strip() or None
        rec_reason = str(raw.get("recommend_reason") or "").strip() or None

        if (not rec_model or not rec_reason) and recommender_fn is not None:
            try:
                rec_res = recommender_fn(role, explicit_channel or "all")
                top = ((rec_res or {}).get("recommended") or [None])[0]
                if isinstance(top, dict):
                    top_ch = "api" if top.get("channel") == "api" else "local_cli"
                    # 互不跨通道回落：显式指定了通道时，绝不接受另一通道的推荐覆盖
                    if explicit_channel is None or top_ch == explicit_channel:
                        if not rec_model:
                            if explicit_channel is None:
                                rec_channel = top_ch
                            rec_model = str(top.get("model_id") or "").strip() or None
                            if rec_channel == "local_cli" and not rec_cli:
                                rec_cli = str(top.get("agent_id") or "").strip() or None
                            if rec_channel == "api" and rec_prov == "any" and top.get("provider") in _VALID_PROVIDERS:
                                rec_prov = str(top["provider"])
                        if not rec_reason:
                            rec_reason = str(top.get("reason") or "").strip() or None
            except Exception:
                pass

        soul_draft = str(raw.get("soul_draft") or "").strip()
        if not soul_draft:
            soul_draft = _default_soul(bot_name, role, tagline, target_scope)

        raw_theme = str(raw.get("theme_color") or "").strip()
        theme_color = raw_theme or _PALETTE[idx % len(_PALETTE)]
        perm = raw.get("permission_mode") if raw.get("permission_mode") in _VALID_PERMISSIONS else "accept_edits"
        raw_item_task = str(raw.get("initial_task") or fallback_initial_task or "").strip() or None

        return {
            "item_id": str(raw.get("item_id") or f"item-{idx + 1}").strip(),
            "bot_id": str(raw.get("bot_id") or "").strip() or None,
            "bot_name": bot_name,
            "role": role,
            "tagline": tagline,
            "schedule_hint": str(raw.get("schedule_hint") or "").strip() or None,
            "target_scope": target_scope,
            "reason": reason,
            "recommended_channel": rec_channel,
            "recommended_cli_agent": rec_cli,
            "recommended_provider": rec_prov,
            "recommended_model": rec_model,
            "recommend_reason": rec_reason,
            "theme_color": theme_color,
            "permission_mode": perm,
            "soul_draft": soul_draft,
            "initial_task": raw_item_task,
            "selected": True,
            "created_bot_id": None,
            "dispatch_item_id": None,
            "dispatch_session_id": None,
        }

    def create_proposal(
        self,
        data: dict[str, Any],
        *,
        source_bot_id: str | None = None,
        source_session_id: str | None = None,
        project_id: str | None = None,
        recommender_fn: Callable[[str, str], dict[str, Any] | None] | None = None,
    ) -> dict[str, Any]:
        raw_items = data.get("items") if isinstance(data.get("items"), list) else []
        fallback_scope = str(data.get("target_scope") or "当前工作空间").strip()
        fallback_reason = str(data.get("reason") or "").strip()
        fallback_initial = str(data.get("initial_task") or "").strip() or None

        normalized_items: list[dict[str, Any]] = []
        if raw_items:
            for idx, item in enumerate(raw_items):
                if isinstance(item, dict) and str(item.get("bot_name") or "").strip():
                    normalized_items.append(
                        self._normalize_item(
                            item,
                            idx,
                            fallback_scope=fallback_scope,
                            fallback_reason=fallback_reason,
                            fallback_initial_task=fallback_initial,
                            recommender_fn=recommender_fn,
                        )
                    )
        if not normalized_items:
            single_raw = {
                "item_id": "item-1",
                "bot_id": data.get("bot_id"),
                "bot_name": data.get("bot_name") or "",
                "role": data.get("role") or "个人助手",
                "tagline": data.get("tagline") or "",
                "schedule_hint": data.get("schedule_hint"),
                "target_scope": fallback_scope,
                "reason": fallback_reason,
                "recommended_channel": data.get("recommended_channel"),
                "recommended_cli_agent": data.get("recommended_cli_agent"),
                "recommended_provider": data.get("recommended_provider") or "any",
                "recommended_model": data.get("recommended_model"),
                "recommend_reason": data.get("recommend_reason"),
                "theme_color": data.get("theme_color") or _PALETTE[0],
                "permission_mode": data.get("permission_mode") or "accept_edits",
                "soul_draft": data.get("soul_draft") or "",
                "initial_task": fallback_initial,
            }
            if not str(single_raw["bot_name"]).strip():
                raise ValueError("bot_name 不能为空")
            normalized_items.append(
                self._normalize_item(
                    single_raw,
                    0,
                    fallback_scope=fallback_scope,
                    fallback_reason=fallback_reason,
                    fallback_initial_task=fallback_initial,
                    recommender_fn=recommender_fn,
                )
            )

        lead = normalized_items[0]
        title = str(data.get("title") or "").strip() or (
            f"新建 {len(normalized_items)} 位协作助手" if len(normalized_items) > 1 else f"新建助手：{lead['bot_name']}"
        )
        now = _utc_now()
        record = {
            "proposal_id": f"prop-{uuid.uuid4().hex[:10]}",
            "title": title,
            "bot_id": lead["bot_id"],
            "bot_name": lead["bot_name"],
            "role": lead["role"],
            "tagline": lead["tagline"],
            "schedule_hint": lead["schedule_hint"],
            "target_scope": lead["target_scope"],
            "reason": lead["reason"] or fallback_reason,
            "recommended_channel": lead["recommended_channel"],
            "recommended_cli_agent": lead["recommended_cli_agent"],
            "recommended_provider": lead["recommended_provider"],
            "recommended_model": lead["recommended_model"],
            "recommend_reason": lead["recommend_reason"],
            "soul_draft": lead["soul_draft"],
            "items": normalized_items,
            "is_batch": len(normalized_items) > 1,
            "initial_task": fallback_initial or lead["initial_task"],
            "source_bot_id": source_bot_id,
            "source_session_id": source_session_id,
            "project_id": project_id,
            "inbox_item_id": None,
            "status": "pending",
            "created_bots": [],
            "error_message": None,
            "created_at": now,
            "updated_at": now,
        }
        with self._lock:
            self._items.insert(0, record)
            if len(self._items) > self.max_items:
                self._items = self._items[: self.max_items]
            self._save_locked()
            return copy.deepcopy(record)

    def list_proposals(self, *, session_id: str | None = None, status: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            out: list[dict[str, Any]] = []
            for p in self._items:
                if session_id and p.get("source_session_id") != session_id:
                    continue
                if status and p.get("status") != status:
                    continue
                out.append(copy.deepcopy(p))
            return out

    def get_proposal(self, proposal_id: str) -> dict[str, Any] | None:
        with self._lock:
            for p in self._items:
                if p.get("proposal_id") == proposal_id:
                    return copy.deepcopy(p)
            return None

    def bind_inbox_item(self, proposal_id: str, inbox_item_id: str) -> dict[str, Any] | None:
        with self._lock:
            for p in self._items:
                if p.get("proposal_id") == proposal_id:
                    p["inbox_item_id"] = inbox_item_id
                    p["updated_at"] = _utc_now()
                    self._save_locked()
                    return copy.deepcopy(p)
            return None

    def set_error(self, proposal_id: str, error_message: str | None) -> dict[str, Any] | None:
        with self._lock:
            for p in self._items:
                if p.get("proposal_id") == proposal_id:
                    p["error_message"] = error_message
                    p["updated_at"] = _utc_now()
                    self._save_locked()
                    return copy.deepcopy(p)
            return None

    def mark_rejected(self, proposal_id: str) -> dict[str, Any] | None:
        with self._lock:
            for p in self._items:
                if p.get("proposal_id") == proposal_id:
                    p["status"] = "rejected"
                    p["error_message"] = None
                    p["updated_at"] = _utc_now()
                    self._save_locked()
                    return copy.deepcopy(p)
            return None

    def mark_created(
        self,
        proposal_id: str,
        *,
        created_bots: list[dict[str, Any]],
        item_updates: dict[str, dict[str, Any]],
    ) -> dict[str, Any] | None:
        with self._lock:
            for p in self._items:
                if p.get("proposal_id") != proposal_id:
                    continue
                selected_ids = set(item_updates.keys())
                for item in p.get("items") or []:
                    iid = item.get("item_id")
                    item["selected"] = iid in selected_ids
                    upd = item_updates.get(iid)
                    if upd:
                        item["created_bot_id"] = upd.get("created_bot_id")
                        item["dispatch_item_id"] = upd.get("dispatch_item_id")
                        item["dispatch_session_id"] = upd.get("dispatch_session_id")
                p["created_bots"] = copy.deepcopy(created_bots)
                p["status"] = "created"
                p["error_message"] = None
                p["updated_at"] = _utc_now()
                self._save_locked()
                return copy.deepcopy(p)
            return None
