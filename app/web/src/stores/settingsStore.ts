import { create } from 'zustand'
import type { StudioPermissionLevel } from '../types/api'

export type SettingsTabId =
  | 'agents'
  | 'models'
  | 'plugins'
  | 'quota'
  | 'flow'
  | 'studio'
  | 'account'
  | 'appearance'
  | 'app'

export type AppearanceThemeId =
  | 'light'
  | 'solarized'
  | 'dark'
  | 'darcula'
  | 'one-dark'
  | 'dracula'
  | 'nord'
  | 'tokyo-night'

export type AgentSourceMode = 'local_account' | 'default_api_key'

export interface AgentRowOverride {
  sourceMode: AgentSourceMode
  thinkingEnabled: boolean
  menuVisible: boolean
}

export interface CustomProviderPresetRecord {
  id: string
  name: string
  baseUrl: string
  maskedKey: string
  isDefault?: boolean
  modelsCount?: number
  status?: 'ok' | 'untested' | 'error'
}

export interface LinkedAccountRecord {
  id: 'slack' | 'github' | 'linear' | 'discord'
  name: string
  connected: boolean
  handle?: string
}

export interface SettingsPersistedState {
  // 1. Agents
  defaultAgentId: string
  autoUpdateAgents: boolean
  strictSelectedModel: boolean
  agentSortMode: 'frequent' | 'manual'
  agentFilter: 'all' | 'available' | 'installed'
  agentOverrides: Record<string, AgentRowOverride>

  // 2. Models (local fallback / default marker)
  defaultProviderId: string | null
  localProviders: CustomProviderPresetRecord[]

  // 3. Plugins (builtin toggles)
  builtinPluginEnabled: Record<string, boolean>
  connectedPopularPlugins: Record<string, boolean>

  // 4. Flow & Studio Spaces
  flowDefaultModel: string
  flowAutoMemoryDigest: boolean
  studioWorkspaceBase: string
  studioDefaultPermission: StudioPermissionLevel

  // 5. Account
  profileName: string
  profileEmail: string
  accountId: string
  passkeysCount: number
  linkedAccounts: LinkedAccountRecord[]

  // 6. Appearance & Language
  themeId: AppearanceThemeId
  followSystem: boolean
  language: 'en' | 'zh' | 'ja'
  fontSize: 'standard' | 'large' | 'xlarge'
  motion: 'standard' | 'reduced'
  windowMode: 'single' | 'multi'
  topBarUsageRing: boolean
  sessionDisplay: 'simple' | 'detail'
  sidebarOrder: 'conversation' | 'directory' | 'flat'
  showDynamicIsland: boolean
  taskNotifySound: boolean
  messageAlertMode: 'standard' | 'strong'

  // 7. App & Updates
  autoUpdateOnIdle: boolean
  followBeta: boolean
  preventSleep: boolean
  keepAwakeMode: 'always' | 'charging' | 'never'
  terminalFont: string
  memorySavingMode: 'balanced' | 'aggressive' | 'off'
  resumeOnInterrupt: boolean
  syncGroupsToSpace: boolean
}

const STORAGE_KEY = 'skybot.settings.fe04.v1'

export const DEFAULT_SETTINGS_STATE: SettingsPersistedState = {
  defaultAgentId: 'claude',
  autoUpdateAgents: false,
  strictSelectedModel: false,
  agentSortMode: 'frequent',
  agentFilter: 'available',
  agentOverrides: {
    claude: { sourceMode: 'local_account', thinkingEnabled: false, menuVisible: true },
    codex: { sourceMode: 'local_account', thinkingEnabled: false, menuVisible: true },
    agy: { sourceMode: 'local_account', thinkingEnabled: true, menuVisible: true },
    gemini: { sourceMode: 'local_account', thinkingEnabled: false, menuVisible: true },
    deepseek: { sourceMode: 'default_api_key', thinkingEnabled: false, menuVisible: true },
  },

  defaultProviderId: null,
  localProviders: [],

  builtinPluginEnabled: {
    'builtin-computer-use': true,
    'builtin-web-data': false,
    'builtin-playwright': true,
  },
  connectedPopularPlugins: {},

  flowDefaultModel: 'auto',
  flowAutoMemoryDigest: true,
  studioWorkspaceBase: '',
  studioDefaultPermission: 'accept-edits',

  profileName: 'Skyron',
  profileEmail: 'skyron@skybot.local',
  accountId: 'usr_skybot_94807d62c2ab4c1e',
  passkeysCount: 0,
  linkedAccounts: [
    { id: 'slack', name: 'Slack', connected: false },
    { id: 'github', name: 'GitHub', connected: false },
    { id: 'linear', name: 'Linear', connected: false },
    { id: 'discord', name: 'Discord', connected: false },
  ],

  themeId: 'one-dark',
  followSystem: true,
  language: 'zh',
  fontSize: 'standard',
  motion: 'standard',
  windowMode: 'multi',
  topBarUsageRing: true,
  sessionDisplay: 'simple',
  sidebarOrder: 'conversation',
  showDynamicIsland: true,
  taskNotifySound: true,
  messageAlertMode: 'standard',

  autoUpdateOnIdle: false,
  followBeta: false,
  preventSleep: true,
  keepAwakeMode: 'always',
  terminalFont: 'JetBrains Mono(默认)',
  memorySavingMode: 'balanced',
  resumeOnInterrupt: true,
  syncGroupsToSpace: false,
}

function loadLocalSettings(): SettingsPersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_SETTINGS_STATE
    const parsed = JSON.parse(raw) as Partial<SettingsPersistedState>
    return {
      ...DEFAULT_SETTINGS_STATE,
      ...parsed,
      agentOverrides: {
        ...DEFAULT_SETTINGS_STATE.agentOverrides,
        ...(parsed.agentOverrides ?? {}),
      },
      builtinPluginEnabled: {
        ...DEFAULT_SETTINGS_STATE.builtinPluginEnabled,
        ...(parsed.builtinPluginEnabled ?? {}),
      },
      connectedPopularPlugins: {
        ...DEFAULT_SETTINGS_STATE.connectedPopularPlugins,
        ...(parsed.connectedPopularPlugins ?? {}),
      },
      linkedAccounts: Array.isArray(parsed.linkedAccounts) && parsed.linkedAccounts.length > 0
        ? parsed.linkedAccounts
        : DEFAULT_SETTINGS_STATE.linkedAccounts,
    }
  } catch {
    return DEFAULT_SETTINGS_STATE
  }
}

function saveLocalSettings(state: SettingsPersistedState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // ignore quota / private mode errors
  }
}

let remoteSyncSupported: boolean | null = null

async function trySyncRemoteSettings(patch: Partial<SettingsPersistedState>): Promise<void> {
  if (remoteSyncSupported === false) return
  try {
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (res.status === 404 || res.status === 405) {
      remoteSyncSupported = false
    } else if (res.ok) {
      remoteSyncSupported = true
    }
  } catch {
    // fallback silently to localStorage
  }
}

function extractPersisted(s: SettingsStoreState): SettingsPersistedState {
  return {
    defaultAgentId: s.defaultAgentId,
    autoUpdateAgents: s.autoUpdateAgents,
    strictSelectedModel: s.strictSelectedModel,
    agentSortMode: s.agentSortMode,
    agentFilter: s.agentFilter,
    agentOverrides: s.agentOverrides,
    defaultProviderId: s.defaultProviderId,
    localProviders: s.localProviders,
    builtinPluginEnabled: s.builtinPluginEnabled,
    connectedPopularPlugins: s.connectedPopularPlugins,
    flowDefaultModel: s.flowDefaultModel,
    flowAutoMemoryDigest: s.flowAutoMemoryDigest,
    studioWorkspaceBase: s.studioWorkspaceBase,
    studioDefaultPermission: s.studioDefaultPermission,
    profileName: s.profileName,
    profileEmail: s.profileEmail,
    accountId: s.accountId,
    passkeysCount: s.passkeysCount,
    linkedAccounts: s.linkedAccounts,
    themeId: s.themeId,
    followSystem: s.followSystem,
    language: s.language,
    fontSize: s.fontSize,
    motion: s.motion,
    windowMode: s.windowMode,
    topBarUsageRing: s.topBarUsageRing,
    sessionDisplay: s.sessionDisplay,
    sidebarOrder: s.sidebarOrder,
    showDynamicIsland: s.showDynamicIsland,
    taskNotifySound: s.taskNotifySound,
    messageAlertMode: s.messageAlertMode,
    autoUpdateOnIdle: s.autoUpdateOnIdle,
    followBeta: s.followBeta,
    preventSleep: s.preventSleep,
    keepAwakeMode: s.keepAwakeMode,
    terminalFont: s.terminalFont,
    memorySavingMode: s.memorySavingMode,
    resumeOnInterrupt: s.resumeOnInterrupt,
    syncGroupsToSpace: s.syncGroupsToSpace,
  }
}

export interface SettingsStoreState extends SettingsPersistedState {
  hydratedFromRemote: boolean
  updateSettings: (patch: Partial<SettingsPersistedState>) => void
  setAgentOverride: (agentId: string, patch: Partial<AgentRowOverride>) => void
  toggleBuiltinPlugin: (id: string) => void
  togglePopularPlugin: (id: string) => void
  toggleLinkedAccount: (id: LinkedAccountRecord['id']) => void
  hydrateFromRemote: () => Promise<void>
  exportConfigPackage: () => string
  importConfigPackage: (jsonText: string) => { ok: boolean; error?: string }
}

const initial = loadLocalSettings()

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  ...initial,
  hydratedFromRemote: false,

  updateSettings: (patch) => {
    set(state => {
      const next = { ...state, ...patch }
      saveLocalSettings(extractPersisted(next))
      return patch
    })
    void trySyncRemoteSettings(patch)
  },

  setAgentOverride: (agentId, patch) => {
    const prev = get().agentOverrides[agentId] ?? {
      sourceMode: 'local_account' as AgentSourceMode,
      thinkingEnabled: false,
      menuVisible: true,
    }
    const nextOverrides = {
      ...get().agentOverrides,
      [agentId]: { ...prev, ...patch },
    }
    get().updateSettings({ agentOverrides: nextOverrides })
  },

  toggleBuiltinPlugin: (id) => {
    const cur = get().builtinPluginEnabled[id] ?? false
    get().updateSettings({
      builtinPluginEnabled: {
        ...get().builtinPluginEnabled,
        [id]: !cur,
      },
    })
  },

  togglePopularPlugin: (id) => {
    const cur = get().connectedPopularPlugins[id] ?? false
    get().updateSettings({
      connectedPopularPlugins: {
        ...get().connectedPopularPlugins,
        [id]: !cur,
      },
    })
  },

  toggleLinkedAccount: (id) => {
    const next = get().linkedAccounts.map(acc =>
      acc.id === id
        ? { ...acc, connected: !acc.connected, handle: !acc.connected ? `@${get().profileName.toLowerCase()}` : undefined }
        : acc,
    )
    get().updateSettings({ linkedAccounts: next })
  },

  hydrateFromRemote: async () => {
    if (get().hydratedFromRemote || remoteSyncSupported === false) return
    try {
      const res = await fetch('/api/settings')
      if (res.status === 404 || res.status === 405) {
        remoteSyncSupported = false
        set({ hydratedFromRemote: true })
        return
      }
      if (!res.ok) {
        set({ hydratedFromRemote: true })
        return
      }
      remoteSyncSupported = true
      const data = (await res.json()) as Partial<SettingsPersistedState>
      set(state => {
        const merged = { ...state, ...data, hydratedFromRemote: true }
        saveLocalSettings(extractPersisted(merged))
        return merged
      })
    } catch {
      set({ hydratedFromRemote: true })
    }
  },

  exportConfigPackage: () => {
    const snap = extractPersisted(get())
    return JSON.stringify(
      {
        version: 'skybot-settings-1',
        exportedAt: new Date().toISOString(),
        settings: snap,
      },
      null,
      2,
    )
  },

  importConfigPackage: (jsonText) => {
    try {
      const parsed = JSON.parse(jsonText) as { settings?: Partial<SettingsPersistedState> } | Partial<SettingsPersistedState>
      const payload = ('settings' in parsed && parsed.settings && typeof parsed.settings === 'object')
        ? parsed.settings
        : (parsed as Partial<SettingsPersistedState>)
      if (!payload || typeof payload !== 'object') {
        return { ok: false, error: '配置包格式无效' }
      }
      get().updateSettings(payload)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as Error).message || 'JSON 解析失败' }
    }
  },
}))
