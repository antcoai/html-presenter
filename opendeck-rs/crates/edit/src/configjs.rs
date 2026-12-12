//! assets/config.js (`window.DECK = {...}; window.SLIDES = [...]`): đọc như DỮ LIỆU (không chạy mã)
//! và ghi lại đúng chỗ. Chuyển từ src/lib/configjs.js.

use crate::dom::js_ws;
use crate::htmledit::{EditError, Result};
use serde_json::{Map, Value};

/// Vị trí ngay sau `window.NAME =` (đầu dòng / sau `;` `}`; `window.` hoặc `self.`), như assignRe của JS.
pub fn assign_at(code: &str, name: &str) -> Option<usize> {
    let b = code.as_bytes();
    let mut best: Option<(usize, usize)> = None;
    for obj in ["window.", "self."] {
        let pat = format!("{obj}{name}");
        let mut from = 0;
        while let Some(k) = code[from..].find(&pat).map(|k| from + k) {
            from = k + 1;
            // trước đó: [ \t]* rồi đầu chuỗi hoặc ; \n \r }
            let mut s = k;
            while s > 0 && matches!(b[s - 1], b' ' | b'\t') { s -= 1 }
            if !(s == 0 || matches!(b[s - 1], b';' | b'\n' | b'\r' | b'}')) { continue }
            let mut j = k + pat.len();
            while let Some(c) = code[j..].chars().next().filter(|c| js_ws(*c)) { j += c.len_utf8() }
            if b.get(j) != Some(&b'=') || b.get(j + 1) == Some(&b'=') { continue }
            let m_start = if s == 0 { 0 } else { s - 1 };
            if best.is_none_or(|(bs, _)| m_start < bs) {
                best = Some((m_start, j + 1));
            }
            break;
        }
    }
    best.map(|(_, e)| e)
}

/// → `{DECK, SLIDES}` (thiếu thì không có khoá), giữ thứ tự khoá như trong file.
pub fn read_config(code: &str) -> Result<Map<String, Value>> {
    let mut out = Map::new();
    for name in ["DECK", "SLIDES"] {
        if let Some(at) = assign_at(code, name) {
            let (v, _) = deck::parse_literal(code, at).map_err(EditError::new)?;
            out.insert(name.to_string(), v);
        }
    }
    Ok(out)
}

fn skip(code: &str, mut j: usize, end: usize) -> usize {
    loop {
        while j < end && code[j..].chars().next().is_some_and(js_ws) { j += code[j..].chars().next().unwrap().len_utf8() }
        if code[j..].starts_with("//") {
            while j < end && code.as_bytes()[j] != b'\n' { j += 1 }
        } else if code[j..].starts_with("/*") {
            j = code[j..].find("*/").map(|k| j + k + 2).unwrap_or(end);
        } else {
            return j;
        }
    }
}

fn ident(s: &str) -> bool {
    let mut cs = s.chars();
    cs.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$') && cs.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
}

/// Đặt `DECK[key] = value` (chữ) trong mã config.js, chỉ thay đúng giá trị đó: phần còn lại
/// (chú thích, căn lề, SLIDES) giữ nguyên. value None/"" → xoá khoá.
pub fn set_deck_value(code: &str, key: &str, value: Option<&str>) -> Result<String> {
    if !ident(key) {
        return Err(EditError::new(format!("Tên khoá không hợp lệ: {key}")));
    }
    let at = assign_at(code, "DECK").ok_or_else(|| EditError::new("assets/config.js không có window.DECK = {...}"))?;
    let mut i = at;
    while code[i..].chars().next().is_some_and(js_ws) { i += code[i..].chars().next().unwrap().len_utf8() }
    if code.as_bytes().get(i) != Some(&b'{') {
        return Err(EditError::new("window.DECK phải là một đối tượng {...}"));
    }
    let open = i;
    let (_, end) = deck::parse_literal(code, open).map_err(EditError::new)?;
    let b = code.as_bytes();
    let mut hit: Option<(usize, usize, usize)> = None;
    let mut last_ve: Option<usize> = None;
    let mut j = open + 1;
    loop {
        j = skip(code, j, end);
        if j + 1 >= end || b[j] == b'}' { break }
        let from = j;
        let name;
        if matches!(b[j], b'"' | b'\'' | b'`') {
            let (v, e) = deck::parse_literal(code, j).map_err(EditError::new)?;
            name = v.as_str().unwrap_or_default().to_string();
            j = e;
        } else {
            let n: String = code[j..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '$').collect();
            if n.is_empty() { return Err(EditError::new("window.DECK có cú pháp không đọc được")) }
            j += n.len();
            name = n;
        }
        j = skip(code, j, end);
        j += 1; // dấu :
        let vs = skip(code, j, end);
        let (_, rend) = deck::parse_literal(code, vs).map_err(EditError::new)?;
        let mut ve = rend;
        while ve > vs && code[..ve].chars().next_back().is_some_and(js_ws) { ve -= code[..ve].chars().next_back().unwrap().len_utf8() }
        if name == key {
            hit = Some((from, vs, ve));
            break;
        }
        last_ve = Some(ve);
        j = skip(code, rend, end);
        if b.get(j) == Some(&b',') { j += 1 }
    }
    let value = value.filter(|v| !v.is_empty());
    let comma_after = |at: usize| -> Option<usize> {
        let mut k = at;
        while code[k..].chars().next().is_some_and(js_ws) { k += code[k..].chars().next().unwrap().len_utf8() }
        (b.get(k) == Some(&b',')).then_some(k + 1 - at)
    };
    if let Some((from, vs, ve)) = hit {
        let Some(v) = value else {
            // xoá cả "key: value," (và dấu phẩy theo sau nếu có)
            let e = ve + comma_after(ve).unwrap_or(0);
            let mut s = from;
            while s > open + 1 && matches!(b[s - 1], b' ' | b'\t') { s -= 1 }
            if b[s - 1] == b'\n' { s -= 1 }
            return Ok(format!("{}{}", &code[..s], &code[e..]));
        };
        return Ok(format!("{}{}{}", &code[..vs], serde_json::to_string(v).unwrap(), &code[ve..]));
    }
    let Some(v) = value else { return Ok(code.to_string()) };
    let lit = serde_json::to_string(v).unwrap();
    let inner = &code[open + 1..end - 1];
    // /\n([ \t]+)\S/
    let mut indent = "  ".to_string();
    let ib = inner.as_bytes();
    for (k, _) in inner.match_indices('\n') {
        let mut e = k + 1;
        while e < ib.len() && matches!(ib[e], b' ' | b'\t') { e += 1 }
        if e > k + 1 && inner[e..].chars().next().is_some_and(|c| !js_ws(c)) {
            indent = inner[k + 1..e].to_string();
            break;
        }
    }
    match last_ve {
        None => {
            let rest = &code[open + 1..];
            let t = rest.trim_start_matches([' ', '\t']);
            let t = t.strip_prefix('\n').unwrap_or(t);
            Ok(format!("{}\n{indent}{key}: {lit}\n{t}", &code[..open + 1]))
        }
        Some(lv) => {
            let (at, sep) = match comma_after(lv) {
                Some(n) => (lv + n, ""),
                None => (lv, ","),
            };
            Ok(format!("{}{sep}\n{indent}{key}: {lit}{}", &code[..at], &code[at..]))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_data_not_code() {
        let c = read_config("// x\nwindow.DECK = { title: 'A\\'b', 'org': \"\\u00e1\", n: -1.5, };\nwindow.SLIDES = [\n  { file: \"1.html\", notes: 'a' + \"b\" }, // c\n];").unwrap();
        assert_eq!(serde_json::to_string(&c).unwrap(), r#"{"DECK":{"title":"A'b","org":"á","n":-1.5},"SLIDES":[{"file":"1.html","notes":"ab"}]}"#);
        for bad in ["window.SLIDES = [process.exit()]", "window.SLIDES = (()=>[])()", "window.SLIDES = [{file: `${1}`}]", "window.SLIDES = [{file: a.b}]"] {
            assert!(read_config(bad).is_err(), "{bad}");
        }
        // không phải phép gán ở đầu câu → bỏ qua
        assert!(read_config("x = window.DECK == 1").unwrap().is_empty());
    }

    #[test]
    fn set_deck_value_in_place() {
        let code = "/* đầu */\nwindow.DECK = {\n  title:    \"A\", // tên\n  org: 'B'\n};\nwindow.SLIDES = [];\n";
        assert_eq!(set_deck_value(code, "title", Some("Báo cáo")).unwrap(), code.replace("\"A\"", "\"Báo cáo\""));
        assert_eq!(set_deck_value(code, "footer", Some("x")).unwrap(), "/* đầu */\nwindow.DECK = {\n  title:    \"A\", // tên\n  org: 'B',\n  footer: \"x\"\n};\nwindow.SLIDES = [];\n");
        assert_eq!(set_deck_value(code, "org", None).unwrap(), "/* đầu */\nwindow.DECK = {\n  title:    \"A\", // tên\n};\nwindow.SLIDES = [];\n");
        assert_eq!(set_deck_value(code, "nope", Some("")).unwrap(), code);
        assert_eq!(set_deck_value("window.DECK = {};", "a", Some("1")).unwrap(), "window.DECK = {\n  a: \"1\"\n};");
        assert!(set_deck_value(code, "bad key", Some("x")).unwrap_err().error.contains("không hợp lệ"));
    }
}
