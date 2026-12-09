"""Bot 目录与历史会话的请求/响应 Schema（P1）。"""

from typing import Literal, Optional

from pydantic import BaseModel, Field

BotProvider = Literal["any", "deepseek", "openai", "gemini", "anthropic", "openai_compat"]
PermissionMode = Literal["same_as_chat", "ask", "accept_edits", "auto_approve", "full_access"]
BotScope = Literal["personal", "project"]


class BotRecord(BaseModel):
    id: str
    name: str
    role: str = "个人助手"
    theme_color: str = "#10B981"
    is_leader: bool = False
    scope: BotScope = "personal"
    project_id: Optional[str] = None
    avatar_style: str = "flow_orb"
    provider: BotProvider = "any"
    default_model: Optional[str] = None
    cli_agent: Optional[str] = None
    permission_mode: PermissionMode = "ask"
    write_scope: Optional[str] = None
    enabled: bool = True
    tagline: str = ""
    created_at: str
    updated_at: str
    version: str


class BotListResponse(BaseModel):
    bots: list[BotRecord]


class BotCreateRequest(BaseModel):
    id: Optional[str] = None
    name: str = Field(..., min_length=1, max_length=64)
    role: str = Field(default="个人助手", max_length=64)
    theme_color: str = Field(default="#10B981", max_length=32)
    is_leader: bool = False
    scope: BotScope = "personal"
    project_id: Optional[str] = None
    avatar_style: Optional[str] = Field(default=None, max_length=32)
    provider: BotProvider = "any"
    default_model: Optional[str] = None
    cli_agent: Optional[str] = None
    permission_mode: PermissionMode = "ask"
    write_scope: Optional[str] = None
    enabled: bool = True
    tagline: str = Field(default="", max_length=200)
    soul: Optional[str] = None


class BotUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=64)
    role: Optional[str] = Field(default=None, max_length=64)
    theme_color: Optional[str] = Field(default=None, max_length=32)
    is_leader: Optional[bool] = None
    scope: Optional[BotScope] = None
    project_id: Optional[str] = None
    avatar_style: Optional[str] = Field(default=None, max_length=32)
    provider: Optional[BotProvider] = None
    default_model: Optional[str] = None
    cli_agent: Optional[str] = None
    permission_mode: Optional[PermissionMode] = None
    write_scope: Optional[str] = None
    enabled: Optional[bool] = None
    tagline: Optional[str] = Field(default=None, max_length=200)
    expected_version: Optional[str] = None


class BotTextFileResponse(BaseModel):
    bot_id: str
    content: str
    version: str


class BotTextFileUpdateRequest(BaseModel):
    content: str
    expected_version: Optional[str] = None


class SessionSummary(BaseModel):
    session_id: str
    bot_id: Optional[str] = None
    project_id: Optional[str] = None
    title: str
    message_count: int
    updated_at: str
    session_kind: Literal["chat", "task"] = "chat"
    inbox_item_id: Optional[str] = None
    parent_session_id: Optional[str] = None
    forked_from_message_id: Optional[str] = None
    worktree_path: Optional[str] = None
    worktree_branch: Optional[str] = None
    archived: bool = False
    last_message_preview: Optional[str] = None


class SessionListResponse(BaseModel):
    sessions: list[SessionSummary]


class SessionMessageItem(BaseModel):
    role: Literal["user", "assistant"]
    content: str
    is_steer: Optional[bool] = None
    msg_id: Optional[str] = None
    git_commit: Optional[str] = None
    turn_config: Optional[dict] = None
    compact_meta: Optional[dict] = None


class SessionMessagesResponse(BaseModel):
    session_id: str
    bot_id: Optional[str] = None
    project_id: Optional[str] = None
    title: str
    updated_at: Optional[str] = None
    session_kind: Literal["chat", "task"] = "chat"
    inbox_item_id: Optional[str] = None
    parent_session_id: Optional[str] = None
    forked_from_message_id: Optional[str] = None
    worktree_path: Optional[str] = None
    worktree_branch: Optional[str] = None
    archived: bool = False
    messages: list[SessionMessageItem] = []


class SessionDeleteResponse(BaseModel):
    deleted: bool
    session_id: str
    worktree_deleted: bool = False
