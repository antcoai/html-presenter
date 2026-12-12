use deck::recent::{Recent, RecentItem, MAX_RECENT};
use deck::*;
use std::io::Write;
use std::path::{Path, PathBuf};

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("deck-test-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn make_zip(path: &Path, files: &[(&str, &str)]) {
    let f = std::fs::File::create(path).unwrap();
    let mut z = zip::ZipWriter::new(f);
    for (n, body) in files {
        z.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(body.as_bytes()).unwrap();
    }
    z.finish().unwrap();
}

#[test]
fn opens_zip_with_wrapper_folder() {
    let d = tmp("zip");
    let z = d.join("bai.zip");
    make_zip(&z, &[("bai/deck.json", r#"{"title":"Bài thử","slides":["a.html",{"file":"b.html","notes":"ghi chú"}]}"#), ("bai/a.html", "<h1>A</h1>"), ("bai/b.html", "<h1>B</h1>")]);
    let deck = open_package(&z, &d.join("cache")).unwrap();
    assert_eq!(deck.title, "Bài thử");
    assert_eq!(deck.slides.len(), 2);
    assert_eq!(deck.slides[1].notes, "ghi chú");
    assert!(deck.root.join("a.html").is_file());
    // mở lại: dùng thư mục đệm cũ
    let again = open_package(&z, &d.join("cache")).unwrap();
    assert_eq!(again.root, deck.root);
}

#[test]
fn rejects_zip_slip() {
    let d = tmp("slip");
    let z = d.join("xau.zip");
    make_zip(&z, &[("deck.json", r#"{"slides":["a.html"]}"#), ("../../thoat.txt", "x")]);
    let e = open_package(&z, &d.join("cache")).unwrap_err().to_string();
    assert!(e.contains("không an toàn"), "{e}");
    assert!(!d.join("thoat.txt").exists());
}

#[test]
fn rejects_other_files() {
    let d = tmp("other");
    std::fs::write(d.join("x.pdf"), "x").unwrap();
    assert!(open_package(&d.join("x.pdf"), &d).is_err());
}

#[test]
fn recent_dedupes_and_limits() {
    let d = tmp("recent");
    let f = d.join("recent.json");
    let mut r = Recent::load(&f);
    for i in 0..15 { r.push(RecentItem { path: format!("/p/{i}").into(), title: format!("B{i}"), slides: 1, opened_at: i }); }
    r.push(RecentItem { path: "/p/3".into(), title: "B3 mới".into(), slides: 2, opened_at: 99 });
    assert_eq!(r.items.len(), MAX_RECENT);
    assert_eq!(r.items[0].title, "B3 mới");
    assert_eq!(r.items.iter().filter(|x| x.path == Path::new("/p/3")).count(), 1);
    r.save(&f).unwrap();
    assert_eq!(Recent::load(&f).items, r.items);
}
