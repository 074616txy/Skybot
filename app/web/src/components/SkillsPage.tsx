import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  Blocks,
  CheckCircle2,
  Cpu,
  FolderOpen,
  Globe,
  KeyRound,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Terminal,
  ToggleLeft,
  ToggleRight,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-react'
import {
  createMcpServerApi,
  createSkillApi,
  deleteMcpServerApi,
  deleteSkillApi,
  fetchPluginsOverview,
  probeMcpServerApi,
  updateMcpServerApi,
  updateSkillApi,
} from '../api/skybotApi'
import { useChatStreamStore } from '../stores/chatStreamStore'
import { useStore } from '../store'
import type {
  CliToolRecord,
  McpServerRecord,
  McpTransport,
  PluginsOverviewResponse,
  SkillRecord,
} from '../types/api'

type PluginFilterTab = 'all' | 'skills' | 'mcp' | 'cli' | 'meta'

interface SkillFormState {
  editingId: string | null
  slug: string
  name: string
  description: string
  content: string
  scope: 'global' | 'project'
  project_id: string
  enabled: boolean
}

interface McpFormState {
  editingId: string | null
  name: string
  transport: McpTransport
  scope: 'global' | 'project'
  project_id: string
  command: string
  argsText: string
  url: string
  plainEnvText: string
  secretEnvText: string
  authToken: string
  enabled: boolean
}

function parseKvLines(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue
    const [k, v] = trimmed.split('=', 2)
    const key = k.trim()
    if (key) out[key] = v.trim()
  }
  return out
}

function formatKvLines(obj?: Record<string, string>): string {
  if (!obj) return ''
  return Object.entries(obj)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')
}

export function SkillsPage() {
  const projects = useChatStreamStore(s => s.projects)
  const loadProjects = useChatStreamStore(s => s.loadProjects)
  const activeProjectId = useChatStreamStore(s => s.activeProjectId)
  const setActiveView = useStore(s => s.setActiveView)
  const requestComposerDraft = useStore(s => s.requestComposerDraft)

  const [tab, setTab] = useState<PluginFilterTab>('all')
  const [query, setQuery] = useState('')
  const [projectFilter, setProjectFilter] = useState<string>('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [overview, setOverview] = useState<PluginsOverviewResponse>({
    skills: [],
    meta_skills: [],
    mcp_servers: [],
    cli_tools: [],
    counts: { total: 0, skills: 0, meta_skills: 0, mcp_servers: 0, cli_tools: 0 },
  })

  const [probingIds, setProbingIds] = useState<Record<string, boolean>>({})
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({})

  const [skillModalOpen, setSkillModalOpen] = useState(false)
  const [skillSaving, setSkillSaving] = useState(false)
  const [skillErr, setSkillErr] = useState<string | null>(null)
  const [skillForm, setSkillForm] = useState<SkillFormState>({
    editingId: null,
    slug: '',
    name: '',
    description: '',
    content: '',
    scope: 'global',
    project_id: '',
    enabled: true,
  })

  const [mcpModalOpen, setMcpModalOpen] = useState(false)
  const [mcpSaving, setMcpSaving] = useState(false)
  const [mcpErr, setMcpErr] = useState<string | null>(null)
  const [mcpForm, setMcpForm] = useState<McpFormState>({
    editingId: null,
    name: '',
    transport: 'stdio',
    scope: 'global',
    project_id: '',
    command: '',
    argsText: '',
    url: '',
    plainEnvText: '',
    secretEnvText: '',
    authToken: '',
    enabled: true,
  })

  const loadOverview = useCallback(async (refreshCli = false) => {
    setLoading(true)
    setError(null)
    try {
      const pid = projectFilter !== 'all' && projectFilter !== '__global__' ? projectFilter : undefined
      const data = await fetchPluginsOverview({ project_id: pid, refresh_cli: refreshCli })
      setOverview(data)
    } catch (err) {
      setError((err as Error).message || '加载插件中心失败')
    } finally {
      setLoading(false)
    }
  }, [projectFilter])

  useEffect(() => {
    void loadProjects()
    void loadOverview(false)
  }, [loadOverview, loadProjects])

  function openNewSkillModal() {
    setSkillErr(null)
    const defaultProj = projects.find(p => p.id === activeProjectId && p.workspace_path)?.id
      ?? projects.find(p => p.workspace_path)?.id
      ?? ''
    setSkillForm({
      editingId: null,
      slug: '',
      name: '',
      description: '',
      content: '# 技能名称\n\n当用户输入 `/slug` 触发本技能时：\n1. \n2. ',
      scope: 'global',
      project_id: defaultProj,
      enabled: true,
    })
    setSkillModalOpen(true)
  }

  function openEditSkillModal(sk: SkillRecord) {
    setSkillErr(null)
    setSkillForm({
      editingId: sk.id,
      slug: sk.slug,
      name: sk.name,
      description: sk.description,
      content: sk.content,
      scope: sk.scope === 'project' ? 'project' : 'global',
      project_id: sk.project_id ?? '',
      enabled: sk.enabled,
    })
    setSkillModalOpen(true)
  }

  async function handleSaveSkill(e: React.FormEvent) {
    e.preventDefault()
    if (skillSaving) return
    setSkillSaving(true)
    setSkillErr(null)
    try {
      if (skillForm.editingId) {
        await updateSkillApi(skillForm.editingId, {
          name: skillForm.name.trim(),
          description: skillForm.description.trim(),
          content: skillForm.content.trim(),
          enabled: skillForm.enabled,
        })
      } else {
        await createSkillApi({
          slug: skillForm.slug.trim(),
          name: skillForm.name.trim(),
          description: skillForm.description.trim(),
          content: skillForm.content.trim(),
          scope: skillForm.scope,
          project_id: skillForm.scope === 'project' ? (skillForm.project_id || null) : null,
          enabled: skillForm.enabled,
        })
      }
      setSkillModalOpen(false)
      await loadOverview(false)
    } catch (err) {
      setSkillErr((err as Error).message || '保存 Skill 失败')
    } finally {
      setSkillSaving(false)
    }
  }

  async function handleToggleSkill(sk: SkillRecord) {
    if (busyIds[sk.id]) return
    setBusyIds(s => ({ ...s, [sk.id]: true }))
    setError(null)
    try {
      await updateSkillApi(sk.id, { enabled: !sk.enabled })
      await loadOverview(false)
    } catch (err) {
      setError((err as Error).message || '切换 Skill 状态失败')
    } finally {
      setBusyIds(s => ({ ...s, [sk.id]: false }))
    }
  }

  async function handleDeleteSkill(sk: SkillRecord) {
    if (sk.is_meta || busyIds[sk.id]) return
    setBusyIds(s => ({ ...s, [sk.id]: true }))
    setError(null)
    try {
      await deleteSkillApi(sk.id)
      await loadOverview(false)
    } catch (err) {
      setError((err as Error).message || '删除 Skill 失败')
    } finally {
      setBusyIds(s => ({ ...s, [sk.id]: false }))
    }
  }

  function handleUseSkillInChat(sk: SkillRecord) {
    requestComposerDraft(`${sk.command} `)
    setActiveView('chat')
  }

  function openNewMcpModal() {
    setMcpErr(null)
    const defaultProj = projects.find(p => p.id === activeProjectId && p.workspace_path)?.id
      ?? projects.find(p => p.workspace_path)?.id
      ?? ''
    setMcpForm({
      editingId: null,
      name: '',
      transport: 'stdio',
      scope: 'global',
      project_id: defaultProj,
      command: 'npx',
      argsText: '',
      url: '',
      plainEnvText: '',
      secretEnvText: '',
      authToken: '',
      enabled: true,
    })
    setMcpModalOpen(true)
  }

  function openEditMcpModal(srv: McpServerRecord) {
    setMcpErr(null)
    setMcpForm({
      editingId: srv.id,
      name: srv.name,
      transport: srv.transport,
      scope: srv.scope,
      project_id: srv.project_id ?? '',
      command: srv.command ?? '',
      argsText: (srv.args ?? []).join(' '),
      url: srv.url ?? '',
      plainEnvText: formatKvLines(srv.env),
      secretEnvText: '',
      authToken: '',
      enabled: srv.enabled,
    })
    setMcpModalOpen(true)
  }

  async function handleSaveMcp(e: React.FormEvent) {
    e.preventDefault()
    if (mcpSaving) return
    setMcpSaving(true)
    setMcpErr(null)
    try {
      const args = mcpForm.argsText.split(/\s+/).map(s => s.trim()).filter(Boolean)
      const env = parseKvLines(mcpForm.plainEnvText)
      const secretEnv = parseKvLines(mcpForm.secretEnvText)
      const token = mcpForm.authToken.trim()

      if (mcpForm.editingId) {
        await updateMcpServerApi(mcpForm.editingId, {
          name: mcpForm.name.trim(),
          transport: mcpForm.transport,
          command: mcpForm.transport === 'stdio' ? mcpForm.command.trim() : null,
          args: mcpForm.transport === 'stdio' ? args : [],
          url: mcpForm.transport === 'http' ? mcpForm.url.trim() : null,
          env,
          ...(Object.keys(secretEnv).length ? { secret_env: secretEnv } : {}),
          ...(token ? { auth_token: token } : {}),
          enabled: mcpForm.enabled,
        })
      } else {
        await createMcpServerApi({
          name: mcpForm.name.trim(),
          transport: mcpForm.transport,
          scope: mcpForm.scope,
          project_id: mcpForm.scope === 'project' ? (mcpForm.project_id || null) : null,
          command: mcpForm.transport === 'stdio' ? mcpForm.command.trim() : null,
          args: mcpForm.transport === 'stdio' ? args : [],
          url: mcpForm.transport === 'http' ? mcpForm.url.trim() : null,
          env,
          secret_env: secretEnv,
          auth_token: token || null,
          enabled: mcpForm.enabled,
        })
      }
      setMcpModalOpen(false)
      await loadOverview(false)
    } catch (err) {
      setMcpErr((err as Error).message || '保存 MCP 服务失败')
    } finally {
      setMcpSaving(false)
    }
  }

  async function handleToggleMcp(srv: McpServerRecord) {
    if (busyIds[srv.id]) return
    setBusyIds(s => ({ ...s, [srv.id]: true }))
    setError(null)
    try {
      await updateMcpServerApi(srv.id, { enabled: !srv.enabled })
      await loadOverview(false)
    } catch (err) {
      setError((err as Error).message || '切换 MCP 状态失败')
    } finally {
      setBusyIds(s => ({ ...s, [srv.id]: false }))
    }
  }

  async function handleProbeMcp(srv: McpServerRecord) {
    if (probingIds[srv.id]) return
    setProbingIds(s => ({ ...s, [srv.id]: true }))
    setError(null)
    try {
      await probeMcpServerApi(srv.id)
      await loadOverview(false)
    } catch (err) {
      setError((err as Error).message || '探活失败')
    } finally {
      setProbingIds(s => ({ ...s, [srv.id]: false }))
    }
  }

  async function handleDeleteMcp(srv: McpServerRecord) {
    if (busyIds[srv.id] || probingIds[srv.id]) return
    setBusyIds(s => ({ ...s, [srv.id]: true }))
    setError(null)
    try {
      await deleteMcpServerApi(srv.id)
      await loadOverview(false)
    } catch (err) {
      setError((err as Error).message || '删除 MCP 服务失败')
    } finally {
      setBusyIds(s => ({ ...s, [srv.id]: false }))
    }
  }

  const qLower = query.trim().toLowerCase()

  const filteredSkills = useMemo(() => {
    return (overview.skills ?? []).filter(sk => {
      if (projectFilter === '__global__' && sk.project_id) return false
      if (!qLower) return true
      return (
        sk.slug.toLowerCase().includes(qLower)
        || sk.name.toLowerCase().includes(qLower)
        || sk.description.toLowerCase().includes(qLower)
      )
    })
  }, [overview.skills, projectFilter, qLower])

  const filteredMeta = useMemo(() => {
    return (overview.meta_skills ?? []).filter(sk => {
      if (!qLower) return true
      return (
        sk.slug.toLowerCase().includes(qLower)
        || sk.name.toLowerCase().includes(qLower)
        || sk.description.toLowerCase().includes(qLower)
      )
    })
  }, [overview.meta_skills, qLower])

  const filteredMcp = useMemo(() => {
    return (overview.mcp_servers ?? []).filter(srv => {
      if (projectFilter === '__global__' && srv.project_id) return false
      if (!qLower) return true
      return (
        srv.name.toLowerCase().includes(qLower)
        || (srv.command || '').toLowerCase().includes(qLower)
        || (srv.url || '').toLowerCase().includes(qLower)
      )
    })
  }, [overview.mcp_servers, projectFilter, qLower])

  const filteredCli = useMemo(() => {
    return (overview.cli_tools ?? []).filter(cli => {
      if (!qLower) return true
      return (
        cli.id.toLowerCase().includes(qLower)
        || cli.name.toLowerCase().includes(qLower)
        || cli.detail.toLowerCase().includes(qLower)
      )
    })
  }, [overview.cli_tools, qLower])

  function renderSkillRow(sk: SkillRecord) {
    const busy = Boolean(busyIds[sk.id])
    return (
      <div
        key={sk.id}
        data-plugin-skill-id={sk.id}
        className="flex items-center gap-4 p-4 rounded-xl bg-[#161616] border border-[#262626] hover:border-zinc-700 transition-colors"
      >
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center border shrink-0 ${
          sk.is_meta
            ? 'bg-purple-500/15 border-purple-500/30 text-purple-300'
            : 'bg-[#10B981]/15 border-[#10B981]/30 text-[#10B981]'
        }`}>
          {sk.is_meta ? <Sparkles size={16} /> : <Zap size={16} />}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-[13px] font-semibold text-[#10B981]">{sk.command}</span>
            <span className="text-[14px] font-medium text-zinc-100">{sk.name}</span>
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-[#0A0A0A] border border-[#262626] text-zinc-400">
              {sk.is_meta ? (
                <>
                  <Shield size={11} className="text-purple-400" />
                  内置元技能
                </>
              ) : sk.scope === 'project' ? (
                <>
                  <FolderOpen size={11} />
                  {sk.project_name || sk.project_id}
                </>
              ) : (
                <>
                  <Globe size={11} />
                  全局 ~/.skybot
                </>
              )}
            </span>
            <span className={`text-[11px] px-2 py-0.5 rounded-full border ${
              sk.enabled
                ? 'bg-[#10B981]/10 text-[#10B981] border-[#10B981]/30'
                : 'bg-zinc-900 text-zinc-500 border-[#262626]'
            }`}>
              {sk.enabled ? '已启用' : '已停用'}
            </span>
          </div>
          <div className="text-[12px] text-zinc-400 mt-1 truncate">{sk.description || '无描述'}</div>
          <div className="text-[11px] font-mono text-zinc-600 mt-0.5 truncate">{sk.file_path_display}</div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!sk.enabled}
            onClick={() => handleUseSkillInChat(sk)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30 hover:bg-[#10B981]/25 disabled:opacity-40 cursor-pointer"
          >
            <MessageSquare size={12} />
            去对话使用
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleToggleSkill(sk)}
            title={sk.enabled ? '停用' : '启用'}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 cursor-pointer"
          >
            {sk.enabled ? <ToggleRight size={20} className="text-[#10B981]" /> : <ToggleLeft size={20} />}
          </button>

          <button
            type="button"
            onClick={() => openEditSkillModal(sk)}
            title="编辑 Markdown"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 cursor-pointer"
          >
            <Pencil size={14} />
          </button>

          {!sk.is_meta && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDeleteSkill(sk)}
              title="删除 Skill"
              className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-zinc-800/70 cursor-pointer"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>
    )
  }

  function renderMcpRow(srv: McpServerRecord) {
    const probing = Boolean(probingIds[srv.id])
    const busy = Boolean(busyIds[srv.id])
    return (
      <div
        key={srv.id}
        data-plugin-mcp-id={srv.id}
        className="flex items-start gap-4 p-4 rounded-xl bg-[#161616] border border-[#262626] hover:border-zinc-700 transition-colors"
      >
        <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-300 flex items-center justify-center shrink-0 mt-0.5">
          <Blocks size={16} />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[14px] font-medium text-zinc-100">{srv.name}</span>
            <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#0A0A0A] border border-[#262626] text-zinc-300 uppercase">
              {srv.transport}
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-[#0A0A0A] border border-[#262626] text-zinc-400">
              {srv.scope === 'project' ? <FolderOpen size={11} /> : <Globe size={11} />}
              {srv.project_name || '全局 ~/.skybot'}
            </span>
            {srv.health_status === 'ok' && (
              <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30">
                <CheckCircle2 size={11} />
                健康 · {srv.tools_count} 工具
              </span>
            )}
            {srv.health_status === 'error' && (
              <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/30">
                <XCircle size={11} />
                探活异常
              </span>
            )}
            {srv.health_status === 'unknown' && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-zinc-900 text-zinc-400 border border-[#262626]">
                待探活
              </span>
            )}
          </div>

          <div className="mt-1 font-mono text-[12px] text-zinc-400 truncate">
            {srv.transport === 'stdio'
              ? `${srv.command || ''} ${(srv.args ?? []).join(' ')}`.trim()
              : srv.url}
          </div>

          {srv.health_message && (
            <div className={`mt-1.5 text-[11.5px] ${srv.health_status === 'error' ? 'text-red-300' : 'text-emerald-300'}`}>
              {srv.health_message}
            </div>
          )}

          {srv.tool_names.length > 0 && (
            <div className="mt-1.5 flex items-center flex-wrap gap-1">
              {srv.tool_names.slice(0, 8).map(t => (
                <span key={t} className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-[#0A0A0A] border border-[#262626] text-zinc-400">
                  {t}
                </span>
              ))}
              {srv.tool_names.length > 8 && (
                <span className="text-[10.5px] text-zinc-500">+{srv.tool_names.length - 8}</span>
              )}
            </div>
          )}

          {srv.secret_keys.length > 0 && (
            <div className="mt-1.5 flex items-center flex-wrap gap-1.5 text-[11px] text-zinc-500">
              <KeyRound size={11} className="text-[#F59E0B]" />
              <span>Vault 脱敏凭据：</span>
              {srv.secret_keys.map(k => (
                <span key={k} className="font-mono px-1.5 py-0.5 rounded bg-[#0A0A0A] border border-[#262626] text-amber-300/90">
                  {k}={srv.masked_secrets[k]}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={probing}
            onClick={() => void handleProbeMcp(srv)}
            data-probe-mcp={srv.id}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] font-medium bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/30 hover:bg-[#10B981]/25 disabled:opacity-50 cursor-pointer"
          >
            <Activity size={12} className={probing ? 'animate-pulse' : ''} />
            {probing ? '探活中…' : '探活'}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleToggleMcp(srv)}
            title={srv.enabled ? '停用' : '启用'}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 cursor-pointer"
          >
            {srv.enabled ? <ToggleRight size={20} className="text-[#10B981]" /> : <ToggleLeft size={20} />}
          </button>

          <button
            type="button"
            onClick={() => openEditMcpModal(srv)}
            title="编辑 MCP"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 cursor-pointer"
          >
            <Pencil size={14} />
          </button>

          <button
            type="button"
            disabled={busy || probing}
            onClick={() => void handleDeleteMcp(srv)}
            title="删除 MCP"
            className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-zinc-800/70 cursor-pointer"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    )
  }

  function renderCliRow(cli: CliToolRecord) {
    return (
      <div
        key={cli.id}
        data-plugin-cli-id={cli.id}
        className="flex items-center justify-between gap-4 p-4 rounded-xl bg-[#161616] border border-[#262626]"
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center border shrink-0 ${
            cli.installed
              ? cli.logged_in
                ? 'bg-[#10B981]/15 border-[#10B981]/30 text-[#10B981]'
                : 'bg-[#F59E0B]/15 border-[#F59E0B]/30 text-[#F59E0B]'
              : 'bg-zinc-900 border-[#262626] text-zinc-600'
          }`}>
            <Terminal size={16} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[14px] font-medium text-zinc-100">{cli.name}</span>
              <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#0A0A0A] border border-[#262626] text-zinc-400">
                本机 PATH
              </span>
              <span className={`text-[11px] px-2 py-0.5 rounded-full border ${
                cli.installed
                  ? cli.logged_in
                    ? 'bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30'
                    : 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/30'
                  : 'bg-zinc-900 text-zinc-500 border-[#262626]'
              }`}>
                {cli.status_label}
              </span>
            </div>
            <div className="text-[12px] text-zinc-400 mt-1 truncate">{cli.detail}</div>
            {cli.executable && (
              <div className="text-[11px] font-mono text-zinc-600 truncate mt-0.5">{cli.executable}</div>
            )}
          </div>
        </div>
        {cli.version && (
          <span className="font-mono text-[11.5px] text-zinc-400 shrink-0">{cli.version}</span>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col flex-1 overflow-hidden bg-[#0A0A0A] text-zinc-100">
      {/* 顶栏 */}
      <header className="flex-shrink-0 flex items-center justify-between gap-3 px-6 py-4 border-b border-[#262626] bg-[#0A0A0A]">
        <div>
          <div className="flex items-center gap-2">
            <Cpu size={18} className="text-[#10B981]" />
            <h1 className="text-[18px] font-semibold text-zinc-100">统一插件中心</h1>
          </div>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            Skills（全局 & 项目）、自定义 MCP（Vault 秘钥隔离与实时探活）、本机 CLI 与 4 个内置 Skybot 元技能
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadOverview(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] bg-[#161616] border border-[#262626] text-zinc-300 hover:text-zinc-100 cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            刷新探测
          </button>
          <button
            type="button"
            onClick={openNewSkillModal}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12.5px] font-medium bg-[#161616] border border-[#10B981]/40 text-[#10B981] hover:bg-[#10B981]/15 cursor-pointer"
          >
            <Plus size={14} />
            新建 Skill
          </button>
          <button
            type="button"
            onClick={openNewMcpModal}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12.5px] font-medium bg-[#10B981] text-[#0A0A0A] hover:bg-[#34D399] cursor-pointer"
          >
            <Plus size={14} />
            添加 MCP
          </button>
        </div>
      </header>

      {/* 筛选条 */}
      <div className="px-6 py-3 border-b border-[#262626] flex items-center justify-between flex-wrap gap-3 bg-[#0E0E0E]">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#161616] border border-[#262626]">
          {([
            { id: 'all', label: `全部 (${overview.counts.total})` },
            { id: 'skills', label: `Skills (${overview.counts.skills})` },
            { id: 'mcp', label: `MCP 服务 (${overview.counts.mcp_servers})` },
            { id: 'cli', label: `本机 CLI (${overview.counts.cli_tools})` },
            { id: 'meta', label: `内置元技能 (${overview.counts.meta_skills})` },
          ] as const).map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1 rounded-lg text-[12px] font-medium transition-colors cursor-pointer ${
                tab === item.id ? 'bg-[#262626] text-zinc-100' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="搜索插件名称、命令或路径…"
              className="w-56 pl-8 pr-3 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-[12.5px] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#10B981]"
            />
          </div>

          <select
            value={projectFilter}
            onChange={e => setProjectFilter(e.target.value)}
            aria-label="按工作区筛选插件"
            className="px-3 py-1.5 rounded-lg bg-[#161616] border border-[#262626] text-[12.5px] text-zinc-300 focus:outline-none focus:border-[#10B981]"
          >
            <option value="all">全部作用域</option>
            <option value="__global__">仅全局（~/.skybot）</option>
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                项目：{p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 主体列表 */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
        {error && (
          <div className="px-4 py-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-[12.5px] text-red-300 flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="text-red-400 hover:text-red-200 cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}

        {(tab === 'all' || tab === 'meta') && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-zinc-300 flex items-center gap-1.5">
                <Sparkles size={14} className="text-purple-400" />
                内置 Skybot 元技能（~/.skybot/skills/ · 聊天输入 / 可唤起）
              </h2>
            </div>
            <div className="space-y-2">
              {filteredMeta.map(renderSkillRow)}
            </div>
          </section>
        )}

        {(tab === 'all' || tab === 'skills') && (
          <section className="space-y-2.5">
            <h2 className="text-[13px] font-semibold text-zinc-300 flex items-center gap-1.5">
              <Zap size={14} className="text-[#10B981]" />
              自定义 Skills（全局 & 工作区级）
            </h2>
            {filteredSkills.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-[#262626] bg-[#161616]/40 text-center text-[12.5px] text-zinc-500">
                暂无自定义 Skill，点击右上角「新建 Skill」可写入 Markdown 技能并在对话里用 `/` 唤起。
              </div>
            ) : (
              <div className="space-y-2">
                {filteredSkills.map(renderSkillRow)}
              </div>
            )}
          </section>
        )}

        {(tab === 'all' || tab === 'mcp') && (
          <section className="space-y-2.5">
            <h2 className="text-[13px] font-semibold text-zinc-300 flex items-center gap-1.5">
              <Blocks size={14} className="text-sky-400" />
              自定义 MCP 服务（敏感凭据隔离存放 `~/.skybot/secrets.json` Vault）
            </h2>
            {filteredMcp.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-[#262626] bg-[#161616]/40 text-center text-[12.5px] text-zinc-500">
                暂无自定义 MCP 服务，点击右上角「添加 MCP」可配置本机 stdio 或远程 HTTP MCP 并进行 live 探活。
              </div>
            ) : (
              <div className="space-y-2">
                {filteredMcp.map(renderMcpRow)}
              </div>
            )}
          </section>
        )}

        {(tab === 'all' || tab === 'cli') && (
          <section className="space-y-2.5">
            <h2 className="text-[13px] font-semibold text-zinc-300 flex items-center gap-1.5">
              <Terminal size={14} className="text-zinc-400" />
              本机开发 CLI 探测（PATH 环境与登录态）
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {filteredCli.map(renderCliRow)}
            </div>
          </section>
        )}
      </div>

      {/* 新建 / 编辑 Skill 弹窗 */}
      {skillModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setSkillModalOpen(false)}
        >
          <div
            className="w-full max-w-[540px] rounded-2xl bg-[#161616] border border-[#262626] shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#262626]">
              <h2 className="text-[15px] font-semibold text-zinc-100">
                {skillForm.editingId ? '编辑 Skill Markdown' : '新建 Skill'}
              </h2>
              <button type="button" onClick={() => setSkillModalOpen(false)} className="text-zinc-400 hover:text-zinc-100 cursor-pointer">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveSkill} className="p-5 space-y-3.5 max-h-[78vh] overflow-y-auto">
              {skillErr && (
                <div className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-[12px] text-red-300">
                  {skillErr}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">命令标识（slug）</label>
                  <input
                    type="text"
                    disabled={!!skillForm.editingId}
                    value={skillForm.slug}
                    onChange={e => setSkillForm(f => ({ ...f, slug: e.target.value }))}
                    placeholder="如 code-audit"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] font-mono text-[13px] text-zinc-100 disabled:opacity-55 focus:outline-none focus:border-[#10B981]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">显示名称</label>
                  <input
                    type="text"
                    value={skillForm.name}
                    onChange={e => setSkillForm(f => ({ ...f, name: e.target.value }))}
                    placeholder="如 代码审计规范"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                  />
                </div>
              </div>

              {!skillForm.editingId && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1">作用域</label>
                    <select
                      value={skillForm.scope}
                      onChange={e => setSkillForm(f => ({ ...f, scope: e.target.value as 'global' | 'project' }))}
                      className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                    >
                      <option value="global">全局（~/.skybot/skills/）</option>
                      <option value="project">项目级（&lt;workspace&gt;/.skybot/skills/）</option>
                    </select>
                  </div>
                  {skillForm.scope === 'project' && (
                    <div>
                      <label className="block text-[12px] text-zinc-400 mb-1">所属项目</label>
                      <select
                        value={skillForm.project_id}
                        onChange={e => setSkillForm(f => ({ ...f, project_id: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                      >
                        {projects.filter(p => p.workspace_path).map(p => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-[12px] text-zinc-400 mb-1">一句话说明（展示于 `/` 提示栏）</label>
                <input
                  type="text"
                  value={skillForm.description}
                  onChange={e => setSkillForm(f => ({ ...f, description: e.target.value }))}
                  placeholder="简要说明何时触发、完成什么产出"
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                />
              </div>

              <div>
                <label className="block text-[12px] text-zinc-400 mb-1">SKILL.md 指令正文</label>
                <textarea
                  rows={6}
                  value={skillForm.content}
                  onChange={e => setSkillForm(f => ({ ...f, content: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] font-mono text-[12.5px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#262626]">
                <button
                  type="button"
                  onClick={() => setSkillModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-[13px] bg-[#0A0A0A] border border-[#262626] text-zinc-300 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={skillSaving}
                  className="px-4 py-2 rounded-lg text-[13px] font-medium bg-[#10B981] text-[#0A0A0A] hover:bg-[#34D399] disabled:opacity-50 cursor-pointer"
                >
                  {skillSaving ? '保存中…' : '保存 Skill'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 添加 / 编辑 MCP 弹窗 */}
      {mcpModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => setMcpModalOpen(false)}
        >
          <div
            className="w-full max-w-[560px] rounded-2xl bg-[#161616] border border-[#262626] shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#262626]">
              <h2 className="text-[15px] font-semibold text-zinc-100">
                {mcpForm.editingId ? '编辑 MCP 服务' : '添加自定义 MCP 服务'}
              </h2>
              <button type="button" onClick={() => setMcpModalOpen(false)} className="text-zinc-400 hover:text-zinc-100 cursor-pointer">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveMcp} className="p-5 space-y-3.5 max-h-[78vh] overflow-y-auto">
              {mcpErr && (
                <div className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-[12px] text-red-300">
                  {mcpErr}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">服务名称</label>
                  <input
                    type="text"
                    value={mcpForm.name}
                    onChange={e => setMcpForm(f => ({ ...f, name: e.target.value }))}
                    placeholder="如 Filesystem MCP"
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-zinc-400 mb-1">连接方式</label>
                  <select
                    value={mcpForm.transport}
                    onChange={e => setMcpForm(f => ({ ...f, transport: e.target.value as McpTransport }))}
                    className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                  >
                    <option value="stdio">本机命令（stdio）</option>
                    <option value="http">远程服务（HTTP JSON-RPC）</option>
                  </select>
                </div>
              </div>

              {!mcpForm.editingId && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1">作用域</label>
                    <select
                      value={mcpForm.scope}
                      onChange={e => setMcpForm(f => ({ ...f, scope: e.target.value as 'global' | 'project' }))}
                      className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                    >
                      <option value="global">全局（~/.skybot/mcp_servers.json）</option>
                      <option value="project">项目级（&lt;workspace&gt;/.skybot）</option>
                    </select>
                  </div>
                  {mcpForm.scope === 'project' && (
                    <div>
                      <label className="block text-[12px] text-zinc-400 mb-1">所属项目</label>
                      <select
                        value={mcpForm.project_id}
                        onChange={e => setMcpForm(f => ({ ...f, project_id: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                      >
                        {projects.filter(p => p.workspace_path).map(p => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {mcpForm.transport === 'stdio' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1">启动命令（command）</label>
                    <input
                      type="text"
                      value={mcpForm.command}
                      onChange={e => setMcpForm(f => ({ ...f, command: e.target.value }))}
                      placeholder="npx 或 python"
                      className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] font-mono text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1">命令参数（空格分隔）</label>
                    <input
                      type="text"
                      value={mcpForm.argsText}
                      onChange={e => setMcpForm(f => ({ ...f, argsText: e.target.value }))}
                      placeholder="-y @modelcontextprotocol/server-..."
                      className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] font-mono text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1">远程 Endpoint URL</label>
                    <input
                      type="text"
                      value={mcpForm.url}
                      onChange={e => setMcpForm(f => ({ ...f, url: e.target.value }))}
                      placeholder="https://example.com/mcp"
                      className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] font-mono text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] text-zinc-400 mb-1">Bearer Token（自动存入仓库外 Vault）</label>
                    <input
                      type="password"
                      value={mcpForm.authToken}
                      onChange={e => setMcpForm(f => ({ ...f, authToken: e.target.value }))}
                      placeholder="留空则保持原有凭据"
                      className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] font-mono text-[13px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[12px] text-zinc-400 mb-1">普通环境变量（每行 KEY=VALUE）</label>
                <textarea
                  rows={2}
                  value={mcpForm.plainEnvText}
                  onChange={e => setMcpForm(f => ({ ...f, plainEnvText: e.target.value }))}
                  placeholder="LOG_LEVEL=info"
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] font-mono text-[12px] text-zinc-100 focus:outline-none focus:border-[#10B981]"
                />
              </div>

              <div>
                <label className="block text-[12px] text-amber-300 mb-1">
                  敏感凭据环境变量（每行 KEY=VALUE · 自动加密分流至 ~/.skybot/secrets.json）
                </label>
                <textarea
                  rows={2}
                  value={mcpForm.secretEnvText}
                  onChange={e => setMcpForm(f => ({ ...f, secretEnvText: e.target.value }))}
                  placeholder="GITHUB_PERSONAL_ACCESS_TOKEN=..."
                  className="w-full px-3 py-2 rounded-lg bg-[#0A0A0A] border border-[#262626] font-mono text-[12px] text-zinc-100 focus:outline-none focus:border-[#F59E0B]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#262626]">
                <button
                  type="button"
                  onClick={() => setMcpModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-[13px] bg-[#0A0A0A] border border-[#262626] text-zinc-300 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={mcpSaving}
                  className="px-4 py-2 rounded-lg text-[13px] font-medium bg-[#10B981] text-[#0A0A0A] hover:bg-[#34D399] disabled:opacity-50 cursor-pointer"
                >
                  {mcpSaving ? '保存中…' : '保存 MCP'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
