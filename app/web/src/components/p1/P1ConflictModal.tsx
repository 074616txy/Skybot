import { useState } from 'react'
import { AlertTriangle, RefreshCw, X } from 'lucide-react'
import type { P1VersionConflictError } from '../../api/p1Api'

export interface P1ConflictModalProps {
  open: boolean
  title: string
  conflict: P1VersionConflictError | null
  localSummary: string
  serverSummary: string | null
  latestEtag: string | null
  /** Optional editable text mode (for Markdown documents) so user can manually merge before saving */
  editableMergeText?: string
  onChangeMergeText?: (next: string) => void
  onAdoptServer: () => void
  onConfirmMergedSave: () => Promise<void> | void
  onClose: () => void
}

function shortEtag(etag: string | null | undefined): string {
  if (!etag) return 'null（文件不存在）'
  return etag.length > 12 ? `${etag.slice(0, 12)}…` : etag
}

export function P1ConflictModal({
  open,
  title,
  conflict,
  localSummary,
  serverSummary,
  latestEtag,
  editableMergeText,
  onChangeMergeText,
  onAdoptServer,
  onConfirmMergedSave,
  onClose,
}: P1ConflictModalProps) {
  const [saving, setSaving] = useState(false)

  if (!open || !conflict) return null

  const isDocMergeMode = typeof editableMergeText === 'string' && typeof onChangeMergeText === 'function'

  async function handleConfirmSave() {
    if (saving) return
    setSaving(true)
    try {
      await onConfirmMergedSave()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      data-p1-conflict-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4"
      onMouseDown={e => {
        if (e.target === e.currentTarget && !saving) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`版本冲突：${title}`}
        className="w-full max-w-[760px] max-h-[86vh] rounded-2xl bg-[#111215] border border-[#F59E0B]/45 shadow-2xl flex flex-col overflow-hidden text-zinc-100"
      >
        <div className="px-5 py-3.5 border-b border-[#262626] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle size={16} className="text-[#F59E0B] shrink-0" />
            <div className="min-w-0">
              <div className="text-[14px] font-semibold text-zinc-100 truncate">
                409 版本冲突 · {title}
              </div>
              <div className="text-[11px] text-zinc-400 font-mono truncate">
                expected: {shortEtag(conflict.expectedEtag)} → latest: {shortEtag(latestEtag ?? conflict.latestEtag)}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="关闭冲突弹窗"
            className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-3.5 text-[12px]">
          <div className="px-3.5 py-2.5 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 text-[#FCD34D] leading-relaxed">
            {conflict.userHint}
            <span className="block text-[11px] text-zinc-300 mt-1">
              系统已自动重读服务端最新版本并保留你的本地草稿，禁止静默覆盖。请核对差异后选择「采用服务端最新值」或「确认合并后保存」。
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5 min-w-0">
              <div className="text-[11.5px] font-medium text-zinc-300">
                {isDocMergeMode ? '合并后待保存正文（可编辑）' : '你的本地草稿'}
              </div>
              {isDocMergeMode ? (
                <textarea
                  value={editableMergeText}
                  onChange={e => onChangeMergeText(e.target.value)}
                  spellCheck={false}
                  className="w-full min-h-[220px] p-3 rounded-xl bg-[#0B0C0E] border border-[#10B981]/40 text-[11.5px] font-mono text-zinc-100 outline-none focus:border-[#10B981] resize-y"
                />
              ) : (
                <pre className="p-3 rounded-xl bg-[#0B0C0E] border border-[#262626] text-[11.5px] font-mono text-zinc-200 whitespace-pre-wrap break-all max-h-[240px] overflow-auto">
                  {localSummary}
                </pre>
              )}
            </div>

            <div className="flex flex-col gap-1.5 min-w-0">
              <div className="text-[11.5px] font-medium text-cyan-300">
                服务端最新版本（{shortEtag(latestEtag)}）
              </div>
              <pre className="p-3 rounded-xl bg-[#0B0C0E] border border-cyan-500/30 text-[11.5px] font-mono text-zinc-300 whitespace-pre-wrap break-all max-h-[240px] overflow-auto">
                {serverSummary !== null ? serverSummary : '（服务端当前无该文档，若确认保存将按 expected_etag: null 首次创建）'}
              </pre>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[#262626] flex items-center justify-between gap-2 flex-wrap shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-[#161616] hover:bg-[#202026] border border-[#262626] text-[12px] text-zinc-300 cursor-pointer"
          >
            保留草稿稍后处理
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onAdoptServer}
              className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-[12px] text-cyan-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={12} />
              <span>采用服务端最新值</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => { void handleConfirmSave() }}
              className="px-3.5 py-1.5 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] text-[#0A0A0A] text-[12px] font-semibold disabled:opacity-50 cursor-pointer"
            >
              {saving ? '保存中…' : latestEtag ? '确认合并并以新版本保存' : '确认按首次创建保存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
