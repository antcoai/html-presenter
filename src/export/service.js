// Xuất bộ slide ra PDF, PowerPoint hoặc một file HTML.
'use strict';
const fs = require('fs');
const path = require('path');
const { openStage } = require('../video/render');
const { pdf } = require('./pdf');
const { pptx } = require('./pptx');
const { html } = require('./html');
const CODE = fs.readFileSync(path.join(__dirname, 'extract.js'), 'utf8');
const EXT = { pdf: 'pdf', pptx: 'pptx', html: 'html' };
const SCALE = 1.5; // ảnh nét hơn khung slide

async function capture({ deck, openPage, hide, signal, onProgress }) {
  const [W, H] = deck.size, k = Math.min(SCALE, 3840 / W), out = new Array(deck.slides.length); let next = 0, done = 0;
  const stop = () => { if (signal.aborted) throw new Error('Đã dừng'); };
  const worker = async () => {
    stop();
    const st = await openStage(openPage, deck.root, deck.size);
    try {
      for (let i; (i = next++) < deck.slides.length;) {
        stop();
        const loaded = new Promise(r => st.page.on(m => m === 'Page.loadEventFired' && r()));
        await st.page.send('Page.navigate', { url: st.url(deck.slides[i].file) + '?final' });
        await Promise.race([loaded, new Promise(r => setTimeout(r, 10000))]);
        await st.ev(`${CODE};hpSettle()`);
        const t = await st.ev(`hpText(${W},${H},${!!hide})`);
        const jpeg = Buffer.from((await st.page.send('Page.captureScreenshot', { format: 'jpeg', quality: 88, clip: { x: 0, y: 0, width: W, height: H, scale: k } })).data, 'base64');
        out[i] = { jpeg, ...jpegSize(jpeg), ...t };
        onProgress(++done, deck.slides.length);
      }
    } finally { st.close(); }
  };
  // đợi mọi luồng dừng hẳn rồi mới báo lỗi, không để sót trình duyệt ẩn
  const rs = await Promise.allSettled(Array.from({ length: Math.min(3, deck.slides.length) }, worker)), bad = rs.find(r => r.status === 'rejected');
  if (bad) throw bad.reason;
  return out;
}
function jpegSize(b) {
  for (let i = 2; i < b.length;) { const m = b[i + 1], n = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }; i += 2 + n; }
  throw new Error('Không chụp được slide');
}
/** o: { kind, deck, openPage, out, signal, onProgress(xong, tổng) } */
async function exportDeck(o) {
  const { kind, deck, out } = o;
  if (!EXT[kind]) throw new Error('Không xuất được kiểu ' + kind);
  const tmp = out + '.dang-xuat';
  try {
    if (kind === 'html') html(deck, tmp);
    else {
      const pages = await capture({ ...o, hide: kind === 'pptx' });
      fs.writeFileSync(tmp, kind === 'pdf' ? pdf({ pages, size: deck.size, title: deck.title }) : pptx({ slides: pages.map((p, i) => ({ ...p, notes: deck.slides[i].notes })), size: deck.size, title: deck.title }));
    }
    fs.renameSync(tmp, out);
  } finally { fs.rmSync(tmp, { force: true }); }
}
const fileName = (deck, kind) => (String(deck.title).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim().slice(0, 100) || 'bo-slide') + '.' + EXT[kind]; // eslint-disable-line no-control-regex
module.exports = { exportDeck, fileName, EXT };
