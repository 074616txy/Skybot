import { useState, useRef, type ReactNode } from 'react'
import {
  Home, Plug, FolderOpen, X, Settings, MoreHorizontal,
  ChevronDown, ChevronLeft, ShieldCheck, FileCode,
  RefreshCw, Moon, Clock, Trash2, Blocks,
  ChevronRight, Check, Folder, GitBranch, BookOpen,
  Zap, Terminal, Database, Globe, FileText, Plus,
} from 'lucide-react'

// ── Types ──────────────────────────────────────────────────────────────────

type BotStatus = 'online' | 'running' | 'idle'
type DrawerTab = 'home' | 'connectors' | 'files'

interface DrawerBot {
  id: string; name: string; role: string; themeColor: string
  isLeader: boolean; status: BotStatus; model: string; effort: string
  scope: string; deliveries: number; tagline: string; tags: string[]; summary: string
}

interface ConnectorItem {
  id: string; name: string; protocol: 'MCP' | '内置' | 'API'; connected: boolean
}

interface BotTask {
  id: string; text: string; status: 'done' | 'running' | 'pending'; source?: string
}

// ── Mock data ──────────────────────────────────────────────────────────────

const PRESET_PALETTE = ['#F5E6C8','#FDBA74','#93C5FD','#FDA4AF','#C4B5FD','#34D399','#22D3EE','#F472B6']

const DRAWER_BOTS: DrawerBot[] = [
  { id:'bailong', name:'白珑', role:'Leader', themeColor:'#F5E6C8', isLeader:true, status:'online', model:'DeepSeek-R1', effort:'Med', scope:'全部可写', deliveries:26, tagline:'全局拆解与总控，专治需求模糊与多 Agent 扯皮。', tags:['任务拆解','架构调度','A2A 总控'], summary:'已派发右栏静态骨架任务 · 5m' },
  { id:'juzhi', name:'橘栀', role:'前端/实现', themeColor:'#FDBA74', isLeader:false, status:'running', model:'Claude Sonnet', effort:'High', scope:'仅 app/web', deliveries:14, tagline:'死磕像素与动效的傲娇前端，能用纯 CSS 绝不上 Canvas。', tags:['React 19','Tailwind 4','微交互'], summary:'正在实现 RightDrawer 静态骨架 · 2m' },
  { id:'lanxi', name:'蓝汐', role:'调研/检索', themeColor:'#93C5FD', isLeader:false, status:'online', model:'DeepSeek-V3', effort:'Med', scope:'仅 app/core', deliveries:19, tagline:'冷静克制的源码与资料猎手，给结论前必先核对一手出处。', tags:['FastAPI','源码检索','API 联调'], summary:'Provider 双厂商接口待联调 · 18m' },
  { id:'nuantao', name:'暖桃', role:'文档/策划', themeColor:'#FDA4AF', isLeader:false, status:'online', model:'GPT-5', effort:'Med', scope:'仅 docs', deliveries:11, tagline:'把复杂架构讲成顺耳人话，顺手把文档与汇报收拾利落。', tags:['技术文档','需求拆解','科普策划'], summary:'等待 SSE 架构笔记整理 · 1h' },
  { id:'zili', name:'紫璃', role:'架构/评审', themeColor:'#C4B5FD', isLeader:false, status:'idle', model:'Claude Opus', effort:'High', scope:'只读评审', deliveries:9, tagline:'毒舌但靠谱的代码审阅官，专抓边界漏洞与过度设计。', tags:['Code Review','系统边界','性能压测'], summary:'已完成中栏 v2.2 视觉评审 · 3h' },
]

const MODEL_OPTS = ['Claude Sonnet','Claude Opus','GPT-5','DeepSeek-V3','DeepSeek-R1']
const EFFORT_OPTS = ['Off','Low','Med','High']
const SCOPE_OPTS = ['全部可写','仅 app/web','仅 app/core','仅 docs','只读评审']

const MOCK_CONNECTORS: ConnectorItem[] = [
  { id:'fs', name:'本地文件系统', protocol:'MCP', connected:true },
  { id:'gh', name:'GitHub', protocol:'MCP', connected:true },
  { id:'ob', name:'Obsidian 知识库', protocol:'MCP', connected:false },
  { id:'ds', name:'DeepSeek API', protocol:'API', connected:true },
]

const PRESET_CONNECTORS = [
  { id:'fs', name:'本地文件系统', icon: <Folder size={16} strokeWidth={1.75}/> },
  { id:'gh', name:'GitHub', icon: <GitBranch size={16} strokeWidth={1.75}/> },
  { id:'term', name:'终端 Shell', icon: <Terminal size={16} strokeWidth={1.75}/> },
  { id:'db', name:'数据库', icon: <Database size={16} strokeWidth={1.75}/> },
  { id:'ob', name:'Obsidian 知识库', icon: <BookOpen size={16} strokeWidth={1.75}/> },
  { id:'web', name:'Web 检索', icon: <Globe size={16} strokeWidth={1.75}/> },
  { id:'notion', name:'Notion', icon: <FileText size={16} strokeWidth={1.75}/> },
  { id:'ctx7', name:'Context7', icon: <Zap size={16} strokeWidth={1.75}/> },
]

const FILE_TREE_MOCK = [
  { path:'app/web/src/components/', isDir:true, expanded:true, children:[
    { path:'NavRail.tsx', badge:{ label:'+新增', color:'#10B981' } },
    { path:'SecondarySidebar.tsx', badge:{ label:'+128 -14', color:'#10B981' } },
    { path:'chat/', isDir:true, expanded:true, children:[
      { path:'ChatWorkspace.tsx' },
      { path:'StatusIsland.tsx' },
      { path:'MessageStream.tsx' },
      { path:'ChatComposer.tsx' },
    ]},
  ]},
  { path:'app/web/src/', isDir:true, expanded:false, children:[
    { path:'App.tsx' },
    { path:'store.ts' },
  ]},
  { path:'app/core/llm/', isDir:true, expanded:false, children:[] },
  { path:'docs/', isDir:true, expanded:false, children:[
    { path:'ui-reference-map.md' },
  ]},
]

const BOT_ARCHIVE_MOCK = [
  { path:'memory/', isDir:true, expanded:true, children:[{ path:'2026-12-05.md' }] },
  { path:'SOUL.md' },
  { path:'MEMORY.md' },
  { path:'AGENTS.md' },
  { path:'bot.json' },
  { path:'avatar.png' },
]

function statusDot(status: BotStatus) {
  if (status === 'online')  return 'bg-[#10B981]'
  if (status === 'running') return 'bg-[#F59E0B]'
  return 'bg-zinc-600'
}

// ── BotAvatar: 36px 豆豆眼圆球 ────────────────────────────────────────────

function BotAvatar({ bot, size = 36 }: { bot: DrawerBot; size?: number }) {
  const initials = bot.name.slice(0,1)
  return (
    <div
      className="rounded-full flex items-center justify-center font-semibold text-[#0A0A0A] relative flex-shrink-0"
      style={{ width: size, height: size, background: bot.themeColor, fontSize: size * 0.4 }}
    >
      {initials}
      <span className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-[#0A0A0A] ${statusDot(bot.status)}`} />
    </div>
  )
}

// ── BotDropdown ────────────────────────────────────────────────────────────

function BotDropdown({ bots, activeBotId, onSelect, onClose }: {
  bots: DrawerBot[]; activeBotId: string
  onSelect: (id: string) => void; onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} className="absolute top-full left-0 mt-1 w-56 bg-[#111113] border border-[#262626] rounded-xl shadow-2xl z-50 py-1 overflow-hidden">
      {bots.map(b => (
        <button key={b.id} type="button"
          onClick={() => { onSelect(b.id); onClose() }}
          className={`w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors duration-150 ${b.id === activeBotId ? 'bg-white/[0.05]' : 'hover:bg-white/[0.03]'}`}
        >
          <BotAvatar bot={b} size={28} />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] text-zinc-100 truncate">{b.name}</div>
            <div className="text-[11px] text-zinc-500 truncate">{b.role}</div>
          </div>
          {b.id === activeBotId && <Check size={13} strokeWidth={2} className="text-[#10B981] flex-shrink-0" />}
        </button>
      ))}
    </div>
  )
}

// ── 主页视图：名片 + 当前事项 + 自动化 ─────────────────────────────────────

function HomeView({ bot, bots, onSwitchBot, onOpenSettings, onOpenModelRow }: {
  bot: DrawerBot; bots: DrawerBot[]
  onSwitchBot: (id: string) => void
  onOpenSettings: () => void
  onOpenModelRow: () => void
}) {
  const [dropdownOpen, setDropdownOpen] = useState(false)

  const tasks: BotTask[] = [
    { id:'t1', text:'右栏静态骨架实现', status:'running', source:'白珑派发' },
    { id:'t2', text:'中栏 v2.2 灵动岛精修', status:'done' },
    { id:'t3', text:'组件库动效统一', status:'pending', source:'白珑派发' },
  ]

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-3 [&::-webkit-scrollbar]:hidden">
      {/* Bot switcher header */}
      <div className="relative">
        <div className="flex items-center gap-2.5">
          <BotAvatar bot={bot} size={36} />
          <div className="flex-1 min-w-0">
            <button type="button" onClick={() => setDropdownOpen(o => !o)}
              className="flex items-center gap-1 text-[13px] text-zinc-100 font-semibold hover:text-white transition-colors duration-150">
              {bot.name}
              <ChevronDown size={12} strokeWidth={1.75} className="text-zinc-500" />
            </button>
            <div className="text-[11px] text-zinc-500 truncate mt-0.5">{bot.summary}</div>
          </div>
          <button type="button" title="设置" onClick={onOpenSettings}
            className="w-6 h-6 flex items-center justify-center rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.05] transition-colors duration-150">
            <Settings size={15} strokeWidth={1.75} />
          </button>
          <button type="button" title="更多"
            className="w-6 h-6 flex items-center justify-center rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.05] transition-colors duration-150">
            <MoreHorizontal size={15} strokeWidth={1.75} />
          </button>
        </div>
        {dropdownOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setDropdownOpen(false)} />
            <BotDropdown bots={bots} activeBotId={bot.id} onSelect={onSwitchBot} onClose={() => setDropdownOpen(false)} />
          </>
        )}
      </div>

      {/* 个性名片 */}
      <div className="relative rounded-xl bg-[#161616] border border-[#262626] overflow-hidden p-3.5">
        <div className="absolute inset-x-0 top-0 h-16 pointer-events-none opacity-[0.14]"
          style={{ background: `radial-gradient(ellipse 70% 100% at 50% 0%, ${bot.themeColor}, transparent 70%)` }} />
        <div className="relative">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-zinc-400">{bot.role}</span>
              {bot.isLeader && (
                <span className="text-[10px] px-1.5 py-px rounded-full bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30">Leader</span>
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
            <button type="button" onClick={onOpenModelRow}
              className="hover:text-zinc-200 transition-colors duration-150">{bot.model} · {bot.effort}</button>
            <span className="flex items-center gap-1">
              <ShieldCheck size={12} strokeWidth={1.75} />
              {bot.scope}
            </span>
          </div>
        </div>
      </div>

      {/* 当前事项 */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] text-zinc-500">当前事项</span>
          <span className="text-[11px] text-zinc-600">{tasks.length}</span>
        </div>
        {tasks.length === 0
          ? <div className="text-[12px] text-zinc-600 py-1">暂无进行中事项</div>
          : <div className="flex flex-col gap-1">
            {tasks.map(t => (
              <div key={t.id} className="flex items-start gap-2 px-2 py-1.5 rounded-lg hover:bg-white/[0.03] transition-colors duration-150">
                {t.status === 'done' && <Check size={13} strokeWidth={2} className="text-[#10B981] mt-0.5 flex-shrink-0" />}
                {t.status === 'running' && <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] mt-1.5 flex-shrink-0 animate-pulse" />}
                {t.status === 'pending' && <span className="w-1.5 h-1.5 rounded-full bg-zinc-600 mt-1.5 flex-shrink-0" />}
                <div className="flex-1 min-w-0">
                  <div className={`text-[12px] ${t.status === 'done' ? 'text-zinc-500' : 'text-zinc-200'} truncate`}>{t.text}</div>
                  {t.source && <div className="text-[10px] text-zinc-600 mt-0.5">← {t.source} · {t.status === 'running' ? '进行中' : '待办'}</div>}
                </div>
              </div>
            ))}
          </div>
        }
      </div>

      {/* 自动化 */}
      <AutomationGroup />
    </div>
  )
}

function AutomationGroup() {
  const [expanded, setExpanded] = useState(true)
  return (
    <div>
      <button type="button" onClick={() => setExpanded(e => !e)}
        className="flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-400 transition-colors duration-150">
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

function Toggle({ on, onChange }: { on: boolean; onChange: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={onChange}
      className={`w-7 h-4 rounded-full flex items-center px-0.5 transition-colors duration-200 flex-shrink-0 ${on ? 'bg-[#10B981]' : 'bg-[#262626]'}`}>
      <span className={`w-3 h-3 rounded-full bg-zinc-100 transition-transform duration-200 ${on ? 'translate-x-3' : ''}`} />
    </button>
  )
}

function ConnectorsView({ bot, onOpenModal }: { bot: DrawerBot; onOpenModal: () => void }) {
  const [connectors, setConnectors] = useState<ConnectorItem[]>(MOCK_CONNECTORS)
  const count = connectors.length
  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-zinc-200 font-medium">已挂载连接器 ({count})</span>
        <button type="button" onClick={onOpenModal}
          className="flex items-center gap-1 text-[12px] px-2 py-1 rounded-md border border-[#262626] text-zinc-300 hover:border-[#10B981]/50 hover:text-[#10B981] transition-colors duration-150">
          <Plus size={12} strokeWidth={1.75} /> 添加
        </button>
      </div>

      {count === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <Blocks size={28} strokeWidth={1.75} className="text-zinc-600" />
          <div className="text-[12px] text-zinc-500">为 {bot.name} 挂载本地工具与外部 MCP 服务</div>
          <button type="button" onClick={onOpenModal}
            className="text-[12px] px-3 py-1.5 rounded-lg bg-[#10B981] text-[#0A0A0A] font-semibold hover:opacity-90 transition-opacity duration-150">
            + 添加连接器
          </button>
        </div>
      ) : (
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
              <Toggle on={c.connected} onChange={() => setConnectors(cs => cs.map(x => x.id === c.id ? { ...x, connected: !x.connected } : x))} />
            </div>
          ))}
        </div>
      )}
      <div className="text-[11px] text-zinc-500 pt-1">连接器由后端 MCP 托管，可按 Bot 单独授权开关</div>
    </div>
  )
}

// ── 添加连接器弹窗 ─────────────────────────────────────────────────────────

function AddConnectorModal({ bot, onClose }: { bot: DrawerBot; onClose: () => void }) {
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

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/50" />
      <div className="relative w-full max-w-[340px] bg-[#111113] border border-[#262626] rounded-2xl shadow-2xl flex flex-col max-h-[80%]"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#262626]">
          <span className="text-[13px] text-zinc-100 font-medium">向 {bot.name} 添加连接器</span>
          <button type="button" onClick={onClose} className="text-zinc-500 hover:text-zinc-200 transition-colors duration-150">
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>
        <div className="flex items-center gap-2 px-3.5 py-2.5">
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索连接器..."
            className="flex-1 min-w-0 text-[12px] px-2.5 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/50 transition-colors duration-150" />
          <button type="button" onClick={() => setCustomOpen(o => !o)}
            className="text-[11px] px-2 py-1.5 rounded-lg border border-[#262626] text-zinc-400 hover:border-[#10B981]/50 hover:text-[#10B981] transition-colors duration-150 whitespace-nowrap">+ 自定义 MCP</button>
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
              className={`text-[11px] px-2 py-1 rounded-full border transition-colors duration-150 ${filter === f.id ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]' : 'border-[#262626] text-zinc-500 hover:text-zinc-300'}`}>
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
                <button type="button"
                  onClick={() => setAdded(a => a.includes(p.id) ? a : [...a, p.id])}
                  disabled={added.includes(p.id)}
                  className={`text-[11px] py-1 rounded-md border transition-colors duration-150 ${added.includes(p.id)
                    ? 'border-[#10B981]/30 text-[#10B981] cursor-default'
                    : 'border-[#262626] text-zinc-300 hover:border-[#10B981]/50 hover:text-[#10B981]'}`}>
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

type TreeNode = { path: string; isDir?: boolean; expanded?: boolean; children?: TreeNode[]; badge?: { label: string; color: string } }

function FileTree({ nodes, depth = 0, highlighted, onHighlight }: {
  nodes: TreeNode[]; depth?: number
  highlighted: string; onHighlight: (p: string) => void
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(nodes.map(n => [n.path, n.expanded ?? false]))
  )
  return (
    <div>
      {nodes.map(node => (
        <div key={node.path}>
          <div
            className={`flex items-center gap-1.5 py-1 px-1.5 rounded-md group cursor-pointer hover:bg-white/[0.03] transition-colors duration-150 ${highlighted === node.path ? 'bg-white/[0.05]' : ''}`}
            style={{ paddingLeft: depth * 12 + 6 }}
            onClick={() => {
              if (node.isDir) setExpanded(e => ({ ...e, [node.path]: !e[node.path] }))
              else onHighlight(node.path)
            }}
          >
            {node.isDir
              ? <ChevronRight size={11} strokeWidth={1.75} className={`text-zinc-600 flex-shrink-0 transition-transform duration-150 ${expanded[node.path] ? 'rotate-90' : ''}`} />
              : <span className="w-3 flex-shrink-0" />
            }
            <Folder size={12} strokeWidth={1.75} className={`flex-shrink-0 ${node.isDir ? 'text-zinc-500' : 'text-zinc-600'}`} />
            <span className={`text-[12px] flex-1 min-w-0 truncate ${highlighted === node.path ? 'text-zinc-100' : 'text-zinc-300'}`}>{node.path}</span>
            {node.badge && <span className="text-[10px] font-mono flex-shrink-0" style={{ color: node.badge.color }}>{node.badge.label}</span>}
            {!node.isDir && (
              <button type="button" title="引用到输入框" onClick={e => e.stopPropagation()}
                className="text-[10px] text-zinc-600 hover:text-[#10B981] opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex-shrink-0">@</button>
            )}
          </div>
          {node.isDir && node.children && expanded[node.path] && (
            <FileTree nodes={node.children} depth={depth + 1} highlighted={highlighted} onHighlight={onHighlight} />
          )}
        </div>
      ))}
    </div>
  )
}

function FilesView({ onSwitchToArchive }: { onSwitchToArchive: () => void }) {
  const [subTab, setSubTab] = useState<'project' | 'archive'>('project')
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState('')

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      <div className="flex gap-1.5 p-0.5 rounded-lg bg-[#161616] border border-[#262626]">
        {(['project','archive'] as const).map(t => (
          <button key={t} type="button" onClick={() => setSubTab(t)}
            className={`flex-1 text-[12px] py-1 rounded-md transition-colors duration-150 ${subTab === t ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>
            {t === 'project' ? '项目文件' : 'Bot 档案'}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="查找文件..."
          className="flex-1 min-w-0 text-[12px] px-2.5 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/50 transition-colors duration-150" />
        <button type="button" className="text-zinc-500 hover:text-zinc-300 transition-colors duration-150">
          <RefreshCw size={14} strokeWidth={1.75} />
        </button>
      </div>

      {subTab === 'project' ? (
        <>
          <FileTree nodes={FILE_TREE_MOCK} highlighted={highlighted} onHighlight={setHighlighted} />
          <div className="mt-1 flex items-center gap-2 bg-[#161616] border border-[#262626] rounded-xl px-3.5 py-2.5">
            <FileCode size={14} strokeWidth={1.75} className="text-zinc-500 flex-shrink-0" />
            <span className="text-[12px] text-zinc-300 flex-1 truncate">SecondarySidebar.tsx</span>
            <span className="text-[11px] font-mono text-[#10B981]">+128</span>
            <span className="text-[11px] font-mono text-[#EF4444]">-14</span>
            <button type="button" className="text-[11px] text-zinc-500 hover:text-zinc-200 transition-colors duration-150 whitespace-nowrap">查看 Diff →</button>
          </div>
        </>
      ) : (
        <FileTree nodes={BOT_ARCHIVE_MOCK} highlighted={highlighted} onHighlight={setHighlighted} />
      )}
    </div>
  )
}

// ── 设置视图 ───────────────────────────────────────────────────────────────

function SettingsView({ bot, bots, onUpdateBot, onClose, onBackToHome }: {
  bot: DrawerBot; bots: DrawerBot[]
  onUpdateBot: (id: string, patch: Partial<DrawerBot>) => void
  onClose: () => void; onBackToHome: () => void
}) {
  const [paletteOpen, setPaletteOpen] = useState(false)

  function cycleArr<T>(arr: T[], cur: T) { const i = arr.indexOf(cur); return arr[(i + 1) % arr.length] }

  const rows = (title: string, children: ReactNode) => (
    <div className="bg-[#161616] border border-[#262626] rounded-xl overflow-hidden">
      <div className="text-[11px] text-zinc-500 px-3.5 pt-2.5 pb-1">{title}</div>
      {children}
    </div>
  )

  const row = (label: string, right: ReactNode, onClick?: () => void) => (
    <div
      className={`flex items-center justify-between px-3.5 py-2.5 border-t border-[#1e1e1e] ${onClick ? 'cursor-pointer hover:bg-white/[0.02] transition-colors duration-150' : ''}`}
      onClick={onClick}
    >
      <span className="text-[13px] text-zinc-200">{label}</span>
      <span className="text-[12px] text-zinc-500 flex items-center gap-1.5">{right}</span>
    </div>
  )

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      {/* 身份 + 氛围色 */}
      <div className="relative bg-[#161616] border border-[#262626] rounded-xl overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-10 pointer-events-none opacity-[0.14]"
          style={{ background: `radial-gradient(ellipse 70% 100% at 50% 0%, ${bot.themeColor}, transparent 70%)` }} />
        <div className="relative flex items-center gap-2.5 px-3.5 py-2.5">
          <BotAvatar bot={bot} size={32} />
          <div className="flex-1 min-w-0">
            <div className="text-[13px] text-zinc-100 font-semibold">{bot.name}</div>
            <div className="text-[11px] text-zinc-500">{bot.role}</div>
          </div>
          <div className="relative">
            <button type="button" onClick={() => setPaletteOpen(o => !o)}
              className="w-5 h-5 rounded-full border-2 border-[#262626] hover:border-zinc-500 transition-colors duration-150 flex-shrink-0"
              style={{ background: bot.themeColor }} />
            {paletteOpen && (
              <div className="absolute right-0 top-full mt-1 p-1.5 bg-[#111113] border border-[#262626] rounded-xl shadow-2xl z-50 flex gap-1.5">
                {PRESET_PALETTE.map(c => (
                  <button key={c} type="button" onClick={() => { onUpdateBot(bot.id, { themeColor: c }); setPaletteOpen(false) }}
                    className="w-[18px] h-[18px] rounded-full border-2 transition-colors duration-150 flex-shrink-0"
                    style={{ background: c, borderColor: bot.themeColor === c ? '#fff' : 'transparent' }} />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 模型与权限 */}
      {rows('模型与权限', <>
        {row('默认模型', <span className="flex items-center gap-1">{bot.model} <ChevronRight size={12} strokeWidth={1.75} /></span>,
          () => onUpdateBot(bot.id, { model: cycleArr(MODEL_OPTS, bot.model) }))}
        {row('思考强度', <span className="flex items-center gap-1">{bot.effort} <ChevronRight size={12} strokeWidth={1.75} /></span>,
          () => onUpdateBot(bot.id, { effort: cycleArr(EFFORT_OPTS, bot.effort) }))}
        {row('写权限边界', <span className="flex items-center gap-1">{bot.scope} <ChevronRight size={12} strokeWidth={1.75} /></span>,
          () => onUpdateBot(bot.id, { scope: cycleArr(SCOPE_OPTS, bot.scope) }))}
        {row('设为 Leader', <Toggle on={bot.isLeader} onChange={() => onUpdateBot(bot.id, { isLeader: !bot.isLeader })} />)}
      </>)}

      {/* 灵魂与记忆 */}
      {rows('灵魂与记忆', <>
        {row('灵魂 (SOUL.md)', <ChevronRight size={12} strokeWidth={1.75} />)}
        {row('记忆 (MEMORY.md)', <span className="flex items-center gap-1">1 个文件 <ChevronRight size={12} strokeWidth={1.75} /></span>)}
        {row('每晚记忆维护', <Toggle on={true} onChange={() => {}} />)}
      </>)}

      {/* 能力与通知 */}
      {rows('能力与通知', <>
        {row('技能 (Skills)', <span className="flex items-center gap-1">3 已启 <ChevronRight size={12} strokeWidth={1.75} /></span>)}
        {row('连接器 (MCP)', <span className="flex items-center gap-1">2 已连 <ChevronRight size={12} strokeWidth={1.75} /></span>)}
        {row('需要审批时提醒', <Toggle on={true} onChange={() => {}} />)}
        {row('静音通知', <Toggle on={false} onChange={() => {}} />)}
      </>)}

      {/* 危险操作 */}
      <button type="button"
        className="flex items-center gap-2 text-[13px] text-red-400 hover:text-red-300 transition-colors duration-150 mt-1 ml-1">
        <Trash2 size={14} strokeWidth={1.75} />
        删除 Bot...
      </button>
    </div>
  )
}

// ── 主导出：RightDrawer ────────────────────────────────────────────────────

export interface RightDrawerProps {
  open: boolean
  initialTab?: DrawerTab
  initialBotId?: string
  width: number
  onClose: () => void
  onResizeStart: (e: React.MouseEvent) => void
  resizing: boolean
}

export function RightDrawer({ open, initialTab = 'home', initialBotId = 'juzhi', width, onClose, onResizeStart, resizing }: RightDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>(initialTab)
  const [activeBotId, setActiveBotId] = useState(initialBotId)
  const [bots, setBots] = useState<DrawerBot[]>(DRAWER_BOTS)
  const [inSettings, setInSettings] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [resizeHover, setResizeHover] = useState(false)

  // sync props when parent changes them
  const prevInitialTab = useRef(initialTab)
  const prevInitialBotId = useRef(initialBotId)
  if (initialTab !== prevInitialTab.current) { prevInitialTab.current = initialTab; setTab(initialTab); setInSettings(false) }
  if (initialBotId !== prevInitialBotId.current) { prevInitialBotId.current = initialBotId; setActiveBotId(initialBotId) }

  const bot = bots.find(b => b.id === activeBotId) ?? bots[0]

  function switchBot(id: string) { setActiveBotId(id); setInSettings(false) }

  function updateBot(id: string, patch: Partial<DrawerBot>) {
    setBots(bs => bs.map(b => {
      if (b.id !== id) {
        // 互斥 Leader
        if (patch.isLeader) return { ...b, isLeader: false }
        return b
      }
      return { ...b, ...patch }
    }))
  }

  if (!open) return null

  return (
    <div className={`relative flex flex-col flex-shrink-0 bg-[#0F0F0F] border-l border-[#262626] overflow-hidden ${resizing ? 'select-none' : ''}`}
      style={{ width }}>

      {/* 左侧 1px 分割线 + 4px 拖拽热区 */}
      <div
        className="absolute top-0 left-0 w-1 h-full z-20 cursor-col-resize"
        onMouseDown={onResizeStart}
        onMouseEnter={() => setResizeHover(true)}
        onMouseLeave={() => setResizeHover(false)}
      />
      {(resizeHover || resizing) && (
        <div className="absolute top-0 left-0 w-px h-full bg-[#10B981] z-10 pointer-events-none transition-opacity duration-150" />
      )}

      {/* 顶栏 */}
      {inSettings ? (
        <div className="flex-shrink-0 h-12 px-3 border-b border-[#262626] flex items-center justify-between">
          <button type="button" onClick={() => setInSettings(false)}
            className="flex items-center gap-1.5 text-[13px] text-zinc-400 hover:text-zinc-200 transition-colors duration-150">
            <ChevronLeft size={15} strokeWidth={1.75} />
            <span className="text-zinc-500">{bot.name}</span>
            <span className="text-zinc-600">/</span>
            <span>设置</span>
          </button>
          <button type="button" onClick={onClose} className="text-zinc-500 hover:text-zinc-200 transition-colors duration-150">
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
                className={`relative flex items-center gap-1.5 px-2 py-1 text-[13px] transition-colors duration-150 ${tab === id ? 'text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>
                <Icon size={14} strokeWidth={1.75} />
                {tab === id && <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#10B981] rounded-t-full" />}
              </button>
            ))}
          </div>
          <button type="button" onClick={onClose} className="text-zinc-500 hover:text-zinc-200 transition-colors duration-150">
            <X size={15} strokeWidth={1.75} />
          </button>
        </div>
      )}

      {/* 内容区 */}
      {inSettings ? (
        <SettingsView bot={bot} bots={bots} onUpdateBot={updateBot} onClose={onClose} onBackToHome={() => setInSettings(false)} />
      ) : tab === 'home' ? (
        <HomeView bot={bot} bots={bots} onSwitchBot={switchBot} onOpenSettings={() => setInSettings(true)} onOpenModelRow={() => setInSettings(true)} />
      ) : tab === 'connectors' ? (
        <ConnectorsView bot={bot} onOpenModal={() => setModalOpen(true)} />
      ) : (
        <FilesView onSwitchToArchive={() => {}} />
      )}

      {modalOpen && <AddConnectorModal bot={bot} onClose={() => setModalOpen(false)} />}
    </div>
  )
}
