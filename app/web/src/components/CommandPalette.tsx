import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  BookMarked,
  CheckSquare,
  Clock,
  MessageSquare,
  Search,
  X,
} from 'lucide-react'
import { useStore } from '../store'
import { useP1WorkspaceStore } from '../stores/p1WorkspaceStore'
import { useInboxStore } from '../stores/inboxStore'
import { useShellStore } from '../stores/shellStore'
import { FlowTwinSparkIcon, StudioPrecisionCubeIcon } from './shell/SkybotIcons'

type SearchScope = 'all' | 'flow' | 'studio' | 'tasks' | 'library'

interface SearchResultItem {
  id: string
  space: 'flow' | 'studio'
  kind: 'chat' | 'task' | 'library'
  title: string
  summary: string
  relativeTime: string
  targetBotId?: string
  targetProjectId?: string
}

const SCOPE_TABS: ReadonlyArray<{ id: SearchScope; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'flow', label: 'Flow' },
  { id: 'studio', label: 'Studio' },
  { id: 'tasks', label: '事项' },
  { id: 'library', label: '资料' },
]

const FALLBACK_RECENT_ITEMS: SearchResultItem[] = [
  {
    id: 'recent-flow-main',
    space: 'flow',
    kind: 'chat',
    title: '随行助手 · 日常灵感与调研',
    summary: '已整理今日阅读摘录与待办拆解草案，随时继续追问',
    relativeTime: '13分钟前',
    targetBotId: 'skybot-flow',
  },
  {
    id: 'recent-studio-skybot',
    space: 'studio',
    kind: 'chat',
    title: 'Skybot 双空间前端重构 · 工程大管家',
    summary: '完成三原境柔光配色、NavRail 流体拉伸开关与右侧停靠栏对齐',
    relativeTime: '28分钟前',
  },
  {
    id: 'recent-task-review',
    space: 'studio',
    kind: 'task',
    title: '核对 /api/p1/ 接口联调与构建验收',
    summary: '待处理 · 包含 2 项自动化检测与前端构建产物自检',
    relativeTime: '1小时前',
  },
  {
    id: 'recent-lib-arch',
    space: 'flow',
    kind: 'library',
    title: 'skybot 左侧侧边栏架构规范.md',
    summary: '已挂载本地资料目录 · 支持对话内 @ 引用检索',
    relativeTime: '2小时前',
  },
]

function highlightText(text: string, query: string): React.ReactNode {
  const q = query.trim()
  if (!q) return text
  const idx = text.toLowerCase().indexOf(q.toLowerCase())
  if (idx === -1) return text
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-[#DCE4F2]/25 text-[#DCE4F2] rounded px-0.5 font-medium">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  )
}

function formatRelativeTime(iso?: string): string {
  if (!iso) return '刚刚'
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return '刚刚'
  const diffMin = Math.max(1, Math.floor((Date.now() - ts) / 60000))
  if (diffMin < 60) return `${diffMin}分钟前`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}小时前`
  return `${Math.floor(diffHr / 24)}天前`
}

/**
 * 全局搜索居中浮层（复刻 Muse 全局搜索）
 * - 宽 560px，深炭灰磨砂浮层，遮罩 rgba(0,0,0,0.45)
 * - Ctrl+K / Cmd+K 呼出，↑ / ↓ / Enter / Esc 键盘导航
 * - 空输入默认态：「最近访问」列表（空间专属色标徽章 + 标题 + 摘要 + 相对时间）
 * - 输入检索态：范围筛选胶囊（全部 | Flow | Studio | 事项 | 资料）+ 防抖请求 GET /api/p1/search + 本地兜底
 */
export const CommandPalette = memo(function CommandPalette() {
  const open = useStore(s => s.commandPaletteOpen)
  const setOpen = useStore(s => s.setCommandPaletteOpen)
  const workspaceMode = useStore(s => s.workspaceMode)
  const setWorkspaceMode = useStore(s => s.setWorkspaceMode)
  const setActiveView = useStore(s => s.setActiveView)
  const setSpaceTransition = useShellStore(s => s.setSpaceTransition)

  const flowBots = useP1WorkspaceStore(s => s.flowBots)
  const studioProjects = useP1WorkspaceStore(s => s.studioProjects)
  const setSelectedFlowBotId = useP1WorkspaceStore(s => s.setSelectedFlowBotId)
  const setSelectedStudioProjectId = useP1WorkspaceStore(s => s.setSelectedStudioProjectId)
  const inboxItems = useInboxStore(s => s.items)

  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<SearchScope>('all')
  const [cursor, setCursor] = useState(0)
  const [remoteItems, setRemoteItems] = useState<SearchResultItem[]>([])
  const [loading, setLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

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
    setScope('all')
    setCursor(0)
    setRemoteItems([])
    const t = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(t)
  }, [open])

  // 输入检索态：防抖请求 GET /api/p1/search
  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (!q) {
      setRemoteItems([])
      setLoading(false)
      return
    }
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => {
      setLoading(true)
      const params = new URLSearchParams({ q, scope })
      void fetch(`/api/p1/search?${params.toString()}`, { signal: ctrl.signal })
        .then(async res => {
          if (!res.ok) return []
          const data = (await res.json()) as { items?: Array<Record<string, unknown>> }
          const list = Array.isArray(data?.items) ? data.items : []
          return list.map((raw, idx): SearchResultItem => ({
            id: String(raw.id ?? `remote-${idx}`),
            space: raw.space === 'studio' ? 'studio' : 'flow',
            kind: raw.kind === 'task' ? 'task' : raw.kind === 'library' ? 'library' : 'chat',
            title: String(raw.title ?? '未命名结果'),
            summary: String(raw.snippet ?? raw.summary ?? ''),
            relativeTime: formatRelativeTime(typeof raw.updated_at === 'string' ? raw.updated_at : undefined),
            targetBotId: typeof raw.bot_id === 'string' ? raw.bot_id : undefined,
            targetProjectId: typeof raw.project_id === 'string' ? raw.project_id : undefined,
          }))
        })
        .then(mapped => {
          if (!ctrl.signal.aborted) setRemoteItems(mapped)
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setRemoteItems([])
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false)
        })
    }, 180)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [open, query, scope])

  // 本地构造的最近访问 & 兜底索引
  const localCorpus = useMemo<SearchResultItem[]>(() => {
    const out: SearchResultItem[] = []
    for (const bot of flowBots) {
      out.push({
        id: `flow-bot:${bot.id}`,
        space: 'flow',
        kind: 'chat',
        title: bot.name,
        summary: bot.role || 'Flow 随行助手 · 独立长期记忆',
        relativeTime: '刚刚',
        targetBotId: bot.id,
      })
    }
    for (const proj of studioProjects) {
      out.push({
        id: `studio-proj:${proj.project_id}`,
        space: 'studio',
        kind: 'chat',
        title: proj.name,
        summary: `工程目录 · ${proj.workspace_root}`,
        relativeTime: '15分钟前',
        targetProjectId: proj.project_id,
      })
    }
    for (const item of inboxItems.slice(0, 6)) {
      out.push({
        id: `task:${item.id}`,
        space: item.project_id ? 'studio' : 'flow',
        kind: 'task',
        title: item.title,
        summary: item.body || '异步任务与待办事项',
        relativeTime: formatRelativeTime(item.updated_at),
        targetProjectId: item.project_id ?? undefined,
      })
    }
    if (out.length === 0) return FALLBACK_RECENT_ITEMS
    return out
  }, [flowBots, studioProjects, inboxItems])

  const displayItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) {
      return localCorpus.slice(0, 7)
    }

    const merged = [...remoteItems]
    const existingIds = new Set(merged.map(m => m.id))
    for (const item of localCorpus) {
      if (existingIds.has(item.id)) continue
      if (
        item.title.toLowerCase().includes(q)
        || item.summary.toLowerCase().includes(q)
      ) {
        merged.push(item)
      }
    }

    return merged.filter(item => {
      if (scope === 'all') return true
      if (scope === 'flow') return item.space === 'flow'
      if (scope === 'studio') return item.space === 'studio'
      if (scope === 'tasks') return item.kind === 'task'
      if (scope === 'library') return item.kind === 'library'
      return true
    })
  }, [query, scope, remoteItems, localCorpus])

  useEffect(() => {
    setCursor(c => Math.min(Math.max(0, c), Math.max(0, displayItems.length - 1)))
  }, [displayItems.length])

  function handleSelect(item: SearchResultItem) {
    if (item.space !== workspaceMode) {
      setSpaceTransition(item.space === 'studio' ? 'down' : 'up')
      setWorkspaceMode(item.space)
    }
    if (item.kind === 'task') {
      setActiveView('tasks')
    } else if (item.kind === 'library') {
      setActiveView('library')
    } else {
      if (item.space === 'flow' && item.targetBotId) {
        setSelectedFlowBotId(item.targetBotId)
      }
      if (item.space === 'studio' && item.targetProjectId) {
        setSelectedStudioProjectId(item.targetProjectId)
      }
      setActiveView('chat')
    }
    setOpen(false)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCursor(c => Math.min(c + 1, Math.max(0, displayItems.length - 1)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCursor(c => Math.max(c - 1, 0))
    } else if (e.key === 'Enter' && displayItems[cursor]) {
      e.preventDefault()
      handleSelect(displayItems[cursor])
    }
  }

  if (!open) return null

  const hasQuery = query.trim().length > 0

  return (
    <div
      data-command-palette="true"
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[12vh]"
      onMouseDown={e => {
        if (e.target === e.currentTarget) setOpen(false)
      }}
    >
      {/* 微暗遮罩 rgba(0,0,0,0.45)：点击任意空白遮罩区关闭浮层 */}
      <div
        className="absolute inset-0 bg-black/45 backdrop-blur-[3px]"
        aria-hidden="true"
        onMouseDown={() => setOpen(false)}
      />

      {/* 居中 560px 深炭灰磨砂浮层 */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="全局搜索"
        style={{ width: '100%', maxWidth: 560 }}
        className="relative mx-4 rounded-[16px] bg-[#222630]/95 backdrop-blur-xl border border-white/[0.1] shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden text-[#E8ECF4]"
      >
        {/* 搜索输入框 */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
          <Search size={16} className="text-[#DCE4F2] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => {
              setQuery(e.target.value)
              setCursor(0)
            }}
            onKeyDown={handleKeyDown}
            placeholder="跨 Flow 与 Studio 检索对话、事项与资料…"
            className="flex-1 bg-transparent text-[13.5px] text-[#E8ECF4] placeholder:text-zinc-400 outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                inputRef.current?.focus()
              }}
              className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 cursor-pointer"
              aria-label="清空输入"
            >
              <X size={14} />
            </button>
          )}
          <kbd className="px-1.5 py-0.5 rounded bg-[#1A1D24] border border-white/[0.1] text-[10.5px] font-mono text-zinc-400">
            Esc
          </kbd>
        </div>

        {/* 输入检索态：范围筛选胶囊 */}
        {hasQuery && (
          <div className="px-4 py-2 border-b border-white/[0.07] bg-[#1A1D24]/70 flex items-center gap-1.5 overflow-x-auto">
            {SCOPE_TABS.map(tab => {
              const active = scope === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setScope(tab.id)
                    setCursor(0)
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11.5px] transition-colors cursor-pointer shrink-0 ${
                    active
                      ? 'bg-[#DCE4F2]/[0.15] text-[#DCE4F2] border border-[#DCE4F2]/35 font-medium'
                      : 'text-zinc-400 hover:text-zinc-200 border border-transparent hover:bg-white/[0.05]'
                  }`}
                >
                  {tab.label}
                </button>
              )
            })}
            {loading && (
              <span className="ml-auto text-[11px] text-zinc-400">检索中…</span>
            )}
          </div>
        )}

        {/* 结果列表 */}
        <div className="max-h-[400px] overflow-y-auto py-2">
          <div className="px-4 py-1 text-[11px] font-medium text-zinc-400 flex items-center justify-between">
            <span>{hasQuery ? '匹配结果' : '最近访问'}</span>
            <span className="tabular-nums text-[10.5px]">{displayItems.length} 条</span>
          </div>

          {displayItems.length === 0 ? (
            <div className="px-4 py-10 text-center text-[12.5px] text-zinc-400">
              未找到与「{query}」匹配的对话、事项或资料
            </div>
          ) : (
            <ul role="listbox" className="px-2 flex flex-col gap-0.5">
              {displayItems.map((item, idx) => {
                const selected = idx === cursor
                const isStudio = item.space === 'studio'
                const badgeColor = isStudio ? '#8CC8FF' : '#8CE0C3'
                const badgeBg = isStudio ? 'rgba(140, 200, 255, 0.14)' : 'rgba(140, 224, 195, 0.14)'

                return (
                  <li
                    key={item.id}
                    role="option"
                    aria-selected={selected}
                    onMouseEnter={() => setCursor(idx)}
                    onClick={() => handleSelect(item)}
                    className={`flex items-center gap-3 px-2.5 py-2 rounded-[10px] cursor-pointer transition-colors ${
                      selected ? 'bg-white/[0.09]' : 'hover:bg-white/[0.05]'
                    }`}
                  >
                    {/* 空间专属色标徽章 */}
                    <span
                      style={{ color: badgeColor, backgroundColor: badgeBg, borderColor: `${badgeColor}40` }}
                      className="w-7 h-7 rounded-[8px] border flex items-center justify-center shrink-0"
                      title={isStudio ? 'Studio 工程舱' : 'Flow 随行空间'}
                    >
                      {item.kind === 'task' ? (
                        <CheckSquare size={13.5} />
                      ) : item.kind === 'library' ? (
                        <BookMarked size={13.5} />
                      ) : isStudio ? (
                        <StudioPrecisionCubeIcon size={14} />
                      ) : (
                        <FlowTwinSparkIcon size={14} />
                      )}
                    </span>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[12.5px] font-medium text-[#E8ECF4] truncate">
                          {highlightText(item.title, query)}
                        </span>
                        <span
                          style={{ color: badgeColor, backgroundColor: badgeBg }}
                          className="px-1.5 py-0.2 rounded text-[9.5px] font-medium shrink-0"
                        >
                          {isStudio ? 'Studio' : 'Flow'}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-zinc-400 truncate mt-0.5 flex items-center gap-1">
                        {item.kind === 'chat' && <MessageSquare size={10.5} className="shrink-0 text-zinc-400" />}
                        <span className="truncate">{highlightText(item.summary, query)}</span>
                      </div>
                    </div>

                    <span className="text-[10.5px] text-zinc-400 inline-flex items-center gap-1 shrink-0 tabular-nums">
                      <Clock size={10.5} />
                      <span>{item.relativeTime}</span>
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {/* 底部键盘引导 */}
        <div className="px-4 py-2 border-t border-white/[0.08] bg-[#1A1D24]/80 flex items-center justify-between text-[11px] text-zinc-400">
          <div className="flex items-center gap-3">
            <span><kbd className="px-1 rounded bg-[#222630] border border-white/[0.1] font-mono">↑↓</kbd> 移动</span>
            <span><kbd className="px-1 rounded bg-[#222630] border border-white/[0.1] font-mono">Enter</kbd> 直达目标</span>
          </div>
          <span>自动切换所属空间</span>
        </div>
      </div>
    </div>
  )
})
