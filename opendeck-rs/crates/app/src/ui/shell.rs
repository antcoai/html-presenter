//! Khung cửa sổ chính: thanh trên 36px + rail 56px, menu thả xuống (header.css, home.html).

use super::icons as ic;
use super::style::*;
use crate::app::{App, Menu, Msg, Page, XState};
use crate::layout::{HEADER, RAIL};
use iced::widget::{button, column, container, mouse_area, row, stack, text, tooltip, Column, Space};
#[allow(unused_imports)]
use serde_json;
use iced::{Alignment, Element, Length, Padding};

fn icon_btn<'a>(src: &'static str, tip: &'a str, m: Option<Msg>) -> Element<'a, Msg> {
    let b = button(icon(src, 18.0, if m.is_some() { ICO } else { LINE2 })).padding([5, 7]).style(flat);
    let b = match m { Some(m) => b.on_press(m), None => b };
    tooltip(b, container(text(tip).size(12)).padding([4, 8]).style(panel(INK, 6.0, None)).style(|_| iced::widget::container::Style { text_color: Some(iced::Color::WHITE), background: Some(INK.into()), border: iced::border::rounded(6), ..Default::default() }), tooltip::Position::Bottom).into()
}

/// Kéo header để di chuyển cửa sổ, bấm đúp để phóng to/thu lại.
pub fn drag_bar<'a>(e: impl Into<Element<'a, Msg>>) -> Element<'a, Msg> {
    iced::widget::mouse_area(e).on_press(Msg::Win(crate::app::WinAct::Drag)).on_double_click(Msg::Win(crate::app::WinAct::Max)).into()
}

/// Ba nút thu nhỏ / phóng to / đóng ở góc phải header (cửa sổ không có thanh tiêu đề hệ thống).
pub fn win_controls<'a>(dark: bool) -> Element<'a, Msg> {
    use crate::app::WinAct;
    let fg = if dark { iced::Color::WHITE } else { rgb(0x1a1c1f) };
    let b = |src: &'static str, act: WinAct, close: bool| -> Element<'a, Msg> {
        button(container(icon(src, 10.0, fg)).center_x(46).center_y(HEADER - 1.0)).padding(0).width(46).height(HEADER - 1.0)
            .style(move |_, s| {
                let hov = matches!(s, button::Status::Hovered | button::Status::Pressed);
                button::Style {
                    background: hov.then(|| (if close { rgb(0xe81123) } else if dark { iced::Color::from_rgba8(255, 255, 255, 0.1) } else { iced::Color::from_rgba8(0, 0, 0, 0.06) }).into()),
                    ..Default::default()
                }
            }).on_press(Msg::Win(act)).into()
    };
    row![b(ic::WMIN, WinAct::Min, false), b(ic::WMAX, WinAct::Max, false), b(ic::WCLOSE, WinAct::Close, true)].into()
}

fn menu_btn<'a>(label: &'a str, m: Msg, on: bool) -> Element<'a, Msg> {
    button(text(label).size(14).color(if on { INK } else { MUTED })).padding([4, 9]).style(if on { rail_on } else { flat }).on_press(m).into()
}

/// Thanh trên ở màn sửa slide (editor.html .top).
fn edit_header(a: &App) -> Element<'_, Msg> {
    let title = a.deck.as_ref().map(|d| d.title.clone()).unwrap_or_default();
    let left = row![
        text("OpenDeck").size(14).font(BOLD).color(INK), Space::new().width(10),
        icon_btn(ic::BSIDE, "Ẩn/hiện cột slide", Some(Msg::ToggleSide)),
        icon_btn(ic::BBACK, "Về màn chính", Some(Msg::Page(Page::Deck))),
        Space::new().width(14),
        menu_btn("Tệp", Msg::Menu(Some(Menu::EFile)), a.menu == Some(Menu::EFile)),
        menu_btn("Sửa", Msg::Menu(Some(Menu::EEdit)), a.menu == Some(Menu::EEdit)),
        menu_btn("Xem", Msg::Menu(Some(Menu::EView)), a.menu == Some(Menu::EView)),
        menu_btn("Xuất", Msg::Menu(Some(Menu::Export)), a.menu == Some(Menu::Export)),
    ].spacing(6).align_y(Alignment::Center);
    let undo = icon_btn(ic::BUNDO, "Hoàn tác (Ctrl/⌘Z)", a.ed.undo.then(|| Msg::EditCmd("undo", serde_json::Value::Null)));
    let redo = icon_btn(ic::BREDO, "Làm lại (Ctrl/⌘⇧Z)", a.ed.redo.then(|| Msg::EditCmd("redo", serde_json::Value::Null)));
    let right = row![undo, redo, Space::new().width(6),
        button(row![icon(ic::BPLAY, 15.0, INK), text("Trình chiếu").size(14)].spacing(6).align_y(Alignment::Center)).padding([4, 12]).style(outline).on_press(Msg::Start(a.idx)),
    ].spacing(4).align_y(Alignment::Center);
    column![
        drag_bar(container(stack![
            container(text(title).size(14).color(MUTED)).center_x(Length::Fill).center_y(HEADER - 1.0),
            row![left, Space::new().width(Length::Fill), right, win_controls(false)].align_y(Alignment::Center).height(HEADER - 1.0),
        ]).padding(Padding { left: 12.0, right: 0.0, top: 0.0, bottom: 0.0 }).height(HEADER - 1.0).width(Length::Fill).style(fill(BG))),
        container(Space::new()).width(Length::Fill).height(1).style(fill(HAIR)),
    ].into()
}

/// Thanh trên của cửa sổ chính.
pub fn header(a: &App) -> Element<'_, Msg> {
    if a.page == Page::Edit && a.deck.is_some() { return edit_header(a) }
    let has = a.deck.is_some();
    let in_deck = a.page == Page::Deck && has;
    let mut left = row![text("OpenDeck").size(14).font(BOLD).color(INK)].spacing(4).align_y(Alignment::Center);
    left = left.push(Space::new().width(4));
    if in_deck { left = left.push(icon_btn(ic::BSIDE, "Ẩn/hiện cột slide", Some(Msg::ToggleSide))); }
    left = left.push(icon_btn(ic::BAINEW, "Về trang cá nhân", if in_deck { Some(Msg::Page(Page::Start)) } else { None }));
    left = left.push(icon_btn(ic::BBACKDECK, "Tới bộ slide đang mở", if has && !in_deck { Some(Msg::Page(Page::Deck)) } else { None }));
    if in_deck {
        left = left.push(menu_btn("Tệp", Msg::Menu(Some(Menu::File)), a.menu == Some(Menu::File)));
        left = left.push(menu_btn("Chỉnh sửa", Msg::EditOpen, false));
        left = left.push(menu_btn("Tạo video", Msg::Soon("Tạo video"), false));
        left = left.push(menu_btn("Xuất", Msg::Menu(Some(Menu::Export)), a.menu == Some(Menu::Export)));
        left = left.push(button(icon(ic::BADD, 18.0, ICO)).padding([5, 7]).style(if a.menu == Some(Menu::Add) { rail_on } else { flat }).on_press(Msg::Menu(Some(Menu::Add))));
    }
    let right: Element<Msg> = if in_deck {
        button(row![icon(ic::BPLAY, 15.0, INK), text("Trình chiếu").size(14)].spacing(6).align_y(Alignment::Center))
            .padding([4, 12]).style(outline).on_press(Msg::Start(a.idx)).into()
    } else { Space::new().into() };
    column![
        drag_bar(container(row![left, Space::new().width(Length::Fill), right, Space::new().width(10), win_controls(false)].align_y(Alignment::Center))
            .padding(Padding { left: 12.0, right: 0.0, top: 0.0, bottom: 0.0 }).height(HEADER - 1.0).align_y(Alignment::Center).width(Length::Fill).style(fill(BG))),
        container(Space::new()).width(Length::Fill).height(1).style(fill(HAIR)),
    ].into()
}

fn rail_btn<'a>(src: &'static str, tip: &'a str, on: bool, m: Msg) -> Element<'a, Msg> {
    let b = button(container(icon(src, 20.0, if on { INK } else { ICO })).center(36)).padding(0).width(36).height(36).style(if on { rail_on } else { flat }).on_press(m);
    tooltip(b, container(text(tip).size(12).color(iced::Color::WHITE)).padding([4, 8]).style(panel(INK, 6.0, None)), tooltip::Position::Right).into()
}

/// Rail biểu tượng bên trái.
pub fn rail(a: &App) -> Element<'_, Msg> {
    let col = column![
        rail_btn(ic::HOME, "Trang chủ", a.page == Page::Start, Msg::Page(Page::Start)),
        rail_btn(ic::SLIDES, "Slides của tôi", a.page == Page::Slides, Msg::Page(Page::Slides)),
        rail_btn(ic::VIDEOS, "Videos của tôi", a.page == Page::Videos, Msg::Page(Page::Videos)),
        Space::new().height(Length::Fill),
        rail_btn(ic::BHELP, "Hướng dẫn sử dụng", false, Msg::Guide(crate::app::Guide::Open)),
    ].spacing(4).padding([10, 10]).align_x(Alignment::Center);
    row![
        container(col).width(RAIL - 1.0).height(Length::Fill).style(fill(BG)),
        container(Space::new()).width(1).height(Length::Fill).style(fill(HAIR)),
    ].into()
}

fn item<'a>(icon_src: Option<&'static str>, title: &'a str, sub: Option<&'a str>, m: Msg) -> Element<'a, Msg> {
    let mut r = row![].spacing(10).align_y(Alignment::Center);
    if let Some(s) = icon_src { r = r.push(icon(s, 16.0, ICO)); }
    let mut c = column![text(title).size(14).color(INK)];
    if let Some(s) = sub { c = c.push(text(s).size(12).color(MUTED2)); }
    r = r.push(c);
    button(r).width(Length::Fill).padding([7, 10]).style(menu_item).on_press(m).into()
}

fn sep<'a>() -> Element<'a, Msg> { container(Space::new()).height(1).width(Length::Fill).style(fill(HAIR)).padding([0, 4]).into() }

/// Hộp menu thả xuống đang mở (vẽ đè, bấm ra ngoài để đóng).
pub fn menu_layer(a: &App) -> Option<Element<'_, Msg>> {
    let m = a.menu?;
    let (x, body): (f32, Column<Msg>) = match m {
        Menu::File => (190.0, column![
            item(Some(ic::BOPEN), "Mở bộ slide…", Some("Ctrl O"), Msg::PickFolder),
            item(Some(ic::BZIP), "Mở file .zip…", None, Msg::PickFile),
            sep(),
            item(None, "Mở thư mục gói", None, Msg::RevealDeck),
            item(None, "Tải lại gói", Some("Ctrl R"), Msg::ReloadDeck),
            sep(),
            item(Some(ic::MHOME), "Trang chủ", None, Msg::Page(Page::Start)),
            item(Some(ic::MGUIDE), "Hướng dẫn sử dụng", None, Msg::Guide(crate::app::Guide::Open)),
        ]),
        Menu::Export => (395.0, column![
            item(None, "PDF", Some("In, gửi đi"), Msg::Export(export::Kind::Pdf)),
            item(None, "PowerPoint", Some(".pptx, sửa được chữ"), Msg::Export(export::Kind::Pptx)),
            item(None, "Một file HTML", Some("Mở bằng trình duyệt"), Msg::Export(export::Kind::Html)),
        ]),
        Menu::Add => {
            let mut c = column![container(text("Mở bộ slide có sẵn").size(12).font(SEMI).color(MUTED2)).padding([6, 10])];
            for d in a.library.iter().filter(|d| !d.missing && Some(&d.path) != a.deck_path.as_ref()).take(8) {
                c = c.push(item(None, d.title.as_str(), None, Msg::Open(d.path.clone())));
            }
            c = c.push(sep()).push(item(Some(ic::BADDUP), "Tải lên từ máy…", None, Msg::PickFile));
            (440.0, c)
        }
        Menu::Ai => return ai_menu(a),
        Menu::EFile => (190.0, column![
            item(Some(ic::BZIP), "Lưu gói .zip", Some("Mở lại để sửa tiếp"), Msg::SaveZip),
            sep(),
            item(Some(ic::MHOME), "Về màn chính", None, Msg::Page(Page::Deck)),
        ]),
        Menu::EEdit => (240.0, column![
            item(Some(ic::BUNDO), "Hoàn tác", Some("Ctrl Z"), Msg::EditCmd("undo", serde_json::Value::Null)),
            item(Some(ic::BREDO), "Làm lại", Some("Ctrl Shift Z"), Msg::EditCmd("redo", serde_json::Value::Null)),
        ]),
        Menu::EView => (285.0, column![
            item(Some(ic::BPREVIEW), "Xem hiệu ứng", Some("P"), Msg::EditCmd("preview", serde_json::Value::Null)),
            item(Some(ic::BSIDE), "Ẩn/hiện cột slide", None, Msg::ToggleSide),
        ]),
    };
    let boxed = container(body.spacing(2).width(280)).padding(6).style(pop(iced::Color::WHITE, LINE));
    let layer = column![Space::new().height(HEADER + 2.0), row![Space::new().width(x), boxed]];
    // nền trong suốt bắt bấm chuột để đóng menu
    Some(stack![mouse_area(container(Space::new()).width(Length::Fill).height(Length::Fill)).on_press(Msg::Menu(None)), layer].into())
}

/// Bảng chọn AI ở trang chủ (ai-home.js .amMenu), mở ngay dưới nút chọn.
fn ai_menu(a: &App) -> Option<Element<'_, Msg>> {
    use super::start::{badge, model_name, paren, provider};
    let hd = |t: &'static str| container(text(t).size(11.5).font(BOLD).color(MUTED2)).padding([6, 10]);
    let mut c = column![hd("AI viết slide trong app")].spacing(2);
    for x in &a.ai.accounts {
        let id = x["id"].as_str().unwrap_or("").to_string();
        let p = x["provider"].as_str().unwrap_or("");
        let on = x["status"]["loggedIn"].as_bool().unwrap_or(false);
        let pending = x["status"]["pending"].as_bool().unwrap_or(false);
        let label = x["label"].as_str().unwrap_or("");
        let model = x["model"].as_str().filter(|m| !m.is_empty()).map(|m| format!("Mô hình {}", model_name(m))).unwrap_or_else(|| "Mô hình mặc định".into());
        let desc = [Some(model), paren(label).map(str::to_string)].into_iter().flatten().collect::<Vec<_>>().join(" · ");
        let (st, col) = if on { ("Sẵn sàng", rgb(0x15803d)) } else if pending { ("Đang kiểm tra", MUTED2) } else { ("Chưa kết nối", rgb(0xb42318)) };
        let chosen = id == a.ai.account && !a.gm.selected;
        let r = row![
            badge(p),
            column![text(provider(p).0).size(14).font(SEMI).color(INK), text(desc).size(12).color(MUTED2)].width(Length::Fill),
            text(st).size(11.5).color(col),
            container(if chosen { Element::from(icon(ic::CHECK, 15.0, INK)) } else { Space::new().into() }).width(18),
        ].spacing(10).align_y(Alignment::Center);
        // chưa kết nối: mở hộp Tài khoản AI (như ai-home.js)
        let m = if !on && !pending { Msg::Ac(crate::app::Ac::Open) } else { Msg::AiAccount(id) };
        c = c.push(button(r).width(Length::Fill).padding([7, 10]).style(menu_item).on_press(m));
    }
    c = c.push(hd("Tạo trên dịch vụ ngoài"));
    let (st, col) = if a.gm.has_key { ("Sẵn sàng", rgb(0x15803d)) } else { ("Cần khoá API", rgb(0xb42318)) };
    c = c.push(button(row![
        badge("gamma"),
        column![text("Gamma").size(14).font(SEMI).color(INK), text("gamma.app · PowerPoint/PDF").size(12).color(MUTED2)].width(Length::Fill),
        text(st).size(11.5).color(col),
        container(if a.gm.selected { Element::from(icon(ic::CHECK, 15.0, INK)) } else { Space::new().into() }).width(18),
    ].spacing(10).align_y(Alignment::Center)).width(Length::Fill).padding([7, 10]).style(menu_item).on_press(Msg::Gm(crate::app::Gm::Select(true))));
    c = c.push(sep()).push(item(Some(ic::AIGEAR), "Cài đặt AI, mô hình mặc định…", None, Msg::Ac(crate::app::Ac::Open)));
    let avail = a.size.width - RAIL;
    let left = RAIL + ((avail - 820.0) / 2.0).max(24.0) + 8.0 + 112.0;
    let top = HEADER + 56.0 + 38.0 + 24.0 + 8.0 + 92.0 + 6.0 + 40.0 + if a.error.is_some() { 60.0 } else { 0.0 };
    let boxed = container(c.width(360)).padding(6).style(pop(iced::Color::WHITE, LINE));
    let layer = column![Space::new().height(top), row![Space::new().width(left.min(a.size.width - 370.0).max(8.0)), boxed]];
    Some(stack![mouse_area(container(Space::new()).width(Length::Fill).height(Length::Fill)).on_press(Msg::Menu(None)), layer].into())
}

/// Thông báo ngắn dưới đáy.
pub fn toast_layer(a: &App) -> Option<Element<'_, Msg>> {
    let (t, _) = a.toast.as_ref()?;
    Some(container(container(text(t.clone()).size(13).color(iced::Color::WHITE)).padding([9, 16]).style(panel(INK, 10.0, None)))
        .width(Length::Fill).height(Length::Fill).align_x(Alignment::Center).align_y(Alignment::End).padding(28).into())
}

/// Bảng tiến độ xuất file, góc phải dưới (export.js `.xp`).
pub fn export_layer(a: &App) -> Option<Element<'_, Msg>> {
    let x = a.export.as_ref()?;
    let act = |t: &'static str, m: Msg| button(text(t).size(13.5).font(MEDIUM)).padding([6, 13]).on_press(m)
        .style(|_, s| button::Style { background: Some(if matches!(s, button::Status::Hovered | button::Status::Pressed) { rgb(0xe6e7e7) } else { HOV }.into()), text_color: INK, border: iced::border::rounded(999), ..Default::default() });
    let acts: Element<Msg> = match &x.state {
        XState::Running => row![act("Dừng", Msg::ExportStop)].into(),
        XState::Failed => row![act("Thử lại", Msg::Export(x.kind)), act("Đóng", Msg::ExportClose)].spacing(6).into(),
        XState::Done(p) => row![act("Mở thư mục", Msg::ExportShow(p.clone())), act("Đóng", Msg::ExportClose)].spacing(6).into(),
    };
    let mut c = column![text(x.text.clone()).size(14).color(INK)].spacing(10);
    if let Some(part) = x.part {
        c = c.push(iced::widget::progress_bar(0.0..=1.0, part).girth(5).style(|_| iced::widget::progress_bar::Style {
            background: HOV.into(), bar: INK.into(), border: iced::border::rounded(3) }));
    }
    c = c.push(container(acts).width(Length::Fill).align_x(Alignment::End));
    let card = container(c).width(320).padding([14, 16]).style(pop(iced::Color::WHITE, HAIR));
    Some(container(card).width(Length::Fill).height(Length::Fill).align_x(Alignment::End).align_y(Alignment::End).padding(Padding { right: 18.0, bottom: 44.0, top: 0.0, left: 0.0 }).into())
}
