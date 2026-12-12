//! Chuỗi thao tác giống tests/parity/seq.js (chạy tay để đối chiếu với bản JS):
//!   SEQ_DIR=<bản sao bộ slide> SEQ_KIND=cfg|json cargo test -p edit --test seq_parity
use edit::{htmledit::index, Editor, SlideAction};
use serde_json::json;
use std::path::PathBuf;

#[test]
fn run_sequence() {
    let Some(dir) = std::env::var_os("SEQ_DIR").map(PathBuf::from) else { return };
    let cfg = std::env::var("SEQ_KIND").as_deref() == Ok("cfg");
    let mut ed = Editor::open(&dir, dir.with_extension("c.json")).unwrap();
    let mut log = Vec::new();
    let mut l = |v: serde_json::Value| log.push(serde_json::to_string(&v).unwrap());
    l(serde_json::to_value(ed.slides(SlideAction::Duplicate { i: 1 }).unwrap()).unwrap());
    l(serde_json::to_value(ed.slides_json("meta", &json!({"i":0,"title":"Bìa mới","notes":"ghi chú","transition":"zoom","transitionDuration":0.8})).unwrap()).unwrap());
    l(serde_json::to_value(ed.slides(SlideAction::Move { from: 3, to: 0 }).unwrap()).unwrap());
    l(serde_json::to_value(ed.slides(SlideAction::Add { after: 2 }).unwrap()).unwrap());
    l(serde_json::to_value(ed.slides(SlideAction::Delete { i: 4 }).unwrap()).unwrap());
    if cfg {
        for (k, v) in [("footer", Some("Chân trang")), ("subtitle", None), ("title", Some("Tiêu \"đề\" mới"))] {
            l(json!({ "changed": ed.set_deck(k, v).unwrap() }));
        }
    }
    let f = ed.deck().slides[1].file.clone();
    l(ed.call("ops", &[json!(f), json!([{"op":"class","id":1,"add":["x"]},{"op":"duplicate","id":2}])]));
    l(ed.call("ops", &[json!(f), json!([{"op":"style","id":2,"set":{"color":"red","top":"10px"}}])]));
    let sug = ed.call("shared", &[json!(f), json!("suggest"), json!({})]);
    l(sug["list"].clone());
    if let Some(s) = sug["list"].get(0) {
        l(ed.call("shared", &[json!(f), json!("link"), json!({"sig": s["sig"], "key": "Nền lưới"})]));
    }
    let g = ed.deck().slides[2].file.clone();
    let ix = index(&std::fs::read_to_string(dir.join(&g)).unwrap());
    let st = ix.list.iter().position(|&n| ix.doc.element(n).has_class("stage")).unwrap_or(0);
    l(ed.call("insertComponent", &[json!(g), json!(st), json!("card"), json!(100), json!(200)]));
    l(ed.call("undo", &[json!(f)]));
    l(ed.call("history", &[json!(f)]));
    std::fs::write(dir.with_extension("log"), log.join("\n") + "\n").unwrap();
}
