# FocusOS 架构与 Harness 全景蓝图

本目录面向**系统架构与产品设计视角**，以「**交互式架构模型（LikeC4）+ 结构化工程文档与流程图（Markdown + Mermaid）+ 全景白板（Obsidian Canvas）**」呈现 FocusOS 的真实实现与运行契约。所有内容均直接对照当前代码提取，可作为你掌控全局和驱动 AI 修改代码的**单一事实来源**。

---

## 快速打开方式

### 1. 交互式分层架构与动态调用链（LikeC4）
- **文件**：[focusos.c4](./focusos.c4)（内置 8 个交互视图：系统上下文、六层架构下钻、Harness 内核、编排护航层、以及 4 条端到端动态链路）
- **VS Code / Cursor 预览**：安装官方 **LikeC4** 扩展，打开 `focusos.c4`，点击编辑器右上角的预览图标，即可点击模块逐层下钻或在静态架构/动态时序图之间切换。
- **浏览器独立预览（无需装插件）**：在项目根目录终端运行：
  ```bash
  npx likec4 start docs/architecture
  ```

### 2. 文档、流程图、评审标准与全景白板（Obsidian）
- 在 Obsidian 中选择 **「打开本地仓库（Open folder as vault）」**，直接指向本项目的 `docs/` 目录（可同时串联本蓝图、`FocusOS-Map.canvas` 白板与 `Win-v0.1/` 历史设计文档）。
- 推荐入口：先打开 [FocusOS-Map.canvas](./FocusOS-Map.canvas) 俯瞰整个系统的模块、三大 Harness 与护航闭环，双击任意卡片直接进入对应工程文档。
- `.obsidian/` 已加入 `.gitignore`，你的界面主题与插件偏好不会污染项目 Git 仓库。

---

## 蓝图目录索引

| 文档 | 核心内容 | 你能用它掌控什么 |
| --- | --- | --- |
| [focusos.c4](./focusos.c4) | LikeC4 交互式 C4 模型（8 个视图） | 顶层到底层点击下钻、验证依赖方向、观看 4 条核心动态链路 |
| [FocusOS-Map.canvas](./FocusOS-Map.canvas) | Obsidian 无限白板全景作战图 | 一屏鸟瞰系统分层、三大模块 Harness、执行护航与评审体系 |
| [00-system-overview.md](./00-system-overview.md) | 系统全局架构、三窗口机制与 ER 数据模型 | 模块边界、双轨适配、11 张表实体关系与不可违背的工程红线 |
| [01-harness-overview.md](./01-harness-overview.md) | 小型 Agent Harness 总览 | 双层 Loop、Prompt 装配管线、第一性原理 + 6 张认知卡、硬护栏与 20 条离线评测标尺 |
| [02-mode-single-task.md](./02-mode-single-task.md) | 模式一：**眼前的事** Harness 蓝图 | 5 类任务分流、Workflow/Loop、Skill 细则、预算护栏与专属评审标准 |
| [03-mode-long-term-goal.md](./03-mode-long-term-goal.md) | 模式二：**长期目标** Harness 蓝图 | 两阶段确认（骨架 → 细化）+ 局部展开、WOOP Skill、Goal 记忆闭环与评审标准 |
| [04-mode-brain-dump.md](./04-mode-brain-dump.md) | 模式三：**理清思绪** Harness 蓝图 | 情绪卸压 + `deferred` 暂放 + 虚词过滤、切入下游模式重置规则、Reflection 记忆与评审标准 |
| [05-execution-and-guard.md](./05-execution-and-guard.md) | 执行计时、桌面护航盾与 **W2 卡住再拆细** | 6 态护航状态机、单调时钟与跨午夜账本、W2 换载体降阻闭环与记忆自动加权 |

---

## 权威历史设计文档索引

本目录聚焦**当前真实运行中的系统蓝图**；历史方案构思、里程碑与视觉设计细节保留在 `docs/Win-v0.1/`：
- 产品基线与状态机：[design-proposal-v0.1.md](../Win-v0.1/design-proposal-v0.1.md)
- 自适应闭环与 Harness 契约定稿：[agent-harness-and-skills-v0.1.md](../Win-v0.1/agent-harness-and-skills-v0.1.md)
- UI 重设计规范：[ui-redesign-v0.1.md](../Win-v0.1/ui-redesign-v0.1.md)
- 无操作暂停与设置打磨：[idle-pause-and-settings-polish-v0.1.md](../Win-v0.1/idle-pause-and-settings-polish-v0.1.md)
- 新手引导与体验打磨：[onboarding-and-polish-v0.1.md](../Win-v0.1/onboarding-and-polish-v0.1.md)

---

## 活蓝图维护约定（防文档腐化）

以后向 AI 下达需求时，你可以直接指明本目录下的具体章节或图表节点（例如“修改 `02-mode-single-task.md` 里的预算护栏条件”或“给 `03-mode-long-term-goal.md` 增加一个新阶段状态”）。每当代码改动涉及以下 4 类变化时，同步更新 `focusos.c4` 与对应 `.md` 文档：
1. 分层边界、窗口交互或数据实体（表结构 / 备份 Schema）变化；
2. W1/W2 状态机跳转、澄清轮次上限或跨模式切换重置规则变化；
3. 三大模式特化 Skill、认知策略卡、第一性原理协议或硬护栏（`frameValidator`）阈值变化；
4. 离线评测用例集（`evals/cases.ts`）或打分维度（`evals/scorers.ts`）变化。
