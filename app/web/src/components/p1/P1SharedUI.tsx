import { useEffect, useState, type ReactNode } from 'react'
import { ArrowRightLeft, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { useStore } from '../../store'
import type { BotRolePreset } from './p1Helpers'

// ── Shared Sidebar Container (Flow & Studio) ────────────────────────────────

export interface P1SidebarShellProps {
  icon: ReactNode
  title: string
  count: number
  accent: 'emerald' | 'cyan'
  loading?: boolean
  onRefresh: () => void
  refreshTitle?: string
  onCreateClick: () => void
  createLabel?: string
  createTitle?: string
  /** Local error (automatically suppressed when global 503 storage banner is active) */
  error?: string | null
  globalStorageError?: string | null
  warningBanner?: ReactNode
  children: ReactNode
  widthClassName?: string
}

export function P1SidebarShell({
  icon,
  title,
  count,
  accent,
  loading = false,
  onRefresh,
  refreshTitle = '刷新列表',
  onCreateClick,
  createLabel = '新建',
  createTitle = '新建',
  error,
  globalStorageError,
  warningBanner,
  children,
  widthClassName = 'w-[268px]',
}: P1SidebarShellProps) {
  const p1WorkspaceEnabled = useStore(s => s.p1WorkspaceEnabled)
  const setP1WorkspaceEnabled = useStore(s => s.setP1WorkspaceEnabled)
  const setActiveView = useStore(s => s.setActiveView)

  const accentBtn = accent === 'emerald'
    ? 'bg-[#10B981]/15 hover:bg-[#10B981]/25 border-[#10B981]/40 text-[#6EE7B7]'
    : 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-500/40 text-cyan-200'
  const spinColor = accent === 'emerald' ? 'text-[#10B981]' : 'text-cyan-400'

  return (
    <aside
      className={`${widthClassName} shrink-0 border-r border-[#262626] bg-[#161616] flex flex-col min-h-0`}
    >
      {/* Header */}
      <div className="px-3.5 h-11 border-b border-[#262626] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {icon}
          <span className="text-[13px] font-semibold text-zinc-100 truncate">{title}</span>
          <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">{count}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            title={refreshTitle}
            aria-label={refreshTitle}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#262626] transition-colors cursor-pointer"
          >
            <RefreshCw size={12.5} className={loading ? `animate-spin ${spinColor}` : ''} />
          </button>
          <button
            type="button"
            onClick={onCreateClick}
            title={createTitle}
            className={`h-7 px-2.5 rounded-lg border text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${accentBtn}`}
          >
            <Plus size={12} />
            <span>{createLabel}</span>
          </button>
        </div>
      </div>

      {/* Deduplicated local error: hidden when global 503 storage banner is already visible */}
      {!globalStorageError && error && (
        <div className="mx-2.5 mt-2.5 px-3 py-2 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 text-[11.5px] text-rose-200 leading-relaxed shrink-0">
          {error}
        </div>
      )}

      {warningBanner}

      {/* Scrollable list */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1">
        {children}
      </div>

      {/* Bottom settings footer: houses [ P1 双空间 | P0 经典 ] switch */}
      <div className="px-3 py-2.5 border-t border-[#262626] bg-[#121214] shrink-0">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[10.5px] text-zinc-500 inline-flex items-center gap-1">
            <ArrowRightLeft size={10.5} />
            <span>工作区引擎</span>
          </span>
          <span className="text-[10px] text-zinc-600">默认双空间</span>
        </div>
        <div
          data-p1-engine-switcher="true"
          role="group"
          aria-label="聊天入口切换"
          className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#0A0A0A] border border-[#262626]"
        >
          <button
            type="button"
            data-engine-btn="p1"
            aria-pressed={p1WorkspaceEnabled}
            onClick={() => { setP1WorkspaceEnabled(true); setActiveView('chat') }}
            className={`py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              p1WorkspaceEnabled
                ? 'bg-[#262626] text-[#6EE7B7] border border-[#10B981]/30'
                : 'text-zinc-500 hover:text-zinc-200 border border-transparent'
            }`}
          >
            P1 双空间
          </button>
          <button
            type="button"
            data-engine-btn="p0"
            aria-pressed={!p1WorkspaceEnabled}
            onClick={() => { setP1WorkspaceEnabled(false); setActiveView('chat') }}
            className={`py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              !p1WorkspaceEnabled
                ? 'bg-[#262626] text-zinc-100 border border-[#3A3A44]'
                : 'text-zinc-500 hover:text-zinc-200 border border-transparent'
            }`}
          >
            P0 经典
          </button>
        </div>
      </div>
    </aside>
  )
}

// ── Shared Slide-Over Drawer (Personae/Memory & Project Settings) ───────────

export interface P1SlideDrawerTab {
  id: string
  label: string
  icon?: ReactNode
}

export interface P1SlideDrawerProps {
  open: boolean
  title: string
  subtitle?: string
  tabs?: ReadonlyArray<P1SlideDrawerTab>
  activeTab?: string
  onTabChange?: (id: string) => void
  onClose: () => void
  widthClassName?: string
  children: ReactNode
}

export function P1SlideDrawer({
  open,
  title,
  subtitle,
  tabs,
  activeTab,
  onTabChange,
  onClose,
  widthClassName = 'w-full max-w-[540px]',
  children,
}: P1SlideDrawerProps) {
  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      data-p1-slide-drawer="true"
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`${widthClassName} h-full bg-[#161616] border-l border-[#262626] shadow-2xl flex flex-col min-h-0 overflow-hidden text-zinc-100`}
      >
        <div className="px-5 py-3.5 border-b border-[#262626] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[14.5px] font-semibold text-zinc-100 truncate">{title}</h2>
            {subtitle && (
              <p className="text-[11.5px] text-zinc-400 truncate mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭抽屉"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#262626] transition-colors cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {tabs && tabs.length > 0 && onTabChange && (
          <div className="px-5 py-2.5 border-b border-[#262626] bg-[#121214] flex items-center gap-1.5 overflow-x-auto shrink-0">
            {tabs.map(t => {
              const active = activeTab === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onTabChange(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                    active
                      ? 'bg-[#262626] text-[#6EE7B7] border border-[#10B981]/35 font-medium'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#1E1E22] border border-transparent'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              )
            })}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto p-5 flex flex-col">
          {children}
        </div>
      </div>
    </div>
  )
}

// ── Shared Centered Modal Shell ─────────────────────────────────────────────

export interface P1ModalShellProps {
  open: boolean
  title: string
  subtitle?: string
  onClose: () => void
  busy?: boolean
  maxWidthClassName?: string
  children: ReactNode
}

export function P1ModalShell({
  open,
  title,
  subtitle,
  onClose,
  busy = false,
  maxWidthClassName = 'max-w-[480px]',
  children,
}: P1ModalShellProps) {
  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busy, onClose])

  if (!open) return null

  return (
    <div
      data-p1-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4"
      onMouseDown={e => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${maxWidthClassName} max-h-[88vh] rounded-2xl bg-[#161616] border border-[#262626] shadow-2xl flex flex-col overflow-hidden text-zinc-100`}
      >
        <div className="px-5 py-4 border-b border-[#262626] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-zinc-100 truncate">{title}</h2>
            {subtitle && (
              <p className="text-[12px] text-zinc-400 mt-1 leading-relaxed">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="关闭弹窗"
            className="p-1 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-[#262626] transition-colors cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 min-h-0">
          {children}
        </div>
      </div>
    </div>
  )
}

// ── Shared Empty State ──────────────────────────────────────────────────────

export interface P1EmptyStateProps {
  icon: ReactNode
  title: string
  description: string
  action?: ReactNode
  compact?: boolean
}

export function P1EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
}: P1EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center mx-auto ${
        compact ? 'py-8 px-3 max-w-[240px]' : 'my-auto py-12 px-6 max-w-[420px]'
      }`}
    >
      <div className="w-11 h-11 rounded-2xl bg-[#161616] border border-[#262626] flex items-center justify-center text-zinc-400 mb-3">
        {icon}
      </div>
      <div className="text-[13.5px] font-medium text-zinc-200">{title}</div>
      <p className="text-[12px] text-zinc-500 leading-relaxed mt-1.5">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

// ── Shared Preset Bot Creator Form (Zero technical IDs) ─────────────────────

export interface P1BotPresetCreatorProps {
  presets: ReadonlyArray<BotRolePreset>
  nameLabel?: string
  namePlaceholder?: string
  submitLabel?: string
  accent?: 'emerald' | 'cyan'
  busy?: boolean
  error?: string | null
  globalStorageError?: string | null
  onCancel: () => void
  onSubmit: (data: { name: string; preset: BotRolePreset | null; soulContent: string }) => Promise<void> | void
}

export function P1BotPresetCreator({
  presets,
  nameLabel = '助手名称',
  namePlaceholder = '例如：紫璃、代码小助手、文案搭档',
  submitLabel = '立即创建',
  accent = 'emerald',
  busy = false,
  error,
  globalStorageError,
  onCancel,
  onSubmit,
}: P1BotPresetCreatorProps) {
  const [name, setName] = useState('')
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(presets[0]?.id ?? null)
  const [soulContent, setSoulContent] = useState<string>(presets[0]?.soulTemplate ?? '')
  const [showSoulEditor, setShowSoulEditor] = useState(false)

  const selectedPreset = presets.find(p => p.id === selectedPresetId) ?? null

  function handleSelectPreset(preset: BotRolePreset) {
    setSelectedPresetId(preset.id)
    setSoulContent(preset.soulTemplate)
    if (!name.trim()) {
      setName(preset.defaultName)
    }
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || busy) return
    await onSubmit({
      name: name.trim(),
      preset: selectedPreset,
      soulContent: soulContent.trim(),
    })
  }

  const focusBorder = accent === 'emerald' ? 'focus:border-[#10B981]/60' : 'focus:border-cyan-500/60'
  const activeTag = accent === 'emerald'
    ? 'bg-[#10B981]/15 border-[#10B981]/45 text-[#6EE7B7]'
    : 'bg-cyan-500/15 border-cyan-500/45 text-cyan-200'
  const primaryBtn = accent === 'emerald'
    ? 'bg-[#10B981] hover:bg-[#059669] text-[#0A0A0A]'
    : 'bg-cyan-500 hover:bg-cyan-400 text-[#0A0A0A]'

  return (
    <form onSubmit={handleFormSubmit} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-[12px] font-medium text-zinc-300">
          {nameLabel} <span className="text-rose-400">*</span>
        </span>
        <input
          autoFocus
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder={namePlaceholder}
          className={`h-10 px-3 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 placeholder:text-zinc-600 outline-none ${focusBorder}`}
        />
      </label>

      {presets.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-zinc-300 inline-flex items-center gap-1.5">
              <Sparkles size={12.5} className={accent === 'emerald' ? 'text-[#10B981]' : 'text-cyan-400'} />
              <span>角色预设快捷标签</span>
            </span>
            <button
              type="button"
              onClick={() => setShowSoulEditor(v => !v)}
              className="text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              {showSoulEditor ? '收起初始人设' : '预览 / 微调初始人设'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {presets.map(p => {
              const active = selectedPresetId === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p)}
                  className={`px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    active
                      ? activeTag
                      : 'bg-[#0A0A0A] border-[#262626] text-zinc-300 hover:bg-[#262626]/60'
                  }`}
                >
                  <div className="text-[12.5px] font-medium truncate">{p.label}</div>
                  <div className="text-[10.5px] text-zinc-400 mt-0.5 line-clamp-2 leading-snug">
                    {p.summary}
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {showSoulEditor && (
        <label className="flex flex-col gap-1.5">
          <span className="text-[11.5px] text-zinc-400">初始人设说明（将自动写入 SOUL.md，创建后随时可改）</span>
          <textarea
            value={soulContent}
            onChange={e => setSoulContent(e.target.value)}
            rows={5}
            placeholder="描述这位助手的性格、职责和回答偏好…"
            className={`p-3 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-200 placeholder:text-zinc-600 leading-relaxed outline-none resize-y ${focusBorder}`}
          />
        </label>
      )}

      {!globalStorageError && error && (
        <div className="px-3 py-2 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 text-[12px] text-rose-200 leading-relaxed">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="h-9 px-3.5 rounded-xl bg-[#262626]/70 hover:bg-[#262626] border border-[#262626] text-[12.5px] text-zinc-300 transition-colors cursor-pointer"
        >
          取消
        </button>
        <button
          type="submit"
          disabled={busy || !name.trim()}
          className={`h-9 px-4 rounded-xl text-[12.5px] font-semibold transition-colors disabled:opacity-45 cursor-pointer ${primaryBtn}`}
        >
          {busy ? '创建中…' : submitLabel}
        </button>
      </div>
    </form>
  )
}
