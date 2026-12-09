import { useEffect, useRef, useState } from 'react'
import {
  Plus, Paperclip, FileCode, BookOpen, Wrench,
  Anchor, Compass, Sailboat, ChevronDown, Search, Check, RotateCcw,
  CornerDownRight, Zap, Square, GitBranch,
} from 'lucide-react'
import type {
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
  WorktreeItem,
} from '../../types/api'
import { postModelFeedback } from '../../api/skybotApi'
import type { TeamBot } from './chatData'
import { DotAvatar } from './StatusIsland'
import { InstructionQueueBar } from './InstructionQueueBar'

// ── 权限航海图标（与后端 permission_mode 一一对应） ──────────────────────
const PERM_TIERS = [
  { id: 'ask' as PermissionMode,          Icon: Anchor,   color: 'text-zinc-300',  label: '手动审批', desc: '每次询问' },
  { id: 'accept_edits' as PermissionMode, Icon: Compass,  color: 'text-[#10B981]', label: '智能护航', desc: '高危询问' },
  { id: 'full_access' as PermissionMode,  Icon: Sailboat, color: 'text-[#F59E0B]', label: '全权放行', desc: '自动执行' },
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

// ── B2-3：真实上下文占用进度条 + 悬停缓存命中率气泡 + 一键压缩对话 ───────────────
function ContextBattery({ used, contextMetrics, compacting = false, onCompress, onClear }: {
  used: number      // 0~1
  contextMetrics?: SessionContextMetrics
  compacting?: boolean
  onCompress: () => void
  onClear: () => void
}) {
  const [open, setOpen] = useState(false)
  const [hoverOpen, setHoverOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const hoverTimerRef = useRef<number | null>(null)

  const usedTokens = contextMetrics?.usedTokens ?? Math.round(used * 128_000)
  const limitTokens = Math.max(1, contextMetrics?.limitTokens ?? 128_000)
  const usedRatio = Math.min(1, Math.max(0, usedTokens / limitTokens))
  const usedPct = usedTokens > 0 && usedRatio * 100 < 1 ? 1 : Math.round(usedRatio * 100)
  const color = usedPct < 60 ? '#10B981' : usedPct < 85 ? '#F59E0B' : '#EF4444'
  const barWidthPct = usedTokens > 0 ? Math.max(4, Math.min(100, usedRatio * 100)) : 0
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
      <button
        type="button"
        data-context-battery="true"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="true"
        aria-expanded={popoverOpen}
        title={`上下文已用 ${usedPct}%（${formatCompactTokenCount(usedTokens)} / ${formatCompactTokenCount(limitTokens)}）`}
        className="flex items-center gap-1.5 rounded-lg px-1.5 py-1 hover:bg-[#222222] transition-colors cursor-pointer"
      >
        <div className="w-12 h-1.5 bg-[#262626] rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${pulse ? 'animate-pulse' : ''}`}
            style={{ width: `${barWidthPct}%`, backgroundColor: color }}
          />
        </div>
        <span className="text-[11px] font-mono tabular-nums" style={{ color }}>
          {compacting ? '压缩…' : `${usedPct}%`}
        </span>
      </button>

      {popoverOpen && (
        <div
          data-context-popover="true"
          className="absolute bottom-9 right-0 w-64 bg-[#161616] border border-[#262626] rounded-xl px-3 py-2.5 shadow-2xl z-50 flex flex-col gap-2.5"
        >
          <div className="flex items-center justify-between text-[12px] text-zinc-200">
            <span>
              上下文占用 <span style={{ color }} className="font-semibold font-mono">{usedPct}%</span>
            </span>
            <span className="text-[10.5px] font-mono text-zinc-400">
              {formatCompactTokenCount(usedTokens)} / {formatCompactTokenCount(limitTokens)}
            </span>
          </div>

          <div className="h-1.5 bg-[#262626] rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${barWidthPct}%`, backgroundColor: color }}
            />
          </div>

          <div className="rounded-lg bg-[#101012] border border-[#262626] px-2.5 py-2 flex flex-col gap-1.5 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-zinc-400">缓存命中率</span>
              <span className="font-mono font-medium text-[#10B981]">
                {cacheHitRate}%{contextMetrics?.isEstimated ? '（估算）' : ''}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1 text-[10px] font-mono text-zinc-400">
              <div className="rounded bg-[#161616] px-1.5 py-1 flex flex-col">
                <span className="text-zinc-500">读</span>
                <span className="text-zinc-200">{formatCompactTokenCount(cacheRead)}</span>
              </div>
              <div className="rounded bg-[#161616] px-1.5 py-1 flex flex-col">
                <span className="text-zinc-500">写</span>
                <span className="text-zinc-200">{formatCompactTokenCount(cacheWrite)}</span>
              </div>
              <div className="rounded bg-[#161616] px-1.5 py-1 flex flex-col">
                <span className="text-zinc-500">未缓存</span>
                <span className="text-zinc-200">{formatCompactTokenCount(uncachedInput)}</span>
              </div>
            </div>
          </div>

          <div className="flex gap-2 pt-0.5">
            <button
              type="button"
              data-context-compact-btn="true"
              disabled={compacting}
              onClick={doCompress}
              className="flex-1 h-7 rounded-lg text-[11px] bg-[#10B981]/15 border border-[#10B981]/40 text-[#6EE7B7] hover:bg-[#10B981]/25 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {compacting ? '压缩中…' : '压缩对话'}
            </button>
            <button
              type="button"
              onClick={doClear}
              className="flex-1 h-7 rounded-lg text-[11px] bg-[#1f1f1f] border border-[#262626] text-zinc-300 hover:border-zinc-500 hover:text-zinc-100 transition-colors cursor-pointer"
            >
              清空会话
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── 模型选择器（L3 单会话额度来源覆盖 + 后端真实模型 + 支持推理时展示思考强度）────
function ModelSelector({
  isSingleChat = false,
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
    if (open) document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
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
      <button type="button" onClick={() => { setOpen(o => !o); setQuery('') }} aria-expanded={open}
        className="h-8 px-2.5 rounded-lg hover:bg-[#222222] text-xs text-zinc-300 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer">
        {hasChannelOverride && (
          <span
            title="当前会话临时覆盖，仅从下一条消息生效"
            className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
              effectiveChannel === 'local_cli'
                ? 'bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30'
                : 'bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30'
            }`}
          >
            {effectiveChannel === 'local_cli' ? '订阅' : 'API'}
          </span>
        )}
        <span className="truncate max-w-[180px]">
          {supportsReasoning ? `${curLabel} · ${curThink.label}` : curLabel}
        </span>
        <ChevronDown size={13} strokeWidth={1.75} className={`text-zinc-500 shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute bottom-10 right-0 w-80 bg-[#141619] border border-[#26292E] rounded-xl overflow-hidden shadow-2xl z-50">
          {/* L3 单会话临时覆盖：额度来源 */}
          {isSingleChat && (
            <div className="px-3 py-2.5 border-b border-[#22252A] bg-[#101215] flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-zinc-400">额度来源（本会话）</span>
                {hasChannelOverride && onResetSessionOverride && (
                  <button
                    type="button"
                    onClick={() => { onResetSessionOverride() }}
                    className="inline-flex items-center gap-1 text-[11px] text-[#10B981] hover:text-[#34D399] cursor-pointer"
                  >
                    <RotateCcw size={10} />
                    <span>恢复默认</span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#0A0A0A] border border-[#22252A]">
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
                      className={`py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#1F242B] text-zinc-100 border border-[#10B981]/40'
                          : 'text-zinc-500 hover:text-zinc-300'
                      }`}
                    >
                      {tab.label}
                    </button>
                  )
                })}
              </div>

              {effectiveChannel === 'local_cli' && (
                <div className="flex items-center gap-1 flex-wrap">
                  {readyCliAgents.length === 0 ? (
                    <div className="w-full flex items-center justify-between text-[11px] text-[#F59E0B]">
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
                            ? 'bg-[#10B981]/15 border-[#10B981]/50 text-[#10B981]'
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
          <div className="flex items-center gap-2 px-3 py-2 border-b border-[#22252A]">
            <Search size={13} className="text-zinc-500 shrink-0" />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="搜索模型..."
              autoFocus
              className="flex-1 min-w-0 bg-transparent text-[12.5px] text-zinc-100 placeholder:text-zinc-500 outline-none"
            />
          </div>

          {/* 模型列表（可滚动 + 勾选标记） */}
          <div className="p-1.5 max-h-[220px] overflow-y-auto flex flex-col gap-0.5">
            {!q && (
              <button type="button"
                onClick={() => pickModel(null)}
                className={`flex items-center justify-between px-2.5 py-2 rounded-lg text-[12.5px] transition-colors cursor-pointer ${activeModelId === null ? 'bg-[#22262C] text-zinc-100 font-medium' : 'text-zinc-300 hover:bg-white/[0.04]'}`}>
                <span>Auto（跟随当前通道默认）</span>
                {activeModelId === null && <Check size={13} className="text-[#10B981] shrink-0" />}
              </button>
            )}

            {loading && !sessionOverride?.channel && (
              <div role="status" className="px-2.5 py-2 text-[12px] text-zinc-500">加载模型中…</div>
            )}
            {error && !loading && !sessionOverride?.channel && (
              <button type="button" onClick={() => { onRetry?.() }}
                className="px-2.5 py-2 text-[12px] text-[#F59E0B] hover:bg-white/[0.04] rounded-lg transition-colors text-left cursor-pointer">
                模型加载失败（点击重试）
              </button>
            )}
            {!loading && !error && providerUnconfigured && !sessionOverride?.channel && (
              <div className="px-2.5 py-2 text-[11.5px] text-[#F59E0B] leading-relaxed">
                当前 Bot 绑定了 {botProvider}，暂未检测到可用模型（请在右侧「Bot 设置 → 智能体和模型」绑定本地代理或切换厂商）。
              </div>
            )}
            {filteredModels.map(m => (
              <button key={m.id} type="button"
                onClick={() => pickModel(m.id)}
                className={`flex items-center justify-between px-2.5 py-2 rounded-lg text-[12.5px] transition-colors cursor-pointer ${m.id === activeModelId ? 'bg-[#22262C] text-zinc-100 font-medium' : 'text-zinc-300 hover:bg-white/[0.04]'}`}>
                <span className="truncate">{m.label}</span>
                {m.id === activeModelId && <Check size={13} className="text-[#10B981] shrink-0" />}
              </button>
            ))}
            {q && filteredModels.length === 0 && (
              <div className="px-2.5 py-3 text-center text-[11.5px] text-zinc-500">没有匹配的模型</div>
            )}
          </div>

          {/* 推理强度滑块（仅当当前模型/代理支持推理强度时显示） */}
          {supportsReasoning && (
            <div className="border-t border-[#22252A] px-3 py-2.5 flex items-center gap-3">
              <span className="text-[12px] text-zinc-300 w-9 shrink-0 font-medium">{curThink.label}</span>
              <div className="relative flex-1 h-5 rounded-full bg-[#15281C] border border-[#1E3A28] flex items-center px-1.5">
                <div
                  className="absolute left-0 top-0 bottom-0 rounded-full bg-[#22863A]/85 transition-all"
                  style={{ width: `${(thinkIdx / (THINK_LEVELS.length - 1)) * 100}%`, minWidth: 16 }}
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
                          ? 'w-4 h-4 bg-white shadow'
                          : 'w-1.5 h-1.5 bg-[#4ADE80]/55 hover:bg-white/80'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {isSingleChat && (
            <div className="border-t border-[#22252A] bg-[#101215] px-3 py-1.5 text-[10.5px] text-zinc-500 flex items-center justify-between">
              <span>仅对下一条消息生效 · 互不自动回落</span>
              {onOpenModelSettings && (
                <button
                  type="button"
                  onClick={() => { setOpen(false); onOpenModelSettings() }}
                  className="text-[#10B981] hover:underline cursor-pointer"
                >
                  额度设置
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── 权限按钮 ─────────────────────────────────────────────────────────────
function PermButton({
  value,
  onChange,
}: {
  value: PermissionMode
  onChange: (mode: PermissionMode) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    if (open) document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const cur = PERM_TIERS.find(t => t.id === value) ?? PERM_TIERS[1]
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)}
        title={`${cur.label} · ${cur.desc}`}
        aria-label={`${cur.label} · ${cur.desc}`}
        className={`w-8 h-8 rounded-lg hover:bg-[#222222] flex items-center justify-center transition-colors ${cur.color}`}>
        <cur.Icon size={15} strokeWidth={1.75} />
      </button>
      {open && (
        <div className="absolute bottom-10 left-0 w-44 bg-[#161616] border border-[#262626] rounded-xl p-1.5 shadow-2xl z-50 flex flex-col gap-0.5">
          {PERM_TIERS.map(t => (
            <button key={t.id} type="button"
              onClick={() => { onChange(t.id); setOpen(false) }}
              className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[12px] transition-colors ${t.id === cur.id ? 'bg-[#1f1f1f]' : 'hover:bg-[#1f1f1f]'}`}>
              <t.Icon size={14} strokeWidth={1.75} className={t.color} />
              <span className={t.color}>{t.label}</span>
              <span className="text-zinc-600 text-[11px]">{t.desc}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ── 附加菜单 ─────────────────────────────────────────────────────────────
function PlusMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    if (open) document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const items = [
    { Icon: Paperclip, label: '上传文件/图片' },
    { Icon: FileCode,  label: '引用项目文件' },
    { Icon: BookOpen,  label: '挂载知识库'    },
    { Icon: Wrench,    label: '临时工具/剪贴板' },
  ]
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)}
        className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#222222] flex items-center justify-center transition-colors">
        <Plus size={16} strokeWidth={1.75} />
      </button>
      {open && (
        <div className="absolute bottom-10 left-0 w-44 bg-[#161616] border border-[#262626] rounded-xl p-1.5 shadow-2xl z-50 flex flex-col gap-0.5">
          {items.map(({ Icon, label }) => (
            <button key={label} type="button"
              onClick={() => { console.log('[placeholder]', label); setOpen(false) }}
              className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1f1f1f] transition-colors">
              <Icon size={14} strokeWidth={1.75} className="text-zinc-500" />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// 4 色循环色表（每 3s 一次完整呼吸，12s 转一圈）
const BREATH_COLORS = ['#2DD4BF', '#A855F7', '#EC4899', '#F59E0B'] as const

// ── 3D 俯视等高线霓虹机械键帽发送按钮 ─────────────────────────────────────
function SendKeycap({ hasInput, running, onSend, onStop }: {
  hasInput: boolean; running: boolean; onSend: () => void; onStop: () => void
}) {
  const [colorIdx, setColorIdx] = useState(0)
  const [pressing, setPressing] = useState(false)

  // 12s / 4色 = 每 3s 换一次，在暗谷切换（每 3000ms）
  useEffect(() => {
    const t = setInterval(() => setColorIdx(i => (i + 1) % 4), 3000)
    return () => clearInterval(t)
  }, [])

  const c = BREATH_COLORS[colorIdx]
  const active = hasInput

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
  liveModels, globalApiModels, localAgents, defaultCliAgent, botCliAgent,
  botProvider, providerUnconfigured, selectedModel, sessionOverride,
  onModelChange, onSessionOverrideChange, onResetSessionOverride, onOpenModelSettings,
  modelsLoading, modelsError, onRetryModels,
  permissionMode, onPermissionModeChange,
  mentionBots, placeholder, draftRequest,
  queueState, sentHistory,
  onEnqueue, onSteerQueueItem, onJumpQueueItem, onRecallQueueItem, onMoveQueueItem, onResumeQueue, onDiscardQueue,
  projectIsGitRepo, boundWorktreeBranch, boundWorktreePath, worktrees, worktreeChoice, onWorktreeChoiceChange,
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
  placeholder?: string
  draftRequest?: { id: number; text: string } | null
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
  onSend: (text: string) => void
  onStop: () => void
}) {
  const [input, setInput] = useState('')
  const [historyIdx, setHistoryIdx] = useState<number>(-1)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const lastDraftIdRef = useRef(0)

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

  // P2：输入末尾为 @xxx 时弹出群成员候选列表
  const mentionMatch = mentionBots?.length ? input.match(/(?:^|\s)@([^\s@]*)$/) : null
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null
  const mentionCandidates = mentionQuery !== null && mentionBots
    ? mentionBots.filter(b =>
        b.name.toLowerCase().includes(mentionQuery) || b.id.toLowerCase().includes(mentionQuery)
      )
    : []

  function insertMention(bot: TeamBot) {
    setHistoryIdx(-1)
    setInput(prev => prev.replace(/@[^\s@]*$/, `@${bot.name} `))
    textareaRef.current?.focus()
  }

  function autoGrow() {
    const el = textareaRef.current; if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 160) + 'px'
  }

  function send() {
    if (running || disabled || !input.trim()) return
    onSend(input.trim())
    setHistoryIdx(-1)
    setInput('')
    if (textareaRef.current) textareaRef.current.style.height = ''
  }

  function submitQueue(mode: QueueMode) {
    const trimmed = input.trim()
    if (!trimmed || disabled || !onEnqueue) return
    onEnqueue(trimmed, mode)
    setHistoryIdx(-1)
    setInput('')
    if (textareaRef.current) textareaRef.current.style.height = ''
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
  const showRunningQueueActions = !!(running && isSingleChat && onEnqueue && input.trim())
  const showCompactHint = !!isSingleChat && !running && /^\/(c(o(m(p(a(c(t)?)?)?)?)?)?)?$/i.test(input.trim())

  function triggerCompactSlash() {
    if (running || disabled || compacting) return
    onSend('/compact')
    setHistoryIdx(-1)
    setInput('')
    if (textareaRef.current) textareaRef.current.style.height = ''
  }

  return (
    <div className="px-4 pb-4 pt-2 shrink-0 bg-[#0A0A0A]">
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
      <div className="relative max-w-[1200px] w-full mx-auto px-12 bg-[#161616] border border-[#262626] focus-within:border-zinc-600 rounded-2xl p-3 transition-colors">
        {showCompactHint && (
          <div className="absolute left-12 bottom-full mb-2 w-72 bg-[#161616] border border-[#262626] rounded-xl p-1.5 shadow-2xl z-50 flex flex-col gap-0.5">
            <div className="px-2 py-1 text-[10.5px] text-zinc-500">斜杠指令</div>
            <button
              type="button"
              data-slash-compact="true"
              onMouseDown={e => { e.preventDefault(); triggerCompactSlash() }}
              className="flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-[#1f1f1f] text-left transition-colors cursor-pointer"
            >
              <span className="font-mono text-[12px] text-[#10B981]">/compact</span>
              <span className="text-[11px] text-zinc-400">压缩历史上下文并释放 token</span>
            </button>
          </div>
        )}
        {mentionCandidates.length > 0 && (
          <div className="absolute left-12 bottom-full mb-2 w-60 bg-[#161616] border border-[#262626] rounded-xl p-1.5 shadow-2xl z-50 flex flex-col gap-0.5">
            <div className="px-2 py-1 text-[10.5px] text-zinc-500">选择要 @ 唤醒的 Bot</div>
            {mentionCandidates.map(b => (
              <button
                key={b.id}
                type="button"
                onMouseDown={e => { e.preventDefault(); insertMention(b) }}
                className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-[#1f1f1f] text-left transition-colors"
              >
                <DotAvatar color={b.color} size={18} />
                <span className="text-[12px] text-zinc-200 truncate">{b.name}</span>
                <span className="text-[11px] text-zinc-500 ml-auto truncate">{b.role}</span>
              </button>
            ))}
          </div>
        )}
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
              if (mentionCandidates.length > 0 && mentionQuery !== null) {
                e.preventDefault()
                insertMention(mentionCandidates[0])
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
          placeholder={placeholder ?? '随心输入，@ 提及 Bot 或文件，/ 呼出指令'}
          aria-label="消息输入框"
          className="bg-transparent resize-none outline-none w-full min-h-[44px] max-h-[160px] text-[14px] text-zinc-100 placeholder:text-zinc-500 leading-relaxed"
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <PlusMenu />
            <PermButton value={permissionMode} onChange={onPermissionModeChange} />
            {running && isSingleChat && !input.trim() && (
              <span className="hidden md:inline-block ml-1 text-[11px] text-zinc-500">
                可直接输入排队 · Enter 排队 · Ctrl+Enter 引导{hasQueuedItems ? ' · Esc 插队' : ''}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <ModelSelector
              isSingleChat={isSingleChat}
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
                  className="h-7 px-2 rounded-lg bg-[#0E1814] border border-[#10B981]/40 text-[11px] text-[#34D399] hover:bg-[#10B981]/15 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <CornerDownRight size={11} />
                  <span>引导</span>
                </button>
                <button
                  type="button"
                  data-composer-jump="true"
                  onClick={() => submitQueue('jump')}
                  title="立即中断当前轮次并优先执行本条"
                  className="h-7 px-2 rounded-lg bg-[#18140C] border border-[#F59E0B]/40 text-[11px] text-[#F59E0B] hover:bg-[#F59E0B]/15 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Zap size={11} />
                  <span>插队</span>
                </button>
                <button
                  type="button"
                  data-composer-stop="true"
                  onClick={onStop}
                  title="停止当前生成"
                  className="h-7 px-2 rounded-lg bg-[#1A140B] border border-[#F59E0B]/45 text-[11px] text-[#F59E0B] hover:bg-[#F59E0B]/15 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Square size={10} fill="currentColor" />
                  <span>停止</span>
                </button>
                <SendKeycap hasInput={!!input.trim()} running={false} onSend={() => submitQueue('queue')} onStop={onStop} />
              </div>
            ) : (
              <SendKeycap hasInput={!!input.trim()} running={running} onSend={send} onStop={onStop} />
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
  )
}
