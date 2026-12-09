import { useEffect, useRef, useState } from 'react'
import {
  Activity, ChevronDown, Columns2, Pause, Users, Settings2,
  PanelRight, MoreHorizontal, Inbox, ArrowUpRight,
} from 'lucide-react'
import { TEAM_BOTS, type TeamBot } from './chatData'
import type { StreamPhase } from '../../stores/chatStreamStore'
import type {
  GroupRelayNode,
  InboxItemRecord,
  InboxResolvePayload,
  IslandThemeId,
  StudioPermissionLevel,
  WorkspaceMode,
} from '../../types/api'
import { OrbAvatar3D } from './OrbAvatar3D'

export const ISLAND_THEMES = ['starfield', 'rainstorm', 'sunshine'] as const

const STUDIO_PERM_BAR_COLOR: Record<StudioPermissionLevel, string> = {
  own: '#71717A',
  ask: '#F59E0B',
  'accept-edits': '#06B6D4',
  auto: '#10B981',
  'full-access': '#FB7185',
}

// 记录已自动弹出的阻塞事项 key（id:updated_at），防止轮询时对用户手动暂存收起的事项反复打扰
const AUTO_POPPED_KEYS = new Set<string>()

export type GlobalIslandBucket = 'waiting_reply' | 'failed' | 'completed' | 'running'

export interface GlobalIslandSessionItem {
  key: string
  bucket: GlobalIslandBucket
  title: string
  subtitle: string
  botId?: string
  botName: string
  botColor: string
  sessionId?: string | null
  groupId?: string | null
  projectId?: string | null
  updatedAt: string
  inboxItem?: InboxItemRecord
  isCurrent?: boolean
}

const ISLAND_BUCKET_ORDER: Record<GlobalIslandBucket, number> = {
  waiting_reply: 0,
  failed: 1,
  completed: 2,
  running: 3,
}

export function sortGlobalIslandItems(items: GlobalIslandSessionItem[]): GlobalIslandSessionItem[] {
  return [...items].sort((a, b) => {
    const bDiff = ISLAND_BUCKET_ORDER[a.bucket] - ISLAND_BUCKET_ORDER[b.bucket]
    if (bDiff !== 0) return bDiff
    return (b.updatedAt || '').localeCompare(a.updatedAt || '')
  })
}

const BUCKET_BADGE_STYLE: Record<GlobalIslandBucket, { label: string; className: string }> = {
  waiting_reply: { label: '等你回复', className: 'bg-[#F59E0B]/15 text-[#FCD34D] border-[#F59E0B]/35' },
  failed: { label: '失败', className: 'bg-[#EF4444]/15 text-[#FCA5A5] border-[#EF4444]/35' },
  completed: { label: '已完成', className: 'bg-[#10B981]/15 text-[#6EE7B7] border-[#10B981]/35' },
  running: { label: '运行中', className: 'bg-[#22D3EE]/15 text-[#67E8F9] border-[#22D3EE]/35' },
}

function isComplexOutpostItem(item: InboxItemRecord): boolean {
  if (item.options.length > 4) return true
  if ((item.body || '').trim().length > 260) return true
  return false
}

function InlineOutpostControls({
  item,
  busy,
  onResolve,
  onNavigate,
  onInputFocusChange,
}: {
  item: InboxItemRecord
  busy: boolean
  onResolve: (item: InboxItemRecord, payload: InboxResolvePayload) => void
  onNavigate?: (item: InboxItemRecord) => void
  onInputFocusChange?: (focused: boolean) => void
}) {
  const [replyText, setReplyText] = useState('')

  function submitInlineText() {
    const trimmed = replyText.trim()
    if (!trimmed || busy) return
    onResolve(item, {
      option_id: 'reply',
      decision: 'approved',
      reply_text: trimmed,
      resume_bot: true,
    })
    setReplyText('')
  }

  if (item.kind === 'approval') {
    return (
      <div data-island-inline-reply="true" className="flex flex-wrap items-center justify-center gap-1.5">
        <button
          type="button"
          data-island-approve-once="true"
          disabled={busy}
          onClick={() => onResolve(item, { decision: 'approved', option_id: 'approved', approval_scope: 'once' })}
          className="bg-[#10B981]/15 hover:bg-[#10B981]/25 disabled:opacity-50 border border-[#10B981]/45 rounded-full px-3 py-1.5 text-[11px] font-medium text-[#6EE7B7] transition-colors cursor-pointer"
        >
          ✓ 仅本次允许
        </button>
        <button
          type="button"
          data-island-approve-session="true"
          disabled={busy}
          onClick={() => onResolve(item, {
            decision: 'approved',
            option_id: 'approved_session',
            approval_scope: 'session',
            reply_text: '本会话内允许',
          })}
          className="bg-[#3B82F6]/15 hover:bg-[#3B82F6]/25 disabled:opacity-50 border border-[#3B82F6]/45 rounded-full px-3 py-1.5 text-[11px] font-medium text-[#93C5FD] transition-colors cursor-pointer"
        >
          ✓ 本会话内允许
        </button>
        <button
          type="button"
          data-island-approve-reject="true"
          disabled={busy}
          onClick={() => onResolve(item, { decision: 'rejected', option_id: 'rejected', approval_scope: 'once' })}
          className="bg-white/[0.06] hover:bg-[#EF4444]/20 disabled:opacity-50 border border-white/[0.1] hover:border-[#EF4444]/40 rounded-full px-3 py-1.5 text-[11px] text-zinc-300 hover:text-[#FCA5A5] transition-colors cursor-pointer"
        >
          ✕ 拒绝
        </button>
      </div>
    )
  }

  if (isComplexOutpostItem(item)) {
    return (
      <div data-island-inline-reply="true" className="flex items-center justify-center gap-2">
        {onNavigate && (
          <button
            type="button"
            data-island-goto-session="true"
            onClick={() => onNavigate(item)}
            className="bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/40 rounded-full px-3.5 py-1.5 text-[11px] font-medium text-[#FCD34D] transition-colors cursor-pointer inline-flex items-center gap-1"
          >
            <ArrowUpRight size={12} />
            <span>去会话里回答</span>
          </button>
        )}
      </div>
    )
  }

  if (item.options.length > 0) {
    return (
      <div data-island-inline-reply="true" className="flex flex-wrap items-center justify-center gap-1.5">
        {item.options.slice(0, 4).map(opt => {
          const isPrimary = opt.recommended || opt.style === 'primary'
          const isDanger = opt.style === 'danger'
          return (
            <button
              key={opt.id}
              type="button"
              disabled={busy}
              onClick={() => onResolve(item, { option_id: opt.id, resume_bot: true })}
              className={[
                'rounded-full px-3 py-1.5 text-[11px] transition-colors cursor-pointer disabled:opacity-50 border',
                isPrimary
                  ? 'bg-[#10B981]/15 hover:bg-[#10B981]/25 border-[#10B981]/45 text-[#6EE7B7] font-medium'
                  : isDanger
                    ? 'bg-white/[0.06] hover:bg-[#EF4444]/20 border-white/[0.1] hover:border-[#EF4444]/40 text-zinc-300 hover:text-[#FCA5A5]'
                    : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.1] text-zinc-200',
              ].join(' ')}
            >
              {opt.label}
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <div data-island-inline-reply="true" className="w-full flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={replyText}
          onChange={e => setReplyText(e.target.value)}
          onFocus={() => onInputFocusChange?.(true)}
          onBlur={() => onInputFocusChange?.(false)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submitInlineText()
            }
          }}
          placeholder="就地输入一句回复，回车直接继续…"
          className="flex-1 h-7 px-2.5 rounded-full bg-white/[0.06] border border-white/[0.12] focus:border-[#10B981]/60 outline-none text-[11px] text-zinc-100 placeholder:text-zinc-500"
        />
        <button
          type="button"
          disabled={busy || !replyText.trim()}
          onClick={submitInlineText}
          className="h-7 px-3 rounded-full bg-[#10B981]/20 hover:bg-[#10B981]/30 disabled:opacity-40 border border-[#10B981]/45 text-[11px] font-medium text-[#6EE7B7] transition-colors cursor-pointer shrink-0"
        >
          直答
        </button>
      </div>
      <div className="flex items-center justify-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => onResolve(item, { option_id: 'confirm', decision: 'approved', resume_bot: true })}
          className="bg-[#10B981]/15 hover:bg-[#10B981]/25 disabled:opacity-50 border border-[#10B981]/45 rounded-full px-3 py-1 text-[10.5px] font-medium text-[#6EE7B7] transition-colors cursor-pointer"
        >
          ✓ 确认继续
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onResolve(item, { option_id: 'defer', decision: 'rejected', resume_bot: false })}
          className="bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-50 border border-white/[0.1] rounded-full px-3 py-1 text-[10.5px] text-zinc-300 transition-colors cursor-pointer"
        >
          ✕ 暂缓
        </button>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate(item)}
            className="text-[10.5px] text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-0.5 cursor-pointer"
          >
            <span>去会话里回答</span>
            <ArrowUpRight size={10} />
          </button>
        )}
      </div>
    </div>
  )
}

export interface ChatWorkspaceCallbacks {
  onOpenRightDrawer: (tab: 'bot' | 'files', botId?: string) => void
}

// ── 豆豆眼头像 ──────────────────────────────────────────────────────────────
export function DotAvatar({ color, size = 22, dim = false }: { color: string; size?: number; dim?: boolean }) {
  return (
    <div
      style={{ width: size, height: size, backgroundColor: color, borderRadius: '50%', flexShrink: 0, opacity: dim ? 0.45 : 1 }}
      className="flex items-center justify-center gap-[3px] transition-opacity"
    >
      <div style={{ width: 3, height: 4, backgroundColor: '#1a1008', borderRadius: 1 }} />
      <div style={{ width: 3, height: 4, backgroundColor: '#1a1008', borderRadius: 1 }} />
    </div>
  )
}

function StatusDot({ status }: { status: TeamBot['status'] }) {
  if (status === 'running') return <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
  if (status === 'online')  return <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] shrink-0" />
  return <span className="w-1.5 h-1.5 rounded-full bg-zinc-600 shrink-0" />
}

// ── 7 状态数据 ──────────────────────────────────────────────────────────────
const ISLAND_STATES = [
  { id: 'ready',     label: 'READY',     glow: '#10B981', sub: 'All bots standing by' },
  { id: 'coding',    label: 'CODING',    glow: '#F59E0B', sub: 'Editing SecondarySidebar.tsx' },
  { id: 'chatting',  label: 'CHATTING',  glow: '#22D3EE', sub: 'Streaming reply...' },
  { id: 'thinking',  label: 'THINKING',  glow: '#A855F7', sub: 'Analyzing architecture' },
  { id: 'searching', label: 'SEARCHING', glow: '#38BDF8', sub: 'Querying knowledge base' },
  { id: 'handoff',   label: 'HANDOFF',   glow: '#FB7185', sub: '橘栀 → 紫璃' },
  { id: 'approve',   label: 'APPROVE',   glow: '#EF4444', sub: 'Awaiting your approval' },
] as const
type StateId = typeof ISLAND_STATES[number]['id'] | 'error' | 'needs_you'
type IslandState = { id: StateId; label: string; glow: string; sub: string }

const LIVE_STATES: Record<StreamPhase, IslandState> = {
  idle:         { id: 'ready',    label: 'READY',        glow: '#10B981', sub: '等待消息' },
  thinking:     { id: 'thinking', label: 'THINKING',     glow: '#A855F7', sub: '正在思考…' },
  tool_running: { id: 'coding',   label: 'TOOL RUNNING', glow: '#F59E0B', sub: '正在调用工具' },
  responding:   { id: 'chatting', label: 'RESPONDING',   glow: '#22D3EE', sub: '正在输出…' },
  handoff:      { id: 'handoff',  label: 'HANDOFF',      glow: '#FB7185', sub: '任务交接中' },
  error:        { id: 'error',    label: 'ERROR',        glow: '#EF4444', sub: '生成失败' },
}

const APPROVE_OUTPOST_STATE: IslandState = {
  id: 'approve',
  label: 'APPROVE',
  glow: '#EF4444',
  sub: '高危操作等待审批',
}

const NEEDS_YOU_OUTPOST_STATE: IslandState = {
  id: 'needs_you',
  label: 'NEEDS YOU',
  glow: '#F59E0B',
  sub: '需要你的决策',
}

const WORKING_OUTPOST_STATE: IslandState = {
  id: 'thinking',
  label: 'WORKING',
  glow: '#A855F7',
  sub: '后台推进中',
}

// ── 状态图标（纯内联 SVG）────────────────────────────────────────────────────
function StateIcon({ id, glow }: { id: StateId; glow: string }) {
  if (id === 'error') return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke={glow} strokeLinecap="round">
      <circle cx="7" cy="7" r="5" />
      <path d="M7 4.5v3m0 1.8v.2" />
    </svg>
  )
  if (id === 'ready') return (
    <svg width="14" height="14" viewBox="0 0 14 14">
      <circle cx="7" cy="7" r="4.5" fill={glow} opacity="0.9">
        <animate attributeName="r" values="4.5;3.2;4.5" dur="2s" repeatCount="indefinite" />
        <animate attributeName="opacity" values="0.9;0.5;0.9" dur="2s" repeatCount="indefinite" />
      </circle>
    </svg>
  )
  if (id === 'coding') return (
    <svg width="14" height="14" viewBox="0 0 14 14">
      <rect x="1.5" y="2.5" width="11" height="9" rx="1.5" fill="none" stroke={glow} strokeWidth="1.1" opacity="0.9" />
      <text x="3" y="9.5" fontSize="5.5" fill={glow} fontFamily="monospace" opacity="0.9">&gt;_</text>
      <rect x="8.5" y="6.5" width="1" height="3" rx="0.5" fill={glow} opacity="0.9">
        <animate attributeName="opacity" values="0.9;0;0.9" dur="1s" repeatCount="indefinite" />
      </rect>
    </svg>
  )
  if (id === 'chatting') return (
    <svg width="14" height="14" viewBox="0 0 14 14">
      {[2, 4, 6, 8, 10].map((x, i) => (
        <rect key={x} x={x} y="4" width="1.5" height="6" rx="0.75" fill={glow} opacity="0.9">
          <animate attributeName="height" values="6;3;6" dur="0.8s" begin={`${i * 0.15}s`} repeatCount="indefinite" />
          <animate attributeName="y" values="4;5.5;4" dur="0.8s" begin={`${i * 0.15}s`} repeatCount="indefinite" />
        </rect>
      ))}
    </svg>
  )
  if (id === 'thinking') return (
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
  if (id === 'searching') return (
    <svg width="14" height="14" viewBox="0 0 14 14">
      <circle cx="7" cy="7" r="5.5" fill="none" stroke={glow} strokeWidth="0.8" opacity="0.35" />
      <circle cx="7" cy="7" r="3.5" fill="none" stroke={glow} strokeWidth="0.7" opacity="0.3" />
      <line x1="7" y1="1.5" x2="7" y2="12.5" stroke={glow} strokeWidth="0.8" opacity="0.6" strokeLinecap="round">
        <animateTransform attributeName="transform" type="rotate" from="0 7 7" to="360 7 7" dur="2.5s" repeatCount="indefinite" />
      </line>
    </svg>
  )
  if (id === 'handoff') return (
    <svg width="14" height="14" viewBox="0 0 14 14">
      <path d="M2 5 L7 5 M5 3 L7 5 L5 7" stroke={glow} strokeWidth="1.2" fill="none" strokeLinecap="round" strokeLinejoin="round" opacity="0.9">
        <animate attributeName="opacity" values="0.9;0.4;0.9" dur="1.2s" repeatCount="indefinite" />
      </path>
      <path d="M12 9 L7 9 M9 7 L7 9 L9 11" stroke={glow} strokeWidth="1.2" fill="none" strokeLinecap="round" strokeLinejoin="round" opacity="0.9">
        <animate attributeName="opacity" values="0.4;0.9;0.4" dur="1.2s" repeatCount="indefinite" />
      </path>
    </svg>
  )
  if (id === 'needs_you') return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke={glow} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="7" cy="7" r="5" opacity="0.85">
        <animate attributeName="opacity" values="0.95;0.45;0.95" dur="1.4s" repeatCount="indefinite" />
      </circle>
      <path d="M5.6 5.5a1.5 1.5 0 1 1 2.2 1.3c-.5.3-.8.6-.8 1.2" />
      <circle cx="7" cy="9.9" r="0.6" fill={glow} stroke="none" />
    </svg>
  )
  // approve
  return (
    <svg width="14" height="14" viewBox="0 0 14 14">
      <path d="M7 2 L8.5 5.5 L12.5 6 L9.75 8.5 L10.5 12.5 L7 10.5 L3.5 12.5 L4.25 8.5 L1.5 6 L5.5 5.5 Z" fill="none" stroke={glow} strokeWidth="1.1" strokeLinejoin="round">
        <animate attributeName="opacity" values="1;0.4;1" dur="1s" repeatCount="indefinite" />
      </path>
    </svg>
  )
}

// ── 星空层（无缝黑曜石内壁）───────────────────────────────────────────────
function StarField({ dimmed, glow }: { dimmed: boolean; glow: string }) {
  return (
    <div
      className="absolute inset-0 overflow-hidden pointer-events-none rounded-[inherit]"
      style={{ transition: 'opacity 400ms ease' }}
      aria-hidden
    >
      {/* 双层星点 */}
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
      {/* 状态联动星云微光 */}
      <div
        className="absolute inset-0"
        style={{
          opacity: 0.12,
          background: `radial-gradient(ellipse 60% 40% at 50% 30%, ${glow}33 0%, transparent 70%)`,
          transition: 'background 600ms ease, opacity 400ms ease',
        }}
      />
      {/* 展开态垂直渐隐遮罩（大岛用） */}
      {dimmed && (
        <div
          className="absolute inset-0"
          style={{
            background: 'linear-gradient(to bottom, rgba(2,2,5,0) 0%, rgba(2,2,5,0.68) 42%, rgba(2,2,5,0.88) 100%)',
          }}
        />
      )}
      {/* 偶发流星 */}
      <MeteorLayer dimmed={dimmed} />
    </div>
  )
}

// ── 流星 ────────────────────────────────────────────────────────────────────
function MeteorLayer({ dimmed }: { dimmed: boolean }) {
  const [meteors, setMeteors] = useState<{ id: number; x: number; y: number; delay: number }[]>([])
  const counter = useRef(0)
  useEffect(() => {
    function spawn() {
      const id = ++counter.current
      setMeteors(m => [...m.slice(-2), { id, x: 15 + Math.random() * 60, y: 5 + Math.random() * 30, delay: 0 }])
      setTimeout(() => setMeteors(m => m.filter(x => x.id !== id)), 1800)
    }
    spawn()
    const t = setInterval(spawn, 6000 + Math.random() * 3000)
    return () => clearInterval(t)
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

// ── 灵动岛主题插槽层（与 Flow / Studio 模式层完全正交解耦）─────────────────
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
        aria-hidden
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
        aria-hidden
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

// ── 灵动岛核心 ──────────────────────────────────────────────────────────────
function IslandPill({
  st, demo, bot, avatarBot, teamBots, isGroup = false, groupName, projectName, groupMembers, groupRelayChain,
  subOverride, isOutpost, isWorkingOutpost, topNeedsYou, topInProgress, needsYouCount = 0, inboxBadgeCount = 0,
  globalActiveSessions, resolvingInboxIds, onResolveInboxItem, onOpenInbox, onNavigateToInboxSource,
  onSelectGlobalSession, onManageGroupMembers, onChangeGroupLeader, onOpenProjectFiles,
  onCycleState, onOpenBot, onAbort,
  workspaceMode = 'flow',
  islandTheme = 'starfield',
  studioPermissionLevel = 'accept-edits',
}: {
  st: IslandState
  demo: boolean
  bot: TeamBot
  avatarBot?: TeamBot
  teamBots?: TeamBot[]
  isGroup?: boolean
  groupName?: string
  projectName?: string
  groupMembers?: TeamBot[]
  groupRelayChain?: GroupRelayNode[]
  subOverride?: string
  isOutpost?: boolean
  isWorkingOutpost?: boolean
  topNeedsYou?: InboxItemRecord | null
  topInProgress?: InboxItemRecord | null
  needsYouCount?: number
  inboxBadgeCount?: number
  globalActiveSessions?: GlobalIslandSessionItem[]
  resolvingInboxIds?: Record<string, boolean>
  onResolveInboxItem?: (item: InboxItemRecord, payload: InboxResolvePayload) => void
  onOpenInbox?: () => void
  onNavigateToInboxSource?: (item: InboxItemRecord) => void
  onSelectGlobalSession?: (session: GlobalIslandSessionItem) => void
  onManageGroupMembers?: () => void
  onChangeGroupLeader?: (leaderId: string) => void
  onOpenProjectFiles?: () => void
  onCycleState: () => void
  onOpenBot: (id: string) => void
  onAbort?: () => void
  workspaceMode?: WorkspaceMode
  islandTheme?: IslandThemeId
  studioPermissionLevel?: StudioPermissionLevel
}) {
  const [open, setOpen] = useState(false)
  const [hoverOpen, setHoverOpen] = useState(false)
  const [expandedRowInboxId, setExpandedRowInboxId] = useState<string | null>(null)
  const [rendered, setRendered] = useState(false)
  const [closing, setClosing] = useState(false)
  const [pressing, setPressing] = useState(false)
  const [ctxOpen, setCtxOpen] = useState(false)
  const [botMenuOpen, setBotMenuOpen] = useState(false)
  const [leaderMenuOpen, setLeaderMenuOpen] = useState(false)
  const [innerVisible, setInnerVisible] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const ctxRef  = useRef<HTMLDivElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const hoverTimerRef = useRef<number | null>(null)
  const inlineInputFocusedRef = useRef(false)
  const renderedRef = useRef(rendered)
  renderedRef.current = rendered

  const expanded = open || hoverOpen
  const isStudioMode = workspaceMode === 'studio'
  const studioBarColor = STUDIO_PERM_BAR_COLOR[studioPermissionLevel] ?? '#06B6D4'
  const effectiveModeGlow = isStudioMode && st.id === 'ready' ? studioBarColor : st.glow
  const glow = st.glow

  function closeAllIsland() {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    setOpen(false)
    setHoverOpen(false)
    setExpandedRowInboxId(null)
  }

  function handleMouseEnterIsland() {
    if (ctxOpen) return
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    setHoverOpen(true)
  }

  function handleMouseLeaveIsland() {
    if (inlineInputFocusedRef.current) return
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
    }
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null
      if (!inlineInputFocusedRef.current) {
        setHoverOpen(false)
      }
    }, 240)
  }

  // 新待你处理事项到达时自动弹窗一次（被手动收起后保持状态不打扰，更新后会再次提醒）
  const outpostPopKey = !demo && isOutpost && topNeedsYou
    ? `${topNeedsYou.id}:${topNeedsYou.updated_at || ''}`
    : null
  useEffect(() => {
    if (!outpostPopKey) return
    if (!AUTO_POPPED_KEYS.has(outpostPopKey)) {
      AUTO_POPPED_KEYS.add(outpostPopKey)
      setCtxOpen(false)
      setOpen(true)
    }
  }, [outpostPopKey])

  useEffect(() => () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
  }, [])

  // 展开与退场双阶段动画控制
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

  // 点击空白暂存收起（未回应条目仍保持 APPROVE / NEEDS YOU 状态，点击小药丸可再唤醒）
  useEffect(() => {
    function close(e: MouseEvent) {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) closeAllIsland()
      if (ctxRef.current  && !ctxRef.current.contains(e.target as Node))  setCtxOpen(false)
    }
    if (expanded || ctxOpen) document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [expanded, ctxOpen])

  const pillShadow = [
    'inset 0 1px 0.5px rgba(255,255,255,0.22)',
    'inset 0 -2px 4px rgba(0,0,0,0.9)',
    `0 0 0 1px ${expanded ? `${effectiveModeGlow}dd` : `${effectiveModeGlow}aa`}`,
    `0 0 ${expanded ? '24px' : '18px'} ${expanded ? `${effectiveModeGlow}78` : `${effectiveModeGlow}5a`}`,
    '0 14px 32px rgba(0,0,0,0.92)',
  ].join(', ')

  const isRunning = st.id === 'coding' || st.id === 'chatting' || st.id === 'thinking' || st.id === 'searching' || st.id === 'handoff'
  const working = demo ? TEAM_BOTS.find(b => b.status === 'running') ?? TEAM_BOTS[1] : (avatarBot ?? bot)
  const effectiveGroupMembers = isGroup && groupMembers && groupMembers.length > 0 ? groupMembers : undefined
  const dockBots = demo
    ? TEAM_BOTS
    : effectiveGroupMembers ?? (teamBots && teamBots.length > 0 ? teamBots : [bot])
  const MAX_VISIBLE_MEMBERS = 6
  const visibleDockBots = dockBots.slice(0, MAX_VISIBLE_MEMBERS)
  const hiddenDockCount = Math.max(0, dockBots.length - MAX_VISIBLE_MEMBERS)
  const pillLabel = !demo && isGroup && !isOutpost && !isWorkingOutpost && st.id === 'ready'
    ? `TEAM · ${effectiveGroupMembers?.length ?? dockBots.length}`
    : st.label
  const memberById = new Map<string, TeamBot>(dockBots.map(m => [m.id, m]))
  const activeRelayChain = !demo && isGroup && groupRelayChain && groupRelayChain.length > 0 ? groupRelayChain : null
  const sortedGlobalSessions = !demo && globalActiveSessions?.length
    ? sortGlobalIslandItems(globalActiveSessions)
    : []

  function handleQuickResolve(item: InboxItemRecord, payload: InboxResolvePayload) {
    inlineInputFocusedRef.current = false
    onResolveInboxItem?.(item, payload)
    closeAllIsland()
  }

  // 小岛尺寸：clamp 用内联 style
  const pillW = isStudioMode ? 'clamp(206px, 20%, 268px)' : 'clamp(188px, 18.5%, 244px)'
  // 大岛尺寸
  const cardW = 'clamp(360px, 38%, 460px)'

  return (
    <div
      ref={cardRef}
      data-island-mode={workspaceMode}
      data-island-theme={islandTheme}
      style={{ perspective: '900px' }}
      onMouseEnter={handleMouseEnterIsland}
      onMouseLeave={handleMouseLeaveIsland}
      className="relative pointer-events-auto flex flex-col items-center"
    >
      {/* ── 收起态 3D 岛体（Flow 圆润全胶囊 / Studio 硬朗圆角矩形+竖条色标，300ms 平滑过渡） ── */}
      <button
        type="button"
        title={subOverride ?? st.sub}
        aria-expanded={expanded}
        onClick={() => {
          setPressing(false)
          setCtxOpen(false)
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
        onContextMenu={e => { e.preventDefault(); setCtxOpen(o => !o); closeAllIsland() }}
        style={{
          width: pillW,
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
            aria-hidden
            style={{ backgroundColor: studioBarColor }}
            className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full z-20 transition-colors duration-300"
          />
        )}
        {/* 左：单焦点 3D 活体豆豆眼 IP（单聊绑定当前 Bot，群聊聚焦 Leader / 当前发言者 / 审批发起者，绝不遮挡） */}
        <span
          onClick={e => { e.stopPropagation(); onOpenBot(working.id) }}
          className={`relative z-10 flex items-center gap-1.5 ${isStudioMode ? 'pl-1' : ''}`}
        >
          <OrbAvatar3D color={working.color} size={20} mood={st.id} interactive title={working.name} />
          {isStudioMode && (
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
          <span className="truncate">{pillLabel}</span>
          {isOutpost && needsYouCount > 1 && (
            <span className="text-[9px] tracking-normal px-1 py-0.5 rounded-full bg-white/[0.12] border border-white/[0.16] text-zinc-100 leading-none shrink-0">
              +{needsYouCount - 1}
            </span>
          )}
        </span>
        {/* 右：状态图标 */}
        <span className="relative z-10 flex items-center">
          <StateIcon id={st.id} glow={glow} />
        </span>
      </button>

      {/* 小药丸与大灵动岛之间的星光能量桥 */}
      {rendered && (
        <div
          aria-hidden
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
            width: cardW,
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
              aria-hidden
              style={{ backgroundColor: studioBarColor }}
              className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full z-20 transition-colors duration-300"
            />
          )}
          {/* 内容区 */}
          <div
            className="relative z-10 flex flex-col"
            style={{
              opacity: innerVisible && !closing ? 1 : 0,
              transform: innerVisible && !closing ? 'translateY(0)' : 'translateY(-4px)',
              transition: 'opacity 200ms ease, transform 220ms ease',
            }}
          >
            {/* Layer 1: 顶部主视窗 */}
            <div className="flex items-center gap-2.5 px-4 pt-3.5 pb-2.5">
              <span
                onClick={() => { onOpenBot(working.id); setOpen(false) }}
                className="cursor-pointer flex items-center"
                title={`查看 ${working.name} 配置`}
              >
                <OrbAvatar3D color={working.color} size={26} mood={st.id} interactive title={working.name} />
              </span>
              <div className="flex flex-col flex-1 min-w-0">
                <span className="text-[12px] font-mono tracking-widest text-zinc-100">{st.label}</span>
                <span className="text-[10px] text-zinc-400 truncate">{subOverride ?? st.sub}</span>
              </div>
              <StateIcon id={st.id} glow={glow} />
            </div>

            {/* Layer 2: A2A 接力链 + 进度条（Demo）或 收件箱前哨单条摘要卡（Live） */}
            {!demo && isOutpost && topNeedsYou && (
              <div className="px-4 pb-2.5 flex flex-col gap-1.5">
                <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] px-3 py-2 flex flex-col gap-1">
                  <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                    {!isStudioMode && topNeedsYou.project_id && (
                      <span
                        data-studio-cross-space-tag="true"
                        className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 shrink-0"
                      >
                        [Studio · {topNeedsYou.project_name || topNeedsYou.project_id}]
                      </span>
                    )}
                    {topNeedsYou.tool_name && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#EF4444]/15 border border-[#EF4444]/30 text-[#FCA5A5] shrink-0">
                        {topNeedsYou.tool_name}
                      </span>
                    )}
                    {topNeedsYou.kind === 'action' && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F59E0B]/15 border border-[#F59E0B]/35 text-[#FCD34D] shrink-0">
                        需你操作
                      </span>
                    )}
                    <span className="text-[12px] font-medium text-zinc-100 truncate">
                      {topNeedsYou.title}
                    </span>
                  </div>
                  {topNeedsYou.body && (
                    <div className="text-[11px] text-zinc-400 line-clamp-2 leading-relaxed">
                      {topNeedsYou.body}
                    </div>
                  )}
                </div>
              </div>
            )}
            {!demo && isWorkingOutpost && topInProgress && (
              <div className="px-4 pb-3 flex flex-col gap-1.5">
                <div className="rounded-xl bg-[#A855F7]/10 border border-[#A855F7]/30 px-3 py-2 flex flex-col gap-1">
                  <div className="text-[12px] font-medium text-zinc-100 truncate">
                    {topInProgress.title}
                  </div>
                  <div className="text-[11px] text-purple-200/80 leading-relaxed">
                    Bot 已收到你的回应，正在后台继续推进…
                  </div>
                </div>
              </div>
            )}
            {/* 群聊真实 A2A 协作接力链 / 项目小队成员排班 */}
            {!demo && isGroup && !isOutpost && !isWorkingOutpost && (
              <div className="px-4 pb-3 flex flex-col gap-2">
                {activeRelayChain ? (
                  <>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                      {activeRelayChain.map((node, idx) => {
                        const member = memberById.get(node.botId)
                        const label = member?.name ?? node.botId
                        const isNodeDone = node.status === 'done'
                        const isNodeActive = node.status === 'active'
                        return (
                          <span key={`${node.botId}-${idx}`} className="inline-flex items-center gap-1">
                            {idx > 0 && <span className="text-zinc-600">──▶</span>}
                            <span
                              style={{ color: isNodeActive ? glow : isNodeDone ? (member?.color ?? '#E4E4E7') : '#71717A' }}
                              title={node.task || label}
                            >
                              {label}
                            </span>
                            <span
                              style={{ color: isNodeDone ? '#10B981' : isNodeActive ? glow : '#52525B' }}
                              className={isNodeActive ? 'animate-pulse' : ''}
                            >
                              {isNodeDone ? '✓' : isNodeActive ? '●' : '○'}
                            </span>
                          </span>
                        )
                      })}
                    </div>
                    {isRunning && (
                      <div className="h-[3px] rounded-full bg-white/[0.07] overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(92, Math.max(28, Math.round((activeRelayChain.filter(n => n.status === 'done').length + 0.5) / activeRelayChain.length * 100)))}%`,
                            background: `linear-gradient(to right, ${glow}aa, ${glow})`,
                            boxShadow: `0 0 6px ${glow}88`,
                            animation: 'progressPulse 2s ease-in-out infinite',
                          }}
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] px-3 py-2 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-[10.5px] text-zinc-400">
                      <span className="truncate">{projectName ? `项目：${projectName}` : '项目群聊'}</span>
                      <span className="text-zinc-500 shrink-0">{groupName || '团队群聊'}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {visibleDockBots.map(m => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => { onOpenBot(m.id); setOpen(false) }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[10.5px] text-zinc-200 transition-colors cursor-pointer"
                        >
                          <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: m.color }} />
                          <span>{m.name}</span>
                          {m.isLeader && <span className="text-[9px] text-[#F59E0B]">★</span>}
                        </button>
                      ))}
                      {hiddenDockCount > 0 && (
                        <button
                          type="button"
                          onClick={() => { onManageGroupMembers?.(); setOpen(false) }}
                          className="inline-flex items-center px-2 py-0.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[10px] font-mono text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                          title={`还有 ${hiddenDockCount} 位群成员，点击查看全部`}
                        >
                          +{hiddenDockCount}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
            {demo && <div className="px-4 pb-3 flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-mono">
                <span className="text-[#F5E6C8]">白珑</span>
                <span style={{ color: '#10B981' }}>✓</span>
                <span className="text-zinc-600">──▶</span>
                <span style={{ color: glow }}>橘栀</span>
                <span style={{ color: glow }}>●</span>
                <span className="text-zinc-600">──▶</span>
                <span className="text-zinc-500">紫璃</span>
                <span className="text-zinc-700">○</span>
              </div>
              <div className="h-[3px] rounded-full bg-white/[0.07] overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: '66%',
                    background: `linear-gradient(to right, ${glow}aa, ${glow})`,
                    boxShadow: `0 0 6px ${glow}88`,
                    animation: 'progressPulse 2s ease-in-out infinite',
                  }}
                />
              </div>
            </div>}

            {/* Layer 3: 前哨就地直答区（审批三态 / ≤4单选 / 单行文本 / 复杂问题跳转） / 终止流控制 */}
            {!demo && isOutpost && topNeedsYou && onResolveInboxItem ? (
              <div className="px-4 pb-3 flex flex-col items-center gap-2">
                <InlineOutpostControls
                  item={topNeedsYou}
                  busy={!!resolvingInboxIds?.[topNeedsYou.id]}
                  onResolve={handleQuickResolve}
                  onNavigate={onNavigateToInboxSource
                    ? (target) => { onNavigateToInboxSource(target); closeAllIsland() }
                    : undefined}
                  onInputFocusChange={focused => {
                    inlineInputFocusedRef.current = focused
                    if (focused) setOpen(true)
                  }}
                />
              </div>
            ) : onAbort ? (
              <div className="px-4 pb-3 flex items-center justify-center">
                <button type="button" onClick={() => { onAbort(); setOpen(false) }} className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] rounded-full px-3.5 py-1.5 text-[11px] text-zinc-200 transition-colors cursor-pointer">
                  {isGroup ? '✕ 终止本轮群聊' : '✕ 终止'}
                </button>
              </div>
            ) : !demo && isGroup && !isWorkingOutpost && (onManageGroupMembers || onOpenProjectFiles) ? (
              <div className="px-4 pb-3 flex items-center justify-center gap-2">
                {onManageGroupMembers && (
                  <button
                    type="button"
                    onClick={() => { onManageGroupMembers(); setOpen(false) }}
                    className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] rounded-full px-3 py-1.5 text-[11px] text-zinc-200 transition-colors cursor-pointer"
                  >
                    👥 管理群成员
                  </button>
                )}
                {onOpenProjectFiles && (
                  <button
                    type="button"
                    onClick={() => { onOpenProjectFiles(); setOpen(false) }}
                    className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] rounded-full px-3 py-1.5 text-[11px] text-zinc-300 transition-colors cursor-pointer"
                  >
                    📁 项目文件
                  </button>
                )}
              </div>
            ) : demo && <div className="px-4 pb-3 flex items-center justify-center gap-2">
              {st.id === 'approve' ? (
                <>
                  <button type="button" className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] rounded-full px-3.5 py-1.5 text-[11px] text-zinc-200 transition-colors">✓ 批准执行</button>
                  <button type="button" className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] rounded-full px-3.5 py-1.5 text-[11px] text-zinc-400 transition-colors">✕ 拦截</button>
                </>
              ) : st.id === 'ready' ? (
                <>
                  <button type="button" className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] rounded-full px-3.5 py-1.5 text-[11px] text-zinc-200 transition-colors">⚡ 快速派单</button>
                  <button type="button" className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] rounded-full px-3.5 py-1.5 text-[11px] text-zinc-400 transition-colors">⚙ 团队调度</button>
                </>
              ) : (
                <>
                  <button type="button" className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] rounded-full px-3.5 py-1.5 text-[11px] text-zinc-200 transition-colors">⏸ 暂停</button>
                  <button type="button" className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] rounded-full px-3.5 py-1.5 text-[11px] text-zinc-200 transition-colors">⇄ 换人</button>
                  <button type="button" onClick={() => setOpen(false)} className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] rounded-full px-3.5 py-1.5 text-[11px] text-zinc-400 transition-colors">✕ 终止</button>
                </>
              )}
            </div>}

            {/* B2-3：全局活跃会话列表（排序：等你回复 > 失败 > 已完成 > 运行中，支持就地直答或直达） */}
            {!demo && sortedGlobalSessions.length > 0 && (
              <div
                data-island-active-sessions="true"
                className="border-t border-white/[0.07] px-3.5 py-2.5 flex flex-col gap-1.5 max-h-56 overflow-y-auto [&::-webkit-scrollbar]:hidden"
              >
                <div className="flex items-center justify-between px-0.5 text-[10px] font-mono tracking-wider text-zinc-500">
                  <span>全局活跃会话 · {sortedGlobalSessions.length}</span>
                  <span>等你回复 › 失败 › 已完成 › 运行中</span>
                </div>
                {sortedGlobalSessions.slice(0, 8).map(row => {
                  const badge = BUCKET_BADGE_STYLE[row.bucket]
                  const rowInbox = row.inboxItem
                  const canInlineExpand = row.bucket === 'waiting_reply' && !!rowInbox && !!onResolveInboxItem
                  const isRowExpanded = !!rowInbox && expandedRowInboxId === rowInbox.id
                  return (
                    <div
                      key={row.key}
                      data-island-session-bucket={row.bucket}
                      className={`rounded-xl border transition-colors ${
                        row.isCurrent
                          ? 'bg-white/[0.06] border-white/[0.14]'
                          : 'bg-white/[0.025] border-white/[0.06] hover:bg-white/[0.055]'
                      }`}
                    >
                      <div className="flex items-center gap-2 px-2.5 py-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectGlobalSession?.(row)
                            closeAllIsland()
                          }}
                          className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                        >
                          <DotAvatar color={row.botColor} size={16} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {!isStudioMode && row.projectId && (
                                <span
                                  data-studio-cross-space-tag="true"
                                  className="text-[9.5px] font-mono px-1 py-0.2 rounded bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 shrink-0"
                                >
                                  [Studio]
                                </span>
                              )}
                              <span className="text-[11.5px] font-medium text-zinc-100 truncate">{row.title}</span>
                              {row.isCurrent && (
                                <span className="text-[9.5px] px-1 py-0.2 rounded bg-white/[0.08] text-zinc-400 shrink-0">当前</span>
                              )}
                            </div>
                            <div className="text-[10px] text-zinc-500 truncate">{row.subtitle}</div>
                          </div>
                        </button>
                        {canInlineExpand && rowInbox ? (
                          <button
                            type="button"
                            onClick={() => setExpandedRowInboxId(cur => (cur === rowInbox.id ? null : rowInbox.id))}
                            className={`text-[10px] px-2 py-0.5 rounded-full border shrink-0 cursor-pointer ${badge.className}`}
                            title="展开就地回答"
                          >
                            {isRowExpanded ? '收起' : badge.label}
                          </button>
                        ) : (
                          <span className={`text-[10px] px-2 py-0.5 rounded-full border shrink-0 ${badge.className}`}>
                            {badge.label}
                          </span>
                        )}
                      </div>
                      {isRowExpanded && rowInbox && onResolveInboxItem && (
                        <div className="px-2.5 pb-2.5 pt-1 border-t border-white/[0.06]">
                          {rowInbox.body && (
                            <div className="text-[10.5px] text-zinc-400 mb-1.5 line-clamp-2">{rowInbox.body}</div>
                          )}
                          <InlineOutpostControls
                            item={rowInbox}
                            busy={!!resolvingInboxIds?.[rowInbox.id]}
                            onResolve={handleQuickResolve}
                            onNavigate={onNavigateToInboxSource
                              ? (target) => { onNavigateToInboxSource(target); closeAllIsland() }
                              : undefined}
                            onInputFocusChange={focused => {
                              inlineInputFocusedRef.current = focused
                              if (focused) setOpen(true)
                            }}
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Layer 4: Dock 底栏 */}
            <div className="border-t border-white/[0.07] px-4 py-2.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                {visibleDockBots.map(b => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => { onOpenBot(b.id); setOpen(false) }}
                    className="relative"
                    title={b.name}
                  >
                    <DotAvatar color={b.color} size={16} />
                    {(demo ? b.status === 'running' : (b.status === 'running' || (b.id === working.id && !!onAbort))) && (
                      <span
                        className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full border border-[#020205]"
                        style={{ backgroundColor: glow, boxShadow: `0 0 4px ${glow}` }}
                      />
                    )}
                  </button>
                ))}
                {hiddenDockCount > 0 && (
                  <button
                    type="button"
                    onClick={() => { onManageGroupMembers?.(); setOpen(false) }}
                    className="h-4 px-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[9.5px] font-mono text-zinc-300 flex items-center justify-center transition-colors cursor-pointer"
                    title={`还有 ${hiddenDockCount} 位成员`}
                  >
                    +{hiddenDockCount}
                  </button>
                )}
              </div>
              {!demo && (
                <div className="flex items-center gap-2">
                  {(isOutpost ? topNeedsYou : isWorkingOutpost ? topInProgress : null) && onNavigateToInboxSource && (() => {
                    const targetItem = isOutpost ? topNeedsYou : topInProgress
                    if (!targetItem || !(targetItem.session_id || targetItem.group_id || targetItem.bot_id)) return null
                    return (
                      <button
                        type="button"
                        onClick={() => { onNavigateToInboxSource(targetItem); setOpen(false) }}
                        className="flex items-center gap-1 text-[10.5px] text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
                        title={targetItem.project_id ? '进入 Studio 工程舱对应对话' : '跳转到原对话'}
                      >
                        <ArrowUpRight size={11} />
                        <span>{targetItem.project_id ? '进入工程舱' : '原对话'}</span>
                      </button>
                    )
                  })()}
                  {onOpenInbox && (inboxBadgeCount > 0 || isOutpost || isWorkingOutpost) && (
                    <button
                      type="button"
                      onClick={() => { onOpenInbox(); setOpen(false) }}
                      className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[10.5px] text-zinc-200 transition-colors cursor-pointer"
                    >
                      <Inbox size={10} />
                      <span>收件箱{inboxBadgeCount > 0 ? ` (${inboxBadgeCount})` : ''} ↗</span>
                    </button>
                  )}
                </div>
              )}
              {demo && <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono text-zinc-500">4.2s · 3 tools</span>
                <button
                  type="button"
                  onClick={onCycleState}
                  title="遍历状态演示"
                  className="text-[10px] font-mono text-zinc-600 hover:text-zinc-300 transition-colors"
                >
                  <StateIcon id={st.id} glow={glow} />
                </button>
              </div>}
            </div>
          </div>
        </div>
      )}

      {/* 右键快捷指挥菜单 */}
      {ctxOpen && (
        <div ref={ctxRef} className="absolute left-1/2 -translate-x-1/2 top-12 w-48 bg-[#111114] border border-[#303035] rounded-xl p-1.5 shadow-2xl z-50 flex flex-col gap-0.5">
          <div className="relative">
            <button type="button" onClick={() => { setBotMenuOpen(o => !o); setLeaderMenuOpen(false) }}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1a1a1f] transition-colors">
              <span className="flex items-center gap-2"><Settings2 size={13} strokeWidth={1.75} className="text-zinc-500" />配置 Bot</span>
              <ChevronDown size={11} strokeWidth={1.75} className="text-zinc-600" />
            </button>
            {botMenuOpen && (
              <div className="absolute left-2 top-0 translate-x-full ml-1 w-36 bg-[#111114] border border-[#303035] rounded-xl p-1.5 shadow-2xl flex flex-col gap-0.5 z-10">
                {dockBots.map(b => (
                  <button key={b.id} type="button"
                    onClick={() => { onOpenBot(b.id); setCtxOpen(false); setBotMenuOpen(false) }}
                    className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1a1a1f] transition-colors">
                    <DotAvatar color={b.color} size={16} />{b.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          {isGroup && onChangeGroupLeader && (
            <div className="relative">
              <button type="button" onClick={() => { setLeaderMenuOpen(o => !o); setBotMenuOpen(false) }}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1a1a1f] transition-colors">
                <span className="flex items-center gap-2"><Users size={13} strokeWidth={1.75} className="text-zinc-500" />切换 Leader</span>
                <ChevronDown size={11} strokeWidth={1.75} className="text-zinc-600" />
              </button>
              {leaderMenuOpen && (
                <div className="absolute left-2 top-0 translate-x-full ml-1 w-40 bg-[#111114] border border-[#303035] rounded-xl p-1.5 shadow-2xl flex flex-col gap-0.5 z-10">
                  {dockBots.map(b => (
                    <button key={b.id} type="button"
                      onClick={() => { onChangeGroupLeader(b.id); setCtxOpen(false); setLeaderMenuOpen(false) }}
                      className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1a1a1f] transition-colors">
                      <span className="flex items-center gap-2 min-w-0">
                        <DotAvatar color={b.color} size={16} />
                        <span className="truncate">{b.name}</span>
                      </span>
                      {b.isLeader && <span className="text-[10px] text-[#F59E0B] shrink-0">★</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="border-t border-[#262626] my-1 mx-1.5" />
          <button type="button"
            onClick={() => { onAbort?.(); setCtxOpen(false) }}
            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] transition-colors ${isRunning ? 'text-[#F59E0B] hover:bg-[#F59E0B]/10' : 'text-zinc-600 cursor-not-allowed'}`}>
            <Pause size={13} strokeWidth={1.75} />紧急暂停任务
          </button>
        </div>
      )}
    </div>
  )
}

// ── TraceMenu ───────────────────────────────────────────────────────────────
function TraceMenu({ showTrace, showHandoff, onToggleTrace, onToggleHandoff }: {
  showTrace: boolean; showHandoff: boolean
  onToggleTrace: () => void; onToggleHandoff: () => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function close(e: MouseEvent) { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    if (open) document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  return (
    <div ref={ref} className="relative pointer-events-auto">
      <button type="button" onClick={() => setOpen(o => !o)}
        className="h-8 px-3 rounded-full bg-[#111114]/90 border border-[#303035] text-xs text-zinc-300 flex items-center gap-1.5 hover:border-zinc-600 transition-colors backdrop-blur-sm">
        <Activity size={12} strokeWidth={1.75} />
        <span className="text-[12px] tracking-wide">Trace</span>
        <ChevronDown size={11} strokeWidth={1.75} className={`text-zinc-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute left-0 top-10 w-48 bg-[#111114] border border-[#303035] rounded-2xl p-2 shadow-2xl z-50 flex flex-col gap-0.5">
          <button type="button" onClick={onToggleTrace}
            className="flex items-center justify-between px-2.5 py-2 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1a1a1f] transition-colors">
            <span className="flex items-center gap-2"><Activity size={13} strokeWidth={1.75} className="text-zinc-500" />工具 Trace</span>
            <span className={`w-7 h-[16px] rounded-full flex items-center px-0.5 transition-colors ${showTrace ? 'bg-[#10B981]' : 'bg-zinc-700'}`}>
              <span className={`w-3 h-3 rounded-full bg-white transition-transform duration-200 ${showTrace ? 'translate-x-[12px]' : ''}`} />
            </span>
          </button>
          <button type="button" onClick={onToggleHandoff}
            className="flex items-center justify-between px-2.5 py-2 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1a1a1f] transition-colors">
            <span className="flex items-center gap-2"><Users size={13} strokeWidth={1.75} className="text-zinc-500" />交接动态</span>
            <span className={`w-7 h-[16px] rounded-full flex items-center px-0.5 transition-colors ${showHandoff ? 'bg-[#10B981]' : 'bg-zinc-700'}`}>
              <span className={`w-3 h-3 rounded-full bg-white transition-transform duration-200 ${showHandoff ? 'translate-x-[12px]' : ''}`} />
            </span>
          </button>
        </div>
      )}
    </div>
  )
}

// ── TopBar ───────────────────────────────────────────────────────────────────
export function TopBar({
  demo, bot, avatarBot, teamBots, isGroup = false, groupName, projectName, groupMembers, groupRelayChain,
  phase, toolDetail, errorDetail, onAbort, showTrace, showHandoff,
  onToggleTrace, onToggleHandoff, onOpenRightDrawer, onManageGroupMembers, onChangeGroupLeader,
  topNeedsYou, topInProgress, needsYouCount = 0, inboxBadgeCount = 0, resolvingInboxIds,
  globalActiveSessions, onSelectGlobalSession,
  onResolveInboxItem, onOpenInbox, onNavigateToInboxSource,
  splitEnabled = false,
  onToggleSplit,
  secondaryPaneAlert = null,
  onFocusOtherPane,
  workspaceMode = 'flow',
  islandTheme = 'starfield',
  studioPermissionLevel = 'accept-edits',
}: {
  demo: boolean
  bot: TeamBot
  avatarBot?: TeamBot
  teamBots?: TeamBot[]
  isGroup?: boolean
  groupName?: string
  projectName?: string
  groupMembers?: TeamBot[]
  groupRelayChain?: GroupRelayNode[]
  phase: StreamPhase
  toolDetail?: string
  errorDetail?: string
  onAbort?: () => void
  showTrace: boolean; showHandoff: boolean
  onToggleTrace: () => void; onToggleHandoff: () => void
  onOpenRightDrawer: ChatWorkspaceCallbacks['onOpenRightDrawer']
  onManageGroupMembers?: () => void
  onChangeGroupLeader?: (leaderId: string) => void
  topNeedsYou?: InboxItemRecord | null
  topInProgress?: InboxItemRecord | null
  needsYouCount?: number
  inboxBadgeCount?: number
  resolvingInboxIds?: Record<string, boolean>
  globalActiveSessions?: GlobalIslandSessionItem[]
  onSelectGlobalSession?: (session: GlobalIslandSessionItem) => void
  onResolveInboxItem?: (item: InboxItemRecord, payload: InboxResolvePayload) => void
  onOpenInbox?: () => void
  onNavigateToInboxSource?: (item: InboxItemRecord) => void
  splitEnabled?: boolean
  onToggleSplit?: () => void
  secondaryPaneAlert?: { pane: 'left' | 'right'; label: string; tone: 'running' | 'waiting' | 'error' } | null
  onFocusOtherPane?: (pane: 'left' | 'right') => void
  workspaceMode?: WorkspaceMode
  islandTheme?: IslandThemeId
  studioPermissionLevel?: StudioPermissionLevel
}) {
  const [demoIdx, setDemoIdx] = useState(0)
  const isApprovalOutpost = !demo && topNeedsYou?.kind === 'approval'
  const isDecisionOutpost =
    !demo &&
    (topNeedsYou?.kind === 'decision' || topNeedsYou?.kind === 'action') &&
    (phase === 'idle' || phase === 'error')
  const isOutpost = isApprovalOutpost || isDecisionOutpost
  const isWorkingOutpost = !demo && !isOutpost && (phase === 'idle' || phase === 'error') && !!topInProgress
  const st = demo
    ? ISLAND_STATES[demoIdx]
    : isApprovalOutpost
      ? APPROVE_OUTPOST_STATE
      : isDecisionOutpost
        ? NEEDS_YOU_OUTPOST_STATE
        : isWorkingOutpost
          ? WORKING_OUTPOST_STATE
          : LIVE_STATES[phase]
  const activeAvatarBot = avatarBot ?? bot
  const subOverride = isOutpost && topNeedsYou
    ? `${topNeedsYou.project_name || '个人对话'} · ${topNeedsYou.bot_name || activeAvatarBot.name}`
    : isWorkingOutpost && topInProgress
      ? `正在推进：${topInProgress.title}`
      : phase === 'tool_running' && toolDetail
        ? (isGroup ? `${bot.name} · 正在调用 ${toolDetail}` : `正在调用 ${toolDetail}`)
        : phase === 'handoff' && toolDetail
          ? `任务交接：${toolDetail}`
          : phase === 'error'
            ? errorDetail
            : isGroup
              ? (phase === 'idle'
                ? `${projectName || '项目空间'} · ${groupName || '团队群聊'} · ${groupMembers?.length ?? 0} 位成员待命`
                : `${bot.name} · ${LIVE_STATES[phase].sub}`)
              : undefined
  const cycleDemo = () => setDemoIdx(i => (i + 1) % ISLAND_STATES.length)

  return (
    <>
      {/* 注入关键帧动画 */}
      <style>{`
        @keyframes starDrift1 { from { background-position: 0 0, 20px 15px; } to { background-position: -370px -290px, -610px -530px; } }
        @keyframes starDrift2 { from { background-position: 10px 8px; } to { background-position: -520px -410px; } }
        @keyframes rainFall { from { background-position: 0 0; } to { background-position: -36px 96px; } }
        @keyframes meteorSlide { 0% { transform: rotate(-25deg) translateX(0); opacity: 0; } 10% { opacity: 1; } 100% { transform: rotate(-25deg) translateX(120px); opacity: 0; } }
        @keyframes islandDropIn {
          0%   { opacity: 0; transform: translateY(-10px) scale(0.92) rotateX(-8deg); }
          100% { opacity: 1; transform: translateY(0) scale(1) rotateX(0deg); }
        }
        @keyframes islandDropOut {
          0%   { opacity: 1; transform: translateY(0) scale(1) rotateX(0deg); }
          100% { opacity: 0; transform: translateY(-8px) scale(0.94) rotateX(-6deg); }
        }
        @keyframes progressPulse { 0%,100% { opacity: 0.8; } 50% { opacity: 1; } }
        @keyframes keycapBreath4 {
          0%   { box-shadow: inset 0 1px 0 rgba(255,255,255,0.15), 0 4px 0 #0C0C0E, 0 6px 14px rgba(45,212,191,0.28), 0 0 18px rgba(45,212,191,0.32); }
          12%  { box-shadow: inset 0 1px 0 rgba(255,255,255,0.08), 0 4px 0 #0C0C0E, 0 3px 6px rgba(45,212,191,0.06), 0 0 4px rgba(45,212,191,0.08); }
          25%  { box-shadow: inset 0 1px 0 rgba(255,255,255,0.15), 0 4px 0 #0C0C0E, 0 6px 14px rgba(168,85,247,0.28), 0 0 18px rgba(168,85,247,0.32); }
          37%  { box-shadow: inset 0 1px 0 rgba(255,255,255,0.08), 0 4px 0 #0C0C0E, 0 3px 6px rgba(168,85,247,0.06), 0 0 4px rgba(168,85,247,0.08); }
          50%  { box-shadow: inset 0 1px 0 rgba(255,255,255,0.15), 0 4px 0 #0C0C0E, 0 6px 14px rgba(236,72,153,0.28), 0 0 18px rgba(236,72,153,0.32); }
          62%  { box-shadow: inset 0 1px 0 rgba(255,255,255,0.08), 0 4px 0 #0C0C0E, 0 3px 6px rgba(236,72,153,0.06), 0 0 4px rgba(236,72,153,0.08); }
          75%  { box-shadow: inset 0 1px 0 rgba(255,255,255,0.15), 0 4px 0 #0C0C0E, 0 6px 14px rgba(245,158,11,0.28), 0 0 18px rgba(245,158,11,0.32); }
          87%  { box-shadow: inset 0 1px 0 rgba(255,255,255,0.08), 0 4px 0 #0C0C0E, 0 3px 6px rgba(245,158,11,0.06), 0 0 4px rgba(245,158,11,0.08); }
          100% { box-shadow: inset 0 1px 0 rgba(255,255,255,0.15), 0 4px 0 #0C0C0E, 0 6px 14px rgba(45,212,191,0.28), 0 0 18px rgba(45,212,191,0.32); }
        }
      `}</style>

      <div className="absolute top-0 inset-x-0 z-20 h-20 pt-4 px-5 bg-gradient-to-b from-[#0A0A0A] via-[#0A0A0A]/85 to-transparent pointer-events-none flex items-start justify-between">
        <TraceMenu showTrace={showTrace} showHandoff={showHandoff} onToggleTrace={onToggleTrace} onToggleHandoff={onToggleHandoff} />

        <div className="relative flex items-start justify-center">
          <IslandPill
            key={demo ? 'demo' : 'live'}
            st={st}
            demo={demo}
            bot={bot}
            avatarBot={activeAvatarBot}
            teamBots={teamBots}
            isGroup={isGroup}
            groupName={groupName}
            projectName={projectName}
            groupMembers={groupMembers}
            groupRelayChain={groupRelayChain}
            subOverride={subOverride}
            isOutpost={isOutpost}
            isWorkingOutpost={isWorkingOutpost}
            topNeedsYou={topNeedsYou}
            topInProgress={topInProgress}
            needsYouCount={needsYouCount}
            inboxBadgeCount={inboxBadgeCount}
            globalActiveSessions={globalActiveSessions}
            resolvingInboxIds={resolvingInboxIds}
            onResolveInboxItem={onResolveInboxItem}
            onOpenInbox={onOpenInbox}
            onNavigateToInboxSource={onNavigateToInboxSource}
            onSelectGlobalSession={onSelectGlobalSession}
            onManageGroupMembers={onManageGroupMembers}
            onChangeGroupLeader={onChangeGroupLeader}
            onOpenProjectFiles={() => onOpenRightDrawer('files')}
            onCycleState={cycleDemo}
            onOpenBot={id => onOpenRightDrawer('bot', id)}
            onAbort={onAbort}
            workspaceMode={workspaceMode}
            islandTheme={islandTheme}
            studioPermissionLevel={studioPermissionLevel}
          />
          {splitEnabled && secondaryPaneAlert && (
            <button
              type="button"
              data-island-other-pane-pill="true"
              onClick={() => onFocusOtherPane?.(secondaryPaneAlert.pane)}
              title="点击切换焦点到另一栏"
              className={`pointer-events-auto hidden md:inline-flex items-center gap-1.5 sm:absolute sm:left-full sm:ml-2.5 sm:top-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap border shadow-lg backdrop-blur-md transition-colors cursor-pointer ${
                secondaryPaneAlert.tone === 'waiting'
                  ? 'bg-[#1F1707]/95 border-[#F59E0B]/50 text-[#FCD34D] hover:border-[#F59E0B]'
                  : secondaryPaneAlert.tone === 'error'
                    ? 'bg-[#200B0C]/95 border-[#EF4444]/50 text-[#FCA5A5] hover:border-[#EF4444]'
                    : 'bg-[#091C22]/95 border-cyan-500/45 text-cyan-300 hover:border-cyan-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  secondaryPaneAlert.tone === 'waiting'
                    ? 'bg-[#F59E0B] animate-pulse'
                    : secondaryPaneAlert.tone === 'error'
                      ? 'bg-[#EF4444]'
                      : 'bg-cyan-400 animate-pulse'
                }`}
              />
              <span>另一栏 · {secondaryPaneAlert.label}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 pointer-events-auto">
          {!demo && onToggleSplit && (
            <button
              type="button"
              data-split-toggle="true"
              onClick={onToggleSplit}
              title={splitEnabled ? '关闭 1+1 轻分屏 (Ctrl + \\)' : '开启 1+1 轻分屏 (Ctrl + \\)'}
              aria-label="切换 1+1 分屏"
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors backdrop-blur-sm cursor-pointer ${
                splitEnabled
                  ? 'bg-[#10B981]/15 border border-[#10B981]/40 text-[#10B981]'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#161616]/80'
              }`}
            >
              <Columns2 size={15} strokeWidth={1.75} />
            </button>
          )}
          <button type="button" title="打开/收起右侧工作区"
            onClick={() => onOpenRightDrawer('files')}
            className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#161616]/80 flex items-center justify-center transition-colors backdrop-blur-sm cursor-pointer">
            <PanelRight size={16} strokeWidth={1.75} />
          </button>
          {demo && <button type="button" title="更多"
            onClick={cycleDemo}
            className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#161616]/80 flex items-center justify-center transition-colors backdrop-blur-sm">
            <MoreHorizontal size={16} strokeWidth={1.75} />
          </button>}
        </div>
      </div>
    </>
  )
}

