//! Khung slide của trình sửa: co giãn, khung chọn/rê, chọn nhiều, kéo dời có hít + đường gióng,
//! đổi cỡ, sửa chữ tại chỗ, căn & phân bố, xem hiệu ứng, phím tắt.

use super::logic::{self, Ax, Rect};
use super::*;
use web_sys::{Event, KeyboardEvent, MouseEvent};

pub(crate) const RT: &str = "[data-count],[data-cfg],[data-page],[data-pages]";
const SNAP: f64 = 6.0; // px trên màn hình
const INLINE: [&str; 14] = ["B", "STRONG", "I", "EM", "U", "S", "SMALL", "SPAN", "A", "BR", "SUP", "SUB", "MARK", "CODE"];

thread_local! {
    /// listener gắn vào cửa sổ slide hiện tại (bỏ khi tải slide khác)
    static HOOKS: RefCell<Vec<Closure<dyn FnMut(Event)>>> = const { RefCell::new(Vec::new()) };
}

// ───────────── cây phần tử ─────────────

pub(crate) fn is_root(e: &Element) -> bool {
    let t = e.tag_name().to_ascii_uppercase();
    e.id() == "fit" || e.class_list().contains("stage") || t == "BODY" || t == "HTML"
}

pub(crate) fn stage_el() -> Option<Element> {
    let d = st(|s| s.doc.clone())?;
    if let Ok(Some(e)) = d.query_selector(".stage[data-hp]") { return Some(e) }
    let b = d.body()?;
    let kids = b.children();
    (0..kids.length()).filter_map(|i| kids.item(i)).find(|e| e.has_attribute("data-hp"))
}

fn body_of(e: &Element) -> Option<Element> { e.owner_document().and_then(|d| d.body()).map(|b| b.into()) }

pub(crate) fn parent_hp(e: &Element) -> Option<Element> {
    let body = body_of(e);
    let mut p = e.parent_element();
    while let Some(x) = p {
        if x.has_attribute("data-hp") && !is_root(&x) { return Some(x) }
        if Some(&x) == body.as_ref() { return None }
        p = x.parent_element();
    }
    None
}

/// Các phần tử có data-hp từ `t` ra ngoài (sâu nhất trước).
pub(crate) fn chain(t: &web_sys::Node) -> Vec<Element> {
    let mut out = Vec::new();
    let mut e = as_el(t);
    let body = e.as_ref().and_then(body_of);
    while let Some(x) = e {
        if Some(&x) == body.as_ref() { break }
        if x.has_attribute("data-hp") && !is_root(&x) { out.push(x.clone()) }
        e = x.parent_element();
    }
    out
}

fn pick(t: &web_sys::Node, deep: bool) -> Option<Element> {
    let c = chain(t);
    if c.is_empty() { return None }
    if deep { return Some(c[0].clone()) }
    let sel = st(|s| s.sel.clone());
    if let Some(sel) = &sel {
        if c.contains(sel) { return Some(sel.clone()) }
        let mut a = parent_hp(sel);
        while let Some(x) = a {
            if let Some(i) = c.iter().position(|e| *e == x) {
                return Some(if i > 0 { c[i - 1].clone() } else { x });
            }
            a = parent_hp(&x);
        }
    }
    c.last().cloned()
}

// ───────────── chữ ─────────────

fn live_text(el: &Element) -> String {
    let Ok(c) = el.clone_node_with_deep(true) else { return String::new() };
    let c: Element = c.unchecked_into();
    if let Ok(list) = c.query_selector_all(&format!("svg.ic, i[data-i], script, style, template, {RT}")) {
        for i in 0..list.length() { if let Some(n) = list.item(i) { let _ = n.unchecked_into::<Element>().remove(); } }
    }
    logic::norm(&c.text_content().unwrap_or_default())
}

pub(crate) fn src_of(el: &Element) -> Option<[String; 3]> {
    let id = id_of(el)?;
    st(|s| s.src_e.get(&id).cloned())
}

/// Chữ đang hiện khác chữ trong file → do script của slide sinh ra khi chạy.
pub(crate) fn script_text(el: &Element) -> bool {
    let Some(s) = src_of(el) else { return false };
    !el.text_content().unwrap_or_default().trim().is_empty() && logic::hash_str(&live_text(el)) != s[0]
}

pub(crate) fn text_editable(el: &Element) -> bool {
    let tag = el.tag_name();
    if matches!(tag.to_ascii_uppercase().as_str(), "IMG" | "SVG" | "VIDEO" | "IFRAME" | "INPUT" | "HR" | "CANVAS" | "PICTURE") { return false }
    if el.matches(RT).unwrap_or(false) { return false }
    if el.text_content().unwrap_or_default().trim().is_empty() { return false }
    if script_text(el) { return false }
    let Ok(list) = el.query_selector_all("*") else { return false };
    for i in 0..list.length() {
        let Some(d) = list.item(i).map(|n| n.unchecked_into::<Element>()) else { continue };
        let ic = d.closest("svg.ic").ok().flatten();
        if ic.as_ref().is_some_and(|x| *x != d) { continue }
        if d.tag_name().eq_ignore_ascii_case("svg") && d.class_list().contains("ic") { continue }
        let t = d.tag_name().to_ascii_uppercase();
        if !INLINE.contains(&t.as_str()) && t != "HP-ICON" { return false }
    }
    true
}

pub(crate) fn friendly(el: &Element) -> &'static str {
    let cl = el.class_list();
    logic::friendly(&el.tag_name(), |c| cl.contains(c), text_editable(el))
}

/// Khối dùng chung chứa el (data-shared), nếu có.
pub(crate) fn shared_of(el: &Element) -> Option<Element> { el.closest("[data-shared]").ok().flatten() }

pub(crate) fn slide_rect(el: &Element) -> Rect {
    let r = el.get_bounding_client_rect();
    Rect { x: r.left(), y: r.top(), w: r.width(), h: r.height() }
}

pub(crate) fn parse_t(el: &Element) -> (f64, f64) { logic::parse_t(&get_css(el, "translate")) }

/// Tỉ lệ px slide / px của phần tử (khối cha bị scale) — để dịch translate đúng bằng con trỏ.
pub(crate) fn k_of(el: &Element) -> f64 {
    let r = slide_rect(el);
    let w = js_get(el, "offsetWidth").as_f64().unwrap_or(0.0);
    if w != 0.0 && r.w != 0.0 { r.w / w } else { 1.0 }
}

fn in_doc(el: &Element) -> bool { st(|s| s.doc.as_ref().is_some_and(|d| d.contains(Some(el)))) }

fn set_translate(el: &Element, v: &Option<String>) {
    match v { Some(v) => set_css(el, "translate", v), None => rm_css(el, "translate") }
}
fn tr_value(v: Option<String>) -> Value { v.map(Value::String).unwrap_or(Value::Null) }
pub(crate) fn one(k: &str, v: Value) -> Map<String, Value> { let mut m = Map::new(); m.insert(k.into(), v); m }

// ───────────── co giãn ─────────────

pub(crate) fn fit() {
    let (canvas, wrap, w, h) = st(|s| (s.canvas.clone(), s.wrap.clone(), s.w, s.h));
    let (cw, ch) = (canvas.client_width() as f64, canvas.client_height() as f64);
    if cw <= 0.0 || ch <= 0.0 { return }
    let (s, x, y) = logic::fit(cw, ch, w, h, 44.0);
    st(|st| st.scale = s);
    let _ = wrap.style().set_property("transform", &format!("translate({x}px,{y}px) scale({s})"));
    let _ = wrap.style().set_property("--k", &logic::fmt_num(1.0 / s));
    draw_sel();
}

pub(crate) fn boot(canvas_el: &HtmlElement) -> Result<(), JsValue> {
    let cb = Closure::<dyn FnMut()>::new(fit);
    let ro = web_sys::ResizeObserver::new(cb.as_ref().unchecked_ref())?;
    ro.observe(canvas_el);
    cb.forget();
    std::mem::forget(ro);
    let w: web_sys::EventTarget = win().into();
    listen::<MouseEvent>(&w, "mousemove", false, |e| pointer_move(Pt { x: e.client_x() as f64, y: e.client_y() as f64, shift: e.shift_key(), alt: e.alt_key() }));
    listen::<MouseEvent>(&w, "mouseup", false, |_| pointer_up());
    listen::<KeyboardEvent>(&w, "keydown", false, |e| {
        if let Some(t) = e.target().and_then(|t| t.dyn_into::<Element>().ok()) {
            if t.closest("input,textarea,select,[contenteditable]").ok().flatten().is_some() { return }
        }
        key(&e, false);
    });
    listen::<web_sys::MessageEvent>(&w, "message", false, |e| {
        let fw = st(|s| s.frame.content_window());
        let from_frame = match (e.source(), fw) { (Some(src), Some(fw)) => JsValue::from(src) == JsValue::from(fw), _ => false };
        if from_frame && js_get(&e.data(), "deck").as_string().as_deref() == Some("ready") {
            if let Some(fw) = st(|s| s.frame.content_window()) { post_play(&fw) }
        }
    });
    listen::<MouseEvent>(canvas_el, "mousedown", false, |e| {
        let c = st(|s| s.canvas.clone());
        if e.target().map(JsValue::from) == Some(JsValue::from(c)) { commit_edit(); select(None); }
    });
    if let Some(sb) = by_id("selBox") { listen::<MouseEvent>(&sb, "mousedown", false, start_resize) }
    fit();
    Ok(())
}

pub(crate) fn post_play(w: &Window) {
    let o = js_sys::Object::new();
    js_set(&o, "deck", "play".into());
    let _ = w.post_message(&o, "*");
}

/// Hiệu ứng chuyển slide (giống lúc trình chiếu) khi đổi slide trong trình sửa.
pub(crate) fn play_enter(t: &str, dur: Option<f64>) {
    let t = if t.is_empty() { "fade" } else { t };
    if t == "none" { return }
    let frame = st(|s| s.frame.clone());
    let ms = (dur.unwrap_or(if t == "slide" || t == "zoom" { 0.6 } else { 0.45 }) * 1000.0).round();
    let kf = |pairs: &[(&str, &str)]| { let o = js_sys::Object::new(); for (k, v) in pairs { js_set(&o, k, (*v).into()); } JsValue::from(o) };
    let ks = match t {
        "slide" => js_sys::Array::of2(&kf(&[("transform", "translateX(12%)"), ("opacity", "0")]), &kf(&[("transform", "none"), ("opacity", "1")])),
        "zoom" => js_sys::Array::of2(&kf(&[("transform", "scale(1.12)"), ("opacity", "0")]), &kf(&[("transform", "none"), ("opacity", "1")])),
        _ => js_sys::Array::of2(&kf(&[("opacity", "0")]), &kf(&[("opacity", "1")])),
    };
    let o = js_sys::Object::new();
    js_set(&o, "duration", ms.into());
    js_set(&o, "easing", "cubic-bezier(.2,.7,.2,1)".into());
    js_call(&frame, "animate", &[ks.into(), o.into()]);
}

// ───────────── vẽ khung chọn ─────────────

fn place(b: &HtmlElement, el: Option<&Element>) {
    let s = b.style();
    match el.filter(|e| in_doc(e)) {
        None => { let _ = s.set_property("display", "none"); }
        Some(e) => {
            let r = slide_rect(e);
            let _ = s.set_property("display", "block");
            let _ = s.set_property("left", &format!("{}px", r.x));
            let _ = s.set_property("top", &format!("{}px", r.y));
            let _ = s.set_property("width", &format!("{}px", r.w));
            let _ = s.set_property("height", &format!("{}px", r.h));
        }
    }
}

fn tag_pos(tag: &HtmlElement, y: f64) {
    let _ = tag.style().set_property("top", if y < 30.0 { "auto" } else { "" });
    let _ = tag.style().set_property("bottom", if y < 30.0 { "calc(-24px * var(--k,1))" } else { "" });
}

pub(crate) fn draw_sel() {
    if !booted() { return }
    let (Some(b), Some(mb), Some(tag)) = (by_id("selBox"), by_id("multiBox"), by_id("selTag")) else { return };
    let (previewing, group, sel, editing) = st(|s| (s.previewing, s.group.clone(), s.sel.clone(), s.editing.is_some()));
    if previewing { let _ = b.style().set_property("display", "none"); mb.set_inner_html(""); return }
    if group.len() > 1 {
        while (mb.children().length() as usize) < group.len() {
            let d = doc().create_element("div").unwrap();
            d.set_class_name("sel multi");
            let _ = mb.append_child(&d);
        }
        while (mb.children().length() as usize) > group.len() { if let Some(l) = mb.last_element_child() { l.remove() } }
        for (i, el) in group.iter().enumerate() {
            if let Some(c) = mb.children().item(i as u32).and_then(|c| c.dyn_into::<HtmlElement>().ok()) { place(&c, Some(el)) }
        }
        let rs: Vec<Rect> = group.iter().filter(|e| in_doc(e)).map(slide_rect).collect();
        let u = logic::union_rect(&rs);
        let s = b.style();
        let _ = s.set_property("display", "block");
        for (k, v) in [("left", u.x), ("top", u.y), ("width", u.w), ("height", u.h)] { let _ = s.set_property(k, &format!("{v}px")); }
        let _ = b.class_list().add_1("group");
        tag.set_text_content(Some(&format!("{} phần tử · {}×{}", group.len(), logic::js_round(u.w), logic::js_round(u.h))));
        tag_pos(&tag, u.y);
        return;
    }
    mb.set_inner_html("");
    let _ = b.class_list().remove_1("group");
    place(&b, sel.as_ref());
    let _ = b.class_list().toggle_with_force("editing", editing);
    let sh = sel.as_ref().and_then(shared_of).is_some();
    let _ = b.class_list().toggle_with_force("shared", sh);
    if let Some(sel) = &sel {
        let r = slide_rect(sel);
        tag.set_text_content(Some(&format!("{}{} · {}×{}", if sh { "⇆ Dùng chung · " } else { "" }, friendly(sel), logic::js_round(r.w), logic::js_round(r.h))));
        tag_pos(&tag, r.y);
    }
}

pub(crate) fn draw_hover() {
    let Some(hb) = by_id("hoverBox") else { return };
    let (previewing, hov, sel, group) = st(|s| (s.previewing, s.hov.clone(), s.sel.clone(), s.group.clone()));
    let show = if previewing || hov == sel || hov.as_ref().is_some_and(|h| group.contains(h)) { None } else { hov };
    place(&hb, show.as_ref());
}

fn draw_guides(list: Option<&[logic::Guide]>) {
    let Some(g) = by_id("guides") else { return };
    g.set_inner_html(&list.map(logic::guides_html).unwrap_or_default());
}

/// Chọn một phần tử (None = bỏ chọn → bảng Slide).
pub(crate) fn select(el: Option<Element>) {
    let (had_group, sel) = st(|s| (!s.group.is_empty(), s.sel.clone()));
    if had_group {
        st(|s| s.group.clear());
        if el == sel { draw_sel(); inspect::render(); return }
    }
    if el == sel { return }
    commit_edit();
    flush_style();
    let el = el.filter(|e| in_doc(e));
    st(|s| s.sel = el);
    draw_sel();
    draw_hover();
    inspect::render();
}

/// Shift + nhấp: thêm/bớt phần tử vào nhóm (bỏ phần tử lồng nhau với nó).
fn toggle_group(t: &Element) {
    commit_edit();
    flush_style();
    st(|s| {
        if s.group.is_empty() { if let Some(x) = s.sel.clone() { s.group = vec![x] } }
        if s.group.contains(t) {
            s.group.retain(|x| x != t);
            s.sel = s.group.last().cloned();
        } else {
            s.group.retain(|x| !x.contains(Some(t)) && !t.contains(Some(x)));
            s.group.push(t.clone());
            s.sel = Some(t.clone());
        }
        if s.group.len() < 2 { s.group.clear() }
    });
    draw_sel();
    draw_hover();
    inspect::render();
}

// ───────────── sự kiện trong slide ─────────────

fn target_node(e: &Event) -> Option<web_sys::Node> { e.target().filter(|t| js_get(t, "nodeType").as_f64().is_some()).map(|t| t.unchecked_into()) }

pub(crate) fn hook_frame(w: &Window) {
    HOOKS.with(|h| h.borrow_mut().clear());
    let et: web_sys::EventTarget = w.clone().into();
    let cap = |ty: &str, f: Box<dyn FnMut(Event)>| {
        let cb = Closure::<dyn FnMut(Event)>::wrap(f);
        let o = web_sys::AddEventListenerOptions::new();
        o.set_capture(true);
        if ty == "wheel" { o.set_passive(false); }
        let _ = et.add_event_listener_with_callback_and_add_event_listener_options(ty, cb.as_ref().unchecked_ref(), &o);
        HOOKS.with(|h| h.borrow_mut().push(cb));
    };
    cap("mousemove", Box::new(|e: Event| {
        let e: MouseEvent = e.unchecked_into();
        e.stop_propagation();
        let start = st(|s| s.drag.as_ref().is_some_and(|d| !d.active && ((e.client_x() as f64 - d.x0).abs() > 3.0 || (e.client_y() as f64 - d.y0).abs() > 3.0)));
        if start && e.buttons() == 1 { start_drag() }
        let (moving, wrap, scale, editing) = st(|s| (s.drag.as_ref().is_some_and(|d| d.active) || s.resize.is_some(), s.wrap.clone(), s.scale, s.editing.is_some()));
        if moving {
            // Chrome giữ chuột cho iframe nơi bắt đầu nhấn → chuyển ra toạ độ của trang
            let r = wrap.get_bounding_client_rect();
            pointer_move(Pt { x: r.left() + e.client_x() as f64 * scale, y: r.top() + e.client_y() as f64 * scale, shift: e.shift_key(), alt: e.alt_key() });
            return;
        }
        if editing { return }
        let h = target_node(&e).and_then(|t| pick(&t, e.meta_key() || e.ctrl_key()));
        st(|s| s.hov = h);
        draw_hover();
    }));
    cap("mouseleave", Box::new(|_| { st(|s| s.hov = None); draw_hover(); }));
    cap("mousedown", Box::new(|e: Event| {
        let e: MouseEvent = e.unchecked_into();
        if st(|s| s.previewing) { e.prevent_default(); e.stop_propagation(); preview_stop(); return }
        let t = target_node(&e);
        let editing = st(|s| s.editing.clone());
        if let (Some(ed), Some(t)) = (&editing, &t) { if ed.contains(Some(t)) { e.stop_propagation(); return } }
        e.prevent_default();
        e.stop_propagation();
        commit_edit();
        if e.button() != 0 { return }
        let Some(tn) = t else { return };
        let picked = pick(&tn, e.meta_key() || e.ctrl_key());
        let (x0, y0) = (e.client_x() as f64, e.client_y() as f64);
        let mk = |els: Vec<Element>| Drag { els, x0, y0, active: false, t0s: vec![], ks: vec![], r0: Rect::default(), rects: vec![] };
        let (has_sel, group) = st(|s| (s.sel.is_some(), s.group.clone()));
        if let (true, Some(p), true) = (e.shift_key(), &picked, has_sel) {
            toggle_group(p);
            let g = st(|s| s.group.clone());
            if g.len() > 1 && g.contains(p) { st(|s| s.drag = Some(mk(g))) }
            return;
        }
        if let Some(p) = &picked {
            if group.len() > 1 && group.contains(p) {
                st(|s| { s.sel = Some(p.clone()); s.drag = Some(mk(group)); });
                return;
            }
        }
        select(picked.clone());
        // chân trang tự tạo (không nằm trong file slide) → bảng Slide, nhảy tới ô tên bài
        if picked.is_none() {
            let foot = as_el(&tn).and_then(|x| x.closest(".foot").ok().flatten());
            if foot.is_some() {
                if let Some(dt) = by_id("deckTitle") { let _ = dt.focus(); js_call(&dt, "select", &[]); }
            }
        }
        if let Some(p) = picked { st(|s| s.drag = Some(mk(vec![p]))) }
    }));
    cap("mouseup", Box::new(|e: Event| { e.stop_propagation(); pointer_up(); }));
    cap("click", Box::new(|e: Event| {
        let ed = st(|s| s.editing.clone());
        if let (Some(ed), Some(t)) = (ed, target_node(&e)) { if ed.contains(Some(&t)) { return } }
        e.prevent_default();
        e.stop_propagation();
    }));
    cap("dblclick", Box::new(|e: Event| {
        let e: MouseEvent = e.unchecked_into();
        e.prevent_default();
        e.stop_propagation();
        let Some(t) = target_node(&e) else { return };
        let c = chain(&t);
        if let Some(t) = c.iter().find(|x| text_editable(x)).cloned() {
            select(Some(t.clone()));
            start_edit(&t, Some((e.client_x() as f64, e.client_y() as f64)));
            return;
        }
        let sel = st(|s| s.sel.clone());
        match sel.and_then(|s| c.iter().position(|x| *x == s)) {
            Some(i) if i > 0 => select(Some(c[i - 1].clone())),
            _ => if let Some(f) = c.first() { select(Some(f.clone())) },
        }
    }));
    cap("keydown", Box::new(|e: Event| { e.stop_propagation(); key(e.unchecked_ref(), true); }));
    cap("paste", Box::new(|e: Event| {
        if st(|s| s.editing.is_none()) { return }
        e.prevent_default();
        let text = js_call(&js_get(&e, "clipboardData"), "getData", &["text/plain".into()]).as_string().unwrap_or_default();
        if let Some(d) = st(|s| s.doc.clone()) { js_call(&d, "execCommand", &["insertText".into(), false.into(), text.into()]); }
    }));
    cap("input", Box::new(|_| draw_sel()));
    for ty in ["dragstart", "contextmenu", "wheel"] { cap(ty, Box::new(|e: Event| e.prevent_default())) }
    cap("scroll", Box::new(|_| { draw_sel(); draw_hover(); }));
}

// ───────────── căn chỉnh thông minh ─────────────

fn snap_rects(moving: &[Element]) -> Vec<Rect> {
    let (d, w, size) = st(|s| (s.doc.clone(), s.fwin.clone(), (s.w, s.h)));
    let (Some(d), Some(w)) = (d, w) else { return vec![] };
    let mut out = Vec::new();
    let Ok(list) = d.query_selector_all("[data-hp]") else { return out };
    for i in 0..list.length() {
        let Some(e) = list.item(i).map(|n| n.unchecked_into::<Element>()) else { continue };
        if is_root(&e) || moving.iter().any(|m| *m == e || m.contains(Some(&e)) || e.contains(Some(m))) { continue }
        let Ok(Some(cs)) = w.get_computed_style(&e) else { continue };
        let g = |k: &str| cs.get_property_value(k).unwrap_or_default();
        let op = logic::js_plus(&g("opacity"));
        if g("display") == "inline" || g("display") == "none" || g("visibility") == "hidden" || op == 0.0 { continue }
        let r = slide_rect(&e);
        if r.w < 6.0 || r.h < 6.0 || r.x + r.w <= 0.0 || r.y + r.h <= 0.0 || r.x >= size.0 || r.y >= size.1 { continue }
        if r.w >= size.0 - 2.0 && r.h >= size.1 - 2.0 { continue } // khung phủ cả slide = trùng mép slide
        out.push(r);
    }
    out
}

// ───────────── kéo dời ─────────────

fn start_drag() {
    flush_style();
    let els = st(|s| s.drag.as_ref().map(|d| d.els.clone())).unwrap_or_default();
    let t0s: Vec<_> = els.iter().map(parse_t).collect();
    let ks: Vec<_> = els.iter().map(k_of).collect();
    let r0 = logic::union_rect(&els.iter().map(slide_rect).collect::<Vec<_>>());
    let rects = snap_rects(&els);
    let frame = st(|s| {
        if let Some(d) = s.drag.as_mut() { d.active = true; d.t0s = t0s; d.ks = ks; d.r0 = r0; d.rects = rects; }
        s.hov = None;
        s.frame.clone()
    });
    let _ = frame.style().set_property("pointer-events", "none");
    if let Some(b) = doc().body() { let _ = b.style().set_property("cursor", "move"); }
    draw_hover();
}

fn slide_point(x: f64, y: f64) -> (f64, f64) {
    let (wrap, scale) = st(|s| (s.wrap.clone(), s.scale));
    let r = wrap.get_bounding_client_rect();
    ((x - r.left()) / scale, (y - r.top()) / scale)
}

fn do_drag(e: Pt) {
    let (px, py) = slide_point(e.x, e.y);
    let Some((x0, y0, r0, rects, els, t0s, ks)) = st(|s| s.drag.as_ref().map(|d| (d.x0, d.y0, d.r0, d.rects.clone(), d.els.clone(), d.t0s.clone(), d.ks.clone()))) else { return };
    let (scale, size) = st(|s| (s.scale, (s.w, s.h)));
    let (mut dx, mut dy) = (px - x0, py - y0);
    if e.shift { if dx.abs() > dy.abs() { dy = 0.0 } else { dx = 0.0 } }
    let mut r = Rect { x: r0.x + dx, y: r0.y + dy, ..r0 };
    let mut guides = Vec::new();
    if !e.alt {
        let tol = SNAP / scale;
        let sx = if !e.shift || dx != 0.0 { logic::snap_move(Ax::X, &r, &rects, tol, size) } else { None };
        let sy = if !e.shift || dy != 0.0 { logic::snap_move(Ax::Y, &r, &rects, tol, size) } else { None };
        if let Some(s) = &sx { dx += s.d; r.x += s.d; }
        if let Some(s) = &sy { dy += s.d; r.y += s.d; }
        guides = logic::collect_guides(&r, &rects, sx.as_ref().and_then(|s| s.sp.as_ref()), sy.as_ref().and_then(|s| s.sp.as_ref()), size);
    }
    for (i, el) in els.iter().enumerate() {
        let (t, k) = (t0s[i], ks[i]);
        set_translate(el, &logic::tr_str(t.0 + dx / k, t.1 + dy / k));
    }
    draw_guides(Some(&guides));
    draw_sel();
    inspect::sync_fields();
    if let Some(tag) = by_id("selTag") { tag.set_text_content(Some(&format!("X {} · Y {}", logic::js_round(r.x), logic::js_round(r.y)))) }
}

fn tick() {
    let e = st(|s| { s.raf = 0; s.last_move });
    let Some(e) = e else { return };
    let (dragging, resizing) = st(|s| (s.drag.as_ref().is_some_and(|d| d.active), s.resize.is_some()));
    if dragging { do_drag(e) } else if resizing { do_resize(e) }
}

/// Gộp mousemove theo khung hình — kéo mượt, không dồn việc.
fn pointer_move(e: Pt) {
    let go = st(|s| {
        if !(s.drag.as_ref().is_some_and(|d| d.active) || s.resize.is_some()) { return false }
        s.last_move = Some(e);
        s.raf == 0
    });
    if go { let id = raf(tick); st(|s| s.raf = id); }
}

fn pointer_up() {
    let r = st(|s| std::mem::replace(&mut s.raf, 0));
    if r != 0 { let _ = win().cancel_animation_frame(r); tick(); }
    st(|s| s.last_move = None);
    draw_guides(None);
    let drag = st(|s| s.drag.take());
    if let Some(d) = drag.filter(|d| d.active) {
        let frame = st(|s| s.frame.clone());
        let _ = frame.style().remove_property("pointer-events");
        if let Some(b) = doc().body() { let _ = b.style().remove_property("cursor"); }
        for (i, el) in d.els.iter().enumerate() {
            let t = parse_t(el);
            if t != d.t0s[i] { commit_style(el, one("translate", tr_value(logic::tr_str(t.0, t.1)))) }
        }
        flush_style();
        draw_sel();
    }
    if st(|s| s.resize.is_some()) { end_resize() }
}

// ───────────── đổi kích thước ─────────────

fn start_resize(e: MouseEvent) {
    let h = e.target().and_then(|t| t.dyn_into::<Element>().ok()).and_then(|t| t.get_attribute("data-h"));
    let (sel, glen) = st(|s| (s.sel.clone(), s.group.len()));
    let (Some(h), Some(sel)) = (h, sel) else { return };
    if glen > 1 { return }
    e.prevent_default();
    e.stop_propagation();
    flush_style();
    let r = slide_rect(&sel);
    let (x0, y0) = slide_point(e.client_x() as f64, e.client_y() as f64);
    let rz = Resize { h, el: sel.clone(), x0, y0, r0: r, t0: parse_t(&sel), k: k_of(&sel), img: sel.tag_name().eq_ignore_ascii_case("img"),
        text: text_editable(&sel), rects: snap_rects(std::slice::from_ref(&sel)), set: None };
    let frame = st(|s| { s.resize = Some(rz); s.hov = None; s.frame.clone() });
    let _ = frame.style().set_property("pointer-events", "none");
    draw_hover();
}

fn do_resize(e: Pt) {
    let (px, py) = slide_point(e.x, e.y);
    let (scale, size) = st(|s| (s.scale, (s.w, s.h)));
    let Some((h, el, x0, y0, r0, t0, k, img, text, rects)) = st(|s| s.resize.as_ref().map(|r| (r.h.clone(), r.el.clone(), r.x0, r.y0, r.r0, r.t0, r.k, r.img, r.text, r.rects.clone()))) else { return };
    let (dx, dy, tol, snap) = (px - x0, py - y0, SNAP / scale, !e.alt);
    let (mut l, mut rt, mut tp, mut b) = (r0.x, r0.x + r0.w, r0.y, r0.y + r0.h);
    if h.contains('e') { rt += dx; if snap { rt += logic::snap_edge(Ax::X, rt, &rects, tol, size) } }
    if h.contains('w') { l += dx; if snap { l += logic::snap_edge(Ax::X, l, &rects, tol, size) } }
    if h.contains('s') { b += dy; if snap { b += logic::snap_edge(Ax::Y, b, &rects, tol, size) } }
    if h.contains('n') { tp += dy; if snap { tp += logic::snap_edge(Ax::Y, tp, &rects, tol, size) } }
    let w = (rt - l).max(20.0);
    let mut hh = (b - tp).max(12.0);
    if img && h.len() == 2 && !e.shift { hh = w * r0.h / r0.w }
    set_css(&el, "width", &logic::px(w / k));
    if !text && h != "e" { set_css(&el, "height", &logic::px(hh / k)) }
    // giữ cạnh đối diện đứng yên: phần tử trong flex/grid căn giữa tự dời khi đổi cỡ → bù bằng translate
    set_translate(&el, &logic::tr_str(t0.0, t0.1));
    let now = slide_rect(&el);
    let want_x = if h.contains('w') { r0.x + r0.w - now.w } else { r0.x };
    let want_y = if h.contains('n') { r0.y + r0.h - now.h } else { r0.y };
    let (tx, ty) = (t0.0 + (want_x - now.x) / k, t0.1 + (want_y - now.y) / k);
    let tr = logic::tr_str(tx, ty);
    set_translate(&el, &tr);
    let mut set = one("width", Value::String(logic::px(w / k)));
    if !(text || h == "e") { set.insert("height".into(), Value::String(logic::px(hh / k))); }
    set.insert("translate".into(), tr_value(tr));
    if img && !text { set.insert("max-width".into(), "none".into()); }
    st(|s| if let Some(r) = s.resize.as_mut() { r.set = Some(set) });
    if snap {
        let g: Vec<_> = logic::collect_guides(&slide_rect(&el), &rects, None, None, size).into_iter().filter(|g| !matches!(g, logic::Guide::Gap { .. })).collect();
        draw_guides(Some(&g));
    } else { draw_guides(None) }
    draw_sel();
    inspect::sync_fields();
}

fn end_resize() {
    let (frame, rz) = st(|s| (s.frame.clone(), s.resize.take()));
    let _ = frame.style().remove_property("pointer-events");
    if let Some(Resize { el, set: Some(set), .. }) = rz { commit_style(&el, set); flush_style(); }
    draw_guides(None);
}

// ───────────── căn & phân bố ─────────────

/// Một phần tử: căn theo slide. Nhiều phần tử: căn theo khung bao của nhóm.
pub(crate) fn align(kind: &str) {
    let (group, sel, size) = st(|s| (s.group.clone(), s.sel.clone(), (s.w, s.h)));
    let els = if group.len() > 1 { group } else { sel.into_iter().collect() };
    if els.is_empty() { return }
    flush_style();
    let rs: Vec<Rect> = els.iter().map(slide_rect).collect();
    let bx = if els.len() > 1 { logic::union_rect(&rs) } else { Rect { x: 0.0, y: 0.0, w: size.0, h: size.1 } };
    for (i, el) in els.iter().enumerate() {
        let (dx, dy) = logic::align_delta(kind, &rs[i], &bx);
        if dx.abs() < 0.25 && dy.abs() < 0.25 { continue }
        let (t, k) = (parse_t(el), k_of(el));
        let v = logic::tr_str(t.0 + dx / k, t.1 + dy / k);
        set_translate(el, &v);
        commit_style(el, one("translate", tr_value(v)));
    }
    flush_style();
    draw_sel();
    inspect::sync_fields();
}

/// Phân bố đều khoảng hở giữa ≥3 phần tử (giữ nguyên hai phần tử ngoài cùng).
pub(crate) fn distribute(ax: &str) {
    let group = st(|s| s.group.clone());
    if group.len() < 3 { return toast("Chọn ít nhất 3 phần tử (Shift + nhấp) để phân bố đều", false) }
    flush_style();
    let ax = if ax == "y" { Ax::Y } else { Ax::X };
    let rs: Vec<Rect> = group.iter().map(slide_rect).collect();
    for (i, d) in logic::distribute_plan(ax, &rs) {
        let el = &group[i];
        let (t, k) = (parse_t(el), k_of(el));
        let v = if ax == Ax::X { logic::tr_str(t.0 + d / k, t.1) } else { logic::tr_str(t.0, t.1 + d / k) };
        set_translate(el, &v);
        commit_style(el, one("translate", tr_value(v)));
    }
    flush_style();
    draw_sel();
}

// ───────────── sửa chữ ─────────────

fn clean_html(el: &Element) -> String {
    let Ok(c) = el.clone_node_with_deep(true) else { return String::new() };
    let c: Element = c.unchecked_into();
    let d = st(|s| s.doc.clone()).unwrap_or_else(doc);
    let each = |q: &str, f: &dyn Fn(Element)| {
        if let Ok(list) = c.query_selector_all(q) { for i in 0..list.length() { if let Some(n) = list.item(i) { f(n.unchecked_into()) } } }
    };
    each("svg.ic", &|s| { if let Ok(x) = d.create_element("hp-icon") { let _ = s.replace_with_with_node_1(&x); } });
    each("[data-hp]", &|x| { let _ = x.remove_attribute("data-hp"); });
    each("[contenteditable]", &|x| { let _ = x.remove_attribute("contenteditable"); });
    each(RT, &|x| x.set_text_content(Some("")));
    logic::strip_trailing_br(&c.inner_html()).to_string()
}

pub(crate) fn start_edit(el: &Element, at: Option<(f64, f64)>) {
    let orig = clean_html(el);
    st(|s| { s.editing = Some(el.clone()); s.edit_orig = orig; s.hov = None; });
    let _ = el.set_attribute("contenteditable", "true");
    js_call(el, "focus", &[]);
    let (d, w) = st(|s| (s.doc.clone(), s.fwin.clone()));
    if let (Some(d), Some(w)) = (d, w) {
        if let Ok(Some(s)) = w.get_selection() {
            let r = at.map(|(x, y)| js_call(&d, "caretRangeFromPoint", &[x.into(), y.into()])).filter(|r| !r.is_null() && !r.is_undefined());
            let _ = s.remove_all_ranges();
            match r {
                Some(r) => { let _ = s.add_range(r.unchecked_ref()); }
                None => { if let Ok(rr) = d.create_range() { let _ = rr.select_node_contents(el); let _ = s.add_range(&rr); } }
            }
        }
    }
    draw_sel();
    draw_hover();
    status("Đang sửa chữ · Enter: xuống dòng · Esc hoặc nhấp ra ngoài: xong");
}

pub(crate) fn commit_edit() {
    if !booted() { return }
    let Some(el) = st(|s| s.editing.take()) else { return };
    let _ = el.remove_attribute("contenteditable");
    if let Some(w) = st(|s| s.fwin.clone()) { if let Ok(Some(s)) = w.get_selection() { let _ = s.remove_all_ranges(); } }
    status("");
    let html = clean_html(&el);
    draw_sel();
    let orig = st(|s| s.edit_orig.clone());
    if html != orig {
        let id = id_of(&el);
        let expect = src_of(&el).map(|s| Value::String(s[0].clone())).unwrap_or(Value::Null);
        let mut o = json!({ "op": "text", "id": id, "html": html });
        if !expect.is_null() { o["expect"] = expect }
        op(json!([o]), OpOpts { reload: true, select_after: Some(id) });
    }
}

// ───────────── phím tắt ─────────────

fn key(e: &KeyboardEvent, _from_frame: bool) {
    let editing = st(|s| s.editing.is_some());
    if editing {
        let k = e.key();
        if k == "Escape" { e.prevent_default(); commit_edit(); }
        else if k == "Enter" && !(e.meta_key() || e.ctrl_key()) {
            e.prevent_default();
            if let Some(d) = st(|s| s.doc.clone()) { js_call(&d, "execCommand", &["insertLineBreak".into()]); }
        }
        return;
    }
    if !on_key(e) {
        let k = e.key();
        if matches!(k.as_str(), "Shift" | "Control" | "Alt" | "Meta" | "AltGraph" | "CapsLock") { return }
        let mods = e.ctrl_key() || e.alt_key() || e.meta_key();
        post(json!({ "kind": "key", "key": k, "mods": mods }));
        // trang trình sửa không tự xử lý phím (F5 tải lại trang, Ctrl+A chọn hết chữ…)
        e.prevent_default();
    }
}

/// Phím tắt của trình sửa; trả false nếu không dùng phím này (app xử lý).
fn on_key(e: &KeyboardEvent) -> bool {
    let m = e.meta_key() || e.ctrl_key();
    let k = e.key();
    let (sel, glen) = st(|s| (s.sel.clone(), s.group.len()));
    let kl = k.to_lowercase();
    if m && kl == "z" { e.prevent_default(); undo(e.shift_key()); return true }
    if m && kl == "y" { e.prevent_default(); undo(true); return true }
    if m && kl == "d" { e.prevent_default(); if let Some(id) = sel.as_ref().and_then(id_of) { op(json!([{ "op": "duplicate", "id": id }]), OpOpts::default()); } return true }
    if m && kl == "s" { e.prevent_default(); flush_style(); toast("Mọi thay đổi đã tự lưu", false); return true }
    if m { return false }
    if (k == "Delete" || k == "Backspace") && sel.is_some() { e.prevent_default(); remove_sel(); return true }
    if k == "Escape" && glen > 0 { e.prevent_default(); select(sel); return true }
    if k == "Escape" { e.prevent_default(); select(sel.as_ref().and_then(parent_hp)); return true }
    if k == "Enter" { if let Some(s) = sel.as_ref().filter(|s| text_editable(s)) { e.prevent_default(); start_edit(s, None); return true } }
    if kl == "p" && sel.is_none() { preview(); return true }
    if k.starts_with("Arrow") {
        let Some(sel) = sel else { return false }; // không chọn gì: app chuyển slide
        e.prevent_default();
        let step = if e.shift_key() { 10.0 } else { 1.0 };
        let els = st(|s| if s.group.len() > 1 { s.group.clone() } else { vec![sel.clone()] });
        for el in els {
            let mut t = parse_t(&el);
            match k.as_str() { "ArrowLeft" => t.0 -= step, "ArrowRight" => t.0 += step, "ArrowUp" => t.1 -= step, "ArrowDown" => t.1 += step, _ => {} }
            live_style(&el, one("translate", tr_value(logic::tr_str(t.0, t.1))));
        }
        inspect::sync_fields();
        return true;
    }
    false
}

pub(crate) fn remove_sel() {
    let (group, sel) = st(|s| (s.group.clone(), s.sel.clone()));
    if group.len() > 1 {
        let ops: Vec<Value> = group.iter().filter_map(id_of).map(|id| json!({ "op": "remove", "id": id })).collect();
        st(|s| { s.group.clear(); s.sel = None; });
        op(Value::Array(ops), OpOpts { reload: false, select_after: Some(None) });
        return;
    }
    let Some(sel) = sel else { return };
    if let Some(id) = id_of(&sel) { op(json!([{ "op": "remove", "id": id }]), OpOpts { reload: false, select_after: Some(None) }); }
    st(|s| s.sel = None);
}

// ───────────── xem hiệu ứng ─────────────

pub(crate) fn preview() {
    let (d, w, previewing) = st(|s| (s.doc.clone(), s.fwin.clone(), s.previewing));
    let (Some(d), Some(w)) = (d, w) else { return };
    if previewing { return }
    commit_edit();
    flush_style();
    let css = d.query_selector("style[data-hpedit]").ok().flatten();
    let txt = css.as_ref().and_then(|c| c.text_content()).unwrap_or_default();
    let Some(body) = d.body() else { return };
    // 1) về trạng thái "chưa hiện" ngay (vẫn đang tắt transition)
    let _ = body.class_list().remove_1("go");
    let _ = body.offset_width();
    // 2) bật lại transition + chuyển động lặp rồi phát
    if let Some(c) = &css { c.set_text_content(Some("[contenteditable=true]{outline:none}aside.notes{display:none!important}")) }
    st(|s| { s.previewing = true; s.preview_css = css.map(|c| (c, txt)); });
    draw_sel();
    draw_hover();
    let mut longest: f64 = 2200.0;
    if let Ok(list) = d.query_selector_all("[data-a], .bar-fill, .draw") {
        for i in 0..list.length() {
            let Some(el) = list.item(i).map(|n| n.unchecked_into::<Element>()) else { continue };
            let Ok(Some(cs)) = w.get_computed_style(&el) else { continue };
            let dur = cs.get_property_value("transition-duration").unwrap_or_default();
            let del = cs.get_property_value("transition-delay").unwrap_or_default();
            let mut m: f64 = 0.0;
            for j in 0..dur.split(',').count() { m = m.max(logic::css_time_ms(&del, j) + logic::css_time_ms(&dur, j)) }
            longest = longest.max(m + 300.0);
        }
    }
    if let Ok(list) = d.query_selector_all("[data-count]") {
        for i in 0..list.length() {
            let Some(el) = list.item(i).map(|n| n.unchecked_into::<Element>()) else { continue };
            let st0 = logic::count_start_ms(el.get_attribute("data-start").as_deref(), el.get_attribute("data-delay").as_deref());
            let dur = el.get_attribute("data-dur").map(|v| logic::js_plus(&v) * 1000.0).unwrap_or(1600.0);
            longest = longest.max(st0 + dur + 300.0);
        }
    }
    let longest = longest.min(45000.0);
    raf(move || {
        let rp = js_get(&w, "replay");
        if rp.is_function() { js_call(&w, "replay", &[]); } else { let _ = body.class_list().add_1("go"); post_play(&w); }
    });
    status("Đang xem hiệu ứng… (nhấp vào slide để dừng)");
    let t = timeout(longest as i32, preview_stop);
    st(|s| s.preview_timer = Some(t));
}

pub(crate) fn preview_stop() {
    let (t, css, d, was) = st(|s| { let was = s.previewing; s.previewing = false; (s.preview_timer.take(), s.preview_css.take(), s.doc.clone(), was) });
    clear_timeout(t);
    if !was { return }
    if let Some((c, txt)) = css { if c.is_connected() { c.set_text_content(Some(&txt)) } }
    if let Some(b) = d.and_then(|d| d.body()) { let _ = b.class_list().add_1("go"); }
    draw_sel();
    status("");
}

/// Bộ slide hỗ trợ những gì: hệ data-a, lớp chuyển động lặp, phiên bản deck.js.
pub(crate) fn detect_caps(d: &Document, w: &Window) -> Caps {
    let mut sels: Vec<String> = Vec::new();
    let sheets = js_get(d, "styleSheets");
    let n = js_get(&sheets, "length").as_f64().unwrap_or(0.0) as u32;
    for i in 0..n {
        let sh = js_call(&sheets, "item", &[i.into()]);
        let owner = js_get(&sh, "ownerNode");
        if owner.is_object() && js_call(&owner, "hasAttribute", &["data-hpedit".into()]).is_truthy() { continue }
        // bảng kiểu khác nguồn: đọc cssRules ném lỗi → bỏ qua
        let Ok(rules) = js_sys::Reflect::get(&sh, &"cssRules".into()) else { continue };
        let m = js_get(&rules, "length").as_f64().unwrap_or(0.0) as u32;
        for j in 0..m {
            let r = js_call(&rules, "item", &[j.into()]);
            if let Some(s) = js_get(&r, "selectorText").as_string() { sels.push(s) }
        }
    }
    let all = sels.join(" , ");
    let has_class = |c: &str| {
        let pat = format!(".{c}");
        all.match_indices(&pat).any(|(i, _)| all[i + pat.len()..].chars().next().is_none_or(|ch| !(ch.is_alphanumeric() || ch == '_' || ch == '-')))
    };
    let rt = logic::js_plus(&js_get(w, "DECK_RUNTIME").as_f64().map(logic::fmt_num).or_else(|| js_get(w, "DECK_RUNTIME").as_string()).unwrap_or_else(|| "1".into()));
    Caps {
        data_a: all.contains("[data-a"),
        loops: super::panel::LOOPS.iter().filter(|(c, _)| has_class(c)).map(|(a, b)| (a.to_string(), b.to_string())).collect(),
        runtime: if rt.is_nan() || rt == 0.0 { 1.0 } else { rt },
    }
}
