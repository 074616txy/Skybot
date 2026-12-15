import { useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import type { WorkspaceMode } from '../../types/api'

interface RubberSearchInputProps {
  value: string
  onChange: (value: string) => void
  workspaceMode: WorkspaceMode
  placeholder?: string
  className?: string
}

/**
 * 二级栏内嵌「橡皮弹性搜索框（Rubber Search 交互升级版）」
 * - 默认未聚焦态：安静收敛为低对比度暗色胶囊框（高 32px，背景 rgba(255,255,255,0.05)）
 * - 点击聚焦 / 悬停激活瞬间：横向舒展并触发 320ms 纵向果冻回弹（scaleY 1 -> 0.92 -> 1.04 -> 1）
 * - 外边框亮起 1px 当前空间专属柔光（Flow #8CE0C3 / Studio #8CC8FF）
 */
export function RubberSearchInput({
  value,
  onChange,
  workspaceMode,
  placeholder = '搜索会话…',
  className = '',
}: RubberSearchInputProps) {
  const [focused, setFocused] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [bouncing, setBouncing] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const active = focused || hovered || value.length > 0
  const accentColor = workspaceMode === 'studio' ? '#8CC8FF' : '#8CE0C3'
  const accentGlow = workspaceMode === 'studio'
    ? 'rgba(140, 200, 255, 0.22)'
    : 'rgba(140, 224, 195, 0.22)'

  function triggerBounce() {
    setBouncing(true)
  }

  return (
    <div
      data-rubber-search="true"
      data-rubber-space={workspaceMode}
      onAnimationEnd={() => setBouncing(false)}
      onMouseEnter={() => {
        if (!hovered && !focused) triggerBounce()
        setHovered(true)
      }}
      onMouseLeave={() => setHovered(false)}
      onClick={() => inputRef.current?.focus()}
      style={{
        height: 32,
        backgroundColor: active ? 'rgba(255, 255, 255, 0.075)' : 'rgba(255, 255, 255, 0.05)',
        borderColor: focused
          ? accentColor
          : hovered
            ? `${accentColor}88`
            : 'rgba(255, 255, 255, 0.06)',
        boxShadow: focused ? `0 0 0 1px ${accentColor}33, 0 0 12px ${accentGlow}` : 'none',
        transition: 'background-color 180ms ease, border-color 180ms ease, box-shadow 200ms ease, padding 200ms ease',
      }}
      className={`relative rounded-full border flex items-center gap-2 cursor-text ${
        active ? 'px-3' : 'px-2.5'
      } ${bouncing ? 'animate-rubber-bounce' : ''} ${className}`}
    >
      <Search
        size={13.5}
        style={{
          color: active ? accentColor : '#6B7280',
          opacity: active ? 1 : 0.7,
          transition: 'color 180ms ease, opacity 180ms ease, transform 180ms ease',
          transform: active ? 'scale(1.04)' : 'scale(0.95)',
        }}
        className="shrink-0"
      />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        onFocus={() => {
          setFocused(true)
          triggerBounce()
        }}
        onBlur={() => setFocused(false)}
        placeholder={placeholder}
        className="flex-1 min-w-0 bg-transparent text-[12px] text-[#E8ECF4] placeholder:text-zinc-400 outline-none"
      />
      {value && (
        <button
          type="button"
          aria-label="清空搜索"
          onClick={e => {
            e.stopPropagation()
            onChange('')
            inputRef.current?.focus()
          }}
          className="p-0.5 rounded-full text-zinc-400 hover:text-zinc-200 cursor-pointer shrink-0"
        >
          <X size={12} />
        </button>
      )}
    </div>
  )
}
