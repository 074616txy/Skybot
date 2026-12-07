import type {
  ModelsResponse,
  ChatStreamRequest,
  SSEStatusEvent,
  SSEDeltaEvent,
  SSETraceEvent,
  SSEDoneEvent,
  SSEErrorEvent,
} from '../types/api'

export const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true'

export async function fetchModels(): Promise<ModelsResponse> {
  if (USE_MOCK) {
    return {
      default: 'gpt5',
      models: [
        { id: 'gpt5', label: 'GPT-5' },
        { id: 'gpt5-mini', label: 'GPT-5 mini' },
        { id: 'claude-sonnet', label: 'Claude Sonnet' },
        { id: 'deepseek-v3', label: 'DeepSeek-V3' },
      ],
    }
  }
  const res = await fetch('/models')
  if (!res.ok) throw new Error(`GET /models failed: ${res.status}`)
  const data = await res.json() as ModelsResponse
  if (typeof data?.default !== 'string' || !Array.isArray(data.models)
      || !data.models.every(model => typeof model?.id === 'string' && typeof model.label === 'string')) {
    throw new Error('GET /models returned an invalid model list')
  }
  return data
}

export interface StreamHandlers {
  onStatus?: (e: SSEStatusEvent) => void
  onDelta:   (e: SSEDeltaEvent)  => void
  onTrace?:  (e: SSETraceEvent)  => void
  onDone:    (e: SSEDoneEvent)   => void
  onError:   (e: SSEErrorEvent)  => void
}

async function streamMockChat(req: ChatStreamRequest, handlers: StreamHandlers, signal: AbortSignal) {
  const meta = { run_id: 'mock', bot_id: req.bot_id }
  const chunks = ['这是 Mock 对话。', `\n\n已收到：${req.question}`]
  for (const text of chunks) {
    await new Promise<void>(resolve => {
      function resume() {
        clearTimeout(timer)
        signal.removeEventListener('abort', resume)
        resolve()
      }
      const timer = setTimeout(resume, 350)
      signal.addEventListener('abort', resume, { once: true })
      if (signal.aborted) resume()
    })
    if (signal.aborted) return
    handlers.onDelta({ ...meta, type: 'delta', text })
  }
  handlers.onDone({ ...meta, type: 'done', answer: chunks.join(''), trace: [] })
}

/** Parse and stream POST /chat/stream. Silently absorbs AbortError. */
export async function streamChat(
  req: ChatStreamRequest,
  handlers: StreamHandlers,
  signal: AbortSignal,
): Promise<void> {
  if (USE_MOCK) return streamMockChat(req, handlers, signal)

  let res: Response
  try {
    res = await fetch('/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
      signal,
    })
  } catch (err) {
    if (signal.aborted || (err as Error).name === 'AbortError') return
    handlers.onError({ type: 'error', message: '网络连接失败，请检查网络后重试。', retryable: true })
    return
  }

  if (!res.ok) {
    let detail = `请求失败（${res.status}）`
    try {
      const j = await res.json() as { detail?: unknown }
      if (typeof j?.detail === 'string' && j.detail) detail = j.detail
    } catch {}
    if (signal.aborted) return
    handlers.onError({ type: 'error', message: detail, retryable: res.status >= 500 })
    return
  }

  const reader = res.body?.getReader()
  if (!reader) {
    handlers.onError({ type: 'error', message: '流响应不可读', retryable: true })
    return
  }

  const decoder = new TextDecoder()
  let buf = ''
  let terminal = false

  function processChunk(chunk: string) {
    const frames = (buf + chunk).split(/\r?\n\r?\n/)
    buf = frames.pop() ?? ''
    for (const frame of frames) {
      if (signal.aborted || terminal) break
      let eventType = ''
      const dataLines: string[] = []
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith('event:')) eventType = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
      }
      if (!dataLines.length) continue
      let payload: Record<string, unknown>
      try { payload = JSON.parse(dataLines.join('\n')) } catch { continue }
      if (!payload || typeof payload !== 'object') continue
      const type = (payload.type as string) || eventType
      if (type === 'status')  handlers.onStatus?.(payload as unknown as SSEStatusEvent)
      else if (type === 'delta')  handlers.onDelta(payload as unknown as SSEDeltaEvent)
      else if (type === 'trace')  handlers.onTrace?.(payload as unknown as SSETraceEvent)
      else if (type === 'done' || type === 'error') {
        terminal = true
        if (type === 'done') handlers.onDone(payload as unknown as SSEDoneEvent)
        else handlers.onError(payload as unknown as SSEErrorEvent)
      }
    }
  }

  function reportInterrupted() {
    handlers.onError({ type: 'error', message: '生成中断，已显示的内容保留，可以直接重试。', code: 'llm_stream_interrupted', retryable: true })
  }

  try {
    while (!terminal && !signal.aborted) {
      const { done, value } = await reader.read()
      if (done) {
        processChunk(decoder.decode() + '\n\n')
        if (!terminal && !signal.aborted) reportInterrupted()
        break
      }
      processChunk(decoder.decode(value, { stream: true }))
    }
  } catch (err) {
    if (!terminal && !signal.aborted && (err as Error).name !== 'AbortError') reportInterrupted()
  } finally {
    if (terminal) void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
