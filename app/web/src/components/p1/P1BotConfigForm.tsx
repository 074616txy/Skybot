import { useEffect, useState } from 'react'
import { Check, Save } from 'lucide-react'
import type { P1VersionConflictError } from '../../api/p1Api'
import type { P1MutationResult } from '../../stores/p1WorkspaceStore'
import type {
  P1BotPermissionMode,
  P1BotUpdateRequest,
  P1BotView,
  P1Provider,
} from '../../types/p1Api'
import { P1ConflictModal } from './P1ConflictModal'

const PROVIDERS: ReadonlyArray<{ value: P1Provider; label: string }> = [
  { value: 'any', label: 'any（不限厂商）' },
  { value: 'deepseek', label: 'deepseek' },
  { value: 'openai', label: 'openai' },
  { value: 'gemini', label: 'gemini' },
  { value: 'anthropic', label: 'anthropic' },
  { value: 'openai_compat', label: 'openai_compat' },
]

const BOT_PERMISSIONS: ReadonlyArray<{ value: P1BotPermissionMode; label: string }> = [
  { value: 'same_as_chat', label: 'same_as_chat（跟随会话）' },
  { value: 'ask', label: 'ask（逐次询问）' },
  { value: 'accept_edits', label: 'accept_edits（允许只读工程文件）' },
  { value: 'auto_approve', label: 'auto_approve（自动放行只读）' },
  { value: 'full_access', label: 'full_access（最高档，P1 仍禁写盘）' },
]

function formatBotSummary(b: {
  name: string
  role: string | null
  provider: string
  default_model: string | null
  permission_mode: string
}): string {
  return JSON.stringify(
    {
      name: b.name,
      role: b.role,
      provider: b.provider,
      default_model: b.default_model,
      permission_mode: b.permission_mode,
    },
    null,
    2,
  )
}

export function P1BotConfigForm({
  bot,
  onSave,
}: {
  bot: P1BotView
  onSave: (payload: P1BotUpdateRequest) => Promise<P1MutationResult<P1BotView>>
}) {
  const [name, setName] = useState(bot.name)
  const [role, setRole] = useState(bot.role ?? '')
  const [provider, setProvider] = useState<P1Provider>(bot.provider)
  const [defaultModel, setDefaultModel] = useState(bot.default_model ?? '')
  const [permissionMode, setPermissionMode] = useState<P1BotPermissionMode>(bot.permission_mode)
  const [baseEtag, setBaseEtag] = useState(bot.etag)

  const [saving, setSaving] = useState(false)
  const [okMsg, setOkMsg] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)
  const [conflictState, setConflictState] = useState<{
    conflict: P1VersionConflictError
    latest: P1BotView | null
    draft: Omit<P1BotUpdateRequest, 'expected_etag'>
  } | null>(null)

  useEffect(() => {
    setName(bot.name)
    setRole(bot.role ?? '')
    setProvider(bot.provider)
    setDefaultModel(bot.default_model ?? '')
    setPermissionMode(bot.permission_mode)
    setBaseEtag(bot.etag)
    setOkMsg(null)
    setErrMsg(null)
    setConflictState(null)
  }, [bot.id, bot.scope, bot.project_id, bot.etag])

  async function submitWithEtag(expectedEtag: string, draftOverride?: Omit<P1BotUpdateRequest, 'expected_etag'>) {
    if (saving) return
    const draft: Omit<P1BotUpdateRequest, 'expected_etag'> = draftOverride ?? {
      name: name.trim(),
      role: role.trim() ? role.trim() : null,
      provider,
      default_model: defaultModel.trim() ? defaultModel.trim() : null,
      permission_mode: permissionMode,
    }
    if (!draft.name) {
      setErrMsg('显示名不能为空')
      return
    }
    setSaving(true)
    setErrMsg(null)
    setOkMsg(null)
    try {
      const res = await onSave({ ...draft, expected_etag: expectedEtag })
      if (res.ok) {
        setBaseEtag(res.data.etag)
        setConflictState(null)
        setOkMsg('Bot 配置已保存')
      } else if ('conflict' in res) {
        setConflictState({ conflict: res.conflict, latest: res.latest, draft })
      } else {
        setErrMsg(res.message)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="max-w-[580px] flex flex-col gap-3.5">
      <div className="flex items-center justify-between text-[11px] text-zinc-500 font-mono">
        <span>
          id: {bot.id} · scope: {bot.scope}
          {bot.project_id ? ` · project: ${bot.project_id}` : ''}
        </span>
        <span>etag: {baseEtag.slice(0, 12)}</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] text-zinc-400">显示名 (name) *</span>
          <input
            value={name}
            onChange={e => { setName(e.target.value); setOkMsg(null) }}
            className="h-9 px-3 rounded-lg bg-[#111216] border border-[#262626] text-[12.5px] text-zinc-100 outline-none focus:border-[#10B981]/60"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] text-zinc-400">角色描述 (role, 可空)</span>
          <input
            value={role}
            onChange={e => { setRole(e.target.value); setOkMsg(null) }}
            placeholder="留空提交 null"
            className="h-9 px-3 rounded-lg bg-[#111216] border border-[#262626] text-[12.5px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] text-zinc-400">模型厂商 (provider)</span>
          <select
            value={provider}
            onChange={e => { setProvider(e.target.value as P1Provider); setOkMsg(null) }}
            className="h-9 px-2.5 rounded-lg bg-[#111216] border border-[#262626] text-[12.5px] text-zinc-100 outline-none focus:border-[#10B981]/60"
          >
            {PROVIDERS.map(p => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] text-zinc-400">默认模型 ID (default_model, 可空)</span>
          <input
            value={defaultModel}
            onChange={e => { setDefaultModel(e.target.value); setOkMsg(null) }}
            placeholder="留空提交 null（跟随服务端默认）"
            className="h-9 px-3 rounded-lg bg-[#111216] border border-[#262626] text-[12.5px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
          />
        </label>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-[11.5px] text-zinc-400">Bot 权限模式 (permission_mode)</span>
        <select
          value={permissionMode}
          onChange={e => { setPermissionMode(e.target.value as P1BotPermissionMode); setOkMsg(null) }}
          className="h-9 px-2.5 rounded-lg bg-[#111216] border border-[#262626] text-[12.5px] text-zinc-100 outline-none focus:border-[#10B981]/60"
        >
          {BOT_PERMISSIONS.map(p => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
        </select>
      </label>

      {errMsg && (
        <div className="px-3 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-[12px] text-rose-300">
          {errMsg}
        </div>
      )}

      {okMsg && (
        <div className="px-3 py-1.5 rounded-lg bg-[#10B981]/10 border border-[#10B981]/35 text-[11.5px] text-[#6EE7B7] inline-flex items-center gap-1.5 w-fit">
          <Check size={12} />
          <span>{okMsg}</span>
        </div>
      )}

      <div className="flex items-center justify-end">
        <button
          type="button"
          disabled={saving || !name.trim()}
          onClick={() => { void submitWithEtag(baseEtag) }}
          className="h-9 px-4 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#0A0A0A] text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
        >
          <Save size={13} />
          <span>{saving ? '保存中…' : '保存配置'}</span>
        </button>
      </div>

      <P1ConflictModal
        open={!!conflictState}
        title={`Bot 配置 (${bot.id})`}
        conflict={conflictState?.conflict ?? null}
        localSummary={conflictState ? formatBotSummary(conflictState.draft) : ''}
        serverSummary={conflictState?.latest ? formatBotSummary(conflictState.latest) : null}
        latestEtag={conflictState?.latest?.etag ?? null}
        onAdoptServer={() => {
          if (conflictState?.latest) {
            const latest = conflictState.latest
            setName(latest.name)
            setRole(latest.role ?? '')
            setProvider(latest.provider)
            setDefaultModel(latest.default_model ?? '')
            setPermissionMode(latest.permission_mode)
            setBaseEtag(latest.etag)
          }
          setConflictState(null)
          setOkMsg('已采用服务端最新配置')
        }}
        onConfirmMergedSave={async () => {
          if (!conflictState?.latest) {
            setConflictState(null)
            return
          }
          await submitWithEtag(conflictState.latest.etag, conflictState.draft)
        }}
        onClose={() => setConflictState(null)}
      />
    </div>
  )
}
