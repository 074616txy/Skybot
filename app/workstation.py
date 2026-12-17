"""Unified views over the live session, inbox and goal stores and P1-local tasks."""

import hashlib
import html
import json
import os
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from itertools import chain
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Query, Request
from rank_bm25 import BM25Okapi

from .goals.store import GoalStore
from .inbox.store import InboxStore
from .knowledge.retriever import tokenize
from .library import load_catalog
from .library import router as library_router
from .local_json import save
from .memory.session_store import SessionStore
from .p1_router import P1Route, Store, error
from .schemas import workstation as m
from .schemas.inbox import InboxResolveRequest
from .space_paths import checked_path, directory

workstation = APIRouter(prefix="/api/p1", route_class=P1Route)
workstation.include_router(library_router)


@dataclass
class Runtime:
    sessions: SessionStore
    inbox: InboxStore
    goals: GoalStore
    bots: Callable
    dispatch: Callable
    resolve: Callable


def runtime(request: Request) -> Runtime:
    return request.app.state.workstation()


Live = Annotated[Runtime, Depends(runtime)]
INBOX = {
    "pending": "needs_you",
    "running": "in_progress",
    "info": "unread",
    "done": "done",
}
GOALS = {
    "pending": "needs_you",
    "running": "running",
    "info": "reviewing",
    "done": "done",
}


def space_of(row):
    return "studio" if row.get("project_id") else "flow"


def managed_sessions(root, sessions, sid=None):
    """Read only complete history/owner pairs bound to this P1 data root."""
    base = directory(sessions.base_dir.absolute(), allow_missing=True)
    if not base.exists():
        return
    folder = checked_path(base, ("stream-bindings",))
    if not folder.exists():
        return
    for file in folder.glob("*.history"):
        try:
            path = checked_path(folder, (file.name,))
            owner = json.loads(
                checked_path(folder, (file.stem + ".owner",)).read_bytes()
            )
            if not isinstance(owner, dict) or owner.get("root") != str(root):
                continue
            key = owner["session"]
            if sid is not None and sid != key:
                continue
            sessions.validate_session_id(key)
            mode = "studio" if owner.get("project") else "flow"
            if (
                owner.get("mode") != mode
                or hashlib.sha256(os.path.normcase(key).encode()).hexdigest()
                != file.stem
            ):
                continue
            history = json.loads(path.read_bytes())
            if not isinstance(history, dict) or history.get("owner") != owner:
                continue
            messages = sessions._sanitize(history["messages"], key)
            if messages:
                yield dict(
                    session_id=key,
                    bot_id=owner.get("bot"),
                    project_id=owner.get("project"),
                    messages=messages,
                    title=sessions._derive_title(messages),
                    last_message_preview=sessions._derive_last_preview(messages),
                    updated_at=datetime.fromtimestamp(
                        path.stat().st_mtime, timezone.utc
                    ).isoformat(),
                )
        except (OSError, ValueError, KeyError, TypeError):
            continue


def task_view(row, goal=False):
    mapping = GOALS if goal else INBOX
    status = next(
        (k for k, v in mapping.items() if v == row.get("stage" if goal else "status")),
        "pending",
    )
    kind = row.get("kind")
    category = (
        "goal"
        if goal
        else {
            "approval": "approval",
            "decision": "approval",
            "result": "report",
            "error": "report",
            "mention": "report",
        }.get(kind, "task")
    )
    agent = row.get("bot_id") or "skylo"
    steps = []
    if goal:
        for t in row["tasks"]:
            state = t["status"]
            steps.append(
                m.Step(
                    step_id=t["id"],
                    title=t["title"],
                    agent_id=t.get("agent_id") or agent,
                    agent_name=t.get("agent_name") or agent,
                    status="pending" if state in ("blocked", "needs_you") else state,
                )
            )
    elif kind == "task":
        steps = [
            m.Step(
                step_id=row["id"] + "-dispatch",
                title="分派任务",
                agent_id=agent,
                agent_name=row.get("bot_name") or agent,
                status="done",
            ),
            m.Step(
                step_id=row["id"] + "-run",
                title=row.get("task_phase_label") or row["title"],
                agent_id=agent,
                agent_name=row.get("bot_name") or agent,
                status="failed"
                if row.get("failed")
                else "done"
                if status == "info"
                else status,
            ),
        ]
    resolution = row.get("resolution") or {}
    return m.Task(
        id=row["id"],
        title=row["title"],
        description=row["spec"].get("outcome", "") if goal else row.get("body", ""),
        category=category,
        space=space_of(row),
        status=status,
        subtasks=steps,
        bot_id=row.get("bot_id"),
        project_id=row.get("project_id"),
        source_session_id=row.get("session_id"),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        decision=resolution.get("decision"),
        reply_text=resolution.get("reply_text"),
    )


def path_for(root, space):
    return checked_path(root, ("tasks-" + space + ".json",))


def read_tasks(root, space):
    path = path_for(root, space)
    if not path.exists():
        return {"local": {}, "metadata": {}}
    try:
        return json.loads(path.read_bytes())
    except ValueError as exc:
        raise RuntimeError("Invalid task storage") from exc


def collect(root, live, space):
    data = read_tasks(root, space)
    for row in data["local"].values():
        yield m.Task.model_validate(row)
    for goal, rows in (
        (False, live.inbox.list_items()[0]),
        (True, live.goals.list_goals()[0]),
    ):
        for row in rows:
            if space_of(row) == space and row.get("status") != "archived":
                item = task_view(row, goal)
                yield m.Task.model_validate(
                    {**item.model_dump(), **data["metadata"].get(item.id, {})}
                )


@workstation.get("/tasks")
def tasks(
    store: Store,
    live: Live,
    space: m.Space,
    status: Literal["all", "pending", "running", "info"] = "all",
    session_id: m.Name | None = None,
    message_id: m.Name | None = None,
) -> m.Tasks:
    """Resolve links in either session store without mutating message histories."""
    if message_id and not session_id:
        return error(400, "invalid_value", "message_id requires session_id.")
    items = sorted(
        collect(store.data_root, live, space),
        key=lambda i: datetime.fromisoformat(i.updated_at),
        reverse=True,
    )
    counts = {
        key: sum(i.status == key for i in items)
        for key in ("pending", "running", "info")
    }
    return m.Tasks(
        items=[
            i
            for i in items
            if status in ("all", i.status)
            and (not session_id or i.source_session_id == session_id)
            and (not message_id or i.source_message_id == message_id)
        ],
        counts=m.Counts(**counts),
    )


def create_local(store, body, session_id=None, message_id=None):
    with store._locked():
        data = read_tasks(store.data_root, body.space)
        if message_id:
            for item in data["local"].values():
                if (item["source_session_id"], item["source_message_id"]) == (
                    session_id,
                    message_id,
                ):
                    return m.Task.model_validate(item)
        now = datetime.now(timezone.utc).isoformat()
        task = m.Task(
            id=uuid4().hex,
            title=body.title,
            description=body.description,
            space=body.space,
            project_id=body.project_id,
            category="task",
            status="pending",
            created_at=now,
            updated_at=now,
            cron_expr=body.cron_expr,
            source_session_id=session_id,
            source_message_id=message_id,
        )
        data["local"][task.id] = task.model_dump()
        save(path_for(store.data_root, body.space), data)
        return task


@workstation.post("/tasks", status_code=201)
def create_task(store: Store, live: Live, body: m.Create) -> m.Task:
    if not body.auto_dispatch:
        return create_local(store, body)
    candidates = [
        b
        for b in live.bots()
        if space_of(b) == body.space
        and (not body.project_id or b.get("project_id") == body.project_id)
    ]
    if not candidates:
        return error(404, "not_found", "No bot available in this space or project.")
    terms = set(tokenize(body.title + " " + body.description))

    def relevance(bot):
        profile = " ".join(
            str(bot.get(k) or "")
            for k in ("id", "name", "role", "description", "skills", "system_prompt")
        )
        return len(terms.intersection(tokenize(profile))), bool(bot.get("is_leader"))

    bot = max(candidates, key=relevance)
    result = live.dispatch(
        target_bot_id=bot["id"],
        title=body.title,
        task=body.description or body.title,
        project_id=bot.get("project_id"),
        run_in_background=True,
    )
    if result.get("failed") or result["item"].get("failed"):
        return error(500, "dispatch_failed", "Task dispatch failed.")
    item = task_view(result["item"])
    if body.cron_expr:
        with store._locked():
            data = read_tasks(store.data_root, body.space)
            data["metadata"][item.id] = {"cron_expr": body.cron_expr}
            save(path_for(store.data_root, body.space), data)
            item.cron_expr = body.cron_expr
    return item


@workstation.post("/tasks/from-message", status_code=201)
def from_message(store: Store, live: Live, body: m.FromMessage) -> m.Task:
    detail = live.sessions.load_detail(body.session_id)
    if not detail:
        detail = next(
            managed_sessions(store.data_root, live.sessions, body.session_id), None
        )
    if detail and space_of(detail) == body.space:
        for idx, msg in enumerate(detail["messages"]):
            if (msg.get("msg_id") or f"{body.session_id}-{idx}") == body.message_id:
                text = msg["content"].strip()
                if not text:
                    raise ValueError("Empty message")
                return create_local(
                    store,
                    m.Create(
                        space=body.space,
                        project_id=detail.get("project_id"),
                        title=text.splitlines()[0][:100],
                        description=text,
                    ),
                    body.session_id,
                    body.message_id,
                )
    raise FileNotFoundError()


@workstation.patch("/tasks/{task_id}")
def update_task(store: Store, live: Live, task_id: str, body: m.Patch) -> m.Task:
    with store._locked():
        root = store.data_root
        item = next(
            (i for i in collect(root, live, body.space) if i.id == task_id), None
        )
        if not item:
            raise FileNotFoundError()
        data = read_tasks(root, body.space)
        local = task_id in data["local"]
        changes = body.model_dump(exclude_unset=True, exclude={"space"})
        if body.decision and item.category != "approval":
            raise ValueError("Not an approval")
        if local:
            row = data["local"][task_id]
            row.update(changes, updated_at=datetime.now(timezone.utc).isoformat())
        else:
            extra = data["metadata"].setdefault(task_id, {})
            if item.category == "goal":
                if body.status:
                    live.goals.update_goal(task_id, {"stage": GOALS[body.status]})
                if body.reply_text:
                    extra["reply_text"] = body.reply_text
            else:
                row = live.inbox.get_item(task_id)
                if not row:
                    raise FileNotFoundError()
                if (
                    row.get("approval_id")
                    and (body.reply_text or body.status)
                    and not body.decision
                ):
                    raise ValueError("Approval requires explicit decision")
                if body.decision or body.reply_text:
                    live.resolve(
                        task_id,
                        InboxResolveRequest(
                            decision=body.decision, reply_text=body.reply_text or ""
                        ),
                    )
                elif body.status:
                    live.inbox.update_status(task_id, INBOX[body.status])
            if "cron_expr" in changes:
                extra["cron_expr"] = body.cron_expr
        save(path_for(root, body.space), data)
        return next(i for i in collect(root, live, body.space) if i.id == task_id)


def sources(root, live, scope, query):
    spaces = [scope] if scope in ("flow", "studio") else ["flow", "studio"]
    if scope not in ("tasks", "library"):
        for session in chain(
            live.sessions.list_sessions(), managed_sessions(root, live.sessions)
        ):
            space = space_of(session)
            if space not in spaces:
                continue
            sid = session["session_id"]
            text = session.get("last_message_preview") or ""
            if query:
                text = "\n".join(
                    x["content"]
                    for x in session.get("messages") or live.sessions.load(sid)
                )
            yield (
                sid,
                "session",
                space,
                session["title"],
                session["updated_at"],
                text,
                None,
                dict(
                    session_id=sid,
                    bot_id=session.get("bot_id"),
                    project_id=session.get("project_id"),
                ),
            )
    for space in spaces:
        if scope != "library":
            for task in collect(root, live, space):
                if query or task.status == "running":
                    yield (
                        task.id,
                        "task",
                        space,
                        task.title,
                        task.updated_at,
                        task.description,
                        None,
                        dict(
                            session_id=task.source_session_id,
                            bot_id=task.bot_id,
                            project_id=task.project_id,
                        ),
                    )
        if query and scope != "tasks":
            for doc in load_catalog(root, space).items:
                yield (
                    doc.id,
                    "library",
                    space,
                    doc.title,
                    doc.updated_at,
                    doc.text,
                    doc.tokens,
                    {},
                )


@workstation.get("/search")
def search(
    store: Store,
    live: Live,
    q: Annotated[str | None, Query(max_length=500)] = None,
    scope: Literal["all", "flow", "studio", "tasks", "library"] = "all",
    limit: Annotated[int, Query(ge=1, le=200)] = 20,
) -> m.Recent | m.Results:
    query = (q or "").strip()
    terms = list(dict.fromkeys([query, *tokenize(query)])) if query else []
    pattern = (
        re.compile("|".join(map(re.escape, terms)), re.IGNORECASE) if terms else None
    )
    visits = []
    matches = []
    corpus = []
    for key, kind, space, title, stamp, text, tokens, location in sources(
        store.data_root, live, scope, query
    ):
        base = dict(
            id=key,
            workspace_mode=space,
            **location,
            type=kind,
            space=space,
            title=title,
            updated_at=datetime.fromisoformat(stamp),
        )
        if not pattern:
            visits.append(m.Visit(**base, snippet=" ".join(text.split())[:160]))
            continue
        full = title + " " + " ".join(text.split())
        found = pattern.search(full)
        corpus.append(tokens or tokenize(full) or [""])
        if found:
            snippet = full[max(0, found.start() - 50) : found.end() + 110]
            parts = re.split("(" + pattern.pattern + ")", snippet, flags=re.IGNORECASE)
            highlight = "".join(
                "<mark>" + html.escape(part) + "</mark>" if i % 2 else html.escape(part)
                for i, part in enumerate(parts)
            )
            matches.append((len(corpus) - 1, m.Match(**base, highlight=highlight)))
    if not query:
        visits.sort(key=lambda v: v.updated_at, reverse=True)
        return m.Recent(recent_visits=visits[: min(limit, 10)])
    if matches:
        scores = BM25Okapi(corpus).get_scores(tokenize(query))
        matches.sort(
            key=lambda pair: (scores[pair[0]], pair[1].updated_at), reverse=True
        )
    return m.Results(results=[item for _, item in matches[:limit]])
