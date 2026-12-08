import { useEffect, useRef, useState } from 'react'
import {
  SquarePen, PanelLeftClose, Inbox, ChevronRight, ChevronDown,
  Plus, MessageCircle, Hash, X, Crown, Folder, FolderOpen, Users, Home, Globe, CornerDownLeft,
} from 'lucide-react'
import { useChatStreamStore, DEFAULT_PROJECT_ID } from '../stores/chatStreamStore'
import { useBotStore, PROVIDER_OPTIONS, toTeamBot } from '../stores/botStore'
import { useInboxStore } from '../stores/inboxStore'
import { useStore } from '../store'
import { fetchLocalAgents, fetchProjectDefaults, pickLocalFolderApi } from '../api/skybotApi'
import { GroupModal } from './GroupModal'
import { CloneProjectModal, CreateProjectModal } from './ProjectModals'
import type { BotProvider, GroupSummary, LocalAgentItem, ProjectRecord } from '../types/api'

type BotStatus = 'online' | 'running' | 'idle'

const NEW_BOT_COLORS = ['#10B981', '#C4B5FD', '#93C5FD', '#FDBA74', '#FDA4AF', '#F5E6C8']
// 照搬 Orca BotSidebarOlderChats：每个 Bot 个人分支对话最多直出 3 条，其余折叠进「显示 N 条更早对话」
const RECENT_PERSONAL_CHATS_LIMIT = 3

function BotAvatar({ color, size = 22 }: { color: string; size?: number }) {
  const eyeW = size <= 16 ? 2 : 3
  const eyeH = size <= 16 ? 3 : 4
  const gap = size <= 16 ? 'gap-[2px]' : 'gap-[3px]'
  return (
    <div
      style={{ width: size, height: size, backgroundColor: color, borderRadius: '50%', flexShrink: 0 }}
      className={`flex items-center justify-center ${gap}`}
    >
      <div style={{ width: eyeW, height: eyeH, backgroundColor: '#1a1008', borderRadius: 1 }} />
      <div style={{ width: eyeW, height: eyeH, backgroundColor: '#1a1008', borderRadius: 1 }} />
    </div>
  )
}

function StatusDot({ status }: { status: BotStatus }) {
  if (status === 'running') return <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
  if (status === 'online')  return <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] shrink-0" />
  return <span className="w-1.5 h-1.5 rounded-full bg-zinc-600 shrink-0" />
}

function homeSessionId(botId: string): string {
  return `skybot-${botId}`
}

function TeamBotRow({
  bot,
  onSelect,
}: {
  bot: ReturnType<typeof toTeamBot>
  onSelect: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [showOlder, setShowOlder] = useState(false)

  const sessions = useChatStreamStore(s => s.sessions)
  const selectedBotId = useChatStreamStore(s => s.selectedBotId)
  const activeSessionId = useChatStreamStore(s => s.activeSessionId)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const createNewSession = useChatStreamStore(s => s.createNewSession)
  const deleteSession = useChatStreamStore(s => s.deleteSession)
  const setActiveView = useStore(s => s.setActiveView)

  const homeId = homeSessionId(bot.id)
  // 严格过滤：只显示属于该 Bot 个人域（project_id 为空）且非主聊天的分支对话
  const personalBranches = sessions.filter(
    s => s.bot_id === bot.id && !s.project_id && s.session_id !== homeId,
  )
  const recentBranches = personalBranches.slice(0, RECENT_PERSONAL_CHATS_LIMIT)
  const olderBranches = personalBranches.slice(RECENT_PERSONAL_CHATS_LIMIT)

  const isPersonalSelected = chatMode === 'single' && !activeProjectId && selectedBotId === bot.id
  const isHomeSelected = isPersonalSelected && activeSessionId === homeId

  function openHome() {
    openSingleChat(bot.id, homeId, null)
    onSelect()
    setActiveView('chat')
  }

  function openBranch(sessionId: string) {
    openSingleChat(bot.id, sessionId, null)
    onSelect()
    setActiveView('chat')
  }

  function handleNewPersonalChat() {
    createNewSession(bot.id, null)
    setExpanded(true)
    onSelect()
    setActiveView('chat')
  }

  return (
    <div className="flex flex-col">
      <div
        className={`group flex items-center gap-1.5 px-2 py-1 rounded-md transition-colors ${
          isPersonalSelected ? 'bg-[#161616]' : 'hover:bg-[#161616]'
        }`}
      >
        <button
          type="button"
          onClick={openHome}
          aria-pressed={isPersonalSelected}
          className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
        >
          <BotAvatar color={bot.color} size={22} />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1">
              <span className="text-[12px] text-zinc-200 truncate">{bot.name}</span>
              {bot.isLeader && <Crown size={12} className="text-[#F59E0B] shrink-0" />}
            </div>
            <span className="text-[11px] text-zinc-500 truncate block">{bot.role}</span>
          </div>
        </button>
        <StatusDot status={bot.status} />
        <button
          type="button"
          title={expanded ? '收起个人对话' : '展开个人对话'}
          aria-expanded={expanded}
          onClick={e => { e.stopPropagation(); setExpanded(v => !v) }}
          className="p-0.5 rounded text-zinc-600 hover:text-zinc-200 hover:bg-[#222222] transition-colors shrink-0"
        >
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
      </div>

      {expanded && (
        <div className="ml-4 pl-2 border-l border-[#262626] mt-0.5 mb-1 flex flex-col gap-0.5">
          {/* 1. 固定置顶：主聊天（永不折叠，对齐 Orca Home Chat） */}
          <button
            type="button"
            onClick={openHome}
            className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-left cursor-pointer transition-colors ${
              isHomeSelected
                ? 'bg-[#161616] text-zinc-100 font-medium'
                : 'text-zinc-400 hover:bg-[#161616] hover:text-zinc-100'
            }`}
          >
            <Home size={12} className={isHomeSelected ? 'text-[#10B981] shrink-0' : 'text-zinc-500 shrink-0'} />
            <span className="text-[11.5px] truncate">主聊天</span>
          </button>

          {/* 2. 最近个人分支会话（最多 3 条） */}
          {recentBranches.map(item => {
            const selected = isPersonalSelected && activeSessionId === item.session_id
            return (
              <div
                key={item.session_id}
                onClick={() => openBranch(item.session_id)}
                className={`group/branch flex items-center gap-1.5 px-2 py-1 rounded-md cursor-pointer transition-colors ${
                  selected
                    ? 'bg-[#161616] text-zinc-100'
                    : 'text-zinc-400 hover:bg-[#161616] hover:text-zinc-100'
                }`}
              >
                <MessageCircle size={11} className="shrink-0 text-zinc-600" />
                <span className="text-[11.5px] flex-1 truncate">{item.title}</span>
                {item.session_kind === 'task' && (
                  <span className="px-1.5 py-0.2 rounded bg-[#10B981]/12 border border-[#10B981]/30 text-[9.5px] text-[#10B981] shrink-0">
                    助手事项
                  </span>
                )}
                <button
                  type="button"
                  title="删除会话"
                  onClick={e => { e.stopPropagation(); void deleteSession(item.session_id) }}
                  className="p-0.5 rounded opacity-0 group-hover/branch:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0"
                >
                  <X size={11} />
                </button>
              </div>
            )
          })}

          {/* 3. Orca 同款：超出 3 条自动折叠进「显示 N 条更早对话」 */}
          {olderBranches.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setShowOlder(v => !v)}
                className="text-left px-2 py-0.5 text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
              >
                {showOlder ? '收起更早对话' : `显示 ${olderBranches.length} 条更早对话`}
              </button>
              {showOlder && olderBranches.map(item => {
                const selected = isPersonalSelected && activeSessionId === item.session_id
                return (
                  <div
                    key={item.session_id}
                    onClick={() => openBranch(item.session_id)}
                    className={`group/branch flex items-center gap-1.5 px-2 py-1 rounded-md cursor-pointer transition-colors ${
                      selected
                        ? 'bg-[#161616] text-zinc-100'
                        : 'text-zinc-500 hover:bg-[#161616] hover:text-zinc-200'
                    }`}
                  >
                    <MessageCircle size={11} className="shrink-0 text-zinc-600" />
                    <span className="text-[11.5px] flex-1 truncate">{item.title}</span>
                    {item.session_kind === 'task' && (
                      <span className="px-1.5 py-0.2 rounded bg-[#10B981]/12 border border-[#10B981]/30 text-[9.5px] text-[#10B981] shrink-0">
                        助手事项
                      </span>
                    )}
                    <button
                      type="button"
                      title="删除会话"
                      onClick={e => { e.stopPropagation(); void deleteSession(item.session_id) }}
                      className="p-0.5 rounded opacity-0 group-hover/branch:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0"
                    >
                      <X size={11} />
                    </button>
                  </div>
                )
              })}
            </>
          )}

          {/* 4. 新建该 Bot 个人分支对话 */}
          <button
            type="button"
            onClick={handleNewPersonalChat}
            className="flex items-center gap-1.5 px-2 py-1 rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-[#161616] cursor-pointer transition-colors text-left"
          >
            <Plus size={11} className="shrink-0" />
            <span className="text-[11px]">新建个人对话</span>
          </button>
        </div>
      )}
    </div>
  )
}

function TeamSection({ onSelect }: { onSelect: () => void }) {
  const [open, setOpen] = useState(true)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newRole, setNewRole] = useState('')
  const [newProvider, setNewProvider] = useState<BotProvider>('any')
  const [newCliAgent, setNewCliAgent] = useState<string>('')
  const [localAgents, setLocalAgents] = useState<LocalAgentItem[]>([])
  const [newColor, setNewColor] = useState(NEW_BOT_COLORS[0])
  const [createErr, setCreateErr] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!creating) return
    void fetchLocalAgents()
      .then(res => setLocalAgents(res.agents.filter(a => a.installed && a.chat_supported)))
      .catch(() => {})
  }, [creating])

  const botRecords = useBotStore(s => s.bots)
  const createBot = useBotStore(s => s.createBot)
  const controllers = useChatStreamStore(s => s.controllers)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const setActiveView = useStore(s => s.setActiveView)

  const teamBots = botRecords.map(b => toTeamBot(b, !!controllers[b.id]))
  const leaders = teamBots.filter(b => b.isLeader)
  const workers = teamBots.filter(b => !b.isLeader)
  const preview = teamBots.slice(0, 3)
  const hasRunning = teamBots.some(b => b.status === 'running')

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!newName.trim() || submitting) return
    setSubmitting(true)
    setCreateErr(null)
    try {
      const created = await createBot({
        name: newName.trim(),
        role: newRole.trim() || (newCliAgent ? `本地 ${newCliAgent} 代理` : '个人助手'),
        provider: newProvider,
        cli_agent: newCliAgent || null,
        theme_color: newColor,
      })
      setNewName('')
      setNewRole('')
      setNewProvider('any')
      setNewCliAgent('')
      setCreating(false)
      openSingleChat(created.id, homeSessionId(created.id), null)
      onSelect()
      setActiveView('chat')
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
            value={newCliAgent}
            onChange={e => setNewCliAgent(e.target.value)}
            aria-label="选择运行引擎"
            className="w-full text-[11.5px] px-2 py-1 rounded bg-[#0A0A0A] border border-[#262626] text-zinc-200 outline-none focus:border-[#10B981]/60"
          >
            <option value="">API 引擎（使用 .env API Key）</option>
            {localAgents.map(a => (
              <option key={a.id} value={a.id}>本地订阅直连：{a.name}（{a.command}）</option>
            ))}
          </select>
          {!newCliAgent && (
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
          )}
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

      {/* 对齐 Orca SidebarBotsSplit：限高 38vh，超出滚轮滑动，绝不挤压下方项目空间 */}
      {open && (
        <div
          data-team-scroll=""
          className="mt-1 max-h-[38vh] overflow-y-auto overscroll-y-contain pr-0.5 flex flex-col gap-0.5"
        >
          {leaders.map(b => (
            <TeamBotRow key={b.id} bot={b} onSelect={onSelect} />
          ))}
          {leaders.length > 0 && workers.length > 0 && (
            <div className="border-b border-[#262626]/60 my-1" />
          )}
          {workers.map(b => (
            <TeamBotRow key={b.id} bot={b} onSelect={onSelect} />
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

function ProjectFolder({
  project,
  defaultOpen,
  activeId,
  setActiveId,
}: {
  project: ProjectRecord
  defaultOpen: boolean
  activeId: string
  setActiveId: (id: string) => void
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [editingGroup, setEditingGroup] = useState<GroupSummary | null>(null)
  const [pickingSingleBot, setPickingSingleBot] = useState(false)

  const bots = useBotStore(s => s.bots)
  const groups = useChatStreamStore(s => s.groups)
  const sessions = useChatStreamStore(s => s.sessions)
  const activeGroupId = useChatStreamStore(s => s.activeGroupId)
  const activeSessionId = useChatStreamStore(s => s.activeSessionId)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const groupRunning = useChatStreamStore(s => !!s.groupController)
  const openGroupChat = useChatStreamStore(s => s.openGroupChat)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const createGroup = useChatStreamStore(s => s.createGroup)
  const updateGroup = useChatStreamStore(s => s.updateGroup)
  const deleteGroup = useChatStreamStore(s => s.deleteGroup)
  const createNewSession = useChatStreamStore(s => s.createNewSession)
  const deleteSession = useChatStreamStore(s => s.deleteSession)
  const deleteProject = useChatStreamStore(s => s.deleteProject)
  const setActiveView = useStore(s => s.setActiveView)

  // 只展示归属于当前项目的群聊和项目专属单聊
  const projectGroups = groups.filter(g => (g.project_id || DEFAULT_PROJECT_ID) === project.id)
  const projectSessions = sessions.filter(s => s.project_id === project.id)

  function handleOpenGroup(groupId: string) {
    setActiveId(`grp-${groupId}`)
    openGroupChat(groupId)
    setActiveView('chat')
  }

  function handleOpenProjectSession(sessionId: string, botId: string | null) {
    const resolvedBot = (botId && bots.some(b => b.id === botId)) ? botId : (bots[0]?.id ?? 'bot')
    setActiveId(sessionId)
    openSingleChat(resolvedBot, sessionId, project.id)
    setActiveView('chat')
  }

  function handleStartProjectSingle(botId: string) {
    const newId = createNewSession(botId, project.id)
    setPickingSingleBot(false)
    setActiveId(newId)
    setActiveView('chat')
  }

  return (
    <div>
      <div
        className="group flex items-center gap-1.5 px-2 py-1.5 rounded-md hover:bg-[#161616] cursor-pointer transition-colors"
        onClick={() => setOpen(v => !v)}
        title={project.workspace_path ? `${project.name} (${project.workspace_path})` : project.name}
      >
        {open
          ? <FolderOpen size={13} className="text-[#10B981]/80 shrink-0" />
          : <Folder     size={13} className="text-zinc-500 shrink-0" />}
        <span className="text-[13px] text-zinc-200 flex-1 truncate">{project.name}</span>
        {project.id !== DEFAULT_PROJECT_ID && (
          <button
            type="button"
            title="删除项目"
            onClick={e => { e.stopPropagation(); void deleteProject(project.id) }}
            className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0"
          >
            <X size={12} />
          </button>
        )}
        {open
          ? <ChevronDown  size={13} className="text-zinc-600 shrink-0" />
          : <ChevronRight size={13} className="text-zinc-600 shrink-0" />}
      </div>

      {open && (
        <div className="ml-3 pl-2.5 border-l border-[#262626] mt-1 flex flex-col gap-0.5">
          {/* 1. 项目下的团队群聊（可拉 Bot 进群、随时管理成员） */}
          {projectGroups.map(grp => {
            const isSelected = chatMode === 'group' && (activeGroupId === grp.id || activeId === `grp-${grp.id}`)
            return (
              <div
                key={grp.id}
                onClick={() => handleOpenGroup(grp.id)}
                className={[
                  'group flex items-center gap-1.5 px-2 py-1.5 rounded-md cursor-pointer transition-colors',
                  isSelected ? 'bg-[#161616] text-zinc-100' : 'text-zinc-400 hover:bg-[#161616] hover:text-zinc-100',
                ].join(' ')}
              >
                <Hash size={13} className={isSelected ? 'text-[#10B981] shrink-0' : 'text-zinc-600 shrink-0'} />
                <span className="text-[12.5px] flex-1 truncate">{grp.name}</span>
                {isSelected && groupRunning && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
                )}
                <button
                  type="button"
                  title="拉人 / 管理群成员"
                  onClick={e => { e.stopPropagation(); setEditingGroup(grp) }}
                  className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-zinc-200 transition-all shrink-0"
                >
                  <Users size={12} />
                </button>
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

          {/* 2. 项目专属单聊（与每个 Bot 自己的主聊天物理隔离） */}
          {projectSessions.map(item => {
            const botRecord = bots.find(b => b.id === item.bot_id)
            const isSelected =
              chatMode === 'single' && activeProjectId === project.id && activeSessionId === item.session_id
            return (
              <div
                key={item.session_id}
                onClick={() => handleOpenProjectSession(item.session_id, item.bot_id)}
                className={[
                  'group flex items-center gap-1.5 px-2 py-1.5 rounded-md cursor-pointer transition-colors',
                  isSelected ? 'bg-[#161616] text-zinc-100' : 'text-zinc-400 hover:bg-[#161616] hover:text-zinc-100',
                ].join(' ')}
              >
                <BotAvatar color={botRecord?.theme_color ?? '#10B981'} size={14} />
                <span className="text-[12px] flex-1 truncate">{item.title}</span>
                {item.session_kind === 'task' && (
                  <span className="px-1.5 py-0.2 rounded bg-[#10B981]/12 border border-[#10B981]/30 text-[9.5px] text-[#10B981] shrink-0">
                    助手事项
                  </span>
                )}
                <button
                  type="button"
                  title="删除项目单聊"
                  onClick={e => { e.stopPropagation(); void deleteSession(item.session_id) }}
                  className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0"
                >
                  <X size={12} />
                </button>
              </div>
            )
          })}

          {/* 3. 在当前项目下新建群组 */}
          <div
            onClick={() => setCreateModalOpen(true)}
            className="flex items-center gap-1.5 px-2 py-1 rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-[#161616] cursor-pointer transition-colors"
          >
            <Plus size={12} className="shrink-0" />
            <span className="text-[12px]">新建群组</span>
          </div>

          {/* 4. 在当前项目下新建隔离单聊（选择已有 Bot） */}
          <div
            onClick={() => setPickingSingleBot(v => !v)}
            className="flex items-center gap-1.5 px-2 py-1 rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-[#161616] cursor-pointer transition-colors"
          >
            <Plus size={12} className="shrink-0" />
            <span className="text-[12px]">新建项目单聊</span>
          </div>

          {pickingSingleBot && (
            <div className="my-1 p-1.5 rounded-lg bg-[#141414] border border-[#262626] flex flex-col gap-1">
              <div className="px-1 text-[10.5px] text-zinc-500">选择要在此项目单聊的 Bot（与主聊天隔离）</div>
              {bots.filter(b => b.enabled).map(b => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => handleStartProjectSingle(b.id)}
                  className="flex items-center gap-2 px-2 py-1 rounded hover:bg-[#1E1E1E] text-left transition-colors cursor-pointer"
                >
                  <BotAvatar color={b.theme_color} size={16} />
                  <span className="text-[11.5px] text-zinc-200 truncate flex-1">{b.name}</span>
                  <span className="text-[10px] text-zinc-500 truncate max-w-[70px]">{b.role}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <GroupModal
        open={createModalOpen}
        mode="create"
        onClose={() => setCreateModalOpen(false)}
        onSubmit={async ({ name, memberIds, leaderId }) => {
          const created = await createGroup(name, memberIds, project.id, leaderId)
          setActiveId(`grp-${created.id}`)
          setActiveView('chat')
        }}
      />

      <GroupModal
        open={!!editingGroup}
        mode="edit"
        initialName={editingGroup?.name ?? ''}
        initialMemberIds={editingGroup?.member_ids ?? []}
        initialLeaderId={editingGroup?.leader_id ?? null}
        onClose={() => setEditingGroup(null)}
        onSubmit={async ({ name, memberIds, leaderId }) => {
          if (!editingGroup) return
          await updateGroup(editingGroup.id, { name, member_ids: memberIds, leader_id: leaderId })
        }}
      />
    </div>
  )
}

export function SecondarySidebar() {
  const [activeId, setActiveId] = useState('')
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [platformLabel, setPlatformLabel] = useState('本地 Windows')
  const [pickingFolder, setPickingFolder] = useState(false)
  const [createProjectOpen, setCreateProjectOpen] = useState(false)
  const [cloneProjectOpen, setCloneProjectOpen] = useState(false)
  const [projErr, setProjErr] = useState<string | null>(null)
  const addMenuRef = useRef<HTMLDivElement>(null)

  const projects = useChatStreamStore(s => s.projects)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const createNewSession = useChatStreamStore(s => s.createNewSession)
  const createProject = useChatStreamStore(s => s.createProject)
  const loadProjects = useChatStreamStore(s => s.loadProjects)
  const loadSessions = useChatStreamStore(s => s.loadSessions)
  const loadGroups = useChatStreamStore(s => s.loadGroups)
  const loadBots = useBotStore(s => s.loadBots)
  const loaded = useBotStore(s => s.loaded)
  const activeView = useStore(s => s.activeView)
  const setActiveView = useStore(s => s.setActiveView)
  const inboxCounts = useInboxStore(s => s.counts)

  useEffect(() => {
    if (!loaded) void loadBots()
    void loadProjects()
    void loadSessions()
    void loadGroups()
    void fetchProjectDefaults()
      .then(d => setPlatformLabel(d.platform_label))
      .catch(() => {})
  }, [loaded, loadBots, loadGroups, loadProjects, loadSessions])

  useEffect(() => {
    if (!addMenuOpen) return
    function onDown(e: MouseEvent) {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false)
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setAddMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [addMenuOpen])

  function openNewChat() {
    const newId = createNewSession(undefined, activeProjectId)
    setActiveId(newId)
    setActiveView('chat')
  }

  /** 对齐 Orca「浏览文件夹...」：直接调系统原生文件夹选择器，选中即加入项目空间 */
  async function handleBrowseFolder() {
    if (pickingFolder) return
    setAddMenuOpen(false)
    setPickingFolder(true)
    setProjErr(null)
    try {
      const res = await pickLocalFolderApi(undefined, '选择项目文件夹')
      if (res.path) {
        const folderName = res.name || res.path.split(/[\\/]/).filter(Boolean).pop() || '新项目'
        await createProject({
          name: folderName,
          workspace_path: res.path,
        })
      }
    } catch (err) {
      setProjErr((err as Error).message)
    } finally {
      setPickingFolder(false)
    }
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
          onClick={() => { setActiveId('inbox'); setActiveView('inbox') }}
          className={[
            'flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors',
            activeView === 'inbox' ? 'bg-[#161616] text-zinc-100' : 'text-zinc-400 hover:bg-[#161616] hover:text-zinc-100',
          ].join(' ')}
        >
          <Inbox size={15} className={`shrink-0 ${activeView === 'inbox' ? 'text-[#10B981]' : ''}`} />
          <span className="text-[13px] flex-1">收件箱</span>
          {inboxCounts.needs_you > 0 ? (
            <span className="bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[11px] font-medium text-[#F59E0B] px-1.5 py-0.5 rounded-full">
              {inboxCounts.needs_you}
            </span>
          ) : inboxCounts.unread > 0 ? (
            <span className="bg-[#161616] border border-[#262626] text-[11px] text-zinc-300 px-1.5 py-0.5 rounded-full">
              {inboxCounts.unread}
            </span>
          ) : null}
        </div>
      </div>

      {/* 3. 团队成员折叠区（限高滚轮滑动 + 每个 Bot 个人主聊天/更早对话折叠，对齐 Orca） */}
      <TeamSection onSelect={() => setActiveId('')} />

      {/* 4. 下半区独占：项目空间（由项目管理 Bot，内部独立滚动） */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-2 py-2.5 flex flex-col gap-2">
        <div>
          <div ref={addMenuRef} className="relative">
            <SectionHeader
              label="项目空间"
              addTitle="添加项目"
              onAdd={() => { setAddMenuOpen(v => !v); setProjErr(null) }}
            />

            {/* 对齐 Orca「添加项目」下拉菜单（图 1） */}
            {addMenuOpen && (
              <div
                role="menu"
                aria-label="添加项目"
                className="absolute right-0 top-6 z-40 w-[228px] rounded-xl bg-[#141619] border border-[#26292E] shadow-2xl p-1.5 flex flex-col gap-0.5"
              >
                <div className="px-2.5 py-1.5 flex items-center justify-between text-[11px] text-zinc-500">
                  <span>添加项目</span>
                  <span className="inline-flex items-center gap-0.5 text-zinc-400">
                    {platformLabel}
                    <ChevronRight size={11} />
                  </span>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { void handleBrowseFolder() }}
                  className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[12.5px] text-zinc-100 bg-[#22262C]/70 hover:bg-[#2A2F37] transition-colors cursor-pointer text-left"
                >
                  <Folder size={14} className="text-zinc-400 shrink-0" />
                  <span className="flex-1">浏览文件夹...</span>
                  <CornerDownLeft size={12} className="text-zinc-500 shrink-0" />
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setAddMenuOpen(false); setCloneProjectOpen(true) }}
                  className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[12.5px] text-zinc-200 hover:bg-[#22262C] transition-colors cursor-pointer text-left"
                >
                  <Globe size={14} className="text-zinc-400 shrink-0" />
                  <span className="flex-1">从 URL 克隆...</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setAddMenuOpen(false); setCreateProjectOpen(true) }}
                  className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[12.5px] text-zinc-200 hover:bg-[#22262C] transition-colors cursor-pointer text-left"
                >
                  <Plus size={14} className="text-zinc-400 shrink-0" />
                  <span className="flex-1">创建新项目...</span>
                </button>
              </div>
            )}
          </div>

          {pickingFolder && (
            <div className="px-2 py-1 text-[11px] text-[#10B981]">正在打开系统文件夹选择器…</div>
          )}
          {projErr && (
            <div className="px-2 py-1 text-[11px] text-[#EF4444]">{projErr}</div>
          )}

          <div className="flex flex-col gap-1">
            {projects.map((proj, idx) => (
              <ProjectFolder
                key={proj.id}
                project={proj}
                defaultOpen={idx === 0}
                activeId={activeId}
                setActiveId={setActiveId}
              />
            ))}
          </div>
        </div>
      </div>

      <CreateProjectModal
        open={createProjectOpen}
        onClose={() => setCreateProjectOpen(false)}
        onCreated={() => { void loadProjects() }}
      />

      <CloneProjectModal
        open={cloneProjectOpen}
        onClose={() => setCloneProjectOpen(false)}
        onCreated={() => { void loadProjects() }}
      />
    </aside>
  )
}
