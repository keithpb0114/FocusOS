import { describe, expect, it } from 'vitest';
import {
  HttpAdapterError,
  type HttpAdapter,
} from '../../src/adapters/http/HttpAdapter';
import type { DeepSeekClientDeps } from '../../src/workflows/llm';
import {
  ACTION_DETAIL_QA_MAX_ROUNDS,
  DUMP_CALM_MAX_ROUNDS,
  GOAL_STAGE_QA_MAX_ROUNDS,
  runW1Turn,
  TASK_QUICK_QA_MAX_ROUNDS,
  W1Engine,
} from '../../src/workflows/w1';

function createSequenceDeps(
  frames: unknown[],
  options?: { disclosureAccepted?: boolean; apiKey?: string | null },
): {
  deps: DeepSeekClientDeps;
  calls: Array<{ messages: Array<{ role: string; content: string }> }>;
} {
  const calls: Array<{ messages: Array<{ role: string; content: string }> }> = [];
  let idx = 0;

  const http: HttpAdapter = {
    async postJson<TReq, TRes>(_url: string, body: TReq): Promise<TRes> {
      const reqBody = body as { messages: Array<{ role: string; content: string }> };
      calls.push({ messages: reqBody.messages });
      const entry = frames[idx];
      idx += 1;
      if (entry instanceof Error) {
        throw entry;
      }
      return {
        choices: [{ message: { content: JSON.stringify(entry) } }],
      } as TRes;
    },
  };

  return {
    calls,
    deps: {
      http,
      getApiKey: () => (options?.apiKey === undefined ? 'sk-w1-test' : options.apiKey),
      isDisclosureAccepted: () => options?.disclosureAccepted ?? true,
    },
  };
}

function questionFrame(text: string, options = ['选项一', '选项二']) {
  return {
    frame_type: 'question',
    empathy_line: '',
    question: {
      text,
      quick_options: options,
      allow_skip_to_draft: true,
    },
  };
}

function skeletonFrame(goalTitle = '完成个人作品集网站') {
  return {
    frame_type: 'skeleton_card',
    empathy_line: '',
    skeleton_card: {
      goal_title: goalTitle,
      stages: [
        { temp_id: 's1', title: '整理代表作文案', done_signal: '选出3个项目', recommended_first: true },
        { temp_id: 's2', title: '搭建页面并上线', done_signal: '可公网访问', recommended_first: false },
      ],
    },
  };
}

function actionFrame(targetStageId: string | null = 's1', isLongTerm = true) {
  return {
    frame_type: 'action_card',
    empathy_line: '',
    action_card: {
      target_stage_id: targetStageId,
      tasks: isLongTerm
        ? [
            {
              temp_id: 't1',
              title: '写出第 1 个代表作介绍',
              is_primary: true,
              micro_steps: [
                { title: '打开笔记软件新建项目文档', est_minutes: 5 },
                { title: '写下项目背景和 2 条核心结果', est_minutes: 10 },
              ],
            },
            {
              temp_id: 't2',
              title: '截取项目关键界面图',
              is_primary: false,
              micro_steps: [],
            },
          ]
        : [
            {
              temp_id: 't1',
              title: '发出项目进度同步邮件',
              is_primary: true,
              micro_steps: [
                { title: '打开邮箱新建草稿填入收件人', est_minutes: 5 },
                { title: '写出本周 3 条完成要点并发送', est_minutes: 8 },
              ],
            },
          ],
      initial_background_summary: '先低门槛迈出第一步，今天完成首版草案。',
    },
  };
}

describe('W1 三模式纯 TS 状态机与容错边界', () => {
  it('Mode 1 (long_term_goal) 全流转：GoalStageQA(<=3) -> 改选主攻/编辑 SkeletonCard -> ActionDetailQA(1问封顶) -> ActionCard', async () => {
    const { deps, calls } = createSequenceDeps([
      questionFrame('希望多久内见到第一版？'),
      questionFrame('目前手头有哪些已有素材？'),
      questionFrame('每天大概能抽出多少时间？'),
      skeletonFrame('上线作品集'),
      questionFrame('这一阶段手头已有现成截图吗？'),
      actionFrame('s2', true),
    ]);

    let session = W1Engine.createInitialSession('long_term_goal');
    expect(session.stage).toBe('goal_stage_qa');

    const r1 = await runW1Turn(deps, session, { type: 'submit_user_turn', input: '想做一个作品集网站' });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    session = r1.nextSession;
    expect(session.qaRound).toBe(1);

    const r2 = await runW1Turn(deps, session, { type: 'submit_user_turn', input: '两周内' });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    session = r2.nextSession;
    expect(session.qaRound).toBe(2);

    const r3 = await runW1Turn(deps, session, { type: 'submit_user_turn', input: '有一些旧项目截图' });
    expect(r3.ok).toBe(true);
    if (!r3.ok) return;
    session = r3.nextSession;
    expect(session.qaRound).toBe(GOAL_STAGE_QA_MAX_ROUNDS);

    // 满 3 问后，下一轮强制收敛为 skeleton_card
    const r4 = await runW1Turn(deps, session, { type: 'submit_user_turn', input: '每天 30 分钟' });
    expect(r4.ok).toBe(true);
    if (!r4.ok) return;
    expect(r4.frame.frame_type).toBe('skeleton_card');
    session = r4.nextSession;
    expect(session.stage).toBe('skeleton_card');

    // 行内编辑阶段标题并改选 s2 为主攻阶段
    const editedSkeleton = {
      goal_title: '上线我的作品集',
      stages: [
        { temp_id: 's1', title: '整理代表作文案', done_signal: '选出3个项目', recommended_first: true },
        { temp_id: 's2', title: '先搭出首页静态页', done_signal: '本地预览跑通', recommended_first: false },
      ],
    };
    expect(() =>
      W1Engine.confirmSkeleton(session, { goal_title: '空', stages: [] }, 's1'),
    ).toThrow();

    session = W1Engine.confirmSkeleton(session, editedSkeleton, 's2');
    expect(session.stage).toBe('action_detail_qa');
    expect(session.skeletonDraft?.selected_stage_temp_id).toBe('s2');

    // ActionDetailQA 第 1 问
    const r5 = await runW1Turn(deps, session, { type: 'start_action_detail' });
    expect(r5.ok).toBe(true);
    if (!r5.ok) return;
    expect(r5.frame.frame_type).toBe('question');
    session = r5.nextSession;
    expect(session.qaRound).toBe(ACTION_DETAIL_QA_MAX_ROUNDS);

    // ActionDetailQA 满 1 问强制收敛出 action_card，且携带改选后的主攻阶段 s2
    const r6 = await runW1Turn(deps, session, { type: 'submit_user_turn', input: '已有部分截图' });
    expect(r6.ok).toBe(true);
    if (!r6.ok) return;
    expect(r6.frame.frame_type).toBe('action_card');
    if (r6.frame.frame_type === 'action_card') {
      expect(r6.frame.action_card.target_stage_id).toBe('s2');
    }
    expect(r6.nextSession.stage).toBe('action_card');
    expect(calls[4].messages[0].content).toContain('先搭出首页静态页');
  });

  it('SkeletonCard 退回 GoalStageQA 重调方向不被先前满 3 问锁死，且可再次生成骨架卡', async () => {
    const { deps, calls } = createSequenceDeps([
      questionFrame('问1'),
      questionFrame('问2'),
      questionFrame('问3'),
      skeletonFrame('初版目标'),
      skeletonFrame('重调后的目标'),
    ]);

    let session = W1Engine.createInitialSession('long_term_goal');
    for (const answer of ['做毕业设计', '下月底', '有提纲', '每天1小时']) {
      const res = await runW1Turn(deps, session, { type: 'submit_user_turn', input: answer });
      expect(res.ok).toBe(true);
      if (res.ok) session = res.nextSession;
    }
    expect(session.stage).toBe('skeleton_card');

    const adjustedRes = await runW1Turn(deps, session, {
      type: 'adjust_skeleton',
      feedback: '希望把实验和写作拆成两个独立阶段',
    });
    expect(adjustedRes.ok).toBe(true);
    if (!adjustedRes.ok) return;
    expect(adjustedRes.frame.frame_type).toBe('skeleton_card');
    if (adjustedRes.frame.frame_type === 'skeleton_card') {
      expect(adjustedRes.frame.skeleton_card.goal_title).toBe('重调后的目标');
    }
    expect(calls[4].messages[0].content).toContain('希望把实验和写作拆成两个独立阶段');
  });

  it('Mode 2 (single_task) 跳过骨架卡并严格 2 问封顶直出 ActionCard', async () => {
    const { deps } = createSequenceDeps([
      questionFrame('发给谁？'),
      questionFrame('缺什么资料？'),
      actionFrame(null, false),
    ]);

    let session = W1Engine.createInitialSession('single_task');
    expect(session.stage).toBe('task_quick_qa');

    for (const input of ['发进度同步邮件', '给团队']) {
      const res = await runW1Turn(deps, session, { type: 'submit_user_turn', input });
      expect(res.ok).toBe(true);
      if (res.ok) session = res.nextSession;
    }
    expect(session.qaRound).toBe(TASK_QUICK_QA_MAX_ROUNDS);

    const finalRes = await runW1Turn(deps, session, { type: 'submit_user_turn', input: '写出3条要点' });
    expect(finalRes.ok).toBe(true);
    if (!finalRes.ok) return;
    expect(finalRes.frame.frame_type).toBe('action_card');
    if (finalRes.frame.frame_type === 'action_card') {
      expect(finalRes.frame.action_card.target_stage_id).toBeNull();
      expect(finalRes.frame.action_card.tasks).toHaveLength(1);
    }
  });

  it('Mode 3 (brain_dump) 最多 2 轮收敛 PickOne，支持 single_task <-> long_term_goal 切换且携带背景不重复追问', async () => {
    const { deps, calls } = createSequenceDeps([
      questionFrame('还有其他压在心头的事吗？', ['大概就这些了', '还有一件']),
      questionFrame('今天只能卸下一件，你最想先碰哪一个？', ['准备下周英文面试', '去取快递']),
      skeletonFrame('准备下周英文面试'),
    ]);

    let session = W1Engine.createInitialSession('brain_dump');
    expect(session.stage).toBe('dump_calm');

    const d1 = await runW1Turn(deps, session, {
      type: 'submit_user_turn',
      input: '下周三英文面试好慌，而且快递还没取',
    });
    expect(d1.ok).toBe(true);
    if (!d1.ok) return;
    session = d1.nextSession;
    expect(session.qaRound).toBe(1);

    const d2 = await runW1Turn(deps, session, { type: 'submit_user_turn', input: '大概就这些了' });
    expect(d2.ok).toBe(true);
    if (!d2.ok) return;
    session = d2.nextSession;
    expect(session.qaRound).toBe(DUMP_CALM_MAX_ROUNDS);
    expect(session.stage).toBe('pick_one');
    expect(session.dumpItems).toEqual(['准备下周英文面试', '去取快递']);

    // 选定 1 件事，先按 single_task，随后一键切换为 long_term_goal
    session = W1Engine.selectDumpItem(session, '准备下周英文面试', 'single_task');
    expect(session.stage).toBe('task_quick_qa');
    session = W1Engine.switchDumpTargetMode(session, 'long_term_goal');
    expect(session.stage).toBe('goal_stage_qa');
    expect(session.dumpContext).toContain('下周三英文面试好慌');
    expect(session.pickedItem).toBe('准备下周英文面试');

    const g1 = await runW1Turn(deps, session, { type: 'escape_to_draft' });
    expect(g1.ok).toBe(true);
    if (!g1.ok) return;
    expect(g1.frame.frame_type).toBe('skeleton_card');
    expect(calls[2].messages[0].content).toContain('下周三英文面试好慌');
    expect(calls[2].messages[0].content).toContain('严禁重复追问');
  });

  it('第 1 轮极简逃生「不用问了，先出草案」在三模式与 ActionDetailQA 均直接出草案且不拒答', async () => {
    const { deps } = createSequenceDeps([
      skeletonFrame('博客改版'),
      actionFrame(null, false),
      actionFrame(null, false),
    ]);

    // 1. long_term_goal 第 1 轮极简输入逃生
    const goalSession = W1Engine.createInitialSession('long_term_goal');
    const goalPrep = W1Engine.triggerEscapeDraft(goalSession, '博客改版');
    expect(goalPrep.ok).toBe(true);
    if (goalPrep.ok) {
      const res = await runW1Turn(deps, goalPrep.session, goalPrep.action);
      expect(res.ok).toBe(true);
      if (res.ok) expect(res.frame.frame_type).toBe('skeleton_card');
    }

    // 2. single_task 第 1 轮极简输入逃生
    const taskSession = W1Engine.createInitialSession('single_task');
    const taskRes = await runW1Turn(deps, taskSession, { type: 'escape_to_draft', input: '买东西' });
    expect(taskRes.ok).toBe(true);
    if (taskRes.ok) expect(taskRes.frame.frame_type).toBe('action_card');

    // 3. brain_dump 第 1 轮逃生
    const dumpSession = W1Engine.createInitialSession('brain_dump');
    const dumpRes = await runW1Turn(deps, dumpSession, {
      type: 'escape_to_draft',
      input: '一堆杂事先帮我理一个马上能做的',
    });
    expect(dumpRes.ok).toBe(true);
    if (dumpRes.ok) expect(dumpRes.frame.frame_type).toBe('action_card');
  });

  it('空输入拦截 0 请求；达到轮次上限时若模型违规仍发 question 会触发修复重试；报错/取消完整保留上下文与 lastUserInput', async () => {
    const emptyPrep = W1Engine.submitUserTurn(
      W1Engine.createInitialSession('single_task'),
      '   ',
    );
    expect(emptyPrep.ok).toBe(false);

    const { deps: emptyDeps, calls: emptyCalls } = createSequenceDeps([]);
    const emptyRun = await runW1Turn(
      emptyDeps,
      W1Engine.createInitialSession('single_task'),
      { type: 'submit_user_turn', input: '   ' },
    );
    expect(emptyRun.ok).toBe(false);
    if (!emptyRun.ok) expect(emptyRun.error.code).toBe('EMPTY_INPUT');
    expect(emptyCalls).toHaveLength(0);

    // 达上限后模型违规再吐 question -> 静默修复为 action_card
    const { deps: capRepairDeps, calls: capRepairCalls } = createSequenceDeps([
      questionFrame('违规第3问？'),
      actionFrame(null, false),
    ]);
    const cappedSession = {
      ...W1Engine.createInitialSession('single_task'),
      qaRound: TASK_QUICK_QA_MAX_ROUNDS,
    };
    const cappedRes = await runW1Turn(capRepairDeps, cappedSession, {
      type: 'submit_user_turn',
      input: '还是不知道',
    });
    expect(cappedRes.ok).toBe(true);
    if (cappedRes.ok) {
      expect(cappedRes.frame.frame_type).toBe('action_card');
      expect(cappedRes.repaired).toBe(true);
    }
    expect(capRepairCalls).toHaveLength(2);

    // 网络失败完整保留原 session 与 lastUserInput
    const { deps: errDeps } = createSequenceDeps([
      new HttpAdapterError({ code: 'NETWORK_ERROR', message: 'offline' }),
    ]);
    const original = W1Engine.createInitialSession('single_task');
    const draftInput = '这段断网时输入的话不能丢失';
    const errRes = await runW1Turn(errDeps, original, {
      type: 'submit_user_turn',
      input: draftInput,
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.nextSession.stage).toBe('task_quick_qa');
    expect(errRes.nextSession.qaRound).toBe(0);
    expect(errRes.nextSession.lastUserInput).toBe(draftInput);
  });

  it('ActionDetailQA 支持 0 问直出与逃生，阶段 ID 错配均触发修复', async () => {
    const { deps: goalDeps, calls } = createSequenceDeps([
      skeletonFrame('学透 TypeScript 类型体操'),
      actionFrame('s1', true), // 模型错返旧阶段 s1
      actionFrame('s2', true),
    ]);

    let goalSession = W1Engine.createInitialSession('long_term_goal');
    const skelRes = await runW1Turn(goalDeps, goalSession, {
      type: 'escape_to_draft',
      input: '学习 TS 类型系统',
    });
    expect(skelRes.ok).toBe(true);
    if (!skelRes.ok || skelRes.frame.frame_type !== 'skeleton_card') return;

    goalSession = W1Engine.confirmSkeleton(
      skelRes.nextSession,
      skelRes.frame.skeleton_card,
      's2',
    );
    expect(goalSession.stage).toBe('action_detail_qa');
    expect(goalSession.skeletonDraft?.selected_stage_temp_id).toBe('s2');

    // ActionDetailQA 0 问直接输出 action_card
    const zeroQaRes = await runW1Turn(goalDeps, goalSession, { type: 'start_action_detail' });
    expect(zeroQaRes.ok).toBe(true);
    if (!zeroQaRes.ok) return;
    expect(zeroQaRes.frame.frame_type).toBe('action_card');
    expect(zeroQaRes.repaired).toBe(true);
    expect(calls[2].messages.at(-1)?.content).toContain('action_card.target_stage_id 必须为 "s2"');
    if (zeroQaRes.frame.frame_type === 'action_card') {
      expect(zeroQaRes.frame.action_card.target_stage_id).toBe('s2');
    }
    expect(zeroQaRes.nextSession.actionDraft?.target_stage_id).toBe('s2');
    expect(zeroQaRes.nextSession.stage).toBe('action_card');

    // 2. ActionDetailQA 逃生直出草案
    const { deps: escapeDeps } = createSequenceDeps([actionFrame('wrong_stage', true), actionFrame('s2', true)]);
    const escapeRes = await runW1Turn(escapeDeps, goalSession, { type: 'escape_to_draft' });
    expect(escapeRes.ok).toBe(true);
    if (escapeRes.ok && escapeRes.frame.frame_type === 'action_card') {
      expect(escapeRes.frame.action_card.target_stage_id).toBe('s2');
      expect(escapeRes.repaired).toBe(true);
    }

    const { deps: singleDeps } = createSequenceDeps([actionFrame('hallucinated_s1', false), actionFrame(null, false)]);
    const singleSession = W1Engine.createInitialSession('single_task');
    const singleRes = await runW1Turn(singleDeps, singleSession, {
      type: 'escape_to_draft',
      input: '发周报',
    });
    expect(singleRes.ok).toBe(true);
    if (singleRes.ok && singleRes.frame.frame_type === 'action_card') {
      expect(singleRes.frame.action_card.target_stage_id).toBeNull();
      expect(singleRes.repaired).toBe(true);
    }
    expect(singleRes.nextSession.actionDraft?.target_stage_id).toBeNull();
  });

  it('PickOne 逃生严格尊重 suggestedTargetMode，且 resolveTurnPlan 对非法阶段调用返回 INVALID_STATE', async () => {
    const { deps, calls } = createSequenceDeps([
      questionFrame('还有别的吗？', ['就这些', '再补充']),
      questionFrame('今天先挑哪一件？', ['准备毕业论文', '取快递']),
      skeletonFrame('完成毕业论文'),
    ]);

    let session = W1Engine.createInitialSession('brain_dump');
    const d1 = await runW1Turn(deps, session, {
      type: 'submit_user_turn',
      input: '毕业论文还没写，还要取快递',
    });
    if (!d1.ok) throw new Error('unexpected d1 failure');
    const d2 = await runW1Turn(deps, d1.nextSession, {
      type: 'submit_user_turn',
      input: '就这些',
    });
    if (!d2.ok) throw new Error('unexpected d2 failure');
    session = d2.nextSession;
    expect(session.stage).toBe('pick_one');

    // 在 PickOne 切换目标模式为 long_term_goal 后直接逃生，应走 skeleton_draft 出骨架卡
    session = W1Engine.switchDumpTargetMode(session, 'long_term_goal');
    expect(session.suggestedTargetMode).toBe('long_term_goal');
    expect(session.stage).toBe('pick_one');

    const pickEscapeRes = await runW1Turn(deps, session, {
      type: 'escape_to_draft',
      input: '先挑毕业论文',
    });
    expect(pickEscapeRes.ok).toBe(true);
    if (!pickEscapeRes.ok) return;
    expect(pickEscapeRes.frame.frame_type).toBe('skeleton_card');
    expect(pickEscapeRes.nextSession.stage).toBe('skeleton_card');
    expect(calls[2].messages[0].content).toContain('SkeletonDraft');

    // 非法阶段调用 start_action_detail / adjust_skeleton 均返回 INVALID_STATE 且 0 HTTP 请求
    const { deps: guardDeps, calls: guardCalls } = createSequenceDeps([]);
    const badStartAction = await runW1Turn(
      guardDeps,
      W1Engine.createInitialSession('single_task'),
      { type: 'start_action_detail' },
    );
    expect(badStartAction.ok).toBe(false);
    if (!badStartAction.ok) {
      expect(badStartAction.error.code).toBe('INVALID_STATE');
    }

    const badAdjustSkeleton = await runW1Turn(
      guardDeps,
      W1Engine.createInitialSession('single_task'),
      { type: 'adjust_skeleton', feedback: '无效重调' },
    );
    expect(badAdjustSkeleton.ok).toBe(false);
    if (!badAdjustSkeleton.ok) {
      expect(badAdjustSkeleton.error.code).toBe('INVALID_STATE');
    }
    expect(guardCalls).toHaveLength(0);
  });

  it('Mode 3 (brain_dump) 第 1 轮已收敛出 2–4 件具体待选杂事的 PickOne 提问直接切入 pick_one', async () => {
    const pick = questionFrame('现在要不要挑一项？', ['回复导师消息', '收拾桌面', '交电费']);
    const { deps } = createSequenceDeps([
      { ...pick, question: { ...pick.question, question_kind: 'pick_one' } },
      actionFrame(null, false),
    ]);

    let session = W1Engine.createInitialSession('brain_dump');
    const r1 = await runW1Turn(deps, session, {
      type: 'submit_user_turn',
      input: '导师消息没回，桌面很乱，还要交电费',
    });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;

    session = r1.nextSession;
    expect(session.qaRound).toBe(1);
    expect(session.stage).toBe('pick_one');
    expect(session.dumpItems).toEqual(['回复导师消息', '收拾桌面', '交电费']);

    session = W1Engine.selectDumpItem(session, '回复导师消息');
    expect(session.stage).toBe('task_quick_qa');
    expect(session.pickedItem).toBe('回复导师消息');

    const r2 = await runW1Turn(deps, session, {
      type: 'submit_user_turn',
      input: '我决定今天先处理这一件事：回复导师消息',
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.frame.frame_type).toBe('action_card');
  });

  it.each([
    ['single_task', '周五交季度复盘 PPT，已有上季度数据，对着空白页没想好怎么写', actionFrame(null, false)],
    ['long_term_goal', '半年内上线个人作品集，有三个旧项目可展示', skeletonFrame()],
  ] as const)('高信息量输入首轮直出 %s 草案', async (mode, input, frame) => {
    const { deps, calls } = createSequenceDeps([frame]);
    const result = await runW1Turn(deps, W1Engine.createInitialSession(mode), { type: 'submit_user_turn', input });
    expect(result).toMatchObject({ ok: true, nextSession: { qaRound: 0, stage: frame.frame_type } });
    expect(calls).toHaveLength(1);
    expect(calls[0].messages[0].content).toContain('首轮也应直接 0 问出确认卡');
  });

  it('脑乱第二轮拒绝泛问选项，转场后拒绝重复询问用户给过的期限', async () => {
    const pick = questionFrame('现在想先做哪一件？', ['交材料', '给家里回电话']);
    const { deps, calls } = createSequenceDeps([
      questionFrame('还有哪些事压在心上？', ['交材料', '想一想']),
      questionFrame('还有别的事吗？', ['没有了', '想不起来']),
      { ...pick, question: { ...pick.question, question_kind: 'pick_one' } },
      questionFrame('材料什么时候交？', ['周五', '还没确定']),
      actionFrame(null, false),
    ]);
    const first = await runW1Turn(deps, W1Engine.createInitialSession('brain_dump'), {
      type: 'submit_user_turn', input: '周五交材料，脑子里还有别的事',
    });
    expect(first.nextSession.stage).toBe('dump_calm');
    expect(first.nextSession.dumpItems).toEqual([]);
    const picked = await runW1Turn(deps, first.nextSession, {
      type: 'submit_user_turn', input: '还要给家里回电话',
    });
    expect(picked).toMatchObject({ ok: true, repaired: true, nextSession: { stage: 'pick_one' } });
    expect(picked.nextSession.dumpItems).toEqual(['交材料', '给家里回电话']);
    const final = await runW1Turn(deps, W1Engine.selectDumpItem(picked.nextSession, '交材料'), { type: 'resume_in_mode' });
    expect(final).toMatchObject({ ok: true, repaired: true, nextSession: { stage: 'action_card', qaRound: 0 } });
    expect(calls[3].messages[0].content).toContain('周五交材料');
    expect(calls[4].messages.at(-1)?.content).toContain('用户已经明确交代');
  });

  it('模式互切保留历史、脑乱上下文、选定事项及未发送的输入', async () => {
    const original = {
      ...W1Engine.createInitialSession('single_task'),
      qaRound: 2,
      lastUserInput: '途中补充的信息',
      dumpContext: '希望每晚做一点',
      pickedItem: '组织兴趣小组',
      messages: [{ role: 'user', stage: 'task_quick_qa', content: '想长期组织兴趣小组' }] as const,
    };
    const session = { ...original, messages: [...original.messages] };
    const switched = W1Engine.switchModeWithContext(session, 'long_term_goal');
    expect(switched).toMatchObject({
      mode: 'long_term_goal', stage: 'goal_stage_qa', qaRound: 0,
      dumpContext: original.dumpContext, pickedItem: original.pickedItem, lastUserInput: original.lastUserInput,
    });
    expect(switched.messages).toBe(session.messages);
    expect(W1Engine.switchModeWithContext(switched, 'long_term_goal')).toBe(switched);
    const { deps, calls } = createSequenceDeps([skeletonFrame('组织兴趣小组')]);
    const result = await runW1Turn(deps, switched, { type: 'resume_in_mode' });
    expect(result.nextSession.stage).toBe('skeleton_card');
    expect(calls[0].messages[1].content).toBe(original.messages[0].content);
    expect(result.nextSession.messages.filter((message) => message.role === 'user')).toEqual(session.messages);
    const back = W1Engine.switchModeWithContext(result.nextSession, 'single_task');
    expect(back).toMatchObject({ stage: 'task_quick_qa', qaRound: 0, skeletonDraft: null });
    expect(back.messages).toBe(result.nextSession.messages);
  });
});
