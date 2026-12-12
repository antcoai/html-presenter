//! Máy chủ MCP (HTTP, chỉ 127.0.0.1) để Claude/Codex CLI gọi công cụ của app. Mỗi lần mở app một mã bí mật mới.
//! Chuyển từ src/ai/mcp.js.

use crate::tools::{Content, ToolDef};
use crate::util::{hex_id, BoxFut};
use http_body_util::{BodyExt, Full, Limited};
use hyper::body::{Bytes, Incoming};
use hyper::{Request, Response, StatusCode};
use serde_json::{json, Value};
use std::sync::Arc;
use tokio_util::sync::CancellationToken;

/// Công cụ phục vụ qua MCP.
pub trait ToolHandler: Send + Sync {
    fn tools(&self) -> Vec<ToolDef>;
    fn call<'a>(&'a self, name: &'a str, args: Value) -> BoxFut<'a, Result<Vec<Content>, String>>;
}

/// Không có công cụ nào (dùng cho hỏi nhanh / kiểm tra tài khoản).
pub struct NoTools;
impl ToolHandler for NoTools {
    fn tools(&self) -> Vec<ToolDef> {
        vec![]
    }
    fn call<'a>(&'a self, _: &'a str, _: Value) -> BoxFut<'a, Result<Vec<Content>, String>> {
        Box::pin(async { Err("Không có công cụ".to_string()) })
    }
}

/// Máy chủ đang chạy. Bỏ đi (drop) hoặc `close()` thì tắt.
pub struct McpServer {
    pub url: String,
    pub token: String,
    stop: CancellationToken,
}

impl McpServer {
    pub fn close(&self) {
        self.stop.cancel();
    }
}
impl Drop for McpServer {
    fn drop(&mut self) {
        self.stop.cancel();
    }
}

/// So sánh không lộ thời gian.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn reply(code: StatusCode, v: Option<Value>) -> Response<Full<Bytes>> {
    Response::builder()
        .status(code)
        .header("content-type", "application/json")
        .body(Full::new(v.map(|v| Bytes::from(serde_json::to_vec(&v).unwrap())).unwrap_or_default()))
        .unwrap()
}

async fn handle(req: Request<Incoming>, want: Arc<Vec<u8>>, h: Arc<dyn ToolHandler>) -> Response<Full<Bytes>> {
    let got = req.headers().get("authorization").map(|v| v.as_bytes().to_vec()).unwrap_or_default();
    if req.headers().contains_key("origin") || !same(&got, &want) {
        return reply(StatusCode::UNAUTHORIZED, Some(json!({ "error": "unauthorized" })));
    }
    if req.method() != hyper::Method::POST {
        return reply(StatusCode::METHOD_NOT_ALLOWED, Some(json!({ "error": "POST only" })));
    }
    let body = match Limited::new(req.into_body(), 8_000_000).collect().await {
        Ok(b) => b.to_bytes(),
        Err(_) => return reply(StatusCode::PAYLOAD_TOO_LARGE, None),
    };
    let Ok(m) = serde_json::from_slice::<Value>(&body) else {
        return reply(StatusCode::BAD_REQUEST, Some(json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": "parse error" } })));
    };
    let Some(id) = m.get("id").cloned() else { return reply(StatusCode::ACCEPTED, None) };
    let ok = |result: Value| reply(StatusCode::OK, Some(json!({ "jsonrpc": "2.0", "id": id, "result": result })));
    let params = m.get("params").cloned().unwrap_or(Value::Null);
    match m.get("method").and_then(Value::as_str).unwrap_or("") {
        "initialize" => {
            let pv = params.get("protocolVersion").filter(|v| crate::util::truthy(Some(v))).cloned().unwrap_or_else(|| "2025-03-26".into());
            ok(json!({ "protocolVersion": pv, "capabilities": { "tools": {} }, "serverInfo": { "name": "slide", "version": "1.0.0" } }))
        }
        "ping" => ok(json!({})),
        "tools/list" => ok(json!({ "tools": h.tools() })),
        "tools/call" => {
            let name = params.get("name").map(|n| crate::util::js(Some(n))).unwrap_or_else(|| "undefined".into());
            let args = params.get("arguments").filter(|a| crate::util::truthy(Some(a))).cloned().unwrap_or_else(|| json!({}));
            match h.call(&name, args).await {
                Ok(content) => ok(json!({ "content": content })),
                Err(e) => ok(json!({ "content": [{ "type": "text", "text": format!("Lỗi: {e}") }], "isError": true })),
            }
        }
        _ => reply(StatusCode::OK, Some(json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "method not found" } }))),
    }
}

/// Mở máy chủ MCP trên 127.0.0.1 (cổng ngẫu nhiên). Cần đang ở trong runtime tokio.
pub async fn start_mcp(handler: Arc<dyn ToolHandler>) -> std::io::Result<McpServer> {
    let token = hex_id(24);
    let want = Arc::new(format!("Bearer {token}").into_bytes());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    let stop = CancellationToken::new();
    let st = stop.clone();
    tokio::spawn(async move {
        loop {
            let conn = tokio::select! {
                _ = st.cancelled() => break,
                c = listener.accept() => c,
            };
            let Ok((stream, _)) = conn else { continue };
            let (want, h, st) = (want.clone(), handler.clone(), st.clone());
            tokio::spawn(async move {
                let svc = hyper::service::service_fn(move |req| {
                    let (want, h) = (want.clone(), h.clone());
                    async move { Ok::<_, std::convert::Infallible>(handle(req, want, h).await) }
                });
                let c = hyper::server::conn::http1::Builder::new().serve_connection(hyper_util::rt::TokioIo::new(stream), svc);
                tokio::select! {
                    _ = st.cancelled() => {}
                    _ = c => {}
                }
            });
        }
    });
    Ok(McpServer { url: format!("http://127.0.0.1:{port}/mcp"), token, stop })
}
