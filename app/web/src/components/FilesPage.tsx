// Source: milind-soni/OpenMausBot src/components/team-files/TeamFilesPage.tsx (类比重做骨架)
import { useState } from 'react'
import { FileText, Folder, Upload, FolderPlus, ChevronRight } from 'lucide-react'

interface FileEntry {
  name: string
  kind: 'folder' | 'file'
  size?: string
  changed: string
  changedBy: string
}

const ROOT_FILES: FileEntry[] = [
  { name: '项目文档', kind: 'folder', changed: '2 小时前', changedBy: 'Bot 甲' },
  { name: '设计素材', kind: 'folder', changed: '昨天', changedBy: 'Bot 乙' },
  { name: '数据报告', kind: 'folder', changed: '3 天前', changedBy: 'Bot 丙' },
  { name: 'README.md', kind: 'file', size: '4.2 KB', changed: '5 分钟前', changedBy: 'Bot 甲' },
  { name: 'requirements.txt', kind: 'file', size: '1.1 KB', changed: '1 小时前', changedBy: 'Bot 乙' },
  { name: 'skybot-spec.md', kind: 'file', size: '12.8 KB', changed: '昨天', changedBy: 'Bot 丙' },
]

export function FilesPage() {
  const [path, setPath] = useState<string[]>([])

  const breadcrumbs = ['文件', ...path]

  return (
    <div className="flex flex-col flex-1 overflow-hidden bg-[#0e0e11]">
      {/* Header */}
      <header className="flex-shrink-0 flex items-center justify-between px-6 py-4 border-b border-[#1a1a22]">
        {/* Breadcrumbs */}
        <div className="flex items-center gap-1 text-[14px]">
          {breadcrumbs.map((crumb, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <ChevronRight size={13} strokeWidth={1.5} className="text-[#3e3e4e]" />}
              <button type="button"
                onClick={() => setPath(path.slice(0, i))}
                className={i === breadcrumbs.length - 1
                  ? 'font-semibold text-[#e8e8f0] cursor-default'
                  : 'text-[#5a5a70] hover:text-[#c8c8d8] transition-colors duration-[180ms]'}>
                {crumb}
              </button>
            </span>
          ))}
        </div>
        {/* Actions */}
        <div className="flex items-center gap-2">
          <button type="button"
            className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] text-[#c8c8d8] bg-[#1a1a22] border border-[#22222c] rounded-lg hover:bg-[#22222c] transition-colors duration-[180ms]">
            <FolderPlus size={14} strokeWidth={1.5} />
            新建文件夹
          </button>
          <button type="button"
            className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] text-[#0e0e11] bg-[#7c9ef8] rounded-lg hover:opacity-90 transition-opacity duration-[180ms]">
            <Upload size={14} strokeWidth={1.5} />
            上传
          </button>
        </div>
      </header>

      {/* File list */}
      <div className="flex-1 overflow-y-auto">
        {/* Column headers */}
        <div className="flex items-center px-6 py-2 border-b border-[#1a1a22] text-[11px] font-semibold text-[#3e3e4e] uppercase tracking-wider">
          <div className="flex-1">名称</div>
          <div className="w-24 text-right">大小</div>
          <div className="w-40 text-right">修改者</div>
          <div className="w-28 text-right">修改时间</div>
        </div>

        {ROOT_FILES.map((entry) => (
          <div key={entry.name}
            onClick={() => { if (entry.kind === 'folder') setPath([...path, entry.name]) }}
            className={`flex items-center px-6 py-3 border-b border-[#1a1a22] transition-colors duration-[180ms] ${entry.kind === 'folder' ? 'cursor-pointer hover:bg-[#14141a]' : 'hover:bg-[#14141a]'}`}>
            <div className="flex items-center gap-3 flex-1 min-w-0">
              {entry.kind === 'folder'
                ? <Folder size={16} strokeWidth={1.5} className="text-[#7c9ef8] flex-shrink-0" />
                : <FileText size={16} strokeWidth={1.5} className="text-[#5a5a70] flex-shrink-0" />
              }
              <span className="text-[14px] text-[#c8c8d8] truncate">{entry.name}</span>
            </div>
            <div className="w-24 text-right text-[12px] text-[#3e3e4e]">{entry.size ?? '—'}</div>
            <div className="w-40 text-right text-[12px] text-[#5a5a70]">{entry.changedBy}</div>
            <div className="w-28 text-right text-[12px] text-[#3e3e4e]">{entry.changed}</div>
          </div>
        ))}

        {path.length > 0 && ROOT_FILES.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
            <Folder size={32} strokeWidth={1} className="text-[#2e2e3a]" />
            <div className="text-[13px] text-[#3e3e4e]">文件夹为空</div>
          </div>
        )}
      </div>
    </div>
  )
}
