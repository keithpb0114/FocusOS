import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CommitActionPlanPayload } from '../../src/adapters';
import { W2_BLOCKER_OPTIONS } from '../../src/orchestrator';
import { App } from '../../src/ui/App';
import {
  createSeededTestStore,
  makeActionPayload,
  makeQuestionPayload,
  wrapDeepSeekFrame,
} from '../ui/helpers/renderWithStore';

const initialSummary = '借用朋友的相机，先剪出一段可供试看的样片。';
const timestamp = '2026-11-22T01:00:00.000Z';
const auditFields = { created_at: timestamp, updated_at: timestamp };
const sourceStep = {
  id: 'source',
  task_id: 'editing',
  title: '剪出访谈开头的一分钟',
  est_minutes: 12,
  status: 'todo',
  elapsed_seconds: 0,
  stuck_count: 0,
  sort_order: 0,
  completed_at: null,
  ...auditFields,
} as const;
const finishedStep = {
  ...sourceStep,
  id: 'finished',
  task_id: 'reviewed',
  title: '将选中的片段标色',
  status: 'completed',
  completed_at: timestamp,
} as const;

const initialPlan: CommitActionPlanPayload = {
  goal: {
    id: 'video',
    title: '制作访谈短片',
    status: 'active',
    background_summary: initialSummary,
    sort_order: 0,
    ...auditFields,
  },
  stages: [
    {
      id: 'cut',
      goal_id: 'video',
      title: '制作样片',
      status: 'active',
      done_signal: '导出可供试听的版本',
      sort_order: 0,
      ...auditFields,
    },
    {
      id: 'review',
      goal_id: 'video',
      title: '收集试看片反馈',
      status: 'unexpanded',
      done_signal: '记录两条反馈',
      sort_order: 1,
      ...auditFields,
    },
  ],
  tasks: [
    {
      id: 'editing',
      goal_id: 'video',
      stage_id: 'cut',
      title: '粗剪开头',
      status: 'active',
      background_summary: '',
      sort_order: 0,
      ...auditFields,
    },
    {
      id: 'reviewed',
      goal_id: 'video',
      stage_id: 'cut',
      title: '确认可用片段',
      status: 'completed',
      background_summary: '',
      sort_order: 1,
      ...auditFields,
    },
    {
      id: 'pending',
      goal_id: 'video',
      stage_id: 'cut',
      title: '导出样片',
      status: 'pending_split',
      background_summary: '',
      sort_order: 2,
      ...auditFields,
    },
  ],
  microSteps: [sourceStep, finishedStep],
};

function splitReply(sourceId: string, firstTitle: string, summary?: string) {
  return wrapDeepSeekFrame({
    frame_type: 'split_card',
    split_card: {
      source_step_id: sourceId,
      replacement_steps: [
        { title: firstTitle, est_minutes: 3 },
        { title: '在时间轴上加一个定位标记', est_minutes: 2 },
      ],
    },
    ...(summary ? {
      background_patch: { has_update: true, change_note: '补充可用设备的限制', merged_summary: summary },
    } : {}),
  });
}

describe('W2 end-to-end', () => {
  it('pauses the timer before first split and preserves 180 seconds through a second split with diagnosis', async () => {
    const updatedSummary = '先剪出样片，晚上只能静音看波形，周末再试听。';
    let firstReplacementId = '';
    let blockerRequest: unknown;
    const { store, storage, callCount, advanceTime } = await createSeededTestStore({
      apiKey: 'sk-test-w2-split',
      disclosureAccepted: true,
      handlers: [
        () => splitReply(sourceStep.id, '打开剪辑工程定位第一个句子'),
        (_url, body) => {
          blockerRequest = body;
          return splitReply(firstReplacementId, '将音量拉到零并找到第一处长空白', updatedSummary);
        },
      ],
    });
    await storage.commitActionPlan(initialPlan);
    render(<App store={store} />);

    fireEvent.click(await screen.findByRole('button', { name: '开始这一步' }));
    await screen.findByRole('button', { name: '暂停' });
    advanceTime(180_000);
    fireEvent.click(screen.getByRole('button', { name: '卡住了，帮我再拆细' }));

    const splitDialog = within(await screen.findByRole('dialog', { name: '再拆细一步' }));
    const confirm = await splitDialog.findByRole('button', { name: '确认替换' });
    expect(callCount()).toBe(1);
    const [sessionBefore] = await storage.listStepSessions();
    expect(sessionBefore).toMatchObject({ micro_step_id: sourceStep.id, duration_seconds: 180 });
    const before = (await storage.getGoalTree()).goals[0].stages[0].tasks[0];
    expect(before.microSteps).toEqual([expect.objectContaining({ id: sourceStep.id, status: 'paused' })]);

    fireEvent.change(splitDialog.getByRole('textbox', { name: '步骤 1 标题' }), {
      target: { value: '打开剪辑工程并定位第一句' },
    });
    fireEvent.click(confirm);
    await screen.findByRole('heading', { name: '打开剪辑工程并定位第一句' });

    const firstSteps = (await storage.getGoalTree()).goals[0].stages[0].tasks[0].microSteps;
    expect(firstSteps).toHaveLength(2);
    expect(firstSteps.map((step) => step.stuck_count)).toEqual([1, 1]);
    firstReplacementId = firstSteps[0].id;
    expect(await storage.listStepSessions()).toEqual([
      { ...sessionBefore, micro_step_id: firstReplacementId, carried_from_split: true },
    ]);

    fireEvent.click(screen.getByRole('button', { name: '梳理与清单' }));
    const achievement = within(screen.getByRole('region', { name: '今日成就' }));
    expect(achievement.getByText('3 分钟')).toBeInTheDocument();
    fireEvent.click(achievement.getByRole('button', { name: '展开明细' }));
    expect(achievement.getByText(/拆细前今日投入 03:00/)).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: '再拆细：打开剪辑工程并定位第一句' }));
    const diagnosis = within(await screen.findByRole('dialog', { name: '再拆细一步' }));
    for (const option of W2_BLOCKER_OPTIONS) {
      expect(diagnosis.getByRole('button', { name: option.label })).toBeInTheDocument();
    }
    expect(callCount()).toBe(1);
    fireEvent.change(diagnosis.getByRole('textbox', { name: '可以补充一句卡在哪儿（选填）' }), {
      target: { value: '怕听自己的录音，晚上只能静音看波形' },
    });
    fireEvent.click(diagnosis.getByRole('button', { name: '心里抗拒、怕做不好，不想面对' }));
    const patch = await diagnosis.findByRole('checkbox', { name: '同步更新目标背景摘要' });
    expect(patch).toBeChecked();
    expect(callCount()).toBe(2);
    expect(JSON.stringify(blockerRequest)).toContain('晚上只能静音看波形');
    fireEvent.click(diagnosis.getByRole('button', { name: '确认替换' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '再拆细一步' })).not.toBeInTheDocument());
    const updated = (await storage.getGoalTree()).goals[0];
    expect(updated.goal.background_summary).toBe(updatedSummary);
    const updatedSteps = updated.stages[0].tasks[0].microSteps;
    expect(updatedSteps.map((step) => step.stuck_count)).toEqual([2, 2, 1]);
    expect(await storage.listStepSessions()).toEqual([
      { ...sessionBefore, micro_step_id: updatedSteps[0].id, carried_from_split: true },
    ]);
    expect(achievement.getByText('3 分钟')).toBeInTheDocument();
  });

  it('expands a scheduled task directly and an unexpanded stage after at most one question', async () => {
    const prompts: unknown[] = [];
    const { store, storage, callCount } = await createSeededTestStore({
      apiKey: 'sk-test-w2-expand',
      disclosureAccepted: true,
      handlers: [
        (_url, body) => {
          prompts.push(body);
          return wrapDeepSeekFrame(makeActionPayload());
        },
        (_url, body) => {
          prompts.push(body);
          return wrapDeepSeekFrame(makeQuestionPayload('先请谁试看样片？', ['组内同事', '一位朋友']));
        },
        (_url, body) => {
          prompts.push(body);
          return wrapDeepSeekFrame(makeActionPayload('review'));
        },
      ],
    });
    await storage.commitActionPlan(initialPlan);
    await store.getState().hydrate();
    await store.getState().addToTodaySchedule('pending', 'morning');
    render(<App store={store} />);

    fireEvent.click(screen.getByRole('button', { name: '今日时段' }));
    fireEvent.click(await screen.findByRole('button', { name: 'AI 帮我拆步骤：导出样片' }));
    const taskDialog = within(await screen.findByRole('dialog', { name: '按需展开' }));
    const confirmTask = await taskDialog.findByRole('button', { name: '确认展开' });
    expect(callCount()).toBe(1);
    expect(JSON.stringify(prompts[0])).toContain(initialSummary);
    expect(JSON.stringify(prompts[0])).toContain('确认可用片段');
    const before = (await storage.getGoalTree()).goals[0].stages[0].tasks;
    fireEvent.change(taskDialog.getByRole('textbox', { name: '步骤 1 标题' }), {
      target: { value: '打开导出菜单并选择低清画质' },
    });
    fireEvent.click(confirmTask);

    await screen.findByText('打开导出菜单并选择低清画质');
    const after = (await storage.getGoalTree()).goals[0].stages[0].tasks;
    expect(after[2].task.status).toBe('active');
    expect(after[2].microSteps).toHaveLength(2);
    expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
    expect(after[1].microSteps).toEqual([finishedStep]);

    fireEvent.click(screen.getByRole('button', { name: '梳理与清单' }));
    fireEvent.click(await screen.findByRole('button', { name: 'AI 展开本阶段：收集试看片反馈' }));
    const stageDialog = within(await screen.findByRole('dialog', { name: '按需展开' }));
    fireEvent.change(await stageDialog.findByRole('textbox', { name: '用自己的话回答' }), {
      target: { value: '同事周四下午有空看样片' },
    });
    fireEvent.click(await stageDialog.findByRole('button', { name: '不用问了，先出草案' }));
    const confirmStage = await stageDialog.findByRole('button', { name: '确认展开' });
    expect(callCount()).toBe(3);
    expect(JSON.stringify(prompts[1])).toContain(initialSummary);
    expect(JSON.stringify(prompts[1])).toContain('制作样片');
    expect(JSON.stringify(prompts[1])).toContain('确认可用片段');
    expect(JSON.stringify(prompts[2])).toContain('同事周四下午有空看样片');
    fireEvent.click(confirmStage);

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '按需展开' })).not.toBeInTheDocument());
    const goal = (await storage.getGoalTree()).goals[0];
    expect(goal.goal.background_summary).toBe(initialSummary);
    expect(goal.stages[0].tasks).toEqual(after);
    expect(goal.stages[1].stage.status).toBe('active');
    expect(goal.stages[1].tasks.map(({ task, microSteps }) => [task.status, microSteps.length])).toEqual([
      ['active', 2],
      ['pending_split', 0],
    ]);
  });
});
