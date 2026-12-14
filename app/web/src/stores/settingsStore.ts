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
  models?: string[]
  enabled?: boolean
  status?: 'ok' | 'untested' | 'error'
}

export interface LinkedAccountRecord {
  id: 'slack' | 'github' | 'linear' | 'discord'
  name: string
  connected: boolean
  handle?: string
}

// ── Backend /api/p1/settings & /api/p1/usage contracts ───────────────────────

export const P1_SETTINGS_ENDPOINT = '/api/p1/settings'
export const P1_PROVIDERS_ENDPOINT = '/api/p1/settings/providers'
export const P1_PROVIDERS_SCAN_ENDPOINT = '/api/p1/settings/providers/scan'
export const P1_USAGE_ENDPOINT = '/api/p1/usage'

export interface P1SettingsPreferences {
  agents: {
    default_agent: string
    auto_update: boolean
    strict_selected_model: boolean
    items: Array<{ id: string; enabled: boolean; thinking: boolean; weight: number }>
  }
  plugins: {
    connectors: Record<string, boolean>
    skills: Record<string, boolean>
    custom_plugins: Array<Record<string, unknown>>
  }
  appearance: {
    theme: string
    follow_system: boolean
    language: 'zh' | 'en' | 'ja'
    font_size: 'standard' | 'large' | 'xlarge'
    reduced_motion: boolean
    show_dynamic_island: boolean
    sound_enabled: boolean
  }
  spaces: {
    flow: Record<string, unknown>
    studio: {
      permission_mode: StudioPermissionLevel
      workspace_base: string
      [key: string]: unknown
    }
  }
}

export interface P1ProviderRecord {
  id: string
  name: string
  base_url: string
  api_key: string
  models: string[]
  enabled: boolean
}

export interface P1ProviderCreatePayload {
  id: string
  name: string
  base_url: string
  api_key: string
  models?: string[]
  enabled?: boolean
}

export interface P1ProviderUpdatePayload {
  name?: string
  base_url?: string
  api_key?: string
  models?: string[]
  enabled?: boolean
}

export interface P1ProviderScanPayload {
  base_url: string
  api_key: string
}

export interface P1ProviderScanResponse {
  models: string[]
}

export type P1UsageRange = '1d' | '7d' | '30d' | '90d'

export interface P1UsageResponse {
  summary: {
    total_tokens: number
    request_count: number
    estimated_cost: number
    cache_hit_rate: number
  }
  daily_series: Array<{
    date: string
    agent_id: string | null
    model_id: string | null
    total_tokens: number
    request_count: number
  }>
  recent_calls: Array<{
    timestamp: string
    agent_id: string
    model_id: string
    total_tokens: number
    input_tokens: number
    cache_read_tokens: number
  }>
  by_agent: Array<{
    agent_id: string
    total_tokens: number
    share: number
  }>
}

async function parseP1Json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `请求失败（HTTP ${res.status}）`
    try {
      const body = (await res.json()) as { message?: string; detail?: string }
      if (typeof body?.message === 'string' && body.message) msg = body.message
      else if (typeof body?.detail === 'string' && body.detail) msg = body.detail
    } catch {
      // ignore non-json error body
    }
    throw new Error(msg)
  }
  return (await res.json()) as T
}

export async function fetchP1SettingsApi(): Promise<P1SettingsPreferences> {
  const res = await fetch(P1_SETTINGS_ENDPOINT)
  return parseP1Json<P1SettingsPreferences>(res)
}

export async function updateP1SettingsApi(
  changes: Record<string, unknown>,
): Promise<P1SettingsPreferences> {
  const res = await fetch(P1_SETTINGS_ENDPOINT, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(changes),
  })
  return parseP1Json<P1SettingsPreferences>(res)
}

export async function fetchP1ProvidersApi(): Promise<P1ProviderRecord[]> {
  const res = await fetch(P1_PROVIDERS_ENDPOINT)
  return parseP1Json<P1ProviderRecord[]>(res)
}

export async function createP1ProviderApi(
  payload: P1ProviderCreatePayload,
): Promise<P1ProviderRecord> {
  const res = await fetch(P1_PROVIDERS_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: payload.id,
      name: payload.name,
      base_url: payload.base_url,
      api_key: payload.api_key,
      models: payload.models ?? [],
      enabled: payload.enabled ?? true,
    }),
  })
  return parseP1Json<P1ProviderRecord>(res)
}

export async function updateP1ProviderApi(
  providerId: string,
  changes: P1ProviderUpdatePayload,
): Promise<P1ProviderRecord> {
  const res = await fetch(`${P1_PROVIDERS_ENDPOINT}/${encodeURIComponent(providerId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(changes),
  })
  return parseP1Json<P1ProviderRecord>(res)
}

export async function deleteP1ProviderApi(
  providerId: string,
): Promise<{ deleted: boolean }> {
  const res = await fetch(`${P1_PROVIDERS_ENDPOINT}/${encodeURIComponent(providerId)}`, {
    method: 'DELETE',
  })
  return parseP1Json<{ deleted: boolean }>(res)
}

export async function scanP1ProviderApi(
  payload: P1ProviderScanPayload,
): Promise<P1ProviderScanResponse> {
  const res = await fetch(P1_PROVIDERS_SCAN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseP1Json<P1ProviderScanResponse>(res)
}

export async function fetchP1UsageApi(
  range: P1UsageRange = '7d',
): Promise<P1UsageResponse> {
  const res = await fetch(`${P1_USAGE_ENDPOINT}?range=${encodeURIComponent(range)}`)
  return parseP1Json<P1UsageResponse>(res)
}

// ── Persisted store state ────────────────────────────────────────────────────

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

const VALID_THEMES: ReadonlySet<string> = new Set<AppearanceThemeId>([
  'light', 'solarized', 'dark', 'darcula', 'one-dark', 'dracula', 'nord', 'tokyo-night',
])

function buildP1PreferencesPatch(
  patch: Partial<SettingsPersistedState>,
  fullState: SettingsPersistedState,
): Record<string, unknown> | null {
  const payload: Record<string, unknown> = {}

  const agentsPatch: Record<string, unknown> = {}
  if (patch.defaultAgentId !== undefined && patch.defaultAgentId.trim()) {
    agentsPatch.default_agent = patch.defaultAgentId.trim()
  }
  if (patch.autoUpdateAgents !== undefined) {
    agentsPatch.auto_update = Boolean(patch.autoUpdateAgents)
  }
  if (patch.strictSelectedModel !== undefined) {
    agentsPatch.strict_selected_model = Boolean(patch.strictSelectedModel)
  }
  if (patch.agentOverrides !== undefined) {
    agentsPatch.items = Object.entries(fullState.agentOverrides)
      .filter(([id]) => id.trim().length > 0)
      .map(([id, item], idx) => ({
        id: id.trim(),
        enabled: Boolean(item.menuVisible),
        thinking: Boolean(item.thinkingEnabled),
        weight: idx,
      }))
  }
  if (Object.keys(agentsPatch).length > 0) payload.agents = agentsPatch

  const pluginsPatch: Record<string, unknown> = {}
  if (patch.builtinPluginEnabled !== undefined || patch.connectedPopularPlugins !== undefined) {
    pluginsPatch.connectors = {
      ...fullState.builtinPluginEnabled,
      ...fullState.connectedPopularPlugins,
    }
  }
  if (Object.keys(pluginsPatch).length > 0) payload.plugins = pluginsPatch

  const appearancePatch: Record<string, unknown> = {}
  if (patch.themeId !== undefined) appearancePatch.theme = patch.themeId
  if (patch.followSystem !== undefined) appearancePatch.follow_system = Boolean(patch.followSystem)
  if (patch.language !== undefined) appearancePatch.language = patch.language
  if (patch.fontSize !== undefined) appearancePatch.font_size = patch.fontSize
  if (patch.motion !== undefined) appearancePatch.reduced_motion = patch.motion === 'reduced'
  if (patch.showDynamicIsland !== undefined) appearancePatch.show_dynamic_island = Boolean(patch.showDynamicIsland)
  if (patch.taskNotifySound !== undefined) appearancePatch.sound_enabled = Boolean(patch.taskNotifySound)
  if (Object.keys(appearancePatch).length > 0) payload.appearance = appearancePatch

  const spacesPatch: Record<string, unknown> = {}
  if (patch.flowDefaultModel !== undefined || patch.flowAutoMemoryDigest !== undefined) {
    spacesPatch.flow = {
      default_model: fullState.flowDefaultModel,
      auto_memory_digest: fullState.flowAutoMemoryDigest,
    }
  }
  if (patch.studioDefaultPermission !== undefined || patch.studioWorkspaceBase !== undefined) {
    const studioPatch: Record<string, unknown> = {}
    if (patch.studioDefaultPermission !== undefined) {
      studioPatch.permission_mode = patch.studioDefaultPermission
    }
    if (patch.studioWorkspaceBase !== undefined) {
      studioPatch.workspace_base = patch.studioWorkspaceBase
    }
    spacesPatch.studio = studioPatch
  }
  if (Object.keys(spacesPatch).length > 0) payload.spaces = spacesPatch

  return Object.keys(payload).length > 0 ? payload : null
}

function mapP1PreferencesToLocalPatch(
  remote: P1SettingsPreferences,
  current: SettingsPersistedState,
): Partial<SettingsPersistedState> {
  const next: Partial<SettingsPersistedState> = {}

  if (remote.agents) {
    if (remote.agents.default_agent) next.defaultAgentId = remote.agents.default_agent
    next.autoUpdateAgents = Boolean(remote.agents.auto_update)
    next.strictSelectedModel = Boolean(remote.agents.strict_selected_model)
    if (Array.isArray(remote.agents.items) && remote.agents.items.length > 0) {
      const merged = { ...current.agentOverrides }
      for (const item of remote.agents.items) {
        const prev = merged[item.id] ?? {
          sourceMode: 'local_account' as AgentSourceMode,
          thinkingEnabled: false,
          menuVisible: true,
        }
        merged[item.id] = {
          ...prev,
          menuVisible: Boolean(item.enabled),
          thinkingEnabled: Boolean(item.thinking),
        }
      }
      next.agentOverrides = merged
    }
  }

  if (remote.plugins?.connectors && typeof remote.plugins.connectors === 'object') {
    const builtinNext = { ...current.builtinPluginEnabled }
    const popularNext = { ...current.connectedPopularPlugins }
    for (const [k, v] of Object.entries(remote.plugins.connectors)) {
      if (k.startsWith('pop-')) popularNext[k] = Boolean(v)
      else builtinNext[k] = Boolean(v)
    }
    next.builtinPluginEnabled = builtinNext
    next.connectedPopularPlugins = popularNext
  }

  if (remote.appearance) {
    if (VALID_THEMES.has(remote.appearance.theme)) {
      next.themeId = remote.appearance.theme as AppearanceThemeId
    }
    next.followSystem = Boolean(remote.appearance.follow_system)
    if (remote.appearance.language === 'zh' || remote.appearance.language === 'en' || remote.appearance.language === 'ja') {
      next.language = remote.appearance.language
    }
    if (remote.appearance.font_size === 'standard' || remote.appearance.font_size === 'large' || remote.appearance.font_size === 'xlarge') {
      next.fontSize = remote.appearance.font_size
    }
    next.motion = remote.appearance.reduced_motion ? 'reduced' : 'standard'
    next.showDynamicIsland = Boolean(remote.appearance.show_dynamic_island)
    next.taskNotifySound = Boolean(remote.appearance.sound_enabled)
  }

  if (remote.spaces?.flow && typeof remote.spaces.flow === 'object') {
    const f = remote.spaces.flow
    if (typeof f.default_model === 'string') next.flowDefaultModel = f.default_model
    if (typeof f.auto_memory_digest === 'boolean') next.flowAutoMemoryDigest = f.auto_memory_digest
  }

  if (remote.spaces?.studio) {
    if (typeof remote.spaces.studio.workspace_base === 'string') {
      next.studioWorkspaceBase = remote.spaces.studio.workspace_base
    }
    if (remote.spaces.studio.permission_mode) {
      next.studioDefaultPermission = remote.spaces.studio.permission_mode
    }
  }

  return next
}

let remoteSyncSupported: boolean | null = null

async function trySyncRemoteSettings(
  patch: Partial<SettingsPersistedState>,
  fullState: SettingsPersistedState,
): Promise<void> {
  if (remoteSyncSupported === false) return
  const p1Patch = buildP1PreferencesPatch(patch, fullState)
  if (!p1Patch) return
  try {
    const res = await fetch(P1_SETTINGS_ENDPOINT, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p1Patch),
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
  p1Providers: P1ProviderRecord[]
  p1Usage: P1UsageResponse | null
  updateSettings: (patch: Partial<SettingsPersistedState>) => void
  setAgentOverride: (agentId: string, patch: Partial<AgentRowOverride>) => void
  toggleBuiltinPlugin: (id: string) => void
  togglePopularPlugin: (id: string) => void
  toggleLinkedAccount: (id: LinkedAccountRecord['id']) => void
  hydrateFromRemote: () => Promise<void>
  loadP1Providers: () => Promise<P1ProviderRecord[]>
  addP1Provider: (payload: P1ProviderCreatePayload) => Promise<P1ProviderRecord>
  editP1Provider: (providerId: string, changes: P1ProviderUpdatePayload) => Promise<P1ProviderRecord>
  removeP1Provider: (providerId: string) => Promise<void>
  scanP1Provider: (payload: P1ProviderScanPayload) => Promise<string[]>
  loadP1Usage: (range?: P1UsageRange) => Promise<P1UsageResponse | null>
  exportConfigPackage: () => string
  importConfigPackage: (jsonText: string) => { ok: boolean; error?: string }
}

const initial = loadLocalSettings()

export const useSettingsStore = create<SettingsStoreState>((set, get) => ({
  ...initial,
  hydratedFromRemote: false,
  p1Providers: [],
  p1Usage: null,

  updateSettings: (patch) => {
    let nextSnapshot: SettingsPersistedState | null = null
    set(state => {
      const next = { ...state, ...patch }
      nextSnapshot = extractPersisted(next)
      saveLocalSettings(nextSnapshot)
      return patch
    })
    if (nextSnapshot) {
      void trySyncRemoteSettings(patch, nextSnapshot)
    }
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
      const res = await fetch(P1_SETTINGS_ENDPOINT)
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
      const data = (await res.json()) as P1SettingsPreferences
      set(state => {
        const mapped = mapP1PreferencesToLocalPatch(data, extractPersisted(state))
        const merged = { ...state, ...mapped, hydratedFromRemote: true }
        saveLocalSettings(extractPersisted(merged))
        return merged
      })
    } catch {
      set({ hydratedFromRemote: true })
    }
  },

  loadP1Providers: async () => {
    const list = await fetchP1ProvidersApi()
    set({ p1Providers: list })
    return list
  },

  addP1Provider: async (payload) => {
    const created = await createP1ProviderApi(payload)
    set(s => ({ p1Providers: [...s.p1Providers.filter(p => p.id !== created.id), created] }))
    return created
  },

  editP1Provider: async (providerId, changes) => {
    const updated = await updateP1ProviderApi(providerId, changes)
    set(s => ({
      p1Providers: s.p1Providers.map(p => (p.id === providerId ? updated : p)),
    }))
    return updated
  },

  removeP1Provider: async (providerId) => {
    await deleteP1ProviderApi(providerId)
    set(s => ({
      p1Providers: s.p1Providers.filter(p => p.id !== providerId),
    }))
  },

  scanP1Provider: async (payload) => {
    const res = await scanP1ProviderApi(payload)
    return res.models ?? []
  },

  loadP1Usage: async (range = '7d') => {
    try {
      const data = await fetchP1UsageApi(range)
      set({ p1Usage: data })
      return data
    } catch {
      return null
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
