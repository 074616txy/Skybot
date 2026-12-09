# app/media/store.py
# =====================================================
# B2-4：自定义收藏表情 & 录屏/普通附件本地持久化仓库
#
# 安全与边界：
#   1. 严格白名单 ID 校验（^emo-[a-f0-9]{12}$ / ^att-[a-f0-9]{12}$），杜绝目录穿越；
#   2. 自定义表情仅允许 png/jpg/jpeg/gif/webp（≤ 5MB）；
#   3. 附件上传继承安全红线，拦截 .env* / secrets.json / 私钥文件（≤ 50MB）；
#   4. 索引文件 index.json 采用临时文件 + os.replace 原子落盘，线程安全。
# =====================================================

from __future__ import annotations

import copy
import json
import mimetypes
import os
import re
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

_PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CUSTOM_EMOJIS_DIR = _PROJECT_ROOT / "data" / "custom_emojis"
DEFAULT_ATTACHMENTS_DIR = _PROJECT_ROOT / "data" / "attachments"

_EMOJI_ID_RE = re.compile(r"^emo-[a-f0-9]{12}$")
_ATT_ID_RE = re.compile(r"^att-[a-f0-9]{12}$")
_SAFE_EXT_RE = re.compile(r"^\.[a-z0-9]{1,10}$")

ALLOWED_EMOJI_EXT_MIME: dict[str, str] = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
}

MAX_EMOJI_BYTES = 5 * 1024 * 1024
MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024


class InvalidMediaIdError(ValueError):
    """非法的媒体资源 ID。"""


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _atomic_write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.tmp.{uuid.uuid4().hex[:6]}")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def _is_sensitive_filename(name: str) -> bool:
    base = Path(name or "").name.strip().lower()
    if not base:
        return False
    if base == ".env" or base.startswith(".env."):
        return True
    if base in ("secrets.json", "id_rsa", "id_ed25519", "credentials.json"):
        return True
    if base.endswith((".pem", ".key", ".p12", ".pfx")):
        return True
    return False


class CustomEmojiStore:
    """用户上传自定义收藏表情持久化仓库（data/custom_emojis/）。"""

    def __init__(self, base_dir: Path | str | None = None):
        self.base_dir = Path(base_dir) if base_dir is not None else DEFAULT_CUSTOM_EMOJIS_DIR
        self._index_path = self.base_dir / "index.json"
        self._lock = threading.Lock()
        self._items: list[dict[str, Any]] = self._load_index()

    def _load_index(self) -> list[dict[str, Any]]:
        if not self._index_path.is_file():
            return []
        try:
            raw = json.loads(self._index_path.read_text(encoding="utf-8"))
        except Exception:
            return []
        items = raw.get("emojis") if isinstance(raw, dict) else raw
        if not isinstance(items, list):
            return []
        valid: list[dict[str, Any]] = []
        for it in items:
            if not isinstance(it, dict):
                continue
            eid = str(it.get("id") or "")
            stored_name = str(it.get("stored_name") or "")
            if _EMOJI_ID_RE.match(eid) and stored_name and (self.base_dir / stored_name).is_file():
                valid.append(it)
        return valid

    def _save_index_locked(self) -> None:
        _atomic_write_json(self._index_path, {"emojis": self._items})

    @staticmethod
    def _public_record(rec: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": rec["id"],
            "label": rec.get("label") or rec.get("filename") or rec["id"],
            "filename": rec.get("filename") or rec.get("stored_name") or "",
            "content_type": rec.get("content_type") or "image/png",
            "size": int(rec.get("size") or 0),
            "url": f"/api/emojis/custom/{rec['id']}/file",
            "created_at": rec.get("created_at") or "",
        }

    def list_emojis(self) -> list[dict[str, Any]]:
        with self._lock:
            return [self._public_record(it) for it in self._items if (self.base_dir / str(it.get("stored_name") or "")).is_file()]

    def save_emoji(
        self,
        *,
        filename: str,
        content_type: str | None,
        data: bytes,
        label: str | None = None,
    ) -> dict[str, Any]:
        if _is_sensitive_filename(filename):
            raise ValueError("安全红线拦截：不允许上传敏感文件")
        if not data:
            raise ValueError("表情文件不能为空")
        if len(data) > MAX_EMOJI_BYTES:
            raise ValueError("自定义表情文件大小不能超过 5MB")

        ext = Path(filename or "").suffix.lower()
        if ext not in ALLOWED_EMOJI_EXT_MIME:
            mime_low = (content_type or "").split(";")[0].strip().lower()
            ext_from_mime = {
                "image/png": ".png",
                "image/jpeg": ".jpg",
                "image/jpg": ".jpg",
                "image/gif": ".gif",
                "image/webp": ".webp",
            }.get(mime_low, "")
            ext = ext_from_mime
        if ext not in ALLOWED_EMOJI_EXT_MIME:
            raise ValueError("仅支持 png / jpg / gif / webp 格式的自定义表情")

        eff_mime = ALLOWED_EMOJI_EXT_MIME[ext]
        eid = f"emo-{uuid.uuid4().hex[:12]}"
        stored_name = f"{eid}{ext}"
        safe_filename = Path(filename or stored_name).name or stored_name
        clean_label = (label or "").strip() or Path(safe_filename).stem[:40] or eid

        record = {
            "id": eid,
            "label": clean_label,
            "filename": safe_filename,
            "stored_name": stored_name,
            "content_type": eff_mime,
            "size": len(data),
            "created_at": _utc_now(),
        }
        with self._lock:
            _atomic_write_bytes(self.base_dir / stored_name, data)
            self._items.insert(0, record)
            self._save_index_locked()
            return self._public_record(record)

    def get_emoji_file(self, emoji_id: str) -> tuple[Path, str, str] | None:
        if not _EMOJI_ID_RE.match(emoji_id):
            raise InvalidMediaIdError(f"非法的表情 ID：{emoji_id!r}")
        with self._lock:
            rec = next((it for it in self._items if it.get("id") == emoji_id), None)
            if rec is None:
                return None
            file_path = self.base_dir / str(rec.get("stored_name") or "")
            if not file_path.is_file():
                return None
            return file_path, str(rec.get("content_type") or "image/png"), str(rec.get("filename") or file_path.name)

    def delete_emoji(self, emoji_id: str) -> bool:
        if not _EMOJI_ID_RE.match(emoji_id):
            raise InvalidMediaIdError(f"非法的表情 ID：{emoji_id!r}")
        with self._lock:
            idx = next((i for i, it in enumerate(self._items) if it.get("id") == emoji_id), -1)
            if idx < 0:
                return False
            rec = self._items.pop(idx)
            stored_name = str(rec.get("stored_name") or "")
            if stored_name:
                target = self.base_dir / stored_name
                if target.is_file():
                    try:
                        target.unlink()
                    except OSError:
                        pass
            self._save_index_locked()
            return True


AttachmentKind = Literal["video", "image", "file"]


class AttachmentStore:
    """录屏与聊天附件持久化仓库（data/attachments/）。"""

    def __init__(self, base_dir: Path | str | None = None):
        self.base_dir = Path(base_dir) if base_dir is not None else DEFAULT_ATTACHMENTS_DIR
        self._index_path = self.base_dir / "index.json"
        self._lock = threading.Lock()
        self._items: dict[str, dict[str, Any]] = self._load_index()

    def _load_index(self) -> dict[str, dict[str, Any]]:
        if not self._index_path.is_file():
            return {}
        try:
            raw = json.loads(self._index_path.read_text(encoding="utf-8"))
        except Exception:
            return {}
        items = raw.get("attachments") if isinstance(raw, dict) else {}
        if not isinstance(items, dict):
            return {}
        valid: dict[str, dict[str, Any]] = {}
        for aid, rec in items.items():
            if isinstance(aid, str) and _ATT_ID_RE.match(aid) and isinstance(rec, dict):
                stored_name = str(rec.get("stored_name") or "")
                if stored_name and (self.base_dir / stored_name).is_file():
                    valid[aid] = rec
        return valid

    def _save_index_locked(self) -> None:
        _atomic_write_json(self._index_path, {"attachments": self._items})

    @staticmethod
    def _classify_kind(filename: str, content_type: str | None) -> AttachmentKind:
        ext = Path(filename or "").suffix.lower()
        mime = (content_type or "").split(";")[0].strip().lower()
        if mime.startswith("video/") or ext in (".webm", ".mp4", ".mov", ".mkv"):
            return "video"
        if mime.startswith("image/") or ext in (".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"):
            return "image"
        return "file"

    @staticmethod
    def _public_record(rec: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": rec["id"],
            "filename": rec.get("filename") or rec["id"],
            "content_type": rec.get("content_type") or "application/octet-stream",
            "size": int(rec.get("size") or 0),
            "kind": rec.get("kind") or "file",
            "url": f"/api/attachments/{rec['id']}/file",
            "created_at": rec.get("created_at") or "",
        }

    def save_attachment(
        self,
        *,
        filename: str,
        content_type: str | None,
        data: bytes,
    ) -> dict[str, Any]:
        clean_name = Path(filename or "attachment.bin").name.strip() or "attachment.bin"
        if _is_sensitive_filename(clean_name):
            raise ValueError("安全红线拦截：禁止上传敏感凭证文件")
        if not data:
            raise ValueError("附件内容不能为空")
        if len(data) > MAX_ATTACHMENT_BYTES:
            raise ValueError("附件大小不能超过 50MB")

        ext = Path(clean_name).suffix.lower()
        if not _SAFE_EXT_RE.match(ext):
            guessed = mimetypes.guess_extension((content_type or "").split(";")[0].strip().lower()) or ""
            ext = guessed.lower() if _SAFE_EXT_RE.match(guessed.lower()) else ".bin"

        eff_mime = (content_type or "").split(";")[0].strip().lower()
        if not eff_mime:
            eff_mime = mimetypes.guess_type(f"x{ext}")[0] or "application/octet-stream"
        if ext == ".webm" and eff_mime in ("", "application/octet-stream"):
            eff_mime = "video/webm"

        kind = self._classify_kind(clean_name, eff_mime)
        aid = f"att-{uuid.uuid4().hex[:12]}"
        stored_name = f"{aid}{ext}"
        record = {
            "id": aid,
            "filename": clean_name,
            "stored_name": stored_name,
            "content_type": eff_mime,
            "size": len(data),
            "kind": kind,
            "created_at": _utc_now(),
        }
        with self._lock:
            _atomic_write_bytes(self.base_dir / stored_name, data)
            self._items[aid] = copy.deepcopy(record)
            self._save_index_locked()
            return self._public_record(record)

    def get_attachment_file(self, attachment_id: str) -> tuple[Path, str, str] | None:
        if not _ATT_ID_RE.match(attachment_id):
            raise InvalidMediaIdError(f"非法的附件 ID：{attachment_id!r}")
        with self._lock:
            rec = self._items.get(attachment_id)
            if rec is None:
                return None
            file_path = self.base_dir / str(rec.get("stored_name") or "")
            if not file_path.is_file():
                return None
            return file_path, str(rec.get("content_type") or "application/octet-stream"), str(rec.get("filename") or file_path.name)
