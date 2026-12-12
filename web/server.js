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
const { once } = require('events');
const { loadDeck, safeResolve } = require('../src/lib/deck');
const { DeckEditor } = require('../src/lib/deckedit');
const { AiService } = require('../src/ai/service');
const { ask } = require('../src/ai/ask');
const { VideoService } = require('../src/video/service');
const { Blaze } = require('../src/video/blaze');
const { chromePage } = require('../src/video/page');
const { exportDeck, fileName, EXT } = require('../src/export/service');
const { stills } = require('../src/video/render');
const { library, trash } = require('../src/lib/library');
const { importZip } = require('../src/lib/unzip');
const { Auth, cookieOf, setCookie } = require('./auth');

// ───── tham số ─────
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv.splice(i, 2)[1] : def; };
const PORT = Number(opt('port', process.env.PORT || 4100));
const HOST = opt('host', '127.0.0.1');
const ROOT = path.resolve(opt('root', path.join(__dirname, '..', '..')));
const initialPkg = argv.find(a => !a.startsWith('-'));
const UI = path.join(__dirname, '..', 'src', 'ui');
const DATA = process.env.HP_DATA || path.join(os.homedir(), '.config', 'html-presenter');
const MEMBERS = path.join(ROOT, 'nguoi-dung');
const auth = new Auth(DATA);
const blaze = new Blaze(DATA);
const own = p => (process.env.HP_DATA ? path.join(DATA, path.basename(p)) : p); // HP_DATA: chạy thử, không đụng dữ liệu thật

// ═════ Không gian của một người: bộ slide đang mở, trợ lý AI, video, danh sách gần đây ═════
// Quản trị viên (chủ máy) mở được mọi gói trên máy; thành viên chỉ dùng thư mục riêng của mình.
const spaces = new Map();
const spaceOf = user => { if (!spaces.has(user.id)) spaces.set(user.id, makeSpace(user)); return spaces.get(user.id); };
function makeSpace(user) {
const home = user.admin ? null : path.join(MEMBERS, user.id);
const decksDir = user.admin ? path.join(ROOT, 'bo-slide-ai') : path.join(home, 'slides');
const videosDir = user.admin ? path.join(ROOT, 'video-slide') : path.join(home, 'videos');
const dataDir = user.admin ? DATA : path.join(DATA, 'nguoi-dung', user.id);
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
if (home) fs.mkdirSync(decksDir, { recursive: true });
function allowed(p) {
  if (!home) return p;
  let r; try { r = fs.realpathSync(p); } catch { throw new Error('Không tìm thấy gói slide'); }
  if (!r.startsWith(fs.realpathSync(decksDir) + path.sep)) throw new Error('Bạn chỉ mở được slide của mình');
  return p;
}

// ───── trạng thái (giống src/main.js) ─────
let deck = null;
const st = { index: 0, screen: null, showing: false, single: false, view: 'audience', timer: { running: false, startedAt: 0, acc: 0 } };
let digits = '';
const prefsFile = user.admin ? own(path.join(os.homedir(), '.html-presenter-web.json')) : path.join(dataDir, 'prefs.json');
let prefs = { recent: [], audienceDisplayId: null, swapped: false, notesSize: 22 };
try { prefs = { ...prefs, ...JSON.parse(fs.readFileSync(prefsFile, 'utf8')) }; } catch {}
const savePrefs = () => { try { fs.writeFileSync(prefsFile, JSON.stringify(prefs, null, 2)); } catch {} };

const editor = new DeckEditor({
  deck: () => deck,
  reload: () => reloadDeck(),
  componentsFile: user.admin ? own(path.join(os.homedir(), '.html-presenter-components.json')) : path.join(dataDir, 'components.json'),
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
  p = allowed(path.resolve(p));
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
  prefs.recent = [{ path: p, title: d.title, count: d.slides.length }, ...prefs.recent.filter(r => r.path !== p)].slice(0, 60);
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

// ───── trợ lý AI ─────
const ai = new AiService({
  deck: () => deck, editor,
  dataDir: (user.admin && process.env.HP_AI_DATA) || path.join(dataDir, 'ai'),
  decksDir,
  send: ev => send('ai', ev), open: openPackage, canInstall: !!user.admin,
  changed: absList => {
    if (!deck) return;
    const rels = absList.map(a => path.relative(deck.root, a).split(path.sep).join('/'));
    const all = rels.some(r => /\.(css|js)$/.test(r));
    const files = deck.slides.map(s => s.file).filter(f => all || rels.includes(f));
    files.forEach(f => send('edited', f));
    send('ai-changed', { files });
  },
  shoot: files => stills({ openPage: chromePage, root: deck.root, size: deck.size, files }),
});
const videos = new VideoService({
  deck: () => deck, dir: videosDir, blaze, openPage: chromePage, canSetKey: !!user.admin,
  send: ev => send('video', ev), ask: (m, sys, acc) => ask(ai, m, sys, acc),
});
function init() { return { deck: deckInfo(), state: snapshot(), thumbs: deck ? new Array(deck.slides.length).fill(null) : [], displays: [], prefs, platform: 'web', root: user.admin ? ROOT : '', user }; }
const lib = () => ({ slides: library(prefs.recent, decksDir) });
function forget(p) { prefs.recent = prefs.recent.filter(r => r.path !== p); savePrefs(); return prefs; }
async function removeDeck(p) {
  forget(p);
  trash(decksDir, p);
  if (deck && (deck.root === path.resolve(p) || deck.zip === p)) { deck = null; Object.assign(st, { index: 0, showing: false }); send('deck', null); }
  return lib();
}
async function upload(req, name) {
  const tmp = path.join(os.tmpdir(), `hp-nap-${crypto.randomBytes(6).toString('hex')}.zip`);
  const w = fs.createWriteStream(tmp, { mode: 0o600 });
  try {
    let size = 0;
    for await (const c of req) { size += c.length; if (size > 300 * 1024 * 1024) throw new Error('File .zip lớn hơn 300 MB'); if (!w.write(c)) await once(w, 'drain'); }
    w.end(); await once(w, 'finish');
    const dir = await importZip(tmp, name || 'bo-slide.zip', decksDir);
    try { return await openPackage(dir); } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
  } finally { w.destroy(); fs.rmSync(tmp, { force: true }); }
}
// ───── xuất file: làm xong giữ trong thư mục tạm 1 giờ cho người dùng tải về
let exporting = null; const exported = new Map();
const drop = id => { const x = exported.get(id); if (x) { clearTimeout(x.t); fs.rmSync(x.file, { force: true }); exported.delete(id); } };
async function exportFile(kind) {
  if (!deck) throw new Error('Chưa mở bộ slide');
  if (!Object.hasOwn(EXT, kind)) throw new Error('Không xuất được kiểu này');
  if (exporting) throw new Error('Đang xuất một file khác, đợi xong đã nhé');
  const d = deck, id = crypto.randomBytes(16).toString('hex'), file = path.join(os.tmpdir(), `hp-xuat-${id}.${EXT[kind]}`), ctl = exporting = new AbortController();
  try {
    send('export', { kind, done: 0, total: d.slides.length });
    fs.closeSync(fs.openSync(file + '.dang-xuat', 'w', 0o600));
    await exportDeck({ kind, deck: d, openPage: chromePage, out: file, signal: ctl.signal, onProgress: (done, total) => send('export', { kind, done, total }) });
    for (const old of exported.keys()) drop(old);
    const t = setTimeout(() => drop(id), 3600e3); t.unref();
    exported.set(id, { file, name: fileName(d, kind), t });
    return { id, name: fileName(d, kind) };
  } finally { exporting = null; }
}
const exporter = { run: exportFile, get: id => exported.get(id), stop() { if (exporting) exporting.abort(); }, dispose() { this.stop(); for (const id of [...exported.keys()]) drop(id); } };
return { user, exporter, deck: () => deck, showing: () => st.showing, init, run, go, openPackage, editor, ai, videos, send, clients, lib, forget, removeDeck, upload, dispose() { exporter.dispose(); videos.dispose(); ai.dispose(); for (const c of clients) c.end(); } };
}

/** Chỉ trang của chính app trên máy này được điều khiển trợ lý (chặn web lạ, máy khác trong mạng). */
function aiAllowed(req) {
  const local = h => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(h || '');
  const o = req.headers.origin;
  const ip = req.socket.remoteAddress || '';
  return /^(127\.|::1$|::ffff:127\.)/.test(ip) && local(req.headers.host) && (!o || o === 'http://' + req.headers.host) && !/cross-site|same-site/.test(req.headers['sec-fetch-site'] || '') && req.headers['x-hp'] === '1';
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { for (const x of spaces.values()) x.dispose(); setTimeout(() => process.exit(0), 100); });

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
    for (const e of ents) if (e.isDirectory() && !/^(\.|node_modules$|dist$|_|nguoi-dung$)/.test(e.name)) walk(path.join(d, e.name), lv + 1);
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
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8',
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

const OPEN = new Set(['login.html', 'login.js', 'home.css']); // xem được khi chưa đăng nhập
const isLoopback = req => /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress || '') && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '');
/** Chặn web lạ gửi lệnh thay người dùng. */
function sameSite(req) {
  const o = req.headers.origin;
  return (!o || o.replace(/^https?:\/\//, '') === req.headers.host) && !/cross-site|same-site/.test(req.headers['sec-fetch-site'] || '');
}
async function authApi(req, res, name, user, token) {
  const b = req.method === 'POST' ? await body(req) : {};
  const secure = req.headers['x-forwarded-proto'] === 'https';
  const enter = u => { res.setHeader('set-cookie', setCookie(auth.open(u.id), secure)); return json(res, { ok: true, user: u }); };
  const ip = req.socket.remoteAddress || '';
  try {
    if (name === 'state') return json(res, { ok: true, user, empty: auth.empty, signup: auth.signup, canSetup: auth.empty && isLoopback(req) });
    if (req.method !== 'POST') return notFound(res);
    if (name === 'login') return enter(await auth.login(b.username, b.password, ip));
    if (name === 'setup') { if (!isLoopback(req)) throw new Error('Tài khoản quản trị phải được tạo ngay trên máy chạy app (mở bằng localhost).'); return enter(await auth.setup(b)); }
    if (name === 'register') return enter(await auth.register(b));
    if (name === 'logout') { auth.close(token); res.setHeader('set-cookie', setCookie('', secure)); return json(res, { ok: true }); }
    if (!user) return json(res, { ok: false, error: 'Chưa đăng nhập' }, 401);
    if (name === 'password') { await auth.login(user.username, b.old, ip); await auth.setPassword(user.id, b.password, token); return json(res, { ok: true }); }
    if (!user.admin) return json(res, { ok: false, error: 'Chỉ quản trị viên làm được việc này' }, 403);
    if (name === 'users') return json(res, { ok: true, list: auth.list(), signup: auth.signup });
    if (name === 'add') { await auth.add(b); return json(res, { ok: true }); }
    if (name === 'reset') { await auth.setPassword(String(b.id), b.password, token); return json(res, { ok: true }); }
    if (name === 'signup') { auth.setSignup(b.on); return json(res, { ok: true }); }
    if (name === 'remove') {
      if (b.id === user.id) throw new Error('Không xoá được chính mình');
      auth.remove(String(b.id));
      const x = spaces.get(b.id); if (x) { x.dispose(); spaces.delete(b.id); }
      return json(res, { ok: true });
    }
    return notFound(res);
  } catch (e) { return json(res, { ok: false, error: e.message }, e.status || 400); }
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const p = decodeURIComponent(u.pathname);
    res.setHeader('x-frame-options', 'SAMEORIGIN');
    if (req.method !== 'GET' && req.method !== 'HEAD' && !sameSite(req)) return json(res, { ok: false, error: 'Không được phép' }, 403);
    const token = cookieOf(req), user = auth.who(token);
    if (p.startsWith('/api/auth/')) return await authApi(req, res, p.slice('/api/auth/'.length), user, token);
    if (!user) {
      if (OPEN.has(p.slice(1))) return sendFile(req, res, path.join(UI, p.slice(1)));
      if (p.startsWith('/api/') || p.startsWith('/deck/') || p.startsWith('/media/')) return json(res, { ok: false, error: 'Chưa đăng nhập' }, 401);
      res.writeHead(302, { location: '/login.html' }); return res.end();
    }
    const ws = spaceOf(user), { run, go, openPackage, editor, ai, videos, send, clients } = ws, deck = ws.deck();
    if (p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': ok\n\n');
      clients.add(res);
      const ka = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clients.delete(res); clearInterval(ka); });
      return;
    }
    if (p === '/api/init') return json(res, ws.init());
    if (p === '/api/decks') return json(res, user.admin ? { root: ROOT, decks: scanDecks(ROOT) } : { root: 'slide của bạn', decks: ws.lib().slides.filter(d => !d.missing) });
    if (p.startsWith('/api/export/')) {
      const a = p.slice('/api/export/'.length);
      if (req.method === 'GET' && a.startsWith('tai/')) {
        const x = ws.exporter.get(a.slice(4)); if (!x) return notFound(res);
        res.setHeader('content-disposition', `attachment; filename="bo-slide${path.extname(x.file)}"; filename*=UTF-8''${encodeURIComponent(x.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`);
        return sendFile(req, res, x.file);
      }
      if (req.method !== 'POST') return notFound(res);
      if (a === 'stop') { ws.exporter.stop(); return json(res, { ok: true }); }
      try { return json(res, { ok: true, ...(await ws.exporter.run(a)) }); } catch (e) { return json(res, { ok: false, error: e.message }); }
    }
    if (p === '/api/library') return json(res, ws.lib());
    if (req.method === 'POST' && p === '/api/removeDeck') return json(res, await ws.removeDeck(String((await body(req)).path || '')));
    if (req.method === 'POST' && p === '/api/upload') {
      try { return json(res, { ok: true, deck: await ws.upload(req, u.searchParams.get('name')) }); }
      catch (e) { return json(res, { ok: false, error: e.message }, 400); }
    }
    if (req.method === 'POST' && p.startsWith('/api/video/')) {
      const name = p.slice('/api/video/'.length);
      if (name === 'narrate' && !aiAllowed(req)) return json(res, { ok: false, error: 'Viết lời bằng AI chỉ dùng được trên máy chạy app' });
      try { return json(res, { ok: true, ...(await videos.api(name, (await body(req)).args || [])) }); }
      catch (e) { return json(res, { ok: false, error: e.message }); }
    }
    const media = /^\/media\/([0-9a-f]{12})\/([\w.-]+)$/.exec(p);
    if (media) {
      const f = videos.file(media[1], media[2]); if (!f) return notFound(res);
      if (u.searchParams.has('tai')) { let n = 'video'; try { n = videos.meta(media[1]).title; } catch {} res.setHeader('content-disposition', `attachment; filename="video${path.extname(f)}"; filename*=UTF-8''${encodeURIComponent(n.replace(/[\\/:*?"<>|]/g, '-')).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}${path.extname(f)}`); }
      return sendFile(req, res, f);
    }
    if (req.method === 'POST' && p === '/api/cmd') { const b = await body(req); run(b.type, b.arg); return json(res, { ok: true }); }
    if (req.method === 'POST' && p === '/api/select') {
      const b = await body(req);
      if (deck && !ws.showing()) go(Number(b.i));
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
      const touched = (file, r) => { if (r.changed) [file, ...(r.also || [])].forEach(f => send('edited', f)); return r; };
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
          case 'shared': r = touched(a[0], editor.shared(a[0], a[1], a[2])); break;
          case 'setDeck': r = editor.setDeck(a[0], a[1]); if (r.changed) deck.slides.forEach(s => send('edited', s.file)); break;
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
      return json(res, ws.forget((await body(req)).path));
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
  if (auth.empty) console.log('Lần đầu chạy: mở địa chỉ trên để tạo tài khoản quản trị.');
  const admin = auth.list().find(x => x.admin);
  if (initialPkg && !admin) console.log('Chưa có tài khoản nên chưa mở gói. Đăng nhập xong hãy mở gói từ trang chính.');
  else if (initialPkg) {
    try { const d = await spaceOf(admin).openPackage(initialPkg); console.log(`Đã mở: ${d.title} (${d.slides.length} slide)`); }
    catch (e) { console.log('Không mở được gói:', e.message); }
  }
});
