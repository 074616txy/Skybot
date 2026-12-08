# app/groups/store.py
# =====================================================
# P2 群聊持久化存储：data/groups/{group_id}.json
#
# 设计要点（延续 SessionStore / BotStore 工程约定）：
#   1. group_id 白名单正则校验，杜绝目录穿越；
#   2. 临时文件 + os.replace 原子写，防止半截 JSON；
#   3. 首次启动无群聊时自动种子化 1 个默认主群聊 "team-main"（member_ids=[] 表示自动纳入全部已启用 Bot）。
# =====================================================

from __future__ import annotations

import json
import logging
import os
import re
import tempfile
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

from app.projects.store import DEFAULT_PROJECT_ID

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_GROUPS_DIR = _PROJECT_ROOT / "data" / "groups"
DEFAULT_GROUP_ID = "team-main"

_GROUP_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _slugify_group_id(name: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9_-]+", "-", name.strip().lower()).strip("-_")
    if slug and _GROUP_ID_PATTERN.match(slug):
        return slug[:48]
    return f"grp-{uuid.uuid4().hex[:6]}"


def _derive_last_preview(messages: list[dict[str, Any]], max_len: int = 80) -> str | None:
    for msg in reversed(messages):
        if not isinstance(msg, dict):
            continue
        raw_text = str(msg.get("text") or "").strip()
        if not raw_text and msg.get("kind") == "handoff":
            from_bot = str(msg.get("from_bot") or "").strip()
            to_bot = str(msg.get("to_bot") or "").strip()
            task = str(msg.get("task") or "").strip()
            if from_bot or to_bot or task:
                raw_text = f"{from_bot} → {to_bot}: {task}".strip()
        text = " ".join(raw_text.split()).strip()
        if text:
            return text[:max_len] + ("…" if len(text) > max_len else "")
    return None


class GroupStoreError(Exception):
    """群聊存储层异常基类。"""


class InvalidGroupIdError(GroupStoreError):
    """非法 group_id。"""


class GroupNotFoundError(GroupStoreError):
    """群聊不存在。"""


class GroupAlreadyExistsError(GroupStoreError):
    """群聊 ID 已存在。"""


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_name: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(path.parent),
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp:
            json.dump(payload, tmp, ensure_ascii=False, indent=2)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp_name = tmp.name

        for attempt in range(5):
            try:
                os.replace(tmp_name, path)
                tmp_name = None
                return
            except PermissionError:
                if attempt == 4:
                    raise
                time.sleep(0.02 * (attempt + 1))
    finally:
        if tmp_name and os.path.exists(tmp_name):
            try:
                os.remove(tmp_name)
            except OSError:
                pass


class GroupStore:
    def __init__(self, base_dir: str | os.PathLike | None = None):
        self.base_dir = Path(base_dir) if base_dir is not None else DEFAULT_GROUPS_DIR
        self._locks: dict[str, threading.Lock] = {}
        self._locks_guard = threading.Lock()
        self._global_lock = threading.Lock()

    def _lock_for(self, group_id: str) -> threading.Lock:
        with self._locks_guard:
            lock = self._locks.get(group_id)
            if lock is None:
                lock = threading.Lock()
                self._locks[group_id] = lock
            return lock

    def validate_group_id(self, group_id: str) -> str:
        if not isinstance(group_id, str) or not _GROUP_ID_PATTERN.match(group_id):
            raise InvalidGroupIdError(f"非法的 group_id：{group_id!r}")
        return group_id

    def _path_for(self, group_id: str) -> Path:
        clean_id = self.validate_group_id(group_id)
        target = self.base_dir / f"{clean_id}.json"
        parent_abs = os.path.dirname(os.path.abspath(str(target)))
        base_abs = os.path.abspath(str(self.base_dir))
        if os.path.normcase(parent_abs) != os.path.normcase(base_abs):
            raise InvalidGroupIdError(f"group_id 越界：{group_id!r}")
        return target

    def _read_unlocked(self, group_id: str) -> dict[str, Any] | None:
        path = self._path_for(group_id)
        if not path.is_file():
            return None
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as e:
            logger.warning(f"[GroupStore] 读取 {path} 失败：{e}")
            return None
        if not isinstance(data, dict):
            return None
        now = _utc_now()
        messages = data.get("messages") if isinstance(data.get("messages"), list) else []
        member_ids = [
            str(mid).strip()
            for mid in (data.get("member_ids") if isinstance(data.get("member_ids"), list) else [])
            if str(mid).strip()
        ]
        raw_project_id = data.get("project_id")
        project_id = (
            str(raw_project_id).strip()
            if isinstance(raw_project_id, str) and raw_project_id.strip()
            else DEFAULT_PROJECT_ID
        )
        raw_leader_id = data.get("leader_id")
        leader_id = (
            str(raw_leader_id).strip()
            if isinstance(raw_leader_id, str) and raw_leader_id.strip()
            else None
        )
        if member_ids and (not leader_id or leader_id not in member_ids):
            leader_id = member_ids[0]
        return {
            "id": group_id,
            "name": str(data.get("name") or group_id),
            "project_id": project_id,
            "member_ids": member_ids,
            "leader_id": leader_id,
            "messages": messages,
            "message_count": len(messages),
            "last_message_preview": _derive_last_preview(messages),
            "created_at": str(data.get("created_at") or now),
            "updated_at": str(data.get("updated_at") or now),
        }

    def _scan_ids(self) -> list[str]:
        if not self.base_dir.is_dir():
            return []
        ids: list[str] = []
        for path in sorted(self.base_dir.glob("*.json"), key=lambda p: p.name.lower()):
            if _GROUP_ID_PATTERN.match(path.stem):
                ids.append(path.stem)
        return ids

    def ensure_default_group(self) -> None:
        with self._global_lock:
            if self._scan_ids():
                return
            now = _utc_now()
            payload = {
                "id": DEFAULT_GROUP_ID,
                "name": "团队主群聊",
                "project_id": DEFAULT_PROJECT_ID,
                "member_ids": [],  # 空数组 = 自动纳入所有已启用 Bot
                "leader_id": None,
                "messages": [],
                "created_at": now,
                "updated_at": now,
            }
            with self._lock_for(DEFAULT_GROUP_ID):
                _atomic_write_json(self._path_for(DEFAULT_GROUP_ID), payload)

    def list_groups(self, project_id: str | None = None) -> list[dict[str, Any]]:
        self.ensure_default_group()
        items: list[dict[str, Any]] = []
        for gid in self._scan_ids():
            with self._lock_for(gid):
                detail = self._read_unlocked(gid)
            if detail is not None:
                if project_id and detail["project_id"] != project_id:
                    continue
                items.append(
                    {
                        "id": detail["id"],
                        "name": detail["name"],
                        "project_id": detail["project_id"],
                        "member_ids": detail["member_ids"],
                        "leader_id": detail.get("leader_id"),
                        "message_count": detail["message_count"],
                        "last_message_preview": detail.get("last_message_preview"),
                        "created_at": detail["created_at"],
                        "updated_at": detail["updated_at"],
                    }
                )
        # 默认主群聊排在最前，其余按创建时间排序
        items.sort(key=lambda g: (g["id"] != DEFAULT_GROUP_ID, g["created_at"], g["id"]))
        return items

    def get_group(self, group_id: str) -> dict[str, Any] | None:
        self.validate_group_id(group_id)
        if group_id == DEFAULT_GROUP_ID:
            self.ensure_default_group()
        with self._lock_for(group_id):
            return self._read_unlocked(group_id)

    def create_group(self, data: dict[str, Any]) -> dict[str, Any]:
        name = str(data.get("name") or "").strip()
        if not name:
            raise ValueError("群聊名称不能为空")

        raw_id = data.get("id")
        if raw_id is not None and str(raw_id).strip():
            group_id = self.validate_group_id(str(raw_id).strip())
        else:
            candidate = _slugify_group_id(name)
            group_id = candidate
            while (self.base_dir / f"{group_id}.json").exists():
                group_id = f"{candidate[:40]}-{uuid.uuid4().hex[:4]}"

        path = self._path_for(group_id)
        with self._global_lock:
            if path.exists():
                raise GroupAlreadyExistsError(f"群聊 {group_id!r} 已存在")
            now = _utc_now()
            member_ids = [
                str(mid).strip()
                for mid in (data.get("member_ids") or [])
                if str(mid).strip()
            ]
            raw_project_id = data.get("project_id")
            project_id = (
                str(raw_project_id).strip()
                if isinstance(raw_project_id, str) and raw_project_id.strip()
                else DEFAULT_PROJECT_ID
            )
            raw_leader_id = data.get("leader_id")
            leader_id = (
                str(raw_leader_id).strip()
                if isinstance(raw_leader_id, str) and raw_leader_id.strip()
                else None
            )
            if member_ids and (not leader_id or leader_id not in member_ids):
                leader_id = member_ids[0]
            payload = {
                "id": group_id,
                "name": name,
                "project_id": project_id,
                "member_ids": member_ids,
                "leader_id": leader_id,
                "messages": [],
                "created_at": now,
                "updated_at": now,
            }
            with self._lock_for(group_id):
                _atomic_write_json(path, payload)
                return self._read_unlocked(group_id) or payload

    def update_group(self, group_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        path = self._path_for(group_id)
        with self._lock_for(group_id):
            current = self._read_unlocked(group_id)
            if current is None:
                raise GroupNotFoundError(f"群聊 {group_id!r} 不存在")
            if "name" in patch and patch["name"] is not None:
                new_name = str(patch["name"]).strip()
                if not new_name:
                    raise ValueError("群聊名称不能为空")
                current["name"] = new_name
            if "member_ids" in patch and patch["member_ids"] is not None:
                current["member_ids"] = [
                    str(mid).strip() for mid in patch["member_ids"] if str(mid).strip()
                ]
            if "project_id" in patch and patch["project_id"] is not None:
                new_pid = str(patch["project_id"]).strip()
                if new_pid:
                    current["project_id"] = new_pid
            if "leader_id" in patch:
                raw_lid = patch["leader_id"]
                current["leader_id"] = (
                    str(raw_lid).strip()
                    if isinstance(raw_lid, str) and raw_lid.strip()
                    else None
                )
            if current["member_ids"] and (
                not current.get("leader_id") or current["leader_id"] not in current["member_ids"]
            ):
                current["leader_id"] = current["member_ids"][0]
            current["updated_at"] = _utc_now()
            payload = {
                "id": current["id"],
                "name": current["name"],
                "project_id": current["project_id"],
                "member_ids": current["member_ids"],
                "leader_id": current.get("leader_id"),
                "messages": current["messages"],
                "created_at": current["created_at"],
                "updated_at": current["updated_at"],
            }
            _atomic_write_json(path, payload)
            return self._read_unlocked(group_id) or current

    def append_messages(self, group_id: str, records: list[dict[str, Any]]) -> dict[str, Any]:
        if not records:
            detail = self.get_group(group_id)
            if detail is None:
                raise GroupNotFoundError(f"群聊 {group_id!r} 不存在")
            return detail
        path = self._path_for(group_id)
        with self._lock_for(group_id):
            current = self._read_unlocked(group_id)
            if current is None:
                raise GroupNotFoundError(f"群聊 {group_id!r} 不存在")
            messages = list(current["messages"]) + list(records)
            # 最多保留最近 200 条群聊记录，防止单个 JSON 无限膨胀
            if len(messages) > 200:
                messages = messages[-200:]
            now = _utc_now()
            payload = {
                "id": current["id"],
                "name": current["name"],
                "project_id": current["project_id"],
                "member_ids": current["member_ids"],
                "leader_id": current.get("leader_id"),
                "messages": messages,
                "created_at": current["created_at"],
                "updated_at": now,
            }
            _atomic_write_json(path, payload)
            return self._read_unlocked(group_id) or current

    def clear_messages(self, group_id: str) -> dict[str, Any]:
        path = self._path_for(group_id)
        with self._lock_for(group_id):
            current = self._read_unlocked(group_id)
            if current is None:
                raise GroupNotFoundError(f"群聊 {group_id!r} 不存在")
            now = _utc_now()
            payload = {
                "id": current["id"],
                "name": current["name"],
                "project_id": current["project_id"],
                "member_ids": current["member_ids"],
                "leader_id": current.get("leader_id"),
                "messages": [],
                "created_at": current["created_at"],
                "updated_at": now,
            }
            _atomic_write_json(path, payload)
            return self._read_unlocked(group_id) or current

    def delete_group(self, group_id: str) -> bool:
        path = self._path_for(group_id)
        with self._lock_for(group_id):
            if not path.exists():
                raise GroupNotFoundError(f"群聊 {group_id!r} 不存在")
            path.unlink()
            return True
