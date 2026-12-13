import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Compass,
  FolderGit2,
  GitBranch,
  Rocket,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react'
import {
  bootstrapProjectPmApi,
  bootstrapProjectTeamApi,
  fetchTeamRecommendations,
} from '../../api/skybotApi'
import { useBotStore } from '../../stores/botStore'
import { useChatStreamStore } from '../../stores/chatStreamStore'
import type {
  EngineeringRoleRecommendation,
  ProjectRecord,
  ProjectTeamMemberInput,
  StudioPermissionLevel,
  TeamRecommendationResponse,
} from '../../types/api'
import { DotAvatar } from './StatusIsland'
import type { TeamBot } from './chatData'

const PERMISSION_LABELS: Record<StudioPermissionLevel, string> = {
  own: '只读 own（禁写与命令）',
  ask: '逐次审批 ask',
  'accept-edits': '智能护航 accept-edits',
  auto: '沙箱自动 auto',
  'full-access': '全权放行 full-access',
}

export interface StudioLaunchCardProps {
  project: ProjectRecord
  bot: TeamBot
  currentModelLabel: string
  channelLabel: string
  permissionLevel: StudioPermissionLevel
  onFillInput: (text: string) => void
  onDirectSend: (text: string) => void
  onOpenGroupChat: (groupId: string) => void
}

export function StudioLaunchCard({
  project,
  bot,
  currentModelLabel,
  channelLabel,
  permissionLevel,
  onFillInput,
  onDirectSend,
  onOpenGroupChat,
}: StudioLaunchCardProps) {
  const projectBots = useBotStore(s => s.projectBotsByProject[project.id] ?? [])
  const loadProjectBots = useBotStore(s => s.loadProjectBots)
  const loadGroups = useChatStreamStore(s => s.loadGroups)
  const groups = useChatStreamStore(s => s.groups)

  const [teamRec, setTeamRec] = useState<TeamRecommendationResponse | null>(null)
  const [selectedRoles, setSelectedRoles] = useState<Record<string, boolean>>({
    pm: true,
    frontend: true,
    backend: true,
    qa: true,
  })
  const [bootstrapping, setBootstrapping] = useState(false)
  const [bootstrapMsg, setBootstrapMsg] = useState<string | null>(null)
  const [bootstrapErr, setBootstrapErr] = useState<string | null>(null)
  const pmSeededProjectsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    if (!pmSeededProjectsRef.current.has(project.id)) {
      pmSeededProjectsRef.current.add(project.id)
      void bootstrapProjectPmApi(project.id)
        .then(() => loadProjectBots(project.id))
        .catch(() => {})
    }
    let active = true
    void fetchTeamRecommendations({ roles: ['pm', 'frontend', 'backend', 'qa'], limit: 2 })
      .then(res => {
        if (active) setTeamRec(res)
      })
      .catch(() => {})
    return () => { active = false }
  }, [loadProjectBots, project.id])

  const projectGroups = groups.filter(g => g.project_id === project.id)
  const items: EngineeringRoleRecommendation[] = teamRec?.items ?? []

  function toggleRole(role: string) {
    setSelectedRoles(prev => ({ ...prev, [role]: !prev[role] }))
  }

  async function handleBootstrapTeam() {
    if (bootstrapping) return
    const chosen = items.filter(it => selectedRoles[it.engineering_role])
    if (chosen.length === 0) {
      setBootstrapErr('请至少勾选一个工程角色')
      return
    }
    setBootstrapping(true)
    setBootstrapErr(null)
    setBootstrapMsg(null)
    try {
      const members: ProjectTeamMemberInput[] = chosen.map(it => {
        const pick = it.top_pick
        return {
          id: it.default_bot_id,
          name: it.default_bot_name,
          role: it.default_role_title,
          engineering_role: it.engineering_role,
          theme_color: it.default_color,
          is_leader: it.is_leader,
          cli_agent: pick?.channel === 'local_cli' ? pick.agent_id : null,
          model_id: pick?.model_id ?? null,
          provider: pick?.channel === 'api' ? pick.provider : 'any',
          soul: it.soul_summary,
        }
      })
      const res = await bootstrapProjectTeamApi(project.id, {
        members,
        create_group: true,
        group_name: `${project.name} · 研发群聊`,
      })
      await Promise.all([loadProjectBots(project.id), loadGroups()])
      setBootstrapMsg(`已就位 ${res.bots.length} 位项目专属 Bot`)
      if (res.group?.id) {
        onOpenGroupChat(res.group.id)
      }
    } catch (e) {
      setBootstrapErr((e as Error).message || '建队失败')
    } finally {
      setBootstrapping(false)
    }
  }

  const quickActions = [
    {
      id: 'arch',
      title: '梳理仓库架构',
      desc: '让 PM 扫描工作区入口、模块划分与运行链路',
      prompt: `请结合目录围栏 ${project.workspace_path || '.'} 梳理当前仓库核心架构、入口文件和主要数据流，列出待关注点。`,
    },
    {
      id: 'group',
      title: '拉起开发群聊',
      desc: projectGroups.length > 0 ? `进入群聊「${projectGroups[0].name}」协同推进` : '一键按推荐模型建队并进入项目研发群聊',
      prompt: '',
    },
    {
      id: 'test-diff',
      title: '排查测试与改动',
      desc: '核查未提交修改、运行测试套件并汇总风险项',
      prompt: '请检查当前项目工作区的未提交改动与测试状况，指出潜在回归风险。',
    },
  ]

  return (
    <div
      data-studio-launch-card="true"
      className="max-w-[760px] w-full mx-auto pt-8 pb-6 flex flex-col gap-4"
    >
      {/* 1. 凝练 PM 与工程围栏概览 */}
      <div className="rounded-2xl bg-[#111216] border border-cyan-500/30 p-4 flex flex-col gap-3 shadow-xl">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <DotAvatar color={bot.color} size={38} />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[15px] font-semibold text-zinc-100">{bot.name}</span>
                <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-[10px] font-mono text-cyan-300">
                  PM · STUDIO
                </span>
              </div>
              <div className="text-[12px] text-zinc-400 mt-0.5 truncate">
                {project.name} · 负责架构统筹、任务拆解与跨角色交接
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
            <span className="px-2 py-1 rounded-lg bg-[#17191F] border border-[#262626] text-zinc-200 font-mono">
              {currentModelLabel} · {channelLabel}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
          <div className="px-3 py-2 rounded-xl bg-[#0A0B0E] border border-[#22242B] flex items-center gap-2 min-w-0">
            <FolderGit2 size={13} className="text-cyan-400 shrink-0" />
            <span className="text-zinc-500 shrink-0">目录围栏</span>
            <span className="font-mono text-zinc-300 truncate">{project.workspace_path || '未绑定本地文件夹'}</span>
          </div>
          <div className="px-3 py-2 rounded-xl bg-[#0A0B0E] border border-[#22242B] flex items-center gap-2 min-w-0">
            <ShieldCheck size={13} className="text-[#10B981] shrink-0" />
            <span className="text-zinc-500 shrink-0">权限水位</span>
            <span className="text-zinc-200 truncate">{PERMISSION_LABELS[permissionLevel] ?? permissionLevel}</span>
          </div>
        </div>
      </div>

      {/* 2. 三层引擎推荐建队区 */}
      <div
        data-studio-team-recommend="true"
        className="rounded-2xl bg-[#111216] border border-[#262626] p-4 flex flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Sparkles size={14} className="text-cyan-400" />
            <span className="text-[13px] font-semibold text-zinc-100">三层推荐 · 一键组建项目隔离编队</span>
            <span className="text-[11px] text-zinc-500">当前已有 {projectBots.length} 位项目 Bot</span>
          </div>
          <button
            type="button"
            data-studio-bootstrap-team="true"
            disabled={bootstrapping || items.length === 0}
            onClick={() => { void handleBootstrapTeam() }}
            className="h-8 px-3 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/50 text-[12px] font-medium text-cyan-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 transition-colors"
          >
            <Users size={13} />
            <span>{bootstrapping ? '正在建队…' : '一键勾选建队并进群'}</span>
          </button>
        </div>

        {bootstrapErr && <div className="text-[11.5px] text-rose-300">{bootstrapErr}</div>}
        {bootstrapMsg && <div className="text-[11.5px] text-[#6EE7B7]">{bootstrapMsg}</div>}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {items.map(item => {
            const checked = !!selectedRoles[item.engineering_role]
            const pick = item.top_pick
            const reason = pick && 'reason' in pick ? pick.reason : pick?.note || item.recommendation.guidance || '待配置模型通道'
            const modelName = pick?.display_name || pick?.model_id || '暂未检出可用模型'
            const chBadge = pick?.channel === 'local_cli' ? '本机订阅' : pick?.channel === 'api' ? 'API 按量' : '待配置'
            return (
              <div
                key={item.engineering_role}
                role="button"
                tabIndex={0}
                onClick={() => toggleRole(item.engineering_role)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleRole(item.engineering_role) } }}
                className={`rounded-xl border p-2.5 cursor-pointer transition-colors flex flex-col gap-1.5 ${
                  checked
                    ? 'bg-[#151820] border-cyan-500/40'
                    : 'bg-[#0C0D10] border-[#22242A] opacity-70 hover:opacity-100'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: item.default_color }}
                    />
                    <span className="text-[12.5px] font-medium text-zinc-100">{item.label}</span>
                    <span className="text-[10px] font-mono text-zinc-400 truncate">{modelName}</span>
                  </div>
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                      checked ? 'bg-cyan-400 border-cyan-400 text-[#0A0A0A]' : 'border-zinc-600'
                    }`}
                  >
                    {checked && <Check size={11} strokeWidth={2.75} />}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[10.5px] text-zinc-400">
                  <span className="truncate">{reason}</span>
                  <span className="px-1.5 py-0.5 rounded bg-[#0A0A0C] border border-[#262626] text-zinc-300 shrink-0">
                    {chBadge}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* 3. 高频工程启动项 */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        {quickActions.map(act => (
          <div
            key={act.id}
            className="rounded-xl bg-[#111216] border border-[#262626] hover:border-cyan-500/40 p-3 flex flex-col justify-between gap-2 transition-colors"
          >
            <button
              type="button"
              onClick={() => {
                if (act.id === 'group') {
                  if (projectGroups.length > 0) onOpenGroupChat(projectGroups[0].id)
                  else void handleBootstrapTeam()
                  return
                }
                onFillInput(act.prompt)
              }}
              className="text-left cursor-pointer flex flex-col gap-1"
            >
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-zinc-100">
                {act.id === 'group' ? <GitBranch size={13} className="text-cyan-400" /> : <Compass size={13} className="text-cyan-400" />}
                <span>{act.title}</span>
              </div>
              <div className="text-[11px] text-zinc-500 leading-relaxed">{act.desc}</div>
            </button>
            {act.id !== 'group' && (
              <div className="flex justify-end">
                <button
                  type="button"
                  title="立即发送该工程任务"
                  onClick={() => onDirectSend(act.prompt)}
                  className="px-2 py-0.5 rounded-md bg-cyan-500/12 hover:bg-cyan-500/22 border border-cyan-500/35 text-[10.5px] text-cyan-200 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Rocket size={10} />
                  <span>直发</span>
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
