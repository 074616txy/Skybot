// Source: milind-soni/OpenMausBot src/components/CommandPalette.tsx (类比重做)
// Ctrl+K / Cmd+K 全局命令面板，搜索 Bot 和会话
import { useEffect, useRef, useState, memo } from 'react'
import { Search, MessageSquare, Users } from 'lucide-react'
import { BOTS, CONVS } from '../data'

type Entry =
  | { kind: 'conv'; id: string; name: string; icon: string; botName: string }
  | { kind: 'bot'; id: string; name: string; sign: string }

function buildEntries(): Entry[] {
  const convs: Entry[] = CONVS.map(c => ({
    kind: 'conv', id: c.id, name: c.name, icon: c.icon,
    botName: BOTS.find(b => b.id === c.botId)?.name ?? '',
  }))
  const bots: Entry[] = BOTS.map(b => ({ kind: 'bot', id: b.id, name: b.name, sign: b.sign }))
  return [...convs, ...bots]
}

const ALL_ENTRIES = buildEntries()

export const CommandPalette = memo(function CommandPalette({ onSelect }: {
  onSelect?: (entry: Entry) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  // Ctrl+K / Cmd+K 触发
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        setOpen(o => !o)
      }
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (open) { setQuery(''); setCursor(0); setTimeout(() => inputRef.current?.focus(), 50) }
  }, [open])

  const filtered = query.trim()
    ? ALL_ENTRIES.filter(e => e.name.toLowerCase().includes(query.toLowerCase()) ||
        (e.kind === 'conv' ? e.botName : e.sign).toLowerCase().includes(query.toLowerCase()))
    : ALL_ENTRIES

  function navigate(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(c + 1, filtered.length - 1)) }
    if (e.key === 'ArrowUp')   { e.preventDefault(); setCursor(c => Math.max(c - 1, 0)) }
    if (e.key === 'Enter' && filtered[cursor]) { pick(filtered[cursor]) }
  }

  function pick(entry: Entry) {
    onSelect?.(entry)
    setOpen(false)
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh]" onClick={() => setOpen(false)}>
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60" aria-hidden="true" />

      {/* Panel */}
      <div
        className="relative w-full max-w-[560px] mx-4 bg-[#14141a] border border-[#2e2e3a] rounded-2xl shadow-[0_8px_32px_rgba(0,0,0,.6)] overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Search input */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[#22222c]">
          <Search size={15} strokeWidth={1.5} className="text-[#5a5a70] flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => { setQuery(e.target.value); setCursor(0) }}
            onKeyDown={navigate}
            placeholder="搜索会话、Bot…"
            className="flex-1 bg-transparent text-[14px] text-[#e8e8f0] placeholder:text-[#3e3e4e] outline-none"
          />
          <kbd className="text-[11px] text-[#3e3e4e] border border-[#2e2e3a] rounded px-1.5 py-0.5">esc</kbd>
        </div>

        {/* Results */}
        <ul className="max-h-[320px] overflow-y-auto py-1.5" role="listbox">
          {filtered.length === 0 ? (
            <li className="px-4 py-6 text-center text-[13px] text-[#3e3e4e]">没有匹配结果</li>
          ) : filtered.map((entry, i) => (
            <li key={`${entry.kind}:${entry.id}`} role="option" aria-selected={i === cursor}
              onClick={() => pick(entry)}
              onMouseEnter={() => setCursor(i)}
              className={`flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors duration-[120ms] ${i === cursor ? 'bg-[#22222c]' : 'hover:bg-[#1a1a22]'}`}>
              <div className={`flex-shrink-0 w-7 h-7 rounded-lg flex items-center justify-center ${entry.kind === 'conv' ? 'bg-[#7c9ef8]/10' : 'bg-[#4ade80]/10'}`}>
                {entry.kind === 'conv'
                  ? <MessageSquare size={14} strokeWidth={1.5} className="text-[#7c9ef8]" />
                  : <Users size={14} strokeWidth={1.5} className="text-[#4ade80]" />
                }
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-[13px] text-[#e8e8f0] truncate">{entry.name}</div>
                <div className="text-[11px] text-[#5a5a70] truncate">
                  {entry.kind === 'conv' ? entry.botName : entry.sign}
                </div>
              </div>
              <span className="text-[11px] text-[#3e3e4e] flex-shrink-0">
                {entry.kind === 'conv' ? '会话' : 'Bot'}
              </span>
            </li>
          ))}
        </ul>

        {/* Footer hint */}
        <div className="flex items-center gap-4 px-4 py-2 border-t border-[#1a1a22] text-[11px] text-[#3e3e4e]">
          <span><kbd className="border border-[#2e2e3a] rounded px-1">↑↓</kbd> 移动</span>
          <span><kbd className="border border-[#2e2e3a] rounded px-1">↵</kbd> 打开</span>
          <span><kbd className="border border-[#2e2e3a] rounded px-1">esc</kbd> 关闭</span>
        </div>
      </div>
    </div>
  )
})
