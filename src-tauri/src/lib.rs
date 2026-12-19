mod context_reader;
mod credential_store;
mod db;
mod foreground_watch;
mod monotonic_clock;
mod privacy;
mod win32_poc;

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

use tauri_plugin_notification::NotificationExt;

static RUNNING: AtomicBool = AtomicBool::new(false);
static EXITING: AtomicBool = AtomicBool::new(false);

fn show_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

fn snap_axis(value: i32, origin: i32, extent: u32, length: u32, scale: f64) -> i32 {
    let far = origin + extent.saturating_sub(length) as i32;
    let value = value.clamp(origin, far);
    let threshold = (24.0 * scale).round() as i32;
    if value - origin < threshold {
        origin
    } else if far - value < threshold {
        far
    } else {
        value
    }
}

fn fits_axis(value: i32, origin: i32, extent: u32, length: u32) -> bool {
    value >= origin && value.abs_diff(origin) <= extent.saturating_sub(length) && length <= extent
}

fn ensure_pill_visible(pill: &tauri::WebviewWindow) -> tauri::Result<()> {
    let pos = pill.outer_position()?;
    let size = pill.outer_size()?;
    if !pill.available_monitors()?.iter().any(|m| {
        let a = m.work_area();
        fits_axis(pos.x, a.position.x, a.size.width, size.width)
            && fits_axis(pos.y, a.position.y, a.size.height, size.height)
    }) {
        if let Some(m) = pill.primary_monitor()? {
            let a = m.work_area();
            let margin = (16.0 * m.scale_factor()).round() as u32;
            pill.set_position(tauri::PhysicalPosition::new(
                a.position.x + a.size.width.saturating_sub(size.width + margin) as i32,
                a.position.y + margin.min(a.size.height.saturating_sub(size.height)) as i32,
            ))?;
        }
    }
    Ok(())
}

#[test]
fn pill_bounds_and_scaled_snap() {
    assert!(fits_axis(-300, -1920, 1920, 300));
    assert!(!fits_axis(-299, -1920, 1920, 300));
    assert!(!fits_axis(-1, 0, 1920, 300));
    assert_eq!(snap_axis(4000, -1920, 1920, 300, 1.0), -300);
    assert_eq!(snap_axis(-4000, 0, 1920, 300, 1.0), 0);
    assert_eq!(snap_axis(35, 0, 1920, 300, 1.0), 35);
    assert_eq!(snap_axis(35, 0, 1920, 300, 1.5), 0);
    assert_eq!(snap_axis(35, 0, 200, 300, 1.5), 0);
}

#[tauri::command]
fn show_focus_pill(app: AppHandle) -> Result<(), String> {
    let pill = app.get_webview_window("focus-pill").ok_or("微条不可用")?;
    ensure_pill_visible(&pill).map_err(|e| e.to_string())?;
    win32_poc::show_no_activate(&pill).map_err(|e| e.to_string())
}

#[tauri::command]
fn hide_focus_pill(app: AppHandle) -> Result<(), String> {
    let pill = app.get_webview_window("focus-pill").ok_or("微条不可用")?;
    win32_poc::hide(&pill).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_main(app: AppHandle) {
    show_main(&app)
}

#[tauri::command]
fn resize_focus_pill(window: tauri::WebviewWindow, height: f64) -> tauri::Result<()> {
    if window.label() != "focus-pill" {
        return Ok(());
    }
    let pill = window;
    let Some(m) = pill.current_monitor()? else {
        return Ok(());
    };
    let a = m.work_area();
    let mut pos = pill.outer_position()?;
    let size = tauri::PhysicalSize::new(
        ((620.0 * m.scale_factor()).round() as u32).min(a.size.width),
        ((height.clamp(64.0, 132.0) * m.scale_factor()).round() as u32).min(a.size.height),
    );
    pos.x = pos.x.clamp(
        a.position.x,
        a.position.x + (a.size.width - size.width) as i32,
    );
    pos.y = pos.y.clamp(
        a.position.y,
        a.position.y + (a.size.height - size.height) as i32,
    );
    if pos != pill.outer_position()? {
        pill.set_position(pos)?;
    }
    pill.set_size(size)
}

#[tauri::command]
fn snap_pill(window: tauri::WebviewWindow) -> tauri::Result<()> {
    if window.label() == "focus-pill" {
        if let Some(m) = window.current_monitor()?.or(window.primary_monitor()?) {
            let mut pos = window.outer_position()?;
            let area = m.work_area();
            let size = window.outer_size()?;
            let scale = m.scale_factor();
            let x = snap_axis(pos.x, area.position.x, area.size.width, size.width, scale);
            let y = snap_axis(pos.y, area.position.y, area.size.height, size.height, scale);
            if x != pos.x || y != pos.y {
                pos.x = x;
                pos.y = y;
                window.set_position(pos)?;
            }
        }
    }
    Ok(())
}
#[tauri::command]
fn set_pullback_card(app: AppHandle, visible: bool, editing: bool) -> Result<(), String> {
    let card = app
        .get_webview_window("pullback-card")
        .ok_or("拉回卡不可用")?;
    let update = || -> tauri::Result<()> {
        if !visible {
            return win32_poc::hide(&card);
        }
        win32_poc::set_window_focusable(&card, editing)?;
        card.set_size(tauri::LogicalSize::new(
            490.,
            if editing { 610. } else { 420. },
        ))?;
        card.center()?;
        if editing {
            card.show()?;
            card.set_focus()
        } else {
            win32_poc::show_no_activate(&card)
        }
    };
    update().map_err(|e| e.to_string())
}
#[tauri::command]
fn update_tray(app: AppHandle, running: bool) {
    RUNNING.store(running, Ordering::Relaxed);
    if let Some(icon) = app.tray_by_id("focusos") {
        let _ = icon.set_tooltip(Some(if running {
            "FocusOS · 专注中"
        } else {
            "FocusOS · 空闲"
        }));
    }
}
#[tauri::command]
fn send_fallback_notification(app: AppHandle, message: String) -> Result<(), String> {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::Shell::*;
        let mut state = 0;
        if SHQueryUserNotificationState(&mut state) == 0
            && !matches!(
                state,
                QUNS_RUNNING_D3D_FULL_SCREEN | QUNS_BUSY | QUNS_PRESENTATION_MODE
            )
        {
            return Ok(());
        }
    }
    app.notification()
        .builder()
        .title("FocusOS")
        .body(message)
        .show()
        .map_err(|e| e.to_string())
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
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_main(app)
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(db::init(rusqlite::Connection::open(
                dir.join("focusos.db"),
            )?)?);
            app.manage(context_reader::ContextRegistry::default());
            let menu = MenuBuilder::new(app)
                .text("main", "显示主窗")
                .text("pill", "切换悬浮微条")
                .text("guard", "暂停/恢复轻提醒")
                .separator()
                .text("exit", "退出应用")
                .build()?;
            TrayIconBuilder::with_id("focusos")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("FocusOS · 空闲")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                })
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "main" => show_main(app),
                    "guard" => {
                        let _ = app.emit("tray:guard", ());
                    }
                    "pill" if RUNNING.load(Ordering::Relaxed) => {
                        if let Some(pill) = app.get_webview_window("focus-pill") {
                            if win32_poc::is_visible(&pill).unwrap_or(false) {
                                let _ = win32_poc::hide(&pill);
                            } else {
                                let _ = win32_poc::show_no_activate(&pill);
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
            if window.label() == "main" {
                if let WindowEvent::DragDrop(drop) = event {
                    use tauri::DragDropEvent::*;
                    match drop {
                        Enter { .. } => {
                            let _ = window.emit("context:drag_hover", true);
                        }
                        Leave | Drop { .. } => {
                            let _ = window.emit("context:drag_hover", false);
                        }
                        _ => {}
                    }
                    if let Drop { paths, .. } = drop {
                        context_reader::dropped(window.app_handle(), paths.clone());
                    }
                }
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                if !EXITING.load(Ordering::SeqCst) {
                    api.prevent_close();
                    if window.label() == "pullback-card" {
                        let _ = window.app_handle().emit("card:close", ());
                    } else if window.label() == "focus-pill" {
                        if let Some(pill) = window.app_handle().get_webview_window("focus-pill") {
                            let _ = win32_poc::hide(&pill);
                        }
                    } else {
                        let _ = window.hide();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_main,
            snap_pill,
            resize_focus_pill,
            context_reader::set_context_drop_target,
            context_reader::pick_context_files,
            context_reader::pick_context_folder,
            context_reader::register_context_paste,
            context_reader::register_context_image_bytes,
            context_reader::list_context_entries,
            context_reader::read_context_excerpt,
            context_reader::search_context_text,
            context_reader::revoke_context_sources,
            context_reader::relink_library_material,
            set_pullback_card,
            update_tray,
            send_fallback_notification,
            foreground_watch::start_foreground_watch,
            foreground_watch::stop_foreground_watch,
            foreground_watch::pause_distraction_watch,
            foreground_watch::list_running_processes,
            credential_store::cred_get_api_key,
            credential_store::cred_set_api_key,
            credential_store::cred_delete_api_key,
            show_focus_pill,
            hide_focus_pill,
            win32_poc::capture_last_work_window,
            win32_poc::restore_work_window,
            monotonic_clock::get_monotonic_ms,
            exit_app,
            db::db_load_state,
            db::db_import_data,
            db::db_clear_plaintext_api_key,
            db::db_quick_start,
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
