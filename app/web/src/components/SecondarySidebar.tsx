import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from 'react'
import {
  AtSign,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  Crown,
  FileCode,
  Folder,
  FolderOpen,
  GitBranch,
  Globe,
  Hash,
  Home,
  MessageCircle,
  MessageSquarePlus,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { DEFAULT_GROUP_ID, DEFAULT_PROJECT_ID, useChatStreamStore } from '../stores/chatStreamStore'
import { PROVIDER_OPTIONS, toTeamBot, useBotStore } from '../stores/botStore'
import { useInboxStore } from '../stores/inboxStore'
import { useStore } from '../store'
import { fetchLocalAgents, fetchProjectDefaults, fetchProjectFiles, pickLocalFolderApi, type ProjectFileNode } from '../api/skybotApi'
import { GroupModal } from './GroupModal'
import { CloneProjectModal, CreateProjectModal } from './ProjectModals'
import { DeleteSessionWorktreeModal } from './chat/SessionOpsModals'
import type {
  BotProvider,
  BotRecord,
  GroupSummary,
  LiveMessage,
  LocalAgentItem,
  ProjectRecord,
  SessionSummary,
} from '../types/api'

type PrimaryTab = 'all' | 'dm' | 'projects'
type FlowTab = 'all' | 'dm' | 'tasks'
type DisplayTabKey = PrimaryTab | FlowTab
type ProjectSubTab = 'list' | 'groups' | 'chats'
type TransitionDir = 'right' | 'left'
type BotStatus = 'online' | 'running' | 'idle'

const PRIMARY_TABS: ReadonlyArray<{ id: PrimaryTab; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'dm', label: '私信' },
  { id: 'projects', label: '项目' },
]

const FLOW_TABS: ReadonlyArray<{ id: FlowTab; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'dm', label: '私信' },
  { id: 'tasks', label: '事项' },
]

const PROJECT_SUB_TABS: ReadonlyArray<{ id: ProjectSubTab; label: string }> = [
  { id: 'list', label: '项目列表' },
  { id: 'groups', label: '群聊' },
  { id: 'chats', label: '单聊' },
]

const NEW_BOT_COLORS = ['#10B981', '#C4B5FD', '#93C5FD', '#FDBA74', '#FDA4AF', '#F5E6C8']
const RECENT_PERSONAL_CHATS_LIMIT = 3
const STORAGE_TAB_KEY = 'skybot.sidebar_tab'

function homeSessionId(botId: string): string {
  return `skybot-${botId}`
}

function loadStoredTab(): PrimaryTab {
  try {
    const val = localStorage.getItem(STORAGE_TAB_KEY)
    if (val === 'all' || val === 'dm' || val === 'projects') return val
    return 'all'
  } catch {
    return 'all'
  }
}

function formatCompactTime(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const dayDiff = Math.round((todayStart - targetStart) / 86400000)
  if (dayDiff === 0) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  if (dayDiff === 1) return '昨天'
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`
}

function collapseText(raw?: string | null, maxLen = 72): string {
  if (!raw) return ''
  const clean = raw.replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean
}

function extractLivePreview(msgs?: LiveMessage[]): string {
  if (!msgs || msgs.length === 0) return ''
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i]
    if (m.kind === 'handoff') {
      const route = [m.fromBot, m.toBot].filter(Boolean).join(' → ')
      const snippet = collapseText(m.task ? `${route}: ${m.task}` : route)
      if (snippet) return snippet
      continue
    }
    const candidate = collapseText(
      m.text
        || m.proposal?.title
        || m.dispatchedTask?.title
        || m.approvalSummary
        || (m.error?.message ? `异常：${m.error.message}` : ''),
    )
    if (candidate) return candidate
  }
  return ''
}

function useSlidingIndicator<T extends string>(
  activeKey: T,
  containerRef: RefObject<HTMLDivElement | null>,
  itemRefs: MutableRefObject<Partial<Record<T, HTMLButtonElement | null>>>,
  enabled = true,
) {
  const [rect, setRect] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  })
  const [animate, setAnimate] = useState(false)

  const measure = useCallback(() => {
    if (!enabled) return
    const btn = itemRefs.current[activeKey]
    if (!btn) return
    const nextLeft = btn.offsetLeft
    const nextWidth = btn.offsetWidth
    if (nextWidth <= 0) return
    setRect(prev => {
      if (prev.ready && prev.left === nextLeft && prev.width === nextWidth) return prev
      return { left: nextLeft, width: nextWidth, ready: true }
    })
  }, [activeKey, enabled, itemRefs])

  useLayoutEffect(() => {
    measure()
    if (!enabled) {
      setAnimate(false)
      return
    }
    const raf = requestAnimationFrame(() => setAnimate(true))
    return () => cancelAnimationFrame(raf)
  }, [measure, enabled])

  useEffect(() => {
    if (!enabled) return
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => measure())
    observer.observe(el)
    if (el.parentElement) observer.observe(el.parentElement)
    return () => observer.disconnect()
  }, [containerRef, enabled, measure])

  return { ...rect, animate }
}

function BotAvatar({
  color,
  size = 34,
  status,
}: {
  color: string
  size?: number
  status?: BotStatus
}) {
  const eyeW = size <= 18 ? 2 : size <= 24 ? 3 : 3.5
  const eyeH = size <= 18 ? 3 : size <= 24 ? 4 : 5
  const gap = size <= 18 ? 'gap-[2px]' : 'gap-[3px]'
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <div
        style={{ width: size, height: size, backgroundColor: color, borderRadius: '50%' }}
        className={`flex items-center justify-center ${gap}`}
      >
        <div style={{ width: eyeW, height: eyeH, backgroundColor: '#1a1008', borderRadius: 1 }} />
        <div style={{ width: eyeW, height: eyeH, backgroundColor: '#1a1008', borderRadius: 1 }} />
      </div>
      {status === 'running' && (
        <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#F59E0B] ring-2 ring-[#0A0A0A] animate-pulse" />
      )}
    </div>
  )
}

interface StreamEntryBase {
  key: string
  sortTs: number
  rank: number
  timeIso: string
  searchText: string
}

interface BotStreamEntry extends StreamEntryBase {
  kind: 'bot'
  botRecord: BotRecord
  teamBot: ReturnType<typeof toTeamBot>
  homeSession?: SessionSummary
  branches: SessionSummary[]
  preview: string
}

interface TaskStreamEntry extends StreamEntryBase {
  kind: 'task'
  session: SessionSummary
  botRecord?: BotRecord
  projectName?: string
  needsYou: boolean
  preview: string
}

interface ProjectChatStreamEntry extends StreamEntryBase {
  kind: 'project-chat'
  session: SessionSummary
  botRecord?: BotRecord
  projectName?: string
  preview: string
}

interface GroupStreamEntry extends StreamEntryBase {
  kind: 'group'
  group: GroupSummary
  projectName?: string
  preview: string
}

type StreamEntry = BotStreamEntry | TaskStreamEntry | ProjectChatStreamEntry | GroupStreamEntry

interface ProjectCardSummary {
  project: ProjectRecord
  groupCount: number
  chatCount: number
  timeIso: string
  sortTs: number
  preview: string
  searchText: string
}

export function SecondarySidebar({ onCollapse }: { onCollapse?: () => void }) {
  const [activeTab, setActiveTab] = useState<PrimaryTab>(loadStoredTab)
  const [flowTab, setFlowTab] = useState<FlowTab>('all')
  const [projectSubTab, setProjectSubTab] = useState<ProjectSubTab>('list')
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
  const [transitionDir, setTransitionDir] = useState<TransitionDir>('right')
  const [hasNavigated, setHasNavigated] = useState(false)

  const [searchQuery, setSearchQuery] = useState('')
  const [expandedBots, setExpandedBots] = useState<Record<string, boolean>>({})
  const [showOlderBots, setShowOlderBots] = useState<Record<string, boolean>>({})

  const [plusMenuOpen, setPlusMenuOpen] = useState(false)
  const [projectMenuOpen, setProjectMenuOpen] = useState(false)
  const [creatingBot, setCreatingBot] = useState(false)
  const [pickingProjectBot, setPickingProjectBot] = useState(false)
  const [createGroupOpen, setCreateGroupOpen] = useState(false)
  const [editingGroup, setEditingGroup] = useState<GroupSummary | null>(null)
  const [createProjectOpen, setCreateProjectOpen] = useState(false)
  const [cloneProjectOpen, setCloneProjectOpen] = useState(false)

  const [platformLabel, setPlatformLabel] = useState('本地 Windows')
  const [pickingFolder, setPickingFolder] = useState(false)
  const [projErr, setProjErr] = useState<string | null>(null)
  const [pendingDeleteSession, setPendingDeleteSession] = useState<SessionSummary | null>(null)
  const [deletingSession, setDeletingSession] = useState(false)
  const [deleteSessionErr, setDeleteSessionErr] = useState<string | null>(null)

  // DS-2 Studio 左栏：项目目录树、群聊与专属 Bot 资产状态
  const [projectTree, setProjectTree] = useState<ProjectFileNode[]>([])
  const [projectTreeLoading, setProjectTreeLoading] = useState(false)
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({})
  const [treeExpandedOpen, setTreeExpandedOpen] = useState(true)

  // 创建助手表单状态
  const [newName, setNewName] = useState('')
  const [newRole, setNewRole] = useState('')
  const [newProvider, setNewProvider] = useState<BotProvider>('any')
  const [newCliAgent, setNewCliAgent] = useState<string>('')
  const [localAgents, setLocalAgents] = useState<LocalAgentItem[]>([])
  const [newColor, setNewColor] = useState(NEW_BOT_COLORS[0])
  const [createBotErr, setCreateBotErr] = useState<string | null>(null)
  const [submittingBot, setSubmittingBot] = useState(false)

  const plusMenuRef = useRef<HTMLDivElement>(null)
  const projectMenuRef = useRef<HTMLDivElement>(null)
  const primaryTabsRef = useRef<HTMLDivElement | null>(null)
  const primaryBtnRefs = useRef<Partial<Record<DisplayTabKey, HTMLButtonElement | null>>>({})
  const subTabsRef = useRef<HTMLDivElement | null>(null)
  const subBtnRefs = useRef<Partial<Record<ProjectSubTab, HTMLButtonElement | null>>>({})

  const projects = useChatStreamStore(s => s.projects)
  const sessions = useChatStreamStore(s => s.sessions)
  const groups = useChatStreamStore(s => s.groups)
  const selectedBotId = useChatStreamStore(s => s.selectedBotId)
  const activeSessionId = useChatStreamStore(s => s.activeSessionId)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const activeGroupId = useChatStreamStore(s => s.activeGroupId)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const controllers = useChatStreamStore(s => s.controllers)
  const groupRunning = useChatStreamStore(s => !!s.groupController)
  const messagesBySession = useChatStreamStore(s => s.messages)
  const groupMessages = useChatStreamStore(s => s.groupMessages)

  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const openGroupChat = useChatStreamStore(s => s.openGroupChat)
  const createNewSession = useChatStreamStore(s => s.createNewSession)
  const deleteSession = useChatStreamStore(s => s.deleteSession)
  const createProject = useChatStreamStore(s => s.createProject)
  const deleteProject = useChatStreamStore(s => s.deleteProject)
  const createGroup = useChatStreamStore(s => s.createGroup)
  const updateGroup = useChatStreamStore(s => s.updateGroup)
  const deleteGroup = useChatStreamStore(s => s.deleteGroup)
  const loadProjects = useChatStreamStore(s => s.loadProjects)
  const loadSessions = useChatStreamStore(s => s.loadSessions)
  const loadGroups = useChatStreamStore(s => s.loadGroups)

  const bots = useBotStore(s => s.bots)
  const projectBotsByProject = useBotStore(s => s.projectBotsByProject)
  const loaded = useBotStore(s => s.loaded)
  const loadBots = useBotStore(s => s.loadBots)
  const createBot = useBotStore(s => s.createBot)
  const loadProjectBots = useBotStore(s => s.loadProjectBots)
  const createProjectBot = useBotStore(s => s.createProjectBot)
  const inboxItems = useInboxStore(s => s.items)
  const activeView = useStore(s => s.activeView)
  const setActiveView = useStore(s => s.setActiveView)
  const p1WorkspaceEnabled = useStore(s => s.p1WorkspaceEnabled)
  const setP1WorkspaceEnabled = useStore(s => s.setP1WorkspaceEnabled)
  const workspaceMode = useStore(s => s.workspaceMode)
  const studioProjectId = useStore(s => s.studioProjectId)
  const setStudioProjectId = useStore(s => s.setStudioProjectId)
  const enterStudioForProject = useStore(s => s.enterStudioForProject)
  const appendComposerSnippet = useStore(s => s.appendComposerSnippet)
  const setSplitRightPane = useStore(s => s.setSplitRightPane)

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
    try {
      localStorage.setItem(STORAGE_TAB_KEY, activeTab)
    } catch {}
  }, [activeTab])

  useEffect(() => {
    if (selectedProjectId && projects.length > 0 && !projects.some(p => p.id === selectedProjectId)) {
      setSelectedProjectId(null)
    }
  }, [projects, selectedProjectId])

  useEffect(() => {
    if (workspaceMode === 'studio') {
      setActiveTab('projects')
      if (studioProjectId && projects.some(p => p.id === studioProjectId)) {
        setSelectedProjectId(studioProjectId)
        void loadProjectBots(studioProjectId)
      } else if (!studioProjectId) {
        setSelectedProjectId(null)
      }
    }
  }, [loadProjectBots, projects, studioProjectId, workspaceMode])

  useEffect(() => {
    if (workspaceMode !== 'studio' || !selectedProjectId) {
      setProjectTree([])
      return
    }
    let active = true
    setProjectTreeLoading(true)
    void fetchProjectFiles(selectedProjectId, 4)
      .then(res => {
        if (active) setProjectTree(res.nodes ?? [])
      })
      .catch(() => {
        if (active) setProjectTree([])
      })
      .finally(() => {
        if (active) setProjectTreeLoading(false)
      })
    return () => { active = false }
  }, [selectedProjectId, workspaceMode])

  useEffect(() => {
    if (!creatingBot) return
    void fetchLocalAgents()
      .then(res => setLocalAgents(res.agents.filter(a => a.installed && a.chat_supported)))
      .catch(() => {})
  }, [creatingBot])

  useEffect(() => {
    if (!plusMenuOpen && !projectMenuOpen) return
    function onDown(e: MouseEvent) {
      const target = e.target as Node
      if (plusMenuOpen && plusMenuRef.current && !plusMenuRef.current.contains(target)) {
        setPlusMenuOpen(false)
      }
      if (projectMenuOpen && projectMenuRef.current && !projectMenuRef.current.contains(target)) {
        setProjectMenuOpen(false)
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setPlusMenuOpen(false)
        setProjectMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [plusMenuOpen, projectMenuOpen])

  const selectedProject: ProjectRecord | undefined = useMemo(
    () => (selectedProjectId ? projects.find(p => p.id === selectedProjectId) : undefined),
    [projects, selectedProjectId],
  )

  const currentPrimaryKey: DisplayTabKey = workspaceMode === 'flow' ? flowTab : activeTab
  const primaryRect = useSlidingIndicator(currentPrimaryKey, primaryTabsRef, primaryBtnRefs, true)
  const subRect = useSlidingIndicator(
    projectSubTab,
    subTabsRef,
    subBtnRefs,
    workspaceMode === 'studio' && activeTab === 'projects' && !selectedProject,
  )

  const projectMap = useMemo(() => {
    const map: Record<string, ProjectRecord> = {}
    for (const p of projects) map[p.id] = p
    return map
  }, [projects])

  const botMap = useMemo(() => {
    const map: Record<string, BotRecord> = {}
    for (const b of bots) map[b.id] = b
    if (selectedProjectId && projectBotsByProject[selectedProjectId]) {
      for (const pb of projectBotsByProject[selectedProjectId]) {
        map[pb.id] = pb
      }
    }
    return map
  }, [bots, projectBotsByProject, selectedProjectId])

  const enabledBots = useMemo(() => bots.filter(b => b.enabled), [bots])
  const selectedProjectBots = useMemo(() => {
    if (!selectedProject) return enabledBots
    const projList = (projectBotsByProject[selectedProject.id] ?? []).filter(b => b.enabled)
    return projList
  }, [enabledBots, projectBotsByProject, selectedProject])

  function reloadSelectedProjectTree() {
    if (!selectedProjectId) return
    setProjectTreeLoading(true)
    void fetchProjectFiles(selectedProjectId, 4)
      .then(res => setProjectTree(res.nodes ?? []))
      .catch(() => setProjectTree([]))
      .finally(() => setProjectTreeLoading(false))
  }

  function renderStudioTreeNodes(nodes: ProjectFileNode[], depth = 0): React.ReactNode {
    if (!selectedProject) return null
    const q = searchQuery.trim().toLowerCase()
    const out: React.ReactNode[] = []
    for (const node of nodes) {
      if (node.is_dir) {
        const isOpen = q ? true : !!expandedDirs[node.path]
        const childNodes = node.children ? renderStudioTreeNodes(node.children, depth + 1) : null
        if (q && (!childNodes || (Array.isArray(childNodes) && childNodes.length === 0)) && !node.name.toLowerCase().includes(q)) {
          continue
        }
        out.push(
          <div key={node.path}>
            <button
              type="button"
              onClick={() => setExpandedDirs(prev => ({ ...prev, [node.path]: !isOpen }))}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              className="w-full pr-2 py-1 rounded-md hover:bg-[#191B20] text-left flex items-center gap-1.5 text-[11.5px] text-zinc-300 cursor-pointer"
            >
              {isOpen ? <ChevronDown size={11} className="text-zinc-500 shrink-0" /> : <ChevronRight size={11} className="text-zinc-500 shrink-0" />}
              <Folder size={12} className="text-cyan-400/80 shrink-0" />
              <span className="truncate font-mono">{node.name}</span>
            </button>
            {isOpen && node.children && node.children.length > 0 && renderStudioTreeNodes(node.children, depth + 1)}
          </div>
        )
      } else {
        if (q && !node.path.toLowerCase().includes(q)) continue
        out.push(
          <div
            key={node.path}
            style={{ paddingLeft: `${20 + depth * 12}px` }}
            className="group/tree pr-1.5 py-1 rounded-md hover:bg-[#191B20] flex items-center gap-1.5 text-[11px]"
          >
            <button
              type="button"
              title={`在分屏预览 ${node.path}`}
              onClick={() => {
                setSplitRightPane({ kind: 'file', projectId: selectedProject.id, filePath: node.path })
                setActiveView('chat')
              }}
              className="flex-1 min-w-0 flex items-center gap-1.5 text-left text-zinc-300 hover:text-zinc-100 cursor-pointer"
            >
              <FileCode size={11} className="text-zinc-500 shrink-0" />
              <span className="truncate font-mono">{node.name}</span>
            </button>
            <button
              type="button"
              data-file-tree-mention={node.path}
              title={`@引用 ${node.path}`}
              onClick={() => {
                appendComposerSnippet(`@${node.path} `)
                setActiveView('chat')
              }}
              className="px-1.5 py-0.5 rounded bg-[#14161B] border border-[#262626] hover:border-cyan-500/50 text-[10px] text-cyan-300 opacity-75 group-hover/tree:opacity-100 shrink-0 cursor-pointer inline-flex items-center gap-0.5"
            >
              <AtSign size={9.5} />
              <span>引用</span>
            </button>
          </div>
        )
      }
    }
    return out
  }

  const studioCrossSpaceAlerts = useMemo(
    () => inboxItems.filter(it => it.status === 'needs_you' && !!it.project_id),
    [inboxItems],
  )

  const isUnsavedActiveSession = useMemo(() => {
    if (chatMode !== 'single' || !activeSessionId) return false
    if (sessions.some(s => s.session_id === activeSessionId)) return false
    if (!activeProjectId && activeSessionId === homeSessionId(selectedBotId)) return false
    return true
  }, [activeProjectId, activeSessionId, chatMode, selectedBotId, sessions])

  function handleSelectFlowTab(next: FlowTab) {
    if (next === flowTab) return
    const order: FlowTab[] = ['all', 'dm', 'tasks']
    setTransitionDir(order.indexOf(next) > order.indexOf(flowTab) ? 'right' : 'left')
    setHasNavigated(true)
    setFlowTab(next)
    setPickingProjectBot(false)
    setProjectMenuOpen(false)
  }

  function handleSelectPrimaryTab(next: PrimaryTab) {
    if (next === activeTab) {
      if (next === 'projects' && selectedProjectId !== null) {
        setTransitionDir('left')
        setHasNavigated(true)
        setSelectedProjectId(null)
        setStudioProjectId(null)
        setPickingProjectBot(false)
      }
      return
    }
    const order: PrimaryTab[] = ['all', 'dm', 'projects']
    setTransitionDir(order.indexOf(next) > order.indexOf(activeTab) ? 'right' : 'left')
    setHasNavigated(true)
    setActiveTab(next)
    setPickingProjectBot(false)
    setProjectMenuOpen(false)
  }

  function handleSelectProjectSubTab(next: ProjectSubTab) {
    if (next === projectSubTab) return
    const order: ProjectSubTab[] = ['list', 'groups', 'chats']
    setTransitionDir(order.indexOf(next) > order.indexOf(projectSubTab) ? 'right' : 'left')
    setHasNavigated(true)
    setProjectSubTab(next)
    setPickingProjectBot(false)
  }

  function handleEnterProject(projectId: string) {
    setTransitionDir('right')
    setHasNavigated(true)
    setActiveTab('projects')
    setSelectedProjectId(projectId)
    enterStudioForProject(projectId)
    void loadProjectBots(projectId)
    setPickingProjectBot(false)
    setProjectMenuOpen(false)
  }

  function handleBackToProjectList() {
    setTransitionDir('left')
    setHasNavigated(true)
    setSelectedProjectId(null)
    setStudioProjectId(null)
    setProjectSubTab('list')
    setPickingProjectBot(false)
  }

  const streamEntries = useMemo<StreamEntry[]>(() => {
    const entries: StreamEntry[] = []

    const isFlow = workspaceMode === 'flow'
    const showBots = isFlow
      ? (flowTab === 'all' || flowTab === 'dm')
      : (activeTab === 'all' || activeTab === 'dm')
    const showTasks = isFlow
      ? (flowTab === 'all' || flowTab === 'tasks')
      : (activeTab === 'all' || activeTab === 'dm' || (activeTab === 'projects' && (!!selectedProject || projectSubTab === 'chats')))
    const showProjectChats = !isFlow
      && (activeTab === 'all' || (activeTab === 'projects' && (!!selectedProject || projectSubTab === 'chats')))
    const showGroups = !isFlow
      && (activeTab === 'all' || (activeTab === 'projects' && (!!selectedProject || projectSubTab === 'groups')))

    // 1. Bot 主私信
    if (showBots) {
      for (const botRec of enabledBots) {
        const homeId = homeSessionId(botRec.id)
        const homeSession = sessions.find(s => s.session_id === homeId)
        const branches = sessions.filter(
          s =>
            s.bot_id === botRec.id
            && !s.project_id
            && s.session_id !== homeId
            && s.session_kind !== 'task'
            && !s.archived,
        )
        const liveRunning = !!controllers[botRec.id]
        const livePreview = extractLivePreview(messagesBySession[homeId])
        const preview =
          livePreview
          || (liveRunning ? '正在思考回复…' : '')
          || collapseText(homeSession?.last_message_preview)
          || collapseText(homeSession?.title)
          || collapseText(botRec.tagline)
          || `你好，我是 ${botRec.name}。${botRec.role || '个人助手'}`

        const timeIso = homeSession?.updated_at || botRec.updated_at || botRec.created_at
        const sortTs = Date.parse(timeIso || '') || 0
        const teamBot = toTeamBot(botRec, liveRunning)

        entries.push({
          key: `bot:${botRec.id}`,
          kind: 'bot',
          botRecord: botRec,
          teamBot,
          homeSession,
          branches,
          preview,
          timeIso,
          sortTs,
          rank: botRec.is_leader ? 0 : 1,
          searchText: [botRec.name, botRec.role, botRec.tagline, preview, ...branches.map(b => b.title)]
            .filter(Boolean)
            .join(' ')
            .toLowerCase(),
        })
      }
    }

    // 2. 助手事项子会话（task）
    if (showTasks) {
      for (const s of sessions) {
        if (s.session_kind !== 'task' || s.archived) continue
        if (activeTab === 'dm' && s.project_id) continue
        if (activeTab === 'projects') {
          if (selectedProject) {
            if (s.project_id !== selectedProject.id) continue
          } else if (!s.project_id) {
            continue
          }
        }

        const botRec = s.bot_id ? botMap[s.bot_id] : undefined
        const projName = s.project_id ? projectMap[s.project_id]?.name : undefined
        const linkedInbox = s.inbox_item_id
          ? inboxItems.find(it => it.id === s.inbox_item_id)
          : undefined
        const livePreview = extractLivePreview(messagesBySession[s.session_id])
        const preview =
          livePreview
          || collapseText(s.last_message_preview)
          || collapseText(linkedInbox?.body)
          || s.title
        const timeIso = s.updated_at
        const sortTs = Date.parse(timeIso || '') || 0

        entries.push({
          key: `task:${s.session_id}`,
          kind: 'task',
          session: s,
          botRecord: botRec,
          projectName: projName,
          needsYou: linkedInbox?.status === 'needs_you',
          preview,
          timeIso,
          sortTs,
          rank: 2,
          searchText: [s.title, preview, botRec?.name, projName, '助手事项']
            .filter(Boolean)
            .join(' ')
            .toLowerCase(),
        })
      }
    }

    // 3. 项目隔离单聊
    if (showProjectChats) {
      for (const s of sessions) {
        if (!s.project_id || s.session_kind === 'task' || s.archived) continue
        if (activeTab === 'projects' && selectedProject && s.project_id !== selectedProject.id) continue

        const botRec = s.bot_id ? botMap[s.bot_id] : undefined
        const projName = projectMap[s.project_id]?.name
        const livePreview = extractLivePreview(messagesBySession[s.session_id])
        const preview =
          livePreview
          || collapseText(s.last_message_preview)
          || (botRec ? `${botRec.name} · 项目专属对话` : '项目专属单聊')
        const timeIso = s.updated_at
        const sortTs = Date.parse(timeIso || '') || 0

        entries.push({
          key: `pchat:${s.session_id}`,
          kind: 'project-chat',
          session: s,
          botRecord: botRec,
          projectName: projName,
          preview,
          timeIso,
          sortTs,
          rank: 2,
          searchText: [s.title, preview, botRec?.name, projName]
            .filter(Boolean)
            .join(' ')
            .toLowerCase(),
        })
      }

      if (isUnsavedActiveSession && activeProjectId) {
        const matchesProject = !selectedProject || activeProjectId === selectedProject.id
        if (matchesProject) {
          const botRec = botMap[selectedBotId]
          const projName = projectMap[activeProjectId]?.name
          const nowIso = new Date().toISOString()
          entries.push({
            key: `pchat:${activeSessionId}`,
            kind: 'project-chat',
            session: {
              session_id: activeSessionId,
              bot_id: selectedBotId,
              project_id: activeProjectId,
              title: botRec ? `${botRec.name} · 新单聊` : '新项目单聊',
              message_count: 0,
              updated_at: nowIso,
              session_kind: 'chat',
            },
            botRecord: botRec,
            projectName: projName,
            preview: extractLivePreview(messagesBySession[activeSessionId]) || '尚未发送消息，发送后自动保存',
            timeIso: nowIso,
            sortTs: Date.now(),
            rank: 2,
            searchText: [botRec?.name, projName, '新项目单聊'].filter(Boolean).join(' ').toLowerCase(),
          })
        }
      }
    }

    // 4. 项目群聊
    if (showGroups) {
      for (const g of groups) {
        const gProjectId = g.project_id || DEFAULT_PROJECT_ID
        if (activeTab === 'projects' && selectedProject && gProjectId !== selectedProject.id) continue

        const projName = projectMap[gProjectId]?.name
        const livePreview = extractLivePreview(groupMessages[g.id])
        const preview =
          livePreview
          || collapseText(g.last_message_preview)
          || `${g.member_ids.length ? `${g.member_ids.length} 位成员` : '全员群聊'} · 随时协作`
        const timeIso = g.updated_at || g.created_at
        const sortTs = Date.parse(timeIso || '') || 0

        entries.push({
          key: `group:${g.id}`,
          kind: 'group',
          group: g,
          projectName: projName,
          preview,
          timeIso,
          sortTs,
          rank: 2,
          searchText: [g.name, preview, projName, '群聊']
            .filter(Boolean)
            .join(' ')
            .toLowerCase(),
        })
      }
    }

    const q = searchQuery.trim().toLowerCase()
    const filtered = q ? entries.filter(e => e.searchText.includes(q)) : entries

    filtered.sort((a, b) => {
      if (b.sortTs !== a.sortTs) return b.sortTs - a.sortTs
      if (a.rank !== b.rank) return a.rank - b.rank
      return a.key.localeCompare(b.key)
    })

    // B2-2：将分叉子会话紧贴挂在其父会话下方展示
    const bySessionId = new Map<string, StreamEntry>()
    for (const e of filtered) {
      if (e.kind === 'project-chat') bySessionId.set(e.session.session_id, e)
    }
    const childrenByParent = new Map<string, StreamEntry[]>()
    for (const e of filtered) {
      if (
        e.kind === 'project-chat'
        && e.session.parent_session_id
        && bySessionId.has(e.session.parent_session_id)
      ) {
        const list = childrenByParent.get(e.session.parent_session_id) ?? []
        list.push(e)
        childrenByParent.set(e.session.parent_session_id, list)
      }
    }
    const ordered: StreamEntry[] = []
    for (const e of filtered) {
      if (
        e.kind === 'project-chat'
        && e.session.parent_session_id
        && bySessionId.has(e.session.parent_session_id)
      ) {
        continue
      }
      ordered.push(e)
      if (e.kind === 'project-chat') {
        const kids = childrenByParent.get(e.session.session_id)
        if (kids?.length) ordered.push(...kids)
      }
    }
    return ordered
  }, [
    activeProjectId,
    activeSessionId,
    activeTab,
    botMap,
    controllers,
    enabledBots,
    flowTab,
    groupMessages,
    groups,
    inboxItems,
    isUnsavedActiveSession,
    messagesBySession,
    projectMap,
    projectSubTab,
    searchQuery,
    selectedBotId,
    selectedProject,
    sessions,
    workspaceMode,
  ])

  const projectCards = useMemo<ProjectCardSummary[]>(() => {
    const cards: ProjectCardSummary[] = []
    for (const proj of projects) {
      const projGroups = groups.filter(g => (g.project_id || DEFAULT_PROJECT_ID) === proj.id)
      const projChats = sessions.filter(s => s.project_id === proj.id && !s.archived)

      let latestIso = proj.updated_at || proj.created_at
      let latestTs = Date.parse(latestIso || '') || 0
      let latestPreview = ''

      for (const g of projGroups) {
        const gIso = g.updated_at || g.created_at
        const gTs = Date.parse(gIso || '') || 0
        const live = extractLivePreview(groupMessages[g.id])
        const snippet = live || collapseText(g.last_message_preview)
        if (snippet && gTs >= latestTs) {
          latestTs = gTs
          latestIso = gIso
          latestPreview = `${g.name}: ${snippet}`
        }
      }
      for (const s of projChats) {
        const sTs = Date.parse(s.updated_at || '') || 0
        const live = extractLivePreview(messagesBySession[s.session_id])
        const snippet = live || collapseText(s.last_message_preview)
        if (snippet && sTs >= latestTs) {
          latestTs = sTs
          latestIso = s.updated_at
          latestPreview = `${s.title}: ${snippet}`
        }
      }

      const preview = latestPreview || proj.workspace_path || '未绑定本地目录'
      cards.push({
        project: proj,
        groupCount: projGroups.length,
        chatCount: projChats.length,
        timeIso: latestIso,
        sortTs: latestTs,
        preview,
        searchText: [
          proj.name,
          proj.workspace_path,
          preview,
          ...projGroups.map(g => g.name),
          ...projChats.map(s => s.title),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
      })
    }

    const q = searchQuery.trim().toLowerCase()
    const filtered = q ? cards.filter(c => c.searchText.includes(q)) : cards
    filtered.sort((a, b) => {
      if (b.sortTs !== a.sortTs) return b.sortTs - a.sortTs
      if (a.project.id === DEFAULT_PROJECT_ID) return -1
      if (b.project.id === DEFAULT_PROJECT_ID) return 1
      return a.project.name.localeCompare(b.project.name)
    })
    return filtered
  }, [groupMessages, groups, messagesBySession, projects, searchQuery, sessions])

  /** 对齐 Orca「浏览文件夹...」：直接调系统原生文件夹选择器，选中即加入并滑入该项目详情页 */
  async function handleBrowseFolder() {
    if (pickingFolder) return
    setPlusMenuOpen(false)
    setProjectMenuOpen(false)
    setPickingFolder(true)
    setProjErr(null)
    try {
      const res = await pickLocalFolderApi(undefined, '选择项目文件夹')
      if (res.path) {
        const folderName = res.name || res.path.split(/[\\/]/).filter(Boolean).pop() || '新项目'
        const created = await createProject({
          name: folderName,
          workspace_path: res.path,
        })
        handleEnterProject(created.id)
      }
    } catch (err) {
      setProjErr((err as Error).message)
    } finally {
      setPickingFolder(false)
    }
  }

  function handleMenuNewChat() {
    setPlusMenuOpen(false)
    if (activeTab === 'projects' && selectedProject) {
      setPickingProjectBot(true)
      return
    }
    createNewSession(undefined, null)
    if (activeTab === 'projects') {
      handleSelectPrimaryTab('all')
    }
    setActiveView('chat')
  }

  function handleStartProjectSingle(botId: string, projectId: string) {
    createNewSession(botId, projectId)
    setPickingProjectBot(false)
    setActiveView('chat')
  }

  async function handleCreateBotSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!newName.trim() || submittingBot) return
    setSubmittingBot(true)
    setCreateBotErr(null)
    try {
      const targetProjId = workspaceMode === 'studio' && activeTab === 'projects' && selectedProject
        ? selectedProject.id
        : null
      const payload = {
        name: newName.trim(),
        role: newRole.trim() || (newCliAgent ? `本地 ${newCliAgent} 代理` : (targetProjId ? '项目助手' : '个人助手')),
        provider: newCliAgent ? 'any' : newProvider,
        cli_agent: newCliAgent || null,
        theme_color: newColor,
      }
      const created = targetProjId
        ? await createProjectBot(targetProjId, payload)
        : await createBot(payload)
      setNewName('')
      setNewRole('')
      setNewProvider('any')
      setNewCliAgent('')
      setCreatingBot(false)
      if (!targetProjId && activeTab === 'projects') {
        setTransitionDir('left')
        setHasNavigated(true)
        setActiveTab('all')
        setSelectedProjectId(null)
      }
      openSingleChat(created.id, targetProjId ? `p-${targetProjId}-${created.id}-1` : homeSessionId(created.id), targetProjId)
      setActiveView('chat')
    } catch (err) {
      setCreateBotErr((err as Error).message)
    } finally {
      setSubmittingBot(false)
    }
  }

  async function handleDeleteSelectedProject() {
    if (!selectedProject || selectedProject.id === DEFAULT_PROJECT_ID) return
    const targetId = selectedProject.id
    handleBackToProjectList()
    await deleteProject(targetId)
    void loadGroups()
    void loadSessions()
  }

  function requestDeleteSession(item: SessionSummary) {
    if (item.worktree_path) {
      setDeleteSessionErr(null)
      setPendingDeleteSession(item)
      return
    }
    void deleteSession(item.session_id)
  }

  async function handleConfirmDeleteSession(deleteWorktree: boolean) {
    if (!pendingDeleteSession || deletingSession) return
    setDeletingSession(true)
    setDeleteSessionErr(null)
    try {
      await deleteSession(pendingDeleteSession.session_id, { deleteWorktree })
      setPendingDeleteSession(null)
    } catch (err) {
      setDeleteSessionErr((err as Error).message)
    } finally {
      setDeletingSession(false)
    }
  }

  function renderProjectBadge(projectId: string | null | undefined, projectName?: string) {
    const showBadge = activeTab !== 'projects' || !selectedProject
    if (!showBadge || !projectId || !projectName) return null
    return (
      <button
        type="button"
        onClick={e => {
          e.stopPropagation()
          handleEnterProject(projectId)
        }}
        title={`进入项目「${projectName}」`}
        className="px-1.5 py-0.2 rounded bg-[#161616] border border-[#262626] hover:border-[#10B981]/45 text-[10px] text-zinc-400 hover:text-zinc-200 shrink-0 max-w-[76px] truncate transition-colors cursor-pointer"
      >
        {projectName}
      </button>
    )
  }

  function renderStreamEntry(entry: StreamEntry) {
    if (entry.kind === 'bot') {
      const botRec = entry.botRecord
      const homeId = homeSessionId(botRec.id)
      const hasUnsavedPersonalBranch =
        isUnsavedActiveSession
        && !activeProjectId
        && selectedBotId === botRec.id
        && activeSessionId !== homeId
      const isPersonalBotChat =
        activeView === 'chat'
        && chatMode === 'single'
        && !activeProjectId
        && selectedBotId === botRec.id
      const isSelected = isPersonalBotChat && (
        activeSessionId === homeId
        || entry.branches.some(b => b.session_id === activeSessionId)
        || hasUnsavedPersonalBranch
      )
      const branchActive = entry.branches.some(b => b.session_id === activeSessionId) || hasUnsavedPersonalBranch
      const showBranches = !!expandedBots[botRec.id] || (isPersonalBotChat && branchActive)
      const showOlder = !!showOlderBots[botRec.id]
      const recentBranches = entry.branches.slice(0, RECENT_PERSONAL_CHATS_LIMIT)
      const olderBranches = entry.branches.slice(RECENT_PERSONAL_CHATS_LIMIT)

      return (
        <div key={entry.key} className="flex flex-col">
          <div
            onClick={() => {
              openSingleChat(botRec.id, homeId, null)
              setActiveView('chat')
            }}
            className={`group rounded-xl px-2.5 py-2.5 flex items-center gap-2.5 cursor-pointer transition-colors border ${
              isSelected
                ? 'bg-[#161616] border-[#262626] text-zinc-100'
                : 'border-transparent hover:bg-[#141416] text-zinc-300'
            }`}
          >
            <BotAvatar color={botRec.theme_color || '#10B981'} size={34} status={entry.teamBot.status} />
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-[13px] font-medium text-zinc-100 truncate">
                    {botRec.name}
                  </span>
                  {botRec.is_leader && <Crown size={11.5} className="text-[#F59E0B] shrink-0" />}
                </div>
                <span className="text-[10.5px] text-zinc-500 shrink-0">
                  {formatCompactTime(entry.timeIso)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 mt-0.5">
                <span className="text-[12px] text-zinc-400 truncate flex-1">
                  {entry.preview}
                </span>
                {entry.branches.length > 0 && (
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation()
                      setExpandedBots(prev => ({ ...prev, [botRec.id]: !showBranches }))
                    }}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#1C1C20] border border-[#28282e] text-[10px] text-zinc-400 hover:text-zinc-200 shrink-0 cursor-pointer"
                  >
                    <span>{entry.branches.length} 条分支</span>
                    {showBranches ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
                  </button>
                )}
              </div>
            </div>
          </div>

          {showBranches && (entry.branches.length > 0 || hasUnsavedPersonalBranch) && (
            <div className="ml-6 pl-2.5 border-l border-[#262626] my-1 flex flex-col gap-0.5">
              <button
                type="button"
                onClick={() => {
                  openSingleChat(botRec.id, homeId, null)
                  setActiveView('chat')
                }}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-left text-[11.5px] transition-colors cursor-pointer ${
                  isPersonalBotChat && activeSessionId === homeId
                    ? 'bg-[#161616] text-zinc-100 font-medium'
                    : 'text-zinc-400 hover:bg-[#141416] hover:text-zinc-200'
                }`}
              >
                <Home size={11} className="text-[#10B981] shrink-0" />
                <span className="truncate">主聊天</span>
              </button>

              {hasUnsavedPersonalBranch && (
                <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[#161616] text-zinc-100 text-[11.5px]">
                  <MessageCircle size={11} className="text-[#10B981] shrink-0" />
                  <span className="truncate flex-1">新对话</span>
                </div>
              )}

              {recentBranches.map(item => {
                const branchSel = isPersonalBotChat && activeSessionId === item.session_id
                const isForkChild = !!item.parent_session_id
                return (
                  <div
                    key={item.session_id}
                    data-fork-child={isForkChild ? item.session_id : undefined}
                    onClick={() => {
                      openSingleChat(botRec.id, item.session_id, null)
                      setActiveView('chat')
                    }}
                    className={`group/br flex items-center gap-1.5 px-2 py-1 rounded-lg cursor-pointer transition-colors ${
                      isForkChild ? 'ml-3 border-l border-[#262626] pl-2' : ''
                    } ${
                      branchSel
                        ? 'bg-[#161616] text-zinc-100'
                        : 'text-zinc-400 hover:bg-[#141416] hover:text-zinc-200'
                    }`}
                  >
                    {isForkChild
                      ? <GitBranch size={11} className="shrink-0 text-[#10B981]/80" />
                      : <MessageCircle size={11} className="shrink-0 text-zinc-600" />}
                    <span className="text-[11.5px] flex-1 truncate">{item.title}</span>
                    {item.session_kind === 'task' && (
                      <span className="px-1.5 py-0.2 rounded bg-[#10B981]/12 border border-[#10B981]/30 text-[9.5px] text-[#10B981] shrink-0">
                        助手事项
                      </span>
                    )}
                    <button
                      type="button"
                      title="删除会话"
                      onClick={e => { e.stopPropagation(); requestDeleteSession(item) }}
                      className="p-0.5 rounded opacity-0 group-hover/br:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0 cursor-pointer"
                    >
                      <X size={11} />
                    </button>
                  </div>
                )
              })}

              {olderBranches.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowOlderBots(prev => ({ ...prev, [botRec.id]: !showOlder }))}
                    className="text-left px-2 py-0.5 text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
                  >
                    {showOlder ? '收起更早对话' : `显示 ${olderBranches.length} 条更早对话`}
                  </button>
                  {showOlder && olderBranches.map(item => {
                    const branchSel = isPersonalBotChat && activeSessionId === item.session_id
                    const isForkChild = !!item.parent_session_id
                    return (
                      <div
                        key={item.session_id}
                        data-fork-child={isForkChild ? item.session_id : undefined}
                        onClick={() => {
                          openSingleChat(botRec.id, item.session_id, null)
                          setActiveView('chat')
                        }}
                        className={`group/br flex items-center gap-1.5 px-2 py-1 rounded-lg cursor-pointer transition-colors ${
                          isForkChild ? 'ml-3 border-l border-[#262626] pl-2' : ''
                        } ${
                          branchSel
                            ? 'bg-[#161616] text-zinc-100'
                            : 'text-zinc-500 hover:bg-[#141416] hover:text-zinc-200'
                        }`}
                      >
                        {isForkChild
                          ? <GitBranch size={11} className="shrink-0 text-[#10B981]/80" />
                          : <MessageCircle size={11} className="shrink-0 text-zinc-600" />}
                        <span className="text-[11.5px] flex-1 truncate">{item.title}</span>
                        <button
                          type="button"
                          title="删除会话"
                          onClick={e => { e.stopPropagation(); requestDeleteSession(item) }}
                          className="p-0.5 rounded opacity-0 group-hover/br:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0 cursor-pointer"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    )
                  })}
                </>
              )}
            </div>
          )}
        </div>
      )
    }

    if (entry.kind === 'task') {
      const item = entry.session
      const targetBot = (item.bot_id && botMap[item.bot_id]) ? item.bot_id : (bots[0]?.id ?? 'bot')
      const isSelected = activeView === 'chat' && chatMode === 'single' && activeSessionId === item.session_id
      return (
        <div
          key={entry.key}
          onClick={() => {
            openSingleChat(targetBot, item.session_id, item.project_id ?? null)
            setActiveView('chat')
          }}
          className={`group rounded-xl px-2.5 py-2.5 flex items-center gap-2.5 cursor-pointer transition-colors border ${
            isSelected
              ? 'bg-[#161616] border-[#262626] text-zinc-100'
              : 'border-transparent hover:bg-[#141416] text-zinc-300'
          }`}
        >
          <BotAvatar
            color={entry.botRecord?.theme_color ?? '#10B981'}
            size={34}
            status={controllers[targetBot] ? 'running' : undefined}
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[13px] font-medium text-zinc-100 truncate">
                  {item.title}
                </span>
                {item.session_kind === 'task' && (
                  <span className="px-1.5 py-0.2 rounded bg-[#10B981]/12 border border-[#10B981]/30 text-[9.5px] text-[#10B981] shrink-0">
                    助手事项
                  </span>
                )}
                {entry.needsYou && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] shrink-0" title="等你回答" />
                )}
              </div>
              <span className="text-[10.5px] text-zinc-500 shrink-0">
                {formatCompactTime(entry.timeIso)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-1.5 mt-0.5">
              <span className="text-[12px] text-zinc-400 truncate flex-1">
                {entry.preview}
              </span>
              {renderProjectBadge(item.project_id, entry.projectName)}
              <button
                type="button"
                title="删除会话"
                onClick={e => { e.stopPropagation(); requestDeleteSession(item) }}
                className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0 cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          </div>
        </div>
      )
    }

    if (entry.kind === 'project-chat') {
      const item = entry.session
      const targetBot = (item.bot_id && botMap[item.bot_id]) ? item.bot_id : (bots[0]?.id ?? 'bot')
      const isSelected = activeView === 'chat' && chatMode === 'single' && activeSessionId === item.session_id
      const isForkChild = !!item.parent_session_id
      return (
        <div
          key={entry.key}
          data-fork-child={isForkChild ? item.session_id : undefined}
          onClick={() => {
            openSingleChat(targetBot, item.session_id, item.project_id ?? null)
            setActiveView('chat')
          }}
          className={`group rounded-xl px-2.5 py-2.5 flex items-center gap-2.5 cursor-pointer transition-colors border ${
            isForkChild ? 'ml-4 border-l-2 border-l-[#10B981]/35' : ''
          } ${
            isSelected
              ? 'bg-[#161616] border-[#262626] text-zinc-100'
              : 'border-transparent hover:bg-[#141416] text-zinc-300'
          }`}
        >
          {isForkChild ? (
            <div className="w-[30px] h-[30px] rounded-xl bg-[#111514] border border-[#10B981]/30 flex items-center justify-center shrink-0">
              <GitBranch size={14} className="text-[#10B981]" />
            </div>
          ) : (
            <BotAvatar color={entry.botRecord?.theme_color ?? '#10B981'} size={34} />
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[13px] font-medium text-zinc-100 truncate">
                  {item.title}
                </span>
                {item.worktree_branch && (
                  <span className="px-1.5 py-0.2 rounded bg-[#10B981]/12 border border-[#10B981]/30 text-[9.5px] font-mono text-[#34D399] shrink-0 max-w-[90px] truncate">
                    {item.worktree_branch}
                  </span>
                )}
              </div>
              <span className="text-[10.5px] text-zinc-500 shrink-0">
                {formatCompactTime(entry.timeIso)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-1.5 mt-0.5">
              <span className="text-[12px] text-zinc-400 truncate flex-1">
                {entry.preview}
              </span>
              {renderProjectBadge(item.project_id, entry.projectName)}
              <button
                type="button"
                title="删除项目单聊"
                onClick={e => { e.stopPropagation(); requestDeleteSession(item) }}
                className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0 cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          </div>
        </div>
      )
    }

    const grp = entry.group
    const gProjectId = grp.project_id || DEFAULT_PROJECT_ID
    const isSelected = activeView === 'chat' && chatMode === 'group' && activeGroupId === grp.id
    return (
      <div
        key={entry.key}
        onClick={() => {
          openGroupChat(grp.id)
          setActiveView('chat')
        }}
        className={`group rounded-xl px-2.5 py-2.5 flex items-center gap-2.5 cursor-pointer transition-colors border ${
          isSelected
            ? 'bg-[#161616] border-[#262626] text-zinc-100'
            : 'border-transparent hover:bg-[#141416] text-zinc-300'
        }`}
      >
        <div className="relative w-[34px] h-[34px] rounded-xl bg-[#161616] border border-[#262626] flex items-center justify-center shrink-0">
          <Hash size={15} className={isSelected ? 'text-[#10B981]' : 'text-zinc-400'} />
          {isSelected && groupRunning && (
            <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#F59E0B] ring-2 ring-[#0A0A0A] animate-pulse" />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-zinc-100 truncate">
              {grp.name}
            </span>
            <span className="text-[10.5px] text-zinc-500 shrink-0">
              {formatCompactTime(entry.timeIso)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-1.5 mt-0.5">
            <span className="text-[12px] text-zinc-400 truncate flex-1">
              {entry.preview}
            </span>
            {renderProjectBadge(gProjectId, entry.projectName)}
            <button
              type="button"
              title="拉人 / 管理群成员"
              onClick={e => { e.stopPropagation(); setEditingGroup(grp) }}
              className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-zinc-200 transition-all shrink-0 cursor-pointer"
            >
              <Users size={12} />
            </button>
            {grp.id !== DEFAULT_GROUP_ID && (
              <button
                type="button"
                title="删除群聊"
                onClick={e => { e.stopPropagation(); void deleteGroup(grp.id) }}
                className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-600 hover:text-zinc-300 transition-all shrink-0 cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  const isProjectRootList = workspaceMode === 'studio' && activeTab === 'projects' && !selectedProject && projectSubTab === 'list'
  const pageKey = workspaceMode === 'flow'
    ? `flow:${flowTab}`
    : activeTab === 'projects'
      ? `studio:projects:${selectedProject?.id ?? projectSubTab}`
      : `studio:${activeTab}`
  const pageAnimClass = !hasNavigated
    ? ''
    : transitionDir === 'right'
      ? 'animate-page-enter-right'
      : 'animate-page-enter-left'

  return (
    <aside
      data-sidebar-mode="stream-with-project-filters"
      data-workspace-sidebar-mode={workspaceMode}
      className="w-full min-w-0 h-full bg-[#0A0A0A] flex flex-col select-none"
      aria-label="二级目录"
    >
      {/* 1. 顶部极简标题栏 */}
      <div className="h-12 px-3.5 border-b border-[#262626]/80 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[15px] font-semibold text-zinc-100">消息</span>
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#161616] border border-[#262626] text-[10.5px] text-zinc-400">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
            <span>本机</span>
          </span>
        </div>

        <div className="flex items-center gap-1" ref={plusMenuRef}>
          <div className="relative">
            <button
              type="button"
              aria-label="新建"
              title="新建对话、助手、群聊或项目"
              onClick={() => {
                setPlusMenuOpen(v => !v)
                setProjectMenuOpen(false)
                setProjErr(null)
              }}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                plusMenuOpen
                  ? 'bg-[#161616] text-[#10B981]'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#161616]'
              }`}
            >
              <Plus size={16} />
            </button>

            {plusMenuOpen && (
              <div
                role="menu"
                aria-label="新建菜单"
                className="absolute right-0 top-8 z-40 w-[232px] rounded-xl bg-[#141619] border border-[#26292E] shadow-2xl p-1.5 flex flex-col gap-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleMenuNewChat}
                  className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[12.5px] text-zinc-100 hover:bg-[#22262C] transition-colors cursor-pointer text-left"
                >
                  <MessageSquarePlus size={14} className="text-[#10B981] shrink-0" />
                  <span className="flex-1">
                    {activeTab === 'projects' && selectedProject
                      ? `在「${selectedProject.name}」新建单聊`
                      : '新建对话'}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusMenuOpen(false)
                    setCreatingBot(v => !v)
                    setCreateBotErr(null)
                  }}
                  className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[12.5px] text-zinc-100 hover:bg-[#22262C] transition-colors cursor-pointer text-left"
                >
                  <UserPlus size={14} className="text-zinc-300 shrink-0" />
                  <span className="flex-1">新建助手</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPlusMenuOpen(false)
                    setCreateGroupOpen(true)
                  }}
                  className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[12.5px] text-zinc-100 hover:bg-[#22262C] transition-colors cursor-pointer text-left"
                >
                  <Users size={14} className="text-zinc-300 shrink-0" />
                  <span className="flex-1">新建群聊</span>
                </button>

                <div className="my-1 border-t border-[#26292E]" />

                <div className="px-2.5 py-1 flex items-center justify-between text-[11px] text-zinc-500">
                  <span>添加项目</span>
                  <span className="text-zinc-400">{platformLabel}</span>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { void handleBrowseFolder() }}
                  className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[12.5px] text-zinc-100 bg-[#22262C]/60 hover:bg-[#2A2F37] transition-colors cursor-pointer text-left"
                >
                  <Folder size={14} className="text-zinc-400 shrink-0" />
                  <span className="flex-1">浏览文件夹...</span>
                  <CornerDownLeft size={12} className="text-zinc-500 shrink-0" />
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setPlusMenuOpen(false); setCloneProjectOpen(true) }}
                  className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[12.5px] text-zinc-200 hover:bg-[#22262C] transition-colors cursor-pointer text-left"
                >
                  <Globe size={14} className="text-zinc-400 shrink-0" />
                  <span className="flex-1">从 URL 克隆...</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setPlusMenuOpen(false); setCreateProjectOpen(true) }}
                  className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[12.5px] text-zinc-200 hover:bg-[#22262C] transition-colors cursor-pointer text-left"
                >
                  <Plus size={14} className="text-zinc-400 shrink-0" />
                  <span className="flex-1">创建新项目...</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            title="收起消息栏"
            aria-label="收起消息栏"
            onClick={() => onCollapse?.()}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#161616] transition-colors cursor-pointer"
          >
            <PanelLeftClose size={15} />
          </button>
        </div>
      </div>

      {/* 2. 搜索框 */}
      <div className="px-3 pt-2.5 pb-1.5 shrink-0">
        <div
          data-sidebar-search="true"
          className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-[#161616] border border-[#262626] focus-within:border-[#10B981]/50 transition-colors"
        >
          <Search size={13.5} className="text-zinc-500 shrink-0" />
          <input
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="搜索消息、助手或项目…"
            className="flex-1 min-w-0 bg-transparent text-[12px] text-zinc-100 placeholder:text-zinc-500 outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setSearchQuery('')}
              className="text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer shrink-0"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* 3. 固定 3 项主 Tab（Flow: 全部|私信|事项；Studio: 全部|私信|项目；动态圆角矩形滑块平移） */}
      <div className="px-3 py-1.5 border-b border-[#262626]/60 shrink-0 flex items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="消息视图切换"
          data-sidebar-tabs="true"
          data-flow-tabs={workspaceMode === 'flow' ? 'true' : undefined}
          ref={primaryTabsRef}
          className="relative inline-flex items-center gap-1 p-0.5 rounded-xl bg-[#111114] border border-[#222228]"
        >
          {primaryRect.ready && (
            <span
              aria-hidden="true"
              data-tab-indicator="true"
              style={{
                width: primaryRect.width,
                transform: `translate3d(${primaryRect.left}px, 0, 0)`,
                transition: primaryRect.animate
                  ? 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease'
                  : 'none',
              }}
              className="absolute top-0.5 bottom-0.5 left-0 rounded-lg bg-[#22222A] border border-[#34343F] pointer-events-none shadow-sm"
            />
          )}
          {(workspaceMode === 'flow' ? FLOW_TABS : PRIMARY_TABS).map(tab => {
            const selected = workspaceMode === 'flow' ? flowTab === tab.id : activeTab === tab.id
            return (
              <button
                key={tab.id}
                ref={el => { primaryBtnRefs.current[tab.id] = el }}
                type="button"
                role="tab"
                aria-selected={selected}
                data-primary-tab={tab.id}
                onClick={() => {
                  if (workspaceMode === 'flow') {
                    handleSelectFlowTab(tab.id as FlowTab)
                  } else {
                    handleSelectPrimaryTab(tab.id as PrimaryTab)
                  }
                }}
                className={`relative z-10 px-3 py-1 rounded-lg text-[12px] font-medium whitespace-nowrap transition-colors duration-200 cursor-pointer ${
                  selected ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            )
          })}
        </div>

        {workspaceMode === 'studio' && activeTab === 'projects' && projects.length > 0 && !selectedProject && (
          <span className="text-[11px] text-zinc-500 shrink-0">
            {projects.length} 个项目
          </span>
        )}
        {workspaceMode === 'flow' && flowTab === 'tasks' && (
          <button
            type="button"
            onClick={() => setActiveView('note')}
            className="text-[11px] text-[#10B981] hover:underline shrink-0 cursor-pointer"
          >
            定时任务 ↗
          </button>
        )}
      </div>

      {/* 4. 二级子栏：Studio 切入「项目」时平滑展开（子分类滑块 / 项目详情面包屑） */}
      <div className="relative shrink-0" ref={projectMenuRef}>
        <div
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            workspaceMode === 'studio' && activeTab === 'projects'
              ? 'grid-rows-[1fr] opacity-100'
              : 'grid-rows-[0fr] opacity-0 pointer-events-none'
          }`}
        >
          <div className="overflow-hidden">
            <div className="px-3 py-1.5 border-b border-[#262626]/60 bg-[#0D0D10]">
              {!selectedProject ? (
                <div className="flex items-center justify-between gap-2">
                  <div
                    role="tablist"
                    aria-label="项目分类视图"
                    data-project-subtabs="true"
                    ref={subTabsRef}
                    className="relative inline-flex items-center gap-0.5"
                  >
                    {subRect.ready && (
                      <span
                        aria-hidden="true"
                        data-subtab-indicator="true"
                        style={{
                          width: subRect.width,
                          transform: `translate3d(${subRect.left}px, 0, 0)`,
                          transition: subRect.animate
                            ? 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), width 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease'
                            : 'none',
                        }}
                        className="absolute top-0 bottom-0 left-0 rounded-md bg-[#1B1B22] border border-[#2C2C36] pointer-events-none"
                      />
                    )}
                    {PROJECT_SUB_TABS.map(st => {
                      const selected = projectSubTab === st.id
                      return (
                        <button
                          key={st.id}
                          ref={el => { subBtnRefs.current[st.id] = el }}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          data-project-subtab={st.id}
                          onClick={() => handleSelectProjectSubTab(st.id)}
                          className={`relative z-10 px-2 py-1 rounded-md text-[11.5px] font-medium whitespace-nowrap transition-colors duration-200 cursor-pointer ${
                            selected ? 'text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
                          }`}
                        >
                          {st.label}
                        </button>
                      )
                    })}
                  </div>

                  <button
                    type="button"
                    title="添加项目"
                    aria-label="添加项目"
                    onClick={() => {
                      setProjectMenuOpen(v => !v)
                      setPlusMenuOpen(false)
                      setProjErr(null)
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#141418] border border-[#262626] hover:border-zinc-500 text-[11px] text-zinc-300 hover:text-zinc-100 shrink-0 transition-colors cursor-pointer"
                  >
                    <Plus size={11} />
                    <span>项目</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      data-project-back="true"
                      onClick={handleBackToProjectList}
                      className="inline-flex items-center gap-0.5 text-[11.5px] text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer shrink-0"
                    >
                      <ChevronLeft size={13} />
                      <span>返回</span>
                    </button>

                    <div className="flex items-center gap-1.5 min-w-0 flex-1 justify-center">
                      {selectedProject.workspace_path && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] shrink-0" />
                      )}
                      <span className="text-[12px] font-medium text-zinc-100 truncate">
                        {selectedProject.name}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPickingProjectBot(v => !v)}
                        className="px-1.5 py-0.5 rounded text-zinc-300 hover:text-[#10B981] hover:bg-[#1C1C20] transition-colors cursor-pointer"
                      >
                        +单聊
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateGroupOpen(true)}
                        className="px-1.5 py-0.5 rounded text-zinc-300 hover:text-[#10B981] hover:bg-[#1C1C20] transition-colors cursor-pointer"
                      >
                        +群聊
                      </button>
                      {selectedProject.id !== DEFAULT_PROJECT_ID && (
                        <button
                          type="button"
                          title="删除项目"
                          onClick={() => { void handleDeleteSelectedProject() }}
                          className="p-0.5 rounded text-zinc-500 hover:text-[#EF4444] hover:bg-[#1C1C20] transition-colors cursor-pointer"
                        >
                          <Trash2 size={11.5} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div
                    className="text-[10.5px] font-mono text-zinc-500 truncate px-0.5"
                    title={selectedProject.workspace_path || '未绑定本地目录'}
                  >
                    {selectedProject.workspace_path || '未绑定本地目录'}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 挂在 overflow-hidden 外层，确保下拉菜单不被裁剪 */}
        {workspaceMode === 'studio' && activeTab === 'projects' && !selectedProject && projectMenuOpen && (
          <div
            role="menu"
            aria-label="添加项目"
            className="absolute right-3 top-9 z-40 w-[220px] rounded-xl bg-[#141619] border border-[#26292E] shadow-2xl p-1.5 flex flex-col gap-0.5"
          >
            <div className="px-2.5 py-1 flex items-center justify-between text-[11px] text-zinc-500">
              <span>添加项目</span>
              <span className="text-zinc-400">{platformLabel}</span>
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
              onClick={() => { setProjectMenuOpen(false); setCloneProjectOpen(true) }}
              className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[12.5px] text-zinc-200 hover:bg-[#22262C] transition-colors cursor-pointer text-left"
            >
              <Globe size={14} className="text-zinc-400 shrink-0" />
              <span className="flex-1">从 URL 克隆...</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => { setProjectMenuOpen(false); setCreateProjectOpen(true) }}
              className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[12.5px] text-zinc-200 hover:bg-[#22262C] transition-colors cursor-pointer text-left"
            >
              <Plus size={14} className="text-zinc-400 shrink-0" />
              <span className="flex-1">创建新项目...</span>
            </button>
          </div>
        )}
      </div>

      {/* 状态提示 & 表单浮层区（项目选择器 / 新建助手） */}
      {(pickingFolder || projErr || (workspaceMode === 'studio' && activeTab === 'projects' && selectedProject && pickingProjectBot) || creatingBot) && (
        <div className="px-3 pt-1.5 shrink-0 flex flex-col gap-1.5">
          {pickingFolder && (
            <div className="px-1 text-[11px] text-[#10B981]">正在打开系统文件夹选择器…</div>
          )}
          {projErr && (
            <div className="px-1 text-[11px] text-[#EF4444]">{projErr}</div>
          )}

          {workspaceMode === 'studio' && activeTab === 'projects' && selectedProject && pickingProjectBot && (
            <div className="p-2 rounded-xl bg-[#161616] border border-[#262626] flex flex-col gap-1">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] text-zinc-400">
                  在「{selectedProject.name}」新建单聊
                </span>
                <button
                  type="button"
                  onClick={() => setPickingProjectBot(false)}
                  className="text-zinc-500 hover:text-zinc-300 cursor-pointer"
                >
                  <X size={12} />
                </button>
              </div>
              {selectedProjectBots.map(b => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => handleStartProjectSingle(b.id, selectedProject.id)}
                  className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-[#202026] text-left transition-colors cursor-pointer"
                >
                  <BotAvatar color={b.theme_color} size={18} />
                  <span className="text-[12px] text-zinc-100 truncate flex-1">{b.name}</span>
                  <span className="text-[10.5px] text-zinc-500 truncate max-w-[78px]">{b.role}</span>
                </button>
              ))}
            </div>
          )}

          {creatingBot && (
            <form
              onSubmit={handleCreateBotSubmit}
              className="p-2.5 rounded-xl bg-[#161616] border border-[#262626] flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between text-[11.5px] text-zinc-300 font-medium">
                <span>新建助手</span>
                <button
                  type="button"
                  onClick={() => setCreatingBot(false)}
                  className="text-zinc-500 hover:text-zinc-300 cursor-pointer"
                >
                  <X size={12} />
                </button>
              </div>
              <input
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder="助手名称（如 汇总）"
                autoFocus
                className="w-full text-[12px] px-2.5 py-1.5 rounded-lg bg-[#0A0A0A] border border-[#262626] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
              />
              <input
                value={newRole}
                onChange={e => setNewRole(e.target.value)}
                placeholder="角色定位（可选）"
                className="w-full text-[11.5px] px-2.5 py-1 rounded-lg bg-[#0A0A0A] border border-[#262626] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
              />
              <select
                value={newCliAgent}
                onChange={e => setNewCliAgent(e.target.value)}
                aria-label="选择运行引擎"
                className="w-full text-[11.5px] px-2 py-1 rounded-lg bg-[#0A0A0A] border border-[#262626] text-zinc-200 outline-none focus:border-[#10B981]/60"
              >
                <option value="">API 引擎（按量 / Vault 密钥）</option>
                {localAgents.map(a => (
                  <option key={a.id} value={a.id}>本地订阅直连：{a.name}（{a.command}）</option>
                ))}
              </select>
              {!newCliAgent && (
                <select
                  value={newProvider}
                  onChange={e => setNewProvider(e.target.value as BotProvider)}
                  aria-label="绑定模型厂商"
                  className="w-full text-[11.5px] px-2 py-1 rounded-lg bg-[#0A0A0A] border border-[#262626] text-zinc-200 outline-none focus:border-[#10B981]/60"
                >
                  {PROVIDER_OPTIONS.map(opt => (
                    <option key={opt.id} value={opt.id}>{opt.label}</option>
                  ))}
                </select>
              )}
              <div className="flex items-center justify-between pt-0.5">
                <div className="flex items-center gap-1.5">
                  {NEW_BOT_COLORS.map(c => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewColor(c)}
                      style={{ backgroundColor: c, borderColor: newColor === c ? '#fff' : 'transparent' }}
                      className="w-3.5 h-3.5 rounded-full border cursor-pointer"
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCreatingBot(false)}
                    className="text-[11px] px-2 py-0.5 rounded text-zinc-500 hover:text-zinc-300 cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={!newName.trim() || submittingBot}
                    className="text-[11px] px-2.5 py-0.5 rounded-md bg-[#10B981] text-[#0A0A0A] font-medium disabled:opacity-40 cursor-pointer"
                  >
                    {submittingBot ? '创建中…' : '创建'}
                  </button>
                </div>
              </div>
              {createBotErr && <div className="text-[11px] text-[#EF4444]">{createBotErr}</div>}
            </form>
          )}
        </div>
      )}

      {/* 5. 可切换页面内容流（支持左右方向滑入动画） */}
      <div
        data-stream-list="true"
        className="flex-1 min-h-0 overflow-x-hidden overflow-y-auto overscroll-y-contain px-2.5 pb-3 pt-1"
      >
        <div key={pageKey} className={`flex flex-col gap-1 ${pageAnimClass}`}>
          {isProjectRootList ? (
            projectCards.length === 0 ? (
              searchQuery.trim() ? (
                <div className="mt-6 px-3 py-5 rounded-xl bg-[#141416] border border-[#222226] text-center flex flex-col items-center gap-2">
                  <span className="text-[12.5px] text-zinc-400">未找到匹配的项目</span>
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="text-[11.5px] text-[#10B981] hover:underline cursor-pointer"
                  >
                    清空搜索
                  </button>
                </div>
              ) : (
                <div className="mt-6 px-3.5 py-5 rounded-xl bg-[#141416] border border-[#242429] text-center flex flex-col items-center gap-2">
                  <span className="text-[13px] font-medium text-zinc-200">还没有项目工作区</span>
                  <span className="text-[11.5px] text-zinc-500">点击右上角 + 项目，选择本地目录或从 URL 克隆</span>
                </div>
              )
            ) : (
              projectCards.map(card => {
                const { project } = card
                const isActiveProj =
                  (chatMode === 'single' && activeProjectId === project.id)
                  || (chatMode === 'group' && groups.some(g => g.id === activeGroupId && (g.project_id || DEFAULT_PROJECT_ID) === project.id))
                return (
                  <button
                    key={project.id}
                    type="button"
                    data-project-card={project.id}
                    onClick={() => handleEnterProject(project.id)}
                    className={`w-full rounded-xl px-2.5 py-2.5 flex items-center gap-2.5 cursor-pointer transition-colors border text-left ${
                      isActiveProj
                        ? 'bg-[#161616] border-[#262626] text-zinc-100'
                        : 'border-transparent hover:bg-[#141416] text-zinc-300'
                    }`}
                  >
                    <div className="relative w-[34px] h-[34px] rounded-xl bg-[#161616] border border-[#262626] flex items-center justify-center shrink-0">
                      {project.workspace_path ? (
                        <FolderOpen size={15} className="text-[#10B981]" />
                      ) : (
                        <Folder size={15} className="text-zinc-400" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-medium text-zinc-100 truncate">
                          {project.name}
                        </span>
                        <div className="flex items-center gap-1 shrink-0 text-[10.5px] text-zinc-500">
                          <span>{card.groupCount} 群 · {card.chatCount} 聊</span>
                          {card.timeIso && <span>· {formatCompactTime(card.timeIso)}</span>}
                          <ChevronRight size={12} className="text-zinc-500" />
                        </div>
                      </div>
                      <div className="text-[12px] text-zinc-400 truncate mt-0.5">
                        {card.preview}
                      </div>
                    </div>
                  </button>
                )
              })
            )
          ) : streamEntries.length === 0 && !(workspaceMode === 'flow' && flowTab === 'all' && studioCrossSpaceAlerts.length > 0) ? (
            searchQuery.trim() ? (
              <div className="mt-6 px-3 py-5 rounded-xl bg-[#141416] border border-[#222226] text-center flex flex-col items-center gap-2">
                <span className="text-[12.5px] text-zinc-400">未找到匹配的对话或助手</span>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-[11.5px] text-[#10B981] hover:underline cursor-pointer"
                >
                  清空搜索
                </button>
              </div>
            ) : workspaceMode === 'studio' && activeTab === 'projects' && selectedProject ? (
              <div className="mt-4 px-3.5 py-5 rounded-xl bg-[#141416] border border-[#242429] flex flex-col items-center text-center gap-2.5">
                <span className="text-[13px] font-medium text-zinc-200">
                  「{selectedProject.name}」还没有对话
                </span>
                <span className="text-[11.5px] text-zinc-500">
                  在当前项目下开启专属单聊或群聊，上下文会与个人主聊天自动隔离
                </span>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPickingProjectBot(true)}
                    className="px-2.5 py-1 rounded-lg bg-[#10B981]/15 border border-[#10B981]/35 text-[11.5px] text-[#10B981] hover:bg-[#10B981]/25 transition-colors cursor-pointer"
                  >
                    选助手开始单聊
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateGroupOpen(true)}
                    className="px-2.5 py-1 rounded-lg bg-[#1C1C20] border border-[#2A2A32] text-[11.5px] text-zinc-200 hover:border-zinc-500 transition-colors cursor-pointer"
                  >
                    建项目群聊
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-6 px-3 py-5 text-center text-[12px] text-zinc-500">
                {workspaceMode === 'studio' && activeTab === 'projects' && projectSubTab === 'groups'
                  ? '暂无项目群聊，可进入具体项目或点击右上角 + 创建群聊'
                  : workspaceMode === 'studio' && activeTab === 'projects' && projectSubTab === 'chats'
                    ? '暂无项目单聊，进入具体项目后可开启隔离单聊'
                    : workspaceMode === 'flow' && flowTab === 'tasks'
                      ? '暂无轻量事项会话，可在随行对话中让助手派活或新建定时任务'
                      : '暂无消息，点击右上角 + 开始对话'}
              </div>
            )
          ) : (
            <>
              {workspaceMode === 'flow' && flowTab === 'all' && studioCrossSpaceAlerts.map(alert => (
                <button
                  key={`cross:${alert.id}`}
                  type="button"
                  data-studio-cross-space-tag="true"
                  onClick={() => {
                    if (alert.project_id) enterStudioForProject(alert.project_id)
                    if (alert.group_id) {
                      openGroupChat(alert.group_id)
                    } else {
                      openSingleChat(alert.bot_id ?? undefined, alert.session_id ?? undefined, alert.project_id ?? null)
                    }
                    setActiveView('chat')
                  }}
                  className="w-full rounded-xl px-2.5 py-2 flex items-start gap-2 bg-[#1B160B] hover:bg-[#241D0E] border border-[#F59E0B]/40 text-left transition-colors cursor-pointer mb-1"
                >
                  <span className="mt-1 w-2 h-2 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 shrink-0">
                        [Studio · {alert.project_name || alert.project_id}]
                      </span>
                      <span className="text-[11px] text-[#FCD34D] truncate">{alert.title}</span>
                    </div>
                    {alert.body && (
                      <div className="text-[11px] text-zinc-400 truncate mt-0.5">{alert.body}</div>
                    )}
                  </div>
                </button>
              ))}
              {streamEntries.map(renderStreamEntry)}
            </>
          )}
          {workspaceMode === 'studio' && activeTab === 'projects' && selectedProject && (
            <div data-studio-left-assets="true" className="mt-2 pt-2 border-t border-[#222228] flex flex-col gap-2">
              {/* 项目专属群聊快捷入口 */}
              <div data-studio-project-groups="true" className="rounded-xl bg-[#111216] border border-[#23252C] p-2 flex flex-col gap-1">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-medium text-zinc-400">
                    项目群聊（{groups.filter(g => g.project_id === selectedProject.id).length}）
                  </span>
                  <button
                    type="button"
                    data-studio-new-group="true"
                    onClick={() => setCreateGroupOpen(true)}
                    className="text-[10.5px] text-cyan-300 hover:text-cyan-200 cursor-pointer"
                  >
                    + 新建项目群聊
                  </button>
                </div>
                {groups.filter(g => g.project_id === selectedProject.id).slice(0, 4).map(g => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => { openGroupChat(g.id); setActiveView('chat') }}
                    className={`w-full px-2 py-1 rounded-lg flex items-center gap-1.5 text-left text-[11.5px] cursor-pointer transition-colors ${
                      chatMode === 'group' && activeGroupId === g.id
                        ? 'bg-cyan-500/15 text-cyan-200'
                        : 'text-zinc-300 hover:bg-[#191B20]'
                    }`}
                  >
                    <Hash size={11.5} className="text-cyan-400 shrink-0" />
                    <span className="truncate flex-1">{g.name}</span>
                  </button>
                ))}
              </div>

              {/* 项目专属 Bot 列表（与个人 Flow 空间物理隔离） */}
              <div data-studio-project-bots="true" className="rounded-xl bg-[#111216] border border-[#23252C] p-2 flex flex-col gap-1">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-medium text-zinc-400">
                    项目专属 Bot（{selectedProjectBots.length}）
                  </span>
                  <button
                    type="button"
                    data-studio-new-bot="true"
                    onClick={() => setCreatingBot(true)}
                    className="text-[10.5px] text-[#10B981] hover:text-[#34D399] cursor-pointer"
                  >
                    + 新建项目 Bot
                  </button>
                </div>
                {selectedProjectBots.length === 0 ? (
                  <div className="px-1.5 py-1 text-[10.5px] text-zinc-500">
                    进入右侧启动卡自动预置 PM，或点击右上角 + 新建
                  </div>
                ) : (
                  selectedProjectBots.map(b => (
                    <button
                      key={b.id}
                      type="button"
                      data-studio-project-bot={b.id}
                      onClick={() => handleStartProjectSingle(b.id, selectedProject.id)}
                      className={`w-full px-2 py-1 rounded-lg flex items-center gap-2 text-left text-[11.5px] cursor-pointer transition-colors ${
                        chatMode === 'single' && selectedBotId === b.id && activeProjectId === selectedProject.id
                          ? 'bg-[#10B981]/15 text-[#6EE7B7]'
                          : 'text-zinc-300 hover:bg-[#191B20]'
                      }`}
                    >
                      <BotAvatar color={b.theme_color} size={16} />
                      <span className="truncate flex-1">{b.name}</span>
                      {(b.is_leader || b.id === 'pm') && (
                        <span className="px-1 rounded bg-cyan-500/15 text-cyan-300 text-[9.5px] font-mono shrink-0">
                          PM
                        </span>
                      )}
                    </button>
                  ))
                )}
              </div>

              {/* 项目工作区目录树（支持点击预览与 @引用） */}
              <div data-studio-file-tree="true" className="rounded-xl bg-[#111216] border border-[#23252C] p-2 flex flex-col gap-1">
                <div className="flex items-center justify-between px-1">
                  <button
                    type="button"
                    onClick={() => setTreeExpandedOpen(v => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
                  >
                    {treeExpandedOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                    <span>项目目录树</span>
                  </button>
                  <button
                    type="button"
                    title="刷新目录树"
                    onClick={reloadSelectedProjectTree}
                    className="p-0.5 text-zinc-500 hover:text-zinc-200 cursor-pointer"
                  >
                    <RefreshCw size={10.5} className={projectTreeLoading ? 'animate-spin text-cyan-400' : ''} />
                  </button>
                </div>
                {treeExpandedOpen && (
                  <div className="max-h-56 overflow-y-auto flex flex-col gap-0.5 [&::-webkit-scrollbar]:hidden">
                    {!selectedProject.workspace_path ? (
                      <div className="px-1.5 py-1 text-[10.5px] text-zinc-500">未绑定本地目录</div>
                    ) : projectTree.length === 0 ? (
                      <div className="px-1.5 py-1 text-[10.5px] text-zinc-500">
                        {projectTreeLoading ? '正在扫描目录…' : '目录为空'}
                      </div>
                    ) : (
                      renderStudioTreeNodes(projectTree)
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 底部引擎切换区：P1 双空间 / P0 经典 */}
      <div className="px-3 py-2 border-t border-[#262626] bg-[#121214] shrink-0">
        <div
          data-p1-engine-switcher="true"
          role="group"
          aria-label="聊天入口切换"
          className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#0A0A0A] border border-[#262626]"
        >
          <button
            type="button"
            data-engine-btn="p1"
            aria-pressed={p1WorkspaceEnabled}
            onClick={() => { setP1WorkspaceEnabled(true); setActiveView('chat') }}
            className={`py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              p1WorkspaceEnabled
                ? 'bg-[#262626] text-[#6EE7B7] border border-[#10B981]/30'
                : 'text-zinc-500 hover:text-zinc-200 border border-transparent'
            }`}
          >
            P1 双空间
          </button>
          <button
            type="button"
            data-engine-btn="p0"
            aria-pressed={!p1WorkspaceEnabled}
            onClick={() => { setP1WorkspaceEnabled(false); setActiveView('chat') }}
            className={`py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              !p1WorkspaceEnabled
                ? 'bg-[#262626] text-zinc-100 border border-[#3A3A44]'
                : 'text-zinc-500 hover:text-zinc-200 border border-transparent'
            }`}
          >
            P0 经典
          </button>
        </div>
      </div>

      {/* 弹窗挂载：新建群聊 / 编辑群成员 / 新建项目 / 克隆项目 */}
      <GroupModal
        open={createGroupOpen}
        mode="create"
        projectId={workspaceMode === 'studio' && activeTab === 'projects' && selectedProject ? selectedProject.id : null}
        onClose={() => setCreateGroupOpen(false)}
        onSubmit={async ({ name, memberIds, leaderId }) => {
          const targetProjectId = selectedProject?.id ?? DEFAULT_PROJECT_ID
          await createGroup(name, memberIds, targetProjectId, leaderId)
          setActiveView('chat')
        }}
      />

      <GroupModal
        open={!!editingGroup}
        mode="edit"
        projectId={editingGroup?.project_id ?? null}
        initialName={editingGroup?.name ?? ''}
        initialMemberIds={editingGroup?.member_ids ?? []}
        initialLeaderId={editingGroup?.leader_id ?? null}
        onClose={() => setEditingGroup(null)}
        onSubmit={async ({ name, memberIds, leaderId }) => {
          if (!editingGroup) return
          await updateGroup(editingGroup.id, { name, member_ids: memberIds, leader_id: leaderId })
        }}
      />

      <CreateProjectModal
        open={createProjectOpen}
        onClose={() => setCreateProjectOpen(false)}
        onCreated={proj => {
          void loadProjects()
          handleEnterProject(proj.id)
        }}
      />

      <CloneProjectModal
        open={cloneProjectOpen}
        onClose={() => setCloneProjectOpen(false)}
        onCreated={proj => {
          void loadProjects()
          handleEnterProject(proj.id)
        }}
      />

      <DeleteSessionWorktreeModal
        open={!!pendingDeleteSession}
        sessionTitle={pendingDeleteSession?.title ?? ''}
        worktreeBranch={pendingDeleteSession?.worktree_branch ?? null}
        worktreePath={pendingDeleteSession?.worktree_path ?? ''}
        submitting={deletingSession}
        error={deleteSessionErr}
        onClose={() => { if (!deletingSession) setPendingDeleteSession(null) }}
        onConfirm={delWt => { void handleConfirmDeleteSession(delWt) }}
      />
    </aside>
  )
}
