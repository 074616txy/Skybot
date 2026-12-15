import { useEffect, useRef, useState } from 'react'
import {
  Anchor,
  ArrowUp,
  Check,
  ChevronDown,
  Compass,
  FileText,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Plus,
  Sailboat,
  Shield,
  Smile,
  Square,
  X,
  Zap,
} from 'lucide-react'
import { uploadAttachmentApi } from '../../api/skybotApi'
import type {
  CustomEmojiItem,
  ModelItem,
  ReasoningEffort,
  UploadedAttachmentItem,
} from '../../types/api'
import type { P1StudioPermissionMode, P1WorkspaceMode } from '../../types/p1Api'
import { EmojiPicker } from '../chat/EmojiPicker'
import { STUDIO_PERMISSION_OPTIONS, getStudioPermissionLabel } from './p1Helpers'

const THINK_LEVELS: ReadonlyArray<{ label: string; value: ReasoningEffort }> = [
  { label: 'Off', value: 'off' },
  { label: 'Low', value: 'low' },
  { label: 'Med', value: 'medium' },
  { label: 'High', value: 'high' },
  { label: 'Max', value: 'max' },
]

function formatCompactTokens(n: number): string {
  const safe = Math.max(0, Math.round(n))
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(1)}M`
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(1)}k`
  return String(safe)
}

function getPermIcon(mode: P1StudioPermissionMode | '') {
  if (mode === 'full-access' || mode === 'auto') return Sailboat
  if (mode === 'accept-edits') return Compass
  if (mode === 'own') return Shield
  return Anchor
}

export interface P1AdaptiveComposerProps {
  workspaceMode: P1WorkspaceMode
  targetName: string
  value: string
  onChange: (value: string) => void
  running: boolean
  disabled?: boolean
  onSend: (text: string) => void
  onStop: () => void
  // Studio-only controls (restored from bf01cd7 battery template)
  modelOverride: string
  defaultModelLabel?: string | null
  models: ModelItem[]
  onModelChange: (modelId: string) => void
  permOverride: '' | P1StudioPermissionMode
  projectPermission?: P1StudioPermissionMode | null
  onPermChange: (mode: '' | P1StudioPermissionMode) => void
  reasoningEffort: ReasoningEffort
  onReasoningEffortChange: (effort: ReasoningEffort) => void
  contextUsedTokens: number
  contextLimitTokens: number
  onClearSession: () => void
}

/**
 * 双空间自适应对话输入框（P1AdaptiveComposer）
 * - Flow 随行空间：极简 Mira 风格（深炭灰圆角卡片、左 3 图标[表情/图片/+]、右 2 按钮[展开/圆形发送]）
 * - Studio 工程空间：还原 bf01cd7 上下文电量模板（执行权限、模型选择、推理强度、上下文占用电量条 + #8CC8FF 高亮）
 */
export function P1AdaptiveComposer({
  workspaceMode,
  targetName,
  value,
  onChange,
  running,
  disabled = false,
  onSend,
  onStop,
  modelOverride,
  defaultModelLabel,
  models,
  onModelChange,
  permOverride,
  projectPermission,
  onPermChange,
  reasoningEffort,
  onReasoningEffortChange,
  contextUsedTokens,
  contextLimitTokens,
  onClearSession,
}: P1AdaptiveComposerProps) {
  const isFlow = workspaceMode === 'flow'
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [expandedEditor, setExpandedEditor] = useState(false)
  const [pendingAttachments, setPendingAttachments] = useState<UploadedAttachmentItem[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadErr, setUploadErr] = useState<string | null>(null)

  // Studio popovers
  const [permMenuOpen, setPermMenuOpen] = useState(false)
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [effortMenuOpen, setEffortMenuOpen] = useState(false)
  const [batteryOpen, setBatteryOpen] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const studioBarRef = useRef<HTMLDivElement>(null)

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const minH = expandedEditor ? 220 : (isFlow ? 28 : 40)
    const maxH = expandedEditor ? 340 : 150
    const nextH = Math.max(minH, Math.min(maxH, el.scrollHeight))
    el.style.height = `${nextH}px`
  }, [value, expandedEditor, isFlow])

  // Close Studio dropdowns on outside click / Escape
  useEffect(() => {
    if (!permMenuOpen && !modelMenuOpen && !effortMenuOpen && !batteryOpen) return
    function onDown(e: MouseEvent) {
      if (studioBarRef.current && !studioBarRef.current.contains(e.target as Node)) {
        setPermMenuOpen(false)
        setModelMenuOpen(false)
        setEffortMenuOpen(false)
        setBatteryOpen(false)
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setPermMenuOpen(false)
        setModelMenuOpen(false)
        setEffortMenuOpen(false)
        setBatteryOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [permMenuOpen, modelMenuOpen, effortMenuOpen, batteryOpen])

  function insertTextAtCursor(snippet: string) {
    const el = textareaRef.current
    if (!el) {
      onChange(value + snippet)
      return
    }
    const start = el.selectionStart ?? value.length
    const end = el.selectionEnd ?? value.length
    const next = value.slice(0, start) + snippet + value.slice(end)
    onChange(next)
    window.requestAnimationFrame(() => {
      el.focus()
      const pos = start + snippet.length
      el.setSelectionRange(pos, pos)
    })
  }

  async function handleFilesSelected(fileList: FileList | null) {
    if (!fileList || fileList.length === 0 || uploading) return
    setUploading(true)
    setUploadErr(null)
    try {
      const uploaded: UploadedAttachmentItem[] = []
      for (const file of Array.from(fileList)) {
        const item = await uploadAttachmentApi(file)
        uploaded.push(item)
      }
      setPendingAttachments(prev => [...prev, ...uploaded])
    } catch (err) {
      setUploadErr((err as Error).message || '附件上传失败')
    } finally {
      setUploading(false)
    }
  }

  function composePayloadText(baseText: string): string {
    const trimmed = baseText.trim()
    if (pendingAttachments.length === 0) return trimmed
    const attLines = pendingAttachments.map(att =>
      att.kind === 'image'
        ? `[图片附件: ${att.filename}](${att.url})`
        : `[附件: ${att.filename}](${att.url})`,
    )
    return [trimmed, ...attLines].filter(Boolean).join('\n')
  }

  const hasContent = value.trim().length > 0 || pendingAttachments.length > 0
  const canSend = !running && !disabled && hasContent

  function handleTriggerSend() {
    if (!canSend) return
    const payload = composePayloadText(value)
    if (!payload) return
    onChange('')
    setPendingAttachments([])
    setExpandedEditor(false)
    setEmojiOpen(false)
    onSend(payload)
  }

  function handleSendQuickToken(token: string) {
    if (running || disabled) return
    setEmojiOpen(false)
    onSend(token)
  }

  // Context battery metrics (Studio)
  const limitTokens = Math.max(1, contextLimitTokens)
  const usedRatio = Math.min(1, Math.max(0, contextUsedTokens / limitTokens))
  const usedPct = contextUsedTokens > 0 && usedRatio * 100 < 1 ? 1 : Math.round(usedRatio * 100)
  const batteryColor = usedPct < 60 ? '#8CC8FF' : usedPct < 85 ? '#F59E0B' : '#EF4444'
  const barWidthPct = contextUsedTokens > 0 ? Math.max(5, Math.min(100, usedRatio * 100)) : 0

  const effectivePerm = permOverride || projectPermission || 'accept-edits'
  const PermIcon = getPermIcon(effectivePerm)
  const selectedModelObj = models.find(m => m.id === modelOverride)
  const modelButtonLabel = selectedModelObj?.label
    || (modelOverride ? modelOverride : (defaultModelLabel || '默认模型'))
  const thinkIdx = Math.max(0, THINK_LEVELS.findIndex(t => t.value === reasoningEffort))

  return (
    <div
      data-p1-composer="true"
      data-composer-mode={workspaceMode}
      className="px-4 pb-3.5 pt-2 shrink-0 bg-[#0A0A0A]"
    >
      {/* Hidden file inputs */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={e => {
          void handleFilesSelected(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={e => {
          void handleFilesSelected(e.target.files)
          e.target.value = ''
        }}
      />

      {/* Upload error banner */}
      {uploadErr && (
        <div className="mb-2 px-3 py-1.5 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/35 text-[11.5px] text-rose-200 flex items-center justify-between gap-2">
          <span className="truncate">{uploadErr}</span>
          <button
            type="button"
            onClick={() => setUploadErr(null)}
            className="text-rose-300 hover:text-white cursor-pointer shrink-0"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* Pending attachments strip */}
      {pendingAttachments.length > 0 && (
        <div className="mb-2 flex items-center gap-2 flex-wrap">
          {pendingAttachments.map(att => (
            <div
              key={att.id}
              className="flex items-center gap-2 px-2 py-1 rounded-xl bg-[#1A1D24] border border-white/[0.09] text-[11.5px] text-zinc-200"
            >
              {att.kind === 'image' ? (
                <img
                  src={att.url}
                  alt={att.filename}
                  className="w-7 h-7 rounded-md object-cover border border-white/[0.1]"
                />
              ) : (
                <FileText size={13.5} className={isFlow ? 'text-[#8CE0C3]' : 'text-[#8CC8FF]'} />
              )}
              <span className="max-w-[150px] truncate">{att.filename}</span>
              <button
                type="button"
                aria-label={`移除 ${att.filename}`}
                onClick={() => setPendingAttachments(prev => prev.filter(p => p.id !== att.id))}
                className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {isFlow ? (
        /* ── Flow 随行空间：极简 Mira 风格（1:1 还原参考图） ── */
        <div
          data-flow-mira-composer="true"
          className="relative rounded-[18px] bg-[#20232B] border border-white/[0.08] focus-within:border-[#8CE0C3]/35 px-4 pt-3 pb-2.5 transition-colors shadow-[0_8px_24px_rgba(0,0,0,0.32)]"
        >
          {/* 顶部单/多行自适应输入区 */}
          <textarea
            ref={textareaRef}
            aria-label="输入随行消息"
            value={value}
            onChange={e => onChange(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape' && expandedEditor) {
                e.preventDefault()
                setExpandedEditor(false)
                return
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                handleTriggerSend()
              }
            }}
            rows={1}
            placeholder={`发消息到 ${targetName}`}
            className="w-full bg-transparent border-0 text-[13.5px] leading-relaxed text-[#E8ECF4] placeholder:text-zinc-400 outline-none resize-none"
          />

          {/* 底部工具栏：左侧 3 图标（表情 / 图片 / +）+ 右侧 2 按钮（展开 / 圆形发送） */}
          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="relative flex items-center gap-1.5">
              <EmojiPicker
                open={emojiOpen}
                onClose={() => setEmojiOpen(false)}
                onSendSticker={handleSendQuickToken}
                onInsertEmoji={insertTextAtCursor}
                onSendCustomEmoji={(item: CustomEmojiItem) =>
                  handleSendQuickToken(`[emoji_img:${item.url}|${item.label}]`)
                }
              />

              <button
                type="button"
                data-emoji-trigger="true"
                aria-label="表情"
                title="插入表情或贴图"
                onClick={() => setEmojiOpen(o => !o)}
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  emojiOpen
                    ? 'bg-[#8CE0C3]/15 text-[#8CE0C3]'
                    : 'text-zinc-400 hover:text-[#E8ECF4] hover:bg-white/[0.07]'
                }`}
              >
                <Smile size={17} strokeWidth={1.75} />
              </button>

              <button
                type="button"
                aria-label="上传图片"
                title="上传图片"
                disabled={uploading}
                onClick={() => imageInputRef.current?.click()}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-[#E8ECF4] hover:bg-white/[0.07] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <ImageIcon size={17} strokeWidth={1.75} />
              </button>

              <button
                type="button"
                aria-label="添加附件"
                title="添加文件附件"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-[#E8ECF4] hover:bg-white/[0.07] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Plus size={18} strokeWidth={1.75} />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={expandedEditor ? '收起输入框' : '展开全屏编辑'}
                title={expandedEditor ? '收起输入框 (Esc)' : '展开编辑区'}
                onClick={() => {
                  setExpandedEditor(v => !v)
                  textareaRef.current?.focus()
                }}
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  expandedEditor
                    ? 'bg-[#8CE0C3]/15 text-[#8CE0C3]'
                    : 'text-zinc-400 hover:text-[#E8ECF4] hover:bg-white/[0.07]'
                }`}
              >
                {expandedEditor ? (
                  <Minimize2 size={15} strokeWidth={1.75} />
                ) : (
                  <Maximize2 size={15} strokeWidth={1.75} />
                )}
              </button>

              {running ? (
                <button
                  type="button"
                  aria-label="停止生成"
                  title="停止生成"
                  onClick={onStop}
                  className="w-8 h-8 rounded-full bg-[#EF4444]/20 hover:bg-[#EF4444]/30 border border-[#EF4444]/45 text-rose-200 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Square size={11} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  data-flow-send-btn="true"
                  aria-label="发送消息"
                  title="发送 (Enter)"
                  disabled={!canSend}
                  onClick={handleTriggerSend}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
                    canSend
                      ? 'bg-[#8CE0C3] hover:bg-[#78D4B4] text-[#121418] shadow-[0_0_14px_rgba(140,224,195,0.3)] cursor-pointer'
                      : 'bg-white/[0.09] text-zinc-500 cursor-not-allowed'
                  }`}
                >
                  <ArrowUp size={16} strokeWidth={2.25} />
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ── Studio 工程空间：还原 bf01cd7 上下文电量模板（权限 / 模型 / 推理强度 / 电量条） ── */
        <div
          ref={studioBarRef}
          data-studio-battery-composer="true"
          className="relative rounded-[16px] bg-[#16181F] border border-white/[0.09] focus-within:border-[#8CC8FF]/45 px-3.5 pt-2.5 pb-2 transition-colors shadow-[0_8px_24px_rgba(0,0,0,0.38)]"
        >
          <textarea
            ref={textareaRef}
            aria-label="输入工程对话消息"
            value={value}
            onChange={e => onChange(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                handleTriggerSend()
              }
            }}
            rows={2}
            placeholder="向工程舱发送指令或问题…（Enter 发送，Shift+Enter 换行）"
            className="w-full bg-transparent border-0 text-[13px] leading-relaxed text-[#E8ECF4] placeholder:text-zinc-400 outline-none resize-none"
          />

          <div className="mt-2 pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 flex-wrap">
            {/* 左侧：表情 + 附件 + 执行权限切换 */}
            <div className="relative flex items-center gap-1">
              <EmojiPicker
                open={emojiOpen}
                onClose={() => setEmojiOpen(false)}
                onSendSticker={handleSendQuickToken}
                onInsertEmoji={insertTextAtCursor}
                onSendCustomEmoji={(item: CustomEmojiItem) =>
                  handleSendQuickToken(`[emoji_img:${item.url}|${item.label}]`)
                }
              />

              <button
                type="button"
                data-emoji-trigger="true"
                aria-label="表情"
                title="插入表情"
                onClick={() => setEmojiOpen(o => !o)}
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  emojiOpen
                    ? 'bg-[#8CC8FF]/15 text-[#8CC8FF]'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07]'
                }`}
              >
                <Smile size={15.5} strokeWidth={1.75} />
              </button>

              <button
                type="button"
                aria-label="添加附件"
                title="上传文件或截图附件"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Plus size={16} strokeWidth={1.75} />
              </button>

              {/* 执行权限切换器 */}
              <div className="relative">
                <button
                  type="button"
                  data-studio-perm-btn="true"
                  aria-label="执行权限切换"
                  aria-expanded={permMenuOpen}
                  onClick={() => {
                    setPermMenuOpen(o => !o)
                    setModelMenuOpen(false)
                    setEffortMenuOpen(false)
                    setBatteryOpen(false)
                  }}
                  className="h-7 px-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[11px] text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <PermIcon size={12.5} className="text-[#8CC8FF] shrink-0" />
                  <span className="max-w-[92px] truncate">
                    {getStudioPermissionLabel(effectivePerm)}
                  </span>
                  <ChevronDown size={11} className="text-zinc-400 shrink-0" />
                </button>

                {permMenuOpen && (
                  <div className="absolute bottom-9 left-0 w-56 rounded-xl bg-[#1C2029] border border-white/[0.1] shadow-2xl p-1.5 z-50 flex flex-col gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        onPermChange('')
                        setPermMenuOpen(false)
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-lg text-left text-[11.5px] flex items-center justify-between cursor-pointer ${
                        permOverride === ''
                          ? 'bg-[#8CC8FF]/15 text-[#8CC8FF]'
                          : 'text-zinc-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <span>跟随项目设置</span>
                      {permOverride === '' && <Check size={12} />}
                    </button>
                    {STUDIO_PERMISSION_OPTIONS.map(opt => {
                      const active = permOverride === opt.value
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            onPermChange(opt.value)
                            setPermMenuOpen(false)
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-left text-[11.5px] flex items-center justify-between cursor-pointer ${
                            active
                              ? 'bg-[#8CC8FF]/15 text-[#8CC8FF]'
                              : 'text-zinc-300 hover:bg-white/[0.06]'
                          }`}
                        >
                          <span className="truncate">{opt.label}</span>
                          {active && <Check size={12} />}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* 右侧：模型选择 + 推理强度 + 上下文电量条 + 发送 */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {/* 模型选择 */}
              <div className="relative">
                <button
                  type="button"
                  data-studio-model-btn="true"
                  aria-label="选择对话模型"
                  aria-expanded={modelMenuOpen}
                  onClick={() => {
                    setModelMenuOpen(o => !o)
                    setPermMenuOpen(false)
                    setEffortMenuOpen(false)
                    setBatteryOpen(false)
                  }}
                  className="h-7 px-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[11px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <span className="max-w-[110px] truncate">{modelButtonLabel}</span>
                  <ChevronDown size={11} className="text-zinc-400 shrink-0" />
                </button>

                {modelMenuOpen && (
                  <div className="absolute bottom-9 right-0 w-56 max-h-60 overflow-y-auto rounded-xl bg-[#1C2029] border border-white/[0.1] shadow-2xl p-1.5 z-50 flex flex-col gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        onModelChange('')
                        setModelMenuOpen(false)
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-lg text-left text-[11.5px] flex items-center justify-between cursor-pointer ${
                        modelOverride === ''
                          ? 'bg-[#8CC8FF]/15 text-[#8CC8FF]'
                          : 'text-zinc-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <span className="truncate">
                        默认{defaultModelLabel ? ` (${defaultModelLabel})` : ''}
                      </span>
                      {modelOverride === '' && <Check size={12} />}
                    </button>
                    {models.map(m => {
                      const active = modelOverride === m.id
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            onModelChange(m.id)
                            setModelMenuOpen(false)
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-left text-[11.5px] flex items-center justify-between cursor-pointer ${
                            active
                              ? 'bg-[#8CC8FF]/15 text-[#8CC8FF]'
                              : 'text-zinc-300 hover:bg-white/[0.06]'
                          }`}
                        >
                          <span className="truncate">{m.label}</span>
                          {active && <Check size={12} />}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* 推理强度（Effort） */}
              <div className="relative">
                <button
                  type="button"
                  data-studio-effort-btn="true"
                  aria-label="推理强度"
                  aria-expanded={effortMenuOpen}
                  onClick={() => {
                    setEffortMenuOpen(o => !o)
                    setPermMenuOpen(false)
                    setModelMenuOpen(false)
                    setBatteryOpen(false)
                  }}
                  title="切换推理强度 (Effort)"
                  className="h-7 px-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[11px] text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Zap size={11.5} className="text-[#8CC8FF] shrink-0" />
                  <span className="font-mono text-[10.5px]">
                    {THINK_LEVELS[thinkIdx]?.label ?? 'Med'}
                  </span>
                </button>

                {effortMenuOpen && (
                  <div className="absolute bottom-9 right-0 w-44 rounded-xl bg-[#1C2029] border border-white/[0.1] shadow-2xl p-2 z-50 flex flex-col gap-1.5">
                    <div className="text-[10.5px] text-zinc-400 flex items-center justify-between">
                      <span>推理强度</span>
                      <span className="font-mono text-[#8CC8FF]">
                        {THINK_LEVELS[thinkIdx]?.label}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      {THINK_LEVELS.map((lvl, idx) => (
                        <button
                          key={lvl.value}
                          type="button"
                          onClick={() => {
                            onReasoningEffortChange(lvl.value)
                            setEffortMenuOpen(false)
                          }}
                          className={`flex-1 py-1 rounded-md text-[10px] font-mono transition-colors cursor-pointer ${
                            idx === thinkIdx
                              ? 'bg-[#8CC8FF] text-[#121418] font-semibold'
                              : 'bg-white/[0.05] text-zinc-300 hover:bg-white/[0.1]'
                          }`}
                        >
                          {lvl.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 上下文占用电量条（bf01cd7 电量模板核心） */}
              <div className="relative">
                <button
                  type="button"
                  data-context-battery="true"
                  aria-label="上下文电量"
                  aria-expanded={batteryOpen}
                  title={`上下文已用 ${usedPct}%（${formatCompactTokens(contextUsedTokens)} / ${formatCompactTokens(limitTokens)}）`}
                  onClick={() => {
                    setBatteryOpen(o => !o)
                    setPermMenuOpen(false)
                    setModelMenuOpen(false)
                    setEffortMenuOpen(false)
                  }}
                  className="h-7 px-2 rounded-lg hover:bg-white/[0.07] border border-white/[0.07] flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <div className="w-11 h-1.5 bg-[#262A34] rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${barWidthPct}%`, backgroundColor: batteryColor }}
                    />
                  </div>
                  <span className="text-[10.5px] font-mono tabular-nums" style={{ color: batteryColor }}>
                    {usedPct}%
                  </span>
                </button>

                {batteryOpen && (
                  <div
                    data-context-popover="true"
                    className="absolute bottom-9 right-0 w-60 rounded-xl bg-[#1C2029] border border-white/[0.1] shadow-2xl p-3 z-50 flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between text-[11.5px] text-zinc-200">
                      <span>
                        上下文占用 <span className="font-mono font-semibold" style={{ color: batteryColor }}>{usedPct}%</span>
                      </span>
                      <span className="text-[10.5px] font-mono text-zinc-400">
                        {formatCompactTokens(contextUsedTokens)} / {formatCompactTokens(limitTokens)}
                      </span>
                    </div>
                    <div className="h-1.5 bg-[#262A34] rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${barWidthPct}%`, backgroundColor: batteryColor }}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClearSession()
                        setBatteryOpen(false)
                      }}
                      className="mt-0.5 h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-zinc-200 cursor-pointer transition-colors"
                    >
                      清空当前会话上下文
                    </button>
                  </div>
                )}
              </div>

              {/* 发送 / 停止 */}
              {running ? (
                <button
                  type="button"
                  aria-label="停止生成"
                  title="停止生成"
                  onClick={onStop}
                  className="w-7 h-7 rounded-full bg-[#EF4444]/20 hover:bg-[#EF4444]/30 border border-[#EF4444]/45 text-rose-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <Square size={10} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  data-studio-send-btn="true"
                  aria-label="发送消息"
                  title="发送 (Enter)"
                  disabled={!canSend}
                  onClick={handleTriggerSend}
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-all shrink-0 ${
                    canSend
                      ? 'bg-[#8CC8FF] hover:bg-[#76BCFC] text-[#121418] shadow-[0_0_14px_rgba(140,200,255,0.3)] cursor-pointer'
                      : 'bg-white/[0.09] text-zinc-500 cursor-not-allowed'
                  }`}
                >
                  <ArrowUp size={15} strokeWidth={2.25} />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
