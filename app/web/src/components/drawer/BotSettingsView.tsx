import { useState, useRef, useEffect } from 'react'
import {
  ChevronRight, Trash2, Copy, Check,
  ShieldCheck, Brain, ChevronDown, Search, RefreshCw, Terminal, Sparkles,
} from 'lucide-react'
import type { DrawerBot } from './types'
import { BotAvatar } from './BotAvatar'
import { useChatStreamStore } from '../../stores/chatStreamStore'
import { PROVIDER_OPTIONS } from '../../stores/botStore'
import { fetchLocalAgents } from '../../api/skybotApi'
import type { LocalAgentItem, ModelItem } from '../../types/api'

// ── Shared primitives ─────────────────────────────────────────────────────

const PRESET_PALETTE = ['#F5E6C8','#FDBA74','#93C5FD','#FDA4AF','#C4B5FD','#34D399','#22D3EE','#F472B6']
const SCOPE_OPTS = ['全部可写','仅 app/web','仅 app/core','仅 docs','只读评审']
const PERMISSION_LEVELS = [
  { label:'与聊天相同', desc:'像任何新聊天一样，按你的聊天权限设置开始' },
  { label:'请求批准',   desc:'在设置未允许的编辑和命令前询问' },
  { label:'接受编辑',   desc:'批准文件编辑和文件命令，其余操作会询问' },
  { label:'替我批准',   desc:'代你审核批准请求' },
  { label:'完全访问',   desc:'编辑或运行命令前从不询问' },
]

const AUTO_MODEL_LABEL = 'Auto（跟随 Bot 默认）'

export function ToggleSwitch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked}
      onClick={(e) => { e.stopPropagation(); onChange(!checked) }}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 focus:outline-none ${checked ? 'bg-[#10B981]' : 'bg-zinc-700'}`}>
      <span className={`h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${checked ? 'translate-x-4' : 'translate-x-0.5'}`} />
    </button>
  )
}

export function Toggle({ on, onChange }: { on: boolean; onChange: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on}
      onClick={(e) => { e.stopPropagation(); onChange() }}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 focus:outline-none ${on ? 'bg-[#10B981]' : 'bg-zinc-700'}`}>
      <span className={`h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${on ? 'translate-x-4' : 'translate-x-0.5'}`} />
    </button>
  )
}

export type SettingsPage = 'main' | 'model' | 'permission' | 'soul' | 'memory' | 'tools' | 'skills'

const EFFORT_LEVELS = ['Off', 'Low', 'Med', 'High', 'Max'] as const

const AGENT_BADGE: Record<string, { short: string; color: string }> = {
  api:      { short: 'API', color: '#10B981' },
  codex:    { short: 'CX',  color: '#E5E7EB' },
  claude:   { short: 'CL',  color: '#F97316' },
  gemini:   { short: 'GM',  color: '#60A5FA' },
  agy:      { short: 'AG',  color: '#38BDF8' },
  opencode: { short: 'OC',  color: '#A78BFA' },
  copilot:  { short: 'CP',  color: '#94A3B8' },
  grok:     { short: 'GK',  color: '#E4E4E7' },
}

/** 复刻 Orca 图 2：「智能体和模型」两栏选择器 + 绿色思考强度滑块 */
function SubpageModel({ bot, onUpdate }: { bot: DrawerBot; onUpdate: (p: Partial<DrawerBot>) => void }) {
  const [open, setOpen] = useState(true)
  const [search, setSearch] = useState('')
  const [effortIdx, setEffortIdx] = useState(2)
  const [localAgents, setLocalAgents] = useState<LocalAgentItem[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [selectedTab, setSelectedTab] = useState<string>(bot.cliAgent || 'api')

  const apiModels = useChatStreamStore(s => s.modelsByBot[bot.id] ?? s.models)
  const loadModels = useChatStreamStore(s => s.loadModels)

  async function refreshAll() {
    setRefreshing(true)
    try {
      const res = await fetchLocalAgents()
      setLocalAgents(res.agents.filter(a => a.installed))
      await loadModels(bot.id)
    } catch {
      // ignore
    } finally {
      setRefreshing(false)
    }
  }

  useEffect(() => {
    setSelectedTab(bot.cliAgent || 'api')
  }, [bot.id, bot.cliAgent])

  useEffect(() => {
    void refreshAll()
  }, [bot.id])

  const agentTabs: Array<{ id: string; name: string; models: ModelItem[]; chatSupported: boolean }> = [
    ...localAgents.map(a => ({
      id: a.id,
      name: a.name,
      models: a.models ?? [],
      chatSupported: a.chat_supported,
    })),
    {
      id: 'api',
      name: 'API 引擎',
      models: apiModels,
      chatSupported: true,
    },
  ]

  const currentTab = agentTabs.find(t => t.id === selectedTab) ?? agentTabs[0]
  const boundTab = agentTabs.find(t => t.id === (bot.cliAgent || 'api')) ?? agentTabs[0]
  const boundModelLabel =
    boundTab?.models.find(m => m.id === bot.model)?.label
    ?? (bot.model || (boundTab?.models[0]?.label ?? AUTO_MODEL_LABEL))

  const q = search.trim().toLowerCase()
  const visibleModels: Array<{ agentId: string; agentName: string; model: ModelItem }> = q
    ? agentTabs.flatMap(t =>
        t.models
          .filter(m => m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || t.name.toLowerCase().includes(q))
          .map(m => ({ agentId: t.id, agentName: t.name, model: m })),
      )
    : (currentTab?.models ?? []).map(m => ({
        agentId: currentTab.id,
        agentName: currentTab.name,
        model: m,
      }))

  function pickAgentAndModel(agentId: string, modelId: string) {
    if (agentId === 'api') {
      onUpdate({ cliAgent: null, provider: 'any', model: modelId })
    } else {
      onUpdate({ cliAgent: agentId, model: modelId })
    }
    setSelectedTab(agentId)
  }

  const badge = AGENT_BADGE[boundTab?.id ?? 'api'] ?? AGENT_BADGE.api

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 [&::-webkit-scrollbar]:hidden flex flex-col gap-3">
      <div className="bg-[#111316] border border-[#26292E] rounded-xl p-3.5 flex flex-col gap-3 shrink-0">
        <div>
          <div className="text-[13.5px] font-semibold text-zinc-100">智能体</div>
          <div className="text-[11.5px] text-zinc-400 leading-relaxed mt-0.5">
            用于 bot 的对话和自动化。每个 Bot 绑定一个专属代理与模型，对话框下拉将只展示该代理的模型
          </div>
        </div>

        {/* 当前绑定摘要触发栏（对齐图 2 顶部栏） */}
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          aria-expanded={open}
          className="w-full h-10 px-3 rounded-xl bg-[#16191D] hover:bg-[#1C2026] border border-[#2A2E35] flex items-center justify-between gap-2 cursor-pointer transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-5 h-5 rounded-md text-[9.5px] font-bold flex items-center justify-center shrink-0 border border-white/10"
              style={{ color: badge.color, backgroundColor: '#0E1013' }}
            >
              {badge.short}
            </span>
            <span className="text-[12.5px] font-medium text-zinc-100 shrink-0">{boundTab?.name ?? 'API 引擎'}</span>
            <span className="text-zinc-600">·</span>
            <span className="text-[12px] text-zinc-400 truncate">{boundModelLabel}</span>
            <span className="text-zinc-600">·</span>
            <span className="text-[12px] text-zinc-400 shrink-0">{EFFORT_LEVELS[effortIdx]}</span>
          </div>
          <ChevronDown size={14} className={`text-zinc-500 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>

        {/* 图 2 同款双栏选择器：顶部搜索 + 左竖向 Agent 栏 + 右模型列表 + 底部绿色滑块 */}
        {open && (
          <div className="rounded-xl bg-[#0E1013] border border-[#26292E] overflow-hidden flex flex-col">
            {/* 搜索 + 刷新 */}
            <div className="flex items-center gap-2 px-2.5 py-2 border-b border-[#22252A]">
              <Search size={13} className="text-zinc-500 shrink-0" />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search all agents & models..."
                className="flex-1 min-w-0 bg-transparent text-[12px] text-zinc-100 placeholder:text-zinc-600 outline-none"
              />
              <button
                type="button"
                title="刷新本机 Agent 与模型"
                onClick={() => { void refreshAll() }}
                className="p-1 rounded text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <RefreshCw size={13} className={refreshing ? 'animate-spin text-[#10B981]' : ''} />
              </button>
            </div>

            {/* 中间两栏 */}
            <div className="flex min-h-[196px] max-h-[240px]">
              {/* 左侧 Agent 图标栏 */}
              <div className="w-11 py-1.5 px-1 border-r border-[#22252A] flex flex-col items-center gap-1 overflow-y-auto [&::-webkit-scrollbar]:hidden shrink-0">
                {agentTabs.map(t => {
                  const b = AGENT_BADGE[t.id] ?? { short: t.name.slice(0, 2).toUpperCase(), color: '#A1A1AA' }
                  const active = selectedTab === t.id
                  return (
                    <button
                      key={t.id}
                      type="button"
                      title={`${t.name}${t.chatSupported ? '' : '（仅检测）'}`}
                      onClick={() => { setSelectedTab(t.id); setSearch('') }}
                      className={`w-8 h-8 rounded-lg text-[10px] font-bold flex items-center justify-center transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#1F242B] ring-1 ring-[#10B981]/60'
                          : 'hover:bg-white/[0.04] opacity-75 hover:opacity-100'
                      }`}
                      style={{ color: b.color }}
                    >
                      {t.id === 'api' ? <Sparkles size={14} /> : b.short}
                    </button>
                  )
                })}
              </div>

              {/* 右侧模型列表 */}
              <div className="flex-1 min-w-0 p-1.5 overflow-y-auto flex flex-col gap-0.5">
                {visibleModels.length === 0 ? (
                  <div className="px-2 py-6 text-center text-[11.5px] text-zinc-500">
                    暂无可选模型
                  </div>
                ) : visibleModels.map(({ agentId, agentName, model }) => {
                  const isBound = (bot.cliAgent || 'api') === agentId && bot.model === model.id
                  return (
                    <button
                      key={`${agentId}-${model.id}`}
                      type="button"
                      onClick={() => pickAgentAndModel(agentId, model.id)}
                      className={`w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                        isBound
                          ? 'bg-[#22262C] text-zinc-100 font-medium'
                          : 'text-zinc-300 hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[12.5px] truncate">{model.label}</div>
                        {q && <div className="text-[10px] text-zinc-500">{agentName}</div>}
                      </div>
                      {isBound && <Check size={13} className="text-[#10B981] shrink-0" />}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* 底部绿色思考强度滑块（对齐图 2） */}
            <div className="px-3 py-2.5 border-t border-[#22252A] flex items-center gap-3">
              <span className="text-[12px] text-zinc-300 w-9 shrink-0 font-medium">
                {EFFORT_LEVELS[effortIdx]}
              </span>
              <div className="relative flex-1 h-5 rounded-full bg-[#15281C] border border-[#1E3A28] flex items-center px-1.5">
                <div
                  className="absolute left-0 top-0 bottom-0 rounded-full bg-[#22863A]/85 transition-all"
                  style={{ width: `${(effortIdx / (EFFORT_LEVELS.length - 1)) * 100}%`, minWidth: 16 }}
                />
                <div className="relative z-10 w-full flex items-center justify-between">
                  {EFFORT_LEVELS.map((lv, idx) => (
                    <button
                      key={lv}
                      type="button"
                      title={lv}
                      aria-label={`思考强度 ${lv}`}
                      onClick={() => setEffortIdx(idx)}
                      className={`rounded-full transition-all cursor-pointer ${
                        idx === effortIdx
                          ? 'w-4 h-4 bg-white shadow'
                          : 'w-1.5 h-1.5 bg-[#4ADE80]/55 hover:bg-white/80'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Terminal size={12} className="text-zinc-500 shrink-0" />
          <span>选中本地代理（如 Codex / Claude / Gemini CLI）将直接复用本机官方订阅账号</span>
        </div>
      </div>
    </div>
  )
}

function SubpagePermission({ bot, onUpdate }: { bot: DrawerBot; onUpdate: (p: Partial<DrawerBot>) => void }) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 [&::-webkit-scrollbar]:hidden flex flex-col gap-2.5">
      <div className="bg-[#161616] border border-[#262626] rounded-xl divide-y divide-[#262626] shrink-0">
        {PERMISSION_LEVELS.map((p, i) => (
          <div key={p.label} onClick={() => onUpdate({ permissionLevel: i })}
            className="flex items-start gap-2.5 px-3.5 py-3 cursor-pointer hover:bg-white/[0.02] transition-colors duration-150">
            <ShieldCheck size={14} strokeWidth={1.75} className={`mt-0.5 flex-shrink-0 ${bot.permissionLevel === i ? 'text-[#10B981]' : 'text-zinc-600'}`} />
            <div className="flex-1 min-w-0">
              <div className={`text-[13px] ${bot.permissionLevel === i ? 'text-zinc-100' : 'text-zinc-300'}`}>{p.label}</div>
              <div className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">{p.desc}</div>
            </div>
            {bot.permissionLevel === i && <Check size={14} strokeWidth={2} className="text-[#10B981] flex-shrink-0 mt-0.5" />}
          </div>
        ))}
      </div>
      <div className="bg-[#161616] border border-[#262626] rounded-xl overflow-hidden shrink-0">
        <div className="text-[11px] text-zinc-500 px-3.5 pt-2.5 pb-1">写权限目录边界 (Skybot 专属)</div>
        <div className="divide-y divide-[#1e1e1e]">
          {SCOPE_OPTS.map(s => (
            <div key={s} onClick={() => onUpdate({ scope: s })}
              className="flex items-center justify-between px-3.5 py-2.5 cursor-pointer hover:bg-white/[0.02] transition-colors duration-150">
              <span className={`text-[13px] ${bot.scope === s ? 'text-zinc-100' : 'text-zinc-300'}`}>{s}</span>
              {bot.scope === s && <Check size={14} strokeWidth={2} className="text-[#10B981]" />}
            </div>
          ))}
        </div>
      </div>
      <div className="text-[11px] text-zinc-600 px-1 shrink-0">新会话的初始权限。超出此权限的操作会在会话中请求批准</div>
    </div>
  )
}

function SubpageSoul({ bot, onUpdate }: { bot: DrawerBot; onUpdate: (p: Partial<DrawerBot>) => void }) {
  const [mode, setMode] = useState<'read' | 'edit'>('read')
  const [draft, setDraft] = useState(bot.soulContent)
  const [saved, setSaved] = useState(true)
  useEffect(() => {
    setDraft(bot.soulContent)
    setSaved(true)
  }, [bot.id, bot.soulContent])
  function handleChange(v: string) { setDraft(v); setSaved(false) }
  function handleSave() { onUpdate({ soulContent: draft }); setSaved(true) }
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 [&::-webkit-scrollbar]:hidden flex flex-col gap-2.5">
      <div className="flex items-center justify-between shrink-0">
        <span className="text-[12px] font-mono text-zinc-400">SOUL.md</span>
        <div className="flex items-center gap-2">
          <span className={`text-[11px] ${saved ? 'text-[#10B981]' : 'text-zinc-400'}`}>{saved ? '✓ 已保存' : '已修改'}</span>
          <div className="flex p-0.5 bg-[#161616] border border-[#262626] rounded-lg">
            {(['read','edit'] as const).map(m => (
              <button key={m} type="button" onClick={() => { setMode(m); if (m === 'edit') setSaved(draft === bot.soulContent) }}
                className={`text-[11px] px-2.5 py-1 rounded-md transition-colors duration-150 focus:outline-none ${mode === m ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>
                {m === 'read' ? '阅读' : '编辑'}
              </button>
            ))}
          </div>
        </div>
      </div>
      {mode === 'read' ? (
        <div className="bg-[#161616] border border-[#262626] rounded-xl px-3.5 py-3 text-[12px] text-zinc-200 leading-relaxed whitespace-pre-wrap font-sans shrink-0">
          {bot.soulContent || <span className="text-zinc-600">暂无灵魂内容</span>}
        </div>
      ) : (
        <div className="flex flex-col gap-2 shrink-0">
          <textarea value={draft} onChange={e => handleChange(e.target.value)}
            className="w-full min-h-[300px] text-[11.5px] font-mono leading-relaxed px-3 py-2.5 rounded-xl bg-[#111113] border border-[#262626] text-zinc-200 outline-none focus:border-[#10B981]/50 transition-colors duration-150 resize-none [&::-webkit-scrollbar]:hidden"
            spellCheck={false} />
          {!saved && (
            <button type="button" onClick={handleSave}
              className="self-end text-[12px] px-3 py-1.5 rounded-lg bg-[#10B981] text-[#0A0A0A] font-medium hover:bg-[#059669] transition-colors duration-150">
              保存
            </button>
          )}
        </div>
      )}
    </div>
  )
}
function SubpageTools({ bot, onSwitchTab }: { bot: DrawerBot; onSwitchTab: () => void }) {
  const [builtinExpanded, setBuiltinExpanded] = useState(true)
  const [builtinToggles, setBuiltinToggles] = useState([true, true, false])
  const builtinTools = [
    { label:'文件读写与 Diff', desc:'读、写、编辑本地文件，生成变更 Diff' },
    { label:'终端命令执行', desc:'在沙箱内运行 shell 命令' },
    { label:'Obsidian 知识库检索', desc:'全文检索已挂载的 Obsidian Vault' },
  ]
  const mcpCount = bot.connectors.filter(c => c.connected).length
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 [&::-webkit-scrollbar]:hidden flex flex-col gap-2.5">
      <div className="bg-[#161616] border border-[#262626] rounded-xl overflow-hidden shrink-0">
        <div className="text-[11px] text-zinc-500 px-3.5 pt-2.5 pb-1">你的 MCP 服务器</div>
        <div className="flex items-center justify-between px-3.5 py-2.5 border-t border-[#1e1e1e]">
          <div>
            <div className="text-[13px] text-zinc-200">已挂载连接器</div>
            <div className="text-[11px] text-zinc-500 mt-0.5">{mcpCount > 0 ? `${mcpCount} 个已挂载` : '此主机上暂无'}</div>
          </div>
          <button type="button" onClick={onSwitchTab}
            className="text-[11px] px-2.5 py-1 rounded-lg border border-[#262626] text-zinc-400 hover:border-[#10B981]/50 hover:text-[#10B981] transition-colors duration-150">
            Manage
          </button>
        </div>
      </div>
      <div className="bg-[#161616] border border-[#262626] rounded-xl overflow-hidden shrink-0">
        <button type="button" onClick={() => setBuiltinExpanded(e => !e)}
          className="w-full flex items-center justify-between px-3.5 pt-2.5 pb-2.5 focus:outline-none">
          <span className="text-[11px] text-zinc-500">内置工程工具</span>
          <ChevronRight size={12} strokeWidth={1.75} className={`text-zinc-600 transition-transform duration-200 ${builtinExpanded ? 'rotate-90' : ''}`} />
        </button>
        {builtinExpanded && (
          <div className="divide-y divide-[#1e1e1e]">
            {builtinTools.map((t, i) => (
              <div key={t.label} className="flex items-start justify-between px-3.5 py-2.5 border-t border-[#1e1e1e]">
                <div className="flex-1 min-w-0 mr-2">
                  <div className="text-[13px] text-zinc-200">{t.label}</div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">{t.desc}</div>
                </div>
                <ToggleSwitch checked={builtinToggles[i]} onChange={() => setBuiltinToggles(ts => ts.map((v, j) => j === i ? !v : v))} />
              </div>
            ))}
          </div>
        )}
      </div>
      <button type="button" className="text-[12px] text-zinc-500 hover:text-zinc-300 transition-colors duration-150 text-left px-1 shrink-0">
        + 添加工具
      </button>
    </div>
  )
}

const SKILLS_BY_BOT: Record<string, Array<{ id: string; label: string; desc: string }>> = {
  juzhi: [
    { id:'fe', label:'Frontend Design', desc:'设计规范、色彩系统与组件审美指导' },
    { id:'px', label:'UI 像素审校', desc:'截图对比还原像素级差异' },
    { id:'sse', label:'SSE 调试', desc:'Server-Sent Events 流式接口调试工具' },
  ],
  bailong: [
    { id:'cr', label:'Code Review', desc:'多维度代码质量与安全性审查' },
    { id:'plan', label:'任务拆解', desc:'将模糊需求拆解为可派发子任务' },
  ],
  default: [
    { id:'cr', label:'Code Review', desc:'多维度代码质量与安全性审查' },
    { id:'init', label:'项目初始化', desc:'快速搭建项目结构与规范文件' },
  ],
}

function SubpageSkills({ bot }: { bot: DrawerBot }) {
  const skills = SKILLS_BY_BOT[bot.id] ?? SKILLS_BY_BOT.default
  const [toggles, setToggles] = useState(skills.map(() => true))
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 [&::-webkit-scrollbar]:hidden flex flex-col gap-2.5">
      <div className="bg-[#161616] border border-[#262626] rounded-xl overflow-hidden shrink-0">
        <div className="text-[11px] text-zinc-500 px-3.5 pt-2.5 pb-1">已启用技能</div>
        <div className="divide-y divide-[#1e1e1e]">
          {skills.map((s, i) => (
            <div key={s.id} className="flex items-start justify-between px-3.5 py-2.5 border-t border-[#1e1e1e]">
              <div className="flex-1 min-w-0 mr-2">
                <div className="text-[13px] text-zinc-200">{s.label}</div>
                <div className="text-[11px] text-zinc-500 mt-0.5">{s.desc}</div>
              </div>
              <ToggleSwitch checked={toggles[i]} onChange={() => setToggles(ts => ts.map((v, j) => j === i ? !v : v))} />
            </div>
          ))}
        </div>
      </div>
      <button type="button" className="text-[12px] text-zinc-500 hover:text-zinc-300 transition-colors duration-150 text-left px-1 shrink-0">
        + 添加技能
      </button>
    </div>
  )
}
// ── Settings main view ────────────────────────────────────────────────────

export function BotSettingsView({
  bot,
  bots,
  subpage,
  onUpdateBot,
  onDeleteBot,
  onNavigate,
  onSwitchToConnectors,
}: {
  bot: DrawerBot
  bots: DrawerBot[]
  subpage: SettingsPage
  onUpdateBot: (id: string, patch: Partial<DrawerBot>) => void
  onDeleteBot?: (id: string) => void
  onNavigate: (p: SettingsPage) => void
  onSwitchToConnectors: () => void
}) {
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // 各 bot 独立保留的开关状态
  const [switchStates, setSwitchStates] = useState<Record<string, {
    memoryMaintenance: boolean; muteNotify: boolean; needPermission: boolean;
    taskDone: boolean; cannotDone: boolean
  }>>({})
  const sw = switchStates[bot.id] ?? {
    memoryMaintenance: true, muteNotify: false, needPermission: true,
    taskDone: true, cannotDone: true,
  }
  function setSw(patch: Partial<typeof sw>) {
    setSwitchStates(s => ({ ...s, [bot.id]: { ...sw, ...patch } }))
  }

  function update(patch: Partial<DrawerBot>) { onUpdateBot(bot.id, patch) }

  function setLeader(on: boolean) {
    if (on) {
      bots.forEach(b => { if (b.isLeader && b.id !== bot.id) onUpdateBot(b.id, { isLeader: false }) })
      update({ isLeader: true })
    } else {
      update({ isLeader: false })
    }
  }

  function handleAvatarFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const url = URL.createObjectURL(file)
    update({ avatarUrl: url })
  }

  function handleCopyPath() {
    navigator.clipboard.writeText(`data/bots/${bot.id}`).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const connectedCount = bot.connectors.filter(c => c.connected).length
  const enabledToolsCount = 2
  const enabledSkillsCount = (SKILLS_BY_BOT[bot.id] ?? SKILLS_BY_BOT.default).length
  const providerLabel = bot.cliAgent
    ? `本地 ${bot.cliAgent}`
    : (PROVIDER_OPTIONS.find(p => p.id === bot.provider)?.label ?? bot.provider)
  const modelLabel = useChatStreamStore(s => (s.modelsByBot[bot.id] ?? s.models).find(model => model.id === bot.model)?.label ?? (bot.model || providerLabel))

  if (subpage === 'model')      return <SubpageModel bot={bot} onUpdate={update} />
  if (subpage === 'permission') return <SubpagePermission bot={bot} onUpdate={update} />
  if (subpage === 'soul')       return <SubpageSoul bot={bot} onUpdate={update} />
  if (subpage === 'memory')     return <SubpageMemory bot={bot} onUpdate={update} />
  if (subpage === 'tools')      return <SubpageTools bot={bot} onSwitchTab={onSwitchToConnectors} />
  if (subpage === 'skills')     return <SubpageSkills bot={bot} />

  // main settings page
  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 pb-6 [&::-webkit-scrollbar]:hidden flex flex-col gap-4">
      {/* 身份名片 */}
      <div className="relative bg-[#111113] border border-[#262626] rounded-xl overflow-hidden shrink-0">
        <div className="absolute inset-x-0 top-0 h-10 pointer-events-none opacity-[0.14]"
          style={{ background: `radial-gradient(ellipse 70% 100% at 50% 0%, ${bot.themeColor}, transparent 70%)` }} />
        <div className="relative flex items-center gap-2.5 px-3.5 py-2.5">
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarFile} />
          <button type="button" onClick={() => fileInputRef.current?.click()} className="relative flex-shrink-0 group focus:outline-none">
            <BotAvatar bot={bot} size={32} showStatus={false} />
            <div className="absolute inset-0 rounded-full bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity duration-150 flex items-center justify-center">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M6 2v8M2 6h8" stroke="white" strokeWidth="1.5" strokeLinecap="round"/></svg>
            </div>
          </button>
          <div className="flex-1 min-w-0">
            <div className="text-[13px] text-zinc-100 font-semibold">{bot.name}</div>
            <div className="flex items-center gap-1.5">
              <div className="text-[11px] text-zinc-500">{bot.role}</div>
              {bot.avatarUrl && (
                <button type="button" onClick={() => update({ avatarUrl: undefined })}
                  className="text-[10px] text-zinc-600 hover:text-zinc-400 transition-colors duration-150">恢复豆豆眼</button>
              )}
            </div>
          </div>
          <div className="relative">
            <button type="button" onClick={() => setPaletteOpen(o => !o)}
              className="w-5 h-5 rounded-full border-2 border-[#262626] hover:border-zinc-500 transition-colors duration-150 flex-shrink-0 focus:outline-none"
              style={{ background: bot.themeColor }} />
            {paletteOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setPaletteOpen(false)} />
                <div className="absolute right-0 top-full mt-1 p-1.5 bg-[#111113] border border-[#262626] rounded-xl shadow-2xl z-50 flex gap-1.5">
                  {PRESET_PALETTE.map(c => (
                    <button key={c} type="button"
                      onClick={() => { update({ themeColor: c }); setPaletteOpen(false) }}
                      className="w-[18px] h-[18px] rounded-full border-2 transition-colors duration-150 flex-shrink-0 focus:outline-none"
                      style={{ background: c, borderColor: bot.themeColor === c ? '#fff' : 'transparent' }} />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
      {/* 智能体 */}
      <GroupLabel>智能体</GroupLabel>
      <div className="bg-[#111113] border border-[#262626] rounded-xl divide-y divide-[#262626] shrink-0">
        <SettingsRow label="智能体和模型" onClick={() => onNavigate('model')}
          right={<><span>{modelLabel}</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="权限" onClick={() => onNavigate('permission')}
          right={<><span>{PERMISSION_LEVELS[bot.permissionLevel]?.label ?? '请求批准'}</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="设为 Leader"
          right={<ToggleSwitch checked={!!bot.isLeader} onChange={v => setLeader(v)} />} />
        <SettingsRow label="已启用"
          right={<ToggleSwitch checked={bot.enabled !== false} onChange={v => update({ enabled: v })} />} />
      </div>

      {/* 灵魂与记忆 */}
      <GroupLabel>灵魂与记忆</GroupLabel>
      <div className="bg-[#111113] border border-[#262626] rounded-xl divide-y divide-[#262626] shrink-0">
        <SettingsRow label="灵魂" onClick={() => onNavigate('soul')}
          right={<><span>SOUL.md</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="记忆" onClick={() => onNavigate('memory')}
          right={<><span>{bot.memories.length} 条</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="记忆维护" rightLabel="每晚"
          right={<ToggleSwitch checked={sw.memoryMaintenance} onChange={v => setSw({ memoryMaintenance: v })} />} />
      </div>

      {/* 能力与目录 */}
      <GroupLabel>能力与目录</GroupLabel>
      <div className="bg-[#111113] border border-[#262626] rounded-xl divide-y divide-[#262626] shrink-0">
        <SettingsRow label="连接器" onClick={onSwitchToConnectors}
          right={<><span>{connectedCount > 0 ? `${connectedCount} 已连` : '无'}</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="工具" onClick={() => onNavigate('tools')}
          right={<><span>{enabledToolsCount}</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="技能" onClick={() => onNavigate('skills')}
          right={<><span>{enabledSkillsCount}</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="本地目录"
          right={
            <button type="button" onClick={handleCopyPath}
              className="flex items-center gap-1.5 font-mono text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors duration-150 focus:outline-none">
              <span>data/bots/{bot.id}</span>
              {copied
                ? <Check size={11} strokeWidth={2} className="text-[#10B981]" />
                : <Copy size={11} strokeWidth={1.75} />}
            </button>
          } />
      </div>

      {/* 通知 */}
      <GroupLabel>通知</GroupLabel>
      <div className="bg-[#111113] border border-[#262626] rounded-xl divide-y divide-[#262626] shrink-0">
        <SettingsRow label="静音通知" sublabel="不再发送系统通知。未读圆点仍会显示"
          right={<ToggleSwitch checked={sw.muteNotify} onChange={v => setSw({ muteNotify: v })} />} />
        <SettingsRow label="需要权限"
          right={<ToggleSwitch checked={sw.needPermission} onChange={v => setSw({ needPermission: v })} />} />
        <SettingsRow label="任务完成"
          right={<ToggleSwitch checked={sw.taskDone} onChange={v => setSw({ taskDone: v })} />} />
        <SettingsRow label="无法完成"
          right={<ToggleSwitch checked={sw.cannotDone} onChange={v => setSw({ cannotDone: v })} />} />
      </div>

      {onDeleteBot && bots.length > 1 && (
        <button
          type="button"
          onClick={() => onDeleteBot(bot.id)}
          className="flex items-center gap-2 text-[13px] text-red-400 hover:text-red-300 transition-colors duration-150 ml-1 shrink-0 focus:outline-none"
        >
          <Trash2 size={14} strokeWidth={1.75} />
          删除 Bot...
        </button>
      )}
    </div>
  )
}
function SubpageMemory({ bot, onUpdate }: { bot: DrawerBot; onUpdate: (p: Partial<DrawerBot>) => void }) {
  const [subTab, setSubTab] = useState<'known' | 'history'>('known')
  const [newText, setNewText] = useState('')

  function addMemory() {
    if (!newText.trim()) return
    const today = new Date().toISOString().slice(0, 10)
    const item = { id: Date.now().toString(), text: newText.trim(), date: today, source: 'MEMORY.md' }
    onUpdate({ memories: [item, ...bot.memories] })
    setNewText('')
  }

  function removeMemory(id: string) {
    onUpdate({ memories: bot.memories.filter(m => m.id !== id) })
  }

  const lineCount = bot.memories.length
  const pct = Math.min(100, (lineCount / 200) * 100)

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 [&::-webkit-scrollbar]:hidden flex flex-col gap-2.5">
      <div className="flex p-0.5 bg-[#161616] border border-[#262626] rounded-lg shrink-0">
        <button type="button" onClick={() => setSubTab('known')}
          className={`flex-1 text-[11.5px] py-1 rounded-md transition-colors duration-150 focus:outline-none ${subTab === 'known' ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>
          它知道的事 ({lineCount})
        </button>
        <button type="button" onClick={() => setSubTab('history')}
          className={`flex-1 text-[11.5px] py-1 rounded-md transition-colors duration-150 focus:outline-none ${subTab === 'history' ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>
          历史记录
        </button>
      </div>

      {subTab === 'known' ? (
        <>
          <input value={newText} onChange={e => setNewText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addMemory() } }}
            placeholder="+ 记住新的内容..."
            className="w-full text-[12px] px-2.5 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/50 transition-colors duration-150 shrink-0" />

          <div className="flex items-center justify-between shrink-0">
            <span className="text-[11px] font-mono text-zinc-500">MEMORY.md</span>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-zinc-500">{lineCount} / 200 行</span>
              <div className="w-16 h-1 bg-[#262626] rounded-full overflow-hidden">
                <div className="h-full bg-[#10B981] rounded-full" style={{ width: `${pct}%` }} />
              </div>
            </div>
          </div>

          <div className="bg-[#161616] border border-[#262626] rounded-xl divide-y divide-[#262626] overflow-hidden shrink-0">
            {bot.memories.length === 0 ? (
              <div className="text-[12px] text-zinc-600 text-center py-8">暂无记忆条目</div>
            ) : bot.memories.map(m => (
              <div key={m.id} className="group flex items-start gap-2 px-3.5 py-2.5 hover:bg-white/[0.02] transition-colors duration-150">
                <div className="flex-1 min-w-0">
                  <div className="text-[12.5px] text-zinc-200 leading-relaxed">{m.text}</div>
                  <div className="text-[11px] text-zinc-600 mt-0.5">{m.date} · 来自 {m.source}</div>
                </div>
                <button type="button" onClick={() => removeMemory(m.id)}
                  className="opacity-0 group-hover:opacity-100 transition-opacity duration-150 text-zinc-600 hover:text-red-400 flex-shrink-0 mt-0.5">
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg>
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="bg-[#161616] border border-[#262626] rounded-xl divide-y divide-[#262626] overflow-hidden shrink-0">
          {[
            { date:'12月6日', label:'记忆整理', desc:'整理了 11 条记忆，新增 2 条，归档 1 条' },
            { date:'12月5日', label:'记忆整理', desc:'整理了 9 条记忆，压缩了 3 条旧记录' },
            { date:'12月4日', label:'记忆整理', desc:'首次运行，录入 7 条初始记忆' },
          ].map(r => (
            <div key={r.date} className="px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Brain size={12} strokeWidth={1.75} className="text-zinc-500 flex-shrink-0" />
                <span className="text-[12px] text-zinc-200">{r.label}</span>
                <span className="text-[11px] text-zinc-600 ml-auto">{r.date}</span>
              </div>
              <div className="text-[11px] text-zinc-500 mt-0.5 pl-5">{r.desc}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return <div className="text-[11px] text-zinc-500 px-1 mb-1.5">{children}</div>
}

function SettingsRow({
  label, right, onClick, sublabel, rightLabel,
}: {
  label: string; right: React.ReactNode; onClick?: () => void; sublabel?: string; rightLabel?: string
}) {
  return (
    <div
      className={`flex items-center justify-between px-3.5 py-2.5 min-h-[44px] ${onClick ? 'cursor-pointer hover:bg-white/[0.02] transition-colors duration-150' : ''}`}
      onClick={onClick}
    >
      <div className="flex flex-col gap-0.5 min-w-0">
        <span className="text-[13px] text-zinc-200">{label}</span>
        {sublabel && <span className="text-[11px] text-zinc-500 leading-tight max-w-[180px]">{sublabel}</span>}
      </div>
      <span className="flex items-center gap-2 flex-shrink-0 ml-2">
        {rightLabel && <span className="text-[11px] text-zinc-500 whitespace-nowrap">{rightLabel}</span>}
        {right}
      </span>
    </div>
  )
}
