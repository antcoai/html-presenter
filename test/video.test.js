const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { chunks, sentences } = require('../src/video/blaze');
const { plan, vtt, subLines } = require('../src/video/plan');
const { readConfig } = require('../src/lib/configjs');
const { Auth } = require('../web/auth');
const { VideoService } = require('../src/video/service');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hp-t-'));

test('tách câu không cắt giữa số', () => {
  assert.deepEqual(sentences('Doanh thu 1.500 tỷ, tăng 3.5 lần. Tốt!\nHết'), ['Doanh thu 1.500 tỷ, tăng 3.5 lần.', 'Tốt!', 'Hết']);
  assert.deepEqual(sentences(' \n - … '), []);
});
test('đoạn gửi đi không quá dài và không mất chữ', () => {
  const t = 'từ '.repeat(1000).trim() + '. Câu hai.';
  const c = chunks(t, 200);
  assert.ok(c.every(x => x.length <= 200));
  assert.equal(c.join(' '), t);
});
test('kế hoạch: slide nối liền, phụ đề nằm trong slide', () => {
  const pl = plan([{ text: 'Một câu. Hai câu.', audio: 5 }, { text: '', audio: 0 }, { text: 'Ba.', audio: 1 }]);
  assert.equal(pl[0].cues.length, 2);
  for (let i = 1; i < pl.length; i++) assert.ok(Math.abs(pl[i].start - pl[i - 1].start - pl[i - 1].dur) < 1e-9);
  assert.ok(pl.every(p => Number.isInteger(p.frames) && p.cues.every(c => c.to <= p.dur)));
  assert.match(vtt(pl), /^WEBVTT\n\n00:00:00\.600 --> /);
  assert.ok(subLines('a b, '.repeat(100)).every(l => l.length <= 84));
});
test('config.js: đọc dữ liệu, không chạy mã', () => {
  const c = readConfig(`// x\nwindow.DECK = { title: 'A\\'b', 'org': "\\u00e1", n: -1.5, };\nwindow.SLIDES = [\n  { file: "1.html", notes: 'a' + "b" }, // c\n];`);
  assert.deepEqual(c, { DECK: { title: "A'b", org: 'á', n: -1.5 }, SLIDES: [{ file: '1.html', notes: 'ab' }] });
  for (const bad of ['window.SLIDES = [process.exit()]', 'window.SLIDES = (()=>[])()', 'window.SLIDES = [{file: `${1}`}]', 'window.SLIDES = [{file: a.b}]']) assert.throws(() => readConfig(bad));
  assert.equal(({}).x, undefined);
});
test('đăng nhập: tài khoản, phiên, khoá khi sai nhiều', async () => {
  const d = tmp(); let now = 1e12; const a = new Auth(d, () => now);
  await assert.rejects(a.register({ username: 'abc', password: 'matkhau12' }));
  const two = await Promise.allSettled([a.setup({ username: 'Chu', password: 'matkhau12' }), a.setup({ username: 'ke.gian', password: 'matkhau12' })]);
  assert.equal(two.filter(x => x.status === 'fulfilled').length, 1);
  const ad = a.list()[0]; assert.ok(ad.admin);
  const u = await a.add({ username: 'lan', name: 'Lan', password: 'matkhau99' });
  assert.ok(!u.admin);
  await assert.rejects(a.add({ username: 'LAN', password: 'matkhau99' }));
  await assert.rejects(a.add({ username: 'ngan', password: 'ngan' }));
  const t = a.open((await a.login('Lan', 'matkhau99')).id);
  assert.equal(a.who(t).username, 'lan'); assert.equal(new Auth(d, () => now).who(t).username, 'lan');
  assert.equal(a.who('x'), null); assert.equal(a.who('__proto__'), null);
  assert.ok(!fs.readFileSync(path.join(d, 'sessions.json'), 'utf8').includes(t));
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(d, 'users.json')).mode & 0o777, 0o600);
  for (let i = 0; i < 8; i++) await assert.rejects(a.login('lan', 'sai', '1.1.1.1'));
  await assert.rejects(a.login('lan', 'matkhau99', '1.1.1.1'), /quá nhiều/);
  await a.login('lan', 'matkhau99', '2.2.2.2');
  now += 31 * 86400e3; assert.equal(a.who(t), null);
  const t2 = a.open(u.id); await a.setPassword(u.id, 'matkhaumoi'); assert.equal(a.who(t2), null);
  assert.throws(() => a.remove(ad.id)); a.remove(u.id); assert.equal(a.list().length, 1);
});
test('thư viện video: chặn mã lạ, video dở dang thành lỗi', async () => {
  const d = tmp(), id = 'abcdefabcdef'; fs.mkdirSync(path.join(d, id));
  fs.writeFileSync(path.join(d, id, 'meta.json'), JSON.stringify({ id, title: 'x', status: 'run', slides: [], createdAt: 1 }));
  fs.writeFileSync(path.join(d, 'quan-trong'), '1');
  const v = new VideoService({ dir: d, deck: () => null, send() {}, blaze: {} });
  assert.equal(v.list()[0].status, 'error');
  assert.equal(v.file(id, '../../quan-trong'), null); assert.equal(v.file('..', 'video.mp4'), null);
  await assert.rejects(v.api('remove', ['../' + path.basename(d)]));
  await v.api('rename', [id, 'Tên mới']); assert.equal(v.list()[0].title, 'Tên mới');
  await v.api('remove', [id]); assert.equal(v.list().length, 0); assert.ok(fs.existsSync(path.join(d, 'quan-trong')));
});
