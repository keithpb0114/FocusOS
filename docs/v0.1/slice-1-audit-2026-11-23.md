# FocusOS v0.1 Slice 1 独立代码与合规审计

本文记录当时的首审与复审。源码行号对应当时的工作区，当前功能入口见 [当前功能](../current-features.md)。

**2026-11-23 复审结论为 FAIL。P0 阻断从 2 项降至 1 项。** 上次发现的披露重置外发已经修复。清空后旧标签页完成计时的写回路径也已修复，但同一数据删除边界仍可经目标摘要编辑或任务改名突破。任务改名会重新写入孤儿任务，继而阻塞新确认卡保存。

## 审计范围与实跑结果

首审和复审均在 2026-11-23 进行。本文以复审结果为准，以下保留首审问题的复验结果。基准为 [README](../../README.md)、[v0.1 需求](prd-v0.1.md)、[拆解工作流](decomposition-workflow.md)、[技术设计](tech-design-v0.1.md)和 [v0.1 验收标准](acceptance-criteria-v0.1.md)。单事模式按本次审计明确要求的最多 **2 轮** 判定。PRD 的常规流程为 1–2 轮，工作流及验收标准另有允许第 3 轮的表述。[PRD](prd-v0.1.md#L87) · [工作流](decomposition-workflow.md#L74) · [验收标准](acceptance-criteria-v0.1.md#L24)

本次覆盖浏览器开发态主闭环与 Tauri 预留接口、SQLite 迁移。Tauri 原生打包、W2/W3/W4 完整流程、完整四层编辑、按单日删除排程及确认卡落库后 60 秒撤销属后续切片。本次复验的「撤销完成」是步骤勾选回退。[切片路线图](tech-design-v0.1.md#L183)

| 命令 | 结果 | 复审实跑摘要 |
| --- | --- | --- |
| `npm run typecheck` | [PASS] | `tsc --noEmit`，退出码 `0`，无诊断 |
| `npm test` | [PASS] | Vitest `5.1.1`，28 个测试文件、243 项全部通过，17.75 秒，退出码 `0`。首审为 241 项 |
| `npm run build` | [PASS] | Vite `8.3.8`，转换 2,272 个模块，1.91 秒生成 `dist/`，退出码 `0` |

另执行 **17 个独立探针**。并发路径用两个 Store 和共享存储模拟标签页，HTTP 使用测试替身，动态文案用 jsdom 验证实际渲染。探针断言复验中观察到的行为，既确认修复，也复现剩余问题。另一次解析 Vite 实际代理配置，在内存 SQLite 执行迁移。真实 DeepSeek 请求和 Tauri 原生运行未验证。临时探针已清理。

## 分项核验

| 结果 | 核验项 | 复审证据 |
| --- | --- | --- |
| [PASS] | 分层架构与归档边界 | 领域层包含实体、枚举和本地日期工具。四层实体状态为 `3 / 3 / 3 / 4`。工作流为纯 TypeScript，无 React、UI 或 Tauri 运行时依赖。React 界面经 Zustand 调度，无直接 SQL 或 DeepSeek 调用。应用代码未发现前台进程观察、偏离判定、中度干预或 11 态放置状态机。[领域枚举](../../src/domain/enums.ts#L2) · [日期工具](../../src/domain/time.ts#L16) · [工作流依赖](../../src/workflows/w1/w1StateMachine.ts#L1) · [界面入口](../../src/ui/App.tsx#L1) |
| [PASS] | 双轨适配 | 浏览器本机持久化和 HTTP 接口可用。Vite 配置将 `/api/deepseek/chat/completions` 重写为 `/chat/completions`，代理目标为 `https://api.deepseek.com`。SQLite 迁移实建 7 张表，外键开启，`foreign_key_check` 无异常。两类 Tauri 适配器为预留实现。[适配器分派](../../src/adapters/index.ts#L17) · [Vite 代理](../../vite.config.ts#L13) · [迁移](../../src-tauri/migrations/001_init.sql#L1) |
| [FAIL] | 指定文件名 | Prompt 和词表已独立存放，实际文件名为 `w1Prompts.ts`、`bannedVerbs.ts`，与清单指定的 `prompts.ts`、`abstractVerbs.ts` 不同。[Prompt](../../src/workflows/prompts/w1Prompts.ts#L1) · [词表](../../src/workflows/prompts/bannedVerbs.ts#L9) |
| [PASS] | 静态界面合规 | `src/` 中两类加密承诺零命中。未发现红色逾期／失败标签或静态界面说教文案。模型动态生成的文案缺口见 P1-4。[静态披露文案](../../src/ui/components/DisclosureModal.tsx#L67) · [界面合规测试](../../tests/ui/compliance.test.ts#L1) |
| [PASS] | 首次联网与披露重置守卫 | 未同意时 0 次请求，取消保留输入，同意后续发。复验确认，跨页重置后已打开页面的首发为 0 次，同页或跨页在首发进行时重置均不会再发修复请求。常规修改文本后续发使用新版。[存储实时设置](../../src/adapters/storage/BrowserStorageAdapter.ts#L507) · [每次发送前守卫](../../src/workflows/llm/deepseekClient.ts#L270) · [重置](../../src/orchestrator/useFocusStore.ts#L807) · [现有回归](../../tests/orchestrator/useFocusStore.test.ts#L1099) |
| [FAIL] | 披露后的逃生草稿续发 | 经「不用问了，先出草案」触发披露，取消并清空输入后，经查看说明重新同意，仍发出已清空的旧文本。见 P1-1。[重试入口](../../src/orchestrator/useFocusStore.ts#L1099) · [输入回退](../../src/workflows/w1/w1StateMachine.ts#L267) |
| [PASS] | 设置隔离与原计时写回路径 | 清空仅重置 `focusos_v1_entities`，`focusos_v1_settings` 原样保留。原先清空后从旧页完成计时的场景，步骤和流水保持为空，新计划能保存。[清空存储](../../src/adapters/storage/BrowserStorageAdapter.ts#L502) · [完成前读最新树](../../src/orchestrator/useFocusStore.ts#L1575) · [流水父项守卫](../../src/adapters/storage/BrowserStorageAdapter.ts#L485) |
| [FAIL] | 清空业务数据的完整性 | 旧页编辑目标摘要可使目标重新出现。旧页重命名一个阶段任务可写回孤儿任务，导致新的确认卡落库失败。见 P0-2。[旧缓存编辑](../../src/orchestrator/useFocusStore.ts#L1664) · [目标写入](../../src/adapters/storage/BrowserStorageAdapter.ts#L277) · [任务写入](../../src/adapters/storage/BrowserStorageAdapter.ts#L340) |
| [PASS] | 三模式入口与长期目标轮次 | 三个入口齐全。长期目标阶段定位最多 3 问，骨架支持改选主攻阶段，确认后行动细化最多 1 问。[模式入口](../../src/ui/components/ModeSelector.tsx#L1) · [阶段定位](../../src/workflows/w1/w1StateMachine.ts#L581) · [行动细化](../../src/workflows/w1/w1StateMachine.ts#L622) · [骨架确认](../../src/orchestrator/useFocusStore.ts#L1050) |
| [FAIL] | 单事与两段卡形状 | 单事可问第 3 轮并接受 2 个任务。长期目标行动卡仍接受错阶段和单任务，行内编辑可把阶段、任务和首选步骤缩减到各 1 个后保存。见 P1-2。[单事轮次](../../src/workflows/w1/w1StateMachine.ts#L659) · [行动校验](../../src/workflows/validators/frameValidator.ts#L351) · [阶段 ID 覆写](../../src/workflows/w1/w1StateMachine.ts#L894) · [网关](../../src/orchestrator/confirmationGateway.ts#L563) |
| [FAIL] | 脑乱收敛与已有背景复用 | 2 轮内进入 `pick_one`，支持选一及切换模式。模拟第二轮泛问时，其选项仍会被当成待办。转场后已交代的期限仍可能被重复追问。见 P1-3。[选定与转场](../../src/workflows/w1/w1StateMachine.ts#L286) · [第二轮收敛](../../src/workflows/w1/w1StateMachine.ts#L827) |
| [PASS] | 问答控件、JSON 与修复上限 | 问题与轻承接合计最多 60 字，2–4 个快捷选项，每项最多 15 字，支持自由输入及首轮起的逃生按钮。`json_object` 经 Zod 和抽象动词前缀校验，不合格时带错误原因静默修复一次，单次推进最多 2 个请求。失败保留原输入并提供重试提示。[问答控件](../../src/ui/components/QAPanel.tsx#L347) · [长度及选项](../../src/workflows/validators/frameValidator.ts#L190) · [步骤校验](../../src/workflows/validators/frameValidator.ts#L311) · [修复](../../src/workflows/llm/deepseekClient.ts#L337) |
| [FAIL] | 严格单问、模型文案与步骤时长 | 上次双问号、多句承接和 30 分钟样本已拦截。包含两个问题但只有一个问号、单句说教、1 分钟模型步骤仍可通过。模拟模型生成的加密承诺在 UI 实际出现。见 P1-4。[问答校验](../../src/workflows/validators/frameValidator.ts#L143) · [步骤时长](../../src/workflows/validators/frameValidator.ts#L27) · [动态渲染](../../src/ui/components/QAPanel.tsx#L341) |
| [PASS] | 显式确认、内存草案与初始摘要 | 草案仅保存在 `skeletonDraft`、`actionDraft`。骨架确认推进流程，行动卡点击确认才经网关一次写入快照。初始摘要去空白后须为 1–300 字，按技术设计随实体存入 `background_summary`。日常零散归属为 `goal_id = null`、`stage_id = null`。[内存草案](../../src/orchestrator/useFocusStore.ts#L561) · [摘要校验](../../src/orchestrator/confirmationGateway.ts#L649) · [日常零散归属](../../src/orchestrator/confirmationGateway.ts#L834) · [网关调用](../../src/orchestrator/confirmationGateway.ts#L916) |
| [FAIL] | 确认后回读失败的重试 | 写入成功后回读异常会显示保存失败并保留可确认草案，重试创建重复计划。见 P1-6。[写入后回读](../../src/orchestrator/useFocusStore.ts#L1330) · [错误返回](../../src/orchestrator/useFocusStore.ts#L1370) |
| [PASS] | 破冰出口、单页计时与跨日拆分 | 三选一可开始首步、排入今日时段或保存返回。暂停、显式退出、完成、成就展开及撤销回退通过。计时中刷新可恢复 65 秒。独立验证 23:59 至次日 00:01 各归本机对应日期 60 秒，次日成就为 1 分钟。[三选一](../../src/ui/components/IcebreakerExitModal.tsx#L40) · [恢复](../../src/orchestrator/useFocusStore.ts#L674) · [跨日拆分](../../src/orchestrator/timerService.ts#L192) · [统计测试](../../tests/orchestrator/timerService.test.ts#L396) |
| [FAIL] | 多页计时与单调性 | 开第二页会提前结算第一页面正在运行的计时，之后同一段被重复计入。系统时钟回拨时显示倒退。见 P1-5。[初始化恢复](../../src/orchestrator/useFocusStore.ts#L674) · [活动计时完成](../../src/orchestrator/useFocusStore.ts#L1585) · [秒数计算](../../src/orchestrator/timerService.ts#L125) |
| [PASS] | 离线自治与降级 | 模拟断网或清 Key 后，列表浏览、摘要编辑、手工加步、父项二次确认级联删除、今日时段、计时和完成仍可用。缺 Key、断网和 HTTP 500 均有降级提示。[离线场景](../../tests/e2e/tier4-scenarios.test.tsx#L837) · [手工加步](../../tests/e2e/tier1-features.test.tsx#L1620) · [异常链路](../../tests/e2e/tier4-scenarios.test.tsx#L726) |

## P0 阻断

### P0-2 清空后旧页仍能恢复数据并阻塞后续保存

独立复验了两条路径。先将同一个含阶段和任务的目标加载到 A、B 两个实例，随后在 A 清空数据。两条路径各自使用重新初始化的相同前提。

1. 在 B 保存目标背景摘要。调用返回成功，重新从持久化读取时，已清空的目标标题与更新后的摘要重新出现。
2. 在 B 重命名原阶段下的任务。调用返回成功，业务键中的目标、阶段数组仍为空，任务数组出现引用旧目标和阶段的任务。再用确认网关保存一个新的合法计划时，外键校验拒绝写入。

原本「旧页完成计时」的写回路径已经关闭。仍需覆盖所有基于缓存的编辑操作，并在持久化层区分「更新现有实体」和「插入新实体」。可在清空后使旧页面的业务数据版本失效，并对写入执行实体和父项校验。[目标摘要写入](../../src/orchestrator/useFocusStore.ts#L1664) · [任务编辑界面](../../src/ui/components/GoalListView.tsx#L105) · [编辑存储](../../src/adapters/storage/BrowserStorageAdapter.ts#L277) · [任务存储](../../src/adapters/storage/BrowserStorageAdapter.ts#L340) · [确认事务外键校验](../../src/adapters/storage/BrowserStorageAdapter.ts#L407)

**首审 P0-1 已关闭。** 跨页重置后的首发、同页在途重置后的修复、另一页在途请求收到非法 JSON 后的修复均已复验。三条路径都不产生重置之后的额外 HTTP 调用。[发送前守卫](../../src/workflows/llm/deepseekClient.ts#L270) · [最新设置](../../src/orchestrator/useFocusStore.ts#L389) · [重置取消](../../src/orchestrator/useFocusStore.ts#L807)

## P1 规格偏差

1. **清空逃生草稿后仍可发送旧内容。** 普通提交取消披露、改成非空新文本再续发的路径已修复。逃生按钮触发披露后，取消并清空输入，再打开说明并同意，HTTP 测试替身仍收到已撤回文本。此处空输入回退到了 `lastUserInput`。应区分「用户没有提供新输入」和「用户明确清空」。[续发](../../src/orchestrator/useFocusStore.ts#L1099) · [逃生输入回退](../../src/workflows/w1/w1StateMachine.ts#L267)
2. **模型和编辑态的卡片边界仍不完整。** 单事模式第 3 个问题可正常显示，2 个任务均能归入日常零散。长期目标选第 2 阶段后，模型返回第 1 阶段和 1 个任务仍可进入卡片，阶段 ID 随后被覆写为第 2 阶段。编辑为 1 个阶段、1 个任务、1 个步骤可保存。应在模型帧与网关统一模式、阶段 ID、数量和首选任务约束。初始摘要的非空限制已独立复验通过。[模式轮次](../../src/workflows/w1/w1StateMachine.ts#L22) · [阶段 ID](../../src/workflows/w1/w1StateMachine.ts#L894) · [网关校验](../../src/orchestrator/confirmationGateway.ts#L563)
3. **脑乱模式仍会把泛问选项当待办并重复追问。** 模拟第二轮返回「还有别的事吗？」和「没有了／想不起来」，两项被放进待办选单。转场上下文包含「周五交材料」，却仍可展示「材料什么时候交？」。应给 `pick_one` 使用独立结构，并在转场按已知信息选择问题。[转场上下文](../../src/workflows/w1/w1StateMachine.ts#L778) · [收敛逻辑](../../src/workflows/w1/w1StateMachine.ts#L827)
4. **单问、语气和步骤时长的修复只覆盖部分样本。** 新规则已拦住原来的双问号、多句承接和 30 分钟步骤。「截止是哪天，你手上又有什么资料？」和单句「拖延是不对的。」仍通过。1 分钟步骤也低于基准的 5–15 分钟范围。另用模拟模型响应在界面实际渲染出「输入已加密保护。」。应把明显违规表述纳入已有修复校验，并扩充复合问和步骤边界样本。[基准质检与语气](decomposition-workflow.md#L121) · [句式与语气校验](../../src/workflows/validators/frameValidator.ts#L143) · [时长范围](../../src/workflows/validators/frameValidator.ts#L27) · [动态渲染](../../src/ui/components/QAPanel.tsx#L341)
5. **计时恢复会重复记账，时钟回拨会倒退。** A 页计时 65 秒时打开 B 页，B 立即把仍活跃的步骤结算为暂停。A 在总计 120 秒时点击完成，产生 65 秒和 120 秒两笔流水，今日成就为 185 秒。另用可控时钟复现从 `01:05` 倒退到 `00:10`。建议仅恢复无人持有的活动计时段，使用稳定的段 ID 去重，并用单调时间源计算运行中的增量。[恢复结算](../../src/orchestrator/useFocusStore.ts#L709) · [完成结算](../../src/orchestrator/useFocusStore.ts#L1585) · [计时计算](../../src/orchestrator/timerService.ts#L125)
6. **确认已写入但回读失败时可重复保存。** 注入一次回读异常，首次确认返回失败且不显示破冰出口，底层已有 1 条任务。重复确认同一卡片后出现 2 条任务。建议把提交成功与界面回读分开处理，确保回读重试只刷新状态。[提交和回读](../../src/orchestrator/useFocusStore.ts#L1330) · [既有异常测试](../../tests/orchestrator/useFocusStore.test.ts#L711)

## P2 体验、代码质量与文档

- Prompt 模板和词表已独立，仍有与审计清单不一致的文件名。[Prompt](../../src/workflows/prompts/w1Prompts.ts#L1) · [词表](../../src/workflows/prompts/bannedVerbs.ts#L9)
- 复审时，README 已补齐启动说明，仍有已完成的初始化待决策项，验收标准导言也仍写「当前工作区尚无应用源码可执行验收」。这两处已在文档归档时整理。[项目入口](../../README.md) · [验收标准导言](acceptance-criteria-v0.1.md#L3)
