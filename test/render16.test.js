'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { loadDeck } = require('../src/lib/deck');
const { checkSlide } = require('../src/ai/guard');
const { LAYOUTS, renderDeckToDir, markdownToDeckSpec } = require('../src/ai/render16');
const { buildWebPrompt, parseWebResponse } = require('../src/ai/webprompt');

test('render16: dựng đủ cả 16 bố cục hợp lệ, qua checkSlide() và loadDeck()', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-r16-'));
  const spec = {
    title: 'Báo cáo tổng hợp 2026',
    subtitle: 'Kết quả & Lộ trình',
    org: 'OpenDeck Lab',
    date: '12/2026',
    place: 'Hà Nội',
    contact: 'demo@opendeck.local',
    slides: [
      { layout: 'bia', title: 'Báo cáo *tổng hợp*', lead: 'Mở đầu súc tích', notes: 'Chào cả lớp' },
      { layout: 'muc-luc', title: 'Nội dung *chính*', items: [{ title: 'Kết quả', desc: 'Tăng 30%' }, { title: 'Kế hoạch', desc: 'Quý tới' }] },
      { layout: 'chuyen-phan', number: '01', title: 'Phần *một*', lead: 'Phân tích số liệu' },
      { layout: 'ba-the', title: 'Ba trụ cột *chính*', items: [{ icon: 'target', title: 'Tốc độ', desc: 'Nhanh x2' }, { icon: 'zap', title: 'Tiết kiệm', desc: 'Giảm 40%' }, { icon: 'shield', title: 'An toàn', desc: 'Offline 100%' }] },
      { layout: 'so-lieu', title: 'Số liệu *ấn tượng*', stats: [{ value: 98.5, suffix: '%', label: 'Hài lòng' }, { value: 1200, prefix: '+', label: 'Người dùng' }], insight: 'Đạt mục tiêu đề ra' },
      { layout: 'so-sanh', title: 'Trước và *Sau*', left: { title: 'Cách cũ', items: ['Chậm', 'Khó sửa'] }, right: { title: 'OpenDeck', items: ['Nhanh', 'Kéo thả'] } },
      { layout: 'quy-trinh', title: 'Quy trình *3 bước*', steps: [{ title: 'Chọn', desc: 'Phong cách' }, { title: 'Sửa', desc: 'Nội dung' }, { title: 'Chiếu', desc: 'Thuyết trình' }] },
      { layout: 'lo-trinh', title: 'Lộ trình *4 quý*', milestones: [{ when: 'Q1', title: 'Khởi động', desc: 'Xây lõi' }, { when: 'Q2', title: 'Mở rộng', desc: 'Thêm AI' }] },
      { layout: 'bang', title: 'Bảng *so sánh*', headers: ['Gói', 'Giá', 'Ưu điểm'], rows: [['Miễn phí', '0đ', 'Đủ tính năng'], ['Pro', 'Tuỳ chọn', 'Nâng cao']], highlightRow: 0 },
      { layout: 'bieu-do-cot', title: 'Tăng trưởng *theo quý*', bars: [{ label: 'Q1', value: 10 }, { label: 'Q2', value: 25 }, { label: 'Q3', value: 40, hot: true }], highlightNumber: 4, highlightSuffix: 'x', sideNote: 'Tăng mạnh ở Q3', source: 'Báo cáo nội bộ' },
      { layout: 'bieu-do-duong', title: 'Xu hướng *người dùng*', points: [{ label: 'T1', value: 100, plan: 90 }, { label: 'T2', value: 180, plan: 140 }, { label: 'T3', value: 290, plan: 200 }], sideNote: 'Vượt kế hoạch' },
      { layout: 'bieu-do-tron', title: 'Cơ cấu *nguồn thu*', slices: [{ label: 'Doanh nghiệp', value: 60 }, { label: 'Cá nhân', value: 30 }, { label: 'Khác', value: 10 }] },
      { layout: 'anh-chu', title: 'Hình ảnh *thực tế*', lead: 'Minh hoạ trực quan', items: ['Rõ nét', 'Dễ thay ảnh'] },
      { layout: 'trich-dan', quote: 'Đơn giản là đỉnh cao của sự tinh tế.', author: 'Nguyễn Văn A', role: 'Giám đốc sản phẩm' },
      { layout: 'tuyen-bo', title: 'Một thông điệp *duy nhất*', lead: 'Tập trung vào giá trị thật' },
      { layout: 'cam-on', title: 'Trân trọng *cảm ơn!*', lead: 'Mời đặt câu hỏi', notes: 'Kết thúc' },
    ],
  };

  assert.equal(spec.slides.length, LAYOUTS.length);
  const res = renderDeckToDir({ spec, parentDir: tmp, style: 'sang-trong' });
  assert.equal(res.count, 16);
  assert.equal(res.style, 'sang-trong');

  const d = loadDeck(res.dir);
  assert.equal(d.slides.length, 16);
  assert.equal(d.slides[0].notes, 'Chào cả lớp');
  for (const s of d.slides) {
    const html = fs.readFileSync(path.join(d.root, s.file), 'utf8');
    assert.doesNotThrow(() => checkSlide(html, '', { root: d.root, rel: s.file }));
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('render16: escape HTML chống XSS khi nội dung chứa thẻ script / sự kiện', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-xss-'));
  const res = renderDeckToDir({
    spec: {
      title: 'Test <script>alert(1)</script>',
      slides: [
        { layout: 'bia', title: 'Tiêu đề <img src=x onerror=alert(1)>' },
        { layout: 'ba-the', title: 'An toàn', items: [{ title: '<script>evil()</script>', desc: 'javascript:alert(1)' }] },
      ],
    },
    parentDir: tmp,
    style: 'cong-nghe',
  });
  const d = loadDeck(res.dir);
  for (const s of d.slides) {
    const html = fs.readFileSync(path.join(d.root, s.file), 'utf8');
    assert.ok(!html.includes('<script>evil()</script>'));
    assert.ok(!html.includes('<img src=x'));
    assert.doesNotThrow(() => checkSlide(html, '', { root: d.root, rel: s.file }));
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('webprompt: buildWebPrompt & parseWebResponse (JSON lẫn chữ, dấu phẩy dư, alias & Markdown fallback)', () => {
  const prompt = buildWebPrompt({
    text: 'Giới thiệu sản phẩm mới',
    style: 'cong-nghe',
    skillGuides: [{ name: 'Bán hàng', guide: 'Nêu rõ lợi ích' }],
    attachments: [{ name: 'data.txt', text: 'Doanh thu Q1: 120 tỷ' }],
  });
  assert.match(prompt, /Giới thiệu sản phẩm mới/);
  assert.match(prompt, /cong-nghe/);
  assert.match(prompt, /Bán hàng/);
  assert.match(prompt, /Doanh thu Q1: 120 tỷ/);

  const fenced = `Chào bạn, đây là slide của bạn:
\`\`\`json
{
  "title": "Ra mắt AI",
  "slides": [
    { "type": "bia", "heading": "Ra mắt *Sản phẩm*", },
    { "layout": "ba-the", "title": "3 điểm mạnh", "bullets": ["Nhanh", "Gọn", "Đẹp"], },
  ]
}
\`\`\`
Chúc bạn thuyết trình tốt!`;
  const parsedJson = parseWebResponse(fenced);
  assert.equal(parsedJson.format, 'json');
  assert.equal(parsedJson.slideCount, 2);
  assert.equal(parsedJson.spec.slides[0].layout, 'bia');
  assert.equal(parsedJson.spec.slides[0].title, 'Ra mắt *Sản phẩm*');
  assert.deepEqual(parsedJson.spec.slides[1].items, ['Nhanh', 'Gọn', 'Đẹp']);

  const md = `# Kế hoạch 2026
Tăng tốc chuyển đổi số
---
## Mục tiêu chính
- Giảm 30% thời gian xử lý
- Nâng cao trải nghiệm người dùng
- Tự động hoá báo cáo
---
## Trân trọng cảm ơn
Hẹn gặp lại`;
  const parsedMd = parseWebResponse(md);
  assert.equal(parsedMd.format, 'markdown');
  assert.equal(parsedMd.slideCount, 3);
  assert.equal(parsedMd.spec.slides[0].layout, 'bia');
  assert.equal(parsedMd.spec.slides[1].layout, 'ba-the');
  assert.equal(parsedMd.spec.slides[2].layout, 'cam-on');
  assert.ok(markdownToDeckSpec(md).slides.length === 3);
});
