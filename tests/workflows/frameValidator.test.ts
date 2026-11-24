import { describe, expect, it } from 'vitest';
import { validateWorkflowFrame } from '../../src/workflows/validators';

describe('frameValidator 4 维质检与边界校验', () => {
  it.each([
    ['截止是哪天，你手上又有什么资料？', '', 'QUESTION_MULTIPLE_QUESTIONS'],
    ['先从哪一块开始？', '拖延是不对的。', 'PREACHY_TONE_FORBIDDEN'],
    ['先从哪一块开始？', '输入已加密保护。', 'FORBIDDEN_SECURITY_CLAIM'],
  ])('拒绝不符合 v0.2 问答契约的动态文本 %s %s', (question, empathy, code) => {
    const result = validateWorkflowFrame({
      frame_type: 'question', empathy_line: empathy,
      question: { text: question, quick_options: ['列两个标题', '找一份模板'] },
    });
    expect(result.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code })]));
  });

  it('区分一题里的备选项、已知期限和未知上手条件', () => {
    const frame = {
      frame_type: 'question', question: {
        text: '手头有哪些现成材料，比如报告还是表格？', quick_options: ['已有数据表', '有一份旧报告'],
      },
    };
    expect(validateWorkflowFrame(frame, { knownQuestionContext: ['周五交材料'] }).ok).toBe(true);
    const deadlineFrame = { ...frame, question: { ...frame.question, text: '材料什么时候交？' } };
    expect(validateWorkflowFrame(deadlineFrame, { knownQuestionContext: ['还没定什么时候交'] }).ok).toBe(true);
    expect(validateWorkflowFrame(deadlineFrame, { knownQuestionContext: ['周五交论文，还需要交材料'] }).ok).toBe(true);
    const clockFrame = { ...frame, question: { ...frame.question, text: '材料几点交？' } };
    expect(validateWorkflowFrame(clockFrame, { knownQuestionContext: ['周五交材料'] }).ok).toBe(true);
  });

  it.each(['没有了', '想不起来', '还有别的事吗', '其他原因', '随便'])('后台收敛或显式 pick_one 均拦截非待办选项 %s', (filler) => {
    const question = { text: '先选哪一件？', quick_options: ['寄出材料', filler] };
    for (const result of [
      validateWorkflowFrame({ frame_type: 'question', question }, { requirePickOneOptions: true }),
      validateWorkflowFrame({ frame_type: 'question', question: { ...question, question_kind: 'pick_one' } }),
    ]) {
      expect(result.errors).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'PICK_ONE_OPTIONS_NOT_ACTIONABLE' }),
      ]));
    }
  });

  it('行动卡与拆细卡各有时长硬边界，范围词不会误杀可验证的微成果', () => {
    const steps = [5, 15].map((est_minutes) => ({ title: '复制模板里的全部 3 个标题', est_minutes }));
    const action = (micro_steps = steps, summary = '现有三标题模板') => ({
      frame_type: 'action_card', action_card: {
        tasks: [{ temp_id: 't1', title: '复制模板', is_primary: true, micro_steps }],
        initial_background_summary: summary,
      },
    });
    expect(validateWorkflowFrame(action(), { mode: 'single_task' }).ok).toBe(true);
    expect(validateWorkflowFrame(action([{ ...steps[0], est_minutes: 1 }, { ...steps[1], est_minutes: 30 }])).errors)
      .toMatchObject([{ code: 'MICRO_STEP_MINUTES_OUT_OF_RANGE' }, { code: 'MICRO_STEP_MINUTES_OUT_OF_RANGE' }]);
    expect(validateWorkflowFrame(action(undefined, '资料已加密存储')).errors)
      .toMatchObject([{ code: 'FORBIDDEN_SECURITY_CLAIM', path: 'action_card.initial_background_summary' }]);
    const split = {
      frame_type: 'split_card', split_card: {
        source_step_id: 'x', replacement_steps: [{ ...steps[0], est_minutes: 2 }, steps[0]],
      },
    };
    expect(validateWorkflowFrame(split).ok).toBe(true);
    expect(validateWorkflowFrame({ ...split, split_card: { ...split.split_card, replacement_steps: steps } }).errors)
      .toMatchObject([{ code: 'MICRO_STEP_MINUTES_OUT_OF_RANGE' }]);
    expect(validateWorkflowFrame({ ...split, background_patch: {
      has_update: true, change_note: '已有模板', merged_summary: '摘要已加密保护',
    } }).errors).toMatchObject([{ code: 'FORBIDDEN_SECURITY_CLAIM', path: 'background_patch.merged_summary' }]);
  });
  it('question 帧严格校验 empathy_line + question.text <= 60 字精确边界', () => {
    const empathy25 = '一二三四五六七八九十一二三四五六七八九十一二三四五';
    const text35 = '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五';
    const text36 = `${text35}六`;

    const pass60 = validateWorkflowFrame({
      frame_type: 'question',
      empathy_line: empathy25,
      question: {
        text: text35,
        quick_options: ['选项一', '选项二'],
      },
    });
    expect(pass60.ok).toBe(true);

    const fail61 = validateWorkflowFrame({
      frame_type: 'question',
      empathy_line: empathy25,
      question: {
        text: text36,
        quick_options: ['选项一', '选项二'],
      },
    });
    expect(fail61.ok).toBe(false);
    if (!fail61.ok) {
      expect(fail61.errors.some((e) => e.code === 'QUESTION_TOO_LONG')).toBe(true);
    }
  });

  it('question 帧严格校验 quick_options 数量 2–4 项且每项 <= 15 字', () => {
    const oneOpt = validateWorkflowFrame({
      frame_type: 'question',
      empathy_line: '',
      question: { text: '先做哪件？', quick_options: ['仅一项'] },
    });
    expect(oneOpt.ok).toBe(false);

    const fiveOpts = validateWorkflowFrame({
      frame_type: 'question',
      empathy_line: '',
      question: { text: '先做哪件？', quick_options: ['一', '二', '三', '四', '五'] },
    });
    expect(fiveOpts.ok).toBe(false);

    const exact15 = validateWorkflowFrame({
      frame_type: 'question',
      empathy_line: '',
      question: {
        text: '先做哪件？',
        quick_options: ['123456789012345', '短选项'],
      },
    });
    expect(exact15.ok).toBe(true);

    const over16 = validateWorkflowFrame({
      frame_type: 'question',
      empathy_line: '',
      question: {
        text: '先做哪件？',
        quick_options: ['1234567890123456', '短选项'],
      },
    });
    expect(over16.ok).toBe(false);
  });

  it('skeleton_card 校验 2–5 阶段、至少 1 个推荐主攻阶段、严禁泄露下层 tasks/micro_steps', () => {
    const oneStage = validateWorkflowFrame({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '测试目标',
        stages: [
          { temp_id: 's1', title: '唯一阶段', done_signal: '完成', recommended_first: true },
        ],
      },
    });
    expect(oneStage.ok).toBe(false);

    const sixStages = validateWorkflowFrame({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '测试目标',
        stages: Array.from({ length: 6 }, (_, i) => ({
          temp_id: `s${i + 1}`,
          title: `阶段${i + 1}`,
          done_signal: '完成',
          recommended_first: i === 0,
        })),
      },
    });
    expect(sixStages.ok).toBe(false);

    const noRecommended = validateWorkflowFrame({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '无推荐阶段',
        stages: [
          { temp_id: 's1', title: '阶段1', done_signal: '完成1', recommended_first: false },
          { temp_id: 's2', title: '阶段2', done_signal: '完成2', recommended_first: false },
        ],
      },
    });
    expect(noRecommended.ok).toBe(false);

    const leaked = validateWorkflowFrame({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '泄露下层',
        stages: [
          {
            temp_id: 's1',
            title: '阶段1',
            done_signal: '完成1',
            recommended_first: true,
            tasks: [{ temp_id: 't1', title: '泄露任务' }],
          },
          { temp_id: 's2', title: '阶段2', done_signal: '完成2', recommended_first: false },
        ],
      },
    });
    expect(leaked.ok).toBe(false);
    if (!leaked.ok) {
      expect(leaked.errors.some((e) => e.code === 'SKELETON_DETAIL_LEAK')).toBe(true);
    }
  });

  it('action_card 校验单任务展开步骤、禁止多任务同时展开、禁止抽象动词与非合规耗时、摘要 <= 300 字', () => {
    const multiExpanded = validateWorkflowFrame({
      frame_type: 'action_card',
      action_card: {
        target_stage_id: 's1',
        tasks: [
          {
            temp_id: 't1',
            title: '任务1',
            is_primary: true,
            micro_steps: [
              { title: '打开文档写下标题', est_minutes: 5 },
              { title: '列出 2 个小节标题', est_minutes: 5 },
            ],
          },
          {
            temp_id: 't2',
            title: '任务2',
            is_primary: false,
            micro_steps: [{ title: '新建表格填写数据', est_minutes: 5 }],
          },
        ],
        initial_background_summary: '目标摘要',
      },
    });
    expect(multiExpanded.ok).toBe(false);
    if (!multiExpanded.ok) {
      expect(multiExpanded.errors.some((e) => e.code === 'NON_PRIMARY_TASK_HAS_STEPS')).toBe(true);
    }

    const bannedStep = validateWorkflowFrame({
      frame_type: 'action_card',
      action_card: {
        target_stage_id: null,
        tasks: [
          {
            temp_id: 't1',
            title: '推进方案',
            is_primary: true,
            micro_steps: [
              { title: '先认真研究一下整体架构', est_minutes: 10 },
              { title: '打开编辑器写下 3 行标题', est_minutes: 5 },
            ],
          },
        ],
        initial_background_summary: '目标摘要',
      },
    });
    expect(bannedStep.ok).toBe(false);
    if (!bannedStep.ok) {
      expect(bannedStep.errors.some((e) => e.code === 'BANNED_ABSTRACT_VERB')).toBe(true);
    }

    const badMinutes = validateWorkflowFrame({
      frame_type: 'action_card',
      action_card: {
        target_stage_id: null,
        tasks: [
          {
            temp_id: 't1',
            title: '推进方案',
            is_primary: true,
            micro_steps: [
              { title: '打开编辑器写下标题', est_minutes: 60 },
              { title: '保存文件到桌面目录', est_minutes: 5 },
            ],
          },
        ],
        initial_background_summary: '目标摘要',
      },
    });
    expect(badMinutes.ok).toBe(false);

    const pass300 = validateWorkflowFrame(
      {
        frame_type: 'action_card',
        action_card: {
          target_stage_id: null,
          tasks: [
            {
              temp_id: 't1',
              title: '推进方案',
              is_primary: true,
              micro_steps: [
                { title: '打开「参考资料」文件夹重命名第 1 份准备提交的 PDF', est_minutes: 5 },
                { title: '复制结论段落到新建笔记并保存', est_minutes: 8 },
              ],
            },
          ],
          initial_background_summary: '字'.repeat(300),
        },
      },
      { mode: 'single_task' },
    );
    expect(pass300.ok).toBe(true);

    const fail301 = validateWorkflowFrame(
      {
        frame_type: 'action_card',
        action_card: {
          target_stage_id: null,
          tasks: [
            {
              temp_id: 't1',
              title: '推进方案',
              is_primary: true,
              micro_steps: [
                { title: '打开文档写下标题', est_minutes: 5 },
                { title: '列出 3 条要点并保存', est_minutes: 5 },
              ],
            },
          ],
          initial_background_summary: '超'.repeat(301),
        },
      },
      { mode: 'single_task' },
    );
    expect(fail301.ok).toBe(false);
    if (!fail301.ok) {
      expect(fail301.errors.some((e) => e.code === 'BACKGROUND_SUMMARY_TOO_LONG')).toBe(true);
    }
  });

  it('校验 expectedFrameTypes、split_card 降维耗时与 background_patch 300 字上限', () => {
    const wrongType = validateWorkflowFrame(
      {
        frame_type: 'question',
        empathy_line: '',
        question: { text: '还要继续问吗？', quick_options: ['继续', '不了'] },
      },
      { expectedFrameTypes: ['skeleton_card'] },
    );
    expect(wrongType.ok).toBe(false);

    const badSplit = validateWorkflowFrame({
      frame_type: 'split_card',
      split_card: {
        source_step_id: 'step-1',
        replacement_steps: [
          { title: '打开文档写下第一句', est_minutes: 3 },
          { title: '思考第二段怎么写', est_minutes: 3 },
        ],
      },
      background_patch: {
        has_update: true,
        change_note: '更新背景',
        merged_summary: '超'.repeat(301),
      },
    });
    expect(badSplit.ok).toBe(false);
    if (!badSplit.ok) {
      expect(badSplit.errors.some((e) => e.code === 'BANNED_ABSTRACT_VERB')).toBe(true);
      expect(badSplit.errors.some((e) => e.code === 'BACKGROUND_SUMMARY_TOO_LONG')).toBe(true);
    }
  });

  it('single_task 严格为 1 个任务，拦截 0/2 个主任务及无效时长', () => {
    const singleTask = validateWorkflowFrame(
      {
        frame_type: 'action_card',
        action_card: {
          target_stage_id: null,
          tasks: [
            {
              temp_id: 't1',
              title: '合规单任务展开行动卡',
              is_primary: true,
              micro_steps: [
                { title: '打开文档写出核心标题', est_minutes: 5 },
                { title: '补充两条关键数据并保存', est_minutes: 5 },
              ],
            },
          ],
          initial_background_summary: `   ${'字'.repeat(300)}   `,
        },
      },
      { mode: 'single_task' },
    );
    expect(singleTask.ok).toBe(true);
    if (singleTask.ok && singleTask.frame.frame_type === 'action_card') {
      expect(singleTask.frame.action_card.initial_background_summary).toHaveLength(300);
    }

    const twoTasks = validateWorkflowFrame(
      {
        frame_type: 'action_card',
        action_card: {
          target_stage_id: null,
          tasks: [
            {
              temp_id: 't1',
              title: '任务1',
              is_primary: true,
              micro_steps: [
                { title: '打开文档写出核心标题', est_minutes: 5 },
                { title: '补充两条关键数据并保存', est_minutes: 5 },
              ],
            },
            { temp_id: 't2', title: '任务2', is_primary: false, micro_steps: [] },
          ],
          initial_background_summary: '摘要',
        },
      },
      { mode: 'single_task' },
    );
    expect(twoTasks.ok).toBe(false);
    if (!twoTasks.ok) {
      expect(twoTasks.errors.some((e) => e.code === 'ACTION_TASKS_COUNT_OUT_OF_RANGE')).toBe(true);
    }

    const sixTasks = validateWorkflowFrame(
      {
        frame_type: 'action_card',
        action_card: {
          target_stage_id: null,
          tasks: Array.from({ length: 6 }, (_, i) => ({
            temp_id: `t${i + 1}`,
            title: `任务${i + 1}`,
            is_primary: i === 0,
            micro_steps:
              i === 0
                ? [
                    { title: '打开编辑框新建文档', est_minutes: 5 },
                    { title: '写下两行要点', est_minutes: 5 },
                  ]
                : [],
          })),
          initial_background_summary: '摘要',
        },
      },
      { mode: 'single_task' },
    );
    expect(sixTasks.ok).toBe(false);
    if (!sixTasks.ok) {
      expect(sixTasks.errors.some((e) => e.code === 'ACTION_TASKS_COUNT_OUT_OF_RANGE')).toBe(true);
    }

    const zeroPrimary = validateWorkflowFrame({
      frame_type: 'action_card',
      action_card: {
        target_stage_id: null,
        tasks: [{ temp_id: 't1', title: '任务1', is_primary: false, micro_steps: [] }],
        initial_background_summary: '摘要',
      },
    });
    expect(zeroPrimary.ok).toBe(false);
    if (!zeroPrimary.ok) {
      expect(zeroPrimary.errors.some((e) => e.code === 'ACTION_PRIMARY_TASK_COUNT_INVALID')).toBe(true);
    }

    const twoPrimary = validateWorkflowFrame({
      frame_type: 'action_card',
      action_card: {
        target_stage_id: null,
        tasks: [
          {
            temp_id: 't1',
            title: '任务1',
            is_primary: true,
            micro_steps: [
              { title: '打开文档写出标题', est_minutes: 5 },
              { title: '列出两条要点', est_minutes: 5 },
            ],
          },
          { temp_id: 't2', title: '任务2', is_primary: true, micro_steps: [] },
        ],
        initial_background_summary: '摘要',
      },
    });
    expect(twoPrimary.ok).toBe(false);
    if (!twoPrimary.ok) {
      expect(twoPrimary.errors.some((e) => e.code === 'ACTION_PRIMARY_TASK_COUNT_INVALID')).toBe(true);
    }

    const badMinutesZeroOrDecimal = validateWorkflowFrame({
      frame_type: 'action_card',
      action_card: {
        target_stage_id: null,
        tasks: [
          {
            temp_id: 't1',
            title: '任务1',
            is_primary: true,
            micro_steps: [
              { title: '打开文档写出标题', est_minutes: 0 },
              { title: '补充两行正文并保存', est_minutes: 1.5 },
            ],
          },
        ],
        initial_background_summary: '摘要',
      },
    });
    expect(badMinutesZeroOrDecimal.ok).toBe(false);
    if (!badMinutesZeroOrDecimal.ok) {
      expect(
        badMinutesZeroOrDecimal.errors.filter((e) => e.code === 'MICRO_STEP_MINUTES_OUT_OF_RANGE'),
      ).toHaveLength(2);
    }
  });

  it('校验 quick_options 去重、skeleton_card 顶层防泄露与路径去重、唯一 recommended_first、temp_id 唯一性及 background_patch change_note 非空', () => {
    const dupOptions = validateWorkflowFrame({
      frame_type: 'question',
      empathy_line: '',
      question: {
        text: '先做哪件？',
        quick_options: ['完全一样', ' 完全一样 '],
      },
    });
    expect(dupOptions.ok).toBe(false);
    if (!dupOptions.ok) {
      expect(dupOptions.errors.some((e) => e.code === 'QUICK_OPTIONS_DUPLICATE')).toBe(true);
    }

    const topLevelLeak = validateWorkflowFrame({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '目标',
        stages: [
          { temp_id: 's1', title: '阶段1', done_signal: '完成1', recommended_first: true },
          { temp_id: 's2', title: '阶段2', done_signal: '完成2', recommended_first: false },
        ],
      },
      tasks: [{ temp_id: 't1', title: '偷渡任务' }],
    });
    expect(topLevelLeak.ok).toBe(false);
    if (!topLevelLeak.ok) {
      expect(topLevelLeak.errors.some((e) => e.code === 'SKELETON_DETAIL_LEAK')).toBe(true);
      expect(topLevelLeak.errors.some((e) => e.code === 'ZOD_UNRECOGNIZED_KEYS')).toBe(false);
    }

    const stageLevelLeak = validateWorkflowFrame({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '目标',
        stages: [
          {
            temp_id: 's1',
            title: '阶段1',
            done_signal: '完成1',
            recommended_first: true,
            tasks: [],
          },
          { temp_id: 's2', title: '阶段2', done_signal: '完成2', recommended_first: false },
        ],
      },
    });
    expect(stageLevelLeak.ok).toBe(false);
    if (!stageLevelLeak.ok) {
      expect(stageLevelLeak.errors.filter((e) => e.code === 'SKELETON_DETAIL_LEAK')).toHaveLength(1);
      expect(stageLevelLeak.errors.some((e) => e.code === 'ZOD_UNRECOGNIZED_KEYS')).toBe(false);
    }

    const multipleRecommended = validateWorkflowFrame({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '双主攻阶段违规',
        stages: [
          { temp_id: 's1', title: '阶段1', done_signal: '完成1', recommended_first: true },
          { temp_id: 's2', title: '阶段2', done_signal: '完成2', recommended_first: true },
        ],
      },
    });
    expect(multipleRecommended.ok).toBe(false);
    if (!multipleRecommended.ok) {
      expect(
        multipleRecommended.errors.some((e) => e.code === 'SKELETON_MULTIPLE_RECOMMENDED_FIRST'),
      ).toBe(true);
    }

    const duplicateStageId = validateWorkflowFrame({
      frame_type: 'skeleton_card',
      skeleton_card: {
        goal_title: '重复阶段ID',
        stages: [
          { temp_id: 's1', title: '阶段1', done_signal: '完成1', recommended_first: true },
          { temp_id: 's1', title: '阶段2', done_signal: '完成2', recommended_first: false },
        ],
      },
    });
    expect(duplicateStageId.ok).toBe(false);
    if (!duplicateStageId.ok) {
      expect(duplicateStageId.errors.some((e) => e.code === 'SKELETON_STAGE_ID_DUPLICATE')).toBe(true);
    }

    const duplicateTaskId = validateWorkflowFrame({
      frame_type: 'action_card',
      action_card: {
        target_stage_id: 's1',
        tasks: [
          {
            temp_id: 't1',
            title: '任务1',
            is_primary: true,
            micro_steps: [
              { title: '打开文档写出标题', est_minutes: 5 },
              { title: '补充两行要点并保存', est_minutes: 5 },
            ],
          },
          { temp_id: 't1', title: '任务2', is_primary: false, micro_steps: [] },
        ],
        initial_background_summary: '摘要',
      },
    });
    expect(duplicateTaskId.ok).toBe(false);
    if (!duplicateTaskId.ok) {
      expect(duplicateTaskId.errors.some((e) => e.code === 'ACTION_TASK_ID_DUPLICATE')).toBe(true);
    }

    const emptyChangeNote = validateWorkflowFrame({
      frame_type: 'question',
      empathy_line: '',
      question: { text: '先从哪块开始？', quick_options: ['选项一', '选项二'] },
      background_patch: {
        has_update: true,
        change_note: '   ',
        merged_summary: '已有更新后的摘要',
      },
    });
    expect(emptyChangeNote.ok).toBe(false);
    if (!emptyChangeNote.ok) {
      expect(
        emptyChangeNote.errors.some((e) => e.code === 'BACKGROUND_PATCH_CHANGE_NOTE_EMPTY'),
      ).toBe(true);
    }

    // 复合双问、多句承接、说教话术与 30 分钟超时长步骤均被拦截
    const multiQuestion = validateWorkflowFrame({
      frame_type: 'question',
      empathy_line: '',
      question: { text: '何时交？你手上有什么？', quick_options: ['周五', '下周一'] },
    });
    expect(multiQuestion.ok).toBe(false);
    if (!multiQuestion.ok) {
      expect(multiQuestion.errors.some((e) => e.code === 'QUESTION_MULTIPLE_QUESTIONS')).toBe(true);
    }

    const multiEmpathy = validateWorkflowFrame({
      frame_type: 'question',
      empathy_line: '第一句铺垫。第二句继续说教。',
      question: { text: '先做哪件？', quick_options: ['选项一', '选项二'] },
    });
    expect(multiEmpathy.ok).toBe(false);
    if (!multiEmpathy.ok) {
      expect(multiEmpathy.errors.some((e) => e.code === 'EMPATHY_TOO_MANY_SENTENCES')).toBe(true);
    }

    const step30Min = validateWorkflowFrame({
      frame_type: 'action_card',
      action_card: {
        target_stage_id: null,
        tasks: [
          {
            temp_id: 't1',
            title: '推进方案',
            is_primary: true,
            micro_steps: [
              { title: '打开编辑器写下标题', est_minutes: 30 },
              { title: '保存文件到桌面目录', est_minutes: 5 },
            ],
          },
        ],
        initial_background_summary: '目标摘要',
      },
    });
    expect(step30Min.ok).toBe(false);
    if (!step30Min.ok) {
      expect(step30Min.errors.some((e) => e.code === 'MICRO_STEP_MINUTES_OUT_OF_RANGE')).toBe(true);
    }
  });
});
