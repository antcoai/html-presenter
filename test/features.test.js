'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { buildPdfFromJpegs } = require('../src/lib/pdfexport');
const { qrMatrix, qrSvg } = require('../src/lib/qrcode');
const { RemoteServer } = require('../src/lib/remote');
const { keyAction } = require('../src/lib/keys');

test('buildPdfFromJpegs tạo PDF 1.4 hợp lệ từ nhiều trang JPEG', () => {
  const fakeJpeg1 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const fakeJpeg2 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x11, 0xff, 0xd9]);
  const pdf = buildPdfFromJpegs([
    { width: 1920, height: 1080, jpeg: fakeJpeg1 },
    { width: 1280, height: 720, jpeg: fakeJpeg2 },
  ]);
  const str = pdf.toString('latin1');
  assert.ok(str.startsWith('%PDF-1.4\n'));
  assert.ok(str.includes('/Count 2'));
  assert.ok(str.includes('/MediaBox [0 0 1440 810]'));
  assert.ok(str.includes('/MediaBox [0 0 960 540]'));
  assert.ok(str.includes('/Filter /DCTDecode'));
  assert.ok(str.includes('xref\n0 9\n'));
  assert.ok(str.trimEnd().endsWith('%%EOF'));
  assert.throws(() => buildPdfFromJpegs([]), /Không có trang/);
});

test('qrMatrix & qrSvg sinh ma trận QR hợp lệ cho URL LAN ngắn và dài', () => {
  for (const url of ['http://192.168.1.5:5000/?t=abcd1234', 'http://192.168.100.250:61234/?t=deadbeefcafebabe0123456789']) {
    const mat = qrMatrix(url);
    assert.ok(mat.length >= 21 && mat.length === mat[0].length);
    assert.strictEqual(mat[0][0], 1);
    assert.strictEqual(mat[6][6], 1);
    assert.strictEqual(mat[0][mat.length - 1], 1);
    assert.strictEqual(mat[mat.length - 1][0], 1);
    const svg = qrSvg(url);
    assert.ok(svg.startsWith('<svg ') && svg.includes('<path d="M') && svg.includes('stroke:none') && svg.endsWith('</svg>'));
  }
});

test('keyAction ánh xạ phím laser, bút vẽ và xoá nét', () => {
  assert.strictEqual(keyAction({ type: 'keyDown', key: 'l' }).type, 'laser');
  assert.strictEqual(keyAction({ type: 'keyDown', key: 'D' }).type, 'pen');
  assert.strictEqual(keyAction({ type: 'keyDown', key: 'c' }).type, 'clearInk');
});

test('RemoteServer xác thực token, trả HTML điều khiển và gửi lệnh', async () => {
  const cmds = [];
  const srv = new RemoteServer({
    getDeck: () => ({ title: 'Demo', slides: [{ title: 'Slide 1', notes: 'Ghi chú 1' }] }),
    getState: () => ({ index: 0, total: 1, step: 0, stepTotal: 0, showing: true, timer: { running: false, startedAt: 0, acc: 0, targetMs: 0 } }),
    onCmd: (type, arg) => cmds.push({ type, arg }),
  });
  const info = await srv.start();
  try {
    assert.ok(info.running && info.port > 0 && info.token.length === 8);
    assert.ok(info.qrSvg.startsWith('<svg '));

    const get = path => new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${info.port}${path}`, res => {
        let body = '';
        res.on('data', c => (body += c));
        res.on('end', () => resolve({ status: res.statusCode, body }));
      }).on('error', reject);
    });
    const post = (path, payload) => new Promise((resolve, reject) => {
      const req = http.request(`http://127.0.0.1:${info.port}${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
      }, res => {
        let body = '';
        res.on('data', c => (body += c));
        res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      req.on('error', reject);
      req.end(JSON.stringify(payload));
    });

    const denied = await get('/?t=wrong');
    assert.strictEqual(denied.status, 403);

    const okPage = await get(`/?t=${info.token}`);
    assert.strictEqual(okPage.status, 200);
    assert.ok(okPage.body.includes('Điều khiển trình chiếu'));

    const cmdOk = await post(`/cmd?t=${info.token}`, { type: 'next' });
    assert.strictEqual(cmdOk.status, 200);
    assert.deepStrictEqual(cmds, [{ type: 'next', arg: undefined }]);

    const cmdBad = await post(`/cmd?t=${info.token}`, { type: 'evil' });
    assert.strictEqual(cmdBad.status, 400);
  } finally {
    await srv.stop();
  }
});
