"""Isolated Flow/Studio files. Only cooperating callers share the storage lock."""
import hashlib
import json
import os
import tempfile
import threading
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path
from typing import Any

from .space_paths import (
    UnsafePathError, checked_path, directory, validate_key, validate_workspace, workspace_roots,
)

PROJECT_MODES = frozenset({"own", "ask", "accept-edits", "auto", "full-access"})
BOT_MODES = frozenset({"same_as_chat", "ask", "accept_edits", "auto_approve", "full_access"})
PROVIDERS = {"any", "deepseek", "openai", "gemini", "anthropic", "openai_compat"}
_LOCKS: dict[Path, threading.RLock] = {}
_GUARD = threading.Lock()


class OwnershipError(ValueError):
    pass


class Kind(StrEnum):
    PROJECT = "project"
    GROUP = "group"
    BOT = "bot"
    SOUL = "soul"
    MEMORY = "memory"
    TOPIC = "topic"


@dataclass(frozen=True)
class Space:
    project_id: str | None = None

    def __post_init__(self):
        if self.project_id is not None:
            validate_key(self.project_id)

    @property
    def parts(self) -> tuple[str, ...]:
        return ("projects", self.project_id) if self.project_id else ("personal",)


@dataclass(frozen=True)
class Ref:
    space: Space
    kind: Kind
    bot_id: str | None = None
    group_id: str | None = None
    topic: str | None = None

    def __post_init__(self):
        object.__setattr__(self, "kind", Kind(self.kind))
        if not isinstance(self.space, Space):
            raise ValueError("space required")
        studio_only = self.kind in (Kind.PROJECT, Kind.GROUP)
        if studio_only and self.space.project_id is None:
            raise ValueError("project required")
        for value, required, topic in (
            (self.bot_id, not studio_only, False),
            (self.group_id, self.kind == Kind.GROUP, False),
            (self.topic, self.kind == Kind.TOPIC, True),
        ):
            if required:
                validate_key(value, topic=topic)
            elif value is not None:
                raise ValueError("unexpected reference field")

    @property
    def parts(self) -> tuple[str, ...]:
        root = self.space.parts
        if self.kind == Kind.PROJECT:
            return (*root, "project.json")
        if self.kind == Kind.GROUP:
            return (*root, "groups", self.group_id, "group.json")
        home = (*root, "bots", self.bot_id)
        if self.kind == Kind.TOPIC:
            return (*home, "memory", self.topic + ".md")
        return (*home, {Kind.BOT: "bot.json", Kind.SOUL: "SOUL.md",
                        Kind.MEMORY: "MEMORY.md"}[self.kind])


@dataclass(frozen=True)
class Snapshot:
    value: dict[str, Any] | str
    etag: str


class VersionConflictError(Exception):
    def __init__(self, ref: Ref, expected_etag: str | None, latest_etag: str | None,
                 message: str = "stored version changed"):
        super().__init__(message)
        self.ref = ref
        self.expected_etag = expected_etag
        self.latest_etag = latest_etag
        self.message = message


def _etag(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def _name(value: Any) -> None:
    if not isinstance(value, str) or not value.strip():
        raise ValueError("nonempty name required")


class SpaceStore:
    def __init__(self, data_root: Path, workspace_base: Path | Sequence[Path]):
        self.workspace_base = workspace_roots(workspace_base)
        self.data_root = directory(data_root, create=True)
        with _GUARD:
            self._mutex = _LOCKS.setdefault(self.data_root, threading.RLock())

    @contextmanager
    def _locked(self) -> Iterator[None]:
        with self._mutex:
            lock = checked_path(self.data_root, (".space.lock",))
            with lock.open("a+b") as handle:
                if os.name == "nt":
                    import msvcrt

                    handle.seek(0)
                    msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
                    try:
                        yield
                    finally:
                        handle.seek(0)
                        msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl

                    fcntl.flock(handle, fcntl.LOCK_EX)
                    try:
                        yield
                    finally:
                        fcntl.flock(handle, fcntl.LOCK_UN)

    def _path(self, ref: Ref) -> Path:
        return checked_path(self.data_root, ref.parts)

    def _parents(self, ref: Ref) -> None:
        if ref.space.project_id and ref.kind != Kind.PROJECT:
            self._load(Ref(ref.space, Kind.PROJECT))
        if ref.kind in (Kind.SOUL, Kind.MEMORY, Kind.TOPIC):
            self._load(Ref(ref.space, Kind.BOT, ref.bot_id))

    def _validate(self, ref: Ref, value: Any) -> None:
        if ref.kind in (Kind.SOUL, Kind.MEMORY, Kind.TOPIC):
            if not isinstance(value, str) or value.startswith("\ufeff"):
                raise ValueError("BOM-free text required")
            return
        pid = ref.space.project_id
        # Legacy personal bot files predate explicit ownership fields.
        if ref.kind == Kind.BOT and pid is None and isinstance(value, dict):
            value.setdefault("project_id", None)
            value.setdefault("scope", "personal")
        if not isinstance(value, dict) or "project_id" not in value or value["project_id"] != pid:
            raise OwnershipError("project mismatch")
        _name(value.get("name"))
        if ref.kind == Kind.BOT:
            if value.get("id") != ref.bot_id or value.get("scope") != ("project" if pid else "personal"):
                raise OwnershipError("bot mismatch")
            mode = value.get("permission_mode", "ask")
            if not isinstance(mode, str) or mode not in BOT_MODES:
                raise ValueError("invalid bot permissions")
            provider = value.get("provider", "any")
            if not isinstance(provider, str) or provider not in PROVIDERS:
                raise ValueError("invalid provider")
            for key in ("role", "default_model"):
                if value.get(key) is not None and not isinstance(value[key], str):
                    raise ValueError("invalid bot configuration")
            return
        if ref.kind == Kind.PROJECT:
            mode = value.get("permission_mode")
            if not isinstance(mode, str) or mode not in PROJECT_MODES:
                raise ValueError("invalid project permissions")
            if not isinstance(value.get("workspace_root"), str) or "default_manager_bot" not in value:
                raise ValueError("workspace and manager fields required")
            validate_workspace(Path(value["workspace_root"]), self.workspace_base,
                               data_root=self.data_root)
            manager = value["default_manager_bot"]
            members = [] if manager is None else [manager]
        else:
            if value.get("group_id") != ref.group_id:
                raise OwnershipError("group mismatch")
            members = value.get("bot_ids")
            if not isinstance(members, list):
                raise ValueError("bot_ids list required")
        # Validate referenced bot metadata directly, without recursing into project.
        for bot in members:
            try:
                self._load(Ref(ref.space, Kind.BOT, bot))
            except FileNotFoundError as exc:
                raise OwnershipError("bot outside project") from exc

    def _load(self, ref: Ref) -> Snapshot:
        raw = self._path(ref).read_bytes()
        try:
            text = raw.decode("utf-8")
            value = json.loads(text) if ref.kind in (Kind.PROJECT, Kind.GROUP, Kind.BOT) else text
            self._validate(ref, value)
        except (OwnershipError, UnsafePathError):
            raise
        except (TypeError, ValueError) as exc:
            raise OwnershipError("invalid stored content") from exc
        return Snapshot(value, _etag(raw))

    def assert_owner(self, ref: Ref) -> None:
        self.read(ref)

    def read(self, ref: Ref) -> Snapshot:
        with self._locked():
            self._parents(ref)
            return self._load(ref)

    def _replace(self, ref: Ref, raw: bytes) -> None:
        path = self._path(ref)
        directory(path.parent, create=True)
        tmp = tempfile.NamedTemporaryFile(dir=path.parent, prefix=".space-", delete=False)
        temp = Path(tmp.name)
        try:
            with tmp:
                tmp.write(raw)
                tmp.flush()
                os.fsync(tmp.fileno())
            os.replace(temp, self._path(ref))
        finally:
            temp.unlink(missing_ok=True)

    def _check_write(self, ref: Ref, value: Any, expected: str | None) -> None:
        self._parents(ref)
        path = self._path(ref)
        current = self._load(ref) if path.exists() else None
        latest = current.etag if current else None
        if latest != expected:
            raise VersionConflictError(ref, expected, latest)
        if current is None and ref.kind in (Kind.PROJECT, Kind.GROUP, Kind.BOT):
            if path.parent.exists() and any(path.parent.iterdir()):
                raise OwnershipError("nonempty unowned home")
            if ref.kind == Kind.PROJECT and isinstance(value, dict) and value.get("default_manager_bot") is not None:
                raise ValueError("create project before assigning manager")

    def create_project_with_workspace(self, ref: Ref, value: dict[str, Any]) -> tuple[dict, str]:
        if ref.kind != Kind.PROJECT:
            raise ValueError("project required")
        with self._locked():
            self._check_write(ref, value, None)
            root = validate_workspace(Path(value["workspace_root"]), self.workspace_base,
                                      data_root=self.data_root, create=True)
            project = dict(value, workspace_root=str(root))
            return project, self._save(ref, project)

    def _write(self, ref: Ref, value: Any, expected: str | None) -> str:
        self._check_write(ref, value, expected)
        return self._save(ref, value)

    def _save(self, ref: Ref, value: Any) -> str:
        if isinstance(value, dict):
            value = value.copy()
        self._validate(ref, value)
        if isinstance(value, dict):
            value = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
        raw = value.encode("utf-8")
        self._replace(ref, raw)
        return _etag(raw)

    def write(self, ref: Ref, value: dict[str, Any] | str, *, expected_etag: str | None) -> str:
        with self._locked():
            return self._write(ref, value, expected_etag)

    def ensure_bot(self, space: Space, bot_id: str, name: str) -> None:
        bot = Ref(space, Kind.BOT, bot_id)
        _name(name)
        with self._locked():
            self._parents(bot)
            if self._path(bot).exists():
                self._load(bot)
            else:
                self._write(bot, {
                    "id": bot_id, "name": name, "project_id": space.project_id,
                    "scope": "project" if space.project_id else "personal",
                    "role": "个人助手", "provider": "any", "default_model": None,
                    "permission_mode": "ask",
                }, None)
            directory(checked_path(self.data_root, (*bot.parts[:-1], "memory")), create=True)
            for kind, seed in ((Kind.SOUL, f"# {name}\n"), (Kind.MEMORY, "")):
                ref = Ref(space, kind, bot_id)
                if self._path(ref).exists():
                    self._load(ref)
                else:
                    self._write(ref, seed, None)

    def _list(self, parts: tuple[str, ...], kind: Kind, space: Space | None = None,
              bot_id: str | None = None) -> list[str]:
        parent = checked_path(self.data_root, parts)
        if not parent.exists():
            return []
        keys = []
        for entry in parent.iterdir():
            if entry.name.startswith("."):
                continue
            try:
                if kind == Kind.TOPIC:
                    if entry.suffix != ".md":
                        continue
                    key = validate_key(entry.stem, topic=True)
                    ref = Ref(space, kind, bot_id, topic=key)
                else:
                    key = validate_key(entry.name)
                    if kind == Kind.PROJECT:
                        ref = Ref(Space(key), kind)
                    elif kind == Kind.GROUP:
                        ref = Ref(space, kind, group_id=key)
                    else:
                        ref = Ref(space, kind, key)
            except UnsafePathError:
                continue
            try:
                if self._path(ref).is_file():
                    self._load(ref)
                    keys.append(key)
            except (OwnershipError, UnsafePathError, FileNotFoundError, NotADirectoryError):
                if kind != Kind.BOT or space.project_id is not None:
                    raise
        return sorted(keys)

    def list_projects(self) -> list[str]:
        with self._locked():
            return self._list(("projects",), Kind.PROJECT)

    def list_groups(self, project_id: str) -> list[str]:
        space = Space(validate_key(project_id))
        with self._locked():
            self._load(Ref(space, Kind.PROJECT))
            return self._list((*space.parts, "groups"), Kind.GROUP, space)

    def list_bots(self, space: Space) -> list[str]:
        with self._locked():
            if space.project_id:
                self._load(Ref(space, Kind.PROJECT))
            return self._list((*space.parts, "bots"), Kind.BOT, space)

    def list_memory_topics(self, space: Space, bot_id: str) -> list[str]:
        bot = Ref(space, Kind.BOT, bot_id)
        with self._locked():
            self._parents(bot)
            self._load(bot)
            return self._list((*bot.parts[:-1], "memory"), Kind.TOPIC, space, bot_id)
