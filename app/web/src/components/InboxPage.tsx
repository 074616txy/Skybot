import { useEffect, useMemo, useState } from 'react'
import {
  Archive,
  ArrowUpRight,
  Check,
  ChevronDown,
  Folder,
  Inbox,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { DotAvatar } from './chat/StatusIsland'
import { useBotStore } from '../stores/botStore'
import { useChatStreamStore } from '../stores/chatStreamStore'
import { useInboxStore } from '../stores/inboxStore'
import { useStore } from '../store'
import type { InboxItemRecord, InboxKind, InboxStatus } from '../types/api'

type FilterTab = 'all' | 'needs_you' | 'in_progress' | 'unread' | 'archived'

const KIND_META: Record<InboxKind, { label: string; badgeClass: string; borderAccent: string }> = {
  approval: {
    label: '高危审批',
    badgeClass: 'bg-[#EF4444]/15 border-[#EF4444]/35 text-[#FCA5A5]',
    borderAccent: 'border-l-2 border-l-[#EF4444]',
  },
  action: {
    label: '需你操作',
    badgeClass: 'bg-[#F59E0B]/15 border-[#F59E0B]/35 text-[#FCD34D]',
    borderAccent: 'border-l-2 border-l-[#F59E0B]',
  },
  decision: {
    label: '待你决策',
    badgeClass: 'bg-[#F59E0B]/15 border-[#F59E0B]/35 text-[#FCD34D]',
    borderAccent: 'border-l-2 border-l-[#F59E0B]',
  },
  error: {
    label: '执行异常',
    badgeClass: 'bg-[#EF4444]/15 border-[#EF4444]/35 text-[#FCA5A5]',
    borderAccent: 'border-l-2 border-l-[#EF4444]',
  },
  result: {
    label: '任务交付',
    badgeClass: 'bg-[#10B981]/15 border-[#10B981]/35 text-[#6EE7B7]',
    borderAccent: 'border-l-2 border-l-[#10B981]',
  },
  mention: {
    label: '提及你',
    badgeClass: 'bg-sky-500/15 border-sky-500/35 text-sky-300',
    borderAccent: 'border-l-2 border-l-sky-400',
  },
  task: {
    label: '助手事项',
    badgeClass: 'bg-[#10B981]/15 border-[#10B981]/35 text-[#6EE7B7]',
    borderAccent: 'border-l-2 border-l-[#10B981]',
  },
}

function formatRelativeTime(iso: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000))
  if (diffSec < 45) return '刚刚'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mi = String(date.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

export interface InboxPageProps {
  onNavigateToSource?: (item: InboxItemRecord) => void
}

export function InboxPage({ onNavigateToSource }: InboxPageProps) {
  const items = useInboxStore(s => s.items)
  const counts = useInboxStore(s => s.counts)
  const resolvingIds = useInboxStore(s => s.resolvingIds)
  const error = useInboxStore(s => s.error)
  const loadInbox = useInboxStore(s => s.loadInbox)
  const createItem = useInboxStore(s => s.createItem)
  const resolveItem = useInboxStore(s => s.resolveItem)
  const replyToItem = useInboxStore(s => s.replyToItem)
  const updateStatus = useInboxStore(s => s.updateStatus)
  const unarchiveItem = useInboxStore(s => s.unarchiveItem)
  const markAllRead = useInboxStore(s => s.markAllRead)
  const deleteItem = useInboxStore(s => s.deleteItem)
  const focusedInboxItemId = useStore(s => s.focusedInboxItemId)
  const setFocusedInboxItemId = useStore(s => s.setFocusedInboxItemId)

  const bots = useBotStore(s => s.bots)
  const projects = useChatStreamStore(s => s.projects)

  const [tab, setTab] = useState<FilterTab>('all')
  const [projectFilter, setProjectFilter] = useState<string>('all')
  const [refreshing, setRefreshing] = useState(false)
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [discussionDrafts, setDiscussionDrafts] = useState<Record<string, string>>({})
  const [sendingReplyIds, setSendingReplyIds] = useState<Record<string, boolean>>({})
  const [resumeBotMap, setResumeBotMap] = useState<Record<string, boolean>>({})
  const [expandedTimelines, setExpandedTimelines] = useState<Record<string, boolean>>({})
  const [actionErr, setActionErr] = useState<string | null>(null)

  // 新建决策 / 操作卡表单状态
  const [composerOpen, setComposerOpen] = useState(false)
  const [newKind, setNewKind] = useState<'decision' | 'action'>('decision')
  const [newTitle, setNewTitle] = useState('')
  const [newBody, setNewBody] = useState('')
  const [newBotId, setNewBotId] = useState<string>('')
  const [newProjectId, setNewProjectId] = useState<string>('')
  const [newOptionsText, setNewOptionsText] = useState('方案 A, 方案 B')
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    void loadInbox()
  }, [loadInbox])

  useEffect(() => {
    if (!focusedInboxItemId) return
    setExpandedTimelines(p => ({ ...p, [focusedInboxItemId]: true }))
    const target = items.find(it => it.id === focusedInboxItemId)
    if (target?.status === 'archived') {
      setTab('archived')
    } else if (tab !== 'all' && target && target.status !== tab) {
      setTab('all')
    }
  }, [focusedInboxItemId, items, tab])

  const botColorMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const b of bots) map[b.id] = b.theme_color || '#10B981'
    return map
  }, [bots])

  const filteredItems = useMemo(() => {
    const list = items.filter(item => {
      if (tab === 'needs_you' && item.status !== 'needs_you') return false
      if (tab === 'in_progress' && item.status !== 'in_progress' && item.status !== 'needs_you') return false
      if (tab === 'unread' && item.status !== 'unread') return false
      if (tab === 'archived' && item.status !== 'archived') return false
      if (tab === 'all' && item.status === 'archived') return false

      if (projectFilter === '__personal__') {
        if (item.project_id) return false
      } else if (projectFilter !== 'all') {
        if (item.project_id !== projectFilter) return false
      }
      return true
    })
    // 「进行中」与全局列表严格将等你回答（needs_you）永远置顶
    return [...list].sort((a, b) => {
      const aNeed = a.status === 'needs_you' ? 0 : (a.status === 'in_progress' ? 1 : 2)
      const bNeed = b.status === 'needs_you' ? 0 : (b.status === 'in_progress' ? 1 : 2)
      if (aNeed !== bNeed) return aNeed - bNeed
      return (b.updated_at || '').localeCompare(a.updated_at || '')
    })
  }, [items, tab, projectFilter])

  async function handleRefresh() {
    setRefreshing(true)
    try {
      await loadInbox()
    } finally {
      setRefreshing(false)
    }
  }

  async function handleCreateDecision(e: React.FormEvent) {
    e.preventDefault()
    const title = newTitle.trim()
    if (!title || creating) return
    setCreating(true)
    setActionErr(null)
    try {
      const optionLabels = newOptionsText
        .split(/[,，\n]/)
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 6)
      const options = optionLabels.map((label, idx) => ({
        id: `opt-${idx + 1}`,
        label,
        style: (idx === 0 ? 'primary' : 'default') as 'primary' | 'default',
        recommended: idx === 0,
      }))
      await createItem({
        kind: newKind,
        priority: 'high',
        title,
        body: newBody.trim(),
        bot_id: newBotId || null,
        project_id: newProjectId || null,
        options,
      })
      setNewTitle('')
      setNewBody('')
      setComposerOpen(false)
      setTab('all')
    } catch (err) {
      setActionErr((err as Error).message || '创建决策卡失败')
    } finally {
      setCreating(false)
    }
  }

  async function handleResolve(
    item: InboxItemRecord,
    payload: {
      option_id?: string | null
      decision?: 'approved' | 'rejected' | null
      reply_text?: string
      resume_bot?: boolean
    },
  ) {
    setActionErr(null)
    try {
      await resolveItem(item, payload)
      setReplyDrafts(prev => {
        if (!prev[item.id]) return prev
        const next = { ...prev }
        delete next[item.id]
        return next
      })
    } catch (err) {
      setActionErr((err as Error).message || '提交处理结果失败')
    }
  }

  async function handleStatusChange(itemId: string, status: InboxStatus) {
    setActionErr(null)
    try {
      await updateStatus(itemId, status)
    } catch (err) {
      setActionErr((err as Error).message || '更新状态失败')
    }
  }

  async function handleUnarchive(itemId: string) {
    setActionErr(null)
    try {
      await unarchiveItem(itemId)
    } catch (err) {
      setActionErr((err as Error).message || '撤销归档失败')
    }
  }

  async function handleDiscussionReply(item: InboxItemRecord) {
    const text = (discussionDrafts[item.id] ?? '').trim()
    if (!text || sendingReplyIds[item.id]) return
    setActionErr(null)
    setSendingReplyIds(p => ({ ...p, [item.id]: true }))
    try {
      await replyToItem(item.id, text, true)
      setDiscussionDrafts(p => {
        const next = { ...p }
        delete next[item.id]
        return next
      })
      setExpandedTimelines(p => ({ ...p, [item.id]: true }))
    } catch (err) {
      setActionErr((err as Error).message || '发送讨论消息失败')
    } finally {
      setSendingReplyIds(p => {
        const next = { ...p }
        delete next[item.id]
        return next
      })
    }
  }

  async function handleDelete(itemId: string) {
    setActionErr(null)
    try {
      await deleteItem(itemId)
    } catch (err) {
      setActionErr((err as Error).message || '删除失败')
    }
  }

  return (
    <div className="flex flex-col flex-1 overflow-hidden bg-[#0A0A0A] text-zinc-100">
      {/* 顶部指挥栏 */}
      <header className="flex-shrink-0 px-6 py-4 border-b border-[#262626] flex flex-col gap-3 bg-[#0A0A0A]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#161616] border border-[#262626] flex items-center justify-center text-[#10B981]">
              <Inbox size={16} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-[16px] font-semibold text-zinc-100">收件箱 · 行动指挥台</h1>
                {counts.needs_you > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#FCD34D] text-[11px] font-medium">
                    {counts.needs_you} 待拍板
                  </span>
                )}
                {counts.in_progress > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#A855F7]/15 border border-[#A855F7]/40 text-purple-300 text-[11px] font-medium">
                    {counts.in_progress} 进行中
                  </span>
                )}
                {counts.unread > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#10B981]/15 border border-[#10B981]/35 text-[#6EE7B7] text-[11px] font-medium">
                    {counts.unread} 未读
                  </span>
                )}
              </div>
              <p className="text-[11.5px] text-zinc-500 mt-0.5">
                与顶部灵动岛协同：灵动岛负责 1 秒盲操最高优阻塞项，这里汇集跨项目全量队列、完整参数与历史归档
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setComposerOpen(v => !v)}
              className="h-8 px-3 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/40 text-[#6EE7B7] text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus size={14} />
              <span>新建决策卡</span>
            </button>
            <button
              type="button"
              disabled={counts.unread === 0}
              onClick={() => { void markAllRead() }}
              className="h-8 px-3 rounded-lg bg-[#161616] hover:bg-[#1F1F23] disabled:opacity-40 disabled:cursor-not-allowed border border-[#262626] text-zinc-300 text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Check size={13} />
              <span>全部标已读</span>
            </button>
            <button
              type="button"
              onClick={() => { void handleRefresh() }}
              title="刷新收件箱"
              className="w-8 h-8 rounded-lg bg-[#161616] hover:bg-[#1F1F23] border border-[#262626] text-zinc-400 hover:text-zinc-100 flex items-center justify-center transition-colors cursor-pointer"
            >
              <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* 筛选栏：状态 Tab + 项目下拉 */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-[#121214] border border-[#262626] rounded-lg p-0.5">
            {([
              { id: 'all', label: '全部', count: counts.total - counts.archived },
              { id: 'needs_you', label: '等你回答', count: counts.needs_you },
              { id: 'in_progress', label: '进行中', count: counts.in_progress + counts.needs_you },
              { id: 'unread', label: '未读', count: counts.unread },
              { id: 'archived', label: '已归档', count: counts.archived },
            ] as { id: FilterTab; label: string; count: number }[]).map(t => {
              const active = tab === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={[
                    'px-3 py-1 rounded-md text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer',
                    active ? 'bg-[#222226] text-zinc-100 font-medium' : 'text-zinc-500 hover:text-zinc-200',
                  ].join(' ')}
                >
                  <span>{t.label}</span>
                  {t.count > 0 && (
                    <span className={`text-[10.5px] px-1.5 rounded-full ${active ? 'bg-[#10B981]/20 text-[#6EE7B7]' : 'bg-[#1a1a1e] text-zinc-400'}`}>
                      {t.count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-2">
            <Folder size={13} className="text-zinc-500" />
            <select
              aria-label="按项目筛选"
              value={projectFilter}
              onChange={e => setProjectFilter(e.target.value)}
              className="h-8 px-2.5 rounded-lg bg-[#141416] border border-[#262626] text-[12px] text-zinc-200 focus:outline-none focus:border-[#10B981]/50"
            >
              <option value="all">全部项目范围</option>
              <option value="__personal__">仅 Bot 个人主聊天</option>
              {projects.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
        </div>
      </header>

      {/* 内联新建决策卡表单 */}
      {composerOpen && (
        <form
          onSubmit={e => { void handleCreateDecision(e) }}
          className="mx-6 mt-4 p-4 rounded-xl bg-[#121214] border border-[#262626] flex flex-col gap-3 shrink-0"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-zinc-100">
              <Sparkles size={14} className="text-[#F59E0B]" />
              <span>新建决策卡（同步点亮顶部灵动岛 NEEDS YOU 前哨）</span>
            </div>
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="p-1 rounded text-zinc-500 hover:text-zinc-200"
            >
              <X size={14} />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={newTitle}
              onChange={e => setNewTitle(e.target.value)}
              placeholder="决策标题，例如：选择后端缓存方案？"
              required
              className="px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12.5px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#10B981]"
            />
            <input
              type="text"
              value={newOptionsText}
              onChange={e => setNewOptionsText(e.target.value)}
              placeholder="快捷选项（逗号分隔，前3项将同步到灵动岛）"
              className="px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12.5px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#10B981]"
            />
          </div>

          <textarea
            value={newBody}
            onChange={e => setNewBody(e.target.value)}
            rows={2}
            placeholder="补充背景说明或利弊对比（选填）"
            className="px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-[#10B981] resize-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="事项类型"
                value={newKind}
                onChange={e => {
                  const k = e.target.value as 'decision' | 'action'
                  setNewKind(k)
                  if (k === 'action' && newOptionsText.trim() === '方案 A, 方案 B') {
                    setNewOptionsText('已完成，继续, 暂缓处理')
                  } else if (k === 'decision' && newOptionsText.trim() === '已完成，继续, 暂缓处理') {
                    setNewOptionsText('方案 A, 方案 B')
                  }
                }}
                className="h-8 px-2.5 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-300"
              >
                <option value="decision">类型：待你决策</option>
                <option value="action">类型：需你操作</option>
              </select>
              <select
                value={newProjectId}
                onChange={e => setNewProjectId(e.target.value)}
                className="h-8 px-2.5 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-300"
              >
                <option value="">关联项目：无（个人域）</option>
                {projects.map(p => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <select
                value={newBotId}
                onChange={e => setNewBotId(e.target.value)}
                className="h-8 px-2.5 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-300"
              >
                <option value="">发起 Bot：系统</option>
                {bots.map(b => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={!newTitle.trim() || creating}
              className="h-8 px-4 rounded-lg bg-[#10B981] hover:bg-[#0ea572] disabled:opacity-40 text-[#04140d] text-[12px] font-semibold transition-colors cursor-pointer"
            >
              {creating ? '创建中…' : '发布决策卡'}
            </button>
          </div>
        </form>
      )}

      {(error || actionErr) && (
        <div className="mx-6 mt-3 px-3 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 text-[12px] text-[#FCA5A5]">
          {actionErr || error}
        </div>
      )}

      {/* 列表主区 */}
      <div className="flex-1 overflow-y-auto px-6 py-4 flex flex-col gap-3">
        {filteredItems.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2.5 py-16 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#161616] border border-[#262626] flex items-center justify-center text-zinc-600">
              <Inbox size={22} />
            </div>
            <div className="text-[13.5px] font-medium text-zinc-300">
              {tab === 'needs_you'
                ? '太棒了，当前没有阻塞待办！'
                : tab === 'in_progress'
                  ? '暂无后台推进中的事项'
                  : tab === 'unread'
                    ? '没有未读消息'
                    : tab === 'archived'
                      ? '暂无已归档记录'
                      : '收件箱清爽空置中'}
            </div>
            <p className="text-[12px] text-zinc-500 max-w-md">
              高危审批阻塞、Bot 异常报错、长时间后台任务交付或手动创建的决策卡都会汇集到这里，重要阻塞项会同步推送到顶部灵动岛。
            </p>
          </div>
        ) : (
          filteredItems.map(item => {
            const meta = KIND_META[item.kind] ?? KIND_META.result
            const botColor = (item.bot_id && botColorMap[item.bot_id]) || '#10B981'
            const isResolving = !!resolvingIds[item.id]
            const hasToolArgs = item.tool_args && Object.keys(item.tool_args).length > 0
            const canJump = !!(onNavigateToSource && (item.session_id || item.group_id || item.bot_id))
            const isFocused = focusedInboxItemId === item.id
            const statePill =
              item.status === 'needs_you'
                ? { text: '等你回答', cls: 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#FCD34D]' }
                : item.status === 'in_progress'
                  ? { text: item.task_phase_label || '正在做什么', cls: 'bg-[#A855F7]/15 border-[#A855F7]/35 text-purple-300' }
                  : item.status === 'archived'
                    ? { text: '已归档', cls: 'bg-zinc-800/80 border-[#262626] text-zinc-400' }
                    : item.failed || (item.task_phase_label ?? '').startsWith('没做完')
                      ? { text: '没做完', cls: 'bg-[#EF4444]/15 border-[#EF4444]/35 text-[#FCA5A5]' }
                      : item.kind === 'task' || item.status === 'done'
                        ? { text: '已完成', cls: 'bg-[#10B981]/15 border-[#10B981]/35 text-[#6EE7B7]' }
                        : null

            return (
              <article
                key={item.id}
                data-inbox-item-id={item.id}
                onClick={() => { if (isFocused) setFocusedInboxItemId(null) }}
                className={[
                  'rounded-xl bg-[#121214] border border-[#262626] p-4 flex flex-col gap-2.5 transition-colors',
                  item.status === 'needs_you' || item.status === 'unread' || item.status === 'in_progress'
                    ? 'bg-[#151518]'
                    : 'opacity-85',
                  isFocused ? 'ring-1 ring-[#10B981]/60' : '',
                  meta.borderAccent,
                ].join(' ')}
              >
                {/* 头部元信息 */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                    <DotAvatar color={botColor} size={22} />
                    <span className="text-[12.5px] font-medium text-zinc-200">
                      {item.bot_name || item.bot_id || '系统'}
                    </span>
                    <span className={`text-[11px] px-2 py-0.5 rounded-full border font-medium ${meta.badgeClass}`}>
                      {meta.label}
                    </span>
                    {statePill && (
                      <span className={`text-[10.5px] px-2 py-0.5 rounded-full border font-medium ${statePill.cls}`}>
                        {statePill.text}
                      </span>
                    )}
                    {item.status === 'unread' && (
                      <span className="w-2 h-2 rounded-full bg-[#10B981]" title="未读" />
                    )}
                    {item.project_id ? (
                      <span
                        data-studio-cross-space-tag="true"
                        className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-cyan-500/12 border border-cyan-500/35 text-cyan-300"
                      >
                        [Studio · {item.project_name || item.project_id}]
                      </span>
                    ) : (
                      <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#1a1a1e] border border-[#262626] text-zinc-400">
                        个人随行
                      </span>
                    )}
                    <span className="text-[11px] text-zinc-500">
                      {formatRelativeTime(item.updated_at || item.created_at)}
                    </span>
                  </div>

                  {/* 右上角快捷操作 */}
                  <div className="flex items-center gap-1 shrink-0">
                    {canJump && (
                      <button
                        type="button"
                        onClick={() => onNavigateToSource!(item)}
                        className="h-7 px-2.5 rounded-md bg-[#161616] hover:bg-[#222226] border border-[#262626] text-[11.5px] text-zinc-300 hover:text-zinc-100 flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <ArrowUpRight size={12} />
                        <span>{item.project_id ? '进入工程舱' : (item.kind === 'task' ? '进入子会话' : '直达原对话')}</span>
                      </button>
                    )}
                    {item.status === 'unread' && (
                      <button
                        type="button"
                        onClick={() => { void handleStatusChange(item.id, 'done') }}
                        title="标为已读"
                        className="w-7 h-7 rounded-md bg-[#161616] hover:bg-[#10B981]/15 border border-[#262626] text-zinc-400 hover:text-[#6EE7B7] flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Check size={13} />
                      </button>
                    )}
                    {item.status === 'archived' ? (
                      <button
                        type="button"
                        onClick={() => { void handleUnarchive(item.id) }}
                        title="撤销归档（同时恢复关联子会话）"
                        className="h-7 px-2.5 rounded-md bg-[#161616] hover:bg-[#10B981]/15 border border-[#262626] hover:border-[#10B981]/40 text-[11px] text-zinc-300 hover:text-[#6EE7B7] flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <RotateCcw size={12} />
                        <span>撤销归档</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => { void handleStatusChange(item.id, 'archived') }}
                        title="归档（同时收起关联任务子会话）"
                        className="w-7 h-7 rounded-md bg-[#161616] hover:bg-[#222226] border border-[#262626] text-zinc-500 hover:text-zinc-200 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Archive size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => { void handleDelete(item.id) }}
                      title="删除"
                      className="w-7 h-7 rounded-md bg-[#161616] hover:bg-[#EF4444]/15 border border-[#262626] text-zinc-500 hover:text-[#FCA5A5] flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {/* 标题与正文 */}
                <div className="flex flex-col gap-1">
                  <div className="text-[13.5px] font-semibold text-zinc-100 flex items-center gap-2">
                    {item.kind === 'approval' && <ShieldAlert size={14} className="text-[#EF4444] shrink-0" />}
                    <span>{item.title}</span>
                  </div>
                  {item.body && (
                    <div className="text-[12.5px] text-zinc-400 whitespace-pre-wrap leading-relaxed">
                      {item.body}
                    </div>
                  )}
                </div>

                {/* 审批工具详情 JSON（安全文本渲染） */}
                {item.tool_name && (
                  <div className="rounded-lg bg-[#0A0A0A] border border-[#262626] p-2.5 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-zinc-500">受控工具调用</span>
                      <span className="font-mono text-[#FCA5A5] bg-[#EF4444]/10 border border-[#EF4444]/25 px-1.5 py-0.5 rounded">
                        {item.tool_name}
                      </span>
                    </div>
                    {hasToolArgs && (
                      <pre className="text-[11px] font-mono text-zinc-300 overflow-x-auto whitespace-pre-wrap break-all">
                        {JSON.stringify(item.tool_args, null, 2)}
                      </pre>
                    )}
                  </div>
                )}

                {/* 进行中状态条（Bot 后台唤醒续跑中） */}
                {item.status === 'in_progress' && (
                  <div className="px-3 py-2 rounded-lg bg-[#A855F7]/10 border border-[#A855F7]/30 text-[12px] text-purple-200 flex items-center gap-2">
                    <Loader2 size={13} className="animate-spin text-[#A855F7] shrink-0" />
                    <span>进行中 · Bot 已收到你的回应，正在后台继续推进…</span>
                  </div>
                )}

                {/* 往返进展时间线 */}
                {item.timeline && item.timeline.length > 0 && (() => {
                  const full = item.timeline
                  const isExpanded = !!expandedTimelines[item.id]
                  const visible = isExpanded || full.length <= 2 ? full : [full[0], full[full.length - 1]]
                  const hiddenCount = full.length - visible.length
                  return (
                    <div className="rounded-lg bg-[#0D0D10] border border-[#242429] px-3 py-2 flex flex-col gap-2">
                      <div className="flex items-center justify-between text-[11px] text-zinc-500">
                        <span>协作往返进展（{full.length}）</span>
                        {full.length > 2 && (
                          <button
                            type="button"
                            onClick={() => setExpandedTimelines(p => ({ ...p, [item.id]: !isExpanded }))}
                            className="flex items-center gap-1 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                          >
                            <ChevronDown size={11} className={isExpanded ? 'rotate-180 transition-transform' : 'transition-transform'} />
                            <span>{isExpanded ? '收起进展' : `展开其余 ${hiddenCount} 条`}</span>
                          </button>
                        )}
                      </div>
                      <div className="flex flex-col gap-1.5 border-l border-[#2A2A32] pl-2.5">
                        {visible.map(entry => {
                          const actorColor =
                            entry.actor === 'owner'
                              ? 'text-[#6EE7B7]'
                              : entry.actor === 'bot'
                                ? 'text-[#FCD34D]'
                                : 'text-zinc-400'
                          return (
                            <div key={entry.id} className="text-[11.5px] leading-relaxed">
                              <div className="flex items-center gap-1.5">
                                <span className={`font-medium ${actorColor}`}>{entry.actor_name}</span>
                                <span className="text-[10.5px] text-zinc-600">{formatRelativeTime(entry.created_at)}</span>
                              </div>
                              <div className="text-zinc-300 whitespace-pre-wrap">{entry.text}</div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })()}

                {/* 待你处理交互区 */}
                {item.status === 'needs_you' && (
                  <div className="pt-2 border-t border-[#262626]/80 flex flex-col gap-2.5">
                    {item.kind === 'approval' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() => { void handleResolve(item, { decision: 'approved', option_id: 'approved', reply_text: replyDrafts[item.id] ?? '' }) }}
                          className="h-8 px-3.5 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 disabled:opacity-50 border border-[#10B981]/45 text-[#6EE7B7] text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Check size={13} />
                          <span>允许执行</span>
                        </button>
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() => { void handleResolve(item, { decision: 'rejected', option_id: 'rejected', reply_text: replyDrafts[item.id] ?? '' }) }}
                          className="h-8 px-3.5 rounded-lg bg-[#161616] hover:bg-[#EF4444]/15 disabled:opacity-50 border border-[#262626] hover:border-[#EF4444]/40 text-zinc-300 hover:text-[#FCA5A5] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <X size={13} />
                          <span>拒绝</span>
                        </button>
                        <input
                          type="text"
                          value={replyDrafts[item.id] ?? ''}
                          onChange={e => setReplyDrafts(p => ({ ...p, [item.id]: e.target.value }))}
                          placeholder="附言或拒绝理由（选填）"
                          className="flex-1 min-w-[180px] h-8 px-3 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-[#10B981]"
                        />
                      </div>
                    ) : (
                      <>
                        {item.options.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2">
                            {item.options.map(opt => {
                              const isPrimary = opt.recommended || opt.style === 'primary'
                              const isDanger = opt.style === 'danger'
                              const shouldResume = resumeBotMap[item.id] ?? true
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={isResolving}
                                  onClick={() => {
                                    void handleResolve(item, {
                                      option_id: opt.id,
                                      reply_text: replyDrafts[item.id] ?? '',
                                      resume_bot: shouldResume,
                                    })
                                  }}
                                  className={[
                                    'h-8 px-3 rounded-lg text-[12px] border flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50',
                                    isPrimary
                                      ? 'bg-[#10B981]/15 hover:bg-[#10B981]/25 border-[#10B981]/45 text-[#6EE7B7] font-medium'
                                      : isDanger
                                        ? 'bg-[#161616] hover:bg-[#EF4444]/15 border-[#262626] hover:border-[#EF4444]/40 text-zinc-300 hover:text-[#FCA5A5]'
                                        : 'bg-[#161616] hover:bg-[#222226] border-[#262626] text-zinc-200',
                                  ].join(' ')}
                                >
                                  <span>{opt.label}</span>
                                  {opt.recommended && (
                                    <span className="text-[10px] px-1 rounded bg-[#10B981]/20 text-[#6EE7B7]">推荐</span>
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        )}

                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={replyDrafts[item.id] ?? ''}
                            onChange={e => setReplyDrafts(p => ({ ...p, [item.id]: e.target.value }))}
                            onKeyDown={e => {
                              const txt = (replyDrafts[item.id] ?? '').trim()
                              if (e.key === 'Enter' && txt) {
                                void handleResolve(item, {
                                  reply_text: txt,
                                  resume_bot: resumeBotMap[item.id] ?? true,
                                })
                              }
                            }}
                            placeholder={item.kind === 'action' ? '回复执行结果或补充说明（回车提交并唤醒 Bot）…' : '输入自定义决策意见（可直接回车提交）…'}
                            className="flex-1 h-8 px-3 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#10B981]"
                          />
                          <button
                            type="button"
                            disabled={isResolving || !(replyDrafts[item.id] ?? '').trim()}
                            onClick={() => {
                              void handleResolve(item, {
                                reply_text: (replyDrafts[item.id] ?? '').trim(),
                                resume_bot: resumeBotMap[item.id] ?? true,
                              })
                            }}
                            className="h-8 px-3 rounded-lg bg-[#161616] hover:bg-[#10B981]/20 disabled:opacity-40 border border-[#262626] hover:border-[#10B981]/45 text-zinc-200 hover:text-[#6EE7B7] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Send size={12} />
                            <span>提交回应</span>
                          </button>
                        </div>

                        {(item.bot_id || item.group_id) && (
                          <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer select-none w-fit">
                            <input
                              type="checkbox"
                              checked={resumeBotMap[item.id] ?? true}
                              onChange={e => setResumeBotMap(p => ({ ...p, [item.id]: e.target.checked }))}
                              className="accent-[#10B981] rounded"
                            />
                            <span>回应后自动唤醒 Bot 继续推进后续工作</span>
                          </label>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* 讨论区继续对话（内容直接透传进底层任务子会话） */}
                {item.status !== 'needs_you' && item.status !== 'archived' && (item.kind === 'task' || item.session_id) && (item.bot_id || item.group_id) && (
                  <div className="pt-1.5 border-t border-[#222226] flex items-center gap-2">
                    <input
                      type="text"
                      value={discussionDrafts[item.id] ?? ''}
                      onChange={e => setDiscussionDrafts(p => ({ ...p, [item.id]: e.target.value }))}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && (discussionDrafts[item.id] ?? '').trim()) {
                          void handleDiscussionReply(item)
                        }
                      }}
                      placeholder="在事项讨论区补充指示（直接透传进该助手底层子会话）…"
                      className="flex-1 h-8 px-3 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#10B981]"
                    />
                    <button
                      type="button"
                      disabled={!!sendingReplyIds[item.id] || !(discussionDrafts[item.id] ?? '').trim()}
                      onClick={() => { void handleDiscussionReply(item) }}
                      className="h-8 px-3 rounded-lg bg-[#161616] hover:bg-[#10B981]/20 disabled:opacity-40 border border-[#262626] hover:border-[#10B981]/45 text-zinc-200 hover:text-[#6EE7B7] text-[12px] flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Send size={12} />
                      <span>{sendingReplyIds[item.id] ? '发送中…' : '透传继续'}</span>
                    </button>
                  </div>
                )}

                {/* 已解决决策反馈条（若尚未再次切回 needs_you） */}
                {item.resolution && item.status !== 'needs_you' && (
                  <div className="px-3 py-2 rounded-lg bg-[#161616] border border-[#262626] text-[12px] text-zinc-400 flex flex-wrap items-center gap-2">
                    <Check size={13} className="text-[#10B981] shrink-0" />
                    <span className="text-zinc-300 font-medium">
                      已处理：{item.resolution.option_label || (item.resolution.decision === 'approved' ? '已批准' : item.resolution.decision === 'rejected' ? '已拒绝' : '已答复')}
                    </span>
                    {item.resolution.reply_text && (
                      <span className="text-zinc-400">· {item.resolution.reply_text}</span>
                    )}
                  </div>
                )}
              </article>
            )
          })
        )}
      </div>
    </div>
  )
}
