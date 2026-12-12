//! Trạng thái buổi trình chiếu: slide hiện tại, màn đen/trắng, đồng hồ, phím tắt.
//! Không phụ thuộc giao diện: app gọi `Show::run(Cmd)` và vẽ lại theo trạng thái.

use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Screen { Black, White }

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cmd {
    Next, Prev, First, Last,
    /// gõ số rồi Enter để nhảy tới slide đó (đếm từ 1)
    Digit(u8),
    Black, White,
    /// tải lại slide hiện tại (chạy lại hiệu ứng)
    Replay,
    /// đổi màn chiếu ↔ màn người trình bày
    Swap,
    TimerToggle, TimerReset,
    End,
}

/// Phím (tên theo chuẩn KeyboardEvent.key) → lệnh. Ctrl/Alt/Meta để hệ thống xử lý.
pub fn key_cmd(key: &str, ctrl_alt_meta: bool) -> Option<Cmd> {
    if ctrl_alt_meta { return None }
    Some(match key {
        "ArrowRight" | "ArrowDown" | "PageDown" | " " | "Enter" | "n" | "N" => Cmd::Next,
        "ArrowLeft" | "ArrowUp" | "PageUp" | "Backspace" | "p" | "P" => Cmd::Prev,
        "Home" => Cmd::First,
        "End" => Cmd::Last,
        "b" | "B" | "." => Cmd::Black,
        "w" | "W" | "," => Cmd::White,
        "r" | "R" => Cmd::Replay,
        "s" | "S" => Cmd::Swap,
        "t" | "T" => Cmd::TimerToggle,
        "Escape" => Cmd::End,
        k if k.len() == 1 && k.as_bytes()[0].is_ascii_digit() => Cmd::Digit(k.as_bytes()[0] - b'0'),
        _ => return None,
    })
}

#[derive(Debug, Clone, Default)]
pub struct Timer { acc: Duration, started: Option<Instant> }

impl Timer {
    pub fn running(&self) -> bool { self.started.is_some() }
    pub fn start_at(&mut self, now: Instant) { if self.started.is_none() { self.started = Some(now) } }
    pub fn pause_at(&mut self, now: Instant) { if let Some(s) = self.started.take() { self.acc += now - s } }
    pub fn toggle_at(&mut self, now: Instant) { if self.running() { self.pause_at(now) } else { self.start_at(now) } }
    pub fn reset(&mut self) { self.acc = Duration::ZERO; self.started = None }
    pub fn elapsed_at(&self, now: Instant) -> Duration { self.acc + self.started.map(|s| now - s).unwrap_or_default() }
}

/// "mm:ss", hoặc "h:mm:ss" khi quá 1 giờ.
pub fn clock(d: Duration) -> String {
    let s = d.as_secs();
    if s >= 3600 { format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60) } else { format!("{:02}:{:02}", s / 60, s % 60) }
}

#[derive(Debug, Clone)]
pub struct Show {
    pub index: usize,
    pub total: usize,
    pub screen: Option<Screen>,
    pub timer: Timer,
    /// số đang gõ dở (nhảy slide)
    pub typed: Option<usize>,
    /// slide xa nhất đã tới
    pub max_reached: usize,
    /// đếm số lần "chạy lại" để app biết phải tải lại
    pub replay: u32,
    pub swapped: bool,
    pub ended: bool,
}

impl Show {
    pub fn new(total: usize, start: usize, now: Instant) -> Self {
        let index = start.min(total.saturating_sub(1));
        let mut timer = Timer::default();
        timer.start_at(now);
        Show { index, total, screen: None, timer, typed: None, max_reached: index, replay: 0, swapped: false, ended: false }
    }

    fn go(&mut self, i: usize) {
        if self.total == 0 { return }
        self.index = i.min(self.total - 1);
        self.max_reached = self.max_reached.max(self.index);
        self.screen = None;
    }

    pub fn run(&mut self, c: Cmd, now: Instant) {
        // Enter sau khi gõ số = nhảy; lệnh khác thì bỏ số đang gõ
        if let (Cmd::Next, Some(n)) = (c, self.typed) {
            self.typed = None;
            if n >= 1 { self.go(n - 1) }
            return;
        }
        if !matches!(c, Cmd::Digit(_)) { self.typed = None }
        match c {
            Cmd::Next => { if self.screen.is_some() { self.screen = None } else { self.go(self.index + 1) } }
            Cmd::Prev => { if self.screen.is_some() { self.screen = None } else { self.go(self.index.saturating_sub(1)) } }
            Cmd::First => self.go(0),
            Cmd::Last => self.go(self.total.saturating_sub(1)),
            Cmd::Digit(d) => self.typed = Some((self.typed.unwrap_or(0) * 10 + d as usize).min(99_999)),
            Cmd::Black => self.screen = if self.screen == Some(Screen::Black) { None } else { Some(Screen::Black) },
            Cmd::White => self.screen = if self.screen == Some(Screen::White) { None } else { Some(Screen::White) },
            Cmd::Replay => self.replay += 1,
            Cmd::Swap => self.swapped = !self.swapped,
            Cmd::TimerToggle => self.timer.toggle_at(now),
            Cmd::TimerReset => self.timer.reset(),
            Cmd::End => { self.timer.pause_at(now); self.ended = true }
        }
    }

    pub fn next_index(&self) -> Option<usize> { (self.index + 1 < self.total).then_some(self.index + 1) }
}
