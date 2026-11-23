import type { HttpAdapter } from './HttpAdapter';

export class TauriHttpAdapter implements HttpAdapter {
  async postJson<TReq, TRes>(
    _url: string,
    _body: TReq,
    _headers?: Record<string, string>,
    _signal?: AbortSignal,
  ): Promise<TRes> {
    throw new Error(
      'TauriHttpAdapter 尚未接通 Tauri 2 运行时（Slice 1 预留 Stub，请在浏览器开发态使用 ViteProxyHttpAdapter）',
    );
  }
}
