import { useState } from 'react'
import { Check, Copy, Fingerprint, Github, Hash, MessageSquare, Share2 } from 'lucide-react'
import { useSettingsStore } from '../../stores/settingsStore'
import { MiraButton, MiraCard, MiraSectionTitle } from './SettingsPrimitives'

export function AccountTab() {
  const profileName = useSettingsStore(s => s.profileName)
  const profileEmail = useSettingsStore(s => s.profileEmail)
  const accountId = useSettingsStore(s => s.accountId)
  const passkeysCount = useSettingsStore(s => s.passkeysCount)
  const linkedAccounts = useSettingsStore(s => s.linkedAccounts)
  const updateSettings = useSettingsStore(s => s.updateSettings)
  const toggleLinkedAccount = useSettingsStore(s => s.toggleLinkedAccount)

  const [editingName, setEditingName] = useState(false)
  const [draftName, setDraftName] = useState(profileName)
  const [copied, setCopied] = useState(false)

  function handleSaveName() {
    const trimmed = draftName.trim()
    if (trimmed) {
      updateSettings({ profileName: trimmed })
    }
    setEditingName(false)
  }

  function handleCopyId() {
    try {
      void navigator.clipboard.writeText(accountId)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors
    }
  }

  function iconForAccount(id: string) {
    switch (id) {
      case 'github': return <Github size={16} />
      case 'slack': return <Hash size={16} />
      case 'linear': return <Share2 size={16} />
      default: return <MessageSquare size={16} />
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* 顶部用户信息卡片（严格对标 Mira 账号卡片，不加商业席位售卖） */}
      <MiraCard className="p-5 flex items-center gap-4">
        <div
          className="w-12 h-12 rounded-full bg-[#2B303A] border border-white/[0.1] bg-cover bg-center flex items-center justify-center text-[16px] font-semibold text-[#F3F4F6] shrink-0"
          style={{ backgroundImage: "url('/ui/static/dog-avatar.png')" }}
        >
          {profileName.slice(0, 1).toUpperCase()}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            {editingName ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  autoFocus
                  value={draftName}
                  onChange={e => setDraftName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') handleSaveName()
                    if (e.key === 'Escape') {
                      setDraftName(profileName)
                      setEditingName(false)
                    }
                  }}
                  className="h-7 px-2.5 rounded-[7px] bg-[#262A31] border border-white/[0.2] text-[13.5px] text-[#F3F4F6] outline-none"
                />
                <MiraButton variant="primary" className="h-7 px-2.5 text-[12px]" onClick={handleSaveName}>
                  保存
                </MiraButton>
              </div>
            ) : (
              <>
                <span className="text-[16px] font-semibold text-[#F3F4F6]">{profileName}</span>
                <button
                  type="button"
                  onClick={() => {
                    setDraftName(profileName)
                    setEditingName(true)
                  }}
                  className="text-[12px] text-[#9CA3AF] hover:text-[#F3F4F6] cursor-pointer transition-colors"
                >
                  改名
                </button>
              </>
            )}
          </div>

          <div className="text-[12.5px] text-[#9CA3AF] mt-1">{profileEmail}</div>
          <div className="flex items-center gap-2 text-[12px] text-[#8B92A0] mt-1 font-mono">
            <span>账号 ID {accountId}</span>
            <button
              type="button"
              onClick={handleCopyId}
              title="复制账号 ID"
              className="text-[#8B92A0] hover:text-[#F3F4F6] cursor-pointer inline-flex items-center"
            >
              {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
            </button>
          </div>
        </div>
      </MiraCard>

      {/* 通行密钥 */}
      <MiraCard className="p-5 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Fingerprint size={15} className="text-[#9CA3AF]" />
            <span className="text-[13.5px] font-medium text-[#F3F4F6]">通行密钥</span>
            {passkeysCount > 0 && (
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-white/[0.08] text-[#D1D5DB]">
                已添加 {passkeysCount} 个
              </span>
            )}
          </div>
          <div className="text-[12px] text-[#8B92A0] mt-1">
            登录时按一下指纹或面容，确认是你本人。
          </div>
        </div>
        <MiraButton
          variant="primary"
          onClick={() => updateSettings({ passkeysCount: passkeysCount + 1 })}
        >
          添加通行密钥
        </MiraButton>
      </MiraCard>

      {/* 已关联的账户（参考 Orca 账号简洁列表占位） */}
      <section>
        <MiraSectionTitle title="已关联的账户" subtitle="用于后续跨工具通知与仓库联动（当前为本地占位状态）" />
        <MiraCard className="divide-y divide-white/[0.06] overflow-hidden">
          {linkedAccounts.map(acc => (
            <div key={acc.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
              <div className="flex items-center gap-3">
                <span className="text-[#D1D5DB]">{iconForAccount(acc.id)}</span>
                <div>
                  <div className="text-[13.5px] text-[#E5E7EB] font-medium">{acc.name}</div>
                  {acc.connected && acc.handle && (
                    <div className="text-[11.5px] text-[#8B92A0]">{acc.handle}</div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggleLinkedAccount(acc.id)}
                className={`text-[12px] px-2.5 py-1 rounded-[7px] border transition-colors cursor-pointer ${
                  acc.connected
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-[#282C34] border-white/[0.08] text-[#9CA3AF] hover:text-[#F3F4F6]'
                }`}
              >
                {acc.connected ? '已关联' : '未关联'}
              </button>
            </div>
          ))}
        </MiraCard>
      </section>
    </div>
  )
}
