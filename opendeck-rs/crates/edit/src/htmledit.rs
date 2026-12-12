//! Sửa file HTML slide "tại chỗ": mọi thay đổi là cắt-ghép chuỗi theo vị trí nguồn, nên phần
//! không sửa giữ nguyên từng byte (thụt lề, dấu nháy, chú thích…). Chuyển từ src/lib/htmledit.js.
//!
//! Đánh địa chỉ phần tử: mỗi phần tử có thẻ mở thật trong `<body>` có id = thứ tự duyệt trước
//! (pre-order), không đi vào trong `<script>`, `<style>`, `<template>`. `annotate()` chèn
//! `data-hp="id"` để trình sửa biết phần tử nào; `apply_op()` dùng cùng cách đánh số trên file gốc.

use crate::dom::{self, js_ws, Doc, Element, Kind};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub const VOID: &[&str] = &["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"];
/// Phần tử mà chữ do runtime điền: số đếm, chữ từ DECK, số trang.
pub const RUNTIME_ATTRS: &[&str] = &["data-count", "data-cfg", "data-page", "data-pages"];

/// Cây + danh sách phần tử đánh số.
pub struct Index {
    pub doc: Doc,
    /// id → chỉ số nút trong `doc.nodes`
    pub list: Vec<usize>,
}

impl Index {
    pub fn el(&self, id: usize) -> Option<&Element> {
        self.list.get(id).map(|&n| self.doc.element(n))
    }
    /// Nút cha (chỉ số trong doc.nodes) của phần tử id.
    pub fn parent_node(&self, id: usize) -> Option<usize> {
        self.list.get(id).and_then(|&n| self.doc.nodes[n].parent)
    }
    /// id của nút (nếu nút nằm trong danh sách).
    pub fn id_of_node(&self, node: usize) -> Option<usize> {
        self.list.iter().position(|&n| n == node)
    }
}

pub fn index(html: &str) -> Index {
    let doc = dom::parse(html);
    let mut list = Vec::new();
    fn walk(doc: &Doc, n: usize, list: &mut Vec<usize>) {
        for &c in &doc.nodes[n].children {
            let Some(e) = doc.el(c) else { continue };
            if e.has_loc {
                list.push(c);
            }
            if !["script", "style", "template"].contains(&e.tag.as_str()) {
                walk(doc, c, list);
            }
        }
    }
    if let Some(b) = doc.body {
        walk(&doc, b, &mut list);
    }
    Index { doc, list }
}

/// Lỗi thao tác sửa. `code = Some("STALE")` khi file đã đổi ở nơi khác.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EditError {
    pub error: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

impl EditError {
    pub fn new(m: impl Into<String>) -> Self {
        EditError { error: m.into(), code: None }
    }
    pub fn stale() -> Self {
        EditError { error: "Slide vừa được sửa ở nơi khác — đã tải lại bản mới nhất.".into(), code: Some("STALE".into()) }
    }
}
impl std::fmt::Display for EditError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.error)
    }
}
impl std::error::Error for EditError {}
impl From<std::io::Error> for EditError {
    fn from(e: std::io::Error) -> Self {
        EditError::new(e.to_string())
    }
}
impl From<deck::DeckError> for EditError {
    fn from(e: deck::DeckError) -> Self {
        EditError::new(e.to_string())
    }
}
pub type Result<T> = std::result::Result<T, EditError>;

// ───── dấu vân tay nội dung (dùng chung với trình sửa phía giao diện) ─────

/// FNV-1a 32 bit trên từng mã UTF-16 → base36 (giống `hash()` của editor.js).
pub fn hash(s: &str) -> String {
    let mut h: u32 = 0x811c9dc5;
    for u in s.encode_utf16() {
        h ^= u as u32;
        h = h.wrapping_mul(0x01000193);
    }
    base36(h as u64)
}

pub(crate) fn base36(mut n: u64) -> String {
    if n == 0 {
        return "0".into();
    }
    let mut d = Vec::new();
    while n > 0 {
        d.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(n % 36) as usize]);
        n /= 36;
    }
    d.reverse();
    String::from_utf8(d).unwrap()
}

/// `replace(/\s+/g, ' ').trim()` của JS.
pub fn norm(t: &str) -> String {
    let mut out = String::with_capacity(t.len());
    let mut sp = false;
    for c in t.chars() {
        if js_ws(c) {
            sp = true;
        } else {
            if sp && !out.is_empty() {
                out.push(' ');
            }
            sp = false;
            out.push(c);
        }
    }
    out
}

pub fn js_trim(s: &str) -> &str {
    s.trim_matches(js_ws)
}

fn runtime_text(e: &Element) -> bool {
    RUNTIME_ATTRS.iter().any(|a| e.attr(a).is_some())
}

/// Chữ nguồn của phần tử (bỏ icon `<i data-i>`, số đếm, chữ lấy từ DECK).
pub fn src_text(doc: &Doc, node: usize) -> String {
    let mut out = String::new();
    fn walk(doc: &Doc, n: usize, out: &mut String) {
        for &c in &doc.nodes[n].children {
            match &doc.nodes[c].kind {
                Kind::Text(t) => out.push_str(t),
                Kind::Element(e) => {
                    if ["script", "style", "template"].contains(&e.tag.as_str()) { continue }
                    if e.tag == "i" && e.attr("data-i").is_some() { continue }
                    if runtime_text(e) { continue }
                    walk(doc, c, out);
                }
                Kind::Document => {}
            }
        }
    }
    // nội dung <template> không phải con của nó trong DOM
    if !runtime_text(doc.element(node)) && doc.element(node).tag != "template" {
        walk(doc, node, &mut out);
    }
    norm(&out)
}

/// Thông tin nguồn của phần tử: [mã chữ, class gốc, style gốc].
pub fn src_info(doc: &Doc, node: usize) -> [String; 3] {
    let e = doc.element(node);
    [hash(&src_text(doc, node)), e.attr("class").unwrap_or("").to_string(), e.attr("style").unwrap_or("").to_string()]
}

fn name_end(html: &str, start: usize) -> usize {
    let mut i = start + 1;
    for c in html[i..].chars() {
        if js_ws(c) || c == '/' || c == '>' { break }
        i += c.len_utf8();
    }
    i
}

/// HTML để hiển thị trong trình sửa: thêm `data-hp`, phần đầu `extra_head` (CSS chế độ sửa) và
/// bản đồ nguồn `<script type="application/json" id="hp-src">{"v":…,"e":[[mã chữ, class, style]…]}</script>`.
pub fn annotate(html: &str, extra_head: &str) -> String {
    let ix = index(html);
    let mut ins: Vec<(usize, String)> = ix.list.iter().enumerate().map(|(i, &n)| (name_end(html, ix.doc.element(n).start), format!(" data-hp=\"{i}\""))).collect();
    let e: Vec<[String; 3]> = ix.list.iter().map(|&n| src_info(&ix.doc, n)).collect();
    let map = format!("{{\"v\":{},\"e\":{}}}", serde_json::to_string(&hash(html)).unwrap(), serde_json::to_string(&e).unwrap()).replace('<', "\\u003c");
    let at = ix.doc.head.and_then(|h| ix.doc.element(h).end_tag).map(|(s, _)| s).unwrap_or(0);
    ins.push((at, format!("{extra_head}<script type=\"application/json\" id=\"hp-src\">{map}</script>")));
    ins.sort_by_key(|x| std::cmp::Reverse(x.0));
    let mut out = html.to_string();
    for (at, s) in ins {
        out.insert_str(at, &s);
    }
    out
}

// ───── style="" ─────

pub fn parse_style(s: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut buf = String::new();
    let mut depth = 0i32;
    let mut q: Option<char> = None;
    let push = |d: &str, out: &mut Vec<(String, String)>| {
        if let Some(i) = d.find(':') {
            if i > 0 {
                out.push((js_trim(&d[..i]).to_string(), js_trim(&d[i + 1..]).to_string()));
            }
        }
    };
    for ch in s.chars() {
        if let Some(qq) = q {
            buf.push(ch);
            if ch == qq { q = None }
            continue;
        }
        if ch == '"' || ch == '\'' {
            q = Some(ch);
            buf.push(ch);
            continue;
        }
        if ch == '(' { depth += 1 }
        if ch == ')' { depth -= 1 }
        if ch == ';' && depth == 0 {
            push(&buf, &mut out);
            buf.clear();
            continue;
        }
        buf.push(ch);
    }
    push(&buf, &mut out);
    out
}

/// `String(v)` của JS cho giá trị JSON.
pub fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        Value::Number(n) => n.as_f64().map(js_num).unwrap_or_else(|| n.to_string()),
        other => other.to_string(),
    }
}

pub fn js_num(f: f64) -> String {
    if f.fract() == 0.0 && f.abs() < 1e21 { format!("{}", f as i64) } else { format!("{f}") }
}

/// Đặt/xoá thuộc tính CSS inline (giá trị null/"" → xoá).
pub fn merge_style(s: &str, set: &Map<String, Value>) -> String {
    let mut arr = parse_style(s);
    for (k, v) in set {
        let i = arr.iter().position(|(a, _)| a == k);
        let empty = v.is_null() || v.as_str() == Some("");
        if empty {
            if let Some(i) = i { arr.remove(i); }
        } else if let Some(i) = i {
            arr[i].1 = js_string(v);
        } else {
            arr.push((k.clone(), js_string(v)));
        }
    }
    arr.iter().map(|(k, v)| format!("{k}:{v}")).collect::<Vec<_>>().join(";")
}

// ───── thuộc tính ─────

pub fn esc(v: &str) -> String {
    v.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;")
}

fn back_ws(html: &str, mut s: usize, pred: impl Fn(char) -> bool) -> usize {
    while let Some(c) = html[..s].chars().next_back() {
        if !pred(c) { break }
        s -= c.len_utf8();
    }
    s
}

/// Đặt (value=Some) hoặc xoá (None) thuộc tính của phần tử, chỉ sửa đúng chỗ đó.
pub fn set_attr(html: &str, el: &Element, name: &str, value: Option<&str>) -> String {
    if let Some(al) = el.attr_loc(name) {
        return match value {
            None => {
                let s = back_ws(html, al.start, js_ws);
                format!("{}{}", &html[..s], &html[al.end..])
            }
            Some(v) => format!("{}{name}=\"{}\"{}", &html[..al.start], esc(v), &html[al.end..]),
        };
    }
    let Some(v) = value else { return html.to_string() };
    let at = name_end(html, el.start);
    format!("{} {name}=\"{}\"{}", &html[..at], esc(v), &html[at..])
}

/// Nguồn HTML (đúng như trong file) của phần tử id.
pub fn outer_of(html: &str, id: usize) -> Result<String> {
    let ix = index(html);
    let e = ix.el(id).ok_or_else(|| EditError::new(format!("Không tìm thấy phần tử #{id}")))?;
    Ok(html[e.start..e.end].to_string())
}

/// Vị trí bắt đầu → id (sau khi sửa).
pub fn id_at(html: &str, offset: usize) -> Option<usize> {
    let ix = index(html);
    ix.list.iter().position(|&n| ix.doc.element(n).start == offset)
}

/// Một thao tác sửa (JSON: `{"op":"style","id":3,"set":{"color":"red"}}`…).
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum Op {
    /// thay nội dung bên trong (giữ icon `<i data-i>` qua thẻ `<hp-icon></hp-icon>`);
    /// `expect` = mã chữ nguồn mong đợi (chữ do script tạo khi chạy thì từ chối)
    Text { id: usize, html: String, #[serde(default, skip_serializing_if = "Option::is_none")] expect: Option<String> },
    /// đặt/xoá thuộc tính CSS inline (giá trị null để xoá)
    Style { id: usize, #[serde(default)] set: Map<String, Value> },
    /// đặt/xoá thuộc tính (value null/thiếu để xoá)
    Attr { id: usize, name: String, #[serde(default)] value: Option<Value> },
    Class { id: usize, #[serde(default)] add: Vec<String>, #[serde(default)] remove: Vec<String> },
    Remove { id: usize },
    Duplicate { id: usize },
    /// chèn vào cuối phần tử id (thường là .stage)
    Insert { id: usize, html: String },
    /// thay toàn bộ file
    Source { html: String },
}

impl Op {
    pub fn is_structural(&self) -> bool {
        matches!(self, Op::Remove { .. } | Op::Duplicate { .. } | Op::Insert { .. })
    }
    pub fn id(&self) -> Option<usize> {
        match self {
            Op::Text { id, .. } | Op::Style { id, .. } | Op::Attr { id, .. } | Op::Class { id, .. } | Op::Remove { id } | Op::Duplicate { id } | Op::Insert { id, .. } => Some(*id),
            Op::Source { .. } => None,
        }
    }
}

/// Bỏ mọi `<hp-icon …> </hp-icon>`, thay lần lượt bằng icon gốc.
fn put_icons(s: &str, icons: &[String]) -> String {
    let lo = s.to_ascii_lowercase();
    let mut out = String::new();
    let (mut i, mut k) = (0, 0);
    while let Some(a) = lo[i..].find("<hp-icon").map(|a| i + a) {
        let Some(gt) = lo[a..].find('>').map(|g| a + g) else { break };
        let mut j = gt + 1;
        while let Some(c) = s[j..].chars().next().filter(|c| js_ws(*c)) { j += c.len_utf8() }
        if lo[j..].starts_with("</hp-icon>") {
            out.push_str(&s[i..a]);
            out.push_str(icons.get(k).map(String::as_str).unwrap_or(""));
            k += 1;
            i = j + 10;
        } else {
            out.push_str(&s[i..a + 1]);
            i = a + 1;
        }
    }
    out.push_str(&s[i..]);
    out
}

/// Bỏ ` data-shared="…"` đầu tiên trong thẻ mở.
fn strip_shared(tag: &str) -> String {
    let lo = tag.to_ascii_lowercase();
    let b = tag.as_bytes();
    let ws = |i: usize| tag[i..].chars().next().filter(|c| js_ws(*c)).map(char::len_utf8);
    let mut p = 0;
    while p < tag.len() {
        if ws(p).is_some() {
            let mut q = p;
            while let Some(n) = ws(q) { q += n }
            if lo[q..].starts_with("data-shared") {
                let mut r = q + 11;
                while let Some(n) = ws(r) { r += n }
                if b.get(r) == Some(&b'=') {
                    r += 1;
                    while let Some(n) = ws(r) { r += n }
                    let end = match b.get(r) {
                        Some(&qc) if qc == b'"' || qc == b'\'' => tag[r + 1..].find(qc as char).map(|k| r + 1 + k + 1),
                        Some(_) => {
                            let mut e = r;
                            while let Some(c) = tag[e..].chars().next().filter(|c| !js_ws(*c) && *c != '>') { e += c.len_utf8() }
                            (e > r).then_some(e)
                        }
                        None => None,
                    };
                    if let Some(end) = end {
                        return format!("{}{}", &tag[..p], &tag[end..]);
                    }
                }
            }
            p = q;
            continue;
        }
        p += tag[p..].chars().next().unwrap().len_utf8();
    }
    tag.to_string()
}

/// Áp một thao tác → (html mới, id phần tử nên chọn).
pub fn apply_op(html: &str, op: &Op) -> Result<(String, Option<usize>)> {
    if let Op::Source { html } = op {
        return Ok((html.clone(), None));
    }
    let id = op.id().unwrap();
    let ix = index(html);
    let Some(&node) = ix.list.get(id) else {
        return Err(EditError::new(format!("Không tìm thấy phần tử #{id} (slide đã đổi? hãy tải lại)")));
    };
    let el = ix.doc.element(node);
    let start = el.start;
    match op {
        Op::Text { html: new, expect, .. } => {
            let Some((ts, _)) = el.end_tag.filter(|_| !VOID.contains(&el.tag.as_str())) else {
                return Err(EditError::new("Phần tử này không chứa chữ"));
            };
            if let Some(x) = expect {
                if *x != hash(&src_text(&ix.doc, node)) {
                    return Err(EditError::new("Chữ của khối này do script của slide tạo ra khi chạy, không lưu thẳng vào file được."));
                }
            }
            let mut icons = Vec::new();
            fn walk(doc: &Doc, n: usize, html: &str, icons: &mut Vec<String>) {
                for &c in &doc.nodes[n].children {
                    let Some(e) = doc.el(c) else { continue };
                    if e.tag == "i" && e.attr("data-i").is_some() && e.has_loc {
                        icons.push(html[e.start..e.end].to_string());
                    } else if e.tag != "template" {
                        walk(doc, c, html, icons);
                    }
                }
            }
            if el.tag != "template" {
                walk(&ix.doc, node, html, &mut icons);
            }
            let inner = put_icons(new, &icons);
            Ok((format!("{}{}{}", &html[..el.start_tag_end], inner, &html[ts..]), Some(id)))
        }
        Op::Style { set, .. } => {
            let v = merge_style(el.attr("style").unwrap_or(""), set);
            Ok((set_attr(html, el, "style", (!v.is_empty()).then_some(v.as_str())), Some(id)))
        }
        Op::Attr { name, value, .. } => {
            let v = value.as_ref().filter(|v| !v.is_null()).map(js_string);
            Ok((set_attr(html, el, name, v.as_deref()), Some(id)))
        }
        Op::Class { add, remove, .. } => {
            let mut cls: Vec<String> = Vec::new();
            for c in el.attr("class").unwrap_or("").split(js_ws).filter(|c| !c.is_empty()) {
                if !cls.iter().any(|x| x == c) { cls.push(c.to_string()) }
            }
            for c in add {
                if !cls.contains(c) { cls.push(c.clone()) }
            }
            cls.retain(|c| !remove.contains(c));
            let v = cls.join(" ");
            Ok((set_attr(html, el, "class", (!cls.is_empty()).then_some(v.as_str())), Some(id)))
        }
        Op::Remove { .. } => {
            let (mut s, e) = (el.start, el.end);
            // bỏ luôn khoảng trắng/xuống dòng ngay trước để không để lại dòng trống
            let s2 = back_ws(html, s, |c| c == ' ' || c == '\t');
            if s2 > 0 && html.as_bytes()[s2 - 1] == b'\n' { s = s2 - 1 }
            Ok((format!("{}{}", &html[..s], &html[e..]), None))
        }
        Op::Duplicate { .. } => {
            let (s, e) = (el.start, el.end);
            let ls = back_ws(html, s, |c| c == ' ' || c == '\t');
            let indent = &html[ls..s];
            // bản sao của khối dùng chung là khối riêng của slide này
            let tag = strip_shared(&html[s..el.start_tag_end]);
            let copy = format!("\n{indent}{tag}{}", &html[el.start_tag_end..e]);
            let out = format!("{}{}{}", &html[..e], copy, &html[e..]);
            let sel = id_at(&out, e + 1 + indent.len());
            Ok((out, sel))
        }
        Op::Insert { html: frag, .. } => {
            let Some((at, _)) = el.end_tag else { return Err(EditError::new("Không chèn được vào phần tử này")) };
            let r0 = el.start_tag_end;
            let ls = back_ws(html, start, |c| c == ' ' || c == '\t');
            let indent = format!("{}  ", &html[ls..start]);
            let chunk = format!("\n{indent}{}", js_trim(frag));
            // nếu trước thẻ đóng đã có xuống dòng + thụt lề thì chèn trước phần thụt lề đó
            let mut a = at;
            while a > r0 && matches!(html.as_bytes()[a - 1], b' ' | b'\t') { a -= 1 }
            if a > 0 && html.as_bytes()[a - 1] == b'\n' { a -= 1 } else { a = at }
            let out = format!("{}{}{}", &html[..a], chunk, &html[a..]);
            let sel = id_at(&out, a + 1 + indent.len());
            Ok((out, sel))
        }
        Op::Source { .. } => unreachable!(),
    }
}
