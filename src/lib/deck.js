// Đọc một gói slide theo chuẩn deck.json (hoặc assets/config.js kiểu "Chợ số").
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadEngage } = require('./engage');

class DeckError extends Error {}

/** Trả về đường dẫn tuyệt đối nằm TRONG root, hoặc null nếu thoát ra ngoài. */
function safeResolve(root, rel) {
  let clean;
  try { clean = decodeURIComponent(String(rel)); } catch { return null; }
  clean = clean.split(/[?#]/)[0].replace(/^\/+/, '');
  const base = path.resolve(root);
  const p = path.resolve(base, clean);
  if (p !== base && !p.startsWith(base + path.sep)) return null;
  return p;
}

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
function htmlToText(s) {
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z#0-9]+;/gi, m => ENT[m] ?? m)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Ghi chú viết trong slide: <aside class="notes">…</aside> */
function extractNotes(html) {
  const re = /<aside\b[^>]*class\s*=\s*["'][^"']*\bnotes\b[^"']*["'][^>]*>([\s\S]*?)<\/aside>/gi;
  const parts = [];
  let m;
  while ((m = re.exec(html))) parts.push(htmlToText(m[1]));
  return parts.filter(Boolean).join('\n\n');
}

function extractTitle(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!m) return '';
  // "05 · Hiệu quả bước đầu — Chợ số Móng Cái" → "Hiệu quả bước đầu"
  return htmlToText(m[1]).split(/\s+[—|–]\s+/)[0].replace(/^\d+\s*[·.\-:]\s*/, '').trim();
}

function fromDeckJson(dir) {
  let j;
  try { j = JSON.parse(fs.readFileSync(path.join(dir, 'deck.json'), 'utf8')); }
  catch (e) { throw new DeckError('deck.json không đọc được: ' + e.message); }
  if (!j || !Array.isArray(j.slides) || j.slides.length === 0)
    throw new DeckError('deck.json phải có mảng "slides" không rỗng.');
  return {
    title: j.title,
    size: j.size,
    slides: j.slides.map(s => (typeof s === 'string' ? { file: s } : s || {})),
  };
}

function fromConfigJs(dir) {
  const code = fs.readFileSync(path.join(dir, 'assets', 'config.js'), 'utf8');
  const sandbox = { window: {} };
  sandbox.self = sandbox.window;
  try { vm.runInNewContext(code, sandbox, { timeout: 500 }); }
  catch (e) { throw new DeckError('assets/config.js lỗi: ' + e.message); }
  const S = sandbox.window.SLIDES;
  if (!Array.isArray(S) || S.length === 0)
    throw new DeckError('assets/config.js không khai báo window.SLIDES.');
  const D = sandbox.window.DECK || {};
  return {
    title: D.title,
    slides: S.map(s => ({ file: 'slides/' + s.file, title: s.title, notes: s.notes, transition: s.transition, transitionDuration: s.transitionDuration })),
  };
}

/** Tìm thư mục gốc thật của gói (zip thường bọc thêm một thư mục). */
function findRoot(dir) {
  const has = d => fs.existsSync(path.join(d, 'deck.json')) || fs.existsSync(path.join(d, 'assets', 'config.js'));
  if (has(dir)) return dir;
  const subs = fs.readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isDirectory() && !e.name.startsWith('.') && e.name !== '__MACOSX');
  if (subs.length === 1 && has(path.join(dir, subs[0].name))) return path.join(dir, subs[0].name);
  return null;
}

function loadDeck(dirIn) {
  if (!fs.existsSync(dirIn) || !fs.statSync(dirIn).isDirectory())
    throw new DeckError('Không tìm thấy thư mục gói: ' + dirIn);
  const dir = findRoot(dirIn);
  if (!dir)
    throw new DeckError('Không tìm thấy deck.json trong gói. Thư mục gói cần có deck.json ở gốc (xem hướng dẫn).');

  const raw = fs.existsSync(path.join(dir, 'deck.json')) ? fromDeckJson(dir) : fromConfigJs(dir);
  const size = Array.isArray(raw.size) && raw.size.length === 2 && raw.size.every(n => n > 0)
    ? raw.size.map(Number) : [1920, 1080];

  const slides = raw.slides.map((s, i) => {
    if (!s.file) throw new DeckError(`Slide ${i + 1} thiếu "file".`);
    const abs = safeResolve(dir, s.file);
    if (!abs) throw new DeckError(`Slide ${i + 1}: đường dẫn "${s.file}" nằm ngoài gói.`);
    if (!fs.existsSync(abs)) throw new DeckError(`Slide ${i + 1}: không thấy file "${s.file}".`);
    const html = fs.readFileSync(abs, 'utf8');
    const file = path.relative(dir, abs).split(path.sep).join('/');
    return {
      file,
      title: (s.title || extractTitle(html) || `Slide ${i + 1}`).trim(),
      notes: (typeof s.notes === 'string' && s.notes.trim()) ? s.notes.trim() : extractNotes(html),
      ...(s.transition ? { transition: String(s.transition) } : {}),
      ...(+s.transitionDuration > 0 ? { transitionDuration: Math.min(5, +s.transitionDuration) } : {}),
    };
  });

  return {
    root: dir,
    title: (raw.title || path.basename(dir)).trim(),
    size,
    slides,
    source: fs.existsSync(path.join(dir, 'deck.json')) ? 'deck.json' : 'assets/config.js',
    engage: loadEngage(dir),
  };
}

module.exports = { loadDeck, safeResolve, extractNotes, extractTitle, DeckError };
