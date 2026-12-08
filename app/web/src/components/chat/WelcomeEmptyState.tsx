import { useEffect, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  CornerDownLeft,
  FolderKanban,
  Inbox,
  Library,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react'
import { fetchModelRecommendations } from '../../api/skybotApi'
import type {
  BotRecord,
  LocalAgentItem,
  ModelItem,
  ModelRecommendationResponse,
  ProjectRecord,
  QuotaChannel,
  RecommendedModelItem,
  SessionChannelOverride,
  SessionSummary,
} from '../../types/api'
import { DotAvatar } from './StatusIsland'
import type { TeamBot } from './chatData'

type HomeCategoryId = 'coding' | 'docs' | 'design' | 'analysis'

interface QuickTaskCard {
  id: string
  title: string
  desc: string
  prompt: string
}

const HOME_CATEGORIES: Array<{
  id: HomeCategoryId
  label: string
  cards: QuickTaskCard[]
}> = [
  {
    id: 'coding',
    label: '写代码',
    cards: [
      {
        id: 'code-feature',
        title: '实现或重构一个功能模块',
        desc: '先对齐目录结构与边界，再分步改代码并补充测试',
        prompt: '请先阅读当前相关的代码与目录结构，说明改造方案后再帮我实现：',
      },
      {
        id: 'code-debug',
        title: '定位报错并排查根因',
        desc: '结合堆栈与最近改动快速定位原因，给出最小修复方案',
        prompt: '帮我排查下面这个问题，先定位根因再给出最小可控的修复方案：',
      },
      {
        id: 'code-review',
        title: '代码自查与安全审计',
        desc: '检查逻辑漏洞、异常兜底与密钥/边界安全红线',
        prompt: '请帮我做一次代码审校，重点关注边界条件、异常处理和敏感信息安全：',
      },
    ],
  },
  {
    id: 'docs',
    label: '方案文档',
    cards: [
      {
        id: 'doc-spec',
        title: '整理技术方案 / 交接单',
        desc: '沉淀目标、模块边界、接口契约与分阶段验收标准',
        prompt: '请帮我整理一份结构清晰的技术实现方案，包含目标、接口约定与验收标准：',
      },
      {
        id: 'doc-plan',
        title: '拆解阶段里程碑与排期',
        desc: '按 P0 / P1 / P2 拆出可独立验证的小步交付清单',
        prompt: '请帮我把这个需求按小步快跑拆解成可执行阶段与验收标准：',
      },
      {
        id: 'doc-summary',
        title: '提炼纪要与待办清单',
        desc: '从长讨论或零散笔记中梳理结论、分歧与下一步行动',
        prompt: '请帮我把下面这些内容整理成结论摘要与可执行待办清单：',
      },
    ],
  },
  {
    id: 'design',
    label: '做设计',
    cards: [
      {
        id: 'design-ui',
        title: '规划页面结构与交互流',
        desc: '贴合暗黑极客风，定义层级、态变化与空态/异常兜底',
        prompt: '请先阅读现有前端组件与色板规范，为下面这个页面设计信息层级与交互流：',
      },
      {
        id: 'design-copy',
        title: '打磨界面文案与大白话提示',
        desc: '把技术术语改写成用户一眼看懂的自然中文引导',
        prompt: '请帮我优化这组界面的中文提示文案，做到简明直白、不暴露内部术语：',
      },
      {
        id: 'design-audit',
        title: '界面视觉与可用性巡检',
        desc: '对照真实代码核对尺寸、对比度、状态反馈与防误触细节',
        prompt: '请帮我检查这个界面的交互与视觉细节，找出容易误触或不清晰的地方：',
      },
    ],
  },
  {
    id: 'analysis',
    label: '分析数据',
    cards: [
      {
        id: 'ana-tradeoff',
        title: '多方案对比与架构权衡',
        desc: '对比实现成本、可扩展性与迁移风险，给出明确建议',
        prompt: '请帮我从复杂度、风险与演进成本三个维度对比下面几个方案：',
      },
      {
        id: 'ana-log',
        title: '解读用量账本与耗时日志',
        desc: '定位高频失败模型、慢请求瓶颈或异常调用来源',
        prompt: '请帮我分析这份运行日志/用量记录中的异常模式与耗时瓶颈：',
      },
      {
        id: 'ana-contract',
        title: '梳理数据模型与字段契约',
        desc: '对齐前后端字段命名、默认值、空值兜底与兼容策略',
        prompt: '请帮我核对以下模块的数据结构与前后端字段契约是否完全一致：',
      },
    ],
  },
]

function buildProjectCards(project: ProjectRecord): QuickTaskCard[] {
  const workspaceHint = project.workspace_path
    ? `项目目录 ${project.workspace_path}`
    : `项目「${project.name}」`
  return [
    {
      id: 'proj-structure',
      title: '梳理当前项目目录结构',
      desc: project.workspace_path ? '扫读目录模块划分、技术栈与关键入口文件' : '先确认项目目录范围与职责边界',
      prompt: `请先梳理${workspaceHint}的目录结构、核心模块划分与主要入口文件，用简洁中文总结给我。`,
    },
    {
      id: 'proj-changes',
      title: '排查最近改动与待办',
      desc: '查看近期提交、未提交变更与收件箱遗留阻塞项',
      prompt: `请检查${workspaceHint}的近期改动、当前未完成事项或潜在风险点，列出优先级建议。`,
    },
    {
      id: 'proj-flow',
      title: '梳理核心链路与接口契约',
      desc: '对照真实代码读清数据流、关键路由与状态管理边界',
      prompt: `请结合${workspaceHint}的真实代码，帮我梳理当前核心功能链路与前后端接口契约。`,
    },
    {
      id: 'proj-verify',
      title: '检查测试与安全红线',
      desc: '核对测试覆盖情况，排查敏感文件与环境变量隐患',
      prompt: `请检查${workspaceHint}的现有测试脚本与安全红线（如 .gitignore、密钥隔离、异常兜底），给出验证建议。`,
    },
  ]
}

export interface WelcomeEmptyStateProps {
  bot: TeamBot
  botRecord?: BotRecord
  activeProject?: ProjectRecord
  teamCount: number
  liveModels: ModelItem[]
  globalApiModels: ModelItem[]
  localAgents: LocalAgentItem[]
  defaultCliAgent?: string | null
  selectedModel: string | null
  sessionOverride?: SessionChannelOverride
  sessions: SessionSummary[]
  inboxBadgeCount: number
  running: boolean
  onOpenModelSettings: () => void
  onOpenBot: (botId: string) => void
  onAdoptRecommendation: (rec: RecommendedModelItem, role: string, shownModels: string[]) => void
  onFillInput: (prompt: string) => void
  onDirectSend: (prompt: string) => void
  onOpenInbox: () => void
  onOpenKnowledge: () => void
  onOpenAutomations: () => void
  onSelectSession: (session: SessionSummary) => void
}

export function WelcomeEmptyState({
  bot,
  botRecord,
  activeProject,
  teamCount,
  liveModels,
  globalApiModels,
  localAgents,
  defaultCliAgent,
  selectedModel,
  sessionOverride,
  sessions,
  inboxBadgeCount,
  running,
  onOpenModelSettings,
  onOpenBot,
  onAdoptRecommendation,
  onFillInput,
  onDirectSend,
  onOpenInbox,
  onOpenKnowledge,
  onOpenAutomations,
  onSelectSession,
}: WelcomeEmptyStateProps) {
  const [activeCat, setActiveCat] = useState<HomeCategoryId>('coding')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [recData, setRecData] = useState<ModelRecommendationResponse | null>(null)
  const [recError, setRecError] = useState(false)
  const [justAdoptedId, setJustAdoptedId] = useState<string | null>(null)

  // 计算当前会话实际生效通道与模型（与 ChatComposer 保持完全一致）
  const botCliAgent = botRecord?.cli_agent ?? null
  const botDefaultChannel: QuotaChannel = botCliAgent ? 'local_cli' : 'api'
  const effectiveChannel: QuotaChannel = sessionOverride?.channel ?? botDefaultChannel
  const readyCliAgents = localAgents.filter(a => a.installed && a.enabled && a.chat_supported)
  const effectiveCliId = (
    sessionOverride?.cliAgent
    || botCliAgent
    || (defaultCliAgent && readyCliAgents.some(a => a.id === defaultCliAgent) ? defaultCliAgent : readyCliAgents[0]?.id)
    || ''
  )
  const effectiveCliName = readyCliAgents.find(a => a.id === effectiveCliId)?.name ?? (effectiveCliId || '本地 CLI')

  const modelsPool: ModelItem[] = (() => {
    if (effectiveChannel === 'local_cli') {
      const matched = readyCliAgents.find(a => a.id === effectiveCliId)
      if (matched?.models?.length) return matched.models
      return botCliAgent === effectiveCliId ? liveModels : []
    }
    if (sessionOverride?.channel === 'api') {
      if (globalApiModels.length > 0) return globalApiModels
      return botCliAgent ? [] : liveModels
    }
    return liveModels
  })()

  const activeModelId = sessionOverride?.channel
    ? (sessionOverride.modelId ?? null)
    : (sessionOverride?.modelId ?? selectedModel)
  const currentModelLabel = modelsPool.find(m => m.id === activeModelId)?.label
    ?? (activeModelId || modelsPool[0]?.label || (effectiveChannel === 'local_cli' ? effectiveCliName : 'Auto'))
  const hasSessionOverride = Boolean(
    sessionOverride?.channel
    || sessionOverride?.cliAgent
    || (sessionOverride?.modelId !== undefined && sessionOverride?.modelId !== null)
    || (sessionOverride?.reasoningEffort !== undefined && sessionOverride?.reasoningEffort !== null),
  )
  const channelLabel = effectiveChannel === 'local_cli'
    ? `本机订阅 · ${effectiveCliName}`
    : 'API 按量通道'

  // 拉取 P0-2 模型推荐（异常时静默隐藏推荐条，绝不阻塞输入）
  useEffect(() => {
    let active = true
    setRecError(false)
    void fetchModelRecommendations({ role: 'auto', bot_id: bot.id, limit: 2 })
      .then(data => {
        if (!active) return
        setRecData(data)
      })
      .catch(() => {
        if (!active) return
        setRecError(true)
        setRecData(null)
      })
    return () => { active = false }
  }, [bot.id])

  useEffect(() => {
    if (!justAdoptedId) return
    const timer = window.setTimeout(() => setJustAdoptedId(null), 2000)
    return () => window.clearTimeout(timer)
  }, [justAdoptedId])

  const tagline = (botRecord?.tagline ?? '').trim() || (
    bot.isLeader
      ? '先聊清需求再判断是否派活，复杂任务可按需拆给专职助手推进。'
      : `${bot.role}，专注处理你交给我的任务，也随时可切回主脑统一调度。`
  )

  const topRecs = !recError && recData && !recData.fallback_mode ? recData.recommended : []
  const primaryRec = topRecs[0]
  const secondaryRec = topRecs[1]
  const fallbackAvailable = !recError && recData?.fallback_mode ? recData.available_only : []
  const shownModelIds = topRecs.map(r => r.model_id)

  function isSameAsActive(rec: RecommendedModelItem): boolean {
    if (rec.channel !== effectiveChannel) return false
    if (rec.channel === 'local_cli' && rec.agent_id && effectiveCliId && rec.agent_id !== effectiveCliId) return false
    return activeModelId === rec.model_id
  }

  function handleAdopt(rec: RecommendedModelItem) {
    if (!recData) return
    setJustAdoptedId(rec.model_id)
    onAdoptRecommendation(rec, recData.role, shownModelIds)
  }

  const projectCards = activeProject ? buildProjectCards(activeProject) : []
  const currentHomeCat = HOME_CATEGORIES.find(c => c.id === activeCat) ?? HOME_CATEGORIES[0]
  const visibleCards = activeProject ? projectCards : currentHomeCat.cards

  const scopedSessions = sessions.filter(s =>
    s.bot_id === bot.id && (activeProject ? s.project_id === activeProject.id : !s.project_id),
  )
  const recentSessions = (
    scopedSessions.length > 0
      ? scopedSessions
      : sessions.filter(s => s.bot_id === bot.id).length > 0
        ? sessions.filter(s => s.bot_id === bot.id)
        : sessions
  ).slice(0, 5)

  return (
    <div
      data-welcome-empty="true"
      className="w-full max-w-[780px] mx-auto pt-4 sm:pt-8 pb-4 flex flex-col gap-3.5"
    >
      {/* Layer 1: 一句话定位 */}
      <div data-welcome-layer="identity" className="flex flex-col items-center text-center gap-2.5 pb-1">
        <div className="flex items-center gap-3">
          <DotAvatar color={bot.color} size={44} />
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-[20px] font-semibold tracking-tight text-zinc-100">
              我是 {bot.name}
            </h1>
            <span
              className={`text-[11px] px-2 py-0.5 rounded-full border ${
                bot.isLeader
                  ? 'bg-[#F59E0B]/12 border-[#F59E0B]/35 text-[#F59E0B]'
                  : 'bg-[#161616] border-[#262626] text-zinc-400'
              }`}
            >
              {bot.isLeader ? '总控主脑' : bot.role}
            </span>
          </div>
        </div>
        <p className="text-[13px] text-zinc-400 max-w-[560px] leading-relaxed">
          {tagline}
        </p>
        {activeProject && (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#161616] border border-[#262626] text-[11px] text-zinc-400">
            <FolderKanban size={12} className="text-[#10B981] shrink-0" />
            <span>当前位于项目「{activeProject.name}」专属对话空间，与个人主聊天隔离</span>
          </div>
        )}
      </div>

      {/* Layer 2: 状态与推荐胶囊卡 */}
      <div
        data-welcome-layer="status-card"
        className="rounded-2xl bg-[#161616] border border-[#262626] overflow-hidden"
      >
        {/* Row 1: 当前生效模型 & 额度通道 */}
        <div className="px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5 flex-wrap min-w-0 text-[12.5px]">
            <span className="text-zinc-500">在使用：</span>
            <span className="font-medium text-zinc-100 truncate max-w-[220px]" title={currentModelLabel}>
              {currentModelLabel}
            </span>
            <span className="text-zinc-700">|</span>
            <span className="text-zinc-500">额度：</span>
            <span className="inline-flex items-center gap-1.5 text-zinc-200">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  effectiveChannel === 'local_cli' ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
                }`}
              />
              <span>{channelLabel}</span>
            </span>
            {hasSessionOverride && (
              <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#10B981]/12 border border-[#10B981]/30 text-[#10B981]">
                本会话覆盖
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenModelSettings}
            className="inline-flex items-center gap-1 text-[12px] text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer shrink-0"
          >
            <span>改设置</span>
            <ChevronRight size={13} />
          </button>
        </div>

        {/* Row 2: 模型推荐条（异常时隐藏，fallback_mode 只列可选不硬推） */}
        {primaryRec ? (
          <div
            data-welcome-recommend-row="true"
            className="px-4 py-2.5 border-t border-[#222226] bg-[#121215]/80 flex items-center justify-between gap-3 flex-wrap"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap text-[12px]">
              <Sparkles size={13} className="text-[#10B981] shrink-0" />
              <span className="text-zinc-400 shrink-0">推荐：</span>
              <span className="font-medium text-zinc-100 shrink-0">{primaryRec.display_name}</span>
              <span className="text-zinc-600 shrink-0">·</span>
              <span className="text-zinc-400 truncate max-w-[360px]" title={primaryRec.reason}>
                {primaryRec.reason}
              </span>
              {secondaryRec && (
                <button
                  type="button"
                  onClick={() => handleAdopt(secondaryRec)}
                  title={`备用推荐：${secondaryRec.display_name}（${secondaryRec.reason}）`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#161616] border border-[#262626] hover:border-zinc-500 text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                >
                  <span>备选：{secondaryRec.display_name}</span>
                </button>
              )}
            </div>
            {isSameAsActive(primaryRec) || justAdoptedId === primaryRec.model_id ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#10B981]/12 border border-[#10B981]/30 text-[11.5px] text-[#10B981] shrink-0">
                <Check size={12} />
                <span>{justAdoptedId === primaryRec.model_id ? '已采用' : '已在使用'}</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => handleAdopt(primaryRec)}
                className="px-2.5 py-1 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/35 text-[11.5px] font-medium text-[#10B981] transition-colors cursor-pointer shrink-0"
              >
                采用
              </button>
            )}
          </div>
        ) : fallbackAvailable.length > 0 ? (
          <div className="px-4 py-2 border-t border-[#222226] bg-[#121215]/70 flex items-center justify-between gap-2 text-[11.5px] text-zinc-500 flex-wrap">
            <span>
              当前暂无高把握推荐 · 可选：{fallbackAvailable.slice(0, 2).map(item => item.display_name).join('、')}
            </span>
          </div>
        ) : null}
      </div>

      {/* Layer 3: 单责防重承诺条 */}
      <div
        data-welcome-layer="single-owner-promise"
        className="rounded-xl bg-[#10B981]/[0.05] border border-[#10B981]/20 px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap"
      >
        <div className="flex items-center gap-2 text-[12px] text-zinc-300">
          <ShieldCheck size={14} className="text-[#10B981] shrink-0" />
          <span>一件事只交给一个助手，不会多花额度</span>
          {teamCount > 0 && (
            <span className="text-zinc-500 text-[11.5px]">· 当前 {teamCount} 位助手待命</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => onOpenBot(bot.id)}
          className="inline-flex items-center gap-1 text-[12px] text-[#10B981] hover:text-[#34D399] transition-colors cursor-pointer shrink-0"
        >
          <span>认识助手</span>
          <ChevronRight size={13} />
        </button>
      </div>

      {/* Layer 4: 场景化快捷入口（点击默认填入输入框，显式「发送」小按钮一键直发） */}
      <div data-welcome-layer="quick-tasks" className="flex flex-col gap-2.5 pt-1">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          {activeProject ? (
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-medium text-zinc-200">
                项目感知任务 · {activeProject.name}
              </span>
              <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[#161616] border border-[#262626] text-zinc-400">
                {activeProject.workspace_path ? '已绑定本地工作区' : '纯聊天空间'}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#161616] border border-[#262626]">
              {HOME_CATEGORIES.map(cat => {
                const selected = cat.id === currentHomeCat.id
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setActiveCat(cat.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#222226] text-zinc-100 border border-[#323238]'
                        : 'text-zinc-500 hover:text-zinc-300 border border-transparent'
                    }`}
                  >
                    {cat.label}
                  </button>
                )
              })}
            </div>
          )}
          <span className="text-[11px] text-zinc-500">
            点击卡片仅填入输入框，发出才开始消耗额度
          </span>
        </div>

        <div
          className={`grid gap-2.5 ${
            activeProject ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-3'
          }`}
        >
          {visibleCards.map(card => (
            <div
              key={card.id}
              data-quick-card={card.id}
              className="group rounded-xl bg-[#161616] border border-[#262626] hover:border-[#10B981]/45 transition-colors p-3 flex flex-col justify-between gap-2.5"
            >
              <button
                type="button"
                onClick={() => onFillInput(card.prompt)}
                className="text-left flex-1 flex flex-col gap-1 cursor-pointer"
              >
                <span className="text-[12.5px] font-medium text-zinc-200 group-hover:text-zinc-50 transition-colors">
                  {card.title}
                </span>
                <span className="text-[11.5px] text-zinc-500 leading-relaxed line-clamp-2">
                  {card.desc}
                </span>
              </button>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#222226]">
                <span className="text-[10.5px] text-zinc-600 group-hover:text-zinc-400 transition-colors">
                  点击填入
                </span>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => onDirectSend(card.prompt)}
                  title="不经修改直接发送"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0A0A0A] border border-[#262626] hover:border-[#10B981]/60 hover:text-[#10B981] text-[11px] text-zinc-400 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <CornerDownLeft size={10.5} />
                  <span>发送</span>
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* 底部落点导航 */}
        <div
          data-welcome-layer="bottom-nav"
          className="pt-1 flex items-center justify-center gap-2 flex-wrap"
        >
          <button
            type="button"
            onClick={onOpenInbox}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#161616] border border-[#262626] hover:border-zinc-500 text-[12px] text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <Inbox size={13} className="text-[#F59E0B]" />
            <span>收件箱</span>
            {inboxBadgeCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[#F59E0B]/15 text-[#F59E0B] text-[10.5px] font-medium">
                {inboxBadgeCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={onOpenKnowledge}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#161616] border border-[#262626] hover:border-zinc-500 text-[12px] text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <Library size={13} className="text-[#10B981]" />
            <span>知识库</span>
          </button>
          <button
            type="button"
            onClick={onOpenAutomations}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#161616] border border-[#262626] hover:border-zinc-500 text-[12px] text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <Zap size={13} className="text-zinc-400" />
            <span>自动化</span>
          </button>
          <button
            type="button"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen(v => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[12px] transition-colors cursor-pointer ${
              historyOpen
                ? 'bg-[#1f1f24] border-[#10B981]/45 text-zinc-100'
                : 'bg-[#161616] border-[#262626] hover:border-zinc-500 text-zinc-300 hover:text-zinc-100'
            }`}
          >
            <Clock size={13} className="text-zinc-400" />
            <span>历史会话</span>
            {recentSessions.length > 0 && (
              <span className="text-[11px] text-zinc-500">({recentSessions.length})</span>
            )}
            <ChevronDown
              size={12}
              className={`text-zinc-500 transition-transform duration-150 ${historyOpen ? 'rotate-180' : ''}`}
            />
          </button>
        </div>

        {historyOpen && (
          <div
            data-welcome-history-panel="true"
            className="rounded-xl bg-[#161616] border border-[#262626] p-2.5 flex flex-col gap-1"
          >
            <div className="px-2 py-0.5 text-[11px] text-zinc-500 flex items-center justify-between">
              <span>最近会话</span>
              <span>点击直接切换继续对话</span>
            </div>
            {recentSessions.length === 0 ? (
              <div className="px-2 py-2 text-[12px] text-zinc-500">
                暂无历史会话，发出第一条消息后会自动保存。
              </div>
            ) : (
              recentSessions.map(item => (
                <button
                  key={item.session_id}
                  type="button"
                  onClick={() => {
                    setHistoryOpen(false)
                    onSelectSession(item)
                  }}
                  className="flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg hover:bg-[#1f1f24] text-left transition-colors cursor-pointer"
                >
                  <span className="text-[12px] text-zinc-200 truncate">{item.title || item.session_id}</span>
                  <span className="text-[11px] text-zinc-500 shrink-0">{item.message_count} 条消息</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  )
}
