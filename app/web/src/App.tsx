import { useEffect, useRef, useState } from 'react'
import { PanelLeftOpen } from 'lucide-react'
import { useStore } from './store'
import { useChatStreamStore } from './stores/chatStreamStore'
import { useInboxStore } from './stores/inboxStore'
import { useShellStore } from './stores/shellStore'
import type { InboxItemRecord } from './types/api'
import { PlacesRail } from './components/NavRail'
import { SecondarySidebar } from './components/SecondarySidebar'
import { ChatWorkspace } from './components/chat/ChatWorkspace'
import { TeamMapPage } from './components/TeamMapPage'
import { WipPage } from './components/WipPage'
import { SettingsPage } from './components/SettingsPage'
import { SkillsPage } from './components/SkillsPage'
import { AutomationsPage } from './components/AutomationsPage'
import { CommandPalette } from './components/CommandPalette'
import { RightDrawer } from './components/RightDrawer'
import { StudioEntryView } from './components/StudioEntryView'
import { StudioMonitorPanel } from './components/StudioMonitorPanel'
import { P1DualWorkspaceShell } from './components/p1/P1DualWorkspaceShell'
import { SettingsModal } from './components/settings/SettingsModal'
import { GlobalDynamicIsland } from './components/shell/GlobalDynamicIsland'
import { RightDock } from './components/shell/RightDock'
import { TasksHubPage } from './components/shell/TasksHubPage'
import { LibraryPage } from './components/shell/LibraryPage'
import { AgentDirectoryPage } from './components/shell/AgentDirectoryPage'
import { ArchiveTrashPage } from './components/shell/ArchiveTrashPage'

const SIDEBAR_MIN = 220
const SIDEBAR_MAX = 420
const SIDEBAR_DEFAULT = 248

const DRAWER_MIN = 280
const DRAWER_MAX = 520
const DRAWER_DEFAULT = 320

function loadDrawerWidth(): number {
  try {
    const v = localStorage.getItem('skybot_right_drawer_width')
    return v ? Math.min(DRAWER_MAX, Math.max(DRAWER_MIN, parseInt(v, 10))) : DRAWER_DEFAULT
  } catch { return DRAWER_DEFAULT }
}

export function App() {
  const activeView = useStore(s => s.activeView)
  const setActiveView = useStore(s => s.setActiveView)
  const enterStudioForProject = useStore(s => s.enterStudioForProject)
  const setWorkspaceMode = useStore(s => s.setWorkspaceMode)
  const workspaceMode = useStore(s => s.workspaceMode)
  const p1WorkspaceEnabled = useStore(s => s.p1WorkspaceEnabled)
  const studioProjectId = useStore(s => s.studioProjectId)
  const studioMonitorOpen = useStore(s => s.studioMonitorOpen)
  const setStudioMonitorOpen = useStore(s => s.setStudioMonitorOpen)

  const selectedBotId = useChatStreamStore(s => s.selectedBotId)
  const projects = useChatStreamStore(s => s.projects)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const openGroupChat = useChatStreamStore(s => s.openGroupChat)

  const loadInbox = useInboxStore(s => s.loadInbox)
  const inboxItems = useInboxStore(s => s.items)
  const setFlowUnreadDot = useShellStore(s => s.setFlowUnreadDot)
  const setStudioUnreadDot = useShellStore(s => s.setStudioUnreadDot)
  const spaceTransitionDir = useShellStore(s => s.spaceTransitionDir)
  const spaceTransitionSeq = useShellStore(s => s.spaceTransitionSeq)

  const activeStudioProject = workspaceMode === 'studio'
    ? (projects.find(p => p.id === (studioProjectId ?? '')) ?? null)
    : null

  // 全局收件箱启动加载 + 4 秒轻量轮询 + 切回前台即时刷新
  useEffect(() => {
    void loadInbox()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadInbox()
      }
    }, 4000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void loadInbox()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [loadInbox])

  // 跨空间呼吸光点同步（不弹窗打断，仅在双空间开关两端点亮 5px 呼吸光点）
  useEffect(() => {
    const hasFlowNeeds = inboxItems.some(it => it.status === 'needs_you' && !it.project_id && !it.group_id)
    const hasStudioNeeds = inboxItems.some(it => it.status === 'needs_you' && (Boolean(it.project_id) || Boolean(it.group_id)))
    if (workspaceMode === 'studio') {
      setFlowUnreadDot(hasFlowNeeds)
    } else {
      setStudioUnreadDot(hasStudioNeeds)
    }
  }, [inboxItems, workspaceMode, setFlowUnreadDot, setStudioUnreadDot])

  // ── P0 经典模式 SecondarySidebar 可拖拽调宽 ─────────────────────────────
  const [sidebarW, setSidebarW] = useState(() => {
    try {
      const v = localStorage.getItem('secondarySidebarWidth')
      return v ? Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, parseInt(v, 10))) : SIDEBAR_DEFAULT
    } catch { return SIDEBAR_DEFAULT }
  })
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('secondarySidebarCollapsed') === 'true'
    } catch { return false }
  })
  useEffect(() => {
    try { localStorage.setItem('secondarySidebarCollapsed', String(sidebarCollapsed)) } catch {}
  }, [sidebarCollapsed])
  const [sidebarHandleHover, setSidebarHandleHover] = useState(false)
  const [sidebarDragging, setSidebarDragging] = useState(false)
  const sidebarWRef = useRef(sidebarW)
  useEffect(() => { sidebarWRef.current = sidebarW }, [sidebarW])

  function onSidebarDragStart(e: React.MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startW = sidebarW
    setSidebarDragging(true)
    function onMove(ev: MouseEvent) {
      setSidebarW(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, startW + ev.clientX - startX)))
    }
    function onUp() {
      setSidebarDragging(false)
      try { localStorage.setItem('secondarySidebarWidth', String(sidebarWRef.current)) } catch {}
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  // ── RightDrawer 状态（P0 兼容） ──────────────────────────────────────────
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<'home' | 'connectors' | 'files'>('home')
  const [drawerBotId, setDrawerBotId] = useState<string>()
  const [drawerWidth, setDrawerWidth] = useState(loadDrawerWidth)
  const [drawerResizing, setDrawerResizing] = useState(false)
  const drawerWidthRef = useRef(drawerWidth)
  useEffect(() => { drawerWidthRef.current = drawerWidth }, [drawerWidth])

  function onDrawerResizeStart(e: React.MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startW = drawerWidth
    setDrawerResizing(true)
    function onMove(ev: MouseEvent) {
      setDrawerWidth(Math.min(DRAWER_MAX, Math.max(DRAWER_MIN, startW - (ev.clientX - startX))))
    }
    function onUp() {
      setDrawerResizing(false)
      try { localStorage.setItem('skybot_right_drawer_width', String(drawerWidthRef.current)) } catch {}
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  useEffect(() => { setDrawerBotId(undefined) }, [selectedBotId, chatMode])

  function handleOpenRightDrawer(tab: 'bot' | 'files', botId?: string) {
    const targetTab = tab === 'bot' ? 'home' : 'files'
    if (drawerOpen && drawerTab === targetTab && (!botId || (drawerBotId ?? selectedBotId) === botId)) {
      setDrawerOpen(false)
    } else {
      setDrawerOpen(true)
      setDrawerTab(targetTab)
      if (botId) setDrawerBotId(botId)
    }
  }

  function handleJumpToBotChat(botId: string) {
    openSingleChat(botId)
    setActiveView('chat')
    setDrawerTab('home')
    setDrawerOpen(true)
  }

  function handleNavigateFromInbox(item: InboxItemRecord) {
    if (item.group_id || item.project_id) {
      enterStudioForProject(item.project_id ?? null)
    } else {
      setWorkspaceMode('flow')
    }
    if (item.group_id) {
      openGroupChat(item.group_id)
    } else {
      openSingleChat(
        item.bot_id ?? undefined,
        item.session_id ?? undefined,
        item.project_id ?? null,
      )
    }
    setActiveView('chat')
  }

  const nonChatTransitionClass = spaceTransitionDir === 'down'
    ? 'animate-space-enter-down'
    : spaceTransitionDir === 'up'
      ? 'animate-space-enter-up'
      : 'animate-nav-view-enter'

  return (
    <div className={`relative flex h-full overflow-hidden bg-[#121418] text-[#E8ECF4] ${sidebarDragging || drawerResizing ? 'select-none' : ''}`}>
      {/* 全站顶部正中央 3D 灵动岛悬浮锚点（双空间切换时 Z 轴完全静止） */}
      <GlobalDynamicIsland />

      {/* 1. 最左侧 56px 全局导航轨（NavRail） */}
      <PlacesRail
        sidebarCollapsed={sidebarCollapsed}
        onExpandSidebar={() => setSidebarCollapsed(false)}
      />

      {/* 2. 主工作区容器（不再有重复的顶部 [Flow | Studio] 切换条） */}
      <div className="flex flex-1 min-w-0 h-full overflow-hidden">
        {activeView === 'chat' && p1WorkspaceEnabled ? (
          <P1DualWorkspaceShell />
        ) : activeView === 'chat' && !p1WorkspaceEnabled ? (
          <>
            {!sidebarCollapsed && (
              <div style={{ width: sidebarW, flexShrink: 0 }} className="relative h-full overflow-hidden">
                <SecondarySidebar onCollapse={() => setSidebarCollapsed(true)} />
                <div className="absolute top-0 right-0 w-px h-full bg-white/[0.08] z-10 pointer-events-none" />
                <div
                  className="absolute top-0 right-[-1.5px] w-[4px] h-full z-20 cursor-col-resize"
                  onMouseDown={onSidebarDragStart}
                  onMouseEnter={() => setSidebarHandleHover(true)}
                  onMouseLeave={() => setSidebarHandleHover(false)}
                />
                {(sidebarHandleHover || sidebarDragging) && (
                  <div className="absolute top-0 right-0 w-px h-full bg-[#DCE4F2]/60 z-10 pointer-events-none" />
                )}
              </div>
            )}

            <div className="relative flex flex-1 flex-col overflow-hidden min-w-[420px]">
              {sidebarCollapsed && (
                <button
                  type="button"
                  title="展开消息栏"
                  aria-label="展开消息栏"
                  onClick={() => setSidebarCollapsed(false)}
                  className="absolute top-3 left-3 z-30 w-8 h-8 rounded-lg bg-[#1A1D24]/90 border border-white/[0.1] text-zinc-400 hover:text-zinc-100 flex items-center justify-center backdrop-blur-sm shadow-lg transition-colors cursor-pointer"
                >
                  <PanelLeftOpen size={15} />
                </button>
              )}
              {workspaceMode === 'studio' && !activeStudioProject
                ? <StudioEntryView />
                : <ChatWorkspace onOpenRightDrawer={handleOpenRightDrawer} />}
            </div>

            {workspaceMode === 'studio' && activeStudioProject && studioMonitorOpen && (
              <StudioMonitorPanel
                project={activeStudioProject}
                width={drawerWidth}
                resizing={drawerResizing}
                onResizeStart={onDrawerResizeStart}
                onClose={() => setStudioMonitorOpen(false)}
              />
            )}

            <RightDrawer
              open={drawerOpen}
              initialTab={drawerTab}
              initialBotId={drawerBotId ?? selectedBotId}
              chatMode={chatMode}
              width={drawerWidth}
              onClose={() => setDrawerOpen(false)}
              onResizeStart={onDrawerResizeStart}
              resizing={drawerResizing}
              onJumpToBotChat={handleJumpToBotChat}
            />
          </>
        ) : (
          <div
            key={`${activeView}-${workspaceMode}-${spaceTransitionSeq}`}
            className={`flex flex-1 min-w-0 min-h-0 overflow-hidden ${nonChatTransitionClass}`}
          >
            {(activeView === 'tasks' || activeView === 'inbox') && (
              <TasksHubPage onNavigateToSource={handleNavigateFromInbox} />
            )}
            {(activeView === 'library' || activeView === 'book' || activeView === 'files') && (
              <LibraryPage />
            )}
            {activeView === 'directory' && <AgentDirectoryPage />}
            {activeView === 'archive' && <ArchiveTrashPage />}
            {activeView === 'map' && <TeamMapPage />}
            {activeView === 'setting' && <SettingsPage />}
            {activeView === 'idea' && <SkillsPage />}
            {activeView === 'note' && <AutomationsPage />}
            {activeView !== 'tasks'
              && activeView !== 'inbox'
              && activeView !== 'library'
              && activeView !== 'book'
              && activeView !== 'files'
              && activeView !== 'directory'
              && activeView !== 'archive'
              && activeView !== 'map'
              && activeView !== 'setting'
              && activeView !== 'idea'
              && activeView !== 'note' && <WipPage view={activeView} />}
          </div>
        )}
      </div>

      {/* 3. 右侧 40px 极窄折叠图标停靠栏（Dock）与平滑滑出抽屉 */}
      <RightDock />

      <CommandPalette />
      <SettingsModal />
    </div>
  )
}
