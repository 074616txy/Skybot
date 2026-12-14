import { useEffect, useState } from 'react'
import { FolderGit2, Shield, Sparkles, Wrench } from 'lucide-react'
import { fetchProjectDefaults, updateLocalAgentsApi } from '../../api/skybotApi'
import { useStore } from '../../store'
import { useSettingsStore } from '../../stores/settingsStore'
import type { StudioPermissionLevel } from '../../types/api'
import {
  MiraCard,
  MiraSectionTitle,
  MiraSelect,
  MiraSettingRow,
  MiraToggle,
} from './SettingsPrimitives'

export function FlowSpaceTab() {
  const flowDefaultModel = useSettingsStore(s => s.flowDefaultModel)
  const flowAutoMemoryDigest = useSettingsStore(s => s.flowAutoMemoryDigest)
  const updateSettings = useSettingsStore(s => s.updateSettings)

  return (
    <div className="flex flex-col gap-6">
      <section>
        <MiraSectionTitle
          title="基础运行环境"
          subtitle="Flow 随行空间主打零门槛日常对话与个人记忆，默认只读安全边界"
        />
        <MiraCard>
          <MiraSettingRow
            title="默认随行推理策略"
            description="Flow 随行空间内新建日常对话时的默认调度模式"
          >
            <MiraSelect
              ariaLabel="默认随行推理策略"
              value={flowDefaultModel}
              onChange={v => updateSettings({ flowDefaultModel: v })}
              options={[
                { value: 'auto', label: '跟随全局默认智能体' },
                { value: 'fast', label: '轻快响应优先' },
                { value: 'deep', label: '深度思考优先' },
              ]}
            />
          </MiraSettingRow>

          <MiraSettingRow
            title="自动整理随行记忆摘要"
            description="对话结束后自动提炼长期偏好至个人记忆区（不写入任何工程目录）"
          >
            <MiraToggle
              checked={flowAutoMemoryDigest}
              onChange={v => updateSettings({ flowAutoMemoryDigest: v })}
              ariaLabel="自动整理随行记忆摘要"
            />
          </MiraSettingRow>
        </MiraCard>
      </section>

      <section>
        <MiraSectionTitle title="协调者规则与记忆归档策略" />
        <MiraCard className="p-5 flex items-start gap-3.5">
          <div className="w-9 h-9 rounded-[9px] bg-[#282C34] border border-white/[0.08] flex items-center justify-center text-[#9CA3AF] shrink-0">
            <Sparkles size={16} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13.5px] font-medium text-[#E5E7EB]">后续功能建设中</span>
              <span className="px-2 py-0.5 rounded-full bg-white/[0.07] text-[10.5px] text-[#9CA3AF]">
                Flow 专属扩展槽
              </span>
            </div>
            <p className="text-[12px] text-[#8B92A0] mt-1.5 leading-relaxed">
              主协调者派发规则、个人记忆归档周期与自动清理策略将在下一阶段在此扩展，当前保持轻量开箱体验。
            </p>
          </div>
        </MiraCard>
      </section>
    </div>
  )
}

const STUDIO_PERMISSIONS: ReadonlyArray<{ value: StudioPermissionLevel; label: string }> = [
  { value: 'own', label: '只读 own（禁止写盘与终端）' },
  { value: 'ask', label: '逐次审批 ask（读/写/命令均询问）' },
  { value: 'accept-edits', label: '智能护航 accept-edits（写入与命令审批）' },
  { value: 'auto', label: '沙箱自动 auto（工作区目录内放行）' },
  { value: 'full-access', label: '全权放行 full-access（受目录围栏与红线约束）' },
]

export function StudioSpaceTab() {
  const studioWorkspaceBase = useSettingsStore(s => s.studioWorkspaceBase)
  const studioDefaultPermission = useSettingsStore(s => s.studioDefaultPermission)
  const updateSettings = useSettingsStore(s => s.updateSettings)
  const setStudioPermissionLevel = useStore(s => s.setStudioPermissionLevel)

  const [detectedBase, setDetectedBase] = useState<string>('')
  const [platformLabel, setPlatformLabel] = useState<string>('Windows')

  useEffect(() => {
    void fetchProjectDefaults()
      .then(res => {
        if (res.default_parent_dir) setDetectedBase(res.default_parent_dir)
        if (res.platform_label) setPlatformLabel(res.platform_label)
      })
      .catch(() => {})
  }, [])

  async function handlePermissionChange(next: StudioPermissionLevel) {
    updateSettings({ studioDefaultPermission: next })
    setStudioPermissionLevel(next)
    const legacyPerm = next === 'ask' ? 'ask' : next === 'full-access' ? 'full_access' : 'accept_edits'
    await updateLocalAgentsApi({ default_permission: legacyPerm }).catch(() => {})
  }

  return (
    <div className="flex flex-col gap-6">
      <section>
        <MiraSectionTitle
          title="工作区与默认权限"
          subtitle="Studio 工程舱面向项目目录隔离、Worktree 与多 Bot 工程协作"
        />
        <MiraCard>
          <MiraSettingRow
            title="工作区基础路径（workspace_base）"
            description={`当前运行平台：${platformLabel} · 新建项目默认落盘目录`}
          >
            <div className="flex items-center gap-2">
              <FolderGit2 size={14} className="text-[#8B92A0] shrink-0" />
              <input
                type="text"
                value={studioWorkspaceBase || detectedBase}
                onChange={e => updateSettings({ studioWorkspaceBase: e.target.value })}
                placeholder="由服务端 SKYBOT_P1_WORKSPACE_BASE 提供"
                className="w-[260px] h-8 px-3 rounded-[8px] bg-[#262A31] border border-white/[0.09] text-[12px] font-mono text-[#E5E7EB] placeholder:text-[#6B7280] outline-none focus:border-white/[0.22]"
              />
            </div>
          </MiraSettingRow>

          <MiraSettingRow
            title="默认权限档位"
            description="新打开或新建 Studio 工程项目时继承的初始安全水位"
          >
            <div className="flex items-center gap-2">
              <Shield size={14} className="text-[#8B92A0] shrink-0" />
              <MiraSelect
                ariaLabel="Studio 默认权限档位"
                value={studioDefaultPermission}
                onChange={v => { void handlePermissionChange(v as StudioPermissionLevel) }}
                options={STUDIO_PERMISSIONS}
                className="min-w-[260px]"
              />
            </div>
          </MiraSettingRow>
        </MiraCard>
      </section>

      <section>
        <MiraSectionTitle title="项目与审批规则" />
        <MiraCard className="p-5 flex items-start gap-3.5">
          <div className="w-9 h-9 rounded-[9px] bg-[#282C34] border border-white/[0.08] flex items-center justify-center text-[#9CA3AF] shrink-0">
            <Wrench size={16} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13.5px] font-medium text-[#E5E7EB]">后续功能建设中</span>
              <span className="px-2 py-0.5 rounded-full bg-white/[0.07] text-[10.5px] text-[#9CA3AF]">
                Studio 专属扩展槽
              </span>
            </div>
            <p className="text-[12px] text-[#8B92A0] mt-1.5 leading-relaxed">
              项目级高危命令审批白名单、Git Worktree 自动清理与多智能体交接策略将在下一阶段在此补充。
            </p>
          </div>
        </MiraCard>
      </section>
    </div>
  )
}
