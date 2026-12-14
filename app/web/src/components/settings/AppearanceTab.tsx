import { SlidersHorizontal } from 'lucide-react'
import { useSettingsStore, type AppearanceThemeId } from '../../stores/settingsStore'
import {
  MiraCard,
  MiraSectionTitle,
  MiraSegmented,
  MiraSettingRow,
  MiraToggle,
} from './SettingsPrimitives'

interface ThemePreviewDef {
  id: AppearanceThemeId
  label: string
  group: 'light' | 'dark'
  sidebarBg: string
  bodyBg: string
  lineColor: string
  accentColor: string
}

const THEME_PREVIEWS: ReadonlyArray<ThemePreviewDef> = [
  { id: 'light', label: 'Light', group: 'light', sidebarBg: '#F3F4F6', bodyBg: '#FFFFFF', lineColor: '#374151', accentColor: '#B45309' },
  { id: 'solarized', label: 'Solarized', group: 'light', sidebarBg: '#EEE8D5', bodyBg: '#FDF6E3', lineColor: '#586E75', accentColor: '#268BD2' },
  { id: 'dark', label: 'Dark', group: 'dark', sidebarBg: '#161616', bodyBg: '#1F1F1F', lineColor: '#D1D5DB', accentColor: '#EA580C' },
  { id: 'darcula', label: 'Darcula', group: 'dark', sidebarBg: '#2B2B2B', bodyBg: '#313335', lineColor: '#D1D5DB', accentColor: '#D97706' },
  { id: 'one-dark', label: 'One Dark', group: 'dark', sidebarBg: '#21252B', bodyBg: '#282C34', lineColor: '#E5E7EB', accentColor: '#61AFEF' },
  { id: 'dracula', label: 'Dracula', group: 'dark', sidebarBg: '#21222C', bodyBg: '#282A36', lineColor: '#E5E7EB', accentColor: '#BD93F9' },
  { id: 'nord', label: 'Nord', group: 'dark', sidebarBg: '#2E3440', bodyBg: '#3B4252', lineColor: '#E5E9F0', accentColor: '#88C0D0' },
  { id: 'tokyo-night', label: 'Tokyo Night', group: 'dark', sidebarBg: '#16161E', bodyBg: '#1A1B26', lineColor: '#C0CAF5', accentColor: '#7AA2F7' },
]

function ThemeSwatchCard({
  theme,
  selected,
  onSelect,
}: {
  theme: ThemePreviewDef
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex flex-col items-center gap-2 group cursor-pointer text-left"
    >
      <div
        className={`w-[126px] h-[54px] rounded-[10px] overflow-hidden flex border-2 transition-all ${
          selected
            ? 'border-[#93C5FD] shadow-[0_0_0_1px_rgba(147,197,253,0.35)]'
            : 'border-white/[0.08] group-hover:border-white/[0.22]'
        }`}
      >
        <div className="w-[34px] h-full" style={{ background: theme.sidebarBg }} />
        <div className="flex-1 h-full p-2.5 flex flex-col justify-between" style={{ background: theme.bodyBg }}>
          <div className="flex flex-col gap-1.5">
            <div className="h-[3px] w-12 rounded-full opacity-85" style={{ background: theme.lineColor }} />
            <div className="h-[3px] w-8 rounded-full opacity-45" style={{ background: theme.lineColor }} />
          </div>
          <div className="flex justify-end">
            <div className="h-[5px] w-3.5 rounded-full" style={{ background: theme.accentColor }} />
          </div>
        </div>
      </div>
      <div className="flex items-center gap-1.5 text-[12px]">
        <span className={selected ? 'text-[#F3F4F6] font-medium' : 'text-[#9CA3AF]'}>
          {theme.label}
        </span>
        {selected && <span className="w-1.5 h-1.5 rounded-full bg-[#60A5FA]" />}
      </div>
    </button>
  )
}

export function AppearanceTab() {
  const themeId = useSettingsStore(s => s.themeId)
  const followSystem = useSettingsStore(s => s.followSystem)
  const language = useSettingsStore(s => s.language)
  const fontSize = useSettingsStore(s => s.fontSize)
  const motion = useSettingsStore(s => s.motion)
  const windowMode = useSettingsStore(s => s.windowMode)
  const topBarUsageRing = useSettingsStore(s => s.topBarUsageRing)
  const sessionDisplay = useSettingsStore(s => s.sessionDisplay)
  const sidebarOrder = useSettingsStore(s => s.sidebarOrder)
  const showDynamicIsland = useSettingsStore(s => s.showDynamicIsland)
  const taskNotifySound = useSettingsStore(s => s.taskNotifySound)
  const messageAlertMode = useSettingsStore(s => s.messageAlertMode)
  const updateSettings = useSettingsStore(s => s.updateSettings)

  const lightThemes = THEME_PREVIEWS.filter(t => t.group === 'light')
  const darkThemes = THEME_PREVIEWS.filter(t => t.group === 'dark')

  return (
    <div className="flex flex-col gap-6">
      {/* 主题卡片 */}
      <section>
        <MiraCard>
          <div className="px-5 py-4 border-b border-white/[0.06]">
            <div className="text-[13.5px] font-semibold text-[#F3F4F6]">主题</div>
          </div>

          <div className="px-5 py-4 border-b border-white/[0.06] flex flex-col gap-5">
            <div>
              <div className="text-[12px] text-[#8B92A0] mb-3">浅色 · 系统切到浅色时用</div>
              <div className="flex flex-wrap gap-3">
                {lightThemes.map(t => (
                  <ThemeSwatchCard
                    key={t.id}
                    theme={t}
                    selected={themeId === t.id}
                    onSelect={() => updateSettings({ themeId: t.id })}
                  />
                ))}
              </div>
            </div>

            <div>
              <div className="text-[12px] text-[#8B92A0] mb-3">深色</div>
              <div className="flex flex-wrap gap-3">
                {darkThemes.map(t => (
                  <ThemeSwatchCard
                    key={t.id}
                    theme={t}
                    selected={themeId === t.id}
                    onSelect={() => updateSettings({ themeId: t.id })}
                  />
                ))}
              </div>
            </div>
          </div>

          <MiraSettingRow title="跟随系统" description="系统现在是深色">
            <MiraSegmented
              ariaLabel="跟随系统"
              value={followSystem ? 'on' : 'off'}
              onChange={v => updateSettings({ followSystem: v === 'on' })}
              options={[
                { id: 'off', label: '关' },
                { id: 'on', label: '开' },
              ]}
            />
          </MiraSettingRow>
        </MiraCard>
      </section>

      {/* 显示设置组 */}
      <section>
        <MiraSectionTitle title="显示" />
        <MiraCard>
          <MiraSettingRow title="语言">
            <MiraSegmented
              ariaLabel="界面语言"
              value={language}
              onChange={v => updateSettings({ language: v })}
              options={[
                { id: 'en', label: 'EN' },
                { id: 'zh', label: '中' },
                { id: 'ja', label: '日' },
              ]}
            />
          </MiraSettingRow>

          <MiraSettingRow title="字号">
            <MiraSegmented
              ariaLabel="字号"
              value={fontSize}
              onChange={v => updateSettings({ fontSize: v })}
              options={[
                { id: 'standard', label: '标准' },
                { id: 'large', label: '较大' },
                { id: 'xlarge', label: '超大' },
              ]}
            />
          </MiraSettingRow>

          <MiraSettingRow title="动效">
            <MiraSegmented
              ariaLabel="动效"
              value={motion}
              onChange={v => updateSettings({ motion: v })}
              options={[
                { id: 'standard', label: '标准' },
                { id: 'reduced', label: '减弱' },
              ]}
            />
          </MiraSettingRow>

          <MiraSettingRow title="窗口模式">
            <MiraSegmented
              ariaLabel="窗口模式"
              value={windowMode}
              onChange={v => updateSettings({ windowMode: v })}
              options={[
                { id: 'single', label: '单窗口' },
                { id: 'multi', label: '多窗口' },
              ]}
            />
          </MiraSettingRow>

          <MiraSettingRow title="顶栏显示用量环">
            <MiraToggle
              checked={topBarUsageRing}
              onChange={v => updateSettings({ topBarUsageRing: v })}
              ariaLabel="顶栏显示用量环"
            />
          </MiraSettingRow>
        </MiraCard>
      </section>

      {/* 会话与界面组（含灵动岛开关与展示项定制占位入口） */}
      <section>
        <MiraSectionTitle title="会话与界面" />
        <MiraCard>
          <MiraSettingRow title="会话显示">
            <MiraSegmented
              ariaLabel="会话显示"
              value={sessionDisplay}
              onChange={v => updateSettings({ sessionDisplay: v })}
              options={[
                { id: 'simple', label: '简单' },
                { id: 'detail', label: '详细' },
              ]}
            />
          </MiraSettingRow>

          <MiraSettingRow title="侧栏排列">
            <MiraSegmented
              ariaLabel="侧栏排列"
              value={sidebarOrder}
              onChange={v => updateSettings({ sidebarOrder: v })}
              options={[
                { id: 'conversation', label: '按对话' },
                { id: 'directory', label: '按目录' },
                { id: 'flat', label: '平铺' },
              ]}
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="灵动岛"
            description="控制顶部全局灵动岛显隐；展示项自由框选功能将在后续版本开放"
          >
            <button
              type="button"
              disabled
              title="后续版本开放展示项定制"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] bg-[#282C34] border border-white/[0.06] text-[11.5px] text-[#8B92A0] opacity-70 cursor-not-allowed"
            >
              <SlidersHorizontal size={12} />
              <span>展示项定制 · 即将支持</span>
            </button>
            <MiraSegmented
              ariaLabel="灵动岛显隐"
              value={showDynamicIsland ? 'show' : 'hide'}
              onChange={v => updateSettings({ showDynamicIsland: v === 'show' })}
              options={[
                { id: 'show', label: '显示' },
                { id: 'hide', label: '隐藏' },
              ]}
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="任务通知声音"
            description="关掉后任务完成、等你处理的系统通知照常弹出，只是不响。"
          >
            <MiraSegmented
              ariaLabel="任务通知声音"
              value={taskNotifySound ? 'on' : 'off'}
              onChange={v => updateSettings({ taskNotifySound: v === 'on' })}
              options={[
                { id: 'on', label: '开' },
                { id: 'off', label: '关' },
              ]}
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="消息提醒"
            description="强提醒：别人 @你、回复你、私信你的消息停在窗口右下角，读过才消失；勿扰和静音照样生效。"
          >
            <MiraSegmented
              ariaLabel="消息提醒"
              value={messageAlertMode}
              onChange={v => updateSettings({ messageAlertMode: v })}
              options={[
                { id: 'standard', label: '标准' },
                { id: 'strong', label: '强提醒' },
              ]}
            />
          </MiraSettingRow>
        </MiraCard>
      </section>
    </div>
  )
}
