"""Per-stream leases shared by legacy and managed chat. No P1 config at import."""
from contextlib import contextmanager
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4, uuid5, NAMESPACE_URL

import errno
import hashlib
import json
import os
import tempfile
import threading
from pathlib import Path

import anyio
from starlette.responses import StreamingResponse

from .space_paths import UnsafePathError, checked_path, directory, validate_key
from .space_store import OwnershipError, Space, Kind, Ref

# No unbounded per-ID registry. File locks also serialize independent processes.
_guard = threading.Lock()
_active: set[Path] = set()


def _atomic(path, value):
    f = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    tmp = Path(f.name)
    try:
        with f:
            f.write(json.dumps(value, ensure_ascii=False).encode())
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _read(path):
    try:
        return json.loads(path.read_bytes())
    except ValueError as exc:
        raise OwnershipError("corrupt session") from exc


class StreamLease:
    def __init__(self, sessions, sid):
        self.sessions = sessions
        self.sid = sid
        self.key = hashlib.sha256(os.path.normcase(sid).encode()).hexdigest()
        self.base = directory(Path(sessions.store.base_dir).absolute(), create=True)
        self.root = directory(self.base / "stream-bindings", create=True)
        self.lock = checked_path(self.root, (self.key + ".lock",))
        self.handle = None

    def try_acquire(self):
        with _guard:
            if self.lock in _active:
                return False
            _active.add(self.lock)
        try:
            self.handle = self.lock.open("a+b")
            self.handle.seek(0)
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(self.handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except BaseException as exc:
            busy = (self.handle is not None and isinstance(exc, OSError)
                    and exc.errno in (errno.EAGAIN, errno.EACCES))
            with _guard:
                if self.handle:
                    self.handle.close()
                    self.handle = None
                _active.discard(self.lock)
            if busy:
                return False
            raise

    async def acquire(self):
        while not self.try_acquire():
            await anyio.sleep(0.01)

    def close(self):
        # Closing the descriptor releases its byte-range lock on Windows too.
        with _guard:
            if self.handle is not None:
                self.handle.close()
                self.handle = None
                _active.discard(self.lock)

    def check(self, request):
        self.index = checked_path(self.root, (self.key + ".owner",))
        self.history = checked_path(self.root, (self.key + ".history",))
        bound = self.index.exists()
        self.owner = _read(self.index) if bound else None
        if self.owner is None and (bound or self.history.exists()):
            raise OwnershipError("missing binding")
        if request.workspace_mode is None:
            if self.owner is not None:
                raise OwnershipError("managed session")
            return
        try:
            self.sessions.store.validate_session_id(self.sid)
        except ValueError as exc:
            raise UnsafePathError("session id") from exc
        old = checked_path(self.base, (self.sid + ".json",))
        if old.exists() or any(os.path.normcase(k) == os.path.normcase(self.sid)
                               for k in tuple(self.sessions._sessions)):
            raise OwnershipError("legacy session")
        if self.owner is not None:
            if (not isinstance(self.owner, dict)
                    or self.owner.get("session") != self.sid
                    or self.owner.get("mode") != request.workspace_mode
                    or self.owner.get("project") != (request.project_id or None)
                    or (request.bot_id is not None and self.owner.get("bot") != request.bot_id)):
                raise OwnershipError("wrong space")

    def check_binding(self, store, space, bot):
        self.binding = dict(session=self.sid, mode="studio" if space.project_id else "flow",
                            project=space.project_id, bot=bot, root=str(store.data_root))
        if self.owner is not None and self.binding != self.owner:
            raise OwnershipError("wrong session owner")

    def load(self):
        self.meta = dict(version=0, archived=False, context_start_index=0, title=None)
        if self.owner is None:
            _atomic(self.index, self.binding)
            self.owner = self.binding
        if not self.history.exists():
            return []
        self.meta, messages = decode_history(_read(self.history), self.binding)
        return messages

    def bind_live(self, store):
        # Publish the binding under the same lock used for Bot deletion.
        ref = Ref(Space(self.binding["project"]), Kind.BOT, self.binding["bot"])
        with store._locked():
            store._parents(ref)
            store._load(ref)
            return self.load()

    def save(self, messages):
        self.meta["version"] += 1
        _atomic(self.history, {"owner": self.binding, **self.meta,
                               "messages": identified(messages, self.sid, fresh=True)})

    def delete(self):
        self.history.unlink(missing_ok=True)
        self.index.unlink()


def identified(messages, sid, fresh=False):
    if not isinstance(messages, list):
        raise OwnershipError("invalid history")
    result, seen = [], set()
    for i, msg in enumerate(messages):
        if (not isinstance(msg, dict) or msg.get("role") not in ("user", "assistant")
                or not isinstance(msg.get("content"), str)):
            raise OwnershipError("invalid history")
        key = msg.get("message_id") or msg.get("msg_id")
        if not isinstance(key, str) or not key.strip() or key in seen:
            key = uuid4().hex if fresh else uuid5(NAMESPACE_URL, f"skybot/{sid}/{i}").hex
            while key in seen:
                key = uuid5(NAMESPACE_URL, key).hex
        seen.add(key)
        result.append(dict(msg, message_id=key))
    return result


def decode_history(value, binding):
    if not isinstance(value, dict) or value.get("owner") != binding:
        raise OwnershipError("invalid history owner")
    messages = identified(value.get("messages"), binding["session"])
    meta = dict(version=value.get("version", 1), archived=value.get("archived", False),
                context_start_index=value.get("context_start_index", 0), title=value.get("title"))
    if (type(meta["version"]) is not int or meta["version"] < 1
            or type(meta["archived"]) is not bool
            or type(meta["context_start_index"]) is not int or meta["context_start_index"] < 0
            or meta["title"] is not None and not isinstance(meta["title"], str)):
        raise OwnershipError("invalid session metadata")
    return meta, messages


def bindings(root, sessions, sid=None):
    base = directory(sessions.base_dir.absolute(), allow_missing=True)
    if not base.exists():
        return
    folder = checked_path(base, ("stream-bindings",))
    for file in folder.glob("*.owner"):
        try:
            owner = _read(checked_path(folder, (file.name,)))
            if not isinstance(owner, dict) or owner.get("root") != str(root):
                continue
            key = sessions.validate_session_id(owner["session"])
            if sid is not None and key != sid:
                continue
            space = Space(owner["project"])
            validate_key(owner["bot"])
            if (owner["mode"] != ("studio" if space.project_id else "flow")
                    or hashlib.sha256(os.path.normcase(key).encode()).hexdigest() != file.stem):
                continue
            yield owner, checked_path(folder, (file.stem + ".history",))
        except (FileNotFoundError, ValueError, TypeError, KeyError):
            continue


def session_row(sessions, owner, path, meta, messages):
    return dict(session_id=owner["session"], workspace_mode=owner["mode"],
                bot_id=owner["bot"], project_id=owner["project"], messages=messages,
                **{**meta, "title": meta["title"] or sessions._derive_title(messages)},
                last_message_preview=sessions._derive_last_preview(messages),
                updated_at=datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat())


def managed_sessions(root, sessions, sid=None, *, mode=None, project=None, bot=None):
    for owner, path in bindings(root, sessions, sid):
        if mode and (owner["mode"] != mode or owner["project"] != project):
            continue
        if bot is not None and owner["bot"] != bot:
            continue
        try:
            yield session_row(sessions, owner, path, *decode_history(_read(path), owner))
        except (OSError, ValueError, TypeError, KeyError):
            continue


class BusySession(Exception):
    pass


@contextmanager
def locked_session(manager, store, sid, mode, project, bot=None, create=False, allow_partial=False):
    lease = StreamLease(manager, sid)
    if not lease.try_acquire():
        raise BusySession()
    try:
        lease.check(SimpleNamespace(workspace_mode=mode, project_id=project, bot_id=bot))
        if create:
            if lease.owner is not None:
                raise OwnershipError("existing binding")
        elif lease.owner is None:
            raise FileNotFoundError()
        if not create and not allow_partial and not lease.history.exists():
            raise FileNotFoundError()
        effective_bot = bot if bot is not None else lease.owner.get("bot")
        lease.check_binding(store, Space(project), validate_key(effective_bot))
        yield lease
    finally:
        lease.close()


class LeasedResponse(StreamingResponse):
    """ASGI lifetime, including a failed response.start and an unstarted iterator."""
    def __init__(self, response, lease):
        super().__init__(response.body_iterator, status_code=response.status_code,
                         media_type=response.media_type, background=response.background)
        self.raw_headers = response.raw_headers
        self.lease = lease

    async def aclose(self):
        try:
            with anyio.CancelScope(shield=True):
                await self.body_iterator.aclose()
        finally:
            self.lease.close()

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            await self.aclose()
