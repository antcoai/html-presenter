'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadDeck } = require('../src/lib/deck');
const { DeckEditor } = require('../src/lib/deckedit');
const { index } = require('../src/lib/htmledit');
const SH = require('../src/lib/shared');

/** Bộ slide chuẩn (config.js) có header giống nhau ở slide 2, 3, 4. */
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-sh-'));
  fs.cpSync(path.join(__dirname, '..', 'src', 'ai', 'chuan', 'template'), dir, { recursive: true });
  const HEAD = '<div class="logo" style="position:absolute;right:140px;top:60px">Công ty <b>ABC</b></div>';
  for (const f of ['02-noi-dung.html', '03-ba-y-chinh.html', '04-so-lieu.html']) {
    const p = path.join(dir, 'slides', f);
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/(<section class="stage[^>]*>)/, `$1\n  ${HEAD}`));
  }
  let deck = loadDeck(dir);
  const ed = new DeckEditor({ deck: () => deck, reload: () => { deck = loadDeck(dir); }, componentsFile: path.join(dir, '..', path.basename(dir) + '-comp.json') });
  const read = f => fs.readFileSync(path.join(dir, 'slides', f), 'utf8');
  const idOf = (html, pred) => index(html).list.findIndex(pred);
  const cls = c => el => (el.attrs.find(a => a.name === 'class') || {}).value === c;
  return { dir, ed, deck: () => deck, read, idOf, cls };
}
const F = n => 'slides/' + n;

test('gợi ý + liên kết các khối giống hệt nhau', () => {
  const { ed, read } = setup();
  const sug = ed.shared(F('02-noi-dung.html'), 'suggest').list;
  const logo = sug.find(g => g.label.includes('Công ty'));
  assert.ok(logo, 'phải gợi ý khối logo');
  assert.strictEqual(logo.files.length, 3);
  const r = ed.shared(F('02-noi-dung.html'), 'link', { sig: logo.sig, key: 'Đầu trang' });
  assert.strictEqual(r.key, 'dau-trang');
  for (const f of ['02-noi-dung.html', '03-ba-y-chinh.html', '04-so-lieu.html']) assert.match(read(f), /data-shared="dau-trang"/);
  assert.doesNotMatch(read('01-bia.html'), /data-shared/);
  assert.ok(!ed.shared(F('02-noi-dung.html'), 'suggest').list.some(g => g.label.includes('Công ty')));
});

test('sửa chữ/style trong khối chung → đổi ở mọi slide; hoàn tác cả nhóm', () => {
  const { ed, read, idOf, cls } = setup();
  const sig = ed.shared(F('02-noi-dung.html'), 'suggest').list.find(g => g.label.includes('Công ty')).sig;
  ed.shared(F('02-noi-dung.html'), 'link', { sig, key: 'dau-trang' });
  const h3 = read('03-ba-y-chinh.html');
  const id = idOf(h3, cls('logo'));
  const r = ed.ops(F('03-ba-y-chinh.html'), [{ op: 'text', id, html: 'Tập đoàn <b>XYZ</b>' }, { op: 'style', id, set: { color: 'red' } }]);
  assert.deepStrictEqual(r.also.sort(), [F('02-noi-dung.html'), F('04-so-lieu.html')]);
  for (const f of ['02-noi-dung.html', '03-ba-y-chinh.html', '04-so-lieu.html']) {
    assert.match(read(f), /Tập đoàn <b>XYZ<\/b>/);
    assert.match(read(f), /color: ?red/);
  }
  // hoàn tác từ một slide bất kỳ → cả nhóm về như cũ
  const u = ed.undo(F('03-ba-y-chinh.html'));
  assert.strictEqual(u.also.length, 2);
  for (const f of ['02-noi-dung.html', '03-ba-y-chinh.html', '04-so-lieu.html']) assert.match(read(f), /Công ty <b>ABC<\/b>/);
  const rd = ed.redo(F('03-ba-y-chinh.html'));
  assert.strictEqual(rd.also.length, 2);
  assert.match(read('04-so-lieu.html'), /Tập đoàn/);
});

test('bản đã bị sửa riêng thì không bị đè; gỡ liên kết ở một slide', () => {
  const { ed, read, idOf, cls } = setup();
  const sig = ed.shared(F('02-noi-dung.html'), 'suggest').list.find(g => g.label.includes('Công ty')).sig;
  ed.shared(F('02-noi-dung.html'), 'link', { sig, key: 'dau-trang' });
  // slide 4 bị sửa ngoài trình sửa
  const p4 = path.join(path.dirname(ed.abs(F('04-so-lieu.html'))), '04-so-lieu.html');
  fs.writeFileSync(p4, read('04-so-lieu.html').replace('Công ty', 'Chi nhánh'));
  // slide 3 gỡ liên kết
  const h3 = read('03-ba-y-chinh.html');
  ed.ops(F('03-ba-y-chinh.html'), [{ op: 'attr', id: idOf(h3, cls('logo')), name: 'data-shared', value: null }]);
  const h2 = read('02-noi-dung.html');
  const r = ed.ops(F('02-noi-dung.html'), [{ op: 'style', id: idOf(h2, cls('logo')), set: { top: '40px' } }]);
  assert.deepStrictEqual(r.also, []);
  assert.deepStrictEqual(r.skipped, [F('04-so-lieu.html')]);
  assert.doesNotMatch(read('03-ba-y-chinh.html'), /top: ?40px/);
  assert.doesNotMatch(read('04-so-lieu.html'), /top: ?40px/);
  const info = ed.shared(F('02-noi-dung.html'), 'info', { key: 'dau-trang' }).slides;
  assert.deepStrictEqual(info.map(s => s.state), ['none', 'same', 'none', 'diff', 'none']);
});

test('dùng chung một khối mới: chép sang slide khác kèm CSS riêng, đồng bộ lại bản khác, xoá khỏi mọi slide', () => {
  const { ed, read, idOf, cls } = setup();
  const h1 = read('01-bia.html');
  const kick = idOf(h1, el => (el.attrs.find(a => a.name === 'class') || {}).value === 'kicker');
  const st = idOf(h1, el => /\bstage\b/.test((el.attrs.find(a => a.name === 'class') || {}).value || ''));
  // khối lồng bên trong → từ chối
  const L = index(h1).list, inner = L.findIndex((el, i) => i > st && el.parentNode !== L[st]);
  assert.ok(inner > 0);
  assert.throws(() => ed.shared(F('01-bia.html'), 'share', { id: inner }), /trực tiếp/);
  const target = kick >= 0 ? kick : st + 1;
  const r = ed.shared(F('01-bia.html'), 'share', { id: target, key: 'chan-trang', css: '.x{color:red}' });
  assert.strictEqual(r.key, 'chan-trang');
  assert.strictEqual(r.also.length, 4);
  for (const f of ['01-bia.html', '02-noi-dung.html', '05-cam-on.html']) {
    const b = SH.blocks(read(f)).get('chan-trang');
    assert.ok(b, f);
    assert.match(b.text, /<style data-shared-css>\.x\{color:red\}<\/style>/);
  }
  // dùng chung lần nữa (đã có khoá) → ghi đè bản khác về giống bản này, không chèn CSS lần hai
  const p5 = ed.abs(F('05-cam-on.html'));
  fs.writeFileSync(p5, read('05-cam-on.html').replace('.x{color:red}', '.x{color:blue}'));
  const again = ed.shared(F('01-bia.html'), 'share', { id: target });
  assert.deepStrictEqual(again.also, [F('05-cam-on.html')]);
  assert.strictEqual((read('01-bia.html').match(/data-shared-css/g) || []).length, 1);
  assert.match(read('05-cam-on.html'), /color:red/);
  // nhân bản khối chung → bản sao là khối riêng
  const h1b = read('01-bia.html');
  ed.ops(F('01-bia.html'), [{ op: 'duplicate', id: SH.blocks(h1b).get('chan-trang').id }]);
  assert.strictEqual((read('01-bia.html').match(/data-shared=/g) || []).length, 1);
  // xoá khỏi mọi slide
  const rm = ed.shared(F('01-bia.html'), 'removeAll', { key: 'chan-trang' });
  assert.strictEqual(rm.also.length, 4);
  for (const f of ['01-bia.html', '03-ba-y-chinh.html']) assert.doesNotMatch(read(f), /data-shared="chan-trang"/);
  void cls;
});

test('sửa cả file (trợ lý AI dùng op source) cũng đồng bộ khối chung', () => {
  const { ed, read } = setup();
  const sig = ed.shared(F('02-noi-dung.html'), 'suggest').list.find(g => g.label.includes('Công ty')).sig;
  ed.shared(F('02-noi-dung.html'), 'link', { sig, key: 'dau-trang' });
  const r = ed.ops(F('04-so-lieu.html'), [{ op: 'source', html: read('04-so-lieu.html').replace('Công ty <b>ABC</b>', 'Công ty <b>ABC</b> · 2026') }]);
  assert.strictEqual(r.also.length, 2);
  assert.match(read('02-noi-dung.html'), /ABC<\/b> · 2026/);
});

test('setDeck ghi DECK trong config.js', () => {
  const { ed, deck, dir } = setup();
  ed.setDeck('title', 'Báo cáo quý IV');
  assert.strictEqual(deck().title, 'Báo cáo quý IV');
  ed.setDeck('footer', 'Bảo mật');
  assert.match(fs.readFileSync(path.join(dir, 'assets', 'config.js'), 'utf8'), /footer: "Bảo mật"/);
  assert.throws(() => ed.setDeck('bad key', 'x'), /không hợp lệ/);
});
