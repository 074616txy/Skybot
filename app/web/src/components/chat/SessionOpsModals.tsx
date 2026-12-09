import { useEffect, useState } from 'react'
import { AlertTriangle, GitBranch, RotateCcw, Trash2, X } from 'lucide-react'
import type { SessionRollbackScope } from '../../types/api'

// ── 对话分叉弹窗：从任意助手节点开新分支 ────────────────────────────────────
export function ForkSessionModal({
  open,
  previewText,
  submitting,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean
  previewText: string
  submitting?: boolean
  error?: string | null
  onClose: () => void
  onSubmit: (initialPrompt: string) => void
}) {
  const [prompt, setPrompt] = useState('')

  useEffect(() => {
    if (open) setPrompt('')
  }, [open])

  if (!open) return null

  return (
    <div
      data-fork-modal="true"
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onMouseDown={e => { if (e.target === e.currentTarget && !submitting) onClose() }}
    >
      <div className="w-full max-w-md rounded-2xl bg-[#161616] border border-[#262626] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#222226]">
          <div className="flex items-center gap-2">
            <GitBranch size={15} className="text-[#10B981]" />
            <span className="text-[13.5px] font-medium text-zinc-100">从这里开新会话</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="w-6 h-6 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-[#222226] flex items-center justify-center cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>

        <form
          onSubmit={e => {
            e.preventDefault()
            if (submitting) return
            onSubmit(prompt.trim())
          }}
          className="p-4 flex flex-col gap-3"
        >
          {previewText && (
            <div className="px-3 py-2 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[11.5px] text-zinc-400 leading-relaxed line-clamp-2">
              分叉基准：{previewText}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label className="text-[12px] text-zinc-300 font-medium">分支首条指令（可选，留空只创建历史分叉）</label>
            <textarea
              value={prompt}
              onChange={e => setPrompt(e.target.value)}
              rows={3}
              autoFocus
              placeholder="例如：换一个更轻量的方案重试一下，或者只重构这一个模块..."
              className="w-full rounded-xl bg-[#0A0A0A] border border-[#262626] focus:border-[#10B981]/60 px-3 py-2 text-[13px] text-zinc-100 placeholder:text-zinc-600 outline-none resize-none"
            />
          </div>

          {error && (
            <div className="px-3 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 text-[12px] text-[#FCA5A5]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="h-8 px-3 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-300 hover:border-zinc-500 cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-8 px-3.5 rounded-lg bg-[#10B981] text-[#0A0A0A] text-[12px] font-medium hover:bg-[#34D399] disabled:opacity-50 cursor-pointer"
            >
              {submitting ? '创建中…' : '创建分支会话'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ── 回退弹窗：支持仅对话 / 仅代码 / 对话与代码全回退 ──────────────────────────────
export function RollbackSessionModal({
  open,
  messagePreview,
  isGitRepo,
  submitting,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean
  messagePreview: string
  isGitRepo: boolean
  submitting?: boolean
  error?: string | null
  onClose: () => void
  onConfirm: (scope: SessionRollbackScope) => void
}) {
  const [scope, setScope] = useState<SessionRollbackScope>('conversation')

  useEffect(() => {
    if (open) setScope('conversation')
  }, [open])

  if (!open) return null

  const options: ReadonlyArray<{ id: SessionRollbackScope; label: string; desc: string }> = isGitRepo
    ? [
        { id: 'conversation', label: '仅回退对话', desc: '截断此条及后续对话并放回输入框，不改动工作区代码' },
        { id: 'code', label: '仅回退代码', desc: '将 Git 工作区恢复到本轮发送前状态，保留对话历史' },
        { id: 'both', label: '对话与代码全回退', desc: '同时截断此轮对话与回退 Git 工作区代码，原指令放回输入框' },
      ]
    : [
        { id: 'conversation', label: '仅回退对话', desc: '当前目录未绑定 Git 仓库，仅回退对话并将原消息放回输入框' },
      ]

  return (
    <div
      data-rollback-modal="true"
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onMouseDown={e => { if (e.target === e.currentTarget && !submitting) onClose() }}
    >
      <div className="w-full max-w-md rounded-2xl bg-[#161616] border border-[#262626] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#222226]">
          <div className="flex items-center gap-2">
            <RotateCcw size={15} className="text-[#F59E0B]" />
            <span className="text-[13.5px] font-medium text-zinc-100">回退到这条消息之前</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="w-6 h-6 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-[#222226] flex items-center justify-center cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3">
          {messagePreview && (
            <div className="px-3 py-2 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-300 line-clamp-2">
              目标指令：{messagePreview}
            </div>
          )}

          <div className="flex flex-col gap-2">
            {options.map(opt => {
              const checked = scope === opt.id
              return (
                <label
                  key={opt.id}
                  className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                    checked
                      ? 'bg-[#1D1E22] border-[#10B981]/50'
                      : 'bg-[#0E0E11] border-[#262626] hover:border-zinc-600'
                  }`}
                >
                  <input
                    type="radio"
                    name="rollback-scope"
                    value={opt.id}
                    checked={checked}
                    onChange={() => setScope(opt.id)}
                    className="mt-1 accent-[#10B981]"
                  />
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[12.5px] font-medium text-zinc-100">{opt.label}</span>
                    <span className="text-[11px] text-zinc-500 leading-relaxed">{opt.desc}</span>
                  </div>
                </label>
              )
            })}
          </div>

          {error && (
            <div className="px-3 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/30 text-[12px] text-[#FCA5A5]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="h-8 px-3 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-300 hover:border-zinc-500 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => onConfirm(scope)}
              className="h-8 px-3.5 rounded-lg bg-[#F59E0B] text-[#0A0A0A] text-[12px] font-medium hover:bg-[#FBBF24] disabled:opacity-50 cursor-pointer"
            >
              {submitting ? '回退中…' : '确认回退'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── 删除带 Worktree 会话确认弹窗 ────────────────────────────────────────────────
export function DeleteSessionWorktreeModal({
  open,
  sessionTitle,
  worktreeBranch,
  worktreePath,
  submitting,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean
  sessionTitle: string
  worktreeBranch?: string | null
  worktreePath: string
  submitting?: boolean
  error?: string | null
  onClose: () => void
  onConfirm: (deleteWorktree: boolean) => void
}) {
  const [deleteWorktree, setDeleteWorktree] = useState(true)

  useEffect(() => {
    if (open) setDeleteWorktree(true)
  }, [open])

  if (!open) return null

  return (
    <div
      data-delete-worktree-modal="true"
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onMouseDown={e => { if (e.target === e.currentTarget && !submitting) onClose() }}
    >
      <div className="w-full max-w-md rounded-2xl bg-[#161616] border border-[#262626] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#222226]">
          <div className="flex items-center gap-2">
            <Trash2 size={15} className="text-[#EF4444]" />
            <span className="text-[13.5px] font-medium text-zinc-100">删除关联 Worktree 的会话</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="w-6 h-6 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-[#222226] flex items-center justify-center cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>

        <div className="p-4 flex flex-col gap-3">
          <div className="text-[12.5px] text-zinc-300 leading-relaxed">
            确认删除会话 <span className="font-medium text-zinc-100">「{sessionTitle}」</span>？
          </div>

          <div className="px-3 py-2 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[11px] font-mono text-zinc-400 break-all">
            {worktreeBranch ? `分支：${worktreeBranch}\n` : ''}路径：{worktreePath}
          </div>

          <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-[#111114] border border-[#262626] cursor-pointer">
            <input
              type="checkbox"
              data-delete-worktree-checkbox="true"
              checked={deleteWorktree}
              onChange={e => setDeleteWorktree(e.target.checked)}
              className="accent-[#10B981]"
            />
            <span className="text-[12px] text-zinc-200">同时删除此 worktree（若有未提交改动会被 Git 拦截）</span>
          </label>

          {error && (
            <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/35 text-[12px] text-[#FCA5A5] leading-relaxed">
              <AlertTriangle size={14} className="shrink-0 mt-0.5 text-[#EF4444]" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="h-8 px-3 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-300 hover:border-zinc-500 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => onConfirm(deleteWorktree)}
              className="h-8 px-3.5 rounded-lg bg-[#EF4444] text-white text-[12px] font-medium hover:bg-[#DC2626] disabled:opacity-50 cursor-pointer"
            >
              {submitting ? '处理中…' : '确认删除'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
