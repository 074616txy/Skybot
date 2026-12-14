import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  FileText,
  MessageSquare,
  Plus,
  RefreshCw,
  Settings,
} from 'lucide-react'
import { deriveBotDisplayMeta } from '../../api/p1Api'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
import { P1BotConfigForm } from './P1BotConfigForm'
import { P1BotDocsPanel } from './P1BotDocsPanel'
import { P1ChatPane } from './P1ChatPane'

type FlowSubTab = 'chat' | 'config' | 'docs'

export function P1FlowWorkspace() {
  const flowBots = useP1WorkspaceStore(s => s.flowBots)
  const flowBotFailures = useP1WorkspaceStore(s => s.flowBotFailures)
  const flowLoading = useP1WorkspaceStore(s => s.flowLoading)
  const flowLoaded = useP1WorkspaceStore(s => s.flowLoaded)
  const flowError = useP1WorkspaceStore(s => s.flowError)
  const selectedFlowBotId = useP1WorkspaceStore(s => s.selectedFlowBotId)
  const setSelectedFlowBotId = useP1WorkspaceStore(s => s.setSelectedFlowBotId)
  const loadFlowBots = useP1WorkspaceStore(s => s.loadFlowBots)
  const initFlowBot = useP1WorkspaceStore(s => s.initFlowBot)
  const updateFlowBot = useP1WorkspaceStore(s => s.updateFlowBot)

  const [subTab, setSubTab] = useState<FlowSubTab>('chat')
  const [showCreate, setShowCreate] = useState(false)
  const [newId, setNewId] = useState('')
  const [newName, setNewName] = useState('')
  const [creating, setCreating] = useState(false)
  const [createErr, setCreateErr] = useState<string | null>(null)

  useEffect(() => {
    if (!flowLoaded) {
      void loadFlowBots()
    }
  }, [flowLoaded, loadFlowBots])

  const selectedBot = flowBots.find(b => b.id === selectedFlowBotId) ?? flowBots[0] ?? null

  async function handleInitBot(e: React.FormEvent) {
    e.preventDefault()
    if (!newId.trim() || !newName.trim() || creating) return
    setCreating(true)
    setCreateErr(null)
    try {
      const res = await initFlowBot({ id: newId.trim(), name: newName.trim() })
      if (res.ok) {
        setNewId('')
        setNewName('')
        setShowCreate(false)
      } else if ('conflict' in res) {
        setCreateErr(res.conflict.userHint)
      } else {
        setCreateErr(res.message)
      }
    } finally {
      setCreating(false)
    }
  }

  return (
    <div data-p1-flow-workspace="true" className="flex flex-1 min-h-0 overflow-hidden bg-[#0A0A0A]">
      {/* Left column: Flow Personal Bots */}
      <aside className="w-[264px] shrink-0 border-r border-[#262626] bg-[#0D0E11] flex flex-col min-h-0">
        <div className="px-3 py-2.5 border-b border-[#262626] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <Bot size={14} className="text-[#10B981] shrink-0" />
            <span className="text-[12.5px] font-semibold text-zinc-100 truncate">Flow 个人助手</span>
            <span className="text-[10.5px] text-zinc-500">({flowBots.length})</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => { void loadFlowBots() }}
              title="刷新个人 Bot 列表"
              className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] cursor-pointer"
            >
              <RefreshCw size={12.5} className={flowLoading ? 'animate-spin text-[#10B981]' : ''} />
            </button>
            <button
              type="button"
              onClick={() => { setShowCreate(v => !v); setCreateErr(null) }}
              title="新建 / 初始化个人 Bot"
              className="px-2 py-1 rounded-md bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/40 text-[11px] text-[#6EE7B7] inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus size={11} />
              <span>新建</span>
            </button>
          </div>
        </div>

        {showCreate && (
          <form
            onSubmit={handleInitBot}
            className="p-3 border-b border-[#262626] bg-[#111216] flex flex-col gap-2 shrink-0"
          >
            <div className="text-[11.5px] font-medium text-zinc-200">初始化个人 Bot</div>
            <input
              value={newId}
              onChange={e => setNewId(e.target.value)}
              placeholder="bot_id（如 sky、zili）"
              className="h-8 px-2.5 rounded-lg bg-[#0B0C0E] border border-[#262626] text-[12px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
            />
            <input
              value={newName}
              onChange={e => setNewName(e.target.value)}
              placeholder="显示名称（如 紫璃）"
              className="h-8 px-2.5 rounded-lg bg-[#0B0C0E] border border-[#262626] text-[12px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
            />
            {createErr && <div className="text-[11px] text-rose-300 leading-snug">{createErr}</div>}
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-2.5 py-1 rounded-md text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={creating || !newId.trim() || !newName.trim()}
                className="px-3 py-1 rounded-md bg-[#10B981] hover:bg-[#059669] text-[#0A0A0A] text-[11.5px] font-semibold disabled:opacity-45 cursor-pointer"
              >
                {creating ? '创建中…' : '初始化'}
              </button>
            </div>
          </form>
        )}

        {flowError && (
          <div className="mx-2.5 mt-2.5 px-2.5 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-[11px] text-rose-300 shrink-0">
            {flowError}
          </div>
        )}

        {flowBotFailures.length > 0 && (
          <div className="mx-2.5 mt-2 px-2.5 py-1.5 rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/35 text-[11px] text-[#FCD34D] flex items-start gap-1.5 shrink-0">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            <span>
              部分 Bot 详情拉取失败（{flowBotFailures.map(f => f.id).join(', ')}），其余已正常加载。
            </span>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1">
          {flowBots.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12px] text-zinc-500 leading-relaxed">
              {flowLoading ? '正在拉取个人 Bot…' : '暂无个人 Bot，点击右上角「新建」初始化你的第一个随行助手。'}
            </div>
          ) : (
            flowBots.map(bot => {
              const meta = deriveBotDisplayMeta(bot.id, bot.name)
              const active = selectedBot?.id === bot.id
              return (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => setSelectedFlowBotId(bot.id)}
                  className={`w-full px-2.5 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#10B981]/12 border-[#10B981]/45 text-zinc-100'
                      : 'bg-transparent border-transparent hover:bg-white/[0.04] text-zinc-300'
                  }`}
                >
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[11.5px] font-bold shrink-0"
                    style={{ backgroundColor: meta.avatar_bg, color: meta.avatar_text }}
                  >
                    {meta.initials}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[12.5px] font-medium truncate">{bot.name}</span>
                      <span className="text-[10px] font-mono text-zinc-500 shrink-0">{bot.provider}</span>
                    </div>
                    <div className="text-[11px] text-zinc-500 truncate">
                      {bot.role || bot.id} · {bot.permission_mode}
                    </div>
                  </div>
                </button>
              )
            })
          )}
        </div>
      </aside>

      {/* Main content area */}
      <main className="flex-1 min-w-0 flex flex-col min-h-0">
        {!selectedBot ? (
          <div className="flex-1 flex items-center justify-center text-[13px] text-zinc-500 p-6 text-center">
            请在左侧选择或初始化一个个人 Bot 开始 Flow 对话、配置与记忆管理。
          </div>
        ) : (
          <>
            <div className="px-4 h-10 border-b border-[#262626] bg-[#0D0E11] flex items-center justify-between gap-3 shrink-0">
              <div className="inline-flex items-center gap-1">
                {(
                  [
                    { id: 'chat', label: 'Flow 对话', Icon: MessageSquare },
                    { id: 'config', label: 'Bot 配置', Icon: Settings },
                    { id: 'docs', label: 'SOUL / MEMORY / 主题', Icon: FileText },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSubTab(id)}
                    className={`px-2.5 py-1 rounded-lg text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      subTab === id
                        ? 'bg-[#10B981]/15 text-[#6EE7B7] border border-[#10B981]/35 font-medium'
                        : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                    }`}
                  >
                    <Icon size={12.5} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              <span className="text-[11px] font-mono text-zinc-500 truncate">
                flow/bots/{selectedBot.id}
              </span>
            </div>

            <div className="flex-1 min-h-0 overflow-hidden">
              {subTab === 'chat' && (
                <P1ChatPane workspaceMode="flow" bot={selectedBot} />
              )}
              {subTab === 'config' && (
                <div className="h-full overflow-y-auto p-5">
                  <P1BotConfigForm
                    bot={selectedBot}
                    onSave={payload => updateFlowBot(selectedBot.id, payload)}
                  />
                </div>
              )}
              {subTab === 'docs' && (
                <div className="h-full p-5 flex flex-col min-h-0">
                  <P1BotDocsPanel target={{ scope: 'personal', botId: selectedBot.id }} />
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  )
}
