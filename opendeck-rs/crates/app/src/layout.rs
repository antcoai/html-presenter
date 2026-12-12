//! Kích thước các vùng (px logic), lấy theo CSS của bản Electron. Giao diện Iced và webview dùng
//! chung số liệu này để webview nằm khớp vào chỗ trống mà Iced chừa ra.

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct R { pub x: f32, pub y: f32, pub w: f32, pub h: f32 }

#[cfg(test)]
impl R {
    pub fn right(&self) -> f32 { self.x + self.w }
    pub fn bottom(&self) -> f32 { self.y + self.h }
}

/// Thanh trên của cửa sổ chính (header.css)
pub const HEADER: f32 = 36.0;
/// Rail biểu tượng bên trái (--rail)
pub const RAIL: f32 = 56.0;
/// Khay ghi chú dưới slide (header.css: 150px)
pub const NOTES: f32 = 150.0;

/// Cột ảnh thu nhỏ: clamp(230px, 17.7vw, 260px)
pub fn side(win_w: f32) -> f32 { (win_w * 0.177).clamp(230.0, 260.0) }

/// Vùng slide xem trước ở màn bộ slide (webview phủ cả vùng, sân khấu tự chừa lề 28px).
pub fn deck_preview(win_w: f32, win_h: f32, side_shown: bool) -> R {
    let x = RAIL + if side_shown { side(win_w) } else { 0.0 };
    R { x, y: HEADER, w: (win_w - x).max(1.0), h: (win_h - HEADER - NOTES).max(1.0) }
}

// ── màn sửa slide (editor.css) ──
/// cột trái: clamp(180px, 16vw, 232px)
pub fn edit_left(win_w: f32) -> f32 { (win_w * 0.16).clamp(180.0, 232.0) }
/// cột phải: clamp(300px, 24vw, 340px)
pub fn edit_right(win_w: f32) -> f32 { (win_w * 0.24).clamp(300.0, 340.0) }
/// hàng thẻ "Thuộc tính | Trợ lý AI"
pub const EDIT_TABS: f32 = 40.0;
/// khung lời đọc (150px + lề dưới 14px)
pub const EDIT_NOTES: f32 = 150.0;
pub const EDIT_STATUS: f32 = 26.0;

/// Webview màn sửa: khung slide (+ bảng thuộc tính khi `with_inspector`).
pub fn edit_view(win_w: f32, win_h: f32, side: bool, with_inspector: bool) -> R {
    let x = if side { edit_left(win_w) } else { 0.0 };
    let right = if with_inspector { 0.0 } else { edit_right(win_w) };
    // có bảng thuộc tính: trang sửa tự vẽ hàng thẻ "Thuộc tính | Trợ lý AI" → phủ cả hàng thẻ
    let top = if with_inspector { HEADER } else { HEADER + EDIT_TABS };
    R { x, y: top, w: (win_w - x - right).max(1.0), h: (win_h - top - EDIT_NOTES - EDIT_STATUS).max(1.0) }
}

// ── màn người trình bày (presenter.css) ──
pub const P_TOP: f32 = 52.0;
pub const P_STRIP: f32 = 112.0;
pub const P_PAD: f32 = 18.0;
pub const P_TOOLS: f32 = 56.0;
pub const P_LABEL: f32 = 23.0;

/// Bề rộng cột phải: minmax(320px, 32%)
pub fn presenter_right_w(win_w: f32) -> f32 { (0.32 * (win_w - 2.0 * P_PAD)).max(320.0).min((win_w - 3.0 * P_PAD - 120.0).max(1.0)) }

/// (slide hiện tại, slide kế tiếp)
pub fn presenter(win_w: f32, win_h: f32) -> (R, R) {
    let rw = presenter_right_w(win_w);
    let lw = (win_w - 3.0 * P_PAD - rw).max(1.0);
    let cur = R { x: P_PAD, y: P_TOP + P_PAD, w: lw, h: (win_h - P_TOP - P_PAD - P_TOOLS - 12.0 - P_STRIP).max(1.0) };
    let next = R { x: 2.0 * P_PAD + lw, y: P_TOP + P_PAD + P_LABEL, w: rw, h: rw * 9.0 / 16.0 };
    (cur, next)
}

/// Cửa sổ chiếu: cả cửa sổ (sân khấu tự căn giữa, viền đen).
pub fn audience(win_w: f32, win_h: f32) -> R { R { x: 0.0, y: 0.0, w: win_w, h: win_h } }

/// Ảnh thu nhỏ trong dải dưới màn người trình bày: cao 112 − 24 − viền.
pub const STRIP_THUMB_H: f32 = 84.0;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn side_column_clamps() {
        assert_eq!(side(1000.0), 230.0);
        assert_eq!(side(1400.0), 247.8);
        assert_eq!(side(3000.0), 260.0);
    }

    #[test]
    fn preview_fills_right_of_side() {
        let r = deck_preview(1280.0, 820.0, true);
        assert_eq!((r.x, r.y), (RAIL + 230.0, HEADER));
        assert_eq!(r.right(), 1280.0);
        assert_eq!(r.bottom(), 820.0 - NOTES);
        assert_eq!(deck_preview(1280.0, 820.0, false).x, RAIL);
    }

    #[test]
    fn presenter_regions_do_not_overlap() {
        for (w, h) in [(1440.0, 860.0), (1000.0, 640.0), (2560.0, 1440.0)] {
            let (c, n) = presenter(w, h);
            assert!(c.right() + P_PAD <= n.x + 0.5, "{w}: {c:?} {n:?}");
            assert!(n.right() <= w - P_PAD + 0.5);
            assert!(c.bottom() <= h - P_STRIP - P_TOOLS + 0.5);
            assert!(n.w >= 320.0);
        }
    }
}
