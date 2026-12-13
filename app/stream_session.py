"""Per-stream leases shared by legacy and managed chat. No P1 config at import."""
import errno
import hashlib
import json
import os
import tempfile
import threading
from pathlib import Path

import anyio
from starlette.responses import StreamingResponse

from .space_paths import UnsafePathError, checked_path, directory
from .space_store import OwnershipError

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
        if self.owner is None:
            _atomic(self.index, self.binding)
        if not self.history.exists():
            return []
        value = _read(self.history)
        if not isinstance(value, dict) or value.get("owner") != self.binding:
            raise OwnershipError("invalid history owner")
        messages = value.get("messages")
        if not isinstance(messages, list) or any(
            not isinstance(m, dict) or m.get("role") not in ("user", "assistant")
            or not isinstance(m.get("content"), str) for m in messages
        ):
            raise OwnershipError("invalid history")
        return messages

    def save(self, messages):
        _atomic(self.history, {"owner": self.binding, "messages": messages})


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
