import { create } from 'zustand'
import type {
  InboxCounts,
  InboxCreatePayload,
  InboxItemRecord,
  InboxResolvePayload,
  InboxStatus,
} from '../types/api'
import {
  createInboxItemApi,
  deleteInboxItemApi,
  fetchInbox,
  markAllInboxReadApi,
  replyInboxItemApi,
  resolveInboxItemApi,
  unarchiveInboxItemApi,
  updateInboxItemStatusApi,
} from '../api/skybotApi'

type ApprovalSyncListener = (approvalId: string, decision: 'approved' | 'rejected', scope?: 'once' | 'session') => void
let approvalSyncListener: ApprovalSyncListener | null = null
let sessionsSyncListener: (() => void) | null = null

export function registerApprovalSyncListener(fn: ApprovalSyncListener) {
  approvalSyncListener = fn
}

export function registerSessionsSyncListener(fn: () => void) {
  sessionsSyncListener = fn
}

const EMPTY_COUNTS: InboxCounts = {
  total: 0,
  needs_you: 0,
  in_progress: 0,
  unread: 0,
  done: 0,
  archived: 0,
  badge: 0,
}

const KIND_RANK: Record<string, number> = {
  approval: 0,
  action: 1,
  decision: 2,
  error: 3,
  mention: 4,
  result: 5,
}

const PRIO_RANK: Record<string, number> = {
  high: 0,
  normal: 1,
  low: 2,
}

/** 选出当前最高优先级的单条待你处理条目，供顶部灵动岛前哨消费。 */
export function selectTopNeedsYou(items: InboxItemRecord[]): InboxItemRecord | null {
  const pending = items.filter(it => it.status === 'needs_you')
  if (!pending.length) return null
  pending.sort((a, b) => {
    const kDiff = (KIND_RANK[a.kind] ?? 9) - (KIND_RANK[b.kind] ?? 9)
    if (kDiff !== 0) return kDiff
    const pDiff = (PRIO_RANK[a.priority] ?? 1) - (PRIO_RANK[b.priority] ?? 1)
    if (pDiff !== 0) return pDiff
    return (b.updated_at || '').localeCompare(a.updated_at || '')
  })
  return pending[0] ?? null
}

/** 选出最近一条正在后台推进的事项，供无阻塞项时的灵动岛 WORKING 指示使用。 */
export function selectTopInProgress(items: InboxItemRecord[]): InboxItemRecord | null {
  const running = items.filter(it => it.status === 'in_progress')
  if (!running.length) return null
  running.sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''))
  return running[0] ?? null
}

interface InboxState {
  items: InboxItemRecord[]
  counts: InboxCounts
  loading: boolean
  resolvingIds: Record<string, boolean>
  error: string | null

  loadInbox: () => Promise<void>
  createItem: (payload: InboxCreatePayload) => Promise<InboxItemRecord>
  resolveItem: (item: InboxItemRecord, payload: InboxResolvePayload) => Promise<InboxItemRecord>
  replyToItem: (itemId: string, message: string, resumeBot?: boolean) => Promise<InboxItemRecord>
  updateStatus: (itemId: string, status: InboxStatus) => Promise<void>
  unarchiveItem: (itemId: string) => Promise<InboxItemRecord>
  markAllRead: () => Promise<void>
  deleteItem: (itemId: string) => Promise<void>
}

export const useInboxStore = create<InboxState>((set, get) => ({
  items: [],
  counts: EMPTY_COUNTS,
  loading: false,
  resolvingIds: {},
  error: null,

  loadInbox: async () => {
    try {
      const data = await fetchInbox()
      set({ items: data.items ?? [], counts: data.counts ?? EMPTY_COUNTS, error: null })
    } catch (err) {
      set({ error: (err as Error).message || '加载收件箱失败' })
    }
  },

  createItem: async (payload) => {
    const created = await createInboxItemApi(payload)
    await get().loadInbox()
    return created
  },

  resolveItem: async (item, payload) => {
    if (get().resolvingIds[item.id]) return item
    set(s => ({ resolvingIds: { ...s.resolvingIds, [item.id]: true } }))

    if (item.approval_id && approvalSyncListener) {
      const dec: 'approved' | 'rejected' =
        payload.decision ?? (payload.option_id === 'rejected' ? 'rejected' : 'approved')
      const scope = payload.approval_scope ?? (payload.option_id === 'approved_session' ? 'session' : 'once')
      approvalSyncListener(item.approval_id, dec, scope)
    }

    try {
      const updated = await resolveInboxItemApi(item.id, payload)
      await get().loadInbox()
      return updated
    } finally {
      set(s => {
        const next = { ...s.resolvingIds }
        delete next[item.id]
        return { resolvingIds: next }
      })
    }
  },

  replyToItem: async (itemId, message, resumeBot = true) => {
    const updated = await replyInboxItemApi(itemId, { message, resume_bot: resumeBot })
    await get().loadInbox()
    sessionsSyncListener?.()
    return updated
  },

  updateStatus: async (itemId, status) => {
    await updateInboxItemStatusApi(itemId, status)
    await get().loadInbox()
    sessionsSyncListener?.()
  },

  unarchiveItem: async (itemId) => {
    const updated = await unarchiveInboxItemApi(itemId)
    await get().loadInbox()
    sessionsSyncListener?.()
    return updated
  },

  markAllRead: async () => {
    await markAllInboxReadApi()
    await get().loadInbox()
  },

  deleteItem: async (itemId) => {
    await deleteInboxItemApi(itemId)
    await get().loadInbox()
  },
}))
