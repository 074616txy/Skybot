import { ArrowUpRight, Check, Loader2, XCircle } from 'lucide-react'
import type { InboxItemRecord } from '../../types/api'
import { DotAvatar } from './StatusIsland'

function resolveTaskStatusUi(item: InboxItemRecord): {
  label: string
  badgeClass: string
  icon: 'waiting' | 'running' | 'failed' | 'done'
} {
  if (item.status === 'needs_you') {
    return {
      label: '等你回答',
      badgeClass: 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]',
      icon: 'waiting',
    }
  }
  if (item.status === 'in_progress') {
    return {
      label: item.task_phase_label || '正在做什么',
      badgeClass: 'bg-[#A855F7]/15 border-[#A855F7]/35 text-purple-300',
      icon: 'running',
    }
  }
  if (item.failed || (item.task_phase_label ?? '').startsWith('没做完')) {
    return {
      label: item.task_phase_label || '没做完',
      badgeClass: 'bg-[#EF4444]/15 border-[#EF4444]/35 text-[#FCA5A5]',
      icon: 'failed',
    }
  }
  return {
    label: '已完成',
    badgeClass: 'bg-[#10B981]/15 border-[#10B981]/35 text-[#10B981]',
    icon: 'done',
  }
}

export function TaskDispatchStrip({
  tasks,
  botColorMap,
  onOpenInboxItem,
  onOpenTaskSession,
}: {
  tasks: InboxItemRecord[]
  botColorMap: Record<string, string>
  onOpenInboxItem: (itemId: string) => void
  onOpenTaskSession: (item: InboxItemRecord) => void
}) {
  if (!tasks.length) return null

  return (
    <div
      data-task-dispatch-strip="true"
      className="max-w-[680px] w-full rounded-2xl bg-[#141417] border border-[#262626] p-3 flex flex-col gap-2"
    >
      <div className="flex items-center justify-between text-[11px] text-zinc-500 px-1">
        <span>已派发的助手事项（每条对应独立子会话）</span>
        <span>{tasks.length} 项</span>
      </div>
      <div className="flex flex-col gap-1.5">
        {tasks.map(item => {
          const ui = resolveTaskStatusUi(item)
          const color = (item.bot_id && botColorMap[item.bot_id]) || '#10B981'
          return (
            <div
              key={item.id}
              data-dispatch-task-id={item.id}
              className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl bg-[#0D0D10] border border-[#222226]"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <DotAvatar color={color} size={18} />
                <span className="text-[12px] font-medium text-zinc-200 shrink-0">
                  {item.bot_name || item.bot_id || '助手'}
                </span>
                <span className="text-[12px] text-zinc-400 truncate" title={item.title}>
                  {item.title}
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-medium ${ui.badgeClass}`}
                >
                  {ui.icon === 'running' && <Loader2 size={10} className="animate-spin" />}
                  {ui.icon === 'done' && <Check size={10} />}
                  {ui.icon === 'failed' && <XCircle size={10} />}
                  {ui.icon === 'waiting' && <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse" />}
                  <span className="truncate max-w-[140px]">{ui.label}</span>
                </span>

                <button
                  type="button"
                  onClick={() => onOpenInboxItem(item.id)}
                  className="px-2 py-0.5 rounded-md bg-[#161616] border border-[#262626] hover:border-[#10B981]/50 text-[11px] text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer"
                >
                  进入事项
                </button>
                {item.session_id && (
                  <button
                    type="button"
                    onClick={() => onOpenTaskSession(item)}
                    title="下钻进入该助手的独立子会话，随时插话或改模型"
                    className="p-1 rounded-md bg-[#161616] border border-[#262626] hover:border-zinc-500 text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
                  >
                    <ArrowUpRight size={12} />
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
