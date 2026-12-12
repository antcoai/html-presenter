//! Đọc literal JS thuần dữ liệu (chuỗi, số, true/false/null, mảng, object) thành serde_json::Value.
//! Không chạy mã: gặp gọi hàm, biến, `${}` là báo lỗi. Chuyển từ src/lib/configjs.js.

use serde_json::{Map, Number, Value};

struct P<'a> {
    s: &'a [u8],
    src: &'a str,
    i: usize,
}

impl P<'_> {
    fn fail<T>(&self) -> Result<T, String> {
        Err(format!("chỉ nhận dữ liệu thuần (chữ, số, danh sách) ở vị trí {}", self.i))
    }
    fn ws(&mut self) -> Result<(), String> {
        loop {
            while self.i < self.s.len() && self.s[self.i].is_ascii_whitespace() {
                self.i += 1;
            }
            if self.src[self.i..].starts_with("//") {
                while self.i < self.s.len() && self.s[self.i] != b'\n' {
                    self.i += 1;
                }
            } else if self.src[self.i..].starts_with("/*") {
                match self.src[self.i + 2..].find("*/") {
                    Some(e) => self.i += 2 + e + 2,
                    None => return self.fail(),
                }
            } else {
                return Ok(());
            }
        }
    }
    fn string(&mut self) -> Result<String, String> {
        let q = self.s[self.i] as char;
        self.i += 1;
        let mut out = String::new();
        loop {
            let Some(c) = self.src[self.i..].chars().next() else { return self.fail() };
            if c == q {
                self.i += 1;
                return Ok(out);
            }
            if (q != '`' && c == '\n') || (q == '`' && self.src[self.i..].starts_with("${")) {
                return self.fail();
            }
            if c != '\\' {
                out.push(c);
                self.i += c.len_utf8();
                continue;
            }
            self.i += 1;
            let Some(e) = self.src[self.i..].chars().next() else { return self.fail() };
            self.i += e.len_utf8();
            match e {
                'n' => out.push('\n'),
                't' => out.push('\t'),
                'r' => out.push('\r'),
                'b' => out.push('\u{8}'),
                'f' => out.push('\u{c}'),
                'v' => out.push('\u{b}'),
                '0' => out.push('\0'),
                '\n' => {}
                'x' | 'u' => {
                    let rest = &self.src[self.i..];
                    let (hex, len) = if e == 'x' {
                        (rest.get(..2), 2)
                    } else if let Some(r) = rest.strip_prefix('{') {
                        let end = r.find('}').filter(|&n| (1..=6).contains(&n));
                        match end { Some(n) => (r.get(..n), n + 2), None => return self.fail() }
                    } else {
                        (rest.get(..4), 4)
                    };
                    let cp = hex.and_then(|h| u32::from_str_radix(h, 16).ok()).and_then(char::from_u32);
                    match cp { Some(ch) => out.push(ch), None => return self.fail() }
                    self.i += len;
                }
                other => out.push(other),
            }
        }
    }
    fn key(&mut self) -> Result<String, String> {
        if matches!(self.s[self.i], b'"' | b'\'' | b'`') {
            return self.string();
        }
        let start = self.i;
        while self.i < self.s.len() && (self.s[self.i].is_ascii_alphanumeric() || self.s[self.i] == b'_' || self.s[self.i] == b'$') {
            self.i += 1;
        }
        if self.i == start { return self.fail() }
        Ok(self.src[start..self.i].to_string())
    }
    fn value(&mut self, depth: u32) -> Result<Value, String> {
        if depth > 30 { return self.fail() }
        self.ws()?;
        let Some(&c) = self.s.get(self.i) else { return self.fail() };
        match c {
            b'[' => {
                self.i += 1;
                let mut a = Vec::new();
                loop {
                    self.ws()?;
                    if self.s.get(self.i) == Some(&b']') { self.i += 1; return Ok(Value::Array(a)) }
                    a.push(self.value(depth + 1)?);
                    self.ws()?;
                    match self.s.get(self.i) {
                        Some(b',') => self.i += 1,
                        Some(b']') => {}
                        _ => return self.fail(),
                    }
                }
            }
            b'{' => {
                self.i += 1;
                let mut m = Map::new();
                loop {
                    self.ws()?;
                    if self.s.get(self.i) == Some(&b'}') { self.i += 1; return Ok(Value::Object(m)) }
                    let k = self.key()?;
                    self.ws()?;
                    if self.s.get(self.i) != Some(&b':') { return self.fail() }
                    self.i += 1;
                    let v = self.value(depth + 1)?;
                    m.insert(k, v);
                    self.ws()?;
                    match self.s.get(self.i) {
                        Some(b',') => self.i += 1,
                        Some(b'}') => {}
                        _ => return self.fail(),
                    }
                }
            }
            b'"' | b'\'' | b'`' => {
                // nối chuỗi: 'a' + "b"
                let mut out = self.string()?;
                loop {
                    let after = self.i;
                    self.ws()?;
                    if self.s.get(self.i) != Some(&b'+') { self.i = after; return Ok(Value::String(out)) }
                    self.i += 1;
                    self.ws()?;
                    if !matches!(self.s.get(self.i), Some(b'"' | b'\'' | b'`')) { return self.fail() }
                    out += &self.string()?;
                }
            }
            _ => {
                let start = self.i;
                while self.i < self.s.len() && (self.s[self.i].is_ascii_alphanumeric() || b"+-._".contains(&self.s[self.i])) {
                    self.i += 1;
                }
                let w = &self.src[start..self.i];
                match w {
                    "true" => Ok(Value::Bool(true)),
                    "false" => Ok(Value::Bool(false)),
                    "null" | "undefined" => Ok(Value::Null),
                    _ => match w.parse::<f64>().ok().and_then(Number::from_f64) {
                        Some(n) if !w.is_empty() => Ok(Value::Number(if w.parse::<i64>().is_ok() { w.parse::<i64>().unwrap().into() } else { n })),
                        _ => { self.i = start; self.fail() }
                    },
                }
            }
        }
    }
}

/// Đọc một giá trị bắt đầu từ `start`; trả (giá trị, vị trí ngay sau nó).
pub fn parse_literal(src: &str, start: usize) -> Result<(Value, usize), String> {
    let mut p = P { s: src.as_bytes(), src, i: start };
    let v = p.value(0)?;
    Ok((v, p.i))
}
