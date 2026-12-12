// Ngữ cảnh gửi AI: các tầng, bảng kê, nhật ký hành động, ghi nhớ, tìm lại (chuyển từ test/context.test.js),
// và sổ trò chuyện (phần history của test/connect.test.js).

use ai::context::{self as C, Message, Part, Summary};
use ai::history::{open_book, transcript};
use regex::Regex;
use serde_json::{json, Value};

fn u(id: &str, text: &str) -> Message {
    Message::user(id, text)
}
fn a(id: &str, provider: &str, text: &str, parts: Vec<Part>) -> Message {
    let mut p = vec![Part::text("text", text)];
    p.extend(parts);
    Message { id: id.into(), role: "ai".into(), provider: Some(provider.into()), parts: Some(p), state: Some("done".into()), ..Default::default() }
}
fn tool(name: &str, label: &str, sum: &str, ok: bool, note: Option<&str>) -> Part {
    Part { t: "tool".into(), name: Some(name.into()), label: Some(label.into()), sum: Some(sum.into()), ok: Some(ok), note: note.map(str::to_string), ..Default::default() }
}
fn re(p: &str) -> Regex {
    Regex::new(p).unwrap()
}

#[test]
fn nhat_ky_hanh_dong_khong_loi_voi_tham_so_hong() {
    assert_eq!(C::action_summary("edit_slide", &json!({ "slide": 3, "edits": [{ "old": "<b>Doanh thu</b>", "new": "Doanh thu tăng 30%" }] })), (vec![3], "sửa slide 3: “Doanh thu” → “Doanh thu tăng 30%”".to_string()));
    assert!(C::action_summary("add_slides", &json!({ "after": 2, "slides": [{ "title": "Giá" }, { "title": "Lộ trình" }] })).1.contains("thêm slide 3–4: Giá; Lộ trình"));
    assert!(C::action_summary("write_slide", &json!({ "slide": 1, "html": "<div class=\"h2\">Bìa mới</div>" })).1.contains("làm lại slide 1: “Bìa mới”"));
    assert!(C::action_summary("set_theme", &json!({ "vars": { "--navy": "#123" } })).1.contains("--navy #123"));
    for bad in [Value::Null, json!(5), json!("x"), json!({ "slides": "x", "items": 3, "edits": "y", "vars": null })] {
        for n in ["edit_slide", "add_slides", "set_slides_info", "set_theme", "khong-co"] {
            let _ = C::action_summary(n, &bad);
        }
    }
    assert_eq!(C::action_summary("read_slide", &json!({ "slide": 2 })).1, "");
    assert_eq!(C::action_summary("set_slides_info", &json!({ "items": [{ "slide": 2, "title": "A", "notes": "n", "transition": "zoom" }] })).1, "đổi slide 2 (tiêu đề “A”, ghi chú, hiệu ứng zoom)");
    assert_eq!(C::action_summary("set_slides_info", &json!({ "items": [null] })).1, "", "JS ném lỗi → bỏ tóm tắt");
}

#[test]
fn cau_giao_viec_hay_cau_hoi() {
    for t in ["Thêm slide về giá", "đổi màu sang xanh", "Làm 10 slide giới thiệu", "Rút gọn chữ trên slide này cho dễ đọc khi chiếu, giữ đủ ý.", "Bạn sửa giúp slide 3 được không?"] {
        assert!(C::is_task(t), "{t}");
    }
    for t in ["slide 3 nói gì?", "Mật khẩu là SAO-KIM", "Tại sao bạn đổi màu?", "có nên thêm slide giá không?", ""] {
        assert!(!C::is_task(t), "{t}");
    }
}

#[test]
fn ghi_nho_dat_them_xoa_khong_trung_khong_qua_dai() {
    let mut b = C::apply_brief(&C::Brief::default(), &json!({ "goal": "Giới thiệu sản phẩm", "audience": "ban giám đốc", "add": [{ "kind": "decision", "text": "tông xanh đậm" }, { "kind": "rejected", "text": "không dùng emoji" }, { "kind": "bogus", "text": "x" }] }));
    assert!(re(r"Mục tiêu: Giới thiệu sản phẩm[\s\S]*Người nghe: ban giám đốc[\s\S]*Đã quyết:\n- tông xanh đậm[\s\S]*KHÔNG muốn:\n- không dùng emoji").is_match(&C::brief_text(&b)));
    b = C::apply_brief(&b, &json!({ "add": [{ "kind": "decision", "text": "Tông xanh đậm" }] }));
    assert_eq!(b.items.iter().filter(|x| x.kind == "decision").count(), 1, "trùng mục");
    b = C::apply_brief(&b, &json!({ "remove": ["emoji", "audience"] }));
    assert!(!re("emoji|Người nghe").is_match(&C::brief_text(&b)));
    for k in 0..50 {
        b = C::apply_brief(&b, &json!({ "add": [{ "kind": "todo", "text": format!("số liệu quý {k} ").repeat(10) }] }));
    }
    assert!(C::brief_text(&b).chars().count() <= 2000);
    assert!(C::brief_text(&b).contains("quý 49"), "mục mới nhất bị bỏ");
    assert_eq!(C::brief_text(&C::fix_brief(Some(&json!({ "items": "hỏng", "goal": 5 })))), "");
}

#[test]
fn goi_ngu_canh_du_tang_ban_giao_nhat_ky_hoan_tac() {
    let mut undone = a("4", "gemini", "Đã đổi", vec![]);
    undone.undone = Some(true);
    let msgs = vec![
        u("1", "Làm bài cho ban giám đốc, mã CAM"),
        a("2", "gemini", "Xong", vec![tool("edit_slide", "Sửa slide 2", "sửa slide 2: “A” → “B”", true, None), tool("set_theme", "Đổi màu", "đổi màu cả bộ", false, Some("sai biến"))]),
        u("3", "Đổi màu đỏ"),
        undone,
    ];
    let brief = C::apply_brief(&C::Brief::default(), &json!({ "audience": "ban giám đốc" }));
    let r = C::build_context(C::ContextInput { messages: &msgs, brief: Some(&brief), outline: "Bộ A, 5 slide", provider: "claude", ask: "Tiếp đi", ..Default::default() });
    assert!(re(r"<ghi-nho>\nNgười nghe: ban giám đốc\n</ghi-nho>[\s\S]*\[Lượt 1\] Người dùng: Làm bài[\s\S]*Gemini đã làm:\n- sửa slide 2: “A” → “B”\n- đổi màu cả bộ \(KHÔNG thành công: sai biến\)[\s\S]*HOÀN TÁC[\s\S]*<bo-slide-hien-tai>\nBộ A[\s\S]*Lượt trước do Gemini làm\. Giờ bạn \(Claude\) tiếp quản[\s\S]*Yêu cầu mới:\nTiếp đi$").is_match(&r.text), "{}", r.text);
    assert!(r.manifest.covered && r.manifest.handoff && !r.manifest.need_summary);
    assert!(!C::build_context(C::ContextInput { messages: &msgs, provider: "gemini", ask: "x", ..Default::default() }).manifest.handoff);
    assert_eq!(C::build_context(C::ContextInput { messages: &[], outline: "Bộ A", ask: "Làm 3 slide", ..Default::default() }).text, "Làm 3 slide", "lượt đầu chỉ gửi yêu cầu");
}

#[test]
fn chuyen_rat_dai_khong_mat_ghi_nho_tom_tat_yeu_cau() {
    let mut msgs = Vec::new();
    for k in 0..150 {
        msgs.push(u(&format!("u{k}"), &format!("tin{k} {}", "x".repeat(900))));
        msgs.push(a(&format!("a{k}"), "codex", &format!("ok {}", "y".repeat(900)), vec![]));
    }
    let brief = C::apply_brief(&C::Brief::default(), &json!({ "goal": "MỤC-TIÊU-GỐC" }));
    let sum = Summary { text: "TÓM-TẮT-CŨ".into(), upto: "u20".into(), at: None };
    let r = C::build_context(C::ContextInput { messages: &msgs, brief: Some(&brief), ask: "YÊU-CẦU-MỚI", summary: Some(&sum), provider: "codex", ..Default::default() });
    assert!(r.text.chars().count() < 60000, "gói quá dài: {}", r.text.len());
    assert!(re(r"MỤC-TIÊU-GỐC[\s\S]*TÓM-TẮT-CŨ[\s\S]*còn \d+ tin cũ hơn[\s\S]*search_history[\s\S]*tin149[\s\S]*YÊU-CẦU-MỚI$").is_match(&r.text));
    assert!(r.manifest.covered && r.manifest.need_summary && r.manifest.dropped > 0 && r.manifest.summary_upto == 40);
    assert_eq!(C::summary_cut(&msgs, 40, 6), Some(288));
    assert_eq!(C::summary_cut(&msgs[..8], 0, 6), None);
}

#[test]
fn tim_lai_khong_dau_doc_nguyen_luot() {
    let msgs = vec![u("1", "Mật khẩu là SAO-KIM"), a("2", "claude", "Đã nhớ", vec![]), u("3", "Màu chủ đạo xanh lá"), a("4", "codex", "ok", vec![])];
    let r = C::search_history(&msgs, "sao-kim", 5);
    assert_eq!(r[0].turn, 1);
    assert!(r[0].text.contains("SAO-KIM"));
    assert_eq!(C::search_history(&msgs, "mau xanh", 5)[0].turn, 2);
    assert!(C::search_history(&msgs, "  ", 5).is_empty());
    assert!(re(r"\[Lượt 2\] Người dùng: Màu chủ đạo[\s\S]*Trợ lý \(ChatGPT\): ok").is_match(&C::turn_of(&msgs, 2).unwrap()));
    assert_eq!(C::turn_of(&msgs, 9), None);
}

#[test]
fn dan_y_gon_danh_dau_thieu_ghi_chu() {
    let slides: Vec<(String, bool)> = (0..80).map(|i| (format!("Slide số {i}"), i % 2 == 1)).collect();
    let o = C::outline_of("Bộ A", &slides, 1500);
    assert!(o.chars().count() <= 1500);
    assert!(o.contains("80 slide:\n1. Slide số 0 (chưa có ghi chú)\n2. Slide số 1\n"));
    assert!(re(r"và \d+ slide nữa").is_match(&o));
}

#[test]
fn so_tro_chuyen_hieu_kieu_cu_chiu_file_hong() {
    let b = open_book("k", Some(&json!({ "messages": [{ "role": "user", "text": "cũ" }, { "role": "ai", "parts": [], "state": "run" }], "sessions": { "claude": { "id": "x" } } })));
    assert_eq!(b.chats.len(), 1);
    assert_eq!(b.active, b.chats[0].id);
    assert_eq!(b.chats[0].messages[1].state.as_deref(), Some("stop"));
    for bad in [Value::Null, json!({}), json!({ "chats": [] }), json!({ "chats": "x" }), json!({ "chats": [null] })] {
        assert_eq!(open_book("k", Some(&bad)).chats.len(), 1);
    }
    let msgs: Vec<Message> = (0..300).map(|i| Message { role: "user".into(), text: Some(format!("tin{i} {}", "x".repeat(900))), ..Default::default() }).collect();
    let t = transcript(&msgs, 40000, 8000);
    assert!(t.chars().count() < 52000);
    assert!(t.contains("tin299 "));
    assert!(re(r"^\(đã lược \d+ tin cũ hơn\)").is_match(&t));
}

#[test]
fn tin_nhan_luu_lai_giu_nguyen_truong_la() {
    let raw = json!({ "id": "m", "role": "ai", "parts": [{ "t": "tool", "id": "1", "ok": true }], "moi": { "x": 1 }, "at": 5 });
    let m: Message = serde_json::from_value(raw.clone()).unwrap();
    assert_eq!(serde_json::to_value(&m).unwrap(), raw);
}
