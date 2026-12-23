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

#[test]
fn split_generations_ack_and_replan_preserve_ledger() {
    let db = setup();
    db.write(|c| {
        upsert(c, timer("a", 1))?;
        settle(c, segment("s"))?;
        change(
            c,
            Change::Complete {
                id: "b".into(),
                at: 99,
            },
        )
    })
    .unwrap();
    let split_at = |id: &str, x: &str, y: &str| {
        db.write(|c| {
            w2(
                c,
                Split {
                    id: id.into(),
                    steps: vec![step(x), step(y)],
                    timer: None,
                    settlement: None,
                    background_patch: None,
                },
            )
        })
    };
    for (id, x, y) in [("a", "B", "C"), ("B", "D", "E")] {
        assert!(split_at(id, x, x).is_err());
        split_at(id, x, y).unwrap();
        assert!(split_at(id, x, y).is_err());
    }
    let d = snapshot(&db);
    assert_eq!(d["tasks"][0]["split_event_count"], 2);
    assert_eq!(d["tasks"][0]["plan_revision"], 5);
    assert_eq!(d["tasks"][0]["expected_total_min"], 10);
    let ack =
        json!({"id":"task","now":50000,"expected_baseline_at":d["tasks"][0]["replan_baseline_at"]});
    db.write(|c| review_task(c, ack.clone(), true)).unwrap();
    assert!(db.write(|c| review_task(c, ack, true)).is_err());
    let base = task_snapshot(&db.0.lock().unwrap(), "task").unwrap();
    assert_eq!(base["replan_baseline_splits"], 2);
    let payload = json!({"id":"task","now":60000,"base_snapshot":base,"steps":[{"id":"r1","title":"笔记","est_minutes":4},{"id":"r2","title":"大纲","est_minutes":6}]});
    db.write(|c| review_task(c, payload.clone(), false))
        .unwrap();
    assert!(db.write(|c| review_task(c, payload, false)).is_err());
    let done = snapshot(&db);
    assert_eq!(done["step_sessions"], d["step_sessions"]);
    assert_eq!(done["tasks"][0]["expected_total_min"], 11);
    assert_eq!(done["tasks"][0]["plan_revision"], 7);
    assert_eq!(done["tasks"][0]["replan_count"], 1);
    assert_eq!(done["tasks"][0]["stalled_replan_streak"], 0);
    let next = task_snapshot(&db.0.lock().unwrap(), "task").unwrap();
    assert_eq!(next["completed_step_ids"], json!(["b"]));
    assert_eq!(next["effective_total_sec"], 8);
    assert_eq!(next["remaining_steps"][0]["id"], "r1");
}

fn goal_db() -> Db {
    let db = setup();
    db.write(|c|c.execute_batch("INSERT INTO goals(id,title,background_summary,created_at,status,weekly_budget_min,replan_baseline_at) VALUES('g','论文','',1,'active',100,1);
 INSERT INTO stages(id,goal_id,title,status,sort_order) VALUES('stage','g','准备','active',0),('future','g','写作','unexpanded',1);
 UPDATE tasks SET goal_id='g',stage_id='stage';")).unwrap();
    db
}
fn goal_draft(db: &Db, now: i64) -> Value {
    let base = goal_snapshot(&db.0.lock().unwrap(), "g", now).unwrap();
    json!({"base_snapshot":base,"id":"g","now":now,"weekly_budget_min":120,"stages":[{"id":format!("new{now}"),"title":"写作"}]})
}
fn task_draft(db: &Db) -> Value {
    let base = task_snapshot(&db.0.lock().unwrap(), "task").unwrap();
    json!({"base_snapshot":base,"id":"task","now":10000,"steps":[{"id":"r1","title":"笔记","est_minutes":4},{"id":"r2","title":"大纲","est_minutes":6}]})
}
fn split_pair(db: &Db, id: &str, a: &str, b: &str) -> std::result::Result<(), String> {
    db.write(|c| {
        w2(
            c,
            Split {
                id: id.into(),
                steps: vec![step(a), step(b)],
                timer: None,
                settlement: None,
                background_patch: None,
            },
        )
    })
}

#[test]
fn f1_epoch_completion_snapshot_and_durable_goal_splits() {
    let db = goal_db();
    db.write(|c| review_goal(c, json!({"id":"g","expected_baseline_at":1,"now":10}), true))
        .unwrap();
    db.write(|c| {
        change(
            c,
            Change::Complete {
                id: "b".into(),
                at: 10,
            },
        )
    })
    .unwrap();
    let old = goal_draft(&db, 20);
    assert_eq!(old["base_snapshot"]["epoch_completed_step_count"], 0);
    db.write(|c| c.execute_batch("UPDATE micro_steps SET completed_at=20 WHERE id='b'"))
        .unwrap();
    assert!(db.write(|c| review_goal(c, old, false)).is_err());
    let fresh = goal_draft(&db, 20);
    assert_eq!(fresh["base_snapshot"]["epoch_completed_step_count"], 1);
    assert_eq!(
        fresh["base_snapshot"]["recent_completed_steps"][0]["completed_at"],
        20
    );
    assert_eq!(fresh["base_snapshot"]["effective_total_sec"], 0);
    for (id, x, y) in [("a", "x", "y"), ("x", "u", "v")] {
        assert!(split_pair(&db, id, x, x).is_err());
        split_pair(&db, id, x, y).unwrap();
        assert!(split_pair(&db, id, x, y).is_err());
    }
    assert!(db.write(|c| review_goal(c, fresh, false)).is_err());
    let task = task_draft(&db);
    db.write(|c| review_task(c, task, false)).unwrap();
    db.write(|c| delete_parent(c, "task", "task")).unwrap();
    let g = goal_draft(&db, 30);
    assert_eq!(g["base_snapshot"]["epoch_split_count"], 2);
    assert_eq!(g["base_snapshot"]["epoch_completed_step_count"], 0);
    db.write(|c| review_goal(c, g, false)).unwrap();
    assert_eq!(goal_draft(&db, 31)["base_snapshot"]["epoch_split_count"], 0);
    assert_eq!(snapshot(&db)["goals"][0]["split_event_count"], 2);
}

#[test]
fn f1_legacy_migration_and_backup_progress_roundtrip() {
    let c = goal_db().0.into_inner().unwrap();
    c.execute_batch(
        "ALTER TABLE goals DROP COLUMN split_event_count;
        ALTER TABLE goals DROP COLUMN replan_baseline_splits;
        ALTER TABLE tasks DROP COLUMN last_progress_at;
        ALTER TABLE tasks DROP COLUMN last_progress_splits;
        ALTER TABLE tasks DROP COLUMN last_progress_effective_sec;",
    )
    .unwrap();
    let db = init(init(c).unwrap().0.into_inner().unwrap()).unwrap();
    let mut old = snapshot(&db);
    assert_eq!(old["goals"][0]["split_event_count"], Value::Null);
    for key in ["split_event_count", "replan_baseline_splits"] {
        old["goals"][0].as_object_mut().unwrap().remove(key);
    }
    for key in [
        "last_progress_at",
        "last_progress_splits",
        "last_progress_effective_sec",
    ] {
        old["tasks"][0].as_object_mut().unwrap().remove(key);
    }
    db.write(|c| import_data(c, &old)).unwrap();
    split_pair(&db, "a", "x", "y").unwrap();
    let g = goal_draft(&db, 20);
    assert_eq!(g["base_snapshot"]["epoch_split_count"], Value::Null);
    db.write(|c| review_goal(c, g, false)).unwrap();
    split_pair(&db, "x", "u", "v").unwrap();
    db.write(|c| {
        change(
            c,
            Change::Complete {
                id: "b".into(),
                at: 30,
            },
        )
    })
    .unwrap();
    let backup = snapshot(&db);
    db.write(|c| import_data(c, &backup)).unwrap();
    assert_eq!(snapshot(&db), backup);
    assert_eq!(goal_draft(&db, 40)["base_snapshot"]["epoch_split_count"], 1);
    assert_eq!(backup["tasks"][0]["last_progress_splits"], 2);
}

#[test]
fn f2_only_splits_after_progress_count_and_pause_preserves_evidence() {
    for n in 0..=2 {
        let db = setup();
        split_pair(&db, "a", "x", "y").unwrap();
        split_pair(&db, "x", "u", "v").unwrap();
        db.write(|c| {
            change(
                c,
                Change::Complete {
                    id: "b".into(),
                    at: 9000,
                },
            )
        })
        .unwrap();
        if n > 0 {
            split_pair(&db, "u", "p", "q").unwrap();
        }
        if n > 1 {
            split_pair(&db, "p", "i", "j").unwrap();
        }
        db.write(|c| {
            upsert(c, timer("v", 1))?;
            let mut p = segment("pause");
            p.micro_step_id = "v".into();
            p.sessions[0].micro_step_id = "v".into();
            settle(c, p)
        })
        .unwrap();
        let draft = task_draft(&db);
        assert_eq!(draft["base_snapshot"]["last_progress_splits"], 2);
        assert_eq!(draft["base_snapshot"]["last_progress_effective_sec"], 0);
        db.write(|c| review_task(c, draft, false)).unwrap();
        let d = snapshot(&db);
        assert_eq!(d["tasks"][0]["split_event_count"], 2 + n);
        assert_eq!(d["tasks"][0]["stalled_replan_streak"], i64::from(n > 0));
    }
}

#[test]
fn f2_overrun_requires_new_effort_after_timed_completion() {
    for extra in [false, true] {
        let db = setup();
        db.write(|c| {
            c.execute_batch("UPDATE tasks SET replan_baseline_at=1")?;
            upsert(c, timer("a", 1))?;
            let mut p = segment("done");
            p.sessions[0].duration_sec = 1500;
            p.completed_at = Some(9000);
            settle(c, p)?;
            if extra {
                upsert(c, timer("b", 2))?;
                let mut p = segment("more");
                p.micro_step_id = "b".into();
                p.sessions[0].micro_step_id = "b".into();
                p.sessions[0].ended_at = 9500;
                settle(c, p)?;
            }
            Ok(())
        })
        .unwrap();
        let draft = task_draft(&db);
        assert_eq!(draft["base_snapshot"]["last_progress_effective_sec"], 1500);
        assert_eq!(draft["base_snapshot"]["last_progress_at"], 9000);
        let mut stale = draft.clone();
        stale["base_snapshot"]["last_progress_effective_sec"] = Value::Null;
        assert!(db.write(|c| review_task(c, stale, false)).is_err());
        let before = snapshot(&db);
        db.write(|c| review_task(c, draft, false)).unwrap();
        let after = snapshot(&db);
        assert_eq!(after["step_sessions"], before["step_sessions"]);
        assert_eq!(after["tasks"][0]["stalled_replan_streak"], i64::from(extra));
    }
}

#[test]
fn reject_in_place_edits_and_execution_changes() {
    let db = goal_db();
    for change_cmd in [
        Change::TaskBackground {
            id: "task".into(),
            title: "新背景".into(),
        },
        Change::StepTitle {
            id: "a".into(),
            title: "新标题".into(),
        },
    ] {
        let draft = task_draft(&db);
        db.write(|c| change(c, change_cmd)).unwrap();
        let before = snapshot(&db);
        assert!(db.write(|c| review_task(c, draft, false)).is_err());
        assert_eq!(snapshot(&db), before);
    }
    let old = goal_draft(&db, 1000);
    db.write(|c| {
        change(
            c,
            Change::StageTitle {
                id: "future".into(),
                title: "新阶段名".into(),
            },
        )
    })
    .unwrap();
    let before = snapshot(&db);
    assert!(db.write(|c| review_goal(c, old, false)).is_err());
    assert_eq!(snapshot(&db), before);
    let g = goal_draft(&db, 1000);
    let t = task_draft(&db);
    db.write(|c| upsert(c, timer("a", 1))).unwrap();
    for running in [true, false] {
        if !running {
            db.write(|c| settle(c, segment("s"))).unwrap();
        }
        let before = snapshot(&db);
        assert!(db.write(|c| review_goal(c, g.clone(), false)).is_err());
        assert!(db.write(|c| review_task(c, t.clone(), false)).is_err());
        assert_eq!(snapshot(&db), before);
    }
    let t = task_draft(&db);
    let g = goal_draft(&db, 2000);
    db.write(|c| {
        change(
            c,
            Change::Complete {
                id: "b".into(),
                at: 1000,
            },
        )
    })
    .unwrap();
    assert!(db.write(|c| review_task(c, t, false)).is_err());
    assert!(db.write(|c| review_goal(c, g, false)).is_err());
}
#[test]
fn review_week_observation_and_durable_progress_reset() {
    let db = goal_db();
    for now in [WEEK + 1, WEEK + 2] {
        let draft = goal_draft(&db, now);
        db.write(|c| review_goal(c, draft, false)).unwrap();
        let d = snapshot(&db);
        assert_eq!(d["goals"][0]["stalled_replan_streak"], 0);
        assert_eq!(d["goals"][0]["replan_baseline_at"], now);
        assert_eq!(d["goals"][0]["weekly_budget_min"], 120);
    }
    let ack = json!({"id":"g","expected_baseline_at":WEEK+2,"now":WEEK+3,"revised_weekly_budget_min":100});
    db.write(|c| review_goal(c, ack.clone(), true)).unwrap();
    assert!(db.write(|c| review_goal(c, ack, true)).is_err());
    assert_eq!(snapshot(&db)["goals"][0]["replan_count"], 2);
    db.write(|c| {
        upsert(c, timer("a", 1))?;
        let mut p = segment("s");
        p.sessions[0].ended_at = 2 * WEEK;
        settle(c, p)
    })
    .unwrap();
    let g = goal_draft(&db, 2 * WEEK + 3);
    db.write(|c| review_goal(c, g, false)).unwrap();
    assert_eq!(snapshot(&db)["goals"][0]["stalled_replan_streak"], 1);
    db.write(|c| {
        upsert(c, timer("a", 2))?;
        let mut p = segment("s2");
        p.sessions[0].ended_at = now_ms();
        p.sessions[0].duration_sec = 3600;
        settle(c, p)
    })
    .unwrap();
    assert_eq!(snapshot(&db)["goals"][0]["stalled_replan_streak"], 0);
    for settle_step in [true, false] {
        db.write(|c|{
 c.execute_batch("UPDATE goals SET stalled_replan_streak=2;UPDATE tasks SET stalled_replan_streak=2;")?;
 if settle_step{
 upsert(c,timer("a",3))?;
 let mut p=segment("s3");p.completed_at=Some(9999);settle(c,p)
 }else{change(c,Change::Complete{id:"b".into(),at:9999})}
 }).unwrap();
        let d = snapshot(&db);
        assert_eq!(d["tasks"][0]["stalled_replan_streak"], 0);
        assert_eq!(d["goals"][0]["stalled_replan_streak"], 0);
    }
}
#[test]
fn external_material_identity_is_local_and_requires_explicit_relink() {
    let c = setup().0.into_inner().unwrap();
    c.execute_batch("ALTER TABLE material_library DROP COLUMN source_identity")
        .unwrap();
    let db = init(init(c).unwrap().0.into_inner().unwrap()).unwrap();
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&dir).unwrap();
    let file = dir.join("note.txt");
    std::fs::write(&file, "old").unwrap();
    let path = file.canonicalize().unwrap();
    let mut meta = json!({"id":"local","kind":"file","name":"note.txt","source_path":path});
    db.write(|c| put_material(c, &meta, false)).unwrap();
    // A pre-migration path is not evidence of what was originally selected.
    assert_eq!(
        snapshot(&db)["material_library"][0]["availability"],
        "missing"
    );
    meta["source_identity"] = json!(context::source_identity(&path).unwrap().1);
    db.write(|c| put_material(c, &meta, false)).unwrap();
    let mut backup = snapshot(&db);
    let row = &mut backup["material_library"][0];
    assert_eq!(row["availability"], "ready");
    assert!(row.get("source_identity").is_none() && row.get("source_path").is_none());
    std::fs::write(&file, "in-place edit").unwrap();
    assert_eq!(
        snapshot(&db)["material_library"][0]["availability"],
        "ready"
    );
    let moved = dir.join("moved.txt");
    std::fs::rename(&file, &moved).unwrap();
    assert_eq!(
        snapshot(&db)["material_library"][0]["availability"],
        "missing"
    );
    std::fs::rename(&moved, &file).unwrap();
    assert_eq!(
        snapshot(&db)["material_library"][0]["availability"],
        "missing"
    );
    db.write(|c| put_material(c, &meta, false)).unwrap();
    assert_eq!(
        snapshot(&db)["material_library"][0]["availability"],
        "ready"
    );
    backup["material_library"][0] = meta;
    db.write(|c| import_data(c, &backup)).unwrap();
    let stored = material(&db.0.lock().unwrap(), "local").unwrap().unwrap();
    assert!(stored["source_identity"].is_null() && stored["source_path"].is_null());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn profile_and_material_import_cannot_restore_authority() {
    let db = setup();
    let mut d = snapshot(&db);
    d["user_profile"]["role_stage"] = json!("学生");
    d["material_library"] = json!([
    {"id":"ref","name":"文档","kind":"file","summary":"C:\\Users\\Alice\\full","source_path":"C:\\private","managed_rel_path":"bad","image_data_url":"raw","preview_text":"raw","created_at":1},
    {"id":"note","name":"备忘","kind":"note","note_text":"重点\n-----BEGIN PRIVATE KEY-----\nprivate_chunk\n-----END PRIVATE KEY-----","created_at":2}
    ]);
    db.write(|c| import_data(c, &d)).unwrap();
    let data = snapshot(&db);
    assert_eq!(data["user_profile"]["role_stage"], "学生");
    let list = data["material_library"].as_array().unwrap();
    let file = list.iter().find(|v| v["id"] == "ref").unwrap();
    assert_eq!(file["availability"], "missing");
    assert!(file.get("source_path").is_none() && file.get("preview_text").is_none());
    assert!(!data.to_string().contains("private_chunk") && !data.to_string().contains("Alice"));
    let row = material(&db.0.lock().unwrap(), "ref").unwrap().unwrap();
    assert!(row["source_path"].is_null() && row["managed_rel_path"].is_null());
    d.as_object_mut().unwrap().remove("user_profile");
    d.as_object_mut().unwrap().remove("material_library");
    d["tasks"][0]
        .as_object_mut()
        .unwrap()
        .remove("expected_total_min");
    d["tasks"][0]
        .as_object_mut()
        .unwrap()
        .remove("replan_baseline_at");
    db.write(|c| import_data(c, &d)).unwrap();
    let data = snapshot(&db);
    assert!(
        data["tasks"][0]["replan_baseline_at"].is_null()
            && data["tasks"][0]["expected_total_min"].is_null()
    );
    assert_eq!(data["user_profile"]["coach_tone"], "warm");
}

fn continuation(db: &Db, kind: &str) -> Value {
    let (base, _) = continuation_snapshot(&db.0.lock().unwrap(), "task").unwrap();
    json!({"kind":kind,"id":"task","now":80000,"base_snapshot":base})
}
fn dialogue(i: i64) -> Value {
    json!([{"id":format!("u{i}"),"role":"user","content":"看看 C:\\Users\\Alice\\file","created_at":i},
        {"id":format!("r{i}"),"role":"assistant","content":"答".repeat(650),"created_at":i}])
}
#[test]
fn continuity_legacy_delete_restart_and_manual_reopen() {
    let c = setup().0.into_inner().unwrap();
    let columns = [
        "outline",
        "goal_note",
        "snoozed_date",
        "progress_state",
        "last_engaged_at",
        "last_adjustment_note",
        "plan_revision",
        "task_messages",
    ];
    for key in columns {
        c.execute_batch(&format!("ALTER TABLE tasks DROP COLUMN {key}"))
            .unwrap();
    }
    c.execute_batch("ALTER TABLE material_library DROP COLUMN linked_task_ids")
        .unwrap();
    let db = init(init(c).unwrap().0.into_inner().unwrap()).unwrap();
    let mut backup = snapshot(&db);
    assert!(backup["tasks"][0].get("progress_state").is_none());
    for key in columns {
        backup["tasks"][0].as_object_mut().unwrap().remove(key);
    }
    db.write(|c| import_data(c, &backup)).unwrap();
    db.write(|c| {
        change(
            c,
            Change::Complete {
                id: "a".into(),
                at: 10,
            },
        )
    })
    .unwrap();
    db.write(|c| change(c, Change::Delete { id: "b".into() }))
        .unwrap();
    let db = init(db.0.into_inner().unwrap()).unwrap();
    let base = continuation(&db, "finish_task");
    assert_eq!(base["base_snapshot"]["progress_state"], "active");
    assert_eq!(base["base_snapshot"]["completed_step_ids"], json!(["a"]));
    db.write(|c| change(c, Change::Delete { id: "a".into() }))
        .unwrap();
    assert_eq!(snapshot(&db)["tasks"][0]["status"], "active");
    db.write(|c| {
        change(
            c,
            Change::Add {
                id: "task".into(),
                step: step("c"),
            },
        )
    })
    .unwrap();
    db.write(|c| {
        change(
            c,
            Change::Complete {
                id: "c".into(),
                at: 20,
            },
        )
    })
    .unwrap();
    assert_eq!(snapshot(&db)["tasks"][0]["progress_state"], "completed");
    db.write(|c| {
        change(
            c,
            Change::Add {
                id: "task".into(),
                step: step("d"),
            },
        )
    })
    .unwrap();
    let t = &snapshot(&db)["tasks"][0];
    assert_eq!(t["plan_revision"], 6);
    assert_eq!(t["progress_state"], "active");
    assert_eq!(t["status"], "active");
}
#[test]
fn continuation_timer_versions_and_atomic_adjustment() {
    let db = setup();
    for (i, sec) in [0, 60].into_iter().enumerate() {
        let stale = continuation(&db, "finish_task");
        db.write(|c| upsert(c, timer("a", 1))).unwrap();
        db.write(|c| upsert(c, timer("a", 2))).unwrap();
        assert_eq!(snapshot(&db)["tasks"][0]["plan_revision"], 2 * i + 1);
        assert!(db.write(|c| continue_task(c, &stale)).is_err());
        let mut seg = segment(&format!("s{i}"));
        seg.sessions[0].duration_sec = sec;
        seg.sessions[0].deducted_for_distraction = sec > 0;
        db.write(|c| settle(c, seg)).unwrap();
        assert_eq!(snapshot(&db)["tasks"][0]["plan_revision"], 2 * i + 2);
        assert!(db.write(|c| continue_task(c, &stale)).is_err());
    }
    let mut adjust = continuation(&db, "adjust_remaining");
    adjust["steps"] = json!([{"id":"c","title":"第三步","est_minutes":4},{"id":"d","title":"第四步","est_minutes":5}]);
    adjust["messages"] = json!([dialogue(1)[0]]);
    let before = snapshot(&db);
    assert!(db.write(|c| continue_task(c, &adjust)).is_err());
    assert_eq!(snapshot(&db), before);
    adjust["messages"] = dialogue(1);
    db.write(|c| continue_task(c, &adjust)).unwrap();
    let d = snapshot(&db);
    assert_eq!(d["tasks"][0]["expected_total_min"], 9);
    assert_eq!(d["tasks"][0]["last_progress_effective_sec"], 0);
    assert_eq!(d["step_sessions"], before["step_sessions"]);
    assert_eq!(d["micro_steps"][0]["is_deleted"], true);
    assert_eq!(d["tasks"][0]["task_messages"].as_array().unwrap().len(), 2);
    assert!(!d.to_string().contains("Alice"));
    let mut stale = continuation(&db, "finish_task");
    stale["base_snapshot"]["outline_signature"] = json!("forged");
    assert!(db.write(|c| continue_task(c, &stale)).is_err());
    db.write(|c| {
        c.execute("UPDATE tasks SET status='pending_split'", [])?;
        Ok(())
    })
    .unwrap();
    assert!(continuation_snapshot(&db.0.lock().unwrap(), "task").is_err());
}
#[test]
fn continuity_segment_budget_consumption_and_history_lock() {
    let db = setup();
    let mut update = continuation(&db, "update_outline");
    let id = uuid::Uuid::new_v4().to_string();
    update["outline"] = json!([{"id":id,"title":"后续","status":"planned"}]);
    db.write(|c| continue_task(c, &update)).unwrap();
    db.write(|c| change(c, Change::Delete { id: "b".into() }))
        .unwrap();
    db.write(|c| upsert(c, timer("a", 1))).unwrap();
    let mut seg = segment("effort");
    seg.completed_at = Some(62000);
    seg.sessions[0].duration_sec = 61;
    db.write(|c| settle(c, seg)).unwrap();
    db.write(|c| {
        change(
            c,
            Change::SnoozeTaskForToday {
                payload: json!({"id":"task","snoozed_date":"2026-01-01"}),
            },
        )
    })
    .unwrap();
    let d = snapshot(&db);
    assert_eq!(d["tasks"][0]["progress_state"], "segment_done");
    assert_eq!(d["tasks"][0]["last_engaged_at"], 62000);
    let mut append = continuation(&db, "append_segment");
    assert_eq!(
        append["base_snapshot"]["outline_signature"],
        json!([[id, "后续", "planned"]]).to_string()
    );
    append["steps"] = json!([{"id":"c","title":"第三步","est_minutes":4},{"id":"d","title":"第四步","est_minutes":5}]);
    db.write(|c| continue_task(c, &append)).unwrap();
    let d = snapshot(&db);
    assert_eq!(d["micro_steps"][2]["sort_order"], 2);
    let t = &d["tasks"][0];
    assert_eq!(t["expected_total_min"], 11);
    assert_eq!(t["last_progress_effective_sec"], 61);
    assert_eq!(t["replan_baseline_at"], 80000);
    assert!(t["snoozed_date"].is_null());
    assert_eq!(t["outline"][0]["status"], "in_progress");
    for id in ["c", "d"] {
        db.write(|c| change(c, Change::Delete { id: id.into() }))
            .unwrap();
    }
    assert_eq!(snapshot(&db)["tasks"][0]["outline"][0]["status"], "planned");
    append["base_snapshot"] = continuation(&db, "append_segment")["base_snapshot"].clone();
    append["steps"][0]["id"] = json!("e");
    append["steps"][1]["id"] = json!("f");
    db.write(|c| continue_task(c, &append)).unwrap();
    for id in ["e", "f"] {
        db.write(|c| {
            change(
                c,
                Change::Complete {
                    id: id.into(),
                    at: 90000,
                },
            )
        })
        .unwrap();
    }
    let d = snapshot(&db);
    assert_eq!(d["tasks"][0]["outline"][0]["status"], "done");
    assert_eq!(d["tasks"][0]["status"], "completed");
    let mut update = continuation(&db, "update_outline");
    let new = json!({"id":uuid::Uuid::new_v4().to_string(),"title":"再来一段","status":"planned"});
    update["outline"] = json!([new]);
    assert!(db.write(|c| continue_task(c, &update)).is_err());
    update["outline"] = json!([d["tasks"][0]["outline"][0], new]);
    db.write(|c| continue_task(c, &update)).unwrap();
    assert_eq!(snapshot(&db)["tasks"][0]["progress_state"], "segment_done");
    let finish = continuation(&db, "finish_task");
    db.write(|c| continue_task(c, &finish)).unwrap();
    let backup = snapshot(&db);
    assert_eq!(backup["tasks"][0]["outline"][1]["status"], "skipped");
    db.write(|c| import_data(c, &backup)).unwrap();
    assert_eq!(snapshot(&db), backup);
}
#[test]
fn task_messages_cas_and_material_links_roundtrip() {
    let db = setup();
    db.write(|c|put_material(c,&json!({"id":"m","name":"文件","kind":"file","source_path":"C:/local","linked_task_ids":["task","task"]}),false)).unwrap();
    db.write(|c| {
        w1(
            c,
            Plan {
                id: "other".into(),
                title: "任务".into(),
                goal_note: Some("目标".into()),
                outline: vec![json!({"title":"后续","status":"done"})],
                linked_material_ids: vec!["m".into(), "m".into(), "missing".into()],
                steps: vec![step("c"), step("d")],
                ..Default::default()
            },
        )
    })
    .unwrap();
    let d = snapshot(&db);
    assert_eq!(d["tasks"][1]["outline"][0]["status"], "planned");
    assert_eq!(
        d["material_library"][0]["linked_task_ids"],
        json!(["task", "other"])
    );
    db.write(|c| delete_parent(c, "task", "other")).unwrap();
    assert_eq!(
        snapshot(&db)["material_library"][0]["linked_task_ids"],
        json!(["task"])
    );
    for i in 0..5 {
        db.write(|c| save_task_messages(c, &json!({"id":"task","messages":dialogue(i)})))
            .unwrap();
    }
    let mut d = snapshot(&db);
    let ms = &d["tasks"][0]["task_messages"];
    assert_eq!(ms.as_array().unwrap().len(), 8);
    assert_eq!(ms[0]["id"], "u1");
    assert_eq!(ms[1]["content"].as_str().unwrap().chars().count(), 600);
    let rollback = json!({"id":"task","messages":[],"restore":true,"expected_messages":ms});
    d["material_library"][0]["linked_task_ids"] = json!(["other", "missing", "task", "task"]);
    db.write(|c| import_data(c, &d)).unwrap();
    assert_eq!(
        snapshot(&db)["material_library"][0]["linked_task_ids"],
        json!(["task"])
    );
    assert!(material(&db.0.lock().unwrap(), "m").unwrap().unwrap()["source_path"].is_null());
    db.write(|c| save_task_messages(c, &rollback)).unwrap();
    assert!(db.write(|c| save_task_messages(c, &rollback)).is_err());
    let mut unsafe_pair = dialogue(9);
    unsafe_pair[1]["extra"] = json!({"password":"abc"});
    assert!(db
        .write(|c| save_task_messages(c, &json!({"id":"task","messages":unsafe_pair})))
        .is_err());
    assert_eq!(snapshot(&db)["tasks"][0]["task_messages"], json!([]));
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
                ..Default::default()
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
fn profile_migration_and_atomic_consolidation() {
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch("CREATE TABLE user_profile(id INTEGER PRIMARY KEY,role_stage TEXT,peak_periods TEXT,common_blockers TEXT,current_focus_note TEXT,coach_tone TEXT,completed_at INTEGER,updated_at INTEGER);
        INSERT INTO user_profile VALUES(1,'学生','[]','[]','','warm',1,1);").unwrap();
    let db = init(c).unwrap();
    let db = init(db.0.into_inner().unwrap()).unwrap();
    let mut p = snapshot(&db)["user_profile"].clone();
    assert_eq!(p["auto_consolidate_weekly"], true);
    assert!(p["pending_consolidation"].is_null());
    p["common_blockers"] = json!(["一", "二", "三", "四", "五", "六"]);
    p["auto_consolidate_weekly"] = json!(false);
    p["last_consolidate_attempt_at"] = json!(42);
    p["pending_consolidation"] = json!({"id":"proposal","summary":"合并"});
    let prefs = json!({"step_mode":"standard","step_preset":"custom","step_min_min":20,"step_max_min":40,"habits":[],"resistance":{}});
    db.write(|c| {
        profile(c, &p)?;
        db_save_execution_preferences(c, &prefs)
    })
    .unwrap();
    assert_eq!(snapshot(&db)["execution_preferences"], prefs);
    assert_eq!(snapshot(&db)["user_profile"], p);
    let mut done = p.clone();
    done["pending_consolidation"] = Value::Null;
    done["last_consolidated_at"] = json!(51);
    let commit = |topic: &str| {
        db.write(|c| change(c, Change::ApplyConsolidation {
        payload: json!({"profile":done,"remove_ids":[],"upsert":[{"id":"new","scope":"coping","topic":topic,"difficulty":"卡住","effective_strategy":"先写","use_count":1,"created_at":51,"updated_at":51}]})
    }))
    };
    assert!(commit("password: abc").is_err());
    assert_eq!(snapshot(&db)["user_profile"], p);
    commit("学习").unwrap();
    assert_eq!(snapshot(&db)["user_profile"], done);
    assert_eq!(snapshot(&db)["ai_memories"][0]["id"], "new");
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
                ..Default::default()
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
        14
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
    backup["thought_threads"][0]["stance"] = Value::Null;
    backup["thought_threads"][0]["stance_revision"] = json!(0);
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
fn thread_stance_roundtrip_and_invalid_import() {
    let c = setup().0.into_inner().unwrap();
    c.execute_batch(
        "ALTER TABLE thought_threads DROP COLUMN stance;
        ALTER TABLE thought_threads DROP COLUMN stance_revision;",
    )
    .unwrap();
    let db = init(init(c).unwrap().0.into_inner().unwrap()).unwrap();
    let mut t = thread(1);
    t["stance_revision"] = json!(3);
    t["stance"] =
        json!({"mode":"listen","note":"先听","source":"user","revision":3,"updated_at":5});
    db.write(|c| insert_thread(c, &t)).unwrap();
    let backup = snapshot(&db);
    assert_eq!(backup["thought_threads"][0]["stance"], t["stance"]);
    db.write(|c| import_data(c, &backup)).unwrap();
    let mut invalid = backup.clone();
    invalid["thought_threads"][0]["stance"]["mode"] = json!("unknown");
    assert!(db.write(|c| import_data(c, &invalid)).is_err());
    assert_eq!(snapshot(&db), backup);
    db.write(|c| c.execute_batch("UPDATE thought_threads SET stance='bad';"))
        .unwrap();
    let data = snapshot(&db);
    assert!(data["thought_threads"][0]["stance"].is_null());
    assert_eq!(data["thought_threads"][0]["stance_revision"], 0);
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
                    ..Default::default()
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
