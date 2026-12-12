(async () => {
  const $ = id => document.getElementById(id);
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const init = await hp.init();
  if (init.platform === 'darwin') document.body.classList.add('mac');
  let deck = null, state = init.state, thumbs = init.thumbs.slice(), prefs = init.prefs, displays = init.displays;
  let view = null;

  // ───── màn bắt đầu ─────
  let decks = [];
  function renderRecent() {
    $('recentBox').style.display = decks.length ? '' : 'none';
    $('recent').innerHTML = decks.map(x => `
      <div class="r${x.missing ? ' gone' : ''}" data-p="${esc(x.path)}" ${x.own ? 'data-own' : ''} tabindex="0" role="button">
        <div class="ic">${/\.zip$/i.test(x.path) ? 'ZIP' : 'HTML'}</div>
        <div class="t"><b>${esc(x.title)}</b><span title="${esc(x.path)}">${x.missing ? 'Không còn trên máy' : x.at ? 'Sửa lần cuối ' + new Date(x.at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : esc(x.path)}</span></div>
        <small style="color:var(--mut2)">${x.count} slide</small>
        <button class="x" title="${x.own ? 'Xoá bộ slide' : 'Bỏ khỏi danh sách'}" aria-label="${x.own ? 'Xoá' : 'Bỏ'} ${esc(x.title)}">×</button>
      </div>`).join('');
  }
  async function refresh() { decks = (await hp.library()).slides; renderRecent(); }
  $('recent').onclick = async e => {
    const r = e.target.closest('.r'); if (!r) return;
    const x = e.target.closest('.x');
    if (x) {
      if (!x.classList.contains('ask')) { x.classList.add('ask'); x.textContent = 'own' in r.dataset ? 'Chuyển vào thùng rác?' : 'Bỏ khỏi danh sách?'; setTimeout(() => { x.classList.remove('ask'); x.textContent = '×'; }, 3500); return; }
      decks = (await hp.removeDeck(r.dataset.p)).slides; renderRecent(); return;
    }
    const d = await hp.openPath(r.dataset.p);
    if (d) { document.body.classList.add('has'); dispatchEvent(new Event('hp-home')); }
  };
  $('recent').onkeydown = e => { if (e.key === 'Enter' && e.target.classList.contains('r')) { e.stopPropagation(); e.target.click(); } };
  const open = e => { if (e) e.preventDefault(); hp.openDialog(); };
  $('bOpen').onclick = open; $('aOpen').onclick = e => { if (!hp.upload) return open(e); e.preventDefault(); $('zipPick').value = ''; $('zipPick').click(); };
  // nút + : danh sách bộ slide có sẵn, hoặc tải lên
  $('bAdd').addEventListener('click', async () => {
    await refresh();
    const list = decks.filter(x => !x.missing);
    $('addList').innerHTML = list.map(x => `<button class="it" data-p="${esc(x.path)}" title="${esc(x.path)}"><svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="11.5" rx="2"/><path d="M12 16v3.5M8.5 19.5h7"/></svg><span>${esc(x.title)}</span><small>${x.count} slide</small></button>`).join('') || '<div class="tip">Chưa có bộ slide nào khác.</div>';
  });
  $('addList').onclick = e => { const b = e.target.closest('[data-p]'); if (b) hp.openPath(b.dataset.p); };
  $('bAddUp').onclick = () => $('aOpen').click();
  async function upload(f) {
    const s = $('drop').querySelector('b'), old = s.textContent; s.textContent = `Đang tải lên ${f.name}…`;
    try { await hp.upload(f); } finally { s.textContent = old; }
  }
  $('zipPick').onchange = () => { const f = $('zipPick').files[0]; if (f) upload(f); };
  if (hp.upload) $('drop').querySelector('b').textContent = 'Kéo thả gói slide (.zip) vào đây';

  // Kéo thả
  let dragN = 0;
  addEventListener('dragenter', e => { e.preventDefault(); if (++dragN) document.body.classList.add('dragging'); });
  addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; document.body.classList.remove('dragging'); } });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => {
    e.preventDefault(); dragN = 0; document.body.classList.remove('dragging');
    const f = e.dataTransfer.files[0]; if (!f) return;
    if (hp.upload) { if (/\.zip$/i.test(f.name)) upload(f); return; }
    const p = hp.pathForFile(f); if (p) hp.openPath(p);
  });

  // ───── gói đã mở ─────
  function build(d) {
    deck = d;
    thumbs = thumbs.length === d.slides.length ? thumbs : new Array(d.slides.length).fill(null);
    document.body.classList.add('has');
    document.title = d.title + ' — HTML Presenter';
    for (const b of ['bFromStart', 'bFromCur', 'bScreen', 'bEdit']) $(b).disabled = false;
    $('list').innerHTML = d.slides.map((s, i) => `
      <div class="it2" data-i="${i}" title="${esc(s.title)}">
        <div class="num">${i + 1}</div>
        <div class="th">${thumbs[i] ? `<img src="${thumbs[i]}" alt="">` : `<div class="ph">${esc(s.title)}</div>`}</div>
      </div>`).join('');
    if (d.live) $('list').querySelectorAll('.it2').forEach(el => {
      const i = +el.dataset.i;
      if (!thumbs[i]) SlideView.mini(el.querySelector('.th'), d.base + encodeURI(d.slides[i].file), d.size[0], d.size[1]);
    });
    $('preview').innerHTML = '';
    view = new SlideView($('preview'), { W: d.size[0], H: d.size[1], base: d.base });
    const withNotes = d.slides.filter(s => s.notes).length;
    $('stLeft').textContent = `${d.slides.length} slide · ${withNotes} slide có ghi chú · đọc từ ${d.source}`;
    $('stRight').textContent = d.root;
  }
  function apply(s) {
    state = s;
    if (!deck) return;
    const i = s.index;
    view.show(deck.slides[i].file, deck.slides[i].transition, deck.slides[i].transitionDuration);
    const n = deck.slides[i].notes;
    $('notes').textContent = n || 'Slide này chưa có ghi chú. Thêm "notes" trong deck.json hoặc <aside class="notes"> trong slide.';
    $('notes').classList.toggle('empty', !n);
    $('list').querySelectorAll('.it2').forEach(t => t.classList.toggle('cur', +t.dataset.i === i));
    const c = $('list').querySelector('.it2.cur'); if (c) c.scrollIntoView({ block: 'nearest' });
  }
  $('list').onclick = e => { const t = e.target.closest('.it2'); if (t) hp.select(+t.dataset.i); };
  $('list').ondblclick = e => { const t = e.target.closest('.it2'); if (t) hp.cmd('start', +t.dataset.i); };
  $('bFromStart').onclick = () => hp.cmd('start', 0);
  $('bFromCur').onclick = () => hp.cmd('start', state.index);
  $('bEdit').onclick = () => hp.cmd('edit', state.index);
  $('preview').ondblclick = () => hp.cmd('start', state.index);

  // Phím trong màn xem trước: lên/xuống chọn slide, Enter/F5 trình chiếu
  addEventListener('keydown', e => {
    if (!deck || e.metaKey || e.ctrlKey || !document.body.classList.contains('has') || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName)) return;
    if (['ArrowDown', 'ArrowRight', 'PageDown'].includes(e.key)) { e.preventDefault(); hp.select(state.index + 1); }
    else if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); hp.select(state.index - 1); }
    else if (e.key === 'Home') hp.select(0);
    else if (e.key === 'End') hp.select(deck.slides.length - 1);
    else if (e.key === 'Enter') hp.cmd('start', state.index);
  });

  // ───── chọn màn chiếu ─────
  function renderScreens() {
    const auto = !prefs.audienceDisplayId || !displays.some(d => d.id === prefs.audienceDisplayId);
    const sel = displays.find(d => d.id === prefs.audienceDisplayId);
    $('screenLbl').textContent = 'Màn chiếu: ' + (auto ? (displays.length > 1 ? 'Tự động' : 'Chỉ 1 màn') : sel.label);
    let h = `<div class="h">Chiếu slide lên</div>`;
    h += `<button class="it" data-d="auto"><span class="chk">${auto ? '✓' : ''}</span>Tự động (màn ngoài, nếu có)</button>`;
    h += displays.map(d => `<button class="it" data-d="${d.id}"><span class="chk">${!auto && d.id === prefs.audienceDisplayId ? '✓' : ''}</span>${esc(d.label)}${d.primary ? ' (chính)' : ''}<small>${d.size}</small></button>`).join('');
    h += `<div class="tip">${displays.length > 1
      ? `Đang thấy ${displays.length} màn hình. Slide lên màn chiếu, màn còn lại hiện màn người trình bày.`
      : 'Đang thấy 1 màn hình. Cắm máy chiếu và tắt chế độ “Mirror” trong Cài đặt → Màn hình để chiếu sang màn ngoài. Khi chỉ có 1 màn, bấm Tab để đổi qua lại giữa màn chiếu và màn người trình bày.'}</div>`;
    $('screenPop').innerHTML = h;
  }
  $('bScreen').onclick = e => { e.stopPropagation(); renderScreens(); $('screenPop').classList.toggle('on'); };
  $('screenPop').onclick = e => {
    const b = e.target.closest('.it'); if (!b) return;
    hp.cmd('setAudienceDisplay', b.dataset.d === 'auto' ? null : Number(b.dataset.d));
    $('screenPop').classList.remove('on');
  };
  addEventListener('click', () => $('screenPop').classList.remove('on'));

  // ───── sự kiện ─────
  hp.on('deck', d => { if (!d) { deck = null; document.body.classList.remove('has'); refresh(); } else {
    const stay = !document.body.classList.contains('has') && deck && deck.base === d.base; // đang ở trang cá nhân, bộ slide chỉ vừa được sửa
    thumbs = []; build(d); apply(state);
    if (stay) document.body.classList.remove('has');
  } });
  hp.on('state', apply);
  hp.on('thumb', (i, url) => {
    thumbs[i] = url;
    const el = $('list').querySelector(`[data-i="${i}"] .th`);
    if (el) el.innerHTML = `<img src="${url}" alt="">`;
  });
  hp.on('displays', (d, p) => { displays = d; prefs = p; renderScreens(); });
  hp.on('prefs', p => { prefs = p; });
  // Vừa thoát trình sửa (bản web): chỉ vẽ lại những slide đã sửa.
  const dirty = new Set();
  hp.on('edited', f => dirty.add(f));
  addEventListener('hp-edited', () => {
    const files = new Set(dirty); dirty.clear();
    if (!deck || !files.size) return;
    deck.slides.forEach((s, i) => {
      const th = files.has(s.file) && $('list').querySelector(`[data-i="${i}"] .th`);
      if (th && deck.live) { th.innerHTML = ''; SlideView.mini(th, deck.base + encodeURI(s.file), deck.size[0], deck.size[1]); }
    });
    $('preview').innerHTML = '';
    view = new SlideView($('preview'), { W: deck.size[0], H: deck.size[1], base: deck.base });
    apply(state);
  });

  refresh(); renderScreens();
  if (init.deck) { build(init.deck); apply(state); }
  // cập nhật "Gần đây" khi mở gói mới
  hp.on('deck', async () => { const i2 = await hp.init(); prefs = i2.prefs; refresh(); });
})();
