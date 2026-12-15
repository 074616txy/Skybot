import { useEffect, useRef, useState } from 'react'
import {
  Plus, Paperclip, FileCode, BookOpen, Video, Share2, Smile, X, FileText,
  Anchor, Compass, Sailboat, ShieldAlert, ShieldCheck, ShieldOff,
  ChevronDown, Search, Check, RotateCcw,
  CornerDownRight, Zap, Square, GitBranch, ArrowUp, Cpu, Sparkles,
} from 'lucide-react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import type {
  CustomEmojiItem,
  LocalAgentItem,
  ModelItem,
  PermissionMode,
  QueueMode,
  QuotaChannel,
  ReasoningEffort,
  SessionChannelOverride,
  SessionContextMetrics,
  SessionQueueState,
  SessionWorktreeChoice,
  SkillRecord,
  UploadedAttachmentItem,
  WorktreeItem,
} from '../../types/api'
import { postModelFeedback, uploadAttachmentApi } from '../../api/skybotApi'
import type { TeamBot } from './chatData'
import { DotAvatar } from './StatusIsland'
import { InstructionQueueBar } from './InstructionQueueBar'
import { EmojiPicker } from './EmojiPicker'

const STUDIO_POPOVER_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1]
const STUDIO_POPOVER_EXIT: [number, number, number, number] = [0.4, 0, 0.2, 1]
const STUDIO_SPRING = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 32,
  mass: 0.68,
}

// ── 权限图标（与后端 permission_mode 一一对应） ──────────────────────────
const PERM_TIERS = [
  { id: 'ask' as PermissionMode,          Icon: Anchor,   StudioIcon: ShieldAlert, color: 'text-zinc-300',  studioColor: 'text-[#DCE4F2]', studioBg: 'bg-[#DCE4F2]/10 border-[#DCE4F2]/25', label: '手动审批', desc: '每次执行前询问' },
  { id: 'accept_edits' as PermissionMode, Icon: Compass,  StudioIcon: ShieldCheck, color: 'text-[#10B981]', studioColor: 'text-[#8CC8FF]', studioBg: 'bg-[#8CC8FF]/12 border-[#8CC8FF]/30', label: '智能护航', desc: '仅高危操作询问' },
  { id: 'full_access' as PermissionMode,  Icon: Sailboat, StudioIcon: ShieldOff,   color: 'text-[#F59E0B]', studioColor: 'text-[#F4A261]', studioBg: 'bg-[#F4A261]/12 border-[#F4A261]/30', label: '全权放行', desc: '全程自动执行' },
] as const

const THINK_LEVELS: ReadonlyArray<{ label: string; value: ReasoningEffort }> = [
  { label: 'Off', value: 'off' },
  { label: 'Low', value: 'low' },
  { label: 'Med', value: 'medium' },
  { label: 'High', value: 'high' },
  { label: 'Max', value: 'max' },
]

function modelSupportsReasoning(
  channel: QuotaChannel,
  agentId: string,
  modelId: string | null | undefined,
  modelLabel: string,
): boolean {
  const hint = `${modelId ?? ''} ${modelLabel}`.toLowerCase()
  if (channel === 'local_cli') {
    if (agentId === 'opencode') return hint.includes('reasoner')
    return ['agy', 'codex', 'claude', 'gemini'].includes(agentId) || hint.includes('reasoner')
  }
  return /(o1|o3|o4|gpt-5|reasoner|claude|gemini-2\.5|gemini-4)/.test(hint)
}

function formatCompactTokenCount(tokens: number): string {
  const n = Math.max(0, Math.round(tokens))
  if (n < 1000) return String(n)
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`
  return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
}

// ── B2-3：真实上下文占用电池图标（1.5px 外框 + 右侧正极凸起）+ 悬停/点击缓存命中率与 Clear 清空 ──
function ContextBattery({ used, contextMetrics, compacting = false, studioTheme = false, onCompress, onClear }: {
  used: number      // 0~1
  contextMetrics?: SessionContextMetrics
  compacting?: boolean
  studioTheme?: boolean
  onCompress: () => void
  onClear: () => void
}) {
  const [open, setOpen] = useState(false)
  const [hoverOpen, setHoverOpen] = useState(false)
  const [clearingFlash, setClearingFlash] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const hoverTimerRef = useRef<number | null>(null)
  const flashTimerRef = useRef<number | null>(null)

  const usedTokens = contextMetrics?.usedTokens ?? Math.round(used * 128_000)
  const limitTokens = Math.max(1, contextMetrics?.limitTokens ?? 128_000)
  const usedRatio = Math.min(1, Math.max(0, usedTokens / limitTokens))
  const usedPct = usedTokens > 0 && usedRatio * 100 < 1 ? 1 : Math.round(usedRatio * 100)
  const color = usedPct < 70 ? '#8CC8FF' : usedPct < 90 ? '#F4A261' : '#EF4444'
  const barWidthPct = usedTokens > 0 ? Math.max(4, Math.min(100, usedRatio * 100)) : 0
  const fillW = usedTokens > 0 ? Math.max(2, Math.round(usedRatio * 19.5)) : 0
  const pulse = usedPct >= 90 && !compacting

  const cacheRead = contextMetrics?.cacheReadTokens ?? 0
  const cacheWrite = contextMetrics?.cacheWriteTokens ?? 0
  const uncachedInput = contextMetrics?.uncachedInputTokens ?? usedTokens
  const cacheTotal = cacheRead + cacheWrite + uncachedInput
  const cacheHitRate = cacheTotal > 0 ? Math.round((cacheRead / cacheTotal) * 100) : 0
  const popoverOpen = open || hoverOpen

  function handleMouseEnter() {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    setHoverOpen(true)
  }

  function handleMouseLeave() {
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current)
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null
      setHoverOpen(false)
    }, 180)
  }

  useEffect(() => () => {
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current)
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
  }, [])

  // 点击空白处或 Esc 收回
  useEffect(() => {
    if (!popoverOpen) return
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
        setHoverOpen(false)
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false)
        setHoverOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [popoverOpen])

  function doCompress() {
    if (compacting) return
    onCompress()
  }
  function doClear() {
    onClear()
    setClearingFlash(true)
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null
      setClearingFlash(false)
    }, 900)
    setOpen(false)
    setHoverOpen(false)
  }

  return (
    <div
      ref={ref}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="relative flex-shrink-0 flex items-center"
    >
      <motion.button
        whileHover={{ scale: 1.03 }}
        whileTap={{ scale: 0.94 }}
        transition={STUDIO_SPRING}
        type="button"
        data-context-battery="true"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="true"
        aria-expanded={popoverOpen}
        title={`上下文已用 ${usedPct}%（${formatCompactTokenCount(usedTokens)} / ${formatCompactTokenCount(limitTokens)}）`}
        className={studioTheme
          ? `h-8 flex items-center gap-1.5 rounded-[10px] px-2 border transition-colors cursor-pointer ${
              popoverOpen
                ? 'bg-[#8CC8FF]/[0.12] border-[#8CC8FF]/30'
                : 'bg-[#1A212E]/70 border-[#8CC8FF]/[0.12] hover:bg-[#8CC8FF]/[0.09] hover:border-[#8CC8FF]/25'
            }`
          : 'flex items-center gap-1.5 rounded-lg px-1.5 py-1 hover:bg-[#222222] transition-colors cursor-pointer'
        }
      >
        {/* 横向精密能量电池图标：1.4px 圆角外框 + 右侧正极凸起 + 内部电量填充 */}
        <svg
          data-battery-icon="true"
          width="28"
          height="14"
          viewBox="0 0 30 15"
          fill="none"
          aria-hidden="true"
          className="shrink-0"
        >
          <rect
            x="0.8"
            y="0.8"
            width="24.4"
            height="13.4"
            rx="3.2"
            ry="3.2"
            fill={studioTheme ? '#0E131C' : '#0F1115'}
            stroke={studioTheme ? 'rgba(140,200,255,0.42)' : '#52525B'}
            strokeWidth="1.4"
          />
          <rect
            x="26.3"
            y="4.6"
            width="2.9"
            height="5.8"
            rx="1.2"
            ry="1.2"
            fill={studioTheme ? 'rgba(140,200,255,0.45)' : '#52525B'}
          />
          <rect
            x="3.2"
            y="3.1"
            width={fillW}
            height="8.8"
            rx="1.6"
            ry="1.6"
            fill={color}
            className={`transition-all duration-300 ${pulse ? 'animate-pulse' : ''}`}
          />
          {(clearingFlash || compacting) && (
            <text
              x="13"
              y="10.8"
              textAnchor="middle"
              fontSize="8.5"
              fill="#FFFFFF"
              className="select-none animate-pulse"
            >
              ⚡
            </text>
          )}
        </svg>
        <span className="text-[11px] font-mono tabular-nums font-medium" style={{ color }}>
          {compacting ? '压缩…' : `${usedPct}%`}
        </span>
      </motion.button>

      <AnimatePresence>
        {popoverOpen && (
          <motion.div
            key="context-battery-popover"
            data-context-popover="true"
            initial={{ opacity: 0, y: 6, scale: 0.96, filter: 'blur(4px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: 4, scale: 0.97, filter: 'blur(3px)' }}
            transition={{ duration: 0.2, ease: STUDIO_POPOVER_EASE }}
            style={studioTheme ? {
              boxShadow: '0 20px 50px rgba(0,0,0,0.68), 0 0 0 1px rgba(140,200,255,0.12), inset 0 1px 0 rgba(188,224,255,0.1)',
            } : undefined}
            className={`absolute bottom-10 right-0 w-64 rounded-xl px-3 py-2.5 z-50 flex flex-col gap-2.5 ${
              studioTheme
                ? 'bg-[#141923]/96 backdrop-blur-2xl border border-[#8CC8FF]/20'
                : 'bg-[#161616] border border-[#262626] shadow-2xl'
            }`}
          >
            <div className="flex items-center justify-between text-[12px] text-zinc-200">
              <span>
                上下文窗口 <span style={{ color }} className="font-semibold font-mono">{usedPct}%</span>
              </span>
              <span className="text-[10.5px] font-mono text-zinc-400">
                {formatCompactTokenCount(usedTokens)} / {formatCompactTokenCount(limitTokens)}
              </span>
            </div>

            <div className={`h-1.5 rounded-full overflow-hidden ${studioTheme ? 'bg-[#0E131C] border border-[#8CC8FF]/10' : 'bg-[#262626]'}`}>
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${barWidthPct}%`,
                  background: studioTheme && usedPct < 70
                    ? 'linear-gradient(90deg, #6BB5FF, #BCE0FF)'
                    : color,
                }}
              />
            </div>

            <div className={`rounded-lg px-2.5 py-2 flex flex-col gap-1.5 text-[11px] ${
              studioTheme
                ? 'bg-[#0E131C]/90 border border-[#8CC8FF]/12'
                : 'bg-[#101012] border border-[#262626]'
            }`}>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">缓存命中率</span>
                <span className="font-mono font-medium" style={{ color: '#8CC8FF' }}>
                  {cacheHitRate}%{contextMetrics?.isEstimated ? '（估算）' : ''}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1 text-[10px] font-mono text-zinc-400">
                <div className={`rounded px-1.5 py-1 flex flex-col ${studioTheme ? 'bg-[#161D29]' : 'bg-[#161616]'}`}>
                  <span className="text-zinc-500">读</span>
                  <span className="text-zinc-200">{formatCompactTokenCount(cacheRead)}</span>
                </div>
                <div className={`rounded px-1.5 py-1 flex flex-col ${studioTheme ? 'bg-[#161D29]' : 'bg-[#161616]'}`}>
                  <span className="text-zinc-500">写</span>
                  <span className="text-zinc-200">{formatCompactTokenCount(cacheWrite)}</span>
                </div>
                <div className={`rounded px-1.5 py-1 flex flex-col ${studioTheme ? 'bg-[#161D29]' : 'bg-[#161616]'}`}>
                  <span className="text-zinc-500">未缓存</span>
                  <span className="text-zinc-200">{formatCompactTokenCount(uncachedInput)}</span>
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-0.5">
              <motion.button
                whileTap={{ scale: 0.96 }}
                type="button"
                data-context-compact-btn="true"
                disabled={compacting}
                onClick={doCompress}
                className="flex-1 h-7 rounded-lg text-[11px] bg-[#8CC8FF]/15 border border-[#8CC8FF]/35 text-[#BCE0FF] hover:bg-[#8CC8FF]/25 disabled:opacity-50 transition-colors cursor-pointer font-medium"
              >
                {compacting ? '压缩中…' : '压缩对话'}
              </motion.button>
              <motion.button
                whileTap={{ scale: 0.96 }}
                type="button"
                data-context-clear-btn="true"
                onClick={doClear}
                className={`flex-1 h-7 rounded-lg text-[11px] transition-colors cursor-pointer font-medium ${
                  studioTheme
                    ? 'bg-[#1A212E] border border-[#8CC8FF]/15 text-zinc-200 hover:border-[#8CC8FF]/45 hover:text-white'
                    : 'bg-[#1f1f1f] border border-[#262626] text-zinc-200 hover:border-[#8CC8FF]/50 hover:text-white'
                }`}
              >
                Clear 清空
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// ── 模型选择器（L3 单会话额度来源覆盖 + 后端真实模型 + 支持推理时展示思考强度）────
function ModelSelector({
  isSingleChat = false,
  studioTheme = false,
  liveModels,
  globalApiModels,
  localAgents,
  defaultCliAgent,
  botCliAgent,
  botProvider,
  providerUnconfigured,
  selectedModel,
  sessionOverride,
  onModelChange,
  onSessionOverrideChange,
  onResetSessionOverride,
  onOpenModelSettings,
  loading,
  error,
  onRetry,
}: {
  isSingleChat?: boolean
  studioTheme?: boolean
  liveModels: ModelItem[]
  globalApiModels?: ModelItem[]
  localAgents?: LocalAgentItem[]
  defaultCliAgent?: string | null
  botCliAgent?: string | null
  botProvider?: string
  providerUnconfigured?: boolean
  selectedModel: string | null
  sessionOverride?: SessionChannelOverride
  onModelChange: (id: string | null) => void
  onSessionOverrideChange?: (patch: SessionChannelOverride) => void
  onResetSessionOverride?: () => void
  onOpenModelSettings?: () => void
  loading?: boolean
  error?: boolean
  onRetry?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false) }
    if (open) {
      document.addEventListener('mousedown', close)
      document.addEventListener('keydown', onKey)
    }
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const defaultChannel: QuotaChannel = botCliAgent ? 'local_cli' : 'api'
  const effectiveChannel: QuotaChannel = isSingleChat
    ? (sessionOverride?.channel ?? defaultChannel)
    : defaultChannel
  const hasChannelOverride = isSingleChat && (
    !!sessionOverride?.channel
    || !!sessionOverride?.cliAgent
    || (sessionOverride?.modelId !== undefined && sessionOverride?.modelId !== null)
    || (sessionOverride?.reasoningEffort !== undefined && sessionOverride?.reasoningEffort !== null)
  )

  const readyCliAgents = (localAgents ?? []).filter(a => a.installed && a.enabled && a.chat_supported)
  const effectiveCliId = (
    sessionOverride?.cliAgent
    || botCliAgent
    || (defaultCliAgent && readyCliAgents.some(a => a.id === defaultCliAgent) ? defaultCliAgent : readyCliAgents[0]?.id)
    || ''
  )

  const modelsPool: ModelItem[] = (() => {
    if (!isSingleChat) return liveModels
    if (effectiveChannel === 'local_cli') {
      const matched = readyCliAgents.find(a => a.id === effectiveCliId)
      if (matched?.models?.length) return matched.models
      return botCliAgent === effectiveCliId ? liveModels : []
    }
    if (sessionOverride?.channel === 'api') {
      if (globalApiModels && globalApiModels.length > 0) return globalApiModels
      return botCliAgent ? [] : liveModels
    }
    return liveModels
  })()

  const activeModelId = isSingleChat && sessionOverride?.channel
    ? (sessionOverride.modelId ?? null)
    : (sessionOverride?.modelId ?? selectedModel)

  const curLabel = modelsPool.find(m => m.id === activeModelId)?.label
    ?? (activeModelId || modelsPool[0]?.label || (effectiveChannel === 'local_cli' ? (effectiveCliId || '订阅 CLI') : 'Auto'))

  const supportsReasoning = modelSupportsReasoning(effectiveChannel, effectiveCliId, activeModelId, curLabel)
  const effortIdxRaw = THINK_LEVELS.findIndex(lv => lv.value === (sessionOverride?.reasoningEffort ?? 'medium'))
  const thinkIdx = effortIdxRaw >= 0 ? effortIdxRaw : 2
  const curThink = THINK_LEVELS[thinkIdx]

  const q = query.trim().toLowerCase()
  const filteredModels = q
    ? modelsPool.filter(m => m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
    : modelsPool

  function pickChannel(nextChannel: QuotaChannel | null) {
    if (!onSessionOverrideChange) return
    if (nextChannel === null) {
      onSessionOverrideChange({ channel: null, cliAgent: null, modelId: null })
    } else if (nextChannel === 'local_cli') {
      onSessionOverrideChange({
        channel: 'local_cli',
        cliAgent: effectiveCliId || readyCliAgents[0]?.id || null,
        modelId: null,
      })
    } else {
      onSessionOverrideChange({ channel: 'api', cliAgent: null, modelId: null })
    }
  }

  function pickModel(id: string | null) {
    if (isSingleChat && id && id !== activeModelId) {
      void postModelFeedback({
        role: 'general',
        shown_models: modelsPool.map(m => m.id),
        selected_model: id,
        selected_channel: effectiveChannel,
        switched_from: activeModelId ?? 'auto',
      }).catch(() => {})
    }
    if (isSingleChat && sessionOverride?.channel && onSessionOverrideChange) {
      onSessionOverrideChange({ modelId: id })
    } else {
      onModelChange(id)
      onSessionOverrideChange?.({ modelId: null })
    }
    setOpen(false)
  }

  return (
    <div ref={ref} className="relative">
      <motion.button
        whileHover={{ scale: 1.02 }}
        whileTap={{ scale: 0.96 }}
        transition={STUDIO_SPRING}
        type="button"
        data-model-selector-trigger="true"
        onClick={() => { setOpen(o => !o); setQuery('') }}
        aria-expanded={open}
        className={studioTheme
          ? `h-8 px-2.5 rounded-[10px] border text-[12px] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              open
                ? 'bg-[#8CC8FF]/[0.14] border-[#8CC8FF]/35 text-[#E8ECF4]'
                : 'bg-[#1A212E]/70 border-[#8CC8FF]/[0.12] hover:bg-[#8CC8FF]/[0.09] hover:border-[#8CC8FF]/25 text-[#DCE4F2]'
            }`
          : 'h-8 px-2.5 rounded-lg hover:bg-[#222222] text-xs text-zinc-300 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer'
        }
      >
        {hasChannelOverride ? (
          <span
            title="当前会话临时覆盖，仅从下一条消息生效"
            className={`text-[10px] px-1.5 py-0.5 rounded-md font-medium ${
              effectiveChannel === 'local_cli'
                ? 'bg-[#8CC8FF]/16 text-[#8CC8FF] border border-[#8CC8FF]/35'
                : 'bg-[#F4A261]/15 text-[#F4A261] border border-[#F4A261]/30'
            }`}
          >
            {effectiveChannel === 'local_cli' ? '订阅' : 'API'}
          </span>
        ) : studioTheme ? (
          supportsReasoning
            ? <Sparkles size={12.5} className="text-[#8CC8FF] shrink-0" />
            : <Cpu size={12.5} className="text-[#8CC8FF]/85 shrink-0" />
        ) : null}
        <span className="truncate max-w-[180px] font-medium">
          {supportsReasoning ? `${curLabel} · ${curThink.label}` : curLabel}
        </span>
        <ChevronDown
          size={13}
          strokeWidth={1.75}
          className={`shrink-0 transition-transform duration-200 ${studioTheme ? 'text-[#8CC8FF]/70' : 'text-zinc-500'} ${open ? 'rotate-180' : ''}`}
        />
      </motion.button>
      <AnimatePresence>
        {open && (
          <motion.div
            key="model-selector-popover"
            data-model-selector-popover="true"
            initial={{ opacity: 0, y: 8, scale: 0.96, filter: 'blur(4px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: 5, scale: 0.97, filter: 'blur(3px)', transition: { duration: 0.15, ease: STUDIO_POPOVER_EXIT } }}
            transition={{ duration: 0.22, ease: STUDIO_POPOVER_EASE }}
            style={studioTheme ? {
              boxShadow: '0 22px 54px rgba(0,0,0,0.72), 0 0 0 1px rgba(140,200,255,0.12), inset 0 1px 0 rgba(188,224,255,0.1)',
            } : undefined}
            className={`absolute bottom-10 right-0 w-80 rounded-xl overflow-hidden z-50 ${
              studioTheme
                ? 'bg-[#141923]/96 backdrop-blur-2xl border border-[#8CC8FF]/20'
                : 'bg-[#141619] border border-[#26292E] shadow-2xl'
            }`}
          >
            {/* L3 单会话临时覆盖：额度来源 */}
            {isSingleChat && (
              <div className={`px-3 py-2.5 border-b flex flex-col gap-2 ${
                studioTheme ? 'border-[#8CC8FF]/12 bg-[#0F141D]/85' : 'border-[#22252A] bg-[#101215]'
              }`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-zinc-400">额度来源（本会话）</span>
                  {hasChannelOverride && onResetSessionOverride && (
                    <button
                      type="button"
                      onClick={() => { onResetSessionOverride() }}
                      className={`inline-flex items-center gap-1 text-[11px] cursor-pointer transition-colors ${
                        studioTheme ? 'text-[#8CC8FF] hover:text-[#BCE0FF]' : 'text-[#10B981] hover:text-[#34D399]'
                      }`}
                    >
                      <RotateCcw size={10} />
                      <span>恢复默认</span>
                    </button>
                  )}
                </div>
                <div className={`grid grid-cols-3 gap-1 p-0.5 rounded-lg border ${
                  studioTheme ? 'bg-[#0A0E15] border-[#8CC8FF]/12' : 'bg-[#0A0A0A] border-[#22252A]'
                }`}>
                  {[
                    { id: null as QuotaChannel | null, label: '跟随默认' },
                    { id: 'local_cli' as QuotaChannel, label: '本机订阅' },
                    { id: 'api' as QuotaChannel, label: 'API 按量' },
                  ].map(tab => {
                    const active = (sessionOverride?.channel ?? null) === tab.id
                    return (
                      <button
                        key={tab.label}
                        type="button"
                        onClick={() => pickChannel(tab.id)}
                        className={`relative py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                          active ? 'text-[#E8ECF4]' : 'text-zinc-500 hover:text-zinc-300'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="studio-model-channel-tab"
                            transition={STUDIO_SPRING}
                            aria-hidden="true"
                            className={`pointer-events-none absolute inset-0 rounded-md border ${
                              studioTheme
                                ? 'bg-[#8CC8FF]/16 border-[#8CC8FF]/35'
                                : 'bg-[#1F242B] border-[#10B981]/40'
                            }`}
                          />
                        )}
                        <span className="relative z-10">{tab.label}</span>
                      </button>
                    )
                  })}
                </div>

                {effectiveChannel === 'local_cli' && (
                  <div className="flex items-center gap-1 flex-wrap">
                    {readyCliAgents.length === 0 ? (
                      <div className="w-full flex items-center justify-between text-[11px] text-[#F4A261]">
                        <span>未检测到可用本地 CLI</span>
                        {onOpenModelSettings && (
                          <button
                            type="button"
                            onClick={() => { setOpen(false); onOpenModelSettings() }}
                            className="underline cursor-pointer"
                          >
                            去设置
                          </button>
                        )}
                      </div>
                    ) : readyCliAgents.map(a => {
                      const activeCli = effectiveCliId === a.id
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => onSessionOverrideChange?.({ channel: 'local_cli', cliAgent: a.id, modelId: null })}
                          className={`px-2 py-0.5 rounded-md text-[11px] border transition-colors cursor-pointer ${
                            activeCli
                              ? studioTheme
                                ? 'bg-[#8CC8FF]/15 border-[#8CC8FF]/45 text-[#BCE0FF]'
                                : 'bg-[#10B981]/15 border-[#10B981]/50 text-[#10B981]'
                              : 'bg-[#0E1013] border-[#262626] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {a.name}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* 顶部搜索框 */}
            <div className={`flex items-center gap-2 px-3 py-2 border-b ${
              studioTheme ? 'border-[#8CC8FF]/10' : 'border-[#22252A]'
            }`}>
              <Search size={13} className={studioTheme ? 'text-[#8CC8FF]/70 shrink-0' : 'text-zinc-500 shrink-0'} />
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="搜索模型..."
                autoFocus
                className="flex-1 min-w-0 bg-transparent text-[12.5px] text-zinc-100 placeholder:text-zinc-500 outline-none"
              />
            </div>

            {/* 模型列表（可滚动 + 勾选标记） */}
            <div className="p-1.5 max-h-[220px] overflow-y-auto skybot-thin-scroll flex flex-col gap-0.5">
              {!q && (
                <button type="button"
                  onClick={() => pickModel(null)}
                  className={`flex items-center justify-between px-2.5 py-2 rounded-lg text-[12.5px] transition-colors cursor-pointer ${
                    activeModelId === null
                      ? studioTheme
                        ? 'bg-[#8CC8FF]/[0.14] text-[#E8ECF4] font-medium border border-[#8CC8FF]/25'
                        : 'bg-[#22262C] text-zinc-100 font-medium'
                      : 'text-zinc-300 hover:bg-white/[0.05] border border-transparent'
                  }`}>
                  <span>Auto（跟随当前通道默认）</span>
                  {activeModelId === null && <Check size={13} className={studioTheme ? 'text-[#8CC8FF] shrink-0' : 'text-[#10B981] shrink-0'} />}
                </button>
              )}

              {loading && !sessionOverride?.channel && (
                <div role="status" className="px-2.5 py-2 text-[12px] text-zinc-500">加载模型中…</div>
              )}
              {error && !loading && !sessionOverride?.channel && (
                <button type="button" onClick={() => { onRetry?.() }}
                  className="px-2.5 py-2 text-[12px] text-[#F4A261] hover:bg-white/[0.04] rounded-lg transition-colors text-left cursor-pointer">
                  模型加载失败（点击重试）
                </button>
              )}
              {!loading && !error && providerUnconfigured && !sessionOverride?.channel && (
                <div className="px-2.5 py-2 text-[11.5px] text-[#F4A261] leading-relaxed">
                  当前 Bot 绑定了 {botProvider}，暂未检测到可用模型（请在右侧「Bot 设置 → 智能体和模型」绑定本地代理或切换厂商）。
                </div>
              )}
              {filteredModels.map(m => (
                <button key={m.id} type="button"
                  onClick={() => pickModel(m.id)}
                  className={`flex items-center justify-between px-2.5 py-2 rounded-lg text-[12.5px] transition-colors cursor-pointer ${
                    m.id === activeModelId
                      ? studioTheme
                        ? 'bg-[#8CC8FF]/[0.14] text-[#E8ECF4] font-medium border border-[#8CC8FF]/25'
                        : 'bg-[#22262C] text-zinc-100 font-medium'
                      : 'text-zinc-300 hover:bg-white/[0.05] border border-transparent'
                  }`}>
                  <span className="truncate">{m.label}</span>
                  {m.id === activeModelId && <Check size={13} className={studioTheme ? 'text-[#8CC8FF] shrink-0' : 'text-[#10B981] shrink-0'} />}
                </button>
              ))}
              {q && filteredModels.length === 0 && (
                <div className="px-2.5 py-3 text-center text-[11.5px] text-zinc-500">没有匹配的模型</div>
              )}
            </div>

            {/* 推理强度滑块（仅当当前模型/代理支持推理强度时显示） */}
            {supportsReasoning && (
              <div className={`border-t px-3 py-2.5 flex items-center gap-3 ${
                studioTheme ? 'border-[#8CC8FF]/12' : 'border-[#22252A]'
              }`}>
                <span className="text-[12px] text-[#DCE4F2] w-9 shrink-0 font-medium">{curThink.label}</span>
                <div className={`relative flex-1 h-5 rounded-full border flex items-center px-1.5 ${
                  studioTheme
                    ? 'bg-[#0E1624] border-[#8CC8FF]/22'
                    : 'bg-[#15281C] border-[#1E3A28]'
                }`}>
                  <div
                    className="absolute left-0 top-0 bottom-0 rounded-full transition-all duration-200"
                    style={{
                      width: `${(thinkIdx / (THINK_LEVELS.length - 1)) * 100}%`,
                      minWidth: 16,
                      background: studioTheme
                        ? 'linear-gradient(90deg, rgba(107,181,255,0.55), rgba(140,200,255,0.9))'
                        : 'rgba(34,134,58,0.85)',
                    }}
                  />
                  <div className="relative z-10 w-full flex items-center justify-between">
                    {THINK_LEVELS.map((lv, i) => (
                      <button
                        key={lv.value}
                        type="button"
                        title={lv.label}
                        aria-label={`思考强度 ${lv.label}`}
                        onClick={() => onSessionOverrideChange?.({ reasoningEffort: lv.value })}
                        className={`rounded-full transition-all cursor-pointer ${
                          i === thinkIdx
                            ? studioTheme
                              ? 'w-4 h-4 bg-[#E8ECF4] shadow-[0_0_8px_rgba(140,200,255,0.75)]'
                              : 'w-4 h-4 bg-white shadow'
                            : studioTheme
                              ? 'w-1.5 h-1.5 bg-[#8CC8FF]/55 hover:bg-[#BCE0FF]'
                              : 'w-1.5 h-1.5 bg-[#4ADE80]/55 hover:bg-white/80'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {isSingleChat && (
              <div className={`border-t px-3 py-1.5 text-[10.5px] text-zinc-500 flex items-center justify-between ${
                studioTheme ? 'border-[#8CC8FF]/10 bg-[#0F141D]/85' : 'border-[#22252A] bg-[#101215]'
              }`}>
                <span>仅对下一条消息生效 · 互不自动回落</span>
                {onOpenModelSettings && (
                  <button
                    type="button"
                    onClick={() => { setOpen(false); onOpenModelSettings() }}
                    className={studioTheme ? 'text-[#8CC8FF] hover:underline cursor-pointer' : 'text-[#10B981] hover:underline cursor-pointer'}
                  >
                    额度设置
                  </button>
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// ── 权限按钮 ─────────────────────────────────────────────────────────────
function PermButton({
  value,
  onChange,
  studioTheme = false,
}: {
  value: PermissionMode
  onChange: (mode: PermissionMode) => void
  studioTheme?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [hoveredId, setHoveredId] = useState<PermissionMode | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false) }
    if (open) {
      document.addEventListener('mousedown', close)
      document.addEventListener('keydown', onKey)
    }
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  const cur = PERM_TIERS.find(t => t.id === value) ?? PERM_TIERS[1]
  const ActiveIcon = studioTheme ? cur.StudioIcon : cur.Icon

  return (
    <div ref={ref} className="relative">
      <motion.button
        whileHover={{ scale: 1.03 }}
        whileTap={{ scale: 0.94 }}
        transition={STUDIO_SPRING}
        type="button"
        data-perm-trigger="true"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        title={`${cur.label} · ${cur.desc}`}
        aria-label={`${cur.label} · ${cur.desc}`}
        className={studioTheme
          ? `h-8 px-2.5 rounded-[10px] border flex items-center gap-1.5 text-[11.5px] font-medium transition-colors cursor-pointer ${cur.studioBg} ${cur.studioColor}`
          : `w-8 h-8 rounded-lg hover:bg-[#222222] flex items-center justify-center transition-colors cursor-pointer ${cur.color}`
        }
      >
        <ActiveIcon size={14.5} strokeWidth={1.85} className="shrink-0" />
        {studioTheme && <span className="hidden sm:inline">{cur.label}</span>}
      </motion.button>
      <AnimatePresence>
        {open && (
          <motion.div
            key="perm-popover"
            data-perm-popover="true"
            initial={{ opacity: 0, y: 8, scale: 0.95, filter: 'blur(4px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: 5, scale: 0.96, filter: 'blur(3px)', transition: { duration: 0.14, ease: STUDIO_POPOVER_EXIT } }}
            transition={{ duration: 0.2, ease: STUDIO_POPOVER_EASE }}
            onMouseLeave={() => setHoveredId(null)}
            style={studioTheme ? {
              boxShadow: '0 20px 48px rgba(0,0,0,0.7), 0 0 0 1px rgba(140,200,255,0.12), inset 0 1px 0 rgba(188,224,255,0.1)',
            } : undefined}
            className={`absolute bottom-10 left-0 w-52 rounded-xl p-1.5 z-50 flex flex-col gap-0.5 ${
              studioTheme
                ? 'bg-[#141923]/96 backdrop-blur-2xl border border-[#8CC8FF]/20'
                : 'bg-[#161616] border border-[#262626] shadow-2xl'
            }`}
          >
            <div className="px-2 py-1 text-[10.5px] font-medium text-zinc-400">安全执行权限</div>
            {PERM_TIERS.map(t => {
              const TierIcon = studioTheme ? t.StudioIcon : t.Icon
              const isSelected = t.id === cur.id
              const isHovered = hoveredId === t.id
              return (
                <motion.button
                  key={t.id}
                  whileTap={{ scale: 0.97 }}
                  type="button"
                  onMouseEnter={() => setHoveredId(t.id)}
                  onClick={() => { onChange(t.id); setOpen(false) }}
                  className="relative flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left cursor-pointer"
                >
                  {(isHovered || (isSelected && !hoveredId)) && (
                    <motion.span
                      layoutId="studio-perm-hover"
                      transition={STUDIO_SPRING}
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-0 rounded-lg ${
                        isSelected && studioTheme
                          ? 'bg-[#8CC8FF]/[0.12] border border-[#8CC8FF]/22'
                          : 'bg-white/[0.06]'
                      }`}
                    />
                  )}
                  <TierIcon size={14.5} strokeWidth={1.85} className={`relative z-10 shrink-0 ${studioTheme ? t.studioColor : t.color}`} />
                  <div className="relative z-10 flex-1 min-w-0">
                    <div className={`text-[12px] font-medium leading-tight ${studioTheme ? t.studioColor : t.color}`}>{t.label}</div>
                    <div className="text-[10.5px] text-zinc-400 mt-0.5">{t.desc}</div>
                  </div>
                  {isSelected && (
                    <Check size={13} className={`relative z-10 shrink-0 ${studioTheme ? 'text-[#8CC8FF]' : 'text-[#10B981]'}`} />
                  )}
                </motion.button>
              )
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// ── 附加菜单（文件/图片、引用项目文件、录屏、分享会话） ───────────────────────
function PlusMenu({
  recordingActive,
  studioTheme = false,
  onUploadFile,
  onStartScreenRecord,
  onInsertSnippet,
}: {
  recordingActive: boolean
  studioTheme?: boolean
  onUploadFile: () => void
  onStartScreenRecord: () => void
  onInsertSnippet: (snippet: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false) }
    if (open) {
      document.addEventListener('mousedown', close)
      document.addEventListener('keydown', onKey)
    }
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const menuActions = [
    {
      key: 'upload',
      dataAttr: { 'data-action-upload-file': 'true' },
      icon: <Paperclip size={14} strokeWidth={1.8} className={studioTheme ? 'text-[#8CC8FF] shrink-0' : 'text-zinc-500 shrink-0'} />,
      label: '文件 / 图片上传',
      disabled: false,
      onClick: () => { setOpen(false); onUploadFile() },
    },
    {
      key: 'record',
      dataAttr: { 'data-action-screen-record': 'true' },
      icon: <Video size={14} strokeWidth={1.8} className="text-[#F87171] shrink-0" />,
      label: recordingActive ? '正在录制中…' : '录屏（录一段操作）',
      disabled: recordingActive,
      onClick: () => { setOpen(false); onStartScreenRecord() },
    },
    {
      key: 'file-ref',
      dataAttr: {},
      icon: <FileCode size={14} strokeWidth={1.8} className={studioTheme ? 'text-[#8CC8FF]/85 shrink-0' : 'text-zinc-500 shrink-0'} />,
      label: '引用项目文件',
      disabled: false,
      onClick: () => { setOpen(false); onInsertSnippet('@文件 ') },
    },
    {
      key: 'kb',
      dataAttr: {},
      icon: <BookOpen size={14} strokeWidth={1.8} className={studioTheme ? 'text-[#8CC8FF]/85 shrink-0' : 'text-zinc-500 shrink-0'} />,
      label: '挂载知识库',
      disabled: false,
      onClick: () => { setOpen(false); onInsertSnippet('#知识库 ') },
    },
    {
      key: 'share',
      dataAttr: {},
      icon: <Share2 size={14} strokeWidth={1.8} className={studioTheme ? 'text-[#DCE4F2]/80 shrink-0' : 'text-zinc-500 shrink-0'} />,
      label: '分享会话摘要',
      disabled: false,
      onClick: () => { setOpen(false); onInsertSnippet('请帮我总结本会话并生成可分享的结论摘要：') },
    },
  ]

  return (
    <div ref={ref} className="relative">
      <motion.button
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.92 }}
        transition={STUDIO_SPRING}
        type="button"
        data-plus-menu-trigger="true"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        title="上传文件与工程快捷操作"
        aria-label="附加菜单"
        className={studioTheme
          ? `w-8 h-8 rounded-[10px] border flex items-center justify-center transition-colors cursor-pointer ${
              open
                ? 'bg-[#8CC8FF]/18 border-[#8CC8FF]/40 text-[#BCE0FF]'
                : 'bg-[#1A212E]/70 border-[#8CC8FF]/[0.14] text-[#8CC8FF] hover:bg-[#8CC8FF]/12 hover:border-[#8CC8FF]/30'
            }`
          : `w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              open ? 'bg-[#222222] text-zinc-100' : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#222222]'
            }`
        }
      >
        <motion.span
          animate={{ rotate: open ? 45 : 0 }}
          transition={STUDIO_SPRING}
          className="flex items-center justify-center"
        >
          <Plus size={16} strokeWidth={2} />
        </motion.span>
      </motion.button>
      <AnimatePresence>
        {open && (
          <motion.div
            key="plus-menu-popover"
            data-plus-menu-popover="true"
            initial={{ opacity: 0, y: 8, scale: 0.95, filter: 'blur(4px)' }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: 5, scale: 0.96, filter: 'blur(3px)', transition: { duration: 0.14, ease: STUDIO_POPOVER_EXIT } }}
            transition={{ duration: 0.2, ease: STUDIO_POPOVER_EASE }}
            onMouseLeave={() => setHoveredKey(null)}
            style={studioTheme ? {
              boxShadow: '0 20px 48px rgba(0,0,0,0.7), 0 0 0 1px rgba(140,200,255,0.12), inset 0 1px 0 rgba(188,224,255,0.1)',
            } : undefined}
            className={`absolute bottom-10 left-0 w-52 rounded-xl p-1.5 z-50 flex flex-col gap-0.5 ${
              studioTheme
                ? 'bg-[#141923]/96 backdrop-blur-2xl border border-[#8CC8FF]/20'
                : 'bg-[#161616] border border-[#262626] shadow-2xl'
            }`}
          >
            {menuActions.map(act => (
              <motion.button
                key={act.key}
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={act.disabled}
                onMouseEnter={() => setHoveredKey(act.key)}
                onClick={act.onClick}
                {...act.dataAttr}
                className="relative flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12px] text-zinc-200 disabled:opacity-45 cursor-pointer text-left"
              >
                {hoveredKey === act.key && (
                  <motion.span
                    layoutId="studio-plus-hover"
                    transition={STUDIO_SPRING}
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-0 rounded-lg ${
                      studioTheme ? 'bg-[#8CC8FF]/[0.11]' : 'bg-[#1f1f1f]'
                    }`}
                  />
                )}
                <span className="relative z-10 flex items-center justify-center">{act.icon}</span>
                <span className="relative z-10">{act.label}</span>
              </motion.button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

// 4 色循环色表（每 3s 一次完整呼吸，12s 转一圈）
const BREATH_COLORS = ['#2DD4BF', '#A855F7', '#EC4899', '#F59E0B'] as const

// ── 3D 俯视等高线霓虹机械键帽发送按钮 / Studio 精密冰蓝流光发射键 ──────────
function SendKeycap({ hasInput, running, studioTheme = false, onSend, onStop }: {
  hasInput: boolean; running: boolean; studioTheme?: boolean; onSend: () => void; onStop: () => void
}) {
  const [colorIdx, setColorIdx] = useState(0)
  const [pressing, setPressing] = useState(false)

  // 12s / 4色 = 每 3s 换一次，在暗谷切换（仅非 Studio 经典键帽模式运行）
  useEffect(() => {
    if (studioTheme) return
    const t = setInterval(() => setColorIdx(i => (i + 1) % 4), 3000)
    return () => clearInterval(t)
  }, [studioTheme])

  const c = BREATH_COLORS[colorIdx]
  const active = hasInput

  // Studio 工程舱专属：冰蓝流光精密发射键 & 呼吸停止键
  if (studioTheme) {
    if (running) {
      return (
        <motion.button
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.91 }}
          transition={STUDIO_SPRING}
          type="button"
          data-studio-send-btn="true"
          onClick={onStop}
          title="停止生成"
          aria-label="停止生成"
          style={{
            boxShadow: '0 0 16px rgba(244,162,97,0.28), inset 0 1px 0 rgba(255,255,255,0.14)',
          }}
          className="relative w-8 h-8 rounded-[10px] bg-[#241B14] border border-[#F4A261]/45 text-[#F4A261] flex items-center justify-center shrink-0 cursor-pointer"
        >
          <motion.span
            animate={{ scale: [1, 1.18, 1], opacity: [0.35, 0.7, 0.35] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[10px] border border-[#F4A261]/45"
          />
          <Square size={11} fill="currentColor" className="relative z-10" />
        </motion.button>
      )
    }

    return (
      <motion.button
        whileHover={active ? { scale: 1.05, y: -1 } : undefined}
        whileTap={active ? { scale: 0.9 } : undefined}
        transition={STUDIO_SPRING}
        type="button"
        data-studio-send-btn="true"
        onClick={active ? onSend : undefined}
        disabled={!active}
        title={active ? '发送 (Enter)' : '输入消息后发送'}
        aria-label="发送消息"
        style={active ? {
          background: 'linear-gradient(135deg, #A7D6FF 0%, #8CC8FF 52%, #67B2FF 100%)',
          boxShadow: '0 6px 18px rgba(140,200,255,0.34), inset 0 1px 0.5px rgba(255,255,255,0.55)',
        } : undefined}
        className={`relative w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 transition-all duration-200 select-none overflow-hidden ${
          active
            ? 'text-[#0E1520] border border-[#BCE0FF]/60 cursor-pointer'
            : 'bg-[#1A212E]/85 border border-[#8CC8FF]/[0.12] text-zinc-500 cursor-not-allowed'
        }`}
      >
        <motion.span
          animate={active ? { y: [0, -1, 0] } : { y: 0 }}
          transition={{ duration: 0.28, ease: STUDIO_POPOVER_EASE }}
          className="relative z-10 flex items-center justify-center"
        >
          <ArrowUp size={16} strokeWidth={2.35} />
        </motion.span>
      </motion.button>
    )
  }

  // 运行中保留停止键，即使用户已开始输入下一条消息。
  if (running) {
    return (
      <button type="button" onClick={onStop} title="停止"
        className="w-9 h-9 rounded-[10px] bg-[#070709] p-[2px] border border-[#222226] shrink-0 active:translate-y-[1px] transition-transform duration-100">
        <div
          className="w-full h-full rounded-[8px] flex items-center justify-center"
          style={{
            background: 'linear-gradient(to bottom, #26262B, #16161A)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.06), 0 0 12px rgba(245,158,11,0.35), 0 3px 0 #0C0C0E',
            animation: 'keycapBreath4 12s linear infinite',
          }}
        >
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
            <path d="M3 13.5 Q 6 9, 9 13.5"  stroke="#F59E0B" strokeWidth="0.9" fill="none" strokeLinecap="round" opacity="0.55" />
            <path d="M5.5 14 Q 8 10.5, 12 13.5" stroke="#F59E0B" strokeWidth="0.8" fill="none" strokeLinecap="round" opacity="0.4" />
            <rect x="6.5" y="6.5" width="5" height="5" rx="1" fill="#F59E0B" opacity="0.9">
              <animate attributeName="opacity" values="0.9;0.5;0.9" dur="1s" repeatCount="indefinite" />
            </rect>
          </svg>
        </div>
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={active ? onSend : undefined}
      onMouseDown={() => active && setPressing(true)}
      onMouseUp={() => setPressing(false)}
      onMouseLeave={() => setPressing(false)}
      disabled={!active}
      title={active ? '发送 (Enter)' : '输入消息后发送'}
      style={{
        transform: pressing ? 'translateY(1px)' : active ? 'translateY(-2.5px)' : 'translateY(0)',
        transition: pressing ? 'transform 80ms ease' : 'transform 300ms cubic-bezier(0.34,1.26,0.64,1)',
      }}
      className="w-9 h-9 rounded-[10px] bg-[#070709] p-[2px] border border-[#222226] shrink-0 cursor-pointer select-none"
    >
      <div
        className="w-full h-full rounded-[8px] flex items-center justify-center"
        style={{
          background: 'linear-gradient(to bottom, #26262B, #16161A)',
          boxShadow: active
            ? undefined
            : 'inset 0 1px 0 rgba(255,255,255,0.06), 0 3px 0 #0C0C0E',
          animation: active ? 'keycapBreath4 12s linear infinite' : undefined,
          transition: 'box-shadow 400ms ease',
        }}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
          <defs>
            <linearGradient id="keycap-stroke-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%"   stopColor={c} />
              <stop offset="50%"  stopColor={BREATH_COLORS[(colorIdx + 1) % 4]} />
              <stop offset="100%" stopColor={BREATH_COLORS[(colorIdx + 2) % 4]} />
            </linearGradient>
          </defs>
          <path d="M2.5 12 Q 5.5 7.5, 9 12"       stroke="url(#keycap-stroke-grad)" strokeWidth="0.9" fill="none" strokeLinecap="round" opacity={active ? 0.95 : 0.3} style={{ transition: 'opacity 400ms' }} />
          <path d="M4.5 13.5 Q 7.5 9.5, 11.5 12.5" stroke="url(#keycap-stroke-grad)" strokeWidth="0.8" fill="none" strokeLinecap="round" opacity={active ? 0.8  : 0.22} style={{ transition: 'opacity 400ms' }} />
          <path d="M10 5 Q 12.5 8, 15.5 5.5"       stroke="url(#keycap-stroke-grad)" strokeWidth="0.7" fill="none" strokeLinecap="round" opacity={active ? 0.65 : 0.18} style={{ transition: 'opacity 400ms' }} />
          <path d="M9 3 v6 l-3 -2 M9 9 l3 -2"      stroke="url(#keycap-stroke-grad)" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" opacity={active ? 1 : 0.35} style={{ transition: 'opacity 400ms' }} />
        </svg>
      </div>
    </button>
  )
}

// ── 输入框主体 ───────────────────────────────────────────────────────────
export function ChatComposer({
  running, disabled, ctxUsed, contextMetrics, compacting, onCompress, onClear,
  isSingleChat,
  studioTheme = false,
  hideEmoji = false,
  liveModels, globalApiModels, localAgents, defaultCliAgent, botCliAgent,
  botProvider, providerUnconfigured, selectedModel, sessionOverride,
  onModelChange, onSessionOverrideChange, onResetSessionOverride, onOpenModelSettings,
  modelsLoading, modelsError, onRetryModels,
  permissionMode, onPermissionModeChange,
  mentionBots, mentionFiles, placeholder, draftRequest, appendRequest,
  queueState, sentHistory,
  onEnqueue, onSteerQueueItem, onJumpQueueItem, onRecallQueueItem, onMoveQueueItem, onResumeQueue, onDiscardQueue,
  projectIsGitRepo, boundWorktreeBranch, boundWorktreePath, worktrees, worktreeChoice, onWorktreeChoiceChange,
  availableSkills,
  onSend, onStop,
}: {
  running: boolean
  disabled: boolean
  ctxUsed: number
  contextMetrics?: SessionContextMetrics
  compacting?: boolean
  onCompress: () => void
  onClear: () => void
  isSingleChat?: boolean
  studioTheme?: boolean
  hideEmoji?: boolean
  liveModels: ModelItem[]
  globalApiModels?: ModelItem[]
  localAgents?: LocalAgentItem[]
  defaultCliAgent?: string | null
  botCliAgent?: string | null
  botProvider?: string
  providerUnconfigured?: boolean
  selectedModel: string | null
  sessionOverride?: SessionChannelOverride
  onModelChange: (id: string | null) => void
  onSessionOverrideChange?: (patch: SessionChannelOverride) => void
  onResetSessionOverride?: () => void
  onOpenModelSettings?: () => void
  modelsLoading?: boolean
  modelsError?: boolean
  onRetryModels?: () => void
  permissionMode: PermissionMode
  onPermissionModeChange: (mode: PermissionMode) => void
  mentionBots?: TeamBot[]
  mentionFiles?: string[]
  placeholder?: string
  draftRequest?: { id: number; text: string } | null
  appendRequest?: { id: number; text: string } | null
  queueState?: SessionQueueState
  sentHistory?: string[]
  onEnqueue?: (content: string, mode?: QueueMode) => void
  onSteerQueueItem?: (itemId: string) => void
  onJumpQueueItem?: (itemId: string) => void
  onRecallQueueItem?: (itemId: string) => Promise<string | null>
  onMoveQueueItem?: (itemId: string, targetIndex: number) => void
  onResumeQueue?: () => void
  onDiscardQueue?: () => Promise<string[]>
  projectIsGitRepo?: boolean
  boundWorktreeBranch?: string | null
  boundWorktreePath?: string | null
  worktrees?: WorktreeItem[]
  worktreeChoice?: SessionWorktreeChoice
  onWorktreeChoiceChange?: (choice: SessionWorktreeChoice) => void
  availableSkills?: SkillRecord[]
  onSend: (text: string) => void
  onStop: () => void
}) {
  const [input, setInput] = useState('')
  const [historyIdx, setHistoryIdx] = useState<number>(-1)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [pendingAttachments, setPendingAttachments] = useState<UploadedAttachmentItem[]>([])
  const [uploadingAttachment, setUploadingAttachment] = useState(false)
  const [recordingActive, setRecordingActive] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [mediaError, setMediaError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const attachFileInputRef = useRef<HTMLInputElement>(null)
  const lastDraftIdRef = useRef(0)
  const lastAppendIdRef = useRef(0)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const recordChunksRef = useRef<Blob[]>([])
  const recordTimerRef = useRef<number | null>(null)
  const recordCancelledRef = useRef(false)

  useEffect(() => () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current)
      recordTimerRef.current = null
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      recordCancelledRef.current = true
      mediaRecorderRef.current.stop()
    }
    mediaStreamRef.current?.getTracks().forEach(t => t.stop())
  }, [])

  function fillTextAndFocus(nextText: string, nextHistoryIdx = -1) {
    setHistoryIdx(nextHistoryIdx)
    setInput(nextText)
    requestAnimationFrame(() => {
      autoGrow()
      const el = textareaRef.current
      if (el) {
        el.focus()
        const len = nextText.length
        el.setSelectionRange(len, len)
      }
    })
  }

  // v1.1 增补 4：空态快捷卡点击默认填入底部输入框并聚焦，绝不直接触发发送
  useEffect(() => {
    if (!draftRequest || draftRequest.id === lastDraftIdRef.current) return
    lastDraftIdRef.current = draftRequest.id
    setHistoryIdx(-1)
    setInput(draftRequest.text)
    requestAnimationFrame(() => {
      autoGrow()
      const el = textareaRef.current
      if (el) {
        el.focus()
        const len = draftRequest.text.length
        el.setSelectionRange(len, len)
      }
    })
  }, [draftRequest])

  useEffect(() => {
    if (!appendRequest || appendRequest.id === lastAppendIdRef.current) return
    lastAppendIdRef.current = appendRequest.id
    const snippet = appendRequest.text
    if (!snippet) return
    setHistoryIdx(-1)
    setInput(prev => {
      if (!prev) return snippet
      const needsSpace = !/\s$/.test(prev) && !/^\s/.test(snippet)
      return `${prev}${needsSpace ? ' ' : ''}${snippet}`
    })
    requestAnimationFrame(() => {
      autoGrow()
      const el = textareaRef.current
      if (el) {
        el.focus()
        const len = el.value.length
        el.setSelectionRange(len, len)
      }
    })
  }, [appendRequest])

  // P2 + DS-2：输入末尾为 @xxx 时弹出群成员与项目文件候选列表
  const hasMentionSources = !!(mentionBots?.length || mentionFiles?.length)
  const mentionMatch = hasMentionSources ? input.match(/(?:^|\s)@([^\s@]*)$/) : null
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null
  const mentionCandidates = mentionQuery !== null && mentionBots
    ? mentionBots.filter(b =>
        b.name.toLowerCase().includes(mentionQuery) || b.id.toLowerCase().includes(mentionQuery)
      )
    : []
  const mentionFileCandidates = mentionQuery !== null && mentionFiles
    ? mentionFiles.filter(f => f.toLowerCase().includes(mentionQuery)).slice(0, 8)
    : []

  function insertMention(bot: TeamBot) {
    setHistoryIdx(-1)
    setInput(prev => prev.replace(/@[^\s@]*$/, `@${bot.name} `))
    textareaRef.current?.focus()
  }

  function insertFileMention(filePath: string) {
    setHistoryIdx(-1)
    setInput(prev => prev.replace(/@[^\s@]*$/, `@${filePath} `))
    textareaRef.current?.focus()
  }

  function autoGrow() {
    const el = textareaRef.current; if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 160) + 'px'
  }

  function send() {
    if (running || disabled) return
    const textPart = input.trim()
    const attTokens = pendingAttachments.map(att => `[attachment:${att.kind}|${att.url}|${att.filename}]`)
    const finalPayload = [textPart, ...attTokens].filter(Boolean).join('\n')
    if (!finalPayload) return
    onSend(finalPayload)
    setHistoryIdx(-1)
    setInput('')
    setPendingAttachments([])
    if (textareaRef.current) textareaRef.current.style.height = ''
  }

  function submitQueue(mode: QueueMode) {
    const textPart = input.trim()
    const attTokens = pendingAttachments.map(att => `[attachment:${att.kind}|${att.url}|${att.filename}]`)
    const finalPayload = [textPart, ...attTokens].filter(Boolean).join('\n')
    if (!finalPayload || disabled || !onEnqueue) return
    onEnqueue(finalPayload, mode)
    setHistoryIdx(-1)
    setInput('')
    setPendingAttachments([])
    if (textareaRef.current) textareaRef.current.style.height = ''
  }

  function insertTextAtCursor(snippet: string) {
    const el = textareaRef.current
    if (!el) {
      fillTextAndFocus(input + snippet, -1)
      return
    }
    const start = el.selectionStart ?? input.length
    const end = el.selectionEnd ?? start
    const nextVal = input.slice(0, start) + snippet + input.slice(end)
    const nextCaret = start + snippet.length
    setHistoryIdx(-1)
    setInput(nextVal)
    requestAnimationFrame(() => {
      autoGrow()
      const cur = textareaRef.current
      if (cur) {
        cur.focus()
        cur.setSelectionRange(nextCaret, nextCaret)
      }
    })
  }

  function sendQuickMediaToken(token: string) {
    if (disabled || !token.trim()) return
    if (running && isSingleChat && onEnqueue) {
      onEnqueue(token, 'queue')
      return
    }
    if (!running) {
      onSend(token)
    }
  }

  async function handleAttachmentFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || uploadingAttachment) return
    setUploadingAttachment(true)
    setMediaError(null)
    try {
      const uploaded = await uploadAttachmentApi(file)
      setPendingAttachments(prev => [...prev, uploaded])
    } catch (err) {
      setMediaError((err as Error).message || '附件上传失败')
    } finally {
      setUploadingAttachment(false)
    }
  }

  function cleanupRecorderStream() {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current)
      recordTimerRef.current = null
    }
    mediaStreamRef.current?.getTracks().forEach(t => t.stop())
    mediaStreamRef.current = null
    mediaRecorderRef.current = null
    setRecordingActive(false)
    setRecordingSeconds(0)
  }

  async function startScreenRecording() {
    if (recordingActive) return
    setMediaError(null)
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === 'undefined') {
      setMediaError('当前浏览器不支持录屏接口，请使用现代 Chromium/Edge/Chrome 浏览器')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
      mediaStreamRef.current = stream
      recordChunksRef.current = []
      recordCancelledRef.current = false

      const preferredMime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(
        m => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m),
      )
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream)
      mediaRecorderRef.current = recorder

      recorder.ondataavailable = ev => {
        if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data)
      }
      recorder.onstop = () => {
        const cancelled = recordCancelledRef.current
        const mime = recorder.mimeType || 'video/webm'
        const chunks = [...recordChunksRef.current]
        recordChunksRef.current = []
        cleanupRecorderStream()
        if (cancelled || !chunks.length) return

        const blob = new Blob(chunks, { type: mime })
        setUploadingAttachment(true)
        void uploadAttachmentApi(blob, `screen-recording-${Date.now()}.webm`)
          .then(uploaded => {
            setPendingAttachments(prev => [...prev, uploaded])
          })
          .catch(err => {
            setMediaError((err as Error).message || '录屏上传失败')
          })
          .finally(() => {
            setUploadingAttachment(false)
          })
      }

      const vTrack = stream.getVideoTracks()[0]
      if (vTrack) {
        vTrack.addEventListener('ended', () => {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop()
          }
        })
      }

      recorder.start(250)
      setRecordingActive(true)
      setRecordingSeconds(0)
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds(s => s + 1)
      }, 1000)
    } catch (err) {
      cleanupRecorderStream()
      const msg = (err as Error)?.message || ''
      if ((err as Error)?.name !== 'AbortError' && (err as Error)?.name !== 'NotAllowedError') {
        setMediaError(msg || '无法启动录屏')
      }
    }
  }

  function stopScreenRecording(cancel = false) {
    recordCancelledRef.current = cancel
    const rec = mediaRecorderRef.current
    if (rec && rec.state !== 'inactive') {
      rec.stop()
    } else {
      cleanupRecorderStream()
    }
  }

  async function handleRecall(itemId: string) {
    if (!onRecallQueueItem) return
    const recalled = await onRecallQueueItem(itemId)
    if (!recalled) return
    const merged = [recalled, input.trim()].filter(Boolean).join('\n')
    fillTextAndFocus(merged, -1)
  }

  async function handleDiscardAll() {
    if (!onDiscardQueue) return
    const list = await onDiscardQueue()
    if (!list.length) return
    const merged = [...list, input.trim()].filter(Boolean).join('\n')
    fillTextAndFocus(merged, -1)
  }

  const hasQueuedItems = (queueState?.items.length ?? 0) > 0
  const hasDraftPayload = !!input.trim() || pendingAttachments.length > 0
  const showRunningQueueActions = !!(running && isSingleChat && onEnqueue && hasDraftPayload)
  const trimmedSlash = input.trim()
  const isSlashInput = !!isSingleChat && !running && /^\/[a-z0-9_-]*$/i.test(trimmedSlash)
  const slashQuery = isSlashInput ? trimmedSlash.slice(1).toLowerCase() : ''
  const showCompactHint = isSlashInput && (!slashQuery || 'compact'.startsWith(slashQuery))
  const showGoalHint = isSlashInput && (!slashQuery || 'goal'.startsWith(slashQuery))
  const matchingSkills = isSlashInput
    ? (availableSkills ?? []).filter(
        sk =>
          sk.enabled
          && (!slashQuery || sk.slug.toLowerCase().includes(slashQuery) || sk.name.toLowerCase().includes(slashQuery)),
      )
    : []
  const showSlashMenu = showCompactHint || showGoalHint || matchingSkills.length > 0
  const recMins = String(Math.floor(recordingSeconds / 60)).padStart(2, '0')
  const recSecs = String(recordingSeconds % 60).padStart(2, '0')

  function triggerCompactSlash() {
    if (running || disabled || compacting) return
    onSend('/compact')
    setHistoryIdx(-1)
    setInput('')
    if (textareaRef.current) textareaRef.current.style.height = ''
  }

  function triggerGoalSlash() {
    if (running || disabled) return
    fillTextAndFocus('/goal ', -1)
  }

  function triggerSkillSlash(sk: SkillRecord) {
    if (running || disabled) return
    fillTextAndFocus(`${sk.command} `, -1)
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className={studioTheme ? 'px-4 pb-4 pt-2 shrink-0 bg-[#121418]/90' : 'px-4 pb-4 pt-2 shrink-0 bg-[#0A0A0A]'}>
        {isSingleChat && hasQueuedItems && (
          <div className="max-w-[1200px] w-full mx-auto">
            <InstructionQueueBar
              queueState={queueState}
              onSteer={itemId => onSteerQueueItem?.(itemId)}
              onJump={itemId => onJumpQueueItem?.(itemId)}
              onRecall={itemId => { void handleRecall(itemId) }}
              onMove={(itemId, targetIndex) => onMoveQueueItem?.(itemId, targetIndex)}
              onResume={() => onResumeQueue?.()}
              onDiscard={() => { void handleDiscardAll() }}
            />
          </div>
        )}
        <AnimatePresence>
          {recordingActive && (
            <motion.div
              key="recording-bar"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.18, ease: STUDIO_POPOVER_EASE }}
              className="max-w-[1200px] w-full mx-auto mb-2"
            >
              <div
                data-screen-recording-bar="true"
                className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-[#1A1012] border border-[#EF4444]/40 text-[12px]"
              >
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#EF4444] animate-pulse" />
                  <span className="text-zinc-100 font-medium">正在录屏</span>
                  <span className="font-mono text-[#FCA5A5]">{recMins}:{recSecs}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-screen-record-stop="true"
                    onClick={() => stopScreenRecording(false)}
                    className="px-2.5 py-1 rounded-lg bg-[#8CC8FF]/20 border border-[#8CC8FF]/45 text-[#BCE0FF] hover:bg-[#8CC8FF]/30 text-[11px] font-medium cursor-pointer"
                  >
                    停止录制
                  </button>
                  <button
                    type="button"
                    data-screen-record-cancel="true"
                    onClick={() => stopScreenRecording(true)}
                    className="px-2.5 py-1 rounded-lg bg-[#161616] border border-[#262626] text-zinc-400 hover:text-zinc-200 text-[11px] cursor-pointer"
                  >
                    取消
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence>
          {mediaError && (
            <motion.div
              key="media-error"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.18 }}
              className="max-w-[1200px] w-full mx-auto mb-2 px-3 py-1.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 text-[11.5px] text-[#FCA5A5] flex items-center justify-between gap-2"
            >
              <span>{mediaError}</span>
              <button type="button" onClick={() => setMediaError(null)} className="text-zinc-400 hover:text-zinc-200 cursor-pointer">
                <X size={12} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence>
          {(pendingAttachments.length > 0 || uploadingAttachment) && (
            <motion.div
              key="pending-attachments"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.18, ease: STUDIO_POPOVER_EASE }}
              className="max-w-[1200px] w-full mx-auto mb-2 flex items-center gap-2 flex-wrap"
            >
              <AnimatePresence initial={false}>
                {pendingAttachments.map(att => (
                  <motion.div
                    key={att.id}
                    layout
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.88 }}
                    transition={STUDIO_SPRING}
                    data-pending-attachment={att.id}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] text-zinc-200 ${
                      studioTheme
                        ? 'bg-[#171E2B]/90 border border-[#8CC8FF]/20'
                        : 'bg-[#161616] border border-[#262626]'
                    }`}
                  >
                    {att.kind === 'video' ? (
                      <video src={att.url} className="w-12 h-8 rounded object-cover bg-black border border-white/10" muted playsInline />
                    ) : att.kind === 'image' ? (
                      <img src={att.url} alt={att.filename} className="w-8 h-8 rounded object-cover border border-white/10" />
                    ) : (
                      <FileText size={14} className={studioTheme ? 'text-[#8CC8FF]' : 'text-[#10B981]'} />
                    )}
                    <span className="max-w-[160px] truncate">{att.filename}</span>
                    <button
                      type="button"
                      onClick={() => setPendingAttachments(prev => prev.filter(p => p.id !== att.id))}
                      className="text-zinc-500 hover:text-[#EF4444] transition-colors cursor-pointer"
                      title="移除附件"
                    >
                      <X size={12} />
                    </button>
                  </motion.div>
                ))}
              </AnimatePresence>
              {uploadingAttachment && (
                <div className={`px-2.5 py-1.5 rounded-xl text-[11px] text-zinc-400 ${
                  studioTheme ? 'bg-[#171E2B]/90 border border-[#8CC8FF]/20' : 'bg-[#161616] border border-[#262626]'
                }`}>
                  正在上传多媒体附件…
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* 主输入卡片 */}
        <div
          data-studio-composer-card={studioTheme ? 'true' : undefined}
          style={studioTheme ? {
            background: 'linear-gradient(180deg, rgba(24, 30, 42, 0.96) 0%, rgba(18, 22, 31, 0.98) 100%)',
            boxShadow: '0 14px 36px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(188, 224, 255, 0.1)',
          } : undefined}
          className={studioTheme
            ? 'relative max-w-[1200px] w-full mx-auto px-4 pt-3.5 pb-2.5 rounded-[20px] border border-[#8CC8FF]/[0.16] focus-within:border-[#8CC8FF]/45 focus-within:shadow-[0_14px_40px_rgba(0,0,0,0.55),0_0_0_1px_rgba(140,200,255,0.14),0_0_26px_rgba(140,200,255,0.14)] backdrop-blur-xl transition-all duration-200'
            : 'relative max-w-[1200px] w-full mx-auto px-12 bg-[#161616] border border-[#262626] focus-within:border-zinc-600 rounded-2xl p-3 transition-colors'
          }
        >
          <AnimatePresence>
            {showSlashMenu && (
              <motion.div
                key="slash-menu"
                initial={{ opacity: 0, y: 8, scale: 0.97, filter: 'blur(4px)' }}
                animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
                exit={{ opacity: 0, y: 5, scale: 0.98, filter: 'blur(3px)' }}
                transition={{ duration: 0.18, ease: STUDIO_POPOVER_EASE }}
                className={`absolute ${studioTheme ? 'left-4' : 'left-12'} bottom-full mb-2 w-[360px] max-w-[90%] max-h-64 overflow-y-auto skybot-thin-scroll rounded-xl p-1.5 shadow-2xl z-50 flex flex-col gap-0.5 ${
                  studioTheme
                    ? 'bg-[#141923]/96 backdrop-blur-2xl border border-[#8CC8FF]/20'
                    : 'bg-[#161616] border border-[#262626]'
                }`}
              >
                <div className="px-2 py-1 text-[10.5px] text-zinc-400">斜杠指令与技能</div>
                {showCompactHint && (
                  <button
                    type="button"
                    data-slash-compact="true"
                    onMouseDown={e => { e.preventDefault(); triggerCompactSlash() }}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                      studioTheme ? 'hover:bg-[#8CC8FF]/[0.11]' : 'hover:bg-[#1f1f1f]'
                    }`}
                  >
                    <span className={`font-mono text-[12px] ${studioTheme ? 'text-[#8CC8FF]' : 'text-[#10B981]'}`}>/compact</span>
                    <span className="text-[11px] text-zinc-400 truncate">压缩历史上下文并释放 token</span>
                  </button>
                )}
                {showGoalHint && (
                  <button
                    type="button"
                    data-slash-goal="true"
                    onMouseDown={e => { e.preventDefault(); triggerGoalSlash() }}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                      studioTheme ? 'hover:bg-[#8CC8FF]/[0.11]' : 'hover:bg-[#1f1f1f]'
                    }`}
                  >
                    <span className={`font-mono text-[12px] ${studioTheme ? 'text-[#8CC8FF]' : 'text-[#10B981]'}`}>/goal</span>
                    <span className="text-[11px] text-zinc-400 truncate">开启目标空间与只读活规格</span>
                  </button>
                )}
                {matchingSkills.map(sk => (
                  <button
                    key={sk.id}
                    type="button"
                    data-slash-skill-item={sk.slug}
                    onMouseDown={e => { e.preventDefault(); triggerSkillSlash(sk) }}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                      studioTheme ? 'hover:bg-[#8CC8FF]/[0.11]' : 'hover:bg-[#1f1f1f]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={`font-mono text-[12px] shrink-0 ${studioTheme ? 'text-[#8CC8FF]' : 'text-[#10B981]'}`}>{sk.command}</span>
                      {sk.is_meta && (
                        <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-[#8CC8FF]/15 text-[#BCE0FF] shrink-0">
                          内置
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-zinc-400 truncate">{sk.description || sk.name}</span>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {(mentionCandidates.length > 0 || mentionFileCandidates.length > 0) && (
              <motion.div
                key="mention-menu"
                initial={{ opacity: 0, y: 8, scale: 0.97, filter: 'blur(4px)' }}
                animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
                exit={{ opacity: 0, y: 5, scale: 0.98, filter: 'blur(3px)' }}
                transition={{ duration: 0.18, ease: STUDIO_POPOVER_EASE }}
                className={`absolute ${studioTheme ? 'left-4' : 'left-12'} bottom-full mb-2 w-80 max-w-[90%] max-h-64 overflow-y-auto skybot-thin-scroll rounded-xl p-1.5 shadow-2xl z-50 flex flex-col gap-0.5 ${
                  studioTheme
                    ? 'bg-[#141923]/96 backdrop-blur-2xl border border-[#8CC8FF]/20'
                    : 'bg-[#161616] border border-[#262626]'
                }`}
              >
                {mentionCandidates.length > 0 && (
                  <>
                    <div className="px-2 py-1 text-[10.5px] text-zinc-400">选择要 @ 唤醒的 Bot</div>
                    {mentionCandidates.map(b => (
                      <button
                        key={b.id}
                        type="button"
                        onMouseDown={e => { e.preventDefault(); insertMention(b) }}
                        className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-colors ${
                          studioTheme ? 'hover:bg-[#8CC8FF]/[0.11]' : 'hover:bg-[#1f1f1f]'
                        }`}
                      >
                        <DotAvatar color={b.color} size={18} />
                        <span className="text-[12px] text-zinc-200 truncate">{b.name}</span>
                        <span className="text-[11px] text-zinc-500 ml-auto truncate">{b.role}</span>
                      </button>
                    ))}
                  </>
                )}
                {mentionFileCandidates.length > 0 && (
                  <>
                    <div className="px-2 py-1 text-[10.5px] text-zinc-400">项目工作区文件（@引用）</div>
                    {mentionFileCandidates.map(fp => (
                      <button
                        key={fp}
                        type="button"
                        data-mention-file-item={fp}
                        onMouseDown={e => { e.preventDefault(); insertFileMention(fp) }}
                        className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-colors ${
                          studioTheme ? 'hover:bg-[#8CC8FF]/[0.11]' : 'hover:bg-[#1f1f1f]'
                        }`}
                      >
                        <FileCode size={13} className="text-[#8CC8FF] shrink-0" />
                        <span className="text-[11.5px] font-mono text-zinc-200 truncate">{fp}</span>
                      </button>
                    ))}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          <textarea
            ref={textareaRef}
            value={input}
            onChange={e => { setHistoryIdx(-1); setInput(e.target.value); autoGrow() }}
            onKeyDown={e => {
              if (e.key === 'Escape' && isSingleChat && running && !input.trim() && queueState?.items.length && onJumpQueueItem) {
                e.preventDefault()
                onJumpQueueItem(queueState.items[0].id)
                return
              }
              if (
                e.key === 'ArrowUp'
                && isSingleChat
                && mentionCandidates.length === 0
                && mentionFileCandidates.length === 0
                && sentHistory
                && sentHistory.length > 0
                && (historyIdx >= 0 || (!input && (e.currentTarget.selectionStart ?? 0) === 0))
              ) {
                e.preventDefault()
                const nextIdx = historyIdx < 0 ? sentHistory.length - 1 : Math.max(0, historyIdx - 1)
                fillTextAndFocus(sentHistory[nextIdx] ?? '', nextIdx)
                return
              }
              if (e.key === 'ArrowDown' && isSingleChat && historyIdx >= 0 && sentHistory) {
                e.preventDefault()
                if (historyIdx + 1 >= sentHistory.length) {
                  fillTextAndFocus('', -1)
                } else {
                  const nextIdx = historyIdx + 1
                  fillTextAndFocus(sentHistory[nextIdx] ?? '', nextIdx)
                }
                return
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                if ((mentionCandidates.length > 0 || mentionFileCandidates.length > 0) && mentionQuery !== null) {
                  e.preventDefault()
                  if (mentionCandidates.length > 0) insertMention(mentionCandidates[0])
                  else if (mentionFileCandidates.length > 0) insertFileMention(mentionFileCandidates[0])
                  return
                }
                if (running && isSingleChat && onEnqueue) {
                  e.preventDefault()
                  submitQueue(e.ctrlKey || e.metaKey || e.altKey ? 'steer' : 'queue')
                  return
                }
                e.preventDefault(); send()
              }
            }}
            rows={1}
            disabled={disabled}
            placeholder={placeholder ?? (studioTheme ? '输入工程指令，@ 引用代码文件或成员，/ 呼出斜杠技能…' : '随心输入，@ 提及 Bot 或文件，/ 呼出指令')}
            aria-label="消息输入框"
            className="bg-transparent resize-none outline-none w-full min-h-[42px] max-h-[160px] text-[13.5px] text-[#E8ECF4] placeholder:text-[#7C8599] leading-relaxed"
          />
          <input
            ref={attachFileInputRef}
            type="file"
            onChange={e => { void handleAttachmentFileChange(e) }}
            className="hidden"
          />

          {/* 底部精密工具栏 */}
          <div className={`mt-2 flex items-center justify-between gap-2 ${
            studioTheme ? 'pt-2 border-t border-[#8CC8FF]/[0.09]' : ''
          }`}>
            <div className="flex items-center gap-1.5 relative">
              {!hideEmoji && (
                <>
                  <EmojiPicker
                    open={emojiOpen}
                    onClose={() => setEmojiOpen(false)}
                    onSendSticker={sendQuickMediaToken}
                    onInsertEmoji={insertTextAtCursor}
                    onSendCustomEmoji={(item: CustomEmojiItem) => sendQuickMediaToken(`[emoji_img:${item.url}|${item.label}]`)}
                  />
                  <button
                    type="button"
                    data-emoji-trigger="true"
                    onClick={() => setEmojiOpen(o => !o)}
                    title="表情与奶龙贴纸"
                    aria-label="打开表情面板"
                    className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                      emojiOpen ? 'bg-[#10B981]/15 text-[#10B981]' : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#222222]'
                    }`}
                  >
                    <Smile size={16} strokeWidth={1.75} />
                  </button>
                </>
              )}
              <PlusMenu
                recordingActive={recordingActive}
                studioTheme={studioTheme}
                onUploadFile={() => attachFileInputRef.current?.click()}
                onStartScreenRecord={() => { void startScreenRecording() }}
                onInsertSnippet={insertTextAtCursor}
              />
              <PermButton
                value={permissionMode}
                onChange={onPermissionModeChange}
                studioTheme={studioTheme}
              />
              {running && isSingleChat && !hasDraftPayload && (
                <span className="hidden md:inline-block ml-1 text-[11px] text-zinc-500">
                  可直接输入排队 · Enter 排队 · Ctrl+Enter 引导{hasQueuedItems ? ' · Esc 插队' : ''}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <ModelSelector
                isSingleChat={isSingleChat}
                studioTheme={studioTheme}
                liveModels={liveModels}
                globalApiModels={globalApiModels}
                localAgents={localAgents}
                defaultCliAgent={defaultCliAgent}
                botCliAgent={botCliAgent}
                botProvider={botProvider}
                providerUnconfigured={providerUnconfigured}
                selectedModel={selectedModel}
                sessionOverride={sessionOverride}
                onModelChange={onModelChange}
                onSessionOverrideChange={onSessionOverrideChange}
                onResetSessionOverride={onResetSessionOverride}
                onOpenModelSettings={onOpenModelSettings}
                loading={modelsLoading}
                error={modelsError}
                onRetry={onRetryModels}
              />
              <ContextBattery
                used={ctxUsed}
                contextMetrics={contextMetrics}
                compacting={compacting}
                studioTheme={studioTheme}
                onCompress={onCompress}
                onClear={onClear}
              />
              {showRunningQueueActions ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-composer-steer="true"
                    onClick={() => submitQueue('steer')}
                    title="不中断当前轮，作为下一步引导上下文注入 (Ctrl+Enter)"
                    className="h-7 px-2 rounded-lg bg-[#8CC8FF]/12 border border-[#8CC8FF]/35 text-[11px] text-[#BCE0FF] hover:bg-[#8CC8FF]/20 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <CornerDownRight size={11} />
                    <span>引导</span>
                  </button>
                  <button
                    type="button"
                    data-composer-jump="true"
                    onClick={() => submitQueue('jump')}
                    title="立即中断当前轮次并优先执行本条"
                    className="h-7 px-2 rounded-lg bg-[#18140C] border border-[#F4A261]/40 text-[11px] text-[#F4A261] hover:bg-[#F4A261]/15 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Zap size={11} />
                    <span>插队</span>
                  </button>
                  <button
                    type="button"
                    data-composer-stop="true"
                    onClick={onStop}
                    title="停止当前生成"
                    className="h-7 px-2 rounded-lg bg-[#1A140B] border border-[#F4A261]/45 text-[11px] text-[#F4A261] hover:bg-[#F4A261]/15 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Square size={10} fill="currentColor" />
                    <span>停止</span>
                  </button>
                  <SendKeycap hasInput={hasDraftPayload} running={false} studioTheme={studioTheme} onSend={() => submitQueue('queue')} onStop={onStop} />
                </div>
              ) : (
                <SendKeycap hasInput={hasDraftPayload} running={running} studioTheme={studioTheme} onSend={send} onStop={onStop} />
              )}
            </div>
          </div>

        {/* B2-2：Git Worktree 并行隔离开关与检出选择器（仅绑定 Git 项目单聊显示） */}
        {isSingleChat && projectIsGitRepo && (
          <div
            data-worktree-bar="true"
            className="mt-2 pt-2 border-t border-[#222226] flex items-center justify-between gap-2 flex-wrap text-[11px]"
          >
            {boundWorktreePath ? (
              <div className="inline-flex items-center gap-1.5 text-[#10B981] min-w-0">
                <GitBranch size={12} className="shrink-0" />
                <span className="font-medium shrink-0">Worktree 已锁定</span>
                <span className="font-mono text-zinc-300 truncate" title={boundWorktreePath}>
                  {boundWorktreeBranch || boundWorktreePath}
                </span>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    data-worktree-toggle="true"
                    onClick={() => {
                      const isWt = worktreeChoice?.mode && worktreeChoice.mode !== 'main'
                      onWorktreeChoiceChange?.(isWt ? { mode: 'main' } : { mode: 'new', branch: worktreeChoice?.branch ?? '' })
                    }}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border transition-colors cursor-pointer ${
                      worktreeChoice?.mode && worktreeChoice.mode !== 'main'
                        ? 'bg-[#10B981]/15 border-[#10B981]/45 text-[#34D399]'
                        : 'bg-[#111114] border-[#262626] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <GitBranch size={11} />
                    <span>worktree</span>
                  </button>

                  <select
                    data-worktree-select="true"
                    value={
                      worktreeChoice?.mode === 'new'
                        ? 'new'
                        : worktreeChoice?.mode === 'existing' && worktreeChoice.path
                          ? `existing:${worktreeChoice.path}`
                          : 'main'
                    }
                    onChange={e => {
                      const val = e.target.value
                      if (val === 'main') {
                        onWorktreeChoiceChange?.({ mode: 'main' })
                      } else if (val === 'new') {
                        onWorktreeChoiceChange?.({ mode: 'new', branch: worktreeChoice?.branch ?? '' })
                      } else if (val.startsWith('existing:')) {
                        const wtPath = val.slice('existing:'.length)
                        const matched = worktrees?.find(w => w.path === wtPath)
                        onWorktreeChoiceChange?.({
                          mode: 'existing',
                          path: wtPath,
                          branch: matched?.branch ?? null,
                        })
                      }
                    }}
                    className="h-6 px-2 rounded-md bg-[#0E0E11] border border-[#262626] text-[11px] text-zinc-300 outline-none focus:border-[#10B981]/50"
                  >
                    <option value="main">主仓库 (main)</option>
                    {(worktrees ?? []).filter(w => !w.is_main).map(w => (
                      <option key={w.path} value={`existing:${w.path}`}>
                        已有 worktree：{w.branch || w.path}
                      </option>
                    ))}
                    <option value="new">新建隔离 worktree（首条消息自动检出）</option>
                  </select>

                  {worktreeChoice?.mode === 'new' && (
                    <input
                      value={worktreeChoice.branch ?? ''}
                      onChange={e => onWorktreeChoiceChange?.({ mode: 'new', branch: e.target.value })}
                      placeholder="分支名（留空自动生成）"
                      className="h-6 w-40 px-2 rounded-md bg-[#0E0E11] border border-[#262626] text-[11px] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/50"
                    />
                  )}
                </div>

                <span className="text-[10.5px] text-zinc-500">
                  {worktreeChoice?.mode === 'new'
                    ? '发首条消息时独立拉出分支目录，不干扰主分支'
                    : worktreeChoice?.mode === 'existing'
                      ? '复用已有 worktree 目录运行工具'
                      : '在主仓库目录运行'}
                </span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
    </MotionConfig>
  )
}
