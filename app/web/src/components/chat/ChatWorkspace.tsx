import { useEffect, useState } from 'react'
import { TopBar } from './StatusIsland'
import { MessageStream } from './MessageStream'
import { ChatComposer } from './ChatComposer'
import type { TeamBot } from './chatData'
import { useChatStreamStore, DEFAULT_BOT_ID } from '../../stores/chatStreamStore'
import { useBotStore, toTeamBot } from '../../stores/botStore'
import type { LiveMessage } from '../../types/api'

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
  const [ctxUsed, setCtxUsed] = useState(0.68)

  const bots = useBotStore(s => s.bots)
  const loadBots = useBotStore(s => s.loadBots)

  const selectedBotId = useChatStreamStore(s => s.selectedBotId)
  const activeSessionId = useChatStreamStore(s => s.activeSessionId)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const isGroup = chatMode === 'group'
  const phase = useChatStreamStore(s => s.phase[selectedBotId] ?? 'idle')
  const toolDetail = useChatStreamStore(s => s.toolDetail[selectedBotId] ?? '')
  const models = useChatStreamStore(s => s.models)
  const botProvider = useChatStreamStore(s => s.botProviderByBot[selectedBotId] ?? 'any')
  const providerUnconfigured = useChatStreamStore(s => s.providerUnconfiguredByBot[selectedBotId] ?? false)
  const selectedModel = useChatStreamStore(s => s.selectedModel)
  const setSelectedModel = useChatStreamStore(s => s.setSelectedModel)
  const modelsLoading = useChatStreamStore(s => s.modelsLoading)
  const modelsError = useChatStreamStore(s => s.modelsError)
  const loadModels = useChatStreamStore(s => s.loadModels)
  const loadSessions = useChatStreamStore(s => s.loadSessions)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const createNewSession = useChatStreamStore(s => s.createNewSession)
  const messages = useChatStreamStore(s => s.messages[activeSessionId] ?? EMPTY_MESSAGES)
  const running = useChatStreamStore(s => !isGroup && !!s.controllers[selectedBotId])
  const sendMessage = useChatStreamStore(s => s.sendMessage)
  const stopStream = useChatStreamStore(s => s.stopStream)
  const retryLastError = useChatStreamStore(s => s.retryLastError)

  const botRecord = bots.find(b => b.id === selectedBotId) ?? bots[0]
  const bot: TeamBot = botRecord ? toTeamBot(botRecord, running) : FALLBACK_BOT
  const lastMessage = messages[messages.length - 1]

  // 启动时加载真实 Bot 列表与历史会话，确保当前选中的 bot 存在并恢复对应历史消息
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
      void loadSessions()
    })()
    return () => { active = false }
  }, [loadBots, loadSessions, openSingleChat])

  useEffect(() => () => {
    const { controllers } = useChatStreamStore.getState()
    for (const botId of Object.keys(controllers)) stopStream(botId)
  }, [stopStream])

  function handleCompress() {
    const start = ctxUsed
    const target = 0.18
    const steps = 30
    let i = 0
    const timer = setInterval(() => {
      i++
      setCtxUsed(start - (start - target) * (i / steps))
      if (i >= steps) clearInterval(timer)
    }, 100)
  }

  function handleClear() {
    createNewSession(selectedBotId)
    setCtxUsed(0)
  }

  return (
    <section aria-label={isGroup ? '团队主群聊' : `${bot.name} 1v1`} className="flex flex-col h-full overflow-hidden bg-[#0A0A0A] relative">
      {/* 悬浮渐隐顶栏：absolute，不占流内高度 */}
      <TopBar
        demo={isGroup}
        bot={bot}
        phase={isGroup ? 'idle' : phase}
        toolDetail={toolDetail}
        errorDetail={lastMessage?.error?.message}
        onAbort={running ? () => stopStream(selectedBotId) : undefined}
        showTrace={showTrace}
        showHandoff={showHandoff}
        onToggleTrace={() => setShowTrace(v => !v)}
        onToggleHandoff={() => setShowHandoff(v => !v)}
        onOpenRightDrawer={onOpenRightDrawer}
      />
      <MessageStream
        key={isGroup ? 'group-messages' : `messages-${activeSessionId}`}
        showTrace={showTrace}
        showHandoff={showHandoff}
        onOpenBot={botId => onOpenRightDrawer('bot', botId)}
        onOpenFiles={() => onOpenRightDrawer('files')}
        liveMessages={messages}
        chatMode={chatMode}
        bot={bot}
        onRetry={phase === 'error' && lastMessage ? () => { void retryLastError(lastMessage.id) } : undefined}
      />
      <ChatComposer
        key={isGroup ? 'group-composer' : `composer-${selectedBotId}`}
        running={running}
        disabled={isGroup}
        ctxUsed={ctxUsed}
        onCompress={handleCompress}
        onClear={handleClear}
        liveModels={models}
        botProvider={botProvider}
        providerUnconfigured={providerUnconfigured}
        selectedModel={selectedModel}
        onModelChange={setSelectedModel}
        modelsLoading={modelsLoading}
        modelsError={modelsError}
        onRetryModels={() => { void loadModels(selectedBotId) }}
        onSend={text => { void sendMessage(text) }}
        onStop={() => stopStream(selectedBotId)}
      />
    </section>
  )
}
