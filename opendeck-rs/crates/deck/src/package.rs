//! Mở gói slide: thư mục, hoặc .zip/.hpdeck (giải nén an toàn vào thư mục đệm rồi đọc).

use crate::{load, Deck, DeckError};
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};

/// Giới hạn khi giải nén gói do người khác gửi (chống "bom zip").
pub const MAX_FILES: usize = 5000;
pub const MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;

pub fn is_package_file(p: &Path) -> bool {
    matches!(p.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref(), Some("zip" | "hpdeck"))
}

/// Thư mục đệm cho một file zip: đổi khi file đổi (đường dẫn + cỡ + thời điểm sửa).
fn cache_for(zip: &Path, cache_dir: &Path) -> PathBuf {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    zip.hash(&mut h);
    if let Ok(m) = std::fs::metadata(zip) {
        m.len().hash(&mut h);
        if let Ok(t) = m.modified() { t.hash(&mut h); }
    }
    cache_dir.join(format!("{:016x}", h.finish()))
}

pub fn extract_zip(zip: &Path, dest: &Path) -> Result<(), DeckError> {
    let bad = |m: String| DeckError::Bad(m);
    let f = std::fs::File::open(zip).map_err(|e| DeckError::Io(zip.display().to_string(), e))?;
    let mut a = zip::ZipArchive::new(f).map_err(|e| bad(format!("File zip hỏng: {e}")))?;
    if a.len() > MAX_FILES { return Err(bad(format!("Gói có quá nhiều file (>{MAX_FILES})."))) }
    let tmp = dest.with_extension("part");
    let _ = std::fs::remove_dir_all(&tmp);
    let mut total = 0u64;
    for i in 0..a.len() {
        let mut e = a.by_index(i).map_err(|e| bad(format!("File zip hỏng: {e}")))?;
        let Some(rel) = e.enclosed_name() else { return Err(bad(format!("Gói chứa đường dẫn không an toàn: {}", e.name()))) };
        let out = tmp.join(rel);
        if e.is_dir() { std::fs::create_dir_all(&out).map_err(|x| DeckError::Io(out.display().to_string(), x))?; continue }
        if let Some(p) = out.parent() { std::fs::create_dir_all(p).map_err(|x| DeckError::Io(p.display().to_string(), x))?; }
        let mut buf = Vec::new();
        (&mut e).take(MAX_BYTES - total + 1).read_to_end(&mut buf).map_err(|x| DeckError::Io(out.display().to_string(), x))?;
        total += buf.len() as u64;
        if total > MAX_BYTES { let _ = std::fs::remove_dir_all(&tmp); return Err(bad("Gói giải nén ra quá lớn (>2 GB).".into())) }
        std::fs::write(&out, buf).map_err(|x| DeckError::Io(out.display().to_string(), x))?;
    }
    let _ = std::fs::remove_dir_all(dest);
    std::fs::rename(&tmp, dest).map_err(|x| DeckError::Io(dest.display().to_string(), x))
}

/// Mở thư mục gói, hoặc file .zip/.hpdeck (giải nén vào `cache_dir`, dùng lại nếu file chưa đổi).
pub fn open_package(path: &Path, cache_dir: &Path) -> Result<Deck, DeckError> {
    if path.is_dir() { return load(path) }
    if !is_package_file(path) { return Err(DeckError::Bad("Chỉ mở được thư mục gói slide hoặc file .zip / .hpdeck.".into())) }
    let dest = cache_for(path, cache_dir);
    if !dest.is_dir() { extract_zip(path, &dest)?; }
    load(&dest)
}
