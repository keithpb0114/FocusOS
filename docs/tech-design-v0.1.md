# FocusOS v0.1 技术方案与架构设计

本文档定义 FocusOS v0.1 的技术栈选型、模块分层、本地 SQLite 数据结构、双轨运行适配及垂直切片开发路线。产品范围见 [MVP 需求 v0.1](prd-v0.1.md)，工作流契约见 [工作流详细设计](decomposition-workflow.md)，验收口径见 [P0 验收标准 v0.1](acceptance-criteria-v0.1.md)。

---

## 一、核心架构策略

围绕「单机开源工具 + AI 辅助开发优先稳健少坑 + 真实界面持久打磨工作流 + 未来 v0.3 平滑接入 Windows 原生 API」四大目标，确立核心原则：

> **极薄 Rust 外壳 + 全 TypeScript 核心（Thin Rust Shell, Fat TypeScript Core）**

1. **Rust 层保持极薄且低频变动**：Tauri 2 仅承担原生窗口载体（Windows WebView2）与官方插件挂载（`tauri-plugin-sql`、`tauri-plugin-http`），首版几乎不写复杂业务 Rust 代码，避开跨端序列化与所有权编译摩擦；待 v0.3 引入 Windows 前台窗口观察时再在 Rust 层扩展 Win32 调用。
2. **全部业务、工作流与 UI 统一使用 TypeScript**：四层树数据模型、W1–W4 微工作流状态机、Prompt 模板、Zod Schema 校验、确认网关与 React UI 全部运行在 TypeScript 层，代码生成稳定性最高、热更新最快。
3. **工作流与 UI 彻底解耦**：`src/workflows/` 不依赖任何 React 组件或 Tauri 运行时，既支撑界面里的实时交互调优，也能直接由 Vitest 驱动跑通 [15 组工作流回归评测](workflow-validation-plan.md)。
4. **双轨适配（浏览器速启 + Tauri 原生无缝切换）**：通过极薄的 `StorageAdapter` 与 `HttpAdapter`，在未装 Rust 工具链前即可用浏览器开发态（`npm run dev`）直连 DeepSeek 打磨真实 UI 体验；安装 Rust 工具链后零改动切换至 Tauri 桌面原生 SQLite 与原生 HTTP 运行态。

---

## 二、技术栈选型基线

| 层次 | 选型 | 职责与选型理由 |
|---|---|---|
| **桌面外壳** | **Tauri 2** | 安装包轻巧（MB 级）、内存占用远低于 Electron、天然预留 v0.3 Rust Win32 扩展位 |
| **原生官方插件** | `tauri-plugin-sql` + `tauri-plugin-http` | 官方维护的 SQLite 本地持久化与跨 CORS 直连 DeepSeek HTTPS 通道 |
| **前端框架** | **React + TypeScript + Vite** | AI 辅助编码稳定度最高、生态完善、HMR 极速迭代 |
| **样式与图标** | **Tailwind CSS + Lucide React** | 便于精细控制留白、柔和配色与减压卡片视觉层级 |
| **状态管理** | **Zustand** | 轻量化管理工作流会话、确认卡草稿、正计时器状态与 1 分钟撤销栈 |
| **运行时校验** | **Zod** | 严格校验 DeepSeek 返回的 JSON 帧结构，校验失败精准驱动静默修复重试 |
| **测试框架** | **Vitest** | 覆盖 W4 本地日历规则、撤销事务、抽象动词质检以及 DeepSeek 工作流回归集 |

---

## 三、目录分层与单向依赖规则

```text
FocusOS_Rewrite/
├── docs/                          # 需求、工作流、验收、评测与本技术方案
├── src-tauri/                     # 极薄 Rust 外壳（窗口配置、官方插件注册、SQLite 迁移）
├── src/
│   ├── domain/                    # 底层：实体类型、状态枚举、仓储接口（Repository）
│   ├── adapters/                  # 运行态适配层（自动识别 Tauri 环境 / 浏览器开发态）
│   │   ├── storage/               # SqliteStorageAdapter (Tauri) & BrowserStorageAdapter (Dev)
│   │   └── http/                  # TauriHttpAdapter (Tauri) & ViteProxyHttpAdapter (Dev)
│   ├── workflows/                 # 中层：纯 TypeScript，不依赖 React/Tauri
│   │   ├── prompts/               # W1/W2/W3 独立 Prompt 模板、语气规范与禁用抽象动词词表
│   │   ├── schemas/               # Zod 契约（question/skeleton/action/split/diff/background_patch）
│   │   ├── validators/            # 最小步骤硬性质检（抽象动词检测、字数与选项数校验）
│   │   ├── llm/                   # DeepSeek API 客户端、联网披露守卫、1 次静默修复重试器
│   │   ├── w1-initial.ts          # 初始破冰三模式状态机
│   │   ├── w2-refine.ts           # 按需局部拆解 & 二段式防卡死再拆细
│   │   ├── w3-adjust.ts           # 随时沟通调整 & background_patch 摘要合并
│   │   └── w4-calendar.ts         # 纯本地规则：提前完成正向流动 & 跨天温和顺延
│   ├── orchestrator/              # 外层：事件感知、统一确认网关、原子落库与 1 分钟撤销栈
│   └── ui/                        # 表现层：三模式引导、确认卡、四层树、轻量日历、降噪正计时页
└── tests/                         # 单元测试（本地逻辑）+ 15 组工作流回归评测脚本
```

**强依赖约束**：`ui/` 禁止直接拼 SQL 或直调 DeepSeek，必须通过 `orchestrator/` 与 `workflows/` 交互，从结构上兜底“绝不静默写入”（P0-07 AC1）与“联网前披露”（P0-08 AC2）。

---

## 四、本地数据库设计（SQLite Schema）

首版采用 7 张极简表（6 张核心业务表 + 1 张本地偏好表），所有时间统一使用 ISO-8601 UTC 字符串存储、展示层按本机时区格式化。

```sql
-- 1. 目标表（含活档案背景摘要）
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'paused')),
  background_summary TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 2. 阶段/小目标表
CREATE TABLE IF NOT EXISTS stages (
  id TEXT PRIMARY KEY,
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  done_signal TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unexpanded' CHECK (status IN ('unexpanded', 'active', 'completed')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 3. 任务表（日历排程主单元；“眼前一件事”允许 goal_id/stage_id 为空，归入默认日常零散分组）
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  goal_id TEXT REFERENCES goals(id) ON DELETE CASCADE,
  stage_id TEXT REFERENCES stages(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_split' CHECK (status IN ('pending_split', 'active', 'completed')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 4. 最小可执行步骤表（正计时与勾选执行单元）
CREATE TABLE IF NOT EXISTS micro_steps (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  est_minutes INTEGER NOT NULL DEFAULT 5,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'running', 'paused', 'completed')),
  elapsed_seconds INTEGER NOT NULL DEFAULT 0,
  stuck_count INTEGER NOT NULL DEFAULT 0, -- 记录同处卡住次数：0->直接降维并继承为1；>=1->触发卡点定位单问
  sort_order INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 5. 轻量日历/每日时段排程表（去监工化：无逾期失败态）
CREATE TABLE IF NOT EXISTS schedule_blocks (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  schedule_date TEXT NOT NULL, -- YYYY-MM-DD
  slot_type TEXT NOT NULL DEFAULT 'morning' CHECK (slot_type IN ('morning', 'afternoon', 'evening', 'custom')),
  start_time TEXT,             -- 可选 HH:MM（slot_type='custom' 时使用）
  end_time TEXT,               -- 可选 HH:MM
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 6. 正计时流水表（支撑今日成就精确统计与 1 分钟撤销级联回滚）
CREATE TABLE IF NOT EXISTS step_sessions (
  id TEXT PRIMARY KEY,
  micro_step_id TEXT NOT NULL REFERENCES micro_steps(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  session_date TEXT NOT NULL   -- YYYY-MM-DD（本机日期，用于高效汇总今日成就条）
);

-- 7. 本机非敏感偏好表
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_stages_goal ON stages(goal_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_tasks_stage ON tasks(stage_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_steps_task ON micro_steps(task_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_schedule_date ON schedule_blocks(schedule_date, slot_type, sort_order);
CREATE INDEX IF NOT EXISTS idx_sessions_date ON step_sessions(session_date);
```

### 关键边界的工程落地拍板

1. **每日时段粒度**：数据表原生兼容「粗粒度三段（`morning` / `afternoon` / `evening`）」与「自定义起止时间（`custom` + `start_time`/`end_time`）」，界面默认以低压力的“上午 / 下午 / 晚上”呈现，需要精确时间块时一键展开设置起止时刻。
2. **同处卡住继承（`stuck_count`）**：某步骤 `stuck_count = 0` 时点「太难了/再拆细」，直接降维替换生成的 2–3 个新微动作默认写入 `stuck_count = 1`。用户若对这批新微动作再次点卡住，系统立即识别 `stuck_count >= 1` 并触发 4 选 1 隐性卡点定位单问。
3. **1 分钟撤销机制**：`orchestrator/` 维护带 60 秒 TTL 的内存 `UndoEntry`（保存落库前的受影响快照及本次新建 ID 列表）。触发撤销时，检查新建 `micro_steps` 是否已有对应 `step_sessions` 计时流水：若无则立即原子回滚；若有则弹二次提示并连同该次计时流水一并删除，避免孤儿记录。
4. **API Key 存储与隐私底线**：DeepSeek API Key 单独存于本机应用配置（与业务数据分离，清空业务数据时不误删 Key；设置页提供独立「清除 Key」按钮）。遵守 P0-08 AC4，对外文案与界面不宣称“加密保护/加密存储”。

---

## 五、DeepSeek 调用与容错守卫流程

```mermaid
flowchart LR
    Call["工作流发起请求"] --> CheckKey{"已配置 Key 且已确认联网披露？"}
    CheckKey -->|"否"| Guide["展示披露页或 Key 配置指引（保留用户输入）"]
    CheckKey -->|"是"| Send["调用 DeepSeek Chat API（json_object 模式）"]
    Send -->|"网络/HTTP异常"| Err["友好错误提示 + 重试按钮（保留上下文）"]
    Send --> Parse["JSON 解析 + Zod Schema 校验 + 抽象动词黑名单校验"]
    Parse -->|"通过"| Render["交给确认网关 / 问答界面渲染"]
    Parse -->|"失败（第1次）"| Repair["静默发送错误原因执行 1 次修复重试"]
    Repair --> Parse2{"二次校验通过？"}
    Parse2 -->|"是"| Render
    Parse2 -->|"否"| Err
```

---

## 六、垂直切片开发路线图（先亮主干，边用边调）

为尽快在真实界面里以真实目标持续打磨工作流手感，开发分为三个可独立运行的垂直切片：

| 切片 | 交付目标 | 对应需求 | 阶段产出效果 |
|---|---|---|---|
| **Slice 1（破冰主干）** | 项目脚手架 + 双轨存储/HTTP 适配 + 设置页（DeepSeek Key 与联网披露）+ **三模式入口 + W1 一问一答 + 两段确认卡落库 + 破冰出口 + 单步正计时与今日成就条** | P0-01（基础）、P0-02、P0-04、P0-07（基础）、P0-08（披露）、P0-09（降级提示） | **即可在真实 UI 中日常使用**，持续打磨 Prompt、卡片信息密度与减压体感 |
| **Slice 2（动态流动）** | 完整四层树视图与手工增删改 + **W2 按需局部拆解 & 二段式再拆细** + **W4 轻量每日时段日历、提前完成正向卡片、跨天未完温和顺延卡** | P0-01（完整）、P0-03、P0-05 | 跑通多天连续推进与日历动态流动 |
| **Slice 3（闭环收口）** | **W3 随时沟通调整（差异确认卡 Diff Card + `background_patch` 活档案演化）** + 1 分钟撤销（含已计时回滚）+ 按四粒度删除数据 + Tauri 2 桌面原生联调打包 + Vitest 15 组回归验收 | P0-06、P0-07（完整）、P0-08（删除）、P0-09（离线全通） | 达到 v0.1 完整发布标准，通过全部 P0 验收 |

---

## 七、本机环境准备说明

当前开发机（Windows）状态核对：
- **已就绪**：`Node.js v24.18.1`、`npm 11.16.0`、`Git 2.54.0`（已可直接初始化工程并运行 Slice 1 浏览器开发态与 Vitest 测试）。
- **Tauri 原生运行与打包前置**（Slice 1 后期或随时补装即可）：
  1. 安装 `rustup`（提供 `rustc` 与 `cargo`，使用 MSVC 工具链）；
  2. 安装 `Microsoft Visual Studio C++ Build Tools`（勾选“使用 C++ 的桌面开发”基础组件）；
  3. Windows 10/11 系统自带 WebView2 运行时（一般无需额外安装）。
