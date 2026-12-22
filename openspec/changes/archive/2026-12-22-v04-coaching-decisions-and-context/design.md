# Design

## Context

本变更作为 FocusOS v0.4 第一波底座收尾，落定以下四项精简收敛后的高价值工程与 Prompt 底座：

1. **展开丢约束**：`requestExpandStage` / `requestExpandTask` 补齐 `horizon`、`weekly_budget_min`、`feasibility_note`、`timeframe`、`milestone`、`rhythm` 及近期进展，并在展开前核验实体归属与删除态。
2. **长聊丢边界**：`ThoughtThread` 独立维护交流意愿 `stance`，脱离最近 20 条消息窗口持续生效，同时不堆本地中文正则预判、不加前端常驻提示条。
3. **记忆挤出相关经验与整理隔离**：统一相关性优先排序器、在途删除/更正即时生效、每周整理基于发送前指纹双复核与跨目标防升格；移除 48h/14d 数据库时效列，改由 Skill 语义避免将临时状态写入长期记忆。
4. **场景化 Prompt/Skill 与交还模型判断**：CHAT 不再预载 `domainPlaybooks` 与规划版 `firstPrinciples`；长期目标诊断期取消脆弱的中文正则计数，允许模型在规则约束下自主决定追问或出图，且后续轮次不误拦已放开的路线。

## Goals / Non-Goals

- **Goals**：在不破坏现有四层实体、确认网关、离线计时与隐私红线的前提下，将高质量通用底座干净收尾归档，为第二波单任务连续推进提供清晰基线。
- **Non-Goals**：本波**不**改动 `src/ui/`（不加聊天室倾听提示条、不加独立决策按钮、不扩充设置页偏好表单）；**不**新增 `AiMemoryEntry` 的数据库时效列（`freshness`/`expires_at`）；**不**使用中文正则替代模型做长期目标槽位计数或聊天意愿预判；**不**放宽工具 3,500/18,000 字上限或 115s/150s 超时。

## Decisions

### 1. 长期目标放开模型自主判断与单任务主动推荐（`src/workflows/w1Machine.ts`）

- **取消正则槽位计数，交还模型判断且后续轮次不误拦**：
  - 在 `coachFrames(s, skip)` 的 `long_term_goal` + `diagnosing` 分支中：
    - 当 `skip || s.diagnosisTurns >= 5` 时，状态机确定性收敛为 `['skeleton_card']`；
    - 否则（包括首轮与第 1–4 轮后续诊断）统一返回 `['coach_turn', 'skeleton_card']`，不再依赖本地正则硬数或因某槽未填而在后续轮次把已经信息充分的路线重新拦回。
  - 保留 `knownSlots`、`beliefs`、`userEditedBeliefs`、`userRemovedBeliefKeys`、`pendingCorrections` 的全部用户更正与事实胶囊机制；
  - 由 `longTermGoal` Skill 与 Prompt 规则明确约束：缺少两项及以上关键规划依据时先用 `coach_turn` 澄清最改变路线的缺口；已给全五项（或仅缺非关键一项）且无硬冲突时直接给出可编辑路线图与推荐阶段；存在期限与达标线明显冲突且用户未表态让步时，优先用 `coach_turn` 说明代价并由用户拍板。
- **单任务规划（`single_task`）**：
  - 维持 `diagnosisTurns < 3` 时允许 `['action_card', 'coach_turn']`，强化 Prompt 契约：已知材料、前置条件与时间约束足够时直接给可编辑行动卡并排序第一步；只在缺口会实质改变做法时提一个关键问题；用户更正前置事实或截止日后更新受影响步骤并保留其余手改。

### 2. 跨阶段展开继承完整约束与运行时作用域候选查询（`src/workflows/w2Machine.ts`、`src/orchestrator/harnessHost.ts`、`src/orchestrator/useFocusStore.ts`）

- **展开前归属与删除态核验（`useFocusStore.ts`）**：
  - `expandStage(goalId, stageId)` 与 `expandTask(goalId, taskId)` 构造请求前严格核验：`goal` 存在且 `!goal.is_deleted`；`stage` 存在、`!stage.is_deleted` 且 `stage.goal_id === goal.id`；`task` 存在、`!task.is_deleted`、`task.goal_id === goal.id` 且所属 `stage` 有效匹配。任意归属不符或已删除时拒绝发起展开请求。
- **展开初始请求直接注入约束（`w2Machine.ts`）**：
  - `requestExpandStage` 与 `requestExpandTask` 直接带入 `goal`（`title`、`background`、`horizon`、`weekly_budget_min`、`feasibility_note`、`created_at`）、`stage`（`title`、`timeframe`、`milestone`、`rhythm`、`status`）、同目标未删除阶段进度与调用方传入的近期进展摘要；缺失字段保持 `null`，绝不跨目标补齐或重算相对期限。
- **工作区只读工具权限由可信运行时 `scope` 决定（`harness/types.ts`、`harness/tools.ts`、`harnessHost.ts`）**：
  - `HarnessScope` 携带可信运行时字段 `workflow` 与 `preloadedGuideTopics`；`tools.ts` 始终以可信 `scope.boundGoalId` / `scope.boundTaskId` 为权限边界，`include_bound_detail` 仅控制展示详情。
  - `inspect_workspace_state` 支持 `include_action_candidates?: boolean`，严格覆盖五种边界且禁止非法降级：
    - 双绑定（目标+任务）取交集；
    - 仅绑定目标限该目标；
    - 仅绑定任务（独立单任务 W2 / REPLAN_TASK）严限该任务，禁止降级为全局候选；
    - 无效绑定（实体不存在或已删）返回空结果，禁止降级为全局候选；
    - 真正无绑定时仅返回公开活跃任务的精简可执行候选与今日负荷，绝不泄露跨目标 `goal` 记忆或未授权资料。

### 3. 线程独立交流意愿状态（交由模型识别）与双轨持久化（`ThoughtThread.stance`）

- **领域模型（`src/domain/entities.ts`、`src/domain/threadStance.ts`）**：
  ```ts
  export type DialogueStanceMode = 'listen' | 'advise' | 'balanced'
  export interface ThreadStance {
    mode: DialogueStanceMode
    note?: string // ≤ 80 字，经 redactContext 与凭据检查
    source: 'user' | 'model'
    revision: number // 单调递增非负整数，仅由显式 setThoughtThreadStance 递增
    updated_at: number
  }
  ```
  在 `ThoughtThread` 增加可选 `stance?: ThreadStance | null` 与 `stance_revision?: number`（旧记录与旧备份缺失按 `null` / `0` 兼容）。
- **去掉本地中文正则预判，交还模型自主识别**：
  - 移除 `explicitStance` 本地中文正则预判；用户通过自然对话表达“先听我说”或改口“你直接给建议吧”时，由模型结合完整语境在 `thought_reply.thread_stance` 中返回最新意愿并随回复原子落盘。
  - 保留 Store 显式方法 `setThoughtThreadStance(threadId, next)` 与 `stance_revision` 版本防线：
    - `stance_revision` 仅在显式调用 `setThoughtThreadStance` 时递增，模型写入 `thread_stance` 不递增 `stance_revision`；
    - **切线程保持现行原归属行为**（兼容 `useFocusStore.v2.test.ts`），仅在删除、取消、清空、导入或请求代次失效时丢弃迟到回复；
    - 回复提交时仅当 `latest.stance_revision === sentStanceRevision` 才采纳模型返回的 `thread_stance`；
    - 取消/失败回滚时沿用完整消息窗口与淘汰第 21 线程回滚，仅当 `latest.stance_revision > sentStanceRevision` 时保留期间显式操作结果，否则恢复至发送前 `prevStance` 与 `prevRevision`（确保助手携 `thread_stance` 写入期间取消时与消息一起干净撤回）。
- **外发边界与防旁路升格**：
  - `requestThoughtChat(messages, prefs, memories, stance)` 将有效 `stance` 以 `{ mode, note }`（不含本地时间戳、revision 或 ID）作为独立顶层 `thread_stance` 外发，`messages` 仍严格截取末尾 20 条（本地至多 40 条）。
  - Prompt 严禁将临时交流意愿写入 `memory_note` 或 `profile_suggestion`；代码侧保留极简防护（不堆脆弱否定正则），并确保 `ThreadStance` 永不进入 `ai_memories`、`user_profile` 或每周整理素材。
- **双轨存储与前端**：SQLite `thought_threads` 幂等迁移增加 `stance TEXT`、`stance_revision INTEGER NOT NULL DEFAULT 0`，Browser 与 `dataPortability.ts` 同步支持并做结构/凭据校验；**不新增前端倾听提示条**。

### 4. 场景化 Prompt/Skill 分层组装与去重（`src/workflows/prompts.ts`、`src/workflows/skills/`、`src/workflows/harness/tools.ts`）

- `brain_dump`（CHAT）不再预载 `domainPlaybooks` 与规划版 `firstPrinciples` 全文，改为核心常驻规则 + 倾听与思绪整理指引 + 按需方法目录；
- `single_task` / `long_term_goal` / `replan_*` 保留精炼核心规则，领域范例拆分为按需可查的独立模块（`playbook_language`、`playbook_learning`、`playbook_creation`、`playbook_engineering`、`playbook_errand`），锁定 `taskType` 时只内联对应单一领域摘要；
- 保留原 6 个 `CognitiveTag` 枚举与旧 topic 别名，新增第一批 6 个行为科学按需 Skill（`action_resistance`、`motivational_interview`、`gradual_start`、`evaluation_anxiety`、`choice_overload`、`interruption_recovery`）；
- 通过 `canonicalGuideTopic` 别名映射与 `scope.preloadedGuideTopics` 预置 `seen`，防止旧别名或已预载正文重复返还；工具 3,500/18,000 字与 115s/150s 上限保持不变。

### 5. 相关性优先记忆检索、在途删改生效与安全整理（`src/domain/memorySelector.ts`、无新增时效列）

- **不新增数据库时效列**：保持 `AiMemoryEntry`、`ai_memories` SQLite 表结构与备份 Schema 干净不变（移除 `freshness` / `expires_at`）；由 Prompt 与 Skill 语义区分长期偏好与当日临时状态，临时疲惫只影响当轮情境、不写入 `ai_memories`，同时正向具体描述经验并准确保留拒绝原意（仅拒绝某方法时不编造未表达替代偏好）。
- **相关性优先检索与在途删改即时生效**：
  - `selectRelevantMemories` 供自动注入与 `search_past_memories` 共用：先硬过滤作用域、目标绑定（`goal` 仅限当前 `boundGoalId`）与敏感凭据，再按中英文词元 + 中文双字 bigram 相关性为主排序（低频强相关严格优先于高频无关），同分按近期更新与 `Math.log1p(use_count)` 排序；
  - `harnessHost.ts` 的记忆工具查询实时读取最新 Store 记忆，确保用户在途删除、更正或清空记忆对后续工具调用即时生效。
- **每周整理来源指纹与跨目标防升格**：
  - `selectMemoriesForConsolidation` 仅选未删除活跃目标与非目标有效记忆并按 `goal_id` 分组，不扩大自动整理发送素材范围；
  - `ProfileConsolidationProposal` 可选记录发送前 SHA-256 `source_memory_fingerprints`；在生成提案落盘前与确认应用前双复核：① 任一相关源记忆被删除或内容/更新时间变更时保守拒绝整组 `memory_ops`；② 校验来源与输出作用域，保守拒绝跨目标合并或把目标私有记忆升格为全局经验，保留合法同目标合并与纯非目标合并。

## Risks / Trade-offs

- **取消正则五槽拦截与本地意愿预判后依赖模型遵守规则**：收益是彻底消除脆弱正则的误判翻车与维护负担，符合“模型负责语义理解、程序负责守住真相与安全边界”的原则；风险由清晰的 Skill 契约和实网评测（D1/D2/C1）把关，同时状态机依然兜底 5 轮强制收敛、跳过收敛、版本防覆盖与取消回滚。
- **无新增记忆时效列**：零旧库兼容包袱，与第二波聚焦单任务连续推进形成最轻量的底座。
