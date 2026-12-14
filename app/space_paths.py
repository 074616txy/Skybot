"""Filesystem boundaries for local, trusted storage roots."""
import os
import re
import stat
from collections.abc import Sequence
from pathlib import Path, PureWindowsPath


class UnsafePathError(ValueError):
    pass


_DEVICE = re.compile(r"CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]", re.I)
_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
_TOPIC = re.compile(r"[A-Za-z0-9\u3400-\u9fff][A-Za-z0-9_\u3400-\u9fff-]{0,63}")


def validate_key(value: str, *, topic: bool = False) -> str:
    pattern = _TOPIC if topic else _ID
    if not isinstance(value, str) or not pattern.fullmatch(value) or _DEVICE.fullmatch(value):
        raise UnsafePathError("invalid storage key")
    return value


def _component(name: str) -> None:
    if (not name or name.endswith((" ", ".")) or re.search(r'[<>:"/\\|?*\x00-\x1f]', name)
            or _DEVICE.fullmatch(name.split(".")[0].rstrip())):
        raise UnsafePathError("unsafe path component")


def _inspect(path: Path) -> bool:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    if (stat.S_ISLNK(info.st_mode)
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or (stat.S_ISREG(info.st_mode) and info.st_nlink > 1)):
        raise UnsafePathError("linked storage path")
    if not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode)):
        raise UnsafePathError("unexpected file type")
    return True


def directory(path: Path, *, create: bool = False, allow_missing: bool = False) -> Path:
    path = Path(path)
    if not path.is_absolute() or str(path).startswith(("//", "\\\\")):
        raise UnsafePathError("absolute local directory required")
    cursor = Path(path.anchor)
    for name in path.parts[1:]:
        _component(name)
    for name in path.parts[1:]:
        cursor /= name
        if not _inspect(cursor):
            if allow_missing:
                return cursor.parent.resolve(strict=True) / path.relative_to(cursor.parent)
            if not create:
                raise UnsafePathError("missing directory")
            cursor.mkdir(exist_ok=True)
            _inspect(cursor)
        if not cursor.is_dir():
            raise UnsafePathError("directory required")
    return cursor.resolve(strict=True)


def checked_path(root: Path, parts: tuple[str, ...]) -> Path:
    base = directory(root)
    cursor = base
    for name in parts:
        _component(name)
        candidate = cursor / name
        if _inspect(candidate):
            resolved = candidate.resolve(strict=True)
            if resolved.parent != cursor or resolved != candidate or resolved.name != name:
                raise UnsafePathError("unexpected path alias")
        cursor = candidate
    return cursor


def workspace_roots(allowed: Path | Sequence[Path]) -> tuple[Path, ...]:
    roots = (allowed,) if isinstance(allowed, (str, os.PathLike)) else tuple(allowed)
    if not roots:
        raise UnsafePathError("empty workspace allowlist")
    return tuple(directory(root) for root in roots)


def validate_workspace(path: Path, allowed: Path | Sequence[Path], *,
                       data_root: Path | None = None, create: bool = False,
                       allow_missing_data: bool = False) -> Path:
    # Reject Windows drive-relative and device paths even on POSIX hosts.
    win = PureWindowsPath(path)
    if win.drive and (not win.root or win.drive.startswith("\\\\")):
        raise UnsafePathError("invalid workspace drive")
    actual = directory(path, allow_missing=create)
    if not any(actual.is_relative_to(root) for root in workspace_roots(allowed)):
        raise UnsafePathError("workspace outside allowed roots")
    if data_root is not None:
        data = directory(data_root, allow_missing=allow_missing_data)
        if actual.is_relative_to(data) or data.is_relative_to(actual):
            raise UnsafePathError("workspace overlaps storage")
    if create:
        directory(actual, create=True)
        return validate_workspace(actual, allowed, data_root=data_root,
                                  allow_missing_data=allow_missing_data)
    return actual
