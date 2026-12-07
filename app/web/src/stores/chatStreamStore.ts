import { create } from 'zustand'
import type {
  LiveMessage,
  LiveTraceStep,
  ModelItem,
  SessionSummary,
  TraceItem,
} from '../types/api'
import {
  deleteSessionApi,
  fetchModels,
  fetchSessionMessages,
  fetchSessions,
  streamChat,
} from '../api/skybotApi'

export type StreamPhase = 'idle' | 'thinking' | 'tool_running' | 'responding' | 'error'
export type ChatMode = 'single' | 'group'
export const DEFAULT_BOT_ID = 'bot'

const STORAGE_ACTIVE_BOT = 'skybot.active_bot'
const STORAGE_ACTIVE_SESSIONS = 'skybot.active_sessions'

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
  setSelectedModel: (id: string | null) => void
  loadModels: (botId?: string) => Promise<void>

  // 当前单聊 Bot 与多会话状态
  selectedBotId: string
  activeSessionByBot: Record<string, string>
  activeSessionId: string
  sessions: SessionSummary[]
  sessionsLoading: boolean
  loadedSessions: Record<string, boolean>

  chatMode: ChatMode
  openSingleChat: (botId?: string, sessionId?: string) => void
  openGroupDemo: () => void
  loadSessions: () => Promise<void>
  loadSessionMessages: (sessionId: string, botId?: string, force?: boolean) => Promise<void>
  createNewSession: (botId?: string) => string
  deleteSession: (sessionId: string) => Promise<void>

  // 按 sessionId 存储消息，按 botId 存储流式状态与中断器
  messages: Record<string, LiveMessage[]>
  phase: Record<string, StreamPhase>
  toolDetail: Record<string, string>
  controllers: Record<string, AbortController | null>

  sendMessage: (question: string) => Promise<void>
  stopStream: (botId?: string) => void
  retryLastError: (messageId: string) => Promise<void>
}

const initialBotId = loadStoredBotId()
const initialSessionsByBot = loadStoredSessions()
const initialSessionId = initialSessionsByBot[initialBotId] ?? defaultSessionForBot(initialBotId)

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
  sessions: [],
  sessionsLoading: false,
  loadedSessions: {},

  chatMode: 'single',

  openSingleChat: (botId, sessionId) => {
    const state = get()
    const targetBot = botId ?? state.selectedBotId ?? DEFAULT_BOT_ID
    const targetSession = sessionId ?? state.activeSessionByBot[targetBot] ?? defaultSessionForBot(targetBot)
    const nextSessionsByBot = { ...state.activeSessionByBot, [targetBot]: targetSession }
    persistActiveState(targetBot, nextSessionsByBot)

    const cachedModels = state.modelsByBot[targetBot] ?? []
    const cachedSelected = state.selectedModelByBot[targetBot] ?? null
    set({
      selectedBotId: targetBot,
      activeSessionId: targetSession,
      activeSessionByBot: nextSessionsByBot,
      chatMode: 'single',
      models: cachedModels,
      selectedModel: cachedSelected,
    })
    void get().loadModels(targetBot)
    void get().loadSessionMessages(targetSession, targetBot)
  },

  openGroupDemo: () => set({ chatMode: 'group' }),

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
      const detail = await fetchSessionMessages(sessionId)
      const fallbackBot = detail.bot_id ?? botId ?? state.selectedBotId
      const restored: LiveMessage[] = detail.messages.map((m, idx) => ({
        id: `${sessionId}-${idx}`,
        kind: m.role === 'user' ? 'user' : 'bot',
        botId: m.role === 'assistant' ? fallbackBot : undefined,
        text: m.content,
        time: formatIsoTime(detail.updated_at),
      }))
      set(s => ({
        loadedSessions: { ...s.loadedSessions, [sessionId]: true },
        // 若本地已有正在生成的消息则不覆盖
        messages: s.controllers[fallbackBot]
          ? s.messages
          : { ...s.messages, [sessionId]: restored },
      }))
    } catch {
      // 读失败时保持当前消息不变
    }
  },

  createNewSession: (botId) => {
    const targetBot = botId ?? get().selectedBotId ?? DEFAULT_BOT_ID
    const newId = `s-${targetBot}-${Date.now().toString(36)}`
    const nextSessionsByBot = { ...get().activeSessionByBot, [targetBot]: newId }
    persistActiveState(targetBot, nextSessionsByBot)
    set(s => ({
      selectedBotId: targetBot,
      activeSessionId: newId,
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

  deleteSession: async (sessionId) => {
    await deleteSessionApi(sessionId)
    const state = get()
    const nextMessages = { ...state.messages }
    delete nextMessages[sessionId]
    const nextLoaded = { ...state.loadedSessions }
    delete nextLoaded[sessionId]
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
      activeSessionId: nextActiveSession,
      activeSessionByBot: nextSessionsByBot,
    })
    if (remaining.some(item => item.session_id === nextActiveSession)) {
      void get().loadSessionMessages(nextActiveSession, state.selectedBotId)
    }
  },

  messages: {},
  phase: {},
  toolDetail: {},
  controllers: {},

  sendMessage: async (question) => {
    const {
      selectedBotId: botId,
      activeSessionId: sessionId,
      selectedModel,
      chatMode,
      controllers,
    } = get()
    if (!question.trim() || chatMode !== 'single' || controllers[botId]) return

    const userMsg: LiveMessage = { id: makeId(), kind: 'user', text: question, time: nowTime() }
    const botMsg: LiveMessage = { id: makeId(), kind: 'bot', botId, text: '', isStreaming: true, time: nowTime() }
    const ctrl = new AbortController()
    set(s => ({
      loadedSessions: { ...s.loadedSessions, [sessionId]: true },
      messages: { ...s.messages, [sessionId]: [...(s.messages[sessionId] ?? []), userMsg, botMsg] },
      phase: { ...s.phase, [botId]: 'thinking' },
      toolDetail: { ...s.toolDetail, [botId]: '' },
      controllers: { ...s.controllers, [botId]: ctrl },
    }))

    function updateRun(update: (s: ChatStreamState) => Partial<ChatStreamState>) {
      set(s => s.controllers[botId] === ctrl && !ctrl.signal.aborted ? update(s) : s)
    }

    function updateMessage(s: ChatStreamState, update: (m: LiveMessage) => LiveMessage) {
      const list = s.messages[sessionId] ?? []
      return { ...s.messages, [sessionId]: list.map(m => m.id === botMsg.id ? update(m) : m) }
    }

    function finish(patch: Partial<LiveMessage>) {
      updateRun(s => ({
        messages: updateMessage(s, m => ({ ...m, ...patch, isStreaming: false })),
        phase: { ...s.phase, [botId]: patch.error ? 'error' : 'idle' },
        toolDetail: { ...s.toolDetail, [botId]: '' },
        controllers: { ...s.controllers, [botId]: null },
      }))
    }

    await streamChat(
      {
        question,
        session_id: sessionId,
        bot_id: botId,
        mode: 'single',
        model_id: selectedModel,
        // P1：不从前端硬编码人设，交由后端读取 data/bots/{bot_id}/SOUL.md + MEMORY.md
        system_prompt: null,
      },
      {
        onStatus: e => updateRun(s => ({
          phase: { ...s.phase, [botId]: e.phase },
          toolDetail: { ...s.toolDetail, [botId]: e.phase === 'tool_running' ? e.detail ?? '' : '' },
        })),
        onDelta: e => updateRun(s => ({
          phase: { ...s.phase, [botId]: 'responding' },
          messages: updateMessage(s, m => ({ ...m, text: m.text + e.text })),
        })),
        onTrace: e => updateRun(s => ({
          messages: updateMessage(s, m => ({ ...m, traceSteps: [...(m.traceSteps ?? []), toTraceStep(e.item)] })),
        })),
        onDone: e => {
          finish({ text: e.answer, ...(e.trace?.length ? { traceSteps: e.trace.map(toTraceStep) } : {}) })
          void get().loadSessions()
        },
        onError: e => finish({ error: { message: e.message, retryable: !!e.retryable } }),
      },
      ctrl.signal,
    )

    finish({})
  },

  stopStream: (botId) => {
    const id = botId ?? get().selectedBotId
    const sessionId = get().activeSessionByBot[id] ?? get().activeSessionId
    const controller = get().controllers[id]
    if (!controller) return
    controller.abort()
    set(s => ({
      controllers: { ...s.controllers, [id]: null },
      phase: { ...s.phase, [id]: 'idle' },
      toolDetail: { ...s.toolDetail, [id]: '' },
      messages: {
        ...s.messages,
        [sessionId]: (s.messages[sessionId] ?? []).map(m => m.isStreaming ? { ...m, isStreaming: false } : m),
      },
    }))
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
