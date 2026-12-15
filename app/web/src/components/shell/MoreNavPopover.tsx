import { useEffect, useRef, useState } from 'react'
import {
  Archive,
  Bell,
  Blocks,
  BookMarked,
  CheckSquare,
  GripVertical,
  MessageSquare,
  Pin,
  PinOff,
  RotateCcw,
  Search,
  Users,
  Workflow,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import {
  NAV_ITEM_REGISTRY,
  type NavItemId,
  useShellStore,
} from '../../stores/shellStore'

const POPOVER_ROW_SPRING = {
  type: 'spring' as const,
  stiffness: 500,
  damping: 34,
  mass: 0.65,
}

const POPOVER_OPEN_SPRING = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 32,
  mass: 0.72,
}

export function NavItemGlyph({ id, size = 17 }: { id: NavItemId; size?: number }) {
  switch (id) {
    case 'search':
      return <Search size={size} strokeWidth={1.75} />
    case 'chat':
      return <MessageSquare size={size} strokeWidth={1.75} />
    case 'tasks':
      return <CheckSquare size={size} strokeWidth={1.75} />
    case 'library':
      return <BookMarked size={size} strokeWidth={1.75} />
    case 'directory':
      return <Users size={size} strokeWidth={1.75} />
    case 'skills':
      return <Blocks size={size} strokeWidth={1.75} />
    case 'automations':
      return <Workflow size={size} strokeWidth={1.75} />
    case 'archive':
      return <Archive size={size} strokeWidth={1.75} />
  }
}

interface MoreNavPopoverProps {
  open: boolean
  anchorTop: number
  onClose: () => void
  onSelectNavItem: (id: NavItemId) => void
}

/**
 * 「更多」三段式可钉选浮层（复刻 Mira 交互）
 * - 宽 230px，圆角 12px，背景 #222630，1px solid rgba(255,255,255,0.09)
 * - 顶部「已钉住区」 / 中部「未固定区」 / 底部「控制区」（显示提醒开关 + 恢复默认）
 * - 悬停图钉显隐 + 迷你气泡（钉到左栏 / 取消钉住）
 * - 点击图钉实时双向联动 + 拖拽排序实时同步主栏
 */
export function MoreNavPopover({
  open,
  anchorTop,
  onClose,
  onSelectNavItem,
}: MoreNavPopoverProps) {
  const pinnedNavIds = useShellStore(s => s.pinnedNavIds)
  const unpinnedNavIds = useShellStore(s => s.unpinnedNavIds)
  const showNotifications = useShellStore(s => s.showNotifications)
  const pinNavItem = useShellStore(s => s.pinNavItem)
  const unpinNavItem = useShellStore(s => s.unpinNavItem)
  const reorderNavItems = useShellStore(s => s.reorderNavItems)
  const setShowNotifications = useShellStore(s => s.setShowNotifications)
  const resetNavDefaults = useShellStore(s => s.resetNavDefaults)

  const panelRef = useRef<HTMLDivElement>(null)
  const [hoveredRowId, setHoveredRowId] = useState<NavItemId | null>(null)
  const [hoveredPinId, setHoveredPinId] = useState<NavItemId | null>(null)
  const [resetSpinCount, setResetSpinCount] = useState(0)
  const [dragState, setDragState] = useState<{
    section: 'pinned' | 'unpinned'
    fromIndex: number
    overIndex: number
  } | null>(null)
  const dragSessionRef = useRef<{
    section: 'pinned' | 'unpinned'
    fromIndex: number
    overIndex: number
    pointerId: number
    startY: number
    active: boolean
  } | null>(null)
  const suppressClickRef = useRef(false)

  useEffect(() => {
    function handlePointerMove(e: PointerEvent) {
      const session = dragSessionRef.current
      if (!session || e.pointerId !== session.pointerId) return
      if (!session.active) {
        if (Math.abs(e.clientY - session.startY) < 4) return
        session.active = true
        setDragState({
          section: session.section,
          fromIndex: session.fromIndex,
          overIndex: session.overIndex,
        })
      }
      const panel = panelRef.current
      if (!panel) return
      const rows = panel.querySelectorAll<HTMLElement>(`[data-nav-row-section="${session.section}"]`)
      let nextOver = session.overIndex
      rows.forEach((el, idx) => {
        const rect = el.getBoundingClientRect()
        if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
          nextOver = idx
        }
      })
      if (rows.length > 0) {
        const firstRect = rows[0].getBoundingClientRect()
        const lastRect = rows[rows.length - 1].getBoundingClientRect()
        if (e.clientY < firstRect.top) nextOver = 0
        else if (e.clientY > lastRect.bottom) nextOver = rows.length - 1
      }
      if (nextOver !== session.overIndex) {
        session.overIndex = nextOver
        setDragState({
          section: session.section,
          fromIndex: session.fromIndex,
          overIndex: nextOver,
        })
      }
    }

    function finishPointerDrag(e: PointerEvent) {
      const session = dragSessionRef.current
      if (!session || e.pointerId !== session.pointerId) return
      dragSessionRef.current = null
      if (session.active) {
        suppressClickRef.current = true
        window.setTimeout(() => { suppressClickRef.current = false }, 0)
        if (session.fromIndex !== session.overIndex) {
          reorderNavItems(session.section, session.fromIndex, session.overIndex)
        }
      }
      setDragState(null)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', finishPointerDrag)
    window.addEventListener('pointercancel', finishPointerDrag)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', finishPointerDrag)
      window.removeEventListener('pointercancel', finishPointerDrag)
    }
  }, [reorderNavItems])

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      const target = e.target as HTMLElement | null
      if (target?.closest('[data-more-nav-trigger="true"]')) return
      if (panelRef.current && !panelRef.current.contains(target as Node)) {
        onClose()
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  // Clamp top so popover stays completely inside viewport (including 1280x800)
  const clampedTop = typeof window !== 'undefined'
    ? Math.max(16, Math.min(anchorTop - 110, window.innerHeight - 484))
    : 120
  const originY = Math.max(24, Math.min(420, anchorTop - clampedTop + 18))

  function renderRow(id: NavItemId, section: 'pinned' | 'unpinned', index: number) {
    const meta = NAV_ITEM_REGISTRY[id]
    const isPinned = section === 'pinned'
    const isHovered = hoveredRowId === id && !dragState
    const isDragTarget = dragState?.section === section && dragState.overIndex === index && dragState.fromIndex !== index
    const isDraggingSelf = dragState?.section === section && dragState.fromIndex === index

    return (
      <motion.div
        key={id}
        layout="position"
        initial={{ opacity: 0, x: -6 }}
        animate={{
          opacity: isDraggingSelf ? 0.52 : 1,
          x: 0,
          scale: isDraggingSelf ? 0.985 : 1,
          y: isDragTarget ? 2 : 0,
        }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{
          layout: POPOVER_ROW_SPRING,
          opacity: { duration: 0.14 },
          x: { type: 'spring', stiffness: 480, damping: 32, delay: Math.min(index * 0.018, 0.1) },
          scale: POPOVER_ROW_SPRING,
          y: POPOVER_ROW_SPRING,
        }}
        data-nav-row-section={section}
        data-nav-row-index={index}
        onMouseEnter={() => setHoveredRowId(id)}
        onMouseLeave={() => setHoveredRowId(prev => (prev === id ? null : prev))}
        onPointerDown={e => {
          if (e.button !== 0) return
          const target = e.target as HTMLElement | null
          if (target?.closest('[data-pin-toggle="true"]')) return
          dragSessionRef.current = {
            section,
            fromIndex: index,
            overIndex: index,
            pointerId: e.pointerId,
            startY: e.clientY,
            active: false,
          }
        }}
        className={`group relative flex items-center gap-2 px-2 py-1.5 rounded-[8px] select-none touch-none ${
          isDraggingSelf ? 'bg-white/[0.05] shadow-md' : ''
        } ${
          isDragTarget ? 'ring-1 ring-[#DCE4F2]/40 bg-[#DCE4F2]/[0.08]' : ''
        }`}
      >
        {/* 流体悬停行背板 */}
        {isHovered && (
          <motion.span
            layoutId="more-popover-hover-row"
            transition={POPOVER_ROW_SPRING}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[8px] bg-white/[0.065] border border-white/[0.05]"
          />
        )}

        <span
          className="relative z-10 text-zinc-500 group-hover:text-zinc-200 transition-colors cursor-grab active:cursor-grabbing shrink-0 -ml-0.5"
          title="按住拖拽排序"
        >
          <GripVertical size={12} />
        </span>

        <motion.button
          whileTap={{ scale: 0.97 }}
          transition={POPOVER_ROW_SPRING}
          type="button"
          onClick={() => {
            if (suppressClickRef.current) return
            onSelectNavItem(id)
            onClose()
          }}
          className="relative z-10 flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
        >
          <span
            className={`transition-transform duration-150 group-hover:scale-105 shrink-0 ${
              isPinned ? 'text-[#DCE4F2]' : 'text-zinc-400 group-hover:text-zinc-200'
            }`}
          >
            <NavItemGlyph id={id} size={15} />
          </span>
          <span className="text-[12.5px] text-zinc-200 group-hover:text-white transition-colors truncate">
            {meta.label}
          </span>
        </motion.button>

        {/* 图钉按钮 + 正下方迷你气泡 */}
        <div className="relative z-10 shrink-0">
          <motion.button
            whileHover={{ scale: 1.1 }}
            whileTap={{ scale: 0.85, rotate: isPinned ? -15 : 15 }}
            transition={POPOVER_ROW_SPRING}
            type="button"
            data-pin-toggle="true"
            aria-label={isPinned ? `取消钉住${meta.label}` : `钉到左栏：${meta.label}`}
            onMouseEnter={() => setHoveredPinId(id)}
            onMouseLeave={() => setHoveredPinId(prev => (prev === id ? null : prev))}
            onClick={e => {
              e.stopPropagation()
              setHoveredPinId(null)
              if (isPinned) unpinNavItem(id)
              else pinNavItem(id)
            }}
            className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
              isPinned
                ? 'text-[#DCE4F2] hover:bg-white/[0.1] opacity-100'
                : 'text-zinc-400 hover:text-[#DCE4F2] hover:bg-white/[0.08] opacity-0 group-hover:opacity-100 focus:opacity-100'
            }`}
          >
            {isPinned ? (
              <Pin size={12.5} fill="currentColor" strokeWidth={1.75} />
            ) : (
              <PinOff size={12.5} strokeWidth={1.75} className="rotate-45" />
            )}
          </motion.button>

          <AnimatePresence>
            {hoveredPinId === id && (
              <motion.div
                initial={{ opacity: 0, y: -3, scale: 0.92 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -2, scale: 0.94 }}
                transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
                className="absolute right-0 top-full mt-1 z-50 pointer-events-none"
              >
                <span className="block px-2 py-0.5 rounded-md bg-[#121418] border border-white/[0.12] text-[10.5px] text-[#DCE4F2] whitespace-nowrap shadow-xl">
                  {isPinned ? '取消钉住' : '钉到左栏'}
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    )
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={panelRef}
          key="more-nav-popover"
          data-more-nav-popover="true"
          initial={{ opacity: 0, scale: 0.91, x: -10 }}
          animate={{ opacity: 1, scale: 1, x: 0 }}
          exit={{
            opacity: 0,
            scale: 0.92,
            x: -8,
            transition: { duration: 0.14, ease: [0.4, 0, 1, 1] },
          }}
          transition={POPOVER_OPEN_SPRING}
          onMouseLeave={() => setHoveredRowId(null)}
          style={{
            left: 64,
            top: clampedTop,
            width: 230,
            maxHeight: 'calc(100vh - 32px)',
            transformOrigin: `left ${originY}px`,
            boxShadow: '0 20px 48px rgba(0,0,0,0.72), inset 0 1px 0 rgba(255,255,255,0.08)',
          }}
          className="fixed z-[90] rounded-[12px] bg-[#222630]/95 backdrop-blur-xl border border-white/[0.1] py-2 px-2 text-zinc-100 overflow-y-auto skybot-thin-scroll"
        >
          {/* 1. 顶部「已钉住区」 */}
          <div className="px-2 pb-1 text-[10.5px] font-medium text-zinc-400 flex items-center justify-between">
            <span>已钉住</span>
            <span className="tabular-nums text-[10px] text-zinc-400">拖拽排序</span>
          </div>
          <div className="flex flex-col gap-0.5">
            <AnimatePresence initial={false}>
              {pinnedNavIds.map((id, idx) => renderRow(id, 'pinned', idx))}
            </AnimatePresence>
          </div>

          {/* 水平细分割线 */}
          <div className="my-2 border-t border-white/[0.08]" />

          {/* 2. 中部「未固定区」 */}
          <div className="px-2 pb-1 text-[10.5px] font-medium text-zinc-400">
            更多功能
          </div>
          <div className="flex flex-col gap-0.5">
            <AnimatePresence initial={false}>
              {unpinnedNavIds.length === 0 ? (
                <motion.div
                  key="all-pinned-empty"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="px-2 py-2 text-[11px] text-zinc-400 text-center"
                >
                  全部功能已钉到左栏
                </motion.div>
              ) : (
                unpinnedNavIds.map((id, idx) => renderRow(id, 'unpinned', idx))
              )}
            </AnimatePresence>
          </div>

          {/* 水平细分割线 */}
          <div className="my-2 border-t border-white/[0.08]" />

          {/* 3. 底部「控制区」 */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-2 py-1.5 rounded-[8px] hover:bg-white/[0.05] transition-colors">
              <span className="inline-flex items-center gap-2 text-[12px] text-zinc-300">
                <Bell size={13.5} className="text-zinc-400" />
                <span>显示提醒</span>
              </span>
              <motion.button
                whileTap={{ scale: 0.94 }}
                type="button"
                role="switch"
                aria-checked={showNotifications}
                aria-label="显示提醒"
                onClick={() => setShowNotifications(!showNotifications)}
                className={`relative w-8 h-[18px] rounded-full transition-colors duration-200 cursor-pointer ${
                  showNotifications ? 'bg-[#DCE4F2]/85' : 'bg-white/[0.14]'
                }`}
              >
                <motion.span
                  layout
                  transition={{ type: 'spring', stiffness: 560, damping: 32 }}
                  className={`absolute top-[2px] w-[14px] h-[14px] rounded-full shadow-sm ${
                    showNotifications
                      ? 'left-[16px] bg-[#121418]'
                      : 'left-[2px] bg-zinc-300'
                  }`}
                />
              </motion.button>
            </div>

            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              onClick={() => {
                setResetSpinCount(c => c + 1)
                resetNavDefaults()
              }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-[8px] text-[12px] text-zinc-400 hover:text-[#DCE4F2] hover:bg-white/[0.06] transition-colors cursor-pointer text-left"
            >
              <motion.span
                className="inline-flex items-center justify-center"
                animate={{ rotate: -resetSpinCount * 360 }}
                transition={{ type: 'spring', stiffness: 320, damping: 24 }}
              >
                <RotateCcw size={13} />
              </motion.span>
              <span>恢复默认</span>
            </motion.button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
