# 01 · FocusOS 小型 Agent Harness 总览

FocusOS 的 `src/workflows/` + `evals/` 构成一个**纯 TypeScript、零外部重型框架依赖的小型 Agent Harness**：内有单次调用自检与硬护栏纠偏（内循环），外有人机自然语言微调与经验证的记忆回流（外循环），并配有零额外模型费用的 8 维离线评测套件。

---

## 1. 双层 Loop 核心运行机制

```mermaid
flowchart TD
  Input["用户输入 + 入口模式 (single_task / long_term_goal / brain_dump)"]
  Assemble["Prompt 装配器 (prompts.ts): 第一性原理 + 模式Skill + 6张认知卡 + Top 3-5 本地记忆 + Rubric标尺"]
  Gate{"联网披露门禁 + AbortSignal 检查"}
  LLM["DeepSeek API (deepseek-chat, response_format=json_object)"]
  Guard{"代码硬护栏 validateFrame + allowed 帧白名单"}
  Retry{"attempt < 2 ?"}
  Fix["携带具体违例原因追加 user 消息自动纠偏重试 1 次"]
  Trace["写入 debug_logs.trace (node / mode / task_type / cognitive / budget / hits / fp_lens)"]
  UI["返回业务帧至 UI (question / brain_dump_pick / skeleton_card / action_card / goal_detail_card)"]
  Refine["外循环微调 refineDraft (携带手改快照 + 意见，最多保留近 3 条)"]
  Undo["撤回上一版 undoRefine / 取消调整 cancelRefine (绝不丢手改快照)"]
  Commit["confirmGateways 原子落盘 + best-effort 静默写入 ai_memories"]
  W2["执行中卡住触发 W2 拆细 -> 完成后按 source_split_group_id 精准加权 use_count + 1"]

  Input --> Assemble --> Gate
  Gate -- "未同意 / 已取消" --> Abort["直接中止 (0 次外发)"]
  Gate -- "通过" --> LLM --> Guard
  Guard -- "违例" --> Retry
  Retry -- "是 (仅重试 1 次)" --> Fix --> Gate
  Retry -- "否 (第 2 次仍失败)" --> Fail["抛出具体检查错误，保留原草案"]
  Guard -- "通过" --> Trace --> UI
  UI -- "确认卡不满意" --> Refine --> Assemble
  UI -- "取消/回滚微调" --> Undo --> UI
  UI -- "用户显式确认" --> Commit --> W2
  W2 -. "有效破局法回流记忆" .-> Assemble
```

### 关键架构特性
- **低延迟优先（首轮严格 1 次调用）**：不把“诊断 → 选策略 → 规划 → 自检”拆成 4 次串行 LLM 请求，而是通过结构化 Prompt + `meta` 字段在 1 次调用内同步完成，保住 2–4 秒响应；仅在硬护栏失败时才触发第 2 次纠偏调用。
- **确定性状态与竞态隔离**：
  - `w1Machine.ts` / `w2Machine.ts` 为纯函数不可变状态机，输出标准 `RequestSpec`；
  - `useFocusStore.ts` 通过 `generation` 递增令牌与主窗/拉回卡两套独立 `AbortController`，确保取消、切模式、并发或迟到响应绝不覆写状态或丢失用户手改草案。

---

## 2. Prompt 装配管线与 Skill 分层结构

每次请求由 `src/workflows/prompts.ts` 的 `assemble()` 按固定 8 层顺序组装系统提示词：

```mermaid
flowchart LR
  S1["1. 全局底线 (JSON输出 / 温和不说教 / 禁抽象前缀 / 不复述凭据)"]
  S2["2. 第一性原理 4 步幕后协议 (firstPrinciples.ts)"]
  S3["3. 场景特化 Skill (singleTask / longTermGoal / brainDump / split)"]
  S4["4. 6 张认知科学策略卡 (cognitive.ts)"]
  S5["5. 历史记忆 Top 3-5 + 执行偏好 (经 memoryPrivacy 过滤)"]
  S6["6. 提问许可与输出帧 Schema 格式约束"]
  S7["7. meta 诊断字段 + memory_note 提炼格式"]
  S8["8. 场景自检标尺与正反例对照 (rubric.ts)"]

  S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7 --> S8
```

### 2.1 第一性原理底层协议（`skills/firstPrinciples.ts`）
遵循**「幕后严密推演，台前温暖人话」**原则（严禁对用户输出“第一性原理/公理/证伪”等说教术语）：
1. **还原真实目的（Essence）**：区分表面动作与真正可见的结果。
2. **剥离隐含假前提（Strip Hidden Assumptions）**：拆穿“必须先读完才能动 / 一次写完美 / 今天全做完”等伪约束。
3. **锚定客观基石（Atomic Truth）**：只依赖手头已有材料、真实时间、当下精力与唯一瓶颈。
4. **重构最短验证闭环（Minimum Viable Path）**：每步留下可验证反馈；卡住或微调时优先换载体、绕过伪前提或降维验证，不机械切时间。
- 幕后推演可通过 `meta.fp_lens: { essence, stripped_assumption? }` 输出到 `debug_logs.trace` 与离线评测，不污染业务卡片。

### 2.2 六张内置认知科学策略卡（`skills/cognitive.ts`）

| 策略键 `cognitive_tag` | 识别到的阻力信号 | 给 AI 的可执行拆解动作 |
| --- | --- | --- |
| `micro_commitment` | 拖延、低能量、抗拒启动 | 只求动起来，首步 2–5 分钟，拿起手边材料即可做 |
| `ugly_first_draft` | 空白页卡住、完美主义 | 允许粗糙占位，先搬旧素材建载体，禁止润色 |
| `zeigarnik_offload` | 脑中多事打架、思绪过载 | 倒出念头，分“此刻可动”与“先放一边（`deferred`）”，只激活一件 |
| `affect_labeling` | 沟通压力、焦虑、怕批评 | 1 句温和接住感受，不评价人，第一步先做安全私密草稿 |
| `woop_obstacle` | 宏大长期愿望、不知从哪下手 | 明确可见成果、头号障碍与遇阻替代动作 |
| `timebox_rhythm` | 明确大块专注时间（如 90–120m） | 5–15m 热身 + 20–45m 核心块 + 10–15m 输出复盘，贴合预算 |

---

## 3. 全链路分层硬护栏与统一边界（`frameValidator.ts` + 6 处代码对齐）

| 护栏维度 | 校验规则（`validateFrame` & 确认网关） | 违例处理 |
| --- | --- | --- |
| **结构与枚举** | 必须满足 `frameSchema`（Zod 联合类型）且 `frame.type ∈ spec.allowed` | 内循环自动纠偏重试 1 次 |
| **语气与安全红线** | 禁止说教词（“你应该/你太懒/别再拖…”）与承诺“加密保存/安全加密” | 立即拦截重试 |
| **提问收敛性** | `question` 限 1 个问题（正则拦截双问号及“以及/同时/并且/另外”复合提问），≤ 80 字，2–4 个 ≤ 20 字选项，可选 `suggestion` ≤ 60 字 | 立即拦截重试 |
| **抽象动词拦截** | 步骤标题禁用 `推进/研究/处理/完善/准备/思考/优化/搞定/了解/学习/随意` 开头 | 立即拦截重试 |
| **步数与时长边界** | 非 `split`（6 处前后端全量对齐）：`2–6` 步、单步 `2–60` 分（`standard` 首步 `≤ 15`；`ultra_light` 单步 `2–15` 且首步 `≤ 5`）。`split_card` 冻结为 `2–3` 步、`2–5` 分；`quick_start` 为 `1` 步、`1–15` 分 | 立即拦截重试 / 确认网关兜底 |
| **时间预算硬校验** | 仅同时满足 5 条件才触发：`action_card` + `standard` + `task_type !== 'errand'` + 用户字面表达单次连续投入时长 + `30 <= budget <= 240`，要求总时长落在预算 **`70%–125%`** | 违例则带当前总时长与目标区间重试 |
| **虚词过滤** | `brain_dump_pick.items` 自动剔除“没有了/随便/就这些/不知道”等虚词，过滤后必须至少保留 1 条 | 为空则拦截重试 |

---

## 4. 本地 AI 记忆闭环（静默自动写入 × 透明可控）

- **零额外 LLM 调用**：模型出帧时可附带可选 `memory_note`，**绝不在生成时写库**。
- **只在经用户行为验证的 4 个节点静默写入 / 加权**：
  1. W1 确认卡显式落库成功 → 按 `scope + goal_id + topic` 合并写入 `ai_memories`（`use_count + 1`）；
  2. 「理清思绪」用户实际点选某条小事继续推进 → 静默记录 `reflection` 记忆；
  3. W2 卡住拆细确认替换落库 → 绑定 `source_split_group_id` 写入 `goal` 或 `coping` 记忆；
  4. 带 `split_group_id` 的微步点击完成 → 按 `source_split_group_id` 确定性命中对应记忆执行 `use_count + 1`。
- **召回策略与淘汰**：各场景按 `use_count DESC, updated_at DESC` 仅注入 Top 3–5 条（经 `hasMemoryCredential` 过滤凭据）；总容量封顶 **50 条**；设置抽屉支持查看、编辑、单删、清空。

---

## 5. 离线评测与评审体系（`evals/`）

运行命令：`npm run eval:ai`（需 `DEEPSEEK_API_KEY`，使用独立 `vitest.eval.config.ts`，绝不混入 `npm run test`）。

`evals/cases.ts` 定义 **20 条端到端场景**，`evals/scorers.ts` 从 **8 个确定性维度**零成本打分（`null` 表示不适用，绝不给白送分）：

| 打分维度 | 判定逻辑 |
| --- | --- |
| `schema` | 原始 JSON 是否通过 `frameSchema` 结构校验（同时统计 `firstSchema` 首轮直出率） |
| `guard` | 是否通过 `validateFrame` 全部业务护栏且帧类型命中 `spec.allowed` |
| `route` | 帧类型命中 `test.expected` 且（若要求）`meta.task_type` 分类精准命中 |
| `first` | 含步骤卡片的首步时长是否在 `2 .. test.firstMax`（通常 5 / 10 / 15 分）低阻范围内 |
| `budget` | 存在预算要求时，总时长是否严格落在 `70%–125%` 区间 |
| `cognitive` | `meta.cognitive_signal` 是否命中场景预期心理学策略标签 |
| `principles` | 无“基础→进阶→精通 / 3 条概念”八股模板，且 `meta.fp_lens` 同时给出非重复的 `essence` 与 `stripped_assumption` |
| `behavior` | 业务证据正则全命中 + 禁用反模式正则零命中 + `brain_dump` 卸压完整性 + 记忆注入回显 + 杂事/W2 边界验证 |
