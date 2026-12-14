import { useEffect, useState } from 'react'
import { Check, Save } from 'lucide-react'
import type { P1VersionConflictError } from '../../api/p1Api'
import { useP1WorkspaceStore, type P1MutationResult } from '../../stores/p1WorkspaceStore'
import type {
  P1BotPermissionMode,
  P1BotUpdateRequest,
  P1BotView,
  P1Provider,
} from '../../types/p1Api'
import { BOT_PERMISSION_OPTIONS, getLocalErrorMessage } from './p1Helpers'
import { P1ConflictModal } from './P1ConflictModal'

const PROVIDERS: ReadonlyArray<{ value: P1Provider; label: string }> = [
  { value: 'any', label: '自动匹配（不限厂商）' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'gemini', label: 'Google Gemini' },
  { value: 'anthropic', label: 'Anthropic Claude' },
  { value: 'openai_compat', label: 'OpenAI 兼容接口' },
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
  const storageError = useP1WorkspaceStore(s => s.storageError)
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
        setErrMsg(getLocalErrorMessage(res.error, res.message))
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="w-full max-w-[560px] flex flex-col gap-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-zinc-300">
            助手名称 <span className="text-rose-400">*</span>
          </span>
          <input
            value={name}
            onChange={e => { setName(e.target.value); setOkMsg(null) }}
            placeholder="请输入助手的中文名称"
            className="h-9 px-3 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12.5px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-zinc-300">角色定位</span>
          <input
            value={role}
            onChange={e => { setRole(e.target.value); setOkMsg(null) }}
            placeholder="例如：编程搭档、产品顾问（选填）"
            className="h-9 px-3 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12.5px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-zinc-300">模型厂商</span>
          <select
            value={provider}
            onChange={e => { setProvider(e.target.value as P1Provider); setOkMsg(null) }}
            className="h-9 px-2.5 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12.5px] text-zinc-100 outline-none focus:border-[#10B981]/60"
          >
            {PROVIDERS.map(p => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-zinc-300">默认模型</span>
          <input
            value={defaultModel}
            onChange={e => { setDefaultModel(e.target.value); setOkMsg(null) }}
            placeholder="留空则跟随系统默认模型"
            className="h-9 px-3 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12.5px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
          />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className="text-[12px] font-medium text-zinc-300">文件与操作权限</span>
        <select
          value={permissionMode}
          onChange={e => { setPermissionMode(e.target.value as P1BotPermissionMode); setOkMsg(null) }}
          className="h-9 px-2.5 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12.5px] text-zinc-100 outline-none focus:border-[#10B981]/60"
        >
          {BOT_PERMISSION_OPTIONS.map(p => (
            <option key={p.value} value={p.value}>
              {p.label} — {p.hint}
            </option>
          ))}
        </select>
      </label>

      {!storageError && errMsg && (
        <div className="px-3 py-2 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 text-[12px] text-rose-200 leading-relaxed">
          {errMsg}
        </div>
      )}

      {okMsg && (
        <div className="px-3 py-1.5 rounded-xl bg-[#10B981]/10 border border-[#10B981]/35 text-[11.5px] text-[#6EE7B7] inline-flex items-center gap-1.5 w-fit">
          <Check size={12} />
          <span>{okMsg}</span>
        </div>
      )}

      <div className="flex items-center justify-end pt-1">
        <button
          type="button"
          disabled={saving || !name.trim()}
          onClick={() => { void submitWithEtag(baseEtag) }}
          className="h-9 px-4 rounded-xl bg-[#10B981] hover:bg-[#059669] text-[#0A0A0A] text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer transition-colors"
        >
          <Save size={13} />
          <span>{saving ? '保存中…' : '保存配置'}</span>
        </button>
      </div>

      <P1ConflictModal
        open={!!conflictState}
        title={`助手配置（${bot.name}）`}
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
