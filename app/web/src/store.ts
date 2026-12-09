import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
export { useShallow }
import { BOTS, CONVS, INITIAL_HISTORY, INITIAL_TASKS, type Bot, type ChatMessage, type Conv, type Tab, type TaskItem } from './data'

export type ActiveView = 'chat' | 'inbox' | 'map' | 'search' | 'files' | 'idea' | 'note' | 'setting' | 'wardrobe' | 'book' | 'wip'
export type SettingsPageId =
  | 'overview' | 'devices' | 'ai' | 'bots' | 'vault' | 'billing' | 'import' | 'storage' | 'members' | 'workspace' | 'features'
  | 'account' | 'plan'
  | 'app' | 'general' | 'appearance'

interface AppState {
  activeView: ActiveView
  setActiveView: (v: ActiveView) => void
  settingsPage: SettingsPageId
  setSettingsPage: (p: SettingsPageId) => void
  openSettings: (p?: SettingsPageId) => void
  focusedInboxItemId: string | null
  setFocusedInboxItemId: (id: string | null) => void
  openInboxItem: (id: string) => void
  pendingComposerDraft: { id: number; text: string } | null
  requestComposerDraft: (text: string) => void
  clearComposerDraft: () => void

  // Tabs
  tabs: Tab[]
  activeTabId: string
  addTab: () => void
  closeTab: (id: string) => void
  switchTab: (id: string) => void

  // Conversations
  convs: Conv[]
  switchConv: (convId: string) => void

  // Bots
  bots: Bot[]
  botCardsOpen: boolean
  toggleBotCards: () => void

  // Right panel bot
  rpBotId: string

  // Chat history
  history: Record<string, ChatMessage[]>
  pushMessage: (convId: string, msg: ChatMessage) => void

  // Tasks
  tasks: TaskItem[]
  toggleTask: (id: string) => void
  confirmTask: (id: string) => void

  // Toolbar
  selPerm: string
  setSelPerm: (v: string) => void
  selModel: string
  setSelModel: (v: string) => void
  ctxFrac: number
  bumpCtx: (delta: number) => void

  // Panel widths (px)
  leftW: number
  setLeftW: (w: number) => void
  rightW: number
  setRightW: (w: number) => void
  railSlim: boolean
  toggleRailSlim: () => void

  // Tab counter
  _tabCnt: number
}

function loadInt(key: string, def: number): number {
  try { const v = localStorage.getItem(key); return v ? parseInt(v) : def } catch { return def }
}
function loadBool(key: string, def: boolean): boolean {
  try { const v = localStorage.getItem(key); return v !== null ? v === 'true' : def } catch { return def }
}

let tabCnt = 3

export function migrateLegacyChatRoute() {
  try {
    for (const key of ['skybot.activeView', 'skybot.chatMode', 'skybot.selectedBotId', 'skybot.activeChatId']) {
      localStorage.removeItem(key)
    }
  } catch {}
}

export const useStore = create<AppState>((set, get) => ({
  activeView: 'chat',
  setActiveView: (v) => set({ activeView: v }),
  settingsPage: 'overview',
  setSettingsPage: (p) => set({ settingsPage: p }),
  openSettings: (p) => set(s => ({ activeView: 'setting', settingsPage: p ?? s.settingsPage })),
  focusedInboxItemId: null,
  setFocusedInboxItemId: (id) => set({ focusedInboxItemId: id }),
  openInboxItem: (id) => set({ activeView: 'inbox', focusedInboxItemId: id }),
  pendingComposerDraft: null,
  requestComposerDraft: (text) => set(s => ({ pendingComposerDraft: { id: (s.pendingComposerDraft?.id ?? 0) + 1, text } })),
  clearComposerDraft: () => set({ pendingComposerDraft: null }),

  tabs: [
    { id: 't1', convId: 'c1', label: 'Q4 研究' },
    { id: 't2', convId: 'c2', label: '网站重设计' },
  ],
  activeTabId: 't1',

  addTab: () => {
    const id = `t${++tabCnt}`
    const conv = CONVS[tabCnt % CONVS.length]
    const rpBotId = BOTS.find(b => b.id === conv.botId)?.id ?? 'b1'
    set(s => ({
      tabs: [...s.tabs, { id, convId: conv.id, label: conv.name.slice(0, 7) + '…' }],
      activeTabId: id,
      rpBotId,
    }))
  },

  closeTab: (id) => {
    const { tabs, activeTabId } = get()
    if (tabs.length <= 1) return
    const idx = tabs.findIndex(t => t.id === id)
    const next = tabs[idx > 0 ? idx - 1 : 1]
    set({ tabs: tabs.filter(t => t.id !== id), activeTabId: activeTabId === id ? next.id : activeTabId })
  },

  switchTab: (id) => {
    const tab = get().tabs.find(t => t.id === id)
    const conv = tab ? CONVS.find(c => c.id === tab.convId) : null
    set({ activeTabId: id, rpBotId: conv?.botId ?? 'b1' })
  },

  convs: CONVS,

  switchConv: (convId) => {
    const { tabs, activeTabId } = get()
    const conv = CONVS.find(c => c.id === convId)
    if (!conv) return
    const updated = tabs.map(t => t.id === activeTabId
      ? { ...t, convId, label: conv.name.length > 8 ? conv.name.slice(0, 8) + '…' : conv.name }
      : t)
    set({ tabs: updated, rpBotId: conv.botId })
  },

  bots: BOTS,
  botCardsOpen: false,
  toggleBotCards: () => set(s => ({ botCardsOpen: !s.botCardsOpen })),

  rpBotId: 'b1',

  history: { ...INITIAL_HISTORY },
  pushMessage: (convId, msg) => set(s => ({
    history: { ...s.history, [convId]: [...(s.history[convId] ?? []), msg] }
  })),

  tasks: [...INITIAL_TASKS],
  toggleTask: (id) => set(s => ({
    tasks: s.tasks.map(t => t.id === id ? { ...t, done: !t.done } : t),
    ctxFrac: Math.min(1, s.ctxFrac + 0.03),
  })),
  confirmTask: (id) => set(s => ({
    tasks: s.tasks.map(t => t.id === id ? { ...t, done: true } : t),
  })),

  selPerm: 'standard',
  setSelPerm: (v) => set({ selPerm: v }),
  selModel: 'sonnet55',
  setSelModel: (v) => set({ selModel: v }),
  ctxFrac: 0.38,
  bumpCtx: (delta) => set(s => ({ ctxFrac: Math.min(0.98, s.ctxFrac + delta) })),

  leftW: loadInt('skybot.leftW', 280),
  setLeftW: (w) => { set({ leftW: w }); try { localStorage.setItem('skybot.leftW', String(w)) } catch {} },
  rightW: loadInt('skybot.rightW', 280),
  setRightW: (w) => { set({ rightW: w }); try { localStorage.setItem('skybot.rightW', String(w)) } catch {} },
  railSlim: loadBool('skybot.railSlim', false),
  toggleRailSlim: () => set(s => {
    try { localStorage.setItem('skybot.railSlim', String(!s.railSlim)) } catch {}
    return { railSlim: !s.railSlim }
  }),

  _tabCnt: tabCnt,
}))

export function getActiveConvId(): string {
  const { tabs, activeTabId } = useStore.getState()
  return tabs.find(t => t.id === activeTabId)?.convId ?? 'c1'
}
