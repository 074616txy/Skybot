import { useRef } from 'react'
import { useStore, useShallow } from '../store'
import { BOTS, CONVS, STATUS_META } from '../data'
import { BotStatusZone } from './BotStatusZone'

export function Sidebar() {
  const { leftW, setLeftW, tabs, activeTabId, convs, switchConv } = useStore(useShallow(s => ({
    leftW: s.leftW, setLeftW: s.setLeftW,
    tabs: s.tabs, activeTabId: s.activeTabId,
    convs: s.convs, switchConv: s.switchConv,
  })))

  const activeConvId = tabs.find(t => t.id === activeTabId)?.convId ?? 'c1'

  const dragging = useRef(false)
  const startX = useRef(0)
  const startW = useRef(0)

  function onMouseDown(e: React.MouseEvent) {
    dragging.current = true
    startX.current = e.clientX
    startW.current = leftW
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    function onMove(ev: MouseEvent) {
      if (!dragging.current) return
      const w = Math.min(320, Math.max(160, startW.current + ev.clientX - startX.current))
      setLeftW(w)
    }
    function onUp() {
      dragging.current = false
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <>
      <aside
        style={{ width: leftW }}
        className="flex-shrink-0 flex flex-col bg-[#14141a] border-r border-[#22222c] overflow-hidden min-w-[160px] max-w-[320px]"
        aria-label="左面板"
      >
        {/* Zone 4: Bot 状态区 */}
        <BotStatusZone />

        {/* Zone 5: 聊天室入口 */}
        <button
          type="button"
          className="flex items-center gap-2 px-3 py-2 text-[13px] text-[#c8c8d8] border-b border-[#1a1a22] w-full text-left hover:bg-[#22222c] transition-colors duration-[180ms] flex-shrink-0"
        >
          <span className="text-[14px] text-[#7c9ef8] flex-shrink-0">⊞</span>
          <span className="flex-1 truncate">聊天室 / 项目会议</span>
          <span className="text-[#3e3e4e]">›</span>
        </button>

        {/* Zone 6: 项目+会话栏 */}
        <div className="flex flex-col flex-1 overflow-hidden min-h-0">
          <div className="px-3 py-1 text-[11px] text-[#3e3e4e] flex-shrink-0 uppercase tracking-wide">项目与会话</div>
          <ul className="flex-1 overflow-y-auto overscroll-contain" role="listbox" aria-label="会话列表">
            {convs.map(c => (
              <li
                key={c.id}
                role="option"
                aria-selected={c.id === activeConvId}
                tabIndex={0}
                onClick={() => switchConv(c.id)}
                onKeyDown={e => { if (e.key === 'Enter') switchConv(c.id) }}
                className={[
                  'flex items-center gap-2 px-3 py-2 mx-1 my-px rounded-md text-[13px] cursor-pointer transition-colors duration-[180ms]',
                  c.id === activeConvId
                    ? 'bg-[#2e2e3a] text-[#e8e8f0]'
                    : 'text-[#c8c8d8] hover:bg-[#22222c] hover:text-[#e8e8f0]',
                ].join(' ')}
              >
                <span className="text-[12px] flex-shrink-0">{c.icon}</span>
                <span className="flex-1 truncate">{c.name}</span>
                <span className="text-[11px] text-[#3e3e4e] flex-shrink-0 hidden sm:block">{c.time}</span>
                {(c.unread ?? 0) > 0 && (
                  <span className="flex-shrink-0 min-w-[18px] h-[18px] flex items-center justify-center rounded-full bg-[#7c9ef8] text-[#0e0e11] text-[10px] font-bold px-1">
                    {c.unread! > 99 ? '99+' : c.unread}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>

        {/* Zone 7: 预留位 */}
        <div className="flex-shrink-0 mx-3 my-2 h-9 flex items-center justify-center border border-dashed border-[#2e2e3a] rounded-md text-[#3e3e4e] text-lg cursor-pointer hover:border-[#3e3e4e] hover:text-[#5a5a70] transition-colors duration-[180ms]">
          ＋
        </div>
      </aside>

      {/* 拖柄 */}
      <div
        onMouseDown={onMouseDown}
        className="w-1 flex-shrink-0 cursor-col-resize hover:bg-[#7c9ef8]/50 transition-colors duration-[180ms] relative z-10"
      />
    </>
  )
}
