# app/inbox/store.py
# =====================================================
# 收件箱持久化存储（data/inbox/items.json）
#
# 设计定位：
#   - 灵动岛只承接最高优先级的单条“Needs you / Approval”前哨交互；
#   - 收件箱承担全量队列、跨项目溯源、历史归档与复杂决策（选项 + 自定义回复）。
#   - 线程安全 + 原子写盘（.tmp + os.replace），并保护 needs_you 条目不被容量上限误删。
# =====================================================

from __future__ import annotations

import copy
import json
import os
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INBOX_FILE = _PROJECT_ROOT / "data" / "inbox" / "items.json"

_PRIORITY_WEIGHT = {"high": 0, "normal": 1, "low": 2}
_KIND_WEIGHT = {"approval": 0, "action": 1, "decision": 2, "task": 3, "error": 4, "mention": 5, "result": 6}
_STATUS_WEIGHT = {"needs_you": 0, "in_progress": 1, "unread": 2, "done": 3, "archived": 4}


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _atomic_write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


class InboxStore:
    """线程安全的收件箱持久化仓库。"""

    def __init__(self, storage_path: Path | None = None, max_items: int = 200):
        self.storage_path = Path(storage_path) if storage_path else DEFAULT_INBOX_FILE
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
        if isinstance(raw, dict) and isinstance(raw.get("items"), list):
            items = raw["items"]
        elif isinstance(raw, list):
            items = raw
        else:
            return []
        valid: list[dict[str, Any]] = []
        for item in items:
            if isinstance(item, dict) and item.get("id"):
                item.setdefault("timeline", [])
                item.setdefault("failed", False)
                valid.append(item)
        return valid

    def _save_locked(self) -> None:
        _atomic_write_json(self.storage_path, {"items": self._items})

    def _trim_locked(self) -> None:
        if len(self._items) <= self.max_items:
            return
        # 优先淘汰最旧的 archived，再淘汰 done，再淘汰 unread；尽量保留 needs_you 与 in_progress
        for target_status in ("archived", "done", "unread"):
            while len(self._items) > self.max_items:
                candidates = [
                    (idx, item.get("updated_at") or "")
                    for idx, item in enumerate(self._items)
                    if item.get("status") == target_status
                ]
                if not candidates:
                    break
                oldest_idx = min(candidates, key=lambda pair: pair[1])[0]
                self._items.pop(oldest_idx)
        while len(self._items) > self.max_items:
            self._items.pop()

    def _compute_counts_locked(self) -> dict[str, int]:
        needs_you = sum(1 for it in self._items if it.get("status") == "needs_you")
        in_progress = sum(1 for it in self._items if it.get("status") == "in_progress")
        unread = sum(1 for it in self._items if it.get("status") == "unread")
        done = sum(1 for it in self._items if it.get("status") == "done")
        archived = sum(1 for it in self._items if it.get("status") == "archived")
        return {
            "total": len(self._items),
            "needs_you": needs_you,
            "in_progress": in_progress,
            "unread": unread,
            "done": done,
            "archived": archived,
            "badge": needs_you + unread,
        }

    @staticmethod
    def _sort_key(item: dict[str, Any]) -> tuple[int, int, int, str]:
        status = str(item.get("status") or "unread")
        kind = str(item.get("kind") or "result")
        prio = str(item.get("priority") or "normal")
        # 列表整体把 needs_you 置顶，needs_you 内部 approval 最优先，其余按时间倒序
        status_rank = 0 if status == "needs_you" else (1 if status == "unread" else 2)
        kind_rank = _KIND_WEIGHT.get(kind, 9) if status == "needs_you" else 0
        prio_rank = _PRIORITY_WEIGHT.get(prio, 1) if status == "needs_you" else 1
        # 字符串时间戳倒序：先做常规排序后在外部按 updated_at 区分，下面通过双阶段排序保证精确倒序
        return (status_rank, kind_rank, prio_rank, str(item.get("updated_at") or ""))

    def _sorted_copy(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        # 先按 updated_at 倒序，再按 needs_you 优先级稳定排序
        by_time = sorted(items, key=lambda x: str(x.get("updated_at") or ""), reverse=True)
        return sorted(
            by_time,
            key=lambda x: (
                _STATUS_WEIGHT.get(str(x.get("status") or "unread"), 9),
                _KIND_WEIGHT.get(str(x.get("kind") or "result"), 9) if x.get("status") == "needs_you" else 0,
                _PRIORITY_WEIGHT.get(str(x.get("priority") or "normal"), 1) if x.get("status") == "needs_you" else 0,
            ),
        )

    def list_items(
        self,
        *,
        status: str | None = None,
        kind: str | None = None,
        project_id: str | None = None,
        parent_session_id: str | None = None,
    ) -> tuple[list[dict[str, Any]], dict[str, int]]:
        with self._lock:
            counts = self._compute_counts_locked()
            matched: list[dict[str, Any]] = []
            for item in self._items:
                if status and status != "all":
                    if status == "active":
                        if item.get("status") not in ("needs_you", "in_progress"):
                            continue
                    elif item.get("status") != status:
                        continue
                if kind and kind != "all" and item.get("kind") != kind:
                    continue
                if parent_session_id and item.get("parent_session_id") != parent_session_id:
                    continue
                if project_id:
                    if project_id == "__personal__":
                        if item.get("project_id"):
                            continue
                    elif item.get("project_id") != project_id:
                        continue
                matched.append(copy.deepcopy(item))
            return self._sorted_copy(matched), counts

    def get_item(self, item_id: str) -> dict[str, Any] | None:
        with self._lock:
            for item in self._items:
                if item.get("id") == item_id:
                    return copy.deepcopy(item)
            return None

    def find_by_approval_id(self, approval_id: str) -> dict[str, Any] | None:
        with self._lock:
            for item in self._items:
                if item.get("approval_id") == approval_id:
                    return copy.deepcopy(item)
            return None

    @staticmethod
    def _normalize_options(options: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
        normalized: list[dict[str, Any]] = []
        for idx, opt in enumerate(options or []):
            if not isinstance(opt, dict):
                continue
            label = str(opt.get("label") or "").strip()
            if not label:
                continue
            opt_id = str(opt.get("id") or f"opt-{idx + 1}").strip()
            style = str(opt.get("style") or "default")
            if style not in ("primary", "danger", "default"):
                style = "default"
            normalized.append(
                {
                    "id": opt_id,
                    "label": label,
                    "style": style,
                    "recommended": bool(opt.get("recommended", False)),
                }
            )
        return normalized

    def create_item(
        self,
        *,
        kind: str = "decision",
        status: str | None = None,
        priority: str = "normal",
        title: str,
        body: str = "",
        bot_id: str | None = None,
        bot_name: str | None = None,
        project_id: str | None = None,
        project_name: str | None = None,
        session_id: str | None = None,
        group_id: str | None = None,
        parent_session_id: str | None = None,
        dispatched_by_bot_id: str | None = None,
        dispatched_by_bot_name: str | None = None,
        proposal_id: str | None = None,
        task_phase_label: str | None = None,
        failed: bool = False,
        approval_id: str | None = None,
        tool_name: str | None = None,
        tool_args: dict[str, Any] | None = None,
        options: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        now = _utc_now()
        resolved_status = status or (
            "in_progress"
            if kind == "task"
            else ("needs_you" if kind in ("approval", "action", "decision") else "unread")
        )
        normalized_options = self._normalize_options(options)
        first_actor = "bot" if bot_id else "system"
        first_actor_name = dispatched_by_bot_name or bot_name or bot_id or "系统"
        first_text = body.strip() or title.strip()

        record: dict[str, Any] = {
            "id": f"inb-{uuid.uuid4().hex[:10]}",
            "kind": kind,
            "status": resolved_status,
            "priority": priority,
            "title": title.strip(),
            "body": body.strip(),
            "bot_id": bot_id,
            "bot_name": bot_name,
            "project_id": project_id,
            "project_name": project_name,
            "session_id": session_id,
            "group_id": group_id,
            "parent_session_id": parent_session_id,
            "dispatched_by_bot_id": dispatched_by_bot_id,
            "dispatched_by_bot_name": dispatched_by_bot_name,
            "proposal_id": proposal_id,
            "previous_status": None,
            "task_phase_label": task_phase_label,
            "failed": bool(failed),
            "approval_id": approval_id,
            "tool_name": tool_name,
            "tool_args": dict(tool_args) if isinstance(tool_args, dict) else {},
            "options": normalized_options,
            "resolution": None,
            "timeline": [
                {
                    "id": f"tl-{uuid.uuid4().hex[:8]}",
                    "actor": first_actor,
                    "actor_name": first_actor_name,
                    "text": first_text,
                    "status_after": resolved_status,
                    "created_at": now,
                }
            ],
            "created_at": now,
            "updated_at": now,
        }

        with self._lock:
            self._items.insert(0, record)
            self._trim_locked()
            self._save_locked()
            return copy.deepcopy(record)

    def update_status(self, item_id: str, status: str) -> dict[str, Any] | None:
        with self._lock:
            for item in self._items:
                if item.get("id") == item_id:
                    prev = item.get("status")
                    if status == "archived" and prev != "archived":
                        item["previous_status"] = prev
                    elif status != "archived":
                        item["previous_status"] = None
                    item["status"] = status
                    item["updated_at"] = _utc_now()
                    self._save_locked()
                    return copy.deepcopy(item)
            return None

    def unarchive_item(self, item_id: str) -> dict[str, Any] | None:
        with self._lock:
            for item in self._items:
                if item.get("id") != item_id:
                    continue
                prev = item.get("previous_status")
                restored = prev if prev in ("needs_you", "in_progress", "unread", "done") else "done"
                item["status"] = restored
                item["previous_status"] = None
                item["updated_at"] = _utc_now()
                self._save_locked()
                return copy.deepcopy(item)
            return None

    def mark_all_read(self) -> int:
        changed = 0
        now = _utc_now()
        with self._lock:
            for item in self._items:
                if item.get("status") == "unread":
                    item["status"] = "done"
                    item["updated_at"] = now
                    changed += 1
            if changed:
                self._save_locked()
        return changed

    def resolve_item(
        self,
        item_id: str,
        *,
        option_id: str | None = None,
        decision: str | None = None,
        reply_text: str = "",
        mark_done: bool = True,
        next_status: str | None = None,
        actor_name: str = "主人",
    ) -> dict[str, Any] | None:
        now = _utc_now()
        with self._lock:
            for item in self._items:
                if item.get("id") != item_id:
                    continue
                opt_label: str | None = None
                if option_id:
                    for opt in item.get("options") or []:
                        if opt.get("id") == option_id:
                            opt_label = str(opt.get("label") or "")
                            break
                if not opt_label and decision:
                    opt_label = "已批准" if decision == "approved" else "已拒绝"
                item["resolution"] = {
                    "option_id": option_id,
                    "option_label": opt_label,
                    "decision": decision,
                    "reply_text": reply_text.strip(),
                    "resolved_at": now,
                }
                if next_status is not None:
                    item["status"] = next_status
                elif mark_done:
                    item["status"] = "done"
                item.setdefault("timeline", [])
                summary_parts = [p for p in [opt_label, reply_text.strip()] if p]
                item["timeline"].append(
                    {
                        "id": f"tl-{uuid.uuid4().hex[:8]}",
                        "actor": "owner",
                        "actor_name": actor_name,
                        "text": " · ".join(summary_parts) if summary_parts else "已确认",
                        "status_after": item.get("status"),
                        "created_at": now,
                    }
                )
                item["updated_at"] = now
                self._save_locked()
                return copy.deepcopy(item)
            return None

    def append_timeline_entry(
        self,
        item_id: str,
        *,
        actor: str,
        actor_name: str,
        text: str,
        status_after: str | None = None,
        options: list[dict[str, Any]] | None = None,
        title: str | None = None,
        body: str | None = None,
        kind: str | None = None,
        task_phase_label: str | None = None,
        failed: bool | None = None,
    ) -> dict[str, Any] | None:
        now = _utc_now()
        with self._lock:
            for item in self._items:
                if item.get("id") != item_id:
                    continue
                if title is not None and title.strip():
                    item["title"] = title.strip()
                if body is not None:
                    item["body"] = body.strip()
                if kind is not None:
                    item["kind"] = kind
                if task_phase_label is not None:
                    item["task_phase_label"] = task_phase_label
                if failed is not None:
                    item["failed"] = bool(failed)
                if options is not None:
                    item["options"] = self._normalize_options(options)
                if status_after is not None:
                    item["status"] = status_after
                    if status_after == "needs_you":
                        item["resolution"] = None
                item.setdefault("timeline", [])
                item["timeline"].append(
                    {
                        "id": f"tl-{uuid.uuid4().hex[:8]}",
                        "actor": actor,
                        "actor_name": actor_name,
                        "text": text.strip() or (title.strip() if title else "状态更新"),
                        "status_after": status_after or item.get("status"),
                        "created_at": now,
                    }
                )
                item["updated_at"] = now
                self._save_locked()
                return copy.deepcopy(item)
            return None

    def sync_approval_resolved(
        self,
        approval_id: str,
        decision: str,
        reason: str = "",
    ) -> dict[str, Any] | None:
        now = _utc_now()
        with self._lock:
            for item in self._items:
                if item.get("approval_id") != approval_id:
                    continue
                if item.get("status") == "needs_you":
                    norm_decision = decision if decision in ("approved", "rejected") else None
                    opt_label = (
                        "允许执行"
                        if decision == "approved"
                        else ("审批超时自动取消" if decision == "timeout" else "已拒绝")
                    )
                    item["resolution"] = {
                        "option_id": norm_decision,
                        "option_label": opt_label,
                        "decision": norm_decision,
                        "reply_text": reason.strip(),
                        "resolved_at": now,
                    }
                    item["status"] = "done"
                    item["updated_at"] = now
                    self._save_locked()
                return copy.deepcopy(item)
            return None

    def delete_item(self, item_id: str) -> bool:
        with self._lock:
            before = len(self._items)
            self._items = [it for it in self._items if it.get("id") != item_id]
            if len(self._items) == before:
                return False
            self._save_locked()
            return True
