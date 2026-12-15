import { frameSchema, type Frame, type Mode } from './schemas'

export const verbs =
  '打开 新建 写下 写出 写入 填写 列出 列下 复制 粘贴 拖入 导入 下载 保存 点击 输入 标记 圈出 截图 拍照 找出 找到 搜索 搜出 创建 添加 插入 删除 选中 勾选 发送 画出 读一遍 翻到 取出 拿出 放入 摆好 贴上 记录 摘录 敲下 打印 重命名 拆开 拨打 拿起 放下 关掉 关闭 浏览 扫描 抄写 抄下 写 贴 画'.split(
    ' ',
  )
const abstract = /^(推进|研究|处理|完善|准备|思考|优化|搞定|了解|学习)/
const filler = /^(没有了?|没了|无|随便|就这些|都行|不知道|算了|结束|暂时没有|没别的了)[。！？!…]*$/

export function validateFrame(input: unknown, mode: Mode = 'standard'): Frame {
  const parsed = frameSchema.safeParse(input)
  if (!parsed.success)
    throw new Error(
      parsed.error.issues
        .map((i) => i.path.join('.') + ': ' + i.message)
        .join('; ')
        .slice(0, 300),
    )
  const f = parsed.data
  if (
    /加密(?:保存|存储|保管)|安全加密|你应该|你必须|你怎么又|别再拖|不要拖延|不许偷懒|不努力|别偷懒|你得赶紧|你太懒|你得自律/.test(
      JSON.stringify(f).replace(/\s/g, ''),
    )
  )
    throw new Error('禁止说教或承诺加密')
  if (f.type === 'question') {
    if (
      /[?？].+|以及|同时|并且|另外|(什么|多少|如何|哪|多久|是否|吗).*[，,、和].*(什么|多少|如何|哪|多久|是否|吗)/.test(
        f.question,
      )
    )
      throw new Error('限一个问题，不要复合提问')
  } else if (f.type === 'brain_dump_pick') {
    f.items = [...new Set(f.items.filter((x) => !filler.test(x)))]
    if (!f.items.length) throw new Error('只列出具体待办，不能全是虚词')
  } else if (f.type !== 'skeleton_card') {
    const steps = f.type === 'goal_detail_card' ? f.tasks.flatMap((t) => t.steps ?? []) : f.steps
    const [min, max] = f.type === 'split_card' ? [2, 5] : [mode === 'standard' ? 5 : 3, 15]
    steps.forEach(({ title, est_minutes }, i) => {
      if (abstract.test(title) || !verbs.some((v) => title.startsWith(v) && title.length > v.length))
        throw new Error('第' + (i + 1) + '步请用具体物理动词开头并写明对象')
      if (est_minutes < min || est_minutes > max)
        throw new Error('第' + (i + 1) + '步分钟数应为' + min + '–' + max)
    })
  }
  return f
}
