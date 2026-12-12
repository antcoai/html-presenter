//! Chuyển từ test/htmledit.test.js.

use edit::htmledit::{annotate, apply_op, hash, merge_style, outer_of, Op};
use serde_json::json;

const SRC: &str = r#"<!doctype html>
<html lang="vi">
<head>
<title>t</title>
<style>.x{color:red}</style>
</head>
<body>
<div id="fit"><section class="stage dark">
  <div class="kicker" data-a="fade">I. Phần</div>
  <h2 class='h2' data-a="up" style="--d:1">Tiêu đề <em>nhấn</em></h2>
  <span class="pill"><i data-i="msg"></i>Trao đổi</span>
  <img src="../a.png" alt="">
</section></div>
</body>
</html>
"#;
// id: 0 #fit, 1 section, 2 kicker, 3 h2, 4 em, 5 pill, 6 i, 7 img

fn op(v: serde_json::Value) -> Op {
    serde_json::from_value(v).unwrap()
}
fn ap(html: &str, v: serde_json::Value) -> (String, Option<usize>) {
    apply_op(html, &op(v)).unwrap()
}

fn strip_annotations(a: &str) -> String {
    // bỏ data-hp="…", phần đầu chế độ sửa và bản đồ nguồn
    let mut out = String::new();
    let mut i = 0;
    while let Some(k) = a[i..].find(" data-hp=\"").map(|k| i + k) {
        out.push_str(&a[i..k]);
        let e = a[k + 10..].find('"').unwrap() + k + 11;
        i = e;
    }
    out.push_str(&a[i..]);
    let s = out.replace("<style data-hpedit></style>", "");
    let a = s.find("<script type=\"application/json\" id=\"hp-src\">").unwrap();
    let e = s[a..].find("</script>").unwrap() + a + 9;
    format!("{}{}", &s[..a], &s[e..])
}

#[test]
fn annotate_numbers_in_order_and_keeps_rest() {
    let a = annotate(SRC, "<style data-hpedit></style>");
    assert!(a.contains(r#"<div data-hp="0" id="fit">"#));
    assert!(a.contains(r#"<h2 data-hp="3" class='h2'"#));
    assert!(a.contains(r#"<img data-hp="7" src="#));
    let m = a.find("<style data-hpedit></style><script type=\"application/json\" id=\"hp-src\">").unwrap();
    let tail = &a[m..];
    let close = tail.find("</script>").unwrap();
    let open = tail.find("id=\"hp-src\">").unwrap();
    assert!(!tail[open + 12..close].contains('<') && tail[close..].starts_with("</script></head>"));
    assert_eq!(strip_annotations(&a), SRC);
}

#[test]
fn text_replaces_inner_keeps_icons() {
    let (h, _) = ap(SRC, json!({"op":"text","id":3,"html":"Mới <em>đẹp</em>"}));
    assert!(h.contains(r#"<h2 class='h2' data-a="up" style="--d:1">Mới <em>đẹp</em></h2>"#));
    let (h, _) = ap(SRC, json!({"op":"text","id":5,"html":"<hp-icon></hp-icon>Góp ý"}));
    assert!(h.contains(r#"<span class="pill"><i data-i="msg"></i>Góp ý</span>"#));
}

#[test]
fn style_attr_class_keep_the_rest() {
    let (h, _) = ap(SRC, json!({"op":"style","id":3,"set":{"translate":"10px 20px","--d":null}}));
    assert!(h.contains(r#"style="translate:10px 20px""#));
    let (h, _) = ap(SRC, json!({"op":"style","id":2,"set":{"font-size":"30px"}}));
    assert!(h.contains(r#"<div style="font-size:30px" class="kicker" data-a="fade">"#));
    let (h, _) = ap(SRC, json!({"op":"attr","id":2,"name":"data-a","value":"zoom"}));
    assert!(h.contains(r#"<div class="kicker" data-a="zoom">"#));
    let (h, _) = ap(SRC, json!({"op":"attr","id":2,"name":"data-a","value":null}));
    assert!(h.contains(r#"<div class="kicker">I. Phần"#));
    let (h, _) = ap(SRC, json!({"op":"class","id":1,"remove":["dark"]}));
    assert!(h.contains(r#"<section class="stage">"#));
    assert_eq!(h.split('\n').count(), SRC.split('\n').count());
}

#[test]
fn remove_duplicate_insert_return_new_ids() {
    let (h, _) = ap(SRC, json!({"op":"remove","id":5}));
    assert!(!h.contains("pill"));
    assert!(!h.split("<body>").nth(1).unwrap().contains("\n\n"));
    let (h, sel) = ap(SRC, json!({"op":"duplicate","id":2}));
    assert_eq!(h.matches("kicker").count(), 2);
    assert_eq!(sel, Some(3));
    assert!(outer_of(&h, 3).unwrap().starts_with(r#"<div class="kicker""#));
    let (h, sel) = ap(SRC, json!({"op":"insert","id":1,"html":"<p class=\"t24\">Mới</p>"}));
    assert!(h.contains("<img src=\"../a.png\" alt=\"\">\n  <p class=\"t24\">Mới</p>\n</section>"));
    assert_eq!(outer_of(&h, sel.unwrap()).unwrap(), r#"<p class="t24">Mới</p>"#);
}

#[test]
fn merge_style_handles_url_with_semicolon() {
    let set = json!({"--w":"9%"});
    assert_eq!(merge_style(r#"background:url("a;b.png");--w:5%"#, set.as_object().unwrap()), r#"background:url("a;b.png");--w:9%"#);
}

#[test]
fn runtime_text_is_not_overwritten() {
    let src = r#"<html><head></head><body><p class="intro"><span id="cIntro"></span><span class="caret"></span></p><h2>Xin  chào <i data-i="x"></i></h2></body></html>"#;
    let a = annotate(src, "");
    let s = a.find("id=\"hp-src\">").unwrap() + 12;
    let e = a[s..].find('<').unwrap() + s;
    let m: serde_json::Value = serde_json::from_str(&a[s..e]).unwrap();
    assert_eq!(m["e"][0][0], hash("")); // đoạn đánh máy: nguồn rỗng
    assert_eq!(m["e"][3][0], hash("Xin chào")); // gom khoảng trắng, bỏ icon
    let err = apply_op(src, &op(json!({"op":"text","id":0,"html":"<span id=\"cIntro\">Chợ kinh doanh</span>","expect":hash("Chợ kinh doanh")}))).unwrap_err();
    assert!(err.error.contains("script"));
    let (h, _) = ap(src, json!({"op":"text","id":3,"html":"Chào <hp-icon></hp-icon>","expect":hash("Xin chào")}));
    assert!(h.contains(r#"Chào <i data-i="x"></i>"#));
}

#[test]
fn hash_matches_js_fnv1a_utf16() {
    // giá trị tính bằng hash() của htmledit.js
    assert_eq!(hash(""), "ztntfp");
    assert_eq!(hash("Xin chào"), "k7c3wu");
    assert_eq!(hash("😀ạ"), "1wxz523");
}
