import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Bot,
  Check,
  Crown,
  FolderGit2,
  FolderOpen,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Users,
} from 'lucide-react'
import { deriveBotDisplayMeta, type P1VersionConflictError } from '../../api/p1Api'
import { pickLocalFolderApi } from '../../api/skybotApi'
import { useP1WorkspaceStore } from '../../stores/p1WorkspaceStore'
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

type StudioSubTab = 'chat' | 'project_config' | 'bots' | 'groups'

const STUDIO_PERM_LEVELS: ReadonlyArray<{ value: P1StudioPermissionMode; label: string }> = [
  { value: 'own', label: 'own（仅 local_calculate）' },
  { value: 'ask', label: 'ask（仅 local_calculate）' },
  { value: 'accept-edits', label: 'accept-edits（允许只读工程文件）' },
  { value: 'auto', label: 'auto（允许只读工程文件）' },
  { value: 'full-access', label: 'full-access（仍禁止写与命令）' },
]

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

function StudioProjectConfigPanel({
  project,
  projectBots,
}: {
  project: P1ProjectView
  projectBots: P1BotView[]
}) {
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
      const res = await pickLocalFolderApi(workspaceRoot || undefined, '选择项目 workspace_root')
      if (res.path) setWorkspaceRoot(res.path)
    } catch {
      // ignore picker errors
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
      setErrMsg('项目名称与 workspace_root 均不能为空')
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
        setOkMsg('项目配置已保存')
      } else if ('conflict' in res) {
        setConflictState({ conflict: res.conflict, latest: res.latest, draft })
      } else {
        setErrMsg(res.message)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="max-w-[620px] flex flex-col gap-3.5">
      <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500">
        <span>project_id: {project.project_id}</span>
        <span>etag: {baseEtag.slice(0, 12)}</span>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-[11.5px] text-zinc-400">项目名称 (name) *</span>
        <input
          value={name}
          onChange={e => { setName(e.target.value); setOkMsg(null) }}
          className="h-9 px-3 rounded-lg bg-[#111216] border border-[#262626] text-[12.5px] text-zinc-100 outline-none focus:border-cyan-500/60"
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-[11.5px] text-zinc-400">本地绝对路径 (workspace_root) *</span>
        <div className="flex items-center gap-2">
          <input
            value={workspaceRoot}
            onChange={e => { setWorkspaceRoot(e.target.value); setOkMsg(null) }}
            placeholder="例如 D:\Projects\Alpha（须位于 SKYBOT_P1_WORKSPACE_BASE 允许根内）"
            className="flex-1 h-9 px-3 rounded-lg bg-[#111216] border border-[#262626] text-[12px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/60"
          />
          <button
            type="button"
            disabled={picking}
            onClick={() => { void handlePickFolder() }}
            className="h-9 px-3 rounded-lg bg-[#161616] hover:bg-[#202026] border border-[#262626] text-[11.5px] text-zinc-300 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <FolderOpen size={12.5} />
            <span>{picking ? '选择中…' : '浏览'}</span>
          </button>
        </div>
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] text-zinc-400">Studio 权限水位 (permission_mode)</span>
          <select
            value={permissionMode}
            onChange={e => { setPermissionMode(e.target.value as P1StudioPermissionMode); setOkMsg(null) }}
            className="h-9 px-2.5 rounded-lg bg-[#111216] border border-[#262626] text-[12px] text-zinc-100 outline-none focus:border-cyan-500/60"
          >
            {STUDIO_PERM_LEVELS.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] text-zinc-400">默认管理者 (default_manager_bot)</span>
          <select
            value={defaultManager}
            onChange={e => { setDefaultManager(e.target.value); setOkMsg(null) }}
            className="h-9 px-2.5 rounded-lg bg-[#111216] border border-[#262626] text-[12px] text-zinc-100 outline-none focus:border-cyan-500/60"
          >
            <option value="">不指定（null）</option>
            {projectBots.map(b => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.id})
              </option>
            ))}
          </select>
        </label>
      </div>

      {projectBots.length === 0 && (
        <div className="text-[11.5px] text-zinc-500">
          提示：请先在「项目 Bot」页签中初始化本项目专属 Bot，才能在此指派为默认管理者。
        </div>
      )}

      {errMsg && (
        <div className="px-3 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-[12px] text-rose-300">
          {errMsg}
        </div>
      )}

      {okMsg && (
        <div className="px-3 py-1.5 rounded-lg bg-[#10B981]/10 border border-[#10B981]/35 text-[11.5px] text-[#6EE7B7] inline-flex items-center gap-1.5 w-fit">
          <Check size={12} />
          <span>{okMsg}</span>
        </div>
      )}

      <div className="flex items-center justify-end">
        <button
          type="button"
          disabled={saving || !name.trim() || !workspaceRoot.trim()}
          onClick={() => { void submitWithEtag(baseEtag) }}
          className="h-9 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#0A0A0A] text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
        >
          <Save size={13} />
          <span>{saving ? '保存中…' : '保存项目配置'}</span>
        </button>
      </div>

      <P1ConflictModal
        open={!!conflictState}
        title={`项目配置 (${project.project_id})`}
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
          setOkMsg('已采用服务端最新项目配置')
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
  const loadStudioProjectGroups = useP1WorkspaceStore(s => s.loadStudioProjectGroups)
  const createStudioProjectGroup = useP1WorkspaceStore(s => s.createStudioProjectGroup)
  const updateStudioProjectGroup = useP1WorkspaceStore(s => s.updateStudioProjectGroup)

  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(groups[0]?.group_id ?? null)
  const [creatingMode, setCreatingMode] = useState(false)

  // Create form
  const [newGroupId, setNewGroupId] = useState('')
  const [newGroupName, setNewGroupName] = useState('')
  const [newBotIds, setNewBotIds] = useState<string[]>([])

  // Edit form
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
    if (!newGroupId.trim() || !newGroupName.trim() || busy) return
    setBusy(true)
    setErrMsg(null)
    setOkMsg(null)
    try {
      const res = await createStudioProjectGroup(projectId, {
        group_id: newGroupId.trim(),
        name: newGroupName.trim(),
        bot_ids: newBotIds,
      })
      if (res.ok) {
        setNewGroupId('')
        setNewGroupName('')
        setNewBotIds([])
        setCreatingMode(false)
        setSelectedGroupId(res.data.group_id)
        setOkMsg(`群组 ${res.data.group_id} 已创建`)
      } else if ('conflict' in res) {
        setErrMsg(`409 冲突：${res.conflict.userHint}`)
      } else {
        setErrMsg(res.message)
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
        setErrMsg(res.message)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-1 min-h-0 h-full overflow-hidden">
      <div className="w-[230px] shrink-0 border-r border-[#262626] p-3 flex flex-col gap-2 overflow-y-auto">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-zinc-200">项目群组 ({groups.length})</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => { void loadStudioProjectGroups(projectId) }}
              className="p-1 rounded text-zinc-400 hover:text-zinc-100 cursor-pointer"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin text-cyan-400' : ''} />
            </button>
            <button
              type="button"
              onClick={() => { setCreatingMode(true); setErrMsg(null); setOkMsg(null) }}
              className="px-2 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-[11px] text-cyan-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus size={11} />
              <span>新建</span>
            </button>
          </div>
        </div>

        {groups.length === 0 ? (
          <div className="text-[11.5px] text-zinc-500 py-4 text-center">暂无群组</div>
        ) : (
          groups.map(g => (
            <button
              key={g.group_id}
              type="button"
              onClick={() => { setCreatingMode(false); setSelectedGroupId(g.group_id) }}
              className={`w-full px-2.5 py-2 rounded-lg border text-left cursor-pointer ${
                !creatingMode && selectedGroup?.group_id === g.group_id
                  ? 'bg-cyan-500/12 border-cyan-500/40 text-zinc-100'
                  : 'border-transparent hover:bg-white/[0.04] text-zinc-300'
              }`}
            >
              <div className="text-[12.5px] font-medium truncate">{g.name}</div>
              <div className="text-[10.5px] font-mono text-zinc-500 truncate">
                {g.group_id} · {g.bot_ids.length} 位成员
              </div>
            </button>
          ))
        )}
      </div>

      <div className="flex-1 min-w-0 p-5 overflow-y-auto">
        {creatingMode ? (
          <form onSubmit={handleCreateGroup} className="max-w-[520px] flex flex-col gap-3">
            <div className="text-[14px] font-semibold text-zinc-100">新建项目群组</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11.5px] text-zinc-400">群组 ID (group_id) *</span>
                <input
                  value={newGroupId}
                  onChange={e => setNewGroupId(e.target.value)}
                  placeholder="例如 team"
                  className="h-9 px-3 rounded-lg bg-[#111216] border border-[#262626] text-[12px] font-mono text-zinc-100 outline-none focus:border-cyan-500/60"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11.5px] text-zinc-400">群组名称 (name) *</span>
                <input
                  value={newGroupName}
                  onChange={e => setNewGroupName(e.target.value)}
                  placeholder="例如 研发组"
                  className="h-9 px-3 rounded-lg bg-[#111216] border border-[#262626] text-[12px] text-zinc-100 outline-none focus:border-cyan-500/60"
                />
              </label>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[11.5px] text-zinc-400">选择本项目成员 Bot (bot_ids)</span>
              {projectBots.length === 0 ? (
                <div className="text-[11.5px] text-zinc-500">当前项目尚无专属 Bot，可先创建空成员群或先初始化项目 Bot。</div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {projectBots.map(b => {
                    const checked = newBotIds.includes(b.id)
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setNewBotIds(prev => toggleId(prev, b.id))}
                        className={`px-2.5 py-1.5 rounded-lg border text-[12px] cursor-pointer ${
                          checked
                            ? 'bg-cyan-500/15 border-cyan-500/45 text-cyan-200'
                            : 'bg-[#111216] border-[#262626] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {b.name} ({b.id})
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {errMsg && (
              <div className="px-3 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-[12px] text-rose-300">
                {errMsg}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreatingMode(false)}
                className="px-3 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-[12px] text-zinc-300 cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={busy || !newGroupId.trim() || !newGroupName.trim()}
                className="px-4 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#0A0A0A] text-[12px] font-semibold disabled:opacity-45 cursor-pointer"
              >
                {busy ? '创建中…' : '创建群组'}
              </button>
            </div>
          </form>
        ) : !selectedGroup ? (
          <div className="text-[12.5px] text-zinc-500 py-8 text-center">
            请选择左侧群组或点击「新建」创建项目群组。
          </div>
        ) : (
          <div className="max-w-[520px] flex flex-col gap-3">
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500">
              <span>group_id: {selectedGroup.group_id}</span>
              <span>etag: {editEtag.slice(0, 12)}</span>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[11.5px] text-zinc-400">群组名称 (name) *</span>
              <input
                value={editName}
                onChange={e => { setEditName(e.target.value); setOkMsg(null) }}
                className="h-9 px-3 rounded-lg bg-[#111216] border border-[#262626] text-[12.5px] text-zinc-100 outline-none focus:border-cyan-500/60"
              />
            </label>

            <div className="flex flex-col gap-1.5">
              <span className="text-[11.5px] text-zinc-400">群组成员 (bot_ids，仅限本项目 Bot)</span>
              {projectBots.length === 0 ? (
                <div className="text-[11.5px] text-zinc-500">当前项目暂无专属 Bot。</div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {projectBots.map(b => {
                    const checked = editBotIds.includes(b.id)
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => { setEditBotIds(prev => toggleId(prev, b.id)); setOkMsg(null) }}
                        className={`px-2.5 py-1.5 rounded-lg border text-[12px] cursor-pointer ${
                          checked
                            ? 'bg-cyan-500/15 border-cyan-500/45 text-cyan-200'
                            : 'bg-[#111216] border-[#262626] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {b.name} ({b.id})
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {errMsg && (
              <div className="px-3 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-[12px] text-rose-300">
                {errMsg}
              </div>
            )}
            {okMsg && (
              <div className="px-3 py-1.5 rounded-lg bg-[#10B981]/10 border border-[#10B981]/35 text-[11.5px] text-[#6EE7B7] inline-flex items-center gap-1.5 w-fit">
                <Check size={12} />
                <span>{okMsg}</span>
              </div>
            )}

            <div className="flex items-center justify-end">
              <button
                type="button"
                disabled={busy || !editName.trim()}
                onClick={() => { void handleSaveGroup(editEtag) }}
                className="h-9 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#0A0A0A] text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
              >
                <Save size={13} />
                <span>{busy ? '保存中…' : '保存群组'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <P1ConflictModal
        open={!!conflictState}
        title={`项目群组 (${selectedGroup?.group_id ?? ''})`}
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

export function P1StudioWorkspace() {
  const studioProjects = useP1WorkspaceStore(s => s.studioProjects)
  const studioProjectFailures = useP1WorkspaceStore(s => s.studioProjectFailures)
  const studioProjectsLoading = useP1WorkspaceStore(s => s.studioProjectsLoading)
  const studioProjectsLoaded = useP1WorkspaceStore(s => s.studioProjectsLoaded)
  const studioError = useP1WorkspaceStore(s => s.studioError)
  const selectedStudioProjectId = useP1WorkspaceStore(s => s.selectedStudioProjectId)
  const setSelectedStudioProjectId = useP1WorkspaceStore(s => s.setSelectedStudioProjectId)
  const loadStudioProjects = useP1WorkspaceStore(s => s.loadStudioProjects)
  const createStudioProject = useP1WorkspaceStore(s => s.createStudioProject)

  const studioBotsByProject = useP1WorkspaceStore(s => s.studioBotsByProject)
  const studioBotFailuresByProject = useP1WorkspaceStore(s => s.studioBotFailuresByProject)
  const studioBotsLoadingByProject = useP1WorkspaceStore(s => s.studioBotsLoadingByProject)
  const selectedStudioBotIdByProject = useP1WorkspaceStore(s => s.selectedStudioBotIdByProject)
  const setSelectedStudioBotId = useP1WorkspaceStore(s => s.setSelectedStudioBotId)
  const loadStudioProjectBots = useP1WorkspaceStore(s => s.loadStudioProjectBots)
  const initStudioProjectBot = useP1WorkspaceStore(s => s.initStudioProjectBot)
  const updateStudioProjectBot = useP1WorkspaceStore(s => s.updateStudioProjectBot)

  const studioGroupsByProject = useP1WorkspaceStore(s => s.studioGroupsByProject)
  const studioGroupsLoadingByProject = useP1WorkspaceStore(s => s.studioGroupsLoadingByProject)
  const loadStudioProjectGroups = useP1WorkspaceStore(s => s.loadStudioProjectGroups)

  const [subTab, setSubTab] = useState<StudioSubTab>('chat')
  const [botPanelMode, setBotPanelMode] = useState<'config' | 'docs'>('config')
  const [editingBotId, setEditingBotId] = useState<string | null>(null)

  // New project form
  const [showCreateProject, setShowCreateProject] = useState(false)
  const [newProjId, setNewProjId] = useState('')
  const [newProjName, setNewProjName] = useState('')
  const [newProjRoot, setNewProjRoot] = useState('')
  const [newProjPerm, setNewProjPerm] = useState<P1StudioPermissionMode>('accept-edits')
  const [pickingRoot, setPickingRoot] = useState(false)
  const [creatingProj, setCreatingProj] = useState(false)
  const [createProjErr, setCreateProjErr] = useState<string | null>(null)

  // New project bot form
  const [showCreateBot, setShowCreateBot] = useState(false)
  const [newBotId, setNewBotId] = useState('')
  const [newBotName, setNewBotName] = useState('')
  const [creatingBot, setCreatingBot] = useState(false)
  const [createBotErr, setCreateBotErr] = useState<string | null>(null)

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

  // null => omit bot_id (default_manager_bot fallback)
  const chatSelectedBotId = activeProjectId
    ? (selectedStudioBotIdByProject[activeProjectId] ?? null)
    : null
  const chatSelectedBot = chatSelectedBotId
    ? (projectBots.find(b => b.id === chatSelectedBotId) ?? null)
    : null

  const activeManagedBot = projectBots.find(b => b.id === editingBotId) ?? projectBots[0] ?? null

  async function handlePickNewProjectRoot() {
    if (pickingRoot) return
    setPickingRoot(true)
    try {
      const res = await pickLocalFolderApi(newProjRoot || undefined, '选择项目 workspace_root')
      if (res.path) {
        setNewProjRoot(res.path)
        if (!newProjName.trim() && res.name) setNewProjName(res.name)
      }
    } catch {
      // ignore
    } finally {
      setPickingRoot(false)
    }
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault()
    if (!newProjId.trim() || !newProjName.trim() || !newProjRoot.trim() || creatingProj) return
    setCreatingProj(true)
    setCreateProjErr(null)
    try {
      const res = await createStudioProject({
        project_id: newProjId.trim(),
        name: newProjName.trim(),
        workspace_root: newProjRoot.trim(),
        permission_mode: newProjPerm,
      })
      if (res.ok) {
        setNewProjId('')
        setNewProjName('')
        setNewProjRoot('')
        setNewProjPerm('accept-edits')
        setShowCreateProject(false)
      } else if ('conflict' in res) {
        setCreateProjErr(`409 冲突：${res.conflict.userHint}`)
      } else {
        setCreateProjErr(res.message)
      }
    } finally {
      setCreatingProj(false)
    }
  }

  async function handleInitProjectBot(e: React.FormEvent) {
    e.preventDefault()
    if (!activeProjectId || !newBotId.trim() || !newBotName.trim() || creatingBot) return
    setCreatingBot(true)
    setCreateBotErr(null)
    try {
      const res = await initStudioProjectBot(activeProjectId, {
        id: newBotId.trim(),
        name: newBotName.trim(),
      })
      if (res.ok) {
        setNewBotId('')
        setNewBotName('')
        setShowCreateBot(false)
        setEditingBotId(res.data.id)
      } else if ('conflict' in res) {
        setCreateBotErr(res.conflict.userHint)
      } else {
        setCreateBotErr(res.message)
      }
    } finally {
      setCreatingBot(false)
    }
  }

  return (
    <div data-p1-studio-workspace="true" className="flex flex-1 min-h-0 overflow-hidden bg-[#0A0A0A]">
      {/* Left column: Studio Projects */}
      <aside className="w-[276px] shrink-0 border-r border-[#262626] bg-[#0D0E11] flex flex-col min-h-0">
        <div className="px-3 py-2.5 border-b border-[#262626] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <FolderGit2 size={14} className="text-cyan-400 shrink-0" />
            <span className="text-[12.5px] font-semibold text-zinc-100 truncate">Studio 工程项目</span>
            <span className="text-[10.5px] text-zinc-500">({studioProjects.length})</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => { void loadStudioProjects() }}
              title="刷新项目列表"
              className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] cursor-pointer"
            >
              <RefreshCw size={12.5} className={studioProjectsLoading ? 'animate-spin text-cyan-400' : ''} />
            </button>
            <button
              type="button"
              onClick={() => { setShowCreateProject(v => !v); setCreateProjErr(null) }}
              title="新建 Studio 项目"
              className="px-2 py-1 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-[11px] text-cyan-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus size={11} />
              <span>新建</span>
            </button>
          </div>
        </div>

        {showCreateProject && (
          <form
            onSubmit={handleCreateProject}
            className="p-3 border-b border-[#262626] bg-[#111216] flex flex-col gap-2 shrink-0"
          >
            <div className="text-[11.5px] font-medium text-zinc-200">新建 Studio 项目</div>
            <input
              value={newProjId}
              onChange={e => setNewProjId(e.target.value)}
              placeholder="project_id（如 alpha）"
              className="h-8 px-2.5 rounded-lg bg-[#0B0C0E] border border-[#262626] text-[12px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/60"
            />
            <input
              value={newProjName}
              onChange={e => setNewProjName(e.target.value)}
              placeholder="项目名称（如 示例工程）"
              className="h-8 px-2.5 rounded-lg bg-[#0B0C0E] border border-[#262626] text-[12px] text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/60"
            />
            <div className="flex items-center gap-1.5">
              <input
                value={newProjRoot}
                onChange={e => setNewProjRoot(e.target.value)}
                placeholder="本地绝对路径 workspace_root"
                className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-[#0B0C0E] border border-[#262626] text-[11.5px] font-mono text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/60"
              />
              <button
                type="button"
                disabled={pickingRoot}
                onClick={() => { void handlePickNewProjectRoot() }}
                title="选择本地目录"
                className="h-8 px-2 rounded-lg bg-[#161616] border border-[#262626] text-zinc-300 hover:text-zinc-100 cursor-pointer shrink-0"
              >
                <FolderOpen size={12.5} />
              </button>
            </div>
            <select
              value={newProjPerm}
              onChange={e => setNewProjPerm(e.target.value as P1StudioPermissionMode)}
              className="h-8 px-2 rounded-lg bg-[#0B0C0E] border border-[#262626] text-[11.5px] text-zinc-200 outline-none focus:border-cyan-500/60"
            >
              {STUDIO_PERM_LEVELS.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            {createProjErr && <div className="text-[11px] text-rose-300 leading-snug">{createProjErr}</div>}
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setShowCreateProject(false)}
                className="px-2.5 py-1 rounded-md text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={creatingProj || !newProjId.trim() || !newProjName.trim() || !newProjRoot.trim()}
                className="px-3 py-1 rounded-md bg-cyan-500 hover:bg-cyan-400 text-[#0A0A0A] text-[11.5px] font-semibold disabled:opacity-45 cursor-pointer"
              >
                {creatingProj ? '创建中…' : '创建'}
              </button>
            </div>
          </form>
        )}

        {studioError && (
          <div className="mx-2.5 mt-2.5 px-2.5 py-2 rounded-lg bg-[#EF4444]/10 border border-[#EF4444]/40 text-[11px] text-rose-300 shrink-0">
            {studioError}
          </div>
        )}

        {studioProjectFailures.length > 0 && (
          <div className="mx-2.5 mt-2 px-2.5 py-1.5 rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/35 text-[11px] text-[#FCD34D] flex items-start gap-1.5 shrink-0">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            <span>部分项目详情拉取失败（{studioProjectFailures.map(f => f.id).join(', ')}）。</span>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1">
          {studioProjects.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12px] text-zinc-500 leading-relaxed">
              {studioProjectsLoading ? '正在拉取 Studio 项目…' : '暂无 Studio 项目，点击右上角「新建」绑定本地工程目录。'}
            </div>
          ) : (
            studioProjects.map(proj => {
              const active = selectedProject?.project_id === proj.project_id
              return (
                <button
                  key={proj.project_id}
                  type="button"
                  onClick={() => setSelectedStudioProjectId(proj.project_id)}
                  className={`w-full px-2.5 py-2 rounded-xl border text-left flex flex-col gap-1 transition-colors cursor-pointer ${
                    active
                      ? 'bg-cyan-500/12 border-cyan-500/45 text-zinc-100'
                      : 'bg-transparent border-transparent hover:bg-white/[0.04] text-zinc-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[12.5px] font-medium truncate">{proj.name}</span>
                    <span className="text-[10px] font-mono text-cyan-300/80 shrink-0">{proj.permission_mode}</span>
                  </div>
                  <div className="text-[10.5px] font-mono text-zinc-500 truncate" title={proj.workspace_root}>
                    {proj.workspace_root}
                  </div>
                  <div className="text-[10.5px] text-zinc-500 truncate">
                    id: {proj.project_id}
                    {proj.default_manager_bot ? ` · 管理者: ${proj.default_manager_bot}` : ' · 未设管理者'}
                  </div>
                </button>
              )
            })
          )}
        </div>
      </aside>

      {/* Main project workspace */}
      <main className="flex-1 min-w-0 flex flex-col min-h-0">
        {!selectedProject ? (
          <div className="flex-1 flex items-center justify-center text-[13px] text-zinc-500 p-6 text-center">
            请在左侧选择或新建一个 Studio 项目。
          </div>
        ) : (
          <>
            {/* Project header & sub-tabs */}
            <div className="px-4 h-11 border-b border-[#262626] bg-[#0D0E11] flex items-center justify-between gap-3 shrink-0">
              <div className="inline-flex items-center gap-1">
                {(
                  [
                    { id: 'chat', label: '工程对话', Icon: MessageSquare },
                    { id: 'bots', label: `项目 Bot (${projectBots.length})`, Icon: Bot },
                    { id: 'groups', label: `项目群组 (${projectGroups.length})`, Icon: Users },
                    { id: 'project_config', label: '项目配置', Icon: Settings },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSubTab(id)}
                    className={`px-2.5 py-1 rounded-lg text-[12px] inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      subTab === id
                        ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/35 font-medium'
                        : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                    }`}
                  >
                    <Icon size={12.5} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              <div className="text-[11px] font-mono text-zinc-500 truncate hidden md:block">
                {selectedProject.workspace_root}
              </div>
            </div>

            {/* Tab body */}
            <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
              {subTab === 'chat' && (
                <div className="flex flex-col flex-1 min-h-0">
                  {/* Studio bot picker strip: supports omitting bot_id (default_manager_bot) or picking a project bot */}
                  <div className="px-4 py-2 border-b border-[#262626] bg-[#0B0C0F] flex items-center gap-2 overflow-x-auto shrink-0">
                    <span className="text-[11px] text-zinc-500 shrink-0">对话对象：</span>
                    <button
                      type="button"
                      onClick={() => setSelectedStudioBotId(selectedProject.project_id, null)}
                      className={`px-2.5 py-1 rounded-lg border text-[11.5px] inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${
                        chatSelectedBotId === null
                          ? 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#FCD34D] font-medium'
                          : 'bg-[#14151A] border-[#262626] text-zinc-300 hover:border-zinc-500'
                      }`}
                    >
                      <Crown size={11} />
                      <span>
                        默认管理者{selectedProject.default_manager_bot ? ` (${selectedProject.default_manager_bot})` : ' (省略 bot_id)'}
                      </span>
                    </button>

                    {projectBots.map(b => {
                      const meta = deriveBotDisplayMeta(b.id, b.name)
                      const active = chatSelectedBotId === b.id
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setSelectedStudioBotId(selectedProject.project_id, b.id)}
                          className={`px-2.5 py-1 rounded-lg border text-[11.5px] inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${
                            active
                              ? 'bg-cyan-500/15 border-cyan-500/45 text-cyan-200 font-medium'
                              : 'bg-[#14151A] border-[#262626] text-zinc-300 hover:border-zinc-500'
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
                  </div>

                  <div className="flex-1 min-h-0">
                    <P1ChatPane
                      workspaceMode="studio"
                      projectId={selectedProject.project_id}
                      projectName={selectedProject.name}
                      projectPermission={selectedProject.permission_mode}
                      defaultManagerBotId={selectedProject.default_manager_bot}
                      bot={chatSelectedBot}
                    />
                  </div>
                </div>
              )}

              {subTab === 'project_config' && (
                <div className="flex-1 overflow-y-auto p-5">
                  <StudioProjectConfigPanel project={selectedProject} projectBots={projectBots} />
                </div>
              )}

              {subTab === 'bots' && (
                <div className="flex flex-1 min-h-0 overflow-hidden">
                  {/* Project Bot List */}
                  <div className="w-[240px] shrink-0 border-r border-[#262626] p-3 flex flex-col gap-2 overflow-y-auto">
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium text-zinc-200">项目专属 Bot</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => { void loadStudioProjectBots(selectedProject.project_id) }}
                          className="p-1 rounded text-zinc-400 hover:text-zinc-100 cursor-pointer"
                        >
                          <RefreshCw
                            size={12}
                            className={studioBotsLoadingByProject[selectedProject.project_id] ? 'animate-spin text-cyan-400' : ''}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => { setShowCreateBot(v => !v); setCreateBotErr(null) }}
                          className="px-2 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-[11px] text-cyan-200 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Plus size={11} />
                          <span>初始化</span>
                        </button>
                      </div>
                    </div>

                    {showCreateBot && (
                      <form
                        onSubmit={handleInitProjectBot}
                        className="p-2.5 rounded-xl bg-[#111216] border border-[#262626] flex flex-col gap-2"
                      >
                        <input
                          value={newBotId}
                          onChange={e => setNewBotId(e.target.value)}
                          placeholder="bot_id（如 dev、pm）"
                          className="h-8 px-2 rounded-lg bg-[#0B0C0E] border border-[#262626] text-[12px] font-mono text-zinc-100 outline-none focus:border-cyan-500/60"
                        />
                        <input
                          value={newBotName}
                          onChange={e => setNewBotName(e.target.value)}
                          placeholder="显示名（如 前端工程师）"
                          className="h-8 px-2 rounded-lg bg-[#0B0C0E] border border-[#262626] text-[12px] text-zinc-100 outline-none focus:border-cyan-500/60"
                        />
                        {createBotErr && <div className="text-[11px] text-rose-300">{createBotErr}</div>}
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setShowCreateBot(false)}
                            className="px-2 py-1 text-[11px] text-zinc-400 cursor-pointer"
                          >
                            取消
                          </button>
                          <button
                            type="submit"
                            disabled={creatingBot || !newBotId.trim() || !newBotName.trim()}
                            className="px-2.5 py-1 rounded bg-cyan-500 text-[#0A0A0A] text-[11px] font-semibold disabled:opacity-45 cursor-pointer"
                          >
                            {creatingBot ? '创建中…' : '确定'}
                          </button>
                        </div>
                      </form>
                    )}

                    {projectBotFailures.length > 0 && (
                      <div className="px-2 py-1.5 rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/35 text-[11px] text-[#FCD34D]">
                        部分项目 Bot 读取失败：{projectBotFailures.map(f => f.id).join(', ')}
                      </div>
                    )}

                    {projectBots.length === 0 ? (
                      <div className="text-[11.5px] text-zinc-500 py-4 text-center">
                        暂无项目专属 Bot
                      </div>
                    ) : (
                      projectBots.map(b => {
                        const meta = deriveBotDisplayMeta(b.id, b.name)
                        const active = activeManagedBot?.id === b.id
                        const isMgr = selectedProject.default_manager_bot === b.id
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => setEditingBotId(b.id)}
                            className={`w-full px-2.5 py-2 rounded-lg border text-left flex items-center gap-2 cursor-pointer ${
                              active
                                ? 'bg-cyan-500/12 border-cyan-500/40 text-zinc-100'
                                : 'border-transparent hover:bg-white/[0.04] text-zinc-300'
                            }`}
                          >
                            <div
                              className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0"
                              style={{ backgroundColor: meta.avatar_bg, color: meta.avatar_text }}
                            >
                              {meta.initials}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1 min-w-0">
                                <span className="text-[12px] font-medium truncate">{b.name}</span>
                                {isMgr && <Crown size={11} className="text-[#F59E0B] shrink-0" />}
                              </div>
                              <div className="text-[10.5px] font-mono text-zinc-500 truncate">
                                {b.id} · {b.permission_mode}
                              </div>
                            </div>
                          </button>
                        )
                      })
                    )}
                  </div>

                  {/* Selected Project Bot Config / Docs */}
                  <div className="flex-1 min-w-0 flex flex-col min-h-0">
                    {!activeManagedBot ? (
                      <div className="flex-1 flex items-center justify-center text-[12.5px] text-zinc-500">
                        请选择或初始化一个项目专属 Bot。
                      </div>
                    ) : (
                      <>
                        <div className="px-5 py-2.5 border-b border-[#262626] flex items-center justify-between gap-2 shrink-0">
                          <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#111114] border border-[#262626]">
                            <button
                              type="button"
                              onClick={() => setBotPanelMode('config')}
                              className={`px-2.5 py-1 rounded-md text-[11.5px] cursor-pointer ${
                                botPanelMode === 'config' ? 'bg-[#22222A] text-zinc-100 font-medium' : 'text-zinc-400'
                              }`}
                            >
                              Bot 配置 (bot.json)
                            </button>
                            <button
                              type="button"
                              onClick={() => setBotPanelMode('docs')}
                              className={`px-2.5 py-1 rounded-md text-[11.5px] cursor-pointer ${
                                botPanelMode === 'docs' ? 'bg-[#22222A] text-zinc-100 font-medium' : 'text-zinc-400'
                              }`}
                            >
                              SOUL / MEMORY / 主题记忆
                            </button>
                          </div>
                          <span className="text-[11px] font-mono text-zinc-500">
                            studio/projects/{selectedProject.project_id}/bots/{activeManagedBot.id}
                          </span>
                        </div>

                        <div className="flex-1 min-h-0 overflow-hidden p-5">
                          {botPanelMode === 'config' ? (
                            <div className="h-full overflow-y-auto">
                              <P1BotConfigForm
                                bot={activeManagedBot}
                                onSave={payload =>
                                  updateStudioProjectBot(selectedProject.project_id, activeManagedBot.id, payload)
                                }
                              />
                            </div>
                          ) : (
                            <P1BotDocsPanel
                              target={{
                                scope: 'project',
                                projectId: selectedProject.project_id,
                                botId: activeManagedBot.id,
                              }}
                            />
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {subTab === 'groups' && (
                <StudioGroupsPanel
                  projectId={selectedProject.project_id}
                  projectBots={projectBots}
                  groups={projectGroups}
                  loading={!!studioGroupsLoadingByProject[selectedProject.project_id]}
                />
              )}
            </div>
          </>
        )}
      </main>
    </div>
  )
}
