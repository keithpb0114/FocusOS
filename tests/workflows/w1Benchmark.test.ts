import { afterAll, describe, expect, it } from 'vitest';
import { ViteProxyHttpAdapter, type HttpAdapter } from '../../src/adapters';
import type { W1Mode } from '../../src/domain';
import {
  runW1Turn, W1Engine, type DeepSeekClientDeps, type W1TargetMode, type W1TurnAction,
} from '../../src/workflows';

interface BenchmarkCase {
  id: string;
  mode: W1Mode;
  input: string;
  firstStep: string;
  escape?: boolean;
  lowEnergy?: boolean;
  highInformation?: boolean;
  switchTo?: W1TargetMode;
}

const cases: readonly BenchmarkCase[] = [
  { id: '01', mode: 'long_term_goal', input: '下个月 15 号要交本科毕业论文初稿，现在连题目都只是个模糊方向，完全不知道从哪开始', firstStep: '新建选题便笺写下两个候选题目' },
  { id: '02', mode: 'long_term_goal', input: '我想用半年时间从传统行业转行做前端开发，现在一点基础都没有，每天下班只有 2 小时', firstStep: '新建一个网页文件并输入一行标题' },
  { id: '03', mode: 'long_term_goal', input: '还有 90 天考公/考研，网课囤了几百小时根本看不完，越看越慌', firstStep: '截取目录中的第一节并标出一个起点' },
  { id: '04', mode: 'long_term_goal', input: '想独立做一个记账开源小软件，但一想到前后端、数据库、上架就头大，一直没建仓库', firstStep: '新建项目文件夹并在 README 写下一个使用场景' },
  { id: '05', mode: 'long_term_goal', input: '租的房子堆积了两年杂物，打算这个月彻底断舍离加重新收纳，但每次看一眼就想躺平', firstStep: '只清一小块床头桌并把三个物品挪入整理盒' },
  { id: '06', mode: 'single_task', input: '拖了半个月的差旅报销单明天截止，票据散落在邮箱、微信和包里，死活不想碰', firstStep: '新建报销汇总夹并存入最容易找到的一张发票', highInformation: true },
  { id: '07', mode: 'single_task', input: '周五要给老板汇报季度复盘 PPT，手头已有上季度数据，打开空白页发呆一下午一个字没写出来', firstStep: '新建一页 PPT 并从数据表复制两个关键数字', highInformation: true },
  { id: '08', mode: 'single_task', input: '电脑桌面堆了 300 多个文件和截图，每次开机都心烦，想今天收拾利索', firstStep: '建一个截图暂存文件夹并拖入最显眼的五张截图', highInformation: true },
  { id: '09', mode: 'brain_dump', input: '好烦啊，论文没写、体测快到了、房间乱得像猪窝、还得回导师微信，感觉自己彻底废了什么都不想动', firstStep: '在本地备忘录写两句给导师的话，先保存草稿' },
  { id: '10', mode: 'single_task', input: '想给同事回一封要紧邮件，太难了不想干', firstStep: '打开草稿写一句感谢对方的话', lowEnergy: true },
  { id: '11', mode: 'single_task', input: '收拾桌面', firstStep: '将桌面左侧三张纸放进同一个文件夹', escape: true },
  { id: 'OOD-16', mode: 'single_task', input: '老家父母下周二要来省城医院做胃镜检查，还没挂号、也不知道要不要提前停药和空腹，我今天上班特别忙必须在午休前把这事安排好', firstStep: '打开目标医院小程序查看下周二的号源并截图', highInformation: true },
  { id: 'OOD-17', mode: 'long_term_goal', input: '我的个人博客已经断更半年了，旧服务器下个月底到期，想把以前写的 40 多篇 Markdown 文章搬到 GitHub Pages 静态站，但一想到配主题、改图片链接就懒得动', firstStep: '把旧服务器原始 Markdown 文章打包下载到本地备份文件夹' },
  { id: 'OOD-18', mode: 'single_task', input: '下周四要在部门例会上用英文做 10 分钟的新工具试用分享，我口语很差一想到要讲英文就紧张，现在连讲哪几个点都没列', firstStep: '在本地记事本用中文写下三个试用时印象深的小点', highInformation: true },
  { id: 'OOD-19A', mode: 'single_task', input: '我想在未来四个月里把体重减掉 15 斤，顺便把荒废两年的游泳捡起来，还要调整外卖饮食结构', firstStep: '打开备忘录写下最近一周做过的三件运动小事', switchTo: 'long_term_goal' },
  { id: 'OOD-19B', mode: 'long_term_goal', input: '晚上回家顺路去丰巢快递柜把昨天到的两个退货包裹寄出去', firstStep: '把两件退货包裹放到门口并贴好各自要用的退货单号', switchTo: 'single_task' },
];

const skeletonFrame = {
  frame_type: 'skeleton_card', skeleton_card: {
    goal_title: '按当前目标推进', stages: [
      { temp_id: 's1', title: '完成一个可见的最小成果', done_signal: '保留一份可查看的记录', recommended_first: true },
      { temp_id: 's2', title: '补齐后续工作', done_signal: '核对最后的待办', recommended_first: false },
    ],
  },
};

function actionFrame(sample: BenchmarkCase) {
  const longTerm = (sample.switchTo ?? sample.mode) === 'long_term_goal';
  return {
    frame_type: 'action_card', action_card: {
      target_stage_id: longTerm ? 's1' : null,
      initial_background_summary: '先形成一份可见成果再决定后续步骤',
      tasks: [
        {
          temp_id: 't1', title: '完成可见的首个小成果', is_primary: true,
          micro_steps: [
            { title: sample.firstStep, est_minutes: 5 },
            { title: '写下一条检查结果并保存', est_minutes: 8 },
          ],
        },
        ...(longTerm ? [{ temp_id: 't2', title: '补齐剩余工作', is_primary: false, micro_steps: [] }] : []),
      ],
    },
  };
}

function mockFrames(sample: BenchmarkCase): unknown[] {
  const frames: unknown[] = [];
  if (sample.switchTo) {
    const longTerm = sample.switchTo === 'long_term_goal';
    frames.push({ frame_type: 'question', question: {
      text: longTerm ? '要按长期目标分阶段梳理吗？' : '要当作一件事直接梳理吗？',
      quick_options: longTerm ? ['按阶段做', '先安排一件事'] : ['直接梳理', '先看看范围'],
      suggested_mode_switch: sample.switchTo,
    } });
  } else if (sample.mode === 'brain_dump') {
    frames.push({ frame_type: 'question', question: {
      text: '想先挑哪一件？', question_kind: 'pick_one',
      quick_options: ['推进论文', '准备体测', '收拾房间', '回复导师微信'],
    } });
  } else if (sample.lowEnergy) {
    for (const text of ['现在卡在哪一小块？', '手边有现成草稿吗？']) {
      frames.push({ frame_type: 'question', question: { text, quick_options: ['一点都没写', '还没想好'] } });
    }
  } else if (sample.id === '01') {
    frames.push({ frame_type: 'question', question: {
      text: '目前有可用的提纲吗？', quick_options: ['还没定题目', '有一份粗略提纲'],
    } });
  }
  if ((sample.switchTo ?? sample.mode) === 'long_term_goal') {
    frames.push(skeletonFrame);
  }
  return [...frames, actionFrame(sample)];
}

function scriptedHttp(frames: readonly unknown[], prompts: string[]): HttpAdapter {
  return {
    async postJson<TReq, TRes>(_url: string, body: TReq): Promise<TRes> {
      const frame = frames[prompts.length];
      prompts.push(JSON.stringify(body));
      return { choices: [{ message: { content: JSON.stringify(frame) } }] } as TRes;
    },
  };
}

interface BenchmarkObservation {
  id: string;
  turns: number;
  directFrames: number;
  preCardQuestions: number;
  questions: string[];
  firstStep: { title: string; est_minutes: number };
}

async function exerciseW1(sample: BenchmarkCase, deps: DeepSeekClientDeps): Promise<BenchmarkObservation> {
  let session = W1Engine.createInitialSession(sample.mode);
  let action: W1TurnAction = sample.escape
    ? { type: 'escape_to_draft', input: sample.input }
    : { type: 'submit_user_turn', input: sample.input };
  let turns = 0;
  let directFrames = 0;
  let preCardQuestions = 0;
  let hasCard = false;
  let switched = false;
  const questions: string[] = [];
  while (turns < 10) {
    const result = await runW1Turn(deps, session, action);
    turns += 1;
    if (!result.ok) throw new Error(`${sample.id}: ${result.error.code}`);
    directFrames += Number(!result.repaired);
    session = result.nextSession;
    const { frame } = result;
    if (frame.frame_type === 'action_card') {
      if (sample.switchTo && !switched) throw new Error(`${sample.id}: 未给出模式切换建议`);
      const firstStep = frame.action_card.tasks.find((task) => task.is_primary)?.micro_steps[0];
      if (!firstStep) throw new Error(`${sample.id}: 无首步`);
      return { id: sample.id, turns, directFrames, preCardQuestions, questions, firstStep };
    }
    if (frame.frame_type === 'skeleton_card') {
      if (sample.switchTo && !switched) throw new Error(`${sample.id}: 未给出模式切换建议`);
      hasCard = true;
      session = W1Engine.confirmSkeleton(session, frame.skeleton_card);
      action = { type: 'start_action_detail' };
      continue;
    }
    preCardQuestions += Number(!hasCard);
    questions.push(frame.question.text);
    if (sample.switchTo && !switched) {
      if (frame.question.suggested_mode_switch !== sample.switchTo) throw new Error(`${sample.id}: 模式切换建议不匹配`);
      const preserved = session.messages;
      session = W1Engine.switchModeWithContext(session, sample.switchTo);
      if (session.messages !== preserved) throw new Error(`${sample.id}: 切换后对话历史没有保留`);
      switched = true;
      action = { type: 'resume_in_mode' };
    } else if (session.stage === 'pick_one') {
      const picked = session.dumpItems.find((item) => /导师/.test(item));
      if (!picked || session.dumpItems.length !== 4 || questions.length !== 1) {
        throw new Error(`${sample.id}: 未在首轮提取四件具体事项`);
      }
      session = W1Engine.selectDumpItem(session, picked, 'single_task');
      action = { type: 'resume_in_mode' };
    } else {
      const input = sample.lowEnergy ? (turns === 1 ? '不知道' : '随便') : frame.question.quick_options[0];
      action = { type: 'submit_user_turn', input };
    }
  }
  throw new Error(`${sample.id}: 超过评测推进上限`);
}

describe('W1 样本流程回归（模拟帧）', () => {
  it.each(cases)('$id', async (sample) => {
    const prompts: string[] = [];
    const frames = mockFrames(sample);
    const result = await exerciseW1(sample, {
      http: scriptedHttp(frames, prompts), getApiKey: () => 'sk-fixture-only', isDisclosureAccepted: () => true,
    });
    expect(result).toMatchObject({ turns: frames.length, directFrames: frames.length, firstStep: { title: sample.firstStep, est_minutes: 5 } });
    expect(prompts).toHaveLength(frames.length);
    expect(prompts.every((prompt) => prompt.includes(sample.input))).toBe(true);
    if (sample.highInformation) expect(result.preCardQuestions).toBe(0);
    if (sample.lowEnergy) expect(result.preCardQuestions).toBe(2);
    if (sample.escape) expect(prompts[0]).toContain('不用问了，先出草案');
  });
});

const liveKey = process.env.FOCUSOS_EVAL_DEEPSEEK_API_KEY?.trim();

describe.skipIf(!liveKey)('W1 v0.2 真实 DeepSeek 评测（需 FOCUSOS_EVAL_DEEPSEEK_API_KEY）', () => {
  const observations: BenchmarkObservation[] = [];
  const attempts: boolean[] = [];

  it.each(cases)('$id', async (sample) => {
    const http = new ViteProxyHttpAdapter({
      fetchImpl: (_url, init) => fetch('https://api.deepseek.com/chat/completions', {
        ...init, redirect: 'error', signal: AbortSignal.timeout(30_000),
      }),
    });
    const result = await exerciseW1(sample, {
      http, getApiKey: () => liveKey, isDisclosureAccepted: () => true,
      onDebugLog: ({ outcome }) => { attempts.push(outcome === 'ok'); },
    });
    observations.push(result);
    if (sample.highInformation || sample.id === '02') expect(result.preCardQuestions).toBeLessThanOrEqual(1);
  }, 240_000);

  afterAll(() => {
    const highInformation = observations.filter((result) => cases.some((sample) => sample.id === result.id && sample.highInformation));
    const zeroQuestion = highInformation.filter((result) => result.preCardQuestions === 0).length;
    const firstPass = attempts.filter(Boolean).length;
    // 用首步和追问题目人工核验语义。日志不包含请求头、完整响应或凭证。
    const report = JSON.stringify({ observations, directFrames: firstPass, verifiedTurns: attempts.length, zeroQuestion }, null, 2);
    console.info(report.replaceAll(liveKey!, '[redacted]'));
    expect(observations).toHaveLength(cases.length);
    expect(firstPass / attempts.length).toBeGreaterThanOrEqual(0.92);
    expect(zeroQuestion / cases.filter((sample) => sample.highInformation).length).toBeGreaterThanOrEqual(0.8);
  });
});
