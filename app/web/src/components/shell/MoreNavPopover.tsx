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
import {
  NAV_ITEM_REGISTRY,
  type NavItemId,
  useShellStore,
} from '../../stores/shellStore'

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
  const [hoveredPinId, setHoveredPinId] = useState<NavItemId | null>(null)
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

  if (!open) return null

  // Clamp top so popover stays inside viewport
  const clampedTop = typeof window !== 'undefined'
    ? Math.max(16, Math.min(anchorTop - 110, window.innerHeight - 430))
    : 120

  function renderRow(id: NavItemId, section: 'pinned' | 'unpinned', index: number) {
    const meta = NAV_ITEM_REGISTRY[id]
    const isPinned = section === 'pinned'
    const isDragTarget = dragState?.section === section && dragState.overIndex === index && dragState.fromIndex !== index
    const isDraggingSelf = dragState?.section === section && dragState.fromIndex === index

    return (
      <div
        key={id}
        data-nav-row-section={section}
        data-nav-row-index={index}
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
        className={`group relative flex items-center gap-2 px-2 py-1.5 rounded-[8px] transition-all select-none touch-none ${
          isDraggingSelf
            ? 'opacity-45 scale-[0.98] bg-white/[0.04]'
            : 'hover:bg-white/[0.06]'
        } ${
          isDragTarget
            ? 'ring-1 ring-[#DCE4F2]/40 bg-[#DCE4F2]/[0.07] translate-y-0.5'
            : ''
        }`}
      >
        <span
          className="text-zinc-400 group-hover:text-zinc-200 cursor-grab active:cursor-grabbing shrink-0 -ml-0.5"
          title="按住拖拽排序"
        >
          <GripVertical size={12} />
        </span>

        <button
          type="button"
          onClick={() => {
            if (suppressClickRef.current) return
            onSelectNavItem(id)
            onClose()
          }}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
        >
          <span className={isPinned ? 'text-[#DCE4F2] shrink-0' : 'text-zinc-400 group-hover:text-zinc-200 shrink-0'}>
            <NavItemGlyph id={id} size={15} />
          </span>
          <span className="text-[12.5px] text-zinc-200 truncate">{meta.label}</span>
        </button>

        {/* 图钉按钮 + 正下方迷你气泡 */}
        <div className="relative shrink-0">
          <button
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
            className={`w-6 h-6 rounded-md flex items-center justify-center transition-all cursor-pointer ${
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
          </button>

          {hoveredPinId === id && (
            <div className="absolute right-0 top-full mt-1 z-50 pointer-events-none">
              <span className="block px-2 py-0.5 rounded-md bg-[#121418] border border-white/[0.12] text-[10.5px] text-[#DCE4F2] whitespace-nowrap shadow-xl">
                {isPinned ? '取消钉住' : '钉到左栏'}
              </span>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div
      ref={panelRef}
      data-more-nav-popover="true"
      style={{ left: 64, top: clampedTop, width: 230 }}
      className="fixed z-[90] rounded-[12px] bg-[#222630] border border-white/[0.09] shadow-[0_18px_44px_rgba(0,0,0,0.68)] py-2 px-2 text-zinc-100 animate-more-unfold"
    >
      {/* 1. 顶部「已钉住区」 */}
      <div className="px-2 pb-1 text-[10.5px] font-medium text-zinc-400 flex items-center justify-between">
        <span>已钉住</span>
        <span className="tabular-nums text-[10px] text-zinc-400">拖拽排序</span>
      </div>
      <div className="flex flex-col gap-0.5">
        {pinnedNavIds.map((id, idx) => renderRow(id, 'pinned', idx))}
      </div>

      {/* 水平细分割线 */}
      <div className="my-2 border-t border-white/[0.08]" />

      {/* 2. 中部「未固定区」 */}
      <div className="px-2 pb-1 text-[10.5px] font-medium text-zinc-400">
        更多功能
      </div>
      <div className="flex flex-col gap-0.5">
        {unpinnedNavIds.length === 0 ? (
          <div className="px-2 py-2 text-[11px] text-zinc-400 text-center">
            全部功能已钉到左栏
          </div>
        ) : (
          unpinnedNavIds.map((id, idx) => renderRow(id, 'unpinned', idx))
        )}
      </div>

      {/* 水平细分割线 */}
      <div className="my-2 border-t border-white/[0.08]" />

      {/* 3. 底部「控制区」 */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between px-2 py-1.5 rounded-[8px] hover:bg-white/[0.05]">
          <span className="inline-flex items-center gap-2 text-[12px] text-zinc-300">
            <Bell size={13.5} className="text-zinc-400" />
            <span>显示提醒</span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={showNotifications}
            aria-label="显示提醒"
            onClick={() => setShowNotifications(!showNotifications)}
            className={`relative w-8 h-[18px] rounded-full transition-colors cursor-pointer ${
              showNotifications ? 'bg-[#DCE4F2]/80' : 'bg-white/[0.14]'
            }`}
          >
            <span
              className={`absolute left-0 top-[2px] w-[14px] h-[14px] rounded-full transition-transform ${
                showNotifications
                  ? 'translate-x-[16px] bg-[#121418]'
                  : 'translate-x-[2px] bg-zinc-300'
              }`}
            />
          </button>
        </div>

        <button
          type="button"
          onClick={() => resetNavDefaults()}
          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-[8px] text-[12px] text-zinc-400 hover:text-[#DCE4F2] hover:bg-white/[0.06] transition-colors cursor-pointer text-left"
        >
          <RotateCcw size={13} />
          <span>恢复默认</span>
        </button>
      </div>
    </div>
  )
}
