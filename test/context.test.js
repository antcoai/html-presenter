// Ngữ cảnh gửi AI: các tầng, bảng kê, nhật ký hành động, ghi nhớ, tìm lại.
'use strict';
const test = require('node:test'), assert = require('node:assert');
const C = require('../src/ai/context');

const u = (id, text) => ({ id, role: 'user', text });
const a = (id, provider, text, parts = []) => ({ id, role: 'ai', provider, parts: [{ t: 'text', text }, ...parts], state: 'done' });

test('nhật ký hành động: tóm từng công cụ, không ném lỗi với tham số hỏng', () => {
  assert.deepEqual(C.actionSummary('edit_slide', { slide: 3, edits: [{ old: '<b>Doanh thu</b>', new: 'Doanh thu tăng 30%' }] }), { slides: [3], sum: 'sửa slide 3: “Doanh thu” → “Doanh thu tăng 30%”' });
  assert.match(C.actionSummary('add_slides', { after: 2, slides: [{ title: 'Giá' }, { title: 'Lộ trình' }] }).sum, /thêm slide 3–4: Giá; Lộ trình/);
  assert.match(C.actionSummary('write_slide', { slide: 1, html: '<div class="h2">Bìa mới</div>' }).sum, /làm lại slide 1: “Bìa mới”/);
  assert.match(C.actionSummary('set_theme', { vars: { '--navy': '#123' } }).sum, /--navy #123/);
  for (const bad of [null, 5, 'x', { slides: 'x', items: 3, edits: 'y', vars: null }]) for (const n of ['edit_slide', 'add_slides', 'set_slides_info', 'set_theme', 'khong-co']) assert.doesNotThrow(() => C.actionSummary(n, bad));
  assert.equal(C.actionSummary('read_slide', { slide: 2 }).sum, '');
});

test('câu giao việc hay câu hỏi', () => {
  for (const t of ['Thêm slide về giá', 'đổi màu sang xanh', 'Làm 10 slide giới thiệu', 'Rút gọn chữ trên slide này cho dễ đọc khi chiếu, giữ đủ ý.', 'Bạn sửa giúp slide 3 được không?']) assert.ok(C.isTask(t), t);
  for (const t of ['slide 3 nói gì?', 'Mật khẩu là SAO-KIM', 'Tại sao bạn đổi màu?', 'có nên thêm slide giá không?', '']) assert.ok(!C.isTask(t), t);
});

test('ghi nhớ: đặt, thêm, xoá, không trùng, không quá dài; brief hỏng vẫn đọc được', () => {
  let b = C.applyBrief(null, { goal: 'Giới thiệu sản phẩm', audience: 'ban giám đốc', add: [{ kind: 'decision', text: 'tông xanh đậm' }, { kind: 'rejected', text: 'không dùng emoji' }, { kind: 'bogus', text: 'x' }] });
  assert.match(C.briefText(b), /Mục tiêu: Giới thiệu sản phẩm[\s\S]*Người nghe: ban giám đốc[\s\S]*Đã quyết:\n- tông xanh đậm[\s\S]*KHÔNG muốn:\n- không dùng emoji/);
  b = C.applyBrief(b, { add: [{ kind: 'decision', text: 'Tông xanh đậm' }] });
  assert.equal(b.items.filter(x => x.kind === 'decision').length, 1, 'trùng mục');
  b = C.applyBrief(b, { remove: ['emoji', 'audience'] });
  assert.ok(!/emoji|Người nghe/.test(C.briefText(b)));
  for (let k = 0; k < 50; k++) b = C.applyBrief(b, { add: [{ kind: 'todo', text: `số liệu quý ${k} `.repeat(10) }] });
  assert.ok(C.briefText(b).length <= 2000);
  assert.match(C.briefText(b), /quý 49/, 'mục mới nhất bị bỏ');
  assert.equal(C.briefText({ items: 'hỏng', goal: 5 }), '');
});

test('gói ngữ cảnh: đủ tầng, có bàn giao khi đổi AI, nhật ký hành động và hoàn tác', () => {
  const msgs = [u('1', 'Làm bài cho ban giám đốc, mã CAM'), a('2', 'gemini', 'Xong', [{ t: 'tool', name: 'edit_slide', label: 'Sửa slide 2', sum: 'sửa slide 2: “A” → “B”', ok: true }, { t: 'tool', name: 'set_theme', label: 'Đổi màu', sum: 'đổi màu cả bộ', ok: false, note: 'sai biến' }]),
    u('3', 'Đổi màu đỏ'), { ...a('4', 'gemini', 'Đã đổi'), undone: true }];
  const brief = C.applyBrief(null, { audience: 'ban giám đốc' });
  const { text, manifest } = C.buildContext({ messages: msgs, brief, outline: 'Bộ A, 5 slide', provider: 'claude', ask: 'Tiếp đi' });
  assert.match(text, /<ghi-nho>\nNgười nghe: ban giám đốc\n<\/ghi-nho>[\s\S]*\[Lượt 1\] Người dùng: Làm bài[\s\S]*Gemini đã làm:\n- sửa slide 2: “A” → “B”\n- đổi màu cả bộ \(KHÔNG thành công: sai biến\)[\s\S]*HOÀN TÁC[\s\S]*<bo-slide-hien-tai>\nBộ A[\s\S]*Lượt trước do Gemini làm\. Giờ bạn \(Claude\) tiếp quản[\s\S]*Yêu cầu mới:\nTiếp đi$/);
  assert.ok(manifest.covered && manifest.handoff && !manifest.needSummary);
  assert.equal(C.buildContext({ messages: msgs, provider: 'gemini', ask: 'x' }).manifest.handoff, false);
  assert.equal(C.buildContext({ messages: [], outline: 'Bộ A', ask: 'Làm 3 slide' }).text, 'Làm 3 slide', 'lượt đầu chỉ gửi yêu cầu');
});

test('chuyện rất dài: không bao giờ mất ghi nhớ, tóm tắt, yêu cầu; báo cần tóm tắt; bảng kê đủ', () => {
  const msgs = [];
  for (let k = 0; k < 150; k++) msgs.push(u('u' + k, `tin${k} ` + 'x'.repeat(900)), a('a' + k, 'codex', 'ok ' + 'y'.repeat(900)));
  const brief = C.applyBrief(null, { goal: 'MỤC-TIÊU-GỐC' });
  const r = C.buildContext({ messages: msgs, brief, ask: 'YÊU-CẦU-MỚI', summary: { text: 'TÓM-TẮT-CŨ', upto: 'u20' }, provider: 'codex' });
  assert.ok(r.text.length < 60000, 'gói quá dài: ' + r.text.length);
  assert.match(r.text, /MỤC-TIÊU-GỐC[\s\S]*TÓM-TẮT-CŨ[\s\S]*còn \d+ tin cũ hơn[\s\S]*search_history[\s\S]*tin149[\s\S]*YÊU-CẦU-MỚI$/);
  assert.ok(r.manifest.covered && r.manifest.needSummary && r.manifest.dropped > 0 && r.manifest.summaryUpto === 40);
  assert.equal(C.summaryCut(msgs, 40, 6), 288);
  assert.equal(C.summaryCut(msgs.slice(0, 8), 0, 6), -1);
});

test('tìm lại: theo từ khoá không dấu, đọc nguyên một lượt', () => {
  const msgs = [u('1', 'Mật khẩu là SAO-KIM'), a('2', 'claude', 'Đã nhớ'), u('3', 'Màu chủ đạo xanh lá'), a('4', 'codex', 'ok')];
  const r = C.searchHistory(msgs, 'sao-kim');
  assert.equal(r[0].turn, 1); assert.match(r[0].text, /SAO-KIM/);
  assert.equal(C.searchHistory(msgs, 'mau xanh')[0].turn, 2);
  assert.deepEqual(C.searchHistory(msgs, '  '), []);
  assert.match(C.turnOf(msgs, 2), /\[Lượt 2\] Người dùng: Màu chủ đạo[\s\S]*Trợ lý \(ChatGPT\): ok/);
  assert.equal(C.turnOf(msgs, 9), null);
});

test('dàn ý bộ slide gọn, đánh dấu slide thiếu ghi chú', () => {
  const o = C.outlineOf({ title: 'Bộ A', slides: Array.from({ length: 80 }, (_, i) => ({ title: 'Slide số ' + i, notes: i % 2 ? 'n' : '' })) });
  assert.ok(o.length <= 1500); assert.match(o, /80 slide:\n1\. Slide số 0 \(chưa có ghi chú\)\n2\. Slide số 1\n/); assert.match(o, /và \d+ slide nữa/);
});
