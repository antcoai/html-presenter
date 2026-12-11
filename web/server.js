#!/usr/bin/env node
// HTML Presenter — bản chạy trên trình duyệt (localhost).
//   node web/server.js [gói-slide] [--port 4100] [--root thư-mục-tìm-gói]
// Mở http://localhost:4100 bằng Chrome/Edge.
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { loadDeck, safeResolve } = require('../src/lib/deck');
const { DeckEditor } = require('../src/lib/deckedit');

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
  send('deck', deckInfo()); broadcast();
}
const clients = new Set();
function send(ch, ...args) {
  const msg = `data: ${JSON.stringify({ ch, args })}\n\n`;
  for (const res of clients) res.write(msg);
}
const snapshot = () => ({ ...st, timer: { ...st.timer }, total: deck ? deck.slides.length : 0, digits });
const broadcast = () => send('state', snapshot());
function deckInfo() {
  if (!deck) return null;
  const { root, title, size, slides, source, id, zip } = deck;
  return { root, title, size, slides, source, zip: zip || null, base: `/deck/${id}/`, live: true };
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
  d.id = crypto.randomBytes(4).toString('hex');
  if (dir !== p) d.zip = p;
  deck = d;
  Object.assign(st, { index: 0, screen: null, showing: false });
  prefs.recent = [{ path: p, title: d.title, count: d.slides.length }, ...prefs.recent.filter(r => r.path !== p)].slice(0, 8);
  savePrefs();
  send('deck', deckInfo());
  broadcast();
  return deckInfo();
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
  const base = { 'content-type': type, 'cache-control': 'no-store' };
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
    if (p === '/api/init') return json(res, { deck: deckInfo(), state: snapshot(), thumbs: deck ? new Array(deck.slides.length).fill(null) : [], displays: [], prefs, platform: 'web', root: ROOT });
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
    if (req.method === 'POST' && p === '/api/edit/upload') {
      const chunks = []; for await (const c of req) chunks.push(c);
      try { return json(res, { ok: true, path: editor.upload(u.searchParams.get('file'), u.searchParams.get('name') || 'anh.png', Buffer.concat(chunks)) }); }
      catch (e) { return json(res, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST' && p.startsWith('/api/edit/')) {
      const fn = p.slice('/api/edit/'.length);
      const a = (await body(req)).args || [];
      const touched = (file, r) => { if (r.changed) send('edited', file); return r; };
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
      const b = await body(req); prefs.recent = prefs.recent.filter(r => r.path !== b.path); savePrefs(); return json(res, prefs);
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

server.listen(PORT, HOST, async () => {
  console.log(`HTML Presenter (web) chạy tại http://localhost:${PORT}`);
  console.log(`Tìm gói slide trong: ${ROOT}`);
  if (initialPkg) {
    try { const d = await openPackage(initialPkg); console.log(`Đã mở: ${d.title} (${d.slides.length} slide)`); }
    catch (e) { console.log('Không mở được gói:', e.message); }
  }
});
