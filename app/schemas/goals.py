# app/schemas/goals.py
# =====================================================
# B3-3 目标空间（/goal 编排）数据契约（Schemas）
# =====================================================

from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, field_validator

GoalStage = Literal[
    "aligning",
    "awaiting_confirm",
    "running",
    "needs_you",
    "reviewing",
    "done",
]
GoalTaskStatus = Literal[
    "pending",
    "running",
    "blocked",
    "needs_you",
    "done",
    "failed",
]
GoalCriterionStatus = Literal["pending", "verified", "failed"]
GoalAction = Literal[
    "request_confirm",
    "pause_needs_you",
    "resume_running",
    "enter_review",
    "complete",
]


class GoalCriterion(BaseModel):
    id: str
    text: str
    status: GoalCriterionStatus = "pending"
    evidence: Optional[str] = None


class GoalSpec(BaseModel):
    outcome: str = ""
    acceptance_criteria: list[GoalCriterion] = Field(default_factory=list)
    scope: list[str] = Field(default_factory=list)
    out_of_scope: list[str] = Field(default_factory=list)
    decisions: list[str] = Field(default_factory=list)
    open_questions: list[str] = Field(default_factory=list)


class GoalTask(BaseModel):
    id: str
    title: str
    status: GoalTaskStatus = "pending"
    depends_on: list[str] = Field(default_factory=list)
    blocked_count: int = 0
    is_critical: bool = False
    evidence: str = ""
    artifact_links: list[str] = Field(default_factory=list)
    verification_result: Optional[str] = None
    blocking_reason: Optional[str] = None


class GoalRecord(BaseModel):
    id: str
    title: str
    stage: GoalStage = "aligning"
    spec_version: int = 1
    confirmed_spec_version: Optional[int] = None
    spec: GoalSpec = Field(default_factory=GoalSpec)
    tasks: list[GoalTask] = Field(default_factory=list)
    session_id: str
    bot_id: Optional[str] = None
    project_id: Optional[str] = None
    blocked_total: int = 0
    needs_you_prompt: Optional[str] = None
    created_at: str
    updated_at: str


class GoalCounts(BaseModel):
    total: int = 0
    aligning: int = 0
    awaiting_confirm: int = 0
    running: int = 0
    needs_you: int = 0
    reviewing: int = 0
    done: int = 0


class GoalListResponse(BaseModel):
    goals: list[GoalRecord] = Field(default_factory=list)
    counts: GoalCounts = Field(default_factory=GoalCounts)


class GoalCreateRequest(BaseModel):
    goal_text: str = Field(..., min_length=1, max_length=8000)
    title: Optional[str] = Field(default=None, max_length=160)
    session_id: Optional[str] = None
    bot_id: Optional[str] = None
    project_id: Optional[str] = None
    recent_messages: list[dict[str, Any]] = Field(default_factory=list)

    @field_validator("goal_text")
    @classmethod
    def _validate_goal_text(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("目标描述不能为空")
        return stripped


class GoalPatchRequest(BaseModel):
    title: Optional[str] = Field(default=None, max_length=160)
    stage: Optional[GoalStage] = None
    spec: Optional[GoalSpec] = None
    tasks: Optional[list[GoalTask]] = None
    needs_you_prompt: Optional[str] = None
    action: Optional[GoalAction] = None
    task_id: Optional[str] = None
    task_status: Optional[GoalTaskStatus] = None
    task_evidence: Optional[str] = None
    artifact_link: Optional[str] = None
    verification_result: Optional[str] = None
    blocking_reason: Optional[str] = None
    criterion_id: Optional[str] = None
    criterion_status: Optional[GoalCriterionStatus] = None
    criterion_evidence: Optional[str] = None
    decision_reply: Optional[str] = None


class GoalConfirmRequest(BaseModel):
    expected_spec_version: Optional[int] = None


class GoalSyncRequest(BaseModel):
    user_message: str = ""
    assistant_message: str = ""
