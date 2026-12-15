import { MessageSquare, Sparkles, Users } from 'lucide-react'
import { deriveBotDisplayMeta } from '../../api/p1Api'
import { useStore } from '../../store'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
import { useShellStore } from '../../stores/shellStore'

interface DirectoryEntry {
  id: string
  name: string
  role: string
  model: string
  space: 'flow' | 'studio'
  projectId?: string
}

const FALLBACK_DIRECTORY: DirectoryEntry[] = [
  { id: 'skybot-flow', name: '随行助手', role: '日常随行与个人长期记忆助手', model: 'Gemini 4', space: 'flow' },
  { id: 'zili', name: '紫璃', role: '架构设计、前端与全栈主力', model: 'Gemini 4', space: 'studio' },
  { id: 'bailong', name: '白珑', role: '项目总协调、排期与代码评审', model: 'GPT Codex', space: 'studio' },
  { id: 'lanxi', name: '蓝汐', role: '后端接口、数据逻辑与存储底座', model: 'DeepSeek', space: 'studio' },
]

/**
 * 助手名录（「更多」扩展模块）
 * 查看所有 AI 员工定位与默认模型并一键拉起会话
 */
export function AgentDirectoryPage() {
  const workspaceMode = useStore(s => s.workspaceMode)
  const setWorkspaceMode = useStore(s => s.setWorkspaceMode)
  const setActiveView = useStore(s => s.setActiveView)
  const setSpaceTransition = useShellStore(s => s.setSpaceTransition)

  const flowBots = useP1WorkspaceStore(s => s.flowBots)
  const studioProjects = useP1WorkspaceStore(s => s.studioProjects)
  const studioBotsByProject = useP1WorkspaceStore(s => s.studioBotsByProject)
  const setSelectedFlowBotId = useP1WorkspaceStore(s => s.setSelectedFlowBotId)
  const setSelectedStudioProjectId = useP1WorkspaceStore(s => s.setSelectedStudioProjectId)
  const setSelectedStudioBotId = useP1WorkspaceStore(s => s.setSelectedStudioBotId)

  const entries: DirectoryEntry[] = []
  for (const b of flowBots) {
    entries.push({
      id: b.id,
      name: b.name,
      role: b.role || 'Flow 随行助手',
      model: b.default_model || b.provider || '默认主力模型',
      space: 'flow',
    })
  }
  for (const proj of studioProjects) {
    const bots = studioBotsByProject[proj.project_id] ?? []
    for (const b of bots) {
      entries.push({
        id: `${proj.project_id}:${b.id}`,
        name: b.name,
        role: `${proj.name} · ${b.role || '项目研发成员'}`,
        model: b.default_model || b.provider || '默认主力模型',
        space: 'studio',
        projectId: proj.project_id,
      })
    }
  }
  const list = entries.length > 0 ? entries : FALLBACK_DIRECTORY

  function handleStartChat(entry: DirectoryEntry) {
    if (entry.space !== workspaceMode) {
      setSpaceTransition(entry.space === 'studio' ? 'down' : 'up')
      setWorkspaceMode(entry.space)
    }
    if (entry.space === 'flow') {
      setSelectedFlowBotId(entry.id)
    } else if (entry.projectId) {
      const rawBotId = entry.id.includes(':') ? entry.id.split(':')[1] : entry.id
      setSelectedStudioProjectId(entry.projectId)
      setSelectedStudioBotId(entry.projectId, rawBotId)
    }
    setActiveView('chat')
  }

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#121418] text-[#E8ECF4] pt-11 overflow-hidden">
      <header className="px-6 py-3.5 border-b border-white/[0.08] flex items-center gap-2.5 shrink-0">
        <span className="w-8 h-8 rounded-[10px] bg-[#DCE4F2]/[0.12] text-[#DCE4F2] flex items-center justify-center">
          <Users size={16} />
        </span>
        <div>
          <h1 className="text-[15px] font-semibold">助手名录</h1>
          <p className="text-[11.5px] text-zinc-400">查看所有 AI 员工定位与默认模型，一键直达对应空间开聊</p>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 content-start">
        {list.map(entry => {
          const meta = deriveBotDisplayMeta(entry.id, entry.name)
          const isStudio = entry.space === 'studio'
          const accent = isStudio ? '#8CC8FF' : '#8CE0C3'
          return (
            <div
              key={entry.id}
              className="p-4 rounded-[14px] bg-[#1A1D24] border border-white/[0.08] flex flex-col justify-between gap-3"
            >
              <div className="flex items-start gap-3">
                <div
                  className="w-10 h-10 rounded-full flex items-center justify-center text-[13px] font-bold shrink-0"
                  style={{ backgroundColor: meta.avatar_bg, color: meta.avatar_text }}
                >
                  {meta.initials}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-semibold truncate">{entry.name}</span>
                    <span
                      style={{ color: accent, backgroundColor: `${accent}1F` }}
                      className="px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0"
                    >
                      {isStudio ? 'Studio' : 'Flow'}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-zinc-400 mt-1 line-clamp-2">{entry.role}</p>
                </div>
              </div>

              <div className="pt-2.5 border-t border-white/[0.06] flex items-center justify-between gap-2">
                <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1 truncate">
                  <Sparkles size={11} className="text-[#DCE4F2] shrink-0" />
                  <span className="truncate">{entry.model}</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleStartChat(entry)}
                  className="h-7 px-2.5 rounded-lg bg-[#DCE4F2]/[0.12] hover:bg-[#DCE4F2]/[0.2] text-[#DCE4F2] text-[11.5px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <MessageSquare size={11.5} />
                  <span>开聊</span>
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
