//! HTML: cả bộ slide trong một file duy nhất, mở bằng trình duyệt, không cần mạng hay máy chủ
//! (port src/export/html.js; mã trình chiếu `player`/`shim` chép nguyên văn sang player.js/shim.js).

use base64::Engine;
use deck::Deck;
use regex::Regex;
use std::collections::HashSet;
use std::io::Write;
use std::path::Path;
use std::sync::LazyLock;

const SHIM_SRC: &str = include_str!("shim.js");
const PLAYER_SRC: &str = include_str!("player.js");

/// Bỏ dòng chú thích đầu file, giữ đúng mã hàm như `fn.toString()`.
fn func(src: &str) -> &str {
    src.split_once('\n').map(|x| x.1).unwrap_or(src).trim_end()
}

pub(crate) fn file_type(p: &str) -> Option<&'static str> {
    let ext = p.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    Some(match ext.as_str() {
        "css" => "text/css",
        "js" | "mjs" => "text/javascript",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "glb" => "model/gltf-binary",
        "html" => "text/html",
        "txt" => "text/plain",
        "csv" => "text/csv",
        _ => return None,
    })
}

static TEXT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\.(html?|css|m?js|json|svg)$").unwrap());
static HTML: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\.html?$").unwrap());
// JS gốc dùng nhìn-trước `(?=\$\{|['"`]\s*\+)`; regex của Rust không có nên bắt luôn phần đó rồi chỉ lấy nhóm 1.
static GLUED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"((?:[A-Za-z0-9_.@-]+/)+[A-Za-z0-9_.@-]*)(?:\$\{|['"`]\s*\+)"#).unwrap());
static DOTS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:\.{1,2}/)+").unwrap());
static PATHNAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(?:window\.|document\.)?location\.pathname\b").unwrap());

fn walk(root: &Path, rel: &str, out: &mut Vec<String>) {
    let Ok(rd) = std::fs::read_dir(root.join(rel)) else { return };
    let mut es: Vec<_> = rd.flatten().collect();
    es.sort_by_key(|e| e.file_name());
    for e in es {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name == "node_modules" {
            continue;
        }
        let p = if rel.is_empty() { name } else { format!("{rel}/{name}") };
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() {
            walk(root, &p, out);
        } else if ft.is_file() && file_type(&p).is_some() {
            out.push(p);
        }
    }
}

/// Các file bộ slide thật sự dùng tới (nhắc tên, hoặc nằm trong đường dẫn ghép bằng code).
pub fn used(root: &Path, slides: &[String]) -> Vec<String> {
    let mut all = Vec::new();
    walk(root, "", &mut all);
    let real = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let mut keep: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    for s in slides {
        if seen.insert(s.clone()) {
            keep.push(s.clone());
        }
    }
    let mut queue: Vec<String> = keep.clone();
    let mut rest: Vec<String> = all.into_iter().filter(|p| !seen.contains(p) && !HTML.is_match(p)).collect();
    while let Some(p) = queue.pop() {
        if !TEXT.is_match(&p) {
            continue;
        }
        let f = root.join(&p);
        match std::fs::canonicalize(&f) {
            Ok(c) if c.starts_with(&real) => {}
            _ => continue,
        }
        let Ok(b) = std::fs::read(&f) else { continue };
        let t = String::from_utf8_lossy(&b);
        let glued: Vec<String> = GLUED.captures_iter(&t).map(|m| DOTS.replace(&m[1], "").into_owned()).collect();
        let mut i = 0;
        while i < rest.len() {
            let r = &rest[i];
            let base = r.rsplit('/').next().unwrap_or(r);
            let hit = t.contains(base) || t.contains(&capture::encode_component(base)) || glued.iter().any(|g| r.starts_with(g.as_str()) || r.contains(&format!("/{g}")));
            if hit {
                let r = rest.remove(i);
                keep.push(r.clone());
                queue.push(r);
            } else {
                i += 1;
            }
        }
    }
    keep
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// Như `JSON.stringify(v).replace(/</g, '\\u003c')`.
fn js(v: &serde_json::Value) -> String {
    serde_json::to_string(v).unwrap().replace('<', "\\u003c")
}

fn read(f: &Path) -> std::io::Result<Vec<u8>> {
    let b = std::fs::read(f)?;
    let name = f.to_string_lossy();
    if Regex::new(r"(?i)\.(html?|m?js)$").unwrap().is_match(&name) {
        let s = String::from_utf8_lossy(&b);
        return Ok(PATHNAME.replace_all(&s, "window.__hpPath").into_owned().into_bytes());
    }
    Ok(b)
}

/// Ghi bộ slide thành một file HTML `out`.
pub fn html(deck: &Deck, out: &Path, cancel: &dyn Fn() -> bool) -> std::io::Result<()> {
    let slides: Vec<String> = deck.slides.iter().map(|s| s.file.clone()).collect();
    let files = used(&deck.root, &slides);
    let mut w = std::io::BufWriter::new(std::fs::File::create(out)?);
    let (sw, sh) = deck.size;
    write!(
        w,
        r#"<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{}</title><style>
html,body{{margin:0;height:100%;background:#000;overflow:hidden}}#st{{position:absolute;left:0;top:0;width:{sw}px;height:{sh}px;transform-origin:0 0;overflow:hidden;background:#fff}}
#st iframe{{position:absolute;inset:0;width:100%;height:100%;border:0;opacity:0;transition:opacity .35s}}#st iframe.on{{opacity:1}}
nav{{position:fixed;left:50%;bottom:10px;transform:translateX(-50%);display:flex;align-items:center;gap:2px;padding:4px;border-radius:12px;background:rgba(20,20,22,.72);color:#fff;font:13px system-ui,sans-serif;opacity:.12;transition:opacity .2s}}nav:hover,nav:focus-within{{opacity:1}}
nav button{{width:34px;height:34px;border:0;border-radius:9px;background:none;color:#fff;font-size:17px;cursor:pointer}}nav button:hover{{background:rgba(255,255,255,.18)}}#no{{min-width:56px;text-align:center;font-variant-numeric:tabular-nums}}
@media print{{nav{{display:none}}}}</style></head><body><div id="st"></div><nav><button id="pv" aria-label="Slide trước">‹</button><span id="no"></span><button id="nx" aria-label="Slide sau">›</button><button id="fs" aria-label="Toàn màn hình">⛶</button></nav>
"#,
        esc(&deck.title)
    )?;
    let mut map = serde_json::Map::new();
    let b64 = base64::engine::general_purpose::STANDARD;
    for (i, p) in files.iter().enumerate() {
        if cancel() {
            return Err(std::io::Error::new(std::io::ErrorKind::Interrupted, "Đã dừng"));
        }
        let ty = file_type(p).unwrap_or("application/octet-stream");
        map.insert(p.clone(), serde_json::json!([i, ty]));
        // file slide hỏng/thiếu: như bản gốc, báo lỗi
        let body = read(&deck.root.join(p))?;
        writeln!(w, "<script type=\"text/plain\" id=\"f{i}\">{}</script>", b64.encode(body))?;
    }
    let data = serde_json::json!({
        "title": deck.title,
        "size": [sw, sh],
        "slides": deck.slides.iter().map(|s| serde_json::json!({ "file": s.file, "title": if s.title.is_empty() { &deck.title } else { &s.title } })).collect::<Vec<_>>(),
        "files": map,
        "shim": func(SHIM_SRC),
    });
    writeln!(w, "<script>({})({})</script></body></html>", func(PLAYER_SRC), js(&data))?;
    w.flush()
}
