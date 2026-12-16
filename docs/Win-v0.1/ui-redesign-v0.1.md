# FocusOS Desktop v0.1 — 前端主界面与视觉重塑设计方案（定稿）

> **状态**：已整合工程师只读审稿意见定稿，作为 `feat/ui-redesign-v0.1` 开发的权威契约。
> **目标**：将 FocusOS 从「三 Tab 表单原型」升级为面向拖延与起步困难场景的**「此刻专注台」无边框一体化桌面应用**，彻底消除传统待办软件压迫感与工程粗糙感，同时保持现有单向分层架构与所有既有红线不变。

---

## 1. 核心产品理念与减法原则

1. **反待办压迫感（Single Focus Stage）**
   - 取消顶部三平级 Tab 瀑布流。整个主窗口围绕单一舞台**「此刻」**展开：同一时刻只呈现当前这一步（或空态下的温和起步输入台），其余任务与目标默认隐退，不制造“未完成债单”的焦虑。
2. **彻底清除冗余示例与假数据引导**
   - 移除首页「30 秒体验 · 载入 3 个演示目标」UI 入口，不再向真实用户工作区推荐注入演示目标（底层 `onboard` / `demoGoals` / `db_load_demo` 与旧备份 `onboarding_completed` 字段保留，以保持既有单测与旧数据兼容）。
   - 执行偏好里不再预先铺开 6 个填 `0` 阻力输入框与 3 个空白习惯框：阻力统计仅展示实际触发过的项（支持调整与清空），习惯备注按需点击 `+ 添加`（上限 3 条、每条 ≤ 50 字）。
   - 精简教条式解释长句，仅保留极简短提示与克制 placeholder。
3. **无 API Key 也能零阻力起步（`quickStart`）**
   - 主舞台输入一件事后，除「AI 帮我梳理」外，提供「直接开始这一步」：走独立 `quick_start` 原子事务（不放宽 W1 必须 2–5 步的约束），创建 1 个 `active`、`is_today_focus = true`、无所属目标/阶段的 Task 及 1 个同名 MicroStep（默认估时 3 分钟），随后立即调用 `timer.start(id)` 进入专注（创建原子、启动独立；若启动失败仍保留已创建步骤并允许重试）。

---

## 2. 窗口形态、权限与空间布局

### 2.1 无边框一体化三窗规格
- **主窗口 `main`**（`src-tauri/tauri.conf.json`）：
  - `width: 980`、`height: 680`、`minWidth: 760`、`minHeight: 560`、`center: true`、`decorations: false`、`resizable: true`、`shadow: false`（规避 Windows 10 无边框窗口启用系统阴影产生 1px 白边）、保持 `skipTaskbar: false`。
  - 保留 `lib.rs` 的 `CloseRequested` 拦截作为 `Alt+F4` / 任务栏关闭兜底；自定义关闭按钮直接调用 `hide()`，严禁使用 `destroy()`。
- **悬浮微条 `focus-pill`**：保持无边框透明置顶无焦点胶囊（`540×64`、`transparent: true`、`shadow: false`），通过 `PillView.theme` 同步双主题，并支持短暂展示 `PillView.notice`（如拉回窗口失败提示）。
- **拉回卡 `pullback-card`**：配置 `transparent: true`、`shadow: false`，同时同步调整 `src-tauri/src/lib.rs` 中普通态尺寸为 `490×420`（保留 W2 编辑态 `490×610` 及现有非激活/可聚焦切换）；前端入口对 `pill` 和 `pullback` 均设置透明文档背景，并为玻璃卡片提供足够不透明度的底色兜底。
- **最小化权限分配**：
  - 保留 `src-tauri/capabilities/default.json` 覆盖三窗的既有权限（不新增 `core:window:allow-close`）；
  - 新增仅限定 `["main"]` 的 capability（`src-tauri/capabilities/main-window.json`），仅授权 `core:window:allow-minimize`、`core:window:allow-toggle-maximize`、`core:window:allow-hide`。
  - 顶栏空白区域仅使用 `data-tauri-drag-region` 实现拖拽与双击切换最大化（不叠加 React `onDoubleClick`），装饰子元素 `pointer-events: none`，交互按钮排除拖拽区域。
  - **分层约束**：主窗控制统一经 `UI → orchestrator → DesktopBridge`（`minimizeWindow` / `toggleMaximizeWindow` / `hideMainWindow`，浏览器态空实现），严禁 `src/ui/` 直接导入 `@tauri-apps/*`。

### 2.2 界面结构与视图职责
> 为零侵入兼容既有 Store 与测试，内部保留 `page` 页面标识（`'今日焦点' | '目标清单' | '设置中心'`），UI 展示层呈现为「此刻 / 规划箱」+ 右侧滑入式设置抽屉（`settingsOpen` 状态，调用 `navigate('设置中心')` 同步打开抽屉）。

1. **一体化极薄顶栏（`48px`）**：
   - 左侧：FocusOS 柔和呼吸光点 + 极轻品牌字标（`pointer-events: none`）；
   - 居中：半透明玻璃双项胶囊 —— **`此刻`**（默认主舞台）｜ **`规划箱`**；
   - 右侧：护航状态呼吸圆点（点击快速开关）+ 设置图标（打开设置抽屉）+ 定制极简三键（最小化 / 最大化 / 收进托盘）。
2. **「此刻」主舞台（一屏收敛，常规状态不产生纵向滚动）**：
   - **起步空态**：双点缓慢呼吸环境光晕背景 + 居中大圆角玻璃输入台（极轻问候 + 宽敞输入框 + 3 模式胶囊 +「轻一点 · 3 分钟起」小开关 + 主行动键 `帮我梳理` + 次级键 `直接开始这一步`）。
   - **破冰（W1）流转**：原地在同一中央玻璃卡内平滑切换为单问单答 / 骨架编辑 / 草案确认卡，确认后原地收敛进入当前步骤。
   - **专注执行态**：居中大留白呈现唯一当前微步骤——清晰大字标题（`26–28px`）、大号等宽计时数字（`tabular-nums`）、主行动胶囊（`开始 / 暂停`），下方克制排布「完成这一步」「太难了，再拆小」与「护航盾」轻开关；点「太难了」原地裂变为 W2 拆解流。
   - **底部极简微光条**：安静展示「今日专注 `MM:SS` · 完成 `N` 步」柔光条；若存在多个今日焦点任务，右侧提供轻巧的「切换下一步」胶囊。
3. **「规划箱」视图**：
   - 默认仅展示干净低噪点的玻璃卡片（目标/阶段/任务标题 + 柔和状态微标 + 步骤进度）；不平铺裸露输入框，点击展开或点击编辑才进入行内编辑态；支持按需局部展开、切换今日焦点、手动加步、父项/步骤软删除二次确认。
4. **「设置」右侧滑入式玻璃抽屉**：
   - 首栏即为**主题一键切换（晨雾暖玻璃 / 静谧深空微光）**；
   - 依次为：DeepSeek API Key 与联网披露、护航盾配置、精简版透明执行偏好记忆；
   - 底部折叠区「高级与本地数据」：AI 调试日志（最近 50 条）、JSON 脱敏导出/导入、清空业务数据二次确认。

---

## 3. 视觉体系：双主题、去硬边框与协调滚动条

### 3.1 双主题色板（默认 `light`）

| 视觉 Token | 晨雾暖玻璃（`light`，默认） | 静谧深空微光（`dark`） |
| --- | --- | --- |
| 画布底色 `--bg-canvas` | `#f3f5f1`（暖雾灰绿） | `#0f1517`（温润深炭青，非纯黑） |
| 环境光晕 `--glow-a / --glow-b` | `rgba(116,184,162,0.20)` / `rgba(232,208,170,0.22)` | `rgba(56,158,136,0.18)` / `rgba(74,112,152,0.16)` |
| 主玻璃面 `--surface-glass` | `rgba(255,255,255,0.74)` + `blur(20px)` | `rgba(24,33,36,0.78)` + `blur(20px)` |
| 独立透明窗玻璃底 `--surface-float` | `rgba(248,251,248,0.92)` | `rgba(20,29,32,0.92)` |
| 次级柔面 `--surface-soft` | `rgba(255,255,255,0.48)` | `rgba(255,255,255,0.06)` |
| 玻璃内高光 `--hairline` | `rgba(255,255,255,0.80)` | `rgba(255,255,255,0.09)` |
| 弥散阴影 `--shadow-card` | `0 14px 40px rgba(24,52,44,0.07)` | `0 18px 48px rgba(0,0,0,0.40)` |
| 主/副文字 `--text-1 / --text-2` | `#1c352f` / `#5c756d` | `#e7f1ee` / `#8ca49d` |
| 主强调色 `--accent` | 柔森青渐变 `#256858 → #1b5346`（白字） | 柔薄荷青渐变 `#4eb89f → #369a83`（深字 `#0c1f1b`） |
| 滚动条滑块 `--scroll-thumb` | `rgba(37,104,88,0.18)`（悬停 `0.36`） | `rgba(140,185,172,0.18)`（悬停 `0.36`） |

### 3.2 去硬边框、协调滚动条与微动效
- **全面去硬边框**：卡片、输入框、按钮移除高反差 `1px solid` 外框，统一依靠色阶层次、`inset 0 1px 0 var(--hairline)` 微高光与弥散阴影建立层次；聚焦态使用柔和扩散光环（`0 0 0 3px var(--focus-ring)`）。
- **定制细滚动条**：全站应用 `5px` 透明轨道 `::-webkit-scrollbar`，圆角胶囊滑块平时极淡，悬停容器时柔和浮现，明暗双主题协调一致。
- **微动效**（遵循 `reducedMotion="user"`）：空态/破冰/专注平滑切换、W2 卡片裂变胶囊动效、完成步骤轻光涟漪与专注时长平滑累加、设置抽屉与微条/拉回卡阻尼入场。

---

## 4. 底座与状态层精确契约

### 4.1 主题全链路持久化与三窗同步
- `src/domain/entities.ts`：新增 `export type Theme = 'light' | 'dark'`，`GuardSettings` 增加 `theme: Theme`。
- `src-tauri/src/db.rs`：
  - 迁移追加 `ALTER TABLE settings ADD COLUMN theme TEXT NOT NULL DEFAULT 'light' CHECK(theme IN ('light','dark'))`；
  - `load()` 中 `settings` 查询显式读取 `theme`；
  - `save_settings` 支持 `theme` 部分更新（缺字段保留原值，非法值拒绝返回错误）；
  - `import_data` 写入备份规范化后的 `theme`（旧备份缺失时显式恢复 `'light'`，不继承导入前 `'dark'`）。
- `src/adapters/storageAdapter.ts`：`emptyData()` 默认 `'light'`；`read()` 兼容旧本地缓存并规范化缺失值；`save_settings` 校验枚举。
- `src/orchestrator/dataPortability.ts`：settings schema 增加 `theme: z.enum(['light', 'dark']).default('light')`（缺失回退 `'light'`，非法值含 `null` 明确拒绝，保留 `parseBackup → secrets.clear → import_data` 顺序）。
- **三窗同步**：复用现有 `publish()`，每次从最新 `data.settings.theme` 覆写构造 `PillView` / `CardView`（不在 `guard.show()` 固化），三个独立 WebView 各自同步 `document.documentElement.dataset.theme`；已显示窗口更新主题时不重置 W2 编辑态、不抢焦点、不重发通知。

### 4.2 独立 `quick_start` 事务
- `src-tauri/src/db.rs` + `lib.rs`：新增 `db_quick_start` 命令（`QuickStart { task_id, step_id, title, est_minutes }`），单事务校验 `title` 非空与 `est_minutes` 合法（默认 3），插入 `tasks(status='active', is_today_focus=1, goal_id=NULL, stage_id=NULL)` 与 1 条同名 `micro_steps`，不放宽 `w1()` 的 2–5 步限制。
- `src/adapters/storageAdapter.ts`：新增 `quick_start` Mutation 双轨等价实现。
- `src/orchestrator/useFocusStore.ts`：新增 `quickStart(title: string)`，经串行 `mutate` 防并发/防与活跃计时或未提交草案冲突，不触碰工作流、Key 服务或网络；原子创建后自动 `timer.start(stepId)`。

### 4.3 P2 拉回工作窗口失败提示与护航防锁死
- `src/orchestrator/distractionGuardController.ts`：
  - `choose()` 在 `restore` 分支单独捕获 `restoreWorkWindow()` 返回 `{ ok: false }` 以及 Promise reject，组装可读提示（如 `result.message || '未能切回工作窗口，请手动切回，计时已继续'`）；
  - **无论窗口恢复成功与否，均继续执行 `stop() → timer.start(id)`**，保证解锁、清卡、恢复原步骤计时、且不重复 `deduct()`；
  - `choose()` 返回可选提示字符串 `Promise<string | void>`。
- `src/orchestrator/useFocusStore.ts`：`cardIntent()` 接收 `choose()` 返回的提示，写入主窗 `error` 提示，同时向恢复后的 `PillView.notice` 短暂透传（自动 6 秒后清空或下一次交互清空），确保即使主窗隐藏在托盘，用户也能在悬浮微条上第一时间看到提示。

---

## 5. 分工与验收标准

- **阶段 1（底座与状态层）**：在独立 worktree（分支 `feat/ui-redesign-v0.1`）由工程师（Astra `medium`）实施 §4 全部改动、窗口配置/权限及回归单测，确保所有 Rust + TS 单测全绿。
- **阶段 2（前端视觉与 UI 全面重塑）**：在同一 worktree 由架构师（Neon）全面重写 `src/ui/` 全部视图、双主题 CSS 与微动效。
- **阶段 3（全链路校验 + 独立只读终审）**：执行 `typecheck`、`vitest`、`vite build`、`cargo check`、`cargo test` 与 `npm run tauri:dev` 原生冒烟，拉起 Paseo 审核员（Astra `medium`）只读终审，`APPROVE` 后合并推送 `origin/main` 并清理 worktree。
