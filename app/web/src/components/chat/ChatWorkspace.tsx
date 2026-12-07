import { useEffect, useState } from 'react'
import { TopBar } from './StatusIsland'
import { MessageStream } from './MessageStream'
import { ChatComposer } from './ChatComposer'
import { TEAM_BOTS } from './chatData'
import { useChatStreamStore } from '../../stores/chatStreamStore'

export interface ChatWorkspaceProps {
  onOpenRightDrawer: (tab: 'bot' | 'files', botId?: string) => void
}

export function ChatWorkspace({ onOpenRightDrawer }: ChatWorkspaceProps) {
  const [showTrace, setShowTrace] = useState(true)
  const [showHandoff, setShowHandoff] = useState(true)
  const [ctxUsed, setCtxUsed] = useState(0.68)
  // 本地 leader 切换
  const [leaderMap, setLeaderMap] = useState<Record<string, boolean>>(
    Object.fromEntries(TEAM_BOTS.map(b => [b.id, b.isLeader]))
  )

  const selectedBotId = useChatStreamStore(s => s.selectedBotId)
  const setSelectedBotId = useChatStreamStore(s => s.setSelectedBotId)
  const chatMode = useChatStreamStore(s => s.chatMode)
  const phase = useChatStreamStore(s => s.phase[selectedBotId] ?? 'idle')
  const toolDetail = useChatStreamStore(s => s.toolDetail[selectedBotId] ?? '')
  const models = useChatStreamStore(s => s.models)
  const selectedModel = useChatStreamStore(s => s.selectedModel)
  const setSelectedModel = useChatStreamStore(s => s.setSelectedModel)
  const modelsLoading = useChatStreamStore(s => s.modelsLoading)
  const modelsError = useChatStreamStore(s => s.modelsError)
  const loadModels = useChatStreamStore(s => s.loadModels)
  const messages = useChatStreamStore(s => s.messages[selectedBotId] ?? [])
  const sendMessage = useChatStreamStore(s => s.sendMessage)
  const stopStream = useChatStreamStore(s => s.stopStream)
  const retryLastError = useChatStreamStore(s => s.retryLastError)

  const running = phase !== 'idle'

  useEffect(() => { loadModels() }, [loadModels])

  function setLeader(botId: string) {
    setLeaderMap(Object.fromEntries(TEAM_BOTS.map(b => [b.id, b.id === botId])))
    setSelectedBotId(botId)
  }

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
    <div className="flex flex-col h-full overflow-hidden bg-[#0A0A0A] relative">
      {/* 悬浮渐隐顶栏：absolute，不占流内高度 */}
      <TopBar
        running={running}
        phase={phase}
        toolDetail={toolDetail}
        onAbort={() => stopStream()}
        showTrace={showTrace}
        showHandoff={showHandoff}
        onToggleTrace={() => setShowTrace(v => !v)}
        onToggleHandoff={() => setShowHandoff(v => !v)}
        onOpenRightDrawer={onOpenRightDrawer}
        onSetLeader={setLeader}
      />
      <MessageStream
        showTrace={showTrace}
        showHandoff={showHandoff}
        onOpenBot={botId => onOpenRightDrawer('bot', botId)}
        onOpenFiles={() => onOpenRightDrawer('files')}
        liveMessages={messages}
        chatMode={chatMode}
        onRetry={retryLastError}
      />
      <ChatComposer
        running={running}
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
        onStop={() => stopStream()}
      />
    </div>
  )
}
