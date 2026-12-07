import type {
  ModelsResponse,
  ChatStreamRequest,
  SSEStatusEvent,
  SSEDeltaEvent,
  SSETraceEvent,
  SSEDoneEvent,
  SSEErrorEvent,
} from '../types/api'

export async function fetchModels(): Promise<ModelsResponse> {
  const res = await fetch('/models')
  if (!res.ok) throw new Error(`GET /models failed: ${res.status}`)
  return res.json() as Promise<ModelsResponse>
}

export interface StreamHandlers {
  onStatus?: (e: SSEStatusEvent) => void
  onDelta:   (e: SSEDeltaEvent)  => void
  onTrace?:  (e: SSETraceEvent)  => void
  onDone:    (e: SSEDoneEvent)   => void
  onError:   (e: SSEErrorEvent)  => void
}

/** Parse and stream POST /chat/stream. Silently absorbs AbortError. */
export async function streamChat(
  req: ChatStreamRequest,
  handlers: StreamHandlers,
  signal: AbortSignal,
): Promise<void> {
  let res: Response
  try {
    res = await fetch('/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
      signal,
    })
  } catch (err) {
    if ((err as Error).name === 'AbortError') return
    handlers.onError({ type: 'error', message: '网络连接失败，请检查网络后重试。', retryable: true })
    return
  }

  if (!res.ok) {
    let detail = `请求失败（${res.status}）`
    try { const j = await res.json() as { detail?: string }; if (j.detail) detail = j.detail } catch {}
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

  function processChunk(chunk: string) {
    // Split on blank-line frame boundaries
    const frames = (buf + chunk).split(/\n\n/)
    buf = frames.pop() ?? ''
    for (const frame of frames) {
      if (!frame.trim()) continue
      let eventType = ''
      let dataLine = ''
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) eventType = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLine = line.slice(5).trim()
      }
      if (!dataLine) continue
      let payload: Record<string, unknown>
      try { payload = JSON.parse(dataLine) } catch { continue }
      const type = (payload.type as string) || eventType
      if (type === 'status')  handlers.onStatus?.(payload as unknown as SSEStatusEvent)
      else if (type === 'delta')  handlers.onDelta(payload as unknown as SSEDeltaEvent)
      else if (type === 'trace')  handlers.onTrace?.(payload as unknown as SSETraceEvent)
      else if (type === 'done')   handlers.onDone(payload as unknown as SSEDoneEvent)
      else if (type === 'error')  handlers.onError(payload as unknown as SSEErrorEvent)
      // unknown events are silently ignored per contract
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      processChunk(decoder.decode(value, { stream: true }))
    }
    // flush remaining buffer
    if (buf.trim()) processChunk('\n\n')
  } catch (err) {
    if ((err as Error).name === 'AbortError') return
    handlers.onError({ type: 'error', message: '生成中断，已显示的内容保留，可以直接重试。', code: 'llm_stream_interrupted', retryable: true })
  } finally {
    reader.releaseLock()
  }
}
