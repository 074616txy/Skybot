import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  FileText,
  Hash,
  Plus,
  Settings,
  Sparkles,
} from 'lucide-react'
import { deriveBotDisplayMeta, getFlowBotSoul } from '../../api/p1Api'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
import { useShellStore } from '../../stores/shellStore'
import { FlowTwinSparkIcon } from '../shell/SkybotIcons'
import { RubberSearchInput } from '../shell/RubberSearchInput'
import { P1BotConfigForm } from './P1BotConfigForm'
import { P1BotDocsPanel } from './P1BotDocsPanel'
import { P1ChatPane } from './P1ChatPane'
import {
  FLOW_BOT_PRESETS,
  generateP1Id,
  getLocalErrorMessage,
  type BotRolePreset,
} from './p1Helpers'
import {
  P1BotPresetCreator,
  P1EmptyState,
  P1ModalShell,
  P1SidebarShell,
  P1SlideDrawer,
} from './P1SharedUI'

type FlowDrawerTab = 'docs' | 'config'
type FlowFilterTab = 'all' | 'assistant' | 'topic'

const DEFAULT_FLOW_BOT_ID = 'skybot-flow'
const DEFAULT_FLOW_BOT_NAME = '随行助手'

const FLOW_FILTER_OPTIONS: ReadonlyArray<{ id: FlowFilterTab; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'assistant', label: '助手' },
  { id: 'topic', label: '话题' },
]

export function P1FlowWorkspace() {
  const storageError = useP1WorkspaceStore(s => s.storageError)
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
  const saveBotSoul = useP1WorkspaceStore(s => s.saveBotSoul)
  const setLastSpaceConvId = useShellStore(s => s.setLastSpaceConvId)

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<FlowDrawerTab>('docs')
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createErr, setCreateErr] = useState<string | null>(null)
  const [autoBootstrapping, setAutoBootstrapping] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [filterTab, setFilterTab] = useState<FlowFilterTab>('all')

  const autoInitAttemptedRef = useRef(false)

  useEffect(() => {
    if (!flowLoaded) {
      void loadFlowBots()
    }
  }, [flowLoaded, loadFlowBots])

  // 开箱即聊：进入 Flow 若检测到个人助手列表为空，自动静默创建默认随行助手
  useEffect(() => {
    if (
      !flowLoaded
      || flowLoading
      || storageError
      || flowError
      || flowBots.length > 0
      || autoInitAttemptedRef.current
    ) {
      return
    }
    autoInitAttemptedRef.current = true
    setAutoBootstrapping(true)
    void (async () => {
      try {
        const res = await initFlowBot({
          id: DEFAULT_FLOW_BOT_ID,
          name: DEFAULT_FLOW_BOT_NAME,
        })
        if (res.ok) {
          const defaultPreset = FLOW_BOT_PRESETS[0]
          try {
            const existingSoul = await getFlowBotSoul(res.data.id)
            await saveBotSoul(
              { scope: 'personal', botId: res.data.id },
              defaultPreset.soulTemplate,
              existingSoul.etag,
            )
          } catch {
            // keep default initialized SOUL.md if optional preset write fails
          }
        }
      } finally {
        setAutoBootstrapping(false)
      }
    })()
  }, [flowLoaded, flowLoading, storageError, flowError, flowBots.length, initFlowBot, saveBotSoul])

  const selectedBot = flowBots.find(b => b.id === selectedFlowBotId) ?? flowBots[0] ?? null

  useEffect(() => {
    if (selectedBot?.id) {
      setLastSpaceConvId('flow', selectedBot.id)
    }
  }, [selectedBot?.id, setLastSpaceConvId])

  const filteredBots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return flowBots.filter(bot => {
      const isTopic = /话题|群聊|讨论|频道/.test(`${bot.name} ${bot.role || ''}`)
      if (filterTab === 'assistant' && isTopic) return false
      if (filterTab === 'topic' && !isTopic) return false
      if (!q) return true
      return (
        bot.name.toLowerCase().includes(q)
        || (bot.role || '').toLowerCase().includes(q)
      )
    })
  }, [flowBots, searchQuery, filterTab])

  async function handleCreateBot(data: {
    name: string
    preset: BotRolePreset | null
    soulContent: string
  }) {
    if (creating) return
    setCreating(true)
    setCreateErr(null)
    try {
      const botId = generateP1Id('bot', data.name)
      const res = await initFlowBot({ id: botId, name: data.name })
      if (!res.ok) {
        if ('conflict' in res) {
          setCreateErr(res.conflict.userHint)
        } else {
          setCreateErr(getLocalErrorMessage(res.error, res.message))
        }
        return
      }

      const created = res.data

      // Apply preset role (best-effort)
      if (data.preset?.role) {
        try {
          await updateFlowBot(created.id, {
            name: created.name,
            role: data.preset.role,
            provider: created.provider,
            default_model: created.default_model,
            permission_mode: created.permission_mode,
            expected_etag: created.etag,
          })
        } catch {
          // non-fatal
        }
      }

      // Write preset SOUL.md (best-effort)
      if (data.soulContent) {
        try {
          const soulView = await getFlowBotSoul(created.id)
          await saveBotSoul(
            { scope: 'personal', botId: created.id },
            data.soulContent,
            soulView.etag,
          )
        } catch {
          // non-fatal
        }
      }

      setCreateModalOpen(false)
    } finally {
      setCreating(false)
    }
  }

  return (
    <div data-p1-flow-workspace="true" className="flex flex-1 min-h-0 overflow-hidden bg-[#121418]">
      {/* Left column: Flow 随行空间（对齐 Mira：消息 • 本机 + 橡皮搜索 + 全部/助手/话题） */}
      <P1SidebarShell
        icon={<FlowTwinSparkIcon size={15} className="text-[#8CE0C3] shrink-0" />}
        title="消息 • 本机"
        count={flowBots.length}
        accent="emerald"
        loading={flowLoading || autoBootstrapping}
        onRefresh={() => { void loadFlowBots() }}
        refreshTitle="刷新随行列表"
        onCreateClick={() => { setCreateErr(null); setCreateModalOpen(true) }}
        createLabel="新建对话"
        createTitle="新建随行助手或话题对话"
        error={flowError}
        globalStorageError={storageError}
        headerExtra={
          <div className="px-2.5 pt-2.5 pb-2 border-b border-white/[0.06] flex flex-col gap-2 shrink-0">
            <RubberSearchInput
              value={searchQuery}
              onChange={setSearchQuery}
              workspaceMode="flow"
              placeholder="搜索随行助手或话题…"
            />
            <div className="flex items-center gap-1" role="tablist" aria-label="Flow 会话过滤">
              {FLOW_FILTER_OPTIONS.map(tab => {
                const active = filterTab === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilterTab(tab.id)}
                    className={`flex-1 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#8CE0C3]/[0.16] text-[#8CE0C3] border border-[#8CE0C3]/35'
                        : 'text-zinc-400 hover:text-zinc-200 border border-transparent hover:bg-white/[0.04]'
                    }`}
                  >
                    {tab.label}
                  </button>
                )
              })}
            </div>
          </div>
        }
        warningBanner={
          flowBotFailures.length > 0 ? (
            <div className="mx-2.5 mt-2 px-2.5 py-1.5 rounded-xl bg-[#F4A261]/12 border border-[#F4A261]/35 text-[11px] text-[#F6BA88] flex items-start gap-1.5 shrink-0">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />
              <span>部分助手读取异常，其余已正常加载。</span>
            </div>
          ) : null
        }
      >
        {filteredBots.length === 0 ? (
          <P1EmptyState
            compact
            icon={<Sparkles size={18} className="text-[#8CE0C3]" />}
            title={
              searchQuery.trim()
                ? '没有匹配的随行会话'
                : flowLoading || autoBootstrapping
                  ? '正在准备随行助手…'
                  : filterTab === 'topic'
                    ? '暂无日常话题'
                    : '暂无个人助手'
            }
            description={
              searchQuery.trim()
                ? '试试更换关键词或清空搜索框。'
                : flowLoading || autoBootstrapping
                  ? '正在初始化默认随行助手，马上即可开聊。'
                  : '点击上方「新建对话」创建你的专属随行助手或话题。'
            }
          />
        ) : (
          filteredBots.map(bot => {
            const meta = deriveBotDisplayMeta(bot.id, bot.name)
            const active = selectedBot?.id === bot.id
            const isTopic = /话题|群聊|讨论|频道/.test(`${bot.name} ${bot.role || ''}`)
            return (
              <button
                key={bot.id}
                type="button"
                onClick={() => setSelectedFlowBotId(bot.id)}
                className={`w-full px-2.5 py-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#8CE0C3]/[0.14] border-[#8CE0C3]/35 text-[#E8ECF4]'
                    : 'bg-transparent border-transparent hover:bg-white/[0.05] text-zinc-300'
                }`}
              >
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[11.5px] font-bold shrink-0"
                  style={{ backgroundColor: meta.avatar_bg, color: meta.avatar_text }}
                >
                  {isTopic ? <Hash size={13} /> : meta.initials}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[12.5px] font-medium truncate">{bot.name}</div>
                  <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                    {bot.role || '个人随行助手'}
                  </div>
                </div>
              </button>
            )
          })
        )}
      </P1SidebarShell>

      {/* Main chat-first area */}
      <main className="flex-1 min-w-0 flex flex-col min-h-0 bg-[#121418] pt-9">
        {!selectedBot ? (
          <P1EmptyState
            icon={<Bot size={20} className="text-[#10B981]" />}
            title={flowLoading || autoBootstrapping ? '正在为你准备随行助手…' : '开启你的随行对话'}
            description={
              storageError
                ? '请先根据顶部提示检查存储目录配置，恢复后即可立即开始对话。'
                : '随行空间为你提供轻量、独立记忆的个人助手，随时答疑、写作或头脑风暴。'
            }
            action={
              !flowLoading && !autoBootstrapping && !storageError ? (
                <button
                  type="button"
                  onClick={() => { setCreateErr(null); setCreateModalOpen(true) }}
                  className="h-9 px-4 rounded-xl bg-[#10B981] hover:bg-[#059669] text-[#0A0A0A] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Plus size={14} />
                  <span>新建个人助手</span>
                </button>
              ) : undefined
            }
          />
        ) : (
          <P1ChatPane
            workspaceMode="flow"
            bot={selectedBot}
            headerActions={
              <button
                type="button"
                data-flow-persona-drawer-btn="true"
                onClick={() => { setDrawerTab('docs'); setDrawerOpen(true) }}
                className="h-8 px-3 rounded-lg bg-[#10B981]/12 hover:bg-[#10B981]/22 border border-[#10B981]/35 text-[11.5px] font-medium text-[#6EE7B7] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <FileText size={12.5} />
                <span>人设与记忆</span>
              </button>
            }
          />
        )}
      </main>

      {/* On-demand slide-over drawer: Persona/Memory + Bot Config */}
      {selectedBot && (
        <P1SlideDrawer
          open={drawerOpen}
          title={`${selectedBot.name} · 人设与记忆`}
          subtitle="随时调整助手的性格设定、长期记忆与模型偏好"
          activeTab={drawerTab}
          onTabChange={id => setDrawerTab(id as FlowDrawerTab)}
          tabs={[
            { id: 'docs', label: '人设与记忆文档', icon: <FileText size={13} /> },
            { id: 'config', label: '助手配置', icon: <Settings size={13} /> },
          ]}
          onClose={() => setDrawerOpen(false)}
        >
          {drawerTab === 'docs' ? (
            <div className="flex-1 min-h-0 flex flex-col">
              <P1BotDocsPanel target={{ scope: 'personal', botId: selectedBot.id }} />
            </div>
          ) : (
            <P1BotConfigForm
              bot={selectedBot}
              onSave={payload => updateFlowBot(selectedBot.id, payload)}
            />
          )}
        </P1SlideDrawer>
      )}

      {/* Zero-friction create personal bot modal */}
      <P1ModalShell
        open={createModalOpen}
        title="新建个人助手"
        subtitle="只需起个名字并挑选角色预设，即可立即开启专属对话"
        busy={creating}
        onClose={() => setCreateModalOpen(false)}
      >
        <P1BotPresetCreator
          presets={FLOW_BOT_PRESETS}
          nameLabel="助手名称"
          namePlaceholder="例如：随行助手、编程搭档、写作顾问"
          submitLabel="创建并开始对话"
          accent="emerald"
          busy={creating}
          error={createErr}
          globalStorageError={storageError}
          onCancel={() => setCreateModalOpen(false)}
          onSubmit={handleCreateBot}
        />
      </P1ModalShell>
    </div>
  )
}
