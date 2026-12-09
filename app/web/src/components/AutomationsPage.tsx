import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FolderOpen,
  Globe,
  History,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  ToggleLeft,
  ToggleRight,
  Trash2,
  X,
  XCircle,
} from 'lucide-react'
import {
  createAutomationApi,
  deleteAutomationApi,
  fetchAutomations,
  parseAutomationNL,
  runAutomationNowApi,
  updateAutomationApi,
} from '../api/skybotApi'
import { useBotStore } from '../stores/botStore'
import { useChatStreamStore } from '../stores/chatStreamStore'
import { useInboxStore } from '../stores/inboxStore'
import { useStore } from '../store'
import type {
  AutomationChannel,
  AutomationCounts,
  AutomationCreatePayload,
  AutomationRecord,
  AutomationScheduleType,
  AutomationStatus,
  ModelItem,
} from '../types/api'

type FilterTab = 'all' | 'needs_attention' | 'active' | 'paused' | 'archived'

const EMPTY_COUNTS: AutomationCounts = {
  total: 0,
  needs_attention: 0,
  active: 0,
  paused: 0,
  archived: 0,
}

const CRON_PRESETS: ReadonlyArray<{ label: string; expr: string }> = [
  { label: '每 10 分钟', expr: '*/10 * * * *' },
  { label: '每 30 分钟', expr: '*/30 * * * *' },
  { label: '每小时整点', expr: '0 * * * *' },
  { label: '每天 09:00', expr: '0 9 * * *' },
  { label: '工作日 09:00', expr: '0 9 * * 1-5' },
  { label: '每周一 09:00', expr: '0 9 * * 1' },
  { label: '每月 1 日 09:00', expr: '0 9 1 * *' },
]

const NL_EXAMPLES: ReadonlyArray<string> = [
  '每天早上 9 点汇总昨天项目提交发给我',
  '每个工作日 18:30 巡检未关闭问题并输出日报',
  '每 30 分钟检查构建产物与错误日志',
  '明天上午 10 点提醒我核对发布清单',
]

interface FormState {
  editingId: string | null
  name: string
  prompt: string
  schedule_type: AutomationScheduleType
  cron_expr: string
  run_at_local: string
  project_id: string
  bot_id: string
  channel: AutomationChannel
  cli_agent: string
  model_id: string
  enabled: boolean
  warnings: string[]
}

function isoToDatetimeLocal(iso?: string | null): string {
  if (!iso) {
    const d = new Date(Date.now() + 3600 * 1000)
    d.setSeconds(0, 0)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function datetimeLocalToIso(localStr: string): string {
  if (!localStr) return ''
  const d = new Date(localStr)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString()
}

function formatDisplayTime(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function statusMeta(status: AutomationStatus): { label: string; cls: string } {
  switch (status) {
    case 'needs_attention':
      return { label: '要处理', cls: 'bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30' }
    case 'active':
      return { label: '运行中', cls: 'bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30' }
    case 'paused':
      return { label: '已暂停', cls: 'bg-zinc-800/80 text-zinc-400 border border-[#262626]' }
    case 'archived':
      return { label: '已归档', cls: 'bg-zinc-900 text-zinc-500 border border-[#262626]' }
  }
}

export function AutomationsPage() {
  const bots = useBotStore(s => s.bots)
  const loadBots = useBotStore(s => s.loadBots)
  const projects = useChatStreamStore(s => s.projects)
  const loadProjects = useChatStreamStore(s => s.loadProjects)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const loadGlobalModels = useChatStreamStore(s => s.loadGlobalModels)
  const loadSessions = useChatStreamStore(s => s.loadSessions)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const loadInbox = useInboxStore(s => s.loadInbox)
  const setActiveView = useStore(s => s.setActiveView)

  const [items, setItems] = useState<AutomationRecord[]>([])
  const [counts, setCounts] = useState<AutomationCounts>(EMPTY_COUNTS)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filterTab, setFilterTab] = useState<FilterTab>('all')
  const [projectFilter, setProjectFilter] = useState<string>('all')

  const [nlText, setNlText] = useState('')
  const [parsingNl, setParsingNl] = useState(false)
  const [runningIds, setRunningIds] = useState<Record<string, boolean>>({})
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({})
  const [expandedRuns, setExpandedRuns] = useState<Record<string, boolean>>({})

  const [modalOpen, setModalOpen] = useState(false)
  const [savingForm, setSavingForm] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [globalModels, setGlobalModels] = useState<ModelItem[]>([])

  const defaultBotId = useMemo(() => {
    return bots.find(b => b.is_leader)?.id || bots[0]?.id || 'default'
  }, [bots])

  const [form, setForm] = useState<FormState>(() => ({
    editingId: null,
    name: '',
    prompt: '',
    schedule_type: 'cron',
    cron_expr: '0 9 * * *',
    run_at_local: isoToDatetimeLocal(),
    project_id: '',
    bot_id: 'default',
    channel: 'default',
    cli_agent: '',
    model_id: '',
    enabled: true,
    warnings: [],
  }))

  const refreshList = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchAutomations({ include_archived: true })
      setItems(data.automations ?? [])
      setCounts(data.counts ?? EMPTY_COUNTS)
    } catch (err) {
      setError((err as Error).message || '加载自动化列表失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadBots()
    void loadProjects()
    void loadGlobalModels().then(m => setGlobalModels(m ?? [])).catch(() => {})
    void refreshList()
  }, [loadBots, loadGlobalModels, loadProjects, refreshList])

  function openCreateModal() {
    setFormError(null)
    setForm({
      editingId: null,
      name: '',
      prompt: '',
      schedule_type: 'cron',
      cron_expr: '0 9 * * *',
      run_at_local: isoToDatetimeLocal(),
      project_id: activeProjectId ?? '',
      bot_id: defaultBotId,
      channel: 'default',
      cli_agent: '',
      model_id: '',
      enabled: true,
      warnings: [],
    })
    setModalOpen(true)
  }

  function openEditModal(rec: AutomationRecord) {
    setFormError(null)
    setForm({
      editingId: rec.id,
      name: rec.name,
      prompt: rec.prompt,
      schedule_type: rec.schedule_type,
      cron_expr: rec.cron_expr || '0 9 * * *',
      run_at_local: isoToDatetimeLocal(rec.run_at),
      project_id: rec.project_id ?? '',
      bot_id: rec.bot_id || defaultBotId,
      channel: rec.channel || 'default',
      cli_agent: rec.cli_agent ?? '',
      model_id: rec.model_id ?? '',
      enabled: rec.enabled,
      warnings: [],
    })
    setModalOpen(true)
  }

  async function handleParseNL(e?: React.FormEvent) {
    e?.preventDefault()
    const clean = nlText.trim()
    if (!clean || parsingNl) return
    setParsingNl(true)
    setError(null)
    try {
      const parsed = await parseAutomationNL({
        text: clean,
        project_id: activeProjectId,
        bot_id: defaultBotId,
      })
      setFormError(null)
      setForm({
        editingId: null,
        name: parsed.name,
        prompt: parsed.prompt,
        schedule_type: parsed.schedule_type,
        cron_expr: parsed.cron_expr || '0 9 * * *',
        run_at_local: isoToDatetimeLocal(parsed.run_at),
        project_id: parsed.project_id ?? '',
        bot_id: parsed.bot_id || defaultBotId,
        channel: parsed.channel || 'default',
        cli_agent: parsed.cli_agent ?? '',
        model_id: parsed.model_id ?? '',
        enabled: true,
        warnings: parsed.warnings ?? [],
      })
      setModalOpen(true)
    } catch (err) {
      setError((err as Error).message || '自然语言解析失败')
    } finally {
      setParsingNl(false)
    }
  }

  async function handleSaveForm(e: React.FormEvent) {
    e.preventDefault()
    if (savingForm) return
    const name = form.name.trim()
    const prompt = form.prompt.trim()
    if (!name || !prompt) {
      setFormError('请填写自动化名称和执行指令')
      return
    }
    if (form.schedule_type === 'cron' && !form.cron_expr.trim()) {
      setFormError('请填写 5 段式 Cron 表达式')
      return
    }
    if (form.schedule_type === 'once' && !form.run_at_local) {
      setFormError('请选择一次性任务执行时间')
      return
    }

    setSavingForm(true)
    setFormError(null)
    try {
      const payload: AutomationCreatePayload = {
        name,
        prompt,
        schedule_type: form.schedule_type,
        cron_expr: form.schedule_type === 'cron' ? form.cron_expr.trim() : null,
        run_at: form.schedule_type === 'once' ? datetimeLocalToIso(form.run_at_local) : null,
        project_id: form.project_id.trim() || null,
        bot_id: form.bot_id.trim() || defaultBotId,
        channel: form.channel,
        cli_agent: form.cli_agent.trim() || null,
        model_id: form.model_id.trim() || null,
        enabled: form.enabled,
      }
      if (form.editingId) {
        await updateAutomationApi(form.editingId, payload)
      } else {
        await createAutomationApi(payload)
      }
      setModalOpen(false)
      setNlText('')
      await refreshList()
      void loadSessions()
    } catch (err) {
      setFormError((err as Error).message || '保存失败')
    } finally {
      setSavingForm(false)
    }
  }

  async function handleAction(
    rec: AutomationRecord,
    action: 'pause' | 'resume' | 'archive' | 'restore' | 'reset_failures',
  ) {
    if (busyIds[rec.id]) return
    setBusyIds(s => ({ ...s, [rec.id]: true }))
    setError(null)
    try {
      await updateAutomationApi(rec.id, { action })
      await refreshList()
      void loadInbox()
    } catch (err) {
      setError((err as Error).message || '更新自动化状态失败')
    } finally {
      setBusyIds(s => ({ ...s, [rec.id]: false }))
    }
  }

  async function handleRunNow(rec: AutomationRecord) {
    if (runningIds[rec.id]) return
    setRunningIds(s => ({ ...s, [rec.id]: true }))
    setError(null)
    try {
      await runAutomationNowApi(rec.id)
      setExpandedRuns(s => ({ ...s, [rec.id]: true }))
      await refreshList()
      void loadInbox()
      void loadSessions()
    } catch (err) {
      setError((err as Error).message || '立即运行失败')
      await refreshList()
    } finally {
      setRunningIds(s => ({ ...s, [rec.id]: false }))
    }
  }

  async function handleDelete(rec: AutomationRecord) {
    if (busyIds[rec.id] || runningIds[rec.id]) return
    setBusyIds(s => ({ ...s, [rec.id]: true }))
    setError(null)
    try {
      await deleteAutomationApi(rec.id)
      await refreshList()
    } catch (err) {
      setError((err as Error).message || '删除失败')
    } finally {
      setBusyIds(s => ({ ...s, [rec.id]: false }))
    }
  }

  function handleOpenSession(rec: AutomationRecord) {
    openSingleChat(rec.bot_id, rec.session_id, rec.project_id ?? null)
    setActiveView('chat')
  }

  const visibleItems = useMemo(() => {
    return items.filter(rec => {
      if (filterTab !== 'all' && rec.status !== filterTab) return false
      if (projectFilter === '__global__' && rec.project_id) return false
      if (projectFilter !== 'all' && projectFilter !== '__global__' && rec.project_id !== projectFilter) {
        return false
      }
      return true
    })
  }, [filterTab, items, projectFilter])

  const needsAttentionItems = useMemo(
    () => (filterTab === 'all' || filterTab === 'needs_attention')
      ? visibleItems.filter(it => it.status === 'needs_attention')
      : [],
    [filterTab, visibleItems],
  )

  const regularItems = useMemo(
    () => filterTab === 'needs_attention'
      ? []
      : visibleItems.filter(it => it.status !== 'needs_attention'),
    [filterTab, visibleItems],
  )

  function renderAutomationCard(item: AutomationRecord, pinnedAttention = false) {
    const meta = statusMeta(item.status)
    const isRunning = Boolean(runningIds[item.id] || item.running)
    const isBusy = Boolean(busyIds[item.id])
    const runsOpen = Boolean(expandedRuns[item.id])

    return (
      <div
        key={item.id}
        data-automation-id={item.id}
        data-automation-status={item.status}
        className={`rounded-xl border transition-colors ${
          pinnedAttention
            ? 'bg-[#161616] border-[#F59E0B]/45 shadow-[0_0_0_1px_rgba(245,158,11,0.08)]'
            : 'bg-[#161616] border-[#262626] hover:border-zinc-700'
        }`}
      >
        <div className="p-4 flex items-start gap-3.5">
          <div
            className={`mt-0.5 flex-shrink-0 w-9 h-9 rounded-xl flex items-center justify-center border ${
              pinnedAttention
                ? 'bg-[#F59E0B]/15 border-[#F59E0B]/30 text-[#F59E0B]'
                : item.schedule_type === 'once'
                  ? 'bg-sky-500/10 border-sky-500/20 text-sky-400'
                  : 'bg-[#10B981]/10 border-[#10B981]/25 text-[#10B981]'
            }`}
          >
            {pinnedAttention ? <AlertTriangle size={16} /> : item.schedule_type === 'once' ? <Calendar size={16} /> : <Clock size={16} />}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[14px] font-medium text-zinc-100">{item.name}</span>
              <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${meta.cls}`}>
                {meta.label}
              </span>
              {item.consecutive_failures > 0 && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30">
                  连续失败 {item.consecutive_failures} 次
                </span>
              )}
              <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-[#0A0A0A] border border-[#262626] text-zinc-400">
                {item.storage_scope === 'workspace' ? <FolderOpen size={11} /> : <Globe size={11} />}
                {item.project_name ? item.project_name : '全局 ~/.skybot'}
              </span>
            </div>

            <div className="text-[12px] text-zinc-400 mt-1 line-clamp-2">{item.prompt}</div>

            {item.last_error && (
              <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-red-500/10 border border-red-500/25 text-[11.5px] text-red-300 flex items-start gap-1.5">
                <XCircle size={13} className="flex-shrink-0 mt-0.5" />
                <span className="break-all">{item.last_error}</span>
              </div>
            )}

            <div className="flex items-center flex-wrap gap-x-3 gap-y-1 mt-2 text-[11.5px] text-zinc-500">
              <span className="text-zinc-300 font-medium">{item.schedule_label}</span>
              {item.cron_expr && <span className="font-mono text-zinc-500">({item.cron_expr})</span>}
              <span>·</span>
              <span>Bot：{item.bot_name || item.bot_id}</span>
              <span>·</span>
              <span>下次：{item.next_run_at ? formatDisplayTime(item.next_run_at) : (item.status === 'archived' ? '已归档' : '暂无')}</span>
              {item.last_run_at && (
                <>
                  <span>·</span>
                  <span>上次：{formatDisplayTime(item.last_run_at)}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            {item.status !== 'archived' && (
              <button
                type="button"
                disabled={isRunning || isBusy}
                onClick={() => void handleRunNow(item)}
                title="立即运行"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] font-medium bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30 hover:bg-[#10B981]/25 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Play size={12} className={isRunning ? 'animate-pulse' : ''} />
                {isRunning ? '运行中…' : (pinnedAttention ? '重试' : '立即运行')}
              </button>
            )}

            <button
              type="button"
              onClick={() => handleOpenSession(item)}
              title="查看专属运行会话"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] bg-[#0A0A0A] border border-[#262626] text-zinc-300 hover:text-zinc-100 hover:border-zinc-600 transition-colors cursor-pointer"
            >
              <MessageSquare size={12} />
              会话
            </button>

            {item.status === 'needs_attention' ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleAction(item, 'reset_failures')}
                title="清空失败计数并恢复调度"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30 hover:bg-[#F59E0B]/25 transition-colors cursor-pointer"
              >
                <RotateCcw size={12} />
                恢复启用
              </button>
            ) : item.status === 'archived' ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleAction(item, 'restore')}
                title="从归档恢复并启用"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] bg-[#10B981]/10 text-[#10B981] border border-[#10B981]/30 hover:bg-[#10B981]/20 transition-colors cursor-pointer"
              >
                <RotateCcw size={12} />
                恢复
              </button>
            ) : (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleAction(item, item.status === 'active' ? 'pause' : 'resume')}
                title={item.status === 'active' ? '暂停' : '启用'}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 transition-colors cursor-pointer"
              >
                {item.status === 'active'
                  ? <ToggleRight size={20} className="text-[#10B981]" />
                  : <ToggleLeft size={20} className="text-zinc-500" />}
              </button>
            )}

            <button
              type="button"
              onClick={() => openEditModal(item)}
              title="编辑"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 transition-colors cursor-pointer"
            >
              <Pencil size={14} />
            </button>

            {item.status !== 'archived' && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleAction(item, 'archive')}
                title="手动归档"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-amber-400 hover:bg-zinc-800/70 transition-colors cursor-pointer"
              >
                <Archive size={14} />
              </button>
            )}

            <button
              type="button"
              disabled={isBusy || isRunning}
              onClick={() => void handleDelete(item)}
              title="删除"
              className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-zinc-800/70 transition-colors cursor-pointer"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        {/* 底部展开：运行记录 */}
        <div className="px-4 py-2 border-t border-[#262626]/80 flex items-center justify-between text-[11.5px] text-zinc-500">
          <button
            type="button"
            onClick={() => setExpandedRuns(s => ({ ...s, [item.id]: !s[item.id] }))}
            className="inline-flex items-center gap-1.5 hover:text-zinc-200 transition-colors cursor-pointer"
          >
            {runsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <History size={12} />
            运行记录（{item.runs?.length ?? 0}）
          </button>
          <span className="font-mono text-[11px] text-zinc-600 truncate max-w-[280px]">
            {item.storage_path_display}
          </span>
        </div>

        {runsOpen && (
          <div className="px-4 pb-3 pt-1 border-t border-[#262626]/60 bg-[#0A0A0A]/50 rounded-b-xl">
            {(!item.runs || item.runs.length === 0) ? (
              <div className="py-2 text-[12px] text-zinc-500">尚无运行记录，可点击右上角「立即运行」试跑一轮。</div>
            ) : (
              <div className="flex flex-col gap-1.5 mt-1">
                {item.runs.slice(0, 8).map(run => (
                  <div
                    key={run.id}
                    className="flex items-start justify-between gap-3 px-2.5 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-[12px]"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      {run.status === 'ok'
                        ? <CheckCircle2 size={13} className="text-[#10B981] flex-shrink-0 mt-0.5" />
                        : <XCircle size={13} className="text-red-400 flex-shrink-0 mt-0.5" />}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                          <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">
                            {run.trigger === 'manual' ? '手动' : '定时'}
                          </span>
                          <span>{formatDisplayTime(run.started_at)}</span>
                          <span>· {run.duration_ms}ms</span>
                        </div>
                        <div className={`mt-0.5 break-all ${run.status === 'error' ? 'text-red-300' : 'text-zinc-300'}`}>
                          {run.summary || run.error || '已完成'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenSession(item)}
                      className="flex-shrink-0 text-[11px] text-[#10B981] hover:underline cursor-pointer"
                    >
                      查看会话
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col flex-1 overflow-hidden bg-[#0A0A0A] text-zinc-100">
      {/* 顶栏 */}
      <header className="flex-shrink-0 flex items-center justify-between px-6 py-4 border-b border-[#262626] bg-[#0A0A0A]">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-[18px] font-semibold text-zinc-100">自动化引擎</h1>
            {counts.needs_attention > 0 && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30 font-medium">
                {counts.needs_attention} 项要处理
              </span>
            )}
          </div>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            本机运行时时钟触发（错过不补跑 · 最短 10 分钟间隔），每次续接专属持久化会话
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshList()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] bg-[#161616] border border-[#262626] text-zinc-300 hover:text-zinc-100 hover:border-zinc-600 transition-colors cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            刷新
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[13px] font-medium bg-[#10B981] text-[#0A0A0A] hover:bg-[#34D399] transition-colors cursor-pointer"
          >
            <Plus size={14} strokeWidth={2.2} />
            新建自动化
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
        {/* 一句话说清楚：自然语言生成器 */}
        <section className="rounded-xl bg-[#161616] border border-[#262626] p-4">
          <div className="flex items-center gap-2 text-[13px] font-medium text-zinc-200 mb-2.5">
            <Sparkles size={15} className="text-[#10B981]" />
            一句话说清楚，自动拆解定时或一次性任务
          </div>
          <form onSubmit={handleParseNL} className="flex items-center gap-2.5">
            <input
              type="text"
              value={nlText}
              onChange={e => setNlText(e.target.value)}
              placeholder="例如：每天早上 9 点汇总昨天项目提交发给我"
              className="flex-1 px-3.5 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#10B981]"
            />
            <button
              type="submit"
              disabled={!nlText.trim() || parsingNl}
              className="px-4 py-2 rounded-lg text-[13px] font-medium bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/35 hover:bg-[#10B981]/25 disabled:opacity-45 transition-colors cursor-pointer flex-shrink-0"
            >
              {parsingNl ? '解析中…' : '智能解析'}
            </button>
          </form>
          <div className="flex items-center flex-wrap gap-1.5 mt-2.5">
            <span className="text-[11px] text-zinc-500 mr-1">快捷示例：</span>
            {NL_EXAMPLES.map(example => (
              <button
                key={example}
                type="button"
                onClick={() => setNlText(example)}
                className="text-[11.5px] px-2.5 py-1 rounded-md bg-[#0A0A0A] border border-[#262626] text-zinc-400 hover:text-zinc-100 hover:border-zinc-600 transition-colors cursor-pointer"
              >
                {example}
              </button>
            ))}
          </div>
        </section>

        {/* 筛选条 */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[#161616] border border-[#262626]">
            {([
              { id: 'all', label: `全部 (${counts.total})` },
              { id: 'needs_attention', label: `要处理 (${counts.needs_attention})` },
              { id: 'active', label: `运行中 (${counts.active})` },
              { id: 'paused', label: `已暂停 (${counts.paused})` },
              { id: 'archived', label: `已归档 (${counts.archived})` },
            ] as const).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`px-3 py-1 rounded-lg text-[12px] font-medium transition-colors cursor-pointer ${
                  filterTab === tab.id
                    ? tab.id === 'needs_attention' && counts.needs_attention > 0
                      ? 'bg-[#F59E0B]/20 text-[#F59E0B]'
                      : 'bg-[#262626] text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            value={projectFilter}
            onChange={e => setProjectFilter(e.target.value)}
            aria-label="按工作区筛选"
            className="px-3 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-[12.5px] text-zinc-300 focus:outline-none focus:border-[#10B981]"
          >
            <option value="all">全部工作区与全局</option>
            <option value="__global__">仅全局（~/.skybot/schedules.json）</option>
            {projects.map(proj => (
              <option key={proj.id} value={proj.id}>
                项目：{proj.name}
              </option>
            ))}
          </select>
        </div>

        {error && (
          <div className="px-4 py-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-[12.5px] text-red-300 flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="text-red-400 hover:text-red-200 cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}

        {/* 要处理置顶分组 */}
        {needsAttentionItems.length > 0 && (
          <section className="space-y-2.5" data-section="needs-attention">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#F59E0B]">
              <AlertTriangle size={14} />
              <span>要处理 · 连续失败 3 次已自动置顶并停止继续触发</span>
            </div>
            <div className="space-y-2.5">
              {needsAttentionItems.map(item => renderAutomationCard(item, true))}
            </div>
          </section>
        )}

        {/* 常规自动化列表 */}
        {loading && items.length === 0 ? (
          <div className="py-12 text-center text-[13px] text-zinc-500">正在加载自动化任务…</div>
        ) : visibleItems.length === 0 ? (
          <div className="py-14 rounded-xl border border-dashed border-[#262626] bg-[#161616]/40 text-center">
            <Clock size={26} className="mx-auto text-zinc-600 mb-2" />
            <div className="text-[13.5px] text-zinc-300">暂无符合条件的自动化任务</div>
            <div className="text-[12px] text-zinc-500 mt-1">
              可以在上方输入一句话自动解析，或点击右上角「新建自动化」配置 Cron 与一次性计划。
            </div>
          </div>
        ) : (
          <section className="space-y-2.5">
            {regularItems.map(item => renderAutomationCard(item, false))}
          </section>
        )}
      </div>

      {/* 新建 / 编辑自动化弹窗 */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-[560px] rounded-2xl bg-[#161616] border border-[#262626] shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#262626]">
              <h2 className="text-[15px] font-semibold text-zinc-100">
                {form.editingId ? '编辑自动化任务' : '核对并创建自动化'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
              {form.warnings.length > 0 && (
                <div className="px-3.5 py-2 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 text-[12px] text-[#F59E0B] space-y-0.5">
                  {form.warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {formError && (
                <div className="px-3.5 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-[12px] text-red-300">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-[12px] text-zinc-400 mb-1">任务名称</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  placeholder="例如：每日提交汇总"
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                />
              </div>

              <div>
                <label className="block text-[12px] text-zinc-400 mb-1">执行指令（每次续接专属会话）</label>
                <textarea
                  rows={3}
                  value={form.prompt}
                  onChange={e => setForm(f => ({ ...f, prompt: e.target.value }))}
                  placeholder="写明到达设定时间后要交给 Bot 执行的完整任务..."
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                />
              </div>

              {/* 计划类型切换 */}
              <div>
                <label className="block text-[12px] text-zinc-400 mb-1.5">运行时间</label>
                <div className="grid grid-cols-2 gap-2 mb-2.5">
                  <button
                    type="button"
                    onClick={() => setForm(f => ({ ...f, schedule_type: 'cron' }))}
                    className={`py-2 rounded-lg text-[12.5px] font-medium border cursor-pointer transition-colors ${
                      form.schedule_type === 'cron'
                        ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
                        : 'bg-[#0A0A0A] border-[#262626] text-zinc-400'
                    }`}
                  >
                    重复执行（5 段式 Cron）
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm(f => ({ ...f, schedule_type: 'once' }))}
                    className={`py-2 rounded-lg text-[12.5px] font-medium border cursor-pointer transition-colors ${
                      form.schedule_type === 'once'
                        ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
                        : 'bg-[#0A0A0A] border-[#262626] text-zinc-400'
                    }`}
                  >
                    一次性执行
                  </button>
                </div>

                {form.schedule_type === 'cron' ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {CRON_PRESETS.map(p => (
                        <button
                          key={p.expr}
                          type="button"
                          onClick={() => setForm(f => ({ ...f, cron_expr: p.expr }))}
                          className={`text-[11.5px] px-2.5 py-1 rounded-md border cursor-pointer ${
                            form.cron_expr.trim() === p.expr
                              ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
                              : 'bg-[#0A0A0A] border-[#262626] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={form.cron_expr}
                      onChange={e => setForm(f => ({ ...f, cron_expr: e.target.value }))}
                      placeholder="分 时 日 月 周，例如 0 9 * * 1-5"
                      className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] font-mono text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                    />
                    <div className="text-[11px] text-zinc-500">
                      最短支持 10 分钟间隔；Skybot 关闭期间错过的周期不会补跑。
                    </div>
                  </div>
                ) : (
                  <div>
                    <input
                      type="datetime-local"
                      value={form.run_at_local}
                      onChange={e => setForm(f => ({ ...f, run_at_local: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                    />
                    <div className="text-[11px] text-zinc-500 mt-1">
                      一次性任务跑完满 1 天后自动归档（可随时在已归档列表恢复）。
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">工作区归属（决定落盘位置）</label>
                  <select
                    value={form.project_id}
                    onChange={e => setForm(f => ({ ...f, project_id: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                  >
                    <option value="">全局（~/.skybot/schedules.json）</option>
                    {projects.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name}{p.workspace_path ? ' (.skybot)' : ' (全局)'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">执行 Bot</label>
                  <select
                    value={form.bot_id}
                    onChange={e => setForm(f => ({ ...f, bot_id: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                  >
                    {bots.length === 0 && <option value="default">default</option>}
                    {bots.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.name}{b.cli_agent ? ` (${b.cli_agent})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">额度通道（互不回落）</label>
                  <select
                    value={form.channel}
                    onChange={e => setForm(f => ({ ...f, channel: e.target.value as AutomationChannel }))}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                  >
                    <option value="default">跟随 Bot 与全局默认</option>
                    <option value="local_cli">本机订阅账号（CLI）</option>
                    <option value="api">API Key 按量通道</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">指定模型（可选）</label>
                  <input
                    type="text"
                    list="skybot-auto-models"
                    value={form.model_id}
                    onChange={e => setForm(f => ({ ...f, model_id: e.target.value }))}
                    placeholder="留空则跟随 Bot 默认"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                  />
                  <datalist id="skybot-auto-models">
                    {globalModels.map(m => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#262626]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-[13px] bg-[#0A0A0A] border border-[#262626] text-zinc-300 hover:text-zinc-100 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="px-4 py-2 rounded-lg text-[13px] font-medium bg-[#10B981] text-[#0A0A0A] hover:bg-[#34D399] disabled:opacity-50 cursor-pointer"
                >
                  {savingForm ? '保存中…' : (form.editingId ? '保存修改' : '确认创建')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
