// Source: milind-soni/OpenMausBot src/components/skill-burger/SkillBurgersPage.tsx (类比重做骨架)
import { useState } from 'react'
import { Zap, MoreHorizontal, Play } from 'lucide-react'

interface Skill {
  id: string
  name: string
  summary: string
  botName: string
  steps: number
  lastRun: string
}

const FAKE_SKILLS: Skill[] = [
  { id: 'sk1', name: 'daily-report', summary: '每日汇总当前任务状态，生成一份简报发给主人', botName: 'Bot 甲', steps: 4, lastRun: '今天 09:00' },
  { id: 'sk2', name: 'code-review', summary: '自动拉取最新 PR，逐文件检查并输出风险清单', botName: 'Bot 乙', steps: 6, lastRun: '昨天 16:30' },
  { id: 'sk3', name: 'research-digest', summary: '搜索指定主题的最新文献，提炼三个核心结论', botName: 'Bot 丙', steps: 5, lastRun: '3 天前' },
  { id: 'sk4', name: 'test-runner', summary: '运行完整测试套件并归档失败报告', botName: 'Bot 丁', steps: 3, lastRun: '—' },
]

function SkillCard({ skill }: { skill: Skill }) {
  return (
    <li className="flex gap-3.5 rounded-2xl border border-[#22222c] bg-[#14141a] p-3.5 hover:bg-[#1a1a22] transition-colors duration-[180ms]">
      {/* Icon */}
      <div className="flex-shrink-0 w-9 h-9 rounded-xl bg-[#7c9ef8]/10 border border-[#7c9ef8]/20 flex items-center justify-center">
        <Zap size={16} strokeWidth={1.5} className="text-[#7c9ef8]" />
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0 flex flex-col gap-1.5">
        <div className="flex items-start gap-1">
          <div className="flex-1 min-w-0">
            <h2 className="text-[14px] font-semibold text-[#e8e8f0] leading-[19px]">{skill.summary}</h2>
            <div className="text-[12px] text-[#5a5a70] mt-0.5 font-mono">{skill.name}</div>
          </div>
          <button type="button" className="flex-shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-[#3e3e4e] hover:bg-[#22222c] hover:text-[#c8c8d8] transition-colors duration-[180ms]">
            <MoreHorizontal size={14} strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex items-center gap-3 text-[12px] text-[#3e3e4e]">
          <span>{skill.botName}</span>
          <span>·</span>
          <span>{skill.steps} 步</span>
          <span>·</span>
          <span>上次运行：{skill.lastRun}</span>
        </div>

        <div className="flex items-center gap-2 mt-0.5">
          <button type="button"
            className="flex items-center gap-1 px-2.5 py-1 text-[12px] text-[#0e0e11] bg-[#7c9ef8] rounded-full hover:opacity-90 transition-opacity duration-[180ms]">
            <Play size={11} strokeWidth={2} />
            运行
          </button>
        </div>
      </div>
    </li>
  )
}

export function SkillsPage() {
  const [query, setQuery] = useState('')
  const filtered = query.trim()
    ? FAKE_SKILLS.filter(s => s.name.includes(query) || s.summary.includes(query) || s.botName.includes(query))
    : FAKE_SKILLS

  return (
    <div className="flex flex-col flex-1 overflow-hidden bg-[#0e0e11]">
      {/* Header */}
      <header className="flex-shrink-0 flex items-center justify-between px-6 py-4 border-b border-[#1a1a22]">
        <div className="text-[18px] font-semibold text-[#e8e8f0]">技能</div>
        <input
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="搜索技能…"
          className="w-48 px-3 py-1.5 text-[13px] bg-[#1a1a22] border border-[#22222c] rounded-lg text-[#c8c8d8] placeholder:text-[#3e3e4e] outline-none focus:border-[#7c9ef8] transition-colors duration-[180ms]"
        />
      </header>

      {/* List */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {filtered.length === 0
          ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
              <Zap size={32} strokeWidth={1} className="text-[#2e2e3a]" />
              <div className="text-[13px] text-[#3e3e4e]">没有匹配的技能</div>
            </div>
          )
          : (
            <ul className="flex flex-col gap-3">
              {filtered.map(skill => <SkillCard key={skill.id} skill={skill} />)}
            </ul>
          )
        }
      </div>
    </div>
  )
}
