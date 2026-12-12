//! Máy chủ tạm trên 127.0.0.1 (cổng ngẫu nhiên), chỉ phục vụ đúng thư mục bộ slide.
//! Đường dẫn có mã bí mật: `http://127.0.0.1:<cổng>/<mã>/d/<file>` (giống `serve()` trong src/video/render.js).
//! File HTML được chèn thêm kiểu giấu `aside.notes` (ghi chú người nói không lọt vào ảnh chụp).

use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncSeekExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinHandle;

const HIDE: &str = "<style data-hp>aside.notes{display:none!important}</style>";

pub struct DeckServer {
    /// `http://127.0.0.1:<cổng>/<mã>/` — mọi yêu cầu khác tiền tố này đều bị chặn.
    pub base: String,
    task: JoinHandle<()>,
}

impl Drop for DeckServer {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl DeckServer {
    pub async fn start(root: &Path) -> std::io::Result<Self> {
        let real = std::fs::canonicalize(root)?;
        let token: String = (0..16).map(|_| format!("{:02x}", rand::random::<u8>())).collect();
        let listener = TcpListener::bind("127.0.0.1:0").await?;
        let port = listener.local_addr()?.port();
        let base = format!("http://127.0.0.1:{port}/{token}/");
        let st = Arc::new((real, format!("/{token}/d/")));
        let task = tokio::spawn(async move {
            loop {
                let Ok((sock, _)) = listener.accept().await else { continue };
                let st = st.clone();
                tokio::spawn(async move {
                    let _ = handle(sock, &st.0, &st.1).await;
                });
            }
        });
        Ok(Self { base, task })
    }

    /// Địa chỉ của một file trong bộ (mỗi đoạn đường dẫn được mã hoá).
    pub fn url(&self, file: &str) -> String {
        let enc: Vec<String> = file.split('/').map(encode_component).collect();
        format!("{}d/{}", self.base, enc.join("/"))
    }
}

/// Như `encodeURIComponent` của JS.
pub fn encode_component(s: &str) -> String {
    let mut o = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            o.push(b as char);
        } else {
            o.push_str(&format!("%{b:02X}"));
        }
    }
    o
}

fn mime(p: &Path) -> &'static str {
    let ext = p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "avif" => "image/avif",
        "otf" => "font/otf",
        "webm" => "video/webm",
        _ => deck::mime(p),
    }
}

fn resolve(real: &Path, rest: &str) -> Option<PathBuf> {
    let f = deck::resolve(real, rest)?;
    let c = std::fs::canonicalize(&f).ok()?;
    (c.starts_with(real) && c.is_file()).then_some(c)
}

async fn handle(sock: TcpStream, real: &Path, prefix: &str) -> std::io::Result<()> {
    let mut r = BufReader::new(sock);
    let mut line = String::new();
    r.read_line(&mut line).await?;
    let mut range = None;
    loop {
        let mut h = String::new();
        if r.read_line(&mut h).await? == 0 || h == "\r\n" || h == "\n" {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            if k.eq_ignore_ascii_case("range") {
                range = Some(v.trim().to_string());
            }
        }
    }
    let mut sock = r.into_inner();
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    let path = target.split(['?', '#']).next().unwrap_or("");
    let head = method == "HEAD";
    let file = if method == "GET" || head { path.strip_prefix(prefix).and_then(|rest| resolve(real, rest)) } else { None };
    let Some(f) = file else {
        return sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
    };
    let ty = mime(&f);
    let hdr = |code: &str, len: u64, extra: &str| {
        format!("HTTP/1.1 {code}\r\nContent-Type: {ty}\r\nContent-Length: {len}\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nConnection: close\r\n{extra}\r\n")
    };
    if ty.starts_with("text/html") {
        let h = tokio::fs::read(&f).await?;
        let h = String::from_utf8_lossy(&h);
        let lower = h.to_ascii_lowercase();
        let body = match lower.find("</head>") {
            Some(i) => format!("{}{HIDE}{}", &h[..i], &h[i..]),
            None => format!("{HIDE}{h}"),
        };
        sock.write_all(hdr("200 OK", body.len() as u64, "").as_bytes()).await?;
        if !head {
            sock.write_all(body.as_bytes()).await?;
        }
        return sock.flush().await;
    }
    let size = tokio::fs::metadata(&f).await?.len();
    let mut fh = tokio::fs::File::open(&f).await?;
    // video tua được: trả theo đoạn `bytes=a-b`
    let span = range.as_deref().and_then(|v| v.strip_prefix("bytes=")).and_then(|v| {
        let (a, b) = v.split_once('-')?;
        let a: u64 = a.trim().parse().ok()?;
        let b = if b.trim().is_empty() { size.saturating_sub(1) } else { b.trim().parse::<u64>().ok()?.min(size.saturating_sub(1)) };
        (a < size && a <= b).then_some((a, b))
    });
    let (start, len) = match span {
        Some((a, b)) => {
            sock.write_all(hdr("206 Partial Content", b - a + 1, &format!("Content-Range: bytes {a}-{b}/{size}\r\n")).as_bytes()).await?;
            (a, b - a + 1)
        }
        None => {
            sock.write_all(hdr("200 OK", size, "").as_bytes()).await?;
            (0, size)
        }
    };
    if !head {
        fh.seek(std::io::SeekFrom::Start(start)).await?;
        tokio::io::copy(&mut fh.take(len), &mut sock).await?;
    }
    sock.flush().await
}
