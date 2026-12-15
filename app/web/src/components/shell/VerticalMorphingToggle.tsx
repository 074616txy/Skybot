import { useEffect, useRef, useState } from 'react'
import { useStore } from '../../store'
import { useShellStore } from '../../stores/shellStore'
import { FlowTwinSparkIcon, StudioPrecisionCubeIcon } from './SkybotIcons'

const TRACK_H = 80
const PAD = 4
const THUMB_BASE_H = 34
const MAX_OFFSET = TRACK_H - PAD * 2 - THUMB_BASE_H // 38px

/**
 * 双空间竖向流体拉伸开关（Vertical Morphing Toggle）
 * - 尺寸：38px × 80px，圆角 19px，内阴影 inset 0 2px 5px rgba(0,0,0,0.45)
 * - 三模操作：单击切换 / 悬停滚轮切换（220ms 节流锁）/ 按住上下拖拽（过 40% 吸附切换）
 * - 蠕虫拉伸物理感（改造自 DawnUI Stretch Toggle 竖向版）
 * - 色彩连续插值（#8CE0C3 ⇄ #8CC8FF）+ 居中图标旋转形变接力
 * - 跨空间 5px 呼吸光点提醒
 */
export function VerticalMorphingToggle() {
  const workspaceMode = useStore(s => s.workspaceMode)
  const setWorkspaceMode = useStore(s => s.setWorkspaceMode)
  const setSpaceTransition = useShellStore(s => s.setSpaceTransition)
  const flowUnreadDot = useShellStore(s => s.flowUnreadDot)
  const studioUnreadDot = useShellStore(s => s.studioUnreadDot)
  const showNotifications = useShellStore(s => s.showNotifications)
  const setFlowUnreadDot = useShellStore(s => s.setFlowUnreadDot)
  const setStudioUnreadDot = useShellStore(s => s.setStudioUnreadDot)

  const isStudio = workspaceMode === 'studio'

  // Dragging state
  const [dragProgress, setDragProgress] = useState<number | null>(null) // 0 = flow, 1 = studio
  const dragRef = useRef<{
    pointerId: number
    startY: number
    startProgress: number
    moved: boolean
  } | null>(null)

  // Track ref for non-passive wheel listener & wheel throttle lock (220ms)
  const trackRef = useRef<HTMLDivElement>(null)
  const lastWheelRef = useRef<number>(0)

  // Icon morphing phase (smooth mid-line handoff)
  const [renderedMode, setRenderedMode] = useState<'flow' | 'studio'>(workspaceMode)
  const [iconPhase, setIconPhase] = useState<'idle' | 'leaving' | 'entering'>('idle')
  const morphTimersRef = useRef<number[]>([])

  useEffect(() => {
    if (workspaceMode === renderedMode) return
    morphTimersRef.current.forEach(t => window.clearTimeout(t))
    morphTimersRef.current = []

    setIconPhase('leaving')
    const t1 = window.setTimeout(() => {
      setRenderedMode(workspaceMode)
      setIconPhase('entering')
      const t2 = window.setTimeout(() => {
        setIconPhase('idle')
      }, 220)
      morphTimersRef.current.push(t2)
    }, 110)
    morphTimersRef.current.push(t1)

    return () => {
      morphTimersRef.current.forEach(t => window.clearTimeout(t))
      morphTimersRef.current = []
    }
  }, [workspaceMode, renderedMode])

  function switchSpace(next: 'flow' | 'studio') {
    if (next === workspaceMode) return
    setSpaceTransition(next === 'studio' ? 'down' : 'up')
    setWorkspaceMode(next)
    if (next === 'flow') setFlowUnreadDot(false)
    if (next === 'studio') setStudioUnreadDot(false)
  }

  useEffect(() => {
    const el = trackRef.current
    if (!el) return
    function onWheel(e: WheelEvent) {
      e.preventDefault()
      const now = Date.now()
      if (now - lastWheelRef.current < 220) return
      if (Math.abs(e.deltaY) < 4) return
      lastWheelRef.current = now
      if (e.deltaY > 0 && workspaceMode === 'flow') {
        setSpaceTransition('down')
        setWorkspaceMode('studio')
        setStudioUnreadDot(false)
      } else if (e.deltaY < 0 && workspaceMode === 'studio') {
        setSpaceTransition('up')
        setWorkspaceMode('flow')
        setFlowUnreadDot(false)
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
    }
  }, [workspaceMode, setSpaceTransition, setWorkspaceMode, setFlowUnreadDot, setStudioUnreadDot])

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startProgress: isStudio ? 1 : 0,
      moved: false,
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag) return
    const dy = e.clientY - drag.startY
    if (Math.abs(dy) > 3) {
      drag.moved = true
    }
    if (!drag.moved) return
    const raw = drag.startProgress + dy / MAX_OFFSET
    // Slight elastic rubber over-drag damping
    const clamped = raw < 0
      ? raw * 0.16
      : raw > 1
        ? 1 + (raw - 1) * 0.16
        : raw
    setDragProgress(clamped)
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag) return
    if (e.currentTarget.hasPointerCapture(drag.pointerId)) {
      e.currentTarget.releasePointerCapture(drag.pointerId)
    }
    dragRef.current = null

    if (!drag.moved) {
      setDragProgress(null)
      switchSpace(isStudio ? 'flow' : 'studio')
      return
    }

    const p = dragProgress ?? drag.startProgress
    setDragProgress(null)
    if (drag.startProgress === 0) {
      // Dragged down from Flow: >40% snaps to Studio
      if (p >= 0.4) switchSpace('studio')
    } else {
      // Dragged up from Studio: moved >40% upwards (p <= 0.6) snaps to Flow
      if (p <= 0.6) switchSpace('flow')
    }
  }

  function handlePointerCancel() {
    dragRef.current = null
    setDragProgress(null)
  }

  // Color interpolation during drag or transition
  const effectiveRatio = dragProgress !== null
    ? Math.max(0, Math.min(1, dragProgress))
    : isStudio
      ? 1
      : 0

  // Interpolate RGB between Flow #8CE0C3 (140, 224, 195) and Studio #8CC8FF (140, 200, 255)
  const r = Math.round(140 + (140 - 140) * effectiveRatio)
  const g = Math.round(224 + (200 - 224) * effectiveRatio)
  const b = Math.round(195 + (255 - 195) * effectiveRatio)
  const thumbColor = `rgb(${r}, ${g}, ${b})`
  const trackGlow = `rgba(${r}, ${g}, ${b}, 0.18)`
  const trackBorder = `rgba(${r}, ${g}, ${b}, 0.28)`

  // Worm stretch top/bottom positioning
  const isDragging = dragProgress !== null
  const dragTop = PAD + Math.max(-2, Math.min(MAX_OFFSET + 2, (dragProgress ?? 0) * MAX_OFFSET))
  const dragBottom = TRACK_H - dragTop - THUMB_BASE_H

  const thumbStyle: React.CSSProperties = isDragging
    ? {
        top: `${dragTop}px`,
        bottom: `${dragBottom}px`,
        backgroundColor: thumbColor,
        transition: 'background-color 90ms linear',
      }
    : isStudio
      ? {
          // Moving down to Studio: bottom leads (0.26s), top follows with 0.08s delay + spring (0.50s)
          top: `${PAD + MAX_OFFSET}px`,
          bottom: `${PAD}px`,
          backgroundColor: thumbColor,
          transition: [
            'bottom 0.26s cubic-bezier(0.5, 0, 0.2, 1) 0s',
            'top 0.50s cubic-bezier(0.34, 1.56, 0.64, 1) 0.08s',
            'background-color 0.32s ease',
          ].join(', '),
        }
      : {
          // Moving up to Flow: top leads (0.26s), bottom follows with 0.08s delay + spring (0.50s)
          top: `${PAD}px`,
          bottom: `${PAD + MAX_OFFSET}px`,
          backgroundColor: thumbColor,
          transition: [
            'top 0.26s cubic-bezier(0.5, 0, 0.2, 1) 0s',
            'bottom 0.50s cubic-bezier(0.34, 1.56, 0.64, 1) 0.08s',
            'background-color 0.32s ease',
          ].join(', '),
        }

  const iconTransformStyle: React.CSSProperties = iconPhase === 'leaving'
    ? {
        transform: 'scale(0.55) rotate(-45deg)',
        opacity: 0,
        transition: 'transform 110ms ease-in, opacity 110ms ease-in',
      }
    : iconPhase === 'entering'
      ? {
          transform: 'scale(1) rotate(0deg)',
          opacity: 1,
          transition: 'transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 180ms ease-out',
        }
      : {
          transform: 'scale(1) rotate(0deg)',
          opacity: 1,
          transition: 'transform 200ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 180ms ease',
        }

  const showTopFlowDot = showNotifications && isStudio && flowUnreadDot
  const showBottomStudioDot = showNotifications && !isStudio && studioUnreadDot

  return (
    <div className="relative flex flex-col items-center shrink-0">
      {/* 跨空间呼吸光点：在 Studio 时上端亮 #8CE0C3（Flow 新消息） */}
      {showTopFlowDot && (
        <span
          data-cross-space-dot="flow"
          title="Flow 随行空间有新回报或消息"
          className="absolute -top-2 left-1/2 -translate-x-1/2 w-[5px] h-[5px] rounded-full bg-[#8CE0C3] shadow-[0_0_8px_#8CE0C3] animate-breath-dot pointer-events-none"
        />
      )}

      {/* 竖向胶囊轨道：38px × 80px，圆角 19px */}
      <div
        ref={trackRef}
        role="switch"
        aria-checked={isStudio}
        aria-label={isStudio ? '当前：Studio 工程舱（点击、滚轮或上拖切回 Flow）' : '当前：Flow 随行空间（点击、滚轮或下拖切往 Studio）'}
        tabIndex={0}
        data-workspace-switcher="true"
        data-vertical-space-toggle="true"
        data-space-mode={workspaceMode}
        title={isStudio ? 'Studio 工程舱 · 点击 / 滚轮 / 拖拽切回 Flow' : 'Flow 随行空间 · 点击 / 滚轮 / 拖拽切往 Studio'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            switchSpace(isStudio ? 'flow' : 'studio')
          } else if (e.key === 'ArrowDown') {
            e.preventDefault()
            switchSpace('studio')
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            switchSpace('flow')
          }
        }}
        style={{
          width: 38,
          height: TRACK_H,
          borderRadius: 19,
          boxShadow: `inset 0 2px 5px rgba(0, 0, 0, 0.45), 0 0 12px ${trackGlow}`,
          borderColor: trackBorder,
        }}
        className="relative bg-[#151820] border cursor-pointer select-none touch-none outline-none focus-visible:ring-1 focus-visible:ring-[#DCE4F2]/60"
      >
        {/* 轨道上半区底板暗纹：Flow 双星 (opacity 0.25) */}
        <div
          className="absolute top-[9px] left-1/2 -translate-x-1/2 pointer-events-none text-[#8CE0C3]"
          style={{ opacity: 0.25 }}
        >
          <FlowTwinSparkIcon size={16} strokeWidth={1.75} />
        </div>

        {/* 轨道下半区底板暗纹：Studio 立方 (opacity 0.25) */}
        <div
          className="absolute bottom-[9px] left-1/2 -translate-x-1/2 pointer-events-none text-[#8CC8FF]"
          style={{ opacity: 0.25 }}
        >
          <StudioPrecisionCubeIcon size={16} strokeWidth={1.75} />
        </div>

        {/* 蠕虫拉伸滑块（宽 30px，上下内边距 4px） */}
        <div
          style={thumbStyle}
          className="absolute left-[3px] w-[30px] rounded-[15px] flex items-center justify-center shadow-[0_2px_8px_rgba(0,0,0,0.45)] pointer-events-none"
        >
          <div style={iconTransformStyle} className="text-[#121418] flex items-center justify-center">
            {renderedMode === 'studio' ? (
              <StudioPrecisionCubeIcon size={17} strokeWidth={2} />
            ) : (
              <FlowTwinSparkIcon size={17} strokeWidth={2} />
            )}
          </div>
        </div>
      </div>

      {/* 跨空间呼吸光点：在 Flow 时下端亮 #8CC8FF（Studio 审批通知） */}
      {showBottomStudioDot && (
        <span
          data-cross-space-dot="studio"
          title="Studio 工程舱有待处理审批或提醒"
          className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-[5px] h-[5px] rounded-full bg-[#8CC8FF] shadow-[0_0_8px_#8CC8FF] animate-breath-dot pointer-events-none"
        />
      )}
    </div>
  )
}
