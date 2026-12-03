// Source: milind-soni/OpenMausBot src/components/InboxLine.tsx + InboxPanel (类比重做骨架)
import { useState } from 'react'
import { Mail, ArrowUpRight, Check } from 'lucide-react'

type InboxKind = 'ask' | 'result' | 'mention'

interface InboxItem {
  id: string
  kind: InboxKind
  from: string
  fromBot: string
  title: string
  body: string
  origin: string
  time: string
  read: boolean
}

const FAKE_INBOX: InboxItem[] = [
  { id: 'i1', kind: 'ask', from: 'Bot 甲', fromBot: 'b1', title: '需要你处理：确认 API 返回格式', body: '检查了三个接口，发现 /chat/stream 的 error 事件缺少 retryable 字段，是否补上？', origin: 'Q4 研究项目', time: '2 分钟前', read: false },
  { id: 'i2', kind: 'result', from: 'Bot 乙', fromBot: 'b2', title: '任务完成：PR #42 代码审核', body: '已审核 12 个文件，发现 2 处类型不安全，1 处潜在性能问题。已在 PR 中留评论。', origin: '网站重设计对话', time: '15 分钟前', read: false },
  { id: 'i3', kind: 'mention', from: 'Bot 丙', fromBot: 'b3', title: '@你 · 资料检索结果', body: '找到 8 篇相关文献，核心结论：当前分块策略导致跨段语义丢失，建议改用滑动窗口。', origin: '数据清洗脚本', time: '1 小时前', read: true },
  { id: 'i4', kind: 'ask', from: 'Bot 丁', fromBot: 'b4', title: '需要你处理：测试环境权限', body: '运行测试套件时遇到文件读取权限不足，需要你在设置里调整权限档位。', origin: 'API 重构任务', time: '3 小时前', read: true },
  { id: 'i5', kind: 'result', from: 'Bot 甲', fromBot: 'b1', title: '任务完成：每日任务简报', body: '今日共 6 个待处理事项，2 个已完成，1 个需要你决策。详见右面板任务区。', origin: 'Q4 研究项目', time: '今天 09:00', read: true },
]

const KIND_META: Record<InboxKind, { label: string; color: string; bg: string }> = {
  ask:     { label: '待处理', color: 'text-[#fb923c]', bg: 'bg-[#fb923c]/10' },
  result:  { label: '已完成', color: 'text-[#4ade80]', bg: 'bg-[#4ade80]/10' },
  mention: { label: '提及你', color: 'text-[#7c9ef8]', bg: 'bg-[#7c9ef8]/10' },
}

export function InboxPage() {
  const [items, setItems] = useState(FAKE_INBOX)
  const [filter, setFilter] = useState<'all' | 'unread' | 'ask'>('all')

  function markRead(id: string) {
    setItems(prev => prev.map(i => i.id === id ? { ...i, read: true } : i))
  }

  const filtered = items.filter(i => {
    if (filter === 'unread') return !i.read
    if (filter === 'ask') return i.kind === 'ask'
    return true
  })

  const unreadCount = items.filter(i => !i.read).length

  return (
    <div className="flex flex-col flex-1 overflow-hidden bg-[#0e0e11]">
      {/* Header */}
      <header className="flex-shrink-0 flex items-center justify-between px-6 py-4 border-b border-[#1a1a22]">
        <div className="flex items-center gap-2">
          <div className="text-[18px] font-semibold text-[#e8e8f0]">收件箱</div>
          {unreadCount > 0 && (
            <span className="min-w-[20px] h-5 flex items-center justify-center rounded-full bg-[#7c9ef8] text-[#0e0e11] text-[11px] font-bold px-1.5">
              {unreadCount}
            </span>
          )}
        </div>
        {/* Filter tabs */}
        <div className="flex items-center gap-1 bg-[#14141a] border border-[#22222c] rounded-lg p-0.5">
          {(['all', 'unread', 'ask'] as const).map(f => (
            <button key={f} type="button" onClick={() => setFilter(f)}
              className={`px-3 py-1 text-[12px] rounded-md transition-colors duration-[180ms] ${filter === f ? 'bg-[#22222c] text-[#e8e8f0]' : 'text-[#5a5a70] hover:text-[#c8c8d8]'}`}>
              {{ all: '全部', unread: '未读', ask: '待处理' }[f]}
            </button>
          ))}
        </div>
      </header>

      {/* List */}
      <div className="flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
            <Mail size={32} strokeWidth={1} className="text-[#2e2e3a]" />
            <div className="text-[13px] text-[#3e3e4e]">没有{filter === 'unread' ? '未读' : filter === 'ask' ? '待处理' : ''}消息</div>
          </div>
        ) : filtered.map(item => (
          <div key={item.id}
            className={`flex items-start gap-4 px-6 py-4 border-b border-[#1a1a22] transition-colors duration-[180ms] hover:bg-[#14141a] ${!item.read ? 'bg-[#14141a]' : ''}`}>
            {/* Unread dot */}
            <div className="flex-shrink-0 mt-1.5 w-2 h-2 rounded-full">
              {!item.read && <div className="w-2 h-2 rounded-full bg-[#7c9ef8]" />}
            </div>

            {/* Avatar */}
            <div className="flex-shrink-0 w-9 h-9 rounded-xl bg-[#22222c] bg-cover bg-center"
              style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }} />

            {/* Content */}
            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13px] font-medium text-[#e8e8f0]">{item.from}</span>
                    <span className={`text-[11px] px-1.5 py-0.5 rounded-full font-medium ${KIND_META[item.kind].bg} ${KIND_META[item.kind].color}`}>
                      {KIND_META[item.kind].label}
                    </span>
                  </div>
                  <div className="text-[13px] text-[#c8c8d8] mt-0.5 font-medium truncate">{item.title}</div>
                  <div className="text-[12px] text-[#5a5a70] mt-0.5 line-clamp-2">{item.body}</div>
                  <div className="flex items-center gap-2 mt-1.5 text-[11px] text-[#3e3e4e]">
                    <ArrowUpRight size={11} strokeWidth={1.5} />
                    <span>{item.origin}</span>
                    <span>·</span>
                    <span>{item.time}</span>
                  </div>
                </div>
                {/* Mark read */}
                {!item.read && (
                  <button type="button" onClick={() => markRead(item.id)} title="标记已读"
                    className="flex-shrink-0 w-7 h-7 flex items-center justify-center rounded-full text-[#3e3e4e] hover:bg-[#22222c] hover:text-[#4ade80] transition-colors duration-[180ms]">
                    <Check size={14} strokeWidth={2} />
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
