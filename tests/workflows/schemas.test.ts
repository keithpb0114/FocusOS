import { describe, expect, it } from 'vitest';
import {
  ActionCardFrameSchema,
  BackgroundPatchSchema,
  DiffCardFrameSchema,
  QuestionFrameSchema,
  SkeletonCardFrameSchema,
  SplitCardFrameSchema,
  W1OutputFrameSchema,
  WorkflowFrameSchema,
} from '../../src/workflows/schemas';

describe('Zod 4.6.7 Workflow Frame Schemas', () => {
  it('正确解析合法的 question / skeleton_card / action_card 帧', () => {
    const qRes = QuestionFrameSchema.safeParse({
      frame_type: 'question',
      empathy_line: null,
      question: {
        text: '这周最急着交出哪一版？',
        quick_options: ['先出目录', '还没想好，你帮我定个默认'],
      },
    });
    expect(qRes.success).toBe(true);
    if (qRes.success) {
      expect(qRes.data.empathy_line).toBe('');
      expect(qRes.data.question.allow_skip_to_draft).toBe(true);
    }

    const sRes = SkeletonCardFrameSchema.safeParse({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '完成课程论文初稿',
        stages: [
          {
            temp_id: 's1',
            title: '搭出提纲',
            done_signal: '写完三级标题',
            recommended_first: true,
          },
          {
            temp_id: 's2',
            title: '写出正文',
            done_signal: '填满各节文字',
            recommended_first: false,
          },
        ],
      },
    });
    expect(sRes.success).toBe(true);

    const aRes = ActionCardFrameSchema.safeParse({
      frame_type: 'action_card',
      action_card: {
        target_stage_id: '',
        tasks: [
          {
            temp_id: 't1',
            title: '新建论文大纲文档',
            is_primary: true,
            micro_steps: [
              { title: '打开编辑器新建空白文档', est_minutes: 5 },
              { title: '写下 3 个一级标题并保存', est_minutes: 5 },
            ],
          },
          {
            temp_id: 't2',
            title: '后续整理参考文献',
            is_primary: false,
          },
        ],
        initial_background_summary: '先低压力搭出论文结构。',
      },
    });
    expect(aRes.success).toBe(true);
    if (aRes.success) {
      expect(aRes.data.action_card.target_stage_id).toBeNull();
      expect(aRes.data.action_card.tasks[1].micro_steps).toEqual([]);
    }
  });

  it('skeleton_card 使用 z.strictObject 拒绝泄露下层 tasks 或 micro_steps 字段并返回 issues', () => {
    const leakedStage = SkeletonCardFrameSchema.safeParse({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '泄露下层细节',
        stages: [
          {
            temp_id: 's1',
            title: '阶段1',
            done_signal: '完成1',
            recommended_first: true,
            tasks: [{ temp_id: 't1', title: '不该出现的任务' }],
          },
          {
            temp_id: 's2',
            title: '阶段2',
            done_signal: '完成2',
            recommended_first: false,
          },
        ],
      },
    });
    expect(leakedStage.success).toBe(false);
    if (!leakedStage.success) {
      expect(leakedStage.error.issues.length).toBeGreaterThan(0);
      expect(leakedStage.error.issues[0].code).toBe('unrecognized_keys');
    }

    const leakedCard = SkeletonCardFrameSchema.safeParse({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '泄露到骨架根',
        stages: [
          { temp_id: 's1', title: '阶段1', done_signal: '完成1', recommended_first: true },
          { temp_id: 's2', title: '阶段2', done_signal: '完成2', recommended_first: false },
        ],
        micro_steps: [],
      },
    });
    expect(leakedCard.success).toBe(false);

    const leakedTopLevel = SkeletonCardFrameSchema.safeParse({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '泄露到顶层同级',
        stages: [
          { temp_id: 's1', title: '阶段1', done_signal: '完成1', recommended_first: true },
          { temp_id: 's2', title: '阶段2', done_signal: '完成2', recommended_first: false },
        ],
      },
      tasks: [{ temp_id: 't1', title: '偷渡任务' }],
    });
    expect(leakedTopLevel.success).toBe(false);
  });

  it('对各帧文本字段执行 .trim() 归一化，消除前后空白污染', () => {
    const qRes = QuestionFrameSchema.parse({
      frame_type: 'question',
      empathy_line: '   先稳一下。   ',
      question: {
        text: '   先做哪一段？   ',
        quick_options: ['  第一段  ', '  第二段  '],
      },
    });
    expect(qRes.empathy_line).toBe('先稳一下。');
    expect(qRes.question.text).toBe('先做哪一段？');
    expect(qRes.question.quick_options).toEqual(['第一段', '第二段']);

    const sRes = SkeletonCardFrameSchema.parse({
      frame_type: 'skeleton_card',
      empathy_line: '   ',
      skeleton_card: {
        goal_title: '  完成论文  ',
        stages: [
          { temp_id: ' s1 ', title: ' 搭框架 ', done_signal: ' 写完目录 ', recommended_first: true },
          { temp_id: ' s2 ', title: ' 填正文 ', done_signal: ' 写完三章 ', recommended_first: false },
        ],
      },
    });
    expect(sRes.empathy_line).toBe('');
    expect(sRes.skeleton_card.goal_title).toBe('完成论文');
    expect(sRes.skeleton_card.stages[0].temp_id).toBe('s1');
    expect(sRes.skeleton_card.stages[0].title).toBe('搭框架');
    expect(sRes.skeleton_card.stages[0].done_signal).toBe('写完目录');

    const aRes = ActionCardFrameSchema.parse({
      frame_type: 'action_card',
      action_card: {
        target_stage_id: '  s1  ',
        tasks: [
          {
            temp_id: ' t1 ',
            title: '  写提纲  ',
            is_primary: true,
            micro_steps: [{ title: '  打开文档写 3 行标题  ', est_minutes: 5 }],
          },
        ],
        initial_background_summary: `   ${'字'.repeat(300)}   `,
      },
      background_patch: {
        has_update: true,
        change_note: '  补充节点  ',
        merged_summary: '  周五前完成  ',
      },
    });
    expect(aRes.action_card.target_stage_id).toBe('s1');
    expect(aRes.action_card.tasks[0].temp_id).toBe('t1');
    expect(aRes.action_card.tasks[0].title).toBe('写提纲');
    expect(aRes.action_card.tasks[0].micro_steps[0].title).toBe('打开文档写 3 行标题');
    expect(aRes.action_card.initial_background_summary).toHaveLength(300);
    expect(aRes.background_patch?.change_note).toBe('补充节点');
    expect(aRes.background_patch?.merged_summary).toBe('周五前完成');

    const splitRes = SplitCardFrameSchema.parse({
      frame_type: 'split_card',
      split_card: {
        source_step_id: ' step-1 ',
        replacement_steps: [{ title: '  打开空白页  ', est_minutes: 2 }],
      },
    });
    expect(splitRes.split_card.source_step_id).toBe('step-1');
    expect(splitRes.split_card.replacement_steps[0].title).toBe('打开空白页');
  });

  it('完整解析预留的 split_card / diff_card / background_patch 并通过联合 Schema 分发', () => {
    const splitRes = SplitCardFrameSchema.safeParse({
      frame_type: 'split_card',
      split_card: {
        source_step_id: 'step-1',
        replacement_steps: [
          { title: '打开文件定位第 1 段', est_minutes: 2 },
          { title: '写下 3 行粗糙草稿', est_minutes: 3 },
        ],
      },
    });
    expect(splitRes.success).toBe(true);

    const diffRes = DiffCardFrameSchema.safeParse({
      frame_type: 'diff_card',
      diff_card: {
        summary: '将初稿截止提前至本周五并拆分任务',
        operations: [
          {
            op: 'update',
            entity_type: 'goal',
            target_id: 'g1',
            payload: { title: '新版目标标题', priority: 1 },
          },
        ],
        affected_schedule_task_ids: ['t1'],
      },
      background_patch: {
        has_update: true,
        change_note: '截止日提前至周五',
        merged_summary: '用户需要在本周五前完成初稿，每天晚上有 1 小时。',
      },
    });
    expect(diffRes.success).toBe(true);

    const patchRes = BackgroundPatchSchema.safeParse({
      has_update: false,
      change_note: '',
      merged_summary: '暂无更新',
    });
    expect(patchRes.success).toBe(true);

    expect(WorkflowFrameSchema.safeParse(diffRes.data).success).toBe(true);
    expect(W1OutputFrameSchema.safeParse(diffRes.data).success).toBe(false);

    const badUnion = WorkflowFrameSchema.safeParse({ frame_type: 'unknown_card' });
    expect(badUnion.success).toBe(false);
    if (!badUnion.success) {
      expect(badUnion.error.issues.length).toBeGreaterThan(0);
    }
  });
});
