# 05 · 执行计时、桌面护航盾与 W2 卡住再拆细闭环

**源码锚点**：`src/orchestrator/timerService.ts` · `src/orchestrator/distractionGuardController.ts` · `src/workflows/w2Machine.ts` · `src/orchestrator/confirmGateways.ts` · `src-tauri/src/foreground_watch.rs`

当用户通过 W1 确认落库并按下「开始」后，系统进入**执行护航闭环**：用单调时钟保护专注账本，在用户 Opt-in 前提下进行克制的桌面轻采样，一旦分心或卡壳就通过拉回卡与 **W2 即时再拆细**温柔拉回动量。

---

## 1. 护航盾 6 态状态机 (`DistractionGuardController`)

```mermaid
stateDiagram-v2
  [*] --> off
  off --> watching : 微步进入 running 且 (护航开关开启 或 无操作暂停>0)

  watching --> off : 用户暂停/完成微步 或 关闭所有监听
  watching --> pullback_open : Rust 前台轻采样命中分心且超宽限期 (timer.freeze)
  watching --> idle_paused : 系统无操作达到 idle_pause_min (timer.idle 自动结算有效时长)
  watching --> w2_splitting : 用户在微条点“卡住了” (timer.pause)

  state "锁定态 (locked=true, 阻塞主窗普通变更)" as Locked {
    pullback_open --> watching : 选“回去继续” (deduct 分心段 -> restoreWorkWindow -> timer.start)
    pullback_open --> watching : 选“本次放行” (allowDistraction, 计入误判并将该目标加入本步临时白名单)
    pullback_open --> w2_splitting : 选“卡住了” (deduct 分心段 -> 进入 W2 拆细)
    w2_splitting --> watching : 确认替换微步 (timer.split 结转账本并启动新首步)
    w2_splitting --> watching : 取消拆细 (恢复原微步计时)
  }

  pullback_open --> snoozed : 选“歇 5 分钟” (deduct 分心段, 设 300s 单调时钟到期)
  pullback_open --> off : 关闭/取消卡片 (timer.pause)

  snoozed --> watching : 5 分钟到期弹出 resume 卡 -> 点“准备好了” (timer.start)
  idle_paused --> watching : 检测到用户键鼠回归弹出 resume 卡 -> 点“继续” (timer.start)
```

### 护航克制与隐私红线
- **仅在运行期监听**：没有 `running` 微步或处于 `waiting`（恢复待确认）时，立刻 `stopWatch()` 释放监听。
- **内存匹配、零标题落盘**：`src-tauri/src/foreground_watch.rs` 仅在 Rust 内存中用前台窗口标题和进程名对比用户的关键词/进程名单，向外仅发送命中的规则标识（`match_type` + `matched_target`），**绝不记录、落盘或上传完整窗口标题**。
- **独立 `AbortController`**：拉回卡内的 W2 请求（`askCard`）使用独立控制器，与主窗 W1 请求互不干扰；拉回卡关闭或重置时立即中止。
- **兜底通知克制**：仅当全屏/专注演示状态（`SHQueryUserNotificationState`）导致窗口无法覆盖时，才退化发系统通知。

---

## 2. W2 卡住再拆细闭环与记忆加权 (`w2Machine.ts`)

```mermaid
flowchart TD
  Trigger["触发入口: 主窗微步点“卡住了” / 悬浮微条点“卡住了” / 拉回卡选“卡住了”"]
  ReasonCheck{"stuck_count >= 1 ?"}
  AskReason["要求选择或填写卡住原因 (4 个预置选项 + 自定义，同时累记 resistance 频次)"]
  ReqW2["requestW2: 注入任务背景 + 当前卡步 + 卡住原因 + 第一性原理 + goal/coping 记忆"]
  LLM["DeepSeekClient 内循环 (allowed=['split_card'], max 2 attempts)"]
  Guard["validateFrame 硬护栏: 严格 2-3 步, 每步 2-5 分钟, 禁抽象动词, ≤3分钟步骤强调换载体"]
  Confirm["用户在拉回卡或主窗确认替换 (confirmDraft -> timer.split)"]
  Ledger["原子事务 commit_w2_split: 结算并保留原步骤已投入 step_sessions, 生成带 split_group_id 的新微步并继续计时"]
  MemWrite["best-effort 静默写入破局记忆 (关联 source_split_group_id = 原步骤 ID)"]
  Boost["后续点击完成带 split_group_id 的微步 -> boost_ai_memory_by_split_group (use_count + 1)"]

  Trigger --> ReasonCheck
  ReasonCheck -- "首次卡住 (stuck_count=0)" --> ReqW2
  ReasonCheck -- "二次及以上卡住" --> AskReason --> ReqW2
  ReqW2 --> LLM --> Guard --> Confirm --> Ledger --> MemWrite --> Boost
```

### W2 专属评审标准与离线评测用例（`evals/cases.ts`）
- **核心原则（第一性原理降维）**：不是把 10 分钟机械切成两个 5 分钟，而是针对卡因**换低阻载体、降维验证或剥离发送恐惧**（例如原步仅 3 分钟但仍不敢发消息 → 改为先在本地私密备忘录试写，严禁直接“点击发送”）。
- **硬边界冻结**：步数严格 `2–3` 步、单步严格 `2–5` 分钟（不受 W1 放宽到 `2–6` 步 / `2–60` 分的影响）。
- **离线评测用例**：
  - `split-voice`（W2 空白页换载体）：原步“写好延期说明 10m”，卡因“盯着空白文档写不下去，但能用手机说出来” → 必须产出口述/录音/语音动作，且严格 `2–3` 步 / `2–5` 分；
  - `split-private`（W2 三分钟仍恐惧发送）：原步“给同事发消息 3m”，卡因“害怕发出去被批评，只敢私下试写” → 必须转向私密草稿/备忘录/纸上，且**正则强拒**“点击发送 / 发给同事”。

---

## 3. 正计时与账本保护机制 (`timerService.ts`)

| 场景 | 账本处理规则 | 工程保障 |
| --- | --- | --- |
| **正常计时** | 基于 Rust 单调时钟计算经过秒数，每累计 ≥ 15 秒写一次检查点到 `active_timer_state` | 不受系统时钟校时/休眠跳变影响 |
| **跨午夜专注** | 结算时由 `splitSessionAcrossMidnight()` 按自然日拆分为多条 `step_sessions` | 每日统计精准无跨天污染 |
| **异常退出恢复** | 启动时调用 `timer.recover()`；超时未更新则自动结算，未超时则进入 `waiting=true` 等用户确认 | 崩溃或关机不丢已投入专注时长 |
| **分心扣减** | `timer.deduct(ranges)` 按分心时间段精确切片，仅把分心段标 `deducted_for_distraction = true`，专注段完整保留 | 既不虚报时长，也不一刀切清空专注成果 |
| **无操作自动暂停** | `timer.idle(end, seconds)` 从总经过时间扣除空闲秒数后自动结算有效专注段 | 离开电脑忘暂停不会无限虚增时长 |
| **W2 替换微步** | `commit_w2_split` 事务内先结算旧步账本再写入新微步（并可立即启动新首步） | **绝不丢失或倒扣已投入的 `step_sessions`** |
