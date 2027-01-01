//! Outside window frame follows the theme: dark mode gets a dark frame
//! all around, light gets a light one, styles tint it, Device follows
//! the OS (the frontend resolves the scheme and sends concrete colors).
//! Windows: DWM caption/border/text colors + immersive dark mode.
//! macOS/Linux: native window appearance + background color, so there
//! is never a white flash over a dark app.

use tauri::{Theme, WebviewWindow};

pub fn parse_hex(hex: &str) -> Option<(u8, u8, u8)> {
    let h = hex.trim().trim_start_matches('#');
    if h.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&h[0..2], 16).ok()?;
    let g = u8::from_str_radix(&h[2..4], 16).ok()?;
    let b = u8::from_str_radix(&h[4..6], 16).ok()?;
    Some((r, g, b))
}

/// COLORREF is 0x00BBGGRR.
#[cfg(target_os = "windows")]
fn colorref(hex: &str) -> Option<u32> {
    let (r, g, b) = parse_hex(hex)?;
    Some((r as u32) | ((g as u32) << 8) | ((b as u32) << 16))
}

pub fn apply_frame_theme(
    window: &WebviewWindow,
    scheme: &str,
    titlebar: &str,
    border: &str,
    text: &str,
    bg: &str,
) {
    let dark = scheme != "light";
    let _ = window.set_theme(Some(if dark { Theme::Dark } else { Theme::Light }));
    if let Some((r, g, b)) = parse_hex(bg) {
        let _ = window.set_background_color(Some(tauri::window::Color(r, g, b, 255)));
    }
    #[cfg(target_os = "windows")]
    apply_dwm(window, dark, titlebar, border, text);
    #[cfg(not(target_os = "windows"))]
    let _ = (titlebar, border, text);
}

#[cfg(target_os = "windows")]
fn apply_dwm(window: &WebviewWindow, dark: bool, titlebar: &str, border: &str, text: &str) {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR,
        DWMWA_USE_IMMERSIVE_DARK_MODE,
    };
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = hwnd.0 as windows_sys::Win32::Foundation::HWND;
    unsafe {
        let dark_flag: i32 = if dark { 1 } else { 0 };
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
            &dark_flag as *const i32 as *const core::ffi::c_void,
            std::mem::size_of::<i32>() as u32,
        );
        for (attr, hex) in [
            (DWMWA_CAPTION_COLOR, titlebar),
            (DWMWA_BORDER_COLOR, border),
            (DWMWA_TEXT_COLOR, text),
        ] {
            if let Some(color) = colorref(hex) {
                DwmSetWindowAttribute(
                    hwnd,
                    attr as u32,
                    &color as *const u32 as *const core::ffi::c_void,
                    std::mem::size_of::<u32>() as u32,
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_hex_colors() {
        assert_eq!(parse_hex("#0d141f"), Some((13, 20, 31)));
        assert_eq!(parse_hex("e2edf7"), Some((226, 237, 247)));
        assert_eq!(parse_hex("#fff"), None);
        assert_eq!(parse_hex(""), None);
        assert_eq!(parse_hex("#zzzzzz"), None);
    }
}
