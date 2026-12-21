# Tasks

对应 [提案](./proposal.md)、[设计取舍](./design.md) 和 [原始验收场景 D1–G1](../../../docs/Win-v0.4/agent-harness.md#七验证与评测)。以下为待办，由架构师按实际验收证据勾选。文档整理和 CLI 校验不会自动完成开发任务。

## 1. Review and scope

- [ ] 1.1 架构师通读手记、九项增量对应的现行规格及 privacy-storage，核对在办披露变更。向主人列明深读启用条件和限额、状态时效与归因、额外提醒降频的待定取舍，记录裁决或明确拆出范围。
- [ ] 1.2 审核员在 1.1 后只读复核本目录与既有约束，检查只读工具完整替换条款、线程范围、双轨存储、快照、撤权和测试可达性，列出阻塞意见。
- [ ] 1.3 架构师处理审稿意见，冻结本目录契约与分工，运行 `openspec validate improve-execution-coaching --strict`。确保开发工作区可见定稿，工程任务依赖此项。

## 2. Planning and conversation

- [ ] 2.1 后端工程师在 `src/workflows/prompts.ts`、`skills/` 和 `w1Machine.ts` 组织按需方法、首轮充分信息与单一推荐。用 D1、D2 对照直接拆解、关键缺口、更正和价值取舍，保留编辑与确认。
- [ ] 2.2 后端工程师在 `src/domain/`、`src/workflows/thoughtChat.ts`、`src/orchestrator/useFocusStore.ts` 和双轨存储维护线程意愿。用 C1 验证超过 20 条后、改口、切换、删除及迟到回复，检查 40/20 条边界。
- [ ] 2.3 后端工程师在 `src/workflows/w2Machine.ts`、`src/orchestrator/harnessHost.ts` 与相应测试补齐展开约束、候选过滤和目标绑定。用 P1 比对两组初始请求，D2 检查未绑定聊天不会读其他目标私有内容。

## 3. Context and evidence

- [ ] 3.1 后端工程师在 `src/workflows/harness/` 和 DeepSeek 客户端补充输入估算、回合用量与有限预算，验证缺失用量、普通额度、超限和原截止。不得记录原始内容。
- [ ] 3.2 后端工程师依赖 3.1，在 `src/adapters/contextBridge.ts`、`src/orchestrator/harnessHost.ts`、`src/workflows/harness/` 和必要的 `src-tauri/src/context_reader.rs` 实现分段定位与覆盖。F1 检查目录、正文中后段、截断与真实取数，F2 检查取消、失效、撤权后零新增外发及证据门禁。

## 4. Memory and continuity

- [ ] 4.1 后端工程师在 `src/domain/`、`src/adapters/storageAdapter.ts`、`src-tauri/src/db.rs`、`src/orchestrator/confirmGateways.ts` 与 `dataPortability.ts` 区分建议、接受、启动、完成和评价。M2 核对一次干预多步去重、旧记录效果未知、双轨迁移与安全备份。
- [ ] 4.2 后端工程师依赖 4.1，在 `src/workflows/prompts.ts`、`consolidation.ts` 与 `src/orchestrator/` 统一检索、整理和失效语义。M1、M2 核对低频相关经验、拒绝原意、时效、删除后旧摘要和待审建议，检查自动整理素材不扩张。
- [ ] 4.3 后端工程师依赖 2.3 和 4.1，在 `src/domain/planHealth.ts`、`src/workflows/w2Machine.ts`、确认网关及双轨存储实现成果核对与过期保护。C2、P2 比较不同阻力和同投入不同成果，验证保持、调整、草案过期及账本不丢失。
- [ ] 4.4 后端工程师依赖 4.3，在 `src/orchestrator/` 的计时、护航、状态与窗口同步模块提供恢复依据和本步反馈。P3、G1 覆盖中断三周、有无进度、未结束计时、误报、拒绝和休息后步骤失效。

## 5. Integration and acceptance

- [ ] 5.1 前端工程师按已完成的 2–4 节接口在 `src/ui/` 的规划卡片、聊天室、资料提示、记忆与恢复界面联调。核对推荐直接出现、手改与确认、缺证提示、休息后自愿继续，保留现有入口。运行类型检查、构建及受影响测试。
- [ ] 5.2 后端工程师在对应模块单测和 `evals/` 补齐 D1、D2、C1、C2、P1、P2、P3、M1、M2、F1、F2、G1。运行 `npm run typecheck`、`npm run test`，涉及 Rust 时运行 Cargo 检查与受影响测试。分别报告模拟与获授权的实网评测，缺少实测时明确标记。
- [ ] 5.3 架构师在集成后验收浏览器与 Windows 桌面路径，组织自然中文盲评，记录启动耗时、必要选择次数、恢复、实际成果、拒绝率和用量的口径与证据。没有跨周试用数据时不声称已验证长期效果。
- [ ] 5.4 架构师对照最终交付同步根 README、必要的 AGENTS.md 与 `evals/README.md`，保持手记与历史原文不变。审核员并行独立只读终审需求、增量、设计、实现、测试和相关文档。
- [ ] 5.5 两路验收通过且所有交付项有证据后，架构师校验并归档变更，核对实际规格差异、归档后的相对引用及其他在办变更，运行 `openspec validate --all --strict`，按仓库分支和 PR 流程发布。
