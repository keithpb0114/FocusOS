import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DEEPSEEK_PROXY_URL,
  HttpAdapterError,
  TauriHttpAdapter,
  ViteProxyHttpAdapter,
  normalizeDeepSeekProxyUrl,
} from '../../src/adapters';

describe('adapters/http/ViteProxyHttpAdapter & TauriHttpAdapter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('normalizeDeepSeekProxyUrl 正确规范化空串、代理路径与官方域名，且不误改相似前缀域名', () => {
    expect(normalizeDeepSeekProxyUrl('')).toBe(DEFAULT_DEEPSEEK_PROXY_URL);
    expect(normalizeDeepSeekProxyUrl('/api/deepseek/chat/completions')).toBe(
      '/api/deepseek/chat/completions',
    );
    expect(normalizeDeepSeekProxyUrl('https://api.deepseek.com')).toBe('/api/deepseek');
    expect(normalizeDeepSeekProxyUrl('https://api.deepseek.com/chat/completions')).toBe(
      '/api/deepseek/chat/completions',
    );
    expect(normalizeDeepSeekProxyUrl('https://api.deepseek.com/v1/models')).toBe(
      '/api/deepseek/v1/models',
    );
    expect(normalizeDeepSeekProxyUrl('https://api.deepseek.com?stream=true')).toBe(
      '/api/deepseek?stream=true',
    );
    expect(normalizeDeepSeekProxyUrl('https://api.deepseek.com#frag')).toBe('/api/deepseek#frag');
    expect(normalizeDeepSeekProxyUrl('https://api.deepseek.com.evil.com/v1')).toBe(
      'https://api.deepseek.com.evil.com/v1',
    );
  });

  it('显式传入任意大小写 content-type 时完全覆盖默认值且仅保留单个 content-type 键', async () => {
    let capturedHeaders: Record<string, string> | undefined;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      capturedHeaders = init?.headers as Record<string, string>;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const adapter = new ViteProxyHttpAdapter({ fetchImpl: fetchMock });

    await adapter.postJson(
      '/api/deepseek/chat/completions',
      { ping: 1 },
      {
        'content-type': 'application/json; charset=utf-8',
        Authorization: 'Bearer sk-case',
      },
    );

    expect(capturedHeaders).toBeDefined();
    const ctKeys = Object.keys(capturedHeaders!).filter((k) => k.toLowerCase() === 'content-type');
    expect(ctKeys).toEqual(['content-type']);
    expect(new Headers(capturedHeaders).get('content-type')).toBe(
      'application/json; charset=utf-8',
    );
    expect(new Headers(capturedHeaders).get('authorization')).toBe('Bearer sk-case');

    // 若调用方自身传入多个大小写变体，亦只保留最后一个且不拼接重复头
    await adapter.postJson(
      '/api/deepseek/chat/completions',
      { ping: 2 },
      {
        'Content-Type': 'text/plain',
        'content-type': 'application/json; charset=utf-8',
      },
    );
    const dedupCtKeys = Object.keys(capturedHeaders!).filter(
      (k) => k.toLowerCase() === 'content-type',
    );
    expect(dedupCtKeys).toEqual(['content-type']);
    expect(new Headers(capturedHeaders).get('content-type')).toBe(
      'application/json; charset=utf-8',
    );
  });

  it('正确发送 POST、JSON 请求头与 Authorization，并解析 2xx JSON', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, answer: 42 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const adapter = new ViteProxyHttpAdapter();
    const res = await adapter.postJson<{ hello: string }, { ok: boolean; answer: number }>(
      'https://api.deepseek.com/chat/completions',
      { hello: 'world' },
      { Authorization: 'Bearer sk-secret' },
    );

    expect(res).toEqual({ ok: true, answer: 42 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0]!;
    expect(calledUrl).toBe('/api/deepseek/chat/completions');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer sk-secret',
    });
    expect(init?.body).toBe(JSON.stringify({ hello: 'world' }));
  });

  it('请求前已 aborted 的 AbortSignal 直接抛 ABORTED 且不发起 fetch', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const adapter = new ViteProxyHttpAdapter({ fetchImpl: fetchMock });
    const controller = new AbortController();
    controller.abort();

    await expect(
      adapter.postJson('/api/deepseek/chat/completions', {}, undefined, controller.signal),
    ).rejects.toMatchObject({
      name: 'HttpAdapterError',
      code: 'ABORTED',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('请求过程中触发 AbortError 映射为 ABORTED', async () => {
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(abortErr);
    const adapter = new ViteProxyHttpAdapter({ fetchImpl: fetchMock });

    await expect(adapter.postJson('', {})).rejects.toMatchObject({
      name: 'HttpAdapterError',
      code: 'ABORTED',
    });
  });

  it('response.text() 读取阶段触发 AbortError 映射为 ABORTED', async () => {
    const abortErr = new Error('Body stream aborted');
    abortErr.name = 'AbortError';
    const fakeResponse = {
      ok: true,
      status: 200,
      text: vi.fn<() => Promise<string>>().mockRejectedValue(abortErr),
    } as unknown as Response;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(fakeResponse);
    const adapter = new ViteProxyHttpAdapter({ fetchImpl: fetchMock });

    await expect(adapter.postJson('', {})).rejects.toMatchObject({
      name: 'HttpAdapterError',
      code: 'ABORTED',
    });
  });

  it('HTTP 4xx/5xx 映射为 HTTP_ERROR 并保留 status 与 responseBody', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('{"error":"unauthorized"}', { status: 401 }));
    const adapter = new ViteProxyHttpAdapter({ fetchImpl: fetchMock });

    try {
      await adapter.postJson('', {});
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpAdapterError);
      expect(err).toMatchObject({
        code: 'HTTP_ERROR',
        status: 401,
        responseBody: '{"error":"unauthorized"}',
      });
    }
  });

  it('fetch 网络异常映射为 NETWORK_ERROR', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    const adapter = new ViteProxyHttpAdapter({ fetchImpl: fetchMock });

    await expect(adapter.postJson('', {})).rejects.toMatchObject({
      name: 'HttpAdapterError',
      code: 'NETWORK_ERROR',
    });
  });

  it('HTTP 200 返回非 JSON（如 HTML）映射为 HTTP_ERROR', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('<html>bad gateway</html>', { status: 200 }));
    const adapter = new ViteProxyHttpAdapter({ fetchImpl: fetchMock });

    await expect(adapter.postJson('', {})).rejects.toMatchObject({
      name: 'HttpAdapterError',
      code: 'HTTP_ERROR',
      status: 200,
      responseBody: '<html>bad gateway</html>',
    });
  });

  it('TauriHttpAdapter 抛出未接通提示错误', async () => {
    const tauriHttp = new TauriHttpAdapter();
    await expect(tauriHttp.postJson('/api/deepseek/chat/completions', {})).rejects.toThrow(
      /TauriHttpAdapter 尚未接通 Tauri 2 运行时/,
    );
  });
});
