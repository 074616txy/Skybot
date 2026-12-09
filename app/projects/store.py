# app/projects/store.py
# =====================================================
# 「由项目管理 Bot」核心存储：data/projects/{project_id}.json
#
# 为什么需要 ProjectStore？
#   Orca 原生把项目仓库当成“交接棒”转移给单个 Bot 管理；
#   Skybot 采用“以项目为中心（Project-Centric）”模型：
#     · 顶部团队成员是全局 Bot 池，点击进入 Bot 自己的主聊天（project_id=None）；
#     · 下方项目空间管理多个独立项目，每个项目下可自由拉 Bot 建群聊、建项目单聊，
#       通过 project_id 与每个 Bot 的个人主聊天物理隔离。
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

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PROJECTS_DIR = _PROJECT_ROOT / "data" / "projects"
DEFAULT_PROJECT_ID = "skybot-workspace"

_PROJECT_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
VALID_PERMISSION_LEVELS = ("own", "ask", "accept-edits", "auto", "full-access")
DEFAULT_PERMISSION_LEVEL = "accept-edits"


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _slugify_project_id(name: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9_-]+", "-", name.strip().lower()).strip("-_")
    if slug and _PROJECT_ID_PATTERN.match(slug):
        return slug[:48]
    return f"proj-{uuid.uuid4().hex[:6]}"


class ProjectStoreError(Exception):
    """项目存储层异常基类。"""


class InvalidProjectIdError(ProjectStoreError):
    """非法 project_id。"""


class ProjectNotFoundError(ProjectStoreError):
    """项目不存在。"""


class ProjectAlreadyExistsError(ProjectStoreError):
    """项目 ID 已存在。"""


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


class ProjectStore:
    def __init__(self, base_dir: str | os.PathLike | None = None):
        self.base_dir = Path(base_dir) if base_dir is not None else DEFAULT_PROJECTS_DIR
        self._locks: dict[str, threading.Lock] = {}
        self._locks_guard = threading.Lock()
        self._global_lock = threading.Lock()

    def _lock_for(self, project_id: str) -> threading.Lock:
        with self._locks_guard:
            lock = self._locks.get(project_id)
            if lock is None:
                lock = threading.Lock()
                self._locks[project_id] = lock
            return lock

    def validate_project_id(self, project_id: str) -> str:
        if not isinstance(project_id, str) or not _PROJECT_ID_PATTERN.match(project_id):
            raise InvalidProjectIdError(f"非法的 project_id：{project_id!r}")
        return project_id

    def _path_for(self, project_id: str) -> Path:
        clean_id = self.validate_project_id(project_id)
        target = self.base_dir / f"{clean_id}.json"
        parent_abs = os.path.dirname(os.path.abspath(str(target)))
        base_abs = os.path.abspath(str(self.base_dir))
        if os.path.normcase(parent_abs) != os.path.normcase(base_abs):
            raise InvalidProjectIdError(f"project_id 越界：{project_id!r}")
        return target

    def _read_unlocked(self, project_id: str) -> dict[str, Any] | None:
        path = self._path_for(project_id)
        if not path.is_file():
            return None
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as e:
            logger.warning(f"[ProjectStore] 读取 {path} 失败：{e}")
            return None
        if not isinstance(data, dict):
            return None
        now = _utc_now()
        raw_ws = data.get("workspace_path")
        workspace_path = str(raw_ws).strip() if isinstance(raw_ws, str) and raw_ws.strip() else None
        raw_desc = data.get("description")
        description = str(raw_desc).strip() if isinstance(raw_desc, str) else ""
        raw_perm = str(data.get("permission_level") or DEFAULT_PERMISSION_LEVEL).strip()
        permission_level = raw_perm if raw_perm in VALID_PERMISSION_LEVELS else DEFAULT_PERMISSION_LEVEL
        return {
            "id": project_id,
            "name": str(data.get("name") or project_id),
            "workspace_path": workspace_path,
            "description": description,
            "permission_level": permission_level,
            "created_at": str(data.get("created_at") or now),
            "updated_at": str(data.get("updated_at") or now),
        }

    def _scan_ids(self) -> list[str]:
        if not self.base_dir.is_dir():
            return []
        ids: list[str] = []
        for path in sorted(self.base_dir.glob("*.json"), key=lambda p: p.name.lower()):
            if path.is_file() and _PROJECT_ID_PATTERN.match(path.stem):
                ids.append(path.stem)
        return ids

    def ensure_default_project(self) -> None:
        with self._global_lock:
            if self._scan_ids():
                return
            now = _utc_now()
            payload = {
                "id": DEFAULT_PROJECT_ID,
                "name": "Skybot 工作站",
                "workspace_path": None,
                "description": "默认项目空间，可在其中拉 Bot 建群或开启项目专属单聊。",
                "permission_level": DEFAULT_PERMISSION_LEVEL,
                "created_at": now,
                "updated_at": now,
            }
            with self._lock_for(DEFAULT_PROJECT_ID):
                _atomic_write_json(self._path_for(DEFAULT_PROJECT_ID), payload)

    def list_projects(self) -> list[dict[str, Any]]:
        self.ensure_default_project()
        items: list[dict[str, Any]] = []
        for pid in self._scan_ids():
            with self._lock_for(pid):
                rec = self._read_unlocked(pid)
            if rec is not None:
                items.append(rec)
        # 默认项目排在最前，其余按创建时间排序
        items.sort(key=lambda p: (p["id"] != DEFAULT_PROJECT_ID, p["created_at"], p["id"]))
        return items

    def get_project(self, project_id: str) -> dict[str, Any] | None:
        self.validate_project_id(project_id)
        if project_id == DEFAULT_PROJECT_ID:
            self.ensure_default_project()
        with self._lock_for(project_id):
            return self._read_unlocked(project_id)

    def create_project(self, data: dict[str, Any]) -> dict[str, Any]:
        name = str(data.get("name") or "").strip()
        if not name:
            raise ValueError("项目名称不能为空")

        raw_id = data.get("id")
        if raw_id is not None and str(raw_id).strip():
            project_id = self.validate_project_id(str(raw_id).strip())
        else:
            candidate = _slugify_project_id(name)
            project_id = candidate
            while (self.base_dir / f"{project_id}.json").exists():
                project_id = f"{candidate[:40]}-{uuid.uuid4().hex[:4]}"

        path = self._path_for(project_id)
        with self._global_lock:
            if path.exists():
                raise ProjectAlreadyExistsError(f"项目 {project_id!r} 已存在")
            now = _utc_now()
            raw_ws = data.get("workspace_path")
            workspace_path = str(raw_ws).strip() if isinstance(raw_ws, str) and raw_ws.strip() else None
            description = str(data.get("description") or "").strip()
            raw_perm = str(data.get("permission_level") or DEFAULT_PERMISSION_LEVEL).strip()
            permission_level = raw_perm if raw_perm in VALID_PERMISSION_LEVELS else DEFAULT_PERMISSION_LEVEL
            payload = {
                "id": project_id,
                "name": name,
                "workspace_path": workspace_path,
                "description": description,
                "permission_level": permission_level,
                "created_at": now,
                "updated_at": now,
            }
            with self._lock_for(project_id):
                _atomic_write_json(path, payload)
                return self._read_unlocked(project_id) or payload

    def update_project(self, project_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        path = self._path_for(project_id)
        with self._lock_for(project_id):
            current = self._read_unlocked(project_id)
            if current is None:
                raise ProjectNotFoundError(f"项目 {project_id!r} 不存在")
            if "name" in patch and patch["name"] is not None:
                new_name = str(patch["name"]).strip()
                if not new_name:
                    raise ValueError("项目名称不能为空")
                current["name"] = new_name
            if "workspace_path" in patch:
                raw_ws = patch["workspace_path"]
                current["workspace_path"] = (
                    str(raw_ws).strip() if isinstance(raw_ws, str) and raw_ws.strip() else None
                )
            if "description" in patch and patch["description"] is not None:
                current["description"] = str(patch["description"]).strip()
            if "permission_level" in patch and patch["permission_level"] is not None:
                raw_perm = str(patch["permission_level"]).strip()
                if raw_perm not in VALID_PERMISSION_LEVELS:
                    raise ValueError(f"非法的权限水位：{raw_perm!r}")
                current["permission_level"] = raw_perm
            current["updated_at"] = _utc_now()
            _atomic_write_json(path, current)
            return self._read_unlocked(project_id) or current

    def delete_project(self, project_id: str) -> bool:
        clean_id = self.validate_project_id(project_id)
        if clean_id == DEFAULT_PROJECT_ID:
            raise ValueError("默认项目空间不可删除")
        path = self._path_for(clean_id)
        with self._lock_for(clean_id):
            if not path.exists():
                raise ProjectNotFoundError(f"项目 {clean_id!r} 不存在")
            path.unlink()
            return True
