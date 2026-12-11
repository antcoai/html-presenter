'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadDeck } = require('../src/lib/deck');
const { DeckEditor } = require('../src/lib/deckedit');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-ed-'));
  fs.cpSync(path.join(__dirname, '..', 'examples', 'starter'), dir, { recursive: true });
  let deck = loadDeck(dir);
  const ed = new DeckEditor({ deck: () => deck, reload: () => { deck = loadDeck(dir); }, componentsFile: path.join(dir, '..', path.basename(dir) + '-comp.json') });
  return { dir, ed, deck: () => deck };
}

test('deck.json: nhân bản, chuyển, đặt tiêu đề/hiệu ứng, xoá, thêm', () => {
  const { dir, ed, deck } = setup();
  const n = deck().slides.length;
  ed.slides('duplicate', { i: 0 });
  assert.strictEqual(deck().slides.length, n + 1);
  ed.slides('move', { from: 1, to: n });
  ed.slides('meta', { i: 0, title: 'Mở đầu', transition: 'slide', notes: 'Chào mọi người' });
  assert.strictEqual(deck().slides[0].title, 'Mở đầu');
  assert.strictEqual(deck().slides[0].transition, 'slide');
  assert.strictEqual(deck().slides[0].notes, 'Chào mọi người');
  const j = JSON.parse(fs.readFileSync(path.join(dir, 'deck.json'), 'utf8'));
  assert.strictEqual(j.slides.length, n + 1);
  const gone = deck().slides[n].file;
  ed.slides('delete', { i: n });
  assert.strictEqual(deck().slides.length, n);
  assert.ok(!fs.existsSync(path.join(dir, gone)));
  const r = ed.slides('add', { after: 0 });
  assert.strictEqual(r.select, 1);
  assert.strictEqual(deck().slides.length, n + 1);
});

test('ops + undo/redo trên file slide', () => {
  const { dir, ed, deck } = setup();
  const f = deck().slides[0].file, abs = path.join(dir, f);
  const orig = fs.readFileSync(abs, 'utf8');
  const html = ed.annotated(f);
  const id = Number(/<h1[^>]*data-hp="(\d+)"/.exec(html)?.[1] ?? /data-hp="(\d+)"[^>]*>[^<]*\w/.exec(html)[1]);
  const r = ed.ops(f, [{ op: 'style', id, set: { color: 'red' } }]);
  assert.ok(r.changed);
  assert.notStrictEqual(fs.readFileSync(abs, 'utf8'), orig);
  assert.deepStrictEqual(ed.canUndo(f), { undo: 1, redo: 0 });
  ed.undo(f);
  assert.strictEqual(fs.readFileSync(abs, 'utf8'), orig);
  ed.redo(f);
  assert.match(fs.readFileSync(abs, 'utf8'), /color:\s*red/);
});

test('file bị sửa ở nơi khác: từ chối thao tác cũ và hoàn tác', () => {
  const { hash } = require('../src/lib/htmledit');
  const { dir, ed, deck } = setup();
  const f = deck().slides[0].file, abs = path.join(dir, f);
  const v0 = hash(fs.readFileSync(abs, 'utf8'));
  const id = Number(/data-hp="(\d+)"/.exec(ed.annotated(f).split('<body')[1])[1]);
  const r = ed.ops(f, [{ op: 'style', id, set: { color: 'red' } }], v0);
  assert.ok(r.changed && r.v !== v0 && r.src[id]);
  assert.throws(() => ed.ops(f, [{ op: 'style', id, set: { color: 'blue' } }], v0), e => e.code === 'STALE');
  fs.appendFileSync(abs, '\n<!-- sửa ngoài -->\n');
  assert.throws(() => ed.undo(f), /nơi khác/);
  assert.match(fs.readFileSync(abs, 'utf8'), /sửa ngoài/);
});
