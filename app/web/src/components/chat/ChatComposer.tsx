import { useEffect, useRef, useState } from 'react'
import {
  Plus, Paperclip, FileCode, BookOpen, Wrench,
  Anchor, Compass, Sailboat, ChevronDown, Square,
} from 'lucide-react'

// ── 权限航海图标 ─────────────────────────────────────────────────────────
const PERM_TIERS = [
  { id: 'manual', Icon: Anchor,   color: 'text-zinc-300',    label: '手动审批', desc: '每次询问' },
  { id: 'smart',  Icon: Compass,  color: 'text-[#10B981]',   label: '智能护航', desc: '高危询问' },
  { id: 'auto',   Icon: Sailboat, color: 'text-[#F59E0B]',   label: '全权放行', desc: '自动执行' },
] as const

// ── 模型分组数据 ─────────────────────────────────────────────────────────
const MODEL_GROUPS = [
  {
    vendor: 'OPENAI',
    models: [
      { id: 'gpt5',          label: 'GPT-5',        tag: '全能' },
      { id: 'gpt5-mini',     label: 'GPT-5 mini',   tag: '极速' },
    ],
  },
  {
    vendor: 'ANTHROPIC',
    models: [
      { id: 'claude-sonnet', label: 'Claude Sonnet', tag: '代码' },
      { id: 'claude-opus',   label: 'Claude Opus',   tag: '深度' },
    ],
  },
  {
    vendor: 'DEEPSEEK',
    models: [
      { id: 'deepseek-v3',  label: 'DeepSeek-V3',  tag: '通用' },
      { id: 'deepseek-r1',  label: 'DeepSeek-R1',  tag: '推理' },
    ],
  },
] as const
const ALL_MODELS = MODEL_GROUPS.flatMap(g => g.models.map(m => ({ ...m, vendor: g.vendor })))
const THINK_LEVELS = ['Off', 'Low', 'Med', 'High'] as const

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

// ── 模型选择器（顶置 Auto + 厂商分组 + 思考强度纯英文）────────────────────
function ModelSelector() {
  const [open, setOpen] = useState(false)
  const [model, setModel] = useState('auto')
  const [think, setThink] = useState(2)
  const [expandedAll, setExpandedAll] = useState(true)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    if (open) document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  // 单 Bot 专精模式默认仅展开所属厂商分组（演示：Anthropic）
  const [focusVendor, setFocusVendor] = useState<string | null>(null)
  const visibleGroups = focusVendor && !expandedAll
    ? MODEL_GROUPS.filter(g => g.vendor === focusVendor)
    : MODEL_GROUPS

  const cur = model === 'auto'
    ? { label: 'Auto', tag: '' }
    : ALL_MODELS.find(m => m.id === model) ?? { label: 'Auto', tag: '' }
  const curThink = THINK_LEVELS[think]

  function selectModel(id: string, vendor?: string) {
    setModel(id)
    if (id !== 'auto' && vendor) setFocusVendor(vendor)
    setOpen(false)
  }

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)}
        className="h-8 px-2.5 rounded-lg hover:bg-[#222222] text-xs text-zinc-300 flex items-center gap-1.5 transition-colors">
        <span>{cur.label} · {curThink}</span>
        <ChevronDown size={13} strokeWidth={1.75} className={`text-zinc-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute bottom-10 right-0 w-64 bg-[#161616] border border-[#262626] rounded-xl overflow-hidden shadow-2xl z-50">
          <div className="p-2 flex flex-col gap-0.5">
            {/* 顶置固定项：Auto */}
            <button type="button"
              onClick={() => selectModel('auto')}
              className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12px] transition-colors ${model === 'auto' ? 'bg-[#1f1f1f] text-zinc-100' : 'text-zinc-300 hover:bg-[#1f1f1f]'}`}>
              <span>Auto</span>
              <span className="text-zinc-500 text-[11px]">跟随各 Bot 配置</span>
            </button>
          </div>

          {/* 厂商分组 */}
          {visibleGroups.map(g => (
            <div key={g.vendor} className="px-2 pb-1.5">
              <div className="text-[10px] uppercase tracking-widest text-zinc-500 px-2.5 pt-2 pb-1">{g.vendor}</div>
              <div className="flex flex-col gap-0.5">
                {g.models.map(m => (
                  <button key={m.id} type="button"
                    onClick={() => selectModel(m.id, g.vendor)}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12px] transition-colors ${m.id === model ? 'bg-[#1f1f1f] text-zinc-100' : 'text-zinc-300 hover:bg-[#1f1f1f]'}`}>
                    <span>{m.label}</span>
                    <span className="text-zinc-500">{m.tag}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}

          {/* 单 Bot 专精模式：展开全部模型 */}
          {focusVendor && !expandedAll && (
            <button type="button"
              onClick={() => setExpandedAll(true)}
              className="w-full text-left px-4 py-2 text-[11px] text-zinc-500 hover:text-zinc-300 border-t border-[#262626] transition-colors">
              展开全部模型 ▾
            </button>
          )}

          {/* 思考强度（纯英文） */}
          <div className="border-t border-[#262626] px-3 py-2.5">
            <div className="text-[11px] text-zinc-500 mb-1.5">思考强度</div>
            <div className="flex gap-1">
              {THINK_LEVELS.map((lv, i) => (
                <button key={i} type="button"
                  onClick={() => setThink(i)}
                  className={`flex-1 h-7 rounded-md text-[11px] transition-colors border ${i === think ? 'bg-[#10B981]/10 border-[#10B981]/50 text-[#10B981]' : 'border-[#262626] text-zinc-500 hover:border-zinc-600 hover:text-zinc-300'}`}>
                  {lv}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── 权限按钮 ─────────────────────────────────────────────────────────────
function PermButton() {
  const [tier, setTier] = useState<'manual' | 'smart' | 'auto'>('smart')
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    if (open) document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const cur = PERM_TIERS.find(t => t.id === tier) ?? PERM_TIERS[1]
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)}
        title={`${cur.label} · ${cur.desc}`}
        className={`w-8 h-8 rounded-lg hover:bg-[#222222] flex items-center justify-center transition-colors ${cur.color}`}>
        <cur.Icon size={15} strokeWidth={1.75} />
      </button>
      {open && (
        <div className="absolute bottom-10 left-0 w-44 bg-[#161616] border border-[#262626] rounded-xl p-1.5 shadow-2xl z-50 flex flex-col gap-0.5">
          {PERM_TIERS.map(t => (
            <button key={t.id} type="button"
              onClick={() => { setTier(t.id); setOpen(false) }}
              className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[12px] transition-colors ${t.id === tier ? 'bg-[#1f1f1f]' : 'hover:bg-[#1f1f1f]'}`}>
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

// ── 3D 俯视等高线霓虹机械键帽发送按钮 ─────────────────────────────────────
function SendKeycap({ hasInput, running, onSend, onStop }: {
  hasInput: boolean; running: boolean; onSend: () => void; onStop: () => void
}) {
  // 等高线 + 回车符的渐变霓虹 stroke
  const gradientId = running && !hasInput ? 'keycap-amber' : 'keycap-neon'
  const strokeColors = running && !hasInput
    ? ['#F59E0B', '#F59E0B', '#F59E0B']
    : ['#2DD4BF', '#A855F7', '#EC4899']

  // 运行中空输入：停止方块
  if (running && !hasInput) {
    return (
      <button type="button" onClick={onStop} title="停止"
        className="w-9 h-9 rounded-[10px] bg-[#070709] p-[2px] border border-[#222226] shrink-0 group active:translate-y-[1px] transition-transform duration-100">
        <div
          className={`w-full h-full rounded-[8px] flex items-center justify-center transition-all duration-300 ${
            running ? 'animate-pulse' : ''
          }`}
          style={{
            background: 'linear-gradient(to bottom, #26262B, #16161A)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.06), 0 0 12px rgba(245,158,11,0.35), 0 3px 0 #0C0C0E',
          }}
        >
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
            <defs>
              <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
                {strokeColors.map((c, i) => <stop key={i} offset={`${i * 50}%`} stopColor={c} />)}
              </linearGradient>
            </defs>
            {/* 等高线弧线（琥珀脉冲态） */}
            <path d="M3 13.5 Q 6 9, 9 13.5"  stroke={`url(#${gradientId})`} strokeWidth="0.9"  fill="none" strokeLinecap="round" opacity="0.55" />
            <path d="M5.5 14 Q 8 10.5, 12 13.5" stroke={`url(#${gradientId})`} strokeWidth="0.8"  fill="none" strokeLinecap="round" opacity="0.4" />
            {/* 停止方块 */}
            <rect x="6.5" y="6.5" width="5" height="5" rx="1" fill={strokeColors[0]} opacity="0.9" />
          </svg>
        </div>
      </button>
    )
  }

  const active = hasInput
  return (
    <button
      type="button"
      onClick={active ? onSend : undefined}
      disabled={!active}
      title={active ? '发送 (Enter)' : '输入消息后发送'}
      className={`w-9 h-9 rounded-[10px] bg-[#070709] p-[2px] border border-[#222226] shrink-0 active:translate-y-[1px] transition-transform duration-100 ${active ? 'cursor-pointer -translate-y-[2.5px]' : 'cursor-not-allowed'}`}
    >
      <div
        className="w-full h-full rounded-[8px] flex items-center justify-center"
        style={{
          background: 'linear-gradient(to bottom, #26262B, #16161A)',
          boxShadow: active
            ? 'inset 0 1px 0 rgba(255,255,255,0.15), 0 4px 0 #0C0C0E, 0 6px 14px rgba(45,212,191,0.25), 0 0 16px rgba(168,85,247,0.30)'
            : 'inset 0 1px 0 rgba(255,255,255,0.06), 0 3px 0 #0C0C0E',
          transition: 'box-shadow 300ms ease, transform 300ms ease',
        }}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" style={{ transition: 'opacity 300ms' }}>
          <defs>
            <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
              {strokeColors.map((c, i) => <stop key={i} offset={`${i * 50}%`} stopColor={c} />)}
            </linearGradient>
          </defs>
          {/* 镂空等高线纹路：3~4 条流畅弧线 */}
          <path d="M2.5 12 Q 5.5 7.5, 9 12"      stroke={`url(#${gradientId})`} strokeWidth="0.9" fill="none" strokeLinecap="round" opacity={active ? 0.95 : 0.45} style={{ transition: 'opacity 300ms' }} />
          <path d="M4.5 13.5 Q 7.5 9.5, 11.5 12.5" stroke={`url(#${gradientId})`} strokeWidth="0.8" fill="none" strokeLinecap="round" opacity={active ? 0.8  : 0.35} style={{ transition: 'opacity 300ms' }} />
          <path d="M10 5 Q 12.5 8, 15.5 5.5"     stroke={`url(#${gradientId})`} strokeWidth="0.7" fill="none" strokeLinecap="round" opacity={active ? 0.65 : 0.28} style={{ transition: 'opacity 300ms' }} />
          {/* 居中 ↵ 回车字符 */}
          <path d="M9 3 v6 l-3 -2 M9 9 l3 -2" stroke={`url(#${gradientId})`} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" opacity={active ? 1 : 0.5} style={{ transition: 'opacity 300ms' }} />
        </svg>
      </div>
    </button>
  )
}

// ── 输入框主体 ───────────────────────────────────────────────────────────
export function ChatComposer({ running, ctxUsed, onCompress, onClear }: {
  running: boolean
  ctxUsed: number
  onCompress: () => void
  onClear: () => void
}) {
  const [input, setInput] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  function autoGrow() {
    const el = textareaRef.current; if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 160) + 'px'
  }

  function send() {
    if (!input.trim()) return
    console.log('[placeholder] 发送消息:', input.trim())
    setInput('')
    if (textareaRef.current) textareaRef.current.style.height = ''
  }

  return (
    <div className="px-4 pb-4 pt-2 shrink-0 bg-[#0A0A0A]">
      <div className="max-w-[920px] w-full mx-auto px-6 bg-[#161616] border border-[#262626] focus-within:border-zinc-600 rounded-2xl p-3 transition-colors">
        <textarea
          ref={textareaRef}
          value={input}
          onChange={e => { setInput(e.target.value); autoGrow() }}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault(); send()
            }
          }}
          rows={1}
          placeholder="随心输入，@ 提及 Bot 或文件，/ 呼出指令"
          aria-label="消息输入框"
          className="bg-transparent resize-none outline-none w-full min-h-[44px] max-h-[160px] text-[14px] text-zinc-100 placeholder:text-zinc-500 leading-relaxed"
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <PlusMenu />
            <PermButton />
          </div>
          <div className="flex items-center gap-1.5">
            <ModelSelector />
            <ContextBattery used={ctxUsed} onCompress={onCompress} onClear={onClear} />
            <SendKeycap hasInput={!!input.trim()} running={running} onSend={send} onStop={() => console.log('[placeholder] 停止运行')} />
          </div>
        </div>
      </div>
    </div>
  )
}
