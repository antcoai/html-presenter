'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadDeck, safeResolve, extractNotes, extractTitle, DeckError } = require('../src/lib/deck');
const { pickDisplays } = require('../src/lib/displays');
const { keyAction } = require('../src/lib/keys');

function tmp(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-'));
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
    fs.writeFileSync(path.join(d, f), c);
  }
  return d;
}

test('deck.json: đọc slide, tiêu đề, ghi chú', () => {
  const d = tmp({
    'deck.json': JSON.stringify({ title: 'Demo', slides: [
      { file: 'a.html', title: 'Mở đầu', notes: 'Chào' },
      'b.html',
    ] }),
    'a.html': '<title>x</title>',
    'b.html': '<title>02 · Thứ hai — Demo</title><aside class="notes">Nói <b>ý</b> chính<br>dòng 2</aside>',
  });
  const deck = loadDeck(d);
  assert.equal(deck.title, 'Demo');
  assert.deepEqual(deck.size, [1920, 1080]);
  assert.equal(deck.slides[0].notes, 'Chào');
  assert.equal(deck.slides[1].title, 'Thứ hai');
  assert.equal(deck.slides[1].notes, 'Nói ý chính\ndòng 2');
});

test('fallback assets/config.js kiểu Chợ số', () => {
  const d = tmp({
    'assets/config.js': 'window.DECK={title:"Chợ số"};window.SLIDES=[{file:"01.html",title:"Bìa"}];',
    'slides/01.html': '<title>t</title>',
  });
  const deck = loadDeck(d);
  assert.equal(deck.title, 'Chợ số');
  assert.equal(deck.slides[0].file, 'slides/01.html');
  assert.equal(deck.source, 'assets/config.js');
});

test('zip bọc thêm một thư mục vẫn tìm thấy gốc', () => {
  const d = tmp({ 'goi/deck.json': '{"slides":["s.html"]}', 'goi/s.html': '' });
  assert.equal(loadDeck(d).root, path.join(d, 'goi'));
});

test('báo lỗi dễ hiểu', () => {
  assert.throws(() => loadDeck(tmp({ 'x.txt': '' })), /deck.json/);
  assert.throws(() => loadDeck(tmp({ 'deck.json': '{"slides":["../ngoai.html"]}' })), /ngoài gói/);
  assert.throws(() => loadDeck(tmp({ 'deck.json': '{"slides":["khong-co.html"]}' })), DeckError);
});

test('safeResolve chặn thoát thư mục', () => {
  assert.equal(safeResolve('/a/b', '../c'), null);
  assert.equal(safeResolve('/a/b', '%2e%2e/c'), null);
  assert.equal(safeResolve('/a/b', 'x/y.html?v=1'), path.resolve('/a/b', 'x', 'y.html'));
});

test('extractNotes / extractTitle', () => {
  assert.equal(extractNotes('<aside class="foo notes">A &amp; B</aside>'), 'A & B');
  assert.equal(extractNotes('<aside>không</aside>'), '');
  assert.equal(extractTitle('<title>Bìa</title>'), 'Bìa');
});

test('pickDisplays', () => {
  const L = { id: 1 }, P = { id: 2 }, Q = { id: 3 };
  assert.deepEqual(pickDisplays([L], 1), { single: true, audience: L, presenter: L });
  assert.deepEqual(pickDisplays([L, P], 1), { single: false, audience: P, presenter: L });
  assert.deepEqual(pickDisplays([L, P, Q], 1, 3), { single: false, audience: Q, presenter: L });
  assert.deepEqual(pickDisplays([L, P], 1, 99), { single: false, audience: P, presenter: L });
  assert.deepEqual(pickDisplays([L, P], 1, null, true), { single: false, audience: L, presenter: P });
  assert.deepEqual(pickDisplays([L, P], 1, 1), { single: false, audience: L, presenter: P });
});

test('keyAction', () => {
  const k = key => keyAction({ type: 'keyDown', key });
  assert.equal(k('PageDown').type, 'next');
  assert.equal(k('PageUp').type, 'prev');
  assert.equal(k('b').type, 'black');
  assert.deepEqual(k('7'), { type: 'digit', value: 7 });
  assert.equal(keyAction({ type: 'keyDown', key: 'q', meta: true }), null);
  assert.equal(keyAction({ type: 'keyUp', key: 'ArrowRight' }), null);
});

test('gói Chợ số thật (nếu có trên máy)', { skip: !fs.existsSync(path.join(__dirname, '../../cho-so/cho-so-mong-cai')) }, () => {
  const deck = loadDeck(path.join(__dirname, '../../cho-so/cho-so-mong-cai'));
  assert.equal(deck.slides.length, 25);
  assert.equal(deck.title, 'Chợ số Móng Cái');
});
