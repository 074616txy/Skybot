"""Local /chat/stream boundary. Only explicit managed requests resolve P1 roots."""
from copy import deepcopy
from dataclasses import dataclass
from pathlib import Path, PureWindowsPath
import threading

import anyio
from fastapi import Depends
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from starlette.concurrency import run_in_threadpool
from starlette.responses import StreamingResponse

from . import p1_router as api
from .settings_usage import record_done
from .agents.skybot import Skybot
from .core.approvals import normalize_permission_level, should_require_approval
from .core.models import resolve
from .memory.session_memory import SessionMemory
from .schemas.chat import ChatRequest, MissingStreamId
from .space_paths import UnsafePathError, checked_path, validate_workspace
from .space_store import Kind, OwnershipError, Ref, Space
from .stream_session import LeasedResponse, StreamLease
from .tools.calculator import LOCAL_TOOL_DEFINITIONS, TOOL_NAME
from .tools.workspace import (
    TOOL_LIST_FILES, TOOL_READ_FILE, WORKSPACE_READONLY_TOOL_DEFINITIONS, resolve_sandbox_path,
)


def store_factory():
    # FastAPI resolves only the factory, never its root dependencies, for P0.
    return lambda: api.get_store(api.get_data_root(), api.get_workspace_base())


class StreamRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request):
            try:
                return await handler(request)
            except RequestValidationError as exc:
                if isinstance(exc.body, dict) and exc.body.get("workspace_mode") is not None:
                    return api.error(422, "invalid_request", "Check stream fields and types.")
                raise
        return handle


_LEVELS = ("own", "ask", "accept_edits", "auto_approve", "full_access")


@dataclass(frozen=True)
class StreamPolicy:
    mode: str
    permission: str
    root: Path | None
    allowed: tuple[Path, ...]
    data: Path

    def readable(self, name):
        return (self.mode == "studio" and name in (TOOL_LIST_FILES, TOOL_READ_FILE)
                and not should_require_approval(name, self.permission))

    def tools(self):
        return deepcopy([*LOCAL_TOOL_DEFINITIONS, *(
            t for t in WORKSPACE_READONLY_TOOL_DEFINITIONS if self.readable(t["function"]["name"])
        )])

    def allows(self, name, args, root, mode, permission):
        if (mode, permission, root) != (self.mode, self.permission, str(self.root) if self.root else None):
            return False
        if not isinstance(args, dict):
            return False
        if name == TOOL_NAME:
            return True
        if not self.readable(name) or not self.root:
            return False
        try:
            validate_workspace(self.root, self.allowed, data_root=self.data)
            raw = args.get("path", ".")
            if not isinstance(raw, str) or PureWindowsPath(raw.strip()).anchor:
                return False
            path = checked_path(self.root, Path(raw.strip()).parts)
            if path != resolve_sandbox_path(root, raw):
                return False
            # The legacy lister stats children. Reject aliases before it can follow them.
            if name == TOOL_LIST_FILES:
                for child in path.iterdir():
                    checked_path(path, (child.name,))
            return True
        except (ValueError, OSError, RuntimeError):
            return False


def preflight(req, lease, factory):
    req.check_stream_space()
    lease.check(req)
    store = factory()
    space = Space(req.project_id or None)
    bot_id = req.bot_id
    root, permission = None, "own"
    if lease.owner and lease.owner.get("root") != str(store.data_root):
        raise OwnershipError("storage changed")
    if space.project_id:
        project = store.read(Ref(space, Kind.PROJECT)).value
        root = validate_workspace(Path(project["workspace_root"]), store.workspace_base,
                                  data_root=store.data_root)
        if root.is_relative_to(lease.base) or lease.base.is_relative_to(root):
            raise UnsafePathError("session storage overlap")
        if bot_id is None:
            bot_id = project["default_manager_bot"]
            if not bot_id:
                raise MissingStreamId()
    lease.check_binding(store, space, bot_id)
    bot, soul, memory = (store.read(Ref(space, kind, bot_id)).value
                         for kind in (Kind.BOT, Kind.SOUL, Kind.MEMORY))
    if root:
        levels = (project["permission_mode"], bot.get("permission_mode", "ask"), req.permission_mode)
        permission = min((normalize_permission_level(x) for x in levels if x and x != "same_as_chat"),
                         key=_LEVELS.index)
    profile = resolve((req.model_id or "").strip() or bot.get("default_model"))
    if bot.get("provider", "any") not in ("any", profile.provider):
        raise ValueError("model provider mismatch")
    prompt = f"角色\n{bot.get('role') or bot['name']}\n\nSOUL.md\n{soul}\n\nMEMORY.md\n{memory}"
    policy = StreamPolicy(req.workspace_mode, permission, root, store.workspace_base, store.data_root)
    history = SessionMemory(max_rounds=lease.sessions.max_rounds, initial_messages=lease.bind_live(store))
    stream = Skybot(memory=history).stream_chat(
        question=req.question, user_context=req.user_context, profile=profile,
        system_prompt=prompt, bot_id=bot_id, project_id=space.project_id, session_id=req.session_id,
        workspace_mode=policy.mode, permission_mode=permission, workspace_root=str(root) if root else None,
        reasoning_effort=req.reasoning_effort, is_steer=req.is_steer, stream_policy=policy,
    )
    return stream, history, bot_id, getattr(profile, "id", req.model_id), store.data_root


class _Reader:
    """A blocked synchronous provider must not hold the HTTP lease after disconnect."""
    def __init__(self, stream):
        self.stream = stream
        self.guard = threading.Lock()
        self.running = self.closed = False

    def step(self):
        with self.guard:
            if self.closed:
                return None
            self.running = True
        try:
            return next(self.stream, None)
        finally:
            with self.guard:
                self.running = False
                close = self.closed
            if close:
                self.stream.close()

    def close(self):
        # A running generator can only be closed once next() returns. This
        # worker has isolated memory; only the HTTP task can commit history.
        with self.guard:
            self.closed = True
            if self.running:
                return
        self.stream.close()


def managed_response(req, lease, factory, sse):
    stream, history, bot, model, data_root = preflight(req, lease, factory)
    reader = _Reader(stream)

    async def events():
        meta = {"bot_id": bot}
        try:
            while (event := await anyio.to_thread.run_sync(reader.step, abandon_on_cancel=True)) is not None:
                meta.update({k: event[k] for k in ("run_id", "bot_id") if k in event})
                if event["type"] == "done":
                    await run_in_threadpool(lease.save, history.get_messages())
                    await run_in_threadpool(record_done, event, bot, model, data_root)
                elif event["type"] == "error" and "code" not in event:
                    event = {**meta, "type": "error", "message": "生成中断，请重试。"}
                yield sse(event).encode("utf-8")
        except Exception:
            yield sse({**meta, "type": "error", "message": "本轮未完成，请重试。"}).encode("utf-8")
        finally:
            reader.close()

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def install_stream(app, post, sessions, legacy, sse):
    app.state.stream_sessions = sessions

    async def chat_stream(request: ChatRequest, factory=Depends(store_factory)):
        lease = None
        try:
            lease = await run_in_threadpool(StreamLease, sessions, request.session_id)
            await lease.acquire()
            if request.workspace_mode is None:
                await run_in_threadpool(lease.check, request)
                response = await run_in_threadpool(legacy, request)
            else:
                response = await run_in_threadpool(managed_response, request, lease, factory, sse)
            result = LeasedResponse(response, lease)
            lease = None  # response owns it from here
            return result
        except Exception as exc:
            if isinstance(exc, OwnershipError):
                return api.error(403, "ownership_error", "Invalid ownership or reference.")
            if request.workspace_mode is None:
                raise
            if isinstance(exc, MissingStreamId):
                return api.error(422, "invalid_request", "Missing project or Bot ID.")
            if isinstance(exc, api.ConfigurationError):
                return api.error(503, "storage_not_configured", str(exc))
            if isinstance(exc, UnsafePathError):
                return api.error(400, "unsafe_path", "Invalid key or unsafe path.")
            if isinstance(exc, FileNotFoundError):
                return api.error(404, "not_found", "Resource or parent not found.")
            if isinstance(exc, ValueError):
                return api.error(400, "invalid_value", "Invalid override or model.")
            return api.error(500, "internal_error", "Unable to start stream.")
        finally:
            if lease is not None:
                lease.close()

    # FastAPI.post has no route_class_override. Scope it to this synchronous
    # registration only, before startup. Other endpoints keep native validation.
    original = app.router.route_class
    try:
        app.router.route_class = StreamRoute
        post(chat_stream)
    finally:
        app.router.route_class = original
    return chat_stream
