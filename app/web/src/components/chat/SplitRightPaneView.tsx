import { useEffect, useMemo, useState } from 'react'
import { FileCode2, FolderOpen, MessageSquare, Plus, Send, Square, X } from 'lucide-react'
import { fetchProjectFiles, readProjectFileApi, type ProjectFileNode } from '../../api/skybotApi'
import { useBotStore, toTeamBot } from '../../stores/botStore'
import { DEFAULT_BOT_ID, useChatStreamStore } from '../../stores/chatStreamStore'
import type { SplitRightPane } from '../../store'
import type { LiveMessage } from '../../types/api'
import { MessageStream } from './MessageStream'
import { DotAvatar } from './StatusIsland'

const EMPTY_MESSAGES: LiveMessage[] = []

function flattenFileNodes(nodes: ProjectFileNode[]): Array<{ path: string; name: string }> {
  const out: Array<{ path: string; name: string }> = []
  function walk(list: ProjectFileNode[]) {
    for (const n of list) {
      if (n.is_dir && n.children) {
        walk(n.children)
      } else if (!n.is_dir) {
        out.push({ path: n.path, name: n.name })
      }
    }
  }
  walk(nodes)
  return out
}

export interface SplitRightPaneViewProps {
  pane: SplitRightPane | null
  focused: boolean
  leftSessionId: string
  leftProjectId: string | null
  onFocus: () => void
  onChangePane: (next: SplitRightPane) => void
  onCloseSplit: () => void
  onOpenBotDrawer: (botId?: string) => void
  onOpenFilesDrawer: () => void
}

export function SplitRightPaneView({
  pane,
  focused,
  leftSessionId,
  leftProjectId,
  onFocus,
  onChangePane,
  onCloseSplit,
  onOpenBotDrawer,
  onOpenFilesDrawer,
}: SplitRightPaneViewProps) {
  const bots = useBotStore(s => s.bots)
  const sessions = useChatStreamStore(s => s.sessions)
  const projects = useChatStreamStore(s => s.projects)
  const allMessages = useChatStreamStore(s => s.messages)
  const allPhases = useChatStreamStore(s => s.phase)
  const allControllers = useChatStreamStore(s => s.controllers)
  const activeSessionByRun = useChatStreamStore(s => s.activeSessionByRun)
  const loadSessionMessages = useChatStreamStore(s => s.loadSessionMessages)
  const sendMessage = useChatStreamStore(s => s.sendMessage)
  const stopStream = useChatStreamStore(s => s.stopStream)
  const resolveApproval = useChatStreamStore(s => s.resolveApproval)

  const [draft, setDraft] = useState('')
  const [treeFiles, setTreeFiles] = useState<Array<{ path: string; name: string }>>([])
  const [fileLoading, setFileLoading] = useState(false)
  const [fileContent, setFileContent] = useState('')
  const [fileError, setFileError] = useState<string | null>(null)
  const [fileTruncated, setFileTruncated] = useState(false)

  const paneKind = pane?.kind ?? 'chat'
  const candidateSessions = useMemo(
    () => sessions.filter(s => !s.archived && s.session_id !== leftSessionId),
    [leftSessionId, sessions],
  )
  const fallbackSession = candidateSessions[0] ?? sessions.find(s => !s.archived)
  const targetBotId = pane?.botId ?? fallbackSession?.bot_id ?? bots[0]?.id ?? DEFAULT_BOT_ID
  const targetSessionId = pane?.sessionId ?? fallbackSession?.session_id ?? `split-${targetBotId}`
  const targetProjectId = pane?.projectId !== undefined ? pane.projectId : (leftProjectId ?? fallbackSession?.project_id ?? null)

  const botRec = bots.find(b => b.id === targetBotId) ?? bots[0]
  const rightPhase = allPhases[targetBotId] ?? 'idle'
  const rightRunning = !!allControllers[targetBotId] && (activeSessionByRun[targetBotId] ?? targetSessionId) === targetSessionId
  const botObj = botRec
    ? toTeamBot(botRec, rightRunning)
    : {
        id: targetBotId,
        name: targetBotId,
        role: '助手',
        baseRole: '助手',
        color: '#22D3EE',
        isLeader: false,
        status: rightRunning ? ('running' as const) : ('online' as const),
      }
  const rightMessages = allMessages[targetSessionId] ?? EMPTY_MESSAGES

  const previewProjectId = pane?.projectId ?? leftProjectId
  const previewProject = previewProjectId ? projects.find(p => p.id === previewProjectId) : undefined

  // 会话模式拉取右侧历史消息
  useEffect(() => {
    if (paneKind !== 'chat' || !targetSessionId) return
    void loadSessionMessages(targetSessionId, targetBotId)
  }, [loadSessionMessages, paneKind, targetBotId, targetSessionId])

  // 文件模式加载项目文件列表
  useEffect(() => {
    if (paneKind !== 'file' || !previewProjectId || !previewProject?.workspace_path) {
      setTreeFiles([])
      return
    }
    let active = true
    void fetchProjectFiles(previewProjectId, 5)
      .then(res => {
        if (!active) return
        const flat = flattenFileNodes(res.nodes ?? [])
        setTreeFiles(flat)
        if (!pane?.filePath && flat.length > 0) {
          onChangePane({
            kind: 'file',
            projectId: previewProjectId,
            filePath: flat[0].path,
          })
        }
      })
      .catch(() => {
        if (active) setTreeFiles([])
      })
    return () => { active = false }
  }, [onChangePane, pane?.filePath, paneKind, previewProject?.workspace_path, previewProjectId])

  // 文件模式读取具体文件内容
  useEffect(() => {
    if (paneKind !== 'file' || !previewProjectId || !pane?.filePath) {
      setFileContent('')
      setFileError(null)
      setFileTruncated(false)
      return
    }
    let active = true
    setFileLoading(true)
    setFileError(null)
    void readProjectFileApi(previewProjectId, pane.filePath)
      .then(res => {
        if (!active) return
        setFileContent(res.content)
        setFileTruncated(res.truncated)
      })
      .catch(err => {
        if (!active) return
        setFileError((err as Error).message || '读取文件失败')
        setFileContent('')
      })
      .finally(() => {
        if (active) setFileLoading(false)
      })
    return () => { active = false }
  }, [pane?.filePath, paneKind, previewProjectId])

  function handleSelectSession(sid: string) {
    if (sid === '__new_split__') {
      const freshId = `split-${targetBotId}-${Date.now().toString(36)}`
      onChangePane({
        kind: 'chat',
        sessionId: freshId,
        botId: targetBotId,
        projectId: leftProjectId,
      })
      return
    }
    const picked = sessions.find(s => s.session_id === sid)
    if (!picked) return
    onChangePane({
      kind: 'chat',
      sessionId: picked.session_id,
      botId: picked.bot_id ?? targetBotId,
      projectId: picked.project_id ?? null,
    })
  }

  function handleSendRight(e?: React.FormEvent) {
    e?.preventDefault()
    const clean = draft.trim()
    if (!clean || rightRunning) return
    setDraft('')
    void sendMessage(clean, {
      targetBotId,
      targetSessionId,
      targetProjectId,
    })
  }

  return (
    <div
      onMouseDown={onFocus}
      className="relative flex flex-col h-full w-full bg-[#0A0A0A] overflow-hidden"
    >
      {/* 聚焦栏顶边极细翡翠绿微光指示线 */}
      <div
        data-split-focus-bar="right"
        className={`h-[2px] w-full shrink-0 transition-all duration-200 ${
          focused
            ? 'bg-[#10B981] shadow-[0_0_8px_rgba(16,185,129,0.75)]'
            : 'bg-transparent'
        }`}
      />

      {/* 32px 极简窗格头（位于顶栏灵动岛让位区下方，避免被灵动岛与顶栏按钮遮挡） */}
      <div
        data-split-pane-header="right"
        className="mt-[54px] h-8 shrink-0 px-3 border-y border-[#262626]/90 bg-[#0E0E0E] flex items-center justify-between gap-2"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {paneKind === 'file' ? (
            <>
              <FileCode2 size={13} className="text-[#10B981] shrink-0" />
              <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] shrink-0" />
              {treeFiles.length > 0 ? (
                <select
                  value={pane?.filePath ?? ''}
                  onChange={e => onChangePane({ kind: 'file', projectId: previewProjectId, filePath: e.target.value })}
                  aria-label="选择右栏预览文件"
                  className="min-w-0 max-w-[220px] bg-transparent text-[11.5px] font-mono text-zinc-200 outline-none cursor-pointer truncate"
                >
                  {treeFiles.map(f => (
                    <option key={f.path} value={f.path} className="bg-[#161616] text-zinc-200">
                      {f.path}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-[11.5px] text-zinc-400 truncate">
                  {previewProject ? `${previewProject.name} · 文档预览` : '项目文档对照'}
                </span>
              )}
            </>
          ) : (
            <>
              <DotAvatar color={botObj.color} size={15} />
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  rightRunning
                    ? 'bg-cyan-400 animate-pulse'
                    : rightPhase === 'error'
                      ? 'bg-[#EF4444]'
                      : 'bg-[#10B981]'
                }`}
              />
              <select
                value={targetSessionId}
                onChange={e => handleSelectSession(e.target.value)}
                aria-label="切换右栏会话"
                className="min-w-0 max-w-[210px] bg-transparent text-[11.5px] text-zinc-200 outline-none cursor-pointer truncate"
              >
                {!sessions.some(s => s.session_id === targetSessionId) && (
                  <option value={targetSessionId} className="bg-[#161616] text-zinc-200">
                    {botObj.name} · 对照新会话
                  </option>
                )}
                {sessions
                  .filter(s => !s.archived)
                  .map(s => (
                    <option key={s.session_id} value={s.session_id} className="bg-[#161616] text-zinc-200">
                      {s.title || s.session_id}
                    </option>
                  ))}
                <option value="__new_split__" className="bg-[#161616] text-[#10B981]">
                  + 为 {botObj.name} 新建对照会话
                </option>
              </select>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="flex items-center p-0.5 rounded-md bg-[#161616] border border-[#262626] text-[10.5px]">
            <button
              type="button"
              onClick={() => onChangePane({
                kind: 'chat',
                sessionId: targetSessionId,
                botId: targetBotId,
                projectId: targetProjectId,
              })}
              className={`px-1.5 py-0.5 rounded inline-flex items-center gap-1 cursor-pointer ${
                paneKind === 'chat' ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <MessageSquare size={10} />
              会话
            </button>
            <button
              type="button"
              onClick={() => onChangePane({
                kind: 'file',
                projectId: previewProjectId,
                filePath: pane?.filePath,
              })}
              className={`px-1.5 py-0.5 rounded inline-flex items-center gap-1 cursor-pointer ${
                paneKind === 'file' ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <FolderOpen size={10} />
              文档
            </button>
          </div>

          {paneKind === 'chat' && (
            <button
              type="button"
              title="新建右栏对照会话"
              onClick={() => handleSelectSession('__new_split__')}
              className="p-1 rounded text-zinc-400 hover:text-[#10B981] hover:bg-[#161616] cursor-pointer"
            >
              <Plus size={12} />
            </button>
          )}

          <button
            type="button"
            data-split-close="true"
            title="关闭分屏，恢复单栏"
            onClick={e => { e.stopPropagation(); onCloseSplit() }}
            className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-[#161616] cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* 主体内容：右侧会话 B 或右侧项目文档 */}
      {paneKind === 'file' ? (
        <div className="flex-1 overflow-auto p-4 font-mono text-[12px] bg-[#0A0A0A]">
          {!previewProjectId || !previewProject?.workspace_path ? (
            <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-zinc-500 px-6">
              <FolderOpen size={24} className="text-zinc-600" />
              <div className="text-[13px] text-zinc-300">当前未进入绑定本地工作区的项目</div>
              <div className="text-[11.5px] text-zinc-500">
                请先在左侧选择绑定了文件夹的项目，或切回「会话」模式双开对照组。
              </div>
              <button
                type="button"
                onClick={() => onChangePane({ kind: 'chat', sessionId: targetSessionId, botId: targetBotId, projectId: targetProjectId })}
                className="mt-1 px-3 py-1.5 rounded-lg text-[12px] bg-[#161616] border border-[#262626] text-[#10B981] hover:border-[#10B981]/40 cursor-pointer"
              >
                切回会话对照
              </button>
            </div>
          ) : fileLoading ? (
            <div className="text-zinc-500 py-8 text-center">正在读取工作区文件…</div>
          ) : fileError ? (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300">{fileError}</div>
          ) : !pane?.filePath ? (
            <div className="text-zinc-500 py-8 text-center">请在上方下拉菜单选择要对照查看的文件</div>
          ) : (
            <div className="rounded-xl bg-[#111111] border border-[#262626] overflow-hidden">
              <div className="px-3 py-2 border-b border-[#262626] flex items-center justify-between text-[11px] text-zinc-400">
                <span>{pane.filePath}</span>
                {fileTruncated && <span className="text-[#F59E0B]">已截断前 32,000 字符</span>}
              </div>
              <pre className="p-3.5 text-[12px] leading-relaxed text-zinc-200 overflow-x-auto whitespace-pre-wrap break-words">
                {fileContent}
              </pre>
            </div>
          )}
        </div>
      ) : (
        <>
          <MessageStream
            key={`split-right-${targetSessionId}`}
            showTrace
            showHandoff
            onOpenBot={bid => onOpenBotDrawer(bid)}
            onOpenFiles={onOpenFilesDrawer}
            liveMessages={rightMessages}
            chatMode="single"
            bot={botObj}
            hasTopBanner
            running={rightRunning}
            onResolveApproval={(approvalId, decision, scope) => { void resolveApproval(approvalId, decision, scope) }}
            welcomeNode={
              <div className="py-12 text-center text-[12.5px] text-zinc-500">
                右栏会话 · {botObj.name}，可在下方独立发送指令并行对照。
              </div>
            }
          />
          <form
            onSubmit={handleSendRight}
            className="px-3 pb-3 pt-2 border-t border-[#262626] bg-[#0A0A0A] flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={draft}
              onFocus={onFocus}
              onChange={e => setDraft(e.target.value)}
              placeholder={`向 ${botObj.name} 发送右栏对照消息…`}
              className="flex-1 px-3 py-2 rounded-xl bg-[#161616] border border-[#262626] text-[12.5px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#10B981]"
            />
            {rightRunning ? (
              <button
                type="button"
                onClick={() => stopStream(targetBotId)}
                className="p-2 rounded-xl bg-[#EF4444]/15 border border-[#EF4444]/35 text-[#FCA5A5] cursor-pointer"
                title="停止右栏生成"
              >
                <Square size={14} />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!draft.trim()}
                className="p-2 rounded-xl bg-[#10B981] text-[#0A0A0A] hover:bg-[#34D399] disabled:opacity-40 cursor-pointer"
                title="发送"
              >
                <Send size={14} />
              </button>
            )}
          </form>
        </>
      )}
    </div>
  )
}
