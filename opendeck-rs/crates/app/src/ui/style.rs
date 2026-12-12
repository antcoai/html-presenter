//! Màu, cỡ và kiểu nút lấy theo CSS của bản Electron (header.css, home.css, presenter.css).

use iced::widget::{button, container, svg, text_input, text_editor};
use iced::{border, Background, Border, Color, Font, Shadow, Theme, Vector};

pub const fn rgb(hex: u32) -> Color { Color::from_rgb8((hex >> 16) as u8, (hex >> 8) as u8, hex as u8) }
pub const fn rgba(hex: u32, a: f32) -> Color { let c = rgb(hex); Color { a, ..c } }

// ── giao diện sáng (header.css) ──
pub const INK: Color = rgb(0x1a1c1f);
pub const ICO: Color = rgb(0x6e6f71);
pub const BG: Color = rgb(0xfbfbfb);
pub const HOV: Color = rgb(0xf2f3f3);
pub const HAIR: Color = rgb(0xededed);
pub const MUTED: Color = rgb(0x5a5e66);
pub const MUTED2: Color = rgb(0x6f737b);
pub const LINE: Color = rgb(0xe6e7e9);
pub const LINE2: Color = rgb(0xd3d5d9);
pub const BLUE: Color = rgb(0x2563eb);
pub const BLUE_SOFT: Color = rgb(0xeef3fe);
pub const STAGE: Color = rgb(0xeceef1);
pub const TRAY: Color = rgb(0xe3e6ea);
pub const TRAY_LINE: Color = rgb(0xd7dbe0);
pub const SEL: Color = Color { r: 31.0 / 255.0, g: 30.0 / 255.0, b: 29.0 / 255.0, a: 0.09 };
pub const RED: Color = rgb(0xb42318);

// ── màn người trình bày (presenter.css) ──
pub const P_BG: Color = rgb(0x1b1b1b);
pub const P_BAR: Color = rgb(0x202020);
pub const P_PANEL: Color = rgb(0x242424);
pub const P_PANEL2: Color = rgb(0x2d2d2d);
pub const P_LINE: Color = rgb(0x363636);
pub const P_LINE2: Color = rgb(0x444444);
pub const P_TXT: Color = rgb(0xececec);
pub const P_MUT: Color = rgb(0x9b9b9b);
pub const P_ACC2: Color = rgb(0x6b9bff);
pub const P_OK: Color = rgb(0x4caf7d);
pub const P_POP: Color = rgb(0x2a2a2a);

/// Phông giao diện: Noto Sans (OFL), nhúng sẵn các độ đậm để chữ nửa đậm không rơi sang phông khác.
pub const UI: Font = Font::with_name("Noto Sans");
pub const BOLD: Font = Font { weight: iced::font::Weight::Bold, ..UI };
pub const SEMI: Font = Font { weight: iced::font::Weight::Semibold, ..UI };
pub const MEDIUM: Font = Font { weight: iced::font::Weight::Medium, ..UI };
pub const ITALIC: Font = Font { style: iced::font::Style::Italic, ..UI };
pub const FONTS: [&[u8]; 5] = [
    include_bytes!("../../assets/fonts/NotoSans-Regular.ttf"),
    include_bytes!("../../assets/fonts/NotoSans-Italic.ttf"),
    include_bytes!("../../assets/fonts/NotoSans-Medium.ttf"),
    include_bytes!("../../assets/fonts/NotoSans-SemiBold.ttf"),
    include_bytes!("../../assets/fonts/NotoSans-Bold.ttf"),
];

pub fn fill(c: Color) -> impl Fn(&Theme) -> container::Style {
    move |_| container::Style { background: Some(Background::Color(c)), ..Default::default() }
}
pub fn panel(bg: Color, radius: f32, line: Option<Color>) -> impl Fn(&Theme) -> container::Style {
    move |_| container::Style {
        background: Some(Background::Color(bg)),
        border: Border { radius: radius.into(), width: if line.is_some() { 1.0 } else { 0.0 }, color: line.unwrap_or(Color::TRANSPARENT) },
        ..Default::default()
    }
}
/// Hộp nổi (menu, popup): bo 12, viền mảnh, bóng đổ.
pub fn pop(bg: Color, line: Color) -> impl Fn(&Theme) -> container::Style {
    move |_| container::Style {
        background: Some(Background::Color(bg)),
        border: Border { radius: 12.0.into(), width: 1.0, color: line },
        shadow: Shadow { color: rgba(0x101828, 0.16), offset: Vector::new(0.0, 12.0), blur_radius: 32.0 },
        ..Default::default()
    }
}
pub fn card() -> impl Fn(&Theme) -> container::Style {
    move |_| container::Style {
        background: Some(Background::Color(Color::WHITE)),
        border: Border { radius: 20.0.into(), width: 1.0, color: rgb(0xdfe1e4) },
        shadow: Shadow { color: rgba(0x101828, 0.06), offset: Vector::new(0.0, 8.0), blur_radius: 28.0 },
        ..Default::default()
    }
}

fn hovered(s: button::Status) -> bool { matches!(s, button::Status::Hovered | button::Status::Pressed) }

/// Nút biểu tượng / chữ phẳng trên thanh sáng: nền xám nhạt khi rê chuột.
pub fn flat(_t: &Theme, s: button::Status) -> button::Style {
    button::Style { background: hovered(s).then_some(Background::Color(HOV)), text_color: INK, border: border::rounded(8), ..Default::default() }
}
/// Như `flat` nhưng chữ xám (#6e6f71), đậm lên khi rê.
pub fn flat_muted(_t: &Theme, s: button::Status) -> button::Style {
    button::Style { background: hovered(s).then_some(Background::Color(HOV)), text_color: if hovered(s) { INK } else { ICO }, border: border::rounded(8), ..Default::default() }
}
/// Mục đang chọn trên rail.
pub fn rail_on(_t: &Theme, _s: button::Status) -> button::Style {
    button::Style { background: Some(Background::Color(SEL)), text_color: INK, border: border::rounded(8), ..Default::default() }
}
/// Nút viền mảnh ("Trình chiếu").
pub fn outline(_t: &Theme, s: button::Status) -> button::Style {
    button::Style {
        background: Some(Background::Color(if hovered(s) { HOV } else { Color::WHITE })),
        text_color: INK,
        border: Border { color: LINE2, width: 1.0, radius: 8.0.into() },
        ..Default::default()
    }
}
/// Nút chính màu mực, bo tròn hẳn ("Tạo slide").
pub fn ink_pill(_t: &Theme, s: button::Status) -> button::Style {
    let off = matches!(s, button::Status::Disabled);
    button::Style {
        background: Some(Background::Color(if off { rgb(0xb9bbbf) } else if hovered(s) { rgb(0x34373c) } else { INK })),
        text_color: Color::WHITE, border: border::rounded(999), ..Default::default()
    }
}
/// Nút nhỏ có viền trên nền trắng ("Tải về", "Chỉnh sửa").
pub fn small(_t: &Theme, s: button::Status) -> button::Style {
    button::Style {
        background: Some(Background::Color(if hovered(s) { HOV } else { Color::WHITE })),
        text_color: INK, border: Border { color: LINE2, width: 1.0, radius: 8.0.into() }, ..Default::default()
    }
}
/// Hàng trong menu thả xuống.
pub fn menu_item(_t: &Theme, s: button::Status) -> button::Style {
    button::Style { background: hovered(s).then_some(Background::Color(HOV)), text_color: INK, border: border::rounded(8), ..Default::default() }
}
/// Hàng danh sách bộ slide.
pub fn row_item(_t: &Theme, s: button::Status) -> button::Style {
    button::Style { background: Some(Background::Color(if hovered(s) { rgb(0xf7f8f9) } else { Color::WHITE })), text_color: INK, ..Default::default() }
}
/// Ô ảnh thu nhỏ: viền xanh khi chọn.
pub fn thumb(sel: bool) -> impl Fn(&Theme, button::Status) -> button::Style {
    move |_, s| button::Style {
        background: Some(Background::Color(Color::WHITE)),
        border: Border { color: if sel { BLUE } else if hovered(s) { LINE2 } else { LINE }, width: if sel { 2.0 } else { 1.0 }, radius: 4.0.into() },
        ..Default::default()
    }
}

// ── nút trên nền tối (presenter.css) ──
/// `.ib`: nút nhỏ xám
pub fn p_ib(_t: &Theme, s: button::Status) -> button::Style {
    button::Style { background: hovered(s).then_some(Background::Color(P_PANEL2)), text_color: if hovered(s) { P_TXT } else { P_MUT }, border: border::rounded(7), ..Default::default() }
}
/// `.tb`: nút có viền
pub fn p_tb(_t: &Theme, s: button::Status) -> button::Style {
    button::Style {
        background: Some(Background::Color(if hovered(s) { P_PANEL2 } else { P_PANEL })),
        text_color: P_TXT, border: Border { color: P_LINE2, width: 1.0, radius: 7.0.into() }, ..Default::default()
    }
}
/// `.tb.end`: "Kết thúc trình chiếu"
pub fn p_end(_t: &Theme, s: button::Status) -> button::Style {
    button::Style { background: Some(Background::Color(if hovered(s) { P_ACC2 } else { BLUE })), text_color: Color::WHITE, border: border::rounded(7), ..Default::default() }
}
/// `.tool` (bật = nền xanh)
pub fn p_tool(on: bool) -> impl Fn(&Theme, button::Status) -> button::Style {
    move |_, s| button::Style {
        background: if on { Some(Background::Color(BLUE)) } else { hovered(s).then_some(Background::Color(P_PANEL2)) },
        text_color: if on || hovered(s) { Color::WHITE } else { rgb(0xcfcfcf) }, border: border::rounded(7), ..Default::default()
    }
}
/// `.navb`: nút tròn ‹ ›
pub fn p_nav(_t: &Theme, s: button::Status) -> button::Style {
    button::Style {
        background: Some(Background::Color(if hovered(s) { BLUE } else { P_PANEL })),
        text_color: if hovered(s) { Color::WHITE } else { P_TXT },
        border: Border { color: if hovered(s) { BLUE } else { P_LINE2 }, width: 1.0, radius: 20.0.into() }, ..Default::default()
    }
}
/// `.pop .it`: hàng trong popup tối
pub fn p_item(_t: &Theme, s: button::Status) -> button::Style {
    button::Style { background: hovered(s).then_some(Background::Color(rgb(0x383838))), text_color: P_TXT, border: border::rounded(7), ..Default::default() }
}
/// Nút xanh đặc nhỏ (Đặt, Mở bình chọn…)
pub fn p_pri(_t: &Theme, s: button::Status) -> button::Style {
    button::Style { background: Some(Background::Color(if hovered(s) { P_ACC2 } else { BLUE })), text_color: Color::WHITE, border: border::rounded(6), ..Default::default() }
}
/// ô ảnh thu nhỏ ở dải dưới / lưới (tối)
pub fn p_thumb(cur: bool) -> impl Fn(&Theme, button::Status) -> button::Style {
    move |_, s| button::Style {
        background: Some(Background::Color(rgb(0x111111))),
        border: Border { color: if cur { BLUE } else if hovered(s) { rgb(0x777777) } else { Color::TRANSPARENT }, width: 2.0, radius: 6.0.into() },
        ..Default::default()
    }
}

pub fn p_input(_t: &Theme, _s: text_input::Status) -> text_input::Style {
    text_input::Style {
        background: Background::Color(P_BG), border: Border { color: P_LINE2, width: 1.0, radius: 6.0.into() },
        icon: P_MUT, placeholder: rgb(0x777777), value: P_TXT, selection: rgba(0x2563eb, 0.5),
    }
}
pub fn input(_t: &Theme, s: text_input::Status) -> text_input::Style {
    let focus = matches!(s, text_input::Status::Focused { .. });
    text_input::Style {
        background: Background::Color(Color::WHITE), border: Border { color: if focus { rgb(0x9a9ea6) } else { LINE2 }, width: 1.0, radius: 8.0.into() },
        icon: ICO, placeholder: rgb(0x73777f), value: INK, selection: rgba(0x2563eb, 0.25),
    }
}
pub fn editor_plain(_t: &Theme, _s: text_editor::Status) -> text_editor::Style {
    text_editor::Style {
        background: Background::Color(Color::TRANSPARENT), border: Border { width: 0.0, ..Default::default() },
        placeholder: rgb(0x73777f), value: INK, selection: rgba(0x2563eb, 0.25),
    }
}

/// Biểu tượng SVG tô màu `c`, cỡ `size`.
pub fn icon<'a>(src: &'static str, size: f32, c: Color) -> iced::widget::Svg<'a> {
    svg(svg::Handle::from_memory(src.as_bytes())).width(size).height(size).style(move |_, _| svg::Style { color: Some(c) })
}
