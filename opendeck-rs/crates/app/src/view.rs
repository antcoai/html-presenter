//! Giao diện gốc (Iced). Các vùng slide để trống đúng kích thước trong `layout`, webview nằm đè lên.

use crate::layout::{self, LABEL, NOTES, PAD, SIDEBAR, TOPBAR};
use crate::{App, Msg};
use iced::widget::{button, column, container, row, scrollable, text, Column, Space};
use iced::{border, font, window, Alignment, Background, Border, Color, Element, Font, Length, Theme};
use present::{clock, Cmd, Screen};
use std::time::Instant;

const ACCENT: Color = Color::from_rgb(0.145, 0.388, 0.922); // #2563eb
const INK: Color = Color::from_rgb(0.067, 0.094, 0.153);
const MUTED: Color = Color::from_rgb(0.42, 0.45, 0.50);
const LINE: Color = Color::from_rgb(0.90, 0.91, 0.93);
const TRAY: Color = Color::from_rgb(0.955, 0.958, 0.965);
const STAGE: Color = Color::from_rgb(0.925, 0.93, 0.94);
const BOLD: Font = Font { weight: font::Weight::Bold, ..Font::DEFAULT };
const SEMI: Font = Font { weight: font::Weight::Semibold, ..Font::DEFAULT };

pub fn title(a: &App, id: window::Id) -> String {
    if a.showing.as_ref().is_some_and(|s| s.audience == id) { return "OpenDeck · chiếu".into() }
    match &a.deck { Some(d) if !d.title.is_empty() => format!("{} — OpenDeck", d.title), _ => "OpenDeck".into() }
}

fn fill(c: Color) -> impl Fn(&Theme) -> container::Style {
    move |_| container::Style { background: Some(Background::Color(c)), ..Default::default() }
}

fn panel(bg: Color, radius: f32) -> impl Fn(&Theme) -> container::Style {
    move |_| container::Style { background: Some(Background::Color(bg)), border: border::rounded(radius), ..Default::default() }
}

/// Nút viền mảnh (kiểu nút Trình chiếu của bản cũ).
fn outline(_t: &Theme, s: button::Status) -> button::Style {
    let hover = matches!(s, button::Status::Hovered | button::Status::Pressed);
    button::Style {
        background: Some(Background::Color(if hover { Color::from_rgba(0.145, 0.388, 0.922, 0.08) } else { Color::WHITE })),
        text_color: ACCENT,
        border: Border { color: ACCENT, width: 1.5, radius: 8.0.into() },
        ..Default::default()
    }
}

fn ghost(_t: &Theme, s: button::Status) -> button::Style {
    let hover = matches!(s, button::Status::Hovered | button::Status::Pressed);
    button::Style {
        background: hover.then_some(Background::Color(Color::from_rgba(0.0, 0.0, 0.0, 0.05))),
        text_color: INK,
        border: border::rounded(8),
        ..Default::default()
    }
}

fn soft(_t: &Theme, s: button::Status) -> button::Style {
    let hover = matches!(s, button::Status::Hovered | button::Status::Pressed);
    button::Style {
        background: Some(Background::Color(if hover { Color::from_rgb(0.90, 0.91, 0.93) } else { TRAY })),
        text_color: INK,
        border: Border { color: LINE, width: 1.0, radius: 8.0.into() },
        ..Default::default()
    }
}

fn btn<'a>(label: &'a str, m: Msg, style: fn(&Theme, button::Status) -> button::Style) -> Element<'a, Msg> {
    button(text(label).size(14)).padding([7, 14]).style(style).on_press(m).into()
}

pub fn view(a: &App, id: window::Id) -> Element<'_, Msg> {
    if let Some(s) = a.showing.as_ref().filter(|s| s.audience == id) {
        let bg = if s.show.screen == Some(Screen::White) { Color::WHITE } else { Color::BLACK };
        return container(Space::new()).width(Length::Fill).height(Length::Fill).style(fill(bg)).into();
    }
    match (&a.deck, &a.showing) {
        (None, _) => home(a),
        (Some(_), None) => deck_screen(a),
        (Some(_), Some(_)) => presenter(a),
    }
}

fn topbar<'a>(left: Element<'a, Msg>, right: Element<'a, Msg>) -> Element<'a, Msg> {
    column![
        container(row![left, Space::new().width(Length::Fill), right].align_y(Alignment::Center).spacing(10))
            .padding([0, 14]).height(TOPBAR - 1.0).align_y(Alignment::Center).width(Length::Fill),
        container(Space::new()).width(Length::Fill).height(1).style(fill(LINE)),
    ].into()
}

fn home(a: &App) -> Element<'_, Msg> {
    let mut list = Column::new().spacing(4);
    for r in &a.recent.items {
        let missing = !r.path.exists();
        let info = column![
            text(r.title.clone()).size(15).font(SEMI).color(if missing { MUTED } else { INK }),
            text(format!("{} · {} slide{}", r.path.display(), r.slides, if missing { " · không còn ở đây" } else { "" })).size(12).color(MUTED),
        ].spacing(2);
        let open = button(info).width(Length::Fill).padding([8, 12]).style(ghost);
        let open = if missing { open } else { open.on_press(Msg::Open(r.path.clone())) };
        list = list.push(row![open, button(text("✕").size(13).color(MUTED)).style(ghost).padding([6, 10]).on_press(Msg::Forget(r.path.clone()))].align_y(Alignment::Center));
    }
    let recent: Element<Msg> = if a.recent.items.is_empty() {
        text("Chưa mở bộ slide nào.").size(14).color(MUTED).into()
    } else {
        scrollable(list).height(Length::Fill).into()
    };
    let mut col = column![
        text("OpenDeck").size(34).font(BOLD).color(INK),
        text("Mở bộ slide HTML để xem ghi chú và trình chiếu.").size(15).color(MUTED),
        row![
            button(text("Mở thư mục…").size(15)).padding([10, 18]).style(button::primary).on_press(Msg::PickFolder),
            button(text("Mở file .zip…").size(15)).padding([10, 18]).style(outline).on_press(Msg::PickFile),
        ].spacing(10),
        text("Hoặc kéo thả thư mục / file .zip vào cửa sổ này.").size(13).color(MUTED),
    ].spacing(14);
    if let Some(e) = &a.error {
        col = col.push(container(text(e.clone()).size(14).color(Color::from_rgb(0.72, 0.11, 0.11))).padding(10).style(panel(Color::from_rgb(0.996, 0.95, 0.95), 8.0)));
    }
    col = col.push(Space::new().height(12)).push(text("Gần đây").size(13).font(SEMI).color(MUTED)).push(recent);
    container(container(col).max_width(720).height(Length::Fill)).padding([56, 32]).center_x(Length::Fill).height(Length::Fill).style(fill(Color::WHITE)).into()
}

fn slide_name(d: &deck::Deck, i: usize) -> String {
    let s = &d.slides[i];
    if !s.title.is_empty() { return s.title.clone() }
    s.file.rsplit('/').next().unwrap_or("").trim_end_matches(".html").to_string()
}

fn deck_screen(a: &App) -> Element<'_, Msg> {
    let d = a.deck.as_ref().unwrap();
    let bar = topbar(
        row![btn("← Trang chủ", Msg::Home, ghost), text(d.title.clone()).size(16).font(SEMI).color(INK)].spacing(8).align_y(Alignment::Center).into(),
        row![btn("Chiếu từ slide này", Msg::Start(a.idx), soft), btn("▶  Trình chiếu", Msg::Start(0), outline)].spacing(8).into(),
    );
    let mut list = Column::new().spacing(2).padding([10, 8]);
    for i in 0..d.slides.len() {
        let sel = i == a.idx;
        let label = row![
            text(format!("{:>2}", i + 1)).size(12).color(if sel { Color::WHITE } else { MUTED }).width(22),
            text(slide_name(d, i)).size(14).color(if sel { Color::WHITE } else { INK }),
        ].spacing(6).align_y(Alignment::Center);
        let b = button(label).width(Length::Fill).padding([7, 10]).on_press(Msg::Go(i));
        list = list.push(if sel { b.style(button::primary) } else { b.style(ghost) });
    }
    let side = container(scrollable(list).height(Length::Fill)).width(SIDEBAR).height(Length::Fill).style(fill(Color::from_rgb(0.985, 0.986, 0.99)));
    let notes = d.slides.get(a.idx).map(|s| s.notes.clone()).unwrap_or_default();
    let tray = container(column![
        text(format!("Ghi chú · slide {}/{}", a.idx + 1, d.slides.len())).size(12).font(SEMI).color(MUTED),
        scrollable(text(if notes.is_empty() { "Slide này chưa có ghi chú.".to_string() } else { notes }).size(15).color(INK)).height(Length::Fill),
    ].spacing(6)).padding([10, 14]).height(NOTES).width(Length::Fill).style(panel(TRAY, 10.0));
    let stage = container(Space::new()).width(Length::Fill).height(layout::deck_stage_height(a.size.height)).style(panel(STAGE, 10.0));
    let main = column![stage, tray].spacing(PAD).padding(PAD).width(Length::Fill);
    column![bar, row![side, container(Space::new()).width(1).height(Length::Fill).style(fill(LINE)), main]].into()
}

fn presenter(a: &App) -> Element<'_, Msg> {
    let d = a.deck.as_ref().unwrap();
    let s = a.showing.as_ref().unwrap();
    let sh = &s.show;
    let running = sh.timer.running();
    let mut right_tools = row![
        text(clock(sh.timer.elapsed_at(Instant::now()))).size(22).font(BOLD).color(if running { INK } else { MUTED }),
        btn(if running { "Tạm dừng" } else { "Chạy tiếp" }, Msg::Show(Cmd::TimerToggle), soft),
        btn("Đặt lại", Msg::Show(Cmd::TimerReset), soft),
        Space::new().width(10),
        btn("‹ Trước", Msg::Show(Cmd::Prev), soft),
        btn("Sau ›", Msg::Show(Cmd::Next), soft),
        btn(if sh.screen == Some(Screen::Black) { "Bỏ màn đen" } else { "Màn đen (B)" }, Msg::Show(Cmd::Black), soft),
    ].spacing(8).align_y(Alignment::Center);
    if crate::monitors::list().len() > 1 { right_tools = right_tools.push(btn("Đảo màn (S)", Msg::Show(Cmd::Swap), soft)); }
    let right_tools = right_tools.push(button(text("Kết thúc").size(14)).padding([7, 14]).style(button::danger).on_press(Msg::Show(Cmd::End)));
    let mut left_info = row![
        text("Đang trình chiếu").size(16).font(SEMI).color(INK),
        text(format!("Slide {} / {}", sh.index + 1, sh.total)).size(15).color(MUTED),
    ].spacing(14).align_y(Alignment::Center);
    if let Some(n) = sh.typed { left_info = left_info.push(container(text(format!("Nhảy tới slide {n} ↵")).size(13).color(Color::WHITE)).padding([3, 10]).style(panel(ACCENT, 20.0))); }
    match sh.screen {
        Some(Screen::Black) => left_info = left_info.push(container(text("Khán giả đang thấy màn đen").size(13).color(Color::WHITE)).padding([3, 10]).style(panel(INK, 20.0))),
        Some(Screen::White) => left_info = left_info.push(container(text("Khán giả đang thấy màn trắng").size(13).color(INK)).padding([3, 10]).style(panel(LINE, 20.0))),
        None => {}
    }
    let bar = topbar(left_info.into(), right_tools.into());

    let (w, h) = (a.size.width, a.size.height);
    let ratio = a.ratio();
    let (_cur, next) = layout::presenter(w, h, ratio);
    let left_w = (w * layout::PRESENTER_SPLIT).floor();
    let rw = w - (left_w + PAD / 2.0) - PAD;
    let label = |t: String| container(text(t).size(13).font(SEMI).color(Color::from_rgb(0.75, 0.78, 0.82))).height(LABEL).align_y(Alignment::Start);
    let left = column![label("Đang chiếu".into()), container(Space::new()).width(Length::Fill).height(Length::Fill)].width(left_w - 1.5 * PAD);
    let next_box: Element<Msg> = if sh.next_index().is_some() {
        container(Space::new()).width(rw).height(next.h).into()
    } else {
        container(text("Hết bộ slide").size(15).color(Color::from_rgb(0.7, 0.72, 0.76))).width(rw).height(next.h).center(Length::Fixed(rw)).style(panel(Color::from_rgb(0.16, 0.18, 0.22), 8.0)).into()
    };
    let notes = d.slides.get(sh.index).map(|x| x.notes.clone()).unwrap_or_default();
    let right = column![
        label(match sh.next_index() { Some(n) => format!("Tiếp theo · {}", slide_name(d, n)), None => "Tiếp theo".into() }),
        next_box,
        Space::new().height(PAD),
        label("Ghi chú".into()),
        scrollable(text(if notes.is_empty() { "Slide này chưa có ghi chú.".to_string() } else { notes }).size(21).color(Color::from_rgb(0.93, 0.94, 0.96))).height(Length::Fill),
    ].width(rw);
    let body = row![Space::new().width(PAD), left, Space::new().width(PAD), right].padding(iced::Padding { top: PAD, bottom: PAD, left: 0.0, right: 0.0 });
    column![
        container(bar).style(fill(Color::WHITE)),
        container(body).width(Length::Fill).height(Length::Fill).style(fill(Color::from_rgb(0.09, 0.10, 0.12))),
    ].into()
}
