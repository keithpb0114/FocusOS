-- FocusOS v0.1 初始 SQLite 数据库结构（7 张表 + 5 条索引）
-- 注意：SQLite 在迁移事务内执行 PRAGMA foreign_keys = ON 通常无效，
-- 运行时打开数据库连接后必须立即执行：PRAGMA foreign_keys = ON;
-- 以激活下方 ON DELETE CASCADE 级联删除约束。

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
  background_summary TEXT NOT NULL DEFAULT '',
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
  stuck_count INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 5. 轻量日历/每日时段排程表（无逾期/失败状态）
CREATE TABLE IF NOT EXISTS schedule_blocks (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  schedule_date TEXT NOT NULL,
  slot_type TEXT NOT NULL DEFAULT 'morning' CHECK (slot_type IN ('morning', 'afternoon', 'evening', 'custom')),
  start_time TEXT,
  end_time TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 6. 正计时流水表（支撑今日成就精确统计、再拆细投入保留与 1 分钟撤销级联回滚）
CREATE TABLE IF NOT EXISTS step_sessions (
  id TEXT PRIMARY KEY,
  micro_step_id TEXT NOT NULL REFERENCES micro_steps(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  session_date TEXT NOT NULL,
  carried_from_split INTEGER NOT NULL DEFAULT 0 CHECK (carried_from_split IN (0, 1))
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
