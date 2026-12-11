'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { annotate, applyOp, outerOf, mergeStyle } = require('../src/lib/htmledit');

const SRC = `<!doctype html>
<html lang="vi">
<head>
<title>t</title>
<style>.x{color:red}</style>
</head>
<body>
<div id="fit"><section class="stage dark">
  <div class="kicker" data-a="fade">I. Phần</div>
  <h2 class='h2' data-a="up" style="--d:1">Tiêu đề <em>nhấn</em></h2>
  <span class="pill"><i data-i="msg"></i>Trao đổi</span>
  <img src="../a.png" alt="">
</section></div>
</body>
</html>
`;
// id: 0 #fit, 1 section, 2 kicker, 3 h2, 4 em, 5 pill, 6 i, 7 img

test('annotate đánh số theo thứ tự, không đụng phần khác', () => {
  const a = annotate(SRC, '<style data-hpedit></style>');
  assert.match(a, /<div data-hp="0" id="fit">/);
  assert.match(a, /<h2 data-hp="3" class='h2'/);
  assert.match(a, /<img data-hp="7" src=/);
  assert.match(a, /<style data-hpedit><\/style><script type="application\/json" id="hp-src">[^<]*<\/script><\/head>/);
  assert.equal(a.replace(/ data-hp="\d+"/g, '').replace('<style data-hpedit></style>', '').replace(/<script type="application\/json" id="hp-src">[^<]*<\/script>/, ''), SRC);
});

test('text: thay nội dung, giữ icon', () => {
  let r = applyOp(SRC, { op: 'text', id: 3, html: 'Mới <em>đẹp</em>' });
  assert.match(r.html, /<h2 class='h2' data-a="up" style="--d:1">Mới <em>đẹp<\/em><\/h2>/);
  r = applyOp(SRC, { op: 'text', id: 5, html: '<hp-icon></hp-icon>Góp ý' });
  assert.match(r.html, /<span class="pill"><i data-i="msg"><\/i>Góp ý<\/span>/);
});

test('style / attr / class giữ nguyên phần còn lại', () => {
  let r = applyOp(SRC, { op: 'style', id: 3, set: { translate: '10px 20px', '--d': null } });
  assert.match(r.html, /style="translate:10px 20px"/);
  r = applyOp(SRC, { op: 'style', id: 2, set: { 'font-size': '30px' } });
  assert.match(r.html, /<div class="kicker" style="font-size:30px" data-a="fade">|<div style="font-size:30px" class="kicker" data-a="fade">/);
  r = applyOp(SRC, { op: 'attr', id: 2, name: 'data-a', value: 'zoom' });
  assert.match(r.html, /<div class="kicker" data-a="zoom">/);
  r = applyOp(SRC, { op: 'attr', id: 2, name: 'data-a', value: null });
  assert.match(r.html, /<div class="kicker">I\. Phần/);
  r = applyOp(SRC, { op: 'class', id: 1, remove: ['dark'] });
  assert.match(r.html, /<section class="stage">/);
  const lines = r.html.split('\n'); assert.equal(lines.length, SRC.split('\n').length);
});

test('remove / duplicate / insert trả đúng id mới', () => {
  let r = applyOp(SRC, { op: 'remove', id: 5 });
  assert.ok(!r.html.includes('pill'));
  assert.ok(!/\n\n/.test(r.html.split('<body>')[1]));
  r = applyOp(SRC, { op: 'duplicate', id: 2 });
  assert.equal((r.html.match(/kicker/g) || []).length, 2);
  assert.equal(r.selectId, 3);
  assert.match(outerOf(r.html, r.selectId), /^<div class="kicker"/);
  r = applyOp(SRC, { op: 'insert', id: 1, html: '<p class="t24">Mới</p>' });
  assert.match(r.html, /<img src="\.\.\/a\.png" alt="">\n  <p class="t24">Mới<\/p>\n<\/section>/);
  assert.equal(outerOf(r.html, r.selectId), '<p class="t24">Mới</p>');
});

test('mergeStyle xử lý url() có dấu ;', () => {
  assert.equal(mergeStyle('background:url("a;b.png");--w:5%', { '--w': '9%' }), 'background:url("a;b.png");--w:9%');
});

test('chữ do script tạo khi chạy: không lưu đè (expect lệch)', () => {
  const { annotate: an, applyOp: ap, hash } = require('../src/lib/htmledit');
  const src = '<html><head></head><body><p class="intro"><span id="cIntro"></span><span class="caret"></span></p><h2>Xin  chào <i data-i="x"></i></h2></body></html>';
  const m = JSON.parse(/id="hp-src">([^<]*)</.exec(an(src))[1]);
  assert.strictEqual(m.e[0][0], hash(''));               // đoạn đánh máy: nguồn rỗng
  assert.strictEqual(m.e[3][0], hash('Xin chào'));       // gom khoảng trắng, bỏ icon
  assert.throws(() => ap(src, { op: 'text', id: 0, html: '<span id="cIntro">Chợ kinh doanh</span>', expect: hash('Chợ kinh doanh') }), /script/);
  assert.ok(ap(src, { op: 'text', id: 3, html: 'Chào <hp-icon></hp-icon>', expect: hash('Xin chào') }).html.includes('Chào <i data-i="x"></i>'));
});
