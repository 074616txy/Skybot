import { useEffect, useMemo, useState } from 'react'
import {
  AppWindow,
  BarChart3,
  Bot,
  FolderGit2,
  Layers,
  Palette,
  Puzzle,
  Search,
  Sparkles,
  User,
  X,
} from 'lucide-react'
import { normalizeSettingsTab, useStore } from '../../store'
import { useSettingsStore, type SettingsTabId } from '../../stores/settingsStore'
import { AgentsTab } from './AgentsTab'
import { ModelsTab } from './ModelsTab'
import { PluginsTab } from './PluginsTab'
import { QuotaUsageTab } from './QuotaUsageTab'
import { FlowSpaceTab, StudioSpaceTab } from './WorkspaceSpaceTab'
import { AccountTab } from './AccountTab'
import { AppearanceTab } from './AppearanceTab'
import { AppUpdatesTab } from './AppUpdatesTab'

interface NavItemDef {
  id: SettingsTabId
  label: string
  breadcrumb: string
  icon: React.ReactNode
  badge?: string
  keywords: string
}

const NAV_SECTIONS: ReadonlyArray<ReadonlyArray<NavItemDef>> = [
  // 基础核心（4 项）
  [
    {
      id: 'agents',
      label: '智能体',
      breadcrumb: '本机',
      icon: <Bot size={16} strokeWidth={1.75} />,
      keywords: 'agent agents 智能体 默认 新会话 claude codex deepseek 自动更新 路由',
    },
    {
      id: 'models',
      label: '模型',
      breadcrumb: '本机',
      icon: <Layers size={16} strokeWidth={1.75} />,
      keywords: 'model models 模型 供应商 中转站 api key base url deepseek kimi glm qwen openai anthropic vault 保险库',
    },
    {
      id: 'plugins',
      label: '插件',
      breadcrumb: '本机',
      icon: <Puzzle size={16} strokeWidth={1.75} />,
      keywords: 'plugin plugins 插件 连接器 mcp 技能 skill skills github playwright 飞书 钉钉',
    },
    {
      id: 'quota',
      label: '额度与用量',
      breadcrumb: '本机',
      icon: <BarChart3 size={16} strokeWidth={1.75} />,
      keywords: 'quota usage billing cost token csv 额度 用量 统计 缓存命中率 调用明细',
    },
  ],
  // 双空间入口（2 项）
  [
    {
      id: 'flow',
      label: 'Flow 随行空间',
      breadcrumb: '双空间',
      icon: <Sparkles size={16} strokeWidth={1.75} />,
      badge: 'Flow',
      keywords: 'flow 随行 空间 个人记忆 协调者',
    },
    {
      id: 'studio',
      label: 'Studio 工程舱',
      breadcrumb: '双空间',
      icon: <FolderGit2 size={16} strokeWidth={1.75} />,
      badge: 'Studio',
      keywords: 'studio 工程舱 workspace_base 工作区 路径 权限 审批 项目',
    },
  ],
  // 系统偏好（3 项）
  [
    {
      id: 'account',
      label: '账号',
      breadcrumb: '系统',
      icon: <User size={16} strokeWidth={1.75} />,
      keywords: 'account profile 账号 用户名 改名 通行密钥 passkey github slack',
    },
    {
      id: 'appearance',
      label: '外观与语言',
      breadcrumb: '系统',
      icon: <Palette size={16} strokeWidth={1.75} />,
      keywords: 'appearance theme language 外观 语言 主题 深色 浅色 字号 动效 灵动岛 dynamic island 通知',
    },
    {
      id: 'app',
      label: '应用与更新',
      breadcrumb: '系统',
      icon: <AppWindow size={16} strokeWidth={1.75} />,
      keywords: 'app updates 应用 更新 版本 服务进程 唤醒 快捷键 存储',
    },
  ],
]

const ALL_ITEMS: ReadonlyArray<NavItemDef> = NAV_SECTIONS.flat()

export function SettingsModal() {
  const open = useStore(s => s.settingsModalOpen)
  const closeSettings = useStore(s => s.closeSettings)
  const openSettings = useStore(s => s.openSettings)
  const rawPage = useStore(s => s.settingsPage)
  const setSettingsPage = useStore(s => s.setSettingsPage)
  const hydrateFromRemote = useSettingsStore(s => s.hydrateFromRemote)

  const activeTab: SettingsTabId = normalizeSettingsTab(rawPage)
  const [query, setQuery] = useState('')

  // 全局快捷键：Ctrl+, / Cmd+, 唤起设置；Esc 关闭设置
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === ',' && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        if (useStore.getState().settingsModalOpen) {
          closeSettings()
        } else {
          openSettings()
        }
        return
      }
      if (e.key === 'Escape' && useStore.getState().settingsModalOpen) {
        e.preventDefault()
        closeSettings()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeSettings, openSettings])

  useEffect(() => {
    if (open) {
      void hydrateFromRemote()
    }
  }, [open, hydrateFromRemote])

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return NAV_SECTIONS
    return NAV_SECTIONS
      .map(sec =>
        sec.filter(
          item =>
            item.label.toLowerCase().includes(q)
            || item.keywords.toLowerCase().includes(q),
        ),
      )
      .filter(sec => sec.length > 0)
  }, [query])

  if (!open) return null

  const activeMeta = ALL_ITEMS.find(i => i.id === activeTab) ?? ALL_ITEMS[0]

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="设置中心"
      data-settings-modal="true"
      onMouseDown={e => {
        if (e.target === e.currentTarget) closeSettings()
      }}
      className="fixed inset-0 z-[120] bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        className="relative w-[min(1060px,94vw)] h-[min(82vh,820px)] rounded-[12px] overflow-hidden flex bg-[#262A31] border border-white/[0.08] shadow-[0_24px_80px_rgba(0,0,0,0.68)] text-[#E5E7EB]"
      >
        {/* 左侧导航栏（固定宽 220px，背景 #181A1F） */}
        <aside className="w-[220px] shrink-0 bg-[#181A1F] border-r border-white/[0.06] flex flex-col px-3 py-4 select-none">
          <div className="px-2 mb-3 text-[16px] font-semibold text-[#F3F4F6] tracking-[-0.01em]">
            设置
          </div>

          <div className="relative mb-3.5">
            <Search size={13.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#7B8290]" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="搜索设置项..."
              aria-label="搜索设置项"
              className="w-full h-9 pl-8 pr-7 rounded-[8px] bg-[#21242B] border border-white/[0.08] text-[12.5px] text-[#E5E7EB] placeholder:text-[#7B8290] outline-none focus:border-white/[0.2] transition-colors"
            />
            {query && (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#7B8290] hover:text-[#E5E7EB] cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <nav className="flex-1 overflow-y-auto flex flex-col gap-0.5 pr-0.5" aria-label="设置导航">
            {filteredSections.length === 0 ? (
              <div className="px-3 py-6 text-center text-[12px] text-[#7B8290]">
                未找到匹配的设置项
              </div>
            ) : (
              filteredSections.map((section, secIdx) => (
                <div key={secIdx}>
                  {secIdx > 0 && <div className="my-2.5 border-t border-white/[0.07]" />}
                  <div className="flex flex-col gap-1">
                    {section.map(item => {
                      const active = item.id === activeTab
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-settings-tab={item.id}
                          onClick={() => setSettingsPage(item.id)}
                          className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[9px] text-[13.5px] transition-colors cursor-pointer text-left ${
                            active
                              ? 'bg-[#E5E7EB] text-[#111827] font-medium shadow-xs'
                              : 'text-[#9CA3AF] hover:text-[#E5E7EB] hover:bg-white/[0.05]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <span className={active ? 'text-[#111827]' : 'text-[#9CA3AF]'}>
                              {item.icon}
                            </span>
                            <span className="truncate">{item.label}</span>
                          </span>
                          {item.badge && (
                            <span
                              className={`text-[10.5px] px-1.5 py-0.5 rounded-[5px] shrink-0 ${
                                active
                                  ? 'bg-[#111827]/12 text-[#111827]'
                                  : 'text-[#7B8290]'
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))
            )}
          </nav>
        </aside>

        {/* 右侧内容区（自适应宽度，背景 #1F2228 / #262A31，内边距 28px 36px） */}
        <div className="flex-1 min-w-0 bg-[#262A31] flex flex-col relative">
          <button
            type="button"
            aria-label="关闭设置"
            onClick={closeSettings}
            className="absolute top-4 right-5 z-20 w-8 h-8 rounded-[8px] flex items-center justify-center text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>

          <div className="flex-1 overflow-y-auto px-9 py-7">
            <div className="max-w-[780px]">
              {/* 顶部面包屑与大标题 */}
              <header className="pb-5 mb-6 border-b border-white/[0.06] pr-8">
                <div className="text-[12px] text-[#8B92A0] mb-1">
                  {activeMeta.breadcrumb}
                </div>
                <h2 className="text-[21px] font-semibold text-[#F3F4F6] tracking-[-0.02em] leading-tight">
                  {activeMeta.label}
                </h2>
              </header>

              {/* 对应标签页内容 */}
              {activeTab === 'agents' && <AgentsTab />}
              {activeTab === 'models' && <ModelsTab />}
              {activeTab === 'plugins' && <PluginsTab />}
              {activeTab === 'quota' && <QuotaUsageTab />}
              {activeTab === 'flow' && <FlowSpaceTab />}
              {activeTab === 'studio' && <StudioSpaceTab />}
              {activeTab === 'account' && <AccountTab />}
              {activeTab === 'appearance' && <AppearanceTab />}
              {activeTab === 'app' && <AppUpdatesTab />}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
