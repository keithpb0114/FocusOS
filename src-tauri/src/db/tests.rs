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
        guard_enabled: false,
    }
}
fn segment(id: &str) -> Settlement {
    Settlement {
        micro_step_id: "a".into(),
        completed_at: None,
        idle_sec: 0,
        false_positive: false,
        sessions: vec![Session {
            id: id.into(),
            micro_step_id: "a".into(),
            local_date: "2026-01-01".into(),
            started_at: 1000,
            ended_at: 9000,
            duration_sec: 8,
            deducted_for_distraction: false,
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
fn legacy_theme_migration_partial_updates_and_import() {
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch(
        "CREATE TABLE settings(id INTEGER PRIMARY KEY, disclosure_accepted INTEGER DEFAULT 0, api_key TEXT);
         INSERT INTO settings(id,api_key) VALUES(1,'keep');",
    )
    .unwrap();
    let db = init(c).unwrap();
    assert_eq!(snapshot(&db)["settings"]["theme"], "light");
    db.write(|c| save_settings(c, &json!({"theme":"dark"})))
        .unwrap();
    db.write(|c| save_settings(c, &json!({"guard_grace_sec":30})))
        .unwrap();
    let before = snapshot(&db);
    assert_eq!(before["settings"]["theme"], "dark");
    assert_eq!(before["settings"]["api_key"], "keep");
    for invalid in [json!("blue"), Value::Null, json!(1)] {
        let mut bad = before.clone();
        bad["settings"]["theme"] = invalid;
        assert!(db.write(|c| save_settings(c, &bad["settings"])).is_err());
        assert!(db.write(|c| import_data(c, &bad)).is_err());
        assert_eq!(snapshot(&db), before);
    }
    let mut old = before.clone();
    old["settings"].as_object_mut().unwrap().remove("theme");
    db.write(|c| import_data(c, &old)).unwrap();
    assert_eq!(snapshot(&db)["settings"]["theme"], "light");
    db.write(|c| import_data(c, &before)).unwrap();
    assert_eq!(snapshot(&db)["settings"]["theme"], "dark");
}

#[test]
fn idle_pause_migration_partial_updates_and_import() {
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch(
        "CREATE TABLE settings(id INTEGER PRIMARY KEY, disclosure_accepted INTEGER DEFAULT 0, api_key TEXT);
         INSERT INTO settings(id) VALUES(1);",
    )
    .unwrap();
    let db = init(c).unwrap();
    assert_eq!(snapshot(&db)["settings"]["idle_pause_min"], 0);
    db.write(|c| save_settings(c, &json!({"idle_pause_min":120})))
        .unwrap();
    db.write(|c| save_settings(c, &json!({"theme":"dark"})))
        .unwrap();
    let before = snapshot(&db);
    assert_eq!(before["settings"]["idle_pause_min"], 120);
    for invalid in [
        json!(-1),
        json!(121),
        json!(1.5),
        Value::Null,
        json!("5"),
        json!(true),
    ] {
        let mut bad = before.clone();
        bad["settings"]["idle_pause_min"] = invalid;
        assert!(db.write(|c| save_settings(c, &bad["settings"])).is_err());
        assert!(db.write(|c| import_data(c, &bad)).is_err());
        assert_eq!(snapshot(&db), before);
    }
    let mut old = before.clone();
    old["settings"]
        .as_object_mut()
        .unwrap()
        .remove("idle_pause_min");
    db.write(|c| import_data(c, &old)).unwrap();
    assert_eq!(snapshot(&db)["settings"]["idle_pause_min"], 0);
    db.write(|c| import_data(c, &before)).unwrap();
    assert_eq!(snapshot(&db)["settings"]["idle_pause_min"], 120);
}

#[test]
fn quick_start_is_atomic_and_does_not_relax_w1() {
    let db = setup();
    let before = snapshot(&db);
    let start = |title: &str, minutes, id: &str| {
        db.write(|c| {
            quick_start(
                c,
                QuickStart {
                    task_id: "quick".into(),
                    step_id: id.into(),
                    title: title.into(),
                    est_minutes: minutes,
                },
            )
        })
    };
    assert!(start(" ", 3, "q").is_err());
    assert!(start("写", 0, "q").is_err());
    assert!(start("写", 16, "q").is_err());
    assert!(start("写", 3, "a").is_err());
    assert!(db
        .write(|c| w1(
            c,
            Plan {
                id: "single".into(),
                title: "写".into(),
                background_summary: String::new(),
                is_today_focus: true,
                steps: vec![step("q")],
            }
        ))
        .is_err());
    assert_eq!(snapshot(&db), before);
    start(" 写 ", 3, "q").unwrap();
    let data = snapshot(&db);
    let task = &data["tasks"][1];
    assert_eq!(task["title"], "写");
    assert_eq!(task["background_summary"], "");
    assert_eq!(task["status"], "active");
    assert_eq!(task["is_today_focus"], true);
    assert!(task["goal_id"].is_null() && task["stage_id"].is_null());
    let steps = data["micro_steps"].as_array().unwrap();
    assert_eq!(steps.len(), 3);
    let quick = steps.iter().find(|s| s["id"] == "q").unwrap();
    assert_eq!(quick["title"], task["title"]);
    assert_eq!(quick["task_id"], task["id"]);
    assert_eq!(quick["est_minutes"], 3);
    assert!(data["active_timer_state"].is_null());
    db.write(|c| upsert(c, timer("q", 0))).unwrap();
    assert_eq!(snapshot(&db)["active_timer_state"]["micro_step_id"], "q");
}

#[test]
fn paused_split_resumes_and_reassigns_ledger() {
    let db = setup();
    let mut input = segment("s");
    input.false_positive = true;
    db.write(|c| {
        upsert(c, timer("a", 0))?;
        settle(c, input)?;
        let mut p = split("y");
        p.settlement = None;
        w2(c, p)
    })
    .unwrap();
    let d = snapshot(&db);
    assert_eq!(d["settings"]["false_positive_count"], 1);
    assert_eq!(d["step_sessions"][0]["micro_step_id"], "x");
    assert_eq!(d["active_timer_state"]["micro_step_id"], "x");
}

#[test]
fn import_and_deduction() {
    let db = setup();
    let mut s = segment("d");
    s.sessions[0].deducted_for_distraction = true;
    db.write(|c| {
        upsert(c, timer("a", 0))?;
        settle(c, s)?;
        upsert(c, timer("b", 0))
    })
    .unwrap();
    let mut backup = snapshot(&db);
    assert_eq!(backup["settings"]["guard_grace_sec"], 45);
    backup["settings"]["api_key"] = json!("never");
    backup["settings"]["disclosure_accepted"] = json!(true);
    backup["settings"]["distraction_keywords"] = json!(["video"]);
    db.write(|c| import_data(c, &backup)).unwrap();
    let d = snapshot(&db);
    assert!(d["active_timer_state"].is_null());
    assert!(d["settings"]["api_key"].is_null());
    assert_eq!(d["settings"]["disclosure_accepted"], false);
    assert_eq!(d["settings"]["distraction_keywords"], json!(["video"]));
    assert_eq!(d["step_sessions"][0]["deducted_for_distraction"], true);
    backup["micro_steps"][0]["task_id"] = json!("missing");
    assert!(db.write(|c| import_data(c, &backup)).is_err());
    assert_eq!(snapshot(&db), d);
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
    assert!(insert_step(&c, "missing", &step("c"), 2, 0, None).is_err());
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
    assert_eq!(snapshot(&db)["step_sessions"][0]["micro_step_id"], "a");
    db.write(|c| change(c, Change::Delete { id: "b".into() }))
        .unwrap();
    assert_eq!(snapshot(&db)["step_sessions"][0]["duration_sec"], 8);
    assert_eq!(snapshot(&db)["micro_steps"][1]["is_deleted"], true);
}
#[test]
fn deleting_split_children_keeps_sessions_in_their_group() {
    let db = setup();
    db.write(|c| {
        change(
            c,
            Change::Add {
                id: "task".into(),
                step: step("c"),
            },
        )?;
        upsert(c, timer("b", 0))?;
        let mut seg = segment("spent");
        seg.micro_step_id = "b".into();
        seg.sessions[0].micro_step_id = "b".into();
        settle(c, seg)?;
        w2(
            c,
            Split {
                id: "b".into(),
                steps: vec![step("b1"), step("b2")],
                settlement: None,
                timer: None,
                background_patch: None,
            },
        )
    })
    .unwrap();
    let backup = snapshot(&db);
    assert_eq!(backup["step_sessions"][0]["micro_step_id"], "b1");
    assert_eq!(backup["micro_steps"][1]["split_group_id"], "b");
    db.write(|c| import_data(c, &backup)).unwrap();
    for id in ["b1", "b2"] {
        db.write(|c| change(c, Change::Delete { id: id.into() }))
            .unwrap();
        let data = snapshot(&db);
        let ledger = data["step_sessions"].as_array().unwrap();
        assert_eq!(ledger.len(), 1);
        assert_eq!(ledger[0]["micro_step_id"], "b2");
        assert_eq!(ledger[0]["duration_sec"], 8);
    }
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
