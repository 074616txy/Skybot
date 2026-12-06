import { useState, useRef } from 'react'
import {
  ChevronRight, Trash2, Copy, Check,
  ShieldCheck, Brain,
} from 'lucide-react'
import type { DrawerBot } from './types'
import { BotAvatar } from './BotAvatar'

// ── Shared primitives ─────────────────────────────────────────────────────

const PRESET_PALETTE = ['#F5E6C8','#FDBA74','#93C5FD','#FDA4AF','#C4B5FD','#34D399','#22D3EE','#F472B6']
const MODEL_OPTS = ['Claude Sonnet','Claude Opus','GPT-5','DeepSeek-V3','DeepSeek-R1']
const EFFORT_OPTS = ['Off','Low','Med','High']
const SCOPE_OPTS = ['全部可写','仅 app/web','仅 app/core','仅 docs','只读评审']
const PERMISSION_LEVELS = [
  { label:'与聊天相同', desc:'像任何新聊天一样，按你的聊天权限设置开始' },
  { label:'请求批准',   desc:'在设置未允许的编辑和命令前询问' },
  { label:'接受编辑',   desc:'批准文件编辑和文件命令，其余操作会询问' },
  { label:'替我批准',   desc:'代你审核批准请求' },
  { label:'完全访问',   desc:'编辑或运行命令前从不询问' },
]

export function Toggle({ on, onChange }: { on: boolean; onChange: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={onChange}
      className={`w-7 h-4 rounded-full flex items-center px-0.5 transition-colors duration-200 flex-shrink-0 focus:outline-none focus-visible:outline-none ${on ? 'bg-[#10B981]' : 'bg-[#262626]'}`}>
      <span className={`w-3 h-3 rounded-full bg-zinc-100 transition-transform duration-200 ${on ? 'translate-x-3' : ''}`} />
    </button>
  )
}

export type SettingsPage = 'main' | 'model' | 'permission' | 'soul' | 'memory' | 'tools' | 'skills'

// ── Subpage: 智能体和模型 ──────────────────────────────────────────────────

function SubpageModel({ bot, onUpdate }: { bot: DrawerBot; onUpdate: (p: Partial<DrawerBot>) => void }) {
  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      <div className="bg-[#161616] border border-[#262626] rounded-xl p-3.5 flex flex-col gap-3">
        <div>
          <div className="text-[13px] text-zinc-100 font-medium mb-1">智能体</div>
          <div className="text-[12px] text-zinc-500 leading-relaxed">用于 bot 的对话和自动化。新模型适用于新对话；主聊天会保留当前使用的模型</div>
        </div>
        <select
          value={bot.model}
          onChange={e => onUpdate({ model: e.target.value })}
          className="w-full text-[12px] px-3 py-2 rounded-lg bg-[#111113] border border-[#262626] text-zinc-200 outline-none focus:border-[#10B981]/50 transition-colors duration-150 cursor-pointer"
        >
          {MODEL_OPTS.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
        <div>
          <div className="text-[11px] text-zinc-500 mb-2">思考强度</div>
          <div className="flex gap-1 p-0.5 bg-[#111113] border border-[#262626] rounded-lg">
            {EFFORT_OPTS.map(e => (
              <button key={e} type="button"
                onClick={() => onUpdate({ effort: e })}
                className={`flex-1 text-[12px] py-1.5 rounded-md transition-colors duration-150 focus:outline-none focus-visible:outline-none ${bot.effort === e ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>
                {e}
              </button>
            ))}
          </div>
        </div>
        <div className="text-[11px] text-zinc-600 leading-relaxed border-t border-[#262626] pt-2.5">正在使用你的聊天默认设置。后台运行使用你的"智能体"设置</div>
      </div>
    </div>
  )
}

// ── Subpage: 权限 ──────────────────────────────────────────────────────────

function SubpagePermission({ bot, onUpdate }: { bot: DrawerBot; onUpdate: (p: Partial<DrawerBot>) => void }) {
  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      <div className="bg-[#161616] border border-[#262626] rounded-xl divide-y divide-[#262626]">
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

      <div className="bg-[#161616] border border-[#262626] rounded-xl overflow-hidden">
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
      <div className="text-[11px] text-zinc-600 px-1">新会话的初始权限。超出此权限的操作会在会话中请求批准</div>
    </div>
  )
}

// ── Subpage: 灵魂 ──────────────────────────────────────────────────────────

function SubpageSoul({ bot, onUpdate }: { bot: DrawerBot; onUpdate: (p: Partial<DrawerBot>) => void }) {
  const [mode, setMode] = useState<'read' | 'edit'>('read')
  const [draft, setDraft] = useState(bot.soulContent)
  const [saved, setSaved] = useState(true)

  function handleChange(v: string) { setDraft(v); setSaved(false) }
  function handleSave() { onUpdate({ soulContent: draft }); setSaved(true) }

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-mono text-zinc-400">SOUL.md</span>
        <div className="flex items-center gap-2">
          <span className={`text-[11px] ${saved ? 'text-[#10B981]' : 'text-zinc-400'}`}>{saved ? '✓ 已保存' : '已修改'}</span>
          <div className="flex p-0.5 bg-[#161616] border border-[#262626] rounded-lg">
            {(['read','edit'] as const).map(m => (
              <button key={m} type="button" onClick={() => { setMode(m); if (m === 'edit') setSaved(draft === bot.soulContent) }}
                className={`text-[11px] px-2.5 py-1 rounded-md transition-colors duration-150 focus:outline-none focus-visible:outline-none ${mode === m ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>
                {m === 'read' ? '阅读' : '编辑'}
              </button>
            ))}
          </div>
        </div>
      </div>
      {mode === 'read' ? (
        <div className="bg-[#161616] border border-[#262626] rounded-xl px-3.5 py-3 text-[12px] text-zinc-200 leading-relaxed whitespace-pre-wrap font-sans">
          {bot.soulContent || <span className="text-zinc-600">暂无灵魂内容</span>}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <textarea
            value={draft}
            onChange={e => handleChange(e.target.value)}
            className="w-full min-h-[300px] text-[11.5px] font-mono leading-relaxed px-3 py-2.5 rounded-xl bg-[#111113] border border-[#262626] text-zinc-200 outline-none focus:border-[#10B981]/50 transition-colors duration-150 resize-none [&::-webkit-scrollbar]:hidden"
            spellCheck={false}
          />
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

// ── Subpage: 工具 ──────────────────────────────────────────────────────────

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
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      <div className="bg-[#161616] border border-[#262626] rounded-xl overflow-hidden">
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

      <div className="bg-[#161616] border border-[#262626] rounded-xl overflow-hidden">
        <button type="button" onClick={() => setBuiltinExpanded(e => !e)}
          className="w-full flex items-center justify-between px-3.5 pt-2.5 pb-2.5 focus:outline-none focus-visible:outline-none">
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
                <Toggle on={builtinToggles[i]} onChange={() => setBuiltinToggles(ts => ts.map((v, j) => j === i ? !v : v))} />
              </div>
            ))}
          </div>
        )}
      </div>

      <button type="button" className="text-[12px] text-zinc-500 hover:text-zinc-300 transition-colors duration-150 text-left px-1">
        + 添加工具
      </button>
    </div>
  )
}

// ── Subpage: 技能 ──────────────────────────────────────────────────────────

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
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      <div className="bg-[#161616] border border-[#262626] rounded-xl overflow-hidden">
        <div className="text-[11px] text-zinc-500 px-3.5 pt-2.5 pb-1">已启用技能</div>
        <div className="divide-y divide-[#1e1e1e]">
          {skills.map((s, i) => (
            <div key={s.id} className="flex items-start justify-between px-3.5 py-2.5 border-t border-[#1e1e1e]">
              <div className="flex-1 min-w-0 mr-2">
                <div className="text-[13px] text-zinc-200">{s.label}</div>
                <div className="text-[11px] text-zinc-500 mt-0.5">{s.desc}</div>
              </div>
              <Toggle on={toggles[i]} onChange={() => setToggles(ts => ts.map((v, j) => j === i ? !v : v))} />
            </div>
          ))}
        </div>
      </div>
      <button type="button" className="text-[12px] text-zinc-500 hover:text-zinc-300 transition-colors duration-150 text-left px-1">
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
  onNavigate,
  onSwitchToConnectors,
}: {
  bot: DrawerBot
  bots: DrawerBot[]
  subpage: SettingsPage
  onUpdateBot: (id: string, patch: Partial<DrawerBot>) => void
  onNavigate: (p: SettingsPage) => void
  onSwitchToConnectors: () => void
}) {
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  function update(patch: Partial<DrawerBot>) { onUpdateBot(bot.id, patch) }

  function handleAvatarFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const url = URL.createObjectURL(file)
    update({ avatarUrl: url })
  }

  function handleCopyPath() {
    navigator.clipboard.writeText(`app/bots/${bot.id}`).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const connectedCount = bot.connectors.filter(c => c.connected).length
  const enabledToolsCount = 2
  const enabledSkillsCount = (SKILLS_BY_BOT[bot.id] ?? SKILLS_BY_BOT.default).length

  if (subpage === 'model')      return <SubpageModel bot={bot} onUpdate={update} />
  if (subpage === 'permission') return <SubpagePermission bot={bot} onUpdate={update} />
  if (subpage === 'soul')       return <SubpageSoul bot={bot} onUpdate={update} />
  if (subpage === 'memory')     return <SubpageMemory bot={bot} onUpdate={update} />
  if (subpage === 'tools')      return <SubpageTools bot={bot} onSwitchTab={onSwitchToConnectors} />
  if (subpage === 'skills')     return <SubpageSkills bot={bot} />

  // main settings page
  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      {/* 身份名片 */}
      <div className="relative bg-[#161616] border border-[#262626] rounded-xl overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-10 pointer-events-none opacity-[0.14]"
          style={{ background: `radial-gradient(ellipse 70% 100% at 50% 0%, ${bot.themeColor}, transparent 70%)` }} />
        <div className="relative flex items-center gap-2.5 px-3.5 py-2.5">
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarFile} />
          <button type="button" onClick={() => fileInputRef.current?.click()} className="relative flex-shrink-0 group focus:outline-none focus-visible:outline-none">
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
              className="w-5 h-5 rounded-full border-2 border-[#262626] hover:border-zinc-500 transition-colors duration-150 flex-shrink-0 focus:outline-none focus-visible:outline-none"
              style={{ background: bot.themeColor }} />
            {paletteOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setPaletteOpen(false)} />
                <div className="absolute right-0 top-full mt-1 p-1.5 bg-[#111113] border border-[#262626] rounded-xl shadow-2xl z-50 flex gap-1.5">
                  {PRESET_PALETTE.map(c => (
                    <button key={c} type="button"
                      onClick={() => { update({ themeColor: c }); setPaletteOpen(false) }}
                      className="w-[18px] h-[18px] rounded-full border-2 transition-colors duration-150 flex-shrink-0 focus:outline-none focus-visible:outline-none"
                      style={{ background: c, borderColor: bot.themeColor === c ? '#fff' : 'transparent' }} />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 智能体 */}
      <SettingsCard title="智能体">
        <SettingsRow label="智能体和模型" onClick={() => onNavigate('model')}
          right={<><span>{bot.model}</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="权限" onClick={() => onNavigate('permission')}
          right={<><span>{PERMISSION_LEVELS[bot.permissionLevel]?.label ?? '请求批准'}</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="设为 Leader"
          right={<Toggle on={bot.isLeader} onChange={() => update({ isLeader: !bot.isLeader })} />} />
        <SettingsRow label="已启用"
          right={<Toggle on={bot.enabled !== false} onChange={() => update({ enabled: !(bot.enabled !== false) })} />} />
      </SettingsCard>

      {/* 灵魂与记忆 */}
      <SettingsCard title="灵魂与记忆">
        <SettingsRow label="灵魂" onClick={() => onNavigate('soul')}
          right={<><span>SOUL.md</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="记忆" onClick={() => onNavigate('memory')}
          right={<><span>{bot.memories.length} 条</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="记忆维护" sublabel="每晚"
          right={<Toggle on={true} onChange={() => {}} />} />
      </SettingsCard>

      {/* 能力与目录 */}
      <SettingsCard title="能力与目录">
        <SettingsRow label="连接器" onClick={onSwitchToConnectors}
          right={<><span>{connectedCount > 0 ? `${connectedCount} 已连` : '无'}</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="工具" onClick={() => onNavigate('tools')}
          right={<><span>{enabledToolsCount}</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="技能" onClick={() => onNavigate('skills')}
          right={<><span>{enabledSkillsCount}</span><ChevronRight size={12} strokeWidth={1.75} /></>} />
        <SettingsRow label="本地目录"
          right={
            <button type="button" onClick={handleCopyPath}
              className="flex items-center gap-1.5 font-mono text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors duration-150 focus:outline-none focus-visible:outline-none">
              <span>app/bots/{bot.id}</span>
              {copied
                ? <Check size={11} strokeWidth={2} className="text-[#10B981]" />
                : <Copy size={11} strokeWidth={1.75} />}
            </button>
          } />
      </SettingsCard>

      {/* 通知 */}
      <SettingsCard title="通知">
        <SettingsRow label="静音通知" sublabel="不再发送系统通知。未读圆点仍会显示"
          right={<Toggle on={false} onChange={() => {}} />} />
        <SettingsRow label="需要权限"
          right={<Toggle on={true} onChange={() => {}} />} />
        <SettingsRow label="任务完成"
          right={<Toggle on={true} onChange={() => {}} />} />
        <SettingsRow label="无法完成"
          right={<Toggle on={true} onChange={() => {}} />} />
      </SettingsCard>

      <button type="button"
        className="flex items-center gap-2 text-[13px] text-red-400 hover:text-red-300 transition-colors duration-150 mt-1 ml-1 focus:outline-none focus-visible:outline-none">
        <Trash2 size={14} strokeWidth={1.75} />
        删除 Bot...
      </button>
    </div>
  )
}

function SubpageMemory({ bot, onUpdate }: { bot: DrawerBot; onUpdate: (p: Partial<DrawerBot>) => void }) {
  const [subTab, setSubTab] = useState<'known' | 'history'>('known')
  const [newText, setNewText] = useState('')

  function addMemory() {
    if (!newText.trim()) return
    const item = { id: Date.now().toString(), text: newText.trim(), date: '今天', source: '手动添加' }
    onUpdate({ memories: [item, ...bot.memories] })
    setNewText('')
  }

  function removeMemory(id: string) {
    onUpdate({ memories: bot.memories.filter(m => m.id !== id) })
  }

  const lineCount = bot.memories.length
  const pct = Math.min(100, (lineCount / 200) * 100)

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-3 flex flex-col gap-2.5 [&::-webkit-scrollbar]:hidden">
      <div className="flex p-0.5 bg-[#161616] border border-[#262626] rounded-lg">
        <button type="button" onClick={() => setSubTab('known')}
          className={`flex-1 text-[11.5px] py-1 rounded-md transition-colors duration-150 focus:outline-none focus-visible:outline-none ${subTab === 'known' ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>
          它知道的事 ({lineCount})
        </button>
        <button type="button" onClick={() => setSubTab('history')}
          className={`flex-1 text-[11.5px] py-1 rounded-md transition-colors duration-150 focus:outline-none focus-visible:outline-none ${subTab === 'history' ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}>
          历史记录
        </button>
      </div>

      {subTab === 'known' ? (
        <>
          <input value={newText} onChange={e => setNewText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addMemory() } }}
            placeholder="+ 记住新的内容..."
            className="w-full text-[12px] px-2.5 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-zinc-200 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/50 transition-colors duration-150" />

          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono text-zinc-500">MEMORY.md</span>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-zinc-500">{lineCount} / 200 行</span>
              <div className="w-16 h-1 bg-[#262626] rounded-full overflow-hidden">
                <div className="h-full bg-[#10B981] rounded-full" style={{ width: `${pct}%` }} />
              </div>
            </div>
          </div>

          <div className="bg-[#161616] border border-[#262626] rounded-xl divide-y divide-[#262626] overflow-hidden">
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
        <div className="bg-[#161616] border border-[#262626] rounded-xl divide-y divide-[#262626] overflow-hidden">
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

function SettingsCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-[#161616] border border-[#262626] rounded-xl overflow-hidden">
      <div className="text-[11px] text-zinc-500 px-3.5 pt-2.5 pb-1">{title}</div>
      {children}
    </div>
  )
}

function SettingsRow({
  label, right, onClick, sublabel,
}: {
  label: string; right: React.ReactNode; onClick?: () => void; sublabel?: string
}) {
  return (
    <div
      className={`flex items-center justify-between px-3.5 py-2.5 border-t border-[#1e1e1e] min-h-[44px] ${onClick ? 'cursor-pointer hover:bg-white/[0.02] transition-colors duration-150' : ''}`}
      onClick={onClick}
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-[13px] text-zinc-200">{label}</span>
        {sublabel && <span className="text-[11px] text-zinc-500 leading-tight max-w-[180px]">{sublabel}</span>}
      </div>
      <span className="text-[12px] text-zinc-500 flex items-center gap-1.5 flex-shrink-0 ml-2">{right}</span>
    </div>
  )
}
