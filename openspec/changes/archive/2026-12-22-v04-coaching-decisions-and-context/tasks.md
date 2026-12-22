# Tasks

对应 [提案](./proposal.md) 与 [设计取舍](./design.md)，作为 v0.4 第一波底座收尾，覆盖验收场景 **D1、D2、C1、P1、M1**。由架构师按实际验收证据统一勾选。

## 1. 设计定稿与精简对齐

- [x] 1.1 架构师依据最新聚焦方向（`docs/THOUGHTS.md` 与 `docs/Win-v0.4/single-task-direction.md`）精简收口第一波提案、设计与增量规格：撤掉前端倾听条、取消首轮正则五槽计数改由模型判断、去掉本地中文意愿正则预判、移除记忆 48h/14d 数据库时效列。
- [x] 1.2 架构师将修订后的第一波 OpenSpec 同步至工作树 `feat/v04-wave1-coaching` 并通过 `openspec validate v04-coaching-decisions-and-context --strict`。

## 2. 第一波精简改造与验证（基于现有 worktree 成果收口）

- [x] 2.1 前端工程师撤回 `src/ui/ThoughtChat.tsx` 与 `src/ui/styles.css` 中第一波新增的倾听提示条改动（恢复与 `main` 一致），运行 `npm run typecheck` 与 `npm run build` 确认干净。
- [x] 2.2 后端工程师在 `feat/v04-wave1-coaching` worktree 完成三项精准精简并同步更新单测与 `evals/`：
  - 移除 `src/workflows/w1Machine.ts` 中的 `detectInitialGoalSlots` / `isFreshInitialGoalRequest` 正则拦截，让 `long_term_goal` 诊断期（第 0–4 轮未跳过时）放开 `['coach_turn', 'skeleton_card']` 交由模型按规则判断（保留 5 轮与跳过强制收敛、用户更正与事实胶囊），确保后续轮次不误拦，同步更新 `w1Machine.v2.test.ts` 与相关测试；
  - 移除 `src/domain/threadStance.ts` 中的 `explicitStance` 本地中文正则预判，由模型 `thread_stance` 自主更新意愿，保留 `ThoughtThread.stance` + `stance_revision` 双轨持久化、`setThoughtThreadStance`、切线程原归属、取消回滚（含助手写入期取消撤回模型意愿）与精简防旁路护栏；
  - 移除 `AiMemoryEntry` / `MemoryNote` / `storageAdapter.ts` / `db.rs` / `dataPortability.ts` / `memorySelector.ts` / `consolidation.ts` / `confirmGateways.ts` 中的 `freshness` / `expires_at` 48h/14d 时效字段与迁移，保留相关性优先检索、在途删改即时生效、整理 SHA-256 指纹双复核与跨目标防升格；
  - 同步更新受影响的单元测试、Rust DB 测试与 `evals/`（D1、D2、C1、P1、M1），运行 `npm run typecheck`、`npx tsc --noEmit -p evals/tsconfig.json`、`npm run test`、`cargo check`、`cargo test` 全部通过。

## 3. 两路终审与归档收尾

- [x] 3.1 架构师核对全部改动、构建、测试与文档（`README.md`、`evals/README.md`），确认无残留废弃字段、无越界改动 `src/ui/` 或 `docs/THOUGHTS.md`。
- [x] 3.2 审核员复审并完成 `v04-coaching-decisions-and-context` 独立只读全局终审，确认无阻塞问题并 `APPROVE`。
- [x] 3.3 两路通过后，架构师执行 `openspec archive v04-coaching-decisions-and-context`，核对合并差异并运行 `openspec validate --all --strict`，合入 `main`、推送远端并清理第一波 worktree 与临时分支，随即进入第二波单任务连续推进的 OpenSpec 修订与审稿。
