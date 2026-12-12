//! Xuất bộ slide ra PDF, PowerPoint, một file HTML, hoặc gói .zip (port src/export/*.js của bản Electron).
//!
//! PDF và PowerPoint cần chụp slide bằng Chrome chạy ẩn (crate `capture`); HTML và .zip thì không.

mod html;
mod pdf;
mod pptx;
mod zip;

pub use capture::{Cancel, Capturer, SlideShot};
pub use html::{html, used};
pub use pdf::pdf;
pub use pptx::{pptx, PptxSlide};
pub use zip::{default_zip_path, export_zip};

use deck::Deck;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Pdf,
    Pptx,
    Html,
}

impl Kind {
    pub fn ext(self) -> &'static str {
        match self {
            Kind::Pdf => "pdf",
            Kind::Pptx => "pptx",
            Kind::Html => "html",
        }
    }
}

impl std::str::FromStr for Kind {
    type Err = ExportError;
    fn from_str(s: &str) -> Result<Self, ExportError> {
        match s {
            "pdf" => Ok(Kind::Pdf),
            "pptx" => Ok(Kind::Pptx),
            "html" => Ok(Kind::Html),
            _ => Err(ExportError::BadKind(s.to_string())),
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ExportError {
    #[error("Không xuất được kiểu {0}")]
    BadKind(String),
    #[error("Đã dừng")]
    Stopped,
    #[error("Không tìm thấy Chrome hay Chromium trên máy. Cài Google Chrome để xuất PDF/PowerPoint.")]
    NoChrome,
    #[error("{0}")]
    Capture(capture::CaptureError),
    #[error("Không ghi được file: {0}")]
    Io(#[from] std::io::Error),
}

impl From<capture::CaptureError> for ExportError {
    fn from(e: capture::CaptureError) -> Self {
        match e {
            capture::CaptureError::Stopped => ExportError::Stopped,
            capture::CaptureError::NoChrome => ExportError::NoChrome,
            e => ExportError::Capture(e),
        }
    }
}

/// Tên file gợi ý: tên bộ (bỏ ký tự cấm, tối đa 100 ký tự) hoặc `bo-slide`, kèm đuôi.
pub fn file_name(deck: &Deck, kind: Kind) -> String {
    let clean: String = deck.title.chars().map(|c| if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || (c as u32) < 0x20 { '-' } else { c }).collect();
    let units: Vec<u16> = clean.trim().encode_utf16().take(100).collect();
    let mut name = String::from_utf16_lossy(&units);
    if name.is_empty() {
        name = "bo-slide".into();
    }
    format!("{name}.{}", kind.ext())
}

/// Xuất `deck` ra `out`. `capturer` cần cho PDF/PowerPoint (bỏ qua với HTML).
/// `progress(xong, tổng)` báo sau mỗi slide chụp xong. Ghi ra `out.dang-xuat` rồi đổi tên,
/// lỗi hay bị dừng thì không để lại file dở.
pub async fn export_deck(kind: Kind, deck: &Deck, out: &Path, capturer: Option<&Capturer>, cancel: &Cancel, progress: &(dyn Fn(usize, usize) + Send + Sync)) -> Result<(), ExportError> {
    let tmp = PathBuf::from(format!("{}.dang-xuat", out.display()));
    let r = async {
        match kind {
            Kind::Html => {
                let c = cancel.clone();
                html::html(deck, &tmp, &move || c.is_cancelled()).map_err(|e| if e.kind() == std::io::ErrorKind::Interrupted { ExportError::Stopped } else { e.into() })?;
                progress(deck.slides.len(), deck.slides.len());
            }
            Kind::Pdf | Kind::Pptx => {
                let cap = capturer.ok_or(ExportError::NoChrome)?;
                let pages = cap.capture_export(deck, kind == Kind::Pptx, cancel, progress).await?;
                if cancel.is_cancelled() {
                    return Err(ExportError::Stopped);
                }
                let bytes = if kind == Kind::Pdf {
                    pdf::pdf(&pages, deck.size, &deck.title)
                } else {
                    let slides: Vec<PptxSlide> = pages.iter().zip(&deck.slides).map(|(p, s)| PptxSlide { jpeg: &p.jpeg, boxes: &p.text.boxes, notes: &s.notes }).collect();
                    pptx::pptx(&slides, deck.size, &deck.title)
                };
                std::fs::write(&tmp, bytes)?;
            }
        }
        if cancel.is_cancelled() {
            return Err(ExportError::Stopped);
        }
        std::fs::rename(&tmp, out)?;
        Ok(())
    }
    .await;
    let _ = std::fs::remove_file(&tmp);
    r
}
