import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  Crown,
  FileText,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Shield,
  Users,
} from 'lucide-react'
import {
  deriveBotDisplayMeta,
  getStudioProjectBotSoul,
  type P1VersionConflictError,
} from '../../api/p1Api'
import { pickLocalFolderApi } from '../../api/skybotApi'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
import { useShellStore } from '../../stores/shellStore'
import { StudioPrecisionCubeIcon } from '../shell/SkybotIcons'
import { RubberSearchInput } from '../shell/RubberSearchInput'
import type {
  P1BotView,
  P1GroupUpdateRequest,
  P1GroupView,
  P1ProjectUpdateRequest,
  P1ProjectView,
  P1StudioPermissionMode,
} from '../../types/p1Api'
import { P1BotConfigForm } from './P1BotConfigForm'
import { P1BotDocsPanel } from './P1BotDocsPanel'
import { P1ChatPane } from './P1ChatPane'
import { P1ConflictModal } from './P1ConflictModal'
import {
  STUDIO_BOT_PRESETS,
  STUDIO_PERMISSION_OPTIONS,
  extractLeafFolderName,
  generateP1Id,
  getDefaultWorkspaceBase,
  getLocalErrorMessage,
  getStudioPermissionLabel,
  joinWorkspacePath,
  sanitizeFolderName,
  saveDefaultWorkspaceBase,
  type BotRolePreset,
} from './p1Helpers'
import {
  P1BotPresetCreator,
  P1EmptyState,
  P1ModalShell,
  P1SidebarShell,
  P1SlideDrawer,
} from './P1SharedUI'

type StudioDrawerTab = 'project_config' | 'bots' | 'groups'
type WorkspaceCreateMode = 'auto_create' | 'pick_existing'

function formatProjectSummary(p: {
  name: string
  workspace_root: string
  permission_mode: string
  default_manager_bot: string | null
}): string {
  return JSON.stringify(
    {
      name: p.name,
      workspace_root: p.workspace_root,
      permission_mode: p.permission_mode,
      default_manager_bot: p.default_manager_bot,
    },
    null,
    2,
  )
}

function formatGroupSummary(g: { name: string; bot_ids: string[] }): string {
  return JSON.stringify({ name: g.name, bot_ids: g.bot_ids }, null, 2)
}

// ── Studio Project Config Panel (Inside Slide Drawer) ───────────────────────

function StudioProjectConfigPanel({
  project,
  projectBots,
}: {
  project: P1ProjectView
  projectBots: P1BotView[]
}) {
  const storageError = useP1WorkspaceStore(s => s.storageError)
  const updateStudioProject = useP1WorkspaceStore(s => s.updateStudioProject)

  const [name, setName] = useState(project.name)
  const [workspaceRoot, setWorkspaceRoot] = useState(project.workspace_root)
  const [permissionMode, setPermissionMode] = useState<P1StudioPermissionMode>(project.permission_mode)
  const [defaultManager, setDefaultManager] = useState<string>(project.default_manager_bot ?? '')
  const [baseEtag, setBaseEtag] = useState(project.etag)

  const [picking, setPicking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [okMsg, setOkMsg] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)
  const [conflictState, setConflictState] = useState<{
    conflict: P1VersionConflictError
    latest: P1ProjectView | null
    draft: Omit<P1ProjectUpdateRequest, 'expected_etag'>
  } | null>(null)

  useEffect(() => {
    setName(project.name)
    setWorkspaceRoot(project.workspace_root)
    setPermissionMode(project.permission_mode)
    setDefaultManager(project.default_manager_bot ?? '')
    setBaseEtag(project.etag)
    setOkMsg(null)
    setErrMsg(null)
    setConflictState(null)
  }, [project.project_id, project.etag])

  async function handlePickFolder() {
    if (picking) return
    setPicking(true)
    try {
      const res = await pickLocalFolderApi(workspaceRoot || undefined, '选择项目工作目录')
      if (res.path) setWorkspaceRoot(res.path)
    } catch {
      // ignore cancelled picker
    } finally {
      setPicking(false)
    }
  }

  async function submitWithEtag(
    expectedEtag: string,
    draftOverride?: Omit<P1ProjectUpdateRequest, 'expected_etag'>,
  ) {
    if (saving) return
    const draft: Omit<P1ProjectUpdateRequest, 'expected_etag'> = draftOverride ?? {
      name: name.trim(),
      workspace_root: workspaceRoot.trim(),
      permission_mode: permissionMode,
      default_manager_bot: defaultManager.trim() ? defaultManager.trim() : null,
    }
    if (!draft.name || !draft.workspace_root) {
      setErrMsg('项目名称和工作目录不能为空')
      return
    }
    setSaving(true)
    setErrMsg(null)
    setOkMsg(null)
    try {
      const res = await updateStudioProject(project.project_id, {
        ...draft,
        expected_etag: expectedEtag,
      })
      if (res.ok) {
        setBaseEtag(res.data.etag)
        setWorkspaceRoot(res.data.workspace_root)
        setDefaultManager(res.data.default_manager_bot ?? '')
        setConflictState(null)
        setOkMsg('项目设置已保存')
      } else if ('conflict' in res) {
        setConflictState({ conflict: res.conflict, latest: res.latest, draft })
      } else {
        setErrMsg(getLocalErrorMessage(res.error, res.message))
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="w-full flex flex-col gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-[12px] font-medium text-zinc-300">
          项目名称 <span className="text-rose-400">*</span>
        </span>
        <input
          value={name}
          onChange={e => { setName(e.target.value); setOkMsg(null) }}
          placeholder="请输入项目名称"
          className="h-9 px-3 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12.5px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-[12px] font-medium text-zinc-300">
          绑定工作目录 <span className="text-rose-400">*</span>
        </span>
        <div className="flex items-center gap-2">
          <input
            value={workspaceRoot}
            onChange={e => { setWorkspaceRoot(e.target.value); setOkMsg(null) }}
            placeholder="例如 D:\Projects\MyApp（需位于允许的工作区目录内）"
            className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-[#10B981]/60"
          />
          <button
            type="button"
            disabled={picking}
            onClick={() => { void handlePickFolder() }}
            className="h-9 px-3 rounded-xl bg-[#0A0A0A] hover:bg-[#262626] border border-[#262626] text-[12px] text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <FolderOpen size={13} />
            <span>{picking ? '选择中…' : '浏览'}</span>
          </button>
        </div>
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-zinc-300">文件操作权限</span>
          <select
            value={permissionMode}
            onChange={e => { setPermissionMode(e.target.value as P1StudioPermissionMode); setOkMsg(null) }}
            className="h-9 px-2.5 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-100 outline-none focus:border-[#10B981]/60"
          >
            {STUDIO_PERMISSION_OPTIONS.map(opt => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-zinc-300">默认工程大管家</span>
          <select
            value={defaultManager}
            onChange={e => { setDefaultManager(e.target.value); setOkMsg(null) }}
            className="h-9 px-2.5 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12px] text-zinc-100 outline-none focus:border-[#10B981]/60"
          >
            <option value="">暂不指定</option>
            {projectBots.map(b => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!storageError && errMsg && (
        <div className="px-3 py-2 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 text-[12px] text-rose-200 leading-relaxed">
          {errMsg}
        </div>
      )}

      {okMsg && (
        <div className="px-3 py-1.5 rounded-xl bg-[#10B981]/10 border border-[#10B981]/35 text-[11.5px] text-[#6EE7B7] inline-flex items-center gap-1.5 w-fit">
          <Check size={12} />
          <span>{okMsg}</span>
        </div>
      )}

      <div className="flex items-center justify-end pt-1">
        <button
          type="button"
          disabled={saving || !name.trim() || !workspaceRoot.trim()}
          onClick={() => { void submitWithEtag(baseEtag) }}
          className="h-9 px-4 rounded-xl bg-[#10B981] hover:bg-[#059669] text-[#0A0A0A] text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer transition-colors"
        >
          <Save size={13} />
          <span>{saving ? '保存中…' : '保存项目设置'}</span>
        </button>
      </div>

      <P1ConflictModal
        open={!!conflictState}
        title={`项目设置（${project.name}）`}
        conflict={conflictState?.conflict ?? null}
        localSummary={conflictState ? formatProjectSummary(conflictState.draft) : ''}
        serverSummary={conflictState?.latest ? formatProjectSummary(conflictState.latest) : null}
        latestEtag={conflictState?.latest?.etag ?? null}
        onAdoptServer={() => {
          if (conflictState?.latest) {
            const l = conflictState.latest
            setName(l.name)
            setWorkspaceRoot(l.workspace_root)
            setPermissionMode(l.permission_mode)
            setDefaultManager(l.default_manager_bot ?? '')
            setBaseEtag(l.etag)
          }
          setConflictState(null)
          setOkMsg('已采用服务端最新项目设置')
        }}
        onConfirmMergedSave={async () => {
          if (!conflictState?.latest) {
            setConflictState(null)
            return
          }
          await submitWithEtag(conflictState.latest.etag, conflictState.draft)
        }}
        onClose={() => setConflictState(null)}
      />
    </div>
  )
}

// ── Studio Groups Panel (Inside Slide Drawer, Zero group_id input) ──────────

function StudioGroupsPanel({
  projectId,
  projectBots,
  groups,
  loading,
}: {
  projectId: string
  projectBots: P1BotView[]
  groups: P1GroupView[]
  loading: boolean
}) {
  const storageError = useP1WorkspaceStore(s => s.storageError)
  const loadStudioProjectGroups = useP1WorkspaceStore(s => s.loadStudioProjectGroups)
  const createStudioProjectGroup = useP1WorkspaceStore(s => s.createStudioProjectGroup)
  const updateStudioProjectGroup = useP1WorkspaceStore(s => s.updateStudioProjectGroup)

  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(groups[0]?.group_id ?? null)
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [newBotIds, setNewBotIds] = useState<string[]>([])

  const selectedGroup = groups.find(g => g.group_id === selectedGroupId) ?? groups[0] ?? null
  const [editName, setEditName] = useState(selectedGroup?.name ?? '')
  const [editBotIds, setEditBotIds] = useState<string[]>(selectedGroup?.bot_ids ?? [])
  const [editEtag, setEditEtag] = useState(selectedGroup?.etag ?? '')

  const [busy, setBusy] = useState(false)
  const [okMsg, setOkMsg] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)
  const [conflictState, setConflictState] = useState<{
    conflict: P1VersionConflictError
    latest: P1GroupView | null
    draft: Omit<P1GroupUpdateRequest, 'expected_etag'>
  } | null>(null)

  useEffect(() => {
    if (selectedGroup) {
      setSelectedGroupId(selectedGroup.group_id)
      setEditName(selectedGroup.name)
      setEditBotIds([...selectedGroup.bot_ids])
      setEditEtag(selectedGroup.etag)
      setOkMsg(null)
      setErrMsg(null)
      setConflictState(null)
    }
  }, [selectedGroup?.group_id, selectedGroup?.etag])

  function toggleId(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter(x => x !== id) : [...list, id]
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault()
    if (!newGroupName.trim() || busy) return
    setBusy(true)
    setErrMsg(null)
    setOkMsg(null)
    try {
      const res = await createStudioProjectGroup(projectId, {
        group_id: generateP1Id('grp', newGroupName),
        name: newGroupName.trim(),
        bot_ids: newBotIds,
      })
      if (res.ok) {
        setNewGroupName('')
        setNewBotIds([])
        setCreateModalOpen(false)
        setSelectedGroupId(res.data.group_id)
        setOkMsg(`群组「${res.data.name}」已创建`)
      } else if ('conflict' in res) {
        setErrMsg(res.conflict.userHint)
      } else {
        setErrMsg(getLocalErrorMessage(res.error, res.message))
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveGroup(
    expectedEtag: string,
    draftOverride?: Omit<P1GroupUpdateRequest, 'expected_etag'>,
  ) {
    if (!selectedGroup || busy) return
    const draft: Omit<P1GroupUpdateRequest, 'expected_etag'> = draftOverride ?? {
      name: editName.trim(),
      bot_ids: [...editBotIds],
    }
    if (!draft.name) {
      setErrMsg('群组名称不能为空')
      return
    }
    setBusy(true)
    setErrMsg(null)
    setOkMsg(null)
    try {
      const res = await updateStudioProjectGroup(projectId, selectedGroup.group_id, {
        ...draft,
        expected_etag: expectedEtag,
      })
      if (res.ok) {
        setEditEtag(res.data.etag)
        setConflictState(null)
        setOkMsg('群组配置已保存')
      } else if ('conflict' in res) {
        setConflictState({ conflict: res.conflict, latest: res.latest, draft })
      } else {
        setErrMsg(getLocalErrorMessage(res.error, res.message))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-medium text-zinc-200">
          项目协作群组 ({groups.length})
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => { void loadStudioProjectGroups(projectId) }}
            title="刷新群组"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-[#262626] cursor-pointer"
          >
            <RefreshCw size={12.5} className={loading ? 'animate-spin text-cyan-400' : ''} />
          </button>
          <button
            type="button"
            onClick={() => {
              setNewGroupName('')
              setNewBotIds(projectBots.map(b => b.id))
              setErrMsg(null)
              setCreateModalOpen(true)
            }}
            className="h-7 px-2.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-[11.5px] text-cyan-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Plus size={12} />
            <span>新建群组</span>
          </button>
        </div>
      </div>

      {groups.length === 0 ? (
        <P1EmptyState
          compact
          icon={<Users size={18} className="text-cyan-400" />}
          title="暂无项目群组"
          description="将多个项目成员编入同一个群组，便于统一管理协作分工。"
        />
      ) : (
        <>
          <div className="flex items-center gap-1.5 flex-wrap">
            {groups.map(g => {
              const active = selectedGroup?.group_id === g.group_id
              return (
                <button
                  key={g.group_id}
                  type="button"
                  onClick={() => setSelectedGroupId(g.group_id)}
                  className={`px-3 py-1.5 rounded-xl border text-[12px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#262626] border-cyan-500/45 text-cyan-200 font-medium'
                      : 'bg-[#0A0A0A] border-[#262626] text-zinc-300 hover:bg-[#262626]/60'
                  }`}
                >
                  <Users size={12} />
                  <span>{g.name}</span>
                  <span className="text-[10.5px] text-zinc-400">{g.bot_ids.length}人</span>
                </button>
              )
            })}
          </div>

          {selectedGroup && (
            <div className="p-4 rounded-xl bg-[#0A0A0A] border border-[#262626] flex flex-col gap-3.5">
              <label className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-zinc-300">
                  群组名称 <span className="text-rose-400">*</span>
                </span>
                <input
                  value={editName}
                  onChange={e => { setEditName(e.target.value); setOkMsg(null) }}
                  placeholder="例如：核心研发群、前端攻坚组"
                  className="h-9 px-3 rounded-xl bg-[#161616] border border-[#262626] text-[12.5px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/60"
                />
              </label>

              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-zinc-300">群组成员（仅限本项目成员）</span>
                {projectBots.length === 0 ? (
                  <div className="text-[11.5px] text-zinc-400">当前项目暂无可选成员。</div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {projectBots.map(b => {
                      const checked = editBotIds.includes(b.id)
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => { setEditBotIds(prev => toggleId(prev, b.id)); setOkMsg(null) }}
                          className={`px-3 py-1.5 rounded-xl border text-[12px] cursor-pointer transition-colors ${
                            checked
                              ? 'bg-cyan-500/15 border-cyan-500/45 text-cyan-200 font-medium'
                              : 'bg-[#161616] border-[#262626] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {b.name}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              {!storageError && errMsg && (
                <div className="px-3 py-2 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 text-[12px] text-rose-200">
                  {errMsg}
                </div>
              )}
              {okMsg && (
                <div className="px-3 py-1.5 rounded-xl bg-[#10B981]/10 border border-[#10B981]/35 text-[11.5px] text-[#6EE7B7] inline-flex items-center gap-1.5 w-fit">
                  <Check size={12} />
                  <span>{okMsg}</span>
                </div>
              )}

              <div className="flex items-center justify-end">
                <button
                  type="button"
                  disabled={busy || !editName.trim()}
                  onClick={() => { void handleSaveGroup(editEtag) }}
                  className="h-9 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#0A0A0A] text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer transition-colors"
                >
                  <Save size={13} />
                  <span>{busy ? '保存中…' : '保存群组'}</span>
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Zero-ID Create Group Modal */}
      <P1ModalShell
        open={createModalOpen}
        title="新建项目群组"
        subtitle="输入群组名称并勾选需要加入的项目成员"
        busy={busy}
        onClose={() => setCreateModalOpen(false)}
      >
        <form onSubmit={handleCreateGroup} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-zinc-300">
              群组名称 <span className="text-rose-400">*</span>
            </span>
            <input
              autoFocus
              value={newGroupName}
              onChange={e => setNewGroupName(e.target.value)}
              placeholder="例如：核心研发组、需求评审群"
              className="h-10 px-3 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/60"
            />
          </label>

          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-zinc-300">勾选群组成员</span>
            {projectBots.length === 0 ? (
              <div className="text-[11.5px] text-zinc-400">当前项目尚无成员，可先建群后补充。</div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {projectBots.map(b => {
                  const checked = newBotIds.includes(b.id)
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setNewBotIds(prev => toggleId(prev, b.id))}
                      className={`px-3 py-1.5 rounded-xl border text-[12px] cursor-pointer transition-colors ${
                        checked
                          ? 'bg-cyan-500/15 border-cyan-500/45 text-cyan-200 font-medium'
                          : 'bg-[#0A0A0A] border-[#262626] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {b.name}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {!storageError && errMsg && (
            <div className="px-3 py-2 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 text-[12px] text-rose-200">
              {errMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => setCreateModalOpen(false)}
              className="h-9 px-3.5 rounded-xl bg-[#262626]/70 hover:bg-[#262626] border border-[#262626] text-[12.5px] text-zinc-300 cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={busy || !newGroupName.trim()}
              className="h-9 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#0A0A0A] text-[12.5px] font-semibold disabled:opacity-45 cursor-pointer"
            >
              {busy ? '创建中…' : '创建群组'}
            </button>
          </div>
        </form>
      </P1ModalShell>

      <P1ConflictModal
        open={!!conflictState}
        title={`项目群组（${selectedGroup?.name ?? ''}）`}
        conflict={conflictState?.conflict ?? null}
        localSummary={conflictState ? formatGroupSummary(conflictState.draft) : ''}
        serverSummary={conflictState?.latest ? formatGroupSummary(conflictState.latest) : null}
        latestEtag={conflictState?.latest?.etag ?? null}
        onAdoptServer={() => {
          if (conflictState?.latest) {
            setEditName(conflictState.latest.name)
            setEditBotIds([...conflictState.latest.bot_ids])
            setEditEtag(conflictState.latest.etag)
          }
          setConflictState(null)
          setOkMsg('已采用服务端最新群组配置')
        }}
        onConfirmMergedSave={async () => {
          if (!conflictState?.latest) {
            setConflictState(null)
            return
          }
          await handleSaveGroup(conflictState.latest.etag, conflictState.draft)
        }}
        onClose={() => setConflictState(null)}
      />
    </div>
  )
}

// ── Main P1StudioWorkspace Component ────────────────────────────────────────

export function P1StudioWorkspace() {
  const storageError = useP1WorkspaceStore(s => s.storageError)
  const studioProjects = useP1WorkspaceStore(s => s.studioProjects)
  const studioProjectFailures = useP1WorkspaceStore(s => s.studioProjectFailures)
  const studioProjectsLoading = useP1WorkspaceStore(s => s.studioProjectsLoading)
  const studioProjectsLoaded = useP1WorkspaceStore(s => s.studioProjectsLoaded)
  const studioError = useP1WorkspaceStore(s => s.studioError)
  const selectedStudioProjectId = useP1WorkspaceStore(s => s.selectedStudioProjectId)
  const setSelectedStudioProjectId = useP1WorkspaceStore(s => s.setSelectedStudioProjectId)
  const loadStudioProjects = useP1WorkspaceStore(s => s.loadStudioProjects)
  const createStudioProject = useP1WorkspaceStore(s => s.createStudioProject)
  const updateStudioProject = useP1WorkspaceStore(s => s.updateStudioProject)

  const studioBotsByProject = useP1WorkspaceStore(s => s.studioBotsByProject)
  const studioBotFailuresByProject = useP1WorkspaceStore(s => s.studioBotFailuresByProject)
  const selectedStudioBotIdByProject = useP1WorkspaceStore(s => s.selectedStudioBotIdByProject)
  const setSelectedStudioBotId = useP1WorkspaceStore(s => s.setSelectedStudioBotId)
  const loadStudioProjectBots = useP1WorkspaceStore(s => s.loadStudioProjectBots)
  const initStudioProjectBot = useP1WorkspaceStore(s => s.initStudioProjectBot)
  const updateStudioProjectBot = useP1WorkspaceStore(s => s.updateStudioProjectBot)
  const saveBotSoul = useP1WorkspaceStore(s => s.saveBotSoul)

  const studioGroupsByProject = useP1WorkspaceStore(s => s.studioGroupsByProject)
  const studioGroupsLoadingByProject = useP1WorkspaceStore(s => s.studioGroupsLoadingByProject)
  const loadStudioProjectGroups = useP1WorkspaceStore(s => s.loadStudioProjectGroups)

  // Slide-over drawer for Project Config / Bots / Groups (chat-first main canvas)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<StudioDrawerTab>('project_config')
  const [botPanelMode, setBotPanelMode] = useState<'docs' | 'config'>('docs')
  const [editingBotId, setEditingBotId] = useState<string | null>(null)

  // 1-step Orca-style create project modal
  const [createProjModalOpen, setCreateProjModalOpen] = useState(false)
  const [newProjName, setNewProjName] = useState('')
  const [createDirMode, setCreateDirMode] = useState<WorkspaceCreateMode>('auto_create')
  const [workspaceBase, setWorkspaceBase] = useState('')
  const [existingProjRoot, setExistingProjRoot] = useState('')
  const [newProjPerm, setNewProjPerm] = useState<P1StudioPermissionMode>('accept-edits')
  const [pickingRoot, setPickingRoot] = useState(false)
  const [creatingProj, setCreatingProj] = useState(false)
  const [createProjStep, setCreateProjStep] = useState<string>('立即创建并进入工程舱')
  const [createProjErr, setCreateProjErr] = useState<string | null>(null)

  // Create project bot modal
  const [createBotModalOpen, setCreateBotModalOpen] = useState(false)
  const [creatingBot, setCreatingBot] = useState(false)
  const [createBotErr, setCreateBotErr] = useState<string | null>(null)
  const [studioSearchQuery, setStudioSearchQuery] = useState('')
  const [projectSwitcherOpen, setProjectSwitcherOpen] = useState(false)
  const projectSwitcherRef = useRef<HTMLDivElement>(null)
  const setLastSpaceConvId = useShellStore(s => s.setLastSpaceConvId)

  useEffect(() => {
    if (!projectSwitcherOpen) return
    function onDown(e: MouseEvent) {
      if (projectSwitcherRef.current && !projectSwitcherRef.current.contains(e.target as Node)) {
        setProjectSwitcherOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [projectSwitcherOpen])

  useEffect(() => {
    if (!studioProjectsLoaded) {
      void loadStudioProjects()
    }
  }, [studioProjectsLoaded, loadStudioProjects])

  const selectedProject = studioProjects.find(p => p.project_id === selectedStudioProjectId) ?? studioProjects[0] ?? null
  const activeProjectId = selectedProject?.project_id ?? null

  useEffect(() => {
    if (!activeProjectId) return
    void loadStudioProjectBots(activeProjectId)
    void loadStudioProjectGroups(activeProjectId)
    setEditingBotId(null)
  }, [activeProjectId, loadStudioProjectBots, loadStudioProjectGroups])

  const projectBots = useMemo(
    () => (activeProjectId ? (studioBotsByProject[activeProjectId] ?? []) : []),
    [activeProjectId, studioBotsByProject],
  )
  const projectBotFailures = activeProjectId ? (studioBotFailuresByProject[activeProjectId] ?? []) : []
  const projectGroups = activeProjectId ? (studioGroupsByProject[activeProjectId] ?? []) : []

  const chatSelectedBotId = activeProjectId
    ? (selectedStudioBotIdByProject[activeProjectId] ?? null)
    : null
  const chatSelectedBot = chatSelectedBotId
    ? (projectBots.find(b => b.id === chatSelectedBotId) ?? null)
    : null
  const defaultManagerBotObj = selectedProject?.default_manager_bot
    ? (projectBots.find(b => b.id === selectedProject.default_manager_bot) ?? null)
    : null

  useEffect(() => {
    if (selectedProject?.project_id) {
      setLastSpaceConvId('studio', `${selectedProject.project_id}:${chatSelectedBotId ?? 'manager'}`)
    }
  }, [selectedProject?.project_id, chatSelectedBotId, setLastSpaceConvId])

  const filteredProjectGroups = useMemo(() => {
    const q = studioSearchQuery.trim().toLowerCase()
    if (!q) return projectGroups
    return projectGroups.filter(g => g.name.toLowerCase().includes(q))
  }, [projectGroups, studioSearchQuery])

  const filteredProjectBots = useMemo(() => {
    const q = studioSearchQuery.trim().toLowerCase()
    if (!q) return projectBots
    return projectBots.filter(b =>
      b.name.toLowerCase().includes(q)
      || (b.role || '').toLowerCase().includes(q),
    )
  }, [projectBots, studioSearchQuery])

  const activeManagedBot = projectBots.find(b => b.id === editingBotId) ?? projectBots[0] ?? null

  function openCreateProjectModal() {
    setNewProjName('')
    setCreateDirMode('auto_create')
    setWorkspaceBase(getDefaultWorkspaceBase(studioProjects))
    setExistingProjRoot('')
    setNewProjPerm('accept-edits')
    setCreateProjErr(null)
    setCreateProjStep('立即创建并进入工程舱')
    setCreateProjModalOpen(true)
  }

  async function handlePickWorkspaceBase() {
    if (pickingRoot) return
    setPickingRoot(true)
    try {
      const res = await pickLocalFolderApi(workspaceBase || undefined, '选择默认工作区根目录')
      if (res.path) {
        setWorkspaceBase(res.path)
        saveDefaultWorkspaceBase(res.path)
      }
    } catch {
      // ignore
    } finally {
      setPickingRoot(false)
    }
  }

  async function handlePickExistingFolder() {
    if (pickingRoot) return
    setPickingRoot(true)
    try {
      const res = await pickLocalFolderApi(existingProjRoot || workspaceBase || undefined, '选择本地已有项目文件夹')
      if (res.path) {
        setExistingProjRoot(res.path)
        if (!newProjName.trim() && res.name) {
          setNewProjName(res.name)
        }
      }
    } catch {
      // ignore
    } finally {
      setPickingRoot(false)
    }
  }

  const autoDirPreview = useMemo(() => {
    const folder = sanitizeFolderName(newProjName, 'new-project')
    return workspaceBase ? joinWorkspacePath(workspaceBase, folder) : ''
  }, [workspaceBase, newProjName])

  const effectiveCreateRoot = createDirMode === 'auto_create' ? autoDirPreview : existingProjRoot.trim()

  /**
   * 1-step Orca-grade project bootstrap:
   * 1. POST /api/p1/studio/projects (with auto_create_workspace: true in auto_create mode)
   * 2. POST /api/p1/studio/projects/{id}/bots -> init default「工程大管家」
   * 3. PUT /api/p1/studio/projects/{id} -> bind default_manager_bot
   * 4. Immediately enter Studio chat with the new project!
   */
  async function handleOneStepCreateProject(e: React.FormEvent) {
    e.preventDefault()
    const cleanName = newProjName.trim()
    if (!cleanName || !effectiveCreateRoot || creatingProj) return

    setCreatingProj(true)
    setCreateProjErr(null)
    try {
      const projectId = generateP1Id('proj', cleanName)

      // Step 1: Create project
      setCreateProjStep('正在创建项目…')
      const projRes = await createStudioProject({
        project_id: projectId,
        name: cleanName,
        workspace_root: effectiveCreateRoot,
        permission_mode: newProjPerm,
        ...(createDirMode === 'auto_create' ? { auto_create_workspace: true } : {}),
      })
      if (!projRes.ok) {
        if ('conflict' in projRes) {
          setCreateProjErr(projRes.conflict.userHint)
        } else {
          setCreateProjErr(getLocalErrorMessage(projRes.error, projRes.message))
        }
        return
      }
      const createdProj = projRes.data

      // Step 2: Init default「工程大管家」Bot
      setCreateProjStep('正在初始化工程大管家…')
      const managerPreset = STUDIO_BOT_PRESETS[0]
      const botRes = await initStudioProjectBot(createdProj.project_id, {
        id: 'manager',
        name: '工程大管家',
      })

      if (botRes.ok) {
        const managerBot = botRes.data
        // Best-effort role & SOUL preset
        try {
          await updateStudioProjectBot(createdProj.project_id, managerBot.id, {
            name: managerBot.name,
            role: managerPreset.role,
            provider: managerBot.provider,
            default_model: managerBot.default_model,
            permission_mode: 'same_as_chat',
            expected_etag: managerBot.etag,
          })
          const soulView = await getStudioProjectBotSoul(createdProj.project_id, managerBot.id)
          await saveBotSoul(
            { scope: 'project', projectId: createdProj.project_id, botId: managerBot.id },
            managerPreset.soulTemplate,
            soulView.etag,
          )
        } catch {
          // non-fatal
        }

        // Step 3: Bind default_manager_bot
        setCreateProjStep('正在绑定默认管理者…')
        await updateStudioProject(createdProj.project_id, {
          name: createdProj.name,
          workspace_root: createdProj.workspace_root,
          permission_mode: createdProj.permission_mode,
          default_manager_bot: managerBot.id,
          expected_etag: createdProj.etag,
        })
      }

      // Step 4: Enter Studio chat directly
      setSelectedStudioProjectId(createdProj.project_id)
      setSelectedStudioBotId(createdProj.project_id, null)
      setCreateProjModalOpen(false)
    } finally {
      setCreatingProj(false)
      setCreateProjStep('立即创建并进入工程舱')
    }
  }

  async function handleCreateProjectBot(data: {
    name: string
    preset: BotRolePreset | null
    soulContent: string
  }) {
    if (!activeProjectId || creatingBot) return
    setCreatingBot(true)
    setCreateBotErr(null)
    try {
      const botId = generateP1Id('bot', data.name)
      const res = await initStudioProjectBot(activeProjectId, {
        id: botId,
        name: data.name,
      })
      if (!res.ok) {
        if ('conflict' in res) {
          setCreateBotErr(res.conflict.userHint)
        } else {
          setCreateBotErr(getLocalErrorMessage(res.error, res.message))
        }
        return
      }
      const created = res.data
      if (data.preset?.role) {
        try {
          await updateStudioProjectBot(activeProjectId, created.id, {
            name: created.name,
            role: data.preset.role,
            provider: created.provider,
            default_model: created.default_model,
            permission_mode: 'same_as_chat',
            expected_etag: created.etag,
          })
        } catch {
          // non-fatal
        }
      }
      if (data.soulContent) {
        try {
          const soulView = await getStudioProjectBotSoul(activeProjectId, created.id)
          await saveBotSoul(
            { scope: 'project', projectId: activeProjectId, botId: created.id },
            data.soulContent,
            soulView.etag,
          )
        } catch {
          // non-fatal
        }
      }
      setEditingBotId(created.id)
      setCreateBotModalOpen(false)
    } finally {
      setCreatingBot(false)
    }
  }

  return (
    <div data-p1-studio-workspace="true" className="flex flex-1 min-h-0 overflow-hidden bg-[#121418]">
      {/* Left column: Studio 工程舱（对齐 Orca：项目工作区切换器 + 橡皮搜索 + 项目主群聊 / 专属 Bot 线程） */}
      <aside className="w-[276px] shrink-0 border-r border-white/[0.08] bg-[#1A1D24] flex flex-col min-h-0">
        {/* 顶部项目工作区切换器 + 新建工程会话 */}
        <div className="px-3 py-2.5 border-b border-white/[0.08] flex flex-col gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <div ref={projectSwitcherRef} className="relative flex-1 min-w-0">
              <button
                type="button"
                data-studio-workspace-switcher="true"
                data-studio-project-switcher="true"
                onClick={() => setProjectSwitcherOpen(v => !v)}
                className="w-full px-2.5 py-1.5 rounded-[10px] bg-[#121418] hover:bg-white/[0.05] border border-[#8CC8FF]/30 text-left flex items-center gap-2 transition-colors cursor-pointer"
              >
                <StudioPrecisionCubeIcon size={15} className="text-[#8CC8FF] shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-[12.5px] font-semibold text-[#E8ECF4] truncate">
                    {selectedProject?.name || '选择工程项目'}
                  </div>
                  <div className="flex items-center gap-1 text-[10px] text-zinc-400 truncate">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${selectedProject?.workspace_root ? 'bg-[#8CC8FF]' : 'bg-zinc-600'}`} />
                    <span className="truncate font-mono">
                      {selectedProject ? (extractLeafFolderName(selectedProject.workspace_root) || selectedProject.workspace_root) : '未绑定目录'}
                    </span>
                  </div>
                </div>
                <ChevronDown size={13} className="text-zinc-400 shrink-0" />
              </button>

              {projectSwitcherOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-full rounded-[12px] bg-[#222630] border border-white/[0.1] shadow-2xl p-1.5 z-50 flex flex-col gap-0.5">
                  <div className="px-2 py-1 text-[10.5px] text-zinc-400 flex items-center justify-between">
                    <span>切换工程项目</span>
                    <button
                      type="button"
                      onClick={() => { void loadStudioProjects() }}
                      className="p-0.5 text-zinc-400 hover:text-[#8CC8FF] cursor-pointer"
                      title="刷新项目"
                    >
                      <RefreshCw size={11} className={studioProjectsLoading ? 'animate-spin' : ''} />
                    </button>
                  </div>
                  <div className="max-h-52 overflow-y-auto flex flex-col gap-0.5">
                    {studioProjects.map(proj => {
                      const active = selectedProject?.project_id === proj.project_id
                      return (
                        <button
                          key={proj.project_id}
                          type="button"
                          onClick={() => {
                            setSelectedStudioProjectId(proj.project_id)
                            setProjectSwitcherOpen(false)
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center gap-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#8CC8FF]/[0.14] text-[#8CC8FF]'
                              : 'text-zinc-200 hover:bg-white/[0.06]'
                          }`}
                        >
                          <FolderGit2 size={12.5} className="shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="text-[12px] font-medium truncate">{proj.name}</div>
                            <div className="text-[10px] text-zinc-400 font-mono truncate">
                              {extractLeafFolderName(proj.workspace_root) || proj.workspace_root}
                            </div>
                          </div>
                          {active && <Check size={12} className="shrink-0" />}
                        </button>
                      )
                    })}
                  </div>
                  <div className="my-1 border-t border-white/[0.08]" />
                  <button
                    type="button"
                    onClick={() => {
                      setProjectSwitcherOpen(false)
                      openCreateProjectModal()
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-[11.5px] text-[#8CC8FF] hover:bg-[#8CC8FF]/10 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus size={12.5} />
                    <span>新建工程项目…</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                if (selectedProject) {
                  setCreateBotErr(null)
                  setCreateBotModalOpen(true)
                } else {
                  openCreateProjectModal()
                }
              }}
              title="新建工程会话"
              aria-label="新建工程会话"
              className="h-[38px] px-2.5 rounded-[10px] bg-[#8CC8FF]/[0.14] hover:bg-[#8CC8FF]/[0.22] border border-[#8CC8FF]/35 text-[#8CC8FF] text-[11.5px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
            >
              <Plus size={13} />
              <span>新建</span>
            </button>
          </div>

          <RubberSearchInput
            value={studioSearchQuery}
            onChange={setStudioSearchQuery}
            workspaceMode="studio"
            placeholder="搜索工程群聊或 Bot 线程…"
          />
        </div>

        {!storageError && studioError && (
          <div className="mx-2.5 mt-2 px-3 py-2 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 text-[11.5px] text-rose-200 leading-relaxed shrink-0">
            {studioError}
          </div>
        )}

        {studioProjectFailures.length > 0 && (
          <div className="mx-2.5 mt-2 px-2.5 py-1.5 rounded-xl bg-[#F4A261]/12 border border-[#F4A261]/35 text-[11px] text-[#F6BA88] flex items-start gap-1.5 shrink-0">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            <span>部分项目读取异常，其余已正常加载。</span>
          </div>
        )}

        {/* 列表分区：项目主群聊 + 项目专属 Bot 线程（彻底移除目录树） */}
        <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-3">
          {!selectedProject ? (
            <P1EmptyState
              compact
              icon={<FolderPlus size={18} className="text-[#8CC8FF]" />}
              title={studioProjectsLoading ? '正在加载项目…' : '暂无工程项目'}
              description="点击上方切换器或「新建」一步创建项目与工程大管家。"
            />
          ) : (
            <>
              {/* 分区 1：项目主群聊 */}
              <section className="flex flex-col gap-1">
                <div className="px-2 py-0.5 text-[10.5px] font-medium text-zinc-400 flex items-center justify-between">
                  <span>项目主群聊</span>
                  <button
                    type="button"
                    onClick={() => { setDrawerTab('groups'); setDrawerOpen(true) }}
                    className="text-[10px] text-zinc-400 hover:text-[#8CC8FF] cursor-pointer"
                  >
                    管理
                  </button>
                </div>

                {/* 默认项目大管家主频道 */}
                <button
                  type="button"
                  onClick={() => setSelectedStudioBotId(selectedProject.project_id, null)}
                  className={`w-full px-2.5 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                    chatSelectedBotId === null
                      ? 'bg-[#8CC8FF]/[0.14] border-[#8CC8FF]/35 text-[#E8ECF4]'
                      : 'bg-transparent border-transparent hover:bg-white/[0.05] text-zinc-300'
                  }`}
                >
                  <span className="w-7 h-7 rounded-lg bg-[#8CC8FF]/[0.16] text-[#8CC8FF] flex items-center justify-center shrink-0">
                    <Crown size={13.5} />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-[12.5px] font-medium truncate">
                      {defaultManagerBotObj?.name || '工程大管家'} · 主频道
                    </div>
                    <div className="text-[10.5px] text-zinc-400 truncate">
                      项目统筹与任务分发
                    </div>
                  </div>
                </button>

                {filteredProjectGroups.map(grp => (
                  <button
                    key={grp.group_id}
                    type="button"
                    onClick={() => { setDrawerTab('groups'); setDrawerOpen(true) }}
                    className="w-full px-2.5 py-2 rounded-xl border border-transparent hover:bg-white/[0.05] text-left flex items-center gap-2.5 text-zinc-300 transition-colors cursor-pointer"
                  >
                    <span className="w-7 h-7 rounded-lg bg-white/[0.06] text-[#8CC8FF] flex items-center justify-center shrink-0">
                      <Users size={13.5} />
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-[12.5px] font-medium truncate">{grp.name}</div>
                      <div className="text-[10.5px] text-zinc-400 truncate">
                        {grp.bot_ids.length} 位成员协作中
                      </div>
                    </div>
                  </button>
                ))}
              </section>

              {/* 分区 2：项目专属 Bot 线程 */}
              <section className="flex flex-col gap-1">
                <div className="px-2 py-0.5 text-[10.5px] font-medium text-zinc-400 flex items-center justify-between">
                  <span>项目专属 Bot 线程</span>
                  <span className="tabular-nums text-[10px]">{filteredProjectBots.length}</span>
                </div>

                {filteredProjectBots.length === 0 ? (
                  <div className="px-2.5 py-3 text-[11.5px] text-zinc-400">
                    {studioSearchQuery.trim() ? '无匹配成员线程' : '点击上方「新建」添加专项研发助手'}
                  </div>
                ) : (
                  filteredProjectBots.map(bot => {
                    const meta = deriveBotDisplayMeta(bot.id, bot.name)
                    const active = chatSelectedBotId === bot.id
                    return (
                      <button
                        key={bot.id}
                        type="button"
                        onClick={() => setSelectedStudioBotId(selectedProject.project_id, bot.id)}
                        className={`w-full px-2.5 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#8CC8FF]/[0.14] border-[#8CC8FF]/35 text-[#E8ECF4]'
                            : 'bg-transparent border-transparent hover:bg-white/[0.05] text-zinc-300'
                        }`}
                      >
                        <div
                          className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0"
                          style={{ backgroundColor: meta.avatar_bg, color: meta.avatar_text }}
                        >
                          {meta.initials}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-[12.5px] font-medium truncate">{bot.name}</div>
                          <div className="text-[10.5px] text-zinc-400 truncate">
                            {bot.role || '项目专属研发线程'}
                          </div>
                        </div>
                      </button>
                    )
                  })
                )}
              </section>
            </>
          )}
        </div>
      </aside>

      {/* Main project workspace */}
      <main className="flex-1 min-w-0 flex flex-col min-h-0 bg-[#121418] pt-9">
        {!selectedProject ? (
          <P1EmptyState
            icon={<FolderGit2 size={22} className="text-cyan-400" />}
            title="开启你的 Studio 工程舱"
            description={
              storageError
                ? '请先根据顶部提示检查工作区目录配置，恢复后即可一键立项。'
                : '输入项目名称即可 1 步创建项目目录并自动配置专属「工程大管家」，直接开始代码协作。'
            }
            action={
              !storageError ? (
                <button
                  type="button"
                  onClick={openCreateProjectModal}
                  className="h-9 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#0A0A0A] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Plus size={14} />
                  <span>一步新建工程项目</span>
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Top Workspace Boundary Capsule & Member Switcher Bar */}
            <div className="px-4 py-2 border-b border-[#262626] bg-[#161616] flex items-center justify-between gap-3 flex-wrap shrink-0">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                {/* Bound workspace directory capsule */}
                <span
                  data-studio-workspace-capsule="true"
                  title={`已绑定工作目录：${selectedProject.workspace_root}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0A0A0A] border border-cyan-500/35 text-[11.5px] text-cyan-200 max-w-[300px]"
                >
                  <FolderOpen size={12} className="text-cyan-400 shrink-0" />
                  <span className="truncate font-mono text-[11px]">{selectedProject.workspace_root}</span>
                </span>

                {/* Plain-Chinese permission badge */}
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#0A0A0A] border border-[#262626] text-[11px] text-zinc-300 shrink-0">
                  <Shield size={11} className="text-[#10B981]" />
                  <span>{getStudioPermissionLabel(selectedProject.permission_mode)}</span>
                </span>
              </div>

              {/* Drawer quick triggers */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => { setDrawerTab('bots'); setDrawerOpen(true) }}
                  className="h-7 px-2.5 rounded-lg bg-[#0A0A0A] hover:bg-[#262626] border border-[#262626] text-[11.5px] text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Bot size={12} className="text-cyan-400" />
                  <span>成员 ({projectBots.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setDrawerTab('groups'); setDrawerOpen(true) }}
                  className="h-7 px-2.5 rounded-lg bg-[#0A0A0A] hover:bg-[#262626] border border-[#262626] text-[11.5px] text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Users size={12} className="text-cyan-400" />
                  <span>群组 ({projectGroups.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setDrawerTab('project_config'); setDrawerOpen(true) }}
                  className="h-7 px-2.5 rounded-lg bg-[#0A0A0A] hover:bg-[#262626] border border-[#262626] text-[11.5px] text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Settings size={12} className="text-zinc-400" />
                  <span>项目设置</span>
                </button>
              </div>
            </div>

            {/* Member switcher strip */}
            <div className="px-4 py-2 border-b border-[#262626] bg-[#121214] flex items-center gap-2 overflow-x-auto shrink-0">
              <span className="text-[11px] text-zinc-400 shrink-0">当前成员：</span>
              <button
                type="button"
                onClick={() => setSelectedStudioBotId(selectedProject.project_id, null)}
                className={`px-2.5 py-1 rounded-lg border text-[11.5px] inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                  chatSelectedBotId === null
                    ? 'bg-[#10B981]/15 border-[#10B981]/45 text-[#6EE7B7] font-medium'
                    : 'bg-[#161616] border-[#262626] text-zinc-300 hover:bg-[#262626]'
                }`}
              >
                <Crown size={11.5} className="text-[#F59E0B]" />
                <span>{defaultManagerBotObj?.name || '工程大管家'}（默认）</span>
              </button>

              {projectBots.map(b => {
                const meta = deriveBotDisplayMeta(b.id, b.name)
                const active = chatSelectedBotId === b.id
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setSelectedStudioBotId(selectedProject.project_id, b.id)}
                    className={`px-2.5 py-1 rounded-lg border text-[11.5px] inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-cyan-500/15 border-cyan-500/45 text-cyan-200 font-medium'
                        : 'bg-[#161616] border-[#262626] text-zinc-300 hover:bg-[#262626]'
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-full text-[9px] font-bold flex items-center justify-center"
                      style={{ backgroundColor: meta.avatar_bg, color: meta.avatar_text }}
                    >
                      {meta.initials.slice(0, 1)}
                    </span>
                    <span>{b.name}</span>
                  </button>
                )
              })}

              <button
                type="button"
                onClick={() => { setCreateBotErr(null); setCreateBotModalOpen(true) }}
                className="px-2.5 py-1 rounded-lg border border-dashed border-[#262626] hover:border-cyan-500/50 text-[11.5px] text-zinc-400 hover:text-cyan-200 inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
              >
                <Plus size={11.5} />
                <span>添加成员</span>
              </button>
            </div>

            {/* Chat canvas */}
            <div className="flex-1 min-h-0">
              <P1ChatPane
                workspaceMode="studio"
                projectId={selectedProject.project_id}
                projectName={selectedProject.name}
                projectPermission={selectedProject.permission_mode}
                defaultManagerBotId={selectedProject.default_manager_bot}
                defaultManagerBotName={defaultManagerBotObj?.name ?? '工程大管家'}
                bot={chatSelectedBot}
                headerActions={
                  <button
                    type="button"
                    onClick={() => {
                      const targetBot = chatSelectedBot ?? defaultManagerBotObj ?? projectBots[0] ?? null
                      if (targetBot) setEditingBotId(targetBot.id)
                      setBotPanelMode('docs')
                      setDrawerTab('bots')
                      setDrawerOpen(true)
                    }}
                    className="h-8 px-3 rounded-lg bg-[#10B981]/12 hover:bg-[#10B981]/22 border border-[#10B981]/35 text-[11.5px] font-medium text-[#6EE7B7] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <FileText size={12.5} />
                    <span>成员人设</span>
                  </button>
                }
              />
            </div>
          </>
        )}
      </main>

      {/* Slide-over drawer for Project Config / Project Bots / Groups */}
      {selectedProject && (
        <P1SlideDrawer
          open={drawerOpen}
          title={`${selectedProject.name} · 工程舱管理`}
          subtitle={selectedProject.workspace_root}
          widthClassName="w-full max-w-[600px]"
          activeTab={drawerTab}
          onTabChange={id => setDrawerTab(id as StudioDrawerTab)}
          tabs={[
            { id: 'project_config', label: '项目设置', icon: <Settings size={13} /> },
            { id: 'bots', label: `项目成员 (${projectBots.length})`, icon: <Bot size={13} /> },
            { id: 'groups', label: `项目群组 (${projectGroups.length})`, icon: <Users size={13} /> },
          ]}
          onClose={() => setDrawerOpen(false)}
        >
          {drawerTab === 'project_config' && (
            <StudioProjectConfigPanel project={selectedProject} projectBots={projectBots} />
          )}

          {drawerTab === 'bots' && (
            <div className="flex flex-col gap-4 flex-1 min-h-0">
              <div className="flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {projectBots.map(b => {
                    const active = activeManagedBot?.id === b.id
                    const isMgr = selectedProject.default_manager_bot === b.id
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setEditingBotId(b.id)}
                        className={`px-2.5 py-1.5 rounded-xl border text-[12px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#262626] border-cyan-500/45 text-cyan-200 font-medium'
                            : 'bg-[#0A0A0A] border-[#262626] text-zinc-300 hover:bg-[#262626]/60'
                        }`}
                      >
                        <span>{b.name}</span>
                        {isMgr && <Crown size={11} className="text-[#F59E0B]" />}
                      </button>
                    )
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => { setCreateBotErr(null); setCreateBotModalOpen(true) }}
                  className="h-7 px-2.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-[11.5px] text-cyan-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus size={12} />
                  <span>新增成员</span>
                </button>
              </div>

              {projectBotFailures.length > 0 && (
                <div className="px-3 py-2 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/35 text-[11.5px] text-[#FCD34D] shrink-0">
                  部分项目成员信息读取异常，其余成员正常可用。
                </div>
              )}

              {!activeManagedBot ? (
                <P1EmptyState
                  compact
                  icon={<Bot size={18} className="text-cyan-400" />}
                  title="暂无项目成员"
                  description="点击右上角「新增成员」为当前项目添加专属协作助手。"
                />
              ) : (
                <div className="flex flex-col gap-3 flex-1 min-h-0">
                  <div className="inline-flex items-center gap-1 p-0.5 rounded-xl bg-[#0A0A0A] border border-[#262626] w-fit shrink-0">
                    <button
                      type="button"
                      onClick={() => setBotPanelMode('docs')}
                      className={`px-3 py-1 rounded-lg text-[11.5px] cursor-pointer transition-colors ${
                        botPanelMode === 'docs' ? 'bg-[#262626] text-zinc-100 font-medium' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      人设与记忆文档
                    </button>
                    <button
                      type="button"
                      onClick={() => setBotPanelMode('config')}
                      className={`px-3 py-1 rounded-lg text-[11.5px] cursor-pointer transition-colors ${
                        botPanelMode === 'config' ? 'bg-[#262626] text-zinc-100 font-medium' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      成员配置
                    </button>
                  </div>

                  <div className="flex-1 min-h-0 flex flex-col">
                    {botPanelMode === 'docs' ? (
                      <P1BotDocsPanel
                        target={{
                          scope: 'project',
                          projectId: selectedProject.project_id,
                          botId: activeManagedBot.id,
                        }}
                      />
                    ) : (
                      <P1BotConfigForm
                        bot={activeManagedBot}
                        onSave={payload =>
                          updateStudioProjectBot(selectedProject.project_id, activeManagedBot.id, payload)
                        }
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {drawerTab === 'groups' && (
            <StudioGroupsPanel
              projectId={selectedProject.project_id}
              projectBots={projectBots}
              groups={projectGroups}
              loading={!!studioGroupsLoadingByProject[selectedProject.project_id]}
            />
          )}
        </P1SlideDrawer>
      )}

      {/* 1-Step Orca-Style Create Studio Project Modal (Zero project_id input) */}
      <P1ModalShell
        open={createProjModalOpen}
        title="新建工程项目"
        subtitle="输入名称并选择目录方式，系统将自动创建项目并配好「工程大管家」"
        busy={creatingProj}
        maxWidthClassName="max-w-[520px]"
        onClose={() => setCreateProjModalOpen(false)}
      >
        <form onSubmit={handleOneStepCreateProject} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-zinc-300">
              项目名称 <span className="text-rose-400">*</span>
            </span>
            <input
              autoFocus
              value={newProjName}
              onChange={e => setNewProjName(e.target.value)}
              placeholder="例如：个人博客、智能笔记应用"
              className="h-10 px-3 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/60"
            />
          </label>

          {/* Directory Mode Selector */}
          <div className="flex flex-col gap-2">
            <span className="text-[12px] font-medium text-zinc-300">工作目录方式</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => { setCreateDirMode('auto_create'); setCreateProjErr(null) }}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  createDirMode === 'auto_create'
                    ? 'bg-cyan-500/12 border-cyan-500/45 text-cyan-100'
                    : 'bg-[#0A0A0A] border-[#262626] text-zinc-300 hover:bg-[#262626]/60'
                }`}
              >
                <div className="text-[12.5px] font-medium flex items-center gap-1.5">
                  <FolderPlus size={13.5} className="text-cyan-400 shrink-0" />
                  <span>在默认工作区自动创建</span>
                </div>
                <div className="text-[11px] text-zinc-400 mt-1 leading-snug">
                  自动新建同名文件夹，开箱即用
                </div>
              </button>

              <button
                type="button"
                onClick={() => { setCreateDirMode('pick_existing'); setCreateProjErr(null) }}
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  createDirMode === 'pick_existing'
                    ? 'bg-cyan-500/12 border-cyan-500/45 text-cyan-100'
                    : 'bg-[#0A0A0A] border-[#262626] text-zinc-300 hover:bg-[#262626]/60'
                }`}
              >
                <div className="text-[12.5px] font-medium flex items-center gap-1.5">
                  <FolderOpen size={13.5} className="text-cyan-400 shrink-0" />
                  <span>选择本地已有文件夹</span>
                </div>
                <div className="text-[11px] text-zinc-400 mt-1 leading-snug">
                  绑定本机已存在的工程代码目录
                </div>
              </button>
            </div>
          </div>

          {createDirMode === 'auto_create' ? (
            <div className="p-3 rounded-xl bg-[#0A0A0A] border border-[#262626] flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] text-zinc-400">将自动创建并绑定目录</span>
                <button
                  type="button"
                  disabled={pickingRoot}
                  onClick={() => { void handlePickWorkspaceBase() }}
                  className="text-[11.5px] text-cyan-300 hover:text-cyan-200 cursor-pointer"
                >
                  {pickingRoot ? '选择中…' : '更改父目录'}
                </button>
              </div>
              <div className="text-[12px] font-mono text-zinc-200 break-all leading-relaxed">
                {autoDirPreview || '请先点击右上角「更改父目录」选择工作区根目录'}
              </div>
            </div>
          ) : (
            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-zinc-300">
                本地文件夹路径 <span className="text-rose-400">*</span>
              </span>
              <div className="flex items-center gap-2">
                <input
                  value={existingProjRoot}
                  onChange={e => setExistingProjRoot(e.target.value)}
                  placeholder="点击右侧按钮选择，或粘贴本地绝对路径"
                  className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/60"
                />
                <button
                  type="button"
                  disabled={pickingRoot}
                  onClick={() => { void handlePickExistingFolder() }}
                  className="h-10 px-3.5 rounded-xl bg-[#262626] hover:bg-[#323238] border border-[#34343B] text-[12px] text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  <FolderOpen size={13.5} />
                  <span>{pickingRoot ? '选择中…' : '浏览'}</span>
                </button>
              </div>
            </label>
          )}

          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-zinc-300">初始文件权限</span>
            <select
              value={newProjPerm}
              onChange={e => setNewProjPerm(e.target.value as P1StudioPermissionMode)}
              className="h-10 px-3 rounded-xl bg-[#0A0A0A] border border-[#262626] text-[12.5px] text-zinc-100 outline-none focus:border-cyan-500/60"
            >
              {STUDIO_PERMISSION_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} — {opt.hint}
                </option>
              ))}
            </select>
          </label>

          {!storageError && createProjErr && (
            <div className="px-3 py-2 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/35 text-[12px] text-rose-200 leading-relaxed">
              {createProjErr}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={creatingProj}
              onClick={() => setCreateProjModalOpen(false)}
              className="h-9 px-3.5 rounded-xl bg-[#262626]/70 hover:bg-[#262626] border border-[#262626] text-[12.5px] text-zinc-300 cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={creatingProj || !newProjName.trim() || !effectiveCreateRoot}
              className="h-9 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#0A0A0A] text-[12.5px] font-semibold disabled:opacity-45 cursor-pointer transition-colors"
            >
              {creatingProj ? createProjStep : '创建并进入工程舱'}
            </button>
          </div>
        </form>
      </P1ModalShell>

      {/* Zero-ID Create Studio Project Bot Modal */}
      <P1ModalShell
        open={createBotModalOpen}
        title="添加项目专属成员"
        subtitle="为当前项目新增一位协作助手，自动隔离在当前工程舱内"
        busy={creatingBot}
        onClose={() => setCreateBotModalOpen(false)}
      >
        <P1BotPresetCreator
          presets={STUDIO_BOT_PRESETS}
          nameLabel="成员名称"
          namePlaceholder="例如：前端工程师、后端架构师、测试搭档"
          submitLabel="添加成员"
          accent="cyan"
          busy={creatingBot}
          error={createBotErr}
          globalStorageError={storageError}
          onCancel={() => setCreateBotModalOpen(false)}
          onSubmit={handleCreateProjectBot}
        />
      </P1ModalShell>
    </div>
  )
}
