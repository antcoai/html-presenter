//! Kết nối app ↔ máy chủ phòng (opendeck-relay).
//!
//! Máy chủ cấp phòng (mã 6 ký tự, link `https://<máy chủ>/j/<mã>` cố định, QR do máy chủ vẽ),
//! bật/khoá phòng, đặt hạn. App giữ một WebSocket tới `/api/rooms/<mã>/host?key=…`;
//! máy chủ gửi từng yêu cầu của điện thoại qua đó (`Req`), app gọi máy chủ nội bộ của mình
//! rồi trả lại `Head` + các `Data` + `End` (chạy được cả SSE / long-poll vì trả theo luồng).

use base64::Engine as _;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;

pub const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

/// Khung tin trên WebSocket giữa app (host) và máy chủ phòng. JSON, thân dạng base64.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum Frame {
    /// app → máy chủ: mã khán giả hiện tại (để `/j/<phòng>` chuyển thẳng vào trang xem).
    Hello { code: String },
    /// máy chủ → app: một yêu cầu HTTP của điện thoại (đường dẫn đã bỏ tiền tố `/r/<phòng>`).
    Req { id: u64, m: String, p: String, #[serde(default)] h: Vec<(String, String)>, #[serde(default)] b: String },
    /// app → máy chủ: mã trạng thái + header.
    Head { id: u64, s: u16, #[serde(default)] h: Vec<(String, String)> },
    /// app → máy chủ: một đoạn thân.
    Data { id: u64, b: String },
    /// app → máy chủ: hết thân.
    End { id: u64 },
    /// máy chủ → app: điện thoại đã ngắt (thôi gửi SSE…).
    Cancel { id: u64 },
}

/// Phòng như máy chủ trả về (`/api/rooms…`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RoomInfo {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    /// đang mở thật (bật và chưa hết hạn)
    pub active: bool,
    pub created_ms: i64,
    pub expires_ms: Option<i64>,
    pub host_online: bool,
    pub viewers: usize,
    /// link khán giả cố định, in trong QR
    pub join_url: String,
    /// gốc của phòng: `https://<máy chủ>/r/<mã>`
    pub room_base: String,
    pub qr_url: String,
    /// khoá riêng của phòng (chỉ có khi vừa tạo / khi quản trị đọc)
    pub key: Option<String>,
}

/// Phòng app đang dùng (lưu trong prefs để mở lại app vẫn vào đúng phòng).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RelayRoom { pub server: String, pub id: String, pub key: String }

/// Gốc máy chủ, bỏ `/` cuối; thêm `https://` nếu thiếu.
pub fn norm_base(s: &str) -> String {
    let s = s.trim().trim_end_matches('/');
    if s.starts_with("http://") || s.starts_with("https://") { s.to_string() } else { format!("https://{s}") }
}

/// `http(s)://…` → `ws(s)://…/api/rooms/<id>/host?key=…`
pub fn host_ws_url(server: &str, id: &str, key: &str) -> String {
    let b = norm_base(server);
    let b = b.strip_prefix("https://").map(|r| format!("wss://{r}")).unwrap_or_else(|| b.replacen("http://", "ws://", 1));
    format!("{b}/api/rooms/{id}/host?key={key}")
}

fn http() -> reqwest::Client {
    reqwest::Client::builder().timeout(Duration::from_secs(15)).build().unwrap_or_default()
}

async fn json_or_err(r: reqwest::Result<reqwest::Response>) -> Result<RoomInfo, String> {
    let r = r.map_err(|e| format!("Không kết nối được máy chủ: {e}"))?;
    let st = r.status();
    let v: serde_json::Value = r.json().await.map_err(|e| format!("Máy chủ trả lời lạ: {e}"))?;
    if !st.is_success() {
        return Err(v.get("error").and_then(|e| e.as_str()).map(str::to_string).unwrap_or_else(|| format!("Máy chủ báo lỗi {st}")));
    }
    serde_json::from_value(v).map_err(|e| format!("Máy chủ trả lời lạ: {e}"))
}

/// Tạo phòng mới (cần token quản trị của máy chủ).
pub async fn create_room(server: &str, token: &str, name: &str) -> Result<RoomInfo, String> {
    json_or_err(http().post(format!("{}/api/rooms", norm_base(server))).bearer_auth(token.trim())
        .json(&serde_json::json!({ "name": name })).send().await).await
}

/// Đọc phòng (dùng khoá phòng).
pub async fn get_room(server: &str, id: &str, key: &str) -> Result<RoomInfo, String> {
    json_or_err(http().get(format!("{}/api/rooms/{id}", norm_base(server))).bearer_auth(key).send().await).await
}

/// Mở / khoá phòng.
pub async fn set_enabled(server: &str, id: &str, key: &str, enabled: bool) -> Result<RoomInfo, String> {
    json_or_err(http().patch(format!("{}/api/rooms/{id}", norm_base(server))).bearer_auth(key)
        .json(&serde_json::json!({ "enabled": enabled })).send().await).await
}

/// Ảnh QR (SVG) do máy chủ vẽ cho link khán giả của phòng.
pub async fn fetch_qr(qr_url: &str) -> Result<String, String> {
    let r = http().get(qr_url).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() { return Err(format!("QR: {}", r.status())) }
    r.text().await.map_err(|e| e.to_string())
}

/// Trạng thái đường nối app → máy chủ phòng.
#[derive(Debug, Clone, PartialEq)]
pub enum HostStatus { Connecting, Online, Offline(String) }

/// Header không chuyển tiếp (theo từng chặng).
pub fn hop_header(k: &str) -> bool {
    matches!(k.to_ascii_lowercase().as_str(), "host" | "connection" | "keep-alive" | "transfer-encoding" | "upgrade" | "te" | "trailer" | "proxy-connection" | "content-length")
}

/// Chạy nền: giữ kết nối tới phòng, tự nối lại; chuyển yêu cầu về `http://127.0.0.1:<port>`.
/// Huỷ task trả về để ngắt.
pub fn spawn_host(room: RelayRoom, local_port: u16, code: String, on_status: impl Fn(HostStatus) + Send + Sync + 'static) -> tokio::task::JoinHandle<()> {
    let on_status = Arc::new(on_status);
    tokio::spawn(async move {
        let mut wait = 1u64;
        loop {
            on_status(HostStatus::Connecting);
            let url = host_ws_url(&room.server, &room.id, &room.key);
            match tokio_tungstenite::connect_async(url.as_str()).await {
                Ok((ws, _)) => {
                    wait = 1;
                    on_status(HostStatus::Online);
                    let why = session(ws, local_port, &code).await;
                    on_status(HostStatus::Offline(why));
                }
                Err(e) => on_status(HostStatus::Offline(match &e {
                    tokio_tungstenite::tungstenite::Error::Http(r) if r.status() == 403 => "Phòng không nhận khoá này (đã xoá?)".into(),
                    tokio_tungstenite::tungstenite::Error::Http(r) if r.status() == 404 => "Không có phòng này trên máy chủ".into(),
                    _ => format!("Không nối được máy chủ: {e}"),
                })),
            }
            tokio::time::sleep(Duration::from_secs(wait)).await;
            wait = (wait * 2).min(15);
        }
    })
}

async fn session<S>(ws: tokio_tungstenite::WebSocketStream<S>, port: u16, code: &str) -> String
where S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static {
    let (mut sink, mut stream) = ws.split();
    let (out, mut out_rx) = mpsc::unbounded_channel::<Frame>();
    let writer = tokio::spawn(async move {
        let mut ping = tokio::time::interval(Duration::from_secs(20));
        loop {
            tokio::select! {
                f = out_rx.recv() => {
                    let Some(f) = f else { break };
                    if sink.send(Message::Text(serde_json::to_string(&f).unwrap_or_default().into())).await.is_err() { break }
                }
                _ = ping.tick() => { if sink.send(Message::Ping(Vec::new().into())).await.is_err() { break } }
            }
        }
    });
    let _ = out.send(Frame::Hello { code: code.to_string() });
    let client = reqwest::Client::builder().no_proxy().build().unwrap_or_default();
    let tasks: Arc<Mutex<HashMap<u64, tokio::task::AbortHandle>>> = Default::default();
    let why = loop {
        let Some(msg) = stream.next().await else { break "Máy chủ đóng kết nối".to_string() };
        let msg = match msg { Ok(m) => m, Err(e) => break format!("Mất kết nối: {e}") };
        let txt = match msg { Message::Text(t) => t, Message::Close(_) => break "Máy chủ đóng kết nối".into(), _ => continue };
        let Ok(f) = serde_json::from_str::<Frame>(&txt) else { continue };
        match f {
            Frame::Req { id, m, p, h, b } => {
                let (out, client, tasks2) = (out.clone(), client.clone(), tasks.clone());
                let t = tokio::spawn(async move {
                    forward(&client, port, id, &m, &p, &h, &b, &out).await;
                    tasks2.lock().unwrap().remove(&id);
                });
                tasks.lock().unwrap().insert(id, t.abort_handle());
            }
            Frame::Cancel { id } => { if let Some(t) = tasks.lock().unwrap().remove(&id) { t.abort() } }
            _ => {}
        }
    };
    for (_, t) in tasks.lock().unwrap().drain() { t.abort() }
    writer.abort();
    why
}

#[allow(clippy::too_many_arguments)]
async fn forward(client: &reqwest::Client, port: u16, id: u64, m: &str, p: &str, h: &[(String, String)], b: &str, out: &mpsc::UnboundedSender<Frame>) {
    let method = reqwest::Method::from_bytes(m.as_bytes()).unwrap_or(reqwest::Method::GET);
    let p = if p.starts_with('/') { p.to_string() } else { format!("/{p}") };
    let mut rq = client.request(method, format!("http://127.0.0.1:{port}{p}"));
    for (k, v) in h { if !hop_header(k) { rq = rq.header(k, v) } }
    if !b.is_empty() { rq = rq.body(B64.decode(b).unwrap_or_default()) }
    let mut r = match rq.send().await {
        Ok(r) => r,
        Err(_) => {
            let _ = out.send(Frame::Head { id, s: 502, h: vec![("content-type".into(), "text/plain; charset=utf-8".into())] });
            let _ = out.send(Frame::Data { id, b: B64.encode("Máy trình chiếu không trả lời.") });
            let _ = out.send(Frame::End { id });
            return;
        }
    };
    let hs = r.headers().iter().filter(|(k, _)| !hop_header(k.as_str()))
        .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.as_str().to_string(), v.to_string()))).collect();
    let _ = out.send(Frame::Head { id, s: r.status().as_u16(), h: hs });
    while let Ok(Some(c)) = r.chunk().await {
        if out.send(Frame::Data { id, b: B64.encode(&c) }).is_err() { return }
    }
    let _ = out.send(Frame::End { id });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls() {
        assert_eq!(norm_base("relay.example.com/"), "https://relay.example.com");
        assert_eq!(host_ws_url("https://r.io", "ABC123", "k"), "wss://r.io/api/rooms/ABC123/host?key=k");
        assert_eq!(host_ws_url("http://127.0.0.1:8787", "X", "k"), "ws://127.0.0.1:8787/api/rooms/X/host?key=k");
    }

    #[test]
    fn frame_json() {
        let f = Frame::Req { id: 7, m: "GET".into(), p: "/watch/state?k=a".into(), h: vec![], b: String::new() };
        let s = serde_json::to_string(&f).unwrap();
        assert!(s.starts_with(r#"{"t":"req","id":7"#), "{s}");
        assert_eq!(serde_json::from_str::<Frame>(&s).unwrap(), f);
        assert_eq!(serde_json::from_str::<Frame>(r#"{"t":"end","id":3}"#).unwrap(), Frame::End { id: 3 });
    }
}
