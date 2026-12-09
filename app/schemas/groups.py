"""P2 多 Bot 群聊与编排 Schema。"""

from typing import Literal, Optional

from pydantic import BaseModel, Field

from app.schemas.chat import TraceItem


class GroupMessageRecord(BaseModel):
    id: str
    kind: Literal["user", "bot", "handoff"]
    text: str = ""
    bot_id: Optional[str] = None
    trace: list[TraceItem] = []
    from_bot: Optional[str] = None
    to_bot: Optional[str] = None
    task: Optional[str] = None
    reason: Optional[str] = None
    time: str = ""


class GroupSummary(BaseModel):
    id: str
    name: str
    project_id: str = "skybot-workspace"
    member_ids: list[str] = []
    leader_id: Optional[str] = None
    message_count: int = 0
    last_message_preview: Optional[str] = None
    created_at: str
    updated_at: str


class GroupDetail(GroupSummary):
    messages: list[GroupMessageRecord] = []


class GroupListResponse(BaseModel):
    groups: list[GroupSummary]


class GroupCreateRequest(BaseModel):
    id: Optional[str] = None
    name: str = Field(..., min_length=1, max_length=64)
    project_id: Optional[str] = None
    member_ids: list[str] = []
    leader_id: Optional[str] = None


class GroupUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=64)
    project_id: Optional[str] = None
    member_ids: Optional[list[str]] = None
    leader_id: Optional[str] = None


class GroupChatRequest(BaseModel):
    question: str = Field(..., min_length=1)
    model_id: Optional[str] = None
    user_context: Optional[dict] = None
    permission_mode: Optional[
        Literal[
            "own",
            "readonly",
            "ask",
            "accept_edits",
            "accept-edits",
            "auto",
            "auto_approve",
            "full_access",
            "full-access",
            "yolo",
            "same_as_chat",
        ]
    ] = None
    write_scope: Optional[str] = None
    workspace_mode: Optional[Literal["flow", "studio"]] = None
