//! Thư viện khối dựng sẵn (dùng class của design system deck.css). Chuyển từ src/lib/components.js.

use serde::{Deserialize, Serialize};

/// Một component: dựng sẵn (`builtin`) hoặc của người dùng (lưu trong components.json).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Component {
    pub id: String,
    pub name: String,
    pub group: String,
    #[serde(serialize_with = "num")]
    pub w: f64,
    #[serde(default, skip_serializing_if = "Option::is_none", serialize_with = "opt_num")]
    pub h: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub css: Option<String>,
    pub html: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub builtin: bool,
}

/// Số nguyên ghi không có ".0" (như JSON.stringify).
fn num<S: serde::Serializer>(v: &f64, s: S) -> Result<S::Ok, S::Error> {
    if v.fract() == 0.0 && v.abs() < 9e15 { s.serialize_i64(*v as i64) } else { s.serialize_f64(*v) }
}
fn opt_num<S: serde::Serializer>(v: &Option<f64>, s: S) -> Result<S::Ok, S::Error> {
    match v {
        Some(v) => num(v, s),
        None => s.serialize_none(),
    }
}

fn b(id: &str, name: &str, group: &str, w: f64, html: &str) -> Component {
    Component { id: id.into(), name: name.into(), group: group.into(), w, h: None, css: None, html: html.into(), builtin: true }
}

pub fn builtin() -> Vec<Component> {
    vec![
        b("title", "Tiêu đề", "Chữ", 1640.0, r#"<h2 class="h2" data-a="up">Tiêu đề nêu <em>kết luận</em></h2>"#),
        b("kicker", "Nhãn phần", "Chữ", 600.0, r#"<div class="up" style="color:var(--teal-2,#18705f);font-size:17px;letter-spacing:.14em" data-a="fade">I. Tên phần</div>"#),
        b("para", "Đoạn văn", "Chữ", 800.0, r#"<p class="t24" data-a="up">Đoạn văn mới. Nhấp đúp để sửa nội dung.</p>"#),
        b("lead", "Câu dẫn", "Chữ", 1200.0, r#"<p class="lead" data-a="up" style="margin:0">Một câu dẫn giải thích ý chính của slide.</p>"#),
        b("ticks", "Danh sách tích", "Chữ", 760.0, r#"<ul class="ticks" data-a="up"><li><span><b>Ý thứ nhất</b>: giải thích ngắn</span></li><li><span><b>Ý thứ hai</b>: giải thích ngắn</span></li><li><span><b>Ý thứ ba</b>: giải thích ngắn</span></li></ul>"#),
        b("pill", "Nhãn bo tròn", "Thành phần", 260.0, r#"<span class="pill" data-a="pop"><i data-i="spark"></i>Nhãn mới</span>"#),
        b("card", "Thẻ có icon", "Thành phần", 480.0, r#"<div class="card" data-a="up"><div class="ico c-mint"><i data-i="target"></i></div><div class="t-lg" style="margin-top:24px">Tiêu đề thẻ</div><p class="t-md" style="margin-top:12px">Hai dòng mô tả ngắn cho thẻ này.</p></div>"#),
        b("bignum", "Số lớn", "Số liệu", 360.0, r#"<div data-a="up"><div class="big-num"><span data-count="128"></span><small>%</small></div><div class="lbl">mô tả chỉ số</div></div>"#),
        b("stat", "Số liệu nhỏ", "Số liệu", 280.0, r#"<div class="stat" data-a="up"><div class="v"><span data-count="2369"></span></div><div class="k">mô tả chỉ số</div></div>"#),
        b("bar", "Thanh tiến độ", "Số liệu", 560.0, r#"<div data-a="up"><div class="row between" style="font-size:21px"><span>Hạng mục</span><b>75%</b></div><div class="bar-track" style="margin-top:12px"><div class="bar-fill" style="--w:75%"></div></div></div>"#),
        b("box", "Khối màu", "Hình", 520.0, r#"<div data-a="fade" style="height:300px;border-radius:24px;background:var(--mint-soft,#e4f5ef)"></div>"#),
        b("darkbox", "Khối tối có chữ", "Hình", 620.0, r#"<div data-a="right" style="padding:44px 46px;border-radius:28px;background:var(--navy,#0a2629);color:#fff"><div class="up" style="color:var(--mint-2,#7fdcc1)">Tiêu đề khối</div><p class="t22" style="color:rgba(255,255,255,.8);margin-top:16px">Nội dung trong khối tối.</p></div>"#),
        b("line", "Đường kẻ", "Hình", 800.0, r#"<div class="rule" data-a="wipe"></div>"#),
        b("icon", "Icon", "Hình", 84.0, r#"<div class="ico lg c-mint" data-a="pop"><i data-i="star"></i></div>"#),
        b("browser", "Khung trình duyệt", "Ảnh", 900.0, r#"<div class="browser" data-a="up"><div class="bar"><i></i><i></i><i></i><span>example.com</span></div><div class="scr" style="height:480px;background:#eef2f1;display:grid;place-items:center;color:#9aa8aa;font-size:20px">Chọn khung này rồi bấm “Thay ảnh”</div></div>"#),
    ]
}
