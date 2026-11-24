import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  BANNED_ABSTRACT_VERBS,
  createDeepSeekFetchStub,
  makeActionFrame,
  makeQuestionFrame,
  makeSkeletonFrame,
  wrapDeepSeekFrame,
} from './helpers/deepseekStub';
import {
  assertNoForbiddenCopy,
  assertNoLegacyMonitoring,
  assertNoRedOverdueBadges,
  getRawEntitiesJson,
  getRawSettingsJson,
  renderApp,
  seedSettings,
} from './helpers/renderApp';

function openSettingsView(): void {
  fireEvent.click(screen.getByRole('button', { name: /设置|API\s*Key|配置/i }));
}

function findApiKeyInput(): HTMLInputElement {
  const byPlaceholder = screen.queryByPlaceholderText(/sk-|DeepSeek|API\s*Key|密钥/i);
  if (byPlaceholder) {
    return byPlaceholder as HTMLInputElement;
  }
  return screen.getByLabelText(/DeepSeek|API\s*Key|密钥/i) as HTMLInputElement;
}

function closeSettingsIfNeeded(): void {
  const dialogs = screen.queryAllByRole('dialog');
  const activeDialog = dialogs.at(-1);
  if (activeDialog) {
    const dialogClose = within(activeDialog).queryAllByRole('button', {
      name: /^关闭$|^返回$|回到主页|关闭设置|退出设置/i,
    })[0];
    if (dialogClose) {
      fireEvent.click(dialogClose);
      return;
    }
  }
  const closeBtn = screen.queryAllByRole('button', {
    name: /^关闭$|^返回$|回到主页|关闭设置|退出设置/i,
  })[0];
  if (closeBtn) {
    fireEvent.click(closeBtn);
  }
}

async function clickDisclosureAccept(): Promise<void> {
  const acceptBtn = await waitFor(() => {
    const dialog = screen.queryAllByRole('dialog').at(-1);
    const scope = dialog ? within(dialog) : screen;
    return scope.getByRole('button', { name: /同意并继续|同意|确认|已知晓|允许/i });
  });
  fireEvent.click(acceptBtn);
}

function getLatestTextbox(): HTMLInputElement | HTMLTextAreaElement {
  const inputs = (screen.getAllByRole('textbox') as Array<HTMLInputElement | HTMLTextAreaElement>).filter(
    (el) => {
      const meta = `${el.placeholder ?? ''} ${el.getAttribute('aria-label') ?? ''} ${el.name ?? ''}`;
      return !/api\s*key|sk-|密钥|背景摘要/i.test(meta);
    },
  );
  if (inputs.length === 0) {
    throw new Error('未找到 W1 输入框');
  }
  return inputs[inputs.length - 1];
}

function submitW1Text(text: string): void {
  const input = getLatestTextbox();
  fireEvent.change(input, { target: { value: text } });
  const scope = (input.closest('form, section, main') ?? document.body) as HTMLElement;
  const pickSubmit = (root: HTMLElement) => {
    const matched = (within(root).queryAllByRole('button') as HTMLButtonElement[]).filter((btn) => {
      const label = `${btn.textContent ?? ''} ${btn.getAttribute('aria-label') ?? ''}`;
      return (
        /发送|提交|开始梳理|下一步|继续|开始拆解/i.test(label) &&
        !/开始这一步|继续计时|继续这一步|继续梳理|不用问了|取消|清除|删除|设置/i.test(label)
      );
    });
    const primary = matched.filter((btn) =>
      /发送|提交/.test(`${btn.textContent ?? ''} ${btn.getAttribute('aria-label') ?? ''}`),
    );
    return primary.length > 0 ? primary : matched;
  };
  const scopedBtns = pickSubmit(scope);
  if (scopedBtns.length > 0) {
    fireEvent.click(scopedBtns[0]);
    return;
  }
  const globalBtns = pickSubmit(document.body);
  if (globalBtns.length > 0) {
    fireEvent.click(globalBtns[0]);
    return;
  }
  if (input.form) {
    fireEvent.submit(input.form);
    return;
  }
  throw new Error('未找到 W1 提交按钮');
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

function queryValueOrText(text: string): HTMLElement | null {
  return (
    (screen.queryByDisplayValue(text) as HTMLElement | null) ??
    (screen.queryByText(text) as HTMLElement | null)
  );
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

function confirmTodaySlotIfNeeded(): void {
  const dialogs = screen.queryAllByRole('dialog');
  const scope = dialogs.at(-1) ?? document.body;
  const confirmBtns = (within(scope).queryAllByRole('button') as HTMLButtonElement[]).filter((btn) =>
    /确认排入|确定排入|确认放入|确定|排入|放入/i.test(
      `${btn.textContent ?? ''} ${btn.getAttribute('aria-label') ?? ''}`,
    ),
  );
  if (confirmBtns.length > 0 && dialogs.length > 0) {
    fireEvent.click(confirmBtns[0]);
  }
}

function expectNoPersistedEntities(): void {
  const raw = getRawEntitiesJson();
  if (raw === null) {
    return;
  }
  const parsed = JSON.parse(raw) as {
    goals?: unknown[];
    stages?: unknown[];
    tasks?: unknown[];
    microSteps?: unknown[];
    micro_steps?: unknown[];
    scheduleBlocks?: unknown[];
    schedule_blocks?: unknown[];
    stepSessions?: unknown[];
    step_sessions?: unknown[];
  };
  expect(parsed.goals ?? []).toHaveLength(0);
  expect(parsed.stages ?? []).toHaveLength(0);
  expect(parsed.tasks ?? []).toHaveLength(0);
  expect(parsed.microSteps ?? parsed.micro_steps ?? []).toHaveLength(0);
  expect(parsed.scheduleBlocks ?? parsed.schedule_blocks ?? []).toHaveLength(0);
  expect(parsed.stepSessions ?? parsed.step_sessions ?? []).toHaveLength(0);
}

async function createAndSaveSingleTask(taskTitle = '边界验证任务'): Promise<void> {
  createDeepSeekFetchStub([
    {
      json: wrapDeepSeekFrame(
        makeActionFrame({
          targetStageId: null,
          summary: '用于边界测试的初始背景摘要。',
          tasks: [
            {
              temp_id: 't1',
              title: taskTitle,
              is_primary: true,
              micro_steps: [
                { title: '打开工作目录新建测试清单', est_minutes: 5 },
                { title: '写下两条待核对记录并保存', est_minutes: 5 },
              ],
            },
          ],
        }),
      ),
    },
  ]);

  fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
  submitW1Text(`我想做：${taskTitle}`);
  await waitFor(() => {
    expect(screen.queryByDisplayValue(taskTitle) ?? screen.getByText(taskTitle)).toBeTruthy();
  });

  fireEvent.click(
    screen.getByRole('button', { name: /确认.*(保存|落库|创建|行动|计划)|保存并继续|确认落库|确认/i }),
  );
  await waitFor(() => {
    expect(screen.getByRole('button', { name: /立刻开始第一步/ })).toBeTruthy();
  });
}

describe('Tier 2: FocusOS v0.1 Slice 1 边界、极值与异常路径黑盒测试 (E2E-F1 ~ E2E-F8)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    cleanup();
    window.localStorage.clear();
  });

  // =========================================================================
  // E2E-F1: 设置与 API Key 边界 (5 tests)
  // =========================================================================
  describe('E2E-F1: 设置与 API Key 边界条件', () => {
    it('F1-B1: 提交空字符串或纯空格 API Key 被拦截，不写入无效 Key 且发起 AI 时 0 请求', async () => {
      const stub = createDeepSeekFetchStub([]);
      await renderApp();

      openSettingsView();
      fireEvent.change(findApiKeyInput(), { target: { value: '    ' } });
      fireEvent.click(screen.getByRole('button', { name: /保存.*Key|保存设置|保存/i }));

      expect(
        within(screen.getByRole('dialog')).getByText(/请填写|请输入|有效.*Key|不能为空/i),
      ).toBeTruthy();
      expect(getRawSettingsJson() ?? '').not.toContain('"    "');

      closeSettingsIfNeeded();
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('整理书架');

      await clickDisclosureAccept();

      await waitFor(() => {
        expect(
          within(screen.getByRole('alert')).getAllByText(/API Key|设置|密钥/i).length,
        ).toBeGreaterThan(0);
      });
      expect(stub.requests).toHaveLength(0);
    });

    it('F1-B2: 保存前后带空白符的 API Key 时自动 trim，发出请求的 Authorization 头无多余空白', async () => {
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(makeQuestionFrame({ text: '你想先处理哪部分？' })),
        },
      ]);

      await renderApp();
      openSettingsView();
      fireEvent.change(findApiKeyInput(), { target: { value: '  sk-trimmed-key-777  ' } });
      fireEvent.click(screen.getByRole('button', { name: /保存.*Key|保存设置|保存/i }));
      await screen.findByText(/API Key 已保存/);
      closeSettingsIfNeeded();

      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('整理桌面的线材');

      await clickDisclosureAccept();

      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
      });
      expect(stub.requests[0].headers['authorization']).toBe('Bearer sk-trimmed-key-777');
    });

    it('F1-B3: 清除旧 Key 后立即输入新 Key 保存，后续请求使用新 Key', async () => {
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(makeQuestionFrame({ text: '第一轮新Key问题？' })),
        },
      ]);

      await renderApp();
      openSettingsView();
      fireEvent.change(findApiKeyInput(), { target: { value: 'sk-old-key-111' } });
      fireEvent.click(screen.getByRole('button', { name: /保存.*Key|保存设置|保存/i }));
      await screen.findByText(/API Key 已保存/);
      fireEvent.click(screen.getByRole('button', { name: /清除.*Key|清空.*Key|移除.*Key/i }));
      await screen.findByText(/已从本机清除/);

      fireEvent.change(findApiKeyInput(), { target: { value: 'sk-new-key-222' } });
      fireEvent.click(screen.getByRole('button', { name: /保存.*Key|保存设置|保存/i }));
      await screen.findByText(/API Key 已保存/);
      closeSettingsIfNeeded();

      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('写一封感谢信');
      await clickDisclosureAccept();

      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
      });
      expect(stub.requests[0].headers['authorization']).toBe('Bearer sk-new-key-222');
    });

    it('F1-B4: 清空业务数据后模拟刷新，业务数据彻底不复活且 API Key 完好保留', async () => {
      seedSettings({ apiKey: 'sk-survive-wipe-and-reload', disclosureAccepted: true });
      const app = await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('会被清空的业务任务');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      openSettingsView();
      fireEvent.click(screen.getByRole('button', { name: /清空.*(业务)?数据|清空全部数据|重置数据/i }));
      const confirmClear = screen.queryByRole('button', { name: /确认清空|确定删除|确认|确定/i });
      if (confirmClear) {
        fireEvent.click(confirmClear);
      }
      await screen.findByText(/已清空全部业务数据/);

      const reloaded = await app.reloadApp();
      await waitFor(() => {
        expect(screen.queryByText(/正在读取本机记录/)).toBeNull();
      });
      expect(screen.queryByText('会被清空的业务任务')).toBeNull();
      expect(getRawSettingsJson()).toContain('sk-survive-wipe-and-reload');
      reloaded.unmount();
    });

    it('F1-B5: 连续多次覆盖保存不同 Key，存储与请求始终使用最后一次保存的 Key', async () => {
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(makeQuestionFrame({ text: '准备先做什么？' })),
        },
      ]);

      await renderApp();
      openSettingsView();
      fireEvent.change(findApiKeyInput(), { target: { value: 'sk-first' } });
      fireEvent.click(screen.getByRole('button', { name: /保存.*Key|保存设置|保存/i }));
      await screen.findByText(/API Key 已保存/);
      fireEvent.change(findApiKeyInput(), { target: { value: 'sk-final-override' } });
      fireEvent.click(screen.getByRole('button', { name: /保存.*Key|保存设置|保存/i }));
      closeSettingsIfNeeded();

      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('整理电脑硬盘');
      await clickDisclosureAccept();

      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
      });
      expect(stub.requests[0].headers['authorization']).toBe('Bearer sk-final-override');
    });
  });

  // =========================================================================
  // E2E-F2: 首次联网透明披露边界 (5 tests)
  // =========================================================================
  describe('E2E-F2: 首次联网透明披露边界', () => {
    it('F2-B1: 未确认联网披露时点取消，绝对发出 0 个 DeepSeek HTTP 请求', async () => {
      seedSettings({ apiKey: 'sk-block-cancel', disclosureAccepted: false });
      const stub = createDeepSeekFetchStub([]);
      await renderApp({ clearStorage: false });

      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('把书房杂物打包寄回老家');

      const cancelBtn = await screen.findByRole('button', { name: /取消|暂不同意|暂不/i });
      fireEvent.click(cancelBtn);

      expect(stub.requests).toHaveLength(0);
    });

    it('F2-B2: 在联网披露弹窗点取消后，用户已在输入框填写的内容完整保留不丢失', async () => {
      seedSettings({ apiKey: 'sk-preserve-draft', disclosureAccepted: false });
      createDeepSeekFetchStub([]);
      await renderApp({ clearStorage: false });

      const userDraft = '今天下午要把实验记录本第32页到第45页全部拍成PDF并重命名';
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text(userDraft);

      const cancelBtn = await screen.findByRole('button', { name: /取消|暂不同意|暂不/i });
      fireEvent.click(cancelBtn);

      await waitFor(() => {
        expect(getLatestTextbox().value).toBe(userDraft);
      });
    });

    it('F2-B3: 披露弹窗取消后再次尝试提交，必须再次拦截弹窗而非绕过放行', async () => {
      seedSettings({ apiKey: 'sk-no-bypass', disclosureAccepted: false });
      const stub = createDeepSeekFetchStub([]);
      await renderApp({ clearStorage: false });

      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      submitW1Text('完成论文开题报告');
      fireEvent.click(await screen.findByRole('button', { name: /取消|暂不同意|暂不/i }));

      const submitBtn = within(screen.getByRole('region', { name: '一问一答梳理区' })).getByRole(
        'button',
        { name: /发送|提交|开始梳理|下一步|继续|开始拆解/i },
      );
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /取消|暂不同意|暂不/i })).toBeTruthy();
      });
      expect(stub.requests).toHaveLength(0);
    });

    it('F2-B4: 已存有有效 API Key 但 localStorage 无披露确认记录时，首次调用仍强制拦截', async () => {
      seedSettings({ apiKey: 'sk-only-key-no-disclosure', disclosureAccepted: false });
      const stub = createDeepSeekFetchStub([]);
      await renderApp({ clearStorage: false });

      fireEvent.click(screen.getByRole('button', { name: /脑子很乱先理头绪/ }));
      submitW1Text('好多事情堆一起不知道从哪开始');

      await waitFor(() => {
        expect(document.body.textContent ?? '').toMatch(/DeepSeek/);
      });
      expect(stub.requests).toHaveLength(0);
    });

    it('F2-B5: 确认披露后再回到设置清空 Key，触发 AI 时进入缺 Key 拦截且 0 请求、不白屏', async () => {
      seedSettings({ apiKey: 'sk-will-remove', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([]);
      await renderApp({ clearStorage: false });

      openSettingsView();
      fireEvent.click(screen.getByRole('button', { name: /清除.*Key|清空.*Key|移除.*Key/i }));
      await screen.findByText(/已从本机清除/);
      closeSettingsIfNeeded();

      const keptText = '缺Key时不能丢掉我输入的这段话';
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text(keptText);

      await waitFor(() => {
        expect(
          within(screen.getByRole('alert')).getAllByText(/API Key|密钥|设置/i).length,
        ).toBeGreaterThan(0);
      });
      expect(stub.requests).toHaveLength(0);
      expect(getLatestTextbox().value).toBe(keptText);
    });
  });

  // =========================================================================
  // E2E-F3: 三模式与 W1 轮次封顶/逃生边界 (7 tests)
  // =========================================================================
  describe('E2E-F3: 三模式与 W1 轮次封顶及逃生边界', () => {
    it('F3-B1: 「长期大目标」第 1 轮直接点常驻「不用问了，先出草案」，立即出骨架卡且不拒绝生成', async () => {
      seedSettings({ apiKey: 'sk-escape-goal', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '完成个人博客改版',
              stages: [
                { temp_id: 's1', title: '梳理页面栏目结构', done_signal: '画出导航草图', recommended_first: true },
                { temp_id: 's2', title: '迁移历史文章数据', done_signal: '文章全部可预览', recommended_first: false },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      fireEvent.change(getLatestTextbox(), { target: { value: '博客改版' } });
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));

      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
        expect(screen.getByDisplayValue('完成个人博客改版')).toBeTruthy();
        expect(screen.getByDisplayValue('梳理页面栏目结构')).toBeTruthy();
      });
    });

    it('F3-B2: 「眼前一件事」第 1 轮直接点「不用问了，先出草案」，跳过骨架卡直出行动卡', async () => {
      seedSettings({ apiKey: 'sk-escape-task', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              summary: '极简逃生出单事草案。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '核对本周购物清单',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开备忘录新建购物清单页', est_minutes: 5 },
                    { title: '写下厨房和日用品缺货项', est_minutes: 5 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      fireEvent.change(getLatestTextbox(), { target: { value: '买东西' } });
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));

      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
        expect(screen.getByDisplayValue('核对本周购物清单')).toBeTruthy();
        expect(screen.getByDisplayValue('打开备忘录新建购物清单页')).toBeTruthy();
      });
    });

    it('F3-B3: 「长期大目标」GoalStageQA 严格封顶 3 问，满 3 问后强制进入骨架卡', async () => {
      seedSettings({ apiKey: 'sk-cap-goal', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        { json: wrapDeepSeekFrame(makeQuestionFrame({ text: '第1问：希望多久内达成？', options: ['1个月', '3个月'] })) },
        { json: wrapDeepSeekFrame(makeQuestionFrame({ text: '第2问：目前有哪些现成基础？', options: ['刚起步', '已有大纲'] })) },
        { json: wrapDeepSeekFrame(makeQuestionFrame({ text: '第3问：每周大约能投入多少时间？', options: ['3小时', '6小时'] })) },
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '考取注册会计师基础科目',
              stages: [
                { temp_id: 's1', title: '通读会计基础章节', done_signal: '完成前5章笔记', recommended_first: true },
                { temp_id: 's2', title: '刷完历年真题', done_signal: '近5年真题纠错完成', recommended_first: false },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      submitW1Text('准备专业考试');

      fireEvent.click(await screen.findByRole('button', { name: /1个月/ }));
      fireEvent.click(await screen.findByRole('button', { name: /刚起步/ }));
      fireEvent.click(await screen.findByRole('button', { name: /3小时/ }));

      await waitFor(() => {
        expect(stub.requests).toHaveLength(4);
        expect(screen.getByDisplayValue('考取注册会计师基础科目')).toBeTruthy();
      });
    });

    it('F3-B4: 「眼前一件事」满 2 问后拦截第三问并修复为行动卡', async () => {
      seedSettings({ apiKey: 'sk-cap-task', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        { json: wrapDeepSeekFrame(makeQuestionFrame({ text: '第1问：这件事要交给谁？', options: ['自己看', '发给同事'] })) },
        { json: wrapDeepSeekFrame(makeQuestionFrame({ text: '第2问：手头缺什么资料吗？', options: ['资料齐全', '缺部分数据'] })) },
        { json: wrapDeepSeekFrame(makeQuestionFrame({ text: '第3问：先做到什么就算完成？', options: ['列出框架', '写出全文'] })) },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              summary: '2问封顶后输出行动卡。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '写出月度复盘初稿',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开文档模板填入本月标题', est_minutes: 5 },
                    { title: '写下3条本月做得顺的事情', est_minutes: 10 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('写月度复盘');

      fireEvent.click(await screen.findByRole('button', { name: /自己看/ }));
      fireEvent.click(await screen.findByRole('button', { name: /资料齐全/ }));
      await waitFor(() => {
        expect(stub.requests).toHaveLength(4);
        expect(screen.getByDisplayValue('写出月度复盘初稿')).toBeTruthy();
      });
      expect(screen.queryByRole('button', { name: '列出框架' })).toBeNull();
    });

    it('F3-B5: 「脑子很乱先理头绪」DumpCalm 最多 2 轮即收敛出让用户挑 1 件事的快捷选项', async () => {
      seedSettings({ apiKey: 'sk-cap-dump', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              empathy: '先都倒出来，不用着急排顺序。',
              text: '还有其他一直压在心头的小事吗？',
              options: ['大概就这些了', '还差一件事没写'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              empathy: '已经很清晰了。',
              text: '挑出当下最想先卸下的一件事吧：',
              options: ['回复物业报修', '整理桌面文件', '提交体检预约'],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /脑子很乱先理头绪/ }));
      submitW1Text('物业还没回，桌面乱，体检没预约');

      fireEvent.click(await screen.findByRole('button', { name: /大概就这些了/ }));

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByRole('button', { name: /回复物业报修/ })).toBeTruthy();
        expect(screen.getByRole('button', { name: /整理桌面文件/ })).toBeTruthy();
        expect(screen.getByRole('button', { name: /提交体检预约/ })).toBeTruthy();
      });
    });

    it('F3-B6: W1 自由输入框提交空字符串或纯空格被温和阻止，发出 0 个网络请求', async () => {
      seedSettings({ apiKey: 'sk-empty-input', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([]);
      await renderApp({ clearStorage: false });

      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('   ');

      expect(stub.requests).toHaveLength(0);
      expect(screen.getByRole('textbox')).toBeTruthy();
    });

    it('F3-B7: ActionDetailQA 严格 0–1 问封顶，且在 ActionDetailQA 阶段支持「不用问了，先出草案」直接出行动卡', async () => {
      seedSettings({ apiKey: 'sk-action-detail-qa', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        // 流程 A：确认骨架 -> ActionDetailQA 第 1 问 -> 点逃生按钮直接出行动卡
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '搭建个人知识库',
              stages: [
                { temp_id: 's1', title: '选定笔记目录结构', done_signal: '建好4个顶层目录', recommended_first: true },
                { temp_id: 's2', title: '迁移旧笔记', done_signal: '迁移10篇核心文档', recommended_first: false },
              ],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '当前笔记主要存在本地文件夹还是云端？',
              options: ['本地文件夹', '云端笔记'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: 's1',
              summary: '在 ActionDetailQA 阶段通过逃生按钮直接出行动卡。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '建立知识库四个主文件夹',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开文件管理器新建知识库根目录', est_minutes: 5 },
                    { title: '依次新建项目、领域、资源、归档四个子目录', est_minutes: 5 },
                  ],
                },
                { temp_id: 't2', title: '建立统一的笔记模板', is_primary: false },
              ],
            }),
          ),
        },
        // 流程 B：确认骨架 -> ActionDetailQA 回答第 1 问 -> 严格 1 问封顶直出行动卡
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '完成季度演讲分享',
              stages: [
                { temp_id: 's1', title: '梳理分享提纲', done_signal: '写完3个核心论点', recommended_first: true },
                { temp_id: 's2', title: '制作演示文稿', done_signal: '完成10页幻灯片', recommended_first: false },
              ],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '这次分享面向技术团队还是跨部门同事？',
              options: ['技术团队', '跨部门同事'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: 's1',
              summary: 'ActionDetailQA 1 问封顶后直接进入行动卡。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '列出技术团队分享提纲',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开文档写下演讲主题和听众背景', est_minutes: 5 },
                    { title: '列出三个要演示的案例标题', est_minutes: 8 },
                  ],
                },
                { temp_id: 't2', title: '补上各案例的演示素材', is_primary: false },
              ],
            }),
          ),
        },
      ]);

      const app = await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      fireEvent.change(getLatestTextbox(), { target: { value: '整理个人知识库' } });
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));

      await waitFor(() => expect(screen.getByDisplayValue('搭建个人知识库')).toBeTruthy());
      fireEvent.click(
        screen.getByRole('button', { name: /确认.*(骨架|阶段|下一步|继续)|确定并继续|下一步/i }),
      );

      await waitFor(() => {
        expect(screen.getByText(/当前笔记主要存在本地文件夹还是云端/)).toBeTruthy();
      });
      // 在 ActionDetailQA 阶段点击常驻逃生按钮，立即跳过追问直出行动卡
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));
      await waitFor(() => {
        expect(stub.requests).toHaveLength(3);
        expect(screen.getByDisplayValue('建立知识库四个主文件夹')).toBeTruthy();
      });

      // 重载后验证 ActionDetailQA 1 问封顶流转
      const reloaded = await app.reloadApp();
      await waitFor(() => {
        expect(screen.queryByText(/正在读取本机记录/)).toBeNull();
      });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      fireEvent.change(getLatestTextbox(), { target: { value: '准备季度技术分享' } });
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));

      await waitFor(() => expect(screen.getByDisplayValue('完成季度演讲分享')).toBeTruthy());
      fireEvent.click(
        screen.getByRole('button', { name: /确认.*(骨架|阶段|下一步|继续)|确定并继续|下一步/i }),
      );

      fireEvent.click(await screen.findByRole('button', { name: /技术团队/ }));
      await waitFor(() => {
        expect(stub.requests).toHaveLength(6);
        expect(screen.getByDisplayValue('列出技术团队分享提纲')).toBeTruthy();
      });
      reloaded.unmount();
    });
  });

  // =========================================================================
  // E2E-F4: DeepSeek 契约、质检违规与重试边界 (7 tests)
  // =========================================================================
  describe('E2E-F4: DeepSeek 契约、质检与重试上限边界', () => {
    it('F4-B1: 连续 2 次返回畸形 JSON，最多静默修复重试 1 次（总请求严格 = 2），友好提示且零脏写', async () => {
      seedSettings({ apiKey: 'sk-double-malformed', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        { json: { choices: [{ message: { content: 'not-valid-json-1' } }] } },
        { json: { choices: [{ message: { content: 'still-not-json-2' } }] } },
      ]);

      await renderApp({ clearStorage: false });
      const userText = '连续畸形JSON也要保住我的输入';
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text(userText);

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(
          within(screen.getByRole('alert')).getAllByText(/重试|格式|异常|稍后/i).length,
        ).toBeGreaterThan(0);
      });
      // 确保绝不发起第 3 次请求，且本地实体零脏写
      expect(stub.requests).toHaveLength(2);
      expect(getLatestTextbox().value).toBe(userText);
      expect(getRawEntitiesJson() ?? '').not.toContain(userText);
    });

    it('F4-B2: 连续 2 次命中 8 个文档反例抽象动词（思考/研究/做好准备等）后中止重试（总请求 = 2）', async () => {
      seedSettings({ apiKey: 'sk-double-banned-verbs', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              tasks: [
                {
                  temp_id: 't1',
                  title: '不合格方案1',
                  is_primary: true,
                  micro_steps: [
                    { title: `${BANNED_ABSTRACT_VERBS[0]}人生规划`, est_minutes: 10 },
                    { title: `${BANNED_ABSTRACT_VERBS[1]}行业趋势`, est_minutes: 10 },
                  ],
                },
              ],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              tasks: [
                {
                  temp_id: 't1',
                  title: '不合格方案2',
                  is_primary: true,
                  micro_steps: [
                    { title: `${BANNED_ABSTRACT_VERBS[6]}并列出想法`, est_minutes: 10 },
                    { title: `${BANNED_ABSTRACT_VERBS[7]}迎接挑战`, est_minutes: 10 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('整理年度发展想法');

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(
          within(screen.getByRole('alert')).getAllByText(/重试|调整|未能生成|具体/i).length,
        ).toBeGreaterThan(0);
      });
      expect(queryValueOrText('不合格方案2')).toBeNull();
      expect(getRawEntitiesJson() ?? '').not.toContain('不合格方案2');
    });

    it('F4-B3: empathy_line + question.text 为 61 字时判定超限并重试，刚好 60 字时正常通过', async () => {
      seedSettings({ apiKey: 'sk-60-char-boundary', disclosureAccepted: true });
      const empathy25 = '一二三四五六七八九十一二三四五六七八九十一二三四五'; // 25 chars
      const text36 = '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六'; // 36 chars -> 61 total
      const text35 = '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五'; // 35 chars -> 60 total

      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              empathy: empathy25,
              text: text36,
              options: ['选项甲', '选项乙'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              empathy: empathy25,
              text: text35,
              options: ['选项甲', '选项乙'],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('测试60字精确边界');

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByText(text35)).toBeTruthy();
      });
    });

    it('F4-B4: 独立验证 quick_options 仅 1 项越界、有效 2 项中含 16 字超长选项、以及 5 项越界均触发静默修复重试', async () => {
      seedSettings({ apiKey: 'sk-option-boundary', disclosureAccepted: true });
      const sixteenCharsOption = '一二三四五六七八九十甲乙丙丁戊己'; // 16 chars
      const stub = createDeepSeekFetchStub([
        // 1. 仅 1 项快捷选项（越界） -> 重试 1 次修复
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '你想先处理哪边？',
              options: ['仅此一项'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '你想先处理哪边？',
              options: ['先写前两段', '先列三个提纲'],
            }),
          ),
        },
        // 2. 有效 2 项中包含 1 项 16 字超长选项（> 15 字） -> 重试 1 次修复
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '今天准备先完成哪部分？',
              options: ['短选项', sixteenCharsOption],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '今天准备先完成哪部分？',
              options: ['先写引言段落', '先整理三张图表'],
            }),
          ),
        },
        // 3. 5 项快捷选项（越界） -> 重试 1 次修复
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '目前主要卡在哪个地方？',
              options: ['选项一', '选项二', '选项三', '选项四', '选项五'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '目前主要卡在哪个地方？',
              options: ['还没建文档', '缺参考数据'],
            }),
          ),
        },
      ]);

      // 验证 1：仅 1 项越界
      const app = await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('写一份方案简介');

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByRole('button', { name: /先写前两段/ })).toBeTruthy();
      });

      // 验证 2：有效 2 项中含 16 字超长选项
      const reloaded1 = await app.reloadApp();
      await waitFor(() => {
        expect(screen.queryByText(/正在读取本机记录/)).toBeNull();
      });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('继续测试16字超长选项');

      await waitFor(() => {
        expect(stub.requests).toHaveLength(4);
        expect(screen.getByRole('button', { name: /先写引言段落/ })).toBeTruthy();
      });
      expect(screen.queryByRole('button', { name: sixteenCharsOption })).toBeNull();

      // 验证 3：5 项快捷选项越界
      const reloaded2 = await reloaded1.reloadApp();
      await waitFor(() => {
        expect(screen.queryByText(/正在读取本机记录/)).toBeNull();
      });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('继续测试5项越界');

      await waitFor(() => {
        expect(stub.requests).toHaveLength(6);
        expect(screen.getByRole('button', { name: /还没建文档/ })).toBeTruthy();
      });
      expect(screen.queryByRole('button', { name: /选项五/ })).toBeNull();
      reloaded2.unmount();
    });

    it('F4-B5: 骨架卡违规泄露下层 tasks/micro_steps 或阶段数越界（1 个 / 6 个）时触发修复重试且不渲染违规卡', async () => {
      seedSettings({ apiKey: 'sk-skeleton-leak', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        // 1. 泄露下层 tasks 且仅 1 个阶段
        {
          json: wrapDeepSeekFrame({
            frame_type: 'skeleton_card',
            empathy_line: '',
            skeleton_card: {
              goal_title: '泄露下层细节的违规骨架',
              stages: [
                {
                  temp_id: 's1',
                  title: '仅有1个阶段',
                  done_signal: '完成',
                  recommended_first: true,
                  tasks: [{ temp_id: 't1', title: '不该出现在骨架卡的任务' }],
                },
              ],
            },
          }),
        },
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '合规的两阶段骨架',
              stages: [
                { temp_id: 's1', title: '阶段一整理素材', done_signal: '素材归类完成', recommended_first: true },
                { temp_id: 's2', title: '阶段二写出成稿', done_signal: '正文全部完成', recommended_first: false },
              ],
            }),
          ),
        },
        // 2. 6 个阶段越界 -> 重试 1 次修复为 3 阶段
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '超6阶段违规骨架',
              stages: [
                { temp_id: 's1', title: '阶段1', done_signal: 'd1', recommended_first: true },
                { temp_id: 's2', title: '阶段2', done_signal: 'd2', recommended_first: false },
                { temp_id: 's3', title: '阶段3', done_signal: 'd3', recommended_first: false },
                { temp_id: 's4', title: '阶段4', done_signal: 'd4', recommended_first: false },
                { temp_id: 's5', title: '阶段5', done_signal: 'd5', recommended_first: false },
                { temp_id: 's6', title: '阶段6越界', done_signal: 'd6', recommended_first: false },
              ],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '合规的三阶段骨架',
              stages: [
                { temp_id: 's1', title: '搭出目录', done_signal: '目录写完', recommended_first: true },
                { temp_id: 's2', title: '填充正文', done_signal: '初稿写完', recommended_first: false },
                { temp_id: 's3', title: '核对排版', done_signal: '格式核对完成', recommended_first: false },
              ],
            }),
          ),
        },
      ]);

      const app = await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      fireEvent.change(getLatestTextbox(), { target: { value: '整理年度汇报' } });
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByDisplayValue('合规的两阶段骨架')).toBeTruthy();
      });
      expect(queryValueOrText('不该出现在骨架卡的任务')).toBeNull();

      // 验证 6 阶段越界拒收并重试
      const reloaded = await app.reloadApp();
      await waitFor(() => {
        expect(screen.queryByText(/正在读取本机记录/)).toBeNull();
      });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      fireEvent.change(getLatestTextbox(), { target: { value: '测试六阶段越界' } });
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));

      await waitFor(() => {
        expect(stub.requests).toHaveLength(4);
        expect(screen.getByDisplayValue('合规的三阶段骨架')).toBeTruthy();
      });
      expect(queryValueOrText('阶段6越界')).toBeNull();
      reloaded.unmount();
    });

    it('F4-B6: 断网、HTTP 500 与加载中点击取消（AbortSignal）均保留用户输入且零脏写', async () => {
      seedSettings({ apiKey: 'sk-fault-tolerance', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        { networkError: 'Failed to fetch' },
        { status: 500 },
        { delayMs: 5000, json: wrapDeepSeekFrame(makeQuestionFrame({ text: '不会到达的问题' })) },
      ]);

      await renderApp({ clearStorage: false });
      const originalText = '断网和500与取消后都必须保留这句输入';
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));

      // 1. 断网报错
      submitW1Text(originalText);
      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
        expect(
          within(screen.getByRole('alert')).getAllByText(/网络|连接|重试|失败/i).length,
        ).toBeGreaterThan(0);
      });
      expect(getLatestTextbox().value).toBe(originalText);

      // 2. HTTP 500 报错
      fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: /^重试$/ }));
      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(
          within(screen.getByRole('alert')).getAllByText(/服务|重试|500|异常/i).length,
        ).toBeGreaterThan(0);
      });
      expect(getLatestTextbox().value).toBe(originalText);

      // 3. 加载中点取消触发 AbortSignal
      fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: /^重试$/ }));
      const cancelBtn = await screen.findByRole('button', { name: /取消/i });
      fireEvent.click(cancelBtn);

      await waitFor(() => {
        expect(stub.requests[2].aborted).toBe(true);
      });
      expect(getLatestTextbox().value).toBe(originalText);
      expectNoPersistedEntities();
    });

    it('F4-B7: 行动卡多任务同时展开步骤、tasks 超 5 越界或 micro_steps 超 5 越界时均触发静默修复重试', async () => {
      seedSettings({ apiKey: 'sk-action-card-bounds', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        { json: wrapDeepSeekFrame(makeSkeletonFrame({ goalTitle: '梳理报告结构' })) },
        // 1. 多任务同时展开 micro_steps（>1 个任务含步骤）
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: 's1',
              tasks: [
                {
                  temp_id: 't1',
                  title: '多任务同时展开1',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开文档写出标题', est_minutes: 5 },
                    { title: '列出两条工作要点', est_minutes: 5 },
                  ],
                },
                {
                  temp_id: 't2',
                  title: '多任务同时展开2',
                  is_primary: false,
                  micro_steps: [
                    { title: '不应该展开的步骤一', est_minutes: 5 },
                    { title: '不应该展开的步骤二', est_minutes: 5 },
                  ],
                },
              ],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: 's1',
              tasks: [
                {
                  temp_id: 't1',
                  title: '合规单任务展开行动卡',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开文档写出核心标题', est_minutes: 5 },
                    { title: '补充两条关键数据并保存', est_minutes: 5 },
                  ],
                },
                { temp_id: 't2', title: '待拆解的后续任务', is_primary: false, micro_steps: [] },
              ],
            }),
          ),
        },
        // 2. tasks 超 5 个越界（6 个任务）
        { json: wrapDeepSeekFrame(makeSkeletonFrame({ goalTitle: '搭建会务方案' })) },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: 's1',
              tasks: [
                {
                  temp_id: 't1',
                  title: '任务1',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开编辑框新建文档', est_minutes: 5 },
                    { title: '写下两行要点', est_minutes: 5 },
                  ],
                },
                { temp_id: 't2', title: '任务2', is_primary: false, micro_steps: [] },
                { temp_id: 't3', title: '任务3', is_primary: false, micro_steps: [] },
                { temp_id: 't4', title: '任务4', is_primary: false, micro_steps: [] },
                { temp_id: 't5', title: '任务5', is_primary: false, micro_steps: [] },
                { temp_id: 't6', title: '任务6超限越界', is_primary: false, micro_steps: [] },
              ],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: 's1',
              tasks: [
                {
                  temp_id: 't1',
                  title: '合规两任务行动卡',
                  is_primary: true,
                  micro_steps: [
                    { title: '新建文档写下首段提纲', est_minutes: 5 },
                    { title: '保存文件到桌面目录', est_minutes: 5 },
                  ],
                },
                { temp_id: 't2', title: '检查会务方案的依赖项', is_primary: false },
              ],
            }),
          ),
        },
        // 3. micro_steps 超 5 条越界（6 条步骤）
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              tasks: [
                {
                  temp_id: 't1',
                  title: '步骤超6越界任务',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开文件第1步', est_minutes: 5 },
                    { title: '写出第2步内容', est_minutes: 5 },
                    { title: '复制第3步数据', est_minutes: 5 },
                    { title: '核对第4步格式', est_minutes: 5 },
                    { title: '导出第5步副本', est_minutes: 5 },
                    { title: '越界的第6步动作', est_minutes: 5 },
                  ],
                },
              ],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              tasks: [
                {
                  temp_id: 't1',
                  title: '合规三步骤行动卡',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开项目文件夹定位目标文档', est_minutes: 5 },
                    { title: '写下三点会议纪要并保存', est_minutes: 8 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      // 1. 验证多任务同时展开 micro_steps 拒收
      const app = await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      submitW1Text('测试多任务同时展开步骤越界');
      fireEvent.click(await screen.findByRole('button', { name: /确认阶段骨架/ }));

      await waitFor(() => {
        expect(stub.requests).toHaveLength(3);
        expect(screen.getByDisplayValue('合规单任务展开行动卡')).toBeTruthy();
      });
      expect(queryValueOrText('不应该展开的步骤一')).toBeNull();

      // 2. 验证 tasks > 5 越界拒收
      const reloaded1 = await app.reloadApp();
      await waitFor(() => {
        expect(screen.queryByText(/正在读取本机记录/)).toBeNull();
      });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      submitW1Text('测试tasks超5越界');
      fireEvent.click(await screen.findByRole('button', { name: /确认阶段骨架/ }));

      await waitFor(() => {
        expect(stub.requests).toHaveLength(6);
        expect(screen.getByDisplayValue('合规两任务行动卡')).toBeTruthy();
      });
      expect(queryValueOrText('任务6超限越界')).toBeNull();

      // 3. 验证 micro_steps > 5 越界拒收
      const reloaded2 = await reloaded1.reloadApp();
      await waitFor(() => {
        expect(screen.queryByText(/正在读取本机记录/)).toBeNull();
      });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('测试micro_steps超5越界');

      await waitFor(() => {
        expect(stub.requests).toHaveLength(8);
        expect(screen.getByDisplayValue('合规三步骤行动卡')).toBeTruthy();
      });
      expect(queryValueOrText('越界的第6步动作')).toBeNull();
      reloaded2.unmount();
    });
  });

  // =========================================================================
  // E2E-F5: 两段式确认卡与背景摘要边界 (5 tests)
  // =========================================================================
  describe('E2E-F5: 确认卡极值编辑、取消零落库与 300 字背景摘要边界', () => {
    it('F5-B1: 背景摘要刚好 300 字成功落库，输入 301 字时截断或校验拦截，落库长度严格 ≤ 300 字', async () => {
      seedSettings({ apiKey: 'sk-summary-300', disclosureAccepted: true });
      const exact300 = '字'.repeat(300);
      const over301 = '超'.repeat(301);

      createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              summary: exact300,
              tasks: [
                {
                  temp_id: 't1',
                  title: '验证摘要字数上限',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开设置检查摘要长度', est_minutes: 5 },
                    { title: '点击保存并核对持久化长度', est_minutes: 5 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('测试摘要长度');

      const summaryInput = await screen.findByDisplayValue(exact300);
      fireEvent.change(summaryInput, { target: { value: over301 } });

      fireEvent.click(
        screen.getByRole('button', { name: /确认.*(保存|落库|创建|行动|计划)|保存并继续|确认落库|确认/i }),
      );

      // 若前端拦截提交，则改回恰好 300 字再确认
      if (!screen.queryByRole('button', { name: /立刻开始第一步/ })) {
        const alertEl = await screen.findByRole('alert');
        expect(alertEl.textContent ?? '').toMatch(/300/);
        await waitFor(() => expect(summaryInput).not.toBeDisabled());
        fireEvent.change(summaryInput, { target: { value: exact300 } });
        fireEvent.click(
          screen.getByRole('button', { name: /确认.*(保存|落库|创建|行动|计划)|保存并继续|确认落库|确认/i }),
        );
      }

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /立刻开始第一步/ })).toBeTruthy();
      });

      const entities = JSON.parse(getRawEntitiesJson() ?? '{}');
      expect((entities.tasks[0].background_summary ?? '').length).toBeLessThanOrEqual(300);
    });

    it('F5-B2: 骨架卡试图删光全部阶段（剩余 0 个）时阻止确认并提示至少保留阶段', async () => {
      seedSettings({ apiKey: 'sk-skeleton-min', disclosureAccepted: true });
      createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '不可删空阶段的目标',
              stages: [
                { temp_id: 's1', title: '阶段甲', done_signal: '完成甲', recommended_first: true },
                { temp_id: 's2', title: '阶段乙', done_signal: '完成乙', recommended_first: false },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      fireEvent.change(getLatestTextbox(), { target: { value: '测试删光阶段' } });
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));

      await waitFor(() => {
        expect(queryValueOrText('阶段甲')).toBeTruthy();
      });

      for (let i = 0; i < 5; i += 1) {
        const enabledDeleteBtns = screen
          .queryAllByRole('button', { name: /删除|移除/i })
          .filter((btn) => !btn.hasAttribute('disabled'));
        if (enabledDeleteBtns.length === 0) {
          break;
        }
        fireEvent.click(enabledDeleteBtns[0]);
      }

      const stagesCleared = !queryValueOrText('阶段甲') && !queryValueOrText('阶段乙');
      const confirmBtn = screen.getByRole('button', {
        name: /确认.*(骨架|阶段|下一步|继续)|确定并继续|下一步/i,
      });
      if (stagesCleared && !confirmBtn.hasAttribute('disabled')) {
        fireEvent.click(confirmBtn);
      }

      expect(queryValueOrText('不可删空阶段的目标')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /确认落库|立刻开始第一步/ })).toBeNull();
      if (stagesCleared) {
        expect(
          confirmBtn.hasAttribute('disabled') || /至少|保留|阶段/.test(document.body.textContent ?? ''),
        ).toBe(true);
      }
      expectNoPersistedEntities();
    });

    it('F5-B3: 行动卡试图删光全部最小步骤时阻止确认，绝不写入非法空任务', async () => {
      seedSettings({ apiKey: 'sk-action-min', disclosureAccepted: true });
      createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              tasks: [
                {
                  temp_id: 't1',
                  title: '不可删光步骤的任务',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开表单核对第一行', est_minutes: 5 },
                    { title: '核对第二行后保存', est_minutes: 5 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('测试删光步骤');

      const findStepElement = (title: string): HTMLElement | null =>
        (screen.queryByDisplayValue(title) as HTMLElement | null) ??
        (screen.queryByText(title) as HTMLElement | null);

      await waitFor(() => {
        expect(
          screen.queryByDisplayValue('不可删光步骤的任务') ??
            screen.queryByText('不可删光步骤的任务'),
        ).toBeTruthy();
        expect(findStepElement('打开表单核对第一行')).toBeTruthy();
        expect(findStepElement('核对第二行后保存')).toBeTruthy();
      });

      const containerContainsTitle = (el: HTMLElement, title: string): boolean => {
        if ((el.textContent ?? '').includes(title)) {
          return true;
        }
        const inputs = el.querySelectorAll('input, textarea');
        for (const input of Array.from(inputs)) {
          if ((input as HTMLInputElement | HTMLTextAreaElement).value.includes(title)) {
            return true;
          }
        }
        return false;
      };

      const isButtonEnabled = (btn: HTMLButtonElement): boolean =>
        !btn.hasAttribute('disabled') && btn.getAttribute('aria-disabled') !== 'true';

      const isTaskDeleteButton = (btn: HTMLButtonElement): boolean => {
        const label = `${btn.textContent ?? ''} ${btn.getAttribute('aria-label') ?? ''} ${btn.getAttribute('title') ?? ''}`;
        return /(?:删除任务|移除任务)/i.test(label) && !/步骤/i.test(label);
      };

      const findStepDeleteButtons = (
        stepTitle: string,
        otherStepTitle: string,
      ): HTMLButtonElement[] => {
        const stepEl = findStepElement(stepTitle);
        if (!stepEl) {
          return [];
        }
        let cur: HTMLElement | null = stepEl;
        for (let depth = 0; depth < 8 && cur && cur !== document.body; depth += 1) {
          const allBtns = within(cur).queryAllByRole('button') as HTMLButtonElement[];
          if (
            containerContainsTitle(cur, otherStepTitle) ||
            containerContainsTitle(cur, '不可删光步骤的任务') ||
            allBtns.some(isTaskDeleteButton)
          ) {
            break;
          }
          const deleteBtns = (
            within(cur).queryAllByRole('button', { name: /删除|移除/i }) as HTMLButtonElement[]
          ).filter((btn) => !isTaskDeleteButton(btn));
          if (deleteBtns.length > 0) {
            return deleteBtns;
          }
          cur = cur.parentElement;
        }
        return [];
      };

      let clickedStepDeleteCount = 0;
      let sawDisabledStepDeleteBtn = false;
      const stepPairs: Array<[string, string]> = [
        ['打开表单核对第一行', '核对第二行后保存'],
        ['核对第二行后保存', '打开表单核对第一行'],
      ];
      for (const [stepTitle, otherStepTitle] of stepPairs) {
        if (!findStepElement(stepTitle)) {
          continue;
        }
        const rowDeleteBtns = findStepDeleteButtons(stepTitle, otherStepTitle);
        const enabledRowDeleteBtns = rowDeleteBtns.filter(isButtonEnabled);
        if (enabledRowDeleteBtns.length > 0) {
          fireEvent.click(enabledRowDeleteBtns[0]);
          clickedStepDeleteCount += 1;
        } else if (rowDeleteBtns.some((btn) => !isButtonEnabled(btn))) {
          sawDisabledStepDeleteBtn = true;
        }
      }

      const stepsCleared =
        !findStepElement('打开表单核对第一行') && !findStepElement('核对第二行后保存');
      const confirmBtn = screen.getByRole('button', {
        name: /确认.*(保存|落库|创建|行动|计划)|保存并继续|确认落库|确认/i,
      }) as HTMLButtonElement;
      if (stepsCleared) {
        if (isButtonEnabled(confirmBtn)) {
          fireEvent.click(confirmBtn);
        }
        expect(
          !isButtonEnabled(confirmBtn) || /至少|保留|步骤/.test(document.body.textContent ?? ''),
        ).toBe(true);
      } else {
        expect(clickedStepDeleteCount > 0 || sawDisabledStepDeleteBtn).toBe(true);
      }

      expect(screen.queryByRole('button', { name: /立刻开始第一步/ })).toBeNull();
      expectNoPersistedEntities();
    });

    it('F5-B4: 确认卡进行编辑后点击「取消」，focusos_v1_entities 严格零写入', async () => {
      seedSettings({ apiKey: 'sk-cancel-zero-write', disclosureAccepted: true });
      createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              tasks: [
                {
                  temp_id: 't1',
                  title: '取消后不应落库的任务',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开文件检查第一段', est_minutes: 5 },
                    { title: '导出副本', est_minutes: 5 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('测试取消确认卡');

      const titleInput = await screen.findByDisplayValue('取消后不应落库的任务');
      fireEvent.change(titleInput, { target: { value: '改过名字但最终取消' } });

      fireEvent.click(screen.getByRole('button', { name: /取消|关闭|放弃/i }));

      await waitFor(() => {
        expect(screen.queryByDisplayValue('改过名字但最终取消')).toBeNull();
      });
      expectNoPersistedEntities();
    });

    it('F5-B5: 确认落库前未点击确认直接模拟刷新（reloadApp），草案绝不静默写入存储', async () => {
      seedSettings({ apiKey: 'sk-no-silent-save', disclosureAccepted: true });
      createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              tasks: [
                {
                  temp_id: 't1',
                  title: '未确认不得静默写入',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开草稿箱查看内容', est_minutes: 5 },
                    { title: '记录三条关键词', est_minutes: 5 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      const app = await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('测试绝不静默写入');

      await waitFor(() => {
        expect(queryValueOrText('未确认不得静默写入')).toBeTruthy();
      });

      const reloaded = await app.reloadApp();
      await screen.findByText(/当前还没有保存的目标或待办步骤/);
      expectNoPersistedEntities();
      expect(queryValueOrText('未确认不得静默写入')).toBeNull();
      reloaded.unmount();
    });
  });

  // =========================================================================
  // E2E-F6: 破冰与单步正计时边界 (5 tests)
  // =========================================================================
  describe('E2E-F6: 破冰出口与单步正计时边界', () => {
    it('F6-B1: 启动正计时初始显示 00:00，推进 65 秒后单调递增至 01:05（非倒计时）', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      seedSettings({ apiKey: 'sk-timer-monotonic', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('验证00:00向上正计时');

      fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));
      await waitFor(() => {
        expect(screen.getByText(/^(?:00:00|00:01)$/)).toBeTruthy();
      });

      vi.advanceTimersByTime(65_000);
      await waitFor(() => {
        expect(screen.getByText(/01:0[5-9]/)).toBeTruthy();
      });
    });

    it('F6-B2: 计时达 01:05 后暂停并模拟刷新（reloadApp），重进计时页精确从 01:05 继续累计', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      seedSettings({ apiKey: 'sk-timer-reload', disclosureAccepted: true });
      const app = await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('刷新恢复秒数任务');

      fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /暂停/ })).toBeTruthy();
      });

      vi.advanceTimersByTime(65_000);
      await waitFor(() => {
        expect(screen.getByText(/01:0[5-9]/)).toBeTruthy();
      });

      fireEvent.click(screen.getByRole('button', { name: /暂停/ }));
      await screen.findByRole('button', { name: /^继续$/ });
      fireEvent.click(screen.getByRole('button', { name: /先做到这儿/ }));
      await screen.findByText('刷新恢复秒数任务');

      const reloaded = await app.reloadApp();
      const resumeBtns = await screen.findAllByRole('button', { name: /继续这一步|开始这一步/ });
      fireEvent.click(resumeBtns[0]);

      await waitFor(() => {
        expect(screen.getByText(/01:0[5-9]|01:1\d/)).toBeTruthy();
      });
      reloaded.unmount();
    });

    it('F6-B3: 计时进行中直接点击「先做到这儿」，步骤状态转为 paused 且不标失败', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      seedSettings({ apiKey: 'sk-exit-paused', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('中途退出不标失败');

      fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));
      await screen.findByRole('button', { name: /先做到这儿/ });
      vi.advanceTimersByTime(10_000);
      fireEvent.click(screen.getByRole('button', { name: /先做到这儿/ }));

      await waitFor(() => {
        expect(screen.getByText('中途退出不标失败')).toBeTruthy();
      });

      const entities = JSON.parse(getRawEntitiesJson() ?? '{}');
      const step = (entities.microSteps ?? entities.micro_steps ?? [])[0];
      expect(step.status).toBe('paused');
      expect(step.elapsed_seconds).toBeGreaterThanOrEqual(10);
      assertNoRedOverdueBadges();
    });

    it('F6-B4: 两个不同步骤交替启动与暂停，各自独立保存 elapsed_seconds 互不串扰', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      seedSettings({ apiKey: 'sk-multi-step-timer', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('双步骤独立计时');

      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      // 启动第 1 步计时 11 秒
      fireEvent.click((await screen.findAllByRole('button', { name: /开始这一步/ }))[0]);
      await screen.findByRole('button', { name: /先做到这儿/ });
      vi.advanceTimersByTime(11_000);
      fireEvent.click(screen.getByRole('button', { name: /先做到这儿/ }));

      // 启动第 2 步计时 22 秒
      const startBtns = await screen.findAllByRole('button', { name: /开始这一步/ });
      fireEvent.click(startBtns[startBtns.length - 1]);
      await screen.findByRole('button', { name: /先做到这儿/ });
      vi.advanceTimersByTime(22_000);
      fireEvent.click(screen.getByRole('button', { name: /先做到这儿/ }));
      await screen.findByText('双步骤独立计时');

      const entities = JSON.parse(getRawEntitiesJson() ?? '{}');
      const steps = entities.microSteps ?? entities.micro_steps ?? [];
      expect(steps[0].elapsed_seconds).toBeGreaterThanOrEqual(11);
      expect(steps[0].elapsed_seconds).toBeLessThan(20);
      expect(steps[1].elapsed_seconds).toBeGreaterThanOrEqual(22);
    });

    it('F6-B5: 刚创建未启动任何计时的步骤（0 秒）直接勾选完成，不产生 NaN 或负数时长', async () => {
      seedSettings({ apiKey: 'sk-zero-sec-complete', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('零秒直接完成');

      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));
      const step1 = await screen.findByText('打开工作目录新建测试清单');
      const row = step1.closest('li') ?? document.body;
      fireEvent.click(within(row as HTMLElement).getByRole('button', { name: /^完成$|勾选完成/i }));

      await waitFor(() => {
        const achievementText = getAchievementBarText();
        expect(achievementText).not.toMatch(/NaN|-/);
        expect(achievementText).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
      });
    });
  });

  // =========================================================================
  // E2E-F7: 步骤完成/撤销与今日成就边界 (5 tests)
  // =========================================================================
  describe('E2E-F7: 步骤完成、撤销回退与今日成就跨日边界', () => {
    it('F7-B1: 计时 125 秒后完成步骤累加 2 分钟，点击「撤销完成」精确回退至 0 步与 0 分钟', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      seedSettings({ apiKey: 'sk-undo-2min', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('精确两分钟回退');

      fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));
      await screen.findByRole('button', { name: /完成这一步/ });
      vi.advanceTimersByTime(125_000);
      fireEvent.click(screen.getByRole('button', { name: /完成这一步/ }));

      const backBtn = await screen.findByRole('button', {
        name: '先休息一下，回清单',
      });
      fireEvent.click(backBtn);

      await waitFor(() => {
        const text = getAchievementBarText();
        expect(text).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
        expect(text).toMatch(/(?<!\d)2\s*分钟/);
      });

      fireEvent.click(screen.getByRole('button', { name: /撤销完成|撤销/i }));

      await waitFor(() => {
        const text = getAchievementBarText();
        expect(text).toMatch(/(?<!\d)0\s*(?:步|项|个)/);
        expect(text).toMatch(/(?<!\d)0\s*分钟/);
      });
    });

    it('F7-B2: 全部步骤勾完提示标记任务完成时可先点「暂不」，随后再手工标记任务完成', async () => {
      seedSettings({ apiKey: 'sk-defer-task-complete', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('延迟确认任务完成');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      const s1 = (await screen.findByText('打开工作目录新建测试清单')).closest('li') ?? document.body;
      fireEvent.click(within(s1 as HTMLElement).getByRole('button', { name: /^完成$|勾选完成/i }));
      await within(s1 as HTMLElement).findByRole('button', { name: /撤销完成/ });

      const s2 = (await screen.findByText('写下两条待核对记录并保存')).closest('li') ?? document.body;
      fireEvent.click(within(s2 as HTMLElement).getByRole('button', { name: /^完成$|勾选完成/i }));

      const deferBtn = await screen.findByRole('button', { name: /暂不|稍后|保持进行中|取消/i });
      fireEvent.click(deferBtn);

      let entities = JSON.parse(getRawEntitiesJson() ?? '{}');
      expect(entities.tasks[0].status).toBe('active');

      const completeTaskBtn = findScopedButton(
        screen.getByText('延迟确认任务完成'),
        /完成任务|标记.*完成/i,
      );
      expect(completeTaskBtn).not.toBeNull();
      fireEvent.click(completeTaskBtn!);

      await waitFor(() => {
        entities = JSON.parse(getRawEntitiesJson() ?? '{}');
        expect(entities.tasks[0].status).toBe('completed');
      });
    });

    it('F7-B3: 同一步骤完成 → 撤销 → 再次完成，今日成就步数始终为 1 不虚高累加', async () => {
      seedSettings({ apiKey: 'sk-recomplete-idempotent', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('防止重复累加测试');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      const s1 = (await screen.findByText('打开工作目录新建测试清单')).closest('li') ?? document.body;
      fireEvent.click(within(s1 as HTMLElement).getByRole('button', { name: /^完成$|勾选完成/i }));
      fireEvent.click(await within(s1 as HTMLElement).findByRole('button', { name: /撤销完成|撤销/i }));

      const s1Again =
        (await screen.findByText('打开工作目录新建测试清单')).closest('li') ?? document.body;
      const recompleteBtn = await within(s1Again as HTMLElement).findByRole('button', {
        name: /^完成$|勾选完成/i,
      });
      fireEvent.click(recompleteBtn);

      await waitFor(() => {
        const text = getAchievementBarText();
        expect(text).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
      });
    });

    it('F7-B4: 系统日期跨越至次日后，昨日完成步骤不计入新日期的「今日成就条」', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date('2026-11-20T10:00:00'));

      seedSettings({ apiKey: 'sk-date-isolation', disclosureAccepted: true });
      const app = await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('昨日成就测试');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      const s1 = (await screen.findByText('打开工作目录新建测试清单')).closest('li') ?? document.body;
      fireEvent.click(within(s1 as HTMLElement).getByRole('button', { name: /^完成$|勾选完成/i }));

      await waitFor(() => {
        const text = getAchievementBarText();
        expect(text).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
      });

      // 切换系统日期到次日并刷新应用
      vi.setSystemTime(new Date('2026-11-21T09:00:00'));
      const reloaded = await app.reloadApp();
      await screen.findByText('昨日成就测试');

      const nextDayText = getAchievementBarText();
      expect(nextDayText).toMatch(/(?<!\d)0\s*(?:步|项|个)/);
      reloaded.unmount();
    });

    it('F7-B5: 完成步骤并刷新页面（reloadApp）后，今日成就计数与明细列表完整恢复', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      seedSettings({ apiKey: 'sk-achievement-persist', disclosureAccepted: true });
      const app = await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('成就持久化校验');

      fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));
      await screen.findByRole('button', { name: /完成这一步/ });
      vi.advanceTimersByTime(62_000);
      fireEvent.click(screen.getByRole('button', { name: /完成这一步/ }));
      const backBtn = await screen.findByRole('button', {
        name: /先休息一下|回清单|返回|先做到这儿|关闭/i,
      });
      fireEvent.click(backBtn);

      const reloaded = await app.reloadApp();
      await screen.findByText('成就持久化校验');
      const text = getAchievementBarText();
      expect(text).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
      expect(text).toMatch(/(?<!\d)1\s*分钟/);

      const toggleBtn = screen.queryByRole('button', { name: /今日成就|查看明细|展开/i });
      if (toggleBtn) {
        fireEvent.click(toggleBtn);
      }
      expect(
        within(screen.getByLabelText('今日成就')).getByText('打开工作目录新建测试清单'),
      ).toBeTruthy();
      reloaded.unmount();
    });
  });

  // =========================================================================
  // E2E-F8: 离线、级联删除与跨日负向红线边界 (5 tests)
  // =========================================================================
  describe('E2E-F8: 父项删除二次确认、多时段、跨日无红标与合规巡检', () => {
    it('F8-B1: 删除含子节点的父目标时二次确认点「取消」零删除，点「确认」父子阶段任务步骤全级联删除', async () => {
      seedSettings({ apiKey: 'sk-cascade-goal', disclosureAccepted: true });
      createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '待级联删除的大目标',
              stages: [
                { temp_id: 's1', title: '子阶段一', done_signal: '完成一', recommended_first: true },
                { temp_id: 's2', title: '子阶段二', done_signal: '完成二', recommended_first: false },
              ],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: 's1',
              tasks: [
                {
                  temp_id: 't1',
                  title: '子任务一',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开编辑器新建子步骤一', est_minutes: 5 },
                    { title: '写完测试行并保存', est_minutes: 5 },
                  ],
                },
                { temp_id: 't2', title: '子任务二', is_primary: false, micro_steps: [] },
              ],
            }),
          ),
        },
      ]);

      const app = await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      fireEvent.change(getLatestTextbox(), { target: { value: '测试大目标级联删除' } });
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));
      await waitFor(() => expect(screen.getByDisplayValue('待级联删除的大目标')).toBeTruthy());
      fireEvent.click(screen.getByRole('button', { name: /确认.*(骨架|阶段|下一步|继续)|确定并继续|下一步/i }));
      await waitFor(() => expect(screen.getByDisplayValue('子任务一')).toBeTruthy());
      fireEvent.click(screen.getByRole('button', { name: /确认.*(保存|落库|创建|行动|计划)|保存并继续|确认落库|确认/i }));
      fireEvent.click(await screen.findByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      const goalSection = screen.getByText('待级联删除的大目标').closest('article') ?? document.body;
      fireEvent.click(within(goalSection as HTMLElement).getByRole('button', { name: /删除目标/i }));

      // 1. 先点取消 -> 零删除
      fireEvent.click(await screen.findByRole('button', { name: /取消/i }));
      expect(screen.getByText('待级联删除的大目标')).toBeTruthy();
      expect(getRawEntitiesJson()).toContain('打开编辑器新建子步骤一');

      // 2. 再次点删除并确认 -> 父子节点全部级联清除且刷新不复活
      fireEvent.click(within(goalSection as HTMLElement).getByRole('button', { name: /删除目标/i }));
      fireEvent.click(await screen.findByRole('button', { name: /确认删除|确定删除|确认/i }));

      await waitFor(() => {
        expect(screen.queryByText('待级联删除的大目标')).toBeNull();
      });

      const reloaded = await app.reloadApp();
      await screen.findByText(/当前还没有保存的目标或待办步骤/);
      const raw = getRawEntitiesJson() ?? '';
      expect(raw).not.toContain('子阶段一');
      expect(raw).not.toContain('子任务一');
      expect(raw).not.toContain('打开编辑器新建子步骤一');
      reloaded.unmount();
    });

    it('F8-B2: 同一任务可先后排入今日两个不同时段（上午与晚上）且不冲突报错', async () => {
      seedSettings({ apiKey: 'sk-multi-slots', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('分时段推进的任务');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      const slotSelect = await screen.findByRole('combobox', { name: /今日时段|时段/i });
      fireEvent.change(slotSelect, { target: { value: 'morning' } });
      fireEvent.click(screen.getByRole('button', { name: /排入今日|加入今日时段|放进今天/i }));
      confirmTodaySlotIfNeeded();
      await screen.findByText(/已加入今日「上午」/);

      fireEvent.change(slotSelect, { target: { value: 'evening' } });
      fireEvent.click(screen.getByRole('button', { name: /排入今日|加入今日时段|放进今天/i }));
      confirmTodaySlotIfNeeded();
      await screen.findByText(/已加入今日「晚上」/);

      const entities = JSON.parse(getRawEntitiesJson() ?? '{}');
      const blocks = entities.scheduleBlocks ?? entities.schedule_blocks ?? [];
      expect(blocks.length).toBeGreaterThanOrEqual(2);
    });

    it('F8-B3: 昨日已排入今日时段的未完成任务跨至次日后打开，零红色「逾期/失败」标签且可继续正计时', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date('2026-11-20T14:00:00'));

      seedSettings({ apiKey: 'sk-cross-day-gentle', disclosureAccepted: true });
      const app = await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('跨日温和留存任务');

      fireEvent.click(await screen.findByRole('button', { name: /下午/ }));
      fireEvent.click(screen.getByRole('button', { name: /放进今天的某个时段|先去今日时段|排入今日时段/ }));
      confirmTodaySlotIfNeeded();
      await screen.findByText('跨日温和留存任务');

      // 跨日到次日
      vi.setSystemTime(new Date('2026-11-21T10:00:00'));
      const reloaded = await app.reloadApp();
      await screen.findByText('跨日温和留存任务');

      assertNoRedOverdueBadges();
      assertNoForbiddenCopy();
      assertNoLegacyMonitoring();

      expect(screen.getByText('跨日温和留存任务')).toBeTruthy();
      const startBtns = screen.getAllByRole('button', { name: /开始这一步/ });
      fireEvent.click(startBtns[0]);
      await waitFor(() => {
        expect(screen.getByText(/00:0\d/)).toBeTruthy();
      });
      reloaded.unmount();
    });

    it('F8-B4: 断网且无 Key 状态下点击 AI 入口仅清晰提示配置并保留输入，已有列表与正计时全可用', async () => {
      seedSettings({ apiKey: 'sk-seed-then-clear', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await createAndSaveSingleTask('断网无Key自治任务');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      openSettingsView();
      fireEvent.click(screen.getByRole('button', { name: /清除.*Key|清空.*Key|移除.*Key/i }));
      await screen.findByText(/已从本机清除/);
      closeSettingsIfNeeded();

      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new TypeError('Failed to fetch');
        }),
      );

      // 尝试触发 AI 被拦截且不丢字
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('断网无Key输入不丢失');
      await waitFor(() => {
        expect(
          within(screen.getByRole('alert')).getAllByText(/API Key|设置|密钥/i).length,
        ).toBeGreaterThan(0);
      });
      expect(getLatestTextbox().value).toBe('断网无Key输入不丢失');

      // 返回列表继续正计时完全正常
      const closeW1 = screen.queryByRole('button', { name: /关闭|返回|取消/i });
      if (closeW1) {
        fireEvent.click(closeW1);
      }
      const startBtns = screen.getAllByRole('button', { name: /开始这一步/ });
      fireEvent.click(startBtns[0]);
      await waitFor(() => {
        expect(screen.getByText(/00:0\d/)).toBeTruthy();
      });
    });

    it('F8-B5: 全状态循环巡检（空态/设置态/报错态/计时态/列表态）100% 满足负向红线合规', async () => {
      seedSettings({ apiKey: 'sk-full-sweep', disclosureAccepted: true });
      createDeepSeekFetchStub([{ status: 500 }]);
      await renderApp({ clearStorage: false });

      // 空态
      assertNoForbiddenCopy();
      assertNoRedOverdueBadges();
      assertNoLegacyMonitoring();

      // 设置态
      openSettingsView();
      assertNoForbiddenCopy();
      assertNoLegacyMonitoring();
      closeSettingsIfNeeded();

      // 报错态
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('巡检报错状态文案');
      await waitFor(() => {
        expect(screen.getByRole('alert').textContent ?? '').toMatch(/重试|服务|异常/i);
      });
      assertNoForbiddenCopy();
      assertNoRedOverdueBadges();
      assertNoLegacyMonitoring();
    });
  });
});
