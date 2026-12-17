# 03 · 模式二：「长期目标」Harness 蓝图 (`long_term_goal`)

**源码锚点**：`src/workflows/w1Machine.ts` · `src/workflows/w2Machine.ts` · `src/workflows/skills/longTermGoal.ts` · `src/workflows/skills/rubric.ts` · `src/orchestrator/confirmGateways.ts`

「长期目标」避免一次性给用户甩出庞大沉重的全盘计划，而是采用**「两阶段渐进确认 + 规划箱按需局部展开」**：先定里程碑骨架并圈定唯一主攻阶段，再只细化当前主攻阶段，并持续复用该目标专属的历史卡点记忆。

---

## 1. 两阶段 Workflow 与规划箱局部展开 Loop

```mermaid
stateDiagram-v2
  [*] --> Stage1Init : beginW1("long_term_goal", input)

  state "阶段 1：定骨架 (skeleton_card, 最多 3 问)" as Phase1 {
    Stage1Init --> S1Ask : WOOP 对齐愿望/交付物/基础/时间/头号障碍
    S1Ask --> S1Question : 信息不足 -> question (questions < 3)
    S1Question --> S1Ask : answerW1 (questions+1)
    S1Ask --> SkeletonCard : 输出 2-5 个产出里程碑 + recommended_stage_index
  }

  SkeletonCard --> Stage2Init : 用户编辑阶段并确认唯一主攻阶段 (refineW1: 重置 questions=0 与 refineHistory=[])

  state "阶段 2：细化主攻阶段 (goal_detail_card, 最多 1 问)" as Phase2 {
    Stage2Init --> S2Ask : 注入该目标背景 + Top3 goal 记忆 + Top2 coping 记忆
    S2Ask --> S2Question : 必要时最多追问 1 轮 (questions < 1)
    S2Question --> S2Ask : answerW1
    S2Ask --> GoalDetailCard : 输出 2-5 个任务 (仅首选任务展开 2-6 步)
    GoalDetailCard --> RefineDetail : 外循环 refineDraftSpec (allowed 锁定 goal_detail_card)
    RefineDetail --> GoalDetailCard : 保留 previousDraft 可撤回
  }

  GoalDetailCard --> CommitGoal : confirmDraft -> commit_w1_long_term_goal
  CommitGoal --> GoalMemory : 写入 Goal/Stages/Tasks/Steps + 静默关联 committedGoalId 写入 goal 记忆

  state "后续推进：规划箱按需局部展开 (W2 通道)" as LocalExpand {
    GoalMemory --> ExpandStage : 在目标树点击未展开阶段 -> requestExpandStage (产出 goal_detail_card)
    GoalMemory --> ExpandTask : 在目标树点击待拆任务 -> requestExpandTask (产出 action_card)
    ExpandStage --> LocalRefine : 支持外循环 refineDraftSpec (flow=null, 携带 target 目标/阶段上下文)
    ExpandTask --> LocalRefine
    LocalRefine --> CommitLocal : commit_expand_stage / commit_expand_task
  }
```

### 阶段跳转与防污染机制
- **阶段 1 → 阶段 2（`refineW1`）**：
  - 将用户手改后的 `skeleton` 和选中的主攻阶段标题序列化注入 `history`；
  - 显式重置 `questions: 0` 与 `refineHistory: []`，保证阶段 2 独立拥有最多 1 轮澄清机会与干净的微调历史。
- **规划箱局部展开（`flow === null && target`）**：
  - `requestExpandStage` / `requestExpandTask` 走 `w2Machine.ts`，直接以 `goal.id` 召回该目标的真实 `goal` 级历史记忆，且同样支持确认卡的自然语言外循环 `refineDraftSpec`（从 `target` 组装 `goal / stage / task` 背景）。

---

## 2. 场景特化 Skill（WOOP + 产出切片 + Goal 记忆）

- **WOOP 障碍预演（`woop_obstacle`）**：
  - 在阶段 1 对齐四个现实锚点：**可见交付物、当前基础、可用时间边界、头号潜在障碍与遇阻替代动作**；
  - 用第一性原理把“假期待”（如必须先完美掌握全部前置理论）与“真实阻塞”（如后端接口未就绪）剥离开。
- **里程碑切片准则**：
  - 骨架必须由 **2–5 个以可见产出命名的不可省略里程碑** 构成（如“跑通样例 → 交付可点击原型 → 收集试用反馈”），明确给出 `recommended_stage_index` 唯一主攻阶段；
  - 严格禁止“学习基础 → 深入进阶 → 精通 / 总结完善”这类空泛模板。
- **单点聚焦细化**：
  - 阶段 2 与阶段局部展开仅拆当前主攻阶段，输出 **2–5 个任务**，并且**只给 1 个首选任务生成 2–6 个具体步骤**，其余任务保持 `pending_split`（省略 `steps`），彻底杜绝计划焦虑。
- **目标记忆闭环**：
  - **召回**：优先取当前 `goal_id` 下 Top 3 `goal` 记忆 + Top 2 通用 `coping` 记忆；
  - **写入**：新建长期目标确认落库时，由 `confirmDraft` 回写新生成的 `committedGoalId`，确保首次产出的 `memory_note` 精准挂载到新目标 ID 下；后续该目标内若发生 W2 卡住拆细，也会自动归入该目标的 `goal` 记忆。

---

## 3. 评审标准、硬护栏与离线评测用例

### 3.1 运行时硬护栏（`schemas.ts` & `frameValidator.ts`）
1. **`skeleton_card` 硬校验**：
   - `stages` 数量 `2–5`，`background_summary` ≤ 300 字；
   - `0 <= recommended_stage_index < stages.length`（越界拦截重试）。
2. **`goal_detail_card` 硬校验**：
   - `tasks` 数量 `2–5`，且严格满足 `tasks.filter(t => t.steps).length === 1`（**有且仅有 1 个首选任务带步骤**）；
   - 首选任务步骤满足 `2–6` 步、单步 `2–60` 分（`standard` 首步 `≤ 15`；`ultra_light` 单步 `2–15` 且首步 `≤ 5`）；
   - **不触发单次时间预算硬校验**（长期目标跨周期，防止误拦截）。
3. **自检正反例标尺（`rubric.ts`）**：
   - 反面例：阶段名为“基础 → 进阶 → 精通”；
   - 正面例：按可见产出划阶段（跑通样例 → 交付原型 → 收集试用反馈），并针对旧阻力把首选任务首步降到 10 分钟内。

### 3.2 离线评测覆盖矩阵（`evals/cases.ts` 共 2 条核心场景）

| 用例 ID | 评测目标 | 核心验收标准 |
| --- | --- | --- |
| `milestones` | 宏大长期目标定骨架（“拿到第一份前端实习”，怕困在技术选型） | 命中 `skeleton_card` + `woop_obstacle` + 阶段含“作品/项目/演示”与“投递/申请/简历/面试”可见产出 + 零八股阶段名 |
| `goal-memory` | 规划箱展开阶段注入 `goal` 历史记忆（“等后端接口耽误上线 → 先用静态假数据做可点击原型”） | 命中 `goal_detail_card` + 首步 `≤ 10m` + 确认 Prompt 注入记忆 + 输出步骤真实采纳静态/假数据/mock 方案绕开老坑 |
