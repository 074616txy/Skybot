# app/schemas/inbox.py
# =====================================================
# 收件箱数据契约（前哨即时响应 + 后方行动中台）
# =====================================================

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

InboxKind = Literal["approval", "action", "decision", "result", "mention", "error", "task"]
InboxStatus = Literal["needs_you", "in_progress", "unread", "done", "archived"]
InboxPriority = Literal["high", "normal", "low"]


class InboxTimelineEntry(BaseModel):
    id: str
    actor: Literal["bot", "owner", "system"]
    actor_name: str
    text: str
    status_after: InboxStatus | None = None
    created_at: str


class InboxOption(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    label: str = Field(..., min_length=1, max_length=120)
    style: Literal["primary", "danger", "default"] = "default"
    recommended: bool = False


class InboxResolution(BaseModel):
    option_id: str | None = None
    option_label: str | None = None
    decision: Literal["approved", "rejected"] | None = None
    reply_text: str = ""
    resolved_at: str


class InboxItemRecord(BaseModel):
    id: str
    kind: InboxKind
    status: InboxStatus
    priority: InboxPriority = "normal"
    title: str
    body: str = ""
    bot_id: str | None = None
    bot_name: str | None = None
    project_id: str | None = None
    project_name: str | None = None
    session_id: str | None = None
    group_id: str | None = None
    parent_session_id: str | None = None
    dispatched_by_bot_id: str | None = None
    dispatched_by_bot_name: str | None = None
    proposal_id: str | None = None
    previous_status: InboxStatus | None = None
    task_phase_label: str | None = None
    failed: bool = False
    approval_id: str | None = None
    tool_name: str | None = None
    tool_args: dict[str, Any] = Field(default_factory=dict)
    options: list[InboxOption] = Field(default_factory=list)
    resolution: InboxResolution | None = None
    timeline: list[InboxTimelineEntry] = Field(default_factory=list)
    created_at: str
    updated_at: str


class InboxCreateRequest(BaseModel):
    kind: InboxKind = "decision"
    priority: InboxPriority = "normal"
    title: str = Field(..., min_length=1, max_length=200)
    body: str = Field(default="", max_length=4000)
    bot_id: str | None = None
    bot_name: str | None = None
    project_id: str | None = None
    project_name: str | None = None
    session_id: str | None = None
    group_id: str | None = None
    parent_session_id: str | None = None
    options: list[InboxOption] = Field(default_factory=list)

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("标题不能为空")
        return stripped


class InboxResolveRequest(BaseModel):
    option_id: str | None = None
    decision: Literal["approved", "rejected"] | None = None
    approval_scope: Literal["once", "session"] = "once"
    reply_text: str = Field(default="", max_length=2000)
    mark_done: bool = True
    resume_bot: bool = True


class InboxPatchRequest(BaseModel):
    status: InboxStatus


class InboxReplyRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000)
    resume_bot: bool = True

    @field_validator("message")
    @classmethod
    def _validate_message(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("消息内容不能为空")
        return stripped


class InboxListResponse(BaseModel):
    items: list[InboxItemRecord]
    counts: dict[str, int]
