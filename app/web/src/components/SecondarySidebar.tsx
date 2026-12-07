import { useEffect, useState } from 'react'
import {
  SquarePen, PanelLeftClose, Inbox, ChevronRight, ChevronDown,
  Plus, MessageCircle, Hash, X, Crown, Folder, FolderOpen,
} from 'lucide-react'
import { useChatStreamStore } from '../stores/chatStreamStore'
import { useBotStore, PROVIDER_OPTIONS, toTeamBot } from '../stores/botStore'
import { useStore } from '../store'
import type { BotProvider } from '../types/api'

type BotStatus = 'online' | 'running' | 'idle'

const NEW_BOT_COLORS = ['#10B981', '#C4B5FD', '#93C5FD', '#FDBA74', '#FDA4AF', '#F5E6C8']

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
  const [open, setOpen] = useState(true)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newRole, setNewRole] = useState('')
  const [newProvider, setNewProvider] = useState<BotProvider>('any')
  const [newColor, setNewColor] = useState(NEW_BOT_COLORS[0])
  const [createErr, setCreateErr] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const botRecords = useBotStore(s => s.bots)
  const createBot = useBotStore(s => s.createBot)
  const controllers = useChatStreamStore(s => s.controllers)
  const selectedBotId = useChatStreamStore(s => s.selectedBotId)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const setActiveView = useStore(s => s.setActiveView)

  const teamBots = botRecords.map(b => toTeamBot(b, !!controllers[b.id]))
  const leaders = teamBots.filter(b => b.isLeader)
  const workers = teamBots.filter(b => !b.isLeader)
  const preview = teamBots.slice(0, 3)
  const hasRunning = teamBots.some(b => b.status === 'running')

  function selectBot(botId: string) {
    openSingleChat(botId)
    onSelect()
    setActiveView('chat')
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!newName.trim() || submitting) return
    setSubmitting(true)
    setCreateErr(null)
    try {
      const created = await createBot({
        name: newName.trim(),
        role: newRole.trim() || '个人助手',
        provider: newProvider,
        theme_color: newColor,
      })
      setNewName('')
      setNewRole('')
      setNewProvider('any')
      setCreating(false)
      selectBot(created.id)
    } catch (err) {
      setCreateErr((err as Error).message)
    } finally {
      setSubmitting(false)
    }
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
            onClick={e => { e.stopPropagation(); setCreating(v => !v); setCreateErr(null) }}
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
            <span className="text-[11px] text-zinc-500">{teamBots.length}</span>
            {hasRunning && <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] shrink-0" />}
          </div>
        )}
      </div>

      {open && creating && (
        <form onSubmit={handleCreate} className="mt-1.5 mb-1.5 p-2 rounded-lg bg-[#161616] border border-[#262626] flex flex-col gap-1.5">
          <input
            value={newName}
            onChange={e => setNewName(e.target.value)}
            placeholder="Bot 名称（如 Gemini 助手）"
            autoFocus
            className="w-full text-[12px] px-2 py-1 rounded bg-[#0A0A0A] border border-[#262626] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
          />
          <input
            value={newRole}
            onChange={e => setNewRole(e.target.value)}
            placeholder="角色定位（可选）"
            className="w-full text-[11.5px] px-2 py-1 rounded bg-[#0A0A0A] border border-[#262626] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
          />
          <select
            value={newProvider}
            onChange={e => setNewProvider(e.target.value as BotProvider)}
            aria-label="绑定模型厂商"
            className="w-full text-[11.5px] px-2 py-1 rounded bg-[#0A0A0A] border border-[#262626] text-zinc-200 outline-none focus:border-[#10B981]/60"
          >
            {PROVIDER_OPTIONS.map(opt => (
              <option key={opt.id} value={opt.id}>{opt.label}</option>
            ))}
          </select>
          <div className="flex items-center justify-between pt-0.5">
            <div className="flex items-center gap-1">
              {NEW_BOT_COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewColor(c)}
                  style={{ backgroundColor: c, borderColor: newColor === c ? '#fff' : 'transparent' }}
                  className="w-3.5 h-3.5 rounded-full border"
                />
              ))}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="text-[11px] px-2 py-0.5 rounded text-zinc-500 hover:text-zinc-300"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!newName.trim() || submitting}
                className="text-[11px] px-2.5 py-0.5 rounded bg-[#10B981] text-[#0A0A0A] font-medium disabled:opacity-40"
              >
                {submitting ? '创建中…' : '创建'}
              </button>
            </div>
          </div>
          {createErr && <div className="text-[11px] text-[#EF4444]">{createErr}</div>}
        </form>
      )}

      {open && (
        <div className="mt-1 max-h-[188px] overflow-y-auto [&::-webkit-scrollbar]:hidden flex flex-col gap-0.5">
          {leaders.map(b => (
            <button
              type="button"
              key={b.id}
              onClick={() => selectBot(b.id)}
              aria-pressed={chatMode === 'single' && selectedBotId === b.id}
              className={`flex items-center gap-2 px-2 py-1 rounded-md cursor-pointer text-left transition-colors ${chatMode === 'single' && selectedBotId === b.id ? 'bg-[#161616]' : 'hover:bg-[#161616]'}`}
            >
              <BotAvatar color={b.color} size={22} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-[12px] text-zinc-200 truncate">{b.name}</span>
                  <Crown size={12} className="text-[#F59E0B] shrink-0" />
                </div>
                <span className="text-[11px] text-zinc-500 truncate block">{b.role}</span>
              </div>
              <StatusDot status={b.status} />
            </button>
          ))}
          {leaders.length > 0 && workers.length > 0 && (
            <div className="border-b border-[#262626]/60 my-1" />
          )}
          {workers.map(b => (
            <button
              type="button"
              key={b.id}
              onClick={() => selectBot(b.id)}
              aria-pressed={chatMode === 'single' && selectedBotId === b.id}
              className={`flex items-center gap-2 px-2 py-1 rounded-md cursor-pointer text-left transition-colors ${chatMode === 'single' && selectedBotId === b.id ? 'bg-[#161616]' : 'hover:bg-[#161616]'}`}
            >
              <BotAvatar color={b.color} size={22} />
              <div className="flex-1 min-w-0">
                <span className="text-[12px] text-zinc-200 truncate block">{b.name}</span>
                <span className="text-[11px] text-zinc-500 truncate block">{b.role}</span>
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

function HistorySessionSection({ activeId, setActiveId }: { activeId: string; setActiveId: (id: string) => void }) {
  const [open, setOpen] = useState(true)
  const sessions = useChatStreamStore(s => s.sessions)
  const activeSessionId = useChatStreamStore(s => s.activeSessionId)
  const selectedBotId = useChatStreamStore(s => s.selectedBotId)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const createNewSession = useChatStreamStore(s => s.createNewSession)
  const deleteSession = useChatStreamStore(s => s.deleteSession)
  const bots = useBotStore(s => s.bots)
  const setActiveView = useStore(s => s.setActiveView)

  function handleOpenSession(sessionId: string, botId: string | null) {
    const resolvedBot = (botId && bots.some(b => b.id === botId)) ? botId : selectedBotId
    setActiveId(sessionId)
    openSingleChat(resolvedBot, sessionId)
    setActiveView('chat')
  }

  function handleNewSession() {
    const newId = createNewSession(selectedBotId)
    setActiveId(newId)
    setActiveView('chat')
  }

  return (
    <div>
      <div className="flex items-center gap-1 px-1 mb-1 cursor-pointer" onClick={() => setOpen(v => !v)}>
        {open
          ? <ChevronDown size={13} className="text-zinc-600 shrink-0" />
          : <ChevronRight size={13} className="text-zinc-600 shrink-0" />}
        <span className="text-[11px] text-zinc-500 flex-1">历史会话</span>
        <button type="button" title="新建对话" onClick={e => { e.stopPropagation(); handleNewSession() }}
          className="p-0.5 rounded text-zinc-600 hover:text-zinc-300 hover:bg-[#161616] transition-colors">
          <Plus size={13} />
        </button>
      </div>
      {open && (
        <div className="flex flex-col gap-0.5">
          {sessions.length === 0 ? (
            <div className="px-2 py-1.5 text-[11.5px] text-zinc-600">暂无历史会话</div>
          ) : sessions.map(item => {
            const isSelected = chatMode === 'single' && (activeSessionId === item.session_id || activeId === item.session_id)
            const botName = bots.find(b => b.id === item.bot_id)?.name ?? item.bot_id
            return (
              <div
                key={item.session_id}
                onClick={() => handleOpenSession(item.session_id, item.bot_id)}
                className={[
                  'group flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors',
                  isSelected ? 'bg-[#161616] text-zinc-100' : 'text-zinc-400 hover:bg-[#161616] hover:text-zinc-100',
                ].join(' ')}
              >
                <MessageCircle size={13} className="shrink-0 text-zinc-600" />
                <div className="flex-1 min-w-0">
                  <span className="text-[12px] block truncate">{item.title}</span>
                  {botName && <span className="text-[10px] text-zinc-600 block truncate">{botName}</span>}
                </div>
                <button
                  type="button"
                  title="删除会话"
                  onClick={e => { e.stopPropagation(); void deleteSession(item.session_id) }}
                  className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0"
                >
                  <X size={13} />
                </button>
              </div>
            )
          })}
          <div
            onClick={handleNewSession}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-[#161616] cursor-pointer transition-colors"
          >
            <Plus size={12} className="shrink-0" />
            <span className="text-[12px]">新建对话</span>
          </div>
        </div>
      )}
    </div>
  )
}

function GroupSpaceSection({ activeId, setActiveId }: {
  activeId: string; setActiveId: (id: string) => void
}) {
  const [open, setOpen] = useState(true)
  const [creating, setCreating] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [selectedMembers, setSelectedMembers] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)

  const groups = useChatStreamStore(s => s.groups)
  const activeGroupId = useChatStreamStore(s => s.activeGroupId)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const groupRunning = useChatStreamStore(s => !!s.groupController)
  const openGroupChat = useChatStreamStore(s => s.openGroupChat)
  const createGroup = useChatStreamStore(s => s.createGroup)
  const deleteGroup = useChatStreamStore(s => s.deleteGroup)
  const createNewSession = useChatStreamStore(s => s.createNewSession)
  const bots = useBotStore(s => s.bots)
  const setActiveView = useStore(s => s.setActiveView)

  function handleOpenGroup(groupId: string) {
    setActiveId(`grp-${groupId}`)
    openGroupChat(groupId)
    setActiveView('chat')
  }

  function handleNewTmpChat() {
    const id = createNewSession()
    setActiveId(id)
    setActiveView('chat')
  }

  function toggleMember(botId: string) {
    setSelectedMembers(prev =>
      prev.includes(botId) ? prev.filter(id => id !== botId) : [...prev, botId]
    )
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault()
    if (!groupName.trim() || submitting) return
    setSubmitting(true)
    try {
      const created = await createGroup(groupName.trim(), selectedMembers)
      setGroupName('')
      setSelectedMembers([])
      setCreating(false)
      setActiveId(`grp-${created.id}`)
      setActiveView('chat')
    } finally {
      setSubmitting(false)
    }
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
        <span className="text-[13px] text-zinc-300 flex-1 truncate">Skybot 工作站</span>
        {open
          ? <ChevronDown  size={13} className="text-zinc-600 shrink-0" />
          : <ChevronRight size={13} className="text-zinc-600 shrink-0" />}
      </div>

      {open && (
        <div className="ml-3 pl-2.5 border-l border-[#262626] mt-1 flex flex-col gap-0.5">
          {groups.map(grp => {
            const isSelected = chatMode === 'group' && (activeGroupId === grp.id || activeId === `grp-${grp.id}`)
            return (
              <div
                key={grp.id}
                onClick={() => handleOpenGroup(grp.id)}
                className={[
                  'group flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors',
                  isSelected ? 'bg-[#161616] text-zinc-100' : 'text-zinc-400 hover:bg-[#161616] hover:text-zinc-100',
                ].join(' ')}
              >
                <Hash size={13} className={isSelected ? 'text-[#10B981] shrink-0' : 'text-zinc-600 shrink-0'} />
                <span className="text-[13px] flex-1 truncate">{grp.name}</span>
                {isSelected && groupRunning && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
                )}
                {grp.id !== 'team-main' && (
                  <button
                    type="button"
                    title="删除群聊"
                    onClick={e => { e.stopPropagation(); void deleteGroup(grp.id) }}
                    className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )
          })}

          {creating ? (
            <form onSubmit={handleCreateGroup} className="my-1 p-2 rounded-lg bg-[#161616] border border-[#262626] flex flex-col gap-1.5">
              <input
                value={groupName}
                onChange={e => setGroupName(e.target.value)}
                placeholder="群聊名称"
                autoFocus
                className="w-full text-[12px] px-2 py-1 rounded bg-[#0A0A0A] border border-[#262626] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
              />
              {bots.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {bots.map(b => {
                    const checked = selectedMembers.includes(b.id)
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => toggleMember(b.id)}
                        className={`text-[11px] px-1.5 py-0.5 rounded border transition-colors ${checked ? 'border-[#10B981] text-[#10B981] bg-[#10B981]/10' : 'border-[#262626] text-zinc-400'}`}
                      >
                        {b.name}
                      </button>
                    )
                  })}
                </div>
              )}
              <div className="text-[10px] text-zinc-600">不选成员默认拉入全部启用 Bot</div>
              <div className="flex justify-end gap-1">
                <button type="button" onClick={() => setCreating(false)} className="text-[11px] px-2 py-0.5 text-zinc-500">取消</button>
                <button type="submit" disabled={!groupName.trim() || submitting} className="text-[11px] px-2.5 py-0.5 rounded bg-[#10B981] text-[#0A0A0A] font-medium disabled:opacity-40">
                  {submitting ? '创建中…' : '创建'}
                </button>
              </div>
            </form>
          ) : (
            <div
              onClick={() => setCreating(true)}
              className="flex items-center gap-1.5 px-2 py-1.5 rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-[#161616] cursor-pointer transition-colors"
            >
              <Plus size={12} className="shrink-0" />
              <span className="text-[12px]">新建群聊</span>
            </div>
          )}

          <div
            onClick={handleNewTmpChat}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-[#161616] cursor-pointer transition-colors"
          >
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
  const createNewSession = useChatStreamStore(s => s.createNewSession)
  const loadSessions = useChatStreamStore(s => s.loadSessions)
  const loadGroups = useChatStreamStore(s => s.loadGroups)
  const loadBots = useBotStore(s => s.loadBots)
  const loaded = useBotStore(s => s.loaded)
  const setActiveView = useStore(s => s.setActiveView)

  useEffect(() => {
    if (!loaded) void loadBots()
    void loadSessions()
    void loadGroups()
  }, [loaded, loadBots, loadGroups, loadSessions])

  function openNewChat() {
    const newId = createNewSession()
    setActiveId(newId)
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

      {/* 3. 团队成员折叠区（真实 Bot 列表 + 创建新 Bot） */}
      <TeamSection onSelect={() => setActiveId('')} />

      {/* 4. 可滚动正文（真实历史会话 + 项目空间） */}
      <div className="flex-1 overflow-y-auto [&::-webkit-scrollbar]:hidden px-2 py-2.5 flex flex-col gap-4">
        <HistorySessionSection activeId={activeId} setActiveId={setActiveId} />

        <div>
          <SectionHeader label="项目空间" addTitle="新建项目" />
          <div className="flex flex-col gap-1">
            <GroupSpaceSection activeId={activeId} setActiveId={setActiveId} />
          </div>
        </div>
      </div>
    </aside>
  )
}
