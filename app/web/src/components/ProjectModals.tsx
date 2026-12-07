import { useEffect, useState } from 'react'
import { X, GitBranch, ChevronUp, ChevronDown, Pencil, Globe } from 'lucide-react'
import {
  cloneRemoteProjectApi,
  createNewLocalProjectApi,
  fetchProjectDefaults,
  pickLocalFolderApi,
} from '../api/skybotApi'
import type { ProjectRecord } from '../types/api'

function joinPathPreview(parentDir: string, leaf: string): string {
  const cleanParent = parentDir.replace(/[\\/]+$/, '')
  const sep = cleanParent.includes('\\') ? '\\' : '/'
  return `${cleanParent}${sep}${leaf || 'project-name'}`
}

/** 对齐 Orca「创建新项目」弹窗（含系统原生文件夹选择器「改变」按钮） */
export function CreateProjectModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated: (proj: ProjectRecord) => void
}) {
  const [name, setName] = useState('')
  const [parentDir, setParentDir] = useState('')
  const [repoExpanded, setRepoExpanded] = useState(true)
  const [picking, setPicking] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setName('')
    setError(null)
    setRepoExpanded(true)
    void fetchProjectDefaults()
      .then(d => setParentDir(d.default_parent_dir))
      .catch(() => {})
  }, [open])

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const trimmedName = name.trim()
  const finalPreview = joinPathPreview(parentDir || '~/skybot/projects', trimmedName || 'project-name')

  async function handleChangeParent() {
    if (picking) return
    setPicking(true)
    setError(null)
    try {
      const res = await pickLocalFolderApi(parentDir || undefined, '选择项目存放位置')
      if (res.path) setParentDir(res.path)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setPicking(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!trimmedName || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const created = await createNewLocalProjectApi({
        name: trimmedName,
        parent_dir: parentDir || null,
        init_git: true,
      })
      onCreated(created)
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <form
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-label="创建新项目"
        className="w-full max-w-[480px] rounded-2xl bg-[#141619] border border-[#26292E] shadow-2xl p-5 flex flex-col gap-4 text-zinc-100"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-[16px] font-semibold text-zinc-100">创建新项目</h2>
            <p className="text-[12.5px] text-zinc-400 mt-1">
              为它命名，Skybot 会使用合理的默认设置创建一个真实项目
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-[#22252A] transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-[12px] text-zinc-400">名称</label>
          <input
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="my-project"
            autoFocus
            className="w-full h-10 px-3 rounded-lg bg-[#0E1013] border border-[#2A2E35] text-[13.5px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/70 transition-colors"
          />
        </div>

        {/* ~/skybot/projects 中的 Git 存储库卡片（对齐图 4） */}
        <div className="rounded-xl bg-[#111316] border border-[#26292E] overflow-hidden">
          <button
            type="button"
            onClick={() => setRepoExpanded(v => !v)}
            className="w-full px-3.5 py-3 flex items-center gap-3 hover:bg-[#181B20] transition-colors text-left cursor-pointer"
          >
            <div className="w-8 h-8 rounded-full bg-[#1C2026] border border-[#2A2E35] flex items-center justify-center shrink-0">
              <GitBranch size={15} className="text-zinc-300" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[13px] font-medium text-zinc-100">~/skybot/projects 中的 Git 存储库</div>
              <div className="text-[11.5px] font-mono text-zinc-500 truncate mt-0.5">{finalPreview}</div>
            </div>
            {repoExpanded
              ? <ChevronUp size={15} className="text-zinc-500 shrink-0" />
              : <ChevronDown size={15} className="text-zinc-500 shrink-0" />}
          </button>

          {repoExpanded && (
            <div className="px-3.5 pb-3.5 pt-2.5 border-t border-[#26292E] flex flex-col gap-2">
              <span className="text-[11.5px] text-zinc-400">位置</span>
              <div className="h-9 px-3 rounded-lg bg-[#0E1013] border border-[#26292E] flex items-center justify-between gap-2">
                <span className="text-[12px] font-mono text-zinc-200 truncate">
                  {parentDir || '正在读取默认路径…'}
                </span>
                <button
                  type="button"
                  onClick={handleChangeParent}
                  disabled={picking}
                  className="inline-flex items-center gap-1 text-[11.5px] text-zinc-400 hover:text-zinc-100 shrink-0 cursor-pointer transition-colors"
                >
                  <Pencil size={12} />
                  <span>{picking ? '选择中…' : '改变'}</span>
                </button>
              </div>
              <div className="h-9 px-3 rounded-lg bg-[#0B0C0E] border border-[#22252A] flex items-center">
                <span className="text-[12px] font-mono text-zinc-500 truncate">{finalPreview}</span>
              </div>
            </div>
          )}
        </div>

        {error && <div className="text-[12px] text-[#EF4444]">{error}</div>}

        <button
          type="submit"
          disabled={!trimmedName || submitting}
          className="w-full h-10 rounded-lg bg-[#1F5E3B] hover:bg-[#236B43] text-zinc-100 text-[13.5px] font-medium disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {submitting ? '创建中…' : '创建项目'}
        </button>
      </form>
    </div>
  )
}

/** 对齐 Orca「从 URL 克隆」弹窗 */
export function CloneProjectModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated: (proj: ProjectRecord) => void
}) {
  const [url, setUrl] = useState('')
  const [parentDir, setParentDir] = useState('')
  const [picking, setPicking] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setUrl('')
    setError(null)
    void fetchProjectDefaults()
      .then(d => setParentDir(d.default_parent_dir))
      .catch(() => {})
  }, [open])

  if (!open) return null

  async function handleChangeParent() {
    if (picking) return
    setPicking(true)
    setError(null)
    try {
      const res = await pickLocalFolderApi(parentDir || undefined, '选择克隆目标位置')
      if (res.path) setParentDir(res.path)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setPicking(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!url.trim() || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const created = await cloneRemoteProjectApi({
        url: url.trim(),
        parent_dir: parentDir || null,
      })
      onCreated(created)
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <form
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-label="从 URL 克隆"
        className="w-full max-w-[460px] rounded-2xl bg-[#141619] border border-[#26292E] shadow-2xl p-5 flex flex-col gap-4 text-zinc-100"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe size={16} className="text-[#10B981]" />
            <h2 className="text-[15px] font-semibold">从 URL 克隆项目</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-[#22252A] cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-[12px] text-zinc-400">Git 仓库地址</label>
          <input
            value={url}
            onChange={e => setUrl(e.target.value)}
            placeholder="https://github.com/owner/repo.git"
            autoFocus
            className="w-full h-10 px-3 rounded-lg bg-[#0E1013] border border-[#2A2E35] text-[13px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/70"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-[12px] text-zinc-400">存放位置</label>
          <div className="h-9 px-3 rounded-lg bg-[#0E1013] border border-[#26292E] flex items-center justify-between gap-2">
            <span className="text-[12px] font-mono text-zinc-200 truncate">
              {parentDir || '正在读取默认路径…'}
            </span>
            <button
              type="button"
              onClick={handleChangeParent}
              disabled={picking}
              className="inline-flex items-center gap-1 text-[11.5px] text-zinc-400 hover:text-zinc-100 shrink-0 cursor-pointer"
            >
              <Pencil size={12} />
              <span>{picking ? '选择中…' : '改变'}</span>
            </button>
          </div>
        </div>

        {error && <div className="text-[12px] text-[#EF4444]">{error}</div>}

        <button
          type="submit"
          disabled={!url.trim() || submitting}
          className="w-full h-10 rounded-lg bg-[#1F5E3B] hover:bg-[#236B43] text-zinc-100 text-[13.5px] font-medium disabled:opacity-45 cursor-pointer"
        >
          {submitting ? '克隆中…' : '克隆项目'}
        </button>
      </form>
    </div>
  )
}
