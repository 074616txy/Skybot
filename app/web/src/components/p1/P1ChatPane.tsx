import { useEffect, useMemo, useRef, useState } from 'react'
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

const EMPTY_MSGS: LiveMessage[] = []

const STUDIO_PERM_OPTS: ReadonlyArray<{ value: '' | P1StudioPermissionMode; label: string }> = [
  { value: '', label: '跟随项目/Bot 上限' },
  { value: 'own', label: 'own（仅 local_calculate）' },
  { value: 'ask', label: 'ask（仅 local_calculate）' },
  { value: 'accept-edits', label: 'accept-edits（允许只读工程文件）' },
  { value: 'auto', label: 'auto（允许只读工程文件）' },
  { value: 'full-access', label: 'full-access（仍禁止写与命令）' },
]

export interface P1ChatPaneProps {
  workspaceMode: P1WorkspaceMode
  projectId?: string | null
  projectName?: string | null
  projectPermission?: P1StudioPermissionMode | null
  defaultManagerBotId?: string | null
  /** In Studio mode, null means omit bot_id to fall back to default_manager_bot. */
  bot: P1BotView | null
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
        <Wrench size={11} className="text-zinc-500 shrink-0" />
        <span className="flex-1">工具轨迹 · {steps.length} 步</span>
        <ChevronDown size={11} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-1 pl-3 border-l border-[#262626] flex flex-col gap-1 py-1">
          {steps.map((s, idx) => (
            <div key={idx} className="text-[11px] font-mono text-zinc-400 flex items-start gap-2">
              <span className="text-cyan-300 shrink-0">{s.tool}</span>
              <span className="text-zinc-500 flex-1 min-w-0 break-all">{s.args}</span>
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
  bot,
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

  const displayMeta = bot
    ? deriveBotDisplayMeta(bot.id, bot.name)
    : deriveBotDisplayMeta(defaultManagerBotId || 'manager', defaultManagerBotId || '默认管理者')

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
      <div className="px-4 py-2.5 border-b border-[#262626] bg-[#0F1013] flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0"
            style={{ backgroundColor: displayMeta.avatar_bg, color: displayMeta.avatar_text }}
          >
            {displayMeta.initials}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13px] font-semibold text-zinc-100 truncate">
                {useDefaultManager
                  ? `默认管理者回退${defaultManagerBotId ? `（${defaultManagerBotId}）` : '（未设置）'}`
                  : (bot?.name ?? '未选择 Bot')}
              </span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded-full border shrink-0 ${
                  workspaceMode === 'flow'
                    ? 'bg-[#10B981]/12 border-[#10B981]/35 text-[#6EE7B7]'
                    : 'bg-cyan-500/12 border-cyan-500/35 text-cyan-300'
                }`}
              >
                {workspaceMode === 'flow' ? 'Flow · API' : `Studio · ${projectName || projectId}`}
              </span>
            </div>
            <div className="text-[10.5px] font-mono text-zinc-500 truncate">
              session: {sessionId}
              {useDefaultManager && ' · 省略 bot_id'}
              {bot?.provider ? ` · provider: ${bot.provider}` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            aria-label="模型覆盖"
            value={modelOverride}
            onChange={e => setModelOverride(e.target.value)}
            className="h-7 px-2 rounded-lg bg-[#14151A] border border-[#262626] text-[11px] text-zinc-200 outline-none focus:border-[#10B981]/60 max-w-[170px]"
          >
            <option value="">
              模型：默认{bot?.default_model ? ` (${bot.default_model})` : ''}
            </option>
            {filteredModels.map(m => (
              <option key={m.id} value={m.id}>
                {m.label} ({m.id})
              </option>
            ))}
          </select>

          {workspaceMode === 'studio' ? (
            <select
              aria-label="本轮权限上限"
              value={permOverride}
              onChange={e => setPermOverride(e.target.value as '' | P1StudioPermissionMode)}
              className="h-7 px-2 rounded-lg bg-[#14151A] border border-[#262626] text-[11px] text-zinc-200 outline-none focus:border-cyan-500/60 max-w-[180px]"
            >
              {STUDIO_PERM_OPTS.map(opt => (
                <option key={opt.value || 'inherit'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          ) : (
            <span className="h-7 px-2 rounded-lg bg-[#111316] border border-[#262626] text-[10.5px] text-zinc-400 inline-flex items-center gap-1">
              <Shield size={11} className="text-[#10B981]" />
              <span>仅 local_calculate</span>
            </span>
          )}

          <button
            type="button"
            onClick={handleResetSession}
            title="开启全新隔离会话 ID"
            className="h-7 px-2.5 rounded-lg bg-[#161616] hover:bg-[#202026] border border-[#262626] text-[11px] text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus size={11} />
            <span>新会话</span>
          </button>
        </div>
      </div>

      {/* Warning if Studio default manager is not configured yet */}
      {useDefaultManager && !defaultManagerBotId && (
        <div className="mx-4 mt-3 px-3 py-2 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/35 text-[11.5px] text-[#FCD34D] shrink-0">
          当前项目尚未指派 <code className="font-mono">default_manager_bot</code>。你仍可测试发送以验证服务端 422 报错，或前往「项目配置」指派默认管理者。
        </div>
      )}

      {/* Message list */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 flex flex-col gap-4">
        {messages.length === 0 ? (
          <div className="my-auto mx-auto max-w-[440px] text-center flex flex-col items-center gap-2 py-8">
            <div
              className="w-11 h-11 rounded-2xl flex items-center justify-center text-[15px] font-bold"
              style={{ backgroundColor: displayMeta.avatar_bg, color: displayMeta.avatar_text }}
            >
              {displayMeta.initials}
            </div>
            <div className="text-[14px] font-medium text-zinc-200">
              {workspaceMode === 'flow'
                ? `与个人 Bot「${bot?.name ?? ''}」开始 Flow 对话`
                : useDefaultManager
                  ? `与项目「${projectName || projectId}」默认管理者对话`
                  : `与项目 Bot「${bot?.name ?? ''}」开始 Studio 对话`}
            </div>
            <p className="text-[12px] text-zinc-500 leading-relaxed">
              {workspaceMode === 'flow'
                ? '使用 P1 Flow 流式通道（workspace_mode: "flow"，不传 project_id，仅 API 通道，自动读取个人 SOUL.md / MEMORY.md）。'
                : '使用 P1 Studio 流式通道（workspace_mode: "studio"，自动绑定项目目录围栏与权限上限，独立 session_id 隔离）。'}
            </p>
          </div>
        ) : (
          messages.map(msg => {
            if (msg.kind === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[78%] px-3.5 py-2.5 rounded-2xl rounded-tr-sm bg-[#18181D] border border-[#2A2A32] text-[13.5px] text-zinc-100 whitespace-pre-wrap break-words leading-relaxed">
                    {msg.text}
                  </div>
                </div>
              )
            }

            return (
              <div key={msg.id} className="flex flex-col gap-1.5 max-w-[85%]">
                <div className="flex items-center gap-2 text-[11.5px] text-zinc-400">
                  <span className="font-medium text-zinc-200">
                    {msg.botId || (useDefaultManager ? (defaultManagerBotId || '默认管理者') : bot?.name || 'Bot')}
                  </span>
                  {msg.time && <span className="text-zinc-600">{msg.time}</span>}
                  {msg.isStreaming && (
                    <span className="text-[10.5px] text-cyan-300">
                      {phase === 'tool_running'
                        ? (toolDetail ? `工具执行中：${toolDetail}` : '工具执行中…')
                        : phase === 'responding'
                          ? '回复中…'
                          : '思考中…'}
                    </span>
                  )}
                </div>

                {msg.traceSteps && msg.traceSteps.length > 0 && <P1TraceBox steps={msg.traceSteps} />}

                {(msg.text || msg.isStreaming) && (
                  <div className="px-3.5 py-2.5 rounded-2xl rounded-tl-sm bg-[#111216] border border-[#24262D] text-[13.5px] text-zinc-100 whitespace-pre-wrap break-words leading-relaxed">
                    {msg.text || (msg.isStreaming ? '…' : '')}
                    {msg.isStreaming && (
                      <span className="inline-block w-[2px] h-[13px] ml-1 bg-cyan-400 align-middle animate-pulse" />
                    )}
                  </div>
                )}

                {msg.error && (
                  <div
                    data-p1-stream-error={msg.error.source ?? 'sse'}
                    className="px-3.5 py-2.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/40 text-[12px] text-rose-200 flex flex-col gap-2"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle size={14} className="text-[#EF4444] mt-0.5 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-rose-300 flex items-center gap-1.5 flex-wrap">
                          <span>
                            {msg.error.source === 'http'
                              ? `开流前 HTTP 报错${msg.error.httpStatus ? ` (${msg.error.httpStatus})` : ''}`
                              : msg.error.source === 'stream_interrupted'
                                ? '流式连接提前中断'
                                : '流式 SSE 报错'}
                          </span>
                          {msg.error.code && (
                            <span className="px-1.5 py-0.5 rounded bg-black/35 font-mono text-[10.5px] text-rose-200">
                              {msg.error.code}
                            </span>
                          )}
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
                          className="px-2.5 py-1 rounded-lg bg-[#161616] hover:bg-[#222228] border border-cyan-500/40 text-[11px] text-cyan-200 cursor-pointer"
                        >
                          换一个新会话 ID
                        </button>
                      )}
                      {msg.error.retryable && (
                        <button
                          type="button"
                          onClick={() => handleRetryLastUser(msg.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#161616] hover:bg-[#222228] border border-[#262626] text-[11px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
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
        className="px-4 py-3 border-t border-[#262626] bg-[#0D0E11] flex items-end gap-2 shrink-0"
      >
        <textarea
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
              ? '输入 Flow 消息（Enter 发送，Shift+Enter 换行）'
              : '输入 Studio 工程消息（Enter 发送，Shift+Enter 换行）'
          }
          className="flex-1 px-3 py-2 rounded-xl bg-[#14151A] border border-[#262626] text-[13px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60 resize-none"
        />
        {running ? (
          <button
            type="button"
            onClick={() => stopStream(scopeKey)}
            className="h-10 px-3.5 rounded-xl bg-[#EF4444]/15 hover:bg-[#EF4444]/25 border border-[#EF4444]/45 text-rose-200 text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Square size={12} />
            <span>停止</span>
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSend}
            className={`h-10 px-4 rounded-xl text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer shrink-0 ${
              workspaceMode === 'flow'
                ? 'bg-[#10B981] hover:bg-[#059669] text-[#0A0A0A]'
                : 'bg-cyan-500 hover:bg-cyan-400 text-[#0A0A0A]'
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
