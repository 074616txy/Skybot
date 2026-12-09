# app/groups/store.py
# =====================================================
# P2 群聊持久化存储（DS-1：按项目物理隔离 data/projects/{project_id}/groups/{group_id}.json）
#
# 设计要点（延续 SessionStore / BotStore 工程约定）：
#   1. group_id & project_id 双白名单正则校验 + os.path.abspath 围栏，杜绝目录穿越；
#   2. 临时文件 + os.replace 原子写，防止半截 JSON；
#   3. 幂等兼容迁移：旧版 data/groups/{group_id}.json 自动迁入所属项目的 groups/ 目录；
#   4. 首次启动无群聊时自动种子化 1 个默认主群聊 "team-main"（归属 DEFAULT_PROJECT_ID）。
# =====================================================

from __future__ import annotations

import json
import logging
import os
import re
import shutil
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
DEFAULT_PROJECTS_DATA_DIR = _PROJECT_ROOT / "data" / "projects"
DEFAULT_GROUP_ID = "team-main"

_GROUP_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
_PROJECT_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")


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
    def __init__(
        self,
        base_dir: str | os.PathLike | None = None,
        *,
        projects_dir: str | os.PathLike | None = None,
        legacy_dir: str | os.PathLike | None = None,
    ):
        if base_dir is not None:
            self.base_dir = Path(base_dir)
            self.projects_dir = (
                Path(projects_dir)
                if projects_dir is not None
                else (self.base_dir.parent / "projects")
            )
            self.legacy_dir = Path(legacy_dir) if legacy_dir is not None else self.base_dir
        else:
            self.legacy_dir = Path(legacy_dir) if legacy_dir is not None else DEFAULT_GROUPS_DIR
            self.base_dir = self.legacy_dir
            self.projects_dir = (
                Path(projects_dir)
                if projects_dir is not None
                else DEFAULT_PROJECTS_DATA_DIR
            )

        self._locks: dict[str, threading.Lock] = {}
        self._locks_guard = threading.Lock()
        self._global_lock = threading.Lock()
        self._migrated = False
        self.migrate_legacy_groups()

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

    def validate_project_id(self, project_id: str) -> str:
        if not isinstance(project_id, str) or not _PROJECT_ID_PATTERN.match(project_id):
            raise InvalidGroupIdError(f"非法的 project_id：{project_id!r}")
        return project_id

    def _groups_dir_for_project(self, project_id: str) -> Path:
        clean_pid = self.validate_project_id(project_id)
        return self.projects_dir / clean_pid / "groups"

    def _path_for(self, group_id: str, project_id: str = DEFAULT_PROJECT_ID) -> Path:
        clean_id = self.validate_group_id(group_id)
        groups_dir = self._groups_dir_for_project(project_id)
        target = groups_dir / f"{clean_id}.json"
        parent_abs = os.path.abspath(str(target.parent))
        base_abs = os.path.abspath(str(groups_dir))
        if os.path.normcase(parent_abs) != os.path.normcase(base_abs):
            raise InvalidGroupIdError(f"group_id 越界：{group_id!r}")
        return target

    def migrate_legacy_groups(self) -> list[str]:
        """幂等迁移旧版 data/groups/{group_id}.json -> data/projects/{project_id}/groups/{group_id}.json。"""
        if self.legacy_dir is None or not self.legacy_dir.is_dir():
            self._migrated = True
            return []
        legacy_abs = os.path.abspath(str(self.legacy_dir))
        projects_abs = os.path.abspath(str(self.projects_dir))
        if os.path.normcase(legacy_abs) == os.path.normcase(projects_abs):
            self._migrated = True
            return []

        migrated: list[str] = []
        with self._global_lock:
            for src in sorted(self.legacy_dir.glob("*.json"), key=lambda p: p.name.lower()):
                if not src.is_file() or not _GROUP_ID_PATTERN.match(src.stem):
                    continue
                try:
                    data = json.loads(src.read_text(encoding="utf-8"))
                except (OSError, json.JSONDecodeError):
                    continue
                if not isinstance(data, dict):
                    continue
                gid = str(data.get("id") or src.stem).strip()
                if not _GROUP_ID_PATTERN.match(gid):
                    continue
                raw_pid = str(data.get("project_id") or DEFAULT_PROJECT_ID).strip() or DEFAULT_PROJECT_ID
                if not _PROJECT_ID_PATTERN.match(raw_pid):
                    raw_pid = DEFAULT_PROJECT_ID
                dest = self._path_for(gid, project_id=raw_pid)
                if dest.exists():
                    continue
                dest.parent.mkdir(parents=True, exist_ok=True)
                try:
                    shutil.move(str(src), str(dest))
                except OSError:
                    shutil.copy2(str(src), str(dest))
                    try:
                        src.unlink()
                    except OSError:
                        pass
                migrated.append(gid)
            self._migrated = True
        if migrated:
            logger.info(f"[GroupStore] 已平滑迁移存量群聊到 {self.projects_dir}: {migrated}")
        return migrated

    def iter_group_files(self, project_id: str | None = None) -> list[Path]:
        if not self._migrated:
            self.migrate_legacy_groups()
        if project_id:
            grp_dir = self._groups_dir_for_project(project_id)
            if not grp_dir.is_dir():
                return []
            return [
                p
                for p in sorted(grp_dir.glob("*.json"), key=lambda item: item.name.lower())
                if p.is_file() and _GROUP_ID_PATTERN.match(p.stem)
            ]
        if not self.projects_dir.is_dir():
            return []
        files: list[Path] = []
        for proj_dir in sorted(self.projects_dir.iterdir(), key=lambda p: p.name.lower()):
            if not proj_dir.is_dir() or not _PROJECT_ID_PATTERN.match(proj_dir.name):
                continue
            grp_dir = proj_dir / "groups"
            if not grp_dir.is_dir():
                continue
            for p in sorted(grp_dir.glob("*.json"), key=lambda item: item.name.lower()):
                if p.is_file() and _GROUP_ID_PATTERN.match(p.stem):
                    files.append(p)
        return files

    def _find_group_path(self, group_id: str, *, project_id: str | None = None) -> Path | None:
        clean_id = self.validate_group_id(group_id)
        if not self._migrated:
            self.migrate_legacy_groups()
        if project_id:
            candidate = self._path_for(clean_id, project_id=project_id)
            return candidate if candidate.is_file() else None
        for path in self.iter_group_files():
            if path.stem == clean_id:
                return path
        return None

    def _read_unlocked(
        self,
        group_id: str,
        *,
        project_id: str | None = None,
    ) -> dict[str, Any] | None:
        path = self._find_group_path(group_id, project_id=project_id)
        if path is None or not path.is_file():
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
        inferred_pid = path.parent.parent.name if path.parent.name == "groups" else DEFAULT_PROJECT_ID
        raw_project_id = data.get("project_id")
        eff_pid = (
            str(raw_project_id).strip()
            if isinstance(raw_project_id, str) and raw_project_id.strip()
            else inferred_pid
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
            "project_id": eff_pid,
            "member_ids": member_ids,
            "leader_id": leader_id,
            "messages": messages,
            "message_count": len(messages),
            "last_message_preview": _derive_last_preview(messages),
            "created_at": str(data.get("created_at") or now),
            "updated_at": str(data.get("updated_at") or now),
        }

    def _scan_ids(self, project_id: str | None = None) -> list[str]:
        seen: list[str] = []
        seen_set: set[str] = set()
        for path in self.iter_group_files(project_id=project_id):
            if path.stem not in seen_set:
                seen_set.add(path.stem)
                seen.append(path.stem)
        return seen

    def ensure_default_group(self) -> None:
        if not self._migrated:
            self.migrate_legacy_groups()
        with self._global_lock:
            if self._scan_ids():
                return
            now = _utc_now()
            payload = {
                "id": DEFAULT_GROUP_ID,
                "name": "团队主群聊",
                "project_id": DEFAULT_PROJECT_ID,
                "member_ids": [],  # 空数组 = 自动纳入成员
                "leader_id": None,
                "messages": [],
                "created_at": now,
                "updated_at": now,
            }
            with self._lock_for(DEFAULT_GROUP_ID):
                _atomic_write_json(self._path_for(DEFAULT_GROUP_ID, project_id=DEFAULT_PROJECT_ID), payload)

    def list_groups(self, project_id: str | None = None) -> list[dict[str, Any]]:
        self.ensure_default_group()
        items: list[dict[str, Any]] = []
        for path in self.iter_group_files(project_id=project_id):
            gid = path.stem
            with self._lock_for(gid):
                detail = self._read_unlocked(gid, project_id=project_id)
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

    def get_group(self, group_id: str, *, project_id: str | None = None) -> dict[str, Any] | None:
        self.validate_group_id(group_id)
        if group_id == DEFAULT_GROUP_ID and (not project_id or project_id == DEFAULT_PROJECT_ID):
            self.ensure_default_group()
        with self._lock_for(group_id):
            return self._read_unlocked(group_id, project_id=project_id)

    def create_group(self, data: dict[str, Any]) -> dict[str, Any]:
        name = str(data.get("name") or "").strip()
        if not name:
            raise ValueError("群聊名称不能为空")

        raw_project_id = data.get("project_id")
        project_id = (
            self.validate_project_id(str(raw_project_id).strip())
            if isinstance(raw_project_id, str) and raw_project_id.strip()
            else DEFAULT_PROJECT_ID
        )

        raw_id = data.get("id")
        if raw_id is not None and str(raw_id).strip():
            group_id = self.validate_group_id(str(raw_id).strip())
        else:
            candidate = _slugify_group_id(name)
            group_id = candidate
            while self._find_group_path(group_id) is not None:
                group_id = f"{candidate[:40]}-{uuid.uuid4().hex[:4]}"

        path = self._path_for(group_id, project_id=project_id)
        with self._global_lock:
            if self._find_group_path(group_id) is not None or path.exists():
                raise GroupAlreadyExistsError(f"群聊 {group_id!r} 已存在")
            now = _utc_now()
            member_ids = [
                str(mid).strip()
                for mid in (data.get("member_ids") or [])
                if str(mid).strip()
            ]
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
                return self._read_unlocked(group_id, project_id=project_id) or payload

    def update_group(self, group_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock_for(group_id):
            old_path = self._find_group_path(group_id)
            current = self._read_unlocked(group_id)
            if current is None or old_path is None:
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
                new_pid = self.validate_project_id(str(patch["project_id"]).strip())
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
            new_path = self._path_for(group_id, project_id=current["project_id"])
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
            _atomic_write_json(new_path, payload)
            if os.path.normcase(os.path.abspath(str(old_path))) != os.path.normcase(os.path.abspath(str(new_path))):
                try:
                    old_path.unlink()
                except OSError:
                    pass
            return self._read_unlocked(group_id, project_id=current["project_id"]) or current

    def append_messages(self, group_id: str, records: list[dict[str, Any]]) -> dict[str, Any]:
        if not records:
            detail = self.get_group(group_id)
            if detail is None:
                raise GroupNotFoundError(f"群聊 {group_id!r} 不存在")
            return detail
        with self._lock_for(group_id):
            path = self._find_group_path(group_id)
            current = self._read_unlocked(group_id)
            if current is None or path is None:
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
            return self._read_unlocked(group_id, project_id=current["project_id"]) or current

    def clear_messages(self, group_id: str) -> dict[str, Any]:
        with self._lock_for(group_id):
            path = self._find_group_path(group_id)
            current = self._read_unlocked(group_id)
            if current is None or path is None:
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
            return self._read_unlocked(group_id, project_id=current["project_id"]) or current

    def delete_group(self, group_id: str) -> bool:
        with self._lock_for(group_id):
            path = self._find_group_path(group_id)
            if path is None or not path.exists():
                raise GroupNotFoundError(f"群聊 {group_id!r} 不存在")
            path.unlink()
            return True
