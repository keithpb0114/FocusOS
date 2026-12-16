# FocusOS Desktop v0.1 — 首页精简、离开自动暂停解耦与设置视觉分层定稿

> **状态**：已整合工程师只读审稿意见并定稿（后续开发不可逾越的契约）。
>
> **目标**：
> 1. 首页「此刻」输入框彻底移除「拆更细 · 3 分钟起」开关（方案 A），保持起步零负担。
> 2. 将「离开电脑自动暂停」从「走神轻提醒」中解耦为独立可开关功能：**默认关闭**，开启后支持自定义分钟数（1–120 分钟），并与「容易分心的网页关键词 / 软件」区域清晰分块。
> 3. 提升设置抽屉的整体视觉对比度与层级分离度（解决浅色/深色主题下卡片与背景融成一块的问题），同时优化文案，去掉生硬/AI 腔表达。

---

## 1. 数据与后端解耦契约（`idle_pause_min`）

### 1.1 单一设置字段与持久化链路

- `GuardSettings` 新增字段：`idle_pause_min: number`
  - 语义：`0` 表示**关闭**（默认值 `0`）；`1..120` 整数表示超过该分钟数未操作鼠标键盘后自动暂停计时。
- **全链路兼容与迁移**：
  - `src/domain/entities.ts`：`GuardSettings` 新增必填字段 `idle_pause_min: number`。
  - `src-tauri/src/db.rs`：
    - 复用逐列兼容迁移新增 `("idle_pause_min", "INTEGER NOT NULL DEFAULT 0")`；
    - `load()` 的 `settings` SQL 显式选出 `idle_pause_min`；
    - `save_settings` 支持部分更新：缺字段保持原值，传入时严格校验为 `0..=120` 整数（非法/小数/越界/null 拒绝）；
    - `import_data`：因 `clear()` 不清 settings，旧备份缺字段时**必须显式写入 `0`**（不得继承导入前的开启状态），非法值拒绝。
  - `src/adapters/storageAdapter.ts`：
    - `emptyData()` 默认 `idle_pause_min: 0`；`read()` 合并默认设置以兼容旧缓存；
    - `save_settings` 校验 `0..=120` 整数，缺字段保留原值；
    - `import_data` 独立分支显式将缺失的 `idle_pause_min` 回退为 `0` 并校验范围。
  - `src/orchestrator/dataPortability.ts`：`settings` backup schema 增加 `idle_pause_min: z.number().int().min(0).max(120).default(0)`（旧备份自动回退 `0`，非法值拒绝，且保留 `parseBackup → secrets.clear → import_data` 顺序，非法备份不得提前清 Key）。

### 1.2 Rust 采样器与桥接签名

- `src/adapters/desktopBridge.ts`：
  - `WatchConfig` 新增：
    - `watch_distraction: boolean`（是否监测走神分心并记住工作窗口）
    - `idle_pause_sec: number`（`0` 表示关闭空闲检测；`> 0` 表示阈值秒数，等于 `idle_pause_min * 60`）
  - `pauseWatch(waitToken?: number, thresholdMs?: number): Promise<void>`，Tauri 侧 IPC 参数名为 `{ waitToken, thresholdMs }`，同步更新 `DesktopBridge`、Tauri 实现、`BrowserMockBridge` 及所有调用点。
  - `BrowserMockBridge`：
    - `simulate('distraction')` 必须检查 `watch && watch.watch_distraction`，避免误停仅空闲采样；
    - `simulate('idle')` 仅在 `watch && watch.idle_pause_sec > 0` 时触发，发送 `watch.idle_pause_sec` 作为模拟空闲秒数，并在 `pauseWatch(token, thresholdMs)` 时记录 `waitToken`（当 `thresholdMs` 有效且 `> 0` 时进入等待）。
- `src-tauri/src/foreground_watch.rs`：
  - `Config` 新增 `watch_distraction: bool` 与 `idle_pause_sec: u64`（同步补齐 Rust 单测中的 `Config` 字面量）。
  - `Mode::Wait(u64, u64)` 记录 `(token, threshold_ms)`；**禁止进入 `threshold_ms == 0` 的 `Wait`**（若传入 `0` 或 `None` 则直接 `Mode::Off`），防止永远无法归来。
  - `os::idle()` 返回 `Option<u32>`，比较时显式使用 `u64::from(ms)`：
    - `Mode::Wait(token, threshold_ms)`：当 `os::idle().is_some_and(|ms| u64::from(ms) < *threshold_ms)` 时触发 `guard:user_returned` 并切回 `Mode::Off`；
    - `Mode::Watch(c)`：
      - 仅当 `c.idle_pause_sec > 0` 时检查 `os::idle()`：设 `threshold_ms = c.idle_pause_sec.saturating_mul(1000)`，当 `u64::from(ms) >= threshold_ms` 时，发送**实际空闲秒数** `u64::from(ms) / 1000`（不得用配置阈值替代，避免少扣采样延迟）并切入 `Mode::Wait(c.token, threshold_ms)`；
      - 仅当 `c.watch_distraction` 为 `true` 时执行 `os::sample(c)` 与分心累计；不开启走神轻提醒时不读取前台窗口标题或进程。
  - `pause_distraction_watch(wait_token: Option<u64>, threshold_ms: Option<u64>)` 仅在 `Some(token)` 且 `threshold_ms.is_some_and(|ms| ms > 0)` 时进入 `Mode::Wait(token, ms)`，否则 `Mode::Off`。

### 1.3 护航控制器统一状态机（`DistractionGuardController`）

- **统一 `watching` 语义**：`guardState === 'watching'` 定义为“后台采样器运行中”（走神轻提醒与离开自动暂停任一开启），各功能启用状态独立判断：
  | 走神轻提醒 | 离开自动暂停 | 计时运行中 `guardState` |
  | --- | --- | --- |
  | 关 | 关 | `off` |
  | 开 | 关 | `watching` |
  | 关 | 开 | `watching` |
  | 开 | 开 | `watching` |
- `sync(data)` 判定：
  - `watchDistraction = !!current && !this.timer.waiting && s.guard_enabled_default`
  - `idlePauseSec = !!current && !this.timer.waiting && s.idle_pause_min > 0 ? s.idle_pause_min * 60 : 0`
  - `needWatch = watchDistraction || idlePauseSec > 0`
  - `this.timer.setGuard(watchDistraction)`（**仍只传 `watchDistraction`**，不能传 `needWatch`）。
  - 配置指纹（`configKey`）**必须包含 `watch_distraction` 和 `idle_pause_sec`**，确保运行中切换开关或修改分钟阈值时重启采样。
  - `needWatch === true` 时启动/更新采样并设 `state = 'watching'`；`needWatch === false` 时停止采样并归位 `off`。
- **事件独立校验**：
  - `detected()`：必须校验 `state === 'watching'`、token 一致、且当前配置 `watchDistraction` 允许走神检测。
  - `idle()`：必须校验 `state === 'watching'`、token 一致、且当前配置 `idle_pause_min > 0`。进入 `idle_paused` 时调用 `pauseWatch(token, idle_pause_min * 60 * 1000)`。
- **拆分两个等待状态的保留条件**：
  - `snoozed`：沿用原逻辑（绑定 `guard_enabled_default` 与当前运行步骤）。
  - `idle_paused`：**不再与 `guard_enabled_default` 绑定**；仅当 `!current && 原 step 仍有效（未完成、未删除） && s.idle_pause_min > 0` 时保留。
    - 关闭离开暂停（`idle_pause_min === 0`）、启动其他步骤、原步骤完成或删除：执行 `stop()` 使旧 token 失效并清卡，**不得自动恢复计时**。
    - 仅关闭走神轻提醒：保留 `idle_paused` 等待及归来卡。
  - `returned()` 保留状态与 token 校验；`choose('resume')` 沿用启动后重新 `sync()` 的流程，`cancel` 保持暂停，不额外绑定走神开关。

---

## 2. 首页精简与设置抽屉视觉分层（`src/ui/`）

### 2.1 首页移除「拆更细 · 3 分钟起」开关
- `src/ui/PlanCards.tsx`：移除首页输入区的局部 `pace` 状态与切换开关，键盘提交与按钮提交两处均改为 `w.begin(mode, text)`，由 `useFocusStore.begin()` 读取 `execution_preferences.step_mode` 默认偏好。

### 2.2 顶栏与浏览器调试按钮独立判断
- `src/ui/main.tsx`：
  - 顶栏轻提醒开关微光与运行中文案：`w.guardState === 'watching' && w.data.settings.guard_enabled_default`；
  - 浏览器调试「模拟走神」：`w.guardState === 'watching' && w.data.settings.guard_enabled_default`；
  - 浏览器调试「模拟空闲」：`w.guardState === 'watching' && w.data.settings.idle_pause_min > 0`；
  - 浏览器调试「模拟归来」：保留 `w.guardState === 'idle_paused' && !w.card`。
- `useFocusStore.ts` 中 `openTour()` 与首次自动引导已判断活动计时器与 `idle_paused`，无需修改。

### 2.3 设置抽屉视觉对比度与层次重构
- **底板与卡片清晰分离（浅色 + 深色双主题）**：
  - `.settings-drawer` 改用略深/略沉的柔和底板（浅色为淡雾绿灰底，深色为沉静深底），不再与内部卡片糊成一片；
  - `.drawer-section` 升级为对比清晰的独立浮起卡片（浅色为高亮度柔白玻璃 + 清晰的柔和描边 + 轻投影；深色为更明朗的抬升面板 + 清晰微光边），让设置里的每一块（外观质感、AI 服务设置、走神轻提醒、离开电脑自动暂停、执行偏好、高级与本地数据）边界清晰、一目了然；
  - 区块内子容器 `.drawer-subpanel`、输入框 `.field-input`、标签 `.tag-chip`、分段按钮 `.segment-group` 同步增强对比度与内层区分。

### 2.4 「走神轻提醒」与「离开电脑自动暂停」彻底分块
- **区块 A · 走神轻提醒**（`GuardSettings.tsx`）：
  - 顶部开关 + 极简说明：`只在开始计时后生效；窗口标题仅在本地识别，不会保存或上传。`
  - `多久后提醒` 分段选择（15 秒 / 30 秒 / 45 秒 / 60 秒）。
  - 下方用独立的 `.drawer-subpanel` 子框分别承载「容易分心的网页关键词」与「容易分心的软件」，与上方主开关/时长区以及两个规则块之间都清晰分隔。
- **区块 B · 离开电脑自动暂停**（独立 `.drawer-section`，导出为 `IdlePauseSettings` 挂载在 `SettingsDrawer`）：
  - 顶部标题（`PauseCircle` 图标）+ 滑动开关（默认关闭；打开时若当前为 `0` 则默认设为 `10` 分钟，关闭时设为 `0`）。
  - 自然平实说明（不使用“空跑”等生硬词）：`一段时间内没动鼠标和键盘，会自动暂停计时，回来再继续。`
  - 开启后展开自定义时长区域：支持快捷选择（`5 / 10 / 15 / 30 分钟`）以及自定义数字输入（`1–120` 分钟，失焦或回车生效，清空输入时不误关）。

---

## 3. 分阶段实施边界与验收

### 阶段 1（工程师 Astra `medium`）
- **文件边界**：`src/domain/entities.ts`、`src-tauri/src/db.rs`、`src-tauri/src/db/tests.rs`、`src-tauri/src/foreground_watch.rs`、`src-tauri/src/lib.rs`（仅当 `pause_distraction_watch` 命令签名透传 `threshold_ms` 需要时）、`src/adapters/desktopBridge.ts`、`src/adapters/storageAdapter.ts`、`src/orchestrator/dataPortability.ts`、`src/orchestrator/distractionGuardController.ts`、以及相关测试文件（`m2.test.ts`、`storageAdapter.test.ts`、`windowSync.test.ts` 等）。
- **严禁修改**：`src/ui/`、`AGENTS.md`、`README.md`、`docs/`，不执行 `git commit`。
- **补测要求**：
  - 修复 `m2.test.ts` 空闲用例显式开启 `idle_pause_min: 3` 并重新 `sync()`；
  - 覆盖 4 种开关组合（全关、仅走神、仅离开暂停、全开）；
  - 覆盖仅离开暂停时的完整暂停/归来、等待期间关闭离开暂停 vs 关闭走神提醒、切步后旧 token 失效、默认关闭时拒绝空闲事件；
  - 覆盖 SQLite / Browser 迁移、部分更新、旧备份默认回退 `0`（不继承导入前开启状态）及非法值拒绝。
- **验收**：`npm run typecheck`、`npm run test`、`npm run build`、`cargo check`、`cargo test`、`git diff --check` 全通过。

### 阶段 2（架构师 Neon 前端实施）
- **文件边界**：`src/ui/PlanCards.tsx`、`src/ui/GuardSettings.tsx`、`src/ui/main.tsx`、`src/ui/styles.css`。
- **验收**：全链路校验 + worktree 原生 `tauri:dev` 冒烟通过（清理进程与 1420 端口）。

### 阶段 3（审核员 Astra `medium` 独立只读终审）
- 只读终审通过 `APPROVE` 后合并 `main`、推送远端、归档 worktree 与清理临时分支。
