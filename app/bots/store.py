# app/bots/store.py
# =====================================================
# Bot 目录存储层（P1：Bot 即目录）
#
# 目录布局（对齐 Orca bot-home.ts 核心不变量）：
#   data/bots/{bot_id}/
#   ├── bot.json      # 托管元信息（原子写，写前校验归属）
#   ├── SOUL.md       # 人设与工作方式（种子文件存在时不覆盖，支持乐观锁）
#   ├── MEMORY.md     # 长期记忆（一行一条事实，存在时不覆盖，支持乐观锁）
#   └── memory/       # 主题长笔记目录
#
# 开放项目原则（2026-12-07 拍板）：
#   不预置写死角色人格，首次启动目录为空时只生成 1 个名为 "bot" 的通用测试种子，
#   其余 Bot 由用户自由新建与定制。
# =====================================================

from __future__ import annotations

import hashlib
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

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_BOTS_DIR = _PROJECT_ROOT / "data" / "bots"

# bot_id 白名单：首字符字母或数字，后续允许字母、数字、下划线、短横线，最长 64。
# 白名单比黑名单（拦 "../"）更安全，从源头杜绝路径穿越。
_BOT_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")

VALID_PROVIDERS = ("any", "deepseek", "openai", "gemini", "anthropic", "openai_compat")
VALID_PERMISSIONS = ("same_as_chat", "ask", "accept_edits", "auto_approve", "full_access")

DEFAULT_SEED_BOT_ID = "bot"
DEFAULT_MEMORY_SEED = "# Memory\n\n每行记录一条长期记忆（例如：- 2026-12-07 偏好中文简洁回复）。\n"


def starter_soul(name: str) -> str:
    """新建 Bot 时的空白引导人设（不包含任何预置角色设定）。"""
    return f"# {name}\n\n你是 {name}，一个可自由定制的个人 AI 助手。请用清晰、准确、友好的中文回答问题。\n"


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def content_version(text: str) -> str:
    """用内容 SHA-256 前 16 位做版本号，避免不同文件系统时间戳精度差异。"""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


class BotStoreError(Exception):
    """Bot 存储层异常基类。"""


class InvalidBotIdError(BotStoreError):
    """非法 bot_id（含路径穿越字符、空串或超长）。"""


class BotNotFoundError(BotStoreError):
    """目标 Bot 不存在。"""


class BotAlreadyExistsError(BotStoreError):
    """创建 Bot 时目标 ID 已存在。"""


class BotOwnershipError(BotStoreError):
    """目录归属不匹配（bot.json 中记录了其他 bot_id），拒绝写入。"""


class VersionConflictError(BotStoreError):
    """乐观锁版本冲突：文件已被其他操作修改。"""

    def __init__(self, message: str, current_version: str):
        super().__init__(message)
        self.current_version = current_version


def _atomic_write_text(path: Path, text: str) -> None:
    """临时文件 + os.replace 原子写，防止写到一半崩溃留下损坏文件。"""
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
            tmp.write(text)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp_name = tmp.name

        # Windows 上偶发杀软/并发短暂锁句柄，做极短退避重试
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


def _write_text_exclusive(path: Path, text: str) -> bool:
    """独占创建种子文件：已存在时绝不覆盖，返回 False。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with open(path, "x", encoding="utf-8") as f:
            f.write(text)
        return True
    except FileExistsError:
        return False


def _slugify_bot_id(name: str) -> str:
    """把显示名转成合法的目录 ID；纯中文等无 ASCII 字符时回退到 bot-<hex6>。"""
    slug = re.sub(r"[^A-Za-z0-9_-]+", "-", name.strip().lower()).strip("-_")
    if slug and _BOT_ID_PATTERN.match(slug):
        return slug[:48]
    return f"bot-{uuid.uuid4().hex[:6]}"


class BotStore:
    """管理 data/bots/{bot_id}/ 的全部读写操作。"""

    def __init__(self, base_dir: str | os.PathLike | None = None):
        self.base_dir = Path(base_dir) if base_dir is not None else DEFAULT_BOTS_DIR
        self._locks: dict[str, threading.Lock] = {}
        self._locks_guard = threading.Lock()
        self._global_lock = threading.Lock()

    def _lock_for(self, bot_id: str) -> threading.Lock:
        with self._locks_guard:
            lock = self._locks.get(bot_id)
            if lock is None:
                lock = threading.Lock()
                self._locks[bot_id] = lock
            return lock

    def validate_bot_id(self, bot_id: str) -> str:
        if not isinstance(bot_id, str) or not _BOT_ID_PATTERN.match(bot_id):
            raise InvalidBotIdError(f"非法的 bot_id：{bot_id!r}（仅允许字母、数字、下划线和短横线）")
        return bot_id

    def _bot_dir(self, bot_id: str) -> Path:
        """解析并二次校验 Bot 目录位于 base_dir 下，绝不允许逃逸。"""
        clean_id = self.validate_bot_id(bot_id)
        target = self.base_dir / clean_id
        parent_abs = os.path.dirname(os.path.abspath(str(target)))
        base_abs = os.path.abspath(str(self.base_dir))
        if os.path.normcase(parent_abs) != os.path.normcase(base_abs):
            raise InvalidBotIdError(f"bot_id 试图逃出目录边界：{bot_id!r}")
        return target

    def assert_bot_owns_home(self, bot_dir: Path, bot_id: str) -> None:
        """对齐 Orca assertBotOwnsHome：若目录内 bot.json 属于别的 bot，拒绝写入。"""
        meta_path = bot_dir / "bot.json"
        if not meta_path.exists():
            return
        try:
            data = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return
        recorded_id = data.get("id") if isinstance(data, dict) else None
        if isinstance(recorded_id, str) and recorded_id != bot_id:
            raise BotOwnershipError(
                f"目录 {bot_dir.name} 已归属 bot {recorded_id!r}，拒绝以 {bot_id!r} 写入"
            )

    def _serialize_meta(self, record: dict[str, Any]) -> str:
        payload = {
            "id": record["id"],
            "name": record["name"],
            "role": record.get("role", "个人助手"),
            "theme_color": record.get("theme_color", "#10B981"),
            "is_leader": bool(record.get("is_leader", False)),
            "provider": record.get("provider") if record.get("provider") in VALID_PROVIDERS else "any",
            "default_model": record.get("default_model") or None,
            "cli_agent": record.get("cli_agent") or None,
            "permission_mode": (
                record.get("permission_mode")
                if record.get("permission_mode") in VALID_PERMISSIONS
                else "ask"
            ),
            "write_scope": record.get("write_scope") or None,
            "enabled": bool(record.get("enabled", True)),
            "tagline": record.get("tagline", ""),
            "created_at": record.get("created_at") or _utc_now(),
            "updated_at": record.get("updated_at") or _utc_now(),
        }
        return json.dumps(payload, ensure_ascii=False, indent=2) + "\n"

    def _read_bot_unlocked(self, bot_id: str) -> dict[str, Any] | None:
        bot_dir = self._bot_dir(bot_id)
        meta_path = bot_dir / "bot.json"
        if not meta_path.is_file():
            return None
        try:
            raw = meta_path.read_text(encoding="utf-8")
            data = json.loads(raw)
        except (OSError, json.JSONDecodeError) as e:
            logger.warning(f"[BotStore] 读取 {meta_path} 失败：{e}")
            return None
        if not isinstance(data, dict):
            return None
        now = _utc_now()
        record: dict[str, Any] = {
            "id": bot_id,
            "name": str(data.get("name") or bot_id),
            "role": str(data.get("role") or "个人助手"),
            "theme_color": str(data.get("theme_color") or "#10B981"),
            "is_leader": bool(data.get("is_leader", False)),
            "provider": data.get("provider") if data.get("provider") in VALID_PROVIDERS else "any",
            "default_model": data.get("default_model") or None,
            "cli_agent": data.get("cli_agent") or None,
            "permission_mode": (
                data.get("permission_mode")
                if data.get("permission_mode") in VALID_PERMISSIONS
                else "ask"
            ),
            "write_scope": data.get("write_scope") or None,
            "enabled": bool(data.get("enabled", True)),
            "tagline": str(data.get("tagline") or ""),
            "created_at": str(data.get("created_at") or now),
            "updated_at": str(data.get("updated_at") or now),
            "version": content_version(raw),
        }
        return record

    def _write_home_unlocked(
        self,
        bot_dir: Path,
        record: dict[str, Any],
        *,
        soul_seed: str | None = None,
    ) -> dict[str, Any]:
        bot_id = record["id"]
        self.assert_bot_owns_home(bot_dir, bot_id)
        (bot_dir / "memory").mkdir(parents=True, exist_ok=True)
        # 种子文件仅在缺失时写入，绝不覆盖用户已经修改过的人设和记忆
        _write_text_exclusive(bot_dir / "SOUL.md", soul_seed if soul_seed is not None else starter_soul(record["name"]))
        _write_text_exclusive(bot_dir / "MEMORY.md", DEFAULT_MEMORY_SEED)
        serialized = self._serialize_meta(record)
        _atomic_write_text(bot_dir / "bot.json", serialized)
        result = json.loads(serialized)
        result["version"] = content_version(serialized)
        return result

    def ensure_default_bot(self) -> None:
        """若 data/bots/ 下没有任何有效 Bot，仅初始化 1 个默认测试种子 bot。"""
        with self._global_lock:
            existing = self._scan_bot_ids()
            if existing:
                return
            now = _utc_now()
            bot_dir = self._bot_dir(DEFAULT_SEED_BOT_ID)
            record = {
                "id": DEFAULT_SEED_BOT_ID,
                "name": DEFAULT_SEED_BOT_ID,
                "role": "个人助手",
                "theme_color": "#10B981",
                "is_leader": False,
                "provider": "any",
                "default_model": None,
                "permission_mode": "ask",
                "write_scope": None,
                "enabled": True,
                "tagline": "通用测试助手，可自由编辑人设与记忆。",
                "created_at": now,
                "updated_at": now,
            }
            with self._lock_for(DEFAULT_SEED_BOT_ID):
                self._write_home_unlocked(bot_dir, record)

    def _scan_bot_ids(self) -> list[str]:
        if not self.base_dir.is_dir():
            return []
        ids: list[str] = []
        for entry in sorted(self.base_dir.iterdir(), key=lambda p: p.name.lower()):
            if entry.is_dir() and _BOT_ID_PATTERN.match(entry.name) and (entry / "bot.json").is_file():
                ids.append(entry.name)
        return ids

    def list_bots(self) -> list[dict[str, Any]]:
        self.ensure_default_bot()
        bots: list[dict[str, Any]] = []
        for bot_id in self._scan_bot_ids():
            with self._lock_for(bot_id):
                record = self._read_bot_unlocked(bot_id)
            if record is not None:
                bots.append(record)
        # Leader 优先，其次按创建时间排序，保持列表稳定
        bots.sort(key=lambda b: (not b["is_leader"], b["created_at"], b["id"]))
        return bots

    def get_bot(self, bot_id: str) -> dict[str, Any] | None:
        self.validate_bot_id(bot_id)
        if bot_id == DEFAULT_SEED_BOT_ID:
            self.ensure_default_bot()
        with self._lock_for(bot_id):
            return self._read_bot_unlocked(bot_id)

    def _clear_other_leaders(self, except_bot_id: str) -> None:
        for other_id in self._scan_bot_ids():
            if other_id == except_bot_id:
                continue
            with self._lock_for(other_id):
                other = self._read_bot_unlocked(other_id)
                if other and other.get("is_leader"):
                    other["is_leader"] = False
                    other["updated_at"] = _utc_now()
                    self._write_home_unlocked(self._bot_dir(other_id), other)

    def create_bot(self, data: dict[str, Any]) -> dict[str, Any]:
        name = str(data.get("name") or "").strip()
        if not name:
            raise ValueError("Bot 名称不能为空")

        raw_id = data.get("id")
        if raw_id is not None and str(raw_id).strip():
            bot_id = self.validate_bot_id(str(raw_id).strip())
        else:
            candidate = _slugify_bot_id(name)
            bot_id = candidate
            while (self.base_dir / bot_id / "bot.json").exists():
                bot_id = f"{candidate[:40]}-{uuid.uuid4().hex[:4]}"

        bot_dir = self._bot_dir(bot_id)
        with self._global_lock:
            if (bot_dir / "bot.json").exists():
                raise BotAlreadyExistsError(f"Bot {bot_id!r} 已存在")
            now = _utc_now()
            record = {
                "id": bot_id,
                "name": name,
                "role": str(data.get("role") or "个人助手").strip() or "个人助手",
                "theme_color": str(data.get("theme_color") or "#10B981").strip() or "#10B981",
                "is_leader": bool(data.get("is_leader", False)),
                "provider": data.get("provider") if data.get("provider") in VALID_PROVIDERS else "any",
                "default_model": (str(data["default_model"]).strip() or None)
                if data.get("default_model") is not None
                else None,
                "cli_agent": (str(data["cli_agent"]).strip() or None)
                if data.get("cli_agent") is not None
                else None,
                "permission_mode": (
                    data.get("permission_mode")
                    if data.get("permission_mode") in VALID_PERMISSIONS
                    else "ask"
                ),
                "write_scope": (str(data["write_scope"]).strip() or None)
                if data.get("write_scope") is not None
                else None,
                "enabled": bool(data.get("enabled", True)),
                "tagline": str(data.get("tagline") or "").strip(),
                "created_at": now,
                "updated_at": now,
            }
            with self._lock_for(bot_id):
                created = self._write_home_unlocked(bot_dir, record, soul_seed=data.get("soul"))
            if created["is_leader"]:
                self._clear_other_leaders(bot_id)
            return created

    def update_bot(self, bot_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        bot_dir = self._bot_dir(bot_id)
        expected_version = patch.get("expected_version")
        with self._lock_for(bot_id):
            current = self._read_bot_unlocked(bot_id)
            if current is None:
                raise BotNotFoundError(f"Bot {bot_id!r} 不存在")
            if expected_version and current["version"] != expected_version:
                raise VersionConflictError(
                    f"Bot {bot_id!r} 配置已被修改，请刷新后重试",
                    current_version=current["version"],
                )

            updated = dict(current)
            for field in (
                "name",
                "role",
                "theme_color",
                "is_leader",
                "provider",
                "default_model",
                "cli_agent",
                "permission_mode",
                "write_scope",
                "enabled",
                "tagline",
            ):
                if field in patch:
                    val = patch[field]
                    if field in ("default_model", "cli_agent", "write_scope") and isinstance(val, str):
                        val = val.strip() or None
                    elif field in ("name", "role", "theme_color", "tagline") and isinstance(val, str):
                        val = val.strip()
                    updated[field] = val

            if not updated.get("name"):
                raise ValueError("Bot 名称不能为空")
            updated["updated_at"] = _utc_now()
            saved = self._write_home_unlocked(bot_dir, updated)

        if patch.get("is_leader") is True:
            self._clear_other_leaders(bot_id)
        return saved

    def delete_bot(self, bot_id: str) -> bool:
        bot_dir = self._bot_dir(bot_id)
        with self._lock_for(bot_id):
            if not (bot_dir / "bot.json").exists():
                raise BotNotFoundError(f"Bot {bot_id!r} 不存在")
            self.assert_bot_owns_home(bot_dir, bot_id)
            shutil.rmtree(bot_dir)
            return True

    # ---------- SOUL.md / MEMORY.md 乐观锁读写 ----------

    def _read_doc(self, bot_id: str, filename: str, default_text: str) -> dict[str, str]:
        bot_dir = self._bot_dir(bot_id)
        with self._lock_for(bot_id):
            if not (bot_dir / "bot.json").exists():
                raise BotNotFoundError(f"Bot {bot_id!r} 不存在")
            file_path = bot_dir / filename
            if not file_path.is_file():
                _write_text_exclusive(file_path, default_text)
            text = file_path.read_text(encoding="utf-8") if file_path.is_file() else default_text
            return {"bot_id": bot_id, "content": text, "version": content_version(text)}

    def _write_doc(
        self,
        bot_id: str,
        filename: str,
        content: str,
        expected_version: str | None = None,
    ) -> dict[str, str]:
        bot_dir = self._bot_dir(bot_id)
        with self._lock_for(bot_id):
            if not (bot_dir / "bot.json").exists():
                raise BotNotFoundError(f"Bot {bot_id!r} 不存在")
            self.assert_bot_owns_home(bot_dir, bot_id)
            file_path = bot_dir / filename
            current_text = file_path.read_text(encoding="utf-8") if file_path.is_file() else ""
            current_ver = content_version(current_text)
            if expected_version and current_ver != expected_version:
                raise VersionConflictError(
                    f"{filename} 已被外部修改，请先重新加载再保存",
                    current_version=current_ver,
                )
            _atomic_write_text(file_path, content)
            return {"bot_id": bot_id, "content": content, "version": content_version(content)}

    def read_soul(self, bot_id: str) -> dict[str, str]:
        record = self.get_bot(bot_id)
        if record is None:
            raise BotNotFoundError(f"Bot {bot_id!r} 不存在")
        return self._read_doc(bot_id, "SOUL.md", starter_soul(record["name"]))

    def write_soul(self, bot_id: str, content: str, expected_version: str | None = None) -> dict[str, str]:
        return self._write_doc(bot_id, "SOUL.md", content, expected_version)

    def read_memory(self, bot_id: str) -> dict[str, str]:
        return self._read_doc(bot_id, "MEMORY.md", DEFAULT_MEMORY_SEED)

    def write_memory(self, bot_id: str, content: str, expected_version: str | None = None) -> dict[str, str]:
        return self._write_doc(bot_id, "MEMORY.md", content, expected_version)

    def build_bot_system_prompt(self, bot_id: str | None) -> str | None:
        """从 data/bots/{bot_id}/SOUL.md 与 MEMORY.md 组装系统提示词；不存在时返回 None。"""
        if not bot_id:
            return None
        try:
            record = self.get_bot(bot_id)
        except InvalidBotIdError:
            return None
        if record is None:
            return None

        soul_text = self.read_soul(bot_id)["content"].strip()
        memory_text = self.read_memory(bot_id)["content"].strip()

        # 过滤掉仅有标题/提示语而没有实际记忆条目的模板内容
        memory_lines = [
            line.strip()
            for line in memory_text.splitlines()
            if line.strip()
            and not line.strip().startswith("#")
            and not line.strip().startswith("每行记录一条长期记忆")
        ]

        sections: list[str] = []
        if soul_text:
            sections.append(soul_text)
        if memory_lines:
            sections.append("## 长期记忆（MEMORY.md）\n" + "\n".join(memory_lines))

        if not sections:
            return None

        sections.append(
            "## 工具使用约定\n"
            "遇到需要计算、检索本地资料或查询实时情报的问题时，优先调用可用工具并用真实结果回答，不要编造。"
        )
        return "\n\n".join(sections)
