//! Posterhaven — a free, open-source design maker (Tauri v2 + Rust).
//! Rust backend: local state persistence, file export, window frame
//! theme, free-space checks, tray, silent updates. Frontend: vanilla
//! HTML/CSS/JS in ../src. Designs never leave the user's PC.

mod frame;
mod update;

use std::path::PathBuf;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WebviewUrl, WebviewWindowBuilder,
};

fn state_path(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("posterhaven"))
        .join("state.json")
}

#[tauri::command]
fn load_state(app: AppHandle) -> Option<String> {
    std::fs::read_to_string(state_path(&app)).ok()
}

#[tauri::command]
fn save_state(app: AppHandle, data: String) -> Result<(), String> {
    let path = state_path(&app);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // Write-then-rename so a crash never leaves a half-written library.
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, &data).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    let mut table = [255u8; 256];
    for (i, c) in b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
        .iter()
        .enumerate()
    {
        table[*c as usize] = i as u8;
    }
    let bytes: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    for chunk in bytes.chunks(4) {
        let mut vals = [0u8; 4];
        let mut pad = 0;
        for (i, b) in chunk.iter().enumerate() {
            if *b == b'=' {
                pad += 1;
            } else {
                vals[i] = table[*b as usize];
                if vals[i] == 255 {
                    return Err("invalid base64".into());
                }
            }
        }
        let n = ((vals[0] as u32) << 18)
            | ((vals[1] as u32) << 12)
            | ((vals[2] as u32) << 6)
            | vals[3] as u32;
        out.push((n >> 16) as u8);
        if pad < 2 {
            out.push((n >> 8) as u8);
        }
        if pad < 1 {
            out.push(n as u8);
        }
    }
    Ok(out)
}

#[tauri::command]
fn write_file(path: Option<String>, base64: String) -> Result<String, String> {
    let bytes = base64_decode(&base64)?;
    let dest = match path {
        Some(p) if !p.is_empty() => PathBuf::from(p),
        _ => return Err("no destination chosen".into()),
    };
    if let Some(dir) = dest.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&dest, &bytes).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
fn set_frame_theme(
    window: tauri::WebviewWindow,
    scheme: String,
    titlebar: String,
    border: String,
    text: String,
    bg: String,
) {
    frame::apply_frame_theme(&window, &scheme, &titlebar, &border, &text, &bg);
}

#[tauri::command]
fn free_space(app: AppHandle) -> Option<u64> {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let _ = std::fs::create_dir_all(&dir);
    free_space_at(&dir)
}

#[cfg(unix)]
fn free_space_at(dir: &PathBuf) -> Option<u64> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let c = CString::new(dir.as_os_str().as_bytes()).ok()?;
    unsafe {
        let mut stat: libc::statvfs = std::mem::zeroed();
        if libc::statvfs(c.as_ptr(), &mut stat) != 0 {
            return None;
        }
        Some(stat.f_bavail as u64 * stat.f_frsize as u64)
    }
}

#[cfg(windows)]
fn free_space_at(dir: &PathBuf) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    let wide: Vec<u16> = dir
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut free: u64 = 0;
    let ok = unsafe {
        windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if ok != 0 {
        Some(free)
    } else {
        None
    }
}

#[tauri::command]
fn clear_cache(app: AppHandle) -> Result<(), String> {
    // Bounded cache: temp update installers + webview cache dir contents.
    let tmp = std::env::temp_dir();
    if let Ok(entries) = std::fs::read_dir(&tmp) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_lowercase();
            if name.starts_with("posterhaven") && (name.ends_with(".exe") || name.ends_with(".dmg") || name.ends_with(".appimage")) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    if let Ok(cache) = app.path().app_cache_dir() {
        let _ = std::fs::remove_dir_all(&cache);
    }
    Ok(())
}

#[tauri::command]
fn set_tray_visible(app: AppHandle, visible: bool) {
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_visible(visible);
    }
}

fn demo_init_script() -> String {
    match std::env::var("POSTERHAVEN_DEMO") {
        Ok(mode) if !mode.is_empty() => {
            let safe: String = mode.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
            format!("window.__PH_DEMO = \"{safe}\";")
        }
        _ => String::new(),
    }
}

/// Light theme ids from the frontend's style list (src/core.js). The
/// themes themselves are the picker: settings carry one `themePick`
/// (a style id, or "device" for the follows-your-system card).
const LIGHT_THEME_IDS: [&str; 6] = ["paper", "sky", "rose", "ice", "mint", "lavender"];

fn state_is_light(state: &str) -> bool {
    // A picked light theme paints light. The Device card's scheme is
    // only known to the webview (prepaint.js handles that paint), and
    // legacy saves from the old mode picker still count.
    if LIGHT_THEME_IDS.iter().any(|id| {
        state.contains(&format!("\"themePick\":\"{id}\""))
            || state.contains(&format!("\"themePick\": \"{id}\""))
    }) {
        return true;
    }
    !state.contains("\"themePick\"")
        && (state.contains("\"mode\":\"light\"") || state.contains("\"mode\": \"light\""))
}

fn saved_scheme_is_light(app: &AppHandle) -> bool {
    // Pre-paint background matching the saved scheme: no white flash.
    std::fs::read_to_string(state_path(app))
        .map(|s| state_is_light(&s))
        .unwrap_or(false)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            write_file,
            set_frame_theme,
            free_space,
            clear_cache,
            set_tray_visible,
            update::check_update,
            update::download_and_install_update
        ])
        .setup(|app| {
            let light = saved_scheme_is_light(app.handle());
            let (mut width, mut height) = (1440.0, 900.0);
            if let Ok(size) = std::env::var("POSTERHAVEN_WINDOW") {
                if let Some((w, h)) = size.split_once('x') {
                    width = w.parse().unwrap_or(width);
                    height = h.parse().unwrap_or(height);
                }
            }
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Posterhaven")
                .inner_size(width, height)
                .min_inner_size(980.0, 620.0)
                .decorations(false)
                .background_color(if light {
                    tauri::window::Color(250, 243, 234, 255)
                } else {
                    tauri::window::Color(23, 19, 16, 255)
                })
                .initialization_script(demo_init_script())
                .build()?;

            // Tray with the real Posterhaven icon.
            let open = MenuItem::with_id(app, "open", "Open Posterhaven", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let mut tray = TrayIconBuilder::with_id("main")
                .menu(&menu)
                .tooltip("Posterhaven")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            let _ = tray.build(app);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Posterhaven");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn prepaint_light_detection() {
        // New model: the picked theme card decides.
        assert!(state_is_light(r#"{"settings":{"themePick":"paper"}}"#));
        assert!(state_is_light(r#"{"settings":{"themePick": "lavender"}}"#));
        assert!(!state_is_light(r#"{"settings":{"themePick":"haven"}}"#));
        assert!(!state_is_light(r#"{"settings":{"themePick":"device"}}"#));
        // A dark pick wins over a stale legacy mode field.
        assert!(!state_is_light(
            r#"{"settings":{"themePick":"midnight","mode":"light"}}"#
        ));
        // Legacy mode-picker saves still pre-paint correctly.
        assert!(state_is_light(r#"{"settings":{"mode":"light"}}"#));
        assert!(!state_is_light(r#"{"settings":{"mode":"dark"}}"#));
        assert!(!state_is_light("{}"));
    }

    #[test]
    fn base64_roundtrip() {
        assert_eq!(base64_decode("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(base64_decode("UE5H").unwrap(), b"PNG");
        assert!(base64_decode("!!!").is_err());
    }
}
