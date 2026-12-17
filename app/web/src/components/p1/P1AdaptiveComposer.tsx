import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  FileText,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Plus,
  Smile,
  Square,
  X,
} from 'lucide-react'
import { uploadAttachmentApi } from '../../api/skybotApi'
import type {
  CustomEmojiItem,
  ModelItem,
  PermissionMode,
  ReasoningEffort,
  SessionContextMetrics,
  UploadedAttachmentItem,
} from '../../types/api'
import type { P1StudioPermissionMode, P1WorkspaceMode } from '../../types/p1Api'
import { ChatComposer } from '../chat/ChatComposer'
import { EmojiPicker } from '../chat/EmojiPicker'

function toChatPermissionMode(mode: P1StudioPermissionMode | '' | null | undefined): PermissionMode {
  if (mode === 'ask' || mode === 'own') return 'ask'
  if (mode === 'full-access' || mode === 'auto') return 'full_access'
  return 'accept_edits'
}

function fromChatPermissionMode(mode: PermissionMode): P1StudioPermissionMode {
  if (mode === 'ask') return 'ask'
  if (mode === 'full_access') return 'full-access'
  return 'accept-edits'
}

export interface P1AdaptiveComposerProps {
  workspaceMode: P1WorkspaceMode
  scopeKey: string
  targetName: string
  value: string
  onChange: (value: string) => void
  running: boolean
  disabled?: boolean
  onSend: (text: string) => void
  onStop: () => void
  // Studio-only controls (1:1 bf01cd7 ChatComposer binding)
  modelOverride: string
  models: ModelItem[]
  globalApiModels?: ModelItem[]
  botProvider?: string
  onModelChange: (modelId: string) => void
  permOverride: '' | P1StudioPermissionMode
  projectPermission?: P1StudioPermissionMode | null
  onPermChange: (mode: '' | P1StudioPermissionMode) => void
  reasoningEffort: ReasoningEffort
  onReasoningEffortChange: (effort: ReasoningEffort) => void
  contextMetrics?: SessionContextMetrics
  contextUsedTokens: number
  contextLimitTokens: number
  onClearSession: () => void
}

/**
 * 双空间自适应对话输入框（P1AdaptiveComposer）
 * - Flow 随行空间：极简 Mira 风格（深炭灰圆角卡片、左 3 图标[表情/图片/+]、右 2 按钮[展开/圆形发送]）
 * - Studio 工程空间：1:1 源码级直出 bf01cd7 原版 ChatComposer（表情、+菜单、航海权限图标、模型+推理滑块、电量条+缓存命中率气泡、3D 霓虹机械键帽发送键）
 */
export function P1AdaptiveComposer({
  workspaceMode,
  scopeKey,
  targetName,
  value,
  onChange,
  running,
  disabled = false,
  onSend,
  onStop,
  modelOverride,
  models,
  globalApiModels,
  botProvider,
  onModelChange,
  permOverride,
  projectPermission,
  onPermChange,
  reasoningEffort,
  onReasoningEffortChange,
  contextMetrics,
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
  const [compactNotice, setCompactNotice] = useState<string | null>(null)
  const compactTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (compactTimerRef.current !== null) {
        window.clearTimeout(compactTimerRef.current)
      }
    }
  }, [])

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Auto-resize textarea (Flow mode)
  useEffect(() => {
    if (!isFlow) return
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const minH = expandedEditor ? 220 : 28
    const maxH = expandedEditor ? 340 : 150
    const nextH = Math.max(minH, Math.min(maxH, el.scrollHeight))
    el.style.height = `${nextH}px`
  }, [value, expandedEditor, isFlow])

  // ── Studio 工程空间：1:1 源码级还原 bf01cd7 ChatComposer ────────────────────
  if (!isFlow) {
    const limitTokens = Math.max(1, contextMetrics?.limitTokens ?? contextLimitTokens)
    const usedTokens = contextMetrics?.usedTokens ?? contextUsedTokens
    const ctxUsed = Math.min(1, Math.max(0, usedTokens / limitTokens))
    const effectivePerm = permOverride || projectPermission || 'accept-edits'

    return (
      <div data-p1-composer="true" data-composer-mode="studio" data-studio-bf01cd7-composer="true">
        {compactNotice && (
          <div
            role="status"
            className="mx-4 mb-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] border border-white/[0.1] text-[11.5px] text-[#DCE4F2] flex items-center justify-between gap-2"
          >
            <span>{compactNotice}</span>
            <button
              type="button"
              onClick={() => setCompactNotice(null)}
              aria-label="关闭提示"
              className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              <X size={12} />
            </button>
          </div>
        )}
        <ChatComposer
          key={scopeKey}
          studioTheme={true}
          hideEmoji={true}
          running={running}
          disabled={disabled}
          ctxUsed={ctxUsed}
          contextMetrics={contextMetrics}
          compacting={false}
          onCompress={() => {
            const msg = '上下文压缩将在后续接入'
            setCompactNotice(msg)
            if (compactTimerRef.current !== null) {
              window.clearTimeout(compactTimerRef.current)
            }
            compactTimerRef.current = window.setTimeout(() => {
              setCompactNotice(prev => (prev === msg ? null : prev))
              compactTimerRef.current = null
            }, 3000)
          }}
          onClear={onClearSession}
          isSingleChat={true}
          liveModels={models}
          globalApiModels={globalApiModels ?? models}
          botProvider={botProvider}
          selectedModel={modelOverride || null}
          sessionOverride={{
            channel: null,
            cliAgent: null,
            modelId: modelOverride || null,
            reasoningEffort,
          }}
          onModelChange={id => onModelChange(id ?? '')}
          onSessionOverrideChange={patch => {
            if (patch.modelId !== undefined) {
              onModelChange(patch.modelId ?? '')
            }
            if (patch.reasoningEffort !== undefined && patch.reasoningEffort !== null) {
              onReasoningEffortChange(patch.reasoningEffort)
            }
          }}
          onResetSessionOverride={() => {
            onModelChange('')
            onReasoningEffortChange('medium')
          }}
          permissionMode={toChatPermissionMode(effectivePerm)}
          onPermissionModeChange={mode => onPermChange(fromChatPermissionMode(mode))}
          onSend={onSend}
          onStop={onStop}
        />
      </div>
    )
  }

  // ── Flow 随行空间：极简 Mira 风格 ───────────────────────────────────────────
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

  return (
    <div
      data-p1-composer="true"
      data-composer-mode="flow"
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
                <FileText size={13.5} className="text-[#8CE0C3]" />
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

      {/* Flow 随行空间：极简 Mira 风格（1:1 还原参考图） */}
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
    </div>
  )
}
