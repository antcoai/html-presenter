// Kiểm nội dung AI viết trước khi ghi vào slide: không thêm script, sự kiện on…, iframe hay tài nguyên Internet.
// Thứ đã có sẵn trong slide từ trước thì được giữ.
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('parse5');
const { safeResolve } = require('./../lib/deck');

const EXT = /^\s*(?:[a-z][a-z0-9+.-]*:)?\/\//i;
const BAD = /^\s*(?:javascript|vbscript|file):/i;
const cssRefs = css => [...css.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi), ...css.matchAll(/@import\s+()['"]([^'"]+)['"]/gi)].map(m => m[2].trim());

function scan(html) {
  const active = [], refs = []; let stage = false, text = '';
  const ref = u => { if (!u || /^(#|data:|about:)/i.test(u.trim())) return; if (EXT.test(u) || BAD.test(u)) active.push('tài nguyên ngoài: ' + u.slice(0, 120)); else refs.push(u); };
  const walk = n => {
    if (n.nodeName === '#text') text += n.value + ' ';
    const t = n.tagName, at = Object.fromEntries((n.attrs || []).map(a => [a.name.toLowerCase(), a.value]));
    if (t) {
      if ((at.class || '').split(/\s+/).includes('stage')) stage = true;
      if (t === 'script') { if (at.src !== undefined) { active.push('script ' + at.src); refs.push(at.src); } else active.push('script: ' + n.childNodes.map(c => c.value || '').join('').trim()); }
      if (['iframe', 'object', 'embed', 'base', 'applet', 'frame'].includes(t)) active.push(`<${t}> ` + (at.src || at.data || at.href || at.srcdoc || ''));
      if (t === 'meta' && /refresh/i.test(at['http-equiv'] || '')) active.push('meta refresh');
      for (const [k, v] of Object.entries(at)) {
        if (k.startsWith('on')) active.push(`${k}=${v}`);
        else if (k === 'srcdoc') active.push('srcdoc');
        else if (k === 'style') cssRefs(v).forEach(ref);
        else if (k === 'href' && t === 'a') { if (BAD.test(v)) active.push('link ' + v); }
        else if (['src', 'href', 'xlink:href', 'poster', 'data-src', 'action', 'formaction'].includes(k) && t !== 'script') ref(v);
        else if (k === 'srcset') v.split(',').forEach(p => ref(p.trim().split(/\s+/)[0]));
        else if (BAD.test(v) && k !== 'alt' && k !== 'title') active.push(`${k}=${v}`);
      }
      if (t === 'style') cssRefs(n.childNodes.map(c => c.value || '').join('')).forEach(ref);
    }
    if (t !== 'style' && t !== 'script') (n.childNodes || []).forEach(walk);
    if (n.content) walk(n.content);
  };
  walk(parse(html));
  return { active, refs, stage, text };
}

/** Ném lỗi nếu bản mới có thứ bị cấm; trả về các cảnh báo. root/rel để kiểm file tồn tại. */
function checkSlide(html, old, { root, rel }) {
  const now = scan(html), had = new Set(old ? scan(old).active : []);
  const base = path.posix.dirname(rel);
  const exists = u => { const p = safeResolve(root, path.posix.join(base, u.split(/[?#]/)[0])); return p && fs.existsSync(p); };
  const bad = now.active.filter(a => !had.has(a) && !(/^script [^:]+$/.test(a) && !EXT.test(a.slice(7)) && /(^|\/)assets\/[\w./-]+\.js$/.test(a.slice(7)) && exists(a.slice(7))));
  if (bad.length) throw new Error('Không được thêm vào slide: ' + bad.slice(0, 4).join('; ').slice(0, 300) + '. Chỉ dùng HTML/CSS tĩnh, hiệu ứng data-a, icon data-i, file có sẵn trong assets/.');
  const warn = [];
  const styled = fs.existsSync(path.join(root, 'assets', 'deck.css'));
  if (styled) {
    if (!now.stage) throw new Error('Slide thiếu <section class="stage"> (khung 1920×1080).');
    for (const f of ['assets/deck.js', 'assets/config.js']) if (!html.includes(f)) throw new Error(`Slide phải nạp ../${f} (số trang, icon, hiệu ứng).`);
    if (!html.includes('assets/deck.css')) throw new Error('Slide phải nạp ../assets/deck.css.');
  }
  const miss = [...new Set(now.refs)].filter(u => !exists(u));
  if (miss.length) warn.push('Thiếu file: ' + miss.slice(0, 6).join(', '));
  const ph = now.text.match(/\[[^\]\n]{3,60}\]/g);
  if (ph) warn.push('Còn chữ mẫu chưa thay: ' + [...new Set(ph)].slice(0, 5).join(' '));
  return warn;
}
module.exports = { checkSlide, scan };
