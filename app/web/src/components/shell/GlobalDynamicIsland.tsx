import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, BellOff, CheckCircle2, Sparkles } from 'lucide-react'
import { useStore } from '../../store'
import { useInboxStore } from '../../stores/inboxStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useShellStore } from '../../stores/shellStore'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
import type { IslandThemeId, StudioPermissionLevel } from '../../types/api'
import { OrbAvatar3D } from '../chat/OrbAvatar3D'

type IslandVisualStateId = 'ready' | 'thinking' | 'needs_you' | 'approve'

const STUDIO_PERM_BAR_COLOR: Record<StudioPermissionLevel, string> = {
  own: '#71717A',
  ask: '#F59E0B',
  'accept-edits': '#06B6D4',
  auto: '#10B981',
  'full-access': '#FB7185',
}

function StateIcon({ id, glow }: { id: IslandVisualStateId; glow: string }) {
  if (id === 'ready') {
    return (
      <svg width="14" height="14" viewBox="0 0 14 14">
        <circle cx="7" cy="7" r="4.5" fill={glow} opacity="0.9">
          <animate attributeName="r" values="4.5;3.2;4.5" dur="2s" repeatCount="indefinite" />
          <animate attributeName="opacity" values="0.9;0.5;0.9" dur="2s" repeatCount="indefinite" />
        </circle>
      </svg>
    )
  }
  if (id === 'thinking') {
    return (
      <svg width="14" height="14" viewBox="0 0 14 14">
        <circle cx="7" cy="7" r="5" fill="none" stroke={glow} strokeWidth="0.8" opacity="0.4" />
        <circle cx="12" cy="7" r="1.5" fill={glow} opacity="0.9">
          <animateTransform attributeName="transform" type="rotate" from="0 7 7" to="360 7 7" dur="2s" repeatCount="indefinite" />
        </circle>
        <circle cx="2" cy="7" r="1" fill={glow} opacity="0.6">
          <animateTransform attributeName="transform" type="rotate" from="180 7 7" to="540 7 7" dur="2s" repeatCount="indefinite" />
        </circle>
      </svg>
    )
  }
  if (id === 'needs_you') {
    return (
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke={glow} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="7" cy="7" r="5" opacity="0.85">
          <animate attributeName="opacity" values="0.95;0.45;0.95" dur="1.4s" repeatCount="indefinite" />
        </circle>
        <path d="M5.6 5.5a1.5 1.5 0 1 1 2.2 1.3c-.5.3-.8.6-.8 1.2" />
        <circle cx="7" cy="9.9" r="0.6" fill={glow} stroke="none" />
      </svg>
    )
  }
  return (
    <svg width="14" height="14" viewBox="0 0 14 14">
      <path d="M7 2 L8.5 5.5 L12.5 6 L9.75 8.5 L10.5 12.5 L7 10.5 L3.5 12.5 L4.25 8.5 L1.5 6 L5.5 5.5 Z" fill="none" stroke={glow} strokeWidth="1.1" strokeLinejoin="round">
        <animate attributeName="opacity" values="1;0.4;1" dur="1s" repeatCount="indefinite" />
      </path>
    </svg>
  )
}

function MeteorLayer({ dimmed }: { dimmed: boolean }) {
  const [meteors, setMeteors] = useState<{ id: number; x: number; y: number }[]>([])
  const counter = useRef(0)

  useEffect(() => {
    function spawn() {
      const id = ++counter.current
      setMeteors(m => [...m.slice(-2), { id, x: 15 + Math.random() * 60, y: 5 + Math.random() * 30 }])
      window.setTimeout(() => setMeteors(m => m.filter(x => x.id !== id)), 1800)
    }
    spawn()
    const t = window.setInterval(spawn, 6000 + Math.random() * 3000)
    return () => window.clearInterval(t)
  }, [])

  return (
    <>
      {meteors.map(m => (
        <div
          key={m.id}
          className="absolute pointer-events-none"
          style={{
            left: `${m.x}%`,
            top: `${m.y}%`,
            width: 48,
            height: 1,
            background: 'linear-gradient(to right, transparent, rgba(255,255,255,0.35), transparent)',
            transform: 'rotate(-25deg)',
            opacity: dimmed ? 0.2 : 0.35,
            animation: 'meteorSlide 1.6s ease-out forwards',
          }}
        />
      ))}
    </>
  )
}

function StarField({ dimmed, glow }: { dimmed: boolean; glow: string }) {
  return (
    <div
      className="absolute inset-0 overflow-hidden pointer-events-none rounded-[inherit]"
      style={{ transition: 'opacity 400ms ease' }}
      aria-hidden="true"
    >
      <div
        className="absolute inset-0"
        style={{
          opacity: dimmed ? 0.25 : 0.4,
          transition: 'opacity 400ms ease',
          backgroundImage: [
            'radial-gradient(circle, rgba(255,255,255,0.75) 0.8px, transparent 0.8px)',
            'radial-gradient(circle, rgba(220,240,255,0.5) 1.2px, transparent 1.2px)',
          ].join(', '),
          backgroundSize: '37px 29px, 61px 53px',
          backgroundPosition: '0 0, 20px 15px',
          animation: 'starDrift1 48s linear infinite',
        }}
      />
      <div
        className="absolute inset-0"
        style={{
          opacity: dimmed ? 0.15 : 0.28,
          transition: 'opacity 400ms ease',
          backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.6) 1px, transparent 1px)',
          backgroundSize: '53px 41px',
          backgroundPosition: '10px 8px',
          animation: 'starDrift2 28s linear infinite',
        }}
      />
      <div
        className="absolute inset-0"
        style={{
          opacity: 0.12,
          background: `radial-gradient(ellipse 60% 40% at 50% 30%, ${glow}33 0%, transparent 70%)`,
          transition: 'background 600ms ease, opacity 400ms ease',
        }}
      />
      {dimmed && (
        <div
          className="absolute inset-0"
          style={{
            background: 'linear-gradient(to bottom, rgba(2,2,5,0) 0%, rgba(2,2,5,0.68) 42%, rgba(2,2,5,0.88) 100%)',
          }}
        />
      )}
      <MeteorLayer dimmed={dimmed} />
    </div>
  )
}

function IslandThemeBackdrop({
  theme = 'starfield',
  dimmed,
  glow,
}: {
  theme?: IslandThemeId
  dimmed: boolean
  glow: string
}) {
  if (theme === 'rainstorm') {
    return (
      <div
        data-island-theme-layer="rainstorm"
        className="absolute inset-0 overflow-hidden pointer-events-none rounded-[inherit]"
        aria-hidden="true"
      >
        <div
          className="absolute inset-0"
          style={{
            opacity: dimmed ? 0.22 : 0.36,
            backgroundImage: 'repeating-linear-gradient(108deg, rgba(125,211,252,0.38) 0px, rgba(125,211,252,0.38) 1px, transparent 1px, transparent 18px)',
            backgroundSize: '36px 48px',
            animation: 'rainFall 1.8s linear infinite',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            opacity: 0.16,
            background: `radial-gradient(ellipse 70% 50% at 50% 10%, #06B6D444 0%, ${glow}22 50%, transparent 78%)`,
          }}
        />
        {dimmed && (
          <div
            className="absolute inset-0"
            style={{
              background: 'linear-gradient(to bottom, rgba(2,2,5,0) 0%, rgba(2,2,5,0.72) 45%, rgba(2,2,5,0.92) 100%)',
            }}
          />
        )}
      </div>
    )
  }

  if (theme === 'sunshine') {
    return (
      <div
        data-island-theme-layer="sunshine"
        className="absolute inset-0 overflow-hidden pointer-events-none rounded-[inherit]"
        aria-hidden="true"
      >
        <div
          className="absolute inset-0"
          style={{
            opacity: dimmed ? 0.18 : 0.3,
            background: `radial-gradient(ellipse 68% 58% at 50% 0%, rgba(251,191,36,0.42) 0%, ${glow}22 55%, transparent 80%)`,
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            opacity: dimmed ? 0.16 : 0.32,
            backgroundImage: 'radial-gradient(circle, rgba(253,224,71,0.65) 1px, transparent 1px)',
            backgroundSize: '42px 34px',
            animation: 'starDrift1 40s linear infinite',
          }}
        />
        {dimmed && (
          <div
            className="absolute inset-0"
            style={{
              background: 'linear-gradient(to bottom, rgba(2,2,5,0) 0%, rgba(2,2,5,0.7) 42%, rgba(2,2,5,0.9) 100%)',
            }}
          />
        )}
      </div>
    )
  }

  return <StarField dimmed={dimmed} glow={glow} />
}

/**
 * 全站顶部 3D 黑曜石灵动岛（还原 bf01cd7 旧版 3D 质感与液态下拉大岛交互）
 * - Flow 圆润全胶囊 / Studio 硬朗圆角矩形 + 左侧 3px 权限竖条与 STUDIO 徽章
 * - 内置双层星空 + 偶发流星 / 暴雨 / 晴光主题背景 + 3D 活体豆豆眼 OrbAvatar3D
 * - 悬停轻展开 / 点击固定 / 顶部小岛与展开大岛之间星光能量桥 + 3D 液态下拉动效
 * - 兼容全屏幕自适应安全区定位，防止窄屏/手机遮挡侧边栏
 */
export function GlobalDynamicIsland() {
  const workspaceMode = useStore(s => s.workspaceMode)
  const activeView = useStore(s => s.activeView)
  const setActiveView = useStore(s => s.setActiveView)
  const islandTheme = useStore(s => s.islandTheme)
  const showDynamicIsland = useSettingsStore(s => s.showDynamicIsland)
  const studioPermissionLevel = useSettingsStore(s => s.studioDefaultPermission)
  const doNotDisturb = useShellStore(s => s.doNotDisturb)
  const rightDockOpen = useShellStore(s => s.rightDockOpen)
  const inboxCounts = useInboxStore(s => s.counts)
  const inboxItems = useInboxStore(s => s.items)
  const flowBots = useP1WorkspaceStore(s => s.flowBots)
  const selectedFlowBotId = useP1WorkspaceStore(s => s.selectedFlowBotId)
  const studioProjects = useP1WorkspaceStore(s => s.studioProjects)
  const selectedStudioProjectId = useP1WorkspaceStore(s => s.selectedStudioProjectId)

  const [open, setOpen] = useState(false)
  const [hoverOpen, setHoverOpen] = useState(false)
  const [rendered, setRendered] = useState(false)
  const [closing, setClosing] = useState(false)
  const [pressing, setPressing] = useState(false)
  const [innerVisible, setInnerVisible] = useState(false)

  const wrapRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLButtonElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const hoverTimerRef = useRef<number | null>(null)
  const renderedRef = useRef(rendered)
  renderedRef.current = rendered

  const expanded = open || hoverOpen

  // 自适应安全区布局：宽屏居中静止，小屏 App / 移动端自动居中于主画布安全区防遮挡
  const [layout, setLayout] = useState<{
    left: number
    pillW: number
    cardW: number
    cardOffsetX: number
  }>(() => ({
    left: typeof window !== 'undefined' ? window.innerWidth / 2 : 600,
    pillW: 210,
    cardW: 380,
    cardOffsetX: 0,
  }))

  useEffect(() => {
    if (!showDynamicIsland) return

    function measure() {
      const vw = window.innerWidth
      const navEl = document.querySelector<HTMLElement>('[data-nav-rail="true"]')
      const dockEl = document.querySelector<HTMLElement>('[aria-label="右侧停靠栏"]')
      const mainEl = document.querySelector<HTMLElement>(
        'main, [data-tasks-hub-page="true"], [data-library-page="true"], [data-agent-directory-page="true"], [data-archive-trash-page="true"]',
      )

      const navRight = navEl ? navEl.getBoundingClientRect().right : 0
      const dockLeft = dockEl ? dockEl.getBoundingClientRect().left : vw

      let safeLeft = navRight + 10
      let safeRight = dockLeft - 10

      if (mainEl) {
        const mr = mainEl.getBoundingClientRect()
        if (mr.width >= 150) {
          safeLeft = Math.max(safeLeft, mr.left + 10)
          safeRight = Math.min(safeRight, mr.right - 10)
        }
      }

      if (safeRight - safeLeft < 140) {
        safeLeft = 10
        safeRight = Math.max(150, vw - 10)
      }

      const safeW = Math.max(140, safeRight - safeLeft)
      const isStudio = workspaceMode === 'studio'
      const preferredPillW = isStudio
        ? Math.min(268, Math.max(206, Math.round(vw * 0.2)))
        : Math.min(244, Math.max(188, Math.round(vw * 0.185)))
      const pillW = Math.min(preferredPillW, Math.floor(safeW))
      const halfPill = pillW / 2

      const viewportCenter = vw / 2
      const safeCenter = (safeLeft + safeRight) / 2
      const fitsViewportCenter =
        viewportCenter - halfPill >= safeLeft && viewportCenter + halfPill <= safeRight

      const left = fitsViewportCenter
        ? viewportCenter
        : Math.max(safeLeft + halfPill, Math.min(safeRight - halfPill, safeCenter))

      const cardW = Math.min(420, Math.max(260, Math.min(Math.round(vw * 0.38), vw - 24)))
      const halfCard = cardW / 2
      let cardOffsetX = 0
      if (left - halfCard < 12) {
        cardOffsetX = 12 - (left - halfCard)
      } else if (left + halfCard > vw - 12) {
        cardOffsetX = (vw - 12) - (left + halfCard)
      }

      setLayout(prev =>
        Math.abs(prev.left - left) < 0.5
        && prev.pillW === pillW
        && prev.cardW === cardW
        && Math.abs(prev.cardOffsetX - cardOffsetX) < 0.5
          ? prev
          : { left, pillW, cardW, cardOffsetX },
      )
    }

    const raf = window.requestAnimationFrame(measure)
    window.addEventListener('resize', measure)

    const ro = new ResizeObserver(() => measure())
    ro.observe(document.body)
    const mainTarget = document.querySelector<HTMLElement>(
      'main, [data-tasks-hub-page="true"], [data-library-page="true"]',
    )
    if (mainTarget) ro.observe(mainTarget)

    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener('resize', measure)
      ro.disconnect()
    }
  }, [showDynamicIsland, workspaceMode, activeView, rightDockOpen])

  function closeAllIsland() {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    setOpen(false)
    setHoverOpen(false)
  }

  function handleMouseEnterIsland() {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    setHoverOpen(true)
  }

  function handleMouseLeaveIsland() {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
    }
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null
      setHoverOpen(false)
    }, 240)
  }

  useEffect(() => () => {
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current)
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
  }, [])

  // 展开与退场双阶段动画控制（bf01cd7 原版时序）
  useEffect(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    if (expanded) {
      setClosing(false)
      setRendered(true)
      const t = window.setTimeout(() => setInnerVisible(true), 95)
      return () => window.clearTimeout(t)
    }
    setInnerVisible(false)
    if (renderedRef.current) {
      setClosing(true)
      closeTimerRef.current = window.setTimeout(() => {
        setRendered(false)
        setClosing(false)
        closeTimerRef.current = null
      }, 200)
      return () => {
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current)
          closeTimerRef.current = null
        }
      }
    }
  }, [expanded])

  useEffect(() => {
    if (!expanded) return
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        closeAllIsland()
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') closeAllIsland()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [expanded])

  if (!showDynamicIsland) return null

  const isStudioMode = workspaceMode === 'studio'
  const studioBarColor = STUDIO_PERM_BAR_COLOR[studioPermissionLevel] ?? '#06B6D4'

  const currentFlowBot = flowBots.find(b => b.id === selectedFlowBotId) ?? flowBots[0]
  const currentStudioProj = studioProjects.find(p => p.project_id === selectedStudioProjectId) ?? studioProjects[0]

  const pendingNeedsYou = inboxItems.filter(it => it.status === 'needs_you')
  const topNeedsYou = pendingNeedsYou[0] ?? null
  const isApprovalOutpost = !doNotDisturb && topNeedsYou?.kind === 'approval'
  const isDecisionOutpost = !doNotDisturb && (topNeedsYou?.kind === 'decision' || topNeedsYou?.kind === 'action')
  const isWorkingOutpost = !doNotDisturb && !isApprovalOutpost && !isDecisionOutpost && inboxCounts.in_progress > 0

  const stateId: IslandVisualStateId = isApprovalOutpost
    ? 'approve'
    : isDecisionOutpost
      ? 'needs_you'
      : isWorkingOutpost
        ? 'thinking'
        : 'ready'

  const stateLabel = isApprovalOutpost
    ? 'APPROVE'
    : isDecisionOutpost
      ? 'NEEDS YOU'
      : isWorkingOutpost
        ? 'WORKING'
        : 'READY'

  const stateGlow = isApprovalOutpost
    ? '#EF4444'
    : isDecisionOutpost
      ? '#F59E0B'
      : isWorkingOutpost
        ? '#A855F7'
        : '#10B981'

  const effectiveModeGlow = isStudioMode && stateId === 'ready' ? studioBarColor : stateGlow
  const orbColor = isStudioMode ? studioBarColor : '#10B981'

  const subtitle = isStudioMode
    ? (currentStudioProj?.name ? `${currentStudioProj.name} · Studio 工程舱` : 'Studio 工程舱 · 待命中')
    : (currentFlowBot?.name ? `${currentFlowBot.name} · 随行助手待命` : 'Flow 随行空间 · 待命中')

  const pillShadow = [
    'inset 0 1px 0.5px rgba(255,255,255,0.22)',
    'inset 0 -2px 4px rgba(0,0,0,0.9)',
    `0 0 0 1px ${expanded ? `${effectiveModeGlow}dd` : `${effectiveModeGlow}aa`}`,
    `0 0 ${expanded ? '24px' : '18px'} ${expanded ? `${effectiveModeGlow}78` : `${effectiveModeGlow}5a`}`,
    '0 14px 32px rgba(0,0,0,0.92)',
  ].join(', ')

  return (
    <div
      ref={wrapRef}
      data-global-dynamic-island="true"
      data-island-mode={workspaceMode}
      data-island-space={workspaceMode}
      data-island-theme={islandTheme}
      onMouseEnter={handleMouseEnterIsland}
      onMouseLeave={handleMouseLeaveIsland}
      style={{
        left: `${layout.left}px`,
        transform: 'translateX(-50%)',
        perspective: '900px',
      }}
      className="fixed top-3 z-50 flex flex-col items-center pointer-events-auto select-none"
    >
      {/* ── 收起态 3D 黑曜石岛体（Flow 圆润全胶囊 / Studio 硬朗圆角矩形+竖条色标） ── */}
      <button
        ref={pillRef}
        type="button"
        title={subtitle}
        aria-expanded={expanded}
        aria-label="Skybot 灵动岛状态中枢"
        onClick={() => {
          setPressing(false)
          if (expanded && !open) {
            setOpen(true)
          } else if (open) {
            closeAllIsland()
          } else {
            setOpen(true)
          }
        }}
        onMouseDown={() => setPressing(true)}
        onMouseUp={() => setPressing(false)}
        style={{
          width: `${layout.pillW}px`,
          height: 38,
          background: '#020205',
          boxShadow: pillShadow,
          borderRadius: isStudioMode ? 12 : 999,
          transform: pressing ? 'scale(0.97)' : 'scale(1)',
          transition: pressing
            ? 'transform 60ms ease, box-shadow 300ms ease, border-radius 300ms ease, width 300ms ease'
            : 'transform 460ms cubic-bezier(0.34,1.26,0.64,1), box-shadow 300ms ease, border-radius 300ms ease, width 300ms ease',
          position: 'relative',
          overflow: 'hidden',
        }}
        className="relative z-40 flex items-center justify-between px-3 cursor-pointer select-none"
      >
        <IslandThemeBackdrop theme={islandTheme} dimmed={false} glow={effectiveModeGlow} />
        {isStudioMode && (
          <span
            data-island-studio-bar="true"
            aria-hidden="true"
            style={{ backgroundColor: studioBarColor }}
            className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full z-20 transition-colors duration-300"
          />
        )}

        {/* 左：3D 活体豆豆眼 OrbAvatar3D + Studio 徽章 */}
        <span className={`relative z-10 flex items-center gap-1.5 ${isStudioMode ? 'pl-1' : ''}`}>
          <OrbAvatar3D
            color={orbColor}
            size={20}
            mood={stateId}
            interactive
            title={currentFlowBot?.name || 'Skybot'}
          />
          {isStudioMode && layout.pillW >= 185 && (
            <span
              data-island-studio-badge="true"
              className="text-[8.5px] font-mono tracking-wider px-1 py-0.2 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 leading-none"
            >
              STUDIO
            </span>
          )}
        </span>

        {/* 中：状态标签 */}
        <span
          className="relative z-10 flex items-center gap-1 min-w-0 text-[10.5px] font-mono tracking-[0.16em] text-zinc-100/95 select-none"
          style={{ textShadow: '0 1px 3px rgba(0,0,0,0.95)' }}
        >
          <span className="truncate">{stateLabel}</span>
          {!doNotDisturb && pendingNeedsYou.length > 1 && (
            <span className="text-[9px] tracking-normal px-1 py-0.5 rounded-full bg-white/[0.12] border border-white/[0.16] text-zinc-100 leading-none shrink-0">
              +{pendingNeedsYou.length - 1}
            </span>
          )}
        </span>

        {/* 右：动态状态图标 / 免打扰 */}
        <span className="relative z-10 flex items-center">
          {doNotDisturb ? (
            <BellOff size={12.5} className="text-zinc-400" />
          ) : (
            <StateIcon id={stateId} glow={effectiveModeGlow} />
          )}
        </span>
      </button>

      {/* 小药丸与大灵动岛之间的星光能量桥 */}
      {rendered && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-30"
          style={{
            top: 38,
            width: 24,
            height: 9,
            opacity: closing ? 0 : 0.85,
            transition: 'opacity 180ms ease',
            background: `radial-gradient(ellipse at center, ${effectiveModeGlow}88 0%, transparent 75%)`,
          }}
        />
      )}

      {/* ── 展开态大岛（从顶部小岛正下方 top:46px 液态下拉，绝不遮挡顶部小岛） ── */}
      {rendered && (
        <div
          style={{
            width: `${layout.cardW}px`,
            marginLeft: layout.cardOffsetX ? `${layout.cardOffsetX * 2}px` : undefined,
            background: '#020205',
            boxShadow: pillShadow,
            borderRadius: isStudioMode ? 16 : 24,
            overflow: 'hidden',
            position: 'absolute',
            top: 46,
            transformOrigin: 'top center',
            transition: 'border-radius 300ms ease, box-shadow 300ms ease',
            animation: closing
              ? 'islandDropOut 200ms cubic-bezier(0.4, 0, 1, 1) forwards'
              : 'islandDropIn 420ms cubic-bezier(0.22, 1.28, 0.36, 1) forwards',
          }}
          className="z-50 flex flex-col"
        >
          <IslandThemeBackdrop theme={islandTheme} dimmed glow={effectiveModeGlow} />
          {isStudioMode && (
            <span
              aria-hidden="true"
              style={{ backgroundColor: studioBarColor }}
              className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full z-20 transition-colors duration-300"
            />
          )}

          {/* 内容区 */}
          <div
            className="relative z-10 flex flex-col text-[#E8ECF4]"
            style={{
              opacity: innerVisible && !closing ? 1 : 0,
              transform: innerVisible && !closing ? 'translateY(0)' : 'translateY(-4px)',
              transition: 'opacity 200ms ease, transform 220ms ease',
            }}
          >
            {/* Layer 1: 顶部主视窗 */}
            <div className="flex items-center gap-2.5 px-4 pt-3.5 pb-2.5">
              <OrbAvatar3D
                color={orbColor}
                size={26}
                mood={stateId}
                interactive
                title={currentFlowBot?.name || 'Skybot'}
              />
              <div className="flex flex-col flex-1 min-w-0">
                <span className="text-[12px] font-mono tracking-widest text-zinc-100">{stateLabel}</span>
                <span className="text-[10.5px] text-zinc-400 truncate">{subtitle}</span>
              </div>
              {doNotDisturb ? (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.08] text-zinc-300 shrink-0">
                  免打扰
                </span>
              ) : (
                <StateIcon id={stateId} glow={effectiveModeGlow} />
              )}
            </div>

            {/* Layer 2: 待处理事项 / 待命摘要 */}
            <div className="px-4 pb-2.5 flex flex-col gap-1.5">
              {pendingNeedsYou.length > 0 ? (
                pendingNeedsYou.slice(0, 2).map(it => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => {
                      closeAllIsland()
                      setActiveView('tasks')
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-[12px] text-zinc-100 truncate">{it.title}</div>
                      <div className="text-[10.5px] text-zinc-400 truncate mt-0.5">
                        {it.body || '等待你的确认或回复'}
                      </div>
                    </div>
                    <ArrowUpRight size={13} className="text-[#F59E0B] shrink-0" />
                  </button>
                ))
              ) : (
                <div className="px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.07] flex items-center gap-2 text-[11px] text-zinc-400">
                  <CheckCircle2 size={13.5} style={{ color: effectiveModeGlow }} />
                  <span>当前无阻塞审批，全部助手待命中</span>
                </div>
              )}
            </div>

            {/* Layer 3: 底部状态条与事项入口 */}
            <div className="px-4 py-2.5 border-t border-white/[0.07] flex items-center justify-between text-[10.5px] text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles size={11.5} style={{ color: effectiveModeGlow }} />
                <span>进行中 {inboxCounts.in_progress} · 待处理 {inboxCounts.needs_you}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  closeAllIsland()
                  setActiveView('tasks')
                }}
                className="text-zinc-200 hover:text-white hover:underline cursor-pointer"
              >
                打开事项中枢 →
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
