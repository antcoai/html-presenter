// Hộp thoại "Duyệt dàn ý trước khi vẽ" — cho phép sửa, thêm, xoá, đảo thứ tự slide trước khi dựng.
window.OutlineDialog = (() => {
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let dlg = null;
  let state = { outline: null, style: '', stylesList: [], layoutsList: [], onFastBuild: null, onAiBuild: null };

  function syncFromDom() {
    if (!dlg || !state.outline) return;
    const tEl = dlg.querySelector('#olTitle');
    const sEl = dlg.querySelector('#olStyle');
    if (tEl) state.outline.title = tEl.value.trim() || state.outline.title;
    if (sEl) state.style = sEl.value;
    const cards = [...dlg.querySelectorAll('.olCard')];
    if (cards.length) {
      state.outline.slides = cards.map(c => ({
        layout: c.querySelector('.olLayout').value,
        title: c.querySelector('.olSlideTitle').value.trim() || 'Slide',
        lead: '',
        keyPoints: c.querySelector('.olPoints').value.split('\n').map(x => x.trim()).filter(Boolean),
        notesHint: c.querySelector('.olNotes').value.trim(),
      }));
    }
  }

  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'aiDlg outlineDlg';
    dlg.setAttribute('aria-label', 'Duyệt dàn ý bài trình bày');
    document.body.append(dlg);
    for (const ev of ['keydown', 'paste', 'dragover', 'drop']) dlg.addEventListener(ev, e => e.stopPropagation());

    dlg.addEventListener('click', async e => {
      if (e.target === dlg || e.target.closest('[data-close]')) { dlg.close(); return; }

      const card = e.target.closest('.olCard');
      const idx = card ? Number(card.dataset.idx) : -1;

      if (e.target.closest('[data-up]') && idx > 0) {
        syncFromDom();
        const a = state.outline.slides;
        [a[idx - 1], a[idx]] = [a[idx], a[idx - 1]];
        return draw();
      }
      if (e.target.closest('[data-dn]') && idx >= 0 && idx < state.outline.slides.length - 1) {
        syncFromDom();
        const a = state.outline.slides;
        [a[idx + 1], a[idx]] = [a[idx], a[idx + 1]];
        return draw();
      }
      if (e.target.closest('[data-del]') && idx >= 0) {
        syncFromDom();
        if (state.outline.slides.length <= 1) return;
        state.outline.slides.splice(idx, 1);
        return draw();
      }
      if (e.target.closest('#olAdd')) {
        syncFromDom();
        state.outline.slides.push({
          layout: 'ba-the',
          title: `Slide ${state.outline.slides.length + 1}`,
          lead: '',
          keyPoints: ['Ý chính 1', 'Ý chính 2', 'Ý chính 3'],
          notesHint: '',
        });
        draw();
        const list = dlg.querySelector('.olList');
        if (list) list.scrollTop = list.scrollHeight;
        return;
      }

      const fast = e.target.closest('#olFast');
      const ai = e.target.closest('#olAi');
      if (fast || ai) {
        syncFromDom();
        const b = fast || ai;
        const other = fast ? dlg.querySelector('#olAi') : dlg.querySelector('#olFast');
        const old = b.textContent;
        b.disabled = true; if (other) other.disabled = true;
        b.textContent = fast ? 'Đang dựng…' : 'Đang khởi tạo AI…';
        try {
          const fn = fast ? state.onFastBuild : state.onAiBuild;
          if (fn) await fn(state.outline, state.style);
          dlg.close();
        } catch (err) {
          const errEl = dlg.querySelector('#olErr');
          if (errEl) { errEl.textContent = err.message; errEl.hidden = false; }
        } finally {
          if (b.isConnected) { b.disabled = false; b.textContent = old; }
          if (other && other.isConnected) other.disabled = false;
        }
      }
    });
  }

  function draw() {
    const o = state.outline || { title: '', slides: [] };
    const layouts = state.layoutsList || [];
    const styles = state.stylesList || [];
    const curStyle = state.style || o.recommendedStyle || '';
    const styleOpts = styles.map(s => `<option value="${esc(s.id)}" ${s.id === curStyle ? 'selected' : ''}>${esc(s.label)} — ${esc(s.desc)}</option>`).join('');

    const cards = (o.slides || []).map((s, i) => {
      const layoutOpts = layouts.map(l => `<option value="${esc(l.id)}" ${l.id === s.layout ? 'selected' : ''}>${esc(l.label)}</option>`).join('');
      const pts = (s.keyPoints || []).join('\n');
      return `<div class="olCard" data-idx="${i}">
        <div class="olCardHead">
          <span class="olNum">Slide ${i + 1}</span>
          <select class="olLayout" aria-label="Bố cục slide ${i + 1}">${layoutOpts}</select>
          <div class="olActs">
            <button type="button" class="btn" data-up title="Đưa lên" ${i === 0 ? 'disabled' : ''}>▲</button>
            <button type="button" class="btn" data-dn title="Đưa xuống" ${i === o.slides.length - 1 ? 'disabled' : ''}>▼</button>
            <button type="button" class="btn danger" data-del title="Xoá slide" ${o.slides.length <= 1 ? 'disabled' : ''}>✕</button>
          </div>
        </div>
        <input class="olSlideTitle" value="${esc(s.title)}" placeholder="Tiêu đề slide…">
        <textarea class="olPoints" rows="${Math.max(2, Math.min(5, (s.keyPoints || []).length || 2))}" placeholder="Mỗi dòng là một ý chính hoặc số liệu…">${esc(pts)}</textarea>
        <input class="olNotes" value="${esc(s.notesHint || '')}" placeholder="Ghi chú người nói (tùy chọn)…">
      </div>`;
    }).join('');

    dlg.innerHTML = `
      <div class="aisHead">
        <div>
          <h3>📋 Duyệt dàn ý trước khi dựng slide</h3>
          <p>Chỉnh tiêu đề, ý chính, đổi bố cục hoặc sắp xếp lại thứ tự trước khi tạo toàn bộ slide.</p>
        </div>
        <button type="button" class="ib" data-close aria-label="Đóng">✕</button>
      </div>
      <div class="olMeta">
        <label>Tên bài trình bày<input id="olTitle" value="${esc(o.title || '')}" placeholder="Tên bài trình bày…"></label>
        <label>Phong cách<select id="olStyle">${styleOpts}</select></label>
      </div>
      <div id="olErr" class="aisMsg err" hidden></div>
      <div class="olList">${cards}
        <button type="button" class="btn olAdd" id="olAdd">+ Thêm slide</button>
      </div>
      <div class="olFoot">
        <span class="olCount">${o.slides.length} slide</span>
        <div class="aisBtns">
          <button type="button" class="btn" id="olFast" title="Dựng ngay từ 16 bố cục chuẩn, không tốn thêm lượt AI">⚡ Dựng nhanh (1 giây)</button>
          <button type="button" class="btn acc" id="olAi" title="Để AI thiết kế chi tiết từng slide theo đúng dàn ý này">✨ Dựng chi tiết bằng AI</button>
        </div>
      </div>`;
  }

  function open(opts = {}) {
    state = {
      outline: JSON.parse(JSON.stringify(opts.outline || { title: 'Bài trình bày mới', slides: [] })),
      style: opts.style || (opts.outline && opts.outline.recommendedStyle) || '',
      stylesList: opts.stylesList || [],
      layoutsList: opts.layoutsList || [],
      onFastBuild: opts.onFastBuild || null,
      onAiBuild: opts.onAiBuild || null,
    };
    if (!dlg) build();
    draw();
    if (!dlg.open) dlg.showModal();
  }

  return { open };
})();
