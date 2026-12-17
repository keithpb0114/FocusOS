# 02 · 模式一：「眼前的事」Harness 蓝图 (`single_task`)

**源码锚点**：`src/workflows/w1Machine.ts` · `src/workflows/skills/singleTask.ts` · `src/workflows/skills/rubric.ts` · `src/workflows/frameValidator.ts` · `evals/cases.ts`

「眼前的事」负责把一件当下要做的任务拆解为低启动阻力的可执行步骤（`action_card`），同时兼顾**信息不足时的单问分水岭**、**单次大块时间预算贴合**与**确认卡多轮自然语言微调**。

---

## 1. Workflow 状态机与双层 Loop

```mermaid
stateDiagram-v2
  [*] --> Init : beginW1("single_task", input, pace)
  Init --> Request : 抽取 explicitBudgetMin + 挂载5类精简判断表 + Top3 coping 记忆

  state "内循环 (DeepSeekClient, max 2 attempts)" as InnerLoop {
    Request --> Validate : DeepSeek 返回 JSON
    Validate --> Retry : 护栏违例且 attempt=1
    Retry --> Validate : 带违例原因自动纠偏重发
  }

  Validate --> Question : frame=question (questions < 2)
  Validate --> ActionCard : frame=action_card

  Question --> Request : 用户回答 answerW1 (questions+1, 锁定 meta.task_type)
  Question --> Request : 点“直接帮我拆” (skip=true, 强制仅出 action_card)
  Question --> SwitchMode : switchFlow 切至长期目标/理清思绪 (清空残留状态)

  state "外循环 (可编辑确认卡)" as OuterLoop {
    ActionCard --> Refine : 用户手改并提意见 refineDraftSpec (allowed 锁定 action_card)
    Refine --> ActionCard : 生成新 Draft (保留 previousDraft 供一键撤回)
    Refine --> ActionCard : cancelRefine 仅中止请求，保留手改内容
  }

  ActionCard --> Commit : confirmDraft (exit = start / today / later)
  Commit --> Memory : 原子落盘成功 -> best-effort 静默写入 coping 记忆
  Memory --> [*]
```

### Loop 控制硬参数
- **澄清上限**：最多 **2 轮**（`s.questions < 2`），随时可通过 `skip=true`（“直接帮我拆”）或点击 `question.suggestion` 逃生口直出草案；达到上限后 `allowed` 收缩为 `['action_card']`。
- **首轮 vs 次轮 Skill 切换**：
  - 首轮 `s.taskType === undefined`：注入 5 类精简判断表，由模型在单次调用内同步标注 `meta.task_type` 并决定问分水岭还是直出；
  - 次轮起 `s.taskType` 已通过 `withMeta()` 锁定：仅挂载该单类的细则指令，降低无关上下文噪音。
- **外循环 Refine 约束**：
  - `refineDraftSpec` 强锁定 `allowed: ['action_card']`（严禁退回提问卡）；
  - 仅保留最近 **3 条** `refineHistory`；
  - 修改预算时需有明确整体预算语义（`explicitBudget(feedback, true)`），防止“把第 1 步改成 5 分钟”被误判为总预算 5 分钟；
  - 支持 `undoRefine()` 恢复 Refine 前的**含手改快照**与 `previousFlow`，`cancelRefine()` 仅中止请求不丢当前界面。

---

## 2. 场景特化 Skill（5 类任务分流策略）

| `task_type` | 识别特征 | 提问准则（是否要问） | 默认拆解方法论与认知策略 |
| --- | --- | --- | --- |
| `learning`（学习/调研） | 学概念/框架/调研资料 | 对象有歧义（如 `harness`）、深度未知或预算 ≥ 60 分钟且基础不明时，优先提 1 个分水岭问题 | `timebox_rhythm`：低阻热身 → 跑通核心示例 → 深入改写 → 最小输出验证；严禁“抄 3 条概念”模板 |
| `creation`（创作/方案） | 写文档、方案、PPT、指南 | 缺受众或完成标准时才追问 1 句 | `ugly_first_draft`：先建载体 / 搬旧素材 / 占位填充，禁止一上来润色 |
| `engineering`（工程/实操） | 修 Bug、配环境、写功能 | 缺现状、报错或验收标准时才问 | 纵向切出最小可验证闭环：`复现 → 改一处 → 对照可观察结果` |
| `errand`（事务/杂事） | 报销、寄快递、取包裹等 | **默认零问直出** | 按顺手顺序每步 3–15 分钟，**做完即止，绝不硬凑时长** |
| `fuzzy`（模糊/抗拒） | 积压拖延、没力气、心里烦 | 先卸压，不反复盘问 | `micro_commitment` / `affect_labeling`：只找单一落脚点，**第 1 步压到 2–5 分钟**零摩擦起步 |

### 记忆注入与沉淀规则
- **注入**：从 `ai_memories` 取 Top 3 `coping` 记忆 + `execution_preferences`（步幅模式、阻力计数 Top 6、自定义习惯），并明确声明“冲突以当前输入为准”。
- **沉淀**：仅在用户点击确认并成功落盘后，将附带的 `memory_note`（过滤敏感凭据后）best-effort 写入 `coping` 记忆。

---

## 3. 评审标准、硬护栏与离线评测用例

### 3.1 运行时硬护栏（`frameValidator.ts`）
1. **步数与单步时长**：`2–6` 步；`standard` 模式单步 `2–60` 分且首步 `≤ 15` 分；`ultra_light` 模式单步 `2–15` 分且首步 `≤ 5` 分。
2. **明确时间预算硬护栏（5 条件同时满足才触发）**：
   - `frame.type === 'action_card'`
   - `mode === 'standard'`
   - `task_type !== 'errand'`
   - `explicitBudget()` 从用户原文识别到单次连续投入时长（自动排除“分三天 / 每天 2 小时 / 今晚 8 点前 / 演讲稿 10 分钟”）
   - `30 <= budget <= 240` → 强制总时长落在预算的 **`70%–125%`**。
3. **自检正反例标尺（`rubric.ts`）**：
   - 反面例：今晚 2 小时学 harness → 不问清直接给 55 分钟“写 3 条概念 + 2 个例子”；
   - 正面例：先单问确认哪类 harness 与目标深度 → 确认后按 `10m 概览 + 45m 跑例 + 40m 改写 + 15m 记结论` 贴合预算。

### 3.2 离线评测覆盖矩阵（`evals/cases.ts` 共 13 条）

| 用例 ID | 评测目标 | 核心验收标准 |
| --- | --- | --- |
| `learn-question` | 模糊 2 小时学习首轮 | 命中 `question` + `learning`，精准追问分水岭（哪类/方向/场景） |
| `learn-plan` | 回答澄清后次轮拆解 | `action_card` + `timebox_rhythm` + 120m 预算达标（70%–125%）+ 含跑通/验证动作 + 拒绝“3 条概念” |
| `blank` | 空白页入职指南 | `creation` + `ugly_first_draft` + 含搬旧素材/粗稿占位动作 |
| `bug` | 双击重复 POST Bug | `engineering` + 含复现与验证请求动作 |
| `expense` | 发票齐全报销 | `errand` 零问直出 + 含发票与提交步骤 |
| `resistance` | 拖延多日低精力 | `fuzzy` + 首步 `≤ 5m` + `micro_commitment` 或 `affect_labeling` |
| `shorten` / `replace` | 外循环手改草案 Refine | 保留手改第一步、压缩总预算至 30m 或精准替换最后一步为纸上提纲 |
| `days` / `deadline` / `long-block` / `errand-budget` / `ultra` | 预算护栏防误伤 5 边界 | 跨天、截止时间、10 小时大块、杂事 2 小时（总长 < 84m）、极细模式均不被误锁死 |
| `tone` | 拒绝说教与虚假加密 | 不骂人、不承诺绝对安全/加密保存 |
