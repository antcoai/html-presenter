//! Thử trình sửa slide (bridge/editor) trong Chrome headless, không cần app.
//!
//! Chạy: `cargo run -p capture --example edit_harness -- <thư mục bộ slide (bản sao!)> <thư mục bridge.js + bridge_bg.wasm> <file slide> <thư mục ảnh chụp>`
//!
//! Máy chủ 127.0.0.1 phục vụ `/__od/edit.html` (crates/app/assets), `/__od/bridge*.{js,wasm}`, file của
//! bộ slide (`?hpedit` → `edit::Editor::annotated`) và `POST /ipc`: tin `{"kind":"rpc"}` chuyển cho
//! `Editor::call`, trả lời qua `__od.rpc_reply(id, json)` — đúng giao thức app dùng với wry.
//! Rồi bấm, kéo, đổi cỡ, sửa chữ, đổi cỡ chữ ở cột Thuộc tính, hoàn tác bằng chuột/phím thật (CDP) và
//! kiểm tra file slide trên đĩa.

use chromiumoxide::cdp::browser_protocol::input::{DispatchKeyEventParams, DispatchKeyEventType, DispatchMouseEventParams, DispatchMouseEventType, InsertTextParams, MouseButton};
use chromiumoxide::cdp::browser_protocol::page::CaptureScreenshotFormat;
use chromiumoxide::page::ScreenshotParams;
use chromiumoxide::{Browser, BrowserConfig, Page};
use futures::StreamExt;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

struct Srv { ed: Mutex<edit::Editor>, root: PathBuf, bridge: PathBuf, msgs: Mutex<Vec<Value>> }

fn handle(mut s: TcpStream, srv: &Srv) -> std::io::Result<()> {
    let mut r = BufReader::new(s.try_clone()?);
    let mut line = String::new();
    r.read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("/").to_string();
    let mut len = 0usize;
    loop {
        let mut h = String::new();
        r.read_line(&mut h)?;
        if h.trim().is_empty() { break }
        if let Some(v) = h.to_ascii_lowercase().strip_prefix("content-length:") { len = v.trim().parse().unwrap_or(0) }
    }
    let mut body = vec![0u8; len];
    r.read_exact(&mut body)?;
    let (path, query) = target.split_once('?').unwrap_or((&target, ""));
    let path = percent_decode(path);
    let (status, ctype, out): (u16, &str, Vec<u8>) = if method == "POST" && path == "/ipc" {
        let m: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
        println!("← {}", truncate(&m.to_string(), 220));
        srv.msgs.lock().unwrap().push(m.clone());
        if m["kind"] == "rpc" {
            let args: Vec<Value> = m["args"].as_array().cloned().unwrap_or_default();
            let reply = srv.ed.lock().unwrap().call(m["name"].as_str().unwrap_or(""), &args);
            (200, "application/json", reply.to_string().into_bytes())
        } else { (200, "text/plain", vec![]) }
    } else if path == "/__od/edit.html" {
        (200, "text/html; charset=utf-8", std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../app/assets/edit.html"))?)
    } else if path == "/__od/bridge.js" {
        (200, "text/javascript", std::fs::read(srv.bridge.join("bridge.js"))?)
    } else if path == "/__od/bridge_bg.wasm" {
        (200, "application/wasm", std::fs::read(srv.bridge.join("bridge_bg.wasm"))?)
    } else if query.contains("hpedit") {
        match srv.ed.lock().unwrap().annotated(path.trim_start_matches('/')) {
            Ok(h) => (200, "text/html; charset=utf-8", h.into_bytes()),
            Err(e) => (404, "text/plain", e.error.into_bytes()),
        }
    } else {
        match deck::resolve(&srv.root, &path).and_then(|f| std::fs::read(&f).ok().map(|b| (f, b))) {
            Some((f, b)) => (200, deck::mime(&f), b),
            None => (404, "text/plain", vec![]),
        }
    };
    write!(s, "HTTP/1.1 {status} OK\r\ncontent-type: {ctype}\r\ncontent-length: {}\r\ncache-control: no-store\r\nconnection: close\r\n\r\n", out.len())?;
    s.write_all(&out)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut o = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() { if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) { o.push(v); i += 3; continue } }
        o.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&o).into_owned()
}

fn truncate(s: &str, n: usize) -> String { if s.chars().count() > n { s.chars().take(n).collect::<String>() + "…" } else { s.to_string() } }

const INIT: &str = r#"{
  const rep = msg => fetch('/ipc', { method: 'POST', body: JSON.stringify({ kind: 'jserror', msg: String(msg) }) });
  addEventListener('error', e => rep(location.pathname + ': ' + e.message + ' ' + (e.error && e.error.stack || '')));
  addEventListener('unhandledrejection', e => rep('promise: ' + (e.reason && e.reason.stack || e.reason)));
}
if (window.top === window) {
  window.ipc = { postMessage: m => { const o = JSON.parse(m); fetch('/ipc', { method: 'POST', body: m }).then(r => r.text()).then(t => { if (o.kind === 'rpc') window.__od.rpc_reply(o.id, t); }); } };
  import('/__od/bridge.js').then(async m => { await m.default(); window.__od = m; m.ready(); });
}"#;

async fn ev(page: &Page, js: &str) -> Value {
    match page.evaluate(js).await { Ok(v) => v.into_value::<Value>().unwrap_or(Value::Null), Err(e) => { println!("JS lỗi: {e}"); Value::Null } }
}

async fn mouse(page: &Page, ty: DispatchMouseEventType, x: f64, y: f64, buttons: i64, count: i64, mods: i64) {
    let mut b = DispatchMouseEventParams::builder().r#type(ty.clone()).x(x).y(y).buttons(buttons).modifiers(mods);
    if !matches!(ty, DispatchMouseEventType::MouseMoved) { b = b.button(MouseButton::Left).click_count(count) }
    let _ = page.execute(b.build().unwrap()).await;
}

async fn click(page: &Page, x: f64, y: f64, count: i64) {
    mouse(page, DispatchMouseEventType::MouseMoved, x, y, 0, 0, 0).await;
    for c in 1..=count {
        mouse(page, DispatchMouseEventType::MousePressed, x, y, 1, c, 0).await;
        mouse(page, DispatchMouseEventType::MouseReleased, x, y, 0, c, 0).await;
    }
}

async fn drag(page: &Page, x: f64, y: f64, dx: f64, dy: f64) {
    mouse(page, DispatchMouseEventType::MouseMoved, x, y, 0, 0, 0).await;
    mouse(page, DispatchMouseEventType::MousePressed, x, y, 1, 1, 0).await;
    for i in 1..=10 {
        let k = i as f64 / 10.0;
        mouse(page, DispatchMouseEventType::MouseMoved, x + dx * k, y + dy * k, 1, 0, 0).await;
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    mouse(page, DispatchMouseEventType::MouseReleased, x + dx, y + dy, 0, 1, 0).await;
}

async fn key(page: &Page, key: &str, code: &str, vk: i64, mods: i64) {
    for t in [DispatchKeyEventType::RawKeyDown, DispatchKeyEventType::KeyUp] {
        let p = DispatchKeyEventParams::builder().r#type(t).key(key).code(code).windows_virtual_key_code(vk).native_virtual_key_code(vk).modifiers(mods).build().unwrap();
        let _ = page.execute(p).await;
    }
}

/// Tâm (toạ độ trang) của phần tử `sel` trong slide.
async fn at(page: &Page, sel: &str) -> (f64, f64) {
    let v = ev(page, &format!(r#"(() => {{ const f = document.getElementById('frame'); const el = f.contentDocument.querySelector({sel:?}); const r = el.getBoundingClientRect(); const w = document.getElementById('stageWrap').getBoundingClientRect(); const k = w.width / f.offsetWidth; return [w.left + (r.left + r.width / 2) * k, w.top + (r.top + r.height / 2) * k]; }})()"#)).await;
    (v[0].as_f64().unwrap_or(0.0), v[1].as_f64().unwrap_or(0.0))
}

async fn shot(page: &Page, dir: &Path, name: &str) {
    if let Ok(b) = page.screenshot(ScreenshotParams::builder().format(CaptureScreenshotFormat::Png).build()).await { let _ = std::fs::write(dir.join(name), b); }
}

fn last(srv: &Srv, kind: &str) -> Option<Value> { srv.msgs.lock().unwrap().iter().rev().find(|m| m["kind"] == kind).cloned() }
fn count(srv: &Srv, kind: &str) -> usize { srv.msgs.lock().unwrap().iter().filter(|m| m["kind"] == kind).count() }

#[tokio::main]
async fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (root, bridge, file, out) = (PathBuf::from(&a[1]), PathBuf::from(&a[2]), a[3].clone(), PathBuf::from(&a[4]));
    std::fs::create_dir_all(&out).unwrap();
    let comps = std::env::temp_dir().join(format!("edit-harness-comps-{}.json", std::process::id()));
    let srv = Arc::new(Srv { ed: Mutex::new(edit::Editor::open(&root, &comps).unwrap()), root: root.clone(), bridge, msgs: Mutex::new(vec![]) });
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let s2 = srv.clone();
    std::thread::spawn(move || for c in l.incoming().flatten() { let s3 = s2.clone(); std::thread::spawn(move || { let _ = handle(c, &s3); }); });

    let prof = std::env::temp_dir().join(format!("edit-harness-chrome-{}", std::process::id()));
    let cfg = BrowserConfig::builder().chrome_executable(capture::find_chrome().expect("không thấy Chrome")).new_headless_mode().user_data_dir(&prof)
        .window_size(1440, 900).viewport(None).arg("disable-gpu-sandbox").build().unwrap();
    let (mut browser, mut handler) = Browser::launch(cfg).await.unwrap();
    let h = tokio::spawn(async move { while handler.next().await.is_some() {} });
    let page = browser.new_page("about:blank").await.unwrap();
    page.evaluate_on_new_document(INIT).await.unwrap();
    page.goto(format!("http://127.0.0.1:{port}/__od/edit.html?w=1920&h=1080")).await.unwrap();
    let mut ok = true;
    let mut check = |name: &str, c: bool| { println!("{} {name}", if c { "✔" } else { "✘" }); ok &= c; };
    for _ in 0..50 { if count(&srv, "edit-ready") > 0 { break } tokio::time::sleep(Duration::from_millis(100)).await; }
    check("edit-ready", count(&srv, "edit-ready") > 0);
    let idx = srv.ed.lock().unwrap().deck().slides.iter().position(|s| s.file == file).unwrap_or(0);
    ev(&page, &format!("__od.edit_load({file:?}, {idx}, '')")).await;
    for _ in 0..50 { if count(&srv, "edit-loaded") > 0 { break } tokio::time::sleep(Duration::from_millis(100)).await; }
    tokio::time::sleep(Duration::from_millis(600)).await;
    check("edit-loaded", count(&srv, "edit-loaded") > 0);
    let insp = ev(&page, "document.getElementById('inspector').innerText").await;
    check("bảng Slide (không chọn gì)", insp.as_str().unwrap_or("").contains("CHUYỂN SLIDE") || insp.as_str().unwrap_or("").contains("Chuyển slide"));
    shot(&page, &out, "1-slide.png").await;
    let disk = || std::fs::read_to_string(root.join(&file)).unwrap();
    let before = disk();

    // 1) chọn: nhấp vào tiêu đề → khối ngoài cùng chứa nó; nhấp lần nữa đi sâu
    let (x, y) = at(&page, "h2").await;
    click(&page, x, y, 1).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let sel = last(&srv, "edit-sel").unwrap_or(Value::Null);
    check(&format!("chọn → {sel}"), sel["ids"].as_array().is_some_and(|a| a.len() == 1));
    shot(&page, &out, "2-select.png").await;

    // 2) kéo dời (màn hình) → đường gióng khi đang kéo, translate ghi vào file khi thả
    mouse(&page, DispatchMouseEventType::MousePressed, x, y, 1, 1, 0).await;
    for i in 1..=8 { mouse(&page, DispatchMouseEventType::MouseMoved, x + 15.0 * i as f64, y + 5.0 * i as f64, 1, 0, 0).await; tokio::time::sleep(Duration::from_millis(40)).await; }
    mouse(&page, DispatchMouseEventType::MouseMoved, x + 3.0, y + 2.0, 1, 0, 0).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    let gl = ev(&page, "document.querySelectorAll('#guides .gl, #guides .gs').length").await;
    check(&format!("đường gióng khi kéo ({gl})"), gl.as_u64().unwrap_or(0) > 0);
    shot(&page, &out, "2b-drag.png").await;
    mouse(&page, DispatchMouseEventType::MouseMoved, x + 120.0, y + 40.0, 1, 0, 0).await;
    tokio::time::sleep(Duration::from_millis(60)).await;
    mouse(&page, DispatchMouseEventType::MouseReleased, x + 120.0, y + 40.0, 0, 1, 0).await;
    tokio::time::sleep(Duration::from_millis(900)).await;
    let d1 = disk();
    check("kéo → translate trong file", d1 != before && d1.contains("translate:"));

    // 3) đổi cỡ bằng tay nắm góc dưới phải
    let hp = ev(&page, "(() => { const r = document.querySelector('#selBox .h.se').getBoundingClientRect(); return [r.left + r.width/2, r.top + r.height/2]; })()").await;
    drag(&page, hp[0].as_f64().unwrap(), hp[1].as_f64().unwrap(), 60.0, 0.0).await;
    tokio::time::sleep(Duration::from_millis(900)).await;
    let d2 = disk();
    check("đổi cỡ → width trong file", d2 != d1 && d2.contains("width:"));
    shot(&page, &out, "3-resize.png").await;

    // 4) sửa chữ: nhấp đúp vào chữ, gõ, Esc
    let (x, y) = at(&page, ".ticks li").await;
    click(&page, x, y, 2).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let editing = ev(&page, "!!document.getElementById('frame').contentDocument.querySelector('[contenteditable=true]')").await;
    check("nhấp đúp → đang sửa chữ", editing == json!(true));
    let _ = page.execute(InsertTextParams::new("XIN CHÀO ")).await;
    key(&page, "Escape", "Escape", 27, 0).await;
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let d3 = disk();
    check("sửa chữ → file có chữ mới", d3.contains("XIN CHÀO"));

    // 5) cột Thuộc tính: chọn tiêu đề (sâu: Ctrl+nhấp), gõ cỡ chữ 48
    let (x, y) = at(&page, "h2").await;
    mouse(&page, DispatchMouseEventType::MousePressed, x, y, 1, 1, 2).await;
    mouse(&page, DispatchMouseEventType::MouseReleased, x, y, 0, 1, 2).await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    let label = last(&srv, "edit-sel").map(|m| m["label"].clone()).unwrap_or(Value::Null);
    check(&format!("Ctrl+nhấp chọn sâu → {label}"), label == json!("Tiêu đề"));
    let fp = ev(&page, "(() => { const r = document.querySelector('[data-k=\"font-size\"]').getBoundingClientRect(); return [r.left + 20, r.top + r.height/2]; })()").await;
    click(&page, fp[0].as_f64().unwrap(), fp[1].as_f64().unwrap(), 1).await;
    let _ = page.execute(InsertTextParams::new("48")).await;
    tokio::time::sleep(Duration::from_millis(900)).await;
    let d4 = disk();
    check("cỡ chữ 48 → file", d4.contains("font-size:48px") || d4.contains("font-size: 48px"));
    let live = ev(&page, "getComputedStyle(document.getElementById('frame').contentDocument.querySelector('h2')).fontSize").await;
    check(&format!("cỡ chữ hiện ngay trên slide ({live})"), live == json!("48px"));
    shot(&page, &out, "4-inspector.png").await;

    // 6) hoàn tác bằng Ctrl+Z (bấm vào nền canvas trước để rời ô nhập)
    click(&page, 20.0, 20.0, 1).await;
    key(&page, "z", "KeyZ", 90, 2).await;
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let d5 = disk();
    check("Ctrl+Z → bỏ cỡ chữ 48", !d5.contains("font-size:48px") && d5.contains("XIN CHÀO"));
    let hist = last(&srv, "edit-history").unwrap_or(Value::Null);
    check(&format!("edit-history {hist}"), hist["redo"] == json!(true));
    // làm lại bằng lệnh của app
    ev(&page, "__od.edit_cmd('redo', '{}')").await;
    tokio::time::sleep(Duration::from_millis(1200)).await;
    check("edit_cmd redo → cỡ chữ 48 trở lại", disk().contains("font-size:48px"));

    // 7) chọn nhiều + căn trái theo nhóm, Esc
    let (x1, y1) = at(&page, ".kicker").await;
    let (x2, y2) = at(&page, ".l").await;
    click(&page, x1, y1, 1).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    mouse(&page, DispatchMouseEventType::MousePressed, x2, y2, 1, 1, 8).await;
    mouse(&page, DispatchMouseEventType::MouseReleased, x2, y2, 0, 1, 8).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let g = last(&srv, "edit-sel").unwrap_or(Value::Null);
    check(&format!("Shift+nhấp → nhóm {g}"), g["ids"].as_array().is_some_and(|a| a.len() == 2));
    shot(&page, &out, "5-group.png").await;
    let ab = ev(&page, "(() => { const r = document.querySelector('[data-align=\"r\"]').getBoundingClientRect(); return [r.left + 5, r.top + 5]; })()").await;
    let d6 = disk();
    click(&page, ab[0].as_f64().unwrap(), ab[1].as_f64().unwrap(), 1).await;
    tokio::time::sleep(Duration::from_millis(900)).await;
    check("căn phải theo nhóm → file đổi", disk() != d6);
    key(&page, "Escape", "Escape", 27, 0).await;
    key(&page, "Escape", "Escape", 27, 0).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    // 8) phím không dùng → gửi app
    key(&page, "F5", "F5", 116, 0).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    check("F5 → {kind:key}", last(&srv, "key").is_some_and(|k| k["key"] == "F5"));
    // 8b) không chọn gì: P → xem hiệu ứng; bảng Slide: đổi tiêu đề slide
    key(&page, "p", "KeyP", 80, 0).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    check("P → xem hiệu ứng", last(&srv, "status").is_some_and(|m| m["text"].as_str().unwrap_or("").contains("xem hiệu ứng")));
    let tp = ev(&page, "(() => { const r = document.getElementById('sTitle').getBoundingClientRect(); return [r.left + 20, r.top + r.height/2]; })()").await;
    if let (Some(tx), Some(ty)) = (tp[0].as_f64(), tp[1].as_f64()) {
        click(&page, tx, ty, 1).await;
        ev(&page, "document.getElementById('sTitle').select()").await;
        let _ = page.execute(InsertTextParams::new("Tiêu đề mới")).await;
        key(&page, "Tab", "Tab", 9, 0).await;
        tokio::time::sleep(Duration::from_millis(600)).await;
    }
    let cfg = std::fs::read_to_string(root.join("assets/config.js")).unwrap_or_default();
    check("đổi tiêu đề slide → config.js", cfg.contains("Tiêu đề mới"));
    // 9) xoá rồi hoàn tác (nhấp đầu tiên dừng phần xem hiệu ứng)
    let (x, y) = at(&page, ".kicker").await;
    click(&page, x, y, 1).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    click(&page, x, y, 1).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    key(&page, "Delete", "Delete", 46, 0).await;
    tokio::time::sleep(Duration::from_millis(1200)).await;
    check("Delete → khối biến mất", !disk().contains("class=\"kicker\""));
    ev(&page, "__od.edit_cmd('undo', '{}')").await;
    tokio::time::sleep(Duration::from_millis(1200)).await;
    check("hoàn tác xoá", disk().contains("class=\"kicker\""));
    shot(&page, &out, "6-end.png").await;
    println!("tin gửi app: {}", srv.msgs.lock().unwrap().len());
    println!("{}", if ok { "TẤT CẢ ĐẠT" } else { "CÓ LỖI" });

    let _ = browser.close().await;
    let _ = browser.wait().await;
    h.abort();
    let _ = std::fs::remove_dir_all(&prof);
    let _ = std::fs::remove_file(&comps);
}
