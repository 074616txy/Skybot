"""P1 only. No configuration or filesystem access at import time."""
import os
import re
import shutil
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import ValidationError
from starlette.exceptions import HTTPException

from .schemas import p1 as m
from .stream_session import BusySession, bindings, locked_session
from .space_paths import UnsafePathError, checked_path, validate_workspace, workspace_roots
from .space_store import Kind, OwnershipError, Ref, Space, SpaceStore, VersionConflictError

ROOT = Path(__file__).resolve().parents[1]


class ConfigurationError(Exception):
    pass


def get_data_root() -> Path:
    return Path(os.getenv("SKYBOT_P1_DATA_ROOT", str(ROOT / "data")))


def get_workspace_base() -> tuple[Path, ...] | None:
    raw = os.getenv("SKYBOT_P1_WORKSPACE_BASE")
    if raw is None:
        return None
    return tuple(Path(part) for part in raw.split(os.pathsep))


def get_store(data_root: Path = Depends(get_data_root),
              workspace_base: Path | tuple[Path, ...] | None = Depends(get_workspace_base)) -> SpaceStore:
    try:
        if workspace_base is None:
            roots = (validate_workspace(ROOT / "workspaces", ROOT, data_root=data_root,
                                        create=True, allow_missing_data=True),)
        else:
            roots = workspace_roots(workspace_base)
    except (ValueError, OSError, RuntimeError) as exc:
        raise ConfigurationError("Set SKYBOT_P1_WORKSPACE_BASE to existing absolute local "
                                 "directories separated by os.pathsep.") from exc
    try:
        return SpaceStore(data_root, roots)
    except (ValueError, OSError, RuntimeError) as exc:
        raise ConfigurationError("Check SKYBOT_P1_DATA_ROOT (writable absolute local directory) "
                                 "and SKYBOT_P1_WORKSPACE_BASE.") from exc


Store = Annotated[SpaceStore, Depends(get_store)]


def error(status: int, code: str, message: str):
    return JSONResponse(m.ErrorBody(code=code, message=message).model_dump(), status_code=status)


class P1Route(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def wrapped(request: Request):
            try:
                return await handle(request)
            except RequestValidationError:
                return error(422, "invalid_request", "Check required fields, types and formats.")
            except HTTPException as exc:
                if exc.status_code == 400:
                    return error(400, "invalid_request", "Unable to parse request body.")
                return error(500, "internal_error", "Unable to process request.")
            except BusySession:
                return error(409, "session_busy", "Session has an active lease.")
            except ConfigurationError as exc:
                return error(503, "storage_not_configured", str(exc))
            except VersionConflictError as exc:
                body = m.ConflictBody(code="version_conflict", message=exc.message,
                                      expected_etag=exc.expected_etag, latest_etag=exc.latest_etag)
                return JSONResponse(body.model_dump(), status_code=409)
            except FileNotFoundError:
                return error(404, "not_found", "Resource or parent not found.")
            except OwnershipError:
                return error(403, "ownership_error", "Invalid ownership or project reference.")
            except UnsafePathError:
                return error(400, "unsafe_path", "Invalid key or unsafe path.")
            except ValidationError:
                return error(500, "internal_error", "Invalid stored response.")
            except ValueError:
                return error(400, "invalid_value", "Invalid resource value.")
            except Exception:
                return error(500, "internal_error", "Unable to process resource.")

        return wrapped


router = APIRouter(prefix="/api/p1", route_class=P1Route, responses={
    status: {"model": m.ConflictBody if status == 409 else m.ErrorBody}
    for status in (400, 403, 404, 409, 422, 500, 503)
})
PROJECTS = "/studio/projects"
PROJECT = PROJECTS + "/{project_id}"
GROUPS = PROJECT + "/groups"
GROUP = GROUPS + "/{group_id}"


def _view(model, value, etag):
    # Preserve private extension fields on disk but never expose them.
    return model(etag=etag, **{k: value[k] for k in model.model_fields if k != "etag"})


def _bot(value, etag):
    return _view(m.BotView, {"role": None, "provider": "any", "default_model": None,
                            "permission_mode": "ask", **value}, etag)


def _update(store, ref, body):
    previous = store.read(ref)
    value = {**previous.value, **body.model_dump(exclude={"expected_etag"})}
    if ref.kind == Kind.PROJECT:
        value["workspace_root"] = _workspace(store, body.workspace_root)
    return value, store.write(ref, value, expected_etag=body.expected_etag)


def _workspace(store, path):
    return str(validate_workspace(Path(path), store.workspace_base, data_root=store.data_root))


@router.get(PROJECTS)
def projects(store: Store) -> m.IdList:
    return m.IdList(ids=store.list_projects())


@router.post(PROJECTS, status_code=201)
def create_project(body: m.ProjectCreate, store: Store) -> m.ProjectView:
    ref = Ref(Space(body.project_id), Kind.PROJECT)
    value = body.model_dump(exclude={"auto_create_workspace"})
    value["default_manager_bot"] = None
    if body.auto_create_workspace:
        try:
            value, etag = store.create_project_with_workspace(ref, value)
        except OSError as exc:
            raise ConfigurationError("Check workspace and storage permissions.") from exc
        return _view(m.ProjectView, value, etag)
    value["workspace_root"] = _workspace(store, body.workspace_root)
    return _view(m.ProjectView, value, store.write(ref, value, expected_etag=None))


@router.get(PROJECT)
def project(project_id: str, store: Store) -> m.ProjectView:
    snap = store.read(Ref(Space(project_id), Kind.PROJECT))
    return _view(m.ProjectView, snap.value, snap.etag)


@router.put(PROJECT)
def update_project(project_id: str, body: m.ProjectUpdate, store: Store) -> m.ProjectView:
    return _view(m.ProjectView, *_update(store, Ref(Space(project_id), Kind.PROJECT), body))


@router.get(GROUPS)
def groups(project_id: str, store: Store) -> m.IdList:
    return m.IdList(ids=store.list_groups(project_id))


@router.post(GROUPS, status_code=201)
def create_group(project_id: str, body: m.GroupCreate, store: Store) -> m.GroupView:
    ref = Ref(Space(project_id), Kind.GROUP, group_id=body.group_id)
    value = dict(body.model_dump(), project_id=project_id)
    return _view(m.GroupView, value, store.write(ref, value, expected_etag=None))


@router.get(GROUP)
def group(project_id: str, group_id: str, store: Store) -> m.GroupView:
    snap = store.read(Ref(Space(project_id), Kind.GROUP, group_id=group_id))
    return _view(m.GroupView, snap.value, snap.etag)


@router.put(GROUP)
def update_group(project_id: str, group_id: str, body: m.GroupUpdate, store: Store) -> m.GroupView:
    ref = Ref(Space(project_id), Kind.GROUP, group_id=group_id)
    return _view(m.GroupView, *_update(store, ref, body))


def personal() -> Space:
    return Space()


def studio(project_id: str) -> Space:
    return Space(project_id)


# Keep the original 30-operation contract separately mountable.
deletions = APIRouter(prefix="/api/p1", route_class=P1Route)


def session_manager(request: Request):
    state = request.app.state
    if hasattr(state, "stream_sessions"):
        return state.stream_sessions
    return SimpleNamespace(store=state.workstation().sessions, _sessions={})


def match_tag(if_match, expected_etag, pattern=r"[a-f0-9]{64}"):
    tag = if_match if if_match is not None else expected_etag
    if tag and len(tag) >= 2 and tag[0] == tag[-1] == '"':
        tag = tag[1:-1]
    if not tag or not re.fullmatch(pattern, tag) or (expected_etag is not None and tag != expected_etag):
        raise ValueError("missing or conflicting version")
    return tag


def _delete_bot(store, ref, manager, tag, purge):
    space, bot = ref.space, ref.bot_id
    with store._locked(), ExitStack() as leases:
        store._check_write(ref, None, tag)
        if space.project_id:
            project = store._load(Ref(space, Kind.PROJECT)).value
            if project["default_manager_bot"] == bot:
                return error(409, "default_manager", "Bot is the project default manager.")
            for key in store._list((*space.parts, "groups"), Kind.GROUP, space):
                group = store._load(Ref(space, Kind.GROUP, group_id=key)).value
                if bot in group["bot_ids"]:
                    return error(409, "group_reference", "Bot belongs to a project group.")

        # New bindings require the store lock. Never wait on a stream holding
        # a session lease while it waits for this lock.
        owned = []
        for owner, _ in bindings(store.data_root, manager.store):
            if owner["bot"] == bot and owner["project"] == space.project_id:
                lease = leases.enter_context(locked_session(
                    manager, store, owner["session"], owner["mode"], space.project_id, bot,
                    allow_partial=True))
                if purge:
                    lease.load()
                    owned.append(lease)
        home = store._path(ref).parent
        for entry in home.rglob("*"):
            checked_path(home, entry.relative_to(home).parts)
        shutil.rmtree(home)
        for lease in owned:
            lease.delete()
    return Response(status_code=204)


def _register_bots(base, resolve_space):
    """Bind only Studio to a project path parameter. Flow has no project selector."""
    context = Annotated[Space, Depends(resolve_space)]
    bot = base + "/{bot_id}"
    topics = bot + "/memory/topics"

    @router.get(base)
    def bots(space: context, store: Store) -> m.IdList:
        return m.IdList(ids=store.list_bots(space))

    @router.post(base)
    def initialize(body: m.BotInit, space: context, store: Store) -> m.BotView:
        store.ensure_bot(space, body.id, body.name)
        return detail(body.id, space, store)

    @router.get(bot)
    def detail(bot_id: str, space: context, store: Store) -> m.BotView:
        snap = store.read(Ref(space, Kind.BOT, bot_id))
        return _bot(snap.value, snap.etag)

    @router.put(bot)
    def update(bot_id: str, body: m.BotUpdate, space: context, store: Store) -> m.BotView:
        return _bot(*_update(store, Ref(space, Kind.BOT, bot_id), body))

    @router.get(topics)
    def list_topics(bot_id: str, space: context, store: Store) -> m.TopicList:
        return m.TopicList(topics=store.list_memory_topics(space, bot_id))

    @deletions.delete(topics + "/{topic}", status_code=204)
    def delete_topic(bot_id: str, topic: str, space: context, store: Store,
                     if_match: Annotated[str | None, Header()] = None,
                     expected_etag: str | None = None):
        if topic.casefold() in ("memory", "memory.md"):
            return error(400, "protected_memory", "Main MEMORY cannot be deleted.")
        ref = Ref(space, Kind.TOPIC, bot_id, topic=topic)
        store.assert_owner(ref)
        with store._locked():
            store._check_write(ref, None, match_tag(if_match, expected_etag))
            store._path(ref).unlink()
        return Response(status_code=204)

    @deletions.delete(bot, status_code=204)
    def delete_bot(request: Request, bot_id: str, space: context, store: Store,
                   if_match: Annotated[str | None, Header()] = None,
                   expected_etag: str | None = None, delete_sessions: bool = False):
        ref = Ref(space, Kind.BOT, bot_id)
        store.assert_owner(ref)
        return _delete_bot(store, ref, session_manager(request),
                           match_tag(if_match, expected_etag), delete_sessions)

    def register_text(suffix, kind):
        def fixed(bot_id: str, space: context):
            return Ref(space, kind, bot_id)

        def themed(bot_id: str, topic: str, space: context):
            return Ref(space, Kind.TOPIC, bot_id, topic=topic)

        reference = Annotated[Ref, Depends(themed if kind == Kind.TOPIC else fixed)]

        @router.get(bot + suffix)
        def read_text(ref: reference, store: Store) -> m.TextView:
            snap = store.read(ref)
            return m.TextView(content=snap.value, etag=snap.etag)

        @router.put(bot + suffix)
        def write_text(body: m.TextWrite, ref: reference, store: Store) -> m.TextView:
            etag = store.write(ref, body.content, expected_etag=body.expected_etag)
            return m.TextView(content=body.content, etag=etag)

    register_text("/soul", Kind.SOUL)
    register_text("/memory", Kind.MEMORY)
    register_text("/memory/topics/{topic}", Kind.TOPIC)


_register_bots("/flow/bots", personal)
_register_bots(PROJECT + "/bots", studio)
