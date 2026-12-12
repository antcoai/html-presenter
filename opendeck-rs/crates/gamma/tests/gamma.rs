//! Port của test/gamma.test.js (HTTP giả, không ra mạng).

use gamma::*;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

struct Fake {
    fail: bool,
    polls: AtomicU32,
    calls: Mutex<Vec<HttpRequest>>,
}

fn res(status: u16, body: impl Into<Vec<u8>>) -> HttpResponse { HttpResponse { status, body: body.into() } }
fn js(status: u16, v: Value) -> HttpResponse { res(status, v.to_string()) }

impl Http for Fake {
    fn send(&self, req: HttpRequest) -> HttpFuture<'_> {
        self.calls.lock().unwrap().push(req.clone());
        let key = req.headers.iter().find(|(k, _)| k == "X-API-KEY").map(|(_, v)| v.clone()).unwrap_or_default();
        let u = req.url.clone();
        let r = if u.ends_with("/me") {
            if key == "good-key-123" { js(200, json!({ "id": "u" })) } else { js(401, json!({ "message": "bad" })) }
        } else if u.ends_with("/generations") && req.method == "POST" {
            js(200, json!({ "generationId": "g1" }))
        } else if u.contains("/generations/g1") {
            let n = self.polls.fetch_add(1, Ordering::SeqCst) + 1;
            js(200, if n < 2 { json!({ "status": "pending" }) }
                else if self.fail { json!({ "status": "failed", "error": { "message": "hết ý" } }) }
                else { json!({ "status": "completed", "gammaUrl": "https://gamma.app/docs/x", "exportUrl": "https://cdn/x.pptx", "credits": { "deducted": 40, "remaining": 360 } }) })
        } else if u == "https://cdn/x.pptx" {
            res(200, "PK-pptx")
        } else {
            js(404, json!({}))
        };
        Box::pin(async move { Ok(r) })
    }
}

fn fake(fail: bool) -> Arc<Fake> { Arc::new(Fake { fail, polls: AtomicU32::new(0), calls: Mutex::new(vec![]) }) }

fn make(dir: &std::path::Path, out: std::path::PathBuf, http: Arc<Fake>) -> Gamma {
    Gamma::new(GammaConfig { data_dir: dir.into(), out_dir: out, http, poll: Duration::from_millis(5), limit: LIMIT })
}

async fn until(f: impl Fn() -> bool) {
    let t = Instant::now();
    while !f() {
        assert!(t.elapsed() < Duration::from_secs(2), "hết giờ");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

fn collector() -> (Arc<Mutex<Vec<JobView>>>, impl Fn(JobView) + Send + Sync + 'static) {
    let ups = Arc::new(Mutex::new(Vec::new()));
    let u2 = ups.clone();
    (ups, move |v| u2.lock().unwrap().push(v))
}

#[tokio::test]
async fn key_format_mode_600_and_bad_key_reported() {
    let d = tempfile::tempdir().unwrap();
    let g = make(d.path(), d.path().into(), fake(false));
    assert!(g.set_key("a b").unwrap_err().to_string().contains("không đúng dạng"));
    g.set_key("wrong-key-123").unwrap();
    assert_eq!(g.me().await.unwrap_err().code(), Some("NO_KEY"));
    g.set_key("good-key-123").unwrap();
    g.me().await.unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(d.path().join("gamma.key")).unwrap().permissions().mode() & 0o777, 0o600);
    }
    g.set_key("").unwrap();
    assert_eq!(g.key(), "");
}

#[tokio::test]
async fn generate_vi_16x9_wait_download_and_owns_only_own() {
    let d = tempfile::tempdir().unwrap();
    let http = fake(false);
    let g = make(d.path(), d.path().join("out"), http.clone());
    g.set_key("good-key-123").unwrap();
    let (ups, cb) = collector();
    let j = g.generate(GenerateOptions { text: "Giới thiệu sản phẩm A\nchi tiết".into(), num_cards: Some(8), images: Some("noImages".into()), ..Default::default() }, cb).await.unwrap();
    let body: Value = {
        let calls = http.calls.lock().unwrap();
        serde_json::from_str(calls.iter().find(|c| c.method == "POST").unwrap().body.as_deref().unwrap()).unwrap()
    };
    assert_eq!(body["textOptions"]["language"], "vi");
    assert_eq!(body["cardOptions"]["dimensions"], "16x9");
    assert_eq!(body["numCards"], 8);
    assert_eq!(body["exportAs"], "pptx");
    assert_eq!(body["imageOptions"]["source"], "noImages");
    assert_eq!(j.status, "pending");
    until(|| ups.lock().unwrap().iter().any(|u| u.status == "done")).await;
    let done = ups.lock().unwrap().iter().find(|u| u.status == "done").cloned().unwrap();
    assert_eq!(done.gamma_url, "https://gamma.app/docs/x");
    assert_eq!(std::fs::read_to_string(&done.file).unwrap(), "PK-pptx");
    assert_eq!(done.name, "Giới thiệu sản phẩm A.pptx");
    assert_eq!(done.credits.as_ref().unwrap()["remaining"], 360);
    assert!(g.owns(&done.file) && g.owns(&done.gamma_url) && !g.owns("/etc/passwd") && !g.owns("https://evil.example"));
    assert!(ups.lock().unwrap().iter().any(|u| u.status == "downloading"));

    // lần hai: tên không trùng
    let http2 = fake(false);
    let g2 = make(d.path(), d.path().join("out"), http2);
    let (ups2, cb2) = collector();
    g2.generate(GenerateOptions { text: "Giới thiệu sản phẩm A".into(), ..Default::default() }, cb2).await.unwrap();
    until(|| ups2.lock().unwrap().iter().any(|u| u.status == "done")).await;
    assert_eq!(ups2.lock().unwrap().iter().find(|u| u.status == "done").unwrap().name, "Giới thiệu sản phẩm A (2).pptx");
}

#[tokio::test]
async fn failure_reason_shown_and_no_key_reported() {
    let d = tempfile::tempdir().unwrap();
    let g = make(d.path(), d.path().into(), fake(true));
    let e = g.generate(GenerateOptions { text: "bài thử nghiệm".into(), ..Default::default() }, |_| {}).await.unwrap_err();
    assert_eq!(e.code(), Some("NO_KEY"));
    g.set_key("good-key-123").unwrap();
    let (ups, cb) = collector();
    g.generate(GenerateOptions { text: "bài thử nghiệm".into(), ..Default::default() }, cb).await.unwrap();
    until(|| ups.lock().unwrap().iter().any(|u| u.status == "failed")).await;
    assert!(ups.lock().unwrap().iter().find(|u| u.status == "failed").unwrap().error.contains("hết ý"));
    let e = g.generate(GenerateOptions { text: "a".into(), ..Default::default() }, |_| {}).await.unwrap_err();
    assert!(e.to_string().contains("mô tả"));
}

#[tokio::test]
async fn cancel_marks_failed() {
    let d = tempfile::tempdir().unwrap();
    let g = Gamma::new(GammaConfig { data_dir: d.path().into(), out_dir: d.path().into(), http: fake(false), poll: Duration::from_secs(60), limit: LIMIT });
    g.set_key("good-key-123").unwrap();
    let (ups, cb) = collector();
    let j = g.generate(GenerateOptions { text: "bài sẽ huỷ".into(), ..Default::default() }, cb).await.unwrap();
    g.cancel(&j.id);
    until(|| ups.lock().unwrap().iter().any(|u| u.status == "failed")).await;
    assert_eq!(g.status(&j.id).unwrap().error, "Đã huỷ");
}
