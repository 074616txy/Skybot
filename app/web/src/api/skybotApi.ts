import type {
  ApprovalScope,
  AutomationCreatePayload,
  AutomationListResponse,
  AutomationParseNLResponse,
  AutomationPatchPayload,
  AutomationRecord,
  AutomationRunNowResponse,
  BotCreatePayload,
  BotProposalPayload,
  BotProposalResolveRequest,
  BotProposalResolveResponse,
  BotRecord,
  BotTextFile,
  BotUpdatePayload,
  ChannelQuotaSummary,
  ChatStreamRequest,
  CliToolRecord,
  CustomEmojiItem,
  GoalCreatePayload,
  GoalListResponse,
  GoalPatchPayload,
  GoalRecord,
  GroupChatRequest,
  GroupCreatePayload,
  GroupDetail,
  GroupSummary,
  InboxCreatePayload,
  InboxItemRecord,
  InboxListResponse,
  InboxResolvePayload,
  InboxStatus,
  LocalAgentsResponse,
  McpHealthResponse,
  McpServerCreatePayload,
  McpServerPatchPayload,
  McpServerRecord,
  MessageSearchResponse,
  ModelFeedbackPayload,
  ModelFeedbackResponse,
  ModelRecommendationResponse,
  ModelsResponse,
  MonitorAuditResponse,
  MonitorDiffResponse,
  MonitorRevertResponse,
  MonitorTasksResponse,
  PluginsOverviewResponse,
  ProjectBootstrapPmResponse,
  ProjectBootstrapTeamResponse,
  ProjectCreatePayload,
  ProjectRecord,
  ProjectTeamMemberInput,
  ProjectUpdatePayload,
  ProjectWorktreesResponse,
  QueueActionType,
  QueueItem,
  QueueMode,
  QueueResumeAction,
  QuotaChannel,
  QuotaResetOverridesResponse,
  SSEApprovalRequiredEvent,
  SSEApprovalResolvedEvent,
  SSEBotProposalEvent,
  SSEDoneEvent,
  SSEErrorEvent,
  SSEDeltaEvent,
  SSEGroupBotDoneEvent,
  SSEGroupDeltaEvent,
  SSEGroupDoneEvent,
  SSEGroupStatusEvent,
  SSEGroupTraceEvent,
  SSEHandoffEvent,
  SSEInboxCreatedEvent,
  SSESteerAppliedEvent,
  SSEStatusEvent,
  SSETaskDispatchedEvent,
  SSETraceEvent,
  SessionCompactResponse,
  SessionForkResponse,
  SessionMessagesResponse,
  SessionQueueState,
  SessionRollbackResponse,
  SessionRollbackScope,
  SessionSummary,
  SkillCreatePayload,
  SkillPatchPayload,
  SkillRecord,
  TeamRecommendationResponse,
  UploadedAttachmentItem,
  UsageCallsResponse,
  UsageFilterParams,
  UsageStatsResponse,
  VaultCreatePayload,
  VaultListResponse,
  VaultSecretMeta,
  VaultTestResponse,
  VaultUpdatePayload,
} from '../types/api'
import {
  P1ApiError,
  parseP1ErrorResponse,
  sanitizeP1ChatStreamRequest,
} from './p1Api'

export const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true'

export class ApiError extends Error {
  status: number
  detail: unknown
  constructor(status: number, message: string, detail?: unknown) {
    super(message)
    this.status = status
    this.detail = detail
  }
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `请求失败（${res.status}）`
    let detail: unknown = undefined
    try {
      const j = await res.json() as { detail?: unknown }
      detail = j?.detail
      if (typeof j?.detail === 'string' && j.detail) {
        message = j.detail
      } else if (j?.detail && typeof j.detail === 'object' && 'message' in j.detail) {
        message = String((j.detail as { message: unknown }).message)
      }
    } catch {}
    throw new ApiError(res.status, message, detail)
  }
  return await res.json() as T
}

export async function fetchModels(botId?: string): Promise<ModelsResponse> {
  if (USE_MOCK) {
    return {
      default: 'gpt5',
      models: [
        { id: 'gpt5', label: 'GPT-5', provider: 'openai' },
        { id: 'claude-sonnet', label: 'Claude Sonnet', provider: 'anthropic' },
        { id: 'deepseek-v3', label: 'DeepSeek-V3', provider: 'deepseek' },
      ],
    }
  }
  const res = botId
    ? await fetch(`/models?bot_id=${encodeURIComponent(botId)}`)
    : await fetch('/models')
  const data = await parseJsonOrThrow<ModelsResponse>(res)
  if (typeof data?.default !== 'string' || !Array.isArray(data.models)
      || !data.models.every(model => typeof model?.id === 'string' && typeof model.label === 'string')) {
    throw new Error('GET /models returned an invalid model list')
  }
  return data
}

// ── P1: Bot Directory APIs ───────────────────────────────────────────────

export interface BotScopeQuery {
  scope?: 'personal' | 'project' | 'all'
  projectId?: string | null
}

function buildBotScopeQs(opts?: BotScopeQuery): string {
  const qs = new URLSearchParams()
  if (opts?.scope) qs.set('scope', opts.scope)
  if (opts?.projectId) qs.set('project_id', opts.projectId)
  const raw = qs.toString()
  return raw ? `?${raw}` : ''
}

export async function fetchBots(opts?: BotScopeQuery): Promise<BotRecord[]> {
  if (opts?.scope === 'project' && opts.projectId) {
    const res = await fetch(`/projects/${encodeURIComponent(opts.projectId)}/bots`)
    const data = await parseJsonOrThrow<{ bots: BotRecord[] }>(res)
    return data.bots ?? []
  }
  const res = await fetch(`/bots${buildBotScopeQs(opts)}`)
  const data = await parseJsonOrThrow<{ bots: BotRecord[] }>(res)
  return data.bots ?? []
}

export async function createBotApi(payload: BotCreatePayload): Promise<BotRecord> {
  if (payload.scope === 'project' && payload.project_id) {
    const res = await fetch(`/projects/${encodeURIComponent(payload.project_id)}/bots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    return parseJsonOrThrow<BotRecord>(res)
  }
  const res = await fetch('/bots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<BotRecord>(res)
}

export async function updateBotApi(
  botId: string,
  patch: BotUpdatePayload,
  opts?: BotScopeQuery,
): Promise<BotRecord> {
  const url = opts?.scope === 'project' && opts.projectId
    ? `/projects/${encodeURIComponent(opts.projectId)}/bots/${encodeURIComponent(botId)}`
    : `/bots/${encodeURIComponent(botId)}${buildBotScopeQs(opts)}`
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  return parseJsonOrThrow<BotRecord>(res)
}

export async function deleteBotApi(botId: string, opts?: BotScopeQuery): Promise<{ deleted: boolean; bot_id: string }> {
  const url = opts?.scope === 'project' && opts.projectId
    ? `/projects/${encodeURIComponent(opts.projectId)}/bots/${encodeURIComponent(botId)}`
    : `/bots/${encodeURIComponent(botId)}${buildBotScopeQs(opts)}`
  const res = await fetch(url, { method: 'DELETE' })
  return parseJsonOrThrow<{ deleted: boolean; bot_id: string }>(res)
}

export async function fetchBotSoul(botId: string, opts?: BotScopeQuery): Promise<BotTextFile> {
  const url = opts?.scope === 'project' && opts.projectId
    ? `/projects/${encodeURIComponent(opts.projectId)}/bots/${encodeURIComponent(botId)}/soul`
    : `/bots/${encodeURIComponent(botId)}/soul${buildBotScopeQs(opts)}`
  const res = await fetch(url)
  return parseJsonOrThrow<BotTextFile>(res)
}

export async function saveBotSoul(
  botId: string,
  content: string,
  expectedVersion?: string,
  opts?: BotScopeQuery,
): Promise<BotTextFile> {
  const url = opts?.scope === 'project' && opts.projectId
    ? `/projects/${encodeURIComponent(opts.projectId)}/bots/${encodeURIComponent(botId)}/soul`
    : `/bots/${encodeURIComponent(botId)}/soul${buildBotScopeQs(opts)}`
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, expected_version: expectedVersion ?? null }),
  })
  return parseJsonOrThrow<BotTextFile>(res)
}

export async function fetchBotMemory(botId: string, opts?: BotScopeQuery): Promise<BotTextFile> {
  const url = opts?.scope === 'project' && opts.projectId
    ? `/projects/${encodeURIComponent(opts.projectId)}/bots/${encodeURIComponent(botId)}/memory`
    : `/bots/${encodeURIComponent(botId)}/memory${buildBotScopeQs(opts)}`
  const res = await fetch(url)
  return parseJsonOrThrow<BotTextFile>(res)
}

export async function saveBotMemory(
  botId: string,
  content: string,
  expectedVersion?: string,
  opts?: BotScopeQuery,
): Promise<BotTextFile> {
  const url = opts?.scope === 'project' && opts.projectId
    ? `/projects/${encodeURIComponent(opts.projectId)}/bots/${encodeURIComponent(botId)}/memory`
    : `/bots/${encodeURIComponent(botId)}/memory${buildBotScopeQs(opts)}`
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, expected_version: expectedVersion ?? null }),
  })
  return parseJsonOrThrow<BotTextFile>(res)
}

// ── P1: Session History APIs ─────────────────────────────────────────────

export async function fetchSessions(botId?: string): Promise<SessionSummary[]> {
  const url = botId ? `/sessions?bot_id=${encodeURIComponent(botId)}` : '/sessions'
  const res = await fetch(url)
  const data = await parseJsonOrThrow<{ sessions: SessionSummary[] }>(res)
  return data.sessions ?? []
}

export async function fetchSessionMessages(sessionId: string): Promise<SessionMessagesResponse> {
  const res = await fetch(`/sessions/${encodeURIComponent(sessionId)}/messages`)
  return parseJsonOrThrow<SessionMessagesResponse>(res)
}

export async function deleteSessionApi(
  sessionId: string,
  deleteWorktree = false,
): Promise<{ deleted: boolean; session_id: string; worktree_deleted?: boolean }> {
  const qs = deleteWorktree ? '?delete_worktree=true' : ''
  const res = await fetch(`/sessions/${encodeURIComponent(sessionId)}${qs}`, { method: 'DELETE' })
  return parseJsonOrThrow<{ deleted: boolean; session_id: string; worktree_deleted?: boolean }>(res)
}

// ── B2-2：对话分叉、回退与项目 Git Worktree APIs ─────────────────────────────

export async function forkSessionApi(
  sessionId: string,
  payload: {
    message_index: number
    message_id?: string | null
    initial_prompt?: string | null
    title?: string | null
  },
): Promise<SessionForkResponse> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/fork`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<SessionForkResponse>(res)
}

export async function rollbackSessionApi(
  sessionId: string,
  payload: { message_index: number; scope: SessionRollbackScope },
): Promise<SessionRollbackResponse> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/rollback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<SessionRollbackResponse>(res)
}

export async function compactSessionApi(
  sessionId: string,
  payload?: { keep_recent?: number; reason?: 'manual' | 'auto'; model_id?: string | null },
): Promise<SessionCompactResponse> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/compact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  })
  return parseJsonOrThrow<SessionCompactResponse>(res)
}

// ── B2-4：自定义收藏表情 & 录屏/聊天附件 APIs ────────────────────────────────

export async function fetchCustomEmojis(): Promise<CustomEmojiItem[]> {
  const res = await fetch('/api/emojis/custom')
  const data = await parseJsonOrThrow<{ emojis: CustomEmojiItem[] }>(res)
  return data.emojis ?? []
}

export async function uploadCustomEmojiApi(file: File, label?: string): Promise<CustomEmojiItem> {
  const form = new FormData()
  form.append('file', file)
  if (label?.trim()) form.append('label', label.trim())
  const res = await fetch('/api/emojis/custom', {
    method: 'POST',
    body: form,
  })
  return parseJsonOrThrow<CustomEmojiItem>(res)
}

export async function deleteCustomEmojiApi(emojiId: string): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(`/api/emojis/custom/${encodeURIComponent(emojiId)}`, {
    method: 'DELETE',
  })
  return parseJsonOrThrow<{ deleted: boolean; id: string }>(res)
}

export async function uploadAttachmentApi(file: File | Blob, filename?: string): Promise<UploadedAttachmentItem> {
  const form = new FormData()
  if (file instanceof File) {
    form.append('file', file)
  } else {
    form.append('file', file, filename || `recording-${Date.now()}.webm`)
  }
  const res = await fetch('/api/attachments/upload', {
    method: 'POST',
    body: form,
  })
  return parseJsonOrThrow<UploadedAttachmentItem>(res)
}

// ── B3-1：本机用量与成本账本分析 APIs ─────────────────────────────────────────

function buildUsageSearchParams(params?: UsageFilterParams & { limit?: number; offset?: number }): string {
  const qs = new URLSearchParams()
  if (params?.days) qs.set('days', String(params.days))
  if (params?.start_date) qs.set('start_date', params.start_date)
  if (params?.end_date) qs.set('end_date', params.end_date)
  if (params?.channel) qs.set('channel', params.channel)
  if (params?.workspace_mode) qs.set('workspace_mode', params.workspace_mode)
  if (params?.group_by) qs.set('group_by', params.group_by)
  if (params?.bot_id) qs.set('bot_id', params.bot_id)
  if (params?.model_id) qs.set('model_id', params.model_id)
  if (params?.account) qs.set('account', params.account)
  if (params?.project_id) qs.set('project_id', params.project_id)
  if (params?.session_id) qs.set('session_id', params.session_id)
  if (typeof params?.limit === 'number') qs.set('limit', String(params.limit))
  if (typeof params?.offset === 'number') qs.set('offset', String(params.offset))
  return qs.toString()
}

export async function fetchUsageStats(params?: UsageFilterParams): Promise<UsageStatsResponse> {
  const q = buildUsageSearchParams(params)
  const res = await fetch(q ? `/api/usage/stats?${q}` : '/api/usage/stats')
  return parseJsonOrThrow<UsageStatsResponse>(res)
}

export async function fetchUsageCalls(
  params?: UsageFilterParams & { limit?: number; offset?: number },
): Promise<UsageCallsResponse> {
  const q = buildUsageSearchParams(params)
  const res = await fetch(q ? `/api/usage/calls?${q}` : '/api/usage/calls')
  return parseJsonOrThrow<UsageCallsResponse>(res)
}

export function buildUsageExportCsvUrl(params?: UsageFilterParams): string {
  const q = buildUsageSearchParams(params)
  return q ? `/api/usage/export.csv?${q}` : '/api/usage/export.csv'
}

export async function fetchProjectWorktrees(projectId: string): Promise<ProjectWorktreesResponse> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/worktrees`)
  return parseJsonOrThrow<ProjectWorktreesResponse>(res)
}

export async function createProjectWorktreeApi(
  projectId: string,
  payload?: { branch_name?: string | null; base_ref?: string | null; session_id?: string | null },
): Promise<{ path: string; branch?: string | null; head?: string | null; is_main: boolean; dirty: boolean }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/worktrees`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  })
  return parseJsonOrThrow(res)
}

export async function deleteProjectWorktreeApi(
  projectId: string,
  path: string,
  force = false,
): Promise<{ deleted: boolean; path: string }> {
  const qs = new URLSearchParams({ path })
  if (force) qs.set('force', 'true')
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/worktrees?${qs.toString()}`, {
    method: 'DELETE',
  })
  return parseJsonOrThrow<{ deleted: boolean; path: string }>(res)
}

// ── Project Space APIs（由项目管理 Bot） ─────────────────────────────────

export async function fetchProjects(): Promise<ProjectRecord[]> {
  const res = await fetch('/projects')
  const data = await parseJsonOrThrow<{ projects: ProjectRecord[] }>(res)
  return data.projects ?? []
}

export async function createProjectApi(payload: ProjectCreatePayload): Promise<ProjectRecord> {
  const res = await fetch('/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<ProjectRecord>(res)
}

export async function updateProjectApi(projectId: string, patch: ProjectUpdatePayload): Promise<ProjectRecord> {
  const res = await fetch(`/projects/${encodeURIComponent(projectId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  return parseJsonOrThrow<ProjectRecord>(res)
}

export async function fetchProjectDefaults(): Promise<{ default_parent_dir: string; platform_label: string }> {
  const res = await fetch('/projects/defaults')
  return parseJsonOrThrow<{ default_parent_dir: string; platform_label: string }>(res)
}

export async function pickLocalFolderApi(
  initialDir?: string,
  title = '选择文件夹',
): Promise<{ path: string | null; name: string | null }> {
  const res = await fetch('/projects/pick-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initial_dir: initialDir ?? null, title }),
  })
  return parseJsonOrThrow<{ path: string | null; name: string | null }>(res)
}

export async function createNewLocalProjectApi(payload: {
  name: string
  parent_dir?: string | null
  init_git?: boolean
}): Promise<ProjectRecord> {
  const res = await fetch('/projects/create-new', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<ProjectRecord>(res)
}

export async function cloneRemoteProjectApi(payload: {
  url: string
  parent_dir?: string | null
  name?: string | null
}): Promise<ProjectRecord> {
  const res = await fetch('/projects/clone', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<ProjectRecord>(res)
}

export interface ProjectFileNode {
  name: string
  path: string
  is_dir: boolean
  size?: number
  children?: ProjectFileNode[]
}

export async function fetchProjectFiles(
  projectId: string,
  depth = 4,
): Promise<{ project_id: string; workspace_path: string | null; nodes: ProjectFileNode[] }> {
  const res = await fetch(`/projects/${encodeURIComponent(projectId)}/files?depth=${depth}`)
  return parseJsonOrThrow<{ project_id: string; workspace_path: string | null; nodes: ProjectFileNode[] }>(res)
}

export async function readProjectFileApi(
  projectId: string,
  relPath: string,
): Promise<{ project_id: string; path: string; content: string; truncated: boolean }> {
  const res = await fetch(
    `/projects/${encodeURIComponent(projectId)}/file?path=${encodeURIComponent(relPath)}`,
  )
  return parseJsonOrThrow<{ project_id: string; path: string; content: string; truncated: boolean }>(res)
}

export async function deleteProjectApi(projectId: string): Promise<{ deleted: boolean; project_id: string }> {
  const res = await fetch(`/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' })
  return parseJsonOrThrow<{ deleted: boolean; project_id: string }>(res)
}

// ── P2: Group Chat & Multi-Bot Orchestration APIs ────────────────────────

export async function fetchGroups(): Promise<GroupSummary[]> {
  const res = await fetch('/groups')
  const data = await parseJsonOrThrow<{ groups: GroupSummary[] }>(res)
  return data.groups ?? []
}

export async function createGroupApi(payload: GroupCreatePayload): Promise<GroupDetail> {
  const res = await fetch('/groups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<GroupDetail>(res)
}

export async function fetchGroupDetail(groupId: string): Promise<GroupDetail> {
  const res = await fetch(`/groups/${encodeURIComponent(groupId)}`)
  return parseJsonOrThrow<GroupDetail>(res)
}

export async function updateGroupApi(
  groupId: string,
  patch: { name?: string; member_ids?: string[]; leader_id?: string | null },
): Promise<GroupDetail> {
  const res = await fetch(`/groups/${encodeURIComponent(groupId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  return parseJsonOrThrow<GroupDetail>(res)
}

export async function clearGroupMessagesApi(groupId: string): Promise<GroupDetail> {
  const res = await fetch(`/groups/${encodeURIComponent(groupId)}/messages`, { method: 'DELETE' })
  return parseJsonOrThrow<GroupDetail>(res)
}

export async function deleteGroupApi(groupId: string): Promise<{ deleted: boolean; group_id: string }> {
  const res = await fetch(`/groups/${encodeURIComponent(groupId)}`, { method: 'DELETE' })
  return parseJsonOrThrow<{ deleted: boolean; group_id: string }>(res)
}

export interface GroupStreamHandlers {
  onStatus?: (e: SSEGroupStatusEvent) => void
  onDelta:   (e: SSEGroupDeltaEvent)  => void
  onTrace?:  (e: SSEGroupTraceEvent)  => void
  onApprovalRequired?: (e: SSEApprovalRequiredEvent) => void
  onApprovalResolved?: (e: SSEApprovalResolvedEvent) => void
  onInboxCreated?: (e: SSEInboxCreatedEvent) => void
  onBotDone: (e: SSEGroupBotDoneEvent) => void
  onHandoff: (e: SSEHandoffEvent) => void
  onDone:    (e: SSEGroupDoneEvent)   => void
  onError:   (e: SSEErrorEvent)  => void
}

export async function streamGroupChat(
  groupId: string,
  req: GroupChatRequest,
  handlers: GroupStreamHandlers,
  signal: AbortSignal,
): Promise<void> {
  let res: Response
  try {
    res = await fetch(`/groups/${encodeURIComponent(groupId)}/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
      signal,
    })
  } catch (err) {
    if (signal.aborted || (err as Error).name === 'AbortError') return
    handlers.onError({ type: 'error', message: '网络连接失败，请检查网络后重试。', retryable: true })
    return
  }

  if (!res.ok) {
    let detail = `请求失败（${res.status}）`
    try {
      const j = await res.json() as { detail?: unknown }
      if (typeof j?.detail === 'string' && j.detail) detail = j.detail
    } catch {}
    if (signal.aborted) return
    handlers.onError({ type: 'error', message: detail, retryable: res.status >= 500 })
    return
  }

  const reader = res.body?.getReader()
  if (!reader) {
    handlers.onError({ type: 'error', message: '流响应不可读', retryable: true })
    return
  }

  const decoder = new TextDecoder()
  let buf = ''
  let terminal = false

  function processChunk(chunk: string) {
    const frames = (buf + chunk).split(/\r?\n\r?\n/)
    buf = frames.pop() ?? ''
    for (const frame of frames) {
      if (signal.aborted || terminal) break
      let eventType = ''
      const dataLines: string[] = []
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith('event:')) eventType = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
      }
      if (!dataLines.length) continue
      let payload: Record<string, unknown>
      try { payload = JSON.parse(dataLines.join('\n')) } catch { continue }
      if (!payload || typeof payload !== 'object') continue
      const type = (payload.type as string) || eventType
      if (type === 'status') handlers.onStatus?.(payload as unknown as SSEGroupStatusEvent)
      else if (type === 'delta') handlers.onDelta(payload as unknown as SSEGroupDeltaEvent)
      else if (type === 'trace') handlers.onTrace?.(payload as unknown as SSEGroupTraceEvent)
      else if (type === 'approval_required') handlers.onApprovalRequired?.(payload as unknown as SSEApprovalRequiredEvent)
      else if (type === 'approval_resolved') handlers.onApprovalResolved?.(payload as unknown as SSEApprovalResolvedEvent)
      else if (type === 'inbox_created') handlers.onInboxCreated?.(payload as unknown as SSEInboxCreatedEvent)
      else if (type === 'bot_done') handlers.onBotDone(payload as unknown as SSEGroupBotDoneEvent)
      else if (type === 'handoff') handlers.onHandoff(payload as unknown as SSEHandoffEvent)
      else if (type === 'error') handlers.onError(payload as unknown as SSEErrorEvent)
      else if (type === 'done') {
        terminal = true
        handlers.onDone(payload as unknown as SSEGroupDoneEvent)
      }
    }
  }

  try {
    while (!terminal && !signal.aborted) {
      const { done, value } = await reader.read()
      if (done) {
        processChunk(decoder.decode() + '\n\n')
        if (!terminal && !signal.aborted) {
          handlers.onError({ type: 'error', message: '群聊流式连接意外中断。', retryable: true })
        }
        break
      }
      processChunk(decoder.decode(value, { stream: true }))
    }
  } catch (err) {
    if (!terminal && !signal.aborted && (err as Error).name !== 'AbortError') {
      handlers.onError({ type: 'error', message: '群聊流式连接意外中断。', retryable: true })
    }
  } finally {
    if (terminal) void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

// ── 本地已安装 CLI Agent 探测与配置（对齐 Orca） ─────────────────────────

export async function fetchLocalAgents(): Promise<LocalAgentsResponse> {
  const res = await fetch('/local-agents')
  return parseJsonOrThrow<LocalAgentsResponse>(res)
}

export async function updateLocalAgentsApi(patch: {
  default_agent?: string
  default_permission?: string
  enabled?: Record<string, boolean>
}): Promise<LocalAgentsResponse> {
  const res = await fetch('/local-agents', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  return parseJsonOrThrow<LocalAgentsResponse>(res)
}

// ── P0-1 v1.1：双通道额度总览与仓库外安全 Vault APIs ────────────────────────

export async function fetchQuotaSummary(): Promise<ChannelQuotaSummary> {
  const res = await fetch('/api/quota/summary')
  return parseJsonOrThrow<ChannelQuotaSummary>(res)
}

export async function updateQuotaDefault(payload: {
  default_channel?: QuotaChannel
  default_agent?: string
  default_permission?: string
}): Promise<ChannelQuotaSummary> {
  const res = await fetch('/api/quota/default', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<ChannelQuotaSummary>(res)
}

export async function resetQuotaOverrides(botIds?: string[]): Promise<QuotaResetOverridesResponse> {
  const res = await fetch('/api/quota/reset-overrides', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(botIds?.length ? { bot_ids: botIds } : {}),
  })
  return parseJsonOrThrow<QuotaResetOverridesResponse>(res)
}

export async function fetchVaultKeys(): Promise<VaultListResponse> {
  const res = await fetch('/api/vault/keys')
  return parseJsonOrThrow<VaultListResponse>(res)
}

export async function createVaultKey(payload: VaultCreatePayload): Promise<VaultSecretMeta> {
  const res = await fetch('/api/vault/keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<VaultSecretMeta>(res)
}

export async function updateVaultKey(keyId: string, payload: VaultUpdatePayload): Promise<VaultSecretMeta> {
  const res = await fetch(`/api/vault/keys/${encodeURIComponent(keyId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<VaultSecretMeta>(res)
}

export async function deleteVaultKey(keyId: string): Promise<{ deleted: boolean; key_id: string }> {
  const res = await fetch(`/api/vault/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' })
  return parseJsonOrThrow<{ deleted: boolean; key_id: string }>(res)
}

export async function testVaultKey(keyId: string): Promise<VaultTestResponse> {
  const res = await fetch(`/api/vault/keys/${encodeURIComponent(keyId)}/test`, { method: 'POST' })
  return parseJsonOrThrow<VaultTestResponse>(res)
}

// ── P0-2：三层模型推荐引擎与反馈 APIs ──────────────────────────────────────

export async function fetchModelRecommendations(params?: {
  role?: string
  bot_id?: string
  channel?: 'all' | 'local_cli' | 'api'
  require_tools?: boolean
  require_code?: boolean
  min_context?: number
  limit?: number
}): Promise<ModelRecommendationResponse> {
  const qs = new URLSearchParams()
  if (params?.role) qs.set('role', params.role)
  if (params?.bot_id) qs.set('bot_id', params.bot_id)
  if (params?.channel) qs.set('channel', params.channel)
  if (params?.require_tools) qs.set('require_tools', 'true')
  if (params?.require_code) qs.set('require_code', 'true')
  if (params?.min_context && params.min_context > 0) qs.set('min_context', String(params.min_context))
  if (params?.limit) qs.set('limit', String(params.limit))
  const q = qs.toString()
  const res = await fetch(q ? `/api/models/recommend?${q}` : '/api/models/recommend')
  return parseJsonOrThrow<ModelRecommendationResponse>(res)
}

export async function postModelFeedback(payload: ModelFeedbackPayload): Promise<ModelFeedbackResponse> {
  const res = await fetch('/api/models/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<ModelFeedbackResponse>(res)
}

// ── 树苗阶段 #1：高危操作审批接口 ───────────────────────────────────────

export async function resolveApprovalApi(
  approvalId: string,
  decision: 'approved' | 'rejected',
  reason = '',
  scope: ApprovalScope = 'once',
): Promise<{ approval_id: string; status: string; scope?: ApprovalScope }> {
  const res = await fetch(`/approvals/${encodeURIComponent(approvalId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decision, reason, scope }),
  })
  return parseJsonOrThrow<{ approval_id: string; status: string; scope?: ApprovalScope }>(res)
}

// ── 收件箱与灵动岛前哨联动 APIs ──────────────────────────────────────────────

export async function fetchInbox(params?: {
  status?: string
  kind?: string
  project_id?: string
}): Promise<InboxListResponse> {
  const qs = new URLSearchParams()
  if (params?.status) qs.set('status', params.status)
  if (params?.kind) qs.set('kind', params.kind)
  if (params?.project_id) qs.set('project_id', params.project_id)
  const q = qs.toString()
  const res = await fetch(q ? `/inbox?${q}` : '/inbox')
  return parseJsonOrThrow<InboxListResponse>(res)
}

export async function createInboxItemApi(payload: InboxCreatePayload): Promise<InboxItemRecord> {
  const res = await fetch('/inbox', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<InboxItemRecord>(res)
}

export async function resolveInboxItemApi(
  itemId: string,
  payload: InboxResolvePayload,
): Promise<InboxItemRecord> {
  const res = await fetch(`/inbox/${encodeURIComponent(itemId)}/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<InboxItemRecord>(res)
}

export async function updateInboxItemStatusApi(
  itemId: string,
  status: InboxStatus,
): Promise<InboxItemRecord> {
  const res = await fetch(`/inbox/${encodeURIComponent(itemId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  })
  return parseJsonOrThrow<InboxItemRecord>(res)
}

export async function markAllInboxReadApi(): Promise<{ updated: number }> {
  const res = await fetch('/inbox/mark-all-read', { method: 'POST' })
  return parseJsonOrThrow<{ updated: number }>(res)
}

export async function deleteInboxItemApi(itemId: string): Promise<{ deleted: boolean; item_id: string }> {
  const res = await fetch(`/inbox/${encodeURIComponent(itemId)}`, { method: 'DELETE' })
  return parseJsonOrThrow<{ deleted: boolean; item_id: string }>(res)
}

export async function replyInboxItemApi(
  itemId: string,
  payload: { message: string; resume_bot?: boolean },
): Promise<InboxItemRecord> {
  const res = await fetch(`/inbox/${encodeURIComponent(itemId)}/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<InboxItemRecord>(res)
}

export async function unarchiveInboxItemApi(itemId: string): Promise<InboxItemRecord> {
  const res = await fetch(`/inbox/${encodeURIComponent(itemId)}/unarchive`, {
    method: 'POST',
  })
  return parseJsonOrThrow<InboxItemRecord>(res)
}

// ── P1-2：建助手提案卡与派活 APIs ─────────────────────────────────────────

export async function fetchBotProposals(sessionId?: string): Promise<BotProposalPayload[]> {
  const url = sessionId
    ? `/api/bots/proposals?session_id=${encodeURIComponent(sessionId)}`
    : '/api/bots/proposals'
  const res = await fetch(url)
  const data = await parseJsonOrThrow<{ proposals: BotProposalPayload[] }>(res)
  return data.proposals ?? []
}

export async function resolveBotProposalApi(
  proposalId: string,
  payload: BotProposalResolveRequest,
): Promise<BotProposalResolveResponse> {
  const res = await fetch(`/api/bots/proposals/${encodeURIComponent(proposalId)}/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<BotProposalResolveResponse>(res)
}

export async function dispatchTaskApi(payload: {
  target_bot_id: string
  title: string
  task: string
  project_id?: string | null
  parent_session_id?: string | null
  source_bot_id?: string | null
}): Promise<{ item: InboxItemRecord; session_id: string; bot_id: string; bot_name: string }> {
  const res = await fetch('/api/tasks/dispatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<{ item: InboxItemRecord; session_id: string; bot_id: string; bot_name: string }>(res)
}

// ── B2-1：会话指令队列 APIs ─────────────────────────────────────────────────

export async function fetchSessionQueue(sessionId: string): Promise<SessionQueueState> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/queue`)
  return parseJsonOrThrow<SessionQueueState>(res)
}

export async function enqueueSessionItem(
  sessionId: string,
  payload: {
    content: string
    model?: string | null
    channel?: QuotaChannel | null
    cli_agent?: string | null
    reasoning_effort?: string | null
    mode?: QueueMode
  },
): Promise<{ item: QueueItem; queue: SessionQueueState }> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<{ item: QueueItem; queue: SessionQueueState }>(res)
}

export async function actionSessionQueueItem(
  sessionId: string,
  itemId: string,
  payload: {
    action: QueueActionType
    target_index?: number
    direction?: 'up' | 'down'
  },
): Promise<{ action: QueueActionType; item: QueueItem | null; queue: SessionQueueState }> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(itemId)}/action`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  )
  return parseJsonOrThrow<{ action: QueueActionType; item: QueueItem | null; queue: SessionQueueState }>(res)
}

export async function pauseSessionQueue(
  sessionId: string,
  reason?: string,
): Promise<SessionQueueState> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/queue/pause`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reason ? { reason } : {}),
  })
  return parseJsonOrThrow<SessionQueueState>(res)
}

export async function resumeSessionQueue(
  sessionId: string,
  action: QueueResumeAction,
): Promise<{ action: QueueResumeAction; discarded_items: QueueItem[]; queue: SessionQueueState }> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/queue/resume`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  })
  return parseJsonOrThrow<{ action: QueueResumeAction; discarded_items: QueueItem[]; queue: SessionQueueState }>(res)
}

export async function dequeueSessionItem(
  sessionId: string,
): Promise<{ item: QueueItem | null; queue: SessionQueueState }> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/queue/dequeue`, {
    method: 'POST',
  })
  return parseJsonOrThrow<{ item: QueueItem | null; queue: SessionQueueState }>(res)
}

// ── SSE Streaming Chat ───────────────────────────────────────────────────

export interface StreamHandlers {
  onStatus?: (e: SSEStatusEvent) => void
  onDelta:   (e: SSEDeltaEvent)  => void
  onTrace?:  (e: SSETraceEvent)  => void
  onApprovalRequired?: (e: SSEApprovalRequiredEvent) => void
  onApprovalResolved?: (e: SSEApprovalResolvedEvent) => void
  onInboxCreated?: (e: SSEInboxCreatedEvent) => void
  onBotProposal?: (e: SSEBotProposalEvent) => void
  onTaskDispatched?: (e: SSETaskDispatchedEvent) => void
  onSteerApplied?: (e: SSESteerAppliedEvent) => void
  /** Pre-stream HTTP non-2xx JSON error (e.g. P1 top-level `{ code, message }`). Falls back to `onError` when omitted. */
  onHttpError?: (err: P1ApiError) => void
  onDone:    (e: SSEDoneEvent)   => void
  onError:   (e: SSEErrorEvent)  => void
}

async function streamMockChat(req: ChatStreamRequest, handlers: StreamHandlers, signal: AbortSignal) {
  const meta = { run_id: 'mock', bot_id: req.bot_id }
  const chunks = ['这是 Mock 对话。', `\n\n已收到：${req.question}`]
  for (const text of chunks) {
    await new Promise<void>(resolve => {
      function resume() {
        clearTimeout(timer)
        signal.removeEventListener('abort', resume)
        resolve()
      }
      const timer = setTimeout(resume, 350)
      signal.addEventListener('abort', resume, { once: true })
      if (signal.aborted) resume()
    })
    if (signal.aborted) return
    handlers.onDelta({ ...meta, type: 'delta', text })
  }
  handlers.onDone({ ...meta, type: 'done', answer: chunks.join(''), trace: [] })
}

/** Parse and stream POST /chat/stream. Silently absorbs AbortError. */
export async function streamChat(
  req: ChatStreamRequest,
  handlers: StreamHandlers,
  signal: AbortSignal,
): Promise<void> {
  if (USE_MOCK) return streamMockChat(req, handlers, signal)

  const isExplicitP1 = req.workspace_mode === 'flow' || req.workspace_mode === 'studio'
  const requestBody = isExplicitP1 ? sanitizeP1ChatStreamRequest(req) : req

  let res: Response
  try {
    res = await fetch('/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal,
    })
  } catch (err) {
    if (signal.aborted || (err as Error).name === 'AbortError') return
    handlers.onError({
      type: 'error',
      source: 'network',
      message: '网络连接失败，请检查网络后重试。',
      retryable: true,
    })
    return
  }

  // Branch 1: Pre-stream HTTP non-2xx error — never enter SSE parser
  if (!res.ok) {
    if (isExplicitP1) {
      const p1Err = await parseP1ErrorResponse(res)
      if (signal.aborted) return
      if (handlers.onHttpError) {
        handlers.onHttpError(p1Err)
      } else {
        handlers.onError({
          type: 'error',
          source: 'http',
          httpStatus: p1Err.status,
          code: p1Err.code,
          message: p1Err.userHint,
          retryable: p1Err.retryable,
        })
      }
      return
    }

    let detail = `请求失败（${res.status}）`
    let code: string | undefined = undefined
    try {
      const j = await res.json() as { detail?: unknown; code?: unknown; message?: unknown }
      if (typeof j?.detail === 'string' && j.detail) {
        detail = j.detail
      } else if (typeof j?.message === 'string' && j.message) {
        detail = j.message
      }
      if (typeof j?.code === 'string' && j.code) {
        code = j.code
      }
    } catch {}
    if (signal.aborted) return
    handlers.onError({
      type: 'error',
      source: 'http',
      httpStatus: res.status,
      code,
      message: detail,
      retryable: res.status >= 500,
    })
    return
  }

  // Ensure response is actually an SSE stream before starting UTF-8 frame parsing
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
  if (isExplicitP1 && !contentType.includes('text/event-stream')) {
    const unexpectedErr = await parseP1ErrorResponse(res)
    if (signal.aborted) return
    if (handlers.onHttpError) {
      handlers.onHttpError(unexpectedErr)
    } else {
      handlers.onError({
        type: 'error',
        source: 'http',
        httpStatus: res.status,
        code: unexpectedErr.code,
        message: unexpectedErr.userHint || '服务端未返回预期的 SSE 事件流。',
        retryable: false,
      })
    }
    return
  }

  const reader = res.body?.getReader()
  if (!reader) {
    handlers.onError({
      type: 'error',
      source: 'stream_interrupted',
      message: '流响应不可读',
      retryable: true,
    })
    return
  }

  const decoder = new TextDecoder('utf-8')
  let buf = ''
  let terminal = false

  function processChunk(chunk: string) {
    const frames = (buf + chunk).split(/\r?\n\r?\n/)
    buf = frames.pop() ?? ''
    for (const frame of frames) {
      if (signal.aborted || terminal) break
      let eventType = ''
      const dataLines: string[] = []
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith('event:')) eventType = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
      }
      if (!dataLines.length) continue
      let payload: Record<string, unknown>
      try { payload = JSON.parse(dataLines.join('\n')) } catch { continue }
      if (!payload || typeof payload !== 'object') continue
      const type = (payload.type as string) || eventType
      if (type === 'status')  handlers.onStatus?.(payload as unknown as SSEStatusEvent)
      else if (type === 'delta')  handlers.onDelta(payload as unknown as SSEDeltaEvent)
      else if (type === 'trace')  handlers.onTrace?.(payload as unknown as SSETraceEvent)
      else if (type === 'approval_required') handlers.onApprovalRequired?.(payload as unknown as SSEApprovalRequiredEvent)
      else if (type === 'approval_resolved') handlers.onApprovalResolved?.(payload as unknown as SSEApprovalResolvedEvent)
      else if (type === 'inbox_created') handlers.onInboxCreated?.(payload as unknown as SSEInboxCreatedEvent)
      else if (type === 'bot_proposal') handlers.onBotProposal?.(payload as unknown as SSEBotProposalEvent)
      else if (type === 'task_dispatched') handlers.onTaskDispatched?.(payload as unknown as SSETaskDispatchedEvent)
      else if (type === 'steer_applied') handlers.onSteerApplied?.(payload as unknown as SSESteerAppliedEvent)
      else if (type === 'done' || type === 'error') {
        terminal = true
        if (type === 'done') {
          handlers.onDone(payload as unknown as SSEDoneEvent)
        } else {
          // Branch 2: Post-stream SSE `event: error` — preserve displayed deltas, stop waiting for done
          const sseErr = payload as unknown as SSEErrorEvent
          handlers.onError({
            ...sseErr,
            type: 'error',
            source: 'sse',
            message: sseErr.message || '流式生成失败。',
            retryable: sseErr.retryable ?? false,
          })
        }
      }
    }
  }

  function reportInterrupted() {
    handlers.onError({
      type: 'error',
      source: 'stream_interrupted',
      message: '生成中断，已显示的内容保留，请确认结果后再重试。',
      code: 'llm_stream_interrupted',
      retryable: true,
    })
  }

  try {
    while (!terminal && !signal.aborted) {
      const { done, value } = await reader.read()
      if (done) {
        processChunk(decoder.decode() + '\n\n')
        if (!terminal && !signal.aborted) reportInterrupted()
        break
      }
      processChunk(decoder.decode(value, { stream: true }))
    }
  } catch (err) {
    if (!terminal && !signal.aborted && (err as Error).name !== 'AbortError') reportInterrupted()
  } finally {
    if (terminal) void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

// ── B3-2: Automations Engine API ────────────────────────────────────────

export async function fetchAutomations(params?: {
  status?: string
  project_id?: string
  include_archived?: boolean
}): Promise<AutomationListResponse> {
  if (USE_MOCK) {
    return {
      automations: [],
      counts: { total: 0, needs_attention: 0, active: 0, paused: 0, archived: 0 },
    }
  }
  const qs = new URLSearchParams()
  if (params?.status) qs.set('status', params.status)
  if (params?.project_id) qs.set('project_id', params.project_id)
  if (params?.include_archived === false) qs.set('include_archived', 'false')
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  const res = await fetch(`/api/automations${suffix}`)
  return parseJsonOrThrow<AutomationListResponse>(res)
}

export async function parseAutomationNL(payload: {
  text: string
  project_id?: string | null
  bot_id?: string | null
}): Promise<AutomationParseNLResponse> {
  const res = await fetch('/api/automations/parse-nl', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<AutomationParseNLResponse>(res)
}

export async function createAutomationApi(payload: AutomationCreatePayload): Promise<AutomationRecord> {
  const res = await fetch('/api/automations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<AutomationRecord>(res)
}

export async function updateAutomationApi(
  automationId: string,
  payload: AutomationPatchPayload,
): Promise<AutomationRecord> {
  const res = await fetch(`/api/automations/${encodeURIComponent(automationId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<AutomationRecord>(res)
}

export async function deleteAutomationApi(automationId: string): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(`/api/automations/${encodeURIComponent(automationId)}`, {
    method: 'DELETE',
  })
  return parseJsonOrThrow<{ deleted: boolean; id: string }>(res)
}

export async function runAutomationNowApi(automationId: string): Promise<AutomationRunNowResponse> {
  const res = await fetch(`/api/automations/${encodeURIComponent(automationId)}/run-now`, {
    method: 'POST',
  })
  return parseJsonOrThrow<AutomationRunNowResponse>(res)
}

// ── B3-3: /goal Goals API ───────────────────────────────────────────────

export async function fetchGoals(params?: {
  project_id?: string
  stage?: string
  session_id?: string
}): Promise<GoalListResponse> {
  if (USE_MOCK) {
    return {
      goals: [],
      counts: {
        total: 0,
        aligning: 0,
        awaiting_confirm: 0,
        running: 0,
        needs_you: 0,
        reviewing: 0,
        done: 0,
      },
    }
  }
  const qs = new URLSearchParams()
  if (params?.project_id) qs.set('project_id', params.project_id)
  if (params?.stage) qs.set('stage', params.stage)
  if (params?.session_id) qs.set('session_id', params.session_id)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  const res = await fetch(`/api/goals${suffix}`)
  return parseJsonOrThrow<GoalListResponse>(res)
}

export async function createGoalApi(payload: GoalCreatePayload): Promise<GoalRecord> {
  const res = await fetch('/api/goals', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<GoalRecord>(res)
}

export async function fetchGoalDetail(goalId: string): Promise<GoalRecord> {
  const res = await fetch(`/api/goals/${encodeURIComponent(goalId)}`)
  return parseJsonOrThrow<GoalRecord>(res)
}

export async function updateGoalApi(goalId: string, payload: GoalPatchPayload): Promise<GoalRecord> {
  const res = await fetch(`/api/goals/${encodeURIComponent(goalId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<GoalRecord>(res)
}

export async function confirmGoalApi(
  goalId: string,
  expectedSpecVersion?: number | null,
): Promise<GoalRecord> {
  const res = await fetch(`/api/goals/${encodeURIComponent(goalId)}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      expectedSpecVersion !== undefined && expectedSpecVersion !== null
        ? { expected_spec_version: expectedSpecVersion }
        : {},
    ),
  })
  return parseJsonOrThrow<GoalRecord>(res)
}

export async function syncGoalFromChatApi(
  goalId: string,
  payload: { user_message: string; assistant_message: string },
): Promise<GoalRecord> {
  const res = await fetch(`/api/goals/${encodeURIComponent(goalId)}/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<GoalRecord>(res)
}

export async function deleteGoalApi(goalId: string): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(`/api/goals/${encodeURIComponent(goalId)}`, {
    method: 'DELETE',
  })
  return parseJsonOrThrow<{ deleted: boolean; id: string }>(res)
}

// ── B4-1: Unified Plugin Center (Skills / MCP / Native CLI) ─────────────

export async function fetchPluginsOverview(params?: {
  project_id?: string | null
  refresh_cli?: boolean
}): Promise<PluginsOverviewResponse> {
  if (USE_MOCK) {
    return {
      skills: [],
      meta_skills: [],
      mcp_servers: [],
      cli_tools: [],
      counts: { total: 0, skills: 0, meta_skills: 0, mcp_servers: 0, cli_tools: 0 },
    }
  }
  const qs = new URLSearchParams()
  if (params?.project_id) qs.set('project_id', params.project_id)
  if (params?.refresh_cli) qs.set('refresh_cli', 'true')
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  const res = await fetch(`/api/plugins/overview${suffix}`)
  return parseJsonOrThrow<PluginsOverviewResponse>(res)
}

export async function createSkillApi(payload: SkillCreatePayload): Promise<SkillRecord> {
  const res = await fetch('/api/skills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<SkillRecord>(res)
}

export async function updateSkillApi(skillId: string, payload: SkillPatchPayload): Promise<SkillRecord> {
  const res = await fetch(`/api/skills/${encodeURIComponent(skillId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<SkillRecord>(res)
}

export async function deleteSkillApi(skillId: string): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(`/api/skills/${encodeURIComponent(skillId)}`, {
    method: 'DELETE',
  })
  return parseJsonOrThrow<{ deleted: boolean; id: string }>(res)
}

export async function createMcpServerApi(payload: McpServerCreatePayload): Promise<McpServerRecord> {
  const res = await fetch('/api/mcp/servers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<McpServerRecord>(res)
}

export async function updateMcpServerApi(
  serverId: string,
  payload: McpServerPatchPayload,
): Promise<McpServerRecord> {
  const res = await fetch(`/api/mcp/servers/${encodeURIComponent(serverId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<McpServerRecord>(res)
}

export async function deleteMcpServerApi(serverId: string): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(`/api/mcp/servers/${encodeURIComponent(serverId)}`, {
    method: 'DELETE',
  })
  return parseJsonOrThrow<{ deleted: boolean; id: string }>(res)
}

export async function probeMcpServerApi(serverId: string): Promise<McpHealthResponse> {
  const res = await fetch(`/api/mcp/servers/${encodeURIComponent(serverId)}/health`, {
    method: 'POST',
  })
  return parseJsonOrThrow<McpHealthResponse>(res)
}

export async function fetchCliToolsApi(refresh = false): Promise<CliToolRecord[]> {
  const res = await fetch(`/api/cli-tools${refresh ? '?refresh=true' : ''}`)
  return parseJsonOrThrow<CliToolRecord[]>(res)
}

// ── B4-2: Full-Text Message Search API ──────────────────────────────────

export async function searchMessagesApi(
  q: string,
  limit = 30,
  signal?: AbortSignal,
): Promise<MessageSearchResponse> {
  if (USE_MOCK) {
    return { query: q, terms: [], total: 0, groups: [] }
  }
  const qs = new URLSearchParams({ q, limit: String(limit) })
  const res = await fetch(`/api/search/messages?${qs.toString()}`, { signal })
  return parseJsonOrThrow<MessageSearchResponse>(res)
}

// ── DS-2: Studio Engineering Cabin, Team Bootstrap & Monitor APIs ───────

export async function fetchTeamRecommendations(params?: {
  roles?: string[]
  channel?: QuotaChannel | 'all'
  limit?: number
}): Promise<TeamRecommendationResponse> {
  if (USE_MOCK) {
    return { mode: 'batch', roles: params?.roles ?? ['pm', 'frontend', 'backend', 'qa'], default_channel: 'local_cli', items: [] }
  }
  const qs = new URLSearchParams()
  qs.set('roles', (params?.roles?.length ? params.roles : ['pm', 'frontend', 'backend', 'qa']).join(','))
  if (params?.channel) qs.set('channel', params.channel)
  if (params?.limit) qs.set('limit', String(params.limit))
  const res = await fetch(`/api/models/recommend?${qs.toString()}`)
  return parseJsonOrThrow<TeamRecommendationResponse>(res)
}

export async function bootstrapProjectPmApi(projectId: string): Promise<ProjectBootstrapPmResponse> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/bootstrap-pm`, {
    method: 'POST',
  })
  return parseJsonOrThrow<ProjectBootstrapPmResponse>(res)
}

export async function bootstrapProjectTeamApi(
  projectId: string,
  payload: { members: ProjectTeamMemberInput[]; create_group?: boolean; group_name?: string | null },
): Promise<ProjectBootstrapTeamResponse> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/bootstrap-team`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<ProjectBootstrapTeamResponse>(res)
}

export async function fetchProjectMonitorDiff(
  projectId: string,
  worktreePath?: string | null,
): Promise<MonitorDiffResponse> {
  const qs = new URLSearchParams()
  if (worktreePath) qs.set('worktree_path', worktreePath)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/monitor/diff${suffix}`)
  return parseJsonOrThrow<MonitorDiffResponse>(res)
}

export async function revertProjectMonitorFile(
  projectId: string,
  payload: { path: string; worktree_path?: string | null },
): Promise<MonitorRevertResponse> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/monitor/revert-file`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseJsonOrThrow<MonitorRevertResponse>(res)
}

export async function fetchProjectMonitorTasks(projectId: string): Promise<MonitorTasksResponse> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/monitor/tasks`)
  return parseJsonOrThrow<MonitorTasksResponse>(res)
}

export async function fetchProjectMonitorAudit(
  projectId: string,
  params?: { category?: string; limit?: number },
): Promise<MonitorAuditResponse> {
  const qs = new URLSearchParams()
  if (params?.category && params.category !== 'all') qs.set('category', params.category)
  if (params?.limit) qs.set('limit', String(params.limit))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/monitor/audit${suffix}`)
  return parseJsonOrThrow<MonitorAuditResponse>(res)
}
