// Dịch vụ trợ lý từ đầu tới cuối với Claude/Codex CLI giả (script python ghi lại điều được hỏi) và Gemini giả
// (máy chủ HTTP cục bộ). Không mạng, không tài khoản thật. Chuyển từ test/connect.test.js.
#![cfg(unix)]

use ai::accounts::Account;
use ai::deckops::{DeckOps, FileDeck, NoScreens};
use ai::gemini::run_gemini;
use ai::prompt::new_deck_dir;
use ai::run::AgentEvent;
use ai::{AiConfig, AiEvent, AiService, UiEvent};
use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use regex::Regex;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio_util::sync::CancellationToken;

const FAKE: &str = r#"#!/usr/bin/env python3
import sys, json, os, time
D, N, a = sys.argv[1], sys.argv[2], sys.argv[3:]
has = lambda x: os.path.exists(os.path.join(D, N + '.' + x))
if a and a[0] in ('auth', 'login'):
    print(json.dumps({'loggedIn': has('in')}) if N == 'claude' else ('Logged in using ChatGPT' if has('in') else 'Not logged in'))
    sys.exit(0)
s = sys.stdin.read()
with open(os.path.join(D, 'log'), 'a') as f:
    f.write(json.dumps({'who': N, 'args': a, 'ask': s}) + '\n')
def out(o): print(json.dumps(o), flush=True)
if has('het'):
    if N == 'claude':
        out({'type': 'system', 'subtype': 'init', 'session_id': 's'}); out({'type': 'result', 'is_error': True, 'result': "You've hit your usage limit"})
    else:
        out({'type': 'turn.failed', 'error': {'message': 'usage limit'}})
    sys.exit(0)
t = N + ' trả lời ' + ('có nhớ' if 'Yêu cầu mới' in s else 'mới')
if has('cham'):
    time.sleep(0.4)
if N == 'claude':
    out({'type': 'assistant', 'message': {'content': [{'type': 'text', 'text': t}]}}); out({'type': 'result'})
else:
    out({'type': 'item.completed', 'item': {'type': 'agent_message', 'text': t}}); out({'type': 'turn.completed'})
"#;

/// CLI giả: một file sh gọi script python với thư mục + tên.
fn fake_cli(dir: &Path, name: &str) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let py = dir.join("fake.py");
    std::fs::write(&py, FAKE).unwrap();
    let f = dir.join(name);
    std::fs::write(&f, format!("#!/bin/sh\nexec python3 {:?} {:?} {name} \"$@\"\n", py, dir)).unwrap();
    std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
    f
}

type Reply = Box<dyn Fn(usize) -> Value + Send + Sync>;

/// Gemini giả: khoá đúng là "dung"; reply(n) → {status, error} hoặc {parts: [...]}.
struct FakeGemini {
    url: String,
    seen: Arc<Mutex<Vec<Value>>>,
    stop: CancellationToken,
}
impl Drop for FakeGemini {
    fn drop(&mut self) {
        self.stop.cancel();
    }
}

async fn fake_gemini(reply: Reply) -> FakeGemini {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let stop = CancellationToken::new();
    let (seen2, st, reply) = (seen.clone(), stop.clone(), Arc::new(reply));
    tokio::spawn(async move {
        loop {
            let s = tokio::select! { _ = st.cancelled() => break, c = l.accept() => c.unwrap().0 };
            let (seen, reply) = (seen2.clone(), reply.clone());
            tokio::spawn(async move {
                let svc = hyper::service::service_fn(move |req: hyper::Request<hyper::body::Incoming>| {
                    let (seen, reply) = (seen.clone(), reply.clone());
                    async move {
                        let key = req.headers().get("x-goog-api-key").map(|v| v.to_str().unwrap().to_string()).unwrap_or_default();
                        let uri = req.uri().to_string();
                        let body = req.into_body().collect().await.unwrap().to_bytes();
                        let resp = |code: u16, ct: &str, b: String| hyper::Response::builder().status(code).header("content-type", ct).body(Full::new(Bytes::from(b))).unwrap();
                        if key != "dung" {
                            return Ok::<_, std::convert::Infallible>(resp(400, "application/json", json!({ "error": { "message": "API key not valid. Please pass a valid API key." } }).to_string()));
                        }
                        if uri.starts_with("/models?") {
                            return Ok(resp(200, "application/json", "{}".into()));
                        }
                        let n = {
                            let mut s = seen.lock().unwrap();
                            s.push(serde_json::from_slice(&body).unwrap());
                            s.len()
                        };
                        let x = reply(n);
                        if let Some(code) = x.get("status").and_then(Value::as_u64) {
                            return Ok(resp(code as u16, "application/json", json!({ "error": x["error"] }).to_string()));
                        }
                        let raw: String = x["parts"].as_array().unwrap().iter().map(|p| format!("data: {}\r\n\r\n", json!({ "candidates": [{ "content": { "parts": [p] } }] }))).collect();
                        Ok(resp(200, "text/event-stream", raw))
                    }
                });
                let _ = hyper::server::conn::http1::Builder::new().serve_connection(hyper_util::rt::TokioIo::new(s), svc).await;
            });
        }
    });
    FakeGemini { url, seen, stop }
}

struct S {
    _tmp: tempfile::TempDir,
    dir: PathBuf,
    ops: Arc<FileDeck>,
    cfg: AiConfig,
    ai: AiService,
}

impl S {
    fn boot(&mut self) {
        self.ai.dispose();
        self.ai = make(&self.cfg, &self.ops, &self.dir);
    }
    fn on(&self, n: &str, k: &str) {
        std::fs::write(self.dir.join(format!("{n}.{k}")), "").unwrap();
    }
    fn off(&self, n: &str, k: &str) {
        std::fs::remove_file(self.dir.join(format!("{n}.{k}"))).unwrap();
    }
    fn log(&self) -> Vec<Value> {
        std::fs::read_to_string(self.dir.join("log")).unwrap_or_default().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }
    fn last_ask(&self) -> String {
        self.log().last().unwrap()["ask"].as_str().unwrap().to_string()
    }
    async fn idle(&self) {
        while self.ai.running() || self.ai.queue_len() > 0 {
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    }
    async fn say(&self, text: &str, acc: &str) -> Value {
        self.ai.api("send", vec![json!({ "text": text, "accountId": acc })]).await.unwrap();
        while self.ai.running() {
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
        self.ai.state()["messages"].as_array().unwrap().last().unwrap().clone()
    }
    async fn st(&self) -> Value {
        self.ai.api("state", vec![]).await.unwrap()
    }
}

fn make(cfg: &AiConfig, ops: &Arc<FileDeck>, dir: &Path) -> AiService {
    let ai = AiService::new(cfg.clone(), ops.clone(), Arc::new(NoScreens));
    for n in ["claude", "codex"] {
        ai.accounts().bins.lock().unwrap().insert(n.into(), dir.join(n));
    }
    ai.set_no_summary(false);
    ai
}

fn setup(gemini: Option<&str>) -> S {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().to_path_buf();
    for n in ["claude", "codex"] {
        fake_cli(&dir, n);
    }
    let ops = Arc::new(FileDeck::new());
    ops.open_dir(&new_deck_dir(&dir, "Bộ A").unwrap()).unwrap();
    let cfg = AiConfig { data_dir: dir.join("ai"), decks_dir: dir.clone(), can_install: false, gemini_base: gemini.map(str::to_string), home_dir: Some(dir.join("home")) };
    let ai = make(&cfg, &ops, &dir);
    S { _tmp: tmp, dir, ops, cfg, ai }
}

fn said(m: &Value) -> String {
    m["parts"].as_array().unwrap().iter().filter(|p| p["t"] == "text").map(|p| p["text"].as_str().unwrap()).collect()
}
fn re(p: &str) -> Regex {
    Regex::new(p).unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn doi_claude_chatgpt_gemini_claude_ai_cung_thay_du_chuyen_truoc() {
    let g = fake_gemini(Box::new(|_| json!({ "parts": [{ "text": "Gemini chào, mã SAO-HOẢ" }] }))).await;
    let mut s = setup(Some(&g.url));
    s.on("claude", "in");
    s.on("codex", "in");
    assert!(s.ai.api("updateAccount", vec![json!("gemini"), json!({ "apiKey": "sai" })]).await.unwrap_err().contains("Google không nhận"));
    s.ai.api("updateAccount", vec![json!("gemini"), json!({ "apiKey": "dung" })]).await.unwrap();
    let acc = s.ai.api("accounts", vec![]).await.unwrap();
    assert_eq!(acc["list"].as_array().unwrap().iter().find(|a| a["id"] == "gemini").unwrap()["status"]["loggedIn"], true);
    assert!(!acc.to_string().contains("\"dung\""), "lộ khoá ra giao diện");
    s.say("Mật khẩu là SAO-KIM", "claude").await;
    assert_eq!(said(&s.say("Ghi nhớ SAO-THUỶ", "codex").await), "codex trả lời có nhớ");
    let l = s.log();
    assert!(re(r"SAO-KIM[\s\S]*claude trả lời mới[\s\S]*Yêu cầu mới[\s\S]*SAO-THUỶ").is_match(l[1]["ask"].as_str().unwrap()));
    assert_eq!(said(&s.say("Tới Gemini", "gemini").await), "Gemini chào, mã SAO-HOẢ");
    let first = g.seen.lock().unwrap()[0].clone();
    assert!(re(r"SAO-KIM[\s\S]*SAO-THUỶ[\s\S]*codex trả lời[\s\S]*Tới Gemini").is_match(first["contents"][0]["parts"][0]["text"].as_str().unwrap()));
    s.boot(); // tắt, mở lại app
    s.say("Quay lại", "claude").await;
    let last = s.last_ask();
    assert!(re(r"SAO-KIM[\s\S]*SAO-THUỶ[\s\S]*SAO-HOẢ[\s\S]*Quay lại").is_match(&last));
    assert_eq!(last.matches("Quay lại").count(), 1, "yêu cầu mới bị lặp");
    for x in s.log() {
        let args: Vec<&str> = x["args"].as_array().unwrap().iter().map(|a| a.as_str().unwrap()).collect();
        assert!(!args.iter().any(|a| *a == "--resume" || *a == "resume"), "còn dựa vào phiên của CLI");
        assert!(args.contains(&if x["who"] == "claude" { "--no-session-persistence" } else { "--ephemeral" }));
    }
    s.ai.dispose();
}

#[tokio::test(flavor = "multi_thread")]
async fn het_luot_tu_sang_tai_khoan_khac() {
    let s = setup(None);
    s.on("claude", "in");
    s.on("codex", "in");
    s.on("claude", "het");
    let m = s.say("Việc một", "claude").await;
    assert_eq!(m["state"], "done");
    assert!(m["account"].as_str().unwrap().contains("ChatGPT"));
    assert!(m["parts"][0]["text"].as_str().unwrap().contains("chuyển sang ChatGPT"));
    assert!(said(&m).contains("codex trả lời"));
    s.off("claude", "het");
    s.say("Việc hai", "claude").await;
    assert!(re(r"Việc một[\s\S]*codex trả lời[\s\S]*Việc hai").is_match(&s.last_ask()));
    s.on("claude", "het");
    s.on("codex", "het");
    let bad = s.say("Việc ba", "claude").await;
    assert_eq!(bad["state"], "error");
    assert!(re(r"Claude[\s\S]*ChatGPT").is_match(bad["error"].as_str().unwrap()));
    s.ai.dispose();
}

#[tokio::test(flavor = "multi_thread")]
async fn nhieu_cuoc_tro_chuyen_nhieu_bo_slide_khong_lan() {
    let mut s = setup(None);
    s.on("claude", "in");
    s.say("Cuộc một", "claude").await;
    let one = s.st().await["chat"].as_str().unwrap().to_string();
    s.ai.api("chatNew", vec![]).await.unwrap();
    assert_eq!(s.st().await["messages"].as_array().unwrap().len(), 0);
    s.ai.api("chatNew", vec![]).await.unwrap(); // đang ở cuộc trống: không đẻ thêm
    s.say("Cuộc hai", "claude").await;
    assert!(!s.last_ask().contains("Cuộc một"));
    let titles: Vec<String> = s.st().await["chats"].as_array().unwrap().iter().map(|c| c["title"].as_str().unwrap().to_string()).collect();
    assert_eq!(titles, vec!["Cuộc hai", "Cuộc một"]);
    s.ai.api("chatOpen", vec![json!(one)]).await.unwrap();
    s.say("Nối tiếp", "claude").await;
    assert!(re(r"Cuộc một[\s\S]*Nối tiếp").is_match(&s.last_ask()));
    let a = s.ops.deck();
    s.ops.open_dir(&new_deck_dir(&s.dir, "Bộ B").unwrap()).unwrap();
    assert_eq!(s.st().await["messages"].as_array().unwrap().len(), 0);
    s.say("Ở bộ B", "claude").await;
    assert!(!s.last_ask().contains("Cuộc một"));
    s.ops.set(a);
    s.boot();
    let st = s.st().await;
    assert_eq!(st["chat"], one.as_str());
    assert_eq!(st["messages"].as_array().unwrap().len(), 4);
    assert_eq!(st["chats"].as_array().unwrap().len(), 2);
    // đổi sang cuộc khác khi trợ lý đang làm: câu trả lời vẫn về đúng cuộc
    s.on("claude", "cham");
    s.ai.api("send", vec![json!({ "text": "Đang chạy", "accountId": "claude" })]).await.unwrap();
    assert!(s.ai.api("chatRemove", vec![json!(one)]).await.unwrap_err().contains("đang làm"));
    s.ai.api("chatNew", vec![]).await.unwrap();
    s.idle().await;
    assert_eq!(s.st().await["messages"].as_array().unwrap().len(), 0);
    s.ai.api("chatOpen", vec![json!(one)]).await.unwrap();
    let ms = s.st().await["messages"].as_array().unwrap().clone();
    assert_eq!(ms.len(), 6);
    assert_eq!(ms[5]["state"], "done");
    s.ai.api("chatRemove", vec![json!(one)]).await.unwrap();
    assert!(!s.st().await["chats"].as_array().unwrap().iter().any(|c| c["id"] == one.as_str()));
    assert!(s.ai.api("chatOpen", vec![json!(one)]).await.unwrap_err().contains("Không còn"));
    s.ai.dispose();
}

#[tokio::test(flavor = "multi_thread")]
async fn gemini_goi_cong_cu_that_gui_lai_chu_ky_hoan_tac_duoc() {
    let g = fake_gemini(Box::new(|n| {
        if n == 1 {
            json!({ "parts": [{ "text": "nghĩ", "thought": true }, { "functionCall": { "id": "x1", "name": "set_slides_info", "args": { "items": [{ "slide": 1, "title": "Tên Gemini đặt" }] } }, "thoughtSignature": "CHUKY" }, { "functionCall": { "name": "khong_co", "args": {} } }] })
        } else {
            json!({ "parts": [{ "text": "Đã " }, { "text": "xong" }] })
        }
    }))
    .await;
    let s = setup(Some(&g.url));
    let mut ev = s.ai.events();
    s.ai.api("updateAccount", vec![json!("gemini"), json!({ "apiKey": "dung", "model": "gemini-x" })]).await.unwrap();
    let m = s.say("Đổi tên slide 1", "gemini").await;
    assert_eq!(said(&m), "Đã xong");
    assert_eq!(m["state"], "done");
    assert_eq!(s.ops.deck().unwrap().slides[0].title, "Tên Gemini đặt");
    let oks: Vec<Value> = m["parts"].as_array().unwrap().iter().filter(|p| p["t"] == "tool").map(|p| p["ok"].clone()).collect();
    assert_eq!(oks, vec![json!(true), json!(false)]);
    let labels: Vec<&str> = m["parts"].as_array().unwrap().iter().filter(|p| p["t"] == "tool").map(|p| p["label"].as_str().unwrap()).collect();
    assert_eq!(labels, vec!["Viết ghi chú, tiêu đề", "khong_co"]);
    assert!(m["parts"].as_array().unwrap().iter().any(|p| p["t"] == "think" && p["text"] == "nghĩ"), "mất phần suy luận");
    let seen = g.seen.lock().unwrap().clone();
    let c = &seen[1]["contents"];
    assert_eq!(c[1]["parts"][1]["thoughtSignature"], "CHUKY");
    assert_eq!(c[2]["parts"][0]["functionResponse"]["id"], "x1");
    assert!(c[2]["parts"][1]["functionResponse"]["response"]["error"].as_str().unwrap().contains("Không có công cụ"));
    assert!(seen[0]["tools"][0]["functionDeclarations"].as_array().unwrap().len() >= 15);
    // app được báo file đổi
    let mut changed = false;
    while let Ok(e) = ev.try_recv() {
        if matches!(e, AiEvent::Changed(ref f) if f.iter().any(|p| p.ends_with("config.js"))) {
            changed = true;
        }
    }
    assert!(changed, "thiếu sự kiện Changed");
    assert_eq!(m["canUndo"], true);
    s.ai.api("undo", vec![m["id"].clone()]).await.unwrap();
    assert_ne!(s.ops.deck().unwrap().slides[0].title, "Tên Gemini đặt");
    s.say("Nữa", "gemini").await;
    let t = g.seen.lock().unwrap()[2]["contents"][0]["parts"][0]["text"].as_str().unwrap().to_string();
    assert!(!t.contains("nghĩ"), "suy luận lọt vào ngữ cảnh");
    assert!(re(r"Gemini đã làm:\n- đổi slide 1 \(tiêu đề “Tên Gemini đặt”\)[\s\S]*HOÀN TÁC lượt này").is_match(&t), "{t}");
    s.ai.dispose();
}

#[tokio::test(flavor = "multi_thread")]
async fn gemini_qua_tai_thu_lai_het_luot_khoa_sai_dung_tra_loi_rong() {
    let mode = Arc::new(Mutex::new("ban"));
    let m2 = mode.clone();
    let g = fake_gemini(Box::new(move |n| match *m2.lock().unwrap() {
        "ban" if n < 2 => json!({ "status": 503, "error": { "message": "overloaded" } }),
        "ban" => json!({ "parts": [{ "text": "ổn" }] }),
        "het" => json!({ "status": 429, "error": { "message": "quota" } }),
        _ => json!({ "parts": [] }),
    }))
    .await;
    let run = |key: &str, cancel: CancellationToken| {
        let acc = Account { provider: "gemini".into(), api_key: Some(key.into()).filter(|k: &String| !k.is_empty()), ..Default::default() };
        let url = g.url.clone();
        async move {
            let mut out = Vec::new();
            let err = run_gemini(&acc, "a", "b", &[], None, Some(&url), &cancel, &mut |e| out.push(e)).await;
            (err, out)
        }
    };
    let (err, out) = run("dung", CancellationToken::new()).await;
    assert_eq!(err, None);
    assert_eq!(out[0], AgentEvent::Text { text: "ổn".into() });
    *mode.lock().unwrap() = "het";
    assert!(run("dung", CancellationToken::new()).await.0.unwrap().contains("hết lượt"));
    *mode.lock().unwrap() = "rong";
    assert!(run("dung", CancellationToken::new()).await.0.unwrap().contains("không trả lời"));
    assert!(run("sai", CancellationToken::new()).await.0.unwrap().contains("Khoá API Gemini không dùng được"));
    assert!(run("", CancellationToken::new()).await.0.unwrap().contains("Chưa đăng nhập"));
    let c = CancellationToken::new();
    c.cancel();
    assert_eq!(run("dung", c).await.0, None);
}

#[tokio::test(flavor = "multi_thread")]
async fn gui_tiep_luc_dang_tra_loi_xep_hang_gop_gui_dung_thi_tra_ve_o_nhap() {
    let s = setup(None);
    let mut ev = s.ai.events();
    s.on("claude", "in");
    s.on("claude", "cham");
    let send = |t: &str| s.ai.api("send", vec![json!({ "text": t, "accountId": "claude" })]);
    send("Việc một").await.unwrap();
    assert_eq!(send("Việc hai").await.unwrap(), json!({ "queued": true }));
    send("Việc ba").await.unwrap();
    let q: Vec<String> = s.st().await["queue"].as_array().unwrap().iter().map(|x| x["text"].as_str().unwrap().to_string()).collect();
    assert_eq!(q, vec!["Việc hai", "Việc ba"]);
    assert_eq!(s.st().await["messages"].as_array().unwrap().len(), 2);
    s.idle().await;
    let ms = s.st().await["messages"].as_array().unwrap().clone();
    assert_eq!(ms.len(), 4);
    assert_eq!(ms[2]["text"], "Việc hai\n\nViệc ba");
    assert_eq!(ms[3]["state"], "done");
    assert!(re(r"Việc một[\s\S]*Yêu cầu mới[\s\S]*Việc hai\s+Việc ba").is_match(&s.last_ask()));
    assert_eq!(s.st().await["queue"].as_array().unwrap().len(), 0);
    // bỏ một tin đang chờ
    send("Việc bốn").await.unwrap();
    send("Bỏ đi").await.unwrap();
    let id = s.st().await["queue"][0]["id"].clone();
    let r = s.ai.api("unqueue", vec![id]).await.unwrap();
    assert_eq!(r["item"]["text"], "Bỏ đi");
    s.idle().await;
    assert_eq!(s.st().await["messages"].as_array().unwrap().len(), 6);
    // dừng giữa chừng: tin đang chờ không tự gửi mà trả lại ô nhập
    send("Việc năm").await.unwrap();
    send("Chờ mà bị dừng").await.unwrap();
    s.ai.api("stop", vec![]).await.unwrap();
    s.idle().await;
    let ms = s.st().await["messages"].as_array().unwrap().clone();
    assert_eq!(ms.len(), 8);
    assert_eq!(ms[7]["state"], "stop");
    let mut back = None;
    while let Ok(e) = ev.try_recv() {
        if let AiEvent::Ui(UiEvent::Queue { restore: Some(r), .. }) = e {
            back = Some(r);
        }
    }
    assert_eq!(back.unwrap()[0]["text"], "Chờ mà bị dừng");
    // tạo bộ slide mới thì vẫn không cho chen ngang
    send("Việc sáu").await.unwrap();
    assert!(s.ai.api("newDeck", vec![json!({ "text": "x" })]).await.unwrap_err().contains("đang làm"));
    s.idle().await;
    s.ai.dispose();
}

#[tokio::test(flavor = "multi_thread")]
async fn giao_viec_ma_ai_chi_tra_loi_chu_nhac_dung_mot_lan() {
    let s = setup(None);
    s.on("codex", "in");
    let m = s.say("Thêm slide về bảng giá", "codex").await;
    let l: Vec<Value> = s.log().into_iter().filter(|x| x["who"] == "codex").collect();
    assert_eq!(l.len(), 2, "nhắc quá một lần hoặc không nhắc");
    assert!(re(r"chỉ trả lời: “codex trả lời mới”[\s\S]*chưa thay đổi gì trên bộ slide").is_match(l[1]["ask"].as_str().unwrap()));
    assert!(m["parts"].as_array().unwrap().iter().any(|p| p["t"] == "note" && p["text"].as_str().unwrap().contains("đã nhắc")));
    s.say("Slide 3 nói gì?", "codex").await;
    assert_eq!(s.log().iter().filter(|x| x["who"] == "codex").count(), 3);
    s.ai.dispose();
}

#[tokio::test(flavor = "multi_thread")]
async fn ghi_nho_va_ban_giao_tat_mo_lai_van_con_xoa_duoc() {
    let mut s = setup(None);
    s.on("claude", "in");
    s.on("codex", "in");
    s.say("Bài này cho ban giám đốc", "codex").await;
    s.ai.tools().call("update_brief", json!({ "audience": "ban giám đốc", "add": [{ "kind": "rejected", "text": "không dùng emoji" }] })).await.unwrap();
    s.boot();
    assert!(re(r"Người nghe: ban giám đốc[\s\S]*không dùng emoji").is_match(s.ai.brief()["text"].as_str().unwrap()));
    s.say("Tiếp tục nhé", "claude").await;
    assert!(re(r"<ghi-nho>\nNgười nghe: ban giám đốc[\s\S]*KHÔNG muốn:\n- không dùng emoji[\s\S]*\[Lượt 1\] Người dùng: Bài này[\s\S]*Lượt trước do ChatGPT làm\. Giờ bạn \(Claude\) tiếp quản[\s\S]*Yêu cầu mới:\nTiếp tục nhé$").is_match(&s.last_ask()));
    let txt = |c: Vec<ai::tools::Content>| c[0].as_text().unwrap().to_string();
    assert!(re(r"\[Lượt 1\][\s\S]*ban giám đốc").is_match(&txt(s.ai.tools().call("search_history", json!({ "query": "ban giam doc" })).await.unwrap())));
    assert!(re(r"Tiếp tục nhé[\s\S]*Trợ lý \(Claude\)").is_match(&txt(s.ai.tools().call("read_turn", json!({ "turn": 2 })).await.unwrap())));
    s.ai.api("briefRemove", vec![json!("emoji")]).await.unwrap();
    assert!(!s.ai.brief()["text"].as_str().unwrap().contains("emoji"));
    s.ai.dispose();
}

#[tokio::test(flavor = "multi_thread")]
async fn chuyen_dai_tu_tom_tat_ngam_luot_sau_gui_ban_tom_tat() {
    let mut s = setup(None);
    s.on("claude", "in");
    s.ai.with_current_chat(|c| {
        for k in 0..60 {
            c.messages.push(serde_json::from_value(json!({ "id": format!("u{k}"), "role": "user", "text": format!("yêu cầu {k} MÃ-{k} {}", "x".repeat(800)), "at": 1 })).unwrap());
            c.messages.push(serde_json::from_value(json!({ "id": format!("a{k}"), "role": "ai", "provider": "claude", "account": "Claude (máy này)", "parts": [{ "t": "text", "text": format!("ok {}", "y".repeat(800)) }], "state": "done", "at": 1 })).unwrap());
        }
    });
    s.say("Xem lại giúp", "claude").await;
    let m = s.ai.last_context().unwrap().manifest;
    assert!(m.covered && m.need_summary && m.dropped > 0);
    for _ in 0..200 {
        if s.ai.current_chat().summary.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let sum = s.ai.current_chat().summary.expect("chưa tóm tắt");
    assert!(!sum.text.is_empty());
    let l = s.log();
    let ask = l.iter().find(|x| x["ask"].as_str().unwrap().contains("Viết lại MỘT bản tóm tắt")).unwrap();
    assert!(ask["ask"].as_str().unwrap().contains("MÃ-0 "));
    s.say("Còn gì nữa", "claude").await;
    assert!(re(r"<tom-tat-cac-luot-truoc>\n[\s\S]+</tom-tat-cac-luot-truoc>[\s\S]*Còn gì nữa$").is_match(&s.last_ask()));
    s.boot();
    assert_eq!(s.ai.current_chat().summary.unwrap().upto, sum.upto, "mất tóm tắt khi mở lại");
    s.ai.dispose();
}

#[tokio::test(flavor = "multi_thread")]
async fn tao_bo_moi_tu_mo_ta_roi_lam_tiep_o_bo_moi() {
    let s = setup(None);
    s.on("claude", "in");
    let old = s.ops.deck().unwrap().root;
    s.ai.api("newDeck", vec![json!({ "text": "Bài về cà phê", "accountId": "claude" })]).await.unwrap();
    s.idle().await;
    let d = s.ops.deck().unwrap();
    assert_ne!(d.root, old);
    assert!(d.root.file_name().unwrap().to_string_lossy().starts_with("bo-slide-"), "{:?}", d.root);
    let ask = s.last_ask();
    assert!(ask.starts_with("(Bộ slide này vừa tạo từ khuôn") && ask.ends_with("Bài về cà phê"), "{ask}");
    let ms = s.st().await["messages"].as_array().unwrap().clone();
    assert_eq!(ms.len(), 2);
    assert!(s.ai.api("newDeck", vec![json!({ "text": " " })]).await.unwrap_err().contains("Mô tả"));
    s.ai.dispose();
}
