'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { loadDeck } = require('../src/lib/deck');
const { DeckEditor } = require('../src/lib/deckedit');
const { checkSlide } = require('../src/ai/guard');
const { newDeckDir } = require('../src/ai/prompt');
const { renderDeckToDir } = require('../src/ai/render16');
const { runApiAgent } = require('../src/ai/api-runner');
const { AiService } = require('../src/ai/service');
const {
  buildOutlinePrompt,
  parseOutlineResponse,
  outlineToDeckSpec,
  outlineToAiPrompt,
} = require('../src/ai/outline');

function startMock(handler) {
  return new Promise(resolve => {
    const srv = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try { json = bodyStr ? JSON.parse(bodyStr) : null; } catch {}
      handler(req, json, res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${srv.address().port}`,
      close: () => new Promise(r => srv.close(r)),
    }));
  });
}

test('outline: buildOutlinePrompt & parseOutlineResponse (JSON + sửa lỗi + Markdown fallback)', () => {
  const prompt = buildOutlinePrompt({
    text: 'Chiến lược AI 2026',
    style: 'cong-nghe',
    skillGuides: [{ name: 'Gọi vốn', guide: 'Nêu TAM/SAM/SOM' }],
    attachments: [{ name: 'notes.txt', text: 'Tăng trưởng 45%' }],
  });
  assert.match(prompt, /Chiến lược AI 2026/);
  assert.match(prompt, /cong-nghe/);
  assert.match(prompt, /Gọi vốn/);
  assert.match(prompt, /Tăng trưởng 45%/);

  const raw = `Đây là dàn ý gợi ý:
\`\`\`json
{
  "title": "Chiến lược *AI* 2026",
  "recommendedStyle": "khong-ton-tai",
  "slides": [
    { "layout": "bia", "title": "Chiến lược *AI*", "keyPoints": ["Ban AI"], "notesHint": "Mở đầu" },
    { "layout": "layout-la", "title": "Ba trụ cột", "keyPoints": ["Dữ liệu: Sạch", "Mô hình: Nhanh"], },
    { "layout": "cam-on", "title": "Cảm ơn", "keyPoints": [] }
  ]
}
\`\`\``;
  const parsed = parseOutlineResponse(raw);
  assert.equal(parsed.title, 'Chiến lược *AI* 2026');
  assert.equal(parsed.recommendedStyle, 'hien-dai');
  assert.equal(parsed.slides.length, 3);
  assert.equal(parsed.slides[1].layout, 'ba-the');
  assert.deepEqual(parsed.slides[1].keyPoints, ['Dữ liệu: Sạch', 'Mô hình: Nhanh']);

  const md = parseOutlineResponse('# Đề án mới\n---\n## Nội dung\n- Ý 1\n- Ý 2\n---\n## Cảm ơn');
  assert.equal(md.slides.length, 3);
  assert.equal(md.slides[0].layout, 'bia');
  assert.equal(md.slides[2].layout, 'cam-on');
});

test('outline: outlineToDeckSpec -> renderDeckToDir hợp lệ và outlineToAiPrompt giữ đủ cấu trúc', () => {
  const outline = {
    title: 'Báo cáo Quý IV',
    subtitle: 'Tổng kết năm',
    recommendedStyle: 'hien-dai',
    slides: [
      { layout: 'bia', title: 'Báo cáo *Quý IV*', lead: 'Tổng kết 2026', keyPoints: [], notesHint: 'Chào ban lãnh đạo' },
      { layout: 'muc-luc', title: 'Nội dung', lead: '', keyPoints: ['Kết quả: Vượt chỉ tiêu', 'Kế hoạch: Mở rộng'], notesHint: '' },
      { layout: 'so-lieu', title: 'Kết quả *nổi bật*', lead: 'Đạt 120% kế hoạch', keyPoints: ['120%: Hoàn thành', '45 tỷ: Doanh thu'], notesHint: 'Nhấn mạnh 120%' },
      { layout: 'so-sanh', title: 'Trước & Sau', lead: '', keyPoints: ['Chậm', 'Thủ công', 'Nhanh', 'Tự động'], notesHint: '' },
      { layout: 'quy-trinh', title: '3 bước', lead: '', keyPoints: ['Chuẩn bị: Dữ liệu', 'Huấn luyện: Model', 'Triển khai: Thực tế'], notesHint: '' },
      { layout: 'lo-trinh', title: 'Lộ trình', lead: '', keyPoints: ['Q1: Thử nghiệm', 'Q2: Mở rộng'], notesHint: '' },
      { layout: 'bang', title: 'Phương án', lead: '', keyPoints: ['Gói A: Cơ bản', 'Gói B: Nâng cao'], notesHint: '' },
      { layout: 'bieu-do-cot', title: 'Theo quý', lead: 'Tăng đều', keyPoints: ['Q1: 20', 'Q2: 45', 'Q3: 80'], notesHint: '' },
      { layout: 'bieu-do-duong', title: 'Xu hướng', lead: 'Tăng liên tục', keyPoints: ['T1: 10', 'T2: 30', 'T3: 70'], notesHint: '' },
      { layout: 'bieu-do-tron', title: 'Cơ cấu', lead: '', keyPoints: ['B2B: 65', 'B2C: 35'], notesHint: '' },
      { layout: 'trich-dan', title: 'Đánh giá', lead: '', keyPoints: ['Sản phẩm rất dễ dùng.', 'Khách hàng A', 'Giám đốc'], notesHint: '' },
      { layout: 'cam-on', title: 'Trân trọng *cảm ơn!*', lead: 'Mời Q&A', keyPoints: [], notesHint: 'Kết thúc' },
    ],
  };

  const spec = outlineToDeckSpec(outline);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-ol-'));
  const res = renderDeckToDir({ spec, parentDir: tmp });
  assert.equal(res.count, 12);

  const d = loadDeck(res.dir);
  assert.equal(d.slides.length, 12);
  for (const s of d.slides) {
    const html = fs.readFileSync(path.join(d.root, s.file), 'utf8');
    assert.doesNotThrow(() => checkSlide(html, '', { root: d.root, rel: s.file }));
  }

  const aiPrompt = outlineToAiPrompt(outline, 'cong-nghe');
  assert.match(aiPrompt, /Phong cách: cong-nghe/);
  assert.match(aiPrompt, /Tổng số slide: 12/);
  assert.match(aiPrompt, /\[so-lieu\] Kết quả \*nổi bật\*/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('api-runner: gọi không công cụ (lập dàn ý) không gửi mảng tools rỗng cho Gemini & OpenAI', async () => {
  const bodies = [];
  const srv = await startMock((req, body, res) => {
    bodies.push({ url: req.url, body });
    res.setHeader('content-type', 'application/json');
    if (req.url.includes(':generateContent')) {
      return res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: '{"title":"OK","slides":[]}' }] } }] }));
    }
    return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '{"title":"OK","slides":[]}' } }] }));
  });

  let gemText = '';
  const e1 = await runApiAgent({
    account: { provider: 'gemini-api', label: 'Gem', baseUrl: srv.url, apiKey: 'k', model: 'gemini-2.5-flash' },
    message: 'Lập dàn ý',
    system: 'Sys',
    tools: { list: [], call: async () => [] },
    signal: new AbortController().signal,
    onEvent: ev => { if (ev.type === 'text') gemText += ev.text; },
  });
  assert.equal(e1, null);
  assert.equal(gemText, '{"title":"OK","slides":[]}');
  assert.equal(bodies[0].body.tools, undefined);

  let oaiText = '';
  const e2 = await runApiAgent({
    account: { provider: 'openai-compat', preset: 'ollama', label: 'Ollama', baseUrl: srv.url + '/v1', model: 'qwen2.5:14b' },
    message: 'Lập dàn ý',
    system: 'Sys',
    tools: { list: [], call: async () => [] },
    signal: new AbortController().signal,
    onEvent: ev => { if (ev.type === 'text') oaiText += ev.text; },
  });
  assert.equal(e2, null);
  assert.equal(oaiText, '{"title":"OK","slides":[]}');
  assert.equal(bodies[1].body.tools, undefined);

  await srv.close();
});

test('AiService.auditDeck: phát hiện slide thiếu ghi chú không cần Turn đang chạy', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-audit-'));
  const dir = newDeckDir(tmp, 'Audit Demo');
  let deck = loadDeck(dir);
  const editor = new DeckEditor({ deck: () => deck, reload: () => { deck = loadDeck(dir); }, componentsFile: path.join(tmp, 'c.json') });
  editor.slides('meta', { i: 1, notes: '' });
  const svc = new AiService({
    deck: () => deck,
    editor,
    dataDir: path.join(tmp, 'data'),
    decksDir: tmp,
    send: () => {},
    open: async () => {},
    changed: () => {},
    shoot: async () => [],
  });
  const res = await svc.api('auditDeck');
  assert.equal(res.total, 5);
  assert.ok(res.issues.some(it => it.slide === 2 && it.messages.some(m => m.includes('chưa có ghi chú'))));
  svc.dispose();
  fs.rmSync(tmp, { recursive: true, force: true });
});
