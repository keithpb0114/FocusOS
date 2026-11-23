import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FocusTimerView } from '../../src/ui/components/FocusTimerView';
import {
  createSeededTestStore,
  makeActionPayload,
  renderWithStore,
  wrapDeepSeekFrame,
} from './helpers/renderWithStore';

describe('FocusTimerView', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('UI-TMR-01 & UI-TMR-02: counts up from 00:00, pauses with real persistence, and resumes cleanly', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    const { store, advanceTime } = await createSeededTestStore({
      apiKey: 'sk-tmr',
      disclosureAccepted: true,
      handlers: [() => wrapDeepSeekFrame(makeActionPayload(null, '计时测试'))],
    });

    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('写技术方案');
    const commitRes = await store.getState().commitActionCard();
    if (!commitRes.ok) return;

    await store.getState().chooseIcebreakerExit('start_first_step');

    renderWithStore(<FocusTimerView />, store);
    expect(screen.getByText('00:00')).toBeInTheDocument();
    expect(screen.queryByText(/倒计时|还剩/)).not.toBeInTheDocument();

    // 推进 12 秒并触发 setInterval tick
    await act(async () => {
      advanceTime(12_000);
      vi.advanceTimersByTime(12_000);
    });
    expect(screen.getByText('00:12')).toBeInTheDocument();

    // 点击暂停 -> 落盘 elapsed_seconds = 12，并生成 StepSession
    fireEvent.click(screen.getByRole('button', { name: '暂停' }));
    await waitFor(() => {
      expect(store.getState().activeTimer?.status).toBe('paused');
    });
    expect(store.getState().goalTree.looseTasks[0].microSteps[0].elapsed_seconds).toBe(12);
    expect(store.getState().todayStepSessions).toHaveLength(1);

    // 点击继续 -> 从 00:12 向上续计
    fireEvent.click(screen.getByRole('button', { name: '继续' }));
    await waitFor(() => {
      expect(store.getState().activeTimer?.status).toBe('running');
    });

    await act(async () => {
      advanceTime(5_000);
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByText('00:17')).toBeInTheDocument();
  });

  it('UI-TMR-03: saves accumulated seconds and returns home when clicking 先做到这儿', async () => {
    const { store, advanceTime } = await createSeededTestStore({
      apiKey: 'sk-exit-tmr',
      disclosureAccepted: true,
      handlers: [() => wrapDeepSeekFrame(makeActionPayload(null, '退出保存'))],
    });

    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('整理书单');
    await store.getState().commitActionCard();
    await store.getState().chooseIcebreakerExit('start_first_step');

    renderWithStore(<FocusTimerView />, store);

    advanceTime(25_000);
    fireEvent.click(screen.getByRole('button', { name: '先做到这儿' }));

    await waitFor(() => {
      expect(store.getState().activeView).toBe('home');
    });
    expect(store.getState().activeTimer).toBeNull();
    const step = store.getState().goalTree.looseTasks[0].microSteps[0];
    expect(step.status).toBe('paused');
    expect(step.elapsed_seconds).toBe(25);
  });

  it('UI-TMR-04 & UI-TMR-05: completes step, guides to next step, and prompts gentle task completion after all steps finish', async () => {
    const { store, advanceTime } = await createSeededTestStore({
      apiKey: 'sk-complete-tmr',
      disclosureAccepted: true,
      handlers: [() => wrapDeepSeekFrame(makeActionPayload(null, '全部完成'))],
    });

    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('整理照片');
    await store.getState().commitActionCard();
    await store.getState().chooseIcebreakerExit('start_first_step');

    renderWithStore(<FocusTimerView />, store);

    // 完成第 1 步（累计 70 秒）-> 出现下一步引导
    advanceTime(70_000);
    fireEvent.click(screen.getByRole('button', { name: '完成这一步' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '继续下一步' })).toBeInTheDocument();
    });
    expect(store.getState().todayAchievement.completedStepCount).toBe(1);
    expect(store.getState().todayAchievement.totalMinutes).toBe(1);

    // 点击继续下一步，再完成第 2 步 -> 触发温和任务完成询问
    fireEvent.click(screen.getByRole('button', { name: '继续下一步' }));
    await waitFor(() => {
      expect(store.getState().activeTimer?.status).toBe('running');
    });

    advanceTime(60_000);
    fireEvent.click(screen.getByRole('button', { name: '完成这一步' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '标记任务已完成' })).toBeInTheDocument();
    });
    expect(store.getState().todayAchievement.completedStepCount).toBe(2);
    expect(store.getState().todayAchievement.totalMinutes).toBe(2);

    fireEvent.click(screen.getByRole('button', { name: '标记任务已完成' }));
    await waitFor(() => {
      expect(store.getState().goalTree.looseTasks[0].task.status).toBe('completed');
    });
  });

  it('UI-TMR-06: never leaks another task completion prompt into current task step-next guidance', async () => {
    const { store, storage } = await createSeededTestStore();
    const nowIso = '2026-11-22T09:00:00.000Z';

    await storage.upsertTask({
      id: 'task_a',
      goal_id: null,
      stage_id: null,
      title: '任务A（1步）',
      background_summary: '背景A',
      status: 'active',
      sort_order: 0,
      created_at: nowIso,
      updated_at: nowIso,
    });
    await storage.upsertMicroStep({
      id: 'step_a1',
      task_id: 'task_a',
      title: '任务A唯一一步',
      est_minutes: 5,
      elapsed_seconds: 0,
      stuck_count: 0,
      status: 'todo',
      sort_order: 0,
      completed_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });

    await storage.upsertTask({
      id: 'task_b',
      goal_id: null,
      stage_id: null,
      title: '任务B（2步）',
      background_summary: '背景B',
      status: 'active',
      sort_order: 1,
      created_at: nowIso,
      updated_at: nowIso,
    });
    await storage.upsertMicroStep({
      id: 'step_b1',
      task_id: 'task_b',
      title: '任务B第一步',
      est_minutes: 5,
      elapsed_seconds: 0,
      stuck_count: 0,
      status: 'todo',
      sort_order: 0,
      completed_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
    await storage.upsertMicroStep({
      id: 'step_b2',
      task_id: 'task_b',
      title: '任务B第二步',
      est_minutes: 5,
      elapsed_seconds: 0,
      stuck_count: 0,
      status: 'todo',
      sort_order: 1,
      completed_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });

    await store.getState().hydrate();

    // 模拟在列表侧完成了任务 A 的唯一一步（Store 置位 pendingTaskCompletionPromptTaskId = 'task_a'）
    await store.getState().completeStep('step_a1');
    expect(store.getState().pendingTaskCompletionPromptTaskId).toBe('task_a');

    // 即使直接启动任务 B 第 1 步计时（未先调用 dismissTaskCompletionPrompt），FocusTimerView 守卫也必须隔离任务 A 询问
    await store.getState().startStepTimer('step_b1');
    renderWithStore(<FocusTimerView />, store);

    fireEvent.click(screen.getByRole('button', { name: '完成这一步' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '继续下一步' })).toBeInTheDocument();
    });
    expect(screen.queryByText(/任务A（1步）/)).not.toBeInTheDocument();
    expect(screen.getByText(/任务B第二步/)).toBeInTheDocument();

    // 继续完成任务 B 第 2 步（最后一步）后，正常弹出任务 B 的完成询问
    fireEvent.click(screen.getByRole('button', { name: '继续下一步' }));
    await waitFor(() => {
      expect(store.getState().activeTimer?.stepId).toBe('step_b2');
    });
    fireEvent.click(screen.getByRole('button', { name: '完成这一步' }));

    await waitFor(() => {
      expect(screen.getByText(/要把任务「任务B（2步）」也标记为已完成吗/)).toBeInTheDocument();
    });
  });
});
