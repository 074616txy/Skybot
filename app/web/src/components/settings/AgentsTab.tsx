import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight, RefreshCw, Sparkles, Terminal, User, Cpu, Globe } from 'lucide-react'
import { fetchLocalAgents, fetchQuotaSummary, updateLocalAgentsApi } from '../../api/skybotApi'
import type { ChannelQuotaSummary, LocalAgentItem, LocalAgentsResponse } from '../../types/api'
import { useSettingsStore, type AgentSourceMode } from '../../stores/settingsStore'
import {
  MiraButton,
  MiraCard,
  MiraSectionTitle,
  MiraSegmented,
  MiraSelect,
  MiraSettingRow,
  MiraToggle,
} from './SettingsPrimitives'

interface AgentDisplayItem {
  id: string
  name: string
  version: string
  subtitle: string
  installed: boolean
  loggedIn: boolean
  enabled: boolean
  brandBg: string
  brandColor: string
  brandGlyph: string
  usage5h?: { pct: number; reset: string }
  usage7d?: { pct: number; reset: string }
  executablePath?: string | null
  launchPreview?: string
}

const FALLBACK_AGENTS: AgentDisplayItem[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    version: 'v2.1.339',
    subtitle: 'Bypass · 本机订阅',
    installed: true,
    loggedIn: true,
    enabled: true,
    brandBg: '#F8FAFC',
    brandColor: '#D97757',
    brandGlyph: '✳',
    launchPreview: 'claude --permission-mode acceptEdits',
  },
  {
    id: 'codex',
    name: 'Codex',
    version: 'v0.177.4',
    subtitle: 'Bypass · 本机订阅',
    installed: true,
    loggedIn: true,
    enabled: true,
    brandBg: '#F8FAFC',
    brandColor: '#111827',
    brandGlyph: '◎',
    usage5h: { pct: 11, reset: '2h 23m' },
    usage7d: { pct: 16, reset: '4d 22h' },
    launchPreview: 'codex --full-auto',
  },
  {
    id: 'agy',
    name: 'Antigravity',
    version: 'v1.5.25',
    subtitle: '已登录 · 订阅主力',
    installed: true,
    loggedIn: true,
    enabled: true,
    brandBg: '#F8FAFC',
    brandColor: '#3B82F6',
    brandGlyph: 'A',
    usage5h: { pct: 28, reset: '2h 22m' },
    usage7d: { pct: 7, reset: '6d 21h' },
    launchPreview: 'agy --workspace .',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    version: 'v3.2',
    subtitle: 'API 兼容通道',
    installed: true,
    loggedIn: false,
    enabled: true,
    brandBg: '#F8FAFC',
    brandColor: '#2563EB',
    brandGlyph: 'D',
    launchPreview: 'api://deepseek-chat',
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    version: 'v1.6.1',
    subtitle: '本机 CLI / API',
    installed: false,
    loggedIn: false,
    enabled: false,
    brandBg: '#F8FAFC',
    brandColor: '#6366F1',
    brandGlyph: '✦',
    launchPreview: 'gemini',
  },
]

function brandStyleFor(id: string): { bg: string; color: string; glyph: string } {
  const k = id.toLowerCase()
  if (k.includes('claude')) return { bg: '#F8FAFC', color: '#D97757', glyph: '✳' }
  if (k.includes('codex') || k.includes('openai')) return { bg: '#F8FAFC', color: '#111827', glyph: '◎' }
  if (k.includes('agy') || k.includes('antigravity')) return { bg: '#F8FAFC', color: '#3B82F6', glyph: 'A' }
  if (k.includes('deep')) return { bg: '#F8FAFC', color: '#2563EB', glyph: 'D' }
  if (k.includes('gemini')) return { bg: '#F8FAFC', color: '#6366F1', glyph: '✦' }
  return { bg: '#2B303A', color: '#E5E7EB', glyph: id.slice(0, 1).toUpperCase() || 'B' }
}

function mapBackendAgents(
  local: LocalAgentsResponse | null,
  quota: ChannelQuotaSummary | null,
): AgentDisplayItem[] {
  const raw = (quota?.local_cli.agents ?? local?.agents ?? []) as LocalAgentItem[]
  if (raw.length === 0) return FALLBACK_AGENTS
  return raw.map(a => {
    const brand = brandStyleFor(a.id)
    const loggedIn = Boolean(a.logged_in)
    return {
      id: a.id,
      name: a.name,
      version: a.installed ? '已安装' : '未安装',
      subtitle: a.installed
        ? `${loggedIn ? '已登录' : '本机 CLI'}${a.chat_supported ? ' · 支持直连对话' : ''}`
        : '未在 PATH 中检测到可执行文件',
      installed: a.installed,
      loggedIn,
      enabled: a.enabled,
      brandBg: brand.bg,
      brandColor: brand.color,
      brandGlyph: brand.glyph,
      executablePath: a.executable_path,
      launchPreview: a.launch_preview,
    }
  })
}

export function AgentsTab() {
  const defaultAgentId = useSettingsStore(s => s.defaultAgentId)
  const autoUpdateAgents = useSettingsStore(s => s.autoUpdateAgents)
  const strictSelectedModel = useSettingsStore(s => s.strictSelectedModel)
  const agentSortMode = useSettingsStore(s => s.agentSortMode)
  const agentFilter = useSettingsStore(s => s.agentFilter)
  const agentOverrides = useSettingsStore(s => s.agentOverrides)
  const updateSettings = useSettingsStore(s => s.updateSettings)
  const setAgentOverride = useSettingsStore(s => s.setAgentOverride)

  const [localData, setLocalData] = useState<LocalAgentsResponse | null>(null)
  const [quotaData, setQuotaData] = useState<ChannelQuotaSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [local, quota] = await Promise.all([
        fetchLocalAgents().catch(() => null),
        fetchQuotaSummary().catch(() => null),
      ])
      if (local) {
        setLocalData(local)
        if (local.default_agent) {
          updateSettings({ defaultAgentId: local.default_agent })
        }
      }
      if (quota) setQuotaData(quota)
    } finally {
      setLoading(false)
    }
  }, [updateSettings])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const allAgents = useMemo(
    () => mapBackendAgents(localData, quotaData),
    [localData, quotaData],
  )

  const visibleAgents = useMemo(() => {
    let list = [...allAgents]
    if (agentFilter === 'available') {
      list = list.filter(a => a.installed || a.enabled)
    } else if (agentFilter === 'installed') {
      list = list.filter(a => a.installed)
    }
    if (agentSortMode === 'frequent') {
      list.sort((a, b) => {
        if (a.id === defaultAgentId) return -1
        if (b.id === defaultAgentId) return 1
        if (a.installed !== b.installed) return a.installed ? -1 : 1
        return Number(b.enabled) - Number(a.enabled)
      })
    }
    return list
  }, [allAgents, agentFilter, agentSortMode, defaultAgentId])

  async function handleSelectDefaultAgent(nextId: string) {
    updateSettings({ defaultAgentId: nextId })
    try {
      const updated = await updateLocalAgentsApi({ default_agent: nextId })
      setLocalData(updated)
      setNotice(`默认智能体已切换为 ${allAgents.find(a => a.id === nextId)?.name ?? nextId}`)
    } catch {
      setNotice(`已在本地保存默认智能体：${allAgents.find(a => a.id === nextId)?.name ?? nextId}`)
    }
  }

  async function handleToggleMenuEnabled(agent: AgentDisplayItem, next: boolean) {
    setAgentOverride(agent.id, { menuVisible: next })
    try {
      const updated = await updateLocalAgentsApi({ enabled: { [agent.id]: next } })
      setLocalData(updated)
    } catch {
      // local state already persisted
    }
  }

  const effectiveDefault = allAgents.some(a => a.id === defaultAgentId)
    ? defaultAgentId
    : (allAgents[0]?.id ?? 'claude')

  return (
    <div className="flex flex-col gap-6">
      {notice && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-[8px] bg-[#1F2329] border border-white/[0.08] text-[12px] text-[#D1D5DB]">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[#9CA3AF] hover:text-white text-[11.5px] cursor-pointer"
          >
            关闭
          </button>
        </div>
      )}

      {/* 顶部「新会话」设置卡片 */}
      <section>
        <MiraSectionTitle title="新会话" />
        <MiraCard>
          <MiraSettingRow
            title="默认智能体"
            description="新会话默认使用的智能体（作为主协调者 / 默认调度形态）"
          >
            <MiraSelect
              ariaLabel="默认智能体"
              value={effectiveDefault}
              onChange={v => { void handleSelectDefaultAgent(v) }}
              options={allAgents.map(a => ({ value: a.id, label: a.name }))}
              className="min-w-[180px]"
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="自动更新"
            description="智能体空闲时自动升级"
          >
            <MiraToggle
              checked={autoUpdateAgents}
              onChange={v => updateSettings({ autoUpdateAgents: v })}
              ariaLabel="自动更新"
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="只用我选的模型"
            description="智能体或服务商临时换用其他模型时，回复会标出「已自动路由」；打开后这样的一轮会直接停下"
          >
            <MiraToggle
              checked={strictSelectedModel}
              onChange={v => updateSettings({ strictSelectedModel: v })}
              ariaLabel="只用我选的模型"
            />
          </MiraSettingRow>
        </MiraCard>
      </section>

      {/* 底部「智能体列表」 */}
      <section>
        <MiraSectionTitle
          title="智能体"
          badge={`${allAgents.length} 个`}
          right={
            <>
              <span className="text-[12px] text-[#8B92A0]">排序</span>
              <MiraSegmented
                ariaLabel="智能体排序"
                value={agentSortMode}
                onChange={v => updateSettings({ agentSortMode: v })}
                options={[
                  { id: 'frequent', label: '常用优先' },
                  { id: 'manual', label: '手动排序' },
                ]}
              />
              <MiraSelect
                ariaLabel="筛选智能体"
                value={agentFilter}
                onChange={v => updateSettings({ agentFilter: v as 'all' | 'available' | 'installed' })}
                options={[
                  { value: 'available', label: '全部可用' },
                  { value: 'all', label: '全部智能体' },
                  { value: 'installed', label: '仅已安装' },
                ]}
              />
              <MiraButton
                variant="secondary"
                disabled={loading}
                onClick={() => { void refresh() }}
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                <span>重新检测</span>
              </MiraButton>
            </>
          }
        />

        <MiraCard className="overflow-hidden">
          {/* 表头 */}
          <div className="grid grid-cols-[minmax(200px,1.5fr)_148px_minmax(130px,1fr)_64px_64px_28px] items-center gap-3 px-5 py-2.5 border-b border-white/[0.06] text-[11.5px] text-[#8B92A0]">
            <span />
            <span>我的额度</span>
            <span>使用情况</span>
            <span className="text-center">思考</span>
            <span className="text-center">菜单</span>
            <span />
          </div>

          {visibleAgents.length === 0 ? (
            <div className="px-5 py-10 text-center text-[12.5px] text-[#8B92A0]">
              当前筛选条件下暂无智能体，点击右上角「重新检测」或切换为「全部智能体」查看。
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {visibleAgents.map(agent => {
                const isDefault = agent.id === effectiveDefault
                const override = agentOverrides[agent.id] ?? {
                  sourceMode: (agent.loggedIn ? 'local_account' : 'default_api_key') as AgentSourceMode,
                  thinkingEnabled: false,
                  menuVisible: agent.enabled,
                }
                const expanded = expandedId === agent.id

                return (
                  <div key={agent.id} className="transition-colors hover:bg-white/[0.02]">
                    <div className="grid grid-cols-[minmax(200px,1.5fr)_148px_minmax(130px,1fr)_64px_64px_28px] items-center gap-3 px-5 py-3.5">
                      {/* 品牌图标 + 名称 + 默认标签 + 版本副标题 */}
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="w-9 h-9 rounded-[9px] flex items-center justify-center text-[15px] font-bold shrink-0 shadow-xs"
                          style={{ background: agent.brandBg, color: agent.brandColor }}
                        >
                          {agent.brandGlyph}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[13.5px] font-medium text-[#F3F4F6] truncate">
                              {agent.name}
                            </span>
                            {isDefault && (
                              <span className="px-1.5 py-0.5 rounded-[5px] bg-white/[0.08] text-[10.5px] text-[#D1D5DB] leading-none shrink-0">
                                默认
                              </span>
                            )}
                          </div>
                          <div className="text-[11.5px] text-[#8B92A0] truncate mt-0.5">
                            <span className="font-mono">{agent.version}</span>
                            <span className="mx-1.5 opacity-50">·</span>
                            <span>{agent.subtitle}</span>
                          </div>
                        </div>
                      </div>

                      {/* 来源选择器 */}
                      <div className="relative">
                        <div className="inline-flex items-center w-full h-8 px-2.5 rounded-[8px] bg-[#282C34] border border-white/[0.08] text-[12px] text-[#D1D5DB]">
                          <User size={12} className="text-[#9CA3AF] mr-1.5 shrink-0" />
                          <select
                            aria-label={`${agent.name} 额度来源`}
                            value={override.sourceMode}
                            onChange={e => setAgentOverride(agent.id, { sourceMode: e.target.value as AgentSourceMode })}
                            className="bg-transparent text-[12px] text-[#E5E7EB] outline-none w-full cursor-pointer"
                          >
                            <option value="local_account" className="bg-[#1F2329]">本机账号</option>
                            <option value="default_api_key" className="bg-[#1F2329]">默认 API key</option>
                          </select>
                        </div>
                      </div>

                      {/* 使用情况 */}
                      <div className="text-[12px] text-[#8B92A0]">
                        {override.sourceMode === 'default_api_key' ? (
                          <span>API key</span>
                        ) : agent.usage5h && agent.usage7d ? (
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2 text-[11px]">
                              <span className="w-4 text-[#8B92A0]">5h</span>
                              <div className="flex-1 h-[3px] rounded-full bg-white/[0.08] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#9CA3AF]"
                                  style={{ width: `${agent.usage5h.pct}%` }}
                                />
                              </div>
                              <span className="w-7 text-right font-mono text-[#E5E7EB]">{agent.usage5h.pct}%</span>
                            </div>
                            <div className="flex items-center gap-2 text-[11px]">
                              <span className="w-4 text-[#8B92A0]">7d</span>
                              <div className="flex-1 h-[3px] rounded-full bg-white/[0.08] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#9CA3AF]"
                                  style={{ width: `${agent.usage7d.pct}%` }}
                                />
                              </div>
                              <span className="w-7 text-right font-mono text-[#E5E7EB]">{agent.usage7d.pct}%</span>
                            </div>
                          </div>
                        ) : (
                          <span>{agent.loggedIn ? '已登录 · 暂无读数' : '暂无读数'}</span>
                        )}
                      </div>

                      {/* 思考开关 */}
                      <div className="flex justify-center">
                        <MiraToggle
                          checked={override.thinkingEnabled}
                          onChange={v => setAgentOverride(agent.id, { thinkingEnabled: v })}
                          ariaLabel={`${agent.name} 思考开关`}
                        />
                      </div>

                      {/* 菜单开关 */}
                      <div className="flex justify-center">
                        <MiraToggle
                          checked={override.menuVisible}
                          onChange={v => { void handleToggleMenuEnabled(agent, v) }}
                          ariaLabel={`${agent.name} 菜单显示开关`}
                        />
                      </div>

                      {/* 右箭头详情 */}
                      <button
                        type="button"
                        aria-label={`展开 ${agent.name} 详情`}
                        onClick={() => setExpandedId(expanded ? null : agent.id)}
                        className="w-7 h-7 rounded-[7px] flex items-center justify-center text-[#8B92A0] hover:text-[#F3F4F6] hover:bg-white/[0.06] cursor-pointer transition-colors"
                      >
                        <ChevronRight
                          size={15}
                          className={`transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`}
                        />
                      </button>
                    </div>

                    {expanded && (
                      <div className="px-5 pb-4 pt-1 border-t border-white/[0.04] bg-[#1B1F25]/60">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[12px]">
                          <div className="flex items-start gap-2">
                            <Terminal size={13} className="text-[#8B92A0] mt-0.5 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-[#8B92A0] text-[11px]">启动命令预览</div>
                              <div className="font-mono text-[#D1D5DB] truncate mt-0.5">
                                {agent.launchPreview || agent.id}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-start gap-2">
                            <Cpu size={13} className="text-[#8B92A0] mt-0.5 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-[#8B92A0] text-[11px]">可执行路径</div>
                              <div className="font-mono text-[#D1D5DB] truncate mt-0.5" title={agent.executablePath ?? ''}>
                                {agent.executablePath || (agent.installed ? '系统 PATH 自动解析' : '未安装')}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-2">
                            {!isDefault && (
                              <MiraButton
                                variant="secondary"
                                onClick={() => { void handleSelectDefaultAgent(agent.id) }}
                              >
                                <Sparkles size={12} />
                                <span>设为默认智能体</span>
                              </MiraButton>
                            )}
                            <span className="inline-flex items-center gap-1 text-[11.5px] text-[#8B92A0]">
                              <Globe size={12} />
                              <span>{override.sourceMode === 'local_account' ? '订阅直连' : 'API 通道'}</span>
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </MiraCard>
      </section>
    </div>
  )
}
