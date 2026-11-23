import {
  HttpAdapterError,
  type HttpAdapter,
  type HttpErrorCode,
} from '../../adapters/http/HttpAdapter';
import { buildRepairPromptMessages, type ChatMessage } from '../prompts/w1Prompts';
import type { WorkflowFrame } from '../schemas/frames';
import {
  type FrameValidationIssue,
  type FrameValidationOptions,
  validateWorkflowFrame,
} from '../validators/frameValidator';

export const DEFAULT_DEEPSEEK_ENDPOINT = '/api/deepseek/chat/completions';
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-chat';
export const DEFAULT_DEEPSEEK_TEMPERATURE = 0.4;

export type DeepSeekClientErrorCode =
  | 'DISCLOSURE_REQUIRED'
  | 'API_KEY_MISSING'
  | HttpErrorCode
  | 'REPAIR_EXHAUSTED';

export interface DeepSeekClientErrorOptions {
  code: DeepSeekClientErrorCode;
  userMessage: string;
  message?: string;
  status?: number;
  retryable?: boolean;
  validationErrors?: FrameValidationIssue[];
  cause?: unknown;
}

export class DeepSeekClientError extends Error {
  public readonly code: DeepSeekClientErrorCode;
  public readonly userMessage: string;
  public readonly status?: number;
  public readonly retryable: boolean;
  public readonly validationErrors?: FrameValidationIssue[];
  public override readonly cause?: unknown;

  constructor(options: DeepSeekClientErrorOptions) {
    super(options.message ?? options.userMessage);
    this.name = 'DeepSeekClientError';
    this.code = options.code;
    this.userMessage = options.userMessage;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
    this.validationErrors = options.validationErrors;
    this.cause = options.cause;
  }
}

export interface DeepSeekDebugAttemptLog {
  attempt: 1 | 2;
  isRepair: boolean;
  requestMessages: ChatMessage[];
  rawResponseContent: string;
  validationOk: boolean;
  validationErrors: string[];
  durationMs: number;
}

export interface DeepSeekDebugLogEntry {
  id: string;
  timestamp: string;
  model: string;
  endpoint: string;
  outcome: 'ok' | 'repaired' | 'error';
  totalAttempts: number;
  totalDurationMs: number;
  frameType: string | null;
  errorCode?: string;
  errorMessage?: string;
  attempts: DeepSeekDebugAttemptLog[];
}

export interface DeepSeekClientDeps {
  http: HttpAdapter;
  getApiKey: () => string | null | undefined;
  isDisclosureAccepted: () => boolean;
  onDebugLog?: (entry: DeepSeekDebugLogEntry) => void;
  endpoint?: string;
  model?: string;
  temperature?: number;
}

export interface DeepSeekFrameRequest {
  messages: ChatMessage[];
  validationOptions?: FrameValidationOptions;
  endpoint?: string;
  model?: string;
  temperature?: number;
}

export interface DeepSeekFrameResponse {
  frame: WorkflowFrame;
  repaired: boolean;
  attempts: number;
  rawContent: string;
}

interface DeepSeekChatCompletionRequestBody {
  model: string;
  messages: ChatMessage[];
  response_format: { type: 'json_object' };
  temperature: number;
  stream: false;
}

interface DeepSeekChatCompletionResponseBody {
  choices?: Array<{
    message?: {
      content?: unknown;
    };
  }>;
}

function mapHttpAdapterError(err: HttpAdapterError): DeepSeekClientError {
  if (err.code === 'ABORTED') {
    return new DeepSeekClientError({
      code: 'ABORTED',
      userMessage: '已取消本次 AI 梳理，你输入的内容都还在，随时可以修改或直接生成草案。',
      message: err.message,
      retryable: true,
      cause: err,
    });
  }

  if (err.code === 'NETWORK_ERROR') {
    return new DeepSeekClientError({
      code: 'NETWORK_ERROR',
      userMessage:
        '当前网络连接不太稳定，暂时连不上 AI 服务。你已输入的内容已保留，可检查网络后重试，离线查看与计时功能均可正常使用。',
      message: err.message,
      retryable: true,
      cause: err,
    });
  }

  const status = err.status;
  if (status === 401 || status === 403) {
    return new DeepSeekClientError({
      code: 'HTTP_ERROR',
      status,
      userMessage: `DeepSeek API Key 无效或权限不足（状态码 ${status}），请到设置页核对后再试。`,
      message: err.message,
      retryable: false,
      cause: err,
    });
  }

  if (status === 429) {
    return new DeepSeekClientError({
      code: 'HTTP_ERROR',
      status,
      userMessage: 'DeepSeek 接口当前请求较频繁或额度不足（状态码 429），请稍后再试。',
      message: err.message,
      retryable: true,
      cause: err,
    });
  }

  if (status !== undefined && status >= 500) {
    return new DeepSeekClientError({
      code: 'HTTP_ERROR',
      status,
      userMessage: `DeepSeek 服务暂时有些繁忙或异常（状态码 ${status}），已保留你的输入，请稍后重试。`,
      message: err.message,
      retryable: true,
      cause: err,
    });
  }

  if (status === 200) {
    return new DeepSeekClientError({
      code: 'HTTP_ERROR',
      status,
      userMessage: 'AI 接口返回了异常格式响应，已保留你的输入，请稍后重试。',
      message: err.message,
      retryable: true,
      cause: err,
    });
  }

  return new DeepSeekClientError({
    code: 'HTTP_ERROR',
    status,
    userMessage: `AI 接口请求异常${status !== undefined ? `（状态码 ${status}）` : ''}，已保留你的输入，请稍后重试。`,
    message: err.message,
    retryable: true,
    cause: err,
  });
}

function assertPreflightGuards(
  deps: DeepSeekClientDeps,
  signal?: AbortSignal,
): string {
  if (!deps.isDisclosureAccepted()) {
    throw new DeepSeekClientError({
      code: 'DISCLOSURE_REQUIRED',
      userMessage: '请先阅读并确认联网使用说明，再由 AI 协助梳理（你的输入已保留）。',
      retryable: false,
    });
  }

  const trimmedKey = deps.getApiKey()?.trim() ?? '';
  if (trimmedKey.length === 0) {
    throw new DeepSeekClientError({
      code: 'API_KEY_MISSING',
      userMessage: '尚未填写 DeepSeek API Key，请先前往设置页配置后再试（你的输入已保留）。',
      retryable: false,
    });
  }

  if (signal?.aborted) {
    throw new DeepSeekClientError({
      code: 'ABORTED',
      userMessage: '已取消本次 AI 梳理，你输入的内容都还在，随时可以修改或直接生成草案。',
      retryable: true,
      cause: signal.reason,
    });
  }

  return trimmedKey;
}

type ParseAndValidateAttemptResult =
  | { ok: true; frame: WorkflowFrame; rawContent: string }
  | {
      ok: false;
      rawContent: string;
      errorMessages: string[];
      validationErrors: FrameValidationIssue[];
    };

function parseAndValidateResponse(
  response: DeepSeekChatCompletionResponseBody,
  validationOptions?: FrameValidationOptions,
): ParseAndValidateAttemptResult {
  const rawContentValue = response?.choices?.[0]?.message?.content;
  if (typeof rawContentValue !== 'string' || rawContentValue.trim().length === 0) {
    return {
      ok: false,
      rawContent: typeof rawContentValue === 'string' ? rawContentValue : '',
      errorMessages: ['响应缺少有效的 choices[0].message.content 字符串内容。'],
      validationErrors: [
        {
          path: 'choices[0].message.content',
          code: 'MISSING_MESSAGE_CONTENT',
          message: '响应缺少有效的 choices[0].message.content 字符串内容。',
        },
      ],
    };
  }

  const rawContent = rawContentValue.trim();
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawContent);
  } catch (err) {
    const parseMsg = err instanceof Error ? err.message : '无法解析为 JSON';
    return {
      ok: false,
      rawContent,
      errorMessages: [`返回内容不是合法的 JSON 对象：${parseMsg}`],
      validationErrors: [
        {
          path: '(root)',
          code: 'INVALID_JSON',
          message: `返回内容不是合法的 JSON 对象：${parseMsg}`,
        },
      ],
    };
  }

  const validation = validateWorkflowFrame(parsedJson, validationOptions);
  if (!validation.ok) {
    return {
      ok: false,
      rawContent,
      errorMessages: validation.errorMessages,
      validationErrors: validation.errors,
    };
  }

  return {
    ok: true,
    frame: validation.frame,
    rawContent,
  };
}

async function sendCompletionRequest(
  deps: DeepSeekClientDeps,
  messages: ChatMessage[],
  request: DeepSeekFrameRequest,
  signal?: AbortSignal,
): Promise<DeepSeekChatCompletionResponseBody> {
  const apiKey = assertPreflightGuards(deps, signal);

  const endpoint = request.endpoint ?? deps.endpoint ?? DEFAULT_DEEPSEEK_ENDPOINT;
  const model = request.model ?? deps.model ?? DEFAULT_DEEPSEEK_MODEL;
  const temperature = request.temperature ?? deps.temperature ?? DEFAULT_DEEPSEEK_TEMPERATURE;

  const body: DeepSeekChatCompletionRequestBody = {
    model,
    messages,
    response_format: { type: 'json_object' },
    temperature,
    stream: false,
  };

  try {
    const response = await deps.http.postJson<
      DeepSeekChatCompletionRequestBody,
      DeepSeekChatCompletionResponseBody
    >(
      endpoint,
      body,
      {
        Authorization: `Bearer ${apiKey}`,
      },
      signal,
    );
    if (signal?.aborted) {
      throw new DeepSeekClientError({
        code: 'ABORTED',
        userMessage: '已取消本次 AI 梳理，你输入的内容都还在，随时可以修改或直接生成草案。',
        retryable: true,
        cause: signal.reason,
      });
    }
    return response;
  } catch (err) {
    if (err instanceof DeepSeekClientError) {
      throw err;
    }
    if (err instanceof HttpAdapterError) {
      throw mapHttpAdapterError(err);
    }
    if (signal?.aborted) {
      throw new DeepSeekClientError({
        code: 'ABORTED',
        userMessage: '已取消本次 AI 梳理，你输入的内容都还在，随时可以修改或直接生成草案。',
        retryable: true,
        cause: err,
      });
    }
    throw new DeepSeekClientError({
      code: 'NETWORK_ERROR',
      userMessage:
        '当前网络连接不太稳定，暂时连不上 AI 服务。你已输入的内容已保留，可检查网络后重试，离线查看与计时功能均可正常使用。',
      message: err instanceof Error ? err.message : '未知网络异常',
      retryable: true,
      cause: err,
    });
  }
}

/**
 * 调用 DeepSeek Chat Completions（json_object 模式）：
 * 1. 前置硬拦截未披露与缺 Key（0 网络请求）；
 * 2. 网络/HTTP/Abort 异常直接抛出，不静默重试；
 * 3. 内容缺字段 / JSON 解析 / Zod / 4 维质检违规时，最多执行 1 次静默修复重试（总调用 <= 2）。
 */
function emitDebugLogSafely(deps: DeepSeekClientDeps, entry: DeepSeekDebugLogEntry): void {
  if (typeof deps.onDebugLog !== 'function') {
    return;
  }
  try {
    deps.onDebugLog(entry);
  } catch {
    // 调试日志回调异常绝不影响主干业务流程
  }
}

export async function callDeepSeekFrame(
  deps: DeepSeekClientDeps,
  request: DeepSeekFrameRequest,
  signal?: AbortSignal,
): Promise<DeepSeekFrameResponse> {
  const callStartedMs = Date.now();
  const callTimestamp = new Date(callStartedMs).toISOString();
  const logId = `w1log_${callStartedMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const endpoint = request.endpoint ?? deps.endpoint ?? DEFAULT_DEEPSEEK_ENDPOINT;
  const model = request.model ?? deps.model ?? DEFAULT_DEEPSEEK_MODEL;
  const attemptLogs: DeepSeekDebugAttemptLog[] = [];

  try {
    const attempt1StartMs = Date.now();
    const firstResponse = await sendCompletionRequest(
      deps,
      request.messages,
      request,
      signal,
    );
    const attempt1DurationMs = Math.max(0, Date.now() - attempt1StartMs);
    const firstResult = parseAndValidateResponse(firstResponse, request.validationOptions);

    attemptLogs.push({
      attempt: 1,
      isRepair: false,
      requestMessages: request.messages,
      rawResponseContent: firstResult.rawContent,
      validationOk: firstResult.ok,
      validationErrors: firstResult.ok ? [] : firstResult.errorMessages,
      durationMs: attempt1DurationMs,
    });

    if (firstResult.ok) {
      emitDebugLogSafely(deps, {
        id: logId,
        timestamp: callTimestamp,
        model,
        endpoint,
        outcome: 'ok',
        totalAttempts: 1,
        totalDurationMs: Math.max(0, Date.now() - callStartedMs),
        frameType: firstResult.frame.frame_type,
        attempts: attemptLogs,
      });

      return {
        frame: firstResult.frame,
        repaired: false,
        attempts: 1,
        rawContent: firstResult.rawContent,
      };
    }

    if (signal?.aborted) {
      throw new DeepSeekClientError({
        code: 'ABORTED',
        userMessage: '已取消本次 AI 梳理，你输入的内容都还在，随时可以修改或直接生成草案。',
        retryable: true,
        cause: signal.reason,
      });
    }

    const repairMessages = buildRepairPromptMessages(
      request.messages,
      firstResult.rawContent,
      firstResult.errorMessages,
    );

    const attempt2StartMs = Date.now();
    const secondResponse = await sendCompletionRequest(
      deps,
      repairMessages,
      request,
      signal,
    );
    const attempt2DurationMs = Math.max(0, Date.now() - attempt2StartMs);
    const secondResult = parseAndValidateResponse(secondResponse, request.validationOptions);

    attemptLogs.push({
      attempt: 2,
      isRepair: true,
      requestMessages: repairMessages,
      rawResponseContent: secondResult.rawContent,
      validationOk: secondResult.ok,
      validationErrors: secondResult.ok ? [] : secondResult.errorMessages,
      durationMs: attempt2DurationMs,
    });

    if (secondResult.ok) {
      emitDebugLogSafely(deps, {
        id: logId,
        timestamp: callTimestamp,
        model,
        endpoint,
        outcome: 'repaired',
        totalAttempts: 2,
        totalDurationMs: Math.max(0, Date.now() - callStartedMs),
        frameType: secondResult.frame.frame_type,
        attempts: attemptLogs,
      });

      return {
        frame: secondResult.frame,
        repaired: true,
        attempts: 2,
        rawContent: secondResult.rawContent,
      };
    }

    throw new DeepSeekClientError({
      code: 'REPAIR_EXHAUSTED',
      userMessage:
        'AI 这次给出的方案格式或步骤还不够具体，自动整理一次后仍未通过校验。你的输入已保留，可以点击重试或换个说法再试。',
      message: `静默修复重试 1 次后仍未通过校验：${secondResult.errorMessages.join('；')}`,
      retryable: true,
      validationErrors: secondResult.validationErrors,
    });
  } catch (err) {
    if (attemptLogs.length > 0 || (err instanceof DeepSeekClientError && err.code !== 'DISCLOSURE_REQUIRED')) {
      const errCode = err instanceof DeepSeekClientError ? err.code : 'UNKNOWN_ERROR';
      const errMsg = err instanceof Error ? err.message : String(err);
      emitDebugLogSafely(deps, {
        id: logId,
        timestamp: callTimestamp,
        model,
        endpoint,
        outcome: 'error',
        totalAttempts: attemptLogs.length,
        totalDurationMs: Math.max(0, Date.now() - callStartedMs),
        frameType: null,
        errorCode: errCode,
        errorMessage: errMsg,
        attempts: attemptLogs,
      });
    }
    throw err;
  }
}
