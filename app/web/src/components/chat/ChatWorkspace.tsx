import { useEffect, useRef, useState } from 'react'
import { GitBranch, PanelRightOpen, Target, X } from 'lucide-react'
import { DotAvatar, TopBar, sortGlobalIslandItems, type GlobalIslandBucket, type GlobalIslandSessionItem } from './StatusIsland'
import { MessageStream } from './MessageStream'
import { ChatComposer } from './ChatComposer'
import { WelcomeEmptyState } from './WelcomeEmptyState'
import { ForkSessionModal, RollbackSessionModal } from './SessionOpsModals'
import { GoalSpecPanel } from './GoalSpecPanel'
import { SplitRightPaneView } from './SplitRightPaneView'
import { StudioLaunchCard } from './StudioLaunchCard'
import { GroupModal } from '../GroupModal'
import type { TeamBot } from './chatData'
import { useChatStreamStore, DEFAULT_BOT_ID, estimateLocalContextMetrics, type StreamPhase } from '../../stores/chatStreamStore'
import { useBotStore, toTeamBot } from '../../stores/botStore'
import { selectTopInProgress, selectTopNeedsYou, useInboxStore } from '../../stores/inboxStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useStore } from '../../store'
import {
  confirmGoalApi,
  createGoalApi,
  fetchGoals,
  fetchLocalAgents,
  fetchPluginsOverview,
  fetchProjectFiles,
  postModelFeedback,
  syncGoalFromChatApi,
  updateGoalApi,
  type ProjectFileNode,
} from '../../api/skybotApi'
import type {
  GoalPatchPayload,
  GoalRecord,
  InboxItemRecord,
  LiveMessage,
  LocalAgentItem,
  RecommendedModelItem,
  SessionRollbackScope,
  SkillRecord,
} from '../../types/api'

const EMPTY_MESSAGES: LiveMessage[] = []

const FALLBACK_BOT: TeamBot = {
  id: DEFAULT_BOT_ID,
  name: DEFAULT_BOT_ID,
  role: '个人助手',
  baseRole: '个人助手',
  color: '#10B981',
  isLeader: false,
  status: 'online',
}

export interface ChatWorkspaceProps {
  onOpenRightDrawer: (tab: 'bot' | 'files', botId?: string) => void
}

export function ChatWorkspace({ onOpenRightDrawer }: ChatWorkspaceProps) {
  const [showTrace, setShowTrace] = useState(true)
  const [showHandoff, setShowHandoff] = useState(true)
  const [editMembersOpen, setEditMembersOpen] = useState(false)
  const [goalsList, setGoalsList] = useState<GoalRecord[]>([])
  const [activeGoal, setActiveGoal] = useState<GoalRecord | null>(null)
  const [goalPanelCollapsed, setGoalPanelCollapsed] = useState(false)
  const [goalBusy, setGoalBusy] = useState(false)
  const prevSingleRunningRef = useRef(false)
  const lastSyncedGoalMsgIdRef = useRef<string | null>(null)

  const bots = useBotStore(s => s.bots)
  const projectBotsByProject = useBotStore(s => s.projectBotsByProject)
  const loadBots = useBotStore(s => s.loadBots)
  const loadProjectBots = useBotStore(s => s.loadProjectBots)

  const selectedBotId = useChatStreamStore(s => s.selectedBotId)
  const activeSessionId = useChatStreamStore(s => s.activeSessionId)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const projects = useChatStreamStore(s => s.projects)
  const sessions = useChatStreamStore(s => s.sessions)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const isGroup = chatMode === 'group'

  // 单聊状态
  const singlePhase = useChatStreamStore(s => s.phase[selectedBotId] ?? 'idle')
  const singleToolDetail = useChatStreamStore(s => s.toolDetail[selectedBotId] ?? '')
  const singleMessages = useChatStreamStore(s => s.messages[activeSessionId] ?? EMPTY_MESSAGES)
  const singleRunning = useChatStreamStore(s => !!s.controllers[selectedBotId])
  const allControllers = useChatStreamStore(s => s.controllers)
  const allPhases = useChatStreamStore(s => s.phase)
  const activeSessionByRun = useChatStreamStore(s => s.activeSessionByRun)
  const contextUsageBySession = useChatStreamStore(s => s.contextUsageBySession)
  const compactingBySession = useChatStreamStore(s => s.compactingBySession)
  const compactSession = useChatStreamStore(s => s.compactSession)

  // P2 群聊状态
  const groups = useChatStreamStore(s => s.groups)
  const activeGroupId = useChatStreamStore(s => s.activeGroupId)
  const groupMessages = useChatStreamStore(s => s.groupMessages[activeGroupId] ?? EMPTY_MESSAGES)
  const groupPhase = useChatStreamStore(s => s.groupPhase)
  const groupActiveBotId = useChatStreamStore(s => s.groupActiveBotId)
  const groupToolDetail = useChatStreamStore(s => s.groupToolDetail)
  const groupRelayChain = useChatStreamStore(s => s.groupRelayChain)
  const groupRunning = useChatStreamStore(s => !!s.groupController)

  const models = useChatStreamStore(s => s.models)
  const globalApiModels = useChatStreamStore(s => s.globalApiModels)
  const loadGlobalModels = useChatStreamStore(s => s.loadGlobalModels)
  const botProvider = useChatStreamStore(s => s.botProviderByBot[selectedBotId] ?? 'any')
  const providerUnconfigured = useChatStreamStore(s => s.providerUnconfiguredByBot[selectedBotId] ?? false)
  const selectedModel = useChatStreamStore(s => s.selectedModel)
  const setSelectedModel = useChatStreamStore(s => s.setSelectedModel)
  const sessionOverride = useChatStreamStore(s => s.sessionOverrideBySession[activeSessionId])
  const setSessionOverride = useChatStreamStore(s => s.setSessionOverride)
  const resetSessionOverride = useChatStreamStore(s => s.resetSessionOverride)
  const modelsLoading = useChatStreamStore(s => s.modelsLoading)
  const modelsError = useChatStreamStore(s => s.modelsError)
  const loadModels = useChatStreamStore(s => s.loadModels)
  const loadProjects = useChatStreamStore(s => s.loadProjects)
  const loadSessions = useChatStreamStore(s => s.loadSessions)
  const loadGroups = useChatStreamStore(s => s.loadGroups)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const createNewSession = useChatStreamStore(s => s.createNewSession)
  const updateGroup = useChatStreamStore(s => s.updateGroup)
  const clearGroupMessages = useChatStreamStore(s => s.clearGroupMessages)
  const sendMessage = useChatStreamStore(s => s.sendMessage)
  const stopStream = useChatStreamStore(s => s.stopStream)
  const retryLastError = useChatStreamStore(s => s.retryLastError)
  const sessionQueueState = useChatStreamStore(s => s.queuesBySession[activeSessionId])
  const enqueueMessage = useChatStreamStore(s => s.enqueueMessage)
  const steerQueueItem = useChatStreamStore(s => s.steerQueueItem)
  const jumpQueueItem = useChatStreamStore(s => s.jumpQueueItem)
  const recallQueueItem = useChatStreamStore(s => s.recallQueueItem)
  const moveQueueItem = useChatStreamStore(s => s.moveQueueItem)
  const resumeQueue = useChatStreamStore(s => s.resumeQueue)
  const discardQueue = useChatStreamStore(s => s.discardQueue)
  const worktreesByProject = useChatStreamStore(s => s.worktreesByProject)
  const worktreeChoiceBySession = useChatStreamStore(s => s.worktreeChoiceBySession)
  const loadProjectWorktrees = useChatStreamStore(s => s.loadProjectWorktrees)
  const setSessionWorktreeChoice = useChatStreamStore(s => s.setSessionWorktreeChoice)
  const forkSession = useChatStreamStore(s => s.forkSession)
  const rollbackSession = useChatStreamStore(s => s.rollbackSession)
  const rerunFromMessage = useChatStreamStore(s => s.rerunFromMessage)

  const [forkTarget, setForkTarget] = useState<{ index: number; msg: LiveMessage } | null>(null)
  const [forkBusy, setForkBusy] = useState(false)
  const [forkErr, setForkErr] = useState<string | null>(null)
  const [rollbackTarget, setRollbackTarget] = useState<{ index: number; msg: LiveMessage } | null>(null)
  const [rollbackBusy, setRollbackBusy] = useState(false)
  const [rollbackErr, setRollbackErr] = useState<string | null>(null)
  const permissionMode = useChatStreamStore(s => s.permissionMode)
  const setPermissionMode = useChatStreamStore(s => s.setPermissionMode)
  const resolveApproval = useChatStreamStore(s => s.resolveApproval)
  const resolvingProposalIds = useChatStreamStore(s => s.resolvingProposalIds)
  const resolveBotProposal = useChatStreamStore(s => s.resolveBotProposal)
  const sendGroupMessage = useChatStreamStore(s => s.sendGroupMessage)
  const stopGroupStream = useChatStreamStore(s => s.stopGroupStream)
  const openGroupChat = useChatStreamStore(s => s.openGroupChat)

  const [localAgents, setLocalAgents] = useState<LocalAgentItem[]>([])
  const [defaultCliAgent, setDefaultCliAgent] = useState<string | null>(null)
  const [availableSkills, setAvailableSkills] = useState<SkillRecord[]>([])
  const [composerDraft, setComposerDraft] = useState<{ id: number; text: string } | null>(null)
  const [composerAppend, setComposerAppend] = useState<{ id: number; text: string } | null>(null)
  const [projectFiles, setProjectFiles] = useState<string[]>([])
  const draftSeqRef = useRef(0)
  const appendSeqRef = useRef(0)

  const setActiveView = useStore(s => s.setActiveView)
  const openSettings = useStore(s => s.openSettings)
  const showDynamicIsland = useSettingsStore(s => s.showDynamicIsland)
  const openInboxItem = useStore(s => s.openInboxItem)
  const pendingComposerDraft = useStore(s => s.pendingComposerDraft)
  const clearComposerDraft = useStore(s => s.clearComposerDraft)
  const pendingComposerAppend = useStore(s => s.pendingComposerAppend)
  const clearComposerAppend = useStore(s => s.clearComposerAppend)
  const splitLayout = useStore(s => s.splitLayout)
  const setSplitLayout = useStore(s => s.setSplitLayout)
  const toggleSplitScreen = useStore(s => s.toggleSplitScreen)
  const focusSplitPane = useStore(s => s.focusSplitPane)
  const setSplitRightPane = useStore(s => s.setSplitRightPane)
  const workspaceMode = useStore(s => s.workspaceMode)
  const setWorkspaceMode = useStore(s => s.setWorkspaceMode)
  const enterStudioForProject = useStore(s => s.enterStudioForProject)
  const islandTheme = useStore(s => s.islandTheme)
  const studioPermissionLevel = useStore(s => s.studioPermissionLevel)
  const [splitDragging, setSplitDragging] = useState(false)
  const splitContainerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setComposerDraft(null)
  }, [selectedBotId, activeSessionId, chatMode])

  useEffect(() => {
    if (!pendingComposerDraft) return
    draftSeqRef.current += 1
    setComposerDraft({ id: draftSeqRef.current, text: pendingComposerDraft.text })
    clearComposerDraft()
  }, [clearComposerDraft, pendingComposerDraft])

  useEffect(() => {
    if (!pendingComposerAppend) return
    appendSeqRef.current += 1
    setComposerAppend({ id: appendSeqRef.current, text: pendingComposerAppend.text })
    clearComposerAppend()
  }, [clearComposerAppend, pendingComposerAppend])

  const effectiveProjectId = isGroup
    ? (groups.find(g => g.id === activeGroupId)?.project_id ?? activeProjectId)
    : activeProjectId

  useEffect(() => {
    if (workspaceMode !== 'studio' || !effectiveProjectId) {
      setProjectFiles([])
      return
    }
    void loadProjectBots(effectiveProjectId)
    let active = true
    function flattenTree(nodes: ProjectFileNode[], acc: string[] = []): string[] {
      for (const n of nodes) {
        if (acc.length >= 160) break
        if (!n.is_dir) acc.push(n.path)
        else if (n.children?.length) flattenTree(n.children, acc)
      }
      return acc
    }
    void fetchProjectFiles(effectiveProjectId, 4)
      .then(res => {
        if (active) setProjectFiles(flattenTree(res.nodes ?? []))
      })
      .catch(() => {
        if (active) setProjectFiles([])
      })
    return () => { active = false }
  }, [effectiveProjectId, loadProjectBots, workspaceMode])

  useEffect(() => {
    let active = true
    void fetchPluginsOverview(activeProjectId ? { project_id: activeProjectId } : undefined)
      .then(res => {
        if (!active) return
        setAvailableSkills([...(res.meta_skills ?? []), ...(res.skills ?? [])])
      })
      .catch(() => {})
    return () => { active = false }
  }, [activeProjectId])

  useEffect(() => {
    if (!isGroup && activeProjectId) {
      void loadProjectWorktrees(activeProjectId)
    }
  }, [isGroup, activeProjectId, loadProjectWorktrees])
  const inboxItems = useInboxStore(s => s.items)
  const inboxCounts = useInboxStore(s => s.counts)
  const resolvingInboxIds = useInboxStore(s => s.resolvingIds)
  const resolveInboxItem = useInboxStore(s => s.resolveItem)
  const topNeedsYou = selectTopNeedsYou(inboxItems)
  const topInProgress = selectTopInProgress(inboxItems)

  const activeGroup = groups.find(g => g.id === activeGroupId)
  const activeProject = activeProjectId ? projects.find(p => p.id === activeProjectId) : undefined
  const activeSessionMeta = sessions.find(s => s.session_id === activeSessionId)
  const parentSessionMeta = activeSessionMeta?.parent_session_id
    ? sessions.find(s => s.session_id === activeSessionMeta.parent_session_id)
    : undefined
  const projectWorktreeInfo = !isGroup && activeProjectId ? worktreesByProject[activeProjectId] : undefined
  const isTaskSubSession = !isGroup && activeSessionMeta?.session_kind === 'task'
  const dispatchedTasksForSession = isGroup
    ? []
    : inboxItems.filter(
        it => it.kind === 'task' && it.parent_session_id === activeSessionId && it.status !== 'archived',
      )
  const groupProject = activeGroup?.project_id ? projects.find(p => p.id === activeGroup.project_id) : undefined
  const bannerProject = isGroup ? groupProject : activeProject
  const scopedProjectBots = effectiveProjectId ? (projectBotsByProject[effectiveProjectId] ?? []) : []
  const allAvailableBots = [
    ...scopedProjectBots,
    ...bots.filter(b => !scopedProjectBots.some(pb => pb.id === b.id)),
  ]
  const enabledBotRecords = (workspaceMode === 'studio' && scopedProjectBots.length > 0 && isGroup)
    ? scopedProjectBots.filter(b => b.enabled)
    : allAvailableBots.filter(b => b.enabled)
  const groupMemberRecords = activeGroup?.member_ids?.length
    ? activeGroup.member_ids
        .map(mid => allAvailableBots.find(b => b.enabled && b.id === mid))
        .filter((b): b is NonNullable<typeof b> => !!b)
    : enabledBotRecords
  const groupLeaderRecord =
    (activeGroup?.leader_id
      ? groupMemberRecords.find(b => b.id === activeGroup.leader_id)
      : undefined)
    ?? groupMemberRecords.find(b => b.is_leader)
    ?? groupMemberRecords[0]
  const effectiveGroupLeaderId = groupLeaderRecord?.id ?? null

  const groupMembers: TeamBot[] = groupMemberRecords.map(b => ({
    ...toTeamBot(b, groupRunning && groupActiveBotId === b.id),
    isLeader: b.id === effectiveGroupLeaderId,
  }))

  const singleBotRecord =
    (activeProjectId ? scopedProjectBots.find(b => b.id === selectedBotId) : undefined)
    ?? bots.find(b => b.id === selectedBotId)
    ?? (workspaceMode === 'studio' && activeProjectId ? scopedProjectBots[0] : undefined)
    ?? bots[0]
  // 群聊待命时灵动岛常规焦点锁定为当前群主（Leader），运行中自动跟随当前发言 Bot
  const activeGroupBotRecord =
    (groupRunning && groupActiveBotId
      ? allAvailableBots.find(b => b.id === groupActiveBotId)
      : undefined)
    ?? groupLeaderRecord
    ?? singleBotRecord

  const displayBotRecord = isGroup ? activeGroupBotRecord : singleBotRecord
  const running = isGroup ? groupRunning : singleRunning
  const phase = isGroup ? groupPhase : singlePhase
  const toolDetail = isGroup ? groupToolDetail : singleToolDetail
  const messages = isGroup ? groupMessages : singleMessages
  const bot: TeamBot = displayBotRecord ? toTeamBot(displayBotRecord, running) : FALLBACK_BOT
  const lastMessage = messages[messages.length - 1]
  const sentHistory = isGroup
    ? []
    : singleMessages
        .filter(m => m.kind === 'user' && m.text.trim())
        .map(m => m.text)

  // 真实注册 Bot 列表 & 前哨来源 Bot 绑定（用于灵动岛 3D 豆豆眼 IP、Dock 栏与右键菜单）
  const registeredTeamBots: TeamBot[] = enabledBotRecords.map(b =>
    toTeamBot(b, running && displayBotRecord?.id === b.id),
  )
  const isApprovalOutpost = topNeedsYou?.kind === 'approval'
  const isDecisionOutpost =
    (topNeedsYou?.kind === 'decision' || topNeedsYou?.kind === 'action') &&
    (phase === 'idle' || phase === 'error')
  const outpostBotId = (isApprovalOutpost || isDecisionOutpost)
    ? topNeedsYou?.bot_id
    : (phase === 'idle' || phase === 'error')
      ? topInProgress?.bot_id
      : undefined
  const outpostBotRecord = outpostBotId ? allAvailableBots.find(b => b.id === outpostBotId) : undefined
  const avatarBot: TeamBot = outpostBotRecord ? toTeamBot(outpostBotRecord, false) : bot

  // 启动时加载真实 Bot、会话与群聊列表
  useEffect(() => {
    let active = true
    void (async () => {
      const list = await loadBots()
      if (!active) return
      const curBot = useChatStreamStore.getState().selectedBotId
      const resolvedBotId = list.some(b => b.id === curBot)
        ? curBot
        : (list[0]?.id ?? DEFAULT_BOT_ID)
      openSingleChat(resolvedBotId)
      void loadProjects()
      void loadSessions()
      void loadGroups()
      void loadGlobalModels()
      void fetchLocalAgents()
        .then(res => {
          if (!active) return
          setLocalAgents(res.agents)
          setDefaultCliAgent(res.default_agent)
        })
        .catch(() => {})
    })()
    return () => { active = false }
  }, [loadBots, loadGlobalModels, loadGroups, loadProjects, loadSessions, openSingleChat])

  useEffect(() => () => {
    const state = useChatStreamStore.getState()
    for (const botId of Object.keys(state.controllers)) stopStream(botId)
    stopGroupStream()
  }, [stopGroupStream, stopStream])

  function handleCompress() {
    if (isGroup) return
    void compactSession(activeSessionId, 'manual')
  }

  useEffect(() => {
    let active = true
    if (isGroup || !activeSessionId) {
      setActiveGoal(null)
      return () => { active = false }
    }
    void (async () => {
      try {
        const res = await fetchGoals(activeProjectId ? { project_id: activeProjectId } : undefined)
        if (!active) return
        const all = res.goals ?? []
        setGoalsList(all)
        const matched = all.find(g => g.session_id === activeSessionId) ?? null
        setActiveGoal(matched)
        if (matched) setGoalPanelCollapsed(false)
      } catch {
        if (!active) return
      }
    })()
    return () => { active = false }
  }, [activeProjectId, activeSessionId, isGroup])

  useEffect(() => {
    const wasRunning = prevSingleRunningRef.current
    prevSingleRunningRef.current = singleRunning
    if (isGroup || !wasRunning || singleRunning || !activeGoal) return

    const lastAsstIdx = [...singleMessages].reverse().findIndex(m => m.kind === 'bot' && m.text.trim())
    if (lastAsstIdx < 0) return
    const realIdx = singleMessages.length - 1 - lastAsstIdx
    const asstMsg = singleMessages[realIdx]
    if (!asstMsg || lastSyncedGoalMsgIdRef.current === asstMsg.id) return

    const prevUser = [...singleMessages.slice(0, realIdx)].reverse().find(m => m.kind === 'user' && m.text.trim())
    lastSyncedGoalMsgIdRef.current = asstMsg.id
    void syncGoalFromChatApi(activeGoal.id, {
      user_message: prevUser?.text ?? '',
      assistant_message: asstMsg.text,
    })
      .then(updated => {
        setActiveGoal(updated)
        setGoalsList(prev => [updated, ...prev.filter(g => g.id !== updated.id)])
      })
      .catch(() => {})
  }, [activeGoal, isGroup, singleMessages, singleRunning])

  async function handleStartGoalFromCommand(goalText: string) {
    if (isGroup || goalBusy) return
    const clean = goalText.replace(/^\/goal\b/i, '').trim()
    if (!clean) {
      handleFillComposer('/goal ')
      return
    }
    setGoalBusy(true)
    try {
      const created = await createGoalApi({
        goal_text: clean,
        bot_id: selectedBotId,
        project_id: activeProjectId,
      })
      setActiveGoal(created)
      setGoalsList(prev => [created, ...prev.filter(g => g.id !== created.id)])
      setGoalPanelCollapsed(false)
      openSingleChat(selectedBotId, created.session_id, activeProjectId ?? null)
      void loadSessions()
      await sendMessage(`/goal ${clean}`)
    } finally {
      setGoalBusy(false)
    }
  }

  async function handleConvertChatToGoal() {
    if (isGroup || goalBusy || activeGoal) return
    const userSummary = singleMessages
      .filter(m => m.kind === 'user' && m.text.trim())
      .map(m => m.text.trim())
      .slice(-3)
      .join('\n')
    const goalText = userSummary || '将当前多轮对话转为可验证目标空间'
    const recent = singleMessages
      .filter(m => (m.kind === 'user' || m.kind === 'bot') && m.text.trim())
      .slice(-6)
      .map(m => ({ role: m.kind === 'user' ? 'user' : 'assistant', content: m.text.trim() }))
    setGoalBusy(true)
    try {
      const created = await createGoalApi({
        goal_text: goalText,
        session_id: activeSessionId,
        bot_id: selectedBotId,
        project_id: activeProjectId,
        recent_messages: recent,
      })
      setActiveGoal(created)
      setGoalsList(prev => [created, ...prev.filter(g => g.id !== created.id)])
      setGoalPanelCollapsed(false)
      void loadSessions()
    } finally {
      setGoalBusy(false)
    }
  }

  async function handleConfirmGoal(goal: GoalRecord) {
    if (goalBusy) return
    setGoalBusy(true)
    try {
      const updated = await confirmGoalApi(goal.id, goal.spec_version)
      setActiveGoal(updated)
      setGoalsList(prev => [updated, ...prev.filter(g => g.id !== updated.id)])
    } finally {
      setGoalBusy(false)
    }
  }

  async function handlePatchGoal(goalId: string, patch: GoalPatchPayload) {
    if (goalBusy) return
    setGoalBusy(true)
    try {
      const updated = await updateGoalApi(goalId, patch)
      setActiveGoal(updated)
      setGoalsList(prev => [updated, ...prev.filter(g => g.id !== updated.id)])
    } finally {
      setGoalBusy(false)
    }
  }

  function handleClear() {
    if (isGroup) {
      void clearGroupMessages(activeGroupId)
    } else {
      createNewSession(selectedBotId, activeProjectId)
    }
  }

  const effectiveModelId = isGroup ? null : (sessionOverride?.modelId ?? selectedModel)
  const storedMetrics = !isGroup ? contextUsageBySession[activeSessionId] : undefined
  const activeContextMetrics = storedMetrics ?? estimateLocalContextMetrics(messages, effectiveModelId)
  const ctxUsed = activeContextMetrics.limitTokens > 0
    ? Math.min(1, Math.max(0, activeContextMetrics.usedTokens / activeContextMetrics.limitTokens))
    : 0
  const compactingCurrent = !isGroup && !!compactingBySession[activeSessionId]

  const globalActiveSessions = (() => {
    const bucketRank: Record<GlobalIslandBucket, number> = {
      waiting_reply: 0,
      failed: 1,
      completed: 2,
      running: 3,
    }
    const map = new Map<string, GlobalIslandSessionItem>()
    function putItem(candidate: GlobalIslandSessionItem) {
      const existing = map.get(candidate.key)
      if (!existing) {
        map.set(candidate.key, candidate)
        return
      }
      if (bucketRank[candidate.bucket] < bucketRank[existing.bucket]) {
        map.set(candidate.key, candidate)
      } else if (
        bucketRank[candidate.bucket] === bucketRank[existing.bucket]
        && (candidate.updatedAt || '').localeCompare(existing.updatedAt || '') > 0
      ) {
        map.set(candidate.key, candidate)
      }
    }

    const botById = new Map(bots.map(b => [b.id, b]))
    const projById = new Map(projects.map(p => [p.id, p]))
    const sessById = new Map(sessions.map(s => [s.session_id, s]))

    for (const [bid, ctrl] of Object.entries(allControllers)) {
      if (!ctrl) continue
      const sid = activeSessionByRun[bid] ?? `skybot-${bid}`
      const bRec = botById.get(bid)
      const sMeta = sessById.get(sid)
      const pMeta = sMeta?.project_id ? projById.get(sMeta.project_id) : undefined
      const phaseNow = allPhases[bid] ?? 'thinking'
      putItem({
        key: `session:${sid}`,
        bucket: 'running',
        title: sMeta?.title || `${bRec?.name ?? bid} 对话`,
        subtitle: `${pMeta?.name || '个人对话'} · ${bRec?.name ?? bid} · ${phaseNow === 'tool_running' ? '调用工具中' : '运行中'}`,
        botId: bid,
        botName: bRec?.name ?? bid,
        botColor: bRec?.theme_color ?? '#10B981',
        sessionId: sid,
        projectId: sMeta?.project_id ?? null,
        updatedAt: '9999-12-31T23:59:59Z',
        isCurrent: !isGroup && activeSessionId === sid,
      })
    }

    if (groupRunning) {
      const gMeta = groups.find(g => g.id === activeGroupId)
      const gProj = gMeta?.project_id ? projById.get(gMeta.project_id) : undefined
      const gBot = (groupActiveBotId ? botById.get(groupActiveBotId) : undefined) ?? groupLeaderRecord
      putItem({
        key: `group:${activeGroupId}`,
        bucket: 'running',
        title: gMeta?.name || '团队群聊',
        subtitle: `${gProj?.name || '项目群聊'} · ${gBot?.name ?? '群聊协作'} 运行中`,
        botId: gBot?.id,
        botName: gBot?.name ?? '群聊',
        botColor: gBot?.theme_color ?? '#22D3EE',
        groupId: activeGroupId,
        projectId: gMeta?.project_id ?? null,
        updatedAt: '9999-12-31T23:59:59Z',
        isCurrent: isGroup,
      })
    }

    for (const it of inboxItems) {
      if (it.status === 'archived' || it.status === 'done') continue
      let bucket: GlobalIslandBucket | null = null
      if (it.status === 'needs_you') bucket = 'waiting_reply'
      else if (it.status === 'in_progress') bucket = 'running'
      else if (it.kind === 'error' || it.failed) bucket = 'failed'
      else if (it.status === 'unread') bucket = 'completed'
      if (!bucket) continue

      const bRec = it.bot_id ? botById.get(it.bot_id) : undefined
      const rowKey = it.group_id
        ? `group:${it.group_id}`
        : it.session_id
          ? `session:${it.session_id}`
          : `inbox:${it.id}`
      putItem({
        key: rowKey,
        bucket,
        title: it.title,
        subtitle: `${it.project_name || '个人对话'} · ${it.bot_name || bRec?.name || 'Skybot'}`,
        botId: it.bot_id ?? undefined,
        botName: it.bot_name || bRec?.name || 'Skybot',
        botColor: bRec?.theme_color ?? (bucket === 'failed' ? '#EF4444' : '#10B981'),
        sessionId: it.session_id ?? null,
        groupId: it.group_id ?? null,
        projectId: it.project_id ?? null,
        updatedAt: it.updated_at || it.created_at || '',
        inboxItem: it,
        isCurrent: it.group_id
          ? (isGroup && activeGroupId === it.group_id)
          : (!isGroup && !!it.session_id && activeSessionId === it.session_id),
      })
    }

    return sortGlobalIslandItems(Array.from(map.values()))
  })()

  function handleSelectGlobalSession(row: GlobalIslandSessionItem) {
    if (row.groupId || row.projectId) {
      enterStudioForProject(row.projectId ?? null)
    } else if (row.sessionId || row.botId) {
      setWorkspaceMode('flow')
    }
    if (row.groupId) {
      openGroupChat(row.groupId)
    } else if (row.sessionId || row.botId) {
      openSingleChat(row.botId ?? selectedBotId, row.sessionId ?? undefined, row.projectId ?? null)
    } else if (row.inboxItem) {
      openInboxItem(row.inboxItem.id)
      return
    }
    setActiveView('chat')
  }

  function handleNavigateFromOutpost(item: InboxItemRecord) {
    if (item.group_id || item.project_id) {
      enterStudioForProject(item.project_id ?? null)
    } else {
      setWorkspaceMode('flow')
    }
    if (item.group_id) {
      openGroupChat(item.group_id)
    } else {
      openSingleChat(
        item.bot_id ?? undefined,
        item.session_id ?? undefined,
        item.project_id ?? null,
      )
    }
    setActiveView('chat')
  }

  function handleFillComposer(text: string) {
    draftSeqRef.current += 1
    setComposerDraft({ id: draftSeqRef.current, text })
  }

  async function handleConfirmFork(initialPrompt: string) {
    if (!forkTarget || forkBusy) return
    setForkBusy(true)
    setForkErr(null)
    try {
      await forkSession(
        activeSessionId,
        forkTarget.index,
        forkTarget.msg.msgId ?? forkTarget.msg.id,
        initialPrompt,
      )
      setForkTarget(null)
    } catch (err) {
      setForkErr((err as Error).message)
    } finally {
      setForkBusy(false)
    }
  }

  async function handleConfirmRollback(scope: SessionRollbackScope) {
    if (!rollbackTarget || rollbackBusy) return
    setRollbackBusy(true)
    setRollbackErr(null)
    try {
      const restoredText = await rollbackSession(activeSessionId, rollbackTarget.index, scope)
      setRollbackTarget(null)
      if ((scope === 'conversation' || scope === 'both') && restoredText) {
        handleFillComposer(restoredText)
      }
    } catch (err) {
      setRollbackErr((err as Error).message)
    } finally {
      setRollbackBusy(false)
    }
  }

  function handleAdoptRecommendation(rec: RecommendedModelItem, role: string, shownModels: string[]) {
    if (isGroup) return
    const prevModelId = sessionOverride?.modelId ?? selectedModel ?? 'auto'
    if (rec.channel === 'local_cli') {
      setSessionOverride(activeSessionId, {
        channel: 'local_cli',
        cliAgent: rec.agent_id || defaultCliAgent || null,
        modelId: rec.model_id,
      })
    } else {
      setSessionOverride(activeSessionId, {
        channel: 'api',
        cliAgent: null,
        modelId: rec.model_id,
      })
    }
    void postModelFeedback({
      role,
      bot_id: selectedBotId,
      shown_models: shownModels,
      selected_model: rec.model_id,
      selected_channel: rec.channel,
      switched_from: prevModelId,
      reason: 'welcome_adopt',
    }).catch(() => {})
  }

  useEffect(() => {
    function onSplitShortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && (e.key === '\\' || e.code === 'Backslash') && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        handleToggleSplit()
      }
    }
    window.addEventListener('keydown', onSplitShortcut)
    return () => window.removeEventListener('keydown', onSplitShortcut)
  })

  function handleToggleSplit() {
    const cur = useStore.getState().splitLayout
    if (!cur.enabled && !cur.rightPane) {
      const altSession = sessions.find(s => !s.archived && s.session_id !== activeSessionId)
      if (altSession) {
        toggleSplitScreen({
          kind: 'chat',
          sessionId: altSession.session_id,
          botId: altSession.bot_id ?? selectedBotId,
          projectId: altSession.project_id ?? activeProjectId ?? null,
        })
      } else if (activeProjectId && activeProject?.workspace_path) {
        toggleSplitScreen({
          kind: 'file',
          projectId: activeProjectId,
        })
      } else {
        toggleSplitScreen({
          kind: 'chat',
          sessionId: `split-${selectedBotId}-${Date.now().toString(36)}`,
          botId: selectedBotId,
          projectId: activeProjectId ?? null,
        })
      }
      return
    }
    toggleSplitScreen()
  }

  function onSplitResizerMouseDown(e: React.MouseEvent) {
    e.preventDefault()
    const container = splitContainerRef.current
    if (!container) return
    setSplitDragging(true)
    function onMove(ev: MouseEvent) {
      const rect = container?.getBoundingClientRect()
      if (!rect || rect.width <= 0) return
      const nextRatio = (ev.clientX - rect.left) / rect.width
      setSplitLayout({ ratio: Math.min(0.72, Math.max(0.28, nextRatio)) })
    }
    function onUp() {
      setSplitDragging(false)
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  const singleMessagesMap = useChatStreamStore(s => s.messages)
  const rightAltSess = sessions.find(s => !s.archived && s.session_id !== activeSessionId)
  const rightBotId = splitLayout.rightPane?.botId ?? rightAltSess?.bot_id ?? selectedBotId
  const rightSessionId = splitLayout.rightPane?.sessionId ?? rightAltSess?.session_id ?? `split-${rightBotId}`
  const rightBotRec = bots.find(b => b.id === rightBotId) ?? singleBotRecord
  const rightBot: TeamBot = rightBotRec ? toTeamBot(rightBotRec, false) : FALLBACK_BOT
  const rightRunning = !!allControllers[rightBotId] && (activeSessionByRun[rightBotId] ?? rightSessionId) === rightSessionId
  const rightPhase: StreamPhase = splitLayout.rightPane?.kind === 'file'
    ? 'idle'
    : (rightRunning || (allPhases[rightBotId] && activeSessionByRun[rightBotId] === rightSessionId)
        ? (allPhases[rightBotId] ?? 'idle')
        : 'idle')
  const rightToolDetail = splitLayout.rightPane?.kind === 'file'
    ? undefined
    : (activeSessionByRun[rightBotId] === rightSessionId ? (useChatStreamStore.getState().toolDetail[rightBotId] ?? '') : '')
  const rightMsgs = singleMessagesMap[rightSessionId] ?? EMPTY_MESSAGES
  const rightLastMsg = rightMsgs[rightMsgs.length - 1]
  const rightWaiting = inboxItems.some(it => it.status === 'needs_you' && it.session_id === rightSessionId)
  const leftWaiting = inboxItems.some(it => it.status === 'needs_you' && (isGroup ? it.group_id === activeGroupId : it.session_id === activeSessionId))

  const focusIsRight = splitLayout.enabled && splitLayout.focusedPane === 'right'
  const islandBot = focusIsRight ? rightBot : bot
  const islandPhase = focusIsRight ? rightPhase : phase
  const islandToolDetail = focusIsRight ? rightToolDetail : toolDetail
  const islandErrorDetail = focusIsRight ? rightLastMsg?.error?.message : lastMessage?.error?.message
  const islandRunning = focusIsRight ? rightRunning : running
  const islandAbort = islandRunning
    ? () => (focusIsRight ? stopStream(rightBotId) : (isGroup ? stopGroupStream() : stopStream(selectedBotId)))
    : undefined

  const secondaryPaneAlert: { pane: 'left' | 'right'; label: string; tone: 'running' | 'waiting' | 'error' } | null = (() => {
    if (!splitLayout.enabled) return null
    const otherPane: 'left' | 'right' = splitLayout.focusedPane === 'left' ? 'right' : 'left'
    const otherWaiting = otherPane === 'right' ? rightWaiting : leftWaiting
    const otherPhase = otherPane === 'right' ? rightPhase : phase
    const otherRunning = otherPane === 'right' ? rightRunning : running
    const otherDetail = otherPane === 'right' ? rightToolDetail : toolDetail
    if (otherWaiting) return { pane: otherPane, label: '待审批', tone: 'waiting' }
    if (otherPhase === 'error') return { pane: otherPane, label: '出错', tone: 'error' }
    if (otherRunning || otherPhase === 'thinking' || otherPhase === 'responding' || otherPhase === 'tool_running' || otherPhase === 'handoff') {
      const tag = otherPhase === 'tool_running'
        ? (otherDetail ? `TOOLS · ${otherDetail}` : 'TOOLS')
        : 'CODING'
      return { pane: otherPane, label: tag, tone: 'running' }
    }
    return null
  })()

  return (
    <section
      aria-label={isGroup ? (activeGroup?.name || '团队主群聊') : `${bot.name} 1v1`}
      className="flex flex-row h-full overflow-hidden bg-[#0A0A0A] relative"
    >
      <div className="relative flex flex-1 flex-col min-w-0 h-full overflow-hidden">
      {/* 永远只保留一颗全局居中黑曜石灵动岛，跨中缝悬浮（受设置中心「灵动岛」显隐开关控制） */}
      {showDynamicIsland && (
      <TopBar
        demo={false}
        bot={islandBot}
        avatarBot={focusIsRight ? rightBot : avatarBot}
        teamBots={registeredTeamBots}
        isGroup={focusIsRight ? false : isGroup}
        groupName={focusIsRight ? undefined : activeGroup?.name}
        projectName={focusIsRight ? undefined : groupProject?.name}
        groupMembers={focusIsRight ? undefined : groupMembers}
        groupRelayChain={focusIsRight ? undefined : groupRelayChain}
        phase={islandPhase}
        toolDetail={islandToolDetail}
        errorDetail={islandErrorDetail}
        onAbort={islandAbort}
        showTrace={showTrace}
        showHandoff={showHandoff}
        onToggleTrace={() => setShowTrace(v => !v)}
        onToggleHandoff={() => setShowHandoff(v => !v)}
        onOpenRightDrawer={onOpenRightDrawer}
        onManageGroupMembers={!focusIsRight && isGroup && activeGroup ? () => setEditMembersOpen(true) : undefined}
        onChangeGroupLeader={!focusIsRight && isGroup && activeGroup ? (leaderId => { void updateGroup(activeGroup.id, { leader_id: leaderId }) }) : undefined}
        topNeedsYou={topNeedsYou}
        topInProgress={topInProgress}
        needsYouCount={inboxCounts.needs_you}
        inboxBadgeCount={inboxCounts.badge}
        globalActiveSessions={globalActiveSessions}
        resolvingInboxIds={resolvingInboxIds}
        onResolveInboxItem={(item, payload) => { void resolveInboxItem(item, payload) }}
        onOpenInbox={() => setActiveView('inbox')}
        onNavigateToInboxSource={handleNavigateFromOutpost}
        onSelectGlobalSession={handleSelectGlobalSession}
        splitEnabled={splitLayout.enabled}
        onToggleSplit={handleToggleSplit}
        secondaryPaneAlert={secondaryPaneAlert}
        onFocusOtherPane={paneSide => focusSplitPane(paneSide)}
        workspaceMode={workspaceMode}
        islandTheme={islandTheme}
        studioPermissionLevel={bannerProject?.permission_level ?? studioPermissionLevel}
      />
      )}

      <div
        ref={splitContainerRef}
        data-split-workspace={splitLayout.enabled ? 'true' : 'false'}
        className={`flex flex-1 min-h-0 overflow-hidden ${splitLayout.enabled ? 'flex-row' : 'flex-col'} ${splitDragging ? 'select-none' : ''}`}
      >
      <div
        data-split-pane="left"
        onMouseDown={splitLayout.enabled ? (() => focusSplitPane('left')) : undefined}
        style={splitLayout.enabled ? { width: `${splitLayout.ratio * 100}%` } : undefined}
        className={`flex flex-col min-w-0 h-full overflow-hidden ${splitLayout.enabled ? 'shrink-0' : 'flex-1'}`}
      >
      {splitLayout.enabled && (
        <>
          <div
            data-split-focus-bar="left"
            className={`h-[2px] w-full shrink-0 transition-all duration-200 ${
              splitLayout.focusedPane === 'left'
                ? 'bg-[#10B981] shadow-[0_0_8px_rgba(16,185,129,0.75)]'
                : 'bg-transparent'
            }`}
          />
          <div
            data-split-pane-header="left"
            className="mt-[54px] h-8 shrink-0 px-3 border-y border-[#262626]/90 bg-[#0E0E0E] flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <DotAvatar color={bot.color} size={15} />
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  running ? 'bg-cyan-400 animate-pulse' : phase === 'error' ? 'bg-[#EF4444]' : 'bg-[#10B981]'
                }`}
              />
              <span className="text-[11.5px] font-medium text-zinc-200 truncate">{bot.name}</span>
              <span className="text-[11px] text-zinc-500 truncate">
                {isGroup ? (activeGroup?.name || '团队群聊') : (activeSessionMeta?.title || '主对话')}
              </span>
            </div>
            <button
              type="button"
              onClick={e => { e.stopPropagation(); handleToggleSplit() }}
              title="关闭分屏，恢复单栏"
              className="p-1 rounded text-zinc-500 hover:text-zinc-200 hover:bg-[#161616] cursor-pointer"
            >
              <X size={12} />
            </button>
          </div>
        </>
      )}
      {/* 项目上下文提示条、助手事项子会话提示条、分叉来源、Worktree 状态条与 Goal 快捷入口 */}
      {(bannerProject
        || isTaskSubSession
        || !!activeSessionMeta?.parent_session_id
        || !!activeSessionMeta?.worktree_branch
        || (!isGroup && !activeGoal && singleMessages.length >= 2)
        || (!isGroup && !!activeGoal && goalPanelCollapsed)) && (
        <div className={`px-4 ${splitLayout.enabled ? 'pt-2' : 'pt-[64px]'} pb-1.5 flex items-center justify-center gap-2 flex-wrap shrink-0`}>
          {bannerProject && (
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#141414] border border-[#262626] text-[11px] text-zinc-400 max-w-[90%]">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${bannerProject.workspace_path ? 'bg-[#10B981]' : 'bg-[#F59E0B]'}`} />
              <span className="shrink-0">
                {isGroup ? `项目群聊 · ${bannerProject.name}` : `项目：${bannerProject.name}`}
              </span>
              <span className="text-zinc-600 shrink-0">·</span>
              {bannerProject.workspace_path ? (
                <span className="text-zinc-400 font-mono truncate" title={bannerProject.workspace_path}>
                  {bannerProject.workspace_path}
                </span>
              ) : (
                <span className="text-[#F59E0B] truncate">未绑定本地文件夹（仅聊天模式）</span>
              )}
            </div>
          )}
          {!isGroup && activeSessionMeta?.parent_session_id && (
            <button
              type="button"
              data-fork-origin-banner="true"
              onClick={() => {
                openSingleChat(
                  parentSessionMeta?.bot_id ?? selectedBotId,
                  activeSessionMeta.parent_session_id!,
                  parentSessionMeta?.project_id ?? activeProjectId ?? null,
                )
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#161616] border border-[#262626] hover:border-[#10B981]/50 text-[11px] text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer max-w-[90%]"
            >
              <GitBranch size={11} className="text-[#10B981] shrink-0" />
              <span className="truncate">
                源自：{parentSessionMeta?.title || activeSessionMeta.parent_session_id}
              </span>
            </button>
          )}
          {!isGroup && activeSessionMeta?.worktree_branch && (
            <div
              data-session-worktree-badge="true"
              title={activeSessionMeta.worktree_path ?? undefined}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#10B981]/10 border border-[#10B981]/30 text-[11px] text-[#34D399] max-w-[90%]"
            >
              <GitBranch size={11} className="shrink-0" />
              <span className="font-mono truncate">Worktree · {activeSessionMeta.worktree_branch}</span>
            </div>
          )}
          {isTaskSubSession && activeSessionMeta && (
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#10B981]/10 border border-[#10B981]/30 text-[11px] text-[#6EE7B7] max-w-[90%]">
              <span className="font-medium shrink-0">助手事项</span>
              <span className="text-zinc-300 truncate">{activeSessionMeta.title} · 可随时插话、换模型或调推理强度</span>
              {activeSessionMeta.inbox_item_id && (
                <button
                  type="button"
                  onClick={() => openInboxItem(activeSessionMeta.inbox_item_id!)}
                  className="underline text-[#10B981] hover:text-[#34D399] shrink-0 cursor-pointer"
                >
                  查看对应事项
                </button>
              )}
            </div>
          )}
          {!isGroup && !activeGoal && singleMessages.length >= 2 && (
            <button
              type="button"
              data-convert-to-goal="true"
              disabled={goalBusy}
              onClick={() => { void handleConvertChatToGoal() }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#161616] border border-[#262626] hover:border-[#10B981]/50 text-[11px] text-[#10B981] hover:text-[#34D399] transition-colors cursor-pointer"
            >
              <Target size={11} />
              <span>转为 Goal</span>
            </button>
          )}
          {!isGroup && activeGoal && goalPanelCollapsed && (
            <button
              type="button"
              onClick={() => setGoalPanelCollapsed(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#10B981]/10 border border-[#10B981]/35 text-[11px] text-[#10B981] hover:bg-[#10B981]/20 transition-colors cursor-pointer"
            >
              <PanelRightOpen size={11} />
              <span>展开 Goal 活规格：{activeGoal.title}</span>
            </button>
          )}
        </div>
      )}
      <MessageStream
        key={isGroup ? `group-${activeGroupId}` : `messages-${activeSessionId}`}
        showTrace={showTrace}
        showHandoff={showHandoff}
        onOpenBot={botId => onOpenRightDrawer('bot', botId)}
        onOpenFiles={() => onOpenRightDrawer('files')}
        liveMessages={messages}
        chatMode={chatMode}
        bot={bot}
        projectBots={scopedProjectBots.map(b => toTeamBot(b, running && displayBotRecord?.id === b.id))}
        isStudioGroup={workspaceMode === 'studio' && isGroup}
        studioLeaderBot={groupLeaderRecord ? toTeamBot(groupLeaderRecord) : undefined}
        groupName={activeGroup?.name}
        groupMembers={groupMembers}
        onManageGroupMembers={isGroup && activeGroup ? () => setEditMembersOpen(true) : undefined}
        onResolveApproval={(approvalId, decision, scope) => { void resolveApproval(approvalId, decision, scope) }}
        onRetry={!isGroup && phase === 'error' && lastMessage ? () => { void retryLastError(lastMessage.id) } : undefined}
        hasTopBanner={
          splitLayout.enabled
          || !!bannerProject
          || isTaskSubSession
          || (!isGroup && (!!activeSessionMeta?.parent_session_id || !!activeSessionMeta?.worktree_branch))
          || (!isGroup && !activeGoal && singleMessages.length >= 2)
          || (!isGroup && !!activeGoal && goalPanelCollapsed)
        }
        running={running}
        onForkFromMessage={isGroup ? undefined : ((idx, msg) => { setForkErr(null); setForkTarget({ index: idx, msg }) })}
        onRerunFromMessage={isGroup ? undefined : (idx => { void rerunFromMessage(activeSessionId, idx) })}
        onRollbackFromMessage={isGroup ? undefined : ((idx, msg) => { setRollbackErr(null); setRollbackTarget({ index: idx, msg }) })}
        resolvingProposalIds={resolvingProposalIds}
        onResolveProposal={(pid, action, selectedIds) => { void resolveBotProposal(pid, action, selectedIds) }}
        onCustomProposalReply={handleFillComposer}
        onJumpToBot={(bid, sid) => {
          openSingleChat(bid, sid ?? undefined, activeProjectId ?? null)
          setActiveView('chat')
        }}
        dispatchedTasks={dispatchedTasksForSession}
        onOpenInboxItem={id => openInboxItem(id)}
        onOpenTaskSession={item => {
          openSingleChat(item.bot_id ?? selectedBotId, item.session_id ?? undefined, item.project_id ?? null)
          setActiveView('chat')
        }}
        welcomeNode={isGroup ? undefined : (
          workspaceMode === 'studio' && activeProject ? (
            <StudioLaunchCard
              project={activeProject}
              bot={bot}
              currentModelLabel={effectiveModelId || singleBotRecord?.default_model || '默认模型'}
              channelLabel={(sessionOverride?.channel ?? (singleBotRecord?.cli_agent ? 'local_cli' : 'api')) === 'local_cli' ? '本机订阅账号' : 'API 按量通道'}
              permissionLevel={activeProject.permission_level ?? studioPermissionLevel}
              onFillInput={handleFillComposer}
              onDirectSend={text => { void sendMessage(text) }}
              onOpenGroupChat={gid => { openGroupChat(gid) }}
            />
          ) : (
            <WelcomeEmptyState
            bot={bot}
            botRecord={singleBotRecord}
            activeProject={activeProject}
            teamCount={enabledBotRecords.length}
            liveModels={models}
            globalApiModels={globalApiModels}
            localAgents={localAgents}
            defaultCliAgent={defaultCliAgent}
            selectedModel={selectedModel}
            sessionOverride={sessionOverride}
            sessions={sessions}
            inboxBadgeCount={inboxCounts.badge}
            running={singleRunning}
            onOpenModelSettings={() => openSettings('ai')}
            onOpenBot={botId => onOpenRightDrawer('bot', botId)}
            onAdoptRecommendation={handleAdoptRecommendation}
            onFillInput={handleFillComposer}
            onDirectSend={text => { void sendMessage(text) }}
            onOpenInbox={() => setActiveView('inbox')}
            onOpenKnowledge={() => (activeProject ? onOpenRightDrawer('files') : setActiveView('files'))}
            onOpenAutomations={() => setActiveView('note')}
            onOpenTools={() => setActiveView('idea')}
            onSelectSession={s => {
              openSingleChat(s.bot_id ?? selectedBotId, s.session_id, s.project_id ?? null)
              setActiveView('chat')
            }}
          />
          )
        )}
      />
      <ChatComposer
        key={isGroup ? `group-composer-${activeGroupId}` : `composer-${selectedBotId}`}
        running={running}
        disabled={false}
        ctxUsed={ctxUsed}
        contextMetrics={activeContextMetrics}
        compacting={compactingCurrent}
        onCompress={handleCompress}
        onClear={handleClear}
        isSingleChat={!isGroup}
        liveModels={models}
        globalApiModels={globalApiModels}
        localAgents={localAgents}
        defaultCliAgent={defaultCliAgent}
        botCliAgent={isGroup ? null : (singleBotRecord?.cli_agent ?? null)}
        botProvider={isGroup ? 'any' : botProvider}
        providerUnconfigured={isGroup ? false : providerUnconfigured}
        selectedModel={isGroup ? null : selectedModel}
        sessionOverride={isGroup ? undefined : sessionOverride}
        onModelChange={isGroup ? () => {} : setSelectedModel}
        onSessionOverrideChange={isGroup ? undefined : (patch => setSessionOverride(activeSessionId, patch))}
        onResetSessionOverride={isGroup ? undefined : (() => resetSessionOverride(activeSessionId))}
        onOpenModelSettings={() => openSettings('ai')}
        modelsLoading={modelsLoading}
        modelsError={modelsError}
        onRetryModels={() => {
          void loadModels(selectedBotId)
          void loadGlobalModels()
        }}
        permissionMode={permissionMode}
        onPermissionModeChange={setPermissionMode}
        mentionBots={
          isGroup
            ? groupMembers
            : (workspaceMode === 'studio' && activeProjectId ? scopedProjectBots.map(b => toTeamBot(b)) : undefined)
        }
        mentionFiles={workspaceMode === 'studio' && effectiveProjectId ? projectFiles : undefined}
        draftRequest={isGroup ? null : composerDraft}
        appendRequest={composerAppend}
        queueState={isGroup ? undefined : sessionQueueState}
        sentHistory={isGroup ? undefined : sentHistory}
        onEnqueue={isGroup ? undefined : ((content, mode) => { void enqueueMessage(content, mode) })}
        onSteerQueueItem={isGroup ? undefined : (itemId => { void steerQueueItem(activeSessionId, itemId) })}
        onJumpQueueItem={isGroup ? undefined : (itemId => { void jumpQueueItem(activeSessionId, itemId) })}
        onRecallQueueItem={isGroup ? undefined : (itemId => recallQueueItem(activeSessionId, itemId))}
        onMoveQueueItem={isGroup ? undefined : ((itemId, targetIndex) => { void moveQueueItem(activeSessionId, itemId, targetIndex) })}
        onResumeQueue={isGroup ? undefined : (() => { void resumeQueue(activeSessionId) })}
        onDiscardQueue={isGroup ? undefined : (() => discardQueue(activeSessionId))}
        projectIsGitRepo={!isGroup && !!activeProjectId && !!projectWorktreeInfo?.is_git_repo}
        boundWorktreeBranch={isGroup ? null : (activeSessionMeta?.worktree_branch ?? null)}
        boundWorktreePath={isGroup ? null : (activeSessionMeta?.worktree_path ?? null)}
        worktrees={isGroup ? undefined : projectWorktreeInfo?.worktrees}
        worktreeChoice={isGroup ? undefined : worktreeChoiceBySession[activeSessionId]}
        onWorktreeChoiceChange={isGroup ? undefined : (choice => setSessionWorktreeChoice(activeSessionId, choice))}
        availableSkills={isGroup ? undefined : availableSkills}
        placeholder={
          isGroup
            ? '群聊：直接发送由群主最先回应、全员依次跟进；输入 @ 可精准点名指定 Bot'
            : '随心输入，@ 提及 Bot 或文件，/ 呼出指令'
        }
        onSend={text => {
          if (isGroup) {
            void sendGroupMessage(text)
          } else if (/^\/goal(?:\s|$)/i.test(text.trim())) {
            void handleStartGoalFromCommand(text)
          } else {
            void sendMessage(text)
          }
        }}
        onStop={() => (isGroup ? stopGroupStream() : stopStream(selectedBotId))}
      />
      </div>
      {splitLayout.enabled && (
        <>
          <div
            data-split-resizer="true"
            title="左右拖拽调整分栏宽度；双击恢复 50/50"
            onMouseDown={onSplitResizerMouseDown}
            onDoubleClick={() => setSplitLayout({ ratio: 0.5 })}
            className={`w-[5px] shrink-0 h-full cursor-col-resize relative flex items-center justify-center group z-10 ${
              splitDragging ? 'bg-[#10B981]/30' : 'hover:bg-[#10B981]/20'
            }`}
          >
            <div className={`w-px h-full transition-colors ${splitDragging ? 'bg-[#10B981]' : 'bg-[#262626] group-hover:bg-[#10B981]'}`} />
          </div>
          <div data-split-pane="right" className="flex-1 min-w-0 h-full overflow-hidden">
            <SplitRightPaneView
              pane={splitLayout.rightPane}
              focused={splitLayout.focusedPane === 'right'}
              leftSessionId={activeSessionId}
              leftProjectId={activeProjectId ?? null}
              onFocus={() => focusSplitPane('right')}
              onChangePane={next => setSplitRightPane(next)}
              onCloseSplit={() => setSplitLayout({ enabled: false, focusedPane: 'left' })}
              onOpenBotDrawer={bid => onOpenRightDrawer('bot', bid)}
              onOpenFilesDrawer={() => onOpenRightDrawer('files')}
            />
          </div>
        </>
      )}
      </div>
      </div>
      {!splitLayout.enabled && !isGroup && activeGoal && !goalPanelCollapsed && (
        <div className="w-[390px] shrink-0 h-full overflow-hidden border-l border-[#262626] bg-[#0A0A0A]">
          <GoalSpecPanel
            goal={activeGoal}
            goals={goalsList}
            busy={goalBusy}
            onSelectGoal={picked => {
              setActiveGoal(picked)
              openSingleChat(picked.bot_id ?? selectedBotId, picked.session_id, picked.project_id ?? activeProjectId ?? null)
            }}
            onConfirmGoal={handleConfirmGoal}
            onPatchGoal={handlePatchGoal}
            onSendDecisionMessage={replyText => {
              void sendMessage(replyText)
            }}
            onClose={() => setGoalPanelCollapsed(true)}
          />
        </div>
      )}
      <GroupModal
        open={editMembersOpen && !!activeGroup}
        mode="edit"
        projectId={activeGroup?.project_id ?? (workspaceMode === 'studio' ? activeProjectId : null)}
        initialName={activeGroup?.name ?? ''}
        initialMemberIds={activeGroup?.member_ids ?? []}
        initialLeaderId={effectiveGroupLeaderId}
        onClose={() => setEditMembersOpen(false)}
        onSubmit={async ({ name, memberIds, leaderId }) => {
          if (!activeGroup) return
          await updateGroup(activeGroup.id, { name, member_ids: memberIds, leader_id: leaderId })
        }}
      />
      <ForkSessionModal
        open={!!forkTarget}
        previewText={forkTarget?.msg.text ?? ''}
        submitting={forkBusy}
        error={forkErr}
        onClose={() => { if (!forkBusy) setForkTarget(null) }}
        onSubmit={txt => { void handleConfirmFork(txt) }}
      />
      <RollbackSessionModal
        open={!!rollbackTarget}
        messagePreview={rollbackTarget?.msg.text ?? ''}
        isGitRepo={!!activeSessionMeta?.worktree_path || !!projectWorktreeInfo?.is_git_repo}
        submitting={rollbackBusy}
        error={rollbackErr}
        onClose={() => { if (!rollbackBusy) setRollbackTarget(null) }}
        onConfirm={scope => { void handleConfirmRollback(scope) }}
      />
    </section>
  )
}
