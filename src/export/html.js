// HTML: cả bộ slide trong một file duy nhất, mở bằng trình duyệt, không cần mạng hay máy chủ.
'use strict';
const fs = require('fs');
const path = require('path');
const TYPE = { css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', glb: 'model/gltf-binary', html: 'text/html', txt: 'text/plain', csv: 'text/csv' };
const TEXT = /\.(html?|css|m?js|json|svg)$/i;

/** Các file bộ slide thật sự dùng tới (nhắc tên, hoặc nằm trong đường dẫn ghép bằng code). */
function used(root, slides) {
  const all = [], real = fs.realpathSync(root);
  const walk = d => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { if (/^(\.|node_modules$)/.test(e.name)) continue; const p = d ? d + '/' + e.name : e.name; if (e.isDirectory()) walk(p); else if (e.isFile() && TYPE[p.split('.').pop().toLowerCase()]) all.push(p); } };
  walk('');
  const keep = new Set(slides), queue = [...slides];
  const rest = new Set(all.filter(p => !keep.has(p) && !/\.html?$/i.test(p)));
  while (queue.length) {
    const p = queue.pop(); if (!TEXT.test(p)) continue;
    const f = path.join(root, p);
    if (!(fs.realpathSync(f) + path.sep).startsWith(real + path.sep)) continue;
    const t = fs.readFileSync(f, 'utf8');
    const glued = [...t.matchAll(/((?:[\w.@-]+\/)+[\w.@-]*)(?=\$\{|['"`]\s*\+)/g)].map(m => m[1].replace(/^(?:\.{1,2}\/)+/, ''));
    for (const r of rest) if (t.includes(path.posix.basename(r)) || t.includes(encodeURIComponent(path.posix.basename(r))) || glued.some(g => r.startsWith(g) || r.includes('/' + g))) { rest.delete(r); keep.add(r); queue.push(r); }
  }
  return [...keep];
}

// ── chạy trong từng slide: đổi đường dẫn file của bộ slide sang dữ liệu nhúng sẵn
function shim(dir, file) {
  window.__hpPath = '/' + file; // khung nhúng không có đường dẫn thật; slide cần nó để biết mình là trang mấy
  const P = parent, map = u => P.hpUrl(dir, u), A = ['src', 'href', 'poster', 'data'];
  const css = s => s.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => { const b = map(u); return b ? `url("${b}")` : m; });
  const fix = e => {
    if (e.nodeType !== 1 || e.tagName === 'A') return;
    for (const a of A) { const v = e.getAttribute(a), b = v && map(v); if (b) e.setAttribute(a, b); }
    const ss = e.getAttribute('srcset'); if (ss) { const n = ss.split(',').map(x => { const [u, ...r] = x.trim().split(/\s+/); return [map(u) || u, ...r].join(' '); }).join(', '); if (n !== ss) e.setAttribute('srcset', n); }
    const st = e.getAttribute('style'); if (st && st.includes('url(')) { const n = css(st); if (n !== st) e.setAttribute('style', n); }
  };
  new MutationObserver(l => { for (const m of l) { if (m.type === 'attributes') fix(m.target); else m.addedNodes.forEach(n => { fix(n); if (n.querySelectorAll) n.querySelectorAll('*').forEach(fix); }); } }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: [...A, 'style', 'srcset'] });
  const of = window.fetch; window.fetch = (u, o) => of(typeof u === 'string' ? map(u) || u : u, o);
  const xo = XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open = function (m, u, ...r) { return xo.call(this, m, map(String(u)) || u, ...(r.length ? r : [true])); };
  // gán thẳng .src = "…" thì đổi ngay, khỏi báo lỗi tải hụt
  const ps = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'poster'); Object.defineProperty(HTMLVideoElement.prototype, 'poster', { ...ps, set(v) { ps.set.call(this, map(String(v)) || v); } });
  for (const C of ['HTMLImageElement', 'HTMLMediaElement', 'HTMLSourceElement', 'HTMLScriptElement']) { const d = window[C] && Object.getOwnPropertyDescriptor(window[C].prototype, 'src'); if (d) Object.defineProperty(window[C].prototype, 'src', { ...d, set(v) { d.set.call(this, map(String(v)) || v); } }); }
  addEventListener('keydown', e => { if (P.hpKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
}
// ── trình chiếu
function player(DECK) {
  const $ = id => document.getElementById(id), blobs = new Map(), [W, H] = DECK.size;
  const norm = p => { const o = []; for (const s of p.split('/')) { if (s === '..') o.pop(); else if (s && s !== '.') o.push(s); } return o.join('/'); };
  const bytes = b => Uint8Array.from(atob(b), c => c.charCodeAt(0));
  const script = i => $('f' + i).textContent;
  const dirOf = p => p.split('/').slice(0, -1).join('/');
  window.hpUrl = (dir, u) => {
    if (!u || /^([a-z][\w+.-]*:|\/\/|#)/i.test(u)) return null;
    const raw = u.split(/[?#]/)[0]; let p; try { p = norm(dir + '/' + decodeURIComponent(raw)); } catch { return null; }
    const i = DECK.files[p]; if (i == null) return null;
    if (!blobs.has(p)) {
      blobs.set(p, '');
      let d = bytes(script(i[0]));
      if (/\.css$/i.test(p)) d = new TextDecoder().decode(d).replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, x) => { const b = window.hpUrl(dirOf(p), x); return b ? `url("${b}")` : m; }).replace(/@import\s+(['"])([^'"]+)\1/g, (m, q, x) => { const b = window.hpUrl(dirOf(p), x); return b ? `@import "${b}"` : m; });
      blobs.set(p, URL.createObjectURL(new Blob([d], { type: i[1] })));
    }
    const f = u.match(/#.*$/); return blobs.get(p) + (f ? f[0] : '');
  };
  const doc = file => {
    let h = new TextDecoder().decode(bytes(script(DECK.files[file][0]))); const dir = dirOf(file);
    h = h.replace(/(<(?!a\b)[a-z][^>]*?\s)(src|href|poster)\s*=\s*(["'])([^"']+)\3/gi, (m, a, k, q, u) => { const b = window.hpUrl(dir, u); return b ? `${a}${k}=${q}${b}${q}` : m; })
      .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => { const b = window.hpUrl(dir, u); return b ? `url(${q}${b}${q})` : m; });
    const s = '<style>aside.notes{display:none!important}</style><script>(' + DECK.shim + ')(' + JSON.stringify(dir) + ',' + JSON.stringify(file) + ')<\/script>';
    return /<head[^>]*>/i.test(h) ? h.replace(/<head[^>]*>/i, m => m + s) : s + h;
  };
  let cur = -1, frame = null, gen = 0;
  const fit = () => { const s = Math.min(innerWidth / W, innerHeight / H); $('st').style.transform = `translate(${(innerWidth - W * s) / 2}px,${(innerHeight - H * s) / 2}px) scale(${s})`; };
  const show = (n, push = true) => {
    n = Math.max(0, Math.min(DECK.slides.length - 1, n)); if (n === cur) return; cur = n; const g = ++gen;
    $('no').textContent = (n + 1) + ' / ' + DECK.slides.length; document.title = DECK.slides[n].title + ' — ' + DECK.title;
    if (push) { try { history.replaceState(null, '', '#' + (n + 1)); } catch { /* vài trình duyệt chặn khi mở từ file */ } }
    [...$('st').children].forEach(f => { if (f !== frame) f.remove(); });
    const f = document.createElement('iframe'), old = frame; let done = false; f.allow = 'autoplay; fullscreen'; f.title = DECK.slides[n].title;
    const ready = () => { if (done || g !== gen) return; done = true; frame = f; f.classList.add('on'); try { f.contentWindow.postMessage({ deck: 'play' }, '*'); } catch { /* khung đã đóng */ } f.contentWindow.focus(); if (old) setTimeout(() => old.remove(), 450); };
    f._ready = ready; f.onload = () => setTimeout(ready, 600); f.srcdoc = doc(DECK.slides[n].file); $('st').append(f);
  };
  window.hpKey = e => {
    if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return false;
    const k = e.key;
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(k)) show(cur + 1); else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) show(cur - 1);
    else if (k === 'Home') show(0); else if (k === 'End') show(1e9); else if (k === 'f' || k === 'F') full(); else return false;
    return true;
  };
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}));
  addEventListener('keydown', e => { if (window.hpKey(e)) e.preventDefault(); });
  addEventListener('message', e => { const f = [...$('st').children].find(x => x.contentWindow === e.source); if (!f || !e.data) return; if (e.data.deck === 'ready') f._ready(); if (e.data.deck === 'nav') show(cur + (e.data.delta > 0 ? 1 : -1)); });
  addEventListener('resize', fit); addEventListener('hashchange', () => show((parseInt(location.hash.slice(1), 10) || 1) - 1, false));
  let tx = null; addEventListener('touchstart', e => { tx = e.touches[0].clientX; }, { passive: true }); addEventListener('touchend', e => { const d = tx == null ? 0 : e.changedTouches[0].clientX - tx; if (Math.abs(d) > 50) show(cur + (d < 0 ? 1 : -1)); tx = null; });
  $('pv').onclick = () => show(cur - 1); $('nx').onclick = () => show(cur + 1); $('fs').onclick = full;
  fit(); show((parseInt(location.hash.slice(1), 10) || 1) - 1, false);
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const js = v => JSON.stringify(v).replace(/</g, '\\u003c');

const read = f => { const b = fs.readFileSync(f); return /\.(html?|m?js)$/i.test(f) ? Buffer.from(b.toString('utf8').replace(/\b(?:window\.|document\.)?location\.pathname\b/g, 'window.__hpPath')) : b; };
/** deck: { root, title, size, slides:[{file,title}] } → ghi ra file `out` */
function html(deck, out) {
  const files = used(deck.root, deck.slides.map(s => s.file)), map = {};
  const fd = fs.openSync(out, 'w');
  try {
    const w = s => fs.writeSync(fd, s);
    w(`<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(deck.title)}</title><style>
html,body{margin:0;height:100%;background:#000;overflow:hidden}#st{position:absolute;left:0;top:0;width:${deck.size[0]}px;height:${deck.size[1]}px;transform-origin:0 0;overflow:hidden;background:#fff}
#st iframe{position:absolute;inset:0;width:100%;height:100%;border:0;opacity:0;transition:opacity .35s}#st iframe.on{opacity:1}
nav{position:fixed;left:50%;bottom:10px;transform:translateX(-50%);display:flex;align-items:center;gap:2px;padding:4px;border-radius:12px;background:rgba(20,20,22,.72);color:#fff;font:13px system-ui,sans-serif;opacity:.12;transition:opacity .2s}nav:hover,nav:focus-within{opacity:1}
nav button{width:34px;height:34px;border:0;border-radius:9px;background:none;color:#fff;font-size:17px;cursor:pointer}nav button:hover{background:rgba(255,255,255,.18)}#no{min-width:56px;text-align:center;font-variant-numeric:tabular-nums}
@media print{nav{display:none}}</style></head><body><div id="st"></div><nav><button id="pv" aria-label="Slide trước">‹</button><span id="no"></span><button id="nx" aria-label="Slide sau">›</button><button id="fs" aria-label="Toàn màn hình">⛶</button></nav>
`);
    files.forEach((p, i) => { map[p] = [i, TYPE[p.split('.').pop().toLowerCase()] || 'application/octet-stream']; w(`<script type="text/plain" id="f${i}">${read(path.join(deck.root, p)).toString('base64')}</script>\n`); });
    w(`<script>(${player.toString()})(${js({ title: deck.title, size: deck.size, slides: deck.slides.map(s => ({ file: s.file, title: s.title || deck.title })), files: map, shim: shim.toString() })})</script></body></html>\n`);
  } finally { fs.closeSync(fd); }
}
module.exports = { html, used };
