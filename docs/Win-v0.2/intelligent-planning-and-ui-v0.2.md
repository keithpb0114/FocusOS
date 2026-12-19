# FocusOS Desktop v0.2 — 深度教练对话、声明式智能画布与多尺度规划架构设计

> **状态**：设计定稿（已通过审核员只读契约审稿 `APPROVE`，作为阶段 A–D 前后端共同遵守的权威契约）。
>
> **目标**：针对真实用户试用反馈（如“两个月从粤语初学者进化到香港专业工作”），彻底根治「提示词过薄、没聊透就瞎拆、长期目标缺少阶段/周/天时间尺度、表单交互死板、缺少双向沟通」五大核心痛点，将 FocusOS 的规划期升级为**「厚实教练大脑 + 规划箱三目录 + 理清思绪纯聊天室 + 声明式智能积木画布（Intelligent UI）+ 多尺度活路线图」**，同时保持执行专注期的极简宁静。

---

## 1. 问题诊断与核心设计原则

### 1.1 v0.1 真实试用暴露的 5 个根因
1. **提示词过度压缩**：v0.1 实际代码中 `longTermGoal.ts` 仅 105 字、`brainDump.ts` 仅 100 字，6 次请求合计仅消耗 ~9700 tokens，模型只拿到抽象口号，未获得诊断清单、时间算账方法与领域拆解范例。
2. **禁止推演 + 急着出卡**：v0.1 要求“不输出推演过程”且未设“信息槽位未齐禁止出方案”的硬门禁，模型跳过可行性评估与时间测算直接吐出似是而非的模板。
3. **长期目标数据结构扁平**：`Stage` 仅有 `title` 一个字段，没有**时间跨度（周/天）、过关里程碑、每周/每日节奏**，也没有顶层的**现实可行性校准与总工时账本**。
4. **交互形态单一死板**：所有场景硬套同一张标题+输入框表单；问完上一句即消失，用户感受不到 AI 对自己的理解；阶段骨架卡甚至无法对话调整。
5. **「理清思绪」错配为表单流**：思绪混乱时用户需要的是温暖、自由的聊天（Chat），而不是聊一句就被硬塞进待选列表。

### 1.2 v0.2 五大核心原则
- **规划厚重、执行极简**：执行专注期（「此刻」计时、悬浮微条、护航拉回、W2 拆小）继续保持极简零打扰；规划期彻底解放 AI 大脑深度与双向沟通体验。
- **先懂人、算清账，再出图**：复杂目标引入显式诊断槽位门禁与结构化推演区（`analysis`），绝不在关键前提未知或目标明显违背客观规律时盲目出假计划。
- **声明式智能积木画布（Declarative Generative UI）**：不让 AI 现场手写裸 HTML/JS（慢、易白屏、难落库、主题割裂），而是预置 6 个完美融合 FocusOS 玻璃质感与双主题的强类型原子交互积木，由 AI 按对话语境自由拼装 JSON 布局树，用户交互后结构化回传继续推演。
- **规划箱三目录 + 理清思绪聊天室无缝交接**：规划箱顶部设「眼前的事 / 长期目标 / 理清思绪」三个目录；首页仍保留直接分类输入，专注态右上角「起一件新事」升级为更醒目的**「新建规划」**；「理清思绪」升级为常驻 AI 聊天室，聊透后由 AI 自然提议并带着完整上下文一键转入「眼前的事」或「长期目标」。
- **零破坏渐进演进**：严格守住 `AGENTS.md` 单向依赖、联网披露零偷跑、业务确认门禁、凭据隔离与旧数据/旧备份 100% 兼容。

---

## 2. 信息架构与页面流转

### 2.1 「此刻」首页与「新建规划」入口（Store 托管，消除跨页状态断层）
- **规划面板状态由 Store 托管**：移除 `main.tsx` 组件本地的 `composeOpen` 状态，改为在 `useWorkspace` 统一托管 `composeOpen: boolean` 与 `composeMode: W1['mode']`，并提供统一动作 `openNewPlanning(mode?: W1['mode'])`（跨页调用时自动切回「此刻」并展开预选模式输入框）。
- **统一主窗占用判据**：定义单一纯函数 `isMainPlanningBusy(s) = s.loading || s.refining || !!s.flow || !!s.frame || !!s.draft || !!s.source || !!s.target`。
  - 快捷新建（规划箱内「新建眼前的事 / 新建长期目标」）及 `acceptHandoff` 遇 `isMainPlanningBusy || guard.locked || waiting` 时**直接拒绝并提示「请先完成或取消当前规划，再开启新规划」**，严禁覆盖未确认草案，且 `acceptHandoff` 被拒时**绝不标记原聊天会话为已交接**；
  - `openTour`、`quickStart`、`expand` 均复用 `isMainPlanningBusy`（`openTour` 同步检查 `composeOpen` 与 `thoughtSending`）。
- **空闲/新建态**：保留首页三模式分类输入（`眼前的事` / `长期目标` / `理清思绪`）：
  - 选「眼前的事」或「长期目标」提交 → 在当前规划工作台进入深度教练对话 + 动态积木流程；
  - 选「理清思绪」提交 → **直接携带首句跳转至「规划箱 → 理清思绪」聊天室并自动发出首轮对话**，不再走单问卡片。
- **专注执行态**：当前步骤卡片右上角按钮由「起一件新事」（原 `btn-ghost btn-sm`）改为**「新建规划」**，升级为更醒目的视觉样式（带玻璃边框、主题色点缀与清晰字重，保持与「开始这一步」主按钮的合理主次区分）。

### 2.2 「规划箱」三目录（`plannerTab: 'tasks' | 'goals' | 'chat'`）
`GoalTree.tsx` 顶部增加三段式目录切换胶囊，状态由 `useWorkspace` 统一托管（`plannerTab` + `openPlanner(tab)`）：

| 目录 | 展示内容 | 快捷新建与互动 |
| --- | --- | --- |
| **眼前的事（`tasks`）** | 独立短期任务卡片列表（非长期目标挂载的 `standaloneTasks`，含今日焦点星标、步骤展开与操作） | 右上角「新建眼前的事」快捷入口（调用 `openNewPlanning('single_task')`） |
| **长期目标（`goals`）** | 长期目标多尺度路线图卡片（顶层周期 `horizon` + 现实校准摘要 `feasibility_note`；每个阶段展示 `timeframe` 时间跨度、`milestone` 过关标准、`rhythm` 每日/每周节奏 + 局部展开阶段/任务） | 右上角「新建长期目标」快捷入口（调用 `openNewPlanning('long_term_goal')`） |
| **理清思绪（`chat`）** | 常驻 **AI 教练聊天室**（`ThoughtChat.tsx`）：支持多轮自然对话、轻量历史会话切换与新建/删除会话 | AI 聊透后在气泡下自然附带 `handoff_proposal` 提案卡，用户点「转入眼前的事」或「转入长期目标」即**带着完整提炼上下文无损跳转**开始规划 |

> **落库目录映射与导航保护**：
> - `confirm(..., 'later')` 放进规划箱时，按任务归属自动定位子目录：`goal_detail_card` 或带 `target` 时定位 `plannerTab: 'goals'`，独立 `action_card` 定位 `plannerTab: 'tasks'`；
> - `refining`（确认卡微调中）维持禁用顶栏与规划箱跨页切换保护；`thoughtSending`（聊天发送中）允许自由切页，底层凭独立令牌与持久化保证聊天记录不丢失不串线。

---

## 3. 厚实 AI 规划大脑与深度诊断协议（`src/workflows/`）

### 3.1 静态前缀缓存友好型 Prompt 结构（3000–4800 tokens 级）
彻底重写 `src/workflows/skills/`，告别 2 行电报文。为兼顾深度质量与 DeepSeek 成本/速度，Prompt 严格按**「大段不变的静态专业方法论在前（高命中 DeepSeek Prefix Cache）+ 动态用户记忆与当前上下文在后」**组织：

1. **`skills/firstPrinciples.ts`**（扩充为完整 4 步诊断与可行性校准协议）：
   - 还原真实目的 → 揪出并证伪隐含假前提（明确给出时间/精力/能力跨度的现实检验准则，如语言习得、技能进阶的真实工时底线）→ 锚定客观基石 → 重构最小可行闭环；
   - 明确**「温和戳破假前提」沟通原则**：若用户目标在给定时间内明显超载（如 2 个月零基础到全粤语专业谈判），不迎合瞎拆、也不泼冷水说教，而是算清总工时账并给出 2 条诚实的校准路线让用户拍板。
2. **`skills/domainPlaybooks.ts`**（新增领域规划方法论库，按场景按需挂载）：
   - 覆盖 5 类高频真实场景：**语言/沟通冲刺**（含「2 个月香港职场粤语」完整好坏示范）、**技术/新知识习得**、**文档/论文/作品创作**、**工程实操/项目推进**、**杂事清扫与高阻力脱困**；
   - 每类明确「必问诊断槽位」「真实节奏配比」「严禁出现的空洞模板」。
3. **`skills/longTermGoal.ts`、`skills/singleTask.ts`、`skills/brainDump.ts`**（大幅写厚）：
   - `longTermGoal.ts`：强制 **5 槽位诊断门禁**（`domain_scene` 领域/场景、`current_level` 当前真实起点、`weekly_budget` 每周/每日真实可投入时间、`horizon` 总周期、`success_bar` 现实达标线）。
     - **硬规则**：当用户首次输入长期目标且核心槽位缺失 ≥ 2 项时，**必须先通过 `coach_turn`（带动态积木如 `chip_matrix` / `slider_group` / `tradeoff_cards`）收集信息并校准现实，严禁跳过了解直接吐 `skeleton_card`**；
     - 允许最多 **5 轮**诊断交互（始终保留用户主动点击「信息够了，直接出方案」逃生口）；
     - 产出 `skeleton_card` 时，必须先在 `analysis` 里算清总工时（`总天数 × 日均投入`），再划分带 `timeframe`（如第 1–2 周）、`milestone`（可验证过关标准）、`rhythm`（每周/每日具体节奏）的阶段，并附顶层 `horizon`、`feasibility_note` 与首周 `weekly_rhythm`。
   - `singleTask.ts`：保留 5 类任务分流，对简单清晰事务仍坚持零问快出；对模糊或大块任务（≥ 60 分钟）先用 1 轮轻对话或交互积木对齐核心分水岭，再按预算给出弹性步骤。
   - `brainDump.ts`：彻底转为**「理清思绪教练聊天协议」**——允许自由多轮对话（无 1 轮出清单限制），先共情接住情绪、帮用户区分「客观事实 vs 焦虑假设 vs 暂缓事项」，不急着推销规划；只有当用户表达了明确倾向或话题自然收敛出 1 个具体落脚点时，才在回复中附带可选 `handoff_proposal` 轻提案卡。

### 3.2 显式结构化推演区（`analysis`）
在规划帧（`coach_turn`、`skeleton_card`、`goal_detail_card`、`action_card`）中新增可选的内部推演字段 `analysis`（供模型打草稿、记录至 `debug_logs.trace` 与离线评测，**不在主卡片原文堆砌展示**，只把提炼后的 `feasibility_note` / `known_facts` 温和呈现给用户）：

```ts
export interface PlanningAnalysis {
  essence: string                 // 真实本质目的（≤100字）
  stripped_assumption?: string    // 识别并剥离的隐含假前提（≤100字）
  reality_check?: string          // 现实可行性判断（≤120字）
  time_math?: string              // 总工时算账，如 "60天 × 1h/天 ≈ 60h"（≤80字）
  known_facts?: string[]          // 已从对话掌握的关键事实胶囊（最多6条，每条≤30字，展示在UI顶部让用户感到被理解）
  filled_slots?: Partial<Record<GoalSlot, string>> // 本轮新确认的显式诊断槽位（5 槽全集之一，由状态机聚合）
}
```

> **确定性 5 槽位计算**：5 个核心诊断槽位定义为 `type GoalSlot = 'domain_scene' | 'current_level' | 'weekly_budget' | 'horizon' | 'success_bar'`。状态机在 `W1.knownSlots` 中累计已确认槽位，**缺失槽位由代码直接计算** `ALL_GOAL_SLOTS.filter((k) => !knownSlots[k])`（覆盖全部 5 槽，不依赖模型自报 `missing_slots`）。
>
> **模型策略**：v0.2 默认仍使用 `deepseek-chat`（配合 3000–4800 tokens 厚实前缀缓存 + 显式 `analysis` 结构化推演），确保响应稳定在 3–6 秒且 JSON 100% 受控；不引入 `deepseek-reasoner` 切换复杂度，把 90% 的质量提升扎扎实实做在 Prompt 厚度、诊断门禁与交互形态上。

---

## 4. 声明式智能积木画布协议（Intelligent UI）

### 4.1 分层下沉与冻结积木清单（`src/domain/widgets.ts` + `src/workflows/widgets.ts`）
严格遵守单向依赖边界（`ui -> orchestrator -> workflows / adapters -> domain`）：**纯 TypeScript 类型定义下沉至 `src/domain/widgets.ts`**（供 `entities.ts`、`workflows/widgets.ts`、`ui/DynamicCanvas.tsx` 共享，彻底杜绝 `domain -> workflows` 反向依赖）；`src/workflows/widgets.ts` 仅负责对应的 Zod Schema 与完整性校验。

**冻结清单：4 种声明式交互积木（`InteractiveWidget`）+ 2 种专用承载结构（`skeleton_card` 承载多尺度路线图、`thought_reply.handoff_proposal` 承载转入提案卡）**，严禁渲染任何 AI 生成的原始 HTML/JS/CSS：

```ts
// src/domain/widgets.ts（纯类型）
export type InteractiveWidget =
  | {
      kind: 'chip_matrix'         // 多维情景勾选矩阵（一次收集 1–3 个关键维度，大幅减少打字）
      title: string               // ≤40字
      groups: {
        id: string                // 组内唯一 ID
        label: string             // 如 "你的专业领域" / "目前粤语水平"
        multi?: boolean           // 默认单选，true 可多选
        options: string[]         // 2–6 个选项，每项≤24字
        allow_custom?: boolean    // 是否允许该组补充自由输入
      }[]                         // 1–3 组
    }
  | {
      kind: 'slider_group'        // 时间与强度滑块组（前端实时汇总周/总投入小时数）
      title: string
      sliders: {
        id: string                // 组内唯一 ID
        label: string             // 如 "工作日每天可投入" / "周末每天可投入"
        min: number               // 严格满足 min < max
        max: number
        step: number              // 严格满足 step > 0
        default_value: number     // 严格满足 min <= default_value <= max
        unit: string              // 如 "小时" / "分钟"
      }[]                         // 1–3 条滑块
      summary_hint?: string       // 如 "按 8 周估算总投入"
    }
  | {
      kind: 'tradeoff_cards'      // 现实校准与取舍对比卡（让用户直观拍板路线强度）
      title: string
      options: {
        id: string                // 卡片唯一 ID
        title: string             // 如 "稳妥实战版（推荐）"
        badge?: string            // 如 "推荐" / "高强度"
        summary: string           // ≤80字
        commitment: string        // 如 "每天约 1 小时 · 共 60 小时"
        outcome: string           // 预期可达效果（≤80字）
        risk?: string             // 诚实风险提示（≤60字）
      }[]                         // 2–3 张对比卡
    }
  | {
      kind: 'weekly_rhythm'       // 每周/每日节律表（直观展示每天怎么练）
      title: string
      days: {
        label: string             // 如 "周一–周五" 或 "周一" / "周六"
        focus: string             // 练习内容（≤50字）
        duration: string          // 如 "45 分钟"
      }[]                         // 2–7 项
    }

export interface HandoffProposal {
  target_mode: 'single_task' | 'long_term_goal'
  title: string                   // ≤40字
  summary: string                 // 给用户看的交接摘要（≤180字）
  carried_context: string         // 携带到目标规划流的完整结构化背景（≤600字）
  reason: string                  // 为什么推荐此时转入（≤80字）
}
```

**Zod 完整性硬校验（`src/workflows/widgets.ts`）与各帧允许子集**：
- 所有 `id` 在同积木列表内必须唯一；`slider_group` 必须通过 `min < max && step > 0 && default_value >= min && default_value <= max` 校验；
- `coach_turn.widgets`：仅允许 `chip_matrix | slider_group | tradeoff_cards`（0–2 个）；
- `thought_reply.widgets`：仅允许 `chip_matrix | tradeoff_cards`（0–1 个）；
- `skeleton_card.weekly_rhythm`：仅允许 `weekly_rhythm`（0–1 个）。

### 4.2 规划期新帧、护栏精确分流与向后兼容契约（`src/workflows/schemas.ts`、`frameValidator.ts`、`deepseekClient.ts`）

- **`frameValidator.ts` 显式步骤分支**：明确改为**仅当 `f.type === 'action_card' || f.type === 'goal_detail_card' || f.type === 'split_card'` 时**才进入步骤与时长护栏（禁止使用 `!== 'skeleton_card'` 兜底，避免 `coach_turn` 与 `thought_reply` 误入 `f.steps` 分支）。
- **`DeepSeekClient` 升级（纳入阶段 A）**：`DebugLogEntry.workflow` 与 `RequestSpec.workflow` 扩展为 `'W1' | 'W2' | 'CHAT'`；记录 `trace` 前统一经 `hasSensitiveCredential` 检查脱敏，确保 `analysis` / `fp_lens` 不泄露敏感凭据。

1. **新增 `coach_turn` 帧（替代单调的 `question`，同时保留 `question` 向后兼容现有单测）**：
   ```ts
   {
     type: 'coach_turn',
     reply: string,                     // AI 温暖直白的教练回应（≤240字，可指出现实约束、总结理解并抛出下一步问题）
     known_facts?: string[],            // 已掌握的用户事实胶囊（≤6条，每条≤30字）
     widgets?: CoachWidget[],           // 0–2 个（仅 chip_matrix / slider_group / tradeoff_cards）
     quick_replies?: string[],          // 0–4 个轻量快捷回复（≤24字）
     can_generate_plan?: boolean,       // 信息是否已足够生成方案（true 时前端高亮“现在生成方案”按钮）
     analysis?: PlanningAnalysis,
     meta?: FrameMeta,
   }
   ```
   - **护栏约束**：`coach_turn` 同样受禁说教/禁虚假加密校验；`widgets` 最多 2 个避免界面过载；`reply` 不强制单问句正则（但 Prompt 要求聚焦当下最核心的 1 个判断点，不甩 5 个连环长问）。
2. **升级 `skeleton_card`（多尺度路线图，完全向后兼容旧字段）**：
   ```ts
   {
     type: 'skeleton_card',
     title: string,
     background_summary: string,        // ≤300字
     horizon?: string,                  // 新增：总周期，如 "2 个月（8 周）"（≤40字）
     feasibility_note?: string,         // 新增：现实可行性校准与总工时账本（≤240字）
     stages: {
       title: string,
       timeframe?: string,              // 新增：时间跨度，如 "第 1–2 周"（≤30字）
       milestone?: string,              // 新增：过关标准（≤120字）
       rhythm?: string,                 // 新增：每周/每日节奏（≤120字）
     }[],                               // 2–5 个阶段
     recommended_stage_index: number,
     weekly_rhythm?: Extract<InteractiveWidget, { kind: 'weekly_rhythm' }>, // 新增：首阶段周节律参考
     analysis?: PlanningAnalysis,
     meta?: FrameMeta,
   }
   ```
   - **双向沟通升级**：`skeleton_card` 不再是“死卡”！用户在骨架路线图下方同样可以继续跟 AI 聊（**`discussSkeleton`**），AI 既可以直接输出更新后的 `skeleton_card`，也可以在用户要求与时间冲突时回复一轮 `coach_turn`（例如带 `tradeoff_cards` 取舍卡）与用户商量后再刷新路线图！
3. **新增「理清思绪」专用聊天响应帧 `thought_reply`（`src/workflows/thoughtChat.ts`）**：
   ```ts
   {
     type: 'thought_reply',
     reply: string,                     // 温暖自然、有洞察的教练回复（≤400字）
     widgets?: ThoughtWidget[],         // 可选：0–1 个（仅 chip_matrix / tradeoff_cards）
     handoff_proposal?: HandoffProposal,// 仅当聊透并收敛出清晰方向时附带
     memory_note?: MemoryNote,          // 有可沉淀的困扰模式或有效解法时附带（静默写入 reflection/coping）
     analysis?: PlanningAnalysis,
     meta?: FrameMeta,
   }
   ```

---

## 5. 数据模型与双轨持久化升级（向后兼容 100%）

### 5.1 `Goal` 与 `Stage` 多尺度字段扩展（`entities.ts` / `db.rs` / `storageAdapter.ts` / `dataPortability.ts`）
- `Goal` 新增可选字段：`horizon?: string | null`、`feasibility_note?: string | null`；
- `Stage` 新增可选字段：`timeframe?: string | null`、`milestone?: string | null`、`rhythm?: string | null`；
- **SQLite 幂等迁移（`db.rs` `init()`）**：通过 `pragma_table_info` 幂等 `ALTER TABLE goals ADD COLUMN ...` 与 `ALTER TABLE stages ADD COLUMN ...`；
- **确认网关与写入命令**：`GoalPlan` 与 `db_commit_w1_long_term_goal`（及 Browser 分支）透传并保存上述可选字段（未传时为 `null`，兼容所有既有单测）；
- **备份导入导出**：`dataPortability.ts` 中新增字段均设为 `.nullish()`，旧备份无缝导入，新备份完整保留路线图信息。

### 5.2 「理清思绪」聊天会话单表持久化（`thought_threads`）
采用极简单表设计，避免多表外键耦合与过度复杂化：

```ts
export interface ThoughtMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  widgets?: InteractiveWidget[]
  handoff_proposal?: HandoffProposal | null
  created_at: number
}

export interface ThoughtThread {
  id: string
  title: string                         // 默认取首句前 24 字，可在 AI 首次回复后或用户手动更新
  messages: ThoughtMessage[]            // 单会话最多保留最近 40 条消息
  handed_off_to?: 'single_task' | 'long_term_goal' | null
  created_at: number
  updated_at: number
}
```

- **双轨完整同步清单（SQLite + Browser + 备份 + 递归凭据检查）**：
  - **`src/domain/memoryPrivacy.ts` 升级为通用递归敏感凭据校验 `hasSensitiveCredential(value: unknown)`**：深度递归遍历所有字符串、数组与对象叶子节点（覆盖 `ai_memories`、`thought_threads` 的 `messages` / `widgets` / `handoff_proposal`、交接上下文、外发请求、`debug_logs.trace` 及导出/导入备份），原 `hasMemoryCredential` 保持兼容重导出。
  - **`src/domain/entities.ts` & `src/adapters/storageAdapter.ts`**：
    - `DataState` 与 `Backup` 新增 `thought_threads: ThoughtThread[]`；`emptyData()` 补 `thought_threads: []`；`BrowserStorageAdapter.read()` 补 `data.thought_threads ??= []`；
    - `GoalPlan` 同步携带 `horizon?`、`feasibility_note?` 及 `stages[].timeframe? / milestone? / rhythm?`；
    - `SqliteStorageAdapter.write` 将 `upsert_thought_thread`、`delete_thought_thread`、`clear_thought_threads` 映射经 `db_change` 下发（与 `ai_memories` 一致）。
  - **`src-tauri/src/db.rs`（必须同步全部 6 处白名单）**：
    1. `init()`：幂等迁移 `goals(horizon, feasibility_note)` 与 `stages(timeframe, milestone, rhythm)`；新建 `CREATE TABLE IF NOT EXISTS thought_threads(id TEXT PRIMARY KEY, title TEXT NOT NULL, messages TEXT NOT NULL DEFAULT '[]', handed_off_to TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`；
    2. `rows()`：JSON 自动解码白名单新增 `"messages"`（确保反序列化为 JSON 数组而非字符串）；
    3. `load()`：新增 `"thought_threads": rows(c, "SELECT * FROM thought_threads ORDER BY updated_at DESC LIMIT 20")?`；
    4. `insert_entities()`：更新 `goals`（追加 `horizon,feasibility_note`）、`stages`（追加 `timeframe,milestone,rhythm`）列清单，并追加 `thought_threads` 导入（旧备份缺列按 NULL、缺 `thought_threads` 按空数组）；
    5. `clear()` 与 `import_data()`：`clear_business_data` 清理 `thought_threads`（保留已提炼至 `ai_memories` 的跨场景 `reflection`/`coping`）；`import_data` 事务内全量替换 `thought_threads` 并支持校验失败完整回滚；
    6. `db_commit_w1_long_term_goal` 写入 `goals(horizon, feasibility_note)` 与 `stages(timeframe, milestone, rhythm)`；`db_change` 新增 `UpsertThoughtThread`（按 `updated_at DESC` 保留最近 20 个）、`DeleteThoughtThread`、`ClearThoughtThreads`。
  - **测试同步提醒**：`src-tauri/src/db/tests.rs` 中 `schema_and_plan` 表数断言从 `11` 更新为 **`12`**；补充新旧备份往返、嵌套凭据拦截、清空隔离与导入失败回滚单测。
  - **外发零偷跑**：聊天调用 `DeepSeekClient` 同样每次外发实时校验 `isDisclosureAccepted()`，未同意保证 0 外发。

---

## 6. 状态机与前后端交互契约（`useFocusStore.ts`）

### 6.1 显式阶段状态机、5 槽位门禁与三路请求隔离
- **`W1` 显式状态机扩展（杜绝用 `!!s.skeleton` 猜测阶段）**：
  ```ts
  export type W1Stage = 'diagnosing' | 'discussing_skeleton' | 'detailing'
  export type W1Protocol = 'v1' | 'v2'
  ```
  - 新增字段：`protocol: W1Protocol`、`stage: W1Stage`、`diagnosisTurns: number`（上限 5）、`knownSlots: Partial<Record<GoalSlot, string>>`、`transcript: { role: 'user' | 'assistant'; text: string }[]`（最多 12 轮）、`knownFacts: string[]`（最多 8 条）、`pendingSkeleton?: Skeleton`、`skeletonHistory: string[]`（最近 3 条）、`handoffSource?: string`。
  - **长期目标确定性门禁流转（`protocol === 'v2'`）**：
    1. `stage === 'diagnosing'`：`missing = ALL_GOAL_SLOTS.filter((k) => !s.knownSlots[k])`。
       - `!skip && s.diagnosisTurns < 5 && missing.length >= 2` → **`allowed: ['coach_turn']`**（强门禁：禁止盲目直出路线图）；
       - `skip || s.diagnosisTurns >= 5` → **`allowed: ['skeleton_card']`**（收敛出图）；
       - 其余（缺失 ≤ 1 项）→ **`allowed: ['coach_turn', 'skeleton_card']`**。
    2. `stage === 'discussing_skeleton'`（由 `discussSkeleton(editedSkeleton, message)` 触发）：
       - 先深拷贝保存 `pendingSkeleton = structuredClone(editedSkeleton)`（取消或失败直接恢复，手改零丢失！），允许 **`allowed: ['skeleton_card', 'coach_turn']`**；
       - 若模型返回 `coach_turn`（如 `tradeoff_cards` 现实取舍卡），`stage` 保持 `'discussing_skeleton'`；用户答复该取舍卡后下一轮**强制 `allowed: ['skeleton_card']`**，确保必回到新版路线图而绝不误跳进 `goal_detail_card`！
    3. `stage === 'detailing'`：**仅当用户显式点击骨架卡「确定阶段，开始细化任务」(`refineW1`) 后才跃迁至此阶段**，并清空 `pendingSkeleton`、`skeletonHistory` 与 `refineHistory`，进入 `goal_detail_card` 细化（`allowed: skip ? ['goal_detail_card'] : ['goal_detail_card', 'coach_turn']`）。
  - `switchFlow` / `pickW1` 切换模式时同步重置 `stage: 'diagnosing'`、`diagnosisTurns: 0`、`knownSlots: {}`、`pendingSkeleton: undefined`、`skeletonHistory: []`、`refineHistory: []`。
- **`useWorkspace` 新增规划与导航动作**：
  - `composeOpen: boolean`、`composeMode: W1['mode']`、`plannerTab: 'tasks' | 'goals' | 'chat'`，动作：`openNewPlanning(mode?)`、`closeNewPlanning()`、`setPlannerTab(tab)`、`openPlanner(tab)`；
  - `submitWidgetResponse(summaryText: string, structuredPayload?: Record<string, unknown>, forcePlan?: boolean)`：用户操作 `chip_matrix` / `slider_group` / `tradeoff_cards` 后，将可读摘要与结构化值（含可直接映射到 `knownSlots` 的键值）作为下一轮回复发出，兼容 `coach_turn` 与 `question`；
  - `discussSkeleton(editedSkeleton: Skeleton, message: string)`：保持 `refining` 状态保护与 `cancelRefine()` 取消能力，取消或失败时恢复 `pendingSkeleton` 手改快照。
- **三路完全隔离的请求令牌与无死锁设计**：
  - **三路独立控制**：主窗 W1（`mainAbort` + `generation`）、拉回卡 W2（`cardRequest` 绑 `view`）、理清思绪聊天室（`thoughtAbort` + 独立自增 `thoughtGen` + 绑定 `threadId`）；
  - **严防死锁**：`sendThoughtMessage` 的 DeepSeek 网络请求必须在 `enqueue` 串行队列**外部**执行（防止与 `DeepSeekClient.log` 内部 `enqueue` 相互等待自锁），仅线程读写与记忆落库进入 `enqueue`；
  - **迟到响应与跨状态二次复核**：聊天响应进入 `enqueue` 落库前以及静默写入 `memory_note` 前，均复核 `token === thoughtGen` 且目标 `threadId` 仍存在于最新存储的 `thought_threads` 中（防止删除会话/清空/导入后迟到响应复活旧线程）；
  - **全局失效联动**：`deleteThoughtThread(id)`（命中当前在途线程）、`clear()`、`restore()` 均递增 `thoughtGen`、中止 `thoughtAbort` 并重置 `thoughtSending: false`；
  - `acceptHandoff(threadId, proposal)`：先校验 `!isMainPlanningBusy(get()) && !guard.locked && !get().waiting`（占用则直接报错拒绝，**绝不提前标记 `handed_off_to`**），空闲时再标记交接、切回「此刻」并携带 `proposal.carried_context` 启动 `proposal.target_mode` 规划。

### 6.2 规划卡微调兼容双向商量
- `refineDraft` 保留现有向后兼容行为（确认卡阶段稳定返回同类型 `action_card` / `goal_detail_card`，不破坏既有 69 条测试与竞态保护）；
- 真正的“双向反问与方案取舍”主要发生在**规划诊断期（`coach_turn`）**、**路线图打磨期（`discussSkeleton`）**与**理清思绪聊天室（`thought_reply`）**，各司其职、不造成确认卡阶段失控跳转。

---

## 7. 四阶段高质量分步实施计划（含协议渐进切换与每阶段全绿约束）

> **渐进切换机制（确保 4 个阶段每阶段均可独立运行且既有测试全绿）**：
> `beginW1` / `W1` 引入 `protocol: 'v1' | 'v2'`：
> - **阶段 A、B**：所有 v0.2 新协议（`coach_turn`、5 槽位门禁、`discussSkeleton`、4 类动态积木、厚实大脑、`thoughtChat`）完整实现并通过专属 v0.2 单元测试验证；但主窗默认仍保持 `'v1'`，确保前端 `DynamicCanvas` 尚未接入前不会出现 `PlanCards.tsx` 无法渲染 `coach_turn` 回退到输入页的问题，且现有 69 条单测 100% 绿灯；
> - **阶段 C**：先落稳信息架构、Store 托管 `composeOpen`、「新建规划」、规划箱三目录与「理清思绪」纯聊天室，同时修复旧 `SkeletonEditor` 编辑阶段标题时保留新增字段（`{ ...x, title: e.target.value }`）；
> - **阶段 D**：前端 `DynamicCanvas.tsx` 与多尺度 `SkeletonEditor` 就绪后，正式将默认协议切换为 `'v2'`，同步更新 `src/orchestrator/goal.test.ts` 与 `src/workflows/goal.test.ts` 中与旧三问上限/首轮直出骨架冲突的断言（保留原业务场景覆盖），并升级离线评测套件。

### 阶段 A：厚实大脑 + 声明式积木协议 + 多尺度存储与 `thought_threads` 双轨契约（后端工程师）
- **文件边界**：`src/domain/widgets.ts`（新增）、`src/domain/entities.ts`、`src/domain/memoryPrivacy.ts`、`src/workflows/widgets.ts`（新增）、`src/workflows/schemas.ts`、`src/workflows/frameValidator.ts`、`src/workflows/deepseekClient.ts`、`src/workflows/prompts.ts`、`src/workflows/skills/**/*`（含新增 `domainPlaybooks.ts`）、`src/adapters/storageAdapter.ts`、`src/orchestrator/confirmGateways.ts`、`src/orchestrator/dataPortability.ts`、`src-tauri/src/db.rs` 及对应单测。
- **严禁改动**：`src/ui/`。
- **验收标准**：
  - `skills/` 重写为静态前缀缓存友好、厚度达 3000–4800 tokens 级的专业规划指南，包含显式 `analysis` 推演与「2 个月香港职场粤语」等真实领域范例；
  - 4 类声明式积木（含 ID 唯一性、滑块范围/正步长/默认值硬校验）+ `HandoffProposal` + `coach_turn` / `thought_reply` / 增强 `skeleton_card` 全部通过单测；`frameValidator.ts` 显式步骤分支不误伤新帧；`DeepSeekClient` 支持 `'CHAT'` 工作流与脱敏 `trace`；
  - `Goal`/`Stage` 5 个多尺度字段与 `thought_threads` 表完成 SQLite（含 `rows/load/insert_entities` 6 处白名单）+ Browser 双轨兼容、递归凭据检查与备份导入回滚测试；`db/tests.rs` 表数更新为 `12`；
  - `npm run typecheck`、`npm run test`、`npm run build`、`cargo check --manifest-path src-tauri/Cargo.toml`、`cargo test --manifest-path src-tauri/Cargo.toml` 全绿。

### 阶段 B：双向教练状态机 + 「理清思绪」聊天室后端链路 + 无损 Handoff（后端工程师，复用阶段 A 会话）
- **文件边界**：`src/workflows/w1Machine.ts`、`src/workflows/thoughtChat.ts`（新增）、`src/workflows/index.ts`、`src/orchestrator/useFocusStore.ts` 及对应单测。
- **严禁改动**：`src/ui/`。
- **验收标准**：
  - `W1` 落地显式 3 阶段（`diagnosing / discussing_skeleton / detailing`）+ 5 槽位确定性门禁（`protocol: 'v2'` 下验证全通，默认仍 `'v1'` 保持旧前端与既有测试全绿）、`transcript` / `knownFacts` 聚合、`submitWidgetResponse`、`discussSkeleton`（含手改快照恢复与取舍回归骨架）；
  - 落地 `composeOpen` / `composeMode` / `plannerTab` Store 托管、`isMainPlanningBusy` 统一占用判据与 `later` 按归属切目录；
  - 落地「理清思绪」聊天室完整状态机与三路独立令牌（网络请求在队列外防死锁、落库前二次复核 `thoughtGen + threadId`、删除/清空/导入使令牌失效、`acceptHandoff` 占用拒绝不误标记已交接）；
  - `npm run typecheck`、`npm run test`、`npm run build` 全绿。

### 阶段 C：信息架构重塑 + 「新建规划」醒目化 + 规划箱三目录与「理清思绪」聊天室 UI（前端工程师）
- **文件边界**：`src/ui/main.tsx`、`src/ui/GoalTree.tsx`、`src/ui/ThoughtChat.tsx`（新增）、`src/ui/PlanCards.tsx`（对接 Store 托管 `composeOpen`/`composeMode`、首页选理清思绪跳转、修复 `SkeletonEditor` 保字段编辑）、`src/ui/styles.css`。
- **严禁改动**：后端、存储与工作流契约。
- **验收标准**：
  - 「此刻」专注卡片右上角改为视觉更醒目的「新建规划」，接入 Store 托管 `composeOpen`/`composeMode`，首页选「理清思绪」直接携首句进入「规划箱 → 理清思绪」聊天室；
  - 「规划箱」顶部三目录「眼前的事 / 长期目标 / 理清思绪」切换流畅、快捷新建遵守占用保护；
  - 「长期目标」卡片清晰展示周期 `horizon`、现实校准摘要 `feasibility_note` 及每个阶段的 `timeframe` / `milestone` / `rhythm`；
  - 「理清思绪」聊天室具备气泡流、轻量会话历史切换、加载/取消态、以及聊透后浮现的「转入规划提案卡」一键交接；
  - `npm run typecheck`、`npm run build`、`npm run test` 全绿。

### 阶段 D：声明式智能积木画布（`DynamicCanvas.tsx`）+ 启用 v0.2 教练协议 + 离线评测升级（前端 + 后端，复用原会话）
- **前端边界**：`src/ui/DynamicCanvas.tsx`（新增）、`src/ui/PlanCards.tsx`、`src/ui/ThoughtChat.tsx`（挂载聊天内可选积木）、`src/ui/styles.css`。
- **后端边界**：将 `beginW1` / `useFocusStore` 默认协议切换为 `'v2'`，同步更新受新门禁影响的 `goal.test.ts` 断言，升级 `evals/cases.ts`、`evals/scorers.ts`、`evals/workflow.eval.ts`（新增“2 个月香港职场粤语”长期目标诊断+多尺度路线图、“理清思绪多轮聊天转规划”、“动态积木 Schema 合规性”高难度场景用例）。
- **验收标准**：
  - 完整落地 4 类高颜值玻璃质感动态积木（情景矩阵、工时滑块实时算总工时、取舍对比卡、每周节律表）+ 多尺度 `SkeletonEditor`（含顶部校准摘要、阶段时间跨度/里程碑/节奏编辑与底部 `discussSkeleton` 双向商量框）+ 规划期简明对话流与 `knownFacts` 理解胶囊；
  - 明暗双主题协调无溢出，长卡片不裁切，`pullback-card` 与 W2 零回归；
  - 全量 `npm run typecheck`、`npm run test`、`npm run build`、`cargo test` 全绿，经两路并行全局终审（架构师 + 审核员 `APPROVE`）通过后合并发布并清理临时 worktree。
