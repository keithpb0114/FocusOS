use super::*;

fn setup() -> Db {
    let db = init(Connection::open_in_memory().unwrap()).unwrap();
    db.write(|c| {
        w1(
            c,
            Plan {
                id: "task".into(),
                title: "文档".into(),
                background_summary: "".into(),
                is_today_focus: true,
                steps: vec![step("a"), step("b")],
            },
        )
    })
    .unwrap();
    db
}
fn step(id: &str) -> Step {
    Step {
        id: id.into(),
        title: "打开文档".into(),
        est_minutes: 5,
    }
}
fn timer(id: &str, mono: i64) -> Timer {
    Timer {
        micro_step_id: id.into(),
        started_at_mono: mono,
        started_at_wall: 1000,
        accumulated_sec: 0,
        last_checkpoint_wall: 1000,
    }
}
fn segment(id: &str) -> Settlement {
    Settlement {
        micro_step_id: "a".into(),
        completed_at: None,
        sessions: vec![Session {
            id: id.into(),
            micro_step_id: "a".into(),
            local_date: "2026-01-01".into(),
            started_at: 1000,
            ended_at: 9000,
            duration_sec: 8,
        }],
    }
}
fn split(second: &str) -> Split {
    Split {
        id: "a".into(),
        steps: vec![step("x"), step(second)],
        settlement: Some(segment("s2")),
        timer: Some(timer("x", 99)),
        background_patch: Some("材料".into()),
    }
}
fn snapshot(db: &Db) -> Value {
    load(&db.0.lock().unwrap()).unwrap()
}

#[test]
fn schema_and_plan() {
    let db = setup();
    let data = snapshot(&db);
    assert_eq!(data["tasks"][0]["is_today_focus"], true);
    assert_eq!(data["micro_steps"].as_array().unwrap().len(), 2);
    let c = db.0.lock().unwrap();
    assert_eq!(
        c.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table'",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        10
    );
    assert!(insert_step(&c, "missing", &step("c"), 2, 0).is_err());
}
#[test]
fn running_split_is_atomic() {
    let db = setup();
    db.write(|c| {
        upsert(c, timer("a", 0))?;
        settle(c, segment("s1"))?;
        upsert(c, timer("a", 10))
    })
    .unwrap();
    let before = snapshot(&db);
    assert!(db.write(|c| w2(c, split("b"))).is_err());
    assert_eq!(snapshot(&db), before);
    db.write(|c| w2(c, split("y"))).unwrap();
    let data = snapshot(&db);
    assert_eq!(data["active_timer_state"]["micro_step_id"], "x");
    assert_eq!(data["active_timer_state"]["started_at_mono"], 99);
    assert_eq!(data["micro_steps"][1]["stuck_count"], 1);
    assert_eq!(data["micro_steps"][2]["id"], "b");
    assert_eq!(data["tasks"][0]["background_summary"], "材料");
    let ledger = data["step_sessions"].as_array().unwrap();
    assert_eq!(ledger.len(), 2);
    assert!(ledger.iter().all(|s| s["micro_step_id"] == "x"
        && s["carried_from_split"] == true
        && s["duration_sec"] == 8));
}
#[test]
fn deleting_all_keeps_ledger() {
    let db = setup();
    db.write(|c| {
        upsert(c, timer("a", 0))?;
        settle(c, segment("s"))?;
        change(c, Change::Delete { id: "a".into() })
    })
    .unwrap();
    assert_eq!(snapshot(&db)["step_sessions"][0]["micro_step_id"], "b");
    db.write(|c| change(c, Change::Delete { id: "b".into() }))
        .unwrap();
    assert_eq!(snapshot(&db)["step_sessions"][0]["duration_sec"], 8);
    assert_eq!(snapshot(&db)["micro_steps"][1]["is_deleted"], true);
}
#[test]
fn logs_keep_latest_fifty() {
    let db = setup();
    for i in 0..55 {
        db.write(|c| {
            append_log(
                c,
                DebugLog {
                    id: i.to_string(),
                    created_at: i,
                    workflow: "W1".into(),
                    attempt: 1,
                    result: "通过".into(),
                    local_ms: 2,
                    api_ms: 500,
                },
            )
        })
        .unwrap();
    }
    let data = snapshot(&db);
    assert_eq!(data["debug_logs"][0]["id"], "54");
    assert_eq!(data["debug_logs"][49]["id"], "5");
    assert_eq!(
        db.0.lock()
            .unwrap()
            .query_row("SELECT COUNT(*) FROM debug_logs", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        50
    );
}

#[test]
fn clear_respects_foreign_keys() {
    let db = setup();
    db.write(|c|{
        c.execute_batch("INSERT INTO goals(id,title) VALUES('g','goal'); INSERT INTO stages(id,goal_id) VALUES('st','g');UPDATE tasks SET goal_id='g',stage_id='st'; INSERT INTO schedule_blocks(id,task_id) VALUES('block','task'); UPDATE settings SET disclosure_accepted=1; INSERT INTO debug_logs(id) VALUES('log');")?;
        upsert(c,timer("a",0))?;settle(c,segment("s"))?;upsert(c,timer("b",10))
    }).unwrap();
    db.write(clear).unwrap();
    let data = snapshot(&db);
    for name in [
        "tasks",
        "micro_steps",
        "goals",
        "stages",
        "schedule_blocks",
        "step_sessions",
    ] {
        assert_eq!(data[name], json!([]));
    }
    assert!(data["active_timer_state"].is_null());
    assert_eq!(data["settings"]["disclosure_accepted"], true);
    assert_eq!(data["debug_logs"][0]["id"], "log");
    assert_eq!(data["execution_preferences"]["step_mode"], "standard");
}
