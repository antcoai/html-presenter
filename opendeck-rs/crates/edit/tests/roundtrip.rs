//! Khứ hồi trên bản sao bộ slide mẫu (22 slide, config.js): mọi thao tác rồi hoàn tác phải trả
//! file về đúng từng byte; danh sách slide / DECK ghi xong vẫn đọc lại được.

mod common;
use common::*;
use edit::htmledit::{index, Op};
use edit::{Editor, SlideAction};
use serde_json::json;
use std::path::Path;

const DEMO: &str = "/tmp/claude-1000/s/369824198760/scratchpad/bc/demo";

#[test]
fn demo_deck_roundtrip() {
    let src = std::env::var("OPENDECK_DEMO").unwrap_or_else(|_| DEMO.into());
    if !Path::new(&src).exists() {
        eprintln!("bỏ qua: không có bộ slide mẫu");
        return;
    }
    let dir = tmp("demo");
    copy_dir(Path::new(&src), &dir);
    let mut ed = Editor::open(&dir, dir.with_extension("c.json")).unwrap();
    let files: Vec<String> = ed.deck().slides.iter().map(|s| s.file.clone()).collect();
    assert_eq!(files.len(), 22);
    for f in &files {
        let orig = read(dir.join(f));
        let n = index(&orig).list.len();
        assert!(n > 0, "{f}");
        let a = ed.annotated(f).unwrap();
        assert_eq!(a.matches(" data-hp=\"").count(), n, "{f}");
        let mut undos = 0;
        for id in (0..n).step_by(3) {
            for op in [
                Op::Style { id, set: json!({"color": "red", "translate": "4px 5px"}).as_object().unwrap().clone() },
                Op::Attr { id, name: "data-a".into(), value: Some(json!("zoom")) },
                Op::Class { id, add: vec!["hp-x".into()], remove: vec![] },
                Op::Duplicate { id },
                Op::Remove { id },
            ] {
                if ed.ops(f, &[op], None).unwrap().changed {
                    undos += 1;
                }
            }
        }
        for _ in 0..undos {
            assert!(ed.undo(f).unwrap().changed);
        }
        assert_eq!(read(dir.join(f)), orig, "{f}: hoàn tác không về đúng bản gốc");
        assert_eq!(ed.can_undo(f).redo, undos.min(200));
    }
    // danh sách slide + DECK trong config.js
    let cfg0 = read(dir.join("assets/config.js"));
    ed.slides(SlideAction::Duplicate { i: 5 }).unwrap();
    ed.slides(SlideAction::Add { after: 0 }).unwrap();
    ed.slides(SlideAction::Move { from: 1, to: 23 }).unwrap();
    ed.slides_json("meta", &json!({"i": 0, "notes": "Dòng \"một\"\nDòng hai", "transition": "zoom"})).unwrap();
    ed.slides(SlideAction::Delete { i: 6 }).unwrap();
    ed.set_deck("org", Some("Sở Công Thương")).unwrap();
    assert_eq!(ed.deck().slides.len(), 23);
    assert_eq!(ed.deck().slides[0].notes, "Dòng \"một\"\nDòng hai");
    assert_eq!(ed.deck().slides[22].title, "Slide mới");
    let cfg = read(dir.join("assets/config.js"));
    assert!(cfg.starts_with(&cfg0[..cfg0.find("org:").unwrap()]));
    assert!(cfg.contains("org:      \"Sở Công Thương\""));
    let again = deck::load(&dir).unwrap();
    assert_eq!(again.slides.len(), 23);
}
