# app/schemas/automations.py
# =====================================================
# B3-2 自动化调度引擎数据契约（Schemas）
# =====================================================

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

AutomationScheduleType = Literal["cron", "once"]
AutomationStatus = Literal["active", "paused", "needs_attention", "archived"]
AutomationChannel = Literal["default", "local_cli", "api"]
AutomationAction = Literal["pause", "resume", "archive", "restore", "reset_failures"]


class AutomationRunRecord(BaseModel):
    id: str
    trigger: Literal["scheduled", "manual"] = "scheduled"
    status: Literal["ok", "error"] = "ok"
    started_at: str
    finished_at: str
    duration_ms: int = 0
    summary: str = ""
    error: Optional[str] = None
    session_id: str


class AutomationRecord(BaseModel):
    id: str
    name: str
    prompt: str
    schedule_type: AutomationScheduleType = "cron"
    cron_expr: Optional[str] = None
    run_at: Optional[str] = None
    schedule_label: str = ""
    project_id: Optional[str] = None
    project_name: Optional[str] = None
    bot_id: str
    bot_name: Optional[str] = None
    model_id: Optional[str] = None
    channel: AutomationChannel = "default"
    cli_agent: Optional[str] = None
    enabled: bool = True
    status: AutomationStatus = "active"
    consecutive_failures: int = 0
    last_error: Optional[str] = None
    session_id: str
    next_run_at: Optional[str] = None
    last_run_at: Optional[str] = None
    paused_at: Optional[str] = None
    completed_at: Optional[str] = None
    archived_at: Optional[str] = None
    archived_reason: Optional[str] = None
    inbox_item_id: Optional[str] = None
    storage_scope: Literal["global", "workspace"] = "global"
    storage_path_display: str = ""
    running: bool = False
    runs: list[AutomationRunRecord] = Field(default_factory=list)
    created_at: str
    updated_at: str


class AutomationCounts(BaseModel):
    total: int = 0
    needs_attention: int = 0
    active: int = 0
    paused: int = 0
    archived: int = 0


class AutomationListResponse(BaseModel):
    automations: list[AutomationRecord] = Field(default_factory=list)
    counts: AutomationCounts = Field(default_factory=AutomationCounts)


class AutomationParseNLRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=2000)
    project_id: Optional[str] = None
    bot_id: Optional[str] = None

    @field_validator("text")
    @classmethod
    def _validate_text(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("自然语言描述不能为空")
        return stripped


class AutomationParseNLResponse(BaseModel):
    name: str
    prompt: str
    schedule_type: AutomationScheduleType = "cron"
    cron_expr: Optional[str] = None
    run_at: Optional[str] = None
    schedule_label: str = ""
    project_id: Optional[str] = None
    bot_id: Optional[str] = None
    model_id: Optional[str] = None
    channel: AutomationChannel = "default"
    cli_agent: Optional[str] = None
    next_run_at: Optional[str] = None
    warnings: list[str] = Field(default_factory=list)


class AutomationCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    prompt: str = Field(..., min_length=1, max_length=8000)
    schedule_type: AutomationScheduleType = "cron"
    cron_expr: Optional[str] = None
    run_at: Optional[str] = None
    project_id: Optional[str] = None
    bot_id: Optional[str] = None
    model_id: Optional[str] = None
    channel: AutomationChannel = "default"
    cli_agent: Optional[str] = None
    enabled: bool = True

    @field_validator("name", "prompt")
    @classmethod
    def _validate_non_empty(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("名称或指令内容不能为空")
        return stripped


class AutomationPatchRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=120)
    prompt: Optional[str] = Field(default=None, max_length=8000)
    schedule_type: Optional[AutomationScheduleType] = None
    cron_expr: Optional[str] = None
    run_at: Optional[str] = None
    project_id: Optional[str] = None
    bot_id: Optional[str] = None
    model_id: Optional[str] = None
    channel: Optional[AutomationChannel] = None
    cli_agent: Optional[str] = None
    enabled: Optional[bool] = None
    status: Optional[AutomationStatus] = None
    action: Optional[AutomationAction] = None


class AutomationRunNowResponse(BaseModel):
    automation: AutomationRecord
    run: AutomationRunRecord
