import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  BarChart2,
  BellOff,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Keyboard,
  RefreshCw,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { useStore } from '../../store'
import { useShellStore } from '../../stores/shellStore'
import { useSettingsStore } from '../../stores/settingsStore'

interface AgentQuotaCardRow {
  id: string
  name: string
  glyph: string
  resetHint: string
  billingType: 'subscription' | 'api_balance'
  /** Subscription mode: 5h & weekly remaining % */
  fiveHourPct?: number
  weekPct?: number
  /** API balance mode: remaining % & display balance text */
  balancePct?: number
  balanceText?: string
}

const DEFAULT_AGENT_QUOTAS: AgentQuotaCardRow[] = [
  {
    id: 'codex',
    name: 'GPT / Codex',
    glyph: 'G',
    resetHint: '2h 18m 后重置',
    billingType: 'subscription',
    fiveHourPct: 78,
    weekPct: 64,
  },
  {
    id: 'gemini',
    name: 'Gemini / Antigravity',
    glyph: '✦',
    resetHint: '3h 40m 后重置',
    billingType: 'subscription',
    fiveHourPct: 86,
    weekPct: 71,
  },
  {
    id: 'claude',
    name: 'Claude',
    glyph: 'C',
    resetHint: '4h 05m 后重置',
    billingType: 'subscription',
    fiveHourPct: 54,
    weekPct: 82,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    glyph: 'D',
    resetHint: '按量 API',
    billingType: 'api_balance',
    balancePct: 44,
    balanceText: '¥8.86',
  },
  {
    id: 'cursor',
    name: 'Cursor / 扩展',
    glyph: 'A',
    resetHint: '每周一重置',
    billingType: 'subscription',
    fiveHourPct: 92,
    weekPct: 88,
  },
]

const SOFT_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1]
const SOFT_EXIT: [number, number, number, number] = [0.4, 0, 0.2, 1]
const ROW_SPRING = {
  type: 'spring' as const,
  stiffness: 480,
  damping: 34,
  mass: 0.65,
}

/** 极简单色细线进度条：正常态统一雾白 #DCE4F2，仅低于 20% 才亮柔和琥珀预警 */
function MonochromeQuotaBar({ pct }: { pct: number }) {
  const safePct = Math.max(4, Math.min(100, pct))
  const isLow = pct < 20
  return (
    <div className="relative h-[3.5px] w-full rounded-full bg-white/[0.08] overflow-hidden">
      <div
        className="h-full rounded-full transition-[width] duration-300"
        style={{
          width: `${safePct}%`,
          backgroundColor: isLow ? '#F4A261' : '#DCE4F2',
          opacity: isLow ? 0.95 : 0.85,
        }}
      />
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
 * 个人账号极简线性菜单 + 同卡片内平滑滑切「算力与用量」子面板
 * - 主菜单向现代桌面端极简线性风格看齐（去颜色污染、去冗余默认主控）
 * - 点击「算力与用量」在同一卡片内平滑左滑切入去赛博化的单色额度面板，支持一键返回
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
  const setShortcutsModalOpen = useShellStore(s => s.setShortcutsModalOpen)

  const [view, setView] = useState<'main' | 'quota'>('main')
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [refreshSpin, setRefreshSpin] = useState(0)
  const cardRef = useRef<HTMLDivElement>(null)

  // 每次关闭后复位回主菜单视图
  useEffect(() => {
    if (!open) {
      const t = window.setTimeout(() => {
        setView('main')
        setHoveredKey(null)
      }, 180)
      return () => window.clearTimeout(t)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      const target = e.target as HTMLElement | null
      if (target?.closest('[data-account-avatar-trigger="true"]')) return
      if (cardRef.current && !cardRef.current.contains(target as Node)) {
        onClose()
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (view === 'quota') {
          setView('main')
        } else {
          onClose()
        }
      }
    }
    if (pinned || view === 'quota') {
      document.addEventListener('mousedown', onDown)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, pinned, view, onClose])

  // 主菜单摘要：展示核心订阅模型当前 5h 余量概览
  const primarySummaryPct = DEFAULT_AGENT_QUOTAS[1]?.fiveHourPct ?? 86

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {open && (
          <motion.div
            ref={cardRef}
            key="account-status-card"
            data-account-status-card="true"
            initial={{ opacity: 0, x: -8, y: 4, scale: 0.96, filter: 'blur(4px)' }}
            animate={{ opacity: 1, x: 0, y: 0, scale: 1, filter: 'blur(0px)' }}
            exit={{
              opacity: 0,
              x: -6,
              y: 3,
              scale: 0.97,
              filter: 'blur(3px)',
              transition: { duration: 0.16, ease: SOFT_EXIT },
            }}
            transition={{ duration: 0.22, ease: SOFT_EASE }}
            onMouseEnter={onMouseEnter}
            onMouseLeave={() => {
              setHoveredKey(null)
              if (view === 'main') onMouseLeave()
            }}
            style={{
              left: 64,
              bottom: 12,
              width: 280,
              transformOrigin: 'left bottom',
              boxShadow: '0 22px 54px rgba(0,0,0,0.72), inset 0 1px 0 rgba(255,255,255,0.08)',
            }}
            className="fixed z-[92] rounded-[14px] bg-[#1C2029]/96 backdrop-blur-2xl border border-white/[0.09] overflow-hidden text-[#E8ECF4]"
          >
            <AnimatePresence mode="wait" initial={false}>
              {view === 'main' ? (
                <motion.div
                  key="account-view-main"
                  data-account-menu-view="main"
                  initial={{ opacity: 0, x: -16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.18, ease: SOFT_EASE }}
                  className="flex flex-col py-1.5"
                >
                  {/* 1. 顶部身份名片行 */}
                  <div className="px-1.5 pb-1.5 border-b border-white/[0.07]">
                    <button
                      type="button"
                      onClick={() => {
                        onClose()
                        openSettings('account')
                      }}
                      onMouseEnter={() => setHoveredKey('profile')}
                      className="relative w-full flex items-center gap-2.5 px-2 py-2 rounded-[10px] text-left cursor-pointer group"
                    >
                      {hoveredKey === 'profile' && (
                        <motion.span
                          layoutId="account-menu-hover"
                          transition={ROW_SPRING}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 rounded-[10px] bg-white/[0.06]"
                        />
                      )}
                      <div
                        className="relative z-10 w-9 h-9 rounded-full bg-[#121418] bg-cover bg-center border border-white/[0.14] shrink-0"
                        style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }}
                      />
                      <div className="relative z-10 flex-1 min-w-0">
                        <div className="text-[13px] font-semibold text-[#E8ECF4] truncate leading-tight">
                          {profileName || 'Skyron'}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-zinc-400 mt-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#8CE0C3]" />
                          <span className="truncate">本机已就绪</span>
                        </div>
                      </div>
                      <ChevronRight
                        size={14}
                        className="relative z-10 text-zinc-500 group-hover:text-zinc-300 transition-colors shrink-0"
                      />
                    </button>
                  </div>

                  {/* 2. 算力与用量入口 + 免打扰开关 */}
                  <div className="px-1.5 py-1.5 border-b border-white/[0.07] flex flex-col gap-0.5">
                    <button
                      type="button"
                      data-account-open-quota="true"
                      onClick={() => {
                        setHoveredKey(null)
                        setView('quota')
                      }}
                      onMouseEnter={() => setHoveredKey('quota')}
                      className="relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[9px] text-left cursor-pointer group"
                    >
                      {hoveredKey === 'quota' && (
                        <motion.span
                          layoutId="account-menu-hover"
                          transition={ROW_SPRING}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 rounded-[9px] bg-white/[0.06]"
                        />
                      )}
                      <BarChart2 size={14.5} strokeWidth={1.75} className="relative z-10 text-zinc-400 group-hover:text-[#DCE4F2] transition-colors shrink-0" />
                      <span className="relative z-10 flex-1 text-[12.5px] text-zinc-200 group-hover:text-white transition-colors">
                        算力与用量
                      </span>
                      <span className="relative z-10 inline-flex items-center gap-1.5 shrink-0">
                        <span className="w-6 h-[3.5px] rounded-full bg-white/[0.1] overflow-hidden inline-block">
                          <span
                            className="block h-full rounded-full bg-[#DCE4F2]/85"
                            style={{ width: `${primarySummaryPct}%` }}
                          />
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                          {primarySummaryPct}%
                        </span>
                        <ChevronRight size={13.5} className="text-zinc-500 group-hover:text-zinc-300 transition-colors" />
                      </span>
                    </button>

                    <div
                      onMouseEnter={() => setHoveredKey('dnd')}
                      className="relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[9px]"
                    >
                      {hoveredKey === 'dnd' && (
                        <motion.span
                          layoutId="account-menu-hover"
                          transition={ROW_SPRING}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 rounded-[9px] bg-white/[0.06]"
                        />
                      )}
                      <BellOff size={14.5} strokeWidth={1.75} className="relative z-10 text-zinc-400 shrink-0" />
                      <span className="relative z-10 flex-1 text-[12.5px] text-zinc-200">
                        免打扰模式
                      </span>
                      <motion.button
                        whileTap={{ scale: 0.94 }}
                        type="button"
                        role="switch"
                        aria-checked={doNotDisturb}
                        aria-label="免打扰模式"
                        onClick={() => setDoNotDisturb(!doNotDisturb)}
                        className={`relative z-10 w-8 h-[18px] rounded-full transition-colors duration-200 cursor-pointer shrink-0 ${
                          doNotDisturb ? 'bg-[#DCE4F2]/85' : 'bg-white/[0.14]'
                        }`}
                      >
                        <motion.span
                          layout
                          transition={{ type: 'spring', stiffness: 560, damping: 32 }}
                          className={`absolute top-[2px] w-[14px] h-[14px] rounded-full shadow-sm ${
                            doNotDisturb
                              ? 'left-[16px] bg-[#121418]'
                              : 'left-[2px] bg-zinc-300'
                          }`}
                        />
                      </motion.button>
                    </div>
                  </div>

                  {/* 3. 高频工具与帮助 */}
                  <div className="px-1.5 py-1.5 border-b border-white/[0.07] flex flex-col gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        onClose()
                        setShortcutsModalOpen(true)
                      }}
                      onMouseEnter={() => setHoveredKey('shortcuts')}
                      className="relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[9px] text-left cursor-pointer group"
                    >
                      {hoveredKey === 'shortcuts' && (
                        <motion.span
                          layoutId="account-menu-hover"
                          transition={ROW_SPRING}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 rounded-[9px] bg-white/[0.06]"
                        />
                      )}
                      <Keyboard size={14.5} strokeWidth={1.75} className="relative z-10 text-zinc-400 group-hover:text-[#DCE4F2] transition-colors shrink-0" />
                      <span className="relative z-10 flex-1 text-[12.5px] text-zinc-200 group-hover:text-white transition-colors">
                        键盘快捷键
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose()
                        openSettings('app')
                      }}
                      onMouseEnter={() => setHoveredKey('workspace')}
                      className="relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[9px] text-left cursor-pointer group"
                    >
                      {hoveredKey === 'workspace' && (
                        <motion.span
                          layoutId="account-menu-hover"
                          transition={ROW_SPRING}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 rounded-[9px] bg-white/[0.06]"
                        />
                      )}
                      <FolderOpen size={14.5} strokeWidth={1.75} className="relative z-10 text-zinc-400 group-hover:text-[#DCE4F2] transition-colors shrink-0" />
                      <span className="relative z-10 flex-1 text-[12.5px] text-zinc-200 group-hover:text-white transition-colors">
                        本地工作区与日志
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClose()
                        setActiveView('library')
                      }}
                      onMouseEnter={() => setHoveredKey('docs')}
                      className="relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[9px] text-left cursor-pointer group"
                    >
                      {hoveredKey === 'docs' && (
                        <motion.span
                          layoutId="account-menu-hover"
                          transition={ROW_SPRING}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 rounded-[9px] bg-white/[0.06]"
                        />
                      )}
                      <BookOpen size={14.5} strokeWidth={1.75} className="relative z-10 text-zinc-400 group-hover:text-[#DCE4F2] transition-colors shrink-0" />
                      <span className="relative z-10 flex-1 text-[12.5px] text-zinc-200 group-hover:text-white transition-colors">
                        使用文档
                      </span>
                    </button>
                  </div>

                  {/* 4. 底部账号管理 */}
                  <div className="px-1.5 pt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onClose()
                        openSettings('account')
                      }}
                      onMouseEnter={() => setHoveredKey('manage')}
                      className="relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[9px] text-left cursor-pointer group"
                    >
                      {hoveredKey === 'manage' && (
                        <motion.span
                          layoutId="account-menu-hover"
                          transition={ROW_SPRING}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 rounded-[9px] bg-white/[0.06]"
                        />
                      )}
                      <SlidersHorizontal size={14} strokeWidth={1.75} className="relative z-10 text-zinc-400 group-hover:text-[#DCE4F2] transition-colors shrink-0" />
                      <span className="relative z-10 flex-1 text-[12.5px] text-zinc-300 group-hover:text-white transition-colors">
                        账号与连接管理
                      </span>
                      <ArrowRight size={13} className="relative z-10 text-zinc-500 group-hover:text-zinc-300 transition-colors shrink-0" />
                    </button>
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="account-view-quota"
                  data-account-menu-view="quota"
                  initial={{ opacity: 0, x: 18 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 18 }}
                  transition={{ duration: 0.18, ease: SOFT_EASE }}
                  className="flex flex-col"
                >
                  {/* 顶部返回导航栏 */}
                  <div className="px-2.5 py-2.5 border-b border-white/[0.07] flex items-center justify-between gap-2">
                    <button
                      type="button"
                      data-account-quota-back="true"
                      onClick={() => setView('main')}
                      className="inline-flex items-center gap-1 px-1.5 py-1 rounded-[7px] text-[12px] text-zinc-300 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <ChevronLeft size={14} />
                      <span>返回</span>
                    </button>

                    <span className="text-[12px] font-medium text-[#E8ECF4]">算力与用量</span>

                    <button
                      type="button"
                      aria-label="刷新额度"
                      title="刷新额度"
                      onClick={() => setRefreshSpin(c => c + 1)}
                      className="w-6 h-6 rounded-[7px] flex items-center justify-center text-zinc-400 hover:text-[#DCE4F2] hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <motion.span
                        animate={{ rotate: refreshSpin * 360 }}
                        transition={{ duration: 0.45, ease: SOFT_EASE }}
                        className="inline-flex items-center justify-center"
                      >
                        <RefreshCw size={12.5} />
                      </motion.span>
                    </button>
                  </div>

                  {/* 去赛博化单色极简额度列表 */}
                  <div
                    data-account-quota-scroll="true"
                    className="max-h-[256px] overflow-y-auto px-3 py-2.5 skybot-thin-scroll flex flex-col gap-3"
                  >
                    {DEFAULT_AGENT_QUOTAS.map(row => (
                      <div key={row.id} className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-5 h-5 rounded-[6px] bg-white/[0.06] border border-white/[0.08] text-[#B8C0D0] text-[10px] font-semibold inline-flex items-center justify-center shrink-0 select-none">
                              {row.glyph}
                            </span>
                            <span className="text-[12px] font-medium text-[#E8ECF4] truncate">
                              {row.name}
                            </span>
                          </div>
                          <span className="text-[10.5px] text-zinc-500 shrink-0 tabular-nums">
                            {row.resetHint}
                          </span>
                        </div>

                        {row.billingType === 'subscription' ? (
                          <div className="grid grid-cols-2 gap-2.5 pl-[28px]">
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center justify-between text-[10.5px] text-zinc-400 tabular-nums">
                                <span>5h</span>
                                <span className="font-mono text-zinc-300">{row.fiveHourPct ?? 0}%</span>
                              </div>
                              <MonochromeQuotaBar pct={row.fiveHourPct ?? 0} />
                            </div>
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center justify-between text-[10.5px] text-zinc-400 tabular-nums">
                                <span>周</span>
                                <span className="font-mono text-zinc-300">{row.weekPct ?? 0}%</span>
                              </div>
                              <MonochromeQuotaBar pct={row.weekPct ?? 0} />
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2.5 pl-[28px]">
                            <div className="flex-1 min-w-0">
                              <MonochromeQuotaBar pct={row.balancePct ?? 0} />
                            </div>
                            <span className="text-[11.5px] font-medium font-mono text-[#DCE4F2] shrink-0 tabular-nums">
                              {row.balanceText}
                            </span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* 底部详情与管理跳转 */}
                  <div className="px-1.5 py-1.5 border-t border-white/[0.07] bg-[#171B23]/70 flex flex-col gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        onClose()
                        openSettings('quota')
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-[8px] text-[12px] text-zinc-300 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <span>使用详情与历史</span>
                      <ChevronRight size={13} className="text-zinc-500" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose()
                        openSettings('account')
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-[8px] text-[12px] text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <span>管理账号与连接</span>
                      <ChevronRight size={13} className="text-zinc-500" />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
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

  const shortcuts = [
    { keys: ['Ctrl', 'K'], desc: '打开 / 关闭全局搜索浮层' },
    { keys: ['Ctrl', ','], desc: '打开全局设置中心' },
    { keys: ['Ctrl', '\\'], desc: '切换 1+1 轻分屏对照模式' },
    { keys: ['↑', '↓'], desc: '在搜索浮层或会话列表中移动选择' },
    { keys: ['Esc'], desc: '关闭当前浮层、弹窗或右侧抽屉' },
  ]

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {open && (
          <motion.div
            key="shortcuts-modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: SOFT_EASE }}
            className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 backdrop-blur-[4px] p-4"
            onMouseDown={e => {
              if (e.target === e.currentTarget) setOpen(false)
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="快捷键速查"
              initial={{ opacity: 0, y: -10, scale: 0.96, filter: 'blur(4px)' }}
              animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -6, scale: 0.97, filter: 'blur(3px)', transition: { duration: 0.16, ease: SOFT_EXIT } }}
              transition={{ duration: 0.22, ease: SOFT_EASE }}
              className="w-full max-w-[400px] rounded-[14px] bg-[#1C2029]/96 backdrop-blur-2xl border border-white/[0.1] shadow-2xl overflow-hidden text-[#E8ECF4]"
            >
              <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
                <div className="flex items-center gap-2 text-[13.5px] font-semibold">
                  <Keyboard size={15} className="text-[#DCE4F2]" />
                  <span>快捷键速查</span>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] transition-colors cursor-pointer"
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
                          className="px-1.5 py-0.5 rounded bg-[#121418] border border-white/[0.12] font-mono text-[11px] text-[#DCE4F2]"
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  )
}
