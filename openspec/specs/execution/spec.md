# 专注执行与计时

## Purpose

在「此刻」聚焦当前动作，保留跨日、暂停和意外退出前已确认的投入。

核对入口：`src/orchestrator/timerService.ts`、`src/orchestrator/ledger.test.ts`、`src/orchestrator/dualLoop.test.ts`、`src-tauri/src/lib.rs`。

## Requirements

### Requirement: 唯一活动计时

系统 SHALL 使用正计时，同一时刻只允许一个活动步骤，系统时间回拨不得倒扣投入。

#### Scenario: 切换步骤

- **WHEN** 用户切换到另一可执行步骤
- **THEN** 先结算原步骤，按本地午夜分割跨日流水，再计入新步骤，暂停期间不累积。

#### Scenario: 重启恢复

- **WHEN** 上次运行留有未结束计时
- **THEN** 以最后持久化检查点为准，等待用户选择，未运行和等待期间不补计。

### Requirement: 账本独立

系统 SHALL 将已投入时间保存在 step_sessions 中，不因任务结构调整而损失或重复计算。

#### Scenario: 删除已计时的子树

- **WHEN** 用户确认删除正在执行的任务或其上级
- **THEN** 结束受影响的计时，保留历史流水，不把已投入时间转给无关任务。

### Requirement: 微条连续执行

桌面端 SHALL 由主窗持有业务状态，悬浮微条和拉回卡只展示状态并回传有效意图。

#### Scenario: 完成当前步

- **WHEN** 用户从微条点完成
- **THEN** 有下一步时原地询问是否继续，无下一步时给出完成反馈，不自动开始下一步，不闪现空状态。旧窗口意图失效。

#### Scenario: 关闭主窗

- **WHEN** 用户点击主窗关闭按钮
- **THEN** 隐藏到托盘并保留 WebView 与计时，只有托盘退出经二次确认才销毁应用。
