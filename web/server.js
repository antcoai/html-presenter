#!/usr/bin/env node
// OpenDeck — bản chạy trên trình duyệt (localhost).
//   node web/server.js [gói-slide] [--port 4100] [--root thư-mục-tìm-gói]
// Mở http://localhost:4100 bằng Chrome/Edge.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { loadDeck, safeResolve } = require('../src/lib/deck');
const { recentId, coverRoot, coverPage } = require('../src/lib/cover');
const Thumbs = require('../src/lib/thumbs');
const { shots } = require('../src/lib/shots');
const { DeckEditor } = require('../src/lib/deckedit');
const { AiService } = require('../src/ai/service');
const { measure } = require('../src/ai/measure');

// ───── tham số ─────
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv.splice(i, 2)[1] : def; };
const PORT = Number(opt('port', process.env.PORT || 4100));
const HOST = opt('host', '127.0.0.1');
const ROOT = path.resolve(opt('root', path.join(__dirname, '..', '..')));
const initialPkg = argv.find(a => !a.startsWith('-'));
const UI = path.join(__dirname, '..', 'src', 'ui');

// ───── trạng thái (giống src/main.js) ─────
let deck = null;
const st = { index: 0, screen: null, showing: false, single: false, view: 'audience', timer: { running: false, startedAt: 0, acc: 0 } };
let digits = '';
const prefsFile = path.join(os.homedir(), '.html-presenter-web.json');
let prefs = { recent: [], audienceDisplayId: null, swapped: false, notesSize: 22 };
try { prefs = { ...prefs, ...JSON.parse(fs.readFileSync(prefsFile, 'utf8')) }; } catch {}
prefs.recent = (prefs.recent || []).map(r => ({ ...r, id: recentId(r.path) }));
const savePrefs = () => { try { fs.writeFileSync(prefsFile, JSON.stringify(prefs, null, 2)); } catch {} };

const editor = new DeckEditor({
  deck: () => deck,
  reload: () => reloadDeck(),
  componentsFile: path.join(os.homedir(), '.html-presenter-components.json'),
});
function reloadDeck() {
  if (!deck) return;
  const d = loadDeck(deck.root); d.id = deck.id; d.zip = deck.zip; deck = d;
  st.index = Math.min(st.index, d.slides.length - 1);
  send('deck', deckInfo()); broadcast(); refreshThumbs();
}
const clients = new Set(), sockets = new Set();
// WebSocket một chiều (máy chủ → trang). Dùng thay luồng /api/events vì trình duyệt chỉ cho 6 kết nối HTTP
// mỗi máy chủ: mỗi thẻ app giữ một luồng thì mở nhiều thẻ sẽ treo. WebSocket không tính vào giới hạn đó.
function wsText(str) {
  const b = Buffer.from(str), n = b.length;
  const h = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : Buffer.alloc(10);
  if (n >= 65536) { h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([h, b]);
}
function wsOpen(req, sock) {
  const key = req.headers['sec-websocket-key'], o = req.headers.origin;
  // chỉ nhận trang của chính app (web lạ không được nghe trộm)
  if (req.url !== '/api/ws' || !key || o !== 'http://' + req.headers.host) return sock.destroy();
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  sock.setNoDelay(true); sockets.add(sock);
  const ka = setInterval(() => sock.write(Buffer.from([0x89, 0])), 20000);
  const bye = () => { clearInterval(ka); sockets.delete(sock); sock.destroy(); };
  sock.on('data', d => { if ((d[0] & 15) === 8) bye(); });   // 8 = trang xin đóng
  sock.on('close', bye); sock.on('error', bye);
}
function send(ch, ...args) {
  const msg = `data: ${JSON.stringify({ ch, args })}\n\n`;
  for (const res of clients) res.write(msg);
  if (sockets.size) { const f = wsText(JSON.stringify({ ch, args })); for (const k of sockets) k.write(f); }
}
const snapshot = () => ({ ...st, timer: { ...st.timer }, total: deck ? deck.slides.length : 0, digits });
const broadcast = () => send('state', snapshot());
function deckInfo() {
  if (!deck) return null;
  const { root, title, size, slides, source, id, zip, engage } = deck;
  return { root, title, size, slides, source, zip: zip || null, base: `/deck/${id}/`, live: true, thumbs: thumbList(), engage: engage || null };
}

async function openPackage(p) {
  p = path.resolve(p);
  let dir = p;
  if (/\.zip$/i.test(p) && fs.statSync(p).isFile()) {
    const extract = require('extract-zip');
    const h = crypto.createHash('sha1').update(p + fs.statSync(p).mtimeMs).digest('hex').slice(0, 12);
    dir = path.join(os.tmpdir(), 'html-presenter', h);
    if (!fs.existsSync(dir)) await extract(p, { dir });
  }
  if (/deck\.json$/i.test(dir)) dir = path.dirname(dir);
  const d = loadDeck(dir);
  d.id = recentId(dir).slice(0, 8); // cố định theo thư mục: mở lại dùng được bộ nhớ đệm của trình duyệt
  if (dir !== p) d.zip = p;
  deck = d;
  Object.assign(st, { index: 0, screen: null, showing: false });
  prefs.recent = [{ path: p, id: recentId(p), title: d.title, count: d.slides.length }, ...prefs.recent.filter(r => r.path !== p)].slice(0, 8);
  savePrefs();
  send('deck', deckInfo());
  broadcast();
  refreshThumbs();
  return deckInfo();
}

// ───── ảnh thu nhỏ ─────
// Chụp sẵn một lần, lưu trên đĩa; lần mở sau hiện ngay, không phải chạy từng slide để xem trước.
function thumbList() {
  if (!deck) return [];
  const sh = Thumbs.shared(deck.root);
  return deck.slides.map(s => { const k = Thumbs.key(deck.root, s.file, sh); return Thumbs.has(k) ? `/thumb/${k}.jpg` : null; });
}
/** Cài đặt kèm ảnh bìa các bài gần đây (nếu đã chụp). */
function withCovers() {
  return { ...prefs, recent: prefs.recent.map(r => {
    const root = coverRoot([r], recentId(r.path)); if (!root) return r;
    try { const k = Thumbs.key(root, loadDeck(root).slides[0].file); return Thumbs.has(k) ? { ...r, cover: `/thumb/${k}.jpg` } : r; } catch { return r; }
  }) };
}
let thumbT, thumbBusy = false;
/** Chụp những ảnh còn thiếu hoặc đã cũ, sau khi người dùng ngừng sửa một lúc. */
function refreshThumbs(ms = 1500) { clearTimeout(thumbT); thumbT = setTimeout(makeThumbs, ms); }
async function makeThumbs() {
  if (thumbBusy || !deck) return;
  const bin = findChrome(); if (!bin) return;
  const d = deck, sh = Thumbs.shared(d.root);
  const jobs = d.slides.map(s => ({ file: s.file, key: Thumbs.key(d.root, s.file, sh), url: `http://127.0.0.1:${PORT}/__shot?f=${encodeURIComponent(`/deck/${d.id}/${encodeURI(s.file)}`)}` })).filter(j => !Thumbs.has(j.key));
  if (!jobs.length) return;
  thumbBusy = true;
  try {
    await shots(bin, jobs, { W: d.size[0], H: d.size[1], stop: () => (!deck || deck.id !== d.id ? true : st.showing ? 'wait' : false), onShot: (j, jpg) => {
      // slide bị sửa trong lúc chụp: bỏ ảnh này, lượt sau chụp lại
      if (!deck || deck.id !== d.id || Thumbs.key(d.root, j.file) !== j.key) return refreshThumbs();
      Thumbs.save(j.key, jpg);
      const i = deck.slides.findIndex(s => s.file === j.file); if (i >= 0) send('thumb', i, `/thumb/${j.key}.jpg`);
    } });
    Thumbs.prune();
  } catch {} finally { thumbBusy = false; if (deck && deck.id !== d.id) refreshThumbs(); }
}

// ───── lệnh ─────
function go(n) {
  if (!deck) return;
  st.index = Math.max(0, Math.min(deck.slides.length - 1, n));
  st.screen = null;
  broadcast();
}
const timerStart = () => { st.timer.running = true; st.timer.startedAt = Date.now(); };
const timerPause = () => { if (st.timer.running) { st.timer.acc += Date.now() - st.timer.startedAt; st.timer.running = false; } };

function run(type, arg) {
  if (!deck) return;
  switch (type) {
    case 'next':
      if (st.screen === 'end') return run('end');
      if (st.screen) { st.screen = null; return broadcast(); }
      if (st.showing && st.index === deck.slides.length - 1) { st.screen = 'end'; return broadcast(); }
      return go(st.index + 1);
    case 'prev': if (st.screen) { st.screen = null; return broadcast(); } return go(st.index - 1);
    case 'goto': return go(Number(arg));
    case 'first': return go(0);
    case 'last': return go(deck.slides.length - 1);
    case 'black': case 'white': st.screen = st.screen === type ? null : type; return broadcast();
    case 'replay': return send('replay');
    case 'grid': return send('grid');
    case 'digit':
      digits = (digits + arg).slice(-3); clearTimeout(run.dt);
      run.dt = setTimeout(() => { digits = ''; broadcast(); }, 2500);
      return broadcast();
    case 'enterDigits': { const n = Number(digits) - 1; digits = ''; clearTimeout(run.dt); return n >= 0 ? go(n) : broadcast(); }
    case 'start':
      st.showing = true; st.screen = null; st.single = false;
      st.timer = { running: false, startedAt: 0, acc: 0 }; timerStart();
      return go(arg == null ? 0 : Number(arg));
    case 'end': st.showing = false; st.screen = null; timerPause(); send('ended'); return broadcast();
    case 'timerToggle': st.timer.running ? timerPause() : timerStart(); return broadcast();
    case 'timerReset': st.timer = { running: st.timer.running, startedAt: Date.now(), acc: 0 }; return broadcast();
    case 'notesSize': prefs.notesSize = Math.max(14, Math.min(48, Number(arg))); savePrefs(); return send('prefs', prefs);
    case 'setAudienceDisplay': prefs.audienceDisplayId = arg; savePrefs(); return send('prefs', prefs);
  }
}

// ───── trợ lý AI ─────
const ai = new AiService({
  deck: () => deck, editor,
  dataDir: process.env.HP_AI_DATA || path.join(os.homedir(), '.config', 'html-presenter', 'ai'),
  decksDir: path.join(ROOT, 'bo-slide-ai'),
  send: ev => send('ai', ev), open: openPackage,
  changed: absList => {
    if (!deck) return;
    const rels = absList.map(a => path.relative(deck.root, a).split(path.sep).join('/'));
    const all = rels.some(r => /\.(css|js)$/.test(r));
    const files = deck.slides.map(s => s.file).filter(f => all || rels.includes(f));
    files.forEach(f => send('edited', f)); refreshThumbs();
    send('ai-changed', { files });
  },
  shoot: files => shootSlides(files), measure: files => measureSlides(files),
});
let chromeBin;
function findChrome() {
  const list = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ...['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].flatMap(n => ['/usr/bin/', '/usr/local/bin/', '/snap/bin/'].map(d => d + n))];
  return (chromeBin = chromeBin || list.find(p => p && fs.existsSync(p)));
}
/** Chụp slide bằng Chrome chạy ẩn (hiệu ứng ở trạng thái cuối). Ảnh thu còn 60%. */
async function shootSlides(files) {
  const bin = findChrome();
  if (!bin) throw new Error('Máy này không có Chrome/Edge để chụp slide. Bỏ qua bước xem lại, chỉ dùng check_deck.');
  const { execFile } = require('child_process');
  const [W, H] = deck.size, id = deck.id, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-shot-'));
  try {
    const out = [];
    for (const [i, f] of files.entries()) {
      const png = path.join(tmp, i + '.png');
      await new Promise(r => execFile(bin, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${path.join(tmp, 'p')}`,
        '--force-device-scale-factor=0.6', `--window-size=${W},${H + 150}`, '--virtual-time-budget=4500', `--screenshot=${png}`, `http://127.0.0.1:${PORT}/__shot?f=${encodeURIComponent(`/deck/${id}/${encodeURI(f)}`)}`], { timeout: 45000 }, () => r()));
      out.push(fs.existsSync(png) ? fs.readFileSync(png) : null);
    }
    return out;
  } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
}
/** Đo lỗi thẩm mỹ các slide trong một lần chạy Chrome ẩn: mỗi slide một mảng lỗi. */
async function measureSlides(files) {
  const bin = findChrome(); if (!bin) throw new Error('máy không có Chrome/Edge');
  const { spawn } = require('child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-do-')), key = require('crypto').randomBytes(8).toString('hex');
  let c, timer;
  try {
    return await new Promise((ok, no) => {
      measuring = { key, files: files.map(f => `/deck/${deck.id}/${encodeURI(f)}`), done: ok };
      c = spawn(bin, ['--headless=new', '--disable-gpu', '--mute-audio', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${tmp}`, '--window-size=1920,1200', '--remote-debugging-port=0', `http://127.0.0.1:${PORT}/__do?k=${key}`], { stdio: 'ignore' });
      c.on('error', no); timer = setTimeout(() => no(new Error('đo quá lâu')), 20000 + files.length * 1500);
    });
  } finally { clearTimeout(timer); measuring = null; if (c) c.kill(); setTimeout(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 3 }, () => {}), 1500); }
}
let measuring = null;
/** Chỉ trang của chính app trên máy này được điều khiển trợ lý (chặn web lạ, máy khác trong mạng). */
function aiAllowed(req) {
  const local = h => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(h || '');
  const o = req.headers.origin;
  const ip = req.socket.remoteAddress || '';
  return /^(127\.|::1$|::ffff:127\.)/.test(ip) && local(req.headers.host) && (!o || o === 'http://' + req.headers.host) && !/cross-site|same-site/.test(req.headers['sec-fetch-site'] || '') && req.headers['x-hp'] === '1';
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { ai.dispose(); process.exit(0); });

// ───── tìm gói trong thư mục gốc ─────
function scanDecks(root, depth = 4) {
  const out = [];
  const walk = (d, lv) => {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    const names = new Set(ents.map(e => e.name));
    if (names.has('deck.json') || (names.has('assets') && fs.existsSync(path.join(d, 'assets', 'config.js')))) {
      try { const k = loadDeck(d); out.push({ path: d, title: k.title, count: k.slides.length, source: k.source }); } catch {}
      return;
    }
    if (lv >= depth) return;
    for (const e of ents) if (e.isDirectory() && !/^(\.|node_modules$|dist$|_)/.test(e.name)) walk(path.join(d, e.name), lv + 1);
  };
  walk(root, 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

// ───── HTTP ─────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
};
const HIDE_NOTES = '<style data-hp>aside.notes{display:none!important}</style>';

function sendFile(req, res, file, { injectHtml } = {}) {
  let stat;
  try { stat = fs.statSync(file); } catch { return notFound(res); }
  if (stat.isDirectory()) return notFound(res);
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  // Phông, ảnh, video: dùng lại trong 1 phút rồi hỏi lại; css, js: luôn hỏi lại (không đổi thì trả 304, khỏi tải).
  const heavy = /^(font|image|video|audio)\//.test(type);
  const etag = `"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"`;
  const base = { 'content-type': type, 'cache-control': injectHtml && type.startsWith('text/html') ? 'no-store' : heavy ? 'private, max-age=60' : 'no-cache', etag };
  if (!(injectHtml && type.startsWith('text/html')) && req.headers['if-none-match'] === etag) { res.writeHead(304, base); return res.end(); }
  if (injectHtml && type.startsWith('text/html')) {
    const html = injectHtml(fs.readFileSync(file, 'utf8'));
    res.writeHead(200, base); return res.end(html);
  }
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (range) {
    const start = range[1] ? Number(range[1]) : stat.size - Number(range[2]);
    const end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start >= stat.size || start > end) { res.writeHead(416, { 'content-range': `bytes */${stat.size}` }); return res.end(); }
    res.writeHead(206, { ...base, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${stat.size}`, 'content-length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...base, 'accept-ranges': 'bytes', 'content-length': stat.size });
  fs.createReadStream(file).pipe(res);
}
const notFound = res => { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Không tìm thấy'); };
const json = (res, v, code = 200) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(v)); };
const body = req => new Promise(r => { let b = ''; req.on('data', c => (b += c)); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });

const injectUi = html => html.replace('<script src="slideview.js"></script>', '<script src="/web/hp-web.js"></script>\n<script src="slideview.js"></script>');

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = decodeURIComponent(u.pathname);
  try {
    if (p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': ok\n\n');
      clients.add(res);
      const ka = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clients.delete(res); clearInterval(ka); });
      return;
    }
    if (p === '/api/init') return json(res, { deck: deckInfo(), state: snapshot(), thumbs: thumbList(), displays: [], prefs: withCovers(), platform: 'web', root: ROOT });
    if (p === '/api/decks') return json(res, { root: ROOT, decks: scanDecks(ROOT) });
    if (req.method === 'POST' && p === '/api/cmd') { const b = await body(req); run(b.type, b.arg); return json(res, { ok: true }); }
    if (req.method === 'POST' && p === '/api/select') {
      const b = await body(req);
      if (deck && !st.showing) go(Number(b.i));
      return json(res, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/open') {
      const b = await body(req);
      try { return json(res, { deck: await openPackage(String(b.path || '')) }); }
      catch (e) { return json(res, { error: e.message }, 400); }
    }
    if (req.method === 'POST' && p.startsWith('/api/ai/')) {
      if (!aiAllowed(req)) return json(res, { ok: false, error: 'Không được phép' }, 403);
      try {
        if (p === '/api/ai/attach') {
          const chunks = []; let size = 0;
          for await (const c of req) { size += c.length; if (size > 41 * 1024 * 1024) throw new Error('File lớn hơn 40 MB'); chunks.push(c); }
          return json(res, { ok: true, file: await ai.attach.add(u.searchParams.get('name'), Buffer.concat(chunks)) });
        }
        return json(res, { ok: true, ...(await ai.api(p.slice('/api/ai/'.length), (await body(req)).args || [])) });
      } catch (e) { return json(res, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && p === '/api/edit/upload') {
      const chunks = []; for await (const c of req) chunks.push(c);
      try { return json(res, { ok: true, path: editor.upload(u.searchParams.get('file'), u.searchParams.get('name') || 'anh.png', Buffer.concat(chunks)) }); }
      catch (e) { return json(res, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && p.startsWith('/api/edit/')) {
      const fn = p.slice('/api/edit/'.length);
      const a = (await body(req)).args || [];
      const touched = (file, r) => { if (r.changed) { send('edited', file); refreshThumbs(2500); } return r; };
      try {
        let r;
        switch (fn) {
          case 'ops': r = touched(a[0], editor.ops(a[0], a[1], a[2])); break;
          case 'undo': r = touched(a[0], editor.undo(a[0])); break;
          case 'redo': r = touched(a[0], editor.redo(a[0])); break;
          case 'history': r = editor.canUndo(a[0]); break;
          case 'slides': r = editor.slides(a[0], a[1]); break;
          case 'components': r = { list: editor.components() }; break;
          case 'saveComponent': r = { item: editor.saveComponent(a[0]) }; break;
          case 'deleteComponent': editor.deleteComponent(a[0]); r = {}; break;
          case 'insertComponent': r = touched(a[0], editor.insertComponent(...a)); break;
          case 'exportZip': {
            const dest = deck.zip ? deck.zip.replace(/\.zip$/i, '-da-sua.zip') : path.join(path.dirname(deck.root), path.basename(deck.root) + '.zip');
            r = { path: editor.exportZip(dest) }; break;
          }
          default: return json(res, { ok: false, error: 'Không hỗ trợ ' + fn }, 404);
        }
        return json(res, { ok: true, ...r });
      } catch (e) { return json(res, { ok: false, error: e.message, code: e.code }); }
    }
    if (req.method === 'POST' && p === '/api/forget') {
      const b = await body(req); prefs.recent = prefs.recent.filter(r => r.path !== b.path); savePrefs(); return json(res, withCovers());
    }
    if (p === '/__do' && measuring && u.searchParams.get('k') === measuring.key) { // trang đo thẩm mỹ: tải lần lượt từng slide, gửi kết quả về
      if (req.method === 'POST') { const b = await body(req); const m = measuring; m.done(m.files.map((_, i) => (Array.isArray(b.out && b.out[i]) ? b.out[i].map(String) : []))); return json(res, {}); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(`<!doctype html><body style="margin:0"><iframe id="f" style="border:0;width:1920px;height:1080px"></iframe><script>const F=${JSON.stringify(measuring.files).replace(/</g, '\\u003c')},measure=${measure};
(async()=>{const f=document.getElementById('f'),out=[];for(const u of F){try{await new Promise(r=>{let d=false;const go=()=>{if(d)return;d=true;try{f.contentDocument.body.classList.add('go')}catch{}setTimeout(r,250)};addEventListener('message',function h(e){if(e.source===f.contentWindow&&e.data&&e.data.deck==='ready'){removeEventListener('message',h);f.contentWindow.postMessage({deck:'play'},'*');go()}});f.src=u+'?final';setTimeout(go,4000)});out.push(measure(f.contentDocument))}catch(e){out.push([])}}
fetch(location.href,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({out})})})()</script>`);
    }
    if (p === '/__shot') { // trang bọc để chụp slide (cùng nguồn với slide)
      const f = u.searchParams.get('f') || '';
      if (!/^\/deck\/[0-9a-f]+\/[^"<>\\]+$/.test(f)) return notFound(res);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(`<!doctype html><body style="margin:0;background:#000;overflow:hidden"><script>addEventListener('message',e=>{if(e.data&&e.data.deck==='ready')e.source.postMessage({deck:'play'},'*')})</script><iframe src="${f.replace(/&/g, '&amp;')}?final" style="display:block;border:0;width:${deck ? deck.size[0] : 1920}px;height:${deck ? deck.size[1] : 1080}px"></iframe>`);
    }
    if (p.startsWith('/thumb/')) {
      const m = /^\/thumb\/([0-9a-f]{40})\.jpg$/.exec(p); if (!m || !Thumbs.has(m[1])) return notFound(res);
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable' });
      return res.end(fs.readFileSync(Thumbs.file(m[1])));
    }
    if (p.startsWith('/bia/')) { // trang bìa các bài mở gần đây (chỉ thư mục có trong danh sách)
      const [, , id, ...rest] = p.split('/'), root = coverRoot(prefs.recent, id);
      if (!root) return notFound(res);
      if (!rest.join('')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(coverPage(root)); }
      const file = safeResolve(root, rest.join('/'));
      return file ? sendFile(req, res, file) : notFound(res);
    }
    if (p.startsWith('/deck/')) {
      const [, , id, ...rest] = p.split('/');
      if (!deck || id !== deck.id) return notFound(res);
      const rel = rest.join('/');
      const file = safeResolve(deck.root, rel);
      if (!file) return notFound(res);
      if (u.searchParams.has('hpedit') && /\.html?$/i.test(file)) {
        try { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(editor.annotated(rel)); }
        catch (e) { res.writeHead(500); return res.end(e.message); }
      }
      return sendFile(req, res, file, {
        injectHtml: h => (/<\/head>/i.test(h) ? h.replace(/<\/head>/i, HIDE_NOTES + '</head>') : HIDE_NOTES + h),
      });
    }
    if (p === '/web/hp-web.js') return sendFile(req, res, path.join(__dirname, 'hp-web.js'));
    const page = p === '/' ? 'home.html' : p.slice(1);
    if (!/^[\w.-]+$/.test(page)) return notFound(res);
    return sendFile(req, res, path.join(UI, page), { injectHtml: injectUi });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, { error: e.message }, 500);
  }
});

server.on('upgrade', wsOpen);
server.listen(PORT, HOST, async () => {
  console.log(`OpenDeck (web) chạy tại http://localhost:${PORT}`);
  console.log(`Tìm gói slide trong: ${ROOT}`);
  if (initialPkg) {
    try { const d = await openPackage(initialPkg); console.log(`Đã mở: ${d.title} (${d.slides.length} slide)`); }
    catch (e) { console.log('Không mở được gói:', e.message); }
  }
});
