// API types — strict match to docs/api-contract.md (P0 + P1)

export type BotProvider = 'any' | 'deepseek' | 'openai' | 'gemini' | 'anthropic' | 'openai_compat'
export type PermissionMode = 'same_as_chat' | 'ask' | 'accept_edits' | 'auto_approve' | 'full_access'
export type QuotaChannel = 'local_cli' | 'api'
export type ReasoningEffort = 'off' | 'low' | 'medium' | 'high' | 'max'
export type VaultProvider = 'openai' | 'deepseek' | 'gemini' | 'anthropic' | 'openai_compat'
export type WorkspaceMode = 'flow' | 'studio'
export type IslandThemeId = 'starfield' | 'rainstorm' | 'sunshine' | (string & {})
export type StudioPermissionLevel = 'own' | 'ask' | 'accept-edits' | 'auto' | 'full-access'
export type BotScope = 'personal' | 'project'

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
  scope?: BotScope
  project_id?: string | null
  avatar_style?: string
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
  scope?: BotScope
  project_id?: string | null
  avatar_style?: string | null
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
  avatar_style?: string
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
  session_kind?: 'chat' | 'task'
  inbox_item_id?: string | null
  parent_session_id?: string | null
  forked_from_message_id?: string | null
  worktree_path?: string | null
  worktree_branch?: string | null
  archived?: boolean
  last_message_preview?: string | null
}

export type ApprovalScope = 'once' | 'session'

export interface CompactMeta {
  before_tokens: number
  after_tokens: number
  freed_tokens: number
  compacted_count: number
  kept_count: number
  reason: 'manual' | 'auto' | string
  summary: string
  compacted_at?: string
}

export interface SessionContextMetrics {
  usedTokens: number
  limitTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  uncachedInputTokens: number
  isEstimated: boolean
}

export interface SessionMessageItem {
  role: 'user' | 'assistant'
  content: string
  is_steer?: boolean
  msg_id?: string | null
  git_commit?: string | null
  turn_config?: Record<string, unknown> | null
  compact_meta?: CompactMeta | null
}

export interface SessionMessagesResponse {
  session_id: string
  bot_id: string | null
  project_id?: string | null
  title: string
  updated_at: string | null
  session_kind?: 'chat' | 'task'
  inbox_item_id?: string | null
  parent_session_id?: string | null
  forked_from_message_id?: string | null
  worktree_path?: string | null
  worktree_branch?: string | null
  archived?: boolean
  messages: SessionMessageItem[]
}

export interface ChatStreamRequest {
  question: string
  session_id?: string
  user_context?: Record<string, unknown>
  model_id?: string | null
  bot_id?: string | null
  project_id?: string | null
  mode?: 'single' | 'group'
  permission_mode?: PermissionMode | StudioPermissionLevel | null
  write_scope?: string | null
  workspace_mode?: WorkspaceMode | null
  system_prompt?: string | null
  channel_override?: QuotaChannel | null
  cli_agent_override?: string | null
  reasoning_effort?: ReasoningEffort | null
  is_steer?: boolean
  worktree_mode?: 'main' | 'existing' | 'new' | null
  worktree_path?: string | null
  worktree_branch?: string | null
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
  context_used_tokens?: number
  context_limit_tokens?: number
  cache_read_tokens?: number
  cache_write_tokens?: number
  uncached_input_tokens?: number
}

export type StreamErrorSource = 'http' | 'sse' | 'network' | 'stream_interrupted'

export interface SSEErrorEvent {
  type: 'error'
  message: string
  code?: string
  retryable?: boolean
  run_id?: string
  bot_id?: string | null
  turn_id?: string
  source?: StreamErrorSource
  httpStatus?: number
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
  ready?: boolean
  logged_in?: boolean
  billing_note?: string
  launch_preview: string
  description: string
  models?: ModelItem[]
}

export interface LocalAgentsResponse {
  default_agent: string
  default_permission: string
  installed_count: number
  ready_count?: number
  logged_in_count?: number
  agents: LocalAgentItem[]
}

export interface ProjectRecord {
  id: string
  name: string
  workspace_path: string | null
  description: string
  permission_level?: StudioPermissionLevel
  created_at: string
  updated_at: string
}

export interface ProjectCreatePayload {
  id?: string
  name: string
  workspace_path?: string | null
  description?: string
  permission_level?: StudioPermissionLevel
}

export interface ProjectUpdatePayload {
  name?: string
  workspace_path?: string | null
  description?: string
  permission_level?: StudioPermissionLevel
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
  last_message_preview?: string | null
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
  permission_mode?: PermissionMode | StudioPermissionLevel
  write_scope?: string | null
  workspace_mode?: WorkspaceMode | null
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
  kind: 'user' | 'bot' | 'handoff' | 'approval' | 'bot_proposal' | 'task_dispatch'
  botId?: string
  text: string
  traceSteps?: LiveTraceStep[]
  isStreaming?: boolean
  error?: { message: string; retryable: boolean; code?: string; source?: StreamErrorSource; httpStatus?: number }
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
  approvalScope?: ApprovalScope
  // P1-2：建助手提案卡与派活结果条
  proposal?: BotProposalPayload
  dispatchedTask?: DispatchedTaskSummary
  // B2-1：中途引导消息标记
  isSteer?: boolean
  // B2-2：分叉与回退元信息
  msgId?: string | null
  gitCommit?: string | null
  turnConfig?: Record<string, unknown> | null
  // B2-3：上下文压缩记录
  compactMeta?: CompactMeta | null
}

// ── 收件箱与灵动岛前哨联动契约 ──────────────────────────────────────────────

export type InboxKind = 'approval' | 'action' | 'decision' | 'result' | 'mention' | 'error' | 'task'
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
  parent_session_id?: string | null
  dispatched_by_bot_id?: string | null
  dispatched_by_bot_name?: string | null
  proposal_id?: string | null
  previous_status?: InboxStatus | null
  task_phase_label?: string | null
  failed?: boolean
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
  approval_scope?: ApprovalScope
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

// ── P1-2：建助手提案卡与聊天 ≠ 派活契约 ────────────────────────────────────

export interface BotProposalItem {
  item_id: string
  bot_id?: string | null
  bot_name: string
  role: string
  tagline: string
  schedule_hint?: string | null
  target_scope: string
  reason: string
  recommended_channel: QuotaChannel
  recommended_cli_agent?: string | null
  recommended_provider: BotProvider
  recommended_model?: string | null
  recommend_reason?: string | null
  theme_color: string
  permission_mode: PermissionMode
  soul_draft: string
  initial_task?: string | null
  selected: boolean
  created_bot_id?: string | null
  dispatch_item_id?: string | null
  dispatch_session_id?: string | null
}

export interface BotProposalCreatedBot {
  bot_id: string
  bot_name: string
  role: string
  theme_color: string
  dispatch_item_id?: string | null
  dispatch_session_id?: string | null
}

export interface BotProposalPayload {
  proposal_id: string
  title: string
  bot_id?: string | null
  bot_name: string
  role: string
  tagline: string
  schedule_hint?: string | null
  target_scope: string
  reason: string
  recommended_channel: QuotaChannel
  recommended_cli_agent?: string | null
  recommended_provider: BotProvider
  recommended_model?: string | null
  recommend_reason?: string | null
  soul_draft: string
  items: BotProposalItem[]
  is_batch: boolean
  initial_task?: string | null
  source_bot_id?: string | null
  source_session_id?: string | null
  project_id?: string | null
  inbox_item_id?: string | null
  status: 'pending' | 'created' | 'rejected'
  created_bots: BotProposalCreatedBot[]
  error_message?: string | null
  created_at: string
  updated_at: string
}

export interface BotProposalResolveRequest {
  action: 'confirm' | 'reject'
  selected_item_ids?: string[]
  auto_dispatch?: boolean
}

export interface BotProposalResolveResponse {
  proposal: BotProposalPayload
  created_bots: BotProposalCreatedBot[]
  dispatched_tasks: Array<Record<string, unknown>>
}

export interface DispatchedTaskSummary {
  item_id: string
  session_id: string
  parent_session_id?: string | null
  bot_id: string
  bot_name: string
  title: string
  status: InboxStatus
}

export interface SSEBotProposalEvent {
  type: 'bot_proposal'
  proposal: BotProposalPayload
  bot_id?: string | null
}

export interface SSETaskDispatchedEvent extends DispatchedTaskSummary {
  type: 'task_dispatched'
}

// ── P0-1 v1.1：双通道额度总览、仓库外安全 Vault 与会话级覆盖契约 ─────────────

export interface VaultSecretMeta {
  key_id: string
  label: string
  provider: VaultProvider
  base_url: string
  default_model?: string | null
  masked_key: string
  enabled: boolean
  source: 'vault'
  created_at: string
  updated_at: string
  last_test_status?: 'ok' | 'error' | null
  last_test_message?: string | null
  last_tested_at?: string | null
}

export interface VaultListResponse {
  keys: VaultSecretMeta[]
  status: 'ok' | 'empty' | 'corrupted' | 'unreadable'
  read_only: boolean
  warning?: string | null
  vault_path_display: string
}

export interface VaultCreatePayload {
  provider: VaultProvider
  api_key: string
  label?: string
  base_url?: string
  default_model?: string | null
  enabled?: boolean
}

export interface VaultUpdatePayload {
  provider?: VaultProvider
  api_key?: string
  label?: string
  base_url?: string
  default_model?: string | null
  enabled?: boolean
}

export interface VaultTestResponse {
  key_id: string
  ok: boolean
  status: 'ok' | 'error'
  message: string
  latency_ms: number
  tested_at: string
}

export interface QuotaOverrideItem {
  target_id: string
  target_name: string
  channel: QuotaChannel
  cli_agent?: string | null
  provider?: string | null
  model: string
  summary: string
}

export interface QuotaEnvProviderItem {
  provider: string
  model_count: number
  model_labels: string[]
}

export interface LocalCliQuotaSection {
  ready_count: number
  logged_in_count: number
  installed_count: number
  default_agent: string
  default_permission: string
  effective_default_agent?: string | null
  agents: LocalAgentItem[]
}

export interface ApiQuotaSection {
  configured_count: number
  configured_providers: string[]
  vault_key_count: number
  env_model_count: number
  total_model_count: number
  active_keys: VaultSecretMeta[]
  env_providers: QuotaEnvProviderItem[]
  vault_status: string
  vault_read_only: boolean
  vault_warning?: string | null
  vault_path_display: string
}

export interface ChannelQuotaSummary {
  default_channel: QuotaChannel
  auto_fallback_allowed: boolean
  local_cli: LocalCliQuotaSection
  api: ApiQuotaSection
  overrides: QuotaOverrideItem[]
}

export interface QuotaResetOverridesResponse {
  reset_count: number
  reset_ids: string[]
  summary: ChannelQuotaSummary
}

export interface SessionChannelOverride {
  channel?: QuotaChannel | null
  cliAgent?: string | null
  modelId?: string | null
  reasoningEffort?: ReasoningEffort | null
}

// ── P0-2：三层模型推荐引擎与轻量反馈契约 ────────────────────────────────────

export interface RecommendedModelItem {
  model_id: string
  display_name: string
  channel: QuotaChannel
  provider: string
  agent_id: string
  score: number
  reason: string
  matched_factors: string[]
  health_status: 'ok' | 'unknown'
  cost_tier: string
  latency_tier: string
  tag_source: string
  tag_updated_at: string
  tag_stale: boolean
}

export interface AvailableModelItem {
  model_id: string
  display_name: string
  channel: QuotaChannel
  provider: string
  agent_id: string
  health_status: string
  note?: string | null
}

export interface ExcludedModelItem {
  model_id: string
  display_name: string
  channel: QuotaChannel
  agent_id: string
  reason: string
}

export interface ModelRecommendationResponse {
  role: string
  default_channel: QuotaChannel
  table_source: 'builtin' | 'override' | 'builtin_fallback'
  fallback_mode: boolean
  guidance?: string | null
  recommended: RecommendedModelItem[]
  available_only: AvailableModelItem[]
  excluded: ExcludedModelItem[]
}

export interface ModelFeedbackPayload {
  role?: string
  bot_id?: string | null
  shown_models?: string[]
  selected_model?: string | null
  selected_channel?: QuotaChannel | null
  switched_from?: string | null
  failed_model?: string | null
  reason?: string | null
}

export interface ModelFeedbackResponse extends ModelFeedbackPayload {
  feedback_id: string
  timestamp: string
}

// ── B2-1：会话指令队列、引导、插队与撤回契约 ─────────────────────────────────

export type QueueMode = 'queue' | 'steer' | 'jump'
export type QueueItemStatus = 'queued' | 'paused'
export type QueueActionType = 'steer' | 'jump' | 'recall' | 'move'
export type QueueResumeAction = 'resume' | 'discard'

export interface QueueItem {
  id: string
  session_id: string
  content: string
  model?: string | null
  channel?: QuotaChannel | null
  cli_agent?: string | null
  reasoning_effort?: ReasoningEffort | null
  mode: QueueMode
  status: QueueItemStatus
  created_at: string
}

export interface SessionQueueState {
  session_id: string
  paused: boolean
  pause_reason?: string | null
  items: QueueItem[]
}

export interface SSESteerAppliedEvent {
  type: 'steer_applied'
  item_id: string
  content: string
  run_id: string
  bot_id?: string | null
}

// ── B2-2：对话分叉、回退与 Git Worktree 并行隔离契约 ───────────────────────────

export type WorktreeMode = 'main' | 'existing' | 'new'
export type SessionRollbackScope = 'conversation' | 'code' | 'both'

export interface SessionWorktreeChoice {
  mode: WorktreeMode
  path?: string | null
  branch?: string | null
}

export interface WorktreeItem {
  path: string
  branch?: string | null
  head?: string | null
  is_main: boolean
  dirty: boolean
}

export interface ProjectWorktreesResponse {
  project_id: string
  is_git_repo: boolean
  workspace_path?: string | null
  current_branch?: string | null
  worktrees: WorktreeItem[]
}

export interface SessionForkResponse {
  session: SessionSummary
  parent_session_id: string
  parent_title: string
  forked_from_message_id: string
  inherited_count: number
  messages: SessionMessageItem[]
}

export interface SessionRollbackResponse {
  session_id: string
  scope: SessionRollbackScope
  kept_count: number
  discarded_count: number
  restored_text: string
  restored_turn_config?: Record<string, unknown> | null
  code_rolled_back: boolean
  rolled_back_to_commit?: string | null
  messages: SessionMessageItem[]
}

// ── B2-3：真实上下文统计与 /compact 压缩响应契约 ─────────────────────────────

export interface SessionCompactResponse {
  session_id: string
  before_tokens: number
  after_tokens: number
  freed_tokens: number
  context_used_tokens: number
  context_limit_tokens: number
  compacted_count: number
  kept_count: number
  summary: string
  reason: 'manual' | 'auto'
  messages: SessionMessageItem[]
}

// ── B2-4：自定义收藏表情 & 录屏/聊天附件契约 ─────────────────────────────────

export interface CustomEmojiItem {
  id: string
  label: string
  filename: string
  content_type: string
  size: number
  url: string
  created_at: string
}

export interface UploadedAttachmentItem {
  id: string
  filename: string
  content_type: string
  size: number
  kind: 'video' | 'image' | 'file'
  url: string
  created_at: string
}

// ── B3-1：本机用量与成本账本分析契约 ───────────────────────────────────────

export type UsageGroupBy = 'bot' | 'model' | 'account' | 'project' | 'session'

export interface UsageFilterParams {
  days?: number
  start_date?: string
  end_date?: string
  channel?: 'all' | QuotaChannel
  workspace_mode?: 'all' | WorkspaceMode
  group_by?: UsageGroupBy
  bot_id?: string | null
  model_id?: string | null
  account?: string | null
  project_id?: string | null
  session_id?: string | null
}

export interface UsageSummaryMetrics {
  total_tokens: number
  input_tokens: number
  output_tokens: number
  reasoning_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  uncached_input_tokens: number
  call_count: number
  ok_count: number
  error_count: number
  avg_output_tps: number
  cache_hit_rate: number
  estimated_cost_usd: number
}

export interface UsageDeltas {
  total_tokens_pct: number | null
  call_count_pct: number | null
  avg_output_tps_pct: number | null
  cache_hit_rate_diff: number
  estimated_cost_pct: number | null
}

export interface UsageTrendPoint {
  date: string
  total_tokens: number
  call_count: number
  estimated_cost_usd: number
  by_type: {
    uncached_input: number
    cache_read: number
    cache_write: number
    output: number
    reasoning: number
  }
  by_bot: Record<string, number>
  by_model: Record<string, number>
}

export interface UsageBreakdownRow {
  key: string
  label: string
  filter_field: 'bot_id' | 'model_id' | 'account' | 'project_id' | 'session_id'
  filter_value: string
  share_pct: number
  call_count: number
  ok_count: number
  error_count: number
  total_tokens: number
  input_tokens: number
  output_tokens: number
  reasoning_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  cache_hit_rate: number
  estimated_cost_usd: number
  last_active_at: string
}

export interface UsageStatsResponse {
  range: {
    days: number
    start_date: string
    end_date: string
    prev_start_date: string
    prev_end_date: string
  }
  filters: {
    channel: 'all' | QuotaChannel
    group_by: UsageGroupBy
    bot_id?: string | null
    model_id?: string | null
    account?: string | null
    project_id?: string | null
    session_id?: string | null
  }
  summary: UsageSummaryMetrics
  previous_summary: UsageSummaryMetrics
  deltas: UsageDeltas
  trend: UsageTrendPoint[]
  breakdown: UsageBreakdownRow[]
}

export interface UsageCallRecord {
  call_id: string
  timestamp: string
  bot_id?: string | null
  bot_name: string
  session_id?: string | null
  session_title?: string
  project_id?: string | null
  project_name: string
  workspace_mode?: WorkspaceMode
  agent_id?: string | null
  account_key: string
  account_label: string
  model_id: string
  channel: QuotaChannel
  reasoning_effort?: string | null
  status: 'ok' | 'error'
  error_code?: string | null
  duration_ms: number
  input_tokens: number
  output_tokens: number
  reasoning_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  uncached_input_tokens: number
  total_tokens: number
  output_tps: number
  cache_hit_rate: number
  estimated_cost_usd: number
}

export interface UsageCallsResponse {
  total: number
  limit: number
  offset: number
  calls: UsageCallRecord[]
}

// ── B3-2: Automations Engine ────────────────────────────────────────────

export type AutomationScheduleType = 'cron' | 'once'
export type AutomationStatus = 'active' | 'paused' | 'needs_attention' | 'archived'
export type AutomationChannel = 'default' | 'local_cli' | 'api'
export type AutomationAction = 'pause' | 'resume' | 'archive' | 'restore' | 'reset_failures'

export interface AutomationRunRecord {
  id: string
  trigger: 'scheduled' | 'manual'
  status: 'ok' | 'error'
  started_at: string
  finished_at: string
  duration_ms: number
  summary: string
  error?: string | null
  session_id: string
}

export interface AutomationRecord {
  id: string
  name: string
  prompt: string
  schedule_type: AutomationScheduleType
  cron_expr?: string | null
  run_at?: string | null
  schedule_label: string
  project_id?: string | null
  project_name?: string | null
  bot_id: string
  bot_name?: string | null
  model_id?: string | null
  channel: AutomationChannel
  cli_agent?: string | null
  enabled: boolean
  status: AutomationStatus
  consecutive_failures: number
  last_error?: string | null
  session_id: string
  next_run_at?: string | null
  last_run_at?: string | null
  paused_at?: string | null
  completed_at?: string | null
  archived_at?: string | null
  archived_reason?: string | null
  inbox_item_id?: string | null
  storage_scope: 'global' | 'workspace'
  storage_path_display: string
  running: boolean
  runs: AutomationRunRecord[]
  created_at: string
  updated_at: string
}

export interface AutomationCounts {
  total: number
  needs_attention: number
  active: number
  paused: number
  archived: number
}

export interface AutomationListResponse {
  automations: AutomationRecord[]
  counts: AutomationCounts
}

export interface AutomationParseNLResponse {
  name: string
  prompt: string
  schedule_type: AutomationScheduleType
  cron_expr?: string | null
  run_at?: string | null
  schedule_label: string
  project_id?: string | null
  bot_id?: string | null
  model_id?: string | null
  channel: AutomationChannel
  cli_agent?: string | null
  next_run_at?: string | null
  warnings: string[]
}

export interface AutomationCreatePayload {
  name: string
  prompt: string
  schedule_type: AutomationScheduleType
  cron_expr?: string | null
  run_at?: string | null
  project_id?: string | null
  bot_id?: string | null
  model_id?: string | null
  channel?: AutomationChannel
  cli_agent?: string | null
  enabled?: boolean
}

export interface AutomationPatchPayload {
  name?: string
  prompt?: string
  schedule_type?: AutomationScheduleType
  cron_expr?: string | null
  run_at?: string | null
  project_id?: string | null
  bot_id?: string | null
  model_id?: string | null
  channel?: AutomationChannel
  cli_agent?: string | null
  enabled?: boolean
  status?: AutomationStatus
  action?: AutomationAction
}

export interface AutomationRunNowResponse {
  automation: AutomationRecord
  run: AutomationRunRecord
}

// ── B3-3: /goal 目标空间编排 ────────────────────────────────────────────

export type GoalStage =
  | 'aligning'
  | 'awaiting_confirm'
  | 'running'
  | 'needs_you'
  | 'reviewing'
  | 'done'

export type GoalTaskStatus =
  | 'pending'
  | 'running'
  | 'blocked'
  | 'needs_you'
  | 'done'
  | 'failed'

export type GoalCriterionStatus = 'pending' | 'verified' | 'failed'

export type GoalAction =
  | 'request_confirm'
  | 'pause_needs_you'
  | 'resume_running'
  | 'enter_review'
  | 'complete'

export interface GoalCriterion {
  id: string
  text: string
  status: GoalCriterionStatus
  evidence?: string | null
}

export interface GoalSpec {
  outcome: string
  acceptance_criteria: GoalCriterion[]
  scope: string[]
  out_of_scope: string[]
  decisions: string[]
  open_questions: string[]
}

export interface GoalTask {
  id: string
  title: string
  status: GoalTaskStatus
  depends_on: string[]
  blocked_count: number
  is_critical: boolean
  evidence: string
  artifact_links: string[]
  verification_result?: string | null
  blocking_reason?: string | null
}

export interface GoalRecord {
  id: string
  title: string
  stage: GoalStage
  spec_version: number
  confirmed_spec_version?: number | null
  spec: GoalSpec
  tasks: GoalTask[]
  session_id: string
  bot_id?: string | null
  project_id?: string | null
  blocked_total: number
  needs_you_prompt?: string | null
  created_at: string
  updated_at: string
}

export interface GoalCounts {
  total: number
  aligning: number
  awaiting_confirm: number
  running: number
  needs_you: number
  reviewing: number
  done: number
}

export interface GoalListResponse {
  goals: GoalRecord[]
  counts: GoalCounts
}

export interface GoalCreatePayload {
  goal_text: string
  title?: string | null
  session_id?: string | null
  bot_id?: string | null
  project_id?: string | null
  recent_messages?: Array<{ role: string; content: string }>
}

export interface GoalPatchPayload {
  title?: string
  stage?: GoalStage
  spec?: GoalSpec
  tasks?: GoalTask[]
  needs_you_prompt?: string | null
  action?: GoalAction
  task_id?: string
  task_status?: GoalTaskStatus
  task_evidence?: string
  artifact_link?: string
  verification_result?: string
  blocking_reason?: string | null
  criterion_id?: string
  criterion_status?: GoalCriterionStatus
  criterion_evidence?: string
  decision_reply?: string
}

// ── B4-1: Plugins Center (Skills / MCP / Native CLI / Meta Skills) ─────

export type SkillScope = 'global' | 'project' | 'meta'
export type McpTransport = 'stdio' | 'http'
export type McpScope = 'global' | 'project'
export type PluginHealthStatus = 'unknown' | 'ok' | 'error'

export interface SkillRecord {
  id: string
  slug: string
  command: string
  name: string
  description: string
  content: string
  scope: SkillScope
  is_meta: boolean
  project_id?: string | null
  project_name?: string | null
  enabled: boolean
  file_path_display: string
  updated_at?: string | null
}

export interface SkillCreatePayload {
  slug: string
  name: string
  description?: string
  content: string
  scope: 'global' | 'project'
  project_id?: string | null
  enabled?: boolean
}

export interface SkillPatchPayload {
  name?: string
  description?: string
  content?: string
  enabled?: boolean
}

export interface McpServerRecord {
  id: string
  name: string
  transport: McpTransport
  scope: McpScope
  project_id?: string | null
  project_name?: string | null
  enabled: boolean
  command?: string | null
  args: string[]
  url?: string | null
  env: Record<string, string>
  masked_secrets: Record<string, string>
  secret_keys: string[]
  health_status: PluginHealthStatus
  health_message?: string | null
  tools_count: number
  tool_names: string[]
  last_checked_at?: string | null
  storage_path_display: string
  created_at: string
  updated_at: string
}

export interface McpServerCreatePayload {
  name: string
  transport: McpTransport
  scope: McpScope
  project_id?: string | null
  enabled?: boolean
  command?: string | null
  args?: string[]
  url?: string | null
  env?: Record<string, string>
  secret_env?: Record<string, string>
  auth_token?: string | null
}

export interface McpServerPatchPayload {
  name?: string
  transport?: McpTransport
  enabled?: boolean
  command?: string | null
  args?: string[]
  url?: string | null
  env?: Record<string, string>
  secret_env?: Record<string, string>
  auth_token?: string | null
}

export interface McpHealthResponse {
  server: McpServerRecord
  ok: boolean
  tools_count: number
  tool_names: string[]
  message: string
  duration_ms: number
}

export interface CliToolRecord {
  id: string
  name: string
  installed: boolean
  logged_in: boolean
  version?: string | null
  executable?: string | null
  status_label: string
  detail: string
}

export interface PluginsOverviewResponse {
  skills: SkillRecord[]
  meta_skills: SkillRecord[]
  mcp_servers: McpServerRecord[]
  cli_tools: CliToolRecord[]
  counts: {
    total: number
    skills: number
    meta_skills: number
    mcp_servers: number
    cli_tools: number
  }
}

// ── B4-2: Full-Text Message Search ──────────────────────────────────────

export interface MessageSearchHit {
  id: string
  source_type: 'session' | 'group'
  session_id?: string | null
  group_id?: string | null
  bot_id?: string | null
  bot_name: string
  project_id?: string | null
  project_name: string
  title: string
  role: string
  message_index: number
  snippet: string
  match_spans: number[][]
  updated_at: string
}

export interface MessageSearchGroup {
  project_id?: string | null
  project_name: string
  hits: MessageSearchHit[]
}

export interface MessageSearchResponse {
  query: string
  terms: string[]
  total: number
  groups: MessageSearchGroup[]
}

// ── DS-2: Studio Engineering Cabin, Team Bootstrap & Monitor ────────────

export type EngineeringRoleKey = 'pm' | 'frontend' | 'backend' | 'qa'

export interface EngineeringRoleRecommendation {
  engineering_role: EngineeringRoleKey | string
  label: string
  default_bot_id: string
  default_bot_name: string
  default_role_title: string
  default_color: string
  is_leader: boolean
  mapped_role: string
  soul_summary: string
  top_pick?: RecommendedModelItem | AvailableModelItem | null
  recommendation: ModelRecommendationResponse
}

export interface TeamRecommendationResponse {
  mode: 'batch'
  roles: string[]
  default_channel: QuotaChannel
  items: EngineeringRoleRecommendation[]
}

export interface ProjectTeamMemberInput {
  id?: string | null
  name: string
  role?: string
  engineering_role?: string | null
  theme_color?: string
  is_leader?: boolean
  cli_agent?: string | null
  model_id?: string | null
  provider?: string
  soul?: string | null
}

export interface ProjectBootstrapPmResponse {
  created: boolean
  pm_bot: BotRecord
  bots: BotRecord[]
}

export interface ProjectBootstrapTeamResponse {
  created_bots: BotRecord[]
  bots: BotRecord[]
  group?: GroupSummary | null
}

export type MonitorDiffFileStatus = 'added' | 'modified' | 'deleted'

export interface MonitorDiffFile {
  path: string
  status: MonitorDiffFileStatus
  insertions: number
  deletions: number
  diff: string
  truncated: boolean
}

export interface MonitorDiffResponse {
  project_id: string
  is_git_repo: boolean
  workspace_path?: string | null
  branch?: string | null
  summary: {
    added: number
    modified: number
    deleted: number
    insertions: number
    deletions: number
  }
  files: MonitorDiffFile[]
  note?: string | null
}

export interface MonitorRevertResponse {
  project_id: string
  reverted: boolean
  path: string
  action: 'restored' | 'removed_untracked'
}

export type MonitorTaskStatus =
  | 'planned'
  | 'in-progress'
  | 'waiting'
  | 'needs-you'
  | 'done'
  | 'canceled'

export interface MonitorTaskDispatch {
  id: string
  bot_id?: string | null
  bot_name?: string | null
  title: string
  status: MonitorTaskStatus
  depends_on: string[]
  blocked_count: number
  detail: string
  updated_at: string
}

export interface MonitorTaskRun {
  run_id: string
  source: 'goal' | 'run' | 'inbox'
  kind: string
  title: string
  status: MonitorTaskStatus
  bot_id?: string | null
  session_id?: string | null
  group_id?: string | null
  created_at: string
  updated_at: string
  dispatches: MonitorTaskDispatch[]
}

export interface MonitorTasksResponse {
  project_id: string
  summary: {
    total: number
    planned: number
    'in-progress': number
    waiting: number
    'needs-you': number
    done: number
    canceled: number
  }
  runs: MonitorTaskRun[]
}

export type MonitorAuditCategory = 'shell' | 'file' | 'mcp' | 'handoff' | 'other'

export interface MonitorAuditEvent {
  id: string
  timestamp: string
  project_id: string
  bot_id?: string | null
  session_id?: string | null
  group_id?: string | null
  tool_name: string
  category: MonitorAuditCategory
  args: Record<string, unknown> | unknown
  exit_code?: number | null
  status: 'ok' | 'error' | 'rejected' | 'blocked'
  duration_ms?: number | null
  summary: string
}

export interface MonitorAuditResponse {
  project_id: string
  counts: {
    all: number
    shell: number
    file: number
    mcp: number
    handoff: number
    other: number
  }
  events: MonitorAuditEvent[]
}

export * from './p1Api'


