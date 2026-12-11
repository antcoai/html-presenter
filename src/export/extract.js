// Chạy trong slide: đợi slide yên rồi đọc chữ trên đó (vị trí, cỡ, màu) để làm lớp chữ PDF và ô chữ PowerPoint.
/* global document, window, NodeFilter, CSS, Highlight */
async function hpSettle() {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const t = Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode().catch(() => {}))]);
  await Promise.race([t, sleep(5000)]);
  await sleep(1500);
  // chữ tự gõ, số tự nhảy: đợi tới khi không đổi nữa (tối đa 4 giây)
  for (let was = '', same = 0, i = 0; i < 20 && same < 3; i++) { const now = document.body.innerText; same = now === was ? same + 1 : 0; was = now; await sleep(200); }
  for (const a of document.getAnimations()) { try { if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish(); } catch { /* hiệu ứng không tua được */ } }
  await sleep(150);
}
function hpText(W, H, hide) {
  // đứng yên: chữ đang chạy hiệu ứng mà đổi sau khi đọc thì ảnh và ô chữ sẽ lệch nhau
  for (let i = setTimeout(() => {}); i > 0; i--) { clearTimeout(i); clearInterval(i); }
  for (let i = requestAnimationFrame(() => {}), k = 0; i > 0 && k < 5000; i--, k++) cancelAnimationFrame(i);
  for (const a of document.getAnimations()) { try { a.pause(); } catch { /* bỏ qua */ } }
  const st = document.createElement('style'); st.textContent = '*{pointer-events:auto!important}'; document.head.append(st);
  const num = v => parseFloat(v) || 0, out = new Map(), lines = [], ranges = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    const el = n.parentElement;
    if (!n.data.trim() || !el || el.closest('script,style,noscript,svg,aside.notes,textarea,select')) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden') continue;
    let deco = '', op = 1, scale = 1, pic = false, clip = [0, 0, W, H], block = null;
    for (let p = el; p; p = p.parentElement) {
      const c = getComputedStyle(p);
      op *= num(c.opacity); deco += c.textDecorationLine + ' ';
      if (!block && !/^(inline|contents)$/.test(c.display)) block = p;
      if (c.transform !== 'none') { const m = new DOMMatrix(c.transform); if (!m.is2D || Math.abs(m.b) > 0.01 || Math.abs(m.c) > 0.01 || m.a <= 0) pic = true; scale *= m.a; }
      if (c.rotate !== 'none' || (c.filter !== 'none' && /blur/.test(c.filter)) || (c.mixBlendMode && c.mixBlendMode !== 'normal') || !/^horizontal/.test(c.writingMode)) pic = true;
      if (p !== document.body && p !== document.documentElement && /hidden|clip|auto|scroll/.test(c.overflowX + c.overflowY)) { const r = p.getBoundingClientRect(); clip = [Math.max(clip[0], r.left), Math.max(clip[1], r.top), Math.min(clip[2], r.right), Math.min(clip[3], r.bottom)]; }
      if (/text/.test(c.backgroundClip + c.webkitBackgroundClip) && p.contains(el)) pic = true; // chữ tô dải màu
    }
    if (op < 0.04) continue;
    const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(cs.webkitTextFillColor || cs.color) || [0, 0, 0, 0, 1];
    const a = (m[4] == null ? 1 : +m[4]) * op;
    if (a < 0.04) pic = true;
    const color = { hex: [m[1], m[2], m[3]].map(v => Math.round(+v).toString(16).padStart(2, '0')).join('').toUpperCase(), a };
    const tt = cs.textTransform, up = s => (tt === 'uppercase' ? s.toLocaleUpperCase('vi') : tt === 'lowercase' ? s.toLocaleLowerCase('vi') : tt === 'capitalize' ? s.replace(/(^|\s)\S/g, x => x.toLocaleUpperCase('vi')) : s);
    // tách theo dòng hiển thị
    const R = document.createRange(), segs = []; let cur = null;
    for (const w of n.data.matchAll(/\S+|\s+/g)) {
      R.setStart(n, w.index); R.setEnd(n, w.index + w[0].length);
      const rs = [...R.getClientRects()].filter(r => r.width > 0);
      if (!rs.length) continue;
      const chars = rs.length === 1 ? [[w[0], rs[0]]] : [...w[0]].reduce((acc, ch) => { R.setStart(n, w.index + acc.o); R.setEnd(n, w.index + acc.o + ch.length); acc.o += ch.length; const r = R.getClientRects()[0]; if (r) acc.l.push([ch, r]); return acc; }, { o: 0, l: [] }).l;
      for (const [t, r] of chars) {
        if (cur && Math.abs(cur.y - r.top) < r.height * 0.5) { cur.t += t; cur.r = Math.max(cur.r, r.right); } else segs.push(cur = { t, x: r.left, r: r.right, y: r.top, h: r.height });
      }
    }
    for (const s of segs) {
      s.t = /^pre/.test(cs.whiteSpace) ? up(s.t) : up(s.t.replace(/\s+/g, ' '));
      const cx = (s.x + s.r) / 2, cy = s.y + s.h / 2;
      if (s.x < clip[0] - 3 || s.r > clip[2] + 3 || cy < clip[1] || cy > clip[3]) { if (cx < clip[0] || cx > clip[2] || cy < clip[1] || cy > clip[3]) continue; pic = true; }
      lines.push({ t: s.t, x: s.x, y: s.y, w: s.r - s.x, h: s.h });
      const top = document.elementFromPoint(Math.min(W - 1, Math.max(0, cx)), Math.min(H - 1, Math.max(0, cy)));
      if (!top || !(top.contains(el) || el.contains(top))) pic = true; // bị che
      s.el = el;
    }
    if (pic || !segs.length) { const b = out.get(block); if (b) b.pic = true; else out.set(block, { pic: true, segs: [], nodes: [] }); continue; }
    const b = out.get(block) || { pic: false, segs: [], nodes: [] }; out.set(block, b);
    const bold = num(cs.fontWeight) >= 600;
    for (const s of segs) b.segs.push({ ...s, run: { t: s.t, s: num(cs.fontSize) * scale, b: bold, i: /italic|oblique/.test(cs.fontStyle), u: /underline/.test(deco), k: /line-through/.test(deco), ls: (num(cs.letterSpacing)) * scale, f: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(), c: color } });
    b.nodes.push(n); b.al = getComputedStyle(block).textAlign; b.lh = num(getComputedStyle(block).lineHeight) * scale || num(cs.fontSize) * scale * 1.2;
    if (/flex|grid/.test(getComputedStyle(block).display)) b.al = 'left';
  }
  st.remove();
  const boxes = [];
  for (const b of out.values()) {
    if (b.pic || !b.segs.length) continue;
    // gom đoạn cùng dòng; hai đoạn cách xa nhau (hai cột, flex) thành ô riêng
    const rows = [];
    for (const s of b.segs) {
      const mid = s.y + s.h / 2, row = rows.find(r => Math.abs(r.mid - mid) < Math.max(r.h, s.h) * 0.45 && s.x - r.r < Math.max(s.h, r.h) * 0.8 && r.x - s.r < Math.max(s.h, r.h) * 0.8);
      if (row) { row.segs.push(s); row.x = Math.min(row.x, s.x); row.r = Math.max(row.r, s.r); row.y = Math.min(row.y, s.y); row.b = Math.max(row.b, s.y + s.h); row.h = row.b - row.y; } else rows.push({ mid, h: s.h, x: s.x, r: s.r, y: s.y, b: s.y + s.h, segs: [s] });
    }
    const groups = [];
    for (const r of rows) { const g = groups.find(g => Math.abs(r.mid - g.mid - b.lh) < b.lh * 0.3 && r.x < g.r && r.r > g.x); if (g) { g.rows.push(r); g.mid = r.mid; g.x = Math.min(g.x, r.x); g.r = Math.max(g.r, r.r); g.y = Math.min(g.y, r.y); g.b = Math.max(g.b, r.b); } else groups.push({ rows: [r], mid: r.mid, x: r.x, r: r.r, y: r.y, b: r.b }); }
    for (const g of groups) {
      const lines = g.rows.map(r => { const l = r.segs.map(s => ({ ...s.run })); l[0].t = l[0].t.replace(/^\s+/, ''); l[l.length - 1].t = l[l.length - 1].t.replace(/\s+$/, ''); return l.filter(x => x.t); }).filter(l => l.length);
      if (!lines.length) continue;
      const lh = lines.length > 1 ? b.lh : Math.max(...g.rows[0].segs.map(s => s.run.s)) * 1.2, h = lines.length * lh, mid = (g.rows[0].mid + g.rows[g.rows.length - 1].mid) / 2;
      boxes.push({ x: g.x, y: mid - h / 2, w: g.r - g.x, h, al: b.al, lh, lines });
    }
    if (hide) for (const n of b.nodes) { const r = document.createRange(); r.selectNodeContents(n); ranges.push(r); }
  }
  if (hide) {
    const s = document.createElement('style'); s.textContent = '::highlight(hp-hide){color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important}'; document.head.append(s);
    CSS.highlights.set('hp-hide', new Highlight(...ranges));
  }
  return { lines, boxes };
}
