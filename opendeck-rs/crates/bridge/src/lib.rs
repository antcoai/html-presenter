//! Chạy BÊN TRONG trang slide (webview). Bấm vào một phần tử → tô viền + báo về app:
//! {"kind":"pick","tag","text","x","y","w","h"}. Không còn JS do dự án tự viết.

use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::{Element, HtmlElement, MouseEvent};

/// Nội dung tin gửi về app (tách riêng để kiểm thử ngoài trình duyệt).
pub fn pick_message(tag: &str, text: &str, x: f64, y: f64, w: f64, h: f64) -> String {
    let short: String = text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(80).collect();
    serde_json::json!({ "kind": "pick", "tag": tag.to_ascii_lowercase(), "text": short,
        "x": x.round(), "y": y.round(), "w": w.round(), "h": h.round() }).to_string()
}

fn post(msg: &str) {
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

#[wasm_bindgen(start)]
pub fn start() -> Result<(), JsValue> {
    let doc = web_sys::window().and_then(|w| w.document()).ok_or("không có document")?;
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
}
