mod db;
mod monotonic_clock;
mod win32_poc;

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

static EXITING: AtomicBool = AtomicBool::new(false);

fn show_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

#[tauri::command]
fn show_focus_pill(app: AppHandle) -> Result<(), String> {
    let pill = app.get_webview_window("focus-pill").ok_or("微条不可用")?;
    win32_poc::show(&pill).map_err(|e| e.to_string())
}

#[tauri::command]
fn hide_focus_pill(app: AppHandle) -> Result<(), String> {
    let pill = app.get_webview_window("focus-pill").ok_or("微条不可用")?;
    win32_poc::hide(&pill).map_err(|e| e.to_string())
}

#[tauri::command]
fn exit_app(app: AppHandle) {
    app.dialog()
        .message("确定退出 FocusOS 吗？")
        .title("FocusOS")
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |confirmed| {
            if confirmed {
                EXITING.store(true, Ordering::SeqCst);
                app.exit(0);
            }
        });
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show_main(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(db::init(rusqlite::Connection::open(dir.join("focusos.db"))?)?);
            let menu = MenuBuilder::new(app)
                .text("main", "显示主窗")
                .text("pill", "切换悬浮微条")
                .separator()
                .text("exit", "退出应用")
                .build()?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("FocusOS")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event {
                        show_main(tray.app_handle());
                    }
                })
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "main" => show_main(app),
                    "pill" => {
                        if let Some(pill) = app.get_webview_window("focus-pill") {
                            if win32_poc::is_visible(&pill).unwrap_or(false) {
                                let _ = win32_poc::hide(&pill);
                            } else {
                                let _ = win32_poc::show(&pill);
                            }
                        }
                    }
                    "exit" => exit_app(app.clone()),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if !EXITING.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            show_focus_pill,
            hide_focus_pill,
            win32_poc::capture_last_work_window,
            win32_poc::restore_work_window,
            monotonic_clock::get_monotonic_ms,
            exit_app,
            db::db_load_state,
            db::db_commit_w1_single_task,
            db::db_commit_w2_split,
            db::db_change,
            db::db_upsert_active_timer,
            db::db_settle_timer_sessions,
            db::db_save_settings,
            db::db_append_debug_log,
            db::db_clear_debug_logs,
            db::db_clear_business_data,
        ])
        .run(tauri::generate_context!())
        .expect("FocusOS 启动失败");
}
