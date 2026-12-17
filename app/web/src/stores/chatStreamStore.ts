import { create } from 'zustand'
import type {
  ApprovalScope,
  BotProposalPayload,
  ChatStreamRequest,
  GroupMessageRecord,
  GroupRelayNode,
  GroupSummary,
  LiveMessage,
  LiveTraceStep,
  ModelItem,
  P1ChatPermissionMode,
  P1WorkspaceMode,
  PermissionMode,
  ProjectCreatePayload,
  ProjectRecord,
  ProjectWorktreesResponse,
  QueueMode,
  QuotaChannel,
  ReasoningEffort,
  SessionChannelOverride,
  SessionCompactResponse,
  SessionContextMetrics,
  SessionForkResponse,
  SessionQueueState,
  SessionRollbackScope,
  SessionSummary,
  SessionWorktreeChoice,
  TraceItem,
} from '../types/api'
import {
  buildP1SessionScopeKey,
  generateP1SessionId,
  sanitizeP1ChatStreamRequest,
} from '../api/p1Api'
import {
  actionSessionQueueItem,
  clearGroupMessagesApi,
  compactSessionApi,
  createGroupApi,
  createProjectApi,
  deleteGroupApi,
  deleteProjectApi,
  deleteSessionApi,
  dequeueSessionItem,
  enqueueSessionItem,
  fetchBotProposals,
  fetchGroupDetail,
  fetchGroups,
  fetchModels,
  fetchProjectWorktrees,
  fetchProjects,
  fetchSessionMessages,
  fetchSessionQueue,
  fetchSessions,
  forkSessionApi,
  pauseSessionQueue,
  resolveApprovalApi,
  resolveBotProposalApi,
  resumeSessionQueue,
  rollbackSessionApi,
  streamChat,
  streamGroupChat,
  updateGroupApi,
} from '../api/skybotApi'
import { useBotStore } from './botStore'
import { useP1WorkspaceStore } from './p1WorkspaceStore'
import { registerApprovalSyncListener, registerSessionsSyncListener, useInboxStore } from './inboxStore'

export type StreamPhase = 'idle' | 'thinking' | 'tool_running' | 'responding' | 'handoff' | 'error'
export type ChatMode = 'single' | 'group'
export const DEFAULT_BOT_ID = 'bot'
export const DEFAULT_GROUP_ID = 'team-main'
export const DEFAULT_PROJECT_ID = 'skybot-workspace'

const STORAGE_ACTIVE_BOT = 'skybot.active_bot'
const STORAGE_ACTIVE_SESSIONS = 'skybot.active_sessions'
const STORAGE_P1_SESSIONS = 'skybot.p1_sessions_by_scope'

function loadStoredP1Sessions(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_P1_SESSIONS)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed as Record<string, string> : {}
  } catch {
    return {}
  }
}

function persistP1Sessions(map: Record<string, string>) {
  try {
    localStorage.setItem(STORAGE_P1_SESSIONS, JSON.stringify(map))
  } catch {}
}

function loadStoredBotId(): string {
  try {
    return localStorage.getItem(STORAGE_ACTIVE_BOT) || DEFAULT_BOT_ID
  } catch {
    return DEFAULT_BOT_ID
  }
}

function loadStoredSessions(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_ACTIVE_SESSIONS)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed as Record<string, string> : {}
  } catch {
    return {}
  }
}

function persistActiveState(botId: string, sessionsByBot: Record<string, string>) {
  try {
    localStorage.setItem(STORAGE_ACTIVE_BOT, botId)
    localStorage.setItem(STORAGE_ACTIVE_SESSIONS, JSON.stringify(sessionsByBot))
  } catch {}
}

function defaultSessionForBot(botId: string): string {
  return `skybot-${botId}`
}

function formatIsoTime(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function makeId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
}

function nowTime(): string {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function toTraceStep(item: TraceItem): LiveTraceStep {
  const args = item.type === 'tool_call' ? JSON.stringify(item.args ?? {})
    : item.type === 'tool_result' ? item.content ?? ''
    : item.message ?? ''
  return { tool: item.name, args: args.slice(0, 60), durMs: item.duration_ms ?? null }
}

function groupRecordToLiveMessage(rec: GroupMessageRecord): LiveMessage {
  if (rec.kind === 'handoff') {
    return {
      id: rec.id,
      kind: 'handoff',
      text: '',
      fromBot: rec.from_bot ?? undefined,
      toBot: rec.to_bot ?? undefined,
      task: rec.task ?? '',
      reason: rec.reason ?? undefined,
      time: rec.time ?? '',
    }
  }
  if (rec.kind === 'bot') {
    return {
      id: rec.id,
      kind: 'bot',
      botId: rec.bot_id ?? DEFAULT_BOT_ID,
      text: rec.text ?? '',
      traceSteps: rec.trace?.length ? rec.trace.map(toTraceStep) : undefined,
      time: rec.time ?? '',
    }
  }
  return {
    id: rec.id,
    kind: 'user',
    text: rec.text ?? '',
    time: rec.time ?? '',
  }
}

function inferContextLimitByModel(modelId: string | null | undefined): number {
  const hint = (modelId ?? '').toLowerCase()
  if (hint.includes('gemini')) return hint.includes('hydrogen') || hint.includes('argon') ? 500_000 : 1_000_000
  if (/(claude|anthropic|gpt-5|o3|o4|codex)/.test(hint)) return 200_000
  return 128_000
}

export function estimateLocalContextMetrics(
  messages: LiveMessage[],
  modelId: string | null | undefined,
): SessionContextMetrics {
  let usedTokens = 0
  for (const m of messages) {
    if (m.kind !== 'user' && m.kind !== 'bot') continue
    usedTokens += 6
    let wide = 0
    let ascii = 0
    for (const ch of m.text) {
      if (ch.charCodeAt(0) > 127) wide += 1
      else ascii += 1
    }
    if (m.text) {
      usedTokens += Math.max(1, Math.ceil(wide / 1.5) + Math.ceil(ascii / 4))
    }
  }
  return {
    usedTokens,
    limitTokens: inferContextLimitByModel(modelId),
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    uncachedInputTokens: usedTokens,
    isEstimated: true,
  }
}

export interface LockedQueueConfig {
  model: string | null
  channel: QuotaChannel | null
  cli_agent?: string | null
  reasoning_effort: ReasoningEffort | null
}

interface ChatStreamState {
  // 按 Bot 隔离的模型列表与已选模型（顶层字段同步当前选中 Bot）
  models: ModelItem[]
  modelsByBot: Record<string, ModelItem[]>
  botProviderByBot: Record<string, string>
  providerUnconfiguredByBot: Record<string, boolean>
  defaultModel: string
  selectedModel: string | null
  selectedModelByBot: Record<string, string | null>
  modelsLoading: boolean
  modelsError: boolean
  globalApiModels: ModelItem[]
  setSelectedModel: (id: string | null) => void
  loadModels: (botId?: string) => Promise<void>
  loadGlobalModels: () => Promise<ModelItem[]>

  // P0-1 v1.1 L3：单会话临时覆盖（仅从下一条消息生效）
  sessionOverrideBySession: Record<string, SessionChannelOverride>
  setSessionOverride: (sessionId: string, patch: SessionChannelOverride) => void
  resetSessionOverride: (sessionId: string) => void

  // 当前单聊 Bot、项目域与多会话状态
  selectedBotId: string
  activeSessionByBot: Record<string, string>
  activeSessionId: string
  activeProjectId: string | null
  sessions: SessionSummary[]
  sessionsLoading: boolean
  loadedSessions: Record<string, boolean>

  chatMode: ChatMode
  openSingleChat: (botId?: string, sessionId?: string, projectId?: string | null) => void
  openGroupDemo: () => void
  loadSessions: () => Promise<void>
  loadSessionMessages: (sessionId: string, botId?: string, force?: boolean) => Promise<void>
  createNewSession: (botId?: string, projectId?: string | null) => string
  deleteSession: (sessionId: string, options?: { deleteWorktree?: boolean }) => Promise<void>

  // B2-2：对话分叉、重跑/回退与 Git Worktree 隔离
  worktreesByProject: Record<string, ProjectWorktreesResponse>
  worktreeChoiceBySession: Record<string, SessionWorktreeChoice>
  loadProjectWorktrees: (projectId: string) => Promise<ProjectWorktreesResponse | null>
  setSessionWorktreeChoice: (sessionId: string, choice: SessionWorktreeChoice) => void
  forkSession: (
    sessionId: string,
    messageIndex: number,
    messageId?: string | null,
    initialPrompt?: string,
  ) => Promise<SessionForkResponse>
  rollbackSession: (
    sessionId: string,
    messageIndex: number,
    scope: SessionRollbackScope,
  ) => Promise<string>
  rerunFromMessage: (sessionId: string, messageIndex: number) => Promise<void>

  // 项目空间（由项目管理 Bot）
  projects: ProjectRecord[]
  studioMonitorTick: number
  bumpStudioMonitorTick: () => void
  loadProjects: () => Promise<ProjectRecord[]>
  createProject: (payload: ProjectCreatePayload) => Promise<ProjectRecord>
  deleteProject: (projectId: string) => Promise<void>

  // P2 群聊状态与动作
  groups: GroupSummary[]
  activeGroupId: string
  groupMessages: Record<string, LiveMessage[]>
  loadedGroups: Record<string, boolean>
  groupPhase: StreamPhase
  groupActiveBotId: string | null
  groupToolDetail: string
  groupRelayChain: GroupRelayNode[]
  groupController: AbortController | null
  loadGroups: () => Promise<GroupSummary[]>
  openGroupChat: (groupId?: string) => void
  loadGroupMessages: (groupId: string, force?: boolean) => Promise<void>
  createGroup: (name: string, memberIds: string[], projectId?: string, leaderId?: string | null) => Promise<GroupSummary>
  updateGroup: (groupId: string, patch: { name?: string; member_ids?: string[]; leader_id?: string | null }) => Promise<GroupSummary>
  deleteGroup: (groupId: string) => Promise<void>
  clearGroupMessages: (groupId?: string) => Promise<void>
  sendGroupMessage: (question: string) => Promise<void>
  stopGroupStream: () => void

  // 按 sessionId 存储消息，按 botId 存储流式状态与中断器
  messages: Record<string, LiveMessage[]>
  phase: Record<string, StreamPhase>
  toolDetail: Record<string, string>
  controllers: Record<string, AbortController | null>

  // 树苗阶段 #1 + B2-3：权限档位、三态审批动作与真实上下文管理
  permissionMode: PermissionMode
  permissionOverridden: boolean
  setPermissionMode: (mode: PermissionMode) => void
  resolveApproval: (approvalId: string, decision: 'approved' | 'rejected', scope?: ApprovalScope) => Promise<void>
  contextUsageBySession: Record<string, SessionContextMetrics>
  compactingBySession: Record<string, boolean>
  compactSession: (sessionId: string, reason?: 'manual' | 'auto') => Promise<SessionCompactResponse | null>
  resolvingProposalIds: Record<string, boolean>
  resolveBotProposal: (proposalId: string, action: 'confirm' | 'reject', selectedItemIds?: string[]) => Promise<void>

  // B2-1：会话指令队列、引导、插队、撤回与防烧费暂停
  queuesBySession: Record<string, SessionQueueState>
  activeSessionByRun: Record<string, string>
  abortReasonByBot: Record<string, 'manual' | 'jump' | undefined>
  loadSessionQueue: (sessionId: string) => Promise<void>
  enqueueMessage: (content: string, mode?: QueueMode) => Promise<void>
  steerQueueItem: (sessionId: string, itemId: string) => Promise<void>
  jumpQueueItem: (sessionId: string, itemId: string) => Promise<void>
  recallQueueItem: (sessionId: string, itemId: string) => Promise<string | null>
  moveQueueItem: (sessionId: string, itemId: string, targetIndex: number) => Promise<void>
  resumeQueue: (sessionId: string) => Promise<void>
  discardQueue: (sessionId: string) => Promise<string[]>
  drainSessionQueue: (sessionId: string) => Promise<void>

  // P1 双空间独立 session_id 映射（按 flow:<bot> / studio:<project>:<bot|__default_manager__> 隔离）
  p1SessionsByScope: Record<string, string>
  getOrCreateP1SessionId: (params: {
    workspaceMode: P1WorkspaceMode
    projectId?: string | null
    botId?: string | null
  }) => string
  resetP1SessionId: (params: {
    workspaceMode: P1WorkspaceMode
    projectId?: string | null
    botId?: string | null
  }) => string
  selectP1SessionId: (params: {
    workspaceMode: P1WorkspaceMode
    projectId?: string | null
    botId?: string | null
    sessionId: string
  }) => void

  sendMessage: (
    question: string,
    options?: {
      lockedConfig?: LockedQueueConfig
      isSteer?: boolean
      targetSessionId?: string
      targetBotId?: string | null
      targetProjectId?: string | null
      workspaceMode?: P1WorkspaceMode | null
      useDefaultManager?: boolean
      permissionMode?: P1ChatPermissionMode | null
    },
  ) => Promise<void>
  stopStream: (botId?: string, reason?: 'manual' | 'jump') => void
  retryLastError: (messageId: string) => Promise<void>
}

const initialBotId = loadStoredBotId()
const initialSessionsByBot = loadStoredSessions()
const initialSessionId = initialSessionsByBot[initialBotId] ?? defaultSessionForBot(initialBotId)
const initialP1SessionsByScope = loadStoredP1Sessions()

export const useChatStreamStore = create<ChatStreamState>((set, get) => ({
  models: [],
  modelsByBot: {},
  botProviderByBot: {},
  providerUnconfiguredByBot: {},
  defaultModel: 'default',
  selectedModel: null,
  selectedModelByBot: {},
  modelsLoading: false,
  modelsError: false,
  globalApiModels: [],
  sessionOverrideBySession: {},
  studioMonitorTick: 0,
  bumpStudioMonitorTick: () => set(s => ({ studioMonitorTick: s.studioMonitorTick + 1 })),

  setSessionOverride: (sessionId, patch) => set(s => {
    const prev = s.sessionOverrideBySession[sessionId] ?? {}
    const merged: SessionChannelOverride = { ...prev, ...patch }
    if (!merged.channel && !merged.cliAgent && !merged.modelId && !merged.reasoningEffort) {
      const next = { ...s.sessionOverrideBySession }
      delete next[sessionId]
      return { sessionOverrideBySession: next }
    }
    return {
      sessionOverrideBySession: { ...s.sessionOverrideBySession, [sessionId]: merged },
    }
  }),

  resetSessionOverride: (sessionId) => set(s => {
    if (!s.sessionOverrideBySession[sessionId]) return s
    const next = { ...s.sessionOverrideBySession }
    delete next[sessionId]
    return { sessionOverrideBySession: next }
  }),

  loadGlobalModels: async () => {
    try {
      const data = await fetchModels()
      set({ globalApiModels: data.models })
      return data.models
    } catch {
      return get().globalApiModels
    }
  },

  setSelectedModel: (id) => set(s => ({
    selectedModel: id,
    selectedModelByBot: { ...s.selectedModelByBot, [s.selectedBotId]: id },
  })),

  loadModels: async (targetBotId) => {
    const botId = targetBotId ?? get().selectedBotId
    set({ modelsLoading: true, modelsError: false })
    try {
      const data = await fetchModels(botId)
      set(s => {
        const prevSelected = s.selectedModelByBot[botId] ?? null
        const nextSelected = data.models.some(m => m.id === prevSelected) ? prevSelected : null
        const nextModelsByBot = { ...s.modelsByBot, [botId]: data.models }
        const nextSelectedByBot = { ...s.selectedModelByBot, [botId]: nextSelected }
        const nextProviderByBot = { ...s.botProviderByBot, [botId]: data.bot_provider ?? 'any' }
        const nextUnconfByBot = { ...s.providerUnconfiguredByBot, [botId]: !!data.provider_unconfigured }
        const isCurrent = s.selectedBotId === botId
        return {
          modelsByBot: nextModelsByBot,
          botProviderByBot: nextProviderByBot,
          providerUnconfiguredByBot: nextUnconfByBot,
          selectedModelByBot: nextSelectedByBot,
          ...(isCurrent ? {
            models: data.models,
            defaultModel: data.default,
            selectedModel: nextSelected,
          } : {}),
          modelsLoading: false,
        }
      })
    } catch {
      set({ modelsLoading: false, modelsError: true })
    }
  },

  selectedBotId: initialBotId,
  activeSessionByBot: initialSessionsByBot,
  activeSessionId: initialSessionId,
  activeProjectId: null,
  sessions: [],
  sessionsLoading: false,
  loadedSessions: {},

  chatMode: 'single',

  openSingleChat: (botId, sessionId, projectId = null) => {
    const state = get()
    const targetBot = botId ?? state.selectedBotId ?? DEFAULT_BOT_ID
    const resolvedProjectId = projectId ?? null
    const targetSession = sessionId
      ?? (resolvedProjectId ? `p-${resolvedProjectId.slice(0, 12)}-${targetBot.slice(0, 12)}-${Date.now().toString(36)}` : state.activeSessionByBot[targetBot] ?? defaultSessionForBot(targetBot))
    // 只有个人域会话写入 activeSessionByBot，避免项目内单聊污染 Bot 的主聊天指针
    const nextSessionsByBot = resolvedProjectId
      ? state.activeSessionByBot
      : { ...state.activeSessionByBot, [targetBot]: targetSession }
    if (!resolvedProjectId) {
      persistActiveState(targetBot, nextSessionsByBot)
    }

    const cachedModels = state.modelsByBot[targetBot] ?? []
    const cachedSelected = state.selectedModelByBot[targetBot] ?? null
    set({
      selectedBotId: targetBot,
      activeSessionId: targetSession,
      activeProjectId: resolvedProjectId,
      activeSessionByBot: nextSessionsByBot,
      chatMode: 'single',
      models: cachedModels,
      selectedModel: cachedSelected,
    })
    void get().loadModels(targetBot)
    void get().loadSessionMessages(targetSession, targetBot)
    void get().loadSessionQueue(targetSession)
  },

  openGroupDemo: () => {
    get().openGroupChat(DEFAULT_GROUP_ID)
  },

  projects: [],

  loadProjects: async () => {
    try {
      const list = await fetchProjects()
      set({ projects: list })
      return list
    } catch {
      return get().projects
    }
  },

  createProject: async (payload) => {
    const created = await createProjectApi(payload)
    await get().loadProjects()
    return created
  },

  deleteProject: async (projectId) => {
    await deleteProjectApi(projectId)
    await get().loadProjects()
  },

  groups: [],
  activeGroupId: DEFAULT_GROUP_ID,
  groupMessages: {},
  loadedGroups: {},
  groupPhase: 'idle',
  groupActiveBotId: null,
  groupToolDetail: '',
  groupRelayChain: [],
  groupController: null,

  loadGroups: async () => {
    try {
      const list = await fetchGroups()
      set({ groups: list })
      return list
    } catch {
      return get().groups
    }
  },

  openGroupChat: (groupId = DEFAULT_GROUP_ID) => {
    set(s => ({
      chatMode: 'group',
      activeGroupId: groupId,
      groupRelayChain: s.activeGroupId === groupId ? s.groupRelayChain : [],
    }))
    void get().loadGroups()
    void get().loadGroupMessages(groupId)
  },

  loadGroupMessages: async (groupId, force = false) => {
    const state = get()
    if (!force && state.loadedGroups[groupId]) return
    try {
      const detail = await fetchGroupDetail(groupId)
      const restored = detail.messages.map(groupRecordToLiveMessage)
      set(s => ({
        loadedGroups: { ...s.loadedGroups, [groupId]: true },
        groupMessages: s.groupController
          ? s.groupMessages
          : { ...s.groupMessages, [groupId]: restored },
      }))
    } catch {}
  },

  createGroup: async (name, memberIds, projectId = DEFAULT_PROJECT_ID, leaderId = null) => {
    const created = await createGroupApi({
      name,
      member_ids: memberIds,
      project_id: projectId,
      leader_id: leaderId ?? (memberIds[0] ?? null),
    })
    await get().loadGroups()
    set(s => ({
      activeGroupId: created.id,
      chatMode: 'group',
      loadedGroups: { ...s.loadedGroups, [created.id]: true },
      groupMessages: { ...s.groupMessages, [created.id]: [] },
    }))
    return created
  },

  updateGroup: async (groupId, patch) => {
    const updated = await updateGroupApi(groupId, patch)
    await get().loadGroups()
    return updated
  },

  deleteGroup: async (groupId) => {
    await deleteGroupApi(groupId)
    const remaining = await get().loadGroups()
    set(s => {
      const nextMsgs = { ...s.groupMessages }
      delete nextMsgs[groupId]
      const nextLoaded = { ...s.loadedGroups }
      delete nextLoaded[groupId]
      const nextActive = s.activeGroupId === groupId
        ? (remaining[0]?.id ?? DEFAULT_GROUP_ID)
        : s.activeGroupId
      return {
        groupMessages: nextMsgs,
        loadedGroups: nextLoaded,
        activeGroupId: nextActive,
      }
    })
  },

  clearGroupMessages: async (targetGroupId) => {
    const groupId = targetGroupId ?? get().activeGroupId
    await clearGroupMessagesApi(groupId)
    set(s => ({
      groupMessages: { ...s.groupMessages, [groupId]: [] },
      loadedGroups: { ...s.loadedGroups, [groupId]: true },
    }))
    void get().loadGroups()
  },

  sendGroupMessage: async (question) => {
    const { activeGroupId: groupId, groupController, permissionMode, permissionOverridden, groups, projects } = get()
    if (!question.trim() || groupController) return
    const activeGrp = groups.find(g => g.id === groupId)
    const grpProj = activeGrp?.project_id ? projects.find(p => p.id === activeGrp.project_id) : undefined
    const effectiveGroupPermission = permissionOverridden
      ? permissionMode
      : (grpProj?.permission_level ?? permissionMode)

    const userMsg: LiveMessage = { id: makeId(), kind: 'user', text: question, time: nowTime() }
    const ctrl = new AbortController()
    const turnMsgIds: Record<string, string> = {}

    set(s => ({
      loadedGroups: { ...s.loadedGroups, [groupId]: true },
      groupMessages: { ...s.groupMessages, [groupId]: [...(s.groupMessages[groupId] ?? []), userMsg] },
      groupPhase: 'thinking',
      groupToolDetail: '',
      groupRelayChain: [],
      groupController: ctrl,
    }))

    function markRelayActive(botId: string) {
      set(s => {
        if (s.groupController !== ctrl || ctrl.signal.aborted) return s
        const chain = [...s.groupRelayChain]
        const idx = chain.findIndex(n => n.botId === botId && n.status !== 'done')
        if (idx >= 0) {
          chain[idx] = { ...chain[idx], status: 'active' }
        } else {
          chain.push({ botId, status: 'active' })
        }
        return { groupRelayChain: chain }
      })
    }

    function markRelayDone(botId: string) {
      set(s => {
        if (s.groupController !== ctrl || ctrl.signal.aborted) return s
        const chain = [...s.groupRelayChain]
        const idx = chain.findIndex(n => n.botId === botId && n.status !== 'done')
        if (idx >= 0) {
          chain[idx] = { ...chain[idx], status: 'done' }
        } else {
          chain.push({ botId, status: 'done' })
        }
        return { groupRelayChain: chain }
      })
    }

    function enqueueRelayTarget(toBot: string, task: string) {
      set(s => {
        if (s.groupController !== ctrl || ctrl.signal.aborted) return s
        return {
          groupRelayChain: [...s.groupRelayChain, { botId: toBot, status: 'queued', task }],
        }
      })
    }

    function ensureTurnBubble(turnKey: string, botId: string) {
      let msgId = turnMsgIds[turnKey]
      if (!msgId) {
        msgId = makeId()
        turnMsgIds[turnKey] = msgId
        const bubble: LiveMessage = {
          id: msgId,
          kind: 'bot',
          botId,
          text: '',
          isStreaming: true,
          time: nowTime(),
        }
        set(s => (s.groupController === ctrl && !ctrl.signal.aborted
          ? {
              groupActiveBotId: botId,
              groupMessages: { ...s.groupMessages, [groupId]: [...(s.groupMessages[groupId] ?? []), bubble] },
            }
          : s))
        markRelayActive(botId)
      }
      return msgId
    }

    function patchTurnBubble(msgId: string, update: (m: LiveMessage) => LiveMessage) {
      set(s => (s.groupController === ctrl && !ctrl.signal.aborted
        ? {
            groupMessages: {
              ...s.groupMessages,
              [groupId]: (s.groupMessages[groupId] ?? []).map(m => m.id === msgId ? update(m) : m),
            },
          }
        : s))
    }

    function finishRun(error?: boolean) {
      set(s => (s.groupController === ctrl
        ? {
            groupController: null,
            groupPhase: error ? 'error' : 'idle',
            groupToolDetail: '',
            groupMessages: {
              ...s.groupMessages,
              [groupId]: (s.groupMessages[groupId] ?? []).map(m => m.isStreaming ? { ...m, isStreaming: false } : m),
            },
          }
        : s))
    }

    await streamGroupChat(
      groupId,
      { question, model_id: null, permission_mode: effectiveGroupPermission, workspace_mode: 'studio' },
      {
        onStatus: e => {
          const botId = e.bot_id ?? DEFAULT_BOT_ID
          const turnKey = e.turn_id ?? botId
          ensureTurnBubble(turnKey, botId)
          set(s => (s.groupController === ctrl && !ctrl.signal.aborted
            ? {
                groupActiveBotId: botId,
                groupPhase: e.phase,
                groupToolDetail: e.phase === 'tool_running' ? (e.detail ?? '') : '',
              }
            : s))
        },
        onDelta: e => {
          const botId = e.bot_id ?? DEFAULT_BOT_ID
          const turnKey = e.turn_id ?? botId
          const msgId = ensureTurnBubble(turnKey, botId)
          set(s => (s.groupController === ctrl && !ctrl.signal.aborted
            ? { groupActiveBotId: botId, groupPhase: 'responding' }
            : s))
          patchTurnBubble(msgId, m => ({ ...m, text: m.text + e.text }))
        },
        onTrace: e => {
          const botId = e.bot_id ?? DEFAULT_BOT_ID
          const turnKey = e.turn_id ?? botId
          const msgId = ensureTurnBubble(turnKey, botId)
          patchTurnBubble(msgId, m => ({ ...m, traceSteps: [...(m.traceSteps ?? []), toTraceStep(e.item)] }))
          get().bumpStudioMonitorTick()
        },
        onApprovalRequired: e => {
          const botId = e.bot_id ?? get().groupActiveBotId ?? DEFAULT_BOT_ID
          const card: LiveMessage = {
            id: `approval-${e.approval_id}`,
            kind: 'approval',
            botId,
            text: e.summary,
            approvalId: e.approval_id,
            approvalTool: e.tool,
            approvalArgs: e.args,
            approvalStatus: 'pending',
            time: nowTime(),
          }
          set(s => (s.groupController === ctrl && !ctrl.signal.aborted
            ? {
                groupActiveBotId: botId,
                groupPhase: 'tool_running',
                groupToolDetail: `等待审批：${e.tool}`,
                groupMessages: {
                  ...s.groupMessages,
                  [groupId]: [...(s.groupMessages[groupId] ?? []), card],
                },
              }
            : s))
          void useInboxStore.getState().loadInbox()
          get().bumpStudioMonitorTick()
        },
        onApprovalResolved: e => {
          set(s => ({
            groupMessages: {
              ...s.groupMessages,
              [groupId]: (s.groupMessages[groupId] ?? []).map(m =>
                m.kind === 'approval' && m.approvalId === e.approval_id
                  ? { ...m, approvalStatus: e.decision }
                  : m,
              ),
            },
          }))
          void useInboxStore.getState().loadInbox()
          get().bumpStudioMonitorTick()
        },
        onInboxCreated: () => {
          void useInboxStore.getState().loadInbox()
          get().bumpStudioMonitorTick()
        },
        onBotDone: e => {
          const msgId = ensureTurnBubble(e.turn_id, e.bot_id)
          patchTurnBubble(msgId, m => ({
            ...m,
            text: e.answer,
            ...(e.trace?.length ? { traceSteps: e.trace.map(toTraceStep) } : {}),
            isStreaming: false,
          }))
          markRelayDone(e.bot_id)
          get().bumpStudioMonitorTick()
        },
        onHandoff: e => {
          const strip: LiveMessage = {
            id: makeId(),
            kind: 'handoff',
            text: '',
            fromBot: e.from_bot,
            toBot: e.to_bot,
            task: e.task,
            reason: e.reason,
            time: nowTime(),
          }
          set(s => (s.groupController === ctrl && !ctrl.signal.aborted
            ? {
                groupActiveBotId: e.to_bot,
                groupPhase: 'handoff',
                groupToolDetail: `${e.from_bot} → ${e.to_bot}`,
                groupMessages: { ...s.groupMessages, [groupId]: [...(s.groupMessages[groupId] ?? []), strip] },
              }
            : s))
          enqueueRelayTarget(e.to_bot, e.task)
          get().bumpStudioMonitorTick()
        },
        onError: e => {
          const botId = e.bot_id ?? get().groupActiveBotId ?? DEFAULT_BOT_ID
          const turnKey = e.turn_id ?? `err-${makeId()}`
          const msgId = ensureTurnBubble(turnKey, botId)
          patchTurnBubble(msgId, m => ({
            ...m,
            isStreaming: false,
            error: { message: e.message, retryable: !!e.retryable },
          }))
          set(s => (s.groupController === ctrl ? { groupPhase: 'error' } : s))
          void useInboxStore.getState().loadInbox()
          get().bumpStudioMonitorTick()
        },
        onDone: () => {
          finishRun(false)
          void get().loadGroups()
          void useInboxStore.getState().loadInbox()
          get().bumpStudioMonitorTick()
        },
      },
      ctrl.signal,
    )

    finishRun(get().groupPhase === 'error')
  },

  stopGroupStream: () => {
    const ctrl = get().groupController
    const groupId = get().activeGroupId
    if (!ctrl) return
    ctrl.abort()
    set(s => ({
      groupController: null,
      groupPhase: 'idle',
      groupToolDetail: '',
      groupMessages: {
        ...s.groupMessages,
        [groupId]: (s.groupMessages[groupId] ?? []).map(m => m.isStreaming ? { ...m, isStreaming: false } : m),
      },
    }))
  },

  loadSessions: async () => {
    set({ sessionsLoading: true })
    try {
      const list = await fetchSessions()
      set({ sessions: list, sessionsLoading: false })
    } catch {
      set({ sessionsLoading: false })
    }
  },

  loadSessionMessages: async (sessionId, botId, force = false) => {
    const state = get()
    if (!force && state.loadedSessions[sessionId]) return
    try {
      const [detail, proposals, queueState] = await Promise.all([
        fetchSessionMessages(sessionId),
        fetchBotProposals(sessionId).catch(() => [] as BotProposalPayload[]),
        fetchSessionQueue(sessionId).catch(() => null),
      ])
      const fallbackBot = detail.bot_id ?? botId ?? state.selectedBotId
      const restored: LiveMessage[] = detail.messages.map((m, idx) => ({
        id: m.msg_id ?? `${sessionId}-${idx}`,
        kind: m.role === 'user' ? 'user' : 'bot',
        botId: m.role === 'assistant' ? fallbackBot : undefined,
        text: m.content,
        isSteer: !!m.is_steer,
        msgId: m.msg_id ?? `${sessionId}-${idx}`,
        gitCommit: m.git_commit ?? null,
        turnConfig: m.turn_config ?? null,
        compactMeta: m.compact_meta ?? null,
        time: formatIsoTime(detail.updated_at),
      }))
      for (const prop of proposals.slice().reverse()) {
        if (!restored.some(m => m.kind === 'bot_proposal' && m.proposal?.proposal_id === prop.proposal_id)) {
          restored.push({
            id: `prop-${prop.proposal_id}`,
            kind: 'bot_proposal',
            botId: prop.source_bot_id ?? fallbackBot,
            text: prop.title,
            time: formatIsoTime(prop.updated_at || prop.created_at),
            proposal: prop,
          })
        }
      }
      const fallbackMetrics = estimateLocalContextMetrics(restored, state.selectedModel)
      set(s => ({
        loadedSessions: { ...s.loadedSessions, [sessionId]: true },
        ...(queueState ? { queuesBySession: { ...s.queuesBySession, [sessionId]: queueState } } : {}),
        contextUsageBySession: s.contextUsageBySession[sessionId]
          ? s.contextUsageBySession
          : { ...s.contextUsageBySession, [sessionId]: fallbackMetrics },
        // 若本地已有正在生成的消息则不覆盖
        messages: s.controllers[fallbackBot]
          ? s.messages
          : { ...s.messages, [sessionId]: restored },
      }))
    } catch {
      // 读失败时保持当前消息不变
    }
  },

  createNewSession: (botId, projectId = null) => {
    const targetBot = botId ?? get().selectedBotId ?? DEFAULT_BOT_ID
    const resolvedProjectId = projectId ?? null
    const newId = resolvedProjectId
      ? `p-${resolvedProjectId.slice(0, 12)}-${targetBot.slice(0, 12)}-${Date.now().toString(36)}`
      : `s-${targetBot.slice(0, 20)}-${Date.now().toString(36)}`
    const nextSessionsByBot = resolvedProjectId
      ? get().activeSessionByBot
      : { ...get().activeSessionByBot, [targetBot]: newId }
    if (!resolvedProjectId) {
      persistActiveState(targetBot, nextSessionsByBot)
    }
    set(s => ({
      selectedBotId: targetBot,
      activeSessionId: newId,
      activeProjectId: resolvedProjectId,
      activeSessionByBot: nextSessionsByBot,
      chatMode: 'single',
      loadedSessions: { ...s.loadedSessions, [newId]: true },
      messages: { ...s.messages, [newId]: [] },
      phase: { ...s.phase, [targetBot]: 'idle' },
      toolDetail: { ...s.toolDetail, [targetBot]: '' },
    }))
    void get().loadModels(targetBot)
    return newId
  },

  deleteSession: async (sessionId, options) => {
    await deleteSessionApi(sessionId, !!options?.deleteWorktree)
    const state = get()
    const nextMessages = { ...state.messages }
    delete nextMessages[sessionId]
    const nextLoaded = { ...state.loadedSessions }
    delete nextLoaded[sessionId]
    const nextQueues = { ...state.queuesBySession }
    delete nextQueues[sessionId]
    const nextWtChoices = { ...state.worktreeChoiceBySession }
    delete nextWtChoices[sessionId]
    const nextCtx = { ...state.contextUsageBySession }
    delete nextCtx[sessionId]
    const remaining = state.sessions.filter(item => item.session_id !== sessionId)

    let nextActiveSession = state.activeSessionId
    const nextSessionsByBot = { ...state.activeSessionByBot }
    if (state.activeSessionId === sessionId) {
      const sameBot = remaining.find(item => item.bot_id === state.selectedBotId)
      nextActiveSession = sameBot?.session_id ?? `s-${state.selectedBotId}-${Date.now().toString(36)}`
      nextSessionsByBot[state.selectedBotId] = nextActiveSession
      persistActiveState(state.selectedBotId, nextSessionsByBot)
    }

    set({
      sessions: remaining,
      messages: nextMessages,
      loadedSessions: nextLoaded,
      queuesBySession: nextQueues,
      worktreeChoiceBySession: nextWtChoices,
      contextUsageBySession: nextCtx,
      activeSessionId: nextActiveSession,
      activeSessionByBot: nextSessionsByBot,
    })
    if (remaining.some(item => item.session_id === nextActiveSession)) {
      void get().loadSessionMessages(nextActiveSession, state.selectedBotId)
    }
    const deletedMeta = state.sessions.find(it => it.session_id === sessionId)
    if (options?.deleteWorktree && deletedMeta?.project_id) {
      void get().loadProjectWorktrees(deletedMeta.project_id)
    }
  },

  worktreesByProject: {},
  worktreeChoiceBySession: {},

  loadProjectWorktrees: async (projectId) => {
    if (!projectId) return null
    try {
      const data = await fetchProjectWorktrees(projectId)
      set(s => ({ worktreesByProject: { ...s.worktreesByProject, [projectId]: data } }))
      return data
    } catch {
      return get().worktreesByProject[projectId] ?? null
    }
  },

  setSessionWorktreeChoice: (sessionId, choice) => set(s => ({
    worktreeChoiceBySession: { ...s.worktreeChoiceBySession, [sessionId]: choice },
  })),

  forkSession: async (sessionId, messageIndex, messageId, initialPrompt = '') => {
    const res = await forkSessionApi(sessionId, {
      message_index: messageIndex,
      message_id: messageId ?? null,
      initial_prompt: initialPrompt || null,
    })
    const forkedMeta = res.session
    const botId = forkedMeta.bot_id ?? get().selectedBotId ?? DEFAULT_BOT_ID
    const projectId = forkedMeta.project_id ?? null
    const restored: LiveMessage[] = res.messages.map((m, idx) => ({
      id: m.msg_id ?? `${forkedMeta.session_id}-${idx}`,
      kind: m.role === 'user' ? 'user' : 'bot',
      botId: m.role === 'assistant' ? botId : undefined,
      text: m.content,
      isSteer: !!m.is_steer,
      msgId: m.msg_id ?? `${forkedMeta.session_id}-${idx}`,
      gitCommit: m.git_commit ?? null,
      turnConfig: m.turn_config ?? null,
      compactMeta: m.compact_meta ?? null,
      time: formatIsoTime(forkedMeta.updated_at),
    }))
    set(s => ({
      loadedSessions: { ...s.loadedSessions, [forkedMeta.session_id]: true },
      messages: { ...s.messages, [forkedMeta.session_id]: restored },
      sessions: [forkedMeta, ...s.sessions.filter(it => it.session_id !== forkedMeta.session_id)],
    }))
    get().openSingleChat(botId, forkedMeta.session_id, projectId)
    void get().loadSessions()
    if (initialPrompt.trim()) {
      void get().sendMessage(initialPrompt.trim(), {
        targetSessionId: forkedMeta.session_id,
        targetBotId: botId,
        targetProjectId: projectId,
      })
    }
    return res
  },

  rollbackSession: async (sessionId, messageIndex, scope) => {
    const state = get()
    const meta = state.sessions.find(it => it.session_id === sessionId)
    const botId = meta?.bot_id ?? state.selectedBotId ?? DEFAULT_BOT_ID
    const projectId = meta?.project_id !== undefined ? meta.project_id : state.activeProjectId
    const res = await rollbackSessionApi(sessionId, { message_index: messageIndex, scope })
    if (scope === 'conversation' || scope === 'both') {
      const restored: LiveMessage[] = res.messages.map((m, idx) => ({
        id: m.msg_id ?? `${sessionId}-${idx}`,
        kind: m.role === 'user' ? 'user' : 'bot',
        botId: m.role === 'assistant' ? botId : undefined,
        text: m.content,
        isSteer: !!m.is_steer,
        msgId: m.msg_id ?? `${sessionId}-${idx}`,
        gitCommit: m.git_commit ?? null,
        turnConfig: m.turn_config ?? null,
        compactMeta: m.compact_meta ?? null,
        time: nowTime(),
      }))
      set(s => {
        const nextQ = { ...s.queuesBySession }
        delete nextQ[sessionId]
        return {
          loadedSessions: { ...s.loadedSessions, [sessionId]: true },
          messages: { ...s.messages, [sessionId]: restored },
          queuesBySession: nextQ,
          contextUsageBySession: {
            ...s.contextUsageBySession,
            [sessionId]: estimateLocalContextMetrics(restored, s.selectedModel),
          },
        }
      })
      void get().loadSessions()
    }
    if ((scope === 'code' || scope === 'both') && projectId) {
      void get().loadProjectWorktrees(projectId)
    }
    return res.restored_text
  },

  rerunFromMessage: async (sessionId, messageIndex) => {
    const state = get()
    const meta = state.sessions.find(it => it.session_id === sessionId)
    const botId = meta?.bot_id ?? (state.activeSessionId === sessionId ? state.selectedBotId : DEFAULT_BOT_ID)
    const projectId = meta?.project_id !== undefined
      ? meta.project_id
      : (state.activeSessionId === sessionId ? state.activeProjectId : null)
    if (get().controllers[botId]) return

    const res = await rollbackSessionApi(sessionId, {
      message_index: messageIndex,
      scope: 'conversation',
    })
    const restored: LiveMessage[] = res.messages.map((m, idx) => ({
      id: m.msg_id ?? `${sessionId}-${idx}`,
      kind: m.role === 'user' ? 'user' : 'bot',
      botId: m.role === 'assistant' ? botId : undefined,
      text: m.content,
      isSteer: !!m.is_steer,
      msgId: m.msg_id ?? `${sessionId}-${idx}`,
      gitCommit: m.git_commit ?? null,
      turnConfig: m.turn_config ?? null,
      time: nowTime(),
    }))
    set(s => {
      const nextQ = { ...s.queuesBySession }
      delete nextQ[sessionId]
      return {
        loadedSessions: { ...s.loadedSessions, [sessionId]: true },
        messages: { ...s.messages, [sessionId]: restored },
        queuesBySession: nextQ,
      }
    })
    void get().loadSessions()

    const cfg = res.restored_turn_config as Record<string, unknown> | null | undefined
    const lockedConfig: LockedQueueConfig | undefined = cfg
      ? {
          model: typeof cfg.model === 'string' ? cfg.model : null,
          channel: (cfg.channel === 'local_cli' || cfg.channel === 'api' ? cfg.channel : null) as QuotaChannel | null,
          cli_agent: typeof cfg.cli_agent === 'string' ? cfg.cli_agent : null,
          reasoning_effort: (typeof cfg.reasoning_effort === 'string' ? cfg.reasoning_effort : null) as ReasoningEffort | null,
        }
      : undefined
    if (res.restored_text.trim()) {
      void get().sendMessage(res.restored_text, {
        lockedConfig,
        targetSessionId: sessionId,
        targetBotId: botId,
        targetProjectId: projectId,
      })
    }
  },

  messages: {},
  phase: {},
  toolDetail: {},
  controllers: {},

  permissionMode: 'accept_edits',
  permissionOverridden: false,
  setPermissionMode: (mode) => set({ permissionMode: mode, permissionOverridden: true }),
  contextUsageBySession: {},
  compactingBySession: {},
  resolvingProposalIds: {},
  queuesBySession: {},
  activeSessionByRun: {},
  abortReasonByBot: {},
  p1SessionsByScope: initialP1SessionsByScope,

  getOrCreateP1SessionId: (params) => {
    const scopeKey = buildP1SessionScopeKey(params)
    const existing = get().p1SessionsByScope[scopeKey]
    if (existing) return existing
    const nextId = generateP1SessionId(
      params.workspaceMode,
      params.workspaceMode === 'studio' ? params.projectId : params.botId,
    )
    const nextMap = { ...get().p1SessionsByScope, [scopeKey]: nextId }
    persistP1Sessions(nextMap)
    set({ p1SessionsByScope: nextMap })
    return nextId
  },

  resetP1SessionId: (params) => {
    const scopeKey = buildP1SessionScopeKey(params)
    const nextId = generateP1SessionId(
      params.workspaceMode,
      params.workspaceMode === 'studio' ? params.projectId : params.botId,
    )
    const nextMap = { ...get().p1SessionsByScope, [scopeKey]: nextId }
    persistP1Sessions(nextMap)
    set(s => ({
      p1SessionsByScope: nextMap,
      loadedSessions: { ...s.loadedSessions, [nextId]: true },
      messages: { ...s.messages, [nextId]: [] },
    }))
    return nextId
  },

  selectP1SessionId: (params) => {
    const cleanSessionId = params.sessionId.trim()
    if (!cleanSessionId) return
    const scopeKey = buildP1SessionScopeKey(params)
    const nextMap = { ...get().p1SessionsByScope, [scopeKey]: cleanSessionId }
    persistP1Sessions(nextMap)
    set({ p1SessionsByScope: nextMap })
    void get().loadSessionMessages(cleanSessionId, params.botId ?? undefined)
  },

  loadSessionQueue: async (sessionId) => {
    try {
      const q = await fetchSessionQueue(sessionId)
      set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: q } }))
    } catch {}
  },

  enqueueMessage: async (content, mode = 'queue') => {
    const cleaned = content.trim()
    const {
      selectedBotId: botId,
      activeSessionId: sessionId,
      activeProjectId,
      selectedModel: baseSelectedModel,
      chatMode,
      controllers,
      sessionOverrideBySession,
    } = get()
    if (!cleaned || chatMode !== 'single') return

    // 发送瞬间锁定模型、通道、CLI 代理与推理强度，后续切换输入框不影响已排队项
    const sessionOverride = sessionOverrideBySession[sessionId]
    const botState = useBotStore.getState()
    const botRec =
      (activeProjectId ? botState.projectBotsByProject[activeProjectId]?.find(b => b.id === botId) : undefined)
      ?? botState.bots.find(b => b.id === botId)
    const botIsCli = !!botRec?.cli_agent
    const channelOverride = sessionOverride?.channel ?? null
    const effectiveChannel: QuotaChannel = channelOverride ?? (botIsCli ? 'local_cli' : 'api')
    const cliAgentOverride = effectiveChannel === 'local_cli'
      ? (sessionOverride?.cliAgent ?? botRec?.cli_agent ?? null)
      : null
    const reasoningEffort = sessionOverride?.reasoningEffort ?? null
    let lockedModel = baseSelectedModel
    if (sessionOverride?.modelId !== undefined && sessionOverride.modelId !== null) {
      lockedModel = sessionOverride.modelId
    } else if (channelOverride && channelOverride !== (botIsCli ? 'local_cli' : 'api')) {
      lockedModel = null
    }

    const res = await enqueueSessionItem(sessionId, {
      content: cleaned,
      model: lockedModel,
      channel: effectiveChannel,
      cli_agent: cliAgentOverride,
      reasoning_effort: reasoningEffort,
      mode,
    })
    set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: res.queue } }))

    if (mode === 'jump') {
      if (controllers[botId]) {
        get().stopStream(botId, 'jump')
      }
      const deq = await dequeueSessionItem(sessionId)
      set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: deq.queue } }))
      if (deq.item) {
        void get().sendMessage(deq.item.content, {
          lockedConfig: {
            model: deq.item.model ?? null,
            channel: deq.item.channel ?? null,
            cli_agent: deq.item.cli_agent ?? null,
            reasoning_effort: deq.item.reasoning_effort ?? null,
          },
          isSteer: false,
          targetSessionId: sessionId,
          targetBotId: botId,
          targetProjectId: activeProjectId,
        })
      }
      return
    }

    if (!controllers[botId] && !res.queue.paused) {
      void get().drainSessionQueue(sessionId)
    }
  },

  steerQueueItem: async (sessionId, itemId) => {
    const res = await actionSessionQueueItem(sessionId, itemId, { action: 'steer' })
    set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: res.queue } }))
  },

  jumpQueueItem: async (sessionId, itemId) => {
    const state = get()
    const meta = state.sessions.find(it => it.session_id === sessionId)
    const botId = meta?.bot_id ?? (state.activeSessionId === sessionId ? state.selectedBotId : DEFAULT_BOT_ID)
    const projectId = meta?.project_id !== undefined
      ? meta.project_id
      : (state.activeSessionId === sessionId ? state.activeProjectId : null)

    const res = await actionSessionQueueItem(sessionId, itemId, { action: 'jump' })
    set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: res.queue } }))

    if (get().controllers[botId]) {
      get().stopStream(botId, 'jump')
    }
    const deq = await dequeueSessionItem(sessionId)
    set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: deq.queue } }))
    if (deq.item) {
      void get().sendMessage(deq.item.content, {
        lockedConfig: {
          model: deq.item.model ?? null,
          channel: deq.item.channel ?? null,
          cli_agent: deq.item.cli_agent ?? null,
          reasoning_effort: deq.item.reasoning_effort ?? null,
        },
        isSteer: false,
        targetSessionId: sessionId,
        targetBotId: botId,
        targetProjectId: projectId,
      })
    }
  },

  recallQueueItem: async (sessionId, itemId) => {
    const res = await actionSessionQueueItem(sessionId, itemId, { action: 'recall' })
    set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: res.queue } }))
    return res.item?.content ?? null
  },

  moveQueueItem: async (sessionId, itemId, targetIndex) => {
    const res = await actionSessionQueueItem(sessionId, itemId, {
      action: 'move',
      target_index: targetIndex,
    })
    set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: res.queue } }))
  },

  resumeQueue: async (sessionId) => {
    const res = await resumeSessionQueue(sessionId, 'resume')
    set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: res.queue } }))
    await get().drainSessionQueue(sessionId)
  },

  discardQueue: async (sessionId) => {
    const res = await resumeSessionQueue(sessionId, 'discard')
    set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: res.queue } }))
    return res.discarded_items.map(it => it.content)
  },

  drainSessionQueue: async (sessionId) => {
    const state = get()
    const meta = state.sessions.find(it => it.session_id === sessionId)
    const botId = meta?.bot_id ?? (state.activeSessionId === sessionId ? state.selectedBotId : DEFAULT_BOT_ID)
    const projectId = meta?.project_id !== undefined
      ? meta.project_id
      : (state.activeSessionId === sessionId ? state.activeProjectId : null)

    if (state.controllers[botId]) return
    const cachedQ = state.queuesBySession[sessionId]
    if (cachedQ?.paused) return

    const deq = await dequeueSessionItem(sessionId)
    set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: deq.queue } }))
    if (!deq.item) return

    void get().sendMessage(deq.item.content, {
      lockedConfig: {
        model: deq.item.model ?? null,
        channel: deq.item.channel ?? null,
        cli_agent: deq.item.cli_agent ?? null,
        reasoning_effort: deq.item.reasoning_effort ?? null,
      },
      isSteer: deq.item.mode === 'steer',
      targetSessionId: sessionId,
      targetBotId: botId,
      targetProjectId: projectId,
    })
  },

  resolveBotProposal: async (proposalId, action, selectedItemIds) => {
    if (get().resolvingProposalIds[proposalId]) return
    set(s => ({ resolvingProposalIds: { ...s.resolvingProposalIds, [proposalId]: true } }))
    try {
      const res = await resolveBotProposalApi(proposalId, {
        action,
        selected_item_ids: selectedItemIds,
        auto_dispatch: true,
      })
      set(s => {
        const nextMessages: Record<string, LiveMessage[]> = {}
        for (const [sid, list] of Object.entries(s.messages)) {
          nextMessages[sid] = list.map(m =>
            m.kind === 'bot_proposal' && m.proposal?.proposal_id === proposalId
              ? { ...m, proposal: res.proposal }
              : m,
          )
        }
        return { messages: nextMessages }
      })
      if (action === 'confirm') {
        void useBotStore.getState().loadBots()
        void get().loadSessions()
      }
      void useInboxStore.getState().loadInbox()
    } catch (err) {
      const msg = (err as Error).message || '建助手提案处理失败'
      set(s => {
        const nextMessages: Record<string, LiveMessage[]> = {}
        for (const [sid, list] of Object.entries(s.messages)) {
          nextMessages[sid] = list.map(m =>
            m.kind === 'bot_proposal' && m.proposal?.proposal_id === proposalId && m.proposal
              ? { ...m, proposal: { ...m.proposal, error_message: msg } }
              : m,
          )
        }
        return { messages: nextMessages }
      })
    } finally {
      set(s => {
        const next = { ...s.resolvingProposalIds }
        delete next[proposalId]
        return { resolvingProposalIds: next }
      })
    }
  },

  resolveApproval: async (approvalId, decision, scope = 'once') => {
    // 乐观更新单聊与群聊卡片状态，防止重复点击
    set(s => {
      const next: Record<string, LiveMessage[]> = {}
      for (const [sid, list] of Object.entries(s.messages)) {
        next[sid] = list.map(m =>
          m.kind === 'approval' && m.approvalId === approvalId
            ? { ...m, approvalStatus: decision, approvalScope: decision === 'approved' ? scope : 'once' }
            : m,
        )
      }
      const nextGroups: Record<string, LiveMessage[]> = {}
      for (const [gid, list] of Object.entries(s.groupMessages)) {
        nextGroups[gid] = list.map(m =>
          m.kind === 'approval' && m.approvalId === approvalId
            ? { ...m, approvalStatus: decision, approvalScope: decision === 'approved' ? scope : 'once' }
            : m,
        )
      }
      return { messages: next, groupMessages: nextGroups }
    })
    try {
      await resolveApprovalApi(approvalId, decision, '', scope)
      void useInboxStore.getState().loadInbox()
    } catch {
      // 网络失败时由后端超时或用户重试兜底
    }
  },

  compactSession: async (sessionId, reason = 'manual') => {
    const state = get()
    if (state.compactingBySession[sessionId]) return null
    const meta = state.sessions.find(it => it.session_id === sessionId)
    const botId = meta?.bot_id ?? (state.activeSessionId === sessionId ? state.selectedBotId : DEFAULT_BOT_ID)
    const effModel = state.sessionOverrideBySession[sessionId]?.modelId ?? state.selectedModel ?? null

    set(s => ({ compactingBySession: { ...s.compactingBySession, [sessionId]: true } }))
    try {
      const res = await compactSessionApi(sessionId, {
        keep_recent: 4,
        reason,
        model_id: effModel,
      })
      const restored: LiveMessage[] = res.messages.map((m, idx) => ({
        id: m.msg_id ?? `${sessionId}-cmp-${Date.now().toString(36)}-${idx}`,
        kind: m.role === 'user' ? 'user' : 'bot',
        botId: m.role === 'assistant' ? botId : undefined,
        text: m.content,
        isSteer: !!m.is_steer,
        msgId: m.msg_id ?? `${sessionId}-cmp-${idx}`,
        gitCommit: m.git_commit ?? null,
        turnConfig: m.turn_config ?? null,
        compactMeta: m.compact_meta ?? null,
        time: nowTime(),
      }))
      set(s => ({
        loadedSessions: { ...s.loadedSessions, [sessionId]: true },
        messages: { ...s.messages, [sessionId]: restored },
        contextUsageBySession: {
          ...s.contextUsageBySession,
          [sessionId]: {
            usedTokens: res.context_used_tokens,
            limitTokens: res.context_limit_tokens,
            cacheReadTokens: s.contextUsageBySession[sessionId]?.cacheReadTokens ?? 0,
            cacheWriteTokens: s.contextUsageBySession[sessionId]?.cacheWriteTokens ?? 0,
            uncachedInputTokens: res.context_used_tokens,
            isEstimated: false,
          },
        },
      }))
      void get().loadSessions()
      return res
    } catch {
      return null
    } finally {
      set(s => ({ compactingBySession: { ...s.compactingBySession, [sessionId]: false } }))
    }
  },

  sendMessage: async (question, options) => {
    const {
      selectedBotId: activeBotId,
      activeSessionId: curActiveSessionId,
      activeProjectId: curActiveProjectId,
      selectedModel: baseSelectedModel,
      permissionMode,
      chatMode,
      controllers,
      sessionOverrideBySession,
    } = get()
    const explicitWorkspaceMode: P1WorkspaceMode | null =
      options?.workspaceMode === 'flow' || options?.workspaceMode === 'studio'
        ? options.workspaceMode
        : null
    const isExplicitP1 = explicitWorkspaceMode !== null

    const activeProjectId = explicitWorkspaceMode === 'flow'
      ? null
      : (options?.targetProjectId !== undefined ? options.targetProjectId : curActiveProjectId)

    const useDefaultManager = explicitWorkspaceMode === 'studio'
      && (options?.useDefaultManager === true || options?.targetBotId === null)
    const resolvedBotId = useDefaultManager
      ? null
      : (options?.targetBotId ?? activeBotId)
    // Run-key isolates per-bot concurrency across Flow / Studio / Project / default_manager_bot / P0
    const runBotKey = isExplicitP1
      ? buildP1SessionScopeKey({
          workspaceMode: explicitWorkspaceMode,
          projectId: activeProjectId,
          botId: resolvedBotId,
        })
      : (resolvedBotId ?? activeBotId)

    const sessionId = options?.targetSessionId
      ?? (isExplicitP1
        ? get().getOrCreateP1SessionId({
            workspaceMode: explicitWorkspaceMode,
            projectId: activeProjectId,
            botId: resolvedBotId,
          })
        : curActiveSessionId)

    if (!question.trim() || (!options?.targetSessionId && !isExplicitP1 && chatMode !== 'single') || controllers[runBotKey]) return

    if (!isExplicitP1 && /^\/compact(\s+.*)?$/i.test(question.trim())) {
      await get().compactSession(sessionId, 'manual')
      return
    }

    // P0-1 v1.1 L3 & B2-1：若从队列唤醒则使用入队瞬间锁定的配置；否则快照当前会话配置
    const sessionOverride = sessionOverrideBySession[sessionId]
    const botState = useBotStore.getState()
    const botRec = resolvedBotId
      ? ((activeProjectId ? botState.projectBotsByProject[activeProjectId]?.find(b => b.id === resolvedBotId) : undefined)
        ?? botState.bots.find(b => b.id === resolvedBotId))
      : undefined
    const botIsCli = !!botRec?.cli_agent
    const projRec = activeProjectId ? get().projects.find(p => p.id === activeProjectId) : undefined
    const effectiveSinglePermission: P1ChatPermissionMode = options?.permissionMode
      ?? (activeProjectId
        ? (get().permissionOverridden ? permissionMode : (projRec?.permission_level ?? permissionMode))
        : 'ask')
    let selectedModel = baseSelectedModel
    let channelOverride = sessionOverride?.channel ?? null
    let cliAgentOverride = channelOverride === 'local_cli' ? (sessionOverride?.cliAgent ?? null) : null
    let reasoningEffort = sessionOverride?.reasoningEffort ?? null

    if (options?.lockedConfig) {
      selectedModel = options.lockedConfig.model
      channelOverride = options.lockedConfig.channel
      cliAgentOverride = channelOverride === 'local_cli' ? (options.lockedConfig.cli_agent ?? null) : null
      reasoningEffort = options.lockedConfig.reasoning_effort
    } else {
      if (sessionOverride?.modelId !== undefined && sessionOverride.modelId !== null) {
        selectedModel = sessionOverride.modelId
      } else if (channelOverride && channelOverride !== (botIsCli ? 'local_cli' : 'api')) {
        selectedModel = null
      }
    }

    const userMsg: LiveMessage = {
      id: makeId(),
      kind: 'user',
      text: question,
      isSteer: !!options?.isSteer,
      time: nowTime(),
    }
    const botMsg: LiveMessage = {
      id: makeId(),
      kind: 'bot',
      botId: resolvedBotId ?? undefined,
      text: '',
      isStreaming: true,
      time: nowTime(),
    }
    const ctrl = new AbortController()
    let hadDone = false
    let hadError = false
    set(s => ({
      loadedSessions: { ...s.loadedSessions, [sessionId]: true },
      messages: { ...s.messages, [sessionId]: [...(s.messages[sessionId] ?? []), userMsg, botMsg] },
      phase: { ...s.phase, [runBotKey]: 'thinking' },
      toolDetail: { ...s.toolDetail, [runBotKey]: '' },
      controllers: { ...s.controllers, [runBotKey]: ctrl },
      activeSessionByRun: { ...s.activeSessionByRun, [runBotKey]: sessionId },
      abortReasonByBot: { ...s.abortReasonByBot, [runBotKey]: undefined },
    }))

    function updateRun(update: (s: ChatStreamState) => Partial<ChatStreamState>) {
      set(s => s.controllers[runBotKey] === ctrl && !ctrl.signal.aborted ? update(s) : s)
    }

    function updateMessage(s: ChatStreamState, update: (m: LiveMessage) => LiveMessage) {
      const list = s.messages[sessionId] ?? []
      return { ...s.messages, [sessionId]: list.map(m => m.id === botMsg.id ? update(m) : m) }
    }

    function finish(patch: Partial<LiveMessage>) {
      updateRun(s => ({
        messages: updateMessage(s, m => ({ ...m, ...patch, isStreaming: false })),
        phase: { ...s.phase, [runBotKey]: patch.error ? 'error' : 'idle' },
        toolDetail: { ...s.toolDetail, [runBotKey]: '' },
        controllers: { ...s.controllers, [runBotKey]: null },
      }))
    }

    const activeSessMeta = get().sessions.find(it => it.session_id === sessionId)
    const wtChoice = !isExplicitP1 && !activeSessMeta?.worktree_path && activeProjectId
      ? get().worktreeChoiceBySession[sessionId]
      : undefined

    const streamRequest: ChatStreamRequest = isExplicitP1
      ? sanitizeP1ChatStreamRequest({
          question,
          session_id: sessionId,
          workspace_mode: explicitWorkspaceMode,
          bot_id: resolvedBotId ?? undefined,
          project_id: explicitWorkspaceMode === 'studio' ? activeProjectId : undefined,
          permission_mode: effectiveSinglePermission,
          mode: 'single',
          model_id: selectedModel,
          channel_override: channelOverride === 'api' ? 'api' : null,
          reasoning_effort: reasoningEffort,
          is_steer: !!options?.isSteer,
        })
      : {
          question,
          session_id: sessionId,
          bot_id: resolvedBotId ?? activeBotId,
          project_id: activeProjectId ?? undefined,
          // Keep workspace_mode omitted in legacy P0 chat to guarantee 100% zero regression
          permission_mode: effectiveSinglePermission,
          mode: 'single',
          model_id: selectedModel,
          channel_override: channelOverride,
          cli_agent_override: cliAgentOverride,
          reasoning_effort: reasoningEffort,
          is_steer: !!options?.isSteer,
          worktree_mode: wtChoice?.mode ?? null,
          worktree_path: wtChoice?.mode === 'existing' ? (wtChoice.path ?? null) : null,
          worktree_branch: wtChoice?.mode === 'new' ? (wtChoice.branch ?? null) : null,
          // P1：不从前端硬编码人设，交由后端读取 data/bots/{bot_id}/SOUL.md + MEMORY.md
          system_prompt: null,
        }

    await streamChat(
      streamRequest,
      {
        onStatus: e => updateRun(s => ({
          phase: { ...s.phase, [runBotKey]: e.phase },
          toolDetail: { ...s.toolDetail, [runBotKey]: e.phase === 'tool_running' ? e.detail ?? '' : '' },
          ...(e.bot_id ? { messages: updateMessage(s, m => (m.botId ? m : { ...m, botId: e.bot_id ?? undefined })) } : {}),
        })),
        onDelta: e => updateRun(s => ({
          phase: { ...s.phase, [runBotKey]: 'responding' },
          messages: updateMessage(s, m => ({
            ...m,
            botId: m.botId ?? e.bot_id ?? undefined,
            text: m.text + e.text,
          })),
        })),
        onTrace: e => {
          updateRun(s => ({
            messages: updateMessage(s, m => ({
              ...m,
              botId: m.botId ?? e.bot_id ?? undefined,
              traceSteps: [...(m.traceSteps ?? []), toTraceStep(e.item)],
            })),
          }))
          if (activeProjectId) get().bumpStudioMonitorTick()
        },
        onApprovalRequired: e => {
          updateRun(s => {
            const card: LiveMessage = {
              id: `apr-${e.approval_id}`,
              kind: 'approval',
              botId: e.bot_id ?? resolvedBotId ?? activeBotId,
              text: '',
              time: nowTime(),
              approvalId: e.approval_id,
              approvalTool: e.tool,
              approvalArgs: e.args,
              approvalRisk: e.risk,
              approvalSummary: e.summary,
              approvalStatus: 'pending',
            }
            // 插在当前流式气泡之前，方便用户在回答继续前直观审批
            const list = s.messages[sessionId] ?? []
            const idx = list.findIndex(m => m.id === botMsg.id)
            const updated = idx >= 0
              ? [...list.slice(0, idx), card, ...list.slice(idx)]
              : [...list, card]
            return {
              phase: { ...s.phase, [runBotKey]: 'tool_running' },
              toolDetail: { ...s.toolDetail, [runBotKey]: `等待审批 · ${e.tool}` },
              messages: { ...s.messages, [sessionId]: updated },
            }
          })
          void useInboxStore.getState().loadInbox()
        },
        onApprovalResolved: e => {
          updateRun(s => ({
            messages: {
              ...s.messages,
              [sessionId]: (s.messages[sessionId] ?? []).map(m =>
                m.kind === 'approval' && m.approvalId === e.approval_id
                  ? { ...m, approvalStatus: e.decision }
                  : m,
              ),
            },
          }))
          void useInboxStore.getState().loadInbox()
        },
        onInboxCreated: () => {
          void useInboxStore.getState().loadInbox()
        },
        onBotProposal: e => {
          updateRun(s => {
            const list = s.messages[sessionId] ?? []
            const card: LiveMessage = {
              id: `prop-${e.proposal.proposal_id}`,
              kind: 'bot_proposal',
              botId: e.bot_id ?? resolvedBotId ?? activeBotId,
              text: e.proposal.title,
              time: nowTime(),
              proposal: e.proposal,
            }
            const already = list.some(m => m.kind === 'bot_proposal' && m.proposal?.proposal_id === e.proposal.proposal_id)
            if (already) {
              return {
                messages: {
                  ...s.messages,
                  [sessionId]: list.map(m =>
                    m.kind === 'bot_proposal' && m.proposal?.proposal_id === e.proposal.proposal_id
                      ? card
                      : m,
                  ),
                },
              }
            }
            const idx = list.findIndex(m => m.id === botMsg.id)
            const updated = idx >= 0
              ? [...list.slice(0, idx), card, ...list.slice(idx)]
              : [...list, card]
            return { messages: { ...s.messages, [sessionId]: updated } }
          })
          void useInboxStore.getState().loadInbox()
        },
        onTaskDispatched: e => {
          updateRun(s => {
            const list = s.messages[sessionId] ?? []
            const card: LiveMessage = {
              id: `disp-${e.item_id}`,
              kind: 'task_dispatch',
              botId: e.bot_id,
              text: e.title,
              time: nowTime(),
              dispatchedTask: e,
            }
            if (list.some(m => m.id === card.id)) return {}
            return { messages: { ...s.messages, [sessionId]: [...list, card] } }
          })
          void get().loadSessions()
          void useInboxStore.getState().loadInbox()
        },
        onSteerApplied: e => {
          updateRun(s => {
            const list = s.messages[sessionId] ?? []
            const steerId = `steer-${e.item_id}`
            if (list.some(m => m.id === steerId)) return {}
            const steerBubble: LiveMessage = {
              id: steerId,
              kind: 'user',
              text: e.content,
              isSteer: true,
              time: nowTime(),
            }
            const idx = list.findIndex(m => m.id === botMsg.id)
            const updated = idx >= 0
              ? [...list.slice(0, idx), steerBubble, ...list.slice(idx)]
              : [...list, steerBubble]
            return { messages: { ...s.messages, [sessionId]: updated } }
          })
          void get().loadSessionQueue(sessionId)
        },
        onHttpError: p1Err => {
          // Pre-stream HTTP non-2xx JSON error (top-level { code, message })
          hadError = true
          if (p1Err.status === 503 || p1Err.code === 'storage_not_configured') {
            useP1WorkspaceStore.getState().setStorageError(p1Err.userHint)
          }
          finish({
            error: {
              message: p1Err.userHint,
              retryable: p1Err.retryable,
              code: p1Err.code,
              source: 'http',
              httpStatus: p1Err.status,
            },
          })
          if (!isExplicitP1) {
            void useInboxStore.getState().loadInbox()
          }
          if (activeProjectId) get().bumpStudioMonitorTick()
        },
        onDone: e => {
          hadDone = true
          finish({
            botId: e.bot_id ?? resolvedBotId ?? undefined,
            text: e.answer,
            ...(e.trace?.length ? { traceSteps: e.trace.map(toTraceStep) } : {}),
          })
          if (typeof e.context_used_tokens === 'number' && typeof e.context_limit_tokens === 'number') {
            const limitTok = Math.max(1, e.context_limit_tokens)
            const usedTok = Math.max(0, e.context_used_tokens)
            const metrics: SessionContextMetrics = {
              usedTokens: usedTok,
              limitTokens: limitTok,
              cacheReadTokens: Math.max(0, e.cache_read_tokens ?? 0),
              cacheWriteTokens: Math.max(0, e.cache_write_tokens ?? 0),
              uncachedInputTokens: Math.max(0, e.uncached_input_tokens ?? usedTok),
              isEstimated: false,
            }
            set(s => ({
              contextUsageBySession: { ...s.contextUsageBySession, [sessionId]: metrics },
            }))
            if (!isExplicitP1 && usedTok / limitTok >= 0.9 && !get().compactingBySession[sessionId]) {
              void get().compactSession(sessionId, 'auto')
            }
          } else {
            const latestMsgs = get().messages[sessionId] ?? []
            const est = estimateLocalContextMetrics(latestMsgs, selectedModel)
            set(s => ({
              contextUsageBySession: { ...s.contextUsageBySession, [sessionId]: est },
            }))
          }
          if (!isExplicitP1) {
            void get().loadSessions()
            if (activeProjectId && wtChoice?.mode === 'new') {
              void get().loadProjectWorktrees(activeProjectId)
            }
            void useInboxStore.getState().loadInbox()
          }
          if (activeProjectId) get().bumpStudioMonitorTick()
        },
        onError: e => {
          // Post-stream SSE `event: error` (or network/interrupted): preserve displayed deltas and stop loading
          hadError = true
          finish({
            error: {
              message: e.message,
              retryable: !!e.retryable,
              code: e.code,
              source: e.source ?? 'sse',
              httpStatus: e.httpStatus,
            },
          })
          if (!isExplicitP1) {
            void useInboxStore.getState().loadInbox()
          }
          if (activeProjectId) get().bumpStudioMonitorTick()
        },
      },
      ctrl.signal,
    )

    finish({})

    if (!isExplicitP1 && hadDone && !hadError && !ctrl.signal.aborted) {
      void get().drainSessionQueue(sessionId)
    } else if (!isExplicitP1 && hadError) {
      const curQ = get().queuesBySession[sessionId]
      if (curQ && curQ.items.length > 0) {
        const errReason = '上一轮执行出错，已自动暂停后续排队指令以防误消耗额度'
        set(s => ({
          queuesBySession: {
            ...s.queuesBySession,
            [sessionId]: {
              ...curQ,
              paused: true,
              pause_reason: errReason,
              items: curQ.items.map(it => ({ ...it, status: 'paused' as const })),
            },
          },
        }))
        void pauseSessionQueue(sessionId, errReason)
          .then(q => set(s => ({ queuesBySession: { ...s.queuesBySession, [sessionId]: q } })))
          .catch(() => {})
      }
    }
  },

  stopStream: (botId, reason = 'manual') => {
    const id = botId ?? get().selectedBotId
    const stoppedSessionId = get().activeSessionByRun[id]
      ?? (id === get().selectedBotId ? get().activeSessionId : undefined)
      ?? get().activeSessionByBot[id]
      ?? get().activeSessionId
    const controller = get().controllers[id]
    if (!controller) return
    set(s => ({ abortReasonByBot: { ...s.abortReasonByBot, [id]: reason } }))
    controller.abort()
    set(s => ({
      controllers: { ...s.controllers, [id]: null },
      phase: { ...s.phase, [id]: 'idle' },
      toolDetail: { ...s.toolDetail, [id]: '' },
      messages: {
        ...s.messages,
        [stoppedSessionId]: (s.messages[stoppedSessionId] ?? []).map(m => m.isStreaming ? { ...m, isStreaming: false } : m),
      },
    }))
    if (reason === 'manual') {
      const curQ = get().queuesBySession[stoppedSessionId]
      if (curQ && curQ.items.length > 0) {
        const stopReason = '已手动停止当前轮次，后续排队指令已暂停'
        set(s => ({
          queuesBySession: {
            ...s.queuesBySession,
            [stoppedSessionId]: {
              ...curQ,
              paused: true,
              pause_reason: stopReason,
              items: curQ.items.map(it => ({ ...it, status: 'paused' as const })),
            },
          },
        }))
        void pauseSessionQueue(stoppedSessionId, stopReason)
          .then(q => set(s => ({ queuesBySession: { ...s.queuesBySession, [stoppedSessionId]: q } })))
          .catch(() => {})
      }
    }
  },

  retryLastError: async (messageId) => {
    const {
      selectedBotId: botId,
      activeSessionId: sessionId,
      chatMode,
      controllers,
      messages,
      sendMessage,
    } = get()
    if (chatMode !== 'single' || controllers[botId]) return
    const list = messages[sessionId] ?? []
    const failed = list[list.length - 1]
    const question = list[list.length - 2]
    if (failed?.id !== messageId || !failed.error?.retryable || question?.kind !== 'user') return

    set(s => ({ messages: { ...s.messages, [sessionId]: list.slice(0, -2) } }))
    await sendMessage(question.text)
  },
}))

registerApprovalSyncListener((approvalId, decision, scope) => {
  useChatStreamStore.setState(s => {
    const next: Record<string, LiveMessage[]> = {}
    for (const [sid, list] of Object.entries(s.messages)) {
      next[sid] = list.map(m =>
        m.kind === 'approval' && m.approvalId === approvalId
          ? { ...m, approvalStatus: decision, approvalScope: decision === 'approved' ? (scope ?? 'once') : 'once' }
          : m,
      )
    }
    const nextGroups: Record<string, LiveMessage[]> = {}
    for (const [gid, list] of Object.entries(s.groupMessages)) {
      nextGroups[gid] = list.map(m =>
        m.kind === 'approval' && m.approvalId === approvalId
          ? { ...m, approvalStatus: decision, approvalScope: decision === 'approved' ? (scope ?? 'once') : 'once' }
          : m,
      )
    }
    return { messages: next, groupMessages: nextGroups }
  })
})

registerSessionsSyncListener(() => {
  void useChatStreamStore.getState().loadSessions()
})
