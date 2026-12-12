//! Việc chạy nền: chụp ảnh thu nhỏ (Chrome ẩn) và xuất file. Mỗi việc một luồng riêng có
//! tokio runtime; kết quả gửi về app qua kênh, app đọc ở mỗi nhịp `Tick`.

use capture::{Cancel, Capturer, LaunchOpts};
use deck::Deck;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc};
use std::time::UNIX_EPOCH;

pub enum Event {
    /// (mã lượt mở bộ slide, chỉ số slide, ảnh JPEG)
    Thumb(u64, usize, Vec<u8>),
    ThumbError(u64, String),
    ExportProgress(export::Kind, usize, usize),
    ExportDone(export::Kind, Result<PathBuf, String>),
}

fn hash<T: Hash>(t: T) -> String { let mut h = DefaultHasher::new(); t.hash(&mut h); format!("{:016x}", h.finish()) }

/// File đệm của ảnh thu nhỏ: đổi khi slide đổi (theo thời điểm sửa và cỡ file).
pub fn thumb_path(cache: &Path, d: &Deck, i: usize) -> Option<PathBuf> {
    let s = d.slides.get(i)?;
    let m = std::fs::metadata(d.root.join(&s.file)).ok();
    let stamp = m.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0);
    let len = m.map(|m| m.len()).unwrap_or(0);
    Some(cache.join("thumbs").join(hash(&d.root)).join(format!("{}.jpg", hash((&s.file, stamp, len, d.size)))))
}

/// Ảnh còn thiếu trong đệm → chụp nền. Trả về token để huỷ khi đổi bộ slide.
pub fn thumbnails(gen: u64, deck: Arc<Deck>, cache: PathBuf, missing: Vec<usize>, tx: mpsc::Sender<Event>) -> Cancel {
    let cancel = Cancel::new();
    if missing.is_empty() { return cancel }
    let c = cancel.clone();
    std::thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build() { Ok(r) => r, Err(e) => { let _ = tx.send(Event::ThumbError(gen, e.to_string())); return } };
        rt.block_on(async move {
            let cap = match Capturer::launch(LaunchOpts::default()).await { Ok(c) => c, Err(e) => { let _ = tx.send(Event::ThumbError(gen, e.to_string())); return } };
            let opts = capture::CaptureOpts { width: Some(480), format: capture::ImageFormat::Jpeg(82), ..capture::CaptureOpts::thumbnail() };
            let tx2 = tx.clone();
            let d2 = deck.clone();
            let r = cap.capture_slides(&deck, &missing, &opts, &c, move |i, r| {
                if let Ok(b) = r {
                    if let Some(p) = thumb_path(&cache, &d2, i) {
                        if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
                        let _ = std::fs::write(&p, &b);
                    }
                    let _ = tx2.send(Event::Thumb(gen, i, b));
                }
            }).await;
            if let Err(e) = r { if !c.is_cancelled() { let _ = tx.send(Event::ThumbError(gen, e.to_string())); } }
            cap.close().await;
        });
    });
    cancel
}

/// Xuất bộ slide ra `out`.
pub fn export(kind: export::Kind, deck: Arc<Deck>, out: PathBuf, tx: mpsc::Sender<Event>) -> Cancel {
    let cancel = Cancel::new();
    let c = cancel.clone();
    std::thread::spawn(move || {
        let rt = match tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build() { Ok(r) => r, Err(e) => { let _ = tx.send(Event::ExportDone(kind, Err(e.to_string()))); return } };
        let r = rt.block_on(async {
            let cap = if kind == export::Kind::Html { None } else {
                Some(Capturer::launch(LaunchOpts::default()).await.map_err(|e| export::ExportError::from(e).to_string())?)
            };
            let tx2 = tx.clone();
            let progress = move |done: usize, total: usize| { let _ = tx2.send(Event::ExportProgress(kind, done, total)); };
            let r = export::export_deck(kind, &deck, &out, cap.as_ref(), &c, &progress).await.map_err(|e| e.to_string());
            if let Some(cap) = cap { cap.close().await; }
            r.map(|_| out.clone())
        });
        let _ = tx.send(Event::ExportDone(kind, r));
    });
    cancel
}
