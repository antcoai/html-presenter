(async () => {
  const $ = id => document.getElementById(id);
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const init = await hp.init();
  const WEB = init.platform === 'web';
  if (init.platform === 'darwin') document.body.classList.add('mac');
  if (window.HP_I18N && init.prefs) HP_I18N.applyI18n(init.prefs.lang || 'vi');
  hp.on('prefs', p => { if (window.HP_I18N && p) HP_I18N.applyI18n(p.lang || 'vi'); });
  let deck = init.deck;
  if (!deck) { if (WEB) location.href = '/'; else window.close(); return; }
  let thumbs = init.thumbs.slice();
  let idx = Math.min(init.state.index, deck.slides.length - 1);
  const [W, H] = deck.size;

  // ───────────── trạng thái ─────────────
  const frame = $('frame'), wrap = $('stageWrap'), canvas = $('canvas');
  frame.style.width = W + 'px'; frame.style.height = H + 'px';
  wrap.style.width = W + 'px'; wrap.style.height = H + 'px';
  let file = null, doc = null, win = null, scale = 1;
  let sel = null, hov = null, editing = null, editOrig = '';
  let pendingSelect = null, queue = Promise.resolve();
  let drag = null, resize = null, previewing = false;
  let comps = [];
  let srcMap = null;   // {v: phiên bản file, e: [[mã chữ, class gốc, style gốc], ...]} — xem htmledit.annotate
  let caps = { dataA: false, loops: [], runtime: 1 };

  // ───────────── tiện ích ─────────────
  function toast(msg, err) {
    const t = $('toast'); t.textContent = msg; t.className = 'toast on' + (err ? ' err' : '');
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.className = 'toast'; }, err ? 5000 : 2200);
  }
  function saved() { const s = $('stRight'); s.textContent = '✓ Đã lưu vào ' + file; s.className = 'saved'; clearTimeout(saved.t); saved.t = setTimeout(() => { s.className = ''; }, 1500); }
  const idOf = el => (el ? Number(el.getAttribute('data-hp')) : null);
  const isEl = n => n && n.nodeType === 1;
  function isRoot(e) { return e.id === 'fit' || e.classList.contains('stage') || e.tagName === 'BODY' || e.tagName === 'HTML'; }
  function stageEl() { return doc.querySelector('.stage[data-hp]') || [...doc.body.children].find(e => e.hasAttribute('data-hp')); }
  function parentHp(e) { let p = e.parentElement; while (p && !(p.hasAttribute('data-hp') && !isRoot(p))) { if (p === doc.body) return null; p = p.parentElement; } return p; }
  function chain(t) {
    const out = []; let e = isEl(t) ? t : t && t.parentElement;
    while (e && e !== doc.body) { if (e.hasAttribute('data-hp') && !isRoot(e)) out.push(e); e = e.parentElement; }
    return out; // sâu nhất trước
  }
  function pick(t, deep) {
    const c = chain(t); if (!c.length) return null;
    if (deep) return c[0];
    if (sel && c.includes(sel)) return sel;
    if (sel) { let a = parentHp(sel); while (a) { const i = c.indexOf(a); if (i > 0) return c[i - 1]; if (i === 0) return a; a = parentHp(a); } }
    return c[c.length - 1];
  }
  // Dấu vân tay chữ — giống hệt src/lib/htmledit.js (hash, norm, srcText)
  const hashStr = str => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
  const norm = t => t.replace(/\s+/g, ' ').trim();
  function liveText(el) {
    const c = el.cloneNode(true);
    c.querySelectorAll('svg.ic, i[data-i], script, style, template, [data-count], [data-cfg]').forEach(x => x.remove());
    return norm(c.textContent);
  }
  const srcOf = el => (srcMap && el && srcMap.e[idOf(el)]) || null;
  /** Chữ đang hiện khác chữ trong file → do script của slide sinh ra khi chạy. */
  const scriptText = el => { const s = srcOf(el); return !!(s && el.textContent.trim() && hashStr(liveText(el)) !== s[0]); };
  const INLINE = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'SMALL', 'SPAN', 'A', 'BR', 'SUP', 'SUB', 'MARK', 'CODE', 'HP-ICON']);
  function textEditable(el) {
    if (!el || /^(IMG|SVG|VIDEO|IFRAME|INPUT|HR|CANVAS|PICTURE|svg)$/.test(el.tagName)) return false;
    if (el.hasAttribute('data-cfg') || el.hasAttribute('data-count')) return false;
    if (!el.textContent.trim()) return false;
    if (scriptText(el)) return false;
    for (const d of el.querySelectorAll('*')) {
      if (d.closest('svg.ic') && d.closest('svg.ic') !== d) continue;
      if (d.tagName.toLowerCase() === 'svg' && d.classList.contains('ic')) continue;
      if (!INLINE.has(d.tagName.toUpperCase())) return false;
    }
    return true;
  }
  const parseT = el => { const v = (el.style.translate || '').trim(); if (!v || v === 'none') return [0, 0]; const p = v.split(/\s+/).map(parseFloat); return [p[0] || 0, p[1] || 0]; };
  const px = n => Math.round(n) + 'px';
  function slideRect(el) { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }
  function friendly(el) {
    const c = el.classList, t = el.tagName.toLowerCase();
    if (t === 'img') return 'Ảnh'; if (/^h[1-6]$/.test(t) || c.contains('h1') || c.contains('h2')) return 'Tiêu đề';
    if (c.contains('card')) return 'Thẻ'; if (c.contains('pill')) return 'Nhãn'; if (c.contains('kicker')) return 'Nhãn phần';
    if (c.contains('ico')) return 'Icon'; if (c.contains('browser')) return 'Khung trình duyệt'; if (c.contains('phone')) return 'Khung điện thoại';
    if (c.contains('hp-comp')) return 'Component'; if (t === 'ul' || t === 'ol') return 'Danh sách'; if (t === 'li') return 'Mục danh sách';
    if (t === 'p') return 'Đoạn văn'; if (textEditable(el)) return 'Chữ'; return 'Khối';
  }

  // ───────────── co giãn canvas ─────────────
  function fit() {
    const cw = canvas.clientWidth, ch = canvas.clientHeight, pad = 44;
    scale = Math.min((cw - pad * 2) / W, (ch - pad * 2) / H);
    const x = (cw - W * scale) / 2, y = (ch - H * scale) / 2;
    wrap.style.transform = `translate(${x}px,${y}px) scale(${scale})`;
    wrap.style.setProperty('--k', 1 / scale);
    drawSel();
  }
  new ResizeObserver(fit).observe(canvas);

  // ───────────── tải slide ─────────────
  function loadSlide(i, selectId = null) {
    if (previewEnd) previewEnd();
    commitEdit(); flushStyle();
    idx = Math.max(0, Math.min(deck.slides.length - 1, i));
    file = deck.slides[idx].file;
    pendingSelect = selectId;
    sel = null; hov = null; drawSel(); drawHover();
    const lo = $('loading'); clearTimeout(loadSlide.t); loadSlide.t = setTimeout(() => lo.classList.add('on'), 300);
    frame.src = deck.base + encodeURI(file) + '?hpedit=1&t=' + Date.now();
    hp.select(idx);
    markList(); renderInspector(); updateHistory();
    $('stLeft').title = file;
  }
  frame.addEventListener('load', () => {
    clearTimeout(loadSlide.t); $('loading').classList.remove('on');
    doc = frame.contentDocument; win = frame.contentWindow;
    if (!doc) return;
    try { srcMap = JSON.parse(doc.getElementById('hp-src').textContent); } catch { srcMap = null; }
    caps = detectCaps();
    hookFrame();
    try { win.postMessage({ deck: 'play' }, '*'); } catch {}
    setTimeout(() => {
      if (pendingSelect != null) { const el = doc.querySelector(`[data-hp="${pendingSelect}"]`); pendingSelect = null; select(el); }
      else renderInspector();
    }, 60);
  });
  addEventListener('message', e => {
    if (e.source === frame.contentWindow && e.data && e.data.deck === 'ready') e.source.postMessage({ deck: 'play' }, '*');
  });

  // ───────────── vẽ khung chọn ─────────────
  function place(box, el) {
    if (!el || !doc || !doc.contains(el)) { box.style.display = 'none'; return; }
    const r = slideRect(el);
    Object.assign(box.style, { display: 'block', left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
  }
  function drawSel() {
    const b = $('selBox');
    if (previewing) { b.style.display = 'none'; return; }
    place(b, sel);
    b.classList.toggle('editing', !!editing);
    if (sel) {
      const r = slideRect(sel);
      $('selTag').textContent = `${friendly(sel)} · ${Math.round(r.w)}×${Math.round(r.h)}`;
      $('selTag').style.top = r.y < 30 ? 'auto' : ''; $('selTag').style.bottom = r.y < 30 ? 'calc(-24px * var(--k,1))' : '';
    }
  }
  function drawHover() { place($('hoverBox'), previewing || hov === sel ? null : hov); }

  function select(el) {
    if (el === sel) return;
    commitEdit(); flushStyle();
    sel = el && doc && doc.contains(el) ? el : null;
    drawSel(); drawHover(); renderInspector();
  }

  // ───────────── sự kiện trong slide ─────────────
  function hookFrame() {
    const cap = (type, fn) => win.addEventListener(type, fn, true);
    cap('mousemove', e => {
      e.stopPropagation();
      if (drag && !drag.active && (Math.abs(e.clientX - drag.x0) > 3 || Math.abs(e.clientY - drag.y0) > 3) && e.buttons === 1) startDrag();
      if (editing) return;
      hov = pick(e.target, e.metaKey || e.ctrlKey); drawHover();
    });
    cap('mouseleave', () => { hov = null; drawHover(); });
    cap('mousedown', e => {
      if (previewEnd) { e.preventDefault(); e.stopPropagation(); previewEnd(); return; }
      if (editing && editing.contains(e.target)) { e.stopPropagation(); return; }
      e.preventDefault(); e.stopPropagation();
      commitEdit();
      if (e.button !== 0) return;
      const t = pick(e.target, e.metaKey || e.ctrlKey);
      select(t);
      if (t) drag = { el: t, x0: e.clientX, y0: e.clientY, t0: parseT(t), r0: slideRect(t), snap: collectSnap(t), active: false };
    });
    cap('mouseup', e => { e.stopPropagation(); if (!drag || !drag.active) drag = null; });
    cap('click', e => { if (editing && editing.contains(e.target)) return; e.preventDefault(); e.stopPropagation(); });
    cap('dblclick', e => {
      e.preventDefault(); e.stopPropagation();
      const c = chain(e.target);
      const t = c.find(textEditable);
      if (t) { select(t); startEdit(t, e); return; }
      if (sel && c.includes(sel) && c.indexOf(sel) > 0) select(c[c.indexOf(sel) - 1]);
      else if (c[0]) select(c[0]);
    });
    cap('keydown', e => { e.stopPropagation(); onKey(e); });
    cap('paste', e => {
      if (!editing) return;
      e.preventDefault();
      doc.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
    });
    cap('input', () => drawSel());
    cap('dragstart', e => e.preventDefault());
    cap('contextmenu', e => e.preventDefault());
    cap('wheel', e => e.preventDefault());
    cap('scroll', () => { drawSel(); drawHover(); });
  }

  // ───────────── kéo di chuyển + căn gióng thông minh ─────────────
  function collectSnap(target) {
    const xs = [0, W / 2, W], ys = [0, H / 2, H];
    if (!doc) return { xs, ys };
    for (const el of doc.querySelectorAll('[data-hp]')) {
      if (el === target || isRoot(el) || el.contains(target) || target.contains(el)) continue;
      const r = slideRect(el);
      if (r.w < 2 || r.h < 2) continue;
      xs.push(r.x, r.x + r.w / 2, r.x + r.w);
      ys.push(r.y, r.y + r.h / 2, r.y + r.h);
    }
    return { xs, ys };
  }
  function hideGuides() { $('guideX').style.display = 'none'; $('guideY').style.display = 'none'; }
  function findSnap(vals, targets, tol = 8) {
    let best = null;
    for (const v of vals) {
      for (const t of targets) {
        const d = t - v;
        if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: t };
      }
    }
    return best;
  }
  function startDrag() {
    drag.active = true;
    frame.style.pointerEvents = 'none';
    document.body.style.cursor = 'move';
  }
  function slidePoint(e) { const r = wrap.getBoundingClientRect(); return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }; }
  addEventListener('mousemove', e => {
    if (drag && drag.active) {
      const p = slidePoint(e);
      let dx = p.x - drag.x0, dy = p.y - drag.y0;
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      let gx = null, gy = null;
      if (!e.altKey && drag.snap && drag.r0) {
        const bx = drag.r0.x + dx, by = drag.r0.y + dy, bw = drag.r0.w, bh = drag.r0.h;
        const sx = findSnap([bx, bx + bw / 2, bx + bw], drag.snap.xs);
        const sy = findSnap([by, by + bh / 2, by + bh], drag.snap.ys);
        if (sx) { dx += sx.d; gx = sx.at; }
        if (sy) { dy += sy.d; gy = sy.at; }
      }
      $('guideX').style.display = gx != null ? 'block' : 'none';
      if (gx != null) $('guideX').style.left = gx + 'px';
      $('guideY').style.display = gy != null ? 'block' : 'none';
      if (gy != null) $('guideY').style.top = gy + 'px';
      const nx = drag.t0[0] + dx, ny = drag.t0[1] + dy;
      drag.el.style.translate = `${px(nx)} ${px(ny)}`;
      drawSel(); syncFields();
    } else if (resize) doResize(e);
  });
  addEventListener('mouseup', () => {
    hideGuides();
    if (drag && drag.active) {
      frame.style.pointerEvents = ''; document.body.style.cursor = '';
      const t = parseT(drag.el);
      if (t[0] !== drag.t0[0] || t[1] !== drag.t0[1]) commitStyle(drag.el, { translate: t[0] || t[1] ? `${px(t[0])} ${px(t[1])}` : null });
    }
    drag = null;
    if (resize) endResize();
  });

  // ───────────── đổi kích thước ─────────────
  $('selBox').addEventListener('mousedown', e => {
    const h = e.target.dataset.h; if (!h || !sel) return;
    e.preventDefault(); e.stopPropagation();
    const r = slideRect(sel), p = slidePoint(e);
    resize = { h, el: sel, x0: p.x, y0: p.y, w0: r.w, h0: r.h, t0: parseT(sel), img: sel.tagName === 'IMG', text: textEditable(sel) };
    frame.style.pointerEvents = 'none';
  });
  function doResize(e) {
    const R = resize, p = slidePoint(e), dx = p.x - R.x0, dy = p.y - R.y0;
    let w = R.w0, hh = R.h0, tx = R.t0[0], ty = R.t0[1];
    if (R.h.includes('e')) w = R.w0 + dx;
    if (R.h.includes('w')) { w = R.w0 - dx; tx = R.t0[0] + dx; }
    if (R.h.includes('s')) hh = R.h0 + dy;
    if (R.h.includes('n')) { hh = R.h0 - dy; ty = R.t0[1] + dy; }
    w = Math.max(20, w); hh = Math.max(12, hh);
    if (R.img && R.h.length === 2 && !e.shiftKey) { hh = w * R.h0 / R.w0; if (R.h.includes('n')) ty = R.t0[1] + (R.h0 - hh); }
    R.el.style.width = px(w);
    if (!R.text && R.h !== 'e') R.el.style.height = px(hh);
    R.el.style.translate = tx || ty ? `${px(tx)} ${px(ty)}` : '';
    R.set = { width: px(w), ...(R.text || R.h === 'e' ? {} : { height: px(hh) }), translate: tx || ty ? `${px(tx)} ${px(ty)}` : null };
    if (R.img && !R.text) R.set['max-width'] = 'none';
    drawSel(); syncFields();
  }
  function endResize() {
    frame.style.pointerEvents = '';
    if (resize.set) commitStyle(resize.el, resize.set);
    resize = null;
  }

  // ───────────── sửa chữ ─────────────
  function cleanHTML(el) {
    const c = el.cloneNode(true);
    c.querySelectorAll('svg.ic').forEach(s => s.replaceWith(doc.createElement('hp-icon')));
    c.querySelectorAll('[data-hp]').forEach(x => x.removeAttribute('data-hp'));
    c.querySelectorAll('[contenteditable]').forEach(x => x.removeAttribute('contenteditable'));
    c.querySelectorAll('[data-count],[data-cfg]').forEach(x => { x.textContent = ''; });
    return c.innerHTML.replace(/(<br>)+$/, '');
  }
  function startEdit(el, ev) {
    editing = el; editOrig = cleanHTML(el);
    el.setAttribute('contenteditable', 'true');
    el.focus();
    const s = win.getSelection();
    const r = ev && doc.caretRangeFromPoint ? doc.caretRangeFromPoint(ev.clientX, ev.clientY) : null;
    if (r) { s.removeAllRanges(); s.addRange(r); } else { const rr = doc.createRange(); rr.selectNodeContents(el); s.removeAllRanges(); s.addRange(rr); }
    drawSel(); hov = null; drawHover();
    $('stLeft').textContent = 'Đang sửa chữ · Enter: xuống dòng · Esc hoặc nhấp ra ngoài: xong';
  }
  function commitEdit() {
    if (!editing) return;
    const el = editing; editing = null;
    el.removeAttribute('contenteditable');
    try { win.getSelection().removeAllRanges(); } catch {}
    $('stLeft').textContent = 'Nhấp để chọn · Nhấp đúp để sửa chữ · Kéo để di chuyển · Delete để xoá';
    const html = cleanHTML(el);
    drawSel();
    const s = srcOf(el);
    if (html !== editOrig) op([{ op: 'text', id: idOf(el), html, expect: s ? s[0] : undefined }], { reload: true, selectAfter: idOf(el) });
  }

  // ───────────── gửi thao tác ─────────────
  function op(ops, o = {}) {
    queue = queue.then(async () => {
      const r = await hp.edit.ops(file, ops, srcMap && srcMap.v);
      if (!r.ok) { toast(r.error, true); loadSlide(idx, idOf(sel)); return r; }
      if (srcMap && r.v) { srcMap.v = r.v; Object.assign(srcMap.e, r.src || {}); }
      if (r.changed) saved();
      if (o.reload || r.structural) loadSlide(idx, r.selectId ?? o.selectAfter ?? null);
      updateHistory();
      return r;
    });
    return queue;
  }
  let pend = null;
  function commitStyle(el, set) {
    if (pend && pend.el !== el) flushStyle();
    if (!pend) pend = { el, set: {} };
    Object.assign(pend.set, set);
    clearTimeout(pend.t); pend.t = setTimeout(flushStyle, 400);
  }
  function flushStyle() {
    if (!pend) return;
    const p = pend; pend = null; clearTimeout(p.t);
    op([{ op: 'style', id: idOf(p.el), set: p.set }]);
  }
  function liveStyle(el, set) {
    for (const [k, v] of Object.entries(set)) { if (v == null || v === '') el.style.removeProperty(k); else el.style.setProperty(k, v); }
    drawSel(); commitStyle(el, set);
  }
  async function updateHistory() {
    if (!file) return;
    const r = await hp.edit.history(file);
    $('bUndo').disabled = !(r.ok && r.undo); $('bRedo').disabled = !(r.ok && r.redo);
  }
  async function undo(redo) {
    commitEdit(); flushStyle(); await queue;
    const r = await (redo ? hp.edit.redo(file) : hp.edit.undo(file));
    if (!r.ok) return toast(r.error, true);
    if (!r.changed) return toast(redo ? 'Không còn gì để làm lại' : 'Không còn gì để hoàn tác');
    saved(); loadSlide(idx, idOf(sel));
  }

  // ───────────── phím tắt ─────────────
  function onKey(e) {
    const mod = e.metaKey || e.ctrlKey, k = e.key;
    if (editing) {
      if (k === 'Escape') { e.preventDefault(); commitEdit(); }
      else if (k === 'Enter' && !mod) { e.preventDefault(); doc.execCommand('insertLineBreak'); }
      return;
    }
    if (mod && (k === 'z' || k === 'Z')) { e.preventDefault(); undo(e.shiftKey); return; }
    if (mod && (k === 'y' || k === 'Y')) { e.preventDefault(); undo(true); return; }
    if (mod && (k === 'd' || k === 'D')) { e.preventDefault(); if (sel) op([{ op: 'duplicate', id: idOf(sel) }]); return; }
    if (mod && (k === 's' || k === 'S')) { e.preventDefault(); flushStyle(); toast('Mọi thay đổi đã tự lưu'); return; }
    if (mod) return;
    if ((k === 'Delete' || k === 'Backspace') && sel) { e.preventDefault(); removeSel(); return; }
    if (k === 'Escape') { e.preventDefault(); select(sel ? parentHp(sel) : null); return; }
    if (k === 'Enter' && sel && textEditable(sel)) { e.preventDefault(); startEdit(sel); return; }
    if ((k === 'p' || k === 'P') && !sel) { preview(); return; }
    if (k.startsWith('Arrow')) {
      e.preventDefault();
      if (!sel) { if (k === 'ArrowDown' || k === 'ArrowRight') loadSlide(idx + 1); else loadSlide(idx - 1); return; }
      const s = e.shiftKey ? 10 : 1, t = parseT(sel);
      if (k === 'ArrowLeft') t[0] -= s; if (k === 'ArrowRight') t[0] += s; if (k === 'ArrowUp') t[1] -= s; if (k === 'ArrowDown') t[1] += s;
      liveStyle(sel, { translate: t[0] || t[1] ? `${px(t[0])} ${px(t[1])}` : null }); syncFields();
    }
    if ((k === 'PageDown') && !sel) loadSlide(idx + 1);
    if ((k === 'PageUp') && !sel) loadSlide(idx - 1);
  }
  addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return;
    onKey(e);
  });
  function removeSel() {
    if (!sel) return;
    const next = parentHp(sel);
    op([{ op: 'remove', id: idOf(sel) }], { selectAfter: null });
    sel = null; void next;
  }

  // ───────────── xem hiệu ứng ─────────────
  let previewEnd = null;
  function preview() {
    if (!doc || previewing) return;
    commitEdit(); flushStyle();
    const st = doc.querySelector('style[data-hpedit]');
    const txt = st && st.textContent;
    // 1) về trạng thái "chưa hiện" ngay lập tức (vẫn đang tắt transition)
    doc.body.classList.remove('go');
    void doc.body.offsetWidth;
    // 2) bật lại transition + chuyển động lặp rồi phát
    if (st) st.textContent = '[contenteditable=true]{outline:none}aside.notes{display:none!important}';
    previewing = true; drawSel(); drawHover();
    const t = (v, i) => { const a = String(v).split(','); return parseFloat(a[Math.min(i, a.length - 1)]) * (/ms/.test(a[0]) ? 1 : 1000) || 0; };
    let longest = 2200;
    doc.querySelectorAll('[data-a], .bar-fill, .draw').forEach(el => {
      const cs = win.getComputedStyle(el); let m = 0;
      cs.transitionDuration.split(',').forEach((_, i) => { m = Math.max(m, t(cs.transitionDelay, i) + t(cs.transitionDuration, i)); });
      longest = Math.max(longest, m + 300);
    });
    doc.querySelectorAll('[data-count]').forEach(el => {
      const st0 = el.hasAttribute('data-start') ? +el.getAttribute('data-start') * 1000 : (+(el.getAttribute('data-delay') || 0)) * 90 + 350;
      longest = Math.max(longest, st0 + (el.hasAttribute('data-dur') ? +el.getAttribute('data-dur') * 1000 : 1600) + 300);
    });
    longest = Math.min(longest, 45000);
    requestAnimationFrame(() => { if (typeof win.replay === 'function') win.replay(); else { doc.body.classList.add('go'); win.postMessage({ deck: 'play' }, '*'); } });
    $('stLeft').textContent = 'Đang xem hiệu ứng… (nhấp vào slide để dừng)';
    const stop = () => {
      clearTimeout(stop.t); previewEnd = null;
      if (st && st.isConnected) st.textContent = txt;
      if (doc) doc.body.classList.add('go');
      previewing = false; drawSel();
      $('stLeft').textContent = 'Nhấp để chọn · Nhấp đúp để sửa chữ · Kéo để di chuyển · Delete để xoá';
    };
    stop.t = setTimeout(stop, longest);
    previewEnd = stop;
  }

  // ───────────── bảng thuộc tính ─────────────
  const ANIMS = [['', 'Không có'], ['up', 'Trượt lên'], ['down', 'Trượt xuống'], ['left', 'Từ trái vào'], ['right', 'Từ phải vào'], ['fade', 'Hiện dần'],
    ['zoom', 'Phóng to'], ['pop', 'Nảy ra'], ['blur', 'Rõ dần'], ['rise', 'Nhô lên 3D'], ['wipe', 'Quét ngang']];
  const TRANS = [['', 'Mờ dần (mặc định)'], ['slide', 'Trượt sang'], ['zoom', 'Phóng to'], ['none', 'Không hiệu ứng']];
  const VARS = ['--navy', '--teal', '--teal-2', '--mint', '--mint-2', '--mint-soft', '--clay', '--gold', '--sky', '--plum', '--red', '--ink', '--muted', '--paper'];
  function palette() {
    const cs = win ? win.getComputedStyle(doc.documentElement) : null;
    const out = [];
    if (cs) for (const v of VARS) { const c = cs.getPropertyValue(v).trim(); if (c) out.push([`var(${v})`, c]); }
    out.push(['#ffffff', '#ffffff'], ['#000000', '#000000']);
    return out;
  }
  const rgbHex = c => { const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c || ''); return m ? '#' + [m[1], m[2], m[3]].map(n => (+n).toString(16).padStart(2, '0')).join('') : '#000000'; };
  function colorRow(prop, cur, allowNone) {
    return `<div class="colors" data-color="${prop}">${allowNone ? '<button class="sw none" data-v="" title="Không màu"></button>' : ''}${palette().map(([v, c]) =>
      `<button class="sw" data-v="${esc(v)}" title="${esc(v)}" style="background:${esc(c)}"></button>`).join('')}<input type="color" value="${rgbHex(cur)}" title="Màu tuỳ chọn"></div>`;
  }
  const fld = (label, inner, cls = '') => `<label class="fld ${cls}"><span>${label}</span>${inner}</label>`;
  const num = (key, val, ph, extra = '') => `<input type="number" data-k="${key}" value="${esc(val)}" placeholder="${esc(ph)}" ${extra}>`;

  function renderInspector() {
    const el = $('inspector');
    if (!doc) { el.innerHTML = '<div class="empty">Đang tải…</div>'; return; }
    if (!sel) { el.innerHTML = slidePanel(); bindSlidePanel(); return; }
    const cs = win.getComputedStyle(sel), t = parseT(sel), r = slideRect(sel);
    const isImg = sel.tagName === 'IMG', txt = textEditable(sel);
    const cnt = sel.matches('[data-count]') ? sel : sel.querySelector('[data-count]');
    const cfg = sel.matches('[data-cfg]') ? sel : null;
    let h = `<div class="sec"><div class="head1"><b>${friendly(sel)}</b><code title="${esc(sel.className)}">&lt;${sel.tagName.toLowerCase()}${sel.className ? ' .' + esc(String(sel.className).split(/\s+/).join('.')) : ''}&gt;</code></div>
      <div class="btns">
        ${parentHp(sel) ? '<button class="btn" data-act="parent" title="Esc">↖ Khối cha</button>' : ''}
        ${txt ? '<button class="btn" data-act="edit" title="Enter / nhấp đúp">✎ Sửa chữ</button>' : ''}
        <button class="btn" data-act="dup" title="Ctrl/⌘D">⧉ Nhân bản</button>
        <button class="btn danger" data-act="del" title="Delete">🗑 Xoá</button>
      </div></div>`;
    if (scriptText(sel)) h += `<div class="sec"><p class="tip">Chữ trong khối này do <b>script của slide</b> tạo ra khi chạy (ví dụ hiệu ứng gõ chữ, chữ đổi theo ảnh), nên không sửa trực tiếp ở đây. Vẫn chỉnh được vị trí, màu, hiệu ứng.</p></div>`;
    if (cfg) h += `<div class="sec"><p class="tip">Chữ này lấy từ cấu hình chung <b>DECK.${esc(cfg.getAttribute('data-cfg'))}</b> trong <code>assets/config.js</code>, sửa ở đó để đổi trên mọi slide.</p></div>`;
    h += `<div class="sec"><h4>Vị trí & kích thước <button data-act="resetpos">Đặt lại</button></h4><div class="grid2">
      ${fld('Dịch ngang X', num('tx', Math.round(t[0]), '0'))}${fld('Dịch dọc Y', num('ty', Math.round(t[1]), '0'))}
      ${fld('Rộng', num('width', parseFloat(sel.style.width) || '', Math.round(r.w)))}${fld('Cao', num('height', parseFloat(sel.style.height) || '', Math.round(r.h)))}
      ${fld('Lớp (z-index)', num('z-index', sel.style.zIndex || '', cs.zIndex === 'auto' ? 'auto' : cs.zIndex, 'step="1"'))}
      <div class="fld"><span>Thứ tự lớp</span><div class="btns"><button class="btn" data-act="zup" title="Đưa lên trước">▲ Lên</button><button class="btn" data-act="zdown" title="Đưa xuống sau">▼ Xuống</button></div></div>
    </div></div>`;
    if (!isImg) h += `<div class="sec"><h4>Chữ</h4><div class="grid2">
      ${fld('Cỡ chữ (px)', num('font-size', parseFloat(sel.style.fontSize) || '', Math.round(parseFloat(cs.fontSize))))}
      ${fld('Độ đậm', `<select data-k="font-weight">${['', '400', '500', '600', '700', '800'].map(w => `<option value="${w}" ${sel.style.fontWeight === w ? 'selected' : ''}>${w || 'Mặc định (' + cs.fontWeight + ')'}</option>`).join('')}</select>`)}
      ${fld('Giãn dòng', num('line-height', sel.style.lineHeight || '', (parseFloat(cs.lineHeight) / parseFloat(cs.fontSize) || 1.4).toFixed(2), 'step="0.05" min="0.8" max="3"'))}
      ${fld('Căn lề', `<div class="seg" data-seg="text-align">${[['left', '⟸'], ['center', '≡'], ['right', '⟹']].map(([v, l]) => `<button data-v="${v}" class="${cs.textAlign === v || (v === 'left' && cs.textAlign === 'start') ? 'on' : ''}">${l}</button>`).join('')}</div>`)}
      ${fld('Màu chữ', colorRow('color', cs.color), 'full')}
    </div></div>`;
    h += `<div class="sec"><h4>Nền & viền</h4><div class="grid2">
      ${fld('Màu nền', colorRow('background', cs.backgroundColor, true), 'full')}
      ${fld('Bo góc (px)', num('border-radius', parseFloat(sel.style.borderRadius) || '', Math.round(parseFloat(cs.borderTopLeftRadius)) || 0))}
      ${fld('Độ mờ (%)', num('opacity', sel.style.opacity ? Math.round(sel.style.opacity * 100) : '', 100, 'min="0" max="100" step="5"'))}
    </div></div>`;
    if (isImg) h += `<div class="sec"><h4>Ảnh</h4><div class="btns"><button class="btn" data-act="img">🖼 Thay ảnh…</button></div><div class="grid2" style="margin-top:10px">
      ${fld('Cách vừa khung', `<select data-k="object-fit">${[['', 'Mặc định'], ['cover', 'Phủ kín (cắt bớt)'], ['contain', 'Vừa trọn ảnh']].map(([v, l]) => `<option value="${v}" ${sel.style.objectFit === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`, 'full')}
    </div></div>`;
    else if (!txt) h += `<div class="sec"><h4>Ảnh</h4><div class="btns"><button class="btn" data-act="img">🖼 Đặt ảnh vào khối…</button></div></div>`;
    h += motionPanel(sel, cs, cnt);
    h += `<div class="sec"><h4>Component</h4><div id="saveComp"><button class="btn wide" data-act="savecomp">＋ Lưu khối này thành component</button></div></div>`;
    h += `<div class="sec"><h4>Nâng cao</h4><div class="grid2">
      ${fld('Class', `<input type="text" data-attr="class" value="${esc(srcOf(sel) ? srcOf(sel)[1] : sel.getAttribute('class') || '')}">`, 'full')}
      ${fld('CSS inline', `<textarea class="code" data-attr="style">${esc(srcOf(sel) ? srcOf(sel)[2] : sel.getAttribute('style') || '')}</textarea>`, 'full')}
    </div></div>`;
    el.innerHTML = h;
    bindElementPanel();
  }

  // ───────────── chuyển động ─────────────
  const EASES = [['', 'Mặc định'], ['cubic-bezier(.2,.7,.2,1)', 'Mượt, chậm dần'], ['ease-in-out', 'Êm hai đầu'], ['linear', 'Đều'],
    ['ease-in', 'Nhanh dần'], ['cubic-bezier(.3,1.6,.5,1)', 'Nảy nhẹ'], ['cubic-bezier(.68,-0.55,.27,1.55)', 'Bật lò xo']];
  const LOOPS = [['kb', 'Phóng chậm (ảnh nền)'], ['bob', 'Nhấp nhô'], ['pulse', 'Nhịp sáng'], ['spin-slow', 'Xoay chậm']];
  /** Bộ slide hỗ trợ những gì: hệ data-a, lớp chuyển động lặp, phiên bản deck.js. */
  function detectCaps() {
    const sels = [];
    for (const sh of doc.styleSheets) {
      if (sh.ownerNode && sh.ownerNode.hasAttribute && sh.ownerNode.hasAttribute('data-hpedit')) continue;
      let rules; try { rules = sh.cssRules; } catch { continue; }
      for (const r of rules) if (r.selectorText) sels.push(r.selectorText);
    }
    const all = sels.join(' , ');
    return {
      dataA: /\[data-a/.test(all),
      loops: LOOPS.filter(([c]) => new RegExp('\\.' + c.replace('-', '\\-') + '(?![\\w-])').test(all)),
      runtime: +(win.DECK_RUNTIME || 1),
    };
  }
  const sec2 = s => (s ? (+parseFloat(s).toFixed(2)) : '');
  function motionPanel(el, cs, cnt) {
    const a = el.getAttribute('data-a') || '';
    const timed = a || el.matches('.bar-fill, .draw');
    const st = el.style;
    const order = st.getPropertyValue('--d').trim();
    const autoDelay = (+(order || cs.getPropertyValue('--d') || 0)) * 0.09 + (a ? 0.12 : 0.4);
    const defDur = el.matches('.bar-fill, .draw') ? 1.6 : 0.8;
    let h = '';
    if (caps.dataA || a) {
      h += `<div class="sec"><h4>Xuất hiện <button data-act="preview">▶ Xem thử</button></h4><div class="grid2">
        ${fld('Kiểu', `<select data-anim>${ANIMS.map(([v, l]) => `<option value="${v}" ${a === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`, 'full')}`;
    } else if (timed) h += `<div class="sec"><h4>Chạy dần <button data-act="preview">▶ Xem thử</button></h4><div class="grid2">`;
    if (timed) h += `
        ${fld('Thứ tự', num('--d', order, '0', 'min="0" max="40" step="1"'))}
        ${fld('Bắt đầu sau (giây)', num('transition-delay', sec2(st.transitionDelay), autoDelay.toFixed(2), 'min="0" max="30" step="0.05"'))}
        ${fld('Thời lượng (giây)', num('transition-duration', sec2(st.transitionDuration), defDur, 'min="0.05" max="10" step="0.1"'))}
        ${fld('Kiểu chuyển động', `<select data-k="transition-timing-function">${EASES.map(([v, l]) => `<option value="${esc(v)}" ${st.transitionTimingFunction === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}`;
    if (caps.dataA || a || timed) h += `</div>${timed ? '<p class="tip" style="margin-top:8px">Để trống “Bắt đầu sau” thì tính theo thứ tự (mỗi bậc 0,09 giây).</p>' : ''}</div>`;
    if (!caps.dataA && !a && !timed) h += `<div class="sec"><h4>Xuất hiện</h4><p class="tip">Bộ slide này không dùng hệ hiệu ứng <code>data-a</code> nên không đặt hiệu ứng xuất hiện ở đây được.</p></div>`;
    h += `<div class="sec"><h4>Mở từng bước (khi bấm Next)</h4><div class="grid2">
      ${fld('Bước hiện (data-step)', `<input type="number" data-step-attr value="${esc(el.getAttribute('data-step') ?? '')}" placeholder="0 (hiện ngay)" min="0" max="50" step="1">`, 'full')}
    </div></div>`;
    if (cnt) {
      const g = k => esc(cnt.getAttribute(k) ?? '');
      h += `<div class="sec"><h4>Nhảy số <button data-act="preview">▶ Xem thử</button></h4><div class="grid2">
        ${fld('Giá trị', `<input type="number" data-ca="data-count" value="${g('data-count')}" step="any">`)}
        ${fld('Số chữ số lẻ', `<input type="number" data-ca="data-dec" value="${g('data-dec')}" placeholder="0" min="0" max="4">`)}`;
      if (caps.runtime >= 2) h += `
        ${fld('Thời gian chạy (giây)', `<input type="number" data-ca="data-dur" value="${g('data-dur')}" placeholder="1.6" min="0" max="20" step="0.1">`)}
        ${fld('Bắt đầu sau (giây)', `<input type="number" data-ca="data-start" value="${g('data-start')}" placeholder="${(((+cnt.getAttribute('data-delay') || 0) * 90 + 350) / 1000).toFixed(2)}" min="0" max="30" step="0.05">`)}
        ${fld('Chữ đứng trước', `<input type="text" data-ca="data-prefix" value="${g('data-prefix')}" placeholder="vd: +">`)}
        ${fld('Chữ đứng sau', `<input type="text" data-ca="data-suffix" value="${g('data-suffix')}" placeholder="vd: %">`)}
        <label class="check full"><input type="checkbox" data-cgroup ${cnt.getAttribute('data-group') === '0' ? '' : 'checked'}> Có dấu chấm ngăn hàng nghìn (1.234)</label>`;
      h += `</div>${caps.runtime >= 2 ? '' : '<p class="tip" style="margin-top:8px">Bộ slide dùng <code>deck.js</code> đời cũ: chỉ chỉnh được giá trị và số lẻ. Chép <code>assets/deck.js</code> mới từ mẫu để có thêm thời gian chạy, chữ trước/sau.</p>'}</div>`;
    }
    if (caps.loops.length) {
      const curLoop = (caps.loops.find(([c]) => el.classList.contains(c)) || [''])[0];
      const ad = st.animationDuration;
      h += `<div class="sec"><h4>Chuyển động lặp</h4><div class="grid2">
        ${fld('Kiểu', `<select data-loop>${[['', 'Không'], ...caps.loops].map(([v, l]) => `<option value="${v}" ${curLoop === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
        ${curLoop ? fld('Một vòng (giây)', num('animation-duration', sec2(ad), sec2(cs.animationDuration) || '', 'min="0.2" max="120" step="0.5"')) : ''}
      </div><p class="tip" style="margin-top:8px">Trong trình sửa chuyển động lặp tạm dừng cho dễ chọn; bấm <b>Xem hiệu ứng</b> để xem.</p></div>`;
    }
    return h;
  }

  function syncFields() {
    if (!sel) return;
    const t = parseT(sel), q = k => $('inspector').querySelector(`[data-k="${k}"]`);
    if (q('tx')) q('tx').value = Math.round(t[0]);
    if (q('ty')) q('ty').value = Math.round(t[1]);
    if (q('width') && sel.style.width) q('width').value = parseFloat(sel.style.width);
    if (q('height') && sel.style.height) q('height').value = parseFloat(sel.style.height);
  }

  function bindElementPanel() {
    const P = $('inspector'), el = sel;
    P.querySelectorAll('[data-act]').forEach(b => b.onclick = () => act(b.dataset.act));
    P.querySelectorAll('input[data-k],select[data-k]').forEach(inp => {
      // rời ô: hiện lại giá trị đã giới hạn (vd nhập 99 giây → 10)
      if (inp.type === 'number') inp.addEventListener('change', () => {
        if (inp.value === '') return;
        const n = +inp.value, lo = inp.min !== '' ? +inp.min : -Infinity, hi = inp.max !== '' ? +inp.max : Infinity;
        if (isFinite(n) && (n < lo || n > hi)) { inp.value = String(Math.max(lo, Math.min(hi, n))); inp.dispatchEvent(new Event('input')); }
      });
      inp.addEventListener('input', () => {
        const k = inp.dataset.k, v = inp.value;
        if (k === 'tx' || k === 'ty') {
          const t = parseT(el); const n = parseFloat(v) || 0; if (k === 'tx') t[0] = n; else t[1] = n;
          return liveStyle(el, { translate: t[0] || t[1] ? `${px(t[0])} ${px(t[1])}` : null });
        }
        const unit = { width: 'px', height: 'px', 'font-size': 'px', 'border-radius': 'px', 'transition-duration': 's', 'transition-delay': 's', 'animation-duration': 's' }[k] || '';
        const lim = { 'transition-duration': [0.05, 10], 'transition-delay': [0, 30], 'animation-duration': [0.2, 120], '--d': [0, 40] }[k];
        let val = v === '' ? null : (lim ? String(Math.max(lim[0], Math.min(lim[1], +v || 0))) : v) + unit;
        if (inp.tagName === 'SELECT') val = v || null;
        if (k === 'opacity') val = v === '' ? null : String(Math.max(0, Math.min(100, +v)) / 100);
        const set = { [k]: val };
        if ((k === 'width' || k === 'height') && el.tagName === 'IMG' && val) set['max-width'] = 'none';
        if (k === 'z-index' && val !== null && win.getComputedStyle(el).position === 'static') set.position = 'relative';
        liveStyle(el, set);
      });
    });
    P.querySelectorAll('.seg').forEach(sg => sg.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      sg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      liveStyle(el, { [sg.dataset.seg]: b.dataset.v });
    });
    P.querySelectorAll('.colors').forEach(row => {
      const prop = row.dataset.color;
      row.onclick = e => { const b = e.target.closest('.sw'); if (b) liveStyle(el, { [prop]: b.dataset.v || null }); };
      row.querySelector('input[type=color]').addEventListener('input', e => liveStyle(el, { [prop]: e.target.value }));
    });
    const an = P.querySelector('[data-anim]');
    if (an) an.onchange = () => { const v = an.value; if (v) el.setAttribute('data-a', v); else el.removeAttribute('data-a'); op([{ op: 'attr', id: idOf(el), name: 'data-a', value: v || null }]).then(() => preview()); };
    const cntEl = el.matches('[data-count]') ? el : el.querySelector('[data-count]');
    if (cntEl) {
      const setA = (name, value) => { if (value == null) cntEl.removeAttribute(name); else cntEl.setAttribute(name, value); return { op: 'attr', id: idOf(cntEl), name, value }; };
      P.querySelectorAll('[data-ca]').forEach(inp => inp.onchange = () => {
        const name = inp.dataset.ca; let v = inp.type === 'text' ? inp.value : inp.value.trim();
        if (inp.type === 'number' && v !== '') {
          const lim = { 'data-dec': [0, 4], 'data-dur': [0, 20], 'data-start': [0, 30] }[name];
          let n = +v; if (!isFinite(n)) n = 0; if (lim) n = Math.max(lim[0], Math.min(lim[1], n)); if (name === 'data-dec') n = Math.round(n);
          v = String(n); inp.value = v;
        }
        if (name === 'data-count' && v === '') v = '0';
        op([setA(name, v === '' ? null : v)]).then(() => preview());
      });
      const cg = P.querySelector('[data-cgroup]');
      if (cg) cg.onchange = () => op([setA('data-group', cg.checked ? null : '0')]).then(() => preview());
    }
    const lp = P.querySelector('[data-loop]');
    if (lp) lp.onchange = () => {
      const names = caps.loops.map(([c]) => c);
      names.forEach(c => el.classList.remove(c)); if (lp.value) el.classList.add(lp.value);
      op([{ op: 'class', id: idOf(el), remove: names, add: lp.value ? [lp.value] : [] }, ...(lp.value ? [] : [{ op: 'style', id: idOf(el), set: { 'animation-duration': null } }])]).then(() => renderInspector());
    };
    const stAttr = P.querySelector('[data-step-attr]');
    if (stAttr) stAttr.onchange = () => {
      const n = Math.max(0, Math.min(50, Math.round(Number(stAttr.value) || 0)));
      const v = !stAttr.value.trim() || n === 0 ? null : String(n);
      if (v) el.setAttribute('data-step', v); else el.removeAttribute('data-step');
      stAttr.value = v || '';
      op([{ op: 'attr', id: idOf(el), name: 'data-step', value: v }]);
    };
    P.querySelectorAll('[data-attr]').forEach(inp => inp.onchange = () => {
      op([{ op: 'attr', id: idOf(el), name: inp.dataset.attr, value: inp.value.trim() || null }], { reload: true, selectAfter: idOf(el) });
    });
  }

  async function act(a) {
    const el = sel;
    switch (a) {
      case 'parent': return select(parentHp(el));
      case 'edit': return startEdit(el);
      case 'dup': return op([{ op: 'duplicate', id: idOf(el) }]);
      case 'del': return removeSel();
      case 'preview': return preview();
      case 'resetpos': return liveStyle(el, { translate: null, width: null, height: null, 'max-width': null }), renderInspector();
      case 'zup':
      case 'zdown': {
        const cs = win.getComputedStyle(el);
        const cur = parseInt(cs.zIndex, 10) || 0;
        const nz = a === 'zup' ? cur + 1 : cur - 1;
        const set = { 'z-index': String(nz) };
        if (cs.position === 'static') set.position = 'relative';
        liveStyle(el, set);
        return renderInspector();
      }
      case 'img': return pickImage('replace');
      case 'savecomp': {
        $('saveComp').innerHTML = `<div class="fld"><span>Tên component</span><input type="text" id="compName" value="${esc(friendly(el))}"></div>
          <div class="btns" style="margin-top:8px"><button class="btn acc" id="compOk">Lưu</button><button class="btn" id="compCancel">Huỷ</button></div>`;
        $('compName').focus(); $('compName').select();
        $('compCancel').onclick = () => renderInspector();
        const save = async () => {
          flushStyle(); await queue;
          const r = slideRect(el);
          const res = await hp.edit.saveComponent({ rel: file, id: idOf(el), name: $('compName').value.trim(), w: r.w, h: r.h, css: collectCss(el) });
          if (!res.ok) return toast(res.error, true);
          toast('Đã lưu component “' + res.item.name + '”'); renderInspector(); loadComps(); switchTab('comps');
        };
        $('compOk').onclick = save;
        $('compName').onkeydown = e => { if (e.key === 'Enter') save(); };
      }
    }
  }
  // CSS riêng của slide áp vào khối (để component mang sang slide khác vẫn đúng)
  function collectCss(el) {
    const out = [];
    for (const s of doc.querySelectorAll('style')) {
      if (s.hasAttribute('data-hpedit') || s.hasAttribute('data-hp')) continue;
      let rules; try { rules = s.sheet.cssRules; } catch { continue; }
      for (const r of rules) {
        if (!r.selectorText) continue;
        const sels = r.selectorText.split(',').map(x => x.trim());
        const hit = sels.some(x => { const base = x.replace(/:{1,2}(hover|focus|active|before|after|first-child|last-child|nth-child\([^)]*\))/g, '') || '*'; try { return el.matches(base) || el.querySelector(base) || el.matches(base.replace(/^\.go\s+/, '')) || el.querySelector(base.replace(/^\.go\s+/, '')); } catch { return false; } });
        if (hit) out.push(r.cssText);
      }
    }
    return out.join('\n');
  }

  // ───────────── cài đặt slide (khi không chọn gì) ─────────────
  function slidePanel() {
    const s = deck.slides[idx], st = stageEl();
    const dark = st && st.classList.contains('dark'), nofoot = st && st.hasAttribute('data-nofoot');
    return `<div class="sec"><div class="head1"><b>Slide ${idx + 1}</b><code>${esc(file)}</code></div>
      <div class="btns"><button class="btn" data-sact="dup">⧉ Nhân bản slide</button><button class="btn danger" data-sact="del">🗑 Xoá slide</button></div></div>
      <div class="sec"><h4>Thông tin</h4><div class="grid2">
        ${fld('Tiêu đề slide', `<input type="text" id="sTitle" value="${esc(s.title)}">`, 'full')}
        ${fld('Ghi chú người nói', `<textarea id="sNotes" placeholder="Chỉ hiện trên màn người trình bày">${esc(s.notes || '')}</textarea>`, 'full')}
      </div></div>
      <div class="sec"><h4>Chuyển slide</h4><div class="grid2">
        ${fld('Hiệu ứng khi chuyển tới slide này', `<select id="sTrans">${TRANS.map(([v, l]) => `<option value="${v}" ${(s.transition || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`, 'full')}
        ${fld('Thời lượng (giây)', `<input type="number" id="sTransDur" value="${s.transitionDuration || ''}" placeholder="${s.transition === 'slide' || s.transition === 'zoom' ? '0.6' : '0.45'}" min="0.1" max="5" step="0.05">`)}
      </div></div>
      ${st ? `<div class="sec"><h4>Nền slide</h4>
        <label class="check"><input type="checkbox" id="sDark" ${dark ? 'checked' : ''}> Nền tối</label>
        <label class="check"><input type="checkbox" id="sFoot" ${nofoot ? '' : 'checked'}> Hiện chân trang (tên bài + số trang)</label>
        <div class="fld" style="margin-top:10px"><span>Màu nền riêng</span>${colorRow('background', win.getComputedStyle(st).backgroundColor, true)}</div>
      </div>` : ''}
      <div class="sec"><p class="tip"><b>Mẹo:</b> nhấp một khối để chọn; nhấp đúp vào chữ để sửa; giữ Ctrl/⌘ khi nhấp để chọn thẳng phần tử bên trong; giữ Shift khi kéo để đi thẳng hàng; mũi tên để dịch 1px (Shift: 10px).</p></div>`;
  }
  function bindSlidePanel() {
    const P = $('inspector'), st = stageEl();
    const meta = (k, v) => hp.edit.slides('meta', { i: idx, [k]: v }).then(r => { if (!r.ok) toast(r.error, true); else saved(); });
    const t = $('sTitle'); if (t) t.onchange = () => meta('title', t.value.trim());
    const n = $('sNotes'); if (n) n.onchange = () => meta('notes', n.value.trim());
    const tr = $('sTrans'); if (tr) tr.onchange = () => meta('transition', tr.value || null);
    const td = $('sTransDur'); if (td) td.onchange = () => { const n = +td.value; meta('transitionDuration', n > 0 ? Math.min(5, Math.max(0.1, n)) : null); };
    const dk = $('sDark'); if (dk) dk.onchange = () => { st.classList.toggle('dark', dk.checked); op([{ op: 'class', id: idOf(st), [dk.checked ? 'add' : 'remove']: ['dark'] }]); };
    const ft = $('sFoot'); if (ft) ft.onchange = () => op([{ op: 'attr', id: idOf(st), name: 'data-nofoot', value: ft.checked ? null : '' }], { reload: true });
    P.querySelectorAll('.colors').forEach(row => {
      row.onclick = e => { const b = e.target.closest('.sw'); if (b) liveStyle(st, { background: b.dataset.v || null }); };
      row.querySelector('input[type=color]').addEventListener('input', e => liveStyle(st, { background: e.target.value }));
    });
    P.querySelectorAll('[data-sact]').forEach(b => b.onclick = () => slideAct(b.dataset.sact, idx));
  }
  async function slideAct(a, i) {
    commitEdit(); flushStyle(); await queue;
    let r;
    if (a === 'dup') r = await hp.edit.slides('duplicate', { i });
    else if (a === 'del') {
      if (deck.slides.length <= 1) return toast('Bộ slide phải còn ít nhất 1 slide', true);
      r = await hp.edit.slides('delete', { i });
      if (r.ok) toast('Đã xoá slide (bản gốc nằm trong .hp-backup)');
    }
    else if (a === 'add') r = await hp.edit.slides('add', { after: i });
    if (!r.ok) return toast(r.error, true);
    saved(); await deckUpdated; loadSlide(r.select);
  }

  // ───────────── danh sách slide ─────────────
  function renderList() {
    $('slideList').innerHTML = deck.slides.map((s, i) => `
      <div class="si${i === idx ? ' cur' : ''}" data-i="${i}" draggable="true" title="${esc(s.title)}">
        <div class="num">${i + 1}</div>
        <div class="th">${thumbs[i] ? `<img src="${thumbs[i]}" alt="">` : `<div class="ph">${esc(s.title)}</div>`}</div>
        <div class="ops"><button data-o="dup" title="Nhân bản"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V6a2 2 0 0 1 2-2h10"/></svg></button><button data-o="del" title="Xoá"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button></div>
      </div>`).join('');
    if (deck.live) $('slideList').querySelectorAll('.si').forEach(el => {
      const i = +el.dataset.i; if (!thumbs[i]) SlideView.mini(el.querySelector('.th'), deck.base + encodeURI(deck.slides[i].file), W, H);
    });
  }
  function markList() {
    $('slideList').querySelectorAll('.si').forEach(el => el.classList.toggle('cur', +el.dataset.i === idx));
    const c = $('slideList').querySelector('.si.cur'); if (c) c.scrollIntoView({ block: 'nearest' });
  }
  $('slideList').addEventListener('click', e => {
    const it = e.target.closest('.si'); if (!it) return;
    const o = e.target.closest('[data-o]');
    if (o) { e.stopPropagation(); return slideAct(o.dataset.o, +it.dataset.i); }
    if (+it.dataset.i !== idx) loadSlide(+it.dataset.i);
  });
  let dragI = null;
  $('slideList').addEventListener('dragstart', e => { const it = e.target.closest('.si'); if (!it) return; dragI = +it.dataset.i; it.classList.add('dragging'); e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData('text/x-hp-slide', it.dataset.i); });
  $('slideList').addEventListener('dragover', e => { const it = e.target.closest('.si'); if (dragI === null || !it) return; e.preventDefault(); $('slideList').querySelectorAll('.dragover').forEach(x => x.classList.remove('dragover')); it.classList.add('dragover'); });
  $('slideList').addEventListener('dragend', () => { dragI = null; $('slideList').querySelectorAll('.dragover,.dragging').forEach(x => x.classList.remove('dragover', 'dragging')); });
  $('slideList').addEventListener('drop', async e => {
    e.preventDefault(); const it = e.target.closest('.si'); if (dragI === null || !it) return;
    const from = dragI, to = +it.dataset.i; dragI = null;
    if (from === to) return renderList();
    const r = await hp.edit.slides('move', { from, to });
    if (!r.ok) return toast(r.error, true);
    saved(); await deckUpdated; loadSlide(r.select);
  });
  $('bAddSlide').onclick = () => slideAct('add', idx);

  // ───────────── thư viện component ─────────────
  function switchTab(t) {
    document.querySelectorAll('.tab[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    $('paneSlides').classList.toggle('on', t === 'slides'); $('paneComps').classList.toggle('on', t === 'comps');
    if (t === 'comps' && !comps.length) loadComps();
  }
  document.querySelectorAll('.tab[data-tab]').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
  async function loadComps() {
    const r = await hp.edit.components(); if (!r.ok) return toast(r.error, true);
    comps = r.list;
    const groups = [];
    for (const c of comps) { let g = groups.find(x => x.name === c.group); if (!g) groups.push(g = { name: c.group, items: [] }); g.items.push(c); }
    $('compList').innerHTML = groups.map(g => `<div class="cg">${esc(g.name)}</div><div class="cgrid">${g.items.map(c =>
      `<div class="ci" data-c="${esc(c.id)}" title="${esc(c.name)}"><div class="pv"></div><div class="nm">${esc(c.name)}</div>${c.builtin ? '' : '<button class="del" title="Xoá component">×</button>'}</div>`).join('')}</div>`).join('');
    $('compList').querySelectorAll('.ci').forEach(el => previewComp(el, comps.find(c => c.id === el.dataset.c)));
  }
  function previewComp(el, c) {
    const pv = el.querySelector('.pv'), f = document.createElement('iframe');
    const cw = Math.min(c.w, 640), w = cw + 60, k = Math.min((pv.clientWidth || 190) / w, 1);
    f.style.width = w + 'px'; f.style.height = Math.round(84 / k) + 'px'; f.style.transform = `scale(${k})`;
    f.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${location.origin}${deck.base}assets/deck.css"><style>html,body{margin:0;overflow:hidden;background:#f7f8f5}body{padding:0 30px;min-height:100vh;display:flex;align-items:center}[data-a]{opacity:1!important;transform:none!important;filter:none!important;clip-path:none!important}${c.css || ''}</style></head><body class="go"><div style="width:${cw}px">${c.html.replace(/<i data-i="[^"]*"><\/i>/g, '<span style="display:inline-block;width:26px;height:26px;border-radius:6px;background:currentColor;opacity:.35"></span>')}</div></body></html>`;
    pv.appendChild(f);
  }
  $('compList').addEventListener('click', async e => {
    const it = e.target.closest('.ci'); if (!it) return;
    if (e.target.closest('.del')) { const r = await hp.edit.deleteComponent(it.dataset.c); if (r.ok) loadComps(); return; }
    insertComp(it.dataset.c);
  });
  async function insertComp(cid, x, y) {
    if (!doc) return;
    commitEdit(); flushStyle(); await queue;
    const c = comps.find(k => k.id === cid) || { w: 800 };
    const st = stageEl(); if (!st) return toast('Slide này không có khung .stage để chèn', true);
    x = x ?? Math.round((W - c.w) / 2); y = y ?? 380;
    const r = await hp.edit.insertComponent(file, idOf(st), cid, x, y, srcMap && srcMap.v);
    if (!r.ok) return toast(r.error, true);
    saved(); loadSlide(idx, r.selectId); updateHistory();
  }
  $('bText').onclick = async () => { if (!comps.length) await loadComps(); insertComp('para', 140, 420); };

  // ───────────── ảnh ─────────────
  let pickMode = 'add';
  function pickImage(mode) { pickMode = mode; $('filePick').value = ''; $('filePick').click(); }
  $('bImage').onclick = () => pickImage('add');
  $('filePick').onchange = async () => {
    const f = $('filePick').files[0]; if (!f) return;
    commitEdit(); flushStyle(); await queue;
    const up = await hp.edit.upload(file, f.name, await f.arrayBuffer());
    if (!up.ok) return toast(up.error, true);
    const src = up.path;
    if (pickMode === 'replace' && sel) {
      if (sel.tagName === 'IMG') op([{ op: 'attr', id: idOf(sel), name: 'src', value: src }], { reload: true, selectAfter: idOf(sel) });
      else op([{ op: 'text', id: idOf(sel), html: `<img src="${src}" alt="" style="width:100%;height:100%;object-fit:cover;display:block">` }], { reload: true, selectAfter: idOf(sel) });
      return;
    }
    const st = stageEl(); if (!st) return toast('Slide này không có khung .stage để chèn', true);
    op([{ op: 'insert', id: idOf(st), html: `<img src="${src}" alt="" data-a="fade" style="position:absolute;left:640px;top:300px;width:640px;max-width:none;border-radius:16px">` }]);
  };

  // ───────────── nút thanh trên ─────────────
  $('bUndo').onclick = () => undo(false);
  $('bRedo').onclick = () => undo(true);
  $('bPreview').onclick = () => preview();
  $('bPlay').onclick = async () => { commitEdit(); flushStyle(); await queue; hp.cmd('start', idx); };
  $('bBack').onclick = async () => { commitEdit(); flushStyle(); await queue; if (WEB) location.href = '/'; else window.close(); };
  $('bZip').onclick = async () => {
    commitEdit(); flushStyle(); await queue;
    const r = await hp.edit.exportZip();
    if (!r.ok) return toast(r.error, true);
    if (!r.canceled) toast('Đã lưu ' + r.path);
  };
  canvas.addEventListener('mousedown', e => { if (e.target === canvas) { commitEdit(); select(null); } });

  // ───────────── sự kiện từ app ─────────────
  let deckUpdatedResolve; let deckUpdated = Promise.resolve();
  const armDeck = () => { deckUpdated = new Promise(r => { deckUpdatedResolve = r; setTimeout(r, 1500); }); };
  const _slides = hp.edit.slides;
  hp.edit = { ...hp.edit, slides: (a, b) => { armDeck(); return _slides(a, b); } };
  hp.on('deck', d => {
    if (!d) return;
    const prev = deck.slides.map(s => s.file).join('|');
    const other = d.base !== deck.base;   // trợ lý (hoặc màn chính) mở bộ slide khác
    const gone = !other && !d.slides.some(s => s.file === file);
    deck = d;
    if (!other && !gone) idx = d.slides.findIndex(s => s.file === file);
    if (d.slides.map(s => s.file).join('|') !== prev) thumbs = d.slides.map(() => null);
    renderList(); markList();
    if (!sel) renderInspector();
    $('docTitle').textContent = d.title;
    if (other || gone) { if (pend) { clearTimeout(pend.t); pend = null; } editing = null; sel = null; loadSlide(other ? 0 : idx); }
    if (deckUpdatedResolve) deckUpdatedResolve();
  });
  hp.on('thumb', (i, url) => {
    thumbs[i] = url;
    const th = $('slideList').querySelector(`.si[data-i="${i}"] .th`); if (th) th.innerHTML = `<img src="${url}" alt="">`;
  });
  hp.on('edited', f => {
    if (!deck.live) return;
    const i = deck.slides.findIndex(s => s.file === f);
    const fr = $('slideList').querySelector(`.si[data-i="${i}"] iframe.mini`);
    if (fr && fr.src) fr.src = fr.dataset.src + '?t=' + Date.now();
  });

  // Trợ lý AI vừa sửa slide: tải lại slide đang xem (trừ khi người dùng đang gõ dở trong slide).
  hp.on('ai-changed', ({ files }) => { if (files.includes(file) && !editing) loadSlide(idx, idOf(sel)); });

  // ───────────── khởi động ─────────────
  $('docTitle').textContent = deck.title;
  document.title = 'Chỉnh sửa — ' + deck.title;
  if (deck.zip) $('zipNote').hidden = false;
  renderList();
  fit();
  loadSlide(idx);
  window.__editor = { srcExpect: el => (srcOf(el) || [])[0], get sel() { return sel; }, get doc() { return doc; }, get file() { return file; }, get idx() { return idx; }, get slides() { return deck.slides; }, get selName() { return sel ? friendly(sel) : ''; }, clearSel() { select(null); }, get selHtml() { if (!sel) return ''; const c = sel.cloneNode(true); [c, ...c.querySelectorAll('[data-hp]')].forEach(x => x.removeAttribute('data-hp')); return c.outerHTML; }, async settle() { commitEdit(); flushStyle(); await queue; }, toast, select, op, loadSlide, preview, insertComp, startEdit, commitEdit, liveStyle, flushStyle, get queue() { return queue; }, chain, pick };
})();
