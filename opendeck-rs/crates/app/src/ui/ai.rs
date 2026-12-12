//! Trợ lý AI (ai.js): khung trò chuyện dùng chung cho màn sửa và trang chủ.

use super::style::*;
use crate::app::{App, Msg};
use iced::widget::{column, container, text};
use iced::{Element, Length};

pub fn panel(_a: &App) -> Element<'_, Msg> {
    container(column![
        text("Trợ lý AI").size(15).font(SEMI).color(INK),
        text("Nhờ AI sửa slide đang mở: đổi chữ, thêm slide, chỉnh màu…").size(13).color(MUTED2),
    ].spacing(6)).padding(16).width(Length::Fill).into()
}
