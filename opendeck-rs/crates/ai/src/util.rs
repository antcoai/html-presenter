//! Hàm nhỏ dùng chung: đổi giá trị JSON ra chữ như JavaScript, cắt chữ theo ký tự, băm FNV, mã ngẫu nhiên.

use serde_json::Value;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use unicode_normalization::UnicodeNormalization;

pub type BoxFut<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Số theo cách JavaScript in ra (3 chứ không 3.0).
pub fn js_num(f: f64) -> String {
    if f.is_nan() {
        "NaN".into()
    } else if f.fract() == 0.0 && f.abs() < 1e21 {
        format!("{}", f as i64)
    } else {
        format!("{f}")
    }
}

/// `String(v)` của JavaScript; None = undefined.
pub fn js(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => n.as_f64().map(js_num).unwrap_or_else(|| n.to_string()),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(a)) => a.iter().map(|x| if x.is_null() { String::new() } else { js(Some(x)) }).collect::<Vec<_>>().join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// Giá trị "đúng" theo JavaScript.
pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(true),
        Some(Value::String(s)) => !s.is_empty(),
        _ => true,
    }
}

/// `String(v || '')`.
pub fn js_or_empty(v: Option<&Value>) -> String {
    if truthy(v) { js(v) } else { String::new() }
}

/// Number.isInteger
pub fn js_int(v: Option<&Value>) -> Option<i64> {
    let f = v?.as_f64()?;
    (f.fract() == 0.0 && f.is_finite()).then_some(f as i64)
}

pub fn char_len(s: &str) -> usize {
    s.chars().count()
}

/// `s.slice(a, b)` theo ký tự.
pub fn slice(s: &str, a: usize, b: usize) -> String {
    if b <= a {
        return String::new();
    }
    s.chars().skip(a).take(b - a).collect()
}

pub fn head(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// n ký tự cuối.
pub fn tail(s: &str, n: usize) -> String {
    let len = char_len(s);
    if len <= n { s.to_string() } else { s.chars().skip(len - n).collect() }
}

/// Bỏ dấu, đ → d, chữ thường (để tìm không dấu).
pub fn norm(t: &str) -> String {
    t.nfd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect::<String>().replace(['đ', 'Đ'], "d").to_lowercase()
}

/// FNV-1a 32 bit trên từng mã UTF-16 → base36 (giống htmledit.js `hash`).
pub fn hash(s: &str) -> String {
    let mut h: u32 = 0x811c9dc5;
    for u in s.encode_utf16() {
        h ^= u as u32;
        h = h.wrapping_mul(0x01000193);
    }
    base36(h as u64)
}

pub fn base36(mut n: u64) -> String {
    if n == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap()
}

pub fn hex_id(bytes: usize) -> String {
    use rand::RngCore;
    let mut b = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Mã 12 ký tự hex cho tin nhắn, cuộc trò chuyện.
pub fn rid() -> String {
    hex_id(6)
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Tên ngắn không dấu cho thư mục/file.
pub fn slug(s: &str) -> String {
    let t: String = s.nfd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect::<String>().replace(['đ', 'Đ'], "d").to_lowercase();
    let mut out = String::new();
    let mut dash = false;
    for c in t.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            out.push(c);
            dash = false;
        } else if !dash {
            out.push('-');
            dash = true;
        }
    }
    head(out.trim_matches('-'), 50)
}

/// path.posix.dirname
pub fn posix_dirname(p: &str) -> String {
    let t = p.trim_end_matches('/');
    match t.rfind('/') {
        None => ".".into(),
        Some(0) => "/".into(),
        Some(i) => t[..i].to_string(),
    }
}

/// path.posix.join + normalize (giữ ".." thừa ở đầu).
pub fn posix_join(a: &str, b: &str) -> String {
    let joined = if a.is_empty() { b.to_string() } else if b.is_empty() { a.to_string() } else { format!("{a}/{b}") };
    let abs = joined.starts_with('/');
    let mut parts: Vec<&str> = Vec::new();
    for seg in joined.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if parts.last().is_some_and(|l| *l != "..") {
                    parts.pop();
                } else if !abs {
                    parts.push("..");
                }
            }
            s => parts.push(s),
        }
    }
    let s = parts.join("/");
    if abs { format!("/{s}") } else if s.is_empty() { ".".into() } else { s }
}

/// Đường dẫn tuyệt đối nằm TRONG root (giống safeResolve của deck.js), hoặc None.
pub fn safe_resolve(root: &Path, rel: &str) -> Option<PathBuf> {
    let p = posix_join("", rel.split(['?', '#']).next().unwrap_or("").trim_start_matches('/'));
    if p == "." {
        return Some(root.to_path_buf());
    }
    deck::resolve(root, &p)
}

/// path.extname (chữ thường không đổi).
pub fn extname(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    match base.rfind('.') {
        Some(i) if i > 0 => base[i..].to_string(),
        _ => String::new(),
    }
}

pub fn basename(name: &str) -> String {
    name.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_string()
}

/// Tạo thư mục với quyền 700 (Unix).
pub fn mkdir_private(p: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(p)
    }
    #[cfg(not(unix))]
    {
        std::fs::create_dir_all(p)
    }
}

/// Ghi file quyền 600.
pub fn write_private(p: &Path, data: &[u8]) -> std::io::Result<()> {
    std::fs::write(p, data)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn basics() {
        assert_eq!(slug("Bộ thử Đẹp!"), "bo-thu-dep");
        assert_eq!(posix_join("slides", "../assets/deck.css"), "assets/deck.css");
        assert_eq!(posix_join(".", "a/./b"), "a/b");
        assert_eq!(posix_join("slides", "../../x"), "../x");
        assert_eq!(posix_dirname("slides/01.html"), "slides");
        assert_eq!(posix_dirname("01.html"), ".");
        assert_eq!(extname("a.TXT"), ".TXT");
        assert_eq!(extname(".bashrc"), "");
        assert_eq!(norm("Màu Đỏ"), "mau do");
        assert_eq!(js(Some(&serde_json::json!(3.0))), "3");
        // khớp htmledit.js
        assert_eq!(hash("xin chào"), "rkaje6");
        assert_eq!(hash("<b>Đ😀</b>"), "1ptag2t");
    }
}
