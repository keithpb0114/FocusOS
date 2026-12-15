use rusqlite::{params, Connection, OptionalExtension, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::State;

#[cfg(test)]
mod tests;

pub struct Db(Mutex<Connection>);

pub fn init(c: Connection) -> Result<Db> {
    c.execute_batch("
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS goals(id TEXT PRIMARY KEY, title TEXT NOT NULL, background_summary TEXT, status TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS stages(id TEXT PRIMARY KEY, goal_id TEXT NOT NULL REFERENCES goals, title TEXT, sort_order INTEGER, status TEXT, UNIQUE(id,goal_id));
    CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, goal_id TEXT REFERENCES goals, stage_id TEXT REFERENCES stages, title TEXT NOT NULL, background_summary TEXT NOT NULL, status TEXT NOT NULL, is_today_focus INTEGER NOT NULL, CHECK(stage_id IS NULL OR goal_id IS NOT NULL), FOREIGN KEY(stage_id,goal_id) REFERENCES stages(id,goal_id));
    CREATE TABLE IF NOT EXISTS micro_steps(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks, title TEXT NOT NULL, est_minutes INTEGER NOT NULL CHECK(est_minutes>0), stuck_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'todo', sort_order INTEGER NOT NULL, is_deleted INTEGER NOT NULL DEFAULT 0, completed_at INTEGER);
    CREATE TABLE IF NOT EXISTS schedule_blocks(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks, local_date TEXT, sort_order INTEGER);
    CREATE TABLE IF NOT EXISTS step_sessions(id TEXT PRIMARY KEY, micro_step_id TEXT NOT NULL REFERENCES micro_steps, local_date TEXT NOT NULL, started_at INTEGER, ended_at INTEGER, duration_sec INTEGER NOT NULL CHECK(duration_sec>=0), carried_from_split INTEGER NOT NULL DEFAULT 0, deducted_for_distraction INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS active_timer_state(id TEXT PRIMARY KEY CHECK(id='current'), micro_step_id TEXT NOT NULL REFERENCES micro_steps, started_at_mono INTEGER, started_at_wall INTEGER, accumulated_sec INTEGER CHECK(accumulated_sec>=0), last_checkpoint_wall INTEGER, guard_enabled INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), disclosure_accepted INTEGER DEFAULT 0, api_key TEXT);
    INSERT OR IGNORE INTO settings(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS execution_preferences(id INTEGER PRIMARY KEY CHECK(id=1), step_mode TEXT DEFAULT 'standard', resistance TEXT DEFAULT '{}', habits TEXT DEFAULT '[]');
    INSERT OR IGNORE INTO execution_preferences(id) VALUES(1);
    CREATE TABLE IF NOT EXISTS debug_logs(id TEXT PRIMARY KEY, created_at INTEGER, workflow TEXT, attempt INTEGER, result TEXT, local_ms INTEGER, api_ms INTEGER);")?;
    for (column, definition) in [
        ("guard_enabled_default", "INTEGER NOT NULL DEFAULT 0"),
        ("guard_grace_sec", "INTEGER NOT NULL DEFAULT 45"),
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
                "distraction_keywords" | "distraction_processes" | "habits" | "resistance" => {
                    serde_json::from_str(&row.get::<_, String>(i)?)
                        .map_err(|_| rusqlite::Error::InvalidQuery)?
                }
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
        "settings":rows(c,"SELECT api_key,disclosure_accepted,guard_enabled_default,guard_grace_sec,distraction_keywords,distraction_processes,onboarding_completed,false_positive_count FROM settings")?.pop(),
        "execution_preferences":rows(c,"SELECT step_mode,resistance,habits FROM execution_preferences")?.pop(),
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
fn insert_step(c: &Connection, task: &str, s: &Step, order: i64, stuck: i64) -> Result<()> {
    require(!s.title.trim().is_empty())?;
    c.execute("INSERT INTO micro_steps(id,task_id,title,est_minutes,sort_order,stuck_count) VALUES(?,?,?,?,?,?)",params![s.id,task,s.title,s.est_minutes,order,stuck])?;
    Ok(())
}
fn w1(c: &Connection, p: Plan) -> Result<()> {
    require((2..=5).contains(&p.steps.len()) && !p.title.trim().is_empty())?;
    c.execute("INSERT INTO tasks(id,title,background_summary,status,is_today_focus) VALUES(?,?,?,'active',?)",params![p.id,p.title,p.background_summary,p.is_today_focus])?;
    for (i, s) in p.steps.iter().enumerate() {
        require((3..=15).contains(&s.est_minutes))?;
        insert_step(c, &p.id, s, i as i64, 0)?;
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
        insert_step(c, &task, s, order + i as i64, stuck + 1)?;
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
    TaskTitle { id: String, title: String },
    StepTitle { id: String, title: String },
    Focus { id: String, value: bool },
    Add { id: String, step: Step },
    Delete { id: String },
    Complete { id: String, at: i64 },
}
fn change(c: &Connection, p: Change) -> Result<()> {
    let n = match p {
        Change::TaskTitle { id, title } => {
            c.execute("UPDATE tasks SET title=? WHERE id=?", params![title, id])?
        }
        Change::StepTitle { id, title } => c.execute(
            "UPDATE micro_steps SET title=? WHERE id=? AND NOT is_deleted",
            params![title, id],
        )?,
        Change::Focus { id, value } => c.execute(
            "UPDATE tasks SET is_today_focus=? WHERE id=?",
            params![value, id],
        )?,
        Change::Complete { id, at } => c.execute(
            "UPDATE micro_steps SET status='completed',completed_at=?
             WHERE id=? AND NOT is_deleted AND status IN ('todo','paused')",
            params![at, id],
        )?,
        Change::Add { id, step } => {
            let order = c.query_row(
                "SELECT COALESCE(MAX(sort_order),-1)+1 FROM micro_steps WHERE task_id=?",
                [&id],
                |r| r.get(0),
            )?;
            return insert_step(c, &id, &step, order, 0);
        }
        Change::Delete { id } => {
            require(active(c)?.as_ref() != Some(&id))?;
            let n = c.execute(
                "UPDATE micro_steps SET is_deleted=1 WHERE id=? AND NOT is_deleted",
                [&id],
            )?;
            c.execute(
                "UPDATE step_sessions SET micro_step_id=COALESCE((
                    SELECT id FROM micro_steps
                    WHERE task_id=(SELECT task_id FROM micro_steps WHERE id=?1) AND NOT is_deleted
                    ORDER BY sort_order LIMIT 1
                 ),micro_step_id) WHERE micro_step_id=?1",
                [id],
            )?;
            n
        }
    };
    require(n == 1)
}
fn clear(c: &Connection) -> Result<()> {
    c.execute_batch("DELETE FROM active_timer_state;DELETE FROM step_sessions;DELETE FROM schedule_blocks;DELETE FROM micro_steps;DELETE FROM tasks;DELETE FROM stages;DELETE FROM goals;")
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
    c.execute(
        "UPDATE settings SET
        disclosure_accepted=coalesce(?1->>'disclosure_accepted',disclosure_accepted),
        guard_enabled_default=coalesce(?1->>'guard_enabled_default',guard_enabled_default),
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
        ("goals","id,title,background_summary,status,created_at"),
        ("stages","id,goal_id,title,sort_order,status"),
        ("tasks","id,goal_id,stage_id,title,background_summary,status,is_today_focus"),
        ("micro_steps","id,task_id,title,est_minutes,stuck_count,status,sort_order,is_deleted,completed_at"),
        ("schedule_blocks","id,task_id,local_date,sort_order"),
        ("step_sessions","id,micro_step_id,local_date,started_at,ended_at,duration_sec,carried_from_split,deducted_for_distraction")
    ]{
        require(p[table].is_array())?;
        let fields=columns.split(',').map(|key|format!("value->>'{key}'")).collect::<Vec<_>>().join(",");
        c.execute(&format!("INSERT INTO {table}({columns}) SELECT {fields} FROM json_each(?)"),[p[table].to_string()])?;
    }
    Ok(())
}
fn import_data(c: &Connection, p: &Value) -> Result<()> {
    clear(c)?;
    insert_entities(c, p)?;
    save_settings(c, &p["settings"])?;
    c.execute_batch("UPDATE settings SET disclosure_accepted=0,api_key=NULL; UPDATE micro_steps SET status='paused' WHERE status='running'")?;
    c.execute("UPDATE execution_preferences SET step_mode=?1->>'step_mode',resistance=?1->>'resistance',habits=?1->>'habits'",[p["execution_preferences"].to_string()])?;
    Ok(())
}
#[tauri::command]
pub fn db_import_data(db: State<Db>, payload: Value) -> Result<(), String> {
    db.write(|c| import_data(c, &payload))
}
#[tauri::command]
pub fn db_load_demo(db: State<Db>, payload: Value) -> Result<(), String> {
    db.write(|c| {
        require(!c.query_row("SELECT EXISTS(SELECT 1 FROM tasks)", [], |r| {
            r.get::<_, bool>(0)
        })?)?;
        insert_entities(c, &payload)?;
        c.execute_batch("UPDATE settings SET onboarding_completed=1")
    })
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
}
fn append_log(c: &Connection, log: DebugLog) -> Result<()> {
    c.execute(
        "INSERT INTO debug_logs VALUES(?,?,?,?,?,?,?)",
        params![
            log.id,
            log.created_at,
            log.workflow,
            log.attempt,
            log.result,
            log.local_ms,
            log.api_ms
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
