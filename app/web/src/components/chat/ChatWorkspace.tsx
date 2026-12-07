import { useEffect, useState } from 'react'
import { TopBar } from './StatusIsland'
import { MessageStream } from './MessageStream'
import { ChatComposer } from './ChatComposer'
import { TEAM_BOTS } from './chatData'
import { useChatStreamStore } from '../../stores/chatStreamStore'
import type { LiveMessage } from '../../types/api'

const EMPTY_MESSAGES: LiveMessage[] = []

export interface ChatWorkspaceProps {
  onOpenRightDrawer: (tab: 'bot' | 'files', botId?: string) => void
}

export function ChatWorkspace({ onOpenRightDrawer }: ChatWorkspaceProps) {
  const [showTrace, setShowTrace] = useState(true)
  const [showHandoff, setShowHandoff] = useState(true)
  const [ctxUsed, setCtxUsed] = useState(0.68)
  const selectedBotId = useChatStreamStore(s => s.selectedBotId)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const isGroup = chatMode === 'group'
  const phase = useChatStreamStore(s => s.phase[selectedBotId] ?? 'idle')
  const toolDetail = useChatStreamStore(s => s.toolDetail[selectedBotId] ?? '')
  const models = useChatStreamStore(s => s.models)
  const selectedModel = useChatStreamStore(s => s.selectedModel)
  const setSelectedModel = useChatStreamStore(s => s.setSelectedModel)
  const modelsLoading = useChatStreamStore(s => s.modelsLoading)
  const modelsError = useChatStreamStore(s => s.modelsError)
  const loadModels = useChatStreamStore(s => s.loadModels)
  const messages = useChatStreamStore(s => s.messages[selectedBotId] ?? EMPTY_MESSAGES)
  const running = useChatStreamStore(s => !isGroup && !!s.controllers[selectedBotId])
  const sendMessage = useChatStreamStore(s => s.sendMessage)
  const stopStream = useChatStreamStore(s => s.stopStream)
  const retryLastError = useChatStreamStore(s => s.retryLastError)

  const bot = TEAM_BOTS.find(b => b.id === selectedBotId) ?? TEAM_BOTS[0]
  const lastMessage = messages[messages.length - 1]

  useEffect(() => { loadModels() }, [loadModels])
  useEffect(() => () => {
    const { controllers } = useChatStreamStore.getState()
    for (const botId of Object.keys(controllers)) stopStream(botId)
  }, [stopStream])

  function handleCompress() {
    // 模拟压缩：约 3s 后从 68% 升到 82%（ctxUsed 从 0.68 降到 0.18）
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
    const start = ctxUsed
    const target = 0
    const steps = 30
    let i = 0
    const timer = setInterval(() => {
      i++
      setCtxUsed(start - start * (i / steps))
      if (i >= steps) clearInterval(timer)
    }, 100)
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
        key={isGroup ? 'group-messages' : `messages-${selectedBotId}`}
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
        selectedModel={selectedModel}
        onModelChange={setSelectedModel}
        modelsLoading={modelsLoading}
        modelsError={modelsError}
        onRetryModels={() => { void loadModels() }}
        onSend={text => { void sendMessage(text) }}
        onStop={() => stopStream(selectedBotId)}
      />
    </section>
  )
}
