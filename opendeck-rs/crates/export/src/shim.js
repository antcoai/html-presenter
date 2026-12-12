// Chép nguyên văn từ src/export/html.js (bản Electron): chạy trong từng slide của file HTML xuất ra.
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
