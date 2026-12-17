import type { CognitiveTag } from '../schemas'

export const strategies: Record<CognitiveTag, string> = {
  micro_commitment: '拖延、低能量：只求动起来，首步2–5分钟，拿起手边材料即可做。',
  ugly_first_draft: '怕写不好：允许粗糙占位，先搬一段旧素材，不润色。',
  zeigarnik_offload: '多事打架：倒出念头，分此刻可动和先放一边，只激活一件。',
  affect_labeling: '沟通压力或焦虑：一句接住感受，不评价人，先写私密草稿。',
  woop_obstacle: '宏大愿望：明确可见成果、头号阻力和遇阻时的替代动作。',
  timebox_rhythm: '有大块时间：5–15分钟热身，20–45分钟核心块，10–15分钟输出复盘，按预算弹性调整。',
}
