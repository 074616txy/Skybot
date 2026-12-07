import { create } from 'zustand'
import type { ModelItem, LiveMessage, LiveTraceStep } from '../types/api'
import { fetchModels, streamChat } from '../api/skybotApi'

export type StreamPhase = 'idle' | 'thinking' | 'tool_running' | 'responding'
export type ChatMode = 'single' | 'group'

const BOT_PERSONAS: Record<string, string> = {
  bailong: '你是白珑，团队调度指挥 Bot。负责拆解任务、分配工作、汇总进展，风格简洁有力。',
  juzhi:   '你是橘栀，前端实现 Bot。专注 React/TypeScript 编码与组件实现，重视代码质量。',
  lanxi:   '你是蓝汐，调研检索 Bot。专注信息搜集、知识查询与技术调研，回答精确有据。',
  nuantao: '你是暖桃，文档策划 Bot。负责文档编写、内容规划与 PRD 输出，表达清晰温暖。',
  zili:    '你是紫璃，架构评审 Bot。专注架构设计、代码评审与技术风险识别，思维严谨。',
}

function makeId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
}

function nowTime(): string {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function findLastIdx<T>(arr: T[], pred: (x: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i])) return i
  return -1
}

interface ChatStreamState {
  models: ModelItem[]
  defaultModel: string
  selectedModel: string
  modelsLoading: boolean
  modelsError: boolean
  setSelectedModel: (id: string) => void
  loadModels: () => Promise<void>

  selectedBotId: string
  setSelectedBotId: (id: string) => void

  chatMode: ChatMode
  setChatMode: (mode: ChatMode) => void

  messages: Record<string, LiveMessage[]>
  phase: Record<string, StreamPhase>
  toolDetail: Record<string, string>
  controllers: Record<string, AbortController | null>

  sendMessage: (question: string) => Promise<void>
  stopStream: (botId?: string) => void
  retryLastError: () => Promise<void>
}

export const useChatStreamStore = create<ChatStreamState>((set, get) => ({
  models: [],
  defaultModel: 'default',
  selectedModel: 'auto',
  modelsLoading: false,
  modelsError: false,
  setSelectedModel: (id) => set({ selectedModel: id }),

  loadModels: async () => {
    set({ modelsLoading: true, modelsError: false })
    try {
      const data = await fetchModels()
      set({ models: data.models, defaultModel: data.default, modelsLoading: false })
    } catch {
      set({ modelsLoading: false, modelsError: true })
    }
  },

  selectedBotId: 'bailong',
  setSelectedBotId: (id) => set({ selectedBotId: id }),

  chatMode: 'single',
  setChatMode: (mode) => set({ chatMode: mode }),

  messages: {},
  phase: {},
  toolDetail: {},
  controllers: {},

  sendMessage: async (question) => {
    const botId = get().selectedBotId
    const userMsg: LiveMessage = { id: makeId(), kind: 'user', text: question, time: nowTime() }
    const botMsg: LiveMessage  = { id: makeId(), kind: 'bot', botId, text: '', isStreaming: true, time: nowTime() }
    const ctrl = new AbortController()
    set(s => ({
      messages: { ...s.messages, [botId]: [...(s.messages[botId] ?? []), userMsg, botMsg] },
      phase: { ...s.phase, [botId]: 'thinking' },
      controllers: { ...s.controllers, [botId]: ctrl },
    }))

    const appendDelta = (text: string) => set(s => {
      const list = s.messages[botId] ?? []
      const idx  = findLastIdx(list, m => m.kind === 'bot' && !!m.isStreaming)
      if (idx < 0) return {}
      const updated = list.map((m, i) => i === idx ? { ...m, text: m.text + text } : m)
      return { messages: { ...s.messages, [botId]: updated } }
    })

    const pushTrace = (step: LiveTraceStep) => set(s => {
      const list = s.messages[botId] ?? []
      const idx  = findLastIdx(list, m => m.kind === 'bot' && !!m.isStreaming)
      if (idx < 0) return {}
      const updated = list.map((m, i) => i === idx ? { ...m, traceSteps: [...(m.traceSteps ?? []), step] } : m)
      return { messages: { ...s.messages, [botId]: updated } }
    })

    const finish = (patch: Partial<LiveMessage>) => set(s => {
      const list = s.messages[botId] ?? []
      const idx  = findLastIdx(list, m => m.kind === 'bot' && !!m.isStreaming)
      const updated = idx >= 0
        ? list.map((m, i) => i === idx ? { ...m, ...patch, isStreaming: false } : m)
        : list
      return {
        messages: { ...s.messages, [botId]: updated },
        phase: { ...s.phase, [botId]: 'idle' as StreamPhase },
        controllers: { ...s.controllers, [botId]: null },
      }
    })

    await streamChat(
      {
        question,
        session_id: `skybot-${botId}`,
        bot_id: botId,
        mode: 'single',
        model_id: get().selectedModel === 'auto' ? undefined : get().selectedModel,
        system_prompt: BOT_PERSONAS[botId] ?? null,
      },
      {
        onStatus: e => {
          if (e.phase === 'thinking')
            set(s => ({ phase: { ...s.phase, [botId]: 'thinking' } }))
          else if (e.phase === 'tool_running')
            set(s => ({ phase: { ...s.phase, [botId]: 'tool_running' }, toolDetail: { ...s.toolDetail, [botId]: e.detail ?? '' } }))
          else if (e.phase === 'responding')
            set(s => ({ phase: { ...s.phase, [botId]: 'responding' } }))
        },
        onDelta: e => {
          if (get().phase[botId] !== 'responding')
            set(s => ({ phase: { ...s.phase, [botId]: 'responding' } }))
          appendDelta(e.text)
        },
        onTrace: e => {
          const it = e.item
          const argStr =
            it.type === 'tool_call'   && it.args    ? JSON.stringify(it.args).slice(0, 60)
            : it.type === 'tool_result' && it.content ? String(it.content).slice(0, 60)
            : it.type === 'error'      && it.message  ? String(it.message).slice(0, 60)
            : ''
          pushTrace({ tool: it.name, args: argStr, durMs: it.duration_ms ?? null })
        },
        onDone:  e => finish({ text: e.answer }),
        onError: e => finish({ error: { message: e.message, retryable: !!e.retryable } }),
      },
      ctrl.signal,
    )

    // guard: if aborted before done/error was received, finalize silently
    if ((get().messages[botId] ?? []).some(m => m.isStreaming)) finish({})
  },

  stopStream: (botId) => {
    const id = botId ?? get().selectedBotId
    get().controllers[id]?.abort()
    set(s => ({
      controllers: { ...s.controllers, [id]: null },
      phase: { ...s.phase, [id]: 'idle' },
      messages: {
        ...s.messages,
        [id]: (s.messages[id] ?? []).map(m => m.isStreaming ? { ...m, isStreaming: false } : m),
      },
    }))
  },

  retryLastError: async () => {
    const botId = get().selectedBotId
    const list  = get().messages[botId] ?? []
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].kind === 'user') {
        const q = list[i].text
        set(s => ({ messages: { ...s.messages, [botId]: s.messages[botId].slice(0, i) } }))
        await get().sendMessage(q)
        return
      }
    }
  },
}))
