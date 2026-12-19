use rusqlite::{params, Connection, OptionalExtension, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::State;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod m3_tests {
    use super::*;
    fn apply(db: &Db, kind: &str, payload: Value) -> Result<(), String> {
        let cmd: Change = serde_json::from_value(json!({"kind":kind,"payload":payload})).unwrap();
        db.write(|c| change(c, cmd))
    }
    fn snapshot(db: &Db) -> Value {
        load(&db.0.lock().unwrap()).unwrap()
    }
    fn task(id: &str, active: bool) -> Value {
        let steps: Vec<_> = if active {
            (0..2)
                .map(|i| json!({"id":format!("{id}{i}"),"title":"写下标题","est_minutes":5}))
                .collect()
        } else {
            vec![]
        };
        json!({"id":id,"title":"文档","background_summary":"","steps":steps,"is_today_focus":active})
    }
    fn setup() -> Db {
        let db = init(Connection::open_in_memory().unwrap()).unwrap();
        apply(
            &db,
            "commit_w1_long_term_goal",
            json!({
              "goal_id":"g","title":"论文","background_summary":"背景","created_at":1,
              "horizon":"八周","feasibility_note":"每周五小时",
              "stages":[{"id":"s","title":"材料","timeframe":"第一周","milestone":"证据清单","rhythm":"每天一篇"},{"id":"x","title":"写作"}],
              "stage_id":"s","tasks":[task("t",true),task("u",false)]
            }),
        )
        .unwrap();
        db
    }
    #[test]
    fn long_term_and_local_expansion() {
        let db = setup();
        let d = snapshot(&db);
        assert_eq!(d["goals"][0]["horizon"], "八周");
        assert_eq!(d["goals"][0]["feasibility_note"], "每周五小时");
        assert_eq!(d["stages"][0]["timeframe"], "第一周");
        assert_eq!(d["stages"][0]["milestone"], "证据清单");
        assert_eq!(d["stages"][0]["rhythm"], "每天一篇");
        assert_eq!(d["stages"][1]["rhythm"], Value::Null);
        assert_eq!(d["stages"][1]["status"], "unexpanded");
        assert_eq!(d["tasks"][1]["status"], "pending_split");
        assert_eq!(d["micro_steps"].as_array().unwrap().len(), 2);
        let stage = json!({"goal_id":"g","stage_id":"x","tasks":[task("a",true),task("b",false)]});
        let mut bad = stage.clone();
        bad["tasks"][1]["id"] = json!("t");
        assert!(apply(&db, "commit_expand_stage", bad).is_err());
        assert_eq!(snapshot(&db), d);
        apply(&db, "commit_expand_stage", stage.clone()).unwrap();
        assert!(apply(&db, "commit_expand_stage", stage).is_err());
        apply(&db, "commit_expand_task", task("u", true)).unwrap();
        assert!(apply(&db, "commit_expand_task", task("u", true)).is_err());
        let d = snapshot(&db);
        assert_eq!(d["stages"][1]["status"], "active");
        assert_eq!(d["tasks"][1]["status"], "active");
        assert_eq!(d["micro_steps"].as_array().unwrap().len(), 6);
    }
    #[test]
    fn parent_deletion_preserves_ledger_and_backup() {
        for (parent, id) in [("goal", "g"), ("stage", "s"), ("task", "t")] {
            let db = setup();
            db.write(|c|c.execute_batch("INSERT INTO step_sessions(id,micro_step_id,local_date,duration_sec) VALUES('log','t0','2026-05-01',60)")).unwrap();
            let before = snapshot(&db);
            db.write(|c| delete_parent(c, parent, id)).unwrap();
            let d = snapshot(&db);
            assert_eq!(d["tasks"][0]["is_deleted"], true);
            assert_eq!(d["micro_steps"][0]["is_deleted"], true);
            assert_eq!(d["step_sessions"], before["step_sessions"]);
            db.write(|c| import_data(c, &d)).unwrap();
            assert_eq!(snapshot(&db), d);
        }
    }
    #[test]
    fn preferences_roundtrip_and_clear() {
        let db = setup();
        let empty = snapshot(&db)["execution_preferences"].clone();
        let p =
            json!({"step_mode":"ultra_light","resistance":{"普通卡住":1},"habits":["先复制标题"]});
        for prefs in [p, empty] {
            apply(&db, "save_execution_preferences", prefs.clone()).unwrap();
            assert_eq!(snapshot(&db)["execution_preferences"], prefs);
        }
    }
}

pub struct Db(Mutex<Connection>);

pub fn init(c: Connection) -> Result<Db> {
    c.execute_batch("
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS goals(id TEXT PRIMARY KEY, title TEXT NOT NULL, background_summary TEXT, status TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS stages(id TEXT PRIMARY KEY, goal_id TEXT NOT NULL REFERENCES goals, title TEXT, sort_order INTEGER, status TEXT, UNIQUE(id,goal_id));
    CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, goal_id TEXT REFERENCES goals, stage_id TEXT REFERENCES stages, title TEXT NOT NULL, background_summary TEXT NOT NULL, status TEXT NOT NULL, is_today_focus INTEGER NOT NULL, CHECK(stage_id IS NULL OR goal_id IS NOT NULL), FOREIGN KEY(stage_id,goal_id) REFERENCES stages(id,goal_id));
    CREATE TABLE IF NOT EXISTS micro_steps(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks, title TEXT NOT NULL, est_minutes INTEGER NOT NULL CHECK(est_minutes>0), stuck_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'todo', sort_order INTEGER NOT NULL, is_deleted INTEGER NOT NULL DEFAULT 0, completed_at INTEGER, split_group_id TEXT);
    CREATE TABLE IF NOT EXISTS schedule_blocks(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks, local_date TEXT, sort_order INTEGER);
    CREATE TABLE IF NOT EXISTS step_sessions(id TEXT PRIMARY KEY, micro_step_id TEXT NOT NULL REFERENCES micro_steps, local_date TEXT NOT NULL, started_at INTEGER, ended_at INTEGER, duration_sec INTEGER NOT NULL CHECK(duration_sec>=0), carried_from_split INTEGER NOT NULL DEFAULT 0, deducted_for_distraction INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS active_timer_state(id TEXT PRIMARY KEY CHECK(id='current'), micro_step_id TEXT NOT NULL REFERENCES micro_steps, started_at_mono INTEGER, started_at_wall INTEGER, accumulated_sec INTEGER CHECK(accumulated_sec>=0), last_checkpoint_wall INTEGER, guard_enabled INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), disclosure_accepted INTEGER DEFAULT 0, api_key TEXT);
    INSERT OR IGNORE INTO settings(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS execution_preferences(id INTEGER PRIMARY KEY CHECK(id=1), step_mode TEXT DEFAULT 'standard', resistance TEXT DEFAULT '{}', habits TEXT DEFAULT '[]');
    INSERT OR IGNORE INTO execution_preferences(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS ai_memories(id TEXT PRIMARY KEY, scope TEXT NOT NULL CHECK(scope IN ('goal','reflection','coping')), goal_id TEXT, source_split_group_id TEXT, topic TEXT NOT NULL CHECK(length(topic) BETWEEN 1 AND 40), difficulty TEXT NOT NULL CHECK(length(difficulty)<=80), effective_strategy TEXT NOT NULL CHECK(length(effective_strategy)<=100), cognitive_tag TEXT, use_count INTEGER NOT NULL DEFAULT 1 CHECK(use_count>=1), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, CHECK((scope='goal')=(goal_id IS NOT NULL)));
    CREATE TABLE IF NOT EXISTS thought_threads(id TEXT PRIMARY KEY, title TEXT NOT NULL, messages TEXT NOT NULL DEFAULT '[]', handed_off_to TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS debug_logs(id TEXT PRIMARY KEY, created_at INTEGER, workflow TEXT, attempt INTEGER, result TEXT, local_ms INTEGER, api_ms INTEGER, trace TEXT);")?;
    if !c.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('debug_logs') WHERE name='trace')",
        [],
        |r| r.get::<_, bool>(0),
    )? {
        c.execute_batch("ALTER TABLE debug_logs ADD COLUMN trace TEXT")?;
    }
    if !c.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('micro_steps') WHERE name='split_group_id')",
        [],
        |r| r.get::<_, bool>(0),
    )? {
        c.execute_batch("ALTER TABLE micro_steps ADD COLUMN split_group_id TEXT")?;
    }
    for (table, column) in [
        ("goals", "horizon"),
        ("goals", "feasibility_note"),
        ("stages", "timeframe"),
        ("stages", "milestone"),
        ("stages", "rhythm"),
    ] {
        if !c.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info(?) WHERE name=?)",
            [table, column],
            |r| r.get::<_, bool>(0),
        )? {
            c.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {column} TEXT"))?;
        }
    }
    for table in ["goals", "stages", "tasks"] {
        if !c.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info(?) WHERE name='is_deleted')",
            [table],
            |r| r.get::<_, bool>(0),
        )? {
            c.execute_batch(&format!(
                "ALTER TABLE {table} ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0"
            ))?;
        }
    }
    for (column, definition) in [
        (
            "theme",
            "TEXT NOT NULL DEFAULT 'light' CHECK(theme IN ('light','dark'))",
        ),
        ("guard_enabled_default", "INTEGER NOT NULL DEFAULT 0"),
        ("guard_grace_sec", "INTEGER NOT NULL DEFAULT 45"),
        ("idle_pause_min", "INTEGER NOT NULL DEFAULT 0"),
        (
            "distraction_keywords",
            r#"TEXT NOT NULL DEFAULT '["bilibili","哔哩哔哩","抖音","微博","Steam"]'"#,
        ),
        (
            "distraction_processes",
            r#"TEXT NOT NULL DEFAULT '["douyin.exe","WeChat.exe","steam.exe"]'"#,
        ),
        ("onboarding_completed", "INTEGER NOT NULL DEFAULT 0"),
        ("false_positive_count", "INTEGER NOT NULL DEFAULT 0"),
    ] {
        if !c.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('settings') WHERE name=?)",
            [column],
            |r| r.get::<_, bool>(0),
        )? {
            c.execute_batch(&format!(
                "ALTER TABLE settings ADD COLUMN {column} {definition}"
            ))?;
        }
    }
    Ok(Db(Mutex::new(c)))
}

impl Db {
    fn write(&self, action: impl FnOnce(&Connection) -> Result<()>) -> Result<(), String> {
        let mut c = self.0.lock().map_err(|e| e.to_string())?;
        let tx = c.transaction().map_err(|e| e.to_string())?;
        action(&tx)
            .and_then(|_| tx.commit())
            .map_err(|e| e.to_string())
    }
}

fn rows(c: &Connection, query: &str) -> Result<Vec<Value>> {
    use rusqlite::types::ValueRef;
    let mut stmt = c.prepare(query)?;
    let entries = stmt.query_map([], |row| {
        let mut obj = json!({});
        for (i, name) in row.as_ref().column_names().iter().enumerate() {
            obj[*name] = match *name {
                "is_today_focus"
                | "is_deleted"
                | "carried_from_split"
                | "deducted_for_distraction"
                | "guard_enabled"
                | "guard_enabled_default"
                | "onboarding_completed"
                | "disclosure_accepted" => json!(row.get::<_, bool>(i)?),
                "distraction_keywords"
                | "distraction_processes"
                | "habits"
                | "resistance"
                | "messages" => serde_json::from_str(&row.get::<_, String>(i)?)
                    .map_err(|_| rusqlite::Error::InvalidQuery)?,
                _ => match row.get_ref(i)? {
                    ValueRef::Integer(n) => json!(n),
                    ValueRef::Text(_) => json!(row.get::<_, String>(i)?),
                    _ => Value::Null,
                },
            };
        }
        Ok(obj)
    })?;
    entries.collect()
}

fn load(c: &Connection) -> Result<Value> {
    Ok(json!({
        "goals":rows(c,"SELECT * FROM goals")?, "stages":rows(c,"SELECT * FROM stages")?,
        "tasks":rows(c,"SELECT * FROM tasks ORDER BY rowid")?,
        "micro_steps":rows(c,"SELECT * FROM micro_steps ORDER BY sort_order")?,
        "schedule_blocks":rows(c,"SELECT * FROM schedule_blocks")?,
        "step_sessions":rows(c,"SELECT * FROM step_sessions")?,
        "active_timer_state":rows(c,"SELECT * FROM active_timer_state")?.pop(),
        "settings":rows(c,"SELECT api_key,theme,disclosure_accepted,guard_enabled_default,guard_grace_sec,idle_pause_min,distraction_keywords,distraction_processes,onboarding_completed,false_positive_count FROM settings")?.pop(),
        "execution_preferences":rows(c,"SELECT step_mode,resistance,habits FROM execution_preferences")?.pop(),
        "thought_threads":rows(c,"SELECT * FROM thought_threads ORDER BY updated_at DESC, rowid DESC LIMIT 20")?,
        "ai_memories":rows(c,"SELECT * FROM ai_memories ORDER BY use_count DESC, updated_at DESC")?,
        "debug_logs":rows(c,"SELECT * FROM debug_logs ORDER BY rowid DESC LIMIT 50")?
    }))
}

#[tauri::command]
pub fn db_load_state(db: State<Db>) -> Result<Value, String> {
    let c = db.0.lock().map_err(|e| e.to_string())?;
    load(&c).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
pub struct Step {
    id: String,
    title: String,
    est_minutes: i64,
}
#[derive(Deserialize)]
pub struct Plan {
    id: String,
    title: String,
    background_summary: String,
    is_today_focus: bool,
    steps: Vec<Step>,
}
#[derive(Deserialize)]
pub struct Timer {
    micro_step_id: String,
    started_at_mono: i64,
    started_at_wall: i64,
    accumulated_sec: i64,
    last_checkpoint_wall: i64,
    #[serde(default)]
    guard_enabled: bool,
}
#[derive(Deserialize)]
pub struct Session {
    id: String,
    micro_step_id: String,
    local_date: String,
    started_at: i64,
    ended_at: i64,
    duration_sec: i64,
    #[serde(default)]
    deducted_for_distraction: bool,
}
#[derive(Deserialize)]
pub struct Settlement {
    micro_step_id: String,
    sessions: Vec<Session>,
    completed_at: Option<i64>,
    #[serde(default)]
    idle_sec: u64,
    #[serde(default)]
    false_positive: bool,
}
#[derive(Deserialize)]
pub struct Split {
    id: String,
    steps: Vec<Step>,
    settlement: Option<Settlement>,
    timer: Option<Timer>,
    background_patch: Option<String>,
}

fn require(ok: bool) -> Result<()> {
    if ok {
        Ok(())
    } else {
        Err(rusqlite::Error::InvalidQuery)
    }
}
fn insert_step(
    c: &Connection,
    task: &str,
    s: &Step,
    order: i64,
    stuck: i64,
    split_group_id: Option<&str>,
) -> Result<()> {
    require(!s.title.trim().is_empty())?;
    c.execute("INSERT INTO micro_steps(id,task_id,title,est_minutes,sort_order,stuck_count,split_group_id) VALUES(?,?,?,?,?,?,?)",params![s.id,task,s.title,s.est_minutes,order,stuck,split_group_id])?;
    Ok(())
}
#[derive(Deserialize)]
pub struct QuickStart {
    task_id: String,
    step_id: String,
    title: String,
    est_minutes: i64,
}
fn quick_start(c: &Connection, p: QuickStart) -> Result<()> {
    let step = Step {
        id: p.step_id,
        title: p.title.trim().to_owned(),
        est_minutes: p.est_minutes,
    };
    require(!step.title.is_empty() && (1..=15).contains(&step.est_minutes))?;
    c.execute(
        "INSERT INTO tasks(id,title,background_summary,status,is_today_focus) VALUES(?,?,'','active',1)",
        params![p.task_id, step.title],
    )?;
    insert_step(c, &p.task_id, &step, 0, 0, None)
}
#[tauri::command]
pub fn db_quick_start(db: State<Db>, payload: QuickStart) -> Result<(), String> {
    db.write(|c| quick_start(c, payload))
}
fn w1(c: &Connection, p: Plan) -> Result<()> {
    require((2..=6).contains(&p.steps.len()) && !p.title.trim().is_empty())?;
    c.execute("INSERT INTO tasks(id,title,background_summary,status,is_today_focus) VALUES(?,?,?,'active',?)",params![p.id,p.title,p.background_summary,p.is_today_focus])?;
    for (i, s) in p.steps.iter().enumerate() {
        require((2..=60).contains(&s.est_minutes))?;
        insert_step(c, &p.id, s, i as i64, 0, None)?;
    }
    Ok(())
}
fn active(c: &Connection) -> Result<Option<String>> {
    c.query_row("SELECT micro_step_id FROM active_timer_state", [], |r| {
        r.get(0)
    })
    .optional()
}
fn upsert(c: &Connection, t: Timer) -> Result<()> {
    require(active(c)?.is_none_or(|id| id == t.micro_step_id))?;
    require(c.execute("UPDATE micro_steps SET status='running' WHERE id=? AND NOT is_deleted AND status!='completed'",[&t.micro_step_id])?==1)?;
    c.execute(
        "INSERT OR REPLACE INTO active_timer_state VALUES('current',?,?,?,?,?,?)",
        params![
            t.micro_step_id,
            t.started_at_mono,
            t.started_at_wall,
            t.accumulated_sec,
            t.last_checkpoint_wall,
            t.guard_enabled
        ],
    )?;
    Ok(())
}
fn settle(c: &Connection, p: Settlement) -> Result<()> {
    require(active(c)?.as_ref() == Some(&p.micro_step_id) && !p.sessions.is_empty())?;
    let checkpoint: i64 =
        c.query_row("SELECT accumulated_sec FROM active_timer_state", [], |r| {
            r.get(0)
        })?;
    require(
        p.sessions.iter().map(|s| s.duration_sec).sum::<i64>()
            >= checkpoint.saturating_sub(p.idle_sec.min(i64::MAX as u64) as i64),
    )?;
    for s in p.sessions {
        require(s.micro_step_id == p.micro_step_id)?;
        c.execute("INSERT INTO step_sessions(id,micro_step_id,local_date,started_at,ended_at,duration_sec,deducted_for_distraction) VALUES(?,?,?,?,?,?,?)",params![s.id,s.micro_step_id,s.local_date,s.started_at,s.ended_at,s.duration_sec,s.deducted_for_distraction])?;
    }
    if p.false_positive {
        c.execute(
            "UPDATE settings SET false_positive_count=false_positive_count+1",
            [],
        )?;
    }
    c.execute("DELETE FROM active_timer_state", [])?;
    c.execute(
        "UPDATE micro_steps SET status=?,completed_at=? WHERE id=?",
        params![
            if p.completed_at.is_some() {
                "completed"
            } else {
                "paused"
            },
            p.completed_at,
            p.micro_step_id
        ],
    )?;
    Ok(())
}
fn w2(c: &Connection, p: Split) -> Result<()> {
    require((2..=3).contains(&p.steps.len()))?;
    let (task, order, stuck): (String, i64, i64) = c.query_row(
        "SELECT task_id,sort_order,stuck_count FROM micro_steps
         WHERE id=? AND NOT is_deleted AND status!='completed'",
        [&p.id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let running = active(c)?.as_ref() == Some(&p.id);
    require(running == p.settlement.is_some() && (!running || p.timer.is_some()))?;
    if !running && p.timer.is_some() {
        require(active(c)?.is_none())?;
    }
    if let Some(seg) = p.settlement {
        require(seg.micro_step_id == p.id)?;
        settle(c, seg)?;
    }
    c.execute(
        "UPDATE micro_steps SET sort_order=sort_order+? WHERE task_id=? AND sort_order>?",
        params![p.steps.len() - 1, task, order],
    )?;
    for (i, s) in p.steps.iter().enumerate() {
        require((2..=5).contains(&s.est_minutes))?;
        insert_step(c, &task, s, order + i as i64, stuck + 1, Some(&p.id))?;
    }
    let first = &p.steps[0].id;
    c.execute(
        "UPDATE step_sessions SET micro_step_id=?,carried_from_split=1 WHERE micro_step_id=?",
        [first, &p.id],
    )?;
    c.execute("DELETE FROM micro_steps WHERE id=?", [p.id])?;
    if let Some(t) = p.timer {
        require(t.micro_step_id == *first)?;
        upsert(c, t)?;
    }
    if let Some(patch) = p.background_patch {
        c.execute("UPDATE tasks SET background_summary=trim(background_summary || char(10) || ?, char(10) || ' ') WHERE id=?",params![patch,task])?;
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Change {
    UpsertThoughtThread { payload: Value },
    DeleteThoughtThread { payload: Value },
    ClearThoughtThreads,
    UpsertAiMemory { payload: Value },
    DeleteAiMemory { payload: Value },
    ClearAiMemories { payload: Value },
    BoostAiMemoryBySplitGroup { payload: Value },
    CommitW1LongTermGoal { payload: GoalPlan },
    CommitExpandStage { payload: StagePlan },
    CommitExpandTask { payload: Plan },
    SaveExecutionPreferences { payload: Value },
    DeleteParent { parent: String, id: String },
    Goal { id: String, title: String },
    GoalBackground { id: String, title: String },
    StageTitle { id: String, title: String },
    TaskBackground { id: String, title: String },
    TaskTitle { id: String, title: String },
    StepTitle { id: String, title: String },
    Focus { id: String, value: bool },
    Add { id: String, step: Step },
    Delete { id: String },
    Complete { id: String, at: i64 },
}
#[derive(Deserialize)]
pub struct StagePlan {
    goal_id: String,
    stage_id: String,
    tasks: Vec<Plan>,
}
#[derive(Deserialize)]
struct StageInput {
    timeframe: Option<String>,
    milestone: Option<String>,
    rhythm: Option<String>,
    id: String,
    title: String,
}
#[derive(Deserialize)]
pub struct GoalPlan {
    #[serde(flatten)]
    detail: StagePlan,
    horizon: Option<String>,
    feasibility_note: Option<String>,
    title: String,
    background_summary: String,
    created_at: i64,
    stages: Vec<StageInput>,
}
fn db_commit_w1_long_term_goal(c: &Connection, p: GoalPlan) -> Result<()> {
    require(
        (2..=5).contains(&p.stages.len())
            && !p.title.trim().is_empty()
            && p.background_summary.chars().count() <= 300,
    )?;
    c.execute(
        "INSERT INTO goals(id,title,background_summary,created_at,horizon,feasibility_note,status) VALUES(?,?,?,?,?,?,'active')",
        params![
            p.detail.goal_id,
            p.title,
            p.background_summary,
            p.created_at,
            p.horizon,
            p.feasibility_note
        ],
    )?;
    for (i, s) in p.stages.iter().enumerate() {
        require(!s.title.trim().is_empty())?;
        c.execute(
            "INSERT INTO stages(id,goal_id,title,sort_order,timeframe,milestone,rhythm,status) VALUES(?,?,?,?,?,?,?,'unexpanded')",
            params![s.id, p.detail.goal_id, s.title, i, s.timeframe, s.milestone, s.rhythm],
        )?;
    }
    db_commit_expand_stage(c, p.detail)
}
fn db_commit_expand_stage(c: &Connection, p: StagePlan) -> Result<()> {
    require(
        (2..=5).contains(&p.tasks.len())
            && p.tasks.iter().filter(|t| !t.steps.is_empty()).count() == 1,
    )?;
    require(c.execute("UPDATE stages SET status='active' WHERE id=? AND goal_id=? AND NOT is_deleted AND status='unexpanded' AND goal_id IN (SELECT id FROM goals WHERE NOT is_deleted)",params![p.stage_id,p.goal_id])?==1)?;
    for t in p.tasks {
        require(!t.title.trim().is_empty() && (!t.steps.is_empty() || !t.is_today_focus))?;
        c.execute("INSERT INTO tasks(id,goal_id,stage_id,title,background_summary,status,is_today_focus) VALUES(?,?,?,?,?,'pending_split',0)",params![t.id,p.goal_id,p.stage_id,t.title,t.background_summary])?;
        if !t.steps.is_empty() {
            db_commit_expand_task(c, t)?;
        }
    }
    Ok(())
}
fn db_commit_expand_task(c: &Connection, p: Plan) -> Result<()> {
    require(!p.title.trim().is_empty() && (2..=6).contains(&p.steps.len()))?;
    require(
        c.execute(
            "UPDATE tasks SET title=?,background_summary=?,is_today_focus=?,status='active'
        WHERE id=? AND NOT is_deleted AND status='pending_split'
        AND (goal_id IS NULL OR goal_id IN (SELECT id FROM goals WHERE NOT is_deleted))
        AND (stage_id IS NULL OR stage_id IN (SELECT id FROM stages WHERE NOT is_deleted))",
            params![p.title, p.background_summary, p.is_today_focus, p.id],
        )? == 1,
    )?;
    for (i, s) in p.steps.iter().enumerate() {
        require((2..=60).contains(&s.est_minutes))?;
        insert_step(c, &p.id, s, i as i64, 0, None)?;
    }
    Ok(())
}
fn db_save_execution_preferences(c: &Connection, p: &Value) -> Result<()> {
    require(
        matches!(p["step_mode"].as_str(), Some("standard" | "ultra_light"))
            && p["resistance"]
                .as_object()
                .is_some_and(|r| r.values().all(Value::is_u64))
            && p["habits"].as_array().is_some_and(|a| {
                a.len() <= 3
                    && a.iter()
                        .all(|h| h.as_str().is_some_and(|s| s.chars().count() <= 50))
            }),
    )?;
    c.execute("UPDATE execution_preferences SET step_mode=?1->>'step_mode',resistance=?1->>'resistance',habits=?1->>'habits'",[p.to_string()])?;
    Ok(())
}
fn delete_parent(c: &Connection, parent: &str, id: &str) -> Result<()> {
    let (table, key) = match parent {
        "goal" => ("goals", "goal_id"),
        "stage" => ("stages", "stage_id"),
        "task" => ("tasks", "id"),
        _ => return require(false),
    };
    require(
        c.execute(
            &format!("UPDATE {table} SET is_deleted=1 WHERE id=? AND NOT is_deleted"),
            [id],
        )? == 1,
    )?;
    if parent == "goal" {
        c.execute("UPDATE stages SET is_deleted=1 WHERE goal_id=?", [id])?;
    }
    c.execute(
        &format!("UPDATE tasks SET is_deleted=1,is_today_focus=0 WHERE {key}=?"),
        [id],
    )?;
    c.execute(&format!("UPDATE micro_steps SET is_deleted=1 WHERE task_id IN (SELECT id FROM tasks WHERE {key}=?)"),[id])?;
    require(!c.query_row("SELECT EXISTS(SELECT 1 FROM active_timer_state a JOIN micro_steps m ON m.id=a.micro_step_id WHERE m.is_deleted)",[],|r|r.get::<_,bool>(0))?)
}
// The TS adapters check before IPC. Also reject credentials on direct IPC/import.
fn sensitive_text(text: &str) -> bool {
    if text.trim_start().starts_with(['{', '[', '"']) {
        if let Ok(decoded) = serde_json::from_str::<Value>(text) {
            return sensitive(&decoded);
        }
    }
    let lower = text.to_ascii_lowercase().replace("\\\"", "\"");
    let lower = lower.replace(char::is_whitespace, " ");
    let s = lower.as_str();
    s.match_indices("sk-").any(|(i, _)| {
        !s[..i].ends_with(|ch: char| ch.is_ascii_alphanumeric())
            && s[i + 3..]
                .starts_with(|ch: char| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
    }) || s.match_indices("bearer").any(|(i, _)| {
        let rest = &s[i + 6..];
        rest.starts_with(char::is_whitespace) && !rest.trim().is_empty()
    }) || [
        "密码", "口令", "密钥", "password", "passwd", "token", "secret", "api_key", "api-key",
        "api key", "apikey",
    ]
    .iter()
    .any(|label| {
        s.match_indices(label).any(|(i, _)| {
            let suffix = &s[i + label.len()..];
            if suffix.starts_with(' ') {
                let token = suffix
                    .trim_start()
                    .split(|c: char| !c.is_ascii_graphic())
                    .next()
                    .unwrap_or_default();
                if token.len() >= 6 && token.bytes().any(|b| b.is_ascii_digit()) {
                    return true;
                }
            }
            let rest = suffix.trim_start_matches(['"', '\'']).trim_start();
            let value = rest.strip_prefix([':', '：', '=', '＝', '是', '为']);
            value.is_some_and(|v| !v.trim().trim_matches(['"', '\'']).trim().is_empty())
        })
    })
}
fn sensitive(value: &Value) -> bool {
    match value {
        Value::String(s) => sensitive_text(s),
        Value::Array(items) => items.iter().any(sensitive),
        Value::Object(fields) => fields
            .iter()
            .any(|(key, v)| sensitive_text(&format!("{key}:value")) || sensitive(v)),
        _ => false,
    }
}
fn insert_thread(c: &Connection, p: &Value) -> Result<()> {
    require(
        !sensitive(p)
            && p["id"].is_string()
            && p["title"].is_string()
            && (p["handed_off_to"].is_null()
                || matches!(
                    p["handed_off_to"].as_str(),
                    Some("single_task" | "long_term_goal")
                )),
    )?;
    let messages = p["messages"]
        .as_array()
        .ok_or(rusqlite::Error::InvalidQuery)?;
    let recent = &messages[messages.len().saturating_sub(40)..];
    c.execute(
        "INSERT INTO thought_threads(id,title,messages,handed_off_to,created_at,updated_at) VALUES(?,?,?,?,?,?)",
        params![p["id"].as_str(), p["title"].as_str(), json!(recent).to_string(),
            p["handed_off_to"].as_str(), p["created_at"].as_i64(), p["updated_at"].as_i64()],
    )?;
    Ok(())
}
fn trim_threads(c: &Connection) -> Result<()> {
    c.execute_batch(
        "DELETE FROM thought_threads WHERE rowid NOT IN
        (SELECT rowid FROM thought_threads ORDER BY updated_at DESC, rowid DESC LIMIT 20)",
    )
}
fn trim_memories(c: &Connection) -> Result<()> {
    c.execute_batch(
        "DELETE FROM ai_memories WHERE id NOT IN
        (SELECT id FROM ai_memories ORDER BY use_count DESC, updated_at DESC LIMIT 50)",
    )
}
fn upsert_memory(c: &Connection, mut p: Value) -> Result<()> {
    let normalize = |s: &str| s.split_whitespace().collect::<String>().to_lowercase();
    let topic = normalize(p["topic"].as_str().unwrap_or_default());
    require(!topic.is_empty() && !sensitive(&p))?;
    let entries = rows(c, "SELECT * FROM ai_memories")?;
    let old = entries.iter().find(|m| m["id"] == p["id"]).or_else(|| {
        entries.iter().find(|m| {
            m["scope"] == p["scope"]
                && m["goal_id"] == p["goal_id"]
                && normalize(m["topic"].as_str().unwrap_or_default()) == topic
                && (m["source_split_group_id"].is_null()
                    || p["source_split_group_id"].is_null()
                    || m["source_split_group_id"] == p["source_split_group_id"])
        })
    });
    if let Some(m) = old {
        let increment = i64::from(m["id"] != p["id"]);
        p["id"] = m["id"].clone();
        p["created_at"] = m["created_at"].clone();
        let count = m["use_count"]
            .as_i64()
            .ok_or(rusqlite::Error::InvalidQuery)?;
        p["use_count"] = json!(count + increment);
        if p["source_split_group_id"].is_null() {
            p["source_split_group_id"] = m["source_split_group_id"].clone();
        }
    }
    c.execute("INSERT OR REPLACE INTO ai_memories(id,scope,goal_id,source_split_group_id,topic,difficulty,effective_strategy,cognitive_tag,use_count,created_at,updated_at)
        VALUES(?1->>'id',?1->>'scope',?1->>'goal_id',?1->>'source_split_group_id',?1->>'topic',?1->>'difficulty',?1->>'effective_strategy',?1->>'cognitive_tag',?1->>'use_count',?1->>'created_at',?1->>'updated_at')", [p.to_string()])?;
    trim_memories(c)
}
fn change(c: &Connection, p: Change) -> Result<()> {
    let n = match p {
        Change::UpsertThoughtThread { payload } => {
            c.execute(
                "DELETE FROM thought_threads WHERE id=?",
                [payload["id"].as_str()],
            )?;
            insert_thread(c, &payload)?;
            return trim_threads(c);
        }
        Change::DeleteThoughtThread { payload } => {
            c.execute(
                "DELETE FROM thought_threads WHERE id=?",
                [payload["id"].as_str()],
            )?;
            return Ok(());
        }
        Change::ClearThoughtThreads => return c.execute_batch("DELETE FROM thought_threads"),
        Change::UpsertAiMemory { payload } => return upsert_memory(c, payload),
        Change::DeleteAiMemory { payload } => {
            c.execute(
                "DELETE FROM ai_memories WHERE id=?",
                [payload["id"].as_str()],
            )?;
            return Ok(());
        }
        Change::ClearAiMemories { payload } => {
            c.execute(
                "DELETE FROM ai_memories WHERE ?1 IS NULL OR scope=?1",
                [payload["scope"].as_str()],
            )?;
            return Ok(());
        }
        Change::BoostAiMemoryBySplitGroup { payload } => {
            c.execute("UPDATE ai_memories SET use_count=use_count+1, updated_at=? WHERE source_split_group_id=?",
                params![payload["at"].as_i64(),payload["split_group_id"].as_str()])?;
            return Ok(());
        }
        Change::CommitW1LongTermGoal { payload } => return db_commit_w1_long_term_goal(c, payload),
        Change::CommitExpandStage { payload } => return db_commit_expand_stage(c, payload),
        Change::CommitExpandTask { payload } => return db_commit_expand_task(c, payload),
        Change::SaveExecutionPreferences { payload } => {
            return db_save_execution_preferences(c, &payload)
        }
        Change::DeleteParent { parent, id } => return delete_parent(c, &parent, &id),
        Change::Goal { id, title } => c.execute(
            "UPDATE goals SET title=? WHERE id=? AND NOT is_deleted",
            params![title, id],
        )?,
        Change::GoalBackground { id, title } => {
            require(title.chars().count() <= 300)?;
            c.execute(
                "UPDATE goals SET background_summary=? WHERE id=? AND NOT is_deleted",
                params![title, id],
            )?
        }
        Change::StageTitle { id, title } => c.execute(
            "UPDATE stages SET title=? WHERE id=? AND NOT is_deleted",
            params![title, id],
        )?,
        Change::TaskBackground { id, title } => c.execute(
            "UPDATE tasks SET background_summary=? WHERE id=? AND NOT is_deleted",
            params![title, id],
        )?,
        Change::TaskTitle { id, title } => c.execute(
            "UPDATE tasks SET title=? WHERE id=? AND NOT is_deleted",
            params![title, id],
        )?,
        Change::StepTitle { id, title } => c.execute(
            "UPDATE micro_steps SET title=? WHERE id=? AND NOT is_deleted",
            params![title, id],
        )?,
        Change::Focus { id, value } => c.execute(
            "UPDATE tasks SET is_today_focus=? WHERE id=? AND NOT is_deleted",
            params![value, id],
        )?,
        Change::Complete { id, at } => c.execute(
            "UPDATE micro_steps SET status='completed',completed_at=?
             WHERE id=? AND NOT is_deleted AND status IN ('todo','paused')",
            params![at, id],
        )?,
        Change::Add { id, step } => {
            require(c.query_row(
                "SELECT NOT is_deleted AND status!='pending_split' FROM tasks WHERE id=?",
                [&id],
                |r| r.get(0),
            )?)?;
            let order = c.query_row(
                "SELECT COALESCE(MAX(sort_order),-1)+1 FROM micro_steps WHERE task_id=?",
                [&id],
                |r| r.get(0),
            )?;
            return insert_step(c, &id, &step, order, 0, None);
        }
        Change::Delete { id } => {
            require(active(c)?.as_ref() != Some(&id))?;
            let n = c.execute(
                "UPDATE micro_steps SET is_deleted=1 WHERE id=? AND NOT is_deleted",
                [&id],
            )?;
            c.execute(
                "UPDATE step_sessions SET micro_step_id=COALESCE((
                    SELECT sibling.id FROM micro_steps old
                    JOIN micro_steps sibling ON sibling.task_id=old.task_id
                        AND sibling.split_group_id=old.split_group_id
                    WHERE old.id=?1 AND old.split_group_id<>'' AND NOT sibling.is_deleted
                    ORDER BY sibling.sort_order LIMIT 1
                 ),micro_step_id) WHERE micro_step_id=?1",
                [id],
            )?;
            n
        }
    };
    require(n == 1)
}
fn clear(c: &Connection) -> Result<()> {
    c.execute_batch("DELETE FROM active_timer_state;DELETE FROM step_sessions;DELETE FROM schedule_blocks;DELETE FROM micro_steps;DELETE FROM tasks;DELETE FROM stages;DELETE FROM goals;DELETE FROM thought_threads;DELETE FROM ai_memories WHERE scope='goal';")
}
#[tauri::command]
pub fn db_commit_w1_single_task(db: State<Db>, payload: Plan) -> Result<(), String> {
    db.write(|c| w1(c, payload))
}
#[tauri::command]
pub fn db_commit_w2_split(db: State<Db>, payload: Split) -> Result<(), String> {
    db.write(|c| w2(c, payload))
}
#[tauri::command]
pub fn db_change(db: State<Db>, payload: Change) -> Result<(), String> {
    db.write(|c| change(c, payload))
}
#[tauri::command]
pub fn db_upsert_active_timer(db: State<Db>, payload: Timer) -> Result<(), String> {
    db.write(|c| upsert(c, payload))
}
#[tauri::command]
pub fn db_settle_timer_sessions(db: State<Db>, payload: Settlement) -> Result<(), String> {
    db.write(|c| settle(c, payload))
}
#[tauri::command]
pub fn db_clear_business_data(db: State<Db>) -> Result<(), String> {
    db.write(clear)
}
#[tauri::command]
pub fn db_save_settings(db: State<Db>, payload: Value) -> Result<(), String> {
    db.write(|c| save_settings(c, &payload))
}
fn save_settings(c: &Connection, p: &Value) -> Result<()> {
    if let Some(minutes) = p.get("idle_pause_min") {
        require(minutes.as_u64().is_some_and(|n| n <= 120))?;
    }
    if let Some(theme) = p.get("theme") {
        require(matches!(theme.as_str(), Some("light" | "dark")))?;
    }
    c.execute(
        "UPDATE settings SET
        api_key=CASE WHEN json_type(?1,'$.api_key') IS NULL THEN api_key ELSE ?1->>'api_key' END,
        theme=coalesce(?1->>'theme',theme),
        disclosure_accepted=coalesce(?1->>'disclosure_accepted',disclosure_accepted),
        guard_enabled_default=coalesce(?1->>'guard_enabled_default',guard_enabled_default),
        idle_pause_min=coalesce(?1->>'idle_pause_min',idle_pause_min),
        guard_grace_sec=coalesce(?1->>'guard_grace_sec',guard_grace_sec),
        distraction_keywords=coalesce(?1->>'distraction_keywords',distraction_keywords),
        distraction_processes=coalesce(?1->>'distraction_processes',distraction_processes),
        onboarding_completed=coalesce(?1->>'onboarding_completed',onboarding_completed),
        false_positive_count=coalesce(?1->>'false_positive_count',false_positive_count)",
        [p.to_string()],
    )?;
    Ok(())
}
#[tauri::command]
pub fn db_clear_plaintext_api_key(db: State<Db>) -> Result<(), String> {
    db.write(|c| c.execute_batch("UPDATE settings SET api_key=NULL"))
}

fn insert_entities(c: &Connection, p: &Value) -> Result<()> {
    for (table,columns) in [
        ("goals","id,title,background_summary,status,created_at,is_deleted,horizon,feasibility_note"),
        ("stages","id,goal_id,title,sort_order,status,is_deleted,timeframe,milestone,rhythm"),
        ("tasks","id,goal_id,stage_id,title,background_summary,status,is_today_focus,is_deleted"),
        ("micro_steps","id,task_id,title,est_minutes,stuck_count,status,sort_order,is_deleted,completed_at,split_group_id"),
        ("schedule_blocks","id,task_id,local_date,sort_order"),
        ("step_sessions","id,micro_step_id,local_date,started_at,ended_at,duration_sec,carried_from_split,deducted_for_distraction")
    ]{
        require(p[table].is_array())?;
        let fields=columns.split(',').map(|key|if key=="is_deleted" {"coalesce(value->>'is_deleted',0)".into()} else {format!("value->>'{key}'")}).collect::<Vec<_>>().join(",");
        c.execute(&format!("INSERT INTO {table}({columns}) SELECT {fields} FROM json_each(?)"),[p[table].to_string()])?;
    }
    if let Some(threads) = p.get("thought_threads") {
        for thread in threads
            .as_array()
            .ok_or(rusqlite::Error::InvalidQuery)?
            .iter()
            .rev()
        {
            insert_thread(c, thread)?;
        }
        trim_threads(c)?;
    }
    Ok(())
}
fn import_data(c: &Connection, p: &Value) -> Result<()> {
    clear(c)?;
    c.execute("DELETE FROM ai_memories", [])?;
    insert_entities(c, p)?;
    if let Some(memories) = p.get("ai_memories") {
        require(memories.is_array() && !sensitive(memories))?;
        c.execute("INSERT INTO ai_memories(id,scope,goal_id,source_split_group_id,topic,difficulty,effective_strategy,cognitive_tag,use_count,created_at,updated_at)
            SELECT value->>'id',value->>'scope',value->>'goal_id',value->>'source_split_group_id',value->>'topic',value->>'difficulty',value->>'effective_strategy',value->>'cognitive_tag',value->>'use_count',value->>'created_at',value->>'updated_at'
            FROM json_each(?) WHERE value->>'scope' != 'goal' OR value->>'goal_id' IN (SELECT id FROM goals)", [memories.to_string()])?;
        trim_memories(c)?;
    }
    let mut settings = p["settings"].clone();
    let fields = settings
        .as_object_mut()
        .ok_or(rusqlite::Error::InvalidQuery)?;
    fields.entry("theme").or_insert(json!("light"));
    fields.entry("idle_pause_min").or_insert(json!(0));
    save_settings(c, &settings)?;
    c.execute_batch("UPDATE settings SET disclosure_accepted=0,api_key=NULL; UPDATE micro_steps SET status='paused' WHERE status='running'")?;
    db_save_execution_preferences(c, &p["execution_preferences"])
}
#[tauri::command]
pub fn db_import_data(db: State<Db>, payload: Value) -> Result<(), String> {
    db.write(|c| import_data(c, &payload))
}

#[derive(Deserialize)]
pub struct DebugLog {
    id: String,
    created_at: i64,
    workflow: String,
    attempt: i64,
    result: String,
    local_ms: i64,
    api_ms: i64,
    #[serde(default)]
    trace: Option<String>,
}
fn append_log(c: &Connection, log: DebugLog) -> Result<()> {
    c.execute(
        "INSERT INTO debug_logs(id,created_at,workflow,attempt,result,local_ms,api_ms,trace) VALUES(?,?,?,?,?,?,?,?)",
        params![
            log.id,
            log.created_at,
            log.workflow,
            log.attempt,
            log.result,
            log.local_ms,
            log.api_ms,
            log.trace
        ],
    )?;
    c.execute(
        "DELETE FROM debug_logs WHERE rowid NOT IN
         (SELECT rowid FROM debug_logs ORDER BY rowid DESC LIMIT 50)",
        [],
    )?;
    Ok(())
}
#[tauri::command]
pub fn db_append_debug_log(db: State<Db>, payload: DebugLog) -> Result<(), String> {
    db.write(|c| append_log(c, payload))
}
#[tauri::command]
pub fn db_clear_debug_logs(db: State<Db>) -> Result<(), String> {
    db.write(|c| c.execute_batch("DELETE FROM debug_logs"))
}
