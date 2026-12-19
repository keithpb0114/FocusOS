import { fetch as desktopFetch } from '@tauri-apps/plugin-http'

export interface HttpAdapter {
  post(key: string, body: unknown, signal?: AbortSignal): Promise<unknown>
}
function request(key: string, body: unknown) {
  return {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }
}
export class HttpError extends Error {
  constructor(
    readonly code: 'vision_unsupported' | 'rate_limited' | 'http_status',
    readonly status: number,
  ) {
    super(
      code === 'vision_unsupported'
        ? '当前模型无法读取图片，请改用文字说明'
        : code === 'rate_limited'
          ? '请求频繁，请稍后重试'
          : status === 0
            ? '网络未连接（offline）'
            : 'DeepSeek HTTP ' + status,
    )
  }
}
async function decode(response: Response) {
  if (!response.ok) {
    if (response.status === 429) throw new HttpError('rate_limited', 429)
    if ([400, 415, 422].includes(response.status)) {
      const detail = await response.text().catch(() => '')
      if (/image_url|vision|multimodal|image input|不支持图片/i.test(detail))
        throw new HttpError('vision_unsupported', response.status)
    }
    throw new HttpError('http_status', response.status)
  }
  try {
    return await response.json()
  } catch {
    throw new HttpError('http_status', response.status)
  }
}
async function withTimeout(send: (signal: AbortSignal) => Promise<Response>, external?: AbortSignal) {
  const timeout = new AbortController()
  const signal = external ? AbortSignal.any([external, timeout.signal]) : timeout.signal
  const timer = setTimeout(() => timeout.abort(new Error('AI 请求超时，请稍后重试')), 45_000)
  let rejectAbort: () => void
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = () => reject(signal.reason)
    signal.addEventListener('abort', rejectAbort, { once: true })
  })
  try {
    signal.throwIfAborted()
    return await Promise.race([send(signal).then(decode), aborted])
  } catch (error) {
    if (signal.aborted) throw signal.reason
    if (error instanceof HttpError) throw error
    throw new HttpError('http_status', 0)
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', rejectAbort!)
  }
}

export class TauriHttpAdapter implements HttpAdapter {
  post(key: string, body: unknown, signal?: AbortSignal) {
    return withTimeout(
      (signal) =>
        desktopFetch('https://api.deepseek.com/v1/chat/completions', {
          ...request(key, body),
          signal,
          maxRedirections: 0,
        }),
      signal,
    )
  }
}
export class ViteProxyHttpAdapter implements HttpAdapter {
  post(key: string, body: unknown, signal?: AbortSignal) {
    return withTimeout(
      (signal) =>
        fetch('/api/deepseek/v1/chat/completions', {
          ...request(key, body),
          signal,
          redirect: 'error',
        }),
      signal,
    )
  }
}
