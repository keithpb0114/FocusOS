import type { TaskType } from '../schemas'

const routes: Record<TaskType, string> = {
  learning:
    '学习调研：对象歧义、深度未知或预算≥60分钟但基础不明时，优先问最影响路径的一点。先跑通示例，再深入改写，最后用小产出验证。',
  creation: '创作方案：缺受众或完成标准才追问。用 ugly_first_draft 建载体、搬旧素材、分块填充。',
  engineering: '工程实操：现状、报错或验收不清才问。纵向切出最小可验证闭环，复现→改一处→对照结果。',
  errand: '事务杂事：默认零问直出，按顺手顺序每步3–15分钟，做完即止，不凑时长。',
  fuzzy: '模糊抗拒：先卸压，只找一个落脚点，首步2–5分钟，采用 micro_commitment 或 affect_labeling。',
}
export function singleTask(type?: TaskType) {
  return (
    '只拆选中事项。先判断真正会改变路径的分水岭，信息够就直出，不套模板。' +
    (type
      ? '锁定 ' + type + '：' + routes[type]
      : '本轮直接在 meta.task_type 标注一类并同时出帧：learning 学习有歧义/深度未知/大块时间基础不明先问，热身→深入→验证；creation 创作缺受众或标准才问，先粗稿；engineering 工程缺现状或验收才问，最小验证；errand 杂事零问不凑时长；fuzzy 抗拒先降压，首步2–5分钟。')
  )
}
