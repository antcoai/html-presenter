//! Chạy BÊN TRONG trang slide (webview), báo về app qua window.ipc. Không còn JS do dự án tự viết.
//! Chế độ lấy từ tham số URL `od=`:
//! - `pick`: bấm vào phần tử → tô viền + {"kind":"pick","tag","text","x","y","w","h"}
//! - `show`: bấm chuột → {"kind":"click"} (app chuyển slide)
//! - còn lại (`view`): chỉ chuyển phím.
//! Mọi chế độ: phím → {"kind":"key","key","mods"} và chặn không cho trang tự xử lý
//! (deck.js trong gói tự chuyển trang bằng mũi tên, sẽ giành quyền với app).
//! Trang `/__od/edit.html`: trình sửa slide (module `editor`).

pub mod editor;
pub mod overlay;
pub mod stage;

use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::{Element, HtmlElement, KeyboardEvent, MouseEvent};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode { View, Show, Pick }

/// Đọc chế độ từ chuỗi query, ví dụ "?final&od=show".
pub fn mode_from_query(q: &str) -> Mode {
    for kv in q.trim_start_matches('?').split('&') {
        match kv { "od=show" => return Mode::Show, "od=pick" => return Mode::Pick, _ => {} }
    }
    Mode::View
}

/// Tin phím gửi về app.
pub fn key_message(key: &str, mods: bool) -> String {
    serde_json::json!({ "kind": "key", "key": key, "mods": mods }).to_string()
}

/// Phím gõ trong ô nhập thì để trang tự xử lý.
pub fn is_typing_target(tag: &str, editable: bool) -> bool {
    editable || matches!(tag.to_ascii_lowercase().as_str(), "input" | "textarea" | "select")
}

/// Nội dung tin gửi về app (tách riêng để kiểm thử ngoài trình duyệt).
pub fn pick_message(tag: &str, text: &str, x: f64, y: f64, w: f64, h: f64) -> String {
    let short: String = text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect();
    serde_json::json!({ "kind": "pick", "tag": tag.to_ascii_lowercase(), "text": short,
        "x": x.round(), "y": y.round(), "w": w.round(), "h": h.round() }).to_string()
}

pub(crate) fn post(msg: &str) {
    // wry đặt window.ipc.postMessage vào mọi trang
    let Some(win) = web_sys::window() else { return };
    let Ok(ipc) = js_sys::Reflect::get(&win, &"ipc".into()) else { return };
    let Ok(f) = js_sys::Reflect::get(&ipc, &"postMessage".into()) else { return };
    if let Some(f) = f.dyn_ref::<js_sys::Function>() {
        let _ = f.call1(&ipc, &msg.into());
    }
}

thread_local! { static LAST: std::cell::RefCell<Option<HtmlElement>> = const { std::cell::RefCell::new(None) }; }

fn outline(el: Option<HtmlElement>) {
    LAST.with(|l| {
        if let Some(old) = l.borrow_mut().take() {
            let _ = old.style().remove_property("outline");
            let _ = old.style().remove_property("outline-offset");
        }
        if let Some(e) = &el {
            let _ = e.style().set_property("outline", "3px solid #2563eb");
            let _ = e.style().set_property("outline-offset", "2px");
        }
        *l.borrow_mut() = el;
    });
}

/// Đoạn nạp gọi sau khi đã gắn `window.__od`: sân khấu báo sẵn sàng để app gửi lệnh.
#[wasm_bindgen]
pub fn ready() {
    let path = web_sys::window().and_then(|w| w.location().pathname().ok()).unwrap_or_default();
    if path == "/__od/stage.html" { post(r#"{"kind":"stage-ready"}"#) }
    if path == "/__od/edit.html" { post(r#"{"kind":"edit-ready"}"#) }
}

#[wasm_bindgen(start)]
pub fn start() -> Result<(), JsValue> {
    let win = web_sys::window().ok_or("không có window")?;
    let doc = win.document().ok_or("không có document")?;
    let search = win.location().search().unwrap_or_default();
    let path = win.location().pathname().unwrap_or_default();
    if path == "/__od/stage.html" { return stage::boot(&search) }
    if path == "/__od/edit.html" { return editor::boot(&search) }
    // slide trong khung của trình sửa (?hpedit): trang edit.html lo hết sự kiện
    if search.contains("hpedit") { return Ok(()) }
    let mode = mode_from_query(&search);

    let keys = Closure::<dyn FnMut(KeyboardEvent)>::new(move |e: KeyboardEvent| {
        if let Some(t) = e.target().and_then(|t| t.dyn_into::<HtmlElement>().ok()) {
            if is_typing_target(&t.tag_name(), t.is_content_editable()) { return }
        }
        let mods = e.ctrl_key() || e.alt_key() || e.meta_key();
        post(&key_message(&e.key(), mods));
        if !mods { e.prevent_default(); e.stop_immediate_propagation(); }
    });
    // pha bắt (capture) trên window: chạy trước mọi listener của trang
    win.add_event_listener_with_callback_and_bool("keydown", keys.as_ref().unchecked_ref(), true)?;
    keys.forget();

    if mode == Mode::Show {
        let click = Closure::<dyn FnMut(MouseEvent)>::new(move |e: MouseEvent| {
            if e.button() == 0 { post(r#"{"kind":"click"}"#) }
        });
        doc.add_event_listener_with_callback_and_bool("click", click.as_ref().unchecked_ref(), true)?;
        click.forget();
    }
    if mode != Mode::Pick { post(r#"{"kind":"ready"}"#); return Ok(()) }

    let cb = Closure::<dyn FnMut(MouseEvent)>::new(move |e: MouseEvent| {
        let Some(t) = e.target().and_then(|t| t.dyn_into::<Element>().ok()) else { return };
        let r = t.get_bounding_client_rect();
        post(&pick_message(&t.tag_name(), &t.text_content().unwrap_or_default(), r.x(), r.y(), r.width(), r.height()));
        outline(t.dyn_into::<HtmlElement>().ok());
    });
    doc.add_event_listener_with_callback_and_bool("click", cb.as_ref().unchecked_ref(), true)?;
    cb.forget();
    post(r#"{"kind":"ready"}"#);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn message_is_trimmed_json() {
        let m: serde_json::Value = serde_json::from_str(&pick_message("H1", "  Tên   bài\n trình bày ", 1.4, 2.6, 100.0, 50.2)).unwrap();
        assert_eq!(m["tag"], "h1");
        assert_eq!(m["text"], "Tên bài trình bày");
        assert_eq!(m["y"], 3.0);
        let long = "á".repeat(200);
        let m: serde_json::Value = serde_json::from_str(&pick_message("p", &long, 0., 0., 0., 0.)).unwrap();
        assert_eq!(m["text"].as_str().unwrap().chars().count(), 80);
    }

    #[test]
    fn mode_and_keys() {
        assert_eq!(mode_from_query("?final&od=show"), Mode::Show);
        assert_eq!(mode_from_query("?od=pick"), Mode::Pick);
        assert_eq!(mode_from_query(""), Mode::View);
        let m: serde_json::Value = serde_json::from_str(&key_message("ArrowRight", false)).unwrap();
        assert_eq!((m["kind"].as_str(), m["key"].as_str(), m["mods"].as_bool()), (Some("key"), Some("ArrowRight"), Some(false)));
        assert!(is_typing_target("INPUT", false) && is_typing_target("div", true) && !is_typing_target("h1", false));
    }
}
