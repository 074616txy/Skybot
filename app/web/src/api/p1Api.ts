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
  P1ProjectCreateRequest,
  P1ProjectUpdateRequest,
  P1ProjectView,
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
  'P1 双空间存储未就绪（503 storage_not_configured）：请检查服务端环境变量 SKYBOT_P1_DATA_ROOT 与 SKYBOT_P1_WORKSPACE_BASE 是否为存在且可写的本地绝对路径（Flow 同样依赖有效配置）。'

export function buildP1UserHint(status: number, code: P1ErrorCode, serverMessage: string): string {
  if (status === 503 || code === 'storage_not_configured') {
    return P1_STORAGE_NOT_CONFIGURED_HINT
  }
  switch (code) {
    case 'invalid_request':
      return serverMessage || '请求参数或字段格式不合法（请检查必填项、枚举值或是否存在多余字段）。'
    case 'invalid_value':
      return serverMessage || '业务值不合法（请检查是否存在冲突字段、非法的 Flow 项目参数或正文前导 BOM）。'
    case 'unsafe_path':
      return serverMessage || '路径或标识不合法（请检查 ID 规范、工作目录是否存在及是否位于允许根内）。'
    case 'ownership_error':
      return serverMessage || '资源归属或会话绑定不匹配（请检查项目归属、默认管理者或切换新会话 ID）。'
    case 'not_found':
      return serverMessage || '目标资源不存在（请检查项目、Bot、群组或文档是否已初始化）。'
    case 'version_conflict':
      return serverMessage || '版本冲突：服务端内容已更新，请重读最新内容并合并后再保存。'
    case 'internal_error':
      return serverMessage || '服务端内部处理异常，请保留当前输入后重试。'
    default:
      return serverMessage || `请求失败（HTTP ${status}）`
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

async function p1Request<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const headers = new Headers(init?.headers)
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(`${P1_BASE}${path}`, {
    ...init,
    headers,
  })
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
  return {
    project_id: payload.project_id,
    name: payload.name,
    workspace_root: payload.workspace_root,
    permission_mode: payload.permission_mode,
  }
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
