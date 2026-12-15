use std::{sync::OnceLock, time::Instant};

#[tauri::command]
pub fn get_monotonic_ms() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}
