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
export class TauriHttpAdapter implements HttpAdapter {
  post(key: string, body: unknown, signal?: AbortSignal) {
    return desktopFetch('https://api.deepseek.com/v1/chat/completions', {
      ...request(key, body),
      signal,
      maxRedirections: 0,
    }).then(decode)
  }
}
export class ViteProxyHttpAdapter implements HttpAdapter {
  post(key: string, body: unknown, signal?: AbortSignal) {
    return fetch('/api/deepseek/v1/chat/completions', {
      ...request(key, body),
      signal,
      redirect: 'error',
    }).then(decode)
  }
}
