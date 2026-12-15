import { create } from 'zustand'
import type { ActiveView } from '../store'

export type NavItemId =
  | 'search'
  | 'chat'
  | 'tasks'
  | 'library'
  | 'directory'
  | 'skills'
  | 'automations'
  | 'archive'

export interface NavItemDefinition {
  id: NavItemId
  label: string
  view?: ActiveView
  shortcut?: string
  description: string
}

export const NAV_ITEM_REGISTRY: Record<NavItemId, NavItemDefinition> = {
  search: {
    id: 'search',
    label: '全局搜索',
    shortcut: 'Ctrl+K',
    description: '跨 Flow 与 Studio 检索对话、事项与资料',
  },
  chat: {
    id: 'chat',
    label: '对话',
    view: 'chat',
    description: '统一双空间对话与协作窗口',
  },
  tasks: {
    id: 'tasks',
    label: '事项',
    view: 'tasks',
    description: '异步任务派发、审批收件箱与拆解全景',
  },
  library: {
    id: 'library',
    label: '资料库',
    view: 'library',
    description: '本地挂载目录、参考素材与 AI 产物',
  },
  directory: {
    id: 'directory',
    label: '助手名录',
    view: 'directory',
    description: '查看所有 AI 员工定位与默认模型并一键开聊',
  },
  skills: {
    id: 'skills',
    label: '技能与工具',
    view: 'idea',
    description: '快捷查看并启停 Skills 技能包与 MCP 工具',
  },
  automations: {
    id: 'automations',
    label: '自动化',
    view: 'note',
    description: '后台定时任务总控台与运行日志',
  },
  archive: {
    id: 'archive',
    label: '归档与回收站',
    view: 'archive',
    description: '已归档会话、清理事项与移除文档集中恢复站',
  },
}

export const DEFAULT_PINNED_NAV_IDS: NavItemId[] = ['search', 'chat', 'tasks', 'library']
export const DEFAULT_UNPINNED_NAV_IDS: NavItemId[] = ['directory', 'skills', 'automations', 'archive']

export type RightDockSlotId = 'context' | 'files' | 'monitor'

interface PersistedShellState {
  pinnedNavIds: NavItemId[]
  unpinnedNavIds: NavItemId[]
  showNotifications: boolean
  doNotDisturb: boolean
  defaultController: string
  lastFlowConvId: string | null
  lastStudioConvId: string | null
}

const SHELL_STORAGE_KEY = 'skybot.shell_state.v2'
const P1_SHELL_STATE_ENDPOINT = '/api/p1/shell-state'

const DEFAULT_PERSISTED: PersistedShellState = {
  pinnedNavIds: [...DEFAULT_PINNED_NAV_IDS],
  unpinnedNavIds: [...DEFAULT_UNPINNED_NAV_IDS],
  showNotifications: true,
  doNotDisturb: false,
  defaultController: 'skybot-flow',
  lastFlowConvId: null,
  lastStudioConvId: null,
}

const VALID_NAV_SET = new Set<string>(Object.keys(NAV_ITEM_REGISTRY))

function sanitizeNavLists(pinned?: unknown, unpinned?: unknown): {
  pinnedNavIds: NavItemId[]
  unpinnedNavIds: NavItemId[]
} {
  const seen = new Set<NavItemId>()
  const nextPinned: NavItemId[] = []
  const nextUnpinned: NavItemId[] = []

  if (Array.isArray(pinned)) {
    for (const id of pinned) {
      if (typeof id === 'string' && VALID_NAV_SET.has(id) && !seen.has(id as NavItemId)) {
        seen.add(id as NavItemId)
        nextPinned.push(id as NavItemId)
      }
    }
  }
  if (Array.isArray(unpinned)) {
    for (const id of unpinned) {
      if (typeof id === 'string' && VALID_NAV_SET.has(id) && !seen.has(id as NavItemId)) {
        seen.add(id as NavItemId)
        nextUnpinned.push(id as NavItemId)
      }
    }
  }
  // Ensure every registered nav item exists somewhere
  for (const id of [...DEFAULT_PINNED_NAV_IDS, ...DEFAULT_UNPINNED_NAV_IDS]) {
    if (!seen.has(id)) {
      if (DEFAULT_PINNED_NAV_IDS.includes(id) && nextPinned.length < 4) {
        nextPinned.push(id)
      } else {
        nextUnpinned.push(id)
      }
      seen.add(id)
    }
  }
  return { pinnedNavIds: nextPinned, unpinnedNavIds: nextUnpinned }
}

function loadLocalShellState(): PersistedShellState {
  try {
    const raw = localStorage.getItem(SHELL_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_PERSISTED }
    const parsed = JSON.parse(raw) as Partial<PersistedShellState>
    const lists = sanitizeNavLists(parsed.pinnedNavIds, parsed.unpinnedNavIds)
    return {
      pinnedNavIds: lists.pinnedNavIds,
      unpinnedNavIds: lists.unpinnedNavIds,
      showNotifications: typeof parsed.showNotifications === 'boolean' ? parsed.showNotifications : true,
      doNotDisturb: typeof parsed.doNotDisturb === 'boolean' ? parsed.doNotDisturb : false,
      defaultController: typeof parsed.defaultController === 'string' && parsed.defaultController.trim()
        ? parsed.defaultController.trim()
        : DEFAULT_PERSISTED.defaultController,
      lastFlowConvId: typeof parsed.lastFlowConvId === 'string' ? parsed.lastFlowConvId : null,
      lastStudioConvId: typeof parsed.lastStudioConvId === 'string' ? parsed.lastStudioConvId : null,
    }
  } catch {
    return { ...DEFAULT_PERSISTED }
  }
}

function saveLocalShellState(state: PersistedShellState): void {
  try {
    localStorage.setItem(SHELL_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // ignore storage errors
  }
}

const CONTROLLER_MODEL_MAP: Record<string, string> = {
  'skybot-flow': 'gemini-4',
  zili: 'gemini-4',
  bailong: 'gpt-5-codex',
  lanxi: 'deepseek-chat',
  'claude-main': 'claude-sonnet-4',
}

function toBackendNavId(id: NavItemId): string {
  return id === 'directory' ? 'agents' : id
}

function fromBackendNavId(id: unknown): NavItemId | null {
  if (typeof id !== 'string') return null
  const normalized = id === 'agents' ? 'directory' : id
  return VALID_NAV_SET.has(normalized) ? (normalized as NavItemId) : null
}

function resolveControllerPayload(controllerId: string): {
  default_agent_id: string
  default_model: string
} {
  const clean = controllerId.trim() || DEFAULT_PERSISTED.defaultController
  return {
    default_agent_id: clean,
    default_model: CONTROLLER_MODEL_MAP[clean] ?? 'gemini-4',
  }
}

function toNullableNonEmpty(value: string | null): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

let remoteShellSyncSupported: boolean | null = null

async function syncShellStateRemote(snapshot: PersistedShellState): Promise<void> {
  if (remoteShellSyncSupported === false) return
  try {
    const controller = resolveControllerPayload(snapshot.defaultController)
    const res = await fetch(P1_SHELL_STATE_ENDPOINT, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pinned_nav_items: snapshot.pinnedNavIds.map(toBackendNavId),
        show_nav_badges: snapshot.showNotifications,
        dnd_mode: snapshot.doNotDisturb,
        default_agent_id: controller.default_agent_id,
        default_model: controller.default_model,
        last_flow_session_id: toNullableNonEmpty(snapshot.lastFlowConvId),
        last_studio_session_id: toNullableNonEmpty(snapshot.lastStudioConvId),
      }),
    })
    if (res.status === 404 || res.status === 405) {
      remoteShellSyncSupported = false
    } else if (res.ok) {
      remoteShellSyncSupported = true
    }
  } catch {
    // graceful local fallback
  }
}

export interface ShellStoreState extends PersistedShellState {
  // Space transition direction for 220ms vertical micro-shift
  spaceTransitionDir: 'down' | 'up' | null
  spaceTransitionSeq: number
  setSpaceTransition: (dir: 'down' | 'up') => void

  // Cross-space subtle breathing dot notifications
  flowUnreadDot: boolean
  studioUnreadDot: boolean
  setFlowUnreadDot: (v: boolean) => void
  setStudioUnreadDot: (v: boolean) => void

  // Right 40px Dock & universal slide-out drawer
  rightDockOpen: boolean
  rightDockSlot: RightDockSlotId
  setRightDockOpen: (open: boolean) => void
  toggleRightDockSlot: (slot: RightDockSlotId) => void

  // Shortcuts quick-reference overlay
  shortcutsModalOpen: boolean
  setShortcutsModalOpen: (open: boolean) => void

  // NavRail pin / unpin / reorder / reset
  pinNavItem: (id: NavItemId) => void
  unpinNavItem: (id: NavItemId) => void
  reorderNavItems: (section: 'pinned' | 'unpinned', fromIndex: number, toIndex: number) => void
  setShowNotifications: (v: boolean) => void
  resetNavDefaults: () => void

  // Account quick card actions
  setDoNotDisturb: (v: boolean) => void
  setDefaultController: (controllerId: string) => void
  setLastSpaceConvId: (space: 'flow' | 'studio', convId: string | null) => void
  hydrateShellState: () => Promise<void>
}

const initialShell = loadLocalShellState()

function extractPersisted(s: ShellStoreState): PersistedShellState {
  return {
    pinnedNavIds: s.pinnedNavIds,
    unpinnedNavIds: s.unpinnedNavIds,
    showNotifications: s.showNotifications,
    doNotDisturb: s.doNotDisturb,
    defaultController: s.defaultController,
    lastFlowConvId: s.lastFlowConvId,
    lastStudioConvId: s.lastStudioConvId,
  }
}

export const useShellStore = create<ShellStoreState>((set, get) => {
  function commitPersisted(updater: (prev: ShellStoreState) => Partial<PersistedShellState>) {
    let snapshot: PersistedShellState | null = null
    set(s => {
      const patch = updater(s)
      const merged = { ...s, ...patch }
      snapshot = extractPersisted(merged)
      saveLocalShellState(snapshot)
      return patch
    })
    if (snapshot) {
      void syncShellStateRemote(snapshot)
    }
  }

  return {
    ...initialShell,

    spaceTransitionDir: null,
    spaceTransitionSeq: 0,
    setSpaceTransition: (dir) => set(s => ({
      spaceTransitionDir: dir,
      spaceTransitionSeq: s.spaceTransitionSeq + 1,
    })),

    flowUnreadDot: false,
    studioUnreadDot: false,
    setFlowUnreadDot: (v) => set({ flowUnreadDot: v }),
    setStudioUnreadDot: (v) => set({ studioUnreadDot: v }),

    rightDockOpen: false,
    rightDockSlot: 'context',
    setRightDockOpen: (open) => set({ rightDockOpen: open }),
    toggleRightDockSlot: (slot) => set(s => {
      if (s.rightDockOpen && s.rightDockSlot === slot) {
        return { rightDockOpen: false }
      }
      return { rightDockOpen: true, rightDockSlot: slot }
    }),

    shortcutsModalOpen: false,
    setShortcutsModalOpen: (open) => set({ shortcutsModalOpen: open }),

    pinNavItem: (id) => commitPersisted(s => {
      if (s.pinnedNavIds.includes(id)) return {}
      return {
        pinnedNavIds: [...s.pinnedNavIds, id],
        unpinnedNavIds: s.unpinnedNavIds.filter(x => x !== id),
      }
    }),

    unpinNavItem: (id) => commitPersisted(s => {
      if (!s.pinnedNavIds.includes(id)) return {}
      // Keep at least 1 item pinned so rail isn't empty
      if (s.pinnedNavIds.length <= 1) return {}
      return {
        pinnedNavIds: s.pinnedNavIds.filter(x => x !== id),
        unpinnedNavIds: [id, ...s.unpinnedNavIds.filter(x => x !== id)],
      }
    }),

    reorderNavItems: (section, fromIndex, toIndex) => commitPersisted(s => {
      const list = section === 'pinned' ? [...s.pinnedNavIds] : [...s.unpinnedNavIds]
      if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length || fromIndex === toIndex) {
        return {}
      }
      const [moved] = list.splice(fromIndex, 1)
      list.splice(toIndex, 0, moved)
      return section === 'pinned'
        ? { pinnedNavIds: list }
        : { unpinnedNavIds: list }
    }),

    setShowNotifications: (v) => commitPersisted(() => ({ showNotifications: v })),

    resetNavDefaults: () => commitPersisted(() => ({
      pinnedNavIds: [...DEFAULT_PINNED_NAV_IDS],
      unpinnedNavIds: [...DEFAULT_UNPINNED_NAV_IDS],
      showNotifications: true,
    })),

    setDoNotDisturb: (v) => commitPersisted(() => ({ doNotDisturb: v })),

    setDefaultController: (controllerId) => commitPersisted(() => ({
      defaultController: controllerId,
    })),

    setLastSpaceConvId: (space, convId) => commitPersisted(() => (
      space === 'flow' ? { lastFlowConvId: convId } : { lastStudioConvId: convId }
    )),

    hydrateShellState: async () => {
      if (remoteShellSyncSupported === false) return
      try {
        const res = await fetch(P1_SHELL_STATE_ENDPOINT)
        if (res.status === 404 || res.status === 405) {
          remoteShellSyncSupported = false
          return
        }
        if (!res.ok) return
        remoteShellSyncSupported = true
        const data = (await res.json()) as Record<string, unknown>
        const rawPinned = Array.isArray(data.pinned_nav_items)
          ? data.pinned_nav_items
              .map(fromBackendNavId)
              .filter((x): x is NavItemId => x !== null)
          : get().pinnedNavIds
        // 未固定项由全集减去 pinned_nav_items 本地推导（保留当前本地未固定顺序）
        const pinnedSet = new Set<NavItemId>(rawPinned)
        const derivedUnpinned = [
          ...get().unpinnedNavIds.filter(id => !pinnedSet.has(id)),
          ...[...DEFAULT_PINNED_NAV_IDS, ...DEFAULT_UNPINNED_NAV_IDS].filter(id => !pinnedSet.has(id)),
        ]
        const lists = sanitizeNavLists(rawPinned, derivedUnpinned)
        const remoteAgentId = typeof data.default_agent_id === 'string' && data.default_agent_id.trim()
          ? data.default_agent_id.trim()
          : null
        const next: PersistedShellState = {
          pinnedNavIds: lists.pinnedNavIds,
          unpinnedNavIds: lists.unpinnedNavIds,
          showNotifications: typeof data.show_nav_badges === 'boolean' ? data.show_nav_badges : get().showNotifications,
          doNotDisturb: typeof data.dnd_mode === 'boolean' ? data.dnd_mode : get().doNotDisturb,
          defaultController: remoteAgentId ?? get().defaultController,
          lastFlowConvId: typeof data.last_flow_session_id === 'string'
            ? data.last_flow_session_id
            : data.last_flow_session_id === null
              ? null
              : get().lastFlowConvId,
          lastStudioConvId: typeof data.last_studio_session_id === 'string'
            ? data.last_studio_session_id
            : data.last_studio_session_id === null
              ? null
              : get().lastStudioConvId,
        }
        saveLocalShellState(next)
        set(next)
      } catch {
        // ignore network errors
      }
    },
  }
})
