//! HTML của bảng thuộc tính (cột phải) — chép từ renderInspector / slidePanel / commonPanel /
//! groupPanel / sharedPanel / motionPanel của editor.js. Hàm thuần: nhận ảnh chụp thông tin
//! phần tử (đọc từ DOM ở `inspect.rs`) rồi trả chuỗi HTML, nên kiểm thử được ngoài trình duyệt.

use super::logic::{esc, fmt_num, js_round, rgb_hex, sec2, to_fixed};

pub const ANIMS: [(&str, &str); 11] = [("", "Không có"), ("up", "Trượt lên"), ("down", "Trượt xuống"), ("left", "Từ trái vào"), ("right", "Từ phải vào"), ("fade", "Hiện dần"),
    ("zoom", "Phóng to"), ("pop", "Nảy ra"), ("blur", "Rõ dần"), ("rise", "Nhô lên 3D"), ("wipe", "Quét ngang")];
pub const TRANS: [(&str, &str); 4] = [("", "Mờ dần (mặc định)"), ("slide", "Trượt sang"), ("zoom", "Phóng to"), ("none", "Không hiệu ứng")];
pub const VARS: [&str; 14] = ["--navy", "--teal", "--teal-2", "--mint", "--mint-2", "--mint-soft", "--clay", "--gold", "--sky", "--plum", "--red", "--ink", "--muted", "--paper"];
pub const EASES: [(&str, &str); 7] = [("", "Mặc định"), ("cubic-bezier(.2,.7,.2,1)", "Mượt, chậm dần"), ("ease-in-out", "Êm hai đầu"), ("linear", "Đều"),
    ("ease-in", "Nhanh dần"), ("cubic-bezier(.3,1.6,.5,1)", "Nảy nhẹ"), ("cubic-bezier(.68,-0.55,.27,1.55)", "Bật lò xo")];
pub const LOOPS: [(&str, &str); 4] = [("kb", "Phóng chậm (ảnh nền)"), ("bob", "Nhấp nhô"), ("pulse", "Nhịp sáng"), ("spin-slow", "Xoay chậm")];

const ALIGN_BTNS: [(&str, &str, &str); 6] = [
    ("l", "Căn trái", "<path d=\"M4 3v18M8 7h10v4H8zM8 14h6v4H8z\"/>"),
    ("c", "Căn giữa ngang", "<path d=\"M12 3v18M6 7h12v4H6zM8 14h8v4H8z\"/>"),
    ("r", "Căn phải", "<path d=\"M20 3v18M6 7h10v4H6zM10 14h6v4h-6z\"/>"),
    ("t", "Căn trên", "<path d=\"M3 4h18M7 8h4v10H7zM14 8h4v6h-4z\"/>"),
    ("m", "Căn giữa dọc", "<path d=\"M3 12h18M7 6h4v12H7zM14 8h4v8h-4z\"/>"),
    ("b", "Căn dưới", "<path d=\"M3 20h18M7 6h4v10H7zM14 10h4v6h-4z\"/>"),
];
const DIST_BTNS: [(&str, &str, &str); 2] = [
    ("x", "Phân bố đều theo chiều ngang", "<path d=\"M3 4v16M21 4v16M9 8h6v8H9z\"/>"),
    ("y", "Phân bố đều theo chiều dọc", "<path d=\"M4 3h16M4 21h16M8 9h8v6H8z\"/>"),
];

fn svg_btn(attr: &str, v: &str, title: &str, d: &str) -> String {
    format!("<button class=\"ab\" {attr}=\"{v}\" title=\"{title}\"><svg viewBox=\"0 0 24 24\">{d}</svg></button>")
}

pub fn align_row(multi: bool) -> String {
    let mut h = String::from("<div class=\"alignRow\">");
    for (v, t, d) in ALIGN_BTNS {
        let title = if multi { format!("{t} (theo nhóm)") } else { format!("{t} theo slide") };
        h += &svg_btn("data-align", v, &title, d);
    }
    if multi {
        h += "<span class=\"sepv\"></span>";
        for (v, t, d) in DIST_BTNS { h += &svg_btn("data-dist", v, t, d) }
    }
    h + "</div>"
}

pub fn fld(label: &str, inner: &str, cls: &str) -> String { format!("<label class=\"fld {cls}\"><span>{label}</span>{inner}</label>") }

pub fn num(key: &str, val: &str, ph: &str, extra: &str) -> String {
    format!("<input type=\"number\" data-k=\"{key}\" value=\"{}\" placeholder=\"{}\" {extra}>", esc(val), esc(ph))
}

/// Hàng màu: ô "không màu" (tuỳ chọn), bảng màu của slide, ô chọn màu tuỳ ý.
/// `target` = "stage" cho màu nền slide (bảng Slide), "" cho phần tử đang chọn.
pub fn color_row(prop: &str, cur: &str, allow_none: bool, palette: &[(String, String)], target: &str) -> String {
    let mut h = format!("<div class=\"colors\" data-color=\"{prop}\"{}>", if target.is_empty() { String::new() } else { format!(" data-target=\"{target}\"") });
    if allow_none { h += "<button class=\"sw none\" data-v=\"\" title=\"Không màu\"></button>" }
    for (v, c) in palette {
        h += &format!("<button class=\"sw\" data-v=\"{}\" title=\"{}\" style=\"background:{}\"></button>", esc(v), esc(v), esc(c));
    }
    h + &format!("<input type=\"color\" value=\"{}\" title=\"Màu tuỳ chọn\"></div>", rgb_hex(cur))
}

pub fn group_panel(n: usize) -> String {
    format!("<div class=\"sec\"><div class=\"head1\"><b>{n} phần tử đang chọn</b></div>
      <div class=\"btns\"><button class=\"btn\" data-gact=\"clear\" title=\"Esc\">Bỏ chọn nhóm</button><button class=\"btn danger\" data-gact=\"del\" title=\"Delete\">🗑 Xoá cả nhóm</button></div></div>
      <div class=\"sec\"><h4>Căn chỉnh</h4>{}<p class=\"tip\" style=\"margin-top:8px\"><b>Shift + nhấp</b> để thêm/bớt phần tử. Căn theo khung bao quanh các phần tử đã chọn. Phân bố đều cần từ 3 phần tử. Kéo một phần tử để dời cả nhóm.</p></div>", align_row(true))
}

/// Phần tử nhảy số (`data-count`) trong khối đang chọn.
#[derive(Debug, Clone, Default)]
pub struct CountInfo {
    pub count: String,
    pub dec: String,
    pub dur: String,
    pub start: String,
    pub prefix: String,
    pub suffix: String,
    pub delay: String,
    pub group_off: bool,
}

/// Ảnh chụp thông tin của phần tử đang chọn.
#[derive(Debug, Clone, Default)]
pub struct ElInfo {
    pub friendly: String,
    pub tag: String,
    pub class_name: String,
    pub has_parent: bool,
    pub txt: bool,
    pub script_text: bool,
    /// (khoá DECK, giá trị hiện tại nếu đọc được và bộ slide lấy từ config.js)
    pub cfg: Option<(String, Option<String>)>,
    /// khối dùng chung chứa phần tử: (khoá, phần tử chính là gốc khối)
    pub shared: Option<(String, bool)>,
    /// con trực tiếp của .stage (đề nghị "Dùng chung")
    pub stage_child: bool,
    pub tx: f64,
    pub ty: f64,
    pub style_width: String,
    pub style_height: String,
    pub rect_w: f64,
    pub rect_h: f64,
    pub is_img: bool,
    pub style_font_size: String,
    pub cs_font_size: String,
    pub style_font_weight: String,
    pub cs_font_weight: String,
    pub style_line_height: String,
    pub cs_line_height: String,
    pub cs_text_align: String,
    pub cs_color: String,
    pub cs_bg: String,
    pub style_radius: String,
    pub cs_radius: String,
    pub style_opacity: String,
    pub style_object_fit: String,
    // chuyển động
    pub data_a: String,
    pub bar_or_draw: bool,
    pub order: String,
    pub cs_d: String,
    pub st_delay: String,
    pub st_dur: String,
    pub st_ease: String,
    pub caps_data_a: bool,
    pub runtime: f64,
    pub count: Option<CountInfo>,
    pub loops: Vec<(String, String)>,
    pub cur_loop: String,
    pub st_anim_dur: String,
    pub cs_anim_dur: String,
    // nâng cao
    pub src_class: String,
    pub src_style: String,
    pub palette: Vec<(String, String)>,
}

fn pf_or_empty(s: &str) -> String {
    let n = super::logic::parse_float(s);
    if n.is_nan() || n == 0.0 { String::new() } else { fmt_num(n) }
}

pub fn shared_panel(e: &ElInfo) -> String {
    if let Some((key, is_root)) = &e.shared {
        return format!("<div class=\"sec shared-sec\"><h4>⇆ Khối dùng chung <code>{}</code></h4>
      <p class=\"tip\" id=\"shInfo\">Sửa ở đây thì các slide khác có khối này tự đổi theo.</p>
      <div class=\"btns\" style=\"margin-top:8px\">
        {}
        <button class=\"btn\" data-sh=\"push\" title=\"Chép khối này sang mọi slide; bản đã bị sửa riêng sẽ bị ghi đè\">⟳ Đồng bộ lại mọi slide</button>
        <button class=\"btn\" data-sh=\"unlink\" title=\"Khối ở slide này thành khối riêng, không đổi theo nữa\">⛓ Gỡ liên kết ở slide này</button>
        <button class=\"btn danger\" data-sh=\"removeAll\">🗑 Xoá khỏi mọi slide</button>
      </div></div>", esc(key), if *is_root { "" } else { "<button class=\"btn\" data-sh=\"root\">↖ Chọn cả khối</button>" });
    }
    if e.stage_child {
        return "<div class=\"sec\"><h4>Dùng chung</h4>
      <button class=\"btn wide\" data-sh=\"share\" title=\"Chép khối này sang mọi slide; sửa ở một slide thì mọi slide đổi theo\">⇆ Dùng chung cho mọi slide</button>
      <p class=\"tip\" style=\"margin-top:6px\">Hợp với header, logo, chân trang. Bìa/cảm ơn không cần thì gỡ liên kết hoặc xoá ở slide đó.</p></div>".into();
    }
    String::new()
}

/// Nội dung ô "Có ở n/N slide" của khối dùng chung (trả về từ `edit:shared` "info").
pub fn shared_info_html(states: &[String]) -> String {
    let nums = |st: &str| states.iter().enumerate().filter(|(_, s)| s.as_str() == st).map(|(i, _)| (i + 1).to_string()).collect::<Vec<_>>();
    let same = nums("same");
    let diff = nums("diff");
    let mut h = format!("Có ở <b>{}/{}</b> slide ({}). Sửa ở đây thì các slide đó tự đổi theo.", same.len(), states.len(), same.join(", "));
    if !diff.is_empty() {
        h += &format!("<br><b class=\"warn\">Slide {} đã bị sửa riêng</b>: không đổi theo cho tới khi bấm Đồng bộ lại.", diff.join(", "));
    }
    h
}

pub fn motion_panel(e: &ElInfo) -> String {
    let a = e.data_a.as_str();
    let timed = !a.is_empty() || e.bar_or_draw;
    let order = e.order.trim();
    let dsrc = if order.is_empty() { e.cs_d.trim() } else { order };
    let dval = super::logic::js_plus(dsrc);
    let auto_delay = (if dval.is_nan() { 0.0 } else { dval }) * 0.09 + if a.is_empty() { 0.4 } else { 0.12 };
    let def_dur = if e.bar_or_draw { "1.6" } else { "0.8" };
    let mut h = String::new();
    if e.caps_data_a || !a.is_empty() {
        h += "<div class=\"sec\"><h4>Xuất hiện <button data-act=\"preview\">▶ Xem thử</button></h4><div class=\"grid2\">";
        let opts: String = ANIMS.iter().map(|(v, l)| format!("<option value=\"{v}\" {}>{l}</option>", if a == *v { "selected" } else { "" })).collect();
        h += &fld("Kiểu", &format!("<select data-anim>{opts}</select>"), "full");
    } else if timed {
        h += "<div class=\"sec\"><h4>Chạy dần <button data-act=\"preview\">▶ Xem thử</button></h4><div class=\"grid2\">";
    }
    if timed {
        h += &fld("Thứ tự", &num("--d", order, "0", "min=\"0\" max=\"40\" step=\"1\""), "");
        h += &fld("Bắt đầu sau (giây)", &num("transition-delay", &sec2(&e.st_delay), &to_fixed(auto_delay, 2), "min=\"0\" max=\"30\" step=\"0.05\""), "");
        h += &fld("Thời lượng (giây)", &num("transition-duration", &sec2(&e.st_dur), def_dur, "min=\"0.05\" max=\"10\" step=\"0.1\""), "");
        let opts: String = EASES.iter().map(|(v, l)| format!("<option value=\"{}\" {}>{l}</option>", esc(v), if e.st_ease == *v { "selected" } else { "" })).collect();
        h += &fld("Kiểu chuyển động", &format!("<select data-k=\"transition-timing-function\">{opts}</select>"), "");
    }
    if e.caps_data_a || !a.is_empty() || timed {
        h += "</div>";
        if timed { h += "<p class=\"tip\" style=\"margin-top:8px\">Để trống “Bắt đầu sau” thì tính theo thứ tự (mỗi bậc 0,09 giây).</p>" }
        h += "</div>";
    }
    if !e.caps_data_a && a.is_empty() && !timed {
        h += "<div class=\"sec\"><h4>Xuất hiện</h4><p class=\"tip\">Bộ slide này không dùng hệ hiệu ứng <code>data-a</code> nên không đặt hiệu ứng xuất hiện ở đây được.</p></div>";
    }
    if let Some(c) = &e.count {
        h += "<div class=\"sec\"><h4>Nhảy số <button data-act=\"preview\">▶ Xem thử</button></h4><div class=\"grid2\">";
        h += &fld("Giá trị", &format!("<input type=\"number\" data-ca=\"data-count\" value=\"{}\" step=\"any\">", esc(&c.count)), "");
        h += &fld("Số chữ số lẻ", &format!("<input type=\"number\" data-ca=\"data-dec\" value=\"{}\" placeholder=\"0\" min=\"0\" max=\"4\">", esc(&c.dec)), "");
        if e.runtime >= 2.0 {
            let dl = super::logic::js_plus(&c.delay);
            let ph = to_fixed(((if dl.is_nan() { 0.0 } else { dl }) * 90.0 + 350.0) / 1000.0, 2);
            h += &fld("Thời gian chạy (giây)", &format!("<input type=\"number\" data-ca=\"data-dur\" value=\"{}\" placeholder=\"1.6\" min=\"0\" max=\"20\" step=\"0.1\">", esc(&c.dur)), "");
            h += &fld("Bắt đầu sau (giây)", &format!("<input type=\"number\" data-ca=\"data-start\" value=\"{}\" placeholder=\"{ph}\" min=\"0\" max=\"30\" step=\"0.05\">", esc(&c.start)), "");
            h += &fld("Chữ đứng trước", &format!("<input type=\"text\" data-ca=\"data-prefix\" value=\"{}\" placeholder=\"vd: +\">", esc(&c.prefix)), "");
            h += &fld("Chữ đứng sau", &format!("<input type=\"text\" data-ca=\"data-suffix\" value=\"{}\" placeholder=\"vd: %\">", esc(&c.suffix)), "");
            h += &format!("<label class=\"check full\"><input type=\"checkbox\" data-cgroup {}> Có dấu chấm ngăn hàng nghìn (1.234)</label>", if c.group_off { "" } else { "checked" });
        }
        h += "</div>";
        if e.runtime < 2.0 {
            h += "<p class=\"tip\" style=\"margin-top:8px\">Bộ slide dùng <code>deck.js</code> đời cũ: chỉ chỉnh được giá trị và số lẻ. Chép <code>assets/deck.js</code> mới từ mẫu để có thêm thời gian chạy, chữ trước/sau.</p>";
        }
        h += "</div>";
    }
    if !e.loops.is_empty() {
        let mut opts = format!("<option value=\"\" {}>Không</option>", if e.cur_loop.is_empty() { "selected" } else { "" });
        for (v, l) in &e.loops { opts += &format!("<option value=\"{v}\" {}>{l}</option>", if e.cur_loop == *v { "selected" } else { "" }) }
        h += "<div class=\"sec\"><h4>Chuyển động lặp</h4><div class=\"grid2\">";
        h += &fld("Kiểu", &format!("<select data-loop>{opts}</select>"), "");
        if !e.cur_loop.is_empty() {
            h += &fld("Một vòng (giây)", &num("animation-duration", &sec2(&e.st_anim_dur), &sec2(&e.cs_anim_dur), "min=\"0.2\" max=\"120\" step=\"0.5\""), "");
        }
        h += "</div><p class=\"tip\" style=\"margin-top:8px\">Trong trình sửa chuyển động lặp tạm dừng cho dễ chọn; bấm <b>Xem hiệu ứng</b> để xem.</p></div>";
    }
    h
}

/// Bảng thuộc tính của một phần tử (renderInspector).
pub fn element_panel(e: &ElInfo) -> String {
    let cls_code = if e.class_name.is_empty() { String::new() } else { format!(" .{}", esc(&e.class_name.split_whitespace().collect::<Vec<_>>().join("."))) };
    let mut h = format!("<div class=\"sec\"><div class=\"head1\"><b>{}</b><code title=\"{}\">&lt;{}{cls_code}&gt;</code></div>
      <div class=\"btns\">
        {}
        {}
        <button class=\"btn\" data-act=\"dup\" title=\"Ctrl/⌘D\">⧉ Nhân bản</button>
        <button class=\"btn danger\" data-act=\"del\" title=\"Delete\">🗑 Xoá</button>
      </div></div>",
        e.friendly, esc(&e.class_name), e.tag.to_ascii_lowercase(),
        if e.has_parent { "<button class=\"btn\" data-act=\"parent\" title=\"Esc\">↖ Khối cha</button>" } else { "" },
        if e.txt { "<button class=\"btn\" data-act=\"edit\" title=\"Enter / nhấp đúp\">✎ Sửa chữ</button>" } else { "" });
    if e.script_text {
        h += "<div class=\"sec\"><p class=\"tip\">Chữ trong khối này do <b>script của slide</b> tạo ra khi chạy (ví dụ hiệu ứng gõ chữ, chữ đổi theo ảnh), nên không sửa trực tiếp ở đây. Vẫn chỉnh được vị trí, màu, hiệu ứng.</p></div>";
    }
    if let Some((k, val)) = &e.cfg {
        h += &match val {
            Some(v) => format!("<div class=\"sec shared-sec\"><h4>Chữ chung của bộ slide</h4>{}</div>",
                fld(&format!("DECK.{} · đổi ở mọi slide", esc(k)), &format!("<input type=\"text\" id=\"cfgVal\" data-key=\"{}\" value=\"{}\">", esc(k), esc(v)), "full")),
            None => format!("<div class=\"sec\"><p class=\"tip\">Chữ này lấy từ cấu hình chung <b>DECK.{}</b> trong <code>assets/config.js</code>, sửa ở đó để đổi trên mọi slide.</p></div>", esc(k)),
        };
    }
    h += &shared_panel(e);
    h += &format!("<div class=\"sec\"><h4>Vị trí &amp; kích thước <button data-act=\"resetpos\">Đặt lại</button></h4>{}<div class=\"grid2\">{}{}{}{}</div></div>",
        align_row(false),
        fld("Dịch ngang X", &num("tx", &fmt_num(js_round(e.tx)), "0", ""), ""),
        fld("Dịch dọc Y", &num("ty", &fmt_num(js_round(e.ty)), "0", ""), ""),
        fld("Rộng", &num("width", &pf_or_empty(&e.style_width), &fmt_num(js_round(e.rect_w)), ""), ""),
        fld("Cao", &num("height", &pf_or_empty(&e.style_height), &fmt_num(js_round(e.rect_h)), ""), ""));
    if !e.is_img {
        let fs = super::logic::parse_float(&e.cs_font_size);
        let weights: String = ["", "400", "500", "600", "700", "800"].iter().map(|w| format!("<option value=\"{w}\" {}>{}</option>",
            if e.style_font_weight == *w { "selected" } else { "" },
            if w.is_empty() { format!("Mặc định ({})", e.cs_font_weight) } else { w.to_string() })).collect();
        let lh = super::logic::parse_float(&e.cs_line_height) / fs;
        let lh = if lh.is_nan() || lh == 0.0 { 1.4 } else { lh };
        let ta = e.cs_text_align.as_str();
        let seg: String = [("left", "⟸"), ("center", "≡"), ("right", "⟹")].iter().map(|(v, l)| format!("<button data-v=\"{v}\" class=\"{}\">{l}</button>",
            if ta == *v || (*v == "left" && ta == "start") { "on" } else { "" })).collect();
        h += &format!("<div class=\"sec\"><h4>Chữ</h4><div class=\"grid2\">{}{}{}{}{}</div></div>",
            fld("Cỡ chữ (px)", &num("font-size", &pf_or_empty(&e.style_font_size), &fmt_num(js_round(fs)), ""), ""),
            fld("Độ đậm", &format!("<select data-k=\"font-weight\">{weights}</select>"), ""),
            fld("Giãn dòng", &num("line-height", &e.style_line_height, &to_fixed(lh, 2), "step=\"0.05\" min=\"0.8\" max=\"3\""), ""),
            fld("Căn lề", &format!("<div class=\"seg\" data-seg=\"text-align\">{seg}</div>"), ""),
            fld("Màu chữ", &color_row("color", &e.cs_color, false, &e.palette, ""), "full"));
    }
    let rad = super::logic::parse_float(&e.cs_radius);
    let rad = if rad.is_nan() { 0.0 } else { js_round(rad) };
    let op = if e.style_opacity.is_empty() { String::new() } else { fmt_num(js_round(super::logic::js_plus(&e.style_opacity) * 100.0)) };
    h += &format!("<div class=\"sec\"><h4>Nền &amp; viền</h4><div class=\"grid2\">{}{}{}</div></div>",
        fld("Màu nền", &color_row("background", &e.cs_bg, true, &e.palette, ""), "full"),
        fld("Bo góc (px)", &num("border-radius", &pf_or_empty(&e.style_radius), &fmt_num(rad), ""), ""),
        fld("Độ mờ (%)", &num("opacity", &op, "100", "min=\"0\" max=\"100\" step=\"5\""), ""));
    if e.is_img {
        let fits: String = [("", "Mặc định"), ("cover", "Phủ kín (cắt bớt)"), ("contain", "Vừa trọn ảnh")].iter()
            .map(|(v, l)| format!("<option value=\"{v}\" {}>{l}</option>", if e.style_object_fit == *v { "selected" } else { "" })).collect();
        h += &format!("<div class=\"sec\"><h4>Ảnh</h4><div class=\"btns\"><button class=\"btn\" data-act=\"img\">🖼 Thay ảnh…</button></div><div class=\"grid2\" style=\"margin-top:10px\">{}</div></div>",
            fld("Cách vừa khung", &format!("<select data-k=\"object-fit\">{fits}</select>"), "full"));
    } else if !e.txt {
        h += "<div class=\"sec\"><h4>Ảnh</h4><div class=\"btns\"><button class=\"btn\" data-act=\"img\">🖼 Đặt ảnh vào khối…</button></div></div>";
    }
    h += &motion_panel(e);
    h += "<div class=\"sec\"><h4>Component</h4><div id=\"saveComp\"><button class=\"btn wide\" data-act=\"savecomp\">＋ Lưu khối này thành component</button></div></div>";
    h += &format!("<div class=\"sec\"><h4>Nâng cao</h4><div class=\"grid2\">{}{}</div></div>",
        fld("Class", &format!("<input type=\"text\" data-attr=\"class\" value=\"{}\">", esc(&e.src_class)), "full"),
        fld("CSS inline", &format!("<textarea class=\"code\" data-attr=\"style\">{}</textarea>", esc(&e.src_style)), "full"));
    h
}

/// Ô nhập tên khi lưu component.
pub fn save_comp_form(name: &str) -> String {
    format!("<div class=\"fld\"><span>Tên component</span><input type=\"text\" id=\"compName\" value=\"{}\"></div>
          <div class=\"btns\" style=\"margin-top:8px\"><button class=\"btn acc\" id=\"compOk\">Lưu</button><button class=\"btn\" id=\"compCancel\">Huỷ</button></div>", esc(name))
}

/// Gợi ý liên kết khối giống nhau (từ `edit:shared` "suggest").
#[derive(Debug, Clone, PartialEq)]
pub struct Suggest { pub sig: String, pub label: String, pub n_files: usize }

pub fn suggest_html(list: &[Suggest]) -> String {
    if list.is_empty() { return String::new() }
    let mut h = String::from("<p class=\"tip\" style=\"margin-top:8px\">Khối giống hệt nhau ở nhiều slide, liên kết để sửa một lần:</p>");
    for (i, g) in list.iter().enumerate() {
        h += &format!("<div class=\"shsug\"><span title=\"{}\">{} <i>· {} slide</i></span><button class=\"btn\" data-link=\"{i}\">Liên kết</button></div>", esc(&g.label), esc(&g.label), g.n_files);
    }
    h
}

/// Thông tin cho bảng Slide (khi không chọn gì).
#[derive(Debug, Clone, Default)]
pub struct SlideInfo {
    pub title: String,
    pub transition: String,
    pub transition_duration: Option<f64>,
    /// có khung .stage
    pub stage: bool,
    pub dark: bool,
    pub nofoot: bool,
    pub stage_bg: String,
    pub palette: Vec<(String, String)>,
    /// DECK.title khi bộ slide lấy từ assets/config.js
    pub deck_title: Option<String>,
    /// khối dùng chung trên slide: (id, khoá)
    pub shared: Vec<(String, String)>,
    pub suggest: Vec<Suggest>,
}

pub fn common_panel(s: &SlideInfo) -> String {
    if s.deck_title.is_none() && s.shared.is_empty() && s.suggest.is_empty() { return String::new() }
    let mut h = String::from("<div class=\"sec shared-sec\"><h4>Thành phần chung (mọi slide)</h4>");
    if let Some(t) = &s.deck_title {
        h += &fld("Tên bài, hiện ở chân trang", &format!("<input type=\"text\" id=\"deckTitle\" value=\"{}\">", esc(t)), "full");
    }
    if !s.shared.is_empty() {
        h += "<div class=\"btns\">";
        for (id, k) in &s.shared { h += &format!("<button class=\"btn\" data-pick=\"{}\">⇆ {}</button>", esc(id), esc(k)) }
        h += "</div>";
    }
    h + &format!("<div id=\"shSuggest\">{}</div></div>", suggest_html(&s.suggest))
}

pub fn slide_panel(s: &SlideInfo) -> String {
    let trans: String = TRANS.iter().map(|(v, l)| format!("<option value=\"{v}\" {}>{l}</option>", if s.transition == *v { "selected" } else { "" })).collect();
    let ph = if s.transition == "slide" || s.transition == "zoom" { "0.6" } else { "0.45" };
    let dur = s.transition_duration.filter(|d| *d != 0.0).map(fmt_num).unwrap_or_default();
    let mut h = format!("<div class=\"sec\"><h4>Thông tin</h4><div class=\"grid2\">{}</div></div>
      <div class=\"sec\"><h4>Chuyển slide</h4><div class=\"grid2\">{}{}</div></div>",
        fld("Tiêu đề slide", &format!("<input type=\"text\" id=\"sTitle\" value=\"{}\">", esc(&s.title)), "full"),
        fld("Hiệu ứng khi chuyển tới slide này", &format!("<select id=\"sTrans\">{trans}</select>"), "full"),
        fld("Thời lượng (giây)", &format!("<input type=\"number\" id=\"sTransDur\" value=\"{dur}\" placeholder=\"{ph}\" min=\"0.1\" max=\"5\" step=\"0.05\">"), ""));
    if s.stage {
        h += &format!("<div class=\"sec\"><h4>Nền slide</h4>
        <label class=\"check\"><input type=\"checkbox\" id=\"sDark\" {}> Nền tối</label>
        <label class=\"check\"><input type=\"checkbox\" id=\"sFoot\" {}> Hiện chân trang (tên bài + số trang)</label>
        <div class=\"fld\" style=\"margin-top:10px\"><span>Màu nền riêng</span>{}</div>
      </div>", if s.dark { "checked" } else { "" }, if s.nofoot { "" } else { "checked" }, color_row("background", &s.stage_bg, true, &s.palette, "stage"));
    }
    h + &common_panel(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn el() -> ElInfo {
        ElInfo { friendly: "Tiêu đề".into(), tag: "H2".into(), class_name: "h2 big".into(), has_parent: true, txt: true, tx: 12.4, ty: -3.0,
            rect_w: 640.2, rect_h: 80.0, cs_font_size: "64px".into(), cs_font_weight: "700".into(), cs_line_height: "normal".into(), cs_text_align: "start".into(),
            cs_color: "rgb(10, 20, 30)".into(), cs_bg: "rgba(0, 0, 0, 0)".into(), cs_radius: "0px".into(), data_a: "up".into(), caps_data_a: true, runtime: 2.0,
            palette: vec![("var(--navy)".into(), "#0b2a3a".into()), ("#ffffff".into(), "#ffffff".into())], src_class: "h2 big".into(), ..Default::default() }
    }

    #[test]
    fn element_panel_has_all_sections() {
        let h = element_panel(&el());
        for s in ["<b>Tiêu đề</b>", "&lt;h2 .h2.big&gt;", "data-act=\"parent\"", "data-act=\"edit\"", "data-k=\"tx\" value=\"12\"", "data-k=\"ty\" value=\"-3\"",
            "placeholder=\"640\"", "Mặc định (700)", "placeholder=\"1.40\"", "<button data-v=\"left\" class=\"on\">", "value=\"#0a141e\"", "data-anim",
            "option value=\"up\" selected", "transition-delay", "placeholder=\"0.12\"", "data-act=\"savecomp\"", "data-attr=\"class\" value=\"h2 big\"", "data-act=\"preview\"",
            "Đặt ảnh"] {
            if s == "Đặt ảnh" { assert!(!h.contains(s)); continue }
            assert!(h.contains(s), "thiếu {s}");
        }
    }

    #[test]
    fn element_panel_variants() {
        let mut e = el();
        e.is_img = true; e.txt = false; e.data_a.clear(); e.caps_data_a = false; e.style_object_fit = "cover".into();
        e.count = Some(CountInfo { count: "87".into(), ..Default::default() });
        e.loops = vec![("kb".into(), "Phóng chậm (ảnh nền)".into())]; e.cur_loop = "kb".into(); e.cs_anim_dur = "20s".into();
        e.cfg = Some(("org".into(), Some("Đơn vị".into())));
        e.shared = Some(("chan-trang".into(), false));
        let h = element_panel(&e);
        assert!(h.contains("Thay ảnh") && h.contains("option value=\"cover\" selected") && !h.contains("Cỡ chữ"));
        assert!(h.contains("không dùng hệ hiệu ứng") && h.contains("data-ca=\"data-count\" value=\"87\"") && h.contains("data-cgroup checked"));
        assert!(h.contains("animation-duration") && h.contains("placeholder=\"20\""));
        assert!(h.contains("id=\"cfgVal\" data-key=\"org\" value=\"Đơn vị\"") && h.contains("data-sh=\"root\"") && h.contains("<code>chan-trang</code>"));
        e.shared = None; e.stage_child = true; e.cfg = Some(("org".into(), None));
        let h = element_panel(&e);
        assert!(h.contains("data-sh=\"share\"") && h.contains("<b>DECK.org</b>"));
    }

    #[test]
    fn slide_and_group_panels() {
        let s = SlideInfo { title: "Chia đôi <chữ>".into(), transition: "zoom".into(), stage: true, nofoot: false, stage_bg: "rgb(255, 255, 255)".into(),
            deck_title: Some("Tên bài".into()), suggest: vec![Suggest { sig: "x".into(), label: "Chân trang".into(), n_files: 3 }], ..Default::default() };
        let h = slide_panel(&s);
        assert!(h.contains("value=\"Chia đôi &lt;chữ&gt;\"") && h.contains("option value=\"zoom\" selected") && h.contains("placeholder=\"0.6\""));
        assert!(h.contains("id=\"sFoot\" checked") && h.contains("data-target=\"stage\"") && h.contains("id=\"deckTitle\"") && h.contains("data-link=\"0\""));
        let s2 = SlideInfo { stage: false, ..Default::default() };
        assert!(!slide_panel(&s2).contains("Nền slide") && !slide_panel(&s2).contains("Thành phần chung"));
        let g = group_panel(3);
        assert!(g.contains("3 phần tử") && g.contains("data-dist=\"x\"") && g.contains("(theo nhóm)"));
        assert_eq!(shared_info_html(&["same".into(), "diff".into(), "none".into(), "same".into()]),
            "Có ở <b>2/4</b> slide (1, 4). Sửa ở đây thì các slide đó tự đổi theo.<br><b class=\"warn\">Slide 2 đã bị sửa riêng</b>: không đổi theo cho tới khi bấm Đồng bộ lại.");
    }
}
