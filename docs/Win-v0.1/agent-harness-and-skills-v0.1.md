# FocusOS Desktop v0.1 — 自适应闭环规划工作流、特化 Skill、认知记忆与轻量 Harness 设计方案

> **状态**：设计定稿（融合版，已通过审核员只读契约审稿 `APPROVE`，作为阶段 1–3 前后端共同遵守的权威契约）。
>
> **目标**：将 FocusOS 的 AI 工作流升级为一个**「内有自检、外可迭代、越用越懂你」的双层闭环（Loop）**：围绕**眼前的事 / 长期目标 / 理清思绪**三大场景特化方法论与认知科学策略，用硬性指标与正反例检验“降低启动压力”是否达成，配合本地透明、静默自动沉淀的轻量记忆系统与零依赖离线评测，打造轻量桌面端下的高质感 AI 执行护航体验。

---

## 1. 背景与核心设计决策（已拍板）

首轮方案审阅与需求深化后，敲定以下核心架构决策：

1. **融合版双层 Loop（体验深度 × 响应速度兼得）**
   - **不做重型框架、不自建多跳图引擎**：砍掉原初稿的 `PocketFlow` 引擎抽象，沿用现有 `w1Machine.ts` 不可变状态 + 纯函数 `RequestSpec` 范式，严守 `AGENTS.md` 单向依赖边界（`src/workflows/` 纯 TS，零 React/Zustand/Tauri 依赖）。
   - **首轮严格 1 次 LLM 调用**：常规路径 1 次请求完成「状态/任务类型诊断 + 认知策略选择 + 提问或直出草案 + 自检」，保住 2–4 秒低延迟；仅在代码硬护栏不通过时自动带具体毛病重试 1 次（内循环），或由用户在确认卡发起自然语言调整进入下一轮（外循环）。
2. **三大入口模式 × 场景特化 Skill × 认知科学策略库**
   - 用户的 **3 种入口模式**（`single_task` / `long_term_goal` / `brain_dump`）作为不可被擅自覆盖的**流程主骨架**；
   - 每种模式拥有专属 Skill、硬性达标指标与精选正反例，并按需调用内置的**心理学/脑科学认知干预卡片**（而非机械一刀切）。
3. **静默自动写入、透明可控的本地 AI 记忆系统**
   - 零向量库、零额外 LLM 请求：基于本地 SQLite（与浏览器存储双轨同步）维护三类记忆（通用执行画像 + 长期目标档案 + 思绪与破局笔记）；
   - 在用户**真正确认落库 / 采纳事项 / 完成卡住拆细**时静默自动提炼与加权，避免记住未采纳的无效建议；
   - 设置中心提供完整可视化管理（查看、编辑、单条删除、一键清空），完全透明可控。
4. **放弃 `Evalite`，改用零依赖 Vitest 评测套件**
   - 规避 `evalite@0.19.0` 强依赖 `better-sqlite3@^11.6.0` 在 Windows + Node 24.18.1 下的原生模块编译雷区，直接通过独立 `vitest.eval.config.ts` 运行离线回归评测。

---

## 2. 总体架构与目录边界

保持单向依赖：`src/ui -> src/orchestrator -> src/workflows / src/adapters -> src/domain`。

```text
src/workflows/                    # 纯 TS，严禁引入 react / zustand / ui / orchestrator / @tauri-apps/*
├── schemas.ts                    # 帧 Schema、共享步数/时长常量、meta 与 memory_note 结构
├── frameValidator.ts             # 分层硬护栏（对外导出路径不变，兼容现有测试与引用）
├── deepseekClient.ts             # DeepSeek 请求、内循环纠偏重试、AbortSignal 透传、结构化 trace
├── w1Machine.ts                  # W1 状态机（单任务/长期目标/理清思绪）+ refineDraftSpec
├── w2Machine.ts                  # W2 卡住再拆细与局部展开（注入目标档案与破局记忆）
├── prompts.ts                    # 统一 Prompt 装配入口（薄桥接，汇总 skills + 记忆 + rubric）
├── skills/
│   ├── firstPrinciples.ts        # 第一性原理底层推理协议（4步剖析：本质目的→剥假前提→锚基石→重构最短闭环）
│   ├── cognitive.ts              # 6 张认知科学/心理学策略卡片（按阻力信号按需挂载）
│   ├── singleTask.ts             # 「眼前的事」特化 Skill（5 类任务分流 + 提问准则 + 弹性编排）
│   ├── longTermGoal.ts           # 「长期目标」特化 Skill（WOOP 障碍预演 + 阶段切片 + 目标记忆用法）
│   ├── brainDump.ts              # 「理清思绪」特化 Skill（认知卸载 + 情绪降噪 + 挑一件事）
│   └── rubric.ts                 # 达标硬指标与精选正反例子库（Few-shot / 自检标尺）
```

---

## 3. 双层 Loop 工作流设计

### 3.1 内循环（单次调用内自检 + 护栏自动纠偏）

```text
用户输入 + 当前模式(single_task / long_term_goal / brain_dump)
   │
   ▼
[装配上下文] 场景特化 Skill + 精选 Top 3–5 条本地记忆 + 达标硬指标与正反例
   │
   ▼
[1 次 DeepSeek 调用]
   │  模型同步完成：① 第一性原理剖析（本质目的 / 剥离隐含假前提 / 客观基石）
   │                ② 识别 task_type / cognitive_signal / time_budget_min
   │                ③ 产出业务帧（question / brain_dump_pick / skeleton_card / action_card / goal_detail_card）
   │                ④ 附带简短自检 note（含可选 fp_lens）与可选 memory_note（绝不直接写库）
   ▼
[代码硬护栏 validateFrame]
   ├── 通过 ──► 返回业务帧（写 trace 到 debug_logs）──► 交还 UI 展示
   └── 未通过（attempt < 2）──► 携带具体违例原因自动重试 1 次（校验联网披露 + AbortSignal）
```

### 3.2 外循环（人机持续微调 + 经验自动回流记忆）

```text
澄清提问（可选，保留“直接帮我拆”逃生口 & 切换模式 switchFlow）
   │
   ▼
可编辑确认卡（action_card / goal_detail_card）
   ├── 不满意 ──► 用户输入修改意见或点快捷胶囊 ──► [refineDraft]（携带手改后快照 + 意见）──► 回到确认卡
   ├── 取消调整 ─► [cancelRefine] 仅中止请求，完整保留当前草案与手改内容
   └── 确认落库 ─► [confirmGateways 原子事务落盘] + 静默提炼/更新 ai_memories
                        │
                        ▼
                 执行计时中卡住（W2）──► 拆成 2–3 个 2–5 分钟微步 ──► 确认替换 + 静默记入有效破局法
                        │
                        ▼
                 完成拆细步骤 ──► 对应记忆 use_count + 1（自然优胜劣汰）
```

> **流程主骨架保护与模式切换重置规则**：
> - `W1` 显式扩展字段：`taskType?: TaskType`、`timeBudgetMin?: number`、`cognitiveSignal?: CognitiveTag`、`refineHistory: string[]`（最多保留最近 3 条微调意见）。
> - `beginW1` 初始化 `refineHistory: []`，`taskType / timeBudgetMin / cognitiveSignal` 均为 `undefined`。
> - **`switchFlow(answer, nextMode)` 与 `pickW1(s, item, nextMode)` 切换模式时，必须清空 `taskType`、`timeBudgetMin`、`cognitiveSignal`、`skeleton` 与 `refineHistory`**（仅保留 `history` 对话脉络与 `pace`），杜绝跨模式状态污染。
> - `long_term_goal` 完整保留两阶段确认（`skeleton_card` → `refineW1` 确认主攻阶段并重置 `questions: 0` 与 `refineHistory: []` → `goal_detail_card`），原 `refineW1` / `w.refine` 命名不变；确认卡的自然语言修订统一命名 `refineDraft` / `refineDraftSpec`。
> - **`refineDraftSpec` 强约束**：固定 `allowed: [currentCard.type]`（仅允许返回与当前草案同类型的 `action_card` 或 `goal_detail_card`，禁止退回 `question`、`skeleton_card` 或 `brain_dump_pick`）；统一接收结构化 `RefineContext`，同时兼容 W1（含 `flow.history`、`flow.skeleton`、主攻阶段名、`taskType`、`timeBudgetMin`、最近 3 条 `refineHistory`）与规划箱局部展开（`flow === null` 时从 `target` 组装 `goal` / `stage` / `task` 标题与背景），并携带当前手改快照 `currentCard` 与本次 `feedback`。

---

## 4. 第一性原理底层协议、三大模式特化 Skill、认知策略库与达标标尺

### 4.0 第一性原理底层推理协议（`src/workflows/skills/firstPrinciples.ts`）

第一性原理的核心不是套用“别人通常怎么做”的类比模板，而是**把事情与困难剥离到不可再分的客观事实，再从零重构最短可行路径**。在 FocusOS 中，它被嵌入为所有场景与 W2 卡住拆细共享的 **4 步幕后分析协议**（遵循**「幕后严密推演，台前温暖人话」**原则：绝不对用户堆砌“第一性原理/公理/证伪”等说教术语）：

1. **还原真实目的（Essence）**：区分“用户表面说要做的动作”与“这件事真正不可省略的本质结果”（如“学 harness”的本质是理解核心闭环并能用起来，而非抄几条概念笔记）。
2. **揪出并剥离隐含假前提（Strip Hidden Assumptions）**：识别把人压垮的“惯例/完美主义/他人期待”假约束（如“必须先读完 50 页文档才能动手”“必须一上来写出完美终稿”“今天必须同时搞定这 6 件事”）。
3. **锚定客观基石（Atomic Truth）**：只保留不可证伪的现实条件——手头已有材料、真实可用时间、当下精力与真正唯一的卡点。
4. **从零重构最短验证闭环（Minimum Viable Path）**：仅用客观基石设计最低启动阻力、最快见到可见反馈的第一步与推进路径。

**贯穿全流程的 5 个嵌入点**：
- **眼前的事**：提问优先指向“剥清本质目的或证伪假前提”的分水岭；拆解跳过行业八股模板，直奔最短闭环。
- **长期目标**：骨架划分按“决定成败的不可省略核心里程碑”重构（拒绝“基础→进阶→精通”空泛模板），结合 WOOP 揪出头号假前提与真实阻塞。
- **理清思绪**：充当「客观事实 vs 假期待/纯焦虑」剥离器，把非今日硬约束放入 `deferred`，只留当下真能动的最小事项。
- **W2 卡住再拆细 & 确认卡 Refine**：先追问卡住是不是因为原步骤建立在错误假设/高阻力载体上，必要时直接换载体、绕过伪前提或降维验证，而不只是把 10 分钟机械切成两个 5 分钟。
- **可观测与记忆沉淀**：帧的 `meta` 支持可选轻量字段 `fp_lens?: { essence: string; stripped_assumption?: string }`（仅落入 `debug_logs.trace` 与离线评测，不污染业务实体）；`ai_memories` 重点沉淀“用户常背的隐含假前提（`difficulty`）→ 剥离后真正管用的重构解法（`effective_strategy`）”。

### 4.1 内置认知科学 / 心理学策略卡片（`src/workflows/skills/cognitive.ts`）

用温和、去说教、通俗可操作的方式指导 AI“对症开方”（绝不在界面上堆砌学术名词，只在内部策略与共情短句中自然化用）：

| `cognitive_tag` | 识别到的阻力信号 | 心理学/脑科学依据 | 给 AI 的可执行拆解动作 |
| --- | --- | --- | --- |
| `micro_commitment` | 拖延已久、精力低、一想到就烦 | 行为激活 / 降低任务启动摩擦 | 第 1 步压到 2–5 分钟零门槛物理动作，目标只是进入动量状态 |
| `ugly_first_draft` | 面对空白页卡住、追求完美不敢动笔 | 完美主义回避 / 降低评价威胁 | 明确把第 1 步定为“出粗糙占位/搬现成素材”，主动允许“先写烂版本” |
| `zeigarnik_offload` | 脑中多件事打架、思绪混乱焦躁 | 蔡格尼克效应 / 工作记忆超载 | 先把所有念头倒出来并分成“此刻可动 / 先放一边”，只激活 1 件最小的事 |
| `affect_labeling` | 表达焦虑、怕做不好、沟通压力 | 情绪命名降噪（降低杏仁核警报） | 先用 1 句温和短句接住感受、剥离“事难”与“人差”，第一步先做安全私密草稿 |
| `woop_obstacle` | 宏大长期目标、不知道从哪下手 | WOOP 障碍预演（愿望-结果-障碍-计划） | 先锚定可见里程碑，主动点出最可能卡壳的 1 个阻力，再切出当下唯一推进块 |
| `timebox_rhythm` | 给出明确大块专注时间（如 90 分钟 / 2 小时） | 注意力节律与时间盒约束 | 采用“低阻热身(5–15m) + 核心沉浸块(20–45m) + 最小输出复盘(10–15m)”贴合预算 |

### 4.2 三大入口模式特化方法论

#### 模式 A：「眼前的事」（`singleTask.ts`）
在 `single_task` 主骨架下，按 5 类任务分流：
- **`learning`（学习/调研）**：对象有歧义（如 `harness`）、深度未知或预算 ≥ 60 分钟且未说基础时，优先提 1 个关键分水岭问题；编排采用“低阻热身 + 核心深入块 + 最小输出验证”，贴合时间预算。
- **`creation`（创作/方案）**：缺受众或完成标准时问 1 句；优先用 `ugly_first_draft`，先建载体/搬旧素材再分块填充。
- **`engineering`（工程/实操）**：现状/报错或验收标准不清时问 1 句；按最小可验证闭环纵向拆解，每步有可观察结果。
- **`errand`（事务/杂事）**：信息通常清晰，**默认零问直出**，按顺手顺序排成轻快清单（3–15 分钟/步），不硬凑时长。
- **`fuzzy`（模糊/抗拒）**：先降压剥离出单一最小落脚点，第 1 步严格控制在 2–5 分钟零摩擦起步（`micro_commitment` / `affect_labeling`）。

> 首轮调用内含 5 类精简判断表（约 500 tokens）一次性产出 `question` 或 `action_card` 并带出 `meta.task_type`；从第 2 轮（回答澄清后出卡 / `refineDraft`）开始，仅按已锁定 `task_type` 挂载对应单类子策略细则。

#### 模式 B：「长期目标」（`longTermGoal.ts`）
- **阶段 1（`skeleton_card`）**：围绕交付物、当前基础、时间边界与**头号潜在障碍（WOOP）**定调，最多 3 问；仅给 2–5 个推进阶段并标出当前唯一主攻阶段，不一次性铺开全部细节。
- **阶段 2（`goal_detail_card` 与规划箱局部展开）**：只细化主攻阶段（2–5 个任务，仅首选任务带 2–6 个具体步骤），自动注入该目标的 **`goal` 级历史记忆**（曾经卡在哪里 + 上次怎么跨过去的），防止重蹈覆辙。

#### 模式 C：「理清思绪」（`brainDump.ts`）
- 目标从“冷冰冰提取待办”升级为**“先给大脑卸压，再挑出 1 件最有掌控感的小事”**。
- `brain_dump_pick` 帧保持 `items: string[]` 必填不变，新增两个轻量可选字段：
  - `empathy_line?: string`（≤ 60 字）：一句温和通俗的卸压/归类短句；
  - `deferred?: string[]`（最多 6 条）：帮用户显性归入“今天先不用操心 / 暂放一边”的杂念或纯担忧，缓解后台焦虑；
- 自动注入历史 `reflection` / `coping` 记忆，识别用户反复出现的困扰模式与偏好的降压破局方式。

### 4.3 达标硬指标与正反例子（`src/workflows/skills/rubric.ts`）

每个模式的 Prompt 尾部注入精炼的 **3 条达标自检标尺 + 1 组“烂拆法 vs 好拆法”对照例**：
- **眼前的事反面例**：用户说“今晚用 2 小时学 harness”，烂拆法是“不问清楚直接输出 5 步总计 55 分钟的‘写下 3 条概念 + 2 个例子’八股模板”；正面例是“先提 1 个单问确认学哪类 harness 与目标深度（可附默认假设），确认后按 10m 搭环境/看概览 + 45m 跑核心示例 + 40m 改写实操 + 15m 记关键结论贴合 2 小时”。
- **理清思绪反面例**：把用户吐槽原封不动列成 10 条沉重待办，增加压迫感；正面例是“1 句共情卸压 + 把纯焦虑项放入 `deferred` 暂缓 + 只提炼 2–4 件具体可动的小事供点选”。
- **长期目标反面例**：阶段名空泛如“学习基础→深入提升→总结完善”；正面例是“按可见产出划分阶段，并针对历史卡点把首选任务第 1 步降到 10 分钟内可启动”。

---

## 5. 分层护栏、步数时长统一与可观测 Trace

### 5.1 统一业务边界常量（彻底消除 6 处代码口径冲突）

所有非 `split_card` 场景（`action_card`、`goal_detail_card`、`commit_w1_single_task`、`commit_expand_task`、`commit_expand_stage`、`commit_w1_long_term_goal`）统一放宽为 **`2..=6` 步、单步 `2..=60` 分钟**；同时严格冻结 W2 与 `quick_start` 原有契约不变：

| 场景 | 步数范围 | 单步时长（存储/网关/UI 硬边界） | AI 生成护栏附加约束（`frameValidator`） |
| --- | --- | --- | --- |
| W1 普通任务 / 长期目标细化（`standard`） | `2–6` 步 | **`2–60` 分钟** | 第 1 步 `≤ 15` 分钟（`fuzzy` 倾向 `≤ 5` 分钟） |
| W1 普通任务 / 长期目标细化（`ultra_light`） | `2–6` 步 | **`2–60` 分钟**（允许用户手调） | 单步 `2–15` 分钟，第 1 步 `≤ 5` 分钟 |
| W2 卡住再拆细（`split_card`） | **`2–3` 步（不变）** | **`2–5` 分钟（不变）** | 保持原样 |
| 直接开始（`quick_start`） | `1` 步（不变） | **`1–15` 分钟（不变）** | 保持原样 |

> 解决原方案自相矛盾：不再在网关/存储/UI 端把 `standard` 下限锁在 5 分钟，确保 `fuzzy` 等场景的 2–4 分钟低阻力起步不会被自己拦截。

**同步修改的 6 处代码位置**：
1. `src/workflows/schemas.ts`（抽导出常量 `PLAN_STEP_LIMITS`：`action_card` / `goal_detail_card` `steps` `min(2).max(6)`；`question` `max(80)`、`options` 单项 `max(20)`，新增可选 `suggestion?: string` `max(60)`）；
2. `src/workflows/frameValidator.ts`（按上表校验时长与第 1 步阻力；撤掉 50+ 物理动词硬白名单，保留抽象前缀拦截；复合提问正则由 `/[?？].+/` 收窄为 `/[?？].*[?？]/`）；
3. `src/orchestrator/confirmGateways.ts`（非 `split` 步数 `2..6`、时长统一 `2..60`）；
4. `src/adapters/storageAdapter.ts`（`expand` 与 `commit_w1_single_task` 改为 `2..6` 步、`2..60` 分）；
5. `src-tauri/src/db.rs`（`w1` 与 `db_commit_expand_task` 改为 `2..=6` 步、`2..=60` 分；建表 SQL `CHECK(est_minutes>0)` 无需迁移）；
6. `src/ui/PlanCards.tsx`（非 `split` 时 `min = 2`、`max = 60`、步数上限 `6`）与 `src/ui/ExecutionPrefs.tsx`（更新默认时长文案为“常规弹性 / 极细低阻”）。
*(注：`src/orchestrator/dataPortability.ts` 校验为 `est_minutes > 0`，已天然兼容无需改动。)*

### 5.2 时间预算硬护栏的严格触发条件（防误伤）

仅当**同时满足以下 5 条**时，才触发总时长硬护栏（要求步骤总时长落在预算的 **`70%–125%`**，且不超过物理上限 `6 × 60 = 360` 分钟），其余场景一律降级为 Prompt 软引导：
1. `frame.type === 'action_card'`（`goal_detail_card` / `split_card` / `skeleton_card` 一律不触发）；
2. `mode === 'standard'`（极细模式不强制拉满大预算）；
3. `task_type !== 'errand'`（事务杂事做完即止）；
4. 用户原文明确表达了**单次连续投入时长**（如“用 2 小时 / 花 90 分钟”，排除跨天目标与“今晚 8 点前”类截止时间）；
5. **`30 <= time_budget_min <= 240`**（超过 4 小时的块只做切片软引导，绝不硬拦截导致死循环）。

### 5.3 结构化 Trace 与 `AbortSignal` 全链路

- **`debug_logs` 零破坏扩展**：
  - 保留原 7 列及 `result: '通过'` 契约不变（不破坏 `workflows.test.ts` 与设置页简明日志展示）；
  - 新建表 `debug_logs` 包含可空列 `trace TEXT`，并在 `db.rs` 的 `init()` 中通过 `pragma_table_info('debug_logs')` 做幂等迁移 `ALTER TABLE debug_logs ADD COLUMN trace TEXT`；
  - `db.rs` 中 `DebugLog` 结构体增加 `#[serde(default)] trace: Option<String>`，`append_log` 升级为显式 8 列 `INSERT INTO debug_logs(id,created_at,workflow,attempt,result,local_ms,api_ms,trace) VALUES(?,?,?,?,?,?,?,?)`；同步更新 `src-tauri/src/db/tests.rs` 的 `DebugLog` 初始化夹具（补 `trace: None`）；
  - TS `DebugLogEntry` 增加 `trace?: string | null`，记录精简摘要：`node / mode / task_type / cognitive / budget / hits`。
- **`AbortSignal` 透传**：
  - `HttpAdapter.post(key, body, signal?: AbortSignal)` 与 `DeepSeekClient.run(spec, key, currentOrSignal?)` 支持透传 `AbortSignal` 到 `fetch` / `desktopFetch` 及重试间隙；
  - 主窗（`ask` / `refineDraft`）与独立拉回卡（`askCard`）各自维护独立的 `AbortController`，互不干扰；
  - 检测到 `signal?.aborted` 时记 `result: '已取消'`，不向 UI 抛错误横幅；
  - 每次外发前（含纠偏重试）仍实时校验 `isDisclosureAccepted()`，保证未同意时 `0` 次外发。

---

## 6. 本地 AI 记忆系统设计（静默自动记忆 + 透明可管理）

### 6.1 数据模型与双轨存储

沿用现有 `execution_preferences` 作为「通用执行画像」，新增一张轻量表 `ai_memories` 统一承载「长期目标档案」与「思绪与破局笔记」：

```ts
export type MemoryScope = 'goal' | 'reflection' | 'coping'

export interface AiMemoryEntry {
  id: string
  scope: MemoryScope            // 'goal'=长期目标困难与解法 | 'reflection'=理清思绪困扰主题 | 'coping'=跨场景有效破局法
  goal_id: string | null        // scope === 'goal' 时关联目标 ID，其余为 null（逻辑关联，不设阻塞性外键）
  source_split_group_id: string | null // W2 拆细产生的记忆写入原步骤 ID（split_group_id），用于完成步骤时确定性加权
  topic: string                 // 简短主题（≤40字）
  difficulty: string            // 遇到的困难/阻力（≤80字）
  effective_strategy: string    // 有效解法或偏好（≤100字）
  cognitive_tag: string | null  // 关联认知策略标签（可选）
  use_count: number             // 采纳/生效次数（>= 1），用于排序与淘汰
  created_at: number
  updated_at: number
}
```

- **SQLite（`src-tauri/src/db.rs`）与 Browser（`src/adapters/storageAdapter.ts`）双轨一致性**：
  - `CREATE TABLE IF NOT EXISTS ai_memories(id TEXT PRIMARY KEY, scope TEXT NOT NULL CHECK(scope IN ('goal','reflection','coping')), goal_id TEXT, source_split_group_id TEXT, topic TEXT NOT NULL, difficulty TEXT NOT NULL, effective_strategy TEXT NOT NULL, cognitive_tag TEXT, use_count INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`
  - **注意既有测试同步**：`src-tauri/src/db/tests.rs` 中 `schema_and_plan` 断言表数量 `== 10`，新增 `ai_memories` 后需同步更新为 `11`。
  - 新增命令（复用 `db_change` 枚举以保持极薄接口）：`UpsertAiMemory`、`DeleteAiMemory`、`ClearAiMemories`（支持按 `scope` 或全清）、`BoostAiMemoryBySplitGroup`。
  - **严格区分「清空业务数据」与「备份全量导入」**：
    - `clear_business_data`：SQLite 仅执行 `DELETE FROM ai_memories WHERE scope = 'goal'`；Browser 仅保留 `d.ai_memories.filter((m) => m.scope !== 'goal')`（清除目标专属档案，保留跨目标 `reflection` / `coping` 经验，与 `execution_preferences` 策略一致）；
    - `import_data`：事务内先 `clear(c)` **再全量执行 `DELETE FROM ai_memories`**，随后全量导入备份中的 `ai_memories`（旧备份不含 `ai_memories` 时按空数组 `[]` 处理），避免旧 `reflection` / `coping` 残留或主键冲突；
    - `BrowserStorageAdapter.read()`：对旧版本本地缓存自动补齐 `data.ai_memories ??= []`。
- **备份导入导出（`src/orchestrator/dataPortability.ts`）**：
  - `Backup` Schema 新增 `ai_memories: z.array(...).default([])`，保证旧版备份文件 100% 向后兼容；导入时过滤掉 `goal_id` 不存在的孤儿 `goal` 记忆。
- **红线与隐私**：
  - 严禁将窗口完整标题、API Key 或敏感凭据写入 `ai_memories`；
  - 容量上限 **50 条**，超出时按 `use_count DESC, updated_at DESC` 自动保留最有效/最近的 50 条。

### 6.2 静默自动写入、确定性关联与事务边界

- **零额外 AI 请求**：模型在返回 `action_card` / `goal_detail_card` / `brain_dump_pick` / `split_card` 时，可顺带附带可选字段 `memory_note?: { scope, topic, difficulty, effective_strategy, cognitive_tag? }`（校验长度上限与禁说教词，落库前从业务实体剥离）。
- **事务边界与防重复确认**：
  - 业务确认（`confirmDraft` 写目标/任务/步骤/计时）是主事务；确认网关在 `draft` 上回写 `committedGoalId?: string`（新建长期目标时为实际生成的 `goal_id`，规划箱展开时为 `draft.target?.goal_id`）供后续记忆关联使用，同时保持 `confirmDraft` 返回值仍为 `firstStepId: string | undefined`（零破坏既有调用与单测）。
  - 静默记忆写入在 **`confirmDraft` 成功落库并置 `draft.committed = true` 之后**作为**独立 best-effort 步骤**执行（捕获异常不向外抛出），确保绝不会因为记忆写入失败导致业务确认报错或用户重复提交。
- **只在“经用户行为验证有效”的节点静默写入（防止垃圾记忆）**：
  1. **W1 确认落库**：用户点击保存/加入今日/立刻开始并落库成功后，若本轮携带有效 `memory_note`，使用 `draft.committedGoalId ?? null` 静默执行 `upsert_ai_memory`（按 `scope + goal_id + 归一化 topic` 合并更新并 `use_count + 1`）；未确认而被放弃的草案绝不写入；
  2. **理清思绪采纳点选**：用户从 `brain_dump_pick` 点选具体事项继续推进时，静默记下本轮提炼的 `reflection` 记忆；
  3. **W2 卡住拆细确认落库**：用户确认替换微步并落库成功后，结合本次 `reason` 与 `memory_note`（若无则用确定性摘要兜底），写入 `source_split_group_id = draft.source` 的 `goal`（属于某目标时）或 `coping` 记忆；
  4. **拆细步骤顺利完成（确定性加权）**：完成带有 `split_group_id` 的步骤时，按 `source_split_group_id === step.split_group_id` 精准命中对应记忆执行 `use_count + 1`，多组拆细交错完成也绝不会记错对象。
- **按场景精准注入 Prompt（严控 Token）**：
  - `single_task`：取 Top 3 条 `coping` 记忆 + `execution_preferences`；
  - `long_term_goal`（及规划箱展开）：优先取该 `goal_id` 下 Top 3 条 `goal` 记忆 + Top 2 条 `coping` 记忆；
  - `brain_dump`：取 Top 3 条 `reflection` 记忆 + Top 2 条 `coping` 记忆；
  - Prompt 中明确标注“历史记忆仅作辅助参考，若与用户当前话冲突，以当前输入为准”。

---

## 7. 交互、状态机竞态保护与 UI 升级契约

### 7.1 `DraftEditor` 复用安全与 `Refine` 防丢状态机

修复首轮审阅发现的所有竞态与组件复用漏洞：

1. **`Draft` 增加唯一版本号 `id?: string` 与向后兼容的 `confirm` 签名**：
   - 在 `confirmGateways.ts` 中 `Draft` 新增 `id?: string`（`useFocusStore` 每次成功生成新草案时强制赋值 `crypto.randomUUID()`，设为可选以兼容既有单测夹具）及 `committedGoalId?: string`；
   - 所有调用 `<DraftEditor key={draft.id ?? 'draft'} ... />` 处绑定 `key`，彻底解决 Refine 成功后 `useState(draft.card)` 不刷新的 Bug；
   - `confirm(draft, exit?, editedCard?)` 第三个参数可选（未传时默认回退 `draft.card`，确保阶段 1 单独编译测试全绿）；阶段 2 在 `PlanCards.tsx` 去掉原地篡改 `draft.card = card` 的副作用，改为显式调用 `confirm(draft, exit, card)`，并在 `main.tsx` 拉回卡（`Pullback` -> `SplitPanel`）显式转发 `confirm={(draft, _exit, card) => send('confirm', { card: card ?? draft.card })}`，确保拉回卡编辑后的步骤绝不丢失。
2. **保护 4 处复用入口（尤其 `pullback-card` 薄视图）与独立请求控制**：
   - `DraftEditor` 仅通过可选 props 接入微调能力：`onRefine?: (card: Draft['card'], feedback: string) => Promise<void>`、`refining?: boolean`、`onCancelRefine?: () => void`、`canUndoRefine?: boolean`、`onUndoRefine?: () => void`；
   - W1 主窗与规划箱 `GoalTree` 传入 `onRefine`（`refineDraft` 同时支持 `flow` 非空与规划箱 `flow === null && target` 场景）；
   - W2 `split_card`（主窗及独立拉回卡小窗 `pullback-card`）不传 `onRefine`，保持极薄纯视图与即时替换体验；
   - 主窗 `ask` / `refineDraft` 使用独立 `mainAbort: AbortController | null`，拉回卡 `askCard(view)` 使用各自独立的 `AbortController`（随卡片关闭或 `guard.reset()` 中止），两者并行互不干扰。
3. **无脏态取消、失败与手改快照撤回保护（`useFocusStore.ts`）**：
   - 新增独立 `refining: boolean`、`previousDraft: Draft | null`；
   - 发起 `refineDraft(editedCard, feedback)` 时，先基于 `editedCard` 构造**含用户手改内容的快照** `{ ...currentDraft, card: editedCard }`（请求成功时将其存入 `previousDraft`；点「撤回上一版」时赋予新 `id` 恢复，确保用户 Refine 前的手改一字不丢）；
   - 新增独立 **`cancelRefine()`**：仅执行 `mainAbort?.abort()`、`generation++`、`set({ refining: false, loading: false })`，**绝不调用 `cancel()`，绝不清空 `draft` / `flow` / `frame` / `target`**；完整取消 `cancel()` 则额外执行 `mainAbort?.abort()` 并清空 `refining: false`、`previousDraft: null`；
   - `refineDraft` 加载期间锁住 `DraftEditor` 表单与确认/保存按钮（`disabled={saving || refining}`），只保留「取消本次调整」可点；
   - `ask` 与 `refineDraft` 的成功、错误与 `finally` 分支**全部严格检查 `token === generation`**；错误分支仅 `set({ error, refining: false, loading: false })`，**绝不清空 `draft` 与 `target`**，因 `draft.id` 未变，用户手改编辑缓冲与输入意见完整保留；
   - `flow.refineHistory` 只保留最近 3 条意见，避免上下文膨胀；
   - `confirm()` 执行前递增 `generation` 并中止 `mainAbort`，杜绝已落库后迟到响应覆写状态。

### 7.2 确认卡、提问卡、思绪卡与设置页 UI 升级

1. **确认卡微调区（`PlanCards.tsx`）**：
   - 底部操作栏上方增加轻量反馈输入行 + 3 个快捷胶囊（「第一步再轻一点」「按预算重排时长」「换个拆法」）+ 「撤回上一版」（有 `previousDraft` 时显示）；
   - 每步标题由单行 `<input>` 升级为自动换行自适应高度的 `<textarea>`，长步骤不再横向截断。
2. **长确认卡顶部裁切修复（`styles.css`）**：
   - `.stage-card` / `.stage-card-compact` 的 `max-height` 改为 `100%`（承接 `.stage-center` 的 `flex: 1; min-height: 0`）；
   - 用卡片自身 `margin: auto 0` 替代 `.stage-center` 的 `justify-content: center`，确保短卡片居中、长卡片贴顶安全滚动不裁切。
3. **提问卡与思绪卡轻增强（`PlanCards.tsx`）**：
   - `question` 帧若带 `suggestion`，展示温和默认假设提示条与「就按这个拆」一键按钮；
   - `brain_dump_pick` 若带 `empathy_line` 与 `deferred`，顶部展示共情减压短句、底部轻量折叠展示“今天先放一边”的事项。
4. **设置抽屉「AI 记忆」透明管理（`ExecutionPrefs.tsx`）**：
   - 紧接执行偏好下方（或同一区块分组）展示 `ai_memories`（按「长期目标档案」和「思绪与破局经验」分组），支持编辑单条策略、删除单条、一键清空，并附简明隐私说明。

---

## 8. 零依赖离线评测套件（`evals/`）

- **零新增 npm 依赖**：新增 `vitest.eval.config.ts`（仅匹配 `evals/**/*.eval.ts`，确保 `npm run test` 不会误跑消耗 API 额度），`package.json` 新增 `"eval:ai": "vitest run --config vitest.eval.config.ts"`；`.gitignore` 忽略 `evals/.results/`。
- **18–20 条真实场景用例集**，覆盖全部核心闭环：
  1. **眼前的事（5 类）**：模糊 2 小时学习（首轮问分水岭 → 次轮贴合预算且无八股）、空白页创作（触发 `ugly_first_draft`）、工程修 Bug、报销杂事（零问直出）、高抗拒拖延（第 1 步 `≤ 5` 分）；
  2. **长期目标**：宏大目标先定骨架 + WOOP 障碍预演、注入 `goal` 记忆后细化阶段避免重踩老坑；
  3. **理清思绪**：多件事焦虑倾倒（输出 `empathy_line` + `deferred` 卸载 + 精炼 `items`）、注入 `reflection` 记忆；
  4. **外循环 Refine**：携带用户手改草案按要求压缩预算或替换某一步；
  5. **硬护栏与 W2 回归**：时间预算 5 条边界不误伤（跨天目标、截止时间、10 小时大块、杂事 2 小时）、W2 拆细严格 2–3 步 / 2–5 分钟、零说教/零虚假加密。
- **确定性 Scorer（零额外 API 费用）**：自动统计 Schema 通过率、路由/提问时机命中率、第 1 步低阻力达标率、时间预算对齐率、认知策略命中率、第一性原理去模板/剥离假前提覆盖率（含 `meta.fp_lens` 校验）与平均延迟，终端打印汇总表并输出本地 JSON 快照供迭代对比。

---

## 9. 分阶段实施边界与验收标准

### 阶段 1：工作流内核、记忆双轨存储与契约升级（后端工程师）
- **文件边界**：`src/domain/entities.ts`、`src/workflows/**/*`、`src/adapters/httpAdapter.ts`、`src/adapters/storageAdapter.ts`、`src/orchestrator/confirmGateways.ts`、`src/orchestrator/dataPortability.ts`、`src/orchestrator/useFocusStore.ts`、`src-tauri/src/db.rs` 及对应所有 TS / Rust 单测。
- **禁止改动**：`src/ui/` 样式与页面组件（通过 `confirm(draft, exit?, editedCard?)` 与 `Draft.id?: string` 向后兼容现有前端调用，确保阶段 1 单独构建与测试全绿）。
- **验收标准**：
  - `src/workflows/` 零 UI/Store/Tauri 依赖；
  - 后端/共享层 5 处步数/时长边界对齐（`schemas.ts`、`frameValidator.ts`、`confirmGateways.ts`、`storageAdapter.ts`、`db.rs`，非 `split` `2–6` 步 / `2–60` 分，`W2` 与 `quick_start` 不变），同步更新受影响的既有单测（`workflows.test.ts`、`goal.test.ts`、`db/tests.rs`）；
  - `ai_memories` 双轨 SQLite / Browser 读写、`source_split_group_id` 确定性加权、50 条封顶、`clear_business_data` 与 `import_data` 语义隔离、旧缓存/旧备份兼容及 best-effort 静默写入闭环全通；
  - `refineDraft`、`cancelRefine`、`undoRefine`、`AbortSignal`（主窗与拉回卡独立隔离）与 `debug_logs.trace` 幂等列迁移经单元测试覆盖并发/失败/取消不丢状态；
  - `npm run typecheck`、`npm run test`、`cargo test --manifest-path src-tauri/Cargo.toml` 全部通过。

### 阶段 2：确认卡多轮微调、思绪减压、AI 记忆管理与 UI 修复（前端工程师）
- **文件边界**：`src/ui/PlanCards.tsx`、`src/ui/GoalTree.tsx`、`src/ui/ExecutionPrefs.tsx`、`src/ui/main.tsx`、`src/ui/styles.css`。
- **禁止改动**：后端代码、Rust、存储与工作流契约。
- **验收标准**：
  - 补齐第 6 处 UI 步数/时长边界（`PlanCards.tsx`、`ExecutionPrefs.tsx`），与阶段 1 后端 5 处完成 **6 处全量联合对齐**；
  - `DraftEditor` 通过可选 props + `key={draft.id ?? 'draft'}` 接入微调区、快捷胶囊、撤回上一版（恢复手改快照）与取消调整；改为传递 `confirm(draft, exit, card)`，并在 `main.tsx` 拉回卡显式转发 `editedCard`，确保 `pullback-card` 与 W2 拆细零回归；
  - 长确认卡顶部不再被裁切，长步骤 `<textarea>` 自动换行；
  - `question.suggestion` 与 `brain_dump_pick` 的 `empathy_line`/`deferred` 优雅展示；
  - 设置抽屉「AI 记忆」清晰可编辑/删除/清空；
  - `npm run typecheck`、`npm run build`、`npm run test` 全部通过。

### 阶段 3：零依赖离线评测集与 Skill 实测微调（后端/架构师）
- **文件边界**：`vitest.eval.config.ts`、`evals/`、`package.json`（仅加 `eval:ai` 脚本）、`.gitignore`。
- **验收标准**：
  - `npm run test` 不误跑 `evals/` 且保持全绿；
  - 使用本地 `DEEPSEEK_API_KEY` 实跑 `npm run eval:ai`，输出完整得分表并完成一轮 Skill 文案与正反例调优。
