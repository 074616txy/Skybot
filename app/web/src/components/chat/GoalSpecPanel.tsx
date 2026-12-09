import { useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  GitMerge,
  Link2,
  Lock,
  Play,
  ShieldCheck,
  Target,
  X,
  XCircle,
} from 'lucide-react'
import type {
  GoalPatchPayload,
  GoalRecord,
  GoalStage,
  GoalTaskStatus,
} from '../../types/api'

type SpecTab = 'spec' | 'tasks' | 'evidence'

const STAGES: ReadonlyArray<{ id: GoalStage; label: string }> = [
  { id: 'aligning', label: '对齐中' },
  { id: 'awaiting_confirm', label: '待确认' },
  { id: 'running', label: '执行中' },
  { id: 'needs_you', label: '需要你' },
  { id: 'reviewing', label: '待验收' },
  { id: 'done', label: '已完成' },
]

function taskStatusMeta(status: GoalTaskStatus): { label: string; cls: string } {
  switch (status) {
    case 'running':
      return { label: '执行中', cls: 'bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30' }
    case 'needs_you':
      return { label: '需要你', cls: 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/35' }
    case 'blocked':
      return { label: '被阻塞', cls: 'bg-amber-500/10 text-amber-300 border-amber-500/30' }
    case 'done':
      return { label: '已完成', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' }
    case 'failed':
      return { label: '失败', cls: 'bg-red-500/15 text-red-300 border-red-500/30' }
    default:
      return { label: '待排期', cls: 'bg-zinc-900 text-zinc-400 border-[#262626]' }
  }
}

export interface GoalSpecPanelProps {
  goal: GoalRecord
  goals: GoalRecord[]
  busy: boolean
  onSelectGoal: (goal: GoalRecord) => void
  onConfirmGoal: (goal: GoalRecord) => Promise<void>
  onPatchGoal: (goalId: string, patch: GoalPatchPayload) => Promise<void>
  onSendDecisionMessage: (replyText: string) => void
  onClose: () => void
}

export function GoalSpecPanel({
  goal,
  goals,
  busy,
  onSelectGoal,
  onConfirmGoal,
  onPatchGoal,
  onSendDecisionMessage,
  onClose,
}: GoalSpecPanelProps) {
  const [tab, setTab] = useState<SpecTab>('spec')
  const [decisionInput, setDecisionInput] = useState('')
  const [linkDraftByTask, setLinkDraftByTask] = useState<Record<string, string>>({})

  const stageIdx = Math.max(0, STAGES.findIndex(s => s.id === goal.stage))
  const doneCount = goal.tasks.filter(t => t.status === 'done').length

  function submitDecision(e: React.FormEvent) {
    e.preventDefault()
    const reply = decisionInput.trim()
    if (!reply || busy) return
    setDecisionInput('')
    void onPatchGoal(goal.id, { action: 'resume_running', decision_reply: reply }).then(() => {
      onSendDecisionMessage(`确认目标决策：${reply}`)
    })
  }

  return (
    <aside
      data-goal-spec-panel="true"
      aria-label="目标活规格面板"
      className="flex flex-col h-full bg-[#0A0A0A] text-zinc-100 select-text overflow-hidden"
    >
      {/* 顶栏 */}
      <div className="px-4 py-3 border-b border-[#262626] bg-[#111111] flex items-start justify-between gap-2 shrink-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30">
              <Target size={11} />
              目标空间
            </span>
            <span
              title="右侧规格严格只读，调整请在左侧主对话中说明，模型回复后自动同步"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] bg-[#161616] text-zinc-400 border border-[#262626]"
            >
              <Lock size={10} />
              活规格 · 只读 v{goal.spec_version}
            </span>
          </div>
          <h2 className="mt-1.5 text-[14px] font-semibold text-zinc-100 leading-snug break-words">
            {goal.title}
          </h2>
          {goals.length > 1 && (
            <select
              value={goal.id}
              onChange={e => {
                const picked = goals.find(g => g.id === e.target.value)
                if (picked) onSelectGoal(picked)
              }}
              aria-label="切换目标"
              className="mt-1.5 w-full px-2 py-1 rounded-lg bg-[#161616] border border-[#262626] text-[11.5px] text-zinc-300 focus:outline-none focus:border-[#10B981]"
            >
              {goals.map(g => (
                <option key={g.id} value={g.id}>
                  {g.title}（{STAGES.find(s => s.id === g.stage)?.label ?? g.stage}）
                </option>
              ))}
            </select>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          title="收起活规格面板"
          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#222222] transition-colors cursor-pointer shrink-0"
        >
          <X size={15} />
        </button>
      </div>

      {/* 6 阶段状态条 */}
      <div className="px-4 py-2.5 border-b border-[#262626] bg-[#0E0E0E] shrink-0">
        <div className="grid grid-cols-6 gap-1">
          {STAGES.map((st, idx) => {
            const isCurrent = st.id === goal.stage
            const isPassed = idx < stageIdx || goal.stage === 'done'
            return (
              <div key={st.id} className="flex flex-col items-center gap-1">
                <div
                  className={`h-1.5 w-full rounded-full transition-colors ${
                    isCurrent
                      ? st.id === 'needs_you'
                        ? 'bg-[#F59E0B]'
                        : 'bg-[#10B981]'
                      : isPassed
                        ? 'bg-[#10B981]/50'
                        : 'bg-[#262626]'
                  }`}
                />
                <span
                  className={`text-[10px] truncate ${
                    isCurrent
                      ? st.id === 'needs_you'
                        ? 'text-[#F59E0B] font-semibold'
                        : 'text-[#10B981] font-semibold'
                      : 'text-zinc-500'
                  }`}
                >
                  {st.label}
                </span>
              </div>
            )
          })}
        </div>
      </div>

      {/* 当前阶段动作横幅 */}
      <div className="px-4 py-3 border-b border-[#262626] shrink-0">
        {goal.stage === 'aligning' && (
          <div className="p-3 rounded-xl bg-[#161616] border border-[#262626] space-y-2">
            <div className="text-[12px] text-zinc-300">
              主对话正在对齐预期结果与验收条件，下方规格随对话自动同步（只读）。
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void onPatchGoal(goal.id, { action: 'request_confirm' })}
                className="flex-1 py-1.5 px-2.5 rounded-lg text-[12px] bg-[#0A0A0A] border border-[#262626] text-zinc-200 hover:border-zinc-500 cursor-pointer"
              >
                标记待确认
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onConfirmGoal(goal)}
                className="flex-1 py-1.5 px-2.5 rounded-lg text-[12px] font-medium bg-[#10B981] text-[#0A0A0A] hover:bg-[#34D399] cursor-pointer"
              >
                确认并启动
              </button>
            </div>
          </div>
        )}

        {goal.stage === 'awaiting_confirm' && (
          <div className="p-3 rounded-xl bg-[#10B981]/10 border border-[#10B981]/35 space-y-2">
            <div className="text-[12px] text-emerald-200 font-medium">
              规格 v{goal.spec_version} 已就绪，确认后即按任务依赖图开工。
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onConfirmGoal(goal)}
              className="w-full py-2 px-3 rounded-lg text-[12.5px] font-semibold bg-[#10B981] text-[#0A0A0A] hover:bg-[#34D399] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Play size={13} />
              确认启动（v{goal.spec_version}）
            </button>
          </div>
        )}

        {goal.stage === 'running' && (
          <div className="p-3 rounded-xl bg-[#161616] border border-[#262626] space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <span className="text-zinc-300 font-medium">执行推进中</span>
              <span className="font-mono text-[#10B981]">{doneCount}/{goal.tasks.length} 单元</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void onPatchGoal(goal.id, {
                  action: 'pause_needs_you',
                  needs_you_prompt: '涉及范围变更或不可逆操作，请拍板是否继续',
                })}
                className="flex-1 py-1.5 px-2 rounded-lg text-[11.5px] bg-[#F59E0B]/10 border border-[#F59E0B]/30 text-[#F59E0B] hover:bg-[#F59E0B]/20 cursor-pointer"
              >
                挂起需要你
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onPatchGoal(goal.id, { action: 'enter_review' })}
                className="flex-1 py-1.5 px-2 rounded-lg text-[11.5px] bg-[#10B981]/15 border border-[#10B981]/35 text-[#10B981] hover:bg-[#10B981]/25 cursor-pointer"
              >
                提交待验收
              </button>
            </div>
          </div>
        )}

        {goal.stage === 'needs_you' && (
          <div
            data-goal-blocked-banner="true"
            className="p-3 rounded-xl bg-[#F59E0B]/12 border border-[#F59E0B]/45 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#F59E0B]">
                <AlertTriangle size={14} />
                需要你拍板
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F59E0B]/20 text-[#F59E0B] font-semibold">
                阻塞 {Math.max(1, goal.blocked_total)} 个执行单元
              </span>
            </div>
            <div className="text-[12px] text-zinc-200 leading-relaxed">
              {goal.needs_you_prompt || '存在未决关键决策，确认后才能解锁后续依赖任务。'}
            </div>
            <form onSubmit={submitDecision} className="flex items-center gap-1.5">
              <input
                type="text"
                value={decisionInput}
                onChange={e => setDecisionInput(e.target.value)}
                placeholder="输入你的决定并同步左侧对话…"
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-100 focus:outline-none focus:border-[#F59E0B]"
              />
              <button
                type="submit"
                disabled={!decisionInput.trim() || busy}
                className="px-2.5 py-1.5 rounded-lg text-[12px] font-medium bg-[#F59E0B] text-[#0A0A0A] hover:opacity-90 disabled:opacity-45 cursor-pointer shrink-0"
              >
                解锁
              </button>
            </form>
          </div>
        )}

        {goal.stage === 'reviewing' && (
          <div className="p-3 rounded-xl bg-[#161616] border border-[#10B981]/35 space-y-2">
            <div className="flex items-center gap-1.5 text-[12px] text-[#10B981] font-medium">
              <ClipboardCheck size={14} />
              待验收：请下方逐条核对验收标准与产物证据
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onPatchGoal(goal.id, { action: 'complete' })}
              className="w-full py-2 px-3 rounded-lg text-[12.5px] font-semibold bg-[#10B981] text-[#0A0A0A] hover:bg-[#34D399] cursor-pointer"
            >
              全部验收通过 · 标记已完成
            </button>
          </div>
        )}

        {goal.stage === 'done' && (
          <div className="p-3 rounded-xl bg-[#10B981]/10 border border-[#10B981]/30 flex items-center gap-2 text-[12px] text-emerald-300">
            <ShieldCheck size={15} className="shrink-0" />
            <span>目标已全部验收通过并完成闭环（确认规格 v{goal.confirmed_spec_version ?? goal.spec_version}）。</span>
          </div>
        )}
      </div>

      {/* 三子视图导航 */}
      <div className="px-4 py-2 border-b border-[#262626] flex items-center gap-1 shrink-0">
        {([
          { id: 'spec', label: '活规格（只读）' },
          { id: 'tasks', label: `任务依赖 (${goal.tasks.length})` },
          { id: 'evidence', label: '验收证据' },
        ] as const).map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer ${
              tab === item.id
                ? 'bg-[#262626] text-zinc-100'
                : 'text-zinc-500 hover:text-zinc-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* 主体内容区 */}
      <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4 text-[12.5px]">
        {tab === 'spec' && (
          <div className="space-y-4">
            <div className="text-[11px] text-zinc-500">
              本面板为只读活规格；如需增改范围、目标或验收标准，请直接在左侧主对话提出，助手回复后自动刷新。
            </div>

            <section className="space-y-1">
              <h3 className="text-[11.5px] font-semibold text-zinc-400 uppercase tracking-wider">预期结果</h3>
              <div className="p-3 rounded-xl bg-[#161616] border border-[#262626] text-zinc-200 leading-relaxed whitespace-pre-wrap">
                {goal.spec.outcome || '等待主对话补充预期结果…'}
              </div>
            </section>

            <section className="space-y-1.5">
              <h3 className="text-[11.5px] font-semibold text-zinc-400 uppercase tracking-wider">验收标准</h3>
              <ul className="space-y-1.5">
                {goal.spec.acceptance_criteria.map(crit => (
                  <li
                    key={crit.id}
                    className="p-2.5 rounded-xl bg-[#161616] border border-[#262626] flex items-start gap-2"
                  >
                    {crit.status === 'verified' ? (
                      <CheckCircle2 size={14} className="text-[#10B981] shrink-0 mt-0.5" />
                    ) : crit.status === 'failed' ? (
                      <XCircle size={14} className="text-red-400 shrink-0 mt-0.5" />
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-zinc-600 shrink-0 mt-1.5" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-zinc-200">{crit.text}</div>
                      {crit.evidence && (
                        <div className="text-[11px] text-emerald-400 mt-0.5">依据：{crit.evidence}</div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <section className="space-y-1">
              <h3 className="text-[11.5px] font-semibold text-zinc-400 uppercase tracking-wider">范围边界</h3>
              <ul className="p-2.5 rounded-xl bg-[#161616] border border-[#262626] space-y-1 text-zinc-300">
                {goal.spec.scope.map((item, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <span className="text-[#10B981]">•</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="space-y-1">
              <h3 className="text-[11.5px] font-semibold text-zinc-400 uppercase tracking-wider">不包含事项</h3>
              <ul className="p-2.5 rounded-xl bg-[#161616] border border-[#262626] space-y-1 text-zinc-400">
                {goal.spec.out_of_scope.map((item, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <span className="text-zinc-600">✕</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>

            {goal.spec.decisions.length > 0 && (
              <section className="space-y-1">
                <h3 className="text-[11.5px] font-semibold text-zinc-400 uppercase tracking-wider">关键决策与假设</h3>
                <ul className="p-2.5 rounded-xl bg-[#161616] border border-[#262626] space-y-1 text-zinc-300">
                  {goal.spec.decisions.map((item, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <span className="text-[#10B981]">✓</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {goal.spec.open_questions.length > 0 && (
              <section className="space-y-1">
                <h3 className="text-[11.5px] font-semibold text-[#F59E0B] uppercase tracking-wider">未决问题</h3>
                <ul className="p-2.5 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 space-y-1 text-amber-200">
                  {goal.spec.open_questions.map((item, i) => (
                    <li key={i}>• {item}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {tab === 'tasks' && (
          <div className="space-y-2.5">
            {goal.tasks.map(task => {
              const st = taskStatusMeta(task.status)
              return (
                <div
                  key={task.id}
                  data-goal-task-id={task.id}
                  className="p-3 rounded-xl bg-[#161616] border border-[#262626] space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-[11px] text-zinc-500">{task.id}</span>
                        <span className={`text-[10.5px] px-1.5 py-0.5 rounded-full border ${st.cls}`}>
                          {st.label}
                        </span>
                        {task.is_critical && (
                          <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/30">
                            关键路径
                          </span>
                        )}
                        {task.blocked_count > 0 && (
                          <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/35">
                            阻塞 {task.blocked_count} 单元
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-zinc-200 font-medium">{task.title}</div>
                    </div>
                  </div>

                  {task.depends_on.length > 0 && (
                    <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                      <GitMerge size={12} />
                      <span>前置依赖：{task.depends_on.join(', ')}</span>
                    </div>
                  )}

                  {task.blocking_reason && (
                    <div className="text-[11.5px] text-amber-300 bg-[#F59E0B]/10 border border-[#F59E0B]/25 rounded-lg px-2 py-1">
                      阻塞原因：{task.blocking_reason}
                    </div>
                  )}

                  {goal.stage !== 'done' && (
                    <div className="flex items-center gap-1.5 pt-1">
                      {task.status !== 'done' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onPatchGoal(goal.id, {
                            task_id: task.id,
                            task_status: 'done',
                            verification_result: '人工/主对话验证通过',
                          })}
                          className="px-2 py-1 rounded-md text-[11px] bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30 hover:bg-[#10B981]/25 cursor-pointer"
                        >
                          完成
                        </button>
                      )}
                      {task.status !== 'needs_you' && task.status !== 'done' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onPatchGoal(goal.id, {
                            action: 'pause_needs_you',
                            task_id: task.id,
                            needs_you_prompt: `任务「${task.title}」遇到边界选择，等待你确认`,
                          })}
                          className="px-2 py-1 rounded-md text-[11px] bg-[#F59E0B]/10 text-[#F59E0B] border border-[#F59E0B]/30 hover:bg-[#F59E0B]/20 cursor-pointer"
                        >
                          标为阻塞
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {tab === 'evidence' && (
          <div className="space-y-4">
            <section className="space-y-2">
              <h3 className="text-[11.5px] font-semibold text-zinc-400 uppercase tracking-wider">逐条核对验收标准</h3>
              {goal.spec.acceptance_criteria.map(crit => (
                <div
                  key={crit.id}
                  className="p-3 rounded-xl bg-[#161616] border border-[#262626] space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-zinc-200">{crit.text}</span>
                    <span className={`text-[10.5px] px-1.5 py-0.5 rounded-full shrink-0 border ${
                      crit.status === 'verified'
                        ? 'bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30'
                        : crit.status === 'failed'
                          ? 'bg-red-500/15 text-red-300 border-red-500/30'
                          : 'bg-zinc-900 text-zinc-400 border-[#262626]'
                    }`}>
                      {crit.status === 'verified' ? '已通过' : crit.status === 'failed' ? '未通过' : '待核对'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onPatchGoal(goal.id, {
                        criterion_id: crit.id,
                        criterion_status: 'verified',
                        criterion_evidence: '已人工核验通过',
                      })}
                      className="px-2 py-1 rounded-md text-[11px] bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30 hover:bg-[#10B981]/25 cursor-pointer"
                    >
                      核验通过
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onPatchGoal(goal.id, {
                        criterion_id: crit.id,
                        criterion_status: 'failed',
                      })}
                      className="px-2 py-1 rounded-md text-[11px] bg-red-500/10 text-red-300 border border-red-500/25 hover:bg-red-500/20 cursor-pointer"
                    >
                      未通过
                    </button>
                  </div>
                </div>
              ))}
            </section>

            <section className="space-y-2">
              <h3 className="text-[11.5px] font-semibold text-zinc-400 uppercase tracking-wider">任务产物与验证记录</h3>
              {goal.tasks.map(task => (
                <div
                  key={task.id}
                  className="p-3 rounded-xl bg-[#161616] border border-[#262626] space-y-2"
                >
                  <div className="text-zinc-200 font-medium">{task.id} · {task.title}</div>
                  {task.verification_result && (
                    <div className="text-[11.5px] text-emerald-300">验证结果：{task.verification_result}</div>
                  )}
                  {task.evidence && (
                    <div className="text-[11.5px] text-zinc-400 whitespace-pre-wrap">记录：{task.evidence}</div>
                  )}
                  {task.artifact_links.length > 0 && (
                    <div className="space-y-1">
                      {task.artifact_links.map((link, i) => (
                        <div key={i} className="flex items-center gap-1.5 text-[11px] font-mono text-[#10B981] break-all">
                          <Link2 size={11} className="shrink-0" />
                          <span>{link}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {goal.stage !== 'done' && (
                    <div className="flex items-center gap-1.5 pt-1">
                      <input
                        type="text"
                        value={linkDraftByTask[task.id] ?? ''}
                        onChange={e => setLinkDraftByTask(s => ({ ...s, [task.id]: e.target.value }))}
                        placeholder="附加产物路径或测试命令结果…"
                        className="flex-1 px-2 py-1 rounded-md bg-[#0A0A0A] border border-[#262626] text-[11px] text-zinc-200 focus:outline-none focus:border-[#10B981]"
                      />
                      <button
                        type="button"
                        disabled={!(linkDraftByTask[task.id] ?? '').trim() || busy}
                        onClick={() => {
                          const val = (linkDraftByTask[task.id] ?? '').trim()
                          if (!val) return
                          setLinkDraftByTask(s => ({ ...s, [task.id]: '' }))
                          void onPatchGoal(goal.id, { task_id: task.id, artifact_link: val })
                        }}
                        className="px-2 py-1 rounded-md text-[11px] bg-[#262626] text-zinc-200 hover:bg-zinc-700 disabled:opacity-45 cursor-pointer shrink-0"
                      >
                        挂载证据
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </section>
          </div>
        )}
      </div>
    </aside>
  )
}
