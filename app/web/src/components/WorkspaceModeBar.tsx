import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  Check,
  ChevronDown,
  CloudRain,
  FolderGit2,
  FolderOpen,
  GitBranch,
  LayoutGrid,
  Shield,
  Sparkles,
  Sun,
  Undo2,
} from 'lucide-react'
import { createProjectApi, pickLocalFolderApi, updateProjectApi } from '../api/skybotApi'
import { useStore } from '../store'
import { useBotStore } from '../stores/botStore'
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
  const p1WorkspaceEnabled = useStore(s => s.p1WorkspaceEnabled)
  const setP1WorkspaceEnabled = useStore(s => s.setP1WorkspaceEnabled)
  const islandTheme = useStore(s => s.islandTheme)
  const setIslandTheme = useStore(s => s.setIslandTheme)
  const studioPermissionLevel = useStore(s => s.studioPermissionLevel)
  const setStudioPermissionLevel = useStore(s => s.setStudioPermissionLevel)
  const studioProjectId = useStore(s => s.studioProjectId)
  const setStudioProjectId = useStore(s => s.setStudioProjectId)
  const enterStudioForProject = useStore(s => s.enterStudioForProject)
  const studioMonitorOpen = useStore(s => s.studioMonitorOpen)
  const toggleStudioMonitor = useStore(s => s.toggleStudioMonitor)
  const setActiveView = useStore(s => s.setActiveView)

  const projects = useChatStreamStore(s => s.projects)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const worktreesByProject = useChatStreamStore(s => s.worktreesByProject)
  const loadProjectWorktrees = useChatStreamStore(s => s.loadProjectWorktrees)
  const openGroupChat = useChatStreamStore(s => s.openGroupChat)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const loadProjects = useChatStreamStore(s => s.loadProjects)
  const createProject = useChatStreamStore(s => s.createProject)
  const loadProjectBots = useBotStore(s => s.loadProjectBots)
  const inboxItems = useInboxStore(s => s.items)

  const [savingPerm, setSavingPerm] = useState(false)
  const [projPickerOpen, setProjPickerOpen] = useState(false)
  const pickerRef = useRef<HTMLDivElement>(null)

  const currentProjectId = studioProjectId ?? activeProjectId ?? null
  const currentProject = useMemo(
    () => (currentProjectId ? projects.find(p => p.id === currentProjectId) : undefined),
    [projects, currentProjectId],
  )
  const currentBranch = currentProject ? worktreesByProject[currentProject.id]?.current_branch : null
  const effectivePermission: StudioPermissionLevel =
    currentProject?.permission_level ?? studioPermissionLevel

  useEffect(() => {
    if (workspaceMode === 'studio' && currentProject && !worktreesByProject[currentProject.id]) {
      void loadProjectWorktrees(currentProject.id)
    }
  }, [currentProject, loadProjectWorktrees, workspaceMode, worktreesByProject])

  useEffect(() => {
    if (!projPickerOpen) return
    function onDown(e: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setProjPickerOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [projPickerOpen])

  const studioAlerts = useMemo(
    () => inboxItems.filter(it => it.status === 'needs_you' && !!it.project_id),
    [inboxItems],
  )
  const topStudioAlert: InboxItemRecord | undefined = studioAlerts[0]

  function handleJumpToStudioAlert(item: InboxItemRecord) {
    if (item.project_id) {
      enterStudioForProject(item.project_id)
      void loadProjectBots(item.project_id)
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

  function handleSwitchProject(projectId: string) {
    setProjPickerOpen(false)
    enterStudioForProject(projectId)
    void loadProjectBots(projectId)
    void loadProjectWorktrees(projectId)
    const groups = useChatStreamStore.getState().groups.filter(g => g.project_id === projectId)
    if (groups.length > 0) {
      openGroupChat(groups[0].id)
      return
    }
    const existingSess = useChatStreamStore
      .getState()
      .sessions.find(s => s.project_id === projectId && !s.archived)
    if (existingSess) {
      openSingleChat(existingSess.bot_id ?? 'pm', existingSess.session_id, projectId)
    } else {
      openSingleChat('pm', `p-${projectId.slice(0, 12)}-pm`, projectId)
    }
  }

  async function handlePickFolderAsProject() {
    setProjPickerOpen(false)
    try {
      const picked = await pickLocalFolderApi(undefined, '选择工程项目目录')
      if (!picked.path) return
      const existing = projects.find(
        p => p.workspace_path && p.workspace_path.toLowerCase() === picked.path!.toLowerCase(),
      )
      const target = existing ?? (await createProject({
        name: picked.name || '新工程项目',
        workspace_path: picked.path,
        permission_level: 'accept-edits',
      }))
      handleSwitchProject(target.id)
    } catch {
      // ignore cancelled picker
    }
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

  // silence unused import check if createProjectApi isn't called directly
  void createProjectApi

  return (
    <header
      data-workspace-bar="true"
      aria-label="双工作空间模式栏"
      className="h-10 px-3 bg-[#0A0A0A] border-b border-[#262626]/90 flex items-center justify-between gap-3 shrink-0 select-none relative z-40"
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

        {/* P1 双空间 / P0 经典聊天入口切换（确保 P0 零回归） */}
        <div
          data-p1-engine-switcher="true"
          role="group"
          aria-label="聊天入口切换"
          className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-[#111114] border border-[#262626] shrink-0"
        >
          <button
            type="button"
            data-engine-btn="p1"
            aria-pressed={p1WorkspaceEnabled}
            onClick={() => { setP1WorkspaceEnabled(true); setActiveView('chat') }}
            className={`px-2 py-0.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
              p1WorkspaceEnabled
                ? 'bg-[#22242E] text-zinc-100 border border-[#3A3E4F]'
                : 'text-zinc-500 hover:text-zinc-200 border border-transparent'
            }`}
          >
            P1 双空间
          </button>
          <button
            type="button"
            data-engine-btn="p0"
            aria-pressed={!p1WorkspaceEnabled}
            onClick={() => { setP1WorkspaceEnabled(false); setActiveView('chat') }}
            className={`px-2 py-0.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
              !p1WorkspaceEnabled
                ? 'bg-[#22242E] text-zinc-100 border border-[#3A3E4F]'
                : 'text-zinc-500 hover:text-zinc-200 border border-transparent'
            }`}
          >
            P0 经典
          </button>
        </div>

        {/* 模式专属上下文指示 / 跨空间预警（P0 经典模式下展示完整旧工具栏） */}
        {p1WorkspaceEnabled ? (
          <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-full bg-[#14151A] border border-[#262626] text-[10.5px] text-zinc-400 truncate">
            {workspaceMode === 'flow'
              ? 'P1 Flow · 个人 Bot / 文档 / 独立会话流'
              : 'P1 Studio · 项目 / 专属 Bot / 群组 / 工程会话流'}
          </span>
        ) : workspaceMode === 'flow' ? (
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
              data-studio-back-flow="true"
              onClick={() => setWorkspaceMode('flow')}
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#161616] hover:bg-[#1E1E22] border border-[#262626] text-[10.5px] text-zinc-300 cursor-pointer shrink-0 transition-colors"
            >
              <Undo2 size={10} />
              <span>Flow</span>
            </button>

            <div ref={pickerRef} className="relative">
              <button
                type="button"
                data-studio-project-switcher="true"
                onClick={() => setProjPickerOpen(v => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#13171B] hover:bg-[#192027] border border-cyan-500/35 text-[11px] text-cyan-200 max-w-[270px] cursor-pointer transition-colors"
              >
                <FolderGit2 size={11.5} className="text-cyan-400 shrink-0" />
                <span className="truncate font-medium">
                  {currentProject?.name || '选择或打开项目'}
                </span>
                {currentBranch && (
                  <span className="hidden lg:inline-flex items-center gap-0.5 text-[10px] font-mono text-cyan-300/80 shrink-0">
                    <GitBranch size={9.5} />
                    <span>{currentBranch}</span>
                  </span>
                )}
                <ChevronDown size={11} className="text-cyan-400/70 shrink-0" />
              </button>

              {projPickerOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-72 rounded-xl bg-[#121418] border border-[#262626] shadow-2xl p-1.5 z-50 flex flex-col gap-0.5">
                  <div className="px-2 py-1 text-[10.5px] text-zinc-500 flex items-center justify-between">
                    <span>切换工程项目</span>
                    <span>{projects.length} 个</span>
                  </div>
                  <div className="max-h-56 overflow-y-auto flex flex-col gap-0.5">
                    {projects.map(p => {
                      const active = p.id === currentProject?.id
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSwitchProject(p.id)}
                          className={`w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2 text-left text-[11.5px] cursor-pointer transition-colors ${
                            active
                              ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/35'
                              : 'text-zinc-200 hover:bg-white/[0.05] border border-transparent'
                          }`}
                        >
                          <FolderGit2 size={12} className={active ? 'text-cyan-400 shrink-0' : 'text-zinc-500 shrink-0'} />
                          <div className="flex-1 min-w-0">
                            <div className="truncate font-medium">{p.name}</div>
                            <div className="truncate text-[10px] font-mono text-zinc-500">
                              {p.workspace_path || '未绑定目录'}
                            </div>
                          </div>
                          {active && <Check size={12} className="text-cyan-400 shrink-0" />}
                        </button>
                      )
                    })}
                  </div>
                  <div className="my-1 border-t border-[#262626]" />
                  <button
                    type="button"
                    onClick={() => {
                      setProjPickerOpen(false)
                      setStudioProjectId(null)
                      setActiveView('chat')
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2 text-[11.5px] text-zinc-300 hover:bg-white/[0.05] cursor-pointer text-left"
                  >
                    <LayoutGrid size={12} className="text-zinc-400" />
                    <span>返回 Studio 项目入口</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { void handlePickFolderAsProject() }}
                    className="w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2 text-[11.5px] text-cyan-300 hover:bg-cyan-500/10 cursor-pointer text-left"
                  >
                    <FolderOpen size={12} />
                    <span>打开本地文件夹…</span>
                  </button>
                </div>
              )}
            </div>

            {currentProject && (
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
            )}
          </div>
        )}
      </div>

      {/* 右侧：工程监控开关 + 灵动岛背景主题插槽（与 Flow/Studio 模式正交解耦） */}
      <div className="flex items-center gap-2 shrink-0">
        {!p1WorkspaceEnabled && workspaceMode === 'studio' && currentProject && (
          <button
            type="button"
            data-studio-monitor-toggle="true"
            aria-pressed={studioMonitorOpen}
            onClick={toggleStudioMonitor}
            title={studioMonitorOpen ? '收起右栏工程监控面板' : '展开右栏工程监控面板'}
            className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10.5px] transition-colors cursor-pointer ${
              studioMonitorOpen
                ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                : 'bg-[#111114] border-[#262626] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Activity size={11} />
            <span>监控</span>
          </button>
        )}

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
      </div>
    </header>
  )
}

