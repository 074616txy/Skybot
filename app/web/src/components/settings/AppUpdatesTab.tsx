import { useState } from 'react'
import { Activity, Info, Keyboard, Monitor } from 'lucide-react'
import { useStore } from '../../store'
import { useSettingsStore } from '../../stores/settingsStore'
import {
  MiraButton,
  MiraCard,
  MiraSectionTitle,
  MiraSelect,
  MiraSettingRow,
  MiraToggle,
} from './SettingsPrimitives'

export function AppUpdatesTab() {
  const autoUpdateOnIdle = useSettingsStore(s => s.autoUpdateOnIdle)
  const followBeta = useSettingsStore(s => s.followBeta)
  const preventSleep = useSettingsStore(s => s.preventSleep)
  const keepAwakeMode = useSettingsStore(s => s.keepAwakeMode)
  const terminalFont = useSettingsStore(s => s.terminalFont)
  const memorySavingMode = useSettingsStore(s => s.memorySavingMode)
  const resumeOnInterrupt = useSettingsStore(s => s.resumeOnInterrupt)
  const syncGroupsToSpace = useSettingsStore(s => s.syncGroupsToSpace)
  const updateSettings = useSettingsStore(s => s.updateSettings)
  const p1WorkspaceEnabled = useStore(s => s.p1WorkspaceEnabled)
  const setP1WorkspaceEnabled = useStore(s => s.setP1WorkspaceEnabled)

  const [checkMsg, setCheckMsg] = useState<string | null>(null)

  const awakeLabel = keepAwakeMode === 'always' ? '始终' : keepAwakeMode === 'charging' ? '充电时' : '关闭'

  return (
    <div className="flex flex-col gap-6">
      {/* 顶部 4 张状态概览小卡（复刻 Mira 应用与更新） */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MiraCard className="p-4 flex flex-col justify-between min-h-[104px]">
          <div className="flex items-center gap-1.5 text-[12px] text-[#9CA3AF]">
            <Info size={13} />
            <span>当前版本</span>
          </div>
          <div>
            <div className="text-[19px] font-semibold text-[#F3F4F6] font-mono">v1.0.0</div>
            <div className="text-[11.5px] text-[#8B92A0] mt-0.5">Skybot Web · 开发版</div>
          </div>
        </MiraCard>

        <MiraCard className="p-4 flex flex-col justify-between min-h-[104px]">
          <div className="flex items-center gap-1.5 text-[12px] text-[#9CA3AF]">
            <Activity size={13} />
            <span>服务进程</span>
          </div>
          <div>
            <div className="text-[19px] font-semibold text-[#F3F4F6]">运行中</div>
            <div className="text-[11.5px] text-[#8B92A0] mt-0.5 font-mono">
              {typeof window !== 'undefined' ? window.location.host : 'localhost'}
            </div>
          </div>
        </MiraCard>

        <MiraCard className="p-4 flex flex-col justify-between min-h-[104px]">
          <div className="flex items-center gap-1.5 text-[12px] text-[#9CA3AF]">
            <Monitor size={13} />
            <span>保持电脑唤醒</span>
          </div>
          <div>
            <div className="text-[19px] font-semibold text-[#F3F4F6]">{awakeLabel}</div>
            <div className="text-[11.5px] text-[#8B92A0] mt-0.5">后台任务不休眠</div>
          </div>
        </MiraCard>

        <MiraCard className="p-4 flex flex-col justify-between min-h-[104px]">
          <div className="flex items-center gap-1.5 text-[12px] text-[#9CA3AF]">
            <Keyboard size={13} />
            <span>唤起设置快捷键</span>
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <kbd className="px-2 py-0.5 rounded-[6px] bg-[#282C34] border border-white/[0.1] text-[12px] font-mono text-[#E5E7EB]">
                Ctrl
              </kbd>
              <kbd className="px-2 py-0.5 rounded-[6px] bg-[#282C34] border border-white/[0.1] text-[12px] font-mono text-[#E5E7EB]">
                ,
              </kbd>
            </div>
            <div className="text-[11.5px] text-[#8B92A0] mt-1">随时呼出设置中心</div>
          </div>
        </MiraCard>
      </div>

      {/* 更新 */}
      <section>
        <MiraSectionTitle title="更新" />
        <MiraCard>
          <MiraSettingRow
            title="应用更新"
            description={checkMsg || '当前版本 v1.0.0（本地工作区运行）'}
          >
            <MiraButton
              variant="secondary"
              onClick={() => setCheckMsg('当前已是最新开发版本（v1.0.0）')}
            >
              检查更新
            </MiraButton>
          </MiraSettingRow>

          <MiraSettingRow
            title="空闲时自动更新"
            description="新版本下载好后，没有任务在跑且 10 分钟没人操作时自动重启完成更新。"
          >
            <MiraToggle
              checked={autoUpdateOnIdle}
              onChange={v => updateSettings({ autoUpdateOnIdle: v })}
              ariaLabel="空闲时自动更新"
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="跟随 Beta 版升级"
            description="每次发布即更新，早于正式版；关闭则只跟正式版。"
          >
            <MiraToggle
              checked={followBeta}
              onChange={v => updateSettings({ followBeta: v })}
              ariaLabel="跟随 Beta 版升级"
            />
          </MiraSettingRow>
        </MiraCard>
      </section>

      {/* 服务进程与通用 */}
      <section>
        <MiraSectionTitle title="通用与服务进程" />
        <MiraCard>
          <MiraSettingRow
            title="阻止息屏"
            description="长任务执行期间尽量保持页面活跃"
          >
            <MiraToggle
              checked={preventSleep}
              onChange={v => updateSettings({ preventSleep: v })}
              ariaLabel="阻止息屏"
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="保持电脑唤醒"
            description="「阻止息屏」开着时生效，桌面端接入后同步系统电源策略"
          >
            <MiraSelect
              ariaLabel="保持电脑唤醒"
              value={keepAwakeMode}
              onChange={v => updateSettings({ keepAwakeMode: v as 'always' | 'charging' | 'never' })}
              options={[
                { value: 'always', label: '始终' },
                { value: 'charging', label: '仅连接电源时' },
                { value: 'never', label: '关闭' },
              ]}
              className="min-w-[160px]"
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="终端字体"
            description="多个字体用逗号隔开"
          >
            <input
              type="text"
              value={terminalFont}
              onChange={e => updateSettings({ terminalFont: e.target.value })}
              className="w-[210px] h-8 px-3 rounded-[8px] bg-[#262A31] border border-white/[0.09] text-[12px] font-mono text-[#E5E7EB] outline-none focus:border-white/[0.22]"
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="会话内存节省"
            description="闲置会话与背景标签页自动释放缓存内存"
          >
            <MiraSelect
              ariaLabel="会话内存节省"
              value={memorySavingMode}
              onChange={v => updateSettings({ memorySavingMode: v as 'balanced' | 'aggressive' | 'off' })}
              options={[
                { value: 'balanced', label: '均衡' },
                { value: 'aggressive', label: '积极节省' },
                { value: 'off', label: '关闭' },
              ]}
              className="min-w-[140px]"
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="中断后自动继续"
            description="被重启或刷新打断后恢复上次对话上下文"
          >
            <MiraToggle
              checked={resumeOnInterrupt}
              onChange={v => updateSettings({ resumeOnInterrupt: v })}
              ariaLabel="中断后自动继续"
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="分组保存到空间"
            description="分组、侧栏折叠和会话顺序同步保存到当前空间配置"
          >
            <MiraToggle
              checked={syncGroupsToSpace}
              onChange={v => updateSettings({ syncGroupsToSpace: v })}
              ariaLabel="分组保存到空间"
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="使用 P0 经典兼容模式"
            description="仅作历史兼容兜底；默认关闭以使用 Flow / Studio 双空间 P1 架构"
          >
            <MiraToggle
              checked={!p1WorkspaceEnabled}
              onChange={v => setP1WorkspaceEnabled(!v)}
              ariaLabel="使用 P0 经典兼容模式"
            />
          </MiraSettingRow>
        </MiraCard>
      </section>

      {/* 存储占用展示 */}
      <section>
        <MiraSectionTitle
          title="存储"
          subtitle="会话交付的文件在这台电脑上额外占用的空间。项目里的原文件不算在内，也不会被删。"
        />
        <MiraCard>
          <MiraSettingRow title="本地配置与偏好缓存" description="保存于浏览器 localStorage 与本机设置文件">
            <span className="text-[12.5px] font-mono text-[#9CA3AF]">约 12 KB</span>
          </MiraSettingRow>
          <MiraSettingRow title="交付文件的副本" description="对话里的图片和项目外文件的副本">
            <span className="text-[12.5px] font-mono text-[#9CA3AF]">0 B</span>
          </MiraSettingRow>
          <MiraSettingRow title="文档回收站" description="0 项，约 0 B；放进回收站 30 天后自动彻底删除">
            <MiraButton variant="secondary" disabled>
              清空回收站
            </MiraButton>
          </MiraSettingRow>
        </MiraCard>
      </section>
    </div>
  )
}
