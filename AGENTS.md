# FocusOS Desktop — AGENTS.md

FocusOS 是面向 Windows 10/11 的「AI 执行护航员」桌面应用，聚焦解决**起步困难（W1 破冰拆解）**与**中途分心（桌面轻采样温和拉回 + W2 再拆细）**。

> **现行规格**见 [OpenSpec](openspec/specs/)，按产品能力查阅。进行中的提案只描述拟议差异，定稿后约束本次开发，验收归档后才更新基线。设计、实现与测试存在未解释的冲突时，列出证据和影响交主人裁决，不自行选边。

> **历史设计与参考**（保留原文，候选方案不自动生效）：主人专属思考手记见 [`docs/THOUGHTS.md`](docs/THOUGHTS.md)（**仅主人可写，所有 AI 严禁修改，构思与审稿必读参考**）；[`docs/Win-v0.1/design-proposal-v0.1.md`](docs/Win-v0.1/design-proposal-v0.1.md)（产品需求、状态机、数据模型与 M0–M4 里程碑）；v0.1 自适应闭环规划与 AI 记忆见 [`docs/Win-v0.1/agent-harness-and-skills-v0.1.md`](docs/Win-v0.1/agent-harness-and-skills-v0.1.md)；v0.2 深度教练对话、声明式智能积木画布（`DynamicCanvas`）与理清思绪聊天室契约见 [`docs/Win-v0.2/intelligent-planning-and-ui-v0.2.md`](docs/Win-v0.2/intelligent-planning-and-ui-v0.2.md)；v0.3 双环执行护航架构（外环 Plan–Execute–Observe–Replan + 内环 `deepseek-flash` 思考模式 ReAct 引擎）、本地资料库、初次运行个人档案与悬浮微条连贯流契约见 [`docs/Win-v0.3/react-grounding-and-flow-polish-v0.3.md`](docs/Win-v0.3/react-grounding-and-flow-polish-v0.3.md)；面向用户体验视角的产品全景地图与旅程蓝图见 [`docs/architecture/README.md`](docs/architecture/README.md)。

---

## 1. 环境与常用命令

- **前置环境**：Windows 10/11 + Edge WebView2、Rust（MSVC 工具链）+ VS C++ Build Tools、Node.js `24.18.1` / npm `11.16.0`。
- **技术栈**：Tauri 2（Rust 极薄外壳）+ React 19 + TypeScript + Vite + Tailwind CSS v4 + `motion` + Zustand + Zod + SQLite + DeepSeek API + Vitest。
- **常用命令**：
  - 安装依赖：`npm install`
  - 浏览器开发态：`npm run dev`（`http://127.0.0.1:1420`）
  - 类型检查：`npm run typecheck`
  - 单元测试：`npm run test`
  - AI 离线评测：`npm run eval:ai`（需配置 `DEEPSEEK_API_KEY`，独立配置不参与 `npm run test`）
  - 前端构建：`npm run build`
  - 桌面开发态：`npm run tauri:dev`
  - 桌面打包：`npm run tauri:build`
  - Rust 检查与单测：`cargo check --manifest-path src-tauri/Cargo.toml` / `cargo test --manifest-path src-tauri/Cargo.toml`
  - 每次提交代码前必须运行 `npm run typecheck`、`npm run test` 及（改动 Rust 时）`cargo check` 并如实回报结果。

---

## 2. 多 Agent 协作与交付流程（Paseo）

**使用范围**：新功能、用户行为或共享契约变化，以及重要架构、存储和隐私调整走完整流程。文案、局部样式、文档纠错、补测、无行为变化的小重构、恢复既定行为的简单修复可跳过建变更和归档，仍遵守角色边界、工程红线和相应验证，涉及规格表述时同步修正。

**共用入口**：各角色在项目根目录使用 OpenSpec CLI（安装一次：`npm install -g @fission-ai/openspec`）。`openspec list --specs` 查能力，`openspec list` 查在办变更。正文用中文，保留英文结构标题及 SHALL、WHEN、THEN。不要为每个版本另建一套现行规格。

本项目采用「架构定稿约束 + 前后端分工实施 + 两路并行验收」流水线，派发子 Agent 时按 Paseo 对应 Profile 同步配置模型、思考深度与系统提示词；**同一需求周期内严格按角色复用已有会话**（审核员、后端工程师、前端工程师各自延续上下文），不要因为复审或修改小改动就频繁冷启动新对话：

| 角色 | Paseo 模型配置 | 核心职责 | 硬性纪律 |
| --- | --- | --- | --- |
| **架构师** | `antigravity/gemini-4-neon` (`high`, `full-access`) | 创建变更、需求构思与方案对比、设计初稿与定稿、分阶段派工与验收、规格与文档同步、归档、集成与发版 | 关键设计主动给「稳妥 vs. 创新」方案对比供用户拍板；对用户沟通简明通俗；派工必明文件边界与验收标准；**严禁用 Astra 写设计初稿** |
| **后端工程师** | `pi/openai-codex/gpt-6.3-astra` (`medium`) | Rust/存储/工作流/共享协议与状态层开发、后端单测与定点返修 | 经 Pi 执行，**禁止用 Codex / 禁止开 `xhigh`/`max` 编码**；严守定稿，拒绝过度防御与无关重构；**不改动前端样式与页面** |
| **前端工程师** | `antigravity/gemini-4-neon` (`high`, `full-access`) | `src/ui/` 页面组件、视觉质感与布局打磨、微交互与动效（含加载/空态/错误态）、前端联调与返修 | 复用现有设计系统，契约内发挥审美与交互创造力；**严禁擅自改动后端代码或共享契约**（需调接口先回报架构师）；改完必跑前端 `typecheck`、`build` 及受影响测试 |
| **审核员** | `pi/openai-codex/gpt-6.3-astra` (`high`) | 阶段一设计文档只读审稿（统筹前后端契约与边界）+ 阶段二全部开发完成后的独立只读全局终审 | **严禁改文件**；**无阻塞 Bug、无严重回归、无契约破坏即直接 `APPROVE`**，禁止挑风格 Nit 或假想边界；**审前端仅查逻辑/竞态/契约/构建，不干涉视觉审美与样式** |
| **工具人** | `claude/deepseek-flash[1m]` (`high`, `auto`) | 仅限独立文档编写、批量样板代码、简单单测补全 | 按清单执行不越界，**不参与核心后端并发与架构任务** |
| **外部产品顾问** | 通常由独立 Codex 担任，按需参与 | 产品讨论、独立审查与优化建议 | 默认只读，向主人和架构师提供意见，不代替架构师定稿或审核员验收，不增加强制关卡 |

### 阶段一：功能与架构设计
1. **架构师**（Neon `high`）通读手记、相关现行规格和在办变更，从第一性原理构思，在关键节点提供「稳妥方案」与「创新方案」对比供用户拍板，随后用 `openspec new change <变更名>` 创建变更。在 `openspec/changes/<变更名>/` 维护 `proposal.md`（问题与范围）、`specs/<能力>/spec.md`（增量要求与场景）、`design.md`（取舍与契约）、`tasks.md`（角色、文件边界、依赖、验收和文档任务）。
2. 拉起**审核员**（Astra `high`）对设计初稿进行只读审稿，对照需求、增量规格和设计，统一核查前后端接口契约、状态机、存储兼容性与边界漏洞。
3. **架构师**整合意见落盘为设计定稿，用 `openspec validate <变更名> --strict` 校验后冻结契约并分配任务。

### 阶段二：前后端分工开发、两路验收与发布
1. **分阶段分工开发与验收**：架构师开独立 git `worktree`，确保定稿在开发 worktree 可见。前后端按现行规格、定稿增量、设计与分配的任务开发，回报完成项及验证证据，由架构师统一勾选任务。契约需变动先报架构师修订并复核。按目录边界分派：
   - **后端工程师**（Astra `medium`）：负责 `src-tauri/`、`src/domain/`、`src/adapters/`、`src/workflows/`、`src/orchestrator/` 及对应单测；
   - **前端工程师**（Neon `high`）：负责 `src/ui/` 页面、组件、样式与动效（有契约依赖时先完后端再接前端，或契约冻结后按文件隔离推进）；
   - 每阶段由**架构师**验收，不通过或出现后续小改动时，**复用同一角色原会话**定点修改至通过（严禁每轮冷启动新 Agent）。
2. **两路并行全局验收**：全部阶段完成后，**架构师**执行全局集成与体验验收，同时**复用同一审核员会话**（Astra `high`，仅在跨工作区/会话失效时重建）并行执行独立只读终审，额外核对需求、设计、规格、实现、测试及相关文档是否一致；任一路未通过则按问题归属交回对应原工程师会话返修，直至两路全部通过。
3. **收尾发布**：两路通过后，**架构师**核对任务与文档，校验变更，执行 `openspec archive <变更名>` 同步增量并归档至 `openspec/changes/archive/`。检查实际合并差异并运行 `openspec validate --all --strict`，防止遗漏或重复同步。通过后合并分支、提交、推送、按需完成本地构建发布，并清理 worktree、临时分支与临时产物。

---

## 3. 架构分层与目录边界

目标结构遵循**单向依赖**（`ui -> orchestrator -> workflows / adapters -> domain`）：

- `src-tauri/`：Tauri 2 极薄 Rust 外壳（窗口/托盘/微条 DPI 调高、Win32 前台轻采样、单调时钟、凭据管理器、多格式有界安全解析 `context_reader.rs` 与隐私脱敏 `privacy.rs`、原生拖放授权、HTTP/通知插件），**不承载业务状态机**。
- `src/workflows/`：纯 TypeScript 工作流内核（W1/W2/CHAT/Replan 状态机、`harness/` `deepseek-flash` 思考模式 ReAct 调度与防旁路证据门禁、`skills/` 第一性原理/领域方法论/认知策略/自主探索/自适应重规划与三模式特化 Skill、声明式积木 Zod 校验、分层护栏、DeepSeek 客户端）。**严禁引入 `react`、`zustand`、`src/ui/`、`src/orchestrator/` 或 `@tauri-apps/*`**，须支持 Vitest 纯逻辑运行。
- `evals/`：基于独立 `vitest.eval.config.ts` 的零依赖 AI 离线评测用例集与确定性打分器（含 AC-02 成对事实对比评测与双尺度重评场景，不参与应用打包与默认单测）。
- `src/ui/`：React 视图层（含初次运行轻建档、规划箱四目录「眼前的事 / 长期目标 / 理清思绪 / 资料库」、`ThoughtChat` 聊天室、`DynamicCanvas` 声明式积木画布与减负三段式规划台）。**严禁直接读写存储、发起 HTTP 请求、直接引入 `src/workflows/` 或直接调用 Tauri `invoke`**，所有读写与桌面调用一律经 `src/orchestrator/` 调度。
- `src/orchestrator/`：Zustand Store、`harnessHost.ts` 只读工具宿主、W1/W2/CHAT/Replan 确认与交接网关、正计时服务、护航盾控制器与窗口同步。
- `src/adapters/`：双轨适配层（SQLite/Browser 存储、Tauri/ViteProxy HTTP、DesktopBridge、`contextBridge.ts` 多格式双轨桥、SecretStoreAdapter），保证浏览器开发态与桌面态双轨可跑。
- `src/domain/`：四层实体模型（Goal → Stage → Task → MicroStep）、个人档案（`UserProfile`）、本地资料库模型（`context.ts`）、纯本地执行偏差观测器（`planHealth.ts`）、聊天线程与记忆实体、声明式积木纯类型（`widgets.ts`）、递归凭据与本机路径脱敏（`memoryPrivacy.ts`）与时间工具。

---

## 4. 不可违背的产品与工程红线

- **绝不静默落库**：AI 生成的所有骨架、任务、步骤替换必须展示在可编辑确认卡中，经用户显式确认后由确认网关原子事务落盘。
- **联网披露零偷跑**：每次外发 DeepSeek API 请求前（含静默修复重试）实时校验披露同意状态，未同意或已撤回时保证 `0` 次外发请求。
- **护航克制与隐私红线**：仅在用户 Opt-in 且步骤 `running` 时运行，不提权、不装驱动、不做硬拦截；窗口标题仅在内存中做关键词匹配，**严禁落盘或上传完整标题**。
- **凭据与导出安全**：UI 按 `SecretStoreAdapter` 实际后端如实展示，明文过渡期与浏览器开发态**严禁出现“加密存储”字样**；JSON 导出**严禁包含 API Key、本机绝对路径与图片二进制**，导入后强制重新配置 Key、重新确认联网披露且不恢复本机文件访问授权。
- **主窗生命周期与账本保护**：主窗点关闭仅 `hide()` 到托盘不销毁 WebView（托盘二次确认退出才销毁），`focus-pill` / `pullback-card` 为纯薄视图；W2 步骤替换、双尺度重评与删除操作不得丢失或倒扣已投入的 `step_sessions` 计时账本，且重评提交必须校验结构与执行进展联合快照防覆盖。
- **主人思考手记（严格只读）**：[`docs/THOUGHTS.md`](docs/THOUGHTS.md) 仅允许项目主人本人手动编写，**任何 AI 角色严禁修改、追加、润色或删除**（如有建议仅可口头提出）。构思新方案、做产品权衡与审稿前须主动通读作为高权重品味参考；若方案与其中核心思考冲突，必须主动指出请主人拍板，不以旧随笔直接替代当前明确指令或已定稿契约。
- **文档同步**：仅在目录结构、常用命令、对外契约或硬约束变化时同步维护本文件与 `README.md`，不记录单次任务流水账；[`docs/architecture/`](docs/architecture/README.md) 下的产品体验地图与蓝图**不随日常小改动强制同步**，由用户在大版本更新后主动通知再统一更新。
