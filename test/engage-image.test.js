'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const extract = require('extract-zip');

const { loadDeck } = require('../src/lib/deck');
const { DeckEditor } = require('../src/lib/deckedit');
const { ENGAGE_FILE, normalizeEngage, loadEngage, saveEngage } = require('../src/lib/engage');
const { findImageAccount, generateSlideImage } = require('../src/ai/imagegen');
const { makeTools, Turn } = require('../src/ai/tools');

function startMock(handler) {
  return new Promise(resolve => {
    const srv = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try { json = raw ? JSON.parse(raw) : null; } catch {}
      handler(req, json, res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${srv.address().port}`,
      close: () => new Promise(r => srv.close(r)),
    }));
  });
}

function makeDeckFixture(mode = 'config') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `hp-m4-${mode}-`));
  fs.mkdirSync(path.join(dir, 'slides'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'slides', '01-bia.html'),
    '<!DOCTYPE html><html><head><title>01 · Bìa</title></head><body><section class="stage"><h1>Demo</h1></section></body></html>',
    'utf8'
  );
  if (mode === 'deckjson') {
    fs.writeFileSync(path.join(dir, 'deck.json'), JSON.stringify({
      title: 'Bộ JSON',
      slides: [{ file: 'slides/01-bia.html', title: 'Bìa' }],
    }, null, 2));
  } else {
    fs.writeFileSync(
      path.join(dir, 'assets', 'config.js'),
      'window.DECK = { title: "Bộ Config" };\nwindow.SLIDES = [{ file: "01-bia.html", title: "Bìa" }];\n'
    );
  }
  return dir;
}

// 1x1 transparent PNG in base64
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('engage.js: chuẩn hoá, lưu/đọc trên cả deck.json & config.js và đóng gói vào .zip', async () => {
  const norm = normalizeEngage({
    targetMinutes: 999,
    polls: [
      { slide: 2, question: '  Bạn thích tính năng nào?  ', options: ['A', 'B', '', 'C', 'D', 'E'] },
      { question: 'Thiếu phương án', options: ['Chỉ 1'] },
    ],
    qaPrep: [
      { slide: 1, question: 'Chi phí triển khai?', answer: 'Miễn phí dùng thử 30 ngày.' },
      { question: 'Trống câu trả lời', answer: '   ' },
    ],
  });
  assert.equal(norm.targetMinutes, 300);
  assert.equal(norm.polls.length, 1);
  assert.deepEqual(norm.polls[0].options, ['A', 'B', 'C', 'D']);
  assert.equal(norm.qaPrep.length, 1);

  for (const mode of ['config', 'deckjson']) {
    const dir = makeDeckFixture(mode);
    try {
      assert.equal(loadDeck(dir).engage, null);
      saveEngage(dir, {
        targetMinutes: 15,
        polls: [{ slide: 1, question: 'Mức độ hài lòng?', options: ['Tốt', 'Rất tốt'] }],
      });
      assert.ok(fs.existsSync(path.join(dir, ENGAGE_FILE)));
      const loaded = loadDeck(dir);
      assert.equal(loaded.engage.targetMinutes, 15);
      assert.equal(loaded.engage.polls.length, 1);

      const ed = new DeckEditor({
        deck: () => loadDeck(dir),
        reload: () => {},
        componentsFile: path.join(dir, 'comps.json'),
      });
      const zipPath = path.join(os.tmpdir(), `hp-m4-${mode}-${Date.now()}.zip`);
      const extDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-m4-ext-'));
      try {
        ed.exportZip(zipPath);
        await extract(zipPath, { dir: extDir });
        assert.ok(fs.existsSync(path.join(extDir, 'engage.json')));
        assert.equal(loadEngage(extDir).polls[0].question, 'Mức độ hài lòng?');
      } finally {
        fs.rmSync(zipPath, { force: true });
        fs.rmSync(extDir, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('tools: save_polls & save_qa_prep hoạt động và Turn.undo() hoàn tác sạch sẽ', async () => {
  const dir = makeDeckFixture('config');
  try {
    let cur = loadDeck(dir);
    let turn = new Turn(dir);
    const ed = new DeckEditor({
      deck: () => cur,
      reload: () => { cur = loadDeck(dir); },
      componentsFile: path.join(dir, 'comps.json'),
    });
    const tools = makeTools({
      deck: () => cur,
      editor: ed,
      attach: { get: () => { throw new Error('none'); } },
      library: { guide: () => '', file: () => '' },
      turn: () => turn,
      files: () => [],
      changed: () => {},
      shoot: async () => [],
      newDeck: async () => {},
    });

    const r1 = await tools.call('save_polls', {
      polls: [{ slide: 1, question: 'Chọn ưu tiên số 1?', options: ['Tốc độ', 'Ổn định'] }],
    });
    assert.match(r1[0].text, /Đã lưu 1 bình chọn/);
    assert.equal(cur.engage.polls.length, 1);

    const r2 = await tools.call('save_qa_prep', {
      items: [{ slide: 1, question: 'Khi nào áp dụng?', answer: 'Quý I năm sau.' }],
      targetMinutes: 12,
    });
    assert.match(r2[0].text, /1 gợi ý hỏi đáp/);
    assert.match(r2[0].text, /12 phút/);
    assert.equal(cur.engage.targetMinutes, 12);
    assert.equal(cur.engage.qaPrep.length, 1);

    // Hoàn tác lượt 1 -> xoá hẳn engage.json vì trước đó chưa có file
    turn.undo();
    cur = loadDeck(dir);
    assert.equal(fs.existsSync(path.join(dir, 'engage.json')), false);
    assert.equal(cur.engage, null);

    // Lưu trước, sau đó chạy lượt mới rồi undo -> khôi phục lại bản cũ
    saveEngage(dir, { targetMinutes: 8, polls: [{ question: 'Cũ?', options: ['A', 'B'] }] });
    cur = loadDeck(dir);
    turn = new Turn(dir);
    await tools.call('save_qa_prep', { targetMinutes: 20, items: [{ question: 'Mới?', answer: 'Đúng' }] });
    assert.equal(cur.engage.targetMinutes, 20);
    turn.undo();
    cur = loadDeck(dir);
    assert.equal(cur.engage.targetMinutes, 8);
    assert.equal(cur.engage.qaPrep.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('imagegen.js & generate_image: tự mượn Gemini/OpenAI, fallback SVG khi thiếu khoá, undo được ảnh đã vẽ', async () => {
  // Trường hợp 1: Chỉ có Ollama/Claude -> fallback SVG mượt mà
  const noKey = await generateSlideImage({
    prompt: 'Minh hoạ tăng trưởng xanh',
    accounts: [
      { id: 'ollama', type: 'openai-compat', preset: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'ollama' },
      { id: 'claude', type: 'claude', apiKey: '' },
    ],
  });
  assert.equal(noKey.ok, false);
  assert.equal(noKey.fallbackSvg, true);
  assert.match(noKey.reason, /SVG/);

  // Trường hợp 2: Mock Gemini image generation + generate_image tool + Turn.undo()
  const gemSrv = await startMock((req, json, res) => {
    assert.equal(req.headers['x-goog-api-key'], 'AIza-gem-img');
    assert.match(req.url, /gemini-2\.5-flash-image:generateContent/);
    assert.deepEqual(json.generationConfig.responseModalities, ['IMAGE']);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 } }] } }],
    }));
  });

  const oaiSrv = await startMock((req, json, res) => {
    assert.equal(req.headers.authorization, 'Bearer sk-oai-img');
    assert.equal(req.url, '/v1/images/generations');
    assert.equal(json.size, '1024x1024');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ b64_json: TINY_PNG_B64 }] }));
  });

  const dir = makeDeckFixture('config');
  try {
    const accountsGem = [
      { id: 'ollama', type: 'openai-compat', preset: 'ollama', apiKey: 'ollama' },
      { id: 'gem', type: 'gemini-api', label: 'Gemini Test', baseUrl: gemSrv.url, apiKey: 'AIza-gem-img' },
    ];
    assert.equal(findImageAccount(accountsGem).id, 'gem');

    let cur = loadDeck(dir);
    const turn = new Turn(dir);
    const ed = new DeckEditor({
      deck: () => cur,
      reload: () => { cur = loadDeck(dir); },
      componentsFile: path.join(dir, 'comps.json'),
    });
    const tools = makeTools({
      deck: () => cur,
      editor: ed,
      attach: { get: () => { throw new Error('none'); } },
      library: { guide: () => '', file: () => '' },
      turn: () => turn,
      files: () => [],
      changed: () => {},
      shoot: async () => [],
      newDeck: async () => {},
      generateImage: ({ prompt, aspect }) => generateSlideImage({
        prompt,
        aspect,
        style: { label: 'Toàn cảnh sáng' },
        accounts: accountsGem,
      }),
    });

    const out = await tools.call('generate_image', { prompt: 'Đội ngũ làm việc cộng tác', aspect: '16:9', name: 'hop-nhom' });
    assert.match(out[0].text, /\.\.\/assets\/img\/hop-nhom\.png/);
    const imgAbs = path.join(dir, 'assets', 'img', 'hop-nhom.png');
    assert.ok(fs.existsSync(imgAbs));

    // Hoàn tác lượt -> xoá file ảnh vừa tạo
    turn.undo();
    assert.equal(fs.existsSync(imgAbs), false);

    // Trường hợp 3: Chỉ có OpenAI key (tài khoản openai-compat preset openai)
    const oaiRes = await generateSlideImage({
      prompt: 'Biểu tượng tên lửa phóng lên',
      aspect: '1:1',
      accounts: [{ id: 'oai', type: 'openai-compat', preset: 'openai', baseUrl: oaiSrv.url + '/v1', apiKey: 'sk-oai-img' }],
    });
    assert.equal(oaiRes.ok, true);
    assert.equal(oaiRes.provider, 'openai');
    assert.ok(Buffer.isBuffer(oaiRes.buffer) && oaiRes.buffer.length > 0);
  } finally {
    await gemSrv.close();
    await oaiSrv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
