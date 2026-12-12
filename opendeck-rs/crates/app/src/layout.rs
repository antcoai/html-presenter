//! Toạ độ (logic, px) của các vùng slide. Giao diện Iced và webview dùng chung số liệu này
//! để webview nằm khớp vào chỗ trống mà Iced chừa ra.

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct R { pub x: f32, pub y: f32, pub w: f32, pub h: f32 }

#[cfg(test)]
impl R {
    pub fn bottom(&self) -> f32 { self.y + self.h }
}

pub const TOPBAR: f32 = 56.0;
pub const SIDEBAR: f32 = 264.0;
pub const NOTES: f32 = 168.0;
pub const PAD: f32 = 20.0;
/// tỉ lệ bề ngang dành cho slide hiện tại trong màn người trình bày
pub const PRESENTER_SPLIT: f32 = 0.62;
pub const LABEL: f32 = 28.0;

/// Khung có tỉ lệ `ratio` lớn nhất nằm giữa vùng (x, y, w, h).
pub fn fit(x: f32, y: f32, w: f32, h: f32, ratio: f32) -> R {
    let (w, h) = (w.max(1.0), h.max(1.0));
    let (sw, sh) = if w / h > ratio { (h * ratio, h) } else { (w, w / ratio) };
    R { x: (x + (w - sw) / 2.0).round(), y: (y + (h - sh) / 2.0).round(), w: sw.round(), h: sh.round() }
}

/// Màn xem bộ slide: thanh trên, danh sách bên trái, slide ở giữa, khay ghi chú dưới slide.
pub fn deck_slide(win_w: f32, win_h: f32, ratio: f32) -> R {
    let x = SIDEBAR + PAD;
    let y = TOPBAR + PAD;
    fit(x, y, win_w - x - PAD, win_h - y - NOTES - 2.0 * PAD, ratio)
}

/// Vùng chứa slide (trước khi căn tỉ lệ) ở màn xem: để Iced chừa đúng chỗ.
pub fn deck_stage_height(win_h: f32) -> f32 { (win_h - TOPBAR - NOTES - 3.0 * PAD).max(1.0) }

/// Màn người trình bày: (slide hiện tại, slide kế tiếp).
pub fn presenter(win_w: f32, win_h: f32, ratio: f32) -> (R, R) {
    let left_w = (win_w * PRESENTER_SPLIT).floor();
    let cur = fit(PAD, TOPBAR + PAD + LABEL, left_w - 1.5 * PAD, win_h - TOPBAR - 2.0 * PAD - LABEL, ratio);
    let rx = left_w + PAD / 2.0;
    let rw = win_w - rx - PAD;
    let next = fit(rx, TOPBAR + PAD + LABEL, rw, rw / ratio, ratio);
    (cur, next)
}

/// Cửa sổ chiếu: slide căn giữa, viền đen.
pub fn audience(win_w: f32, win_h: f32, ratio: f32) -> R { fit(0.0, 0.0, win_w, win_h, ratio) }

#[cfg(test)]
mod tests {
    use super::*;
    const R169: f32 = 16.0 / 9.0;

    #[test]
    fn fit_centres_and_keeps_ratio() {
        let r = fit(0.0, 0.0, 1000.0, 1000.0, R169);
        assert_eq!((r.x, r.w), (0.0, 1000.0));
        assert!((r.h - 563.0).abs() <= 1.0 && (r.y - 219.0).abs() <= 1.0);
        let t = fit(0.0, 0.0, 0.0, -5.0, R169); // cửa sổ thu nhỏ hết cỡ: không chia cho 0
        assert!(t.w >= 0.0 && t.h >= 0.0);
    }

    #[test]
    fn deck_slide_stays_inside_stage() {
        for (w, h) in [(1280.0, 800.0), (900.0, 600.0), (2560.0, 1440.0)] {
            let r = deck_slide(w, h, R169);
            assert!(r.x >= SIDEBAR && r.y >= TOPBAR && r.x + r.w <= w && r.bottom() <= h - NOTES - PAD + 0.5, "{w}x{h}: {r:?}");
        }
    }

    #[test]
    fn presenter_regions_do_not_overlap() {
        let (c, n) = presenter(1920.0, 1080.0, R169);
        assert!(c.x + c.w <= n.x, "{c:?} {n:?}");
        assert!(c.w > n.w);
        assert!(n.x + n.w <= 1920.0 - PAD + 0.5);
    }
}
