import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Clock,
  GitBranch,
  LayoutList,
  Network,
  Plus,
  Repeat,
  Send,
  Sparkles,
  X,
} from 'lucide-react'
import { useStore } from '../../store'
import { useInboxStore } from '../../stores/inboxStore'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
import type { InboxItemRecord } from '../../types/api'
import { FlowTwinSparkIcon, StudioPrecisionCubeIcon } from './SkybotIcons'

type TaskStatusFilter = 'all' | 'needs_you' | 'in_progress' | 'fyi'
type TaskViewMode = 'list' | 'panorama'
type RecurrenceRule = 'none' | 'daily' | 'weekly'

interface PanoramaStep {
  id: string
  title: string
  agentName: string
  agentInitials: string
  agentColor: string
  status: 'done' | 'running' | 'pending'
}

interface LocalTaskItem {
  id: string
  space: 'flow' | 'studio'
  title: string
  summary: string
  status: 'needs_you' | 'in_progress' | 'fyi' | 'done'
  dispatched: boolean
  assignee: string
  recurrence: RecurrenceRule
  createdAt: string
  steps?: PanoramaStep[]
}

interface ApiTaskStep {
  step_id: string
  title: string
  agent_id: string
  agent_name: string
  status: 'pending' | 'running' | 'done' | 'failed'
}

interface ApiTaskRecord {
  id: string
  title: string
  description: string
  space: 'flow' | 'studio'
  status: 'pending' | 'running' | 'info' | 'done'
  category: 'goal' | 'task' | 'approval' | 'report'
  cron_expr?: string | null
  created_at: string
  updated_at: string
  subtasks?: ApiTaskStep[]
}

interface ApiTasksResponse {
  items?: ApiTaskRecord[]
}

const STEP_COLORS = ['#8CE0C3', '#9D8CFF', '#8CC8FF', '#F4A261', '#DCE4F2']

function mapApiTaskStatus(status: ApiTaskRecord['status']): LocalTaskItem['status'] {
  if (status === 'pending') return 'needs_you'
  if (status === 'running') return 'in_progress'
  if (status === 'done') return 'done'
  return 'fyi'
}

function mapApiCronToRecurrence(cron?: string | null): RecurrenceRule {
  if (!cron) return 'none'
  const parts = cron.trim().split(/\s+/)
  if (parts.length >= 5 && parts[4] !== '*') return 'weekly'
  return 'daily'
}

function formatTaskTime(isoStr?: string): string {
  if (!isoStr) return '刚刚'
  const ts = Date.parse(isoStr)
  if (Number.isNaN(ts)) return isoStr
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000))
  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin}分钟前`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}小时前`
  return new Date(ts).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function mapApiTaskToLocal(task: ApiTaskRecord): LocalTaskItem {
  const steps: PanoramaStep[] | undefined =
    Array.isArray(task.subtasks) && task.subtasks.length > 0
      ? task.subtasks.map((st, idx) => ({
          id: st.step_id || `${task.id}-step-${idx}`,
          title: st.title,
          agentName: st.agent_name || st.agent_id || '助手',
          agentInitials: (st.agent_name || st.agent_id || '助').slice(0, 1).toUpperCase(),
          agentColor: STEP_COLORS[idx % STEP_COLORS.length],
          status: st.status === 'done' ? 'done' : st.status === 'running' ? 'running' : 'pending',
        }))
      : undefined

  return {
    id: task.id,
    space: task.space,
    title: task.title,
    summary: task.description || (task.category === 'approval' ? '待确认审批事项' : '已持久化事项'),
    status: mapApiTaskStatus(task.status),
    dispatched: task.category !== 'task' || Boolean(steps && steps.length > 0),
    assignee: steps?.[0]?.agentName || (task.space === 'studio' ? '工程大管家' : '随行助手'),
    recurrence: mapApiCronToRecurrence(task.cron_expr),
    createdAt: formatTaskTime(task.updated_at || task.created_at),
    steps,
  }
}

const DEFAULT_LOCAL_TASKS: LocalTaskItem[] = [
  {
    id: 'task-flow-1',
    space: 'flow',
    title: '每日早间 AI 产品与开源生态简报',
    summary: '自动抓取重点关注频道与技术博客，汇总成 3 分钟精读卡片',
    status: 'in_progress',
    dispatched: true,
    assignee: '随行助手',
    recurrence: 'daily',
    createdAt: '今天 08:30',
    steps: [
      { id: 's1', title: '采集订阅源与热榜', agentName: '情报员', agentInitials: '情', agentColor: '#8CE0C3', status: 'done' },
      { id: 's2', title: '提炼核心观点与对比', agentName: '随行助手', agentInitials: '随', agentColor: '#9D8CFF', status: 'running' },
      { id: 's3', title: '沉淀至资料库 AI 产物', agentName: '归档助手', agentInitials: '归', agentColor: '#DCE4F2', status: 'pending' },
    ],
  },
  {
    id: 'task-flow-2',
    space: 'flow',
    title: '整理本月个人学习目标与里程碑复盘',
    summary: '结合近两周聊天记录，输出可执行的下周学习清单',
    status: 'fyi',
    dispatched: false,
    assignee: '个人备忘',
    recurrence: 'weekly',
    createdAt: '昨天',
  },
  {
    id: 'task-studio-1',
    space: 'studio',
    title: '第二阶段 NavRail 流体开关与双空间架构联调',
    summary: '拆解为视觉规范落地、交互动画验证与生产构建自检 3 个节点',
    status: 'in_progress',
    dispatched: true,
    assignee: '紫璃',
    recurrence: 'none',
    createdAt: '25分钟前',
    steps: [
      { id: 'st1', title: '接口前缀与数据结构核查', agentName: '蓝汐', agentInitials: '蓝', agentColor: '#4EA8DE', status: 'done' },
      { id: 'st2', title: '全站外壳与 NavRail 重构', agentName: '紫璃', agentInitials: '紫', agentColor: '#9D8CFF', status: 'running' },
      { id: 'st3', title: '端到端回归与发布验收', agentName: '白珑', agentInitials: '白', agentColor: '#8CC8FF', status: 'pending' },
    ],
  },
  {
    id: 'task-studio-2',
    space: 'studio',
    title: '审批：更新工作区依赖并执行前端生产构建',
    summary: '需要你确认是否放行 npm run build 与本地受控提交',
    status: 'needs_you',
    dispatched: true,
    assignee: '工程大管家',
    recurrence: 'none',
    createdAt: '12分钟前',
  },
]

const STATUS_TABS: ReadonlyArray<{ id: TaskStatusFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'needs_you', label: '待处理' },
  { id: 'in_progress', label: '进行中' },
  { id: 'fyi', label: '知会' },
]

function cycleRecurrence(cur: RecurrenceRule): RecurrenceRule {
  if (cur === 'none') return 'daily'
  if (cur === 'daily') return 'weekly'
  return 'none'
}

function recurrenceLabel(r: RecurrenceRule): string {
  if (r === 'daily') return '每日循环'
  if (r === 'weekly') return '每周循环'
  return '单次'
}

/**
 * 统一「事项」中枢（合并 Mira 事项与收件箱）
 * - 随顶部双空间开关自动切换上下文（Flow 个人目标/调研/简报 vs Studio 工程工单/代码审批）
 * - 顶部快捷指令发射台 `+ 先记一件事...`（仅保存备忘 / 派发执行 POST /api/p1/tasks auto_dispatch:true）
 * - 状态过滤：全部 | 待处理 | 进行中 | 知会
 * - 顶部 `列表 | 全景` 切换开关：内置轻量「任务拆解全景小视图」
 */
export function TasksHubPage({
  onNavigateToSource,
}: {
  onNavigateToSource?: (item: InboxItemRecord) => void
}) {
  const workspaceMode = useStore(s => s.workspaceMode)
  const studioProjects = useP1WorkspaceStore(s => s.studioProjects)
  const selectedStudioProjectId = useP1WorkspaceStore(s => s.selectedStudioProjectId)
  const inboxItems = useInboxStore(s => s.items)
  const resolveItem = useInboxStore(s => s.resolveItem)

  const [draftTitle, setDraftTitle] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [statusFilter, setStatusFilter] = useState<TaskStatusFilter>('all')
  const [viewMode, setViewMode] = useState<TaskViewMode>('list')
  const [localTasks, setLocalTasks] = useState<LocalTaskItem[]>(DEFAULT_LOCAL_TASKS)
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [toastMsg, setToastMsg] = useState<string | null>(null)

  const isStudio = workspaceMode === 'studio'
  const accentColor = isStudio ? '#8CC8FF' : '#8CE0C3'
  const accentBg = isStudio ? 'rgba(140, 200, 255, 0.14)' : 'rgba(140, 224, 195, 0.14)'
  const activeProject = studioProjects.find(p => p.project_id === selectedStudioProjectId) ?? studioProjects[0] ?? null

  const fetchTasks = useCallback(async (space: 'flow' | 'studio') => {
    try {
      const res = await fetch(`/api/p1/tasks?space=${encodeURIComponent(space)}`)
      if (!res.ok) return
      const data = (await res.json()) as ApiTasksResponse
      if (!Array.isArray(data.items)) return
      const mapped = data.items.map(mapApiTaskToLocal)
      setLocalTasks(prev => [...mapped, ...prev.filter(t => t.space !== space)])
    } catch {
      // 接口异常时回退本地兜底
    }
  }, [])

  useEffect(() => {
    void fetchTasks(workspaceMode)
  }, [workspaceMode, fetchTasks])

  function flashToast(msg: string) {
    setToastMsg(msg)
    window.setTimeout(() => setToastMsg(prev => (prev === msg ? null : prev)), 2600)
  }

  async function handleCreateTask(autoDispatch: boolean) {
    const clean = draftTitle.trim()
    if (!clean || submitting) return
    setSubmitting(true)

    let createdFromApi: LocalTaskItem | null = null
    try {
      const res = await fetch('/api/p1/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: clean,
          space: workspaceMode,
          project_id: isStudio ? activeProject?.project_id ?? null : null,
          auto_dispatch: autoDispatch,
        }),
      })
      if (res.ok) {
        const saved = (await res.json()) as ApiTaskRecord
        createdFromApi = mapApiTaskToLocal(saved)
      }
    } catch {
      // graceful local fallback when backend endpoint is not yet live
    } finally {
      const created: LocalTaskItem = createdFromApi ?? {
        id: `local-${Date.now()}`,
        space: workspaceMode,
        title: clean,
        summary: autoDispatch
          ? (isStudio ? '已自动派发给工程大管家后台拆解执行' : '已自动派发给随行助手后台执行')
          : '已保存为个人备忘事项',
        status: autoDispatch ? 'in_progress' : 'fyi',
        dispatched: autoDispatch,
        assignee: autoDispatch ? (isStudio ? '工程大管家' : '随行助手') : '个人备忘',
        recurrence: 'none',
        createdAt: '刚刚',
        steps: autoDispatch
          ? [
              { id: 'n1', title: '理解需求与上下文', agentName: isStudio ? '工程大管家' : '随行助手', agentInitials: isStudio ? '管' : '随', agentColor: accentColor, status: 'done' },
              { id: 'n2', title: '后台执行与产物生成', agentName: isStudio ? '紫璃' : '随行助手', agentInitials: isStudio ? '紫' : '随', agentColor: '#9D8CFF', status: 'running' },
              { id: 'n3', title: '回传结果等待验收', agentName: 'Skyron', agentInitials: 'S', agentColor: '#DCE4F2', status: 'pending' },
            ]
          : undefined,
      }
      setLocalTasks(prev => [created, ...prev.filter(t => t.id !== created.id)])
      setDraftTitle('')
      setSubmitting(false)
      flashToast(autoDispatch ? '已派发给助手后台执行' : '已保存为个人备忘')
    }
  }

  const spaceInboxItems = useMemo(() => {
    return inboxItems.filter(it => {
      const itemIsStudio = Boolean(it.project_id || it.group_id)
      if (isStudio !== itemIsStudio) return false
      if (statusFilter === 'all') return true
      if (statusFilter === 'needs_you') return it.status === 'needs_you'
      if (statusFilter === 'in_progress') return it.status === 'in_progress'
      return it.status === 'done' || it.status === 'archived' || it.status === 'unread'
    })
  }, [inboxItems, isStudio, statusFilter])

  const filteredLocalTasks = useMemo(() => {
    return localTasks.filter(t => {
      if (t.space !== workspaceMode) return false
      if (statusFilter === 'all') return true
      return t.status === statusFilter
    })
  }, [localTasks, workspaceMode, statusFilter])

  const panoramaTasks = useMemo(
    () => filteredLocalTasks.filter(t => t.steps && t.steps.length > 0),
    [filteredLocalTasks],
  )

  return (
    <div
      data-tasks-hub-page="true"
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#121418] text-[#E8ECF4] pt-11 overflow-hidden"
    >
      {/* 顶栏标题 + 列表/全景切换 */}
      <header className="px-6 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            style={{ color: accentColor, backgroundColor: accentBg }}
            className="w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0"
          >
            {isStudio ? <StudioPrecisionCubeIcon size={16} /> : <FlowTwinSparkIcon size={16} />}
          </span>
          <div className="min-w-0">
            <h1 className="text-[15px] font-semibold truncate">
              {isStudio ? `事项与工程审批 · ${activeProject?.name || 'Studio'}` : '事项与异步任务 · Flow'}
            </h1>
            <p className="text-[11.5px] text-zinc-400 truncate">
              {isStudio
                ? '集中处理当前项目的工程工单、代码改动审批与多 Agent 拆解进度'
                : '承接长耗时个人调研、目标拆解与每日定时简报，不堵塞聊天窗口'}
            </p>
          </div>
        </div>

        {/* 列表 | 全景 切换开关 */}
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-[10px] bg-[#1A1D24] border border-white/[0.08] shrink-0">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`px-3 py-1.5 rounded-[8px] text-[11.5px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              viewMode === 'list'
                ? 'bg-[#DCE4F2]/[0.14] text-[#DCE4F2] font-medium'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <LayoutList size={13} />
            <span>列表</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('panorama')}
            className={`px-3 py-1.5 rounded-[8px] text-[11.5px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              viewMode === 'panorama'
                ? 'bg-[#DCE4F2]/[0.14] text-[#DCE4F2] font-medium'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Network size={13} />
            <span>全景</span>
          </button>
        </div>
      </header>

      {/* 顶部快捷指令发射台 + 状态筛选胶囊 */}
      <div className="px-6 py-3.5 border-b border-white/[0.06] bg-[#1A1D24]/50 flex flex-col gap-3 shrink-0">
        <div className="flex items-center gap-2 rounded-[12px] bg-[#1A1D24] border border-white/[0.1] focus-within:border-[#DCE4F2]/40 px-3 py-2 transition-colors">
          <Plus size={15} style={{ color: accentColor }} className="shrink-0" />
          <input
            type="text"
            value={draftTitle}
            onChange={e => setDraftTitle(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void handleCreateTask(true)
              }
            }}
            placeholder={isStudio ? '先记一条工程任务或待审批工单，回车直接派发给工程大管家…' : '先记一件事，或写下需求直接派发给随行助手后台执行…'}
            className="flex-1 bg-transparent text-[13px] text-[#E8ECF4] placeholder:text-zinc-400 outline-none"
          />
          <button
            type="button"
            disabled={!draftTitle.trim() || submitting}
            onClick={() => { void handleCreateTask(false) }}
            className="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] disabled:opacity-40 text-[11.5px] text-zinc-300 cursor-pointer shrink-0 transition-colors"
          >
            仅保存备忘
          </button>
          <button
            type="button"
            disabled={!draftTitle.trim() || submitting}
            onClick={() => { void handleCreateTask(true) }}
            style={{ backgroundColor: accentColor }}
            className="h-7 px-3 rounded-lg text-[#121418] text-[11.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer shrink-0 transition-opacity"
          >
            <Send size={11.5} />
            <span>派发执行</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            {STATUS_TABS.map(tab => {
              const active = statusFilter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1 rounded-full text-[11.5px] border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#DCE4F2]/[0.14] border-[#DCE4F2]/35 text-[#DCE4F2] font-medium'
                      : 'bg-transparent border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>

          {toastMsg && (
            <span className="text-[11.5px] text-[#8CE0C3] inline-flex items-center gap-1">
              <Sparkles size={12} />
              <span>{toastMsg}</span>
            </span>
          )}
        </div>
      </div>

      {/* 主体内容区：列表视图 / 任务拆解全景视图 */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 flex flex-col gap-3">
        {viewMode === 'panorama' ? (
          panoramaTasks.length === 0 ? (
            <div className="my-auto text-center py-12 text-zinc-400 text-[13px]">
              当前空间暂无带拆解节点的复杂任务，可在上方输入需求并点击「派发执行」生成任务全景链。
            </div>
          ) : (
            panoramaTasks.map(task => (
              <div
                key={task.id}
                data-task-panorama-card="true"
                className="p-4 rounded-[14px] bg-[#1A1D24] border border-white/[0.08] flex flex-col gap-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <GitBranch size={14} style={{ color: accentColor }} className="shrink-0" />
                    <span className="text-[13.5px] font-semibold truncate">{task.title}</span>
                  </div>
                  <span className="text-[11px] text-zinc-400 shrink-0">{task.createdAt}</span>
                </div>

                {/* 横向节点 SVG 连线视图 */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {task.steps?.map((step, idx) => {
                    const badgeStyle = step.status === 'done'
                      ? 'bg-[#8CE0C3]/15 text-[#8CE0C3] border-[#8CE0C3]/35'
                      : step.status === 'running'
                        ? 'bg-[#8CC8FF]/15 text-[#8CC8FF] border-[#8CC8FF]/35'
                        : 'bg-white/[0.05] text-zinc-400 border-white/[0.1]'
                    const statusLabel = step.status === 'done'
                      ? '已完成'
                      : step.status === 'running'
                        ? '进行中'
                        : '待处理'
                    const nextStep = task.steps?.[idx + 1]
                    const isFlowing = step.status === 'running' || (step.status === 'done' && nextStep?.status === 'running')
                    const lineColor = step.status === 'done'
                      ? '#8CE0C3'
                      : step.status === 'running'
                        ? accentColor
                        : 'rgba(220, 228, 242, 0.28)'

                    return (
                      <div key={step.id} className="flex items-center gap-1.5 shrink-0">
                        <div
                          className={`w-[216px] p-3 rounded-[12px] bg-[#121418] border flex flex-col gap-2 transition-colors ${
                            step.status === 'running'
                              ? 'border-[#8CC8FF]/40 shadow-[0_0_14px_rgba(140,200,255,0.12)]'
                              : 'border-white/[0.08]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                style={{ backgroundColor: `${step.agentColor}22`, color: step.agentColor, borderColor: `${step.agentColor}50` }}
                                className="w-6 h-6 rounded-full border text-[10.5px] font-bold flex items-center justify-center shrink-0"
                              >
                                {step.agentInitials}
                              </span>
                              <span className="text-[11.5px] text-zinc-300 truncate">{step.agentName}</span>
                            </div>
                            <span className={`px-1.5 py-0.5 rounded-full border text-[10px] shrink-0 ${badgeStyle}`}>
                              {statusLabel}
                            </span>
                          </div>
                          <div className="text-[12px] text-[#E8ECF4] leading-snug">{step.title}</div>
                        </div>

                        {idx < (task.steps?.length ?? 0) - 1 && (
                          <svg
                            width="36"
                            height="18"
                            viewBox="0 0 36 18"
                            fill="none"
                            aria-hidden="true"
                            className="shrink-0 overflow-visible"
                          >
                            <line
                              x1="2"
                              y1="9"
                              x2="28"
                              y2="9"
                              stroke={lineColor}
                              strokeWidth="1.6"
                              strokeLinecap="round"
                              strokeOpacity={isFlowing ? 0.45 : 0.65}
                            />
                            {isFlowing && (
                              <line
                                x1="2"
                                y1="9"
                                x2="28"
                                y2="9"
                                stroke={accentColor}
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeDasharray="6 10"
                                className="skybot-svg-flow-pulse"
                              />
                            )}
                            <path
                              d="M25.5 5.5L31 9L25.5 12.5"
                              stroke={isFlowing ? accentColor : lineColor}
                              strokeWidth="1.6"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))
          )
        ) : (
          <>
            {/* 实时收件箱审批与待回复卡片 */}
            {spaceInboxItems.map(item => (
              <div
                key={item.id}
                className="p-4 rounded-[14px] bg-[#1A1D24] border border-white/[0.09] flex flex-col gap-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[#F4A261]/15 text-[#F6BA88] border border-[#F4A261]/35">
                        {item.status === 'needs_you' ? '待处理审批' : item.status === 'in_progress' ? '进行中' : '知会'}
                      </span>
                      <span className="text-[13.5px] font-medium text-[#E8ECF4] truncate">{item.title}</span>
                    </div>
                    {item.body && (
                      <p className="text-[12px] text-zinc-400 mt-1 leading-relaxed">{item.body}</p>
                    )}
                  </div>
                  {onNavigateToSource && (
                    <button
                      type="button"
                      onClick={() => onNavigateToSource(item)}
                      className="text-[11.5px] text-[#DCE4F2] hover:underline shrink-0 cursor-pointer"
                    >
                      查看来源 →
                    </button>
                  )}
                </div>

                {item.status === 'needs_you' && (
                  <div className="flex items-center gap-2 flex-wrap pt-1">
                    <input
                      type="text"
                      value={replyDrafts[item.id] ?? ''}
                      onChange={e => setReplyDrafts(prev => ({ ...prev, [item.id]: e.target.value }))}
                      placeholder="补充一句说明（可选）…"
                      className="flex-1 min-w-[180px] h-8 px-3 rounded-lg bg-[#121418] border border-white/[0.08] text-[12px] text-zinc-100 placeholder:text-zinc-400 outline-none focus:border-[#DCE4F2]/40"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void resolveItem(item, {
                          decision: 'approved',
                          option_id: 'approved',
                          reply_text: replyDrafts[item.id]?.trim() || undefined,
                          resume_bot: true,
                        })
                      }}
                      className="h-8 px-3 rounded-lg bg-[#8CE0C3]/18 hover:bg-[#8CE0C3]/28 border border-[#8CE0C3]/40 text-[#8CE0C3] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Check size={12.5} />
                      <span>批准继续</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void resolveItem(item, {
                          decision: 'rejected',
                          option_id: 'rejected',
                          reply_text: replyDrafts[item.id]?.trim() || undefined,
                          resume_bot: false,
                        })
                      }}
                      className="h-8 px-3 rounded-lg bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.1] text-zinc-300 hover:text-rose-200 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <X size={12.5} />
                      <span>驳回</span>
                    </button>
                  </div>
                )}
              </div>
            ))}

            {/* 本地/派发事项卡片 */}
            {filteredLocalTasks.map(task => (
              <div
                key={task.id}
                className="p-4 rounded-[14px] bg-[#1A1D24] border border-white/[0.08] hover:border-white/[0.14] transition-colors flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10.5px] border ${
                          task.status === 'needs_you'
                            ? 'bg-[#F4A261]/15 text-[#F6BA88] border-[#F4A261]/35'
                            : task.status === 'in_progress'
                              ? 'bg-[#8CC8FF]/15 text-[#8CC8FF] border-[#8CC8FF]/35'
                              : task.status === 'done'
                                ? 'bg-[#8CE0C3]/15 text-[#8CE0C3] border-[#8CE0C3]/35'
                                : 'bg-white/[0.06] text-zinc-300 border-white/[0.1]'
                        }`}
                      >
                        {task.status === 'needs_you' ? '待处理' : task.status === 'in_progress' ? '进行中' : task.status === 'done' ? '已完成' : '知会'}
                      </span>
                      <span className="text-[13.5px] font-medium text-[#E8ECF4]">{task.title}</span>
                    </div>
                    <p className="text-[12px] text-zinc-400 mt-1">{task.summary}</p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setLocalTasks(prev => prev.map(t =>
                          t.id === task.id ? { ...t, recurrence: cycleRecurrence(t.recurrence) } : t,
                        ))
                      }}
                      title="点击切换轻量化定时循环规则"
                      className={`h-7 px-2 rounded-lg border text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors ${
                        task.recurrence !== 'none'
                          ? 'bg-[#DCE4F2]/[0.12] border-[#DCE4F2]/30 text-[#DCE4F2]'
                          : 'bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <Repeat size={11} />
                      <span>{recurrenceLabel(task.recurrence)}</span>
                    </button>

                    {task.status !== 'done' && (
                      <button
                        type="button"
                        onClick={() => {
                          setLocalTasks(prev => prev.map(t =>
                            t.id === task.id ? { ...t, status: 'done' } : t,
                          ))
                        }}
                        className="h-7 px-2.5 rounded-lg bg-[#8CE0C3]/15 hover:bg-[#8CE0C3]/25 border border-[#8CE0C3]/35 text-[#8CE0C3] text-[11px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 size={11.5} />
                        <span>完成</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-zinc-400 pt-1 border-t border-white/[0.05]">
                  <span>负责人：{task.assignee}</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock size={11} />
                    <span>{task.createdAt}</span>
                  </span>
                </div>
              </div>
            ))}

            {spaceInboxItems.length === 0 && filteredLocalTasks.length === 0 && (
              <div className="my-auto text-center py-14 text-zinc-400 text-[13px]">
                当前筛选条件下暂无事项，可在上方输入一条任务或派发给助手执行。
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
