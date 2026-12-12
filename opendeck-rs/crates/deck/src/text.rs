//! Lấy chữ thuần từ HTML slide: ghi chú `<aside class="notes">`, tiêu đề `<title>`.
//! Chuyển từ src/lib/deck.js (htmlToText, extractNotes, extractTitle).

/// Khoảng trắng theo `\s` của JavaScript.
pub(crate) fn js_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

fn word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// Thay mọi đoạn khớp: `m(lo, i)` trả độ dài đoạn khớp tại i (trên bản chữ thường) hoặc None.
fn replace_all(s: &str, mut m: impl FnMut(&str, &str, usize) -> Option<(usize, String)>) -> String {
    let lo = s.to_ascii_lowercase();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        if let Some((n, rep)) = m(s, &lo, i) {
            out.push_str(&rep);
            i += n;
            continue;
        }
        let c = s[i..].chars().next().unwrap();
        out.push(c);
        i += c.len_utf8();
    }
    out
}

const ENT: [(&str, &str); 6] = [("&amp;", "&"), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&#39;", "'"), ("&nbsp;", " ")];

pub fn html_to_text(s: &str) -> String {
    // <br\s*\/?> → \n
    let s = replace_all(s, |_, lo, i| {
        if !lo[i..].starts_with("<br") { return None }
        let b = lo.as_bytes();
        let mut j = i + 3;
        while j < b.len() && (b[j].is_ascii_whitespace() || b[j] == 0x0b) { j += 1 }
        if b.get(j) == Some(&b'/') { j += 1 }
        (b.get(j) == Some(&b'>')).then(|| (j + 1 - i, "\n".into()))
    });
    // <\/(p|div|li|h\d)> → \n
    let s = replace_all(&s, |_, lo, i| {
        let r = &lo[i..];
        for t in ["</p>", "</div>", "</li>"] {
            if r.starts_with(t) { return Some((t.len(), "\n".into())) }
        }
        let b = r.as_bytes();
        (b.len() >= 5 && &b[..3] == b"</h" && b[3].is_ascii_digit() && b[4] == b'>').then(|| (5, "\n".into()))
    });
    // <li[^>]*> → "• "
    let s = replace_all(&s, |_, lo, i| {
        if !lo[i..].starts_with("<li") { return None }
        lo[i..].find('>').map(|e| (e + 1, "• ".into()))
    });
    // <[^>]+> → ""
    let s = replace_all(&s, |_, lo, i| {
        if !lo[i..].starts_with('<') || lo[i + 1..].starts_with('>') { return None }
        lo[i..].find('>').map(|e| (e + 1, String::new()))
    });
    // &[a-z#0-9]+; → thực thể quen thuộc
    let s = replace_all(&s, |s, lo, i| {
        if !lo[i..].starts_with('&') { return None }
        let b = lo.as_bytes();
        let mut j = i + 1;
        while j < b.len() && (b[j].is_ascii_lowercase() || b[j].is_ascii_digit() || b[j] == b'#') { j += 1 }
        if j == i + 1 || b.get(j) != Some(&b';') { return None }
        let m = &s[i..=j];
        Some((m.len(), ENT.iter().find(|(k, _)| *k == m).map(|(_, v)| v.to_string()).unwrap_or_else(|| m.to_string())))
    });
    // [ \t]+\n → \n
    let s = replace_all(&s, |_, lo, i| {
        let b = lo.as_bytes();
        if !matches!(b[i], b' ' | b'\t') || (i > 0 && matches!(b[i - 1], b' ' | b'\t')) { return None }
        let mut j = i;
        while j < b.len() && matches!(b[j], b' ' | b'\t') { j += 1 }
        (b.get(j) == Some(&b'\n')).then(|| (j + 1 - i, "\n".into()))
    });
    // \n{3,} → \n\n
    let s = replace_all(&s, |_, lo, i| {
        let b = lo.as_bytes();
        let mut j = i;
        while j < b.len() && b[j] == b'\n' { j += 1 }
        (j - i >= 3).then(|| (j - i, "\n\n".into()))
    });
    s.trim_matches(js_ws).to_string()
}

/// Thuộc tính của thẻ có `class="... notes ..."`.
fn has_notes_class(attrs: &str) -> bool {
    let b = attrs.as_bytes();
    let mut from = 0;
    while let Some(k) = attrs[from..].find("class") {
        let k = from + k;
        from = k + 1;
        let mut j = k + 5;
        while j < b.len() && b[j].is_ascii_whitespace() { j += 1 }
        if b.get(j) != Some(&b'=') { continue }
        j += 1;
        while j < b.len() && b[j].is_ascii_whitespace() { j += 1 }
        if !matches!(b.get(j), Some(b'"' | b'\'')) { continue }
        let vs = j + 1;
        let Some(ve) = attrs[vs..].find(['"', '\'']).map(|e| vs + e) else { continue };
        let v = &attrs[vs..ve];
        let mut f = 0;
        while let Some(n) = v[f..].find("notes") {
            let n = f + n;
            let before = n == 0 || !word(v.as_bytes()[n - 1]);
            let after = n + 5 >= v.len() || !word(v.as_bytes()[n + 5]);
            if before && after { return true }
            f = n + 1;
        }
    }
    false
}

/// Ghi chú viết trong slide: `<aside class="notes">…</aside>`.
pub fn extract_notes(html: &str) -> String {
    let lo = html.to_ascii_lowercase();
    let mut parts = Vec::new();
    let mut pos = 0;
    while let Some(a) = lo[pos..].find("<aside").map(|a| pos + a) {
        pos = a + 1;
        if lo.as_bytes().get(a + 6).is_some_and(|&c| word(c)) { continue }
        let Some(gt) = lo[a + 6..].find('>').map(|g| a + 6 + g) else { break };
        if !has_notes_class(&lo[a + 6..gt]) { continue }
        let Some(end) = lo[gt + 1..].find("</aside>").map(|e| gt + 1 + e) else { continue };
        parts.push(html_to_text(&html[gt + 1..end]));
        pos = end + 8;
    }
    parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join("\n\n")
}

/// "05 · Hiệu quả bước đầu — Chợ số Móng Cái" → "Hiệu quả bước đầu"
pub fn extract_title(html: &str) -> String {
    let lo = html.to_ascii_lowercase();
    let Some(a) = lo.find("<title") else { return String::new() };
    let Some(gt) = lo[a..].find('>').map(|g| a + g) else { return String::new() };
    let Some(end) = lo[gt + 1..].find("</title>").map(|e| gt + 1 + e) else { return String::new() };
    let t = html_to_text(&html[gt + 1..end]);
    // cắt ở " — " / " | " / " – " đầu tiên
    let cs: Vec<(usize, char)> = t.char_indices().collect();
    let mut cut = t.len();
    for (k, &(_, c)) in cs.iter().enumerate() {
        if !matches!(c, '—' | '|' | '–') { continue }
        let ws_before = k > 0 && js_ws(cs[k - 1].1);
        let ws_after = cs.get(k + 1).is_some_and(|x| js_ws(x.1));
        if ws_before && ws_after {
            let mut s = k;
            while s > 0 && js_ws(cs[s - 1].1) { s -= 1 }
            cut = cs[s].0;
            break;
        }
    }
    let t = &t[..cut];
    // bỏ số thứ tự đầu: ^\d+\s*[·.\-:]\s*
    let digits = t.bytes().take_while(u8::is_ascii_digit).count();
    let mut out = t;
    if digits > 0 {
        let r = t[digits..].trim_start_matches(js_ws);
        if let Some(c) = r.chars().next().filter(|c| matches!(c, '·' | '.' | '-' | ':')) {
            out = r[c.len_utf8()..].trim_start_matches(js_ws);
        }
    }
    out.trim_matches(js_ws).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn notes_and_title() {
        let h = r#"<html><head><title>05 · Hiệu quả bước đầu — Chợ số</title></head><body>
<aside class="notes">Dòng <b>một</b><br>dòng hai &amp; ba<ul><li>ý</li></ul></aside>
<aside class="x notesy">không</aside><aside data-k=1 class='notes big'>Phần 2</aside></body></html>"#;
        assert_eq!(extract_title(h), "Hiệu quả bước đầu");
        assert_eq!(extract_notes(h), "Dòng một\ndòng hai & ba• ý\n\nPhần 2");
        assert_eq!(extract_title("<title>Bìa | X</title>"), "Bìa");
        assert_eq!(extract_title("<title>2026</title>"), "2026");
        assert_eq!(html_to_text("a  \n\n\n\nb &zz; &lt;"), "a\n\nb &zz; <");
    }
}
