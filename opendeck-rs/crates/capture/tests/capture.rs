//! Kiểm tra máy chủ tạm (không cần Chrome) và chụp bằng Chrome thật (#[ignore], chạy bằng
//! `cargo test -p capture -- --ignored`; bộ slide lấy từ OPENDECK_TEST_DECK nếu có).

use capture::*;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn tmp(name: &str) -> PathBuf {
    let base = std::env::var_os("OPENDECK_TEST_TMP").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    let d = base.join(format!("{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn mini_deck(dir: &Path, extra: &str) -> deck::Deck {
    std::fs::create_dir_all(dir.join("slides")).unwrap();
    std::fs::write(dir.join("deck.json"), r#"{"title":"Thử","size":[800,450],"slides":[{"file":"slides/a.html","title":"A","notes":"ghi chú"},{"file":"slides/b.html"}]}"#).unwrap();
    std::fs::write(dir.join("slides/a.html"), format!("<!doctype html><html><head><style>body{{margin:0;background:#fff}}h1{{font:700 60px sans-serif;position:absolute;left:40px;top:40px;margin:0}}</style></head><body><h1>Xin chào Việt Nam</h1><p style=\"position:absolute;left:40px;top:200px;font:24px sans-serif;margin:0\">Dòng thứ hai</p><aside class=\"notes\">BÍ MẬT</aside>{extra}</body></html>")).unwrap();
    std::fs::write(dir.join("slides/b.html"), "<!doctype html><body style='background:#c00'><div style='font:40px sans-serif;color:#fff'>Slide B</div></body>").unwrap();
    deck::load(dir).unwrap()
}

async fn get(base: &str, path: &str) -> String {
    let hostport = base.trim_start_matches("http://").split('/').next().unwrap().to_string();
    let mut s = tokio::net::TcpStream::connect(hostport).await.unwrap();
    s.write_all(format!("GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes()).await.unwrap();
    let mut out = Vec::new();
    s.read_to_end(&mut out).await.unwrap();
    String::from_utf8_lossy(&out).into_owned()
}

#[tokio::test]
async fn server_only_serves_deck() {
    let d = tmp("srv");
    std::fs::write(d.join("secret.txt"), "khong-duoc-lo").unwrap();
    let root = d.join("deck");
    let dk = mini_deck(&root, "");
    let srv = DeckServer::start(&dk.root).await.unwrap();
    let path = srv.base.splitn(4, '/').nth(3).unwrap().to_string();
    let p = format!("/{path}");
    let ok = get(&srv.base, &format!("{p}d/slides/a.html")).await;
    assert!(ok.starts_with("HTTP/1.1 200"), "{ok}");
    assert!(ok.contains("aside.notes{display:none!important}</style></head>"));
    for bad in ["d/../secret.txt", "d/%2e%2e/secret.txt", "d/slides/../../secret.txt"] {
        let r = get(&srv.base, &format!("{p}{bad}")).await;
        assert!(r.starts_with("HTTP/1.1 404"), "{bad}: {r}");
    }
    // sai mã bí mật
    let r = get(&srv.base, "/deadbeef/d/slides/a.html").await;
    assert!(r.starts_with("HTTP/1.1 404"));
    let _ = std::fs::remove_dir_all(d);
}

#[test]
fn jpeg_size_reads_sof() {
    // SOI, APP0 (len 4), SOF0 h=0x0102 w=0x0304
    let b = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0, 0, 0xFF, 0xC0, 0x00, 0x11, 8, 0x01, 0x02, 0x03, 0x04, 3];
    assert_eq!(jpeg_size(&b), Some((0x0304, 0x0102)));
}

async fn launch(name: &str) -> (Capturer, PathBuf) {
    let d = tmp(name);
    let c = Capturer::launch(LaunchOpts { user_data_dir: Some(d.join("profile")), ..Default::default() }).await.expect("mở Chrome");
    eprintln!("chrome pid {:?}", c.pid());
    (c, d)
}

fn test_deck(scratch: &Path) -> deck::Deck {
    match std::env::var_os("OPENDECK_TEST_DECK") {
        Some(p) => deck::load(Path::new(&p)).unwrap(),
        None => mini_deck(&scratch.join("deck"), ""),
    }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "cần Chrome"]
async fn thumbnails_and_text() {
    let (c, d) = launch("cap").await;
    let dk = test_deck(&d);
    let got = Mutex::new(Vec::new());
    let t0 = std::time::Instant::now();
    c.thumbnails(&dk, 480, 82, &Cancel::new(), |i, r| got.lock().unwrap().push((i, r.map(|b| b.len())))).await.unwrap();
    let got = got.into_inner().unwrap();
    eprintln!("{} ảnh nhỏ trong {:?}", got.len(), t0.elapsed());
    assert_eq!(got.len(), dk.slides.len());
    assert!(got.iter().all(|(_, r)| matches!(r, Ok(n) if *n > 1000)), "{got:?}");
    let one = c.capture_slide(&dk, 0, &CaptureOpts::thumbnail()).await.unwrap();
    let (w, h) = jpeg_size(&one).unwrap();
    assert_eq!(w, 480);
    assert_eq!(h, 480 * dk.size.1 / dk.size.0);
    let png = c.capture_slide(&dk, 0, &CaptureOpts { width: None, scale: 1.0, final_state: true, format: ImageFormat::Png, wait_ms: 0, settle: true }).await.unwrap();
    assert_eq!(&png[1..4], b"PNG");
    std::fs::write(d.join("slide1.jpg"), &one).unwrap();
    let t = c.extract_text_boxes(&dk, 0).await.unwrap();
    eprintln!("slide 1: {} dòng, {} ô: {:?}", t.lines.len(), t.boxes.len(), t.boxes.iter().map(|b| b.text()).collect::<Vec<_>>());
    assert!(!t.boxes.is_empty() && !t.lines.is_empty());
    assert!(!t.lines.iter().any(|l| l.text.contains("BÍ MẬT")), "ghi chú người nói lọt vào");
    c.close().await;
    let _ = std::fs::remove_dir_all(d);
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "cần Chrome"]
async fn blocks_other_addresses() {
    // một máy chủ khác trên máy: slide không được gọi tới
    let other = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = other.local_addr().unwrap().port();
    let hit = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let h2 = hit.clone();
    tokio::spawn(async move { while let Ok((_s, _)) = other.accept().await { h2.store(true, std::sync::atomic::Ordering::SeqCst); } });
    let (c, d) = launch("block").await;
    let extra = format!("<img src=\"http://127.0.0.1:{port}/x.png\"><script>fetch('http://127.0.0.1:{port}/y').catch(()=>{{}})</script>");
    let dk = mini_deck(&d.join("deck"), &extra);
    let img = c.capture_slide(&dk, 0, &CaptureOpts { wait_ms: 800, ..CaptureOpts::ai_still() }).await.unwrap();
    assert!(img.len() > 1000);
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert!(!hit.load(std::sync::atomic::Ordering::SeqCst), "slide gọi được địa chỉ ngoài bộ");
    let cancel = Cancel::new();
    cancel.cancel();
    let r = c.capture_slides(&dk, &[0, 1], &CaptureOpts::thumbnail(), &cancel, |_, _| {}).await;
    assert!(matches!(r, Err(CaptureError::Stopped)));
    assert_eq!(r.unwrap_err().to_string(), "Đã dừng");
    c.close().await;
    let _ = std::fs::remove_dir_all(d);
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "cần Chrome"]
async fn parallel_pages_run_animation_frames() {
    // chữ chỉ hiện khi requestAnimationFrame chạy: trang chụp song song nào cũng phải được vẽ
    let (c, d) = launch("raf").await;
    let root = d.join("deck");
    std::fs::create_dir_all(root.join("slides")).unwrap();
    let n = 7;
    let list: Vec<String> = (0..n).map(|i| format!(r#"{{"file":"slides/s{i}.html"}}"#)).collect();
    std::fs::write(root.join("deck.json"), format!(r#"{{"title":"rAF","size":[640,360],"slides":[{}]}}"#, list.join(","))).unwrap();
    for i in 0..n {
        std::fs::write(root.join(format!("slides/s{i}.html")), format!("<!doctype html><body><p id=p style='opacity:0;font:30px sans-serif'>Trang {i}</p><script>requestAnimationFrame(()=>p.style.opacity=1)</script></body>")).unwrap();
    }
    let dk = deck::load(&root).unwrap();
    let shots = c.capture_export(&dk, false, &Cancel::new(), &|_, _| {}).await.unwrap();
    for (i, s) in shots.iter().enumerate() {
        assert_eq!(s.text.boxes.len(), 1, "slide {i}: rAF không chạy");
        assert_eq!(s.text.boxes[0].text(), format!("Trang {i}"));
        assert_eq!((s.w, s.h), (960, 540));
    }
    c.close().await;
    let _ = std::fs::remove_dir_all(d);
}
