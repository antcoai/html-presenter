//! OpenDeck (bản Rust): mở bộ slide HTML, xem ghi chú, trình chiếu hai màn hình.
//! Giao diện gốc bằng Iced; slide hiển thị trong webview của hệ điều hành (wry).

mod layout;
mod monitors;
mod view;
mod web;

use deck::recent::{Recent, RecentItem};
use deck::Deck;
use iced::{keyboard, window, Size, Subscription, Task};
use present::{Cmd, Show};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{mpsc, Arc, RwLock};
use std::time::Instant;
use web::Slot;

pub struct Paths { pub recent: PathBuf, pub zip_cache: PathBuf }

impl Paths {
    fn new() -> Self {
        let d = directories::ProjectDirs::from("", "", "opendeck");
        let (cfg, cache) = match &d {
            Some(d) => (d.config_dir().to_path_buf(), d.cache_dir().to_path_buf()),
            None => (std::env::temp_dir().join("opendeck"), std::env::temp_dir().join("opendeck-cache")),
        };
        Paths { recent: cfg.join("recent.json"), zip_cache: cache.join("goi") }
    }
}

pub struct Showing {
    pub show: Show,
    pub audience: window::Id,
    pub audience_size: Size,
    pub audience_ready: bool,
}

pub struct App {
    pub main: window::Id,
    pub size: Size,
    pub paths: Paths,
    pub recent: Recent,
    pub deck: Option<Arc<Deck>>,
    pub current: web::Current,
    pub idx: usize,
    pub showing: Option<Showing>,
    pub error: Option<String>,
    pub busy: bool,
    main_ready: bool,
    created: HashSet<Slot>,
    urls: HashMap<Slot, String>,
    tx: mpsc::Sender<(Slot, String)>,
    rx: mpsc::Receiver<(Slot, String)>,
    selftest: Option<u32>,
}

#[derive(Debug, Clone)]
pub enum Msg {
    MainOpened(Size),
    Resized(window::Id, Size),
    Closed(window::Id),
    CloseRequested(window::Id),
    CloseAudience(window::Id),
    PickFolder,
    PickFile,
    Picked(Option<PathBuf>),
    Open(PathBuf),
    Forget(PathBuf),
    Home,
    Go(usize),
    Start(usize),
    Show(Cmd),
    AudienceOpened(window::Id),
    Key(keyboard::Key, keyboard::Modifiers),
    Dropped(PathBuf),
    Tick,
    Ignore,
}

/// Tên phím theo chuẩn KeyboardEvent.key (để dùng chung bảng phím với bridge trong slide).
fn key_name(k: &keyboard::Key) -> Option<String> {
    use keyboard::key::Named as N;
    Some(match k {
        keyboard::Key::Character(c) => c.to_string(),
        keyboard::Key::Named(n) => match n {
            N::ArrowRight => "ArrowRight", N::ArrowLeft => "ArrowLeft", N::ArrowUp => "ArrowUp", N::ArrowDown => "ArrowDown",
            N::PageDown => "PageDown", N::PageUp => "PageUp", N::Home => "Home", N::End => "End",
            N::Space => " ", N::Enter => "Enter", N::Backspace => "Backspace", N::Escape => "Escape", N::F5 => "F5",
            _ => return None,
        }.to_string(),
        _ => return None,
    })
}

fn now_secs() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

impl App {
    fn boot() -> (Self, Task<Msg>) {
        #[cfg(target_os = "linux")]
        {
            // WebKitGTK dựng bằng DMA-BUF thì đụng bộ bắt lỗi X11 của winit (GLXBadWindow) → tắt riêng chế độ đó
            if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1"); }
            gtk::init().expect("Không khởi động được GTK");
        }
        let paths = Paths::new();
        let recent = Recent::load(&paths.recent);
        let (tx, rx) = mpsc::channel();
        let size = Size::new(1280.0, 820.0);
        let (main, open) = window::open(window::Settings {
            size, min_size: Some(Size::new(820.0, 560.0)), exit_on_close_request: false,
            icon: window::icon::from_rgba(include_bytes!("../assets/icon-64.rgba").to_vec(), 64, 64).ok(), // biểu tượng 64×64 RGBA thô, khỏi cần thư viện ảnh
            ..Default::default()
        });
        let selftest = std::env::var("OPENDECK_SELFTEST").ok().map(|_| 0);
        let arg = std::env::args_os().nth(1).map(PathBuf::from);
        let app = App { main, size, paths, recent, deck: None, current: Arc::new(RwLock::new(None)), idx: 0, showing: None,
            error: None, busy: false, main_ready: false, created: HashSet::new(), urls: HashMap::new(), tx, rx, selftest };
        let mut t = vec![open.map(move |_| Msg::MainOpened(size))];
        if let Some(p) = arg { t.push(Task::done(Msg::Open(p))) }
        (app, Task::batch(t))
    }

    pub fn ratio(&self) -> f32 {
        self.deck.as_ref().map(|d| d.size.0 as f32 / d.size.1.max(1) as f32).unwrap_or(16.0 / 9.0)
    }

    fn zoom_for(&self, r: layout::R) -> f64 {
        let w = self.deck.as_ref().map(|d| d.size.0).unwrap_or(1920).max(1) as f64;
        (r.w as f64 / w).max(0.05)
    }

    /// Đặt lại mọi webview theo trạng thái hiện tại: tạo nếu chưa có, đặt chỗ, nạp URL, ẩn/hiện.
    fn sync(&mut self) -> Task<Msg> {
        let mut t = Vec::new();
        let Some(deck) = self.deck.clone() else {
            if self.created.contains(&Slot::Main) { t.push(web::with(self.main, Slot::Main, Msg::Ignore, |v| { let _ = v.set_visible(false); })) }
            return Task::batch(t);
        };
        let ratio = self.ratio();
        let (w, h) = (self.size.width, self.size.height);
        let idx = self.showing.as_ref().map(|s| s.show.index).unwrap_or(self.idx);
        // (slot, cửa sổ, vùng, url, có hiện không)
        let mut want: Vec<(Slot, window::Id, layout::R, Option<String>, bool)> = Vec::new();
        match &self.showing {
            None => {
                want.push((Slot::Main, self.main, layout::deck_slide(w, h, ratio), Some(web::slide_url(&deck, idx, "view", false)), true));
                if self.created.contains(&Slot::Next) { want.push((Slot::Next, self.main, layout::R { x: 0.0, y: 0.0, w: 1.0, h: 1.0 }, None, false)) }
            }
            Some(s) => {
                let (cur, next) = layout::presenter(w, h, ratio);
                want.push((Slot::Main, self.main, cur, Some(web::slide_url(&deck, idx, "view", true)), true));
                let n = s.show.next_index();
                want.push((Slot::Next, self.main, next, n.map(|n| web::slide_url(&deck, n, "view", true)), n.is_some()));
                if s.audience_ready {
                    let r = layout::audience(s.audience_size.width, s.audience_size.height, ratio);
                    want.push((Slot::Audience, s.audience, r, Some(web::slide_url(&deck, idx, "show", false)), s.show.screen.is_none()));
                }
            }
        }
        for (slot, win, r, url, visible) in want {
            let zoom = self.zoom_for(r);
            if !self.created.contains(&slot) {
                let Some(url) = url else { continue };
                if slot == Slot::Main && !self.main_ready { continue }
                self.created.insert(slot);
                self.urls.insert(slot, url.clone());
                t.push(web::create(win, slot, self.current.clone(), self.tx.clone(), url, r, zoom, Msg::Ignore));
                if !visible { t.push(web::with(win, slot, Msg::Ignore, |v| { let _ = v.set_visible(false); })) }
                continue;
            }
            let load = url.filter(|u| self.urls.get(&slot) != Some(u));
            if let Some(u) = &load { self.urls.insert(slot, u.clone()); }
            t.push(web::with(win, slot, Msg::Ignore, move |v| {
                let _ = v.set_bounds(layout_rect(r));
                let _ = v.zoom(zoom);
                if let Some(u) = load { let _ = v.load_url(&u); }
                let _ = v.set_visible(visible);
            }));
        }
        Task::batch(t)
    }

    fn open(&mut self, p: PathBuf) -> Task<Msg> {
        self.error = None;
        match deck::open_package(&p, &self.paths.zip_cache) {
            Ok(d) if d.slides.is_empty() => { self.error = Some("Bộ slide không có slide nào.".into()); Task::none() }
            Ok(d) => {
                let p = std::fs::canonicalize(&p).unwrap_or(p);
                let title = if d.title.is_empty() { p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default() } else { d.title.clone() };
                self.recent.push(RecentItem { path: p, title, slides: d.slides.len(), opened_at: now_secs() });
                if let Err(e) = self.recent.save(&self.paths.recent) { eprintln!("Không lưu được danh sách gần đây: {e}") }
                let d = Arc::new(d);
                *self.current.write().unwrap() = Some(d.clone());
                self.deck = Some(d);
                self.idx = 0;
                self.urls.clear(); // cùng tên file ở bộ khác vẫn phải nạp lại
                self.sync()
            }
            Err(e) => { self.error = Some(format!("Không mở được {}: {e}", p.display())); Task::none() }
        }
    }

    fn start(&mut self, from: usize) -> Task<Msg> {
        if self.showing.is_some() || self.deck.is_none() { return Task::none() }
        let total = self.deck.as_ref().map(|d| d.slides.len()).unwrap_or(0);
        let ms = monitors::list();
        let target = monitors::audience_target(&ms, false);
        let position = match target {
            Some(m) => window::Position::Specific(iced::Point::new(m.x as f32 + 40.0, m.y as f32 + 40.0)),
            // tự kiểm tra trên màn ảo không có trình quản lý cửa sổ: đặt cạnh cửa sổ chính để chụp được cả hai
            None if self.selftest.is_some() => window::Position::Specific(iced::Point::new(self.size.width + 20.0, 0.0)),
            None => window::Position::Centered,
        };
        let size = Size::new(1280.0, 720.0);
        let (id, open) = window::open(window::Settings { size, position, decorations: false, exit_on_close_request: false, ..Default::default() });
        self.showing = Some(Showing { show: Show::new(total, from, Instant::now()), audience: id, audience_size: size, audience_ready: false });
        Task::batch([open.map(Msg::AudienceOpened), self.sync()])
    }

    fn end_show(&mut self) -> Task<Msg> {
        let Some(s) = self.showing.take() else { return Task::none() };
        self.idx = s.show.index;
        web::drop_slot(Slot::Audience);
        self.created.remove(&Slot::Audience);
        self.urls.remove(&Slot::Audience);
        // đóng ở vòng sau, khi GTK đã gỡ xong webview con
        Task::batch([Task::done(Msg::CloseAudience(s.audience)), self.sync()])
    }

    fn show_cmd(&mut self, c: Cmd) -> Task<Msg> {
        let Some(s) = self.showing.as_mut() else { return Task::none() };
        let replay_before = s.show.replay;
        let was_swapped = s.show.swapped;
        s.show.run(c, Instant::now());
        if s.show.ended { return self.end_show() }
        let mut t = vec![];
        if s.show.replay != replay_before {
            t.push(web::with(s.audience, Slot::Audience, Msg::Ignore, |v| { let _ = v.reload(); }));
        }
        if s.show.swapped != was_swapped {
            if let Some(m) = monitors::audience_target(&monitors::list(), s.show.swapped) {
                let id = s.audience;
                t.push(window::set_mode(id, window::Mode::Windowed));
                t.push(window::move_to(id, iced::Point::new(m.x as f32 + 40.0, m.y as f32 + 40.0)));
                t.push(window::set_mode(id, window::Mode::Fullscreen));
            }
        }
        t.push(self.sync());
        Task::batch(t)
    }

    /// Phím từ cửa sổ Iced hoặc từ bridge trong slide.
    fn key(&mut self, name: &str, mods: bool) -> Task<Msg> {
        if self.showing.is_some() {
            return match present::key_cmd(name, mods) { Some(c) => self.show_cmd(c), None => Task::none() };
        }
        let Some(d) = &self.deck else { return Task::none() };
        let last = d.slides.len().saturating_sub(1);
        if mods { return Task::none() }
        match name {
            "ArrowDown" | "ArrowRight" | "PageDown" => self.update(Msg::Go((self.idx + 1).min(last))),
            "ArrowUp" | "ArrowLeft" | "PageUp" => self.update(Msg::Go(self.idx.saturating_sub(1))),
            "Home" => self.update(Msg::Go(0)),
            "End" => self.update(Msg::Go(last)),
            "F5" => self.start(0),
            _ => Task::none(),
        }
    }

    fn update(&mut self, m: Msg) -> Task<Msg> {
        match m {
            Msg::MainOpened(size) => { self.size = size; self.main_ready = true; self.sync() }
            Msg::Resized(id, size) if id == self.main => { self.size = size; self.sync() }
            Msg::Resized(id, size) => {
                if let Some(s) = self.showing.as_mut().filter(|s| s.audience == id) { s.audience_size = size; }
                self.sync()
            }
            Msg::AudienceOpened(id) => {
                let Some(s) = self.showing.as_mut().filter(|s| s.audience == id) else { return Task::none() };
                s.audience_ready = true;
                // màn ảo khi tự kiểm tra không có trình quản lý cửa sổ: toàn màn hình sẽ kéo cửa sổ về góc, đè màn người trình bày
                let full = if self.selftest.is_some() { Task::none() } else { window::set_mode(id, window::Mode::Fullscreen) };
                Task::batch([full, window::gain_focus(id), self.sync()])
            }
            Msg::CloseRequested(id) if id == self.main => { web::drop_all(); iced::exit() }
            Msg::CloseRequested(id) => {
                if self.showing.as_ref().is_some_and(|s| s.audience == id) { self.end_show() } else { window::close(id) }
            }
            Msg::CloseAudience(id) => window::close(id),
            Msg::Closed(_) => Task::none(),
            Msg::PickFolder => Task::perform(async { rfd::AsyncFileDialog::new().set_title("Mở thư mục bộ slide").pick_folder().await.map(|h| h.path().to_path_buf()) }, Msg::Picked),
            Msg::PickFile => Task::perform(async {
                rfd::AsyncFileDialog::new().set_title("Mở file bộ slide").add_filter("Gói slide", &["zip", "hpdeck"]).pick_file().await.map(|h| h.path().to_path_buf())
            }, Msg::Picked),
            Msg::Picked(Some(p)) | Msg::Open(p) | Msg::Dropped(p) => self.open(p),
            Msg::Picked(None) => Task::none(),
            Msg::Forget(p) => { self.recent.forget(&p); let _ = self.recent.save(&self.paths.recent); Task::none() }
            Msg::Home => {
                let t = self.end_show();
                self.deck = None;
                Task::batch([t, self.sync()])
            }
            Msg::Go(i) => {
                let last = self.deck.as_ref().map(|d| d.slides.len().saturating_sub(1)).unwrap_or(0);
                self.idx = i.min(last);
                self.sync()
            }
            Msg::Start(i) => self.start(i),
            Msg::Show(c) => self.show_cmd(c),
            Msg::Key(k, mods) => match key_name(&k) {
                Some(n) => self.key(&n, mods.control() || mods.alt() || mods.logo()),
                None => Task::none(),
            },
            Msg::Tick => {
                #[cfg(target_os = "linux")]
                while gtk::events_pending() { gtk::main_iteration_do(false); }
                let mut t = vec![];
                while let Ok((_slot, s)) = self.rx.try_recv() {
                    let Ok(v) = serde_json::from_str::<serde_json::Value>(&s) else { continue };
                    match v["kind"].as_str() {
                        Some("key") => t.push(self.key(v["key"].as_str().unwrap_or(""), v["mods"].as_bool().unwrap_or(false))),
                        Some("click") => t.push(self.show_cmd(Cmd::Next)),
                        _ => {}
                    }
                }
                if let Some(n) = self.selftest.as_mut() { *n += 1; let n = *n; t.push(self.selftest_step(n)); }
                Task::batch(t)
            }
            Msg::Ignore => Task::none(),
        }
    }

    /// OPENDECK_SELFTEST=1: chạy kịch bản và in mốc "MARK shotN" để script bên ngoài chụp màn hình.
    fn selftest_step(&mut self, n: u32) -> Task<Msg> {
        let mark = |s: &str| { use std::io::Write; println!("MARK {s}"); let _ = std::io::stdout().flush(); };
        match n {
            120 => { mark("home"); Task::none() }
            150 => { let p = std::env::var("OPENDECK_SELFTEST").unwrap_or_default(); self.update(Msg::Open(p.into())) }
            260 => { mark("deck"); self.update(Msg::Go(3)) }
            330 => { mark("deck2"); self.update(Msg::Start(3)) }
            470 => { mark("show"); self.key("ArrowRight", false) }
            540 => { mark(&format!("idx {}", self.showing.as_ref().map(|s| s.show.index).unwrap_or(99))); self.key("b", false) }
            600 => { mark("black"); self.key("Escape", false) }
            680 => { mark(&format!("ended {}", self.showing.is_none())); self.update(Msg::CloseRequested(self.main)) }
            _ => Task::none(),
        }
    }

    fn subscription(&self) -> Subscription<Msg> {
        Subscription::batch([
            iced::time::every(std::time::Duration::from_millis(16)).map(|_| Msg::Tick),
            window::resize_events().map(|(id, s)| Msg::Resized(id, s)),
            window::close_events().map(Msg::Closed),
            window::close_requests().map(Msg::CloseRequested),
            window::events().map(|(_, e)| match e { window::Event::FileDropped(p) => Msg::Dropped(p), _ => Msg::Ignore }),
            keyboard::listen().map(|e| match e {
                keyboard::Event::KeyPressed { key, modifiers, .. } => Msg::Key(key, modifiers),
                _ => Msg::Ignore,
            }),
        ])
    }
}

fn layout_rect(r: layout::R) -> wry::Rect {
    wry::Rect { position: wry::dpi::LogicalPosition::new(r.x as f64, r.y as f64).into(), size: wry::dpi::LogicalSize::new(r.w as f64, r.h as f64).into() }
}

/// Bảng màu sáng của Iced, đổi màu chính sang xanh OpenDeck (#2563eb).
fn theme() -> iced::Theme {
    let p = iced::theme::Palette { primary: iced::Color::from_rgb8(0x25, 0x63, 0xeb), ..iced::theme::Palette::LIGHT };
    iced::Theme::custom("OpenDeck", p)
}

fn main() -> iced::Result {
    iced::daemon(App::boot, App::update, view::view)
        .title(|a: &App, id| view::title(a, id))
        .theme(|_: &App, _| theme())
        .subscription(App::subscription)
        .run()
}
