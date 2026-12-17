# 00 · FocusOS 系统全局架构总览

FocusOS Desktop 是面向 Windows 10/11 的「AI 执行护航员」，核心解决两个断点：**起步困难（W1 破冰规划）**与**中途分心/卡壳（桌面轻采样拉回 + W2 即时再拆细）**。

---

## 1. 六层单向依赖架构

系统由 `src/boundaries.test.ts` 通过自动化测试强校验依赖方向，**严禁逆向依赖或跨层直调**：

```mermaid
flowchart TD
  UI["视图层 src/ui/ (React 19 + Motion + Tailwind v4)"]
  ORCH["编排与状态层 src/orchestrator/ (Zustand / 确认网关 / 计时 / 护航盾)"]
  WF["Agent Harness 内核 src/workflows/ (纯 TS 状态机 / Skills / 硬护栏)"]
  ADP["双轨适配层 src/adapters/ (SQLite或Browser / 凭据 / HTTP / 桌面桥)"]
  DOM["领域模型层 src/domain/ (四层实体 / 隐私卫士 / 跨午夜时间)"]
  RUST["Tauri 2 极薄 Rust 外壳 src-tauri/ (窗口托盘 / Win32轻采样 / SQLite / 凭据库)"]
  EVAL["独立离线评测套件 evals/ (Vitest 独立配置，不参与打包)"]

  UI --> ORCH
  ORCH --> WF
  ORCH --> ADP
  ORCH --> DOM
  WF --> DOM
  ADP --> DOM
  ADP --> RUST
  EVAL -. "直测纯逻辑与硬护栏" .-> WF
```

### 各层核心职责与硬边界

| 层级 | 目录 | 负责什么 | 绝对禁止 |
| --- | --- | --- | --- |
| **视图层** | `src/ui/` | 主窗（今日焦点、目标清单规划箱、设置抽屉、确认卡、新手引导）、悬浮微条与拉回卡渲染 | 严禁直接读写存储、发 HTTP 请求或直接调用 Tauri `invoke` |
| **编排层** | `src/orchestrator/` | 唯一状态源 `useFocusStore`、串行队列、确认网关、正计时服务、6 态护航盾、三窗口事件同步、导入导出 | 不绕过 `confirmGateways` 静默落盘 AI 草案 |
| **Harness 内核** | `src/workflows/` | W1/W2 状态机、Prompt 装配器、第一性原理/认知卡/三大模式 Skill、DeepSeek 内循环重试、Zod + 业务硬护栏 | 严禁引入 `react`、`zustand`、`src/ui/`、`src/orchestrator/` 或 `@tauri-apps/*` |
| **双轨适配层** | `src/adapters/` | 屏蔽桌面态（Tauri）与浏览器开发态（`npm run dev`）差异，保证两套环境共用同一份业务逻辑 | 不在适配层隐藏业务状态机 |
| **领域层** | `src/domain/` | 实体结构与状态枚举、跨午夜计时拆段、`hasMemoryCredential` 隐私拦截 | 无外部框架与 I/O 依赖 |
| **Rust 极薄外壳** | `src-tauri/` | 窗口生命周期与托盘、Win32 前台轻采样/空闲检测、单调时钟、系统凭据库、SQLite 原子事务 | **不承载业务状态机**；窗口完整标题绝不落盘 |

---

## 2. 三窗口生命周期与状态同步模型

FocusOS 在桌面端运行三个窗口，但**只有主窗拥有完整状态与业务编排权**，`focus-pill` 和 `pullback-card` 均为无状态纯薄视图：

```mermaid
flowchart LR
  subgraph Main["主窗 main (唯一状态源)"]
    Store["useFocusStore + GuardController + TimerService"]
    Sync["WindowSync (广播视图 / 接收意图)"]
  end

  subgraph Pill["悬浮微条 focus-pill (纯薄视图)"]
    PillUI["当前微步 + 正计时 + 完成/卡住了/暂停/回主窗"]
  end

  subgraph Card["拉回卡 pullback-card (纯薄视图)"]
    CardUI["分心选择 / 无操作恢复 / W2 即时拆细"]
  end

  Tray["系统托盘 (focusos)"]

  Store --> Sync
  Sync -- "推送只读 PillView" --> PillUI
  PillUI -- "发送 PillIntent" --> Sync
  Sync -- "推送只读 CardView" --> CardUI
  CardUI -- "发送 CardIntent" --> Sync
  Tray -- "显示主窗 / 切换微条 / 开关轻提醒 / 二次确认退出" --> Main
```

**生命周期铁律**：
- 主窗点击右上角关闭仅 `hide()` 进系统托盘，**不销毁 WebView**，保证计时与护航状态不中断；只有通过托盘菜单「退出应用」并二次确认后，才设置 `EXITING=true` 真正退出进程。
- 悬浮微条与分心选择态拉回卡均通过 Win32 `show_no_activate` 显示，**不抢占当前工作窗口焦点**；仅当用户在拉回卡进入 W2 文本编辑态时，才将窗口设为可聚焦（`set_window_focusable(true)`）并放大尺寸。

---

## 3. 核心数据模型（四层任务树 + 计时账本 + AI 记忆）

SQLite（`src-tauri/src/db.rs`）与浏览器存储（`src/adapters/storageAdapter.ts`）双轨维护完全一致的 11 张数据集合：

```mermaid
erDiagram
  GOAL ||--o{ STAGE : "包含 2-5 个阶段"
  GOAL ||--o{ TASK : "归属长期目标(可空)"
  STAGE ||--o{ TASK : "展开任务"
  TASK ||--o{ MICRO_STEP : "拆解微步(2-6步)"
  TASK ||--o{ SCHEDULE_BLOCK : "今日焦点排程"
  MICRO_STEP ||--o{ STEP_SESSION : "计时账本(不丢失/不倒扣)"
  MICRO_STEP ||--o| ACTIVE_TIMER_STATE : "当前唯一运行计时(id=current)"
  GOAL ||--o{ AI_MEMORY : "关联 goal 级经验(逻辑关联)"

  GOAL {
    string id PK
    string title
    string background_summary
    string status "active | completed | paused"
  }
  STAGE {
    string id PK
    string goal_id FK
    string title
    string status "unexpanded | active | completed"
  }
  TASK {
    string id PK
    string goal_id FK
    string stage_id FK
    string status "pending_split | active | completed"
    bool is_today_focus
  }
  MICRO_STEP {
    string id PK
    string task_id FK
    int est_minutes
    int stuck_count
    string status "todo | running | paused | completed"
    string split_group_id "W2 拆细溯源分组"
  }
  STEP_SESSION {
    string id PK
    string micro_step_id FK
    string local_date
    int duration_sec
    bool carried_from_split
    bool deducted_for_distraction
  }
  AI_MEMORY {
    string id PK
    string scope "goal | reflection | coping"
    string goal_id
    string source_split_group_id "W2 完成后精准加权"
    string topic
    string difficulty
    string effective_strategy
    int use_count "用于 Top-N 排序与 50 条封顶淘汰"
  }
```

除上述核心实体外，系统还持久化 3 组配置与可观测记录：
- `settings`（`AppSettings`）：主题、护航开关与宽限秒数、无操作自动暂停分钟数、分心关键词/进程名单、联网披露同意态、新手引导状态、误判计数。
- `execution_preferences`（`ExecutionPreferences`）：通用执行画像（默认步幅模式 `standard | ultra_light`、卡住阻力频次统计 `resistance`、用户自定义习惯 `habits` 最多 3 条）。
- `debug_logs`（`DebugLogEntry`）：每次 AI 请求（含内循环重试与取消）的 `workflow`、`attempt`、`result`、本地耗时/API 耗时及结构化 `trace` JSON（`node / mode / task_type / cognitive / budget / hits / fp_lens`）。

---

## 4. 不可违背的工程与隐私红线

1. **绝不静默落库**：AI 生成的所有骨架、任务、步骤替换必须进入可编辑确认卡，经用户显式确认后由 `confirmGateways.ts` 原子事务落盘；未确认的草案不会写入业务表，也不会写入 `ai_memories`。
2. **联网披露零偷跑**：`DeepSeekClient.run` 在**每次**发包前（包含第 2 次内循环纠偏重试）实时调用 `isDisclosureAccepted()`，未同意或导入备份后撤回时保证 `0` 次外发请求。
3. **凭据如实展示与备份脱敏**：
   - 桌面态使用 Windows 凭据管理器（`WindowsCredentialStore`，并自动迁移旧明文 Key），浏览器开发态使用 `BrowserPlaintextStore`；明文态严禁在 UI 出现“加密存储”字样。
   - JSON 导出严禁包含 API Key；导入备份前强制清空旧 Key 并重置 `disclosure_accepted = false`。
4. **护航克制与零标题落盘**：仅在用户开启护航且存在 `running` 微步时运行轻采样；窗口标题仅在 Rust 内存中进行关键词匹配，严禁落盘、记入日志、写入记忆或上传模型。
5. **账本不倒扣**：W2 替换微步或软删除操作不得丢失或倒扣已记录的 `step_sessions` 计时账本。
