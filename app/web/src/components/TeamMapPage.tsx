import { BOTS, STATUS_META } from '../data'

export function TeamMapPage() {
  const depts: Record<string, typeof BOTS> = {}
  BOTS.forEach(b => { (depts[b.dept] ??= []).push(b) })

  return (
    <div className="flex flex-col h-full bg-[#0e0e11]">
      <header className="flex-shrink-0 px-6 py-5 border-b border-[#1a1a22]">
        <div className="text-[18px] font-bold">团队地图</div>
        <div className="text-[13px] text-[#5a5a70] mt-0.5">Bot 分布与协作关系</div>
      </header>

      <div className="flex-1 flex flex-wrap gap-5 p-5 overflow-y-auto content-start">
        {Object.entries(depts).map(([dept, bots]) => (
          <div key={dept} className="bg-[#14141a] border border-[#22222c] rounded-2xl p-4 min-w-[200px] max-w-[280px] flex flex-col gap-3">
            <div className="text-[11px] font-semibold text-[#5a5a70] pb-2 border-b border-[#1a1a22] tracking-wider uppercase">{dept}</div>
            {bots.map(bot => {
              const st = STATUS_META[bot.status]
              return (
                <div key={bot.id} className="flex items-center gap-3 px-2 py-2 rounded-[10px] hover:bg-[#22222c] transition-colors duration-[180ms]">
                  <div className="relative w-9 h-9 rounded-full bg-[#22222c] bg-cover bg-center flex-shrink-0"
                    style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }}>
                    <span className={`absolute bottom-0 right-0 w-2 h-2 rounded-full border-2 border-[#14141a] ${st.cls}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-semibold truncate">{bot.name}</div>
                    <div className="flex items-center gap-1 mt-0.5">
                      <span className="text-[11px] truncate" style={{ color: st.color }}>{st.text}</span>
                    </div>
                    <div className="text-[11px] text-[#5a5a70] truncate">{bot.sign}</div>
                  </div>
                  <span className="text-[10px] px-1.5 py-px rounded-full bg-[#3a4e7a] text-[#7c9ef8] flex-shrink-0">{bot.model}</span>
                </div>
              )
            })}
          </div>
        ))}
      </div>

      <footer className="flex-shrink-0 px-5 py-3 border-t border-[#1a1a22]">
        <div className="flex items-center gap-2 bg-[#1a1a22] border border-[#22222c] rounded-[10px] px-3 py-2">
          <span className="text-[15px] text-[#7c9ef8] flex-shrink-0">@</span>
          <input
            type="text"
            placeholder="@某个 Bot 派活，或输入协作指令…"
            aria-label="派活输入框"
            className="flex-1 bg-none border-none outline-none text-[14px] text-[#e8e8f0] placeholder:text-[#3e3e4e]"
          />
          <button type="button"
            className="flex-shrink-0 px-3 py-1 text-[12px] font-semibold text-[#0e0e11] bg-[#7c9ef8] rounded-md hover:opacity-85 transition-opacity">
            派发
          </button>
        </div>
      </footer>
    </div>
  )
}
