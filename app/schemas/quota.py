"""双通道额度总览与仓库外保险库（Vault）Schema（P0-1）。"""

from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

DefaultChannel = Literal["local_cli", "api"]
VaultProvider = Literal["openai", "deepseek", "gemini", "anthropic", "openai_compat"]


class VaultSecretMeta(BaseModel):
    key_id: str
    label: str
    provider: VaultProvider
    base_url: str
    default_model: Optional[str] = None
    masked_key: str
    enabled: bool = True
    source: Literal["vault"] = "vault"
    created_at: str
    updated_at: str
    last_test_status: Optional[Literal["ok", "error"]] = None
    last_test_message: Optional[str] = None
    last_tested_at: Optional[str] = None


class VaultListResponse(BaseModel):
    keys: list[VaultSecretMeta]
    status: Literal["ok", "empty", "corrupted", "unreadable"]
    read_only: bool = False
    warning: Optional[str] = None
    vault_path_display: str


class VaultCreateRequest(BaseModel):
    provider: VaultProvider
    api_key: str = Field(..., min_length=1)
    label: str = Field(default="", max_length=64)
    base_url: str = Field(default="", max_length=300)
    default_model: Optional[str] = Field(default=None, max_length=120)
    enabled: bool = True


class VaultUpdateRequest(BaseModel):
    provider: Optional[VaultProvider] = None
    api_key: Optional[str] = None
    label: Optional[str] = Field(default=None, max_length=64)
    base_url: Optional[str] = Field(default=None, max_length=300)
    default_model: Optional[str] = Field(default=None, max_length=120)
    enabled: Optional[bool] = None


class VaultTestResponse(BaseModel):
    key_id: str
    ok: bool
    status: Literal["ok", "error"]
    message: str
    latency_ms: int
    tested_at: str


class QuotaDefaultUpdateRequest(BaseModel):
    default_channel: Optional[DefaultChannel] = None
    default_agent: Optional[str] = None
    default_permission: Optional[str] = None


class QuotaResetOverridesRequest(BaseModel):
    bot_ids: Optional[list[str]] = None


class QuotaOverrideItem(BaseModel):
    target_id: str
    target_name: str
    channel: DefaultChannel
    cli_agent: Optional[str] = None
    provider: Optional[str] = None
    model: str
    summary: str


class QuotaEnvProviderItem(BaseModel):
    provider: str
    model_count: int
    model_labels: list[str] = []


class LocalCliQuotaSection(BaseModel):
    ready_count: int
    logged_in_count: int
    installed_count: int
    default_agent: str
    default_permission: str
    effective_default_agent: Optional[str] = None
    agents: list[dict[str, Any]]


class ApiQuotaSection(BaseModel):
    configured_count: int
    configured_providers: list[str]
    vault_key_count: int
    env_model_count: int
    total_model_count: int
    active_keys: list[VaultSecretMeta]
    env_providers: list[QuotaEnvProviderItem]
    vault_status: str
    vault_read_only: bool = False
    vault_warning: Optional[str] = None
    vault_path_display: str


class ChannelQuotaSummary(BaseModel):
    default_channel: DefaultChannel
    auto_fallback_allowed: bool = False
    local_cli: LocalCliQuotaSection
    api: ApiQuotaSection
    overrides: list[QuotaOverrideItem]


class QuotaResetOverridesResponse(BaseModel):
    reset_count: int
    reset_ids: list[str]
    summary: ChannelQuotaSummary
