// Chép nguyên văn từ src/export/html.js (bản Electron): trình chiếu trong file HTML xuất ra.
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
