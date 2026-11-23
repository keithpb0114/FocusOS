import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CommitActionPlanPayload } from '../../src/adapters';
import { createFocusStore } from '../../src/orchestrator';
import { ActionCardView } from '../../src/ui/components/ActionCardView';
import {
  createMemoryStorage,
  createScriptedHttp,
  createSeededTestStore,
  makeActionPayload,
  renderWithStore,
  wrapDeepSeekFrame,
} from './helpers/renderWithStore';

describe('ActionCardView', () => {
  it('UI-ACT-01 ~ UI-ACT-03: supports inline editing, add/remove empty-guards, and non-blocking abstract verb hints', async () => {
    const { store, storage } = await createSeededTestStore({
      apiKey: 'sk-act',
      disclosureAccepted: true,
      handlers: [() => wrapDeepSeekFrame(makeActionPayload(null, '行动卡编辑测试'))],
    });

    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('准备技术分享');

    renderWithStore(<ActionCardView />, store);

    expect(screen.getByText('归入：日常零散')).toBeInTheDocument();

    // 修改任务标题与步骤 1 为包含抽象动词「思考」
    fireEvent.change(screen.getByLabelText('任务名称'), {
      target: { value: '完成分享初稿' },
    });
    fireEvent.change(screen.getByLabelText('任务 1 步骤 1 标题'), {
      target: { value: '思考一下大纲结构' },
    });
    fireEvent.change(screen.getByLabelText('任务 1 步骤 1 预计分钟'), {
      target: { value: '10' },
    });

    // 触发非阻断温和词表提示，但确认保存按钮依然可用
    await waitFor(() => {
      expect(screen.getByText(/保持现状也可直接保存/)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: '确认保存计划' })).toBeEnabled();

    // 防删空：仅剩 1 个任务时删除任务被拦截；删到仅剩 1 个步骤时再删被拦截
    fireEvent.click(screen.getByRole('button', { name: '删除任务 1' }));
    expect(screen.getByRole('alert').textContent).toContain('至少需要保留 1 个任务');

    fireEvent.click(screen.getByRole('button', { name: '删除任务 1 步骤 2' }));
    expect(store.getState().actionDraft?.tasks[0].micro_steps).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '删除任务 1 步骤 1' }));
    expect(store.getState().actionDraft?.tasks[0].micro_steps).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toContain('至少需要保留 1 个最小步骤');

    // 虽有抽象动词温和提示，仍可成功确认保存落库
    fireEvent.click(screen.getByRole('button', { name: '确认保存计划' }));
    await waitFor(async () => {
      const tree = await storage.getGoalTree();
      expect(tree.looseTasks).toHaveLength(1);
    });
    const tree = await storage.getGoalTree();
    expect(tree.looseTasks[0].task.title).toBe('完成分享初稿');
    expect(tree.looseTasks[0].microSteps[0].title).toBe('思考一下大纲结构');
    expect(tree.looseTasks[0].microSteps[0].est_minutes).toBe(10);
  });

  it('UI-ACT-04: shows N / 300 字 counter and blocks commit when summary exceeds 300 chars', async () => {
    const { store, storage } = await createSeededTestStore({
      apiKey: 'sk-sum',
      disclosureAccepted: true,
      handlers: [() => wrapDeepSeekFrame(makeActionPayload(null, '初始摘要'))],
    });

    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('整理笔记');

    renderWithStore(<ActionCardView />, store);

    expect(screen.getByText('4 / 300 字')).toBeInTheDocument();

    const summaryBox = screen.getByLabelText('目标背景摘要');
    fireEvent.change(summaryBox, { target: { value: '字'.repeat(301) } });
    expect(screen.getByText('301 / 300 字')).toBeInTheDocument();
    expect(screen.getByText(/当前超出 1 字/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '确认保存计划' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('300');
    });
    expect((await storage.getGoalTree()).looseTasks).toHaveLength(0);

    // 精简到 280 字后可成功落库
    const validSummary = '稳'.repeat(280);
    fireEvent.change(summaryBox, { target: { value: validSummary } });
    fireEvent.click(screen.getByRole('button', { name: '确认保存计划' }));
    await waitFor(async () => {
      expect((await storage.getGoalTree()).looseTasks).toHaveLength(1);
    });
    expect((await storage.getGoalTree()).looseTasks[0].task.background_summary).toBe(validSummary);
  });

  it('UI-ACT-05: disables both confirm and cancel buttons while isCommittingDraft is true', async () => {
    const { adapter: baseStorage } = createMemoryStorage();
    await baseStorage.saveSetting('api_key', 'sk-lock-ui');
    await baseStorage.saveSetting('disclosure_accepted', 'true');

    let releaseCommit: (() => void) | null = null;
    const slowStorage = Object.assign(
      Object.create(Object.getPrototypeOf(baseStorage)),
      baseStorage,
      {
        async commitActionPlan(payload: CommitActionPlanPayload): Promise<void> {
          await new Promise<void>((resolve) => {
            releaseCommit = resolve;
          });
          return baseStorage.commitActionPlan(payload);
        },
      },
    );

    const { http } = createScriptedHttp([
      () => wrapDeepSeekFrame(makeActionPayload(null, '并发锁定')),
    ]);
    const store = createFocusStore({ storage: slowStorage, http });
    await store.getState().hydrate();
    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('提交报告');

    renderWithStore(<ActionCardView />, store);

    const confirmBtn = screen.getByRole('button', { name: '确认保存计划' });
    const cancelBtn = screen.getByRole('button', { name: '取消' });

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(store.getState().isCommittingDraft).toBe(true);
    });
    expect(screen.getByRole('button', { name: '正在保存…' })).toBeDisabled();
    expect(cancelBtn).toBeDisabled();

    releaseCommit!();

    await waitFor(() => {
      expect(store.getState().isCommittingDraft).toBe(false);
    });
    expect(store.getState().isIcebreakerModalOpen).toBe(true);
  });
});
