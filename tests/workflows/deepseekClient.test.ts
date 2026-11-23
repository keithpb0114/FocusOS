import { describe, expect, it } from 'vitest';
import {
  HttpAdapterError,
  type HttpAdapter,
} from '../../src/adapters/http/HttpAdapter';
import {
  callDeepSeekFrame,
  DeepSeekClientError,
  type DeepSeekClientDeps,
} from '../../src/workflows/llm';

interface RecordedCall {
  url: string;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

function createMockHttp(
  handlers: Array<
    (call: RecordedCall) => unknown | Promise<unknown>
  >,
): { http: HttpAdapter; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  let index = 0;

  const http: HttpAdapter = {
    async postJson<TReq, TRes>(
      url: string,
      body: TReq,
      headers?: Record<string, string>,
      signal?: AbortSignal,
    ): Promise<TRes> {
      const record: RecordedCall = {
        url,
        body: body as Record<string, unknown>,
        headers,
        signal,
      };
      calls.push(record);
      const handler = handlers[index];
      index += 1;
      if (!handler) {
        throw new Error(`Unexpected postJson call #${index}`);
      }
      return (await handler(record)) as TRes;
    },
  };

  return { http, calls };
}

function wrapContent(frame: unknown): { choices: Array<{ message: { content: string } }> } {
  return {
    choices: [{ message: { content: JSON.stringify(frame) } }],
  };
}

const VALID_QUESTION_FRAME = {
  frame_type: 'question',
  empathy_line: '先挑最轻的一块看。',
  question: {
    text: '这件事大概希望什么时候交出第一版？',
    quick_options: ['今天下班前', '本周五前', '还没想好，你帮我定个默认'],
    allow_skip_to_draft: true,
  },
};

describe('DeepSeekClient 披露守卫、Key 校验、AbortSignal 与 ≤1 次静默修复重试', () => {
  it('未确认联网透明披露时硬拦截为 DISCLOSURE_REQUIRED，发出 0 次 HTTP 请求', async () => {
    const { http, calls } = createMockHttp([]);
    const deps: DeepSeekClientDeps = {
      http,
      getApiKey: () => 'sk-valid-key',
      isDisclosureAccepted: () => false,
    };

    await expect(
      callDeepSeekFrame(deps, { messages: [{ role: 'user', content: '整理周报' }] }),
    ).rejects.toMatchObject({
      name: 'DeepSeekClientError',
      code: 'DISCLOSURE_REQUIRED',
    });
    expect(calls).toHaveLength(0);
  });

  it('缺少 Key 或纯空白 Key 时硬拦截为 API_KEY_MISSING，发出 0 次 HTTP 请求；合法 Key 自动 trim', async () => {
    const { http: emptyHttp, calls: emptyCalls } = createMockHttp([]);
    const missingDeps: DeepSeekClientDeps = {
      http: emptyHttp,
      getApiKey: () => '   ',
      isDisclosureAccepted: () => true,
    };

    await expect(
      callDeepSeekFrame(missingDeps, { messages: [{ role: 'user', content: '整理周报' }] }),
    ).rejects.toMatchObject({
      code: 'API_KEY_MISSING',
    });
    expect(emptyCalls).toHaveLength(0);

    const { http: validHttp, calls: validCalls } = createMockHttp([
      () => wrapContent(VALID_QUESTION_FRAME),
    ]);
    const validDeps: DeepSeekClientDeps = {
      http: validHttp,
      getApiKey: () => '  sk-trimmed-777  ',
      isDisclosureAccepted: () => true,
    };

    const result = await callDeepSeekFrame(validDeps, {
      messages: [{ role: 'user', content: '整理周报' }],
    });

    expect(result.repaired).toBe(false);
    expect(result.attempts).toBe(1);
    expect(validCalls).toHaveLength(1);
    expect(validCalls[0].url).toBe('/api/deepseek/chat/completions');
    expect(validCalls[0].headers?.Authorization).toBe('Bearer sk-trimmed-777');
    expect(validCalls[0].body.model).toBe('deepseek-chat');
    expect(validCalls[0].body.response_format).toEqual({ type: 'json_object' });
    expect(validCalls[0].body.stream).toBe(false);
  });

  it('畸形 JSON、Zod 校验失败或抽象动词违规时自动执行最多 1 次静默修复重试并成功恢复', async () => {
    const { http, calls } = createMockHttp([
      () => ({ choices: [{ message: { content: 'not-valid-json' } }] }),
      () => wrapContent(VALID_QUESTION_FRAME),
    ]);
    const deps: DeepSeekClientDeps = {
      http,
      getApiKey: () => 'sk-repair-ok',
      isDisclosureAccepted: () => true,
    };

    const res = await callDeepSeekFrame(deps, {
      messages: [{ role: 'user', content: '写方案' }],
    });
    expect(res.repaired).toBe(true);
    expect(res.attempts).toBe(2);
    expect(calls).toHaveLength(2);
    const secondMessages = calls[1].body.messages as Array<{ role: string; content: string }>;
    expect(secondMessages.at(-1)?.content).toContain('不是合法的 JSON');
  });

  it('第 2 次仍校验失败时抛出 REPAIR_EXHAUSTED，总调用次数严格等于 2，绝不发起第 3 次', async () => {
    const { http, calls } = createMockHttp([
      () =>
        wrapContent({
          frame_type: 'action_card',
          action_card: {
            target_stage_id: null,
            tasks: [
              {
                temp_id: 't1',
                title: '不合格方案1',
                is_primary: true,
                micro_steps: [
                  { title: '先思考一下整体结构', est_minutes: 10 },
                  { title: '打开编辑器写标题', est_minutes: 5 },
                ],
              },
            ],
            initial_background_summary: '摘要',
          },
        }),
      () =>
        wrapContent({
          frame_type: 'action_card',
          action_card: {
            target_stage_id: null,
            tasks: [
              {
                temp_id: 't1',
                title: '不合格方案2',
                is_primary: true,
                micro_steps: [
                  { title: '继续研究行业资料', est_minutes: 10 },
                  { title: '打开编辑器写标题', est_minutes: 5 },
                ],
              },
            ],
            initial_background_summary: '摘要',
          },
        }),
    ]);

    const deps: DeepSeekClientDeps = {
      http,
      getApiKey: () => 'sk-repair-fail',
      isDisclosureAccepted: () => true,
    };

    let capturedError: unknown;
    try {
      await callDeepSeekFrame(deps, {
        messages: [{ role: 'user', content: '整理年度方向' }],
      });
    } catch (err) {
      capturedError = err;
    }

    expect(capturedError).toBeInstanceOf(DeepSeekClientError);
    expect((capturedError as DeepSeekClientError).code).toBe('REPAIR_EXHAUSTED');
    expect(calls).toHaveLength(2);
  });

  it('网络异常、HTTP 401/429/500/200非JSON 与 AbortSignal 取消均不触发静默修复重试', async () => {
    const controller = new AbortController();
    controller.abort();
    const { http: abortedHttp, calls: abortedCalls } = createMockHttp([]);
    await expect(
      callDeepSeekFrame(
        {
          http: abortedHttp,
          getApiKey: () => 'sk-1',
          isDisclosureAccepted: () => true,
        },
        { messages: [{ role: 'user', content: 'test' }] },
        controller.signal,
      ),
    ).rejects.toMatchObject({ code: 'ABORTED' });
    expect(abortedCalls).toHaveLength(0);

    const errorCases: Array<{
      adapterError: HttpAdapterError;
      expectedCode: string;
      expectedText: RegExp;
    }> = [
      {
        adapterError: new HttpAdapterError({ code: 'NETWORK_ERROR', message: 'Failed to fetch' }),
        expectedCode: 'NETWORK_ERROR',
        expectedText: /网络/,
      },
      {
        adapterError: new HttpAdapterError({ code: 'HTTP_ERROR', status: 401, message: '401' }),
        expectedCode: 'HTTP_ERROR',
        expectedText: /401|API Key/,
      },
      {
        adapterError: new HttpAdapterError({ code: 'HTTP_ERROR', status: 429, message: '429' }),
        expectedCode: 'HTTP_ERROR',
        expectedText: /429|频繁|额度/,
      },
      {
        adapterError: new HttpAdapterError({ code: 'HTTP_ERROR', status: 500, message: '500' }),
        expectedCode: 'HTTP_ERROR',
        expectedText: /500|繁忙|异常/,
      },
      {
        adapterError: new HttpAdapterError({ code: 'HTTP_ERROR', status: 200, message: 'non-json' }),
        expectedCode: 'HTTP_ERROR',
        expectedText: /异常格式/,
      },
    ];

    for (const testCase of errorCases) {
      const { http, calls } = createMockHttp([
        () => {
          throw testCase.adapterError;
        },
      ]);
      let caught: DeepSeekClientError | null = null;
      try {
        await callDeepSeekFrame(
          {
            http,
            getApiKey: () => 'sk-1',
            isDisclosureAccepted: () => true,
          },
          { messages: [{ role: 'user', content: 'test' }] },
        );
      } catch (err) {
        caught = err as DeepSeekClientError;
      }

      expect(caught?.code).toBe(testCase.expectedCode);
      expect(caught?.userMessage).toMatch(testCase.expectedText);
      expect(calls).toHaveLength(1);
    }
  });

  it('第 1 次校验失败后进入第 2 次重试前被取消，及 postJson 返回瞬间已取消（post-await abort）均抛出 ABORTED', async () => {
    // 1. 第 1 次失败后触发 abort，绝不发起第 2 次重试
    const betweenController = new AbortController();
    const { http: betweenHttp, calls: betweenCalls } = createMockHttp([
      () => {
        betweenController.abort();
        return { choices: [{ message: { content: 'invalid-json' } }] };
      },
      () => wrapContent(VALID_QUESTION_FRAME),
    ]);

    await expect(
      callDeepSeekFrame(
        {
          http: betweenHttp,
          getApiKey: () => 'sk-abort-between',
          isDisclosureAccepted: () => true,
        },
        { messages: [{ role: 'user', content: '测试重试前取消' }] },
        betweenController.signal,
      ),
    ).rejects.toMatchObject({ code: 'ABORTED' });
    expect(betweenCalls).toHaveLength(1);

    // 2. postJson 返回有效帧但异步等待期间 signal 已被取消 -> post-await 拦截为 ABORTED
    const postAwaitController = new AbortController();
    const { http: postAwaitHttp, calls: postAwaitCalls } = createMockHttp([
      async () => {
        await Promise.resolve();
        postAwaitController.abort();
        return wrapContent(VALID_QUESTION_FRAME);
      },
    ]);

    await expect(
      callDeepSeekFrame(
        {
          http: postAwaitHttp,
          getApiKey: () => 'sk-abort-post-await',
          isDisclosureAccepted: () => true,
        },
        { messages: [{ role: 'user', content: '测试返回瞬间取消' }] },
        postAwaitController.signal,
      ),
    ).rejects.toMatchObject({ code: 'ABORTED' });
    expect(postAwaitCalls).toHaveLength(1);
  });

  it('并发 callDeepSeekFrame 请求完全隔离，互不串扰或共享状态', async () => {
    const controllerA = new AbortController();
    const controllerB = new AbortController();

    const frameA = {
      frame_type: 'question',
      empathy_line: '先理清 A。',
      question: {
        text: '任务 A 什么时候交？',
        quick_options: ['今天', '明天'],
      },
    };
    const frameB = {
      frame_type: 'question',
      empathy_line: '先理清 B。',
      question: {
        text: '任务 B 什么时候交？',
        quick_options: ['本周五', '下周一'],
      },
    };

    const httpA: HttpAdapter = {
      async postJson<TReq, TRes>(_url: string, body: TReq): Promise<TRes> {
        await new Promise((resolve) => setTimeout(resolve, 15));
        const req = body as { messages: Array<{ content: string }> };
        expect(req.messages[0].content).toBe('请求A');
        return wrapContent(frameA) as TRes;
      },
    };
    const httpB: HttpAdapter = {
      async postJson<TReq, TRes>(_url: string, body: TReq): Promise<TRes> {
        await new Promise((resolve) => setTimeout(resolve, 5));
        const req = body as { messages: Array<{ content: string }> };
        expect(req.messages[0].content).toBe('请求B');
        controllerB.abort();
        return wrapContent(frameB) as TRes;
      },
    };

    const [resA, resB] = await Promise.allSettled([
      callDeepSeekFrame(
        { http: httpA, getApiKey: () => 'sk-A', isDisclosureAccepted: () => true },
        { messages: [{ role: 'user', content: '请求A' }] },
        controllerA.signal,
      ),
      callDeepSeekFrame(
        { http: httpB, getApiKey: () => 'sk-B', isDisclosureAccepted: () => true },
        { messages: [{ role: 'user', content: '请求B' }] },
        controllerB.signal,
      ),
    ]);

    expect(resA.status).toBe('fulfilled');
    if (resA.status === 'fulfilled' && resA.value.frame.frame_type === 'question') {
      expect(resA.value.frame.question.text).toBe('任务 A 什么时候交？');
    }
    expect(resB.status).toBe('rejected');
    if (resB.status === 'rejected') {
      expect((resB.reason as DeepSeekClientError).code).toBe('ABORTED');
    }
  });
});
