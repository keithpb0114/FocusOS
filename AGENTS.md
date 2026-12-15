# FocusOS Desktop — AGENTS.md

FocusOS 是面向 Windows 10/11 的「AI 执行护航员」桌面应用，聚焦解决**起步困难（W1 破冰拆解）**与**中途分心（桌面轻采样温和拉回 + W2 再拆细）**。

> **权威设计基线**：[`docs/Win-v0.1/design-proposal-v0.1.md`](docs/Win-v0.1/design-proposal-v0.1.md)（产品需求、状态机、数据模型与 M0–M4 里程碑均以此为准）。

---

## 1. 环境与常用命令

- **前置环境**：Windows 10/11 + Edge WebView2、Rust（MSVC 工具链）+ VS C++ Build Tools、Node.js `24.18.1` / npm `11.16.0`。
- **技术栈**：Tauri 2（Rust 极薄外壳）+ React 19 + TypeScript + Vite + Tailwind CSS v4 + `motion` + Zustand + Zod + SQLite + DeepSeek API + Vitest。
- **常用命令**：
  - 安装依赖：`npm install`
  - 浏览器开发态：`npm run dev`（`http://127.0.0.1:1420`）
  - 类型检查：`npm run typecheck`
  - 单元测试：`npm run test`
  - 前端构建：`npm run build`
  - 桌面开发态：`npm run tauri:dev`
  - 桌面打包：`npm run tauri:build`
  - Rust 检查与单测：`cargo check --manifest-path src-tauri/Cargo.toml` / `cargo test --manifest-path src-tauri/Cargo.toml`
  - 每次提交代码前必须运行 `npm run typecheck`、`npm run test` 及（改动 Rust 时）`cargo check` 并如实回报结果。

---

## 2. 多 Agent 协作与交付流程（Paseo）

本项目采用「大局观定稿约束 + 高精度编码 + 两路并行验收」流水线，复用 Paseo 预设角色，**Neon 一律开 `high`，Astra 一律开 `medium`**：

| 角色 | Paseo 模型配置 | 核心职责 | 硬性纪律 |
| --- | --- | --- | --- |
| **架构师** | `antigravity/gemini-4-neon` (`high`) | 设计初稿、汇总审稿定稿、分阶段派工与验收、全局验收、合并发版 | 保持大局观与方案简洁；派工必明文件边界与验收标准；**严禁用 Astra 写设计初稿** |
| **工程师** | `pi/openai-codex/gpt-6.3-astra` (`medium`) | 设计只读审稿（堵细节漏洞）、分阶段编码与单测、按验收意见定点返修 | 经 Pi Agent 执行，**禁止用 Codex / 禁止开 `xhigh`/`max` 编码**；严守定稿不自由发挥，拒绝过度防御与代码膨胀 |
| **审核员** | `pi/openai-codex/gpt-6.3-astra` (`medium`) | 全部开发完成后独立只读全局终审，捕捉并发/状态/边界/回归等严重缺陷 | **严禁改文件**；核心放行原则：**无阻塞 Bug、无严重回归、无契约破坏即直接 `APPROVE`**，禁止挑风格 Nit 或假想边界 |
| **工具人** | `claude/deepseek-flash[1m]` (`high`) | 仅限独立文档编写、批量样板代码、简单单测补全 | 按需调用，**不参与核心后端并发与架构任务** |

### 阶段一：功能与架构设计
1. **架构师**（Neon `high`）产出功能与架构设计初稿。
2. 拉起**工程师**（Astra `medium`）只读审稿，捕捉遗漏的关键细节与边界漏洞。
3. **架构师**（Neon `high`）整合意见落盘为设计定稿，作为后续开发不可逾越的契约。

### 阶段二：开发、两路验收与发布
1. **分阶段开发与验收**：架构师开独立 git `worktree`，拉起**工程师**（Astra `medium`）按阶段开发；每完一阶段由**架构师**验收，不通过则**复用同一工程师会话**定点返修至通过（严禁每轮冷启动新 Agent）。
2. **两路并行全局验收**：全部开发阶段完成后，**架构师**（Neon `high`）执行全局验收，同时拉起**审核员**（Astra `medium`）并行只读终审（放行标准：无阻塞 Bug、无严重回归、无契约破坏）；任一路未通过均交回同一工程师返修，直至两路全部通过。
3. **收尾发布**：两路验收通过后，由**架构师**合并分支、提交、推送、打 tag、写 release notes、完成本地构建发布，并清理 worktree、临时分支与临时产物。

---

## 3. 架构分层与目录边界

目标结构遵循**单向依赖**（`ui -> orchestrator -> workflows / adapters -> domain`）：

- `src-tauri/`：Tauri 2 极薄 Rust 外壳（窗口/托盘、Win32 前台轻采样、单调时钟、凭据管理器、HTTP/通知插件），**不承载业务状态机**。
- `src/workflows/`：纯 TypeScript 工作流内核（W1/W2 状态机、Prompt、Zod 帧校验、LLM 客户端）。**严禁引入 `react`、`zustand`、`src/ui/`、`src/orchestrator/` 或 `@tauri-apps/*`**，须支持 Vitest 纯逻辑运行。
- `src/ui/`：React 视图层。**严禁直接读写存储、发起 HTTP 请求或直接调用 Tauri `invoke`**，所有读写与桌面调用一律经 `src/orchestrator/` 调度。
- `src/orchestrator/`：Zustand Store、W1/W2 确认网关、正计时服务、护航盾控制器。
- `src/adapters/`：双轨适配层（SQLite/Browser 存储、Tauri/ViteProxy HTTP、DesktopBridge、SecretStoreAdapter），保证浏览器开发态与桌面态双轨可跑。
- `src/domain/`：四层实体模型（Goal → Stage → Task → MicroStep）、状态枚举与时间工具。

---

## 4. 不可违背的产品与工程红线

- **绝不静默落库**：AI 生成的所有骨架、任务、步骤替换必须展示在可编辑确认卡中，经用户显式确认后由确认网关原子事务落盘。
- **联网披露零偷跑**：每次外发 DeepSeek API 请求前（含静默修复重试）实时校验披露同意状态，未同意或已撤回时保证 `0` 次外发请求。
- **护航克制与隐私红线**：仅在用户 Opt-in 且步骤 `running` 时运行，不提权、不装驱动、不做硬拦截；窗口标题仅在内存中做关键词匹配，**严禁落盘或上传完整标题**。
- **凭据与导出安全**：UI 按 `SecretStoreAdapter` 实际后端如实展示，明文过渡期与浏览器开发态**严禁出现“加密存储”字样**；JSON 导出**严禁包含 API Key**，导入后强制重新配置 Key 并重新确认联网披露。
- **主窗生命周期与账本保护**：主窗点关闭仅 `hide()` 到托盘不销毁 WebView（托盘二次确认退出才销毁），`focus-pill` / `pullback-card` 为纯薄视图；W2 步骤替换与删除操作不得丢失或倒扣已投入的 `step_sessions` 计时账本。
- **文档同步**：仅在目录结构、常用命令、对外契约或硬约束变化时同步维护本文件与 `README.md`，不记录单次任务流水账。
