// API types — strict match to docs/api-contract.md (P0 + P1)

export type BotProvider = 'any' | 'deepseek' | 'openai' | 'gemini' | 'anthropic' | 'openai_compat'
export type PermissionMode = 'same_as_chat' | 'ask' | 'accept_edits' | 'auto_approve' | 'full_access'

export interface ModelItem {
  id: string
  label: string
  provider?: string
}

export interface ModelsResponse {
  default: string
  models: ModelItem[]
  bot_provider?: string
  provider_unconfigured?: boolean
}

export interface BotRecord {
  id: string
  name: string
  role: string
  theme_color: string
  is_leader: boolean
  provider: BotProvider
  default_model: string | null
  permission_mode: PermissionMode
  write_scope: string | null
  enabled: boolean
  tagline: string
  created_at: string
  updated_at: string
  version: string
}

export interface BotCreatePayload {
  id?: string
  name: string
  role?: string
  theme_color?: string
  is_leader?: boolean
  provider?: BotProvider
  default_model?: string | null
  permission_mode?: PermissionMode
  write_scope?: string | null
  enabled?: boolean
  tagline?: string
  soul?: string
}

export interface BotUpdatePayload {
  name?: string
  role?: string
  theme_color?: string
  is_leader?: boolean
  provider?: BotProvider
  default_model?: string | null
  permission_mode?: PermissionMode
  write_scope?: string | null
  enabled?: boolean
  tagline?: string
  expected_version?: string
}

export interface BotTextFile {
  bot_id: string
  content: string
  version: string
}

export interface SessionSummary {
  session_id: string
  bot_id: string | null
  title: string
  message_count: number
  updated_at: string
}

export interface SessionMessageItem {
  role: 'user' | 'assistant'
  content: string
}

export interface SessionMessagesResponse {
  session_id: string
  bot_id: string | null
  title: string
  updated_at: string | null
  messages: SessionMessageItem[]
}

export interface ChatStreamRequest {
  question: string
  session_id?: string
  user_context?: Record<string, unknown>
  model_id?: string | null
  bot_id?: string
  mode?: 'single' | 'group'
  permission_mode?: PermissionMode | null
  write_scope?: string | null
  system_prompt?: string | null
}

export interface SSEStatusEvent {
  type: 'status'
  phase: 'thinking' | 'tool_running' | 'responding'
  detail?: string
  run_id: string
  bot_id?: string | null
}

export interface SSEDeltaEvent {
  type: 'delta'
  text: string
  run_id: string
  bot_id?: string | null
}

export interface TraceItemCall {
  type: 'tool_call'
  name: string
  args?: Record<string, unknown>
  content?: null
  message?: null
  duration_ms?: null
}

export interface TraceItemResult {
  type: 'tool_result'
  name: string
  args?: null
  content?: string
  message?: null
  duration_ms?: number | null
}

export interface TraceItemError {
  type: 'error'
  name: string
  args?: null
  content?: null
  message?: string
  duration_ms?: number | null
}

export type TraceItem = TraceItemCall | TraceItemResult | TraceItemError

export interface SSETraceEvent {
  type: 'trace'
  item: TraceItem
  run_id: string
  bot_id?: string | null
}

export interface SSEDoneEvent {
  type: 'done'
  answer: string
  trace: TraceItem[]
  run_id: string
  bot_id?: string | null
}

export interface SSEErrorEvent {
  type: 'error'
  message: string
  code?: string
  retryable?: boolean
  run_id?: string
  bot_id?: string | null
}

// Live message types used by chatStreamStore and MessageStream
export interface LiveTraceStep {
  tool: string
  args: string
  durMs: number | null
}

export interface LiveMessage {
  id: string
  kind: 'user' | 'bot'
  botId?: string
  text: string
  traceSteps?: LiveTraceStep[]
  isStreaming?: boolean
  error?: { message: string; retryable: boolean }
  time: string
}
