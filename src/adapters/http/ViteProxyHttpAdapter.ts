import { HttpAdapterError, type HttpAdapter } from './HttpAdapter';

export const DEFAULT_DEEPSEEK_PROXY_URL = '/api/deepseek/chat/completions';

const DEEPSEEK_ORIGIN_PREFIX = 'https://api.deepseek.com';
const DEEPSEEK_ORIGIN_PATTERN = /^https:\/\/api\.deepseek\.com([/?#]|$)/;

export interface ViteProxyHttpAdapterOptions {
  fetchImpl?: typeof fetch;
}

export function normalizeDeepSeekProxyUrl(url: string): string {
  const trimmed = url.trim();
  if (trimmed === '') {
    return DEFAULT_DEEPSEEK_PROXY_URL;
  }
  if (DEEPSEEK_ORIGIN_PATTERN.test(trimmed)) {
    return `/api/deepseek${trimmed.slice(DEEPSEEK_ORIGIN_PREFIX.length)}`;
  }
  return trimmed;
}

function mergeRequestHeaders(headers?: Record<string, string>): Record<string, string> {
  const customHeaders: Record<string, string> = {};
  let contentTypeKey: string | undefined;

  if (headers) {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === 'content-type') {
        if (contentTypeKey !== undefined && contentTypeKey !== key) {
          delete customHeaders[contentTypeKey];
        }
        contentTypeKey = key;
      }
      customHeaders[key] = value;
    }
  }

  if (contentTypeKey === undefined) {
    return {
      'Content-Type': 'application/json',
      ...customHeaders,
    };
  }

  return customHeaders;
}

function isAbortLikeError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  return err instanceof Error && err.name === 'AbortError';
}

export class ViteProxyHttpAdapter implements HttpAdapter {
  private readonly fetchImpl?: typeof fetch;

  constructor(options?: ViteProxyHttpAdapterOptions) {
    this.fetchImpl = options?.fetchImpl;
  }

  async postJson<TReq, TRes>(
    url: string,
    body: TReq,
    headers?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<TRes> {
    if (signal?.aborted) {
      throw new HttpAdapterError({
        code: 'ABORTED',
        message: '请求已取消',
        cause: signal.reason,
      });
    }

    const fetchFn = this.fetchImpl ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      throw new HttpAdapterError({
        code: 'NETWORK_ERROR',
        message: '当前运行环境缺少可用的 fetch 实现',
      });
    }

    const targetUrl = normalizeDeepSeekProxyUrl(url);
    const mergedHeaders = mergeRequestHeaders(headers);

    let response: Response;
    try {
      response = await fetchFn(targetUrl, {
        method: 'POST',
        headers: mergedHeaders,
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (isAbortLikeError(err, signal)) {
        throw new HttpAdapterError({
          code: 'ABORTED',
          message: '请求已取消',
          cause: err,
        });
      }
      throw new HttpAdapterError({
        code: 'NETWORK_ERROR',
        message: err instanceof Error ? `网络请求失败：${err.message}` : '网络请求失败',
        cause: err,
      });
    }

    let rawText: string;
    try {
      rawText = await response.text();
    } catch (err) {
      if (isAbortLikeError(err, signal)) {
        throw new HttpAdapterError({
          code: 'ABORTED',
          message: '请求已取消',
          cause: err,
        });
      }
      throw new HttpAdapterError({
        code: 'NETWORK_ERROR',
        message: err instanceof Error ? `读取响应失败：${err.message}` : '读取响应失败',
        cause: err,
      });
    }

    if (!response.ok) {
      throw new HttpAdapterError({
        code: 'HTTP_ERROR',
        status: response.status,
        responseBody: rawText,
        message: `HTTP 请求失败（状态码 ${response.status}）`,
      });
    }

    try {
      return JSON.parse(rawText) as TRes;
    } catch (err) {
      throw new HttpAdapterError({
        code: 'HTTP_ERROR',
        status: response.status,
        responseBody: rawText,
        message: '服务端返回了非 JSON 响应',
        cause: err,
      });
    }
  }
}
