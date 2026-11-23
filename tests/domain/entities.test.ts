import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BACKGROUND_SUMMARY_MAX_LENGTH,
  DEFAULT_APP_SETTINGS,
  GOAL_STATUSES,
  MICRO_STEP_STATUSES,
  SCHEDULE_BLOCK_STATUSES,
  SLOT_TYPES,
  STAGE_STATUSES,
  TASK_STATUSES,
  type Task,
  type UndoEntry,
} from '../../src/domain';

describe('domain/entities & SQLite DDL 一致性', () => {
  it('默认常量符合规范', () => {
    expect(BACKGROUND_SUMMARY_MAX_LENGTH).toBe(300);
    expect(DEFAULT_APP_SETTINGS).toEqual({
      api_key: null,
      disclosure_accepted: false,
      disclosure_accepted_at: null,
    });
  });

  it('「眼前一件事」Task 与 Slice 3 预留 UndoEntry 满足类型契约', () => {
    const looseTask: Task = {
      id: 'task-1',
      goal_id: null,
      stage_id: null,
      title: '整理报销发票',
      status: 'active',
      background_summary: '本周五前提交',
      sort_order: 0,
      created_at: '2026-11-21T09:00:00.000Z',
      updated_at: '2026-11-21T09:00:00.000Z',
    };

    const undo: UndoEntry = {
      id: 'undo-1',
      summary: '新增眼前一件事',
      created_at: '2026-11-21T09:00:00.000Z',
      expires_at: '2026-11-21T09:01:00.000Z',
      created_ids: {
        goals: [],
        stages: [],
        tasks: [looseTask.id],
        micro_steps: [],
        schedule_blocks: [],
      },
      previous_snapshot: {
        goals: [],
        stages: [],
        tasks: [],
        micro_steps: [],
        schedule_blocks: [],
      },
    };

    expect(looseTask.goal_id).toBeNull();
    expect(looseTask.stage_id).toBeNull();
    expect(undo.created_ids.tasks).toEqual(['task-1']);
  });

  it('src/domain/ 零外部框架依赖', () => {
    const domainDir = resolve(process.cwd(), 'src/domain');
    const files = readdirSync(domainDir).filter((file) => file.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(4);

    for (const file of files) {
      const content = readFileSync(resolve(domainDir, file), 'utf8');
      expect(content).not.toMatch(/from\s+['"](react|zustand|zod|@tauri-apps)/);
    }
  });

  it('src-tauri/migrations/001_init.sql 包含 7 表、5 索引与一致的 CHECK/CASCADE 约束', () => {
    const sqlPath = resolve(process.cwd(), 'src-tauri/migrations/001_init.sql');
    const sql = readFileSync(sqlPath, 'utf8');

    const tables = [
      'goals',
      'stages',
      'tasks',
      'micro_steps',
      'schedule_blocks',
      'step_sessions',
      'app_settings',
    ];
    for (const table of tables) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }

    const indexes = [
      'idx_stages_goal',
      'idx_tasks_stage',
      'idx_steps_task',
      'idx_schedule_date',
      'idx_sessions_date',
    ];
    for (const index of indexes) {
      expect(sql).toContain(`CREATE INDEX IF NOT EXISTS ${index}`);
    }

    // tasks.background_summary 跨文档拍板校验
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS tasks[\s\S]*background_summary TEXT NOT NULL DEFAULT ''/);
    // ON DELETE CASCADE 约束校验
    expect(sql).toContain('REFERENCES goals(id) ON DELETE CASCADE');
    expect(sql).toContain('REFERENCES stages(id) ON DELETE CASCADE');
    expect(sql).toContain('REFERENCES tasks(id) ON DELETE CASCADE');
    expect(sql).toContain('REFERENCES micro_steps(id) ON DELETE CASCADE');

    // CHECK 枚举集合一致性
    for (const val of GOAL_STATUSES) expect(sql).toContain(`'${val}'`);
    for (const val of STAGE_STATUSES) expect(sql).toContain(`'${val}'`);
    for (const val of TASK_STATUSES) expect(sql).toContain(`'${val}'`);
    for (const val of MICRO_STEP_STATUSES) expect(sql).toContain(`'${val}'`);
    for (const val of SCHEDULE_BLOCK_STATUSES) expect(sql).toContain(`'${val}'`);
    for (const val of SLOT_TYPES) expect(sql).toContain(`'${val}'`);

    // 禁止旧版归档态或违规文案
    expect(sql).not.toMatch(/overdue|failed|unobserved|suspected_unstarted|加密保护|加密存储/);
  });
});
