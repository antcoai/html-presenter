//! Tìm Chrome/Chromium trên máy.

use std::path::{Path, PathBuf};

/// Thứ tự: biến OPENDECK_CHROME, rồi tên lệnh trong PATH (google-chrome, chromium…), rồi chỗ cài quen thuộc
/// trên Windows và macOS.
pub fn find_chrome() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("OPENDECK_CHROME").map(PathBuf::from) {
        if p.is_file() {
            return Some(p);
        }
    }
    let names: &[&str] = if cfg!(windows) {
        &["chrome.exe", "msedge.exe"]
    } else {
        &["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome", "microsoft-edge"]
    };
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            for n in names {
                let p = dir.join(n);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    let mut fixed: Vec<PathBuf> = Vec::new();
    if cfg!(windows) {
        for var in ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"] {
            if let Some(base) = std::env::var_os(var).map(PathBuf::from) {
                fixed.push(base.join(r"Google\Chrome\Application\chrome.exe"));
                fixed.push(base.join(r"Chromium\Application\chrome.exe"));
                fixed.push(base.join(r"Microsoft\Edge\Application\msedge.exe"));
            }
        }
    } else if cfg!(target_os = "macos") {
        let apps = [
            "Google Chrome.app/Contents/MacOS/Google Chrome",
            "Chromium.app/Contents/MacOS/Chromium",
            "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ];
        for a in apps {
            fixed.push(Path::new("/Applications").join(a));
            if let Some(h) = std::env::var_os("HOME") {
                fixed.push(Path::new(&h).join("Applications").join(a));
            }
        }
    } else {
        fixed.extend(["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "/opt/google/chrome/chrome"].map(PathBuf::from));
    }
    fixed.into_iter().find(|p| p.is_file())
}
