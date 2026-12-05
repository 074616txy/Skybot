import { useEffect, useRef, useState } from 'react'
import {
  Plus, Paperclip, FileCode, BookOpen, Wrench,
  Anchor, Compass, Sailboat, ChevronDown, CornerDownLeft, Square,
} from 'lucide-react'

// ── 权限航海图标 ─────────────────────────────────────────────────────────
const PERM_TIERS = [
  { id: 'manual', Icon: Anchor,   color: 'text-zinc-300',    label: '手动审批', desc: '每次询问' },
  { id: 'smart',  Icon: Compass,  color: 'text-[#10B981]',   label: '智能护航', desc: '高危询问' },
  { id: 'auto',   Icon: Sailboat, color: 'text-[#F59E0B]',   label: '全权放行', desc: '自动执行' },
] as const

// ── 模型选项 ─────────────────────────────────────────────────────────────
const MODEL_LIST = [
  { id: 'deepseek-v3',  label: 'DeepSeek-V3',  tag: '推理'  },
  { id: 'gpt5',         label: 'GPT-5',         tag: '全能'  },
  { id: 'claude-sonnet',label: 'Claude Sonnet', tag: '代码'  },
  { id: 'deepseek-r1',  label: 'DeepSeek-R1',  tag: '深度'  },
]
const THINK_LEVELS = ['关', '低', '中', '高']

// ── 上下文电池 ───────────────────────────────────────────────────────────
function ContextBattery({ used, onCompress, onClear }: {
  used: number      // 0~1
  onCompress: () => void
  onClear: () => void
}) {
  const [hover, setHover] = useState(false)
  const [charging, setCharging] = useState(false)
  const [flash, setFlash] = useState(false)
  const remaining = 1 - used
  const pct = Math.round(remaining * 100)
  const color = pct >= 40 ? '#10B981' : pct >= 15 ? '#F59E0B' : '#EF4444'
  const fillW = Math.round(remaining * 16)
  const pulse = pct < 5 && !charging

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
    <div className="relative flex-shrink-0" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      {/* 电池 SVG */}
      <svg width="30" height="15" viewBox="0 0 30 15" className="cursor-default">
        {/* 外框 */}
        <rect x="0.5" y="0.5" width="25" height="14" rx="3" ry="3" fill="none" stroke="#3F3F46" strokeWidth="1" />
        {/* 电极头 */}
        <rect x="26" y="4.5" width="3" height="6" rx="1" ry="1" fill="#3F3F46" />
        {/* 电芯 */}
        <rect x="2.5" y="2.5" width={fillW} height="10" rx="2" ry="2" fill={color} className={pulse ? 'animate-pulse' : ''} />
        {/* 充电闪电 */}
        {charging && (
          <text x="13" y="11" textAnchor="middle" fontSize="9" fill="white" className="select-none" style={{ animation: 'pulse 1s ease-in-out infinite' }}>⚡</text>
        )}
      </svg>

      {hover && (
        <div className="absolute bottom-7 right-0 w-56 bg-[#161616] border border-[#262626] rounded-xl px-3 py-2.5 shadow-2xl z-50 flex flex-col gap-2.5">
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

// ── 模型选择器 ───────────────────────────────────────────────────────────
function ModelSelector() {
  const [open, setOpen] = useState(false)
  const [model, setModel] = useState(MODEL_LIST[0].id)
  const [think, setThink] = useState(2)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    if (open) document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const cur = MODEL_LIST.find(m => m.id === model) ?? MODEL_LIST[0]
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)}
        className="h-8 px-2.5 rounded-lg hover:bg-[#222222] text-xs text-zinc-300 flex items-center gap-1.5 transition-colors">
        <span>{cur.label} · {THINK_LEVELS[think]}</span>
        <ChevronDown size={13} strokeWidth={1.75} className={`text-zinc-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute bottom-10 right-0 w-60 bg-[#161616] border border-[#262626] rounded-xl overflow-hidden shadow-2xl z-50">
          <div className="p-2 flex flex-col gap-0.5">
            {MODEL_LIST.map(m => (
              <button key={m.id} type="button"
                onClick={() => setModel(m.id)}
                className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12px] transition-colors ${m.id === model ? 'bg-[#1f1f1f] text-zinc-100' : 'text-zinc-300 hover:bg-[#1f1f1f]'}`}>
                <span>{m.label}</span>
                <span className="text-zinc-500">{m.tag}</span>
              </button>
            ))}
          </div>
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

// ── 发送键帽 ─────────────────────────────────────────────────────────────
function SendKeycap({ hasInput, running, onSend, onStop }: {
  hasInput: boolean; running: boolean; onSend: () => void; onStop: () => void
}) {
  if (running && !hasInput) {
    return (
      <button type="button" onClick={onStop}
        className="w-8 h-8 rounded-lg border bg-[#F59E0B]/15 border-[#F59E0B]/50 text-[#F59E0B] flex items-center justify-center transition-colors hover:bg-[#F59E0B]/25 shrink-0">
        <Square size={13} strokeWidth={2} />
      </button>
    )
  }
  if (hasInput && running) {
    return (
      <button type="button" onClick={onSend}
        className="w-8 h-8 rounded-lg border bg-[#10B981] border-[#34D399]/50 text-[#0A0A0A] flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] hover:opacity-90 active:scale-95 transition-all shrink-0">
        <CornerDownLeft size={15} strokeWidth={2} />
      </button>
    )
  }
  if (hasInput) {
    return (
      <button type="button" onClick={onSend}
        className="w-8 h-8 rounded-lg border bg-[#10B981] border-[#34D399]/50 text-[#0A0A0A] flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] hover:opacity-90 active:scale-95 transition-all shrink-0">
        <CornerDownLeft size={15} strokeWidth={2} />
      </button>
    )
  }
  return (
    <button type="button" disabled
      className="w-8 h-8 rounded-lg border bg-[#202020] border-[#2E2E2E] text-zinc-500 flex items-center justify-center cursor-not-allowed shrink-0">
      <CornerDownLeft size={15} strokeWidth={1.75} />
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
      <div className="max-w-[760px] mx-auto bg-[#161616] border border-[#262626] focus-within:border-zinc-600 rounded-2xl p-3 transition-colors">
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
