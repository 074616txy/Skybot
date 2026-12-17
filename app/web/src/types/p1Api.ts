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

// ── Workstation APIs: Search / Tasks / Library (P3-00) ──────────────────────

export type P1SearchScope = 'all' | 'flow' | 'studio' | 'tasks' | 'library'
export type P1SearchHitType = 'session' | 'task' | 'library'

export interface P1SearchHitBase {
  workspace_mode: P1WorkspaceMode | null
  bot_id: string | null
  project_id: string | null
  session_id: string | null
  id: string
  type: P1SearchHitType
  space: P1WorkspaceMode
  title: string
  updated_at: string
}

export interface P1SearchMatch extends P1SearchHitBase {
  highlight: string
}

export interface P1SearchVisit extends P1SearchHitBase {
  snippet: string
}

export interface P1SearchResultsResponse {
  results: P1SearchMatch[]
}

export interface P1SearchRecentResponse {
  recent_visits: P1SearchVisit[]
}

export type P1SearchResponse = P1SearchResultsResponse | P1SearchRecentResponse

export type P1TaskStatus = 'pending' | 'running' | 'info' | 'done'
export type P1TaskCategory = 'goal' | 'task' | 'approval' | 'report'

export interface P1TaskStep {
  step_id: string
  title: string
  agent_id: string
  agent_name: string
  status: 'pending' | 'running' | 'done' | 'failed'
}

export interface P1TaskRecord {
  bot_id?: string | null
  project_id?: string | null
  id: string
  title: string
  description: string
  space: P1WorkspaceMode
  status: P1TaskStatus
  category: P1TaskCategory
  cron_expr?: string | null
  source_session_id?: string | null
  source_message_id?: string | null
  created_at: string
  updated_at: string
  subtasks?: P1TaskStep[]
  reply_text?: string | null
  decision?: 'approved' | 'rejected' | null
}

export interface P1TaskCounts {
  pending: number
  running: number
  info: number
}

export interface P1TasksResponse {
  items: P1TaskRecord[]
  counts: P1TaskCounts
}

export interface P1TaskCreateRequest {
  space: P1WorkspaceMode
  title: string
  description?: string
  project_id?: string | null
  auto_dispatch?: boolean
  cron_expr?: string | null
}

export type P1LibraryCategory = 'mount' | 'upload' | 'artifact'

export interface P1LibraryMount {
  id: string
  space: P1WorkspaceMode
  path: string
}

export interface P1LibraryDocument {
  id: string
  title: string
  category: P1LibraryCategory
  file_path: string
  file_ext: string
  size_bytes: number
  updated_at: string
  agent_id?: string | null
}

export interface P1LibraryResponse {
  mounts: P1LibraryMount[]
  items: P1LibraryDocument[]
}

export interface P1LibraryMountCreateRequest {
  space: P1WorkspaceMode
  path: string
}
