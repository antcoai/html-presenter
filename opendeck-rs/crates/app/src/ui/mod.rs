//! Giao diện Iced, chia theo màn như bản Electron.

pub mod ai;
pub mod connect;
pub mod guide;
pub mod deckview;
pub mod editview;
pub mod engage;
pub mod icons;
pub mod presenter;
pub mod shell;
pub mod start;
pub mod style;

use crate::app::{App, Msg, Page};
use iced::widget::{column, container, row, stack};
use iced::{window, Element, Length};

pub fn view(a: &App, id: window::Id) -> Element<'_, Msg> {
    if a.showing.as_ref().is_some_and(|s| s.audience == id) { return presenter::audience(a) }
    if id != a.main { return container(iced::widget::Space::new()).into() }
    if a.showing.is_some() { return presenter::view(a) }
    let page: Element<Msg> = match a.page {
        Page::Deck if a.deck.is_some() => deckview::view(a),
        Page::Edit if a.deck.is_some() => editview::view(a),
        _ => start::view(a),
    };
    // màn sửa không có thanh biểu tượng bên trái (editor.html)
    let base = if a.page == Page::Edit && a.deck.is_some() {
        column![shell::header(a), container(page).width(Length::Fill).height(Length::Fill)]
    } else {
        column![shell::header(a), row![shell::rail(a), container(page).width(Length::Fill).height(Length::Fill)]]
    };
    let mut st = stack![container(base).width(Length::Fill).height(Length::Fill).style(style::fill(iced::Color::WHITE))];
    if let Some(m) = shell::menu_layer(a) { st = st.push(m); }
    if let Some(x) = shell::export_layer(a) { st = st.push(x); }
    if let Some(c) = connect::layer(a) { st = st.push(c); }
    if let Some(g) = guide::layer(a) { st = st.push(g); }
    if let Some(t) = shell::toast_layer(a) { st = st.push(t); }
    st.into()
}
