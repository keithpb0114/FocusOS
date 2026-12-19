use crate::monotonic_clock::get_monotonic_ms as now;
use serde::{Deserialize, Serialize};
use std::{
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Emitter};

#[derive(Deserialize)]
pub struct Config {
    token: u64,
    watch_distraction: bool,
    idle_pause_sec: u64,
    distraction_keywords: Vec<String>,
    distraction_processes: Vec<String>,
    guard_grace_sec: u64,
}

#[derive(Clone, Serialize)]
struct Hit {
    matched_target: String,
    match_type: &'static str,
}

fn browser(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "chrome.exe"
            | "msedge.exe"
            | "firefox.exe"
            | "brave.exe"
            | "opera.exe"
            | "arc.exe"
            | "360chrome.exe"
            | "360se.exe"
            | "vivaldi.exe"
            | "browser.exe"
            | "qqbrowser.exe"
    )
}
fn classify(config: &Config, process: &str, title: &str) -> Option<Hit> {
    if let Some(name) = config
        .distraction_processes
        .iter()
        .find(|n| n.eq_ignore_ascii_case(process))
    {
        return Some(Hit {
            matched_target: name.clone(),
            match_type: "process",
        });
    }
    if !browser(process) {
        return None;
    }
    let title = title.to_lowercase();
    config
        .distraction_keywords
        .iter()
        .find(|k| !k.is_empty() && title.contains(&k.to_lowercase()))
        .map(|k| Hit {
            matched_target: k.clone(),
            match_type: "keyword",
        })
}

#[derive(Default)]
struct Counter {
    ranges: Vec<(u64, u64)>,
    work: Option<u64>,
}
impl Counter {
    // None is an unknown or FocusOS window, never evidence of continuous work.
    fn sample(&mut self, start: u64, end: u64, distracted: Option<bool>) -> u64 {
        let cutoff = end.saturating_sub(300_000);
        self.ranges.retain(|&(_, b)| b > cutoff);
        if let Some((a, _)) = self.ranges.first_mut() {
            *a = (*a).max(cutoff);
        }
        if distracted == Some(false) {
            if end - *self.work.get_or_insert(start) >= 15_000 {
                self.ranges.clear();
            }
        } else {
            self.work = None;
            if distracted == Some(true) {
                match self.ranges.last_mut() {
                    Some((_, b)) if *b == start => *b = end,
                    _ => self.ranges.push((start.max(cutoff), end)),
                }
            }
        }
        self.ranges.iter().map(|(a, b)| b - a).sum::<u64>() / 1000
    }
}

#[cfg(windows)]
mod os {
    use super::*;
    use std::collections::BTreeSet;
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HWND, LPARAM},
        System::{SystemInformation::GetTickCount, Threading::*},
        UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
    };
    fn process(hwnd: HWND) -> Option<(String, u32)> {
        unsafe {
            let mut pid = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == 0 || pid == std::process::id() {
                return None;
            }
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return None;
            }
            let mut path = vec![0u16; 32768];
            let mut len = path.len() as u32;
            let ok = QueryFullProcessImageNameW(h, 0, path.as_mut_ptr(), &mut len);
            CloseHandle(h);
            if ok == 0 {
                return None;
            }
            let path = String::from_utf16_lossy(&path[..len as usize]);
            Some((path.rsplit('\\').next()?.to_ascii_lowercase(), pid))
        }
    }
    pub fn sample(config: &Config) -> Option<Option<Hit>> {
        unsafe {
            let hwnd = GetForegroundWindow();
            let (name, pid) = process(hwnd)?;
            let mut title = [0u16; 2048];
            let n = if browser(&name) {
                GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32)
            } else {
                0
            };
            let hit = classify(
                config,
                &name,
                &String::from_utf16_lossy(&title[..n as usize]),
            );
            if hit.is_none() {
                crate::win32_poc::remember(hwnd as usize, pid);
            }
            Some(hit)
        }
    }
    pub fn idle() -> Option<u32> {
        let mut info = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        unsafe {
            if GetLastInputInfo(&mut info) == 0 {
                None
            } else {
                Some(GetTickCount().wrapping_sub(info.dwTime))
            }
        }
    }
    pub fn list() -> Vec<String> {
        unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> i32 {
            if IsWindowVisible(hwnd) != 0 {
                if let Some((name, _)) = process(hwnd) {
                    (*(data as *mut BTreeSet<String>)).insert(name);
                }
            }
            1
        }
        let mut names = BTreeSet::<String>::new();
        unsafe {
            EnumWindows(Some(visit), &mut names as *mut _ as LPARAM);
        }
        names.into_iter().collect()
    }
}
#[cfg(not(windows))]
mod os {
    pub fn list() -> Vec<String> {
        vec![]
    }
    pub fn sample(_: &super::Config) -> Option<Option<super::Hit>> {
        None
    }
    pub fn idle() -> Option<u32> {
        None
    }
}

enum Mode {
    Watch(Config),
    Wait(u64, u64),
    Off,
}
impl Mode {
    // Only pause_distraction_watch arms return detection after the timer pauses.
    fn take_idle(&mut self, idle: impl FnOnce() -> Option<u32>) -> Option<(u64, u64)> {
        let Self::Watch(c) = self else { return None };
        if c.idle_pause_sec == 0 {
            return None;
        }
        let seconds = u64::from(idle()?) / 1000;
        if seconds < c.idle_pause_sec {
            return None;
        }
        let token = c.token;
        *self = Self::Off;
        Some((token, seconds))
    }
}
static CONTROL: Mutex<Option<mpsc::Sender<Mode>>> = Mutex::new(None);

fn worker(app: AppHandle, rx: mpsc::Receiver<Mode>) {
    let mut mode = Mode::Off;
    let mut counter = Counter::default();
    let mut last = now();
    loop {
        let cmd = match mode {
            Mode::Off => rx.recv().ok(),
            _ => match rx.recv_timeout(Duration::from_secs(2)) {
                Ok(m) => Some(m),
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
                Err(mpsc::RecvTimeoutError::Timeout) => None,
            },
        };
        if let Some(next) = cmd {
            mode = next;
            last = now();
            counter = Counter::default();
            continue;
        }
        let end = now();
        if let Some((token, seconds)) = mode.take_idle(os::idle) {
            let _ = app.emit(
                "guard:idle_detected",
                serde_json::json!({"token":token,"end":end,"seconds":seconds}),
            );
            continue;
        }
        match &mode {
            Mode::Off => return,
            Mode::Wait(token, threshold_ms) => {
                if os::idle().is_some_and(|ms| u64::from(ms) < *threshold_ms) {
                    let _ = app.emit("guard:user_returned", token);
                    mode = Mode::Off;
                }
            }
            Mode::Watch(c) => {
                let token = c.token;
                if !c.watch_distraction {
                    continue;
                }
                let sample = os::sample(c);
                let seconds = counter.sample(last, end, sample.as_ref().map(Option::is_some));
                if let Some(hit) = sample.flatten().filter(|_| seconds >= c.guard_grace_sec) {
                    let _=app.emit("guard:distraction_detected",serde_json::json!({"token":token,"hit":hit,"seconds":seconds,"end":end,"ranges":counter.ranges}));
                    mode = Mode::Off;
                }
            }
        }
        last = end;
    }
}
#[tauri::command]
pub fn start_foreground_watch(app: AppHandle, config: Config) {
    let mut control = CONTROL.lock().unwrap();
    let tx = control.get_or_insert_with(|| {
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || worker(app, rx));
        tx
    });
    let _ = tx.send(Mode::Watch(config));
}
#[tauri::command]
pub fn stop_foreground_watch() {
    if let Some(tx) = CONTROL.lock().unwrap().as_ref() {
        let _ = tx.send(Mode::Off);
    }
}
#[tauri::command]
pub fn pause_distraction_watch(wait_token: Option<u64>, threshold_ms: Option<u64>) {
    if let Some(tx) = CONTROL.lock().unwrap().as_ref() {
        let mode = match (wait_token, threshold_ms) {
            (Some(token), Some(ms)) if ms > 0 => Mode::Wait(token, ms),
            _ => Mode::Off,
        };
        let _ = tx.send(mode);
    }
}
#[tauri::command]
pub fn list_running_processes() -> Vec<String> {
    os::list()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn idle_detection_disarms_until_frontend_pause() {
        let mut mode = Mode::Watch(Config {
            token: 42,
            watch_distraction: false,
            idle_pause_sec: 60,
            guard_grace_sec: 45,
            distraction_keywords: vec![],
            distraction_processes: vec![],
        });
        assert_eq!(mode.take_idle(|| Some(59_999)), None);
        assert_eq!(mode.take_idle(|| Some(60_000)), Some((42, 60)));
        assert!(matches!(mode, Mode::Off));
        assert_eq!(mode.take_idle(|| panic!("must wait for pause")), None);
    }

    #[test]
    fn browser_only_and_no_title_in_hit() {
        let c = Config {
            token: 1,
            watch_distraction: true,
            idle_pause_sec: 0,
            guard_grace_sec: 45,
            distraction_keywords: vec!["Bili".into()],
            distraction_processes: vec!["game.exe".into()],
        };
        let title = "private text BILIBILI";
        assert!(classify(&c, "word.exe", title).is_none());
        assert!(classify(&c, "mygame.exe", title).is_none());
        assert_eq!(
            classify(&c, "GAME.EXE", title).unwrap().match_type,
            "process"
        );
        assert_eq!(
            serde_json::to_value(classify(&c, "MSedge.exe", title)).unwrap(),
            serde_json::json!({"matched_target":"Bili","match_type":"keyword"})
        );
    }
    #[test]
    fn sliding_and_continuous_work() {
        let mut c = Counter::default();
        assert_eq!(c.sample(0, 20_000, Some(true)), 20);
        assert_eq!(c.sample(20_000, 310_000, None), 10);
        assert_eq!(c.sample(310_000, 320_000, Some(true)), 10);
        assert_eq!(c.sample(320_000, 334_000, Some(false)), 10);
        c.sample(334_000, 336_000, None);
        assert_eq!(c.sample(336_000, 350_000, Some(false)), 10);
        assert_eq!(c.sample(350_000, 351_000, Some(false)), 0);
    }
}
