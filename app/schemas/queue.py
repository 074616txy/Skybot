"""B2-1 会话指令队列与引导/插队/撤回契约模型。"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

QueueMode = Literal["queue", "steer", "jump"]
QueueItemStatus = Literal["queued", "paused"]
QueueActionType = Literal["steer", "jump", "recall", "move"]
QueueResumeAction = Literal["resume", "discard"]


class QueueItemRecord(BaseModel):
    id: str
    session_id: str
    content: str
    model: Optional[str] = None
    channel: Optional[Literal["local_cli", "api"]] = None
    cli_agent: Optional[str] = None
    reasoning_effort: Optional[Literal["off", "low", "medium", "high", "max"]] = None
    mode: QueueMode = "queue"
    status: QueueItemStatus = "queued"
    created_at: str


class SessionQueueStateResponse(BaseModel):
    session_id: str
    paused: bool = False
    pause_reason: Optional[str] = None
    items: list[QueueItemRecord] = Field(default_factory=list)


class QueueEnqueueRequest(BaseModel):
    content: str
    model: Optional[str] = None
    channel: Optional[Literal["local_cli", "api"]] = None
    cli_agent: Optional[str] = None
    reasoning_effort: Optional[Literal["off", "low", "medium", "high", "max"]] = None
    mode: QueueMode = "queue"


class QueueEnqueueResponse(BaseModel):
    item: QueueItemRecord
    queue: SessionQueueStateResponse


class QueueItemActionRequest(BaseModel):
    action: QueueActionType
    target_index: Optional[int] = None
    direction: Optional[Literal["up", "down"]] = None


class QueueItemActionResponse(BaseModel):
    action: QueueActionType
    item: Optional[QueueItemRecord] = None
    queue: SessionQueueStateResponse


class QueuePauseRequest(BaseModel):
    reason: Optional[str] = None


class QueueResumeRequest(BaseModel):
    action: QueueResumeAction


class QueueResumeResponse(BaseModel):
    action: QueueResumeAction
    discarded_items: list[QueueItemRecord] = Field(default_factory=list)
    queue: SessionQueueStateResponse


class QueueDequeueResponse(BaseModel):
    item: Optional[QueueItemRecord] = None
    queue: SessionQueueStateResponse
