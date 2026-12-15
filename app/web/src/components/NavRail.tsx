import { useEffect, useRef, useState } from 'react'
import { Settings } from 'lucide-react'
import { useStore, useShallow } from '../store'
import { useInboxStore } from '../stores/inboxStore'
import {
  NAV_ITEM_REGISTRY,
  type NavItemId,
  useShellStore,
} from '../stores/shellStore'
import { MoreFoldIcon } from './shell/SkybotIcons'
import { VerticalMorphingToggle } from './shell/VerticalMorphingToggle'
import { MoreNavPopover, NavItemGlyph } from './shell/MoreNavPopover'
import { AccountStatusPopover, ShortcutsQuickModal } from './shell/AccountStatusPopover'

type TooltipState = { label: string; y: number } | null

const RAIL_BTN_BASE =
  'relative w-9 h-9 rounded-[10px] flex items-center justify-center text-[#8B93A7] hover:text-[#E8ECF4] hover:bg-white/[0.06] transition-all duration-150 shrink-0 cursor-pointer'
const RAIL_BTN_ACTIVE =
  'relative w-9 h-9 rounded-[10px] flex items-center justify-center bg-[#DCE4F2]/[0.12] text-[#DCE4F2] border border-[#DCE4F2]/25 shadow-[0_0_12px_rgba(220,228,242,0.12)] shrink-0 cursor-pointer'

export function PlacesRail({
  sidebarCollapsed = false,
  onExpandSidebar,
}: {
  sidebarCollapsed?: boolean
  onExpandSidebar?: () => void
}) {
  const {
    activeView,
    setActiveView,
    commandPaletteOpen,
    setCommandPaletteOpen,
    settingsModalOpen,
    openSettings,
  } = useStore(useShallow(s => ({
    activeView: s.activeView,
    setActiveView: s.setActiveView,
    commandPaletteOpen: s.commandPaletteOpen,
    setCommandPaletteOpen: s.setCommandPaletteOpen,
    settingsModalOpen: s.settingsModalOpen,
    openSettings: s.openSettings,
  })))

  const pinnedNavIds = useShellStore(s => s.pinnedNavIds)
  const showNotifications = useShellStore(s => s.showNotifications)
  const hydrateShellState = useShellStore(s => s.hydrateShellState)
  const inboxCounts = useInboxStore(s => s.counts)

  const [tooltip, setTooltip] = useState<TooltipState>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [moreAnchorTop, setMoreAnchorTop] = useState(260)

  // Account card hover (150ms delay) & click pin
  const [accountOpen, setAccountOpen] = useState(false)
  const [accountPinned, setAccountPinned] = useState(false)
  const hoverOpenTimerRef = useRef<number | null>(null)
  const hoverCloseTimerRef = useRef<number | null>(null)

  useEffect(() => {
    void hydrateShellState()
    return () => {
      if (hoverOpenTimerRef.current) window.clearTimeout(hoverOpenTimerRef.current)
      if (hoverCloseTimerRef.current) window.clearTimeout(hoverCloseTimerRef.current)
    }
  }, [hydrateShellState])

  function showTooltip(e: React.MouseEvent, label: string) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setTooltip({ label, y: rect.top + rect.height / 2 })
  }

  function hideTooltip() {
    setTooltip(null)
  }

  function handleNavAction(id: NavItemId) {
    if (id === 'search') {
      setCommandPaletteOpen(true)
      return
    }
    const def = NAV_ITEM_REGISTRY[id]
    if (!def?.view) return
    if (def.view === 'chat' && activeView === 'chat' && sidebarCollapsed) {
      onExpandSidebar?.()
      return
    }
    setActiveView(def.view)
  }

  function isNavItemActive(id: NavItemId): boolean {
    if (id === 'search') return commandPaletteOpen
    if (id === 'tasks') return activeView === 'tasks' || activeView === 'inbox'
    if (id === 'library') return activeView === 'library' || activeView === 'book' || activeView === 'files'
    const def = NAV_ITEM_REGISTRY[id]
    return Boolean(def?.view && activeView === def.view)
  }

  function handleAccountMouseEnter() {
    if (hoverCloseTimerRef.current) {
      window.clearTimeout(hoverCloseTimerRef.current)
      hoverCloseTimerRef.current = null
    }
    if (accountOpen) return
    hoverOpenTimerRef.current = window.setTimeout(() => {
      setAccountOpen(true)
    }, 150)
  }

  function handleAccountMouseLeave() {
    if (hoverOpenTimerRef.current) {
      window.clearTimeout(hoverOpenTimerRef.current)
      hoverOpenTimerRef.current = null
    }
    if (accountPinned) return
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setAccountOpen(false)
    }, 180)
  }

  function handleAccountClick() {
    if (hoverOpenTimerRef.current) window.clearTimeout(hoverOpenTimerRef.current)
    if (hoverCloseTimerRef.current) window.clearTimeout(hoverCloseTimerRef.current)
    if (accountOpen && accountPinned) {
      setAccountPinned(false)
      setAccountOpen(false)
    } else {
      setAccountOpen(true)
      setAccountPinned(true)
    }
  }

  return (
    <>
      <aside
        data-nav-rail="true"
        className="w-[56px] h-full bg-[#121418] border-r border-white/[0.08] flex flex-col items-center justify-between py-3 select-none shrink-0 overflow-x-hidden z-40"
        aria-label="全局导航轨"
      >
        {/* 1. 顶部：Skybot IP 品牌锚点 + 双空间竖向流体拉伸开关 */}
        <div className="flex flex-col items-center gap-3 shrink-0">
          <button
            type="button"
            data-skybot-ip-brand="true"
            aria-label="Skybot 首页"
            onClick={() => setActiveView('chat')}
            onMouseEnter={e => showTooltip(e, 'Skybot')}
            onMouseLeave={hideTooltip}
            className="w-[42px] h-[42px] flex items-center justify-center bg-transparent border-0 p-0 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#DCE4F2]/50 rounded-xl"
          >
            <img
              src="/skybot-ip.png"
              alt="Skybot"
              draggable={false}
              className="w-[42px] h-[42px] object-contain drop-shadow-[0_2px_6px_rgba(0,0,0,0.45)] hover:scale-105 transition-transform duration-200 select-none"
            />
          </button>

          <VerticalMorphingToggle />
        </div>

        {/* 2. 中部核心功能区：已钉住项 + 折角「更多」按钮 */}
        <nav className="flex flex-col items-center gap-1.5 my-auto" aria-label="核心功能">
          {pinnedNavIds.map(id => {
            const def = NAV_ITEM_REGISTRY[id]
            const active = isNavItemActive(id)
            const showTasksCount = showNotifications && id === 'tasks' && inboxCounts.needs_you > 0
            const showTasksDot = showNotifications && id === 'tasks' && inboxCounts.needs_you === 0 && inboxCounts.in_progress > 0

            return (
              <button
                key={id}
                type="button"
                data-rail-item={id}
                aria-label={def.label}
                onClick={() => handleNavAction(id)}
                onMouseEnter={e => showTooltip(e, def.shortcut ? `${def.label} (${def.shortcut})` : def.label)}
                onMouseLeave={hideTooltip}
                className={active ? RAIL_BTN_ACTIVE : RAIL_BTN_BASE}
              >
                {active && (
                  <span className="absolute -left-[9px] top-1/2 -translate-y-1/2 w-[2.5px] h-4 rounded-r bg-[#DCE4F2]" />
                )}
                <NavItemGlyph id={id} size={17} />

                {showTasksCount && (
                  <span
                    data-rail-inbox-badge="needs_you"
                    className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-[#F4A261] text-[#121418] text-[9.5px] font-bold leading-none flex items-center justify-center ring-2 ring-[#121418]"
                  >
                    {inboxCounts.needs_you > 99 ? '99+' : inboxCounts.needs_you}
                  </span>
                )}
                {showTasksDot && (
                  <span
                    data-rail-inbox-badge="in_progress"
                    className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#8CE0C3] ring-2 ring-[#121418]"
                  />
                )}
              </button>
            )
          })}

          {/* 折角「更多」入口 */}
          <button
            type="button"
            data-more-nav-trigger="true"
            aria-label="更多功能"
            aria-expanded={moreOpen}
            onClick={e => {
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
              setMoreAnchorTop(rect.top)
              setMoreOpen(v => !v)
              hideTooltip()
            }}
            onMouseEnter={e => { if (!moreOpen) showTooltip(e, '更多与钉选管理') }}
            onMouseLeave={hideTooltip}
            className={moreOpen ? RAIL_BTN_ACTIVE : RAIL_BTN_BASE}
          >
            <MoreFoldIcon open={moreOpen} size={18} />
          </button>
        </nav>

        {/* 3. 底部：设置齿轮 + 个人账号头像 */}
        <div className="flex flex-col items-center gap-2 shrink-0">
          <button
            type="button"
            aria-label="设置"
            onClick={() => openSettings()}
            onMouseEnter={e => showTooltip(e, '设置 (Ctrl+,)')}
            onMouseLeave={hideTooltip}
            className={settingsModalOpen ? RAIL_BTN_ACTIVE : RAIL_BTN_BASE}
          >
            <Settings size={17} strokeWidth={1.75} />
          </button>

          <button
            type="button"
            data-account-avatar-trigger="true"
            aria-label="个人状态与算力速览"
            aria-expanded={accountOpen}
            onClick={handleAccountClick}
            onMouseEnter={handleAccountMouseEnter}
            onMouseLeave={handleAccountMouseLeave}
            className={`w-8 h-8 rounded-full bg-[#1A1D24] bg-cover bg-center border-2 cursor-pointer transition-all duration-150 shrink-0 ${
              accountOpen
                ? 'border-[#DCE4F2] shadow-[0_0_12px_rgba(220,228,242,0.3)]'
                : 'border-white/[0.15] hover:border-[#DCE4F2]/70'
            }`}
            style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }}
          />
        </div>
      </aside>

      {/* Fixed tooltip */}
      {tooltip && !moreOpen && (
        <div
          className="fixed z-[9999] pointer-events-none"
          style={{ left: 64, top: tooltip.y, transform: 'translateY(-50%)' }}
        >
          <span className="bg-[#222630] border border-white/[0.1] text-[#E8ECF4] text-[11.5px] px-2.5 py-1 rounded-md shadow-xl whitespace-nowrap block">
            {tooltip.label}
          </span>
        </div>
      )}

      {/* 「更多」三段式浮层 */}
      <MoreNavPopover
        open={moreOpen}
        anchorTop={moreAnchorTop}
        onClose={() => setMoreOpen(false)}
        onSelectNavItem={handleNavAction}
      />

      {/* 账号「状态与算力速览卡」 */}
      <AccountStatusPopover
        open={accountOpen}
        pinned={accountPinned}
        onMouseEnter={handleAccountMouseEnter}
        onMouseLeave={handleAccountMouseLeave}
        onClose={() => {
          setAccountPinned(false)
          setAccountOpen(false)
        }}
      />

      {/* 快捷键速查弹窗 */}
      <ShortcutsQuickModal />
    </>
  )
}
