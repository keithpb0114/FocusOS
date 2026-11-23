import { describe, expect, it } from 'vitest';
import { BrowserStorageAdapter } from '../../src/adapters';
import { BACKGROUND_SUMMARY_MAX_LENGTH } from '../../src/domain';
import {
  addActionTask,
  addDraftMicroStep,
  addSkeletonStage,
  collectActionDraftVerbHints,
  commitActionPlanThroughGateway,
  createActionDraft,
  createSkeletonDraft,
  getBackgroundSummaryStats,
  removeActionTask,
  removeDraftMicroStep,
  removeSkeletonStage,
  selectSkeletonPrimaryStage,
  updateActionDraftSummary,
  updateActionTaskTitle,
  updateDraftMicroStep,
  updateSkeletonGoalTitle,
  updateSkeletonStage,
  validateActionDraft,
  validateSkeletonDraft,
  type ActionDraft,
  type SkeletonDraft,
} from '../../src/orchestrator';

function makeSkeletonDraft(): SkeletonDraft {
  return createSkeletonDraft({
    goal_title: '完成个人作品集重构',
    stages: [
      {
        temp_id: 's1',
        title: '整理代表项目与文字说明',
        done_signal: '写出 3 个项目的简短介绍',
        recommended_first: true,
      },
      {
        temp_id: 's2',
        title: '搭建页面并上线部署',
        done_signal: '能在浏览器打开正式网址',
        recommended_first: false,
      },
    ],
  });
}

function makeLongTermActionDraft(): ActionDraft {
  return createActionDraft({
    mode: 'long_term_goal',
    target_stage_id: 's2',
    initial_background_summary: '希望用极简版面展示近两年的代表作品。',
    tasks: [
      {
        temp_id: 't1',
        title: '完成第一个项目案例的草稿',
        is_primary: true,
        micro_steps: [
          { title: '打开文档新建案例模板', est_minutes: 5 },
          { title: '写下项目背景和核心成果两句话', est_minutes: 10 },
        ],
      },
      {
        temp_id: 't2',
        title: '挑选项目配图',
        is_primary: false,
        micro_steps: [],
      },
    ],
  });
}

function makeFixedIdGenerator(): () => string {
  let seq = 0;
  return () => {
    seq += 1;
    return `id_${seq}`;
  };
}

describe('confirmationGateway', () => {
  it('supports immutable skeleton draft editing, primary stage switching, and fallback on deletion', () => {
    const initial = makeSkeletonDraft();
    const renamed = updateSkeletonGoalTitle(initial, '新版个人网站');
    expect(initial.goal_title).toBe('完成个人作品集重构');
    expect(renamed.goal_title).toBe('新版个人网站');

    const switched = selectSkeletonPrimaryStage(renamed, 's2');
    expect(switched.selected_stage_temp_id).toBe('s2');
    expect(switched.stages.find((s) => s.temp_id === 's1')?.recommended_first).toBe(false);
    expect(switched.stages.find((s) => s.temp_id === 's2')?.recommended_first).toBe(true);

    const updatedStage = updateSkeletonStage(switched, 's2', {
      title: '快速上线静态页',
      done_signal: '部署到托管平台',
    });
    expect(updatedStage.stages[1].title).toBe('快速上线静态页');

    const added = addSkeletonStage(
      updatedStage,
      { temp_id: 's3', title: '邀请朋友试看反馈', done_signal: '收到 2 条建议' },
      makeFixedIdGenerator(),
    );
    expect(added.stages).toHaveLength(3);

    // 删掉当前主攻阶段 s2，应自动回退到剩余首个阶段 s1
    const afterRemovePrimary = removeSkeletonStage(added, 's2');
    expect(afterRemovePrimary.ok).toBe(true);
    expect(afterRemovePrimary.draft.stages.map((s) => s.temp_id)).toEqual(['s1', 's3']);
    expect(afterRemovePrimary.draft.selected_stage_temp_id).toBe('s1');
    expect(afterRemovePrimary.draft.stages[0].recommended_first).toBe(true);

    const afterRemoveS3 = removeSkeletonStage(afterRemovePrimary.draft, 's3');
    expect(afterRemoveS3.ok).toBe(true);
    expect(afterRemoveS3.draft.stages).toHaveLength(1);

    // 仅剩 1 个阶段时拒绝继续删减并保留原草稿
    const blockedRemoveLast = removeSkeletonStage(afterRemoveS3.draft, 's1');
    expect(blockedRemoveLast.ok).toBe(false);
    expect(blockedRemoveLast.error).toContain('至少需要保留 1 个阶段');
    expect(blockedRemoveLast.draft.stages).toHaveLength(1);
  });

  it('validates skeleton draft fields properly', () => {
    const emptyTitle = updateSkeletonGoalTitle(makeSkeletonDraft(), '   ');
    const res1 = validateSkeletonDraft(emptyTitle);
    expect(res1.ok).toBe(false);

    const emptyStageTitle = updateSkeletonStage(makeSkeletonDraft(), 's1', { title: ' ' });
    const res2 = validateSkeletonDraft(emptyStageTitle);
    expect(res2.ok).toBe(false);

    const valid = validateSkeletonDraft(makeSkeletonDraft());
    expect(valid).toEqual({ ok: true });
  });

  it('supports action draft editing and blocks deleting the last task or last step of primary task', () => {
    let draft = makeLongTermActionDraft();
    draft = updateActionTaskTitle(draft, 't1', '整理核心案例一页纸');
    draft = addDraftMicroStep(draft, 't1', { title: '导出 PDF 预览版', est_minutes: 8 });
    draft = updateDraftMicroStep(draft, 't1', 0, { est_minutes: 45 });
    expect(draft.tasks[0].micro_steps).toHaveLength(3);
    expect(draft.tasks[0].micro_steps[0].est_minutes).toBe(45);

    // 保留 1 步后再次删减应被阻止
    const rm1 = removeDraftMicroStep(draft, 't1', 2);
    expect(rm1.ok).toBe(true);
    const rm2 = removeDraftMicroStep(rm1.draft, 't1', 1);
    expect(rm2.ok).toBe(true);
    const rmBlocked = removeDraftMicroStep(rm2.draft, 't1', 0);
    expect(rmBlocked.ok).toBe(false);
    expect(rmBlocked.draft.tasks[0].micro_steps).toHaveLength(1);

    // 删掉 t2 后仅剩 1 个任务，再删应被阻止
    const rmTask = removeActionTask(rmBlocked.draft, 't2');
    expect(rmTask.ok).toBe(true);
    const rmTaskBlocked = removeActionTask(rmTask.draft, 't1');
    expect(rmTaskBlocked.ok).toBe(false);
    expect(rmTaskBlocked.draft.tasks).toHaveLength(1);

    const addedTask = addActionTask(
      rmTaskBlocked.draft,
      { title: '准备发布文案', is_primary: false },
      makeFixedIdGenerator(),
    );
    expect(addedTask.tasks).toHaveLength(2);
  });

  it('validates 300-char background summary boundary and never blocks user-edited abstract verbs', () => {
    const exact300 = '字'.repeat(BACKGROUND_SUMMARY_MAX_LENGTH);
    const over301 = '超'.repeat(BACKGROUND_SUMMARY_MAX_LENGTH + 1);

    const okDraft = updateActionDraftSummary(makeLongTermActionDraft(), exact300);
    expect(getBackgroundSummaryStats(okDraft.initial_background_summary)).toEqual({
      length: 300,
      maxLength: 300,
      remaining: 0,
      isOverLimit: false,
    });
    expect(validateActionDraft(okDraft)).toEqual({ ok: true });

    const overDraft = updateActionDraftSummary(makeLongTermActionDraft(), over301);
    const overRes = validateActionDraft(overDraft);
    expect(overRes.ok).toBe(false);
    if (!overRes.ok) {
      expect(overRes.field).toBe('summary');
      expect(overRes.errors.join(' ')).toContain('300');
    }

    const emptySummaryDraft = updateActionDraftSummary(makeLongTermActionDraft(), '   ');
    const emptySummaryRes = validateActionDraft(emptySummaryDraft);
    expect(emptySummaryRes.ok).toBe(false);
    if (!emptySummaryRes.ok) {
      expect(emptySummaryRes.field).toBe('summary');
      expect(emptySummaryRes.errors.join(' ')).toContain('不能为空');
    }

    // 用户手工编辑包含“思考”“研究”等抽象词时，绝对不阻断校验，只输出非阻断温和提示
    const userEditedAbstract = updateDraftMicroStep(makeLongTermActionDraft(), 't1', 0, {
      title: '思考一下设计风格方向',
    });
    expect(validateActionDraft(userEditedAbstract)).toEqual({ ok: true });
    const hints = collectActionDraftVerbHints(userEditedAbstract);
    expect(hints).toHaveLength(1);
    expect(hints[0].matchedVerb).toBe('思考');
  });

  it('commits long_term_goal atomically with unexpanded stages, pending_split tasks, and Goal background_summary', async () => {
    const storage = new BrowserStorageAdapter();
    const skeleton = selectSkeletonPrimaryStage(makeSkeletonDraft(), 's2');
    const actionDraft = makeLongTermActionDraft();

    const commitRes = await commitActionPlanThroughGateway({
      storage,
      mode: 'long_term_goal',
      skeletonDraft: skeleton,
      actionDraft,
      now: () => new Date('2026-11-22T10:00:00.000Z'),
      createId: makeFixedIdGenerator(),
    });

    expect(commitRes.ok).toBe(true);
    if (!commitRes.ok) return;

    expect(commitRes.result.goalId).toBe('id_1');
    expect(commitRes.result.stageId).toBe('id_3');
    expect(commitRes.result.taskId).toBe('id_4');
    expect(commitRes.result.firstStepId).toBe('id_5');
    expect(commitRes.result.createdTaskIds).toEqual(['id_4', 'id_7']);

    const tree = await storage.getGoalTree();
    expect(tree.goals).toHaveLength(1);
    expect(tree.looseTasks).toHaveLength(0);

    const goalNode = tree.goals[0];
    expect(goalNode.goal.status).toBe('active');
    expect(goalNode.goal.background_summary).toBe('希望用极简版面展示近两年的代表作品。');

    expect(goalNode.stages[0].stage.status).toBe('unexpanded');
    expect(goalNode.stages[1].stage.status).toBe('active');

    const activeStageTasks = goalNode.stages[1].tasks;
    expect(activeStageTasks).toHaveLength(2);
    expect(activeStageTasks[0].task.status).toBe('active');
    expect(activeStageTasks[0].task.background_summary).toBe('');
    expect(activeStageTasks[0].microSteps).toHaveLength(2);
    expect(activeStageTasks[0].microSteps[0].status).toBe('todo');
    expect(activeStageTasks[0].microSteps[0].elapsed_seconds).toBe(0);
    expect(activeStageTasks[1].task.status).toBe('pending_split');
    expect(activeStageTasks[1].microSteps).toHaveLength(0);
  });

  it('commits single_task with goal_id=null, stage_id=null, and summary stored on task', async () => {
    const storage = new BrowserStorageAdapter();
    const singleDraft = createActionDraft({
      mode: 'single_task',
      target_stage_id: null,
      initial_background_summary: '今天下班前把报销单补齐提交。',
      tasks: [
        {
          temp_id: 't1',
          title: '提交本月差旅报销',
          is_primary: true,
          micro_steps: [
            { title: '打开报销系统新建差旅申请单', est_minutes: 5 },
            { title: '上传两张电子发票并提交审批', est_minutes: 5 },
          ],
        },
      ],
    });

    const commitRes = await commitActionPlanThroughGateway({
      storage,
      mode: 'single_task',
      actionDraft: singleDraft,
      now: () => new Date('2026-11-22T10:00:00.000Z'),
      createId: makeFixedIdGenerator(),
    });

    expect(commitRes.ok).toBe(true);
    if (!commitRes.ok) return;

    expect(commitRes.result.goalId).toBeNull();
    expect(commitRes.result.stageId).toBeNull();
    expect(commitRes.result.taskId).toBe('id_1');
    expect(commitRes.result.firstStepId).toBe('id_2');

    const tree = await storage.getGoalTree();
    expect(tree.goals).toHaveLength(0);
    expect(tree.looseTasks).toHaveLength(1);
    expect(tree.looseTasks[0].task.goal_id).toBeNull();
    expect(tree.looseTasks[0].task.stage_id).toBeNull();
    expect(tree.looseTasks[0].task.background_summary).toBe('今天下班前把报销单补齐提交。');
  });

  it('performs zero writes when validation fails', async () => {
    const storage = new BrowserStorageAdapter();
    const invalidDraft = updateActionDraftSummary(
      makeLongTermActionDraft(),
      '超'.repeat(301),
    );

    const res = await commitActionPlanThroughGateway({
      storage,
      mode: 'long_term_goal',
      skeletonDraft: makeSkeletonDraft(),
      actionDraft: invalidDraft,
    });

    expect(res.ok).toBe(false);
    const tree = await storage.getGoalTree();
    expect(tree.goals).toHaveLength(0);
    expect(tree.looseTasks).toHaveLength(0);
  });

  it('rejects negative, out-of-range, NaN, and non-integer indices in removeDraftMicroStep', () => {
    const draft = makeLongTermActionDraft();

    for (const badIndex of [-1, 2, 99, Number.NaN, 1.5, Number.POSITIVE_INFINITY]) {
      const res = removeDraftMicroStep(draft, 't1', badIndex);
      expect(res.ok).toBe(false);
      expect(res.error).toContain('未找到要删减的步骤');
      expect(res.draft).toBe(draft);
      expect(res.draft.tasks[0].micro_steps).toHaveLength(2);
    }
  });

  it('trims leading/trailing whitespace for 300-char boundary and rejects promoting a zero-step task after removing primary task', async () => {
    const padded300 = `  \n${'字'.repeat(BACKGROUND_SUMMARY_MAX_LENGTH)}\t  `;
    const paddedOkDraft = updateActionDraftSummary(makeLongTermActionDraft(), padded300);
    expect(getBackgroundSummaryStats(paddedOkDraft.initial_background_summary)).toEqual({
      length: 300,
      maxLength: 300,
      remaining: 0,
      isOverLimit: false,
    });
    expect(validateActionDraft(paddedOkDraft)).toEqual({ ok: true });

    const padded301 = `  ${'超'.repeat(BACKGROUND_SUMMARY_MAX_LENGTH + 1)}  `;
    const paddedOverDraft = updateActionDraftSummary(makeLongTermActionDraft(), padded301);
    const paddedOverRes = validateActionDraft(paddedOverDraft);
    expect(paddedOverRes.ok).toBe(false);
    if (!paddedOverRes.ok) {
      expect(paddedOverRes.field).toBe('summary');
      expect(paddedOverRes.errors.join(' ')).toContain('300');
    }

    // 删掉带步骤的主任务 t1 后，自动回退到无步骤的次任务 t2；此时 validateActionDraft 必须拦截且网关零写入
    const removedPrimary = removeActionTask(makeLongTermActionDraft(), 't1');
    expect(removedPrimary.ok).toBe(true);
    expect(removedPrimary.draft.tasks).toHaveLength(1);
    expect(removedPrimary.draft.tasks[0].temp_id).toBe('t2');
    expect(removedPrimary.draft.tasks[0].is_primary).toBe(true);
    expect(removedPrimary.draft.tasks[0].micro_steps).toHaveLength(0);

    const validationAfterFallback = validateActionDraft(removedPrimary.draft);
    expect(validationAfterFallback.ok).toBe(false);
    if (!validationAfterFallback.ok) {
      expect(validationAfterFallback.field).toBe('steps');
      expect(validationAfterFallback.errors.join(' ')).toContain('主任务至少需要保留 1 个最小步骤');
    }

    const storage = new BrowserStorageAdapter();
    const commitBlocked = await commitActionPlanThroughGateway({
      storage,
      mode: 'long_term_goal',
      skeletonDraft: makeSkeletonDraft(),
      actionDraft: removedPrimary.draft,
    });
    expect(commitBlocked.ok).toBe(false);
    expect((await storage.getGoalTree()).goals).toHaveLength(0);
  });

  it('catches storage.commitActionPlan errors (e.g. QuotaExceededError) and returns structured failure without throwing', async () => {
    const baseStorage = new BrowserStorageAdapter();
    const quotaError = new Error('QuotaExceededError: storage quota exceeded');
    const throwingStorage: BrowserStorageAdapter = Object.assign(
      Object.create(Object.getPrototypeOf(baseStorage)),
      baseStorage,
      {
        async commitActionPlan(): Promise<void> {
          throw quotaError;
        },
      },
    );

    const res = await commitActionPlanThroughGateway({
      storage: throwingStorage,
      mode: 'long_term_goal',
      skeletonDraft: makeSkeletonDraft(),
      actionDraft: makeLongTermActionDraft(),
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors).toEqual(['QuotaExceededError: storage quota exceeded']);
    }

    // 空 message 异常时提供温和兜底文案
    const emptyMsgStorage: BrowserStorageAdapter = Object.assign(
      Object.create(Object.getPrototypeOf(baseStorage)),
      baseStorage,
      {
        async commitActionPlan(): Promise<void> {
          throw new Error('   ');
        },
      },
    );
    const fallbackRes = await commitActionPlanThroughGateway({
      storage: emptyMsgStorage,
      mode: 'long_term_goal',
      skeletonDraft: makeSkeletonDraft(),
      actionDraft: makeLongTermActionDraft(),
    });
    expect(fallbackRes.ok).toBe(false);
    if (!fallbackRes.ok) {
      expect(fallbackRes.errors[0]).toContain('存储异常');
    }
  });
});
