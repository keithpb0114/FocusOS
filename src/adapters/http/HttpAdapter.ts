export type HttpErrorCode = 'NETWORK_ERROR' | 'ABORTED' | 'HTTP_ERROR';

export interface HttpAdapterErrorOptions {
  code: HttpErrorCode;
  message: string;
  status?: number;
  responseBody?: string;
  cause?: unknown;
}

export class HttpAdapterError extends Error {
  public readonly code: HttpErrorCode;
  public readonly status?: number;
  public readonly responseBody?: string;
  public override readonly cause?: unknown;

  constructor(options: HttpAdapterErrorOptions) {
    super(options.message);
    this.name = 'HttpAdapterError';
    this.code = options.code;
    this.status = options.status;
    this.responseBody = options.responseBody;
    this.cause = options.cause;
  }
}

export interface HttpAdapter {
  postJson<TReq, TRes>(
    url: string,
    body: TReq,
    headers?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<TRes>;
}
