//! Phiên chỉnh sửa một bộ slide: áp thao tác lên file, hoàn tác/làm lại, sao lưu, quản lý danh
//! sách slide (config.js hoặc deck.json), ảnh tải lên, thư viện component, khối dùng chung.
//! Chuyển từ src/lib/deckedit.js (lớp DeckEditor).

use crate::components::{builtin, Component};
use crate::configjs::{read_config, set_deck_value};
use crate::htmledit::{annotate, apply_op, base36, hash, index, js_num, js_trim, merge_style, outer_of, set_attr, src_info, EditError, Op, Result};
use crate::shared::{self as sh, FileHtml};
use deck::Deck;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashSet};
use std::path::{Component as PC, Path, PathBuf};

/// CSS chèn vào slide khi mở trong trình sửa (`?hpedit`).
pub const EDIT_HEAD: &str = "<style data-hpedit>
[data-a],[data-a] *,.bar-fill,.draw,[data-hp]{transition:none!important}
.kb,.bob,.spin-slow,.pulse,.blob{animation-play-state:paused!important}
[contenteditable=true]{outline:none;cursor:text;caret-color:#d35230}
aside.notes{display:none!important}
</style>";

/// Mốc phiên sao lưu: "YYYYMMDD-HHMMSS" (giờ UTC), như `stamp()` của JS.
pub fn stamp() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let (days, rem) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    // civil_from_days (Howard Hinnant)
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}{m:02}{d:02}-{:02}{:02}{:02}", rem / 3600, rem % 3600 / 60, rem % 60)
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Math.round của JS.
pub fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

fn read(p: &Path) -> Result<String> {
    std::fs::read_to_string(p).map_err(|e| EditError::new(format!("Không đọc được {}: {e}", p.display())))
}

/// Đường dẫn tương đối kiểu "/" từ thư mục `from` tới `to`.
pub fn rel_path(from: &Path, to: &Path) -> String {
    let a: Vec<PC> = from.components().collect();
    let b: Vec<PC> = to.components().collect();
    let k = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let mut parts: Vec<String> = vec!["..".into(); a.len() - k];
    parts.extend(b[k..].iter().map(|c| c.as_os_str().to_string_lossy().into_owned()));
    parts.join("/")
}

// ───────────────────────── kết quả ─────────────────────────

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpsResult {
    /// phần tử nên chọn sau khi sửa
    pub select_id: Option<usize>,
    pub changed: bool,
    /// đổi cấu trúc (xoá/nhân bản/chèn) → tải lại slide
    pub structural: bool,
    /// mã phiên bản mới của file
    pub v: String,
    /// id → [mã chữ, class gốc, style gốc] của phần tử vừa sửa (khi không đổi cấu trúc)
    pub src: BTreeMap<usize, [String; 3]>,
    /// slide khác cũng bị ghi (khối dùng chung)
    pub also: Vec<String>,
    /// slide có khối chung đã sửa riêng nên không đồng bộ
    pub skipped: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct StepResult {
    pub changed: bool,
    pub structural: bool,
    pub also: Vec<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct History {
    pub undo: usize,
    pub redo: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SlideState {
    pub file: String,
    /// "none" | "same" | "diff"
    pub state: &'static str,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SharedInfo {
    pub key: String,
    pub slides: Vec<SlideState>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Suggestion {
    pub sig: String,
    pub label: String,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedChange {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    pub changed: bool,
    pub structural: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub select_id: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub v: Option<String>,
    pub also: Vec<String>,
}

/// Thao tác trên danh sách slide (JSON: `{"action":"move","from":0,"to":2}`).
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum SlideAction {
    /// đặt/xoá title, notes, transition, transitionDuration (null/"" → xoá); khoá không có → giữ
    Meta { i: usize, #[serde(flatten)] set: Map<String, Value> },
    Move { from: usize, to: usize },
    /// file chuyển vào .hp-backup/<phiên>/da-xoa; không xoá được slide cuối cùng
    Delete { i: usize },
    Duplicate { i: usize },
    /// slide trống cùng khung với slide `after`, chèn ngay sau nó
    Add { after: usize },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SlidesResult {
    pub select: Option<usize>,
}

/// Slide thêm hàng loạt (trợ lý AI).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct NewSlide {
    pub rel: String,
    pub html: String,
    pub title: String,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub transition: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct SaveComponent {
    pub rel: String,
    pub id: usize,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub w: Option<f64>,
    #[serde(default)]
    pub h: Option<f64>,
    #[serde(default)]
    pub css: Option<String>,
}

// ───────────────────────── trình sửa ─────────────────────────

#[derive(Debug, Clone)]
struct Entry {
    html: String,
    g: Option<u64>,
}

#[derive(Debug, Default)]
struct Hist {
    undo: Vec<Entry>,
    redo: Vec<Entry>,
    last: Option<String>,
}

impl Hist {
    fn stacks(&mut self, undo: bool) -> (&mut Vec<Entry>, &mut Vec<Entry>) {
        if undo { (&mut self.undo, &mut self.redo) } else { (&mut self.redo, &mut self.undo) }
    }
}

struct List {
    json: Option<Value>,
    code: String,
    items: Vec<Map<String, Value>>,
    prefix: &'static str,
}

/// Hàm gọi trước mỗi lần ghi file.
pub type TouchHook = Box<dyn FnMut(&Path) + Send>;

pub struct Editor {
    deck: Deck,
    components_file: PathBuf,
    hist: Vec<(String, Hist)>,
    backed_up: HashSet<PathBuf>,
    session: String,
    gseq: u64,
    /// gọi trước mỗi lần ghi file (trợ lý AI dùng để biết file nào đổi)
    pub on_touch: Option<TouchHook>,
}

impl Editor {
    /// `components_file`: file JSON lưu component của người dùng (thư mục dữ liệu của app).
    pub fn new(deck: Deck, components_file: impl Into<PathBuf>) -> Self {
        Editor { deck, components_file: components_file.into(), hist: vec![], backed_up: HashSet::new(), session: stamp(), gseq: 0, on_touch: None }
    }
    pub fn open(root: &Path, components_file: impl Into<PathBuf>) -> Result<Self> {
        Ok(Self::new(deck::load(root)?, components_file))
    }
    pub fn deck(&self) -> &Deck {
        &self.deck
    }
    /// Đọc lại bộ slide (sau khi đổi danh sách/cấu hình).
    pub fn reload(&mut self) -> Result<()> {
        self.deck = deck::load(&self.deck.root)?;
        Ok(())
    }
    /// Mốc phiên sao lưu (thư mục .hp-backup/<session>).
    pub fn session(&self) -> &str {
        &self.session
    }

    pub fn abs(&self, rel: &str) -> Result<PathBuf> {
        deck::resolve(&self.deck.root, rel).ok_or_else(|| EditError::new(format!("Đường dẫn nằm ngoài bộ slide: {rel}")))
    }
    fn slide_abs(&self, rel: &str) -> Result<PathBuf> {
        if !self.deck.slides.iter().any(|s| s.file == rel) {
            return Err(EditError::new(format!("Không phải slide của bộ này: {rel}")));
        }
        self.abs(rel)
    }

    // ───── đọc / ghi file ─────
    fn backup(&mut self, abs: &Path) -> Result<()> {
        if self.backed_up.contains(abs) || !abs.exists() {
            return Ok(());
        }
        let rel = abs.strip_prefix(&self.deck.root).unwrap_or(abs);
        let dst = self.deck.root.join(".hp-backup").join(&self.session).join(rel);
        if let Some(p) = dst.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::fs::copy(abs, &dst)?;
        self.backed_up.insert(abs.to_path_buf());
        Ok(())
    }
    fn touch(&mut self, abs: &Path) {
        if let Some(f) = self.on_touch.as_mut() {
            f(abs);
        }
    }
    fn write(&mut self, abs: &Path, text: &str) -> Result<()> {
        self.touch(abs);
        self.backup(abs)?;
        std::fs::write(abs, text)?;
        Ok(())
    }

    /// HTML slide cho trình sửa (có data-hp, CSS chế độ sửa, bản đồ nguồn #hp-src) — `?hpedit`.
    pub fn annotated(&self, rel: &str) -> Result<String> {
        Ok(annotate(&read(&self.abs(rel)?)?, EDIT_HEAD))
    }

    /// Áp thao tác. `v` = mã phiên bản file lúc trình sửa tải slide (#hp-src.v): file đã đổi ở
    /// nơi khác thì từ chối (code STALE).
    pub fn ops(&mut self, rel: &str, ops: &[Op], v: Option<&str>) -> Result<OpsResult> {
        let abs = self.slide_abs(rel)?;
        let before = read(&abs)?;
        if let Some(v) = v.filter(|v| !v.is_empty()) {
            if v != hash(&before) {
                return Err(EditError::stale());
            }
        }
        let mut html = before.clone();
        let mut select_id = None;
        for op in ops {
            (html, select_id) = apply_op(&html, op)?;
        }
        if html == before {
            return Ok(OpsResult { select_id, changed: false, v: hash(&html), ..Default::default() });
        }
        // khối dùng chung bị đổi → đổi theo ở các slide khác
        let (changes, skipped) = sh::propagate(&before, &html, &self.other_slides(rel));
        let also: Vec<String> = changes.iter().map(|c| c.file.clone()).collect();
        let mut list = vec![FileHtml { file: rel.to_string(), html: html.clone() }];
        list.extend(changes);
        self.commit(&list)?;
        let structural = ops.iter().any(Op::is_structural);
        let mut src = BTreeMap::new();
        if !structural {
            let ix = index(&html);
            for o in ops {
                if let Some(&n) = o.id().and_then(|id| ix.list.get(id)) {
                    src.insert(o.id().unwrap(), src_info(&ix.doc, n));
                }
            }
        }
        Ok(OpsResult { select_id, changed: true, structural, v: hash(&html), src, also, skipped: skipped.into_iter().map(|s| s.file).collect() })
    }

    fn other_slides(&self, rel: &str) -> Vec<FileHtml> {
        self.deck
            .slides
            .iter()
            .filter(|s| s.file != rel)
            .filter_map(|s| Some(FileHtml { file: s.file.clone(), html: std::fs::read_to_string(self.abs(&s.file).ok()?).ok()? }))
            .collect()
    }

    fn h(&mut self, rel: &str) -> &mut Hist {
        let i = match self.hist.iter().position(|(f, _)| f == rel) {
            Some(i) => i,
            None => {
                self.hist.push((rel.to_string(), Hist::default()));
                self.hist.len() - 1
            }
        };
        &mut self.hist[i].1
    }

    /// Ghi nhiều slide một lần; >1 file thì gộp thành một bước hoàn tác.
    fn commit(&mut self, list: &[FileHtml]) -> Result<()> {
        let g = if list.len() > 1 {
            self.gseq += 1;
            Some(self.gseq)
        } else {
            None
        };
        for FileHtml { file, html } in list {
            let abs = self.slide_abs(file)?;
            let before = read(&abs)?;
            if before == *html { continue }
            self.write(&abs, html)?;
            let h = self.h(file);
            h.undo.push(Entry { html: before, g });
            h.redo.clear();
            h.last = Some(hash(html));
            if h.undo.len() > 200 {
                h.undo.remove(0);
            }
        }
        Ok(())
    }

    pub fn undo(&mut self, rel: &str) -> Result<StepResult> {
        self.step(rel, true)
    }
    pub fn redo(&mut self, rel: &str) -> Result<StepResult> {
        self.step(rel, false)
    }

    fn step(&mut self, rel: &str, undo: bool) -> Result<StepResult> {
        let abs = self.slide_abs(rel)?;
        if self.h(rel).stacks(undo).0.is_empty() {
            return Ok(StepResult::default());
        }
        let cur = read(&abs)?;
        let h = self.h(rel);
        if h.last.as_ref().is_some_and(|l| *l != hash(&cur)) {
            // file đã bị sửa ngoài trình sửa: hoàn tác sẽ đè mất thay đổi đó → bỏ lịch sử
            h.undo.clear();
            h.redo.clear();
            h.last = None;
            return Err(EditError::new("Slide đã được sửa ở nơi khác nên không hoàn tác tiếp được (lịch sử đã xoá)."));
        }
        let (from, to) = h.stacks(undo);
        let next = from.pop().unwrap();
        to.push(Entry { html: cur, g: next.g });
        h.last = Some(hash(&next.html));
        self.write(&abs, &next.html)?;
        // cùng nhóm (khối dùng chung): hoàn tác luôn các slide kia nếu bước trên cùng thuộc nhóm này
        let mut also = Vec::new();
        if let Some(g) = next.g {
            for k in 0..self.hist.len() {
                let f = self.hist[k].0.clone();
                if f == rel { continue }
                if self.hist[k].1.stacks(undo).0.last().map(|e| e.g) != Some(Some(g)) { continue }
                let Ok(a) = self.slide_abs(&f) else { continue };
                let Ok(c) = read(&a) else { continue };
                let oh = &mut self.hist[k].1;
                if oh.last.as_ref().is_some_and(|l| *l != hash(&c)) { continue } // slide kia đã đổi sau đó
                let (from, to) = oh.stacks(undo);
                let e = from.pop().unwrap();
                to.push(Entry { html: c, g: e.g });
                oh.last = Some(hash(&e.html));
                self.write(&a, &e.html)?;
                also.push(f);
            }
        }
        Ok(StepResult { changed: true, structural: true, also })
    }

    pub fn can_undo(&mut self, rel: &str) -> History {
        let h = self.h(rel);
        History { undo: h.undo.len(), redo: h.redo.len() }
    }

    // ───── khối dùng chung (data-shared) ─────

    fn all_slides(&self) -> Result<Vec<FileHtml>> {
        self.deck.slides.iter().map(|s| Ok(FileHtml { file: s.file.clone(), html: read(&self.abs(&s.file)?)? })).collect()
    }
    fn used_keys(all: &[FileHtml]) -> Vec<String> {
        let mut used: Vec<String> = Vec::new();
        for s in all {
            for k in sh::blocks(&s.html).keys() {
                if !used.contains(k) { used.push(k.clone()) }
            }
        }
        used
    }

    /// Slide nào có khối `key`, bản nào khác bản của slide `rel`.
    pub fn shared_info(&self, rel: &str, key: &str) -> Result<SharedInfo> {
        let all = self.all_slides()?;
        let mine = all.iter().find(|s| s.file == rel).and_then(|m| sh::blocks(&m.html).get(key).cloned());
        let slides = all
            .iter()
            .map(|s| {
                let state = match sh::blocks(&s.html).get(key) {
                    None => "none",
                    Some(o) if mine.as_ref().is_none_or(|b| b.sig == o.sig) => "same",
                    Some(_) => "diff",
                };
                SlideState { file: s.file.clone(), state }
            })
            .collect();
        Ok(SharedInfo { key: key.to_string(), slides })
    }

    /// Gắn khối `id` (con trực tiếp của khung slide) làm khối chung, chép sang mọi slide (bản khác
    /// thì ghi đè). `css`: CSS riêng của slide nguồn đi theo khối.
    pub fn shared_share(&mut self, rel: &str, id: usize, key: Option<&str>, css: Option<&str>, v: Option<&str>) -> Result<SharedChange> {
        let all = self.all_slides()?;
        let used = Self::used_keys(&all);
        let mine = all.iter().find(|s| s.file == rel).ok_or_else(|| EditError::new(format!("Không phải slide của bộ này: {rel}")))?;
        if let Some(v) = v.filter(|v| !v.is_empty()) {
            if v != hash(&mine.html) {
                return Err(EditError::stale());
            }
        }
        let ix = index(&mine.html);
        let node = *ix.list.get(id).ok_or_else(|| EditError::new(format!("Không tìm thấy phần tử #{id}")))?;
        if ix.doc.nodes[node].parent != sh::stage_of(&ix) {
            return Err(EditError::new("Chỉ dùng chung được khối nằm trực tiếp trên slide (chọn khối ngoài cùng, Esc để lên khối cha)."));
        }
        let el = ix.doc.element(node);
        let key = match el.attr("data-shared").filter(|k| !k.is_empty()) {
            Some(k) => k.to_string(),
            None => sh::free_key(key, &used),
        };
        let mut html = set_attr(&mine.html, el, "data-shared", Some(&key));
        let css = js_trim(css.unwrap_or(""));
        if !css.is_empty() && !starts_with_style(&sh::blocks(&html).get(&key).map(|b| b.text.clone()).unwrap_or_default()) {
            let ix2 = index(&html);
            let st = ix2.el(id).map(|e| e.start_tag_end).unwrap_or(0);
            html = format!("{}<style data-shared-css>{}</style>{}", &html[..st], replace_ci(css, "</style", "<\\/style"), &html[st..]);
        }
        let nb = sh::blocks(&html).get(&key).cloned().ok_or_else(|| EditError::new("Không gắn được khối chung"))?;
        let mut changes = vec![FileHtml { file: rel.to_string(), html: html.clone() }];
        for s in &all {
            if s.file == rel { continue }
            let o = sh::blocks(&s.html).get(&key).cloned();
            if o.as_ref().is_some_and(|o| o.sig == nb.sig) { continue }
            let h = match o {
                Some(o) => sh::replace_block(&s.html, &o, &nb.text),
                None => sh::append_to_stage(&s.html, &nb.text)?,
            };
            changes.push(FileHtml { file: s.file.clone(), html: h });
        }
        self.commit(&changes)?;
        Ok(SharedChange { key: Some(key), changed: true, structural: true, select_id: Some(id), v: Some(hash(&html)), also: changes[1..].iter().map(|c| c.file.clone()).collect() })
    }

    /// Xoá khối `key` ở mọi slide.
    pub fn shared_remove_all(&mut self, rel: &str, key: &str) -> Result<SharedChange> {
        let all = self.all_slides()?;
        let changes: Vec<FileHtml> = all.iter().filter_map(|s| sh::blocks(&s.html).get(key).map(|o| FileHtml { file: s.file.clone(), html: sh::remove_block(&s.html, o) })).collect();
        self.commit(&changes)?;
        Ok(SharedChange { changed: !changes.is_empty(), structural: true, also: changes.iter().map(|c| c.file.clone()).filter(|f| f != rel).collect(), ..Default::default() })
    }

    /// Các khối giống hệt nhau ở ≥2 slide, chưa liên kết.
    pub fn shared_suggest(&self) -> Result<Vec<Suggestion>> {
        let all = self.all_slides()?;
        let mut groups: Vec<Suggestion> = Vec::new();
        for s in &all {
            for c in sh::stage_children(&s.html) {
                if c.shared { continue }
                match groups.iter_mut().find(|g| g.sig == c.sig) {
                    Some(g) => {
                        if !g.files.contains(&s.file) { g.files.push(s.file.clone()) }
                    }
                    None => groups.push(Suggestion { sig: c.sig.clone(), label: c.label.clone(), files: vec![s.file.clone()] }),
                }
            }
        }
        Ok(groups.into_iter().filter(|g| g.files.len() >= 2).collect())
    }

    /// Liên kết các khối giống hệt nhau (dấu vân tay `sig`) thành khối chung tên `key`.
    pub fn shared_link(&mut self, rel: &str, sig: &str, key: Option<&str>) -> Result<SharedChange> {
        let all = self.all_slides()?;
        let key = sh::free_key(key, &Self::used_keys(&all));
        let mut changes = Vec::new();
        for s in &all {
            if let Some(c) = sh::stage_children(&s.html).into_iter().find(|x| x.sig == sig && !x.shared) {
                let ix = index(&s.html);
                if let Some(el) = ix.el(c.id) {
                    changes.push(FileHtml { file: s.file.clone(), html: set_attr(&s.html, el, "data-shared", Some(&key)) });
                }
            }
        }
        if changes.len() < 2 {
            return Err(EditError::new("Không còn đủ khối giống nhau để liên kết"));
        }
        self.commit(&changes)?;
        Ok(SharedChange { key: Some(key), changed: true, structural: true, also: changes.iter().map(|c| c.file.clone()).filter(|f| f != rel).collect(), ..Default::default() })
    }

    /// Như `edit:shared` của bản Electron: action info|share|removeAll|suggest|link, args JSON.
    pub fn shared(&mut self, rel: &str, action: &str, a: &Value) -> Result<Value> {
        let s = |k: &str| a.get(k).and_then(Value::as_str);
        let to = |v: &dyn erased::Ser| v.to_value();
        match action {
            "info" => Ok(to(&self.shared_info(rel, s("key").unwrap_or(""))?)),
            "share" => {
                let id = a.get("id").and_then(Value::as_u64).ok_or_else(|| EditError::new("Thiếu id"))? as usize;
                Ok(to(&self.shared_share(rel, id, s("key"), s("css"), s("v"))?))
            }
            "removeAll" => Ok(to(&self.shared_remove_all(rel, s("key").unwrap_or(""))?)),
            "suggest" => Ok(json!({ "list": self.shared_suggest()? })),
            "link" => Ok(to(&self.shared_link(rel, s("sig").unwrap_or(""), s("key"))?)),
            _ => Err(EditError::new(format!("Không hỗ trợ: {action}"))),
        }
    }

    // ───── cấu hình chung DECK (assets/config.js) ─────

    /// Đặt `DECK[key]` (None/"" → xoá). → đã đổi hay chưa.
    pub fn set_deck(&mut self, key: &str, value: Option<&str>) -> Result<bool> {
        if !self.deck.uses_config_js() {
            return Err(EditError::new("Bộ slide này không có assets/config.js"));
        }
        let file = self.deck.root.join("assets").join("config.js");
        let code = read(&file)?;
        let out = set_deck_value(&code, key, value)?;
        read_config(&out)?; // phải còn đọc được
        if out != code {
            self.write(&file, &out)?;
        }
        self.reload()?;
        Ok(out != code)
    }

    /// Nguồn HTML của phần tử id trong slide.
    pub fn source(&self, rel: &str, id: usize) -> Result<String> {
        outer_of(&read(&self.slide_abs(rel)?)?, id)
    }

    // ───── ảnh ─────

    /// Lưu ảnh vào assets/img (tên không dấu, không trùng) → đường dẫn tương đối từ thư mục slide.
    pub fn upload(&mut self, rel: &str, name: &str, bytes: &[u8]) -> Result<String> {
        let dir = self.abs("assets/img")?;
        std::fs::create_dir_all(&dir)?;
        let file_name = name.rsplit(['/', '\\']).next().unwrap_or(name);
        let ext_raw = match file_name.rfind('.') {
            Some(i) if i > 0 => &file_name[i..],
            _ => "",
        };
        let ext: String = (if ext_raw.is_empty() { ".png" } else { ext_raw }).to_lowercase().chars().filter(|c| *c == '.' || c.is_ascii_lowercase() || c.is_ascii_digit()).collect();
        let stem = &file_name[..file_name.len() - ext_raw.len()];
        let stem = sh::strip_marks(stem).replace('đ', "d").replace('Đ', "D");
        let mut slug = String::new();
        let mut run = false;
        for c in stem.chars() {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                slug.push(c);
                run = false;
            } else if !run {
                slug.push('-');
                run = true;
            }
        }
        let base = slug.trim_matches('-').to_lowercase();
        let base = if base.is_empty() { "anh".to_string() } else { base };
        let mut f = format!("{base}{ext}");
        let mut n = 1;
        while dir.join(&f).exists() {
            n += 1;
            f = format!("{base}-{n}{ext}");
        }
        let dst = dir.join(&f);
        self.touch(&dst);
        std::fs::write(&dst, bytes)?;
        let slide_dir = self.slide_abs(rel)?.parent().map(Path::to_path_buf).unwrap_or_default();
        Ok(rel_path(&slide_dir, &dst))
    }

    // ───── danh sách slide ─────

    fn read_list(&self) -> Result<List> {
        let root = &self.deck.root;
        let obj = |v: &Value| match v {
            Value::String(s) => {
                let mut m = Map::new();
                m.insert("file".into(), Value::String(s.clone()));
                m
            }
            Value::Object(o) => o.clone(),
            _ => Map::new(),
        };
        if !self.deck.uses_config_js() {
            let j: Value = serde_json::from_str(&read(&root.join("deck.json"))?).map_err(|e| EditError::new(format!("deck.json không đọc được: {e}")))?;
            let items = j.get("slides").and_then(Value::as_array).map(|a| a.iter().map(obj).collect()).unwrap_or_default();
            return Ok(List { json: Some(j), code: String::new(), items, prefix: "" });
        }
        let code = read(&root.join("assets").join("config.js"))?;
        let items = read_config(&code)?.get("SLIDES").and_then(Value::as_array).map(|a| a.iter().map(obj).collect()).unwrap_or_default();
        Ok(List { json: None, code, items, prefix: "slides/" })
    }

    fn write_list(&mut self, l: List) -> Result<()> {
        let root = self.deck.root.clone();
        if let Some(mut j) = l.json {
            j["slides"] = Value::Array(l.items.into_iter().map(Value::Object).collect());
            return self.write(&root.join("deck.json"), &(serde_json::to_string_pretty(&j).unwrap() + "\n"));
        }
        let key = |k: &str| {
            let ok = k.chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$') && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$');
            if ok { k.to_string() } else { serde_json::to_string(k).unwrap() }
        };
        let body = l
            .items
            .iter()
            .map(|s| {
                let parts: Vec<String> = s.iter().filter(|(_, v)| v.as_str() != Some("")).map(|(k, v)| format!("{}: {}", key(k), serde_json::to_string(v).unwrap())).collect();
                format!("  {{ {} }}", parts.join(", "))
            })
            .collect::<Vec<_>>()
            .join(",\n");
        let (s, e) = find_slides_block(&l.code).ok_or_else(|| EditError::new("Không tìm thấy khối window.SLIDES = [...] trong assets/config.js"))?;
        let out = format!("{}window.SLIDES = [\n{body}\n];{}", &l.code[..s], &l.code[e..]);
        self.write(&root.join("assets").join("config.js"), &out)
    }

    /// Đổi danh sách slide (ghi deck.json hoặc config.js như bản Electron) → slide nên chọn.
    pub fn slides(&mut self, action: SlideAction) -> Result<SlidesResult> {
        let mut l = self.read_list()?;
        let prefix = l.prefix;
        let full = |it: &Map<String, Value>| format!("{prefix}{}", it.get("file").and_then(Value::as_str).unwrap_or(""));
        let n = l.items.len();
        let bad = |i: usize| EditError::new(format!("Không có slide {i}"));
        let select;
        match action {
            SlideAction::Meta { i, set } => {
                let it = l.items.get_mut(i).ok_or_else(|| bad(i))?;
                for k in ["title", "notes", "transition", "transitionDuration"] {
                    let Some(v) = set.get(k) else { continue };
                    if v.is_null() || v.as_str() == Some("") {
                        it.shift_remove(k);
                    } else {
                        it.insert(k.to_string(), v.clone());
                    }
                }
                select = Some(i);
            }
            SlideAction::Move { from, to } => {
                if from >= n { return Err(bad(from)) }
                let it = l.items.remove(from);
                l.items.insert(to.min(l.items.len()), it);
                select = Some(to);
            }
            SlideAction::Delete { i } => {
                if n <= 1 {
                    return Err(EditError::new("Bộ slide phải còn ít nhất 1 slide"));
                }
                if i >= n { return Err(bad(i)) }
                let it = l.items.remove(i);
                let abs = self.abs(&full(&it))?;
                let trash = self.deck.root.join(".hp-backup").join(&self.session).join("da-xoa").join(abs.file_name().unwrap_or_default());
                std::fs::create_dir_all(trash.parent().unwrap())?;
                self.touch(&abs);
                if abs.exists() {
                    std::fs::rename(&abs, &trash)?;
                }
                select = Some(i.min(l.items.len() - 1));
            }
            SlideAction::Duplicate { i } | SlideAction::Add { after: i } => {
                let add = matches!(action, SlideAction::Add { .. });
                let src = l.items.get(i).ok_or_else(|| bad(i))?.clone();
                let src_abs = self.abs(&full(&src))?;
                let dir = src_abs.parent().map(Path::to_path_buf).unwrap_or_default();
                let num = format!("{:02}", i + 2);
                let stem = if add {
                    "slide-moi".to_string()
                } else {
                    let b = src_abs.file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or_default();
                    let b = b.strip_suffix(".html").filter(|x| !x.is_empty()).unwrap_or(&b).to_string();
                    let d = b.bytes().take_while(u8::is_ascii_digit).count();
                    let b = if d > 0 && b.as_bytes().get(d) == Some(&b'-') { b[d + 1..].to_string() } else { b };
                    format!("{b}-ban-sao")
                };
                let mut f = format!("{num}-{stem}.html");
                let mut k = 1;
                while dir.join(&f).exists() {
                    k += 1;
                    f = format!("{num}-{stem}-{k}.html");
                }
                let mut html = read(&src_abs)?;
                if add {
                    html = blank_from(&html);
                }
                let dst = dir.join(&f);
                self.touch(&dst);
                std::fs::write(&dst, html)?;
                let rel = rel_path(&self.deck.root, &dst);
                let file = rel.strip_prefix(prefix).filter(|_| !prefix.is_empty()).unwrap_or(&rel).to_string();
                let mut it = Map::new();
                it.insert("file".into(), Value::String(file));
                let title = if add { "Slide mới".to_string() } else { format!("{} (bản sao)", src.get("title").and_then(Value::as_str).unwrap_or("")) };
                it.insert("title".into(), Value::String(title));
                if let Some(notes) = src.get("notes").filter(|n| !add && n.as_str().is_some_and(|s| !s.is_empty())) {
                    it.insert("notes".into(), notes.clone());
                }
                l.items.insert(i + 1, it);
                select = Some(i + 1);
            }
        }
        self.write_list(l)?;
        self.reload()?;
        Ok(SlidesResult { select })
    }

    /// Như `edit:slides` của bản Electron: action + args JSON.
    pub fn slides_json(&mut self, action: &str, args: &Value) -> Result<SlidesResult> {
        let mut m = args.as_object().cloned().unwrap_or_default();
        m.insert("action".into(), Value::String(action.to_string()));
        let a: SlideAction = serde_json::from_value(Value::Object(m)).map_err(|e| EditError::new(format!("Không hỗ trợ: {action} ({e})")))?;
        self.slides(a)
    }

    /// Thêm nhiều slide một lần tại vị trí `pos` (trợ lý AI).
    pub fn add_slides(&mut self, pos: usize, list: &[NewSlide]) -> Result<()> {
        let mut l = self.read_list()?;
        for s in list {
            let abs = self.abs(&s.rel)?;
            if let Some(p) = abs.parent() {
                std::fs::create_dir_all(p)?;
            }
            self.write(&abs, &s.html)?;
        }
        let prefix = l.prefix;
        let items = list.iter().map(|s| {
            let mut m = Map::new();
            let file = if !prefix.is_empty() && s.rel.starts_with(prefix) { &s.rel[prefix.len()..] } else { &s.rel };
            m.insert("file".into(), Value::String(file.to_string()));
            m.insert("title".into(), Value::String(s.title.clone()));
            if let Some(n) = s.notes.as_ref().filter(|n| !n.is_empty()) {
                m.insert("notes".into(), Value::String(n.clone()));
            }
            if let Some(t) = s.transition.as_ref().filter(|t| !t.is_empty() && *t != "fade") {
                m.insert("transition".into(), Value::String(t.clone()));
            }
            m
        });
        let pos = pos.min(l.items.len());
        l.items.splice(pos..pos, items);
        self.write_list(l)?;
        self.reload()
    }

    /// Nén toàn bộ thư mục bộ slide (trừ .hp-backup, .DS_Store) thành .zip.
    pub fn export_zip(&self, dest: &Path) -> Result<PathBuf> {
        use std::io::Write;
        let _ = std::fs::remove_file(dest);
        let dest_abs = std::path::absolute(dest).unwrap_or_else(|_| dest.to_path_buf());
        let mut files = Vec::new();
        fn walk(root: &Path, rel: &str, dest: &Path, out: &mut Vec<String>) -> std::io::Result<()> {
            let mut es: Vec<_> = std::fs::read_dir(root.join(rel))?.flatten().collect();
            es.sort_by_key(|e| e.file_name());
            for e in es {
                let name = e.file_name().to_string_lossy().into_owned();
                let r = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
                if r == ".hp-backup" || name == ".DS_Store" { continue }
                let t = e.file_type()?;
                if t.is_dir() {
                    walk(root, &r, dest, out)?;
                } else if t.is_file() && root.join(&r) != dest {
                    out.push(r);
                }
            }
            Ok(())
        }
        walk(&self.deck.root, "", &dest_abs, &mut files)?;
        let mut z = zip::ZipWriter::new(std::fs::File::create(dest)?);
        let opt = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for r in files {
            z.start_file(r.as_str(), opt).map_err(|e| EditError::new(e.to_string()))?;
            z.write_all(&std::fs::read(self.deck.root.join(&r))?)?;
        }
        z.finish().map_err(|e| EditError::new(e.to_string()))?;
        Ok(dest.to_path_buf())
    }

    // ───── component ─────

    fn user_components(&self) -> Vec<Component> {
        std::fs::read_to_string(&self.components_file).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
    }
    fn save_user(&self, all: &[Component]) -> Result<()> {
        if let Some(p) = self.components_file.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::fs::write(&self.components_file, serde_json::to_string_pretty(all).unwrap())?;
        Ok(())
    }
    /// Dựng sẵn + của người dùng.
    pub fn components(&self) -> Vec<Component> {
        let mut v = builtin();
        v.extend(self.user_components());
        v
    }
    /// Lưu phần tử `id` của slide `rel` thành component (bỏ định vị cũ).
    pub fn save_component(&mut self, p: &SaveComponent) -> Result<Component> {
        let mut html = self.source(&p.rel, p.id)?;
        let wrapped = format!("<body>{html}</body>");
        let ix = index(&wrapped);
        if let Some(root) = ix.el(0) {
            let mut set = Map::new();
            for (k, v) in [("position", json!("relative")), ("left", Value::Null), ("top", Value::Null), ("right", Value::Null), ("bottom", Value::Null), ("inset", Value::Null), ("translate", Value::Null), ("width", json!("100%")), ("margin", json!("0"))] {
                set.insert(k.into(), v);
            }
            let ns = merge_style(root.attr("style").unwrap_or(""), &set).replace('"', "&quot;");
            let tag = &html[root.start - 6..root.start_tag_end - 6];
            let new_tag = match find_style_attr(tag) {
                Some((s, e)) => format!("{} style=\"{ns}\"{}", &tag[..s], &tag[e..]),
                None => {
                    let ne = 1 + tag[1..].find(|c: char| crate::dom::js_ws(c) || c == '/' || c == '>').unwrap_or(tag.len() - 1);
                    format!("{} style=\"{ns}\"{}", &tag[..ne], &tag[ne..])
                }
            };
            html = format!("{new_tag}{}", &html[tag.len()..]);
        }
        let w = p.w.map(js_round).filter(|w| *w != 0.0 && !w.is_nan()).unwrap_or(600.0);
        let h = p.h.map(js_round).filter(|h| !h.is_nan()).unwrap_or(0.0);
        let item = Component {
            id: format!("u{}", base36(now_ms())),
            name: p.name.clone().filter(|n| !n.is_empty()).unwrap_or_else(|| "Component".into()),
            group: "Của tôi".into(),
            w,
            h: Some(h),
            css: Some(p.css.clone().unwrap_or_default()),
            html,
            builtin: false,
        };
        let mut all = self.user_components();
        all.push(item.clone());
        self.save_user(&all)?;
        Ok(item)
    }
    pub fn delete_component(&mut self, cid: &str) -> Result<()> {
        let all: Vec<Component> = self.user_components().into_iter().filter(|c| c.id != cid).collect();
        self.save_user(&all)
    }
    /// Chèn component `cid` vào phần tử `stage_id` của slide, tại (x, y) toạ độ slide.
    pub fn insert_component(&mut self, rel: &str, stage_id: usize, cid: &str, x: f64, y: f64, v: Option<&str>) -> Result<OpsResult> {
        let c = self.components().into_iter().find(|k| k.id == cid).ok_or_else(|| EditError::new(format!("Không có component {cid}")))?;
        let pos = format!("position:absolute;left:{}px;top:{}px;width:{}px", js_num(js_round(x)), js_num(js_round(y)), js_num(c.w));
        let html = if c.builtin {
            builtin_with_pos(&c.html, &pos)
        } else {
            let css = c.css.as_deref().filter(|s| !s.is_empty()).map(|s| format!("<style>{s}</style>")).unwrap_or_default();
            format!("<div class=\"hp-comp\" data-comp=\"{}\" style=\"{pos}\">{css}{}</div>", c.id, c.html)
        };
        self.ops(rel, &[Op::Insert { id: stage_id, html }], v)
    }

    /// Cổng JSON giống IPC `edit:*` của bản Electron: trả `{ok:true, …}` hoặc
    /// `{ok:false, error, code}`. `args` là danh sách tham số như khi gọi `ipcRenderer.invoke`.
    /// (Thay đổi `changed`/`also` → app tự chụp lại ảnh nhỏ + báo `edited`.)
    pub fn call(&mut self, channel: &str, args: &[Value]) -> Value {
        let r = self.call_inner(channel, args);
        match r {
            Ok(Value::Object(mut m)) => {
                m.shift_insert(0, "ok".into(), Value::Bool(true));
                Value::Object(m)
            }
            Ok(other) => json!({ "ok": true, "value": other }),
            Err(e) => {
                let mut v = json!({ "ok": false, "error": e.error });
                if let Some(c) = e.code {
                    v["code"] = Value::String(c);
                }
                v
            }
        }
    }

    fn call_inner(&mut self, channel: &str, a: &[Value]) -> Result<Value> {
        let arg = |i: usize| a.get(i).cloned().unwrap_or(Value::Null);
        let st = |i: usize| a.get(i).and_then(Value::as_str).map(str::to_string);
        let need = |i: usize| st(i).ok_or_else(|| EditError::new("Thiếu tham số"));
        let to = |v: &dyn erased::Ser| v.to_value();
        let channel = channel.strip_prefix("edit:").unwrap_or(channel);
        match channel {
            "ops" => {
                let ops: Vec<Op> = serde_json::from_value(arg(1)).map_err(|e| EditError::new(format!("Thao tác không hợp lệ: {e}")))?;
                Ok(to(&self.ops(&need(0)?, &ops, st(2).as_deref())?))
            }
            "undo" => Ok(to(&self.undo(&need(0)?)?)),
            "redo" => Ok(to(&self.redo(&need(0)?)?)),
            "history" => Ok(to(&self.can_undo(&need(0)?))),
            "slides" => Ok(to(&self.slides_json(&need(0)?, &arg(1))?)),
            "upload" => {
                let bytes: Vec<u8> = serde_json::from_value(arg(2)).map_err(|e| EditError::new(e.to_string()))?;
                Ok(json!({ "path": self.upload(&need(0)?, &need(1)?, &bytes)? }))
            }
            "components" => Ok(json!({ "list": self.components() })),
            "saveComponent" => {
                let p: SaveComponent = serde_json::from_value(arg(0)).map_err(|e| EditError::new(e.to_string()))?;
                Ok(json!({ "item": self.save_component(&p)? }))
            }
            "deleteComponent" => {
                self.delete_component(&need(0)?)?;
                Ok(json!({}))
            }
            "insertComponent" => {
                let n = |i: usize| a.get(i).and_then(Value::as_f64).unwrap_or(0.0);
                Ok(to(&self.insert_component(&need(0)?, n(1) as usize, &need(2)?, n(3), n(4), st(5).as_deref())?))
            }
            "shared" => self.shared(&need(0)?, &need(1)?, &arg(2)),
            "setDeck" => {
                let changed = self.set_deck(&need(0)?, a.get(1).filter(|v| !v.is_null()).map(crate::htmledit::js_string).as_deref())?;
                Ok(json!({ "changed": changed }))
            }
            "exportZip" => Ok(json!({ "path": self.export_zip(Path::new(&need(0)?))? })),
            _ => Err(EditError::new(format!("Không hỗ trợ: {channel}"))),
        }
    }
}

mod erased {
    pub trait Ser {
        fn to_value(&self) -> serde_json::Value;
    }
    impl<T: serde::Serialize> Ser for T {
        fn to_value(&self) -> serde_json::Value {
            serde_json::to_value(self).unwrap_or_default()
        }
    }
}

/// `/^<[^>]*>\s*<style\b/i`
fn starts_with_style(text: &str) -> bool {
    if !text.starts_with('<') { return false }
    let Some(gt) = text.find('>') else { return false };
    let r = text[gt + 1..].trim_start_matches(crate::dom::js_ws);
    r.len() >= 6 && r[..6].eq_ignore_ascii_case("<style") && !r.as_bytes().get(6).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_')
}

fn replace_ci(s: &str, pat: &str, rep: &str) -> String {
    let lo = s.to_ascii_lowercase();
    let mut out = String::new();
    let mut i = 0;
    while let Some(k) = lo[i..].find(pat).map(|k| i + k) {
        out.push_str(&s[i..k]);
        out.push_str(rep);
        i = k + pat.len();
    }
    out.push_str(&s[i..]);
    out
}

/// `/\sstyle\s*=\s*("[^"]*"|'[^']*')/` → (đầu, cuối) của đoạn khớp.
fn find_style_attr(tag: &str) -> Option<(usize, usize)> {
    let ws = crate::dom::js_ws;
    for (p, c) in tag.char_indices() {
        if !ws(c) { continue }
        let q = p + c.len_utf8();
        if !tag[q..].starts_with("style") { continue }
        let mut j = q + 5;
        j += tag[j..].len() - tag[j..].trim_start_matches(ws).len();
        if !tag[j..].starts_with('=') { continue }
        j += 1;
        j += tag[j..].len() - tag[j..].trim_start_matches(ws).len();
        let quote = tag[j..].chars().next()?;
        if quote != '"' && quote != '\'' { continue }
        if let Some(k) = tag[j + 1..].find(quote) {
            return Some((p, j + 1 + k + 1));
        }
    }
    None
}

/// Component dựng sẵn: thêm style định vị vào thẻ đầu, gộp với style sẵn có của thẻ đó.
fn builtin_with_pos(html: &str, pos: &str) -> String {
    let nl = 1 + html[1..].bytes().take_while(|c| c.is_ascii_alphanumeric()).count();
    if !html.starts_with('<') || nl == 1 {
        return html.to_string();
    }
    let head = format!("{} style=\"{pos}\"", &html[..nl]);
    let rest = &html[nl..];
    // ([^>]*?)\sstyle="([^"]*)"
    let lo = rest.to_ascii_lowercase();
    let mut k = 0;
    while let Some(i) = lo[k..].find("style=\"").map(|i| k + i) {
        k = i + 1;
        if i == 0 { continue }
        let before = &rest[..i];
        let Some(prev) = before.chars().next_back() else { continue };
        if !crate::dom::js_ws(prev) { continue }
        let b = &before[..before.len() - prev.len_utf8()];
        if b.contains('>') { break }
        let vs = i + 7;
        let Some(ve) = rest[vs..].find('"').map(|e| vs + e) else { break };
        return format!("{};{}\"{}{}", &head[..head.len() - 1], &rest[vs..ve], b, &rest[ve + 1..]);
    }
    format!("{head}{rest}")
}

/// Vị trí khối `window.SLIDES = [ … \n ];` (như regex của JS).
fn find_slides_block(code: &str) -> Option<(usize, usize)> {
    let b = code.as_bytes();
    let mut from = 0;
    while let Some(s) = code[from..].find("window.SLIDES").map(|k| from + k) {
        from = s + 1;
        let ws = |mut j: usize| {
            while let Some(c) = code[j..].chars().next().filter(|c| crate::dom::js_ws(*c)) { j += c.len_utf8() }
            j
        };
        let mut j = ws(s + 13);
        if b.get(j) != Some(&b'=') { continue }
        j = ws(j + 1);
        if b.get(j) != Some(&b'[') { continue }
        let mut k = j + 1;
        while let Some(nl) = code[k..].find('\n').map(|x| k + x) {
            let e = ws(nl + 1);
            if b.get(e) == Some(&b']') {
                let end = if b.get(e + 1) == Some(&b';') { e + 2 } else { e + 1 };
                return Some((s, end));
            }
            k = nl + 1;
        }
    }
    None
}

/// Slide trống cùng "khung" với slide nguồn: giữ `<head>`, làm rỗng `.stage`.
pub fn blank_from(html: &str) -> String {
    let ix = index(html);
    let stage = ix.list.iter().map(|&n| ix.doc.element(n)).find(|e| e.has_class("stage"));
    let mut out = html.to_string();
    if let Some((st, (e, _))) = stage.and_then(|s| s.end_tag.map(|t| (s, t))) {
        out = format!(
            "{}\n  <div class=\"kicker\" data-a=\"fade\">Tên phần</div>\n  <div class=\"head\">\n    <h2 class=\"h2\" data-a=\"up\">Tiêu đề slide mới</h2>\n    <p class=\"lead\" data-a=\"up\" style=\"--d:1\">Một câu dẫn ngắn.</p>\n  </div>\n{}",
            &out[..st.start_tag_end],
            &out[e..]
        );
    }
    // CSS riêng của slide nguồn không cần cho slide mới
    let lo = out.to_ascii_lowercase();
    let mut done = false;
    let mut hf = 0;
    'outer: while let Some(h) = lo[hf..].find("<head").map(|k| hf + k) {
        hf = h + 1;
        let mut sf = h + 5;
        while let Some(s) = lo[sf..].find("<style").map(|k| sf + k) {
            sf = s + 1;
            let Some(gt) = lo[s + 6..].find('>').map(|k| s + 6 + k) else { continue };
            if lo[s + 6..gt].contains("data-keep") { continue }
            let Some(ce) = lo[gt + 1..].find("</style>").map(|k| gt + 1 + k + 8) else { continue };
            out = format!("{}<style></style>{}", &out[..s], &out[ce..]);
            done = true;
            break 'outer;
        }
    }
    let _ = done;
    let lo = out.to_ascii_lowercase();
    if let Some(a) = lo.find("<title>") {
        if let Some(e) = lo[a..].find("</title>").map(|k| a + k + 8) {
            out = format!("{}<title>Slide mới</title>{}", &out[..a], &out[e..]);
        }
    }
    out
}
