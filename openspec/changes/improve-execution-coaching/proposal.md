# Proposal

## Why

用户已经定下目标，仍可能卡在选择顺序、担心返工或中断后找不到入口。现有流程能拆任务、记录投入、调用工具，但跨阶段展开会遗漏已确认的约束，长对话会丢失倾听意愿，高频经验也可能挤掉相关经验。v0.4 希望让用户在原有流程里少做几次决定，几周后回来仍能接着做。

本变更整理自 [v0.4 产品讨论](../../../docs/Win-v0.4/README.md) 和 [架构与验证方案](../../../docs/Win-v0.4/agent-harness.md)，处于**待审**阶段。原文保留情境、示例与备选项。开发前由架构师和审核员按项目流程核对并定稿，验收归档前以 [现行规格](../../specs/) 为准。

## What Changes

- 在短期拆解、长期规划、聊天与重评中直接推荐一种可行做法。用户决定重要取舍，正式计划继续经编辑和确认。
- 交流先回应具体内容，持续尊重当前线程内的倾听或建议意愿。按需加载相关方法，区分事实、用户反馈和临时推测。
- 在展开、复核和恢复时带回已确认的约束、近期进展和可验证成果。区分投入、完成与达标。
- 用实际反馈筛选经验，以有时效的正向描述辅助下一次行动。保留用户纠正、删除和拒绝的效力。
- 按问题选择阅读深度，记录覆盖范围和上下文成本。现有工具文本上限与拟议的深读路径有差异，详见 [设计取舍](./design.md)。
- 在本地护航和中断恢复时减少重复打扰，尽量指向上次停下的真实位置。

## Capabilities

### New Capabilities

无。沿用现有能力划分。

### Modified Capabilities

- [`task-planning`](./specs/task-planning/spec.md) — 选择第一步、澄清关键缺口及更新推荐。
- [`goal-planning`](./specs/goal-planning/spec.md) — 推荐主攻方向并向后续阶段传递约束。
- [`thought-chat`](./specs/thought-chat/spec.md) — 自然承接、线程内交流意愿与自愿转向建议。
- [`ai-harness`](./specs/ai-harness/spec.md) — 场景化上下文、只读工具边界和弹性阅读预算。
- [`context-library`](./specs/context-library/spec.md) — 分段阅读、范围核对和中断处理。
- [`profile-memory`](./specs/profile-memory/spec.md) — 经验来源、有效性、时效和相关性。
- [`replanning`](./specs/replanning/spec.md) — 按实际阻力和成果选择干预与调整范围。
- [`execution`](./specs/execution/spec.md) — 从有依据的进度恢复行动。
- [`focus-guard`](./specs/focus-guard/spec.md) — 同一步的重复提醒与休息后接续。

## Impact

影响工作流、编排、资料适配、持久化、既有界面和评测。沿用 [privacy-storage](../../specs/privacy-storage/spec.md) 的授权与数据保护要求。[clarify-ai-disclosure](../clarify-ai-disclosure/proposal.md) 独立处理设置页披露，本变更不合并其任务、不扩大自动整理发送范围。

范围外包括独立决策按钮、自动改写计划、后台持续调用模型、医学诊断、整库默认外发和新增桌面写权限。对话示例、候选接口名、模型窗口比例及版本排期只作参考。验收分工见 [任务清单](./tasks.md)。
