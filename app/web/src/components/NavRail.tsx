import { useState } from 'react'
import { type ActiveView, useStore, useShallow } from '../store'
import { useInboxStore } from '../stores/inboxStore'
import {
  MessageSquare, Inbox, Search, BookOpen, Blocks, Map,
  Terminal, FileCode, Sparkles, Database, Globe, Workflow,
  Plus, Settings,
} from 'lucide-react'
import ipImg from '../assets/ip.png'

const CORE_NAV: { view: ActiveView; icon: React.ReactNode; label: string }[] = [
  { view: 'chat',   icon: <MessageSquare size={18} strokeWidth={1.75} />, label: '消息' },
  { view: 'inbox',  icon: <Inbox         size={18} strokeWidth={1.75} />, label: '收件箱' },
  { view: 'search', icon: <Search        size={18} strokeWidth={1.75} />, label: '全局搜索' },
  { view: 'book',   icon: <BookOpen      size={18} strokeWidth={1.75} />, label: '知识库' },
  { view: 'idea',   icon: <Blocks        size={18} strokeWidth={1.75} />, label: 'MCP 工具' },
  { view: 'map',    icon: <Map           size={18} strokeWidth={1.75} />, label: '团队地图' },
]

const WHEEL_ITEMS: { view?: ActiveView; icon: React.ReactNode; label: string }[] = [
  { icon: <Terminal size={16} strokeWidth={1.75} />, label: '终端' },
  { icon: <FileCode size={16} strokeWidth={1.75} />, label: '代码片段' },
  { icon: <Sparkles size={16} strokeWidth={1.75} />, label: '提示词库' },
  { icon: <Database size={16} strokeWidth={1.75} />, label: '数据源' },
  { icon: <Globe    size={16} strokeWidth={1.75} />, label: '网页收藏' },
  { view: 'note', icon: <Workflow size={16} strokeWidth={1.75} />, label: '自动化' },
]

type TooltipState = { label: string; y: number } | null

const ICON_BASE = 'relative w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-[#222222] transition-colors shrink-0'
const ICON_ACTIVE = 'relative w-9 h-9 rounded-xl flex items-center justify-center bg-[#161616] text-[#10B981] border border-[#262626] before:content-[""] before:absolute before:-left-[10px] before:w-[2px] before:h-4 before:bg-[#10B981] before:rounded-r'

export function PlacesRail({
  sidebarCollapsed = false,
  onExpandSidebar,
}: {
  sidebarCollapsed?: boolean
  onExpandSidebar?: () => void
}) {
  const { activeView, setActiveView, commandPaletteOpen, setCommandPaletteOpen, settingsModalOpen, openSettings } = useStore(useShallow(s => ({
    activeView: s.activeView,
    setActiveView: s.setActiveView,
    commandPaletteOpen: s.commandPaletteOpen,
    setCommandPaletteOpen: s.setCommandPaletteOpen,
    settingsModalOpen: s.settingsModalOpen,
    openSettings: s.openSettings,
  })))
  const inboxCounts = useInboxStore(s => s.counts)

  const [tooltip, setTooltip] = useState<TooltipState>(null)

  function showTooltip(e: React.MouseEvent, label: string) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    setTooltip({ label, y: rect.top + rect.height / 2 })
  }

  function hideTooltip() {
    setTooltip(null)
  }

  return (
    <>
      <aside
        className="w-[56px] h-full bg-[#0A0A0A] border-r border-[#262626] flex flex-col items-center justify-between py-3 select-none shrink-0 overflow-x-hidden"
        aria-label="导航"
      >
        {/* 顶部 IP 形象 */}
        <div className="flex-shrink-0 flex items-center justify-center">
          <img
            src={ipImg}
            alt="Skybot"
            width={34}
            height={34}
            className="object-contain"
            draggable={false}
          />
        </div>

        {/* 中间导航区 */}
        <div className="flex flex-col items-center my-auto">
          {/* 核心导航 */}
          <nav className="flex flex-col items-center gap-1.5" aria-label="页面导航">
            {CORE_NAV.map(({ view, icon, label }) => {
              const showNeedsYouBadge = view === 'inbox' && inboxCounts.needs_you > 0
              const showInProgressDot = view === 'inbox' && inboxCounts.needs_you === 0 && inboxCounts.in_progress > 0
              return (
                <button
                  key={view}
                  type="button"
                  aria-label={label}
                  onClick={() => {
                    if (view === 'search') {
                      setCommandPaletteOpen(true)
                    } else if (view === 'chat' && activeView === 'chat' && sidebarCollapsed) {
                      onExpandSidebar?.()
                    } else {
                      setActiveView(view)
                    }
                  }}
                  onMouseEnter={e => showTooltip(e, view === 'search' ? '全局搜索 (Ctrl+K)' : label)}
                  onMouseLeave={hideTooltip}
                  className={(activeView === view || (view === 'search' && commandPaletteOpen)) ? ICON_ACTIVE : ICON_BASE}
                >
                  {icon}
                  {showNeedsYouBadge && (
                    <span
                      data-rail-inbox-badge="needs_you"
                      className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-[#F59E0B] text-[#0A0A0A] text-[9.5px] font-semibold leading-none flex items-center justify-center ring-2 ring-[#0A0A0A]"
                    >
                      {inboxCounts.needs_you > 99 ? '99+' : inboxCounts.needs_you}
                    </span>
                  )}
                  {showInProgressDot && (
                    <span
                      data-rail-inbox-badge="in_progress"
                      className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#10B981] ring-2 ring-[#0A0A0A]"
                    />
                  )}
                </button>
              )
            })}
          </nav>

          {/* 分割线 */}
          <div className="w-5 border-t border-[#262626] my-3" />

          {/* 自定义轮盘 */}
          <div className="w-10 h-[132px] rounded-full bg-[#161616] border border-[#262626] overflow-hidden relative">
            <div
              className="h-full overflow-y-auto py-2 flex flex-col items-center gap-1 snap-y snap-mandatory [&::-webkit-scrollbar]:hidden"
              style={{
                scrollbarWidth: 'none',
                maskImage: 'linear-gradient(to bottom, transparent, black 14%, black 86%, transparent)',
                WebkitMaskImage: 'linear-gradient(to bottom, transparent, black 14%, black 86%, transparent)',
              }}
            >
              {WHEEL_ITEMS.map((item, i) => {
                const isWheelActive = Boolean(item.view && activeView === item.view)
                return (
                  <button
                    key={i}
                    type="button"
                    aria-label={item.label}
                    onClick={() => { if (item.view) setActiveView(item.view) }}
                    onMouseEnter={e => showTooltip(e, item.label)}
                    onMouseLeave={hideTooltip}
                    className={`w-9 h-9 flex-shrink-0 snap-start flex items-center justify-center rounded-full transition-colors ${
                      isWheelActive
                        ? 'bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/40'
                        : 'text-zinc-500 hover:text-zinc-100 hover:bg-[#222222]'
                    }`}
                  >
                    {item.icon}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 添加按钮 */}
          <button
            type="button"
            aria-label="添加自定义功能"
            onMouseEnter={e => showTooltip(e, '添加自定义功能')}
            onMouseLeave={hideTooltip}
            className="mt-2 w-8 h-8 rounded-full border border-dashed border-[#262626] text-zinc-500 hover:text-zinc-200 hover:border-zinc-500 flex items-center justify-center transition-colors"
          >
            <Plus size={15} strokeWidth={1.75} />
          </button>
        </div>

        {/* 底部设置按钮 + 用户头像 */}
        <div className="flex flex-col items-center gap-2 shrink-0">
          <button
            type="button"
            aria-label="设置"
            onClick={() => openSettings()}
            onMouseEnter={e => showTooltip(e, '设置 (Ctrl+,)')}
            onMouseLeave={hideTooltip}
            className={settingsModalOpen ? ICON_ACTIVE : ICON_BASE}
          >
            <Settings size={17} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            aria-label="账号与设置"
            onClick={() => openSettings('account')}
            onMouseEnter={e => showTooltip(e, '账号与设置')}
            onMouseLeave={hideTooltip}
            className="w-7 h-7 rounded-full bg-[#22222c] bg-cover bg-center border-2 border-[#2e2e3a] cursor-pointer hover:border-[#10B981] transition-colors duration-[180ms] flex-shrink-0"
            style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }}
          />
        </div>
      </aside>

      {/* Tooltip：fixed 定位，逃出 overflow-hidden */}
      {tooltip && (
        <div
          className="fixed z-[9999] pointer-events-none"
          style={{ left: 64, top: tooltip.y, transform: 'translateY(-50%)' }}
        >
          <span className="bg-[#161616] border border-[#262626] text-zinc-100 text-xs px-2.5 py-1 rounded-md shadow-lg whitespace-nowrap block">
            {tooltip.label}
          </span>
        </div>
      )}
    </>
  )
}
