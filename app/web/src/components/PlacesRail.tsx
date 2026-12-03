import { type ActiveView, useStore, useShallow } from '../store'
import { MessageSquare, Map, Search, FileText, Lightbulb, NotebookPen, Settings, Shirt, BookOpen, ChevronLeft } from 'lucide-react'

const NAV_ITEMS: { view: ActiveView; icon: React.ReactNode; label: string }[] = [
  { view: 'chat',    icon: <MessageSquare size={18} strokeWidth={1.5} />, label: '聊天' },
  { view: 'map',     icon: <Map           size={18} strokeWidth={1.5} />, label: '团队' },
  { view: 'search',  icon: <Search        size={18} strokeWidth={1.5} />, label: '搜索' },
  { view: 'files',   icon: <FileText      size={18} strokeWidth={1.5} />, label: '文件' },
  { view: 'idea',    icon: <Lightbulb     size={18} strokeWidth={1.5} />, label: '灵感' },
  { view: 'note',    icon: <NotebookPen   size={18} strokeWidth={1.5} />, label: '笔记' },
  { view: 'setting', icon: <Settings      size={18} strokeWidth={1.5} />, label: '调节' },
  { view: 'wardrobe',icon: <Shirt         size={18} strokeWidth={1.5} />, label: '衣柜' },
  { view: 'book',    icon: <BookOpen      size={18} strokeWidth={1.5} />, label: '书'   },
]

export function PlacesRail() {
  const { activeView, setActiveView, railSlim, toggleRailSlim } = useStore(useShallow(s => ({
    activeView: s.activeView,
    setActiveView: s.setActiveView,
    railSlim: s.railSlim,
    toggleRailSlim: s.toggleRailSlim,
  })))

  const w = railSlim ? 'w-9' : 'w-[59px]'

  return (
    <aside
      className={`${w} flex-shrink-0 flex flex-col items-center bg-[#14141a] border-r border-[#22222c] overflow-hidden transition-[width] duration-[420ms] ease-[cubic-bezier(.4,0,.2,1)] z-10`}
      aria-label="导航"
    >
      {/* IP 形象位 */}
      <div className="flex-shrink-0 w-full flex justify-center py-3 border-b border-[#1a1a22]">
        <div className="w-8 h-8 rounded-full bg-[#22222c] bg-cover bg-center border-2 border-[#2e2e3a]"
          style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }} />
      </div>

      {/* 导航图标 */}
      <nav className="flex-1 flex flex-col items-center gap-0.5 w-full overflow-hidden py-2" aria-label="页面导航">
        {NAV_ITEMS.map(({ view, icon, label }) => (
          <button
            key={view}
            type="button"
            title={label}
            aria-label={label}
            onClick={() => setActiveView(view)}
            className={[
              'w-full min-h-[36px] flex items-center justify-center rounded-md transition-colors duration-[180ms]',
              activeView === view
                ? 'bg-[#2e2e3a] text-[#7c9ef8]'
                : 'text-[#5a5a70] hover:bg-[#22222c] hover:text-[#c8c8d8]',
            ].join(' ')}
          >
            {icon}
          </button>
        ))}
      </nav>

      {/* 底部 */}
      <div className="flex-shrink-0 w-full flex flex-col items-center gap-1 pb-3 pt-2 border-t border-[#1a1a22]">
        <button
          type="button"
          title="收起/展开"
          onClick={toggleRailSlim}
          className={`w-8 h-6 flex items-center justify-center rounded text-[#3e3e4e] text-xs transition-[transform,background] duration-[420ms] hover:bg-[#22222c] hover:text-[#c8c8d8] ${railSlim ? 'rotate-180' : ''}`}
        >
          <ChevronLeft size={12} strokeWidth={1.5} />
        </button>
        <div
          className="w-7 h-7 rounded-full bg-[#22222c] bg-cover bg-center border-2 border-[#2e2e3a] cursor-pointer hover:border-[#7c9ef8] transition-colors duration-[180ms]"
          style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }}
        />
      </div>
    </aside>
  )
}
