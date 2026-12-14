import React from 'react'

export function MiraToggle({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  ariaLabel: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => { if (!disabled) onChange(!checked) }}
      className={`relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full border transition-colors duration-150 ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
      } ${
        checked
          ? 'bg-[#E5E7EB] border-[#E5E7EB]'
          : 'bg-[#2E333C] border-white/[0.08] hover:border-white/[0.16]'
      }`}
    >
      <span
        className={`inline-block h-[16px] w-[16px] rounded-full transition-transform duration-150 ${
          checked
            ? 'translate-x-[18px] bg-[#1D2026]'
            : 'translate-x-[2px] bg-[#D1D5DB]'
        }`}
      />
    </button>
  )
}

export function MiraSegmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: ReadonlyArray<{ id: T; label: string }>
  value: T
  onChange: (next: T) => void
  ariaLabel?: string
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex items-center rounded-[8px] bg-[#282C34] border border-white/[0.07] p-[2px] shrink-0"
    >
      {options.map(opt => {
        const active = opt.id === value
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.id)}
            className={`px-2.5 py-1 rounded-[6px] text-[12px] transition-colors cursor-pointer ${
              active
                ? 'bg-[#3C424E] text-[#F3F4F6] font-medium shadow-xs'
                : 'text-[#9CA3AF] hover:text-[#E5E7EB]'
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function MiraSectionTitle({
  title,
  subtitle,
  badge,
  right,
}: {
  title: string
  subtitle?: string
  badge?: string | number
  right?: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-3 mb-2.5">
      <div className="flex items-baseline gap-2 min-w-0">
        <h3 className="text-[13.5px] font-semibold text-[#F3F4F6] tracking-[-0.01em]">{title}</h3>
        {badge !== undefined && (
          <span className="text-[12px] text-[#9CA3AF] font-normal">{badge}</span>
        )}
        {subtitle && (
          <span className="text-[12px] text-[#8B92A0] truncate">{subtitle}</span>
        )}
      </div>
      {right && <div className="flex items-center gap-2 shrink-0">{right}</div>}
    </div>
  )
}

export function MiraCard({
  children,
  className = '',
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={`rounded-[10px] bg-[#1F2329] border border-white/[0.06] ${className}`}
    >
      {children}
    </div>
  )
}

export function MiraSettingRow({
  title,
  description,
  children,
  className = '',
}: {
  title: string
  description?: string
  children?: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={`flex items-center justify-between gap-4 px-5 py-4 border-b border-white/[0.06] last:border-b-0 ${className}`}
    >
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-medium text-[#E5E7EB] leading-snug">{title}</div>
        {description && (
          <div className="text-[12px] text-[#8B92A0] mt-1 leading-relaxed">{description}</div>
        )}
      </div>
      {children && <div className="shrink-0 flex items-center gap-2">{children}</div>}
    </div>
  )
}

export function MiraSelect({
  value,
  onChange,
  options,
  ariaLabel,
  className = '',
}: {
  value: string
  onChange: (next: string) => void
  options: ReadonlyArray<{ value: string; label: string }>
  ariaLabel: string
  className?: string
}) {
  return (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={e => onChange(e.target.value)}
      className={`h-8 px-3 rounded-[8px] bg-[#282C34] border border-white/[0.09] text-[12.5px] text-[#E5E7EB] outline-none focus:border-white/[0.22] cursor-pointer transition-colors ${className}`}
    >
      {options.map(opt => (
        <option key={opt.value} value={opt.value} className="bg-[#1F2329] text-[#E5E7EB]">
          {opt.label}
        </option>
      ))}
    </select>
  )
}

export function MiraButton({
  children,
  onClick,
  variant = 'secondary',
  disabled = false,
  className = '',
  type = 'button',
  title,
}: {
  children: React.ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  disabled?: boolean
  className?: string
  type?: 'button' | 'submit'
  title?: string
}) {
  const styles = {
    primary: 'bg-[#E5E7EB] text-[#111827] border-transparent hover:bg-white font-medium',
    secondary: 'bg-[#282C34] text-[#E5E7EB] border-white/[0.09] hover:bg-[#313640] hover:border-white/[0.16]',
    ghost: 'bg-transparent text-[#9CA3AF] border-transparent hover:text-[#F3F4F6] hover:bg-white/[0.05]',
    danger: 'bg-rose-500/10 text-rose-300 border-rose-500/30 hover:bg-rose-500/20',
  }[variant]

  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[8px] border text-[12.5px] transition-colors ${
        disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
      } ${styles} ${className}`}
    >
      {children}
    </button>
  )
}
