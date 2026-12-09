# app/schemas/plugins.py
# =====================================================
# B4-1 统一插件中心（Skills / MCP / 本机开发 CLI / 内置元技能）Schemas
# =====================================================

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

SkillScope = Literal["global", "project", "meta"]
McpTransport = Literal["stdio", "http"]
McpScope = Literal["global", "project"]
HealthStatus = Literal["unknown", "ok", "error"]


class SkillRecord(BaseModel):
    id: str
    slug: str
    command: str
    name: str
    description: str = ""
    content: str = ""
    scope: SkillScope = "global"
    is_meta: bool = False
    project_id: Optional[str] = None
    project_name: Optional[str] = None
    enabled: bool = True
    file_path_display: str = ""
    updated_at: Optional[str] = None


class SkillCreateRequest(BaseModel):
    slug: str = Field(..., min_length=1, max_length=48)
    name: str = Field(..., min_length=1, max_length=100)
    description: str = Field(default="", max_length=400)
    content: str = Field(..., min_length=1, max_length=40000)
    scope: Literal["global", "project"] = "global"
    project_id: Optional[str] = None
    enabled: bool = True

    @field_validator("slug", "name", "content")
    @classmethod
    def _validate_non_empty(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("必填字段不能为空")
        return stripped


class SkillPatchRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=100)
    description: Optional[str] = Field(default=None, max_length=400)
    content: Optional[str] = Field(default=None, max_length=40000)
    enabled: Optional[bool] = None


class McpServerRecord(BaseModel):
    id: str
    name: str
    transport: McpTransport = "stdio"
    scope: McpScope = "global"
    project_id: Optional[str] = None
    project_name: Optional[str] = None
    enabled: bool = True
    command: Optional[str] = None
    args: list[str] = Field(default_factory=list)
    url: Optional[str] = None
    env: dict[str, str] = Field(default_factory=dict)
    masked_secrets: dict[str, str] = Field(default_factory=dict)
    secret_keys: list[str] = Field(default_factory=list)
    health_status: HealthStatus = "unknown"
    health_message: Optional[str] = None
    tools_count: int = 0
    tool_names: list[str] = Field(default_factory=list)
    last_checked_at: Optional[str] = None
    storage_path_display: str = ""
    created_at: str
    updated_at: str


class McpServerCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    transport: McpTransport = "stdio"
    scope: McpScope = "global"
    project_id: Optional[str] = None
    enabled: bool = True
    command: Optional[str] = None
    args: list[str] = Field(default_factory=list)
    url: Optional[str] = None
    env: dict[str, str] = Field(default_factory=dict)
    secret_env: dict[str, str] = Field(default_factory=dict)
    auth_token: Optional[str] = None

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("MCP 服务名称不能为空")
        return stripped


class McpServerPatchRequest(BaseModel):
    name: Optional[str] = Field(default=None, max_length=100)
    transport: Optional[McpTransport] = None
    enabled: Optional[bool] = None
    command: Optional[str] = None
    args: Optional[list[str]] = None
    url: Optional[str] = None
    env: Optional[dict[str, str]] = None
    secret_env: Optional[dict[str, str]] = None
    auth_token: Optional[str] = None


class McpHealthResponse(BaseModel):
    server: McpServerRecord
    ok: bool
    tools_count: int = 0
    tool_names: list[str] = Field(default_factory=list)
    message: str = ""
    duration_ms: int = 0


class CliToolRecord(BaseModel):
    id: str
    name: str
    installed: bool = False
    logged_in: bool = False
    version: Optional[str] = None
    executable: Optional[str] = None
    status_label: str = "未安装"
    detail: str = ""


class PluginsOverviewCounts(BaseModel):
    total: int = 0
    skills: int = 0
    meta_skills: int = 0
    mcp_servers: int = 0
    cli_tools: int = 0


class PluginsOverviewResponse(BaseModel):
    skills: list[SkillRecord] = Field(default_factory=list)
    meta_skills: list[SkillRecord] = Field(default_factory=list)
    mcp_servers: list[McpServerRecord] = Field(default_factory=list)
    cli_tools: list[CliToolRecord] = Field(default_factory=list)
    counts: PluginsOverviewCounts = Field(default_factory=PluginsOverviewCounts)
