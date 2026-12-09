import { useMemo, useState } from 'react'
import { CloudRain, FolderGit2, Shield, Sparkles, Sun, Undo2 } from 'lucide-react'
import { updateProjectApi } from '../api/skybotApi'
import { useStore } from '../store'
import { useChatStreamStore } from '../stores/chatStreamStore'
import { useInboxStore } from '../stores/inboxStore'
import type { InboxItemRecord, StudioPermissionLevel } from '../types/api'

const PERMISSION_OPTIONS: ReadonlyArray<{
  id: StudioPermissionLevel
  label: string
  hint: string
  tone: string
}> = [
  { id: 'own', label: '只读 own', hint: '禁止写盘与终端，仅只读洞察', tone: 'text-zinc-300 border-zinc-600/60 bg-zinc-800/70' },
  { id: 'ask', label: '逐次审批 ask', hint: '读/写/命令全部弹窗审批', tone: 'text-[#FCD34D] border-[#F59E0B]/45 bg-[#F59E0B]/10' },
  { id: 'accept-edits', label: '智能护航', hint: '只读放行，写入与命令需审批', tone: 'text-cyan-300 border-cyan-500/45 bg-cyan-500/10' },
  { id: 'auto', label: '沙箱自动', hint: 'workspace_root 内自动放行', tone: 'text-[#6EE7B7] border-[#10B981]/45 bg-[#10B981]/10' },
  { id: 'full-access', label: '全权放行', hint: '仍受目录围栏与 .env 红线约束', tone: 'text-rose-300 border-rose-500/45 bg-rose-500/10' },
]

const THEME_OPTIONS: ReadonlyArray<{ id: string; label: string; icon: React.ReactNode }> = [
  { id: 'starfield', label: '星空', icon: <Sparkles size={11} /> },
  { id: 'rainstorm', label: '暴雨', icon: <CloudRain size={11} /> },
  { id: 'sunshine', label: '晴日', icon: <Sun size={11} /> },
]

export function WorkspaceModeBar() {
  const workspaceMode = useStore(s => s.workspaceMode)
  const setWorkspaceMode = useStore(s => s.setWorkspaceMode)
  const islandTheme = useStore(s => s.islandTheme)
  const setIslandTheme = useStore(s => s.setIslandTheme)
  const studioPermissionLevel = useStore(s => s.studioPermissionLevel)
  const setStudioPermissionLevel = useStore(s => s.setStudioPermissionLevel)
  const studioProjectId = useStore(s => s.studioProjectId)
  const enterStudioForProject = useStore(s => s.enterStudioForProject)
  const setActiveView = useStore(s => s.setActiveView)

  const projects = useChatStreamStore(s => s.projects)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const openGroupChat = useChatStreamStore(s => s.openGroupChat)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const loadProjects = useChatStreamStore(s => s.loadProjects)
  const inboxItems = useInboxStore(s => s.items)

  const [savingPerm, setSavingPerm] = useState(false)

  const currentProjectId = activeProjectId ?? studioProjectId ?? projects[0]?.id ?? null
  const currentProject = useMemo(
    () => (currentProjectId ? projects.find(p => p.id === currentProjectId) : undefined),
    [projects, currentProjectId],
  )
  const effectivePermission: StudioPermissionLevel =
    currentProject?.permission_level ?? studioPermissionLevel

  const studioAlerts = useMemo(
    () => inboxItems.filter(it => it.status === 'needs_you' && !!it.project_id),
    [inboxItems],
  )
  const topStudioAlert: InboxItemRecord | undefined = studioAlerts[0]

  function handleJumpToStudioAlert(item: InboxItemRecord) {
    if (item.project_id) {
      enterStudioForProject(item.project_id)
    } else {
      setWorkspaceMode('studio')
    }
    if (item.group_id) {
      openGroupChat(item.group_id)
    } else {
      openSingleChat(item.bot_id ?? undefined, item.session_id ?? undefined, item.project_id ?? null)
    }
    setActiveView('chat')
  }

  async function handlePermissionChange(nextLevel: StudioPermissionLevel) {
    setStudioPermissionLevel(nextLevel)
    useChatStreamStore.setState({ permissionOverridden: false })
    if (!currentProject || savingPerm) return
    setSavingPerm(true)
    try {
      await updateProjectApi(currentProject.id, { permission_level: nextLevel })
      await loadProjects()
    } catch {
      // ignore transient network errors; local level already applied
    } finally {
      setSavingPerm(false)
    }
  }

  return (
    <header
      data-workspace-bar="true"
      aria-label="双工作空间模式栏"
      className="h-10 px-3 bg-[#0A0A0A] border-b border-[#262626]/90 flex items-center justify-between gap-3 shrink-0 select-none"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {/* 英文双工作空间切换胶囊 [ Flow ✦ | Studio ] */}
        <div
          data-workspace-switcher="true"
          role="group"
          aria-label="工作空间模式切换"
          className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-[#111114] border border-[#262626] shrink-0"
        >
          <button
            type="button"
            data-workspace-mode-btn="flow"
            aria-pressed={workspaceMode === 'flow'}
            onClick={() => setWorkspaceMode('flow')}
            className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium tracking-wide transition-all duration-300 cursor-pointer flex items-center gap-1 ${
              workspaceMode === 'flow'
                ? 'bg-[#10B981]/18 text-[#6EE7B7] border border-[#10B981]/45 shadow-[0_0_12px_rgba(16,185,129,0.22)]'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <span>Flow</span>
            <span className={workspaceMode === 'flow' ? 'text-[#10B981]' : 'text-zinc-500'}>✦</span>
          </button>

          <button
            type="button"
            data-workspace-mode-btn="studio"
            aria-pressed={workspaceMode === 'studio'}
            onClick={() => setWorkspaceMode('studio')}
            className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium tracking-wide transition-all duration-300 cursor-pointer flex items-center gap-1.5 ${
              workspaceMode === 'studio'
                ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/45 shadow-[0_0_12px_rgba(6,182,212,0.22)]'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <span>Studio</span>
            {studioAlerts.length > 0 && (
              <span
                data-workspace-studio-alert-count="true"
                className="min-w-[15px] h-[15px] px-1 rounded-full bg-[#F59E0B] text-[#0A0A0A] text-[9.5px] font-bold leading-none flex items-center justify-center"
              >
                {studioAlerts.length}
              </span>
            )}
          </button>
        </div>

        {/* 模式专属上下文指示 / 跨空间预警 */}
        {workspaceMode === 'flow' ? (
          <div className="flex items-center gap-2 min-w-0">
            <span
              data-flow-safety-badge="true"
              title="Flow 随行空间硬权限上限：默认只读，禁止代码写盘与高危终端执行"
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#10B981]/10 border border-[#10B981]/30 text-[10.5px] text-[#6EE7B7] shrink-0"
            >
              <Shield size={10.5} />
              <span>只读随行</span>
            </span>
            {topStudioAlert && (
              <button
                type="button"
                data-studio-cross-space-tag="true"
                onClick={() => handleJumpToStudioAlert(topStudioAlert)}
                title="Studio 工程舱有高危审批或决策等待处理，点击立即进入工程舱"
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/45 text-[11px] text-[#FCD34D] max-w-[340px] transition-colors cursor-pointer"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
                <span className="font-mono shrink-0">
                  [Studio · {topStudioAlert.project_name || topStudioAlert.project_id}]
                </span>
                <span className="truncate text-zinc-100">{topStudioAlert.title}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setWorkspaceMode('flow')}
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#161616] hover:bg-[#1E1E22] border border-[#262626] text-[10.5px] text-zinc-300 cursor-pointer shrink-0 transition-colors"
            >
              <Undo2 size={10} />
              <span>Flow</span>
            </button>
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#13171B] border border-cyan-500/30 text-[11px] text-cyan-200 max-w-[220px]">
              <FolderGit2 size={11.5} className="text-cyan-400 shrink-0" />
              <span className="truncate">{currentProject?.name || '选择或绑定项目'}</span>
            </div>
            <label className="hidden md:inline-flex items-center gap-1 text-[10.5px] text-zinc-400">
              <span>水位</span>
              <select
                aria-label="Studio 权限水位"
                data-studio-permission-select="true"
                value={effectivePermission}
                disabled={savingPerm}
                onChange={e => { void handlePermissionChange(e.target.value as StudioPermissionLevel) }}
                className="h-6 px-2 rounded-md bg-[#141418] border border-[#262626] text-[10.5px] text-zinc-200 outline-none focus:border-cyan-500/60 cursor-pointer"
              >
                {PERMISSION_OPTIONS.map(opt => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label} — {opt.hint}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </div>

      {/* 右侧：灵动岛背景主题插槽（与 Flow/Studio 模式正交解耦） */}
      <div
        data-island-theme-switcher="true"
        role="group"
        aria-label="灵动岛氛围主题"
        className="hidden sm:inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#111114] border border-[#262626] shrink-0"
      >
        {THEME_OPTIONS.map(opt => {
          const active = islandTheme === opt.id
          return (
            <button
              key={opt.id}
              type="button"
              data-island-theme-btn={opt.id}
              onClick={() => setIslandTheme(opt.id)}
              title={`切换灵动岛主题：${opt.label}`}
              className={`px-2 py-0.5 rounded-md text-[10.5px] inline-flex items-center gap-1 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#22222A] text-zinc-100 border border-[#34343F]'
                  : 'text-zinc-500 hover:text-zinc-300 border border-transparent'
              }`}
            >
              {opt.icon}
              <span>{opt.label}</span>
            </button>
          )
        })}
      </div>
    </header>
  )
}
