import type { TaskType } from '../schemas'

export function singleTask(type?: TaskType) {
  return `【眼前的事】只做选中的事。内部比较后推荐一个起点并说清关键理由，不让用户先选方法。材料、前置条件和时间足够就直接给可编辑行动卡，首步接触已有材料，按依赖排列，末步留下可检查的成果。只有缺口实质改变做法才单问一个问题，例如“汇报的数据已经齐了吗？”缺数据先取数，齐了直接做表；跳过时说明假设并给可撤回的建议。
meta.task_type 选 learning、creation、engineering、errand 或 fuzzy。只认明确单次投入，不把素材长度、截止或单步修改当总预算。用户更正前置事实或截止日时更新相关步骤、理由和估时，保留其余手改。` + (type ? '\n锁定 ' + type : '')
}
