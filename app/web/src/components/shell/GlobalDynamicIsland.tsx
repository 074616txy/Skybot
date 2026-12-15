import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, BellOff, CheckCircle2, Sparkles } from 'lucide-react'
import { useStore } from '../../store'
import { useInboxStore } from '../../stores/inboxStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useShellStore } from '../../stores/shellStore'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
import { FlowTwinSparkIcon, StudioPrecisionCubeIcon } from './SkybotIcons'

/**
 * 全站顶部正中央 3D 灵动岛悬浮锚点（GlobalDynamicIsland）
 * - 在双空间切换期间 Z 轴空间位置保持完全静止
 * - 仅在 250ms 内平滑渐变内部光晕与空间标识（Flow #8CE0C3 ⇄ Studio #8CC8FF）
 * - 点击展开轻量态总览卡片，点击外部收起
 */
export function GlobalDynamicIsland() {
  const workspaceMode = useStore(s => s.workspaceMode)
  const setActiveView = useStore(s => s.setActiveView)
  const islandTheme = useStore(s => s.islandTheme)
  const showDynamicIsland = useSettingsStore(s => s.showDynamicIsland)
  const doNotDisturb = useShellStore(s => s.doNotDisturb)
  const inboxCounts = useInboxStore(s => s.counts)
  const inboxItems = useInboxStore(s => s.items)
  const flowBots = useP1WorkspaceStore(s => s.flowBots)
  const selectedFlowBotId = useP1WorkspaceStore(s => s.selectedFlowBotId)
  const studioProjects = useP1WorkspaceStore(s => s.studioProjects)
  const selectedStudioProjectId = useP1WorkspaceStore(s => s.selectedStudioProjectId)

  const [expanded, setExpanded] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!expanded) return
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setExpanded(false)
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setExpanded(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [expanded])

  if (!showDynamicIsland) return null

  const isStudio = workspaceMode === 'studio'
  const accentColor = isStudio ? '#8CC8FF' : '#8CE0C3'
  const accentSoft = isStudio ? 'rgba(140, 200, 255, 0.22)' : 'rgba(140, 224, 195, 0.22)'
  const accentBorder = isStudio ? 'rgba(140, 200, 255, 0.36)' : 'rgba(140, 224, 195, 0.36)'

  const currentFlowBot = flowBots.find(b => b.id === selectedFlowBotId) ?? flowBots[0]
  const currentStudioProj = studioProjects.find(p => p.project_id === selectedStudioProjectId) ?? studioProjects[0]

  const pendingNeedsYou = inboxItems.filter(it => it.status === 'needs_you')
  const hasAlert = !doNotDisturb && pendingNeedsYou.length > 0

  const subtitle = isStudio
    ? (currentStudioProj?.name || 'Studio 工程舱')
    : (currentFlowBot?.name || 'Flow 随行空间')

  return (
    <div
      ref={wrapRef}
      data-global-dynamic-island="true"
      data-island-space={workspaceMode}
      data-island-theme={islandTheme}
      className="fixed top-2.5 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center pointer-events-none select-none"
    >
      {/* 静止锚定岛体：仅内部光晕与空间标识在 250ms 内平滑渐变 */}
      <button
        type="button"
        aria-expanded={expanded}
        aria-label="Skybot 灵动岛状态中枢"
        onClick={() => setExpanded(v => !v)}
        style={{
          borderColor: accentBorder,
          boxShadow: [
            'inset 0 1px 0.5px rgba(255,255,255,0.18)',
            'inset 0 -2px 4px rgba(0,0,0,0.85)',
            `0 0 18px ${accentSoft}`,
            '0 10px 26px rgba(0,0,0,0.72)',
          ].join(', '),
          transition: 'border-color 250ms ease, box-shadow 250ms ease, width 220ms ease',
        }}
        className="pointer-events-auto relative h-[32px] min-w-[206px] max-w-[300px] px-3.5 rounded-full bg-[#0C0E13]/95 border flex items-center justify-between gap-2.5 overflow-hidden cursor-pointer backdrop-blur-md"
      >
        {/* 内部星空纹理与 250ms 空间渐变光晕 */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background: `radial-gradient(ellipse 70% 80% at 50% 0%, ${accentSoft} 0%, transparent 72%)`,
            transition: 'background 250ms ease',
          }}
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none opacity-30"
          style={{
            backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.75) 0.7px, transparent 0.7px)',
            backgroundSize: '28px 20px',
            animation: 'starDrift1 48s linear infinite',
          }}
        />

        {/* 左侧：空间永久图标 + 空间名 */}
        <div className="relative z-10 flex items-center gap-1.5 min-w-0">
          <span
            style={{ color: accentColor, transition: 'color 250ms ease' }}
            className="flex items-center justify-center shrink-0"
          >
            {isStudio ? (
              <StudioPrecisionCubeIcon size={14} strokeWidth={1.9} />
            ) : (
              <FlowTwinSparkIcon size={14} strokeWidth={1.9} />
            )}
          </span>
          <span
            style={{ color: accentColor, transition: 'color 250ms ease' }}
            className="text-[11px] font-semibold tracking-wide shrink-0"
          >
            {isStudio ? 'Studio' : 'Flow'}
          </span>
          <span className="text-white/20 text-[10px]">·</span>
          <span className="text-[11.5px] text-zinc-200 truncate">{subtitle}</span>
        </div>

        {/* 右侧：运行态/免打扰/待处理角标 */}
        <div className="relative z-10 flex items-center gap-1.5 shrink-0">
          {doNotDisturb ? (
            <BellOff size={11.5} className="text-zinc-400" />
          ) : hasAlert ? (
            <span className="px-1.5 py-0.5 rounded-full bg-[#F4A261]/20 border border-[#F4A261]/45 text-[10px] font-semibold text-[#F6BA88] leading-none tabular-nums">
              {pendingNeedsYou.length} 待处理
            </span>
          ) : (
            <span
              style={{
                backgroundColor: accentColor,
                boxShadow: `0 0 8px ${accentColor}`,
                transition: 'background-color 250ms ease, box-shadow 250ms ease',
              }}
              className="w-1.5 h-1.5 rounded-full"
            />
          )}
        </div>
      </button>

      {/* 展开态悬浮卡 */}
      {expanded && (
        <div
          style={{ borderColor: accentBorder }}
          className="pointer-events-auto mt-2 w-[340px] rounded-[16px] bg-[#161922]/96 border shadow-[0_20px_54px_rgba(0,0,0,0.82)] backdrop-blur-xl p-3.5 text-[#E8ECF4]"
        >
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.08]">
            <div className="flex items-center gap-2 min-w-0">
              <span
                style={{ backgroundColor: accentSoft, color: accentColor }}
                className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
              >
                {isStudio ? <StudioPrecisionCubeIcon size={15} /> : <FlowTwinSparkIcon size={15} />}
              </span>
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold truncate">
                  {isStudio ? 'Studio 工程舱' : 'Flow 随行空间'}
                </div>
                <div className="text-[11px] text-zinc-400 truncate">
                  {isStudio ? '项目目录隔离 · 代码与审批边界' : '轻盈随行对话 · 个人记忆与灵感'}
                </div>
              </div>
            </div>
            <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-white/[0.06] text-zinc-300 shrink-0">
              {doNotDisturb ? '免打扰' : '本机就绪'}
            </span>
          </div>

          <div className="py-2.5 flex flex-col gap-2">
            {pendingNeedsYou.length > 0 ? (
              pendingNeedsYou.slice(0, 2).map(it => (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => {
                    setExpanded(false)
                    setActiveView('tasks')
                  }}
                  className="w-full px-2.5 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-[12px] text-zinc-100 truncate">{it.title}</div>
                    <div className="text-[10.5px] text-zinc-400 truncate mt-0.5">
                      {it.body || '等待你的确认或回复'}
                    </div>
                  </div>
                  <ArrowUpRight size={13} className="text-[#F4A261] shrink-0" />
                </button>
              ))
            ) : (
              <div className="px-2.5 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06] flex items-center gap-2 text-[11.5px] text-zinc-400">
                <CheckCircle2 size={14} style={{ color: accentColor }} />
                <span>当前无阻塞审批，全部助手待命中</span>
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <Sparkles size={11.5} style={{ color: accentColor }} />
              <span>进行中 {inboxCounts.in_progress} · 待处理 {inboxCounts.needs_you}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setExpanded(false)
                setActiveView('tasks')
              }}
              className="text-[#DCE4F2] hover:underline cursor-pointer"
            >
              打开事项中枢 →
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
