import { useEffect, useState, useRef } from 'react'
import {
  Home, Plug, FolderOpen, X,
  Settings, MoreHorizontal, ChevronDown, ChevronLeft,
  ChevronRight, Check, ShieldCheck, FileCode,
  RefreshCw, Moon, Clock, Trash2, Blocks,
  Folder, GitBranch, BookOpen, Terminal,
  Database, Globe, FileText, Plus, Zap, Filter,
  RotateCcw, Archive,
} from 'lucide-react'
import { BotAvatar } from './drawer/BotAvatar'
import { BotSettingsView, Toggle, type SettingsPage } from './drawer/BotSettingsView'
import type { DrawerBot, ConnectorItem } from './drawer/types'
import { useChatStreamStore, DEFAULT_BOT_ID } from '../stores/chatStreamStore'
import { useInboxStore } from '../stores/inboxStore'
import { useStore } from '../store'
import { fetchProjectFiles, readProjectFileApi, type ProjectFileNode } from '../api/skybotApi'
import {
  PERMISSION_ORDER,
  botDocCacheKey,
  serializeMemoryMarkdown,
  toDrawerBot,
  useBotStore,
} from '../stores/botStore'
import type { BotUpdatePayload } from '../types/api'

// ── Types ──────────────────────────────────────────────────────────────────

type DrawerTab = 'home' | 'connectors' | 'files'

// ── Mock data ──────────────────────────────────────────────────────────────

const PRESET_PALETTE = ['#F5E6C8','#FDBA74','#93C5FD','#FDA4AF','#C4B5FD','#34D399','#22D3EE','#F472B6']

const FALLBACK_DRAWER_BOT: DrawerBot = {
  id: DEFAULT_BOT_ID,
  name: DEFAULT_BOT_ID,
  role: '个人助手',
  themeColor: '#10B981',
  isLeader: false,
  status: 'online',
  provider: 'any',
  model: '',
  effort: 'Med',
  scope: '全部可写',
  deliveries: 0,
  enabled: true,
  permissionLevel: 1,
  tagline: '通用测试助手，可自由编辑人设与记忆。',
  tags: ['全部厂商', '个人助手'],
  summary: `目录：data/bots/${DEFAULT_BOT_ID}`,
  connectors: [],
  soulContent: '',
  memories: [],
}

const PRESET_CONNECTORS = [
  { id:'fs',    name:'本地文件系统', icon: <Folder    size={16} strokeWidth={1.75}/> },
  { id:'gh',    name:'GitHub',       icon: <GitBranch size={16} strokeWidth={1.75}/> },
  { id:'term',  name:'终端 Shell',   icon: <Terminal  size={16} strokeWidth={1.75}/> },
  { id:'db',    name:'数据库',       icon: <Database  size={16} strokeWidth={1.75}/> },
  { id:'ob',    name:'Obsidian 知识库', icon: <BookOpen size={16} strokeWidth={1.75}/> },
  { id:'web',   name:'Web 检索',     icon: <Globe    size={16} strokeWidth={1.75}/> },
  { id:'notion',name:'Notion',       icon: <FileText size={16} strokeWidth={1.75}/> },
  { id:'ctx7',  name:'Context7',     icon: <Zap      size={16} strokeWidth={1.75}/> },
]

const BOT_ARCHIVE_MOCK = [
  { path:'memory/', isDir:true, expanded:true, children:[{ path:'2026-12-05.md' }] },
  { path:'SOUL.md' }, { path:'MEMORY.md' }, { path:'AGENTS.md' },
  { path:'bot.json' }, { path:'avatar.png' },
]

// ── 主页视图 ──────────────────────────────────────────────────────────────

function SingleBotHeader({ bot, onOpenSettings }: { bot: DrawerBot; onOpenSettings: () => void }) {
  return (
    <div className="flex items-center gap-2.5">
      <BotAvatar bot={bot} size={36} />
      <div className="flex-1 min-w-0">
        <div className="text-[13px] text-zinc-100 font-semibold">{bot.name}</div>
        <div className="text-[11px] text-zinc-500 truncate mt-0.5">{bot.summary}</div>
      </div>
      <button type="button" title="设置" onClick={onOpenSettings}
        className="w-6 h-6 flex items-center justify-center rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.05] transition-colors duration-150 focus:outline-none focus-visible:outline-none">
        <Settings size={15} strokeWidth={1.75} />
      </button>
      <button type="button" title="更多"
        className="w-6 h-6 flex items-center justify-center rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.05] transition-colors duration-150 focus:outline-none focus-visible:outline-none">
        <MoreHorizontal size={15} strokeWidth={1.75} />
      </button>
    </div>
  )
}

function GroupHeader({ bots, onJumpToBotChat }: {
  bots: DrawerBot[]; onJumpToBotChat: (id: string) => void
}) {
  const [popoverOpen, setPopoverOpen] = useState(false)
  const shown = bots.slice(0, 3)
  const extra = bots.length - shown.length
  const anyRunning = bots.some(b => b.status === 'running')

  return (
    <div className="relative">
      <div className="flex items-center gap-2.5">
        <button type="button" onClick={() => setPopoverOpen(o => !o)}
          className="flex items-center -space-x-2 focus:outline-none focus-visible:outline-none">
          {shown.map(b => (
            <span key={b.id} className="rounded-full ring-2 ring-[#0F0F0F]">
              <BotAvatar bot={b} size={26} showStatus={false} />
            </span>
          ))}
          {extra > 0 && (
            <span className="w-6.5 h-6.5 rounded-full bg-[#262626] ring-2 ring-[#0F0F0F] text-[9px] text-zinc-400 flex items-center justify-center flex-shrink-0" style={{ width: 26, height: 26 }}>
              +{extra}
            </span>
          )}
        </button>
        <button type="button" onClick={() => setPopoverOpen(o => !o)}
          className="flex-1 min-w-0 text-left focus:outline-none focus-visible:outline-none">
          <div className="text-[13px] text-zinc-100 font-semibold">Skybot 团队</div>
          <div className="text-[11px] text-zinc-500 flex items-center gap-1 mt-0.5">
            <span className={`w-1.5 h-1.5 rounded-full ${anyRunning ? 'bg-[#F59E0B]' : 'bg-[#10B981]'}`} />
            {anyRunning ? '运行中' : '空闲'}
          </div>
        </button>
        <button type="button" title="筛选"
          className="w-6 h-6 flex items-center justify-center rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.05] transition-colors duration-150 focus:outline-none focus-visible:outline-none">
          <Filter size={15} strokeWidth={1.75} />
        </button>
        <button type="button" title="更多"
          className="w-6 h-6 flex items-center justify-center rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.05] transition-colors duration-150 focus:outline-none focus-visible:outline-none">
          <MoreHorizontal size={15} strokeWidth={1.75} />
        </button>
      </div>

      {popoverOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setPopoverOpen(false)} />
          <div className="absolute top-full left-0 mt-1.5 w-full bg-[#111113] border border-[#262626] rounded-xl shadow-2xl z-50 overflow-hidden">
            <div className="text-[11px] text-zinc-500 px-3 pt-2.5 pb-1.5">成员 {bots.length}</div>
            {bots.map(b => (
              <button key={b.id} type="button"
                onClick={() => { onJumpToBotChat(b.id); setPopoverOpen(false) }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-white/[0.04] active:bg-white/[0.07] transition-colors duration-150">
                <BotAvatar bot={b} size={28} />
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] text-zinc-100">{b.name}</div>
                  <div className="text-[11px] text-zinc-600 truncate">{b.summary}</div>
                </div>
                {b.isLeader && <Check size={13} strokeWidth={2} className="text-[#F59E0B] flex-shrink-0" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function HomeView({
  bot, bots, chatMode, onSwitchBot, onJumpToBotChat, onOpenSettings,
}: {
  bot: DrawerBot; bots: DrawerBot[]; chatMode: 'single' | 'group'
  onSwitchBot: (id: string) => void
  onJumpToBotChat: (id: string) => void
  onOpenSettings: () => void
}) {
  const modelLabel = useChatStreamStore(s => s.models.find(model => model.id === bot.model)?.label ?? 'Auto')
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const inboxItems = useInboxStore(s => s.items)
  const updateStatus = useInboxStore(s => s.updateStatus)
  const unarchiveItem = useInboxStore(s => s.unarchiveItem)
  const openInboxItem = useStore(s => s.openInboxItem)
  const setActiveView = useStore(s => s.setActiveView)

  const [closedExpanded, setClosedExpanded] = useState(false)

  const scopedItems = chatMode === 'single'
    ? inboxItems.filter(it => !it.bot_id || it.bot_id === bot.id)
    : inboxItems

  const activeItems = [...scopedItems]
    .filter(it => it.status === 'needs_you' || it.status === 'in_progress' || it.status === 'unread')
    .sort((a, b) => {
      const rank = (s: string) => (s === 'needs_you' ? 0 : s === 'in_progress' ? 1 : 2)
      const diff = rank(a.status) - rank(b.status)
      if (diff !== 0) return diff
      return (b.updated_at || '').localeCompare(a.updated_at || '')
    })

  const closedItems = scopedItems.filter(it => it.status === 'done' || it.status === 'archived')

  function openItemTarget(it: typeof inboxItems[number]) {
    if (it.session_id) {
      openSingleChat(it.bot_id ?? bot.id, it.session_id, it.project_id ?? null)
      setActiveView('chat')
      return
    }
    openInboxItem(it.id)
  }

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-3 [&::-webkit-scrollbar]:hidden">
      {chatMode === 'single'
        ? <SingleBotHeader bot={bot} onOpenSettings={onOpenSettings} />
        : <GroupHeader bots={bots} onJumpToBotChat={onJumpToBotChat} />}

      {/* 个性名片（单聊态）/ 群聊事项（群聊态） */}
      {chatMode === 'single' ? (
        <>
          <div className="relative rounded-xl bg-[#161616] border border-[#262626] overflow-hidden p-3.5">
            <div className="absolute inset-x-0 top-0 h-16 pointer-events-none opacity-[0.14]"
              style={{ background: `radial-gradient(ellipse 70% 100% at 50% 0%, ${bot.themeColor}, transparent 70%)` }} />
            <div className="relative">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-zinc-400">{bot.role}</span>
                  {bot.isLeader && (
                    <ShieldCheck size={13} strokeWidth={1.75} className="text-[#F59E0B]" />
                  )}
                </div>
                <span className="text-[11px] font-mono text-zinc-500">{bot.deliveries} deliveries</span>
              </div>
              <p className="mt-2 text-[12px] text-zinc-200 leading-relaxed">{bot.tagline}</p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {bot.tags.map(t => (
                  <span key={t} className="text-[11px] px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.06] text-zinc-400">{t}</span>
                ))}
              </div>
              <div className="border-t border-[#262626] pt-2.5 mt-3 flex items-center justify-between text-[11px] font-mono text-zinc-400">
                <button type="button" onClick={onOpenSettings}
                  className="hover:text-zinc-200 transition-colors duration-150 focus:outline-none focus-visible:outline-none">{modelLabel} · {bot.effort}</button>
                <span className="flex items-center gap-1">
                  <ShieldCheck size={12} strokeWidth={1.75} />
                  {bot.scope}
                </span>
              </div>
            </div>
          </div>

          {/* 助手事项（等你回答永远置顶，支持进入事项与归档/撤销） */}
          <div data-drawer-assistant-tasks="true">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] text-zinc-500">助手事项</span>
              <span className="text-[11px] text-zinc-600">{activeItems.length}</span>
            </div>
            {activeItems.length === 0 ? (
              <div className="text-[11.5px] text-zinc-600 px-2 py-1.5">暂无进行中事项</div>
            ) : (
              <div className="flex flex-col gap-1">
                {activeItems.map(it => (
                  <div
                    key={it.id}
                    className="group flex items-start gap-2 px-2 py-1.5 rounded-lg hover:bg-white/[0.03] transition-colors duration-150"
                  >
                    {it.status === 'needs_you' ? (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] mt-1.5 flex-shrink-0 animate-pulse" />
                    ) : it.status === 'in_progress' ? (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#A855F7] mt-1.5 flex-shrink-0 animate-pulse" />
                    ) : it.failed ? (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#EF4444] mt-1.5 flex-shrink-0" />
                    ) : (
                      <Check size={13} strokeWidth={2} className="text-[#10B981] mt-0.5 flex-shrink-0" />
                    )}
                    <button
                      type="button"
                      onClick={() => openItemTarget(it)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="text-[12px] text-zinc-200 truncate">{it.title}</div>
                      <div className="text-[10.5px] text-zinc-500 flex items-center gap-1.5 mt-0.5">
                        <span className={it.status === 'needs_you' ? 'text-[#F59E0B]' : undefined}>
                          {it.status === 'needs_you'
                            ? '等你回答'
                            : it.status === 'in_progress'
                              ? (it.task_phase_label || '正在做什么')
                              : it.failed
                                ? '没做完'
                                : '已完成'}
                        </span>
                        {it.dispatched_by_bot_name && <span>← {it.dispatched_by_bot_name}</span>}
                      </div>
                    </button>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                      <button
                        type="button"
                        onClick={() => openInboxItem(it.id)}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-[#161616] border border-[#262626] text-zinc-400 hover:text-zinc-100 cursor-pointer"
                      >
                        详情
                      </button>
                      <button
                        type="button"
                        title="归档"
                        onClick={() => { void updateStatus(it.id, 'archived') }}
                        className="p-0.5 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                      >
                        <Archive size={11} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {closedItems.length > 0 && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => setClosedExpanded(e => !e)}
                  className="flex items-center gap-1 text-[11px] text-zinc-600 hover:text-zinc-400 transition-colors cursor-pointer"
                >
                  <ChevronDown
                    size={11}
                    strokeWidth={1.75}
                    className={`transition-transform duration-200 ${closedExpanded ? '' : '-rotate-90'}`}
                  />
                  <span>已结束 / 已归档 {closedItems.length}</span>
                </button>
                {closedExpanded && (
                  <div className="mt-1 flex flex-col gap-1">
                    {closedItems.slice(0, 8).map(it => (
                      <div key={it.id} className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg hover:bg-white/[0.03]">
                        <button
                          type="button"
                          onClick={() => openItemTarget(it)}
                          className="text-[11.5px] text-zinc-500 hover:text-zinc-300 truncate flex-1 text-left cursor-pointer"
                        >
                          {it.title}
                        </button>
                        {it.status === 'archived' && (
                          <button
                            type="button"
                            onClick={() => { void unarchiveItem(it.id) }}
                            className="inline-flex items-center gap-0.5 text-[10.5px] text-[#10B981] hover:text-[#34D399] shrink-0 cursor-pointer"
                          >
                            <RotateCcw size={10} />
                            <span>撤销</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <AutomationGroup />
        </>
      ) : (
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] text-zinc-500">群聊事项</span>
            <span className="text-[11px] text-zinc-600">{activeItems.length}</span>
          </div>
          {activeItems.length === 0 ? (
            <div className="text-[12px] text-zinc-600 py-1">暂无进行中事项</div>
          ) : (
            <div className="flex flex-col gap-1">
              {activeItems.map(it => (
                <button
                  key={it.id}
                  type="button"
                  onClick={() => openItemTarget(it)}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white/[0.03] transition-colors text-left cursor-pointer"
                >
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${it.status === 'needs_you' ? 'bg-[#F59E0B]' : 'bg-[#10B981]'}`} />
                  <span className="text-[12px] text-zinc-300 truncate flex-1">{it.title}</span>
                  <span className="text-[10.5px] text-zinc-500 shrink-0">
                    {it.status === 'needs_you' ? '等你回答' : '进行中'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function AutomationGroup() {
  const [expanded, setExpanded] = useState(true)
  return (
    <div>
      <button type="button" onClick={() => setExpanded(e => !e)}
        className="flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-400 transition-colors duration-150 focus:outline-none focus-visible:outline-none">
        <ChevronDown size={11} strokeWidth={1.75}
          className={`transition-transform duration-200 ${expanded ? '' : '-rotate-90'}`} />
        自动化
      </button>
      {expanded && (
        <div className="mt-1.5 flex flex-col gap-0.5">
          <div className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-white/[0.03] transition-colors duration-150">
            <Moon size={13} strokeWidth={1.75} className="text-zinc-500" />
            <span className="text-[12px] text-zinc-300 flex-1">记忆整理</span>
            <span className="text-[11px] text-zinc-500">每晚自动</span>
          </div>
          <div className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-white/[0.03] transition-colors duration-150">
            <Clock size={13} strokeWidth={1.75} className="text-zinc-500" />
            <span className="text-[12px] text-zinc-300 flex-1">定时任务</span>
            <span className="text-[11px] text-zinc-600">未开启</span>
          </div>
        </div>
      )}
    </div>
  )
}

// ── 连接器视图 ────────────────────────────────────────────────────────────

function ConnectorsView({ bot, onUpdateBot, onOpenModal }: {
  bot: DrawerBot
  onUpdateBot: (id: string, patch: Partial<DrawerBot>) => void
  onOpenModal: () => void
}) {
  const connectors = bot.connectors
  const count = connectors.length

  function toggleConnector(cid: string) {
    onUpdateBot(bot.id, {
      connectors: connectors.map(c => c.id === cid ? { ...c, connected: !c.connected } : c),
    })
  }

  if (count === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-4 px-4 py-12 text-center">
        <div className="flex items-center gap-4 text-zinc-700">
          <Folder    size={22} strokeWidth={1.75} />
          <GitBranch size={22} strokeWidth={1.75} />
          <BookOpen  size={22} strokeWidth={1.75} />
          <Terminal  size={22} strokeWidth={1.75} />
        </div>
        <div className="text-[12px] text-zinc-500 leading-relaxed max-w-[220px]">
          为 {bot.name} 挂载本地工具与外部 MCP 服务
        </div>
        <button type="button" onClick={onOpenModal}
          className="text-[12px] px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-zinc-950 font-medium transition-colors duration-150 focus:outline-none focus-visible:outline-none">
          + 添加连接器
        </button>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-zinc-200 font-medium">已挂载连接器 ({count})</span>
        <button type="button" onClick={onOpenModal}
          className="flex items-center gap-1 text-[12px] px-2 py-1 rounded-md border border-[#262626] text-zinc-300 hover:border-[#10B981]/50 hover:text-[#10B981] transition-colors duration-150 focus:outline-none focus-visible:outline-none">
          <Plus size={12} strokeWidth={1.75} /> 添加
        </button>
      </div>
      <div className="flex flex-col gap-1.5">
        {connectors.map(c => (
          <div key={c.id} className="flex items-center gap-2.5 bg-[#161616] border border-[#262626] rounded-xl px-3 py-2.5">
            <span className="text-zinc-400">{PRESET_CONNECTORS.find(p => p.id === c.id)?.icon ?? <Blocks size={16} strokeWidth={1.75} />}</span>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[13px] text-zinc-100 truncate">{c.name}</span>
                <span className="text-[10px] px-1 py-px rounded border border-[#262626] text-zinc-500">{c.protocol}</span>
              </div>
            </div>
            <span className={`flex items-center gap-1 text-[11px] ${c.connected ? 'text-[#10B981]' : 'text-zinc-600'}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${c.connected ? 'bg-[#10B981]' : 'bg-zinc-600'}`} />
              {c.connected ? '已连接' : '未连接'}
            </span>
            <Toggle on={c.connected} onChange={() => toggleConnector(c.id)} />
          </div>
        ))}
      </div>
      <div className="text-[11px] text-zinc-500 pt-1">连接器由后端 MCP 托管，可按 Bot 单独授权开关</div>
    </div>
  )
}

// ── 添加连接器弹窗 ─────────────────────────────────────────────────────────

function AddConnectorModal({ bot, onAdd, onClose }: {
  bot: DrawerBot
  onAdd: (item: ConnectorItem) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'dev' | 'knowledge' | 'custom'>('all')
  const [customOpen, setCustomOpen] = useState(false)
  const [added, setAdded] = useState<string[]>([])
  const [customName, setCustomName] = useState('')
  const [customUrl, setCustomUrl] = useState('')

  const filters = [
    { id:'all', label:'全部' }, { id:'dev', label:'代码与开发' },
    { id:'knowledge', label:'知识与文档' }, { id:'custom', label:'自定义 MCP' },
  ] as const

  const byFilter: Record<string, string[]> = {
    all: ['fs','gh','term','db','ob','web','notion','ctx7'],
    dev: ['fs','gh','term','db','ctx7'],
    knowledge: ['ob','web','notion'],
    custom: [],
  }

  function handleAdd(p: typeof PRESET_CONNECTORS[0]) {
    if (added.includes(p.id)) return
    setAdded(a => [...a, p.id])
    onAdd({ id: p.id, name: p.name, protocol: 'MCP', connected: true })
  }

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/50" />
      <div className="relative w-full max-w-[340px] bg-[#111113] border border-[#262626] rounded-2xl shadow-2xl flex flex-col max-h-[80%]"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#262626]">
          <span className="text-[13px] text-zinc-100 font-medium">向 {bot.name} 添加连接器</span>
          <button type="button" onClick={onClose}
            className="text-zinc-500 hover:text-zinc-200 transition-colors duration-150 focus:outline-none focus-visible:outline-none">
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>
        <div className="flex items-center gap-2 px-3.5 py-2.5">
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索连接器..."
            className="flex-1 min-w-0 text-[12px] px-2.5 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/50 transition-colors duration-150" />
          <button type="button" onClick={() => setCustomOpen(o => !o)}
            className="text-[11px] px-2 py-1.5 rounded-lg border border-[#262626] text-zinc-400 hover:border-[#10B981]/50 hover:text-[#10B981] transition-colors duration-150 whitespace-nowrap focus:outline-none focus-visible:outline-none">+ 自定义 MCP</button>
        </div>
        {customOpen && (
          <div className="mx-3.5 mb-2.5 p-2.5 rounded-lg border border-[#262626] bg-[#161616] flex flex-col gap-1.5">
            <input value={customName} onChange={e => setCustomName(e.target.value)} placeholder="名称"
              className="text-[12px] px-2 py-1 rounded-md bg-[#0A0A0A] border border-[#262626] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/50" />
            <input value={customUrl} onChange={e => setCustomUrl(e.target.value)} placeholder="SSE URL 或 stdio 命令"
              className="text-[12px] px-2 py-1 rounded-md bg-[#0A0A0A] border border-[#262626] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/50 font-mono" />
          </div>
        )}
        <div className="flex items-center gap-1.5 px-3.5 pb-2.5 flex-wrap">
          {filters.map(f => (
            <button key={f.id} type="button" onClick={() => setFilter(f.id)}
              className={`text-[11px] px-2 py-1 rounded-full border transition-colors duration-150 focus:outline-none focus-visible:outline-none ${filter === f.id ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]' : 'border-[#262626] text-zinc-500 hover:text-zinc-300'}`}>
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-3.5 pb-3 grid grid-cols-2 gap-1.5 [&::-webkit-scrollbar]:hidden">
          {PRESET_CONNECTORS
            .filter(p => byFilter[filter]?.includes(p.id))
            .filter(p => !query || p.name.includes(query))
            .map(p => (
              <div key={p.id} className="flex flex-col gap-1.5 p-2.5 rounded-lg border border-[#262626] bg-[#161616] hover:border-[#3a3a3a] transition-colors duration-150">
                <div className="flex items-center gap-2 text-zinc-300">
                  {p.icon}
                  <span className="text-[12px] text-zinc-200 truncate">{p.name}</span>
                </div>
                <button type="button" onClick={() => handleAdd(p)} disabled={added.includes(p.id)}
                  className={`text-[11px] py-1 rounded-md border transition-colors duration-150 focus:outline-none focus-visible:outline-none ${added.includes(p.id) ? 'border-[#10B981]/30 text-[#10B981] cursor-default' : 'border-[#262626] text-zinc-300 hover:border-[#10B981]/50 hover:text-[#10B981]'}`}>
                  {added.includes(p.id) ? '已添加' : '添加'}
                </button>
              </div>
            ))}
          {filter === 'custom' && (
            <div className="col-span-2 text-center text-[12px] text-zinc-600 py-6">
              {customName ? `${customName} 将出现在自定义列表` : '填写上方表单创建自定义 MCP'}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ── 文件视图 ───────────────────────────────────────────────────────────────

type TreeNode = {
  name?: string
  path: string
  isDir?: boolean
  expanded?: boolean
  children?: TreeNode[]
  badge?: { label: string; color: string }
}

function toTreeNodes(list: ProjectFileNode[], depth = 0): TreeNode[] {
  return list.map(n => ({
    name: n.name,
    path: n.path,
    isDir: n.is_dir,
    expanded: depth === 0,
    children: n.children ? toTreeNodes(n.children, depth + 1) : undefined,
  }))
}

function filterTreeNodes(nodes: TreeNode[], query: string): TreeNode[] {
  const q = query.trim().toLowerCase()
  if (!q) return nodes
  const result: TreeNode[] = []
  for (const node of nodes) {
    const label = (node.name ?? node.path).toLowerCase()
    const filteredChildren = node.children ? filterTreeNodes(node.children, q) : []
    if (label.includes(q) || node.path.toLowerCase().includes(q) || filteredChildren.length > 0) {
      result.push({
        ...node,
        expanded: filteredChildren.length > 0 ? true : node.expanded,
        children: node.children ? filteredChildren : undefined,
      })
    }
  }
  return result
}

function FileTree({ nodes, depth = 0, highlighted, onHighlight }: {
  nodes: TreeNode[]; depth?: number; highlighted: string; onHighlight: (p: string) => void
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(nodes.map(n => [n.path, n.expanded ?? false]))
  )
  return (
    <div>
      {nodes.map(node => {
        const displayName = node.name ?? node.path
        const isOpen = expanded[node.path] ?? node.expanded ?? false
        return (
          <div key={node.path}>
            <div
              className={`flex items-center gap-1.5 py-1 px-1.5 rounded-md group cursor-pointer hover:bg-white/[0.03] transition-colors duration-150 ${highlighted === node.path ? 'bg-white/[0.05]' : ''}`}
              style={{ paddingLeft: depth * 12 + 6 }}
              title={node.path}
              onClick={() => {
                if (node.isDir) setExpanded(e => ({ ...e, [node.path]: !isOpen }))
                else onHighlight(node.path)
              }}
            >
              {node.isDir
                ? <ChevronRight size={11} strokeWidth={1.75} className={`text-zinc-600 flex-shrink-0 transition-transform duration-150 ${isOpen ? 'rotate-90' : ''}`} />
                : <span className="w-3 flex-shrink-0" />}
              {node.isDir
                ? <Folder size={12} strokeWidth={1.75} className="flex-shrink-0 text-[#10B981]/70" />
                : <FileText size={12} strokeWidth={1.75} className="flex-shrink-0 text-zinc-500" />}
              <span className={`text-[12px] flex-1 min-w-0 truncate ${highlighted === node.path ? 'text-zinc-100' : 'text-zinc-300'}`}>{displayName}</span>
              {node.badge && <span className="text-[10px] font-mono flex-shrink-0" style={{ color: node.badge.color }}>{node.badge.label}</span>}
            </div>
            {node.isDir && node.children && isOpen && (
              <FileTree nodes={node.children} depth={depth + 1} highlighted={highlighted} onHighlight={onHighlight} />
            )}
          </div>
        )
      })}
    </div>
  )
}

function FilesView() {
  const [subTab, setSubTab] = useState<'project' | 'archive'>('project')
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState('')
  const [manualProjectId, setManualProjectId] = useState<string>('')
  const [treeNodes, setTreeNodes] = useState<TreeNode[]>([])
  const [workspacePath, setWorkspacePath] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ path: string; content: string } | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)

  const projects = useChatStreamStore(s => s.projects)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const activeGroupId = useChatStreamStore(s => s.activeGroupId)
  const groups = useChatStreamStore(s => s.groups)

  // 自动优先锁定当前聊天所在项目，其次第一个绑定了本地目录的项目
  const groupProjectId = chatMode === 'group'
    ? groups.find(g => g.id === activeGroupId)?.project_id ?? null
    : null
  const firstBoundProject = projects.find(p => !!p.workspace_path)?.id ?? projects[0]?.id ?? ''
  const resolvedProjectId =
    (manualProjectId && projects.some(p => p.id === manualProjectId) ? manualProjectId : '')
    || activeProjectId
    || groupProjectId
    || firstBoundProject

  async function refreshTree(projectId: string) {
    if (!projectId) return
    setLoading(true)
    setLoadErr(null)
    try {
      const data = await fetchProjectFiles(projectId, 4)
      setWorkspacePath(data.workspace_path)
      setTreeNodes(toTreeNodes(data.nodes))
    } catch (err) {
      setLoadErr((err as Error).message)
      setTreeNodes([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (subTab === 'project' && resolvedProjectId) {
      setPreview(null)
      setHighlighted('')
      void refreshTree(resolvedProjectId)
    }
  }, [subTab, resolvedProjectId])

  async function handleSelectFile(relPath: string) {
    setHighlighted(relPath)
    if (!resolvedProjectId || subTab !== 'project') return
    setPreviewLoading(true)
    try {
      const data = await readProjectFileApi(resolvedProjectId, relPath)
      setPreview({ path: data.path, content: data.content })
    } catch (err) {
      setPreview({ path: relPath, content: `无法预览：${(err as Error).message}` })
    } finally {
      setPreviewLoading(false)
    }
  }

  const visibleNodes = filterTreeNodes(treeNodes, query)

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      <div className="flex gap-1.5 p-0.5 rounded-lg bg-[#161616] border border-[#262626]">
        {(['project','archive'] as const).map(t => (
          <button key={t} type="button" onClick={() => setSubTab(t)}
            className={`flex-1 text-[12px] py-1 rounded-md transition-colors duration-150 focus:outline-none focus-visible:outline-none ${subTab === t ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>
            {t === 'project' ? '项目文件' : 'Bot 档案'}
          </button>
        ))}
      </div>

      {subTab === 'project' && projects.length > 0 && (
        <div className="flex flex-col gap-1">
          <select
            value={resolvedProjectId}
            onChange={e => setManualProjectId(e.target.value)}
            aria-label="选择要查看的项目"
            className="w-full text-[12px] px-2.5 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-zinc-200 outline-none focus:border-[#10B981]/50"
          >
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}{p.workspace_path ? '' : '（未绑定目录）'}
              </option>
            ))}
          </select>
          {workspacePath && (
            <div className="text-[10.5px] font-mono text-zinc-500 truncate px-1" title={workspacePath}>
              {workspacePath}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-2">
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="查找文件..."
          className="flex-1 min-w-0 text-[12px] px-2.5 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/50 transition-colors duration-150" />
        <button
          type="button"
          title="刷新目录"
          onClick={() => { if (resolvedProjectId) void refreshTree(resolvedProjectId) }}
          className="text-zinc-500 hover:text-zinc-300 transition-colors duration-150 focus:outline-none focus-visible:outline-none"
        >
          <RefreshCw size={14} strokeWidth={1.75} className={loading ? 'animate-spin text-[#10B981]' : ''} />
        </button>
      </div>

      {subTab === 'project' ? (
        <>
          {loadErr && <div className="text-[11.5px] text-[#EF4444] px-1">{loadErr}</div>}
          {!loading && !workspacePath ? (
            <div className="px-2 py-6 text-center text-[12px] text-zinc-500 leading-relaxed">
              当前项目尚未绑定本地文件夹。<br />
              请在左侧「项目空间」点 + 选择「浏览文件夹...」或切换已绑定的项目。
            </div>
          ) : visibleNodes.length === 0 && !loading ? (
            <div className="px-2 py-4 text-center text-[12px] text-zinc-500">
              {query ? '没有匹配的文件' : '目录为空'}
            </div>
          ) : (
            <FileTree
              key={`${resolvedProjectId}-${query ? 'q' : 'all'}-${treeNodes.length}`}
              nodes={visibleNodes}
              highlighted={highlighted}
              onHighlight={p => { void handleSelectFile(p) }}
            />
          )}

          {(preview || previewLoading) && (
            <div className="mt-1 rounded-xl bg-[#111316] border border-[#262626] overflow-hidden flex flex-col">
              <div className="px-3 py-1.5 border-b border-[#262626] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <FileCode size={13} className="text-[#10B981] shrink-0" />
                  <span className="text-[11.5px] font-mono text-zinc-200 truncate">{preview?.path || highlighted}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="text-zinc-500 hover:text-zinc-200 text-[11px] cursor-pointer"
                >
                  关闭
                </button>
              </div>
              <pre className="p-2.5 text-[11px] font-mono text-zinc-300 max-h-[240px] overflow-auto whitespace-pre-wrap break-all">
                {previewLoading ? '读取中…' : preview?.content}
              </pre>
            </div>
          )}
        </>
      ) : (
        <FileTree nodes={BOT_ARCHIVE_MOCK} highlighted={highlighted} onHighlight={setHighlighted} />
      )}
    </div>
  )
}

// ── 主导出 ─────────────────────────────────────────────────────────────────

export interface RightDrawerProps {
  open: boolean
  initialTab?: DrawerTab
  initialBotId?: string
  chatMode?: 'single' | 'group'
  width: number
  onClose: () => void
  onResizeStart: (e: React.MouseEvent) => void
  resizing: boolean
  onJumpToBotChat?: (botId: string) => void
}

export function RightDrawer({
  open, initialTab = 'home', initialBotId = DEFAULT_BOT_ID,
  chatMode = 'single', width, onClose, onResizeStart, resizing,
  onJumpToBotChat,
}: RightDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>(initialTab)
  const [activeBotId, setActiveBotId] = useState(initialBotId)
  const [localExtras, setLocalExtras] = useState<Record<string, { connectors?: ConnectorItem[]; avatarUrl?: string }>>({})
  const [inSettings, setInSettings] = useState(false)
  const [settingsSubpage, setSettingsSubpage] = useState<SettingsPage>('main')
  const [modalOpen, setModalOpen] = useState(false)
  const [resizeHover, setResizeHover] = useState(false)

  const personalBotRecords = useBotStore(s => s.bots)
  const projectBotsByProject = useBotStore(s => s.projectBotsByProject)
  const soulByBot = useBotStore(s => s.soulByBot)
  const memoryByBot = useBotStore(s => s.memoryByBot)
  const loadBotDocs = useBotStore(s => s.loadBotDocs)
  const updateBotRecord = useBotStore(s => s.updateBot)
  const updateProjectBotRecord = useBotStore(s => s.updateProjectBot)
  const saveSoul = useBotStore(s => s.saveSoul)
  const saveMemory = useBotStore(s => s.saveMemory)
  const deleteBotRecord = useBotStore(s => s.deleteBot)
  const deleteProjectBotRecord = useBotStore(s => s.deleteProjectBot)
  const controllers = useChatStreamStore(s => s.controllers)
  const loadModels = useChatStreamStore(s => s.loadModels)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const workspaceMode = useStore(s => s.workspaceMode)
  const studioProjectId = useStore(s => s.studioProjectId)

  const scopedProjectId = workspaceMode === 'studio' ? (studioProjectId ?? activeProjectId ?? null) : null
  const scopedProjectBots = scopedProjectId ? (projectBotsByProject[scopedProjectId] ?? []) : []
  const botRecords = scopedProjectId
    ? [...scopedProjectBots, ...personalBotRecords.filter(b => !scopedProjectBots.some(pb => pb.id === b.id))]
    : personalBotRecords

  // sync props
  const prevTab = useRef(initialTab); const prevBotId = useRef(initialBotId)
  if (initialTab !== prevTab.current) { prevTab.current = initialTab; setTab(initialTab); setInSettings(false) }
  if (initialBotId !== prevBotId.current) { prevBotId.current = initialBotId; setActiveBotId(initialBotId) }

  const bots: DrawerBot[] = botRecords.length > 0
    ? botRecords.map(rec => {
        const recProjId = rec.scope === 'project' ? (rec.project_id ?? scopedProjectId ?? null) : null
        const docKey = botDocCacheKey(rec.id, recProjId)
        const base = toDrawerBot(
          rec,
          soulByBot[docKey]?.content ?? '',
          memoryByBot[docKey]?.content ?? '',
          !!controllers[rec.id],
        )
        const extra = localExtras[rec.id]
        return extra ? { ...base, ...extra } : base
      })
    : [FALLBACK_DRAWER_BOT]

  const bot = bots.find(b => b.id === activeBotId) ?? bots[0]
  const activeBotRec = botRecords.find(r => r.id === bot.id)
  const activeBotProjId = activeBotRec?.scope === 'project' ? (activeBotRec.project_id ?? scopedProjectId ?? null) : null

  useEffect(() => {
    if (!open || !bot.id || botRecords.length === 0) return
    void loadBotDocs(bot.id, false, activeBotProjId)
    void loadModels(bot.id)
  }, [activeBotProjId, open, bot.id, botRecords.length, loadBotDocs, loadModels])

  function switchBot(id: string) { setActiveBotId(id); setInSettings(false) }

  function updateBot(id: string, patch: Partial<DrawerBot>) {
    const targetRec = botRecords.find(r => r.id === id)
    const targetProjId = targetRec?.scope === 'project' ? (targetRec.project_id ?? scopedProjectId ?? null) : null
    if ('connectors' in patch || 'avatarUrl' in patch) {
      setLocalExtras(prev => ({
        ...prev,
        [id]: {
          ...prev[id],
          ...('connectors' in patch ? { connectors: patch.connectors } : {}),
          ...('avatarUrl' in patch ? { avatarUrl: patch.avatarUrl } : {}),
        },
      }))
    }

    if (typeof patch.soulContent === 'string') {
      void saveSoul(id, patch.soulContent, targetProjId).catch(() => { void loadBotDocs(id, true, targetProjId) })
    }
    if (patch.memories) {
      const md = serializeMemoryMarkdown(patch.memories)
      void saveMemory(id, md, targetProjId).catch(() => { void loadBotDocs(id, true, targetProjId) })
    }

    const metaPatch: BotUpdatePayload = {}
    if (typeof patch.name === 'string') metaPatch.name = patch.name
    if (typeof patch.role === 'string') metaPatch.role = patch.role
    if (typeof patch.themeColor === 'string') metaPatch.theme_color = patch.themeColor
    if (typeof patch.isLeader === 'boolean') metaPatch.is_leader = patch.isLeader
    if (typeof patch.enabled === 'boolean') metaPatch.enabled = patch.enabled
    if (typeof patch.tagline === 'string') metaPatch.tagline = patch.tagline
    if (patch.provider !== undefined) metaPatch.provider = patch.provider
    if (patch.cliAgent !== undefined) metaPatch.cli_agent = patch.cliAgent || null
    if (patch.model !== undefined) metaPatch.default_model = patch.model || null
    if (patch.scope !== undefined) metaPatch.write_scope = patch.scope || null
    if (typeof patch.permissionLevel === 'number') {
      metaPatch.permission_mode = PERMISSION_ORDER[patch.permissionLevel] ?? 'ask'
    }

    if (Object.keys(metaPatch).length > 0) {
      const req = targetProjId
        ? updateProjectBotRecord(targetProjId, id, metaPatch)
        : updateBotRecord(id, metaPatch)
      void req.then(() => {
        if (
          metaPatch.provider !== undefined
          || metaPatch.cli_agent !== undefined
          || metaPatch.default_model !== undefined
        ) {
          void loadModels(id)
        }
      })
    }
  }

  function handleDeleteBot(id: string) {
    const targetRec = botRecords.find(r => r.id === id)
    const targetProjId = targetRec?.scope === 'project' ? (targetRec.project_id ?? scopedProjectId ?? null) : null
    const req = targetProjId ? deleteProjectBotRecord(targetProjId, id) : deleteBotRecord(id)
    void req.then(() => {
      const remaining = useBotStore.getState().bots
      const fallbackId = remaining[0]?.id ?? DEFAULT_BOT_ID
      setActiveBotId(fallbackId)
      setInSettings(false)
      openSingleChat(fallbackId)
    })
  }

  function openSettings() { setInSettings(true); setSettingsSubpage('main') }
  function backToSettings() { setSettingsSubpage('main') }

  function handleAddConnector(item: ConnectorItem) {
    updateBot(bot.id, {
      connectors: [...bot.connectors.filter(c => c.id !== item.id), item],
    })
  }

  // breadcrumb label for settings
  const subpageLabel: Record<SettingsPage, string> = {
    main:'设置', model:'智能体和模型', permission:'权限',
    soul:'灵魂', memory:'记忆', tools:'工具', skills:'技能',
  }

  if (!open) return null

  return (
    <div
      className={`relative flex flex-col flex-shrink-0 bg-[#0F0F0F] border-l border-[#262626] overflow-hidden ${resizing ? 'select-none' : ''}`}
      style={{ width }}>

      {/* 拖拽热区 */}
      <div className="absolute top-0 left-0 w-1 h-full z-20 cursor-col-resize"
        onMouseDown={onResizeStart}
        onMouseEnter={() => setResizeHover(true)}
        onMouseLeave={() => setResizeHover(false)} />
      {(resizeHover || resizing) && (
        <div className="absolute top-0 left-0 w-px h-full bg-[#10B981] z-10 pointer-events-none transition-opacity duration-150" />
      )}

      {/* 顶栏 */}
      {inSettings ? (
        <div className="flex-shrink-0 h-12 px-3 border-b border-[#262626] flex items-center justify-between">
          <button type="button"
            onClick={settingsSubpage === 'main' ? () => setInSettings(false) : backToSettings}
            className="flex items-center gap-1 text-[13px] text-zinc-400 hover:text-zinc-200 transition-colors duration-150 focus:outline-none focus-visible:outline-none">
            <ChevronLeft size={15} strokeWidth={1.75} />
            <span className="text-zinc-500">{bot.name}</span>
            {settingsSubpage !== 'main' && (
              <>
                <span className="text-zinc-600">/</span>
                <span className="text-zinc-400 hover:text-zinc-200" onClick={e => { e.stopPropagation(); backToSettings() }}>设置</span>
                <span className="text-zinc-600">/</span>
                <span className="text-zinc-100">{subpageLabel[settingsSubpage]}</span>
              </>
            )}
            {settingsSubpage === 'main' && <><span className="text-zinc-600">/</span><span className="text-zinc-100">设置</span></>}
          </button>
          <button type="button" onClick={onClose}
            className="text-zinc-500 hover:text-zinc-200 transition-colors duration-150 focus:outline-none focus-visible:outline-none">
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>
      ) : (
        <div className="flex-shrink-0 h-12 px-3 border-b border-[#262626] flex items-center justify-between">
          <div className="flex items-center gap-1">
            {([
              { id:'home', Icon: Home },
              { id:'connectors', Icon: Plug },
              { id:'files', Icon: FolderOpen },
            ] as const).map(({ id, Icon }) => (
              <button key={id} type="button" onClick={() => setTab(id)}
                className={`relative flex items-center gap-1.5 px-2 py-1 text-[13px] transition-colors duration-150 focus:outline-none focus-visible:outline-none ${tab === id ? 'text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>
                <Icon size={14} strokeWidth={1.75} />
                {tab === id && <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#10B981] rounded-t-full" />}
              </button>
            ))}
          </div>
          <button type="button" onClick={onClose}
            className="text-zinc-500 hover:text-zinc-200 transition-colors duration-150 focus:outline-none focus-visible:outline-none">
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>
      )}

      {/* 内容区 */}
      {inSettings ? (
        <BotSettingsView
          bot={bot} bots={bots} subpage={settingsSubpage}
          onUpdateBot={updateBot}
          onDeleteBot={handleDeleteBot}
          onNavigate={setSettingsSubpage}
          onSwitchToConnectors={() => { setInSettings(false); setTab('connectors') }}
        />
      ) : tab === 'home' ? (
        <HomeView
          bot={bot} bots={bots} chatMode={chatMode}
          onSwitchBot={switchBot}
          onJumpToBotChat={onJumpToBotChat ?? switchBot}
          onOpenSettings={openSettings}
        />
      ) : tab === 'connectors' ? (
        <ConnectorsView bot={bot} onUpdateBot={updateBot} onOpenModal={() => setModalOpen(true)} />
      ) : (
        <FilesView />
      )}

      {modalOpen && <AddConnectorModal bot={bot} onAdd={handleAddConnector} onClose={() => setModalOpen(false)} />}
    </div>
  )
}

