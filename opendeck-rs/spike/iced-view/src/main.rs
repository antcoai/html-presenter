//! Làm thử (bước 0): giao diện gốc Iced + slide HTML trong webview con (wry) + bridge WASM báo về.
//! Chạy: cargo run -p iced-view -- <thư mục gói slide>

use deck_mini::{load, mime, resolve, Deck};
use iced::widget::{button, column, container, scrollable, text, Column};
use iced::{window, Element, Length, Size, Subscription, Task};
use raw::{HasWindowHandle, WindowHandle};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::Arc;
use wry::{dpi, http, Rect, WebView, WebViewBuilder};

mod raw {
    pub use wry::raw_window_handle::{HandleError, HasWindowHandle, WindowHandle};
}

const SIDEBAR: f32 = 280.0;

thread_local! {
    // WebView không Send: giữ trên luồng chính, theo id cửa sổ
    static VIEWS: RefCell<HashMap<window::Id, WebView>> = RefCell::new(HashMap::new());
}

struct H<'a>(&'a dyn iced::window::Window);
impl HasWindowHandle for H<'_> {
    fn window_handle(&self) -> Result<WindowHandle<'_>, raw::HandleError> { self.0.window_handle() }
}

/// Vùng slide 16:9 căn giữa trong khung (x, y, w, h) — toạ độ logic.
fn fit(x: f32, y: f32, w: f32, h: f32, ratio: f32) -> (f32, f32, f32, f32) {
    let (sw, sh) = if w / h > ratio { (h * ratio, h) } else { (w, w / ratio) };
    (x + (w - sw) / 2.0, y + (h - sh) / 2.0, sw, sh)
}

fn rect(r: (f32, f32, f32, f32)) -> Rect {
    Rect { position: dpi::LogicalPosition::new(r.0 as f64, r.1 as f64).into(), size: dpi::LogicalSize::new(r.2 as f64, r.3 as f64).into() }
}

fn bridge_dir() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/bridge") }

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
        // nạp gói WASM do wasm-bindgen sinh; đây là đoạn nối tối thiểu, không có logic
        .with_initialization_script("import('deck://localhost/__bridge/bridge.js').then(m => m.default())")
        .with_ipc_handler(move |req| { let _ = tx.send(req.body().clone()); })
        .with_url(url)
}

fn slide_url(deck: &Deck, i: usize) -> String { format!("deck://localhost/{}", deck.slides[i].file) }

struct App {
    deck: Arc<Deck>,
    idx: usize,
    main: window::Id,
    show: Option<window::Id>,
    size: Size,
    picked: String,
    tx: mpsc::Sender<String>,
    rx: mpsc::Receiver<String>,
    ticks: u32,
}

#[derive(Debug, Clone)]
enum Msg {
    Opened(window::Id, Size),
    Resized(window::Id, Size),
    Go(usize),
    Present,
    Key(iced::keyboard::Key),
    Tick,
    Closed(window::Id),
    Ignore,
}

impl App {
    fn boot() -> (Self, Task<Msg>) {
        let dir = std::env::args().nth(1).unwrap_or_else(|| "/tmp/claude-1000/s/369824198760/scratchpad/bc/demo".into());
        let deck = Arc::new(load(std::path::Path::new(&dir)).expect("không mở được gói slide"));
        // WebKitGTK dựng bằng DMA-BUF thì đụng bộ bắt lỗi X11 của winit (GLXBadWindow) → tắt riêng chế độ đó
        #[cfg(target_os = "linux")]
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1"); }
        #[cfg(target_os = "linux")]
        gtk::init().expect("gtk");
        let (tx, rx) = mpsc::channel();
        let (main, open) = window::open(window::Settings { size: Size::new(1280.0, 800.0), ..Default::default() });
        (App { deck, idx: 0, main, show: None, size: Size::new(1280.0, 800.0), picked: "(chưa)".into(), tx, rx, ticks: 0 },
         open.map(move |id| Msg::Opened(id, Size::new(1280.0, 800.0))))
    }

    fn slide_rect(&self) -> (f32, f32, f32, f32) {
        let r = self.deck.size.0 as f32 / self.deck.size.1 as f32;
        fit(SIDEBAR + 16.0, 16.0, (self.size.width - SIDEBAR - 32.0).max(50.0), (self.size.height - 32.0).max(50.0), r)
    }

    fn make_view(&self, id: window::Id, r: (f32, f32, f32, f32)) -> Task<Msg> {
        let (deck, tx, url) = (self.deck.clone(), self.tx.clone(), slide_url(&self.deck, self.idx));
        window::run(id, move |w| {
            let v = builder(deck, tx, url).with_bounds(rect(r)).build_as_child(&H(w));
            match v { Ok(v) => VIEWS.with(|m| { m.borrow_mut().insert(id, v); }), Err(e) => eprintln!("webview lỗi: {e}") }
            Msg::Ignore
        })
    }

    fn on_view(id: window::Id, f: impl FnOnce(&WebView) + Send + 'static) -> Task<Msg> {
        window::run(id, move |_| { VIEWS.with(|m| { if let Some(v) = m.borrow().get(&id) { f(v) } }); Msg::Ignore })
    }

    fn goto(&mut self, i: usize) -> Task<Msg> {
        self.idx = i.min(self.deck.slides.len() - 1);
        let url = slide_url(&self.deck, self.idx);
        let mut t = vec![Self::on_view(self.main, { let u = url.clone(); move |v| { let _ = v.load_url(&u); } })];
        if let Some(s) = self.show { t.push(Self::on_view(s, move |v| { let _ = v.load_url(&url); })) }
        Task::batch(t)
    }

    fn update(&mut self, m: Msg) -> Task<Msg> {
        match m {
            Msg::Opened(id, size) if id == self.main => { self.size = size; self.make_view(id, self.slide_rect()) }
            Msg::Opened(id, size) => Task::batch([
                self.make_view(id, (0.0, 0.0, size.width, size.height)),
                window::set_mode(id, window::Mode::Fullscreen),
                window::gain_focus(id),
            ]),
            Msg::Resized(id, size) if id == self.main => {
                self.size = size;
                let r = self.slide_rect();
                Self::on_view(id, move |v| { let _ = v.set_bounds(rect(r)); })
            }
            Msg::Resized(id, size) => Self::on_view(id, move |v| { let _ = v.set_bounds(rect((0.0, 0.0, size.width, size.height))); }),
            Msg::Go(i) => self.goto(i),
            Msg::Present => {
                if self.show.is_some() { return Task::none() }
                let (id, open) = window::open(window::Settings { size: Size::new(1280.0, 720.0), decorations: false, ..Default::default() });
                self.show = Some(id);
                open.map(move |id| Msg::Opened(id, Size::new(1280.0, 720.0)))
            }
            Msg::Key(k) => {
                use iced::keyboard::{key::Named, Key};
                match k {
                    Key::Named(Named::ArrowRight | Named::PageDown | Named::Space) => self.goto(self.idx + 1),
                    Key::Named(Named::ArrowLeft | Named::PageUp) => self.goto(self.idx.saturating_sub(1)),
                    Key::Named(Named::Escape) => match self.show.take() { Some(s) => window::close(s), None => Task::none() },
                    _ => Task::none(),
                }
            }
            Msg::Tick => {
                #[cfg(target_os = "linux")]
                while gtk::events_pending() { gtk::main_iteration_do(false); }
                while let Ok(s) = self.rx.try_recv() {
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) {
                        if v["kind"] == "pick" { self.picked = format!("<{}> {}", v["tag"].as_str().unwrap_or(""), v["text"].as_str().unwrap_or("")); }
                    }
                }
                self.ticks += 1;
                if std::env::var("SPIKE_SELFTEST").is_ok() { return self.selftest() }
                Task::none()
            }
            Msg::Closed(id) => {
                VIEWS.with(|m| { m.borrow_mut().remove(&id); });
                if Some(id) == self.show { self.show = None; Task::none() } else if id == self.main { iced::exit() } else { Task::none() }
            }
            Msg::Ignore | Msg::Opened(..) => Task::none(),
        }
    }

    /// Tự chạy kịch bản thử (SPIKE_SELFTEST=1): bấm chữ trong slide, đổi cỡ, chiếu, thoát. In mốc để script bên ngoài chụp.
    fn selftest(&mut self) -> Task<Msg> {
        let mark = |s: &str| { println!("MARK {s}"); use std::io::Write; let _ = std::io::stdout().flush(); };
        match self.ticks {
            150 => { mark("shot1"); Task::none() }
            210 => Self::on_view(self.main, |v| { let _ = v.evaluate_script("document.querySelector('h1,h2,p').click()"); }),
            260 => { mark(&format!("picked {}", self.picked)); self.goto(3) }
            330 => window::resize(self.main, Size::new(1000.0, 700.0)),
            400 => { mark("shot2"); Task::none() }
            460 => self.update(Msg::Present),
            560 => { mark("shot3"); Task::none() }
            640 => { mark("done"); iced::exit() }
            _ => Task::none(),
        }
    }

    fn view(&self, id: window::Id) -> Element<'_, Msg> {
        if Some(id) == self.show { return container(text("")).width(Length::Fill).height(Length::Fill).into() }
        let list: Column<Msg> = self.deck.slides.iter().enumerate().fold(Column::new().spacing(2), |c, (i, s)| {
            let name = if s.title.is_empty() { s.file.rsplit('/').next().unwrap_or("").to_string() } else { s.title.clone() };
            let b = button(text(format!("{:>2}. {}", i + 1, name)).size(14)).width(Length::Fill).on_press(Msg::Go(i));
            c.push(if i == self.idx { b.style(button::primary) } else { b.style(button::text) })
        });
        let side = column![
            text(&self.deck.title).size(18),
            text(format!("{} slide · Tiếng Việt: Ấn tượng, đường, ưu đãi", self.deck.slides.len())).size(12),
            button(text("▶ Trình chiếu")).on_press(Msg::Present),
            text(format!("Vừa chọn: {}", self.picked)).size(13),
            scrollable(list).height(Length::Fill),
        ].spacing(10).padding(12).width(SIDEBAR);
        container(side).height(Length::Fill).into()
    }

    fn subscription(&self) -> Subscription<Msg> {
        Subscription::batch([
            iced::time::every(std::time::Duration::from_millis(16)).map(|_| Msg::Tick),
            window::resize_events().map(|(id, s)| Msg::Resized(id, s)),
            window::close_events().map(Msg::Closed),
            iced::keyboard::listen().map(|e| match e { iced::keyboard::Event::KeyPressed { key, .. } => Msg::Key(key), _ => Msg::Ignore }),
        ])
    }
}

fn main() -> iced::Result {
    iced::daemon(App::boot, App::update, App::view).title(|_: &App, _| "OpenDeck · thử Iced".to_string()).subscription(App::subscription).run()
}

#[cfg(test)]
mod tests {
    #[test]
    fn fit_keeps_ratio() {
        let (x, y, w, h) = super::fit(0.0, 0.0, 1000.0, 1000.0, 16.0 / 9.0);
        assert_eq!((x, w), (0.0, 1000.0));
        assert!((h - 562.5).abs() < 0.01 && (y - 218.75).abs() < 0.01);
    }
}
