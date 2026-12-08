// Source: milind-soni/OpenMausBot src/components/settings/SettingsWindow.tsx (类比重做，双栏布局骨架)
import { useEffect, useState } from 'react'
import { Search, RefreshCw, Terminal, ShieldAlert } from 'lucide-react'
import { useChatStreamStore } from '../stores/chatStreamStore'
import { fetchLocalAgents, updateLocalAgentsApi } from '../api/skybotApi'
import type { LocalAgentsResponse } from '../types/api'

// ── 设置页数据 ──────────────────────────────────────────────────────────────
type PageId =
  | 'overview' | 'devices' | 'ai' | 'bots' | 'vault' | 'billing' | 'import' | 'storage' | 'members' | 'workspace' | 'features'
  | 'account' | 'plan'
  | 'app' | 'general' | 'appearance'

interface NavGroup { title: string; pages: { id: PageId; label: string }[] }

const NAV_GROUPS: NavGroup[] = [
  {
    title: '这个地点',
    pages: [
      { id: 'overview', label: '概览' },
      { id: 'devices', label: '设备' },
      { id: 'ai', label: 'AI' },
      { id: 'bots', label: 'Bots' },
      { id: 'vault', label: '保险库' },
      { id: 'billing', label: '花费' },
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

// AI 页（复刻 Orca「新智能体 + 已安装本地 CLI Agent」界面）
function AiPage() {
  const models = useChatStreamStore(s => s.models)
  const defaultLabel = useChatStreamStore(s => s.models.find(m => m.id === s.defaultModel)?.label ?? 'Auto')
  const [localData, setLocalData] = useState<LocalAgentsResponse | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanErr, setScanErr] = useState<string | null>(null)

  async function refreshAgents() {
    setScanning(true)
    setScanErr(null)
    try {
      const res = await fetchLocalAgents()
      setLocalData(res)
    } catch (err) {
      setScanErr((err as Error).message)
    } finally {
      setScanning(false)
    }
  }

  useEffect(() => { void refreshAgents() }, [])

  async function handlePatch(patch: { default_agent?: string; default_permission?: string; enabled?: Record<string, boolean> }) {
    try {
      const updated = await updateLocalAgentsApi(patch)
      setLocalData(updated)
    } catch (err) {
      setScanErr((err as Error).message)
    }
  }

  const installedAgents = (localData?.agents ?? []).filter(a => a.installed)
  const uninstalledAgents = (localData?.agents ?? []).filter(a => !a.installed)

  return (
    <div className="flex flex-col gap-5">
      {/* 1. 新智能体默认设置（对齐 Orca 截图顶部卡片） */}
      <div>
        <div className="mb-2 px-1">
          <div className="text-[14px] font-semibold text-zinc-100">新智能体</div>
          <div className="text-[12px] text-zinc-500 mt-0.5">所选主机上新代理的默认设置（直接复用本机官方 CLI 订阅登录态）</div>
        </div>
        <div className="bg-[#141619] border border-[#26292E] rounded-xl overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#22252A]">
            <span className="text-[13.5px] font-medium text-zinc-200">Default agent</span>
            <select
              value={localData?.default_agent ?? 'codex'}
              onChange={e => { void handlePatch({ default_agent: e.target.value }) }}
              aria-label="默认本地智能体"
              className="h-8 px-2.5 rounded-lg bg-[#0E1013] border border-[#2A2E35] text-[12.5px] text-zinc-200 outline-none focus:border-[#10B981]/60"
            >
              {installedAgents.length > 0 ? installedAgents.map(a => (
                <option key={a.id} value={a.id}>{a.name}</option>
              )) : <option value="codex">Codex</option>}
            </select>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[13.5px] font-medium text-zinc-200">权限</span>
                <select
                  value={localData?.default_permission ?? 'accept_edits'}
                  onChange={e => { void handlePatch({ default_permission: e.target.value }) }}
                  aria-label="默认权限档位"
                  className="h-7 px-2 rounded-lg bg-[#0E1013] border border-[#2A2E35] text-[12px] text-[#F59E0B] outline-none"
                >
                  <option value="ask">手动审批（每次询问）</option>
                  <option value="accept_edits">智能护航（高危询问）</option>
                  <option value="full_access">完全访问（自动放行）</option>
                </select>
              </div>
              <div className="text-[11.5px] text-zinc-500 mt-1 flex items-center gap-1">
                <ShieldAlert size={12} className="text-zinc-500 shrink-0" />
                <span>每个智能体无需询问即可执行的操作。你也可以在单个 Bot 设置中单独调整</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. 已安装本地 CLI Agent 列表（对齐 Orca 截图主体） */}
      <div>
        <div className="flex items-center justify-between mb-2 px-1">
          <div className="flex items-center gap-2">
            <span className="text-[13.5px] font-semibold text-zinc-100">已安装</span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#1C2026] border border-[#2A2E35] text-zinc-400">
              {localData ? `${localData.installed_count} 已检测` : '检测中…'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => { void refreshAgents() }}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 text-[12px] text-zinc-400 hover:text-zinc-100 cursor-pointer transition-colors"
          >
            <RefreshCw size={13} className={scanning ? 'animate-spin text-[#10B981]' : ''} />
            <span>刷新</span>
          </button>
        </div>

        {scanErr && <div className="text-[12px] text-[#EF4444] mb-2 px-1">{scanErr}</div>}

        <div className="bg-[#141619] border border-[#26292E] rounded-xl overflow-hidden">
          {installedAgents.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-zinc-500">
              {scanning ? '正在扫描本机已安装的官方 CLI…' : '暂未检测到本机 CLI Agent（可安装 claude / codex / gemini / opencode 后点刷新）'}
            </div>
          ) : installedAgents.map(agent => (
            <div
              key={agent.id}
              className="flex items-center gap-3 px-4 py-3 border-b border-[#22252A] last:border-0 hover:bg-white/[0.02] transition-colors"
            >
              <div className="w-8 h-8 rounded-lg bg-[#1C2026] border border-[#2A2E35] flex items-center justify-center shrink-0">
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
                <div className="inline-flex items-center rounded-lg bg-[#0E1013] border border-[#26292E] p-0.5 text-[11px]">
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
                    agent.enabled ? 'bg-zinc-100' : 'bg-[#26292E]'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-4 h-4 rounded-full transition-all ${
                      agent.enabled ? 'right-0.5 bg-[#0A0A0A]' : 'left-0.5 bg-zinc-500'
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

      {/* 3. API 引擎模型（保留双引擎并存） */}
      <SettingGroup label="自研 API 引擎（按量 API Key 模式）">
        <SettingRow label="默认对话模型" value={defaultLabel}>
          <span className="text-[12px] text-[#10B981] bg-[#10B981]/10 px-2 py-0.5 rounded-full">双引擎就绪</span>
        </SettingRow>
        <SettingRow label="已配置 API 模型" value={models.map(m => m.label).join(' / ') || '无'} />
      </SettingGroup>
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

function PageContent({ id }: { id: PageId }) {
  switch (id) {
    case 'overview': return <OverviewPage />
    case 'account': return <AccountPage />
    case 'ai': return <AiPage />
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
  const filtered = query.trim()
    ? allPages.filter(p => p.label.includes(query.trim()))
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
  const [activePage, setActivePage] = useState<PageId>('overview')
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
        <div className="flex-1 px-6 py-4 max-w-[640px]">
          <PageContent id={activePage} />
        </div>
      </div>
    </div>
  )
}
