import { useState } from 'react'
import { Archive, RotateCcw, Trash2 } from 'lucide-react'

interface ArchivedRecord {
  id: string
  category: 'chat' | 'task' | 'doc'
  title: string
  space: 'flow' | 'studio'
  archivedAt: string
}

const INITIAL_ARCHIVE: ArchivedRecord[] = [
  { id: 'ar-1', category: 'chat', title: 'P0 早期架构头脑风暴会话', space: 'flow', archivedAt: '3天前' },
  { id: 'ar-2', category: 'task', title: '旧版侧边栏轮盘交互预研任务', space: 'studio', archivedAt: '2天前' },
  { id: 'ar-3', category: 'doc', title: '草稿-第一版接口字段对照表.md', space: 'studio', archivedAt: '1天前' },
]

/**
 * 归档与回收站（「更多」扩展模块）
 * 集中恢复已归档会话、清理事项与移除文档
 */
export function ArchiveTrashPage() {
  const [items, setItems] = useState<ArchivedRecord[]>(INITIAL_ARCHIVE)
  const [notice, setNotice] = useState<string | null>(null)

  function handleRestore(item: ArchivedRecord) {
    setItems(prev => prev.filter(x => x.id !== item.id))
    setNotice(`已撤销归档并恢复「${item.title}」到原空间`)
  }

  function handlePurge(item: ArchivedRecord) {
    setItems(prev => prev.filter(x => x.id !== item.id))
    setNotice(`已彻底清理「${item.title}」`)
  }

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#121418] text-[#E8ECF4] pt-11 overflow-hidden">
      <header className="px-6 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-[10px] bg-[#DCE4F2]/[0.12] text-[#DCE4F2] flex items-center justify-center">
            <Archive size={16} />
          </span>
          <div>
            <h1 className="text-[15px] font-semibold">归档与回收站</h1>
            <p className="text-[11.5px] text-zinc-400">已归档会话、清理事项与移除文档保留 30 天，可随时一键恢复</p>
          </div>
        </div>
        {notice && <span className="text-[11.5px] text-[#8CE0C3]">{notice}</span>}
      </header>

      <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-2.5">
        {items.length === 0 ? (
          <div className="my-auto text-center text-[13px] text-zinc-400 py-14">
            归档与回收站当前为空
          </div>
        ) : (
          items.map(item => (
            <div
              key={item.id}
              className="p-3.5 rounded-[12px] bg-[#1A1D24] border border-white/[0.08] flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] text-zinc-300">
                    {item.category === 'chat' ? '会话' : item.category === 'task' ? '事项' : '资料'}
                  </span>
                  <span
                    className="text-[10px] font-medium"
                    style={{ color: item.space === 'studio' ? '#8CC8FF' : '#8CE0C3' }}
                  >
                    {item.space === 'studio' ? 'Studio' : 'Flow'}
                  </span>
                  <span className="text-[13px] font-medium truncate">{item.title}</span>
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5">归档于 {item.archivedAt}</div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  title="撤销归档"
                  aria-label="撤销归档"
                  onClick={() => handleRestore(item)}
                  className="h-7 px-2.5 rounded-lg bg-[#DCE4F2]/[0.12] hover:bg-[#DCE4F2]/[0.2] text-[#DCE4F2] text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw size={11.5} />
                  <span>撤销归档</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePurge(item)}
                  className="h-7 px-2.5 rounded-lg bg-white/[0.04] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-200 text-[11.5px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 size={11.5} />
                  <span>清除</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
