import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import {
  createDeepSeekFetchStub,
  wrapDeepSeekFrame,
  makeQuestionFrame,
  makeSkeletonFrame,
  makeActionFrame,
  BANNED_ABSTRACT_VERBS,
  type RecordedDeepSeekRequest,
} from './helpers/deepseekStub';
import {
  renderApp,
  reloadApp,
  seedSettings,
  getRawEntitiesJson,
  getRawSettingsJson,
  assertNoForbiddenCopy,
  assertNoRedOverdueBadges,
  assertNoLegacyMonitoring,
} from './helpers/renderApp';

interface NormalizedGoal {
  id: string;
  title: string;
  status: string;
  background_summary: string;
}

interface NormalizedStage {
  id: string;
  goal_id: string | null;
  title: string;
  status: string;
}

interface NormalizedTask {
  id: string;
  goal_id: string | null;
  stage_id: string | null;
  title: string;
  status: string;
  background_summary: string;
}

interface NormalizedMicroStep {
  id: string;
  task_id: string;
  title: string;
  status: string;
  elapsed_seconds: number;
  completed_at: string | null;
}

interface NormalizedScheduleBlock {
  id: string;
  task_id: string;
  schedule_date: string;
  slot_type: string;
  status: string;
}

interface NormalizedStepSession {
  id: string;
  micro_step_id: string;
  duration_seconds: number;
  session_date: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function asArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

function readEntities(): {
  goals: NormalizedGoal[];
  stages: NormalizedStage[];
  tasks: NormalizedTask[];
  microSteps: NormalizedMicroStep[];
  scheduleBlocks: NormalizedScheduleBlock[];
  stepSessions: NormalizedStepSession[];
} {
  const raw = getRawEntitiesJson();
  const data = raw ? asRecord(JSON.parse(raw)) : {};

  return {
    goals: asArray(data.goals).map((g) => ({
      id: String(g.id ?? ''),
      title: String(g.title ?? ''),
      status: String(g.status ?? ''),
      background_summary: String(g.background_summary ?? g.backgroundSummary ?? ''),
    })),
    stages: asArray(data.stages).map((s) => ({
      id: String(s.id ?? ''),
      goal_id: (s.goal_id ?? s.goalId ?? null) as string | null,
      title: String(s.title ?? ''),
      status: String(s.status ?? ''),
    })),
    tasks: asArray(data.tasks).map((t) => ({
      id: String(t.id ?? ''),
      goal_id: (t.goal_id !== undefined ? t.goal_id : t.goalId ?? null) as string | null,
      stage_id: (t.stage_id !== undefined ? t.stage_id : t.stageId ?? null) as string | null,
      title: String(t.title ?? ''),
      status: String(t.status ?? ''),
      background_summary: String(t.background_summary ?? t.backgroundSummary ?? ''),
    })),
    microSteps: asArray(data.micro_steps ?? data.microSteps).map((ms) => ({
      id: String(ms.id ?? ''),
      task_id: String(ms.task_id ?? ms.taskId ?? ''),
      title: String(ms.title ?? ''),
      status: String(ms.status ?? ''),
      elapsed_seconds: Number(ms.elapsed_seconds ?? ms.elapsedSeconds ?? 0),
      completed_at: (ms.completed_at !== undefined ? ms.completed_at : ms.completedAt ?? null) as string | null,
    })),
    scheduleBlocks: asArray(data.schedule_blocks ?? data.scheduleBlocks).map((sb) => ({
      id: String(sb.id ?? ''),
      task_id: String(sb.task_id ?? sb.taskId ?? ''),
      schedule_date: String(sb.schedule_date ?? sb.scheduleDate ?? ''),
      slot_type: String(sb.slot_type ?? sb.slotType ?? ''),
      status: String(sb.status ?? ''),
    })),
    stepSessions: asArray(data.step_sessions ?? data.stepSessions).map((ss) => ({
      id: String(ss.id ?? ''),
      micro_step_id: String(ss.micro_step_id ?? ss.microStepId ?? ''),
      duration_seconds: Number(ss.duration_seconds ?? ss.durationSeconds ?? 0),
      session_date: String(ss.session_date ?? ss.sessionDate ?? ''),
    })),
  };
}

function getHeaderCaseInsensitive(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return v;
    }
  }
  return undefined;
}

function queryButtons(pattern: RegExp, root?: HTMLElement): HTMLButtonElement[] {
  const scope = root ? within(root) : screen;
  const all = scope.queryAllByRole('button') as HTMLButtonElement[];
  return all.filter((btn) => pattern.test((btn.textContent ?? '') + ' ' + (btn.getAttribute('aria-label') ?? '')));
}

function clickButton(pattern: RegExp, root?: HTMLElement): HTMLButtonElement {
  const matches = queryButtons(pattern, root);
  if (matches.length === 0) {
    throw new Error(`未找到匹配按钮: ${pattern}`);
  }
  fireEvent.click(matches[0]);
  return matches[0];
}

function getActiveDialogOrBody(): HTMLElement {
  const dialogs = screen.queryAllByRole('dialog');
  return dialogs.length > 0 ? dialogs[dialogs.length - 1] : document.body;
}

async function waitForHydration(): Promise<void> {
  await waitFor(() => {
    expect(screen.queryByText(/正在读取本机记录/)).toBeNull();
  });
}

function queryValueOrText(text: string): HTMLElement | null {
  return (
    (screen.queryByDisplayValue(text) as HTMLElement | null) ??
    (screen.queryByText(text) as HTMLElement | null)
  );
}

function findScopedButton(anchor: HTMLElement, pattern: RegExp): HTMLButtonElement | null {
  let cur: HTMLElement | null = anchor.parentElement;
  for (let depth = 0; depth < 8 && cur && cur !== document.body; depth += 1) {
    const btns = within(cur).queryAllByRole('button', { name: pattern }) as HTMLButtonElement[];
    if (btns.length > 0) {
      return btns[0];
    }
    cur = cur.parentElement;
  }
  const globalBtns = screen.queryAllByRole('button', { name: pattern }) as HTMLButtonElement[];
  return globalBtns[0] ?? null;
}

async function clickDisclosureAccept(): Promise<void> {
  const acceptBtn = await waitFor(() => {
    const dialog = screen.queryAllByRole('dialog').at(-1);
    const scope = dialog ? within(dialog) : screen;
    return scope.getByRole('button', { name: /同意并继续|同意|确认|已知晓|允许/i });
  });
  fireEvent.click(acceptBtn);
}

function getContainerWithAction(textPattern: RegExp, actionPattern: RegExp): HTMLElement {
  const matches = [
    ...(screen.queryAllByDisplayValue(textPattern) as HTMLElement[]),
    ...(screen.queryAllByText(textPattern) as HTMLElement[]),
  ];
  for (const node of matches) {
    let cur: HTMLElement | null = node;
    for (let depth = 0; depth < 8 && cur && cur !== document.body; depth += 1) {
      if (queryButtons(actionPattern, cur).length > 0) {
        return cur;
      }
      cur = cur.parentElement;
    }
  }
  throw new Error(`未找到包含文本 ${textPattern} 且含按钮 ${actionPattern} 的容器`);
}

function getW1TextInput(): HTMLInputElement | HTMLTextAreaElement {
  const textboxes = Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input[type="text"], input:not([type])'),
  ).filter((el) => {
    const labelText = `${el.placeholder ?? ''} ${el.getAttribute('aria-label') ?? ''} ${el.name ?? ''}`;
    return !/api\s*key|sk-|密钥|背景摘要/i.test(labelText);
  });
  if (textboxes.length === 0) {
    throw new Error('未找到 W1 自由输入框');
  }
  return textboxes[textboxes.length - 1];
}

function getApiKeyInput(): HTMLInputElement {
  const byLabel = screen.queryByLabelText(/API\s*Key|密钥/i) as HTMLInputElement | null;
  if (byLabel) return byLabel;
  const byPlaceholder = screen.queryByPlaceholderText(/sk-|API\s*Key|DeepSeek/i) as HTMLInputElement | null;
  if (byPlaceholder) return byPlaceholder;
  const passwordInput = document.querySelector<HTMLInputElement>('input[type="password"]');
  if (passwordInput) return passwordInput;
  throw new Error('未找到 API Key 输入框');
}

async function openSettingsPanel(): Promise<HTMLElement> {
  if (!document.querySelector('input[type="password"]') && !screen.queryByPlaceholderText(/sk-|API\s*Key/i)) {
    clickButton(/设置|配置/i);
  }
  await waitFor(() => {
    expect(getApiKeyInput()).toBeTruthy();
  });
  return getActiveDialogOrBody();
}

async function closeSettingsAndGoHome(): Promise<void> {
  const dialog = screen.queryAllByRole('dialog').at(-1);
  if (dialog) {
    const dialogClose = within(dialog).queryAllByRole('button', {
      name: /^关闭$|^返回$|回到主页|关闭设置|退出设置/i,
    })[0];
    if (dialogClose) {
      fireEvent.click(dialogClose);
    }
  } else {
    const closeBtn = screen.queryAllByRole('button', {
      name: /^关闭$|^返回$|回到主页|关闭设置|退出设置/i,
    })[0];
    if (closeBtn) {
      fireEvent.click(closeBtn);
    }
  }
  if (!screen.queryByRole('region', { name: '选择梳理模式' })) {
    const homeBtn = screen.queryAllByRole('button', { name: /^梳理与清单$|回到梳理与清单/i })[0];
    if (homeBtn) {
      fireEvent.click(homeBtn);
    }
  }
  await waitFor(() => {
    expect(screen.getByRole('region', { name: '选择梳理模式' })).toBeTruthy();
  });
}

async function saveApiKeyViaUi(apiKey: string): Promise<void> {
  const scope = await openSettingsPanel();
  const input = getApiKeyInput();
  fireEvent.change(input, { target: { value: apiKey } });
  clickButton(/保存/i, scope);
  await within(scope).findByText(/API Key 已保存/);
  await waitFor(() => {
    expect(getRawSettingsJson() ?? '').toContain(apiKey);
  });
}

async function submitW1InputText(text: string): Promise<void> {
  const input = getW1TextInput();
  fireEvent.change(input, { target: { value: text } });
  const isW1Submit = (btn: HTMLButtonElement) => {
    if (btn.closest('nav')) {
      return false;
    }
    const label = `${btn.textContent ?? ''} ${btn.getAttribute('aria-label') ?? ''}`.trim();
    if (/^继续梳理$/.test(label)) {
      return false;
    }
    return (
      /发送|提交|开始梳理|下一步|继续|开始拆解/i.test(label) &&
      !/开始这一步|继续计时|继续这一步|继续梳理|不用问了|取消|清除|删除|设置|长期大目标|眼前一件事|脑子很乱/.test(label)
    );
  };
  const pickPrimary = (btns: HTMLButtonElement[]) => {
    const primary = btns.filter((btn) =>
      /发送|提交/.test(`${btn.textContent ?? ''} ${btn.getAttribute('aria-label') ?? ''}`),
    );
    return primary.length > 0 ? primary : btns;
  };
  const scopedRoot = (input.closest('form, section, main') ?? document.body) as HTMLElement;
  const scopedBtns = pickPrimary(
    (within(scopedRoot).queryAllByRole('button') as HTMLButtonElement[]).filter(isW1Submit),
  );
  if (scopedBtns.length > 0) {
    fireEvent.click(scopedBtns[0]);
    return;
  }
  const submitBtns = pickPrimary(
    (screen.queryAllByRole('button') as HTMLButtonElement[]).filter(isW1Submit),
  );
  if (submitBtns.length > 0) {
    fireEvent.click(submitBtns[0]);
  } else if (input.form) {
    fireEvent.submit(input.form);
  } else {
    throw new Error('未找到 W1 提交按钮');
  }
}

function getAchievementBarText(): string {
  const labelNode = screen.getByText(/今日成就/);
  let cur: HTMLElement | null = labelNode as HTMLElement;
  while (cur && cur !== document.body) {
    const text = cur.textContent ?? '';
    if (/今日成就/.test(text) && /分钟|步|项|个/.test(text)) {
      return text;
    }
    cur = cur.parentElement;
  }
  return (labelNode.closest('section, div') ?? document.body).textContent ?? '';
}

function returnToAchievementViewIfNeeded(): void {
  if (!screen.queryByText(/今日成就/)) {
    const backBtns = queryButtons(/先休息一下|回清单|回到梳理与清单|返回|先做到这儿|回到主视图|退出计时|关闭/i);
    if (backBtns.length > 0) {
      fireEvent.click(backBtns[0]);
    }
  }
}

function clickPickOneSwitchButton(pattern: RegExp, anchorText?: RegExp): HTMLButtonElement {
  if (anchorText) {
    const anchors = screen.queryAllByText(anchorText);
    for (const anchor of [...anchors].reverse()) {
      if (anchor.closest('nav')) {
        continue;
      }
      let cur = anchor.parentElement;
      for (let depth = 0; depth < 8 && cur && cur !== document.body; depth += 1) {
        if (!/脑子很乱先理头绪/.test(cur.textContent ?? '')) {
          const scoped = queryButtons(pattern, cur).filter((btn) => !btn.closest('nav'));
          if (scoped.length > 0) {
            fireEvent.click(scoped[0]);
            return scoped[0];
          }
        }
        cur = cur.parentElement;
      }
    }
  }
  const matches = queryButtons(pattern).filter((btn) => !btn.closest('nav'));
  if (matches.length === 0) {
    throw new Error(`未找到 PickOne 归类切换按钮: ${pattern}`);
  }
  const target = matches[matches.length - 1];
  fireEvent.click(target);
  return target;
}

async function navigateToGoalsList(): Promise<void> {
  await waitForHydration();
  if (!screen.queryByLabelText('目标与步骤清单')) {
    const homeBtn = screen.queryAllByRole('button', { name: /^梳理与清单$|回到梳理与清单/i })[0];
    if (homeBtn) {
      fireEvent.click(homeBtn);
    }
  }
  await waitFor(() => {
    expect(screen.getByLabelText('目标与步骤清单')).toBeTruthy();
  });
}

async function navigateToTodaySchedule(): Promise<void> {
  const btns = queryButtons(/今日时段|日程|日历/i);
  if (btns.length > 0) {
    fireEvent.click(btns[0]);
  }
  await waitFor(() => {
    expect(document.body.textContent).toMatch(/上午|下午|晚上/);
  });
}

function serializeMessages(req: RecordedDeepSeekRequest): string {
  return (req.body.messages ?? []).map((m) => m.content).join('\n');
}

describe('FocusOS v0.1 Slice 1 — Tier 3 跨特征成对组合测试 (Pairwise)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('P01: 设置 Key 保存/清除 × 联网透明披露硬拦截（取消保留输入 → 确认放行 → 清除后拦截）', async () => {
    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeQuestionFrame({
            text: '这件事大概做到什么程度就算完成？',
            options: ['整理完本月票据', '贴好发票提交审批'],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    await waitForHydration();
    await saveApiKeyViaUi('sk-pair-key-001');
    await closeSettingsAndGoHome();

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('整理本周报销发票清单');

    // 首次联网必须弹出披露窗，且不能包含禁用承诺词
    await waitFor(() => {
      const dialogText = getActiveDialogOrBody().textContent ?? '';
      expect(dialogText).toContain('DeepSeek');
      expect(dialogText).toMatch(/用户输入|背景摘要|上下文/);
    });
    assertNoForbiddenCopy();

    // 取消披露：硬拦截 0 请求，且保留用户已输入内容
    clickButton(/暂不使用|暂不同意|取消|不同意/i, getActiveDialogOrBody());
    expect(stub.requests).toHaveLength(0);
    await waitFor(() => {
      expect(getW1TextInput().value).toContain('整理本周报销发票清单');
    });

    // 再次提交并确认披露：放行 DeepSeek 请求且携带正确 Header 与 json_object
    await submitW1InputText('整理本周报销发票清单');
    await waitFor(() => {
      expect(getActiveDialogOrBody().textContent).toContain('DeepSeek');
    });
    await clickDisclosureAccept();

    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
    });
    expect(getHeaderCaseInsensitive(stub.requests[0].headers, 'authorization')).toBe('Bearer sk-pair-key-001');
    expect(stub.requests[0].body.model).toBe('deepseek-chat');
    expect(stub.requests[0].body.response_format?.type).toBe('json_object');

    await waitFor(() => {
      expect(document.body.textContent).toContain('这件事大概做到什么程度就算完成？');
    });

    // 回到设置页清除 Key 后再次发起请求：应硬拦截并保留输入
    const settingsScope = await openSettingsPanel();
    clickButton(/清除.*Key|清空.*Key|移除.*Key/i, settingsScope);
    await within(settingsScope).findByText(/已从本机清除/);
    await waitFor(() => {
      expect(getRawSettingsJson() ?? '').not.toContain('sk-pair-key-001');
    });
    await closeSettingsAndGoHome();

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('写周五站会纪要');

    await waitFor(() => {
      const alertEl = screen.getByRole('alert');
      expect(within(alertEl).getAllByText(/API Key|密钥|设置/i).length).toBeGreaterThan(0);
    });
    expect(stub.requests).toHaveLength(1);
    expect(getW1TextInput().value).toContain('写周五站会纪要');
  });

  it('P02: 「脑子很乱先理头绪」收敛选 1 事 × 模式切换（「长期大目标」↔「眼前一件事」）不重复追问', async () => {
    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeQuestionFrame({
            empathy: '事情堆在一起确实容易发懵。',
            text: '如果今天只能先卸下一件，你想先碰哪一个？',
            options: ['完成毕业论文开题', '整理报销发票', '还没想好，定个默认'],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '用户想先卸下整理报销发票这件事，本周五前提交。',
            tasks: [
              {
                temp_id: 't1',
                title: '整理并提交本月报销发票',
                is_primary: true,
                micro_steps: [
                  { title: '打开邮箱搜索本月电子发票并下载到桌面', est_minutes: 6 },
                  { title: '打开报销单表格填入前 3 张发票金额', est_minutes: 8 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-pair-002', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    fireEvent.click(screen.getByRole('button', { name: /脑子很乱先理头绪/ }));
    await submitW1InputText('论文开题没头绪，报销发票也没整理，房间还很乱，周五都要截点');

    await waitFor(() => {
      expect(document.body.textContent).toContain('如果今天只能先卸下一件，你想先碰哪一个？');
    });

    // 选定其中 1 件事
    fireEvent.click(screen.getByRole('button', { name: /整理报销发票/ }));

    // 验证支持「长期大目标」↔「眼前一件事」一键切换归类，且保留已有上下文
    await waitFor(() => {
      expect(queryButtons(/长期大目标/).length).toBeGreaterThan(0);
      expect(queryButtons(/眼前一件事/).length).toBeGreaterThan(0);
    });
    const goalSwitchBtn = clickPickOneSwitchButton(/长期大目标/, /整理报销发票|如果今天只能先卸下一件/);
    expect(goalSwitchBtn.getAttribute('aria-pressed')).toBe('true');
    const singleSwitchBtn = clickPickOneSwitchButton(/眼前一件事/, /整理报销发票|如果今天只能先卸下一件/);
    expect(singleSwitchBtn.getAttribute('aria-pressed')).toBe('true');

    // 若存在确认进入下一步按钮则点击，否则切模式已自动触发
    const qaRegion = screen.getByRole('region', { name: '一问一答梳理区' });
    const continueBtns = queryButtons(/就先处理这件|继续梳理|开始拆解|进入|确认/i, qaRegion).filter(
      (b) => !b.closest('nav') && !/长期大目标|眼前一件事|取消|^继续梳理$/.test((b.textContent ?? '').trim()),
    );
    if (stub.requests.length < 2 && continueBtns.length > 0) {
      fireEvent.click(continueBtns[0]);
    }

    await waitFor(() => {
      expect(stub.requests).toHaveLength(2);
    });

    // 后续请求必须带入用户倾倒过的背景与选中事项，不重复追问
    const secondPrompt = serializeMessages(stub.requests[1]);
    expect(secondPrompt).toContain('整理报销发票');
    expect(secondPrompt).toMatch(/周五|论文|报销/);

    // 切回「眼前一件事」后直接出行动确认卡，跳过骨架卡
    await waitFor(() => {
      expect(queryValueOrText('整理并提交本月报销发票')).toBeTruthy();
      expect(queryValueOrText('打开邮箱搜索本月电子发票并下载到桌面')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /重调方向/ })).toBeNull();
  });

  it('P03: W1 问答加载态 AbortSignal 取消 × 原用户输入保留并可立即修改重提', async () => {
    const stub = createDeepSeekFetchStub([
      (_req, _callIndex, signal) =>
        new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeQuestionFrame({
            text: '这份 PPT 预计先写哪一页？',
            options: ['先列首页目录', '先贴数据截图'],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-pair-003', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('准备周三项目汇报材料');

    // 等待温和加载态及取消按钮出现
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
      const statusRegion = screen.getByRole('status');
      expect(queryButtons(/取消/i, statusRegion).length).toBeGreaterThan(0);
    });

    clickButton(/取消/i, screen.getByRole('status'));

    await waitFor(() => {
      expect(stub.requests[0].aborted).toBe(true);
    });

    // 原输入完整保留，且可立即修改重提
    await waitFor(() => {
      expect(getW1TextInput().value).toContain('准备周三项目汇报材料');
    });

    await submitW1InputText('准备周三项目汇报PPT前3页');

    await waitFor(() => {
      expect(stub.requests).toHaveLength(2);
      expect(document.body.textContent).toContain('这份 PPT 预计先写哪一页？');
    });
    expect(serializeMessages(stub.requests[1])).toContain('准备周三项目汇报PPT前3页');
  });

  it('P04: 抽象动词/畸形 JSON 静默修复重试（≤1 次）× 取消确认卡（绝不静默写入）', async () => {
    // 子场景 A：畸形 JSON 触发 1 次静默修复重试成功 → 取消确认卡零写入
    const stubA = createDeepSeekFetchStub([
      { status: 200, json: { choices: [{ message: { content: '{not-valid-json' } }] } },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '梳理本月报销单据并提交审批',
            tasks: [
              {
                temp_id: 't1',
                title: '核对本月差旅发票',
                is_primary: true,
                micro_steps: [
                  { title: '打开财务系统导出本月票据清单', est_minutes: 8 },
                  { title: '列出桌面上 3 张纸质发票金额', est_minutes: 5 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stubA.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-pair-004', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('核对本月差旅发票');

    await waitFor(() => {
      expect(stubA.requests).toHaveLength(2);
      expect(queryValueOrText('核对本月差旅发票')).toBeTruthy();
      expect(queryValueOrText('打开财务系统导出本月票据清单')).toBeTruthy();
    });

    // 取消确认卡：绝不静默写入
    clickButton(/取消|放弃/i);
    await waitFor(() => {
      expect(queryValueOrText('打开财务系统导出本月票据清单')).toBeNull();
      expect(screen.getByRole('button', { name: /眼前一件事/ })).toBeTruthy();
    });
    expect(readEntities().tasks).toHaveLength(0);
    expect(readEntities().goals).toHaveLength(0);

    // 子场景 B：两次都命中抽象动词黑名单 → 最多静默重试 1 次（总请求严格等于 2）并友好报错
    const stubB = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '测试抽象动词重试边界',
            tasks: [
              {
                temp_id: 't1',
                title: '撰写季度复盘',
                is_primary: true,
                micro_steps: [
                  { title: `${BANNED_ABSTRACT_VERBS[0]}并${BANNED_ABSTRACT_VERBS[1]}季度复盘方向`, est_minutes: 10 },
                  { title: '打开文档新建一页空白模板', est_minutes: 5 },
                ],
              },
            ],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '测试第二次仍不合格',
            tasks: [
              {
                temp_id: 't1',
                title: '撰写季度复盘',
                is_primary: true,
                micro_steps: [
                  { title: `${BANNED_ABSTRACT_VERBS[7]}季度复盘全部数据`, est_minutes: 10 },
                  { title: `${BANNED_ABSTRACT_VERBS[4]}工作计划结构`, est_minutes: 8 },
                ],
              },
            ],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '不应触发第 3 次请求',
            tasks: [
              {
                temp_id: 't1',
                title: '不应被调用',
                is_primary: true,
                micro_steps: [
                  { title: '打开文档写下 3 行标题', est_minutes: 5 },
                  { title: '保存文件到桌面目录', est_minutes: 5 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stubB.fetchMock);

    const modeBtn = screen.queryByRole('button', { name: /眼前一件事/ });
    if (modeBtn) {
      fireEvent.click(modeBtn);
    }
    await submitW1InputText('撰写季度工作复盘');

    await waitFor(() => {
      expect(stubB.requests).toHaveLength(2);
      const alertEl = screen.getByRole('alert');
      expect(within(alertEl).getAllByText(/重试|失败|格式|稍后再试|未能/).length).toBeGreaterThan(0);
    });
    expect(getW1TextInput().value).toBe('撰写季度工作复盘');
    expect(stubB.requests).toHaveLength(2);
    expect(readEntities().tasks).toHaveLength(0);
  });

  it('P05: 骨架卡改选主攻第 2 阶段 × 行动卡仅拆第 2 阶段与非主攻阶段保持「未拆解」', async () => {
    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeSkeletonFrame({
            goalTitle: '完成个人作品集网站',
            stages: [
              { temp_id: 's1', title: '阶段一：整理作品素材', done_signal: '挑出 3 个代表项目截图', recommended_first: true },
              { temp_id: 's2', title: '阶段二：搭建展示主页', done_signal: '本地跑通首页与项目卡片', recommended_first: false },
              { temp_id: 's3', title: '阶段三：部署上线', done_signal: '绑定域名可公开访问', recommended_first: false },
            ],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: 's2',
            summary: '用户已整理好素材，本次主攻阶段二：搭建展示主页，每天可用 45 分钟。',
            tasks: [
              {
                temp_id: 't1',
                title: '初始化展示主页骨架',
                is_primary: true,
                micro_steps: [
                  { title: '打开终端新建 portfolio-web 文件夹', est_minutes: 5 },
                  { title: '新建 index.html 写入姓名与简介两行', est_minutes: 8 },
                ],
              },
              {
                temp_id: 't2',
                title: '填入项目卡片与联系方式',
                is_primary: false,
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-pair-005', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
    await submitW1InputText('一个月内上线个人作品集网站');

    await waitFor(() => {
      expect(queryValueOrText('阶段一：整理作品素材')).toBeTruthy();
      expect(queryValueOrText('阶段二：搭建展示主页')).toBeTruthy();
    });

    // 骨架卡严禁提前泄露下层任务或微步骤
    expect(queryValueOrText('初始化展示主页骨架')).toBeNull();

    // 改选第 2 阶段为主攻阶段
    const stage2Input = screen.getByDisplayValue('阶段二：搭建展示主页');
    const stage2Btn = findScopedButton(stage2Input, /设为主攻|主攻|选定|选择|设为/i);
    expect(stage2Btn).toBeTruthy();
    fireEvent.click(stage2Btn!);

    clickButton(/确认.*骨架|确认.*阶段|进入.*行动|下一步|确认/i);

    await waitFor(() => {
      expect(queryValueOrText('初始化展示主页骨架')).toBeTruthy();
      expect(queryValueOrText('填入项目卡片与联系方式')).toBeTruthy();
    });

    // 验证向模型传递了改选后的第 2 阶段信息
    expect(serializeMessages(stub.requests[1])).toContain('阶段二：搭建展示主页');

    clickButton(/确认落库|确认保存|确认创建|确认/i);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /先存着/ })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /先存着/ }));

    const reloaded = await reloadApp();
    await waitForHydration();
    await navigateToGoalsList();

    const entities = readEntities();
    expect(entities.goals).toHaveLength(1);
    const stage1 = entities.stages.find((s) => s.title.includes('阶段一'));
    const stage2 = entities.stages.find((s) => s.title.includes('阶段二'));
    const stage3 = entities.stages.find((s) => s.title.includes('阶段三'));
    expect(stage1?.status).toBe('unexpanded');
    expect(stage2?.status).toBe('active');
    expect(stage3?.status).toBe('unexpanded');

    const task1 = entities.tasks.find((t) => t.title.includes('初始化展示主页骨架'));
    const task2 = entities.tasks.find((t) => t.title.includes('填入项目卡片与联系方式'));
    expect(task1?.status).toBe('active');
    expect(task2?.status).toBe('pending_split');
    expect(entities.microSteps.filter((ms) => ms.task_id === task2?.id)).toHaveLength(0);
    expect(document.body.textContent).toContain('未拆解');

    reloaded.unmount();
  });

  it('P06: 骨架卡「重调方向」退回问答 × 行内编辑保留/重生成', async () => {
    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeSkeletonFrame({
            goalTitle: '上线个人技术博客',
            stages: [
              { temp_id: 's1', title: '自研后端与数据库', done_signal: '完成接口开发', recommended_first: true },
              { temp_id: 's2', title: '编写前端界面', done_signal: '页面可浏览', recommended_first: false },
            ],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeSkeletonFrame({
            goalTitle: '上线个人技术博客',
            stages: [
              { temp_id: 's1', title: '套用静态博客模板', done_signal: '本地预览首页生效', recommended_first: true },
              { temp_id: 's2', title: '发布首篇复盘文章', done_signal: '线上打开可见全文', recommended_first: false },
            ],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: 's1',
            summary: '采用静态模板快速建站，先跑通本地预览。',
            tasks: [
              {
                temp_id: 't1',
                title: '拉取并启动博客模板',
                is_primary: true,
                micro_steps: [
                  { title: '复制静态模板仓库命令到终端执行', est_minutes: 5 },
                  { title: '打开浏览器访问本地预览端口截图确认', est_minutes: 5 },
                ],
              },
              {
                temp_id: 't2',
                title: '替换站点标题与头像配置',
                is_primary: false,
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-pair-006', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
    await submitW1InputText('想搭一个个人技术博客');

    await waitFor(() => {
      expect(queryValueOrText('自研后端与数据库')).toBeTruthy();
    });

    // 点「重调方向」退回问答态
    fireEvent.click(screen.getByRole('button', { name: /重调方向/ }));
    await waitFor(() => {
      expect(getW1TextInput()).toBeTruthy();
    });

    await submitW1InputText('不要自研后端，直接用现成静态模板');

    await waitFor(() => {
      expect(queryValueOrText('套用静态博客模板')).toBeTruthy();
    });

    // 对重生成的骨架卡做行内标题改写
    const stageInput = screen.queryByDisplayValue('套用静态博客模板') as HTMLInputElement | null;
    if (stageInput) {
      fireEvent.change(stageInput, { target: { value: '克隆并启动静态博客模板' } });
    } else {
      const stageBox = getContainerWithAction(/套用静态博客模板/, /编辑|改/i);
      clickButton(/编辑|改/i, stageBox);
      const editField = await waitFor(() => screen.getByDisplayValue('套用静态博客模板'));
      fireEvent.change(editField, { target: { value: '克隆并启动静态博客模板' } });
    }

    clickButton(/确认.*骨架|确认.*阶段|进入.*行动|下一步|确认/i);

    await waitFor(() => {
      expect(queryValueOrText('拉取并启动博客模板')).toBeTruthy();
    });

    clickButton(/确认落库|确认保存|确认创建|确认/i);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /先存着/ })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /先存着/ }));

    await reloadApp();
    await waitForHydration();
    const entities = readEntities();
    expect(entities.stages.some((s) => s.title === '克隆并启动静态博客模板')).toBe(true);
  });

  it('P07: 行动卡行内编辑增删 + 编辑 ≤300 字背景摘要 × 刷新后持久化一致性', async () => {
    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '初始背景：下周一上午评审立项书。',
            tasks: [
              {
                temp_id: 't1',
                title: '撰写项目立项书',
                is_primary: true,
                micro_steps: [
                  { title: '打开团队模板新建文档', est_minutes: 5 },
                  { title: '写下项目背景和目标两段', est_minutes: 10 },
                  { title: '删除文档底部旧版水印注释', est_minutes: 5 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-pair-007', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('周五前写完项目立项书');

    await waitFor(() => {
      expect(queryValueOrText('撰写项目立项书')).toBeTruthy();
      expect(queryValueOrText('删除文档底部旧版水印注释')).toBeTruthy();
    });

    // 行内修改任务标题
    const taskTitleInput = screen.queryByDisplayValue('撰写项目立项书') as HTMLInputElement | null;
    if (taskTitleInput) {
      fireEvent.change(taskTitleInput, { target: { value: '撰写新版项目立项书' } });
    } else {
      const taskBox = getContainerWithAction(/撰写项目立项书/, /编辑|改/i);
      clickButton(/编辑|改/i, taskBox);
      const editField = await waitFor(() => screen.getByDisplayValue('撰写项目立项书'));
      fireEvent.change(editField, { target: { value: '撰写新版项目立项书' } });
    }

    // 删除第 3 条步骤
    const stepInputToDelete = screen.getByDisplayValue('删除文档底部旧版水印注释');
    const deleteStepBtn = findScopedButton(stepInputToDelete, /删除步骤|删除|移除/i);
    expect(deleteStepBtn).toBeTruthy();
    fireEvent.click(deleteStepBtn!);
    await waitFor(() => {
      expect(screen.queryByDisplayValue('删除文档底部旧版水印注释')).toBeNull();
    });

    // 新增一条步骤
    clickButton(/新增步骤|添加步骤|\+.*步骤/i);
    const emptyStepInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type])')).filter(
      (el) => el.value === '' || /新步骤|步骤/i.test(el.placeholder ?? ''),
    );
    if (emptyStepInputs.length > 0) {
      fireEvent.change(emptyStepInputs[emptyStepInputs.length - 1], {
        target: { value: '导出PDF发给组长预审' },
      });
    }

    // 编辑背景摘要（同时测试 >300 字截断或校验后修正为合规 <=300 字）
    const summaryInput = screen.getByDisplayValue('初始背景：下周一上午评审立项书。') as HTMLTextAreaElement;
    const editedSummary = '更新背景：下周一上午十点评审，重点突出落地节奏与三人分工。';
    fireEvent.change(summaryInput, { target: { value: editedSummary } });

    clickButton(/确认落库|确认保存|确认创建|确认/i);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /先存着/ })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /先存着/ }));

    await reloadApp();
    await waitForHydration();
    await navigateToGoalsList();

    const entities = readEntities();
    expect(entities.tasks).toHaveLength(1);
    expect(entities.tasks[0].title).toBe('撰写新版项目立项书');
    expect(entities.tasks[0].background_summary).toBe(editedSummary);
    expect(entities.tasks[0].background_summary.length).toBeLessThanOrEqual(300);

    const stepTitles = entities.microSteps.map((s) => s.title);
    expect(stepTitles).toContain('打开团队模板新建文档');
    expect(stepTitles).toContain('导出PDF发给组长预审');
    expect(stepTitles).not.toContain('删除文档底部旧版水印注释');
    expect(document.body.textContent).toContain('撰写新版项目立项书');
  });

  it('P08: 「眼前一件事」跳过骨架卡直出行动卡 × 落库归入「日常零散」且无 Goal', async () => {
    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeQuestionFrame({
            text: '现在最卡在哪一个小环节？',
            options: ['还没打开快递记录表', '单号太多懒得核对'],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '临时加急核对本月退换货快递单号。',
            tasks: [
              {
                temp_id: 't1',
                title: '核对本月退换货快递单',
                is_primary: true,
                micro_steps: [
                  { title: '打开快递后台导出本月退换货表格', est_minutes: 5 },
                  { title: '标出前 5 条未签收单号发给客服', est_minutes: 8 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-pair-008', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('核对本月退换货快递单');

    await waitFor(() => {
      expect(document.body.textContent).toContain('现在最卡在哪一个小环节？');
    });

    fireEvent.click(screen.getByRole('button', { name: /还没打开快递记录表/ }));

    // 严格跳过骨架卡直接出行动卡
    await waitFor(() => {
      expect(queryValueOrText('核对本月退换货快递单')).toBeTruthy();
      expect(queryValueOrText('打开快递后台导出本月退换货表格')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /重调方向/ })).toBeNull();

    clickButton(/确认落库|确认保存|确认创建|确认/i);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /先存着/ })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /先存着/ }));

    await reloadApp();
    await waitForHydration();
    await navigateToGoalsList();

    expect(document.body.textContent).toContain('日常零散');
    expect(document.body.textContent).toContain('核对本月退换货快递单');

    const entities = readEntities();
    expect(entities.goals).toHaveLength(0);
    expect(entities.stages).toHaveLength(0);
    expect(entities.tasks).toHaveLength(1);
    expect(entities.tasks[0].goal_id).toBeNull();
    expect(entities.tasks[0].stage_id).toBeNull();
    expect(entities.tasks[0].background_summary).toBe('临时加急核对本月退换货快递单号。');
  });

  it('P09: 破冰出口②「放进今天的某个时段」 × 今日时段列表展开步骤并启动 00:00 正计时', async () => {
    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '今天下午处理客户续费邮件。',
            tasks: [
              {
                temp_id: 't1',
                title: '回复 3 封客户续费确认邮件',
                is_primary: true,
                micro_steps: [
                  { title: '打开邮箱星标收件箱置顶第 1 封邮件', est_minutes: 5 },
                  { title: '复制续费模板并填入客户到期日发送', est_minutes: 8 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-pair-009', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('回复客户续费邮件');

    await waitFor(() => {
      expect(queryValueOrText('回复 3 封客户续费确认邮件')).toBeTruthy();
    });
    clickButton(/确认落库|确认保存|确认创建|确认/i);

    // 验证三选一破冰出口齐备，先选「下午」时段，再点出口②「放进今天的某个时段」
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /立刻开始第一步/ })).toBeTruthy();
      expect(queryButtons(/下午/, getActiveDialogOrBody()).length).toBeGreaterThan(0);
      expect(queryButtons(/放进今天的某个时段|先去今日时段|放进今天时段/, getActiveDialogOrBody()).length).toBeGreaterThan(0);
      expect(screen.getByRole('button', { name: /先存着/ })).toBeTruthy();
    });

    clickButton(/下午/, getActiveDialogOrBody());
    clickButton(/放进今天的某个时段|先去今日时段|放进今天时段/, getActiveDialogOrBody());

    await navigateToTodaySchedule();
    await waitFor(() => {
      expect(document.body.textContent).toContain('回复 3 封客户续费确认邮件');
    });

    // 点开时段内任务，展开其最小步骤并启动正计时
    if (!screen.queryByText('打开邮箱星标收件箱置顶第 1 封邮件')) {
      const expandBtn = queryButtons(/展开步骤/).at(0);
      if (expandBtn) {
        fireEvent.click(expandBtn);
      } else {
        fireEvent.click(screen.getByText('回复 3 封客户续费确认邮件'));
      }
    }
    await waitFor(() => {
      expect(document.body.textContent).toContain('打开邮箱星标收件箱置顶第 1 封邮件');
    });

    const stepBox = getContainerWithAction(/打开邮箱星标收件箱置顶第 1 封邮件/, /开始这一步/);
    clickButton(/开始这一步/, stepBox);

    await waitFor(() => {
      expect(document.body.textContent).toContain('打开邮箱星标收件箱置顶第 1 封邮件');
      expect(document.body.textContent).toMatch(/00:0\d/);
    });
    expect(readEntities().scheduleBlocks.some((b) => b.slot_type === 'afternoon')).toBe(true);
  });

  it('P10: 单步正计时暂停/退出实时保存 × 刷新重进累加 → 完成步骤 → 撤销完成精确回退今日成就条', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-21T10:00:00+08:00'));

    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '测试正计时实时保存与成就回退。',
            tasks: [
              {
                temp_id: 't1',
                title: '整理月度工作周报',
                is_primary: true,
                micro_steps: [
                  { title: '打开周报文档写下本周 3 项产出', est_minutes: 8 },
                  { title: '复制数据截图贴到文档第 2 节', est_minutes: 6 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-pair-010', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('整理月度周报');

    await waitFor(() => {
      expect(queryValueOrText('整理月度工作周报')).toBeTruthy();
    });
    clickButton(/确认落库|确认保存|确认创建|确认/i);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /立刻开始第一步/ })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /暂停/ })).toBeTruthy();
      expect(document.body.textContent).toMatch(/00:0\d/);
    });

    // 运行 65 秒 → 暂停 → 先做到这儿退出
    vi.advanceTimersByTime(65_000);
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/01:0[5-9]/);
    });

    clickButton(/暂停/);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^继续$/ })).toBeTruthy();
    });
    clickButton(/先做到这儿|退出计时/i);

    await waitFor(() => {
      const saved = readEntities().microSteps.find((s) => s.title.includes('打开周报文档'));
      expect((saved?.elapsed_seconds ?? 0) >= 65).toBe(true);
    });

    // 刷新重进该步骤，确认秒数继承不归零，再继续 60 秒并完成
    await reloadApp();
    await waitForHydration();
    await navigateToGoalsList();
    const stepBox = getContainerWithAction(/打开周报文档写下本周 3 项产出/, /开始这一步|继续/);
    clickButton(/开始这一步|继续/, stepBox);

    await waitFor(() => {
      expect(document.body.textContent).toMatch(/01:0[5-9]/);
    });

    if (queryButtons(/^继续$/).length > 0) {
      clickButton(/^继续$/);
    }
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /暂停/ })).toBeTruthy();
    });
    vi.advanceTimersByTime(60_000);
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/02:0[5-9]/);
    });

    clickButton(/完成这一步/);
    await waitFor(() => {
      expect(queryButtons(/先休息一下|回清单|回到梳理与清单/i).length).toBeGreaterThan(0);
    });

    // 确认今日成就条累加 1 步与真实分钟数（>= 2 分钟）
    returnToAchievementViewIfNeeded();
    await waitFor(() => {
      const achievementText = getAchievementBarText();
      expect(achievementText).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
      expect(achievementText).toMatch(/(?<!\d)2\s*分钟/);
    });

    // 撤销完成：已计时步骤回退为 paused（保留累计秒数），今日成就条精准回退至 0 步 0 分钟
    if (queryButtons(/撤销完成|撤销/).length === 0) {
      await navigateToGoalsList();
    }
    clickButton(/撤销完成|撤销/);

    await waitFor(() => {
      const reverted = readEntities().microSteps.find((s) => s.title.includes('打开周报文档'));
      expect(reverted?.status).toBe('paused');
      expect(reverted?.completed_at).toBeNull();
      expect(reverted?.elapsed_seconds).toBeGreaterThanOrEqual(125);
      const achievementText = getAchievementBarText();
      expect(achievementText).toMatch(/(?<!\d)0\s*(?:步|项|个)/);
      expect(achievementText).toMatch(/(?<!\d)0\s*分钟/);
    });
    assertNoForbiddenCopy();
    assertNoRedOverdueBadges();
    assertNoLegacyMonitoring();
  });

  it('P11: 离线断网/缺 Key × 手工编辑背景摘要 + 父项删除二次确认（取消不变/确认级联删除）+ 继续正计时', async () => {
    // 先在线准备一个长期大目标与一个日常零散任务
    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeSkeletonFrame({
            goalTitle: '考取驾驶证科目一',
            stages: [
              { temp_id: 's1', title: '阶段一：刷高频错题', done_signal: '错题本低于 10 题', recommended_first: true },
              { temp_id: 's2', title: '阶段二：全真模拟考', done_signal: '连续三次 95 分以上', recommended_first: false },
            ],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: 's1',
            summary: '初期准备：每天晚上练 15 分钟交规题。',
            tasks: [
              {
                temp_id: 't1',
                title: '整理交规易错标志',
                is_primary: true,
                micro_steps: [
                  { title: '打开驾考宝典收藏 5 道扣分题', est_minutes: 5 },
                  { title: '抄写 3 个容易混淆的禁令标志', est_minutes: 5 },
                ],
              },
              { temp_id: 't2', title: '完成第一套 50 题练习', is_primary: false },
            ],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '离线保留独立小事',
            tasks: [
              {
                temp_id: 't_solo',
                title: '给绿植浇水换土',
                is_primary: true,
                micro_steps: [
                  { title: '拿起喷壶装半壶清水浇透阳台盆栽', est_minutes: 5 },
                  { title: '用纸巾擦干花盆托盘溢水', est_minutes: 5 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-pair-011', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    // 落库长期大目标
    fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
    await submitW1InputText('考过科目一');
    await waitFor(() => expect(queryValueOrText('阶段一：刷高频错题')).toBeTruthy());
    clickButton(/确认.*骨架|确认.*阶段|进入.*行动|下一步|确认/i);
    await waitFor(() => expect(queryValueOrText('整理交规易错标志')).toBeTruthy());
    clickButton(/确认落库|确认保存|确认创建|确认/i);
    await waitFor(() => expect(screen.getByRole('button', { name: /先存着/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /先存着/ }));

    // 落库眼前一件事
    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('给绿植浇水');
    await waitFor(() => expect(queryValueOrText('给绿植浇水换土')).toBeTruthy());
    clickButton(/确认落库|确认保存|确认创建|确认/i);
    await waitFor(() => expect(screen.getByRole('button', { name: /先存着/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /先存着/ }));

    // 切换到断网 + 清空 Key 状态
    const settingsScope = await openSettingsPanel();
    clickButton(/清除.*Key|清空.*Key|移除.*Key/i, settingsScope);
    await within(settingsScope).findByText(/已从本机清除/);
    await closeSettingsAndGoHome();

    const offlineFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', offlineFetch);

    // 离线尝试 AI 拆解：友好提示且不崩溃、保留输入
    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('断网测试保留文字');
    await waitFor(() => {
      const alertEl = screen.getByRole('alert');
      expect(within(alertEl).getAllByText(/Key|网络|设置|离线/i).length).toBeGreaterThan(0);
    });
    expect(getW1TextInput().value).toContain('断网测试保留文字');

    // 离线查看目标列表并手工编辑背景摘要
    await navigateToGoalsList();
    const goalContainer = getContainerWithAction(/考取驾驶证科目一/, /编辑|摘要|背景/i);
    const summaryEdit = within(goalContainer).queryByDisplayValue(/每天晚上练 15 分钟/) as HTMLTextAreaElement | null;
    if (summaryEdit) {
      fireEvent.change(summaryEdit, { target: { value: '离线更新：改为午休做 20 道交规题' } });
      const saveBtns = queryButtons(/保存摘要|保存/i, goalContainer);
      if (saveBtns.length > 0) fireEvent.click(saveBtns[0]);
    } else {
      clickButton(/背景|摘要|编辑/i, goalContainer);
      const field = await waitFor(() => screen.getByDisplayValue(/每天晚上练 15 分钟/));
      fireEvent.change(field, { target: { value: '离线更新：改为午休做 20 道交规题' } });
      clickButton(/保存摘要|保存/i, goalContainer);
    }

    await waitFor(() => {
      expect(readEntities().goals[0]?.background_summary).toBe('离线更新：改为午休做 20 道交规题');
    });

    // 删除含子节点的父项 Goal：先取消（零变更），再确认（级联删除且重启不复活）
    const goalDelBox = getContainerWithAction(/考取驾驶证科目一/, /删除/);
    clickButton(/删除/, goalDelBox);
    await waitFor(() => {
      expect(getActiveDialogOrBody().textContent).toMatch(/确认删除|确定删除|删除后/);
    });
    clickButton(/取消/, getActiveDialogOrBody());
    expect(readEntities().goals).toHaveLength(1);
    expect(readEntities().stages).toHaveLength(2);

    clickButton(/删除/, getContainerWithAction(/考取驾驶证科目一/, /删除/));
    await waitFor(() => {
      expect(getActiveDialogOrBody().textContent).toMatch(/确认删除|确定删除|删除后/);
    });
    clickButton(/确认|确定/, getActiveDialogOrBody());
    await waitFor(() => {
      expect(screen.queryByText('考取驾驶证科目一')).toBeNull();
    });

    await reloadApp();
    await waitForHydration();
    await navigateToGoalsList();

    const afterCascade = readEntities();
    expect(afterCascade.goals).toHaveLength(0);
    expect(afterCascade.stages).toHaveLength(0);
    expect(afterCascade.tasks).toHaveLength(1);
    expect(afterCascade.tasks[0].title).toBe('给绿植浇水换土');
    expect(document.body.textContent).not.toContain('考取驾驶证科目一');

    // 断网下对保留的独立任务继续正计时并完成
    const soloStepBox = getContainerWithAction(/拿起喷壶装半壶清水浇透阳台盆栽/, /开始这一步/);
    clickButton(/开始这一步/, soloStepBox);
    await waitFor(() => expect(document.body.textContent).toMatch(/00:0\d/));
    clickButton(/完成这一步/);
    await waitFor(() => {
      expect(queryButtons(/先休息一下|回清单|回到梳理与清单/i).length).toBeGreaterThan(0);
    });
    returnToAchievementViewIfNeeded();
    await waitFor(() => {
      expect(getAchievementBarText()).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
    });
    expect(offlineFetch).not.toHaveBeenCalled();
  });

  it('P12: 清空业务数据（focusos_v1_entities） × 保留 API Key 与披露状态（focusos_v1_settings）→ 再次发起 AI 无需重填 Key', async () => {
    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '清理业务数据前的任务',
            tasks: [
              {
                temp_id: 't1',
                title: '清理桌面杂物',
                is_primary: true,
                micro_steps: [
                  { title: '拿一个垃圾袋收掉桌上的空水瓶', est_minutes: 5 },
                  { title: '把散落的三支签字笔放进笔筒', est_minutes: 5 },
                ],
              },
            ],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeQuestionFrame({
            text: '这次新任务你想先做到哪一步？',
            options: ['先列前 3 条清单', '先写一段开头'],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    await waitForHydration();
    await saveApiKeyViaUi('sk-keep-after-wipe');
    await closeSettingsAndGoHome();

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('清理书桌');
    await waitFor(() => expect(getActiveDialogOrBody().textContent).toContain('DeepSeek'));
    await clickDisclosureAccept();

    await waitFor(() => expect(queryValueOrText('清理桌面杂物')).toBeTruthy());
    clickButton(/确认落库|确认保存|确认创建|确认/i);
    await waitFor(() => expect(screen.getByRole('button', { name: /立刻开始第一步/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));
    await waitFor(() => expect(document.body.textContent).toMatch(/00:0\d/));
    clickButton(/完成这一步/);
    await waitFor(() => {
      expect(queryButtons(/先休息一下|回清单|回到梳理与清单/i).length).toBeGreaterThan(0);
    });

    expect(readEntities().tasks).toHaveLength(1);

    // 打开设置 → 清空业务数据
    const settingsScope = await openSettingsPanel();
    clickButton(/清空.*业务|清空.*数据|一键清空/i, settingsScope);
    if (/确认清空|确定清空|不可恢复/i.test(getActiveDialogOrBody().textContent ?? '')) {
      clickButton(/确认|确定/i, getActiveDialogOrBody());
    }
    await within(settingsScope).findByText(/已清空全部业务数据/);

    await waitFor(() => {
      const entities = readEntities();
      expect(entities.goals).toHaveLength(0);
      expect(entities.tasks).toHaveLength(0);
      expect(entities.microSteps).toHaveLength(0);
      expect(entities.stepSessions).toHaveLength(0);
    });

    // 重载应用：业务数据仍为空，但 API Key 与已披露状态必须保留
    await reloadApp();
    await waitForHydration();
    expect(getRawSettingsJson() ?? '').toContain('sk-keep-after-wipe');

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('开启全新的一项小事');

    // 不应再次弹出联网披露窗，也不应报缺 Key，直接带 Key 发出第 2 次请求
    await waitFor(() => {
      expect(stub.requests).toHaveLength(2);
      expect(document.body.textContent).toContain('这次新任务你想先做到哪一步？');
    });
    expect(getHeaderCaseInsensitive(stub.requests[1].headers, 'authorization')).toBe('Bearer sk-keep-after-wipe');
  });
});
