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

impl Monitor {
    /// Mã màn hình lưu trong prefs: "x,y" (ổn định khi cắm lại cùng chỗ).
    pub fn id(&self) -> String { format!("{},{}", self.x, self.y) }
}

/// Màn cho khán giả. `chosen`: màn người dùng chọn (None = tự động: màn ngoài đầu tiên);
/// `swapped`: đổi chỗ với màn người trình bày. None = chỉ có một màn.
pub fn pick(ms: &[Monitor], chosen: Option<&str>, swapped: bool) -> Option<Monitor> {
    if ms.len() < 2 { return None }
    let primary = ms.iter().position(|m| m.primary).unwrap_or(0);
    let target = chosen.and_then(|c| ms.iter().position(|m| m.id() == c))
        .unwrap_or_else(|| (0..ms.len()).find(|&i| i != primary).unwrap_or(0));
    if !swapped { return Some(ms[target]) }
    // đảo: khán giả sang màn của người trình bày (màn chính, hoặc màn khác nếu đã chọn màn chính)
    let other = if target == primary { (0..ms.len()).find(|&i| i != primary).unwrap_or(0) } else { primary };
    Some(ms[other])
}

#[cfg(test)]
mod tests {
    use super::*;
    fn m(x: i32, primary: bool) -> Monitor { Monitor { x, y: 0, w: 1920, h: 1080, primary } }

    #[test]
    fn picks_secondary_monitor() {
        assert_eq!(pick(&[m(0, true)], None, false), None);
        assert_eq!(pick(&[m(0, false), m(1920, true)], None, false).unwrap().x, 0);
        assert_eq!(pick(&[m(0, true), m(1920, false)], None, false).unwrap().x, 1920);
        assert_eq!(pick(&[m(0, true), m(1920, false)], None, true).unwrap().x, 0);
        assert_eq!(pick(&[m(0, true), m(1920, false)], Some("0,0"), false).unwrap().x, 0);
        assert_eq!(pick(&[m(0, true), m(1920, false)], Some("0,0"), true).unwrap().x, 1920);
        assert_eq!(pick(&[m(0, true), m(1920, false)], Some("9,9"), false).unwrap().x, 1920);
    }
}
