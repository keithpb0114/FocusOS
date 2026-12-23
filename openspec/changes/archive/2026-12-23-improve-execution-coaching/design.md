# Design

## Context

第一波底座（`afa6e26`）已归档合入 `main`。本变更（v0.4 第二波）围绕 [单任务聚焦方向](../../../docs/Win-v0.4/single-task-direction.md) 与主人全部拍板意见，集中打磨「眼前的事」单任务持续推进闭环，严格遵循：
- **模型负责语义理解与自主判断**（体量估算、是否追问、纯答疑 vs 计划调整、0–2 条语境建议、多件待续的柔声推荐理由）；
- **Harness 负责以当前任务为范围打包事实与证据**（严格区分系统记录、用户自述与资料只读证据，不默认越权读库）；
- **确定性工程负责守住状态真相、轮廓消费、账本安全、权限边界与并发防线**（不堆机械正则、不堆固定问卷按钮）。

## Goals / Non-Goals

- **Goals**：用同一个持久化 `Task` 身份，把“首次提出 → 分段执行 → 当天收工/趁热续拆 → 自然语言纠偏/卡住解困 → 跨天/隔周恢复（点击后按需看关联资料）→ 自然完成”端到端跑顺，实现跨午夜、微条完成退出和重启均不断档。
- **Non-Goals**：不新增独立页面、设置表单或独立“帮我决定”按钮；不重做长期目标与理清思绪；不引入暂停手写便签、重评三选一按钮、干预五态与 7 天归因、用户 Token 看板、整书深读扩容、本地文件版本库或护航策略升级；不放宽工具 3,500/18,000 字与 150 秒整轮截止。

## Decisions

### 1. 同一任务的多段连续模型、状态真相与轮廓消费协议（`src/domain/entities.ts`、`src/domain/taskContinuity.ts`）

- **`Task` 扩展可选持久化字段（向后兼容旧库与旧备份）**：
  ```ts
  export type TaskProgressState = 'active' | 'segment_done' | 'completed'

  export interface TaskOutlineItem {
    id: string // 稳定 UUID，程序校验唯一性
    title: string // 1–60 字
    status: 'planned' | 'in_progress' | 'done' | 'skipped'
  }

  export interface TaskDialogueMessage {
    id: string
    role: 'user' | 'assistant'
    content: string // 1–600 字，先递归凭据校验再脱敏裁剪
    created_at: number
  }

  // 在 Task 上新增（均可选，旧记录缺失按兼容规则推导）：
  goal_note?: string | null
  outline?: TaskOutlineItem[]            // 最多 8 项，至多 1 个 in_progress；小事为空数组，绝不自动展开成待办
  progress_state?: TaskProgressState     // 显式持久化推进态
  snoozed_date?: string | null           // 「今天先到这」本地日期 YYYY-MM-DD
  last_adjustment_note?: string | null   // ≤ 160 字，最近一次有依据的调整说明
  last_engaged_at?: number | null        // 最近一次有效推进时间戳（毫秒）
  task_messages?: TaskDialogueMessage[]  // 最多保留最近 4 轮（8 条），不存内部推理与工具原文
  plan_revision?: number                 // 任务全生命周期单调递增版本号（默认 0）
  ```
- **显式推进态优先于旧库推导（`effectiveProgressState(task, steps)`）**：主窗、微条、规划箱与工作区工具共用同一纯函数：
  1. 存在未删除且 `status !== 'completed'` 的微步骤 → `'active'`；
  2. 否则若 `task.status === 'pending_split'` → `'active'`；
  3. 否则若 `task.progress_state` **已显式存在**（`'active' | 'segment_done' | 'completed'`）→ **直接采用显式值**（彻底避免“完成第 1 步后删掉第 2 步、显式保持 `active` 却被重新推成 `completed`”的冲突）；
  4. 仅当 `task.progress_state === undefined`（旧库/旧备份缺字段）时执行向后兼容推导：旧 `task.status === 'completed'` → `'completed'`；否则若 `outline` 含 `'planned'`/`'in_progress'` 项 → `'segment_done'`；否则若有已完成步 → `'completed'`；否则 `'active'`。
- **无剩余步骤但未结束的可恢复入口**：当 `effectiveProgressState` 为 `'active'` 且无剩余步骤（如删光步骤、或完成部分后删除末步），或为 `'segment_done'` 时，统一归入首页 `needs_continuation` 分类，提供明确恢复入口（对话重拆/续拆、手动新增步骤或标记完成）。
- **轮廓消费协议（确定性归并，防重复推荐与伪造完成）**：
  - 首次 `action_card` 确认落盘时：若含 `outline`，全部初始化为 `'planned'`（代表后续待推进的段；首段本身已在当前步骤中执行），分配唯一 UUID。
  - **展开某轮廓项（`append_segment`）**：仅适用于**当前无剩余未完成步骤**（`remaining_steps.length === 0`）的非 `pending_split` 任务（覆盖 `segment_done`、删光步的 `active` 与 `completed` 后的「还有后续？」追加）；仍有剩余未完成步骤时一律走 `adjust_remaining` 或 `update_outline`（彻底避免预算遗漏剩余步或产生双 `in_progress` 轮廓）。可选携带 `target_outline_id`（程序校验存在且为 `'planned'`）；未指定但存在 `'planned'` 项时默认选中首个 `'planned'` 项；确认提交时程序将其置为 `'in_progress'`（同一任务至多 1 个 `'in_progress'` 项），并按新步骤 `sort_order` **严格从 `max(该任务全部历史微步骤含已删/已完成 sort_order) + 1` 递增**追加。若是整件事完成后从「还有后续？」追加，可按需追加 1 个 `'in_progress'` 项或纯追加步骤。
  - **末步完成自动结算**：当任务完成当前最后一步（计时结算带 `completed_at` 或手动 `complete`）且无剩余未完成步骤时：
    - 程序自动将当前 `'in_progress'` 轮廓项（如有）置为 `'done'`；
    - 再检查剩余 `outline` 是否仍含 `'planned'` 项：有 → 置 `progress_state = 'segment_done'`（保持 `task.status = 'active'`）；无 → 置 `progress_state = 'completed'`、`task.status = 'completed'`；
    - 同步更新 `last_engaged_at = completed_at` 与 `plan_revision + 1`。
  - **程序校验模型提案中的 `outline` 修改与 `update_outline` 状态矩阵**：
    - 既有 `'done'` 与 `'skipped'` 项均由程序锁定保留（稳定 ID，**均不得被模型静默删除**；`'done'` 不可退回，`'skipped'` 不可被模型直接标 `'done'`，仅用户显式恢复为 `'planned'` 后才可重新推进）；
    - 模型不得在 `append_segment` / `adjust_remaining` 中凭空把未执行 `'planned'` 项标为 `'done'`；仅在 `update_outline` 且用户刚告知“外部已完成”时，允许模型提议标 `'done'` 并在差异确认卡中明确提示「依据你刚补充的进展标记为已完成」，经用户确认后生效；
    - 新增轮廓项由程序生成唯一 UUID，总长度不超过 8 项且全表 ID 唯一；
    - **`update_outline` 在无剩余步骤（`remaining_steps.length === 0`）时的确定性状态转换**：更新后若 `outline` 含 `'planned'` 项 → 同步置 `progress_state = 'segment_done'`、`task.status = 'active'`（包含从 `completed` 新增了 `planned` 项重新变为可续拆）；若更新后不再含 `'planned'` 与 `'in_progress'` 项且原为 `'segment_done'`（如跳过了最后一个计划项）→ 自然转为 `progress_state = 'completed'`、`task.status = 'completed'`；若原为删光步的 `'active'` 且未显式结束 → 保持 `'active'`。
- **其他确定性状态转换**：
  - **删除步骤**：删除当前段最后一个未完成步骤或删光全部步骤时，**绝不将任务标为 `'completed'`，也绝不将 `'in_progress'` 轮廓自动结算为 `'done'`**——若存在 `'in_progress'` 轮廓项，自动将其退回 `'planned'`（保留为待续，避免误算成果或卡死续拆）；之后有 `'planned'` 项则置 `progress_state = 'segment_done'`、无则显式保持 `progress_state = 'active'` 与 `task.status = 'active'`，完整保留全部 `step_sessions` 账本；
  - **手动新增步骤 / 完成后追加**：对 `completed` 或 `segment_done` 任务手动 `add` 步骤或确认 `append_segment` 时，原子同步恢复 `task.status = 'active'`、`progress_state = 'active'`、`snoozed_date = null`、`plan_revision + 1`；
  - **微条完成末步反馈**：`PillView` 扩展 `mode: 'segment_done'` 区分 `'all_done'`；当任务进入 `segment_done` 时微条提示「这一段完成了」（提供「回主窗」「收起」），直接收起或退出应用后任务持久化状态仍为 `segment_done`，重启可无缝找回；
  - **今日收工（`snooze_task_for_today`）**：写入 `snoozed_date = toLocalDateString(now)`，同时清除 Store 中的 `selectedTaskId` 与 `justFinishedTaskId`（绝不让旧选择绕过收工排除），不改 `progress_state` 与 `last_engaged_at`；跨本地午夜自动失效。
  - **3 天较长中断计算**：`effectiveLastEngagedAt(task, steps, sessions)` 取 `task.last_engaged_at`、最近完成步 `completed_at`、`task.last_progress_at` 与最近 `step_sessions.ended_at` 的最大值；仅按该任务自身判断 `now - lastEngagedAt >= 3 * 86400_000`。

### 2. 独立续推联合快照、`plan_revision` 递增规则与偏差基准同步

- **全入口递增 `plan_revision`**（浏览器 `storageAdapter.ts` 与 SQLite `db.rs` 双轨完全同义）：
  以下针对某任务的任意写入，均在同一事务内执行 `plan_revision = plan_revision + 1`：
  1. 新建/启动该任务任一步计时（`upsert_active_timer` 首次开表，防“原本 paused 的步开表又 0 秒暂停不改有效秒数”绕过快照）；
  2. 计时结算（`settle_timer_sessions`，含 0 秒暂停、全额扣除走神、完成步）；
  3. 手动完成/新增/编辑/删除微步骤、修改任务标题或背景（`change`）；
  4. W2 原位拆细（`commit_w2_split`）、旧重评（`commit_replan_task` / `acknowledge_plan_review`）；
  5. 续推写入（`commit_continue_task`）及手动编辑轮廓。
- **独立的 `TaskContinuationSnapshot`（不复用仅限 `status='active'` 的旧 `TaskReplanSnapshot`）**：
  ```ts
  export interface TaskContinuationSnapshot {
    task_id: string
    status: TaskStatus
    progress_state: TaskProgressState
    plan_revision: number
    remaining_step_ids: string[]
    completed_step_ids: string[]
    outline_signature: string
  }
  ```
  - **三点校验与适用边界（严格隔离长期目标 `pending_split`）**：
    - `TASK_CONTINUE` 与 `commit_continue_task` **仅适用于 `task.status !== 'pending_split'` 的已展开任务**；长期目标下 `status === 'pending_split'` 的待展开任务仅走既有 `expandTask` 展开入口，严禁经 `commit_continue_task` 变为可执行或完成。
    - 续推请求**发出前**采样 `base_snapshot` → 收到回复**展示差异卡前**比对最新状态（过期则不展示陈旧草案并提示任务已变动） → 确认**双轨事务提交时**原子复核 `task` 未删、`task.status !== 'pending_split'`、无该任务活动计时、`plan_revision` 与快照完全一致且满足对应操作合法前置态：
      - `append_segment`：合法前置态为 **`remaining_steps.length === 0`**（覆盖 `segment_done`、删光步的 `active` 与 `completed` 后的「还有后续？」追加）；
      - `adjust_remaining`：合法前置态为 **`remaining_steps.length > 0`**（存在可替换的未完成步骤）；
      - `update_outline`：合法前置态为任意未删非 `pending_split` 推进态；
      - `finish_task`：合法前置态为 `progress_state !== 'completed'` 且非 `pending_split`。
- **续拆与调整后的预算与偏差基准同步（防止把上一段正常耗时误判成下段超时）**：
  - 计算当前已完成有效投入分钟 `doneMin = Math.ceil(effectiveTotalSec / 60)`；
  - `append_segment`：原子更新 `expected_total_min = doneMin + sum(newSteps.est_minutes)`（历史 `step_sessions` 不动），并重置本轮偏差基准：`replan_baseline_at = now`、`replan_baseline_splits = split_event_count`、`stalled_replan_streak = 0`、`last_progress_at = now`、`last_progress_splits = split_event_count`、`last_progress_effective_sec = effectiveTotalSec`；
  - `adjust_remaining`：同样更新 `expected_total_min = doneMin + sum(newSteps.est_minutes)` 并同步刷新上述重评基线字段，与现有 `commit_replan_task` 口径保持一致。

### 3. `TASK_CONTINUE` 协议、三档资料授权与 `task_messages` 原子提交矩阵

- **首次单任务 `action_card` 扩展**：新增可选 `outline?: { title: string }[]`（0–8 项，每项 ≤ 60 字）与可选 `goal_note?: string`（≤ 300 字）。小事不填 `outline`；多段事给第一段 2–6 步 + 一行可编辑后续轮廓。
- **`task_continue_reply` 严格可判别联合 Schema（`src/workflows/schemas.ts` + `src/workflows/frameValidator.ts`）**：
  - `reply`: `string`（≤ 400 字）；`suggestions`: `string[]`（0–2 条，各 ≤ 24 字）；`memory_note`: 可选 `MemoryNote | null`；
  - `proposal`: `null | undefined` 或 `z.discriminatedUnion('kind', [...])`：
    - `kind: 'append_segment'`：必填 `summary`（≤ 140 字）与 `steps`（2–6 步，2–60 整数分钟，经 `frameValidator.ts` 与确认网关双重校验当前用户节奏预设），可选 `target_outline_id`、`outline`（程序校验合法转换）、`adjustment_note`（≤ 160 字）；
    - `kind: 'adjust_remaining'`：必填 `summary` 与 `steps`（2–6 步，同样经节奏与分钟校验），可选 `outline`、`adjustment_note`；
    - `kind: 'update_outline'`：必填 `summary` 与非空 `outline`，**严禁包含 `steps`**；
    - `kind: 'finish_task'`：必填 `summary`，可选 `adjustment_note`，**严禁包含 `steps` 与 `outline`**（由程序确定性软删剩余步并将未完成 `planned`/`in_progress` 轮廓标为 `'skipped'`，绝不标 `'done'`）。
- **外发上下文白名单（严格按当前任务组装）**：
  - `[系统记录]`：`title`、`background_summary`、`goal_note`、`progress_state`、`completed_steps: [{ title, completed_at }]`、`effective_total_min`、`remaining_steps: [{ title, est_minutes, status }]`、`outline: [{ id, title, status }]`、`last_adjustment_note`、`idle_days`（`>= 3` 时提醒先温和核实进度再建议）；
  - `[任务内近期对话]`：最近最多 4 轮（8 条）`{ role, content }`，**绝不附本地消息 ID 或时间戳**；
  - `[资料]`：严格遵守下文三档授权隔离。
- **`task_messages` 原子提交矩阵与取消线性化临界区（彻底防止未确认草案污染对话与记忆）**：
  - 同任务请求严格串行（在途时禁用该任务二次发送）；若同一任务已有未确认的 `proposal` 差异卡时用户继续在输入框发新消息，先明确丢弃旧未确认草案（不写入 `task_messages` 与 `memory_note`），再以最新快照发起新请求，确保单任务永远至多 1 个待确认草案。
  - 用户输入与模型返回的 `reply` / `proposal` 文本落盘前，均**先执行递归 `hasSensitiveCredential` 检查**（命中直接拒绝，绝不先裁剪藏凭据），通过后再做 `redactContext` 路径脱敏与 600 字截断。
  - **纯答疑（`proposal == null`）与写入取消临界区**：收到合法回复后，先核验请求未取消、未撤权（含撤权后重开）、任务未删且代次匹配；在 `save_task_messages` 持久化写入前后采用与现有聊天一致的线性化提交保护（记录 `prevMessages` 与 `committed` 标记）：若在写盘期间触发取消、撤权、删任务、清空或导入同 ID 备份，立即回滚恢复发送前 `prevMessages`（绝不残留未确认消息或记忆）；仅成功提交后成对保留最近完整 **4 轮（8 条）**并写入合法 `memory_note`（如有）。
  - **带 `proposal` 差异卡**：收到回复展示差异卡期间**不写入 `task_messages`、不写入 `memory_note`**；仅当用户显式点确认且 `commit_continue_task` 快照校验通过时，在同一原子事务内将本轮 `{ user, assistant: reply }` 成对追加进 `task_messages`（留近 8 条），确认成功后才写合法 `memory_note`；若用户取消/拒绝草案、草案因过期被拒、请求取消或断网失败，**绝不写入 `task_messages` 或 `memory_note`**。
- **三档严格资料授权隔离（`TASK_CONTINUE` 永远默认 `allowLibraryAccess = false`）**：
  1. **普通任务对话**（无本轮附件、未点核对）：`scope.sources = []`，`allowLibraryAccess = false`，**保证 0 次文件读取**（仅在提示中说明“有关联资料但用户尚未要求查阅，严禁假称读过”）；
  2. **仅附带本轮临时材料**（未点「帮我看看最新进展」）：`scope.sources` **仅含本轮显式附带材料**，**不含**任务关联的持久资料，`allowLibraryAccess = false`；
  3. **明确点击「帮我看看最新进展」**（可同时附本轮材料）：实时核验联网同意与每条 `linked_task_ids.includes(task.id)` 的持久资料可用性（`availability === 'ready'`，失效条目明确提示重新关联、绝不凭旧路径恢复），与本轮附件合并后严格遵守单回合 **最多 8 份 / 最多 4 张图片**上限（超限截断并提示），沿用既有必查证据门禁、3,500/18,000 字常规上限、150s 总截止、撤权中止与迟到丢弃；无旧版本依据时明确仅描述当前所见，绝不宣称知道精确差异或断言用户已掌握。

### 4. 独立任务资料多关联（`linked_task_ids`）与全链路双轨资料桥

- **多任务共享不静默覆盖**：在 `ContextSourceMeta`、`MaterialBackup`、`LibraryEdit`（`src/domain/context.ts`）新增 `linked_task_ids?: string[]`（去重有序，上限 20 项，避免单值 `linked_task_id` 静默顶掉旧任务关联）。
- **全链路覆盖**：同步更新 `src-tauri/src/db.rs`（`material_library` 幂等迁列 `linked_task_ids TEXT NOT NULL DEFAULT '[]'`）、`src-tauri/src/context_reader.rs`（编辑/重连保留与读写 `linked_task_ids`）、`src/adapters/contextBridge.ts`（编辑/重连/缓存同步 `linked_task_ids`）、`src/adapters/storageAdapter.ts` 与 `src/orchestrator/dataPortability.ts`。
- **原子绑定与生命周期安全**：
  - 首次确认单任务行动卡时，在 `commit_w1_single_task` 同事务中将本轮选中的**持久资料库条目 ID 列表**（仅 `persisted === true`；临时挂载材料绝不自动转持久）幂等追加 `task.id` 到仍存在的条目 `linked_task_ids`（跳过并发已删条目，绝不复活已删资料）；
  - 删除任务时在同事务从各资料 `linked_task_ids` 移除该 `task.id`，不删除资料条目与外部原文件；
  - 备份导出含 `linked_task_ids`（不含本机路径、密钥与图片二进制）；导入时自动过滤不存在或已删任务 ID，且绝不恢复本机文件授权。

### 5. 首页「此刻」：收尾展示态、主推荐与 `HOME_TRIAGE` 单次轻量协议

- **合法资格与三层隔离（`src/domain/taskContinuity.ts` 与 `harnessHost.ts` 共用 `isEligibleHomeTask`）**：
  - **合法资格**：`!task.is_deleted`；若 `task.goal_id != null`，对应 `goal` 必须存在、`!goal.is_deleted` 且 `goal.status === 'active'`；若 `task.stage_id != null`，对应 `stage` 必须存在、`!stage.is_deleted`、`stage.goal_id === task.goal_id` 且 **`stage.status === 'active'`**（严格排除 `unexpanded` 与 `completed` 阶段，与 `harnessHost.ts` 100% 一致）。
  - **首页渲染优先级**：
    1. 未结束计时恢复检查点（`waiting && active_timer_state`）永远第一；
    2. 正在计时步骤 / 未确认草案、拆细、重评、任务续推草案；
    3. **刚完成收尾展示态（`justFinishedTaskId` 内存态）**：在主窗完成任务最后一步进入 `segment_done` 或 `completed` 时设置（绝不清空并被其他可执行任务抢走！），展示本段成果卡（「今天先到这」「趁热拆下一段」）或完成卡（低强调「还有后续？」）；点收工、确认续拆、手动切任务、开表、新建规划或删任务时解除；
    4. **用户手动选定任务（`selectedTaskId`）**：仅当该任务仍合法且未删除时保持选择（点击「今天先到这」时立即清除 `selectedTaskId` 与 `justFinishedTaskId`）；
    5. **主动推荐主卡片（`activeCandidates`）**：合法、未 `completed`、且 `snoozed_date !== today`；按 `is_today_focus` + `effectiveLastEngagedAt` 降序（同分时 `executable` 优先于 `needs_continuation`），绝不虚构紧急度，附一句客观事实短理由；
    6. **底部折叠一行**：汇总除当前主卡外的其余 `activeCandidates`（标「可直接继续」/「需续拆或展开」）以及 `snoozedToday`（单独标注「今天先到这」分组，支持手动点击切回并继续）。
- **`HOME_TRIAGE` 独立单次无工具协议（`src/workflows/homeTriage.ts`）**：
  - **真正单次请求**：直接调用单次非工具 JSON 请求（**不走 `agentHarness` 多轮探索与格式修复重试**），总超时 **25 秒硬截止**，发前实时核验 `disclosure_accepted` 与 Key；
  - **候选句柄白名单与严格 Zod 校验**：输入仅传脱敏摘要 `candidates: [{ candidate_id: 'c1', title, goal_note, state, remaining_steps, next_outline, idle_days, is_today_focus }]` 与 `current_primary_id`、`today_effective_min`（不传任何文件正文、路径或记忆原文）；响应 Zod 校验 `recommended_candidate_id: string | null`（必须命中本轮 `candidate_id` 且不等于 `current_primary_id`）与 `reason: string`（≤ 80 字）；
  - **完整状态机、三点完整指纹复核与防切页重复计费**：
    - 稳定指纹 `triageFingerprint` 覆盖 `today` + 当前主卡 `id` + 全部有效候选的 `{ id, title, plan_revision, is_today_focus, progress_state, snoozed_date, remainingCount }`；
    - 维护有界指纹记录表 `triageHistory: Map<string, { status: 'pending' | 'settled' | 'dismissed' | 'aborted' | 'failed'; until?: number }>`（本会话至多保留最近 20 个指纹）：同一指纹一旦处于 `pending`、`settled` 或 `dismissed`，或因失败/超时/已外发后切页中止处于 **5 分钟冷却**，即使 A→B→A 切页回来也**绝不重复发请求计费**；
    - **三点完整复核（发前 → 回包展示前 → 点击切换前）**：三个节点均完整复核 `generation`、当前实时计算出的完整 `triageFingerprint`、当前主推荐 `id`、全部前台可见性与占用守卫（首页「此刻」处于前台且非托盘隐藏、非设置抽屉打开、无活动/待恢复计时、无草案/拆细/重评/续推/聊天/整理/护航占用、无 `justFinishedTaskId`、未手动切换锁定、已开联网、≥2 有效待续）；期间任务改名、改轮廓、改今日焦点、完成步骤或跨午夜均会导致指纹变化，立刻使旧提示失效并丢弃迟到回包；
    - **即时中止**：切页、隐藏托盘、手动切换、开表、撤回联网（含撤回后重开）、删任务、清空或导入备份均递增 `generation` 并 `abort()` 在途请求；
    - 点「切过去看看」仅切换 `selectedTaskId` 绝不自动开表；点「先做眼前这件」将该指纹标记 `dismissed`。
- **联网披露与 README 同步（`privacy-storage`、`src/ui/main.tsx`、`README.md`）**：
  - 完整保留现行 `privacy-storage/spec.md` 全部具体条款，在设置页**折叠态简短披露**、**展开详情**与 **`README.md`** 同步补充首页多件待续时的轻量梳理请求：
    - 折叠态简短披露（保存 Key 前后均默认可见）：
      > 保存 Key 会启用 AI 联网；主动使用 AI、默认开启的「每周自动整理」及首页多件待续时的轻量梳理均可能向 DeepSeek 发送数据并产生 API 费用。
    - 展开详情：保留主动使用（全量上下文 +「允许 AI 按需查阅资料库」）、每周自动整理（不读文件正文）、图片原样/长图分段不自动脱敏全部原句，新增说明“首页存在多件待续且空闲时，应用可能自动发一次轻量梳理（仅发脱敏任务摘要，不读文件正文，可能产生少量费用）”，并明确“关闭「每周自动整理」不影响主动调用与首页轻梳理；在设置页「AI 服务设置」关闭「AI 联网」才会停止全部新增外发”；
    - **主人已拍板无存量外部老用户**：不新增旧授权版本号或升级二次确认弹窗；统一以设置页折叠+展开披露与柔声提示条微注说明，继续沿用现有 `disclosure_accepted` 实时核验；
    - 同步更新 `README.md`（去除“零后台耗额度”过时表述，补齐三类联网触发与两开关边界）。

### 6. W2 解困三入口统一体验与彻底移除机械长期偏好累加

- **彻底移除全部机械偏好累加**：在 `useFocusStore.ts`（覆盖主窗、拉回卡、微条三处）停止所有点击卡住原因/拉回卡进入拆细时对 `execution_preferences.resistance` 的自动递增（保留设置页查看和删除历史数据的能力，保留 W2 确认成功后的 `split_event_count` 与 `source_split_group_id` 记账）。
- **三入口统一交互顺序（自然表达与一键拆小同时可达）**：
  - `requestW2`（`src/workflows/w2Machine.ts`）移除 `if (step.stuck_count >= 1 && !reason.trim()) return null` 的强制门槛；
  - 主窗「太难了，再拆小」、拉回卡「其实刚才那步卡住了，帮我拆小」、微条「卡住了」三入口统一进入 `SplitPanel`（不盲发请求也不锁死提交按钮）：输入框默认直接可见（「说说卡在哪了，不写也可以直接拆」），下方可选轻提示语点击仅填入输入框（不改长期偏好），「帮我拆小」按钮始终可直接点击；
  - 同步更新 `workflows.test.ts:88`、`orchestrator/goal.test.ts:110`、`windowSync.test.ts:89–93` 中断言旧强制四选一门禁和旧偏好累加的旧用例，并补齐三入口取消、失败与重复提交回归测试。

## Risks / Trade-offs

- **`plan_revision` 覆盖全入口的严谨性**：所有任务结构与执行变更入口必须双轨一致递增 `plan_revision`，否则快照可能漏判并发修改；通过双轨测试矩阵覆盖 0 秒暂停、全额扣时、删步、改步、W2、重评、续推与轮廓编辑。
- **单任务对话 8 条与主真相解耦**：严格坚持“带草案只有确认后才入 `task_messages`”，牺牲“保留被拒讨论原话”，换取绝对不把未确认计划误当历史事实的清晰真相。
- **首页轻梳理克制与透明**：通过严格前台可见性、≥2 候选、稳定指纹、5 分钟失败冷却、25 秒单次无工具上限与折叠/展开双披露，保证既带来“有人替你想了一步”的惊喜感，又不抢画面、不刷费、零偷跑。
