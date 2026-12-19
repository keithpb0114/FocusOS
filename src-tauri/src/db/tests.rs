use super::*;

#[test]
fn credential_assignments_and_encoded_json() {
    for text in [
        "API Key 管理页面",
        "password reset 报错",
        "GitHub secret 配置",
        "密码 12345",
        "token refresh",
    ] {
        assert!(!sensitive_text(text));
    }
    for text in [
        r#"{"password":"example-only"}"#,
        "api_key: abc",
        "API Key 是 1234567890abcdef",
        "账号 alice 密码 12345678",
        "API Key 1234567890abcdef",
        "password是P@ssw0rd",
        "secret为P@ssw0rd",
        "token：1234567890abcdef",
        "密钥=1234567890abcdef",
        "密码是P@ssw0rd",
        "密码：测试",
        "Bearer token",
        "sk-example",
    ] {
        assert!(sensitive_text(text));
        assert!(sensitive_text(
            &json!([{"context": json!(text).to_string()}]).to_string()
        ));
    }
    for name in [
        "API Key", "api_key", "api-key", "password", "secret", "token", "密码", "密钥",
    ] {
        assert!(sensitive_text(&format!("{name} P@ssw0rd")));
        for separator in [":", "=", "：", "是", "为"] {
            assert!(sensitive_text(&format!("{name} {separator} P@ssw0rd")));
        }
    }
    assert!(sensitive_text(r#"{"\u0070assword":"example-only"}"#));
}

#[test]
fn explicit_plaintext_key_updates_and_clears() {
    let db = setup();
    for key in [json!("legacy"), Value::Null] {
        db.write(|c| save_settings(c, &json!({"api_key":key})))
            .unwrap();
        db.write(|c| save_settings(c, &json!({"theme":"dark"})))
            .unwrap();
        assert_eq!(snapshot(&db)["settings"]["api_key"], key);
    }
}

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
        12
    );
    assert!(insert_step(&c, "missing", &step("c"), 2, 0, None).is_err());
}
fn thread(n: usize) -> Value {
    json!({"id":n.to_string(),"title":"工作","created_at":1,"updated_at":n,
        "messages":[{"id":"a","role":"user","content":"周五交稿","created_at":1},
                    {"id":"b","role":"assistant","content":"先聊聊","created_at":2,
                     "widgets":[{"kind":"chip_matrix","title":"方向","groups":[{"id":"topic","label":"方向","options":["期限","范围"]}]}]}]})
}

#[test]
fn thread_limits_privacy_and_isolated_clear() {
    let db = setup();
    let apply = |kind: &str, payload: Value| {
        let command = serde_json::from_value(json!({"kind":kind,"payload":payload})).unwrap();
        db.write(|c| change(c, command))
    };
    apply(
        "upsert_ai_memory",
        json!({"id":"m","scope":"reflection","topic":"写稿","difficulty":"开头",
        "effective_strategy":"先口述","created_at":1,"updated_at":1,"use_count":1}),
    )
    .unwrap();
    for i in (0..22).rev() {
        apply("upsert_thought_thread", thread(i)).unwrap();
    }
    let before = snapshot(&db);
    let threads = &before["thought_threads"];
    assert_eq!(threads.as_array().unwrap().len(), 20);
    assert_eq!(threads[0]["messages"], thread(21)["messages"]);
    assert_eq!(threads[19]["id"], "2");
    let mut bad = thread(21);
    bad["messages"][1]["widgets"][0]["groups"][0]["options"][1] = json!("sk-test-only");
    assert!(apply("upsert_thought_thread", bad).is_err());
    assert_eq!(snapshot(&db), before);
    let mut updated = thread(2);
    updated["updated_at"] = json!(24);
    updated["messages"] = json!((0..42)
        .map(|i| json!({"id":i.to_string(),"role":"user","content":"文本","created_at":i}))
        .collect::<Vec<_>>());
    apply("upsert_thought_thread", updated).unwrap();
    assert_eq!(
        snapshot(&db)["thought_threads"][0]["messages"][0]["id"],
        "2"
    );
    apply("delete_thought_thread", json!({"id":"2"})).unwrap();
    assert_eq!(
        snapshot(&db)["thought_threads"].as_array().unwrap().len(),
        19
    );
    apply("clear_thought_threads", Value::Null).unwrap();
    let cleared = snapshot(&db);
    assert_eq!(cleared["thought_threads"], json!([]));
    assert_eq!(cleared["tasks"], before["tasks"]);
    assert_eq!(cleared["ai_memories"], before["ai_memories"]);
    db.write(|c| import_data(c, &before)).unwrap();
    assert_eq!(snapshot(&db), before);
    db.write(clear).unwrap();
    let after = snapshot(&db);
    assert_eq!(after["thought_threads"], json!([]));
    assert_eq!(after["ai_memories"], before["ai_memories"]);
}

#[test]
fn roadmap_migration_backup_and_thread_import_rollback() {
    let db = setup();
    let c = db.0.into_inner().unwrap();
    c.execute_batch(
        "ALTER TABLE goals DROP COLUMN horizon; ALTER TABLE stages DROP COLUMN rhythm;
        DROP TABLE thought_threads;",
    )
    .unwrap();
    let db = init(c).unwrap();
    let db = init(db.0.into_inner().unwrap()).unwrap();
    let mut legacy = snapshot(&db);
    legacy.as_object_mut().unwrap().remove("thought_threads");
    legacy["goals"] =
        json!([{"id":"g","title":"粤语","background_summary":"","status":"active","created_at":0}]);
    legacy["stages"] =
        json!([{"id":"s","goal_id":"g","title":"站会","status":"unexpanded","sort_order":0}]);
    db.write(|c| import_data(c, &legacy)).unwrap();
    let old = snapshot(&db);
    assert_eq!(old["goals"][0].get("horizon"), Some(&Value::Null));
    assert_eq!(old["stages"][0].get("rhythm"), Some(&Value::Null));
    let mut backup = old.clone();
    backup["goals"][0]["horizon"] = json!("八周");
    backup["goals"][0]["feasibility_note"] = json!("56小时");
    backup["stages"][0]["timeframe"] = json!("第一周");
    backup["stages"][0]["milestone"] = json!("复述日期");
    backup["stages"][0]["rhythm"] = json!("每天一小时");
    backup["thought_threads"] = json!([thread(1)]);
    backup["thought_threads"][0]["handed_off_to"] = Value::Null;
    db.write(|c| import_data(c, &backup)).unwrap();
    assert_eq!(snapshot(&db), backup);
    for bad in [
        json!([thread(2), thread(2)]),
        json!({}),
        json!([{"id":"bad","messages":"[]"}]),
    ] {
        let mut invalid = old.clone();
        invalid["thought_threads"] = bad;
        assert!(db.write(|c| import_data(c, &invalid)).is_err());
        assert_eq!(snapshot(&db), backup);
    }
    let mut unsafe_backup = backup.clone();
    unsafe_backup["thought_threads"][0]["messages"][1]["handoff_proposal"] =
        json!({"carried_context":"密码：不可入库"});
    assert!(db.write(|c| import_data(c, &unsafe_backup)).is_err());
    assert_eq!(snapshot(&db), backup);
    db.write(|c| import_data(c, &legacy)).unwrap();
    assert_eq!(snapshot(&db), old);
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
fn memory_commands_merge_rank_and_replace_on_import() {
    let db = setup();
    let apply = |kind: &str, payload: Value| {
        let cmd = serde_json::from_value(json!({"kind":kind,"payload":payload})).unwrap();
        db.write(|c| change(c, cmd)).unwrap();
    };
    let memory = |id: &str, topic: &str, group: &str| {
        json!({
            "id":id, "topic":topic, "scope":"coping", "goal_id":null,
            "source_split_group_id":group, "difficulty":"卡住", "effective_strategy":"占位",
            "cognitive_tag":null, "use_count":1, "created_at":1, "updated_at":1
        })
    };
    apply("upsert_ai_memory", memory("a", "A b", "first"));
    apply("upsert_ai_memory", memory("b", " ab ", "first"));
    apply("upsert_ai_memory", memory("c", "ab", "second"));
    apply(
        "boost_ai_memory_by_split_group",
        json!({"split_group_id":"second","at":4}),
    );
    let d = snapshot(&db);
    assert_eq!(d["ai_memories"].as_array().unwrap().len(), 2);
    assert_eq!(d["ai_memories"][0]["id"], "c");
    assert_eq!(d["ai_memories"][1]["id"], "a");
    assert_eq!(d["ai_memories"][1]["use_count"], 2);
    let mut goal = memory("g", "目标", "third");
    goal["scope"] = json!("goal");
    goal["goal_id"] = json!("missing");
    apply("upsert_ai_memory", goal);
    db.write(clear).unwrap();
    assert_eq!(snapshot(&db)["ai_memories"], d["ai_memories"]);
    apply("delete_ai_memory", json!({"id":"a"}));
    assert_eq!(snapshot(&db)["ai_memories"].as_array().unwrap().len(), 1);
    db.write(|c| import_data(c, &d)).unwrap();
    assert_eq!(snapshot(&db)["ai_memories"], d["ai_memories"]);
    for n in 1..=51 {
        let mut m = memory(&n.to_string(), &n.to_string(), "third");
        m["updated_at"] = json!(n);
        apply("upsert_ai_memory", m);
    }
    let top = snapshot(&db)["ai_memories"].clone();
    assert_eq!(top.as_array().unwrap().len(), 50);
    assert_eq!(top[49]["id"], "4");
    apply("clear_ai_memories", json!({"scope":"goal"}));
    assert_eq!(snapshot(&db)["ai_memories"], top);
    apply("clear_ai_memories", json!({}));
    assert_eq!(snapshot(&db)["ai_memories"], json!([]));
    apply("upsert_ai_memory", memory("old", "旧经验", "x"));
    let mut legacy = d;
    legacy.as_object_mut().unwrap().remove("ai_memories");
    db.write(|c| import_data(c, &legacy)).unwrap();
    assert_eq!(snapshot(&db)["ai_memories"], json!([]));
}

#[test]
fn legacy_trace_migration_is_idempotent() {
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch("CREATE TABLE debug_logs(id TEXT PRIMARY KEY, created_at INTEGER, workflow TEXT, attempt INTEGER, result TEXT, local_ms INTEGER, api_ms INTEGER);
        INSERT INTO debug_logs VALUES('old',0,'W1',1,'通过',1,2);").unwrap();
    let db = init(init(c).unwrap().0.into_inner().unwrap()).unwrap();
    db.write(|c| {
        append_log(
            c,
            DebugLog {
                id: "new".into(),
                created_at: 1,
                workflow: "W2".into(),
                attempt: 1,
                result: "通过".into(),
                local_ms: 1,
                api_ms: 2,
                trace: Some("摘要".into()),
            },
        )
    })
    .unwrap();
    let d = snapshot(&db);
    assert_eq!(d["debug_logs"][0]["trace"], "摘要");
    assert!(d["debug_logs"][1]["trace"].is_null());
}

#[test]
fn plan_limits_allow_six_steps_only_within_two_to_sixty_minutes() {
    for (n, minutes, valid) in [
        (6, 2, true),
        (6, 60, true),
        (7, 5, false),
        (2, 1, false),
        (2, 61, false),
    ] {
        let db = init(Connection::open_in_memory().unwrap()).unwrap();
        let steps = (0..n)
            .map(|i| Step {
                est_minutes: minutes,
                ..step(&i.to_string())
            })
            .collect();
        assert_eq!(
            db.write(|c| w1(
                c,
                Plan {
                    id: "t".into(),
                    title: "样例".into(),
                    background_summary: String::new(),
                    is_today_focus: false,
                    steps,
                }
            ))
            .is_ok(),
            valid
        );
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
                    trace: None,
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
