//! Gamma (thử): tạo bộ slide trên gamma.app từ ô Tạo slide ở trang chủ (ai-home.js), khoá API +
//! mặc định trong hộp Tài khoản AI (connect.js gammaBox).

use super::{App, Msg};
use gamma::{Gamma, GammaConfig, GammaPrefs, GenerateOptions, JobView};
use iced::Task;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::mpsc;

#[derive(Debug, Clone)]
pub enum Gm {
    KeyInput(String),
    SetKey,
    NoKey,
    KeyDone(Result<bool, String>),
    Pref(&'static str, Value),
    Generate,
    Done(Result<JobView, (String, bool)>),
    Open(String),
    OpenFile(String),
    Show(String),
    Cancel(String),
    /// chọn Gamma (true) hay trợ lý AI ở ô Tạo slide
    Select(bool),
}

pub struct GammaUi {
    pub g: Gamma,
    pub has_key: bool,
    pub prefs: GammaPrefs,
    pub err: String,
    pub key_in: String,
    /// ô Tạo slide đang dùng Gamma
    pub selected: bool,
    pub job: Option<JobView>,
    pub busy: bool,
    pub tx: mpsc::Sender<JobView>,
    pub rx: mpsc::Receiver<JobView>,
}

impl GammaUi {
    pub fn new(data: &std::path::Path, decks: &std::path::Path, selected: bool) -> Self {
        let g = Gamma::new(GammaConfig::new(data.to_path_buf(), decks.join("gamma")));
        let (tx, rx) = mpsc::channel();
        GammaUi { has_key: !g.key().is_empty(), prefs: g.prefs(), g, err: String::new(), key_in: String::new(), selected, job: None, busy: false, tx, rx }
    }
}

/// Nhãn trạng thái của một lần tạo (show() của ai-home.js).
pub fn status_text(j: &JobView) -> String {
    match j.status.as_str() {
        "done" => {
            let c = j.credits.as_ref();
            match (c.and_then(|c| c.get("deducted")), c.and_then(|c| c.get("remaining"))) {
                (Some(d), Some(r)) if !d.is_null() => format!("Xong · dùng {d} credit, còn {r}"),
                _ => "Xong".into(),
            }
        }
        "failed" => "Không tạo được".into(),
        "downloading" => "Đang tải file về…".into(),
        _ => format!("Gamma đang tạo… {}s (thường 1–3 phút)", j.secs),
    }
}

impl App {
    /// Cập nhật từ lần tạo đang chạy (gọi trong tick).
    pub(super) fn gamma_poll(&mut self) {
        while let Ok(j) = self.gm.rx.try_recv() {
            if self.gm.job.as_ref().is_some_and(|x| x.id == j.id) || self.gm.job.is_none() {
                if j.status == "done" || j.status == "failed" { self.gm.busy = false }
                self.gm.job = Some(j);
            }
        }
    }

    pub(super) fn gamma_update(&mut self, m: Gm) -> Task<Msg> {
        match m {
            Gm::KeyInput(v) => { self.gm.key_in = v; Task::none() }
            Gm::SetKey | Gm::NoKey => {
                let k = if matches!(m, Gm::NoKey) { String::new() } else { self.gm.key_in.trim().to_string() };
                if k.is_empty() && matches!(m, Gm::SetKey) { return Task::none() }
                self.gm.key_in.clear();
                let g = self.gm.g.clone();
                Task::perform(async move {
                    g.set_key(&k).map_err(|e| e.to_string())?;
                    if !k.is_empty() { g.me().await.map_err(|e| e.to_string())?; }
                    Ok(!g.key().is_empty())
                }, |r| Msg::Gm(Gm::KeyDone(r)))
            }
            Gm::KeyDone(r) => {
                match r { Ok(h) => { self.gm.has_key = h; self.gm.err.clear(); } Err(e) => { self.gm.has_key = !self.gm.g.key().is_empty(); self.gm.err = e; } }
                Task::none()
            }
            Gm::Pref(k, v) => {
                match self.gm.g.set_prefs(&json!({ k: v })) { Ok(p) => { self.gm.prefs = p; self.gm.err.clear(); } Err(e) => self.gm.err = e.to_string() }
                Task::none()
            }
            Gm::Select(on) => {
                self.gm.selected = on;
                self.menu = None;
                self.prefs.set_home_gen_gamma(on);
                self.save_prefs();
                if on && !self.gm.has_key { return self.update(Msg::Ac(super::Ac::Open)) }
                Task::none()
            }
            Gm::Generate => {
                if !self.gm.has_key {
                    self.ai.home_err = Some("Chưa kết nối Gamma. Dán khoá API trong phần Gamma rồi bấm Tạo slide lại.".into());
                    return self.update(Msg::Ac(super::Ac::Open));
                }
                self.ai.home_err = None;
                self.gm.busy = true;
                let text = self.ai_text.text();
                let g = self.gm.g.clone();
                let tx = self.gm.tx.clone();
                Task::perform(async move {
                    g.generate(GenerateOptions { text, ..Default::default() }, move |v| { let _ = tx.send(v); }).await
                        .map_err(|e| (e.to_string(), e.code() == Some("NO_KEY")))
                }, |r| Msg::Gm(Gm::Done(r)))
            }
            Gm::Done(Ok(j)) => { if j.status == "done" || j.status == "failed" { self.gm.busy = false } self.gm.job = Some(j); Task::none() }
            Gm::Done(Err((e, nokey))) => {
                self.gm.busy = false;
                self.ai.home_err = Some(e);
                if nokey { return self.update(Msg::Ac(super::Ac::Open)) }
                Task::none()
            }
            Gm::Open(u) => { if self.gm.g.owns(&u) { let _ = open::that_detached(&u); } else { self.toast("Không mở được link này") } Task::none() }
            Gm::OpenFile(f) => { if self.gm.g.owns(&f) { if let Err(e) = open::that_detached(&f) { self.toast(e.to_string()) } } else { self.toast("Không mở được file này") } Task::none() }
            Gm::Show(f) => {
                if !self.gm.g.owns(&f) { self.toast("Không mở được file này"); return Task::none() }
                let dir = PathBuf::from(&f).parent().map(|p| p.to_path_buf()).unwrap_or_default();
                let _ = open::that_detached(dir);
                Task::none()
            }
            Gm::Cancel(id) => { self.gm.g.cancel(&id); self.gm.busy = false; Task::none() }
        }
    }
}
