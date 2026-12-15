import { useEffect, useRef } from 'react'
import {
  ArrowRight,
  BellOff,
  BookOpen,
  FolderOpen,
  Keyboard,
  X,
} from 'lucide-react'
import { useStore } from '../../store'
import { useShellStore } from '../../stores/shellStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { AgentBrandBadge } from './SkybotIcons'

interface AgentQuotaCardRow {
  id: string
  name: string
  brand: 'codex' | 'gemini' | 'claude' | 'deepseek' | 'other'
  resetHint: string
  billingType: 'subscription' | 'api_balance'
  /** Subscription mode: 5h & weekly remaining % */
  fiveHourPct?: number
  weekPct?: number
  /** API balance mode: remaining % & display balance text */
  balancePct?: number
  balanceText?: string
  barColor: string
  particleBg: string
}

const DEFAULT_AGENT_QUOTAS: AgentQuotaCardRow[] = [
  {
    id: 'codex',
    name: 'GPT / Codex',
    brand: 'codex',
    resetHint: '2h 18m 后重置',
    billingType: 'subscription',
    fiveHourPct: 78,
    weekPct: 64,
    barColor: '#6B8CFF',
    particleBg:
      'radial-gradient(circle, rgba(196,216,255,0.9) 1px, transparent 1.5px), radial-gradient(circle, rgba(142,175,255,0.7) 0.8px, transparent 1.3px)',
  },
  {
    id: 'gemini',
    name: 'Gemini / Antigravity',
    brand: 'gemini',
    resetHint: '3h 40m 后重置',
    billingType: 'subscription',
    fiveHourPct: 86,
    weekPct: 71,
    barColor: '#9D8CFF',
    particleBg:
      'radial-gradient(circle, rgba(110,231,245,0.95) 1px, transparent 1.6px), radial-gradient(circle, rgba(216,180,254,0.85) 0.9px, transparent 1.4px)',
  },
  {
    id: 'claude',
    name: 'Claude',
    brand: 'claude',
    resetHint: '4h 05m 后重置',
    billingType: 'subscription',
    fiveHourPct: 54,
    weekPct: 82,
    barColor: '#F4A261',
    particleBg:
      'radial-gradient(circle, rgba(254,240,138,0.9) 1px, transparent 1.5px), radial-gradient(circle, rgba(253,186,116,0.75) 0.8px, transparent 1.3px)',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    brand: 'deepseek',
    resetHint: '按量计费 API',
    billingType: 'api_balance',
    balancePct: 44,
    balanceText: '¥8.86',
    barColor: '#4EA8DE',
    particleBg:
      'radial-gradient(circle, rgba(186,230,253,0.92) 1px, transparent 1.5px), radial-gradient(circle, rgba(125,211,252,0.75) 0.8px, transparent 1.3px)',
  },
  {
    id: 'cursor',
    name: 'Cursor / 扩展',
    brand: 'other',
    resetHint: '每周一重置',
    billingType: 'subscription',
    fiveHourPct: 92,
    weekPct: 88,
    barColor: '#6EE7B7',
    particleBg:
      'radial-gradient(circle, rgba(209,250,229,0.9) 1px, transparent 1.5px), radial-gradient(circle, rgba(147,197,253,0.75) 0.8px, transparent 1.3px)',
  },
]

const CONTROLLER_OPTIONS = [
  { id: 'skybot-flow', label: '随行助手 · Gemini' },
  { id: 'zili', label: '紫璃 · Gemini 主力' },
  { id: 'bailong', label: '白珑 · GPT Codex' },
  { id: 'lanxi', label: '蓝汐 · DeepSeek' },
  { id: 'claude-main', label: 'Claude · Sonnet' },
]

function EnergyBar({
  pct,
  barColor,
  particleBg,
}: {
  pct: number
  barColor: string
  particleBg: string
}) {
  const safePct = Math.max(4, Math.min(100, pct))
  return (
    <div className="relative h-[6px] w-full rounded-full bg-white/[0.08] overflow-hidden">
      <div
        className="relative h-full rounded-full overflow-hidden transition-[width] duration-300"
        style={{
          width: `${safePct}%`,
          backgroundColor: barColor,
          boxShadow: `0 0 8px ${barColor}55`,
        }}
      >
        <div
          className="absolute inset-0 skybot-energy-particles opacity-85"
          style={{
            backgroundImage: particleBg,
            backgroundSize: '24px 6px, 16px 6px',
          }}
        />
      </div>
    </div>
  )
}

interface AccountStatusPopoverProps {
  open: boolean
  pinned: boolean
  onMouseEnter: () => void
  onMouseLeave: () => void
  onClose: () => void
}

/**
 * 个人账号「状态与算力速览卡」
 * - 固定尺寸：宽 296px × 高 390px
 * - 顶部名片与免打扰开关
 * - 默认主控快切行（PUT /api/p1/shell-state）
 * - 中部多 Agent 算力能量条区（固定 max-h 176px + 内部滚轮顺滑滑动 + 3px 细滚动条）
 * - 底部 3 个轻量工具按钮 + 「账号与连接管理 →」
 */
export function AccountStatusPopover({
  open,
  pinned,
  onMouseEnter,
  onMouseLeave,
  onClose,
}: AccountStatusPopoverProps) {
  const openSettings = useStore(s => s.openSettings)
  const setActiveView = useStore(s => s.setActiveView)
  const profileName = useSettingsStore(s => s.profileName)
  const doNotDisturb = useShellStore(s => s.doNotDisturb)
  const setDoNotDisturb = useShellStore(s => s.setDoNotDisturb)
  const defaultController = useShellStore(s => s.defaultController)
  const setDefaultController = useShellStore(s => s.setDefaultController)
  const setShortcutsModalOpen = useShellStore(s => s.setShortcutsModalOpen)

  const cardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open || !pinned) return
    function onDown(e: MouseEvent) {
      const target = e.target as HTMLElement | null
      if (target?.closest('[data-account-avatar-trigger="true"]')) return
      if (cardRef.current && !cardRef.current.contains(target as Node)) {
        onClose()
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, pinned, onClose])

  if (!open) return null

  return (
    <div
      ref={cardRef}
      data-account-status-card="true"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{ left: 64, bottom: 12, width: 296, height: 390 }}
      className="fixed z-[92] rounded-[14px] bg-[#222630] border border-white/[0.1] shadow-[0_20px_50px_rgba(0,0,0,0.72)] flex flex-col overflow-hidden text-[#E8ECF4] animate-more-unfold"
    >
      {/* 1. 顶部名片与免打扰开关 */}
      <div className="px-3.5 pt-3 pb-2.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-9 h-9 rounded-full bg-[#1A1D24] bg-cover bg-center border border-[#DCE4F2]/30 shrink-0"
            style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }}
          />
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-[#E8ECF4] truncate">
              {profileName || 'Skyron'}
            </div>
            <div className="flex items-center gap-1.5 text-[10.5px] text-zinc-400">
              <span className="w-1.5 h-1.5 rounded-full bg-[#8CE0C3] shadow-[0_0_6px_#8CE0C3]" />
              <span>本机已就绪</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={doNotDisturb}
          onClick={() => setDoNotDisturb(!doNotDisturb)}
          title={doNotDisturb ? '已开启免打扰：后台任务静默归档' : '开启免打扰模式'}
          className={`h-7 px-2.5 rounded-full border text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
            doNotDisturb
              ? 'bg-[#DCE4F2]/15 border-[#DCE4F2]/40 text-[#DCE4F2]'
              : 'bg-white/[0.04] border-white/[0.09] text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <BellOff size={11} />
          <span>免打扰</span>
        </button>
      </div>

      {/* 2. 默认主控快切行 */}
      <div className="px-3.5 py-2 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
        <span className="text-[11.5px] text-zinc-400 shrink-0">默认主控</span>
        <select
          aria-label="默认主控快切"
          value={defaultController}
          onChange={e => setDefaultController(e.target.value)}
          className="h-7 max-w-[180px] px-2 rounded-[7px] bg-[#1A1D24] border border-white/[0.1] text-[11.5px] text-[#DCE4F2] outline-none focus:border-[#DCE4F2]/45 cursor-pointer truncate"
        >
          {CONTROLLER_OPTIONS.map(opt => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* 3. 中部：多 Agent 算力能量条区（固定最大高度 176px + 内部顺滑滚动） */}
      <div className="px-3.5 py-2 flex-1 min-h-0 flex flex-col">
        <div className="flex items-center justify-between mb-1.5 shrink-0">
          <span className="text-[10.5px] font-medium text-zinc-400">多 Agent 算力余量</span>
          <span className="text-[10px] text-zinc-400">滚轮查看更多</span>
        </div>

        <div
          data-account-quota-scroll="true"
          className="max-h-[176px] overflow-y-auto pr-1.5 skybot-thin-scroll flex flex-col gap-2.5"
        >
          {DEFAULT_AGENT_QUOTAS.map(row => (
            <div key={row.id} className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <AgentBrandBadge brand={row.brand} size={20} />
                  <span className="text-[11.5px] font-medium text-zinc-200 truncate">
                    {row.name}
                  </span>
                </div>
                <span className="text-[10px] text-zinc-400 shrink-0 tabular-nums">
                  {row.resetHint}
                </span>
              </div>

              {row.billingType === 'subscription' ? (
                <div className="grid grid-cols-2 gap-2 pl-[26px]">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between text-[10px] text-zinc-400 tabular-nums">
                      <span>5h</span>
                      <span>{row.fiveHourPct ?? 0}%</span>
                    </div>
                    <EnergyBar
                      pct={row.fiveHourPct ?? 0}
                      barColor={row.barColor}
                      particleBg={row.particleBg}
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between text-[10px] text-zinc-400 tabular-nums">
                      <span>周</span>
                      <span>{row.weekPct ?? 0}%</span>
                    </div>
                    <EnergyBar
                      pct={row.weekPct ?? 0}
                      barColor={row.barColor}
                      particleBg={row.particleBg}
                    />
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 pl-[26px]">
                  <div className="flex-1 min-w-0">
                    <EnergyBar
                      pct={row.balancePct ?? 0}
                      barColor={row.barColor}
                      particleBg={row.particleBg}
                    />
                  </div>
                  <span className="text-[11.5px] font-semibold font-mono text-[#7CC4ED] shrink-0 tabular-nums">
                    {row.balanceText}
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 4. 底部实用工具区 + 账号与连接管理 */}
      <div className="px-3 pt-2 pb-2.5 border-t border-white/[0.08] bg-[#1C2029] shrink-0 flex flex-col gap-2">
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => {
              onClose()
              setShortcutsModalOpen(true)
            }}
            className="h-7 px-1.5 rounded-[7px] bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-[10.5px] text-zinc-300 hover:text-[#DCE4F2] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
          >
            <Keyboard size={11.5} />
            <span className="truncate">快捷键速查</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose()
              openSettings('app')
            }}
            className="h-7 px-1.5 rounded-[7px] bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-[10.5px] text-zinc-300 hover:text-[#DCE4F2] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
          >
            <FolderOpen size={11.5} />
            <span className="truncate">本地工作区与日志</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose()
              setActiveView('library')
            }}
            className="h-7 px-1.5 rounded-[7px] bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-[10.5px] text-zinc-300 hover:text-[#DCE4F2] inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
          >
            <BookOpen size={11.5} />
            <span className="truncate">使用文档</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onClose()
            openSettings('account')
          }}
          className="w-full flex items-center justify-between px-1.5 py-0.5 text-[11px] text-zinc-400 hover:text-[#DCE4F2] transition-colors cursor-pointer"
        >
          <span>账号与连接管理</span>
          <ArrowRight size={12} />
        </button>
      </div>
    </div>
  )
}

/**
 * 快捷键速查浮层
 */
export function ShortcutsQuickModal() {
  const open = useShellStore(s => s.shortcutsModalOpen)
  const setOpen = useShellStore(s => s.setShortcutsModalOpen)

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setOpen])

  if (!open) return null

  const shortcuts = [
    { keys: ['Ctrl', 'K'], desc: '打开 / 关闭全局搜索浮层' },
    { keys: ['Ctrl', ','], desc: '打开全局设置中心' },
    { keys: ['Ctrl', '\\'], desc: '切换 1+1 轻分屏对照模式' },
    { keys: ['↑', '↓'], desc: '在搜索浮层或会话列表中移动选择' },
    { keys: ['Esc'], desc: '关闭当前浮层、弹窗或右侧抽屉' },
  ]

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      onMouseDown={e => {
        if (e.target === e.currentTarget) setOpen(false)
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="快捷键速查"
        className="w-full max-w-[400px] rounded-[14px] bg-[#222630] border border-white/[0.1] shadow-2xl overflow-hidden text-[#E8ECF4]"
      >
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold">
            <Keyboard size={15} className="text-[#DCE4F2]" />
            <span>快捷键速查</span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
        <div className="p-4 flex flex-col gap-2.5">
          {shortcuts.map(item => (
            <div key={item.desc} className="flex items-center justify-between gap-3 text-[12.5px]">
              <span className="text-zinc-300">{item.desc}</span>
              <div className="flex items-center gap-1 shrink-0">
                {item.keys.map(k => (
                  <kbd
                    key={k}
                    className="px-1.5 py-0.5 rounded bg-[#1A1D24] border border-white/[0.12] font-mono text-[11px] text-[#DCE4F2]"
                  >
                    {k}
                  </kbd>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
