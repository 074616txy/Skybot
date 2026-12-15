import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AlertCircle,
  ChevronDown,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Square,
  Wrench,
} from 'lucide-react'
import { buildP1SessionScopeKey, deriveBotDisplayMeta } from '../../api/p1Api'
import { useChatStreamStore } from '../../stores/chatStreamStore'
import type { LiveMessage } from '../../types/api'
import type {
  P1BotView,
  P1ChatPermissionMode,
  P1StudioPermissionMode,
  P1WorkspaceMode,
} from '../../types/p1Api'
import { STUDIO_PERMISSION_OPTIONS, getStudioPermissionLabel } from './p1Helpers'

const EMPTY_MSGS: LiveMessage[] = []

export interface P1ChatPaneProps {
  workspaceMode: P1WorkspaceMode
  projectId?: string | null
  projectName?: string | null
  projectPermission?: P1StudioPermissionMode | null
  defaultManagerBotId?: string | null
  defaultManagerBotName?: string | null
  /** In Studio mode, null means omit bot_id to fall back to default_manager_bot. */
  bot: P1BotView | null
  /** Optional extra action buttons rendered at the right side of the chat header */
  headerActions?: ReactNode
}

function P1TraceBox({ steps }: { steps: NonNullable<LiveMessage['traceSteps']> }) {
  const [open, setOpen] = useState(false)
  if (steps.length === 0) return null
  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="w-full text-left flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#161616] hover:bg-[#1C1C20] border border-[#262626] text-[11px] text-zinc-400 cursor-pointer"
      >
        <Wrench size={11} className="text-zinc-400 shrink-0" />
        <span className="flex-1">工具轨迹 · {steps.length} 步</span>
        <ChevronDown size={11} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-1 pl-3 border-l border-[#262626] flex flex-col gap-1 py-1">
          {steps.map((s, idx) => (
            <div key={idx} className="text-[11px] font-mono text-zinc-400 flex items-start gap-2">
              <span className="text-cyan-300 shrink-0">{s.tool}</span>
              <span className="text-zinc-400 flex-1 min-w-0 break-all">{s.args}</span>
              {s.durMs != null && <span className="text-zinc-600 shrink-0">{s.durMs}ms</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function P1ChatPane({
  workspaceMode,
  projectId = null,
  projectName = null,
  projectPermission = null,
  defaultManagerBotId = null,
  defaultManagerBotName = null,
  bot,
  headerActions,
}: P1ChatPaneProps) {
  const useDefaultManager = workspaceMode === 'studio' && bot === null
  const botId = bot?.id ?? null

  const scopeKey = buildP1SessionScopeKey({
    workspaceMode,
    projectId: workspaceMode === 'studio' ? projectId : null,
    botId,
  })

  const getOrCreateP1SessionId = useChatStreamStore(s => s.getOrCreateP1SessionId)
  const resetP1SessionId = useChatStreamStore(s => s.resetP1SessionId)
  const storedSessionId = useChatStreamStore(s => s.p1SessionsByScope[scopeKey])
  const sendMessage = useChatStreamStore(s => s.sendMessage)
  const stopStream = useChatStreamStore(s => s.stopStream)
  const globalApiModels = useChatStreamStore(s => s.globalApiModels)
  const loadGlobalModels = useChatStreamStore(s => s.loadGlobalModels)

  const sessionId = storedSessionId ?? getOrCreateP1SessionId({
    workspaceMode,
    projectId: workspaceMode === 'studio' ? projectId : null,
    botId,
  })

  const messages = useChatStreamStore(s => s.messages[sessionId] ?? EMPTY_MSGS)
  const phase = useChatStreamStore(s => s.phase[scopeKey] ?? 'idle')
  const toolDetail = useChatStreamStore(s => s.toolDetail[scopeKey] ?? '')
  const running = useChatStreamStore(s => !!s.controllers[scopeKey])

  const [input, setInput] = useState('')
  const [modelOverride, setModelOverride] = useState('')
  const [permOverride, setPermOverride] = useState<'' | P1StudioPermissionMode>('')
  const scrollEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (globalApiModels.length === 0) {
      void loadGlobalModels()
    }
  }, [globalApiModels.length, loadGlobalModels])

  useEffect(() => {
    setModelOverride('')
    setPermOverride('')
  }, [scopeKey])

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, running])

  const filteredModels = useMemo(() => {
    if (!bot || bot.provider === 'any') return globalApiModels
    return globalApiModels.filter(m => !m.provider || m.provider === bot.provider)
  }, [bot, globalApiModels])

  const managerLabel = defaultManagerBotName || '工程大管家'
  const displayMeta = bot
    ? deriveBotDisplayMeta(bot.id, bot.name)
    : deriveBotDisplayMeta(defaultManagerBotId || 'manager', managerLabel)

  const canSend =
    !running
    && input.trim().length > 0
    && (workspaceMode === 'flow' ? !!botId : !!projectId)

  async function handleSendText(text: string) {
    const trimmed = text.trim()
    if (!trimmed || running) return
    if (workspaceMode === 'flow' && !botId) return
    if (workspaceMode === 'studio' && !projectId) return

    const effectivePerm: P1ChatPermissionMode | null =
      workspaceMode === 'studio'
        ? (permOverride || projectPermission || null)
        : null

    await sendMessage(trimmed, {
      workspaceMode,
      targetProjectId: workspaceMode === 'studio' ? projectId : null,
      targetBotId: useDefaultManager ? null : botId,
      useDefaultManager,
      targetSessionId: sessionId,
      permissionMode: effectivePerm,
      lockedConfig: {
        model: modelOverride.trim() || null,
        channel: 'api',
        reasoning_effort: null,
      },
    })
  }

  function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault()
    if (!canSend) return
    const text = input
    setInput('')
    void handleSendText(text)
  }

  function handleRetryLastUser(failedMsgId: string) {
    if (running) return
    const idx = messages.findIndex(m => m.id === failedMsgId)
    if (idx <= 0) return
    const prevUser = messages[idx - 1]
    if (!prevUser || prevUser.kind !== 'user') return
    void handleSendText(prevUser.text)
  }

  function handleResetSession() {
    if (running) stopStream(scopeKey)
    resetP1SessionId({
      workspaceMode,
      projectId: workspaceMode === 'studio' ? projectId : null,
      botId,
    })
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#0A0A0A]">
      {/* Top context bar */}
      <div className="px-4 py-2.5 border-b border-[#262626] bg-[#161616] flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-8 h-8 rounded-full flex items-center justify-center text-[11.5px] font-bold shrink-0"
            style={{ backgroundColor: displayMeta.avatar_bg, color: displayMeta.avatar_text }}
          >
            {displayMeta.initials}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13.5px] font-semibold text-zinc-100 truncate">
                {useDefaultManager
                  ? (defaultManagerBotId ? managerLabel : '默认大管家（待指派）')
                  : (bot?.name ?? '未选择助手')}
              </span>
              <span
                className={`text-[10.5px] px-2 py-0.5 rounded-full border shrink-0 ${
                  workspaceMode === 'flow'
                    ? 'bg-[#8CE0C3]/15 border-[#8CE0C3]/35 text-[#8CE0C3]'
                    : 'bg-[#8CC8FF]/15 border-[#8CC8FF]/35 text-[#8CC8FF]'
                }`}
              >
                {workspaceMode === 'flow' ? '随行助手' : (projectName || '工程舱')}
              </span>
            </div>
            <div className="text-[11px] text-zinc-400 truncate mt-0.5">
              {workspaceMode === 'flow'
                ? (bot?.role || '轻量随行对话 · 独立人设与记忆')
                : `权限：${getStudioPermissionLabel(permOverride || projectPermission || 'accept-edits')}`}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            aria-label="选择对话模型"
            value={modelOverride}
            onChange={e => setModelOverride(e.target.value)}
            className="h-8 px-2.5 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[11.5px] text-zinc-200 outline-none focus:border-[#8CE0C3]/60 max-w-[168px]"
          >
            <option value="">
              模型：默认{bot?.default_model ? ` (${bot.default_model})` : ''}
            </option>
            {filteredModels.map(m => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>

          {workspaceMode === 'studio' ? (
            <select
              aria-label="本轮文件权限"
              value={permOverride}
              onChange={e => setPermOverride(e.target.value as '' | P1StudioPermissionMode)}
              className="h-8 px-2.5 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[11.5px] text-zinc-200 outline-none focus:border-cyan-500/60 max-w-[170px]"
            >
              <option value="">权限：跟随项目设置</option>
              {STUDIO_PERMISSION_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          ) : (
            <span className="hidden sm:inline-flex h-8 px-2.5 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[11px] text-zinc-400 items-center gap-1.5">
              <Shield size={11.5} className="text-[#8CE0C3]" />
              <span>仅对话不碰文件</span>
            </span>
          )}

          <button
            type="button"
            onClick={handleResetSession}
            title="开启全新对话"
            className="h-8 px-2.5 rounded-lg bg-[#0A0A0A] hover:bg-[#262626] border border-[#262626] text-[11.5px] text-zinc-200 inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Plus size={12} />
            <span>新对话</span>
          </button>

          {headerActions}
        </div>
      </div>

      {/* Warning if Studio default manager is not configured yet */}
      {useDefaultManager && !defaultManagerBotId && (
        <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/35 text-[12px] text-[#FCD34D] shrink-0">
          当前项目尚未指派默认大管家，请在右上角「项目设置」中指定一位成员，或在上方直接点击一位成员开始对话。
        </div>
      )}

      {/* Message list */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-5 flex flex-col gap-4">
        {messages.length === 0 ? (
          <div className="my-auto mx-auto max-w-[440px] text-center flex flex-col items-center gap-2.5 py-8">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center text-[16px] font-bold shadow-lg"
              style={{ backgroundColor: displayMeta.avatar_bg, color: displayMeta.avatar_text }}
            >
              {displayMeta.initials}
            </div>
            <div className="text-[15px] font-semibold text-zinc-100">
              {workspaceMode === 'flow'
                ? `你好，我是「${bot?.name ?? '随行助手'}」`
                : useDefaultManager
                  ? `欢迎进入「${projectName || '当前项目'}」工程舱`
                  : `与「${bot?.name ?? '项目成员'}」开始协作`}
            </div>
            <p className="text-[12.5px] text-zinc-400 leading-relaxed">
              {workspaceMode === 'flow'
                ? '随时问我任何问题，我会记住你的偏好与对话上下文，不干扰你的本地代码目录。'
                : '我已锚定当前项目工作目录，可直接协助梳理结构、阅读代码与推进开发任务。'}
            </p>
          </div>
        ) : (
          messages.map(msg => {
            if (msg.kind === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[78%] px-4 py-2.5 rounded-2xl rounded-tr-sm bg-[#262626] border border-[#343438] text-[13.5px] text-zinc-100 whitespace-pre-wrap break-words leading-relaxed">
                    {msg.text}
                  </div>
                </div>
              )
            }

            return (
              <div key={msg.id} className="flex flex-col gap-1.5 max-w-[85%]">
                <div className="flex items-center gap-2 text-[11.5px] text-zinc-400">
                  <span className="font-medium text-zinc-200">
                    {useDefaultManager ? managerLabel : (bot?.name || msg.botId || '助手')}
                  </span>
                  {msg.time && <span className="text-zinc-600">{msg.time}</span>}
                  {msg.isStreaming && (
                    <span className="text-[11px] text-[#8CE0C3]">
                      {phase === 'tool_running'
                        ? (toolDetail ? `正在调用工具：${toolDetail}` : '正在调用工具…')
                        : phase === 'responding'
                          ? '回复中…'
                          : '思考中…'}
                    </span>
                  )}
                </div>

                {msg.traceSteps && msg.traceSteps.length > 0 && <P1TraceBox steps={msg.traceSteps} />}

                {(msg.text || msg.isStreaming) && (
                  <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-[#161616] border border-[#262626] text-[13.5px] text-zinc-100 whitespace-pre-wrap break-words leading-relaxed">
                    {msg.text || (msg.isStreaming ? '…' : '')}
                    {msg.isStreaming && (
                      <span className="inline-block w-[2px] h-[13px] ml-1 bg-[#8CE0C3] align-middle animate-pulse" />
                    )}
                  </div>
                )}

                {msg.error && (
                  <div
                    data-p1-stream-error={msg.error.source ?? 'sse'}
                    className="px-3.5 py-2.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 text-[12px] text-rose-200 flex flex-col gap-2"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle size={14} className="text-[#EF4444] mt-0.5 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-rose-300">
                          {msg.error.source === 'http'
                            ? '请求未能发送'
                            : msg.error.source === 'stream_interrupted'
                              ? '连接意外中断'
                              : '回复生成中断'}
                        </div>
                        <div className="mt-1 text-zinc-200 leading-relaxed break-words">
                          {msg.error.message}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pl-5 flex-wrap">
                      {msg.error.code === 'ownership_error' && (
                        <button
                          type="button"
                          onClick={handleResetSession}
                          className="px-2.5 py-1 rounded-lg bg-[#161616] hover:bg-[#262626] border border-[#8CE0C3]/40 text-[11.5px] text-[#8CE0C3] cursor-pointer"
                        >
                          开启新对话
                        </button>
                      )}
                      {msg.error.retryable && (
                        <button
                          type="button"
                          onClick={() => handleRetryLastUser(msg.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#161616] hover:bg-[#262626] border border-[#262626] text-[11.5px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw size={11} />
                          <span>重试</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )
          })
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="px-4 py-3 border-t border-[#262626] bg-[#161616] flex items-end gap-2.5 shrink-0"
      >
        <textarea
          aria-label={workspaceMode === 'flow' ? '输入随行消息' : '输入工程对话消息'}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              handleSubmit()
            }
          }}
          rows={2}
          placeholder={
            workspaceMode === 'flow'
              ? '输入你想聊的内容…（Enter 发送，Shift+Enter 换行）'
              : '向工程舱发送指令或问题…（Enter 发送，Shift+Enter 换行）'
          }
          className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 placeholder:text-zinc-400 outline-none focus:border-[#8CE0C3]/60 resize-none"
        />
        {running ? (
          <button
            type="button"
            onClick={() => stopStream(scopeKey)}
            className="h-10 px-4 rounded-xl bg-[#EF4444]/15 hover:bg-[#EF4444]/25 border border-[#EF4444]/40 text-rose-200 text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <Square size={12} />
            <span>停止</span>
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSend}
            className={`h-10 px-4 rounded-xl text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer shrink-0 transition-colors ${
              workspaceMode === 'flow'
                ? 'bg-[#8CE0C3] hover:bg-[#7AD3B4] text-[#121418]'
                : 'bg-[#8CC8FF] hover:bg-[#78BAFA] text-[#121418]'
            }`}
          >
            <Send size={13} />
            <span>发送</span>
          </button>
        )}
      </form>
    </div>
  )
}
