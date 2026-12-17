// P1 Dual-Workspace API client — strict match to docs/p1-api-contract.md (WO-03 & WO-04)

import type { ChatStreamRequest } from '../types/api'
import type {
  P1BatchDetailResult,
  P1BatchFailure,
  P1BotDisplayMeta,
  P1BotInitRequest,
  P1BotUpdateRequest,
  P1BotView,
  P1ChatStreamRequest,
  P1ConflictBody,
  P1ErrorBody,
  P1ErrorCode,
  P1GroupCreateRequest,
  P1GroupUpdateRequest,
  P1GroupView,
  P1IdListResponse,
  P1LibraryDocument,
  P1LibraryMount,
  P1LibraryMountCreateRequest,
  P1LibraryResponse,
  P1ProjectCreateRequest,
  P1ProjectUpdateRequest,
  P1ProjectView,
  P1SearchResponse,
  P1SearchScope,
  P1TaskCreateRequest,
  P1TaskRecord,
  P1TasksResponse,
  P1TextView,
  P1TextWriteRequest,
  P1TopicListResponse,
  P1WorkspaceMode,
} from '../types/p1Api'

const P1_BASE = '/api/p1'

function seg(value: string): string {
  return encodeURIComponent(value)
}

// ── Error Classes & Unified Top-Level { code, message } Parsing ──────────────

export const P1_STORAGE_NOT_CONFIGURED_HINT =
  '双空间存储目录尚未就绪（503）：请检查服务端 SKYBOT_P1_DATA_ROOT 与 SKYBOT_P1_WORKSPACE_BASE 配置是否为有效且可写的本地目录，确认后点击右侧「重新检测」。'

function translateUnsafePathMessage(serverMessage: string): string {
  const lower = serverMessage.toLowerCase()
  if (lower.includes('missing directory')) {
    return '目标文件夹不存在：请选择本地已存在的文件夹，或切换为「在默认工作区自动创建同名目录」。'
  }
  if (lower.includes('outside allowed roots')) {
    return '所选文件夹不在允许的工作区范围内：请在默认工作区目录内创建，或选择服务端已授权的本地目录。'
  }
  if (lower.includes('overlaps storage')) {
    return '项目目录不能与 Skybot 数据存储目录重叠，请更换其他文件夹。'
  }
  if (lower.includes('absolute local directory') || lower.includes('invalid workspace drive')) {
    return '请填写有效的本地绝对路径（如 D:\\Projects\\MyApp），不支持相对路径或网络共享路径。'
  }
  if (lower.includes('symlink') || lower.includes('junction') || lower.includes('reparse') || lower.includes('link')) {
    return '不支持符号链接或快捷方式目录，请选择真实的本地实体文件夹。'
  }
  return '目录路径或名称不符合安全规范：请检查文件夹路径是否为真实本地目录且位于允许的工作区范围内。'
}

export function buildP1UserHint(status: number, code: P1ErrorCode, serverMessage: string): string {
  if (status === 503 || code === 'storage_not_configured') {
    return P1_STORAGE_NOT_CONFIGURED_HINT
  }
  const lower = serverMessage.toLowerCase()
  switch (code) {
    case 'unsafe_path':
      return translateUnsafePathMessage(serverMessage)
    case 'invalid_request':
      if (lower.includes('default_manager_bot') || lower.includes('manager')) {
        return '当前项目尚未设置默认大管家，请先在项目设置中指派成员，或直接选择一位项目成员发起对话。'
      }
      return '提交的信息格式有误，请检查必填项是否填写完整后重试。'
    case 'invalid_value':
      if (lower.includes('bom')) {
        return '文档内容包含不支持的隐藏字符（BOM），请清理首行字符后再保存。'
      }
      if (lower.includes('model') || lower.includes('provider')) {
        return '所选模型与当前助手绑定的模型厂商不匹配，请切换模型或保持默认。'
      }
      return '输入内容不符合当前空间规则，请检查后重试。'
    case 'ownership_error':
      if (lower.includes('session')) {
        return '当前会话已绑定其他助手或项目，请点击「新会话」开启全新对话。'
      }
      return '资源归属不匹配：请确认所选成员属于当前项目，或刷新列表后重试。'
    case 'not_found':
      return '目标项目、助手或文档不存在，请刷新列表后重试。'
    case 'version_conflict':
      return '内容版本已更新：请核对服务端最新内容并合并后再保存，避免覆盖他人或后台修改。'
    case 'internal_error':
      return '服务处理暂时异常，已保留你的当前输入，请稍后重试。'
    default:
      return serverMessage || `请求失败（HTTP ${status}），请稍后重试。`
  }
}

export class P1ApiError extends Error {
  readonly status: number
  readonly code: P1ErrorCode
  readonly serverMessage: string
  readonly userHint: string
  readonly retryable: boolean
  readonly rawBody?: unknown

  constructor(params: {
    status: number
    code: P1ErrorCode
    serverMessage: string
    userHint?: string
    retryable?: boolean
    rawBody?: unknown
  }) {
    const userHint = params.userHint ?? buildP1UserHint(params.status, params.code, params.serverMessage)
    super(userHint)
    this.name = 'P1ApiError'
    this.status = params.status
    this.code = params.code
    this.serverMessage = params.serverMessage
    this.userHint = userHint
    this.retryable = params.retryable ?? (params.status >= 500 && params.code !== 'storage_not_configured')
    this.rawBody = params.rawBody
  }
}

export class P1VersionConflictError extends P1ApiError {
  readonly expectedEtag: string | null
  readonly latestEtag: string | null
  readonly isVersionConflict = true

  constructor(params: {
    serverMessage: string
    expectedEtag: string | null
    latestEtag: string | null
    rawBody?: unknown
  }) {
    super({
      status: 409,
      code: 'version_conflict',
      serverMessage: params.serverMessage,
      retryable: false,
      rawBody: params.rawBody,
    })
    this.name = 'P1VersionConflictError'
    this.expectedEtag = params.expectedEtag
    this.latestEtag = params.latestEtag
  }
}

export function isP1ApiError(err: unknown): err is P1ApiError {
  return err instanceof P1ApiError
}

export function isP1VersionConflictError(err: unknown): err is P1VersionConflictError {
  return err instanceof P1VersionConflictError
}

export function isP1StorageNotConfiguredError(err: unknown): err is P1ApiError {
  return err instanceof P1ApiError && (err.status === 503 || err.code === 'storage_not_configured')
}

function asNullableString(val: unknown): string | null {
  return typeof val === 'string' ? val : null
}

function defaultCodeForStatus(status: number): P1ErrorCode {
  switch (status) {
    case 400: return 'invalid_value'
    case 403: return 'ownership_error'
    case 404: return 'not_found'
    case 409: return 'version_conflict'
    case 422: return 'invalid_request'
    case 503: return 'storage_not_configured'
    default: return status >= 500 ? 'internal_error' : 'invalid_request'
  }
}

/**
 * Parse a non-2xx HTTP response according to P1 top-level `{ code, message }` contract
 * (including 409 ConflictBody with `expected_etag` / `latest_etag`), with safe fallback
 * for framework-level 404/405/422 `{ detail }` bodies.
 */
export async function parseP1ErrorResponse(res: Response): Promise<P1ApiError> {
  const status = res.status
  let rawBody: unknown = undefined

  try {
    const contentType = res.headers.get('content-type') ?? ''
    if (contentType.includes('application/json') || contentType.includes('+json')) {
      rawBody = await res.json()
    } else {
      const text = await res.text()
      if (text.trim()) {
        try {
          rawBody = JSON.parse(text)
        } catch {
          rawBody = text
        }
      }
    }
  } catch {
    rawBody = undefined
  }

  let code: P1ErrorCode = defaultCodeForStatus(status)
  let serverMessage = ''

  if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    const obj = rawBody as Partial<P1ErrorBody & P1ConflictBody & { detail?: unknown }>
    if (typeof obj.code === 'string' && obj.code.trim()) {
      code = obj.code.trim() as P1ErrorCode
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      serverMessage = obj.message.trim()
    } else if (typeof obj.detail === 'string' && obj.detail.trim()) {
      serverMessage = obj.detail.trim()
    } else if (Array.isArray(obj.detail)) {
      const parts = obj.detail
        .map(item => {
          if (typeof item === 'string') return item.trim()
          if (item && typeof item === 'object' && 'msg' in item) {
            return String((item as { msg: unknown }).msg ?? '').trim()
          }
          return ''
        })
        .filter(Boolean)
      if (parts.length > 0) serverMessage = parts.join('；')
    } else if (obj.detail && typeof obj.detail === 'object' && 'message' in obj.detail) {
      serverMessage = String((obj.detail as { message: unknown }).message ?? '')
    }

    if (status === 409 || code === 'version_conflict') {
      return new P1VersionConflictError({
        serverMessage: serverMessage || 'stored version changed',
        expectedEtag: asNullableString(obj.expected_etag),
        latestEtag: asNullableString(obj.latest_etag),
        rawBody,
      })
    }
  } else if (typeof rawBody === 'string' && rawBody.trim()) {
    serverMessage = rawBody.trim()
  }

  return new P1ApiError({
    status,
    code,
    serverMessage,
    rawBody,
  })
}

export function getP1ErrorMessage(err: unknown, fallback = '请求失败，请稍后重试'): string {
  if (isP1ApiError(err)) {
    return err.serverMessage || err.userHint || err.message || fallback
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim()
  }
  const text = typeof err === 'string' ? err.trim() : ''
  return text || fallback
}

async function p1Request<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const headers = new Headers(init?.headers)
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData
  if (init?.body !== undefined && !isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  let res: Response
  try {
    res = await fetch(`${P1_BASE}${path}`, {
      ...init,
      headers,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw err
    }
    const rawMsg = err instanceof Error && err.message.trim()
      ? err.message.trim()
      : '网络连接异常，无法连接服务端'
    throw new P1ApiError({
      status: 0,
      code: 'network_error',
      serverMessage: rawMsg,
      userHint: rawMsg,
      retryable: true,
    })
  }
  if (!res.ok) {
    throw await parseP1ErrorResponse(res)
  }
  return await res.json() as T
}

// ── Strict Whitelist Payload Serializers (reject extra fields -> avoid 422) ─

function toBotInitBody(payload: P1BotInitRequest): P1BotInitRequest {
  return {
    id: payload.id,
    name: payload.name,
  }
}

function toBotUpdateBody(payload: P1BotUpdateRequest): P1BotUpdateRequest {
  return {
    name: payload.name,
    role: payload.role,
    provider: payload.provider,
    default_model: payload.default_model,
    permission_mode: payload.permission_mode,
    expected_etag: payload.expected_etag,
  }
}

function toProjectCreateBody(payload: P1ProjectCreateRequest): P1ProjectCreateRequest {
  const body: P1ProjectCreateRequest = {
    project_id: payload.project_id,
    name: payload.name,
    workspace_root: payload.workspace_root,
    permission_mode: payload.permission_mode,
  }
  if (typeof payload.auto_create_workspace === 'boolean') {
    body.auto_create_workspace = payload.auto_create_workspace
  }
  return body
}

function toProjectUpdateBody(payload: P1ProjectUpdateRequest): P1ProjectUpdateRequest {
  return {
    name: payload.name,
    workspace_root: payload.workspace_root,
    permission_mode: payload.permission_mode,
    default_manager_bot: payload.default_manager_bot,
    expected_etag: payload.expected_etag,
  }
}

function toGroupCreateBody(payload: P1GroupCreateRequest): P1GroupCreateRequest {
  return {
    group_id: payload.group_id,
    name: payload.name,
    bot_ids: [...payload.bot_ids],
  }
}

function toGroupUpdateBody(payload: P1GroupUpdateRequest): P1GroupUpdateRequest {
  return {
    name: payload.name,
    bot_ids: [...payload.bot_ids],
    expected_etag: payload.expected_etag,
  }
}

function toTextWriteBody(payload: P1TextWriteRequest): P1TextWriteRequest {
  return {
    content: payload.content,
    expected_etag: payload.expected_etag,
  }
}

// ── 1-11: Flow Personal Bot APIs ────────────────────────────────────────────

/** 1. GET /api/p1/flow/bots */
export function listFlowBotIds(signal?: AbortSignal): Promise<P1IdListResponse> {
  return p1Request<P1IdListResponse>('/flow/bots', { method: 'GET', signal })
}

/** 2. POST /api/p1/flow/bots */
export function initFlowBot(payload: P1BotInitRequest): Promise<P1BotView> {
  return p1Request<P1BotView>('/flow/bots', {
    method: 'POST',
    body: JSON.stringify(toBotInitBody(payload)),
  })
}

/** 3. GET /api/p1/flow/bots/{bot_id} */
export function getFlowBot(botId: string, signal?: AbortSignal): Promise<P1BotView> {
  return p1Request<P1BotView>(`/flow/bots/${seg(botId)}`, { method: 'GET', signal })
}

/** 4. PUT /api/p1/flow/bots/{bot_id} */
export function updateFlowBot(botId: string, payload: P1BotUpdateRequest): Promise<P1BotView> {
  return p1Request<P1BotView>(`/flow/bots/${seg(botId)}`, {
    method: 'PUT',
    body: JSON.stringify(toBotUpdateBody(payload)),
  })
}

/** 5. GET /api/p1/flow/bots/{bot_id}/memory/topics */
export function listFlowBotMemoryTopics(botId: string, signal?: AbortSignal): Promise<P1TopicListResponse> {
  return p1Request<P1TopicListResponse>(`/flow/bots/${seg(botId)}/memory/topics`, { method: 'GET', signal })
}

/** 6. GET /api/p1/flow/bots/{bot_id}/soul */
export function getFlowBotSoul(botId: string, signal?: AbortSignal): Promise<P1TextView> {
  return p1Request<P1TextView>(`/flow/bots/${seg(botId)}/soul`, { method: 'GET', signal })
}

/** 7. PUT /api/p1/flow/bots/{bot_id}/soul */
export function putFlowBotSoul(botId: string, payload: P1TextWriteRequest): Promise<P1TextView> {
  return p1Request<P1TextView>(`/flow/bots/${seg(botId)}/soul`, {
    method: 'PUT',
    body: JSON.stringify(toTextWriteBody(payload)),
  })
}

/** 8. GET /api/p1/flow/bots/{bot_id}/memory */
export function getFlowBotMemory(botId: string, signal?: AbortSignal): Promise<P1TextView> {
  return p1Request<P1TextView>(`/flow/bots/${seg(botId)}/memory`, { method: 'GET', signal })
}

/** 9. PUT /api/p1/flow/bots/{bot_id}/memory */
export function putFlowBotMemory(botId: string, payload: P1TextWriteRequest): Promise<P1TextView> {
  return p1Request<P1TextView>(`/flow/bots/${seg(botId)}/memory`, {
    method: 'PUT',
    body: JSON.stringify(toTextWriteBody(payload)),
  })
}

/** 10. GET /api/p1/flow/bots/{bot_id}/memory/topics/{topic} */
export function getFlowBotMemoryTopic(
  botId: string,
  topic: string,
  signal?: AbortSignal,
): Promise<P1TextView> {
  return p1Request<P1TextView>(
    `/flow/bots/${seg(botId)}/memory/topics/${seg(topic)}`,
    { method: 'GET', signal },
  )
}

/** 11. PUT /api/p1/flow/bots/{bot_id}/memory/topics/{topic} */
export function putFlowBotMemoryTopic(
  botId: string,
  topic: string,
  payload: P1TextWriteRequest,
): Promise<P1TextView> {
  return p1Request<P1TextView>(
    `/flow/bots/${seg(botId)}/memory/topics/${seg(topic)}`,
    {
      method: 'PUT',
      body: JSON.stringify(toTextWriteBody(payload)),
    },
  )
}

// ── 12-15: Studio Project APIs ──────────────────────────────────────────────

/** 12. GET /api/p1/studio/projects */
export function listStudioProjectIds(signal?: AbortSignal): Promise<P1IdListResponse> {
  return p1Request<P1IdListResponse>('/studio/projects', { method: 'GET', signal })
}

/** 13. POST /api/p1/studio/projects */
export function createStudioProject(payload: P1ProjectCreateRequest): Promise<P1ProjectView> {
  return p1Request<P1ProjectView>('/studio/projects', {
    method: 'POST',
    body: JSON.stringify(toProjectCreateBody(payload)),
  })
}

/** 14. GET /api/p1/studio/projects/{project_id} */
export function getStudioProject(projectId: string, signal?: AbortSignal): Promise<P1ProjectView> {
  return p1Request<P1ProjectView>(`/studio/projects/${seg(projectId)}`, { method: 'GET', signal })
}

/** 15. PUT /api/p1/studio/projects/{project_id} */
export function updateStudioProject(
  projectId: string,
  payload: P1ProjectUpdateRequest,
): Promise<P1ProjectView> {
  return p1Request<P1ProjectView>(`/studio/projects/${seg(projectId)}`, {
    method: 'PUT',
    body: JSON.stringify(toProjectUpdateBody(payload)),
  })
}

// ── 16-26: Studio Project Bot APIs ──────────────────────────────────────────

/** 16. GET /api/p1/studio/projects/{project_id}/bots */
export function listStudioProjectBotIds(
  projectId: string,
  signal?: AbortSignal,
): Promise<P1IdListResponse> {
  return p1Request<P1IdListResponse>(`/studio/projects/${seg(projectId)}/bots`, {
    method: 'GET',
    signal,
  })
}

/** 17. POST /api/p1/studio/projects/{project_id}/bots */
export function initStudioProjectBot(
  projectId: string,
  payload: P1BotInitRequest,
): Promise<P1BotView> {
  return p1Request<P1BotView>(`/studio/projects/${seg(projectId)}/bots`, {
    method: 'POST',
    body: JSON.stringify(toBotInitBody(payload)),
  })
}

/** 18. GET /api/p1/studio/projects/{project_id}/bots/{bot_id} */
export function getStudioProjectBot(
  projectId: string,
  botId: string,
  signal?: AbortSignal,
): Promise<P1BotView> {
  return p1Request<P1BotView>(
    `/studio/projects/${seg(projectId)}/bots/${seg(botId)}`,
    { method: 'GET', signal },
  )
}

/** 19. PUT /api/p1/studio/projects/{project_id}/bots/{bot_id} */
export function updateStudioProjectBot(
  projectId: string,
  botId: string,
  payload: P1BotUpdateRequest,
): Promise<P1BotView> {
  return p1Request<P1BotView>(
    `/studio/projects/${seg(projectId)}/bots/${seg(botId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(toBotUpdateBody(payload)),
    },
  )
}

/** 20. GET /api/p1/studio/projects/{project_id}/bots/{bot_id}/memory/topics */
export function listStudioProjectBotMemoryTopics(
  projectId: string,
  botId: string,
  signal?: AbortSignal,
): Promise<P1TopicListResponse> {
  return p1Request<P1TopicListResponse>(
    `/studio/projects/${seg(projectId)}/bots/${seg(botId)}/memory/topics`,
    { method: 'GET', signal },
  )
}

/** 21. GET /api/p1/studio/projects/{project_id}/bots/{bot_id}/soul */
export function getStudioProjectBotSoul(
  projectId: string,
  botId: string,
  signal?: AbortSignal,
): Promise<P1TextView> {
  return p1Request<P1TextView>(
    `/studio/projects/${seg(projectId)}/bots/${seg(botId)}/soul`,
    { method: 'GET', signal },
  )
}

/** 22. PUT /api/p1/studio/projects/{project_id}/bots/{bot_id}/soul */
export function putStudioProjectBotSoul(
  projectId: string,
  botId: string,
  payload: P1TextWriteRequest,
): Promise<P1TextView> {
  return p1Request<P1TextView>(
    `/studio/projects/${seg(projectId)}/bots/${seg(botId)}/soul`,
    {
      method: 'PUT',
      body: JSON.stringify(toTextWriteBody(payload)),
    },
  )
}

/** 23. GET /api/p1/studio/projects/{project_id}/bots/{bot_id}/memory */
export function getStudioProjectBotMemory(
  projectId: string,
  botId: string,
  signal?: AbortSignal,
): Promise<P1TextView> {
  return p1Request<P1TextView>(
    `/studio/projects/${seg(projectId)}/bots/${seg(botId)}/memory`,
    { method: 'GET', signal },
  )
}

/** 24. PUT /api/p1/studio/projects/{project_id}/bots/{bot_id}/memory */
export function putStudioProjectBotMemory(
  projectId: string,
  botId: string,
  payload: P1TextWriteRequest,
): Promise<P1TextView> {
  return p1Request<P1TextView>(
    `/studio/projects/${seg(projectId)}/bots/${seg(botId)}/memory`,
    {
      method: 'PUT',
      body: JSON.stringify(toTextWriteBody(payload)),
    },
  )
}

/** 25. GET /api/p1/studio/projects/{project_id}/bots/{bot_id}/memory/topics/{topic} */
export function getStudioProjectBotMemoryTopic(
  projectId: string,
  botId: string,
  topic: string,
  signal?: AbortSignal,
): Promise<P1TextView> {
  return p1Request<P1TextView>(
    `/studio/projects/${seg(projectId)}/bots/${seg(botId)}/memory/topics/${seg(topic)}`,
    { method: 'GET', signal },
  )
}

/** 26. PUT /api/p1/studio/projects/{project_id}/bots/{bot_id}/memory/topics/{topic} */
export function putStudioProjectBotMemoryTopic(
  projectId: string,
  botId: string,
  topic: string,
  payload: P1TextWriteRequest,
): Promise<P1TextView> {
  return p1Request<P1TextView>(
    `/studio/projects/${seg(projectId)}/bots/${seg(botId)}/memory/topics/${seg(topic)}`,
    {
      method: 'PUT',
      body: JSON.stringify(toTextWriteBody(payload)),
    },
  )
}

// ── 27-30: Studio Project Group APIs ────────────────────────────────────────

/** 27. GET /api/p1/studio/projects/{project_id}/groups */
export function listStudioProjectGroupIds(
  projectId: string,
  signal?: AbortSignal,
): Promise<P1IdListResponse> {
  return p1Request<P1IdListResponse>(`/studio/projects/${seg(projectId)}/groups`, {
    method: 'GET',
    signal,
  })
}

/** 28. POST /api/p1/studio/projects/{project_id}/groups */
export function createStudioProjectGroup(
  projectId: string,
  payload: P1GroupCreateRequest,
): Promise<P1GroupView> {
  return p1Request<P1GroupView>(`/studio/projects/${seg(projectId)}/groups`, {
    method: 'POST',
    body: JSON.stringify(toGroupCreateBody(payload)),
  })
}

/** 29. GET /api/p1/studio/projects/{project_id}/groups/{group_id} */
export function getStudioProjectGroup(
  projectId: string,
  groupId: string,
  signal?: AbortSignal,
): Promise<P1GroupView> {
  return p1Request<P1GroupView>(
    `/studio/projects/${seg(projectId)}/groups/${seg(groupId)}`,
    { method: 'GET', signal },
  )
}

/** 30. PUT /api/p1/studio/projects/{project_id}/groups/{group_id} */
export function updateStudioProjectGroup(
  projectId: string,
  groupId: string,
  payload: P1GroupUpdateRequest,
): Promise<P1GroupView> {
  return p1Request<P1GroupView>(
    `/studio/projects/${seg(projectId)}/groups/${seg(groupId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(toGroupUpdateBody(payload)),
    },
  )
}

// ── 409 Optimistic Lock Helper: Read -> Merge -> Write (No Blind Overwrite) ─

export type OptimisticMergeDecision<TPayload> =
  | { action: 'retry'; payload: TPayload }
  | { action: 'need_user_confirm' }
  | { action: 'abort' }

export type OptimisticSaveResult<TView> =
  | { status: 'saved'; data: TView; merged: boolean; attempts: number }
  | { status: 'conflict_needs_confirmation'; conflict: P1VersionConflictError; latest: TView | null; attempts: number }
  | { status: 'aborted'; conflict: P1VersionConflictError; latest: TView | null; attempts: number }

export interface OptimisticLockSaveOptions<TView, TPayload> {
  initialPayload: TPayload
  write: (payload: TPayload) => Promise<TView>
  /**
   * Re-read the latest server resource on 409.
   * Return null if the server resource no longer exists (e.g. 404 on missing document).
   */
  refetch: () => Promise<TView | null>
  /**
   * Compare base snapshot, local draft and latest server view.
   * Must NEVER blindly swap expected_etag to overwrite concurrent changes;
   * return `{ action: 'need_user_confirm' }` whenever edits overlap.
   */
  merge: (ctx: {
    conflict: P1VersionConflictError
    latest: TView | null
    attemptedPayload: TPayload
    round: number
  }) => OptimisticMergeDecision<TPayload> | Promise<OptimisticMergeDecision<TPayload>>
  /** Maximum merge-and-rewrite rounds after the initial 409 (default: 1). */
  maxMergeRounds?: number
}

export async function saveWithOptimisticLock<TView, TPayload>(
  options: OptimisticLockSaveOptions<TView, TPayload>,
): Promise<OptimisticSaveResult<TView>> {
  const maxMergeRounds = Math.max(0, options.maxMergeRounds ?? 1)
  let currentPayload = options.initialPayload
  let attempts = 0
  let merged = false

  while (true) {
    attempts += 1
    try {
      const data = await options.write(currentPayload)
      return { status: 'saved', data, merged, attempts }
    } catch (err) {
      if (!isP1VersionConflictError(err)) {
        throw err
      }

      // Refetch latest resource; treat 404 as null (e.g. document deleted / never created)
      let latest: TView | null = null
      try {
        latest = await options.refetch()
      } catch (refetchErr) {
        if (isP1ApiError(refetchErr) && refetchErr.status === 404) {
          latest = null
        } else {
          throw refetchErr
        }
      }

      const mergeRound = attempts
      if (mergeRound > maxMergeRounds) {
        return {
          status: 'conflict_needs_confirmation',
          conflict: err,
          latest,
          attempts,
        }
      }

      const decision = await options.merge({
        conflict: err,
        latest,
        attemptedPayload: currentPayload,
        round: mergeRound,
      })

      if (decision.action === 'need_user_confirm') {
        return {
          status: 'conflict_needs_confirmation',
          conflict: err,
          latest,
          attempts,
        }
      }
      if (decision.action === 'abort') {
        return {
          status: 'aborted',
          conflict: err,
          latest,
          attempts,
        }
      }

      currentPayload = decision.payload
      merged = true
    }
  }
}

// ── Concurrent Detail Fetching via Promise.allSettled ───────────────────────

/**
 * Concurrently fetches detail records for a list of IDs using `Promise.allSettled`.
 * Single-item failures/corrupt records are collected in `failures` and never break
 * the rest of the list. Returned `items` preserve the original `ids` order.
 */
export async function fetchDetailsByIds<T>(
  ids: string[],
  fetcher: (id: string) => Promise<T>,
  concurrency = 8,
): Promise<P1BatchDetailResult<T>> {
  if (ids.length === 0) {
    return { ids: [], items: [], failures: [] }
  }

  const limit = Math.max(1, Math.min(concurrency, ids.length))
  const settledSlots: Array<PromiseSettledResult<T> | undefined> = new Array(ids.length)
  let cursor = 0

  async function worker() {
    while (true) {
      const idx = cursor
      cursor += 1
      if (idx >= ids.length) return
      const [result] = await Promise.allSettled([fetcher(ids[idx])])
      settledSlots[idx] = result
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()))

  const items: T[] = []
  const failures: P1BatchFailure[] = []

  for (let i = 0; i < ids.length; i += 1) {
    const slot = settledSlots[i]
    if (!slot) continue
    if (slot.status === 'fulfilled') {
      items.push(slot.value)
    } else {
      const err = slot.reason instanceof Error ? slot.reason : new Error(String(slot.reason))
      failures.push({ id: ids[i], error: err })
    }
  }

  return { ids: [...ids], items, failures }
}

export async function listFlowBotsWithDetails(
  signal?: AbortSignal,
): Promise<P1BatchDetailResult<P1BotView>> {
  const { ids } = await listFlowBotIds(signal)
  return fetchDetailsByIds(ids, id => getFlowBot(id, signal))
}

export async function listStudioProjectsWithDetails(
  signal?: AbortSignal,
): Promise<P1BatchDetailResult<P1ProjectView>> {
  const { ids } = await listStudioProjectIds(signal)
  return fetchDetailsByIds(ids, id => getStudioProject(id, signal))
}

export async function listStudioProjectBotsWithDetails(
  projectId: string,
  signal?: AbortSignal,
): Promise<P1BatchDetailResult<P1BotView>> {
  const { ids } = await listStudioProjectBotIds(projectId, signal)
  return fetchDetailsByIds(ids, id => getStudioProjectBot(projectId, id, signal))
}

export async function listStudioProjectGroupsWithDetails(
  projectId: string,
  signal?: AbortSignal,
): Promise<P1BatchDetailResult<P1GroupView>> {
  const { ids } = await listStudioProjectGroupIds(projectId, signal)
  return fetchDetailsByIds(ids, id => getStudioProjectGroup(projectId, id, signal))
}

// ── Deterministic Frontend-only Bot Display Fallback ────────────────────────

const BOT_DISPLAY_PALETTE: ReadonlyArray<{
  theme_color: string
  avatar_bg: string
  avatar_text: string
}> = [
  { theme_color: '#6366F1', avatar_bg: '#EEF2FF', avatar_text: '#4338CA' },
  { theme_color: '#8B5CF6', avatar_bg: '#F5F3FF', avatar_text: '#6D28D9' },
  { theme_color: '#EC4899', avatar_bg: '#FDF2F8', avatar_text: '#BE185D' },
  { theme_color: '#0EA5E9', avatar_bg: '#F0F9FF', avatar_text: '#0369A1' },
  { theme_color: '#10B981', avatar_bg: '#ECFDF5', avatar_text: '#047857' },
  { theme_color: '#F59E0B', avatar_bg: '#FFFBEB', avatar_text: '#B45309' },
  { theme_color: '#14B8A6', avatar_bg: '#F0FDFA', avatar_text: '#0F766E' },
  { theme_color: '#F97316', avatar_bg: '#FFF7ED', avatar_text: '#C2410C' },
]

function fnv1aHash32(input: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/**
 * Deterministically derives frontend-only visual fields (such as `theme_color`)
 * from `bot_id`. These fields are strictly for UI rendering and must never be
 * included in P1 PUT/POST request bodies.
 */
export function deriveBotDisplayMeta(botId: string, displayName?: string): P1BotDisplayMeta {
  const key = (botId || 'bot').trim() || 'bot'
  const palette = BOT_DISPLAY_PALETTE[fnv1aHash32(key) % BOT_DISPLAY_PALETTE.length]
  const label = (displayName ?? key).trim()
  const initials = label ? Array.from(label).slice(0, 2).join('').toUpperCase() : 'AI'
  return {
    theme_color: palette.theme_color,
    avatar_bg: palette.avatar_bg,
    avatar_text: palette.avatar_text,
    initials,
  }
}

// ── WO-04: Dual-Workspace /chat/stream Request Sanitizer & Session IDs ──────

/**
 * Generates an alphanumeric-prefixed short UUID suitable for P1 `session_id`
 * (contract recommends alphanumeric-leading short UUIDs, isolated from legacy P0 IDs).
 */
export function generateP1SessionId(
  workspaceMode: P1WorkspaceMode,
  scopeHint?: string | null,
): string {
  const prefix = workspaceMode === 'studio' ? 'p1s' : 'p1f'
  const cleanHint = (scopeHint ?? '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 12)
  const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.slice(0, 12)
  return cleanHint ? `${prefix}-${cleanHint}-${rand}` : `${prefix}-${rand}`
}

/**
 * Stable lookup key to keep Flow / Studio / Project / Bot / Default-Manager
 * session IDs strictly isolated from each other.
 */
export function buildP1SessionScopeKey(params: {
  workspaceMode: P1WorkspaceMode
  projectId?: string | null
  botId?: string | null
}): string {
  if (params.workspaceMode === 'flow') {
    const botKey = (params.botId ?? '').trim() || 'unknown'
    return `flow:${botKey}`
  }
  const projectKey = (params.projectId ?? '').trim() || 'unknown'
  const botKey = params.botId && params.botId.trim() ? params.botId.trim() : '__default_manager__'
  return `studio:${projectKey}:${botKey}`
}

/**
 * Sanitizes a ChatStreamRequest when `workspace_mode` is explicitly `"flow"` or `"studio"`.
 * Strictly strips forbidden legacy override fields per WO-04 contract:
 *   - system_prompt
 *   - worktree_mode, worktree_path, worktree_branch
 *   - write_scope
 *   - cli_agent_override
 *   - channel_override === 'local_cli' (only omitted / null / 'api' allowed)
 *   - non-empty project_id in Flow mode
 *   - empty/whitespace bot_id in Studio mode (omitted -> fallback to default_manager_bot)
 */
export function sanitizeP1ChatStreamRequest(req: ChatStreamRequest): P1ChatStreamRequest {
  const mode = req.workspace_mode
  if (mode !== 'flow' && mode !== 'studio') {
    throw new Error('sanitizeP1ChatStreamRequest requires explicit workspace_mode ("flow" or "studio")')
  }

  const sessionId = req.session_id?.trim()
    ? req.session_id.trim()
    : generateP1SessionId(mode, mode === 'studio' ? req.project_id : req.bot_id)

  const base: Omit<P1ChatStreamRequest, 'workspace_mode' | 'bot_id' | 'project_id'> = {
    question: req.question,
    session_id: sessionId,
    mode: 'single',
  }

  if (req.model_id !== undefined) base.model_id = req.model_id
  if (req.permission_mode !== undefined) base.permission_mode = req.permission_mode
  if (req.channel_override === 'api' || req.channel_override === null) {
    base.channel_override = req.channel_override
  }
  if (req.user_context !== undefined) base.user_context = req.user_context
  if (req.reasoning_effort !== undefined) base.reasoning_effort = req.reasoning_effort
  if (req.is_steer !== undefined) base.is_steer = req.is_steer

  if (mode === 'flow') {
    return {
      ...base,
      workspace_mode: 'flow',
      bot_id: (req.bot_id ?? '').trim(),
      // Flow must never send a non-empty project_id
    }
  }

  const rawBotId = req.bot_id
  const studioReq: P1ChatStreamRequest = {
    ...base,
    workspace_mode: 'studio',
    project_id: (req.project_id ?? '').trim(),
  }
  if (typeof rawBotId === 'string' && rawBotId.trim().length > 0) {
    studioReq.bot_id = rawBotId.trim()
  } else if (rawBotId === null) {
    studioReq.bot_id = null
  }
  return studioReq
}

// ── Workstation APIs: Search / Tasks / Library (P3-00) ──────────────────────

/** GET /api/p1/search (with q -> { results }, without q -> { recent_visits }) */
export function searchP1(params?: {
  q?: string
  scope?: P1SearchScope
  signal?: AbortSignal
}): Promise<P1SearchResponse> {
  const qs = new URLSearchParams()
  const q = params?.q?.trim() ?? ''
  if (q) {
    qs.set('q', q)
    if (params?.scope && params.scope !== 'all') {
      qs.set('scope', params.scope)
    }
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return p1Request<P1SearchResponse>(`/search${suffix}`, {
    method: 'GET',
    signal: params?.signal,
  })
}

/** GET /api/p1/tasks?space=flow|studio */
export function listP1Tasks(
  space: P1WorkspaceMode,
  signal?: AbortSignal,
): Promise<P1TasksResponse> {
  const qs = new URLSearchParams({ space })
  return p1Request<P1TasksResponse>(`/tasks?${qs.toString()}`, {
    method: 'GET',
    signal,
  })
}

/** POST /api/p1/tasks */
export function createP1Task(payload: P1TaskCreateRequest): Promise<P1TaskRecord> {
  const body: P1TaskCreateRequest = {
    space: payload.space,
    title: payload.title,
  }
  if (payload.description !== undefined) body.description = payload.description
  if (payload.project_id !== undefined) body.project_id = payload.project_id
  if (payload.auto_dispatch !== undefined) body.auto_dispatch = payload.auto_dispatch
  if (payload.cron_expr !== undefined) body.cron_expr = payload.cron_expr
  return p1Request<P1TaskRecord>('/tasks', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** GET /api/p1/library?space=flow|studio */
export function getP1Library(
  space: P1WorkspaceMode,
  signal?: AbortSignal,
): Promise<P1LibraryResponse> {
  const qs = new URLSearchParams({ space })
  return p1Request<P1LibraryResponse>(`/library?${qs.toString()}`, {
    method: 'GET',
    signal,
  })
}

/** POST /api/p1/library/mounts */
export function createP1LibraryMount(
  payload: P1LibraryMountCreateRequest,
): Promise<P1LibraryMount> {
  return p1Request<P1LibraryMount>('/library/mounts', {
    method: 'POST',
    body: JSON.stringify({
      space: payload.space,
      path: payload.path,
    }),
  })
}

/** POST /api/p1/library/mounts/{mount_id}/reindex?space=flow|studio */
export function reindexP1LibraryMount(
  mountId: string,
  space: P1WorkspaceMode,
): Promise<unknown> {
  const qs = new URLSearchParams({ space })
  return p1Request<unknown>(`/library/mounts/${seg(mountId)}/reindex?${qs.toString()}`, {
    method: 'POST',
  })
}

/** POST /api/p1/library/upload */
export function uploadP1LibraryFile(
  file: File,
  space: P1WorkspaceMode,
): Promise<P1LibraryDocument> {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('space', space)
  return p1Request<P1LibraryDocument>('/library/upload', {
    method: 'POST',
    body: formData,
  })
}
