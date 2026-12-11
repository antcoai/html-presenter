/* =========================================================
   Runtime dùng chung cho mọi slide:
   - Co giãn khung 1920×1080 theo cửa sổ
   - Chèn icon (<i data-i="map"></i>), điền cấu hình (data-cfg)
   - Tự thêm chân trang + số trang theo SLIDES
   - Kích hoạt hiệu ứng, đếm số (data-count), parallax (data-par)
   - Điều hướng phím khi mở slide riêng lẻ
   ========================================================= */
(function () {
  const ICONS = {
    map:'<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
    store:'<path d="M3 9l1.2-5h15.6L21 9"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 12v9h14v-9"/><path d="M10 21v-5h4v5"/>',
    qr:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20.5h.01M17 20.5h4v-3"/>',
    search:'<circle cx="11" cy="11" r="7"/><path d="M20.5 20.5l-4.2-4.2"/>',
    route:'<circle cx="6" cy="19" r="2.6"/><path d="M8.6 19h8.9a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15.4"/><circle cx="18" cy="5" r="2.6"/>',
    phone:'<rect x="6" y="2" width="12" height="20" rx="2.6"/><path d="M11 18h2"/>',
    shield:'<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    chart:'<path d="M3 3v18h18"/><path d="M8 16v-5M13 16V8M18 16V6"/>',
    check:'<circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.5 2.5 5-5"/>',
    users:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.6a6.5 6.5 0 0 1 3.5 5.4"/>',
    gov:'<path d="M3 21h18M5 21V10M19 21V10M9.7 21V10M14.3 21V10"/><path d="M2 10l10-6 10 6z"/>',
    clipboard:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.8h6V4"/><path d="M9 13l2 2 4-4"/>',
    tag:'<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.4"/>',
    db:'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
    layers:'<path d="M12 2l10 5-10 5L2 7z"/><path d="M2 12l10 5 10-5"/><path d="M2 17l10 5 10-5"/>',
    cart:'<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.5 12h12l2-8H6"/>',
    truck:'<path d="M1 5h13v11H1z"/><path d="M14 9h4l3 3v4h-7"/><circle cx="5.5" cy="18" r="2"/><circle cx="17.5" cy="18" r="2"/>',
    globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    spark:'<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    wallet:'<rect x="2" y="6" width="20" height="14" rx="2"/><path d="M2 10h20M16 15h2"/>',
    bell:'<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    log:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><circle cx="12" cy="15" r="3"/><path d="M12 13.6V15l1 1"/>',
    lock:'<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    msg:'<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    cube:'<path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M12 22V12M21 7l-9 5-9-5"/>',
    arrow:'<path d="M5 12h14M13 6l6 6-6 6"/>',
    award:'<circle cx="12" cy="9" r="6"/><path d="M8.5 14L7 22l5-3 5 3-1.5-8"/>',
    zap:'<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    link:'<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    monitor:'<rect x="3" y="3" width="18" height="13" rx="2"/><path d="M8 21h8M12 16v5"/>',
    usercheck:'<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 11l2 2 4-4"/>',
    flag:'<path d="M4 22V4M4 4h13l-2 4 2 4H4"/>',
    file:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
    sync:'<path d="M21 12a9 9 0 0 1-15.5 6.3L3 16M3 12a9 9 0 0 1 15.5-6.3L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/>',
    eye:'<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    edit:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    home:'<path d="M3 11l9-8 9 8"/><path d="M5 9.5V21h14V9.5"/>',
    pin:'<path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
    wifi:'<path d="M2 8.8a15 15 0 0 1 20 0M5 12.6a10 10 0 0 1 14 0M8.5 16.4a5 5 0 0 1 7 0"/><path d="M12 20h.01"/>',
    grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    x:'<path d="M18 6L6 18M6 6l12 12"/>',
    refresh:'<path d="M3 12a9 9 0 0 1 15.5-6.3L21 8M21 3v5h-5"/>',
    star:'<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
    handshake:'<path d="M11 17l2 2a1.4 1.4 0 0 0 2-2"/><path d="M14 14l2.5 2.5a1.4 1.4 0 0 0 2-2l-3-3"/><path d="M3 7l4-3 5 3 3-2 6 4-3 5"/><path d="M3 7v6l7 7 1-1"/><path d="M12 7l-3 3a1.5 1.5 0 0 0 2 2l3-2"/>',
    video:'<rect x="2" y="6" width="14" height="12" rx="2"/><path d="M16 10l6-3v10l-6-3"/>',
    mic:'<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/>',
    camera:'<path d="M3 8a2 2 0 0 1 2-2h2l2-3h6l2 3h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="4"/>',
    heart:'<path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z"/>',
    scan:'<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>',
    translate:'<path d="M4 5h8M8 3v2M6 5c0 4 2 7 6 9M10 5c-1 4-3 7-6 9"/><path d="M13 21l4-10 4 10M14.5 17.5h5"/>',
    building:'<rect x="4" y="2" width="16" height="20" rx="1.5"/><path d="M9 22v-4h6v4M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01"/>'
  };
  window.ICONS = ICONS;
  const svgFor = n => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;

  const D = window.DECK || {}, S = window.SLIDES || [];
  const here = location.pathname.split('/').pop();
  const idx = S.findIndex(s => s.file === here);
  const inFrame = window.self !== window.top;
  const FINAL = /[?&]final\b/.test(location.search), EDIT = /[?&]hpedit\b/.test(location.search);
  if (FINAL) document.documentElement.classList.add('final');

  function build() {
    document.querySelectorAll('i[data-i]').forEach(el => { el.outerHTML = svgFor(el.dataset.i); });
    document.querySelectorAll('[data-cfg]').forEach(el => { if (D[el.dataset.cfg]) el.textContent = D[el.dataset.cfg]; });

    const stage = document.querySelector('.stage');
    if (stage && !stage.hasAttribute('data-nofoot')) {
      const f = document.createElement('div');
      f.className = 'foot';
      f.innerHTML = `<div class="brand"><i>${svgFor('store')}</i>${D.title || ''}</div>
        <div class="pg"><b>${String(idx + 1).padStart(2, '0')}</b> / ${String(S.length).padStart(2, '0')}</div>`;
      stage.appendChild(f);
    }
    fit();
  }

  function fit() {
    const st = document.querySelector('.stage'); if (!st) return;
    const s = Math.min(innerWidth / 1920, innerHeight / 1080);
    st.style.transform = `translate(-50%,-50%) scale(${s})`;
  }
  addEventListener('resize', fit);

  // Nhảy số: <span data-count="1234" data-dec="0" data-dur="1.6" data-start="0.5"
  //   data-prefix="+" data-suffix="%" data-group="0"></span>
  // (data-delay="N" — cách cũ: bắt đầu sau N×0,09 giây; data-start tính bằng giây, ưu tiên hơn)
  window.DECK_RUNTIME = 2;
  function countUp() {
    const final = /[?&]final\b/.test(location.search) ||
      (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    document.querySelectorAll('[data-count]').forEach(el => {
      const ds = el.dataset, end = parseFloat(ds.count);
      if (!isFinite(end)) return;
      const dec = Math.max(0, Math.min(4, +ds.dec || 0));
      const delay = ds.start != null && ds.start !== '' ? Math.max(0, +ds.start || 0) * 1000 : (+(ds.delay || 0)) * 90 + 350;
      const dur = ds.dur != null && ds.dur !== '' ? Math.max(0, +ds.dur || 0) * 1000 : 1600;
      const pre = ds.prefix || '', suf = ds.suffix || '';
      const fmt = v => pre + v.toLocaleString('vi-VN', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: ds.group !== '0' }) + suf;
      const run = el._cu = {};                       // phát lại: huỷ lượt đếm trước
      clearTimeout(el._cuT);
      if (final || dur === 0) { el.textContent = fmt(end); return; }
      el.textContent = fmt(0);
      el._cuT = setTimeout(() => {
        const t0 = performance.now();
        const tick = t => {
          if (el._cu !== run) return;
          const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 4);
          el.textContent = fmt(p < 1 ? end * e : end);
          if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }, delay);
    });
  }

  // Chữ động: data-a="words" → tách từng từ để chuyển động lần lượt (chỉ khi chiếu, không đụng trình sửa)
  function split() {
    if (FINAL || EDIT || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    document.querySelectorAll('[data-a=words]:not(.split)').forEach(el => {
      let i = 0; const nodes = [], tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (tw.nextNode()) nodes.push(tw.currentNode);
      for (const n of nodes) {
        if (!n.nodeValue.trim()) continue;
        const f = document.createDocumentFragment();
        for (const part of n.nodeValue.split(/(\s+)/)) {
          if (!part.trim()) { f.append(part); continue; }
          const w = document.createElement('span'), wi = document.createElement('span');
          w.className = 'w'; wi.className = 'wi'; wi.style.setProperty('--i', i++); wi.textContent = part; w.append(wi); f.append(w);
        }
        n.replaceWith(f);
      }
      if (el.style.transitionDelay) el.style.setProperty('--t0', el.style.transitionDelay);
      if (el.style.transitionDuration) el.style.setProperty('--wt', el.style.transitionDuration);
      el.classList.add('split');
    });
  }

  function play() {
    split();
    const root = document.documentElement;
    root.classList.add('reset'); document.body.classList.remove('go');
    void document.body.offsetWidth;
    root.classList.remove('reset');
    void document.body.offsetWidth;
    root.classList.add('moving'); clearTimeout(play.t);
    requestAnimationFrame(() => { document.body.classList.add('go'); countUp(); });
    play.t = setTimeout(() => root.classList.remove('moving'), 4000);
  }
  window.replay = play;

  // Parallax nhẹ theo chuột
  addEventListener('mousemove', e => {
    const x = e.clientX / innerWidth - .5, y = e.clientY / innerHeight - .5;
    document.querySelectorAll('[data-par]').forEach(el => {
      const k = +el.dataset.par;
      el.style.translate = `${-x * k}px ${-y * k}px`;
    });
  });

  // Điều hướng
  function go(delta) {
    if (inFrame) { parent.postMessage({ deck: 'nav', delta }, '*'); return; }
    const n = idx + delta;
    if (n >= 0 && n < S.length) location.href = S[n].file;
  }
  addEventListener('keydown', e => {
    if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); go(1); }
    else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); go(-1); }
    else if (inFrame) parent.postMessage({ deck: 'key', key: e.key }, '*');
    else if (e.key === 'r' || e.key === 'R') play();
    else if (e.key === 'f' || e.key === 'F') document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(()=>{});
  });
  addEventListener('message', e => { if (e.data && e.data.deck === 'play') play(); });

  document.addEventListener('DOMContentLoaded', () => {
    build(); split();
    // Báo "sẵn sàng" khi phông đã có và ảnh đã giải mã: lúc hiện ra không bị khựng (chờ ảnh tối đa 1,5 giây)
    const imgs = Promise.all([...document.images].map(i => i.decode ? i.decode().catch(() => {}) : 0));
    const ready = Promise.all([document.fonts ? document.fonts.ready : 0, Promise.race([imgs, new Promise(r => setTimeout(r, 1500))])]);
    // Trong khung trình chiếu: chờ index.html ra lệnh "play" khi slide hiện ra.
    ready.then(() => { if (!inFrame) setTimeout(play, 80); else parent.postMessage({ deck: 'ready', file: here }, '*'); });
  });
})();
