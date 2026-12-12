//! Thư viện của người dùng (port `src/lib/library.js` và phần liệt kê video của `video/service.js`).

use crate::prefs::RecentItem;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const TRASH: &str = ".thung-rac";

#[derive(Debug, Clone, PartialEq)]
pub struct DeckItem {
    pub path: PathBuf,
    pub title: String,
    pub count: usize,
    /// thời điểm sửa gần nhất (ms), 0 nếu không rõ
    pub at: u64,
    /// nằm trong thư mục riêng của app (xoá = chuyển vào thùng rác)
    pub own: bool,
    pub missing: bool,
    pub zip: bool,
}

pub fn is_deck(d: &Path) -> bool { d.join("deck.json").is_file() || d.join("assets/config.js").is_file() }

fn mtime_ms(p: &Path) -> u64 {
    std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn info(p: &Path) -> Option<DeckItem> {
    let d = deck::load(p).ok()?;
    let mut at = mtime_ms(p);
    for s in &d.slides { at = at.max(mtime_ms(&d.root.join(&s.file))) }
    Some(DeckItem { path: p.to_path_buf(), title: d.title, count: d.slides.len(), at, own: false, missing: false, zip: false })
}

/// Gói trong thư mục riêng + các gói mở gần đây, mới sửa trước.
pub fn library(recent: &[RecentItem], dir: &Path) -> Vec<DeckItem> {
    let mut out: Vec<DeckItem> = Vec::new();
    let mut seen: HashMap<PathBuf, ()> = HashMap::new();
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().into_owned();
            if !p.is_dir() || name.starts_with('.') || !is_deck(&p) { continue }
            if let Some(mut i) = info(&p) { i.own = true; seen.insert(p.clone(), ()); out.push(i) }
        }
    }
    for r in recent {
        if seen.contains_key(&r.path) { continue }
        seen.insert(r.path.clone(), ());
        let zip = deck::is_package_file(&r.path);
        if !r.path.exists() {
            out.push(DeckItem { path: r.path.clone(), title: r.title.clone(), count: r.count, at: 0, own: false, missing: true, zip });
        } else if r.path.is_dir() {
            out.push(info(&r.path).unwrap_or(DeckItem { path: r.path.clone(), title: r.title.clone(), count: r.count, at: 0, own: false, missing: false, zip }));
        } else {
            out.push(DeckItem { path: r.path.clone(), title: r.title.clone(), count: r.count, at: mtime_ms(&r.path), own: false, missing: false, zip });
        }
    }
    out.sort_by(|a, b| b.at.cmp(&a.at));
    out
}

/// Chuyển gói trong thư mục riêng vào thùng rác. → false nếu không phải gói của mình.
pub fn trash(dir: &Path, p: &Path) -> std::io::Result<bool> {
    let (Ok(dir), Ok(p)) = (dir.canonicalize(), p.canonicalize()) else { return Ok(false) };
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if p.parent() != Some(dir.as_path()) || name.starts_with('.') { return Ok(false) }
    let t = dir.join(TRASH);
    std::fs::create_dir_all(&t)?;
    let ms = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    std::fs::rename(&p, t.join(format!("{name}-{ms}")))?;
    Ok(true)
}

#[derive(Debug, Clone, PartialEq)]
pub struct VideoItem {
    pub id: String,
    pub dir: PathBuf,
    pub title: String,
    pub deck_title: String,
    pub count: usize,
    pub status: String,
    pub progress: f64,
    pub created_at: u64,
    pub duration: f64,
    pub bytes: u64,
    pub error: String,
    pub has_poster: bool,
}

fn valid_id(s: &str) -> bool { s.len() >= 6 && s.len() <= 40 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') }

/// Danh sách video (mỗi video một thư mục có meta.json), mới nhất trước.
pub fn videos(dir: &Path) -> Vec<VideoItem> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else { return out };
    for e in rd.flatten() {
        let id = e.file_name().to_string_lossy().into_owned();
        if !valid_id(&id) { continue }
        let Ok(s) = std::fs::read_to_string(e.path().join("meta.json")) else { continue };
        let Ok(m) = serde_json::from_str::<serde_json::Value>(&s) else { continue };
        let st = |k: &str| m.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let num = |k: &str| m.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
        out.push(VideoItem {
            id: id.clone(), dir: e.path(), title: st("title"), deck_title: st("deckTitle"),
            count: m.get("slides").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0),
            status: st("status"), progress: num("progress"), created_at: num("createdAt") as u64,
            duration: num("duration"), bytes: num("bytes") as u64, error: st("error"),
            has_poster: e.path().join("poster.jpg").is_file(),
        });
    }
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    out
}

/// "21:59 11/12/26"
pub fn when(ms: u64) -> String {
    if ms == 0 { return String::new() }
    let secs = (ms / 1000) as i64 + local_offset_secs();
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let (y, m, d) = civil(days);
    format!("{:02}:{:02} {:02}/{:02}/{:02}", rem / 3600, rem / 60 % 60, d, m, y % 100)
}

fn local_offset_secs() -> i64 {
    // múi giờ máy; không có thì UTC+7
    std::env::var("OPENDECK_TZ_OFFSET").ok().and_then(|v| v.parse().ok()).unwrap_or_else(|| {
        #[cfg(unix)]
        { std::process::Command::new("date").arg("+%z").output().ok().and_then(|o| String::from_utf8(o.stdout).ok()).and_then(|s| {
            let s = s.trim(); let sign = if s.starts_with('-') { -1 } else { 1 };
            let n: i64 = s.trim_start_matches(['+', '-']).parse().ok()?; Some(sign * ((n / 100) * 3600 + (n % 100) * 60)) }).unwrap_or(7 * 3600) }
        #[cfg(not(unix))]
        { 7 * 3600 }
    })
}

/// Ngày dương lịch từ số ngày kể từ 1970-01-01.
fn civil(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + if m <= 2 { 1 } else { 0 }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn date_format() {
        std::env::set_var("OPENDECK_TZ_OFFSET", "25200");
        assert_eq!(when(1797031064952), "06:17 12/12/26");
        assert_eq!(when(0), "");
    }

    #[test]
    fn lists_own_and_recent_and_trashes() {
        let root = std::env::temp_dir().join(format!("od-lib-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let own = root.join("decks/a");
        std::fs::create_dir_all(&own).unwrap();
        std::fs::write(own.join("deck.json"), r#"{"title":"Bộ A","slides":["1.html"]}"#).unwrap();
        std::fs::write(own.join("1.html"), "<h1>1</h1>").unwrap();
        let rec = vec![RecentItem { path: root.join("mat"), title: "Mất".into(), count: 2 }, RecentItem { path: own.clone(), title: "x".into(), count: 9 }];
        let l = library(&rec, &root.join("decks"));
        assert_eq!(l.len(), 2);
        assert!(l[0].own && l[0].title == "Bộ A" && l[0].count == 1);
        assert!(l[1].missing);
        assert!(!trash(&root.join("decks"), &root.join("mat")).unwrap());
        assert!(trash(&root.join("decks"), &own).unwrap());
        assert!(!own.exists());
        assert_eq!(std::fs::read_dir(root.join("decks").join(TRASH)).unwrap().count(), 1);
    }

    #[test]
    fn reads_video_meta() {
        let root = std::env::temp_dir().join(format!("od-vid-{}", std::process::id()));
        let v = root.join("abc123def456");
        std::fs::create_dir_all(&v).unwrap();
        std::fs::write(v.join("meta.json"), r#"{"title":"V","slides":[1,2],"status":"done","createdAt":5,"duration":61.5,"bytes":1000}"#).unwrap();
        std::fs::create_dir_all(root.join("tts")).unwrap();
        let l = videos(&root);
        assert_eq!(l.len(), 1);
        assert_eq!((l[0].count, l[0].status.as_str(), l[0].duration), (2, "done", 61.5));
    }
}
