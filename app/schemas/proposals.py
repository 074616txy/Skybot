"""P1-2 建助手提案卡（bot_proposal）与聊天 ≠ 派活任务分派的契约模型。"""

from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.bots import BotProvider, PermissionMode

ProposalChannel = Literal["local_cli", "api"]
ProposalStatus = Literal["pending", "created", "rejected"]


class BotProposalItemInput(BaseModel):
    item_id: Optional[str] = Field(default=None, max_length=64)
    bot_id: Optional[str] = Field(default=None, max_length=64)
    bot_name: str = Field(..., min_length=1, max_length=64)
    role: str = Field(default="个人助手", max_length=64)
    tagline: str = Field(default="", max_length=200)
    schedule_hint: Optional[str] = Field(default=None, max_length=120)
    target_scope: str = Field(default="当前工作空间", max_length=160)
    reason: str = Field(default="", max_length=500)
    recommended_channel: Optional[ProposalChannel] = None
    recommended_cli_agent: Optional[str] = Field(default=None, max_length=64)
    recommended_provider: BotProvider = "any"
    recommended_model: Optional[str] = Field(default=None, max_length=120)
    recommend_reason: Optional[str] = Field(default=None, max_length=240)
    theme_color: str = Field(default="#10B981", max_length=32)
    permission_mode: PermissionMode = "accept_edits"
    soul_draft: str = Field(default="", max_length=4000)
    initial_task: Optional[str] = Field(default=None, max_length=2000)

    @field_validator("bot_name")
    @classmethod
    def _strip_bot_name(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("bot_name 不能为空")
        return s


class BotProposalItem(BotProposalItemInput):
    item_id: str
    recommended_channel: ProposalChannel = "local_cli"
    selected: bool = True
    created_bot_id: Optional[str] = None
    dispatch_item_id: Optional[str] = None
    dispatch_session_id: Optional[str] = None


class BotProposalCreatedBot(BaseModel):
    bot_id: str
    bot_name: str
    role: str = "个人助手"
    theme_color: str = "#10B981"
    dispatch_item_id: Optional[str] = None
    dispatch_session_id: Optional[str] = None


class BotProposalPayload(BaseModel):
    proposal_id: str
    title: str
    bot_id: Optional[str] = None
    bot_name: str
    role: str = "个人助手"
    tagline: str = ""
    schedule_hint: Optional[str] = None
    target_scope: str = "当前工作空间"
    reason: str = ""
    recommended_channel: ProposalChannel = "local_cli"
    recommended_cli_agent: Optional[str] = None
    recommended_provider: BotProvider = "any"
    recommended_model: Optional[str] = None
    recommend_reason: Optional[str] = None
    soul_draft: str = ""
    items: list[BotProposalItem] = Field(default_factory=list)
    is_batch: bool = False
    initial_task: Optional[str] = None
    source_bot_id: Optional[str] = None
    source_session_id: Optional[str] = None
    project_id: Optional[str] = None
    inbox_item_id: Optional[str] = None
    status: ProposalStatus = "pending"
    created_bots: list[BotProposalCreatedBot] = Field(default_factory=list)
    error_message: Optional[str] = None
    created_at: str
    updated_at: str


class BotProposalCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=160)
    bot_id: Optional[str] = Field(default=None, max_length=64)
    bot_name: Optional[str] = Field(default=None, max_length=64)
    role: str = Field(default="个人助手", max_length=64)
    tagline: str = Field(default="", max_length=200)
    schedule_hint: Optional[str] = Field(default=None, max_length=120)
    target_scope: str = Field(default="当前工作空间", max_length=160)
    reason: str = Field(default="", max_length=500)
    recommended_channel: Optional[ProposalChannel] = None
    recommended_cli_agent: Optional[str] = Field(default=None, max_length=64)
    recommended_provider: BotProvider = "any"
    recommended_model: Optional[str] = None
    recommend_reason: Optional[str] = None
    theme_color: str = Field(default="#10B981", max_length=32)
    permission_mode: PermissionMode = "accept_edits"
    soul_draft: str = Field(default="", max_length=4000)
    initial_task: Optional[str] = Field(default=None, max_length=2000)
    items: list[BotProposalItemInput] = Field(default_factory=list, max_length=12)
    source_bot_id: Optional[str] = None
    source_session_id: Optional[str] = None
    project_id: Optional[str] = None
    sync_to_inbox: bool = True

    @model_validator(mode="after")
    def _ensure_single_or_items(self) -> "BotProposalCreateRequest":
        if not self.items and not (self.bot_name and self.bot_name.strip()):
            raise ValueError("必须提供 bot_name 或至少一项 items")
        return self


class BotProposalListResponse(BaseModel):
    proposals: list[BotProposalPayload]


class BotProposalResolveRequest(BaseModel):
    action: Literal["confirm", "reject"]
    selected_item_ids: Optional[list[str]] = None
    auto_dispatch: bool = True


class BotProposalResolveResponse(BaseModel):
    proposal: BotProposalPayload
    created_bots: list[BotProposalCreatedBot] = Field(default_factory=list)
    dispatched_tasks: list[dict[str, Any]] = Field(default_factory=list)


class TaskDispatchRequest(BaseModel):
    target_bot_id: str = Field(..., min_length=1, max_length=64)
    title: str = Field(..., min_length=1, max_length=160)
    task: str = Field(..., min_length=1, max_length=4000)
    project_id: Optional[str] = None
    parent_session_id: Optional[str] = None
    source_bot_id: Optional[str] = None
    run_in_background: bool = True

    @field_validator("target_bot_id", "title", "task")
    @classmethod
    def _strip_required(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("字段不能为空")
        return s


class TaskDispatchResponse(BaseModel):
    item: dict[str, Any]
    session_id: str
    bot_id: str
    bot_name: str
