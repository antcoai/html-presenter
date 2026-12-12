'use strict';
const test = require('node:test'), assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { Gamma } = require('../src/gamma');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hp-gamma-'));
const res = (status, body) => ({ ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), arrayBuffer: async () => Buffer.from(body) });

function fake({ fail } = {}) {
  const calls = []; let polls = 0;
  const fetch = async (url, o = {}) => {
    calls.push({ url, o });
    if (url.endsWith('/me')) return o.headers['X-API-KEY'] === 'good-key-123' ? res(200, { id: 'u' }) : res(401, { message: 'bad' });
    if (url.endsWith('/generations') && o.method === 'POST') return res(200, { generationId: 'g1' });
    if (url.includes('/generations/g1')) return res(200, ++polls < 2 ? { status: 'pending' } : fail ? { status: 'failed', error: { message: 'hết ý' } } : { status: 'completed', gammaUrl: 'https://gamma.app/docs/x', exportUrl: 'https://cdn/x.pptx', credits: { deducted: 40, remaining: 360 } });
    if (url === 'https://cdn/x.pptx') return res(200, 'PK-pptx');
    return res(404, {});
  };
  return { fetch, calls };
}
const until = async (f, ms = 2000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('hết giờ'); await new Promise(r => setTimeout(r, 10)); } };

test('khoá: kiểm tra dạng, lưu quyền 600, khoá sai bị báo', async () => {
  const d = tmp(), { fetch } = fake(), g = new Gamma({ dataDir: d, outDir: d, fetch });
  assert.throws(() => g.setKey('a b'), /không đúng dạng/);
  g.setKey('wrong-key-123'); await assert.rejects(g.me(), e => e.code === 'NO_KEY');
  g.setKey('good-key-123'); await g.me();
  assert.equal(fs.statSync(path.join(d, 'gamma.key')).mode & 0o777, 0o600);
  g.setKey(''); assert.equal(g.key(), '');
});

test('tạo: gửi đúng tham số tiếng Việt 16:9, chờ xong, tải file, chỉ mở được thứ app tạo', async () => {
  const d = tmp(), { fetch, calls } = fake(), g = new Gamma({ dataDir: d, outDir: path.join(d, 'out'), fetch, poll: 5 });
  g.setKey('good-key-123');
  const ups = []; const j = await g.generate({ text: 'Giới thiệu sản phẩm A\nchi tiết', numCards: 8, images: 'noImages' }, v => ups.push(v));
  const body = JSON.parse(calls.find(c => c.o.method === 'POST').o.body);
  assert.equal(body.textOptions.language, 'vi'); assert.equal(body.cardOptions.dimensions, '16x9'); assert.equal(body.numCards, 8); assert.equal(body.exportAs, 'pptx'); assert.equal(body.imageOptions.source, 'noImages');
  assert.equal(j.status, 'pending');
  await until(() => ups.some(u => u.status === 'done'));
  const done = ups.find(u => u.status === 'done');
  assert.equal(done.gammaUrl, 'https://gamma.app/docs/x'); assert.equal(fs.readFileSync(done.file, 'utf8'), 'PK-pptx');
  assert.equal(done.name, 'Giới thiệu sản phẩm A.pptx'); assert.equal(done.credits.remaining, 360);
  assert.ok(g.owns(done.file) && g.owns(done.gammaUrl) && !g.owns('/etc/passwd') && !g.owns('https://evil.example'));
});

test('Gamma báo hỏng thì hiện lý do; chưa có khoá thì báo NO_KEY', async () => {
  const d = tmp(), { fetch } = fake({ fail: true }), g = new Gamma({ dataDir: d, outDir: d, fetch, poll: 5 });
  await assert.rejects(g.generate({ text: 'bài thử nghiệm' }), e => e.code === 'NO_KEY');
  g.setKey('good-key-123');
  const ups = []; await g.generate({ text: 'bài thử nghiệm' }, v => ups.push(v));
  await until(() => ups.some(u => u.status === 'failed'));
  assert.match(ups.find(u => u.status === 'failed').error, /hết ý/);
  await assert.rejects(g.generate({ text: 'a' }), /mô tả/);
});
