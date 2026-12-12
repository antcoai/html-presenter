//! Bộ phân tích HTML nhỏ, giữ vị trí nguồn (byte) của từng phần tử — thay cho parse5
//! `sourceCodeLocationInfo` trong bản Electron.
//!
//! Theo chuẩn HTML ở những chỗ ảnh hưởng tới cây phần tử của slide: thẻ rỗng (void), chữ thô
//! (script/style/textarea/title…), tự đóng `<p>`/`<li>`/`<dd>`/`<option>`/ô bảng, phạm vi
//! (scope) khi gặp thẻ đóng, `<head>`/`<body>` ngầm, SVG/MathML (thẻ `/>` tự đóng, thoát ra
//! HTML). Bỏ qua: thuật toán "adoption agency" cho thẻ định dạng lồng sai, foster-parenting
//! trong bảng, chế độ quirks.
//!
//! Vị trí giống parse5: phần tử đóng bằng đúng thẻ đóng của nó có `end_tag`, `end` = cuối thẻ
//! đóng; phần tử bị đóng ngầm có `end` = đầu token làm nó đóng (hết file: độ dài file);
//! thẻ rỗng / tự đóng: `end` = cuối thẻ mở. Phần tử ngầm (html/head/body/tbody… không có trong
//! nguồn) có `has_loc = false`.

use crate::entities::NAMED_ENTITIES;
use std::collections::HashMap;
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ns {
    Html,
    Svg,
    Math,
}

#[derive(Debug, Clone)]
pub struct Attr {
    pub name: String,
    pub value: String,
    /// vị trí trong nguồn: từ đầu tên tới hết giá trị (kể cả dấu nháy)
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Clone)]
pub struct Element {
    pub tag: String,
    pub ns: Ns,
    pub attrs: Vec<Attr>,
    pub has_loc: bool,
    /// đầu thẻ mở
    pub start: usize,
    /// ngay sau `>` của thẻ mở
    pub start_tag_end: usize,
    /// ngay sau phần tử
    pub end: usize,
    pub end_tag: Option<(usize, usize)>,
}

impl Element {
    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs.iter().find(|a| a.name == name).map(|a| a.value.as_str())
    }
    pub fn attr_loc(&self, name: &str) -> Option<&Attr> {
        self.attrs.iter().find(|a| a.name == name)
    }
    pub fn has_class(&self, c: &str) -> bool {
        self.attr("class").is_some_and(|v| v.split(js_ws).any(|x| x == c))
    }
}

#[derive(Debug, Clone)]
pub enum Kind {
    Document,
    Element(Element),
    Text(String),
}

#[derive(Debug, Clone)]
pub struct Node {
    pub kind: Kind,
    pub parent: Option<usize>,
    pub children: Vec<usize>,
}

#[derive(Debug, Clone)]
pub struct Doc {
    pub nodes: Vec<Node>,
    pub html: Option<usize>,
    pub head: Option<usize>,
    pub body: Option<usize>,
}

impl Doc {
    pub fn el(&self, id: usize) -> Option<&Element> {
        match &self.nodes[id].kind {
            Kind::Element(e) => Some(e),
            _ => None,
        }
    }
    pub fn element(&self, id: usize) -> &Element {
        self.el(id).expect("không phải phần tử")
    }
}

/// Khoảng trắng theo `\s` của JavaScript.
pub fn js_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

fn html_ws(b: u8) -> bool {
    matches!(b, b'\t' | b'\n' | 0x0c | b'\r' | b' ')
}

// ───────────────────────── thực thể ─────────────────────────

fn entities() -> &'static HashMap<&'static str, (u32, u32)> {
    static M: OnceLock<HashMap<&'static str, (u32, u32)>> = OnceLock::new();
    M.get_or_init(|| NAMED_ENTITIES.iter().map(|(k, a, b)| (&k[1..], (*a, *b))).collect())
}

const C1: [u32; 32] = [
    0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8D, 0x017D, 0x8F, 0x90, 0x2018, 0x2019, 0x201C,
    0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178,
];

/// Giải mã tham chiếu ký tự (&amp; &#38; &#x26; …) như trình duyệt.
pub fn decode(s: &str, in_attr: bool) -> String {
    if !s.contains('&') && !s.contains('\r') && !s.contains('\0') {
        return s.to_string();
    }
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'\r' => {
                out.push('\n');
                i += if b.get(i + 1) == Some(&b'\n') { 2 } else { 1 };
            }
            b'&' => {
                let (n, rep) = char_ref(s, i + 1, in_attr);
                match rep {
                    Some(r) => {
                        out.push_str(&r);
                        i += 1 + n;
                    }
                    None => {
                        out.push('&');
                        i += 1;
                    }
                }
            }
            b'\0' if !in_attr => i += 1,
            _ => {
                let c = s[i..].chars().next().unwrap();
                out.push(c);
                i += c.len_utf8();
            }
        }
    }
    out
}

fn char_ref(s: &str, at: usize, in_attr: bool) -> (usize, Option<String>) {
    let b = s.as_bytes();
    if b.get(at) == Some(&b'#') {
        let mut j = at + 1;
        let hex = matches!(b.get(j), Some(b'x' | b'X'));
        if hex { j += 1 }
        let ds = j;
        while j < b.len() && (if hex { b[j].is_ascii_hexdigit() } else { b[j].is_ascii_digit() }) { j += 1 }
        if j == ds { return (0, None) }
        let digits = &s[ds..j];
        let v = u32::from_str_radix(&digits[digits.len().saturating_sub(8)..], if hex { 16 } else { 10 }).unwrap_or(u32::MAX);
        let v = if digits.trim_start_matches('0').len() > 8 { u32::MAX } else { v };
        if b.get(j) == Some(&b';') { j += 1 }
        let c = match v {
            0 => '\u{fffd}',
            0x80..=0x9f => char::from_u32(C1[(v - 0x80) as usize]).unwrap(),
            _ => char::from_u32(v).unwrap_or('\u{fffd}'),
        };
        return (j - at, Some(c.to_string()));
    }
    let mut j = at;
    while j < b.len() && j - at < 40 && b[j].is_ascii_alphanumeric() { j += 1 }
    if j == at { return (0, None) }
    let run = &s[at..j];
    let m = entities();
    let to = |&(a, c): &(u32, u32)| {
        let mut o = String::new();
        o.extend(char::from_u32(a));
        if c != 0 { o.extend(char::from_u32(c)) }
        o
    };
    if b.get(j) == Some(&b';') {
        if let Some(v) = m.get(format!("{run};").as_str()) {
            return (run.len() + 1, Some(to(v)));
        }
    }
    for k in (1..=run.len()).rev() {
        if let Some(v) = m.get(&run[..k]) {
            // thực thể cũ không có ';' trong thuộc tính, theo sau là chữ/số/= thì giữ nguyên
            if in_attr && b.get(at + k).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'=') {
                return (0, None);
            }
            return (k, Some(to(v)));
        }
    }
    (0, None)
}

// ───────────────────────── tách token ─────────────────────────

#[derive(Debug, Clone)]
enum Tok {
    Start { name: String, attrs: Vec<Attr>, self_closing: bool, s: usize, e: usize },
    End { name: String, s: usize, e: usize },
    Text { text: String, s: usize },
    Eof { at: usize },
}

#[derive(Clone, Copy, PartialEq)]
enum Raw {
    Rcdata,
    Rawtext,
    Plaintext,
}

struct Tokenizer<'a> {
    src: &'a str,
    b: &'a [u8],
    i: usize,
    raw: Option<(Raw, String)>,
    /// trong nội dung SVG/MathML: cho phép <![CDATA[…]]>
    foreign: bool,
}

impl<'a> Tokenizer<'a> {
    fn new(src: &'a str) -> Self {
        Tokenizer { src, b: src.as_bytes(), i: 0, raw: None, foreign: false }
    }

    fn next(&mut self) -> Tok {
        if let Some((kind, name)) = self.raw.take() {
            let s = self.i;
            let end = if kind == Raw::Plaintext { self.b.len() } else { self.find_end_tag(&name) };
            self.i = end;
            if end > s {
                let raw = &self.src[s..end];
                let text = if kind == Raw::Rcdata { decode(raw, false) } else { raw.replace("\r\n", "\n").replace('\r', "\n") };
                return Tok::Text { text, s };
            }
        }
        loop {
            if self.i >= self.b.len() {
                return Tok::Eof { at: self.b.len() };
            }
            let s = self.i;
            if self.b[s] == b'<' {
                if let Some(t) = self.markup() {
                    return t;
                }
                if self.i != s {
                    continue; // chú thích / doctype: bỏ qua
                }
            }
            // chữ tới dấu '<' kế tiếp mở đầu thẻ
            let mut j = s + 1;
            while j < self.b.len() {
                if self.b[j] == b'<' && self.starts_markup(j) { break }
                j += 1;
            }
            self.i = j;
            return Tok::Text { text: decode(&self.src[s..j], false), s };
        }
    }

    fn starts_markup(&self, j: usize) -> bool {
        match self.b.get(j + 1) {
            Some(c) if c.is_ascii_alphabetic() => true,
            Some(b'/') | Some(b'!') | Some(b'?') => true,
            _ => false,
        }
    }

    /// Vị trí của `</name` (không phân biệt hoa thường) kết thúc chữ thô, hoặc cuối file.
    fn find_end_tag(&self, name: &str) -> usize {
        let mut j = self.i;
        while j < self.b.len() {
            if self.b[j] == b'<' && self.b.get(j + 1) == Some(&b'/') {
                let n = j + 2;
                if self.b.len() >= n + name.len() && self.src.as_bytes()[n..n + name.len()].eq_ignore_ascii_case(name.as_bytes()) {
                    let after = self.b.get(n + name.len());
                    if matches!(after, None | Some(b'/') | Some(b'>')) || after.is_some_and(|c| html_ws(*c)) {
                        return j;
                    }
                }
            }
            j += 1;
        }
        self.b.len()
    }

    /// Ở '<': thẻ → Some; chú thích/doctype → None và đã tiến; chữ thường → None, không tiến.
    fn markup(&mut self) -> Option<Tok> {
        let s = self.i;
        let b = self.b;
        match b.get(s + 1) {
            Some(c) if c.is_ascii_alphabetic() => self.tag(s, false),
            Some(b'/') => match b.get(s + 2) {
                Some(c) if c.is_ascii_alphabetic() => self.tag(s, true),
                Some(b'>') => {
                    self.i = s + 3;
                    None
                }
                None => None,
                _ => {
                    self.bogus(s + 2);
                    None
                }
            },
            Some(b'!') => {
                let r = &self.src[s + 2..];
                if r.starts_with("--") {
                    let c = s + 4;
                    let rest = &self.src[c..];
                    self.i = if rest.starts_with('>') {
                        c + 1
                    } else if rest.starts_with("->") {
                        c + 2
                    } else {
                        let a = rest.find("-->").map(|k| c + k + 3);
                        let bb = rest.find("--!>").map(|k| c + k + 4);
                        match (a, bb) {
                            (Some(x), Some(y)) => x.min(y),
                            (Some(x), None) | (None, Some(x)) => x,
                            _ => b.len(),
                        }
                    };
                    None
                } else if self.foreign && r.starts_with("[CDATA[") {
                    let c = s + 9;
                    let e = self.src[c..].find("]]>").map(|k| c + k).unwrap_or(b.len());
                    self.i = (e + 3).min(b.len());
                    Some(Tok::Text { text: self.src[c..e].to_string(), s })
                } else {
                    self.bogus(s + 2);
                    None
                }
            }
            Some(b'?') => {
                self.bogus(s + 1);
                None
            }
            _ => None,
        }
    }

    fn bogus(&mut self, from: usize) {
        self.i = self.src[from..].find('>').map(|k| from + k + 1).unwrap_or(self.b.len());
    }

    fn tag(&mut self, s: usize, end: bool) -> Option<Tok> {
        let b = self.b;
        let mut i = s + if end { 2 } else { 1 };
        let ns = i;
        while i < b.len() && !html_ws(b[i]) && b[i] != b'/' && b[i] != b'>' { i += 1 }
        let name = self.src[ns..i].to_ascii_lowercase().replace('\0', "\u{fffd}");
        let mut attrs: Vec<Attr> = Vec::new();
        let mut self_closing = false;
        loop {
            while i < b.len() && html_ws(b[i]) { i += 1 }
            if i >= b.len() {
                // hết file giữa thẻ: bỏ thẻ
                self.i = b.len();
                return Some(Tok::Eof { at: b.len() });
            }
            match b[i] {
                b'>' => {
                    i += 1;
                    break;
                }
                b'/' => {
                    if b.get(i + 1) == Some(&b'>') {
                        self_closing = true;
                        i += 2;
                        break;
                    }
                    i += 1;
                    continue;
                }
                _ => {}
            }
            let as_ = i;
            i += 1; // ký tự đầu luôn thuộc tên (kể cả '=')
            while i < b.len() && !html_ws(b[i]) && b[i] != b'/' && b[i] != b'>' && b[i] != b'=' { i += 1 }
            let an = self.src[as_..i].to_ascii_lowercase();
            let mut ae = i;
            let mut j = i;
            while j < b.len() && html_ws(b[j]) { j += 1 }
            let mut value = String::new();
            if b.get(j) == Some(&b'=') {
                j += 1;
                while j < b.len() && html_ws(b[j]) { j += 1 }
                match b.get(j) {
                    Some(&q) if q == b'"' || q == b'\'' => {
                        let Some(k) = self.src[j + 1..].find(q as char) else {
                            self.i = b.len();
                            return Some(Tok::Eof { at: b.len() });
                        };
                        value = decode(&self.src[j + 1..j + 1 + k], true);
                        i = j + 1 + k + 1;
                        ae = i;
                    }
                    Some(b'>') => {
                        i = j;
                        ae = j;
                    }
                    Some(_) => {
                        let vs = j;
                        while j < b.len() && !html_ws(b[j]) && b[j] != b'>' { j += 1 }
                        value = decode(&self.src[vs..j], true);
                        i = j;
                        ae = j;
                    }
                    None => {
                        self.i = b.len();
                        return Some(Tok::Eof { at: b.len() });
                    }
                }
            }
            if !attrs.iter().any(|a| a.name == an) {
                attrs.push(Attr { name: an, value, start: as_, end: ae });
            }
        }
        self.i = i;
        Some(if end { Tok::End { name, s, e: i } } else { Tok::Start { name, attrs, self_closing, s, e: i } })
    }
}

// ───────────────────────── dựng cây ─────────────────────────

#[derive(Clone, Copy, PartialEq, Debug)]
enum Mode {
    BeforeHtml,
    BeforeHead,
    InHead,
    AfterHead,
    InBody,
}

const VOID: &[&str] = &["area", "base", "basefont", "bgsound", "br", "col", "embed", "frame", "hr", "img", "input", "keygen", "link", "meta", "param", "source", "track", "wbr"];
const IMPLIED: &[&str] = &["dd", "dt", "li", "optgroup", "option", "p", "rb", "rp", "rt", "rtc"];
const CLOSES_P: &[&str] = &[
    "address", "article", "aside", "blockquote", "center", "details", "dialog", "dir", "div", "dl", "fieldset", "figcaption", "figure", "footer", "header", "hgroup", "main", "menu", "nav", "ol", "p", "search", "section", "summary", "ul",
];
const TABLE_TAGS: &[&str] = &["caption", "col", "colgroup", "tbody", "td", "tfoot", "th", "thead", "tr"];
const HEADINGS: &[&str] = &["h1", "h2", "h3", "h4", "h5", "h6"];
const SPECIAL: &[&str] = &[
    "address", "applet", "area", "article", "aside", "base", "basefont", "bgsound", "blockquote", "body", "br", "button", "caption", "center", "col", "colgroup", "dd", "details", "dir", "div", "dl", "dt", "embed", "fieldset", "figcaption", "figure", "footer", "form", "frame", "frameset", "h1", "h2", "h3", "h4", "h5", "h6", "head", "header", "hgroup", "hr", "html", "iframe", "img", "input", "keygen", "li", "link", "listing", "main", "marquee", "menu", "meta", "nav", "noembed", "noframes", "noscript", "object", "ol", "p", "param", "plaintext", "pre", "script", "search", "section", "select", "source", "style", "summary", "table", "tbody", "td", "template", "textarea", "tfoot", "th", "thead", "title", "tr", "track", "ul", "wbr", "xmp",
];
const HEADISH: &[&str] = &["base", "basefont", "bgsound", "link", "meta", "noframes", "script", "style", "template", "title"];
const BREAKOUT: &[&str] = &[
    "b", "big", "blockquote", "body", "br", "center", "code", "dd", "div", "dl", "dt", "em", "embed", "h1", "h2", "h3", "h4", "h5", "h6", "head", "hr", "i", "img", "li", "listing", "menu", "meta", "nobr", "ol", "p", "pre", "ruby", "s", "small", "span", "strong", "strike", "sub", "sup", "table", "tt", "u", "ul", "var",
];
const SVG_NAMES: &[(&str, &str)] = &[
    ("altglyph", "altGlyph"), ("altglyphdef", "altGlyphDef"), ("altglyphitem", "altGlyphItem"), ("animatecolor", "animateColor"), ("animatemotion", "animateMotion"), ("animatetransform", "animateTransform"), ("clippath", "clipPath"), ("feblend", "feBlend"), ("fecolormatrix", "feColorMatrix"), ("fecomponenttransfer", "feComponentTransfer"), ("fecomposite", "feComposite"), ("feconvolvematrix", "feConvolveMatrix"), ("fediffuselighting", "feDiffuseLighting"), ("fedisplacementmap", "feDisplacementMap"), ("fedistantlight", "feDistantLight"), ("fedropshadow", "feDropShadow"), ("feflood", "feFlood"), ("fefunca", "feFuncA"), ("fefuncb", "feFuncB"), ("fefuncg", "feFuncG"), ("fefuncr", "feFuncR"), ("fegaussianblur", "feGaussianBlur"), ("feimage", "feImage"), ("femerge", "feMerge"), ("femergenode", "feMergeNode"), ("femorphology", "feMorphology"), ("feoffset", "feOffset"), ("fepointlight", "fePointLight"), ("fespecularlighting", "feSpecularLighting"), ("fespotlight", "feSpotLight"), ("fetile", "feTile"), ("feturbulence", "feTurbulence"), ("foreignobject", "foreignObject"), ("glyphref", "glyphRef"), ("lineargradient", "linearGradient"), ("radialgradient", "radialGradient"), ("textpath", "textPath"),
];

#[derive(Clone, Copy, PartialEq)]
enum Ctx {
    Body,
    Table,
    TBody,
    Row,
    Cell,
    Caption,
}

struct Builder<'a> {
    tk: Tokenizer<'a>,
    doc: Doc,
    stack: Vec<usize>,
    mode: Mode,
    /// token đang xử lý (để đặt vị trí kết thúc khi phần tử bị đóng)
    cur: Tok,
    /// đang trong phần tử chữ thô (script/style/title…): thẻ đóng kế tiếp đóng nó
    text_mode: bool,
    /// đang chèn nội dung lạc vào bảng: đặt trước bảng (foster parenting)
    foster: bool,
}

pub fn parse(src: &str) -> Doc {
    let mut b = Builder {
        tk: Tokenizer::new(src),
        doc: Doc { nodes: vec![Node { kind: Kind::Document, parent: None, children: vec![] }], html: None, head: None, body: None },
        stack: vec![],
        mode: Mode::BeforeHtml,
        cur: Tok::Eof { at: 0 },
        text_mode: false,
        foster: false,
    };
    loop {
        b.tk.foreign = b.stack.last().is_some_and(|&n| b.doc.element(n).ns != Ns::Html);
        let t = b.tk.next();
        b.cur = t.clone();
        let eof = matches!(t, Tok::Eof { .. });
        b.process(t);
        if eof { break }
    }
    b.doc
}

fn is_ws_text(t: &str) -> bool {
    t.bytes().all(html_ws)
}

impl Builder<'_> {
    fn e(&self, n: usize) -> &Element {
        self.doc.element(n)
    }
    fn top(&self) -> Option<usize> {
        self.stack.last().copied()
    }
    fn top_is(&self, tags: &[&str]) -> bool {
        self.top().is_some_and(|n| {
            let e = self.e(n);
            e.ns == Ns::Html && tags.contains(&e.tag.as_str())
        })
    }

    fn new_node(&mut self, kind: Kind, (parent, at): (usize, Option<usize>)) -> usize {
        let id = self.doc.nodes.len();
        self.doc.nodes.push(Node { kind, parent: Some(parent), children: vec![] });
        match at {
            Some(i) => self.doc.nodes[parent].children.insert(i, id),
            None => self.doc.nodes[parent].children.push(id),
        }
        id
    }
    /// Chỗ chèn: cuối nút hiện tại, hoặc ngay trước bảng khi nội dung lạc vào bảng.
    fn insert_point(&self) -> (usize, Option<usize>) {
        if self.foster && self.top_is(&["table", "tbody", "thead", "tfoot", "tr"]) {
            if let Some(k) = self.stack.iter().rposition(|&n| self.e(n).ns == Ns::Html && self.e(n).tag == "table") {
                let t = self.stack[k];
                if let Some(p) = self.doc.nodes[t].parent {
                    let i = self.doc.nodes[p].children.iter().position(|&c| c == t);
                    return (p, i);
                }
                return (self.stack[k.saturating_sub(1)], None);
            }
        }
        (self.top().unwrap_or(0), None)
    }
    fn make(&mut self, name: &str, ns: Ns, attrs: Vec<Attr>, loc: Option<(usize, usize)>) -> usize {
        let (s, e) = loc.unwrap_or((0, 0));
        let el = Element { tag: name.to_string(), ns, attrs, has_loc: loc.is_some(), start: s, start_tag_end: e, end: e, end_tag: None };
        let at = self.insert_point();
        self.new_node(Kind::Element(el), at)
    }
    /// Chèn phần tử từ token thẻ mở và đẩy vào ngăn xếp.
    fn insert(&mut self, name: &str, ns: Ns, attrs: Vec<Attr>, s: usize, e: usize) -> usize {
        let id = self.make(name, ns, attrs, Some((s, e)));
        self.stack.push(id);
        id
    }
    fn insert_implied(&mut self, name: &str) -> usize {
        let id = self.make(name, Ns::Html, vec![], None);
        self.stack.push(id);
        id
    }
    fn text(&mut self, t: &str) {
        if t.is_empty() { return }
        let keep = self.foster;
        self.foster = keep && !is_ws_text(t);
        let (p, at) = self.insert_point();
        self.foster = keep;
        let prev = match at {
            Some(i) => i.checked_sub(1).map(|j| self.doc.nodes[p].children[j]),
            None => self.doc.nodes[p].children.last().copied(),
        };
        if let Some(last) = prev {
            if let Kind::Text(x) = &mut self.doc.nodes[last].kind {
                x.push_str(t);
                return;
            }
        }
        self.new_node(Kind::Text(t.to_string()), (p, at));
    }

    /// Lấy phần tử trên cùng ra, đặt vị trí kết thúc theo token hiện tại (như parse5).
    fn pop(&mut self) -> Option<usize> {
        let n = self.stack.pop()?;
        let (end_tag, end) = match &self.cur {
            Tok::End { name, s, e } if *name == self.e(n).tag => (Some((*s, *e)), *e),
            Tok::End { s, .. } | Tok::Start { s, .. } | Tok::Text { s, .. } => (None, *s),
            Tok::Eof { at } => (None, *at),
        };
        if let Kind::Element(el) = &mut self.doc.nodes[n].kind {
            if el.has_loc {
                el.end = end;
                el.end_tag = end_tag;
            }
        }
        Some(n)
    }
    fn pop_until(&mut self, tags: &[&str]) {
        while let Some(n) = self.pop() {
            let e = self.e(n);
            if e.ns == Ns::Html && tags.contains(&e.tag.as_str()) { break }
        }
    }
    fn implied_end(&mut self, except: &[&str]) {
        while let Some(n) = self.top() {
            let e = self.e(n);
            if e.ns == Ns::Html && IMPLIED.contains(&e.tag.as_str()) && !except.contains(&e.tag.as_str()) {
                self.pop();
            } else {
                break;
            }
        }
    }
    fn is_marker(&self, n: usize, extra: &[&str]) -> bool {
        let e = self.e(n);
        match e.ns {
            Ns::Html => ["applet", "caption", "html", "table", "td", "th", "marquee", "object", "template"].contains(&e.tag.as_str()) || extra.contains(&e.tag.as_str()),
            Ns::Math => ["mi", "mo", "mn", "ms", "mtext", "annotation-xml"].contains(&e.tag.as_str()),
            Ns::Svg => ["foreignObject", "desc", "title"].contains(&e.tag.as_str()),
        }
    }
    fn in_scope_with(&self, tags: &[&str], extra: &[&str]) -> bool {
        for &n in self.stack.iter().rev() {
            let e = self.e(n);
            if e.ns == Ns::Html && tags.contains(&e.tag.as_str()) { return true }
            if self.is_marker(n, extra) { return false }
        }
        false
    }
    fn in_scope(&self, tags: &[&str]) -> bool {
        self.in_scope_with(tags, &[])
    }
    fn in_table_scope(&self, tags: &[&str]) -> bool {
        for &n in self.stack.iter().rev() {
            let e = self.e(n);
            if e.ns == Ns::Html && tags.contains(&e.tag.as_str()) { return true }
            if e.ns == Ns::Html && ["html", "table", "template"].contains(&e.tag.as_str()) { return false }
        }
        false
    }
    fn close_p(&mut self) {
        if self.in_scope_with(&["p"], &["button"]) {
            self.implied_end(&["p"]);
            self.pop_until(&["p"]);
        }
    }
    fn ctx(&self) -> Ctx {
        for &n in self.stack.iter().rev() {
            let e = self.e(n);
            if e.ns != Ns::Html { continue }
            match e.tag.as_str() {
                "table" => return Ctx::Table,
                "tbody" | "thead" | "tfoot" => return Ctx::TBody,
                "tr" => return Ctx::Row,
                "td" | "th" => return Ctx::Cell,
                "caption" => return Ctx::Caption,
                "template" | "html" => return Ctx::Body,
                _ => {}
            }
        }
        Ctx::Body
    }
    fn clear_to(&mut self, tags: &[&str]) {
        while self.top().is_some() && !self.top_is(tags) {
            self.pop();
        }
    }
    fn set_raw(&mut self, name: &str) {
        let kind = match name {
            "title" | "textarea" => Raw::Rcdata,
            "style" | "xmp" | "iframe" | "noembed" | "noframes" | "noscript" | "script" => Raw::Rawtext,
            "plaintext" => Raw::Plaintext,
            _ => return,
        };
        self.tk.raw = Some((kind, name.to_string()));
        self.text_mode = kind != Raw::Plaintext;
    }
    /// Thẻ mở HTML: chèn, thẻ rỗng thì đóng ngay, thẻ chữ thô thì đổi chế độ tách token.
    fn html_el(&mut self, name: &str, attrs: Vec<Attr>, s: usize, e: usize) {
        if VOID.contains(&name) {
            self.make(name, Ns::Html, attrs, Some((s, e)));
            return;
        }
        self.insert(name, Ns::Html, attrs, s, e);
        self.set_raw(name);
    }

    fn process(&mut self, t: Tok) {
        if self.text_mode {
            match &t {
                Tok::Text { text, .. } => return self.text(text),
                Tok::End { .. } => {
                    self.text_mode = false;
                    self.pop();
                    return;
                }
                _ => self.text_mode = false,
            }
        }
        match self.mode {
            Mode::BeforeHtml => match &t {
                Tok::Text { text, s } if is_ws_text(text) => { let _ = s; }
                Tok::Start { name, attrs, s, e, .. } if name == "html" => {
                    let id = self.insert("html", Ns::Html, attrs.clone(), *s, *e);
                    self.doc.html = Some(id);
                    self.mode = Mode::BeforeHead;
                }
                Tok::End { name, .. } if !["head", "body", "html", "br"].contains(&name.as_str()) => {}
                _ => {
                    let id = self.insert_implied("html");
                    self.doc.html = Some(id);
                    self.mode = Mode::BeforeHead;
                    self.process(t);
                }
            },
            Mode::BeforeHead => match &t {
                Tok::Text { text, .. } if is_ws_text(text) => {}
                Tok::Start { name, .. } if name == "html" => {}
                Tok::Start { name, attrs, s, e, .. } if name == "head" => {
                    let id = self.insert("head", Ns::Html, attrs.clone(), *s, *e);
                    self.doc.head = Some(id);
                    self.mode = Mode::InHead;
                }
                Tok::End { name, .. } if !["head", "body", "html", "br"].contains(&name.as_str()) => {}
                _ => {
                    let id = self.insert_implied("head");
                    self.doc.head = Some(id);
                    self.mode = Mode::InHead;
                    self.process(t);
                }
            },
            Mode::InHead | Mode::AfterHead if self.in_template() => self.in_body(t),
            Mode::InHead => self.in_head(t),
            Mode::AfterHead => match &t {
                Tok::Text { text, s } => {
                    let n = text.bytes().take_while(|c| html_ws(*c)).count();
                    self.text(&text[..n]);
                    if n < text.len() {
                        let rest = Tok::Text { text: text[n..].to_string(), s: s + n };
                        self.cur = rest.clone();
                        self.implied_body();
                        self.process(rest);
                    }
                }
                Tok::Start { name, .. } if name == "html" || name == "head" || name == "frameset" => {}
                Tok::Start { name, attrs, s, e, .. } if name == "body" => {
                    let id = self.insert("body", Ns::Html, attrs.clone(), *s, *e);
                    self.doc.body = Some(id);
                    self.mode = Mode::InBody;
                }
                Tok::Start { name, .. } if HEADISH.contains(&name.as_str()) => {
                    // thẻ của head đặt sau </head>: vẫn thuộc head
                    let head = self.doc.head.unwrap();
                    self.stack.push(head);
                    self.in_head(t);
                    if let Some(k) = self.stack.iter().rposition(|&n| n == head) {
                        self.stack.remove(k);
                    }
                }
                Tok::End { name, .. } if !["body", "html", "br"].contains(&name.as_str()) => {}
                _ => {
                    self.implied_body();
                    self.process(t);
                }
            },
            Mode::InBody => self.in_body(t),
        }
    }

    fn in_template(&self) -> bool {
        self.stack.iter().any(|&n| self.e(n).ns == Ns::Html && self.e(n).tag == "template")
    }

    fn implied_body(&mut self) {
        let id = self.insert_implied("body");
        self.doc.body = Some(id);
        self.mode = Mode::InBody;
    }

    fn in_head(&mut self, t: Tok) {
        match &t {
            Tok::Text { text, s } => {
                let n = text.bytes().take_while(|c| html_ws(*c)).count();
                self.text(&text[..n]);
                if n < text.len() {
                    let rest = Tok::Text { text: text[n..].to_string(), s: s + n };
                    self.cur = rest.clone();
                    self.leave_head();
                    self.process(rest);
                }
            }
            Tok::Start { name, .. } if name == "html" || name == "head" => {}
            Tok::Start { name, attrs, s, e, .. } if HEADISH.contains(&name.as_str()) || name == "noscript" => {
                self.html_el(name, attrs.clone(), *s, *e);
            }
            Tok::End { name, .. } if name == "head" => {
                self.pop();
                self.mode = Mode::AfterHead;
            }
            Tok::End { name, .. } if !["body", "html", "br"].contains(&name.as_str()) => {}
            _ => {
                self.leave_head();
                self.process(t);
            }
        }
    }

    fn leave_head(&mut self) {
        if self.top_is(&["head"]) {
            self.pop();
        }
        self.mode = Mode::AfterHead;
    }

    /// Nút hiện tại là phần tử SVG/MathML (không phải điểm tích hợp nhận HTML cho token này).
    fn use_foreign(&self, t: &Tok) -> bool {
        let Some(n) = self.top() else { return false };
        let e = self.e(n);
        if e.ns == Ns::Html || matches!(t, Tok::Eof { .. }) { return false }
        let start_or_text = matches!(t, Tok::Start { .. } | Tok::Text { .. });
        if e.ns == Ns::Svg && ["foreignObject", "desc", "title"].contains(&e.tag.as_str()) && start_or_text { return false }
        if e.ns == Ns::Math && ["mi", "mo", "mn", "ms", "mtext"].contains(&e.tag.as_str()) {
            match t {
                Tok::Start { name, .. } if name != "mglyph" && name != "malignmark" => return false,
                Tok::Text { .. } => return false,
                _ => {}
            }
        }
        if e.ns == Ns::Math && e.tag == "annotation-xml" {
            if matches!(t, Tok::Start { name, .. } if name == "svg") { return false }
            let enc = e.attr("encoding").unwrap_or("").to_ascii_lowercase();
            if (enc == "text/html" || enc == "application/xhtml+xml") && start_or_text { return false }
        }
        true
    }

    fn integration_point(&self, n: usize) -> bool {
        let e = self.e(n);
        match e.ns {
            Ns::Html => true,
            Ns::Svg => ["foreignObject", "desc", "title"].contains(&e.tag.as_str()),
            Ns::Math => ["mi", "mo", "mn", "ms", "mtext"].contains(&e.tag.as_str()) || (e.tag == "annotation-xml" && matches!(e.attr("encoding").map(|x| x.to_ascii_lowercase()).as_deref(), Some("text/html" | "application/xhtml+xml"))),
        }
    }

    fn foreign(&mut self, t: Tok) {
        match t {
            Tok::Text { text, .. } => self.text(&text),
            Tok::Start { ref name, ref attrs, self_closing, s, e } => {
                let breakout = BREAKOUT.contains(&name.as_str()) || (name == "font" && attrs.iter().any(|a| ["color", "face", "size"].contains(&a.name.as_str())));
                if breakout {
                    while let Some(n) = self.top() {
                        if self.integration_point(n) { break }
                        self.pop();
                    }
                    self.in_body(t);
                    return;
                }
                let ns = self.e(self.top().unwrap()).ns;
                let tag = if ns == Ns::Svg { SVG_NAMES.iter().find(|(a, _)| a == name).map(|(_, b)| b.to_string()).unwrap_or(name.clone()) } else { name.clone() };
                if self_closing {
                    self.make(&tag, ns, attrs.clone(), Some((s, e)));
                } else {
                    self.insert(&tag, ns, attrs.clone(), s, e);
                }
            }
            Tok::End { ref name, s, e } => {
                if name == "p" || name == "br" {
                    while let Some(n) = self.top() {
                        if self.integration_point(n) { break }
                        self.pop();
                    }
                    self.in_body(t);
                    return;
                }
                let top_html = self.stack.iter().rposition(|&n| self.e(n).ns == Ns::Html);
                let hit = self.stack.iter().rposition(|&n| self.e(n).ns != Ns::Html && self.e(n).tag.eq_ignore_ascii_case(name));
                match (hit, top_html) {
                    (Some(i), th) if th.is_none_or(|h| i > h) => {
                        let tag = self.e(self.stack[i]).tag.clone();
                        self.cur = Tok::End { name: tag, s, e };
                        while self.stack.len() > i {
                            self.pop();
                        }
                    }
                    _ => self.in_body(t),
                }
            }
            Tok::Eof { .. } => self.in_body(t),
        }
    }

    fn in_body(&mut self, t: Tok) {
        if self.use_foreign(&t) {
            return self.foreign(t);
        }
        match t {
            Tok::Text { text, .. } => {
                self.foster = true;
                self.text(&text);
                self.foster = false;
            }
            Tok::Eof { .. } => while self.pop().is_some() {},
            Tok::Start { name, attrs, self_closing, s, e } => self.start_in_body(name, attrs, self_closing, s, e),
            Tok::End { name, s, e } => self.end_in_body(name, s, e),
        }
    }

    /// Đang trong `<select>` (chế độ "in select": chỉ nhận option/optgroup/hr…).
    fn in_select(&self) -> bool {
        for &n in self.stack.iter().rev() {
            let e = self.e(n);
            if e.ns != Ns::Html { continue }
            match e.tag.as_str() {
                "select" => return true,
                "option" | "optgroup" => continue,
                _ => return false,
            }
        }
        false
    }

    fn start_in_body(&mut self, name: String, attrs: Vec<Attr>, self_closing: bool, s: usize, e: usize) {
        let n = name.as_str();
        if self.in_select() {
            match n {
                "option" => {
                    if self.top_is(&["option"]) { self.pop(); }
                    self.html_el(n, attrs, s, e);
                }
                "optgroup" | "hr" => {
                    if self.top_is(&["option"]) { self.pop(); }
                    if self.top_is(&["optgroup"]) { self.pop(); }
                    self.html_el(n, attrs, s, e);
                }
                "select" => self.pop_until(&["select"]),
                "input" | "keygen" | "textarea" => {
                    self.pop_until(&["select"]);
                    self.start_in_body(name, attrs, self_closing, s, e);
                }
                "script" | "template" | "style" => self.html_el(n, attrs, s, e),
                _ => {}
            }
            return;
        }
        // bảng: cấu trúc ngầm tbody/tr, đóng ô cũ
        let table_tags = TABLE_TAGS;
        match self.ctx() {
            Ctx::Cell | Ctx::Caption if table_tags.contains(&n) => {
                if self.ctx() == Ctx::Cell {
                    self.implied_end(&[]);
                    self.pop_until(&["td", "th"]);
                } else {
                    self.pop_until(&["caption"]);
                }
                return self.start_in_body(name, attrs, self_closing, s, e);
            }
            c @ (Ctx::Table | Ctx::TBody | Ctx::Row) => match n {
                "caption" | "colgroup" => {
                    self.clear_to(&["table", "template", "html"]);
                    return self.html_el(n, attrs, s, e);
                }
                "col" => {
                    self.clear_to(&["table", "template", "html", "colgroup"]);
                    return self.html_el(n, attrs, s, e);
                }
                "tbody" | "thead" | "tfoot" => {
                    self.clear_to(&["table", "template", "html"]);
                    return self.html_el(n, attrs, s, e);
                }
                "tr" => {
                    if c == Ctx::Table {
                        self.clear_to(&["table", "template", "html"]);
                        self.insert_implied("tbody");
                    } else {
                        self.clear_to(&["tbody", "thead", "tfoot", "template", "html"]);
                    }
                    return self.html_el(n, attrs, s, e);
                }
                "td" | "th" => {
                    match c {
                        Ctx::Table => {
                            self.clear_to(&["table", "template", "html"]);
                            self.insert_implied("tbody");
                            self.insert_implied("tr");
                        }
                        Ctx::TBody => {
                            self.clear_to(&["tbody", "thead", "tfoot", "template", "html"]);
                            self.insert_implied("tr");
                        }
                        _ => self.clear_to(&["tr", "template", "html"]),
                    }
                    return self.html_el(n, attrs, s, e);
                }
                "table" => {
                    self.pop_until(&["table"]);
                    return self.start_in_body(name, attrs, self_closing, s, e);
                }
                _ => {}
            },
            _ => {}
        }
        let hidden_input = n == "input" && attrs.iter().any(|a| a.name == "type" && a.value.eq_ignore_ascii_case("hidden"));
        self.foster = !HEADISH.contains(&n) && n != "form" && !hidden_input;
        self.start_general(n, attrs, self_closing, s, e);
        self.foster = false;
    }

    fn start_general(&mut self, n: &str, attrs: Vec<Attr>, self_closing: bool, s: usize, e: usize) {
        match n {
            "html" | "body" | "frameset" | "head" => {}
            _ if TABLE_TAGS.contains(&n) => {} // ngoài bảng: bỏ qua
            _ if HEADISH.contains(&n) => self.html_el(n, attrs, s, e),
            _ if CLOSES_P.contains(&n) => {
                self.close_p();
                self.html_el(n, attrs, s, e);
            }
            _ if HEADINGS.contains(&n) => {
                self.close_p();
                if self.top_is(HEADINGS) { self.pop(); }
                self.html_el(n, attrs, s, e);
            }
            "pre" | "listing" | "form" | "plaintext" | "xmp" | "hr" | "table" => {
                self.close_p();
                self.html_el(n, attrs, s, e);
            }
            "li" | "dd" | "dt" => {
                let group: &[&str] = if n == "li" { &["li"] } else { &["dd", "dt"] };
                for k in (0..self.stack.len()).rev() {
                    let node = self.stack[k];
                    let el = self.e(node);
                    if el.ns == Ns::Html && group.contains(&el.tag.as_str()) {
                        let tag = el.tag.clone();
                        self.implied_end(&[tag.as_str()]);
                        self.pop_until(&[tag.as_str()]);
                        break;
                    }
                    let special = (el.ns == Ns::Html && SPECIAL.contains(&el.tag.as_str())) || self.is_marker(node, &[]);
                    if special && !(el.ns == Ns::Html && ["address", "div", "p"].contains(&el.tag.as_str())) { break }
                }
                self.close_p();
                self.html_el(n, attrs, s, e);
            }
            "button" => {
                if self.in_scope(&["button"]) {
                    self.implied_end(&[]);
                    self.pop_until(&["button"]);
                }
                self.html_el(n, attrs, s, e);
            }
            "option" | "optgroup" => {
                if self.top_is(&["option"]) { self.pop(); }
                self.html_el(n, attrs, s, e);
            }
            "rb" | "rtc" | "rp" | "rt" => {
                if self.in_scope(&["ruby"]) {
                    self.implied_end(if n == "rp" || n == "rt" { &["rtc"] } else { &[] });
                }
                self.html_el(n, attrs, s, e);
            }
            "image" => self.html_el("img", attrs, s, e),
            "svg" | "math" => {
                let ns = if n == "svg" { Ns::Svg } else { Ns::Math };
                if self_closing {
                    self.make(n, ns, attrs, Some((s, e)));
                } else {
                    self.insert(n, ns, attrs, s, e);
                }
            }
            _ => self.html_el(n, attrs, s, e),
        }
    }

    fn end_in_body(&mut self, name: String, _s: usize, _e: usize) {
        let n = name.as_str();
        if self.in_select() {
            match n {
                "optgroup" => {
                    let l = self.stack.len();
                    if self.top_is(&["option"]) && l >= 2 && self.e(self.stack[l - 2]).tag == "optgroup" { self.pop(); }
                    if self.top_is(&["optgroup"]) { self.pop(); }
                }
                "option" => {
                    if self.top_is(&["option"]) { self.pop(); }
                }
                "select" => self.pop_until(&["select"]),
                _ => {}
            }
            return;
        }
        match n {
            "body" | "html" | "br" => {}
            "p" => {
                if self.in_scope_with(&["p"], &["button"]) {
                    self.implied_end(&["p"]);
                    self.pop_until(&["p"]);
                }
            }
            "li" => {
                if self.in_scope_with(&["li"], &["ol", "ul"]) {
                    self.implied_end(&["li"]);
                    self.pop_until(&["li"]);
                }
            }
            "dd" | "dt" => {
                if self.in_scope(&[n]) {
                    self.implied_end(&[n]);
                    self.pop_until(&[n]);
                }
            }
            _ if HEADINGS.contains(&n) => {
                if self.in_scope(HEADINGS) {
                    self.implied_end(&[]);
                    self.pop_until(HEADINGS);
                }
            }
            "table" | "tbody" | "thead" | "tfoot" | "tr" | "td" | "th" | "caption" | "colgroup" => {
                if self.in_table_scope(&[n]) {
                    self.implied_end(&[]);
                    self.pop_until(&[n]);
                }
            }
            "template" => {
                if self.in_template() {
                    self.implied_end(&[]);
                    self.pop_until(&["template"]);
                }
            }
            _ if CLOSES_P.contains(&n) || ["button", "listing", "pre", "form", "applet", "marquee", "object"].contains(&n) => {
                if self.in_scope(&[n]) {
                    self.implied_end(&[]);
                    self.pop_until(&[n]);
                }
            }
            _ => {
                // "thẻ đóng khác": tìm từ trên xuống, gặp phần tử đặc biệt thì bỏ qua
                for k in (0..self.stack.len()).rev() {
                    let node = self.stack[k];
                    let el = self.e(node);
                    if el.ns == Ns::Html && el.tag == n {
                        self.implied_end(&[n]);
                        while self.stack.len() > k {
                            self.pop();
                        }
                        break;
                    }
                    if (el.ns == Ns::Html && SPECIAL.contains(&el.tag.as_str())) || self.is_marker(node, &[]) { break }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(d: &Doc, n: usize) -> String {
        let mut out = String::new();
        for &c in &d.nodes[n].children {
            if let Some(e) = d.el(c) {
                out.push_str(&format!("{}[{}..{}]", e.tag, e.start, e.end));
                if !d.nodes[c].children.is_empty() && d.nodes[c].children.iter().any(|&x| d.el(x).is_some()) {
                    out.push('(');
                    out.push_str(&tags(d, c));
                    out.push(')');
                }
            }
        }
        out
    }

    #[test]
    fn implied_closes_and_locations() {
        let h = "<p>a<p>b<div>c</div><ul><li>x<li>y</ul><img src=x><br/>";
        let d = parse(h);
        let b = d.body.unwrap();
        assert_eq!(tags(&d, b), "p[0..4]p[4..8]div[8..20]ul[20..39](li[24..29]li[29..34])img[39..50]br[50..55]");
        let p = d.element(d.nodes[b].children[0]);
        assert!(p.end_tag.is_none());
        let div = d.element(d.nodes[b].children[2]);
        assert_eq!(div.end_tag, Some((14, 20)));
    }

    #[test]
    fn head_body_and_raw() {
        let h = "<!doctype html><html><head><title>a<b></title><style>p>a{}</style></head><body><script>if(a<b)x='</div>'</script><div x='1' y=\"&amp;\" z=a&b>t&nbsp;</div></body></html>";
        let d = parse(h);
        let head = d.element(d.head.unwrap());
        assert!(head.end_tag.is_some());
        let b = d.body.unwrap();
        let kids: Vec<_> = d.nodes[b].children.iter().filter_map(|&c| d.el(c)).map(|e| e.tag.clone()).collect();
        assert_eq!(kids, ["script", "div"]);
        let div = d.nodes[b].children.iter().filter_map(|&c| d.el(c)).find(|e| e.tag == "div").unwrap();
        assert_eq!(div.attr("y"), Some("&"));
        assert_eq!(div.attr("z"), Some("a&b"));
        let a = div.attr_loc("x").unwrap();
        assert_eq!(&h[a.start..a.end], "x='1'");
    }

    #[test]
    fn svg_self_closing_and_tables() {
        let h = "<div><svg viewBox='0 0 1 1'><path d='M0'/><linearGradient id=g></linearGradient></svg><table><tr><td>a<td>b</table></div>";
        let d = parse(h);
        let b = d.body.unwrap();
        let s = tags(&d, b);
        assert!(s.contains("svg[5..") && s.contains("path[") && s.contains("linearGradient["), "{s}");
        assert!(s.contains("table[") && s.contains("tbody[0..0](tr[") && s.contains("td["), "{s}");
    }

    #[test]
    fn entities() {
        assert_eq!(decode("a &lt;b&gt; &amp &copy; &#x41;&#66; &notit; &rarr;", false), "a <b> & © AB ¬it; →");
        assert_eq!(decode("?a=1&copy=2", true), "?a=1&copy=2");
    }
}
