import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertCircle,
  BarChart3,
  Clock,
  Columns2,
  Cpu,
  FileText,
  FolderOpen,
  Inbox,
  MessageSquare,
  MessageSquarePlus,
  Search,
  Settings,
  Terminal,
  Users,
  X,
} from 'lucide-react'
import { searchMessagesApi } from '../api/skybotApi'
import { useBotStore } from '../stores/botStore'
import { useChatStreamStore } from '../stores/chatStreamStore'
import { useInboxStore } from '../stores/inboxStore'
import { useStore } from '../store'
import type { MessageSearchGroup, MessageSearchHit } from '../types/api'

type SessionStatusKind = 'waiting' | 'running' | 'recent'

interface PaletteSessionItem {
  kind: 'session'
  key: string
  title: string
  subtitle: string
  statusKind: SessionStatusKind
  updatedAt: string
  isGroup: boolean
  sessionId?: string
  groupId?: string
  botId?: string
  projectId?: string | null
}

interface PaletteCommandItem {
  kind: 'command'
  key: string
  label: string
  hint: string
  keywords: string
  icon: 'new_chat' | 'split' | 'inbox' | 'usage' | 'automations' | 'plugins' | 'files' | 'settings'
  run: () => void
}

interface PaletteHitItem {
  kind: 'hit'
  key: string
  groupName: string
  hit: MessageSearchHit
}

type FlatEntry = PaletteSessionItem | PaletteCommandItem | PaletteHitItem

function renderHighlightedSnippet(snippet: string, spans: number[][]): React.ReactNode {
  if (!spans || spans.length === 0) return snippet
  const nodes: React.ReactNode[] = []
  let cursor = 0
  spans.forEach(([rawStart, rawEnd], idx) => {
    const start = Math.max(cursor, Math.min(snippet.length, rawStart))
    const end = Math.max(start, Math.min(snippet.length, rawEnd))
    if (start > cursor) {
      nodes.push(<span key={`t-${idx}-${cursor}`}>{snippet.slice(cursor, start)}</span>)
    }
    if (end > start) {
      nodes.push(
        <mark
          key={`m-${idx}-${start}`}
          className="bg-[#10B981]/25 text-[#6EE7B7] px-0.5 rounded font-medium"
        >
          {snippet.slice(start, end)}
        </mark>,
      )
    }
    cursor = end
  })
  if (cursor < snippet.length) {
    nodes.push(<span key={`tail-${cursor}`}>{snippet.slice(cursor)}</span>)
  }
  return nodes
}

function CommandIcon({ kind }: { kind: PaletteCommandItem['icon'] }) {
  switch (kind) {
    case 'new_chat':
      return <MessageSquarePlus size={14} className="text-[#10B981]" />
    case 'split':
      return <Columns2 size={14} className="text-sky-400" />
    case 'inbox':
      return <Inbox size={14} className="text-[#F59E0B]" />
    case 'usage':
      return <BarChart3 size={14} className="text-emerald-400" />
    case 'automations':
      return <Clock size={14} className="text-purple-400" />
    case 'plugins':
      return <Cpu size={14} className="text-cyan-400" />
    case 'files':
      return <FolderOpen size={14} className="text-zinc-300" />
    case 'settings':
      return <Settings size={14} className="text-zinc-300" />
  }
}

export const CommandPalette = memo(function CommandPalette() {
  const open = useStore(s => s.commandPaletteOpen)
  const setOpen = useStore(s => s.setCommandPaletteOpen)
  const setActiveView = useStore(s => s.setActiveView)
  const openSettings = useStore(s => s.openSettings)
  const splitEnabled = useStore(s => s.splitLayout.enabled)
  const toggleSplitScreen = useStore(s => s.toggleSplitScreen)

  const bots = useBotStore(s => s.bots)
  const sessions = useChatStreamStore(s => s.sessions)
  const groups = useChatStreamStore(s => s.groups)
  const projects = useChatStreamStore(s => s.projects)
  const selectedBotId = useChatStreamStore(s => s.selectedBotId)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const controllers = useChatStreamStore(s => s.controllers)
  const activeSessionByRun = useChatStreamStore(s => s.activeSessionByRun)
  const groupController = useChatStreamStore(s => s.groupController)
  const activeGroupId = useChatStreamStore(s => s.activeGroupId)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const openGroupChat = useChatStreamStore(s => s.openGroupChat)
  const createNewSession = useChatStreamStore(s => s.createNewSession)
  const loadSessions = useChatStreamStore(s => s.loadSessions)
  const loadGroups = useChatStreamStore(s => s.loadGroups)
  const inboxItems = useInboxStore(s => s.items)

  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const [searching, setSearching] = useState(false)
  const [searchGroups, setSearchGroups] = useState<MessageSearchGroup[]>([])
  const [searchTotal, setSearchTotal] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({})

  // Ctrl+K / Cmd+K 全局唤醒与 Esc 关闭
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        setOpen(!useStore.getState().commandPaletteOpen)
      } else if (e.key === 'Escape' && useStore.getState().commandPaletteOpen) {
        e.preventDefault()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setOpen])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setCursor(0)
    setSearchGroups([])
    setSearchTotal(0)
    void loadSessions()
    void loadGroups()
    const t = window.setTimeout(() => inputRef.current?.focus(), 40)
    return () => window.clearTimeout(t)
  }, [loadGroups, loadSessions, open])

  // 输入满 2 个字符触发历史对话正文全文检索
  useEffect(() => {
    if (!open) return
    const trimmed = query.trim()
    if (trimmed.length < 2) {
      setSearchGroups([])
      setSearchTotal(0)
      setSearching(false)
      return
    }
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => {
      setSearching(true)
      void searchMessagesApi(trimmed, 30, ctrl.signal)
        .then(res => {
          if (ctrl.signal.aborted) return
          setSearchGroups(res.groups ?? [])
          setSearchTotal(res.total ?? 0)
        })
        .catch(err => {
          if ((err as Error).name !== 'AbortError') {
            setSearchGroups([])
            setSearchTotal(0)
          }
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setSearching(false)
        })
    }, 160)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [open, query])

  // 1. 会话列表（等你处理 > 运行中 > 最近活跃）
  const sessionEntries: PaletteSessionItem[] = useMemo(() => {
    const botById = new Map(bots.map(b => [b.id, b.name]))
    const projById = new Map(projects.map(p => [p.id, p.name]))

    const waitingSessionIds = new Set<string>()
    const waitingGroupIds = new Set<string>()
    const runningInboxSessionIds = new Set<string>()
    const runningInboxGroupIds = new Set<string>()
    for (const it of inboxItems) {
      if (it.status === 'needs_you') {
        if (it.session_id) waitingSessionIds.add(it.session_id)
        if (it.group_id) waitingGroupIds.add(it.group_id)
      } else if (it.status === 'in_progress') {
        if (it.session_id) runningInboxSessionIds.add(it.session_id)
        if (it.group_id) runningInboxGroupIds.add(it.group_id)
      }
    }

    const activeRunSids = new Set<string>()
    for (const [bid, c] of Object.entries(controllers)) {
      if (c) activeRunSids.add(activeSessionByRun[bid] ?? `skybot-${bid}`)
    }

    const combined: PaletteSessionItem[] = []
    for (const s of sessions) {
      if (s.archived) continue
      const statusKind: SessionStatusKind = waitingSessionIds.has(s.session_id)
        ? 'waiting'
        : (activeRunSids.has(s.session_id) || runningInboxSessionIds.has(s.session_id))
          ? 'running'
          : 'recent'
      const bName = s.bot_id ? (botById.get(s.bot_id) ?? s.bot_id) : '个人助手'
      const pName = s.project_id ? (projById.get(s.project_id) ?? s.project_id) : '个人私信'
      combined.push({
        kind: 'session',
        key: `session:${s.session_id}`,
        title: s.title || s.session_id,
        subtitle: `${bName} · ${pName}`,
        statusKind,
        updatedAt: s.updated_at || '',
        isGroup: false,
        sessionId: s.session_id,
        botId: s.bot_id ?? undefined,
        projectId: s.project_id ?? null,
      })
    }

    for (const g of groups) {
      const isRun = (!!groupController && activeGroupId === g.id) || runningInboxGroupIds.has(g.id)
      const statusKind: SessionStatusKind = waitingGroupIds.has(g.id)
        ? 'waiting'
        : isRun
          ? 'running'
          : 'recent'
      const pName = g.project_id ? (projById.get(g.project_id) ?? g.project_id) : '团队群聊'
      combined.push({
        kind: 'session',
        key: `group:${g.id}`,
        title: g.name,
        subtitle: `群聊 · ${pName}`,
        statusKind,
        updatedAt: g.updated_at || '',
        isGroup: true,
        groupId: g.id,
        projectId: g.project_id ?? null,
      })
    }

    const rank: Record<SessionStatusKind, number> = { waiting: 0, running: 1, recent: 2 }
    combined.sort((a, b) => {
      const diff = rank[a.statusKind] - rank[b.statusKind]
      if (diff !== 0) return diff
      return (b.updatedAt || '').localeCompare(a.updatedAt || '')
    })

    const q = query.trim().toLowerCase()
    const filtered = q
      ? combined.filter(it => it.title.toLowerCase().includes(q) || it.subtitle.toLowerCase().includes(q))
      : combined
    return filtered.slice(0, q ? 8 : 6)
  }, [
    activeGroupId,
    activeSessionByRun,
    bots,
    controllers,
    groupController,
    groups,
    inboxItems,
    projects,
    query,
    sessions,
  ])

  // 2. 工作台命令
  const commandEntries: PaletteCommandItem[] = useMemo(() => {
    const allCommands: PaletteCommandItem[] = [
      {
        kind: 'command',
        key: 'cmd:new-chat',
        label: '新建对话会话',
        hint: '当前 Bot 开启新上下文',
        keywords: 'new chat session 新建 会话 对话',
        icon: 'new_chat',
        run: () => {
          createNewSession(selectedBotId, activeProjectId)
          setActiveView('chat')
        },
      },
      {
        kind: 'command',
        key: 'cmd:split',
        label: splitEnabled ? '关闭 1+1 轻分屏（恢复单栏）' : '开启 1+1 轻分屏（左右双栏对照）',
        hint: 'Ctrl + \\',
        keywords: 'split pane screen 1+1 分屏 双栏 对照',
        icon: 'split',
        run: () => {
          toggleSplitScreen()
          setActiveView('chat')
        },
      },
      {
        kind: 'command',
        key: 'cmd:inbox',
        label: '打开收件箱 / 待你处理队列',
        hint: '查看所有审批、提问与派活事项',
        keywords: 'inbox needs you 审批 待办 收件箱',
        icon: 'inbox',
        run: () => setActiveView('inbox'),
      },
      {
        kind: 'command',
        key: 'cmd:usage',
        label: '打开用量与成本账本',
        hint: '设置 › 用量账本 · 多维分析与 CSV',
        keywords: 'usage billing cost token csv 账本 用量 成本',
        icon: 'usage',
        run: () => openSettings('billing'),
      },
      {
        kind: 'command',
        key: 'cmd:automations',
        label: '打开自动化引擎',
        hint: '定时任务、自然语言创建与运行日志',
        keywords: 'automation cron schedule 定时 自动化',
        icon: 'automations',
        run: () => setActiveView('note'),
      },
      {
        kind: 'command',
        key: 'cmd:plugins',
        label: '打开统一插件中心（Skills / MCP / CLI）',
        hint: '管理技能、自定义 MCP 探活与元技能',
        keywords: 'plugin skill mcp cli 元技能 插件',
        icon: 'plugins',
        run: () => setActiveView('idea'),
      },
      {
        kind: 'command',
        key: 'cmd:files',
        label: '打开工作区文件 / 文档库',
        hint: '浏览工作目录文件与文档',
        keywords: 'files workspace docs 文件 文档',
        icon: 'files',
        run: () => setActiveView('files'),
      },
      {
        kind: 'command',
        key: 'cmd:settings',
        label: '打开设置中心',
        hint: '额度来源、Vault 保险库与本机 CLI',
        keywords: 'settings quota vault ai 设置 保险库 额度',
        icon: 'settings',
        run: () => openSettings('overview'),
      },
    ]

    const q = query.trim().toLowerCase()
    if (!q) return allCommands
    return allCommands.filter(
      cmd =>
        cmd.label.toLowerCase().includes(q)
        || cmd.hint.toLowerCase().includes(q)
        || cmd.keywords.toLowerCase().includes(q),
    )
  }, [activeProjectId, createNewSession, openSettings, query, selectedBotId, setActiveView, splitEnabled, toggleSplitScreen])

  // 3. 全文检索命中列表扁平化
  const hitEntries: PaletteHitItem[] = useMemo(() => {
    const out: PaletteHitItem[] = []
    for (const grp of searchGroups) {
      for (const hit of grp.hits) {
        out.push({
          kind: 'hit',
          key: hit.id,
          groupName: grp.project_name,
          hit,
        })
      }
    }
    return out
  }, [searchGroups])

  const flatEntries: FlatEntry[] = useMemo(
    () => [...sessionEntries, ...commandEntries, ...hitEntries],
    [commandEntries, hitEntries, sessionEntries],
  )

  useEffect(() => {
    setCursor(c => Math.min(Math.max(0, c), Math.max(0, flatEntries.length - 1)))
  }, [flatEntries.length])

  useEffect(() => {
    const activeItem = flatEntries[cursor]
    if (activeItem) {
      rowRefs.current[activeItem.key]?.scrollIntoView({ block: 'nearest' })
    }
  }, [cursor, flatEntries])

  function executeEntry(entry: FlatEntry) {
    if (entry.kind === 'session') {
      if (entry.isGroup && entry.groupId) {
        openGroupChat(entry.groupId)
      } else if (entry.sessionId) {
        openSingleChat(entry.botId ?? selectedBotId, entry.sessionId, entry.projectId ?? null)
      }
      setActiveView('chat')
    } else if (entry.kind === 'command') {
      entry.run()
    } else {
      const h = entry.hit
      if (h.source_type === 'group' && h.group_id) {
        openGroupChat(h.group_id)
      } else if (h.session_id) {
        openSingleChat(h.bot_id ?? selectedBotId, h.session_id, h.project_id ?? null)
      }
      setActiveView('chat')
    }
    setOpen(false)
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCursor(c => Math.min(c + 1, Math.max(0, flatEntries.length - 1)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCursor(c => Math.max(c - 1, 0))
    } else if (e.key === 'Enter' && flatEntries[cursor]) {
      e.preventDefault()
      executeEntry(flatEntries[cursor])
    }
  }

  if (!open) return null

  const trimmedQ = query.trim()
  let flatIdx = 0

  return (
    <div
      data-command-palette="true"
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh]"
      onClick={() => setOpen(false)}
    >
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" aria-hidden="true" />

      <div
        className="relative w-full max-w-[660px] mx-4 bg-[#161616] border border-[#262626] rounded-2xl shadow-[0_16px_48px_rgba(0,0,0,0.75)] overflow-hidden text-zinc-100"
        onClick={e => e.stopPropagation()}
      >
        {/* 顶部搜索输入栏 */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#262626] bg-[#0E0E0E]">
          <Search size={15} className="text-[#10B981] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => { setQuery(e.target.value); setCursor(0) }}
            onKeyDown={handleInputKeyDown}
            placeholder='搜索会话、工作台命令，或输入至少 2 字全文检索（支持空格分词与 "精确短语"）…'
            className="flex-1 bg-transparent text-[13.5px] text-zinc-100 placeholder:text-zinc-500 outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => { setQuery(''); inputRef.current?.focus() }}
              className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 cursor-pointer"
              title="清空"
            >
              <X size={13} />
            </button>
          )}
          <kbd className="text-[11px] text-zinc-500 border border-[#262626] bg-[#161616] rounded px-1.5 py-0.5 font-mono">
            Esc
          </kbd>
        </div>

        {/* 三类结果同屏滚动列表 */}
        <div className="max-h-[460px] overflow-y-auto py-2 space-y-3" role="listbox">
          {/* 1. 会话（等你处理 > 运行中 > 最近活跃） */}
          {sessionEntries.length > 0 && (
            <section>
              <div className="px-4 py-1 text-[11px] font-semibold text-zinc-500 uppercase tracking-wider flex items-center justify-between">
                <span>会话 · 按优先级（等你处理 &gt; 运行中 &gt; 最近活跃）</span>
              </div>
              <ul>
                {sessionEntries.map(item => {
                  const idx = flatIdx++
                  const selected = idx === cursor
                  return (
                    <li
                      key={item.key}
                      ref={el => { rowRefs.current[item.key] = el }}
                      role="option"
                      aria-selected={selected}
                      onClick={() => executeEntry(item)}
                      onMouseEnter={() => setCursor(idx)}
                      className={`flex items-center gap-3 px-4 py-2 cursor-pointer transition-colors ${
                        selected ? 'bg-[#262626]' : 'hover:bg-[#1f1f1f]'
                      }`}
                    >
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        item.statusKind === 'waiting'
                          ? 'bg-[#F59E0B]/15 text-[#F59E0B]'
                          : item.statusKind === 'running'
                            ? 'bg-[#10B981]/15 text-[#10B981]'
                            : 'bg-[#0A0A0A] border border-[#262626] text-zinc-400'
                      }`}>
                        {item.statusKind === 'waiting' ? (
                          <AlertCircle size={14} />
                        ) : item.statusKind === 'running' ? (
                          <Activity size={14} />
                        ) : item.isGroup ? (
                          <Users size={14} />
                        ) : (
                          <MessageSquare size={14} />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] text-zinc-100 truncate font-medium">{item.title}</div>
                        <div className="text-[11px] text-zinc-500 truncate">{item.subtitle}</div>
                      </div>
                      {item.statusKind === 'waiting' ? (
                        <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30 shrink-0">
                          等你处理
                        </span>
                      ) : item.statusKind === 'running' ? (
                        <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30 shrink-0">
                          运行中
                        </span>
                      ) : (
                        <span className="text-[10.5px] text-zinc-500 shrink-0">最近活跃</span>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          {/* 2. 工作台命令 */}
          {commandEntries.length > 0 && (
            <section>
              <div className="px-4 py-1 text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                工作台命令
              </div>
              <ul>
                {commandEntries.map(cmd => {
                  const idx = flatIdx++
                  const selected = idx === cursor
                  return (
                    <li
                      key={cmd.key}
                      ref={el => { rowRefs.current[cmd.key] = el }}
                      role="option"
                      aria-selected={selected}
                      onClick={() => executeEntry(cmd)}
                      onMouseEnter={() => setCursor(idx)}
                      className={`flex items-center gap-3 px-4 py-2 cursor-pointer transition-colors ${
                        selected ? 'bg-[#262626]' : 'hover:bg-[#1f1f1f]'
                      }`}
                    >
                      <div className="w-7 h-7 rounded-lg bg-[#0A0A0A] border border-[#262626] flex items-center justify-center shrink-0">
                        <CommandIcon kind={cmd.icon} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] text-zinc-100 truncate">{cmd.label}</div>
                        <div className="text-[11px] text-zinc-500 truncate">{cmd.hint}</div>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[10.5px] text-zinc-500 shrink-0">
                        <Terminal size={11} />
                        命令
                      </span>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          {/* 3. 历史对话正文全文检索（>=2 字符触发） */}
          {trimmedQ.length >= 2 && (
            <section data-palette-search-results="true">
              <div className="px-4 py-1 text-[11px] font-semibold text-zinc-500 uppercase tracking-wider flex items-center justify-between">
                <span>历史对话正文全文检索</span>
                <span className="font-mono text-[10.5px] text-zinc-500">
                  {searching ? '检索中…' : `${searchTotal} 条命中`}
                </span>
              </div>
              {!searching && searchGroups.length === 0 ? (
                <div className="px-4 py-3 text-[12px] text-zinc-500">
                  未在历史消息正文中找到同时匹配所有词项的内容（支持空格 AND 与英文 &quot;精确短语&quot;）。
                </div>
              ) : (
                searchGroups.map(grp => (
                  <div key={grp.project_id ?? '__personal__'} className="mb-1.5">
                    <div className="px-4 py-1 text-[11px] text-zinc-400 flex items-center gap-1.5 bg-[#0A0A0A]/60">
                      <FolderOpen size={11} className="text-[#10B981]" />
                      <span>{grp.project_name}</span>
                    </div>
                    <ul>
                      {grp.hits.map(hit => {
                        const hitKey = hit.id
                        const idx = flatIdx++
                        const selected = idx === cursor
                        const entry: PaletteHitItem = { kind: 'hit', key: hitKey, groupName: grp.project_name, hit }
                        return (
                          <li
                            key={hitKey}
                            ref={el => { rowRefs.current[hitKey] = el }}
                            role="option"
                            aria-selected={selected}
                            onClick={() => executeEntry(entry)}
                            onMouseEnter={() => setCursor(idx)}
                            className={`flex items-start gap-3 px-4 py-2 cursor-pointer transition-colors ${
                              selected ? 'bg-[#262626]' : 'hover:bg-[#1f1f1f]'
                            }`}
                          >
                            <div className="w-7 h-7 rounded-lg bg-[#0A0A0A] border border-[#262626] flex items-center justify-center shrink-0 mt-0.5 text-zinc-400">
                              <FileText size={13} />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 text-[12px]">
                                <span className="text-zinc-200 font-medium truncate">{hit.title}</span>
                                <span className="text-[10.5px] text-zinc-500 shrink-0">
                                  {hit.bot_name} · {hit.role === 'user' ? '主人' : '回复'}
                                </span>
                              </div>
                              <div className="text-[12px] text-zinc-400 mt-0.5 break-all leading-relaxed">
                                {renderHighlightedSnippet(hit.snippet, hit.match_spans)}
                              </div>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ))
              )}
            </section>
          )}

          {flatEntries.length === 0 && !searching && (
            <div className="px-4 py-8 text-center text-[13px] text-zinc-500">
              没有匹配的会话、命令或历史消息
            </div>
          )}
        </div>

        {/* 底部操作提示 */}
        <div className="flex items-center justify-between gap-4 px-4 py-2 border-t border-[#262626] bg-[#0E0E0E] text-[11px] text-zinc-500">
          <div className="flex items-center gap-3">
            <span><kbd className="border border-[#262626] rounded px-1 font-mono">↑↓</kbd> 选择</span>
            <span><kbd className="border border-[#262626] rounded px-1 font-mono">Enter</kbd> 直达或执行</span>
            <span><kbd className="border border-[#262626] rounded px-1 font-mono">Esc</kbd> 关闭</span>
          </div>
          <span className="text-zinc-600 hidden sm:inline">支持空格分词 AND 与 &quot;双引号精确短语&quot;</span>
        </div>
      </div>
    </div>
  )
})
