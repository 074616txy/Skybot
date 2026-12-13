import { useEffect, useMemo, useState } from 'react'
import { Check, Users, X } from 'lucide-react'
import { useBotStore } from '../stores/botStore'
import { DotAvatar } from './chat/StatusIsland'
import type { BotRecord } from '../types/api'

export interface GroupModalProps {
  open: boolean
  mode?: 'create' | 'edit'
  projectId?: string | null
  initialName?: string
  initialMemberIds?: string[]
  initialLeaderId?: string | null
  onClose: () => void
  onSubmit: (payload: { name: string; memberIds: string[]; leaderId: string | null }) => Promise<void>
}

/** 叠放群头像预览：实时展示已选前 2 位 Bot 的豆豆眼头像 */
function GroupAvatarPreview({ selectedBots }: { selectedBots: BotRecord[] }) {
  if (selectedBots.length === 0) {
    return (
      <div className="w-11 h-11 rounded-xl bg-[#161616] border border-[#262626] flex items-center justify-center shrink-0 text-zinc-500">
        <Users size={18} strokeWidth={1.75} />
      </div>
    )
  }
  if (selectedBots.length === 1) {
    return (
      <div className="w-11 h-11 rounded-xl bg-[#161616] border border-[#262626] flex items-center justify-center shrink-0">
        <DotAvatar color={selectedBots[0].theme_color} size={26} />
      </div>
    )
  }
  return (
    <div className="relative w-11 h-11 rounded-xl bg-[#161616] border border-[#262626] shrink-0 overflow-hidden">
      <div className="absolute top-1.5 right-1.5 rounded-full ring-2 ring-[#161616]">
        <DotAvatar color={selectedBots[1].theme_color} size={20} />
      </div>
      <div className="absolute bottom-1.5 left-1.5 rounded-full ring-2 ring-[#161616]">
        <DotAvatar color={selectedBots[0].theme_color} size={22} />
      </div>
    </div>
  )
}

export function GroupModal({
  open,
  mode = 'create',
  projectId = null,
  initialName = '',
  initialMemberIds,
  initialLeaderId = null,
  onClose,
  onSubmit,
}: GroupModalProps) {
  const personalBots = useBotStore(s => s.bots)
  const projectBots = useBotStore(s => (projectId ? s.projectBotsByProject[projectId] : undefined))
  const loadBots = useBotStore(s => s.loadBots)
  const loadProjectBots = useBotStore(s => s.loadProjectBots)
  const bots = projectId ? (projectBots ?? []) : personalBots
  const [name, setName] = useState(initialName)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [leaderId, setLeaderId] = useState<string | null>(initialLeaderId)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    if (projectId) {
      if (!projectBots || projectBots.length === 0) void loadProjectBots(projectId)
    } else if (personalBots.length === 0) {
      void loadBots()
    }
    setName(initialName)
    setError(null)
    let nextIds: string[] = []
    if (initialMemberIds && initialMemberIds.length > 0) {
      nextIds = initialMemberIds
    } else if (mode === 'edit' || (projectId && mode === 'create')) {
      nextIds = bots.filter(b => b.enabled).map(b => b.id)
    }
    setSelectedIds(nextIds)
    if (initialLeaderId && nextIds.includes(initialLeaderId)) {
      setLeaderId(initialLeaderId)
    } else {
      const globalLeader = nextIds.find(id => bots.find(b => b.id === id)?.is_leader)
      setLeaderId(globalLeader ?? nextIds[0] ?? null)
    }
  }, [open, mode, projectId, initialName, initialMemberIds, initialLeaderId, bots, personalBots.length, projectBots, loadBots, loadProjectBots])

  useEffect(() => {
    if (!open) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const selectedBots = useMemo(
    () => selectedIds.map(id => bots.find(b => b.id === id)).filter((b): b is BotRecord => !!b),
    [selectedIds, bots],
  )

  // 根据已勾选成员自动拼出建议群名（如 “bot 和 Gemini”）
  const suggestedName = useMemo(() => {
    if (selectedBots.length === 0) return ''
    if (selectedBots.length === 1) return `${selectedBots[0].name} 群聊`
    if (selectedBots.length === 2) return `${selectedBots[0].name} 和 ${selectedBots[1].name}`
    return `${selectedBots[0].name}、${selectedBots[1].name} 等 ${selectedBots.length} 位`
  }, [selectedBots])

  function toggleMember(botId: string) {
    setSelectedIds(prev => {
      const next = prev.includes(botId) ? prev.filter(id => id !== botId) : [...prev, botId]
      // 自动维护有效群主：若原群主不在已选列表中，优先全局 Leader 否则首位成员
      setLeaderId(cur => {
        if (cur && next.includes(cur)) return cur
        const globalLeader = next.find(id => bots.find(b => b.id === id)?.is_leader)
        return globalLeader ?? next[0] ?? null
      })
      return next
    })
  }

  function applySuggestion() {
    if (suggestedName) setName(suggestedName)
  }

  const effectiveLeaderId = leaderId && selectedIds.includes(leaderId)
    ? leaderId
    : (selectedIds[0] ?? null)

  const canSubmit = name.trim().length > 0 && selectedIds.length > 0 && !submitting

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      await onSubmit({ name: name.trim(), memberIds: selectedIds, leaderId: effectiveLeaderId })
      onClose()
    } catch (err) {
      setError((err as Error).message || '保存失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  if (!open) return null

  const hintText = error
    ? error
    : selectedIds.length === 0
      ? '请至少选择 1 位成员'
      : !name.trim()
        ? '请为群组命名'
        : `将拉入 ${selectedIds.length} 位 Bot 进群`

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <form
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'create' ? '新建群组' : '管理群组成员'}
        className="w-full max-w-[480px] rounded-2xl bg-[#111113] border border-[#262626] shadow-2xl overflow-hidden flex flex-col"
      >
        {/* 顶栏 */}
        <div className="px-5 pt-4 pb-3 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-zinc-100">
            {mode === 'create' ? '新建群组' : '管理群组成员'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="p-1 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        {/* 群头像 + 命名输入 + Tab 建议 */}
        <div className="px-5 pb-4 flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <GroupAvatarPreview selectedBots={selectedBots} />
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Tab' && !name.trim() && suggestedName) {
                  e.preventDefault()
                  applySuggestion()
                } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  void handleSubmit()
                }
              }}
              placeholder="为你的群组命名"
              autoFocus
              className="flex-1 h-11 px-3.5 rounded-xl bg-[#161616] border border-[#262626] focus:border-[#10B981] text-[14px] text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors"
            />
          </div>

          {suggestedName && !name.trim() && (
            <button
              type="button"
              onClick={applySuggestion}
              className="self-start flex items-center gap-1.5 text-[12px] text-zinc-400 hover:text-zinc-200 transition-colors pl-0.5"
            >
              <span>使用“{suggestedName}”</span>
              <kbd className="px-1.5 py-0.5 text-[10.5px] font-mono rounded bg-[#1C1C20] border border-[#2E2E34] text-zinc-400">
                Tab
              </kbd>
            </button>
          )}
        </div>

        {/* 成员列表 */}
        <div className="px-5 pb-4 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-zinc-200">成员</span>
            <span className="text-[12px] text-zinc-500">已选择 {selectedIds.length} 个</span>
          </div>

          <div className="bg-[#161616] border border-[#262626] rounded-xl divide-y divide-[#262626] max-h-[268px] overflow-y-auto [&::-webkit-scrollbar]:hidden">
            {bots.length === 0 ? (
              <div className="py-8 text-center text-[12.5px] text-zinc-500">
                {projectId ? '当前项目暂无专属 Bot，请先在左栏「项目专属 Bot」新建或通过 PM 启动卡一键建队' : '暂无可选 Bot，请先在左侧「团队成员」创建 Bot'}
              </div>
            ) : bots.map(bot => {
              const checked = selectedIds.includes(bot.id)
              const isGroupLeader = checked && effectiveLeaderId === bot.id
              const subtitle = bot.tagline?.trim() || `${bot.role} · ${bot.provider === 'any' ? '全部可用模型' : bot.provider}`
              return (
                <div
                  key={bot.id}
                  onClick={() => toggleMember(bot.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleMember(bot.id) } }}
                  aria-pressed={checked}
                  className="w-full flex items-center gap-3 px-3.5 py-3 text-left hover:bg-white/[0.03] transition-colors cursor-pointer focus:outline-none"
                >
                  <DotAvatar color={bot.theme_color} size={32} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[13.5px] font-medium text-zinc-100 truncate">{bot.name}</span>
                      {isGroupLeader && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#F59E0B]/15 border border-[#F59E0B]/35 text-[#FCD34D] shrink-0">
                          ★ 群主
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] text-zinc-500 truncate mt-0.5">{subtitle}</div>
                  </div>
                  {checked && !isGroupLeader && (
                    <button
                      type="button"
                      onClick={e => { e.stopPropagation(); setLeaderId(bot.id) }}
                      className="px-2 py-1 rounded-md text-[11px] text-zinc-400 hover:text-[#FCD34D] hover:bg-[#F59E0B]/10 border border-transparent hover:border-[#F59E0B]/30 transition-colors shrink-0 cursor-pointer"
                    >
                      设为群主
                    </button>
                  )}
                  <span
                    className={`w-5 h-5 rounded-md flex items-center justify-center border transition-colors shrink-0 ${
                      checked
                        ? 'bg-[#10B981] border-[#10B981] text-[#0A0A0A]'
                        : 'bg-transparent border-zinc-600'
                    }`}
                  >
                    {checked && <Check size={13} strokeWidth={2.75} />}
                  </span>
                </div>
              )
            })}
          </div>
        </div>

        {/* 底栏 */}
        <div className="px-5 py-3.5 border-t border-[#262626]/80 flex items-center justify-between gap-3">
          <span className={`text-[12px] truncate ${error ? 'text-[#EF4444]' : 'text-zinc-500'}`}>
            {hintText}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg text-[13px] text-zinc-300 hover:text-zinc-100 hover:bg-white/[0.05] transition-colors"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className={`px-4 py-1.5 rounded-lg text-[13px] font-medium transition-colors ${
                canSubmit
                  ? 'bg-[#10B981] text-[#0A0A0A] hover:bg-[#059669]'
                  : 'bg-[#10B981]/25 text-zinc-400 cursor-not-allowed'
              }`}
            >
              {submitting ? '保存中…' : mode === 'create' ? '创建' : '保存'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
