# app/memory/session_store.py
# =====================================================
# 会话持久化存储：把一段对话历史（list[dict]）读写成本地 JSON 文件。
#
# 为什么要把"存储"单独成一层？
#   SessionMemory 只负责"记什么、留几轮"（会话逻辑）；
#   本模块只负责"怎么落到磁盘、坏了怎么办"（存储职责）。
#   两边职责分开，将来换数据库只改这一层，会话逻辑不用动。
#
# 目录布局：data/sessions/<session_id>.json，每个会话一个文件。
#   {"session_id": "user-alice", "messages": [{"role": "user", "content": "..."}]}
#
# 三条硬性要求（对应任务清单第一阶段的边界）：
#   1. session_id 来自客户端，绝不能让它跳出存储目录（目录穿越）。
#   2. 写文件不能留下"半截 JSON"（先写临时文件，再原子替换）。
#   3. 存储故障不能把 /chat 打挂：读失败降级为空记忆，写失败只记 warning。
# =====================================================

import json
import logging
import os
import re
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

logger = logging.getLogger(__name__)

# 项目根目录：本文件在 app/memory/ 下，向上两级就是 skybot-agent/。
# 用绝对路径做默认值，避免"从别的目录启动 uvicorn"时把数据写到意想不到的地方。
_PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_BASE_DIR = _PROJECT_ROOT / "data" / "sessions"

# session_id 白名单：首字符必须是字母或数字，后续允许字母、数字、下划线、短横线、点，最长 64。
# 为什么要白名单而不是拉黑 "../"？因为客户端可以变着法编码路径，
# 只有"只允许安全字符"才能根本杜绝 session_id 拼进路径时的目录穿越。
_SESSION_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")

# 只接受对话历史里合法的角色：工具轨迹（trace）不进长期记忆，
# 所以这里不需要 tool/system。读到别的角色一律丢弃（防止外部文件注入奇怪内容）。
_ALLOWED_ROLES = ("user", "assistant")


class SessionStore:
    def __init__(self, base_dir: str | os.PathLike | None = None):
        # base_dir 可注入：测试时传临时目录，线上用默认的 data/sessions
        self.base_dir = Path(base_dir) if base_dir is not None else DEFAULT_BASE_DIR
        # 每个会话一把锁：同一会话的并发写在进程内串行，避免互相覆盖。
        # （跨进程的并发由"原子替换"兜底：最坏结果是后写覆盖先写，但文件本身始终完整。）
        self._locks: dict[str, threading.Lock] = {}
        self._locks_guard = threading.Lock()

    # ---------- 路径与校验 ----------

    def _lock_for(self, session_id: str) -> threading.Lock:
        """取某个会话专属的写锁；不存在则惰性创建。"""
        with self._locks_guard:
            lock = self._locks.get(session_id)
            if lock is None:
                lock = threading.Lock()
                self._locks[session_id] = lock
            return lock

    def _path_for(self, session_id: str) -> Path:
        """把 session_id 换成磁盘路径；非法 ID 直接抛 ValueError。

        为什么抛而不是返回 None？让调用方（load/save/delete）自己决定怎么降级，
        校验失败属于"调用方传错了参数"，不是存储故障。
        """
        if not isinstance(session_id, str) or not _SESSION_ID_PATTERN.match(session_id):
            raise ValueError(f"非法的 session_id: {session_id!r}")

        path = self.base_dir / f"{session_id}.json"

        # 双保险：即使上面的正则将来被人放宽了，这里再确认最终路径仍在存储目录内。
        # 注意：这里刻意用 abspath/normcase 做纯字符串比较，而不是 resolve()。
        #   Windows 上 resolve() 会尝试打开文件句柄去解析真实路径：
        #     · 并发写时会让另一个线程的 os.replace 报 WinError 5（访问被拒绝）；
        #     · 目标文件刚被原子替换时，它返回的路径形式不稳定，偶发判定"逃出目录"。
        #   目录穿越的真正防线是上面的白名单（不允许分隔符、不允许首字符是点），
        #   这里只是再兜一层，不需要碰文件系统。
        target_parent = os.path.dirname(os.path.abspath(str(path)))
        base_abs = os.path.abspath(str(self.base_dir))
        if os.path.normcase(target_parent) != os.path.normcase(base_abs):
            raise ValueError(f"session_id 试图逃出存储目录: {session_id!r}")

        return path

    @staticmethod
    def _sanitize(messages: list, session_id: str) -> list[dict]:
        """清洗磁盘上读到的消息：只保留 role 合法、content 是字符串的条目。"""
        cleaned: list[dict] = []
        for item in messages:
            if not isinstance(item, dict):
                continue
            role = item.get("role")
            content = item.get("content")
            if role in _ALLOWED_ROLES and isinstance(content, str):
                entry: dict = {"role": role, "content": content}
                if role == "user" and item.get("is_steer") is True:
                    entry["is_steer"] = True
                if isinstance(item.get("msg_id"), str) and item["msg_id"].strip():
                    entry["msg_id"] = item["msg_id"].strip()
                if role == "user" and isinstance(item.get("git_commit"), str) and item["git_commit"].strip():
                    entry["git_commit"] = item["git_commit"].strip()
                if role == "user" and isinstance(item.get("turn_config"), dict) and item["turn_config"]:
                    entry["turn_config"] = dict(item["turn_config"])
                if role == "assistant" and isinstance(item.get("compact_meta"), dict) and item["compact_meta"]:
                    entry["compact_meta"] = dict(item["compact_meta"])
                cleaned.append(entry)
            else:
                logger.warning(f"[记忆持久化] 会话 {session_id} 中有非法消息，已丢弃：{item!r}")
        return cleaned

    def validate_session_id(self, session_id: str) -> str:
        """校验 session_id 合法性，非法时抛 ValueError。"""
        self._path_for(session_id)
        return session_id

    @staticmethod
    def _utc_now() -> str:
        return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    @staticmethod
    def _derive_title(messages: list[dict], fallback: str = "新对话") -> str:
        for msg in messages:
            if msg.get("role") == "user":
                text = " ".join(str(msg.get("content") or "").split()).strip()
                if text:
                    return text[:30] + ("…" if len(text) > 30 else "")
        return fallback

    @staticmethod
    def _derive_last_preview(messages: list[dict], max_len: int = 80) -> str | None:
        for msg in reversed(messages):
            if not isinstance(msg, dict):
                continue
            text = " ".join(str(msg.get("content") or "").split()).strip()
            if text:
                return text[:max_len] + ("…" if len(text) > max_len else "")
        return None

    @staticmethod
    def _infer_bot_id(session_id: str, recorded_bot_id: object) -> str | None:
        if isinstance(recorded_bot_id, str) and recorded_bot_id.strip():
            return recorded_bot_id.strip()
        if session_id.startswith("skybot-") and len(session_id) > len("skybot-"):
            return session_id[len("skybot-") :]
        return None

    def load_detail(self, session_id: str) -> dict | None:
        """读取会话详情（元信息 + 清洗后的历史消息）；不存在返回 None，非法 ID 抛 ValueError。"""
        path = self._path_for(session_id)
        if not path.exists():
            return None

        with self._lock_for(session_id):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                mtime = datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).strftime(
                    "%Y-%m-%dT%H:%M:%SZ"
                )
            except (OSError, json.JSONDecodeError) as e:
                logger.warning(f"[记忆持久化] 读取会话 {session_id} 失败：{e}")
                return None

        raw_messages = data.get("messages") if isinstance(data, dict) else data
        if not isinstance(raw_messages, list):
            return None
        messages = self._sanitize(raw_messages, session_id)
        bot_id = self._infer_bot_id(session_id, data.get("bot_id") if isinstance(data, dict) else None)
        raw_project_id = data.get("project_id") if isinstance(data, dict) else None
        project_id = (
            str(raw_project_id).strip()
            if isinstance(raw_project_id, str) and raw_project_id.strip()
            else None
        )
        raw_kind = data.get("session_kind") if isinstance(data, dict) else None
        session_kind = "task" if raw_kind == "task" else "chat"
        raw_inbox_id = data.get("inbox_item_id") if isinstance(data, dict) else None
        inbox_item_id = (
            str(raw_inbox_id).strip()
            if isinstance(raw_inbox_id, str) and raw_inbox_id.strip()
            else None
        )
        raw_parent_id = data.get("parent_session_id") if isinstance(data, dict) else None
        parent_session_id = (
            str(raw_parent_id).strip()
            if isinstance(raw_parent_id, str) and raw_parent_id.strip()
            else None
        )
        raw_forked_msg = data.get("forked_from_message_id") if isinstance(data, dict) else None
        forked_from_message_id = (
            str(raw_forked_msg).strip()
            if isinstance(raw_forked_msg, str) and raw_forked_msg.strip()
            else None
        )
        raw_wt_path = data.get("worktree_path") if isinstance(data, dict) else None
        worktree_path = (
            str(raw_wt_path).strip()
            if isinstance(raw_wt_path, str) and raw_wt_path.strip()
            else None
        )
        raw_wt_branch = data.get("worktree_branch") if isinstance(data, dict) else None
        worktree_branch = (
            str(raw_wt_branch).strip()
            if isinstance(raw_wt_branch, str) and raw_wt_branch.strip()
            else None
        )
        archived = bool(data.get("archived", False)) if isinstance(data, dict) else False
        title = (
            str(data.get("title")).strip()
            if isinstance(data, dict) and isinstance(data.get("title"), str) and data.get("title").strip()
            else self._derive_title(messages, fallback=session_id)
        )
        updated_at = (
            str(data.get("updated_at")).strip()
            if isinstance(data, dict) and isinstance(data.get("updated_at"), str) and data.get("updated_at").strip()
            else mtime
        )
        return {
            "session_id": session_id,
            "bot_id": bot_id,
            "project_id": project_id,
            "title": title,
            "message_count": len(messages),
            "updated_at": updated_at,
            "session_kind": session_kind,
            "inbox_item_id": inbox_item_id,
            "parent_session_id": parent_session_id,
            "forked_from_message_id": forked_from_message_id,
            "worktree_path": worktree_path,
            "worktree_branch": worktree_branch,
            "archived": archived,
            "last_message_preview": self._derive_last_preview(messages),
            "messages": messages,
        }

    def list_sessions(
        self,
        bot_id: str | None = None,
        project_id: str | None = None,
        scope: str | None = None,
        include_archived: bool = False,
    ) -> list[dict]:
        """列出磁盘上的历史会话摘要，按 updated_at 倒序；可选按 bot_id / project_id / scope 过滤。

        scope:
          - "personal": 只返回不属于任何项目的 Bot 个人域会话（project_id is None）
          - "project":  只返回归属于项目的单聊会话（project_id is not None）
        """
        if not self.base_dir.is_dir():
            return []
        items: list[dict] = []
        for path in self.base_dir.glob("*.json"):
            sid = path.stem
            if not _SESSION_ID_PATTERN.match(sid):
                continue
            detail = self.load_detail(sid)
            if detail is None or (detail["message_count"] == 0 and detail.get("session_kind") != "task"):
                continue
            if not include_archived and detail.get("archived"):
                continue
            if bot_id and detail["bot_id"] != bot_id:
                continue
            if project_id and detail["project_id"] != project_id:
                continue
            if scope == "personal" and detail["project_id"] is not None:
                continue
            if scope == "project" and detail["project_id"] is None:
                continue
            items.append(
                {
                    "session_id": detail["session_id"],
                    "bot_id": detail["bot_id"],
                    "project_id": detail["project_id"],
                    "title": detail["title"],
                    "message_count": detail["message_count"],
                    "updated_at": detail["updated_at"],
                    "session_kind": detail.get("session_kind", "chat"),
                    "inbox_item_id": detail.get("inbox_item_id"),
                    "parent_session_id": detail.get("parent_session_id"),
                    "forked_from_message_id": detail.get("forked_from_message_id"),
                    "worktree_path": detail.get("worktree_path"),
                    "worktree_branch": detail.get("worktree_branch"),
                    "archived": bool(detail.get("archived", False)),
                    "last_message_preview": detail.get("last_message_preview"),
                }
            )
        items.sort(key=lambda item: item["updated_at"], reverse=True)
        return items

    # ---------- 对外三个方法：load / save / delete ----------

    def load(self, session_id: str) -> list[dict]:
        """读取会话历史。

        返回 list[dict]：读失败也返回 []（新会话效果），绝不抛异常——
        因为调用发生在 /chat 的请求路径上，存储挂了也要让聊天继续。
        """
        try:
            path = self._path_for(session_id)
        except ValueError as e:
            logger.warning(f"[记忆持久化] {e}，按新会话处理")
            return []

        # 文件不存在 = 这个会话还没落过盘，属于正常情况，不报警
        if not path.exists():
            return []

        # 读也走同一把会话锁：Windows 上若一个线程正在 os.replace，
        # 另一个线程同时 read_text，可能撞出 WinError 5（文件被占用）。
        with self._lock_for(session_id):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as e:
                # 损坏 / 无权限 / 被占用：降级为空记忆，并留下 warning 便于排查
                logger.warning(f"[记忆持久化] 读取会话 {session_id} 失败，降级为空记忆：{e}")
                return []

        # 兼容两种形状：带外层包装的 dict，或直接是消息数组
        messages = data.get("messages") if isinstance(data, dict) else data
        if not isinstance(messages, list):
            logger.warning(f"[记忆持久化] 会话 {session_id} 的 JSON 结构不对，降级为空记忆")
            return []

        return self._sanitize(messages, session_id)

    def _atomic_write_payload(self, path: Path, session_id: str, payload: dict) -> bool:
        tmp_name = None
        try:
            self.base_dir.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(
                "w",
                encoding="utf-8",
                dir=self.base_dir,
                prefix=f".{session_id}.",
                suffix=".tmp",
                delete=False,
            ) as f:
                tmp_name = f.name
                json.dump(payload, f, ensure_ascii=False)
                f.flush()
                os.fsync(f.fileno())

            for attempt in range(3):
                try:
                    os.replace(tmp_name, path)
                    break
                except PermissionError:
                    if attempt == 2:
                        raise
                    time.sleep(0.02 * (attempt + 1))
            tmp_name = None
            return True
        except (OSError, TypeError, ValueError) as e:
            logger.warning(f"[记忆持久化] 保存会话 {session_id} 失败，本轮只留在内存：{e}")
            return False
        finally:
            if tmp_name is not None:
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass

    def save(
        self,
        session_id: str,
        messages: list[dict],
        *,
        bot_id: str | None = None,
        project_id: str | None = None,
        title: str | None = None,
        session_kind: str | None = None,
        inbox_item_id: str | None = None,
        parent_session_id: str | None = None,
        forked_from_message_id: str | None = None,
        worktree_path: str | None = None,
        worktree_branch: str | None = None,
        archived: bool | None = None,
    ) -> bool:
        """保存会话历史与元信息；成功返回 True，失败返回 False（只记 warning，不抛）。"""
        try:
            path = self._path_for(session_id)
        except ValueError as e:
            logger.warning(f"[记忆持久化] {e}，本次不落盘")
            return False

        with self._lock_for(session_id):
            existing_meta: dict = {}
            if path.exists():
                try:
                    raw = json.loads(path.read_text(encoding="utf-8"))
                    if isinstance(raw, dict):
                        existing_meta = raw
                except (OSError, json.JSONDecodeError):
                    existing_meta = {}

            resolved_bot_id = bot_id or self._infer_bot_id(session_id, existing_meta.get("bot_id"))
            existing_pid = existing_meta.get("project_id")
            resolved_project_id = (
                project_id.strip()
                if isinstance(project_id, str) and project_id.strip()
                else (existing_pid.strip() if isinstance(existing_pid, str) and existing_pid.strip() else None)
            )
            resolved_title = (
                (title or "").strip()
                or (
                    existing_meta.get("title").strip()
                    if isinstance(existing_meta.get("title"), str) and existing_meta.get("title").strip()
                    else ""
                )
                or self._derive_title(messages, fallback="新对话")
            )
            resolved_kind = (
                session_kind
                if session_kind in ("chat", "task")
                else ("task" if existing_meta.get("session_kind") == "task" else "chat")
            )
            resolved_inbox_id = (
                inbox_item_id.strip()
                if isinstance(inbox_item_id, str) and inbox_item_id.strip()
                else (
                    existing_meta.get("inbox_item_id").strip()
                    if isinstance(existing_meta.get("inbox_item_id"), str) and existing_meta.get("inbox_item_id").strip()
                    else None
                )
            )
            resolved_parent_id = (
                parent_session_id.strip()
                if isinstance(parent_session_id, str) and parent_session_id.strip()
                else (
                    existing_meta.get("parent_session_id").strip()
                    if isinstance(existing_meta.get("parent_session_id"), str)
                    and existing_meta.get("parent_session_id").strip()
                    else None
                )
            )
            resolved_forked_msg = (
                forked_from_message_id.strip()
                if isinstance(forked_from_message_id, str) and forked_from_message_id.strip()
                else (
                    existing_meta.get("forked_from_message_id").strip()
                    if isinstance(existing_meta.get("forked_from_message_id"), str)
                    and existing_meta.get("forked_from_message_id").strip()
                    else None
                )
            )
            resolved_wt_path = (
                worktree_path.strip()
                if isinstance(worktree_path, str) and worktree_path.strip()
                else (
                    existing_meta.get("worktree_path").strip()
                    if isinstance(existing_meta.get("worktree_path"), str)
                    and existing_meta.get("worktree_path").strip()
                    else None
                )
            )
            resolved_wt_branch = (
                worktree_branch.strip()
                if isinstance(worktree_branch, str) and worktree_branch.strip()
                else (
                    existing_meta.get("worktree_branch").strip()
                    if isinstance(existing_meta.get("worktree_branch"), str)
                    and existing_meta.get("worktree_branch").strip()
                    else None
                )
            )
            resolved_archived = (
                bool(archived)
                if archived is not None
                else bool(existing_meta.get("archived", False))
            )
            now = self._utc_now()
            payload = {
                "session_id": session_id,
                "bot_id": resolved_bot_id,
                "project_id": resolved_project_id,
                "title": resolved_title,
                "session_kind": resolved_kind,
                "inbox_item_id": resolved_inbox_id,
                "parent_session_id": resolved_parent_id,
                "forked_from_message_id": resolved_forked_msg,
                "worktree_path": resolved_wt_path,
                "worktree_branch": resolved_wt_branch,
                "archived": resolved_archived,
                "created_at": existing_meta.get("created_at") or now,
                "updated_at": now,
                "messages": messages,
            }
            return self._atomic_write_payload(path, session_id, payload)

    def update_worktree(
        self,
        session_id: str,
        worktree_path: str | None,
        worktree_branch: str | None,
        *,
        bot_id: str | None = None,
        project_id: str | None = None,
    ) -> bool:
        """持久化或更新会话绑定的 Git worktree 路径与分支信息。"""
        try:
            path = self._path_for(session_id)
        except ValueError as e:
            logger.warning(f"[记忆持久化] {e}，无法更新 worktree")
            return False

        with self._lock_for(session_id):
            existing: dict = {}
            if path.exists():
                try:
                    raw = json.loads(path.read_text(encoding="utf-8"))
                    if isinstance(raw, dict):
                        existing = raw
                except (OSError, json.JSONDecodeError):
                    existing = {}
            now = self._utc_now()
            payload = {
                "session_id": session_id,
                "bot_id": bot_id or existing.get("bot_id") or self._infer_bot_id(session_id, None),
                "project_id": project_id or existing.get("project_id"),
                "title": existing.get("title") or "新对话",
                "session_kind": existing.get("session_kind") or "chat",
                "inbox_item_id": existing.get("inbox_item_id"),
                "parent_session_id": existing.get("parent_session_id"),
                "forked_from_message_id": existing.get("forked_from_message_id"),
                "worktree_path": worktree_path,
                "worktree_branch": worktree_branch,
                "archived": bool(existing.get("archived", False)),
                "created_at": existing.get("created_at") or now,
                "updated_at": now,
                "messages": existing.get("messages") if isinstance(existing.get("messages"), list) else [],
            }
            return self._atomic_write_payload(path, session_id, payload)

    def set_archived(self, session_id: str, archived: bool) -> bool:
        """同步归档或恢复子会话可见状态（不清空历史消息）。"""
        try:
            path = self._path_for(session_id)
        except ValueError as e:
            logger.warning(f"[记忆持久化] {e}，无法更新归档状态")
            return False

        with self._lock_for(session_id):
            if not path.exists():
                return False
            try:
                raw = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as e:
                logger.warning(f"[记忆持久化] 读取会话 {session_id} 更新归档状态失败：{e}")
                return False
            if not isinstance(raw, dict):
                raw = {"session_id": session_id, "messages": raw if isinstance(raw, list) else []}
            raw["archived"] = bool(archived)
            raw["updated_at"] = self._utc_now()
            return self._atomic_write_payload(path, session_id, raw)

    def delete(self, session_id: str) -> bool:
        """删除某个会话的磁盘文件；文件本来就不存在也算成功。"""
        try:
            path = self._path_for(session_id)
        except ValueError as e:
            logger.warning(f"[记忆持久化] {e}，无法删除")
            return False

        with self._lock_for(session_id):
            try:
                path.unlink(missing_ok=True)
                return True
            except OSError as e:
                logger.warning(f"[记忆持久化] 删除会话 {session_id} 失败：{e}")
                return False
