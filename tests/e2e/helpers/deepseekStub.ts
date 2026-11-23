import { vi } from 'vitest';

export interface RecordedDeepSeekRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: {
    model?: string;
    response_format?: { type?: string };
    messages?: Array<{ role: string; content: string }>;
  };
  aborted: boolean;
}

export type DeepSeekStubHandler = (
  req: RecordedDeepSeekRequest,
  callIndex: number,
  signal?: AbortSignal,
) => Response | Promise<Response>;

export interface DeepSeekStubResponseConfig {
  status?: number;
  json?: unknown;
  rawText?: string;
  networkError?: string;
  delayMs?: number;
}

export const BANNED_ABSTRACT_VERBS: readonly string[] = [
  '思考',
  '研究',
  '学习',
  '了解',
  '优化',
  '完善',
  '理清思路',
  '做好准备',
] as const;

function normalizeHeaders(rawHeaders?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  if (!rawHeaders) {
    return result;
  }

  if (rawHeaders instanceof Headers) {
    rawHeaders.forEach((value, key) => {
      result[key.toLowerCase()] = value;
    });
    return result;
  }

  if (Array.isArray(rawHeaders)) {
    for (const [key, value] of rawHeaders) {
      result[key.toLowerCase()] = value;
    }
    return result;
  }

  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value !== undefined) {
      result[key.toLowerCase()] = String(value);
    }
  }
  return result;
}

function createAbortError(): Error {
  return Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
}

async function waitWithAbort(delayMs: number, signal?: AbortSignal, onAbort?: () => void): Promise<void> {
  if (signal?.aborted) {
    onAbort?.();
    throw createAbortError();
  }
  if (delayMs <= 0) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', handleAbort);
      }
      resolve();
    }, delayMs);

    const handleAbort = () => {
      clearTimeout(timer);
      onAbort?.();
      reject(createAbortError());
    };

    if (signal) {
      signal.addEventListener('abort', handleAbort, { once: true });
    }
  });
}

export function createDeepSeekFetchStub(
  handlers: Array<DeepSeekStubHandler | DeepSeekStubResponseConfig>,
): {
  fetchMock: ReturnType<typeof vi.fn>;
  requests: RecordedDeepSeekRequest[];
  reset: () => void;
} {
  const requests: RecordedDeepSeekRequest[] = [];
  let nextIndex = 0;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();

    if (!url.includes('/api/deepseek/chat/completions') || method !== 'POST') {
      throw new Error(`Unexpected network request intercepted: ${method} ${url}`);
    }

    const headers = normalizeHeaders(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);

    let rawBody = '';
    if (typeof init?.body === 'string') {
      rawBody = init.body;
    } else if (input instanceof Request) {
      rawBody = await input.clone().text();
    }

    let parsedBody: RecordedDeepSeekRequest['body'] = {};
    if (rawBody.trim().length > 0) {
      try {
        parsedBody = JSON.parse(rawBody) as RecordedDeepSeekRequest['body'];
      } catch {
        parsedBody = {};
      }
    }

    const recorded: RecordedDeepSeekRequest = {
      url,
      method,
      headers,
      body: parsedBody,
      aborted: Boolean(signal?.aborted),
    };
    requests.push(recorded);

    const callIndex = nextIndex;
    nextIndex += 1;

    if (signal?.aborted) {
      recorded.aborted = true;
      throw createAbortError();
    }

    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          recorded.aborted = true;
        },
        { once: true },
      );
    }

    const entry = handlers[callIndex];
    if (!entry) {
      throw new Error(`Unexpected DeepSeek request #${callIndex + 1}: no stub handler configured`);
    }

    if (typeof entry === 'function') {
      return await entry(recorded, callIndex, signal);
    }

    if (entry.delayMs && entry.delayMs > 0) {
      await waitWithAbort(entry.delayMs, signal, () => {
        recorded.aborted = true;
      });
    } else if (signal?.aborted) {
      recorded.aborted = true;
      throw createAbortError();
    }

    if (entry.networkError) {
      throw new TypeError(entry.networkError);
    }

    const status = entry.status ?? 200;
    if (entry.rawText !== undefined) {
      return new Response(entry.rawText, {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const payload =
      entry.json !== undefined
        ? entry.json
        : status >= 400
          ? { error: { message: `HTTP ${status} error` } }
          : {};

    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  vi.stubGlobal('fetch', fetchMock);

  return {
    fetchMock,
    requests,
    reset: () => {
      requests.length = 0;
      nextIndex = 0;
      fetchMock.mockClear();
    },
  };
}

export function wrapDeepSeekFrame(
  frame: Record<string, unknown>,
): { choices: Array<{ message: { content: string } }> } {
  return {
    choices: [
      {
        message: {
          content: JSON.stringify(frame),
        },
      },
    ],
  };
}

export function makeQuestionFrame(opts: {
  empathy?: string;
  text: string;
  options?: string[];
  allowSkip?: boolean;
}): Record<string, unknown> {
  return {
    frame_type: 'question',
    empathy_line: opts.empathy ?? '',
    question: {
      text: opts.text,
      quick_options: opts.options ?? ['先从核心部分入手', '还没想好，你帮我定个默认'],
      allow_skip_to_draft: opts.allowSkip ?? true,
    },
  };
}

export function makeSkeletonFrame(opts?: {
  goalTitle?: string;
  stages?: Array<{
    temp_id: string;
    title: string;
    done_signal: string;
    recommended_first?: boolean;
  }>;
}): Record<string, unknown> {
  return {
    frame_type: 'skeleton_card',
    empathy_line: '',
    skeleton_card: {
      goal_title: opts?.goalTitle ?? '完成课程项目初稿',
      stages: opts?.stages ?? [
        {
          temp_id: 's1',
          title: '确定大纲与核心结构',
          done_signal: '文档中列出完整三级目录',
          recommended_first: true,
        },
        {
          temp_id: 's2',
          title: '撰写主体内容初稿',
          done_signal: '核心章节文字全部落盘',
          recommended_first: false,
        },
        {
          temp_id: 's3',
          title: '通读核对格式与细节',
          done_signal: '完成引用与排版检查',
          recommended_first: false,
        },
      ],
    },
  };
}

export function makeActionFrame(opts?: {
  targetStageId?: string | null;
  summary?: string;
  tasks?: Array<{
    temp_id: string;
    title: string;
    is_primary?: boolean;
    micro_steps?: Array<{ title: string; est_minutes: number }>;
  }>;
}): Record<string, unknown> {
  return {
    frame_type: 'action_card',
    empathy_line: '',
    action_card: {
      target_stage_id: opts?.targetStageId ?? null,
      tasks: opts?.tasks ?? [
        {
          temp_id: 't1',
          title: '搭出文档三级目录',
          is_primary: true,
          micro_steps: [
            { title: '新建空白文档并写下主标题', est_minutes: 5 },
            { title: '列出三个一级章节标题并保存', est_minutes: 10 },
          ],
        },
      ],
      initial_background_summary:
        opts?.summary ?? '当前以低压力迈出第一步为主，先搭出最小可交付骨架。',
    },
  };
}
