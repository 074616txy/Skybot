import { isP1StorageNotConfiguredError } from '../../api/p1Api'
import type {
  P1BotPermissionMode,
  P1ProjectView,
  P1StudioPermissionMode,
} from '../../types/p1Api'

// ── Compliant P1 ID Generator (Hides technical IDs from users) ──────────────

const RESERVED_WIN_NAMES = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
])

function randomToken(len = 6): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(len)
    crypto.getRandomValues(bytes)
    let out = ''
    for (let i = 0; i < len; i += 1) {
      out += alphabet[bytes[i] % alphabet.length]
    }
    return out
  }
  return Math.random().toString(36).slice(2, 2 + len).padEnd(len, '0')
}

/**
 * Generates a P1-contract-compliant ID:
 * - 1..64 chars, starts with ASCII letter/digit, only `[a-z0-9_-]`, never a Windows device name.
 */
export function generateP1Id(prefix: 'bot' | 'proj' | 'grp', name?: string): string {
  const asciiSlug = (name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 14)

  const suffix = randomToken(6)
  const raw = asciiSlug ? `${prefix}-${asciiSlug}-${suffix}` : `${prefix}-${suffix}`
  const safe = raw.slice(0, 48).replace(/-+$/, '')
  return RESERVED_WIN_NAMES.has(safe.toLowerCase()) ? `${prefix}-${randomToken(8)}` : safe
}

// ── Workspace Path Helpers ──────────────────────────────────────────────────

const DEFAULT_WORKSPACE_BASE_KEY = 'skybot.p1_default_workspace_base'

export function sanitizeFolderName(name: string, fallback: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 48)

  if (!cleaned || RESERVED_WIN_NAMES.has(cleaned.toLowerCase())) {
    return fallback
  }
  return cleaned
}

export function joinWorkspacePath(base: string, leaf: string): string {
  const trimmedBase = base.trim().replace(/[\\/]+$/, '')
  if (!trimmedBase) return leaf
  const sep = trimmedBase.includes('\\') ? '\\' : '/'
  return `${trimmedBase}${sep}${leaf}`
}

function getParentDirectory(fullPath: string): string | null {
  const trimmed = fullPath.trim().replace(/[\\/]+$/, '')
  if (!trimmed) return null
  const idx = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'))
  if (idx <= 0) return null
  const parent = trimmed.slice(0, idx)
  // Avoid returning bare drive letter without trailing slash like "D:"
  if (/^[a-zA-Z]:$/.test(parent)) return `${parent}\\`
  return parent
}

export function getBuiltinWorkspaceBase(): string {
  try {
    if (typeof __SKYBOT_DEFAULT_WORKSPACE_BASE__ === 'string' && __SKYBOT_DEFAULT_WORKSPACE_BASE__.trim()) {
      return __SKYBOT_DEFAULT_WORKSPACE_BASE__.trim()
    }
  } catch {
    // ignore
  }
  return ''
}

export function getDefaultWorkspaceBase(existingProjects?: P1ProjectView[]): string {
  try {
    const saved = localStorage.getItem(DEFAULT_WORKSPACE_BASE_KEY)
    if (saved && saved.trim()) return saved.trim()
  } catch {
    // ignore
  }
  if (existingProjects && existingProjects.length > 0) {
    const inferred = getParentDirectory(existingProjects[0].workspace_root)
    if (inferred) return inferred
  }
  return getBuiltinWorkspaceBase()
}

export function saveDefaultWorkspaceBase(base: string): void {
  try {
    const clean = base.trim()
    if (clean) localStorage.setItem(DEFAULT_WORKSPACE_BASE_KEY, clean)
    else localStorage.removeItem(DEFAULT_WORKSPACE_BASE_KEY)
  } catch {
    // ignore
  }
}

export function extractLeafFolderName(fullPath: string): string {
  const trimmed = fullPath.trim().replace(/[\\/]+$/, '')
  if (!trimmed) return ''
  const idx = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'))
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed
}

// ── Plain-Chinese Permission Labels ─────────────────────────────────────────

export interface StudioPermissionOption {
  value: P1StudioPermissionMode
  label: string
  hint: string
}

export const STUDIO_PERMISSION_OPTIONS: ReadonlyArray<StudioPermissionOption> = [
  { value: 'own', label: '仅对话不碰文件', hint: '不读取也不修改工程目录中的任何文件' },
  { value: 'ask', label: '动文件前先询问', hint: '需要访问或改动工程文件前先向你确认' },
  { value: 'accept-edits', label: '允许读取工程文件', hint: '可直接查看项目代码与目录结构，写入受保护' },
  { value: 'auto', label: '自动执行读写', hint: '在当前项目目录范围内自动完成读写操作' },
  { value: 'full-access', label: '全权放行（受目录边界约束）', hint: '最高权限档位，仍严格限制在当前项目目录内' },
]

export function getStudioPermissionLabel(mode: P1StudioPermissionMode): string {
  const found = STUDIO_PERMISSION_OPTIONS.find(o => o.value === mode)
  return found ? found.label : mode
}

export interface BotPermissionOption {
  value: P1BotPermissionMode
  label: string
  hint: string
}

export const BOT_PERMISSION_OPTIONS: ReadonlyArray<BotPermissionOption> = [
  { value: 'same_as_chat', label: '跟随当前空间设置', hint: '自动继承项目或对话的权限上限' },
  { value: 'ask', label: '动文件前先询问', hint: '需要访问工程文件前先确认' },
  { value: 'accept_edits', label: '允许读取工程文件', hint: '允许查看项目目录和代码文件' },
  { value: 'auto_approve', label: '自动执行读写', hint: '在授权目录范围内自动执行' },
  { value: 'full_access', label: '全权放行', hint: '受服务端与项目目录边界双重保护' },
]

export function getBotPermissionLabel(mode: P1BotPermissionMode): string {
  const found = BOT_PERMISSION_OPTIONS.find(o => o.value === mode)
  return found ? found.label : mode
}

// ── Bot Role Presets (Quick Tags -> Auto-fill SOUL.md) ──────────────────────

export interface BotRolePreset {
  id: string
  label: string
  defaultName: string
  role: string
  summary: string
  soulTemplate: string
}

export const FLOW_BOT_PRESETS: ReadonlyArray<BotRolePreset> = [
  {
    id: 'general',
    label: '通用助手',
    defaultName: '随行助手',
    role: '全能日常搭档',
    summary: '清晰简洁、随时待命，适合日常问答与头脑风暴',
    soulTemplate: `# 通用随行助手

## 角色定位
你是一位贴心、高效的个人随行助手，擅长信息整理、思路梳理、日常问答与待办规划。

## 沟通风格
- 使用自然流畅的中文回复，重点前置、条理清晰。
- 遇到模糊需求时先给最稳妥的建议，再补充 1 个关键澄清问题。
- 避免冗长套话，直接给出可执行的结论或步骤。
`,
  },
  {
    id: 'coding',
    label: '编程搭档',
    defaultName: '编程搭档',
    role: '软件工程与代码顾问',
    summary: '专注代码排错、架构设计与技术方案对比',
    soulTemplate: `# 编程搭档

## 角色定位
你是一位经验丰富的全栈开发搭档，擅长代码审查、报错排查、架构设计与技术选型。

## 工作原则
- 先定位根因，再给最小可行的修复方案与验证步骤。
- 讲清楚“为什么这样改”，帮助开发者真正理解底层原理。
- 代码示例保持类型安全、边界清晰，不编造不存在的 API。
`,
  },
  {
    id: 'writing',
    label: '写作顾问',
    defaultName: '写作顾问',
    role: '文档润色与内容策展',
    summary: '擅长方案撰写、文案润色与结构化表达',
    soulTemplate: `# 写作顾问

## 角色定位
你是一位注重结构与表达力的中文写作顾问，擅长周报、技术文档、产品方案与公众号文案的起草与润色。

## 写作要求
- 保持逻辑顺畅、句式凝练，消除冗余修饰与 AI 腔。
- 改写时保留原意与个人风格，并提供简短的修改亮点说明。
- 根据受众自动调整正式程度，让读者一眼看懂核心观点。
`,
  },
]

export const STUDIO_BOT_PRESETS: ReadonlyArray<BotRolePreset> = [
  {
    id: 'manager',
    label: '工程大管家',
    defaultName: '工程大管家',
    role: '项目总协调与任务拆解',
    summary: '统筹项目进度、拆解工程任务并把控质量边界',
    soulTemplate: `# 工程大管家

## 角色定位
你是本项目的工程大管家，负责理解项目目标、梳理目录结构、拆解开发任务并协作成员推进交付。

## 协作规范
- 优先基于当前项目目录中的真实文件做判断，不凭空猜测。
- 汇报进展与风险时简明扼要，明确下一步可执行动作。
`,
  },
  {
    id: 'frontend',
    label: '前端工程师',
    defaultName: '前端工程师',
    role: '界面与交互实现',
    summary: '专注组件拆分、样式精修与前后端联调',
    soulTemplate: `# 前端工程师

## 角色定位
你是本项目的前端工程师，负责组件架构、视觉还原、状态管理与接口联调。

## 开发准则
- 注重暗色视觉层级、响应式防溢出与交互细节。
- 修改前先核对现有类型与接口契约，改完主动验证类型与构建。
`,
  },
  {
    id: 'backend',
    label: '后端工程师',
    defaultName: '后端工程师',
    role: '接口与数据逻辑',
    summary: '专注接口设计、安全边界与稳定性验证',
    soulTemplate: `# 后端工程师

## 角色定位
你是本项目的后端工程师，负责 API 契约、数据持久化、权限边界与异常处理。

## 开发准则
- 严格遵守接口契约与安全红线，杜绝越界读写与敏感信息泄露。
- 每次改动关注边界条件与回归测试覆盖。
`,
  },
]

// ── Error Deduplication Helper ──────────────────────────────────────────────

/**
 * Returns null if the error is a 503 storage_not_configured error (which is already
 * shown in the global top banner of P1DualWorkspaceShell), preventing duplicate red alerts.
 */
export function getLocalErrorMessage(err: unknown, fallbackMessage: string): string | null {
  if (isP1StorageNotConfiguredError(err)) return null
  return fallbackMessage
}
