//! Webview (wry) gắn làm con của cửa sổ Iced. WebView không chuyển luồng được nên giữ trong
//! thread_local trên luồng chính, gọi tới qua `window::run`.

use crate::layout::R;
use deck::{mime, resolve, Deck};
use iced::{window, Task};
use std::borrow::Cow;
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::{mpsc, Arc, RwLock};
use wry::raw_window_handle::{HandleError, HasWindowHandle, WindowHandle};
use wry::{dpi, http, Rect, WebView, WebViewBuilder};

static BRIDGE_JS: &[u8] = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/bridge/bridge.js"));
static BRIDGE_WASM: &[u8] = include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/bridge/bridge_bg.wasm"));

/// Chỗ đặt webview.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Slot { Main, Next, Audience }

thread_local! {
    static VIEWS: RefCell<HashMap<Slot, WebView>> = RefCell::new(HashMap::new());
}

/// Bộ slide đang mở: giao thức deck:// đọc từ đây (đổi bộ slide không cần tạo lại webview).
pub type Current = Arc<RwLock<Option<Arc<Deck>>>>;

struct H<'a>(&'a dyn window::Window);
impl HasWindowHandle for H<'_> {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> { self.0.window_handle() }
}

fn rect(r: R) -> Rect {
    Rect { position: dpi::LogicalPosition::new(r.x as f64, r.y as f64).into(), size: dpi::LogicalSize::new(r.w as f64, r.h as f64).into() }
}

fn respond(status: u16, ctype: &str, body: Cow<'static, [u8]>) -> http::Response<Cow<'static, [u8]>> {
    http::Response::builder().status(status).header("content-type", ctype)
        // chặn trang slide gọi ra mạng ngoài ý muốn qua fetch tới gói khác
        .header("cache-control", "no-store")
        .body(body).unwrap()
}

fn serve(current: &Current, path: &str) -> http::Response<Cow<'static, [u8]>> {
    match path {
        "/__od/bridge.js" => return respond(200, "text/javascript", Cow::Borrowed(BRIDGE_JS)),
        "/__od/bridge_bg.wasm" => return respond(200, "application/wasm", Cow::Borrowed(BRIDGE_WASM)),
        _ => {}
    }
    let deck = current.read().ok().and_then(|d| d.clone());
    let Some(deck) = deck else { return respond(404, "text/plain", Cow::Borrowed(b"")) };
    match resolve(&deck.root, path).and_then(|f| std::fs::read(&f).ok().map(|b| (f, b))) {
        Some((f, body)) => respond(200, mime(&f), Cow::Owned(body)),
        None => respond(404, "text/plain", Cow::Borrowed(b"")),
    }
}

/// URL của slide i. `mode`: view | show (bridge đọc), `final`: hiện trạng thái cuối (không hiệu ứng).
pub fn slide_url(deck: &Deck, i: usize, mode: &str, final_state: bool) -> String {
    let f = deck.slides.get(i).map(|s| s.file.as_str()).unwrap_or("");
    let path: String = f.split('/').map(|seg| seg.replace('%', "%25").replace(' ', "%20").replace('#', "%23").replace('?', "%3F")).collect::<Vec<_>>().join("/");
    format!("deck://localhost/{path}?od={mode}{}", if final_state { "&final" } else { "" })
}

/// Tạo webview cho `slot` trong cửa sổ `id`.
pub fn create<M: Send + 'static>(id: window::Id, slot: Slot, current: Current, tx: mpsc::Sender<(Slot, String)>, url: String, r: R, zoom: f64, done: M) -> Task<M> {
    window::run(id, move |w| {
        let v = WebViewBuilder::new()
            .with_custom_protocol("deck".into(), move |_id, req| serve(&current, req.uri().path()))
            // đoạn nối tối thiểu để nạp gói WASM do wasm-bindgen sinh; không chứa logic
            .with_initialization_script("import('deck://localhost/__od/bridge.js').then(m => m.default())")
            .with_ipc_handler(move |req| { let _ = tx.send((slot, req.body().clone())); })
            .with_background_color((0, 0, 0, 255))
            .with_url(url)
            .with_bounds(rect(r))
            .build_as_child(&H(w));
        match v {
            Ok(v) => { let _ = v.zoom(zoom); VIEWS.with(|m| { m.borrow_mut().insert(slot, v); }) }
            Err(e) => eprintln!("Không tạo được webview: {e}"),
        }
        done
    })
}

/// Chạy `f` với webview của `slot` (nếu có) trong cửa sổ `id`.
pub fn with<M: Send + 'static>(id: window::Id, slot: Slot, done: M, f: impl FnOnce(&WebView) + Send + 'static) -> Task<M> {
    window::run(id, move |_| { VIEWS.with(|m| { if let Some(v) = m.borrow().get(&slot) { f(v) } }); done })
}

/// Gỡ webview TRƯỚC khi đóng cửa sổ chứa nó (gọi trên luồng chính, trong update).
/// Nếu cửa sổ cha bị huỷ trước, GTK huỷ cửa sổ con sau đó sẽ gặp lỗi X11 BadWindow và dừng app.
pub fn drop_slot(slot: Slot) {
    VIEWS.with(|m| { m.borrow_mut().remove(&slot); });
    flush();
}

/// Gỡ mọi webview (trước khi thoát app).
pub fn drop_all() {
    VIEWS.with(|m| m.borrow_mut().clear());
    flush();
}

/// Cho GTK xử lý hết việc đang chờ và đồng bộ với X server.
fn flush() {
    #[cfg(target_os = "linux")]
    {
        while gtk::events_pending() { gtk::main_iteration_do(false); }
        if let Some(d) = gtk::gdk::Display::default() { d.sync(); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn url_escapes_names() {
        let d = Deck { root: "/x".into(), title: String::new(), size: (1920, 1080), slides: vec![deck::Slide { file: "slides/a b#1.html".into(), title: String::new(), notes: String::new(), ..Default::default() }] };
        assert_eq!(slide_url(&d, 0, "show", true), "deck://localhost/slides/a%20b%231.html?od=show&final");
    }
}
