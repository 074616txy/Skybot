import { useEffect, useRef, useState } from 'react'
import { PanelLeftOpen } from 'lucide-react'
import { useStore } from './store'
import { useChatStreamStore } from './stores/chatStreamStore'
import { useInboxStore } from './stores/inboxStore'
import type { InboxItemRecord } from './types/api'
import { PlacesRail } from './components/NavRail'
import { SecondarySidebar } from './components/SecondarySidebar'
import { ChatWorkspace } from './components/chat/ChatWorkspace'
import { TeamMapPage } from './components/TeamMapPage'
import { WipPage } from './components/WipPage'
import { SettingsPage } from './components/SettingsPage'
import { FilesPage } from './components/FilesPage'
import { SkillsPage } from './components/SkillsPage'
import { AutomationsPage } from './components/AutomationsPage'
import { InboxPage } from './components/InboxPage'
import { CommandPalette } from './components/CommandPalette'
import { RightDrawer } from './components/RightDrawer'
import { WorkspaceModeBar } from './components/WorkspaceModeBar'
import { StudioEntryView } from './components/StudioEntryView'
import { StudioMonitorPanel } from './components/StudioMonitorPanel'
import { P1DualWorkspaceShell } from './components/p1/P1DualWorkspaceShell'
import { SettingsModal } from './components/settings/SettingsModal'

const SIDEBAR_MIN = 220
const SIDEBAR_MAX = 420
const SIDEBAR_DEFAULT = 248

const DRAWER_MIN = 280
const DRAWER_MAX = 520
const DRAWER_DEFAULT = 320
const MONITOR_DEFAULT = 340

function loadDrawerWidth(): number {
  try {
    const v = localStorage.getItem('skybot_right_drawer_width')
    return v ? Math.min(DRAWER_MAX, Math.max(DRAWER_MIN, parseInt(v, 10))) : DRAWER_DEFAULT
  } catch { return DRAWER_DEFAULT }
}

function loadMonitorWidth(): number {
  try {
    const v = localStorage.getItem('skybot_studio_monitor_width')
    return v ? Math.min(DRAWER_MAX, Math.max(DRAWER_MIN, parseInt(v, 10))) : MONITOR_DEFAULT
  } catch { return MONITOR_DEFAULT }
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
  const activeSessionId = useChatStreamStore(s => s.activeSessionId)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const projects = useChatStreamStore(s => s.projects)
  const sessions = useChatStreamStore(s => s.sessions)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const openGroupChat = useChatStreamStore(s => s.openGroupChat)
  const loadInbox = useInboxStore(s => s.loadInbox)

  const activeStudioProject = workspaceMode === 'studio'
    ? (projects.find(p => p.id === (studioProjectId ?? '')) ?? null)
    : null
  const activeSessionMeta = sessions.find(s => s.session_id === activeSessionId)
  const activeWorktreePath = activeProjectId === activeStudioProject?.id ? (activeSessionMeta?.worktree_path ?? null) : null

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

  // ── SecondarySidebar 可拖拽调宽 ──────────────────────────────────────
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

  // ── RightDrawer 状态 ──────────────────────────────────────────────────
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<'home' | 'connectors' | 'files'>('home')
  const [drawerBotId, setDrawerBotId] = useState<string>()
  const [drawerWidth, setDrawerWidth] = useState(loadDrawerWidth)
  const [drawerResizing, setDrawerResizing] = useState(false)
  const drawerWidthRef = useRef(drawerWidth)
  useEffect(() => { drawerWidthRef.current = drawerWidth }, [drawerWidth])

  const [monitorWidth, setMonitorWidth] = useState(loadMonitorWidth)
  const [monitorResizing, setMonitorResizing] = useState(false)
  const monitorWidthRef = useRef(monitorWidth)
  useEffect(() => { monitorWidthRef.current = monitorWidth }, [monitorWidth])

  function onMonitorResizeStart(e: React.MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startW = monitorWidth
    setMonitorResizing(true)
    function onMove(ev: MouseEvent) {
      setMonitorWidth(Math.min(DRAWER_MAX, Math.max(DRAWER_MIN, startW - (ev.clientX - startX))))
    }
    function onUp() {
      setMonitorResizing(false)
      try { localStorage.setItem('skybot_studio_monitor_width', String(monitorWidthRef.current)) } catch {}
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  function onDrawerResizeStart(e: React.MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startW = drawerWidth
    setDrawerResizing(true)
    function onMove(ev: MouseEvent) {
      // 拖拽热区在左侧，向左拖动变宽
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

  return (
    <div className={`flex h-full overflow-hidden bg-[#0e0e11] text-[#e8e8f0] ${sidebarDragging || drawerResizing || monitorResizing ? 'select-none' : ''}`}>
      <PlacesRail
        sidebarCollapsed={sidebarCollapsed}
        onExpandSidebar={() => setSidebarCollapsed(false)}
      />

      <div className="flex flex-1 flex-col min-w-0 h-full overflow-hidden">
        <WorkspaceModeBar />

        <div className="flex flex-1 min-h-0 overflow-hidden">
          {activeView === 'chat' && p1WorkspaceEnabled ? (
            <P1DualWorkspaceShell />
          ) : (
          <>
          {/* ── 可拖拽 SecondarySidebar 容器 ─────────────────────────────── */}
          {!sidebarCollapsed && (
            <div style={{ width: sidebarW, flexShrink: 0 }} className="relative h-full overflow-hidden">
              <SecondarySidebar onCollapse={() => setSidebarCollapsed(true)} />
              <div className="absolute top-0 right-0 w-px h-full bg-[#262626] z-10 pointer-events-none" />
              <div
                className="absolute top-0 right-[-1.5px] w-[4px] h-full z-20 cursor-col-resize"
                onMouseDown={onSidebarDragStart}
                onMouseEnter={() => setSidebarHandleHover(true)}
                onMouseLeave={() => setSidebarHandleHover(false)}
              />
              {(sidebarHandleHover || sidebarDragging) && (
                <div className="absolute top-0 right-0 w-px h-full bg-[#10B981] z-10 pointer-events-none" />
              )}
            </div>
          )}

          {/* ── 中栏 flex-1 min-w-[420px] ────────────────────────────────── */}
          <div className="relative flex flex-1 flex-col overflow-hidden min-w-[420px]">
            {sidebarCollapsed && (
              <button
                type="button"
                title="展开消息栏"
                aria-label="展开消息栏"
                onClick={() => setSidebarCollapsed(false)}
                className="absolute top-3 left-3 z-30 w-8 h-8 rounded-lg bg-[#161616]/90 border border-[#262626] text-zinc-400 hover:text-zinc-100 hover:border-zinc-500 flex items-center justify-center backdrop-blur-sm shadow-lg transition-colors cursor-pointer"
              >
                <PanelLeftOpen size={15} />
              </button>
            )}
            {activeView === 'chat' && (
              workspaceMode === 'studio' && !activeStudioProject
                ? <StudioEntryView />
                : <ChatWorkspace onOpenRightDrawer={handleOpenRightDrawer} />
            )}
            {activeView === 'inbox'   && <InboxPage onNavigateToSource={handleNavigateFromInbox} />}
            {activeView === 'map'     && <TeamMapPage />}
            {activeView === 'setting' && <SettingsPage />}
            {activeView === 'files'   && <FilesPage />}
            {activeView === 'idea'    && <SkillsPage />}
            {activeView === 'note'    && <AutomationsPage />}
            {activeView !== 'chat' && activeView !== 'inbox' && activeView !== 'map' && activeView !== 'setting'
              && activeView !== 'files' && activeView !== 'idea' && activeView !== 'note' && <WipPage view={activeView} />}
          </div>

          {workspaceMode === 'studio' && activeStudioProject && studioMonitorOpen && !drawerOpen && (
            <StudioMonitorPanel
              project={activeStudioProject}
              worktreePath={activeWorktreePath}
              width={monitorWidth}
              resizing={monitorResizing}
              onResizeStart={onMonitorResizeStart}
              onClose={() => setStudioMonitorOpen(false)}
            />
          )}

          {/* ── 嵌入式可拖拽右抽屉 ──────────────────────────────────────── */}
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
          )}
        </div>
      </div>

      <CommandPalette />
      <SettingsModal />
    </div>
  )
}
