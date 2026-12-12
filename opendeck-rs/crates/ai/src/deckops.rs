//! Chỗ nối với app: bộ slide đang mở (`DeckView`), thao tác ghi (`DeckOps`) và chụp ảnh slide (`Screenshotter`).
//! App cắm crate `edit` (khối dùng chung, lịch sử hoàn tác) và `capture` vào đây; `FileDeck` là bản mặc định
//! chỉ đọc/ghi file y như DeckEditor của bản JS (không lan khối dùng chung data-shared).

use crate::util::{hash, safe_resolve, BoxFut};
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

/// Một slide như loadDeck của bản JS trả về.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SlideView {
    /// đường dẫn tương đối từ gốc bộ, vd "slides/01-bia.html"
    pub file: String,
    pub title: String,
    pub notes: String,
    pub transition: Option<String>,
    pub transition_duration: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeckSource {
    DeckJson,
    ConfigJs,
}

/// Bộ slide đang mở.
#[derive(Debug, Clone, PartialEq)]
pub struct DeckView {
    pub root: PathBuf,
    /// file .zip gốc nếu bộ mở từ zip (khoá của sổ trò chuyện = zip hoặc root)
    pub zip: Option<PathBuf>,
    pub title: String,
    pub size: (u32, u32),
    pub slides: Vec<SlideView>,
    pub source: DeckSource,
}

impl DeckView {
    /// Khoá của sổ trò chuyện.
    pub fn key(&self) -> String {
        self.zip.as_ref().unwrap_or(&self.root).to_string_lossy().into_owned()
    }
}

/// Slide mới cho `add_slides`.
#[derive(Debug, Clone, Default)]
pub struct NewSlide {
    pub rel: String,
    pub html: String,
    pub title: String,
    pub notes: Option<String>,
    pub transition: Option<String>,
}

/// Kết quả ghi lại nguồn một slide.
#[derive(Debug, Clone, Default)]
pub struct SourceWrite {
    /// băm của nội dung mới
    pub v: String,
    /// slide khác đổi theo (khối dùng chung)
    pub also: Vec<String>,
    /// slide có khối chung đã khác nên không đổi theo
    pub skipped: Vec<String>,
}

/// Gọi trước khi đổi/tạo/xoá một file (để hoàn tác cả lượt). Mọi thao tác ghi PHẢI gọi nó cho từng file.
pub type Touch<'a> = &'a mut dyn FnMut(&Path);

/// Thao tác trên bộ slide đang mở (bản JS: DeckEditor + host.deck/open).
pub trait DeckOps: Send + Sync {
    /// Bộ đang mở, hoặc None.
    fn deck(&self) -> Option<DeckView>;
    /// Đường dẫn tuyệt đối của file trong bộ; lỗi nếu ra ngoài bộ.
    fn abs(&self, rel: &str) -> Result<PathBuf, String>;
    /// Thay toàn bộ HTML slide `rel`; `expect` = băm bản người gọi đã đọc (khác thì báo lỗi).
    fn write_source(&self, rel: &str, html: &str, expect: &str, touch: Touch) -> Result<SourceWrite, String>;
    /// Ghi một file bất kỳ trong bộ (deck.json, config.js, deck.css…), có sao lưu.
    fn write_file(&self, abs: &Path, text: &str, touch: Touch) -> Result<(), String>;
    /// Thêm nhiều slide tại vị trí `pos` (0 = đầu).
    fn add_slides(&self, pos: usize, list: &[NewSlide], touch: Touch) -> Result<(), String>;
    /// Xoá slide thứ i (từ 0), file vào thùng rác sao lưu.
    fn delete_slide(&self, i: usize, touch: Touch) -> Result<(), String>;
    fn move_slide(&self, from: usize, to: usize, touch: Touch) -> Result<(), String>;
    /// Đổi title/notes/transition/transitionDuration; giá trị null hoặc "" = bỏ.
    fn slide_meta(&self, i: usize, meta: &Map<String, Value>, touch: Touch) -> Result<(), String>;
    /// Chép ảnh vào assets/img, trả đường dẫn tương đối từ thư mục slide `rel`.
    fn upload(&self, rel: &str, name: &str, bytes: &[u8], touch: Touch) -> Result<String, String>;
    /// Đọc lại bộ slide sau khi file đổi.
    fn reload(&self);
    /// Mở bộ slide ở thư mục `dir` (tạo bộ mới xong thì mở).
    fn open<'a>(&'a self, dir: &'a Path) -> BoxFut<'a, Result<(), String>>;
}

/// Chụp ảnh slide cho AI tự xem lại (bản JS: JPEG rộng 1100px, hiệu ứng ở trạng thái cuối).
pub trait Screenshotter: Send + Sync {
    /// Mỗi file một ảnh PNG/JPEG, None nếu không chụp được.
    fn shoot<'a>(&'a self, deck: &'a DeckView, files: &'a [String]) -> BoxFut<'a, Vec<Option<Vec<u8>>>>;
}

/// Không chụp được gì (khi app chưa cắm crate capture).
pub struct NoScreens;
impl Screenshotter for NoScreens {
    fn shoot<'a>(&'a self, _: &'a DeckView, _: &'a [String]) -> BoxFut<'a, Vec<Option<Vec<u8>>>> {
        Box::pin(async { vec![] })
    }
}

/// Slide nào cần tải lại khi trợ lý đổi các file `abs` (bản JS: aiChanged → kênh 'ai-changed').
pub fn changed_slides(deck: &DeckView, abs: &[PathBuf]) -> Vec<String> {
    let rels: Vec<String> = abs.iter().map(|a| a.strip_prefix(&deck.root).unwrap_or(a).to_string_lossy().replace('\\', "/")).collect();
    let all = rels.iter().any(|r| r.ends_with(".css") || r.ends_with(".js"));
    deck.slides.iter().map(|s| s.file.clone()).filter(|f| all || rels.contains(f)).collect()
}

// ───── đọc bộ slide (loadDeck) ─────

fn html_to_text(s: &str) -> String {
    static BR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<br\s*/?>").unwrap());
    static END: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)</(p|div|li|h\d)>").unwrap());
    static LI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<li[^>]*>").unwrap());
    static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
    static ENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)&[a-z#0-9]+;").unwrap());
    static SP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ \t]+\n").unwrap());
    static NL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\n{3,}").unwrap());
    let s = BR.replace_all(s, "\n");
    let s = END.replace_all(&s, "\n");
    let s = LI.replace_all(&s, "• ");
    let s = TAG.replace_all(&s, "");
    let s = ENT.replace_all(&s, |c: &regex::Captures| {
        match &c[0] {
            "&amp;" => "&",
            "&lt;" => "<",
            "&gt;" => ">",
            "&quot;" => "\"",
            "&#39;" => "'",
            "&nbsp;" => " ",
            o => return o.to_string(),
        }
        .to_string()
    });
    let s = SP.replace_all(&s, "\n");
    NL.replace_all(&s, "\n\n").trim().to_string()
}

pub fn extract_notes(html: &str) -> String {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i)<aside\b[^>]*class\s*=\s*["'][^"']*\bnotes\b[^"']*["'][^>]*>([\s\S]*?)</aside>"#).unwrap());
    RE.captures_iter(html).map(|c| html_to_text(&c[1])).filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n\n")
}

pub fn extract_title(html: &str) -> String {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<title[^>]*>([\s\S]*?)</title>").unwrap());
    static SEP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+[—|–]\s+").unwrap());
    static NUM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\d+\s*[·.\-:]\s*").unwrap());
    let Some(c) = RE.captures(html) else { return String::new() };
    let t = html_to_text(&c[1]);
    let first = SEP.split(&t).next().unwrap_or("").to_string();
    NUM.replace(&first, "").trim().to_string()
}

/// `window.X = <literal>` trong assets/config.js → {X: giá trị}.
pub fn read_window_vars(src: &str) -> Result<Map<String, Value>, String> {
    let mut vars = Map::new();
    let mut from = 0;
    while let Some(off) = src[from..].find("window.") {
        let at = from + off + "window.".len();
        let name: String = src[at..].chars().take_while(|c| c.is_alphanumeric() || *c == '_' || *c == '$').collect();
        let mut i = at + name.len();
        let rest = &src[i..];
        let trimmed = rest.trim_start();
        i += rest.len() - trimmed.len();
        if !trimmed.starts_with('=') || trimmed.starts_with("==") {
            from = i;
            continue;
        }
        let (value, end) = deck::parse_literal(src, i + 1)?;
        vars.insert(name, value);
        from = end;
    }
    Ok(vars)
}

fn find_root(dir: &Path) -> Option<PathBuf> {
    let has = |d: &Path| d.join("deck.json").exists() || d.join("assets").join("config.js").exists();
    if has(dir) {
        return Some(dir.to_path_buf());
    }
    let subs: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter(|e| {
            let n = e.file_name().to_string_lossy().into_owned();
            !n.starts_with('.') && n != "__MACOSX"
        })
        .map(|e| e.path())
        .collect();
    (subs.len() == 1 && has(&subs[0])).then(|| subs[0].clone())
}

/// Đọc bộ slide y như loadDeck của bản JS (có tiêu đề/ghi chú lấy từ HTML, hiệu ứng chuyển).
pub fn load_view(dir_in: &Path) -> Result<DeckView, String> {
    if !dir_in.is_dir() {
        return Err(format!("Không tìm thấy thư mục gói: {}", dir_in.display()));
    }
    let dir = find_root(dir_in).ok_or("Không tìm thấy deck.json trong gói. Thư mục gói cần có deck.json ở gốc (xem hướng dẫn).")?;
    let is_json = dir.join("deck.json").exists();
    let (title, size, raw): (Option<String>, Option<Value>, Vec<Value>) = if is_json {
        let j: Value = std::fs::read_to_string(dir.join("deck.json"))
            .map_err(|e| e.to_string())
            .and_then(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
            .map_err(|e| format!("deck.json không đọc được: {e}"))?;
        let slides = j.get("slides").and_then(Value::as_array).filter(|a| !a.is_empty()).ok_or("deck.json phải có mảng \"slides\" không rỗng.")?;
        let slides = slides.iter().map(|s| if let Value::String(f) = s { serde_json::json!({ "file": f }) } else { s.clone() }).collect();
        (j.get("title").and_then(Value::as_str).map(str::to_string), j.get("size").cloned(), slides)
    } else {
        let code = std::fs::read_to_string(dir.join("assets/config.js")).map_err(|e| e.to_string())?;
        let cfg = read_window_vars(&code).map_err(|e| format!("assets/config.js lỗi: {e}"))?;
        let s = cfg.get("SLIDES").and_then(Value::as_array).filter(|a| !a.is_empty()).ok_or("assets/config.js không khai báo window.SLIDES.")?;
        let slides = s
            .iter()
            .map(|x| {
                let mut o = x.as_object().cloned().unwrap_or_default();
                let f = o.get("file").map(|v| crate::util::js(Some(v))).unwrap_or_else(|| "undefined".into());
                o.insert("file".into(), Value::String(format!("slides/{f}")));
                Value::Object(o)
            })
            .collect();
        (cfg.get("DECK").and_then(|d| d.get("title")).and_then(Value::as_str).map(str::to_string), None, slides)
    };
    let size = size
        .and_then(|v| v.as_array().cloned())
        .filter(|a| a.len() == 2 && a.iter().all(|n| n.as_f64().is_some_and(|f| f > 0.0)))
        .map(|a| (a[0].as_f64().unwrap() as u32, a[1].as_f64().unwrap() as u32))
        .unwrap_or((1920, 1080));
    let mut slides = Vec::new();
    for (i, s) in raw.iter().enumerate() {
        let file = s.get("file").and_then(Value::as_str).filter(|f| !f.is_empty()).ok_or(format!("Slide {} thiếu \"file\".", i + 1))?;
        let abs = safe_resolve(&dir, file).ok_or(format!("Slide {}: đường dẫn \"{file}\" nằm ngoài gói.", i + 1))?;
        let html = std::fs::read_to_string(&abs).map_err(|_| format!("Slide {}: không thấy file \"{file}\".", i + 1))?;
        let rel = abs.strip_prefix(&dir).unwrap_or(&abs).to_string_lossy().replace('\\', "/");
        let title = s.get("title").and_then(Value::as_str).filter(|t| !t.is_empty()).map(str::to_string).unwrap_or_else(|| {
            let t = extract_title(&html);
            if t.is_empty() { format!("Slide {}", i + 1) } else { t }
        });
        let notes = s.get("notes").and_then(Value::as_str).map(str::trim).filter(|n| !n.is_empty()).map(str::to_string).unwrap_or_else(|| extract_notes(&html));
        let transition = s.get("transition").filter(|v| crate::util::truthy(Some(v))).map(|v| crate::util::js(Some(v)));
        let td = s.get("transitionDuration").and_then(|v| v.as_f64().or_else(|| v.as_str().and_then(|x| x.trim().parse().ok()))).filter(|d| *d > 0.0).map(|d| d.min(5.0));
        slides.push(SlideView { file: rel, title: title.trim().to_string(), notes, transition, transition_duration: td });
    }
    let title = title.filter(|t| !t.is_empty()).unwrap_or_else(|| dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    Ok(DeckView { title: title.trim().to_string(), size, slides, source: if is_json { DeckSource::DeckJson } else { DeckSource::ConfigJs }, zip: None, root: dir })
}

// ───── bản mặc định: đọc/ghi file ─────

struct FileState {
    deck: Option<DeckView>,
    backed_up: HashSet<PathBuf>,
    session: String,
}

/// `DeckOps` mặc định chỉ dùng file (như DeckEditor của bản JS, trừ khối dùng chung và lịch sử từng slide).
pub struct FileDeck {
    st: Mutex<FileState>,
}

struct List {
    json: Option<Value>,
    code: String,
    file: PathBuf,
    items: Vec<Map<String, Value>>,
    prefix: &'static str,
}

impl Default for FileDeck {
    fn default() -> Self {
        Self::new()
    }
}

impl FileDeck {
    pub fn new() -> Self {
        FileDeck { st: Mutex::new(FileState { deck: None, backed_up: HashSet::new(), session: chrono::Utc::now().format("%Y%m%d-%H%M%S").to_string() }) }
    }
    /// Mở sẵn một bộ.
    pub fn open_dir(&self, dir: &Path) -> Result<(), String> {
        let d = load_view(dir)?;
        self.st.lock().unwrap().deck = Some(d);
        Ok(())
    }
    /// Đặt thẳng bộ đang mở (None = đóng).
    pub fn set(&self, d: Option<DeckView>) {
        self.st.lock().unwrap().deck = d;
    }
    fn need(&self) -> Result<DeckView, String> {
        self.deck().ok_or_else(|| "Chưa mở bộ slide".to_string())
    }
    fn slide_abs(&self, rel: &str) -> Result<PathBuf, String> {
        if !self.need()?.slides.iter().any(|s| s.file == rel) {
            return Err(format!("Không phải slide của bộ này: {rel}"));
        }
        self.abs(rel)
    }
    fn backup(&self, abs: &Path) {
        let mut st = self.st.lock().unwrap();
        let Some(d) = st.deck.as_ref() else { return };
        if st.backed_up.contains(abs) || !abs.exists() {
            return;
        }
        let dst = d.root.join(".hp-backup").join(&st.session).join(abs.strip_prefix(&d.root).unwrap_or(abs));
        let _ = std::fs::create_dir_all(dst.parent().unwrap());
        let _ = std::fs::copy(abs, dst);
        st.backed_up.insert(abs.to_path_buf());
    }
    fn read_list(&self) -> Result<List, String> {
        let d = self.need()?;
        if d.source == DeckSource::DeckJson {
            let file = d.root.join("deck.json");
            let j: Value = serde_json::from_str(&std::fs::read_to_string(&file).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            let items = j["slides"].as_array().cloned().unwrap_or_default().into_iter().map(|s| if let Value::String(f) = s { Map::from_iter([("file".to_string(), Value::String(f))]) } else { s.as_object().cloned().unwrap_or_default() }).collect();
            return Ok(List { json: Some(j), code: String::new(), file, items, prefix: "" });
        }
        let file = d.root.join("assets").join("config.js");
        let code = std::fs::read_to_string(&file).map_err(|e| e.to_string())?;
        let items = read_window_vars(&code)?.get("SLIDES").and_then(Value::as_array).cloned().unwrap_or_default().into_iter().map(|s| s.as_object().cloned().unwrap_or_default()).collect();
        Ok(List { json: None, code, file, items, prefix: "slides/" })
    }
    fn write_list(&self, l: List, touch: Touch) -> Result<(), String> {
        if let Some(mut j) = l.json {
            j["slides"] = Value::Array(l.items.into_iter().map(Value::Object).collect());
            return self.write_file(&l.file, &(serde_json::to_string_pretty(&j).unwrap() + "\n"), touch);
        }
        static KEY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z_$][\w$]*$").unwrap());
        static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"window\.SLIDES\s*=\s*\[[\s\S]*?\n\s*\];?").unwrap());
        let body = l
            .items
            .iter()
            .map(|s| {
                let kv: Vec<String> = s
                    .iter()
                    .filter(|(_, v)| !v.is_null() && v.as_str() != Some(""))
                    .map(|(k, v)| format!("{}: {}", if KEY.is_match(k) { k.clone() } else { serde_json::to_string(k).unwrap() }, serde_json::to_string(v).unwrap()))
                    .collect();
                format!("  {{ {} }}", kv.join(", "))
            })
            .collect::<Vec<_>>()
            .join(",\n");
        if !RE.is_match(&l.code) {
            return Err("Không tìm thấy khối window.SLIDES = [...] trong assets/config.js".into());
        }
        let out = RE.replace(&l.code, regex::NoExpand(&format!("window.SLIDES = [\n{body}\n];"))).into_owned();
        self.write_file(&l.file, &out, touch)
    }
}

impl DeckOps for FileDeck {
    fn deck(&self) -> Option<DeckView> {
        self.st.lock().unwrap().deck.clone()
    }
    fn abs(&self, rel: &str) -> Result<PathBuf, String> {
        let d = self.need()?;
        safe_resolve(&d.root, rel).ok_or_else(|| format!("Đường dẫn nằm ngoài bộ slide: {rel}"))
    }
    fn write_source(&self, rel: &str, html: &str, expect: &str, touch: Touch) -> Result<SourceWrite, String> {
        let abs = self.slide_abs(rel)?;
        let before = std::fs::read_to_string(&abs).map_err(|e| e.to_string())?;
        if !expect.is_empty() && expect != hash(&before) {
            return Err("Slide vừa được sửa ở nơi khác — đã tải lại bản mới nhất.".into());
        }
        if html != before {
            self.write_file(&abs, html, touch)?;
        }
        Ok(SourceWrite { v: hash(html), ..Default::default() })
    }
    fn write_file(&self, abs: &Path, text: &str, touch: Touch) -> Result<(), String> {
        touch(abs);
        self.backup(abs);
        std::fs::write(abs, text).map_err(|e| e.to_string())
    }
    fn add_slides(&self, pos: usize, list: &[NewSlide], touch: Touch) -> Result<(), String> {
        let mut l = self.read_list()?;
        for s in list {
            let abs = self.abs(&s.rel)?;
            if let Some(p) = abs.parent() {
                let _ = std::fs::create_dir_all(p);
            }
            self.write_file(&abs, &s.html, touch)?;
        }
        let pos = pos.min(l.items.len());
        let new: Vec<Map<String, Value>> = list
            .iter()
            .map(|s| {
                let file = if !l.prefix.is_empty() && s.rel.starts_with(l.prefix) { &s.rel[l.prefix.len()..] } else { &s.rel };
                let mut m = Map::new();
                m.insert("file".into(), file.into());
                m.insert("title".into(), s.title.clone().into());
                if let Some(n) = s.notes.as_ref().filter(|n| !n.is_empty()) {
                    m.insert("notes".into(), n.clone().into());
                }
                if let Some(t) = s.transition.as_ref().filter(|t| !t.is_empty() && *t != "fade") {
                    m.insert("transition".into(), t.clone().into());
                }
                m
            })
            .collect();
        l.items.splice(pos..pos, new);
        self.write_list(l, touch)?;
        self.reload();
        Ok(())
    }
    fn delete_slide(&self, i: usize, touch: Touch) -> Result<(), String> {
        let mut l = self.read_list()?;
        if l.items.len() <= 1 {
            return Err("Bộ slide phải còn ít nhất 1 slide".into());
        }
        if i >= l.items.len() {
            return Err(format!("Không có slide {i}"));
        }
        let it = l.items.remove(i);
        let abs = self.abs(&format!("{}{}", l.prefix, it.get("file").and_then(Value::as_str).unwrap_or("")))?;
        let (root, session) = {
            let st = self.st.lock().unwrap();
            (st.deck.as_ref().unwrap().root.clone(), st.session.clone())
        };
        let trash = root.join(".hp-backup").join(session).join("da-xoa").join(abs.file_name().unwrap_or_default());
        let _ = std::fs::create_dir_all(trash.parent().unwrap());
        touch(&abs);
        if abs.exists() {
            std::fs::rename(&abs, &trash).map_err(|e| e.to_string())?;
        }
        self.write_list(l, touch)?;
        self.reload();
        Ok(())
    }
    fn move_slide(&self, from: usize, to: usize, touch: Touch) -> Result<(), String> {
        let mut l = self.read_list()?;
        if from >= l.items.len() {
            return Err(format!("Không có slide {from}"));
        }
        let it = l.items.remove(from);
        l.items.insert(to.min(l.items.len()), it);
        self.write_list(l, touch)?;
        self.reload();
        Ok(())
    }
    fn slide_meta(&self, i: usize, meta: &Map<String, Value>, touch: Touch) -> Result<(), String> {
        let mut l = self.read_list()?;
        let it = l.items.get_mut(i).ok_or_else(|| format!("Không có slide {i}"))?;
        for k in ["title", "notes", "transition", "transitionDuration"] {
            if let Some(v) = meta.get(k) {
                if v.is_null() || v.as_str() == Some("") {
                    it.shift_remove(k);
                } else {
                    it.insert(k.into(), v.clone());
                }
            }
        }
        self.write_list(l, touch)?;
        self.reload();
        Ok(())
    }
    fn upload(&self, rel: &str, name: &str, bytes: &[u8], touch: Touch) -> Result<String, String> {
        static BAD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^a-zA-Z0-9_-]+").unwrap());
        let dir = self.abs("assets/img")?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let e = crate::util::extname(name);
        let ext: String = if e.is_empty() { ".png".into() } else { e.to_lowercase().chars().filter(|c| *c == '.' || c.is_ascii_lowercase() || c.is_ascii_digit()).collect() };
        let stem = crate::util::basename(name);
        let stem = &stem[..stem.len() - e.len()];
        let folded = crate::util::norm(stem); // bỏ dấu, đ→d, chữ thường
        let base = BAD.replace_all(&folded, "-").trim_matches('-').to_lowercase();
        let base = if base.is_empty() { "anh".to_string() } else { base };
        let mut f = format!("{base}{ext}");
        let mut n = 1;
        while dir.join(&f).exists() {
            n += 1;
            f = format!("{base}-{n}{ext}");
        }
        touch(&dir.join(&f));
        std::fs::write(dir.join(&f), bytes).map_err(|e| e.to_string())?;
        let slide_dir = self.slide_abs(rel)?.parent().unwrap().to_path_buf();
        Ok(relative(&slide_dir, &dir.join(&f)))
    }
    fn reload(&self) {
        let root = self.st.lock().unwrap().deck.as_ref().map(|d| (d.root.clone(), d.zip.clone()));
        if let Some((root, zip)) = root {
            if let Ok(mut d) = load_view(&root) {
                d.zip = zip;
                self.st.lock().unwrap().deck = Some(d);
            }
        }
    }
    fn open<'a>(&'a self, dir: &'a Path) -> BoxFut<'a, Result<(), String>> {
        Box::pin(async move { self.open_dir(dir) })
    }
}

/// path.relative(from, to) với dấu "/".
fn relative(from: &Path, to: &Path) -> String {
    let a: Vec<_> = from.components().collect();
    let b: Vec<_> = to.components().collect();
    let common = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let mut out: Vec<String> = vec!["..".into(); a.len() - common];
    out.extend(b[common..].iter().map(|c| c.as_os_str().to_string_lossy().into_owned()));
    out.join("/")
}
