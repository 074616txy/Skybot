import { useEffect, useRef, useState } from 'react'
import { Settings } from 'lucide-react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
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

type TooltipState = { id: string; label: string; shortcut?: string; y: number } | null

const RAIL_SPRING = {
  type: 'spring' as const,
  stiffness: 480,
  damping: 33,
  mass: 0.72,
}

const HOVER_PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 36,
  mass: 0.6,
}

const GLYPH_SPRING = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 22,
  mass: 0.65,
}

function getGlyphMotion(id: NavItemId, hovered: boolean, active: boolean) {
  if (!hovered && !active) {
    return { scale: 1, rotate: 0, y: 0 }
  }
  switch (id) {
    case 'search':
      return hovered
        ? { scale: 1.09, rotate: -10, y: -0.5 }
        : { scale: 1.05, rotate: -6, y: 0 }
    case 'chat':
      return hovered
        ? { scale: 1.08, rotate: 0, y: -1 }
        : { scale: 1.04, rotate: 0, y: -0.5 }
    case 'tasks':
      return hovered
        ? { scale: 1.08, rotate: -4, y: -0.5 }
        : { scale: 1.04, rotate: 0, y: 0 }
    case 'library':
      return hovered
        ? { scale: 1.08, rotate: -5, y: -0.5 }
        : { scale: 1.04, rotate: -2, y: 0 }
    case 'directory':
      return hovered
        ? { scale: 1.08, rotate: 0, y: -1 }
        : { scale: 1.04, rotate: 0, y: 0 }
    case 'skills':
      return hovered
        ? { scale: 1.09, rotate: 8, y: -0.5 }
        : { scale: 1.04, rotate: 0, y: 0 }
    case 'automations':
      return hovered
        ? { scale: 1.08, rotate: 6, y: -0.5 }
        : { scale: 1.04, rotate: 0, y: 0 }
    case 'archive':
      return hovered
        ? { scale: 1.07, rotate: 0, y: -1 }
        : { scale: 1.03, rotate: 0, y: 0 }
  }
}

const RAIL_BTN_COMMON =
  'relative w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-[#DCE4F2]/50 transition-colors duration-150'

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
    workspaceMode,
    commandPaletteOpen,
    setCommandPaletteOpen,
    settingsModalOpen,
    openSettings,
  } = useStore(useShallow(s => ({
    activeView: s.activeView,
    setActiveView: s.setActiveView,
    workspaceMode: s.workspaceMode,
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
  const [hoveredRailKey, setHoveredRailKey] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [moreAnchorTop, setMoreAnchorTop] = useState(260)

  // Skybot 3D IP emblem interactive parallax tilt
  const [ipTilt, setIpTilt] = useState({ rx: 0, ry: 0, gx: 32, gy: 24, hovered: false })
  const ipAccent = workspaceMode === 'studio' ? '140, 200, 255' : '140, 224, 195'
  const ipSrc = `${import.meta.env.BASE_URL}skybot-ip.png`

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

  function showTooltip(e: React.MouseEvent, id: string, label: string, shortcut?: string) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setTooltip({ id, label, shortcut, y: rect.top + rect.height / 2 })
  }

  function hideTooltip() {
    setTooltip(null)
  }

  function handleNavAction(id: NavItemId) {
    setMoreOpen(false)
    hideTooltip()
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
    if (commandPaletteOpen) return id === 'search'
    if (moreOpen || settingsModalOpen) return false
    if (id === 'search') return false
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

  const moreActive = moreOpen && !commandPaletteOpen && !settingsModalOpen
  const settingsActive = settingsModalOpen && !commandPaletteOpen

  return (
    <MotionConfig reducedMotion="user">
      <aside
        data-nav-rail="true"
        className="w-[56px] h-full bg-[#121418] border-r border-white/[0.08] flex flex-col items-center py-3 select-none shrink-0 overflow-x-hidden z-40"
        aria-label="全局导航轨"
        onMouseLeave={() => {
          setHoveredRailKey(null)
          hideTooltip()
        }}
      >
        {/* 1. 顶部：Skybot IP 3D 品牌锚点 + 双空间竖向流体拉伸开关 */}
        <div className="flex flex-col items-center shrink-0">
          <button
            type="button"
            data-skybot-ip-brand="true"
            aria-label="Skybot 首页"
            onClick={() => setActiveView('chat')}
            onMouseEnter={e => {
              setHoveredRailKey(null)
              showTooltip(e, 'brand', 'Skybot')
              setIpTilt(prev => ({ ...prev, hovered: true }))
            }}
            onMouseMove={e => {
              const rect = e.currentTarget.getBoundingClientRect()
              const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1
              const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1
              setIpTilt({
                rx: Number((-ny * 15).toFixed(2)),
                ry: Number((nx * 17).toFixed(2)),
                gx: Math.round(((nx + 1) / 2) * 100),
                gy: Math.round(((ny + 1) / 2) * 100),
                hovered: true,
              })
            }}
            onMouseLeave={() => {
              hideTooltip()
              setIpTilt({ rx: 0, ry: 0, gx: 32, gy: 24, hovered: false })
            }}
            style={{ perspective: '240px' }}
            className="group relative w-[42px] h-[42px] flex items-center justify-center bg-transparent border-0 p-0 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#DCE4F2]/50 rounded-[14px]"
          >
            {/* 3D 悬浮微雕底座与视差容器 */}
            <span
              style={{
                transform: `rotateX(${ipTilt.rx}deg) rotateY(${ipTilt.ry}deg) scale(${ipTilt.hovered ? 1.07 : 1})`,
                transformStyle: 'preserve-3d',
                transition: ipTilt.hovered
                  ? 'transform 110ms ease-out, box-shadow 220ms ease'
                  : 'transform 420ms cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 260ms ease',
                background:
                  'radial-gradient(125% 115% at 28% 16%, rgba(255,255,255,0.14) 0%, #232836 42%, #13161E 100%)',
                boxShadow: ipTilt.hovered
                  ? `0 8px 18px rgba(0,0,0,0.68), 0 0 16px rgba(${ipAccent},0.28), inset 0 1px 0.5px rgba(255,255,255,0.34), inset 0 -3px 6px rgba(0,0,0,0.72)`
                  : `0 5px 12px rgba(0,0,0,0.58), 0 0 10px rgba(${ipAccent},0.14), inset 0 1px 0.5px rgba(255,255,255,0.22), inset 0 -2px 5px rgba(0,0,0,0.66)`,
                borderColor: ipTilt.hovered
                  ? `rgba(${ipAccent}, 0.45)`
                  : 'rgba(220, 228, 242, 0.16)',
              }}
              className="relative w-[40px] h-[40px] rounded-[13px] border flex items-center justify-center group-active:scale-[0.94]"
            >
              {/* 空间环境底部柔光反射 */}
              <span
                aria-hidden="true"
                style={{
                  background: `radial-gradient(75% 65% at 50% 95%, rgba(${ipAccent}, ${ipTilt.hovered ? 0.34 : 0.18}) 0%, transparent 72%)`,
                }}
                className="pointer-events-none absolute inset-0 rounded-[12px] transition-opacity duration-200"
              />

              {/* 跟随光标的立体玻璃高光扫射 */}
              <span
                aria-hidden="true"
                style={{
                  background: `radial-gradient(circle at ${ipTilt.gx}% ${ipTilt.gy}%, rgba(255,255,255,${ipTilt.hovered ? 0.32 : 0.14}) 0%, transparent 58%)`,
                }}
                className="pointer-events-none absolute inset-0 rounded-[12px] mix-blend-screen"
              />

              {/* 底座内投影：锚定 IP 悬浮高度感 */}
              <span
                aria-hidden="true"
                style={{
                  background: 'radial-gradient(ellipse at center, rgba(0,0,0,0.82) 0%, transparent 72%)',
                }}
                className="skybot-ip-3d-shadow pointer-events-none absolute bottom-[3px] left-1/2 w-[22px] h-[5px] rounded-full blur-[1.5px]"
              />

              {/* 立体浮出层：Skybot IP 主体（Z 轴前推 + 多重立体阴影 + 轻微呼吸悬浮） */}
              <img
                src={ipSrc}
                alt="Skybot"
                draggable={false}
                style={{
                  filter: ipTilt.hovered
                    ? `contrast(1.06) saturate(1.08) drop-shadow(0 6px 6px rgba(0,0,0,0.75)) drop-shadow(0 0 6px rgba(${ipAccent},0.32))`
                    : 'contrast(1.04) saturate(1.05) drop-shadow(0 4px 5px rgba(0,0,0,0.72)) drop-shadow(0 1px 1.5px rgba(0,0,0,0.55))',
                }}
                className="skybot-ip-3d-char relative w-[34px] h-[34px] -mt-[1px] object-contain select-none pointer-events-none transition-[filter] duration-200"
              />
            </span>
          </button>

          {/* 品牌与双空间开关之间的呼吸留白与极细分割线 */}
          <div className="w-5 h-[1px] bg-white/[0.08] mt-4 mb-4 rounded-full" aria-hidden="true" />

          <VerticalMorphingToggle />
        </div>

        {/* 顶部与中部之间的自适应弹性留白（补偿顶部双空间开关高度，使中部图标视觉居中） */}
        <div className="flex-[0.6] min-h-4 shrink" aria-hidden="true" />

        {/* 2. 中部核心功能区：已钉住项 + 折角「更多」按钮 */}
        <nav className="flex flex-col items-center gap-1.5 shrink-0" aria-label="核心功能">
          <AnimatePresence initial={false} mode="popLayout">
            {pinnedNavIds.map(id => {
              const def = NAV_ITEM_REGISTRY[id]
              const active = isNavItemActive(id)
              const hovered = hoveredRailKey === id
              const showTasksCount = showNotifications && id === 'tasks' && inboxCounts.needs_you > 0
              const showTasksDot = showNotifications && id === 'tasks' && inboxCounts.needs_you === 0 && inboxCounts.in_progress > 0

              return (
                <motion.button
                  key={id}
                  layout="position"
                  initial={{ opacity: 0, scale: 0.72 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.72 }}
                  transition={RAIL_SPRING}
                  whileTap={{ scale: 0.88 }}
                  type="button"
                  data-rail-item={id}
                  aria-label={def.label}
                  onClick={() => handleNavAction(id)}
                  onMouseEnter={e => {
                    setHoveredRailKey(id)
                    showTooltip(e, id, def.label, def.shortcut)
                  }}
                  onMouseLeave={() => {
                    setHoveredRailKey(prev => (prev === id ? null : prev))
                    hideTooltip()
                  }}
                  className={`${RAIL_BTN_COMMON} ${
                    active
                      ? 'text-[#DCE4F2]'
                      : hovered
                        ? 'text-[#E8ECF4]'
                        : 'text-[#8B93A7]'
                  }`}
                >
                  {/* 流体悬停玻璃背板 */}
                  {hovered && !active && (
                    <motion.span
                      layoutId="nav-rail-hover-pill"
                      transition={HOVER_PILL_SPRING}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 rounded-[10px] bg-white/[0.065] border border-white/[0.06]"
                    />
                  )}

                  {/* 选中态弹性毛玻璃背板 + 柔光内高光 */}
                  {active && (
                    <motion.span
                      layoutId="nav-rail-active-pill"
                      transition={RAIL_SPRING}
                      aria-hidden="true"
                      style={{
                        boxShadow: `0 0 14px rgba(220,228,242,0.12), 0 0 10px rgba(${ipAccent},0.08), inset 0 1px 0 rgba(255,255,255,0.16)`,
                      }}
                      className="pointer-events-none absolute inset-0 rounded-[10px] bg-[#DCE4F2]/[0.12] border border-[#DCE4F2]/25 overflow-hidden"
                    >
                      <span className="skybot-nav-sheen pointer-events-none absolute inset-0" />
                    </motion.span>
                  )}

                  {/* 左侧弹簧滑行指示条 */}
                  {active && (
                    <motion.span
                      layoutId="nav-rail-active-bar"
                      transition={RAIL_SPRING}
                      aria-hidden="true"
                      style={{
                        boxShadow: `0 0 8px rgba(220,228,242,0.55), 0 0 12px rgba(${ipAccent},0.28)`,
                      }}
                      className="pointer-events-none absolute -left-[9px] top-1/2 -translate-y-1/2 w-[2.5px] h-4 rounded-r-full bg-[#DCE4F2]"
                    />
                  )}

                  {/* 图标专属微表情弹簧容器 */}
                  <motion.span
                    className="relative z-10 flex items-center justify-center"
                    animate={getGlyphMotion(id, hovered, active)}
                    transition={GLYPH_SPRING}
                  >
                    <NavItemGlyph id={id} size={17} />
                  </motion.span>

                  <AnimatePresence>
                    {showTasksCount && (
                      <motion.span
                        key="tasks-count"
                        initial={{ scale: 0.5, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0.5, opacity: 0 }}
                        transition={GLYPH_SPRING}
                        data-rail-inbox-badge="needs_you"
                        className="absolute -top-1 -right-1 z-20 min-w-[16px] h-[16px] px-1 rounded-full bg-[#F4A261] text-[#121418] text-[9.5px] font-bold leading-none flex items-center justify-center ring-2 ring-[#121418]"
                      >
                        {inboxCounts.needs_you > 99 ? '99+' : inboxCounts.needs_you}
                      </motion.span>
                    )}
                    {showTasksDot && (
                      <motion.span
                        key="tasks-dot"
                        initial={{ scale: 0.5, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0.5, opacity: 0 }}
                        transition={GLYPH_SPRING}
                        data-rail-inbox-badge="in_progress"
                        className="absolute top-1 right-1 z-20 w-1.5 h-1.5 rounded-full bg-[#8CE0C3] ring-2 ring-[#121418] animate-breath-dot"
                      />
                    )}
                  </AnimatePresence>
                </motion.button>
              )
            })}
          </AnimatePresence>

          {/* 折角「更多」入口 */}
          <motion.button
            layout="position"
            transition={RAIL_SPRING}
            whileTap={{ scale: 0.88 }}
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
            onMouseEnter={e => {
              setHoveredRailKey('more')
              if (!moreOpen) showTooltip(e, 'more', '更多与钉选管理')
            }}
            onMouseLeave={() => {
              setHoveredRailKey(prev => (prev === 'more' ? null : prev))
              hideTooltip()
            }}
            className={`${RAIL_BTN_COMMON} ${
              moreActive
                ? 'text-[#DCE4F2]'
                : hoveredRailKey === 'more'
                  ? 'text-[#E8ECF4]'
                  : 'text-[#8B93A7]'
            }`}
          >
            {hoveredRailKey === 'more' && !moreActive && (
              <motion.span
                layoutId="nav-rail-hover-pill"
                transition={HOVER_PILL_SPRING}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-[10px] bg-white/[0.065] border border-white/[0.06]"
              />
            )}

            {moreActive && (
              <motion.span
                layoutId="nav-rail-active-pill"
                transition={RAIL_SPRING}
                aria-hidden="true"
                style={{
                  boxShadow: `0 0 14px rgba(220,228,242,0.12), 0 0 10px rgba(${ipAccent},0.08), inset 0 1px 0 rgba(255,255,255,0.16)`,
                }}
                className="pointer-events-none absolute inset-0 rounded-[10px] bg-[#DCE4F2]/[0.12] border border-[#DCE4F2]/25 overflow-hidden"
              >
                <span className="skybot-nav-sheen pointer-events-none absolute inset-0" />
              </motion.span>
            )}

            {moreActive && (
              <motion.span
                layoutId="nav-rail-active-bar"
                transition={RAIL_SPRING}
                aria-hidden="true"
                style={{
                  boxShadow: `0 0 8px rgba(220,228,242,0.55), 0 0 12px rgba(${ipAccent},0.28)`,
                }}
                className="pointer-events-none absolute -left-[9px] top-1/2 -translate-y-1/2 w-[2.5px] h-4 rounded-r-full bg-[#DCE4F2]"
              />
            )}

            <motion.span
              className="relative z-10 flex items-center justify-center"
              animate={{
                scale: hoveredRailKey === 'more' || moreActive ? 1.07 : 1,
                x: moreOpen ? 0.5 : 0,
              }}
              transition={GLYPH_SPRING}
            >
              <MoreFoldIcon open={moreOpen} size={18} />
            </motion.span>
          </motion.button>
        </nav>

        {/* 中部与底部之间的自适应弹性留白 */}
        <div className="flex-1 min-h-4 shrink" aria-hidden="true" />

        {/* 3. 底部：设置齿轮 + 个人账号头像 */}
        <div className="flex flex-col items-center gap-2 shrink-0">
          <motion.button
            whileTap={{ scale: 0.88 }}
            type="button"
            aria-label="设置"
            onClick={() => {
              setMoreOpen(false)
              openSettings()
            }}
            onMouseEnter={e => {
              setHoveredRailKey('settings')
              showTooltip(e, 'settings', '设置', 'Ctrl+,')
            }}
            onMouseLeave={() => {
              setHoveredRailKey(prev => (prev === 'settings' ? null : prev))
              hideTooltip()
            }}
            className={`${RAIL_BTN_COMMON} ${
              settingsActive
                ? 'text-[#DCE4F2]'
                : hoveredRailKey === 'settings'
                  ? 'text-[#E8ECF4]'
                  : 'text-[#8B93A7]'
            }`}
          >
            {hoveredRailKey === 'settings' && !settingsActive && (
              <motion.span
                layoutId="nav-rail-hover-pill"
                transition={HOVER_PILL_SPRING}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-[10px] bg-white/[0.065] border border-white/[0.06]"
              />
            )}

            {settingsActive && (
              <motion.span
                layoutId="nav-rail-active-pill"
                transition={RAIL_SPRING}
                aria-hidden="true"
                style={{
                  boxShadow: `0 0 14px rgba(220,228,242,0.12), 0 0 10px rgba(${ipAccent},0.08), inset 0 1px 0 rgba(255,255,255,0.16)`,
                }}
                className="pointer-events-none absolute inset-0 rounded-[10px] bg-[#DCE4F2]/[0.12] border border-[#DCE4F2]/25 overflow-hidden"
              >
                <span className="skybot-nav-sheen pointer-events-none absolute inset-0" />
              </motion.span>
            )}

            {settingsActive && (
              <motion.span
                layoutId="nav-rail-active-bar"
                transition={RAIL_SPRING}
                aria-hidden="true"
                style={{
                  boxShadow: `0 0 8px rgba(220,228,242,0.55), 0 0 12px rgba(${ipAccent},0.28)`,
                }}
                className="pointer-events-none absolute -left-[9px] top-1/2 -translate-y-1/2 w-[2.5px] h-4 rounded-r-full bg-[#DCE4F2]"
              />
            )}

            <motion.span
              className="relative z-10 flex items-center justify-center"
              animate={{
                rotate: settingsActive ? 90 : hoveredRailKey === 'settings' ? 45 : 0,
                scale: hoveredRailKey === 'settings' || settingsActive ? 1.07 : 1,
              }}
              transition={GLYPH_SPRING}
            >
              <Settings size={17} strokeWidth={1.75} />
            </motion.span>
          </motion.button>

          <motion.button
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.92 }}
            transition={GLYPH_SPRING}
            type="button"
            data-account-avatar-trigger="true"
            aria-label="个人状态与算力速览"
            aria-expanded={accountOpen}
            onClick={handleAccountClick}
            onMouseEnter={() => {
              setHoveredRailKey(null)
              hideTooltip()
              handleAccountMouseEnter()
            }}
            onMouseLeave={handleAccountMouseLeave}
            className={`w-8 h-8 rounded-full bg-[#1A1D24] bg-cover bg-center border-2 cursor-pointer transition-colors duration-150 shrink-0 ${
              accountOpen
                ? 'border-[#DCE4F2] shadow-[0_0_12px_rgba(220,228,242,0.3)]'
                : 'border-white/[0.15] hover:border-[#DCE4F2]/70'
            }`}
            style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }}
          />
        </div>
      </aside>

      {/* 流体胶囊提示气泡：在导航项间弹簧平滑追踪 Y 轴位置与尺寸 */}
      <AnimatePresence>
        {tooltip && !moreOpen && (
          <motion.div
            key="rail-fluid-tooltip"
            initial={{ opacity: 0, x: -6, scale: 0.94, top: tooltip.y }}
            animate={{ opacity: 1, x: 0, scale: 1, top: tooltip.y }}
            exit={{ opacity: 0, x: -4, scale: 0.95 }}
            transition={{
              top: { type: 'spring', stiffness: 520, damping: 36, mass: 0.65 },
              opacity: { duration: 0.14, ease: 'easeOut' },
              x: { type: 'spring', stiffness: 520, damping: 34 },
              scale: { type: 'spring', stiffness: 520, damping: 34 },
            }}
            className="fixed left-[64px] -translate-y-1/2 z-[9999] pointer-events-none"
          >
            <div className="relative flex items-center gap-2 bg-[#20242E]/95 backdrop-blur-md border border-white/[0.11] text-[#E8ECF4] text-[11.5px] font-medium px-2.5 py-1.5 rounded-[8px] shadow-[0_10px_28px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.08)] whitespace-nowrap">
              {/* 左侧精致小指示三角 */}
              <span
                aria-hidden="true"
                className="absolute -left-[4px] top-1/2 -translate-y-1/2 w-[7px] h-[7px] rotate-45 bg-[#20242E] border-l border-b border-white/[0.11]"
              />
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={tooltip.id}
                  initial={{ opacity: 0, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -3 }}
                  transition={{ duration: 0.12, ease: [0.22, 1, 0.36, 1] }}
                  className="inline-flex items-center gap-1.5"
                >
                  <span>{tooltip.label}</span>
                  {tooltip.shortcut && (
                    <kbd className="px-1.5 py-[1px] rounded-[4px] bg-white/[0.07] border border-white/[0.1] text-[10px] font-mono text-[#B8C0D0] leading-tight">
                      {tooltip.shortcut}
                    </kbd>
                  )}
                </motion.span>
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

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
    </MotionConfig>
  )
}
