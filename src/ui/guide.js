// Tour cho người mới: làm sáng từng chỗ thật trên trang chủ, kèm lời giải thích. Lần đầu mở app thì tự chạy;
// xem lại ở Tệp → Hướng dẫn sử dụng. Lần đầu, xem xong (hay bỏ qua) thì chuyển sang kiểm tra kết nối AI.
// Phải nạp TRƯỚC connect.js: lần đầu thì connect.js nhường cho tour, không tự bật hộp kết nối.
(() => {
  const KEY = 'hp-guide-done';
  const STEPS = [
    { t: 'Chào mừng tới OpenDeck', d: 'Tạo bài trình bày bằng AI, sửa theo ý bạn, rồi trình chiếu hoặc xuất ra file. Mình chỉ nhanh từng chỗ trên màn hình, chừng nửa phút.' },
    { at: '#aiText', t: 'Gõ bạn muốn trình bày gì', d: 'Càng rõ càng tốt: chủ đề, số slide, ai nghe, tông màu, giọng văn. Ví dụ: “10 slide giới thiệu sản phẩm cho ban giám đốc, tông xanh đậm”.' },
    { at: '#aiClip', t: 'Đính kèm tài liệu nếu có', d: 'PDF, Word, PowerPoint, Excel, ảnh… AI đọc và lấy nội dung từ đó để làm slide.' },
    { at: '#aiModel', t: 'Chọn AI sẽ làm', d: 'Claude, ChatGPT hoặc Gemini, cái nào bạn đã kết nối. Đổi lúc nào cũng được.' },
    { at: '#aiGo', t: 'Bấm Tạo slide', d: 'App mở trình sửa và AI bắt đầu làm. Xong thì bạn sửa bằng tay (kéo thả, đổi chữ, đổi ảnh) hoặc nói với trợ lý ở cột bên phải, ví dụ “đổi slide 3 thành biểu đồ cột”.' },
    { at: '#drop', t: 'Đã có sẵn bộ slide?', d: 'Kéo thả thư mục hoặc file .zip vào đây để mở, không cần AI.' },
    { at: '.rail', t: 'Slides và Videos của bạn', d: 'Mọi bộ slide và video đã làm đều nằm ở đây. Bấm vào để mở lại.' },
    { t: 'Trình chiếu, xuất file, làm video', d: 'Mở một bộ slide thì thanh trên cùng có thêm: <b>Trình chiếu</b> (F5), <b>Chỉnh sửa</b>, <b>Tạo video</b> có giọng đọc, và <b>Xuất</b> ra PDF, PowerPoint hoặc một file HTML. Có máy chiếu thì slide lên màn ngoài, bạn thấy ghi chú ở màn mình.' },
    { at: '#bHelp', t: 'Xem lại hướng dẫn', d: 'Lúc nào cần, bấm nút <b>?</b> ở góc dưới bên trái (hoặc <b>Tệp → Hướng dẫn sử dụng</b> khi đang mở bộ slide) để xem lại tour này.' },
    { t: 'Cuối cùng: kết nối AI', d: 'Trợ lý cần ít nhất một trong ba: <b>Claude</b>, <b>ChatGPT</b> hoặc <b>Gemini</b>. Bước sau bạn chọn cái mình đang có và đăng nhập. App sẽ hỏi thử một câu để chắc là dùng được.', first: true },
  ];
  const seen = () => { try { return !!localStorage.getItem(KEY); } catch { return true; } };
  const dlg = document.createElement('dialog');
  dlg.id = 'hpGuide'; dlg.setAttribute('aria-labelledby', 'gdT');
  dlg.innerHTML = '<div class="gdHole" aria-hidden="true"></div><div class="gdCard" role="document"></div>';
  document.body.append(dlg);
  const hole = dlg.querySelector('.gdHole'), card = dlg.querySelector('.gdCard');
  let i = 0, first = false;
  const steps = () => STEPS.filter(s => !s.first || first);
  const target = s => { const e = s.at && document.querySelector(s.at); if (!e) return null; const r = e.getBoundingClientRect(); return r.width && r.height ? r : null; };

  function place() {
    const s = steps()[i], r = target(s), pad = 8, gap = 14, W = innerWidth, H = innerHeight;
    dlg.classList.toggle('mid', !r);
    if (r) Object.assign(hole.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
    const c = card.getBoundingClientRect();
    let x = (W - c.width) / 2, y = (H - c.height) / 2;
    if (r) {
      x = r.left + r.width / 2 - c.width / 2;
      const below = r.bottom + pad + gap, above = r.top - pad - gap - c.height, right = r.right + pad + gap;
      if (below + c.height <= H - 12) y = below;
      else if (above >= 12) y = above;
      else if (right + c.width <= W - 12) { x = right; y = r.top + r.height / 2 - c.height / 2; }
    }
    card.style.left = Math.max(12, Math.min(W - c.width - 12, x)) + 'px';
    card.style.top = Math.max(12, Math.min(H - c.height - 12, y)) + 'px';
  }
  function draw() {
    const L = steps(), s = L[i], last = i === L.length - 1;
    card.innerHTML = `<p class="gdN">Bước ${i + 1}/${L.length}</p><h2 id="gdT">${s.t}</h2><p class="gdD">${s.d}</p>
      <div class="gdDots" aria-hidden="true">${L.map((_, k) => `<i${k === i ? ' class="on"' : ''}></i>`).join('')}</div>
      <div class="gdFoot">${last ? '<span class="gdSkip"></span>' : '<button type="button" class="gdSkip" data-g="skip">Bỏ qua</button>'}
        ${i ? '<button type="button" class="gdB" data-g="back">Quay lại</button>' : ''}
        <button type="button" class="gdB pri" data-g="next">${last ? (first ? 'Kết nối AI' : 'Xong') : i ? 'Tiếp' : 'Bắt đầu'}</button></div>`;
    place();
    card.querySelector('[data-g=next]').focus();
  }
  const go = d => { const n = i + d; if (n >= 0 && n < steps().length) { i = n; draw(); } };
  dlg.addEventListener('click', e => {
    const g = e.target.closest('[data-g]'); if (!g) return;
    if (g.dataset.g === 'back') return go(-1);
    if (g.dataset.g === 'next' && i < steps().length - 1) return go(1);
    dlg.close();
  });
  dlg.addEventListener('keydown', e => { if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1); });
  addEventListener('resize', () => { if (dlg.open) place(); });
  // Đóng bằng cách nào (xong, Bỏ qua, Esc) cũng coi là đã xem. Lần đầu thì kiểm tra kết nối AI tiếp.
  // Nút thu nhỏ/phóng to/đóng của hệ điều hành nằm ngoài trang: lớp phủ không che được → nhờ app nhuộm tối.
  const dim = on => { try { if (window.hp && hp.dimFrame) hp.dimFrame(on); } catch {} };
  // Tour chỉ chỗ trên trang chủ. Bản desktop tự mở lại bộ slide gần nhất SAU khi tour đã bật (home.js chờ hp.init)
  // → hễ đang có tour mà bộ slide hiện ra thì về trang chủ, kẻo tour đè lên màn bộ slide (hiện cả nút cột trái).
  const toHome = () => { const h = document.getElementById('mHome'); if (h) h.click(); };
  const watch = new MutationObserver(() => { if (dlg.open && document.body.classList.contains('has')) { toHome(); requestAnimationFrame(place); } });
  dlg.addEventListener('close', () => {
    watch.disconnect(); dim(false);
    try { localStorage.setItem(KEY, Date.now()); } catch {}
    G.active = false;
    if (first && window.AiConnect) AiConnect.boot().catch(() => {});
    first = false;
  });
  function open() {
    // Đang xem một bộ slide thì về trang chủ trước, để tour chỉ đúng chỗ.
    if (document.body.classList.contains('has')) toHome();
    i = 0; if (!dlg.open) dlg.showModal();
    watch.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    dim(true);
    requestAnimationFrame(draw);
  }
  const G = window.HpGuide = { open, active: false };
  const off = new URLSearchParams(location.search).has('noguide');
  // Nạp ở cuối <body> nên các nút đã có sẵn.
  for (const id of ['mGuide', 'bHelp']) { const b = document.getElementById(id); if (b) b.onclick = () => open(); }
  if (window.parent === window && !seen() && !off) { first = G.active = true; open(); }
})();
