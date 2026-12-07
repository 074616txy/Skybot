import { create } from 'zustand'
import type { ModelItem, LiveMessage, LiveTraceStep, TraceItem } from '../types/api'
import { fetchModels, streamChat } from '../api/skybotApi'

export type StreamPhase = 'idle' | 'thinking' | 'tool_running' | 'responding' | 'error'
export type ChatMode = 'single' | 'group'
export const DEFAULT_BOT_ID = 'bailong'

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

function toTraceStep(item: TraceItem): LiveTraceStep {
  const args = item.type === 'tool_call' ? JSON.stringify(item.args ?? {})
    : item.type === 'tool_result' ? item.content ?? ''
    : item.message ?? ''
  return { tool: item.name, args: args.slice(0, 60), durMs: item.duration_ms ?? null }
}

interface ChatStreamState {
  models: ModelItem[]
  defaultModel: string
  selectedModel: string | null
  modelsLoading: boolean
  modelsError: boolean
  setSelectedModel: (id: string | null) => void
  loadModels: () => Promise<void>

  selectedBotId: string
  openSingleChat: (id?: string) => void

  chatMode: ChatMode
  openGroupDemo: () => void

  messages: Record<string, LiveMessage[]>
  phase: Record<string, StreamPhase>
  toolDetail: Record<string, string>
  controllers: Record<string, AbortController | null>

  sendMessage: (question: string) => Promise<void>
  stopStream: (botId?: string) => void
  retryLastError: (messageId: string) => Promise<void>
}

export const useChatStreamStore = create<ChatStreamState>((set, get) => ({
  models: [],
  defaultModel: 'default',
  selectedModel: null,
  modelsLoading: false,
  modelsError: false,
  setSelectedModel: (id) => set({ selectedModel: id }),

  loadModels: async () => {
    if (get().modelsLoading) return
    set({ modelsLoading: true, modelsError: false })
    try {
      const data = await fetchModels()
      set(s => ({
        models: data.models,
        defaultModel: data.default,
        selectedModel: data.models.some(model => model.id === s.selectedModel) ? s.selectedModel : null,
        modelsLoading: false,
      }))
    } catch {
      set({ modelsLoading: false, modelsError: true })
    }
  },

  selectedBotId: DEFAULT_BOT_ID,
  openSingleChat: (id = DEFAULT_BOT_ID) => set({ selectedBotId: id, chatMode: 'single' }),

  chatMode: 'single',
  openGroupDemo: () => set({ chatMode: 'group' }),

  messages: {},
  phase: {},
  toolDetail: {},
  controllers: {},

  sendMessage: async (question) => {
    const { selectedBotId: botId, selectedModel, chatMode, controllers } = get()
    if (!question.trim() || chatMode !== 'single' || controllers[botId]) return

    const userMsg: LiveMessage = { id: makeId(), kind: 'user', text: question, time: nowTime() }
    const botMsg: LiveMessage  = { id: makeId(), kind: 'bot', botId, text: '', isStreaming: true, time: nowTime() }
    const ctrl = new AbortController()
    set(s => ({
      messages: { ...s.messages, [botId]: [...(s.messages[botId] ?? []), userMsg, botMsg] },
      phase: { ...s.phase, [botId]: 'thinking' },
      toolDetail: { ...s.toolDetail, [botId]: '' },
      controllers: { ...s.controllers, [botId]: ctrl },
    }))

    function updateRun(update: (s: ChatStreamState) => Partial<ChatStreamState>) {
      set(s => s.controllers[botId] === ctrl && !ctrl.signal.aborted ? update(s) : s)
    }

    function updateMessage(s: ChatStreamState, update: (m: LiveMessage) => LiveMessage) {
      return { ...s.messages, [botId]: s.messages[botId].map(m => m.id === botMsg.id ? update(m) : m) }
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
        session_id: `skybot-${botId}`,
        bot_id: botId,
        mode: 'single',
        model_id: selectedModel,
        system_prompt: BOT_PERSONAS[botId] ?? null,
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
        onDone: e => finish({ text: e.answer, ...(e.trace?.length ? { traceSteps: e.trace.map(toTraceStep) } : {}) }),
        onError: e => finish({ error: { message: e.message, retryable: !!e.retryable } }),
      },
      ctrl.signal,
    )

    finish({})
  },

  stopStream: (botId) => {
    const id = botId ?? get().selectedBotId
    const controller = get().controllers[id]
    if (!controller) return
    controller.abort()
    set(s => ({
      controllers: { ...s.controllers, [id]: null },
      phase: { ...s.phase, [id]: 'idle' },
      toolDetail: { ...s.toolDetail, [id]: '' },
      messages: {
        ...s.messages,
        [id]: (s.messages[id] ?? []).map(m => m.isStreaming ? { ...m, isStreaming: false } : m),
      },
    }))
  },

  retryLastError: async (messageId) => {
    const { selectedBotId: botId, chatMode, controllers, messages, sendMessage } = get()
    if (chatMode !== 'single' || controllers[botId]) return
    const list = messages[botId] ?? []
    const failed = list[list.length - 1]
    const question = list[list.length - 2]
    if (failed?.id !== messageId || !failed.error?.retryable || question?.kind !== 'user') return

    set(s => ({ messages: { ...s.messages, [botId]: list.slice(0, -2) } }))
    await sendMessage(question.text)
  },
}))
