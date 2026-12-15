import type { SVGProps } from 'react'
import { motion } from 'motion/react'

/**
 * Flow 永久图标 —— 灵动双星（Twin Spark）
 * 一大一小两颗圆润四角星芒（主星居中、副星右上伴飞，1.75px 圆角描边）
 */
export function FlowTwinSparkIcon({
  size = 18,
  strokeWidth = 1.75,
  className,
  ...props
}: SVGProps<SVGSVGElement> & { size?: number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      {/* 主四角星芒（居中偏左下） */}
      <path d="M10.2 5.4c.55 3.6 1.55 4.6 5.15 5.15-3.6.55-4.6 1.55-5.15 5.15-.55-3.6-1.55-4.6-5.15-5.15 3.6-.55 4.6-1.55 5.15-5.15Z" />
      {/* 副四角星芒（右上伴飞） */}
      <path d="M17.8 3.6c.28 1.85.8 2.37 2.65 2.65-1.85.28-2.37.8-2.65 2.65-.28-1.85-.8-2.37-2.65-2.65 1.85-.28 2.37-.8 2.65-2.65Z" />
    </svg>
  )
}

/**
 * Studio 永久图标 —— 精密立方（Precision Cube）
 * 带内部结构切面的等轴测圆角立方体（1.75px 圆角描边）
 */
export function StudioPrecisionCubeIcon({
  size = 18,
  strokeWidth = 1.75,
  className,
  ...props
}: SVGProps<SVGSVGElement> & { size?: number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      {/* 外轮廓圆角等轴测六边形 */}
      <path d="M11.15 3.22a1.7 1.7 0 0 1 1.7 0l6.45 3.72a1.7 1.7 0 0 1 .85 1.47v7.18a1.7 1.7 0 0 1-.85 1.47l-6.45 3.72a1.7 1.7 0 0 1-1.7 0L4.7 17.06a1.7 1.7 0 0 1-.85-1.47V8.41a1.7 1.7 0 0 1 .85-1.47l6.45-3.72Z" />
      {/* 内部三轴结构切面 */}
      <path d="M4.2 8.05 12 12.55l7.8-4.5" />
      <path d="M12 12.55V21" />
      {/* 精密内芯切线 */}
      <path d="M8.2 10.35 12 8.15l3.8 2.2" opacity="0.65" />
    </svg>
  )
}

/**
 * 「更多」专属折角动效图标
 * 左侧纵向三个圆点 + 右侧与三点等长的垂直细线（1.75px 描边）
 * open=true 时，右侧垂直细线的正中间向右折起一个锐利而圆润的折叠角（> 形态）
 */
export function MoreFoldIcon({
  open = false,
  size = 18,
  className,
}: {
  open?: boolean
  size?: number
  className?: string
}) {
  const dotTransition = (delay: number) => ({
    type: 'spring' as const,
    stiffness: 520,
    damping: 28,
    delay: open ? delay : (0.04 - delay),
  })

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      {/* 左侧纵向三个圆点：展开时微幅左移错峰响应，增强折角张力 */}
      <motion.circle
        cx={8}
        cy={6.2}
        r={1.45}
        fill="currentColor"
        animate={{ cx: open ? 7.1 : 8, opacity: open ? 0.92 : 0.88 }}
        transition={dotTransition(0)}
      />
      <motion.circle
        cx={8}
        cy={12}
        r={1.45}
        fill="currentColor"
        animate={{ cx: open ? 6.5 : 8, r: open ? 1.6 : 1.45, opacity: 1 }}
        transition={dotTransition(0.02)}
      />
      <motion.circle
        cx={8}
        cy={17.8}
        r={1.45}
        fill="currentColor"
        animate={{ cx: open ? 7.1 : 8, opacity: open ? 0.92 : 0.88 }}
        transition={dotTransition(0.04)}
      />

      {/* 右侧垂直细线：展开时正中间向右弹簧折出圆润折角 */}
      <motion.path
        initial={false}
        animate={{
          d: open
            ? 'M13.8 5.2 L17.6 11.4 Q18.2 12 17.6 12.6 L13.8 18.8'
            : 'M14.5 5.2 L14.5 12 Q14.5 12 14.5 12 L14.5 18.8',
        }}
        transition={{
          type: 'spring',
          stiffness: 460,
          damping: 26,
          mass: 0.72,
        }}
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * Agent 20px 圆形品牌徽标（用于账号卡片多 Agent 算力能量条）
 */
export function AgentBrandBadge({
  brand,
  size = 20,
}: {
  brand: 'codex' | 'gemini' | 'claude' | 'deepseek' | 'other'
  size?: number
}) {
  const palette: Record<typeof brand, { bg: string; fg: string; ring: string; label: string }> = {
    codex:    { bg: 'rgba(107, 140, 255, 0.16)', fg: '#8EA9FF', ring: 'rgba(107, 140, 255, 0.42)', label: 'G' },
    gemini:   { bg: 'rgba(157, 140, 255, 0.18)', fg: '#C4B5FD', ring: 'rgba(157, 140, 255, 0.45)', label: '✦' },
    claude:   { bg: 'rgba(244, 162, 97, 0.18)',  fg: '#F6BA88', ring: 'rgba(244, 162, 97, 0.42)',  label: 'C' },
    deepseek: { bg: 'rgba(78, 168, 222, 0.18)',  fg: '#7CC4ED', ring: 'rgba(78, 168, 222, 0.45)',  label: 'D' },
    other:    { bg: 'rgba(110, 231, 183, 0.16)', fg: '#8CE0C3', ring: 'rgba(110, 231, 183, 0.4)',  label: 'A' },
  }
  const p = palette[brand]
  return (
    <span
      style={{
        width: size,
        height: size,
        backgroundColor: p.bg,
        color: p.fg,
        borderColor: p.ring,
      }}
      className="rounded-full border inline-flex items-center justify-center text-[10.5px] font-semibold shrink-0 select-none"
    >
      {p.label}
    </span>
  )
}
