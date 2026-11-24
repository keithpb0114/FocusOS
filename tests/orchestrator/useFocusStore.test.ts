import { describe, expect, it } from 'vitest';
import {
  BrowserStorageAdapter,
  HttpAdapterError,
  type HttpAdapter,
  type StorageLike,
} from '../../src/adapters';
import {
  createFocusStore,
  useFocusStore,
} from '../../src/orchestrator';

interface MockCompletionResponse {
  choices: Array<{
    message: {
      content: string;
    };
  }>;
}

function wrapDeepSeekContent(payload: unknown): MockCompletionResponse {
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

function makeSkeletonFrame(goalTitle = '完成季度技术分享') {
  return {
    frame_type: 'skeleton_card',
    empathy_line: '先把大目标切成几个轻松阶段。',
    skeleton_card: {
      goal_title: goalTitle,
      stages: [
        {
          temp_id: 's1',
          title: '搭建分享大纲',
          done_signal: '写完三页核心目录',
          recommended_first: true,
        },
        {
          temp_id: 's2',
          title: '制作演示幻灯片',
          done_signal: '导出完整讲稿',
          recommended_first: false,
        },
      ],
    },
  };
}

function makeActionFrame(targetStageId: string | null = null, summary = '轻量启动即可。') {
  return {
    frame_type: 'action_card',
    empathy_line: '我们从最小的一步开始。',
    action_card: {
      target_stage_id: targetStageId,
      initial_background_summary: summary,
      tasks: [
        {
          temp_id: 't1',
          title: '写出开场 3 分钟讲稿',
          is_primary: true,
          micro_steps: [
            { title: '打开演示文稿新建第一页', est_minutes: 5 },
            { title: '写下分享主题和三个关键词', est_minutes: 5 },
          ],
        },
        ...(targetStageId ? [{ temp_id: 't2', title: '演练演示流程', is_primary: false, micro_steps: [] }] : []),
      ],
    },
  };
}

function makeQuestionFrame(text = '现在最让你卡住的是哪一块？', options = ['还没定主题', '担心讲不完']) {
  return {
    frame_type: 'question',
    empathy_line: '别着急，我们慢慢理。',
    question: {
      text,
      quick_options: options,
      allow_skip_to_draft: true,
    },
  };
}

function createScriptedHttp(
  handlers: Array<
    (
      url: string,
      body: unknown,
      headers?: Record<string, string>,
      signal?: AbortSignal,
    ) => Promise<unknown> | unknown
  >,
): { http: HttpAdapter; callCount: () => number } {
  let calls = 0;
  const http: HttpAdapter = {
    async postJson<TReq, TRes>(
      url: string,
      body: TReq,
      headers?: Record<string, string>,
      signal?: AbortSignal,
    ): Promise<TRes> {
      const idx = calls;
      calls += 1;
      const handler = handlers[idx];
      if (!handler) {
        throw new Error(`Unexpected HTTP call #${calls}`);
      }
      return (await handler(url, body, headers, signal)) as TRes;
    },
  };
  return {
    http,
    callCount: () => calls,
  };
}

describe('useFocusStore orchestrator', () => {
  it('keeps explicitly cleared escape text out of the disclosure retry', async () => {
    const storage = new BrowserStorageAdapter();
    await storage.saveSetting('api_key', 'sk-test-key');
    const { http, callCount } = createScriptedHttp([]);
    const store = createFocusStore({ storage, http });
    await store.getState().hydrate();
    store.getState().startW1Mode('single_task');

    const blocked = await store.getState().escapeToDraft('后来撤回的内容');
    expect(blocked).toMatchObject({ ok: false, error: { code: 'DISCLOSURE_REQUIRED' } });
    store.getState().dismissDisclosureModal();
    store.getState().setW1InputDraft('');
    await store.getState().acceptDisclosure();

    expect(callCount()).toBe(0);
    expect(store.getState().w1InputDraft).toBe('');
    expect(store.getState().w1Session.lastUserInput).toBe('');
    expect(store.getState().w1Error?.code).toBe('EMPTY_INPUT');
  });

  it('exposes node-safe singleton and factory without requiring DOM', () => {
    expect(typeof useFocusStore.getState).toBe('function');
    expect(useFocusStore.getState().hydrated).toBe(false);
    expect(useFocusStore.getState().activeView).toBe('home');
  });

  it('guards API key saving, disclosure acceptance auto-replay, dismiss retention, and business data isolation', async () => {
    const storage = new BrowserStorageAdapter();
    const { http, callCount } = createScriptedHttp([
      () => wrapDeepSeekContent(makeQuestionFrame()),
    ]);
    const store = createFocusStore({ storage, http });
    await store.getState().hydrate();

    // 空白 Key 拦截至 0 存储写入
    const blankSave = await store.getState().saveApiKey('   ');
    expect(blankSave.ok).toBe(false);
    expect(store.getState().settings.api_key).toBeNull();

    // 有效 Key 会 trim 后持久化
    const validSave = await store.getState().saveApiKey('  sk-test-key  ');
    expect(validSave.ok).toBe(true);
    expect(store.getState().settings.api_key).toBe('sk-test-key');

    // 未确认披露前硬拦截：0 HTTP 请求，弹窗打开，且保留用户输入
    store.getState().startW1Mode('single_task');
    store.getState().setW1InputDraft('整理项目归档文档');
    const blockedRes = await store.getState().submitW1Input();
    expect(blockedRes.ok).toBe(false);
    expect(callCount()).toBe(0);
    expect(store.getState().isDisclosureModalOpen).toBe(true);
    expect(store.getState().w1InputDraft).toBe('整理项目归档文档');
    expect(store.getState().pendingW1Action).not.toBeNull();

    // 取消披露弹窗仍保留输入与挂起动作
    store.getState().dismissDisclosureModal();
    expect(store.getState().isDisclosureModalOpen).toBe(false);
    expect(store.getState().w1InputDraft).toBe('整理项目归档文档');
    expect(store.getState().settings.disclosure_accepted).toBe(false);

    // 再次触发被拦截后点击同意披露 -> 保存状态并自动续发挂起的 W1 请求
    await store.getState().submitW1Input();
    expect(store.getState().isDisclosureModalOpen).toBe(true);
    await store.getState().acceptDisclosure();

    expect(store.getState().settings.disclosure_accepted).toBe(true);
    expect(store.getState().isDisclosureModalOpen).toBe(false);
    expect(callCount()).toBe(1);
    expect(store.getState().w1Session.currentQuestion?.text).toBe('现在最让你卡住的是哪一块？');

    // 清空业务数据绝不误删 API Key 与披露确认状态
    await store.getState().clearBusinessData();
    expect(store.getState().settings.api_key).toBe('sk-test-key');
    expect(store.getState().settings.disclosure_accepted).toBe(true);
    expect(store.getState().goalTree.goals).toHaveLength(0);

    await store.getState().clearApiKey();
    expect(store.getState().settings.api_key).toBeNull();
  });

  it('handles W1 empty input guard, AbortController cancellation, network error retention, and retry', async () => {
    const storage = new BrowserStorageAdapter();
    await storage.saveSetting('api_key', 'sk-w1');
    await storage.saveSetting('disclosure_accepted', 'true');

    let rejectPending: ((reason?: unknown) => void) | null = null;
    const { http, callCount } = createScriptedHttp([
      (_url, _body, _headers, signal) =>
        new Promise((_resolve, reject) => {
          rejectPending = reject;
          signal?.addEventListener('abort', () => {
            reject(new HttpAdapterError({ code: 'ABORTED', message: 'Aborted by user' }));
          });
        }),
      () => {
        throw new HttpAdapterError({ code: 'NETWORK_ERROR', message: 'Offline' });
      },
      () => wrapDeepSeekContent(makeActionFrame(null, '重试成功')),
    ]);

    const store = createFocusStore({ storage, http });
    await store.getState().hydrate();
    store.getState().startW1Mode('single_task');

    // 空白输入前置拦截：0 HTTP 请求
    const emptyRes = await store.getState().submitW1Input('   ');
    expect(emptyRes.ok).toBe(false);
    if (!emptyRes.ok) {
      expect(emptyRes.error.code).toBe('EMPTY_INPUT');
    }
    expect(callCount()).toBe(0);

    // 发起请求后立即取消
    store.getState().setW1InputDraft('写完周报');
    const inFlight = store.getState().submitW1Input();
    expect(store.getState().w1Loading).toBe(true);
    store.getState().cancelActiveRequest();
    expect(store.getState().w1Loading).toBe(false);
    expect(store.getState().w1Error?.code).toBe('ABORTED');
    expect(store.getState().w1InputDraft).toBe('写完周报');
    if (rejectPending) {
      await inFlight;
    }

    // 断网报错后保留输入，点击重试成功生成行动卡
    const netRes = await store.getState().submitW1Input();
    expect(netRes.ok).toBe(false);
    expect(store.getState().w1Error?.code).toBe('NETWORK_ERROR');
    expect(store.getState().w1InputDraft).toBe('写完周报');
    expect(store.getState().w1Session.lastUserInput).toBe('写完周报');

    const retryRes = await store.getState().retryPendingW1Action();
    expect(retryRes?.ok).toBe(true);
    expect(store.getState().w1Session.stage).toBe('action_card');
    expect(store.getState().actionDraft?.initial_background_summary).toBe('重试成功');

    // 取消确认卡严格零落库
    store.getState().cancelActiveDraft();
    expect(store.getState().actionDraft).toBeNull();
    expect(store.getState().activeView).toBe('home');
    expect((await storage.getGoalTree()).looseTasks).toHaveLength(0);
  });

  it('supports brain_dump pick_one switching, skeleton adjustment, confirmation, and two-stage commit', async () => {
    const storage = new BrowserStorageAdapter();
    await storage.saveSetting('api_key', 'sk-dump');
    await storage.saveSetting('disclosure_accepted', 'true');

    const { http } = createScriptedHttp([
      // 1. dump_calm 第 1 轮
      () => wrapDeepSeekContent(makeQuestionFrame('先吐个槽，现在脑子里装了哪几件事？', ['写周报', '准备技术分享'])),
      // 2. dump_calm 第 2 轮 -> 自动切入 pick_one
      () => wrapDeepSeekContent(makeQuestionFrame('今天先选一件最有价值的？', ['写周报', '准备技术分享'])),
      // 3. pick_one 选事切换 long_term_goal 后推进 -> 生成骨架
      () => wrapDeepSeekContent(makeSkeletonFrame('技术分享长期准备')),
      // 4. adjustSkeleton 带反馈重调 -> 生成新骨架
      () => wrapDeepSeekContent(makeSkeletonFrame('轻量化技术分享')),
      // 5. confirmSkeleton -> 自动触发 start_action_detail -> 返回行动卡
      () => wrapDeepSeekContent(makeActionFrame('s2', '通过两次对话明确了分享边界。')),
    ]);

    const store = createFocusStore({ storage, http });
    await store.getState().hydrate();
    store.getState().startW1Mode('brain_dump');

    await store.getState().submitW1Input('脑子好乱，又有周报又有分享');
    expect(store.getState().w1Session.stage).toBe('dump_calm');
    await store.getState().submitW1Input('感觉分享更重要一点');
    expect(store.getState().w1Session.stage).toBe('pick_one');

    // 选中事项并在提交前切换目标模式（不提前消耗 HTTP 请求）
    store.getState().selectDumpItem('准备技术分享', 'single_task');
    expect(store.getState().w1Session.mode).toBe('single_task');
    store.getState().switchDumpTargetMode('long_term_goal');
    expect(store.getState().w1Session.mode).toBe('long_term_goal');
    expect(store.getState().w1Session.stage).toBe('goal_stage_qa');

    await store.getState().proceedAfterDumpPick();
    expect(store.getState().w1Session.stage).toBe('skeleton_card');
    expect(store.getState().skeletonDraft?.goal_title).toBe('技术分享长期准备');

    // 无参数 adjustSkeleton 退回 goal_stage_qa，带反馈重调生成新版骨架
    await store.getState().adjustSkeleton();
    expect(store.getState().w1Session.stage).toBe('goal_stage_qa');
    expect(store.getState().skeletonDraft).toBeNull();

    await store.getState().adjustSkeleton('合并成两个更轻松的阶段');
    expect(store.getState().w1Session.stage).toBe('skeleton_card');
    expect(store.getState().skeletonDraft?.goal_title).toBe('轻量化技术分享');

    // 改选主攻阶段 s2 并确认骨架 -> 自动推进到 action_card
    store.getState().selectSkeletonPrimaryStage('s2');
    await store.getState().confirmSkeleton();
    expect(store.getState().w1Session.stage).toBe('action_card');
    expect(store.getState().actionDraft?.mode).toBe('long_term_goal');
    expect(store.getState().actionDraft?.target_stage_id).toBe('s2');

    // 显式落库 -> 弹出破冰三选一出口
    const commitOutcome = await store.getState().commitActionCard();
    expect(commitOutcome.ok).toBe(true);
    expect(store.getState().isIcebreakerModalOpen).toBe(true);
    expect(store.getState().w1Session.stage).toBe('committed');
  });

  it('orchestrates icebreaker exits, multi-step timer switching, today achievement undo/idempotency, and schedule ordering', async () => {
    let currentTimeMs = new Date(2026, 10, 22, 9, 0, 0).getTime();
    let seq = 0;
    const storage = new BrowserStorageAdapter();
    await storage.saveSetting('api_key', 'sk-timer');
    await storage.saveSetting('disclosure_accepted', 'true');

    const { http } = createScriptedHttp([
      () => wrapDeepSeekContent(makeActionFrame(null, '单事专注。')),
    ]);

    const store = createFocusStore({
      storage,
      http,
      now: () => new Date(currentTimeMs),
      createId: () => `id_${++seq}`,
    });

    await store.getState().hydrate();
    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('写完技术方案');
    const committed = await store.getState().commitActionCard();
    expect(committed.ok).toBe(true);
    if (!committed.ok) return;

    const { taskId, firstStepId } = committed.result;
    const secondStepId = store.getState().goalTree.looseTasks[0].microSteps[1].id;

    // 出口①：立刻开始第一步 -> 切入 timer 视图并启动计时
    await store.getState().chooseIcebreakerExit('start_first_step');
    expect(store.getState().isIcebreakerModalOpen).toBe(false);
    expect(store.getState().activeView).toBe('timer');
    expect(store.getState().activeTimer?.stepId).toBe(firstStepId);

    // 推进 125 秒后切换启动第二步，第一步自动暂停落盘
    currentTimeMs += 125_000;
    await store.getState().startStepTimer(secondStepId);
    expect(store.getState().activeTimer?.stepId).toBe(secondStepId);
    const step1AfterSwitch = store.getState().goalTree.looseTasks[0].microSteps[0];
    expect(step1AfterSwitch.status).toBe('paused');
    expect(step1AfterSwitch.elapsed_seconds).toBe(125);

    // 退出暂存第二步，然后完成第一步
    currentTimeMs += 10_000;
    await store.getState().exitTimerForNow();
    expect(store.getState().activeView).toBe('home');
    expect(store.getState().activeTimer).toBeNull();
    expect(store.getState().goalTree.looseTasks[0].microSteps[1].elapsed_seconds).toBe(10);

    await store.getState().completeStep(firstStepId);
    expect(store.getState().todayAchievement.completedStepCount).toBe(1);
    expect(store.getState().todayAchievement.totalMinutes).toBe(2);
    expect(store.getState().pendingTaskCompletionPromptTaskId).toBeNull();

    // 撤销完成 -> 状态回退为 paused 且保留 125s，今日成就精准归 0 步 0 分钟
    await store.getState().undoStepCompletion(firstStepId);
    expect(store.getState().goalTree.looseTasks[0].microSteps[0].status).toBe('paused');
    expect(store.getState().goalTree.looseTasks[0].microSteps[0].elapsed_seconds).toBe(125);
    expect(store.getState().todayAchievement.completedStepCount).toBe(0);
    expect(store.getState().todayAchievement.totalMinutes).toBe(0);

    // 再次完成第一步 + 第二步 -> 步数幂等且触发任务完成温和提示（不静默标 completed）
    await store.getState().completeStep(firstStepId);
    await store.getState().completeStep(secondStepId);
    expect(store.getState().todayAchievement.completedStepCount).toBe(2);
    expect(store.getState().pendingTaskCompletionPromptTaskId).toBe(taskId);
    expect(store.getState().goalTree.looseTasks[0].task.status).toBe('active');

    // 先点暂不，之后再手工标记完成任务
    store.getState().dismissTaskCompletionPrompt();
    expect(store.getState().pendingTaskCompletionPromptTaskId).toBeNull();
    expect(store.getState().goalTree.looseTasks[0].task.status).toBe('active');

    await store.getState().completeTask(taskId);
    expect(store.getState().goalTree.looseTasks[0].task.status).toBe('completed');

    // 今日时段排程按 morning -> afternoon -> evening -> custom 排序
    await store.getState().addToTodaySchedule(taskId, 'evening');
    await store.getState().addToTodaySchedule(taskId, 'morning');
    await store.getState().addToTodaySchedule(taskId, 'custom');
    await store.getState().addToTodaySchedule(taskId, 'afternoon');
    const blocks = await store.getState().listTodayScheduleBlocks();
    expect(blocks.map((b) => b.slot_type)).toEqual(['morning', 'afternoon', 'evening', 'custom']);
    await store.getState().completeScheduleBlock(blocks[0].id);
    expect(store.getState().todayScheduleBlocks[0].status).toBe('completed');
  });

  it('supports offline node maintenance, pending_split activation, and cascading deletes', async () => {
    const storage = new BrowserStorageAdapter();
    // 断网、无 API Key、未披露状态下直接维护既有持久化数据
    await storage.commitActionPlan({
      goal: {
        id: 'g1',
        title: '旧目标名称',
        status: 'active',
        background_summary: '初始背景',
        sort_order: 0,
        created_at: '2026-11-22T01:00:00.000Z',
        updated_at: '2026-11-22T01:00:00.000Z',
      },
      stages: [
        {
          id: 's1',
          goal_id: 'g1',
          title: '旧阶段名',
          done_signal: '旧完成标志',
          status: 'active',
          sort_order: 0,
          created_at: '2026-11-22T01:00:00.000Z',
          updated_at: '2026-11-22T01:00:00.000Z',
        },
      ],
      tasks: [
        {
          id: 't1',
          goal_id: 'g1',
          stage_id: 's1',
          title: '待拆分任务',
          status: 'pending_split',
          background_summary: '',
          sort_order: 0,
          created_at: '2026-11-22T01:00:00.000Z',
          updated_at: '2026-11-22T01:00:00.000Z',
        },
      ],
      microSteps: [],
    });

    const store = createFocusStore({ storage });
    await store.getState().hydrate();

    // 超过 300 字拦截更新
    const overRes = await store.getState().updateGoalBackgroundSummary('g1', '超'.repeat(301));
    expect(overRes.ok).toBe(false);
    expect(store.getState().goalTree.goals[0].goal.background_summary).toBe('初始背景');

    await store.getState().updateGoalBackgroundSummary('g1', '更新后的清晰背景');
    await store.getState().renameGoal('g1', '新目标名称');
    await store.getState().renameStage('s1', '新阶段名', '新完成标志');
    await store.getState().renameTask('t1', '重命名后的任务');
    expect(store.getState().goalTree.goals[0].goal.title).toBe('新目标名称');

    // 给 pending_split 任务加步骤会自动升级为 active
    const addStepRes = await store.getState().addMicroStep('t1', '打开资料夹检查模板', 6);
    expect(addStepRes.ok).toBe(true);
    const updatedTaskNode = store.getState().goalTree.goals[0].stages[0].tasks[0];
    expect(updatedTaskNode.task.status).toBe('active');
    expect(updatedTaskNode.microSteps).toHaveLength(1);

    const stepId = updatedTaskNode.microSteps[0].id;
    await store.getState().renameMicroStep(stepId, '打开文件夹新建模板', 10);
    expect(store.getState().goalTree.goals[0].stages[0].tasks[0].microSteps[0].est_minutes).toBe(10);

    // 排入今日时段并启动计时后删除父 Goal -> 级联清除时段、目标树并停止活跃计时
    await store.getState().addToTodaySchedule('t1', 'morning');
    await store.getState().startStepTimer(stepId);
    expect(store.getState().activeTimer?.stepId).toBe(stepId);
    expect(store.getState().todayScheduleBlocks).toHaveLength(1);

    await store.getState().deleteGoal('g1');
    expect(store.getState().goalTree.goals).toHaveLength(0);
    expect(store.getState().todayScheduleBlocks).toHaveLength(0);
    expect(store.getState().activeTimer).toBeNull();
  });

  it('supports icebreaker go_today_schedule and save_for_later exits', async () => {
    const storage = new BrowserStorageAdapter();
    await storage.saveSetting('api_key', 'sk-exit');
    await storage.saveSetting('disclosure_accepted', 'true');

    const { http } = createScriptedHttp([
      () => wrapDeepSeekContent(makeActionFrame(null, '出口测试1')),
      () => wrapDeepSeekContent(makeActionFrame(null, '出口测试2')),
    ]);

    const store = createFocusStore({ storage, http });
    await store.getState().hydrate();

    // 出口②：go_today_schedule
    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('任务甲');
    await store.getState().commitActionCard();
    await store.getState().chooseIcebreakerExit('go_today_schedule', 'afternoon');
    expect(store.getState().activeView).toBe('schedule');
    expect(store.getState().todayScheduleBlocks).toHaveLength(1);
    expect(store.getState().todayScheduleBlocks[0].slot_type).toBe('afternoon');

    // 出口③：save_for_later
    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('任务乙');
    await store.getState().commitActionCard();
    await store.getState().chooseIcebreakerExit('save_for_later');
    expect(store.getState().activeView).toBe('home');
    expect(store.getState().isIcebreakerModalOpen).toBe(false);
  });

  it('hard-blocks API_KEY_MISSING with 0 HTTP requests while preserving w1InputDraft and lastUserInput', async () => {
    const storage = new BrowserStorageAdapter();
    await storage.saveSetting('disclosure_accepted', 'true');
    const { http, callCount } = createScriptedHttp([
      () => wrapDeepSeekContent(makeQuestionFrame()),
    ]);

    const store = createFocusStore({ storage, http });
    await store.getState().hydrate();
    store.getState().startW1Mode('single_task');
    store.getState().setW1InputDraft('需要补齐季度总结');

    const res = await store.getState().submitW1Input();
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('API_KEY_MISSING');
    }
    expect(callCount()).toBe(0);
    expect(store.getState().w1InputDraft).toBe('需要补齐季度总结');
    expect(store.getState().w1Session.lastUserInput).toBe('需要补齐季度总结');
    expect(store.getState().w1Error?.code).toBe('API_KEY_MISSING');
  });

  it('blocks stale out-of-order async responses and rejections via activeRequestToken even when AbortSignal is ignored', async () => {
    const storage = new BrowserStorageAdapter();
    await storage.saveSetting('api_key', 'sk-race');
    await storage.saveSetting('disclosure_accepted', 'true');

    let resolveStale1: ((val: unknown) => void) | null = null;
    let resolveFresh: ((val: unknown) => void) | null = null;
    let rejectStale2: ((err: unknown) => void) | null = null;

    const { http } = createScriptedHttp([
      // 第 1 个请求：故意忽略 AbortSignal，稍后延迟 resolve 一张旧 action_card
      () =>
        new Promise((resolve) => {
          resolveStale1 = resolve;
        }),
      // 第 2 个请求（新会话）：同样保持挂起，以便先让第 1 个旧请求晚到 resolve
      () =>
        new Promise((resolve) => {
          resolveFresh = resolve;
        }),
      // 第 3 个请求：故意忽略 AbortSignal，稍后延迟 reject
      () =>
        new Promise((_resolve, reject) => {
          rejectStale2 = reject;
        }),
    ]);

    const store = createFocusStore({ storage, http });
    await store.getState().hydrate();

    // 场景 A：旧请求晚到 resolve，绝不能覆盖 cancel + startW1Mode + 新请求
    store.getState().startW1Mode('single_task');
    const stalePromise1 = store.getState().submitW1Input('旧单事输入');
    expect(store.getState().w1Loading).toBe(true);

    store.getState().cancelActiveRequest();
    store.getState().startW1Mode('long_term_goal');
    const freshPromise = store.getState().submitW1Input('新长期目标输入');
    expect(store.getState().w1Loading).toBe(true);

    // 先让旧请求晚到 resolve
    resolveStale1!(wrapDeepSeekContent(makeActionFrame(null, '旧污染响应')));
    await stalePromise1;
    // 新会话仍在加载中，绝未被旧 action_card 覆盖
    expect(store.getState().w1Session.mode).toBe('long_term_goal');
    expect(store.getState().actionDraft).toBeNull();
    expect(store.getState().w1Loading).toBe(true);

    resolveFresh!(wrapDeepSeekContent(makeQuestionFrame('新会话第 1 问：截止时间是哪天？', ['本周五', '下周一'])));
    await freshPromise;
    expect(store.getState().w1Loading).toBe(false);
    expect(store.getState().w1Session.mode).toBe('long_term_goal');
    expect(store.getState().w1Session.currentQuestion?.text).toBe('新会话第 1 问：截止时间是哪天？');
    expect(store.getState().actionDraft).toBeNull();

    // 场景 B：旧请求晚到 reject，绝不能覆盖新会话状态或写入 w1Error
    const stalePromise2 = store.getState().submitW1Input('会被丢弃的输入');
    store.getState().startW1Mode('brain_dump');
    rejectStale2!(new HttpAdapterError({ code: 'NETWORK_ERROR', message: 'Stale late failure' }));
    await stalePromise2;

    expect(store.getState().w1Session.mode).toBe('brain_dump');
    expect(store.getState().w1Session.stage).toBe('dump_calm');
    expect(store.getState().w1Error).toBeNull();
    expect(store.getState().w1Loading).toBe(false);
  });

  it('preserves action_detail_qa and replays start_action_detail when confirmSkeleton hits DISCLOSURE_REQUIRED or NETWORK_ERROR', async () => {
    const storage = new BrowserStorageAdapter();
    await storage.saveSetting('api_key', 'sk-confirm-replay');
    await storage.saveSetting('disclosure_accepted', 'true');

    const { http, callCount } = createScriptedHttp([
      // 1. 生成骨架卡
      () => wrapDeepSeekContent(makeSkeletonFrame('系统化学习钢琴')),
      // 2. confirmSkeleton 自动触发 start_action_detail 时先遇 NETWORK_ERROR
      () => {
        throw new HttpAdapterError({ code: 'NETWORK_ERROR', message: 'Temporary disconnect' });
      },
      // 3. 经 acceptDisclosure / retryPendingW1Action 续发后成功生成行动卡
      () => wrapDeepSeekContent(makeActionFrame('s2', '确认阶段骨架后成功续发。')),
    ]);

    const store = createFocusStore({ storage, http });
    await store.getState().hydrate();
    store.getState().startW1Mode('long_term_goal');
    await store.getState().escapeToDraft('学钢琴');
    expect(store.getState().w1Session.stage).toBe('skeleton_card');

    // 先撤销本地披露状态，验证 confirmSkeleton 遇 DISCLOSURE_REQUIRED 硬拦截
    await storage.deleteSetting('disclosure_accepted');
    await store.getState().hydrate();
    store.getState().selectSkeletonPrimaryStage('s2');
    const disclosureBlocked = await store.getState().confirmSkeleton();
    expect(disclosureBlocked?.ok).toBe(false);
    expect(callCount()).toBe(1);
    expect(store.getState().isDisclosureModalOpen).toBe(true);
    expect(store.getState().w1Session.stage).toBe('action_detail_qa');
    expect(store.getState().w1Session.skeletonDraft?.selected_stage_temp_id).toBe('s2');
    expect(store.getState().pendingW1Action?.action).toEqual({ type: 'start_action_detail' });

    // 同意披露后自动续发 start_action_detail -> 遇 NETWORK_ERROR -> 仍保留 action_detail_qa 与 pendingW1Action
    await store.getState().acceptDisclosure();
    expect(callCount()).toBe(2);
    expect(store.getState().isDisclosureModalOpen).toBe(false);
    expect(store.getState().w1Error?.code).toBe('NETWORK_ERROR');
    expect(store.getState().w1Session.stage).toBe('action_detail_qa');
    expect(store.getState().pendingW1Action?.action).toEqual({ type: 'start_action_detail' });

    // 重试挂起动作 -> 成功过渡到 action_card
    const retryRes = await store.getState().retryPendingW1Action();
    expect(retryRes?.ok).toBe(true);
    expect(callCount()).toBe(3);
    expect(store.getState().w1Session.stage).toBe('action_card');
    expect(store.getState().actionDraft?.target_stage_id).toBe('s2');
    expect(store.getState().pendingW1Action).toBeNull();
  });

  it('avoids duplicate user messages in proceedAfterDumpPick without extraInput and preserves extraInput on failure', async () => {
    const storage = new BrowserStorageAdapter();
    await storage.saveSetting('api_key', 'sk-dump-dedup');
    await storage.saveSetting('disclosure_accepted', 'true');

    const sentPrompts: Array<Array<{ role: string; content: string }>> = [];
    const { http } = createScriptedHttp([
      () => wrapDeepSeekContent(makeQuestionFrame('先倒出来吧', ['写周报', '准备技术分享'])),
      () => wrapDeepSeekContent(makeQuestionFrame('先选哪一件？', ['写周报', '准备技术分享'])),
      (_url, body) => {
        const typedBody = body as { messages: Array<{ role: string; content: string }> };
        sentPrompts.push(typedBody.messages);
        return wrapDeepSeekContent(makeSkeletonFrame('准备技术分享'));
      },
      // 测试带 extraInput 遇断网保留，再重试成功
      () => {
        throw new HttpAdapterError({ code: 'NETWORK_ERROR', message: 'Offline' });
      },
      (_url, body) => {
        const typedBody = body as { messages: Array<{ role: string; content: string }> };
        sentPrompts.push(typedBody.messages);
        return wrapDeepSeekContent(makeActionFrame(null, '带补充输入重试成功'));
      },
    ]);

    const store = createFocusStore({ storage, http });
    await store.getState().hydrate();
    store.getState().startW1Mode('brain_dump');
    await store.getState().submitW1Input('脑子乱');
    await store.getState().submitW1Input('就这两件');

    store.getState().selectDumpItem('准备技术分享', 'long_term_goal');
    await store.getState().proceedAfterDumpPick();

    // 验证发送给 DeepSeek 的 prompt 中与 session.messages 中均只有 1 条「我决定今天先处理这一件事：准备技术分享」，没有重复用户消息
    const promptUserMessages = sentPrompts[0].filter((m) => m.role === 'user');
    expect(promptUserMessages.map((m) => m.content)).toEqual([
      '脑子乱',
      '就这两件',
      '我决定今天先处理这一件事：准备技术分享',
    ]);
    const sessionUserMessages = store
      .getState()
      .w1Session.messages.filter((m) => m.role === 'user')
      .map((m) => m.content);
    expect(sessionUserMessages).toEqual([
      '脑子乱',
      '就这两件',
      '我决定今天先处理这一件事：准备技术分享',
    ]);

    // 另一轮验证带 extraInput 的 proceedAfterDumpPick
    store.getState().startW1Mode('brain_dump');
    store.getState().selectDumpItem('写周报', 'single_task');
    const netFail = await store.getState().proceedAfterDumpPick('周五下班前要发全组');
    expect(netFail.ok).toBe(false);
    expect(store.getState().w1InputDraft).toBe('周五下班前要发全组');
    expect(store.getState().w1Session.lastUserInput).toBe('周五下班前要发全组');

    const retryOk = await store.getState().retryPendingW1Action();
    expect(retryOk?.ok).toBe(true);
    expect(store.getState().w1Session.stage).toBe('action_card');
    expect(store.getState().w1InputDraft).toBe('');
  });

  it('keeps a failed write retryable and a successful write committed when readback fails', async () => {
    const baseStorage = new BrowserStorageAdapter();
    await baseStorage.saveSetting('api_key', 'sk-commit-err');
    await baseStorage.saveSetting('disclosure_accepted', 'true');

    let shouldThrowCommit = true;
    let shouldThrowRefresh = false;

    const faultStorage: BrowserStorageAdapter = Object.assign(
      Object.create(Object.getPrototypeOf(baseStorage)),
      baseStorage,
      {
        async commitActionPlan(payload: Parameters<BrowserStorageAdapter['commitActionPlan']>[0]): Promise<void> {
          if (shouldThrowCommit) {
            throw new Error('QuotaExceededError: disk full');
          }
          return baseStorage.commitActionPlan(payload);
        },
        async getGoalTree(): Promise<Awaited<ReturnType<BrowserStorageAdapter['getGoalTree']>>> {
          if (shouldThrowRefresh) {
            throw new Error('Transient read failure during refresh');
          }
          return baseStorage.getGoalTree();
        },
      },
    );

    const { http } = createScriptedHttp([
      () => wrapDeepSeekContent(makeActionFrame(null, '落库失败保留草案测试')),
    ]);

    const store = createFocusStore({ storage: faultStorage, http });
    await store.getState().hydrate();
    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('整理报销单');

    const draftBefore = store.getState().actionDraft;
    expect(draftBefore).not.toBeNull();

    // 1. commitActionPlan 抛 QuotaExceededError
    const errRes1 = await store.getState().commitActionCard();
    expect(errRes1.ok).toBe(false);
    if (!errRes1.ok) {
      expect(errRes1.errors[0]).toContain('QuotaExceededError');
    }
    expect(store.getState().draftValidationError).toContain('QuotaExceededError');
    expect(store.getState().actionDraft).toEqual(draftBefore);
    expect(store.getState().w1Session.stage).toBe('action_card');
    expect(store.getState().isIcebreakerModalOpen).toBe(false);
    expect(store.getState().isCommittingDraft).toBe(false);

    // 写入成功后，即使重新读取失败，也可以基于提交结果继续破冰。
    shouldThrowCommit = false;
    shouldThrowRefresh = true;
    expect((await store.getState().commitActionCard()).ok).toBe(true);
    expect(store.getState().draftValidationError).toBeNull();
    expect(store.getState().actionDraft).toBeNull();
    expect(store.getState().w1Session.stage).toBe('committed');
    expect(store.getState().isIcebreakerModalOpen).toBe(true);
    expect(store.getState().isCommittingDraft).toBe(false);
    expect(store.getState().goalTree.looseTasks).toHaveLength(1);
    expect((await store.getState().commitActionCard()).ok).toBe(false);
    expect((await baseStorage.getGoalTree()).looseTasks).toHaveLength(1);
  });

  it('prevents concurrent duplicate writes in commitActionCard via isCommittingDraft lock', async () => {
    const baseStorage = new BrowserStorageAdapter();
    await baseStorage.saveSetting('api_key', 'sk-lock');
    await baseStorage.saveSetting('disclosure_accepted', 'true');

    let commitCalls = 0;
    let releaseCommit: (() => void) | null = null;

    const slowStorage: BrowserStorageAdapter = Object.assign(
      Object.create(Object.getPrototypeOf(baseStorage)),
      baseStorage,
      {
        async commitActionPlan(payload: Parameters<BrowserStorageAdapter['commitActionPlan']>[0]): Promise<void> {
          commitCalls += 1;
          await new Promise<void>((resolve) => {
            releaseCommit = resolve;
          });
          return baseStorage.commitActionPlan(payload);
        },
      },
    );

    const { http } = createScriptedHttp([
      () => wrapDeepSeekContent(makeActionFrame(null, '并发防重入测试')),
    ]);

    const store = createFocusStore({ storage: slowStorage, http });
    await store.getState().hydrate();
    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('提交周报');

    const p1 = store.getState().commitActionCard();
    expect(store.getState().isCommittingDraft).toBe(true);

    // 在第一笔落库尚未完成时连击第二次
    const p2 = store.getState().commitActionCard();
    const res2 = await p2;
    expect(res2.ok).toBe(false);
    expect(commitCalls).toBe(1);

    releaseCommit!();
    const res1 = await p1;
    expect(res1.ok).toBe(true);
    expect(commitCalls).toBe(1);
    expect(store.getState().isCommittingDraft).toBe(false);
    expect((await baseStorage.getGoalTree()).looseTasks).toHaveLength(1);
  });

  it('restores settings, goalTree, todayScheduleBlocks, todayStepSessions, and todayAchievement across Store instances via hydrate()', async () => {
    const memMap = new Map<string, string>();
    const sharedBacking: StorageLike = {
      getItem: (key) => (memMap.has(key) ? (memMap.get(key) ?? null) : null),
      setItem: (key, value) => {
        memMap.set(key, value);
      },
      removeItem: (key) => {
        memMap.delete(key);
      },
    };

    let currentTimeMs = new Date(2026, 10, 22, 10, 0, 0).getTime();
    let seq = 0;
    const storageA = new BrowserStorageAdapter({ storage: sharedBacking });
    const { http } = createScriptedHttp([
      () => wrapDeepSeekContent(makeActionFrame(null, '跨实例恢复验证')),
    ]);

    const storeA = createFocusStore({
      storage: storageA,
      http,
      now: () => new Date(currentTimeMs),
      createId: () => `persist_${++seq}`,
    });
    await storeA.getState().hydrate();
    await storeA.getState().saveApiKey('sk-persisted');
    storeA.getState().startW1Mode('single_task');
    await storeA.getState().escapeToDraft('整理年度复盘');
    // 触发披露弹窗并同意
    expect(storeA.getState().isDisclosureModalOpen).toBe(true);
    await storeA.getState().acceptDisclosure();

    const commitRes = await storeA.getState().commitActionCard();
    expect(commitRes.ok).toBe(true);
    if (!commitRes.ok) return;

    await storeA.getState().addToTodaySchedule(commitRes.result.taskId, 'afternoon');
    await storeA.getState().startStepTimer(commitRes.result.firstStepId);
    currentTimeMs += 130_000;
    await storeA.getState().completeStep(commitRes.result.firstStepId);

    // 新建共享同一底层存储介质的 Store B 并 hydrate()
    const storageB = new BrowserStorageAdapter({ storage: sharedBacking });
    const storeB = createFocusStore({
      storage: storageB,
      now: () => new Date(currentTimeMs),
    });
    await storeB.getState().hydrate();

    expect(storeB.getState().hydrated).toBe(true);
    expect(storeB.getState().settings.api_key).toBe('sk-persisted');
    expect(storeB.getState().settings.disclosure_accepted).toBe(true);
    expect(storeB.getState().goalTree.looseTasks).toHaveLength(1);
    expect(storeB.getState().goalTree.looseTasks[0].microSteps[0].status).toBe('completed');
    expect(storeB.getState().goalTree.looseTasks[0].microSteps[0].elapsed_seconds).toBe(130);
    expect(storeB.getState().todayScheduleBlocks).toHaveLength(1);
    expect(storeB.getState().todayScheduleBlocks[0].slot_type).toBe('afternoon');
    expect(storeB.getState().todayStepSessions).toHaveLength(1);
    expect(storeB.getState().todayAchievement.completedStepCount).toBe(1);
    expect(storeB.getState().todayAchievement.totalSeconds).toBe(130);
    expect(storeB.getState().todayAchievement.totalMinutes).toBe(2);
  });

  it('handles yesterday-timed + today-completed + undo combo, step status guards, and pause/complete idempotency in Store', async () => {
    let currentTimeMs = new Date(2026, 10, 21, 21, 0, 0).getTime();
    let seq = 0;
    const storage = new BrowserStorageAdapter();
    await storage.saveSetting('api_key', 'sk-combo');
    await storage.saveSetting('disclosure_accepted', 'true');

    const { http } = createScriptedHttp([
      () => wrapDeepSeekContent(makeActionFrame(null, '跨日与幂等测试')),
    ]);

    const store = createFocusStore({
      storage,
      http,
      now: () => new Date(currentTimeMs),
      createId: () => `combo_${++seq}`,
    });
    await store.getState().hydrate();
    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('写年终总结');
    const commitRes = await store.getState().commitActionCard();
    expect(commitRes.ok).toBe(true);
    if (!commitRes.ok) return;

    const step1Id = commitRes.result.firstStepId;
    const step2Id = store.getState().goalTree.looseTasks[0].microSteps[1].id;

    // 昨日计时 180 秒并暂停落盘，验证连续两次 pauseStepTimer 幂等
    await store.getState().startStepTimer(step1Id);
    currentTimeMs += 180_000;
    await store.getState().pauseStepTimer();
    await store.getState().pauseStepTimer();
    expect(store.getState().goalTree.looseTasks[0].microSteps[0].elapsed_seconds).toBe(180);
    expect(store.getState().todayStepSessions).toHaveLength(1);

    // 跨日到次日再启动计时 65 秒并完成 -> 仅今日 65 秒计入今日成就（1 步 1 分钟）
    currentTimeMs = new Date(2026, 10, 22, 9, 0, 0).getTime();
    await store.getState().startStepTimer(step1Id);

    // 对 running 态步骤误调 undoStepCompletion 必须安全无副作用
    await store.getState().undoStepCompletion(step1Id);
    expect(store.getState().activeTimer?.status).toBe('running');
    expect(store.getState().goalTree.looseTasks[0].microSteps[0].status).toBe('running');

    // 对 todo 态 step2 误调 undoStepCompletion 同样安全无副作用
    await store.getState().undoStepCompletion(step2Id);
    expect(store.getState().goalTree.looseTasks[0].microSteps[1].status).toBe('todo');

    currentTimeMs += 65_000;
    await store.getState().completeStep(step1Id);
    expect(store.getState().goalTree.looseTasks[0].microSteps[0].elapsed_seconds).toBe(245);
    expect(store.getState().todayAchievement.completedStepCount).toBe(1);
    expect(store.getState().todayAchievement.totalSeconds).toBe(65);
    expect(store.getState().todayAchievement.totalMinutes).toBe(1);

    // 今日撤销完成 -> 因 elapsed_seconds=245>0 回退 paused，今日成就归 0 步 0 分钟
    await store.getState().undoStepCompletion(step1Id);
    expect(store.getState().goalTree.looseTasks[0].microSteps[0].status).toBe('paused');
    expect(store.getState().goalTree.looseTasks[0].microSteps[0].completed_at).toBeNull();
    expect(store.getState().todayAchievement.completedStepCount).toBe(0);
    expect(store.getState().todayAchievement.totalMinutes).toBe(0);

    // 再次完成 step1（不计时）并重复 completeStep，步数与分钟数幂等
    await store.getState().completeStep(step1Id);
    await store.getState().completeStep(step1Id);
    expect(store.getState().todayAchievement.completedStepCount).toBe(1);
    expect(store.getState().todayAchievement.totalSeconds).toBe(65);
    expect(store.getState().todayAchievement.totalMinutes).toBe(1);

    // 0 秒直接完成 step2（及重复调用），触发任务完成温和提示且不生成 StepSession
    await store.getState().completeStep(step2Id);
    await store.getState().completeStep(step2Id);
    expect(store.getState().todayAchievement.completedStepCount).toBe(2);
    expect(store.getState().todayAchievement.totalSeconds).toBe(65);
    expect(store.getState().pendingTaskCompletionPromptTaskId).toBe(commitRes.result.taskId);

    // 对已完成的 step1 重启计时：显式清零 completed_at 且清除任务完成提示
    await store.getState().startStepTimer(step1Id);
    const restartedStep1 = store.getState().goalTree.looseTasks[0].microSteps[0];
    expect(restartedStep1.status).toBe('running');
    expect(restartedStep1.completed_at).toBeNull();
    expect(store.getState().pendingTaskCompletionPromptTaskId).toBeNull();
  });

  it('resetDisclosure() clears disclosure settings without deleting api_key and re-triggers disclosure guard', async () => {
    const storage = new BrowserStorageAdapter();
    await storage.saveSetting('api_key', 'sk-keep-me');
    await storage.saveSetting('disclosure_accepted', 'true');
    await storage.saveSetting('disclosure_accepted_at', '2026-11-22T10:00:00.000Z');

    const { http, callCount } = createScriptedHttp([
      () => wrapDeepSeekContent(makeQuestionFrame('今天想先做哪一件？', ['写周报', '整理桌面'])),
    ]);

    const store = createFocusStore({ storage, http });
    await store.getState().hydrate();
    expect(store.getState().settings.api_key).toBe('sk-keep-me');
    expect(store.getState().settings.disclosure_accepted).toBe(true);
    expect(store.getState().settings.disclosure_accepted_at).toBe('2026-11-22T10:00:00.000Z');

    await store.getState().resetDisclosure();

    expect(store.getState().settings.api_key).toBe('sk-keep-me');
    expect(store.getState().settings.disclosure_accepted).toBe(false);
    expect(store.getState().settings.disclosure_accepted_at).toBeNull();
    expect(store.getState().settingsFeedback).toContain('重置');

    const persisted = await storage.getSettings();
    expect(persisted.api_key).toBe('sk-keep-me');
    expect(persisted.disclosure_accepted).toBe(false);
    expect(persisted.disclosure_accepted_at).toBeNull();

    // 再次提交 W1 必须重新被披露弹窗拦截且不发出 HTTP 请求
    store.getState().startW1Mode('single_task');
    store.getState().setW1InputDraft('准备复盘材料');
    const blocked = await store.getState().submitW1Input();
    expect(blocked.ok).toBe(false);
    expect(callCount()).toBe(0);
    expect(store.getState().isDisclosureModalOpen).toBe(true);
    expect(store.getState().w1InputDraft).toBe('准备复盘材料');
  });

  it('serializes concurrent pauseStepTimer + exitTimerForNow / completeStep to prevent duplicate StepSessions', async () => {
    const baseStorage = new BrowserStorageAdapter();
    await baseStorage.saveSetting('api_key', 'sk-timer-lock');
    await baseStorage.saveSetting('disclosure_accepted', 'true');

    let delayPauseUpsert = false;
    let releaseUpsert: (() => void) | null = null;
    const delayedStorage: BrowserStorageAdapter = Object.assign(
      Object.create(Object.getPrototypeOf(baseStorage)),
      baseStorage,
      {
        async finishTimerSegment(...args: Parameters<BrowserStorageAdapter['finishTimerSegment']>): Promise<boolean> {
          if (delayPauseUpsert) {
            delayPauseUpsert = false;
            await new Promise<void>((resolve) => {
              releaseUpsert = resolve;
            });
          }
          return baseStorage.finishTimerSegment(...args);
        },
      },
    );

    let currentTimeMs = new Date(2026, 10, 22, 14, 0, 0).getTime();
    let seq = 0;
    const { http } = createScriptedHttp([
      () => wrapDeepSeekContent(makeActionFrame(null, '计时并发防重入验证')),
    ]);

    const store = createFocusStore({
      storage: delayedStorage,
      http,
      now: () => new Date(currentTimeMs),
      createId: () => `lock_seq_${++seq}`,
    });
    await store.getState().hydrate();
    store.getState().startW1Mode('single_task');
    await store.getState().escapeToDraft('并发计时验证');
    const commitRes = await store.getState().commitActionCard();
    expect(commitRes.ok).toBe(true);
    if (!commitRes.ok) return;

    const step1Id = commitRes.result.firstStepId;
    const step2Id = store.getState().goalTree.looseTasks[0].microSteps[1].id;

    // 场景 1：步骤 1 计时 65 秒后，在 pauseStepTimer 写库挂起时并发调用 exitTimerForNow 与第二次 pauseStepTimer
    await store.getState().startStepTimer(step1Id);
    currentTimeMs += 65_000;
    delayPauseUpsert = true;

    const pPause = store.getState().pauseStepTimer();
    const pPauseDup = store.getState().pauseStepTimer();
    const pExit = store.getState().exitTimerForNow();

    expect(releaseUpsert).not.toBeNull();
    releaseUpsert!();
    await Promise.all([pPause, pPauseDup, pExit]);

    expect(store.getState().activeTimer).toBeNull();
    expect(store.getState().activeView).toBe('home');
    expect(store.getState().goalTree.looseTasks[0].microSteps[0].status).toBe('paused');
    expect(store.getState().goalTree.looseTasks[0].microSteps[0].elapsed_seconds).toBe(65);
    expect(store.getState().todayStepSessions).toHaveLength(1);
    expect(store.getState().todayStepSessions[0].duration_seconds).toBe(65);

    // 场景 2：步骤 2 计时 120 秒后，在 pauseStepTimer 写库挂起时并发调用 completeStep
    await store.getState().startStepTimer(step2Id);
    currentTimeMs += 120_000;
    delayPauseUpsert = true;
    releaseUpsert = null;

    const pPause2 = store.getState().pauseStepTimer();
    const pComplete2 = store.getState().completeStep(step2Id);

    expect(releaseUpsert).not.toBeNull();
    releaseUpsert!();
    await Promise.all([pPause2, pComplete2]);

    const step2 = store.getState().goalTree.looseTasks[0].microSteps[1];
    expect(step2.status).toBe('completed');
    expect(step2.elapsed_seconds).toBe(120);
    expect(store.getState().activeTimer).toBeNull();
    expect(store.getState().todayStepSessions).toHaveLength(2);
    expect(store.getState().todayAchievement.completedStepCount).toBe(1);
    expect(store.getState().todayAchievement.totalSeconds).toBe(120);
    expect(store.getState().todayAchievement.totalMinutes).toBe(2);
  });

  it('guards cross-tab & in-flight disclosure reset (P0-1), orphan step writeback after clearBusinessData (P0-2), updated input on disclosure accept (P1-1), and active cross-tab timers (P1-5)', async () => {
    const memMap = new Map<string, string>();
    const sharedBacking: StorageLike = {
      getItem: (key) => (memMap.has(key) ? (memMap.get(key) ?? null) : null),
      setItem: (key, value) => {
        memMap.set(key, value);
      },
      removeItem: (key) => {
        memMap.delete(key);
      },
    };

    let currentTimeMs = new Date(2026, 10, 22, 10, 0, 0).getTime();
    const storageA = new BrowserStorageAdapter({ storage: sharedBacking });
    const storageB = new BrowserStorageAdapter({ storage: sharedBacking });
    await storageA.saveSetting('api_key', 'sk-audit-guard');
    await storageA.saveSetting('disclosure_accepted', 'true');

    const sentUserContents: string[] = [];
    let releaseFirstCall: (() => void) | null = null;
    const { http, callCount } = createScriptedHttp([
      // 1. 同页在途请求期间重置披露：首个响应故意返回非法 JSON，验证绝对不会发出第 2 次静默修复请求
      async () => {
        await new Promise<void>((resolve) => {
          releaseFirstCall = resolve;
        });
        return { choices: [{ message: { content: '{broken-json' } }] };
      },
      // 2. P1-1 取消披露后修改输入并同意，验证发送的是修改后的新文本
      (_url, body) => {
        const typedBody = body as { messages: Array<{ role: string; content: string }> };
        const userMsgs = typedBody.messages.filter((m) => m.role === 'user');
        sentUserContents.push(userMsgs[userMsgs.length - 1]?.content ?? '');
        return wrapDeepSeekContent(makeActionFrame(null, '新输入生成的计划摘要'));
      },
      // 3. P0-2 清空数据并拦截孤儿步骤写回后，再次保存新计划应正常成功
      () => wrapDeepSeekContent(makeActionFrame(null, '清空后重建的新计划摘要')),
    ]);

    const storeA = createFocusStore({
      storage: storageA,
      http,
      now: () => new Date(currentTimeMs),
    });
    const storeB = createFocusStore({
      storage: storageB,
      http,
      now: () => new Date(currentTimeMs),
    });
    await storeA.getState().hydrate();
    await storeB.getState().hydrate();

    // P0-1a: 同页在途重置披露 -> 中止在途请求，保留输入，且绝不触发第 2 次修复请求
    storeA.getState().startW1Mode('single_task');
    const inFlightPromise = storeA.getState().submitW1Input('在途请求测试');
    await storeA.getState().resetDisclosure();
    releaseFirstCall!();
    await inFlightPromise;
    expect(callCount()).toBe(1);
    expect(storeA.getState().w1InputDraft).toBe('在途请求测试');

    // P0-1b: 跨页披露重置 -> storeB 虽内存曾为 true，但发起请求前实时核验存储，0 新增 HTTP 请求并弹出披露弹窗
    storeB.getState().startW1Mode('single_task');
    const blockedB = await storeB.getState().submitW1Input('旧草稿文本');
    expect(blockedB.ok).toBe(false);
    expect(callCount()).toBe(1);
    expect(storeB.getState().isDisclosureModalOpen).toBe(true);

    // P1-1: 在 storeB 取消披露弹窗，修改输入为「修改后的最新输入」，点击重试打开披露并同意 -> 发送新文本
    storeB.getState().dismissDisclosureModal();
    storeB.getState().setW1InputDraft('修改后的最新输入');
    await storeB.getState().retryPendingW1Action();
    expect(storeB.getState().isDisclosureModalOpen).toBe(true);
    await storeB.getState().acceptDisclosure();
    expect(callCount()).toBe(2);
    expect(sentUserContents[0]).toBe('修改后的最新输入');
    expect(storeB.getState().w1Session.stage).toBe('action_card');
    expect(storeB.getState().w1InputDraft).toBe('');

    const commit1 = await storeB.getState().commitActionCard();
    expect(commit1.ok).toBe(true);
    if (!commit1.ok) return;
    const stepId = commit1.result.firstStepId;

    // P1-5: 活跃持有者仍在时打开另一个页面，不结算计时段。
    await storeB.getState().startStepTimer(stepId);
    currentTimeMs += 65_000;
    const storeC = createFocusStore({
      storage: new BrowserStorageAdapter({ storage: sharedBacking }),
      http,
      now: () => new Date(currentTimeMs),
    });
    await storeC.getState().hydrate();
    const observedStep = storeC.getState().goalTree.looseTasks[0]?.microSteps[0];
    expect(observedStep?.status).toBe('running');
    expect(observedStep?.elapsed_seconds).toBe(0);
    expect(await storageA.listStepSessions()).toEqual([]);

    // P0-2: storeB 仍持有旧 activeTimer 时，在 storeA 执行 clearBusinessData()，随后 storeB 点击 completeStep
    await storeA.getState().clearBusinessData();
    await storeB.getState().completeStep(stepId);
    const treeAfterOrphanAttempt = await storageA.getGoalTree();
    expect(treeAfterOrphanAttempt.looseTasks).toHaveLength(0);
    expect(await storageA.listStepSessions()).toHaveLength(0);

    // 紧接着在 storeB 新建计划并通过确认网关保存，不再因孤儿步骤外键冲突而报错
    storeB.getState().startW1Mode('single_task');
    await storeB.getState().escapeToDraft('清空后重新开始');
    const commit2 = await storeB.getState().commitActionCard();
    expect(commit2.ok).toBe(true);
    expect((await storageA.getGoalTree()).looseTasks).toHaveLength(1);
  });
});
