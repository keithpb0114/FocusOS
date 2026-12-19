import { afterEach, expect, it, vi } from 'vitest'
import { ViteProxyHttpAdapter } from './httpAdapter'
afterEach(() => vi.unstubAllGlobals())
it.each([
  [400, 'image_url unsupported', 'vision_unsupported'],
  [429, 'rate', 'rate_limited'],
  [500, 'failure', 'http_status'],
  [200, 'invalid', 'http_status'],
] as const)('HTTP %i 仅返回结构化分类，不暴露响应正文', async (status, message, code) => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(message + ' sk-sensitive 私密内容', { status })),
  )
  const error = await new ViteProxyHttpAdapter().post('key', {}).catch((e) => e)
  expect(error).toMatchObject({ status, code })
  expect(String(error) + JSON.stringify(error)).not.toMatch(/sk-sensitive|私密内容/)
})
