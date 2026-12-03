// Source: milind-soni/OpenMausBot src/components/TriggersPage 相关 (类比重做骨架)
import { useState } from 'react'
import { Zap, Clock, Webhook, ToggleLeft, ToggleRight, MoreHorizontal } from 'lucide-react'

type TriggerKind = 'schedule' | 'event' | 'webhook'
type AutoStatus = 'active' | 'paused'

interface Automation {
  id: string
  name: string
  desc: string
  kind: TriggerKind
  triggerLabel: string
  botName: string
  status: AutoStatus
  lastRun: string
}

const FAKE_AUTOMATIONS: Automation[] = [
  { id: 'a1', name: '每日任务简报', desc: '每天 09:00 汇总今日待办，发给 Bot 甲', kind: 'schedule', triggerLabel: '每天 09:00', botName: 'Bot 甲', status: 'active', lastRun: '今天 09:00' },
  { id: 'a2', name: 'PR 审核通知', desc: '有新 PR 时自动触发代码审核流程', kind: 'event', triggerLabel: 'github.pr_opened', botName: 'Bot 乙', status: 'active', lastRun: '昨天 14:32' },
  { id: 'a3', name: '知识库同步', desc: '资料目录更新时自动重建检索索引', kind: 'webhook', triggerLabel: 'POST /webhook/kb', botName: 'Bot 丙', status: 'paused', lastRun: '3 天前' },
  { id: 'a4', name: '每周回顾', desc: '每周一 08:30 生成上周进展摘要', kind: 'schedule', triggerLabel: '每周一 08:30', botName: 'Bot 甲', status: 'paused', lastRun: '上周一' },
]

const KIND_ICON: Record<TriggerKind, React.ReactNode> = {
  schedule: <Clock size={14} strokeWidth={1.5} className="text-[#a78bfa]" />,
  event:    <Zap size={14} strokeWidth={1.5} className="text-[#fb923c]" />,
  webhook:  <Webhook size={14} strokeWidth={1.5} className="text-[#4ade80]" />,
}
const KIND_COLOR: Record<TriggerKind, string> = {
  schedule: 'bg-[#a78bfa]/10',
  event:    'bg-[#fb923c]/10',
  webhook:  'bg-[#4ade80]/10',
}

export function AutomationsPage() {
  const [items, setItems] = useState(FAKE_AUTOMATIONS)

  function toggle(id: string) {
    setItems(prev => prev.map(a => a.id === id
      ? { ...a, status: a.status === 'active' ? 'paused' : 'active' }
      : a))
  }

  return (
    <div className="flex flex-col flex-1 overflow-hidden bg-[#0e0e11]">
      <header className="flex-shrink-0 flex items-center justify-between px-6 py-4 border-b border-[#1a1a22]">
        <div className="text-[18px] font-semibold text-[#e8e8f0]">自动化</div>
        <button type="button"
          className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] text-[#0e0e11] bg-[#7c9ef8] rounded-lg hover:opacity-90 transition-opacity duration-[180ms]">
          <Zap size={14} strokeWidth={1.5} />
          新建
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div className="flex flex-col gap-3">
          {items.map(item => (
            <div key={item.id}
              className="flex items-center gap-4 p-4 bg-[#14141a] border border-[#22222c] rounded-xl hover:bg-[#1a1a22] transition-colors duration-[180ms]">
              {/* Kind icon */}
              <div className={`flex-shrink-0 w-9 h-9 rounded-xl ${KIND_COLOR[item.kind]} flex items-center justify-center`}>
                {KIND_ICON[item.kind]}
              </div>

              {/* Info */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[14px] font-medium text-[#e8e8f0]">{item.name}</span>
                  <span className={`text-[11px] px-1.5 py-0.5 rounded-full font-medium ${item.status === 'active' ? 'bg-[#4ade80]/10 text-[#4ade80]' : 'bg-[#3e3e4e]/30 text-[#5a5a70]'}`}>
                    {item.status === 'active' ? '运行中' : '已暂停'}
                  </span>
                </div>
                <div className="text-[12px] text-[#5a5a70] mt-0.5 truncate">{item.desc}</div>
                <div className="flex items-center gap-3 mt-1 text-[11px] text-[#3e3e4e]">
                  <span className="font-mono">{item.triggerLabel}</span>
                  <span>·</span>
                  <span>{item.botName}</span>
                  <span>·</span>
                  <span>上次：{item.lastRun}</span>
                </div>
              </div>

              {/* Toggle */}
              <button type="button" onClick={() => toggle(item.id)}
                title={item.status === 'active' ? '暂停' : '启用'}
                className="flex-shrink-0 text-[#5a5a70] hover:text-[#c8c8d8] transition-colors duration-[180ms]">
                {item.status === 'active'
                  ? <ToggleRight size={22} strokeWidth={1.5} className="text-[#7c9ef8]" />
                  : <ToggleLeft size={22} strokeWidth={1.5} />
                }
              </button>

              <button type="button" className="flex-shrink-0 w-7 h-7 flex items-center justify-center rounded-full text-[#3e3e4e] hover:bg-[#22222c] hover:text-[#c8c8d8] transition-colors duration-[180ms]">
                <MoreHorizontal size={15} strokeWidth={1.5} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
