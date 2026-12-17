import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  BookMarked,
  CheckSquare,
  Clock,
  MessageSquare,
  Search,
  X,
} from 'lucide-react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { getP1ErrorMessage, searchP1 } from '../api/p1Api'
import { useStore } from '../store'
import { useChatStreamStore } from '../stores/chatStreamStore'
import { useP1WorkspaceStore } from '../stores/p1WorkspaceStore'
import { useShellStore } from '../stores/shellStore'
import type {
  P1SearchHitBase,
  P1SearchHitType,
  P1SearchMatch,
  P1SearchScope,
  P1SearchVisit,
  P1WorkspaceMode,
} from '../types/p1Api'
import { FlowTwinSparkIcon, StudioPrecisionCubeIcon } from './shell/SkybotIcons'

const SOFT_EASE_OUT: [number, number, number, number] = [0.16, 1, 0.3, 1]
const SOFT_EASE_EXIT: [number, number, number, number] = [0.4, 0, 0.2, 1]

const FLUID_HIGHLIGHT_SPRING = {
  type: 'spring' as const,
  stiffness: 430,
  damping: 36,
  mass: 0.68,
}

type SearchScope = P1SearchScope

interface SearchResultItem {
  id: string
  space: P1WorkspaceMode
  workspaceMode: P1WorkspaceMode | null
  type: P1SearchHitType
  title: string
  summary: string
  highlight?: string
  relativeTime: string
  botId: string | null
  projectId: string | null
  sessionId: string | null
}

const SCOPE_TABS: ReadonlyArray<{ id: SearchScope; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'flow', label: 'Flow' },
  { id: 'studio', label: 'Studio' },
  { id: 'tasks', label: '事项' },
  { id: 'library', label: '资料' },
]

function renderSafeHighlight(text: string): React.ReactNode {
  if (!text) return null
  const parts = text.split(/(<mark>[\s\S]*?<\/mark>)/gi)
  if (parts.length === 1) return text
  return (
    <>
      {parts.map((part, idx) => {
        const match = /^<mark>([\s\S]*?)<\/mark>$/i.exec(part)
        if (match) {
          return (
            <mark
              key={idx}
              className="bg-[#DCE4F2]/25 text-[#DCE4F2] rounded px-0.5 font-medium"
            >
              {match[1]}
            </mark>
          )
        }
        return <span key={idx}>{part}</span>
      })}
    </>
  )
}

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

function mapSearchHit(
  raw: P1SearchMatch | P1SearchVisit,
): SearchResultItem {
  const base = raw as P1SearchHitBase
  const highlight = 'highlight' in raw && typeof raw.highlight === 'string' ? raw.highlight : undefined
  const snippet = 'snippet' in raw && typeof raw.snippet === 'string' ? raw.snippet : ''
  const cleanSummary = highlight ? highlight.replace(/<\/?mark>/gi, '') : snippet
  return {
    id: String(base.id ?? ''),
    space: base.space === 'studio' ? 'studio' : 'flow',
    workspaceMode: base.workspace_mode === 'studio' || base.workspace_mode === 'flow'
      ? base.workspace_mode
      : null,
    type: base.type === 'task' || base.type === 'library' ? base.type : 'session',
    title: String(base.title ?? '未命名结果'),
    summary: cleanSummary,
    highlight,
    relativeTime: formatRelativeTime(typeof base.updated_at === 'string' ? base.updated_at : undefined),
    botId: typeof base.bot_id === 'string' && base.bot_id.trim() ? base.bot_id.trim() : null,
    projectId: typeof base.project_id === 'string' && base.project_id.trim() ? base.project_id.trim() : null,
    sessionId: typeof base.session_id === 'string' && base.session_id.trim() ? base.session_id.trim() : null,
  }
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

  const setSelectedFlowBotId = useP1WorkspaceStore(s => s.setSelectedFlowBotId)
  const setSelectedStudioProjectId = useP1WorkspaceStore(s => s.setSelectedStudioProjectId)
  const setSelectedStudioBotId = useP1WorkspaceStore(s => s.setSelectedStudioBotId)
  const selectP1SessionId = useChatStreamStore(s => s.selectP1SessionId)

  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<SearchScope>('all')
  const [cursor, setCursor] = useState(0)
  const [remoteItems, setRemoteItems] = useState<SearchResultItem[]>([])
  const [recentItems, setRecentItems] = useState<SearchResultItem[]>([])
  const [loading, setLoading] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [navNotice, setNavNotice] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const noticeTimerRef = useRef<number | null>(null)

  function flashNavNotice(msg: string) {
    setNavNotice(msg)
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current)
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNavNotice(prev => (prev === msg ? null : prev))
      noticeTimerRef.current = null
    }, 3200)
  }

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current)
      }
    }
  }, [])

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
    setSearchError(null)
    const t = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(t)
  }, [open])

  // 空输入默认态与输入检索态统一对接 GET /api/p1/search
  useEffect(() => {
    if (!open) return
    const q = query.trim()
    const ctrl = new AbortController()
    const delay = q ? 180 : 0
    const timer = window.setTimeout(() => {
      setLoading(true)
      setSearchError(null)
      void searchP1({ q: q || undefined, scope: q ? scope : undefined, signal: ctrl.signal })
        .then(data => {
          if (ctrl.signal.aborted) return
          if ('results' in data && Array.isArray(data.results)) {
            setRemoteItems(data.results.map(mapSearchHit))
          } else if ('recent_visits' in data && Array.isArray(data.recent_visits)) {
            setRecentItems(data.recent_visits.map(mapSearchHit))
          } else {
            if (q) setRemoteItems([])
            else setRecentItems([])
          }
        })
        .catch(err => {
          if (ctrl.signal.aborted) return
          if (q) setRemoteItems([])
          else setRecentItems([])
          setSearchError(getP1ErrorMessage(err, '搜索服务暂不可用'))
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false)
        })
    }, delay)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [open, query, scope])

  const displayItems = useMemo(() => {
    const q = query.trim()
    if (!q) {
      return recentItems
    }

    return remoteItems.filter(item => {
      const targetSpace = item.workspaceMode ?? item.space
      if (scope === 'all') return true
      if (scope === 'flow') return targetSpace === 'flow'
      if (scope === 'studio') return targetSpace === 'studio'
      if (scope === 'tasks') return item.type === 'task'
      if (scope === 'library') return item.type === 'library'
      return true
    })
  }, [query, scope, remoteItems, recentItems])

  useEffect(() => {
    setCursor(c => Math.min(Math.max(0, c), Math.max(0, displayItems.length - 1)))
  }, [displayItems.length])

  function handleSelect(item: SearchResultItem) {
    const targetSpace: P1WorkspaceMode = item.workspaceMode ?? item.space
    if (targetSpace !== workspaceMode) {
      setSpaceTransition(targetSpace === 'studio' ? 'down' : 'up')
      setWorkspaceMode(targetSpace)
    }

    if (item.type === 'task') {
      if (targetSpace === 'studio' && item.projectId) {
        setSelectedStudioProjectId(item.projectId)
      }
      setActiveView('tasks')
      if (!item.id) {
        flashNavNotice('该事项缺少定位标识，已切换到事项列表页')
      }
    } else if (item.type === 'library') {
      if (targetSpace === 'studio' && item.projectId) {
        setSelectedStudioProjectId(item.projectId)
      }
      setActiveView('library')
      if (!item.id) {
        flashNavNotice('该资料缺少定位标识，已切换到资料库列表页')
      }
    } else {
      let hasLocator = false
      if (targetSpace === 'flow') {
        if (item.botId) {
          setSelectedFlowBotId(item.botId)
          hasLocator = true
        }
        if (item.sessionId) {
          selectP1SessionId({
            workspaceMode: 'flow',
            botId: item.botId,
            sessionId: item.sessionId,
          })
          hasLocator = true
        }
      } else {
        if (item.projectId) {
          setSelectedStudioProjectId(item.projectId)
          hasLocator = true
          if (item.botId) {
            setSelectedStudioBotId(item.projectId, item.botId)
          }
        }
        if (item.sessionId) {
          selectP1SessionId({
            workspaceMode: 'studio',
            projectId: item.projectId,
            botId: item.botId,
            sessionId: item.sessionId,
          })
          hasLocator = true
        }
      }
      setActiveView('chat')
      if (!hasLocator) {
        flashNavNotice(`该会话缺少具体定位信息，已切换到 ${targetSpace === 'studio' ? 'Studio' : 'Flow'} 对话列表`)
      }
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

  const hasQuery = query.trim().length > 0

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {open && (
          <motion.div
            key="command-palette-root"
            data-command-palette="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: SOFT_EASE_EXIT }}
            className="fixed inset-0 z-[100] flex items-start justify-center pt-[12vh]"
            onMouseDown={e => {
              if (e.target === e.currentTarget) setOpen(false)
            }}
          >
            {/* 柔和微暗毛玻璃遮罩：淡入淡出消散，点击空白区轻柔关闭 */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.24, ease: SOFT_EASE_OUT }}
              className="absolute inset-0 bg-black/45 backdrop-blur-[5px]"
              aria-hidden="true"
              onMouseDown={() => setOpen(false)}
            />

            {/* 居中 560px 深炭灰磨砂浮层：柔和失重浮现 & 轻盈虚化消散 */}
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="全局搜索"
              initial={{ opacity: 0, y: -14, scale: 0.965, filter: 'blur(6px)' }}
              animate={{
                opacity: 1,
                y: 0,
                scale: 1,
                filter: 'blur(0px)',
                transition: {
                  duration: 0.27,
                  ease: SOFT_EASE_OUT,
                },
              }}
              exit={{
                opacity: 0,
                y: -8,
                scale: 0.975,
                filter: 'blur(4px)',
                transition: {
                  duration: 0.19,
                  ease: SOFT_EASE_EXIT,
                },
              }}
              style={{
                width: '100%',
                maxWidth: 560,
                boxShadow: '0 26px 70px rgba(0,0,0,0.72), 0 0 0 1px rgba(255,255,255,0.04), inset 0 1px 0 rgba(255,255,255,0.1)',
              }}
              className="relative mx-4 rounded-[16px] bg-[#222630]/95 backdrop-blur-2xl border border-white/[0.11] overflow-hidden text-[#E8ECF4]"
            >
              {/* 搜索输入框 */}
              <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
                <motion.span
                  animate={loading ? { opacity: [0.55, 1, 0.55], scale: [1, 1.06, 1] } : { opacity: 1, scale: 1 }}
                  transition={loading ? { duration: 1.1, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.2 }}
                  className="text-[#DCE4F2] shrink-0 flex items-center justify-center"
                >
                  <Search size={16} />
                </motion.span>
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
                <AnimatePresence>
                  {query && (
                    <motion.button
                      key="clear-query"
                      initial={{ opacity: 0, scale: 0.78, rotate: -25 }}
                      animate={{ opacity: 1, scale: 1, rotate: 0 }}
                      exit={{ opacity: 0, scale: 0.78, rotate: 25 }}
                      whileHover={{ scale: 1.08 }}
                      whileTap={{ scale: 0.9 }}
                      transition={{ duration: 0.16, ease: SOFT_EASE_OUT }}
                      type="button"
                      onClick={() => {
                        setQuery('')
                        inputRef.current?.focus()
                      }}
                      className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
                      aria-label="清空输入"
                    >
                      <X size={14} />
                    </motion.button>
                  )}
                </AnimatePresence>
                <motion.button
                  whileHover={{ scale: 1.04 }}
                  whileTap={{ scale: 0.93 }}
                  transition={{ duration: 0.14 }}
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="关闭全局搜索"
                  title="关闭 (Esc)"
                  className="px-1.5 py-0.5 rounded bg-[#1A1D24] border border-white/[0.1] hover:border-white/[0.2] hover:text-zinc-200 text-[10.5px] font-mono text-zinc-400 transition-colors cursor-pointer"
                >
                  Esc
                </motion.button>
              </div>

              {/* 输入检索态：柔和展开的范围筛选胶囊 */}
              <AnimatePresence initial={false}>
                {hasQuery && (
                  <motion.div
                    key="scope-tabs-bar"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: SOFT_EASE_OUT }}
                    className="overflow-hidden border-b border-white/[0.07] bg-[#1A1D24]/70"
                  >
                    <div className="px-4 py-2 flex items-center gap-1.5 overflow-x-auto">
                      {SCOPE_TABS.map(tab => {
                        const active = scope === tab.id
                        return (
                          <motion.button
                            key={tab.id}
                            whileTap={{ scale: 0.95 }}
                            type="button"
                            onClick={() => {
                              setScope(tab.id)
                              setCursor(0)
                            }}
                            className={`relative px-2.5 py-1 rounded-full text-[11.5px] transition-colors cursor-pointer shrink-0 ${
                              active
                                ? 'text-[#DCE4F2] font-medium'
                                : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05]'
                            }`}
                          >
                            {active && (
                              <motion.span
                                layoutId="cmd-scope-active-pill"
                                transition={FLUID_HIGHLIGHT_SPRING}
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 rounded-full bg-[#DCE4F2]/[0.15] border border-[#DCE4F2]/35"
                              />
                            )}
                            <span className="relative z-10">{tab.label}</span>
                          </motion.button>
                        )
                      })}
                      <AnimatePresence>
                        {loading && (
                          <motion.span
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.16 }}
                            className="ml-auto text-[11px] text-zinc-400"
                          >
                            检索中…
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* 结果列表 */}
              <div className="max-h-[400px] overflow-y-auto py-2 skybot-thin-scroll">
                <div className="px-4 py-1 text-[11px] font-medium text-zinc-400 flex items-center justify-between">
                  <span>{hasQuery ? '匹配结果' : '最近访问'}</span>
                  <span className="tabular-nums text-[10.5px]">{displayItems.length} 条</span>
                </div>

                {searchError ? (
                  <div className="px-4 py-8 text-center text-[12.5px] text-rose-300 flex flex-col items-center gap-1.5">
                    <AlertCircle size={16} className="text-rose-400" />
                    <span>{searchError}</span>
                  </div>
                ) : displayItems.length === 0 ? (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, ease: SOFT_EASE_OUT }}
                    className="px-4 py-10 text-center text-[12.5px] text-zinc-400"
                  >
                    {loading
                      ? '检索中…'
                      : hasQuery
                        ? `未找到与「${query}」匹配的对话、事项或资料`
                        : '暂无最近访问记录'}
                  </motion.div>
                ) : (
                  <ul role="listbox" className="px-2 flex flex-col gap-0.5">
                    {displayItems.map((item, idx) => {
                      const selected = idx === cursor
                      const isStudio = (item.workspaceMode ?? item.space) === 'studio'
                      const badgeColor = isStudio ? '#8CC8FF' : '#8CE0C3'
                      const badgeBg = isStudio ? 'rgba(140, 200, 255, 0.14)' : 'rgba(140, 224, 195, 0.14)'

                      return (
                        <motion.li
                          key={`${item.type}-${item.id}-${idx}`}
                          role="option"
                          aria-selected={selected}
                          initial={{ opacity: 0, y: 5 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{
                            duration: 0.22,
                            ease: SOFT_EASE_OUT,
                            delay: Math.min(idx * 0.018, 0.11),
                          }}
                          whileTap={{ scale: 0.988 }}
                          onMouseEnter={() => setCursor(idx)}
                          onClick={() => handleSelect(item)}
                          className="relative flex items-center gap-3 px-2.5 py-2 rounded-[10px] cursor-pointer"
                        >
                          {/* 流体高亮跟随背板（支持鼠标悬停与 ↑↓ 键盘平滑滑行） */}
                          {selected && (
                            <motion.span
                              layoutId="cmd-result-active-bg"
                              transition={FLUID_HIGHLIGHT_SPRING}
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 rounded-[10px] bg-white/[0.085] border border-white/[0.06]"
                            />
                          )}

                          {/* 空间专属色标徽章 */}
                          <span
                            style={{ color: badgeColor, backgroundColor: badgeBg, borderColor: `${badgeColor}40` }}
                            className={`relative z-10 w-7 h-7 rounded-[8px] border flex items-center justify-center shrink-0 transition-transform duration-150 ${
                              selected ? 'scale-[1.04]' : ''
                            }`}
                            title={isStudio ? 'Studio 工程舱' : 'Flow 随行空间'}
                          >
                            {item.type === 'task' ? (
                              <CheckSquare size={13.5} />
                            ) : item.type === 'library' ? (
                              <BookMarked size={13.5} />
                            ) : isStudio ? (
                              <StudioPrecisionCubeIcon size={14} />
                            ) : (
                              <FlowTwinSparkIcon size={14} />
                            )}
                          </span>

                          <div className="relative z-10 flex-1 min-w-0">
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
                              {item.type === 'session' && <MessageSquare size={10.5} className="shrink-0 text-zinc-400" />}
                              <span className="truncate">
                                {hasQuery && item.highlight
                                  ? renderSafeHighlight(item.highlight)
                                  : item.summary || '—'}
                              </span>
                            </div>
                          </div>

                          <span className="relative z-10 text-[10.5px] text-zinc-400 inline-flex items-center gap-1 shrink-0 tabular-nums">
                            <Clock size={10.5} />
                            <span>{item.relativeTime}</span>
                          </span>
                        </motion.li>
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
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {navNotice && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[105] px-3.5 py-2 rounded-[10px] bg-[#222630]/95 border border-white/[0.12] text-[12px] text-[#DCE4F2] shadow-lg"
        >
          {navNotice}
        </div>
      )}
    </MotionConfig>
  )
})
