// P1 Dual-Workspace API types — strict match to docs/p1-api-contract.md (WO-03 & WO-04)

import type { ReasoningEffort } from './api'

export type P1WorkspaceMode = 'flow' | 'studio'

export type P1Provider =
  | 'any'
  | 'deepseek'
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'openai_compat'

export type P1BotScope = 'personal' | 'project'

export type P1BotPermissionMode =
  | 'same_as_chat'
  | 'ask'
  | 'accept_edits'
  | 'auto_approve'
  | 'full_access'

/**
 * Studio project permission_mode (reuses StudioPermissionLevel enum values).
 * Note: P1 strictly uses `permission_mode` and rejects legacy `permission_level`.
 */
export type P1StudioPermissionMode =
  | 'own'
  | 'ask'
  | 'accept-edits'
  | 'auto'
  | 'full-access'

export type P1ChatPermissionMode = P1BotPermissionMode | P1StudioPermissionMode

// ── List Responses ──────────────────────────────────────────────────────────

export interface P1IdListResponse {
  ids: string[]
}

export interface P1TopicListResponse {
  topics: string[]
}

// ── Bot Models ──────────────────────────────────────────────────────────────

export interface P1BotInitRequest {
  id: string
  name: string
}

export interface P1BotFields {
  name: string
  role: string | null
  provider: P1Provider
  default_model: string | null
  permission_mode: P1BotPermissionMode
}

export interface P1BotUpdateRequest extends P1BotFields {
  expected_etag: string
}

export interface P1BotView extends P1BotFields {
  id: string
  scope: P1BotScope
  project_id: string | null
  etag: string
}

// ── Project Models ──────────────────────────────────────────────────────────

export interface P1ProjectFields {
  name: string
  workspace_root: string
  permission_mode: P1StudioPermissionMode
}

export interface P1ProjectCreateRequest extends P1ProjectFields {
  project_id: string
  /** Optional: only accepted by POST /api/p1/studio/projects. Never sent on PUT. */
  auto_create_workspace?: boolean
}

export interface P1ProjectUpdateRequest extends P1ProjectFields {
  default_manager_bot: string | null
  expected_etag: string
}

export interface P1ProjectView extends P1ProjectFields {
  project_id: string
  default_manager_bot: string | null
  etag: string
}

// ── Group Models ────────────────────────────────────────────────────────────

export interface P1GroupFields {
  name: string
  bot_ids: string[]
}

export interface P1GroupCreateRequest extends P1GroupFields {
  group_id: string
}

export interface P1GroupUpdateRequest extends P1GroupFields {
  expected_etag: string
}

export interface P1GroupView extends P1GroupFields {
  project_id: string
  group_id: string
  etag: string
}

// ── Document (SOUL.md / MEMORY.md / memory/{topic}.md) Models ───────────────

export interface P1TextWriteRequest {
  content: string
  /** Explicit null is only for initial creation; otherwise pass the current etag. */
  expected_etag: string | null
}

export interface P1TextView {
  content: string
  etag: string
}

// ── Error & Conflict Models ─────────────────────────────────────────────────

export type P1ErrorCode =
  | 'unsafe_path'
  | 'invalid_request'
  | 'invalid_value'
  | 'ownership_error'
  | 'not_found'
  | 'version_conflict'
  | 'internal_error'
  | 'storage_not_configured'
  | (string & {})

export interface P1ErrorBody {
  code: P1ErrorCode
  message: string
}

export interface P1ConflictBody extends P1ErrorBody {
  code: 'version_conflict'
  expected_etag: string | null
  latest_etag: string | null
}

// ── Client-side Helper Models (never sent to P1 backend) ────────────────────

export interface P1BatchFailure {
  id: string
  error: Error
}

export interface P1BatchDetailResult<T> {
  ids: string[]
  items: T[]
  failures: P1BatchFailure[]
}

/**
 * Pure frontend display metadata derived deterministically from bot_id.
 * Never include these fields in P1 POST/PUT request bodies.
 */
export interface P1BotDisplayMeta {
  theme_color: string
  avatar_bg: string
  avatar_text: string
  initials: string
}

// ── WO-04: Explicit P1 /chat/stream Request Types ───────────────────────────

export interface P1ChatStreamRequestBase {
  question: string
  session_id: string
  mode?: 'single'
  model_id?: string | null
  permission_mode?: P1ChatPermissionMode | null
  channel_override?: 'api' | null
  user_context?: Record<string, unknown>
  reasoning_effort?: ReasoningEffort | null
  is_steer?: boolean
}

export interface P1FlowChatStreamRequest extends P1ChatStreamRequestBase {
  workspace_mode: 'flow'
  bot_id: string
  project_id?: null
}

export interface P1StudioChatStreamRequest extends P1ChatStreamRequestBase {
  workspace_mode: 'studio'
  project_id: string
  /** Omit or pass null to fall back to the project's default_manager_bot. */
  bot_id?: string | null
}

export type P1ChatStreamRequest = P1FlowChatStreamRequest | P1StudioChatStreamRequest
