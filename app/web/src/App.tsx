import { useEffect, useRef, useState } from 'react'
import { type ActiveView, useStore } from './store'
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

const SIDEBAR_MIN = 220
const SIDEBAR_MAX = 420
const SIDEBAR_DEFAULT = 248

export function App() {
  const activeView = useStore(s => s.activeView)

  // ── SecondarySidebar 可拖拽调宽（200~360px，存 localStorage）────────────
  const [sidebarW, setSidebarW] = useState(() => {
    try {
      const v = localStorage.getItem('secondarySidebarWidth')
      return v ? Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, parseInt(v, 10))) : SIDEBAR_DEFAULT
    } catch { return SIDEBAR_DEFAULT }
  })
  const [handleHover, setHandleHover] = useState(false)
  const [isDragging, setIsDragging]   = useState(false)
  const sidebarWRef = useRef(sidebarW)
  useEffect(() => { sidebarWRef.current = sidebarW }, [sidebarW])

  function onHandleDragStart(e: React.MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startW = sidebarW
    setIsDragging(true)
    function onMove(ev: MouseEvent) {
      setSidebarW(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, startW + ev.clientX - startX)))
    }
    function onUp() {
      setIsDragging(false)
      try { localStorage.setItem('secondarySidebarWidth', String(sidebarWRef.current)) } catch {}
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  function handleOpenRightDrawer(tab: 'bot' | 'files', botId?: string) {
    console.log('[onOpenRightDrawer]', tab, botId)
  }

  return (
    <div className="flex h-full overflow-hidden bg-[#0e0e11] text-[#e8e8f0]">
      <PlacesRail />

      {/* ── 可拖拽 SecondarySidebar 容器 ─────────────────────────────── */}
      <div
        style={{ width: sidebarW, flexShrink: 0 }}
        className={`relative overflow-hidden ${isDragging ? 'select-none' : ''}`}
      >
        <SecondarySidebar />
        {/* 1px #262626 分割线 */}
        <div className="absolute top-0 right-0 w-px h-full bg-[#262626] z-10 pointer-events-none" />
        {/* 4px 隐形拖拽热区 */}
        <div
          className="absolute top-0 right-[-1.5px] w-[4px] h-full z-20 cursor-col-resize"
          onMouseDown={onHandleDragStart}
          onMouseEnter={() => setHandleHover(true)}
          onMouseLeave={() => setHandleHover(false)}
        />
        {/* hover/dragging 时翡翠绿引导线 */}
        {(handleHover || isDragging) && (
          <div className="absolute top-0 right-0 w-px h-full bg-[#10B981] z-10 pointer-events-none" />
        )}
      </div>

      {/* ── 中栏 flex-1 min-w-[420px] relative + 预留右侧抽屉容器位 ───── */}
      <div className="flex flex-1 overflow-hidden min-w-[420px] relative">
        <div className="flex flex-1 flex-col overflow-hidden">
          {activeView === 'chat'    && <ChatWorkspace onOpenRightDrawer={handleOpenRightDrawer} />}
          {activeView === 'map'     && <TeamMapPage />}
          {activeView === 'setting' && <SettingsPage />}
          {activeView === 'files'   && <FilesPage />}
          {activeView === 'idea'    && <SkillsPage />}
          {activeView === 'note'    && <AutomationsPage />}
          {activeView === 'search'  && <InboxPage />}
          {activeView !== 'chat' && activeView !== 'map' && activeView !== 'setting'
            && activeView !== 'files' && activeView !== 'idea' && activeView !== 'note'
            && activeView !== 'search' && <WipPage view={activeView} />}
        </div>
        {/* 右侧抽屉预留容器位 */}
      </div>

      <CommandPalette />
    </div>
  )
}
