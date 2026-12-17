from datetime import datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from ..automations.store import parse_cron_expression

Space = Literal["flow", "studio"]
Nav = Literal[
    "search", "chat", "tasks", "library", "agents", "skills", "automations", "archive"
]
Name = Annotated[str, Field(min_length=1, pattern=r"\S")]
Status = Literal["pending", "running", "info", "done"]
Category = Literal["mount", "upload", "artifact"]


def valid_cron(value: str) -> str:
    parse_cron_expression(value)
    return value


Cron = Annotated[str, Field(max_length=120), AfterValidator(valid_cron)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ShellOptions(Strict):
    active_space: Space = "flow"
    last_flow_session_id: Name | None = None
    last_studio_session_id: Name | None = None
    pinned_nav_items: list[Nav] = ["search", "chat", "tasks", "library"]
    show_nav_badges: bool = True
    dnd_mode: bool = False


class Shell(ShellOptions):
    default_agent_id: Name = "skylo"
    default_model: Name = "gemini-4"


class Step(Strict):
    step_id: str
    title: str
    agent_id: str
    agent_name: str
    status: Literal["pending", "running", "done", "failed"]


class Create(Strict):
    space: Space
    title: Name
    description: str = ""
    project_id: Name | None = None
    auto_dispatch: bool = False
    cron_expr: Cron | None = None

    @model_validator(mode="after")
    def check_project(self):
        if self.space == "flow" and self.project_id:
            raise ValueError("Flow has no project")
        return self


class FromMessage(Strict):
    space: Space
    session_id: Name
    message_id: Name


class Patch(Strict):
    space: Space
    status: Status | None = None
    decision: Literal["approved", "rejected"] | None = None
    reply_text: Annotated[Name, Field(max_length=2000)] | None = None
    cron_expr: Cron | None = None

    @model_validator(mode="after")
    def check_action(self):
        if any(getattr(self, k) is None for k in self.model_fields_set - {"cron_expr"}):
            raise ValueError("Only cron_expr can be cleared")
        if not (
            self.status
            or self.decision
            or self.reply_text
            or "cron_expr" in self.model_fields_set
        ):
            raise ValueError("Empty update")
        if self.status and (self.decision or self.reply_text):
            raise ValueError("Resolution sets status")
        return self


class Task(Strict):
    bot_id: str | None = None
    project_id: str | None = None
    id: str
    title: str
    description: str
    space: Space
    status: Status
    category: Literal["goal", "task", "approval", "report"]
    cron_expr: Cron | None = None
    source_session_id: str | None = None
    source_message_id: str | None = None
    created_at: str
    updated_at: str
    subtasks: list[Step] = []
    reply_text: str | None = None
    decision: Literal["approved", "rejected"] | None = None


class Counts(Strict):
    pending: int
    running: int
    info: int


class Tasks(Strict):
    items: list[Task]
    counts: Counts


class MountRequest(Strict):
    space: Space
    path: Name


class Mount(MountRequest):
    id: str


class Document(Strict):
    id: str
    title: str
    category: Category
    file_path: str
    file_ext: str
    size_bytes: int
    updated_at: str
    agent_id: str | None = None


class Library(Strict):
    mounts: list[Mount]
    items: list[Document]


class Hit(Strict):
    workspace_mode: Space | None = None
    bot_id: str | None = None
    project_id: str | None = None
    session_id: str | None = None
    id: str
    type: Literal["session", "task", "library"]
    space: Space
    title: str
    updated_at: datetime


class Visit(Hit):
    snippet: str


class Match(Hit):
    highlight: str


class Recent(Strict):
    recent_visits: list[Visit]


class Results(Strict):
    results: list[Match]
