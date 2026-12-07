import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, FileCode, RefreshCw } from 'lucide-react'
import { TEAM_BOTS, MOCK_STREAM, STATUS_COLOR, type StreamItem, type TraceBlock, type FileDiff, type TeamBot } from './chatData'
import type { LiveMessage, LiveTraceStep } from '../../types/api'
import { DotAvatar } from './StatusIsland'

// ── A2A 交接条 ───────────────────────────────────────────────────────────
function HandoffStrip({ item }: { item: Extract<StreamItem, { kind: 'handoff' }> }) {
  const from = TEAM_BOTS.find(b => b.id === item.fromId)
  const to   = TEAM_BOTS.find(b => b.id === item.toId)
  return (
    <div className="flex items-center gap-2 py-1 px-2 select-none" aria-label="任务交接">
      <div className="flex-1 h-px bg-[#262626]" />
      <span className="text-[11px] text-zinc-500 whitespace-nowrap">
        {from?.name ?? item.fromId}
        <span className="mx-1.5 text-zinc-600">──</span>
        交接任务：{item.task}
        <span className="mx-1.5 text-zinc-600">──▶</span>
        {to?.name ?? item.toId}
      </span>
      <div className="flex-1 h-px bg-[#262626]" />
    </div>
  )
}

// ── Trace 卡 ─────────────────────────────────────────────────────────────
function TraceCard({ trace }: { trace: TraceBlock }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full text-left flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#161616]/70 hover:bg-[#161616] text-xs text-zinc-400 transition-colors"
      >
        <span className="flex-1">已执行 {trace.steps.length} 步 · {trace.summary} · {trace.total}</span>
        <ChevronDown size={12} strokeWidth={1.75} className={`text-zinc-600 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-1 ml-3 flex flex-col gap-1 border-l border-[#262626] pl-3 py-1">
          {trace.steps.map((s, i) => (
            <div key={i} className="flex items-start gap-2 text-[11px] text-zinc-400">
              <Check size={10} strokeWidth={2.5} className="mt-0.5 text-[#10B981] shrink-0" />
              <span className="font-mono text-zinc-300">{s.tool}</span>
              <span className="text-zinc-500 flex-1 min-w-0 truncate">{s.args}</span>
              <span className="text-zinc-600 shrink-0">{s.dur}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── 文件 Diff 卡 ─────────────────────────────────────────────────────────
function FileDiffCard({ diff, onOpen }: { diff: FileDiff; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mt-2 w-full max-w-[320px] bg-[#161616] border border-[#262626] hover:border-zinc-600 rounded-xl px-3.5 py-2 flex items-center justify-between transition-colors text-left"
    >
      <div className="flex items-center gap-2">
        <FileCode size={14} strokeWidth={1.75} className="text-zinc-500 shrink-0" />
        <span className="text-[12px] text-zinc-200">{diff.file}</span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span className="text-[12px] font-mono text-[#10B981]">+{diff.add}</span>
        <span className="text-[12px] font-mono text-[#EF4444]">-{diff.del}</span>
        <span className="text-[11px] text-zinc-500 ml-1">查看 Diff →</span>
      </div>
    </button>
  )
}

// ── Live Trace Card (real data from SSE) ─────────────────────────────────
function LiveTraceCard({ steps }: { steps: LiveTraceStep[] }) {
  const [open, setOpen] = useState(false)
  if (!steps.length) return null
  const totalMs = steps.reduce((s, t) => s + (t.durMs ?? 0), 0)
  const totalStr = steps.some(step => step.durMs !== null) ? `${totalMs}ms` : '…'
  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full text-left flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#161616]/70 hover:bg-[#161616] text-xs text-zinc-400 transition-colors"
      >
        <span className="flex-1">已执行 {steps.length} 步 · {totalStr}</span>
        <ChevronDown size={12} strokeWidth={1.75} className={`text-zinc-600 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-1 ml-3 flex flex-col gap-1 border-l border-[#262626] pl-3 py-1">
          {steps.map((s, i) => (
            <div key={i} className="flex items-start gap-2 text-[11px] text-zinc-400">
              <Check size={10} strokeWidth={2.5} className="mt-0.5 text-[#10B981] shrink-0" />
              <span className="font-mono text-zinc-300">{s.tool}</span>
              <span className="text-zinc-500 flex-1 min-w-0 truncate">{s.args}</span>
              <span className="text-zinc-600 shrink-0">{s.durMs != null ? `${s.durMs}ms` : '…'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── 轻量安全 Markdown 渲染（纯 React JSX，绝不使用 HTML 注入）─────────────
function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx} className="font-semibold text-zinc-50">{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="px-1.5 py-0.5 rounded bg-[#1A1A1E] border border-[#262626] font-mono text-[12.5px] text-[#34D399]">
          {part.slice(1, -1)}
        </code>
      )
    }
    return <span key={idx}>{part}</span>
  })
}

function SafeMarkdown({ text }: { text: string }) {
  const blocks = text.split(/(```[\s\S]*?```)/g)
  return (
    <>
      {blocks.map((block, bIdx) => {
        if (block.startsWith('```') && block.endsWith('```') && block.length >= 6) {
          const inner = block.slice(3, -3).replace(/^[A-Za-z0-9_-]*\r?\n/, '')
          return (
            <pre key={bIdx} className="my-2 px-3.5 py-2.5 rounded-xl bg-[#111113] border border-[#262626] overflow-x-auto font-mono text-[12.5px] text-zinc-200 leading-relaxed">
              <code>{inner}</code>
            </pre>
          )
        }
        return <span key={bIdx}>{renderInlineMarkdown(block)}</span>
      })}
    </>
  )
}

// ── Live Bot Bubble ───────────────────────────────────────────────────────
function LiveBotBubble({ msg, bot, showTrace, onOpenBot, onRetry }: {
  msg: LiveMessage
  bot: TeamBot
  showTrace: boolean
  onOpenBot: (id: string) => void
  onRetry?: () => void
}) {
  const dotColor = STATUS_COLOR[bot.status]
  return (
    <div className="flex flex-col max-w-[640px] self-start w-full">
      <div
        className="flex items-center gap-2 mb-2 cursor-pointer group"
        onClick={() => onOpenBot(bot.id)}
        role="button" tabIndex={0}
        onKeyDown={e => e.key === 'Enter' && onOpenBot(bot.id)}
      >
        <DotAvatar color={bot.color} size={26} />
        <span className="text-[13px] font-medium text-zinc-200 group-hover:text-zinc-50 transition-colors">{bot.name}</span>
        <span className="text-[11px] text-zinc-500">{bot.baseRole}</span>
        {msg.time && <span className="text-[11px] text-zinc-600">{msg.time}</span>}
        <span className="w-1.5 h-1.5 rounded-full shrink-0 ml-0.5" style={{ backgroundColor: dotColor }} />
      </div>

      {showTrace && msg.traceSteps && msg.traceSteps.length > 0 && (
        <LiveTraceCard steps={msg.traceSteps} />
      )}

      <div className="text-[14px] text-zinc-100 leading-relaxed whitespace-pre-wrap pl-0.5">
        <SafeMarkdown text={msg.text} />
        {msg.isStreaming && (
          <span className="inline-block w-[2px] h-[14px] ml-0.5 bg-zinc-400 align-middle" style={{ animation: 'keycapBreath4 1s ease-in-out infinite' }} />
        )}
      </div>

      {msg.error && (
        <div className="mt-2 flex items-center gap-2 text-[12px] text-[#EF4444]">
          <span>{msg.error.message}</span>
          {msg.error.retryable && onRetry && (
            <button type="button" onClick={onRetry}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#161616] border border-[#262626] text-zinc-300 hover:border-zinc-500 transition-colors">
              <RefreshCw size={11} strokeWidth={1.75} />一键重试
            </button>
          )}
        </div>
      )}
    </div>
  )
}

// ── Live User Bubble ──────────────────────────────────────────────────────
function LiveUserBubble({ msg }: { msg: LiveMessage }) {
  return (
    <div className="flex justify-end gap-3 max-w-[640px] self-end">
      <div className="bg-[#161616] border border-[#262626] text-zinc-100 text-[14px] px-4 py-2.5 rounded-2xl rounded-tr-sm max-w-[75%] leading-relaxed">
        {msg.text}
      </div>
    </div>
  )
}
function UserBubble({ item }: { item: Extract<StreamItem, { kind: 'user' }> }) {
  return (
    <div className="flex justify-end gap-3 max-w-[640px] self-end">
      <div className="relative">
        {item.note && (
          <div className="text-[11px] text-zinc-500 mb-1 text-right pr-1">中途补充</div>
        )}
        <div className="bg-[#161616] border border-[#262626] text-zinc-100 text-[14px] px-4 py-2.5 rounded-2xl rounded-tr-sm max-w-[75%] leading-relaxed">
          {item.text}
        </div>
      </div>
    </div>
  )
}

// ── Bot 消息 ─────────────────────────────────────────────────────────────
function BotMessage({ item, showTrace, onOpenBot, onOpenFiles }: {
  item: Extract<StreamItem, { kind: 'bot' }>
  showTrace: boolean
  onOpenBot: (id: string) => void
  onOpenFiles: () => void
}) {
  const bot = TEAM_BOTS.find(b => b.id === item.botId) ?? TEAM_BOTS[0]
  const dotColor = STATUS_COLOR[bot.status]

  return (
    <div className="flex flex-col max-w-[640px] self-start w-full">
      <div
        className="flex items-center gap-2 mb-2 cursor-pointer group"
        onClick={() => onOpenBot(bot.id)}
        role="button" tabIndex={0}
        onKeyDown={e => e.key === 'Enter' && onOpenBot(bot.id)}
      >
        <DotAvatar color={bot.color} size={26} />
        <span className="text-[13px] font-medium text-zinc-200 group-hover:text-zinc-50 transition-colors">{bot.name}</span>
        <span className="text-[11px] text-zinc-500">{bot.baseRole}</span>
        <span className="text-[11px] text-zinc-600">{item.time}</span>
        <span className="w-1.5 h-1.5 rounded-full shrink-0 ml-0.5" style={{ backgroundColor: dotColor }} />
      </div>

      {item.trace && showTrace && <TraceCard trace={item.trace} />}

      <div className="text-[14px] text-zinc-100 leading-relaxed whitespace-pre-wrap pl-0.5">
        {item.text}
      </div>

      {item.fileDiff && <FileDiffCard diff={item.fileDiff} onOpen={onOpenFiles} />}
    </div>
  )
}

// ── 消息流 ───────────────────────────────────────────────────────────────
export function MessageStream({ showTrace, showHandoff, onOpenBot, onOpenFiles, liveMessages, chatMode, bot, onRetry }: {
  showTrace: boolean
  showHandoff: boolean
  onOpenBot: (id: string) => void
  onOpenFiles: () => void
  liveMessages: LiveMessage[]
  chatMode: 'single' | 'group'
  bot: TeamBot
  onRetry?: () => void
}) {
  const bottomRef = useRef<HTMLDivElement>(null)
  const isGroup = chatMode === 'group'
  const lastMessage = liveMessages[liveMessages.length - 1]

  useEffect(() => {
    if (!isGroup && lastMessage) bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [isGroup, lastMessage])

  return (
    <div className="flex-1 overflow-y-auto px-4 pt-[76px] pb-6 [&::-webkit-scrollbar]:hidden">
      <div className="max-w-[1200px] w-full mx-auto px-12 flex flex-col gap-5">
        {!isGroup && liveMessages.length > 0 ? (
          liveMessages.map(msg => {
            if (msg.kind === 'user') return <LiveUserBubble key={msg.id} msg={msg} />
            return (
              <LiveBotBubble
                key={msg.id}
                msg={msg}
                bot={bot}
                showTrace={showTrace}
                onOpenBot={onOpenBot}
                onRetry={msg === lastMessage ? onRetry : undefined}
              />
            )
          })
        ) : isGroup ? (
          <>
            {MOCK_STREAM.map((item, i) => {
              if (item.kind === 'user') return <UserBubble key={i} item={item} />
              if (item.kind === 'handoff') {
                if (!showHandoff) return null
                return <HandoffStrip key={i} item={item} />
              }
              return (
                <BotMessage
                  key={i}
                  item={item}
                  showTrace={showTrace}
                  onOpenBot={onOpenBot}
                  onOpenFiles={onOpenFiles}
                />
              )
            })}
          </>
        ) : (
          /* 单聊空态 */
          <div className="flex flex-col items-center justify-center h-full pt-24 gap-3 select-none">
            <DotAvatar color={bot.color} size={40} />
            <span className="text-[14px] text-zinc-200">{bot.name} 1v1</span>
            <span className="text-[13px] text-zinc-500">发送消息开始对话</span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  )
}
