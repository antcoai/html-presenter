use deck::*;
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

#[test]
fn config_js_concat_and_transition() {
    let c = read_config("// x\nwindow.DECK = { title: 'A\\'b', 'org': \"\\u00e1\", n: -1.5, };\nwindow.SLIDES = [\n  { file: \"1.html\", notes: 'a' + \"b\", transition: 'zoom', transitionDuration: 9 }, // c\n];").unwrap();
    assert_eq!(c.title.as_deref(), Some("A'b"));
    assert_eq!(c.slides[0].notes, "ab");
    assert_eq!(c.slides[0].transition.as_deref(), Some("zoom"));
    assert_eq!(c.slides[0].transition_duration, Some(5.0));
    assert!(read_config("window.SLIDES = [{file: 'a' + b}]").is_err());
}

#[test]
fn titles_and_notes_from_html() {
    let root = std::env::temp_dir().join(format!("deck-mini-notes-{}", std::process::id()));
    std::fs::create_dir_all(root.join("slides")).unwrap();
    std::fs::write(root.join("deck.json"), r#"{"slides":[{"file":"slides/a.html"},{"file":"slides/b.html","title":" B ","notes":" n "}]}"#).unwrap();
    std::fs::write(root.join("slides/a.html"), "<title>01 · Mở đầu — X</title><aside class=\"notes\">Chào <b>bạn</b></aside>").unwrap();
    std::fs::write(root.join("slides/b.html"), "<p>x</p>").unwrap();
    let d = load(&root).unwrap();
    assert_eq!((d.slides[0].title.as_str(), d.slides[0].notes.as_str()), ("Mở đầu", "Chào bạn"));
    assert_eq!((d.slides[1].title.as_str(), d.slides[1].notes.as_str()), ("B", "n"));
    assert!(!d.uses_config_js());
    std::fs::remove_dir_all(&root).ok();
}
