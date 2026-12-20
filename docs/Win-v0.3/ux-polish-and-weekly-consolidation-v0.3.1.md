# FocusOS Desktop v0.3.1 — 设置页减负、画像与记忆融合（含 7 天自动整理）与引导细节打磨契约

> **状态**：设计定稿（基于用户实机体验反馈与方案 B + 7 天自动整理拍板落盘，作为本轮前后端分工开发与终审契约）。

---

## 1. 执行偏好：3 档单步节奏预设 + 自定义区间，移除冗余习惯备注 UI

### 1.1 数据结构与向后兼容（`src/domain/entities.ts`）
保留 `ExecutionPreferences` 既有字段 `step_mode`、`resistance`、`habits`（零破坏旧库/旧备份），新增可选字段：

```ts
export type StepPreset = 'light' | 'pomodoro' | 'deep' | 'custom'

export interface ExecutionPreferences {
  step_mode: 'standard' | 'ultra_light'
  step_preset?: StepPreset
  step_min_min?: number     // 2..=60，仅 custom 时生效，且 <= step_max_min
  step_max_min?: number     // 2..=60，仅 custom 时生效
  resistance: Record<string, number>
  habits: string[]          // 向后保留用于读取旧数据，前端不再展示独立“个人习惯备注”输入栏
}
```

- **统一解析函数 `resolveStepBounds(prefs)`（供 Prompt、校验器 `frameValidator.ts`、确认网关 `confirmGateways.ts` 与 UI 共用）**：
  - `'light'`（轻松小步，兼容旧 `step_mode === 'ultra_light'`）：建议 `5–15` 分钟，硬边界 `min = 2, max = 15, firstMax = 5`；
  - `'pomodoro'`（番茄专注，默认）：建议 `15–30` 分钟，硬边界 `min = 2, max = 30, firstMax = 10`；
  - `'deep'`（深度沉浸）：建议 `30–50` 分钟，硬边界 `min = 2, max = 50, firstMax = 15`；
  - `'custom'`（自定义 `cMin..=cMax`，经 `2 <= cMin <= cMax <= 60` 钳制）：建议 `cMin–cMax` 分钟，硬边界 `min = 2`（允许首步轻起步 `2..=Math.min(cMax, 15)`）、非首步 `cMin..=cMax`（但当用户自定义 `cMin > 15` 时首步仍允许 `2..=cMax` 轻起步防破冰动作被误杀）；
  - 切换 `step_preset` 时同步维护 `step_mode`（`light` 或 `max <= 15` 时为 `'ultra_light'`，其余为 `'standard'`），兼容所有历史单测与未显式传 `step_preset` 的调用点（当未传 `prefs` 或旧单测只传 `mode === 'standard'` 时，`validateFrame` 保持原有 `2–60` 硬上限零回归，仅在显式提供 `stepBounds` 时收紧至所选档位上限！）。
- **旧 `habits` 平滑处理**：前端不再渲染独立的「个人习惯备注」输入框；若旧用户曾填写过 `habits`，可在「我的画像」里以温和提示展示并支持一键并入「近期重点一句话」或清除。

---

## 2. 合并「我的画像与记忆」+ 对话顺手提议 + 每 7 天自动/手动整理 + 单条删前确认

### 2.1 数据模型与幂等迁移（SQLite + Browser + Backup）
- **`UserProfile`（`src/domain/entities.ts`）**：
  - `common_blockers` 上限由 `5` 放宽至 **`6`** 项（每项 ≤ `24` 字），支持预设标签 + 用户自定义输入；
  - 新增可选字段（SQLite `user_profile` 幂等迁移 4 列，旧库/旧备份自动回填默认值）：
    - `auto_consolidate_weekly?: boolean`（默认 `true`）；
    - `last_consolidated_at?: number | null`（最近一次确认/忽略整理时间戳，默认 `null`）；
    - `last_consolidate_attempt_at?: number | null`（最近一次自动尝试整理时间戳，用于 24 小时失败冷却防循环烧额度，默认 `null`）；
    - `pending_consolidation?: ProfileConsolidationProposal | null`（SQLite 存 JSON 文本列 `pending_consolidation_json`，经凭据校验与路径脱敏，备份导出**不包含**临时待审提案）。

```ts
export interface ProfilePatch {
  role_stage?: string
  peak_periods?: string[]
  common_blockers?: string[]
  current_focus_note?: string
  coach_tone?: CoachTone
}

export interface MemoryMergeOp {
  remove_ids: string[]          // 被合并或已过时的旧记忆 ID（提交时仅删除确实存在的 ID）
  upsert: MemoryNote[]          // 合并/提炼后的新记忆条目（最多 10 条）
}

export interface ProfileConsolidationProposal {
  id: string
  source: 'dialogue_hint' | 'weekly_auto' | 'manual'
  summary: string               // ≤140字人话说明本次整理发现了哪些变化
  profile_patch?: ProfilePatch  // 仅包含建议变动的画像字段
  memory_ops?: MemoryMergeOp    // 仅 weekly_auto / manual 使用
  created_at: number
}
```

### 2.2 两条画像与记忆演进路径（绝不静默改写，必须用户确认应用）
1. **路径 A · 对话顺手提议更新（零额外 API 调用）**：
   - 在 `coach_turn`、`action_card`、`skeleton_card`、`replan_skeleton_card`、`replan_task_card`、`thought_reply` 的 Schema 中新增可选轻量字段 `profile_suggestion?: { reason: string (≤80字), patch: ProfilePatch }`；
   - Prompt 约束：仅当用户本轮明确透露长期身份、作息、常见卡点或阶段重点发生变化时才附带，普通单次任务绝不滥用；
   - Store 收到后暂存为轻量提示 `dialogueProfileHint`（不阻塞主流程），前端在对应卡片/回复底部展示轻巧的一行条「顺便更新我的画像？」（说明变化 + `更新` / `忽略`），点击 `更新` 合并写入 `user_profile`。
2. **路径 B · 每 7 天自动整理 + 随时手动「整理画像与记忆」**：
   - 新增工作流类型 `workflow: 'CONSOLIDATE'` 与帧 Schema `consolidation_card`（`type: 'consolidation_card'`, `summary`, `has_changes: boolean`, `profile_patch?`, `memory_ops?`），纯单轮结构化输出（不开放外部文件读取工具，仅由程序直注脱敏后的当前 `user_profile`、现有 `ai_memories`（含 `id`）、活跃长期目标摘要、近期已完成任务/步骤标题摘要以及本地资料库名称+用途备注索引）；
   - **每 7 天自动整理触发条件（Store `init()` 就绪后延时空闲触发，在 `enqueue()` 串行队列之外执行，绝不阻塞主窗或计时）**：
     - `user_profile.auto_consolidate_weekly !== false`
     - `hasKey && disclosure_accepted && !revoked`
     - 非计时态（`!active_timer_state`）、非规划/重评忙碌态、无待审 `pending_consolidation`
     - 基准时间 `anchor = last_consolidated_at ?? user_profile.completed_at ?? earliestMemoryAt ?? earliestGoalAt` 距今已满 **7 天（`>= 7 * 86400_000`）**，且距 `last_consolidate_attempt_at` 已满 **24 小时**（防止断网/报错时反复重试）
     - 存在实质素材（`ai_memories.length >= 2` 或近 7 天内有新记忆 / 新完成步骤 / 新资料库条目）
     - 若模型判定 `has_changes === false`（画像与记忆依然准确无需调整），仅静默更新 `last_consolidated_at = now` 不打扰用户；若 `has_changes === true`，将脱敏并经凭据校验的 `ProfileConsolidationProposal` 持久化写入 `user_profile.pending_consolidation`，前端在设置按钮与「我的画像与记忆」顶部亮起温和轻提示；
   - **手动触发**：点击「我的画像与记忆」右上角「立即整理」调用 `consolidateProfileAndMemories('manual')`（即时展示加载态与结果，若无变动则温和提示「你的画像与记忆已经很清晰，暂时无需调整」并更新 `last_consolidated_at`）；
   - **确认应用与忽略（原位原子落盘）**：
     - Store 提供 `applyConsolidation(selection: { applyProfile: boolean; applyMemories: boolean; editedPatch?: ProfilePatch })`：同一队列事务内按用户勾选更新 `user_profile`、删除 `remove_ids`、写入 `upsert`（均经凭据校验）、清空 `pending_consolidation` 并记录 `last_consolidated_at = now`；
     - 提供 `dismissConsolidation()`：清空 `pending_consolidation` 并更新 `last_consolidated_at = now`（避免立刻再次自动触发）。

### 2.3 单条 AI 记忆删除二次确认
- `ExecutionPrefs.tsx` 中每条 `MemoryItemCard` 点击删除图标不再立即删除，而是原地切换为紧凑确认条（「确认删除 / 取消」），防止误触丢失珍贵记忆。

---

## 3. 新手引导第 5 步与画像编辑：「平时最容易卡在哪」支持自定义输入 + 排版优化
- `ProfileEditorFields`（`ExecutionPrefs.tsx`，供 `OnboardingTour.tsx` 第 5 步与设置页共用）：
  - 在「平时最容易卡在哪」5 个预设标签下方增加轻巧自定义输入框（`placeholder="也可以自己写，回车添加（最多 24 字）"` + `+ 添加` 按钮），回车或点击即生成同款标签胶囊并可点击移除（总上限 6 项，自动去重、过滤敏感凭据）；
- `OnboardingTour.tsx`：优化第 5 步中部滚动区底部留白与紧凑度，确保「偏好的陪伴风格」三张选项卡片在 760×560 窗口下完整舒适可见、不被底栏生硬裁切。

---

## 4. AI 服务设置减负：填 Key 即用 + 轻开关 + 一句话极简披露
- **后端行为（`useFocusStore.ts`）**：
  - `saveKey(key)` 在保存非空 Key 成功后，自动同步将 `settings.disclosure_accepted` 置为 `true`（且 `revoked = false`），用户无需额外点击一次“同意并开启 AI 联网”；
  - 保留 `consent(value)` 供「AI 联网」轻开关随时手动关闭/开启，关闭后严格保证 `0` 次新增外发（AC-08 零回归）；导入备份仍强制清 Key 且重置 `disclosure_accepted = false`。
- **前端展现（`src/ui/main.tsx`）**：
  - 移除 150 字长篇免责声明与独立的“同意并开启 AI 联网”大按钮；
  - 改为**极简单行说明**：「仅在你主动使用 AI 时，向 DeepSeek 发送所需上下文与所选资料节选」+ 可展开的 `了解详情` 轻链接（展开才展示图片压缩、资料库节选与本地历史可删说明）；
  - 当已保存 Key 时，在标题栏右侧呈现一枚精致的 **「AI 联网」开关**（默认开启，可一键临时离线、不删 Key）。

---

## 5. 两阶段文件边界与验收标准

| 阶段 | 角色 | 文件边界 | 核心交付与验证 |
| --- | --- | --- | --- |
| **阶段 A（后端与协议）** | 后端工程师（Astra `medium`） | `src-tauri/src/db.rs`、`src-tauri/src/db/tests.rs`、`src/domain/entities.ts`、`src/adapters/storageAdapter.ts`、`src/orchestrator/dataPortability.ts`、`src/workflows/schemas.ts`、`src/workflows/frameValidator.ts`、`src/workflows/prompts.ts`、`src/workflows/consolidation.ts`（新增）、`src/workflows/index.ts`、`src/orchestrator/confirmGateways.ts`、`src/orchestrator/useFocusStore.ts` 及对应单测 | `resolveStepBounds`（3 档 + 自定义区间且零回归旧单测）；`UserProfile` 扩 `common_blockers(<=6)`、`auto_consolidate_weekly`、`last_consolidated_at`、`last_consolidate_attempt_at`、`pending_consolidation`（SQLite/Browser 双轨幂等迁移与备份兼容）；`profile_suggestion` 与 `consolidation_card` Schema/Prompt/工作流；7 天自动整理（带 24h 失败冷却、非计时/空闲守卫、队列外执行）+ 手动整理 + `applyConsolidation` / `dismissConsolidation` / `applyProfileSuggestion`；`saveKey` 保存非空 Key 自动启用联网且保留 `consent(false)` 零外发红线；全套 `typecheck`/`test`/`build`/`cargo check`/`cargo test` 全绿。 |
| **阶段 B（前端精修）** | 前端工程师（Neon `high`） | `src/ui/ExecutionPrefs.tsx`、`src/ui/OnboardingTour.tsx`、`src/ui/main.tsx`、`src/ui/PlanCards.tsx`、`src/ui/ThoughtChat.tsx`、`src/ui/styles.css` | 执行偏好升级为 3 档直观节奏 + 自定义时长区间，移除冗余「个人习惯备注」输入栏（兼容迁移旧习惯）；合并「个人档案 + AI 记忆」为统一「我的画像与记忆」分区，单条记忆补齐原地删除二次确认，接入「立即整理」、每周自动整理开关与「旧 vs 新」勾选对比应用卡；规划与聊天室接入轻巧的「顺便更新我的画像？」提议条；新手引导第 5 步与画像编辑器支持自定义卡点输入并修复底部裁切；AI 服务区瘦身为填 Key 即用 + 标题栏轻开关 + 一句话披露与可展开详情；`typecheck`/`build`/`test` 全绿。 |
