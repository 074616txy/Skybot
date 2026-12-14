import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Blocks,
  Bot,
  Globe,
  Mail,
  MapPin,
  MessageCircle,
  Monitor,
  Plus,
  Search,
  Send,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react'
import {
  createMcpServerApi,
  createSkillApi,
  fetchPluginsOverview,
  updateMcpServerApi,
  updateSkillApi,
} from '../../api/skybotApi'
import type { McpServerRecord, SkillRecord } from '../../types/api'
import { useSettingsStore } from '../../stores/settingsStore'
import { MiraButton, MiraCard, MiraToggle } from './SettingsPrimitives'

interface BuiltinConnectorItem {
  id: string
  name: string
  statusText: string
  description: string
  builtin?: boolean
  iconBg: string
  iconColor: string
  icon: React.ReactNode
}

interface PopularConnectorItem {
  id: string
  name: string
  badge?: string
  description: string
  iconBg: string
  iconColor: string
  icon: React.ReactNode
}

const BUILTIN_CONNECTORS: ReadonlyArray<BuiltinConnectorItem> = [
  {
    id: 'builtin-github',
    name: 'GitHub',
    statusText: '已就绪 · 仓库与 PR 读写',
    description: '仓库、议题、PR、Actions 与代码检索',
    iconBg: '#F8FAFC',
    iconColor: '#111827',
    icon: <Blocks size={18} />,
  },
  {
    id: 'builtin-playwright',
    name: 'Playwright',
    statusText: '浏览器自动化',
    description: '网页交互、截图与端到端页面验证',
    iconBg: '#F8FAFC',
    iconColor: '#16A34A',
    icon: <Globe size={18} />,
  },
  {
    id: 'builtin-computer-use',
    name: 'Computer Use',
    statusText: '桌面窗口控制',
    description: '让智能体打开网页、操作电脑上的应用',
    builtin: true,
    iconBg: '#111827',
    iconColor: '#60A5FA',
    icon: <Monitor size={18} />,
  },
  {
    id: 'builtin-web-data',
    name: '全网数据',
    statusText: '联网搜索与信息抓取',
    description: '检索技术文档、开源仓库与公开网页信息',
    builtin: true,
    iconBg: '#2C313B',
    iconColor: '#9CA3AF',
    icon: <Sparkles size={18} />,
  },
]

const POPULAR_CONNECTORS: ReadonlyArray<PopularConnectorItem> = [
  {
    id: 'pop-feishu',
    name: '飞书 Feishu',
    description: '搜索、读写云文档和评论，查找同事',
    iconBg: '#F8FAFC',
    iconColor: '#0EA5E9',
    icon: <Send size={17} />,
  },
  {
    id: 'pop-dingtalk',
    name: '钉钉 DingTalk',
    description: '在钉钉 MCP 广场选一个服务（文档、日程等）接入',
    iconBg: '#2563EB',
    iconColor: '#FFFFFF',
    icon: <MessageCircle size={17} />,
  },
  {
    id: 'pop-wecom',
    name: '企业微信 WeCom',
    description: '企业微信官方 MCP（API 模式智能机器人）：消息、文档',
    iconBg: '#F8FAFC',
    iconColor: '#2563EB',
    icon: <Bot size={17} />,
  },
  {
    id: 'pop-qqmail',
    name: 'QQ 邮箱',
    badge: '社区',
    description: 'QQ 邮箱，用授权码登录：搜索、阅读、起草、发送、归档',
    iconBg: '#FACC15',
    iconColor: '#111827',
    icon: <Mail size={17} />,
  },
  {
    id: 'pop-netease',
    name: '网易邮箱 (163 / 126)',
    badge: '社区',
    description: '网易 163 邮箱，用授权码登录：搜索、阅读、起草、发送',
    iconBg: '#F8FAFC',
    iconColor: '#DC2626',
    icon: <Mail size={17} />,
  },
  {
    id: 'pop-amap',
    name: '高德地图 Amap',
    description: '地理编码、路径规划、POI、天气查询',
    iconBg: '#F8FAFC',
    iconColor: '#0284C7',
    icon: <MapPin size={17} />,
  },
]

export function PluginsTab() {
  const builtinPluginEnabled = useSettingsStore(s => s.builtinPluginEnabled)
  const connectedPopularPlugins = useSettingsStore(s => s.connectedPopularPlugins)
  const toggleBuiltinPlugin = useSettingsStore(s => s.toggleBuiltinPlugin)
  const togglePopularPlugin = useSettingsStore(s => s.togglePopularPlugin)

  const [subTab, setSubTab] = useState<'connectors' | 'skills'>('connectors')
  const [search, setSearch] = useState('')
  const [mcpServers, setMcpServers] = useState<McpServerRecord[]>([])
  const [skills, setSkills] = useState<SkillRecord[]>([])
  const [addOpen, setAddOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newTarget, setNewTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const loadPlugins = useCallback(async () => {
    try {
      const data = await fetchPluginsOverview()
      setMcpServers(data.mcp_servers ?? [])
      setSkills(data.skills ?? [])
    } catch {
      // ignore when backend plugins endpoint is unreachable
    }
  }, [])

  useEffect(() => {
    void loadPlugins()
  }, [loadPlugins])

  const q = search.trim().toLowerCase()

  const filteredBuiltin = useMemo(
    () => BUILTIN_CONNECTORS.filter(c => !q || c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)),
    [q],
  )
  const filteredMcp = useMemo(
    () => mcpServers.filter(m => !q || m.name.toLowerCase().includes(q) || (m.url ?? '').toLowerCase().includes(q) || (m.command ?? '').toLowerCase().includes(q)),
    [mcpServers, q],
  )
  const filteredPopular = useMemo(
    () => POPULAR_CONNECTORS.filter(c => !q || c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)),
    [q],
  )
  const filteredSkills = useMemo(
    () => skills.filter(s => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)),
    [skills, q],
  )

  async function handleToggleMcp(server: McpServerRecord, next: boolean) {
    setMcpServers(prev => prev.map(m => (m.id === server.id ? { ...m, enabled: next } : m)))
    try {
      await updateMcpServerApi(server.id, { enabled: next })
    } catch {
      // revert silently if needed
    }
  }

  async function handleToggleSkill(skill: SkillRecord, next: boolean) {
    setSkills(prev => prev.map(s => (s.id === skill.id ? { ...s, enabled: next } : s)))
    try {
      await updateSkillApi(skill.id, { enabled: next })
    } catch {
      // ignore
    }
  }

  async function handleManualAdd(e: React.FormEvent) {
    e.preventDefault()
    if (!newName.trim()) return
    setBusy(true)
    setNotice(null)
    try {
      if (subTab === 'connectors') {
        await createMcpServerApi({
          name: newName.trim(),
          transport: newTarget.startsWith('http') ? 'http' : 'stdio',
          scope: 'global',
          url: newTarget.startsWith('http') ? newTarget.trim() : undefined,
          command: !newTarget.startsWith('http') ? (newTarget.trim() || 'npx') : undefined,
        })
        await loadPlugins()
        setNotice(`已添加连接器「${newName.trim()}」。`)
      } else {
        const slug = newName.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || `skill-${Date.now()}`
        await createSkillApi({
          slug,
          name: newName.trim(),
          description: newDesc.trim() || '自定义技能',
          content: newTarget.trim() || `# ${newName.trim()}\n`,
          scope: 'global',
        })
        await loadPlugins()
        setNotice(`已创建技能「${newName.trim()}」。`)
      }
      setNewName('')
      setNewDesc('')
      setNewTarget('')
      setAddOpen(false)
    } catch (err) {
      setNotice((err as Error).message || '添加失败，请检查后端服务状态。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* 顶部双 Tab + 搜索 + 手动添加 */}
      <div className="flex items-center justify-between gap-3 flex-wrap border-b border-white/[0.07] pb-3">
        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => setSubTab('connectors')}
            className={`relative pb-2 text-[14px] font-medium transition-colors cursor-pointer ${
              subTab === 'connectors' ? 'text-[#F3F4F6]' : 'text-[#8B92A0] hover:text-[#D1D5DB]'
            }`}
          >
            连接器
            {subTab === 'connectors' && (
              <span className="absolute left-0 right-0 -bottom-[13px] h-[2px] bg-[#E5E7EB] rounded-full" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('skills')}
            className={`relative pb-2 text-[14px] font-medium transition-colors cursor-pointer ${
              subTab === 'skills' ? 'text-[#F3F4F6]' : 'text-[#8B92A0] hover:text-[#D1D5DB]'
            }`}
          >
            技能
            {subTab === 'skills' && (
              <span className="absolute left-0 right-0 -bottom-[13px] h-[2px] bg-[#E5E7EB] rounded-full" />
            )}
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative w-[220px]">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8B92A0]" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="搜索插件"
              className="w-full h-8 pl-8 pr-3 rounded-[8px] bg-[#1F2329] border border-white/[0.08] text-[12.5px] text-[#E5E7EB] placeholder:text-[#6B7280] outline-none focus:border-white/[0.2]"
            />
          </div>
          <MiraButton variant="ghost" onClick={() => setAddOpen(v => !v)}>
            <Plus size={14} />
            <span>手动添加</span>
          </MiraButton>
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-[8px] bg-[#1F2329] border border-white/[0.08] text-[12px] text-[#D1D5DB]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-[#8B92A0] hover:text-white cursor-pointer">
            <X size={13} />
          </button>
        </div>
      )}

      {/* 手动添加折叠表单 */}
      {addOpen && (
        <MiraCard className="p-4">
          <form onSubmit={e => { void handleManualAdd(e) }} className="flex flex-col gap-3">
            <div className="text-[13px] font-medium text-[#F3F4F6]">
              {subTab === 'connectors' ? '手动添加 MCP 连接器' : '手动新建技能'}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <input
                type="text"
                required
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder={subTab === 'connectors' ? '名称（如 Notion MCP）' : '技能名称'}
                className="h-9 px-3 rounded-[8px] bg-[#262A31] border border-white/[0.09] text-[12.5px] text-[#F3F4F6] placeholder:text-[#6B7280] outline-none focus:border-white/[0.2]"
              />
              <input
                type="text"
                value={newTarget}
                onChange={e => setNewTarget(e.target.value)}
                placeholder={subTab === 'connectors' ? 'URL 或命令（如 https://... / npx ...）' : '技能指令摘要'}
                className="h-9 px-3 rounded-[8px] bg-[#262A31] border border-white/[0.09] text-[12.5px] text-[#F3F4F6] placeholder:text-[#6B7280] outline-none focus:border-white/[0.2]"
              />
              <input
                type="text"
                value={newDesc}
                onChange={e => setNewDesc(e.target.value)}
                placeholder="一句话功能简介"
                className="h-9 px-3 rounded-[8px] bg-[#262A31] border border-white/[0.09] text-[12.5px] text-[#F3F4F6] placeholder:text-[#6B7280] outline-none focus:border-white/[0.2]"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <MiraButton variant="ghost" onClick={() => setAddOpen(false)}>取消</MiraButton>
              <MiraButton type="submit" variant="primary" disabled={busy}>
                {busy ? '保存中…' : '确认添加'}
              </MiraButton>
            </div>
          </form>
        </MiraCard>
      )}

      {subTab === 'connectors' ? (
        <>
          {/* 已添加区：3 列卡片网格 */}
          <section>
            <div className="flex items-baseline gap-2 mb-3">
              <h3 className="text-[13.5px] font-semibold text-[#F3F4F6]">已添加</h3>
              <span className="text-[12px] text-[#8B92A0]">{filteredBuiltin.length + filteredMcp.length}</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {filteredBuiltin.map(item => {
                const enabled = builtinPluginEnabled[item.id] ?? true
                return (
                  <MiraCard key={item.id} className="p-4 flex flex-col justify-between gap-2.5 min-h-[112px]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className="w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0"
                          style={{ background: item.iconBg, color: item.iconColor }}
                        >
                          {item.icon}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[13.5px] font-medium text-[#F3F4F6] truncate">{item.name}</span>
                            {item.builtin && (
                              <span className="px-1.5 py-0.5 rounded-[5px] bg-white/[0.08] text-[10px] text-[#9CA3AF] leading-none">
                                内置
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 text-[11.5px] text-[#9CA3AF] mt-1">
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${enabled ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
                            <span className="truncate">{item.statusText}</span>
                          </div>
                        </div>
                      </div>
                      <MiraToggle
                        checked={enabled}
                        onChange={() => toggleBuiltinPlugin(item.id)}
                        ariaLabel={`开关 ${item.name}`}
                      />
                    </div>
                    <div className="text-[11.5px] text-[#8B92A0] line-clamp-2 pl-[52px]">
                      {item.description}
                    </div>
                  </MiraCard>
                )
              })}

              {filteredMcp.map(server => (
                <MiraCard key={server.id} className="p-4 flex flex-col justify-between gap-2.5 min-h-[112px]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-[10px] bg-[#2B303A] text-[#E5E7EB] flex items-center justify-center shrink-0">
                        <Wrench size={17} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13.5px] font-medium text-[#F3F4F6] truncate">{server.name}</span>
                          <span className="px-1.5 py-0.5 rounded-[5px] bg-white/[0.08] text-[10px] text-[#9CA3AF] leading-none">
                            MCP
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11.5px] text-[#9CA3AF] mt-1">
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${server.enabled ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
                          <span className="truncate">{server.transport.toUpperCase()} · {server.enabled ? '已接入' : '已停用'}</span>
                        </div>
                      </div>
                    </div>
                    <MiraToggle
                      checked={server.enabled}
                      onChange={v => { void handleToggleMcp(server, v) }}
                      ariaLabel={`开关 ${server.name}`}
                    />
                  </div>
                  <div className="text-[11.5px] text-[#8B92A0] line-clamp-2 pl-[52px]">
                    {server.health_message || server.url || server.command || '自定义 MCP 服务'}
                  </div>
                </MiraCard>
              ))}
            </div>
          </section>

          <div className="border-t border-white/[0.07]" />

          {/* 可以添加（热门）区 */}
          <section>
            <div className="flex items-baseline justify-between mb-1">
              <div className="flex items-baseline gap-2">
                <h3 className="text-[14px] font-semibold text-[#F3F4F6]">可以添加</h3>
                <span className="text-[12px] text-[#8B92A0]">{filteredPopular.length}</span>
              </div>
            </div>
            <div className="text-[12px] text-[#8B92A0] mb-3">热门</div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {filteredPopular.map(item => {
                const connected = Boolean(connectedPopularPlugins[item.id])
                return (
                  <MiraCard key={item.id} className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className="w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0"
                        style={{ background: item.iconBg, color: item.iconColor }}
                      >
                        {item.icon}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[13px] font-medium text-[#F3F4F6] truncate">{item.name}</span>
                          {item.badge && (
                            <span className="px-1.5 py-0.5 rounded-[5px] bg-white/[0.08] text-[10px] text-[#9CA3AF] leading-none">
                              {item.badge}
                            </span>
                          )}
                        </div>
                        <div className="text-[11.5px] text-[#8B92A0] line-clamp-2 mt-1 leading-relaxed">
                          {item.description}
                        </div>
                      </div>
                    </div>
                    <MiraButton
                      variant={connected ? 'primary' : 'secondary'}
                      className="shrink-0"
                      onClick={() => togglePopularPlugin(item.id)}
                    >
                      {connected ? '已连接' : '连接'}
                    </MiraButton>
                  </MiraCard>
                )
              })}
            </div>
          </section>
        </>
      ) : (
        /* 技能 Tab */
        <section>
          <div className="flex items-baseline gap-2 mb-3">
            <h3 className="text-[13.5px] font-semibold text-[#F3F4F6]">已安装技能</h3>
            <span className="text-[12px] text-[#8B92A0]">{filteredSkills.length}</span>
          </div>

          {filteredSkills.length === 0 ? (
            <MiraCard className="p-10 text-center text-[13px] text-[#8B92A0]">
              暂未检测到已安装技能，点击右上角「+ 手动添加」即可创建自定义技能。
            </MiraCard>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {filteredSkills.map(skill => (
                <MiraCard key={skill.id} className="p-4 flex flex-col justify-between gap-2.5 min-h-[112px]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-[10px] bg-[#2B303A] text-[#E5E7EB] flex items-center justify-center shrink-0">
                        <Sparkles size={17} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium text-[#F3F4F6] truncate">{skill.name}</div>
                        <div className="flex items-center gap-1.5 text-[11.5px] text-[#9CA3AF] mt-1">
                          <span className={`w-1.5 h-1.5 rounded-full ${skill.enabled ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
                          <span>{skill.enabled ? '已启用' : '已停用'}</span>
                        </div>
                      </div>
                    </div>
                    <MiraToggle
                      checked={skill.enabled}
                      onChange={v => { void handleToggleSkill(skill, v) }}
                      ariaLabel={`开关技能 ${skill.name}`}
                    />
                  </div>
                  <div className="text-[11.5px] text-[#8B92A0] line-clamp-2 pl-[52px]">
                    {skill.description || '无描述'}
                  </div>
                </MiraCard>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
