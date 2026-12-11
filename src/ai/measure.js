// Đo lỗi thẩm mỹ của một slide đã hiện xong (chạy trong trang slide). Trả về mảng câu mô tả lỗi.
'use strict';
function measure(doc) {
  const win = doc.defaultView, st = doc.querySelector('.stage');
  if (!st) return [];
  const R0 = st.getBoundingClientRect(), k = R0.width / (st.offsetWidth || 1920), W = st.offsetWidth, H = st.offsetHeight;
  const out = [], texts = [];
  const short = t => '“' + t.replace(/\s+/g, ' ').trim().slice(0, 40) + '”';
  const rgb = c => { const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?/.exec(c || ''); return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : null; };
  const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  const skip = el => el.closest('.foot,.mk,.browser,.phone,.notes,svg,script,style');
  for (const el of st.querySelectorAll('*')) {
    if (skip(el)) continue;
    const own = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim());
    if (!own.length) continue;
    const cs = win.getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    let op = 1; for (let p = el; p && p !== st; p = p.parentElement) op *= +win.getComputedStyle(p).opacity;
    if (op < .15) continue;
    const r = doc.createRange(); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const n of own) { r.selectNodeContents(n); for (const b of r.getClientRects()) { if (b.width < 1) continue; x0 = Math.min(x0, b.left); y0 = Math.min(y0, b.top); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom); } }
    if (x1 < x0) continue;
    const fs = parseFloat(cs.fontSize), b = { x0: (x0 - R0.left) / k, y0: (y0 - R0.top) / k, x1: (x1 - R0.left) / k, y1: (y1 - R0.top) / k };
    const t = own.map(n => n.textContent).join(' ');
    texts.push({ el, t, b, fs });
    if (b.x0 < -2 || b.y0 < -fs * .3 || b.x1 > W + 2 || b.y1 > H + fs * .3) out.push(`Chữ ${short(t)} tràn ra ngoài khung slide`);
    else if (b.x0 < 40 || b.x1 > W - 40) out.push(`Chữ ${short(t)} sát mép slide`);
    if (fs < 17.5) out.push(`Chữ ${short(t)} quá nhỏ (${Math.round(fs)}px, nên từ 20px)`);
    // tràn khỏi khối có nền/viền
    for (let p = el; p && p !== st; p = p.parentElement) {
      const c = win.getComputedStyle(p), bg = rgb(c.backgroundColor);
      if (!((bg && bg[3] > .05) || parseFloat(c.borderLeftWidth) > 0 || /gradient/.test(c.backgroundImage))) continue;
      if (c.display === 'inline') continue;
      const q = p.getBoundingClientRect(), o = Math.max((x1 - q.right) / k, (q.left - x0) / k, (y1 - q.bottom) / k - fs * .25, (q.top - y0) / k - fs * .25);
      if (o > 4) out.push(`Chữ ${short(t)} tràn khỏi khối chứa nó (${Math.round(o)}px)`);
      break;
    }
    // độ tương phản với nền
    let bg = null, known = true;
    for (let p = el; p; p = p.parentElement) {
      const c = win.getComputedStyle(p); if (/gradient|url/.test(c.backgroundImage)) { known = false; break; }
      const q = rgb(c.backgroundColor); if (q && q[3] > .6) { bg = q; break; } if (q && q[3] > 0) { known = false; break; }
    }
    const fg = rgb(cs.color);
    if (known && bg && fg && fg[3] > 0) {
      const a = fg[3] * op, mix = fg.slice(0, 3).map((v, i) => v * a + bg[i] * (1 - a)), l1 = lum(mix), l2 = lum(bg), cr = (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05);
      if (cr < (fs >= 28 ? 2.6 : 3.2)) out.push(`Chữ ${short(t)} khó đọc trên nền (tương phản ${cr.toFixed(1)})`);
    }
  }
  // chữ chồng nhau
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const p = texts[i], q = texts[j];
    if (p.el.contains(q.el) || q.el.contains(p.el)) continue;
    const pb = p.el.closest('h1,h2,h3,p,li,td,th,.say,.q'), qb = q.el.closest('h1,h2,h3,p,li,td,th,.say,.q');
    if (pb && pb === qb) continue;
    const w = Math.min(p.b.x1, q.b.x1) - Math.max(p.b.x0, q.b.x0), h = Math.min(p.b.y1, q.b.y1) - Math.max(p.b.y0, q.b.y0);
    if (w > 8 && h > Math.min(p.fs, q.fs) * .55) out.push(`Chữ ${short(p.t)} chồng lên ${short(q.t)}`);
  }
  const f = st.querySelector('.foot');
  if (f) { const fr = f.getBoundingClientRect(), top = (fr.top - R0.top) / k, l = (fr.left - R0.left) / k; for (const t of texts) if (t.b.y1 - t.fs * .2 > top && t.b.x1 > l) out.push(`Chữ ${short(t.t)} đè lên chân trang`); }
  for (const im of st.querySelectorAll('img')) if (im.complete && !im.naturalWidth) out.push('Ảnh không hiện được: ' + im.getAttribute('src'));
  const words = texts.reduce((n, t) => n + t.t.trim().split(/\s+/).length, 0);
  if (words > 95 && !st.querySelector('table')) out.push(`Quá nhiều chữ (${words} từ), nên tách thành hai slide`);
  return [...new Set(out)].slice(0, 8);
}
module.exports = { measure };
