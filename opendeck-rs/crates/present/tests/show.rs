use present::*;
use std::time::{Duration, Instant};

#[test]
fn navigation_clamps() {
    let t = Instant::now();
    let mut s = Show::new(3, 0, t);
    s.run(Cmd::Prev, t); assert_eq!(s.index, 0);
    s.run(Cmd::Next, t); s.run(Cmd::Next, t); s.run(Cmd::Next, t); assert_eq!(s.index, 2);
    assert_eq!(s.next_index(), None);
    s.run(Cmd::First, t); assert_eq!(s.index, 0); assert_eq!(s.max_reached, 2);
    assert_eq!(Show::new(3, 10, t).index, 2);
    let mut e = Show::new(0, 0, t); e.run(Cmd::Next, t); assert_eq!(e.index, 0);
}

#[test]
fn digits_then_enter_jump() {
    let t = Instant::now();
    let mut s = Show::new(20, 0, t);
    for k in ["1", "2", "Enter"] { s.run(key_cmd(k, false).unwrap(), t) }
    assert_eq!(s.index, 11);
    s.run(Cmd::Digit(0), t); s.run(Cmd::Next, t); // "0" + Enter: không nhảy, không sang slide
    assert_eq!(s.index, 11);
    s.run(Cmd::Digit(5), t); s.run(Cmd::Prev, t); // số dở bị bỏ khi bấm lệnh khác
    assert_eq!((s.index, s.typed), (10, None));
}

#[test]
fn black_screen_swallows_next() {
    let t = Instant::now();
    let mut s = Show::new(5, 1, t);
    s.run(Cmd::Black, t); assert_eq!(s.screen, Some(Screen::Black));
    s.run(Cmd::Next, t); assert_eq!((s.screen, s.index), (None, 1));
    s.run(Cmd::White, t); s.run(Cmd::White, t); assert_eq!(s.screen, None);
}

#[test]
fn timer_pauses() {
    let t = Instant::now();
    let mut s = Show::new(5, 0, t);
    s.run(Cmd::TimerToggle, t + Duration::from_secs(10));
    assert_eq!(s.timer.elapsed_at(t + Duration::from_secs(100)), Duration::from_secs(10));
    s.run(Cmd::TimerToggle, t + Duration::from_secs(100));
    assert_eq!(s.timer.elapsed_at(t + Duration::from_secs(105)), Duration::from_secs(15));
    assert_eq!(clock(Duration::from_secs(75)), "01:15");
    assert_eq!(clock(Duration::from_secs(3725)), "1:02:05");
}

#[test]
fn keys_ignore_modifiers() {
    assert_eq!(key_cmd("b", true), None);
    assert_eq!(key_cmd("Escape", false), Some(Cmd::End));
    assert_eq!(key_cmd("F13", false), None);
}
