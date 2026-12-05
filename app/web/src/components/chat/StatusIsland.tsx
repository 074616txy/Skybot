import { useEffect, useRef, useState } from 'react'
import {
  Activity, History, ListFilter, PanelRight, MoreHorizontal,
  SlidersHorizontal, ChevronDown, Check, Pause, Users, Settings2,
} from 'lucide-react'
import { TEAM_BOTS, STATUS_COLOR, MOCK_TODOS, type TeamBot } from './chatData'

export interface ChatWorkspaceCallbacks {
  onOpenRightDrawer: (tab: 'bot' | 'files', botId?: string) => void
}

// ── 豆豆眼头像（与 SecondarySidebar 统一）───────────────────────────────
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
  if (status === 'running')
    return <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
  if (status === 'online')
    return <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] shrink-0" />
  return <span className="w-1.5 h-1.5 rounded-full bg-zinc-600 shrink-0" />
}

// ── 顶栏左侧：运行动态下拉 ────────────────────────────────────────────────
function ActivityMenu({ showTrace, showHandoff, onToggleTrace, onToggleHandoff }: {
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
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="true" aria-expanded={open}
        className="h-8 px-3 rounded-full bg-[#161616] border border-[#262626] text-xs text-zinc-300 flex items-center gap-1.5 hover:border-zinc-700 transition-colors shrink-0"
      >
        <ListFilter size={13} strokeWidth={1.75} />
        <Activity size={13} strokeWidth={1.75} />
        <span>运行动态</span>
        <ChevronDown size={12} strokeWidth={1.75} className={`text-zinc-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 top-10 w-56 bg-[#161616] border border-[#262626] rounded-xl p-2 shadow-2xl z-50 flex flex-col gap-0.5">
          <button
            type="button"
            onClick={onToggleTrace}
            className="flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] text-zinc-300 hover:bg-[#1f1f1f] transition-colors"
          >
            <span className="flex items-center gap-2"><Activity size={14} strokeWidth={1.75} className="text-zinc-500" />工具 Trace</span>
            <span className={`w-8 h-[18px] rounded-full flex items-center px-0.5 transition-colors ${showTrace ? 'bg-[#10B981]' : 'bg-zinc-700'}`}>
              <span className={`w-3.5 h-3.5 rounded-full bg-white transition-transform duration-200 ${showTrace ? 'translate-x-[14px]' : ''}`} />
            </span>
          </button>
          <button
            type="button"
            onClick={onToggleHandoff}
            className="flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] text-zinc-300 hover:bg-[#1f1f1f] transition-colors"
          >
            <span className="flex items-center gap-2"><Users size={14} strokeWidth={1.75} className="text-zinc-500" />交接动态</span>
            <span className={`w-8 h-[18px] rounded-full flex items-center px-0.5 transition-colors ${showHandoff ? 'bg-[#10B981]' : 'bg-zinc-700'}`}>
              <span className={`w-3.5 h-3.5 rounded-full bg-white transition-transform duration-200 ${showHandoff ? 'translate-x-[14px]' : ''}`} />
            </span>
          </button>
          <div className="border-t border-[#262626] my-1.5 mx-2" />
          <button
            type="button"
            onClick={() => { console.log('[placeholder] 查看运行历史'); setOpen(false) }}
            className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] text-zinc-300 hover:bg-[#1f1f1f] transition-colors"
          >
            <History size={14} strokeWidth={1.75} className="text-zinc-500" />
            查看运行历史
          </button>
        </div>
      )}
    </div>
  )
}

// ── 灵动战况岛 ──────────────────────────────────────────────────────────
function StatusIsland({ running, onToggleDemo, onOpenBot, onSetLeader }: {
  running: boolean
  onToggleDemo: () => void
  onOpenBot: (botId: string) => void
  onSetLeader: (botId: string) => void
}) {
  const [cardOpen, setCardOpen] = useState(false)
  const [ctxOpen, setCtxOpen] = useState(false)
  const [botMenuOpen, setBotMenuOpen] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const ctxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function close(e: MouseEvent) {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) setCardOpen(false)
      if (ctxRef.current && !ctxRef.current.contains(e.target as Node)) setCtxOpen(false)
    }
    if (cardOpen || ctxOpen) document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [cardOpen, ctxOpen])

  const working = TEAM_BOTS.find(b => b.status === 'running') ?? TEAM_BOTS[1]
  const leader = TEAM_BOTS.find(b => b.isLeader) ?? TEAM_BOTS[0]

  return (
    <div className="absolute left-1/2 -translate-x-1/2 top-1/2 -translate-y-1/2 z-20">
      <div ref={cardRef} className="relative">
        {/* 收起态胶囊 */}
        <button
          type="button"
          onClick={() => setCardOpen(o => !o)}
          onContextMenu={e => { e.preventDefault(); setCtxOpen(o => !o); setCardOpen(false) }}
          className={`h-[34px] rounded-full bg-[#161616] border border-[#262626] hover:border-zinc-700 flex items-center gap-2 cursor-pointer shadow-md transition-all duration-300 ${running ? 'px-3.5' : 'px-3.5'}`}
        >
          {running ? (
            <>
              <span
                onClick={e => { e.stopPropagation(); onOpenBot(working.id) }}
                className="flex items-center"
              ><DotAvatar color={working.color} size={20} /></span>
              <span className="text-[12px] text-zinc-200 whitespace-nowrap">橘栀 · 正在编辑 SecondarySidebar.tsx (2/3)</span>
              <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
            </>
          ) : (
            <>
              <span className="flex -space-x-1.5">
                {TEAM_BOTS.slice(0, 3).map(b => (
                  <span key={b.id} className="ring-2 ring-[#0A0A0A] rounded-full"
                    onClick={e => { e.stopPropagation(); onOpenBot(b.id) }}>
                    <DotAvatar color={b.color} size={18} />
                  </span>
                ))}
              </span>
              <span className="text-[12px] text-zinc-200 whitespace-nowrap">团队主群聊 · 就绪</span>
              <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] shrink-0" />
            </>
          )}
        </button>

        {/* 左键战况卡 */}
        {cardOpen && (
          <div className="absolute left-1/2 -translate-x-1/2 top-10 w-[360px] bg-[#161616] border border-[#262626] rounded-2xl p-3.5 shadow-2xl z-50 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-zinc-200">Skybot 工作站 · 侧边栏阶段</span>
              <button
                type="button"
                onClick={onToggleDemo}
                title="切换演示态"
                className="h-6 px-2 rounded-full bg-[#1f1f1f] border border-[#262626] text-[11px] text-zinc-400 hover:text-zinc-200 flex items-center gap-1 transition-colors"
              >
                {running ? '演示运行态' : '演示待命态'}
                <ChevronDown size={11} strokeWidth={1.75} />
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              {MOCK_TODOS.map((t, i) => {
                const color = t.state === 'done' ? '#10B981' : t.state === 'doing' ? '#F59E0B' : '#3F3F46'
                const bot = t.botName ? TEAM_BOTS.find(b => b.name === t.botName) : undefined
                return (
                  <div key={i} className="flex items-center gap-2 text-[12px]">
                    <span className="w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0"
                      style={{ borderColor: color }}>
                      {t.state === 'done' && <Check size={9} strokeWidth={3} style={{ color }} />}
                      {t.state === 'doing' && <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ backgroundColor: color }} />}
                    </span>
                    <span className={t.state === 'todo' ? 'text-zinc-500' : 'text-zinc-300'}>{t.label}</span>
                    {bot && (
                      <span className="flex items-center gap-1 ml-auto shrink-0" onClick={e => { e.stopPropagation(); onOpenBot(bot.id) }}>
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
                <div key={b.id} className="flex items-center gap-2 px-1 py-1 rounded-lg hover:bg-[#1f1f1f] transition-colors group">
                  <DotAvatar color={b.color} size={20} />
                  <span className="text-[12px] text-zinc-300">{b.name}</span>
                  {b.isLeader && <span className="text-[10px] px-1 rounded bg-[#F59E0B]/10 text-[#F59E0B]">Leader</span>}
                  <StatusDot status={b.status} />
                  <button
                    type="button"
                    onClick={() => { onOpenBot(b.id); setCardOpen(false) }}
                    className="ml-auto p-1 rounded text-zinc-600 opacity-0 group-hover:opacity-100 hover:text-zinc-200 hover:bg-[#222222] transition-all"
                    title="配置 Bot"
                  >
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
          <div ref={ctxRef} className="absolute left-1/2 -translate-x-1/2 top-10 w-48 bg-[#161616] border border-[#262626] rounded-xl p-1.5 shadow-2xl z-50 flex flex-col gap-0.5">
            <div className="relative">
              <button
                type="button"
                onClick={() => setBotMenuOpen(o => !o)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1f1f1f] transition-colors"
              >
                <span className="flex items-center gap-2"><Settings2 size={13} strokeWidth={1.75} className="text-zinc-500" />配置 Bot (Soul / Skills)</span>
                <ChevronDown size={11} strokeWidth={1.75} className="text-zinc-600" />
              </button>
              {botMenuOpen && (
                <div className="absolute left-2 top-0 translate-x-full ml-1 w-36 bg-[#161616] border border-[#262626] rounded-xl p-1.5 shadow-2xl flex flex-col gap-0.5 z-10">
                  {TEAM_BOTS.map(b => (
                    <button key={b.id} type="button"
                      onClick={() => { onOpenBot(b.id); setCtxOpen(false); setBotMenuOpen(false) }}
                      className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1f1f1f] transition-colors">
                      <DotAvatar color={b.color} size={16} />{b.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="relative group/leader">
              <button type="button"
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1f1f1f] transition-colors">
                <span className="flex items-center gap-2"><Users size={13} strokeWidth={1.75} className="text-zinc-500" />切换本群 Leader</span>
                <ChevronDown size={11} strokeWidth={1.75} className="text-zinc-600" />
              </button>
              <div className="hidden group-hover/leader:block absolute left-2 top-0 translate-x-full ml-1 w-36 bg-[#161616] border border-[#262626] rounded-xl p-1.5 shadow-2xl flex flex-col gap-0.5 z-10">
                {TEAM_BOTS.map(b => (
                  <button key={b.id} type="button"
                    onClick={() => { onSetLeader(b.id); setCtxOpen(false) }}
                    className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] transition-colors ${b.isLeader ? 'text-[#F59E0B]' : 'text-zinc-300 hover:bg-[#1f1f1f]'}`}>
                    <DotAvatar color={b.color} size={16} />{b.name}
                    {b.isLeader && <Check size={11} strokeWidth={2.5} className="ml-auto" />}
                  </button>
                ))}
              </div>
            </div>

            <button type="button"
              onClick={() => { console.log('[placeholder] 管理在场成员'); setCtxOpen(false) }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-[#1f1f1f] transition-colors">
              <Users size={13} strokeWidth={1.75} className="text-zinc-500" />管理在场成员
            </button>
            <div className="border-t border-[#262626] my-1 mx-1.5" />
            <button type="button" disabled={!running}
              onClick={() => { console.log('[placeholder] 紧急暂停任务'); setCtxOpen(false) }}
              className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] transition-colors ${running ? 'text-[#F59E0B] hover:bg-[#F59E0B]/10' : 'text-zinc-600 cursor-not-allowed'}`}>
              <Pause size={13} strokeWidth={1.75} />紧急暂停任务
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── 顶栏容器 ─────────────────────────────────────────────────────────────
export function TopBar({ running, onToggleDemo, showTrace, showHandoff, onToggleTrace, onToggleHandoff, onOpenRightDrawer, onSetLeader }: {
  running: boolean
  onToggleDemo: () => void
  showTrace: boolean; showHandoff: boolean
  onToggleTrace: () => void; onToggleHandoff: () => void
  onOpenRightDrawer: ChatWorkspaceCallbacks['onOpenRightDrawer']
  onSetLeader: (botId: string) => void
}) {
  return (
    <header className="h-12 px-4 border-b border-[#262626] bg-[#0A0A0A]/90 backdrop-blur flex items-center justify-between relative shrink-0 z-20">
      <ActivityMenu
        showTrace={showTrace} showHandoff={showHandoff}
        onToggleTrace={onToggleTrace} onToggleHandoff={onToggleHandoff}
      />
      <StatusIsland
        running={running}
        onToggleDemo={onToggleDemo}
        onOpenBot={botId => onOpenRightDrawer('bot', botId)}
        onSetLeader={onSetLeader}
      />
      <div className="flex items-center gap-1 shrink-0">
        <button type="button" title="打开/收起右侧工作区"
          onClick={() => onOpenRightDrawer('files')}
          className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#161616] flex items-center justify-center transition-colors">
          <PanelRight size={16} strokeWidth={1.75} />
        </button>
        <button type="button" title="更多"
          onClick={() => console.log('[placeholder] 更多')}
          className="w-8 h-8 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#161616] flex items-center justify-center transition-colors">
          <MoreHorizontal size={16} strokeWidth={1.75} />
        </button>
      </div>
    </header>
  )
}
