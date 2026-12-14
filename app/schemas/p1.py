"""Typed public projections for the isolated P1 API."""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from .projects import StudioPermissionLevel

Etag = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Name = Annotated[str, Field(pattern=r"\S")]
Provider = Literal["any", "deepseek", "openai", "gemini", "anthropic", "openai_compat"]
BotMode = Literal["same_as_chat", "ask", "accept_edits", "auto_approve", "full_access"]


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class IdList(Payload):
    ids: list[str]


class TopicList(Payload):
    topics: list[str]


class BotInit(Payload):
    id: str
    name: Name


class BotFields(Payload):
    name: Name
    role: str | None
    provider: Provider
    default_model: str | None
    permission_mode: BotMode


class BotUpdate(BotFields):
    expected_etag: Etag


class BotView(BotFields):
    id: str
    scope: Literal["personal", "project"]
    project_id: str | None
    etag: Etag


class ProjectFields(Payload):
    name: Name
    workspace_root: str
    permission_mode: StudioPermissionLevel


class ProjectCreate(ProjectFields):
    project_id: str
    auto_create_workspace: bool = False


class ProjectUpdate(ProjectFields):
    default_manager_bot: str | None
    expected_etag: Etag


class ProjectView(ProjectFields):
    project_id: str
    default_manager_bot: str | None
    etag: Etag


class GroupFields(Payload):
    name: Name
    bot_ids: list[str]


class GroupCreate(GroupFields):
    group_id: str


class GroupUpdate(GroupFields):
    expected_etag: Etag


class GroupView(GroupFields):
    project_id: str
    group_id: str
    etag: Etag


class TextWrite(Payload):
    content: str
    expected_etag: Etag | None


class TextView(Payload):
    content: str
    etag: Etag


class ErrorBody(Payload):
    code: str
    message: str


class ConflictBody(ErrorBody):
    code: Literal["version_conflict"]
    expected_etag: Etag | None
    latest_etag: Etag | None
