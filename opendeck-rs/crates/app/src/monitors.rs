//! Danh sách màn hình (để đưa cửa sổ chiếu sang màn phụ). Iced chưa liệt kê được màn hình,
//! nên trên Linux hỏi GDK; nơi khác tạm coi như một màn.

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Monitor { pub x: i32, pub y: i32, pub w: i32, pub h: i32, pub primary: bool }

#[cfg(target_os = "linux")]
pub fn list() -> Vec<Monitor> {
    use gtk::gdk::prelude::MonitorExt;
    let Some(d) = gtk::gdk::Display::default() else { return vec![] };
    let primary = d.primary_monitor().map(|m| m.geometry());
    (0..d.n_monitors()).filter_map(|i| d.monitor(i)).map(|m| {
        let g = m.geometry();
        Monitor { x: g.x(), y: g.y(), w: g.width(), h: g.height(), primary: Some(g) == primary }
    }).collect()
}

#[cfg(not(target_os = "linux"))]
pub fn list() -> Vec<Monitor> { vec![] }

/// Màn cho khán giả: màn phụ đầu tiên; `swapped` thì dùng màn chính. None = chỉ có một màn.
pub fn audience_target(ms: &[Monitor], swapped: bool) -> Option<Monitor> {
    if ms.len() < 2 { return None }
    let primary = ms.iter().position(|m| m.primary).unwrap_or(0);
    let other = ms.iter().enumerate().find(|(i, _)| *i != primary).map(|(_, m)| *m);
    if swapped { Some(ms[primary]) } else { other }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn m(x: i32, primary: bool) -> Monitor { Monitor { x, y: 0, w: 1920, h: 1080, primary } }

    #[test]
    fn picks_secondary_monitor() {
        assert_eq!(audience_target(&[m(0, true)], false), None);
        assert_eq!(audience_target(&[m(0, false), m(1920, true)], false).unwrap().x, 0);
        assert_eq!(audience_target(&[m(0, true), m(1920, false)], false).unwrap().x, 1920);
        assert_eq!(audience_target(&[m(0, true), m(1920, false)], true).unwrap().x, 0);
    }
}
