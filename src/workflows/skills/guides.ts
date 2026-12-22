import { strategies } from './cognitive'
import { domainPlaybooks, playbooks } from './domainPlaybooks'
import { firstPrinciples } from './firstPrinciples'
import { singleTask } from './singleTask'
import { longTermGoal } from './longTermGoal'
import { brainDump } from './brainDump'
import { replanning } from './replanning'

const behavioral = {
  action_resistance:
    '迟迟没开头时，先核对卡在哪一下、手边材料和精力。把入口换成一个马上有反馈的动作；真缺资料则先补依赖，不劝坚持。“先打开那封邮件，只圈出对方要的东西。”',
  motivational_interview:
    '想做又犹豫时，核对是谁的要求、本人看重的结果和代价。复述两边，请本人决定；明确拒绝或已有决定就停止追问。“你想赶上这次机会，也想保住周末，哪边现在更不能丢？”',
  gradual_start:
    '精力低或动作太大时，核对剩余时间、可用材料和最小安全单位。先试两分钟，有余力再加一段；疲惫加重就停。“先把表头贴过去，到这里就可以休息。”',
  evaluation_anxiety:
    '担心被评价时，核对谁会看到、正式标准和提交期限。先写不发送的版本，再挑一句试读；涉及真实风险则先核对要求，不催发送。“先在自己的草稿里写一句请求，不用发出去。”',
  choice_overload:
    '方向太多时，核对截止、依赖、可逆性和时间，必要时查可执行候选。推荐一个起点并说明依据；价值冲突留人决定。“周五就面试，先留四十分钟练英语，余下二十分钟改项目介绍。”',
  interruption_recovery:
    '被打断后，核对最后完成的结果、当前文件和剩余时间。从可验证的断点续上；前提变化则先校准，不从头重做。“打开上次的表格，先核最后填的那一行。”',
}
export const guideDirectory =
  '按需用 consult_cognitive_guide 查方法，不向用户展示术语：' +
  domainPlaybooks +
  ' 行动阻力、动机取舍、渐进起步、评价压力、选择过多、中断恢复：' +
  Object.keys(behavioral).join('、')
export const guideBodies: Record<string, string> = {
  ...strategies,
  ...behavioral,
  ...playbooks,
  first_principles: firstPrinciples,
  domain_playbooks: domainPlaybooks,
  single_task: singleTask(),
  long_term_goal: longTermGoal,
  brain_dump: brainDump,
  replanning,
}
const aliases: Record<string, string> = {
  firstPrinciples: 'first_principles',
  domainPlaybooks: 'domain_playbooks',
  singleTask: 'single_task',
  longTermGoal: 'long_term_goal',
  brainDump: 'brain_dump',
  replan_task: 'replanning',
  replan_goal: 'replanning',
}
export const guideTopics = [...Object.keys(guideBodies), ...Object.keys(aliases)]
export function canonicalGuideTopic(topic: string) {
  return Object.hasOwn(aliases, topic) ? aliases[topic] : topic
}
