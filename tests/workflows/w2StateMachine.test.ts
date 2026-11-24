import { describe, expect, it } from 'vitest';
import type { HttpAdapter } from '../../src/adapters';
import type { ChatMessage } from '../../src/workflows/prompts';
import {
  runW2Turn,
  W2_BLOCKER_OPTIONS,
  W2Engine,
  type W2ExpansionContext,
  type W2SplitContext,
} from '../../src/workflows/w2';

function scriptedClient(frames: readonly unknown[], isDisclosureAccepted = () => true) {
  const calls: ChatMessage[][] = [];
  const http: HttpAdapter = {
    async postJson<TReq, TRes>(_url: string, body: TReq): Promise<TRes> {
      const response = frames[calls.length];
      calls.push((body as { messages: ChatMessage[] }).messages);
      return { choices: [{ message: { content: JSON.stringify(response) } }] } as TRes;
    },
  };
  return { deps: { http, getApiKey: () => 'sk-test-only', isDisclosureAccepted }, calls };
}

const splitContext: W2SplitContext = {
  type: 'split_step', sourceStep: { id: 'step-1', title: '写出一节说明', est_minutes: 10, stuck_count: 0 },
  taskTitle: '写说明', goalTitle: '发布工具指南', backgroundSummary: '已有截图和空白草稿',
  siblingSteps: [{ title: '截图首页', status: 'completed' }],
};

const stageContext: W2ExpansionContext = {
  type: 'expand_node', targetType: 'stage', targetId: 'stage-2', title: '起草安装说明',
  goalTitle: '发布工具指南', backgroundSummary: '已有截图和空白草稿', doneSignal: '存好可审阅的初稿',
  siblingProgress: [{ title: '准备材料', status: 'completed', completedTasks: ['截图首页'] }],
};

const stageQuestion = {
  frame_type: 'question',
  question: { text: '已有可安装的版本吗？', quick_options: ['已经可用', '先写草稿'], question_kind: 'clarify' },
};

const splitSteps = [
  { title: '打开记事本并写下两个粗略标题', est_minutes: 2 },
  { title: '复制已有截图标题到草稿', est_minutes: 5 },
];

function splitFrame(source_step_id = 'step-1', replacement_steps = splitSteps) {
  return { frame_type: 'split_card', split_card: { source_step_id, replacement_steps } };
}

function expansionFrame(target_stage_id: string | null = null) {
  return {
    frame_type: 'action_card',
    action_card: {
      target_stage_id, initial_background_summary: '使用现有截图开始',
      tasks: [
        {
          temp_id: 't1', title: '起草安装说明', is_primary: true,
          micro_steps: [
            { title: '新建说明文档并写下三个标题', est_minutes: 5 },
            { title: '复制现有截图到文档', est_minutes: 8 },
          ],
        },
        ...(target_stage_id ? [{ temp_id: 't2', title: '核对安装说明', is_primary: false, micro_steps: [] }] : []),
      ],
    },
  };
}

describe('W2 工作流', () => {
  it('首次卡住 0 问，一次请求返回当前步骤的拆细确认卡', async () => {
    const { deps, calls } = scriptedClient([splitFrame()]);
    const session = W2Engine.start(splitContext);
    expect(session.stage).toBe('generating');
    const outcome = await runW2Turn(deps, session);
    expect(outcome).toMatchObject({
      ok: true, attempts: 1,
      nextSession: { stage: 'split_confirm_card', card: splitFrame().split_card, backgroundPatch: null },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0][0].content).toContain('0 问');
    expect(JSON.parse(calls[0][1].content)).toMatchObject({
      sourceStep: { id: 'step-1' }, backgroundSummary: splitContext.backgroundSummary,
      siblingSteps: [{ title: '截图首页', status: 'completed' }],
    });
  });

  it('再次卡住先本地诊断，重试保留卡点与新约束，成功后显示摘要补丁', async () => {
    let disclosureAccepted = false;
    const background_patch = { has_update: true, change_note: '模板周四到', merged_summary: '现有截图，模板周四才能获取' };
    const { deps, calls } = scriptedClient([{ ...splitFrame(), background_patch }], () => disclosureAccepted);
    const original = W2Engine.start({ ...splitContext, sourceStep: { ...splitContext.sourceStep, stuck_count: 1 } });
    expect(original.stage).toBe('diagnosing_blocker');
    expect(W2_BLOCKER_OPTIONS.map(({ kind }) => kind)).toEqual([
      'missing_material', 'unclear_standard', 'emotional_resistance', 'other',
    ]);
    expect(await runW2Turn(deps, original)).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    expect(calls).toHaveLength(0);

    const chosen = W2Engine.provideBlocker(original, 'missing_material', '  模板周四才能获取  ');
    const offline = await runW2Turn(deps, chosen);
    expect(offline).toMatchObject({ ok: false, error: { code: 'DISCLOSURE_REQUIRED' } });
    expect(offline.nextSession).toBe(chosen);
    expect(calls).toHaveLength(0);
    disclosureAccepted = true;
    const repaired = await runW2Turn(deps, offline.nextSession);
    expect(repaired).toMatchObject({
      ok: true, attempts: 1, nextSession: { stage: 'split_confirm_card', backgroundPatch: background_patch },
    });
    expect(calls[0][0].content).toContain('占位项替代');
    expect(JSON.parse(calls[0][1].content).blocker).toEqual({ kind: 'missing_material', details: '模板周四才能获取' });
  });

  it('禁止错拆其他步骤，卡片内空间不足时强制只生成两个替换项', async () => {
    const invalid = splitFrame('other-step', [...splitSteps, { title: '保存草稿到本地', est_minutes: 3 }]);
    const { deps, calls } = scriptedClient([invalid, splitFrame()]);
    const result = await runW2Turn(deps, W2Engine.start({ ...splitContext, maxReplacementSteps: 2 }));
    expect(result).toMatchObject({ ok: true, repaired: true, attempts: 2 });
    expect(calls[1].at(-1)?.content).toContain('source_step_id 必须为 "step-1"');
    expect(calls[1].at(-1)?.content).toContain('必须恰好 2 条');
  });

  it('待拆任务使用背景与兄弟进度直接出卡，拒绝追问帧', async () => {
    const { deps, calls } = scriptedClient([stageQuestion, expansionFrame()]);
    const context: W2ExpansionContext = {
      ...stageContext, targetType: 'task', targetId: 'task-2',
      siblingProgress: [{ title: '收集截图', status: 'completed' }],
    };
    const result = await runW2Turn(deps, W2Engine.start(context));
    expect(result).toMatchObject({ ok: true, repaired: true, nextSession: { stage: 'expansion_confirm_card' } });
    expect(calls[0][0].content).toContain('直接 0 问');
    expect(JSON.parse(calls[0][1].content)).toMatchObject({
      targetId: 'task-2', backgroundSummary: context.backgroundSummary, siblingProgress: context.siblingProgress,
    });
  });

  it.each([undefined, '先按已有草稿推进'])('未拆阶段只容许一次澄清，答案或跳过后必须出卡 (%s)', async (answer) => {
    const { deps, calls } = scriptedClient([stageQuestion, stageQuestion, expansionFrame(stageContext.targetId)]);
    const asked = await runW2Turn(deps, W2Engine.start(stageContext));
    expect(asked).toMatchObject({ ok: true, nextSession: { stage: 'clarifying_expansion' } });
    const result = await runW2Turn(deps, W2Engine.answerExpansion(asked.nextSession, answer));
    expect(result).toMatchObject({
      ok: true, repaired: true, nextSession: {
        stage: 'expansion_confirm_card', card: { target_stage_id: stageContext.targetId },
      },
    });
    expect(JSON.parse(calls[1][1].content)).toMatchObject({
      expansionAnswer: answer ?? '', doneSignal: stageContext.doneSignal, siblingProgress: stageContext.siblingProgress,
    });
  });
});
