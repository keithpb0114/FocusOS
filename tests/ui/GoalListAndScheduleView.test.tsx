import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { GoalListView } from '../../src/ui/components/GoalListView';
import { TodayScheduleView } from '../../src/ui/components/TodayScheduleView';
import {
  createSeededTestStore,
  makeActionPayload,
  makeSkeletonPayload,
  renderWithStore,
  wrapDeepSeekFrame,
} from './helpers/renderWithStore';

describe('GoalListView & TodayScheduleView', () => {
  it('UI-LST-01 ~ UI-LST-03: renders goals & loose tasks offline, edits summary, adds manual steps, and confirms cascade delete', async () => {
    const { store, storage } = await createSeededTestStore({
      apiKey: 'sk-list',
      disclosureAccepted: true,
      handlers: [
        () => wrapDeepSeekFrame(makeSkeletonPayload('学习日语 N2')),
        () => wrapDeepSeekFrame(makeActionPayload('s1', '长期目标初始背景')),
        () => wrapDeepSeekFrame(makeActionPayload(null, '零散任务初始背景')),
      ],
    });

    // 1. 先创建 1 个长期大目标（含 unexpanded 阶段 + pending_split 任务）
    store.getState().startW1Mode('long_term_goal');
    await store.getState().escapeToDraft('学日语');
    await store.getState().confirmSkeleton();
    await store.getState().commitActionCard();

    // 2. 再创建 1 个日常零散任务
    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('更换空调滤网');
    await store.getState().commitActionCard();

    // 3. 清除 Key 验证完全离线可用
    await store.getState().clearApiKey();
    store.getState().setActiveView('home');

    renderWithStore(<GoalListView />, store);

    expect(screen.getByRole('heading', { name: '长期大目标' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '日常零散' })).toBeInTheDocument();
    expect(screen.getByText('未拆解')).toBeInTheDocument();
    expect(screen.getByText('待拆解')).toBeInTheDocument();

    // 编辑长期目标背景摘要（先验证 301 字拦截，再改合规字数保存）
    const editSummaryBtns = screen.getAllByRole('button', { name: '编辑摘要' });
    fireEvent.click(editSummaryBtns[0]);
    const summaryInput = screen.getByLabelText(/编辑目标 学习日语 N2 的目标背景摘要/);
    fireEvent.change(summaryInput, { target: { value: '背'.repeat(301) } });
    fireEvent.click(screen.getByRole('button', { name: '保存摘要' }));
    await waitFor(() => {
      expect(screen.getByText(/不能超过 300 字/)).toBeInTheDocument();
    });

    fireEvent.change(summaryInput, { target: { value: '每天通勤听 15 分钟听力材料' } });
    fireEvent.click(screen.getByRole('button', { name: '保存摘要' }));
    await waitFor(async () => {
      const tree = await storage.getGoalTree();
      expect(tree.goals[0].goal.background_summary).toBe('每天通勤听 15 分钟听力材料');
    });

    // 为 pending_split 任务手工新增步骤，验证任务状态自动升为 active
    fireEvent.change(screen.getByLabelText('为 整理项目截图清单 新增步骤'), {
      target: { value: '新建截图文件夹并放进 3 张图' },
    });
    const addStepBtns = screen.getAllByRole('button', { name: '添加步骤' });
    fireEvent.click(addStepBtns[1]);
    await waitFor(() => {
      expect(screen.getByText('新建截图文件夹并放进 3 张图')).toBeInTheDocument();
    });
    expect(store.getState().goalTree.goals[0].stages[0].tasks[1].task.status).toBe('active');

    // 删除含子节点的长期目标：先弹二次确认，取消零变更，确认后级联删除
    fireEvent.click(screen.getByRole('button', { name: '删除目标 学习日语 N2' }));
    const confirmDialog = screen.getByRole('dialog', { name: /确认删除「学习日语 N2」/ });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '取消' }));
    expect(store.getState().goalTree.goals).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: '删除目标 学习日语 N2' }));
    const confirmDialog2 = screen.getByRole('dialog', { name: /确认删除「学习日语 N2」/ });
    fireEvent.click(within(confirmDialog2).getByRole('button', { name: '确认删除' }));
    await waitFor(() => {
      expect(store.getState().goalTree.goals).toHaveLength(0);
    });
  });

  it('UI-SCH-01 & UI-SCH-02: displays schedule blocks strictly in morning -> afternoon -> evening -> custom order and starts step timer directly', async () => {
    const { store } = await createSeededTestStore({
      apiKey: 'sk-sch',
      disclosureAccepted: true,
      handlers: [() => wrapDeepSeekFrame(makeActionPayload(null, '时段测试'))],
    });

    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('整理书桌');
    const commitRes = await store.getState().commitActionCard();
    if (!commitRes.ok) return;

    const taskId = commitRes.result.taskId;
    // 故意乱序排入：custom -> evening -> morning -> afternoon
    await store.getState().addToTodaySchedule(taskId, 'custom', {
      startTime: '21:00',
      endTime: '21:30',
    });
    await store.getState().addToTodaySchedule(taskId, 'evening');
    await store.getState().addToTodaySchedule(taskId, 'morning');
    await store.getState().addToTodaySchedule(taskId, 'afternoon');

    const { container } = renderWithStore(<TodayScheduleView />, store);

    const sections = Array.from(container.querySelectorAll('[data-slot-section]')).map((el) =>
      el.getAttribute('data-slot-section'),
    );
    expect(sections).toEqual(['morning', 'afternoon', 'evening', 'custom']);

    // 时段内直接点击「完成此时段」或「开始这一步」
    const completeBlockBtns = screen.getAllByRole('button', { name: '完成此时段' });
    fireEvent.click(completeBlockBtns[0]);
    await waitFor(() => {
      expect(store.getState().todayScheduleBlocks.some((b) => b.status === 'completed')).toBe(
        true,
      );
    });

    const startStepBtns = screen.getAllByRole('button', { name: '开始这一步' });
    fireEvent.click(startStepBtns[0]);
    await waitFor(() => {
      expect(store.getState().activeView).toBe('timer');
    });
    expect(store.getState().activeTimer?.status).toBe('running');
  });

  it('UI-LST-04: clears stale pendingTaskCompletionPromptTaskId from list before starting another task timer in App flow', async () => {
    const { store, storage } = await createSeededTestStore();
    const nowIso = '2026-11-22T09:00:00.000Z';

    await storage.upsertTask({
      id: 'task_a',
      goal_id: null,
      stage_id: null,
      title: '清单任务A',
      background_summary: '',
      status: 'active',
      sort_order: 0,
      created_at: nowIso,
      updated_at: nowIso,
    });
    await storage.upsertMicroStep({
      id: 'step_a1',
      task_id: 'task_a',
      title: 'A最后一步',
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
      title: '清单任务B',
      background_summary: '',
      status: 'active',
      sort_order: 1,
      created_at: nowIso,
      updated_at: nowIso,
    });
    await storage.upsertMicroStep({
      id: 'step_b1',
      task_id: 'task_b',
      title: 'B第一步',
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
      title: 'B第二步',
      est_minutes: 5,
      elapsed_seconds: 0,
      stuck_count: 0,
      status: 'todo',
      sort_order: 1,
      completed_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });

    render(<App store={store} />);
    await waitFor(() => expect(screen.getByText('清单任务A')).toBeInTheDocument());

    // 在清单页完成任务 A 最后一步
    const completeBtns = screen.getAllByRole('button', { name: '完成' });
    fireEvent.click(completeBtns[0]);
    await waitFor(() => {
      expect(store.getState().pendingTaskCompletionPromptTaskId).toBe('task_a');
    });

    // 紧接着在清单页点击任务 B 第 1 步「开始这一步」进入 FocusTimerView
    const startBtns = screen.getAllByRole('button', { name: '开始这一步' });
    fireEvent.click(startBtns[0]);
    await waitFor(() => {
      expect(store.getState().activeView).toBe('timer');
    });
    expect(store.getState().pendingTaskCompletionPromptTaskId).toBeNull();

    // 在 FocusTimerView 完成任务 B 第 1 步（非最后一步）-> 正常出现下一步引导，绝不弹出任务 A 询问
    fireEvent.click(screen.getByRole('button', { name: '完成这一步' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '继续下一步' })).toBeInTheDocument();
    });
    expect(screen.queryByText(/要把任务「清单任务A」也标记为已完成吗/)).not.toBeInTheDocument();
    expect(screen.getByText(/B第二步/)).toBeInTheDocument();
  });

  it('UI-LST-05: shows single inline error on >300 summary validation and leaves no top alert banner after cancel', async () => {
    const { store, storage } = await createSeededTestStore();
    const nowIso = '2026-11-22T09:00:00.000Z';

    await storage.upsertTask({
      id: 'task_summary_check',
      goal_id: null,
      stage_id: null,
      title: '摘要校验任务',
      background_summary: '初始摘要',
      status: 'active',
      sort_order: 0,
      created_at: nowIso,
      updated_at: nowIso,
    });
    await store.getState().hydrate();

    renderWithStore(<GoalListView />, store);

    fireEvent.click(screen.getByRole('button', { name: '编辑摘要' }));
    const textarea = screen.getByLabelText(/编辑任务 摘要校验任务 的目标背景摘要/);
    fireEvent.change(textarea, { target: { value: '字'.repeat(301) } });
    fireEvent.click(screen.getByRole('button', { name: '保存摘要' }));

    await waitFor(() => {
      expect(screen.getAllByText(/不能超过 300 字/)).toHaveLength(1);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // 点击行内取消后无任何错误提示残留
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByText(/不能超过 300 字/)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(store.getState().lastError).toBeNull();
  });

  it('UI-LST-06: renders gentle task completion prompt in GoalListView & single-instance prompt in TodayScheduleView, plus manual 完成任务', async () => {
    const { store, storage } = await createSeededTestStore();
    const nowIso = '2026-11-22T09:00:00.000Z';

    await storage.upsertTask({
      id: 'task_prompt_demo',
      goal_id: null,
      stage_id: null,
      title: '完成归档检查',
      background_summary: '',
      status: 'active',
      sort_order: 0,
      created_at: nowIso,
      updated_at: nowIso,
    });
    await storage.upsertMicroStep({
      id: 'step_p1',
      task_id: 'task_prompt_demo',
      title: '核对清单第1项',
      est_minutes: 5,
      elapsed_seconds: 0,
      stuck_count: 0,
      status: 'todo',
      sort_order: 0,
      completed_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
    await store.getState().hydrate();
    await store.getState().addToTodaySchedule('task_prompt_demo', 'morning');
    await store.getState().addToTodaySchedule('task_prompt_demo', 'afternoon');

    const { unmount } = renderWithStore(<GoalListView />, store);
    fireEvent.click(screen.getByRole('button', { name: '完成' }));

    await waitFor(() => {
      expect(screen.getByText(/要把任务「完成归档检查」也标记为已完成吗/)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: '暂不' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标记任务已完成' })).toBeInTheDocument();

    // 在 TodayScheduleView 仅展示单实例确认提示（即使排入 2 个时段）
    unmount();
    const schView = renderWithStore(<TodayScheduleView />, store);
    expect(screen.getAllByRole('button', { name: '标记任务已完成' })).toHaveLength(1);
    schView.unmount();

    // 回到 GoalListView，先点「暂不」，随后通过底部手工「完成任务」完成任务
    renderWithStore(<GoalListView />, store);
    fireEvent.click(screen.getByRole('button', { name: '暂不' }));
    expect(screen.queryByText(/要把任务「完成归档检查」也标记为已完成吗/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '完成任务' }));
    await waitFor(() => {
      expect(store.getState().goalTree.looseTasks[0].task.status).toBe('completed');
    });
    expect(screen.queryByRole('button', { name: '完成任务' })).not.toBeInTheDocument();
  });
});
