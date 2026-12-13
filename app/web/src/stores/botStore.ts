import { create } from 'zustand'
import type { BotCreatePayload, BotRecord, BotUpdatePayload, PermissionMode } from '../types/api'
import {
  createBotApi,
  deleteBotApi,
  fetchBotMemory,
  fetchBotSoul,
  fetchBots,
  saveBotMemory,
  saveBotSoul,
  updateBotApi,
} from '../api/skybotApi'
import type { DrawerBot, MemoryItem } from '../components/drawer/types'
import type { TeamBot } from '../components/chat/chatData'

export const PERMISSION_ORDER: PermissionMode[] = [
  'same_as_chat',
  'ask',
  'accept_edits',
  'auto_approve',
  'full_access',
]

export const PROVIDER_OPTIONS: Array<{ id: BotRecord['provider']; label: string; desc: string }> = [
  { id: 'any', label: '全部可用', desc: '不限厂商，显示服务端已配置的全部模型' },
  { id: 'deepseek', label: 'DeepSeek', desc: '仅显示 DeepSeek 系列模型' },
  { id: 'openai', label: 'OpenAI (GPT)', desc: '仅显示 OpenAI / GPT 系列模型' },
  { id: 'gemini', label: 'Google Gemini', desc: '仅显示 Gemini 系列模型' },
  { id: 'anthropic', label: 'Anthropic Claude', desc: '仅显示 Claude 系列模型' },
  { id: 'openai_compat', label: '兼容中转', desc: '仅显示 OpenAI 兼容自建/中转模型' },
]

export function parseMemoryMarkdown(content: string): MemoryItem[] {
  const items: MemoryItem[] = []
  for (const [idx, raw] of content.split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('每行记录一条长期记忆')) continue
    const stripped = line.replace(/^[-*]\s+/, '')
    const m = stripped.match(/^(\d{4}-\d{2}-\d{2})\s+(.*)$/)
    if (m) {
      items.push({ id: `mem-${idx}`, date: m[1], text: m[2].trim(), source: 'MEMORY.md' })
    } else {
      items.push({ id: `mem-${idx}`, date: '已记录', text: stripped, source: 'MEMORY.md' })
    }
  }
  return items
}

export function serializeMemoryMarkdown(items: MemoryItem[]): string {
  const header = '# Memory\n\n每行记录一条长期记忆（例如：- 2026-12-07 偏好中文简洁回复）。\n'
  if (!items.length) return header
  const lines = items.map(item => {
    const datePrefix = /^\d{4}-\d{2}-\d{2}$/.test(item.date) ? `${item.date} ` : ''
    return `- ${datePrefix}${item.text.trim()}`
  })
  return `${header}\n${lines.join('\n')}\n`
}

export function toTeamBot(bot: BotRecord, running = false): TeamBot {
  return {
    id: bot.id,
    name: bot.name,
    role: bot.role || '个人助手',
    baseRole: bot.role || '个人助手',
    color: bot.theme_color || '#10B981',
    isLeader: bot.is_leader,
    status: running ? 'running' : bot.enabled ? 'online' : 'idle',
  }
}

export function toDrawerBot(
  bot: BotRecord,
  soulContent: string,
  memoryContent: string,
  running = false,
): DrawerBot {
  const permIndex = Math.max(0, PERMISSION_ORDER.indexOf(bot.permission_mode))
  return {
    id: bot.id,
    name: bot.name,
    role: bot.role || '个人助手',
    themeColor: bot.theme_color || '#10B981',
    isLeader: bot.is_leader,
    status: running ? 'running' : bot.enabled ? 'online' : 'idle',
    provider: bot.provider,
    cliAgent: bot.cli_agent ?? null,
    model: bot.default_model ?? '',
    effort: 'Med',
    scope: bot.write_scope || '全部可写',
    deliveries: 0,
    tagline: bot.tagline || '通用助手，可在设置中自由编辑人设、模型和长期记忆。',
    tags: [bot.cli_agent ? `本地 ${bot.cli_agent}` : (bot.provider === 'any' ? '全部厂商' : bot.provider), bot.role || '助手'],
    summary: `目录：${bot.scope === 'project' && bot.project_id ? `data/projects/${bot.project_id}/bots/${bot.id}` : `data/personal/bots/${bot.id}`}`,
    connectors: [],
    enabled: bot.enabled,
    permissionLevel: permIndex,
    soulContent,
    memories: parseMemoryMarkdown(memoryContent),
  }
}

interface DocCache {
  content: string
  version: string
}

interface BotStoreState {
  bots: BotRecord[]
  projectBotsByProject: Record<string, BotRecord[]>
  loading: boolean
  loaded: boolean
  error: string | null
  soulByBot: Record<string, DocCache>
  memoryByBot: Record<string, DocCache>

  loadBots: () => Promise<BotRecord[]>
  createBot: (payload: BotCreatePayload) => Promise<BotRecord>
  updateBot: (botId: string, patch: BotUpdatePayload) => Promise<BotRecord>
  deleteBot: (botId: string) => Promise<void>
  loadProjectBots: (projectId: string) => Promise<BotRecord[]>
  createProjectBot: (projectId: string, payload: Omit<BotCreatePayload, 'scope' | 'project_id'>) => Promise<BotRecord>
  updateProjectBot: (projectId: string, botId: string, patch: BotUpdatePayload) => Promise<BotRecord>
  deleteProjectBot: (projectId: string, botId: string) => Promise<void>
  loadBotDocs: (botId: string, force?: boolean, projectId?: string | null) => Promise<void>
  saveSoul: (botId: string, content: string, projectId?: string | null) => Promise<DocCache>
  saveMemory: (botId: string, content: string, projectId?: string | null) => Promise<DocCache>
}

export function botDocCacheKey(botId: string, projectId?: string | null): string {
  return projectId ? `${projectId}:${botId}` : botId
}

export const useBotStore = create<BotStoreState>((set, get) => ({
  bots: [],
  projectBotsByProject: {},
  loading: false,
  loaded: false,
  error: null,
  soulByBot: {},
  memoryByBot: {},

  loadBots: async () => {
    if (get().loading) return get().bots
    set({ loading: true, error: null })
    try {
      const bots = await fetchBots({ scope: 'personal' })
      set({ bots, loading: false, loaded: true })
      return bots
    } catch (err) {
      set({ loading: false, loaded: true, error: (err as Error).message })
      return get().bots
    }
  },

  createBot: async (payload) => {
    const created = await createBotApi({ ...payload, scope: 'personal', project_id: null })
    const bots = await fetchBots({ scope: 'personal' })
    set({ bots })
    return created
  },

  updateBot: async (botId, patch) => {
    const updated = await updateBotApi(botId, patch, { scope: 'personal' })
    const bots = await fetchBots({ scope: 'personal' })
    set({ bots })
    return updated
  },

  deleteBot: async (botId) => {
    await deleteBotApi(botId, { scope: 'personal' })
    const bots = await fetchBots({ scope: 'personal' })
    set(s => {
      const nextSoul = { ...s.soulByBot }
      const nextMem = { ...s.memoryByBot }
      delete nextSoul[botId]
      delete nextMem[botId]
      return { bots, soulByBot: nextSoul, memoryByBot: nextMem }
    })
  },

  loadProjectBots: async (projectId) => {
    const bots = await fetchBots({ scope: 'project', projectId })
    set(s => ({ projectBotsByProject: { ...s.projectBotsByProject, [projectId]: bots } }))
    return bots
  },

  createProjectBot: async (projectId, payload) => {
    const created = await createBotApi({ ...payload, scope: 'project', project_id: projectId })
    const bots = await fetchBots({ scope: 'project', projectId })
    set(s => ({ projectBotsByProject: { ...s.projectBotsByProject, [projectId]: bots } }))
    return created
  },

  updateProjectBot: async (projectId, botId, patch) => {
    const updated = await updateBotApi(botId, patch, { scope: 'project', projectId })
    const bots = await fetchBots({ scope: 'project', projectId })
    set(s => ({ projectBotsByProject: { ...s.projectBotsByProject, [projectId]: bots } }))
    return updated
  },

  deleteProjectBot: async (projectId, botId) => {
    await deleteBotApi(botId, { scope: 'project', projectId })
    const bots = await fetchBots({ scope: 'project', projectId })
    set(s => ({ projectBotsByProject: { ...s.projectBotsByProject, [projectId]: bots } }))
  },

  loadBotDocs: async (botId, force = false, projectId = null) => {
    const state = get()
    const key = botDocCacheKey(botId, projectId)
    if (!force && state.soulByBot[key] && state.memoryByBot[key]) return
    const opts = projectId ? { scope: 'project' as const, projectId } : undefined
    const [soul, mem] = await Promise.all([fetchBotSoul(botId, opts), fetchBotMemory(botId, opts)])
    set(s => ({
      soulByBot: { ...s.soulByBot, [key]: { content: soul.content, version: soul.version } },
      memoryByBot: { ...s.memoryByBot, [key]: { content: mem.content, version: mem.version } },
    }))
  },

  saveSoul: async (botId, content, projectId = null) => {
    const key = botDocCacheKey(botId, projectId)
    const expected = get().soulByBot[key]?.version
    const opts = projectId ? { scope: 'project' as const, projectId } : undefined
    const saved = await saveBotSoul(botId, content, expected, opts)
    const entry = { content: saved.content, version: saved.version }
    set(s => ({ soulByBot: { ...s.soulByBot, [key]: entry } }))
    return entry
  },

  saveMemory: async (botId, content, projectId = null) => {
    const key = botDocCacheKey(botId, projectId)
    const expected = get().memoryByBot[key]?.version
    const opts = projectId ? { scope: 'project' as const, projectId } : undefined
    const saved = await saveBotMemory(botId, content, expected, opts)
    const entry = { content: saved.content, version: saved.version }
    set(s => ({ memoryByBot: { ...s.memoryByBot, [key]: entry } }))
    return entry
  },
}))
