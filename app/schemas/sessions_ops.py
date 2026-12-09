"""B2-2 会话分叉、回退与 Git Worktree 隔离契约模型。"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

from app.schemas.bots import SessionMessageItem, SessionSummary


class WorktreeItem(BaseModel):
    path: str
    branch: Optional[str] = None
    head: Optional[str] = None
    is_main: bool = False
    dirty: bool = False


class ProjectWorktreesResponse(BaseModel):
    project_id: str
    is_git_repo: bool
    workspace_path: Optional[str] = None
    current_branch: Optional[str] = None
    worktrees: list[WorktreeItem] = Field(default_factory=list)


class WorktreeCreateRequest(BaseModel):
    branch_name: Optional[str] = None
    base_ref: Optional[str] = None
    session_id: Optional[str] = None


class SessionForkRequest(BaseModel):
    message_index: int
    message_id: Optional[str] = None
    initial_prompt: Optional[str] = None
    title: Optional[str] = None


class SessionForkResponse(BaseModel):
    session: SessionSummary
    parent_session_id: str
    parent_title: str
    forked_from_message_id: str
    inherited_count: int
    messages: list[SessionMessageItem] = Field(default_factory=list)


class SessionRollbackRequest(BaseModel):
    message_index: int
    scope: Literal["conversation", "code", "both"] = "conversation"


class SessionRollbackResponse(BaseModel):
    session_id: str
    scope: Literal["conversation", "code", "both"]
    kept_count: int
    discarded_count: int
    restored_text: str
    restored_turn_config: Optional[dict] = None
    code_rolled_back: bool = False
    rolled_back_to_commit: Optional[str] = None
    messages: list[SessionMessageItem] = Field(default_factory=list)


class SessionCompactRequest(BaseModel):
    keep_recent: int = Field(default=4, ge=0, le=20)
    reason: Literal["manual", "auto"] = "manual"
    model_id: Optional[str] = None


class SessionCompactResponse(BaseModel):
    session_id: str
    before_tokens: int
    after_tokens: int
    freed_tokens: int
    context_used_tokens: int
    context_limit_tokens: int
    compacted_count: int
    kept_count: int
    summary: str
    reason: Literal["manual", "auto"]
    messages: list[SessionMessageItem] = Field(default_factory=list)
