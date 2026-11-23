import type { ReactElement } from 'react';
import { render, type RenderResult } from '@testing-library/react';
import {
  BrowserStorageAdapter,
  type HttpAdapter,
  type StorageLike,
} from '../../../src/adapters';
import {
  createFocusStore,
  type FocusStoreApi,
} from '../../../src/orchestrator';
import { FocusStoreProvider } from '../../../src/ui/store/FocusStoreContext';

export interface MemoryStorageHandle {
  storageLike: StorageLike;
  adapter: BrowserStorageAdapter;
  rawMap: Map<string, string>;
}

export function createMemoryStorage(): MemoryStorageHandle {
  const rawMap = new Map<string, string>();
  const storageLike: StorageLike = {
    getItem: (key) => (rawMap.has(key) ? (rawMap.get(key) ?? null) : null),
    setItem: (key, value) => {
      rawMap.set(key, value);
    },
    removeItem: (key) => {
      rawMap.delete(key);
    },
  };
  return {
    storageLike,
    adapter: new BrowserStorageAdapter({ storage: storageLike }),
    rawMap,
  };
}

export type ScriptedHttpHandler = (
  url: string,
  body: unknown,
  headers: Record<string, string>,
  signal?: AbortSignal,
) => unknown | Promise<unknown>;

export function createScriptedHttp(handlers: ScriptedHttpHandler[] = []): {
  http: HttpAdapter;
  callCount: () => number;
  requests: Array<{ url: string; body: unknown; headers: Record<string, string> }>;
} {
  let index = 0;
  const requests: Array<{ url: string; body: unknown; headers: Record<string, string> }> = [];

  const http: HttpAdapter = {
    async postJson<TReq, TRes>(
      url: string,
      body: TReq,
      headers: Record<string, string>,
      signal?: AbortSignal,
    ): Promise<TRes> {
      const currentIdx = index;
      index += 1;
      requests.push({ url, body, headers });

      const handler = handlers[currentIdx];
      if (!handler) {
        throw new Error(`Unexpected HTTP call #${currentIdx + 1} to ${url}`);
      }
      const res = await handler(url, body, headers, signal);
      return res as TRes;
    },
  };

  return {
    http,
    callCount: () => index,
    requests,
  };
}

export function wrapDeepSeekFrame(payload: unknown): {
  choices: Array<{ message: { content: string } }>;
} {
  return {
    choices: [
      {
        message: {
          content: JSON.stringify(payload),
        },
      },
    ],
  };
}

export function makeQuestionPayload(
  text = '这件事今天大概能腾出多久？',
  quickOptions = ['15分钟', '30分钟'],
  allowSkip = true,
) {
  return {
    frame_type: 'question',
    empathy_line: '我们先不急，理清这一步就好。',
    question: {
      text,
      quick_options: quickOptions,
      allow_skip_to_draft: allowSkip,
    },
  };
}

export function makeSkeletonPayload(goalTitle = '完成个人作品集网站') {
  return {
    frame_type: 'skeleton_card',
    empathy_line: '先把大目标拆成几个阶段，压力会小很多。',
    skeleton_card: {
      goal_title: goalTitle,
      stages: [
        {
          temp_id: 's1',
          title: '挑选代表项目',
          done_signal: '选定 3 个项目并写完简介',
          recommended_first: true,
        },
        {
          temp_id: 's2',
          title: '搭建页面框架',
          done_signal: '上线可访问的基础首页',
          recommended_first: false,
        },
      ],
    },
  };
}

export function makeActionPayload(
  targetStageId: string | null = null,
  summary = '先从小步开始，不求一次完美。',
) {
  return {
    frame_type: 'action_card',
    empathy_line: '我们把接下来的行动缩到可以直接动手。',
    action_card: {
      target_stage_id: targetStageId,
      tasks: [
        {
          temp_id: 't1',
          title: '写完首页自我介绍草稿',
          is_primary: true,
          micro_steps: [
            { title: '打开空白文档写下 3 句话', est_minutes: 5 },
            { title: '挑出 1 张近期个人头像', est_minutes: 3 },
          ],
        },
        ...(targetStageId
          ? [
              {
                temp_id: 't2',
                title: '整理项目截图清单',
                is_primary: false,
                micro_steps: [],
              },
            ]
          : []),
      ],
      initial_background_summary: summary,
    },
  };
}

export interface CreateTestStoreOptions {
  handlers?: ScriptedHttpHandler[];
  http?: HttpAdapter;
  initialTimeMs?: number;
  apiKey?: string | null;
  disclosureAccepted?: boolean;
  disclosureAcceptedAt?: string;
}

export async function createSeededTestStore(options: CreateTestStoreOptions = {}): Promise<{
  store: FocusStoreApi;
  storage: BrowserStorageAdapter;
  rawMap: Map<string, string>;
  callCount: () => number;
  advanceTime: (ms: number) => void;
  setNowMs: (ms: number) => void;
  getNowMs: () => number;
}> {
  const { adapter: storage, rawMap } = createMemoryStorage();
  if (options.apiKey !== undefined && options.apiKey !== null) {
    await storage.saveSetting('api_key', options.apiKey);
  }
  if (options.disclosureAccepted) {
    await storage.saveSetting('disclosure_accepted', 'true');
    await storage.saveSetting(
      'disclosure_accepted_at',
      options.disclosureAcceptedAt ?? '2026-11-22T08:00:00.000Z',
    );
  }

  const scripted = createScriptedHttp(options.handlers ?? []);
  let currentMs = options.initialTimeMs ?? new Date(2026, 10, 22, 9, 0, 0).getTime();
  let idSeq = 0;

  const store = createFocusStore({
    storage,
    http: options.http ?? scripted.http,
    now: () => new Date(currentMs),
    createId: () => `test_id_${++idSeq}`,
  });

  await store.getState().hydrate();

  return {
    store,
    storage,
    rawMap,
    callCount: scripted.callCount,
    advanceTime: (ms: number) => {
      currentMs += ms;
    },
    setNowMs: (ms: number) => {
      currentMs = ms;
    },
    getNowMs: () => currentMs,
  };
}

export function renderWithStore(
  ui: ReactElement,
  store: FocusStoreApi,
): RenderResult & { store: FocusStoreApi } {
  const result = render(<FocusStoreProvider store={store}>{ui}</FocusStoreProvider>);
  return {
    ...result,
    store,
  };
}
