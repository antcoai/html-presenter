use deck_mini::*;
use std::path::Path;

const DEMO: &str = "/tmp/claude-1000/s/369824198760/scratchpad/bc/demo";

#[test]
fn loads_demo() {
    if !Path::new(DEMO).exists() { eprintln!("bỏ qua: không có bộ slide mẫu"); return; }
    let d = load(Path::new(DEMO)).unwrap();
    assert_eq!(d.slides.len(), 22);
    assert_eq!(d.size, (1920, 1080));
    assert!(d.slides[0].file.ends_with(".html"));
    assert!(d.slides[0].file.starts_with("slides/"));
}

#[test]
fn resolve_blocks_traversal() {
    let root = std::env::temp_dir().join("deck-mini-resolve");
    std::fs::create_dir_all(root.join("assets")).unwrap();
    assert!(resolve(&root, "../etc/passwd").is_none());
    assert!(resolve(&root, "assets/%2e%2e/%2e%2e/etc/passwd").is_none());
    assert!(resolve(&root, "/abs/../../x").is_none());
    assert_eq!(resolve(&root, "assets/deck.css?v=2"), Some(root.join("assets/deck.css")));
}

#[test]
fn config_js_parse() {
    let src = r#"/* chú thích */
window.DECK = { title: "Bài 'thử'", org: `Đơn vị` };
// dòng chú thích
window.SLIDES = [
  { file: "01-bia.html", title: "Bìa", notes: "dòng 1\ndòng \"2\"", },
  { "file": '02.html', title: `Hai` },
];"#;
    let c = read_config(src).unwrap();
    assert_eq!(c.title.as_deref(), Some("Bài 'thử'"));
    assert_eq!(c.slides.len(), 2);
    assert_eq!(c.slides[0].title, "Bìa");
    assert_eq!(c.slides[0].notes, "dòng 1\ndòng \"2\"");
    assert_eq!(c.slides[1].file, "02.html");
}

#[test]
fn config_js_rejects_code() {
    assert!(read_config("window.SLIDES = [{ file: f() }];").is_err());
    assert!(read_config("window.SLIDES = [{ file: `a${x}` }];").is_err());
}

#[test]
fn mime_types() {
    assert_eq!(mime(Path::new("a.HTML")), "text/html; charset=utf-8");
    assert_eq!(mime(Path::new("f.woff2")), "font/woff2");
    assert_eq!(mime(Path::new("x.wasm")), "application/wasm");
}
