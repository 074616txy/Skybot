import { create } from 'zustand'
import {
  createStudioProject as apiCreateStudioProject,
  createStudioProjectGroup as apiCreateStudioProjectGroup,
  getFlowBot,
  getFlowBotMemory,
  getFlowBotMemoryTopic,
  getFlowBotSoul,
  getStudioProject,
  getStudioProjectBot,
  getStudioProjectBotMemory,
  getStudioProjectBotMemoryTopic,
  getStudioProjectBotSoul,
  getStudioProjectGroup,
  initFlowBot as apiInitFlowBot,
  initStudioProjectBot as apiInitStudioProjectBot,
  isP1ApiError,
  isP1StorageNotConfiguredError,
  isP1VersionConflictError,
  listFlowBotMemoryTopics,
  listFlowBotsWithDetails,
  listStudioProjectBotMemoryTopics,
  listStudioProjectBotsWithDetails,
  listStudioProjectGroupsWithDetails,
  listStudioProjectsWithDetails,
  P1VersionConflictError,
  putFlowBotMemory,
  putFlowBotMemoryTopic,
  putFlowBotSoul,
  putStudioProjectBotMemory,
  putStudioProjectBotMemoryTopic,
  putStudioProjectBotSoul,
  updateFlowBot as apiUpdateFlowBot,
  updateStudioProject as apiUpdateStudioProject,
  updateStudioProjectBot as apiUpdateStudioProjectBot,
  updateStudioProjectGroup as apiUpdateStudioProjectGroup,
} from '../api/p1Api'
import type {
  P1BatchFailure,
  P1BotInitRequest,
  P1BotUpdateRequest,
  P1BotView,
  P1GroupCreateRequest,
  P1GroupUpdateRequest,
  P1GroupView,
  P1ProjectCreateRequest,
  P1ProjectUpdateRequest,
  P1ProjectView,
  P1TextView,
} from '../types/p1Api'

export interface P1BotTarget {
  scope: 'personal' | 'project'
  botId: string
  projectId?: string | null
}

export interface P1BotDocsState {
  soul: P1TextView | null
  memory: P1TextView | null
  topics: string[]
  topicDocs: Record<string, P1TextView | null>
  loading: boolean
  error: string | null
}

export type P1MutationResult<T> =
  | { ok: true; data: T }
  | { ok: false; conflict: P1VersionConflictError; latest: T | null }
  | { ok: false; error: Error; message: string }

export function p1BotTargetKey(target: P1BotTarget): string {
  return target.scope === 'project'
    ? `project:${target.projectId ?? 'unknown'}:${target.botId}`
    : `personal:${target.botId}`
}

const EMPTY_DOCS: P1BotDocsState = {
  soul: null,
  memory: null,
  topics: [],
  topicDocs: {},
  loading: false,
  error: null,
}

function getErrorMessage(err: unknown): string {
  if (isP1ApiError(err)) return err.userHint
  if (err instanceof Error) return err.message
  return String(err)
}

interface P1WorkspaceState {
  // Global 503 storage_not_configured hint
  storageError: string | null
  setStorageError: (msg: string | null) => void
  clearStorageError: () => void

  // Flow personal bots
  flowBots: P1BotView[]
  flowBotFailures: P1BatchFailure[]
  flowLoading: boolean
  flowLoaded: boolean
  flowError: string | null
  selectedFlowBotId: string | null
  setSelectedFlowBotId: (botId: string | null) => void
  loadFlowBots: () => Promise<P1BotView[]>
  initFlowBot: (payload: P1BotInitRequest) => Promise<P1MutationResult<P1BotView>>
  updateFlowBot: (botId: string, payload: P1BotUpdateRequest) => Promise<P1MutationResult<P1BotView>>

  // Studio projects
  studioProjects: P1ProjectView[]
  studioProjectFailures: P1BatchFailure[]
  studioProjectsLoading: boolean
  studioProjectsLoaded: boolean
  studioError: string | null
  selectedStudioProjectId: string | null
  setSelectedStudioProjectId: (projectId: string | null) => void
  loadStudioProjects: () => Promise<P1ProjectView[]>
  createStudioProject: (payload: P1ProjectCreateRequest) => Promise<P1MutationResult<P1ProjectView>>
  updateStudioProject: (
    projectId: string,
    payload: P1ProjectUpdateRequest,
  ) => Promise<P1MutationResult<P1ProjectView>>

  // Studio project bots (per project)
  studioBotsByProject: Record<string, P1BotView[]>
  studioBotFailuresByProject: Record<string, P1BatchFailure[]>
  studioBotsLoadingByProject: Record<string, boolean>
  /** Selected bot_id for Studio chat; null means omit bot_id (fallback to default_manager_bot). */
  selectedStudioBotIdByProject: Record<string, string | null>
  setSelectedStudioBotId: (projectId: string, botId: string | null) => void
  loadStudioProjectBots: (projectId: string) => Promise<P1BotView[]>
  initStudioProjectBot: (
    projectId: string,
    payload: P1BotInitRequest,
  ) => Promise<P1MutationResult<P1BotView>>
  updateStudioProjectBot: (
    projectId: string,
    botId: string,
    payload: P1BotUpdateRequest,
  ) => Promise<P1MutationResult<P1BotView>>

  // Studio project groups (per project)
  studioGroupsByProject: Record<string, P1GroupView[]>
  studioGroupFailuresByProject: Record<string, P1BatchFailure[]>
  studioGroupsLoadingByProject: Record<string, boolean>
  loadStudioProjectGroups: (projectId: string) => Promise<P1GroupView[]>
  createStudioProjectGroup: (
    projectId: string,
    payload: P1GroupCreateRequest,
  ) => Promise<P1MutationResult<P1GroupView>>
  updateStudioProjectGroup: (
    projectId: string,
    groupId: string,
    payload: P1GroupUpdateRequest,
  ) => Promise<P1MutationResult<P1GroupView>>

  // Bot documents: SOUL.md, MEMORY.md, memory/topics/{topic}.md
  docsByBot: Record<string, P1BotDocsState>
  loadBotDocuments: (target: P1BotTarget) => Promise<void>
  loadBotTopicDoc: (target: P1BotTarget, topic: string) => Promise<P1TextView | null>
  saveBotSoul: (
    target: P1BotTarget,
    content: string,
    expectedEtag: string | null,
  ) => Promise<P1MutationResult<P1TextView>>
  saveBotMemory: (
    target: P1BotTarget,
    content: string,
    expectedEtag: string | null,
  ) => Promise<P1MutationResult<P1TextView>>
  saveBotTopicDoc: (
    target: P1BotTarget,
    topic: string,
    content: string,
    expectedEtag: string | null,
  ) => Promise<P1MutationResult<P1TextView>>
}

const STORAGE_FLOW_BOT_KEY = 'skybot.p1_selected_flow_bot'
const STORAGE_STUDIO_PROJECT_KEY = 'skybot.p1_selected_studio_project'

function loadStoredString(key: string): string | null {
  try {
    const val = localStorage.getItem(key)
    return val && val.trim() ? val.trim() : null
  } catch {
    return null
  }
}

function saveStoredString(key: string, value: string | null) {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {}
}

export const useP1WorkspaceStore = create<P1WorkspaceState>((set, get) => {
  function captureStorageError(err: unknown) {
    if (isP1StorageNotConfiguredError(err)) {
      set({ storageError: err.userHint })
    }
  }

  return {
    storageError: null,
    setStorageError: (msg) => set({ storageError: msg }),
    clearStorageError: () => set({ storageError: null }),

    // ── Flow Personal Bots ──────────────────────────────────────────────────

    flowBots: [],
    flowBotFailures: [],
    flowLoading: false,
    flowLoaded: false,
    flowError: null,
    selectedFlowBotId: loadStoredString(STORAGE_FLOW_BOT_KEY),

    setSelectedFlowBotId: (botId) => {
      saveStoredString(STORAGE_FLOW_BOT_KEY, botId)
      set({ selectedFlowBotId: botId })
    },

    loadFlowBots: async () => {
      set({ flowLoading: true, flowError: null })
      try {
        const res = await listFlowBotsWithDetails()
        const storageFail = res.failures.find(f => isP1StorageNotConfiguredError(f.error))
        if (storageFail && isP1StorageNotConfiguredError(storageFail.error)) {
          set({ storageError: storageFail.error.userHint })
        } else {
          set({ storageError: null })
        }
        set(s => {
          const prevSel = s.selectedFlowBotId
          const nextSel = prevSel && res.items.some(b => b.id === prevSel)
            ? prevSel
            : (res.items[0]?.id ?? null)
          saveStoredString(STORAGE_FLOW_BOT_KEY, nextSel)
          return {
            flowBots: res.items,
            flowBotFailures: res.failures,
            flowLoading: false,
            flowLoaded: true,
            selectedFlowBotId: nextSel,
          }
        })
        return res.items
      } catch (err) {
        captureStorageError(err)
        const is503 = isP1StorageNotConfiguredError(err)
        const msg = is503 ? null : getErrorMessage(err)
        set({ flowLoading: false, flowLoaded: true, flowError: msg })
        return get().flowBots
      }
    },

    initFlowBot: async (payload) => {
      try {
        const created = await apiInitFlowBot(payload)
        set(s => {
          const exists = s.flowBots.some(b => b.id === created.id)
          const nextBots = exists
            ? s.flowBots.map(b => (b.id === created.id ? created : b))
            : [...s.flowBots, created].sort((a, b) => a.id.localeCompare(b.id))
          saveStoredString(STORAGE_FLOW_BOT_KEY, created.id)
          return {
            storageError: null,
            flowBots: nextBots,
            selectedFlowBotId: created.id,
          }
        })
        return { ok: true, data: created }
      } catch (err) {
        captureStorageError(err)
        if (isP1VersionConflictError(err)) {
          let latest: P1BotView | null = null
          try {
            latest = await getFlowBot(payload.id)
          } catch {}
          return { ok: false, conflict: err, latest }
        }
        return { ok: false, error: err instanceof Error ? err : new Error(String(err)), message: getErrorMessage(err) }
      }
    },

    updateFlowBot: async (botId, payload) => {
      try {
        const updated = await apiUpdateFlowBot(botId, payload)
        set(s => ({
          storageError: null,
          flowBots: s.flowBots.map(b => (b.id === updated.id ? updated : b)),
        }))
        return { ok: true, data: updated }
      } catch (err) {
        captureStorageError(err)
        if (isP1VersionConflictError(err)) {
          let latest: P1BotView | null = null
          try {
            latest = await getFlowBot(botId)
            set(s => ({
              flowBots: s.flowBots.map(b => (b.id === latest!.id ? latest! : b)),
            }))
          } catch {}
          return { ok: false, conflict: err, latest }
        }
        return { ok: false, error: err instanceof Error ? err : new Error(String(err)), message: getErrorMessage(err) }
      }
    },

    // ── Studio Projects ─────────────────────────────────────────────────────

    studioProjects: [],
    studioProjectFailures: [],
    studioProjectsLoading: false,
    studioProjectsLoaded: false,
    studioError: null,
    selectedStudioProjectId: loadStoredString(STORAGE_STUDIO_PROJECT_KEY),

    setSelectedStudioProjectId: (projectId) => {
      saveStoredString(STORAGE_STUDIO_PROJECT_KEY, projectId)
      set({ selectedStudioProjectId: projectId })
    },

    loadStudioProjects: async () => {
      set({ studioProjectsLoading: true, studioError: null })
      try {
        const res = await listStudioProjectsWithDetails()
        const storageFail = res.failures.find(f => isP1StorageNotConfiguredError(f.error))
        if (storageFail && isP1StorageNotConfiguredError(storageFail.error)) {
          set({ storageError: storageFail.error.userHint })
        } else {
          set({ storageError: null })
        }
        set(s => {
          const prevSel = s.selectedStudioProjectId
          const nextSel = prevSel && res.items.some(p => p.project_id === prevSel)
            ? prevSel
            : (res.items[0]?.project_id ?? null)
          saveStoredString(STORAGE_STUDIO_PROJECT_KEY, nextSel)
          return {
            studioProjects: res.items,
            studioProjectFailures: res.failures,
            studioProjectsLoading: false,
            studioProjectsLoaded: true,
            selectedStudioProjectId: nextSel,
          }
        })
        return res.items
      } catch (err) {
        captureStorageError(err)
        const is503 = isP1StorageNotConfiguredError(err)
        const msg = is503 ? null : getErrorMessage(err)
        set({ studioProjectsLoading: false, studioProjectsLoaded: true, studioError: msg })
        return get().studioProjects
      }
    },

    createStudioProject: async (payload) => {
      try {
        const created = await apiCreateStudioProject(payload)
        set(s => {
          const next = [...s.studioProjects.filter(p => p.project_id !== created.project_id), created]
            .sort((a, b) => a.project_id.localeCompare(b.project_id))
          saveStoredString(STORAGE_STUDIO_PROJECT_KEY, created.project_id)
          return {
            storageError: null,
            studioProjects: next,
            selectedStudioProjectId: created.project_id,
          }
        })
        return { ok: true, data: created }
      } catch (err) {
        captureStorageError(err)
        if (isP1VersionConflictError(err)) {
          let latest: P1ProjectView | null = null
          try {
            latest = await getStudioProject(payload.project_id)
          } catch {}
          return { ok: false, conflict: err, latest }
        }
        return { ok: false, error: err instanceof Error ? err : new Error(String(err)), message: getErrorMessage(err) }
      }
    },

    updateStudioProject: async (projectId, payload) => {
      try {
        const updated = await apiUpdateStudioProject(projectId, payload)
        set(s => ({
          storageError: null,
          studioProjects: s.studioProjects.map(p => (p.project_id === updated.project_id ? updated : p)),
        }))
        return { ok: true, data: updated }
      } catch (err) {
        captureStorageError(err)
        if (isP1VersionConflictError(err)) {
          let latest: P1ProjectView | null = null
          try {
            latest = await getStudioProject(projectId)
            set(s => ({
              studioProjects: s.studioProjects.map(p => (p.project_id === latest!.project_id ? latest! : p)),
            }))
          } catch {}
          return { ok: false, conflict: err, latest }
        }
        return { ok: false, error: err instanceof Error ? err : new Error(String(err)), message: getErrorMessage(err) }
      }
    },

    // ── Studio Project Bots ─────────────────────────────────────────────────

    studioBotsByProject: {},
    studioBotFailuresByProject: {},
    studioBotsLoadingByProject: {},
    selectedStudioBotIdByProject: {},

    setSelectedStudioBotId: (projectId, botId) => {
      set(s => ({
        selectedStudioBotIdByProject: {
          ...s.selectedStudioBotIdByProject,
          [projectId]: botId,
        },
      }))
    },

    loadStudioProjectBots: async (projectId) => {
      set(s => ({
        studioBotsLoadingByProject: { ...s.studioBotsLoadingByProject, [projectId]: true },
      }))
      try {
        const res = await listStudioProjectBotsWithDetails(projectId)
        set(s => ({
          studioBotsByProject: { ...s.studioBotsByProject, [projectId]: res.items },
          studioBotFailuresByProject: { ...s.studioBotFailuresByProject, [projectId]: res.failures },
          studioBotsLoadingByProject: { ...s.studioBotsLoadingByProject, [projectId]: false },
        }))
        return res.items
      } catch (err) {
        captureStorageError(err)
        set(s => ({
          studioBotsLoadingByProject: { ...s.studioBotsLoadingByProject, [projectId]: false },
        }))
        return get().studioBotsByProject[projectId] ?? []
      }
    },

    initStudioProjectBot: async (projectId, payload) => {
      try {
        const created = await apiInitStudioProjectBot(projectId, payload)
        set(s => {
          const prev = s.studioBotsByProject[projectId] ?? []
          const exists = prev.some(b => b.id === created.id)
          const next = exists
            ? prev.map(b => (b.id === created.id ? created : b))
            : [...prev, created].sort((a, b) => a.id.localeCompare(b.id))
          return {
            storageError: null,
            studioBotsByProject: { ...s.studioBotsByProject, [projectId]: next },
          }
        })
        return { ok: true, data: created }
      } catch (err) {
        captureStorageError(err)
        if (isP1VersionConflictError(err)) {
          let latest: P1BotView | null = null
          try {
            latest = await getStudioProjectBot(projectId, payload.id)
          } catch {}
          return { ok: false, conflict: err, latest }
        }
        return { ok: false, error: err instanceof Error ? err : new Error(String(err)), message: getErrorMessage(err) }
      }
    },

    updateStudioProjectBot: async (projectId, botId, payload) => {
      try {
        const updated = await apiUpdateStudioProjectBot(projectId, botId, payload)
        set(s => ({
          storageError: null,
          studioBotsByProject: {
            ...s.studioBotsByProject,
            [projectId]: (s.studioBotsByProject[projectId] ?? []).map(b => (b.id === updated.id ? updated : b)),
          },
        }))
        return { ok: true, data: updated }
      } catch (err) {
        captureStorageError(err)
        if (isP1VersionConflictError(err)) {
          let latest: P1BotView | null = null
          try {
            latest = await getStudioProjectBot(projectId, botId)
            set(s => ({
              studioBotsByProject: {
                ...s.studioBotsByProject,
                [projectId]: (s.studioBotsByProject[projectId] ?? []).map(b => (b.id === latest!.id ? latest! : b)),
              },
            }))
          } catch {}
          return { ok: false, conflict: err, latest }
        }
        return { ok: false, error: err instanceof Error ? err : new Error(String(err)), message: getErrorMessage(err) }
      }
    },

    // ── Studio Project Groups ───────────────────────────────────────────────

    studioGroupsByProject: {},
    studioGroupFailuresByProject: {},
    studioGroupsLoadingByProject: {},

    loadStudioProjectGroups: async (projectId) => {
      set(s => ({
        studioGroupsLoadingByProject: { ...s.studioGroupsLoadingByProject, [projectId]: true },
      }))
      try {
        const res = await listStudioProjectGroupsWithDetails(projectId)
        set(s => ({
          studioGroupsByProject: { ...s.studioGroupsByProject, [projectId]: res.items },
          studioGroupFailuresByProject: { ...s.studioGroupFailuresByProject, [projectId]: res.failures },
          studioGroupsLoadingByProject: { ...s.studioGroupsLoadingByProject, [projectId]: false },
        }))
        return res.items
      } catch (err) {
        captureStorageError(err)
        set(s => ({
          studioGroupsLoadingByProject: { ...s.studioGroupsLoadingByProject, [projectId]: false },
        }))
        return get().studioGroupsByProject[projectId] ?? []
      }
    },

    createStudioProjectGroup: async (projectId, payload) => {
      try {
        const created = await apiCreateStudioProjectGroup(projectId, payload)
        set(s => {
          const prev = s.studioGroupsByProject[projectId] ?? []
          const next = [...prev.filter(g => g.group_id !== created.group_id), created]
            .sort((a, b) => a.group_id.localeCompare(b.group_id))
          return {
            storageError: null,
            studioGroupsByProject: { ...s.studioGroupsByProject, [projectId]: next },
          }
        })
        return { ok: true, data: created }
      } catch (err) {
        captureStorageError(err)
        if (isP1VersionConflictError(err)) {
          let latest: P1GroupView | null = null
          try {
            latest = await getStudioProjectGroup(projectId, payload.group_id)
          } catch {}
          return { ok: false, conflict: err, latest }
        }
        return { ok: false, error: err instanceof Error ? err : new Error(String(err)), message: getErrorMessage(err) }
      }
    },

    updateStudioProjectGroup: async (projectId, groupId, payload) => {
      try {
        const updated = await apiUpdateStudioProjectGroup(projectId, groupId, payload)
        set(s => ({
          storageError: null,
          studioGroupsByProject: {
            ...s.studioGroupsByProject,
            [projectId]: (s.studioGroupsByProject[projectId] ?? []).map(g =>
              g.group_id === updated.group_id ? updated : g,
            ),
          },
        }))
        return { ok: true, data: updated }
      } catch (err) {
        captureStorageError(err)
        if (isP1VersionConflictError(err)) {
          let latest: P1GroupView | null = null
          try {
            latest = await getStudioProjectGroup(projectId, groupId)
            set(s => ({
              studioGroupsByProject: {
                ...s.studioGroupsByProject,
                [projectId]: (s.studioGroupsByProject[projectId] ?? []).map(g =>
                  g.group_id === latest!.group_id ? latest! : g,
                ),
              },
            }))
          } catch {}
          return { ok: false, conflict: err, latest }
        }
        return { ok: false, error: err instanceof Error ? err : new Error(String(err)), message: getErrorMessage(err) }
      }
    },

    // ── Bot Documents (SOUL.md / MEMORY.md / memory/topics) ─────────────────

    docsByBot: {},

    loadBotDocuments: async (target) => {
      const key = p1BotTargetKey(target)
      const prev = get().docsByBot[key] ?? EMPTY_DOCS
      set(s => ({
        docsByBot: { ...s.docsByBot, [key]: { ...prev, loading: true, error: null } },
      }))

      const isProject = target.scope === 'project' && !!target.projectId
      const [soulRes, memRes, topicsRes] = await Promise.allSettled([
        isProject ? getStudioProjectBotSoul(target.projectId!, target.botId) : getFlowBotSoul(target.botId),
        isProject ? getStudioProjectBotMemory(target.projectId!, target.botId) : getFlowBotMemory(target.botId),
        isProject ? listStudioProjectBotMemoryTopics(target.projectId!, target.botId) : listFlowBotMemoryTopics(target.botId),
      ])

      const errors: string[] = []
      let soul: P1TextView | null = null
      if (soulRes.status === 'fulfilled') {
        soul = soulRes.value
      } else {
        captureStorageError(soulRes.reason)
        if (!isP1StorageNotConfiguredError(soulRes.reason) && !(isP1ApiError(soulRes.reason) && soulRes.reason.status === 404)) {
          errors.push(`人设文档: ${getErrorMessage(soulRes.reason)}`)
        }
      }

      let memory: P1TextView | null = null
      if (memRes.status === 'fulfilled') {
        memory = memRes.value
      } else {
        captureStorageError(memRes.reason)
        if (!isP1StorageNotConfiguredError(memRes.reason) && !(isP1ApiError(memRes.reason) && memRes.reason.status === 404)) {
          errors.push(`记忆文档: ${getErrorMessage(memRes.reason)}`)
        }
      }

      let topics: string[] = prev.topics
      if (topicsRes.status === 'fulfilled') {
        topics = topicsRes.value.topics
      } else {
        captureStorageError(topicsRes.reason)
        if (!isP1StorageNotConfiguredError(topicsRes.reason) && !(isP1ApiError(topicsRes.reason) && topicsRes.reason.status === 404)) {
          errors.push(`主题列表: ${getErrorMessage(topicsRes.reason)}`)
        }
      }

      set(s => {
        const cur = s.docsByBot[key] ?? EMPTY_DOCS
        return {
          docsByBot: {
            ...s.docsByBot,
            [key]: {
              ...cur,
              soul,
              memory,
              topics,
              loading: false,
              error: errors.length > 0 ? errors.join('；') : null,
            },
          },
        }
      })
    },

    loadBotTopicDoc: async (target, topic) => {
      const key = p1BotTargetKey(target)
      const isProject = target.scope === 'project' && !!target.projectId
      try {
        const doc = isProject
          ? await getStudioProjectBotMemoryTopic(target.projectId!, target.botId, topic)
          : await getFlowBotMemoryTopic(target.botId, topic)
        set(s => {
          const cur = s.docsByBot[key] ?? EMPTY_DOCS
          return {
            docsByBot: {
              ...s.docsByBot,
              [key]: {
                ...cur,
                topicDocs: { ...cur.topicDocs, [topic]: doc },
              },
            },
          }
        })
        return doc
      } catch (err) {
        captureStorageError(err)
        if (isP1ApiError(err) && err.status === 404) {
          set(s => {
            const cur = s.docsByBot[key] ?? EMPTY_DOCS
            return {
              docsByBot: {
                ...s.docsByBot,
                [key]: {
                  ...cur,
                  topicDocs: { ...cur.topicDocs, [topic]: null },
                },
              },
            }
          })
          return null
        }
        throw err
      }
    },

    saveBotSoul: async (target, content, expectedEtag) => {
      const key = p1BotTargetKey(target)
      const isProject = target.scope === 'project' && !!target.projectId
      try {
        const saved = isProject
          ? await putStudioProjectBotSoul(target.projectId!, target.botId, { content, expected_etag: expectedEtag })
          : await putFlowBotSoul(target.botId, { content, expected_etag: expectedEtag })
        set(s => {
          const cur = s.docsByBot[key] ?? EMPTY_DOCS
          return {
            storageError: null,
            docsByBot: {
              ...s.docsByBot,
              [key]: { ...cur, soul: saved },
            },
          }
        })
        return { ok: true, data: saved }
      } catch (err) {
        captureStorageError(err)
        if (isP1VersionConflictError(err)) {
          let latest: P1TextView | null = null
          try {
            latest = isProject
              ? await getStudioProjectBotSoul(target.projectId!, target.botId)
              : await getFlowBotSoul(target.botId)
          } catch (refetchErr) {
            if (!(isP1ApiError(refetchErr) && refetchErr.status === 404)) {
              latest = null
            }
          }
          set(s => {
            const cur = s.docsByBot[key] ?? EMPTY_DOCS
            return {
              docsByBot: {
                ...s.docsByBot,
                [key]: { ...cur, soul: latest },
              },
            }
          })
          return { ok: false, conflict: err, latest }
        }
        return { ok: false, error: err instanceof Error ? err : new Error(String(err)), message: getErrorMessage(err) }
      }
    },

    saveBotMemory: async (target, content, expectedEtag) => {
      const key = p1BotTargetKey(target)
      const isProject = target.scope === 'project' && !!target.projectId
      try {
        const saved = isProject
          ? await putStudioProjectBotMemory(target.projectId!, target.botId, { content, expected_etag: expectedEtag })
          : await putFlowBotMemory(target.botId, { content, expected_etag: expectedEtag })
        set(s => {
          const cur = s.docsByBot[key] ?? EMPTY_DOCS
          return {
            storageError: null,
            docsByBot: {
              ...s.docsByBot,
              [key]: { ...cur, memory: saved },
            },
          }
        })
        return { ok: true, data: saved }
      } catch (err) {
        captureStorageError(err)
        if (isP1VersionConflictError(err)) {
          let latest: P1TextView | null = null
          try {
            latest = isProject
              ? await getStudioProjectBotMemory(target.projectId!, target.botId)
              : await getFlowBotMemory(target.botId)
          } catch (refetchErr) {
            if (!(isP1ApiError(refetchErr) && refetchErr.status === 404)) {
              latest = null
            }
          }
          set(s => {
            const cur = s.docsByBot[key] ?? EMPTY_DOCS
            return {
              docsByBot: {
                ...s.docsByBot,
                [key]: { ...cur, memory: latest },
              },
            }
          })
          return { ok: false, conflict: err, latest }
        }
        return { ok: false, error: err instanceof Error ? err : new Error(String(err)), message: getErrorMessage(err) }
      }
    },

    saveBotTopicDoc: async (target, topic, content, expectedEtag) => {
      const key = p1BotTargetKey(target)
      const isProject = target.scope === 'project' && !!target.projectId
      try {
        const saved = isProject
          ? await putStudioProjectBotMemoryTopic(target.projectId!, target.botId, topic, {
              content,
              expected_etag: expectedEtag,
            })
          : await putFlowBotMemoryTopic(target.botId, topic, {
              content,
              expected_etag: expectedEtag,
            })
        set(s => {
          const cur = s.docsByBot[key] ?? EMPTY_DOCS
          const nextTopics = cur.topics.includes(topic)
            ? cur.topics
            : [...cur.topics, topic].sort((a, b) => a.localeCompare(b))
          return {
            storageError: null,
            docsByBot: {
              ...s.docsByBot,
              [key]: {
                ...cur,
                topics: nextTopics,
                topicDocs: { ...cur.topicDocs, [topic]: saved },
              },
            },
          }
        })
        return { ok: true, data: saved }
      } catch (err) {
        captureStorageError(err)
        if (isP1VersionConflictError(err)) {
          let latest: P1TextView | null = null
          try {
            latest = isProject
              ? await getStudioProjectBotMemoryTopic(target.projectId!, target.botId, topic)
              : await getFlowBotMemoryTopic(target.botId, topic)
          } catch (refetchErr) {
            if (!(isP1ApiError(refetchErr) && refetchErr.status === 404)) {
              latest = null
            }
          }
          set(s => {
            const cur = s.docsByBot[key] ?? EMPTY_DOCS
            return {
              docsByBot: {
                ...s.docsByBot,
                [key]: {
                  ...cur,
                  topicDocs: { ...cur.topicDocs, [topic]: latest },
                },
              },
            }
          })
          return { ok: false, conflict: err, latest }
        }
        return { ok: false, error: err instanceof Error ? err : new Error(String(err)), message: getErrorMessage(err) }
      }
    },
  }
})
