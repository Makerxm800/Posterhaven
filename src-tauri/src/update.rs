//! Silent updates from GitHub releases (Makerxm800/Posterhaven).
//! The repo may not exist yet: the check then fails honestly in plain
//! words. Download verifies size and SHA-256 digest when the release
//! provides one, installs silently where the platform allows, and
//! cleans the installer up afterwards. A real silent install is only
//! proven by the first real update on the user's PC.

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter};

pub const REPO: &str = "Makerxm800/Posterhaven";
pub const CURRENT: &str = env!("CARGO_PKG_VERSION");

#[derive(Serialize, Clone)]
pub struct UpdateInfo {
    pub available: bool,
    pub version: String,
    pub url: String,
    pub size: u64,
    pub digest: Option<String>,
    pub message: String,
}

pub fn compare_versions(a: &str, b: &str) -> std::cmp::Ordering {
    let parse = |s: &str| {
        s.trim_start_matches('v')
            .split('.')
            .map(|p| p.parse::<u64>().unwrap_or(0))
            .collect::<Vec<_>>()
    };
    let (pa, pb) = (parse(a), parse(b));
    for i in 0..3 {
        let (x, y) = (pa.get(i).copied().unwrap_or(0), pb.get(i).copied().unwrap_or(0));
        if x != y {
            return x.cmp(&y);
        }
    }
    std::cmp::Ordering::Equal
}

pub fn pick_asset<'a>(assets: &'a [serde_json::Value], platform: &str, arch: &str) -> Option<&'a serde_json::Value> {
    let name = |a: &serde_json::Value| a["name"].as_str().unwrap_or("").to_lowercase();
    let find = |pred: &dyn Fn(&str) -> bool| assets.iter().find(|a| pred(&name(a)));
    match platform {
        "windows" => {
            if arch == "x86" {
                find(&|n: &str| n.contains("x86") && !n.contains("x64") && n.ends_with(".exe"))
            } else {
                find(&|n: &str| n.contains("x64") && n.ends_with(".exe"))
                    .or_else(|| find(&|n: &str| n.contains("setup") && n.ends_with(".exe")))
            }
        }
        "macos" => {
            if arch == "arm64" {
                find(&|n: &str| (n.contains("arm64") || n.contains("aarch64")) && n.ends_with(".dmg"))
            } else {
                find(&|n: &str| (n.contains("x64") || n.contains("x86_64")) && n.ends_with(".dmg"))
                    .or_else(|| find(&|n: &str| n.ends_with(".dmg")))
            }
        }
        _ => find(&|n: &str| n.ends_with(".appimage")).or_else(|| find(&|n: &str| n.ends_with(".deb"))),
    }
}

fn platform_arch() -> (&'static str, &'static str) {
    let platform = if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    };
    let arch = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else if cfg!(target_arch = "x86") {
        "x86"
    } else {
        "x64"
    };
    (platform, arch)
}

#[tauri::command]
pub async fn check_update() -> Result<UpdateInfo, String> {
    let url = format!("https://api.github.com/repos/{REPO}/releases/latest");
    let client = reqwest::Client::builder()
        .user_agent("Posterhaven")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("no connection to GitHub ({e})"))?;
    if resp.status().as_u16() == 404 {
        return Ok(UpdateInfo {
            available: false,
            version: CURRENT.into(),
            url: String::new(),
            size: 0,
            digest: None,
            message: "No Posterhaven release is published on GitHub yet, so there is nothing to update to. You are on version 1.0.0.".into(),
        });
    }
    if !resp.status().is_success() {
        return Err(format!("GitHub answered {}", resp.status()));
    }
    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let tag = data["tag_name"].as_str().unwrap_or("").to_string();
    if compare_versions(&tag, CURRENT) != std::cmp::Ordering::Greater {
        return Ok(UpdateInfo {
            available: false,
            version: CURRENT.into(),
            url: String::new(),
            size: 0,
            digest: None,
            message: format!("You are on the latest version ({CURRENT})."),
        });
    }
    let assets = data["assets"].as_array().cloned().unwrap_or_default();
    let (platform, arch) = platform_arch();
    let asset = pick_asset(&assets, platform, arch)
        .ok_or_else(|| format!("Release {tag} has no installer for this computer ({platform} {arch})."))?;
    Ok(UpdateInfo {
        available: true,
        version: tag.trim_start_matches('v').to_string(),
        url: asset["browser_download_url"].as_str().unwrap_or("").to_string(),
        size: asset["size"].as_u64().unwrap_or(0),
        digest: asset["digest"].as_str().map(|s| s.to_string()),
        message: String::new(),
    })
}

#[tauri::command]
pub async fn download_and_install_update(
    app: AppHandle,
    url: String,
    size: u64,
    digest: Option<String>,
) -> Result<String, String> {
    if !url.starts_with("https://github.com/") {
        return Err("update URL is not from GitHub; refusing".into());
    }
    let filename = url.rsplit('/').next().unwrap_or("posterhaven-update").to_string();
    let dest: PathBuf = std::env::temp_dir().join(&filename);
    let client = reqwest::Client::builder()
        .user_agent("Posterhaven")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("download failed: GitHub answered {}", resp.status()));
    }
    let total = if size > 0 { size } else { resp.content_length().unwrap_or(0) };
    let mut file = std::fs::File::create(&dest).map_err(|e| e.to_string())?;
    let mut stream = resp.bytes_stream();
    let mut done: u64 = 0;
    let mut hasher = Sha256::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| {
            let _ = std::fs::remove_file(&dest);
            e.to_string()
        })?;
        hasher.update(&chunk);
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        done += chunk.len() as u64;
        if total > 0 {
            let _ = app.emit("update-progress", (done * 100 / total) as u32);
        }
    }
    drop(file);
    if size > 0 && done != size {
        let _ = std::fs::remove_file(&dest);
        return Err(format!("downloaded size {done} does not match release size {size}; partial file deleted"));
    }
    if let Some(d) = digest {
        let expected = d.trim().trim_start_matches("sha256:").to_lowercase();
        let actual = format!("{:x}", hasher.finalize());
        if actual != expected {
            let _ = std::fs::remove_file(&dest);
            return Err("downloaded file failed its SHA-256 check; deleted, current version untouched".into());
        }
    }
    install_and_relaunch(&app, &dest)
}

fn install_and_relaunch(app: &AppHandle, installer: &PathBuf) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        // NSIS silent install, then relaunch. The installer replaces the
        // app in place (same folder/architecture); settings survive.
        std::process::Command::new(installer)
            .args(["/S"])
            .spawn()
            .map_err(|e| format!("could not start the silent installer: {e}"))?;
        let app = app.clone();
        let installer = installer.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(6));
            let _ = std::fs::remove_file(&installer);
            app.exit(0);
        });
        return Ok("Installing silently; Posterhaven will restart.".into());
    }
    #[cfg(target_os = "macos")]
    {
        // Honest fallback: macOS cannot silently replace a running .app
        // from a .dmg, so open the disk image for a drag-install.
        std::process::Command::new("open")
            .arg(installer)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok("Opened the update disk image — drag Posterhaven into Applications to finish.".into());
    }
    #[cfg(target_os = "linux")]
    {
        if let Ok(current) = std::env::var("APPIMAGE") {
            let current = PathBuf::from(current);
            std::fs::copy(installer, &current).map_err(|e| e.to_string())?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&current, std::fs::Permissions::from_mode(0o755));
            }
            let _ = std::fs::remove_file(installer);
            std::process::Command::new(&current).spawn().map_err(|e| e.to_string())?;
            app.exit(0);
            return Ok("Updated and relaunched.".into());
        }
        std::process::Command::new("xdg-open")
            .arg(installer)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok("Opened the update package for your package manager to install.".into());
    }
    #[allow(unreachable_code)]
    Err("unsupported platform".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn version_compare() {
        assert_eq!(compare_versions("v1.1.0", "1.0.0"), std::cmp::Ordering::Greater);
        assert_eq!(compare_versions("1.0.0", "v1.0.0"), std::cmp::Ordering::Equal);
        assert_eq!(compare_versions("v0.9.9", "1.0.0"), std::cmp::Ordering::Less);
    }
    #[test]
    fn asset_pick() {
        let assets = vec![
            serde_json::json!({"name":"Posterhaven_1.1.0_x64-setup.exe"}),
            serde_json::json!({"name":"Posterhaven_1.1.0_x86-setup.exe"}),
            serde_json::json!({"name":"Posterhaven_1.1.0_arm64.dmg"}),
            serde_json::json!({"name":"Posterhaven_1.1.0_amd64.AppImage"}),
        ];
        assert_eq!(pick_asset(&assets, "windows", "x64").unwrap()["name"], "Posterhaven_1.1.0_x64-setup.exe");
        assert_eq!(pick_asset(&assets, "windows", "x86").unwrap()["name"], "Posterhaven_1.1.0_x86-setup.exe");
        assert_eq!(pick_asset(&assets, "macos", "arm64").unwrap()["name"], "Posterhaven_1.1.0_arm64.dmg");
        assert_eq!(pick_asset(&assets, "linux", "x64").unwrap()["name"], "Posterhaven_1.1.0_amd64.AppImage");
    }
}
