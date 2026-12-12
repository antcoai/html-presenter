//! Đối chiếu với bản JS (parse5): annotate, đánh số phần tử, mọi thao tác trên mọi phần tử,
//! khối dùng chung. Kỳ vọng sinh bằng tests/parity/gen.js.

use edit::htmledit::{annotate, apply_op, hash, index, Op};
use edit::{shared as sh, EDITOR_HEAD_FOR_TESTS as EDIT_HEAD};
use serde_json::{json, Value};
use std::path::Path;

fn ops_for(id: usize) -> Vec<Op> {
    [
        json!({ "op": "style", "id": id, "set": { "color": "red", "--d": null, "width": 12 } }),
        json!({ "op": "attr", "id": id, "name": "data-x", "value": "a\"b<&" }),
        json!({ "op": "attr", "id": id, "name": "class", "value": null }),
        json!({ "op": "class", "id": id, "add": ["k"], "remove": ["stage"] }),
        json!({ "op": "remove", "id": id }),
        json!({ "op": "duplicate", "id": id }),
        json!({ "op": "insert", "id": id, "html": "  <p class=\"t24\">Mới</p>\n" }),
        json!({ "op": "text", "id": id, "html": "Mới <hp-icon></hp-icon><b>x</b><HP-ICON a=1> </hp-icon>" }),
    ]
    .into_iter()
    .map(|v| serde_json::from_value(v).unwrap())
    .collect()
}

#[test]
fn matches_parse5() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/parity");
    let exp: serde_json::Map<String, Value> = serde_json::from_str(&std::fs::read_to_string(dir.join("expect.json")).unwrap()).unwrap();
    let mut bad = Vec::new();
    for (f, e) in &exp {
        let html = std::fs::read_to_string(dir.join(f)).unwrap();
        let a = annotate(&html, EDIT_HEAD);
        let n = index(&html).list.len();
        if n as u64 != e["n"].as_u64().unwrap() {
            bad.push(format!("{f}: {n} phần tử, JS {}", e["n"]));
            continue;
        }
        if hash(&a) != e["annot"].as_str().unwrap() {
            std::fs::write(std::env::temp_dir().join(format!("rs-annot-{f}")), &a).ok();
            bad.push(format!("{f}: annotate khác (dài {} / JS {})", a.encode_utf16().count(), e["len"]));
        }
        let want = e["ops"].as_array().unwrap();
        let mut k = 0;
        for id in 0..n {
            for op in ops_for(id) {
                let got = match apply_op(&html, &op) {
                    Ok((h, sel)) => json!([hash(&h), sel]),
                    Err(_) => json!(["ERR", null]),
                };
                if got != want[k] {
                    bad.push(format!("{f}: {} → {got} (JS {})", serde_json::to_string(&op).unwrap(), want[k]));
                }
                k += 1;
            }
        }
        let blocks: Vec<Value> = sh::blocks(&html).iter().map(|(k, b)| json!([k, b.id, b.sig])).collect();
        if Value::Array(blocks.clone()) != e["blocks"] {
            bad.push(format!("{f}: blocks {blocks:?} (JS {})", e["blocks"]));
        }
        let kids: Vec<Value> = sh::stage_children(&html).iter().map(|c| json!([c.sig, c.label])).collect();
        if Value::Array(kids.clone()) != e["kids"] {
            bad.push(format!("{f}: stageChildren {kids:?} (JS {})", e["kids"]));
        }
    }
    assert!(bad.is_empty(), "{} khác biệt:\n{}", bad.len(), bad.iter().take(40).cloned().collect::<Vec<_>>().join("\n"));
}

#[test]
fn dump_index() {
    let Ok(f) = std::env::var("DUMP") else { return };
    let html = std::fs::read_to_string(f).unwrap();
    let ix = index(&html);
    let s: Vec<String> = ix.list.iter().map(|&n| { let e = ix.doc.element(n); format!("{}:{}-{}", e.tag, e.start, e.end) }).collect();
    println!("{}", s.join(" "));
}
