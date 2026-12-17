from typing import Annotated, Literal

from pydantic import Field, model_validator

from .p1 import Payload

Mode = Literal["flow", "studio"]
Title = Annotated[str, Field(pattern=r"\S", max_length=200)]


class Scope(Payload):
    workspace_mode: Mode
    project_id: str | None = None
    bot_id: str | None = None

    @model_validator(mode="after")
    def check_space(self):
        if (self.workspace_mode == "studio") != (self.project_id is not None):
            raise ValueError("only Studio requires project_id")
        return self


class Create(Scope):
    bot_id: str
    title: Title | None = None


class Patch(Payload):
    title: Title | None = None
    archived: bool | None = None
    version: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def check_changes(self):
        if self.title is None and self.archived is None:
            raise ValueError("empty changes")
        return self


class Summary(Scope):
    bot_id: str
    session_id: str
    bot_deleted: bool
    title: str
    archived: bool
    version: int
    context_start_index: int
    updated_at: str
    last_message_preview: str | None


class Message(Payload):
    message_id: str
    role: Literal["user", "assistant"]
    content: str


class Detail(Summary):
    messages: list[Message]


class Listing(Payload):
    items: list[Summary]
