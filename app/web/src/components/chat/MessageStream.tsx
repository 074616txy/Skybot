import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, FileText, GitBranch, MoreHorizontal, RefreshCw, RotateCcw, RotateCw } from 'lucide-react'
import { STATUS_COLOR, type TeamBot } from './chatData'
import type { ApprovalScope, InboxItemRecord, LiveMessage, LiveTraceStep } from '../../types/api'
import { DotAvatar } from './StatusIsland'
import { BotProposalCard } from './BotProposalCard'
import { TaskDispatchStrip } from './TaskDispatchStrip'
import { getNailongSpriteStyle } from './EmojiPicker'
import { useBotStore, toTeamBot } from '../../stores/botStore'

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

const RICH_TOKEN_RE = /(\[sticker:nailong:[0-3]_[0-8]\]|\[emoji_img:\/api\/emojis\/custom\/[^\s|\]]+\|[^\]]*\]|\[attachment:(?:video|image|file)\|\/api\/attachments\/[^\s|\]]+\|[^\]]*\])/g

function RichMessageContent({ text }: { text: string }) {
  const segments = text.split(RICH_TOKEN_RE)
  return (
    <div className="flex flex-col gap-1.5">
      {segments.map((seg, idx) => {
        if (!seg) return null
        const stickerMatch = /^\[sticker:nailong:([0-3])_([0-8])\]$/.exec(seg)
        if (stickerMatch) {
          const r = Number(stickerMatch[1])
          const c = Number(stickerMatch[2])
          return (
            <div
              key={idx}
              data-bubble-sticker={`nailong:${r}_${c}`}
              className="inline-block w-16 h-16 rounded-xl bg-[#111114]/80 border border-[#262626] p-1.5"
              title="奶龙与小伙伴贴纸"
            >
              <span className="block w-full h-full rounded-lg" style={getNailongSpriteStyle(r, c)} />
            </div>
          )
        }
        const emojiImgMatch = /^\[emoji_img:(\/api\/emojis\/custom\/[^\s|\]]+)\|([^\]]*)\]$/.exec(seg)
        if (emojiImgMatch) {
          const [, url, label] = emojiImgMatch
          return (
            <div
              key={idx}
              data-bubble-custom-emoji="true"
              className="inline-block w-20 h-20 rounded-xl bg-[#111114]/80 border border-[#262626] p-1.5"
            >
              <img src={url} alt={label || '自定义表情'} className="w-full h-full object-contain rounded-lg" />
            </div>
          )
        }
        const attMatch = /^\[attachment:(video|image|file)\|(\/api\/attachments\/[^\s|\]]+)\|([^\]]*)\]$/.exec(seg)
        if (attMatch) {
          const [, kind, url, filename] = attMatch
          if (kind === 'video') {
            return (
              <div
                key={idx}
                data-bubble-video-attachment="true"
                className="rounded-xl bg-[#111114] border border-[#262626] overflow-hidden max-w-[360px]"
              >
                <video src={url} controls preload="metadata" className="w-full max-h-60 bg-black" />
                <div className="px-2.5 py-1.5 text-[11px] text-zinc-400 flex items-center justify-between gap-2 border-t border-[#222226]">
                  <span className="truncate">{filename || '录屏视频.webm'}</span>
                  <a href={url} download={filename || undefined} className="text-[#10B981] hover:underline shrink-0">
                    下载
                  </a>
                </div>
              </div>
            )
          }
          if (kind === 'image') {
            return (
              <a key={idx} href={url} target="_blank" rel="noreferrer" className="inline-block max-w-[280px] rounded-xl overflow-hidden border border-[#262626]">
                <img src={url} alt={filename || '图片附件'} className="max-h-56 object-contain bg-[#111114]" />
              </a>
            )
          }
          return (
            <a
              key={idx}
              href={url}
              download={filename || undefined}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111114] border border-[#262626] hover:border-[#10B981]/50 text-[12px] text-zinc-200 w-fit"
            >
              <FileText size={13} className="text-[#10B981] shrink-0" />
              <span className="truncate max-w-[240px]">{filename || '附件'}</span>
            </a>
          )
        }
        const trimmed = seg.trim()
        if (!trimmed && segments.length > 1) return null
        return (
          <div key={idx} className="whitespace-pre-wrap break-words">
            <SafeMarkdown text={seg} />
          </div>
        )
      })}
    </div>
  )
}

// ── Live Bot Bubble ───────────────────────────────────────────────────────
function LiveBotBubble({
  msg,
  bot,
  showTrace,
  isGroup,
  isLatestTurn,
  running,
  onOpenBot,
  onRetry,
  onFork,
  onRerun,
}: {
  msg: LiveMessage
  bot: TeamBot
  showTrace: boolean
  isGroup?: boolean
  isLatestTurn?: boolean
  running?: boolean
  onOpenBot: (id: string) => void
  onRetry?: () => void
  onFork?: () => void
  onRerun?: () => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const dotColor = STATUS_COLOR[bot.status]

  useEffect(() => {
    if (!menuOpen) return
    function onDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menuOpen])

  const canOperate = !isGroup && !msg.isStreaming && (!!onFork || !!onRerun)

  return (
    <div className="group/bot flex flex-col max-w-[640px] self-start w-full">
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

      <div className="text-[14px] text-zinc-100 leading-relaxed pl-0.5">
        <RichMessageContent text={msg.text} />
        {msg.isStreaming && (
          <span className="inline-block w-[2px] h-[14px] ml-0.5 bg-zinc-400 align-middle" style={{ animation: 'keycapBreath4 1s ease-in-out infinite' }} />
        )}
      </div>

      {canOperate && (
        <div ref={menuRef} className="relative mt-1.5 pl-0.5 flex items-center gap-1">
          <button
            type="button"
            data-msg-more="true"
            aria-label="更多消息操作"
            title="分叉或重跑"
            onClick={() => setMenuOpen(v => !v)}
            className="h-6 px-1.5 rounded-md text-zinc-600 hover:text-zinc-200 hover:bg-[#161616] opacity-70 group-hover/bot:opacity-100 transition-all inline-flex items-center gap-1 cursor-pointer"
          >
            <MoreHorizontal size={13} />
          </button>

          {menuOpen && (
            <div className="absolute left-0 top-7 z-40 w-48 rounded-xl bg-[#141619] border border-[#26292E] shadow-2xl p-1 flex flex-col gap-0.5">
              {onFork && (
                <button
                  type="button"
                  data-action-fork="true"
                  onClick={() => { setMenuOpen(false); onFork() }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-200 hover:bg-[#22262C] flex items-center gap-2 text-left cursor-pointer"
                >
                  <GitBranch size={13} className="text-[#10B981] shrink-0" />
                  <span>从这里开新会话</span>
                </button>
              )}
              {onRerun && (
                <button
                  type="button"
                  data-action-rerun="true"
                  disabled={!!running}
                  onClick={() => { setMenuOpen(false); onRerun() }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-200 hover:bg-[#22262C] disabled:opacity-40 flex items-center gap-2 text-left cursor-pointer"
                >
                  <RotateCw size={13} className="text-[#F59E0B] shrink-0" />
                  <span>{isLatestTurn ? '重新运行' : '重新运行（丢弃后续）'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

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
function LiveUserBubble({
  msg,
  canRollback,
  onRollback,
}: {
  msg: LiveMessage
  canRollback?: boolean
  onRollback?: () => void
}) {
  return (
    <div className="group/user flex flex-col items-end gap-1 w-full">
      {msg.isSteer && (
        <span
          data-steer-badge="true"
          className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[#10B981]/15 text-[#34D399] border border-[#10B981]/35"
        >
          引导
        </span>
      )}
      <div className="flex items-end justify-end gap-1.5 w-full">
        {canRollback && onRollback && (
          <button
            type="button"
            data-action-rollback="true"
            onClick={onRollback}
            title="回退到此处"
            className="h-6 px-2 rounded-lg bg-[#161616] border border-[#262626] text-[11px] text-zinc-400 hover:text-[#F59E0B] hover:border-[#F59E0B]/40 opacity-0 group-hover/user:opacity-100 focus:opacity-100 transition-all inline-flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <RotateCcw size={10} />
            <span>回退</span>
          </button>
        )}
        <div
          className={`bg-[#161616] border text-zinc-100 text-[14px] px-4 py-2.5 rounded-2xl rounded-tr-sm max-w-[75%] leading-relaxed break-words ${
            msg.isSteer ? 'border-[#10B981]/35' : 'border-[#262626]'
          }`}
        >
          <RichMessageContent text={msg.text} />
        </div>
      </div>
    </div>
  )
}

// ── Live Handoff Strip (P2 + DS-2 接力分割线) ─────────────────────────────
function LiveHandoffStrip({ msg, bots }: { msg: LiveMessage; bots: TeamBot[] }) {
  const fromBot = bots.find(b => b.id === msg.fromBot)
  const toBot = bots.find(b => b.id === msg.toBot)
  const fromName = fromBot?.name ?? msg.fromBot ?? '项目管理 Bot'
  const toName = toBot?.name ?? msg.toBot ?? '子 Bot'
  return (
    <div
      data-studio-handoff-divider="true"
      className="flex items-center gap-2.5 py-1.5 px-2 select-none"
      aria-label="任务交接"
    >
      <div className="flex-1 h-px border-t border-dashed border-cyan-500/35" />
      <div
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#111318] border border-cyan-500/30 text-[11px] text-zinc-300 max-w-[85%]"
        title={msg.reason || msg.task}
      >
        <DotAvatar color={fromBot?.color ?? '#06B6D4'} size={13} />
        <span className="font-medium text-cyan-200 shrink-0">{fromName}</span>
        <span className="text-zinc-500 shrink-0">→</span>
        <span className="text-zinc-300 truncate">交接任务：{msg.task || '协作接力'}</span>
        <span className="text-zinc-500 shrink-0">→</span>
        <DotAvatar color={toBot?.color ?? '#10B981'} size={13} />
        <span className="font-medium text-[#6EE7B7] shrink-0">{toName}</span>
      </div>
      <div className="flex-1 h-px border-t border-dashed border-cyan-500/35" />
    </div>
  )
}

// ── Live Compact Strip (B2-3 上下文压缩记录条) ───────────────────────────────
function LiveCompactStrip({ msg }: { msg: LiveMessage }) {
  const [expanded, setExpanded] = useState(false)
  const meta = msg.compactMeta
  if (!meta) return null
  const reasonLabel = meta.reason === 'auto' ? '自动阈值压缩' : '手动 /compact'

  return (
    <div
      data-compact-record="true"
      className="my-1 rounded-xl bg-[#111214] border border-[#10B981]/30 px-3.5 py-2.5 flex flex-col gap-1.5"
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 text-[12px]">
          <span className="px-2 py-0.5 rounded-full bg-[#10B981]/15 border border-[#10B981]/35 text-[#34D399] text-[10.5px] font-medium">
            {reasonLabel}
          </span>
          <span className="text-zinc-200 font-medium">
            已压缩 {meta.compacted_count} 条历史 · 腾出 {meta.freed_tokens} tokens
          </span>
          <span className="text-[11px] font-mono text-zinc-500">
            ({meta.before_tokens} → {meta.after_tokens})
          </span>
        </div>
        {meta.summary && (
          <button
            type="button"
            onClick={() => setExpanded(v => !v)}
            className="text-[11px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
          >
            <span>{expanded ? '收起摘要' : '查看摘要'}</span>
            <ChevronDown size={11} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>
      {expanded && meta.summary && (
        <div className="text-[11.5px] text-zinc-400 whitespace-pre-wrap leading-relaxed border-t border-[#262626] pt-1.5">
          {meta.summary}
        </div>
      )}
    </div>
  )
}

// ── Live Approval Card (树苗阶段 #1 + B2-3 三态审批：仅本次 / 本会话内 / 拒绝) ──
function LiveApprovalCard({
  msg,
  onResolve,
}: {
  msg: LiveMessage
  onResolve?: (approvalId: string, decision: 'approved' | 'rejected', scope?: ApprovalScope) => void
}) {
  const status = msg.approvalStatus ?? 'pending'
  const riskLabel =
    msg.approvalRisk === 'exec' ? '命令执行'
    : msg.approvalRisk === 'write' ? '文件写入'
    : '工作区读取'
  const argsText = (() => {
    try {
      const s = JSON.stringify(msg.approvalArgs ?? {}, null, 2)
      return s.length > 260 ? s.slice(0, 260) + '\n…' : s
    } catch {
      return '{}'
    }
  })()

  const borderClass =
    status === 'pending' ? 'border-[#F59E0B]/50'
    : status === 'approved' ? 'border-[#10B981]/40'
    : 'border-[#EF4444]/40'

  return (
    <div
      data-approval-card={msg.approvalId}
      className={`max-w-[540px] rounded-xl bg-[#161616] border ${borderClass} p-3.5 flex flex-col gap-2.5 shadow-lg`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium shrink-0 ${
              msg.approvalRisk === 'read'
                ? 'bg-zinc-800 text-zinc-300'
                : 'bg-[#F59E0B]/15 text-[#F59E0B]'
            }`}
          >
            {riskLabel}
          </span>
          <span className="text-[12px] font-mono text-zinc-200 truncate">{msg.approvalTool}</span>
        </div>
        <span className="text-[11px] text-zinc-500 shrink-0">{msg.time}</span>
      </div>

      <div className="text-[12.5px] text-zinc-200 leading-relaxed">
        {msg.approvalSummary || `请求执行工具 ${msg.approvalTool}`}
      </div>

      <pre className="text-[11px] font-mono text-zinc-400 bg-[#0A0A0A] border border-[#262626] rounded-lg px-2.5 py-2 overflow-x-auto whitespace-pre-wrap break-all">
        {argsText}
      </pre>

      <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
        {status === 'pending' ? (
          <>
            <span className="text-[11px] text-[#F59E0B]">等待你的审批确认后继续…</span>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => msg.approvalId && onResolve?.(msg.approvalId, 'rejected', 'once')}
                className="h-7 px-3 rounded-lg text-[11.5px] bg-[#0A0A0A] border border-[#262626] text-zinc-300 hover:border-[#EF4444]/60 hover:text-[#EF4444] transition-colors cursor-pointer"
              >
                拒绝
              </button>
              <button
                type="button"
                onClick={() => msg.approvalId && onResolve?.(msg.approvalId, 'approved', 'once')}
                className="h-7 px-3 rounded-lg text-[11.5px] bg-[#10B981] text-[#0A0A0A] font-medium hover:bg-[#34D399] transition-colors cursor-pointer"
              >
                仅本次允许
              </button>
              <button
                type="button"
                onClick={() => msg.approvalId && onResolve?.(msg.approvalId, 'approved', 'session')}
                className="h-7 px-3 rounded-lg text-[11.5px] bg-[#3B82F6]/20 border border-[#3B82F6]/45 text-[#93C5FD] font-medium hover:bg-[#3B82F6]/30 transition-colors cursor-pointer"
              >
                本会话内允许
              </button>
            </div>
          </>
        ) : (
          <span
            className={`text-[11.5px] font-medium ${
              status === 'approved' ? 'text-[#10B981]' : 'text-[#EF4444]'
            }`}
          >
            {status === 'approved'
              ? (msg.approvalScope === 'session' ? '✓ 已允许（本会话内自动放行）' : '✓ 已仅本次允许')
              : status === 'timeout'
                ? '⏱ 审批超时已取消'
                : '✕ 已拒绝执行'}
          </span>
        )}
      </div>
    </div>
  )
}

// ── 消息流 ───────────────────────────────────────────────────────────────
export function MessageStream({
  showTrace,
  showHandoff,
  onOpenBot,
  liveMessages,
  chatMode,
  bot,
  projectBots,
  isStudioGroup = false,
  studioLeaderBot,
  groupName,
  groupMembers,
  onManageGroupMembers,
  onResolveApproval,
  onRetry,
  hasTopBanner = false,
  welcomeNode,
  resolvingProposalIds,
  onResolveProposal,
  onCustomProposalReply,
  onJumpToBot,
  dispatchedTasks,
  onOpenInboxItem,
  onOpenTaskSession,
  running = false,
  onForkFromMessage,
  onRerunFromMessage,
  onRollbackFromMessage,
}: {
  showTrace: boolean
  showHandoff: boolean
  onOpenBot: (id: string) => void
  onOpenFiles: () => void
  liveMessages: LiveMessage[]
  chatMode: 'single' | 'group'
  bot: TeamBot
  projectBots?: TeamBot[]
  isStudioGroup?: boolean
  studioLeaderBot?: TeamBot
  groupName?: string
  groupMembers?: TeamBot[]
  onManageGroupMembers?: () => void
  onResolveApproval?: (approvalId: string, decision: 'approved' | 'rejected', scope?: ApprovalScope) => void
  onRetry?: () => void
  hasTopBanner?: boolean
  welcomeNode?: ReactNode
  resolvingProposalIds?: Record<string, boolean>
  onResolveProposal?: (proposalId: string, action: 'confirm' | 'reject', selectedItemIds?: string[]) => void
  onCustomProposalReply?: (quoteText: string) => void
  onJumpToBot?: (botId: string, sessionId?: string | null) => void
  dispatchedTasks?: InboxItemRecord[]
  onOpenInboxItem?: (itemId: string) => void
  onOpenTaskSession?: (item: InboxItemRecord) => void
  running?: boolean
  onForkFromMessage?: (persistedIndex: number, msg: LiveMessage) => void
  onRerunFromMessage?: (persistedIndex: number, msg: LiveMessage) => void
  onRollbackFromMessage?: (persistedIndex: number, msg: LiveMessage) => void
}) {
  const bottomRef = useRef<HTMLDivElement>(null)
  const isGroup = chatMode === 'group'
  const lastMessage = liveMessages[liveMessages.length - 1]
  const persistedList = liveMessages.filter(m => m.kind === 'user' || m.kind === 'bot')
  const persistedIdxById: Record<string, number> = {}
  persistedList.forEach((m, idx) => { persistedIdxById[m.id] = idx })
  const lastPersistedBotId = [...persistedList].reverse().find(m => m.kind === 'bot')?.id
  const allBotRecords = useBotStore(s => s.bots)
  const allBots = (() => {
    const map = new Map<string, TeamBot>()
    for (const b of allBotRecords) map.set(b.id, toTeamBot(b))
    for (const pb of projectBots ?? []) map.set(pb.id, pb)
    for (const gm of groupMembers ?? []) if (!map.has(gm.id)) map.set(gm.id, gm)
    return Array.from(map.values())
  })()
  const botColorMap: Record<string, string> = {}
  for (const b of allBots) botColorMap[b.id] = b.color

  const stripTasks: InboxItemRecord[] = (() => {
    if (isGroup) return []
    const base = [...(dispatchedTasks ?? [])]
    for (const msg of liveMessages) {
      if (msg.kind === 'task_dispatch' && msg.dispatchedTask) {
        const dt = msg.dispatchedTask
        if (!base.some(it => it.id === dt.item_id)) {
          base.push({
            id: dt.item_id,
            kind: 'task',
            status: dt.status,
            priority: 'normal',
            title: dt.title,
            body: '',
            bot_id: dt.bot_id,
            bot_name: dt.bot_name,
            session_id: dt.session_id,
            parent_session_id: dt.parent_session_id,
            options: [],
            created_at: '',
            updated_at: '',
          })
        }
      }
    }
    return base
  })()

  useEffect(() => {
    if (lastMessage) bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [lastMessage])

  return (
    <div className={`flex-1 overflow-y-auto px-4 ${hasTopBanner ? 'pt-3' : 'pt-[76px]'} pb-6 [&::-webkit-scrollbar]:hidden`}>
      <div className="max-w-[1200px] w-full mx-auto px-12 flex flex-col gap-5">
        {isStudioGroup && isGroup && studioLeaderBot && (
          <div
            data-studio-pm-pin="true"
            className="rounded-xl bg-[#111318]/90 border border-cyan-500/30 px-3 py-2 flex items-center justify-between gap-2 text-[11.5px]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <DotAvatar color={studioLeaderBot.color} size={18} />
              <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-mono text-[10px] shrink-0">
                PM 统筹
              </span>
              <span className="font-medium text-zinc-100 truncate">{studioLeaderBot.name}</span>
              <span className="text-zinc-500 truncate hidden sm:inline">
                · 未 @ 默认由 PM 先拆解接力，支持 @Bot名 / @文件路径
              </span>
            </div>
            {onManageGroupMembers && (
              <button
                type="button"
                onClick={onManageGroupMembers}
                className="text-[11px] text-cyan-300 hover:underline shrink-0 cursor-pointer"
              >
                成员 ({groupMembers?.length ?? 0})
              </button>
            )}
          </div>
        )}
        {liveMessages.length > 0 ? (
          <>
            {liveMessages.map(msg => {
              const pIdx = persistedIdxById[msg.id] ?? -1
              if (msg.kind === 'user') {
                return (
                  <LiveUserBubble
                    key={msg.id}
                    msg={msg}
                    canRollback={!isGroup && !running && pIdx >= 0 && !!onRollbackFromMessage}
                    onRollback={pIdx >= 0 && onRollbackFromMessage ? () => onRollbackFromMessage(pIdx, msg) : undefined}
                  />
                )
              }
              if (msg.kind === 'approval') {
                return <LiveApprovalCard key={msg.id} msg={msg} onResolve={onResolveApproval} />
              }
              if (msg.kind === 'bot_proposal' && msg.proposal) {
                return (
                  <BotProposalCard
                    key={msg.id}
                    proposal={msg.proposal}
                    resolving={!!resolvingProposalIds?.[msg.proposal.proposal_id]}
                    onConfirm={(pid, sel) => onResolveProposal?.(pid, 'confirm', sel)}
                    onReject={pid => onResolveProposal?.(pid, 'reject')}
                    onCustomReply={txt => onCustomProposalReply?.(txt)}
                    onJumpToBot={(bid, sid) => onJumpToBot?.(bid, sid)}
                    onOpenInboxItem={onOpenInboxItem}
                  />
                )
              }
              if (msg.kind === 'task_dispatch') {
                return null
              }
              if (msg.kind === 'handoff') {
                if (!showHandoff) return null
                return <LiveHandoffStrip key={msg.id} msg={msg} bots={allBots} />
              }
              if (msg.kind === 'bot' && msg.compactMeta) {
                return <LiveCompactStrip key={msg.id} msg={msg} />
              }
              const msgBot = allBots.find(b => b.id === msg.botId) ?? bot
              return (
                <LiveBotBubble
                  key={msg.id}
                  msg={msg}
                  bot={msgBot}
                  showTrace={showTrace}
                  isGroup={isGroup}
                  isLatestTurn={msg.id === lastPersistedBotId}
                  running={running}
                  onOpenBot={onOpenBot}
                  onRetry={!isGroup && msg === lastMessage ? onRetry : undefined}
                  onFork={pIdx >= 0 && onForkFromMessage ? () => onForkFromMessage(pIdx, msg) : undefined}
                  onRerun={pIdx >= 0 && onRerunFromMessage ? () => onRerunFromMessage(pIdx, msg) : undefined}
                />
              )
            })}
            {stripTasks.length > 0 && (
              <TaskDispatchStrip
                tasks={stripTasks}
                botColorMap={botColorMap}
                onOpenInboxItem={id => onOpenInboxItem?.(id)}
                onOpenTaskSession={it => onOpenTaskSession?.(it)}
              />
            )}
          </>
        ) : isGroup ? (
          /* 真实群聊空态 */
          <div className="flex flex-col items-center justify-center h-full pt-20 gap-3 select-none">
            <div className="flex items-center -space-x-2">
              {(groupMembers?.length ? groupMembers : [bot]).slice(0, 5).map(m => (
                <div key={m.id} className="rounded-full ring-2 ring-[#0A0A0A]">
                  <DotAvatar color={m.color} size={34} />
                </div>
              ))}
            </div>
            <span className="text-[14px] text-zinc-200 font-medium">{groupName || '团队主群聊'}</span>
            <span className="text-[12.5px] text-zinc-500 text-center max-w-[360px] leading-relaxed">
              输入 <span className="font-mono text-zinc-300">@Bot名</span> 可点名多位成员依次作答；未 @ 时由 Leader 或首位成员接球，支持自动交接接力。
            </span>
            {onManageGroupMembers && (
              <button
                type="button"
                onClick={onManageGroupMembers}
                className="mt-1 px-3 py-1.5 rounded-lg bg-[#161616] border border-[#262626] hover:border-[#10B981]/60 text-[12px] text-zinc-300 hover:text-zinc-100 transition-colors"
              >
                + 拉 Bot 进群 / 管理成员（当前 {groupMembers?.length ?? 0} 位）
              </button>
            )}
          </div>
        ) : welcomeNode ? (
          welcomeNode
        ) : (
          /* 单聊空态兜底 */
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
