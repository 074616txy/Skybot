import { useStore, useShallow } from '../store'
import { BOTS, STATUS_META } from '../data'

export function BotStatusZone() {
  const { botCardsOpen, toggleBotCards } = useStore(useShallow(s => ({
    botCardsOpen: s.botCardsOpen,
    toggleBotCards: s.toggleBotCards,
  })))

  return (
    <div className="flex-shrink-0 border-b border-[#1a1a22]">
      {/* 收起态小条 */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={botCardsOpen}
        aria-label="Bot 状态，点击展开"
        onClick={toggleBotCards}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleBotCards() } }}
        className="flex items-center gap-1.5 px-2 py-2 cursor-pointer hover:bg-[#22222c] transition-colors duration-[180ms] min-h-[48px]"
      >
        {BOTS.map(bot => (
          <div key={bot.id} className="relative flex-shrink-0 w-7 h-7 rounded-full bg-[#22222c] bg-cover bg-center border-2 border-[#2e2e3a]"
            style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }}>
            <span className={`absolute bottom-0 right-0 w-2 h-2 rounded-full border-2 border-[#14141a] ${STATUS_META[bot.status].cls}`} />
          </div>
        ))}
        <span className={`ml-auto text-[10px] text-[#3e3e4e] transition-transform duration-[180ms] ${botCardsOpen ? 'rotate-180' : ''}`}>▾</span>
      </div>

      {/* 展开态大卡 */}
      <div
        className="overflow-hidden transition-[max-height] duration-[420ms] ease-[cubic-bezier(.4,0,.2,1)]"
        style={{ maxHeight: botCardsOpen ? `${BOTS.length * 90 + 40}px` : '0' }}
        aria-hidden={!botCardsOpen}
      >
        {BOTS.map(bot => (
          <div key={bot.id} className="flex items-start gap-2 px-3 py-2 border-t border-[#1a1a22] hover:bg-[#22222c] transition-colors duration-[180ms]">
            <div className="relative flex-shrink-0 w-[38px] h-[38px] rounded-lg bg-[#22222c] bg-cover bg-center"
              style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }}>
              <span className={`absolute bottom-0 right-0 w-2 h-2 rounded-full border-2 border-[#1a1a22] ${STATUS_META[bot.status].cls}`} />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-semibold truncate">{bot.name}</div>
              <div className="text-[11px] text-[#5a5a70] truncate">{bot.sign}</div>
              <div className="flex items-center gap-1 mt-0.5">
                <span className={`inline-block w-[6px] h-[6px] rounded-full flex-shrink-0 ${STATUS_META[bot.status].cls}`} />
                <span className="text-[11px]" style={{ color: STATUS_META[bot.status].color }}>{STATUS_META[bot.status].text}</span>
              </div>
              <div className="text-[11px] text-[#3e3e4e] truncate">{bot.task}</div>
            </div>
          </div>
        ))}
        <div className="flex items-center justify-center gap-2 py-2 border-t border-[#1a1a22] text-[12px] text-[#5a5a70] cursor-pointer hover:bg-[#22222c] hover:text-[#c8c8d8] transition-colors duration-[180ms]">
          ＋ 新增 Bot
        </div>
      </div>
    </div>
  )
}
