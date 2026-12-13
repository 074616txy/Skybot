import { useState } from 'react'
import { FolderGit2, FolderOpen, Globe, Plus, ShieldCheck, ArrowRight, Terminal } from 'lucide-react'
import { pickLocalFolderApi } from '../api/skybotApi'
import { useStore } from '../store'
import { useBotStore } from '../stores/botStore'
import { useChatStreamStore } from '../stores/chatStreamStore'
import type { ProjectRecord } from '../types/api'
import { CloneProjectModal, CreateProjectModal } from './ProjectModals'

const PERM_LABEL: Record<string, string> = {
  own: '只读 own',
  ask: '逐次 ask',
  'accept-edits': '智能护航',
  auto: '沙箱自动',
  'full-access': '全权放行',
}

export function StudioEntryView() {
  const enterStudioForProject = useStore(s => s.enterStudioForProject)
  const projects = useChatStreamStore(s => s.projects)
  const groups = useChatStreamStore(s => s.groups)
  const sessions = useChatStreamStore(s => s.sessions)
  const createProject = useChatStreamStore(s => s.createProject)
  const openGroupChat = useChatStreamStore(s => s.openGroupChat)
  const openSingleChat = useChatStreamStore(s => s.openSingleChat)
  const loadProjectWorktrees = useChatStreamStore(s => s.loadProjectWorktrees)
  const loadProjectBots = useBotStore(s => s.loadProjectBots)

  const [picking, setPicking] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [cloneOpen, setCloneOpen] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  function handleSelectProject(proj: ProjectRecord) {
    enterStudioForProject(proj.id)
    void loadProjectBots(proj.id)
    void loadProjectWorktrees(proj.id)
    const projGroups = groups.filter(g => g.project_id === proj.id)
    if (projGroups.length > 0) {
      openGroupChat(projGroups[0].id)
      return
    }
    const existingSess = sessions.find(s => s.project_id === proj.id && !s.archived)
    if (existingSess) {
      openSingleChat(existingSess.bot_id ?? 'pm', existingSess.session_id, proj.id)
    } else {
      openSingleChat('pm', `p-${proj.id.slice(0, 12)}-pm`, proj.id)
    }
  }

  async function handleOpenFolder() {
    if (picking) return
    setPicking(true)
    setErr(null)
    try {
      const picked = await pickLocalFolderApi(undefined, '选择本地工程文件夹进入 Studio')
      if (!picked.path) return
      const existing = projects.find(
        p => p.workspace_path && p.workspace_path.toLowerCase() === picked.path!.toLowerCase(),
      )
      const proj = existing ?? (await createProject({
        name: picked.name || '本地工程',
        workspace_path: picked.path,
        permission_level: 'accept-edits',
      }))
      handleSelectProject(proj)
    } catch (e) {
      setErr((e as Error).message || '打开本地文件夹失败')
    } finally {
      setPicking(false)
    }
  }

  return (
    <div
      data-studio-entry="true"
      className="flex-1 h-full overflow-y-auto bg-[#0A0A0A] px-6 py-10 flex flex-col items-center"
    >
      <div className="w-full max-w-[780px] flex flex-col gap-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#262626] pb-5">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/12 border border-cyan-500/35 text-[11px] font-mono text-cyan-300 mb-2">
              <Terminal size={11} />
              <span>STUDIO · 工程控制舱</span>
            </div>
            <h1 className="text-[20px] font-semibold text-zinc-100">选择一个代码工程进入四栏工程舱</h1>
            <p className="text-[12.5px] text-zinc-400 mt-1 flex items-center gap-1.5">
              <ShieldCheck size={13} className="text-cyan-400 shrink-0" />
              <span>每个工程拥有物理隔离的项目 Bot 编队、目录围栏、Git Diff 监控与任务树审计</span>
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              data-studio-open-folder="true"
              disabled={picking}
              onClick={() => { void handleOpenFolder() }}
              className="h-9 px-3.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/45 text-[12.5px] font-medium text-cyan-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <FolderOpen size={14} />
              <span>{picking ? '正在选择…' : '打开本地文件夹'}</span>
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="h-9 px-3 rounded-xl bg-[#161616] hover:bg-[#1E1E22] border border-[#262626] text-[12px] text-zinc-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus size={13} />
              <span>新建工程</span>
            </button>
            <button
              type="button"
              onClick={() => setCloneOpen(true)}
              className="h-9 px-3 rounded-xl bg-[#161616] hover:bg-[#1E1E22] border border-[#262626] text-[12px] text-zinc-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Globe size={13} />
              <span>从 URL 克隆</span>
            </button>
          </div>
        </div>

        {err && (
          <div className="px-3.5 py-2 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/40 text-[12px] text-rose-300">
            {err}
          </div>
        )}

        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between text-[12px] text-zinc-400">
            <span>最近工程项目（{projects.length}）</span>
            <span className="text-[11px] text-zinc-500">Flow 个人助手与工程舱 Bot 物理隔离</span>
          </div>

          {projects.length === 0 ? (
            <div className="rounded-2xl bg-[#111114] border border-[#262626] p-8 text-center text-[13px] text-zinc-400">
              还没有登记工程项目，点击上方「打开本地文件夹」快速绑定代码仓库。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {projects.map(proj => {
                const gCount = groups.filter(g => g.project_id === proj.id).length
                const sCount = sessions.filter(s => s.project_id === proj.id && !s.archived).length
                const perm = PERM_LABEL[proj.permission_level ?? 'accept-edits'] ?? '智能护航'
                return (
                  <button
                    key={proj.id}
                    type="button"
                    data-studio-entry-project={proj.id}
                    onClick={() => handleSelectProject(proj)}
                    className="group text-left rounded-2xl bg-[#121316] hover:bg-[#17191E] border border-[#262626] hover:border-cyan-500/45 p-4 transition-all cursor-pointer flex flex-col gap-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-cyan-500/12 border border-cyan-500/30 flex items-center justify-center shrink-0">
                          <FolderGit2 size={15} className="text-cyan-400" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold text-zinc-100 truncate">{proj.name}</div>
                          <div className="text-[11px] text-zinc-500 mt-0.5">
                            {gCount} 群聊 · {sCount} 会话
                          </div>
                        </div>
                      </div>
                      <ArrowRight size={14} className="text-zinc-600 group-hover:text-cyan-300 transition-colors shrink-0" />
                    </div>
                    <div className="text-[11px] font-mono text-zinc-400 bg-[#0A0A0C] border border-[#22242A] rounded-lg px-2.5 py-1.5 truncate">
                      {proj.workspace_path || '未绑定本地文件夹'}
                    </div>
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="px-2 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-500/25 text-cyan-300">
                        {perm}
                      </span>
                      <span className="text-zinc-500 group-hover:text-zinc-300 transition-colors">
                        进入工程舱
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      <CreateProjectModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={proj => handleSelectProject(proj)}
      />
      <CloneProjectModal
        open={cloneOpen}
        onClose={() => setCloneOpen(false)}
        onCreated={proj => handleSelectProject(proj)}
      />
    </div>
  )
}
