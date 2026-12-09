// Source: milind-soni/OpenMausBot src/components/settings/SettingsWindow.tsx (类比重做，双栏布局骨架)
import { useCallback, useEffect, useState } from 'react'
import {
  Search, RefreshCw, Terminal, ShieldAlert, ShieldCheck, KeyRound,
  Plus, Trash2, Pencil, Check, ChevronRight, ArrowLeft, RotateCcw, Zap, Lock, Sparkles,
} from 'lucide-react'
import { useStore, type SettingsPageId } from '../store'
import { useBotStore } from '../stores/botStore'
import { useChatStreamStore } from '../stores/chatStreamStore'
import { UsageCostPage } from './UsageCostPage'
import {
  createVaultKey,
  deleteVaultKey,
  fetchLocalAgents,
  fetchModelRecommendations,
  fetchQuotaSummary,
  fetchVaultKeys,
  postModelFeedback,
  resetQuotaOverrides,
  testVaultKey,
  updateLocalAgentsApi,
  updateQuotaDefault,
  updateVaultKey,
} from '../api/skybotApi'
import type {
  ChannelQuotaSummary,
  LocalAgentsResponse,
  ModelRecommendationResponse,
  RecommendedModelItem,
  VaultListResponse,
  VaultProvider,
  VaultSecretMeta,
} from '../types/api'

const RECOMMEND_ROLES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'general', label: '综合' },
  { id: 'orchestrator', label: '主脑派活' },
  { id: 'coding', label: '写代码' },
  { id: 'writing', label: '方案文档' },
  { id: 'design', label: '做设计' },
  { id: 'analysis', label: '分析数据' },
]

// ── 设置页数据 ──────────────────────────────────────────────────────────────
type PageId = SettingsPageId

interface NavGroup {
  title: string
  pages: { id: PageId; label: string; keywords?: string }[]
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: '这个地点',
    pages: [
      { id: 'overview', label: '概览' },
      { id: 'devices', label: '设备' },
      { id: 'ai', label: '额度与通道', keywords: 'ai 额度 通道 模型 subscription local cli api' },
      { id: 'bots', label: 'Bots' },
      { id: 'vault', label: '保险库', keywords: 'vault 保险库 密钥 api key secrets' },
      { id: 'billing', label: '用量与成本', keywords: 'billing 花费 用量 成本 token usage ledger cost csv' },
      { id: 'import', label: '导入导出' },
      { id: 'storage', label: '存储' },
      { id: 'members', label: '成员' },
      { id: 'workspace', label: '工作区' },
      { id: 'features', label: '功能开关' },
    ],
  },
  {
    title: '你的账号',
    pages: [
      { id: 'account', label: '账号' },
      { id: 'plan', label: '套餐与账单' },
    ],
  },
  {
    title: '本应用',
    pages: [
      { id: 'app', label: '本应用' },
      { id: 'general', label: '通用' },
      { id: 'appearance', label: '外观' },
    ],
  },
]

const VAULT_PROVIDER_PRESETS: Record<
  VaultProvider,
  { label: string; defaultBaseUrl: string; modelHint: string }
> = {
  openai: { label: 'OpenAI (GPT)', defaultBaseUrl: 'https://api.openai.com/v1', modelHint: '如 gpt-5 / gpt-4o' },
  deepseek: { label: 'DeepSeek', defaultBaseUrl: 'https://api.deepseek.com/v1', modelHint: '如 deepseek-chat / deepseek-reasoner' },
  gemini: { label: 'Google Gemini', defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/', modelHint: '如 gemini-2.5-pro' },
  anthropic: { label: 'Anthropic Claude', defaultBaseUrl: 'https://api.anthropic.com/v1', modelHint: '如 claude-sonnet-4-6' },
  openai_compat: { label: 'OpenAI 兼容中转', defaultBaseUrl: '', modelHint: '如 gpt-6.2-sol 或中转模型名' },
}

// ── 子页内容 ────────────────────────────────────────────────────────────────

function SettingGroup({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <div className="mb-5">
      {label && <div className="text-[11px] font-semibold text-[#5a5a70] uppercase tracking-wider mb-2 px-1">{label}</div>}
      <div className="bg-[#14141a] border border-[#22222c] rounded-xl overflow-hidden">
        {children}
      </div>
    </div>
  )
}

function SettingRow({ label, value, children }: { label: string; value?: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3 border-b border-[#1a1a22] last:border-0 min-h-[52px]">
      <div className="flex-1 min-w-0">
        <div className="text-[14px] text-[#c8c8d8]">{label}</div>
        {value && <div className="text-[12px] text-[#5a5a70] mt-0.5">{value}</div>}
      </div>
      {children}
    </div>
  )
}

// 概览页
function OverviewPage() {
  return (
    <div>
      <SettingGroup label="这台电脑">
        <SettingRow label="Bot 数量" value="5 个 Bot 正在运行" />
        <SettingRow label="活跃会话" value="2 个会话" />
        <SettingRow label="版本" value="Skybot v1.0.0（开发中）" />
      </SettingGroup>
      <SettingGroup label="功能概览">
        <SettingRow label="流式对话" value="已启用 · SSE 协议" />
        <SettingRow label="知识库检索" value="已连接本机资料目录" />
        <SettingRow label="工具调用" value="已启用计算器与 MCP" />
      </SettingGroup>
    </div>
  )
}

// 账号页（T5）
function AccountPage() {
  return (
    <div>
      <SettingGroup>
        <div className="flex items-center gap-4 px-4 py-4">
          <div className="w-14 h-14 rounded-2xl bg-[#22222c] bg-cover bg-center flex-shrink-0"
            style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }} />
          <div className="flex-1 min-w-0">
            <div className="text-[16px] font-semibold text-[#e8e8f0]">Skyron</div>
            <div className="text-[13px] text-[#5a5a70] mt-0.5">软件工程学生</div>
          </div>
          <button type="button"
            className="px-3 py-1.5 text-[13px] text-[#c8c8d8] bg-[#22222c] border border-[#2e2e3a] rounded-lg hover:bg-[#2e2e3a] transition-colors duration-[180ms]">
            编辑
          </button>
        </div>
      </SettingGroup>
      <SettingGroup label="个人档案">
        <SettingRow label="显示名" value="Skyron" />
        <SettingRow label="关于我" value="软件工程学生，正在学习 AI 应用开发" />
      </SettingGroup>
      <SettingGroup label="已学事实">
        <div className="px-4 py-10 text-center text-[13px] text-[#3e3e4e]">
          暂无已学事实 — 和 Bot 对话后，记住的内容会出现在这里
        </div>
      </SettingGroup>
    </div>
  )
}

// 额度与通道总览页（P0-1 v1.1：双通道额度卡片 + 互不自动回落 + 单独覆盖回退 + P0-2 模型推荐引擎 + 本机 CLI 明细）
function AiPage({ onNavigate }: { onNavigate: (page: PageId) => void }) {
  const models = useChatStreamStore(s => s.models)
  const loadModels = useChatStreamStore(s => s.loadModels)
  const setSelectedModel = useChatStreamStore(s => s.setSelectedModel)
  const loadBots = useBotStore(s => s.loadBots)
  const [summary, setSummary] = useState<ChannelQuotaSummary | null>(null)
  const [localData, setLocalData] = useState<LocalAgentsResponse | null>(null)
  const [recRole, setRecRole] = useState<string>('general')
  const [recData, setRecData] = useState<ModelRecommendationResponse | null>(null)
  const [recLoading, setRecLoading] = useState(false)
  const [showExcluded, setShowExcluded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [switchingChannel, setSwitchingChannel] = useState(false)
  const [resettingOverrides, setResettingOverrides] = useState(false)
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  const refreshRecommendations = useCallback(async (role: string) => {
    setRecLoading(true)
    try {
      const rec = await fetchModelRecommendations({ role, limit: 3 })
      setRecData(rec)
    } catch {
      // 推荐面板降级，不影响额度设置页正常使用
    } finally {
      setRecLoading(false)
    }
  }, [])

  const refreshAll = useCallback(async () => {
    setLoading(true)
    try {
      const [sum, local] = await Promise.all([fetchQuotaSummary(), fetchLocalAgents()])
      setSummary(sum)
      setLocalData(local)
      void refreshRecommendations(recRole)
    } catch (err) {
      setActionMsg({ type: 'err', text: (err as Error).message })
    } finally {
      setLoading(false)
    }
  }, [recRole, refreshRecommendations])

  useEffect(() => { void refreshAll() }, [refreshAll])

  async function handleAdoptRecommended(item: RecommendedModelItem) {
    setActionMsg(null)
    try {
      await postModelFeedback({
        role: recRole,
        shown_models: (recData?.recommended ?? []).map(r => r.model_id),
        selected_model: item.model_id,
        selected_channel: item.channel,
        reason: item.reason,
      })
      if (item.channel === 'local_cli') {
        const updated = await updateQuotaDefault({
          default_channel: 'local_cli',
          default_agent: item.agent_id,
        })
        setSummary(updated)
      } else {
        const updated = await updateQuotaDefault({ default_channel: 'api' })
        setSummary(updated)
        setSelectedModel(item.model_id)
      }
      void refreshRecommendations(recRole)
      setActionMsg({
        type: 'ok',
        text: `已采用推荐：${item.display_name}（${item.channel === 'local_cli' ? '本机订阅' : 'API 按量'}），并记录选用反馈。`,
      })
    } catch (err) {
      setActionMsg({ type: 'err', text: (err as Error).message })
    }
  }

  async function handleSwitchDefaultChannel(channel: 'local_cli' | 'api') {
    if (switchingChannel) return
    setSwitchingChannel(true)
    setActionMsg(null)
    try {
      const updated = await updateQuotaDefault({ default_channel: channel })
      setSummary(updated)
      setActionMsg({
        type: 'ok',
        text: channel === 'local_cli'
          ? '已将全局默认切换为「本机订阅账号」（遇到异常不会自动改烧 API Key）。'
          : '已将全局默认切换为「API Key 按量通道」（互不自动回落）。',
      })
    } catch (err) {
      setActionMsg({ type: 'err', text: (err as Error).message })
    } finally {
      setSwitchingChannel(false)
    }
  }

  async function handleResetAllOverrides() {
    if (resettingOverrides) return
    setResettingOverrides(true)
    setActionMsg(null)
    try {
      const res = await resetQuotaOverrides()
      setSummary(res.summary)
      await Promise.all([loadBots(), loadModels()])
      setActionMsg({
        type: 'ok',
        text: res.reset_count > 0 ? `已将 ${res.reset_count} 个助手统一改回跟随全局默认。` : '当前没有需要改回的助手。',
      })
    } catch (err) {
      setActionMsg({ type: 'err', text: (err as Error).message })
    } finally {
      setResettingOverrides(false)
    }
  }

  async function handlePatch(patch: { default_agent?: string; default_permission?: string; enabled?: Record<string, boolean> }) {
    setActionMsg(null)
    try {
      const updated = await updateLocalAgentsApi(patch)
      setLocalData(updated)
      const freshSummary = await fetchQuotaSummary()
      setSummary(freshSummary)
    } catch (err) {
      setActionMsg({ type: 'err', text: (err as Error).message })
    }
  }

  const agentsList = summary?.local_cli.agents ?? localData?.agents ?? []
  const installedAgents = agentsList.filter(a => a.installed)
  const uninstalledAgents = agentsList.filter(a => !a.installed)
  const readyCount = summary?.local_cli.ready_count ?? installedAgents.filter(a => a.enabled && a.chat_supported).length
  const loggedInCount = summary?.local_cli.logged_in_count ?? 0
  const defaultChannel = summary?.default_channel ?? (readyCount > 0 ? 'local_cli' : 'api')
  const apiInfo = summary?.api
  const overrides = summary?.overrides ?? []

  return (
    <div className="flex flex-col gap-5">
      {/* 顶部防偷扣费原则条 */}
      <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#161616] border border-[#262626]">
        <div className="flex items-center gap-2 text-[12px] text-zinc-300">
          <ShieldCheck size={14} className="text-[#10B981] shrink-0" />
          <span>本机订阅账号与 API Key 按量通道<strong className="text-zinc-100 font-medium">互不自动回落</strong>，防止不知情扣费；单聊输入区可按会话临时切换。</span>
        </div>
        <button
          type="button"
          onClick={() => { void refreshAll() }}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0E1013] border border-[#262626] text-[11.5px] text-zinc-300 hover:text-zinc-100 hover:border-zinc-600 cursor-pointer shrink-0 transition-colors"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin text-[#10B981]' : ''} />
          <span>刷新检测</span>
        </button>
      </div>

      {actionMsg && (
        <div className={`px-3.5 py-2 rounded-xl border text-[12px] flex items-center justify-between gap-2 ${
          actionMsg.type === 'ok'
            ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#10B981]'
            : 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#FCA5A5]'
        }`}>
          <span>{actionMsg.text}</span>
          <button type="button" onClick={() => setActionMsg(null)} className="text-[11px] opacity-75 hover:opacity-100 cursor-pointer">
            关闭
          </button>
        </div>
      )}

      {/* 顶部双大卡并排（L1 全局默认通道） */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {/* 卡片 A：本机订阅账号 */}
        <div
          className={`rounded-xl bg-[#161616] border p-4 flex flex-col justify-between gap-3.5 transition-colors ${
            defaultChannel === 'local_cli'
              ? 'border-[#10B981]/60 shadow-[0_0_0_1px_rgba(16,185,129,0.12)]'
              : 'border-[#262626] hover:border-zinc-700'
          }`}
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[14.5px] font-semibold text-zinc-100">本机订阅账号</span>
                  <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[#10B981]/12 text-[#10B981] border border-[#10B981]/30">
                    不耗 API 费
                  </span>
                </div>
                <div className="text-[12px] text-zinc-400 mt-1">
                  {readyCount} 个 CLI 已就绪 · {loggedInCount} 个检测到本地登录态
                </div>
              </div>
              {defaultChannel === 'local_cli' ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#10B981] text-[#0A0A0A] shrink-0">
                  <Check size={11} strokeWidth={2.5} />
                  当前默认
                </span>
              ) : (
                <button
                  type="button"
                  disabled={switchingChannel}
                  onClick={() => { void handleSwitchDefaultChannel('local_cli') }}
                  className="text-[11.5px] px-2.5 py-1 rounded-lg bg-[#0E1013] border border-[#262626] text-zinc-200 hover:border-[#10B981]/60 hover:text-[#10B981] cursor-pointer shrink-0 transition-colors"
                >
                  设为默认
                </button>
              )}
            </div>

            {readyCount === 0 ? (
              <div className="rounded-lg bg-[#0E1013] border border-[#262626] px-3 py-2.5 text-[11.5px] text-zinc-400 leading-relaxed">
                未检测到可用订阅 CLI。可在终端安装并登录 <span className="font-mono text-zinc-200">agy</span> / <span className="font-mono text-zinc-200">codex</span> / <span className="font-mono text-zinc-200">claude</span> 后点击右上角「刷新检测」。
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {agentsList.filter(a => a.installed).map(a => (
                  <span
                    key={a.id}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11.5px] border ${
                      a.ready
                        ? 'bg-[#0E1013] border-[#262626] text-zinc-200'
                        : 'bg-[#0E1013]/60 border-[#222222] text-zinc-500'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${a.ready ? 'bg-[#10B981]' : 'bg-zinc-600'}`} />
                    <span>{a.name}</span>
                    {a.logged_in && <span className="text-[10px] text-[#10B981]/80">已登录</span>}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="pt-2.5 border-t border-[#222222] flex items-center justify-between gap-2">
            <span className="text-[11.5px] text-zinc-500">默认本地智能体</span>
            <select
              value={localData?.default_agent ?? summary?.local_cli.default_agent ?? 'codex'}
              onChange={e => { void handlePatch({ default_agent: e.target.value }) }}
              aria-label="默认本地智能体"
              className="h-7 px-2 rounded-lg bg-[#0E1013] border border-[#262626] text-[12px] text-zinc-200 outline-none focus:border-[#10B981]/60"
            >
              {installedAgents.length > 0 ? installedAgents.map(a => (
                <option key={a.id} value={a.id}>{a.name}</option>
              )) : <option value="codex">Codex</option>}
            </select>
          </div>
        </div>

        {/* 卡片 B：API Key 按量通道（纯只读概览 + 跳转 Vault，绝不放密钥编辑框） */}
        <div
          className={`rounded-xl bg-[#161616] border p-4 flex flex-col justify-between gap-3.5 transition-colors ${
            defaultChannel === 'api'
              ? 'border-[#10B981]/60 shadow-[0_0_0_1px_rgba(16,185,129,0.12)]'
              : 'border-[#262626] hover:border-zinc-700'
          }`}
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[14.5px] font-semibold text-zinc-100">API Key 按量通道</span>
                  <span className="text-[10.5px] px-2 py-0.5 rounded-full bg-[#F59E0B]/12 text-[#F59E0B] border border-[#F59E0B]/30">
                    按量计费
                  </span>
                </div>
                <div className="text-[12px] text-zinc-400 mt-1">
                  {apiInfo?.configured_count ?? 0} 个厂商已配置 · {apiInfo?.vault_key_count ?? 0} 把保险库密钥
                  {(apiInfo?.env_model_count ?? 0) > 0 && ` · .env ${apiInfo?.env_model_count} 档`}
                </div>
              </div>
              {defaultChannel === 'api' ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#10B981] text-[#0A0A0A] shrink-0">
                  <Check size={11} strokeWidth={2.5} />
                  当前默认
                </span>
              ) : (
                <button
                  type="button"
                  disabled={switchingChannel}
                  onClick={() => { void handleSwitchDefaultChannel('api') }}
                  className="text-[11.5px] px-2.5 py-1 rounded-lg bg-[#0E1013] border border-[#262626] text-zinc-200 hover:border-[#10B981]/60 hover:text-[#10B981] cursor-pointer shrink-0 transition-colors"
                >
                  设为默认
                </button>
              )}
            </div>

            {apiInfo?.vault_read_only && (
              <div className="rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/30 px-2.5 py-2 text-[11.5px] text-[#F59E0B] flex items-center gap-1.5">
                <ShieldAlert size={13} className="shrink-0" />
                <span>{apiInfo.vault_warning || '保险库已降级为只读状态'}</span>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              {(apiInfo?.active_keys ?? []).slice(0, 3).map(k => (
                <div
                  key={k.key_id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0E1013] border border-[#222222] text-[11.5px]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${k.enabled ? 'bg-[#10B981]' : 'bg-zinc-600'}`} />
                    <span className="text-zinc-200 truncate">{k.label}</span>
                    {k.default_model && <span className="text-zinc-500 font-mono truncate">· {k.default_model}</span>}
                  </div>
                  <span className="font-mono text-zinc-400 shrink-0">{k.masked_key}</span>
                </div>
              ))}
              {(apiInfo?.env_providers ?? []).map(ep => (
                <div
                  key={`env-${ep.provider}`}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0E1013] border border-[#222222] text-[11.5px]"
                >
                  <span className="text-zinc-300">.env · {ep.provider}</span>
                  <span className="text-zinc-500">{ep.model_count} 档已就绪</span>
                </div>
              ))}
              {(apiInfo?.active_keys.length ?? 0) === 0 && (apiInfo?.env_providers.length ?? 0) === 0 && (
                <div className="px-3 py-2.5 rounded-lg bg-[#0E1013] border border-[#222222] text-[11.5px] text-zinc-500">
                  尚未配置 API 密钥；当前共检测到 {models.length} 个全局模型接口
                </div>
              )}
            </div>
          </div>

          <div className="pt-2.5 border-t border-[#222222] flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-500 truncate" title={apiInfo?.vault_path_display}>
              仓库外存储：{apiInfo?.vault_path_display ?? '~/.skybot/secrets.json'}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('vault')}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#10B981] hover:text-[#34D399] cursor-pointer shrink-0 transition-colors"
            >
              <span>去保险库新增 / 管理</span>
              <ChevronRight size={13} />
            </button>
          </div>
        </div>
      </div>

      {/* L2 单 Bot 覆盖提示条 */}
      {overrides.length > 0 ? (
        <div className="rounded-xl bg-[#F59E0B]/8 border border-[#F59E0B]/30 px-4 py-3 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="text-[12.5px] text-zinc-200">
              <span className="text-[#F59E0B] font-medium">
                {overrides.map(o => o.target_name).join('、')}
              </span>
              <span className="ml-1">单独设了来源，不跟这里走</span>
            </div>
            <button
              type="button"
              disabled={resettingOverrides}
              onClick={() => { void handleResetAllOverrides() }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#161616] border border-[#F59E0B]/40 text-[11.5px] text-[#F59E0B] hover:bg-[#F59E0B]/15 cursor-pointer transition-colors"
            >
              <RotateCcw size={11} />
              <span>{resettingOverrides ? '恢复中…' : '都改回默认'}</span>
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {overrides.map(o => (
              <span
                key={o.target_id}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#161616] border border-[#262626] text-[11px] text-zinc-400"
              >
                <span className="text-zinc-200">{o.target_name}</span>
                <span>→</span>
                <span>{o.summary}</span>
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#161616] border border-[#262626] text-[12px] text-zinc-400">
          <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] shrink-0" />
          <span>所有助手当前均跟随全局默认通道（可在单个助手抽屉 › 智能体和模型 中单独覆盖）</span>
        </div>
      )}

      {/* P0-2 三层模型推荐引擎卡片 */}
      <div className="rounded-xl bg-[#161616] border border-[#262626] p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Sparkles size={14} className="text-[#10B981] shrink-0" />
            <span className="text-[13.5px] font-semibold text-zinc-100">模型推荐引擎</span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#0E1013] border border-[#262626] text-zinc-400">
              零额外 token · 规则 + 账本健康度
            </span>
          </div>
          <div className="flex items-center gap-1 flex-wrap">
            {RECOMMEND_ROLES.map(r => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setRecRole(r.id)
                  void refreshRecommendations(r.id)
                }}
                className={`px-2.5 py-1 rounded-lg text-[11.5px] transition-colors cursor-pointer ${
                  recRole === r.id
                    ? 'bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/40 font-medium'
                    : 'bg-[#0E1013] text-zinc-400 border border-[#262626] hover:text-zinc-200'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {recLoading && !recData && (
          <div className="py-4 text-center text-[12px] text-zinc-500">正在分析双通道可用模型…</div>
        )}

        {recData && !recData.fallback_mode && recData.recommended.length > 0 && (
          <div className="flex flex-col gap-2">
            {recData.recommended.map((item, idx) => (
              <div
                key={`${item.channel}-${item.agent_id}-${item.model_id}`}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#0E1013] border border-[#262626] hover:border-zinc-700 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#161616] border border-[#262626] text-zinc-300">
                      Top {idx + 1} · {item.score}分
                    </span>
                    <span className="text-[13px] font-semibold text-zinc-100 truncate">{item.display_name}</span>
                    <span className={`text-[10.5px] px-1.5 py-0.5 rounded border ${
                      item.channel === 'local_cli'
                        ? 'bg-[#10B981]/10 text-[#10B981] border-[#10B981]/30'
                        : 'bg-[#F59E0B]/10 text-[#F59E0B] border-[#F59E0B]/30'
                    }`}>
                      {item.channel === 'local_cli' ? `订阅 · ${item.agent_id}` : `API · ${item.provider}`}
                    </span>
                    {item.health_status === 'ok' && (
                      <span className="text-[10.5px] text-[#10B981]">最近调用正常</span>
                    )}
                    {item.tag_stale && (
                      <span className="text-[10.5px] text-[#F59E0B]">能力表待更新</span>
                    )}
                  </div>
                  <div className="text-[12px] text-zinc-400 mt-1 truncate">
                    {item.reason}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { void handleAdoptRecommended(item) }}
                  className="px-3 py-1.5 rounded-lg bg-[#161616] border border-[#10B981]/40 text-[12px] font-medium text-[#10B981] hover:bg-[#10B981]/15 cursor-pointer shrink-0 transition-colors"
                >
                  采用
                </button>
              </div>
            ))}
          </div>
        )}

        {recData && recData.fallback_mode && (
          <div className="rounded-xl bg-[#F59E0B]/8 border border-[#F59E0B]/30 p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <span className="text-[12px] text-[#F59E0B]">
                {recData.guidance || '当前暂无满足条件的推荐模型，以下仅列出可用选项（不硬推）。'}
              </span>
              <button
                type="button"
                onClick={() => onNavigate('vault')}
                className="inline-flex items-center gap-1 text-[11.5px] text-[#10B981] hover:underline cursor-pointer shrink-0"
              >
                <span>去保险库配置</span>
                <ChevronRight size={12} />
              </button>
            </div>
            {recData.available_only.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {recData.available_only.map(a => (
                  <span
                    key={`${a.channel}-${a.agent_id}-${a.model_id}`}
                    className="px-2 py-1 rounded-lg bg-[#0E1013] border border-[#262626] text-[11.5px] text-zinc-300"
                  >
                    {a.display_name}（{a.channel === 'local_cli' ? '订阅' : 'API'}）
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {recData && recData.excluded.length > 0 && (
          <div className="pt-1 border-t border-[#222222] text-[11.5px] text-zinc-500">
            <button
              type="button"
              onClick={() => setShowExcluded(v => !v)}
              className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              {showExcluded ? '收起已自动剔除通道' : `已自动剔除 ${recData.excluded.length} 项（未登录 / 调用异常 / 不符合硬约束）`}
            </button>
            {showExcluded && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {recData.excluded.map((ex, i) => (
                  <span
                    key={`${ex.channel}-${ex.model_id}-${i}`}
                    className="px-2 py-0.5 rounded bg-[#0E1013] border border-[#262626] text-[11px] text-zinc-400"
                  >
                    {ex.display_name}：{ex.reason}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 默认权限 + 已安装本机 CLI 明细开关（保留并统一视觉） */}
      <div>
        <div className="flex items-center justify-between mb-2 px-1">
          <div className="flex items-center gap-2">
            <span className="text-[13.5px] font-semibold text-zinc-100">本机 CLI 代理明细与默认权限</span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#161616] border border-[#262626] text-zinc-400">
              {localData ? `${localData.installed_count} 已检测` : '检测中…'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] text-zinc-500">默认权限：</span>
            <select
              value={localData?.default_permission ?? 'accept_edits'}
              onChange={e => { void handlePatch({ default_permission: e.target.value }) }}
              aria-label="默认权限档位"
              className="h-7 px-2 rounded-lg bg-[#0E1013] border border-[#262626] text-[12px] text-[#F59E0B] outline-none"
            >
              <option value="ask">手动审批（每次询问）</option>
              <option value="accept_edits">智能护航（高危询问）</option>
              <option value="full_access">完全访问（自动放行）</option>
            </select>
          </div>
        </div>

        <div className="bg-[#161616] border border-[#262626] rounded-xl overflow-hidden">
          {installedAgents.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-zinc-500">
              {loading ? '正在扫描本机已安装的官方 CLI…' : '暂未检测到本机 CLI Agent（可安装 agy / claude / codex / gemini 后点刷新检测）'}
            </div>
          ) : installedAgents.map(agent => (
            <div
              key={agent.id}
              className="flex items-center gap-3 px-4 py-3 border-b border-[#222222] last:border-0 hover:bg-white/[0.02] transition-colors"
            >
              <div className="w-8 h-8 rounded-lg bg-[#0E1013] border border-[#262626] flex items-center justify-center shrink-0">
                <Terminal size={14} className={agent.enabled ? 'text-[#10B981]' : 'text-zinc-500'} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[13.5px] font-medium text-zinc-100">{agent.name}</span>
                  {agent.chat_supported && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#10B981]/10 text-[#10B981] border border-[#10B981]/30">
                      支持订阅直连聊天
                    </span>
                  )}
                </div>
                <div className="text-[11.5px] font-mono text-zinc-500 truncate mt-0.5" title={agent.executable_path ?? ''}>
                  {agent.launch_preview}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="inline-flex items-center rounded-lg bg-[#0E1013] border border-[#262626] p-0.5 text-[11px]">
                  <span className={`px-2 py-0.5 rounded-md ${agent.chat_supported ? 'bg-[#22262C] text-zinc-100' : 'text-zinc-600'}`}>
                    聊天
                  </span>
                  <span className="px-2 py-0.5 text-zinc-500">CLI</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={agent.enabled}
                  aria-label={`开关 ${agent.name}`}
                  onClick={() => { void handlePatch({ enabled: { [agent.id]: !agent.enabled } }) }}
                  className={`w-9 h-5 rounded-full relative transition-colors cursor-pointer ${
                    agent.enabled ? 'bg-[#10B981]' : 'bg-[#262626]'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-4 h-4 rounded-full transition-all bg-white ${
                      agent.enabled ? 'right-0.5' : 'left-0.5'
                    }`}
                  />
                </button>
              </div>
            </div>
          ))}
        </div>

        {uninstalledAgents.length > 0 && (
          <div className="mt-2 px-1 text-[11.5px] text-zinc-500">
            未检测到：{uninstalledAgents.map(a => a.name).join('、')}
          </div>
        )}
      </div>
    </div>
  )
}

// 保险库 Vault 页（仓库外 ~/.skybot/secrets.json 唯一写入点）
function VaultPage({ onNavigate }: { onNavigate: (page: PageId) => void }) {
  const loadModels = useChatStreamStore(s => s.loadModels)
  const [vault, setVault] = useState<VaultListResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  // 新增 / 编辑表单状态（保存成功后立即清空 apiKey）
  const [formOpen, setFormOpen] = useState(false)
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null)
  const [provider, setProvider] = useState<VaultProvider>('openai')
  const [label, setLabel] = useState('')
  const [baseUrl, setBaseUrl] = useState(VAULT_PROVIDER_PRESETS.openai.defaultBaseUrl)
  const [defaultModel, setDefaultModel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const refreshVault = useCallback(async () => {
    setLoading(true)
    try {
      const data = await fetchVaultKeys()
      setVault(data)
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refreshVault() }, [refreshVault])

  function openCreateForm() {
    setEditingKeyId(null)
    setProvider('openai')
    setLabel('')
    setBaseUrl(VAULT_PROVIDER_PRESETS.openai.defaultBaseUrl)
    setDefaultModel('')
    setApiKey('')
    setFormOpen(true)
    setNotice(null)
  }

  function openEditForm(item: VaultSecretMeta) {
    setEditingKeyId(item.key_id)
    setProvider(item.provider)
    setLabel(item.label)
    setBaseUrl(item.base_url)
    setDefaultModel(item.default_model ?? '')
    setApiKey('') // 永不回显明文：留空保留原密钥，填写即替换
    setFormOpen(true)
    setNotice(null)
  }

  function handleProviderChange(nextProv: VaultProvider) {
    setProvider(nextProv)
    if (!editingKeyId) {
      setBaseUrl(VAULT_PROVIDER_PRESETS[nextProv].defaultBaseUrl)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitting || vault?.read_only) return
    if (!editingKeyId && !apiKey.trim()) {
      setNotice({ type: 'err', text: '请输入 API Key。' })
      return
    }
    setSubmitting(true)
    setNotice(null)
    try {
      if (editingKeyId) {
        const updated = await updateVaultKey(editingKeyId, {
          provider,
          label: label.trim() || provider.toUpperCase(),
          base_url: baseUrl.trim(),
          default_model: defaultModel.trim() || null,
          ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
        })
        setNotice({ type: 'ok', text: `已更新密钥 ${updated.label}（${updated.masked_key}）。` })
      } else {
        const created = await createVaultKey({
          provider,
          api_key: apiKey.trim(),
          label: label.trim() || provider.toUpperCase(),
          base_url: baseUrl.trim(),
          default_model: defaultModel.trim() || null,
          enabled: true,
        })
        setNotice({ type: 'ok', text: `已安全保存至仓库外保险库（${created.masked_key}）。` })
      }
      setApiKey('')
      setFormOpen(false)
      setEditingKeyId(null)
      await refreshVault()
      void loadModels()
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message })
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleEnabled(item: VaultSecretMeta) {
    if (vault?.read_only) return
    try {
      await updateVaultKey(item.key_id, { enabled: !item.enabled })
      await refreshVault()
      void loadModels()
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message })
    }
  }

  async function handleTest(item: VaultSecretMeta) {
    if (testingId) return
    setTestingId(item.key_id)
    setNotice(null)
    try {
      const res = await testVaultKey(item.key_id)
      setNotice({
        type: res.ok ? 'ok' : 'err',
        text: `${item.label}：${res.message}（${res.latency_ms}ms）`,
      })
      await refreshVault()
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message })
    } finally {
      setTestingId(null)
    }
  }

  async function handleDelete(keyId: string) {
    if (vault?.read_only) return
    try {
      await deleteVaultKey(keyId)
      setConfirmDeleteId(null)
      setNotice({ type: 'ok', text: '已从仓库外保险库删除该密钥。' })
      await refreshVault()
      void loadModels()
    } catch (err) {
      setNotice({ type: 'err', text: (err as Error).message })
    }
  }

  const keys = vault?.keys ?? []
  const isReadOnly = !!vault?.read_only

  return (
    <div className="flex flex-col gap-4">
      {/* 顶部仓库外安全说明栏 */}
      <div className="rounded-xl bg-[#161616] border border-[#262626] p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#10B981]/10 border border-[#10B981]/30 flex items-center justify-center shrink-0">
              <KeyRound size={15} className="text-[#10B981]" />
            </div>
            <div>
              <div className="text-[14px] font-semibold text-zinc-100">仓库外安全保险库</div>
              <div className="text-[11.5px] text-zinc-400">
                唯一路径：<span className="font-mono text-zinc-200">{vault?.vault_path_display ?? '~/.skybot/secrets.json'}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('ai')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0E1013] border border-[#262626] text-[12px] text-zinc-300 hover:text-zinc-100 cursor-pointer transition-colors"
            >
              <ArrowLeft size={13} />
              <span>返回额度与通道</span>
            </button>
            <button
              type="button"
              disabled={isReadOnly}
              onClick={openCreateForm}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#10B981] text-[#0A0A0A] text-[12px] font-semibold hover:bg-[#34D399] disabled:opacity-40 cursor-pointer transition-colors"
            >
              <Plus size={13} strokeWidth={2.5} />
              <span>新增 API Key</span>
            </button>
          </div>
        </div>
        <div className="text-[11.5px] text-zinc-400 leading-relaxed flex items-center gap-2">
          <Lock size={12} className="text-[#10B981] shrink-0" />
          <span>密钥仅储存在用户主目录，绝不写入项目代码仓库或 `.env`；保存后永久只展示脱敏尾号，支持随用随测。</span>
        </div>
      </div>

      {/* 只读降级告警条 */}
      {isReadOnly && (
        <div className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/40 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-[12.5px] text-[#F59E0B]">
            <ShieldAlert size={15} className="shrink-0" />
            <span>{vault?.warning || '保险库处于只读保护模式，已禁止写入且绝不回退写入 .env。'}</span>
          </div>
          <button
            type="button"
            onClick={() => { void refreshVault() }}
            className="px-2.5 py-1 rounded-lg bg-[#161616] border border-[#F59E0B]/40 text-[11.5px] text-[#F59E0B] cursor-pointer shrink-0"
          >
            重新检查
          </button>
        </div>
      )}

      {notice && (
        <div className={`px-3.5 py-2 rounded-xl border text-[12px] flex items-center justify-between gap-2 ${
          notice.type === 'ok'
            ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#10B981]'
            : 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#FCA5A5]'
        }`}>
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-[11px] opacity-75 hover:opacity-100 cursor-pointer">
            关闭
          </button>
        </div>
      )}

      {/* 新增 / 替换密钥表单 */}
      {formOpen && (
        <form
          onSubmit={e => { void handleSubmit(e) }}
          className="rounded-xl bg-[#161616] border border-[#10B981]/40 p-4 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between">
            <div className="text-[13.5px] font-semibold text-zinc-100">
              {editingKeyId ? '编辑 / 替换密钥' : '新增仓库外 API Key'}
            </div>
            <button
              type="button"
              onClick={() => { setFormOpen(false); setApiKey(''); setEditingKeyId(null) }}
              className="text-[12px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              取消
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[11.5px] text-zinc-400">厂商类型</span>
              <select
                value={provider}
                onChange={e => handleProviderChange(e.target.value as VaultProvider)}
                className="h-9 px-2.5 rounded-lg bg-[#0E1013] border border-[#262626] text-[12.5px] text-zinc-100 outline-none focus:border-[#10B981]"
              >
                {(Object.keys(VAULT_PROVIDER_PRESETS) as VaultProvider[]).map(p => (
                  <option key={p} value={p}>{VAULT_PROVIDER_PRESETS[p].label}</option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11.5px] text-zinc-400">名称备注</span>
              <input
                type="text"
                value={label}
                onChange={e => setLabel(e.target.value)}
                placeholder="例如：个人 DeepSeek 备用 / GPT 中转"
                className="h-9 px-3 rounded-lg bg-[#0E1013] border border-[#262626] text-[12.5px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11.5px] text-zinc-400">Base URL</span>
              <input
                type="url"
                value={baseUrl}
                onChange={e => setBaseUrl(e.target.value)}
                placeholder="https://..."
                required={provider === 'openai_compat'}
                className="h-9 px-3 rounded-lg bg-[#0E1013] border border-[#262626] text-[12.5px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11.5px] text-zinc-400">默认模型（填写后自动加入可选模型表）</span>
              <input
                type="text"
                value={defaultModel}
                onChange={e => setDefaultModel(e.target.value)}
                placeholder={VAULT_PROVIDER_PRESETS[provider].modelHint}
                className="h-9 px-3 rounded-lg bg-[#0E1013] border border-[#262626] text-[12.5px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] text-zinc-400">
              API Key{editingKeyId ? '（安全起见不回显原密钥；留空保持不变，输入新值即替换）' : ''}
            </span>
            <input
              type="password"
              autoComplete="new-password"
              value={apiKey}
              onChange={e => setApiKey(e.target.value)}
              placeholder={editingKeyId ? '留空保持原密钥不变，输入新值即替换' : 'sk-...'}
              required={!editingKeyId}
              className="h-9 px-3 rounded-lg bg-[#0E1013] border border-[#262626] text-[12.5px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="submit"
              disabled={submitting || isReadOnly}
              className="px-4 py-1.5 rounded-lg bg-[#10B981] text-[#0A0A0A] text-[12.5px] font-semibold hover:bg-[#34D399] disabled:opacity-40 cursor-pointer transition-colors"
            >
              {submitting ? '保存中…' : editingKeyId ? '保存修改' : '存入保险库'}
            </button>
          </div>
        </form>
      )}

      {/* 密钥条目列表（仅展示脱敏 masked_key） */}
      <div className="rounded-xl bg-[#161616] border border-[#262626] overflow-hidden">
        {keys.length === 0 ? (
          <div className="px-4 py-10 text-center flex flex-col items-center gap-2">
            <KeyRound size={24} className="text-zinc-600" />
            <div className="text-[13.5px] text-zinc-300">
              {loading ? '正在读取仓库外保险库…' : '保险库里还没有 API Key'}
            </div>
            <div className="text-[12px] text-zinc-500">
              点击右上角「新增 API Key」，密钥将安全存入 `~/.skybot/secrets.json` 并在模型列表实时生效。
            </div>
          </div>
        ) : keys.map(item => (
          <div
            key={item.key_id}
            className="px-4 py-3.5 border-b border-[#222222] last:border-0 flex flex-col gap-2 hover:bg-white/[0.015] transition-colors"
          >
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[13.5px] font-medium text-zinc-100 truncate">{item.label}</span>
                <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[#0E1013] border border-[#262626] text-zinc-400 uppercase">
                  {item.provider}
                </span>
                <span className="font-mono text-[12px] text-[#F59E0B] bg-[#F59E0B]/10 border border-[#F59E0B]/25 px-2 py-0.5 rounded">
                  {item.masked_key}
                </span>
                {item.default_model && (
                  <span className="font-mono text-[11.5px] text-[#10B981] truncate">
                    {item.default_model}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={testingId === item.key_id}
                  onClick={() => { void handleTest(item) }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0E1013] border border-[#262626] text-[11.5px] text-zinc-200 hover:border-[#10B981]/60 hover:text-[#10B981] cursor-pointer transition-colors"
                >
                  <Zap size={11} className={testingId === item.key_id ? 'animate-pulse text-[#F59E0B]' : 'text-[#10B981]'} />
                  <span>{testingId === item.key_id ? '测试中…' : '测连通'}</span>
                </button>

                <button
                  type="button"
                  disabled={isReadOnly}
                  onClick={() => openEditForm(item)}
                  title="编辑 / 替换密钥"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0E1013] border border-[#262626] text-[11.5px] text-zinc-300 hover:text-zinc-100 disabled:opacity-40 cursor-pointer transition-colors"
                >
                  <Pencil size={11} />
                  <span>编辑</span>
                </button>

                {confirmDeleteId === item.key_id ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => { void handleDelete(item.key_id) }}
                      className="px-2 py-1 rounded-lg bg-[#EF4444] text-white text-[11px] font-medium cursor-pointer"
                    >
                      确认删除
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2 py-1 rounded-lg bg-[#0E1013] border border-[#262626] text-[11px] text-zinc-400 cursor-pointer"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isReadOnly}
                    onClick={() => setConfirmDeleteId(item.key_id)}
                    title="删除密钥"
                    className="p-1.5 rounded-lg bg-[#0E1013] border border-[#262626] text-zinc-400 hover:text-[#FCA5A5] disabled:opacity-40 cursor-pointer transition-colors"
                  >
                    <Trash2 size={12} />
                  </button>
                )}

                <button
                  type="button"
                  role="switch"
                  aria-checked={item.enabled}
                  disabled={isReadOnly}
                  onClick={() => { void handleToggleEnabled(item) }}
                  title={item.enabled ? '已启用' : '已停用'}
                  className={`w-8 h-4.5 rounded-full relative transition-colors cursor-pointer disabled:opacity-40 ${
                    item.enabled ? 'bg-[#10B981]' : 'bg-[#262626]'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white transition-all ${
                      item.enabled ? 'right-0.5' : 'left-0.5'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500 flex-wrap">
              <span className="font-mono truncate">
                {item.key_id} · {item.base_url}
              </span>
              {item.last_test_message && (
                <span className={item.last_test_status === 'ok' ? 'text-[#10B981]' : 'text-[#FCA5A5]'}>
                  {item.last_test_message}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// Bots 页
function BotsPage() {
  const bots = [
    { name: 'Bot 甲', role: '全线助手 · 擅长调度' },
    { name: 'Bot 乙', role: '前端专家 · 界面优化' },
    { name: 'Bot 丙', role: '研究员 · 知识检索' },
    { name: 'Bot 丁', role: '测试工程师' },
    { name: 'Bot 戊', role: '文档助手' },
  ]
  return (
    <div>
      <SettingGroup label={`Bot 列表 · ${bots.length} 个`}>
        {bots.map(bot => (
          <div key={bot.name} className="flex items-center gap-3 px-4 py-3 border-b border-[#1a1a22] last:border-0 hover:bg-[#22222c] cursor-pointer transition-colors duration-[180ms]">
            <div className="w-9 h-9 rounded-xl bg-[#22222c] bg-cover bg-center flex-shrink-0"
              style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }} />
            <div className="flex-1 min-w-0">
              <div className="text-[14px] text-[#c8c8d8] font-medium">{bot.name}</div>
              <div className="text-[12px] text-[#5a5a70]">{bot.role}</div>
            </div>
          </div>
        ))}
      </SettingGroup>
    </div>
  )
}

// 本应用页
function AppPage() {
  return (
    <div>
      <SettingGroup label="版本">
        <SettingRow label="Skybot" value="v1.0.0 · 开发构建" />
      </SettingGroup>
      <SettingGroup label="操作">
        <SettingRow label="发送键" value="Enter 发送，Shift+Enter 换行" />
        <SettingRow label="语言" value="简体中文" />
      </SettingGroup>
      <SettingGroup label="关于">
        <SettingRow label="帮助" />
        <SettingRow label="反馈" />
      </SettingGroup>
    </div>
  )
}

// 外观页
function AppearancePage() {
  return (
    <div>
      <SettingGroup label="主题">
        <div className="px-4 py-6 text-center text-[13px] text-[#3e3e4e]">
          主题切换功能将在后续阶段开放
        </div>
      </SettingGroup>
    </div>
  )
}

// 通用页
function GeneralPage() {
  return (
    <div>
      <SettingGroup label="通知">
        <SettingRow label="任务需要你处理时通知">
          <div className="w-9 h-5 rounded-full bg-[#7c9ef8] relative cursor-pointer">
            <div className="absolute right-0.5 top-0.5 w-4 h-4 rounded-full bg-white" />
          </div>
        </SettingRow>
        <SettingRow label="任务完成时通知">
          <div className="w-9 h-5 rounded-full bg-[#7c9ef8] relative cursor-pointer">
            <div className="absolute right-0.5 top-0.5 w-4 h-4 rounded-full bg-white" />
          </div>
        </SettingRow>
        <SettingRow label="任务未能完成时通知">
          <div className="w-9 h-5 rounded-full bg-[#22222c] relative cursor-pointer">
            <div className="absolute left-0.5 top-0.5 w-4 h-4 rounded-full bg-[#5a5a70]" />
          </div>
        </SettingRow>
      </SettingGroup>
    </div>
  )
}

// WIP 页（其余尚未实现的页面）
function WipSettingPage({ label }: { label: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-center">
      <div className="text-[32px]">🚧</div>
      <div className="text-[15px] font-semibold text-[#c8c8d8]">{label}</div>
      <div className="text-[13px] text-[#3e3e4e]">建设中，敬请期待</div>
    </div>
  )
}

function PageContent({ id, onNavigate }: { id: PageId; onNavigate: (p: PageId) => void }) {
  switch (id) {
    case 'overview': return <OverviewPage />
    case 'account': return <AccountPage />
    case 'ai': return <AiPage onNavigate={onNavigate} />
    case 'vault': return <VaultPage onNavigate={onNavigate} />
    case 'billing': return <UsageCostPage />
    case 'bots': return <BotsPage />
    case 'app': return <AppPage />
    case 'general': return <GeneralPage />
    case 'appearance': return <AppearancePage />
    default: return <WipSettingPage label={NAV_GROUPS.flatMap(g => g.pages).find(p => p.id === id)?.label ?? id} />
  }
}

// ── 导航左栏 ────────────────────────────────────────────────────────────────
function SettingsNav({ activePage, onSelect, query, onQuery }: {
  activePage: PageId
  onSelect: (id: PageId) => void
  query: string
  onQuery: (q: string) => void
}) {
  const allPages = NAV_GROUPS.flatMap(g => g.pages)
  const cleanQuery = query.trim().toLowerCase()
  const filtered = cleanQuery
    ? allPages.filter(p =>
        p.label.toLowerCase().includes(cleanQuery)
        || (p.keywords?.toLowerCase().includes(cleanQuery) ?? false),
      )
    : null

  return (
    <div className="flex flex-col h-full">
      {/* Search */}
      <div className="px-3 py-2 flex-shrink-0">
        <div className="flex items-center gap-2 px-3 py-1.5 bg-[#1a1a22] border border-[#22222c] rounded-lg">
          <Search size={13} strokeWidth={1.5} className="text-[#3e3e4e] flex-shrink-0" />
          <input
            type="text"
            placeholder="搜索设置…"
            value={query}
            onChange={e => onQuery(e.target.value)}
            className="flex-1 bg-transparent text-[13px] text-[#c8c8d8] placeholder:text-[#3e3e4e] outline-none"
          />
        </div>
      </div>

      {/* Nav items */}
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {filtered ? (
          <div className="mt-1">
            {filtered.length === 0
              ? <div className="px-3 py-4 text-[12px] text-[#3e3e4e] text-center">无匹配项</div>
              : filtered.map(p => (
                <button key={p.id} type="button" onClick={() => { onSelect(p.id); onQuery('') }}
                  className={`w-full text-left flex items-center px-3 py-[7px] rounded-lg text-[13px] leading-5 transition-colors duration-[180ms] ${activePage === p.id ? 'bg-[#22222c] text-[#e8e8f0]' : 'text-[#c8c8d8] hover:bg-[#1a1a22] hover:text-[#e8e8f0]'}`}>
                  {p.label}
                </button>
              ))
            }
          </div>
        ) : (
          NAV_GROUPS.map(g => (
            <div key={g.title} className="mt-3 first:mt-1">
              <div className="px-3 py-1 text-[11px] font-semibold text-[#3e3e4e] uppercase tracking-wider">{g.title}</div>
              {g.pages.map(p => (
                <button key={p.id} type="button" onClick={() => onSelect(p.id)}
                  className={`w-full text-left flex items-center px-3 py-[7px] rounded-lg text-[13px] leading-5 transition-colors duration-[180ms] ${activePage === p.id ? 'bg-[#22222c] text-[#e8e8f0] font-medium' : 'text-[#c8c8d8] hover:bg-[#1a1a22] hover:text-[#e8e8f0]'}`}>
                  {p.label}
                </button>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  )
}

// ── 设置页主体（T1：两栏布局） ───────────────────────────────────────────────
export function SettingsPage() {
  const activePage = useStore(s => s.settingsPage)
  const setActivePage = useStore(s => s.setSettingsPage)
  const [query, setQuery] = useState('')
  const activeLabel = NAV_GROUPS.flatMap(g => g.pages).find(p => p.id === activePage)?.label ?? ''

  return (
    <div className="flex flex-1 overflow-hidden bg-[#0e0e11]">
      {/* Left nav */}
      <div className="w-[220px] flex-shrink-0 border-r border-[#1a1a22] bg-[#0e0e11] flex flex-col overflow-hidden">
        <div className="flex-shrink-0 px-4 pt-5 pb-2">
          <div className="text-[15px] font-semibold text-[#e8e8f0]">设置</div>
        </div>
        <SettingsNav activePage={activePage} onSelect={setActivePage} query={query} onQuery={setQuery} />
      </div>

      {/* Right content */}
      <div className="flex-1 overflow-y-auto flex flex-col min-w-0">
        <header className="flex-shrink-0 px-6 pt-5 pb-3 border-b border-[#1a1a22]">
          <div className="text-[17px] font-semibold text-[#e8e8f0]">{activeLabel}</div>
        </header>
        <div className={`flex-1 px-6 py-4 ${activePage === 'billing' ? 'max-w-[1040px]' : 'max-w-[780px]'}`}>
          <PageContent id={activePage} onNavigate={setActivePage} />
        </div>
      </div>
    </div>
  )
}
