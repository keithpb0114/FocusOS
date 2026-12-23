# Tasks

对应 [提案](./proposal.md) 与 [设计取舍](./design.md)，聚焦 v0.4 第二波 **「把一件事做下去（单任务连续推进）」**，验收围绕同一份持久化数据的跨日/重启完整链路（覆盖 [单任务方向第五节](../../../docs/Win-v0.4/single-task-direction.md#五用同一件事验收到底) 全部 7 组端到端场景）。由架构师统一勾选。

## 1. 设计审稿与契约冻结

- [x] 1.1 架构师依据最新 `docs/THOUGHTS.md`、`docs/Win-v0.4/single-task-direction.md` 与主人拍板，重写 `improve-execution-coaching` 提案、设计与 6 项增量规格，并针对审核员 11 项设计审稿意见逐条封死契约边界。
- [x] 1.2 审核员只读复审 `improve-execution-coaching` 全套文档，复核 11 项修订（显式推进态优先与删步不误完、轮廓 `in_progress`/锁定消费协议、独立 `TaskContinuationSnapshot` 与全入口 `plan_revision` 递增、预算与偏差基准同步、收尾展示态/收工手动找回与父目标归属、`HOME_TRIAGE` 单次 25s 协议与稳定指纹冷却、折叠+展开完整联网披露、`TASK_CONTINUE` 三档资料隔离、`linked_task_ids` 多关联与两端资料桥、可判别联合 schema 与 `task_messages` 原子提交矩阵、W2 三入口自然可达与彻底停用机械偏好累加）。
- [x] 1.3 架构师处理审稿意见，运行 `openspec validate improve-execution-coaching --strict`，冻结契约并开独立 git worktree 派工。

## 2. 后端：多段任务模型、双轨存储、资料多关联与连续状态机

- [x] 2.1 后端工程师在 `src/domain/entities.ts`、`src/domain/context.ts`、`src/domain/taskContinuity.ts`、`src/adapters/storageAdapter.ts`、`src/adapters/contextBridge.ts`、`src-tauri/src/db.rs`、`src-tauri/src/db/tests.rs`、`src-tauri/src/context_reader.rs` 与 `src/orchestrator/dataPortability.ts` 实现：
  - `Task` 新增可选字段（`goal_note`、`outline` 含 `planned`/`in_progress`/`done`/`skipped`、`progress_state`、`snoozed_date`、`last_adjustment_note`、`last_engaged_at`、`task_messages` 近 8 条、`plan_revision`）的 SQLite 幂等迁移、Browser 存储与备份导入导出（旧库/旧备份兼容、递归凭据校验、导出不含路径/密钥/图片二进制）；
  - `ContextSourceMeta.linked_task_ids` 全链路双轨实现（`db.rs`、`context_reader.rs`、`contextBridge.ts`、`storageAdapter.ts`、`dataPortability.ts`），支持多任务共享不静默覆盖、重连保留、删任务级联解绑、导入过滤无效任务且不恢复本机文件授权；
  - 统一纯函数 `effectiveProgressState`（显式推进态优先于旧库推导）、`effectiveLastEngagedAt`、`isEligibleHomeTask`（核验父目标 active 且父阶段 active 并归属匹配）与 `selectHomeCandidates`（分离主动推荐集合与今日已收工手动找回集合、含删光步可恢复入口、3 天中断判定与客观事实短理由）；
  - 双轨全入口递增 `plan_revision`（含开表、0 秒暂停、全额扣时、手动增删改完成、W2、重评、续推与轮廓编辑）；
  - 双轨原子写入命令：`commit_continue_task`（独立 `TaskContinuationSnapshot`、拒绝 `pending_split`、`append_segment` 限无剩步且 `sort_order` 严格大于历史最大值并同步预算与偏差基准、`adjust_remaining` 限有剩步并同步预算基准、`update_outline` 锁定历史 `done`/`skipped` 并处理无剩步状态转换、`finish_task` 标 `skipped` 移出推荐，确认同事务成对追加 `task_messages` 留近 8 条）、`snooze_task_for_today`、`save_task_messages`；
  - 修正末步完成（自动结算 `in_progress` 轮廓为 `done`，有 `planned` 进 `segment_done`、无则 `completed`）、删步（`in_progress` 轮廓退回 `planned` 绝不误标 `done`/`completed`）与手动加步/追加（同步恢复 `status='active'` & `progress_state='active'`）；补齐双轨 TS 单测与 Rust DB/资料桥测试（含未展开阶段与无效父子组合）。

## 3. 后端：单任务续推、三档资料授权、首页单次轻梳理与 W2 清理

- [x] 3.1 后端工程师在 `src/workflows/schemas.ts`、`src/workflows/frameValidator.ts`、`src/workflows/skills/singleTask.ts`、`src/workflows/prompts.ts`、`src/workflows/taskContinue.ts`、`src/workflows/homeTriage.ts`、`src/workflows/w2Machine.ts` 实现：
  - `action_card` 支持可选 `outline` 与 `goal_note`（小事不强造多段，多段事给第一段 + 后续轮廓）；
  - `TASK_CONTINUE` 工作流与 `task_continue_reply` 严格可判别联合 schema（`frameValidator.ts` 补齐嵌套 `proposal.steps` 步骤数/分钟/节奏校验，禁止非法跨字段），上下文区分 `[系统记录]`、`[任务内近 8 条对话]` 与授权资料；
  - `HOME_TRIAGE` 独立单次非工具 JSON 协议（不走多轮探索与格式修复，25 秒硬截止，严格候选句柄映射与 Zod 校验）；
  - `w2Machine.ts` 移除第二次卡住强制四选一返回 `null` 门槛，允许空原因一键拆小或任意自然语言。
- [x] 3.2 后端工程师在 `src/orchestrator/confirmGateways.ts`、`src/orchestrator/harnessHost.ts`、`src/orchestrator/useFocusStore.ts`、`src/orchestrator/distractionGuardController.ts` 实现：
  - 首次单任务确认原子落盘 `outline`/`goal_note` 并幂等追加选中持久资料的 `linked_task_ids`（临时挂载绝不转永久）；`confirmTaskContinueProposal` 防重入锁与三点快照校验（发前采样 → 展示前复核 → 事务原子提交）；
  - 单任务统一对话串行入口（待确认草案期间发新消息先丢弃旧草案）、用户输入与助手内容均先递归凭据校验再脱敏、`task_messages` 提交矩阵与纯答疑写盘取消回滚临界区（纯答疑成对保存、写盘期取消/撤权/删任务/导入同 ID 原子回滚、带草案仅确认后写入、取消/拒绝/过期不写入也不写记忆）；
  - 三档严格资料授权隔离（`TASK_CONTINUE` 默认 `allowLibraryAccess = false`：普通对话 0 读文件、仅附件只读附件、点「帮我看看最新进展」才核验权限合并读取且守 8 份/4 图上限、证据门禁与撤权丢弃）；
  - 首页收尾展示态（`justFinishedTaskId`）、手动切换锁定与 `HOME_TRIAGE` 完整状态机（发前/回包/点击三点完整指纹与代次复核、有界指纹表防 A→B→A 切页重发、5 分钟失败/中止冷却、前台可见性与全占用守卫、候选变化立即失效旧提示、切页/隐藏/撤权/删任务/清空/导入中止丢弃）；
  - `PillView` 区分 `segment_done` 与 `all_done`，微条末步退出保留 `segment_done`；彻底移除主窗/拉回卡/微条三处向 `execution_preferences.resistance` 机械累加长期偏好计数的路径（保留历史查看与 W2 拆细组记账）；
  - 更新旧契约断言测试（`workflows.test.ts:88`、`orchestrator/goal.test.ts:110`、`windowSync.test.ts:89–93`），补齐 7 组端到端核心场景、三档授权、三入口取消/失败/重复提交、0 秒暂停/全额扣时过期快照及 `HOME_TRIAGE` 竞态单测。

## 4. 前端联调与评测补齐

- [x] 4.1 前端工程师在 `src/ui/`（`main.tsx`、`PlanCards.tsx`、`GoalTree.tsx`、`MaterialLibrary.tsx`、`styles.css`）实现（不新增页面、不扩充设置页偏好表单、不新增独立“帮我决定”按钮）：
  - 单任务行动卡确认时支持一行可展开、可编辑的「后续轮廓」；
  - 首页「此刻」只接一件事：展示当前主推荐与客观事实短理由、收尾展示态并排呈现「今天先到这」与「趁热拆下一段」、整件事完成态自然结束附低强调「还有后续？」、底部一行折叠展示其余待续（含「可直接继续 / 需续拆」与独立「今天先到这」手动找回分区）；
  - 卡片内统一单行轻量输入框（可附模型给的 0–2 语境建议气泡，无则不显示；存在关联可用资料时提供「帮我看看最新进展」轻按钮），支持纯文字回应、可编辑差异确认卡（明确标出保留/改动/跳过不算完成及依据进展标完成提示）与近 8 条任务内对话轻柔展开/收起；
  - 后台 `HOME_TRIAGE` 梳理完毕后在主卡片下方呈现轻柔提示条（「切过去看看」「先做眼前这件」及来源微注「依据任务摘要梳理 · 可在设置关闭 AI 联网」），绝不自动抢占画面；
  - 桌面微条区分「这一段完成了」与「这个任务全部完成了」；规划箱 `GoalTree` 同步展示 `segment_done` 与续拆入口；`SplitPanel` 在主窗/拉回卡/微条三入口均默认开放自然输入与一键「帮我拆小」（轻提示语点击仅填入输入框）；资料库支持查看与多任务关联管理；
  - 按 `privacy-storage` 增量同步更新设置页 `src/ui/main.tsx` 的**折叠态简短披露**与**展开详情**（完整保留既有条款，补充首页多件待续轻梳理范围、费用及两开关作用）；
  - 运行 `npm run typecheck`、`npm run build` 及受影响测试。
- [x] 4.2 后端工程师在 `evals/` 补齐单任务连续推进评测用例（首次大/小事体量区分、跨天 15 分钟微调、完成一段收工与续拆、隔周点击查资料诚实证据与更正、首页多件待续轻梳理），运行 `npm run typecheck`、`npx tsc --noEmit -p evals/tsconfig.json`、`npm run test`、`cargo check`、`cargo test` 并如实区分模拟与实网结果。

## 5. 两路全局验收、文档同步与归档发布

- [x] 5.1 架构师完成浏览器与桌面路径全局集成验收（围绕同一持久化任务跨日/重启验证全部 7 组场景），同步更新 `README.md`（去除“零后台耗额度”过时表述，补齐三类联网触发与两开关边界）与 `evals/README.md`（严禁改动 `docs/THOUGHTS.md`）。
- [x] 5.2 审核员并行独立只读终审需求、规格、设计、实现、测试与文档一致性；如有问题按归属交回原工程师返修直至两路均通过。
- [x] 5.3 两路通过后，架构师执行 `openspec archive improve-execution-coaching`，核对合并差异并运行 `openspec validate --all --strict`，合入 `main`、推送远端、清理 worktree 与临时分支。
