//! Chuyển từ test/deckedit.test.js và test/shared.test.js, thêm component/ảnh/thư viện/IPC.

mod common;
use common::*;
use edit::htmledit::{hash, index, Op};
use edit::{shared as sh, Editor, SlideAction};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn ops(v: Value) -> Vec<Op> {
    serde_json::from_value(v).unwrap()
}

/// Gói mẫu deck.json (goi-mau).
fn setup_json() -> (PathBuf, Editor) {
    let dir = tmp("ed");
    copy_dir(&repo().join("goi-mau"), &dir);
    let comp = dir.with_extension("comp.json");
    let ed = Editor::open(&dir, comp).unwrap();
    (dir, ed)
}

#[test]
fn deck_json_duplicate_move_meta_delete_add() {
    let (dir, mut ed) = setup_json();
    let n = ed.deck().slides.len();
    ed.slides(SlideAction::Duplicate { i: 0 }).unwrap();
    assert_eq!(ed.deck().slides.len(), n + 1);
    ed.slides(SlideAction::Move { from: 1, to: n }).unwrap();
    ed.slides_json("meta", &json!({"i": 0, "title": "Mở đầu", "transition": "slide", "notes": "Chào mọi người"})).unwrap();
    assert_eq!(ed.deck().slides[0].title, "Mở đầu");
    assert_eq!(ed.deck().slides[0].transition.as_deref(), Some("slide"));
    assert_eq!(ed.deck().slides[0].notes, "Chào mọi người");
    let j: Value = serde_json::from_str(&read(dir.join("deck.json"))).unwrap();
    assert_eq!(j["slides"].as_array().unwrap().len(), n + 1);
    let gone = ed.deck().slides[n].file.clone();
    ed.slides(SlideAction::Delete { i: n }).unwrap();
    assert_eq!(ed.deck().slides.len(), n);
    assert!(!dir.join(&gone).exists());
    assert!(dir.join(".hp-backup").join(ed.session()).join("da-xoa").join(Path::new(&gone).file_name().unwrap()).exists());
    let r = ed.slides(SlideAction::Add { after: 0 }).unwrap();
    assert_eq!(r.select, Some(1));
    assert_eq!(ed.deck().slides.len(), n + 1);
    let added = read(dir.join(&ed.deck().slides[1].file));
    assert!(added.contains("<title>Slide mới</title>"), "{added}");
    assert_eq!(ed.deck().slides[1].title, "Slide mới");
    // deck.json ghi kiểu JSON.stringify(…, null, 2) + "\n"; mục chuỗi thành đối tượng
    let txt = read(dir.join("deck.json"));
    assert!(txt.ends_with("}\n") && txt.contains("\n  \"slides\": [\n    {\n      \"file\": "));
    // không xoá được slide cuối cùng
    while ed.deck().slides.len() > 1 {
        ed.slides(SlideAction::Delete { i: 0 }).unwrap();
    }
    assert!(ed.slides(SlideAction::Delete { i: 0 }).unwrap_err().error.contains("ít nhất 1 slide"));
}

#[test]
fn ops_undo_redo_on_slide_file() {
    let (dir, mut ed) = setup_json();
    let f = ed.deck().slides[0].file.clone();
    let abs = dir.join(&f);
    let orig = read(&abs);
    let ix = index(&orig);
    let id = ix.list.iter().position(|&n| ix.doc.element(n).tag == "h1").unwrap();
    let a = ed.annotated(&f).unwrap();
    assert!(a.contains(&format!("data-hp=\"{id}\"")));
    let r = ed.ops(&f, &ops(json!([{"op":"style","id":id,"set":{"color":"red"}}])), None).unwrap();
    assert!(r.changed);
    assert_ne!(read(&abs), orig);
    assert_eq!(ed.can_undo(&f), edit::History { undo: 1, redo: 0 });
    ed.undo(&f).unwrap();
    assert_eq!(read(&abs), orig);
    ed.redo(&f).unwrap();
    assert!(read(&abs).contains("color:red"));
    // bản sao lưu đầu phiên
    assert_eq!(read(dir.join(".hp-backup").join(ed.session()).join(&f)), orig);
    // không đổi gì → changed=false, không thêm lịch sử
    let r = ed.ops(&f, &ops(json!([{"op":"style","id":id,"set":{"color":"red"}}])), None).unwrap();
    assert!(!r.changed);
}

#[test]
fn stale_version_and_external_edits() {
    let (dir, mut ed) = setup_json();
    let f = ed.deck().slides[0].file.clone();
    let abs = dir.join(&f);
    let v0 = hash(&read(&abs));
    let id = 0;
    let r = ed.ops(&f, &ops(json!([{"op":"style","id":id,"set":{"color":"red"}}])), Some(&v0)).unwrap();
    assert!(r.changed && r.v != v0 && r.src.contains_key(&id));
    let e = ed.ops(&f, &ops(json!([{"op":"style","id":id,"set":{"color":"blue"}}])), Some(&v0)).unwrap_err();
    assert_eq!(e.code.as_deref(), Some("STALE"));
    let mut t = read(&abs);
    t.push_str("\n<!-- sửa ngoài -->\n");
    std::fs::write(&abs, t).unwrap();
    assert!(ed.undo(&f).unwrap_err().error.contains("nơi khác"));
    assert!(read(&abs).contains("sửa ngoài"));
}

// ───────────── khối dùng chung (shared.test.js) ─────────────

const HEAD: &str = r#"<div class="logo" style="position:absolute;right:140px;top:60px">Công ty <b>ABC</b></div>"#;

/// Bộ slide chuẩn (config.js) có header giống nhau ở slide 2, 3, 4.
fn setup_cfg() -> (PathBuf, Editor) {
    let dir = tmp("sh");
    let t = repo().join("src/ai/chuan/template");
    copy_dir(&t.join("slides"), &dir.join("slides"));
    std::fs::create_dir_all(dir.join("assets")).unwrap();
    std::fs::copy(t.join("assets/config.js"), dir.join("assets/config.js")).unwrap();
    for f in ["02-noi-dung.html", "03-ba-y-chinh.html", "04-so-lieu.html"] {
        let p = dir.join("slides").join(f);
        let h = read(&p);
        let a = h.find("<section class=\"stage").unwrap();
        let e = h[a..].find('>').unwrap() + a + 1;
        std::fs::write(&p, format!("{}\n  {HEAD}{}", &h[..e], &h[e..])).unwrap();
    }
    let comp = dir.with_extension("comp.json");
    let ed = Editor::open(&dir, comp).unwrap();
    (dir, ed)
}
fn f(n: &str) -> String {
    format!("slides/{n}")
}
fn rd(dir: &Path, n: &str) -> String {
    read(dir.join("slides").join(n))
}
fn id_of(html: &str, pred: impl Fn(&edit::dom::Element) -> bool) -> Option<usize> {
    let ix = index(html);
    ix.list.iter().position(|&n| pred(ix.doc.element(n)))
}
fn cls(c: &'static str) -> impl Fn(&edit::dom::Element) -> bool {
    move |e| e.attr("class") == Some(c)
}
fn logo_sig(ed: &Editor) -> String {
    ed.shared_suggest().unwrap().into_iter().find(|g| g.label.contains("Công ty")).unwrap().sig
}

#[test]
fn suggest_and_link_identical_blocks() {
    let (dir, mut ed) = setup_cfg();
    let sug = ed.shared_suggest().unwrap();
    let logo = sug.iter().find(|g| g.label.contains("Công ty")).expect("phải gợi ý khối logo");
    assert_eq!(logo.files.len(), 3);
    let r = ed.shared(&f("02-noi-dung.html"), "link", &json!({"sig": logo.sig, "key": "Đầu trang"})).unwrap();
    assert_eq!(r["key"], "dau-trang");
    for n in ["02-noi-dung.html", "03-ba-y-chinh.html", "04-so-lieu.html"] {
        assert!(rd(&dir, n).contains(r#"data-shared="dau-trang""#));
    }
    assert!(!rd(&dir, "01-bia.html").contains("data-shared"));
    assert!(!ed.shared_suggest().unwrap().iter().any(|g| g.label.contains("Công ty")));
}

#[test]
fn edit_in_shared_block_propagates_and_group_undo() {
    let (dir, mut ed) = setup_cfg();
    let sig = logo_sig(&ed);
    ed.shared_link(&f("02-noi-dung.html"), &sig, Some("dau-trang")).unwrap();
    let id = id_of(&rd(&dir, "03-ba-y-chinh.html"), cls("logo")).unwrap();
    let r = ed.ops(&f("03-ba-y-chinh.html"), &ops(json!([{"op":"text","id":id,"html":"Tập đoàn <b>XYZ</b>"},{"op":"style","id":id,"set":{"color":"red"}}])), None).unwrap();
    let mut also = r.also.clone();
    also.sort();
    assert_eq!(also, [f("02-noi-dung.html"), f("04-so-lieu.html")]);
    for n in ["02-noi-dung.html", "03-ba-y-chinh.html", "04-so-lieu.html"] {
        assert!(rd(&dir, n).contains("Tập đoàn <b>XYZ</b>"));
        assert!(rd(&dir, n).contains("color:red"));
    }
    // hoàn tác từ một slide bất kỳ → cả nhóm về như cũ
    let u = ed.undo(&f("03-ba-y-chinh.html")).unwrap();
    assert_eq!(u.also.len(), 2);
    for n in ["02-noi-dung.html", "03-ba-y-chinh.html", "04-so-lieu.html"] {
        assert!(rd(&dir, n).contains("Công ty <b>ABC</b>"));
    }
    let rd2 = ed.redo(&f("03-ba-y-chinh.html")).unwrap();
    assert_eq!(rd2.also.len(), 2);
    assert!(rd(&dir, "04-so-lieu.html").contains("Tập đoàn"));
}

#[test]
fn locally_edited_copy_is_not_overwritten_and_unlink() {
    let (dir, mut ed) = setup_cfg();
    let sig = logo_sig(&ed);
    ed.shared_link(&f("02-noi-dung.html"), &sig, Some("dau-trang")).unwrap();
    // slide 4 bị sửa ngoài trình sửa
    let p4 = dir.join("slides/04-so-lieu.html");
    std::fs::write(&p4, read(&p4).replace("Công ty", "Chi nhánh")).unwrap();
    // slide 3 gỡ liên kết
    let id3 = id_of(&rd(&dir, "03-ba-y-chinh.html"), cls("logo")).unwrap();
    ed.ops(&f("03-ba-y-chinh.html"), &ops(json!([{"op":"attr","id":id3,"name":"data-shared","value":null}])), None).unwrap();
    let id2 = id_of(&rd(&dir, "02-noi-dung.html"), cls("logo")).unwrap();
    let r = ed.ops(&f("02-noi-dung.html"), &ops(json!([{"op":"style","id":id2,"set":{"top":"40px"}}])), None).unwrap();
    assert!(r.also.is_empty());
    assert_eq!(r.skipped, [f("04-so-lieu.html")]);
    assert!(!rd(&dir, "03-ba-y-chinh.html").contains("top:40px"));
    assert!(!rd(&dir, "04-so-lieu.html").contains("top:40px"));
    let info = ed.shared_info(&f("02-noi-dung.html"), "dau-trang").unwrap();
    assert_eq!(info.slides.iter().map(|s| s.state).collect::<Vec<_>>(), ["none", "same", "none", "diff", "none"]);
}

#[test]
fn share_new_block_with_css_resync_and_remove_all() {
    let (dir, mut ed) = setup_cfg();
    let h1 = rd(&dir, "01-bia.html");
    let ix = index(&h1);
    let kick = id_of(&h1, cls("kicker"));
    let st = id_of(&h1, |e| e.attr("class").unwrap_or("").split(' ').any(|c| c == "stage")).unwrap();
    // khối lồng bên trong → từ chối
    let inner = (st + 1..ix.list.len()).find(|&i| ix.doc.nodes[ix.list[i]].parent != Some(ix.list[st])).unwrap();
    assert!(ed.shared_share(&f("01-bia.html"), inner, None, None, None).unwrap_err().error.contains("trực tiếp"));
    let target = kick.unwrap_or(st + 1);
    let r = ed.shared_share(&f("01-bia.html"), target, Some("chan-trang"), Some(".x{color:red}"), None).unwrap();
    assert_eq!(r.key.as_deref(), Some("chan-trang"));
    assert_eq!(r.also.len(), 4);
    for n in ["01-bia.html", "02-noi-dung.html", "05-cam-on.html"] {
        let bs = sh::blocks(&rd(&dir, n));
        let b = bs.get("chan-trang").unwrap_or_else(|| panic!("{n}"));
        assert!(b.text.contains("<style data-shared-css>.x{color:red}</style>"));
    }
    // dùng chung lần nữa (đã có khoá) → ghi đè bản khác về giống bản này, không chèn CSS lần hai
    let p5 = dir.join("slides/05-cam-on.html");
    std::fs::write(&p5, read(&p5).replace(".x{color:red}", ".x{color:blue}")).unwrap();
    let again = ed.shared_share(&f("01-bia.html"), target, None, None, None).unwrap();
    assert_eq!(again.also, [f("05-cam-on.html")]);
    assert_eq!(rd(&dir, "01-bia.html").matches("data-shared-css").count(), 1);
    assert!(rd(&dir, "05-cam-on.html").contains("color:red"));
    // nhân bản khối chung → bản sao là khối riêng
    let h1b = rd(&dir, "01-bia.html");
    let bid = sh::blocks(&h1b).get("chan-trang").unwrap().id;
    ed.ops(&f("01-bia.html"), &[Op::Duplicate { id: bid }], None).unwrap();
    assert_eq!(rd(&dir, "01-bia.html").matches("data-shared=").count(), 1);
    // xoá khỏi mọi slide
    let rm = ed.shared_remove_all(&f("01-bia.html"), "chan-trang").unwrap();
    assert_eq!(rm.also.len(), 4);
    for n in ["01-bia.html", "03-ba-y-chinh.html"] {
        assert!(!rd(&dir, n).contains(r#"data-shared="chan-trang""#));
    }
}

#[test]
fn whole_file_source_op_also_syncs_shared_blocks() {
    let (dir, mut ed) = setup_cfg();
    let sig = logo_sig(&ed);
    ed.shared_link(&f("02-noi-dung.html"), &sig, Some("dau-trang")).unwrap();
    let html = rd(&dir, "04-so-lieu.html").replace("Công ty <b>ABC</b>", "Công ty <b>ABC</b> · 2026");
    let r = ed.ops(&f("04-so-lieu.html"), &[Op::Source { html }], None).unwrap();
    assert_eq!(r.also.len(), 2);
    assert!(rd(&dir, "02-noi-dung.html").contains("ABC</b> · 2026"));
}

#[test]
fn set_deck_writes_config_js() {
    let (dir, mut ed) = setup_cfg();
    ed.set_deck("title", Some("Báo cáo quý IV")).unwrap();
    assert_eq!(ed.deck().title, "Báo cáo quý IV");
    ed.set_deck("footer", Some("Bảo mật")).unwrap();
    assert!(read(dir.join("assets/config.js")).contains("footer: \"Bảo mật\""));
    assert!(ed.set_deck("bad key", Some("x")).unwrap_err().error.contains("không hợp lệ"));
    // deck.json → không có config.js
    let (_d, mut e2) = setup_json();
    assert!(e2.set_deck("title", Some("x")).is_err());
}

#[test]
fn config_js_slide_list_roundtrip() {
    let (dir, mut ed) = setup_cfg();
    let before = read(dir.join("assets/config.js"));
    let n = ed.deck().slides.len();
    let r = ed.slides(SlideAction::Duplicate { i: 1 }).unwrap();
    assert_eq!(r.select, Some(2));
    assert_eq!(ed.deck().slides.len(), n + 1);
    assert_eq!(ed.deck().slides[2].file, "slides/03-noi-dung-ban-sao.html");
    let code = read(dir.join("assets/config.js"));
    // phần trước window.SLIDES giữ nguyên
    let cut = |s: &str| s[..s.find("window.SLIDES").unwrap()].to_string();
    assert_eq!(cut(&code), cut(&before));
    assert!(code.contains("window.SLIDES = [\n  { file: "));
    ed.slides_json("meta", &json!({"i": 2, "transitionDuration": 1.5, "title": null})).unwrap();
    let code = read(dir.join("assets/config.js"));
    assert!(code.contains(r#"{ file: "03-noi-dung-ban-sao.html", "#) && code.contains("transitionDuration: 1.5 }"));
    assert!(!code.contains("(bản sao)"));
    ed.slides(SlideAction::Move { from: 2, to: 0 }).unwrap();
    assert_eq!(ed.deck().slides[0].file, "slides/03-noi-dung-ban-sao.html");
    assert_eq!(ed.deck().slides[0].transition_duration, Some(1.5));
}

// ───────────── component, ảnh, IPC ─────────────

#[test]
fn components_save_insert_delete() {
    let (dir, mut ed) = setup_cfg();
    assert_eq!(ed.components().len(), 15);
    let h = rd(&dir, "02-noi-dung.html");
    let logo = id_of(&h, cls("logo")).unwrap();
    let item = ed.save_component(&edit::SaveComponent { rel: f("02-noi-dung.html"), id: logo, name: Some("Logo".into()), w: Some(320.4), h: Some(80.6), css: None }).unwrap();
    assert_eq!(item.html, r#"<div class="logo" style="position:relative;width:100%;margin:0">Công ty <b>ABC</b></div>"#);
    assert_eq!((item.w, item.h, item.group.as_str()), (320.0, Some(81.0), "Của tôi"));
    assert_eq!(ed.components().len(), 16);
    let saved: Value = serde_json::from_str(&read(dir.with_extension("comp.json"))).unwrap();
    assert_eq!(saved[0]["w"], json!(320));
    // chèn component người dùng và dựng sẵn vào .stage
    let st = id_of(&h, |e| e.has_class("stage")).unwrap();
    let r = ed.insert_component(&f("02-noi-dung.html"), st, &item.id, 100.4, 50.5, None).unwrap();
    assert!(r.changed && r.structural && r.select_id.is_some());
    assert!(rd(&dir, "02-noi-dung.html").contains(&format!(r#"<div class="hp-comp" data-comp="{}" style="position:absolute;left:100px;top:51px;width:320px"><div class="logo""#, item.id)));
    ed.insert_component(&f("02-noi-dung.html"), st, "kicker", 10.0, 20.0, None).unwrap();
    assert!(rd(&dir, "02-noi-dung.html").contains(r#"<div style="position:absolute;left:10px;top:20px;width:600px;color:var(--teal-2,#18705f);font-size:17px;letter-spacing:.14em" class="up" data-a="fade">I. Tên phần</div>"#));
    ed.delete_component(&item.id).unwrap();
    assert_eq!(ed.components().len(), 15);
    assert!(ed.insert_component(&f("02-noi-dung.html"), st, "khong-co", 0.0, 0.0, None).is_err());
}

#[test]
fn upload_image_slug_and_relative_path() {
    let (dir, mut ed) = setup_cfg();
    let p = ed.upload(&f("01-bia.html"), "Ảnh Đẹp (1).PNG", b"x").unwrap();
    assert_eq!(p, "../assets/img/anh-dep-1.png");
    let p2 = ed.upload(&f("01-bia.html"), "Ảnh Đẹp (1).PNG", b"y").unwrap();
    assert_eq!(p2, "../assets/img/anh-dep-1-2.png");
    assert_eq!(ed.upload(&f("01-bia.html"), "!!!", b"z").unwrap(), "../assets/img/anh.png");
    assert_eq!(read(dir.join("assets/img/anh-dep-1-2.png")), "y");
}

#[test]
fn ipc_style_json_gateway() {
    let (dir, mut ed) = setup_cfg();
    let file = f("01-bia.html");
    let v = hash(&rd(&dir, "01-bia.html"));
    let r = ed.call("edit:ops", &[json!(file), json!([{"op":"style","id":1,"set":{"color":"red"}}]), json!(v)]);
    assert_eq!(r["ok"], true);
    assert_eq!(r["changed"], true);
    assert!(r["src"]["1"].is_array());
    let r = ed.call("edit:ops", &[json!(file), json!([{"op":"style","id":1,"set":{"color":"red"}}]), json!(v)]);
    assert_eq!((r["ok"].clone(), r["code"].clone()), (json!(false), json!("STALE")));
    assert_eq!(ed.call("edit:history", &[json!(file)]), json!({"ok": true, "undo": 1, "redo": 0}));
    assert_eq!(ed.call("edit:undo", &[json!(file)])["changed"], true);
    assert_eq!(ed.call("edit:slides", &[json!("add"), json!({"after": 0})])["select"], 1);
    assert_eq!(ed.call("edit:components", &[])["list"].as_array().unwrap().len(), 15);
    let sug = ed.call("edit:shared", &[json!(file), json!("suggest"), json!({})]);
    let labels: Vec<&str> = sug["list"].as_array().unwrap().iter().map(|g| g["label"].as_str().unwrap()).collect();
    assert_eq!(labels, ["<div.bg-grid>", "Công ty ABC"]);
    assert_eq!(ed.call("edit:setDeck", &[json!("org"), json!("Đơn vị")])["changed"], true);
    assert_eq!(ed.call("edit:nope", &[])["ok"], false);
    let zip = dir.with_extension("zip");
    assert_eq!(ed.call("edit:exportZip", &[json!(zip.to_string_lossy())])["ok"], true);
    let z = zip::ZipArchive::new(std::fs::File::open(&zip).unwrap()).unwrap();
    let names: Vec<&str> = z.file_names().collect();
    assert!(names.contains(&"assets/config.js") && names.contains(&"slides/01-bia.html"));
    assert!(!names.iter().any(|n| n.starts_with(".hp-backup")));
}

#[test]
fn hpedit_serving() {
    let (_dir, ed) = setup_cfg();
    let a = edit::serve_slide(&ed, &f("01-bia.html"), true).unwrap();
    assert!(a.contains("<style data-hpedit>") && a.contains("id=\"hp-src\"") && a.contains("data-hp=\"0\""));
    let p = edit::serve_slide(&ed, &f("01-bia.html"), false).unwrap();
    assert!(p.contains("<style data-hp>aside.notes{display:none!important}</style></head>") && !p.contains("data-hp=\""));
}

#[test]
fn library_and_trash() {
    let home = tmp("lib");
    copy_dir(&repo().join("goi-mau"), &home.join("Bai mot"));
    std::fs::create_dir_all(home.join(".an")).unwrap();
    std::fs::create_dir_all(home.join("khong-phai-goi")).unwrap();
    let elsewhere = tmp("lib-ngoai");
    copy_dir(&repo().join("goi-mau"), &elsewhere.join("Goi ngoai"));
    let recent = vec![
        deck::recent::RecentItem { path: elsewhere.join("Goi ngoai"), title: "Ngoài".into(), slides: 3, opened_at: 0 },
        deck::recent::RecentItem { path: elsewhere.join("mat-roi"), title: "Mất".into(), slides: 2, opened_at: 0 },
    ];
    let lib = edit::library(&recent, &home);
    assert_eq!(lib.len(), 3);
    let own = lib.iter().find(|x| x.own).unwrap();
    assert_eq!((own.title.as_str(), own.count), ("Gói slide mẫu", 3));
    assert!(lib.iter().any(|x| x.missing && x.title == "Mất"));
    assert!(lib.last().unwrap().missing);
    // chỉ xoá được gói trong thư mục riêng
    assert!(!edit::trash(&home, &elsewhere.join("Goi ngoai")).unwrap());
    assert!(edit::trash(&home, &home.join("Bai mot")).unwrap());
    assert!(!home.join("Bai mot").exists());
    let t: Vec<_> = std::fs::read_dir(home.join(".thung-rac")).unwrap().flatten().collect();
    assert!(t[0].file_name().to_string_lossy().starts_with("Bai mot-"));
    let mut rc = deck::recent::Recent { items: recent };
    let lib = edit::library::remove_deck(&mut rc, &home, &elsewhere.join("mat-roi")).unwrap();
    assert_eq!(rc.items.len(), 1);
    assert_eq!(lib.len(), 1);
}
