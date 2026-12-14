import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Link2,
  Pencil,
  ScanLine,
  Server,
  Sparkles,
  Trash2,
  Upload,
  Zap,
} from 'lucide-react'
import {
  createVaultKey,
  deleteVaultKey,
  fetchVaultKeys,
  testVaultKey,
  updateVaultKey,
} from '../../api/skybotApi'
import type { VaultListResponse, VaultProvider, VaultSecretMeta } from '../../types/api'
import {
  useSettingsStore,
  type CustomProviderPresetRecord,
  type P1ProviderRecord,
} from '../../stores/settingsStore'
import { MiraButton, MiraCard, MiraSectionTitle } from './SettingsPrimitives'

interface ProviderPreset {
  id: string
  label: string
  baseUrl: string
  vaultProvider: VaultProvider
  defaultModel: string
  badgeColor: string
}

const PROVIDER_PRESETS: ReadonlyArray<ProviderPreset> = [
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', vaultProvider: 'deepseek', defaultModel: 'deepseek-chat', badgeColor: '#3B82F6' },
  { id: 'kimi', label: '月之暗面 Kimi', baseUrl: 'https://api.moonshot.cn/v1', vaultProvider: 'openai_compat', defaultModel: 'kimi-k2', badgeColor: '#E5E7EB' },
  { id: 'glm', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', vaultProvider: 'openai_compat', defaultModel: 'glm-4.7', badgeColor: '#60A5FA' },
  { id: 'qwen', label: '通义千问 Qwen', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', vaultProvider: 'openai_compat', defaultModel: 'qwen-max', badgeColor: '#A78BFA' },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', vaultProvider: 'openai_compat', defaultModel: 'openai/gpt-5', badgeColor: '#F3F4F6' },
  { id: 'openai', label: 'OpenAI 直连', baseUrl: 'https://api.openai.com/v1', vaultProvider: 'openai', defaultModel: 'gpt-5', badgeColor: '#10B981' },
  { id: 'anthropic', label: 'Anthropic 直连', baseUrl: 'https://api.anthropic.com/v1', vaultProvider: 'anthropic', defaultModel: 'claude-sonnet-4-6', badgeColor: '#F59E0B' },
  { id: 'minimax', label: 'MiniMax', baseUrl: 'https://api.minimax.chat/v1', vaultProvider: 'openai_compat', defaultModel: 'MiniMax-M1', badgeColor: '#FB7185' },
  { id: 'doubao', label: '豆包 Seed', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', vaultProvider: 'openai_compat', defaultModel: 'doubao-seed-1.6', badgeColor: '#38BDF8' },
]

function maskKey(raw: string): string {
  const s = raw.trim()
  if (s.length <= 8) return 'sk-••••'
  return `${s.slice(0, 5)}••••${s.slice(-4)}`
}

export function ModelsTab() {
  const defaultProviderId = useSettingsStore(s => s.defaultProviderId)
  const localProviders = useSettingsStore(s => s.localProviders)
  const p1Providers = useSettingsStore(s => s.p1Providers)
  const updateSettings = useSettingsStore(s => s.updateSettings)
  const loadP1Providers = useSettingsStore(s => s.loadP1Providers)
  const addP1Provider = useSettingsStore(s => s.addP1Provider)
  const editP1Provider = useSettingsStore(s => s.editP1Provider)
  const removeP1Provider = useSettingsStore(s => s.removeP1Provider)
  const scanP1Provider = useSettingsStore(s => s.scanP1Provider)
  const exportConfigPackage = useSettingsStore(s => s.exportConfigPackage)
  const importConfigPackage = useSettingsStore(s => s.importConfigPackage)

  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [activePresetId, setActivePresetId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingSource, setEditingSource] = useState<'p1' | 'vault' | null>(null)
  const [editingLabel, setEditingLabel] = useState('')

  const [vault, setVault] = useState<VaultListResponse | null>(null)
  const [scanning, setScanning] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)

  const refreshAll = useCallback(async () => {
    await Promise.all([
      loadP1Providers().catch(() => null),
      fetchVaultKeys().then(setVault).catch(() => null),
    ])
  }, [loadP1Providers])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  function handleApplyPreset(preset: ProviderPreset) {
    setActivePresetId(preset.id)
    setBaseUrl(preset.baseUrl)
    setNotice(null)
  }

  async function handleScanAndSave() {
    const trimmedUrl = baseUrl.trim()
    const trimmedKey = apiKey.trim()
    if (!trimmedUrl) {
      setNotice({ type: 'err', text: '请先填写接口地址（Base URL），或点击下方快捷预设自动填充。' })
      return
    }
    if (!trimmedKey && !editingId) {
      setNotice({ type: 'err', text: '请填写 API key 后再执行扫描与接入。' })
      return
    }

    const preset = PROVIDER_PRESETS.find(p => p.id === activePresetId || p.baseUrl === trimmedUrl)
    const label = editingLabel.trim() || preset?.label || (() => {
      try { return new URL(trimmedUrl).hostname } catch { return '自定义中转端点' }
    })()

    setScanning(true)
    setNotice(null)
    try {
      if (editingId && editingSource === 'p1') {
        const changes: { name: string; base_url: string; api_key?: string } = {
          name: label,
          base_url: trimmedUrl,
        }
        if (trimmedKey) changes.api_key = trimmedKey
        await editP1Provider(editingId, changes)
        setNotice({ type: 'ok', text: `已更新模型供应商「${label}」配置。` })
      } else if (editingId && editingSource === 'vault' && vault?.keys.some(k => k.key_id === editingId)) {
        await updateVaultKey(editingId, {
          label,
          base_url: trimmedUrl,
          api_key: trimmedKey || undefined,
          default_model: preset?.defaultModel,
        })
        await refreshAll()
        setNotice({ type: 'ok', text: `已更新模型供应商「${label}」配置。` })
      } else {
        // 先调用 /api/p1/settings/providers/scan 探测模型，再写入 /api/p1/settings/providers
        let scannedModels: string[] = []
        let scanSucceeded = false
        try {
          scannedModels = await scanP1Provider({ base_url: trimmedUrl, api_key: trimmedKey })
          scanSucceeded = true
        } catch {
          scannedModels = preset?.defaultModel ? [preset.defaultModel] : []
        }

        const slugBase = (preset?.id || label)
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 40) || 'provider'
        const providerId = `${slugBase}-${Date.now().toString(36)}`

        try {
          await addP1Provider({
            id: providerId,
            name: label,
            base_url: trimmedUrl,
            api_key: trimmedKey,
            models: scannedModels,
            enabled: true,
          })
          setNotice({
            type: 'ok',
            text: scanSucceeded
              ? `已接入「${label}」，扫描发现 ${scannedModels.length} 个可用模型。`
              : `已保存「${label}」至设置中心（模型列表扫描未响应，已使用默认配置）。`,
          })
        } catch {
          // 降级旧 Vault 接口
          const created = await createVaultKey({
            provider: preset?.vaultProvider ?? 'openai_compat',
            label,
            api_key: trimmedKey,
            base_url: trimmedUrl,
            default_model: preset?.defaultModel ?? '',
          })
          await refreshAll()
          const testRes = await testVaultKey(created.key_id).catch(() => null)
          setNotice({
            type: 'ok',
            text: testRes?.ok
              ? `已接入「${label}」，扫描连通通过（${testRes.latency_ms ?? 0}ms）。`
              : `已保存「${label}」至保险库，可点击右侧测试连通性。`,
          })
        }
      }
      setApiKey('')
      setEditingId(null)
      setEditingSource(null)
      setEditingLabel('')
    } catch {
      // 降级本地保存（不存明文，仅存脱敏标识）
      const id = editingId ?? `local-${Date.now()}`
      const record: CustomProviderPresetRecord = {
        id,
        name: label,
        baseUrl: trimmedUrl,
        maskedKey: trimmedKey ? maskKey(trimmedKey) : 'sk-••••',
        status: 'ok',
      }
      const next = editingId
        ? localProviders.map(p => (p.id === editingId ? record : p))
        : [record, ...localProviders]
      updateSettings({ localProviders: next })
      setApiKey('')
      setEditingId(null)
      setEditingSource(null)
      setEditingLabel('')
      setNotice({ type: 'ok', text: `已将「${label}」保存至本地配置缓存（后端服务未连接时自动降级）。` })
    } finally {
      setScanning(false)
    }
  }

  async function handleTestKey(keyId: string, label: string) {
    setTestingId(keyId)
    setNotice(null)
    try {
      const res = await testVaultKey(keyId)
      setNotice({
        type: res.ok ? 'ok' : 'err',
        text: res.ok
          ? `「${label}」连通测试通过（${res.latency_ms ?? 0}ms）`
          : `「${label}」连通测试失败：${res.message || '请检查地址或密钥'}`,
      })
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message || '测试请求失败' })
    } finally {
      setTestingId(null)
    }
  }

  async function handleDeleteVaultKey(keyId: string, label: string) {
    try {
      await deleteVaultKey(keyId)
      await refreshAll()
      setNotice({ type: 'ok', text: `已删除供应商「${label}」。` })
    } catch {
      updateSettings({ localProviders: localProviders.filter(p => p.id !== keyId) })
      setNotice({ type: 'ok', text: `已移除本地供应商「${label}」。` })
    }
  }

  async function handleDeleteP1Provider(p: P1ProviderRecord) {
    try {
      await removeP1Provider(p.id)
      setNotice({ type: 'ok', text: `已删除供应商「${p.name}」。` })
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message || '删除失败' })
    }
  }

  function handleStartEditP1(p: P1ProviderRecord) {
    setEditingId(p.id)
    setEditingSource('p1')
    setEditingLabel(p.name)
    setBaseUrl(p.base_url)
    setApiKey('')
    setNotice({ type: 'ok', text: `正在编辑「${p.name}」：若修改接口地址需重新输入 API key。` })
  }

  function handleStartEditVault(k: VaultSecretMeta) {
    setEditingId(k.key_id)
    setEditingSource('vault')
    setEditingLabel(k.label)
    setBaseUrl(k.base_url || '')
    setApiKey('')
    setNotice({ type: 'ok', text: `正在编辑「${k.label}」：可修改接口地址或留空密钥保持原值。` })
  }

  function handleExportPackage() {
    const content = exportConfigPackage()
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `skybot-settings-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    setNotice({ type: 'ok', text: '已导出 Skybot 配置包（不包含明文密钥）。' })
  }

  function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const res = importConfigPackage(String(reader.result ?? ''))
      setNotice(
        res.ok
          ? { type: 'ok', text: '已成功导入配置包并应用至当前设置。' }
          : { type: 'err', text: res.error || '导入失败' },
      )
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  const vaultKeys = vault?.keys ?? []

  return (
    <div className="flex flex-col gap-6">
      {notice && (
        <div
          className={`flex items-center justify-between gap-2 px-3.5 py-2 rounded-[8px] border text-[12px] ${
            notice.type === 'ok'
              ? 'bg-[#1F2329] border-white/[0.1] text-[#D1D5DB]'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[11.5px] opacity-75 hover:opacity-100 cursor-pointer"
          >
            关闭
          </button>
        </div>
      )}

      {/* 顶部中转站极简接入卡片（复刻 Mira 模型供应商截图） */}
      <section>
        <div className="mb-3">
          <div className="text-[13px] font-medium text-[#D1D5DB]">模型供应商</div>
          <div className="text-[14px] text-[#9CA3AF] mt-1">
            填地址和 API key，扫描出能用的模型
          </div>
        </div>

        <MiraCard className="p-5 flex flex-col gap-4">
          <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-end">
            <div>
              <label className="block text-[12px] text-[#9CA3AF] mb-1.5">接口地址</label>
              <input
                type="text"
                value={baseUrl}
                onChange={e => setBaseUrl(e.target.value)}
                placeholder="https://api.example.com/v1"
                className="w-full h-10 px-3.5 rounded-[8px] bg-[#262A31] border border-white/[0.09] text-[13px] font-mono text-[#F3F4F6] placeholder:text-[#6B7280] outline-none focus:border-white/[0.24] transition-colors"
              />
            </div>

            <div>
              <label className="block text-[12px] text-[#9CA3AF] mb-1.5">API key</label>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={e => setApiKey(e.target.value)}
                  placeholder={editingId ? '留空保持原密钥不变' : 'sk-...'}
                  className="w-full h-10 pl-3.5 pr-9 rounded-[8px] bg-[#262A31] border border-white/[0.09] text-[13px] font-mono text-[#F3F4F6] placeholder:text-[#6B7280] outline-none focus:border-white/[0.24] transition-colors"
                />
                <button
                  type="button"
                  aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                  onClick={() => setShowKey(v => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8B92A0] hover:text-[#E5E7EB] cursor-pointer"
                >
                  {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={scanning}
              onClick={() => { void handleScanAndSave() }}
              className="h-10 px-4 rounded-[8px] bg-[#8E95A2] hover:bg-[#A6ADB9] text-[#111827] font-medium text-[13px] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <ScanLine size={14} />
              <span>{scanning ? '扫描中…' : editingId ? '保存' : '扫描'}</span>
            </button>
          </div>

          {/* 快捷预设标签栏 */}
          <div className="flex flex-wrap gap-2">
            {PROVIDER_PRESETS.map(preset => {
              const active = activePresetId === preset.id || baseUrl === preset.baseUrl
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleApplyPreset(preset)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#343A46] border-white/[0.24] text-[#F3F4F6]'
                      : 'bg-[#262A31] border-white/[0.07] text-[#D1D5DB] hover:border-white/[0.18] hover:text-white'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ background: preset.badgeColor }}
                  />
                  <span>{preset.label}</span>
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-1.5 text-[11.5px] text-[#8B92A0]">
            <Link2 size={12} className="shrink-0" />
            <span>扫描会用这个 key 实测推荐的几个模型，每个模型每种协议发一次小请求（几百 token），从这个 key 的额度里扣。</span>
          </div>
        </MiraCard>
      </section>

      {/* 已添加的模型供应商列表 */}
      {(p1Providers.length > 0 || vaultKeys.length > 0 || localProviders.length > 0) && (
        <section>
          <MiraSectionTitle
            title="已添加的模型供应商"
            badge={`${p1Providers.length + vaultKeys.length + localProviders.length} 个`}
          />
          <MiraCard className="divide-y divide-white/[0.06] overflow-hidden">
            {p1Providers.map(p => {
              const isDef = defaultProviderId === p.id
              return (
                <div
                  key={`p1-${p.id}`}
                  className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-white/[0.02] transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${p.enabled ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
                      <span className="text-[13.5px] font-medium text-[#F3F4F6] truncate">{p.name}</span>
                      {isDef && (
                        <span className="px-1.5 py-0.5 rounded-[5px] bg-white/[0.1] text-[10.5px] text-[#E5E7EB]">
                          默认
                        </span>
                      )}
                      <span className="text-[11.5px] font-mono text-[#8B92A0]">{p.api_key}</span>
                    </div>
                    <div className="text-[11.5px] font-mono text-[#8B92A0] truncate mt-0.5">
                      {p.base_url}
                      {p.models.length > 0 ? ` · ${p.models.length} 个模型` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isDef && (
                      <MiraButton
                        variant="secondary"
                        onClick={() => updateSettings({ defaultProviderId: p.id })}
                      >
                        <Check size={12} />
                        <span>设为默认</span>
                      </MiraButton>
                    )}
                    <MiraButton
                      variant="ghost"
                      title="编辑"
                      onClick={() => handleStartEditP1(p)}
                    >
                      <Pencil size={12} />
                    </MiraButton>
                    <MiraButton
                      variant="ghost"
                      title="删除"
                      onClick={() => { void handleDeleteP1Provider(p) }}
                    >
                      <Trash2 size={12} className="text-rose-400" />
                    </MiraButton>
                  </div>
                </div>
              )
            })}
            {vaultKeys.map(k => {
              const isDef = defaultProviderId === k.key_id
              return (
                <div
                  key={k.key_id}
                  className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-white/[0.02] transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${k.enabled ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
                      <span className="text-[13.5px] font-medium text-[#F3F4F6] truncate">{k.label}</span>
                      {isDef && (
                        <span className="px-1.5 py-0.5 rounded-[5px] bg-white/[0.1] text-[10.5px] text-[#E5E7EB]">
                          默认
                        </span>
                      )}
                      <span className="text-[11.5px] font-mono text-[#8B92A0]">{k.masked_key}</span>
                    </div>
                    <div className="text-[11.5px] font-mono text-[#8B92A0] truncate mt-0.5">
                      {k.base_url || '官方默认地址'}
                      {k.default_model ? ` · ${k.default_model}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <MiraButton
                      variant="ghost"
                      disabled={testingId === k.key_id}
                      onClick={() => { void handleTestKey(k.key_id, k.label) }}
                    >
                      <Zap size={12} />
                      <span>{testingId === k.key_id ? '测试中' : '测试'}</span>
                    </MiraButton>
                    {!isDef && (
                      <MiraButton
                        variant="secondary"
                        onClick={() => updateSettings({ defaultProviderId: k.key_id })}
                      >
                        <Check size={12} />
                        <span>设为默认</span>
                      </MiraButton>
                    )}
                    <MiraButton
                      variant="ghost"
                      title="编辑"
                      onClick={() => handleStartEditVault(k)}
                    >
                      <Pencil size={12} />
                    </MiraButton>
                    <MiraButton
                      variant="ghost"
                      title="删除"
                      onClick={() => { void handleDeleteVaultKey(k.key_id, k.label) }}
                    >
                      <Trash2 size={12} className="text-rose-400" />
                    </MiraButton>
                  </div>
                </div>
              )
            })}

            {localProviders.map(p => {
              const isDef = defaultProviderId === p.id
              return (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-white/[0.02] transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                      <span className="text-[13.5px] font-medium text-[#F3F4F6] truncate">{p.name}</span>
                      {isDef && (
                        <span className="px-1.5 py-0.5 rounded-[5px] bg-white/[0.1] text-[10.5px] text-[#E5E7EB]">
                          默认
                        </span>
                      )}
                      <span className="text-[11.5px] font-mono text-[#8B92A0]">{p.maskedKey}</span>
                    </div>
                    <div className="text-[11.5px] font-mono text-[#8B92A0] truncate mt-0.5">{p.baseUrl}</div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isDef && (
                      <MiraButton
                        variant="secondary"
                        onClick={() => updateSettings({ defaultProviderId: p.id })}
                      >
                        <span>设为默认</span>
                      </MiraButton>
                    )}
                    <MiraButton
                      variant="ghost"
                      title="删除"
                      onClick={() => updateSettings({ localProviders: localProviders.filter(x => x.id !== p.id) })}
                    >
                      <Trash2 size={12} className="text-rose-400" />
                    </MiraButton>
                  </div>
                </div>
              )
            })}
          </MiraCard>
        </section>
      )}

      {/* 其他方式：三张横向卡片 */}
      <section>
        <MiraSectionTitle title="其他方式" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <MiraCard className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-[10px] bg-[#F3F4F6] text-[#D97757] flex items-center justify-center shrink-0">
                <Sparkles size={18} />
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium text-[#F3F4F6]">导入已有配置</div>
                <div className="text-[11.5px] text-[#8B92A0] line-clamp-2 mt-0.5">
                  cc-switch、配置文件、环境变量
                </div>
              </div>
            </div>
            <MiraButton
              variant="secondary"
              className="shrink-0"
              onClick={() => importInputRef.current?.click()}
            >
              <span>导入</span>
              <ChevronRight size={13} />
            </MiraButton>
          </MiraCard>

          <MiraCard className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-[10px] bg-[#F3F4F6] text-[#111827] flex items-center justify-center shrink-0">
                <Server size={18} />
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium text-[#F3F4F6]">本机模型网关</div>
                <div className="text-[11.5px] text-[#8B92A0] truncate mt-0.5">
                  Ollama / LM Studio 一键直连
                </div>
              </div>
            </div>
            <MiraButton
              variant="secondary"
              className="shrink-0"
              onClick={() => {
                setActivePresetId(null)
                setBaseUrl('http://127.0.0.1:11434/v1')
                setNotice({ type: 'ok', text: '已填入本机模型网关默认地址 http://127.0.0.1:11434/v1。' })
              }}
            >
              <span>导入</span>
              <ChevronRight size={13} />
            </MiraButton>
          </MiraCard>

          <MiraCard className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-[10px] bg-[#F3F4F6] text-[#111827] flex items-center justify-center shrink-0">
                <FileCode2 size={18} />
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium text-[#F3F4F6]">自定义端点</div>
                <div className="text-[11.5px] text-[#8B92A0] truncate mt-0.5">
                  其他 OpenAI 兼容端点
                </div>
              </div>
            </div>
            <MiraButton
              variant="secondary"
              className="shrink-0"
              onClick={() => {
                setActivePresetId(null)
                setBaseUrl('https://')
                setEditingId(null)
                setNotice({ type: 'ok', text: '请在上方填写自定义兼容端点地址与 API key 后点击扫描。' })
              }}
            >
              <span>添加</span>
              <ChevronRight size={13} />
            </MiraButton>
          </MiraCard>
        </div>
      </section>

      {/* 底部：复制到其他设备（导出/导入配置包） */}
      <MiraCard className="px-5 py-4 flex items-center justify-between gap-4 flex-wrap">
        <div>
          <div className="text-[13.5px] font-medium text-[#F3F4F6]">复制到其他设备</div>
          <div className="text-[12px] text-[#8B92A0] mt-0.5">供应商和模型带到另一台电脑</div>
        </div>
        <div className="flex items-center gap-2">
          <MiraButton variant="secondary" onClick={handleExportPackage}>
            <Download size={13} />
            <span>导出配置包</span>
          </MiraButton>
          <MiraButton variant="ghost" onClick={() => importInputRef.current?.click()}>
            <Upload size={13} />
            <span>导入配置包</span>
          </MiraButton>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
      </MiraCard>
    </div>
  )
}
