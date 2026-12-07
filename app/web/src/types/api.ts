// API types — strict match to docs/api-contract.md (P0)

export interface ModelItem {
  id: string
  label: string
}

export interface ModelsResponse {
  default: string
  models: ModelItem[]
}

export interface ChatStreamRequest {
  question: string
  session_id?: string
  user_context?: Record<string, unknown>
  model_id?: string | null
  bot_id?: string
  mode?: 'single' | 'group'
  permission_mode?: 'same_as_chat' | 'ask' | 'accept_edits' | 'auto_approve' | 'full_access' | null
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
