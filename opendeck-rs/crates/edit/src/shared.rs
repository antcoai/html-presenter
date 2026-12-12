//! Khối dùng chung giữa các slide (header, footer, logo…): `<div data-shared="chan-trang">…</div>`.
//! Chuyển từ src/lib/shared.js.
//!
//! Mỗi slide vẫn giữ bản HTML đầy đủ của khối. Khi một bản đổi, các bản ở slide khác GIỐNG HỆT
//! bản cũ được thay bằng bản mới; bản đã bị sửa riêng thì để nguyên và báo lại.

use crate::htmledit::{hash, index, src_text, EditError, Index, Result};
use indexmap_lite::OrderedMap;
use serde::Serialize;
use unicode_normalization::UnicodeNormalization;

/// Map giữ thứ tự chèn (như Map của JS).
pub(crate) mod indexmap_lite {
    #[derive(Debug, Clone)]
    pub struct OrderedMap<V>(pub Vec<(String, V)>);
    impl<V> Default for OrderedMap<V> {
        fn default() -> Self {
            OrderedMap(Vec::new())
        }
    }
    impl<V> OrderedMap<V> {
        pub fn get(&self, k: &str) -> Option<&V> {
            self.0.iter().find(|(a, _)| a == k).map(|(_, v)| v)
        }
        pub fn get_mut(&mut self, k: &str) -> Option<&mut V> {
            self.0.iter_mut().find(|(a, _)| a == k).map(|(_, v)| v)
        }
        pub fn has(&self, k: &str) -> bool {
            self.get(k).is_some()
        }
        pub fn insert(&mut self, k: String, v: V) {
            match self.get_mut(&k) {
                Some(x) => *x = v,
                None => self.0.push((k, v)),
            }
        }
        pub fn keys(&self) -> impl Iterator<Item = &String> {
            self.0.iter().map(|(k, _)| k)
        }
        pub fn iter(&self) -> impl Iterator<Item = (&String, &V)> {
            self.0.iter().map(|(k, v)| (k, v))
        }
    }
}

/// Dấu vân tay của khối: bỏ khác biệt khoảng trắng/thụt lề.
pub fn sig(text: &str) -> String {
    // replace(/>\s+</g, '><')
    let mut a = String::with_capacity(text.len());
    let cs: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < cs.len() {
        a.push(cs[i]);
        if cs[i] == '>' {
            let mut j = i + 1;
            while j < cs.len() && crate::dom::js_ws(cs[j]) { j += 1 }
            if j > i + 1 && j < cs.len() && cs[j] == '<' {
                i = j;
                continue;
            }
        }
        i += 1;
    }
    hash(&crate::htmledit::norm(&a))
}

/// Một khối trong một slide.
#[derive(Debug, Clone)]
pub struct Block {
    /// id phần tử (cách đánh số của htmledit)
    pub id: usize,
    pub start: usize,
    pub end: usize,
    pub text: String,
    pub sig: String,
}

fn has_class(ix: &Index, n: usize, c: &str) -> bool {
    ix.doc.element(n).attr("class").unwrap_or("").split(crate::dom::js_ws).any(|x| x == c)
}

/// Khung slide: `.stage`, không có thì phần tử đầu tiên trong `<body>` (chỉ số nút trong doc).
pub fn stage_of(ix: &Index) -> Option<usize> {
    ix.list.iter().copied().find(|&n| has_class(ix, n, "stage")).or_else(|| ix.list.first().copied())
}

/// key → khối (bản đầu tiên nếu một slide có nhiều bản cùng tên).
pub fn blocks(html: &str) -> OrderedMap<Block> {
    let ix = index(html);
    let mut out = OrderedMap::default();
    for (id, &n) in ix.list.iter().enumerate() {
        let e = ix.doc.element(n);
        let Some(k) = e.attr("data-shared").filter(|k| !k.is_empty()) else { continue };
        if out.has(k) { continue }
        let text = html[e.start..e.end].to_string();
        let s = sig(&text);
        out.insert(k.to_string(), Block { id, start: e.start, end: e.end, text, sig: s });
    }
    out
}

pub fn replace_block(html: &str, b: &Block, text: &str) -> String {
    format!("{}{}{}", &html[..b.start], text, &html[b.end..])
}

/// Xoá khối (và khoảng trắng đầu dòng + xuống dòng ngay trước, như thao tác remove).
pub fn remove_block(html: &str, b: &Block) -> String {
    let by = html.as_bytes();
    let mut s = b.start;
    let mut s2 = s;
    while s2 > 0 && matches!(by[s2 - 1], b' ' | b'\t') { s2 -= 1 }
    if s2 > 0 && by[s2 - 1] == b'\n' { s = s2 - 1 }
    format!("{}{}", &html[..s], &html[b.end..])
}

/// Chèn khối vào cuối khung slide, thụt lề như các con khác.
pub fn append_to_stage(html: &str, text: &str) -> Result<String> {
    let ix = index(html);
    let st = stage_of(&ix).map(|n| ix.doc.element(n));
    let Some((st, (close, _))) = st.and_then(|e| e.end_tag.map(|t| (e, t))) else {
        return Err(EditError::new("Slide không có khung .stage để chèn khối chung"));
    };
    let by = html.as_bytes();
    let mut ls = st.start;
    while ls > 0 && matches!(by[ls - 1], b' ' | b'\t') { ls -= 1 }
    let indent = format!("{}  ", &html[ls..st.start]);
    let mut a = close;
    while a > 0 && matches!(by[a - 1], b' ' | b'\t') { a -= 1 }
    if a > 0 && by[a - 1] == b'\n' {
        return Ok(format!("{}\n{indent}{text}{}", &html[..a - 1], &html[a - 1..]));
    }
    Ok(format!("{}\n{indent}{text}\n{}", &html[..close], &html[close..]))
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FileHtml {
    pub file: String,
    pub html: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Skipped {
    pub file: String,
    pub key: String,
}

/// Sau khi một slide đổi từ `before` thành `after`: với mỗi khối chung bị đổi, tính bản mới cho
/// slide khác → (thay đổi, bỏ qua vì đã bị sửa riêng).
pub fn propagate(before: &str, after: &str, others: &[FileHtml]) -> (Vec<FileHtml>, Vec<Skipped>) {
    let bo = blocks(before);
    let ba = blocks(after);
    let mut cur: Vec<(String, String)> = others.iter().map(|o| (o.file.clone(), o.html.clone())).collect();
    let mut skipped = Vec::new();
    let mut dirty: Vec<String> = Vec::new();
    for (k, nb) in ba.iter() {
        let Some(ob) = bo.get(k) else { continue };
        if ob.sig == nb.sig { continue }
        for (f, h) in cur.iter_mut() {
            let bs = blocks(h);
            let Some(b) = bs.get(k) else { continue };
            if b.sig == nb.sig { continue }
            if b.sig != ob.sig {
                skipped.push(Skipped { file: f.clone(), key: k.clone() });
                continue;
            }
            *h = replace_block(h, b, &nb.text);
            if !dirty.contains(f) { dirty.push(f.clone()) }
        }
    }
    let changes = dirty.iter().map(|f| FileHtml { file: f.clone(), html: cur.iter().find(|(x, _)| x == f).unwrap().1.clone() }).collect();
    (changes, skipped)
}

/// Bỏ dấu tiếng Việt: NFD rồi bỏ dấu kết hợp U+0300–U+036F.
pub(crate) fn strip_marks(s: &str) -> String {
    s.nfd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect()
}

/// Tên khối chưa dùng: base, base-2, …
pub fn free_key(base: Option<&str>, used: &[String]) -> String {
    let b = strip_marks(base.filter(|b| !b.is_empty()).unwrap_or("khoi-chung")).replace(['đ', 'Đ'], "d").to_lowercase();
    let mut slug = String::new();
    let mut dash = false;
    for c in b.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if dash && !slug.is_empty() { slug.push('-') }
            dash = false;
            slug.push(c);
        } else {
            dash = true;
        }
    }
    let base = if slug.is_empty() { "khoi-chung".to_string() } else { slug };
    let mut k = base.clone();
    let mut n = 1;
    while used.contains(&k) {
        n += 1;
        k = format!("{base}-{n}");
    }
    k
}

/// Con trực tiếp của khung slide (trừ ghi chú/script/style).
#[derive(Debug, Clone)]
pub struct StageChild {
    /// id phần tử
    pub id: usize,
    pub text: String,
    pub sig: String,
    pub shared: bool,
    pub label: String,
}

pub fn stage_children(html: &str) -> Vec<StageChild> {
    let ix = index(html);
    let Some(st) = stage_of(&ix) else { return vec![] };
    ix.doc.nodes[st]
        .children
        .iter()
        .filter_map(|&c| {
            let e = ix.doc.el(c)?;
            if !e.has_loc || ["script", "style", "template", "aside"].contains(&e.tag.as_str()) { return None }
            let text = html[e.start..e.end].to_string();
            Some(StageChild { id: ix.id_of_node(c)?, sig: sig(&text), text, shared: e.attr("data-shared").is_some(), label: label(&ix, c) })
        })
        .collect()
}

/// Mô tả ngắn của khối để hiện cho người dùng.
pub fn label(ix: &Index, node: usize) -> String {
    let t = src_text(&ix.doc, node);
    if !t.is_empty() {
        let units: Vec<u16> = t.encode_utf16().collect();
        return if units.len() > 48 { format!("{}…", String::from_utf16_lossy(&units[..47])) } else { t };
    }
    let e = ix.doc.element(node);
    let c: Vec<&str> = e.attr("class").unwrap_or("").split(crate::dom::js_ws).filter(|x| !x.is_empty()).collect();
    format!("<{}{}>", e.tag, if c.is_empty() { String::new() } else { format!(".{}", c.join(".")) })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keys_and_sig() {
        assert_eq!(free_key(Some("Đầu trang"), &[]), "dau-trang");
        assert_eq!(free_key(Some("Đầu trang"), &["dau-trang".into()]), "dau-trang-2");
        assert_eq!(free_key(Some("!!"), &[]), "khoi-chung");
        assert_eq!(sig("<div>\n  <b>x</b>\n</div>"), sig("<div><b>x</b></div>"));
    }
}
