'use strict';
const { app, BrowserWindow, protocol, net, screen, ipcMain, dialog, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { loadDeck, safeResolve } = require('./lib/deck');
const Thumbs = require('./lib/thumbs');
const { recentId, coverRoot, coverPage } = require('./lib/cover');
const { DeckEditor } = require('./lib/deckedit');
const { AiService } = require('./ai/service');
const { measure } = require('./ai/measure');
const { pickDisplays } = require('./lib/displays');
const { keyAction } = require('./lib/keys');
const { buildPdfFromJpegs } = require('./lib/pdfexport');
const { RemoteServer, exportQaMarkdown } = require('./lib/remote');
const { TunnelManager } = require('./lib/tunnel');
const { createStarterDeck } = require('./lib/starter');
const { t } = require('./ui/i18n');

const isMac = process.platform === 'darwin';
const OFF = !!process.env.HP_SHOT; // chế độ tự kiểm tra: vẽ ngoài màn hình, chụp ảnh
if (!OFF && !app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
const UI = f => path.join(__dirname, 'ui', f);
const PAGE = f => `hp://app/${f}`;
const PRELOAD = path.join(__dirname, 'preload.js');

protocol.registerSchemesAsPrivileged([{
  scheme: 'hp',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
}]);

// ───────────────────────── Trạng thái ─────────────────────────
let deck = null;          // {root,title,size,slides,source,id,zip}
const thumbMap = new Map(); // file slide → dataURL ảnh thu nhỏ
const thumbsArr = () => (deck ? deck.slides.map(s => thumbMap.get(s.file) || null) : []);
// App từng tên là "HTML Presenter": giữ nguyên chỗ lưu cài đặt, tài khoản AI của người dùng cũ
const oldData = path.join(app.getPath('appData'), 'HTML Presenter');
if (fs.existsSync(oldData)) app.setPath('userData', oldData);

const editor = new DeckEditor({
  deck: () => deck,
  reload: () => reloadDeck(),
  componentsFile: path.join(app.getPath(OFF ? 'temp' : 'userData'), OFF ? 'hp-selftest-components.json' : 'components.json'),
});
const st = {
  index: 0, maxReached: 0, step: 0, stepTotal: 0, screen: null, showing: false, single: false, view: 'audience', // view: màn đang hiện khi chỉ có 1 màn
  timer: { running: false, startedAt: 0, acc: 0, targetMs: 0 },
  draw: { mode: null, color: '#ff3b30' },
  audienceQr: 'hidden', // 'hidden' | 'pill' | 'card'
  qaOpen: true,
  reactionsOn: true,
  qaList: [],
  poll: null,
};
let pollVoters = new Set();
let digits = '', digitsTimer = null, gridOpen = false;
let win = { home: null, editor: null, audience: null, presenter: null };
const remote = new RemoteServer({
  getDeck: () => deck,
  getState: () => snapshot(),
  onCmd: (type, arg) => run(type, arg),
  onReaction: r => { if (st.showing) send('reaction', r); },
  onQaSubmit: q => {
    st.qaList.unshift({ id: crypto.randomBytes(4).toString('hex'), author: q.author, text: q.text, at: Date.now(), answered: false, spotlight: false });
    if (st.qaList.length > 200) st.qaList.length = 200;
    broadcast();
  },
  onPollVote: (optIdx, voterId) => {
    if (!st.poll || !st.poll.open) return false;
    if (!Number.isInteger(optIdx) || optIdx < 0 || optIdx >= st.poll.options.length) return false;
    if (pollVoters.has(voterId)) return false;
    pollVoters.add(voterId);
    st.poll.options[optIdx].votes++;
    broadcast();
    return true;
  },
  onClientsChange: info => send('remote', info),
});
const tunnel = new TunnelManager({
  userDataDir: app.getPath(OFF ? 'temp' : 'userData'),
  onStatus: info => {
    remote.setPublicBase(info.url || null);
    send('tunnel', info);
    send('remote', remote.status());
  },
});

// ───────────────────────── Tuỳ chọn ─────────────────────────
const prefsFile = () => path.join(app.getPath('userData'), 'prefs.json');
let prefs = { recent: [], audienceDisplayId: null, swapped: false, notesSize: 22, lang: 'vi', audienceQrPos: { x: 0.92, y: 0.88 } };
function loadPrefs() {
  try { prefs = { ...prefs, ...JSON.parse(fs.readFileSync(prefsFile(), 'utf8')) }; } catch {}
  prefs.recent = (prefs.recent || []).map(r => ({ ...r, id: recentId(r.path) }));
}
function savePrefs() { try { fs.writeFileSync(prefsFile(), JSON.stringify(prefs, null, 2)); } catch {} }

// ───────────────────────── Gửi trạng thái ─────────────────────────
function allWins() { return Object.values(win).filter(w => w && !w.isDestroyed()); }
function send(ch, ...a) { allWins().forEach(w => w.webContents.send(ch, ...a)); }
function snapshot() {
  return {
    ...st,
    timer: { ...st.timer },
    draw: { ...st.draw },
    qaList: st.qaList.map(q => ({ ...q })),
    poll: st.poll ? { ...st.poll, options: st.poll.options.map(o => ({ ...o })) } : null,
    lang: prefs.lang || 'vi',
    total: deck ? deck.slides.length : 0,
    digits,
  };
}
function broadcast() { send('state', snapshot()); remote.broadcast(); }
async function ensureRemote() {
  if (!remote.server) {
    const info = await remote.start();
    send('remote', info);
    return info;
  }
  return remote.status();
}
function deckInfo() {
  if (!deck) return null;
  const { root, title, size, slides, source, id, zip, engage } = deck;
  return { root, title, size, slides, source, zip: zip || null, base: `/deck/${id}/`, engage: engage || null };
}
function displaysInfo() {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({
    id: d.id, primary: d.id === primary, label: d.label || (d.id === primary ? 'Màn hình chính' : `Màn hình ${i + 1}`),
    size: `${d.size.width}×${d.size.height}`,
  }));
}

// ───────────────────────── Mở gói ─────────────────────────
async function openPackage(p) {
  let dir = p;
  if (/\.(zip|hpdeck)$/i.test(p) && fs.statSync(p).isFile()) {
    const extract = require('extract-zip');
    const h = crypto.createHash('sha1').update(p + fs.statSync(p).mtimeMs).digest('hex').slice(0, 12);
    dir = path.join(app.getPath('temp'), 'html-presenter', h);
    if (!fs.existsSync(dir)) await extract(p, { dir });
  }
  const d = loadDeck(dir);
  d.id = crypto.randomBytes(4).toString('hex');
  if (dir !== p) d.zip = p;
  deck = d;
  thumbMap.clear();
  st.index = 0; st.screen = null;
  prefs.recent = [{ path: p, id: recentId(p), title: d.title, count: d.slides.length },
    ...prefs.recent.filter(r => r.path !== p)].slice(0, 8);
  savePrefs();
  buildMenu();
  send('deck', deckInfo());
  broadcast();
  makeThumbs(d);
  return deckInfo();
}

function reloadDeck() {
  if (!deck) return;
  const d = loadDeck(deck.root);
  d.id = deck.id; d.zip = deck.zip;
  deck = d;
  st.index = Math.min(st.index, d.slides.length - 1);
  send('deck', deckInfo());
  broadcast();
  makeThumbs(d, d.slides.map(s => s.file).filter(f => !thumbMap.has(f)));
}

// hp://app/<trang giao diện>  và  hp://app/deck/<id>/<file của bộ slide>  (cùng origin → trình sửa đọc được DOM slide)
const HIDE_NOTES = '<style data-hp>aside.notes{display:none!important}</style>';
const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
async function serveApp(req) {
  const u = new URL(req.url);
  const p = decodeURIComponent(u.pathname);
  if (p.startsWith('/bia/')) { // trang bìa các bài mở gần đây (chỉ thư mục có trong danh sách)
    const [, , id, ...rest] = p.split('/'), root = coverRoot(prefs.recent, id);
    if (!root) return new Response('Không có', { status: 404 });
    if (!rest.join('')) return new Response(coverPage(root), { headers: HTML_HEADERS });
    const file = safeResolve(root, rest.join('/'));
    if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return new Response('Không có', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  }
  if (!p.startsWith('/deck/')) {
    const page = p === '/' ? 'home.html' : p.slice(1);
    if (!/^[\w.-]+$/.test(page) || !fs.existsSync(UI(page))) return new Response('Không có', { status: 404 });
    return net.fetch(pathToFileURL(UI(page)).toString());
  }
  const [, , id, ...rest] = p.split('/');
  if (!deck || id !== deck.id) return new Response('Gói đã đóng', { status: 404 });
  const rel = rest.join('/');
  const file = safeResolve(deck.root, rel);
  if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return new Response('Không có', { status: 404 });
  if (/\.html?$/i.test(file)) {
    if (u.searchParams.has('hpedit')) {
      try { return new Response(editor.annotated(rel), { headers: HTML_HEADERS }); }
      catch (e) { return new Response(String(e.message), { status: 500 }); }
    }
    let html = fs.readFileSync(file, 'utf8');
    html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, HIDE_NOTES + '</head>') : HIDE_NOTES + html;
    return new Response(html, { headers: HTML_HEADERS });
  }
  return net.fetch(pathToFileURL(file).toString(), { headers: req.headers, method: req.method });
}

// Ảnh thu nhỏ: chụp từng slide trong cửa sổ ẩn (offscreen), sau khi hiệu ứng chạy xong.
let thumbQueue = Promise.resolve();
function makeThumbs(d, files) {
  files = files || d.slides.map(s => s.file);
  if (!files.length) return thumbQueue;
  thumbQueue = thumbQueue.then(() => makeThumbsNow(d, files)).catch(() => {});
  return thumbQueue;
}
async function makeThumbsNow(d, files) {
  const [W, H] = d.size;
  const w = new BrowserWindow({
    show: false, width: W, height: H, useContentSize: true, frame: false,
    webPreferences: { offscreen: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  w.setContentSize(W, H); // có nền tảng bỏ qua cỡ lúc tạo cửa sổ ẩn
  w.webContents.setAudioMuted(true);
  w.webContents.setFrameRate(30);
  const got = (file, url) => {
    thumbMap.set(file, url);
    const i = deck.slides.findIndex(s => s.file === file);
    if (i >= 0) send('thumb', i, url);
  };
  try {
    for (const file of files) {
      // Không chụp khi đang trình chiếu: nhường máy cho màn chiếu (tránh giật khi chuyển slide).
      while (st.showing && !OFF) await new Promise(r => setTimeout(r, 1000));
      if (!deck || deck.id !== d.id || w.isDestroyed()) break;
      const key = Thumbs.key(d.root, file);
      if (Thumbs.has(key) && !OFF) { got(file, 'data:image/jpeg;base64,' + fs.readFileSync(Thumbs.file(key)).toString('base64')); continue; }
      await w.loadURL(`hp://app/deck/${d.id}/${encodeURI(file)}`).catch(() => {});
      await new Promise(r => setTimeout(r, 2200));
      if (!deck || deck.id !== d.id || w.isDestroyed()) break;
      const img = await w.webContents.capturePage();
      if (img.isEmpty()) continue;
      const jpg = img.resize({ width: 640, quality: 'good' }).toJPEG(82);
      if (!OFF && Thumbs.key(d.root, file) === key) Thumbs.save(key, jpg);
      got(file, 'data:image/jpeg;base64,' + jpg.toString('base64'));
    }
  } finally { if (!w.isDestroyed()) w.destroy(); }
}

// ───────────────────────── Lệnh ─────────────────────────
function go(n) {
  if (!deck) return;
  const total = deck.slides.length;
  st.index = Math.max(0, Math.min(total - 1, n));
  st.maxReached = Math.max(st.maxReached || 0, st.index);
  st.step = 0; st.stepTotal = 0;
  st.screen = null;
  const clr = { type: 'clear' };
  send('draw-event', clr);
  remote.broadcastDraw(clr);
  if (st.showing && !st.timer.running && st.timer.acc === 0) timerStart();
  broadcast();
}
function timerStart() { st.timer.running = true; st.timer.startedAt = Date.now(); }
function timerPause() { if (st.timer.running) { st.timer.acc += Date.now() - st.timer.startedAt; st.timer.running = false; } }

function run(type, arg) {
  if (!deck && type !== 'open') return;
  switch (type) {
    case 'next':
      if (st.screen === 'end') endShow();
      else if (st.screen) { st.screen = null; broadcast(); }
      else if (st.showing && st.step < st.stepTotal) { st.step++; broadcast(); }
      else if (st.showing && st.index === deck.slides.length - 1) { st.screen = 'end'; broadcast(); }
      else go(st.index + 1);
      break;
    case 'prev':
      if (st.screen) { st.screen = null; broadcast(); }
      else if (st.showing && st.step > 0) { st.step--; broadcast(); }
      else go(st.index - 1);
      break;
    case 'goto': go(Number(arg)); break;
    case 'first': go(0); break;
    case 'last': go(deck.slides.length - 1); break;
    case 'stepTotal':
      st.stepTotal = Math.max(0, Number(arg) || 0);
      if (st.step > st.stepTotal) st.step = st.stepTotal;
      broadcast();
      break;
    case 'black': case 'white': st.screen = st.screen === type ? null : type; broadcast(); break;
    case 'replay': st.step = 0; broadcast(); send('replay'); break;
    case 'grid': if (st.showing) send('grid'); break;
    case 'gridState': gridOpen = !!arg; break;
    case 'toggleView': toggleView(); break;
    case 'swap': swapDisplays(); break;
    case 'setAudienceDisplay': prefs.audienceDisplayId = arg; prefs.swapped = false; savePrefs(); if (st.showing) layout(); send('displays', displaysInfo(), prefs); break;
    case 'start': startShow(arg == null ? 0 : Number(arg)); break;
    case 'edit': openEditor(arg); break;
    case 'end': endShow(); break;
    case 'timerToggle': st.timer.running ? timerPause() : timerStart(); broadcast(); break;
    case 'timerReset': st.timer = { ...st.timer, startedAt: Date.now(), acc: 0 }; broadcast(); break;
    case 'timerTarget': st.timer.targetMs = Math.max(0, Number(arg) || 0); broadcast(); break;
    case 'laser': st.draw.mode = st.draw.mode === 'laser' ? null : 'laser'; broadcast(); break;
    case 'pen': st.draw.mode = st.draw.mode === 'pen' ? null : 'pen'; broadcast(); break;
    case 'drawColor': st.draw.color = String(arg || '#ff3b30'); broadcast(); break;
    case 'clearInk': { const clr = { type: 'clear' }; send('draw-event', clr); remote.broadcastDraw(clr); break; }
    case 'audienceQrMode': {
      const m = ['hidden', 'pill', 'card'].includes(arg) ? arg : 'hidden';
      st.audienceQr = m;
      if (m !== 'hidden') ensureRemote();
      broadcast();
      break;
    }
    case 'audienceQrCycle': {
      const next = st.audienceQr === 'hidden' ? 'card' : (st.audienceQr === 'card' ? 'pill' : 'hidden');
      st.audienceQr = next;
      if (next !== 'hidden') ensureRemote();
      broadcast();
      break;
    }
    case 'qaToggle': st.qaOpen = !st.qaOpen; broadcast(); break;
    case 'reactionsToggle': st.reactionsOn = !st.reactionsOn; broadcast(); break;
    case 'qaAnswer': {
      const q = st.qaList.find(x => x.id === arg);
      if (q) { q.answered = !q.answered; if (q.answered) q.spotlight = false; broadcast(); }
      break;
    }
    case 'qaSpotlight': {
      const target = st.qaList.find(x => x.id === arg);
      const nextOn = target ? !target.spotlight : false;
      st.qaList.forEach(x => { x.spotlight = (x.id === arg) ? nextOn : false; });
      broadcast();
      break;
    }
    case 'qaDelete': st.qaList = st.qaList.filter(x => x.id !== arg); broadcast(); break;
    case 'pollCreate': {
      const question = String(arg && arg.question || '').trim();
      const opts = (Array.isArray(arg && arg.options) ? arg.options : []).map(x => String(x || '').trim()).filter(Boolean).slice(0, 4);
      if (!question || opts.length < 2) break;
      pollVoters.clear();
      st.poll = { id: crypto.randomBytes(4).toString('hex'), question, options: opts.map(text => ({ text, votes: 0 })), open: true, showOnAudience: true };
      broadcast();
      break;
    }
    case 'pollToggleShow': if (st.poll) { st.poll.showOnAudience = !st.poll.showOnAudience; broadcast(); } break;
    case 'pollClose': if (st.poll) { st.poll.open = false; broadcast(); } break;
    case 'pollClear': pollVoters.clear(); st.poll = null; broadcast(); break;
    case 'notesSize': prefs.notesSize = Math.max(14, Math.min(48, Number(arg))); savePrefs(); send('prefs', prefs); break;
  }
}

function onInput(e, input) {
  const a = keyAction(input);
  if (!a || !st.showing) return;
  e.preventDefault();
  if (a.type === 'digit') {
    digits = (digits + a.value).slice(-3);
    clearTimeout(digitsTimer);
    digitsTimer = setTimeout(() => { digits = ''; broadcast(); }, 2500);
    broadcast();
    return;
  }
  if ((a.type === 'next' && input.key === 'Enter') && digits) {
    const n = Number(digits) - 1; digits = ''; clearTimeout(digitsTimer); go(n); return;
  }
  if (digits) { digits = ''; clearTimeout(digitsTimer); }
  if (a.type === 'end' && gridOpen) { send('grid', false); return; }
  if (a.type === 'end' && st.draw.mode) { st.draw.mode = null; broadcast(); return; }
  if (a.type !== 'noop') run(a.type);
}

// ───────────────────────── Cửa sổ ─────────────────────────
function webPrefs(extra = {}) {
  if (OFF) extra = { offscreen: true, ...extra };
  return {
    preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false,
    autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false, ...extra,
  };
}

function createHome() {
  win.home = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600, show: false,
    title: 'OpenDeck', backgroundColor: '#f3f2f1',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    webPreferences: webPrefs(),
  });
  win.home.loadURL(PAGE('home.html'));
  win.home.once('ready-to-show', () => { if (!OFF) win.home.show(); });
  win.home.on('closed', () => { win.home = null; if (!isMac) app.quit(); });
  blockNav(win.home);
}

function blockNav(w) {
  w.webContents.on('will-navigate', e => e.preventDefault());
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

function setFull(w, display, on = true) {
  if (!w || w.isDestroyed()) return;
  if (OFF) { w.setContentSize(1600, 900); return; }
  if (isMac) {
    w.setSimpleFullScreen(false);
    w.setBounds(display.bounds);
    if (on) w.setSimpleFullScreen(true);
  } else {
    if (w.isMaximized()) w.unmaximize();
    w.setFullScreen(false);
    w.setBounds(display.bounds);
    if (process.platform === 'win32') w.setBounds(display.bounds);
    if (on) w.setFullScreen(true);
  }
}

function openEditor(i) {
  if (!deck) return;
  if (i != null) { st.index = Math.max(0, Math.min(deck.slides.length - 1, Number(i))); broadcast(); }
  if (win.editor && !win.editor.isDestroyed()) { if (!OFF) { win.editor.show(); win.editor.focus(); } return; }
  win.editor = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 680, show: false,
    title: 'Chỉnh sửa — ' + deck.title, backgroundColor: '#f3f2f1',
    titleBarStyle: isMac ? 'hiddenInset' : 'default', webPreferences: webPrefs(),
  });
  win.editor.loadURL(PAGE('editor.html'));
  win.editor.once('ready-to-show', () => { if (!OFF) { win.editor.maximize(); win.editor.show(); } });
  blockNav(win.editor);
  win.editor.on('closed', () => {
    win.editor = null;
    if (st.showing) return;
    if (!win.home) createHome(); else if (!OFF) { win.home.show(); win.home.focus(); }
  });
  if (win.home && !OFF) win.home.hide();
}

function startShow(from = 0) {
  if (!deck) return;
  if (st.showing) { go(from); return; }
  st.showing = true; st.view = 'audience';
  st.timer = { running: false, startedAt: 0, acc: 0, targetMs: st.timer.targetMs || 0 };
  st.step = 0; st.stepTotal = 0; st.draw = { mode: null, color: st.draw.color || '#ff3b30' };
  st.index = Math.max(0, Math.min(deck.slides.length - 1, from)); st.maxReached = st.index; st.screen = null;
  st.audienceQr = 'hidden';
  if (st.poll) st.poll.showOnAudience = false;

  win.audience = new BrowserWindow({
    show: false, frame: false, autoHideMenuBar: true, backgroundColor: '#000000', title: deck.title,
    enableLargerThanScreen: true, hasShadow: false, webPreferences: webPrefs(),
  });
  win.audience.setMenu(null);
  win.presenter = new BrowserWindow({
    show: false, width: 1400, height: 860, backgroundColor: '#1b1b1b', title: 'Màn người trình bày — ' + deck.title,
    titleBarStyle: isMac ? 'hiddenInset' : 'default', webPreferences: webPrefs(),
  });
  win.presenter.webContents.setAudioMuted(true); // âm thanh chỉ phát ở màn chiếu
  for (const w of [win.audience, win.presenter]) {
    w.webContents.on('before-input-event', onInput);
    blockNav(w);
    w.on('closed', () => { if (st.showing) endShow(); });
  }
  win.audience.loadURL(PAGE('audience.html'));
  win.presenter.loadURL(PAGE('presenter.html'));
  let ready = 0;
  const both = () => { if (++ready === 2) { layout(); timerStart(); broadcast(); } };
  win.audience.once('ready-to-show', both);
  win.presenter.once('ready-to-show', both);
  if (win.home) win.home.hide();
  if (win.editor) win.editor.hide();
  broadcast();
}

function layout() {
  if (!st.showing) return;
  const ds = screen.getAllDisplays();
  const pick = pickDisplays(ds, screen.getPrimaryDisplay().id, prefs.audienceDisplayId, prefs.swapped);
  st.single = pick.single;
  const { audience: A, presenter: P } = win;
  setFull(A, pick.audience);
  if (!OFF) A.show();
  if (pick.single) {
    if (!OFF && P.isMaximized()) P.unmaximize();
    P.setBounds(pick.presenter.workArea);
    if (st.view === 'presenter') { P.show(); P.focus(); } else { P.hide(); A.focus(); }
  } else {
    if (!OFF && P.isMaximized()) P.unmaximize();
    P.setBounds(pick.presenter.workArea);
    if (OFF) P.setContentSize(1440, 900); else { P.show(); P.maximize(); P.focus(); }
    A.setAlwaysOnTop(false);
  }
  send('displays', displaysInfo(), prefs);
  broadcast();
}

function toggleView() {
  if (!st.showing) return;
  if (!st.single) { swapDisplays(); return; }
  st.view = st.view === 'audience' ? 'presenter' : 'audience';
  layout();
}

function swapDisplays() {
  if (!st.showing || st.single) return;
  prefs.swapped = !prefs.swapped; savePrefs();
  layout();
}

function endShow() {
  if (!st.showing) return;
  st.showing = false; gridOpen = false; timerPause();
  st.draw = { mode: null, color: st.draw.color || '#ff3b30' };
  st.step = 0; st.stepTotal = 0; st.audienceQr = 'hidden';
  tunnel.stop();
  remote.stop().then(info => send('remote', info));
  for (const k of ['audience', 'presenter']) {
    const w = win[k]; win[k] = null;
    if (w && !w.isDestroyed()) { if (isMac) w.setSimpleFullScreen(false); w.destroy(); }
  }
  const back = win.editor || win.home;
  if (!back) createHome(); else if (!OFF) { back.show(); back.focus(); }
  broadcast();
}

// ───────────────────────── Menu ─────────────────────────
async function openDialog(mode) {
  let opts;
  if (isMac && !mode) {
    opts = {
      title: 'Mở gói slide', buttonLabel: 'Mở',
      properties: ['openDirectory', 'openFile'],
      filters: [{ name: 'Gói slide', extensions: ['zip', 'hpdeck', 'json'] }],
    };
  } else if (mode === 'file') {
    opts = {
      title: 'Mở file gói slide (.zip / .hpdeck / deck.json)', buttonLabel: 'Mở',
      properties: ['openFile'],
      filters: [{ name: 'Gói slide', extensions: ['zip', 'hpdeck', 'json'] }],
    };
  } else {
    opts = {
      title: 'Mở thư mục gói slide', buttonLabel: 'Mở',
      properties: ['openDirectory'],
    };
  }
  const r = await dialog.showOpenDialog(win.home || undefined, opts);
  if (r.canceled || !r.filePaths[0]) return null;
  let p = r.filePaths[0];
  if (/deck\.json$/i.test(p)) p = path.dirname(p);
  return tryOpen(p);
}
async function tryOpen(p) {
  try { return await openPackage(p); }
  catch (e) {
    dialog.showMessageBox(win.home || undefined, { type: 'warning', message: 'Không mở được gói slide', detail: e.message });
    return null;
  }
}

function buildMenu() {
  const L = prefs.lang || 'vi';
  const recent = prefs.recent.map(r => ({ label: `${r.title}  (${r.count} slide)`, click: () => tryOpen(r.path) }));
  const tpl = [
    ...(isMac ? [{ label: 'OpenDeck', submenu: [
      { role: 'about', label: L === 'en' ? 'About OpenDeck' : 'Giới thiệu OpenDeck' }, { type: 'separator' },
      { role: 'hide', label: L === 'en' ? 'Hide' : 'Ẩn' }, { role: 'hideOthers', label: L === 'en' ? 'Hide Others' : 'Ẩn ứng dụng khác' }, { type: 'separator' },
      { role: 'quit', label: t(L, 'menuQuit') }] }] : []),
    { label: t(L, 'menuFile'), submenu: [
      { label: t(L, 'menuNewDeck'), accelerator: 'CmdOrCtrl+N', click: () => newDeckDialog() },
      ...(isMac
        ? [{ label: t(L, 'menuOpenPack'), accelerator: 'CmdOrCtrl+O', click: () => openDialog() }]
        : [
            { label: t(L, 'menuOpenDir'), accelerator: 'CmdOrCtrl+O', click: () => openDialog('dir') },
            { label: t(L, 'menuOpenFile'), accelerator: 'CmdOrCtrl+Shift+O', click: () => openDialog('file') },
          ]),
      { label: t(L, 'menuRecent'), submenu: recent.length ? recent : [{ label: t(L, 'menuEmpty'), enabled: false }] },
      { type: 'separator' },
      { label: t(L, 'menuOpenFolder'), enabled: !!deck, click: () => deck && shell.openPath(deck.root) },
      { label: t(L, 'menuReload'), accelerator: 'CmdOrCtrl+R', enabled: !!deck && !st.showing, click: () => deck && tryOpen(prefs.recent[0].path) },
      { label: t(L, 'menuExportPdf'), accelerator: 'CmdOrCtrl+Shift+P', enabled: !!deck && !st.showing, click: () => exportPdf() },
      ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit', label: t(L, 'menuQuit') }]) ] },
    // Không gắn undo/redo ở đây: Ctrl/⌘Z do trình sửa slide tự xử lý.
    { label: t(L, 'menuEdit'), submenu: [
      { role: 'cut', label: t(L, 'menuCut') }, { role: 'copy', label: t(L, 'menuCopy') }, { role: 'paste', label: t(L, 'menuPaste') },
      { role: 'selectAll', label: t(L, 'menuSelectAll') }, { type: 'separator' },
      { label: t(L, 'menuEditSlide'), accelerator: 'CmdOrCtrl+E', enabled: !!deck && !st.showing, click: () => run('edit', st.index) } ] },
    { label: t(L, 'menuShow'), submenu: [
      { label: t(L, 'menuFromStart'), accelerator: 'CmdOrCtrl+Shift+Enter', enabled: !!deck, click: () => run('start', 0) },
      { label: t(L, 'menuFromCur'), accelerator: 'CmdOrCtrl+Enter', enabled: !!deck, click: () => run('start', st.index) },
      { label: 'F5', accelerator: 'F5', visible: false, enabled: !!deck, click: () => run('start', 0) },
      { type: 'separator' },
      { label: t(L, 'menuQrCycle'), accelerator: 'Q', enabled: !!deck && st.showing, click: () => run('audienceQrCycle') },
      { label: t(L, 'menuSwap'), accelerator: 'CmdOrCtrl+Shift+S', click: () => run('swap') },
      { label: t(L, 'menuEndShow'), click: () => run('end') } ] },
    { label: t(L, 'menuView'), submenu: [
      { role: 'toggleDevTools', label: t(L, 'menuDevTools') },
      { role: 'togglefullscreen', label: t(L, 'menuFullscreen') } ] },
    { role: 'windowMenu', label: t(L, 'menuWindow') },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

// ───────────────────────── IPC ─────────────────────────
ipcMain.handle('init', () => ({ deck: deckInfo(), state: snapshot(), thumbs: thumbsArr(), displays: displaysInfo(), prefs, platform: process.platform, remote: remote.status(), tunnel: tunnel.status() }));
ipcMain.handle('open-dialog', (_e, mode) => openDialog(mode));
ipcMain.handle('open-path', (_e, p) => tryOpen(p));
ipcMain.handle('new-deck', () => newDeckDialog());
ipcMain.handle('set-lang', (_e, lang) => { prefs.lang = lang === 'en' ? 'en' : 'vi'; savePrefs(); buildMenu(); send('prefs', prefs); broadcast(); return prefs; });
ipcMain.handle('set-qr-pos', (_e, pos) => {
  if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
    prefs.audienceQrPos = { x: Math.max(0.05, Math.min(0.95, pos.x)), y: Math.max(0.05, Math.min(0.95, pos.y)) };
    savePrefs();
    send('prefs', prefs);
  }
  return prefs;
});
ipcMain.handle('forget-recent', (_e, p) => { prefs.recent = prefs.recent.filter(r => r.path !== p); savePrefs(); buildMenu(); return prefs; });
ipcMain.handle('export-pdf', () => exportPdf());
ipcMain.handle('export-qa', async () => {
  const L = prefs.lang || 'vi';
  const defName = (deck ? path.basename(deck.root) : 'qa') + '-QA.md';
  const defDir = deck ? path.dirname(deck.root) : app.getPath('documents');
  const r = await dialog.showSaveDialog(win.presenter || win.home || undefined, {
    title: L === 'en' ? 'Export Q&A to Markdown' : 'Xuất danh sách Q&A ra Markdown',
    defaultPath: path.join(defDir, defName),
    filters: [{ name: 'Markdown', extensions: ['md'] }],
  });
  if (r.canceled || !r.filePath) return { ok: true, canceled: true };
  fs.writeFileSync(r.filePath, exportQaMarkdown(st.qaList, deck && deck.title, L), 'utf8');
  return { ok: true, path: r.filePath, count: st.qaList.length };
});
ipcMain.handle('remote-info', () => remote.status());
ipcMain.handle('remote-toggle', async () => {
  if (remote.server) {
    tunnel.stop();
    st.audienceQr = 'hidden';
    const info = await remote.stop();
    send('remote', info);
    broadcast();
    return info;
  }
  const info = await remote.start();
  send('remote', info);
  return info;
});
ipcMain.handle('tunnel-info', () => tunnel.status());
ipcMain.handle('tunnel-download', () => tunnel.download());
ipcMain.handle('tunnel-toggle', async () => {
  if (tunnel.state.running || tunnel.state.starting) return tunnel.stop();
  const rInfo = await ensureRemote();
  return tunnel.start(rInfo.port);
});
ipcMain.handle('tunnel-custom', async (_e, url) => {
  if (String(url || '').trim()) await ensureRemote();
  return tunnel.setCustomUrl(url);
});
ipcMain.on('draw-event', (_e, ev) => { send('draw-event', ev); remote.broadcastDraw(ev); });
ipcMain.on('cmd', (_e, type, arg) => run(type, arg));
ipcMain.on('select', (_e, i) => { if (deck && !st.showing) { st.index = Math.max(0, Math.min(deck.slides.length - 1, i)); broadcast(); } });

async function newDeckDialog() {
  const L = prefs.lang || 'vi';
  const defName = L === 'en' ? 'my-presentation' : 'bai-trinh-bay-moi';
  const r = await dialog.showSaveDialog(win.home || undefined, {
    title: L === 'en' ? 'Create New Slide Deck Folder' : 'Tạo thư mục bộ slide mới',
    buttonLabel: L === 'en' ? 'Create' : 'Tạo bộ slide',
    defaultPath: path.join(app.getPath('documents'), defName),
  });
  if (r.canceled || !r.filePath) return { ok: true, canceled: true };
  try {
    const targetDir = r.filePath.replace(/\.json$/i, '');
    const created = createStarterDeck(targetDir, { title: path.basename(targetDir), lang: L });
    const d = await tryOpen(created.dir);
    if (d) openEditor(0);
    return { ok: true, path: created.dir };
  } catch (e) {
    dialog.showMessageBox(win.home || undefined, { type: 'warning', message: L === 'en' ? 'Could not create deck' : 'Không tạo được bộ slide mới', detail: e.message });
    return { ok: false, error: e.message };
  }
}

async function exportPdf() {
  if (!deck) return { ok: false, error: 'Chưa mở bộ slide' };
  const parent = win.editor && !win.editor.isDestroyed() ? win.editor : (win.home || undefined);
  const def = path.join(path.dirname(deck.root), path.basename(deck.root) + '.pdf');
  const r = await dialog.showSaveDialog(parent, {
    title: 'Xuất bộ slide thành PDF',
    defaultPath: def,
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return { ok: true, canceled: true };
  const [W, H] = deck.size;
  const w = new BrowserWindow({
    show: false, width: W, height: H, useContentSize: true, frame: false,
    webPreferences: { offscreen: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  w.webContents.setAudioMuted(true);
  w.webContents.setFrameRate(30);
  try {
    const pages = [];
    for (let i = 0; i < deck.slides.length; i++) {
      send('export-progress', { current: i + 1, total: deck.slides.length });
      await w.loadURL(`hp://app/deck/${deck.id}/${encodeURI(deck.slides[i].file)}`);
      await w.webContents.executeJavaScript(`(() => {
        try {
          window.postMessage({ deck: 'play' }, '*');
          window.postMessage({ deck: 'step', step: 9999 }, '*');
          if (document.body) document.body.classList.add('go');
        } catch {}
      })()`).catch(() => {});
      await new Promise(res => setTimeout(res, 1900));
      const img = await w.webContents.capturePage();
      pages.push({ width: W, height: H, jpeg: img.toJPEG(92) });
    }
    fs.writeFileSync(r.filePath, buildPdfFromJpegs(pages));
    return { ok: true, path: r.filePath, count: pages.length };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    send('export-progress', null);
    if (!w.isDestroyed()) w.destroy();
  }
}

// ───────────────────────── Chỉnh sửa ─────────────────────────
const thumbTimers = new Map();
function retouch(file) {
  clearTimeout(thumbTimers.get(file));
  thumbTimers.set(file, setTimeout(() => { thumbMap.delete(file); if (deck) makeThumbs(deck, [file]); }, 1200));
}
const ed = fn => async (_e, ...a) => { try { return { ok: true, ...(await fn(...a)) }; } catch (e) { return { ok: false, error: e.message, code: e.code }; } };
const touched = (file, r) => { if (r.changed) { retouch(file); send('edited', file); } return r; };
ipcMain.handle('edit:ops', ed((file, ops, v) => touched(file, editor.ops(file, ops, v))));
ipcMain.handle('edit:undo', ed(file => touched(file, editor.undo(file))));
ipcMain.handle('edit:redo', ed(file => touched(file, editor.redo(file))));
ipcMain.handle('edit:history', ed(file => editor.canUndo(file)));
ipcMain.handle('edit:slides', ed((action, args) => editor.slides(action, args)));
ipcMain.handle('edit:upload', ed((file, name, buf) => ({ path: editor.upload(file, name, Buffer.from(buf)) })));
ipcMain.handle('edit:components', ed(() => ({ list: editor.components() })));
ipcMain.handle('edit:saveComponent', ed(p => ({ item: editor.saveComponent(p) })));
ipcMain.handle('edit:deleteComponent', ed(id => { editor.deleteComponent(id); return {}; }));
ipcMain.handle('edit:insertComponent', ed((file, stageId, cid, x, y, v) => touched(file, editor.insertComponent(file, stageId, cid, x, y, v))));
ipcMain.handle('edit:exportZip', ed(async () => {
  const def = deck.zip ? deck.zip.replace(/\.(zip|hpdeck)$/i, '-da-sua.$1') : path.join(path.dirname(deck.root), path.basename(deck.root) + '.zip');
  const r = await dialog.showSaveDialog(win.editor || undefined, {
    title: 'Lưu gói slide', defaultPath: def,
    filters: [{ name: 'Gói slide (.zip)', extensions: ['zip'] }, { name: 'HTML Presenter Deck (.hpdeck)', extensions: ['hpdeck'] }],
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  editor.exportZip(r.filePath);
  return { path: r.filePath };
}));

// ───────────────────────── Trợ lý AI ─────────────────────────
let ai = null;
/** File của bộ slide vừa bị trợ lý đổi (đường dẫn tuyệt đối) → báo trình sửa tải lại, chụp lại ảnh nhỏ. */
function aiChanged(absList) {
  if (!deck) return;
  const rels = absList.map(a => path.relative(deck.root, a).split(path.sep).join('/'));
  const all = rels.some(r => /\.(css|js)$/.test(r));
  const files = deck.slides.map(s => s.file).filter(f => all || rels.includes(f));
  files.forEach(retouch);
  send('ai-changed', { files });
}
/** Chụp slide cho trợ lý xem lại: ảnh JPEG rộng 1100px, hiệu ứng ở trạng thái cuối. */
async function aiShoot(files) {
  const [W, H] = deck.size, id = deck.id;
  const w = new BrowserWindow({ show: false, width: W, height: H, useContentSize: true, frame: false, webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true } });
  w.setContentSize(W, H); // có nền tảng bỏ qua cỡ lúc tạo cửa sổ ẩn
  w.webContents.setAudioMuted(true);
  const out = [];
  try {
    for (const f of files) {
      await w.loadURL(`hp://app/deck/${id}/${encodeURI(f)}?final`).catch(() => {});
      await new Promise(r => setTimeout(r, 1300));
      const img = await w.webContents.capturePage();
      out.push(img.isEmpty() ? null : img.resize({ width: 1100, quality: 'good' }).toJPEG(85));
    }
  } finally { if (!w.isDestroyed()) w.destroy(); }
  return out;
}
/** Đo lỗi thẩm mỹ trên slide thật: mỗi slide một mảng lỗi. */
async function aiMeasure(files) {
  const [W, H] = deck.size, id = deck.id;
  const w = new BrowserWindow({ show: false, width: W, height: H, useContentSize: true, frame: false, webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true } });
  w.setContentSize(W, H);
  w.webContents.setAudioMuted(true);
  const out = [];
  try {
    for (const f of files) {
      await w.loadURL(`hp://app/deck/${id}/${encodeURI(f)}?final`).catch(() => {});
      await new Promise(r => setTimeout(r, 450));
      out.push(await w.webContents.executeJavaScript(`(${measure})(document)`).catch(() => []));
    }
  } finally { if (!w.isDestroyed()) w.destroy(); }
  return out;
}
function startAi() {
  ai = new AiService({
    deck: () => deck, editor, dataDir: path.join(app.getPath(OFF ? 'temp' : 'userData'), 'ai'),
    decksDir: path.join(app.getPath('documents'), 'OpenDeck'),
    send: ev => send('ai', ev), open: openPackage, changed: aiChanged, shoot: aiShoot, measure: aiMeasure,
  });
}
ipcMain.handle('ai', ed((name, args) => ai.api(name, args)));
ipcMain.handle('ai:attach', ed(async (name, buf) => ({ file: await ai.attach.add(name, Buffer.from(buf)) })));
app.on('will-quit', () => ai && ai.dispose());

// ───────────────────────── Khởi động ─────────────────────────
let pendingOpen = null;
app.on('second-instance', (_e, argv) => {
  const target = (win.presenter && !win.presenter.isDestroyed() && win.presenter)
    || (win.editor && !win.editor.isDestroyed() && win.editor)
    || win.home;
  if (target && !target.isDestroyed()) {
    if (target.isMinimized()) target.restore();
    target.show(); target.focus();
  }
  const argPath = argv.slice(1).find(a => !a.startsWith('-') && a !== '.' && fs.existsSync(a) && !a.endsWith('.js'));
  if (argPath && !st.showing) tryOpen(path.resolve(argPath));
});

app.on('open-file', (e, p) => { e.preventDefault(); if (app.isReady()) tryOpen(p); else pendingOpen = p; });
app.on('before-quit', () => { tunnel.stop(); remote.stop(); });

app.whenReady().then(() => {
  loadPrefs();
  startAi();
  protocol.handle('hp', serveApp);
  buildMenu();
  createHome();
  const reflow = () => { if (st.showing) setTimeout(layout, 400); send('displays', displaysInfo(), prefs); };
  screen.on('display-added', reflow);
  screen.on('display-removed', reflow);
  screen.on('display-metrics-changed', () => send('displays', displaysInfo(), prefs));
  const argPath = process.argv.slice(1).find(a => !a.startsWith('-') && a !== '.' && fs.existsSync(a) && !a.endsWith('.js'));
  if (pendingOpen || argPath) tryOpen(path.resolve(pendingOpen || argPath));
});
app.on('activate', () => { if (!win.home && !st.showing) createHome(); else if (win.home && !st.showing) win.home.show(); });
app.on('window-all-closed', () => { if (!isMac) app.quit(); });

if (OFF) app.whenReady().then(() => require('./selftest')({ win, st, run, onInput, tryOpen, editor, openEditor, deck: () => deck, get thumbs() { return thumbsArr(); } }));
