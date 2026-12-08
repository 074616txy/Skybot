import { useEffect, useRef } from 'react'

export type OrbMood =
  | 'ready'
  | 'thinking'
  | 'coding'
  | 'chatting'
  | 'searching'
  | 'handoff'
  | 'approve'
  | 'needs_you'
  | 'error'

export interface OrbAvatar3DProps {
  color: string
  size?: number
  mood?: OrbMood
  avatarUrl?: string | null
  interactive?: boolean
  dim?: boolean
  title?: string
}

/**
 * 轻量 3D 活体豆豆眼头像 IP：
 * - 陶瓷/果冻球面多维高光与边缘菲涅尔光影；
 * - 60fps 阻尼追踪鼠标附近目光（纯 ref + rAF 操作，零 pointermove React 重渲染）；
 * - 球面视差偏移与透视压缩（左右顾盼时单侧眼自然变窄、球体 3D 倾斜）；
 * - 自然随机眨眼（含 25% 概率连眨）与闲置左顾右盼；
 * - 预留 avatarUrl 自定义头像插槽，并保留 3D 光照罩层。
 */
export function OrbAvatar3D({
  color,
  size = 22,
  mood = 'ready',
  avatarUrl = null,
  interactive = true,
  dim = false,
  title,
}: OrbAvatar3DProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const sphereRef = useRef<HTMLDivElement>(null)
  const highlightRef = useRef<HTMLDivElement>(null)
  const eyesGroupRef = useRef<HTMLDivElement>(null)
  const leftEyeRef = useRef<HTMLDivElement>(null)
  const rightEyeRef = useRef<HTMLDivElement>(null)

  const moodRef = useRef<OrbMood>(mood)
  moodRef.current = mood
  const interactiveRef = useRef<boolean>(interactive)
  interactiveRef.current = interactive

  const stateRef = useRef({
    gx: 0,
    gy: 0,
    nearX: 0,
    nearY: 0,
    lastNearTs: 0,
    idleX: 0,
    idleY: 0,
    blinkScale: 1,
    blinkTarget: 1,
  })

  useEffect(() => {
    const timers = new Set<number>()
    let rafId = 0
    let disposed = false

    const scheduleTimer = (fn: () => void, ms: number): number => {
      const id = window.setTimeout(() => {
        timers.delete(id)
        if (!disposed) fn()
      }, ms)
      timers.add(id)
      return id
    }

    // 1. 鼠标附近球面追踪（半径 220px 内追视，只更新 ref，绝不 setState）
    function onPointerMove(e: PointerEvent) {
      if (!interactiveRef.current || !rootRef.current) return
      const rect = rootRef.current.getBoundingClientRect()
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      const dx = e.clientX - cx
      const dy = e.clientY - cy
      const dist = Math.hypot(dx, dy)
      if (dist <= 220) {
        const norm = Math.max(48, Math.min(220, dist))
        const nx = Math.max(-1, Math.min(1, dx / 130))
        const ny = Math.max(-1, Math.min(1, dy / 130))
        // 越靠近方向越灵敏
        const weight = norm > 0 ? 1 : 0
        stateRef.current.nearX = nx * weight
        stateRef.current.nearY = ny * weight
        stateRef.current.lastNearTs = performance.now()
      }
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })

    // 2. 随机自然眨眼循环（含连眨）
    function triggerBlink() {
      stateRef.current.blinkTarget = 0.08
      scheduleTimer(() => {
        stateRef.current.blinkTarget = 1
        if (Math.random() < 0.25) {
          scheduleTimer(() => {
            stateRef.current.blinkTarget = 0.08
            scheduleTimer(() => {
              stateRef.current.blinkTarget = 1
              scheduleNextBlink()
            }, 90)
          }, 145)
        } else {
          scheduleNextBlink()
        }
      }, 95)
    }

    function scheduleNextBlink() {
      scheduleTimer(triggerBlink, 2800 + Math.random() * 3000)
    }
    scheduleTimer(triggerBlink, 1200 + Math.random() * 1400)

    // 3. 闲置左顾右盼微动作
    function triggerIdleGlance() {
      const now = performance.now()
      if (now - stateRef.current.lastNearTs > 2200) {
        const roll = Math.random()
        if (roll < 0.72) {
          const dir = Math.random() < 0.5 ? -1 : 1
          stateRef.current.idleX = 0.62 * dir
          stateRef.current.idleY = -0.1
          scheduleTimer(() => {
            stateRef.current.idleX = -0.58 * dir
            stateRef.current.idleY = -0.05
            scheduleTimer(() => {
              stateRef.current.idleX = 0
              stateRef.current.idleY = 0
            }, 680)
          }, 640)
        } else {
          stateRef.current.idleX = (Math.random() - 0.5) * 0.35
          stateRef.current.idleY = -0.42
          scheduleTimer(() => {
            stateRef.current.idleX = 0
            stateRef.current.idleY = 0
          }, 820)
        }
      }
      scheduleTimer(triggerIdleGlance, 3500 + Math.random() * 2700)
    }
    scheduleTimer(triggerIdleGlance, 2200 + Math.random() * 1600)

    // 4. 60fps 阻尼渲染循环
    function tick() {
      if (disposed) return
      const st = stateRef.current
      const curMood = moodRef.current
      const now = performance.now()
      const trackingPointer = interactiveRef.current && now - st.lastNearTs < 2200

      let tx = trackingPointer ? st.nearX : st.idleX
      let ty = trackingPointer ? st.nearY : st.idleY

      if (!trackingPointer) {
        if (curMood === 'thinking') {
          ty = Math.min(ty, -0.34)
        } else if (curMood === 'searching') {
          tx = Math.sin(now * 0.004) * 0.65
          ty = -0.08
        }
      }

      st.gx += (tx - st.gx) * 0.16
      st.gy += (ty - st.gy) * 0.16
      st.blinkScale += (st.blinkTarget - st.blinkScale) * 0.42

      if (sphereRef.current) {
        sphereRef.current.style.transform = `rotateY(${(st.gx * 22).toFixed(2)}deg) rotateX(${(-st.gy * 18).toFixed(2)}deg)`
      }
      if (highlightRef.current) {
        highlightRef.current.style.transform = `translate3d(${(-st.gx * 2.2).toFixed(2)}px, ${(-st.gy * 2.2).toFixed(2)}px, 0)`
      }
      if (eyesGroupRef.current) {
        const ox = st.gx * size * 0.19
        const oy = st.gy * size * 0.15
        eyesGroupRef.current.style.transform = `translate3d(${ox.toFixed(2)}px, ${oy.toFixed(2)}px, 4px)`
      }

      const focus = curMood === 'approve' || curMood === 'needs_you' ? 1.12 : 1
      const leftScaleX = (1 - Math.max(0, -st.gx) * 0.28) * focus
      const rightScaleX = (1 - Math.max(0, st.gx) * 0.28) * focus
      const scaleY = st.blinkScale * focus

      if (leftEyeRef.current) {
        leftEyeRef.current.style.transform = `scale(${leftScaleX.toFixed(3)}, ${scaleY.toFixed(3)})`
      }
      if (rightEyeRef.current) {
        rightEyeRef.current.style.transform = `scale(${rightScaleX.toFixed(3)}, ${scaleY.toFixed(3)})`
      }

      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)

    return () => {
      disposed = true
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('pointermove', onPointerMove)
      for (const id of timers) {
        window.clearTimeout(id)
      }
      timers.clear()
    }
  }, [size])

  const eyeW = Math.max(2.6, Number((size * 0.145).toFixed(2)))
  const eyeH = Math.max(3.8, Number((size * 0.22).toFixed(2)))
  const eyeGap = Math.max(2.5, Number((size * 0.14).toFixed(2)))
  const glintSize = Math.max(1.2, Number((eyeW * 0.42).toFixed(2)))

  return (
    <div
      ref={rootRef}
      title={title}
      style={{
        width: size,
        height: size,
        perspective: '140px',
        opacity: dim ? 0.45 : 1,
      }}
      className="relative shrink-0 select-none transition-opacity"
    >
      <div
        ref={sphereRef}
        style={{
          width: '100%',
          height: '100%',
          borderRadius: '50%',
          position: 'relative',
          overflow: 'hidden',
          transformStyle: 'preserve-3d',
          willChange: 'transform',
          background: avatarUrl
            ? color
            : `radial-gradient(circle at 65% 78%, rgba(0,0,0,0.42) 0%, transparent 62%), ${color}`,
          boxShadow:
            'inset 0 1.5px 2px rgba(255,255,255,0.55), inset 0 -2px 4px rgba(0,0,0,0.52), 0 2px 6px rgba(0,0,0,0.45)',
        }}
        className="flex items-center justify-center"
      >
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={title ?? 'Bot avatar'}
            className="w-full h-full object-cover rounded-full"
            draggable={false}
          />
        ) : mood === 'error' ? (
          <div ref={eyesGroupRef} className="flex items-center justify-center pointer-events-none" aria-hidden>
            <svg width={size * 0.68} height={size * 0.38} viewBox="0 0 20 11" fill="none" stroke="#180d07" strokeWidth="1.9" strokeLinecap="round">
              <path d="M2.5 2.5 L6.8 6.8 M6.8 2.5 L2.5 6.8" />
              <path d="M13.2 2.5 L17.5 6.8 M17.5 2.5 L13.2 6.8" />
            </svg>
          </div>
        ) : (
          <div
            ref={eyesGroupRef}
            style={{ gap: eyeGap, willChange: 'transform' }}
            className="flex items-center justify-center pointer-events-none"
            aria-hidden
          >
            <div
              ref={leftEyeRef}
              style={{
                width: eyeW,
                height: eyeH,
                backgroundColor: '#160d07',
                borderRadius: 999,
                position: 'relative',
                transformOrigin: 'center center',
                willChange: 'transform',
              }}
            >
              <span
                style={{
                  width: glintSize,
                  height: glintSize,
                  borderRadius: '50%',
                  backgroundColor: 'rgba(255,255,255,0.88)',
                  position: 'absolute',
                  top: Math.max(0.5, eyeH * 0.14),
                  left: Math.max(0.4, eyeW * 0.18),
                }}
              />
            </div>
            <div
              ref={rightEyeRef}
              style={{
                width: eyeW,
                height: eyeH,
                backgroundColor: '#160d07',
                borderRadius: 999,
                position: 'relative',
                transformOrigin: 'center center',
                willChange: 'transform',
              }}
            >
              <span
                style={{
                  width: glintSize,
                  height: glintSize,
                  borderRadius: '50%',
                  backgroundColor: 'rgba(255,255,255,0.88)',
                  position: 'absolute',
                  top: Math.max(0.5, eyeH * 0.14),
                  left: Math.max(0.4, eyeW * 0.18),
                }}
              />
            </div>
          </div>
        )}

        {/* 3D 球面镜面高光罩（随目光反向偏移，增强立体陶瓷球观感） */}
        <div
          ref={highlightRef}
          aria-hidden
          className="absolute inset-[-15%] pointer-events-none rounded-full"
          style={{
            willChange: 'transform',
            background:
              'radial-gradient(circle at 32% 26%, rgba(255,255,255,0.44) 0%, rgba(255,255,255,0.12) 26%, transparent 56%)',
          }}
        />
      </div>
    </div>
  )
}
