import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as promptExports from '../../src/workflows/prompts/prompts';
import * as abstractVerbExports from '../../src/workflows/prompts/abstractVerbs';
import * as w1Prompts from '../../src/workflows/prompts/w1Prompts';
import * as bannedVerbs from '../../src/workflows/prompts/bannedVerbs';
import {
  BANNED_VERB_PROMPT_RULES,
  CORE_BANNED_ABSTRACT_VERBS,
  buildRepairPromptMessages,
  buildSystemPersonaPrompt,
  buildW1PromptMessages,
  detectBannedAbstractVerb,
} from '../../src/workflows/prompts';

function collectTsFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('prompts & 纯 TS 隔离合规检查', () => {
  it('exposes prompt and abstract verb APIs at the required paths', () => {
    expect(promptExports).toMatchObject(w1Prompts);
    expect(abstractVerbExports).toEqual(bannedVerbs);
  });

  it('src/workflows/ 零 React/Zustand/Tauri/DOM/localStorage 导入与禁用文案，且不存在工作区 .agents 目录', () => {
    const repoRoot = path.resolve(process.cwd());
    expect(fs.existsSync(path.join(repoRoot, '.agents'))).toBe(false);

    const workflowsDir = path.join(repoRoot, 'src', 'workflows');
    const files = collectTsFiles(workflowsDir);
    expect(files.length).toBeGreaterThanOrEqual(8);

    const forbiddenImports = /\b(?:react|react-dom|zustand|@tauri-apps|localStorage)\b/;
    const forbiddenDomAccess = /\b(?:window|document)\s*\./;
    const forbiddenCopy = /加密保护|加密存储|已逾期|未完成失败|拖延是不对的|抱抱你|你是最棒的|前台进程|干预预算|宽限期/;

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `${file} 不应引入 UI/Tauri/DOM 依赖`).not.toMatch(forbiddenImports);
      expect(content, `${file} 不应直接访问 window/document`).not.toMatch(forbiddenDomAccess);
      const renderedCopy = path.basename(file) === 'frameValidator.ts'
        ? content.replace(/^export const FORBIDDEN_ENCRYPTION_CLAIM_RE = \/加密保护\|加密存储\/;$/m, '')
        : content;
      expect(renderedCopy, `${file} 不应包含禁用隐私/说教/惩罚/归档监控文案`).not.toMatch(forbiddenCopy);
    }
  });

  it('独立词表完整包含 10 个核心禁用抽象动词并正确构建规则提示', () => {
    const expected = [
      '思考',
      '研究',
      '学习',
      '了解',
      '优化',
      '完善',
      '理清思路',
      '做好准备',
      '准备',
      '调研',
    ];
    for (const verb of expected) {
      expect(CORE_BANNED_ABSTRACT_VERBS).toContain(verb);
    }
    expect(BANNED_VERB_PROMPT_RULES).toContain('物理动词');
    expect(buildSystemPersonaPrompt()).toContain('减压梳理搭子');
  });

  it('detectBannedAbstractVerb 精准拦截 10 个抽象动词及前置修饰语起手变体，且不误杀物理动词开头步骤', () => {
    const shouldReject = [
      '思考人生规划',
      '研究行业趋势',
      '学习 React 核心概念',
      '了解竞品方案',
      '优化页面性能',
      '完善项目文档',
      '理清思路并列出要点',
      '做好准备迎接答辩',
      '准备演示资料',
      '调研 5 篇相关文献',
      '先思考一下整体结构',
      '再认真研究一下接口文档',
      '进一步优化表单体验',
      '尝试完善开题报告',
      '继续学习第三章内容',
      '先去了解用户需求',
      '初步理清思路',
      '仔细做好准备',
      '重新准备演讲稿',
      '简单调研三个工具',
      '花 10 分钟思考选题方向',
      '1. 先研究一下参考案例',
      '做好充分准备再写正文',
      '（一）认真研究相关论文',
      '(一) 认真研究相关论文',
      '一、思考方案结构',
      '二. 了解行业背景',
      'Step 1: 尝试了解 React 源码',
      '第一步：理清思路并写大纲',
      '第 1 步：优化代码结构',
      '1：思考一下下一步怎么做',
      '1: 思考一下下一步怎么做',
      '[1] 调研竞品功能',
      '【1】学习 TypeScript 泛型',
      '① 思考方案结构',
      '请先理清思路',
      '可以简单了解一下背景',
      '开始研究这个模块',
      '动手准备实验器材',
      '尝试着了解背景',
      '认真地研究一下',
      '先认真仔细地研究文档',
      '接着优化接口细节',
      '然后完善测试报告',
      '先用5分钟思考一下',
      '先花5分钟思考一下问题',
      '花五分钟思考一下问题',
      '花 5-10 分钟研究接口文档',
      '1. 5分钟内思考方案',
      '在 5 分钟内研究一下',
      '做好开始写代码的准备',
      '做一下准备再写',
    ];

    for (const step of shouldReject) {
      const result = detectBannedAbstractVerb(step);
      expect(result.isBanned, `应拦截抽象步骤: ${step}`).toBe(true);
      expect(result.matchedVerb).not.toBeNull();
    }

    const shouldAllow = [
      '打开知网，搜索 1 个核心关键词并下载前 3 篇 PDF',
      '打开「论文参考」文件夹，重命名第 1 份准备提交的 PDF',
      '打开「准备材料」文件夹，复制 1 份模板',
      '在终端运行 npm test 确认研究模块通过',
      '继续打开文档写下 3 行标题',
      '先写下准备要买的东西清单',
      '去准备好的文件夹打开模板',
      '去学习室打开电脑写代码',
      '去研究所官网下载模板',
      '打开研究报告 PDF 摘抄 3 句核心结论',
      '新建空白文档并写下学习计划的 3 个日期节点',
      '复制准备好的邮件模板并发送给导师',
      '列出 2 个候选方案各写 2 句优缺点对比',
    ];

    for (const step of shouldAllow) {
      const result = detectBannedAbstractVerb(step);
      expect(result.isBanned, `不应误杀物理动作步骤: ${step}`).toBe(false);
    }
  });

  it('buildW1PromptMessages 覆盖三模式模板、Dump 上下文继承不重复追问与第 1 轮极简逃生指令', () => {
    const dumpMsgs = buildW1PromptMessages({
      mode: 'brain_dump',
      promptStage: 'dump_calm',
      qaRound: 1,
      forceDraft: false,
      history: [{ role: 'user', content: '导师消息没回，还要交电费' }],
    });
    expect(dumpMsgs[0].role).toBe('system');
    expect(dumpMsgs[0].content).toContain('json_object');
    expect(dumpMsgs[0].content).toContain('如果今天只能先卸下其中一件');

    const carriedMsgs = buildW1PromptMessages({
      mode: 'long_term_goal',
      promptStage: 'goal_stage_qa',
      qaRound: 0,
      forceDraft: false,
      history: [],
      dumpContext: '下周二要交英文面试自我介绍，很慌',
      pickedItem: '准备下周英文面试',
      userInput: '我想先把最急的部分定下来',
    });
    expect(carriedMsgs[0].content).toContain('严禁重复追问');
    expect(carriedMsgs[0].content).toContain('下周二要交英文面试自我介绍');
    expect(carriedMsgs[0].content).toContain('准备下周英文面试');

    const escapeMsgs = buildW1PromptMessages({
      mode: 'long_term_goal',
      promptStage: 'skeleton_draft',
      qaRound: 0,
      forceDraft: true,
      history: [],
      userInput: '博客改版',
    });
    expect(escapeMsgs[0].content).toContain('不用问了，先出草案');
    expect(escapeMsgs[0].content).toContain('绝对不要拒绝生成');

    const repairMsgs = buildRepairPromptMessages(
      escapeMsgs,
      '{"frame_type":"skeleton_card"}',
      ['skeleton_card.stages 数量必须在 2–5 个之间'],
    );
    expect(repairMsgs.at(-2)?.role).toBe('assistant');
    expect(repairMsgs.at(-1)?.content).toContain('skeleton_card.stages 数量必须在 2–5 个之间');
    expect(repairMsgs.at(-1)?.content).toContain('json_object');
  });
});
