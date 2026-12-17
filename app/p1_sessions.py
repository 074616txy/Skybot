"""Managed chat history, isolated from legacy SessionStore records."""
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, Query, Response

from .p1_router import P1Route, Store, error, match_tag, session_manager
from .schemas import p1_sessions as m
from .space_store import Kind, Ref, Space
from .stream_session import locked_session, managed_sessions, session_row

router = APIRouter(prefix="/api/p1/sessions", route_class=P1Route)
Manager = Annotated[object, Depends(session_manager)]
Scope = Annotated[m.Scope, Query()]
Match = Annotated[str | None, Header(alias="If-Match")]


def summary(store, row):
    ref = Ref(Space(row["project_id"]), Kind.BOT, row["bot_id"])
    try:
        store.assert_owner(ref)
        deleted = False
    except FileNotFoundError:
        deleted = True
    return m.Summary(bot_deleted=deleted, **{k: v for k, v in row.items() if k != "messages"})


def view(store, lease, messages, response):
    row = session_row(lease.sessions.store, lease.binding, lease.history, lease.meta, messages)
    response.headers["ETag"] = f'"{row["version"]}"'
    return summary(store, row)


def existing(manager, store, sid, scope):
    return locked_session(manager, store, sid, scope.workspace_mode, scope.project_id, scope.bot_id)


@router.get("")
def listing(manager: Manager, store: Store, workspace_mode: m.Mode, project_id: str | None = None,
            bot_id: str | None = None, archived: bool | None = None) -> m.Listing:
    if (workspace_mode == "studio") != (project_id is not None):
        return error(422, "invalid_request", "Only Studio requires project_id.")
    Space(project_id)
    items = [summary(store, row) for row in managed_sessions(
                 store.data_root, manager.store, mode=workspace_mode, project=project_id, bot=bot_id)
             if (archived is None or archived == row["archived"])]
    return m.Listing(items=sorted(items, key=lambda item: item.updated_at, reverse=True))


@router.post("", status_code=201)
def create(body: m.Create, manager: Manager, store: Store, response: Response) -> m.Summary:
    with locked_session(manager, store, uuid4().hex, body.workspace_mode, body.project_id,
                        body.bot_id, create=True) as lease:
        lease.bind_live(store)
        lease.meta["title"] = body.title
        lease.save([])
        return view(store, lease, [], response)


@router.get("/{session_id}/messages")
def messages(session_id: str, scope: Scope, manager: Manager, store: Store,
             response: Response) -> m.Detail:
    with existing(manager, store, session_id, scope) as lease:
        history = lease.load()
        result = view(store, lease, history, response)
        return m.Detail(**result.model_dump(), messages=[
            m.Message(**{k: msg[k] for k in m.Message.model_fields}) for msg in history
        ])


def conflict(meta, version, if_match):
    expected = match_tag(if_match, str(version) if version is not None else None, r"[1-9][0-9]*")
    return expected != str(meta["version"])


@router.patch("/{session_id}")
def patch(session_id: str, scope: Scope, body: m.Patch, manager: Manager, store: Store,
          response: Response, if_match: Match = None) -> m.Summary:
    with existing(manager, store, session_id, scope) as lease:
        history = lease.load()
        if conflict(lease.meta, body.version, if_match):
            return error(409, "version_conflict", "Session version changed.")
        lease.meta.update(body.model_dump(exclude={"version"}, exclude_none=True))
        lease.save(history)
        return view(store, lease, history, response)


@router.delete("/{session_id}", status_code=204)
def delete(session_id: str, manager: Manager, store: Store, workspace_mode: m.Mode,
           project_id: str | None = None, bot_id: str | None = None,
           version: int | None = None, if_match: Match = None):
    if (workspace_mode == "studio") != (project_id is not None):
        return error(422, "invalid_request", "Only Studio requires project_id.")
    with locked_session(manager, store, session_id, workspace_mode, project_id, bot_id) as lease:
        lease.load()
        if conflict(lease.meta, version, if_match):
            return error(409, "version_conflict", "Session version changed.")
        lease.delete()
    return Response(status_code=204)
