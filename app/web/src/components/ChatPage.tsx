import { useRef, useState, useCallback, useEffect } from 'react'
import { useStore, useShallow, getActiveConvId } from '../store'
import { BOTS, CONVS, BOT_REPLIES, MODEL_OPTIONS, PERM_OPTIONS, STATUS_META, type ChatMessage } from '../data'
import { RightPanel } from './RightPanel'
import { Plus, X, Copy, MoreHorizontal, ArrowDown, Check } from 'lucide-react'

// ── Day separator (C4) ────────────────────────────────────────────────────
function DaySeparator({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-1">
      <div className="flex-1 h-px bg-[#1a1a22]" />
      <span className="text-[12px] text-[#3e3e4e] select-none">{label}</span>
      <div className="flex-1 h-px bg-[#1a1a22]" />
    </div>
  )
}

// ── Empty chat state (C3) ──────────────────────────────────────────────────
function EmptyChatState({ botName, sign }: { botName: string; sign: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-24 text-center">
      <div className="w-16 h-16 rounded-2xl bg-[#22222c] bg-cover bg-center flex-shrink-0"
        style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }} />
      <div className="text-[17px] font-semibold text-[#e8e8f0]">{botName}</div>
      <div className="max-w-[320px] text-[14px] text-[#5a5a70] leading-relaxed">{sign || '有什么我可以帮你的？'}</div>
    </div>
  )
}

// ── Message actions (C1) ───────────────────────────────────────────────────
function MsgActions({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  function copy() {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    }).catch(() => {})
  }
  return (
    <div className="absolute -top-7 right-0 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity duration-[180ms] pointer-events-none group-hover:pointer-events-auto z-10">
      <div className="flex items-center gap-0.5 bg-[#14141a] border border-[#2e2e3a] rounded-full px-1 py-0.5 shadow-md">
        <button type="button" onClick={copy} title={copied ? '已复制' : '复制'}
          className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[#5a5a70] hover:bg-[#22222c] hover:text-[#c8c8d8] transition-colors duration-[180ms]">
          {copied ? <Check size={13} strokeWidth={2} /> : <Copy size={13} strokeWidth={1.5} />}
        </button>
        <button type="button" title="更多"
          className="inline-flex items-center justify-center w-6 h-6 rounded-full text-[#5a5a70] hover:bg-[#22222c] hover:text-[#c8c8d8] transition-colors duration-[180ms]">
          <MoreHorizontal size={13} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  )
}

// ── Jump to latest (C2) ────────────────────────────────────────────────────
function JumpToLatest({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="跳到最新消息" title="跳到最新消息"
      className="absolute left-1/2 bottom-4 -translate-x-1/2 z-10 flex items-center justify-center w-9 h-9 rounded-full border border-[#2e2e3a] bg-[#1a1a22] text-[#c8c8d8] shadow-lg hover:bg-[#22222c] transition-colors duration-[180ms]">
      <ArrowDown size={18} strokeWidth={1.5} aria-hidden="true" />
    </button>
  )
}

// ── Tab bar ────────────────────────────────────────────────────────────────
function TabBar() {
  const { tabs, activeTabId, switchTab, closeTab, addTab } = useStore(useShallow(s => ({
    tabs: s.tabs, activeTabId: s.activeTabId,
    switchTab: s.switchTab, closeTab: s.closeTab, addTab: s.addTab,
  })))
  return (
    <div className="flex items-end gap-0.5 overflow-x-auto scrollbar-none flex-shrink-0 min-w-0">
      {tabs.map(tab => (
        <div
          key={tab.id}
          role="tab"
          aria-selected={tab.id === activeTabId}
          tabIndex={tab.id === activeTabId ? 0 : -1}
          onClick={() => switchTab(tab.id)}
          className={[
            'flex items-center gap-1 px-3 py-1.5 rounded-t-md text-[12px] whitespace-nowrap cursor-pointer transition-colors duration-[180ms] border-b-2 flex-shrink-0',
            tab.id === activeTabId
              ? 'bg-[#1a1a22] text-[#e8e8f0] border-[#7c9ef8]'
              : 'text-[#5a5a70] hover:bg-[#22222c] hover:text-[#c8c8d8] border-transparent',
          ].join(' ')}
        >
          <span>{tab.label}</span>
          {tabs.length > 1 && (
            <span
              onClick={e => { e.stopPropagation(); closeTab(tab.id) }}
              className="w-3.5 h-3.5 flex items-center justify-center rounded text-[10px] text-[#3e3e4e] hover:bg-[#2e2e3a] hover:text-[#c8c8d8]"
            >×</span>
          )}
        </div>
      ))}
      <button
        type="button"
        onClick={addTab}
        aria-label="新建标签页"
        className="w-6 h-6 flex items-center justify-center rounded text-[14px] text-[#5a5a70] hover:bg-[#22222c] hover:text-[#e8e8f0] transition-colors duration-[180ms] flex-shrink-0"
      ><Plus size={14} strokeWidth={1.5} /></button>
    </div>
  )
}

// ── Bot capsule ────────────────────────────────────────────────────────────
function BotCapsule() {
  const { tabs, activeTabId } = useStore(useShallow(s => ({ tabs: s.tabs, activeTabId: s.activeTabId })))
  const convId = tabs.find(t => t.id === activeTabId)?.convId ?? 'c1'
  const conv = CONVS.find(c => c.id === convId)
  const bot = conv ? BOTS.find(b => b.id === conv.botId) : BOTS[0]
  if (!bot) return null
  const st = STATUS_META[bot.status]
  return (
    <div className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#1a1a22] border border-[#2e2e3a] flex-shrink-0 max-w-[220px] min-w-0 ml-auto">
      <div className="w-[22px] h-[22px] rounded-full bg-[#22222c] bg-cover bg-center flex-shrink-0"
        style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }} />
      <span className="text-[13px] font-semibold truncate flex-1 min-w-0">{bot.name}</span>
      <span className="text-[11px] px-1.5 py-px rounded-full flex-shrink-0 font-medium"
        style={{ background: `${st.color}20`, color: st.color }}>
        {st.text} · {bot.role}
      </span>
    </div>
  )
}

// ── Code block ────────────────────────────────────────────────────────────
function CodeBlock({ lang, content }: { lang: string; content: string }) {
  const [copied, setCopied] = useState(false)
  function copy() {
    navigator.clipboard?.writeText(content).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    }).catch(() => {})
  }
  return (
    <div className="mt-2 rounded-md overflow-hidden border border-[#22222c]">
      <div className="flex items-center justify-between px-3 py-1 bg-[#22222c] text-[11px] text-[#3e3e4e]">
        <span>{lang}</span>
        <button type="button" onClick={copy}
          className={`text-[11px] px-1.5 py-px rounded border transition-colors duration-[180ms] ${copied ? 'text-[#4ade80] border-[#4ade80]' : 'text-[#5a5a70] border-[#2e2e3a] hover:text-[#c8c8d8]'}`}>
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre className="p-3 text-[12px] font-mono leading-relaxed overflow-x-auto text-[#c8c8d8] bg-[#14141a] whitespace-pre">{content}</pre>
    </div>
  )
}

// ── Trace card ─────────────────────────────────────────────────────────────
function TraceCard({ trace }: { trace: NonNullable<ChatMessage['trace']> }) {
  return (
    <details className="mt-2 border border-[#22222c] rounded-md text-[12px] overflow-hidden">
      <summary className="flex items-center gap-2 px-3 py-1.5 bg-[#1a1a22] cursor-pointer text-[#5a5a70] hover:text-[#c8c8d8] hover:bg-[#22222c] transition-colors duration-[180ms] list-none">
        <span className="transition-transform duration-[180ms] [details[open]_&]:rotate-90 text-[10px]">▶</span>
        工具调用 · {trace.length} 步
      </summary>
      <div className="flex flex-col gap-1 p-2 bg-[#14141a]">
        {trace.map((s, i) => (
          <div key={i} className={`px-2 py-1 rounded border-l-[3px] text-[11px] bg-[#0e0e11] ${s.type === 'call' ? 'border-[#7c9ef8]' : s.type === 'error' ? 'border-[#fb923c]' : 'border-[#4ade80]'}`}>
            {s.type === 'call' ? '▸ 调用 ' : '◂ 结果 '}{s.name}{s.content ? ` — ${s.content}` : ''}
          </div>
        ))}
      </div>
    </details>
  )
}

// ── Message bubble ─────────────────────────────────────────────────────────
function MsgBubble({ msg }: { msg: ChatMessage & { streaming?: boolean } }) {
  const isUser = msg.role === 'user'
  return (
    <div className={`group relative flex items-start gap-3 max-w-[640px] ${isUser ? 'self-end flex-row-reverse' : 'self-start'}`}>
      <div className="w-8 h-8 rounded-full bg-[#22222c] bg-cover bg-center flex-shrink-0 mt-0.5"
        style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }} />
      <div className={`rounded-[10px] px-3 py-2 text-[14px] leading-relaxed word-break-all min-w-0 ${
        isUser ? 'bg-[#3a4e7a] border border-[#7c9ef8] rounded-tr-[6px]' : 'bg-[#1a1a22] border border-[#22222c] rounded-tl-[6px]'
      }`}>
        {msg.text.split('\n').map((line, i) => <p key={i} className="my-1 first:mt-0 last:mb-0">{line}</p>)}
        {msg.code && <CodeBlock lang={msg.code.lang} content={msg.code.content} />}
        {msg.trace && msg.trace.length > 0 && <TraceCard trace={msg.trace} />}
        {(msg as any).streaming && (
          <span className="inline-block text-[#7c9ef8] animate-[blink_900ms_step-end_infinite]">▍</span>
        )}
      </div>
      <MsgActions text={msg.text} />
    </div>
  )
}

// ── Dropdown ───────────────────────────────────────────────────────────────
function Dropdown({ id, label, icon, options, selected, onSelect }: {
  id: string
  label: string
  icon: string
  options: { id: string; label: string; desc: string }[]
  selected: string
  onSelect: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  const cur = options.find(o => o.id === selected)
  return (
    <div ref={ref} className="relative">
      <button type="button" id={id}
        aria-haspopup="true" aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="flex items-center gap-1 px-2 py-1 rounded-md text-[12px] text-[#5a5a70] bg-[#1a1a22] border border-[#22222c] hover:bg-[#22222c] hover:text-[#c8c8d8] hover:border-[#3e3e4e] transition-colors duration-[180ms] whitespace-nowrap flex-shrink-0"
      >
        <span className="text-[13px]">{icon}</span>
        <span>{cur?.label ?? label}</span>
      </button>
      {open && (
        <ul role="menu" className="absolute bottom-full mb-1.5 left-0 min-w-[140px] bg-[#1a1a22] border border-[#2e2e3a] rounded-[10px] p-1 shadow-[0_4px_16px_rgba(0,0,0,.45)] z-50 flex flex-col gap-0.5">
          {options.map(opt => (
            <li key={opt.id} role="menuitem"
              onClick={() => { onSelect(opt.id); setOpen(false) }}
              className={`flex items-center gap-2 px-3 py-2 text-[13px] rounded-md cursor-pointer transition-colors duration-[180ms] ${opt.id === selected ? 'bg-[#3a4e7a] text-[#7c9ef8]' : 'text-[#c8c8d8] hover:bg-[#22222c] hover:text-[#e8e8f0]'}`}
            >
              <span className="text-[11px] opacity-0 [.selected_&]:opacity-100">{opt.id === selected ? '✓' : ''}</span>
              {opt.label} — <span className="text-[#5a5a70]">{opt.desc}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ── Context ring ───────────────────────────────────────────────────────────
function CtxRing({ frac, model }: { frac: number; model: string }) {
  const [detail, setDetail] = useState(false)
  const r = 10, c = Math.PI * 2 * r
  const total = model === 'opus55' ? '200k' : model === 'haiku55' ? '32k' : '64k'
  const pct = Math.round(frac * 100)
  return (
    <div className="relative flex-shrink-0" title={`上下文 ${pct}%`} onClick={() => setDetail(d => !d)}>
      <svg width="28" height="28" className="cursor-pointer" viewBox="0 0 28 28">
        <circle cx="14" cy="14" r={r} fill="none" stroke="#2e2e3a" strokeWidth="2.5" />
        <circle cx="14" cy="14" r={r} fill="none" stroke="#7c9ef8" strokeWidth="2.5"
          strokeDasharray={`${frac * c} ${c}`} strokeLinecap="round"
          transform="rotate(-90 14 14)"
          className="transition-[stroke-dasharray] duration-[420ms] ease-[cubic-bezier(.4,0,.2,1)]" />
        <text x="14" y="18" textAnchor="middle" fontSize="7" fill="#c8c8d8">{pct}%</text>
      </svg>
      {detail && (
        <div className="absolute bottom-full mb-1 right-0 bg-[#1a1a22] border border-[#2e2e3a] rounded-md px-2 py-1.5 text-[11px] text-[#c8c8d8] whitespace-nowrap z-50 shadow-lg">
          {Math.round(frac * parseInt(total))} / {total} tokens
        </div>
      )}
    </div>
  )
}

// ── Main chat page ─────────────────────────────────────────────────────────
export function ChatPage() {
  const { tabs, activeTabId, history, pushMessage, selPerm, setSelPerm, selModel, setSelModel, ctxFrac, bumpCtx, rightW, setRightW } = useStore(useShallow(s => ({
    tabs: s.tabs, activeTabId: s.activeTabId,
    history: s.history, pushMessage: s.pushMessage,
    selPerm: s.selPerm, setSelPerm: s.setSelPerm,
    selModel: s.selModel, setSelModel: s.setSelModel,
    ctxFrac: s.ctxFrac, bumpCtx: s.bumpCtx,
    rightW: s.rightW, setRightW: s.setRightW,
  })))

  const convId = tabs.find(t => t.id === activeTabId)?.convId ?? 'c1'
  const msgs = history[convId] ?? []
  const conv = CONVS.find(c => c.id === convId)
  const bot = conv ? BOTS.find(b => b.id === conv.botId) : BOTS[0]

  const bodyRef = useRef<HTMLDivElement>(null)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [showJump, setShowJump] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    setShowJump(false)
  }, [msgs, convId])

  function handleScroll() {
    const el = bodyRef.current; if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    setShowJump(!atBottom)
  }

  function jumpToLatest() {
    if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    setShowJump(false)
  }

  function autoGrow() {
    const el = textareaRef.current; if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 130) + 'px'
  }

  function send() {
    const text = input.trim(); if (!text || sending) return
    setInput(''); if (textareaRef.current) textareaRef.current.style.height = ''
    pushMessage(convId, { role: 'user', text })
    bumpCtx(0.04)
    setSending(true)

    const reply = BOT_REPLIES[Math.floor(Math.random() * BOT_REPLIES.length)]
    setTimeout(() => {
      let i = 0
      const id = setInterval(() => {
        i++
        if (i >= reply.length) {
          clearInterval(id)
          pushMessage(convId, { role: 'bot', text: reply })
          bumpCtx(0.06)
          setSending(false)
        }
      }, 18)
      // Push final immediately (streaming simulation via state would be complex; just push after delay)
      clearInterval(id)
      pushMessage(convId, { role: 'bot', text: reply })
      bumpCtx(0.06)
      setSending(false)
    }, 350 + reply.length * 15)
  }

  // Right panel drag
  const dragRef = useRef(false)
  const startX = useRef(0)
  const startW = useRef(0)
  function onRightDragDown(e: React.MouseEvent) {
    dragRef.current = true; startX.current = e.clientX; startW.current = rightW
    document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none'
    function onMove(ev: MouseEvent) {
      if (!dragRef.current) return
      const w = Math.min(360, Math.max(140, startW.current - (ev.clientX - startX.current)))
      setRightW(w)
    }
    function onUp() {
      dragRef.current = false; document.body.style.cursor = ''; document.body.style.userSelect = ''
      window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp)
  }

  return (
    <div className="flex flex-1 overflow-hidden min-w-0">
      {/* ── Chat column ── */}
      <div className="flex flex-1 flex-col overflow-hidden min-w-[320px] bg-[#0e0e11]">
        {/* Header: tabs + capsule (去框化，transparent) */}
        <header className="flex-shrink-0 flex items-center gap-2 px-3 pt-1 bg-transparent min-h-[44px]">
          <TabBar />
          <BotCapsule />
        </header>

        {/* Messages */}
        <div ref={bodyRef} onScroll={handleScroll} className="relative flex-1 overflow-y-auto overscroll-contain px-5 py-4 flex flex-col gap-5">
          {msgs.length === 0 && !sending
            ? <EmptyChatState botName={bot?.name ?? 'Bot'} sign={bot?.sign ?? ''} />
            : <>
                <DaySeparator label="今天" />
                {msgs.map((msg, i) => <MsgBubble key={i} msg={msg} />)}
              </>
          }
          {sending && (
            <div className="self-start flex items-center gap-3 max-w-[640px]">
              <div className="w-8 h-8 rounded-full bg-[#22222c] bg-cover bg-center flex-shrink-0"
                style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }} />
              <div className="rounded-[10px] rounded-tl-[6px] px-3 py-2 bg-[#1a1a22] border border-[#22222c] text-[#7c9ef8] animate-[blink_900ms_step-end_infinite]">▍</div>
            </div>
          )}
          {showJump && <JumpToLatest onClick={jumpToLatest} />}
        </div>

        {/* Footer: input (去框化，transparent) */}
        <footer className="flex-shrink-0 px-5 pb-3 pt-2 bg-transparent flex flex-col gap-2">
          <div>
            <textarea
              ref={textareaRef}
              value={input}
              onChange={e => { setInput(e.target.value); autoGrow() }}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }}
              rows={1}
              placeholder="输入消息，Enter 发送，Shift+Enter 换行"
              aria-label="消息输入框"
              className="w-full resize-none min-h-[40px] max-h-[130px] px-3 py-2 text-[14px] text-[#e8e8f0] bg-[#1a1a22] border border-[#22222c] rounded-[10px] outline-none leading-relaxed placeholder:text-[#3e3e4e] focus:border-[#7c9ef8] transition-colors duration-[180ms]"
            />
          </div>
          <div className="flex items-center gap-2 flex-nowrap">
            <button type="button" title="附加文件"
              onClick={() => alert('附加文件（第三阶段后端联通后启用）')}
              className="flex items-center px-2 py-1 rounded-md text-[12px] text-[#5a5a70] bg-[#1a1a22] border border-[#22222c] hover:bg-[#22222c] hover:text-[#c8c8d8] hover:border-[#3e3e4e] transition-colors duration-[180ms] flex-shrink-0">
              <span className="text-[13px]">⊕</span>
            </button>
            <Dropdown id="perm" label="权限" icon="🛡" options={PERM_OPTIONS} selected={selPerm} onSelect={setSelPerm} />
            <div className="flex-1" />
            <Dropdown id="model" label="模型" icon="◈" options={MODEL_OPTIONS} selected={selModel} onSelect={setSelModel} />
            <CtxRing frac={ctxFrac} model={selModel} />
            <button type="button" onClick={send} disabled={sending}
              className="flex-shrink-0 px-4 py-1.5 text-[13px] font-semibold text-[#0e0e11] bg-[#7c9ef8] rounded-md hover:opacity-90 active:scale-[.97] disabled:opacity-40 disabled:cursor-not-allowed transition-[opacity,transform] duration-[180ms]">
              发送
            </button>
          </div>
        </footer>
      </div>

      {/* Right drag handle */}
      <div onMouseDown={onRightDragDown}
        className="w-1 flex-shrink-0 cursor-col-resize hover:bg-[#7c9ef8]/50 transition-colors duration-[180ms]" />

      {/* Right panel */}
      <RightPanel />
    </div>
  )
}
