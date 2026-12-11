'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { t, STRINGS } = require('../src/ui/i18n');
const { createStarterDeck } = require('../src/lib/starter');
const { loadDeck } = require('../src/lib/deck');
const { annotate } = require('../src/lib/htmledit');
const { RemoteServer, exportQaMarkdown, stripNotes } = require('../src/lib/remote');
const { keyAction } = require('../src/lib/keys');

test('i18n hỗ trợ đầy đủ khóa VI và EN', () => {
  assert.strictEqual(t('vi', 'newDeck'), 'Tạo mới');
  assert.strictEqual(t('en', 'newDeck'), 'New Deck');
  for (const k of Object.keys(STRINGS.vi)) {
    assert.ok(typeof STRINGS.en[k] === 'string' && STRINGS.en[k].length > 0, 'Missing EN key: ' + k);
  }
});

test('createStarterDeck tạo gói slide mẫu chuẩn loadDeck và annotate', () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hp-start-')), 'deck');
  const res = createStarterDeck(dir, { title: 'Demo v1.2', lang: 'vi' });
  assert.ok(fs.existsSync(res.deckFile));
  const d = loadDeck(dir);
  assert.strictEqual(d.title, 'Demo v1.2');
  assert.strictEqual(d.slides.length, 2);
  for (const s of d.slides) {
    const html = fs.readFileSync(path.join(d.root, s.file), 'utf8');
    assert.ok(annotate(html).includes('data-hp="0"'));
  }
  assert.throws(() => createStarterDeck(dir), /deck\.json/);
});

test('stripNotes xoá aside.notes và exportQaMarkdown định dạng Markdown sạch', () => {
  const clean = stripNotes('<html><head></head><body><h1>Slide</h1><aside class="notes">Bí mật</aside></body></html>');
  assert.ok(!clean.includes('Bí mật'));
  assert.ok(clean.includes('<h1>Slide</h1>'));

  const md = exportQaMarkdown([
    { author: 'Lan', text: 'Có chạy offline không?', at: Date.now(), answered: true },
    { author: '', text: 'Hỗ trợ Windows chứ?', at: Date.now(), answered: false },
  ], 'Demo Deck', 'vi');
  assert.ok(md.includes('# Tổng hợp câu hỏi Q&A — Demo Deck'));
  assert.ok(md.includes('[x] Có chạy offline không?'));
  assert.ok(md.includes('[ ] Hỗ trợ Windows chứ?'));
  assert.ok(md.includes('Lan'));
  assert.ok(md.includes('Ẩn danh'));
});

test('keyAction ánh xạ phím Q → audienceQrCycle', () => {
  assert.strictEqual(keyAction({ type: 'keyDown', key: 'q' }).type, 'audienceQrCycle');
  assert.strictEqual(keyAction({ type: 'keyDown', key: 'Q' }).type, 'audienceQrCycle');
});

test('RemoteServer tách quyền Diễn giả & Khán giả, lọc notes, chặn slide chưa chiếu, Q&A/Vote & Tunnel URL', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hp-rem-')), 'deck');
  createStarterDeck(dir, { title: 'Live Deck', lang: 'vi' });
  const deck = loadDeck(dir);
  deck.id = 'd1';

  const st = {
    index: 0, maxReached: 0, step: 0, stepTotal: 3, showing: true,
    qaOpen: true, reactionsOn: true, lang: 'vi',
    timer: { running: false, startedAt: 0, acc: 0, targetMs: 0 },
    qaList: [],
    poll: { id: 'p1', question: 'Thích không?', open: true, showOnAudience: true, options: [{ text: 'Có', votes: 0 }, { text: 'Rất thích', votes: 0 }] },
  };
  const voters = new Set();
  const reacts = [];
  const srv = new RemoteServer({
    getDeck: () => deck,
    getState: () => st,
    onCmd: () => {},
    onReaction: r => reacts.push(r),
    onQaSubmit: q => st.qaList.push({ id: 'q1', ...q, at: Date.now(), answered: false, spotlight: false }),
    onPollVote: (opt, vid) => {
      if (voters.has(vid)) return false;
      voters.add(vid);
      st.poll.options[opt].votes++;
      return true;
    },
  });

  const info = await srv.start();
  try {
    assert.ok(info.audienceCode && info.audienceUrl.includes('/watch?k=' + info.audienceCode));
    assert.ok(info.audienceQrSvg.includes('stroke:none'));

    const req = (method, p, body) => new Promise((resolve, reject) => {
      const r = http.request(`http://127.0.0.1:${info.port}${p}`, {
        method, headers: body ? { 'content-type': 'application/json' } : {},
      }, res => {
        let data = '';
        res.on('data', c => (data += c));
        res.on('end', () => resolve({ status: res.statusCode, body: data }));
      });
      r.on('error', reject);
      if (body) r.write(JSON.stringify(body));
      r.end();
    });

    assert.strictEqual((await req('GET', '/watch?k=bad')).status, 403);
    assert.strictEqual((await req('GET', `/watch?k=${info.audienceCode}`)).status, 200);

    // Slide 0 được phép xem và đã lọc sạch aside.notes
    const s1 = await req('GET', `/watch/deck/d1/slides/01-bia.html?k=${info.audienceCode}`);
    assert.strictEqual(s1.status, 200);
    assert.ok(!s1.body.includes('Chào hỏi và giới thiệu chủ đề chính'));

    // Slide 1 chưa chiếu tới (maxReached === 0) → 403; sau khi tới slide 1 → 200
    assert.strictEqual((await req('GET', `/watch/deck/d1/slides/02-noi-dung.html?k=${info.audienceCode}`)).status, 403);
    st.maxReached = 1;
    assert.strictEqual((await req('GET', `/watch/deck/d1/slides/02-noi-dung.html?k=${info.audienceCode}`)).status, 200);

    // Q&A khi mở vs khi diễn giả khoá
    const qaOk = await req('POST', `/watch/qa?k=${info.audienceCode}`, { author: 'An', text: 'Tuyệt vời!' });
    assert.strictEqual(qaOk.status, 200);
    assert.strictEqual(st.qaList.length, 1);
    st.qaOpen = false;
    const qaClosed = await req('POST', `/watch/qa?k=${info.audienceCode}`, { text: 'Hỏi tiếp' });
    assert.strictEqual(qaClosed.status, 403);

    // Reaction
    const reOk = await req('POST', `/watch/react?k=${info.audienceCode}`, { emoji: '👏' });
    assert.strictEqual(reOk.status, 200);
    assert.strictEqual(reacts[0].emoji, '👏');

    // Poll vote (1 phiếu / voterId)
    assert.strictEqual((await req('POST', `/watch/vote?k=${info.audienceCode}`, { option: 1, voterId: 'v1' })).status, 200);
    assert.strictEqual((await req('POST', `/watch/vote?k=${info.audienceCode}`, { option: 0, voterId: 'v1' })).status, 400);
    assert.strictEqual(st.poll.options[1].votes, 1);

    // Đổi URL public tunnel cập nhật cả 2 mã QR
    const pub = srv.setPublicBase('https://demo-live.trycloudflare.com');
    assert.ok(pub.url.startsWith('https://demo-live.trycloudflare.com/?t='));
    assert.ok(pub.audienceUrl.startsWith('https://demo-live.trycloudflare.com/watch?k='));
  } finally {
    await srv.stop();
  }
});
