"""三层模型推荐引擎与轻量反馈接口 Schema（P0-2）。"""

from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

ChannelType = Literal["local_cli", "api"]


class RecommendedModelItem(BaseModel):
    model_id: str
    display_name: str
    channel: ChannelType
    provider: str
    agent_id: str
    score: int
    reason: str
    matched_factors: list[str] = []
    health_status: Literal["ok", "unknown"] = "unknown"
    cost_tier: str
    latency_tier: str
    tag_source: str
    tag_updated_at: str
    tag_stale: bool = False


class AvailableModelItem(BaseModel):
    model_id: str
    display_name: str
    channel: ChannelType
    provider: str
    agent_id: str
    health_status: str = "unknown"
    note: Optional[str] = None


class ExcludedModelItem(BaseModel):
    model_id: str
    display_name: str
    channel: ChannelType
    agent_id: str
    reason: str


class ModelRecommendationResponse(BaseModel):
    role: str
    default_channel: ChannelType
    table_source: Literal["builtin", "override", "builtin_fallback"] = "builtin"
    fallback_mode: bool = False
    guidance: Optional[str] = None
    recommended: list[RecommendedModelItem] = []
    available_only: list[AvailableModelItem] = []
    excluded: list[ExcludedModelItem] = []


class EngineeringRoleRecommendation(BaseModel):
    engineering_role: str
    label: str
    default_bot_id: str
    default_bot_name: str
    default_role_title: str
    default_color: str
    is_leader: bool = False
    mapped_role: str
    soul_summary: str = ""
    top_pick: Optional[dict[str, Any]] = None
    recommendation: ModelRecommendationResponse


class TeamRecommendationResponse(BaseModel):
    mode: Literal["batch"] = "batch"
    roles: list[str] = []
    default_channel: ChannelType
    items: list[EngineeringRoleRecommendation] = []


class ModelFeedbackRequest(BaseModel):
    role: str = "general"
    bot_id: Optional[str] = None
    shown_models: list[str] = Field(default_factory=list)
    selected_model: Optional[str] = None
    selected_channel: Optional[ChannelType] = None
    switched_from: Optional[str] = None
    failed_model: Optional[str] = None
    reason: Optional[str] = Field(default=None, max_length=200)


class ModelFeedbackResponse(BaseModel):
    feedback_id: str
    timestamp: str
    role: str
    bot_id: Optional[str] = None
    shown_models: list[str] = []
    selected_model: Optional[str] = None
    selected_channel: Optional[ChannelType] = None
    switched_from: Optional[str] = None
    failed_model: Optional[str] = None
    reason: Optional[str] = None
