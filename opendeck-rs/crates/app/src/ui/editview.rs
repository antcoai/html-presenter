//! Màn sửa slide (editor.html): cột trái Slide / Thành phần, khung sửa + bảng thuộc tính
//! (webview `__od/edit.html`), khung lời đọc, thanh trạng thái. Thẻ "Trợ lý AI" dùng giao diện gốc.

use super::deckview::thumb_face;
use super::icons as ic;
use super::style::*;
use crate::app::{App, LeftTab, Msg, RightTab};
use crate::layout::{self, EDIT_NOTES, EDIT_STATUS, EDIT_TABS};
use iced::widget::{button, column, container, mouse_area, row, scrollable, text, text_editor, tooltip, Column, Space};
use iced::{Alignment, Color, Element, Length};

fn tab<'a>(label: &'a str, on: bool, m: Msg) -> Element<'a, Msg> {
    button(column![
        container(text(label).size(14).font(SEMI).color(if on { INK } else { MUTED2 })).center_x(Length::Fill).padding([7, 0]),
        container(Space::new()).height(2).width(Length::Fill).style(fill(if on { INK } else { Color::TRANSPARENT })),
    ]).width(Length::Fill).padding(0).style(|_, _| button::Style::default()).on_press(m).into()
}

fn tabs<'a>(a: Element<'a, Msg>, b: Element<'a, Msg>) -> Element<'a, Msg> {
    column![
        container(row![a, b].spacing(4)).padding(iced::Padding { top: 6.0, right: 8.0, bottom: 0.0, left: 8.0 }).height(EDIT_TABS - 1.0),
        container(Space::new()).height(1).width(Length::Fill).style(fill(LINE)),
    ].into()
}

fn small_icon<'a>(src: &'static str, tip: &'a str, m: Msg) -> Element<'a, Msg> {
    // .si .ops button: 24x24, nền trắng, bóng nhẹ
    let b = button(container(icon(src, 13.0, MUTED)).center(24)).padding(0).width(24).height(24).on_press(m)
        .style(|_, s| button::Style { background: Some(Color::from_rgba8(255, 255, 255, 0.95).into()), text_color: if matches!(s, button::Status::Hovered) { BLUE } else { MUTED },
            border: iced::border::rounded(5), shadow: iced::Shadow { color: Color::from_rgba8(0, 0, 0, 0.2), offset: iced::Vector::new(0.0, 1.0), blur_radius: 4.0 }, ..Default::default() });
    tooltip(b, container(text(tip).size(12).color(Color::WHITE)).padding([3, 7]).style(panel(INK, 6.0, None)), tooltip::Position::Top).into()
}

fn slide_list(a: &App) -> Element<'_, Msg> {
    let d = a.deck.as_ref().unwrap();
    let w = layout::edit_left(a.size.width);
    let tw = (w - 16.0 - 8.0 - 18.0 - 6.0 - 12.0).max(60.0);
    let mut list = Column::new().spacing(0).padding(iced::Padding { top: 8.0, right: 12.0, bottom: 8.0, left: 8.0 });
    for i in 0..d.slides.len() {
        let cur = i == a.idx;
        // .si: số + ảnh; nút nhân bản/xoá chỉ hiện khi rê chuột (.si:hover .ops), góc trên phải ảnh
        let item = row![
            container(text(format!("{}", i + 1)).size(11).font(if cur { BOLD } else { UI }).color(if cur { BLUE } else { MUTED })).width(18).align_x(Alignment::End),
            button(thumb_face(a, i, tw, false)).padding(1).style(thumb(cur)).on_press(Msg::Select(i)),
        ].spacing(6);
        let mut st = iced::widget::stack![container(item).padding([5, 4])];
        if a.hover_strip == Some(i) {
            st = st.push(container(row![
                small_icon(ic::VEDUP, "Nhân bản", Msg::SlideAct("dup", i)),
                small_icon(ic::VEDEL, "Xoá", Msg::SlideAct("del", i)),
            ].spacing(3)).width(Length::Fill).align_x(Alignment::End).padding(iced::Padding { top: 9.0, right: 8.0, bottom: 0.0, left: 0.0 }));
        }
        list = list.push(mouse_area(st).on_enter(Msg::HoverStrip(Some(i))).on_exit(Msg::HoverStrip(None)));
    }
    column![
        scrollable(list).height(Length::Fill),
        container(button(container(row![text("+").size(16), text("Slide mới").size(14).font(SEMI)].spacing(6).align_y(Alignment::Center)).center_x(Length::Fill))
            .width(Length::Fill).height(36).padding(0).on_press(Msg::SlideAct("add", a.idx))
            .style(|_, s| button::Style { background: Some(if matches!(s, button::Status::Hovered) { HOV } else { Color::WHITE }.into()), text_color: MUTED,
                border: iced::Border { color: LINE2, width: 1.0, radius: 8.0.into() }, ..Default::default() })).padding(8),
    ].into()
}

fn comp_list(a: &App) -> Element<'_, Msg> {
    let add = |src: &'static str, label: &'static str, m: Msg| button(container(row![icon(src, 16.0, INK), text(label).size(14).font(SEMI)].spacing(7).align_y(Alignment::Center)).center_x(Length::Fill))
        .width(Length::Fill).height(38).padding(0).style(small).on_press(m);
    let mut c = Column::new().spacing(8).padding([12, 10]);
    c = c.push(row![add(ic::BTEXT, "Chữ", Msg::InsertComp("para".into())), add(ic::BIMAGE, "Ảnh", Msg::AddImage)].spacing(8));
    let mut group = String::new();
    for comp in &a.ed.comps {
        if comp.group != group {
            group = comp.group.clone();
            c = c.push(container(text(group.to_uppercase()).size(11).font(BOLD).color(MUTED2)).padding(iced::Padding { top: 8.0, ..Default::default() }));
        }
        let mut r = row![text(comp.name.clone()).size(13).color(INK), Space::new().width(Length::Fill)].align_y(Alignment::Center);
        if !comp.builtin { r = r.push(button(text("×").size(14).color(MUTED2)).padding([0, 6]).style(flat).on_press(Msg::DeleteComp(comp.id.clone()))); }
        c = c.push(button(r).width(Length::Fill).padding([9, 10]).style(small).on_press(Msg::InsertComp(comp.id.clone())));
    }
    scrollable(c).height(Length::Fill).into()
}

fn notes(a: &App) -> Element<'_, Msg> {
    let head = row![
        text("Lời đọc · ghi chú").size(13).font(SEMI).color(rgb(0x3d4249)),
        text("Hiện trên màn người trình bày và dùng làm lời đọc khi tạo video").size(12).color(rgb(0x6b7078)),
        Space::new().width(Length::Fill),
        text(a.ed.notes_state.clone()).size(12).color(MUTED2),
    ].spacing(10).align_y(Alignment::Center);
    let ed = text_editor(&a.ed.notes).placeholder("Viết điều bạn sẽ nói ở slide này…").on_action(Msg::NotesEdit).size(14.5).height(Length::Fill).padding([4, 0]).style(editor_plain);
    // .noteDock (header.css): khay xám, viền trên, không bo
    column![
        container(Space::new()).height(1).width(Length::Fill).style(fill(rgb(0xd7dbe0))),
        container(column![head, ed].spacing(6)).padding(iced::Padding { top: 9.0, right: 14.0, bottom: 10.0, left: 14.0 }).width(Length::Fill).height(Length::Fill).style(fill(rgb(0xe3e6ea))),
    ].height(EDIT_NOTES).width(Length::Fill).into()
}

pub fn view(a: &App) -> Element<'_, Msg> {
    let lw = layout::edit_left(a.size.width);
    let rw = layout::edit_right(a.size.width);
    let props = a.ed.right == RightTab::Props;
    let mut body = row![];
    if a.side {
        let left = column![
            tabs(tab("Slide", a.ed.left == LeftTab::Slides, Msg::EditLeft(LeftTab::Slides)), tab("Thành phần", a.ed.left == LeftTab::Comps, Msg::EditLeft(LeftTab::Comps))),
            if a.ed.left == LeftTab::Slides { slide_list(a) } else { comp_list(a) },
        ];
        body = body.push(row![
            container(left).width(lw - 1.0).height(Length::Fill).style(fill(BG)),
            container(Space::new()).width(1).height(Length::Fill).style(fill(LINE)),
        ]);
    }
    let right_tabs = || container(tabs(tab("Thuộc tính", props, Msg::EditRight(RightTab::Props)), tab("Trợ lý AI", !props, Msg::EditRight(RightTab::Ai)))).width(rw).style(fill(BG));
    // hàng thẻ: phần trên khung sửa để trống (cùng màu nền), thẻ nằm trên cột phải
    let tabs_row = row![container(Space::new()).width(Length::Fill).height(EDIT_TABS).style(fill(STAGE)), right_tabs()];
    let center: Element<Msg> = if props {
        // webview phủ khung sửa + bảng thuộc tính
        column![tabs_row, container(Space::new()).width(Length::Fill).height(Length::Fill).style(fill(STAGE)), container(notes(a)).style(fill(STAGE))].into()
    } else {
        row![
            column![container(Space::new()).width(Length::Fill).height(EDIT_TABS).style(fill(STAGE)), container(Space::new()).width(Length::Fill).height(Length::Fill).style(fill(STAGE)), container(notes(a)).style(fill(STAGE))].width(Length::Fill),
            column![right_tabs(), container(super::ai::chat(a)).width(rw).height(Length::Fill).style(fill(Color::WHITE))].width(rw),
        ].into()
    };
    let saved = a.ed.saved.as_ref().map(|(t, _)| t.clone()).unwrap_or_default();
    let status = container(row![
        text(a.ed.sel_label.clone()).size(11.5).color(MUTED2),
        Space::new().width(Length::Fill),
        text(saved).size(11.5).color(rgb(0x1a7f4b)),
    ]).padding([0, 12]).height(EDIT_STATUS).width(Length::Fill).align_y(Alignment::Center).style(fill(BG));
    column![body.push(container(center).width(Length::Fill).height(Length::Fill)).height(Length::Fill), status].into()
}

/// Bấm ra ngoài để đóng (dùng chung cho lớp phủ).
#[allow(dead_code)]
pub fn backdrop<'a>(m: Msg) -> Element<'a, Msg> { mouse_area(container(Space::new()).width(Length::Fill).height(Length::Fill)).on_press(m).into() }
