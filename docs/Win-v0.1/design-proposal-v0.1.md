# FocusOS v0.1（Windows 桌面端）产品需求与架构设计方案

> **文档性质**：产品需求规格（PRD）、核心业务流程图与技术架构设计方案  
> **目标平台**：Windows 10 / 11 原生桌面端（兼顾浏览器开发态与未来跨端逻辑复用）  
> **版本定位**：`v0.1.0`

---

## 一、产品需求规格（PRD）

### 1.1 背景与核心痛点

现代知识工作者与学生群体在电脑前工作、学习时，普遍面临一对相互强化的执行障碍：

1. **起步瘫痪（Task Initiation Freeze）**：面对模糊、庞大或带来心理压力的目标（如写论文、做方案、整理存量杂事）时，大脑因认知过载而不知第一步该如何下手，迟迟不敢开始。
2. **中途走神与逃避（Mid-Task Distraction）**：好不容易进入执行后，一旦在某个步骤卡壳，大脑会本能地逃避不适感，切去刷视频、逛社交网站或打开游戏寻求即时多巴胺。

市面上的工具通常只切了一半：纯拆解工具在用户点击“开始”后便完全离场，不管执行中的走神；纯锁机工具在拦截分心后，用户回到原任务面前依然卡死动不了。**FocusOS 将“破冰起步”与“走神温和拉回直连再拆细”打通为同一个闭环。**

### 1.2 产品定位与核心价值

**一句话定位**：FocusOS 是一款运行在 Windows 桌面端的**「AI 执行护航员」**，聚焦解决电脑前的**起步困难**与**中途分心**两个高频瞬间。

**核心产品原则**：
- **去监工化与低压力**：无红色逾期标签、无失败状态、无倒计时压迫感、无说教或评判语气，以温和协作的方式降低启动心理摩擦。
- **绝不静默修改计划**：所有由 AI 生成的目标骨架、行动方案、降维微步骤均以可编辑草案形式展示在确认卡中，必须经用户显式确认后才原子落库。
- **隐私透明与本地优先**：核心数据全部保存在本机；调用云端大模型前须经用户显式同意联网披露，未确认前保证零外发网络请求；桌面防走神护航仅在用户主动开启时运行，在内存中匹配窗口标题关键词（不落盘、不上传完整标题）与进程名，用于改善浏览器内走神场景的检测效果。
- **联网必需运行**：AI 拆解与再拆细功能均需联网调用 DeepSeek API，本版本不提供离线拆解模板。本地目标树浏览、手动编辑标题与步骤、正计时与今日成就统计在离线或未配置 Key 时仍可使用。

### 1.3 目标用户与典型使用场景

- **核心人群**：在电脑前完成脑力产出（写文档/论文、写代码、做 PPT、备考、处理复杂个人事务）时，容易启动拖延、卡壳逃避或易被分心软件拉走的个人用户。
- **典型场景**：
  1. **模糊大目标起步**：知道两周后要交重要方案或备考，但面对空白文档发呆，通过极简 0–2 问拆出 5–15 分钟可立刻上手的第一步。
  2. **杂事过载理头绪**：脑子里同时塞着七八件琐事感到焦躁，一口气倾倒后由 AI 提取具体事项并选出当下最轻的一件先动起来。
  3. **执行中途卡死或走神**：开始 10 分钟后因某步卡壳无意识切去了视频网站/游戏，护航盾在宽限期后温和拦住，用户一键点击「其实刚才那步卡住了」，P90 ≤ 8 秒将当前步降维成 2–5 分钟极小动作并无缝接续计时。

---

## 二、核心业务流程与状态机

### 2.1 端到端主闭环流程图

```mermaid
flowchart TD
    Entry["首屏：今日焦点（1-3 件核心事）与「帮我起个头」入口"] --> Mode{"选择梳理模式"}
    Mode -->|"长期大目标"| W1L["W1 阶段定位与骨架草案"]
    Mode -->|"眼前一件事"| W1S["W1 极简分水岭单问（0-2 问）"]
    Mode -->|"脑子很乱"| W1B["W1 杂事倾倒与待办点选"]

    W1L --> Confirm1["确认卡（支持行内编辑，绝不静默写入）"]
    W1S --> Confirm1
    W1B -->|"选定 1 项并进入「眼前一件事」或「长期大目标」"| Mode

    Confirm1 -->|"用户确认落库"| Exit{"破冰三选一出口"}
    Exit -->|"立刻开始第一步"| Run["进入微步骤执行态（running）"]
    Exit -->|"排入今日焦点"| Today["加入今日焦点池，可从今日焦点页开始"]
    Exit -->|"先存着"| Tree["存入四层目标树，可从目标清单页开始"]

    Today --> Run
    Tree --> Run
    
    Run --> Pill["唤起桌面迷你悬浮微条（Mini Focus Pill）\n单步正计时 · 完成 · 卡住了"]
    Run --> Guard{"用户是否开启护航盾？"}

    Guard -->|"是（Opt-in，默认沿用上次选择）"| Watch["Rust 本机前台窗口标题 + 进程名轻采样（每 2 秒）"]
    Watch -->|"累计停留分心窗口/进程超宽限时长"| Pullback["由悬浮微条展开或弹出独立无焦点小窗\n温和拉回卡片"]

    Pullback -->|"顺手点错了，拉我回去"| Pill
    Pullback -->|"其实刚才那步卡住了"| W2["触发 W2 二段式防卡死再拆细"]
    Pullback -->|"先歇 5 分钟（护航暂停 + 步骤计时暂停）"| Cooldown["护航盾静默冷却 5 分钟，计时暂停"]

    Pill -->|"点击「卡住了」"| W2
    W2 -->|"确认替换原步骤（计时流水原子重挂载）"| Pill

    Pill -->|"点击「完成」"| Done["轻盈微成就反馈 + 今日成就时长累加 + 更新透明执行偏好"]
```

### 2.2 W1 低压力破冰拆解状态机

```mermaid
flowchart TD
    Start["用户输入目标或杂事"] --> Scan["内部扫描三槽位（允许缺省推导）\n1. 交付物/完成标准\n2. 现有基础/当前卡点\n3. 时间或精力边界"]
    Scan --> Enough{"信息是否足以推导第一步？"}

    Enough -->|"是（首轮 0 问快车道）"| GenCard["直接生成骨架卡或行动确认卡"]
    Enough -->|"否（且未达轮次上限）"| Ask["提出 1 个分水岭单问\n轻承接 + 问题正文 <= 60 字\n附 2-4 个 <= 15 字选项 + 自由输入"]

    Ask -->|"用户回答"| Scan
    Ask -->|"点击「不用问了，先出草案」"| GenCard
    Ask -->|"点击「切换模式」"| Switch["携带完整上下文升降级切换模式"] --> Scan

    GenCard --> Validate{"确定性硬校验（Zod + 规则质检）\n物理动词前缀 / 5-15 分钟 / 数量边界 / 语气合规"}
    Validate -->|"未通过（首次）"| Retry["附具体错误原因静默修复重试 1 次"] --> Validate
    Validate -->|"通过"| ShowCard["展示行内可编辑确认卡"]
    ShowCard -->|"用户显式确认"| Commit["确认网关原子落库"]
```

**W1 关键业务规则**：
- **四类底层阻力破冰处方**：针对“空白页启动恐惧 / 前置材料缺失 / 体量庞大无从下口 / 情绪抗拒与沟通压力”分别产出**做完即有肉眼可见小成果（Visible Micro-Output）**的第一步（如新建空载体搬运现成块、仅找 1 份必需凭证、极小数量封顶切片、本地脱敏草稿隔离）。
- **轮次与结构边界**：
  - `long_term_goal`：阶段定位 ≤ 3 问（2–5 个阶段）→ 确认骨架并选定主攻阶段 → 细化 ≤ 1 问，产出 2–5 个任务，且仅 1 个首选任务展开 2–5 个最小步骤；
  - `single_task`：严格 ≤ 2 问，产出 1 个任务 + 2–5 个最小步骤；
  - `brain_dump`：1–2 轮内进入显式待办点选态（过滤“没有了/随便”等非事项虚词），选定 1 项后带上下文转入上述模式。
- **步骤可执行标准**：每个 `MicroStep` 必须以具体物理动词开头（禁用抽象动词前缀）。W1 预计耗时：
  - `standard` 模式：**5–15 分钟**；
  - `ultra_light` 模式：**3–15 分钟**（允许生成 3–5 分钟的极低门槛步骤）；
  - W2 降维微步骤：**2–5 分钟**；当 W1 已是 3 分钟步长时，W2 降维策略改为"换具体载体/降认知颗粒度"（如"新建空文档贴 3 个标题占坑"）而非继续减时长。

### 2.3 W2 防卡死二段式再拆细与按需局部展开流程

```mermaid
flowchart TD
    Trigger["触发「太难了 / 再拆细」\n（来源：执行页 / 悬浮微条 / 走神拉回卡）"] --> CheckCount{"检查当前步骤 stuck_count"}

    CheckCount -->|"stuck_count == 0（第 1 次卡住）"| FastSplit["0 问直接调用 AI 降维\n生成 2-3 个 2-5 分钟极低门槛微动作"]
    CheckCount -->|"stuck_count >= 1（同一处第 2+ 次卡住）"| Diag["本地弹出 4 选 1 隐性卡点定位单问\n1. 缺前置资料或工具\n2. 不清楚做到什么标准才算完\n3. 心里抗拒或怕做不好\n4. 这一步本身还是太大\n（附自由补充框）"]
    Diag --> TargetedSplit["携带卡点原因 + 目标背景调用 AI\n生成针对性 2-3 个 2-5 分钟微动作"]

    FastSplit --> SplitCard["弹出轻量「替换确认卡」（支持行内编辑）"]
    TargetedSplit --> SplitCard

    SplitCard -->|"用户确认替换"| Tx["确认网关原子事务落库：\n1. 若原步骤正在运行，先结算当前活跃计时段写入 step_sessions\n2. 新子步骤原位替换原步骤，每个子步骤继承 stuck_count + 1\n3. 原步骤名下所有 step_sessions 计时流水原子重挂载至第 1 个新子步骤\n   （carried_from_split = true），若该子步骤被删除则流水自动切换至首个剩余子步骤\n4. 将 active_timer_state 原子切换指向第 1 个新子步骤并重建单调时钟基准\n5. 可选合并 background_patch 更新目标背景"]
    SplitCard -->|"用户取消或选择「换一件 / 先存着 / 手动改」"| Exit["退出 W2 流程，返回当前步骤或目标清单"]
    Tx --> Resume["无缝进入第 1 个新微步骤，今日已投入时长零丢失"]
```

- **按需局部展开**：当用户在目标树中点击未展开阶段（`Stage.status = unexpanded`）或待拆任务（`Task.status = pending_split`）的「帮我拆解」时，携带 `Goal.background_summary` 与当前进度生成局部确认卡，经用户确认后原地展开。

### 2.4 Windows 桌面短时护航与走神温和拉回时序图

```mermaid
sequenceDiagram
    actor User as 用户
    participant MainUI as 主窗口（React UI，hide 不销毁）
    participant Orch as 调度层（Store / GuardController / TimerService）
    participant Rust as Tauri 2 Rust 外壳
    participant OS as Windows User32 / Kernel32
    participant Pill as 迷你悬浮微条窗口（focus-pill）
    participant Pullback as 拉回卡独立小窗（pullback-card）

    User->>MainUI: 点击「立刻开始」微步骤（并启用护航盾）
    MainUI->>Orch: startStepTimer(stepId) + startGuard()
    Note over Orch: 计时租约由 Orch 持有（单调时钟基准 + SQLite 落盘）
    Orch->>Rust: invoke("show_focus_pill", stepState)
    Rust->>Pill: 展示无边框置顶无焦点微条
    Note over MainUI: 主窗可选 hide() 到托盘（WebView 不销毁，Orch 常驻）
    Orch->>Rust: invoke("start_foreground_watch", { titleKeywords, processNames })

    loop 每 2 秒低开销轮询（running 且护航开启时执行分心采样 + 空闲检测）
        Rust->>OS: GetForegroundWindow() -> GetWindowText() + QueryFullProcessImageNameW()
        OS-->>Rust: 返回窗口标题 + 进程名
        Rust->>Rust: 内存中用关键词匹配标题或精确匹配进程名\n5 分钟滑动窗口内累计停留秒数（连续工作 ≥ 15 秒重置）
        alt 空闲超 3 分钟（无输入）
            Rust-->>Orch: emit("guard:idle_detected")
            Note over Orch,Rust: 自动暂停计时进入"等待恢复"态；停止分心窗口采样，\n但保留低频键鼠输入检测，检测到重新输入即弹窗询问是否继续
        end
    end

    alt 分心累计达宽限阈值（如 5 分钟内累计 45 秒）
        Rust->>Rust: 记住最后一个有效非分心非自身窗口句柄
        Rust-->>Orch: emit("guard:distraction_detected", { matchedKeyword, distractionDurationSec })
        Orch->>Orch: 仅回溯扣除本次分心实际时长（如 50 秒），不扣中间工作时段
        Orch->>Rust: invoke("show_pullback_card", { currentStep, matchedKeyword })
        Rust->>Pullback: 弹出独立无焦点拉回卡小窗（W2 确认卡也在此窗口内）

        alt 选项 A：拉我回去
            User->>Pullback: 点击「拉我回去」
            Pullback->>Rust: invoke("restore_work_window")
            Rust->>OS: SetForegroundWindow(lastWorkWindow)（校验句柄有效性）
            Rust-->>Orch: emit("guard:restored")
            Orch->>Orch: 恢复计时，重置分心计数器
            Rust->>Pullback: 关闭拉回卡小窗
        else 选项 B：其实刚才那步卡住了
            User->>Pullback: 点击「其实刚才那步卡住了」
            Pullback->>Orch: triggerW2Split(currentStepId, source="pullback")
            Orch-->>Pullback: 在同一小窗内弹出 W2 确认卡（支持卡片裂变动效）
            Note over Pullback: 确认后自动 show() + set_focus() 唤起主窗
        else 选项 C：先歇 5 分钟
            User->>Pullback: 点击「先歇 5 分钟」
            Pullback->>Orch: snoozeGuard(300) + pauseStepTimer()
            Orch->>Orch: 护航盾休眠 5 分钟，步骤计时暂停
            Note over Orch: 5 分钟到期后弹轻提示"休息结束，准备好了吗？"，点击才恢复
            Rust->>Pullback: 关闭拉回卡小窗
        else 选项 D：本次放行（临时白名单）
            User->>Pullback: 点击「本次放行」
            Pullback->>Orch: whitelistCurrentKeyword(matchedKeyword, currentStepId)
            Note over Orch: 按本次命中的关键词临时放行（如 "bilibili"），仅当前步骤生效
            Orch->>Orch: 记录误报事件用于统计
            Rust->>Pullback: 关闭拉回卡小窗
        end
    else 空闲超 3 分钟
        Note over Orch: idle 事件已在上方 loop 中处理（自动暂停计时，待输入后询问）
    end
```

---

## 三、核心功能模块与界面交互设计

### 3.1 信息架构与页面设计

| 视图 / 窗口 | 定位与职责 | 核心元素 |
| --- | --- | --- |
| **主窗口 — 今日焦点（默认首屏）** | 降低打开软件的认知负担，直达行动 | 醒目的「帮我起个头 / 拆一件事」入口、今日焦点池（建议聚焦 1–3 件核心任务）、单步执行卡片、底部今日微成就进度条（累计专注时长与完成微步骤数） |
| **主窗口 — 目标清单（二级视图）** | 承载中长期结构与手动自治 | 四层目标树（Goal → Stage → Task → MicroStep）及独立任务组「日常零散」；支持行内编辑标题/背景摘要、手动增删步骤、父项级联删除二次确认、未拆节点按需展开 |
| **主窗口 — 设置与护航中心** | 透明控制 AI、隐私、护航与偏好 | DeepSeek API Key 配置（使用 Windows 凭据管理器加密存储）、联网披露状态与一键撤回、护航盾开关/宽限时长（15/30/45/60s）/分心窗口标题关键词与进程名管理（提供默认名单，支持从当前运行程序选择）、透明执行偏好记忆管理、最近 50 条 AI 调试日志查看与导出、数据导出/导入（JSON 格式） |
| **次窗口 — 迷你悬浮微条（`focus-pill`）** | 执行期间的低打扰锚点 | 仅在某步骤 `running` 时出现，完成或暂停即收起；无边框圆角毛玻璃风格、置顶且不抢键盘焦点（`WS_EX_NOACTIVATE`，仅支持纯按钮点击）、支持拖拽贴边；显示当前步骤标题 + 正计时 + `完成` / `卡住了` / `展开主窗` |
| **次窗口 — 拉回卡独立小窗（`pullback-card`）** | 走神拉回与 W2 确认承载 | 检测到走神时弹出，无边框置顶无焦点小窗；显示拉回卡 4 选项（拉我回去 / 其实刚才那步卡住了 / 先歇 5 分钟 / 本次放行）；选择"卡住了"后在同一窗口内弹出 W2 确认卡（支持卡片裂变动效），确认后自动唤起主窗 |
| **系统托盘（Tray）** | 轻量后台驻留 | 托盘图标提示当前状态（空闲 / 专注中），右键支持显示主窗、切换悬浮微条、暂停护航、退出应用（二次确认，真退出才销毁 WebView） |

### 3.2 极轻透明执行偏好记忆（Execution Memory）

在本地存储完全透明、用户随时可见/可改/可一键清空的 3 项结构化执行偏好，并在每次调用 W1/W2 时以极短结构化上下文注入 Prompt：

1. **起步微步长偏好**：`ultra_light`（3–5 分钟极低门槛）或 `standard`（5–15 分钟标准）。
2. **历史阻力与走神分布摘要**：基于用户真实点击「卡住了」与「走神拉回 → 卡住了」的本地计数统计，识别用户高频阻力类型（如空白页恐惧、缺资料、体量大、情绪抗拒）。
3. **用户显式习惯备注**：支持用户维护 1–3 条极简习惯（每条 ≤ 50 字，如“写长文档时先让我复制 3 个小标题占坑”）。

### 3.3 核心情绪时刻动效设计

引入 `motion`（弹簧物理动效 + `layoutId` 共享元素过渡），优先使用 GPU 合成属性（`transform`、`opacity`），重点雕琢 4 个关键交互瞬间：

1. **破冰卡片浮现与确认收束**：问答卡片与确认卡采用柔和弹簧曲线入场，点击确认落库后平滑收束至「今日焦点」。
2. **「卡住了 → 再拆细」卡片裂变**：利用 `layoutId` 将原步骤卡片丝滑分裂为 2–3 张更轻盈的 2–5 分钟微步骤卡片，直观传递”难度瞬间变小”的减压体感。**注：裂变动效在拉回卡独立小窗内生效**（主窗 hide 时不可见），确认后自动唤起主窗并传递结果。
3. **主窗 ↔ 悬浮微条与拉回卡片切换**：执行开始时悬浮微条轻盈滑出、悬停微展开快捷按钮；走神拉回卡以非侵入弹簧动效从桌面角落浮现。
4. **单步完成微成就反馈**：柔和的弹性勾选动画配合底部今日专注时长数字平滑滚动累加。

**动效掩盖 AI 等待**：「卡片裂变」动效在 AI 请求期间持续播放加载态，提升 W2 再拆细等待期间的流畅感知。

---

## 四、系统架构与工程设计

### 4.1 总体分层架构图

架构核心策略为 **「极薄 Rust 外壳（Tauri 2）+ 全 TypeScript 核心 + 双轨适配器」**，严格执行单向依赖，确保业务逻辑可脱离桌面壳在浏览器开发态与单元测试中独立运行，并完整保留未来向其他平台迁移时的业务内核复用能力。

```mermaid
flowchart TB
    subgraph RustShell["Tauri 2 极薄 Rust 外壳 (src-tauri/)"]
        Tray["窗口与系统托盘管理\n(main + focus-pill + pullback-card)"]
        HttpPlugin["tauri-plugin-http\n(桌面端直连 DeepSeek，访问范围限制在 DeepSeek 域名)"]
        NotifyPlugin["tauri-plugin-notification\n(系统兜底通知)"]
        FgWatch["foreground_watch.rs\n(Win32 用户态前台窗口标题 + 进程名采样)"]
        MonoClock["monotonic_clock.rs\n(提供单调时钟基准 Instant::now())"]
    end

    subgraph UILayer["表现层 (src/ui/)"]
        Views["React 19 + Tailwind CSS v4 + motion\n今日焦点 / 目标树 / W1&W2 确认卡 / 悬浮微条 / 拉回卡"]
    end

    subgraph OrchLayer["调度与状态层 (src/orchestrator/)"]
        Store["Zustand 全局状态 (useFocusStore)"]
        Gateways["确认网关 (W1 / W2 原子落库与重挂载事务)"]
        Timer["正计时服务 (单调时钟 + 跨自然日拆分 + 多窗租约)"]
        GuardCtrl["护航盾控制器 (distractionGuardController)"]
    end

    subgraph WorkflowLayer["纯 TS 工作流内核 (src/workflows/) — 零 UI / 零宿主依赖"]
        SM["W1 破冰状态机 & W2 再拆细/局部展开状态机"]
        Prompts["人设、4 类阻力处方、抽象动词黑名单"]
        SchemaVal["Zod 帧契约 + 确定性硬质检器 (frameValidator)"]
        LLMClient["DeepSeek 客户端 (实时联网披露守卫 + 1 次静默修复)"]
    end

    subgraph AdapterLayer["双轨适配层 (src/adapters/)"]
        StorageAdp["StorageAdapter\n(SqliteStorageAdapter / BrowserStorageAdapter 预留浏览器开发态)"]
        HttpAdp["HttpAdapter\n(TauriHttpAdapter / ViteProxyHttpAdapter)"]
        DesktopAdp["DesktopBridge\n(TauriDesktopBridge / BrowserMockBridge)"]
    end

    subgraph DomainLayer["领域层 (src/domain/)"]
        Entities["四层实体模型 / 状态枚举 / 执行偏好 / 本地时间工具"]
    end

    Views --> OrchLayer
    OrchLayer --> WorkflowLayer
    OrchLayer --> AdapterLayer
    WorkflowLayer --> DomainLayer
    WorkflowLayer --> HttpAdp
    AdapterLayer --> DomainLayer
    DesktopAdp <--> Tray
    DesktopAdp <--> FgWatch
    DesktopAdp <--> NotifyPlugin
    HttpAdp <--> HttpPlugin
```

### 4.2 强架构边界约束

1. **`src/workflows/` 纯洁性**：严禁引入任何 `react`、`zustand`、`src/ui/`、`src/orchestrator/` 或 `@tauri-apps/*` 依赖，全部核心拆解逻辑、Prompt 拼装与硬质检器均可由 Vitest 纯逻辑驱动评测。
2. **`src/ui/` 禁止越权**：UI 组件严禁直接读写底层存储、直接发起 HTTP 请求或直接调用 Tauri `invoke`，所有状态读写、AI 推进与桌面能力调用必须经由 `src/orchestrator/` 统一调度。
3. **跨平台双轨开发态**：通过 `src/adapters/runtime.ts` 自动识别 Tauri 原生容器与浏览器环境；浏览器态下由 `ViteProxyHttpAdapter` 与 `BrowserMockBridge` 无缝接管，支持前端热更新与全量自动化测试。

### 4.3 核心领域数据模型（ER 图与 SQLite 表结构）

严格控制四层数据模型与极简状态枚举，避免实体膨胀：

```mermaid
erDiagram
    GOAL ||--o{ STAGE : "contains"
    STAGE ||--o{ TASK : "contains"
    GOAL ||--o{ TASK : "optional direct link"
    TASK ||--o{ MICRO_STEP : "breaks into"
    TASK ||--o{ SCHEDULE_BLOCK : "scheduled in"
    MICRO_STEP ||--o{ STEP_SESSION : "records time"

    GOAL {
        string id PK
        string title
        string background_summary "max 300 chars"
        enum status "active | completed | paused"
        int created_at
    }
    STAGE {
        string id PK
        string goal_id FK
        string title
        int sort_order
        enum status "unexpanded | active | completed"
    }
    TASK {
        string id PK
        string goal_id FK "nullable for single_task"
        string stage_id FK "nullable for single_task"
        string title
        string background_summary
        enum status "pending_split | active | completed"
        boolean is_today_focus "今日焦点标记"
    }
    MICRO_STEP {
        string id PK
        string task_id FK
        string title
        int est_minutes "W1: 5-15(standard) / 3-15(ultra_light) / W2: 2-5"
        int stuck_count "0 -> 1 -> 2 -> ..."
        enum status "todo | running | paused | completed"
        int sort_order
        boolean is_deleted "软删除标记"
    }
    SCHEDULE_BLOCK {
        string id PK
        string task_id FK
        string local_date "YYYY-MM-DD"
        int sort_order
    }
    STEP_SESSION {
        string id PK
        string micro_step_id FK "允许指向已软删除的 micro_step"
        string local_date "YYYY-MM-DD"
        int started_at
        int ended_at
        int duration_sec
        boolean carried_from_split
        boolean deducted_for_distraction "走神回溯扣时标记"
    }
    ACTIVE_TIMER_STATE {
        string id PK "singleton: 'current'"
        string micro_step_id FK
        int started_at_mono "当前运行段单调时钟基准（毫秒）"
        int started_at_wall "当前运行段墙钟时间戳"
        int accumulated_sec "定期持久化累计有效秒数检查点（每 15 秒）"
        int last_checkpoint_wall "最近检查点墙钟时间戳"
        boolean guard_enabled
    }
```

**SQLite 标准多表结构**：
- **业务实体表**（6 张）：`goals` / `stages` / `tasks` / `micro_steps` / `schedule_blocks` / `step_sessions`，每次更新强制校验完整祖先链存在性。**清空业务数据流程**：先停止当前计时与护航盾，并在同一事务内先清空 `active_timer_state`，再按外键顺序清理这 6 张业务表（保留设置、偏好与调试日志），防止外键约束冲突或悬空计时。
- **活跃计时恢复表**（1 张）：`active_timer_state`（单行），通过定期检查点防强杀/断电丢计时。
- **设置与偏好表**（2 张）：`settings`（DeepSeek API Key 引用 / 联网披露状态 / 护航盾配置）、`execution_preferences`（起步微步长偏好 / 阻力走神统计 / 用户显式习惯）。
- **调试日志表**（1 张）：`debug_logs`（最近 50 条 AI 工作流调试日志）。

**关键字段说明**：
- `TASK.is_today_focus`：标记是否为今日焦点池（1–3 件核心事），与普通 `schedule_blocks` 区分。
- `MICRO_STEP.is_deleted`：软删除标记，防止 `step_sessions` 外键失效。当任务下所有子步骤都被删光时，已投入时长仍保留在 `step_sessions` 中（`micro_step_id` 指向已软删除记录），确保今日成就时长不倒扣。
- `STEP_SESSION.deducted_for_distraction`：标记该段是否因走神被回溯扣除，今日成就条统计时排除。
- `ACTIVE_TIMER_STATE`：记录当前活跃步骤的单调时钟基准（`started_at_mono`）、墙钟时间戳（`started_at_wall`）及每 15 秒刷盘一次的有效计时检查点（`accumulated_sec` / `last_checkpoint_wall`）；跨重启仅恢复至最后检查点，避免单调时钟失效或误算关机时长。

**数据导出与导入**：提供完整 JSON 格式导出（包含所有实体、执行偏好、护航盾配置），**不含 API Key**，明确标注"导入后需重新配置 Key 并确认联网披露"。

### 4.4 并发一致性与计时账本保护

- **单调时钟保护**：运行中的单步正计时结合单调时钟增量计算（Rust 侧提供 `Instant::now()` 基准，TS 侧 `TimerService` 消费），即使系统墙钟发生回拨，展示秒数与结算时长也不倒退或出现负数。
- **跨午夜自然日拆分**：跨 00:00 的单次连续计时在结算时自动按本机自然日拆分为两条 `step_sessions`，确保「今日成就条」统计准确。
- **走神期间计时归属**：
  - **分心累计规则**：5 分钟滑动时间窗内累计停留分心窗口/进程达宽限阈值（如 45 秒）触发拉回卡；连续回到工作窗口 ≥ 15 秒即重置计数器。
  - **回溯扣时粒度**：检测到走神时，仅回溯扣除本次触发对应的实际分心时长（如本次停留了 50 秒），该段时长标记 `deducted_for_distraction = true`，今日成就条统计时排除，不扣中间的正常工作时段。
  - **空闲超时**：超过 3 分钟无用户输入视为离开，自动暂停计时并进入"等待恢复"态；等待恢复期间停止分心窗口采样，但保留低频键鼠输入检测，检测到重新输入后弹轻提示"继续吗？"，用户点击才恢复计时与护航采样。
  - **休息到期**：选择"先歇 5 分钟"后，计时暂停，5 分钟到期后弹轻提示"休息结束，准备好了吗？"，用户点击才恢复计时。
- **主窗 hide 不销毁与计时租约**：主窗口点击关闭仅执行 `hide()` 到托盘，WebView 不销毁，TS 调度层（`Store` / `TimerService` / `GuardController`）常驻，计时租约由 `Orch` 持有；悬浮微条与拉回卡为纯薄视图，仅通过 Tauri 事件收发状态和指令。托盘右键菜单"退出"需二次确认，真退出才销毁 WebView。
- **断电恢复**：运行期间每 15 秒将单调时钟计算出的累计有效秒数持久化至 `active_timer_state.accumulated_sec` 检查点；应用崩溃或断电重启后，通过 `last_checkpoint_wall` 比对距今时间差——若已跨自然日或超过恢复窗口（如 4 小时），直接将 `accumulated_sec` 自动结算入账并清空活跃态；否则从最后检查点恢复进入"等待继续"态（不复用失效单调时钟、不误算关机时长），用户确认继续后重建单调时钟基准并续跑。
- **确认落库幂等性**：确认网关完成原子写入后即刻锁定草案为 `committed` 状态，防止界面刷新异常导致用户重复点击保存多份计划。

### 4.5 AI 工作流可靠性与安全守卫

1. **联网前实时披露守卫**：DeepSeek 客户端每次外发请求前（包括静默修复重试）实时从持久化存储读取最新披露状态；未同意或中途撤回时立即中断并保证 0 次外发 HTTP 请求，且完整保留用户当前已输入的文本或已选卡点。
2. **强类型帧契约与 1 次静默修复**：统一定义 `question`、`skeleton_card`、`action_card`、`split_card` 四类 Zod 帧结构；模型输出经 JSON 解析 → Zod 校验 → 业务规则硬质检（字数上限、选项上限、并列复合问检测、抽象动词前缀拦截、时长范围拦截、违规隐私承诺与说教拦截），未通过时附带具体错误摘要自动静默修复重试最多 1 次。
3. **Windows 前台采样安全边界与隐私保护**：
   - 使用普通交互用户权限运行，不申请管理员提权，不安装系统服务或内核驱动；
   - 通过 `GetForegroundWindow` → `GetWindowText`（读取标题）+ `GetWindowThreadProcessId` → `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)` → `QueryFullProcessImageNameW`（读取进程名）采样前台窗口信息；
   - **隐私保护规则**：
     - 窗口标题仅在内存中用预定义关键词匹配（如 "bilibili", "抖音", "Steam"），**不记录完整标题、不落盘、不上传**；
     - 进程名精确匹配黑名单（如 `douyin.exe`, `WeChat.exe`）；
     - 对于提权或受保护进程无法打开句柄时安全忽略为 `unknown`，不报错不中断执行；
   - **分心检测与放行粒度**：
     - 5 分钟滑动窗口内累计停留分心窗口/进程达宽限阈值（如 45 秒）触发拉回卡；连续回到工作窗口 ≥ 15 秒重置计数器；
     - 超过 3 分钟无输入视为离开，自动暂停计时不弹卡；等待恢复期间停止分心窗口采样但保留低频键鼠输入检测，用户恢复操作后弹出轻提示询问是否继续；
     - 临时放行按**本次命中的标题关键词**粒度（如放行 `bilibili` 而不是 `msedge.exe`），仅对当前步骤生效；
     - 设置页"从当前运行程序选择"明确区分「分心进程」（如 `douyin.exe`）与「分心网页关键词」（如 `bilibili`），防止误将浏览器本体加入黑名单；
   - **拉回工作窗口**：在进入分心应用前记住最后一个有效非分心非自身窗口句柄（校验句柄有效性 + 非 FocusOS 窗口），尝试通过 `SetForegroundWindow` 切回（受系统前台锁限制，可能仅闪任务栏）；
   - **全屏独占游戏处理**：拉回卡可能被遮挡，使用系统通知兜底。
4. **API Key 安全存储与导出边界**：
   - **桌面端**：抽象 `SecretStore` 接口，实现 `WindowsCredentialStore`（使用 Windows 凭据管理器加密存储 DeepSeek API Key）；
   - **浏览器开发态**：实现 `BrowserPlaintextStore`（localStorage 明文存储），UI 明确标注"开发模式，无加密"，严禁显示"加密存储"字样；
   - **数据导出安全**：JSON 导出**不含 API Key**，明确标注"导出不含 API Key 与凭据，导入后需重新配置 Key 并确认联网披露"；
   - **HTTP 访问限制**：`tauri-plugin-http` 访问范围限制在 DeepSeek 域名（如 `https://api.deepseek.com`）。

### 4.6 技术栈选型总览

| 层次 | 选型 | 职责说明 |
| --- | --- | --- |
| **桌面外壳** | Tauri 2（Rust + Edge WebView2） | 双窗口管理（含 `WS_EX_NOACTIVATE` 无焦点悬浮窗）、系统托盘、Windows 前台窗口标题 + 进程名采样、`tauri-plugin-http`（限 DeepSeek 域名）、`tauri-plugin-notification`、Windows 凭据管理器集成、NSIS/MSI 打包与代码签名 |
| **前端框架** | React 19 + TypeScript + Vite | 声明式界面与严格类型约束 |
| **样式与动效** | Tailwind CSS v4 + `motion` + Lucide Icons | 低压力柔和主题系统与 GPU 加速弹簧物理动效 |
| **状态与校验** | Zustand + Zod | 轻量全局调度与 AI 帧结构运行时强校验 |
| **持久化** | SQLite（通过 `rusqlite` / `tauri-plugin-sql`） | 本地三表隔离（entities / settings / debug_logs），支持完整 JSON 导出导入 |
| **模型接入** | DeepSeek API（`deepseek-chat`，JSON 模式） | 用户自配 Key 直连，支持后续扩展经济档路由 |
| **测试体系** | Vitest + Testing Library | 覆盖工作流状态机、硬质检器、确认网关、计时与护航状态机单测 |

---

## 五、分阶段实施里程碑与验证指标

### 5.1 实施里程碑

| 里程碑 | 核心交付内容 | 验收判据 |
| --- | --- | --- |
| **M0：桌面底座与技术验证** | 配置本机 Rust（MSVC）与 VS C++ Build Tools 环境；初始化 `src-tauri/` 工程与基础窗口/托盘配置；**技术验证三项**：① 无焦点悬浮窗（`WS_EX_NOACTIVATE`）仅支持纯按钮点击（不抢焦点），文本输入由主窗承载；② `SetForegroundWindow` 切回工作窗口可行性；③ 代码签名流程调研（放到公开发布前，M4 内测提供 SmartScreen 放行指引） | 成功启动 FocusOS Windows 原生窗口，浏览器开发态与单元测试链路全绿，三项技术验证完成 |
| **M1：破冰闭环与 SQLite 存储** | 接通 `SqliteStorageAdapter`（标准多表结构）与 `TauriHttpAdapter` 实现桌面端直连 DeepSeek；完成「今日焦点 + 帮我起个头」首屏、W1（眼前一件事 + 脑子很乱两种模式）与 W2 全链路；实现「卡片裂变」核心动效与等待期过渡态；配置系统托盘常驻（主窗 hide 不销毁）；`SecretStoreAdapter` 抽象接口，M1 桌面端先用明文存储跑通链路 | 独立桌面端完整跑通破冰拆解 → 确认落库 → 卡片裂变再拆细 → 正计时与今日微成就；**可控指标**：本地开销 ≤ 300ms、W2 首轮通过率 ≥ 95%；外部 API P90 耗时单独标注（不作硬验收） |
| **M2：悬浮微条与护航拉回联动** | 交付无边框置顶无焦点 `focus-pill` 悬浮微条（仅纯按钮点击）+ 拉回卡独立小窗（`pullback-card`，承载 W2 确认卡与裂变动效）；实现 Rust 前台窗口标题关键词 + 进程名采样、5 分钟滑动窗口累计停留规则、空闲超时暂停、走神回溯扣时、拉回卡 4 选项（含"本次放行"误报采集）；接入 `WindowsCredentialStore` 加密存储 API Key；添加数据导出导入（不含 Key）与首次启动引导（提供统一限额测试 Key 或 3 个演示目标） | 开启护航盾切去预设分心软件超宽限期后拉回卡平滑弹出（走神时段不计入今日成就）；点击「卡住了」在小窗内裂变确认后自动唤起主窗；关闭主窗 hide 到托盘，计时租约不丢失 |
| **M3：长期大目标与执行偏好记忆** | 补齐 W1「长期大目标」模式（阶段定位 + 骨架确认 + 细化）；补齐其余三处动效（破冰卡片浮现、主窗悬浮微条切换、单步完成反馈）；落地 3 项透明执行偏好记忆并注入 W1/W2 Prompt | W1 三种模式完整可用，动效流畅，执行偏好实时生效 |
| **M4：打包与内测发版** | 构建 Windows 安装包（NSIS `.exe` / `.msi`），记录 SmartScreen 放行指引；启动小范围实测 | 生成可直接安装运行的 Windows 安装包，交付 10–20 名目标用户连续 14 天实测（提供统一测试 Key 或演示模式） |

**分阶段实施说明**：
- M1 先完成「眼前一件事」与「脑子很乱」，M3 再补齐「长期大目标」；M1 优先实现「卡片裂变」动效，M3 补齐其余三处。
- M1 凭据管理器抽象为 `SecretStoreAdapter`，桌面端先用明文存储跑通链路，M2 再接入 `WindowsCredentialStore`；浏览器开发态使用 `BrowserPlaintextStore`。
- M4 内测冷启动门槛：提供统一限额测试 Key（10–20 人共享额度）或内置 3 个演示目标（无需 Key 可浏览、可手动编辑、可计时），避免首日流失。

### 5.2 小范围验证核心观测指标

**数据收集方式**：用户在设置页自愿开启「匿名统计导出」，本地生成 JSON 文件手动发送。

**关键指标与判定阈值**：
1. **破冰启动转化率**：触发「帮我起个头」或拆解后，用户在 5 分钟内实际点击「开始执行」的比例。**目标 ≥ 60%**。
2. **护航联动有效性**：开始步骤时主动开启护航盾的比例（**目标 ≥ 50%**）；拉回卡弹出后选择「拉我回去」或「再拆细」的比例（**目标 ≥ 70%**，对比直接关闭）。
3. **再拆细后完成率**（核心假设验证）：拉回卡选择「再拆细」后，接下来完成第一个新微步骤的比例。**目标 ≥ 50%**。
4. **误报率**：用户判断「这次不该弹拉回卡」的比例（通过拉回卡反馈收集）。**目标 ≤ 20%**。
5. **7–14 天自然留存**：无人工提醒情况下，用户在第 7 天与第 14 天仍主动打开 FocusOS 起步的比例。**目标第 7 天 ≥ 40%，第 14 天 ≥ 25%**。

### 5.3 本版本不做的事项（明确边界）

- 不做硬拦截或强制关闭分心应用
- 不做浏览器扩展（v0.1 仅支持窗口标题关键词匹配）
- 不做云同步或多设备协同
- 不提供离线 AI 拆解模板
- 不做 macOS / Linux 版本（v0.1 仅 Windows）
- 不做团队协作或分享功能
