import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FileDiff,
  GitBranch,
  ListTree,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react'
import {
  fetchProjectMonitorAudit,
  fetchProjectMonitorDiff,
  fetchProjectMonitorTasks,
  revertProjectMonitorFile,
} from '../api/skybotApi'
import { useStore, type StudioMonitorTab } from '../store'
import { useChatStreamStore } from '../stores/chatStreamStore'
import type {
  MonitorAuditCategory,
  MonitorAuditResponse,
  MonitorDiffFile,
  MonitorDiffResponse,
  MonitorTaskStatus,
  MonitorTasksResponse,
  ProjectRecord,
} from '../types/api'

const TASK_STATUS_META: Record<MonitorTaskStatus, { label: string; cls: string }> = {
  planned: { label: 'planned', cls: 'bg-zinc-800/80 text-zinc-300 border-zinc-600/50' },
  'in-progress': { label: 'in-progress', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40' },
  waiting: { label: 'waiting', cls: 'bg-[#F59E0B]/15 text-[#FCD34D] border-[#F59E0B]/40' },
  'needs-you': { label: 'needs-you', cls: 'bg-[#F59E0B]/25 text-[#FDE68A] border-[#F59E0B]/60' },
  done: { label: 'done', cls: 'bg-[#10B981]/15 text-[#6EE7B7] border-[#10B981]/40' },
  canceled: { label: 'canceled', cls: 'bg-[#EF4444]/15 text-rose-300 border-[#EF4444]/40' },
}

const AUDIT_CATEGORY_LABELS: ReadonlyArray<{ id: 'all' | MonitorAuditCategory; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'shell', label: 'Shell' },
  { id: 'file', label: '文件' },
  { id: 'mcp', label: 'MCP' },
  { id: 'handoff', label: '交接' },
]

function UnifiedDiffPreview({ diffText }: { diffText: string }) {
  if (!diffText.trim()) {
    return <div className="px-3 py-2 text-[11px] text-zinc-500 font-mono">无文本 diff 内容</div>
  }
  const lines = diffText.split(/\r?\n/)
  return (
    <div className="bg-[#09090B] border-t border-[#222226] max-h-64 overflow-auto font-mono text-[11px] leading-[1.45]">
      {lines.map((line, idx) => {
        let cls = 'text-zinc-400 px-2.5'
        if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) {
          cls = 'text-zinc-500 bg-[#111114] px-2.5'
        } else if (line.startsWith('@@')) {
          cls = 'text-cyan-300 bg-cyan-500/8 px-2.5'
        } else if (line.startsWith('+')) {
          cls = 'text-[#6EE7B7] bg-[#10B981]/12 px-2.5'
        } else if (line.startsWith('-')) {
          cls = 'text-rose-300 bg-[#EF4444]/12 px-2.5'
        }
        return (
          <div key={idx} className={`whitespace-pre ${cls}`}>
            {line || ' '}
          </div>
        )
      })}
    </div>
  )
}

export interface StudioMonitorPanelProps {
  project: ProjectRecord
  worktreePath?: string | null
  width: number
  resizing: boolean
  onResizeStart: (e: React.MouseEvent) => void
  onClose: () => void
}

export function StudioMonitorPanel({
  project,
  worktreePath,
  width,
  resizing,
  onResizeStart,
  onClose,
}: StudioMonitorPanelProps) {
  const activeTab = useStore(s => s.studioMonitorTab)
  const setActiveTab = useStore(s => s.setStudioMonitorTab)
  const monitorTick = useChatStreamStore(s => s.studioMonitorTick)

  const [diffData, setDiffData] = useState<MonitorDiffResponse | null>(null)
  const [tasksData, setTasksData] = useState<MonitorTasksResponse | null>(null)
  const [auditData, setAuditData] = useState<MonitorAuditResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({})
  const [confirmRevertPath, setConfirmRevertPath] = useState<string | null>(null)
  const [revertingPath, setRevertingPath] = useState<string | null>(null)
  const [auditFilter, setAuditFilter] = useState<'all' | MonitorAuditCategory>('all')
  const [expandedAudits, setExpandedAudits] = useState<Record<string, boolean>>({})

  const loadTab = useCallback(
    async (tab: StudioMonitorTab, silent = false) => {
      if (!silent) setLoading(true)
      setError(null)
      try {
        if (tab === 'diff') {
          const res = await fetchProjectMonitorDiff(project.id, worktreePath)
          setDiffData(res)
        } else if (tab === 'tasks') {
          const res = await fetchProjectMonitorTasks(project.id)
          setTasksData(res)
        } else {
          const res = await fetchProjectMonitorAudit(project.id, { category: auditFilter, limit: 80 })
          setAuditData(res)
        }
      } catch (e) {
        setError((e as Error).message || '监控数据加载失败')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [auditFilter, project.id, worktreePath],
  )

  useEffect(() => {
    void loadTab(activeTab, false)
  }, [activeTab, loadTab])

  useEffect(() => {
    if (monitorTick === 0) return
    const t = window.setTimeout(() => {
      void loadTab(activeTab, true)
    }, 280)
    return () => window.clearTimeout(t)
  }, [activeTab, loadTab, monitorTick])

  async function handleRevertFile(file: MonitorDiffFile) {
    if (confirmRevertPath !== file.path) {
      setConfirmRevertPath(file.path)
      return
    }
    setConfirmRevertPath(null)
    setRevertingPath(file.path)
    setError(null)
    try {
      await revertProjectMonitorFile(project.id, { path: file.path, worktree_path: worktreePath })
      await loadTab('diff', false)
    } catch (e) {
      setError((e as Error).message || '单文件回滚失败')
    } finally {
      setRevertingPath(null)
    }
  }

  return (
    <aside
      data-studio-monitor="true"
      style={{ width, flexShrink: 0 }}
      aria-label="Studio 工程行为监控面板"
      className={`relative h-full bg-[#0D0E11] border-l border-[#262626] flex flex-col overflow-hidden ${resizing ? 'select-none' : ''}`}
    >
      {/* 左侧拖拽调宽热区 */}
      <div
        onMouseDown={onResizeStart}
        title="拖拽调整工程监控栏宽度"
        className={`absolute top-0 left-0 w-[4px] h-full z-20 cursor-col-resize ${resizing ? 'bg-cyan-400/50' : 'hover:bg-cyan-400/30'}`}
      />

      {/* 顶栏 */}
      <div className="px-3 py-2.5 border-b border-[#262626] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Activity size={14} className="text-cyan-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-zinc-100 truncate">行为监控面</div>
            <div className="text-[10.5px] text-zinc-500 truncate font-mono">{project.name}</div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            title="刷新监控状态"
            onClick={() => { void loadTab(activeTab, false) }}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#18181D] cursor-pointer transition-colors"
          >
            <RefreshCw size={12.5} className={loading ? 'animate-spin text-cyan-400' : ''} />
          </button>
          <button
            type="button"
            title="收起监控栏"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-[#18181D] cursor-pointer transition-colors"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* 三监控面 Tab */}
      <div className="px-2.5 pt-2 pb-2 border-b border-[#262626]/80 grid grid-cols-3 gap-1 shrink-0 bg-[#0A0A0D]">
        {([
          { id: 'diff' as const, label: '改动 & Diff', icon: <FileDiff size={11.5} /> },
          { id: 'tasks' as const, label: '任务树', icon: <ListTree size={11.5} /> },
          { id: 'audit' as const, label: '工具审计', icon: <Terminal size={11.5} /> },
        ]).map(t => {
          const active = activeTab === t.id
          return (
            <button
              key={t.id}
              type="button"
              data-studio-monitor-tab={t.id}
              aria-selected={active}
              onClick={() => setActiveTab(t.id)}
              className={`px-2 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                active
                  ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/40'
                  : 'text-zinc-400 hover:text-zinc-200 bg-[#141418] border border-transparent'
              }`}
            >
              {t.icon}
              <span className="truncate">{t.label}</span>
            </button>
          )
        })}
      </div>

      {error && (
        <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/35 text-[11px] text-rose-300 flex items-center gap-1.5">
          <AlertTriangle size={12} className="shrink-0" />
          <span className="truncate">{error}</span>
        </div>
      )}

      {/* 主滚动内容区 */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
        {activeTab === 'diff' && (
          <div data-studio-monitor-pane="diff" className="flex flex-col gap-2">
            {diffData && (
              <div className="rounded-xl bg-[#131418] border border-[#262626] p-2.5 flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <GitBranch size={12} className="text-cyan-400 shrink-0" />
                  <span className="font-mono text-zinc-200 truncate">{diffData.branch || (diffData.is_git_repo ? 'HEAD' : '非 Git')}</span>
                </div>
                <div className="flex items-center gap-1.5 font-mono shrink-0">
                  <span className="text-[#10B981]">+{diffData.summary.added}新</span>
                  <span className="text-[#F59E0B]">~{diffData.summary.modified}改</span>
                  <span className="text-[#EF4444]">-{diffData.summary.deleted}删</span>
                </div>
              </div>
            )}

            {diffData && !diffData.is_git_repo ? (
              <div className="rounded-xl bg-[#131418] border border-[#262626] p-4 text-center text-[11.5px] text-zinc-400">
                {diffData.note || '当前目录不是 Git 仓库，暂无工作区 Diff。'}
              </div>
            ) : diffData && diffData.files.length === 0 ? (
              <div className="rounded-xl bg-[#131418] border border-[#262626] p-4 text-center text-[11.5px] text-zinc-400">
                工作区干净，暂无未提交改动（已自动忽略 `.env*` 与 `.git`）。
              </div>
            ) : (
              diffData?.files.map(file => {
                const open = !!expandedFiles[file.path]
                const statusBadge =
                  file.status === 'added'
                    ? { label: '新增', cls: 'bg-[#10B981]/15 text-[#6EE7B7] border-[#10B981]/35' }
                    : file.status === 'deleted'
                      ? { label: '删除', cls: 'bg-[#EF4444]/15 text-rose-300 border-[#EF4444]/35' }
                      : { label: '修改', cls: 'bg-[#F59E0B]/15 text-[#FCD34D] border-[#F59E0B]/35' }
                const confirming = confirmRevertPath === file.path
                const busy = revertingPath === file.path

                return (
                  <div
                    key={file.path}
                    data-monitor-diff-file={file.path}
                    data-diff-status={file.status}
                    className="rounded-xl bg-[#131418] border border-[#262626] overflow-hidden"
                  >
                    <div className="px-2.5 py-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setExpandedFiles(prev => ({ ...prev, [file.path]: !open }))}
                        className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                      >
                        {open ? <ChevronDown size={12} className="text-zinc-500 shrink-0" /> : <ChevronRight size={12} className="text-zinc-500 shrink-0" />}
                        <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-medium border shrink-0 ${statusBadge.cls}`}>
                          {statusBadge.label}
                        </span>
                        <span className="text-[11.5px] font-mono text-zinc-200 truncate">{file.path}</span>
                      </button>

                      <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                        <span className="text-[#10B981]">+{file.insertions}</span>
                        {' '}
                        <span className="text-[#EF4444]">-{file.deletions}</span>
                      </span>

                      <button
                        type="button"
                        data-monitor-revert-file={file.path}
                        disabled={busy}
                        onClick={() => { void handleRevertFile(file) }}
                        title={confirming ? '再次点击确认回滚此文件' : '回滚该文件改动'}
                        className={`px-1.5 py-0.5 rounded text-[10px] inline-flex items-center gap-1 border shrink-0 cursor-pointer transition-colors ${
                          confirming
                            ? 'bg-[#EF4444]/20 border-[#EF4444]/60 text-rose-200'
                            : 'bg-[#1A1B20] border-[#2C2E35] text-zinc-400 hover:text-rose-300 hover:border-[#EF4444]/40'
                        }`}
                      >
                        <RotateCcw size={10} />
                        <span>{busy ? '…' : confirming ? '确认' : '回滚'}</span>
                      </button>
                    </div>
                    {open && <UnifiedDiffPreview diffText={file.diff} />}
                  </div>
                )
              })
            )}
          </div>
        )}

        {activeTab === 'tasks' && (
          <div data-studio-monitor-pane="tasks" className="flex flex-col gap-2.5">
            {tasksData && (
              <div className="grid grid-cols-3 gap-1.5">
                {(['planned', 'in-progress', 'waiting', 'needs-you', 'done', 'canceled'] as MonitorTaskStatus[]).map(st => {
                  const meta = TASK_STATUS_META[st]
                  return (
                    <div key={st} className={`rounded-lg border px-2 py-1 text-[10px] flex items-center justify-between ${meta.cls}`}>
                      <span className="truncate">{st}</span>
                      <span className="font-mono font-bold">{tasksData.summary[st] ?? 0}</span>
                    </div>
                  )
                })}
              </div>
            )}

            {!tasksData || tasksData.runs.length === 0 ? (
              <div className="rounded-xl bg-[#131418] border border-[#262626] p-4 text-center text-[11.5px] text-zinc-400">
                当前项目暂无任务树记录，发一条工程指令或创建 /goal 后将实时生成 Run → Task → Dispatch 拓扑。
              </div>
            ) : (
              tasksData.runs.map(run => {
                const rMeta = TASK_STATUS_META[run.status] ?? TASK_STATUS_META.planned
                return (
                  <div
                    key={run.run_id}
                    data-monitor-run={run.run_id}
                    className="rounded-xl bg-[#131418] border border-[#262626] p-2.5 flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-[#1B1D23] text-[9.5px] font-mono text-zinc-400 uppercase shrink-0">
                          {run.source}
                        </span>
                        <span className="text-[12px] font-medium text-zinc-100 truncate">{run.title}</span>
                      </div>
                      <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono shrink-0 ${rMeta.cls}`}>
                        {rMeta.label}
                      </span>
                    </div>

                    {run.dispatches.length > 0 && (
                      <div className="pl-2.5 border-l border-[#2A2C34] flex flex-col gap-1.5">
                        {run.dispatches.map(dp => {
                          const dMeta = TASK_STATUS_META[dp.status] ?? TASK_STATUS_META.planned
                          return (
                            <div
                              key={dp.id}
                              data-monitor-dispatch={dp.id}
                              className="rounded-lg bg-[#0B0C0F] border border-[#22242A] px-2 py-1.5 flex flex-col gap-1"
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="text-[11px] text-zinc-200 truncate">{dp.title}</span>
                                <span className={`px-1.5 py-0.5 rounded border text-[9px] font-mono shrink-0 ${dMeta.cls}`}>
                                  {dMeta.label}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap text-[10px] text-zinc-500">
                                {dp.bot_name && <span className="text-cyan-300/80">@{dp.bot_name}</span>}
                                {dp.depends_on.length > 0 && (
                                  <span className="font-mono text-zinc-400">依赖: {dp.depends_on.join(', ')}</span>
                                )}
                                {dp.blocked_count > 0 && (
                                  <span className="px-1 rounded bg-[#F59E0B]/15 text-[#FCD34D]">
                                    阻塞 {dp.blocked_count} 单元
                                  </span>
                                )}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        )}

        {activeTab === 'audit' && (
          <div data-studio-monitor-pane="audit" className="flex flex-col gap-2">
            <div className="flex items-center gap-1 flex-wrap">
              {AUDIT_CATEGORY_LABELS.map(cat => {
                const active = auditFilter === cat.id
                const count = auditData?.counts[cat.id] ?? 0
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setAuditFilter(cat.id)}
                    className={`px-2 py-1 rounded-md text-[10.5px] border cursor-pointer transition-colors ${
                      active
                        ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                        : 'bg-[#131418] border-[#262626] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {cat.label} ({count})
                  </button>
                )
              })}
            </div>

            {!auditData || auditData.events.length === 0 ? (
              <div className="rounded-xl bg-[#131418] border border-[#262626] p-4 text-center text-[11.5px] text-zinc-400">
                暂无工具调用审计记录（Shell / 文件读写 / MCP / 交接）。
              </div>
            ) : (
              auditData.events.map(ev => {
                const open = !!expandedAudits[ev.id]
                const statusCls =
                  ev.status === 'ok'
                    ? 'bg-[#10B981]/15 text-[#6EE7B7]'
                    : ev.status === 'blocked' || ev.status === 'rejected'
                      ? 'bg-[#F59E0B]/15 text-[#FCD34D]'
                      : 'bg-[#EF4444]/15 text-rose-300'
                return (
                  <div
                    key={ev.id}
                    data-monitor-audit-event={ev.id}
                    className="rounded-xl bg-[#131418] border border-[#262626] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedAudits(prev => ({ ...prev, [ev.id]: !open }))}
                      className="w-full px-2.5 py-2 text-left flex items-center justify-between gap-2 hover:bg-white/[0.02] cursor-pointer"
                    >
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-[#1B1D24] text-[9.5px] font-mono text-cyan-300 shrink-0">
                          {ev.category}
                        </span>
                        <span className="text-[11.5px] font-mono text-zinc-200 truncate">{ev.tool_name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-mono">
                        {ev.exit_code !== null && ev.exit_code !== undefined && (
                          <span className="text-zinc-400">exit={ev.exit_code}</span>
                        )}
                        {ev.duration_ms !== null && ev.duration_ms !== undefined && (
                          <span className="text-zinc-500">{ev.duration_ms}ms</span>
                        )}
                        <span className={`px-1.5 py-0.5 rounded ${statusCls}`}>{ev.status}</span>
                      </div>
                    </button>
                    {open && (
                      <div className="px-2.5 pb-2.5 pt-1 border-t border-[#222226] bg-[#09090B] flex flex-col gap-1.5 text-[10.5px]">
                        <div className="flex items-center justify-between text-zinc-500 font-mono">
                          <span>Bot: {ev.bot_id || '-'}</span>
                          <span>{ev.timestamp}</span>
                        </div>
                        {ev.summary && (
                          <div className="text-zinc-300 flex items-start gap-1">
                            {(ev.status === 'blocked' || ev.status === 'rejected') && (
                              <ShieldAlert size={11} className="text-[#F59E0B] mt-0.5 shrink-0" />
                            )}
                            <span className="break-words">{ev.summary}</span>
                          </div>
                        )}
                        <pre className="p-2 rounded bg-[#111114] border border-[#22242A] text-zinc-400 font-mono text-[10px] overflow-x-auto whitespace-pre-wrap break-all">
                          {JSON.stringify(ev.args ?? {}, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
