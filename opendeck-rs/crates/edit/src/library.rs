//! Thư viện slide của một người: các gói mở gần đây + các gói trong thư mục riêng.
//! Xoá gói = chuyển vào `.thung-rac`. Chuyển từ src/lib/library.js.

use deck::recent::RecentItem;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const TRASH: &str = ".thung-rac";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LibraryItem {
    pub path: PathBuf,
    pub title: String,
    /// số slide (gói zip chưa mở: lấy từ danh sách gần đây)
    pub count: usize,
    /// lần sửa gần nhất, mili giây kể từ 1970 (0 nếu không đọc được)
    pub at: f64,
    /// nằm trong thư mục riêng của người dùng (xoá được)
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub own: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub missing: bool,
}

pub fn is_deck(d: &Path) -> bool {
    d.join("deck.json").exists() || d.join("assets").join("config.js").exists()
}

fn mtime_ms(p: &Path) -> Option<f64> {
    let m = std::fs::metadata(p).ok()?.modified().ok()?;
    Some(m.duration_since(UNIX_EPOCH).ok()?.as_secs_f64() * 1000.0)
}

fn info(p: &Path) -> Option<LibraryItem> {
    let mut at = mtime_ms(p)?;
    let d = deck::load(p).ok()?;
    for s in &d.slides {
        if let Some(t) = mtime_ms(&d.root.join(&s.file)) {
            at = at.max(t);
        }
    }
    Some(LibraryItem { path: p.to_path_buf(), title: d.title, count: d.slides.len(), at, own: false, missing: false })
}

/// Gói trong `dir` (thư mục riêng) + gói mở gần đây; mới sửa trước.
pub fn library(recent: &[RecentItem], dir: &Path) -> Vec<LibraryItem> {
    let mut out: Vec<LibraryItem> = Vec::new();
    let mut subs: Vec<_> = std::fs::read_dir(dir).map(|r| r.flatten().collect()).unwrap_or_default();
    subs.sort_by_key(|e| e.file_name());
    for e in subs {
        let p = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        if !p.is_dir() || name.starts_with('.') || !is_deck(&p) { continue }
        if let Some(mut it) = info(&p) {
            it.own = true;
            out.push(it);
        }
    }
    for r in recent {
        if out.iter().any(|o| o.path == r.path) { continue }
        let base = LibraryItem { path: r.path.clone(), title: r.title.clone(), count: r.slides, at: 0.0, own: false, missing: false };
        if !r.path.exists() {
            out.push(LibraryItem { missing: true, ..base });
            continue;
        }
        let it = if r.path.is_dir() { info(&r.path).unwrap_or(base) } else { LibraryItem { at: mtime_ms(&r.path).unwrap_or(0.0), ..base } };
        out.push(it);
    }
    out.sort_by(|a, b| b.at.partial_cmp(&a.at).unwrap_or(std::cmp::Ordering::Equal));
    out
}

fn now_ms() -> u128 {
    std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

/// Chuyển gói trong thư mục riêng vào thùng rác. → false nếu không phải gói của mình.
pub fn trash(dir: &Path, p: &Path) -> std::io::Result<bool> {
    let abs = |x: &Path| -> PathBuf { std::path::absolute(x).unwrap_or_else(|_| x.to_path_buf()) };
    let p = abs(p);
    let dir = abs(dir);
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if p.parent() != Some(dir.as_path()) || name.is_empty() || name.starts_with('.') || !p.exists() {
        return Ok(false);
    }
    let t = dir.join(TRASH);
    std::fs::create_dir_all(&t)?;
    std::fs::rename(&p, t.join(format!("{name}-{}", now_ms())))?;
    Ok(true)
}

/// `remove-deck`: quên khỏi danh sách gần đây, chuyển gói (nếu là của mình) vào thùng rác,
/// trả lại thư viện mới. App tự đóng bộ slide đang mở nếu trùng đường dẫn.
pub fn remove_deck(recent: &mut deck::recent::Recent, dir: &Path, p: &Path) -> std::io::Result<Vec<LibraryItem>> {
    recent.forget(p);
    trash(dir, p)?;
    Ok(library(&recent.items, dir))
}
