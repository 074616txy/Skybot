import {
  Activity,
  FileCode2,
  FolderTree,
  PanelRightClose,
  Sparkles,
  UserCog,
} from 'lucide-react'
import { useStore } from '../../store'
import { type RightDockSlotId, useShellStore } from '../../stores/shellStore'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
import { P1BotDocsPanel } from '../p1/P1BotDocsPanel'

interface DockItem {
  id: RightDockSlotId
  label: string
  icon: React.ReactNode
}

/**
 * 全站通用右侧 40px 极窄折叠图标停靠栏（Dock） + 平滑滑出通用右侧抽屉容器
 * - 默认收起态，不占屏
 * - 点击停靠栏图标后平滑滑出通用抽屉容器
 * - 为 Flow 人设记忆面板与 Studio 文件树/Diff 抽屉预留标准插槽
 */
export function RightDock() {
  const workspaceMode = useStore(s => s.workspaceMode)
  const rightDockOpen = useShellStore(s => s.rightDockOpen)
  const rightDockSlot = useShellStore(s => s.rightDockSlot)
  const setRightDockOpen = useShellStore(s => s.setRightDockOpen)
  const toggleRightDockSlot = useShellStore(s => s.toggleRightDockSlot)

  const flowBots = useP1WorkspaceStore(s => s.flowBots)
  const selectedFlowBotId = useP1WorkspaceStore(s => s.selectedFlowBotId)
  const studioProjects = useP1WorkspaceStore(s => s.studioProjects)
  const selectedStudioProjectId = useP1WorkspaceStore(s => s.selectedStudioProjectId)

  const isStudio = workspaceMode === 'studio'
  const accentColor = isStudio ? '#8CC8FF' : '#8CE0C3'

  const currentFlowBot = flowBots.find(b => b.id === selectedFlowBotId) ?? flowBots[0] ?? null
  const currentProject = studioProjects.find(p => p.project_id === selectedStudioProjectId) ?? studioProjects[0] ?? null

  const dockItems: DockItem[] = isStudio
    ? [
        { id: 'files', label: '项目文件树', icon: <FolderTree size={16} strokeWidth={1.75} /> },
        { id: 'monitor', label: '代码 Diff 与运行', icon: <FileCode2 size={16} strokeWidth={1.75} /> },
        { id: 'context', label: '工程上下文与成员', icon: <UserCog size={16} strokeWidth={1.75} /> },
      ]
    : [
        { id: 'context', label: '人设与长期记忆', icon: <Sparkles size={16} strokeWidth={1.75} /> },
        { id: 'files', label: '会话关联资料', icon: <FolderTree size={16} strokeWidth={1.75} /> },
        { id: 'monitor', label: '后台动态', icon: <Activity size={16} strokeWidth={1.75} /> },
      ]

  const activeDockMeta = dockItems.find(d => d.id === rightDockSlot) ?? dockItems[0]

  return (
    <div data-right-dock-wrapper="true" className="flex h-full shrink-0 z-30">
      {/* 平滑滑出的通用右侧抽屉容器 */}
      <div
        data-right-dock-drawer="true"
        aria-hidden={!rightDockOpen}
        style={{
          width: rightDockOpen ? 340 : 0,
          transition: 'width 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="h-full overflow-hidden bg-[#1A1D24] border-l border-white/[0.08] flex flex-col shrink-0"
      >
        {rightDockOpen && (
          <div className="w-[340px] h-full flex flex-col min-h-0">
            {/* 抽屉顶栏 */}
            <div className="h-11 px-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span style={{ color: accentColor }} className="shrink-0">
                  {activeDockMeta.icon}
                </span>
                <span className="text-[12.5px] font-semibold text-[#E8ECF4] truncate">
                  {activeDockMeta.label}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRightDockOpen(false)}
                aria-label="收起右侧抽屉"
                title="收起"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-[#DCE4F2] hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <PanelRightClose size={14} />
              </button>
            </div>

            {/* 抽屉标准插槽内容 */}
            <div className="flex-1 min-h-0 overflow-y-auto p-3.5">
              {!isStudio && rightDockSlot === 'context' && currentFlowBot ? (
                <div className="h-full flex flex-col">
                  <div className="mb-3 px-3 py-2 rounded-xl bg-[#121418] border border-white/[0.07]">
                    <div className="text-[12px] font-medium text-[#8CE0C3]">
                      {currentFlowBot.name}
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      {currentFlowBot.role || '个人随行助手 · 独立 SOUL 与 MEMORY'}
                    </div>
                  </div>
                  <div className="flex-1 min-h-0">
                    <P1BotDocsPanel target={{ scope: 'personal', botId: currentFlowBot.id }} />
                  </div>
                </div>
              ) : isStudio && rightDockSlot === 'files' ? (
                <div className="flex flex-col gap-3">
                  <div className="p-3 rounded-xl bg-[#121418] border border-white/[0.08]">
                    <div className="text-[11px] text-zinc-400">当前绑定工作目录</div>
                    <div className="text-[12px] font-mono text-[#8CC8FF] mt-1 break-all">
                      {currentProject?.workspace_root || '尚未绑定工程目录'}
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-[#121418]/70 border border-dashed border-white/[0.1] text-center">
                    <FolderTree size={20} className="mx-auto text-[#8CC8FF]/70 mb-2" />
                    <div className="text-[12.5px] font-medium text-zinc-200">项目文件树插槽已就绪</div>
                    <div className="text-[11.5px] text-zinc-500 mt-1 leading-relaxed">
                      旧版挤在会话列表底部的目录树已迁出至此，后续阶段将在此直接浏览代码文件与快速 @ 引用。
                    </div>
                  </div>
                </div>
              ) : isStudio && rightDockSlot === 'monitor' ? (
                <div className="p-4 rounded-xl bg-[#121418]/70 border border-dashed border-white/[0.1] text-center">
                  <FileCode2 size={20} className="mx-auto text-[#8CC8FF]/70 mb-2" />
                  <div className="text-[12.5px] font-medium text-zinc-200">Git Diff 与代码变更抽屉</div>
                  <div className="text-[11.5px] text-zinc-500 mt-1 leading-relaxed">
                    按需展开查看当前项目的代码改动、分支状态与终端输出，不再常驻挤占主画布。
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[#121418]/70 border border-dashed border-white/[0.1] text-center">
                  <Sparkles size={20} style={{ color: accentColor }} className="mx-auto opacity-75 mb-2" />
                  <div className="text-[12.5px] font-medium text-zinc-200">{activeDockMeta.label}</div>
                  <div className="text-[11.5px] text-zinc-500 mt-1 leading-relaxed">
                    通用右侧抽屉标准插槽已就绪，点击右侧停靠栏图标可随时展开或收起。
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 极窄 40px 图标停靠栏（Dock） */}
      <aside
        data-right-dock-bar="true"
        aria-label="右侧停靠栏"
        className="w-[40px] h-full bg-[#121418] border-l border-white/[0.08] flex flex-col items-center py-3 gap-2 select-none shrink-0"
      >
        {dockItems.map(item => {
          const active = rightDockOpen && rightDockSlot === item.id
          return (
            <button
              key={item.id}
              type="button"
              title={item.label}
              aria-label={item.label}
              aria-pressed={active}
              onClick={() => toggleRightDockSlot(item.id)}
              style={active ? { color: accentColor, borderColor: `${accentColor}44`, backgroundColor: `${accentColor}1A` } : undefined}
              className={`w-7 h-7 rounded-[8px] border flex items-center justify-center transition-all cursor-pointer ${
                active
                  ? ''
                  : 'border-transparent text-zinc-500 hover:text-[#DCE4F2] hover:bg-white/[0.06]'
              }`}
            >
              {item.icon}
            </button>
          )
        })}
      </aside>
    </div>
  )
}
