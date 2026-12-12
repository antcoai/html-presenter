//! Phần tính toán thuần của trình sửa (không đụng DOM) — kiểm thử được ngoài trình duyệt.
//! Chép 1:1 từ src/ui/editor.js của bản Electron: dấu vân tay chữ, translate, căn hít,
//! đường gióng, khoảng cách đều, căn & phân bố, giá trị ô thuộc tính.

use std::fmt::Write as _;

// ───────────── số & chuỗi kiểu JS ─────────────

/// `Math.round` của JS (làm tròn .5 lên phía +∞).
pub fn js_round(x: f64) -> f64 { (x + 0.5).floor() }

/// In số như JS `String(n)` (đủ dùng cho px, giây…): số nguyên không có phần thập phân.
pub fn fmt_num(n: f64) -> String {
    if !n.is_finite() { return if n.is_nan() { "NaN".into() } else if n > 0.0 { "Infinity".into() } else { "-Infinity".into() } }
    if n == n.trunc() && n.abs() < 1e15 { return format!("{}", n as i64) }
    format!("{n}")
}

/// `parseFloat` của JS: đọc số ở đầu chuỗi ("12.5px" → 12.5), không đọc được → NaN.
pub fn parse_float(s: &str) -> f64 {
    let t = s.trim_start();
    let b = t.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') { i += 1 }
    let ds = i;
    while i < b.len() && b[i].is_ascii_digit() { i += 1 }
    let mut digits = i > ds;
    if i < b.len() && b[i] == b'.' {
        let j = i + 1;
        let mut k = j;
        while k < b.len() && b[k].is_ascii_digit() { k += 1 }
        if k > j || digits { digits = digits || k > j; i = k }
    }
    if !digits {
        if t[ds..].starts_with("Infinity") { return if b.first() == Some(&b'-') { f64::NEG_INFINITY } else { f64::INFINITY } }
        return f64::NAN;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut k = i + 1;
        if k < b.len() && (b[k] == b'+' || b[k] == b'-') { k += 1 }
        let e0 = k;
        while k < b.len() && b[k].is_ascii_digit() { k += 1 }
        if k > e0 { i = k }
    }
    t[..i].parse::<f64>().unwrap_or(f64::NAN)
}

/// `+v` của JS cho chuỗi trong ô nhập ("" → 0, rác → NaN).
pub fn js_plus(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() { return 0.0 }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// `n.toFixed(d)`.
pub fn to_fixed(n: f64, d: usize) -> String { format!("{n:.d$}") }

/// Thoát HTML như `esc` của editor.js.
pub fn esc(t: &str) -> String {
    let mut o = String::with_capacity(t.len());
    for c in t.chars() {
        match c { '&' => o.push_str("&amp;"), '<' => o.push_str("&lt;"), '>' => o.push_str("&gt;"), '"' => o.push_str("&quot;"), _ => o.push(c) }
    }
    o
}

fn js_space(c: char) -> bool { c.is_whitespace() || c == '\u{feff}' }

/// Gộp khoảng trắng + cắt hai đầu (`t.replace(/\s+/g,' ').trim()`).
pub fn norm(t: &str) -> String {
    let mut o = String::with_capacity(t.len());
    let mut sp = false;
    for c in t.chars() {
        if js_space(c) { sp = true; continue }
        if sp && !o.is_empty() { o.push(' ') }
        sp = false;
        o.push(c);
    }
    o
}

/// Dấu vân tay chữ: FNV-1a 32 bit trên mã UTF-16, viết hệ 36 — giống `htmledit::hash`.
pub fn hash_str(s: &str) -> String {
    let mut h: u32 = 0x811c9dc5;
    for u in s.encode_utf16() { h ^= u as u32; h = h.wrapping_mul(0x01000193); }
    if h == 0 { return "0".into() }
    let mut n = h as u64;
    let mut d = Vec::new();
    while n > 0 { d.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(n % 36) as usize]); n /= 36; }
    d.reverse();
    String::from_utf8(d).unwrap()
}

/// Bỏ `<br>` thừa ở cuối (`/(<br>)+$/`).
pub fn strip_trailing_br(s: &str) -> &str {
    let mut t = s;
    while let Some(x) = t.strip_suffix("<br>") { t = x }
    t
}

// ───────────── translate ─────────────

/// Đọc `style.translate` ("12px -4px") → (x, y).
pub fn parse_t(v: &str) -> (f64, f64) {
    let v = v.trim();
    if v.is_empty() || v == "none" { return (0.0, 0.0) }
    let mut it = v.split_whitespace().map(parse_float);
    let a = it.next().unwrap_or(f64::NAN);
    let b = it.next().unwrap_or(f64::NAN);
    (if a.is_nan() || a == 0.0 { 0.0 } else { a }, if b.is_nan() || b == 0.0 { 0.0 } else { b })
}

pub fn px(n: f64) -> String { format!("{}px", fmt_num(js_round(n))) }

/// Chuỗi translate; dời chưa tới 0,05px → None (xoá thuộc tính).
pub fn tr_str(x: f64, y: f64) -> Option<String> {
    if js_round(x * 10.0) != 0.0 || js_round(y * 10.0) != 0.0 { Some(format!("{} {}", px(x), px(y))) } else { None }
}

// ───────────── hình chữ nhật & trục ─────────────

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Rect { pub x: f64, pub y: f64, pub w: f64, pub h: f64 }

pub fn union_rect(rs: &[Rect]) -> Rect {
    if rs.is_empty() { return Rect::default() }
    let x = rs.iter().map(|r| r.x).fold(f64::INFINITY, f64::min);
    let y = rs.iter().map(|r| r.y).fold(f64::INFINITY, f64::min);
    let r = rs.iter().map(|r| r.x + r.w).fold(f64::NEG_INFINITY, f64::max);
    let b = rs.iter().map(|r| r.y + r.h).fold(f64::NEG_INFINITY, f64::max);
    Rect { x, y, w: r - x, h: b - y }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ax { X, Y }

impl Ax {
    /// vị trí trên trục
    pub fn p(self, r: &Rect) -> f64 { match self { Ax::X => r.x, Ax::Y => r.y } }
    /// cỡ trên trục
    pub fn s(self, r: &Rect) -> f64 { match self { Ax::X => r.w, Ax::Y => r.h } }
    /// vị trí trên trục kia
    pub fn q(self, r: &Rect) -> f64 { match self { Ax::X => r.y, Ax::Y => r.x } }
    /// cỡ trên trục kia
    pub fn t(self, r: &Rect) -> f64 { match self { Ax::X => r.h, Ax::Y => r.w } }
    /// chiều dài slide theo trục
    pub fn len(self, size: (f64, f64)) -> f64 { match self { Ax::X => size.0, Ax::Y => size.1 } }
    pub fn name(self) -> &'static str { match self { Ax::X => "x", Ax::Y => "y" } }
}

/// Một đường đích: mép/tâm slide (`page`) hoặc mép/tâm phần tử khác (`r`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Line { pub v: f64, pub page: bool, pub r: Option<Rect> }

pub fn axis_lines(ax: Ax, rects: &[Rect], size: (f64, f64)) -> Vec<Line> {
    let l = ax.len(size);
    let mut out = vec![Line { v: 0.0, page: true, r: None }, Line { v: l / 2.0, page: true, r: None }, Line { v: l, page: true, r: None }];
    for r in rects {
        let (p, s) = (ax.p(r), ax.s(r));
        for v in [p, p + s / 2.0, p + s] { out.push(Line { v, page: false, r: Some(*r) }) }
    }
    out
}

/// Ứng viên khoảng cách đều (vị trí `v` cho mép đầu của khối đang kéo).
#[derive(Debug, Clone, PartialEq)]
pub struct Cand { pub v: f64, pub segs: Vec<(Option<Rect>, Option<Rect>)> }

pub fn spacing_cands(ax: Ax, rect: &Rect, rects: &[Rect]) -> Vec<Cand> {
    let mut row: Vec<Rect> = rects.iter().copied().filter(|r| (ax.q(r) + ax.t(r)).min(ax.q(rect) + ax.t(rect)) - ax.q(r).max(ax.q(rect)) > 0.0).collect();
    row.sort_by(|a, b| ax.p(a).partial_cmp(&ax.p(b)).unwrap_or(std::cmp::Ordering::Equal));
    let mid = ax.p(rect) + ax.s(rect) / 2.0;
    let mut gaps = Vec::new();
    for i in 0..row.len().saturating_sub(1) {
        let (a, b) = (row[i], row[i + 1]);
        let g = ax.p(&b) - (ax.p(&a) + ax.s(&a));
        if g > 1.0 && !(ax.p(&a) + ax.s(&a) <= mid && ax.p(&b) >= mid) { gaps.push((g, a, b)) }
    }
    let left = row.iter().filter(|r| ax.p(r) + ax.s(r) <= mid).last().copied();
    let right = row.iter().find(|r| ax.p(r) >= mid).copied();
    let mut out = Vec::new();
    if let Some(l) = left { for (g, a, b) in &gaps { out.push(Cand { v: ax.p(&l) + ax.s(&l) + g, segs: vec![(Some(l), None), (Some(*a), Some(*b))] }) } }
    if let Some(r) = right { for (g, a, b) in &gaps { out.push(Cand { v: ax.p(&r) - g - ax.s(rect), segs: vec![(None, Some(r)), (Some(*a), Some(*b))] }) } }
    if let (Some(l), Some(r)) = (left, right) {
        if ax.p(&r) - (ax.p(&l) + ax.s(&l)) > ax.s(rect) {
            out.push(Cand { v: (ax.p(&l) + ax.s(&l) + ax.p(&r) - ax.s(rect)) / 2.0, segs: vec![(Some(l), None), (None, Some(r))] });
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq)]
pub struct Snap { pub d: f64, pub sp: Option<Cand> }

/// Hít một trục khi kéo: độ lệch cần cộng thêm (và khoảng cách đều nếu hít theo đó).
pub fn snap_move(ax: Ax, rect: &Rect, rects: &[Rect], tol: f64, size: (f64, f64)) -> Option<Snap> {
    let (p, s) = (ax.p(rect), ax.s(rect));
    let edges = [p, p + s / 2.0, p + s];
    let mut best: Option<Snap> = None;
    for l in axis_lines(ax, rects, size) {
        for e in edges {
            let d = l.v - e;
            if d.abs() <= tol && best.as_ref().is_none_or(|b| d.abs() < b.d.abs()) { best = Some(Snap { d, sp: None }) }
        }
    }
    for c in spacing_cands(ax, rect, rects) {
        let d = c.v - p;
        if d.abs() <= tol && best.as_ref().is_none_or(|b| d.abs() < b.d.abs() - 0.01) { best = Some(Snap { d, sp: Some(c) }) }
    }
    best
}

/// Hít một cạnh đang kéo (đổi cỡ) vào đường đích gần nhất.
pub fn snap_edge(ax: Ax, v: f64, rects: &[Rect], tol: f64, size: (f64, f64)) -> f64 {
    let mut best: Option<f64> = None;
    for l in axis_lines(ax, rects, size) {
        let d = l.v - v;
        if d.abs() <= tol && best.is_none_or(|b| d.abs() < b.abs()) { best = Some(d) }
    }
    best.unwrap_or(0.0)
}

#[derive(Debug, Clone, PartialEq)]
pub enum Guide {
    /// đường gióng: trục x → đường dọc tại v, từ a tới b theo chiều dọc
    Line { ax: Ax, v: f64, a: f64, b: f64, page: bool },
    /// đoạn khoảng cách đều từ a tới b, nằm ở c trên trục kia
    Gap { ax: Ax, a: f64, b: f64, c: f64 },
}

/// Gom các đường gióng trùng khớp (≤0,5px) và đoạn khoảng cách đều để vẽ.
pub fn collect_guides(rect: &Rect, rects: &[Rect], sp_x: Option<&Cand>, sp_y: Option<&Cand>, size: (f64, f64)) -> Vec<Guide> {
    let mut g = Vec::new();
    for ax in [Ax::X, Ax::Y] {
        let (p, s, q, t) = (ax.p(rect), ax.s(rect), ax.q(rect), ax.t(rect));
        let edges = [p, p + s / 2.0, p + s];
        let mut seen: Vec<(i64, Guide)> = Vec::new();
        for l in axis_lines(ax, rects, size) {
            if !edges.iter().any(|e| (l.v - e).abs() < 0.5) { continue }
            let key = js_round(l.v * 2.0) as i64;
            let span = if l.page {
                (0.0, if ax == Ax::X { size.1 } else { size.0 })
            } else {
                let r = l.r.unwrap();
                (q.min(ax.q(&r)), (q + t).max(ax.q(&r) + ax.t(&r)))
            };
            if let Some((_, Guide::Line { a, b, page, .. })) = seen.iter_mut().find(|(k, _)| *k == key) {
                *a = a.min(span.0); *b = b.max(span.1); *page = *page || l.page;
            } else {
                seen.push((key, Guide::Line { ax, v: l.v, a: span.0, b: span.1, page: l.page }));
            }
        }
        g.extend(seen.into_iter().map(|(_, x)| x));
        let sp = if ax == Ax::X { sp_x } else { sp_y };
        if let Some(sp) = sp {
            for (a, b) in &sp.segs {
                let aa = a.unwrap_or(*rect);
                let bb = b.unwrap_or(*rect);
                let from = ax.p(&aa) + ax.s(&aa);
                let to = ax.p(&bb);
                let lo = ax.q(&aa).max(ax.q(&bb));
                let hi = (ax.q(&aa) + ax.t(&aa)).min(ax.q(&bb) + ax.t(&bb));
                let c = if lo < hi { (lo + hi) / 2.0 } else { (ax.q(&aa) + ax.t(&aa) / 2.0 + ax.q(&bb) + ax.t(&bb) / 2.0) / 2.0 };
                g.push(Guide::Gap { ax, a: from, b: to, c });
            }
        }
    }
    g
}

pub fn guides_html(list: &[Guide]) -> String {
    let mut o = String::new();
    for g in list {
        match *g {
            Guide::Gap { ax, a, b, c } => {
                let lab = format!("<b>{}</b>", fmt_num(js_round(b - a)));
                let _ = if ax == Ax::X {
                    write!(o, "<div class=\"gs x\" style=\"left:{}px;top:{}px;width:{}px\">{lab}</div>", fmt_num(a), fmt_num(c), fmt_num(b - a))
                } else {
                    write!(o, "<div class=\"gs y\" style=\"top:{}px;left:{}px;height:{}px\">{lab}</div>", fmt_num(a), fmt_num(c), fmt_num(b - a))
                };
            }
            Guide::Line { ax, v, a, b, page } => {
                let pg = if page { " pg" } else { "" };
                let _ = if ax == Ax::X {
                    write!(o, "<div class=\"gl v{pg}\" style=\"left:{}px;top:{}px;height:{}px\"></div>", fmt_num(v), fmt_num(a), fmt_num(b - a))
                } else {
                    write!(o, "<div class=\"gl h{pg}\" style=\"top:{}px;left:{}px;width:{}px\"></div>", fmt_num(v), fmt_num(a), fmt_num(b - a))
                };
            }
        }
    }
    o
}

// ───────────── co giãn khung ─────────────

/// Slide W×H vào canvas cw×ch, chừa lề `pad` → (tỉ lệ, x, y).
pub fn fit(cw: f64, ch: f64, w: f64, h: f64, pad: f64) -> (f64, f64, f64) {
    let s = ((cw - pad * 2.0) / w).min((ch - pad * 2.0) / h);
    let s = if s.is_finite() && s > 0.0 { s } else { 0.01 };
    (s, (cw - w * s) / 2.0, (ch - h * s) / 2.0)
}

// ───────────── căn & phân bố ─────────────

/// Độ dời để căn `r` theo khung `b`: l/c/r (ngang), t/m/b (dọc).
pub fn align_delta(kind: &str, r: &Rect, b: &Rect) -> (f64, f64) {
    let (mut dx, mut dy) = (0.0, 0.0);
    match kind {
        "l" => dx = b.x - r.x,
        "c" => dx = b.x + b.w / 2.0 - (r.x + r.w / 2.0),
        "r" => dx = b.x + b.w - (r.x + r.w),
        "t" => dy = b.y - r.y,
        "m" => dy = b.y + b.h / 2.0 - (r.y + r.h / 2.0),
        "b" => dy = b.y + b.h - (r.y + r.h),
        _ => {}
    }
    (dx, dy)
}

/// Phân bố đều ≥3 phần tử: (chỉ số trong `rects`, độ dời) cho các phần tử ở giữa cần dời.
pub fn distribute_plan(ax: Ax, rects: &[Rect]) -> Vec<(usize, f64)> {
    if rects.len() < 3 { return vec![] }
    let mut items: Vec<(usize, Rect)> = rects.iter().copied().enumerate().collect();
    items.sort_by(|a, b| (ax.p(&a.1) + ax.s(&a.1) / 2.0).partial_cmp(&(ax.p(&b.1) + ax.s(&b.1) / 2.0)).unwrap_or(std::cmp::Ordering::Equal));
    let first = items[0].1;
    let last = items[items.len() - 1].1;
    let total: f64 = items.iter().map(|it| ax.s(&it.1)).sum();
    let gap = (ax.p(&last) + ax.s(&last) - ax.p(&first) - total) / (items.len() - 1) as f64;
    let mut cur = ax.p(&first) + ax.s(&first) + gap;
    let mut out = Vec::new();
    for (i, r) in &items[1..items.len() - 1] {
        let d = cur - ax.p(r);
        cur += ax.s(r) + gap;
        if d.abs() < 0.25 { continue }
        out.push((*i, d));
    }
    out
}

// ───────────── tên gọi, màu, thời gian ─────────────

/// Tên thân thiện của phần tử (thẻ chữ thường, có class không, có sửa chữ được không).
pub fn friendly(tag: &str, has: impl Fn(&str) -> bool, text_editable: bool) -> &'static str {
    let t = tag.to_ascii_lowercase();
    if t == "img" { return "Ảnh" }
    let hn = t.len() == 2 && t.starts_with('h') && matches!(t.as_bytes()[1], b'1'..=b'6');
    if hn || has("h1") || has("h2") { return "Tiêu đề" }
    if has("card") { return "Thẻ" }
    if has("pill") { return "Nhãn" }
    if has("kicker") { return "Nhãn phần" }
    if has("ico") { return "Icon" }
    if has("browser") { return "Khung trình duyệt" }
    if has("phone") { return "Khung điện thoại" }
    if has("hp-comp") { return "Component" }
    if t == "ul" || t == "ol" { return "Danh sách" }
    if t == "li" { return "Mục danh sách" }
    if t == "p" { return "Đoạn văn" }
    if text_editable { return "Chữ" }
    "Khối"
}

/// "rgb(1, 2, 3)" → "#010203" (không đọc được → #000000).
pub fn rgb_hex(c: &str) -> String {
    let s = c.trim();
    let inner = s.strip_prefix("rgba(").or_else(|| s.strip_prefix("rgb("));
    let Some(inner) = inner else { return "#000000".into() };
    let parts: Vec<&str> = inner.split(',').map(str::trim).collect();
    if parts.len() < 3 { return "#000000".into() }
    let mut o = String::from("#");
    for p in &parts[..3] {
        let p = p.trim_end_matches(')');
        if p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()) { return "#000000".into() }
        let n: u32 = p.parse().unwrap_or(0);
        let _ = write!(o, "{:02x}", n);
    }
    o
}

/// Đọc thời gian CSS thứ i trong danh sách ("0.3s, 1s") ra ms — y như `t()` trong preview() của JS
/// (đơn vị lấy theo phần tử đầu).
pub fn css_time_ms(v: &str, i: usize) -> f64 {
    let a: Vec<&str> = v.split(',').collect();
    let x = parse_float(a[i.min(a.len() - 1)]) * if a[0].contains("ms") { 1.0 } else { 1000.0 };
    if x.is_nan() { 0.0 } else { x }
}

/// `sec2`: "0.500s" → "0.5", rỗng → "".
pub fn sec2(s: &str) -> String {
    if s.is_empty() { return String::new() }
    let n = parse_float(s);
    if n.is_nan() { return String::new() }
    fmt_num(to_fixed(n, 2).parse::<f64>().unwrap_or(n))
}

/// Khoá khối dùng chung theo vị trí tâm dọc.
pub fn share_key(cy: f64, h: f64) -> &'static str {
    if cy < h / 3.0 { "dau-trang" } else if cy > h * 2.0 / 3.0 { "chan-trang" } else { "khoi-chung" }
}

/// Bỏ giả lớp (:hover, ::before…) khỏi bộ chọn để thử `matches` — như collectCss của JS.
pub fn strip_pseudo(sel: &str) -> String {
    const NAMES: [&str; 7] = ["hover", "focus", "active", "before", "after", "first-child", "last-child"];
    let mut o = String::new();
    let mut rest = sel;
    'outer: while let Some(i) = rest.find(':') {
        let after = &rest[i..];
        let colons = if after.starts_with("::") { 2 } else { 1 };
        let name_part = &after[colons..];
        for n in NAMES {
            if name_part.starts_with(n) {
                o.push_str(&rest[..i]);
                rest = &name_part[n.len()..];
                continue 'outer;
            }
        }
        if let Some(np) = name_part.strip_prefix("nth-child(") {
            if let Some(close) = np.find(')') {
                o.push_str(&rest[..i]);
                rest = &np[close + 1..];
                continue;
            }
        }
        o.push_str(&rest[..i + 1]);
        rest = &rest[i + 1..];
    }
    o.push_str(rest);
    if o.is_empty() { "*".into() } else { o }
}

// ───────────── ô thuộc tính ─────────────

/// Đơn vị gắn thêm cho ô số.
pub fn unit_of(k: &str) -> &'static str {
    match k {
        "width" | "height" | "font-size" | "border-radius" => "px",
        "transition-duration" | "transition-delay" | "animation-duration" => "s",
        _ => "",
    }
}

fn lim_of(k: &str) -> Option<(f64, f64)> {
    match k {
        "transition-duration" => Some((0.05, 10.0)),
        "transition-delay" => Some((0.0, 30.0)),
        "animation-duration" => Some((0.2, 120.0)),
        "--d" => Some((0.0, 40.0)),
        _ => None,
    }
}

/// Giá trị CSS từ một ô `data-k` (None = xoá thuộc tính) — như bindElementPanel.
pub fn field_value(k: &str, v: &str, is_select: bool) -> Option<String> {
    if is_select { return if v.is_empty() { None } else { Some(v.to_string()) } }
    if v.is_empty() { return None }
    if k == "opacity" { return Some(fmt_num(js_plus(v).clamp(0.0, 100.0) / 100.0)) }
    let base = match lim_of(k) {
        Some((lo, hi)) => { let n = js_plus(v); let n = if n.is_nan() || n == 0.0 { 0.0 } else { n }; fmt_num(n.max(lo).min(hi)) }
        None => v.to_string(),
    };
    Some(format!("{base}{}", unit_of(k)))
}

/// Rời ô số: giá trị vượt min/max → giá trị đã kẹp (None = giữ nguyên).
pub fn clamp_input(v: &str, min: &str, max: &str) -> Option<String> {
    if v.is_empty() { return None }
    let n = js_plus(v);
    let lo = if min.is_empty() { f64::NEG_INFINITY } else { js_plus(min) };
    let hi = if max.is_empty() { f64::INFINITY } else { js_plus(max) };
    if n.is_finite() && (n < lo || n > hi) { Some(fmt_num(lo.max(hi.min(n)))) } else { None }
}

/// Thuộc tính nhảy số (`data-ca`): chuẩn hoá giá trị nhập → (giá trị hiện lại trong ô, giá trị ghi).
pub fn count_attr(name: &str, is_number: bool, raw: &str) -> (String, Option<String>) {
    let mut v = if is_number { raw.trim().to_string() } else { raw.to_string() };
    if is_number && !v.is_empty() {
        let mut n = js_plus(&v);
        if !n.is_finite() { n = 0.0 }
        let lim = match name { "data-dec" => Some((0.0, 4.0)), "data-dur" => Some((0.0, 20.0)), "data-start" => Some((0.0, 30.0)), _ => None };
        if let Some((lo, hi)) = lim { n = n.max(lo).min(hi) }
        if name == "data-dec" { n = js_round(n) }
        v = fmt_num(n);
    }
    if name == "data-count" && v.is_empty() { v = "0".into() }
    let out = if v.is_empty() { None } else { Some(v.clone()) };
    (v, out)
}

/// Thời lượng chuyển slide mặc định (giây).
pub fn default_trans_dur(t: &str) -> f64 { if t == "slide" || t == "zoom" { 0.6 } else { 0.45 } }

/// Đọc `w`, `h` từ query của edit.html.
pub fn parse_size(q: &str) -> (f64, f64) {
    let (mut w, mut h) = (1920.0, 1080.0);
    for kv in q.trim_start_matches('?').split('&') {
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        let n = v.parse::<f64>().ok().filter(|n| *n > 0.0);
        match (k, n) { ("w", Some(n)) => w = n, ("h", Some(n)) => h = n, _ => {} }
    }
    (w, h)
}

/// Thời gian bắt đầu (ms) của một phần tử nhảy số khi xem thử.
pub fn count_start_ms(start: Option<&str>, delay: Option<&str>) -> f64 {
    match start {
        Some(s) => js_plus(s) * 1000.0,
        None => js_plus(delay.unwrap_or("0")) * 90.0 + 350.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_like_js() {
        assert_eq!(parse_float("12.5px"), 12.5);
        assert_eq!(parse_float(" -3px"), -3.0);
        assert_eq!(parse_float(".5s"), 0.5);
        assert!(parse_float("auto").is_nan());
        assert_eq!(parse_float("1e2x"), 100.0);
        assert_eq!(fmt_num(10.0), "10");
        assert_eq!(fmt_num(0.45), "0.45");
        assert_eq!(fmt_num(-0.0), "0");
        assert_eq!(js_round(-2.5), -2.0);
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_plus(""), 0.0);
        assert!(js_plus("x").is_nan());
    }

    #[test]
    fn hash_matches_edit_crate() {
        // giá trị kiểm chứng bằng hàm hash của crate edit (FNV-1a trên UTF-16)
        assert_eq!(hash_str(""), "ztntfp");
        assert_eq!(hash_str("Một lợi ích"), hash_str("Một lợi ích"));
        assert_ne!(hash_str("a"), hash_str("b"));
        assert_eq!(norm("  a \n\t b  "), "a b");
        assert_eq!(norm("\u{a0}x\u{a0}"), "x");
    }

    #[test]
    fn hash_same_as_edit_crate() {
        for s in ["", "Một lợi ích rõ ràng cho người dùng", "a😀b", "Ý thứ nhất, một dòng ngắn"] { assert_eq!(hash_str(s), edit::hash(s)) }
    }

    #[test]
    fn translate_strings() {
        assert_eq!(parse_t("12px -4.5px"), (12.0, -4.5));
        assert_eq!(parse_t("none"), (0.0, 0.0));
        assert_eq!(parse_t("7px"), (7.0, 0.0));
        assert_eq!(tr_str(0.01, 0.0), None);
        assert_eq!(tr_str(3.4, -2.6).as_deref(), Some("3px -3px"));
        assert_eq!(px(-0.4), "0px");
    }

    #[test]
    fn snapping_to_page_center_and_neighbours() {
        let size = (1000.0, 500.0);
        let r = Rect { x: 447.0, y: 10.0, w: 100.0, h: 40.0 };
        let s = snap_move(Ax::X, &r, &[], 6.0, size).unwrap();
        assert_eq!(s.d, 3.0); // tâm 497 → 500
        let other = Rect { x: 100.0, y: 200.0, w: 50.0, h: 50.0 };
        assert_eq!(snap_edge(Ax::Y, 203.0, &[other], 6.0, size), -3.0);
        assert_eq!(snap_edge(Ax::Y, 300.0, &[other], 6.0, size), 0.0);
        let g = collect_guides(&Rect { x: 450.0, ..r }, &[], None, None, size);
        assert!(g.iter().any(|g| matches!(g, Guide::Line { ax: Ax::X, v, page: true, .. } if *v == 500.0)));
        let html = guides_html(&g);
        assert!(html.contains("gl v pg") && html.contains("left:500px"));
    }

    #[test]
    fn equal_spacing_candidate() {
        // a [0,100] — gap 50 — b [150,250]; kéo c gần [300,400] → hít vào 300 (khoảng hở 50)
        let a = Rect { x: 0.0, y: 0.0, w: 100.0, h: 50.0 };
        let b = Rect { x: 150.0, y: 0.0, w: 100.0, h: 50.0 };
        let c = Rect { x: 303.0, y: 0.0, w: 100.0, h: 50.0 };
        let s = snap_move(Ax::X, &c, &[a, b], 6.0, (2000.0, 1000.0)).unwrap();
        assert_eq!(s.d, -3.0);
        assert!(s.sp.is_some());
        let moved = Rect { x: 300.0, ..c };
        let g = collect_guides(&moved, &[a, b], s.sp.as_ref(), None, (2000.0, 1000.0));
        let gaps: Vec<_> = g.iter().filter(|g| matches!(g, Guide::Gap { .. })).collect();
        assert_eq!(gaps.len(), 2);
        assert!(guides_html(&g).contains("<b>50</b>"));
    }

    #[test]
    fn align_and_distribute() {
        let b = Rect { x: 0.0, y: 0.0, w: 1000.0, h: 500.0 };
        let r = Rect { x: 10.0, y: 20.0, w: 100.0, h: 50.0 };
        assert_eq!(align_delta("c", &r, &b), (440.0, 0.0));
        assert_eq!(align_delta("b", &r, &b), (0.0, 430.0));
        let rs = [Rect { x: 0.0, y: 0.0, w: 10.0, h: 10.0 }, Rect { x: 100.0, y: 0.0, w: 10.0, h: 10.0 }, Rect { x: 20.0, y: 0.0, w: 10.0, h: 10.0 }];
        assert_eq!(distribute_plan(Ax::X, &rs), vec![(2, 30.0)]);
        assert!(distribute_plan(Ax::X, &rs[..2]).is_empty());
        assert_eq!(union_rect(&rs), Rect { x: 0.0, y: 0.0, w: 110.0, h: 10.0 });
    }

    #[test]
    fn names_colours_times() {
        assert_eq!(friendly("H2", |_| false, true), "Tiêu đề");
        assert_eq!(friendly("div", |c| c == "card", false), "Thẻ");
        assert_eq!(friendly("span", |_| false, true), "Chữ");
        assert_eq!(friendly("div", |_| false, false), "Khối");
        assert_eq!(rgb_hex("rgb(255, 0, 16)"), "#ff0010");
        assert_eq!(rgb_hex("rgba(1, 2, 3, 0.5)"), "#010203");
        assert_eq!(rgb_hex("transparent"), "#000000");
        assert_eq!(css_time_ms("0.3s, 1s", 1), 1000.0);
        assert_eq!(css_time_ms("300ms", 3), 300.0);
        assert_eq!(sec2("0.500s"), "0.5");
        assert_eq!(sec2(""), "");
        assert_eq!(share_key(10.0, 1080.0), "dau-trang");
        assert_eq!(share_key(1000.0, 1080.0), "chan-trang");
        assert_eq!(strip_pseudo(".a:hover .b::before"), ".a .b");
        assert_eq!(strip_pseudo("li:nth-child(2n+1)"), "li");
        assert_eq!(strip_pseudo(":hover"), "*");
        assert_eq!(strip_pseudo("a:not(.x)"), "a:not(.x)");
        assert_eq!(strip_trailing_br("ab<br><br>"), "ab");
        assert_eq!(esc("<a \"&\">"), "&lt;a &quot;&amp;&quot;&gt;");
    }

    #[test]
    fn inspector_values() {
        assert_eq!(field_value("width", "120", false).as_deref(), Some("120px"));
        assert_eq!(field_value("width", "", false), None);
        assert_eq!(field_value("transition-duration", "99", false).as_deref(), Some("10s"));
        assert_eq!(field_value("--d", "3", false).as_deref(), Some("3"));
        assert_eq!(field_value("opacity", "50", false).as_deref(), Some("0.5"));
        assert_eq!(field_value("font-weight", "", true), None);
        assert_eq!(field_value("line-height", "1.2", false).as_deref(), Some("1.2"));
        assert_eq!(clamp_input("99", "0", "10").as_deref(), Some("10"));
        assert_eq!(clamp_input("5", "0", "10"), None);
        assert_eq!(count_attr("data-dec", true, "2.6"), ("3".into(), Some("3".into())));
        assert_eq!(count_attr("data-count", true, ""), ("0".into(), Some("0".into())));
        assert_eq!(count_attr("data-prefix", false, ""), (String::new(), None));
        assert_eq!(parse_size("?w=1280&h=720"), (1280.0, 720.0));
        assert_eq!(parse_size(""), (1920.0, 1080.0));
        assert_eq!(fit(1000.0, 600.0, 1920.0, 1080.0, 44.0).0, ((1000.0f64 - 88.0) / 1920.0).min(512.0 / 1080.0));
        assert_eq!(count_start_ms(None, Some("2")), 530.0);
        assert_eq!(count_start_ms(Some("1.5"), None), 1500.0);
    }
}
