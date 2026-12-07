import { useState } from 'react'
import {
  SquarePen, PanelLeftClose, Inbox, ChevronRight, ChevronDown,
  Plus, MessageCircle, Hash, X, Crown, Folder, FolderOpen,
} from 'lucide-react'
import { useChatStreamStore } from '../stores/chatStreamStore'
import { useStore } from '../store'

type BotStatus = 'online' | 'running' | 'idle'
interface TeamBot { id: string; name: string; role: string; color: string; isLeader: boolean; status: BotStatus }

const TEAM_BOTS: TeamBot[] = [
  { id: 'bailong', name: '白珑', role: 'Leader',    color: '#F5E6C8', isLeader: true,  status: 'online'  },
  { id: 'juzhi',   name: '橘栀', role: '前端/实现',  color: '#FDBA74', isLeader: false, status: 'running' },
  { id: 'lanxi',   name: '蓝汐', role: '调研/检索',  color: '#93C5FD', isLeader: false, status: 'online'  },
  { id: 'nuantao', name: '暖桃', role: '文档/策划',  color: '#FDA4AF', isLeader: false, status: 'online'  },
  { id: 'zili',    name: '紫璃', role: '架构/评审',  color: '#C4B5FD', isLeader: false, status: 'idle'    },
]

const FREE_CHATS = [
  { id: 'fc1', label: 'React 19 状态管理对比' },
  { id: 'fc2', label: 'FastAPI SSE 断连排查' },
  { id: 'fc3', label: '英文摘要润色' },
]

interface SubChat   { id: string; label: string }
interface PinnedChat { id: string; label: string; hasActivity: boolean }
interface Project   { id: string; name: string; pinnedChat: PinnedChat | null; subChats: SubChat[] }

const PROJECTS: Project[] = [
  {
    id: 'p1', name: 'Skybot 工作站',
    pinnedChat: { id: 'pc1', label: '团队主群聊', hasActivity: true },
    subChats: [
      { id: 'sc1', label: '左侧边栏 UI 方案' },
      { id: 'sc2', label: 'SSE 流式接口排查' },
    ],
  },
  { id: 'p2', name: '课程实验 · 需求分析', pinnedChat: null, subChats: [] },
  { id: 'p3', name: '知识库与笔记整理',   pinnedChat: null, subChats: [] },
]

function BotAvatar({ color, size = 22 }: { color: string; size?: number }) {
  return (
    <div
      style={{ width: size, height: size, backgroundColor: color, borderRadius: '50%', flexShrink: 0 }}
      className="flex items-center justify-center gap-[3px]"
    >
      <div style={{ width: 3, height: 4, backgroundColor: '#1a1008', borderRadius: 1 }} />
      <div style={{ width: 3, height: 4, backgroundColor: '#1a1008', borderRadius: 1 }} />
    </div>
  )
}
function StatusDot({ status }: { status: BotStatus }) {
  if (status === 'running') return <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
  if (status === 'online')  return <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] shrink-0" />
  return <span className="w-1.5 h-1.5 rounded-full bg-zinc-600 shrink-0" />
}

function TeamSection({ onSelect }: { onSelect: () => void }) {
  const [open, setOpen] = useState(false)
  const selectedBotId = useChatStreamStore(s => s.selectedBotId)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const setActiveView = useStore(s => s.setActiveView)
  const leaders = TEAM_BOTS.filter(b => b.isLeader)
  const workers = TEAM_BOTS.filter(b => !b.isLeader)
  const preview = TEAM_BOTS.slice(0, 3)
  const hasRunning = TEAM_BOTS.some(b => b.status === 'running')

  function selectBot(botId: string) {
    openSingleChat(botId)
    onSelect()
    setActiveView('chat')
  }

  return (
    <div className="px-2 py-1.5 border-b border-[#262626]/70 shrink-0">
      <div
        className="h-9 px-2 rounded-lg flex items-center justify-between hover:bg-[#161616] cursor-pointer"
        onClick={() => setOpen(v => !v)}
      >
        <div className="flex items-center gap-1.5">
          {open
            ? <ChevronDown size={14} className="text-zinc-500 shrink-0" />
            : <ChevronRight size={14} className="text-zinc-500 shrink-0" />}
          <span className="text-[12px] font-medium text-zinc-300">团队成员</span>
        </div>
        {open ? (
          <button
            type="button"
            title="添加成员"
            onClick={e => e.stopPropagation()}
            className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 hover:bg-[#222222] transition-colors"
          >
            <Plus size={14} />
          </button>
        ) : (
          <div className="flex items-center gap-1.5">
            <div className="flex -space-x-1.5">
              {preview.map(b => (
                <div key={b.id} className="ring-2 ring-[#0A0A0A] rounded-full">
                  <BotAvatar color={b.color} size={18} />
                </div>
              ))}
            </div>
            <span className="text-[11px] text-zinc-500">{TEAM_BOTS.length}</span>
            {hasRunning && <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] shrink-0" />}
          </div>
        )}
      </div>

      {open && (
        <div className="mt-1 max-h-[188px] overflow-y-auto [&::-webkit-scrollbar]:hidden flex flex-col gap-0.5">
          {leaders.map(b => (
            <button type="button" key={b.id} onClick={() => selectBot(b.id)} aria-pressed={chatMode === 'single' && selectedBotId === b.id} className="flex items-center gap-2 px-2 py-1 rounded-md hover:bg-[#161616] cursor-pointer text-left">
              <BotAvatar color={b.color} size={22} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-[12px] text-zinc-200 truncate">{b.name}</span>
                  <Crown size={12} className="text-[#F59E0B] shrink-0" />
                </div>
                <span className="text-[11px] text-zinc-500">{b.role}</span>
              </div>
              <StatusDot status={b.status} />
            </button>
          ))}
          {leaders.length > 0 && workers.length > 0 && (
            <div className="border-b border-[#262626]/60 my-1" />
          )}
          {workers.map(b => (
            <button type="button" key={b.id} onClick={() => selectBot(b.id)} aria-pressed={chatMode === 'single' && selectedBotId === b.id} className="flex items-center gap-2 px-2 py-1 rounded-md hover:bg-[#161616] cursor-pointer text-left">
              <BotAvatar color={b.color} size={22} />
              <div className="flex-1 min-w-0">
                <span className="text-[12px] text-zinc-200 truncate block">{b.name}</span>
                <span className="text-[11px] text-zinc-500">{b.role}</span>
              </div>
              <StatusDot status={b.status} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function SectionHeader({
  label, onAdd, addTitle,
}: { label: string; onAdd?: () => void; addTitle?: string }) {
  return (
    <div className="flex items-center justify-between px-1 mb-1">
      <span className="text-[11px] text-zinc-500">{label}</span>
      {onAdd && (
        <button type="button" title={addTitle} onClick={onAdd}
          className="p-0.5 rounded text-zinc-600 hover:text-zinc-300 hover:bg-[#161616] transition-colors">
          <Plus size={13} />
        </button>
      )}
    </div>
  )
}

function FreeChatSection({ activeId, setActiveId }: { activeId: string; setActiveId: (id: string) => void }) {
  const [open, setOpen] = useState(true)
  const [items, setItems] = useState(FREE_CHATS)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const setActiveView = useStore(s => s.setActiveView)

  function openFreeChat(id: string) {
    setActiveId(id)
    openSingleChat()
    setActiveView('chat')
  }

  function newFreeChat() {
    const id = 'fc' + (items.length + 1) + '-' + Date.now()
    setItems(p => [...p, { id, label: '新对话' }])
    openFreeChat(id)
  }

  return (
    <div>
      <div className="flex items-center gap-1 px-1 mb-1 cursor-pointer" onClick={() => setOpen(v => !v)}>
        {open
          ? <ChevronDown size={13} className="text-zinc-600 shrink-0" />
          : <ChevronRight size={13} className="text-zinc-600 shrink-0" />}
        <span className="text-[11px] text-zinc-500 flex-1">自由对话</span>
        <button type="button" title="新建自由对话" onClick={e => { e.stopPropagation(); newFreeChat() }}
          className="p-0.5 rounded text-zinc-600 hover:text-zinc-300 hover:bg-[#161616] transition-colors">
          <Plus size={13} />
        </button>
      </div>
      {open && (
        <div className="flex flex-col gap-0.5">
          {items.map(item => (
            <div key={item.id}
              onClick={() => openFreeChat(item.id)}
              className={[
                'group flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors',
                activeId === item.id ? 'bg-[#161616] text-zinc-100' : 'text-zinc-400 hover:bg-[#161616] hover:text-zinc-100',
              ].join(' ')}>
              <MessageCircle size={13} className="shrink-0 text-zinc-600" />
              <span className="text-[12px] flex-1 truncate">{item.label}</span>
              <button type="button" onClick={e => { e.stopPropagation(); setItems(p => p.filter(i => i.id !== item.id)) }}
                className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0">
                <X size={13} />
              </button>
            </div>
          ))}
          <div
            onClick={newFreeChat}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-[#161616] cursor-pointer transition-colors">
            <Plus size={12} className="shrink-0" />
            <span className="text-[12px]">新建自由对话</span>
          </div>
        </div>
      )}
    </div>
  )
}

function ProjectAccordion({ project, activeId, setActiveId }: {
  project: Project; activeId: string; setActiveId: (id: string) => void
}) {
  const [open, setOpen] = useState(project.id === 'p1')
  const [subChats, setSubChats] = useState(project.subChats)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const openGroupDemo = useChatStreamStore(s => s.openGroupDemo)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const setActiveView = useStore(s => s.setActiveView)

  function openGroupChat(id: string) {
    setActiveId(id)
    openGroupDemo()
    setActiveView('chat')
  }

  function openProjectChat(id: string) {
    setActiveId(id)
    openSingleChat()
    setActiveView('chat')
  }

  return (
    <div>
      <div
        className="flex items-center gap-1.5 px-2 py-1.5 rounded-md hover:bg-[#161616] cursor-pointer transition-colors"
        onClick={() => setOpen(v => !v)}
      >
        {open
          ? <FolderOpen size={13} className="text-zinc-500 shrink-0" />
          : <Folder     size={13} className="text-zinc-500 shrink-0" />}
        <span className="text-[13px] text-zinc-300 flex-1 truncate">{project.name}</span>
        {open
          ? <ChevronDown  size={13} className="text-zinc-600 shrink-0" />
          : <ChevronRight size={13} className="text-zinc-600 shrink-0" />}
      </div>

      {open && (
        <div className="ml-3 pl-2.5 border-l border-[#262626] mt-1 flex flex-col gap-0.5">
          {project.pinnedChat && (
            <div
              onClick={() => openGroupChat(project.pinnedChat!.id)}
              className={[
                'flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors',
                chatMode === 'group' && activeId === project.pinnedChat.id ? 'bg-[#161616] text-zinc-100' : 'text-zinc-400 hover:bg-[#161616] hover:text-zinc-100',
              ].join(' ')}
            >
              <Hash size={13} className={chatMode === 'group' && activeId === project.pinnedChat.id ? 'text-[#10B981] shrink-0' : 'text-zinc-600 shrink-0'} />
              <span className="text-[13px] flex-1 truncate">{project.pinnedChat.label}</span>
              {project.pinnedChat.hasActivity && <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />}
            </div>
          )}

          {subChats.map(sc => (
            <div key={sc.id}
              onClick={() => openProjectChat(sc.id)}
              className={[
                'group flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors',
                activeId === sc.id ? 'bg-[#161616] text-zinc-100' : 'text-zinc-400 hover:bg-[#161616] hover:text-zinc-100',
              ].join(' ')}
            >
              <MessageCircle size={13} className="text-zinc-600 shrink-0" />
              <span className="text-[12px] flex-1 truncate">{sc.label}</span>
              <button type="button"
                onClick={e => { e.stopPropagation(); setSubChats(p => p.filter(i => i.id !== sc.id)) }}
                className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0">
                <X size={13} />
              </button>
            </div>
          ))}

          <div
            onClick={() => openProjectChat('new-tmp-' + Date.now())}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-[#161616] cursor-pointer transition-colors">
            <Plus size={12} className="shrink-0" />
            <span className="text-[12px]">新建临时单聊</span>
          </div>
        </div>
      )}
    </div>
  )
}

export function SecondarySidebar() {
  const [activeId, setActiveId] = useState('')
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const setActiveView = useStore(s => s.setActiveView)

  function openNewChat() {
    setActiveId('')
    openSingleChat()
    setActiveView('chat')
  }

  return (
    <aside
      className="w-full min-w-0 h-screen bg-[#0A0A0A] flex flex-col select-none"
      aria-label="二级目录"
    >
      {/* 1. 顶部标题栏 */}
      <div className="h-12 px-3.5 border-b border-[#262626] flex items-center justify-between shrink-0">
        <span className="text-[14px] font-medium text-zinc-100">Skybot 工作站</span>
        <div className="flex items-center gap-0.5">
          <button type="button" title="新建对话" onClick={openNewChat}
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-[#161616] transition-colors">
            <SquarePen size={15} />
          </button>
          <button type="button" title="收起侧边栏"
            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-[#161616] transition-colors">
            <PanelLeftClose size={15} />
          </button>
        </div>
      </div>

      {/* 2. 收件箱固定项 */}
      <div className="px-2 pt-2.5 pb-1 shrink-0">
        <div
          onClick={() => setActiveId('inbox')}
          className={[
            'flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors',
            activeId === 'inbox' ? 'bg-[#161616] text-zinc-100' : 'text-zinc-400 hover:bg-[#161616] hover:text-zinc-100',
          ].join(' ')}
        >
          <Inbox size={15} className="shrink-0" />
          <span className="text-[13px] flex-1">收件箱</span>
          <span className="bg-[#161616] border border-[#262626] text-[11px] text-zinc-400 px-1.5 py-0.5 rounded-full">2</span>
        </div>
      </div>

      {/* 3. 团队成员折叠区 */}
      <TeamSection onSelect={() => setActiveId('')} />

      {/* 4. 可滚动正文 */}
      <div className="flex-1 overflow-y-auto [&::-webkit-scrollbar]:hidden px-2 py-2.5 flex flex-col gap-4">
        <FreeChatSection activeId={activeId} setActiveId={setActiveId} />

        <div>
          <SectionHeader label="项目空间" addTitle="新建项目" />
          <div className="flex flex-col gap-1">
            {PROJECTS.map(p => (
              <ProjectAccordion key={p.id} project={p} activeId={activeId} setActiveId={setActiveId} />
            ))}
          </div>
        </div>
      </div>
    </aside>
  )
}

