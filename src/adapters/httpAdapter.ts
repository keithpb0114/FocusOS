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
async function decode(response: Response) {
  if (!response.ok) throw new Error('DeepSeek HTTP ' + response.status)
  return response.json()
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
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', rejectAbort!)
  }
}

export class TauriHttpAdapter implements HttpAdapter {
  post(key: string, body: unknown, signal?: AbortSignal) {
    return withTimeout((signal) => desktopFetch('https://api.deepseek.com/v1/chat/completions', {
      ...request(key, body),
      signal,
      maxRedirections: 0,
    }), signal)
  }
}
export class ViteProxyHttpAdapter implements HttpAdapter {
  post(key: string, body: unknown, signal?: AbortSignal) {
    return withTimeout((signal) => fetch('/api/deepseek/v1/chat/completions', {
      ...request(key, body),
      signal,
      redirect: 'error',
    }), signal)
  }
}
