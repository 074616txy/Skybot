import { useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  CornerDownRight,
  GripVertical,
  PauseCircle,
  Play,
  RotateCcw,
  Trash2,
  Zap,
} from 'lucide-react'
import type { QueueItem, SessionQueueState } from '../../types/api'

interface InstructionQueueBarProps {
  queueState?: SessionQueueState
  onSteer: (itemId: string) => void
  onJump: (itemId: string) => void
  onRecall: (itemId: string) => void
  onMove: (itemId: string, targetIndex: number) => void
  onResume: () => void
  onDiscard: () => void
}

function formatLockedConfig(item: QueueItem): string {
  const chLabel = item.channel === 'local_cli'
    ? (item.cli_agent ? `订阅:${item.cli_agent}` : '订阅')
    : 'API'
  const modelLabel = item.model || 'Auto'
  const parts = [chLabel, modelLabel]
  if (item.reasoning_effort) {
    parts.push(item.reasoning_effort)
  }
  return parts.join(' · ')
}

function ModeBadge({ item, paused }: { item: QueueItem; paused: boolean }) {
  if (paused || item.status === 'paused') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30 shrink-0">
        已暂停
      </span>
    )
  }
  if (item.mode === 'steer') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#10B981]/15 text-[#34D399] border border-[#10B981]/30 shrink-0">
        引导
      </span>
    )
  }
  if (item.mode === 'jump') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
        插队
      </span>
    )
  }
  return (
    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-zinc-800/80 text-zinc-400 border border-[#262626] shrink-0">
      排队
    </span>
  )
}

export function InstructionQueueBar({
  queueState,
  onSteer,
  onJump,
  onRecall,
  onMove,
  onResume,
  onDiscard,
}: InstructionQueueBarProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)

  if (!queueState || queueState.items.length === 0) return null

  const { paused, pause_reason: pauseReason, items } = queueState

  return (
    <div
      data-queue-bar="true"
      data-queue-paused={paused ? 'true' : 'false'}
      className={`mb-2 rounded-xl bg-[#161616] border px-3 py-2 shadow-lg transition-colors ${
        paused ? 'border-[#F59E0B]/45' : 'border-[#262626]'
      }`}
    >
      {/* 队列头部：正常排队 vs 报错/停止已暂停 */}
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#222226]">
        <div className="flex items-center gap-2 min-w-0">
          {paused ? (
            <PauseCircle size={13} className="text-[#F59E0B] shrink-0" />
          ) : (
            <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse shrink-0" />
          )}
          <span className={`text-[11.5px] font-medium shrink-0 ${paused ? 'text-[#F59E0B]' : 'text-zinc-200'}`}>
            {paused ? `队列已暂停 · ${items.length} 条待发` : `指令队列 · ${items.length} 条待发`}
          </span>
          {paused ? (
            <span className="text-[11px] text-zinc-400 truncate" title={pauseReason ?? undefined}>
              {pauseReason || '上一轮中断或出错，不会自动续发以免浪费额度'}
            </span>
          ) : (
            <span className="text-[11px] text-zinc-500 truncate">
              空框按 Esc 立即插队
            </span>
          )}
        </div>

        {paused && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-queue-resume="true"
              onClick={onResume}
              className="h-6 px-2.5 rounded-lg bg-[#10B981] text-[#0A0A0A] text-[11px] font-medium hover:bg-[#34D399] inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Play size={10} fill="currentColor" />
              <span>继续发送</span>
            </button>
            <button
              type="button"
              data-queue-discard="true"
              onClick={onDiscard}
              className="h-6 px-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-zinc-300 text-[11px] hover:border-zinc-500 hover:text-zinc-100 inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Trash2 size={10} />
              <span>全部撤回</span>
            </button>
          </div>
        )}
      </div>

      {/* 排队项列表（支持上下调序 & 拖拽排序） */}
      <div className="mt-1.5 flex flex-col gap-1 max-h-[168px] overflow-y-auto [&::-webkit-scrollbar]:hidden">
        {items.map((item, idx) => {
          const isDropTarget = dragOverIdx === idx && draggingId !== item.id
          return (
            <div
              key={item.id}
              data-queue-item={item.id}
              draggable
              onDragStart={e => {
                setDraggingId(item.id)
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', item.id)
              }}
              onDragOver={e => {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (dragOverIdx !== idx) setDragOverIdx(idx)
              }}
              onDrop={e => {
                e.preventDefault()
                const sourceId = draggingId || e.dataTransfer.getData('text/plain')
                setDraggingId(null)
                setDragOverIdx(null)
                if (sourceId && sourceId !== item.id) {
                  onMove(sourceId, idx)
                }
              }}
              onDragEnd={() => {
                setDraggingId(null)
                setDragOverIdx(null)
              }}
              className={`group flex items-center gap-2 px-2 py-1.5 rounded-lg bg-[#111113] border transition-colors ${
                isDropTarget
                  ? 'border-[#10B981]/60 bg-[#10B981]/5'
                  : 'border-[#222226] hover:border-[#323238]'
              }`}
            >
              <GripVertical size={12} className="text-zinc-600 group-hover:text-zinc-400 shrink-0 cursor-grab" />
              <span className="text-[10.5px] font-mono text-zinc-500 tabular-nums shrink-0">#{idx + 1}</span>
              <ModeBadge item={item} paused={paused} />

              <span className="text-[12px] text-zinc-200 truncate flex-1 min-w-0" title={item.content}>
                {item.content}
              </span>

              <span
                data-queue-locked-config="true"
                title="入队瞬间锁定的模型、通道与推理强度，不随输入框切换改变"
                className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-[#0A0A0A] border border-[#262626] text-[10px] font-mono text-zinc-400 shrink-0 max-w-[180px] truncate"
              >
                {formatLockedConfig(item)}
              </span>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-queue-action="move-up"
                  disabled={idx === 0}
                  onClick={() => onMove(item.id, idx - 1)}
                  title="上移"
                  aria-label="上移"
                  className="w-5 h-5 rounded flex items-center justify-center text-zinc-500 hover:text-zinc-200 hover:bg-[#1E1E22] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ArrowUp size={11} />
                </button>
                <button
                  type="button"
                  data-queue-action="move-down"
                  disabled={idx === items.length - 1}
                  onClick={() => onMove(item.id, idx + 1)}
                  title="下移"
                  aria-label="下移"
                  className="w-5 h-5 rounded flex items-center justify-center text-zinc-500 hover:text-zinc-200 hover:bg-[#1E1E22] disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ArrowDown size={11} />
                </button>
                {item.mode !== 'steer' && (
                  <button
                    type="button"
                    data-queue-action="steer"
                    onClick={() => onSteer(item.id)}
                    title="转为引导（不中断当前轮，作为下一步追加上下文）"
                    className="h-5 px-1.5 rounded bg-[#0E1814] border border-[#10B981]/35 text-[10.5px] text-[#34D399] hover:bg-[#10B981]/15 inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                  >
                    <CornerDownRight size={10} />
                    <span>引导</span>
                  </button>
                )}
                <button
                  type="button"
                  data-queue-action="jump"
                  onClick={() => onJump(item.id)}
                  title="立即插队（中断当前轮并马上执行）"
                  className="h-5 px-1.5 rounded bg-[#18140C] border border-[#F59E0B]/35 text-[10.5px] text-[#F59E0B] hover:bg-[#F59E0B]/15 inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                >
                  <Zap size={10} />
                  <span>插队</span>
                </button>
                <button
                  type="button"
                  data-queue-action="recall"
                  onClick={() => onRecall(item.id)}
                  title="撤回至输入框编辑"
                  className="h-5 px-1.5 rounded bg-[#18181B] border border-[#262626] text-[10.5px] text-zinc-300 hover:border-zinc-500 hover:text-zinc-100 inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                >
                  <RotateCcw size={10} />
                  <span>撤回</span>
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
