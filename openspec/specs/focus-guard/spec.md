# 分心护航与离开暂停

## Purpose

提供可关闭的桌面提醒，让用户决定如何处理被打断的时间。

核对入口：`src-tauri/src/foreground_watch.rs`、`src/orchestrator/distractionGuardController.ts`、`src/orchestrator/m2.test.ts`。

## Requirements

### Requirement: 本机轻采样

系统 SHALL 仅在用户启用走神提醒且步骤运行时匹配前台应用，禁止提权、安装驱动或硬拦截。

#### Scenario: 匹配窗口

- **WHEN** 进程名或浏览器标题关键词命中并达到宽限条件
- **THEN** 给出拉回卡。完整标题仅在本机内存匹配，不进入事件、存储、日志或网络。

#### Scenario: 过期采样

- **WHEN** 用户切换步骤、暂停或变更采样配置后旧事件才到达
- **THEN** 丢弃旧事件，不操作新计时。

### Requirement: 拉回选择

系统 SHALL 允许回到任务、转入卡住拆细、休息或标记误报。

#### Scenario: 确认走神

- **WHEN** 用户选择返回或转入拆细
- **THEN** 按实际走神区间处理扣时，保留其他工作时间。进入拆细不等于同意替换原步骤。

#### Scenario: 误报与休息

- **WHEN** 用户选择误报或休息
- **THEN** 误报不扣时，临时放行仅限本步。休息暂停计时和护航，五分钟后提示，等待用户恢复。

### Requirement: 离开暂停独立生效

系统 SHALL 允许独立设置离开暂停，默认 0 关闭，启用值为 1–120 整分钟。

#### Scenario: 仅开启离开暂停

- **WHEN** 用户持续无输入达到阈值
- **THEN** 暂停并排除离开时段，不触发走神提醒。归来后由用户手动继续，关闭功能也不得自动恢复。
