//! Cột "Thuộc tính": đọc thông tin phần tử từ DOM, vẽ bảng (panel.rs) và xử lý thao tác trên bảng
//! (bắt sự kiện một chỗ trên `#inspector` thay cho bindElementPanel / bindSlidePanel / bindShared).

use super::canvas::{self, friendly, parent_hp, shared_of, slide_rect, stage_el, text_editable};
use super::logic;
use super::panel::{self, CountInfo, ElInfo, SlideInfo, Suggest};
use super::*;
use web_sys::{Event, HtmlInputElement, KeyboardEvent};

fn q(sel: &str) -> Option<Element> { st(|s| s.insp.clone()).query_selector(sel).ok().flatten() }

fn input_value(el: &Element) -> String { js_get(el, "value").as_string().unwrap_or_default() }
fn set_input_value(el: &Element, v: &str) { js_set(el, "value", v.into()) }

/// Bộ slide lấy danh sách slide từ assets/config.js (có DECK chung).
fn cfg_source() -> bool {
    let (m, w) = st(|s| (s.meta.as_ref().and_then(|m| m.config), s.fwin.clone()));
    if let Some(c) = m { return c }
    let Some(w) = w else { return false };
    js_get(&w, "DECK").is_object() && js_sys::Array::is_array(&js_get(&w, "SLIDES"))
}

fn deck_value(key: &str) -> Option<String> {
    let w = st(|s| s.fwin.clone())?;
    let d = js_get(&w, "DECK");
    if !d.is_object() { return None }
    let v = js_get(&d, key);
    Some(if v.is_null() || v.is_undefined() { String::new() } else if let Some(s) = v.as_string() { s } else if let Some(n) = v.as_f64() { logic::fmt_num(n) } else { js_sys::JSON::stringify(&v).ok().and_then(|s| s.as_string()).unwrap_or_default() })
}

fn palette() -> Vec<(String, String)> {
    let mut out = Vec::new();
    let (d, w) = st(|s| (s.doc.clone(), s.fwin.clone()));
    if let (Some(d), Some(w)) = (d, w) {
        if let Some(root) = d.document_element() {
            if let Ok(Some(cs)) = w.get_computed_style(&root) {
                for v in panel::VARS {
                    let c = cs.get_property_value(v).unwrap_or_default().trim().to_string();
                    if !c.is_empty() { out.push((format!("var({v})"), c)) }
                }
            }
        }
    }
    out.push(("#ffffff".into(), "#ffffff".into()));
    out.push(("#000000".into(), "#000000".into()));
    out
}

fn el_info(sel: &Element) -> ElInfo {
    let w = st(|s| s.fwin.clone()).unwrap();
    let cs = w.get_computed_style(sel).ok().flatten();
    let c = |k: &str| cs.as_ref().and_then(|c| c.get_property_value(k).ok()).unwrap_or_default();
    let s = |k: &str| get_css(sel, k);
    let t = canvas::parse_t(sel);
    let r = slide_rect(sel);
    let is_img = sel.tag_name().eq_ignore_ascii_case("img");
    let txt = text_editable(sel);
    let cnt = if sel.matches("[data-count]").unwrap_or(false) { Some(sel.clone()) } else { sel.query_selector("[data-count]").ok().flatten() };
    let cfg = if sel.matches("[data-cfg]").unwrap_or(false) {
        let k = sel.get_attribute("data-cfg").unwrap_or_default();
        let v = if cfg_source() { deck_value(&k) } else { None };
        Some((k, v))
    } else { None };
    let shared = shared_of(sel).map(|root| (root.get_attribute("data-shared").unwrap_or_default(), root == *sel));
    let stage_child = shared.is_none() && stage_el().is_some_and(|stg| sel.parent_element().as_ref() == Some(&stg));
    let caps = st(|s| s.caps.clone());
    let cur_loop = caps.loops.iter().find(|(c, _)| sel.class_list().contains(c)).map(|(c, _)| c.clone()).unwrap_or_default();
    let src = canvas::src_of(sel);
    let ga = |e: &Element, k: &str| e.get_attribute(k).unwrap_or_default();
    ElInfo {
        friendly: friendly(sel).into(),
        tag: sel.tag_name(),
        class_name: sel.get_attribute("class").unwrap_or_default(),
        has_parent: parent_hp(sel).is_some(),
        txt,
        script_text: canvas::script_text(sel),
        cfg,
        shared,
        stage_child,
        tx: t.0,
        ty: t.1,
        style_width: s("width"),
        style_height: s("height"),
        rect_w: r.w,
        rect_h: r.h,
        is_img,
        style_font_size: s("font-size"),
        cs_font_size: c("font-size"),
        style_font_weight: s("font-weight"),
        cs_font_weight: c("font-weight"),
        style_line_height: s("line-height"),
        cs_line_height: c("line-height"),
        cs_text_align: c("text-align"),
        cs_color: c("color"),
        cs_bg: c("background-color"),
        style_radius: s("border-radius"),
        cs_radius: c("border-top-left-radius"),
        style_opacity: s("opacity"),
        style_object_fit: s("object-fit"),
        data_a: ga(sel, "data-a"),
        bar_or_draw: sel.matches(".bar-fill, .draw").unwrap_or(false),
        order: s("--d"),
        cs_d: c("--d"),
        st_delay: s("transition-delay"),
        st_dur: s("transition-duration"),
        st_ease: s("transition-timing-function"),
        caps_data_a: caps.data_a,
        runtime: caps.runtime,
        count: cnt.map(|e| CountInfo {
            count: ga(&e, "data-count"), dec: ga(&e, "data-dec"), dur: ga(&e, "data-dur"), start: ga(&e, "data-start"),
            prefix: ga(&e, "data-prefix"), suffix: ga(&e, "data-suffix"), delay: ga(&e, "data-delay"), group_off: e.get_attribute("data-group").as_deref() == Some("0"),
        }),
        loops: caps.loops.clone(),
        cur_loop,
        st_anim_dur: s("animation-duration"),
        cs_anim_dur: c("animation-duration"),
        src_class: src.as_ref().map(|x| x[1].clone()).unwrap_or_else(|| sel.get_attribute("class").unwrap_or_default()),
        src_style: src.as_ref().map(|x| x[2].clone()).unwrap_or_else(|| sel.get_attribute("style").unwrap_or_default()),
        palette: palette(),
    }
}

fn slide_info() -> SlideInfo {
    let (meta, idx, w, d, suggest) = st(|s| (s.meta.clone(), s.idx, s.fwin.clone(), s.doc.clone(), s.suggest.clone()));
    let stg = stage_el();
    // thông tin slide: app gửi kèm edit_load; thiếu thì đọc window.SLIDES[idx] (bộ slide config.js)
    let meta = meta.unwrap_or_else(|| {
        let it = w.as_ref().map(|w| js_get(&js_get(w, "SLIDES"), &idx.to_string())).unwrap_or(JsValue::UNDEFINED);
        Meta {
            title: js_get(&it, "title").as_string().unwrap_or_default(),
            transition: js_get(&it, "transition").as_string().unwrap_or_default(),
            transition_duration: js_get(&it, "transitionDuration").as_f64(),
            config: None,
        }
    });
    let shared = d.and_then(|d| d.query_selector_all("[data-shared][data-hp]").ok()).map(|l| (0..l.length()).filter_map(|i| l.item(i)).map(|n| {
        let e: Element = n.unchecked_into();
        (e.get_attribute("data-hp").unwrap_or_default(), e.get_attribute("data-shared").unwrap_or_default())
    }).collect()).unwrap_or_default();
    let stage_bg = match (&stg, &w) { (Some(e), Some(w)) => w.get_computed_style(e).ok().flatten().and_then(|c| c.get_property_value("background-color").ok()).unwrap_or_default(), _ => String::new() };
    SlideInfo {
        title: meta.title,
        transition: meta.transition,
        transition_duration: meta.transition_duration,
        stage: stg.is_some(),
        dark: stg.as_ref().is_some_and(|e| e.class_list().contains("dark")),
        nofoot: stg.as_ref().is_some_and(|e| e.has_attribute("data-nofoot")),
        stage_bg,
        palette: palette(),
        deck_title: if cfg_source() { deck_value("title") } else { None },
        shared,
        suggest: suggest.iter().map(|g| Suggest { sig: g.sig.clone(), label: g.label.clone(), n_files: g.files.len() }).collect(),
    }
}

/// Vẽ lại cột thuộc tính theo phần tử đang chọn (renderInspector).
pub(crate) fn render() {
    if !booted() { return }
    let (insp, d, sel, group) = st(|s| (s.insp.clone(), s.doc.clone(), s.sel.clone(), s.group.clone()));
    if d.is_none() {
        insp.set_inner_html("<div class=\"empty\">Đang tải…</div>");
    } else if let Some(sel) = sel.filter(|_| group.len() <= 1) {
        let info = el_info(&sel);
        insp.set_inner_html(&panel::element_panel(&info));
        if let Some((key, _)) = info.shared { fetch_shared_info(sel, key) }
    } else if group.len() > 1 {
        insp.set_inner_html(&panel::group_panel(group.len()));
    } else {
        insp.set_inner_html(&panel::slide_panel(&slide_info()));
    }
    notify_sel();
}

/// Báo app vùng chọn mới (chỉ khi đổi).
fn notify_sel() {
    let (sel, group) = st(|s| (s.sel.clone(), s.group.clone()));
    let (ids, label): (Vec<Value>, String) = if group.len() > 1 {
        (group.iter().filter_map(id_of).map(Value::from).collect(), format!("{} phần tử", group.len()))
    } else {
        match &sel { Some(e) => (id_of(e).into_iter().map(Value::from).collect(), friendly(e).into()), None => (vec![], String::new()) }
    };
    let msg = json!({ "kind": "edit-sel", "ids": ids, "label": label });
    let s = msg.to_string();
    if st(|x| std::mem::replace(&mut x.last_sel_msg, s.clone())) != s { post(msg) }
}

fn fetch_shared_info(el: Element, key: String) {
    wasm_bindgen_futures::spawn_local(async move {
        let f = st(|s| s.file.clone());
        let r = rpc("shared", json!([f, "info", { "key": key }])).await;
        if !ok(&r) || st(|s| s.sel.as_ref() != Some(&el)) { return }
        let Some(b) = q("#shInfo") else { return };
        let states: Vec<String> = r["slides"].as_array().map(|a| a.iter().map(|x| x["state"].as_str().unwrap_or("").to_string()).collect()).unwrap_or_default();
        b.set_inner_html(&panel::shared_info_html(&states));
    });
}

/// Cập nhật ô vị trí/kích thước khi đang kéo, đổi cỡ, dịch bằng phím.
pub(crate) fn sync_fields() {
    let Some(sel) = st(|s| s.sel.clone()) else { return };
    let t = canvas::parse_t(&sel);
    let set = |k: &str, v: String| if let Some(i) = q(&format!("[data-k=\"{k}\"]")) { set_input_value(&i, &v) };
    set("tx", logic::fmt_num(logic::js_round(t.0)));
    set("ty", logic::fmt_num(logic::js_round(t.1)));
    for k in ["width", "height"] {
        let v = get_css(&sel, k);
        if !v.is_empty() { set(k, logic::fmt_num(logic::parse_float(&v))) }
    }
}

// ───────────── sự kiện trên bảng ─────────────

fn closest(t: &Element, sel: &str) -> Option<Element> { t.closest(sel).ok().flatten() }

pub(crate) fn boot() {
    let insp = st(|s| s.insp.clone());
    listen::<Event>(&insp, "click", false, |e| { if let Some(t) = e.target().and_then(|t| t.dyn_into::<Element>().ok()) { on_click(&t) } });
    listen::<Event>(&insp, "input", false, |e| { if let Some(t) = e.target().and_then(|t| t.dyn_into::<Element>().ok()) { on_input(&t) } });
    listen::<Event>(&insp, "change", false, |e| { if let Some(t) = e.target().and_then(|t| t.dyn_into::<Element>().ok()) { on_change(&t) } });
    listen::<KeyboardEvent>(&insp, "keydown", false, |e| {
        if e.key() == "Enter" && e.target().and_then(|t| t.dyn_into::<Element>().ok()).is_some_and(|t| t.id() == "compName") { save_comp() }
    });
    if let Some(tab) = by_id("tabAi") { listen::<Event>(&tab, "click", false, |_| post(json!({ "kind": "tab", "tab": "ai" }))) }
}

fn on_click(t: &Element) {
    let sel = st(|s| s.sel.clone());
    if let Some(b) = closest(t, "[data-act]") { return act(&b.get_attribute("data-act").unwrap_or_default()) }
    if let Some(b) = closest(t, "[data-align]") { return canvas::align(&b.get_attribute("data-align").unwrap_or_default()) }
    if let Some(b) = closest(t, "[data-dist]") { return canvas::distribute(&b.get_attribute("data-dist").unwrap_or_default()) }
    if let Some(b) = closest(t, "[data-gact]") {
        return if b.get_attribute("data-gact").as_deref() == Some("del") { canvas::remove_sel() } else { canvas::select(sel) };
    }
    if let Some(b) = closest(t, "[data-sh]") { return shared_btn(&b) }
    if let Some(b) = closest(t, "[data-pick]") {
        let id = b.get_attribute("data-pick").unwrap_or_default();
        let d = st(|s| s.doc.clone());
        return canvas::select(d.and_then(|d| d.query_selector(&format!("[data-hp=\"{id}\"]")).ok().flatten()));
    }
    if let Some(b) = closest(t, "[data-link]") { return link_suggest(b.get_attribute("data-link").and_then(|v| v.parse().ok()).unwrap_or(usize::MAX)) }
    if let (Some(b), Some(sg)) = (closest(t, ".seg button"), closest(t, ".seg")) {
        let kids = sg.query_selector_all("button");
        if let Ok(k) = kids { for i in 0..k.length() { if let Some(x) = k.item(i).map(|n| n.unchecked_into::<Element>()) { let _ = x.class_list().toggle_with_force("on", x == b); } } }
        if let Some(sel) = sel { live_style(&sel, canvas::one(&sg.get_attribute("data-seg").unwrap_or_default(), Value::String(b.get_attribute("data-v").unwrap_or_default()))) }
        return;
    }
    if let (Some(b), Some(row)) = (closest(t, ".sw"), closest(t, ".colors")) {
        let v = b.get_attribute("data-v").unwrap_or_default();
        if let Some(el) = color_target(&row) { live_style(&el, canvas::one(&row.get_attribute("data-color").unwrap_or_default(), if v.is_empty() { Value::Null } else { Value::String(v) })) }
        return;
    }
    if t.id() == "compOk" { return save_comp() }
    if t.id() == "compCancel" { render() }
}

fn color_target(row: &Element) -> Option<Element> {
    if row.get_attribute("data-target").as_deref() == Some("stage") { stage_el() } else { st(|s| s.sel.clone()) }
}

fn on_input(t: &Element) {
    if t.matches("input[data-k],select[data-k]").unwrap_or(false) { return field_input(t) }
    if t.matches(".colors input[type=color]").unwrap_or(false) {
        let Some(row) = closest(t, ".colors") else { return };
        if let Some(el) = color_target(&row) { live_style(&el, canvas::one(&row.get_attribute("data-color").unwrap_or_default(), Value::String(input_value(t)))) }
    }
}

fn field_input(inp: &Element) {
    let Some(el) = st(|s| s.sel.clone()) else { return };
    let k = inp.get_attribute("data-k").unwrap_or_default();
    let v = input_value(inp);
    if k == "tx" || k == "ty" {
        let mut t = canvas::parse_t(&el);
        let n = logic::parse_float(&v);
        let n = if n.is_nan() { 0.0 } else { n };
        if k == "tx" { t.0 = n } else { t.1 = n }
        return live_style(&el, canvas::one("translate", logic::tr_str(t.0, t.1).map(Value::String).unwrap_or(Value::Null)));
    }
    let is_select = inp.tag_name().eq_ignore_ascii_case("select");
    let val = logic::field_value(&k, &v, is_select);
    let mut set = canvas::one(&k, val.clone().map(Value::String).unwrap_or(Value::Null));
    if (k == "width" || k == "height") && el.tag_name().eq_ignore_ascii_case("img") && val.is_some() { set.insert("max-width".into(), "none".into()); }
    live_style(&el, set);
}

fn on_change(t: &Element) {
    let id = t.id();
    let checked = || t.dyn_ref::<HtmlInputElement>().is_some_and(|i| i.checked());
    // rời ô số: hiện lại giá trị đã giới hạn (vd nhập 99 giây → 10)
    if t.matches("input[type=number][data-k]").unwrap_or(false) {
        let g = |a: &str| t.get_attribute(a).unwrap_or_default();
        if let Some(v) = logic::clamp_input(&input_value(t), &g("min"), &g("max")) { set_input_value(t, &v); field_input(t); }
        return;
    }
    let sel = st(|s| s.sel.clone());
    if t.has_attribute("data-anim") {
        let Some(el) = sel else { return };
        let v = input_value(t);
        if v.is_empty() { let _ = el.remove_attribute("data-a"); } else { let _ = el.set_attribute("data-a", &v); }
        let p = op_p(json!([{ "op": "attr", "id": id_of(&el), "name": "data-a", "value": if v.is_empty() { Value::Null } else { Value::String(v) } }]), OpOpts::default());
        return then(p, canvas::preview);
    }
    if t.has_attribute("data-ca") || t.has_attribute("data-cgroup") {
        let Some(el) = sel else { return };
        let Some(cnt) = (if el.matches("[data-count]").unwrap_or(false) { Some(el.clone()) } else { el.query_selector("[data-count]").ok().flatten() }) else { return };
        let (name, value) = if t.has_attribute("data-cgroup") {
            ("data-group".to_string(), if checked() { None } else { Some("0".to_string()) })
        } else {
            let name = t.get_attribute("data-ca").unwrap_or_default();
            let is_num = t.get_attribute("type").as_deref() == Some("number");
            let (shown, v) = logic::count_attr(&name, is_num, &input_value(t));
            if is_num { set_input_value(t, &shown) }
            (name, v)
        };
        match &value { Some(v) => { let _ = cnt.set_attribute(&name, v); } None => { let _ = cnt.remove_attribute(&name); } }
        let p = op_p(json!([{ "op": "attr", "id": id_of(&cnt), "name": name, "value": value }]), OpOpts::default());
        return then(p, canvas::preview);
    }
    if t.has_attribute("data-loop") {
        let Some(el) = sel else { return };
        let names: Vec<String> = st(|s| s.caps.loops.iter().map(|(c, _)| c.clone()).collect());
        let v = input_value(t);
        for c in &names { let _ = el.class_list().remove_1(c); }
        if !v.is_empty() { let _ = el.class_list().add_1(&v); }
        let mut ops = vec![json!({ "op": "class", "id": id_of(&el), "remove": names, "add": if v.is_empty() { vec![] } else { vec![v.clone()] } })];
        if v.is_empty() { ops.push(json!({ "op": "style", "id": id_of(&el), "set": { "animation-duration": null } })) }
        return then(op_p(Value::Array(ops), OpOpts::default()), render);
    }
    if let Some(a) = t.get_attribute("data-attr") {
        let Some(el) = sel else { return };
        let v = input_value(t).trim().to_string();
        let id = id_of(&el);
        op(json!([{ "op": "attr", "id": id, "name": a, "value": if v.is_empty() { Value::Null } else { Value::String(v) } }]), OpOpts { reload: true, select_after: Some(id) });
        return;
    }
    match id.as_str() {
        "cfgVal" => set_deck(t.get_attribute("data-key").unwrap_or_default(), input_value(t).trim().to_string()),
        "deckTitle" => set_deck("title".into(), input_value(t).trim().to_string()),
        "sTitle" => meta("title", Value::String(input_value(t).trim().to_string())),
        "sTrans" => { let v = input_value(t); meta("transition", if v.is_empty() { Value::Null } else { Value::String(v) }) }
        "sTransDur" => {
            let n = logic::js_plus(&input_value(t));
            meta("transitionDuration", if n > 0.0 { json!(n.clamp(0.1, 5.0)) } else { Value::Null })
        }
        "sDark" => {
            let Some(stg) = stage_el() else { return };
            let on = checked();
            let _ = stg.class_list().toggle_with_force("dark", on);
            op(json!([{ "op": "class", "id": id_of(&stg), (if on { "add" } else { "remove" }): ["dark"] }]), OpOpts::default());
        }
        "sFoot" => {
            let Some(stg) = stage_el() else { return };
            op(json!([{ "op": "attr", "id": id_of(&stg), "name": "data-nofoot", "value": if checked() { Value::Null } else { Value::String(String::new()) } }]), OpOpts { reload: true, select_after: None });
        }
        _ => {}
    }
}

/// Đổi thông tin slide (tiêu đề, chuyển cảnh) trong deck.json / config.js.
fn meta(k: &'static str, v: Value) {
    wasm_bindgen_futures::spawn_local(async move {
        let (i, f) = st(|s| (s.idx, s.file.clone()));
        let mut a = json!({ "i": i });
        a[k] = v.clone();
        let r = rpc("slides", json!(["meta", a])).await;
        if !ok(&r) { return toast(&err_text(&r), true) }
        st(|s| {
            let m = s.meta.get_or_insert_with(Meta::default);
            match k {
                "title" => m.title = v.as_str().unwrap_or("").to_string(),
                "transition" => m.transition = v.as_str().unwrap_or("").to_string(),
                _ => m.transition_duration = v.as_f64(),
            }
        });
        saved();
        post(json!({ "kind": "edit-changed", "file": f, "structural": false, "also": [], "slides": true }));
    });
}

fn act(a: &str) {
    let Some(el) = st(|s| s.sel.clone()) else { if a == "preview" { canvas::preview() } return };
    match a {
        "parent" => canvas::select(parent_hp(&el)),
        "edit" => canvas::start_edit(&el, None),
        "dup" => { op(json!([{ "op": "duplicate", "id": id_of(&el) }]), OpOpts::default()); }
        "del" => canvas::remove_sel(),
        "preview" => canvas::preview(),
        "resetpos" => {
            let mut m = Map::new();
            for k in ["translate", "width", "height", "max-width"] { m.insert(k.into(), Value::Null); }
            live_style(&el, m);
            render();
        }
        "img" => pick_image(if el.tag_name().eq_ignore_ascii_case("img") { "replace" } else { "place" }),
        "savecomp" => {
            let Some(b) = q("#saveComp") else { return };
            b.set_inner_html(&panel::save_comp_form(friendly(&el)));
            if let Some(n) = q("#compName") { if let Some(h) = n.dyn_ref::<HtmlElement>() { let _ = h.focus(); } js_call(&n, "select", &[]); }
        }
        _ => {}
    }
}

fn save_comp() {
    let Some(el) = st(|s| s.sel.clone()) else { return };
    let name = q("#compName").map(|n| input_value(&n).trim().to_string()).unwrap_or_default();
    wasm_bindgen_futures::spawn_local(async move {
        flush_style();
        settle().await;
        let r = slide_rect(&el);
        let f = st(|s| s.file.clone());
        let res = rpc("saveComponent", json!([{ "rel": f, "id": id_of(&el), "name": name, "w": r.w, "h": r.h, "css": collect_css(&el) }])).await;
        if !ok(&res) { return toast(&err_text(&res), true) }
        toast(&format!("Đã lưu component “{}”", res["item"]["name"].as_str().unwrap_or("")), false);
        render();
        post(json!({ "kind": "component-saved", "item": res["item"].clone() }));
    });
}

/// CSS riêng của slide áp vào khối (để component mang sang slide khác vẫn đúng).
fn collect_css(el: &Element) -> String {
    let mut out: Vec<String> = Vec::new();
    let Some(d) = st(|s| s.doc.clone()) else { return String::new() };
    let Ok(styles) = d.query_selector_all("style") else { return String::new() };
    let try_match = |base: &str| el.matches(base).unwrap_or(false) || el.query_selector(base).ok().flatten().is_some();
    for i in 0..styles.length() {
        let Some(s) = styles.item(i).map(|n| n.unchecked_into::<Element>()) else { continue };
        if s.has_attribute("data-hpedit") || s.has_attribute("data-hp") { continue }
        let Ok(rules) = js_sys::Reflect::get(&js_get(&s, "sheet"), &"cssRules".into()) else { continue };
        let n = js_get(&rules, "length").as_f64().unwrap_or(0.0) as u32;
        for j in 0..n {
            let r = js_call(&rules, "item", &[j.into()]);
            let Some(st_) = js_get(&r, "selectorText").as_string() else { continue };
            let hit = st_.split(',').map(str::trim).any(|x| {
                let base = logic::strip_pseudo(x);
                let nogo = match base.strip_prefix(".go") { Some(r) if r.starts_with(char::is_whitespace) => r.trim_start().to_string(), _ => base.clone() };
                try_match(&base) || try_match(&nogo)
            });
            if hit { if let Some(t) = js_get(&r, "cssText").as_string() { out.push(t) } }
        }
    }
    out.join("\n")
}

// ───────────── khối dùng chung ─────────────

type Msg = Box<dyn Fn(&Value) -> String>;

async fn shared(action: &str, args: Value, keep_sel: bool, msg: Option<Msg>) -> Value {
    canvas::commit_edit();
    flush_style();
    settle().await;
    let f = st(|s| s.file.clone());
    let r = rpc("shared", json!([f, action, args])).await;
    if !ok(&r) {
        toast(&err_text(&r), true);
        if r["code"].as_str() == Some("STALE") { reload(None) }
        return r;
    }
    if r["changed"].as_bool() == Some(true) {
        saved();
        post(json!({ "kind": "edit-changed", "file": f, "structural": r["structural"].as_bool() == Some(true), "also": r["also"].clone() }));
    }
    match msg { Some(m) => toast(&m(&r), false), None => sync_note(&r) }
    if r["structural"].as_bool() == Some(true) {
        let cur = st(|s| s.sel.as_ref().and_then(id_of));
        reload(if keep_sel { r["selectId"].as_u64().map(|x| x as usize).or(cur) } else { None });
    }
    update_history();
    r
}

fn also_n(r: &Value) -> usize { r["also"].as_array().map(Vec::len).unwrap_or(0) }

fn shared_btn(b: &Element) {
    let a = b.get_attribute("data-sh").unwrap_or_default();
    let Some(el) = st(|s| s.sel.clone()) else { return };
    let root = shared_of(&el);
    let (h, v) = st(|s| (s.h, s.src_v.clone()));
    match a.as_str() {
        "root" => canvas::select(root),
        "share" => {
            let r = slide_rect(&el);
            let key = logic::share_key(r.y + r.h / 2.0, h);
            let args = json!({ "id": id_of(&el), "key": key, "css": collect_css(&el), "v": v });
            wasm_bindgen_futures::spawn_local(async move {
                shared("share", args, true, Some(Box::new(|r: &Value| format!("Đã dùng chung “{}” cho {} slide", r["key"].as_str().unwrap_or(""), also_n(r) + 1)))).await;
            });
        }
        "push" => {
            let Some(root) = root else { return };
            let args = json!({ "id": id_of(&root), "v": v });
            wasm_bindgen_futures::spawn_local(async move {
                shared("share", args, true, Some(Box::new(|r: &Value| if also_n(r) > 0 { format!("Đã đồng bộ {} slide khác", also_n(r)) } else { "Mọi slide đã giống nhau".into() }))).await;
            });
        }
        "unlink" => {
            let Some(root) = root else { return };
            let id = id_of(&root);
            op(json!([{ "op": "attr", "id": id, "name": "data-shared", "value": null }]), OpOpts { reload: true, select_after: Some(id) });
        }
        "removeAll" => {
            let Some(root) = root else { return };
            if b.get_attribute("data-sure").as_deref() != Some("1") {
                let _ = b.set_attribute("data-sure", "1");
                b.set_text_content(Some("Bấm lần nữa để xoá ở mọi slide"));
                return;
            }
            let args = json!({ "key": root.get_attribute("data-shared").unwrap_or_default() });
            wasm_bindgen_futures::spawn_local(async move {
                shared("removeAll", args, false, Some(Box::new(|r: &Value| format!("Đã xoá khỏi {} slide (hoàn tác bằng ⌘/Ctrl+Z)", also_n(r) + 1)))).await;
            });
        }
        _ => {}
    }
}

fn set_deck(key: String, value: String) {
    wasm_bindgen_futures::spawn_local(async move {
        let r = rpc("setDeck", json!([key, value])).await;
        if !ok(&r) { return toast(&err_text(&r), true) }
        if r["changed"].as_bool() == Some(true) {
            toast("Đã đổi ở mọi slide (assets/config.js)", false);
            let f = st(|s| s.file.clone());
            post(json!({ "kind": "edit-changed", "file": f, "structural": false, "also": [], "deck": true }));
            let id = st(|s| s.sel.as_ref().and_then(id_of));
            reload(id);
        }
    });
}

/// Gợi ý liên kết: khối giống hệt nhau ở nhiều slide (chỉ khối có ở slide đang xem).
pub(crate) fn load_suggest() {
    wasm_bindgen_futures::spawn_local(async {
        let f = st(|s| s.file.clone());
        let r = rpc("shared", json!([f, "suggest"])).await;
        if !ok(&r) || st(|s| s.file != f) { return }
        let list: Vec<SuggestFull> = r["list"].as_array().map(|a| a.iter().map(|g| SuggestFull {
            sig: g["sig"].as_str().unwrap_or("").into(),
            label: g["label"].as_str().unwrap_or("").into(),
            files: g["files"].as_array().map(|x| x.iter().filter_map(|v| v.as_str().map(str::to_string)).collect()).unwrap_or_default(),
        }).filter(|g| g.files.contains(&f)).take(6).collect()).unwrap_or_default();
        let any = !list.is_empty();
        let html = panel::suggest_html(&list.iter().map(|g| Suggest { sig: g.sig.clone(), label: g.label.clone(), n_files: g.files.len() }).collect::<Vec<_>>());
        st(|s| s.suggest = list);
        match q("#shSuggest") {
            Some(b) => b.set_inner_html(&html),
            None => if any && st(|s| s.sel.is_none()) { render() },
        }
    });
}

fn link_suggest(i: usize) {
    let Some(g) = st(|s| s.suggest.get(i).cloned()) else { return };
    let h = st(|s| s.h);
    let host = stage_el().or_else(|| st(|s| s.doc.clone()).and_then(|d| d.body()).map(Element::from));
    let mut y = 0.0;
    if let Some(host) = host {
        let kids = host.children();
        for j in 0..kids.length() {
            let Some(e) = kids.item(j) else { continue };
            let t = e.text_content().unwrap_or_default();
            let t = t.trim();
            let head = String::from_utf16_lossy(&t.encode_utf16().take(10).collect::<Vec<u16>>());
            if !t.is_empty() && g.label.starts_with(&head) { y = slide_rect(&e).y; break }
        }
    }
    st(|s| s.suggest.clear());
    let key = if y > h * 2.0 / 3.0 { "chan-trang" } else if y < h / 3.0 { "dau-trang" } else { "khoi-chung" };
    let args = json!({ "sig": g.sig, "key": key });
    wasm_bindgen_futures::spawn_local(async move {
        shared("link", args, false, Some(Box::new(|r: &Value| format!("Đã liên kết “{}” ở {} slide", r["key"].as_str().unwrap_or(""), also_n(r) + 1)))).await;
    });
}

// ───────────── chèn component, ảnh ─────────────

pub(crate) fn insert_comp(cid: String, x: Option<f64>, y: Option<f64>) {
    wasm_bindgen_futures::spawn_local(async move {
        if st(|s| s.doc.is_none()) { return }
        canvas::commit_edit();
        flush_style();
        settle().await;
        let Some(stg) = stage_el() else { return toast("Slide này không có khung .stage để chèn", true) };
        let x = match x {
            Some(x) => x,
            None => {
                let r = rpc("components", json!([])).await;
                let w = r["list"].as_array().and_then(|a| a.iter().find(|c| c["id"].as_str() == Some(&cid))).and_then(|c| c["w"].as_f64()).unwrap_or(800.0);
                logic::js_round((st(|s| s.w) - w) / 2.0)
            }
        };
        let y = y.unwrap_or(380.0);
        let (f, v) = st(|s| (s.file.clone(), s.src_v.clone()));
        let r = rpc("insertComponent", json!([f, id_of(&stg), cid, x, y, v])).await;
        if !ok(&r) { return toast(&err_text(&r), true) }
        saved();
        post(json!({ "kind": "edit-changed", "file": f, "structural": true, "also": [] }));
        reload(r["selectId"].as_u64().map(|x| x as usize));
    });
}

fn pick_image(mode: &str) {
    st(|s| s.pick_mode = mode.to_string());
    post(json!({ "kind": "pick-image", "for": mode }));
}

/// Ảnh đã nằm trong bộ slide (`src` tương đối với slide): thay ảnh / đặt vào khối / chèn mới.
pub(crate) fn image_picked(src: String, mode: String) {
    wasm_bindgen_futures::spawn_local(async move {
        canvas::commit_edit();
        flush_style();
        settle().await;
        let sel = st(|s| s.sel.clone());
        if mode == "replace" || mode == "place" {
            if let Some(sel) = sel {
                let id = id_of(&sel);
                let o = OpOpts { reload: true, select_after: Some(id) };
                if sel.tag_name().eq_ignore_ascii_case("img") {
                    op(json!([{ "op": "attr", "id": id, "name": "src", "value": src }]), o);
                } else {
                    op(json!([{ "op": "text", "id": id, "html": format!("<img src=\"{}\" alt=\"\" style=\"width:100%;height:100%;object-fit:cover;display:block\">", logic::esc(&src)) }]), o);
                }
                return;
            }
        }
        let Some(stg) = stage_el() else { return toast("Slide này không có khung .stage để chèn", true) };
        op(json!([{ "op": "insert", "id": id_of(&stg), "html": format!("<img src=\"{}\" alt=\"\" data-a=\"fade\" style=\"position:absolute;left:640px;top:300px;width:640px;max-width:none;border-radius:16px\">", logic::esc(&src)) }]), OpOpts::default());
    });
}
