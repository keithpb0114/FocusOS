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
  return all.filter((btn) =>
    pattern.test(((btn.textContent ?? '') + ' ' + (btn.getAttribute('aria-label') ?? '')).trim()),
  );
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

function queryValueOrText(text: string | RegExp): HTMLElement | null {
  return (
    (screen.queryByDisplayValue(text) as HTMLElement | null) ??
    (screen.queryByText(text) as HTMLElement | null)
  );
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
    const backBtns = queryButtons(
      /先休息一下|回清单|回到梳理与清单|返回|先做到这儿|回到主视图|退出计时|关闭/i,
    );
    if (backBtns.length > 0) {
      fireEvent.click(backBtns[0]);
      return;
    }
    const fallbackBtns = queryButtons(/^暂不$|^梳理与清单$/);
    if (fallbackBtns.length > 0) {
      fireEvent.click(fallbackBtns[0]);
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
  await waitForHydration();
  if (!screen.queryByLabelText('今日时段')) {
    const btns = queryButtons(/今日时段|日程|日历/i);
    if (btns.length > 0) {
      fireEvent.click(btns[0]);
    }
  }
  await waitFor(() => {
    expect(screen.getByLabelText('今日时段')).toBeTruthy();
    expect(document.body.textContent).toMatch(/上午|下午|晚上/);
  });
}

function serializeMessages(req: RecordedDeepSeekRequest): string {
  return (req.body.messages ?? []).map((m) => m.content).join('\n');
}

function runComplianceSweep(): void {
  assertNoForbiddenCopy();
  assertNoRedOverdueBadges();
  assertNoLegacyMonitoring();
}

describe('FocusOS v0.1 Slice 1 — Tier 4 真实用户端到端场景测试 (S1–S6)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('S1: 新用户首次配置 Key、透明披露确认并完成「长期大目标」破冰执行闭环', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-21T09:00:00+08:00'));

    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeQuestionFrame({
            empathy: '大目标看着沉，拆开就不怕。',
            text: '毕业论文目前大致卡在哪个截止或进度点？',
            options: ['还没定选题方向', '刚定题要搭目录', '初稿写了一半'],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeSkeletonFrame({
            goalTitle: '完成本科毕业论文初稿',
            stages: [
              { temp_id: 's1', title: '阶段一：收集核心文献', done_signal: '下载并标注 5 篇核心论文', recommended_first: true },
              { temp_id: 's2', title: '阶段二：搭出三级目录', done_signal: '敲定各章小标题并给导师确认', recommended_first: false },
              { temp_id: 's3', title: '阶段三：填充正文初稿', done_signal: '完成主体三章文字填充', recommended_first: false },
            ],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeQuestionFrame({
            text: '搭目录前手头有学校给的论文格式模板吗？',
            options: ['有现成学校模板', '还没下载，需要先找'],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: 's2',
            summary: '毕业论文需月底交初稿，已选阶段二搭出三级目录，手头有学校模板。',
            tasks: [
              {
                temp_id: 't1',
                title: '列出论文一级与二级目录',
                is_primary: true,
                micro_steps: [
                  { title: '打开学校论文模板并另存为初稿目录文档', est_minutes: 5 },
                  { title: '写下引言、方法、结论三个一级标题', est_minutes: 8 },
                ],
              },
              {
                temp_id: 't2',
                title: '给每章补齐三级小标题并导出发导师',
                is_primary: false,
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    await waitForHydration();
    runComplianceSweep();

    // 1. 新用户配置 Key
    await saveApiKeyViaUi('sk-s1-onboarding');
    await closeSettingsAndGoHome();

    // 2. 启动「长期大目标」并触发首次联网披露
    fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
    await submitW1InputText('月底前完成本科毕业论文初稿');

    await waitFor(() => {
      const dialogText = getActiveDialogOrBody().textContent ?? '';
      expect(dialogText).toContain('DeepSeek');
      expect(dialogText).toMatch(/用户输入|背景摘要|上下文/);
    });
    runComplianceSweep();
    clickButton(/同意|确认|继续|知道了/i, getActiveDialogOrBody());

    // 3. 完成 W1 第一段问答（检查单问、请求契约与逃生按钮常驻）
    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
      expect(document.body.textContent).toContain('毕业论文目前大致卡在哪个截止或进度点？');
      expect(screen.getByRole('button', { name: /不用问了，先出草案/ })).toBeTruthy();
    });
    expect(getHeaderCaseInsensitive(stub.requests[0].headers, 'authorization')).toBe('Bearer sk-s1-onboarding');
    expect(stub.requests[0].body.model).toBe('deepseek-chat');
    expect(stub.requests[0].body.response_format?.type).toBe('json_object');
    fireEvent.click(screen.getByRole('button', { name: /刚定题要搭目录/ }));

    // 4. 进入骨架卡：无下层泄露，改选主攻第 2 阶段
    await waitFor(() => {
      expect(queryValueOrText('阶段一：收集核心文献')).toBeTruthy();
      expect(queryValueOrText('阶段二：搭出三级目录')).toBeTruthy();
    });
    expect(document.body.textContent).not.toContain('列出论文一级与二级目录');
    expect(queryValueOrText('列出论文一级与二级目录')).toBeNull();

    const stage2Card = getContainerWithAction(/阶段二：搭出三级目录/, /主攻|选定|选择|设为/i);
    clickButton(/主攻|选定|选择|设为/i, stage2Card);
    clickButton(/确认.*骨架|确认.*阶段|进入.*行动|下一步|确认/i);

    // 5. 第二段 ActionDetailQA 补充 1 问后进入行动确认卡
    await waitFor(() => {
      expect(document.body.textContent).toContain('搭目录前手头有学校给的论文格式模板吗？');
    });
    fireEvent.click(screen.getByRole('button', { name: /有现成学校模板/ }));

    await waitFor(() => {
      expect(queryValueOrText('列出论文一级与二级目录')).toBeTruthy();
      expect(queryValueOrText('打开学校论文模板并另存为初稿目录文档')).toBeTruthy();
    });

    // 6. 行内编辑任务标题与背景摘要后确认落库
    const taskInput = screen.queryByDisplayValue('列出论文一级与二级目录') as HTMLInputElement | null;
    if (taskInput) {
      fireEvent.change(taskInput, { target: { value: '拟定论文一二级框架' } });
    }
    const summaryInput = screen.getByDisplayValue(/毕业论文需月底交初稿/) as HTMLTextAreaElement;
    fireEvent.change(summaryInput, {
      target: { value: '月底交初稿，已选阶段二搭目录，每天晚上可专心推进 40 分钟。' },
    });

    clickButton(/确认落库|确认保存|确认创建|确认/i);

    // 7. 破冰出口①：立刻开始第一步 → 正计时 00:00 → 暂停保存 → 刷新重进累加 → 完成步骤
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /立刻开始第一步/ })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));

    await waitFor(() => {
      expect(document.body.textContent).toContain('打开学校论文模板并另存为初稿目录文档');
      expect(document.body.textContent).toMatch(/00:0\d/);
    });
    runComplianceSweep();

    vi.advanceTimersByTime(70_000);
    await waitFor(() => expect(document.body.textContent).toMatch(/01:1\d/));
    clickButton(/暂停/);
    await waitFor(() => expect(document.body.textContent).toContain('已暂停'));
    clickButton(/先做到这儿|退出计时/i);
    await waitFor(() => expect(screen.queryByText(/今日成就/)).toBeTruthy());

    await reloadApp();
    await navigateToGoalsList();
    const stepBox = getContainerWithAction(/打开学校论文模板并另存为初稿目录文档/, /开始这一步|继续/);
    clickButton(/开始这一步|继续/, stepBox);

    await waitFor(() => expect(document.body.textContent).toMatch(/01:1\d/));
    if (queryButtons(/^继续$/).length > 0) {
      clickButton(/^继续$/);
      await waitFor(() => expect(queryButtons(/^暂停$/).length).toBeGreaterThan(0));
    }
    vi.advanceTimersByTime(55_000);
    await waitFor(() => expect(document.body.textContent).toMatch(/02:0\d/));
    clickButton(/完成这一步/);
    await waitFor(() => {
      expect(queryButtons(/先休息一下|标记任务已完成/).length).toBeGreaterThan(0);
    });

    // 8. 验证今日成就条累加与落库枚举严格合规
    returnToAchievementViewIfNeeded();
    await waitFor(() => {
      const achievementText = getAchievementBarText();
      expect(achievementText).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
      expect(achievementText).toMatch(/(?<!\d)2\s*分钟/);
    });
    const entities = readEntities();
    expect(entities.goals).toHaveLength(1);
    expect(entities.goals[0].background_summary).toContain('每天晚上可专心推进 40 分钟');
    expect(entities.stages.find((s) => s.title.includes('阶段一'))?.status).toBe('unexpanded');
    expect(entities.stages.find((s) => s.title.includes('阶段二'))?.status).toBe('active');
    expect(entities.tasks.find((t) => t.title.includes('补齐三级小标题'))?.status).toBe('pending_split');
    runComplianceSweep();
  });

  it('S2: 认知超载用户「脑子很乱先理头绪」2 轮倾倒收敛选 1 事、切换归入「眼前一件事」、不重复追问并直出行动卡落入「日常零散」与今日时段', async () => {
    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeQuestionFrame({
            empathy: '事情堆着确实会发懵，先倒出来。',
            text: '目前最压在心头的是哪 2 到 3 件具体事？',
            options: ['工作与家务堆在一起', '临时通知太多理不过来'],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeQuestionFrame({
            empathy: '先不管全局，我们只拿最轻的一块。',
            text: '如果今天只能先卸下一件事，你选哪一个？',
            options: ['回导师确认答辩时间', '报销上周高铁票', '把桌面杂物清掉'],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '今天只先卸下给导师发消息确认答辩时间这一件事。',
            tasks: [
              {
                temp_id: 't1',
                title: '给导师发消息确认答辩时间',
                is_primary: true,
                micro_steps: [
                  { title: '打开微信置顶找到导师对话框', est_minutes: 5 },
                  { title: '写下两句询问下周可答辩时段的文字发出', est_minutes: 5 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-s2-overload', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    fireEvent.click(screen.getByRole('button', { name: /脑子很乱先理头绪/ }));
    await submitW1InputText('脑子好乱，好多事压在一起完全动不了');

    await waitFor(() => {
      expect(document.body.textContent).toContain('目前最压在心头的是哪 2 到 3 件具体事？');
    });
    runComplianceSweep();

    await submitW1InputText('还要回复导师确认答辩时间、报销上周高铁票、桌面也很乱');

    await waitFor(() => {
      expect(document.body.textContent).toContain('如果今天只能先卸下一件事，你选哪一个？');
    });
    fireEvent.click(screen.getByRole('button', { name: /回导师确认答辩时间/ }));

    // 切换归类至「眼前一件事」并推进
    await waitFor(() => {
      expect(queryButtons(/眼前一件事/).length).toBeGreaterThan(0);
    });
    clickPickOneSwitchButton(/长期大目标/, /回导师确认答辩时间|如果今天只能先卸下一件事/);
    clickPickOneSwitchButton(/眼前一件事/, /回导师确认答辩时间|如果今天只能先卸下一件事/);
    const qaRegion = screen.getByRole('region', { name: '一问一答梳理区' });
    const nextBtns = queryButtons(/就先处理这件|继续梳理|开始拆解/i, qaRegion).filter(
      (b) => !b.closest('nav') && !/长期大目标|眼前一件事|取消|^继续梳理$/.test((b.textContent ?? '').trim()),
    );
    if (stub.requests.length < 3 && nextBtns.length > 0) {
      fireEvent.click(nextBtns[0]);
    }

    await waitFor(() => {
      expect(stub.requests).toHaveLength(3);
      expect(queryValueOrText('给导师发消息确认答辩时间')).toBeTruthy();
    });
    // 验证未重复追问且携带了倾倒上下文，且直接跳过骨架卡出了行动卡
    expect(serializeMessages(stub.requests[2])).toContain('回导师确认答辩时间');
    expect(screen.queryByRole('button', { name: /重调方向/ })).toBeNull();

    clickButton(/确认落库|确认保存|确认创建|确认/i);

    // 出口②：放进今天的某个时段（下午）→ 今日时段展开启动正计时
    await waitFor(() => {
      expect(queryButtons(/放进今天的某个时段|先去今日时段|放进今天时段/).length).toBeGreaterThan(0);
    });
    const exitDialog = getActiveDialogOrBody();
    if (queryButtons(/下午/, exitDialog).length > 0) {
      clickButton(/下午/, exitDialog);
    }
    clickButton(/放进今天的某个时段|先去今日时段|放进今天时段/, exitDialog);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await navigateToTodaySchedule();
    await waitFor(() => {
      expect(document.body.textContent).toContain('给导师发消息确认答辩时间');
    });
    if (!screen.queryByText('打开微信置顶找到导师对话框')) {
      fireEvent.click(screen.getByText('给导师发消息确认答辩时间'));
    }
    await waitFor(() => expect(document.body.textContent).toContain('打开微信置顶找到导师对话框'));

    const stepBox = getContainerWithAction(/打开微信置顶找到导师对话框/, /开始这一步/);
    clickButton(/开始这一步/, stepBox);
    await waitFor(() => expect(document.body.textContent).toMatch(/00:0\d/));

    // 刷新验证「日常零散」无 Goal 落库与排程持久化
    await reloadApp();
    await navigateToGoalsList();
    expect(document.body.textContent).toContain('日常零散');
    expect(document.body.textContent).toContain('给导师发消息确认答辩时间');

    const entities = readEntities();
    expect(entities.goals).toHaveLength(0);
    expect(entities.tasks).toHaveLength(1);
    expect(entities.tasks[0].goal_id).toBeNull();
    expect(entities.tasks[0].stage_id).toBeNull();
    expect(entities.scheduleBlocks.some((b) => b.slot_type === 'afternoon')).toBe(true);
    runComplianceSweep();
  });

  it('S3: 高压力异常链路：未披露取消保留输入 → 缺 Key 提示 → 500 报错保留输入 → 抽象动词/畸形 JSON 触发 1 次静默修复重试成功 → 取消确认卡零写入', async () => {
    const validCard = makeActionFrame({
      targetStageId: null,
      summary: '高压力异常恢复后生成的合法行动草案。',
      tasks: [
        {
          temp_id: 't1',
          title: '整理年度总结附件',
          is_primary: true,
          micro_steps: [
            { title: '打开网盘新建年度总结附件文件夹', est_minutes: 5 },
            { title: '上传本季度 3 份项目交付清单PDF', est_minutes: 8 },
          ],
        },
      ],
    });

    const stub = createDeepSeekFetchStub([
      // 第 1 次真实联网：HTTP 500
      { status: 500, json: { error: { message: 'Upstream DeepSeek overloaded' } } },
      // 第 2 轮提交：畸形 JSON → 静默重试 1 次 → 合法 ActionCard
      { status: 200, json: { choices: [{ message: { content: '{"frame_type": "broken' } }] } },
      { status: 200, json: wrapDeepSeekFrame(validCard) },
      // 第 3 轮提交：含禁用抽象动词 → 静默重试 1 次 → 合法 ActionCard
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '命中抽象动词测试',
            tasks: [
              {
                temp_id: 't1',
                title: '整理年度总结附件',
                is_primary: true,
                micro_steps: [
                  { title: `${BANNED_ABSTRACT_VERBS[0]}并${BANNED_ABSTRACT_VERBS[1]}年度工作亮点`, est_minutes: 10 },
                  { title: `${BANNED_ABSTRACT_VERBS[7]}汇报所需全部心情`, est_minutes: 5 },
                ],
              },
            ],
          }),
        ),
      },
      { status: 200, json: wrapDeepSeekFrame(validCard) },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    await waitForHydration();

    // 1. 未披露 + 取消：0 请求，保留输入
    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('整理年度总结附件资料');
    await waitFor(() => expect(getActiveDialogOrBody().textContent).toContain('DeepSeek'));
    runComplianceSweep();
    clickButton(/暂不使用|取消|暂不同意|不同意/i, getActiveDialogOrBody());
    expect(stub.requests).toHaveLength(0);
    expect(getW1TextInput().value).toContain('整理年度总结附件资料');

    // 2. 确认披露但缺 Key：仍 0 请求，清晰提示缺 Key 且保留输入
    await submitW1InputText('整理年度总结附件资料');
    await waitFor(() => expect(getActiveDialogOrBody().textContent).toContain('DeepSeek'));
    clickButton(/同意|确认|继续|知道了/i, getActiveDialogOrBody());
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/Key|设置|配置/i);
    });
    expect(stub.requests).toHaveLength(0);
    expect(getW1TextInput().value).toContain('整理年度总结附件资料');

    // 3. 设置 Key 后提交触发 500 报错：清晰提示错误且保留输入
    await saveApiKeyViaUi('sk-s3-stress');
    await closeSettingsAndGoHome();
    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('整理年度总结附件资料');

    await waitFor(() => {
      expect(stub.requests).toHaveLength(1);
      expect(screen.getByRole('alert').textContent).toMatch(/失败|报错|重试|错误|稍后/);
    });
    expect(getW1TextInput().value).toContain('整理年度总结附件资料');
    expect(readEntities().tasks).toHaveLength(0);

    // 4. 重试提交：畸形 JSON 触发 1 次静默修复重试成功 → 取消确认卡零写入
    await submitW1InputText('整理年度总结附件资料');
    await waitFor(() => {
      expect(stub.requests).toHaveLength(3);
      expect(queryValueOrText('打开网盘新建年度总结附件文件夹')).toBeTruthy();
    });
    clickButton(/取消|放弃/i);
    await waitFor(() => {
      expect(queryValueOrText('打开网盘新建年度总结附件文件夹')).toBeNull();
    });
    expect(readEntities().tasks).toHaveLength(0);

    // 5. 再提交：抽象动词触发 1 次静默修复重试成功 → 再次取消确认卡零写入
    const modeBtn = screen.queryByRole('button', { name: /眼前一件事/ });
    if (modeBtn) fireEvent.click(modeBtn);
    await submitW1InputText('整理年度总结附件资料');
    await waitFor(() => {
      expect(stub.requests).toHaveLength(5);
      expect(queryValueOrText('打开网盘新建年度总结附件文件夹')).toBeTruthy();
    });
    clickButton(/取消|放弃/i);

    expect(readEntities().goals).toHaveLength(0);
    expect(readEntities().tasks).toHaveLength(0);
    expect(readEntities().microSteps).toHaveLength(0);
    runComplianceSweep();
  });

  it('S4: 离线全流程自治：断网/清 Key 后浏览「长期大目标」与「日常零散」、编辑背景摘要、父项删除二次确认级联删除、排入今日时段并完成正计时与撤销回退', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-21T11:00:00+08:00'));

    // 准备初始在线落库数据（1 个大目标 + 1 个日常零散任务）
    const seedStub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeSkeletonFrame({
            goalTitle: '考取普通话二级甲等',
            stages: [
              { temp_id: 's1', title: '阶段一：声韵母纠音', done_signal: '朗读 10 组对比词全对', recommended_first: true },
              { temp_id: 's2', title: '阶段二：命题说话练习', done_signal: '脱稿说满 3 分钟', recommended_first: false },
            ],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: 's1',
            summary: '初期背景：周末参加模考。',
            tasks: [
              {
                temp_id: 't1',
                title: '跟读平翘舌专项词表',
                is_primary: true,
                micro_steps: [
                  { title: '打开普通话App点开第 1 组平翘舌音频', est_minutes: 5 },
                  { title: '录音朗读前 20 个词并回听一遍', est_minutes: 5 },
                ],
              },
              { temp_id: 't2', title: '录制前后鼻音对比练习', is_primary: false },
            ],
          }),
        ),
      },
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '日常零散：提交本周体检预约表。',
            tasks: [
              {
                temp_id: 't_solo',
                title: '提交年度体检预约',
                is_primary: true,
                micro_steps: [
                  { title: '打开公司OA系统点开体检预约入口', est_minutes: 5 },
                  { title: '勾选下周三上午时段并点击提交', est_minutes: 5 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', seedStub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-s4-seed', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
    await submitW1InputText('考普通话二甲');
    await waitFor(() => expect(queryValueOrText('阶段一：声韵母纠音')).toBeTruthy());
    clickButton(/确认.*骨架|确认.*阶段|进入.*行动|下一步|确认/i);
    await waitFor(() => expect(queryValueOrText('跟读平翘舌专项词表')).toBeTruthy());
    clickButton(/确认落库|确认保存|确认创建|确认/i);
    await waitFor(() => expect(screen.getByRole('button', { name: /先存着/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /先存着/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('预约体检');
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '当前行动确认卡' })).toBeTruthy();
      expect(queryValueOrText('提交年度体检预约')).toBeTruthy();
    });
    clickButton(/确认落库|确认保存|确认创建|确认/i);
    await waitFor(() => expect(screen.getByRole('button', { name: /先存着/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /先存着/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // 切换至完全断网 + 无 Key
    const settingsScope = await openSettingsPanel();
    clickButton(/清除.*Key|清空.*Key|移除.*Key/i, settingsScope);
    await within(settingsScope).findByText(/已从本机清除/);
    await closeSettingsAndGoHome();

    const offlineFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', offlineFetch);
    await reloadApp();
    await waitForHydration();

    // 1. 离线浏览「长期大目标」与「日常零散」并编辑背景摘要
    await navigateToGoalsList();
    expect(document.body.textContent).toContain('考取普通话二级甲等');
    expect(document.body.textContent).toContain('日常零散');
    expect(document.body.textContent).toContain('提交年度体检预约');

    const goalBox = getContainerWithAction(/考取普通话二级甲等/, /编辑|摘要|背景|保存/i);
    const summaryInput = within(goalBox).queryByDisplayValue(/周末参加模考/) as HTMLTextAreaElement | null;
    if (summaryInput) {
      fireEvent.change(summaryInput, { target: { value: '离线更新摘要：改约下个月集中考普通话' } });
      const saveBtns = queryButtons(/保存/i, goalBox);
      if (saveBtns.length > 0) fireEvent.click(saveBtns[0]);
    } else {
      clickButton(/背景|摘要|编辑/i, goalBox);
      const field = await waitFor(() => screen.getByDisplayValue(/周末参加模考/));
      fireEvent.change(field, { target: { value: '离线更新摘要：改约下个月集中考普通话' } });
      clickButton(/保存/i, getActiveDialogOrBody());
    }
    await waitFor(() => {
      expect(readEntities().goals[0]?.background_summary).toBe('离线更新摘要：改约下个月集中考普通话');
    });

    // 2. 父项删除二次确认：取消不变 → 确认级联删除
    clickButton(/删除/, getContainerWithAction(/考取普通话二级甲等/, /删除/));
    await waitFor(() => expect(getActiveDialogOrBody().textContent).toMatch(/确认删除|确定删除|删除后/));
    clickButton(/取消/, getActiveDialogOrBody());
    expect(readEntities().goals).toHaveLength(1);

    clickButton(/删除/, getContainerWithAction(/考取普通话二级甲等/, /删除/));
    await waitFor(() => expect(getActiveDialogOrBody().textContent).toMatch(/确认删除|确定删除|删除后/));
    clickButton(/确认|确定/, getActiveDialogOrBody());
    await waitFor(() => {
      expect(readEntities().goals).toHaveLength(0);
    });

    await reloadApp();
    await navigateToGoalsList();
    expect(readEntities().goals).toHaveLength(0);
    expect(readEntities().stages).toHaveLength(0);
    expect(readEntities().tasks).toHaveLength(1);

    // 3. 离线排入今日时段 → 展开步骤启动正计时 → 完成 → 撤销回退
    const soloBox = getContainerWithAction(/提交年度体检预约/, /排入|放进今天|今日时段|加入时段/i);
    const slotSelect = within(soloBox).queryByRole('combobox') as HTMLSelectElement | null;
    if (slotSelect) {
      fireEvent.change(slotSelect, { target: { value: 'morning' } });
      clickButton(/加入今日时段|排入|放进今天|今日时段|加入时段/i, soloBox);
      await within(soloBox).findByText(/已加入今日「上午」/);
    } else {
      clickButton(/排入|放进今天|今日时段|加入时段/i, soloBox);
      await waitFor(() => expect(queryButtons(/上午/).length).toBeGreaterThan(0));
      clickButton(/上午/);
      if (screen.queryByRole('dialog') && queryButtons(/确认排入|确定|排入|放入/i).length > 0) {
        clickButton(/确认排入|确定|排入|放入/i);
      }
    }

    await navigateToTodaySchedule();
    await waitFor(() => expect(document.body.textContent).toContain('提交年度体检预约'));
    if (!screen.queryByText('打开公司OA系统点开体检预约入口')) {
      fireEvent.click(screen.getByText('提交年度体检预约'));
    }
    await waitFor(() => expect(document.body.textContent).toContain('打开公司OA系统点开体检预约入口'));

    clickButton(/开始这一步/, getContainerWithAction(/打开公司OA系统点开体检预约入口/, /开始这一步/));
    await waitFor(() => expect(document.body.textContent).toMatch(/00:0\d/));
    vi.advanceTimersByTime(65_000);
    await waitFor(() => expect(document.body.textContent).toMatch(/01:0[5-9]/));
    clickButton(/完成这一步/);
    await waitFor(() => {
      expect(queryButtons(/先休息一下|标记任务已完成/).length).toBeGreaterThan(0);
    });

    returnToAchievementViewIfNeeded();
    await waitFor(() => {
      const achievementText = getAchievementBarText();
      expect(achievementText).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
      expect(achievementText).toMatch(/(?<!\d)1\s*分钟/);
    });

    if (queryButtons(/撤销完成|撤销/).length === 0) {
      await navigateToGoalsList();
    }
    clickButton(/撤销完成|撤销/);
    await waitFor(() => {
      const step = readEntities().microSteps.find((s) => s.title.includes('打开公司OA系统'));
      expect(step?.status).toBe('paused');
      expect(step?.elapsed_seconds).toBeGreaterThanOrEqual(65);
      const achievementText = getAchievementBarText();
      expect(achievementText).toMatch(/(?<!\d)0\s*(?:步|项|个)/);
      expect(achievementText).toMatch(/(?<!\d)0\s*分钟/);
    });

    expect(offlineFetch).not.toHaveBeenCalled();
    runComplianceSweep();
  });

  it('S5: 跨日温和工作流：昨日已排入「今日时段」的未完成任务跨越系统日期后打开应用，验证零红色逾期/失败标签且可继续正计时与成就统计按新日期隔离', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-20T14:00:00+08:00'));

    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '跨日温和推进验证任务。',
            tasks: [
              {
                temp_id: 't1',
                title: '整理季度报销合集',
                is_primary: true,
                micro_steps: [
                  { title: '打开电子发票夹重命名第 1 张车票', est_minutes: 5 },
                  { title: '填入报销明细表第 2 行住宿金额', est_minutes: 6 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    seedSettings({ apiKey: 'sk-s5-crossday', disclosureAccepted: true });
    await reloadApp();
    await waitForHydration();

    // 第 1 天：创建任务并排入当日时段，完成第 1 步（保留第 2 步未完成）
    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('整理季度报销合集');
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '当前行动确认卡' })).toBeTruthy();
      expect(queryValueOrText('整理季度报销合集')).toBeTruthy();
    });
    clickButton(/确认落库|确认保存|确认创建|确认/i);

    await waitFor(() => expect(queryButtons(/放进今天的某个时段|先去今日时段|放进今天时段/).length).toBeGreaterThan(0));
    const exitDialog = getActiveDialogOrBody();
    if (queryButtons(/下午/, exitDialog).length > 0) {
      clickButton(/下午/, exitDialog);
    }
    clickButton(/放进今天的某个时段|先去今日时段|放进今天时段/, exitDialog);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await navigateToGoalsList();
    clickButton(/开始这一步/, getContainerWithAction(/打开电子发票夹重命名第 1 张车票/, /开始这一步/));
    await waitFor(() => expect(document.body.textContent).toMatch(/00:0\d/));
    vi.advanceTimersByTime(65_000);
    await waitFor(() => expect(document.body.textContent).toMatch(/01:0[5-9]/));
    clickButton(/完成这一步/);
    await waitFor(() => {
      expect(queryButtons(/先休息一下|标记任务已完成/).length).toBeGreaterThan(0);
    });

    returnToAchievementViewIfNeeded();
    await waitFor(() => {
      const achievementText = getAchievementBarText();
      expect(achievementText).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
      expect(achievementText).toMatch(/(?<!\d)1\s*分钟/);
    });

    // 跨越系统日期至次日（2026-11-21）并重启应用
    vi.setSystemTime(new Date('2026-11-21T09:30:00+08:00'));
    await reloadApp();
    await waitForHydration();

    // 验证次日今日成就条按新日期隔离归 0，且零红色逾期/失败/旧监控元素
    await waitFor(() => {
      const achievementText = getAchievementBarText();
      expect(achievementText).toMatch(/(?<!\d)0\s*(?:步|项|个)/);
      expect(achievementText).toMatch(/(?<!\d)0\s*分钟/);
    });
    runComplianceSweep();

    await navigateToGoalsList();
    expect(document.body.textContent).toContain('整理季度报销合集');
    expect(document.body.textContent).toContain('填入报销明细表第 2 行住宿金额');
    runComplianceSweep();

    // 在新的一天继续第 2 步正计时并完成
    clickButton(/开始这一步/, getContainerWithAction(/填入报销明细表第 2 行住宿金额/, /开始这一步/));
    await waitFor(() => expect(document.body.textContent).toMatch(/00:0\d/));
    vi.advanceTimersByTime(65_000);
    await waitFor(() => expect(document.body.textContent).toMatch(/01:0[5-9]/));
    clickButton(/完成这一步/);
    await waitFor(() => {
      expect(queryButtons(/先休息一下|标记任务已完成/).length).toBeGreaterThan(0);
    });

    returnToAchievementViewIfNeeded();
    await waitFor(() => {
      const achievementText = getAchievementBarText();
      expect(achievementText).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
      expect(achievementText).toMatch(/(?<!\d)1\s*分钟/);
    });

    const sessions = readEntities().stepSessions;
    const distinctDates = new Set(sessions.map((s) => s.session_date));
    expect(distinctDates.has('2026-11-20')).toBe(true);
    expect(distinctDates.has('2026-11-21')).toBe(true);
    runComplianceSweep();
  });

  it('S6: 数据隔离与生命周期终态：完成全部步骤触发任务完成确认 → 今日成就展开明细 → 清空业务数据保留 API Key → 清除 Key 后再次触发 AI 被拦截', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-21T15:00:00+08:00'));

    const stub = createDeepSeekFetchStub([
      {
        status: 200,
        json: wrapDeepSeekFrame(
          makeActionFrame({
            targetStageId: null,
            summary: '测试两步全完与数据隔离终态。',
            tasks: [
              {
                temp_id: 't1',
                title: '发布周会纪要',
                is_primary: true,
                micro_steps: [
                  { title: '打开纪要模板填入参会人名单', est_minutes: 5 },
                  { title: '复制结论清单发到项目群里', est_minutes: 5 },
                ],
              },
            ],
          }),
        ),
      },
    ]);
    vi.stubGlobal('fetch', stub.fetchMock);

    await renderApp();
    await waitForHydration();
    await saveApiKeyViaUi('sk-s6-lifecycle');
    await closeSettingsAndGoHome();

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('发布周会纪要');
    await waitFor(() => expect(getActiveDialogOrBody().textContent).toContain('DeepSeek'));
    clickButton(/同意|确认|继续|知道了/i, getActiveDialogOrBody());

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '当前行动确认卡' })).toBeTruthy();
      expect(queryValueOrText('发布周会纪要')).toBeTruthy();
    });
    clickButton(/确认落库|确认保存|确认创建|确认/i);
    await waitFor(() => expect(screen.getByRole('button', { name: /立刻开始第一步/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));

    // 完成第 1 步
    await waitFor(() => expect(document.body.textContent).toMatch(/00:0\d/));
    vi.advanceTimersByTime(65_000);
    await waitFor(() => expect(document.body.textContent).toMatch(/01:0[5-9]/));
    clickButton(/完成这一步/);

    // 温和进入第 2 步并完成
    await waitFor(() => expect(document.body.textContent).toContain('复制结论清单发到项目群里'));
    const nextStepBtns = queryButtons(/开始这一步|继续下一步|开始下一步/i);
    if (nextStepBtns.length > 0) {
      fireEvent.click(nextStepBtns[0]);
    } else {
      await navigateToGoalsList();
      clickButton(/开始这一步/, getContainerWithAction(/复制结论清单发到项目群里/, /开始这一步/));
    }
    await waitFor(() => expect(document.body.textContent).toMatch(/00:0\d/));
    vi.advanceTimersByTime(65_000);
    await waitFor(() => expect(document.body.textContent).toMatch(/01:0[5-9]/));
    clickButton(/完成这一步/);

    // 全部步骤勾完后，温和提示是否标记任务「已完成」，确认标记
    await waitFor(() => {
      expect(document.body.textContent).toMatch(/全部.*完成|标记.*已完成|完成.*任务/);
    });
    clickButton(/标记.*已完成|确认完成|完成任务|确认/i, getActiveDialogOrBody());
    await waitFor(() => {
      expect(readEntities().tasks[0]?.status).toBe('completed');
    });

    // 展开今日成就条明细，核对完成步数（2 步）与明细条目
    await waitFor(() => {
      returnToAchievementViewIfNeeded();
      expect(screen.getByRole('button', { name: /展开明细|收起明细/ })).toBeTruthy();
    });
    const expandBtns = queryButtons(/展开明细|展开|明细|详情/i);
    if (expandBtns.length > 0 && expandBtns[0].getAttribute('aria-expanded') !== 'true') {
      fireEvent.click(expandBtns[0]);
    }
    await waitFor(() => {
      const achievementText = getAchievementBarText();
      expect(achievementText).toMatch(/(?<!\d)2\s*(?:步|项|个)/);
      const bodyText = document.body.textContent ?? '';
      expect(bodyText).toContain('打开纪要模板填入参会人名单');
      expect(bodyText).toContain('复制结论清单发到项目群里');
    });
    runComplianceSweep();

    // 清空业务数据：保留 API Key 与披露状态
    const settingsScope = await openSettingsPanel();
    clickButton(/清空.*业务|清空.*数据|一键清空/i, settingsScope);
    if (/确认清空|确定清空|不可恢复/i.test(getActiveDialogOrBody().textContent ?? '')) {
      clickButton(/确认|确定/i, getActiveDialogOrBody());
    }
    await within(settingsScope).findByText(/已清空全部业务数据/);
    await reloadApp();
    await waitForHydration();

    expect(readEntities().tasks).toHaveLength(0);
    expect(readEntities().microSteps).toHaveLength(0);
    expect(readEntities().stepSessions).toHaveLength(0);
    expect(getRawSettingsJson() ?? '').toContain('sk-s6-lifecycle');
    const resetAchievementText = getAchievementBarText();
    expect(resetAchievementText).toMatch(/(?<!\d)0\s*(?:步|项|个)/);
    expect(resetAchievementText).toMatch(/(?<!\d)0\s*分钟/);

    // 再清除 API Key，之后发起 AI 必须被拦截（总请求保持为 1）
    const settingsAfterWipe = await openSettingsPanel();
    clickButton(/清除.*Key|清空.*Key|移除.*Key/i, settingsAfterWipe);
    await waitFor(() => {
      expect(getRawSettingsJson() ?? '').not.toContain('sk-s6-lifecycle');
    });
    await closeSettingsAndGoHome();

    fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
    await submitW1InputText('清除 Key 后的拦截验证');
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/Key|设置|配置/i);
    });
    expect(stub.requests).toHaveLength(1);
    expect(getW1TextInput().value).toContain('清除 Key 后的拦截验证');
    runComplianceSweep();
  });
});
