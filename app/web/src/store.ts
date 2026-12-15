import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
export { useShallow }
import { BOTS, CONVS, INITIAL_HISTORY, INITIAL_TASKS, type Bot, type ChatMessage, type Conv, type Tab, type TaskItem } from './data'
import type { IslandThemeId, StudioPermissionLevel, WorkspaceMode } from './types/api'

export type ActiveView =
  | 'chat'
  | 'tasks'
  | 'library'
  | 'directory'
  | 'archive'
  | 'inbox'
  | 'map'
  | 'search'
  | 'files'
  | 'idea'
  | 'note'
  | 'setting'
  | 'wardrobe'
  | 'book'
  | 'wip'
export type SettingsPageId =
  | 'agents' | 'models' | 'plugins' | 'quota'
  | 'flow' | 'studio'
  | 'account' | 'appearance' | 'app'
  // legacy aliases (mapped automatically inside openSettings)
  | 'overview' | 'devices' | 'ai' | 'bots' | 'vault' | 'billing' | 'import' | 'storage' | 'members' | 'workspace' | 'features'
  | 'plan' | 'general'

export function normalizeSettingsTab(p?: SettingsPageId): 'agents' | 'models' | 'plugins' | 'quota' | 'flow' | 'studio' | 'account' | 'appearance' | 'app' {
  switch (p) {
    case 'agents':
    case 'models':
    case 'plugins':
    case 'quota':
    case 'flow':
    case 'studio':
    case 'account':
    case 'appearance':
    case 'app':
      return p
    case 'ai':
    case 'bots':
    case 'overview':
    case 'devices':
      return 'agents'
    case 'vault':
    case 'import':
      return 'models'
    case 'billing':
    case 'plan':
      return 'quota'
    case 'workspace':
    case 'members':
      return 'studio'
    case 'general':
    case 'storage':
    case 'features':
      return 'app'
    default:
      return 'agents'
  }
}

export interface SplitRightPane {
  kind: 'chat' | 'file'
  sessionId?: string
  botId?: string
  projectId?: string | null
  filePath?: string
}

export interface SplitLayoutState {
  enabled: boolean
  ratio: number
  focusedPane: 'left' | 'right'
  rightPane: SplitRightPane | null
}

const SPLIT_STORAGE_KEY = 'skybot.split_layout'
const WORKSPACE_MODE_STORAGE_KEY = 'skybot.workspace_mode'
const ISLAND_THEME_STORAGE_KEY = 'skybot.island_theme'
const STUDIO_PERM_STORAGE_KEY = 'skybot.studio_permission_level'
const STUDIO_PROJECT_STORAGE_KEY = 'skybot.studio_project_id'
const STUDIO_MONITOR_OPEN_KEY = 'skybot.studio_monitor_open'
const STUDIO_MONITOR_TAB_KEY = 'skybot.studio_monitor_tab'
const P1_WORKSPACE_ENABLED_KEY = 'skybot.p1_workspace_enabled'
export type StudioMonitorTab = 'diff' | 'tasks' | 'audit'

function loadStudioMonitorTab(): StudioMonitorTab {
  try {
    const v = localStorage.getItem(STUDIO_MONITOR_TAB_KEY)
    return v === 'tasks' || v === 'audit' ? v : 'diff'
  } catch { return 'diff' }
}

function loadWorkspaceMode(): WorkspaceMode {
  try {
    return localStorage.getItem(WORKSPACE_MODE_STORAGE_KEY) === 'studio' ? 'studio' : 'flow'
  } catch { return 'flow' }
}

function loadIslandTheme(): IslandThemeId {
  try {
    const val = localStorage.getItem(ISLAND_THEME_STORAGE_KEY)
    return val && val.trim() ? val.trim() : 'starfield'
  } catch { return 'starfield' }
}

function loadStudioPermissionLevel(): StudioPermissionLevel {
  try {
    const val = localStorage.getItem(STUDIO_PERM_STORAGE_KEY)
    if (val === 'own' || val === 'ask' || val === 'accept-edits' || val === 'auto' || val === 'full-access') {
      return val
    }
    return 'accept-edits'
  } catch { return 'accept-edits' }
}

function loadStudioProjectId(): string | null {
  try {
    const val = localStorage.getItem(STUDIO_PROJECT_STORAGE_KEY)
    return val && val.trim() ? val.trim() : null
  } catch { return null }
}

function loadSplitLayout(): SplitLayoutState {
  const fallback: SplitLayoutState = { enabled: false, ratio: 0.5, focusedPane: 'left', rightPane: null }
  try {
    const raw = localStorage.getItem(SPLIT_STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<SplitLayoutState>
    const ratio = typeof parsed.ratio === 'number' && Number.isFinite(parsed.ratio)
      ? Math.min(0.72, Math.max(0.28, parsed.ratio))
      : 0.5
    return {
      enabled: Boolean(parsed.enabled),
      ratio,
      focusedPane: parsed.focusedPane === 'right' ? 'right' : 'left',
      rightPane: parsed.rightPane ?? null,
    }
  } catch {
    return fallback
  }
}

function saveSplitLayout(next: SplitLayoutState): void {
  try { localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify(next)) } catch {}
}

interface AppState {
  activeView: ActiveView
  setActiveView: (v: ActiveView) => void
  settingsModalOpen: boolean
  setSettingsModalOpen: (open: boolean) => void
  closeSettings: () => void
  settingsPage: SettingsPageId
  setSettingsPage: (p: SettingsPageId) => void
  openSettings: (p?: SettingsPageId) => void
  focusedInboxItemId: string | null
  setFocusedInboxItemId: (id: string | null) => void
  openInboxItem: (id: string) => void
  pendingComposerDraft: { id: number; text: string } | null
  requestComposerDraft: (text: string) => void
  clearComposerDraft: () => void
  pendingComposerAppend: { id: number; text: string } | null
  appendComposerSnippet: (text: string) => void
  clearComposerAppend: () => void
  commandPaletteOpen: boolean
  setCommandPaletteOpen: (open: boolean) => void
  toggleCommandPalette: () => void
  splitLayout: SplitLayoutState
  setSplitLayout: (patch: Partial<SplitLayoutState>) => void
  toggleSplitScreen: (rightPane?: SplitRightPane | null) => void
  focusSplitPane: (pane: 'left' | 'right') => void
  setSplitRightPane: (pane: SplitRightPane | null) => void
  workspaceMode: WorkspaceMode
  setWorkspaceMode: (mode: WorkspaceMode) => void
  p1WorkspaceEnabled: boolean
  setP1WorkspaceEnabled: (enabled: boolean) => void
  islandTheme: IslandThemeId
  setIslandTheme: (theme: IslandThemeId) => void
  studioPermissionLevel: StudioPermissionLevel
  setStudioPermissionLevel: (level: StudioPermissionLevel) => void
  studioProjectId: string | null
  setStudioProjectId: (projectId: string | null) => void
  enterStudioForProject: (projectId?: string | null) => void
  studioMonitorOpen: boolean
  setStudioMonitorOpen: (open: boolean) => void
  toggleStudioMonitor: () => void
  studioMonitorTab: StudioMonitorTab
  setStudioMonitorTab: (tab: StudioMonitorTab) => void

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
  settingsModalOpen: false,
  setSettingsModalOpen: (open) => set({ settingsModalOpen: open }),
  closeSettings: () => set({ settingsModalOpen: false }),
  settingsPage: 'agents',
  setSettingsPage: (p) => set({ settingsPage: normalizeSettingsTab(p) }),
  openSettings: (p) => set(s => ({
    settingsModalOpen: true,
    settingsPage: p ? normalizeSettingsTab(p) : normalizeSettingsTab(s.settingsPage),
  })),
  focusedInboxItemId: null,
  setFocusedInboxItemId: (id) => set({ focusedInboxItemId: id }),
  openInboxItem: (id) => set({ activeView: 'tasks', focusedInboxItemId: id }),
  pendingComposerDraft: null,
  requestComposerDraft: (text) => set(s => ({ pendingComposerDraft: { id: (s.pendingComposerDraft?.id ?? 0) + 1, text } })),
  clearComposerDraft: () => set({ pendingComposerDraft: null }),
  pendingComposerAppend: null,
  appendComposerSnippet: (text) => set(s => ({ pendingComposerAppend: { id: (s.pendingComposerAppend?.id ?? 0) + 1, text } })),
  clearComposerAppend: () => set({ pendingComposerAppend: null }),
  commandPaletteOpen: false,
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  toggleCommandPalette: () => set(s => ({ commandPaletteOpen: !s.commandPaletteOpen })),
  splitLayout: loadSplitLayout(),
  setSplitLayout: (patch) => set(s => {
    const rawRatio = patch.ratio ?? s.splitLayout.ratio
    const next: SplitLayoutState = {
      ...s.splitLayout,
      ...patch,
      ratio: Math.min(0.72, Math.max(0.28, rawRatio)),
    }
    saveSplitLayout(next)
    return { splitLayout: next }
  }),
  toggleSplitScreen: (rightPane) => set(s => {
    const enabling = !s.splitLayout.enabled
    const next: SplitLayoutState = enabling
      ? {
          ...s.splitLayout,
          enabled: true,
          rightPane: rightPane !== undefined ? rightPane : s.splitLayout.rightPane,
        }
      : {
          ...s.splitLayout,
          enabled: false,
          focusedPane: 'left',
        }
    saveSplitLayout(next)
    return { splitLayout: next }
  }),
  focusSplitPane: (pane) => set(s => {
    const effective = s.splitLayout.enabled ? pane : 'left'
    if (s.splitLayout.focusedPane === effective) return {}
    const next = { ...s.splitLayout, focusedPane: effective }
    saveSplitLayout(next)
    return { splitLayout: next }
  }),
  setSplitRightPane: (pane) => set(s => {
    const next: SplitLayoutState = {
      ...s.splitLayout,
      enabled: pane !== null ? true : s.splitLayout.enabled,
      rightPane: pane,
    }
    saveSplitLayout(next)
    return { splitLayout: next }
  }),
  workspaceMode: loadWorkspaceMode(),
  setWorkspaceMode: (mode) => {
    try { localStorage.setItem(WORKSPACE_MODE_STORAGE_KEY, mode) } catch {}
    set({ workspaceMode: mode })
  },
  p1WorkspaceEnabled: loadBool(P1_WORKSPACE_ENABLED_KEY, true),
  setP1WorkspaceEnabled: (enabled) => {
    try { localStorage.setItem(P1_WORKSPACE_ENABLED_KEY, String(enabled)) } catch {}
    set({ p1WorkspaceEnabled: enabled })
  },
  islandTheme: loadIslandTheme(),
  setIslandTheme: (theme) => {
    const next = (theme || 'starfield').trim() || 'starfield'
    try { localStorage.setItem(ISLAND_THEME_STORAGE_KEY, next) } catch {}
    set({ islandTheme: next })
  },
  studioPermissionLevel: loadStudioPermissionLevel(),
  setStudioPermissionLevel: (level) => {
    try { localStorage.setItem(STUDIO_PERM_STORAGE_KEY, level) } catch {}
    set({ studioPermissionLevel: level })
  },
  studioProjectId: loadStudioProjectId(),
  setStudioProjectId: (projectId) => {
    try {
      if (projectId) localStorage.setItem(STUDIO_PROJECT_STORAGE_KEY, projectId)
      else localStorage.removeItem(STUDIO_PROJECT_STORAGE_KEY)
    } catch {}
    set({ studioProjectId: projectId })
  },
  enterStudioForProject: (projectId) => {
    try {
      localStorage.setItem(WORKSPACE_MODE_STORAGE_KEY, 'studio')
      if (projectId !== undefined) {
        if (projectId) localStorage.setItem(STUDIO_PROJECT_STORAGE_KEY, projectId)
        else localStorage.removeItem(STUDIO_PROJECT_STORAGE_KEY)
      }
    } catch {}
    set(s => ({
      workspaceMode: 'studio',
      studioProjectId: projectId !== undefined ? projectId : s.studioProjectId,
      activeView: 'chat',
    }))
  },
  studioMonitorOpen: loadBool(STUDIO_MONITOR_OPEN_KEY, true),
  setStudioMonitorOpen: (open) => {
    try { localStorage.setItem(STUDIO_MONITOR_OPEN_KEY, String(open)) } catch {}
    set({ studioMonitorOpen: open })
  },
  toggleStudioMonitor: () => set(s => {
    const next = !s.studioMonitorOpen
    try { localStorage.setItem(STUDIO_MONITOR_OPEN_KEY, String(next)) } catch {}
    return { studioMonitorOpen: next }
  }),
  studioMonitorTab: loadStudioMonitorTab(),
  setStudioMonitorTab: (tab) => {
    try { localStorage.setItem(STUDIO_MONITOR_TAB_KEY, tab) } catch {}
    set({ studioMonitorTab: tab })
  },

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
