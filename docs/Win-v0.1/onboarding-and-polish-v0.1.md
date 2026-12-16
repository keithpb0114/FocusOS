# FocusOS Desktop v0.1 — 聚光灯新手引导、圆润主窗与文案精修设计定稿

> **状态**：定稿（已整合工程师只读审稿意见，作为后续开发不可逾越的契约）
> **基线**：[ui-redesign-v0.1.md](ui-redesign-v0.1.md)

---

## 1. 本轮范围（严格限定 4 项）

1. **方案 A：4 步聚光灯交互式引导教程**（复用现有 `settings.onboarding_completed` 字段，零 DB 迁移）。
2. **「护航盾」全面更名为「轻提醒」**（仅更新用户可见 UI、窗口标题与托盘文案；数据库列 `guard_*`、窗口 label、Rust 命令名与内部代码标识符保持不变）。
3. **三模式顺序与标签统一更新** + **彻底清理生产代码中的预置演示数据机制（`demoGoals` / `load_demo` / `db_load_demo`）**。
4. **Windows 10 主窗口圆润外框**（透明窗口 + 18px 圆润外壳 + 安全边裁切，最大化时自动切回 0px 无缝贴合）。

---

## 2. 模块一：4 步聚光灯交互式引导（OnboardingTour）

### 2.1 状态机与触发边界

- **复用字段**：直接复用 `settings.onboarding_completed`（布尔值，默认 `false`），不新增数据库表或列，保持备份导入/导出 schema 兼容。
- **首次自动启动（仅在 `init()` 末尾判断一次）**：
  - 仅在 `init()` 完成 `timer.recover()` 与 `refresh()` 之后执行一次判定（严禁在每次 `refresh()` 或 React 渲染周期重复判定）。
  - 严格满足全部条件才自动打开引导：`!settings.onboarding_completed` **且** 为全新空库（`goals`、`stages`、`tasks`、`micro_steps` 均为空）**且** `!waiting` **且** `!active_timer_state` **且** `!card` **且** `!idle_paused`。
  - **禁止误弹场景**：旧库已有业务数据但 `onboarding_completed === false` 不自动打断；清空业务数据保留完成态不即时重弹；导入备份保留备份中的标志且不在导入过程中自动弹窗；断电恢复 `waiting` 优先恢复/结算。
- **手动重看（`openTour()`）**：
  - 设置抽屉内提供「重看使用引导」按钮。
  - **互斥保护**：若当前存在进行中工作流、计时、恢复或拉回态（`loading || flow || frame || draft || source || target || waiting || active_timer_state || card || idle_paused`），**拒绝打开**并展示简短提示（如「请先完成或暂停当前操作，再查看使用引导」），绝不调用 `cancel()`，避免丢失未提交编辑态。
  - 通过检查后，`openTour()` 一次性关闭设置抽屉（`settingsOpen = false`）、切回「此刻」视图（`tab = 'focus'`）并打开引导（`tourOpen = true`）。
- **运行期互斥与退出**：
  - 引导打开期间阻止底层导航与业务操作；按 `Esc` 仅关闭引导不误触底层浮层。
  - 若引导期间外部触发了拉回卡或待恢复态（`card || waiting`），自动关闭引导（`tourOpen = false`）且**不**标记已完成。
  - 用户点击「跳过」、按 `Esc` 或完成第 4 步时调用 `closeTour(true)`：仅当 `!data.settings.onboarding_completed` 时持久化 `save_settings({ onboarding_completed: true })`，仅在写入成功时关闭引导并视为完成（写入失败报错不伪装完成）；若原本已为 `true` 则直接关闭 `tourOpen = false`。
  - 引导关闭后若处于「此刻」空白输入态，自动聚焦主输入框。
- **零数据污染红线**：引导全程绝不向数据库写入任何示例目标、任务或微步骤。

### 2.2 4 步内容与聚光灯定位

- **坐标定位**：聚光灯与气泡均置于 `.app-shell` 内部（`position: absolute; inset: 0;`），受外壳圆角统一裁剪。通过 `data-tour-target` 读取目标元素相对于 `.app-shell` 的局部坐标（`targetRect - shellRect`）；挂载与换步后使用 `requestAnimationFrame`、目标 `ResizeObserver`、`window.resize` 及短延时复测（兼容 `AnimatePresence` 入场位移）实时校准；若目标元素未挂载，则优雅降级为居中浮层卡片。气泡卡片限制最大高度并允许内部滚动，保证 `760×560` 最小窗口下按钮始终可达。

| 步骤 | 标题 | 高亮目标 (`data-tour-target`) | 核心说明内容 |
| --- | --- | --- | --- |
| **1 / 4** | 从「此刻」迈出第一步 | `stage-card`（中央主卡片） | 介绍三类起步方式：**眼前的事**（拆手头拖着的一件事）、**长期目标**（先搭阶段骨架再聚焦当下）、**理清思绪**（脑子乱时先倒出来再挑一件）。说明两条路：配置 DeepSeek Key 可让 AI 帮你拆成几分钟的小步；没配 Key 也能直接点「直接开始这一步」立刻动起来。 |
| **2 / 4** | 轻节奏计时与「再拆小」 | `stage-card`（气泡内附极简静态示意卡，零写库） | 说明 FocusOS 只做**正计时**（记录已投入时间，不制造倒计时焦虑）；开始计时后右上角会出现不抢键盘焦点的**悬浮微条**，切去干活时一眼可见。做到一半觉得太难不想动，点「太难了，再拆小」就能把当前步再切轻，**已经投入的时间一秒不丢**。 |
| **3 / 4** | 「轻提醒」怎么开启与使用 | `topbar-reminder`（顶栏轻提醒开关） | **分三步说明**：① **怎么开**：默认关闭，顶栏、专注卡底部与设置里是同一个开关，随时点一下即可开启或关闭；② **何时生效**：开启后，仅在你点击「开始这一步」进入计时期间于本机运行，平时不打扰；③ **走神怎么办**：切到设定的分心网页或软件超过宽限时间（默认 **45 秒**，可在设置里自定义关键词、进程与时长）时，会轻声弹出提醒卡，可选一键回到工作窗口、再拆小或放行——**绝不锁屏，窗口标题仅在内存匹配，绝不保存或上传**。 |
| **4 / 4** | 规划箱与设置 | `topbar-nav` / `topbar-settings`（高亮规划箱与设置入口区） | 平时只需停留在「此刻」专注眼前一步；管理长期目标、展开下一阶段或切换今日焦点，去「规划箱」；配置 DeepSeek Key、一键切换浅/深主题、定制分心规则与备份数据，都在右上角设置抽屉。尾页主按钮：**「写下我的第一件事」**。 |

---

## 3. 模块二：文案精修与演示数据彻底清理

### 3.1 「护航盾」全面更名为「轻提醒」

仅更改用户可见文本、窗口标题与托盘菜单文本，**不修改**数据库列名（`guard_*`）、窗口 label（`pullback-card`）、Rust 命令名、事件名与 TS 状态字段名：

| 位置 | 原文案 | 新文案 |
| --- | --- | --- |
| 顶栏状态按钮 (`src/ui/main.tsx`) | `护航中` / `护航开` / `护航关` | `轻提醒中` / `轻提醒开` / `轻提醒关` |
| 顶栏按钮 `title` (`src/ui/main.tsx`) | `护航盾运行中…` / `点击开启护航盾` | `轻提醒运行中（点击关闭）` / `轻提醒已开启（点击关闭）` / `点击开启轻提醒` |
| 主卡片底部开关 (`src/ui/main.tsx`) | `护航盾 · 走神时轻声拉回` | `轻提醒 · 走神时轻声拉回` |
| 拉回卡弹出主窗提示 (`src/ui/main.tsx`) | `护航拉回卡已弹出，请在拉回卡中选择下一步。` | `走神轻提醒已弹出，请在提醒卡中选择下一步。` |
| 设置抽屉标题与默认标签 (`src/ui/GuardSettings.tsx`) | `护航盾` / `启用护航盾` | `走神轻提醒` / `开启轻提醒`（图标由 `Shield` 换为柔和的 `Bell`） |
| 托盘右键菜单 (`src-tauri/src/lib.rs`) | `暂停/恢复护航` | `暂停/恢复轻提醒` |
| 拉回卡窗口标题 (`src-tauri/tauri.conf.json`) | `FocusOS · 护航` | `FocusOS · 轻提醒` |

### 3.2 三模式顺序、标签与极简提示语

`src/ui/PlanCards.tsx` 中 `labels` 声明顺序与独立硬编码文案统一改为：

| 顺序 | 内部枚举 | 新标签 | 输入框极简 placeholder |
| --- | --- | --- | --- |
| 1 | `single_task` | **眼前的事** | `写下眼前想推进的那件事…` |
| 2 | `long_term_goal` | **长期目标** | `写下想长期推进的目标…` |
| 3 | `brain_dump` | **理清思绪** | `把脑子里缠在一起的想法随手写下来…` |

同步更新骨架卡片角标（`长期目标 · 第 1 步`）及 `brain_dump_pick` 二选一按钮文案（`眼前的事` / `长期目标`）。

### 3.3 彻底清理生产代码中的演示数据机制

- 删除 `src/orchestrator/dataPortability.ts` 中的 `demoGoals()` 及不再使用的 `Entities` 导入。
- 删除 `src-tauri/src/db.rs` 中的 `db_load_demo` 及 `src-tauri/src/lib.rs` 中的命令注册。
- 删除 `src/adapters/storageAdapter.ts` 中的 `load_demo` mutation 分支及无用导入。
- `src/orchestrator/useFocusStore.ts` 移除 `demoGoals` 导入与 `onboard(demo)`，提供：
  - `tourOpen: boolean`
  - `completeOnboarding(): Promise<boolean>`（持久化 `onboarding_completed: true`，返回是否成功）
  - `openTour(): boolean`（执行互斥检查；通过则关闭设置、切至 `'focus'` 并 `tourOpen = true`，否则提示错误返回 `false`）
  - `closeTour(markDone?: boolean): Promise<void>`（`markDone && !settings.onboarding_completed` 时调用持久化，仅成功后关闭；已为 `true` 或 `!markDone` 时直接关闭）
  - `windowMaximized: boolean`（`init()` 中通过 `bridge.isWindowMaximized()` 与 `bridge.onWindowMaximizedChange()` 初始化并订阅，支持销毁卸载）
- 更新测试文件（`src/orchestrator/m2.test.ts`、`src/orchestrator/windowSync.test.ts`）：
  - 改用测试内最小夹具（如通过 `commit_w1_single_task` / `commit_w1_long_term_goal` / `quick_start` 或局部合法数据创建步骤，禁止恢复 `load_demo`）；
  - 将硬编码步数断言改为基于初始步数校验替换增量；
  - 新增 `completeOnboarding()` 持久化与首次自动弹出 / 互斥拒绝回归测试。
- **历史数据兼容**：不删除用户数据库中已存在的历史实体，不改动 `onboarding_completed` 列与备份 JSON schema。

---

## 4. 模块三：Windows 10 主窗口圆润外框

1. **Tauri 窗口配置（`src-tauri/tauri.conf.json`）**：
   - `main` 窗口新增 `"transparent": true`（保留 `"decorations": false`、`"shadow": false`、`"resizable": true`、`"skipTaskbar": false`）；
   - `pullback-card` 标题更新为 `"FocusOS · 轻提醒"`。
2. **权限零新增（`src-tauri/capabilities/main-window.json` 无需修改）**：
   - 本地 Tauri `2.13.1` 的 `core:default` 已包含 `isMaximized` 与 `onResized`（`core:event:allow-listen/unlisten`），原生边缘缩放由 `tauri-runtime-wry` 自动处理，不自绘八方向缩放，不设置全局点击穿透（明确圆角为视觉圆润，不承诺透明角穿透至底层窗口）。
3. **DesktopBridge 扩展（`src/adapters/desktopBridge.ts`）**：
   - 新增 `isWindowMaximized(): Promise<boolean>` 与 `onWindowMaximizedChange(fn: (maximized: boolean) => void): Promise<() => void>`；
   - Tauri 侧调用 `getCurrentWindow().isMaximized()` 并通过 `getCurrentWindow().onResized()` 查询最新最大化状态（注意异步卸载清理防竞态）；`BrowserMockBridge` 返回 `false` 与空卸载函数。
4. **外层安全边与圆角裁剪（`src/ui/styles.css` + `src/ui/main.tsx`）**：
   - `src/ui/main.tsx` 使主窗 `html / body / #root` 同样保持 `background: transparent`。
   - 新增外层 `.window-frame`（`width: 100%; height: 100%; padding: 4px; box-sizing: border-box;`），内部 `.app-shell` 保持 `width: 100%; height: 100%; border-radius: 18px; overflow: hidden;` 并配极柔和内高光描边 + 轻微外阴影（`box-shadow` 落在 4px 安全边内不被裁切）。
   - 最大化时 `.window-frame.maximized` 切换为 `padding: 0`，`.app-shell` 切换为 `border-radius: 0; box-shadow: none;`，完美无缝贴合屏幕边缘。
   - 设置抽屉遮罩/面板（`.drawer-backdrop` / `.drawer-panel`）与聚光灯引导（`.tour-layer`）全部改为相对 `.app-shell` 的 `position: absolute; inset: 0;`，确保完全受 18px 圆角裁剪、不越界填满透明角。
   - 同步微调主卡片圆角为 `26px`、规划卡片为 `22px`，并留足 `.stage-card` 高度余量（兼容 4px 安全边与 `760×560` 最小窗口）。

---

## 5. 分阶段实施与验收标准

### 阶段 1（工程师 Astra `medium`）
- **文件边界**：`src-tauri/tauri.conf.json`、`src-tauri/src/lib.rs`、`src-tauri/src/db.rs`、`src/adapters/desktopBridge.ts`、`src/adapters/storageAdapter.ts`、`src/orchestrator/dataPortability.ts`、`src/orchestrator/useFocusStore.ts` 及相关测试文件。**严禁修改 `src/ui/`、`src-tauri/capabilities/main-window.json`、`AGENTS.md`、`README.md`、`docs/`**。
- **验收**：`npm run typecheck`、`npm run test`、`npm run build`、`cargo check`、`cargo test` 全通过。

### 阶段 2（架构师 Neon 前端实施）
- **文件边界**：`src/ui/OnboardingTour.tsx`（新增）、`src/ui/main.tsx`、`src/ui/PlanCards.tsx`、`src/ui/GuardSettings.tsx`、`src/ui/styles.css`。
- **验收**：全链路校验 + worktree 原生 `npm run tauri:dev` 启动冒烟通过。

### 阶段 3（审核员 Astra `medium` 独立只读终审）
- 只读复审全量代码、架构边界与测试回归，拿到 `APPROVE` 后合并 `main`、推送远端、归档 worktree 与清理临时分支。
