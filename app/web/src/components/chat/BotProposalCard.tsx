import { useState } from 'react'
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronDown,
  MessageSquareQuote,
  Sparkles,
  Users,
  X,
} from 'lucide-react'
import type { BotProposalCreatedBot, BotProposalItem, BotProposalPayload } from '../../types/api'
import { DotAvatar } from './StatusIsland'

function formatChannelLabel(item: {
  recommended_channel?: string
  recommended_cli_agent?: string | null
  recommended_model?: string | null
}): string {
  const ch = item.recommended_channel === 'api' ? 'API 按量' : '本机订阅'
  const agentPart = item.recommended_channel !== 'api' && item.recommended_cli_agent
    ? ` (${item.recommended_cli_agent})`
    : ''
  const modelPart = item.recommended_model ? ` · ${item.recommended_model}` : ''
  return `${ch}${agentPart}${modelPart}`
}

export function BotProposalCard({
  proposal,
  resolving,
  onConfirm,
  onReject,
  onCustomReply,
  onJumpToBot,
  onOpenInboxItem,
}: {
  proposal: BotProposalPayload
  resolving?: boolean
  onConfirm: (proposalId: string, selectedItemIds?: string[]) => void
  onReject: (proposalId: string) => void
  onCustomReply: (quoteText: string) => void
  onJumpToBot: (botId: string, sessionId?: string | null) => void
  onOpenInboxItem?: (itemId: string) => void
}) {
  const items: BotProposalItem[] = proposal.items?.length
    ? proposal.items
    : [{
        item_id: 'item-1',
        bot_id: proposal.bot_id ?? null,
        bot_name: proposal.bot_name,
        role: proposal.role,
        tagline: proposal.tagline,
        schedule_hint: proposal.schedule_hint ?? null,
        target_scope: proposal.target_scope,
        reason: proposal.reason,
        recommended_channel: proposal.recommended_channel,
        recommended_cli_agent: proposal.recommended_cli_agent ?? null,
        recommended_provider: proposal.recommended_provider,
        recommended_model: proposal.recommended_model ?? null,
        recommend_reason: proposal.recommend_reason ?? null,
        theme_color: '#10B981',
        permission_mode: 'accept_edits',
        soul_draft: proposal.soul_draft,
        initial_task: proposal.initial_task ?? null,
        selected: true,
      }]

  const isBatch = proposal.is_batch || items.length > 1
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    items.filter(it => it.selected !== false).map(it => it.item_id),
  )
  const [soulExpanded, setSoulExpanded] = useState(false)

  const status = proposal.status ?? 'pending'
  const borderClass =
    status === 'pending'
      ? 'border-[#F59E0B]/45'
      : status === 'created'
        ? 'border-[#10B981]/45'
        : 'border-[#262626]'

  function toggleItem(itemId: string) {
    if (status !== 'pending' || resolving) return
    setSelectedIds(prev =>
      prev.includes(itemId) ? prev.filter(id => id !== itemId) : [...prev, itemId],
    )
  }

  function handleCustomSay() {
    const names = items.map(it => it.bot_name).join('、')
    onCustomReply(`关于建助手提案「${proposal.title}」（${names}），我想调整一下：`)
  }

  const singleLead = items[0]
  const createdList: BotProposalCreatedBot[] = proposal.created_bots ?? []

  return (
    <div
      data-bot-proposal-card={proposal.proposal_id}
      data-proposal-status={status}
      className={`max-w-[600px] w-full rounded-2xl bg-[#161616] border ${borderClass} p-4 flex flex-col gap-3 shadow-xl`}
    >
      {/* 顶部标题栏 + 状态胶囊 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[#0A0A0A] border border-[#262626] flex items-center justify-center text-[#10B981] shrink-0">
            {isBatch ? <Users size={14} /> : <Sparkles size={14} />}
          </div>
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold text-zinc-100 truncate">
              {proposal.title}
            </div>
            {isBatch && (
              <div className="text-[11px] text-zinc-500">
                可勾选需要创建的协作助手（已选 {selectedIds.length} / {items.length}）
              </div>
            )}
          </div>
        </div>

        <span
          className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium shrink-0 border ${
            status === 'pending'
              ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]'
              : status === 'created'
                ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
                : 'bg-zinc-800/80 border-[#262626] text-zinc-400'
          }`}
        >
          {status === 'pending' ? '待你确认' : status === 'created' ? '已创建' : '已取消'}
        </span>
      </div>

      {/* 单个提案 KV 摘要表 vs 批量勾选列表 */}
      {!isBatch ? (
        <div className="rounded-xl bg-[#101013] border border-[#242429] divide-y divide-[#202026] text-[12px]">
          <div className="px-3 py-2 flex items-start gap-3">
            <span className="w-20 shrink-0 text-zinc-500">名字</span>
            <span className="text-zinc-100 font-medium">{singleLead.bot_name}</span>
          </div>
          <div className="px-3 py-2 flex items-start gap-3">
            <span className="w-20 shrink-0 text-zinc-500">负责</span>
            <span className="text-zinc-200">
              {singleLead.role}
              {singleLead.tagline ? ` · ${singleLead.tagline}` : ''}
            </span>
          </div>
          {singleLead.schedule_hint && (
            <div className="px-3 py-2 flex items-start gap-3">
              <span className="w-20 shrink-0 text-zinc-500">触发时机</span>
              <span className="text-zinc-300">{singleLead.schedule_hint}</span>
            </div>
          )}
          <div className="px-3 py-2 flex items-start gap-3">
            <span className="w-20 shrink-0 text-zinc-500">作用域</span>
            <span className="text-zinc-300">{singleLead.target_scope || '当前工作空间'}</span>
          </div>
          <div className="px-3 py-2 flex items-start gap-3">
            <span className="w-20 shrink-0 text-zinc-500">为什么加它</span>
            <span className="text-zinc-300 leading-relaxed">
              {singleLead.reason || proposal.reason || '按专职职责长期跟进，避免主聊天上下文混杂。'}
            </span>
          </div>
          <div className="px-3 py-2 flex items-start gap-3">
            <span className="w-20 shrink-0 text-zinc-500">推荐通道与模型</span>
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-[#10B981] font-medium">
                {formatChannelLabel(singleLead)}
              </span>
              {singleLead.recommend_reason && (
                <span className="text-[11px] text-zinc-500">{singleLead.recommend_reason}</span>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {items.map(it => {
            const checked = selectedIds.includes(it.item_id)
            return (
              <div
                key={it.item_id}
                onClick={() => toggleItem(it.item_id)}
                role={status === 'pending' ? 'checkbox' : undefined}
                aria-checked={status === 'pending' ? checked : undefined}
                tabIndex={status === 'pending' ? 0 : undefined}
                onKeyDown={e => {
                  if (status === 'pending' && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault()
                    toggleItem(it.item_id)
                  }
                }}
                className={`rounded-xl bg-[#101013] border p-3 flex items-start gap-2.5 transition-colors ${
                  status === 'pending' ? 'cursor-pointer' : ''
                } ${
                  checked ? 'border-[#10B981]/40' : 'border-[#242429] opacity-65'
                }`}
              >
                <div
                  className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                    checked
                      ? 'bg-[#10B981] border-[#10B981] text-[#0A0A0A]'
                      : 'bg-[#0A0A0A] border-zinc-600'
                  }`}
                >
                  {checked && <Check size={11} strokeWidth={2.5} />}
                </div>
                <DotAvatar color={it.theme_color || '#10B981'} size={20} />
                <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[12.5px] font-medium text-zinc-100">{it.bot_name}</span>
                    <span className="text-[11px] px-1.5 py-0.2 rounded bg-[#161616] border border-[#262626] text-zinc-400">
                      {it.role}
                    </span>
                    <span className="text-[11px] text-[#10B981] ml-auto">
                      {formatChannelLabel(it)}
                    </span>
                  </div>
                  {(it.tagline || it.reason) && (
                    <div className="text-[11.5px] text-zinc-400 leading-relaxed">
                      {it.tagline || it.reason}
                    </div>
                  )}
                  <div className="text-[11px] text-zinc-500">
                    作用域：{it.target_scope}
                    {it.schedule_hint ? ` · 触发：${it.schedule_hint}` : ''}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* SOUL.md 草案折叠预览 */}
      {!isBatch && singleLead.soul_draft && (
        <div className="rounded-xl bg-[#101013] border border-[#242429] overflow-hidden">
          <button
            type="button"
            onClick={() => setSoulExpanded(v => !v)}
            className="w-full px-3 py-1.5 flex items-center justify-between text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
          >
            <span>SOUL.md 人设草案</span>
            <ChevronDown
              size={12}
              className={`transition-transform duration-150 ${soulExpanded ? 'rotate-180' : ''}`}
            />
          </button>
          {soulExpanded && (
            <pre className="px-3 pb-2.5 pt-1 text-[11px] font-mono text-zinc-300 whitespace-pre-wrap leading-relaxed border-t border-[#202026]">
              {singleLead.soul_draft}
            </pre>
          )}
        </div>
      )}

      {/* 异常兜底提示（保持 pending 可重试） */}
      {proposal.error_message && status === 'pending' && (
        <div className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 px-3 py-2 flex items-start gap-2 text-[11.5px] text-[#FCA5A5]">
          <AlertCircle size={14} className="shrink-0 mt-0.5 text-[#EF4444]" />
          <span>{proposal.error_message}</span>
        </div>
      )}

      {/* 底部操作区（pending 三态 vs created / rejected 终态） */}
      {status === 'pending' ? (
        <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={resolving || (isBatch && selectedIds.length === 0)}
              onClick={() => onConfirm(proposal.proposal_id, isBatch ? selectedIds : undefined)}
              className="h-8 px-3.5 rounded-xl bg-[#10B981] hover:bg-[#34D399] disabled:opacity-45 text-[#0A0A0A] text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <Check size={13} strokeWidth={2.25} />
              <span>
                {resolving
                  ? '创建中…'
                  : isBatch
                    ? '确认，建这几个'
                    : '确认，建这个助手'}
              </span>
            </button>
            <button
              type="button"
              disabled={resolving}
              onClick={() => onReject(proposal.proposal_id)}
              className="h-8 px-3 rounded-xl bg-[#0A0A0A] border border-[#262626] hover:border-[#EF4444]/50 text-zinc-300 hover:text-[#FCA5A5] text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45"
            >
              <X size={13} />
              <span>先不建</span>
            </button>
          </div>
          <button
            type="button"
            disabled={resolving}
            onClick={handleCustomSay}
            className="h-8 px-3 rounded-xl bg-transparent hover:bg-[#222226] text-zinc-400 hover:text-zinc-200 text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <MessageSquareQuote size={13} />
            <span>都不是，我自己说</span>
          </button>
        </div>
      ) : status === 'created' ? (
        <div className="rounded-xl bg-[#10B981]/[0.06] border border-[#10B981]/25 px-3 py-2.5 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            {createdList.map(cb => (
              <div key={cb.bot_id} className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onJumpToBot(cb.bot_id, cb.dispatch_session_id)}
                  className="px-2.5 py-1 rounded-lg bg-[#161616] border border-[#10B981]/40 hover:border-[#10B981] text-[11.5px] text-[#6EE7B7] inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <DotAvatar color={cb.theme_color || '#10B981'} size={14} />
                  <span>{cb.dispatch_session_id ? `查看「${cb.bot_name}」子会话` : `直达「${cb.bot_name}」`}</span>
                  <ArrowUpRight size={12} />
                </button>
                {cb.dispatch_item_id && onOpenInboxItem && (
                  <button
                    type="button"
                    onClick={() => onOpenInboxItem(cb.dispatch_item_id!)}
                    className="px-2 py-1 rounded-lg bg-[#0A0A0A] border border-[#262626] hover:border-zinc-500 text-[11px] text-zinc-300 transition-colors cursor-pointer"
                  >
                    进入事项
                  </button>
                )}
              </div>
            ))}
          </div>
          <span className="text-[11px] text-zinc-500">已落地 data/bots/ 目录</span>
        </div>
      ) : (
        <div className="text-[11.5px] text-zinc-500 pt-0.5">
          已取消本次创建，未写入任何 Bot 目录或后台任务。
        </div>
      )}
    </div>
  )
}
