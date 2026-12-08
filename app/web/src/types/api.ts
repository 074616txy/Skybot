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
  cli_agent?: string | null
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
  cli_agent?: string | null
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
  cli_agent?: string | null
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
  cli_agent?: string | null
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
  project_id?: string | null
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
  project_id?: string | null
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
  project_id?: string | null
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
  turn_id?: string
}

export interface SSEApprovalRequiredEvent {
  type: 'approval_required'
  approval_id: string
  tool: string
  args: Record<string, unknown>
  risk: 'read' | 'write' | 'exec'
  summary: string
  run_id?: string
  bot_id?: string | null
}

export interface SSEApprovalResolvedEvent {
  type: 'approval_resolved'
  approval_id: string
  decision: 'approved' | 'rejected' | 'timeout'
  tool: string
  run_id?: string
  bot_id?: string | null
}

// ── P2: Group Chat & Orchestration Types ──────────────────────────────────

export interface LocalAgentItem {
  id: string
  name: string
  command: string
  executable_path: string | null
  installed: boolean
  chat_supported: boolean
  enabled: boolean
  launch_preview: string
  description: string
  models?: ModelItem[]
}

export interface LocalAgentsResponse {
  default_agent: string
  default_permission: string
  installed_count: number
  agents: LocalAgentItem[]
}

export interface ProjectRecord {
  id: string
  name: string
  workspace_path: string | null
  description: string
  created_at: string
  updated_at: string
}

export interface ProjectCreatePayload {
  id?: string
  name: string
  workspace_path?: string | null
  description?: string
}

export interface GroupMessageRecord {
  id: string
  kind: 'user' | 'bot' | 'handoff'
  text: string
  bot_id?: string | null
  trace?: TraceItem[]
  from_bot?: string | null
  to_bot?: string | null
  task?: string | null
  reason?: string | null
  time: string
}

export interface GroupSummary {
  id: string
  name: string
  project_id: string
  member_ids: string[]
  leader_id?: string | null
  message_count: number
  created_at: string
  updated_at: string
}

export interface GroupDetail extends GroupSummary {
  messages: GroupMessageRecord[]
}

export interface GroupCreatePayload {
  id?: string
  name: string
  project_id?: string
  member_ids?: string[]
  leader_id?: string | null
}

export interface GroupChatRequest {
  question: string
  model_id?: string | null
  user_context?: Record<string, unknown>
  permission_mode?: PermissionMode
  write_scope?: string | null
}

export interface GroupRelayNode {
  botId: string
  status: 'done' | 'active' | 'queued'
  task?: string
}

export interface SSEGroupStatusEvent extends SSEStatusEvent {
  turn_id?: string
}

export interface SSEGroupDeltaEvent extends SSEDeltaEvent {
  turn_id?: string
}

export interface SSEGroupTraceEvent extends SSETraceEvent {
  turn_id?: string
}

export interface SSEGroupBotDoneEvent {
  type: 'bot_done'
  answer: string
  trace: TraceItem[]
  run_id: string
  bot_id: string
  turn_id: string
}

export interface SSEHandoffEvent {
  type: 'handoff'
  from_bot: string
  to_bot: string
  task: string
  reason?: string
  run_id: string
  bot_id?: string
}

export interface SSEGroupDoneEvent {
  type: 'done'
  turns: number
  handoffs: number
  run_id: string
}

// Live message types used by chatStreamStore and MessageStream
export interface LiveTraceStep {
  tool: string
  args: string
  durMs: number | null
}

export interface LiveMessage {
  id: string
  kind: 'user' | 'bot' | 'handoff' | 'approval'
  botId?: string
  text: string
  traceSteps?: LiveTraceStep[]
  isStreaming?: boolean
  error?: { message: string; retryable: boolean }
  time: string
  fromBot?: string
  toBot?: string
  task?: string
  reason?: string
  // 树苗阶段 #1：高危审批卡片字段
  approvalId?: string
  approvalTool?: string
  approvalArgs?: Record<string, unknown>
  approvalRisk?: 'read' | 'write' | 'exec'
  approvalSummary?: string
  approvalStatus?: 'pending' | 'approved' | 'rejected' | 'timeout'
}

// ── 收件箱与灵动岛前哨联动契约 ──────────────────────────────────────────────

export type InboxKind = 'approval' | 'action' | 'decision' | 'result' | 'mention' | 'error'
export type InboxStatus = 'needs_you' | 'in_progress' | 'unread' | 'done' | 'archived'
export type InboxPriority = 'high' | 'normal' | 'low'

export interface InboxTimelineEntry {
  id: string
  actor: 'bot' | 'owner' | 'system'
  actor_name: string
  text: string
  status_after?: InboxStatus | null
  created_at: string
}

export interface InboxOption {
  id: string
  label: string
  style?: 'primary' | 'danger' | 'default'
  recommended?: boolean
}

export interface InboxResolution {
  option_id?: string | null
  option_label?: string | null
  decision?: 'approved' | 'rejected' | null
  reply_text: string
  resolved_at: string
}

export interface InboxItemRecord {
  id: string
  kind: InboxKind
  status: InboxStatus
  priority: InboxPriority
  title: string
  body: string
  bot_id?: string | null
  bot_name?: string | null
  project_id?: string | null
  project_name?: string | null
  session_id?: string | null
  group_id?: string | null
  approval_id?: string | null
  tool_name?: string | null
  tool_args?: Record<string, unknown>
  options: InboxOption[]
  resolution?: InboxResolution | null
  timeline?: InboxTimelineEntry[]
  created_at: string
  updated_at: string
}

export interface InboxCounts {
  total: number
  needs_you: number
  in_progress: number
  unread: number
  done: number
  archived: number
  badge: number
}

export interface InboxListResponse {
  items: InboxItemRecord[]
  counts: InboxCounts
}

export interface InboxCreatePayload {
  kind?: InboxKind
  priority?: InboxPriority
  title: string
  body?: string
  bot_id?: string | null
  bot_name?: string | null
  project_id?: string | null
  project_name?: string | null
  session_id?: string | null
  group_id?: string | null
  options?: InboxOption[]
}

export interface InboxResolvePayload {
  option_id?: string | null
  decision?: 'approved' | 'rejected' | null
  reply_text?: string
  mark_done?: boolean
  resume_bot?: boolean
}

export interface SSEInboxCreatedEvent {
  type: 'inbox_created'
  item_id: string
  kind: InboxKind
  title: string
  bot_id?: string | null
}
