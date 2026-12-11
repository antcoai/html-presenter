'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadDeck } = require('../src/lib/deck');
const { DeckEditor } = require('../src/lib/deckedit');
const { makeTools, Turn } = require('../src/ai/tools');
const { newDeckDir } = require('../src/ai/prompt');
const { Attachments } = require('../src/ai/attach');
const { startMcp } = require('../src/ai/mcp');
const { fromClaude, fromCodex } = require('../src/ai/run');

function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-ai-'));
  const dir = newDeckDir(tmp, 'Bộ thử');
  let deck = loadDeck(dir);
  const editor = new DeckEditor({ deck: () => deck, reload: () => { deck = loadDeck(dir); }, componentsFile: path.join(tmp, 'c.json') });
  const s = { turn: new Turn(dir), changed: [] };
  const attach = new Attachments(tmp);
  const tools = makeTools({ deck: () => deck, editor, attach, turn: () => s.turn, files: () => [], changed: a => s.changed.push(...a), shoot: async () => [], newDeck: async () => {} });
  const call = async (n, a) => (await tools.call(n, a)).map(c => c.text).join('\n');
  const snap = () => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).filter(f => !f.startsWith('.hp-backup') && fs.statSync(path.join(dir, f)).isFile()).map(f => [f, fs.readFileSync(path.join(dir, f)).toString('base64')]));
  return { tmp, dir, s, call, attach, snap, editor, deck: () => deck };
}
const page = (body, head = '') => `<!doctype html><html><head><link rel="stylesheet" href="../assets/deck.css"><script src="../assets/config.js"></script><script src="../assets/deck.js"></script>${head}</head><body><div id="fit"><section class="stage">${body}</section></div></body></html>`;

test('AI: làm nhiều việc rồi hoàn tác cả lượt → thư mục trở lại y nguyên', async () => {
  const x = setup(), before = x.snap();
  await x.call('set_deck_info', { title: 'Bài $& mới', org: 'Cty A' });
  await x.call('set_theme', { vars: { '--navy': '#102030' } });
  await x.call('add_slides', { after: 1, slides: [{ name: 'Thị trường', title: 'Thị trường', notes: 'Giá $1 "x"', html: page('<h2 class="h2">A</h2>') }, { name: 'b', title: 'B', html: page('B'), transition: 'zoom' }] });
  assert.equal(x.deck().title, 'Bài $& mới');
  assert.equal(x.deck().slides.length, 7);
  assert.equal(x.deck().slides[1].file, 'slides/02-thi-truong.html');
  assert.equal(x.deck().slides[1].notes, 'Giá $1 "x"');
  assert.equal(x.deck().slides[2].transition, 'zoom');
  await x.call('read_slide', { slide: 1 });
  await x.call('write_slide', { slide: 1, html: page('<h1>Bìa</h1>') });
  await x.call('delete_slides', { slides: [4, 6] });
  await x.call('move_slide', { from: 1, to: 3 });
  await x.call('set_slides_info', { items: [{ slide: 1, notes: 'n' }] });
  assert.equal(x.deck().slides.length, 5);
  x.s.turn.undo();
  assert.deepEqual(x.snap(), before);
});

test('AI: người dùng sửa xen giữa thì không đè', async () => {
  const x = setup();
  await assert.rejects(x.call('write_slide', { slide: 1, html: page('x') }), /read_slide/);
  await x.call('read_slide', { slide: 1 });
  const f = path.join(x.dir, x.deck().slides[0].file);
  fs.appendFileSync(f, '<!-- tay -->');
  await assert.rejects(x.call('write_slide', { slide: 1, html: page('x') }), /Người dùng vừa sửa/);
  await x.call('read_slide', { slide: 1 });
  await x.call('edit_slide', { slide: 1, edits: [{ old: '<!-- tay -->', new: '<!-- $& -->' }] });
  assert.match(fs.readFileSync(f, 'utf8'), /<!-- \$& -->/);
  fs.appendFileSync(f, 'sửa sau');
  assert.throws(() => x.s.turn.undo(), /sửa thêm/);
  assert.match(fs.readFileSync(f, 'utf8'), /sửa sau$/);
});

test('AI: chặn script, sự kiện, iframe, tài nguyên ngoài; một slide hỏng thì cả lô không ghi', async () => {
  const x = setup(), before = x.snap();
  for (const bad of ['<script>parent.hp</script>', '<img src=x onerror=alert(1)>', '<iframe src="/"></iframe>', '<img src="https://a.b/c.png">', '<div style="background:url(//a.b/c)">', '<a href="javascript:x">a</a>', '<svg><script>1</script></svg>', '<script src="https://a/assets/deck.js"></script>', '<template><script>1</script></template>'])
    await assert.rejects(x.call('add_slides', { after: 0, slides: [{ name: 'a', title: 'a', html: page('ok') }, { name: 'b', title: 'b', html: page(bad) }] }), /Không được thêm/, bad);
  await assert.rejects(x.call('add_slides', { after: 0, slides: [{ name: 'a', title: 'a', html: page('', '<style>@import "https://a/b.css"</style>') }] }), /Không được thêm/);
  await assert.rejects(x.call('set_theme', { vars: { '--navy': 'red;}body{x' } }), /không hợp lệ/);
  await assert.rejects(x.call('read_slide', { slide: 99 }), /Không có slide/);
  await assert.rejects(x.call('constructor', {}), /Không có công cụ/);
  await assert.rejects(x.call('read_attachment', { id: '../../etc' }), /Không có file/);
  assert.deepEqual(x.snap(), before);
});

test('AI: đổi bộ slide giữa chừng thì dừng', async () => {
  const x = setup(); x.s.turn = new Turn('/khac');
  await assert.rejects(x.call('get_deck', {}), /bộ slide khác/);
});

test('đính kèm: văn bản, ảnh vào bộ slide', async () => {
  const x = setup();
  const t = await x.attach.add('a.txt', Buffer.from('xin chào'));
  assert.match(await x.call('read_attachment', { id: t.id }), /xin chào/);
  const i = await x.attach.add('Ảnh 1.png', Buffer.from('png'));
  assert.match(await x.call('use_image', { id: i.id }), /\.\.\/assets\/img\/anh-1\.png/);
  await assert.rejects(x.attach.add('a.exe', Buffer.from('')), /Chưa đọc được/);
});

test('MCP: cần mã bí mật, chặn trang web, báo lỗi công cụ', async () => {
  const m = await startMcp({ tools: [{ name: 't', description: 'd', inputSchema: {} }], call: async n => { if (n !== 't') throw new Error('hỏng'); return [{ type: 'text', text: 'ok' }]; } });
  const rpc = (method, params, h = { authorization: 'Bearer ' + m.token }) => fetch(m.url, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  assert.equal((await rpc('ping', {}, {})).status, 401);
  assert.equal((await rpc('ping', {}, { authorization: 'Bearer ' + m.token, origin: 'http://evil' })).status, 401);
  assert.equal((await (await rpc('tools/list')).json()).result.tools[0].name, 't');
  assert.equal((await (await rpc('tools/call', { name: 't' })).json()).result.content[0].text, 'ok');
  assert.equal((await (await rpc('tools/call', { name: 'x' })).json()).result.isError, true);
  m.close();
});

test('đọc sự kiện Claude / Codex', () => {
  const c = fromClaude(new Map());
  assert.deepEqual(c({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'A' } } }), [{ type: 'text', text: 'A' }]);
  assert.deepEqual(c({ type: 'assistant', message: { content: [{ type: 'text', text: 'A' }, { type: 'tool_use', id: '1', name: 'mcp__slide__get_deck', input: {} }] } }), [{ type: 'text-end' }, { type: 'tool-start', id: '1', name: 'get_deck', input: {} }]);
  assert.equal(c({ type: 'result', is_error: true, result: 'hết lượt' })[1].message, 'hết lượt');
  assert.equal(fromCodex()({ type: 'item.completed', item: { id: 'a', type: 'mcp_tool_call', status: 'completed', result: { is_error: true, content: [{ type: 'text', text: 'e' }] } } })[0].ok, false);
});

test('Phong cách: mỗi bộ đủ phông tiếng Việt, đổi qua lại giữ nội dung và hoàn tác được', async () => {
  const skills = require('../src/ai/skills');
  const all = skills.list();
  assert.equal(all.length, 6);
  for (const s of all) {
    assert.ok(s.label && s.desc && s.use && s.transition && s.guide.length > 200, s.id);
    const f = new Map(skills.files(s.id)), css = f.get('deck.css'), fonts = f.get('fonts/fonts.css').toString();
    assert.equal(css.match(/^:root\{/gm).length, 1);
    assert.match(fonts, /\/\* vietnamese \*\//);
    for (const [, u] of fonts.matchAll(/url\(([^)]+)\)/g)) { assert.ok(!/^https?:/.test(u)); assert.ok(f.has('fonts/' + u), u); }
    assert.ok(fs.existsSync(path.join(__dirname, '../src/ui', `style-${s.id}.jpg`)));
    for (const [, v] of css.matchAll(/var\((--(?:head|card|dark|em|em-dark|font-h|font-t|hw|hls|hlh|cover|em-style))\)/g)) assert.ok(new RegExp(`${v}:`).test(css), s.id + ' thiếu ' + v);
  }
  const x = setup(), before = x.snap(), slide1 = fs.readFileSync(path.join(x.dir, 'slides/01-bia.html'), 'utf8');
  assert.match(await x.call('get_standard', {}), /Phong cách đang dùng: Hiện đại[\s\S]*l-lotrinh/);
  assert.match(await x.call('set_style', { style: 'tap-chi' }), /Tạp chí/);
  assert.equal(skills.of(x.dir).id, 'tap-chi');
  assert.equal(fs.readFileSync(path.join(x.dir, 'slides/01-bia.html'), 'utf8'), slide1);
  await x.call('add_slides', { after: 1, slides: [{ name: 'a', title: 'A', html: page('A') }] });
  x.s.turn.undo();
  assert.deepEqual(x.snap(), before);
  await assert.rejects(x.call('set_style', { style: '../x' }));
});

test('Phong cách: slide mẫu đạt kiểm nội dung của app', () => {
  const { checkSlide } = require('../src/ai/guard');
  const x = setup();
  for (const [n, h] of require('../src/ai/skills').slides()) assert.doesNotThrow(() => checkSlide(h, '', { root: x.dir, rel: 'slides/a.html' }), n);
});
