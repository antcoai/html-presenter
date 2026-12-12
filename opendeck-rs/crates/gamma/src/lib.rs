//! Tạo bộ slide bằng Gamma (API chính thức, <https://developers.gamma.app>): gửi mô tả → chờ Gamma làm →
//! link Gamma + file PPTX/PDF tải về. Port của `src/gamma.js`.
//!
//! Khoá API của người dùng lưu trong `<data_dir>/gamma.key` (quyền 600), chỉ gửi tới public-api.gamma.app.
//! Mặc định khi tạo lưu trong `<data_dir>/gamma.json`.
//!
//! HTTP đi qua trait [`Http`] để kiểm thử bằng bản giả; bản thật là [`ReqwestHttp`].
//! `generate` cần chạy trong runtime tokio (việc theo dõi chạy bằng `tokio::spawn`).

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;

pub const API: &str = "https://public-api.gamma.app/v1.0";
pub const POLL: Duration = Duration::from_secs(5);
pub const LIMIT: Duration = Duration::from_secs(8 * 60);
pub const IMAGE_SOURCES: &[&str] = &["aiGenerated", "webFreeToUseCommercially", "pictographic", "noImages"];
pub const IMAGE_MODELS: &[&str] = &["flux-2-pro", "gpt-image-2", "ideogram-v3", "recraft-v4", "dall-e-3"];
pub const NUM_CARDS: &[u32] = &[5, 8, 10, 15, 20];
pub const AMOUNTS: &[&str] = &["brief", "medium", "detailed", "extensive"];

// ───────────────────────── HTTP ─────────────────────────

#[derive(Debug, Clone, PartialEq)]
pub struct HttpRequest {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HttpResponse {
    pub status: u16,
    pub body: Vec<u8>,
}

pub type HttpFuture<'a> = Pin<Box<dyn Future<Output = Result<HttpResponse, String>> + Send + 'a>>;

/// Một yêu cầu HTTP → trả lời đầy đủ (lỗi mạng là `Err(thông báo)`).
pub trait Http: Send + Sync {
    fn send(&self, req: HttpRequest) -> HttpFuture<'_>;
}

/// HTTP thật (reqwest + rustls).
#[derive(Default, Clone)]
pub struct ReqwestHttp(reqwest::Client);

impl Http for ReqwestHttp {
    fn send(&self, req: HttpRequest) -> HttpFuture<'_> {
        Box::pin(async move {
            let method = reqwest::Method::from_bytes(req.method.as_bytes()).map_err(|e| e.to_string())?;
            let mut b = self.0.request(method, &req.url);
            for (k, v) in &req.headers { b = b.header(k, v); }
            if let Some(body) = req.body { b = b.body(body); }
            let r = b.send().await.map_err(|e| e.to_string())?;
            let status = r.status().as_u16();
            let body = r.bytes().await.map_err(|e| e.to_string())?.to_vec();
            Ok(HttpResponse { status, body })
        })
    }
}

// ───────────────────────── Lỗi, tuỳ chọn ─────────────────────────

#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum GammaError {
    /// Chưa có khoá, hoặc khoá sai / bị tắt (mã "NO_KEY" như bản JS).
    #[error("{0}")]
    NoKey(String),
    #[error("{0}")]
    Other(String),
}

impl GammaError {
    pub fn code(&self) -> Option<&'static str> {
        matches!(self, GammaError::NoKey(_)).then_some("NO_KEY")
    }
}

fn other(s: impl Into<String>) -> GammaError { GammaError::Other(s.into()) }

/// Mặc định khi tạo (Cài đặt → Tài khoản AI → Gamma).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GammaPrefs {
    pub num_cards: u32,
    pub export_as: String,
    pub images: String,
    pub image_model: String,
    pub amount: String,
}

impl Default for GammaPrefs {
    fn default() -> Self {
        Self { num_cards: 8, export_as: "pptx".into(), images: "aiGenerated".into(), image_model: String::new(), amount: "medium".into() }
    }
}

/// Tham số một lần tạo; trường để trống lấy từ [`GammaPrefs`].
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GenerateOptions {
    pub text: String,
    pub num_cards: Option<u32>,
    pub theme_id: Option<String>,
    pub export_as: Option<String>,
    pub tone: Option<String>,
    pub audience: Option<String>,
    pub images: Option<String>,
    pub image_model: Option<String>,
    pub amount: Option<String>,
}

/// Trạng thái một lần tạo, gửi lên giao diện (JSON camelCase như `view()` bản JS).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobView {
    pub id: String,
    /// "pending" | "downloading" | "done" | "failed"
    pub status: String,
    pub title: String,
    pub gamma_url: String,
    pub file: String,
    pub name: String,
    pub error: String,
    pub secs: u64,
    pub credits: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Theme {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
}

struct Job {
    id: String,
    status: String,
    title: String,
    started: Instant,
    export_as: String,
    gamma_url: String,
    file: Option<PathBuf>,
    error: String,
    credits: Option<Value>,
    cancel: CancellationToken,
}

impl Job {
    fn view(&self) -> JobView {
        JobView {
            id: self.id.clone(),
            status: self.status.clone(),
            title: self.title.clone(),
            gamma_url: self.gamma_url.clone(),
            file: self.file.as_ref().map(|f| f.to_string_lossy().into_owned()).unwrap_or_default(),
            name: self.file.as_ref().and_then(|f| f.file_name()).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            error: self.error.clone(),
            secs: (self.started.elapsed().as_millis() as f64 / 1000.0).round() as u64,
            credits: self.credits.clone(),
        }
    }
}

/// Tên file an toàn từ tiêu đề (tối đa 80 ký tự).
pub fn safe_name(s: &str) -> String {
    let replaced: String = s.chars().map(|c| if "\\/:*?\"<>|\n\r".contains(c) { '-' } else { c }).collect();
    let collapsed = replaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let out: String = collapsed.chars().take(80).collect();
    if out.is_empty() { "Gamma".into() } else { out }
}

fn valid_key(k: &str) -> bool {
    (10..=200).contains(&k.chars().count()) && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn as_num(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// Cấu hình [`Gamma::new`].
pub struct GammaConfig {
    pub data_dir: PathBuf,
    pub out_dir: PathBuf,
    pub http: Arc<dyn Http>,
    /// Khoảng chờ giữa hai lần hỏi Gamma (mặc định 5 s).
    pub poll: Duration,
    /// Giới hạn thời gian một lần tạo (mặc định 8 phút).
    pub limit: Duration,
}

impl GammaConfig {
    pub fn new(data_dir: impl Into<PathBuf>, out_dir: impl Into<PathBuf>) -> Self {
        Self { data_dir: data_dir.into(), out_dir: out_dir.into(), http: Arc::new(ReqwestHttp::default()), poll: POLL, limit: LIMIT }
    }
}

struct Inner {
    key_file: PathBuf,
    prefs_file: PathBuf,
    out_dir: PathBuf,
    http: Arc<dyn Http>,
    poll: Duration,
    limit: Duration,
    jobs: Mutex<HashMap<String, Job>>,
    made: Mutex<HashSet<String>>,
}

/// Dùng chung được (clone rẻ).
#[derive(Clone)]
pub struct Gamma {
    inner: Arc<Inner>,
}

impl Gamma {
    pub fn new(cfg: GammaConfig) -> Self {
        Self {
            inner: Arc::new(Inner {
                key_file: cfg.data_dir.join("gamma.key"),
                prefs_file: cfg.data_dir.join("gamma.json"),
                out_dir: cfg.out_dir,
                http: cfg.http,
                poll: cfg.poll,
                limit: cfg.limit,
                jobs: Mutex::new(HashMap::new()),
                made: Mutex::new(HashSet::new()),
            }),
        }
    }

    fn prefs_map(&self) -> Map<String, Value> {
        let mut m = match serde_json::to_value(GammaPrefs::default()) { Ok(Value::Object(m)) => m, _ => Map::new() };
        if let Ok(Value::Object(file)) = std::fs::read_to_string(&self.inner.prefs_file).map_err(|_| ()).and_then(|s| serde_json::from_str(&s).map_err(|_| ())) {
            for (k, v) in file { m.insert(k, v); }
        }
        m
    }

    /// Mặc định đã lưu (gộp với DEFAULTS).
    pub fn prefs(&self) -> GammaPrefs {
        serde_json::from_value(Value::Object(self.prefs_map())).unwrap_or_default()
    }

    /// Lưu mặc định; chỉ nhận các khoá đã biết, giá trị sai → lỗi "Giá trị không hợp lệ: <khoá>".
    pub fn set_prefs(&self, p: &Value) -> Result<GammaPrefs, GammaError> {
        let mut cur = self.prefs_map();
        let bad = |k: &str| other(format!("Giá trị không hợp lệ: {k}"));
        let s = |v: &Value| v.as_str().map(str::to_string);
        if let Some(obj) = p.as_object() {
            for (k, v) in obj {
                let nv = match k.as_str() {
                    "numCards" => as_num(v).filter(|n| n.fract() == 0.0 && NUM_CARDS.contains(&(*n as u32))).map(|n| json!(n as u32)),
                    "exportAs" => s(v).filter(|x| x == "pptx" || x == "pdf").map(Value::String),
                    "images" => s(v).filter(|x| IMAGE_SOURCES.contains(&x.as_str())).map(Value::String),
                    "imageModel" => s(v).filter(|x| x.is_empty() || IMAGE_MODELS.contains(&x.as_str())).map(Value::String),
                    "amount" => s(v).filter(|x| AMOUNTS.contains(&x.as_str())).map(Value::String),
                    _ => continue,
                };
                cur.insert(k.clone(), nv.ok_or_else(|| bad(k))?);
            }
        }
        if let Some(d) = self.inner.prefs_file.parent() { std::fs::create_dir_all(d).map_err(|e| other(e.to_string()))?; }
        let txt = serde_json::to_string_pretty(&Value::Object(cur.clone())).unwrap_or_default();
        std::fs::write(&self.inner.prefs_file, txt).map_err(|e| other(e.to_string()))?;
        Ok(serde_json::from_value(Value::Object(cur)).unwrap_or_default())
    }

    /// Khoá đã lưu ("" nếu chưa có).
    pub fn key(&self) -> String {
        std::fs::read_to_string(&self.inner.key_file).map(|s| s.trim().to_string()).unwrap_or_default()
    }

    /// Lưu khoá (quyền 600); rỗng thì xoá.
    pub fn set_key(&self, k: &str) -> Result<(), GammaError> {
        let k = k.trim();
        if k.is_empty() {
            let _ = std::fs::remove_file(&self.inner.key_file);
            return Ok(());
        }
        if !valid_key(k) { return Err(other("Khoá Gamma không đúng dạng")); }
        if let Some(d) = self.inner.key_file.parent() { std::fs::create_dir_all(d).map_err(|e| other(e.to_string()))?; }
        let _ = std::fs::remove_file(&self.inner.key_file);
        let mut o = std::fs::OpenOptions::new();
        o.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            o.mode(0o600);
        }
        use std::io::Write;
        o.open(&self.inner.key_file).and_then(|mut f| f.write_all(k.as_bytes())).map_err(|e| other(e.to_string()))
    }

    async fn call(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, GammaError> {
        let key = self.key();
        if key.is_empty() { return Err(GammaError::NoKey("Chưa có khoá API Gamma".into())); }
        let req = HttpRequest {
            method: method.into(),
            url: format!("{API}{path}"),
            headers: vec![
                ("X-API-KEY".into(), key),
                ("content-type".into(), "application/json".into()),
                ("accept".into(), "application/json".into()),
            ],
            body: body.map(|b| b.to_string()),
        };
        let r = self.inner.http.send(req).await.map_err(other)?;
        let t = String::from_utf8_lossy(&r.body).into_owned();
        let j: Value = serde_json::from_str(&t).unwrap_or_else(|_| json!({}));
        if !(200..300).contains(&r.status) {
            let msg = j.get("message").and_then(Value::as_str)
                .or_else(|| j.pointer("/error/message").and_then(Value::as_str))
                .map(str::to_string)
                .unwrap_or_else(|| t.chars().take(200).collect());
            return Err(match r.status {
                401 | 403 => GammaError::NoKey("Khoá Gamma không hợp lệ hoặc đã bị tắt".into()),
                402 => other("Tài khoản Gamma hết credit"),
                429 => other("Gamma đang bận (quá giới hạn), thử lại sau ít phút"),
                s => other(format!("Gamma báo lỗi {s}: {msg}")),
            });
        }
        Ok(j)
    }

    /// Kiểm tra khoá (GET /me).
    pub async fn me(&self) -> Result<Value, GammaError> { self.call("GET", "/me", None).await }

    pub async fn themes(&self, query: &str) -> Result<Vec<Theme>, GammaError> {
        let q = if query.is_empty() { String::new() } else {
            format!("&query={}", percent_encoding::utf8_percent_encode(query, percent_encoding::NON_ALPHANUMERIC))
        };
        let j = self.call("GET", &format!("/themes?limit=50{q}"), None).await?;
        let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        Ok(j.get("data").and_then(Value::as_array).map(|a| a.iter().map(|t| Theme { id: s(t, "id"), name: s(t, "name"), kind: s(t, "type") }).collect()).unwrap_or_default())
    }

    /// Nội dung gửi Gamma (đã gộp mặc định).
    pub fn request_body(&self, o: &GenerateOptions) -> Result<Value, GammaError> {
        let p = self.prefs();
        let text = o.text.trim();
        if text.chars().count() < 5 { return Err(other("Hãy mô tả bài trình bày (ít nhất vài chữ)")); }
        let num_cards = o.num_cards.unwrap_or(p.num_cards);
        let num_cards = if num_cards == 0 { 8 } else { num_cards.clamp(1, 60) };
        let export_as = if o.export_as.as_deref().unwrap_or(&p.export_as) == "pdf" { "pdf" } else { "pptx" };
        let images = o.images.clone().unwrap_or(p.images);
        let image_model = o.image_model.clone().unwrap_or(p.image_model);
        let amount = o.amount.clone().unwrap_or(p.amount);
        let mut text_options = json!({ "amount": amount, "language": "vi" });
        let cut = |s: &str| s.chars().take(500).collect::<String>();
        if let Some(t) = o.tone.as_deref().filter(|t| !t.is_empty()) { text_options["tone"] = json!(cut(t)); }
        if let Some(a) = o.audience.as_deref().filter(|a| !a.is_empty()) { text_options["audience"] = json!(cut(a)); }
        let mut image_options = json!({ "source": images });
        if images == "aiGenerated" && !image_model.is_empty() { image_options["model"] = json!(image_model); }
        let mut body = json!({
            "inputText": text.chars().take(100_000).collect::<String>(),
            "textMode": "generate",
            "format": "presentation",
            "numCards": num_cards,
            "exportAs": export_as,
            "textOptions": text_options,
            "imageOptions": image_options,
            "cardOptions": { "dimensions": "16x9" },
        });
        if let Some(t) = o.theme_id.as_deref().filter(|t| !t.is_empty()) { body["themeId"] = json!(t); }
        Ok(body)
    }

    /// Bắt đầu tạo; trả về ngay (status "pending"), rồi báo tiến độ qua `on_update` tới khi "done"/"failed".
    pub async fn generate(&self, o: GenerateOptions, on_update: impl Fn(JobView) + Send + Sync + 'static) -> Result<JobView, GammaError> {
        let body = self.request_body(&o)?;
        let r = self.call("POST", "/generations", Some(&body)).await?;
        let id = r.get("generationId").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string)
            .ok_or_else(|| other("Gamma không trả mã công việc"))?;
        let title: String = o.text.trim().split('\n').next().unwrap_or("").chars().take(80).collect();
        let cancel = CancellationToken::new();
        let job = Job {
            id: id.clone(),
            status: "pending".into(),
            title,
            started: Instant::now(),
            export_as: body["exportAs"].as_str().unwrap_or("pptx").into(),
            gamma_url: String::new(),
            file: None,
            error: String::new(),
            credits: None,
            cancel: cancel.clone(),
        };
        let view = job.view();
        self.inner.jobs.lock().unwrap().insert(id.clone(), job);
        let me = self.clone();
        let on_update = Arc::new(on_update);
        tokio::spawn(async move {
            let u = on_update.clone();
            if let Err(e) = me.follow(&id, cancel, move |v| u(v)).await {
                let v = me.with_job(&id, |j| { j.status = "failed".into(); j.error = e.to_string(); j.view() });
                if let Some(v) = v { on_update(v); }
            }
        });
        Ok(view)
    }

    fn with_job<R>(&self, id: &str, f: impl FnOnce(&mut Job) -> R) -> Option<R> {
        self.inner.jobs.lock().unwrap().get_mut(id).map(f)
    }

    async fn follow(&self, id: &str, cancel: CancellationToken, on_update: impl Fn(JobView)) -> Result<(), GammaError> {
        let started = self.with_job(id, |j| j.started).ok_or_else(|| other("?"))?;
        while started.elapsed() < self.inner.limit {
            tokio::select! {
                _ = cancel.cancelled() => return Err(other("Đã huỷ")),
                _ = tokio::time::sleep(self.inner.poll) => {}
            }
            let path = format!("/generations/{}", percent_encoding::utf8_percent_encode(id, percent_encoding::NON_ALPHANUMERIC));
            let j = self.call("GET", &path, None).await?;
            match j.get("status").and_then(Value::as_str) {
                Some("failed") => {
                    return Err(other(j.pointer("/error/message").and_then(Value::as_str).unwrap_or("Gamma không tạo được bộ slide này")));
                }
                Some("completed") => {
                    let gamma_url = j.get("gammaUrl").and_then(Value::as_str).unwrap_or("").to_string();
                    let credits = j.get("credits").cloned().filter(|c| !c.is_null());
                    if !gamma_url.is_empty() { self.inner.made.lock().unwrap().insert(gamma_url.clone()); }
                    let (title, export_as) = self.with_job(id, |job| {
                        job.gamma_url = gamma_url;
                        job.credits = credits;
                        (job.title.clone(), job.export_as.clone())
                    }).ok_or_else(|| other("?"))?;
                    if let Some(url) = j.get("exportUrl").and_then(Value::as_str).filter(|u| !u.is_empty()) {
                        if let Some(v) = self.with_job(id, |job| { job.status = "downloading".into(); job.view() }) { on_update(v); }
                        let r = self.inner.http.send(HttpRequest { method: "GET".into(), url: url.into(), headers: vec![], body: None }).await.map_err(other)?;
                        if !(200..300).contains(&r.status) { return Err(other(format!("Không tải được file từ Gamma ({})", r.status))); }
                        let f = self.save_unique(&title, &export_as, &r.body)?;
                        self.inner.made.lock().unwrap().insert(f.to_string_lossy().into_owned());
                        self.with_job(id, |job| job.file = Some(f));
                    }
                    if let Some(v) = self.with_job(id, |job| { job.status = "done".into(); job.view() }) { on_update(v); }
                    return Ok(());
                }
                _ => {
                    if let Some(v) = self.with_job(id, |job| job.view()) { on_update(v); }
                }
            }
        }
        Err(other("Gamma làm quá lâu (hơn 8 phút). Mở gamma.app để xem bộ slide có xong chưa."))
    }

    fn save_unique(&self, title: &str, ext: &str, bytes: &[u8]) -> Result<PathBuf, GammaError> {
        let dir: &Path = &self.inner.out_dir;
        std::fs::create_dir_all(dir).map_err(|e| other(e.to_string()))?;
        let base = safe_name(title);
        let mut f = dir.join(format!("{base}.{ext}"));
        let mut n = 2;
        while f.exists() {
            f = dir.join(format!("{base} ({n}).{ext}"));
            n += 1;
        }
        std::fs::write(&f, bytes).map_err(|e| other(e.to_string()))?;
        Ok(f)
    }

    /// Huỷ theo dõi (lần tạo chuyển "failed", lỗi "Đã huỷ").
    pub fn cancel(&self, id: &str) {
        if let Some(c) = self.with_job(id, |j| j.cancel.clone()) { c.cancel(); }
    }

    /// Trạng thái hiện tại của một lần tạo.
    pub fn status(&self, id: &str) -> Option<JobView> { self.with_job(id, |j| j.view()) }

    /// Chỉ cho mở link/file chính app vừa tạo.
    pub fn owns(&self, x: &str) -> bool { self.inner.made.lock().unwrap().contains(x) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(safe_name("  a/b:c  \n d "), "a-b-c - d");
        assert_eq!(safe_name(""), "Gamma");
        assert_eq!(safe_name(&"x".repeat(100)).len(), 80);
    }

    #[test]
    fn prefs_validation() {
        let d = tempfile::tempdir().unwrap();
        let g = Gamma::new(GammaConfig::new(d.path(), d.path()));
        assert_eq!(g.prefs(), GammaPrefs::default());
        let p = g.set_prefs(&json!({ "numCards": "10", "imageModel": "dall-e-3", "other": 1 })).unwrap();
        assert_eq!((p.num_cards, p.image_model.as_str()), (10, "dall-e-3"));
        assert_eq!(g.prefs().num_cards, 10);
        assert_eq!(g.set_prefs(&json!({ "numCards": 7 })).unwrap_err().to_string(), "Giá trị không hợp lệ: numCards");
        assert!(g.set_prefs(&json!({ "amount": "huge" })).is_err());
        assert!(g.set_prefs(&json!({ "images": "noImages", "exportAs": "pdf", "imageModel": "" })).is_ok());
        assert_eq!(g.prefs().export_as, "pdf");
    }
}
