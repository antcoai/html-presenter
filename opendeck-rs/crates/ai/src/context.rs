//! Dựng ngữ cảnh gửi AI mỗi lượt, giống nhau cho Claude / ChatGPT / Gemini (chuyển từ src/ai/context.js).
//! Các tầng: ghi nhớ (brief) → tóm tắt lượt cũ → lượt gần đây + nhật ký hành động → dàn ý bộ slide → bàn giao → yêu cầu mới.
//! Kèm "bảng kê" (manifest) cho biết từng tin đã được gửi theo cách nào, để chắc không sót.

use crate::util::{char_len, head, js, js_int, js_num, js_or_empty, norm, slice, truthy};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::sync::LazyLock;

// ───── tin nhắn ─────

/// File đính kèm theo tin người dùng (kind: image | doc | page).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct FileRef {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub kind: String,
}

/// Một phần câu trả lời của AI: t = text | think | tool | note.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Part {
    pub t: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sum: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slides: Option<Vec<i64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ok: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

impl Part {
    pub fn text(t: &str, s: impl Into<String>) -> Self {
        Part { t: t.into(), text: Some(s.into()), ..Default::default() }
    }
}

/// Tin nhắn trong cuộc trò chuyện (role: user | ai). Lưu ra JSON y như bản JS.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Message {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub role: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<FileRef>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parts: Option<Vec<Part>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undone: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<i64>,
    /// trường lạ (bản cũ/mới hơn) giữ nguyên khi lưu lại
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Message {
    pub fn user(id: &str, text: &str) -> Self {
        Message { id: id.into(), role: "user".into(), text: Some(text.into()), ..Default::default() }
    }
    pub fn parts(&self) -> &[Part] {
        self.parts.as_deref().unwrap_or(&[])
    }
    pub fn parts_mut(&mut self) -> &mut Vec<Part> {
        self.parts.get_or_insert_with(Vec::new)
    }
    pub fn state_is(&self, s: &str) -> bool {
        self.state.as_deref() == Some(s)
    }
}

pub fn provider_name(p: &str) -> Option<&'static str> {
    match p {
        "claude" => Some("Claude"),
        "codex" => Some("ChatGPT"),
        "gemini" => Some("Gemini"),
        _ => None,
    }
}

static WS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());

/// Gọn khoảng trắng, cắt còn n ký tự (thêm "…").
pub fn clip(t: &str, n: usize) -> String {
    let t = WS.replace_all(t, " ");
    let t = t.trim();
    if char_len(t) > n { head(t, n - 1) + "…" } else { t.to_string() }
}
fn clipv(v: Option<&Value>, n: usize) -> String {
    clip(&js_or_empty(v), n)
}

/// HTML → chữ thô (bỏ style, thẻ, vài thực thể).
pub fn plain(h: &str) -> String {
    static STYLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<style[\s\S]*?</style>").unwrap());
    static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]*>").unwrap());
    let s = STYLE.replace_all(h, " ");
    let s = TAG.replace_all(&s, " ");
    s.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
}

// ───── nhật ký hành động ─────

/// Công cụ làm đổi bộ slide. Lượt giao việc mà không có cái nào chạy thành công = "chỉ nói không làm".
pub const MUTATING: &[&str] = &["write_slide", "edit_slide", "add_slides", "delete_slides", "move_slide", "set_slides_info", "set_deck_info", "set_theme", "create_deck", "use_image"];

fn head_of(html: &str) -> String {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)class="[^"]*\b(?:h1|h2|head)\b[^"]*"[^>]*>([\s\S]*?)</(?:h\d|div|p|span)"#).unwrap());
    RE.captures(html).map(|c| clip(&plain(&c[1]), 70)).unwrap_or_default()
}
fn nums(v: &[Option<&Value>]) -> Vec<i64> {
    v.iter().filter_map(|x| js_int(*x)).collect()
}

/// Tóm một lần gọi công cụ thành một dòng người đọc hiểu được (không lưu cả HTML). Không bao giờ lỗi.
/// → (các slide liên quan, câu tóm tắt; rỗng nếu công cụ chỉ đọc).
pub fn action_summary(name: &str, input: &Value) -> (Vec<i64>, String) {
    let empty = Map::new();
    let i = input.as_object().unwrap_or(&empty);
    let g = |k: &str| i.get(k);
    let arr = |k: &str| g(k).and_then(Value::as_array).cloned().unwrap_or_default();
    let r = || -> Option<(Vec<i64>, String)> {
        Some(match name {
            "write_slide" => {
                let h = head_of(&js_or_empty(g("html")));
                (nums(&[g("slide")]), format!("làm lại slide {}{}", js(g("slide")), if h.is_empty() { String::new() } else { format!(": “{h}”") }))
            }
            "edit_slide" => {
                let e: Vec<String> = arr("edits")
                    .iter()
                    .take(3)
                    .map(|x| {
                        let f = |k: &str| clip(&plain(&js_or_empty(x.get(k))), 50);
                        format!("“{}” → “{}”", f("old"), f("new"))
                    })
                    .filter(|x| x != "“” → “”")
                    .collect();
                (nums(&[g("slide")]), format!("sửa slide {}{}", js(g("slide")), if e.is_empty() { String::new() } else { format!(": {}", e.join("; ")) }))
            }
            "add_slides" => {
                let l = arr("slides");
                let after = g("after").and_then(|v| match v {
                    Value::Number(n) => n.as_f64(),
                    Value::String(s) => s.trim().parse().ok().or(if s.trim().is_empty() { Some(0.0) } else { None }),
                    Value::Bool(b) => Some(*b as i64 as f64),
                    _ => None,
                });
                let a = after.filter(|f| !f.is_nan()).unwrap_or(0.0) + 1.0;
                let slides = (0..l.len()).map(|k| (a + k as f64) as i64).collect();
                let range = if l.len() > 1 { format!("–{}", js_num(a + l.len() as f64 - 1.0)) } else { String::new() };
                let titles: Vec<String> = l.iter().map(|s| clipv(s.get("title"), 40)).collect();
                (slides, format!("thêm slide {}{range}: {}", js_num(a), titles.join("; ")))
            }
            "delete_slides" => {
                let l = arr("slides");
                let n = nums(&l.iter().map(Some).collect::<Vec<_>>());
                let s = n.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(", ");
                (n, format!("xoá slide {s}"))
            }
            "move_slide" => (nums(&[g("to")]), format!("chuyển slide {} tới vị trí {}", js(g("from")), js(g("to")))),
            "set_slides_info" => {
                let l = arr("items");
                let slides = nums(&l.iter().map(|x| x.get("slide")).collect::<Vec<_>>());
                let mut out = Vec::new();
                for x in l.iter().take(6) {
                    if x.is_null() {
                        return None; // JS: x.slide của null → lỗi → bỏ tóm tắt
                    }
                    let has = |k: &str| x.get(k).is_some_and(|v| !v.is_null());
                    let parts: Vec<String> = [
                        if has("title") { format!("tiêu đề “{}”", clipv(x.get("title"), 40)) } else { String::new() },
                        if has("notes") { "ghi chú".into() } else { String::new() },
                        if truthy(x.get("transition")) { format!("hiệu ứng {}", js(x.get("transition"))) } else { String::new() },
                    ]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect();
                    out.push(format!("slide {} ({})", js(x.get("slide")), parts.join(", ")));
                }
                (slides, format!("đổi {}", out.join("; ")))
            }
            "set_deck_info" => {
                let e: Vec<String> = i.iter().map(|(k, v)| format!("{k} “{}”", clipv(Some(v), 50))).collect();
                (vec![], format!("thông tin bài: {}", e.join(", ")))
            }
            "set_theme" => {
                let e: Vec<String> = g("vars").and_then(Value::as_object).map(|m| m.iter().map(|(k, v)| format!("{k} {}", js(Some(v)))).collect()).unwrap_or_default();
                (vec![], format!("đổi màu cả bộ: {}", e.join(", ")))
            }
            "create_deck" => (vec![], format!("tạo bộ slide mới “{}”", clipv(g("title"), 60))),
            "use_image" => (vec![], format!("đưa ảnh đính kèm {} vào bộ slide", js(g("id")))),
            "update_brief" => {
                let mut l: Vec<String> = ["goal", "audience", "tone", "style"].iter().filter(|k| truthy(g(k))).map(|k| js(g(k))).collect();
                match g("add") {
                    None | Some(Value::Null) | Some(Value::Bool(false)) => {}
                    Some(Value::Array(a)) => l.extend(a.iter().map(|x| x.get("text")).filter(|t| truthy(*t)).map(js)),
                    Some(Value::String(s)) if s.is_empty() => {}
                    _ => return None,
                }
                (vec![], format!("ghi nhớ: {}", clip(&l.join("; "), 150)))
            }
            _ => (vec![], String::new()),
        })
    };
    r().unwrap_or_default()
}

// ───── câu giao việc hay câu hỏi ─────

/// Người dùng đang giao việc trên bộ slide (cần hành động), không phải chỉ hỏi.
pub fn is_task(text: &str) -> bool {
    static VERB: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)(^|[^\p{L}])(làm|tạo|thêm|sửa|đổi|xoá|xóa|chuyển|viết|thay|chèn|bỏ đi|bỏ slide|cập nhật|rút gọn|dịch|căn|tô|in đậm|vẽ|gộp|tách|đặt|áp dụng|sắp xếp|bổ sung|điền|nhấn mạnh|phóng to|thu nhỏ|chỉnh|trình bày lại|làm lại|làm đẹp)([^\p{L}]|$)").unwrap()
    });
    static Q: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\?\s*$").unwrap());
    static PLEASE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(hãy|giúp|nhờ|làm ơn|cho tôi|cho mình)").unwrap());
    let t = text.trim().to_lowercase();
    if t.is_empty() || !VERB.is_match(&t) {
        return false;
    }
    // \b của JS là ranh giới chữ ASCII: sau từ hỏi phải là ký tự khác loại (chữ ASCII ↔ không phải)
    let asks_word = ["tại sao", "vì sao", "sao", "có nên", "nên", "có thể", "liệu"].iter().any(|w| {
        t.starts_with(w) && {
            let last = w.chars().last().unwrap();
            let next = t[w.len()..].chars().next();
            let wc = |c: char| c.is_ascii_alphanumeric() || c == '_';
            wc(last) != next.is_some_and(wc)
        }
    });
    let ask = Q.is_match(&t) || asks_word;
    !ask || PLEASE.is_match(&t)
}

// ───── ghi nhớ của bộ slide (brief) ─────

pub const FIELDS: &[(&str, &str)] = &[("goal", "Mục tiêu"), ("audience", "Người nghe"), ("tone", "Giọng văn"), ("style", "Hình thức, màu sắc")];
pub const KINDS: &[(&str, &str)] = &[("decision", "Đã quyết"), ("constraint", "Ràng buộc"), ("rejected", "Người dùng KHÔNG muốn"), ("todo", "Còn cần người dùng điền")];
pub const BRIEF_MAX: usize = 2000;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct BriefItem {
    pub kind: String,
    pub text: String,
}

/// Ghi nhớ lâu dài của một bộ slide.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Brief {
    pub goal: String,
    pub audience: String,
    pub tone: String,
    pub style: String,
    pub items: Vec<BriefItem>,
}

impl Brief {
    fn field_mut(&mut self, k: &str) -> Option<&mut String> {
        match k {
            "goal" => Some(&mut self.goal),
            "audience" => Some(&mut self.audience),
            "tone" => Some(&mut self.tone),
            "style" => Some(&mut self.style),
            _ => None,
        }
    }
    pub fn field(&self, k: &str) -> &str {
        match k {
            "goal" => &self.goal,
            "audience" => &self.audience,
            "tone" => &self.tone,
            "style" => &self.style,
            _ => "",
        }
    }
}

fn is_kind(k: Option<&Value>) -> bool {
    k.and_then(Value::as_str).is_some_and(|k| KINDS.iter().any(|(x, _)| *x == k))
}

/// Đọc ghi nhớ từ JSON bất kỳ (hỏng thì thành rỗng).
pub fn fix_brief(b: Option<&Value>) -> Brief {
    let mut o = Brief::default();
    if let Some(Value::Object(b)) = b {
        for (k, _) in FIELDS {
            if let Some(Value::String(s)) = b.get(*k) {
                *o.field_mut(k).unwrap() = clip(s, 300);
            }
        }
        if let Some(Value::Array(items)) = b.get("items") {
            o.items = items
                .iter()
                .filter(|x| is_kind(x.get("kind")) && x.get("text").and_then(Value::as_str).is_some_and(|t| !t.trim().is_empty()))
                .map(|x| BriefItem { kind: x["kind"].as_str().unwrap().into(), text: clip(x["text"].as_str().unwrap(), 300) })
                .collect();
        }
    }
    o
}

/// upd: { goal?, audience?, tone?, style?, add?: [{kind,text}], remove?: [chữ hoặc tên trường] } → ghi nhớ mới.
pub fn apply_brief(brief: &Brief, upd: &Value) -> Brief {
    let mut b = fix_brief(Some(&serde_json::to_value(brief).unwrap()));
    for (k, _) in FIELDS {
        if let Some(Value::String(s)) = upd.get(*k) {
            *b.field_mut(k).unwrap() = clip(s, 300);
        }
    }
    for r in upd.get("remove").and_then(Value::as_array).into_iter().flatten() {
        if let Some(f) = r.as_str().and_then(|r| b.field_mut(r)) {
            f.clear();
            continue;
        }
        let n = norm(&js_or_empty(Some(r))).trim().to_string();
        if n.is_empty() {
            continue;
        }
        b.items.retain(|x| {
            let t = norm(&x.text);
            !t.contains(&n) && !n.contains(&t)
        });
    }
    for x in upd.get("add").and_then(Value::as_array).into_iter().flatten() {
        if !is_kind(x.get("kind")) || js_or_empty(x.get("text")).trim().is_empty() {
            continue;
        }
        let t = clip(&js(x.get("text")), 300);
        b.items.retain(|y| norm(&y.text) != norm(&t));
        b.items.push(BriefItem { kind: x["kind"].as_str().unwrap().into(), text: t });
    }
    while !b.items.is_empty() && char_len(&brief_text(&b)) > BRIEF_MAX {
        b.items.remove(0); // quá dài: bỏ mục cũ nhất
    }
    b
}

pub fn brief_text(b: &Brief) -> String {
    let mut out = Vec::new();
    for (k, l) in FIELDS {
        let v = b.field(k);
        if !v.is_empty() {
            out.push(format!("{l}: {v}"));
        }
    }
    for (k, l) in KINDS {
        let items: Vec<String> = b.items.iter().filter(|x| x.kind == *k).map(|x| format!("- {}", x.text)).collect();
        if !items.is_empty() {
            out.push(format!("{l}:\n{}", items.join("\n")));
        }
    }
    out.join("\n")
}

// ───── từng tin thành chữ ─────

/// Đánh số lượt: lượt n = tin người dùng thứ n (tính từ 1) và câu trả lời ngay sau nó.
pub fn turn_numbers(messages: &[Message]) -> Vec<usize> {
    let mut n = 0;
    messages
        .iter()
        .map(|m| {
            if m.role == "user" {
                n += 1;
            }
            n
        })
        .collect()
}

pub fn line(m: &Message, turn: usize) -> String {
    if m.role == "user" {
        let files: Vec<String> = m.files.iter().flatten().map(|f| format!("{}{}", f.name, f.id.as_ref().filter(|i| !i.is_empty()).map(|i| format!(" (mã {i})")).unwrap_or_default())).collect();
        let f = if files.is_empty() { String::new() } else { format!("\n[kèm: {}]", files.join(", ")) };
        return format!("[Lượt {turn}] Người dùng: {}{f}", m.text.as_deref().unwrap_or(""));
    }
    let who = m.provider.as_deref().and_then(provider_name).map(str::to_string).or_else(|| m.account.clone().filter(|a| !a.is_empty())).unwrap_or_else(|| "Trợ lý".into());
    let said: Vec<&str> = m.parts().iter().filter(|p| p.t == "text").map(|p| p.text.as_deref().unwrap_or("").trim()).filter(|t| !t.is_empty()).collect();
    let did: Vec<String> = m
        .parts()
        .iter()
        .filter(|p| p.t == "tool" && (p.sum.as_ref().is_some_and(|s| !s.is_empty()) || p.ok == Some(false)))
        .map(|p| {
            let what = p.sum.clone().filter(|s| !s.is_empty()).or_else(|| p.label.clone()).unwrap_or_else(|| "undefined".into());
            let bad = if p.ok == Some(true) {
                String::new()
            } else {
                format!(" (KHÔNG thành công{})", p.note.as_ref().filter(|n| !n.is_empty()).map(|n| format!(": {}", clip(n, 120))).unwrap_or_default())
            };
            format!("- {what}{bad}")
        })
        .collect();
    let status = if m.undone == Some(true) {
        "[người dùng đã HOÀN TÁC lượt này: mọi thay đổi trên đã bị bỏ, đừng làm lại nếu không được yêu cầu]"
    } else if m.state_is("stop") {
        "[lượt này bị dừng giữa chừng]"
    } else if m.error.as_ref().is_some_and(|e| !e.is_empty()) {
        "[lượt này gặp lỗi, có thể chưa xong]"
    } else {
        ""
    };
    let mut out = vec![format!("Trợ lý ({who}): {}", said.join("\n"))];
    if !did.is_empty() {
        out.push(format!("[{who} đã làm:\n{}]", did.join("\n")));
    }
    if !status.is_empty() {
        out.push(status.into());
    }
    out.join("\n")
}

// ───── tìm lại trong lịch sử (công cụ search_history / read_turn) ─────

#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub turn: usize,
    pub text: String,
}

pub fn search_history(messages: &[Message], query: &str, limit: usize) -> Vec<Found> {
    static SPLIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^\p{L}\p{N}-]+").unwrap());
    let mut words: Vec<String> = Vec::new();
    for w in SPLIT.split(&norm(query)) {
        if char_len(w) >= 2 && !words.iter().any(|x| x == w) {
            words.push(w.to_string());
        }
    }
    if words.is_empty() {
        return vec![];
    }
    let t_nums = turn_numbers(messages);
    let mut hits: Vec<(usize, usize, String)> = Vec::new();
    for (i, m) in messages.iter().enumerate() {
        let t = line(m, t_nums[i]);
        let n = norm(&t);
        let score: usize = words.iter().map(|w| n.matches(w.as_str()).count()).sum();
        if score == 0 {
            continue;
        }
        let first = words.iter().filter_map(|w| n.find(w.as_str()).map(|b| char_len(&n[..b]))).min().unwrap_or(0);
        let at = first.saturating_sub(120);
        let len = char_len(&t);
        let text = format!("{}{}{}", if at > 0 { "…" } else { "" }, slice(&t, at, at + 400), if len > at + 400 { "…" } else { "" });
        hits.push((t_nums[i], score, text));
    }
    hits.sort_by(|a, b| b.1.cmp(&a.1)); // ổn định như Array.sort
    hits.into_iter().take(limit).map(|(turn, _, text)| Found { turn, text }).collect()
}

pub fn turn_of(messages: &[Message], n: usize) -> Option<String> {
    let t = turn_numbers(messages);
    let lines: Vec<String> = messages.iter().enumerate().filter(|(i, _)| t[*i] == n).map(|(_, m)| line(m, n)).collect();
    if lines.is_empty() { None } else { Some(head(&lines.join("\n\n"), 20000)) }
}

// ───── dàn ý bộ slide ─────

/// Dàn ý gọn: (tên bài, [(tiêu đề, có ghi chú?)]).
pub fn outline_of(title: &str, slides: &[(String, bool)], max: usize) -> String {
    let mut out = format!("“{}”, {} slide:", clip(title, 80), slides.len());
    for (i, (t, has_notes)) in slides.iter().enumerate() {
        let l = format!("\n{}. {}{}", i + 1, clip(t, 70), if *has_notes { "" } else { " (chưa có ghi chú)" });
        if char_len(&out) + char_len(&l) > max - 30 {
            out += &format!("\n… và {} slide nữa (get_deck để xem đủ)", slides.len() - i);
            break;
        }
        out += &l;
    }
    out
}

// ───── dựng gói ngữ cảnh ─────

pub const FULL: usize = 40000;
pub const SHORT: usize = 8000;
pub const SUMMARIZE_AT: usize = 30000;

/// Bản tóm tắt các lượt cũ: `upto` = id tin đầu tiên CHƯA được tóm.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Summary {
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub upto: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Chars {
    pub brief: usize,
    pub summary: usize,
    pub short: usize,
    pub verbatim: usize,
    pub outline: usize,
    pub all: usize,
}

/// Bảng kê: tin nào gửi theo cách nào.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub total: usize,
    pub summary_upto: usize,
    pub short_from: usize,
    pub verbatim_from: usize,
    pub dropped: usize,
    pub handoff: bool,
    pub chars: Chars,
    pub covered: bool,
    pub need_summary: bool,
}

#[derive(Debug, Clone, Default)]
pub struct Built {
    pub text: String,
    pub manifest: Manifest,
}

#[derive(Default)]
pub struct ContextInput<'a> {
    /// các tin TRƯỚC yêu cầu này
    pub messages: &'a [Message],
    pub summary: Option<&'a Summary>,
    pub brief: Option<&'a Brief>,
    pub outline: &'a str,
    pub provider: &'a str,
    pub ask: &'a str,
    /// 0 = mặc định (FULL / SHORT)
    pub full: usize,
    pub short: usize,
}

pub fn build_context(c: ContextInput) -> Built {
    let messages = c.messages;
    let full = if c.full == 0 { FULL } else { c.full };
    let short = if c.short == 0 { SHORT } else { c.short };
    let t_nums = turn_numbers(messages);
    let mut start = 0usize;
    if let Some(s) = c.summary.filter(|s| !s.upto.is_empty()) {
        start = messages.iter().position(|m| m.id == s.upto).unwrap_or(0);
    }
    let (mut verb, mut shrt) = (Vec::new(), Vec::new());
    let (mut v_chars, mut s_chars) = (0usize, 0usize);
    let mut i = messages.len() as isize - 1;
    while i >= start as isize {
        let t = head(&line(&messages[i as usize], t_nums[i as usize]), 10000);
        let n = char_len(&t);
        if v_chars + n > full {
            break;
        }
        v_chars += n;
        verb.insert(0, t);
        i -= 1;
    }
    let verbatim_from = (i + 1) as usize;
    while i >= start as isize {
        let mut t = line(&messages[i as usize], t_nums[i as usize]);
        if char_len(&t) > 300 {
            t = head(&t, 300) + "…";
        }
        let n = char_len(&t);
        if s_chars + n > short {
            break;
        }
        s_chars += n;
        shrt.insert(0, t);
        i -= 1;
    }
    let short_from = (i + 1) as usize;
    let dropped = short_from - start;

    let b_text = c.brief.map(brief_text).unwrap_or_default();
    let s_text = c.summary.map(|s| s.text.clone()).unwrap_or_default();
    let prev = messages.iter().rev().find(|m| m.role == "ai" && m.provider.as_ref().is_some_and(|p| !p.is_empty()));
    let handoff = match prev {
        Some(p) if !c.provider.is_empty() && p.provider.as_deref() != Some(c.provider) => {
            let pp = p.provider.as_deref().unwrap();
            format!(
                "(Lượt trước do {} làm. Giờ bạn ({}) tiếp quản: dựa vào phần ghi nhớ và nhật ký \"đã làm\" ở trên, đừng làm lại việc đã xong.)",
                provider_name(pp).unwrap_or(pp),
                provider_name(c.provider).unwrap_or(c.provider)
            )
        }
        _ => String::new(),
    };
    let any = !messages.is_empty() || !b_text.is_empty();
    let mut blocks: Vec<String> = Vec::new();
    if any {
        blocks.push("Ngữ cảnh do app giữ, đầy đủ và đáng tin. Các câu \"Trợ lý\" là của bạn hoặc của AI khác làm trước bạn. Bộ slide có thể đã đổi sau đó: trạng thái thật ở <bo-slide-hien-tai> và get_deck.".into());
    }
    if !b_text.is_empty() {
        blocks.push(format!("<ghi-nho>\n{b_text}\n</ghi-nho>"));
    }
    if !s_text.is_empty() {
        blocks.push(format!("<tom-tat-cac-luot-truoc>\n{s_text}\n</tom-tat-cac-luot-truoc>"));
    }
    if !messages.is_empty() {
        let note = if dropped > 0 { format!("(còn {dropped} tin cũ hơn không ghi ở đây: dùng search_history hoặc read_turn nếu cần)\n\n") } else { String::new() };
        let all: Vec<String> = shrt.into_iter().chain(verb).collect();
        blocks.push(format!("<cuoc-tro-chuyen>\n{note}{}\n</cuoc-tro-chuyen>", all.join("\n\n")));
    }
    if any && !c.outline.is_empty() {
        blocks.push(format!("<bo-slide-hien-tai>\n{}\n</bo-slide-hien-tai>", c.outline));
    }
    if !handoff.is_empty() {
        blocks.push(handoff.clone());
    }
    let text = if blocks.is_empty() { c.ask.to_string() } else { format!("{}\n\nYêu cầu mới:\n{}", blocks.join("\n\n"), c.ask) };

    let counted = start + dropped + (verbatim_from - short_from) + (messages.len() - verbatim_from);
    Built {
        manifest: Manifest {
            total: messages.len(),
            summary_upto: start,
            short_from,
            verbatim_from,
            dropped,
            handoff: !handoff.is_empty(),
            chars: Chars { brief: char_len(&b_text), summary: char_len(&s_text), short: s_chars, verbatim: v_chars, outline: if any { char_len(c.outline) } else { 0 }, all: char_len(&text) },
            covered: counted == messages.len() && text.ends_with(c.ask) && (b_text.is_empty() || text.contains(&b_text)),
            need_summary: dropped > 0 || v_chars > SUMMARIZE_AT,
        },
        text,
    }
}

/// Chỗ cắt để tóm tắt: giữ nguyên văn `keep` lượt cuối. → chỉ số tin đầu tiên KHÔNG tóm, hoặc None nếu chưa cần.
pub fn summary_cut(messages: &[Message], from: usize, keep: usize) -> Option<usize> {
    let users: Vec<usize> = messages.iter().enumerate().filter(|(i, m)| m.role == "user" && *i >= from).map(|(i, _)| i).collect();
    (users.len() > keep).then(|| users[users.len() - keep])
}
