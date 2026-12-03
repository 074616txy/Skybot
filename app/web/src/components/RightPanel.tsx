import { useState } from 'react'
import { useStore, useShallow } from '../store'
import { BOTS, STATUS_META, type TaskItem } from '../data'

function TaskGroup({ title, items, needsAction, collapsed, onToggle, onCheck, onConfirm }: {
  title: string
  items: TaskItem[]
  needsAction: boolean
  collapsed: boolean
  onToggle: () => void
  onCheck: (id: string) => void
  onConfirm: (id: string) => void
}) {
  const needsCnt = needsAction ? items.filter(t => !t.done).length : 0
  const maxH = items.length * 60 + 8

  return (
    <div className="mb-0.5">
      <div
        role="button"
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={e => { if (e.key === 'Enter') onToggle() }}
        className="flex items-center gap-2 px-2 py-1 text-[11px] text-[#3e3e4e] cursor-pointer rounded-md hover:bg-[#22222c] transition-colors duration-[180ms] select-none"
      >
        <span className={`text-[9px] transition-transform duration-[420ms] ease-[cubic-bezier(.4,0,.2,1)] ${collapsed ? '-rotate-90' : ''}`}>▾</span>
        <span className="font-semibold text-[#5a5a70] flex-1">{title}</span>
        {needsAction && needsCnt > 0
          ? <span className="text-[11px] bg-[#fb923c] text-black rounded-full px-1.5 font-bold">{needsCnt}</span>
          : <span className="text-[#3e3e4e]">{items.filter(t=>t.done).length}/{items.length}</span>
        }
      </div>
      <div
        className="overflow-hidden transition-[max-height] duration-[420ms] ease-[cubic-bezier(.4,0,.2,1)]"
        style={{ maxHeight: collapsed ? '0' : `${maxH}px` }}
      >
        {items.map(task => (
          <div key={task.id} className="flex items-start gap-2 px-2 py-1.5 rounded-md hover:bg-[#22222c] transition-colors duration-[180ms]">
            <div
              role="checkbox"
              aria-checked={task.done}
              tabIndex={0}
              onClick={() => onCheck(task.id)}
              onKeyDown={e => { if (e.key === 'Enter') onCheck(task.id) }}
              className={`w-3.5 h-3.5 rounded flex-shrink-0 mt-0.5 flex items-center justify-center text-[10px] border cursor-pointer transition-colors duration-[180ms] ${task.done ? 'bg-[#7c9ef8] border-[#7c9ef8] text-[#0e0e11]' : 'border-[#3e3e4e] hover:border-[#7c9ef8]'}`}
            >{task.done ? '✓' : ''}</div>
            <div className="flex-1 min-w-0 overflow-hidden">
              <div className={`text-[12px] leading-[1.5] min-w-0 ${task.done ? 'line-through text-[#3e3e4e]' : 'text-[#c8c8d8]'}`}>{task.name}</div>
              {needsAction && !task.done && (
                <button type="button" onClick={() => onConfirm(task.id)}
                  className="mt-0.5 text-[11px] px-1.5 py-px rounded-full border border-[#fb923c] text-[#fb923c] hover:bg-[#fb923c]/10 transition-colors duration-[180ms] truncate max-w-full">
                  确认处理
                </button>
              )}
            </div>
            <span className={`text-[10px] px-1.5 py-px rounded-full font-semibold flex-shrink-0 ${task.done ? 'bg-[#4ade80]/10 text-[#4ade80]' : needsAction ? 'bg-[#fb923c]/10 text-[#fb923c]' : 'bg-[#7c9ef8]/10 text-[#7c9ef8]'}`}>
              {task.done ? '完成' : needsAction ? '待处理' : '进行中'}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function RightPanel() {
  const { rightW, rpBotId, tasks, toggleTask, confirmTask } = useStore(useShallow(s => ({
    rightW: s.rightW, rpBotId: s.rpBotId,
    tasks: s.tasks, toggleTask: s.toggleTask, confirmTask: s.confirmTask,
  })))

  const bot = BOTS.find(b => b.id === rpBotId) ?? BOTS[0]
  const st = STATUS_META[bot.status]
  const [activeTab, setActiveTab] = useState<'tasks' | 'status'>('tasks')
  const [groupCollapsed, setGroupCollapsed] = useState({ needs: false, coding: false, testing: false })

  function toggleGroup(k: keyof typeof groupCollapsed) {
    setGroupCollapsed(s => ({ ...s, [k]: !s[k] }))
  }

  const groups: Array<{ key: 'needs' | 'coding' | 'testing'; title: string; needsAction: boolean }> = [
    { key: 'needs',   title: '需要你处理', needsAction: true  },
    { key: 'coding',  title: '编码任务',   needsAction: false },
    { key: 'testing', title: '测试 & QA',  needsAction: false },
  ]

  return (
    <aside
      style={{ width: rightW }}
      className="flex-shrink-0 flex flex-col bg-[#14141a] border-l border-[#22222c] overflow-hidden min-w-[140px] max-w-[360px]"
      aria-label="右面板"
    >
      {/* Bot header */}
      <div className="flex-shrink-0 flex flex-col items-center px-3 py-4 border-b border-[#1a1a22] gap-1">
        <div className="w-12 h-12 rounded-[10px] bg-[#22222c] bg-cover bg-center border-2 border-[#2e2e3a] mb-1"
          style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }} />
        <div className="text-[13px] font-bold">{bot.name}</div>
        <div className="flex items-center gap-1 text-[11px]">
          <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${st.cls}`} />
          <span style={{ color: st.color }}>{st.text} — {bot.task.length > 16 ? bot.task.slice(0, 16) + '…' : bot.task}</span>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex-shrink-0 flex border-b border-[#1a1a22]">
        {(['tasks', 'status'] as const).map(tab => (
          <button key={tab} type="button" onClick={() => setActiveTab(tab)}
            className={`flex-1 py-1.5 text-[12px] transition-colors duration-[180ms] border-b-2 ${activeTab === tab ? 'text-[#e8e8f0] border-[#7c9ef8]' : 'text-[#5a5a70] border-transparent hover:text-[#c8c8d8]'}`}>
            {tab === 'tasks' ? '任务' : '状态'}
          </button>
        ))}
      </div>

      {/* Task list */}
      <div className="flex-1 overflow-y-auto overscroll-contain p-2 min-h-0">
        {activeTab === 'tasks' && groups.map(g => {
          const items = tasks.filter(t => t.group === g.key && t.botId === rpBotId)
          if (!items.length && g.key !== 'needs') return null
          return (
            <TaskGroup
              key={g.key}
              title={g.title}
              items={items}
              needsAction={g.needsAction}
              collapsed={groupCollapsed[g.key]}
              onToggle={() => toggleGroup(g.key)}
              onCheck={toggleTask}
              onConfirm={confirmTask}
            />
          )
        })}
        {activeTab === 'status' && (
          <div className="text-[12px] text-[#5a5a70] p-2">状态详情（后续接入）</div>
        )}
      </div>

      {/* Mascot */}
      <div className="flex-shrink-0 flex flex-col items-center py-3 px-3 border-t border-[#1a1a22] gap-1">
        <div className="w-14 h-14 rounded-[10px] bg-[#22222c] bg-cover bg-center opacity-65"
          style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }} />
        <div className="text-[11px] text-[#3e3e4e]">Skylo 在待机</div>
      </div>
    </aside>
  )
}
