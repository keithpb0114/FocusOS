import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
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
  const settingsBtn = screen.getByRole('button', { name: /设置|API\s*Key|配置/i });
  fireEvent.click(settingsBtn);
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

function findW1Textbox(): HTMLInputElement | HTMLTextAreaElement {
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
  const input = findW1Textbox();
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

async function completeSingleTaskOnboarding(taskTitle = '整理书桌并清出工作区'): Promise<void> {
  createDeepSeekFetchStub([
    {
      json: wrapDeepSeekFrame(
        makeActionFrame({
          targetStageId: null,
          summary: '先把桌面清空，留出专注工作的空间。',
          tasks: [
            {
              temp_id: 't1',
              title: taskTitle,
              is_primary: true,
              micro_steps: [
                { title: '收走桌上水杯和杂物放回原位', est_minutes: 5 },
                { title: '擦拭桌面并只留一台电脑', est_minutes: 5 },
              ],
            },
          ],
        }),
      ),
    },
  ]);

  fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
  submitW1Text(`我想处理：${taskTitle}`);
  await waitFor(() => {
    expect(screen.queryByDisplayValue(taskTitle) ?? screen.getByText(taskTitle)).toBeTruthy();
  });

  const confirmBtn = screen.getByRole('button', {
    name: /确认.*(保存|落库|创建|行动|计划)|保存并继续|确认落库|确认/i,
  });
  fireEvent.click(confirmBtn);

  await waitFor(() => {
    expect(screen.getByRole('button', { name: /立刻开始第一步/ })).toBeTruthy();
  });
}

describe('Tier 1: FocusOS v0.1 Slice 1 核心功能黑盒测试 (E2E-F1 ~ E2E-F8)', () => {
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
  // E2E-F1: 设置与 API Key 独立管理 (5 tests)
  // =========================================================================
  describe('E2E-F1: 设置与 API Key 独立管理', () => {
    it('F1-T1: 打开设置页并保存 DeepSeek API Key，持久化至 focusos_v1_settings 且有中文反馈', async () => {
      await renderApp();
      openSettingsView();

      const keyInput = findApiKeyInput();
      fireEvent.change(keyInput, { target: { value: 'sk-test-valid-key-001' } });
      fireEvent.click(screen.getByRole('button', { name: /保存.*Key|保存设置|保存/i }));

      await waitFor(() => {
        const rawSettings = getRawSettingsJson();
        expect(rawSettings).not.toBeNull();
        expect(rawSettings).toContain('sk-test-valid-key-001');
      });
      expect(screen.getByText(/已保存|保存成功|已更新|已存入/)).toBeTruthy();
    });

    it('F1-T2: 保存 API Key 后模拟刷新页面（reloadApp），Key 依然有效并随请求头发送', async () => {
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '你想先推进哪一部分？',
              options: ['先搭大纲', '先写引言', '还没想好，你帮我定个默认'],
            }),
          ),
        },
      ]);

      const app = await renderApp();
      openSettingsView();
      fireEvent.change(findApiKeyInput(), { target: { value: 'sk-persist-key-999' } });
      fireEvent.click(screen.getByRole('button', { name: /保存.*Key|保存设置|保存/i }));
      closeSettingsIfNeeded();

      const reloaded = await app.reloadApp();
      expect(getRawSettingsJson()).toContain('sk-persist-key-999');

      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('写一份实验报告');

      await clickDisclosureAccept();

      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
      });
      expect(stub.requests[0].headers['authorization']).toBe('Bearer sk-persist-key-999');
      reloaded.unmount();
    });

    it('F1-T3: 在设置页点击清除 Key 后，focusos_v1_settings 中 Key 被移除且刷新后不复活', async () => {
      const app = await renderApp();
      openSettingsView();
      fireEvent.change(findApiKeyInput(), { target: { value: 'sk-to-be-cleared' } });
      fireEvent.click(screen.getByRole('button', { name: /保存.*Key|保存设置|保存/i }));

      await waitFor(() => {
        expect(getRawSettingsJson()).toContain('sk-to-be-cleared');
      });

      fireEvent.click(screen.getByRole('button', { name: /清除.*Key|清空.*Key|移除.*Key/i }));
      await waitFor(() => {
        expect(getRawSettingsJson() ?? '').not.toContain('sk-to-be-cleared');
      });

      const reloaded = await app.reloadApp();
      expect(getRawSettingsJson() ?? '').not.toContain('sk-to-be-cleared');
      reloaded.unmount();
    });

    it('F1-T4: 执行清空业务数据后目标与步骤清空，但 API Key 与披露确认状态完整保留', async () => {
      seedSettings({ apiKey: 'sk-keep-after-wipe', disclosureAccepted: true });
      await renderApp({ clearStorage: false });

      await completeSingleTaskOnboarding('备份项目文档');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      await waitFor(() => {
        expect(getRawEntitiesJson()).toContain('备份项目文档');
      });

      openSettingsView();
      fireEvent.click(screen.getByRole('button', { name: /清空.*(业务)?数据|清空全部数据|重置数据/i }));
      const confirmClear = screen.queryByRole('button', { name: /确认清空|确定删除|确认|确定/i });
      if (confirmClear) {
        fireEvent.click(confirmClear);
      }

      await waitFor(() => {
        expect(getRawEntitiesJson() ?? '').not.toContain('备份项目文档');
      });
      expect(getRawSettingsJson()).toContain('sk-keep-after-wipe');
      const parsedSettings = JSON.parse(getRawSettingsJson() ?? '{}') as {
        disclosure_accepted?: boolean | string;
      };
      expect(
        parsedSettings.disclosure_accepted === true || parsedSettings.disclosure_accepted === 'true',
      ).toBe(true);
    });

    it('F1-T5: 设置页与 Key 管理全流程严禁出现「加密保护」或「加密存储」违规文案', async () => {
      await renderApp();
      assertNoForbiddenCopy();

      openSettingsView();
      assertNoForbiddenCopy();

      fireEvent.change(findApiKeyInput(), { target: { value: 'sk-copy-check-123' } });
      fireEvent.click(screen.getByRole('button', { name: /保存.*Key|保存设置|保存/i }));
      assertNoForbiddenCopy();
    });
  });

  // =========================================================================
  // E2E-F2: 首次联网透明披露硬拦截 (5 tests)
  // =========================================================================
  describe('E2E-F2: 首次联网透明披露硬拦截', () => {
    it('F2-T1: 首次调用 AI 前弹出联网透明披露页，明示发送范围与 DeepSeek 用途', async () => {
      seedSettings({ apiKey: 'sk-disclosure-001', disclosureAccepted: false });
      const stub = createDeepSeekFetchStub([]);
      await renderApp({ clearStorage: false });

      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('整理周报');

      await waitFor(() => {
        const bodyText = document.body.textContent ?? '';
        expect(bodyText).toMatch(/DeepSeek/);
        expect(bodyText).toMatch(/用户输入/);
        expect(bodyText).toMatch(/背景摘要/);
        expect(bodyText).toMatch(/上下文/);
      });
      expect(stub.requests).toHaveLength(0);
    });

    it('F2-T2: 在联网透明披露弹窗点确认后，放行本次请求并正确渲染模型问答', async () => {
      seedSettings({ apiKey: 'sk-disclosure-002', disclosureAccepted: false });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              empathy: '先不用着急。',
              text: '这份周报最核心需要汇报哪一件事？',
              options: ['本周项目进度', '遇到的阻塞点', '还没想好，你帮我定个默认'],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('写本周周报');

      await clickDisclosureAccept();

      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
        expect(screen.getByText(/这份周报最核心需要汇报哪一件事/)).toBeTruthy();
      });
    });

    it('F2-T3: 确认联网披露后刷新页面（reloadApp），后续触发 AI 不再重复拦截弹窗', async () => {
      seedSettings({ apiKey: 'sk-disclosure-003', disclosureAccepted: false });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({ text: '第一步打算先打开哪个文件？' }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({ text: '你想先处理哪份材料？' }),
          ),
        },
      ]);

      const app = await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('整理读书笔记');

      await clickDisclosureAccept();
      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
      });

      const reloaded = await app.reloadApp();
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('回复导师邮件');

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByText(/你想先处理哪份材料/)).toBeTruthy();
      });
      reloaded.unmount();
    });

    it('F2-T4: 联网透明披露弹窗文案零处出现「加密保护」「加密存储」与说教用语', async () => {
      seedSettings({ apiKey: 'sk-disclosure-004', disclosureAccepted: false });
      createDeepSeekFetchStub([]);
      await renderApp({ clearStorage: false });

      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      submitW1Text('备考英语六级');

      await waitFor(() => {
        expect(document.body.textContent ?? '').toMatch(/DeepSeek/);
      });
      assertNoForbiddenCopy();
    });

    it('F2-T5: 清空业务数据后披露确认状态保留，再次发起 AI 请求直接放行', async () => {
      seedSettings({ apiKey: 'sk-disclosure-005', disclosureAccepted: true });
      await renderApp({ clearStorage: false });

      await completeSingleTaskOnboarding('整理发票');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      openSettingsView();
      fireEvent.click(screen.getByRole('button', { name: /清空.*(业务)?数据|清空全部数据|重置数据/i }));
      const confirmClear = screen.queryByRole('button', { name: /确认清空|确定删除|确认|确定/i });
      if (confirmClear) {
        fireEvent.click(confirmClear);
      }
      closeSettingsIfNeeded();

      const stub2 = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({ text: '这次想先完成哪个小动作？' }),
          ),
        },
      ]);

      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('整理报销单');

      await waitFor(() => {
        expect(stub2.requests).toHaveLength(1);
        expect(screen.getByText(/这次想先完成哪个小动作/)).toBeTruthy();
      });
    });
  });

  // =========================================================================
  // E2E-F3: 三模式入口与 W1 一问一答状态机 (7 tests)
  // =========================================================================
  describe('E2E-F3: 三模式入口与 W1 一问一答状态机', () => {
    it('F3-T1: 主界面显式展示「长期大目标」「眼前一件事」「脑子很乱先理头绪」三个入口', async () => {
      await renderApp();

      expect(screen.getByRole('button', { name: /长期大目标/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /眼前一件事/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /脑子很乱先理头绪/ })).toBeTruthy();
    });

    it('F3-T2: 选择「长期大目标」完成 2 轮问答（点击快捷选项与自由输入）后进入阶段骨架确认卡', async () => {
      seedSettings({ apiKey: 'sk-f3-002', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              empathy: '一步步来就好。',
              text: '这个目标大概希望在什么时候看到初稿？',
              options: ['两周内', '本月底', '还没想好，你帮我定个默认'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '完成本科毕业论文',
              stages: [
                { temp_id: 's1', title: '确定选题与文献大纲', done_signal: '列出核心文献清单', recommended_first: true },
                { temp_id: 's2', title: '完成正文初稿撰写', done_signal: '各章节字数达标', recommended_first: false },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      submitW1Text('完成我的本科毕业论文');

      const optBtn = await screen.findByRole('button', { name: /两周内/ });
      fireEvent.click(optBtn);

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByDisplayValue('完成本科毕业论文')).toBeTruthy();
        expect(screen.getByDisplayValue('确定选题与文献大纲')).toBeTruthy();
        expect(screen.getByDisplayValue('完成正文初稿撰写')).toBeTruthy();
      });
    });

    it('F3-T3: 「长期大目标」确认骨架卡后经 1 轮 ActionDetailQA 补充问答进入行动确认卡', async () => {
      seedSettings({ apiKey: 'sk-f3-003', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '上线个人作品集网站',
              stages: [
                { temp_id: 's1', title: '整理项目案例文案', done_signal: '选定3个代表作', recommended_first: true },
                { temp_id: 's2', title: '搭建页面并部署', done_signal: '公网可访问', recommended_first: false },
              ],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '当前手头已有现成的项目截图吗？',
              options: ['已有部分截图', '需要重新截取', '还没想好，你帮我定个默认'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: 's1',
              summary: '准备上线作品集网站，先整理3个代表作案例。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '整理代表作文字介绍',
                  is_primary: true,
                  micro_steps: [
                    { title: '新建文档写下3个项目名称', est_minutes: 5 },
                    { title: '为第1个项目写3句亮点描述', est_minutes: 10 },
                  ],
                },
                { temp_id: 't2', title: '收集项目界面截图', is_primary: false, micro_steps: [] },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      submitW1Text('做一个个人作品集网站');
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));

      await waitFor(() => {
        expect(screen.getByDisplayValue('上线个人作品集网站')).toBeTruthy();
      });

      fireEvent.click(
        screen.getByRole('button', { name: /确认.*(骨架|阶段|下一步|继续)|确定并继续|下一步/i }),
      );

      const detailOpt = await screen.findByRole('button', { name: /已有部分截图/ });
      fireEvent.click(detailOpt);

      await waitFor(() => {
        expect(stub.requests).toHaveLength(3);
        expect(screen.getByDisplayValue('整理代表作文字介绍')).toBeTruthy();
        expect(screen.getByDisplayValue('新建文档写下3个项目名称')).toBeTruthy();
      });
    });

    it('F3-T4: 选择「眼前一件事」完成问答后严格跳过骨架卡直接进入行动确认卡', async () => {
      seedSettings({ apiKey: 'sk-f3-004', disclosureAccepted: true });
      createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '这件事做完到什么程度就算过关？',
              options: ['写出主要结论即可', '需要附带数据图表'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              summary: '今天下班前发出一版简洁的项目进度同步。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '发出项目进度同步邮件',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开邮箱新建草稿填好收件人', est_minutes: 5 },
                    { title: '写下本周完成的3条要点并发送', est_minutes: 10 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('给团队发进度同步');

      fireEvent.click(await screen.findByRole('button', { name: /写出主要结论即可/ }));

      await waitFor(() => {
        expect(screen.getByDisplayValue('发出项目进度同步邮件')).toBeTruthy();
        expect(screen.getByDisplayValue('打开邮箱新建草稿填好收件人')).toBeTruthy();
      });
      expect(screen.queryByText(/阶段骨架/)).toBeNull();
    });

    it('F3-T5: 选择「脑子很乱先理头绪」倾倒多件杂事后在 2 轮内收敛出 1 件事选项并转入拆解', async () => {
      seedSettings({ apiKey: 'sk-f3-005', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              empathy: '事情堆在一起确实容易发闷。',
              text: '这几件里你现在最想先卸下哪一件？',
              options: ['回复导师消息', '收拾桌面', '交电费'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              summary: '优先解决最让人惦记的导师消息回复。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '回复导师消息',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开聊天窗口重读导师最后一句提问', est_minutes: 5 },
                    { title: '打字说明当前进展并点击发送', est_minutes: 5 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /脑子很乱先理头绪/ }));
      submitW1Text('今天导师发了消息没回，房间也很乱，还要交电费');

      const pickOption = await screen.findByRole('button', { name: /回复导师消息/ });
      fireEvent.click(pickOption);

      // 若出现归类选择或确认继续按钮则推进至行动卡（优先选 W1 面板内按钮而非顶部导航）
      const nextBtns = screen
        .queryAllByRole('button', { name: /按眼前一件事|继续|开始拆解|进入/i })
        .filter((btn) => !/脑子很乱/.test(btn.textContent ?? ''));
      if (
        nextBtns.length > 0 &&
        !(
          screen.queryByDisplayValue('打开聊天窗口重读导师最后一句提问') ??
          screen.queryByText('打开聊天窗口重读导师最后一句提问')
        )
      ) {
        fireEvent.click(nextBtns[nextBtns.length - 1]);
      }

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByDisplayValue('打开聊天窗口重读导师最后一句提问')).toBeTruthy();
      });
    });

    it('F3-T6: 在「脑子很乱先理头绪」选定 1 件事后可一键切换归类（「眼前一件事」↔「长期大目标」）', async () => {
      seedSettings({ apiKey: 'sk-f3-006', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              empathy: '一件件挑出来看就清楚了。',
              text: '先把哪一件拿出来处理？',
              options: ['准备下周英文面试', '去取快递'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '准备下周英文面试',
              stages: [
                { temp_id: 's1', title: '梳理英文自我介绍', done_signal: '写完1分钟稿子', recommended_first: true },
                { temp_id: 's2', title: '模拟高频问答', done_signal: '脱稿回答5题', recommended_first: false },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /脑子很乱先理头绪/ }));
      submitW1Text('下周有英文面试很慌，还有快递没取');

      fireEvent.click(await screen.findByRole('button', { name: /准备下周英文面试/ }));

      const { pickOneContainer, switchBtn } = await waitFor(() => {
        const anchors = screen.queryAllByText(/准备下周英文面试/);
        for (let i = anchors.length - 1; i >= 0; i -= 1) {
          let cur: HTMLElement | null = anchors[i].parentElement;
          for (let depth = 0; depth < 8 && cur && cur !== document.body; depth += 1) {
            if (/脑子很乱先理头绪/.test(cur.textContent ?? '')) {
              break;
            }
            const scoped = within(cur).queryAllByRole('button', {
              name: /长期大目标/,
            }) as HTMLButtonElement[];
            if (scoped.length > 0) {
              return { pickOneContainer: cur, switchBtn: scoped[0] };
            }
            cur = cur.parentElement;
          }
        }
        throw new Error('未在 PickOne 局部容器内找到「长期大目标」归类切换按钮');
      });

      fireEvent.click(switchBtn);

      if (
        stub.requests.length < 2 &&
        !(screen.queryByDisplayValue('梳理英文自我介绍') ?? screen.queryByText('梳理英文自我介绍'))
      ) {
        const isAdvanceBtn = (btn: HTMLButtonElement) => {
          const label = `${btn.textContent ?? ''} ${btn.getAttribute('aria-label') ?? ''}`;
          return btn !== switchBtn && !/不用问了|脑子很乱/.test(label);
        };
        const scopedNextBtns = pickOneContainer.isConnected
          ? (
              within(pickOneContainer).queryAllByRole('button', {
                name: /继续|开始拆解|进入|确认选择/i,
              }) as HTMLButtonElement[]
            ).filter(isAdvanceBtn)
          : [];
        const nextBtns =
          scopedNextBtns.length > 0
            ? scopedNextBtns
            : (
                screen.queryAllByRole('button', {
                  name: /继续|开始拆解|进入|确认选择/i,
                }) as HTMLButtonElement[]
              ).filter(isAdvanceBtn);
        if (nextBtns.length > 0) {
          fireEvent.click(nextBtns[nextBtns.length - 1]);
        }
      }

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(JSON.stringify(stub.requests[1].body)).toContain('准备下周英文面试');
        expect(screen.getByDisplayValue('梳理英文自我介绍')).toBeTruthy();
        expect(screen.getByDisplayValue('模拟高频问答')).toBeTruthy();
      });
    });

    it('F3-T7: 问答面板正确展示单问、2–4 个快捷选项、自由输入框与常驻「不用问了，先出草案」按钮', async () => {
      seedSettings({ apiKey: 'sk-f3-007', disclosureAccepted: true });
      createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              empathy: '我们先把最难的一小块剥出来。',
              text: '你今天大概能抽出多久处理这件事？',
              options: ['15分钟左右', '30分钟左右', '还没想好，你帮我定个默认'],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('整理电脑桌面文件');

      await waitFor(() => {
        expect(screen.getByText(/我们先把最难的一小块剥出来/)).toBeTruthy();
        expect(screen.getByText(/你今天大概能抽出多久处理这件事/)).toBeTruthy();
      });

      expect(screen.getByRole('button', { name: /15分钟左右/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /30分钟左右/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /还没想好，你帮我定个默认/ })).toBeTruthy();
      expect(screen.getByRole('textbox')).toBeTruthy();
      expect(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ })).toBeTruthy();
    });
  });

  // =========================================================================
  // E2E-F4: DeepSeek 契约、质检、≤1 次静默修复重试与降级 (6 tests)
  // =========================================================================
  describe('E2E-F4: DeepSeek 契约、质检、≤1 次静默修复重试与降级', () => {
    it('F4-T1: 请求载荷严格符合 DeepSeek 契约（model、json_object、Bearer Auth）', async () => {
      seedSettings({ apiKey: 'sk-contract-verify', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({ text: '这件事目前卡在哪个动作？' }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('开始写周总结');

      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
      });

      const req = stub.requests[0];
      expect(req.url).toContain('/api/deepseek/chat/completions');
      expect(req.method).toBe('POST');
      expect(req.headers['authorization']).toBe('Bearer sk-contract-verify');
      expect(req.body.model).toBe('deepseek-chat');
      expect(req.body.response_format).toEqual({ type: 'json_object' });
      expect(Array.isArray(req.body.messages)).toBe(true);
      expect(req.body.messages!.length).toBeGreaterThan(0);
    });

    it('F4-T2: 合法的 question 与 action_card 帧均 1 次请求直接通过校验并渲染', async () => {
      seedSettings({ apiKey: 'sk-valid-frames', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              text: '当前手头最方便先打开哪个工具？',
              options: ['本地文档', '浏览器检索'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              summary: '先打开文档列出要点。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '列出文档提纲',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开笔记软件新建一页', est_minutes: 5 },
                    { title: '写下3条要点标题', est_minutes: 5 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('写一份读后感');

      fireEvent.click(await screen.findByRole('button', { name: /本地文档/ }));

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByDisplayValue('列出文档提纲')).toBeTruthy();
        expect(screen.getByDisplayValue('打开笔记软件新建一页')).toBeTruthy();
      });
    });

    it('F4-T3: 首次返回畸形 JSON 时自动执行 1 次静默修复重试，第 2 次合法则成功渲染', async () => {
      seedSettings({ apiKey: 'sk-repair-json', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: {
            choices: [{ message: { content: '{ invalid-json :::' } }],
          },
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              summary: '静默修复后生成的合法行动卡。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '归档报销票据',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开相册把发票照片拖进新建文件夹', est_minutes: 5 },
                    { title: '重命名每张图片为日期加金额', est_minutes: 8 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('整理报销发票');

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByDisplayValue('归档报销票据')).toBeTruthy();
        expect(screen.getByDisplayValue('打开相册把发票照片拖进新建文件夹')).toBeTruthy();
      });
    });

    it('F4-T4: 首次返回含禁用抽象动词（思考/研究）的步骤时静默修复重试 1 次后成功渲染', async () => {
      seedSettings({ apiKey: 'sk-repair-verb', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              summary: '包含抽象动词的不合格草案。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '推进产品调研',
                  is_primary: true,
                  micro_steps: [
                    { title: '思考并研究竞品的核心卖点', est_minutes: 10 },
                    { title: '了解用户痛点并做好准备', est_minutes: 10 },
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
              summary: '修复为具体物理动词的可执行草案。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '记录竞品页面要点',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开竞品官网截图保存首页三屏', est_minutes: 5 },
                    { title: '在表格中填入3个价格档位数字', est_minutes: 8 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('看下竞品主页');

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByDisplayValue('打开竞品官网截图保存首页三屏')).toBeTruthy();
      });
      expect(
        screen.queryByDisplayValue(/思考并研究竞品/) ?? screen.queryByText(/思考并研究竞品/),
      ).toBeNull();
    });

    it('F4-T5: 首次返回超 60 字提问时自动静默修复重试 1 次，第 2 次合规后正常渲染', async () => {
      seedSettings({ apiKey: 'sk-repair-len', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              empathy: '我知道你现在面对一堆未完成的事情一定感到非常焦虑和疲惫，',
              text: '但能否请你告诉我你明天上午九点之前最优先想要推进的那一项具体任务是什么呢？',
              options: ['先做报表', '先回邮件'],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeQuestionFrame({
              empathy: '先稳住节奏。',
              text: '明天上午你最想先解决哪一项？',
              options: ['先做报表', '先回邮件'],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('明天上午要交很多东西');

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByText(/明天上午你最想先解决哪一项/)).toBeTruthy();
      });
    });

    it('F4-T6: DeepSeek 请求等待期展示温和简体中文加载态与可取消按钮', async () => {
      seedSettings({ apiKey: 'sk-loading-ui', disclosureAccepted: true });
      createDeepSeekFetchStub([
        {
          delayMs: 2000,
          json: wrapDeepSeekFrame(makeQuestionFrame({ text: '先从哪一步开始？' })),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('写一份月度计划');

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /取消/i })).toBeTruthy();
      });
      expect(document.body.textContent ?? '').toMatch(/梳理|整理|思考|生成|稍等|稍候|加载|正在/);
    });
  });

  // =========================================================================
  // E2E-F5: 两段式确认卡、行内编辑与 ≤300 字背景摘要 (6 tests)
  // =========================================================================
  describe('E2E-F5: 两段式确认卡、行内编辑与 ≤300 字背景摘要', () => {
    it('F5-T1: 「长期大目标」骨架卡仅展示 2–5 个阶段与完成标志，不泄露下层任务或步骤', async () => {
      seedSettings({ apiKey: 'sk-f5-001', disclosureAccepted: true });
      createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '完成学位论文答辩准备',
              stages: [
                { temp_id: 's1', title: '定稿论文正文', done_signal: '导师确认终稿', recommended_first: true },
                { temp_id: 's2', title: '制作答辩演示文稿', done_signal: '完成15页PPT', recommended_first: false },
                { temp_id: 's3', title: '脱稿试讲计时', done_signal: '控制在10分钟内', recommended_first: false },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      submitW1Text('准备毕业答辩');
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));

      await waitFor(() => {
        expect(screen.getByDisplayValue('完成学位论文答辩准备')).toBeTruthy();
        expect(screen.getByDisplayValue('定稿论文正文')).toBeTruthy();
        expect(screen.getByDisplayValue('制作答辩演示文稿')).toBeTruthy();
        expect(screen.getByDisplayValue('脱稿试讲计时')).toBeTruthy();
      });
      expect(screen.queryByRole('button', { name: /新增.*步骤|添加.*步骤/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /新增.*任务|添加.*任务/i })).toBeNull();
      expect(screen.queryByText(/目标背景摘要/)).toBeNull();
    });

    it('F5-T2: 骨架卡改选第 2 阶段为主攻后确认，后续行动卡针对第 2 阶段展开任务', async () => {
      seedSettings({ apiKey: 'sk-f5-002', disclosureAccepted: true });
      const stub = createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '考取驾驶证',
              stages: [
                { temp_id: 's1', title: '科目一理论刷题', done_signal: '模拟考稳定95分', recommended_first: true },
                { temp_id: 's2', title: '科目二场地练车', done_signal: '五项连贯通过', recommended_first: false },
              ],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: 's2',
              summary: '用户已通过科目一，主攻阶段选为科目二场地练车。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '预约本周教练场地练车',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开约车小程序查看周五上午空档', est_minutes: 5 },
                    { title: '发消息给教练确认练车时间', est_minutes: 5 },
                  ],
                },
                { temp_id: 't2', title: '复盘倒车入库点位', is_primary: false, micro_steps: [] },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      submitW1Text('考驾照');
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));

      await waitFor(() => {
        expect(screen.getByDisplayValue('科目二场地练车')).toBeTruthy();
      });

      const stage2Node = screen.getByDisplayValue('科目二场地练车');
      let stage2Container: HTMLElement | null = stage2Node as HTMLElement;
      let stage2PrimaryBtn: HTMLButtonElement | null = null;
      for (let depth = 0; depth < 5 && stage2Container; depth += 1) {
        const candidates = within(stage2Container).queryAllByRole('button', {
          name: /设为主攻|选择该阶段|主攻|选择|设为/i,
        }) as HTMLButtonElement[];
        if (candidates.length > 0 && !/科目一理论刷题/.test(stage2Container.textContent ?? '')) {
          stage2PrimaryBtn = candidates[0];
          break;
        }
        stage2Container = stage2Container.parentElement;
      }
      if (stage2PrimaryBtn) {
        fireEvent.click(stage2PrimaryBtn);
      } else {
        fireEvent.click(stage2Node);
      }

      fireEvent.click(
        screen.getByRole('button', { name: /确认.*(骨架|阶段|下一步|继续)|确定并继续|下一步/i }),
      );

      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
        expect(screen.getByDisplayValue('预约本周教练场地练车')).toBeTruthy();
        expect(screen.getByDisplayValue('打开约车小程序查看周五上午空档')).toBeTruthy();
      });
      expect(JSON.stringify(stub.requests[1].body)).toContain('科目二场地练车');
    });

    it('F5-T3: 在行动确认卡行内修改标题、删减条目与新增条目，落库后列表与存储精确反映修改结果', async () => {
      seedSettings({ apiKey: 'sk-f5-003', disclosureAccepted: true });
      createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: null,
              summary: '行内编辑测试背景。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '原始任务名称',
                  is_primary: true,
                  micro_steps: [
                    { title: '保留并修改的第一步', est_minutes: 5 },
                    { title: '待删除的第二步', est_minutes: 5 },
                  ],
                },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /眼前一件事/ }));
      submitW1Text('测试行内编辑');

      await waitFor(() => {
        expect(screen.getByDisplayValue('原始任务名称')).toBeTruthy();
      });

      fireEvent.change(screen.getByDisplayValue('原始任务名称'), {
        target: { value: '改名后的任务名称' },
      });
      fireEvent.change(screen.getByDisplayValue('保留并修改的第一步'), {
        target: { value: '打开编辑器修改后的第一步' },
      });

      // 删除第二个步骤
      const deleteButtons = screen.getAllByRole('button', { name: /删除|移除/i });
      fireEvent.click(deleteButtons[deleteButtons.length - 1]);

      // 新增一条步骤
      const addStepBtn = screen.getByRole('button', {
        name: /新增.*步骤|添加.*步骤|补充.*步骤|加一项|加一步|\+.*步骤/i,
      });
      const beforeTextboxes = new Set(screen.getAllByRole('textbox'));
      fireEvent.click(addStepBtn);
      const afterTextboxes = screen.getAllByRole('textbox') as Array<HTMLInputElement | HTMLTextAreaElement>;
      const newStepInput =
        afterTextboxes.find((el) => !beforeTextboxes.has(el)) ??
        afterTextboxes.find((el) => el.value === '');
      if (!newStepInput) {
        throw new Error('点击新增步骤后未找到新增步骤输入框');
      }
      fireEvent.change(newStepInput, { target: { value: '写完后点击保存按钮' } });

      fireEvent.click(
        screen.getByRole('button', { name: /确认.*(保存|落库|创建|行动|计划)|保存并继续|确认落库|确认/i }),
      );
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /立刻开始第一步/ })).toBeTruthy();
      });

      const raw = getRawEntitiesJson() ?? '';
      expect(raw).toContain('改名后的任务名称');
      expect(raw).toContain('打开编辑器修改后的第一步');
      expect(raw).toContain('写完后点击保存按钮');
      expect(raw).not.toContain('待删除的第二步');
    });

    it('F5-T4: 「长期大目标」落库后非主攻阶段保持「未拆解」，未展开任务保持「待拆解」', async () => {
      seedSettings({ apiKey: 'sk-f5-004', disclosureAccepted: true });
      createDeepSeekFetchStub([
        {
          json: wrapDeepSeekFrame(
            makeSkeletonFrame({
              goalTitle: '掌握 Rust 基础语法',
              stages: [
                { temp_id: 's1', title: '完成前四章阅读与练习', done_signal: '跑通所有权练习', recommended_first: true },
                { temp_id: 's2', title: '写一个命令行小工具', done_signal: '可编译运行', recommended_first: false },
              ],
            }),
          ),
        },
        {
          json: wrapDeepSeekFrame(
            makeActionFrame({
              targetStageId: 's1',
              summary: '零基础入门，本周先攻克第一阶段。',
              tasks: [
                {
                  temp_id: 't1',
                  title: '搭建练习目录并跑通第1题',
                  is_primary: true,
                  micro_steps: [
                    { title: '打开终端进入练习目录', est_minutes: 5 },
                    { title: '新建文件抄写第一个示例并保存', est_minutes: 10 },
                  ],
                },
                { temp_id: 't2', title: '整理借用规则笔记', is_primary: false, micro_steps: [] },
              ],
            }),
          ),
        },
      ]);

      await renderApp({ clearStorage: false });
      fireEvent.click(screen.getByRole('button', { name: /长期大目标/ }));
      submitW1Text('系统入门一门新语言');
      fireEvent.click(screen.getByRole('button', { name: /不用问了[，,]?\s*先出草案/ }));

      await waitFor(() => {
        expect(screen.getByDisplayValue('掌握 Rust 基础语法')).toBeTruthy();
      });
      fireEvent.click(
        screen.getByRole('button', { name: /确认.*(骨架|阶段|下一步|继续)|确定并继续|下一步/i }),
      );

      await waitFor(() => {
        expect(screen.getByDisplayValue('搭建练习目录并跑通第1题')).toBeTruthy();
      });
      fireEvent.click(
        screen.getByRole('button', { name: /确认.*(保存|落库|创建|行动|计划)|保存并继续|确认落库|确认/i }),
      );
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ })).toBeTruthy();
      });
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      const entities = JSON.parse(getRawEntitiesJson() ?? '{}');
      const unexpandedStage = (entities.stages ?? []).find((s: { title: string }) =>
        s.title.includes('写一个命令行小工具'),
      );
      const pendingTask = (entities.tasks ?? []).find((t: { title: string }) =>
        t.title.includes('整理借用规则笔记'),
      );
      expect(unexpandedStage?.status).toBe('unexpanded');
      expect(pendingTask?.status).toBe('pending_split');
      expect(screen.getAllByText(/未拆解/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText(/待拆解/)).toBeTruthy();
    });

    it('F5-T5: 「眼前一件事」落库不强建 Goal，任务归入「日常零散」且 goal_id 与 stage_id 为 null', async () => {
      seedSettings({ apiKey: 'sk-f5-005', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('寄出挂号信');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      await waitFor(() => {
        expect(screen.getByText(/日常零散/)).toBeTruthy();
        expect(screen.getByText('寄出挂号信')).toBeTruthy();
      });

      const entities = JSON.parse(getRawEntitiesJson() ?? '{}');
      expect(entities.goals ?? []).toHaveLength(0);
      expect(entities.tasks[0].goal_id).toBeNull();
      expect(entities.tasks[0].stage_id).toBeNull();
    });

    it('F5-T6: 首次落库同步写入 ≤300 字「目标背景摘要」，支持查看与手工修改且刷新保留', async () => {
      seedSettings({ apiKey: 'sk-f5-006', disclosureAccepted: true });
      const app = await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('整理年度书单');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      expect(getRawEntitiesJson()).toContain('先把桌面清空');

      let summaryEditor =
        screen.queryByDisplayValue(/先把桌面清空/) ??
        screen.queryByLabelText(/背景摘要|目标背景摘要/i);
      if (!summaryEditor) {
        const taskNode = screen.getByText('整理年度书单');
        const editSummaryBtn =
          findScopedButton(taskNode, /背景|摘要/i) ??
          screen.queryAllByRole('button', { name: /背景|摘要/i })[0] ??
          screen.queryAllByRole('button', { name: /编辑/i })[0];
        if (!editSummaryBtn) {
          throw new Error('未找到编辑摘要按钮');
        }
        fireEvent.click(editSummaryBtn);
        summaryEditor = await waitFor(
          () =>
            screen.queryByDisplayValue(/先把桌面清空/) ??
            screen.getByLabelText(/背景摘要|目标背景摘要/i),
        );
      }
      fireEvent.change(summaryEditor, {
        target: { value: '更新后的背景摘要：每周日晚整理3本已读书目。' },
      });
      const saveSummaryBtn = findScopedButton(summaryEditor as HTMLElement, /保存摘要|保存/i);
      if (saveSummaryBtn) {
        fireEvent.click(saveSummaryBtn);
      }

      const reloaded = await app.reloadApp();
      expect(getRawEntitiesJson()).toContain('更新后的背景摘要：每周日晚整理3本已读书目。');
      reloaded.unmount();
    });
  });

  // =========================================================================
  // E2E-F6: 破冰三选一出口与降噪单步正计时 (6 tests)
  // =========================================================================
  describe('E2E-F6: 破冰三选一出口与降噪单步正计时', () => {
    it('F6-T1: 行动确认卡落库后立即弹出破冰三选一出口', async () => {
      seedSettings({ apiKey: 'sk-f6-001', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('准备演讲开场白');

      expect(screen.getByRole('button', { name: /立刻开始第一步/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /放进今天的某个时段|先去今日时段|排入今日时段/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ })).toBeTruthy();
    });

    it('F6-T2: 点击「立刻开始第一步」直达第 1 个最小步骤的降噪单步正计时页', async () => {
      seedSettings({ apiKey: 'sk-f6-002', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('整理桌面');

      fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));

      await waitFor(() => {
        expect(screen.getByText('收走桌上水杯和杂物放回原位')).toBeTruthy();
        expect(screen.getByText(/00:0\d/)).toBeTruthy();
        expect(screen.getByRole('button', { name: /暂停/ })).toBeTruthy();
        expect(screen.getByRole('button', { name: /完成这一步/ })).toBeTruthy();
      });
    });

    it('F6-T3: 点击「放进今天的某个时段」选择下午时段后，任务出现在今日时段视图中', async () => {
      seedSettings({ apiKey: 'sk-f6-003', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('整理发票收据');

      const afternoonBtn = screen.queryByRole('button', { name: /下午/ });
      if (afternoonBtn) {
        fireEvent.click(afternoonBtn);
        fireEvent.click(screen.getByRole('button', { name: /放进今天的某个时段|先去今日时段|排入今日时段/ }));
      } else {
        fireEvent.click(screen.getByRole('button', { name: /放进今天的某个时段|先去今日时段|排入今日时段/ }));
        fireEvent.click(await screen.findByRole('button', { name: /下午/ }));
      }
      confirmTodaySlotIfNeeded();

      await waitFor(() => {
        expect(screen.getByText('整理发票收据')).toBeTruthy();
      });
      const entities = JSON.parse(getRawEntitiesJson() ?? '{}');
      expect((entities.scheduleBlocks ?? entities.schedule_blocks ?? []).length).toBeGreaterThanOrEqual(1);
    });

    it('F6-T4: 点击「先存着，稍后再说」回到主视图，刚落库任务与步骤完整显示', async () => {
      seedSettings({ apiKey: 'sk-f6-004', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('整理相机照片');

      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      await waitFor(() => {
        expect(screen.getByText('整理相机照片')).toBeTruthy();
        expect(screen.getByText('收走桌上水杯和杂物放回原位')).toBeTruthy();
      });
    });

    it('F6-T5: 启动正计时后秒数向上递增，点击「暂停」实时保存 elapsed_seconds，点「继续」接着累计', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      seedSettings({ apiKey: 'sk-f6-005', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('校准季度预算表');

      fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /暂停/ })).toBeTruthy();
      });

      vi.advanceTimersByTime(12_000);
      await waitFor(() => {
        expect(screen.getByText(/00:1[2-9]/)).toBeTruthy();
      });

      fireEvent.click(screen.getByRole('button', { name: /暂停/ }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /^继续$|继续计时|继续这一步/ })).toBeTruthy();
      });

      const entitiesAfterPause = JSON.parse(getRawEntitiesJson() ?? '{}');
      const step = (entitiesAfterPause.microSteps ?? entitiesAfterPause.micro_steps ?? [])[0];
      expect(step.status).toBe('paused');
      expect(step.elapsed_seconds).toBeGreaterThanOrEqual(12);

      fireEvent.click(screen.getByRole('button', { name: /^继续$|继续计时|继续这一步/ }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /暂停/ })).toBeTruthy();
      });
      vi.advanceTimersByTime(5_000);
      await waitFor(() => {
        expect(screen.getByText(/00:1[7-9]|00:2\d/)).toBeTruthy();
      });
    });

    it('F6-T6: 计时中点击「先做到这儿」退出计时，刷新页面后重进计时页秒数继承不归零', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      seedSettings({ apiKey: 'sk-f6-006', disclosureAccepted: true });
      const app = await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('整理错题本');

      fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /先做到这儿/ })).toBeTruthy();
      });

      vi.advanceTimersByTime(15_000);
      await waitFor(() => {
        expect(screen.getByText(/00:1[5-9]/)).toBeTruthy();
      });

      fireEvent.click(screen.getByRole('button', { name: /先做到这儿/ }));
      await waitFor(() => {
        expect(screen.getByText('整理错题本')).toBeTruthy();
      });

      const reloaded = await app.reloadApp();
      const startBtns = await screen.findAllByRole('button', { name: /开始这一步|继续这一步|继续计时/ });
      fireEvent.click(startBtns[0]);

      await waitFor(() => {
        expect(screen.getByText(/00:1[5-9]|00:2\d/)).toBeTruthy();
      });
      reloaded.unmount();
    });
  });

  // =========================================================================
  // E2E-F7: 步骤完成/撤销与今日成就条 (5 tests)
  // =========================================================================
  describe('E2E-F7: 步骤完成/撤销与今日成就条', () => {
    it('F7-T1: 正计时页点击「完成这一步」，步骤标为已完成并温和展示下一步', async () => {
      seedSettings({ apiKey: 'sk-f7-001', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('清洗键盘');

      fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));
      fireEvent.click(await screen.findByRole('button', { name: /完成这一步/ }));

      await waitFor(() => {
        expect(screen.getByText(/擦拭桌面并只留一台电脑/)).toBeTruthy();
      });
      assertNoForbiddenCopy();
    });

    it('F7-T2: 计时超过 1 分钟后完成步骤，主视图「今日成就条」立即累加完成步数与真实分钟数', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      seedSettings({ apiKey: 'sk-f7-002', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('整理邮件收件箱');

      fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /完成这一步/ })).toBeTruthy();
      });

      vi.advanceTimersByTime(65_000);
      fireEvent.click(screen.getByRole('button', { name: /完成这一步/ }));
      const backBtn = screen.queryAllByRole('button', {
        name: /先休息一下|回清单|返回|先做到这儿|关闭|梳理与清单/i,
      })[0];
      if (backBtn) {
        fireEvent.click(backBtn);
      }

      await waitFor(() => {
        const achievementText = getAchievementBarText();
        expect(achievementText).toMatch(/(?<!\d)1\s*(?:步|项|个)/);
        expect(achievementText).toMatch(/(?<!\d)1\s*分钟/);
      });
    });

    it('F7-T3: 展开「今日成就条」可查看今日已划掉的步骤明细', async () => {
      seedSettings({ apiKey: 'sk-f7-003', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('核对银行对账单');

      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));
      const stepItem = await screen.findByText('收走桌上水杯和杂物放回原位');
      const stepRow = stepItem.closest('li') ?? stepItem.closest('div') ?? document.body;
      fireEvent.click(
        within(stepRow as HTMLElement).getByRole('button', { name: /^完成$|勾选完成|完成这一步/i }),
      );

      const toggleBtn = screen.getByRole('button', { name: /今日成就|查看明细|展开/i });
      fireEvent.click(toggleBtn);

      await waitFor(() => {
        const achievementSection = screen.getByLabelText('今日成就');
        expect(within(achievementSection).getByText('收走桌上水杯和杂物放回原位')).toBeTruthy();
      });
    });

    it('F7-T4: 点击「撤销完成」后步骤回退至待开始，今日成就条步数与分钟数精确回退', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      seedSettings({ apiKey: 'sk-f7-004', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('配置项目文档');

      fireEvent.click(screen.getByRole('button', { name: /立刻开始第一步/ }));
      vi.advanceTimersByTime(62_000);
      fireEvent.click(await screen.findByRole('button', { name: /完成这一步/ }));
      const exitBtn = screen.queryAllByRole('button', {
        name: /先休息一下|回清单|返回|先做到这儿|关闭|梳理与清单/i,
      })[0];
      if (exitBtn) {
        fireEvent.click(exitBtn);
      }

      await waitFor(() => {
        expect(screen.getByText(/今日成就/)).toBeTruthy();
      });

      const undoBtn = screen.getByRole('button', { name: /撤销完成|撤销/i });
      fireEvent.click(undoBtn);

      await waitFor(() => {
        const achievementText = getAchievementBarText();
        expect(achievementText).toMatch(/(?<!\d)0\s*(?:步|项|个)/);
        expect(achievementText).toMatch(/(?<!\d)0\s*分钟/);
      });
    });

    it('F7-T5: 任务下全部最小步骤勾完后温和提示是否将任务标记为已完成，确认后更新状态', async () => {
      seedSettings({ apiKey: 'sk-f7-005', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('归还图书馆书籍');

      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      const step1 = await screen.findByText('收走桌上水杯和杂物放回原位');
      const step1Container = step1.closest('li') ?? step1.closest('div') ?? document.body;
      fireEvent.click(within(step1Container as HTMLElement).getByRole('button', { name: /完成|勾选/i }));
      await waitFor(() => {
        expect(within(step1Container as HTMLElement).getByRole('button', { name: /撤销完成/ })).toBeTruthy();
      });

      const step2 = await screen.findByText('擦拭桌面并只留一台电脑');
      const step2Container = step2.closest('li') ?? step2.closest('div') ?? document.body;
      fireEvent.click(within(step2Container as HTMLElement).getByRole('button', { name: /完成|勾选/i }));

      await waitFor(() => {
        expect(screen.getByText(/要把任务「归还图书馆书籍」也标记为已完成吗/)).toBeTruthy();
      });

      const confirmTaskDone = await screen.findByRole('button', {
        name: /标记.*已完成|完成任务|确认完成|好/i,
      });
      fireEvent.click(confirmTaskDone);

      await waitFor(() => {
        const entities = JSON.parse(getRawEntitiesJson() ?? '{}');
        expect(entities.tasks[0].status).toBe('completed');
      });
    });
  });

  // =========================================================================
  // E2E-F8: 离线列表、今日时段与负向合规红线 (6 tests)
  // =========================================================================
  describe('E2E-F8: 离线列表、今日时段与负向合规红线', () => {
    it('F8-T1: 完全断网且无 Key 状态下仍可查看已有「长期大目标」与「日常零散」任务步骤', async () => {
      seedSettings({ apiKey: 'sk-f8-temp', disclosureAccepted: true });
      const app = await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('离线查看测试任务');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      // 清除 Key 并模拟断网重启
      openSettingsView();
      fireEvent.click(screen.getByRole('button', { name: /清除.*Key|清空.*Key|移除.*Key/i }));
      closeSettingsIfNeeded();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new TypeError('Failed to fetch');
        }),
      );

      const reloaded = await app.reloadApp();
      expect(await screen.findByText(/日常零散/)).toBeTruthy();
      expect(screen.getByText('离线查看测试任务')).toBeTruthy();
      expect(screen.getByText('收走桌上水杯和杂物放回原位')).toBeTruthy();
      reloaded.unmount();
    });

    it('F8-T2: 离线状态下支持手工新增步骤与重命名节点，刷新页面后依然持久化', async () => {
      seedSettings({ apiKey: 'sk-f8-edit', disclosureAccepted: true });
      const app = await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('离线编辑样本');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      openSettingsView();
      fireEvent.click(screen.getByRole('button', { name: /清除.*Key|清空.*Key|移除.*Key/i }));
      closeSettingsIfNeeded();

      // 1. 离线手工重命名已有任务节点
      const inlineRenameInput = screen.queryByDisplayValue('离线编辑样本') as HTMLInputElement | null;
      if (inlineRenameInput) {
        fireEvent.change(inlineRenameInput, { target: { value: '离线重命名后的样本' } });
        fireEvent.blur(inlineRenameInput);
        const saveRenameBtn = findScopedButton(inlineRenameInput, /保存|确认/i);
        if (saveRenameBtn) {
          fireEvent.click(saveRenameBtn);
        }
      } else {
        const taskNode = screen.getByText('离线编辑样本');
        let taskContainer: HTMLElement | null = taskNode as HTMLElement;
        let renameBtn: HTMLButtonElement | null = null;
        for (let depth = 0; depth < 5 && taskContainer; depth += 1) {
          const btns = within(taskContainer).queryAllByRole('button', {
            name: /重命名|改名|编辑名称|编辑/i,
          }) as HTMLButtonElement[];
          if (btns.length > 0) {
            renameBtn = btns[0];
            break;
          }
          taskContainer = taskContainer.parentElement;
        }
        if (!renameBtn) {
          throw new Error('未找到任务重命名入口');
        }
        fireEvent.click(renameBtn);
        const editInput = await waitFor(() => screen.getByDisplayValue('离线编辑样本'));
        fireEvent.change(editInput, { target: { value: '离线重命名后的样本' } });
        const confirmRenameBtn = findScopedButton(editInput, /保存|确认|确定/i);
        if (confirmRenameBtn) {
          fireEvent.click(confirmRenameBtn);
        }
      }

      await waitFor(() => {
        expect(getRawEntitiesJson()).toContain('离线重命名后的样本');
      });

      // 2. 离线手工新增步骤
      const addBtn = screen.getByRole('button', {
        name: /新增.*步骤|添加.*步骤|补充.*步骤|加一项|加一步|\+.*步骤/i,
      });
      const beforeInputs = new Set(screen.queryAllByRole('textbox'));
      fireEvent.click(addBtn);
      const afterInputs = screen.getAllByRole('textbox') as Array<HTMLInputElement | HTMLTextAreaElement>;
      const targetInput =
        afterInputs.find((el) => !beforeInputs.has(el)) ?? afterInputs[afterInputs.length - 1];
      fireEvent.change(targetInput, { target: { value: '手工新增的第三步检查表' } });
      const confirmAdd = findScopedButton(targetInput, /保存|确认|添加/i);
      if (confirmAdd) {
        fireEvent.click(confirmAdd);
      }

      await waitFor(() => {
        expect(getRawEntitiesJson()).toContain('手工新增的第三步检查表');
      });

      const reloaded = await app.reloadApp();
      expect(await screen.findByText('离线重命名后的样本')).toBeTruthy();
      expect(screen.getByText('手工新增的第三步检查表')).toBeTruthy();
      reloaded.unmount();
    });

    it('F8-T3: 离线状态下将任务排入「今日时段」，并可在时段内直接启动步骤正计时', async () => {
      seedSettings({ apiKey: 'sk-f8-sched', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('离线排程样本');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      openSettingsView();
      fireEvent.click(screen.getByRole('button', { name: /清除.*Key|清空.*Key|移除.*Key/i }));
      closeSettingsIfNeeded();

      const scheduleBtn = screen.getByRole('button', { name: /排入今日|加入今日时段|放进今天/i });
      const slotSelect = screen.queryByRole('combobox', { name: /今日时段|时段/i });
      if (slotSelect) {
        fireEvent.change(slotSelect, { target: { value: 'evening' } });
        fireEvent.click(scheduleBtn);
      } else {
        fireEvent.click(scheduleBtn);
        fireEvent.click(await screen.findByRole('button', { name: /晚上/ }));
      }
      confirmTodaySlotIfNeeded();

      const scheduleTab = screen.queryByRole('button', { name: /^今日时段$/ });
      if (scheduleTab) {
        fireEvent.click(scheduleTab);
      }

      await waitFor(() => {
        expect(screen.getByText('离线排程样本')).toBeTruthy();
      });

      const startButtons = screen.getAllByRole('button', { name: /开始这一步/ });
      fireEvent.click(startButtons[0]);
      await waitFor(() => {
        expect(screen.getByText(/00:0\d/)).toBeTruthy();
      });
    });

    it('F8-T4: 删除包含子步骤的父任务时弹出二次确认，确认后父子节点同步级联删除且刷新不复活', async () => {
      seedSettings({ apiKey: 'sk-f8-del', disclosureAccepted: true });
      const app = await renderApp({ clearStorage: false });
      await completeSingleTaskOnboarding('待级联删除的任务');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));

      const taskNode = screen.getByText('待级联删除的任务');
      const deleteBtn = findScopedButton(taskNode, /删除任务|^删除$/i);
      if (!deleteBtn) {
        throw new Error('未找到任务删除按钮');
      }
      fireEvent.click(deleteBtn);

      const confirmDeleteBtn = await screen.findByRole('button', { name: /确认删除|确定删除|确认/i });
      fireEvent.click(confirmDeleteBtn);

      await waitFor(() => {
        expect(screen.queryByText('待级联删除的任务')).toBeNull();
      });

      const reloaded = await app.reloadApp();
      expect(screen.queryByText('待级联删除的任务')).toBeNull();
      expect(getRawEntitiesJson() ?? '').not.toContain('收走桌上水杯和杂物放回原位');
      reloaded.unmount();
    });

    it('F8-T5: 全界面保持温和简体中文“减压梳理搭子”体感，零禁用隐私承诺与说教鸡汤文案', async () => {
      seedSettings({ apiKey: 'sk-f8-copy', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      assertNoForbiddenCopy();

      await completeSingleTaskOnboarding('检查界面合规文案');
      assertNoForbiddenCopy();

      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));
      assertNoForbiddenCopy();
    });

    it('F8-T6: 严格隔离 docs/archive/ 旧版监控功能：零前台进程观察、偏离判定、11 态放置与红色逾期标签', async () => {
      seedSettings({ apiKey: 'sk-f8-archive', disclosureAccepted: true });
      await renderApp({ clearStorage: false });
      openSettingsView();
      assertNoLegacyMonitoring();
      assertNoRedOverdueBadges();
      closeSettingsIfNeeded();

      await completeSingleTaskOnboarding('验证零旧版监控');
      fireEvent.click(screen.getByRole('button', { name: /先存着[，,]?\s*稍后再说/ }));
      assertNoLegacyMonitoring();
      assertNoRedOverdueBadges();

      const startBtns = screen.getAllByRole('button', { name: /开始这一步/ });
      fireEvent.click(startBtns[0]);
      assertNoLegacyMonitoring();
      assertNoRedOverdueBadges();
    });
  });
});
