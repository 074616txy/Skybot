import { useEffect, useRef, useState } from 'react'
import {
  Plus, Paperclip, FileCode, BookOpen, Wrench,
  Anchor, Compass, Sailboat, ChevronDown, Square, Search, Check,
} from 'lucide-react'
import type { ModelItem, PermissionMode } from '../../types/api'
import type { TeamBot } from './chatData'
import { DotAvatar } from './StatusIsland'

// ── 权限航海图标（与后端 permission_mode 一一对应） ──────────────────────
const PERM_TIERS = [
  { id: 'ask' as PermissionMode,          Icon: Anchor,   color: 'text-zinc-300',  label: '手动审批', desc: '每次询问' },
  { id: 'accept_edits' as PermissionMode, Icon: Compass,  color: 'text-[#10B981]', label: '智能护航', desc: '高危询问' },
  { id: 'full_access' as PermissionMode,  Icon: Sailboat, color: 'text-[#F59E0B]', label: '全权放行', desc: '自动执行' },
] as const

const THINK_LEVELS = ['Off', 'Low', 'Med', 'High', 'Max'] as const

// ── 上下文电池（点击弹出锁定 + 常驻百分比）────────────────────────────────
function ContextBattery({ used, onCompress, onClear }: {
  used: number      // 0~1
  onCompress: () => void
  onClear: () => void
}) {
  const [open, setOpen] = useState(false)
  const [charging, setCharging] = useState(false)
  const [flash, setFlash] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const remaining = 1 - used
  const pct = Math.round(remaining * 100)
  const color = pct >= 40 ? '#10B981' : pct >= 15 ? '#F59E0B' : '#EF4444'
  const fillW = Math.round(remaining * 16)
  const pulse = pct < 5 && !charging

  // 点击空白处或 Esc 收回
  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  function doCompress() {
    onCompress()
    setFlash(true)
    setCharging(true)
    setTimeout(() => { setCharging(false); setFlash(false) }, 3200)
  }
  function doClear() {
    onClear()
    setFlash(true)
    setCharging(true)
    setTimeout(() => { setCharging(false); setFlash(false) }, 3200)
  }

  return (
    <div ref={ref} className="relative flex-shrink-0 flex items-center gap-1">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="true" aria-expanded={open}
        title="上下文电量"
        className="flex items-center gap-1 rounded px-0.5 py-1 hover:bg-[#222222] transition-colors"
      >
        {/* 微缩 SVG 电池 */}
        <svg width="30" height="15" viewBox="0 0 30 15" className="cursor-pointer">
          <rect x="0.5" y="0.5" width="25" height="14" rx="3" ry="3" fill="none" stroke="#3F3F46" strokeWidth="1" />
          <rect x="26" y="4.5" width="3" height="6" rx="1" ry="1" fill="#3F3F46" />
          <rect x="2.5" y="2.5" width={fillW} height="10" rx="2" ry="2" fill={color} className={pulse ? 'animate-pulse' : ''} />
          {charging && (
            <text x="13" y="11" textAnchor="middle" fontSize="9" fill="white" className="select-none" style={{ animation: 'pulse 1s ease-in-out infinite' }}>⚡</text>
          )}
        </svg>
        {/* 常驻百分比 */}
        <span className="text-[11px] font-mono tabular-nums" style={{ color }}>{pct}%</span>
      </button>

      {open && (
        <div className="absolute bottom-9 right-0 w-56 bg-[#161616] border border-[#262626] rounded-xl px-3 py-2.5 shadow-2xl z-50 flex flex-col gap-2.5">
          <div className="text-[12px] text-zinc-300">
            上下文剩余 <span style={{ color }} className="font-semibold">{pct}%</span>
            <span className="text-zinc-500 ml-1">（已用 {Math.round(used * 128)}k / 128k）</span>
          </div>
          {/* 三色进度条 */}
          <div className="flex flex-col gap-1 text-[11px] text-zinc-500">
            {[
              { label: '系统人设', frac: 0.08, color: '#6366F1' },
              { label: '对话历史', frac: used * 0.78, color: '#3B82F6' },
              { label: '挂载文件', frac: used * 0.14, color: '#8B5CF6' },
            ].map(r => (
              <div key={r.label} className="flex items-center gap-2">
                <span className="w-14 shrink-0">{r.label}</span>
                <div className="flex-1 h-1.5 bg-[#262626] rounded-full overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${Math.min(100, r.frac * 100)}%`, backgroundColor: r.color }} />
                </div>
              </div>
            ))}
          </div>
          <div className="flex gap-2 pt-0.5">
            <button type="button" onClick={doCompress}
              className="flex-1 h-7 rounded-lg text-[11px] bg-[#1f1f1f] border border-[#262626] text-zinc-300 hover:border-zinc-500 hover:text-zinc-100 transition-colors">
              {flash ? '压缩中…' : '一键压缩记忆'}
            </button>
            <button type="button" onClick={doClear}
              className="flex-1 h-7 rounded-lg text-[11px] bg-[#1f1f1f] border border-[#262626] text-zinc-300 hover:border-zinc-500 hover:text-zinc-100 transition-colors">
              {flash ? '清空中…' : '一键清空'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── 模型选择器（顶置 Auto + 后端真实模型 + 按 Bot 厂商过滤 + 思考强度纯英文）────
function ModelSelector({
  liveModels,
  botProvider,
  providerUnconfigured,
  selectedModel,
  onModelChange,
  loading,
  error,
  onRetry,
}: {
  liveModels: ModelItem[]
  botProvider?: string
  providerUnconfigured?: boolean
  selectedModel: string | null
  onModelChange: (id: string | null) => void
  loading?: boolean
  error?: boolean
  onRetry?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [think, setThink] = useState(2)
  const [query, setQuery] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    if (open) document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const curLabel = liveModels.find(m => m.id === selectedModel)?.label
    ?? (liveModels[0]?.label ? `${liveModels[0].label}` : 'Auto')
  const curThink = THINK_LEVELS[think]
  const q = query.trim().toLowerCase()
  const filteredModels = q
    ? liveModels.filter(m => m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
    : liveModels

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => { setOpen(o => !o); setQuery('') }} aria-expanded={open}
        className="h-8 px-2.5 rounded-lg hover:bg-[#222222] text-xs text-zinc-300 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer">
        <span className="truncate max-w-[180px]">{curLabel} · {curThink}</span>
        <ChevronDown size={13} strokeWidth={1.75} className={`text-zinc-500 shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute bottom-10 right-0 w-72 bg-[#141619] border border-[#26292E] rounded-xl overflow-hidden shadow-2xl z-50">
          {/* 顶部搜索框（对齐图 3） */}
          <div className="flex items-center gap-2 px-3 py-2.5 border-b border-[#22252A]">
            <Search size={13} className="text-zinc-500 shrink-0" />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="搜索模型..."
              autoFocus
              className="flex-1 min-w-0 bg-transparent text-[12.5px] text-zinc-100 placeholder:text-zinc-500 outline-none"
            />
          </div>

          {/* 当前 Bot 专属 Agent 的模型列表（可滚动 + 勾选标记） */}
          <div className="p-1.5 max-h-[240px] overflow-y-auto flex flex-col gap-0.5">
            {!q && (
              <button type="button"
                onClick={() => { onModelChange(null); setOpen(false) }}
                className={`flex items-center justify-between px-2.5 py-2 rounded-lg text-[12.5px] transition-colors cursor-pointer ${selectedModel === null ? 'bg-[#22262C] text-zinc-100 font-medium' : 'text-zinc-300 hover:bg-white/[0.04]'}`}>
                <span>Auto（跟随 Bot 默认）</span>
                {selectedModel === null && <Check size={13} className="text-[#10B981] shrink-0" />}
              </button>
            )}

            {loading && (
              <div role="status" className="px-2.5 py-2 text-[12px] text-zinc-500">加载模型中…</div>
            )}
            {error && !loading && (
              <button type="button" onClick={() => { onRetry?.() }}
                className="px-2.5 py-2 text-[12px] text-[#F59E0B] hover:bg-white/[0.04] rounded-lg transition-colors text-left cursor-pointer">
                模型加载失败（点击重试）
              </button>
            )}
            {!loading && !error && providerUnconfigured && (
              <div className="px-2.5 py-2 text-[11.5px] text-[#F59E0B] leading-relaxed">
                当前 Bot 绑定了 {botProvider}，暂未检测到可用模型（请在右侧「Bot 设置 → 智能体和模型」绑定本地代理或切换厂商）。
              </div>
            )}
            {!loading && !error && filteredModels.map(m => (
              <button key={m.id} type="button"
                onClick={() => { onModelChange(m.id); setOpen(false) }}
                className={`flex items-center justify-between px-2.5 py-2 rounded-lg text-[12.5px] transition-colors cursor-pointer ${m.id === selectedModel ? 'bg-[#22262C] text-zinc-100 font-medium' : 'text-zinc-300 hover:bg-white/[0.04]'}`}>
                <span className="truncate">{m.label}</span>
                {m.id === selectedModel && <Check size={13} className="text-[#10B981] shrink-0" />}
              </button>
            ))}
            {!loading && !error && !providerUnconfigured && q && filteredModels.length === 0 && (
              <div className="px-2.5 py-3 text-center text-[11.5px] text-zinc-500">没有匹配的模型</div>
            )}
          </div>

          {/* 底部绿色思考强度滑块（对齐图 3） */}
          <div className="border-t border-[#22252A] px-3 py-2.5 flex items-center gap-3">
            <span className="text-[12px] text-zinc-300 w-9 shrink-0 font-medium">{curThink}</span>
            <div className="relative flex-1 h-5 rounded-full bg-[#15281C] border border-[#1E3A28] flex items-center px-1.5">
              <div
                className="absolute left-0 top-0 bottom-0 rounded-full bg-[#22863A]/85 transition-all"
                style={{ width: `${(think / (THINK_LEVELS.length - 1)) * 100}%`, minWidth: 16 }}
              />
              <div className="relative z-10 w-full flex items-center justify-between">
                {THINK_LEVELS.map((lv, i) => (
                  <button
                    key={lv}
                    type="button"
                    title={lv}
                    aria-label={`思考强度 ${lv}`}
                    onClick={() => setThink(i)}
                    className={`rounded-full transition-all cursor-pointer ${
                      i === think
                        ? 'w-4 h-4 bg-white shadow'
                        : 'w-1.5 h-1.5 bg-[#4ADE80]/55 hover:bg-white/80'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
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
  running, disabled, ctxUsed, onCompress, onClear,
  liveModels, botProvider, providerUnconfigured, selectedModel, onModelChange, modelsLoading, modelsError, onRetryModels,
  permissionMode, onPermissionModeChange,
  mentionBots, placeholder,
  onSend, onStop,
}: {
  running: boolean
  disabled: boolean
  ctxUsed: number
  onCompress: () => void
  onClear: () => void
  liveModels: ModelItem[]
  botProvider?: string
  providerUnconfigured?: boolean
  selectedModel: string | null
  onModelChange: (id: string | null) => void
  modelsLoading?: boolean
  modelsError?: boolean
  onRetryModels?: () => void
  permissionMode: PermissionMode
  onPermissionModeChange: (mode: PermissionMode) => void
  mentionBots?: TeamBot[]
  placeholder?: string
  onSend: (text: string) => void
  onStop: () => void
}) {
  const [input, setInput] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // P2：输入末尾为 @xxx 时弹出群成员候选列表
  const mentionMatch = mentionBots?.length ? input.match(/(?:^|\s)@([^\s@]*)$/) : null
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null
  const mentionCandidates = mentionQuery !== null && mentionBots
    ? mentionBots.filter(b =>
        b.name.toLowerCase().includes(mentionQuery) || b.id.toLowerCase().includes(mentionQuery)
      )
    : []

  function insertMention(bot: TeamBot) {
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
    setInput('')
    if (textareaRef.current) textareaRef.current.style.height = ''
  }

  return (
    <div className="px-4 pb-4 pt-2 shrink-0 bg-[#0A0A0A]">
      <div className="relative max-w-[1200px] w-full mx-auto px-12 bg-[#161616] border border-[#262626] focus-within:border-zinc-600 rounded-2xl p-3 transition-colors">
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
          onChange={e => { setInput(e.target.value); autoGrow() }}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              if (mentionCandidates.length > 0 && mentionQuery !== null) {
                e.preventDefault()
                insertMention(mentionCandidates[0])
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
          </div>
          <div className="flex items-center gap-1.5">
            <ModelSelector
              liveModels={liveModels}
              botProvider={botProvider}
              providerUnconfigured={providerUnconfigured}
              selectedModel={selectedModel}
              onModelChange={onModelChange}
              loading={modelsLoading}
              error={modelsError}
              onRetry={onRetryModels}
            />
            <ContextBattery used={ctxUsed} onCompress={onCompress} onClear={onClear} />
            <SendKeycap hasInput={!!input.trim()} running={running} onSend={send} onStop={onStop} />
          </div>
        </div>
      </div>
    </div>
  )
}
