import { useEffect, useRef, useState } from 'react'
import {
  Activity, ChevronDown, Check, Pause, Users, Settings2,
  Pencil, SlidersHorizontal, History, PanelRight, MoreHorizontal,
} from 'lucide-react'
import { TEAM_BOTS, STATUS_COLOR, MOCK_TODOS, type TeamBot } from './chatData'

export interface ChatWorkspaceCallbacks {
  onOpenRightDrawer: (tab: 'bot' | 'files', botId?: string) => void
}

// ── 豆豆眼头像 ────────────────────────────────────────────────────────────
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

// ── 左上角 Trace 胶囊（极简化：图标 + "Trace" + ChevronDown，向下竖排面板）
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
      <button type="button" onClick={() => setOpen(o => !o)} aria-haspopup="true" aria-expanded={open}
        className="h-8 px-3 rounded-full bg-[#111114]/90 border border-[#303035] text-xs text-zinc-300 flex items-center gap-1.5 hover:border-zinc-600 transition-colors backdrop-blur-sm">
        <Activity size={12} strokeWidth={1.75} />
        <span className="text-[12px] tracking-wide">Trace</span>
        <ChevronDown size={11} strokeWidth={1.75} className={`text-zinc-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 top-10 w-48 bg-[#111114] border border-[#303035] rounded-2xl p-2 shadow-2xl z-50 flex flex-col gap-0.5 backdrop-blur-sm">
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

// ── 3D 灵动岛（Apple Dynamic Island 风格）────────────────────────────────
// 状态色 CSS 变量：待命 #A855F7，运行 #F59E0B，警告 #EF4444
function IslandPill({ running, onToggleDemo, onOpenBot, onSetLeader, groupMode }: {
  running: boolean
  onToggleDemo: () => void
  onOpenBot: (botId: string) => void
  onSetLeader: (botId: string) => void
  groupMode: boolean
}) {
  const [cardOpen, setCardOpen] = useState(false)
  const [ctxOpen, setCtxOpen]   = useState(false)
  const [botMenuOpen, setBotMenuOpen] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const ctxRef  = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function close(e: MouseEvent) {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) setCardOpen(false)
      if (ctxRef.current  && !ctxRef.current.contains(e.target as Node))  setCtxOpen(false)
    }
    if (cardOpen || ctxOpen) document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [cardOpen, ctxOpen])

  const working = TEAM_BOTS.find(b => b.status === 'running') ?? TEAM_BOTS[1]
  const glowColor = running ? '#F59E0B' : '#A855F7'

  // 3D 药丸样式：深黑本体 + 4 层阴影组合
  const pillShadow = [
    'inset 0 1px 0.5px rgba(255,255,255,0.22)',
    'inset 0 -2px 4px rgba(0,0,0,0.9)',
    `0 0 0 1px color-mix(in srgb, ${glowColor} 65%, transparent)`,
    `0 0 18px color-mix(in srgb, ${glowColor} 35%, transparent)`,
    '0 12px 28px rgba(0,0,0,0.85)',
  ].join(', ')

  return (
    <div ref={cardRef} className="relative pointer-events-auto">
      {/* 收起态 3D 药丸 */}
      <button
        type="button"
        onClick={() => setCardOpen(o => !o)}
        onContextMenu={e => { e.preventDefault(); setCtxOpen(o => !o); setCardOpen(false) }}
        style={{
          background: 'linear-gradient(to bottom, #111114, #050507, #020203)',
          boxShadow: pillShadow,
          transition: 'all 300ms ease',
        }}
        className="h-[36px] rounded-full flex items-center gap-2 px-3.5 cursor-pointer"
      >
        {running ? (
          <>
            <span onClick={e => { e.stopPropagation(); onOpenBot(working.id) }} className="flex items-center">
              <DotAvatar color={working.color} size={20} />
            </span>
            <Pencil size={12} strokeWidth={1.75} className="text-zinc-400 shrink-0" />
            <span className="text-[11px] font-mono tracking-wide text-zinc-200 whitespace-nowrap">SecondarySidebar.tsx</span>
            <span className="text-[11px] font-mono text-zinc-400 whitespace-nowrap">2/3</span>
            <span className="w-[6px] h-[6px] rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
          </>
        ) : groupMode ? (
          <>
            <span className="flex -space-x-1.5">
              {TEAM_BOTS.slice(0, 3).map(b => (
                <span key={b.id} className="ring-2 ring-[#050507] rounded-full"
                  onClick={e => { e.stopPropagation(); onOpenBot(b.id) }}>
                  <DotAvatar color={b.color} size={18} />
                </span>
              ))}
            </span>
            <span className="text-[11px] font-mono tracking-wider text-zinc-200 whitespace-nowrap">READY</span>
            <span className="w-[6px] h-[6px] rounded-full bg-[#10B981] shrink-0" />
          </>
        ) : (
          <>
            <span onClick={e => { e.stopPropagation(); onOpenBot(TEAM_BOTS[1].id) }} className="flex items-center">
              <DotAvatar color={TEAM_BOTS[1].color} size={20} />
            </span>
            <span className="text-[11px] font-mono tracking-wider text-zinc-200 whitespace-nowrap">BAILONG · IDLE</span>
            <span className="w-[6px] h-[6px] rounded-full bg-[#10B981] shrink-0" />
          </>
        )}
      </button>

      {/* 左键战况卡 */}
      {cardOpen && (
        <div className="absolute left-1/2 -translate-x-1/2 top-11 w-[380px] bg-[#111114] border border-[#303035] rounded-2xl p-3.5 shadow-2xl z-50 flex flex-col gap-3 backdrop-blur-sm">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-zinc-200">Skybot 工作站 · 侧边栏阶段</span>
            {/* 演示切换：群聊/单聊 + 待命/运行 */}
            <div className="flex items-center gap-1.5">
              <button type="button"
                className="h-6 px-2 rounded-full bg-[#1a1a1f] border border-[#303035] text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors"
                onClick={() => console.log('[demo] toggle group/single')}>
                {groupMode ? '群聊' : '单聊'}
              </button>
              <button type="button" onClick={onToggleDemo}
                className="h-6 px-2 rounded-full bg-[#1a1a1f] border border-[#303035] text-[11px] text-zinc-400 hover:text-zinc-200 flex items-center gap-1 transition-colors">
                {running ? '运行中' : '待命'}<ChevronDown size={10} strokeWidth={1.75} />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            {MOCK_TODOS.map((t, i) => {
              const color = t.state === 'done' ? '#10B981' : t.state === 'doing' ? '#F59E0B' : '#3F3F46'
              const bot = t.botName ? TEAM_BOTS.find(b => b.name === t.botName) : undefined
              return (
                <div key={i} className="flex items-center gap-2 text-[12px]">
                  <span className="w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0" style={{ borderColor: color }}>
                    {t.state === 'done'  && <Check size={9} strokeWidth={3} style={{ color }} />}
                    {t.state === 'doing' && <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ backgroundColor: color }} />}
                  </span>
                  <span className={t.state === 'todo' ? 'text-zinc-500' : 'text-zinc-300'}>{t.label}</span>
                  {bot && (
                    <span className="flex items-center gap-1 ml-auto shrink-0 cursor-pointer"
                      onClick={e => { e.stopPropagation(); onOpenBot(bot.id) }}>
                      <DotAvatar color={bot.color} size={14} />
                      <span className="text-[11px] text-zinc-500">{t.botName}</span>
                    </span>
                  )}
                </div>
              )
            })}
          </div>

          <div className="border-t border-[#262626] pt-2.5 flex flex-col gap-0.5">
            <span className="text-[11px] text-zinc-500 px-0.5 mb-1">在场成员</span>
            {TEAM_BOTS.map(b => (
              <div key={b.id} className="flex items-center gap-2 px-1 py-1 rounded-lg hover:bg-[#1a1a1f] transition-colors group">
                <DotAvatar color={b.color} size={20} />
                <span className="text-[12px] text-zinc-300">{b.name}</span>
                {b.isLeader && <span className="text-[10px] px-1 rounded bg-[#F59E0B]/10 text-[#F59E0B]">Leader</span>}
                <StatusDot status={b.status} />
                <button type="button" onClick={() => { onOpenBot(b.id); setCardOpen(false) }}
                  className="ml-auto p-1 rounded text-zinc-600 opacity-0 group-hover:opacity-100 hover:text-zinc-200 hover:bg-[#222226] transition-all" title="配置 Bot">
                  <SlidersHorizontal size={13} strokeWidth={1.75} />
                </button>
              </div>
            ))}
          </div>

          <div className="border-t border-[#262626] pt-2.5 flex items-center justify-between text-[11px] text-zinc-500">
            <span>4.2s · 3 次工具调用</span>
            <button type="button" className="flex items-center gap-1 hover:text-zinc-300 transition-colors"
              onClick={() => console.log('[placeholder] 运行历史')}>
              <History size={11} strokeWidth={1.75} />运行历史
            </button>
          </div>
        </div>
      )}

      {/* 右键快捷指挥菜单 */}
      {ctxOpen && (
        <div ref={ctxRef} className="absolute left-1/2 -translate-x-1/2 top-11 w-48 bg-[#111114] border border-[#303035] rounded-xl p-1.5 shadow-2xl z-50 flex flex-col gap-0.5 backdrop-blur-sm">
          <div className="relative">
            <button type="button" onClick={() => setBotMenuOpen(o => !o)}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1a1a1f] transition-colors">
              <span className="flex items-center gap-2"><Settings2 size={13} strokeWidth={1.75} className="text-zinc-500" />配置 Bot</span>
              <ChevronDown size={11} strokeWidth={1.75} className="text-zinc-600" />
            </button>
            {botMenuOpen && (
              <div className="absolute left-2 top-0 translate-x-full ml-1 w-36 bg-[#111114] border border-[#303035] rounded-xl p-1.5 shadow-2xl flex flex-col gap-0.5 z-10">
                {TEAM_BOTS.map(b => (
                  <button key={b.id} type="button"
                    onClick={() => { onOpenBot(b.id); setCtxOpen(false); setBotMenuOpen(false) }}
                    className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1a1a1f] transition-colors">
                    <DotAvatar color={b.color} size={16} />{b.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="relative group/leader">
            <button type="button"
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1a1a1f] transition-colors">
              <span className="flex items-center gap-2"><Users size={13} strokeWidth={1.75} className="text-zinc-500" />切换 Leader</span>
              <ChevronDown size={11} strokeWidth={1.75} className="text-zinc-600" />
            </button>
            <div className="hidden group-hover/leader:flex absolute left-2 top-0 translate-x-full ml-1 w-36 bg-[#111114] border border-[#303035] rounded-xl p-1.5 shadow-2xl flex-col gap-0.5 z-10">
              {TEAM_BOTS.map(b => (
                <button key={b.id} type="button"
                  onClick={() => { onSetLeader(b.id); setCtxOpen(false) }}
                  className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] transition-colors ${b.isLeader ? 'text-[#F59E0B]' : 'text-zinc-300 hover:bg-[#1a1a1f]'}`}>
                  <DotAvatar color={b.color} size={16} />{b.name}
                  {b.isLeader && <Check size={11} strokeWidth={2.5} className="ml-auto" />}
                </button>
              ))}
            </div>
          </div>
          <div className="border-t border-[#262626] my-1 mx-1.5" />
          <button type="button" disabled={!running}
            onClick={() => { console.log('[placeholder] 紧急暂停任务'); setCtxOpen(false) }}
            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] transition-colors ${running ? 'text-[#F59E0B] hover:bg-[#F59E0B]/10' : 'text-zinc-600 cursor-not-allowed'}`}>
            <Pause size={13} strokeWidth={1.75} />紧急暂停任务
          </button>
        </div>
      )}
    </div>
  )
}

// ── 顶栏容器（无边框悬浮透明渐隐层）────────────────────────────────────────
export function TopBar({ running, onToggleDemo, showTrace, showHandoff, onToggleTrace, onToggleHandoff, onOpenRightDrawer, onSetLeader }: {
  running: boolean
  onToggleDemo: () => void
  showTrace: boolean; showHandoff: boolean
  onToggleTrace: () => void; onToggleHandoff: () => void
  onOpenRightDrawer: ChatWorkspaceCallbacks['onOpenRightDrawer']
  onSetLeader: (botId: string) => void
}) {
  const [groupMode] = useState(true)
  return (
    // 悬浮渐隐层：absolute 覆盖在 MessageStream 顶部，pointer-events-none 整体穿透
    <div className="absolute top-0 inset-x-0 z-20 h-20 pt-4 px-5 bg-gradient-to-b from-[#0A0A0A] via-[#0A0A0A]/85 to-transparent pointer-events-none flex items-start justify-between">
      {/* 左侧 Trace 胶囊 */}
      <TraceMenu showTrace={showTrace} showHandoff={showHandoff} onToggleTrace={onToggleTrace} onToggleHandoff={onToggleHandoff} />

      {/* 中央 3D 灵动岛 */}
      <IslandPill
        running={running}
        onToggleDemo={onToggleDemo}
        onOpenBot={botId => onOpenRightDrawer('bot', botId)}
        onSetLeader={onSetLeader}
        groupMode={groupMode}
      />

      {/* 右侧抽屉按钮组 */}
      <div className="flex items-center gap-1 pointer-events-auto">
        <button type="button" title="打开/收起右侧工作区"
          onClick={() => onOpenRightDrawer('files')}
          className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#161616]/80 flex items-center justify-center transition-colors backdrop-blur-sm">
          <PanelRight size={16} strokeWidth={1.75} />
        </button>
        <button type="button" title="更多"
          onClick={() => console.log('[placeholder] 更多')}
          className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#161616]/80 flex items-center justify-center transition-colors backdrop-blur-sm">
          <MoreHorizontal size={16} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  )
}
