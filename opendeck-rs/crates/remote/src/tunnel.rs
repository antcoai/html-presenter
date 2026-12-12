//! Cloudflare Quick Tunnel (cloudflared) và URL public tự nhập (port của src/lib/tunnel.js).

use regex::Regex;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::sync::{mpsc, oneshot, watch};

const START_LIMIT: Duration = Duration::from_secs(45);

/// Trạng thái hiện trong app (JSON camelCase như `tunnel.status()` bản cũ).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelStatus {
    pub running: bool,
    pub starting: bool,
    pub downloading: bool,
    pub download_pct: u8,
    /// "cloudflared" | "custom" | null
    pub mode: Option<String>,
    pub url: String,
    pub custom_url: String,
    pub stage: String,
    pub error: String,
    pub installed: bool,
}

/// Tên file cloudflared trên GitHub releases cho hệ điều hành / kiến trúc (giá trị như
/// `std::env::consts::OS` / `ARCH`). macOS và nền tảng khác: None (cài bằng brew).
pub fn asset_name(os: &str, arch: &str) -> Option<String> {
    let arch = if matches!(arch, "aarch64" | "arm64") { "arm64" } else { "amd64" };
    match os {
        "windows" => Some(format!("cloudflared-windows-{arch}.exe")),
        "linux" => Some(format!("cloudflared-linux-{arch}")),
        _ => None,
    }
}

/// Link tải bản mới nhất.
pub fn download_url(os: &str, arch: &str) -> Option<String> {
    asset_name(os, arch).map(|a| format!("https://github.com/cloudflare/cloudflared/releases/latest/download/{a}"))
}

/// Tìm `https://<tên>.trycloudflare.com` trong log của cloudflared.
pub fn parse_tunnel_url(text: &str) -> Option<String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)https://[a-z0-9-]+\.trycloudflare\.com").unwrap())
        .find(text)
        .map(|m| m.as_str().to_string())
}

/// cloudflared đã nối được với Cloudflare chưa.
pub fn is_registered(text: &str) -> bool {
    text.to_ascii_lowercase().contains("registered tunnel connection")
}

/// Chuẩn hoá URL tự nhập: rỗng → Ok(None); sai dạng → Err(thông báo).
pub fn clean_custom_url(raw: &str) -> Result<Option<String>, String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let clean = raw.trim().trim_end_matches('/');
    if clean.is_empty() { return Ok(None); }
    let re = RE.get_or_init(|| Regex::new(r"(?i)^https?://[^\s/$.?#].[^\s]*$").unwrap());
    if re.is_match(clean) { Ok(Some(clean.to_string())) } else { Err("URL không hợp lệ (cần bắt đầu bằng https:// hoặc http://).".into()) }
}

fn bin_name() -> &'static str { if cfg!(windows) { "cloudflared.exe" } else { "cloudflared" } }

type OnStatus = Box<dyn Fn(TunnelStatus) + Send + Sync>;

struct TInner {
    local_bin: PathBuf,
    state: Mutex<TunnelStatus>,
    kill: Mutex<Option<oneshot::Sender<()>>>,
    run_id: AtomicU64,
    on_status: OnStatus,
}

/// Quản lý đường hầm. Clone rẻ (dùng chung bên trong).
#[derive(Clone)]
pub struct TunnelManager {
    inner: Arc<TInner>,
}

impl TunnelManager {
    /// `bin_dir`: thư mục lưu cloudflared tải về (vd. `<dữ liệu app>/bin`).
    /// `on_status`: gọi mỗi khi trạng thái đổi (app báo lên giao diện và gọi `RemoteServer::set_public_base`).
    pub fn new(bin_dir: impl Into<PathBuf>, on_status: impl Fn(TunnelStatus) + Send + Sync + 'static) -> Self {
        let local_bin = bin_dir.into().join(bin_name());
        let t = Self {
            inner: Arc::new(TInner {
                local_bin,
                state: Mutex::new(TunnelStatus::default()),
                kill: Mutex::new(None),
                run_id: AtomicU64::new(0),
                on_status: Box::new(on_status),
            }),
        };
        t.status();
        t
    }

    /// cloudflared trong thư mục của app, hoặc trong PATH.
    pub fn find_binary(&self) -> Option<PathBuf> {
        if self.inner.local_bin.is_file() { return Some(self.inner.local_bin.clone()); }
        let path = std::env::var_os("PATH")?;
        std::env::split_paths(&path).map(|d| d.join(bin_name())).find(|p| p.is_file())
    }

    pub fn status(&self) -> TunnelStatus {
        let installed = self.find_binary().is_some();
        let mut st = self.inner.state.lock().unwrap();
        st.installed = installed;
        st.clone()
    }

    fn update(&self, f: impl FnOnce(&mut TunnelStatus)) {
        f(&mut self.inner.state.lock().unwrap());
        self.emit();
    }

    fn emit(&self) { (self.inner.on_status)(self.status()); }

    /// Tải cloudflared từ GitHub releases về `bin_dir` (báo tiến độ qua `download_pct`).
    pub async fn download(&self) -> TunnelStatus {
        if self.inner.state.lock().unwrap().downloading || self.find_binary().is_some() { return self.status(); }
        let Some(url) = download_url(std::env::consts::OS, std::env::consts::ARCH) else {
            let msg = if cfg!(target_os = "macos") {
                "Trên macOS hãy cài nhanh bằng Terminal: brew install cloudflared (hoặc dán URL ngrok/Tailscale bên dưới)."
            } else {
                "Nền tảng chưa hỗ trợ tải tự động cloudflared."
            };
            self.update(|s| s.error = msg.into());
            return self.status();
        };
        self.update(|s| { s.downloading = true; s.download_pct = 0; s.error.clear(); });
        let tmp = self.inner.local_bin.with_extension("tmp");
        match self.fetch_to(&url, &tmp).await {
            Ok(()) => self.update(|s| { s.downloading = false; s.download_pct = 100; s.installed = true; }),
            Err(e) => {
                let _ = std::fs::remove_file(&tmp);
                self.update(|s| { s.downloading = false; s.error = e; });
            }
        }
        self.status()
    }

    async fn fetch_to(&self, url: &str, tmp: &Path) -> Result<(), String> {
        let client = reqwest::Client::builder()
            .user_agent("OpenDeck")
            .redirect(reqwest::redirect::Policy::limited(6))
            .build()
            .map_err(|e| e.to_string())?;
        let mut res = client.get(url).send().await.map_err(|e| e.to_string())?;
        if res.status().as_u16() != 200 {
            return Err(format!("HTTP {} khi tải cloudflared.", res.status().as_u16()));
        }
        let total = res.content_length().unwrap_or(0);
        if let Some(dir) = tmp.parent() { std::fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
        let mut buf = Vec::with_capacity(total as usize);
        let mut last = 255u8;
        while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
            buf.extend_from_slice(&chunk);
            if let Some(pct) = (buf.len() as u64 * 100).checked_div(total) {
                let pct = pct.min(99) as u8;
                if pct != last && pct.is_multiple_of(5) {
                    last = pct;
                    self.update(|s| s.download_pct = pct);
                }
            }
        }
        std::fs::write(tmp, &buf).map_err(|e| e.to_string())?;
        std::fs::rename(tmp, &self.inner.local_bin).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&self.inner.local_bin, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    /// Mở Quick Tunnel tới máy chủ cục bộ `local_port`; trả về khi URL dùng được (hoặc lỗi / quá 45 s).
    pub async fn start(&self, local_port: u16) -> TunnelStatus {
        if local_port == 0 {
            self.update(|s| s.error = "Cần bật máy chủ điều khiển trước khi chia sẻ Internet.".into());
            return self.status();
        }
        if self.inner.kill.lock().unwrap().is_some() { return self.status(); }
        let Some(bin) = self.find_binary() else {
            self.update(|s| s.error = "Chưa có cloudflared trên máy.".into());
            return self.status();
        };
        self.update(|s| {
            s.starting = true;
            s.running = false;
            s.mode = Some("cloudflared".into());
            s.url.clear();
            s.custom_url.clear();
            s.stage = "Đang kết nối Cloudflare…".into();
            s.error.clear();
        });

        let mut cmd = tokio::process::Command::new(&bin);
        cmd.args(["tunnel", "--no-autoupdate", "--protocol", "http2", "--url", &format!("http://127.0.0.1:{local_port}")])
            .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                self.update(|s| { s.starting = false; s.running = false; s.mode = None; s.stage.clear(); s.error = e.to_string(); });
                return self.status();
            }
        };
        let run = self.inner.run_id.fetch_add(1, Ordering::SeqCst) + 1;
        let (kill_tx, kill_rx) = oneshot::channel();
        *self.inner.kill.lock().unwrap() = Some(kill_tx);

        let (line_tx, mut lines) = mpsc::unbounded_channel::<String>();
        if let Some(mut o) = child.stdout.take() { let tx = line_tx.clone(); tokio::spawn(async move { pump(&mut o, tx).await }); }
        if let Some(mut e) = child.stderr.take() { let tx = line_tx.clone(); tokio::spawn(async move { pump(&mut e, tx).await }); }
        drop(line_tx);

        // Tiến trình: chờ thoát hoặc bị tắt; thoát khi còn là lần chạy hiện tại thì dọn trạng thái.
        let (exit_tx, mut exited) = watch::channel(false);
        let me = self.clone();
        tokio::spawn(async move {
            tokio::select! {
                _ = child.wait() => {}
                _ = kill_rx => { let _ = child.kill().await; }
            }
            if me.inner.run_id.load(Ordering::SeqCst) == run {
                me.inner.kill.lock().unwrap().take();
                let changed = {
                    let mut s = me.inner.state.lock().unwrap();
                    s.starting = false;
                    s.stage.clear();
                    if s.mode.as_deref() == Some("cloudflared") {
                        let had = !s.url.is_empty();
                        s.running = false;
                        s.mode = None;
                        s.url.clear();
                        if !had && s.error.is_empty() { s.error = "Cloudflare Tunnel đã đóng trước khi cấp URL.".into(); }
                        true
                    } else { false }
                };
                if changed { me.emit(); }
            }
            let _ = exit_tx.send(true);
        });

        let deadline = tokio::time::sleep(START_LIMIT);
        tokio::pin!(deadline);
        let mut candidate = String::new();
        let mut registered = false;
        let mut probing = false;
        let mut dns_ready = false;
        let probe = tokio::time::sleep(Duration::from_secs(3600));
        tokio::pin!(probe);
        let http = reqwest::Client::builder().timeout(Duration::from_secs(3)).build().ok();
        loop {
            tokio::select! {
                _ = &mut deadline => {
                    let msg = if candidate.is_empty() { "Quá thời gian chờ Cloudflare Quick Tunnel (45s).".to_string() }
                        else { "Cloudflare Tunnel đã cấp URL nhưng DNS/HTTPS chưa sẵn sàng sau 45s. Hãy thử lại.".to_string() };
                    self.stop();
                    self.update(|s| s.error = msg);
                    return self.status();
                }
                _ = async { let _ = exited.wait_for(|v| *v).await; } => return self.status(),
                l = lines.recv(), if !probing => {
                    let Some(txt) = l else { continue };
                    if candidate.is_empty() { if let Some(u) = parse_tunnel_url(&txt) { candidate = u; } }
                    if is_registered(&txt) { registered = true; }
                    if !candidate.is_empty() && registered && !probing {
                        probing = true;
                        self.update(|s| s.stage = "Đang chờ DNS Internet sẵn sàng (~15s)…".into());
                        probe.as_mut().reset(tokio::time::Instant::now() + Duration::from_secs(1));
                    }
                }
                _ = &mut probe, if probing => {
                    if self.inner.run_id.load(Ordering::SeqCst) != run { return self.status(); }
                    let host = candidate.trim_start_matches("https://").to_string();
                    if !dns_ready {
                        if tokio::net::lookup_host((host.as_str(), 443)).await.map(|mut a| a.next().is_some()).unwrap_or(false) {
                            dns_ready = true;
                            self.update(|s| s.stage = "Đang kiểm tra kết nối HTTPS…".into());
                        }
                    } else if let Some(c) = &http {
                        let ok = c.get(format!("{candidate}/health")).send().await.map(|r| r.status().as_u16() == 200).unwrap_or(false);
                        if ok {
                            let url = candidate.clone();
                            self.update(|s| { s.starting = false; s.running = true; s.stage.clear(); s.url = url; });
                            return self.status();
                        }
                    }
                    probe.as_mut().reset(tokio::time::Instant::now() + Duration::from_millis(1500));
                }
            }
        }
    }

    /// Dùng URL public tự nhập (ngrok, Tailscale Funnel…); rỗng để bỏ.
    pub fn set_custom_url(&self, raw: &str) -> TunnelStatus {
        match clean_custom_url(raw) {
            Ok(None) => {
                self.stop_process_only();
                self.update(|s| { s.running = false; s.starting = false; s.mode = None; s.url.clear(); s.custom_url.clear(); s.error.clear(); });
            }
            Err(e) => {
                self.stop_process_only();
                self.update(|s| s.error = e);
            }
            Ok(Some(u)) => {
                self.stop_process_only();
                self.update(|s| { s.running = true; s.starting = false; s.mode = Some("custom".into()); s.url = u.clone(); s.custom_url = u; s.error.clear(); });
            }
        }
        self.status()
    }

    fn stop_process_only(&self) {
        self.inner.run_id.fetch_add(1, Ordering::SeqCst);
        if let Some(k) = self.inner.kill.lock().unwrap().take() { let _ = k.send(()); }
    }

    /// Tắt đường hầm và xoá URL.
    pub fn stop(&self) -> TunnelStatus {
        self.stop_process_only();
        self.update(|s| {
            s.running = false;
            s.starting = false;
            s.mode = None;
            s.url.clear();
            s.custom_url.clear();
            s.stage.clear();
            s.error.clear();
        });
        self.status()
    }
}

async fn pump(r: &mut (impl AsyncReadExt + Unpin), tx: mpsc::UnboundedSender<String>) {
    let mut buf = vec![0u8; 8192];
    loop {
        match r.read(&mut buf).await {
            Ok(0) | Err(_) => return,
            Ok(n) => { if tx.send(String::from_utf8_lossy(&buf[..n]).into_owned()).is_err() { return; } }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn assets_per_platform() {
        assert_eq!(asset_name("linux", "x86_64").as_deref(), Some("cloudflared-linux-amd64"));
        assert_eq!(asset_name("linux", "aarch64").as_deref(), Some("cloudflared-linux-arm64"));
        assert_eq!(asset_name("windows", "x86_64").as_deref(), Some("cloudflared-windows-amd64.exe"));
        assert_eq!(asset_name("macos", "aarch64"), None);
        assert_eq!(
            download_url("linux", "x86_64").as_deref(),
            Some("https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64")
        );
    }

    #[test]
    fn url_from_log() {
        let log = "2026-12-12T10:00:00Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |\n\
                   2026-12-12T10:00:00Z INF |  https://quiet-river-1234.trycloudflare.com                                               |";
        assert_eq!(parse_tunnel_url(log).as_deref(), Some("https://quiet-river-1234.trycloudflare.com"));
        assert_eq!(parse_tunnel_url("https://api.trycloudflare.com.evil/x").as_deref(), Some("https://api.trycloudflare.com"));
        assert_eq!(parse_tunnel_url("INF Starting tunnel"), None);
        assert!(is_registered("INF Registered tunnel connection connIndex=0"));
        assert!(!is_registered("INF Starting metrics server"));
    }

    #[test]
    fn custom_url_validation() {
        assert_eq!(clean_custom_url("  https://x.ngrok.app/// "), Ok(Some("https://x.ngrok.app".into())));
        assert_eq!(clean_custom_url(""), Ok(None));
        assert!(clean_custom_url("ftp://x").is_err());
        assert!(clean_custom_url("https:// bad").is_err());
    }

    #[test]
    fn custom_url_sets_state_and_emits() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let s2 = seen.clone();
        let dir = tempfile::tempdir().unwrap();
        let t = TunnelManager::new(dir.path(), move |st| s2.lock().unwrap().push(st));
        let st = t.set_custom_url("https://demo.example.com/");
        assert!(st.running && st.mode.as_deref() == Some("custom") && st.url == "https://demo.example.com");
        let st = t.set_custom_url("nope");
        assert!(!st.error.is_empty());
        let st = t.stop();
        assert!(!st.running && st.url.is_empty() && st.mode.is_none());
        assert!(seen.lock().unwrap().len() >= 3);
    }

    #[tokio::test]
    async fn start_without_port_or_binary() {
        let dir = tempfile::tempdir().unwrap();
        let t = TunnelManager::new(dir.path(), |_| {});
        assert!(!t.start(0).await.error.is_empty());
    }
}
