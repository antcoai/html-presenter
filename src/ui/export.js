// Xuất PDF / PowerPoint / HTML: bấm → bảng nhỏ góc phải báo tiến độ, dừng được.
(() => {
  const NAME = { pdf: 'PDF', pptx: 'PowerPoint', html: 'file HTML' };
  const el = document.createElement('div'); el.className = 'xp'; el.hidden = true; el.setAttribute('role', 'status');
  el.innerHTML = '<div class="xt"></div><div class="xb"><i></i></div><div class="xa"></div>'; document.body.append(el);
  const [txt, bar, acts] = el.children; let busy = false, timer;
  const btn = (t, fn) => { const b = document.createElement('button'); b.textContent = t; b.onclick = fn; return b; };
  const close = () => { el.hidden = true; };
  function show(t, part, ...bs) { clearTimeout(timer); el.hidden = false; txt.textContent = t; bar.hidden = part == null; bar.firstChild.style.width = (part || 0) * 100 + '%'; acts.replaceChildren(...bs); }
  hp.on('export', p => { if (!busy) return; txt.textContent = `Đang xuất ${NAME[p.kind]}…  ${p.done}/${p.total} slide`; bar.firstChild.style.width = p.done / p.total * 100 + '%'; });
  async function run(kind) {
    if (busy) return;
    busy = true; if (!hp.exportShow) show(`Đang xuất ${NAME[kind]}…`, 0, btn('Dừng', () => hp.exportStop())); else show('Chọn nơi lưu…', 0, btn('Dừng', () => hp.exportStop()));
    let r;
    try { if (window.__editor) await window.__editor.settle(); r = await hp.exportFile(kind); } catch (e) { r = { ok: false, error: 'Mất kết nối khi đang xuất: ' + e.message }; }
    busy = false;
    if (r.canceled) return close();
    if (!r.ok) return show(r.error === 'Đã dừng' ? 'Đã dừng xuất.' : 'Không xuất được: ' + r.error, null, btn('Thử lại', () => run(kind)), btn('Đóng', close));
    show(`Đã xuất xong: ${r.name}`, null, ...(hp.exportShow ? [btn('Mở thư mục', () => hp.exportShow(r.path))] : []), btn('Đóng', close));
    timer = setTimeout(close, 12000);
  }
  document.querySelectorAll('[data-export]').forEach(b => b.addEventListener('click', () => run(b.dataset.export)));
})();
