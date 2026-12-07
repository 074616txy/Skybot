import { useState, useRef, useEffect } from 'react'
import {
  ChevronRight, Trash2, Copy, Check,
  ShieldCheck, Brain, ChevronDown,
} from 'lucide-react'
import type { DrawerBot } from './types'
import { BotAvatar } from './BotAvatar'
import { useChatStreamStore } from '../../stores/chatStreamStore'
import { PROVIDER_OPTIONS } from '../../stores/botStore'
import type { BotProvider } from '../../types/api'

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

function SubpageModel({ bot, onUpdate }: { bot: DrawerBot; onUpdate: (p: Partial<DrawerBot>) => void }) {
  const [open, setOpen] = useState(false)
  const models = useChatStreamStore(s => s.modelsByBot[bot.id] ?? s.models)
  const providerUnconfigured = useChatStreamStore(s => s.providerUnconfiguredByBot[bot.id] ?? false)
  const loading = useChatStreamStore(s => s.modelsLoading)
  const error = useChatStreamStore(s => s.modelsError)
  const loadModels = useChatStreamStore(s => s.loadModels)
  const currentOpt = models.find(model => model.id === bot.model)
  const options = loading || error ? [] : models

  return (
    <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 [&::-webkit-scrollbar]:hidden flex flex-col gap-3">
      {/* 按 Bot 绑定模型厂商（P1：与 Orca 一致，不同 Bot 只展示对应家族模型） */}
      <div className="bg-[#111113] border border-[#262626] rounded-xl p-4 flex flex-col gap-2.5 shrink-0">
        <div>
          <div className="text-[13px] font-medium text-zinc-100 mb-1">绑定模型厂商</div>
          <div className="text-[12px] text-zinc-400 leading-relaxed">为该 Bot 锁定专属模型家族；单聊下拉将只展示此厂商的模型</div>
        </div>
        <div className="divide-y divide-[#1e1e1e] bg-[#161618] border border-[#262626] rounded-xl overflow-hidden">
          {PROVIDER_OPTIONS.map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onUpdate({ provider: opt.id as BotProvider, model: '' })}
              className="w-full flex items-center justify-between px-3.5 py-2.5 text-left hover:bg-white/[0.03] transition-colors focus:outline-none"
            >
              <div className="min-w-0 pr-2">
                <div className={`text-[12.5px] ${bot.provider === opt.id ? 'text-zinc-100 font-medium' : 'text-zinc-300'}`}>{opt.label}</div>
                <div className="text-[11px] text-zinc-500 mt-0.5">{opt.desc}</div>
              </div>
              {bot.provider === opt.id && <Check size={14} strokeWidth={2} className="text-[#10B981] shrink-0" />}
            </button>
          ))}
        </div>
      </div>

      {/* 默认模型选择 */}
      <div className="bg-[#111113] border border-[#262626] rounded-xl p-4 flex flex-col gap-3 shrink-0">
        <div>
          <div className="text-[13px] font-medium text-zinc-100 mb-1">默认模型</div>
          <div className="text-[12px] text-zinc-400 leading-relaxed">单聊选择 Auto 时自动使用此默认模型（持久化到 bot.json）</div>
        </div>
        <div className="relative">
          <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
            className="w-full bg-[#161618] hover:bg-[#1C1C20] border border-[#2A2A2E] rounded-xl px-3.5 py-2.5 flex items-center justify-between cursor-pointer transition-colors focus:outline-none">
            <div className="flex items-center gap-2 min-w-0">
              <Brain size={16} className="text-zinc-400 shrink-0 mr-2" />
              <span className="text-[13px] text-zinc-100 truncate">{currentOpt?.label ?? AUTO_MODEL_LABEL}</span>
            </div>
            <ChevronDown size={15} className={`text-zinc-400 shrink-0 ml-2 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
          </button>
          {open && (
            <>
              <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
              <div className="absolute left-0 right-0 top-full mt-1.5 bg-[#161618] border border-[#262626] rounded-xl shadow-2xl py-1 z-30">
                {[{ id: '', label: AUTO_MODEL_LABEL }, ...options].map(opt => (
                  <button key={opt.id} type="button"
                    onClick={() => { onUpdate({ model: opt.id }); setOpen(false) }}
                    className="w-full flex items-center gap-2 px-3.5 py-2 hover:bg-white/[0.04] transition-colors duration-150 focus:outline-none">
                    <span className="text-[13px] text-zinc-100">{opt.label}</span>
                    {opt.id === (currentOpt?.id ?? '') && <Check size={13} strokeWidth={2} className="text-[#10B981] ml-auto" />}
                  </button>
                ))}
                {loading && <span className="block px-3.5 py-2 text-[12px] text-zinc-500">加载模型中…</span>}
                {error && <button type="button" onClick={() => { void loadModels(bot.id) }}
                  className="w-full px-3.5 py-2 text-left text-[12px] text-[#F59E0B] hover:bg-white/[0.04]">
                  模型加载失败（点击重试）
                </button>}
              </div>
            </>
          )}
        </div>
        {providerUnconfigured && (
          <div className="text-[11.5px] text-[#F59E0B] leading-relaxed">
            服务端 .env 尚未配置 {bot.provider} 厂商模型，请添加密钥或先切回「全部可用」。
          </div>
        )}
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
  const providerLabel = PROVIDER_OPTIONS.find(p => p.id === bot.provider)?.label ?? bot.provider
  const modelLabel = useChatStreamStore(s => (s.modelsByBot[bot.id] ?? s.models).find(model => model.id === bot.model)?.label ?? providerLabel)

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
