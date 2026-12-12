//! Lời dặn hệ thống cho AI, chuẩn slide, và tạo bộ slide mới từ khuôn (chuyển từ src/ai/prompt.js).
//! Khuôn chuan/template được nhúng vào thư viện lúc biên dịch (build.rs).

use crate::util::slug;
use std::path::{Path, PathBuf};

include!(concat!(env!("OUT_DIR"), "/template.rs"));

/// Lời dặn hệ thống, y nguyên bản JS.
pub const SYSTEM: &str = include_str!("system_prompt.txt");
const REFERENCE: &str = include_str!("../chuan/reference.md");

fn slide(f: &str) -> String {
    let rel = format!("slides/{f}");
    TEMPLATE.iter().find(|(p, _)| *p == rel).map(|(_, b)| String::from_utf8_lossy(b).into_owned()).unwrap_or_default()
}

/// Chuẩn slide HTML: tài liệu + mã nguồn các slide mẫu (công cụ get_standard).
pub fn standard() -> String {
    [
        REFERENCE.to_string(),
        format!("# Slide mẫu: nội dung 3 thẻ\n{}", slide("03-ba-y-chinh.html")),
        format!("# Slide mẫu: số liệu + tiến độ\n{}", slide("04-so-lieu.html")),
        format!("# Slide mẫu: bìa\n{}", slide("01-bia.html")),
        format!("# Slide mẫu: cảm ơn\n{}", slide("05-cam-on.html")),
    ]
    .join("\n\n")
}

/// Chép khuôn ra thư mục `dst`.
pub fn copy_template(dst: &Path) -> std::io::Result<()> {
    for (rel, bytes) in TEMPLATE {
        let p = dst.join(rel);
        std::fs::create_dir_all(p.parent().unwrap())?;
        std::fs::write(p, bytes)?;
    }
    Ok(())
}

/// Thư mục bộ slide mới (tên không trùng) trong `parent`, đã chép khuôn chuẩn 5 slide.
pub fn new_deck_dir(parent: &Path, name: &str) -> std::io::Result<PathBuf> {
    let base = Some(slug(name)).filter(|s| !s.is_empty()).unwrap_or_else(|| "bo-slide".into());
    let mut dir = parent.join(&base);
    let mut k = 1;
    while dir.exists() {
        k += 1;
        dir = parent.join(format!("{base}-{k}"));
    }
    copy_template(&dir)?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn khuon_va_chuan() {
        assert!(SYSTEM.starts_with("Bạn là trợ lý làm slide ngay trong app HTML Presenter."));
        assert!(SYSTEM.ends_with("bắt chước đúng cấu trúc slide sẵn có của bộ đó."));
        let s = standard();
        assert!(s.contains("# Slide mẫu: bìa\n<!") || s.contains("# Slide mẫu: bìa\n"));
        assert!(TEMPLATE.iter().any(|(p, _)| *p == "assets/fonts/bvp-1.woff2"));
        let d = tempfile::tempdir().unwrap();
        let a = new_deck_dir(d.path(), "Bộ thử").unwrap();
        let b = new_deck_dir(d.path(), "Bộ thử").unwrap();
        let c = new_deck_dir(d.path(), "!!!").unwrap();
        assert_eq!(a, d.path().join("bo-thu"));
        assert_eq!(b, d.path().join("bo-thu-2"));
        assert_eq!(c, d.path().join("bo-slide"));
        assert!(a.join("assets/config.js").is_file() && a.join("slides/05-cam-on.html").is_file());
    }
}
