import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  FileText,
  FolderPlus,
  FolderSync,
  RefreshCw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import {
  createP1LibraryMount,
  getP1ErrorMessage,
  getP1Library,
  reindexP1LibraryMount,
  uploadP1LibraryFile,
} from '../../api/p1Api'
import { pickLocalFolderApi } from '../../api/skybotApi'
import { useStore } from '../../store'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
import type { P1LibraryDocument } from '../../types/p1Api'
import { FlowTwinSparkIcon, StudioPrecisionCubeIcon } from './SkybotIcons'

type LibraryTab = 'mounts' | 'materials' | 'artifacts'

interface MountItem {
  id: string
  space: 'flow' | 'studio'
  name: string
  path: string
  filesCount: number
  lastIndexed: string
  syncing?: boolean
}

interface MaterialDoc {
  id: string
  space: 'flow' | 'studio'
  name: string
  ext: string
  sizeLabel: string
  uploadedAt: string
  preview: string
}

interface AiArtifactItem {
  id: string
  space: 'flow' | 'studio'
  title: string
  authorBot: string
  updatedAt: string
  summary: string
  content: string
}

function formatBytes(sizeBytes: number): string {
  const kb = Math.max(1, Math.round(sizeBytes / 1024))
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`
}

function formatRelativeTime(isoStr?: string): string {
  if (!isoStr) return '刚刚'
  const ts = Date.parse(isoStr)
  if (Number.isNaN(ts)) return isoStr
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000))
  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin}分钟前`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}小时前`
  return new Date(ts).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function extractLeafName(pathStr: string): string {
  return pathStr.split(/[\\/]/).filter(Boolean).pop() || pathStr
}

function mapUploadDoc(doc: P1LibraryDocument, space: 'flow' | 'studio'): MaterialDoc {
  const ext = (doc.file_ext || doc.title.split('.').pop() || 'FILE').replace(/^\./, '').toUpperCase()
  return {
    id: doc.id,
    space,
    name: doc.title,
    ext,
    sizeLabel: formatBytes(doc.size_bytes ?? 0),
    uploadedAt: formatRelativeTime(doc.updated_at),
    preview: `本地参考素材「${doc.title}」（${doc.file_path}），支持在当前空间对话中通过 @资料 引用。`,
  }
}

function mapArtifactDoc(doc: P1LibraryDocument, space: 'flow' | 'studio'): AiArtifactItem {
  return {
    id: doc.id,
    space,
    title: doc.title,
    authorBot: doc.agent_id || (space === 'studio' ? '工程助手' : '随行助手'),
    updatedAt: formatRelativeTime(doc.updated_at),
    summary: `已归档产物 · ${formatBytes(doc.size_bytes ?? 0)}`,
    content: `文件路径：${doc.file_path}\n\n（该产物已持久化在本地资料库，可在对话中直接 @ 引用。）`,
  }
}

/**
 * 资料库（Library · 轻量化素材与成果中心）
 * - 随双空间切换上下文（Flow 个人笔记与通用资料 / Studio 项目技术文档与规范）
 * - 三类资产：1. 本地挂载目录（支持添加路径并触发 POST /api/p1/library/mounts 增量刷新）
 *             2. 参考素材（拖拽或点击上传 PDF / MD / TXT）
 *             3. AI 产物（自动归档长文报告、调研总结，支持右侧清爽预览）
 */
export function LibraryPage() {
  const workspaceMode = useStore(s => s.workspaceMode)
  const studioProjects = useP1WorkspaceStore(s => s.studioProjects)
  const selectedStudioProjectId = useP1WorkspaceStore(s => s.selectedStudioProjectId)

  const [activeTab, setActiveTab] = useState<LibraryTab>('mounts')
  const [mounts, setMounts] = useState<MountItem[]>([])
  const [materials, setMaterials] = useState<MaterialDoc[]>([])
  const [artifacts, setArtifacts] = useState<AiArtifactItem[]>([])
  const [manualPath, setManualPath] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [previewItem, setPreviewItem] = useState<{ title: string; subtitle: string; body: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const isStudio = workspaceMode === 'studio'
  const accentColor = isStudio ? '#8CC8FF' : '#8CE0C3'
  const accentBg = isStudio ? 'rgba(140, 200, 255, 0.14)' : 'rgba(140, 224, 195, 0.14)'
  const activeProject = studioProjects.find(p => p.project_id === selectedStudioProjectId) ?? studioProjects[0] ?? null

  const fetchLibrary = useCallback(async (space: 'flow' | 'studio') => {
    try {
      const data = await getP1Library(space)
      const apiMounts = Array.isArray(data.mounts) ? data.mounts : []
      const apiItems = Array.isArray(data.items) ? data.items : []

      const mountDocs = apiItems.filter(it => it.category === 'mount')
      const mappedMounts: MountItem[] = apiMounts.map(m => {
        const normRoot = m.path.replace(/[\\/]+$/, '').toLowerCase()
        const related = mountDocs.filter(d => d.file_path.toLowerCase().startsWith(normRoot))
        const latestIso = related
          .map(d => d.updated_at)
          .sort()
          .pop()
        return {
          id: m.id,
          space: m.space,
          name: extractLeafName(m.path),
          path: m.path,
          filesCount: related.length,
          lastIndexed: latestIso ? formatRelativeTime(latestIso) : '已挂载',
        }
      })

      const mappedMaterials = apiItems
        .filter(it => it.category === 'upload')
        .map(it => mapUploadDoc(it, space))

      const mappedArtifacts = apiItems
        .filter(it => it.category === 'artifact')
        .map(it => mapArtifactDoc(it, space))

      setMounts(prev => [...mappedMounts, ...prev.filter(m => m.space !== space)])
      setMaterials(prev => [...mappedMaterials, ...prev.filter(d => d.space !== space)])
      setArtifacts(prev => [...mappedArtifacts, ...prev.filter(a => a.space !== space)])
      setErrorMsg(null)
    } catch (err) {
      setErrorMsg(getP1ErrorMessage(err, '加载资料库失败'))
    }
  }, [])

  useEffect(() => {
    void fetchLibrary(workspaceMode)
  }, [workspaceMode, fetchLibrary])

  const spaceMounts = useMemo(() => mounts.filter(m => m.space === workspaceMode), [mounts, workspaceMode])
  const spaceMaterials = useMemo(() => materials.filter(m => m.space === workspaceMode), [materials, workspaceMode])
  const spaceArtifacts = useMemo(() => artifacts.filter(a => a.space === workspaceMode), [artifacts, workspaceMode])

  async function mountDirectory(pathStr: string, customName?: string) {
    const cleanPath = pathStr.trim()
    if (!cleanPath) return
    setErrorMsg(null)
    const leaf = customName || extractLeafName(cleanPath)
    const tempId = `m-${Date.now()}`
    setMounts(prev => [
      {
        id: tempId,
        space: workspaceMode,
        name: leaf,
        path: cleanPath,
        filesCount: 0,
        lastIndexed: '索引中…',
        syncing: true,
      },
      ...prev,
    ])
    setManualPath('')

    try {
      const created = await createP1LibraryMount({
        space: workspaceMode,
        path: cleanPath,
      })
      setMounts(prev => {
        const withoutDup = prev.filter(m => m.id !== created.id)
        return withoutDup.map(m =>
          m.id === tempId
            ? { ...m, id: created.id, path: created.path, name: customName || extractLeafName(created.path), syncing: false, lastIndexed: '刚刚' }
            : m,
        )
      })
      await fetchLibrary(workspaceMode)
    } catch (err) {
      setMounts(prev => prev.filter(m => m.id !== tempId))
      setManualPath(cleanPath)
      setErrorMsg(getP1ErrorMessage(err, '挂载目录失败，请检查路径是否存在且在允许范围内'))
    }
  }

  async function handlePickMountFolder() {
    try {
      const picked = await pickLocalFolderApi(undefined, '选择要挂载到资料库的本地文件夹')
      if (picked.path) {
        await mountDirectory(picked.path, picked.name || undefined)
      }
    } catch {
      // cancelled
    }
  }

  async function handleReindex(id: string) {
    setErrorMsg(null)
    setMounts(prev => prev.map(m => (m.id === id ? { ...m, syncing: true } : m)))
    try {
      await reindexP1LibraryMount(id, workspaceMode)
      await fetchLibrary(workspaceMode)
    } catch (err) {
      setMounts(prev => prev.map(m => (m.id === id ? { ...m, syncing: false } : m)))
      setErrorMsg(getP1ErrorMessage(err, '重新索引失败，请检查挂载目录状态'))
    }
  }

  async function ingestFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return
    setErrorMsg(null)
    const files = Array.from(fileList)
    const errors: string[] = []
    for (const file of files) {
      try {
        const saved = await uploadP1LibraryFile(file, workspaceMode)
        const finalDoc = mapUploadDoc(saved, workspaceMode)
        setMaterials(prev => [finalDoc, ...prev.filter(d => d.id !== finalDoc.id)])
      } catch (err) {
        errors.push(`${file.name}：${getP1ErrorMessage(err, '上传失败')}`)
      }
    }
    if (errors.length > 0) {
      setErrorMsg(`文件上传失败：${errors.join('；')}`)
    }
  }

  return (
    <div
      data-library-page="true"
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#121418] text-[#E8ECF4] pt-11 overflow-hidden"
    >
      {/* 顶栏 */}
      <header className="px-6 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            style={{ color: accentColor, backgroundColor: accentBg }}
            className="w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0"
          >
            {isStudio ? <StudioPrecisionCubeIcon size={16} /> : <FlowTwinSparkIcon size={16} />}
          </span>
          <div className="min-w-0">
            <h1 className="text-[15px] font-semibold truncate">
              {isStudio ? `资料库 · ${activeProject?.name || 'Studio 项目规范'}` : '资料库 · Flow 个人素材与成果'}
            </h1>
            <p className="text-[11.5px] text-zinc-400 truncate">
              轻量化无整理负担：挂载本地目录、投喂参考素材、随时回看 AI 产物
            </p>
          </div>
        </div>

        {/* 三类资产切换 */}
        <div className="inline-flex items-center gap-1 p-0.5 rounded-[10px] bg-[#1A1D24] border border-white/[0.08] shrink-0">
          {([
            { id: 'mounts', label: `本地挂载 (${spaceMounts.length})` },
            { id: 'materials', label: `参考素材 (${spaceMaterials.length})` },
            { id: 'artifacts', label: `AI 产物 (${spaceArtifacts.length})` },
          ] as const).map(tab => {
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-[8px] text-[11.5px] cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#DCE4F2]/[0.14] text-[#DCE4F2] font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
      </header>

      {/* 内容 + 右侧清爽预览分栏 */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 overflow-y-auto px-6 py-5 flex flex-col gap-4">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-rose-500/10 border border-rose-500/30 text-[12px] text-rose-200"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle size={14} className="text-rose-300 shrink-0" />
                <span className="truncate">{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                aria-label="关闭错误提示"
                className="p-0.5 rounded text-rose-300 hover:text-rose-100 cursor-pointer shrink-0"
              >
                <X size={13} />
              </button>
            </div>
          )}

          {activeTab === 'mounts' && (
            <>
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  type="text"
                  value={manualPath}
                  onChange={e => setManualPath(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void mountDirectory(manualPath)
                    }
                  }}
                  placeholder="输入本地目录路径（如 D:\Notes 或项目 docs/）后回车挂载…"
                  className="flex-1 min-w-[240px] h-9 px-3 rounded-[10px] bg-[#1A1D24] border border-white/[0.09] text-[12.5px] font-mono text-zinc-100 placeholder:text-zinc-400 outline-none focus:border-[#DCE4F2]/40"
                />
                <button
                  type="button"
                  onClick={() => { void mountDirectory(manualPath) }}
                  disabled={!manualPath.trim()}
                  className="h-9 px-3 rounded-[10px] bg-[#DCE4F2]/[0.14] hover:bg-[#DCE4F2]/[0.22] disabled:opacity-40 text-[12px] text-[#DCE4F2] font-medium cursor-pointer"
                >
                  挂载路径
                </button>
                <button
                  type="button"
                  onClick={() => { void handlePickMountFolder() }}
                  style={{ borderColor: `${accentColor}45`, color: accentColor, backgroundColor: accentBg }}
                  className="h-9 px-3 rounded-[10px] border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderPlus size={14} />
                  <span>选择本地文件夹</span>
                </button>
              </div>

              {spaceMounts.length === 0 ? (
                <div className="py-12 text-center text-[12.5px] text-zinc-400">
                  当前空间暂无本地挂载目录
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {spaceMounts.map(m => (
                    <div
                      key={m.id}
                      className="p-4 rounded-[14px] bg-[#1A1D24] border border-white/[0.08] flex flex-col gap-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <FolderSync size={16} style={{ color: accentColor }} className="shrink-0" />
                          <span className="text-[13.5px] font-medium truncate">{m.name}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => { void handleReindex(m.id) }}
                          className="h-7 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-zinc-300 inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <RefreshCw size={11} className={m.syncing ? 'animate-spin' : ''} />
                          <span>{m.syncing ? '索引中…' : '增量刷新'}</span>
                        </button>
                      </div>
                      <div className="text-[11.5px] font-mono text-zinc-400 truncate" title={m.path}>
                        {m.path}
                      </div>
                      <div className="text-[11px] text-zinc-400 flex items-center justify-between pt-1 border-t border-white/[0.06]">
                        <span>已索引 {m.filesCount} 个文档 · 支持 @ 引用</span>
                        <span>更新于 {m.lastIndexed}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {activeTab === 'materials' && (
            <>
              <div
                onDragOver={e => { e.preventDefault(); setDragOver(true) }}
                onDragLeave={() => setDragOver(false)}
                onDrop={e => {
                  e.preventDefault()
                  setDragOver(false)
                  void ingestFiles(e.dataTransfer.files)
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`p-6 rounded-[14px] border border-dashed text-center cursor-pointer transition-colors ${
                  dragOver
                    ? 'border-[#DCE4F2] bg-[#DCE4F2]/[0.08]'
                    : 'border-white/[0.14] bg-[#1A1D24]/60 hover:bg-[#1A1D24]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.md,.txt,.docx,.json"
                  className="hidden"
                  onChange={e => {
                    void ingestFiles(e.target.files)
                    e.target.value = ''
                  }}
                />
                <Upload size={20} style={{ color: accentColor }} className="mx-auto mb-2" />
                <div className="text-[13px] font-medium text-[#E8ECF4]">
                  拖拽 PDF / Markdown / TXT 到此处，或点击上传参考素材
                </div>
                <div className="text-[11.5px] text-zinc-400 mt-1">
                  上传后自动供当前空间助手检索与引用
                </div>
              </div>

              {spaceMaterials.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-zinc-400">
                  当前空间暂无已上传参考素材
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {spaceMaterials.map(doc => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => setPreviewItem({
                        title: doc.name,
                        subtitle: `${doc.ext} · ${doc.sizeLabel} · ${doc.uploadedAt}`,
                        body: doc.preview,
                      })}
                      className="w-full p-3.5 rounded-[12px] bg-[#1A1D24] hover:bg-[#222630] border border-white/[0.08] text-left flex items-center justify-between gap-3 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-white/[0.06] text-[#DCE4F2] text-[10px] font-mono font-semibold flex items-center justify-center shrink-0">
                          {doc.ext}
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium truncate">{doc.name}</div>
                          <div className="text-[11.5px] text-zinc-400 truncate mt-0.5">{doc.preview}</div>
                        </div>
                      </div>
                      <span className="text-[11px] text-zinc-400 shrink-0">{doc.sizeLabel}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {activeTab === 'artifacts' && (
            spaceArtifacts.length === 0 ? (
              <div className="py-12 text-center text-[12.5px] text-zinc-400">
                当前空间暂无 AI 归档产物
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {spaceArtifacts.map(art => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => setPreviewItem({
                      title: art.title,
                      subtitle: `由 ${art.authorBot} 生成 · ${art.updatedAt}`,
                      body: art.content,
                    })}
                    className="p-4 rounded-[14px] bg-[#1A1D24] hover:bg-[#222630] border border-white/[0.08] text-left flex flex-col gap-2 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-[#DCE4F2]">
                        <Sparkles size={12} style={{ color: accentColor }} />
                        <span>{art.authorBot}</span>
                      </span>
                      <span className="text-[10.5px] text-zinc-400">{art.updatedAt}</span>
                    </div>
                    <div className="text-[13.5px] font-semibold text-[#E8ECF4]">{art.title}</div>
                    <p className="text-[12px] text-zinc-400 line-clamp-2">{art.summary}</p>
                  </button>
                ))}
              </div>
            )
          )}
        </div>

        {/* 右侧清爽预览抽屉 */}
        {previewItem && (
          <aside className="w-[340px] shrink-0 border-l border-white/[0.08] bg-[#1A1D24] flex flex-col min-h-0">
            <div className="px-4 py-3 border-b border-white/[0.08] flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-[#E8ECF4] flex items-center gap-1.5 truncate">
                  <FileText size={13.5} style={{ color: accentColor }} className="shrink-0" />
                  <span className="truncate">{previewItem.title}</span>
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5">{previewItem.subtitle}</div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="p-1 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 text-[12.5px] text-zinc-300 leading-relaxed whitespace-pre-wrap">
              {previewItem.body}
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}
