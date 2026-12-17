import { Archive } from 'lucide-react'

/**
 * 归档与回收站（「更多」扩展模块）
 * P1 会话归档与恢复将在下一阶段接入，当前展示诚实空态
 */
export function ArchiveTrashPage() {
  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#121418] text-[#E8ECF4] pt-11 overflow-hidden">
      <header className="px-6 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-[10px] bg-[#DCE4F2]/[0.12] text-[#DCE4F2] flex items-center justify-center">
            <Archive size={16} />
          </span>
          <div>
            <h1 className="text-[15px] font-semibold">归档与回收站</h1>
            <p className="text-[11.5px] text-zinc-400">集中查看与恢复已归档会话、事项与文档</p>
          </div>
        </div>
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.08] text-zinc-400">
          下一阶段接入
        </span>
      </header>

      <div className="flex-1 overflow-y-auto p-6 flex flex-col items-center justify-center text-center gap-2">
        <div className="w-10 h-10 rounded-[12px] bg-white/[0.04] border border-white/[0.08] flex items-center justify-center text-zinc-400">
          <Archive size={18} />
        </div>
        <div className="text-[13.5px] font-medium text-[#E8ECF4]">归档与回收站当前为空</div>
        <p className="text-[12px] text-zinc-400 max-w-[360px]">
          P1 会话归档与恢复（含撤销归档）将在下一阶段接入
        </p>
      </div>
    </div>
  )
}
