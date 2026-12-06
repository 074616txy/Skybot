import type { DrawerBot, BotStatus } from './types'

function statusDot(status: BotStatus) {
  if (status === 'online')  return 'bg-[#10B981]'
  if (status === 'running') return 'bg-[#F59E0B]'
  return 'bg-zinc-600'
}

// 豆豆眼内联 SVG（两颗竖向深色椭圆）
function DotsEyes({ size }: { size: number }) {
  const r = size * 0.08
  const cx1 = size * 0.37
  const cx2 = size * 0.63
  const cy  = size * 0.44
  return (
    <svg
      width={size} height={size}
      viewBox={`0 0 ${size} ${size}`}
      style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none' }}
      aria-hidden
    >
      <ellipse cx={cx1} cy={cy} rx={r} ry={r * 1.5} fill="rgba(0,0,0,0.55)" />
      <ellipse cx={cx2} cy={cy} rx={r} ry={r * 1.5} fill="rgba(0,0,0,0.55)" />
    </svg>
  )
}

export function BotAvatar({
  bot,
  size = 36,
  showStatus = true,
}: {
  bot: DrawerBot
  size?: number
  showStatus?: boolean
}) {
  return (
    <div
      className="rounded-full flex-shrink-0 relative overflow-hidden"
      style={{ width: size, height: size, background: bot.themeColor }}
    >
      {bot.avatarUrl ? (
        <img
          src={bot.avatarUrl}
          alt={bot.name}
          className="w-full h-full object-cover rounded-full"
        />
      ) : (
        <DotsEyes size={size} />
      )}
      {showStatus && (
        <span
          className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-[#0A0A0A] ${statusDot(bot.status)}`}
        />
      )}
    </div>
  )
}
