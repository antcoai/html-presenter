//! Làm thử (bước 0): giao diện gốc Slint + slide HTML trong webview con (wry) + bridge WASM báo về.
//! Chạy: cargo run -p slint-view -- <thư mục gói slide>

use deck_mini::{load, mime, resolve, Deck};
use slint::{ComponentHandle, Model, ModelRc, SharedString, VecModel};
use wry::raw_window_handle::HasWindowHandle;
use std::cell::RefCell;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::{mpsc, Arc};
use wry::{dpi, http, Rect, WebView, WebViewBuilder};

slint::slint! {
    import { Button, ListView, VerticalBox } from "std-widgets.slint";
    export component AppWindow inherits Window {
        title: "OpenDeck · thử Slint";
        preferred-width: 1280px; preferred-height: 800px;
        in property <string> deck-title;
        in property <string> info;
        in property <string> picked: "(chưa)";
        in property <[string]> slides;
        in property <int> current;
        callback go(int);
        callback present();
        HorizontalLayout {
            VerticalBox {
                width: 280px;
                Text { text: root.deck-title; font-size: 18px; }
                Text { text: root.info; font-size: 12px; }
                Button { text: "▶ Trình chiếu"; primary: true; clicked => { root.present(); } }
                Text { text: "Vừa chọn: " + root.picked; font-size: 13px; wrap: word-wrap; }
                ListView {
                    for s[i] in root.slides: Rectangle {
                        height: 26px;
                        background: i == root.current ? #4f46e5 : transparent;
                        border-radius: 4px;
                        Text { x: 8px; text: s; color: i == root.current ? white : black; vertical-alignment: center; }
                        TouchArea { clicked => { root.go(i); } }
                    }
                }
            }
            Rectangle { }  // chỗ cho webview con
        }
    }
    export component ShowWindow inherits Window {
        title: "OpenDeck · chiếu";
        background: black;
        callback key(string);
        FocusScope {
            key-pressed(e) => { root.key(e.text); accept }
        }
    }
}

const SIDEBAR: f32 = 280.0;

fn fit(x: f32, y: f32, w: f32, h: f32, ratio: f32) -> (f32, f32, f32, f32) {
    let (sw, sh) = if w / h > ratio { (h * ratio, h) } else { (w, w / ratio) };
    (x + (w - sw) / 2.0, y + (h - sh) / 2.0, sw, sh)
}
fn rect(r: (f32, f32, f32, f32)) -> Rect {
    Rect { position: dpi::LogicalPosition::new(r.0 as f64, r.1 as f64).into(), size: dpi::LogicalSize::new(r.2 as f64, r.3 as f64).into() }
}
fn bridge_dir() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/bridge") }
fn slide_url(deck: &Deck, i: usize) -> String { format!("deck://localhost/{}", deck.slides[i].file) }

fn builder(deck: Arc<Deck>, tx: mpsc::Sender<String>, url: String) -> WebViewBuilder<'static> {
    WebViewBuilder::new()
        .with_custom_protocol("deck".into(), move |_id, req| {
            let p = req.uri().path().to_string();
            let file = if let Some(b) = p.strip_prefix("/__bridge/") { Some(bridge_dir().join(b)) } else { resolve(&deck.root, &p) };
            match file.and_then(|f| std::fs::read(&f).ok().map(|b| (f, b))) {
                Some((f, body)) => http::Response::builder().header("content-type", mime(&f)).body(std::borrow::Cow::Owned(body)).unwrap(),
                None => http::Response::builder().status(404).body(std::borrow::Cow::Borrowed(&b""[..])).unwrap(),
            }
        })
        .with_initialization_script("import('deck://localhost/__bridge/bridge.js').then(m => m.default())")
        .with_ipc_handler(move |req| { let _ = tx.send(req.body().clone()); })
        .with_url(url)
}

struct State {
    deck: Arc<Deck>,
    idx: usize,
    main_view: Option<WebView>,
    show: Option<(ShowWindow, Option<WebView>)>,
    last_size: (u32, u32),
    tx: mpsc::Sender<String>,
}

impl State {
    fn goto(&mut self, ui: &AppWindow, i: usize) {
        self.idx = i.min(self.deck.slides.len() - 1);
        ui.set_current(self.idx as i32);
        let url = slide_url(&self.deck, self.idx);
        if let Some(v) = &self.main_view { let _ = v.load_url(&url); }
        if let Some((_, Some(v))) = &self.show { let _ = v.load_url(&url); }
    }
    fn slide_rect(&self, ui: &AppWindow) -> (f32, f32, f32, f32) {
        let s = ui.window().size().to_logical(ui.window().scale_factor());
        let r = self.deck.size.0 as f32 / self.deck.size.1 as f32;
        fit(SIDEBAR + 16.0, 16.0, (s.width - SIDEBAR - 32.0).max(50.0), (s.height - 32.0).max(50.0), r)
    }
}

fn main() -> Result<(), slint::PlatformError> {
    let dir = std::env::args().nth(1).unwrap_or_else(|| "/tmp/claude-1000/s/369824198760/scratchpad/bc/demo".into());
    let deck = Arc::new(load(std::path::Path::new(&dir)).expect("không mở được gói slide"));
    // WebKitGTK dựng bằng DMA-BUF thì đụng bộ bắt lỗi X11 của winit (GLXBadWindow) → tắt riêng chế độ đó
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1"); }
    #[cfg(target_os = "linux")]
    gtk::init().expect("gtk");
    let ui = AppWindow::new()?;
    ui.set_deck_title(deck.title.clone().into());
    ui.set_info(format!("{} slide · Tiếng Việt: Ấn tượng, đường, ưu đãi", deck.slides.len()).into());
    let names: Vec<SharedString> = deck.slides.iter().enumerate()
        .map(|(i, s)| format!("{:>2}. {}", i + 1, if s.title.is_empty() { s.file.rsplit('/').next().unwrap_or("") } else { &s.title }).into()).collect();
    ui.set_slides(ModelRc::new(VecModel::from(names)));
    let (tx, rx) = mpsc::channel::<String>();
    let st = Rc::new(RefCell::new(State { deck, idx: 0, main_view: None, show: None, last_size: (0, 0), tx }));

    { let (st, w) = (st.clone(), ui.as_weak()); ui.on_go(move |i| { if let Some(ui) = w.upgrade() { st.borrow_mut().goto(&ui, i as usize) } }); }
    {
        let (st, w) = (st.clone(), ui.as_weak());
        ui.on_present(move || {
            let Some(ui) = w.upgrade() else { return };
            if st.borrow().show.is_some() { return }
            let Ok(sw) = ShowWindow::new() else { return };
            let (st2, w2) = (st.clone(), ui.as_weak());
            sw.on_key(move |k| {
                let Some(ui) = w2.upgrade() else { return };
                let i = st2.borrow().idx;
                match k.as_str() {
                    "\u{f703}" | " " => st2.borrow_mut().goto(&ui, i + 1),
                    "\u{f702}" => st2.borrow_mut().goto(&ui, i.saturating_sub(1)),
                    "\u{1b}" => { if let Some((s, _)) = st2.borrow_mut().show.take() { let _ = s.hide(); } }
                    _ => {}
                }
            });
            sw.window().set_fullscreen(true);
            let _ = sw.show();
            st.borrow_mut().show = Some((sw, None));
        });
    }

    // nhịp 16 ms: bơm sự kiện GTK (webview trên Linux), tạo webview khi cửa sổ đã có handle, bám cỡ, nhận IPC
    let timer = slint::Timer::default();
    let ticks = Rc::new(RefCell::new(0u32));
    {
        let (st, w) = (st.clone(), ui.as_weak());
        timer.start(slint::TimerMode::Repeated, std::time::Duration::from_millis(16), move || {
            #[cfg(target_os = "linux")]
            while gtk::events_pending() { gtk::main_iteration_do(false); }
            let Some(ui) = w.upgrade() else { return };
            let mut s = st.borrow_mut();
            let size = ui.window().size();
            let ready = ui.window().window_handle().window_handle().is_ok();
            if s.main_view.is_none() && size.width > 0 && ready {
                let r = s.slide_rect(&ui);
                let (d, tx, url) = (s.deck.clone(), s.tx.clone(), slide_url(&s.deck, s.idx));
                match builder(d, tx, url).with_bounds(rect(r)).build_as_child(&ui.window().window_handle()) {
                    Ok(v) => s.main_view = Some(v),
                    Err(e) => eprintln!("webview lỗi: {e}"),
                }
            } else if (size.width, size.height) != s.last_size {
                s.last_size = (size.width, size.height);
                let r = s.slide_rect(&ui);
                if let Some(v) = &s.main_view { let _ = v.set_bounds(rect(r)); }
            }
            let (d, tx, url) = (s.deck.clone(), s.tx.clone(), slide_url(&s.deck, s.idx));
            if let Some((sw, view)) = &mut s.show {
                let z = sw.window().size().to_logical(sw.window().scale_factor());
                if z.width > 0.0 && sw.window().window_handle().window_handle().is_ok() {
                    let r = rect((0.0, 0.0, z.width, z.height));
                    match view {
                        None => { *view = builder(d, tx, url).with_bounds(r).build_as_child(&sw.window().window_handle()).ok(); }
                        Some(v) => { let _ = v.set_bounds(r); }
                    }
                }
            }
            drop(s);
            while let Ok(m) = rx.try_recv() {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&m) {
                    if v["kind"] == "pick" { ui.set_picked(format!("<{}> {}", v["tag"].as_str().unwrap_or(""), v["text"].as_str().unwrap_or("")).into()); }
                }
            }
            if std::env::var("SPIKE_SELFTEST").is_ok() { selftest(&ui, &st, &mut ticks.borrow_mut()); }
        });
    }
    ui.run()
}

fn selftest(ui: &AppWindow, st: &Rc<RefCell<State>>, t: &mut u32) {
    *t += 1;
    let mark = |s: &str| { println!("MARK {s}"); use std::io::Write; let _ = std::io::stdout().flush(); };
    match *t {
        150 => mark("shot1"),
        210 => if let Some(v) = &st.borrow().main_view { let _ = v.evaluate_script("document.querySelector('h1,h2,p').click()"); },
        260 => { mark(&format!("picked {}", ui.get_picked())); st.borrow_mut().goto(ui, 3) }
        330 => ui.window().set_size(slint::LogicalSize::new(1000.0, 700.0)),
        400 => mark("shot2"),
        460 => ui.invoke_present(),
        560 => mark("shot3"),
        640 => { mark("done"); let _ = slint::quit_event_loop(); }
        _ => {}
    }
    let _ = ui.get_slides().row_count();
}

#[cfg(test)]
mod tests {
    #[test]
    fn fit_keeps_ratio() {
        let (_, _, w, h) = super::fit(0.0, 0.0, 1600.0, 900.0, 16.0 / 9.0);
        assert_eq!((w, h), (1600.0, 900.0));
    }
}
