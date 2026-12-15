import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  FileText,
  FolderPlus,
  FolderSync,
  RefreshCw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { pickLocalFolderApi } from '../../api/skybotApi'
import { useStore } from '../../store'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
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

interface ApiMountRecord {
  id: string
  space: 'flow' | 'studio'
  path: string
}

interface ApiDocumentRecord {
  id: string
  title: string
  category: 'mount' | 'upload' | 'artifact'
  file_path: string
  file_ext: string
  size_bytes: number
  updated_at: string
  agent_id?: string | null
}

interface ApiLibraryResponse {
  mounts?: ApiMountRecord[]
  items?: ApiDocumentRecord[]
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

function mapUploadDoc(doc: ApiDocumentRecord, space: 'flow' | 'studio'): MaterialDoc {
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

function mapArtifactDoc(doc: ApiDocumentRecord, space: 'flow' | 'studio'): AiArtifactItem {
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

const INITIAL_MOUNTS: MountItem[] = [
  {
    id: 'm-flow-1',
    space: 'flow',
    name: '个人学习与读书笔记',
    path: 'D:\\Notes\\Personal',
    filesCount: 42,
    lastIndexed: '10分钟前',
  },
  {
    id: 'm-studio-1',
    space: 'studio',
    name: 'Skybot 架构与开发文档 (docs/)',
    path: 'D:\\Develop\\UnSky-Agent\\skybot-agent\\docs',
    filesCount: 18,
    lastIndexed: '刚刚',
  },
]

const INITIAL_MATERIALS: MaterialDoc[] = [
  {
    id: 'doc-flow-1',
    space: 'flow',
    name: 'LLM-Agent-设计模式精读.pdf',
    ext: 'PDF',
    sizeLabel: '2.4 MB',
    uploadedAt: '昨天',
    preview: '收录多 Agent 协作架构、Tool Use 与长期记忆分层策略的核心摘要，支持在 Flow 对话中使用 @资料 直接引用。',
  },
  {
    id: 'doc-studio-1',
    space: 'studio',
    name: 'skybot左侧侧边栏架构规范.md',
    ext: 'MD',
    sizeLabel: '48 KB',
    uploadedAt: '1小时前',
    preview: '定义三原境柔光色彩体系（柔雾月白 / 浅溪薄荷青 / 晴空冰雾蓝）、最左侧 56px NavRail 与双空间竖向流体拉伸开关参数。',
  },
]

const INITIAL_ARTIFACTS: AiArtifactItem[] = [
  {
    id: 'art-flow-1',
    space: 'flow',
    title: '2026 Q4 个人前端进阶路线与实战复盘',
    authorBot: '随行助手',
    updatedAt: '今天 14:20',
    summary: '结合 React 19、Tailwind CSS 4 与微交互动画实践整理的阶段总结。',
    content: '# 2026 Q4 个人前端进阶路线\n\n1. 组件状态分层：Zustand 持久化与服务端乐观同步。\n2. 动效克制原则：优先 GPU transform/opacity，避免主容器 3D 透视破坏 fixed 浮层。\n3. 暗色护眼体系：深炭灰底阶搭配同明度低饱和柔光点缀。',
  },
  {
    id: 'art-studio-1',
    space: 'studio',
    title: 'Skybot P1 双空间接口契约与联调清单',
    authorBot: '紫璃',
    updatedAt: '今天 18:45',
    summary: '梳理 /api/p1/settings、/api/p1/shell-state、/api/p1/search 与 /api/p1/tasks 的前后端对齐方案。',
    content: '# Skybot P1 接口契约清单\n\n- `GET/PUT /api/p1/settings`：全局设置中心持久化\n- `GET/PUT /api/p1/shell-state`：导航栏钉选顺序、免打扰与默认主控快切\n- `GET /api/p1/search`：跨 Flow / Studio 全局搜索\n- `POST /api/p1/library/mounts`：本地目录增量索引刷新',
  },
]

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
  const [mounts, setMounts] = useState<MountItem[]>(INITIAL_MOUNTS)
  const [materials, setMaterials] = useState<MaterialDoc[]>(INITIAL_MATERIALS)
  const [artifacts, setArtifacts] = useState<AiArtifactItem[]>(INITIAL_ARTIFACTS)
  const [manualPath, setManualPath] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [previewItem, setPreviewItem] = useState<{ title: string; subtitle: string; body: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const isStudio = workspaceMode === 'studio'
  const accentColor = isStudio ? '#8CC8FF' : '#8CE0C3'
  const accentBg = isStudio ? 'rgba(140, 200, 255, 0.14)' : 'rgba(140, 224, 195, 0.14)'
  const activeProject = studioProjects.find(p => p.project_id === selectedStudioProjectId) ?? studioProjects[0] ?? null

  const fetchLibrary = useCallback(async (space: 'flow' | 'studio') => {
    try {
      const res = await fetch(`/api/p1/library?space=${encodeURIComponent(space)}`)
      if (!res.ok) return
      const data = (await res.json()) as ApiLibraryResponse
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
    } catch {
      // 接口异常时保留当前本地兜底态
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
      const res = await fetch('/api/p1/library/mounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          space: workspaceMode,
          path: cleanPath,
        }),
      })
      if (res.ok) {
        const created = (await res.json()) as ApiMountRecord
        setMounts(prev => {
          const withoutDup = prev.filter(m => m.id !== created.id)
          return withoutDup.map(m =>
            m.id === tempId
              ? { ...m, id: created.id, path: created.path, name: customName || extractLeafName(created.path), syncing: false, lastIndexed: '刚刚' }
              : m,
          )
        })
        await fetchLibrary(workspaceMode)
        return
      }
      // 后端返回非 2xx（例如目录不存在或重叠私有目录）时停止 loading 状态
      setMounts(prev => prev.map(m =>
        m.id === tempId ? { ...m, syncing: false, lastIndexed: '挂载未生效' } : m,
      ))
    } catch {
      setMounts(prev => prev.map(m =>
        m.id === tempId ? { ...m, syncing: false, lastIndexed: '本地暂存' } : m,
      ))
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
    setMounts(prev => prev.map(m => (m.id === id ? { ...m, syncing: true } : m)))
    try {
      const res = await fetch(
        `/api/p1/library/mounts/${encodeURIComponent(id)}/reindex?space=${encodeURIComponent(workspaceMode)}`,
        { method: 'POST' },
      )
      if (res.ok) {
        await fetchLibrary(workspaceMode)
        return
      }
    } catch {
      // graceful fallback
    }
    setMounts(prev => prev.map(m => (m.id === id ? { ...m, syncing: false, lastIndexed: '刚刚' } : m)))
  }

  async function ingestFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return
    const files = Array.from(fileList)
    for (const file of files) {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('space', workspaceMode)

      let uploadedDoc: MaterialDoc | null = null
      try {
        const res = await fetch('/api/p1/library/upload', {
          method: 'POST',
          body: formData,
        })
        if (res.ok) {
          const saved = (await res.json()) as ApiDocumentRecord
          uploadedDoc = mapUploadDoc(saved, workspaceMode)
        }
      } catch {
        // graceful fallback
      }

      if (!uploadedDoc) {
        const ext = file.name.split('.').pop()?.toUpperCase() || 'FILE'
        uploadedDoc = {
          id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          space: workspaceMode,
          name: file.name,
          ext,
          sizeLabel: formatBytes(file.size),
          uploadedAt: '刚刚',
          preview: `已导入本地参考素材「${file.name}」，支持在当前空间对话中通过 @资料 引用。`,
        }
      }

      const finalDoc = uploadedDoc
      setMaterials(prev => [finalDoc, ...prev.filter(d => d.id !== finalDoc.id)])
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
            </>
          )}

          {activeTab === 'artifacts' && (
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
