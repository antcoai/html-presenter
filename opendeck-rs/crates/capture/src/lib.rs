//! Chụp slide bằng Chrome/Chromium chạy ẩn (headless), thay cho cửa sổ ẩn của Electron:
//! ảnh thu nhỏ (src/main.js makeThumbsNow), ảnh cho trợ lý AI (aiShoot), và chụp để xuất file
//! (src/export/service.js `capture`, chữ đọc bằng src/export/extract.js).
//!
//! Cách đưa file bộ slide cho Chrome: một máy chủ HTTP tạm trên 127.0.0.1, cổng ngẫu nhiên, đường dẫn
//! có mã bí mật, chỉ phục vụ file nằm trong thư mục bộ (qua `deck::resolve` + kiểm tra đường dẫn thật).
//! Mỗi trang còn bật `Fetch` (chặn yêu cầu) như `openStage` bản gốc: chỉ cho tải từ máy chủ đó,
//! mọi địa chỉ khác (Internet, mạng nội bộ, cổng khác trên máy) đều bị chặn.

mod chrome;
mod server;

pub use chrome::find_chrome;
pub use server::{encode_component, DeckServer};

use chromiumoxide::cdp::browser_protocol::emulation::{SetDeviceMetricsOverrideParams, SetFocusEmulationEnabledParams};
use chromiumoxide::cdp::browser_protocol::target::CreateTargetParams;
use chromiumoxide::cdp::browser_protocol::fetch::{self, ContinueRequestParams, EventRequestPaused, FailRequestParams, RequestPattern};
use chromiumoxide::cdp::browser_protocol::network::ErrorReason;
use chromiumoxide::cdp::browser_protocol::page::{CaptureScreenshotFormat, CaptureScreenshotParams, EventLoadEventFired, NavigateParams, Viewport};
use chromiumoxide::cdp::js_protocol::runtime::EvaluateParams;
use chromiumoxide::{Browser, BrowserConfig, Page};
use deck::Deck;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::task::JoinHandle;

/// Mã chạy trong slide: `hpSettle()` đợi slide yên, `hpText(W,H,giấu)` đọc chữ.
pub const EXTRACT_JS: &str = include_str!("extract.js");
/// Số trang chụp song song (như bản gốc).
pub const PARALLEL: usize = 3;

#[derive(Debug, thiserror::Error)]
pub enum CaptureError {
    #[error("Không tìm thấy Chrome hay Chromium trên máy. Cài Google Chrome, hoặc đặt biến OPENDECK_CHROME trỏ tới nó.")]
    NoChrome,
    #[error("Không mở được Chrome: {0}")]
    Launch(String),
    #[error("Lỗi điều khiển Chrome: {0}")]
    Cdp(String),
    #[error("Lỗi trong slide: {0}")]
    Script(String),
    #[error("Không có slide số {0}")]
    BadIndex(usize),
    #[error("Không chụp được slide")]
    Empty,
    #[error("Đã dừng")]
    Stopped,
    #[error("{0}")]
    Io(#[from] std::io::Error),
}
pub type Result<T, E = CaptureError> = std::result::Result<T, E>;

fn cdp(e: impl std::fmt::Display) -> CaptureError {
    CaptureError::Cdp(e.to_string())
}

/// Nút dừng dùng chung (như AbortController).
#[derive(Clone, Default, Debug)]
pub struct Cancel(Arc<AtomicBool>);
impl Cancel {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst)
    }
    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
    fn check(&self) -> Result<()> {
        if self.is_cancelled() { Err(CaptureError::Stopped) } else { Ok(()) }
    }
}

#[derive(Debug, Clone, Default)]
pub struct LaunchOpts {
    /// Đường dẫn Chrome; bỏ trống thì tự tìm (xem [`find_chrome`]).
    pub chrome: Option<PathBuf>,
    /// Thư mục hồ sơ riêng cho Chrome; bỏ trống thì tạo thư mục tạm và xoá khi đóng.
    pub user_data_dir: Option<PathBuf>,
    /// Thêm `--no-sandbox` (máy chủ/CI chạy bằng root).
    pub no_sandbox: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum ImageFormat {
    Jpeg(u8),
    Png,
}

#[derive(Debug, Clone)]
pub struct CaptureOpts {
    /// Bề ngang ảnh ra (px); `None` thì dùng `scale`.
    pub width: Option<u32>,
    /// Hệ số phóng so với cỡ slide khi `width` là None.
    pub scale: f64,
    /// Mở slide với `?final` (hiệu ứng ở trạng thái cuối).
    pub final_state: bool,
    pub format: ImageFormat,
    /// Đợi thêm sau khi trang tải xong (ms).
    pub wait_ms: u64,
    /// Chạy `hpSettle()` (đợi phông, ảnh, chữ tự gõ, tua hết hiệu ứng) trước khi chụp.
    pub settle: bool,
}

impl CaptureOpts {
    /// Ảnh thu nhỏ: rộng 480, JPEG 82, đợi 2,2 giây (makeThumbsNow).
    pub fn thumbnail() -> Self {
        Self { width: Some(480), scale: 1.0, final_state: false, format: ImageFormat::Jpeg(82), wait_ms: 2200, settle: false }
    }
    /// Ảnh cho trợ lý AI xem lại: rộng 1100, JPEG 85, trạng thái cuối (aiShoot).
    pub fn ai_still() -> Self {
        Self { width: Some(1100), scale: 1.0, final_state: true, format: ImageFormat::Jpeg(85), wait_ms: 1300, settle: false }
    }
}

/// Một dòng chữ hiển thị (cho lớp chữ vô hình của PDF).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TextLine {
    #[serde(rename = "t")]
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Color {
    /// "RRGGBB"
    pub hex: String,
    #[serde(rename = "a")]
    pub alpha: f64,
}

/// Một đoạn chữ cùng kiểu trong một dòng.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TextRun {
    #[serde(rename = "t")]
    pub text: String,
    /// cỡ chữ (px)
    #[serde(rename = "s")]
    pub font_size: f64,
    #[serde(rename = "b")]
    pub bold: bool,
    #[serde(rename = "i")]
    pub italic: bool,
    #[serde(rename = "u")]
    pub underline: bool,
    #[serde(rename = "k")]
    pub strike: bool,
    /// giãn chữ (px)
    #[serde(rename = "ls")]
    pub letter_spacing: f64,
    #[serde(rename = "f")]
    pub font: String,
    #[serde(rename = "c")]
    pub color: Color,
}

/// Ô chữ (cho PowerPoint): vị trí theo px của slide, các dòng giữ đúng chỗ ngắt.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TextBox {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// text-align của CSS: left/center/right/start/end/justify
    #[serde(rename = "al")]
    pub align: String,
    /// chiều cao dòng (px)
    #[serde(rename = "lh")]
    pub line_height: f64,
    pub lines: Vec<Vec<TextRun>>,
}

impl TextBox {
    /// Chữ thuần, mỗi dòng một hàng.
    pub fn text(&self) -> String {
        self.lines.iter().map(|l| l.iter().map(|r| r.text.as_str()).collect::<String>()).collect::<Vec<_>>().join("\n")
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct SlideText {
    pub lines: Vec<TextLine>,
    pub boxes: Vec<TextBox>,
}

/// Một slide đã chụp để xuất file.
#[derive(Debug, Clone)]
pub struct SlideShot {
    pub jpeg: Vec<u8>,
    /// cỡ ảnh (px)
    pub w: u32,
    pub h: u32,
    pub text: SlideText,
}

pub struct Capturer {
    browser: Browser,
    handler: JoinHandle<()>,
    temp_dir: Option<PathBuf>,
    pid: Option<u32>,
}

impl Capturer {
    pub async fn launch(opts: LaunchOpts) -> Result<Self> {
        let exe = match opts.chrome {
            Some(p) => p,
            None => find_chrome().ok_or(CaptureError::NoChrome)?,
        };
        let (dir, temp_dir) = match opts.user_data_dir {
            Some(d) => (d, None),
            None => {
                let d = std::env::temp_dir().join(format!("opendeck-chrome-{}-{:08x}", std::process::id(), rand::random::<u32>()));
                (d.clone(), Some(d))
            }
        };
        std::fs::create_dir_all(&dir)?;
        let mut b = BrowserConfig::builder()
            .chrome_executable(&exe)
            .new_headless_mode()
            .user_data_dir(&dir)
            .viewport(None)
            .launch_timeout(Duration::from_secs(30))
            .request_timeout(Duration::from_secs(30))
            .arg(("autoplay-policy", "no-user-gesture-required"))
            .arg("disable-gpu-sandbox")
            .arg("no-default-browser-check");
        if opts.no_sandbox {
            b = b.no_sandbox();
        }
        let cfg = b.build().map_err(CaptureError::Launch)?;
        let (mut browser, mut handler) = Browser::launch(cfg).await.map_err(|e| CaptureError::Launch(e.to_string()))?;
        let pid = browser.get_mut_child().and_then(|c| c.inner.id());
        // Chrome ghi log ra stderr: đọc bỏ để ống không bị đầy làm Chrome đứng
        if let Some(err) = browser.get_mut_child().and_then(|c| c.stderr.take()) {
            let mut e = err.into_inner();
            tokio::spawn(async move {
                let _ = tokio::io::copy(&mut e, &mut tokio::io::sink()).await;
            });
        }
        let handler = tokio::spawn(async move { while handler.next().await.is_some() {} });
        Ok(Self { browser, handler, temp_dir, pid })
    }

    /// PID tiến trình Chrome chính (để theo dõi/dọn).
    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    /// Đóng Chrome, đợi nó thoát hẳn, xoá hồ sơ tạm.
    pub async fn close(mut self) {
        let _ = tokio::time::timeout(Duration::from_secs(5), self.browser.close()).await;
        if tokio::time::timeout(Duration::from_secs(5), self.browser.wait()).await.is_err() {
            let _ = self.browser.kill().await;
        }
        self.handler.abort();
        if let Some(d) = self.temp_dir.take() {
            let _ = std::fs::remove_dir_all(d);
        }
    }

    async fn stage(&self, srv: &DeckServer, size: (u32, u32)) -> Result<Stage> {
        // mỗi trang một cửa sổ riêng: tab nằm sau không được vẽ, requestAnimationFrame không chạy
        // (slide dùng rAF để bắt đầu hiệu ứng, chụp sẽ ra trang trống)
        let target = CreateTargetParams::builder().url("about:blank").new_window(true).build().map_err(CaptureError::Cdp)?;
        let page = self.browser.new_page(target).await.map_err(cdp)?;
        let st = Stage { page, guard: None };
        st.page.execute(SetDeviceMetricsOverrideParams::new(size.0 as i64, size.1 as i64, 1.0, false)).await.map_err(cdp)?;
        st.page.execute(SetFocusEmulationEnabledParams::new(true)).await.map_err(cdp)?;
        // chỉ cho tải file của chính bộ slide
        let mut paused = st.page.event_listener::<EventRequestPaused>().await.map_err(cdp)?;
        let page = st.page.clone();
        let base = srv.base.clone();
        let guard = tokio::spawn(async move {
            while let Some(ev) = paused.next().await {
                let id = ev.request_id.clone();
                if ev.request.url.starts_with(&base) {
                    let _ = page.execute(ContinueRequestParams::new(id)).await;
                } else {
                    let _ = page.execute(FailRequestParams::new(id, ErrorReason::BlockedByClient)).await;
                }
            }
        });
        let st = Stage { guard: Some(guard), ..st };
        st.page
            .execute(fetch::EnableParams::builder().pattern(RequestPattern::builder().url_pattern("*").build()).build())
            .await
            .map_err(cdp)?;
        Ok(st)
    }

    /// Chụp một slide.
    pub async fn capture_slide(&self, deck: &Deck, idx: usize, opts: &CaptureOpts) -> Result<Vec<u8>> {
        let slide = deck.slides.get(idx).ok_or(CaptureError::BadIndex(idx))?;
        let srv = DeckServer::start(&deck.root).await?;
        let st = self.stage(&srv, deck.size).await?;
        let r = st.shoot(&srv, &slide.file, deck.size, opts).await;
        st.close().await;
        r
    }

    /// Chụp nhiều slide, `PARALLEL` trang cùng lúc; `on(số slide, kết quả)` gọi ngay khi từng ảnh xong.
    pub async fn capture_slides<F>(&self, deck: &Deck, idx: &[usize], opts: &CaptureOpts, cancel: &Cancel, on: F) -> Result<()>
    where
        F: Fn(usize, Result<Vec<u8>>) + Send + Sync,
    {
        if let Some(&bad) = idx.iter().find(|&&i| i >= deck.slides.len()) {
            return Err(CaptureError::BadIndex(bad));
        }
        let srv = DeckServer::start(&deck.root).await?;
        let next = AtomicUsize::new(0);
        let worker = || async {
            cancel.check()?;
            let st = self.stage(&srv, deck.size).await?;
            let r: Result<()> = async {
                loop {
                    let k = next.fetch_add(1, Ordering::SeqCst);
                    let Some(&i) = idx.get(k) else { return Ok(()) };
                    cancel.check()?;
                    on(i, st.shoot(&srv, &deck.slides[i].file, deck.size, opts).await);
                }
            }
            .await;
            st.close().await;
            r
        };
        let n = PARALLEL.min(idx.len()).max(1);
        let rs = futures::future::join_all((0..n).map(|_| worker())).await;
        rs.into_iter().collect()
    }

    /// Ảnh thu nhỏ của mọi slide (rộng `width`, JPEG chất lượng `quality`).
    pub async fn thumbnails<F>(&self, deck: &Deck, width: u32, quality: u8, cancel: &Cancel, on: F) -> Result<()>
    where
        F: Fn(usize, Result<Vec<u8>>) + Send + Sync,
    {
        let opts = CaptureOpts { width: Some(width), format: ImageFormat::Jpeg(quality), ..CaptureOpts::thumbnail() };
        let all: Vec<usize> = (0..deck.slides.len()).collect();
        self.capture_slides(deck, &all, &opts, cancel, on).await
    }

    /// Đọc chữ trên slide (trạng thái cuối): dòng chữ và ô chữ, theo px của slide.
    pub async fn extract_text_boxes(&self, deck: &Deck, idx: usize) -> Result<SlideText> {
        let slide = deck.slides.get(idx).ok_or(CaptureError::BadIndex(idx))?;
        let srv = DeckServer::start(&deck.root).await?;
        let st = self.stage(&srv, deck.size).await?;
        let r = async {
            st.open(&srv, &slide.file, true).await?;
            st.eval(&format!("{EXTRACT_JS};hpSettle()")).await?;
            let v = st.eval(&format!("hpText({},{},false)", deck.size.0, deck.size.1)).await?;
            serde_json::from_value(v).map_err(|e| CaptureError::Script(e.to_string()))
        }
        .await;
        st.close().await;
        r
    }

    /// Chụp mọi slide để xuất PDF/PowerPoint (service.js `capture`): trạng thái cuối, đọc chữ,
    /// `hide` giấu chữ đã đọc được khỏi ảnh (PowerPoint dùng ô chữ thật thay vào).
    /// Ảnh JPEG 88, phóng 1,5 lần (tối đa rộng 3840).
    pub async fn capture_export(&self, deck: &Deck, hide: bool, cancel: &Cancel, progress: &(dyn Fn(usize, usize) + Send + Sync)) -> Result<Vec<SlideShot>> {
        let (w, h) = deck.size;
        let total = deck.slides.len();
        let k = 1.5f64.min(3840.0 / w as f64);
        let srv = DeckServer::start(&deck.root).await?;
        let next = AtomicUsize::new(0);
        let done = AtomicUsize::new(0);
        let failed = AtomicBool::new(false);
        let out: std::sync::Mutex<Vec<Option<SlideShot>>> = std::sync::Mutex::new(vec![None; total]);
        let worker = || async {
            cancel.check()?;
            let st = self.stage(&srv, deck.size).await?;
            let r: Result<()> = async {
                loop {
                    let i = next.fetch_add(1, Ordering::SeqCst);
                    if i >= total || failed.load(Ordering::SeqCst) {
                        return Ok(());
                    }
                    cancel.check()?;
                    st.open(&srv, &deck.slides[i].file, true).await?;
                    st.eval(&format!("{EXTRACT_JS};hpSettle()")).await?;
                    let v = st.eval(&format!("hpText({w},{h},{hide})")).await?;
                    let text: SlideText = serde_json::from_value(v).map_err(|e| CaptureError::Script(e.to_string()))?;
                    let jpeg = st.screenshot(w, h, k, ImageFormat::Jpeg(88)).await?;
                    let (iw, ih) = jpeg_size(&jpeg).ok_or(CaptureError::Empty)?;
                    out.lock().unwrap()[i] = Some(SlideShot { jpeg, w: iw, h: ih, text });
                    progress(done.fetch_add(1, Ordering::SeqCst) + 1, total);
                }
            }
            .await;
            if r.is_err() {
                failed.store(true, Ordering::SeqCst);
            }
            st.close().await;
            r
        };
        // đợi mọi luồng dừng hẳn rồi mới báo lỗi, không để sót trang
        let rs = futures::future::join_all((0..PARALLEL.min(total).max(1)).map(|_| worker())).await;
        rs.into_iter().collect::<Result<()>>()?;
        out.into_inner().unwrap().into_iter().map(|s| s.ok_or(CaptureError::Empty)).collect()
    }
}

impl Drop for Capturer {
    fn drop(&mut self) {
        // quên gọi close(): vẫn không để Chrome chạy mồ côi
        if let Some(c) = self.browser.get_mut_child() {
            let _ = c.inner.start_kill();
        }
        self.handler.abort();
        if let Some(d) = self.temp_dir.take() {
            let _ = std::fs::remove_dir_all(d);
        }
    }
}

struct Stage {
    page: Page,
    guard: Option<JoinHandle<()>>,
}

impl Stage {
    async fn close(self) {
        if let Some(g) = &self.guard {
            g.abort();
        }
        let _ = tokio::time::timeout(Duration::from_secs(5), self.page.close()).await;
    }

    /// Mở slide và đợi sự kiện tải xong (tối đa 10 giây).
    async fn open(&self, srv: &DeckServer, file: &str, final_state: bool) -> Result<()> {
        let mut loaded = self.page.event_listener::<EventLoadEventFired>().await.map_err(cdp)?;
        let url = srv.url(file) + if final_state { "?final" } else { "" };
        self.page.execute(NavigateParams::new(url)).await.map_err(cdp)?;
        let _ = tokio::time::timeout(Duration::from_secs(10), loaded.next()).await;
        Ok(())
    }

    async fn eval(&self, expr: &str) -> Result<serde_json::Value> {
        let p = EvaluateParams::builder().expression(expr).await_promise(true).return_by_value(true).build().map_err(CaptureError::Script)?;
        let r = self.page.execute(p).await.map_err(cdp)?.result.clone();
        if let Some(ex) = r.exception_details {
            let msg = ex.exception.as_ref().and_then(|e| e.description.clone()).unwrap_or(ex.text);
            return Err(CaptureError::Script(msg));
        }
        Ok(r.result.value.unwrap_or(serde_json::Value::Null))
    }

    async fn screenshot(&self, w: u32, h: u32, scale: f64, format: ImageFormat) -> Result<Vec<u8>> {
        let (fmt, q) = match format {
            ImageFormat::Jpeg(q) => (CaptureScreenshotFormat::Jpeg, Some(q.min(100) as i64)),
            ImageFormat::Png => (CaptureScreenshotFormat::Png, None),
        };
        let mut p = CaptureScreenshotParams::builder()
            .format(fmt)
            .clip(Viewport { x: 0.0, y: 0.0, width: w as f64, height: h as f64, scale })
            .build();
        p.quality = q;
        let r = self.page.execute(p).await.map_err(cdp)?;
        use base64::Engine;
        let b = base64::engine::general_purpose::STANDARD.decode(AsRef::<str>::as_ref(&r.result.data)).map_err(cdp)?;
        if b.is_empty() {
            return Err(CaptureError::Empty);
        }
        Ok(b)
    }

    async fn shoot(&self, srv: &DeckServer, file: &str, size: (u32, u32), o: &CaptureOpts) -> Result<Vec<u8>> {
        self.open(srv, file, o.final_state).await?;
        if o.settle {
            self.eval(&format!("{EXTRACT_JS};hpSettle()")).await?;
        }
        if o.wait_ms > 0 {
            tokio::time::sleep(Duration::from_millis(o.wait_ms)).await;
        }
        let scale = match o.width {
            Some(px) => px as f64 / size.0 as f64,
            None => o.scale,
        };
        self.screenshot(size.0, size.1, scale, o.format).await
    }
}

/// Cỡ ảnh JPEG (rộng, cao) đọc từ khung SOF.
pub fn jpeg_size(b: &[u8]) -> Option<(u32, u32)> {
    let mut i = 2;
    while i + 9 <= b.len() {
        if b[i] != 0xFF {
            return None;
        }
        let m = b[i + 1];
        let n = u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize;
        if (0xC0..=0xC3).contains(&m) {
            let h = u16::from_be_bytes([b[i + 5], b[i + 6]]) as u32;
            let w = u16::from_be_bytes([b[i + 7], b[i + 8]]) as u32;
            return Some((w, h));
        }
        i += 2 + n;
    }
    None
}
