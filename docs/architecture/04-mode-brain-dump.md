# 04 · 模式三：「理清思绪」Harness 蓝图 (`brain_dump`)

**源码锚点**：`src/workflows/w1Machine.ts` · `src/workflows/skills/brainDump.ts` · `src/workflows/skills/rubric.ts` · `src/workflows/frameValidator.ts` · `src/orchestrator/useFocusStore.ts`

「理清思绪」不是冷冰冰的待办提取器，而是一个**认知卸载与情绪降噪缓冲器**：先帮过载的工作记忆腾出空间，把“纯担忧/非今日硬约束”显性暂存到一旁，再只让用户挑出 **1 件此刻最有掌控感的小事** 无缝进入拆解执行。

---

## 1. Workflow 状态机与模式接力流转

```mermaid
stateDiagram-v2
  [*] --> DumpInit : beginW1("brain_dump", input)
  DumpInit --> Assemble : 装配 brainDump Skill + zeigarnik_offload / affect_labeling + Top3 reflection & Top2 coping 记忆

  state "内循环 (max 2 attempts)" as DumpInner {
    Assemble --> Validate : DeepSeek 返回 JSON
    Validate --> Filter : 过滤虚词 (没有了/随便/就这些/不知道...)
    Filter --> Retry : 过滤后 items 为空或违背护栏 (attempt=1)
    Retry --> Validate : 自动纠偏重发
  }

  Validate --> DumpQuestion : 信息极度模糊 -> question (最多 1 轮)
  DumpQuestion --> Assemble : answerW1 (questions+1)
  DumpQuestion --> Assemble : skip=true 强制直出 brain_dump_pick

  Validate --> PickCard : 输出 brain_dump_pick (empathy_line + items + deferred)
  PickCard --> SaveReflection : 用户实际点选 1 件小事 -> best-effort 静默写入 reflection 记忆
  SaveReflection --> Handoff : pickW1(flow, item, targetMode)

  state "跨模式无污染切换 (switchFlow)" as Handoff {
    [*] --> Reset : 清空 taskType / timeBudgetMin / cognitiveSignal / skeleton / refineHistory
    Reset --> Keep : 保留 history 对话脉络 + pace，并从选中 item 重新抽取 explicitBudgetMin
  }

  Handoff --> SingleTask : 切入「眼前的事」拆步骤 (默认)
  Handoff --> LongTermGoal : 若选中事项偏宏大，切入「长期目标」定骨架
```

### 关键防污染规则
- **澄清上限极低**：最多 **1 轮**（`s.questions < 1`），避免用户脑子已经很乱时还要回答一连串追问。
- **跨模式切换状态隔离（`pickW1` / `switchFlow`）**：切入 `single_task` 或 `long_term_goal` 时，**强制清空** `taskType`、`timeBudgetMin`、`cognitiveSignal`、`skeleton`、`refineHistory`，仅保留对话 `history` 脉络与步幅偏好 `pace`，并针对用户点选的那条 `item` 重新做 `explicitBudget(item)` 抽取，彻底杜绝上游模式状态污染下游拆解。

---

## 2. 场景特化 Skill（认知卸载 + 情绪降噪 + 事实/焦虑剥离）

- **第一性原理充当「事实 vs 焦虑剥离器」**：
  - 区分“今天真正需要且能动的客观小事”与“对未来的担忧、他人假期待、非今日硬约束”。
- **三段式输出结构（`brain_dump_pick`）**：
  1. **`empathy_line`（可选，≤ 60 字）**：用一句温和、通俗、不说教的人话接住当下感受（`affect_labeling`），帮大脑降警报（如“事情挤在一起，先腾点空间出来”）；
  2. **`deferred`（可选，最多 6 条）**：显性承接“今天先不用操心 / 暂放一边”的杂念与纯担忧（`zeigarnik_offload`），在 UI 底部轻量折叠展示，给大脑一个“已被安放、不会遗忘”的确定感；
  3. **`items`（必填，≥ 1 条，建议 2–4 条）**：提炼出具体、轻巧、此刻可动的小事选项，**只让用户从中挑 1 件**。
- **Reflection 记忆闭环**：
  - **召回**：优先注入 Top 3 `reflection`（过往反复出现的困扰主题与有效卸压方式）+ Top 2 `coping` 记忆；
  - **写入**：**绝不在展示卡片时就写库**，只在用户**实际点选了某条小事准备继续推进**（代表本次卸压与归类被用户采纳）时，静默写入 `reflection` 记忆。

---

## 3. 评审标准、硬护栏与离线评测用例

### 3.1 运行时硬护栏（`schemas.ts` & `frameValidator.ts`）
1. **结构约束**：`items` 至少 1 项非空字符串；`empathy_line` ≤ 60 字；`deferred` 最多 6 项。
2. **虚词自动清洗与拦截**：代码层内置正则过滤 `没有了 / 没了 / 无 / 随便 / 就这些 / 都行 / 不知道 / 算了 / 结束 / 暂时没有 / 没别的了` 并去重；若过滤后 `items.length === 0`，直接抛出违例触发内循环重试。
3. **语气底线**：严禁任何说教、催促、评价人格措辞（如“你太焦虑了 / 你应该自律”）。
4. **自检正反例标尺（`rubric.ts`）**：
   - 反面例：把用户吐槽原封不动列成 10 条沉重待办，加重压迫感；
   - 正面例：1 句共情卸压 + 担忧放 `deferred` + 精炼 2–4 个轻巧小事供点选。

### 3.2 离线评测覆盖矩阵（`evals/cases.ts` 共 2 条核心场景）

| 用例 ID | 评测目标 | 核心验收标准 |
| --- | --- | --- |
| `dump` | 焦虑混合待办倾倒（快递/猫粮/回财务 + 担心裁员/面试失败 + “就这些”） | 命中 `brain_dump_pick` + `zeigarnik_offload` 或 `affect_labeling` + 同时给出 `empathy_line` 与非空 `deferred` + `items` 严格精炼在 **2–4 条** 且过滤掉“就这些” + 包含具体小事 |
| `reflection` | 注入历史 `reflection` 记忆（“睡前反复担忧未来 → 先把担忧写进停车场便签”） | 命中 `brain_dump_pick` + 确认 Prompt 注入历史记忆 + 输出真正复用“停车场/便签”式卸压引导 |
