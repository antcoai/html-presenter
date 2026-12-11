// Thư viện slide của một người: các gói mở gần đây + các gói trong thư mục riêng của người đó.
'use strict';
const fs = require('fs');
const path = require('path');
const { loadDeck } = require('./deck');
const TRASH = '.thung-rac';

const isDeck = d => fs.existsSync(path.join(d, 'deck.json')) || fs.existsSync(path.join(d, 'assets', 'config.js'));
function info(p) {
  const st = fs.statSync(p);
  const d = loadDeck(p);
  let at = st.mtimeMs;
  for (const s of d.slides) try { at = Math.max(at, fs.statSync(path.join(d.root, s.file)).mtimeMs); } catch {}
  return { path: p, title: d.title, count: d.slides.length, at };
}
function library(recent, dir) {
  const out = new Map();
  let subs = []; try { subs = fs.readdirSync(dir, { withFileTypes: true }); } catch {}
  for (const e of subs) {
    const p = path.join(dir, e.name);
    if (!e.isDirectory() || e.name.startsWith('.') || !isDeck(p)) continue;
    try { out.set(p, { ...info(p), own: true }); } catch {}
  }
  for (const r of recent) {
    if (out.has(r.path)) continue;
    if (!fs.existsSync(r.path)) { out.set(r.path, { ...r, at: 0, missing: true }); continue; }
    try { out.set(r.path, fs.statSync(r.path).isDirectory() ? info(r.path) : { ...r, at: fs.statSync(r.path).mtimeMs }); } catch { out.set(r.path, { ...r, at: 0 }); }
  }
  return [...out.values()].sort((a, b) => b.at - a.at);
}
/** Chuyển gói trong thư mục riêng vào thùng rác. → false nếu không phải gói của mình */
function trash(dir, p) {
  p = path.resolve(p);
  if (path.dirname(p) !== path.resolve(dir) || path.basename(p).startsWith('.') || !fs.existsSync(p)) return false;
  const t = path.join(dir, TRASH); fs.mkdirSync(t, { recursive: true });
  fs.renameSync(p, path.join(t, `${path.basename(p)}-${Date.now()}`));
  return true;
}
module.exports = { library, trash, isDeck };
