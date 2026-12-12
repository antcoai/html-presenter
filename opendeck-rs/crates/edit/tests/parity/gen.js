// Sinh kỳ vọng parity từ bản JS (parse5) cho crate edit:
//   SRC=<thư mục src của bản Electron, đã npm install> node gen.js <thư mục này>
const fs = require('fs'), path = require('path');
const SRC = process.env.SRC || path.resolve(__dirname, '../../../../../src');
const H = require(SRC + '/lib/htmledit.js');
const SH = require(SRC + '/lib/shared.js');
const { EDIT_HEAD } = require(SRC + '/lib/deckedit.js');
const dir = process.argv[2];
const out = {};
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.html')).sort()) {
  const html = fs.readFileSync(path.join(dir, f), 'utf8');
  const a = H.annotate(html, EDIT_HEAD);
  const { list } = H.index(html);
  const ops = [];
  const mk = id => [
    { op: 'style', id, set: { color: 'red', '--d': null, width: 12 } },
    { op: 'attr', id, name: 'data-x', value: 'a"b<&' },
    { op: 'attr', id, name: 'class', value: null },
    { op: 'class', id, add: ['k'], remove: ['stage'] },
    { op: 'remove', id },
    { op: 'duplicate', id },
    { op: 'insert', id, html: '  <p class="t24">Mới</p>\n' },
    { op: 'text', id, html: 'Mới <hp-icon></hp-icon><b>x</b><HP-ICON a=1> </hp-icon>' },
  ];
  list.forEach((el, id) => {
    for (const op of mk(id)) {
      let r;
      try { const x = H.applyOp(html, op); r = [H.hash(x.html), x.selectId ?? null]; } catch (e) { r = ['ERR', null]; }
      ops.push(r);
    }
  });
  const blocks = [...SH.blocks(html)].map(([k, b]) => [k, b.id, b.sig]);
  const kids = SH.stageChildren(html).map(c => [c.sig, SH.label(c.el)]);
  out[f] = { annot: H.hash(a), len: a.length, n: list.length, ops, blocks, kids };
  if (process.env.DUMP === f) fs.writeFileSync(path.join(require('os').tmpdir(), 'js-annot.html'), a);
}
fs.writeFileSync(path.join(dir, 'expect.json'), JSON.stringify(out));
console.log(Object.keys(out).length, 'files');
