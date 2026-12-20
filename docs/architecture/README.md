# FocusOS v0.3 · 产品体验与双环架构

**计划是否还合适，由本机依据执行记录提示；怎么调整，由用户决定是否请 AI 一起看。** 例如，报告累计计时 40 分钟，原估 20 分钟：计时中不弹建议，暂停后才显示这笔时间账。用户可以忽略、补充进展后复核，或保持原计划。只有主动请求 AI 才会联网。

## 从哪里看

- [交互式 LikeC4 地图](./focusos.c4)：用 VS Code LikeC4 插件，或在仓库根目录运行 `npx likec4 start docs/architecture`。视图 01–03 看空间分工，04–07 看四段用户旅程，08–11 看个人资料、外环、内环与复核时序。
- [产品设计定稿](../Win-v0.3/react-grounding-and-flow-polish-v0.3.md)：数据边界、状态转换、时间预算与验收标准。
- [Obsidian 白板](./FocusOS-Map.canvas) 保留原版导航；本次 v0.3 更新以 LikeC4 和以下手册为准。

| 视图 | 关键问题 | 对应实现 |
| --- | --- | --- |
| 08 · 本地个人认知底座 | 初次建档可跳过；资料库和 AI 记忆能单独编辑删除。哪些资料只供本次使用？ | `UserProfile`、`ContextBridge`、`material_library`、`ai_memories` |
| 09 · 宏观外环 | Plan → Execute → Observe → Replan：哪些事实是本周期新增的？何时才值得提醒？ | `planHealth.ts`、`useFocusStore.ts` |
| 10 · 微观内环 | deepseek-flash 思考模式 ReAct：哪些事实直接提供？6 个只读工具实际读到了什么？ | `harnessHost.ts`、`agentHarness.ts`、`evidenceGate.ts` |
| 11 · 复核事务 | 调整时如何防止覆盖新进展？保持原计划如何刷新观察起点？ | `confirmGateways.ts`、`storageAdapter.ts`、`db.rs` |

## 体验手册

1. [产品空间与隐私边界](./00-system-overview.md)：主窗、规划箱四目录、两种桌面小窗，以及建档、资料授权和备份。
2. [双环与 AI 查证](./01-harness-overview.md)：本地观测、单轮查证、证据门禁、115/150 秒截止线、六种积木和验证方法。
3. [眼前的事](./02-mode-single-task.md)：材料、黑板纠偏与回退；超支或反复拆细后如何复核剩余步骤。
4. [长期目标](./03-mode-long-term-goal.md)：五项诊断、周预算、完整七天观察期与未展开阶段重评。
5. [理清思绪](./04-mode-brain-dump.md)：可视化减压、分话题挂载与可撤销的交接。
6. [专注执行与轻护航](./05-execution-and-guard.md)：微条原地继续、托盘解耦、分心扣除与计时账本保护。

## 验证分层

`npm run test` 只跑默认单测；`npx tsc --noEmit -p evals/tsconfig.json` 单独检查评测代码。运行 `npm run eval:ai` 时，无 `DEEPSEEK_API_KEY` 只进行确定性自检、跳过实网并以 **2** 退出；有密钥时会把合成场景发往 DeepSeek，产生 API 用量。详见[评测说明](../../evals/README.md)。模拟响应不能替代 AC-02 真实模型验收；桌面拖放、跨屏 DPI 和微条无闪隐仍需 Windows 实机验证。
