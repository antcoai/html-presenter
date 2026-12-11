(async () => {
  const $ = id => document.getElementById(id);
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const init = await hp.init();
  if (init.platform === 'darwin') document.body.classList.add('mac');
  let deck = null, state = init.state, thumbs = init.thumbs.slice(), prefs = init.prefs;
  let view = null;

  // ───── màn bắt đầu ─────
  function renderRecent() {
    const r = prefs.recent || [];
    $('recent').innerHTML = r.map(x => `
      <div class="r" data-p="${esc(x.path)}" data-id="${esc(x.id || '')}" tabindex="0" role="button" title="${esc(x.path)}">
        <div class="cv">${x.cover ? `<img src="${esc(x.cover)}" alt="">` : `<span>${esc(x.title)}</span>`}</div>
        <div class="t"><b>${esc(x.title)}</b><small>${x.count} slide${/\.zip$/i.test(x.path) ? ' · file .zip' : ''}</small></div>
        <button class="x" title="Bỏ khỏi danh sách" aria-label="Bỏ khỏi danh sách">×</button>
      </div>`).join('');
    if (!r.length) $('recent').innerHTML = '<p class="none">Chưa có bài nào. Mô tả ý tưởng ở trên để tạo bài đầu tiên.</p>';
    $('recent').querySelectorAll('.r').forEach(el => { if (el.dataset.id && !el.querySelector('.cv img') && !/\.zip$/i.test(el.dataset.p)) SlideView.mini(el.querySelector('.cv'), `/bia/${el.dataset.id}/`, 1920, 1080); });
  }
  $('recent').onkeydown = e => { if (e.key === 'Enter' && e.target.matches('.r')) { e.stopPropagation(); hp.openPath(e.target.dataset.p); } };
  $('recent').onclick = async e => {
    const r = e.target.closest('.r'); if (!r) return;
    if (e.target.closest('.x')) { prefs = await hp.forgetRecent(r.dataset.p); renderRecent(); return; }
    hp.openPath(r.dataset.p);
  };
  const open = e => { if (e) e.preventDefault(); hp.openDialog(); };
  $('aOpen').onclick = open;

  // Kéo thả
  let dragN = 0;
  addEventListener('dragenter', e => { e.preventDefault(); if (++dragN) document.body.classList.add('dragging'); });
  addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; document.body.classList.remove('dragging'); } });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => {
    e.preventDefault(); dragN = 0; document.body.classList.remove('dragging');
    const f = e.dataTransfer.files[0]; if (!f) return;
    const p = hp.pathForFile(f); if (p) hp.openPath(p);
  });

  // ───── gói đã mở ─────
  function build(d) {
    const old = deck;
    deck = d;
    // chỉ đổi thông tin (tiêu đề, ghi chú…): không dựng lại, khỏi nháy
    if (view && old && old.base === d.base && old.slides.map(s => s.file).join() === d.slides.map(s => s.file).join()) {
      document.body.classList.add('has'); $('docTitle').textContent = d.title; document.title = d.title + ' — OpenDeck';
      return;
    }
    thumbs = thumbs.length === d.slides.length ? thumbs : new Array(d.slides.length).fill(null);
    document.body.classList.add('has');
    $('docTitle').textContent = d.title;
    document.title = d.title + ' — OpenDeck';
    for (const b of ['bFromStart', 'bEdit']) $(b).disabled = false;
    $('list').innerHTML = d.slides.map((s, i) => `
      <div class="it2" data-i="${i}" title="${esc(s.title)}">
        <div class="num">${i + 1}</div>
        <div class="th">${thumbs[i] ? `<img src="${thumbs[i]}" alt="">` : `<div class="ph">${esc(s.title)}</div>`}</div>
      </div>`).join('');
    if (d.live) $('list').querySelectorAll('.it2').forEach(el => {
      const i = +el.dataset.i;
      if (!thumbs[i]) SlideView.mini(el.querySelector('.th'), d.base + encodeURI(d.slides[i].file), d.size[0], d.size[1]);
    });
    if (view) view.destroy();
    view = new SlideView($('preview'), { W: d.size[0], H: d.size[1], base: d.base });
    const withNotes = d.slides.filter(s => s.notes).length;
    $('stLeft').textContent = `${d.slides.length} slide · ${withNotes} slide có ghi chú · đọc từ ${d.source}`;
    $('stRight').textContent = d.root;
  }
  function apply(s) {
    state = s;
    if (!deck) return;
    const i = s.index;
    view.show(deck.slides[i].file);
    view.prefetch((deck.slides[i + 1] || {}).file);
    const n = deck.slides[i].notes;
    $('notes').textContent = n || 'Slide này chưa có ghi chú. Thêm "notes" trong deck.json hoặc <aside class="notes"> trong slide.';
    $('notes').classList.toggle('empty', !n);
    $('list').querySelectorAll('.it2').forEach(t => t.classList.toggle('cur', +t.dataset.i === i));
    const c = $('list').querySelector('.it2.cur'); if (c) c.scrollIntoView({ block: 'nearest' });
  }
  $('list').onclick = e => { const t = e.target.closest('.it2'); if (t) hp.select(+t.dataset.i); };
  // rê chuột vào slide nào thì tải sẵn slide đó
  $('list').onmouseover = e => { const t = e.target.closest('.it2'); clearTimeout(build.h); if (t && view) build.h = setTimeout(() => view.prefetch(deck.slides[+t.dataset.i].file), 60); };
  $('list').ondblclick = e => { const t = e.target.closest('.it2'); if (t) hp.cmd('start', +t.dataset.i); };
  $('bFromStart').onclick = () => hp.cmd('start', 0);
  $('bEdit').onclick = () => hp.cmd('edit', state.index);
  $('preview').ondblclick = () => hp.cmd('start', state.index);

  // Phím trong màn xem trước: lên/xuống chọn slide, Enter/F5 trình chiếu
  addEventListener('keydown', e => {
    if (!deck || e.metaKey || e.ctrlKey || !document.body.classList.contains('has') || e.target.closest('input,textarea,select,[contenteditable]')) return;
    if (['ArrowDown', 'ArrowRight', 'PageDown'].includes(e.key)) { e.preventDefault(); hp.select(state.index + 1); }
    else if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); hp.select(state.index - 1); }
    else if (e.key === 'Home') hp.select(0);
    else if (e.key === 'End') hp.select(deck.slides.length - 1);
    else if (e.key === 'Enter') hp.cmd('start', state.index);
  });

  // ───── sự kiện ─────
  hp.on('deck', d => { if (d) { thumbs = (d.thumbs || []).slice(); build(d); apply(state); } });
  hp.on('state', apply);
  hp.on('thumb', (i, url) => {
    thumbs[i] = url;
    const el = $('list').querySelector(`[data-i="${i}"] .th`);
    if (el) el.innerHTML = `<img src="${url}" alt="">`;
  });
  hp.on('prefs', p => { prefs = p; renderRecent(); });

  renderRecent();
  if (init.deck) { build(init.deck); apply(state); }
  // cập nhật "Gần đây" khi mở gói mới
  hp.on('deck', async () => { const i2 = await hp.init(); prefs = i2.prefs; renderRecent(); });
})();
