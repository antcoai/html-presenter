(async () => {
  const $ = id => document.getElementById(id);
  const init = await hp.init();
  if (init.platform === 'darwin') document.body.classList.add('mac');
  let deck = init.deck, state = init.state, thumbs = init.thumbs.slice(), prefs = init.prefs, displays = init.displays;
  let cur, next;

  // ───── dựng ─────
  function build(d) {
    deck = d;
    $('deckTitle').textContent = d.title;
    $('total').textContent = d.slides.length;
    for (const v of [cur, next]) if (v) v.destroy();
    cur = new SlideView($('cur'), { W: d.size[0], H: d.size[1], base: d.base, onNav: dl => hp.cmd(dl > 0 ? 'next' : 'prev') });
    next = new SlideView($('next'), { W: d.size[0], H: d.size[1], base: d.base, mode: 'final', fade: false, freeze: true });
    // lớp phủ màn đen/trắng nằm trong khung slide
    const cv = $('curCover');
    cv.style.inset = '0'; cv.style.fontSize = Math.round(d.size[1] / 18) + 'px';
    cur.stage.appendChild(cv);
    buildStrip(); buildGrid();
    liveThumbs();
  }

  function thumbHTML(i) {
    const s = deck.slides[i];
    return thumbs[i] ? `<img src="${thumbs[i]}" alt="">` : `<div class="ph">${esc(s.title)}</div>`;
  }
  function buildStrip() {
    $('strip').innerHTML = deck.slides.map((s, i) =>
      `<div class="th" data-i="${i}" title="${i + 1}. ${esc(s.title)}">${thumbHTML(i)}<span class="n">${i + 1}</span></div>`).join('');
  }
  function buildGrid() {
    $('gridList').innerHTML = deck.slides.map((s, i) =>
      `<div class="cell" data-i="${i}"><div class="th">${thumbHTML(i)}</div><div class="cap"><b>${i + 1}</b>${esc(s.title)}</div></div>`).join('');
  }
  function liveThumbs() {
    if (!deck.live) return;
    document.querySelectorAll('#strip .th, #gridList .th').forEach(th => {
      const i = +(th.dataset.i ?? th.parentElement.dataset.i);
      if (!thumbs[i]) SlideView.mini(th, deck.base + encodeURI(deck.slides[i].file), deck.size[0], deck.size[1]);
    });
  }
  function esc(t) { return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  // ───── áp trạng thái ─────
  function apply(s) {
    state = s;
    if (!deck) return;
    const n = deck.slides.length, i = s.index;
    cur.show(deck.slides[i].file, deck.slides[i].transition, deck.slides[i].transitionDuration);
    cur.prefetch(deck.slides[i + 1] ? deck.slides[i + 1].file : null);
    const hasNext = i + 1 < n;
    $('nextEnd').classList.toggle('on', !hasNext);
    // ô "slide tiếp theo": có ảnh sẵn thì dùng ảnh, đỡ phải chạy thêm một slide trong lúc chiếu
    const pic = hasNext && thumbs[i + 1];
    $('nextImg').hidden = !pic; if (pic) { $('nextImg').src = pic; next.clear(); }
    else if (hasNext) next.show(deck.slides[i + 1].file); else next.clear();
    $('nextTitle').textContent = hasNext ? `${i + 2}. ${deck.slides[i + 1].title}` : '';
    $('pos').textContent = i + 1;

    const notes = deck.slides[i].notes;
    const el = $('notes');
    el.textContent = notes || 'Slide này chưa có ghi chú.';
    el.classList.toggle('empty', !notes);
    el.scrollTop = 0;

    const cv = $('curCover');
    cv.className = 'covermsg' + (s.screen ? ' on ' + s.screen : '');
    cv.textContent = s.screen === 'black' ? 'Màn chiếu đang đen. Bấm B để tiếp tục.'
      : s.screen === 'white' ? 'Màn chiếu đang trắng. Bấm W để tiếp tục.'
      : s.screen === 'end' ? 'Hết slide. Bấm tiếp để thoát.' : '';
    $('bBlack').classList.toggle('on', s.screen === 'black');
    $('bWhite').classList.toggle('on', s.screen === 'white');
    $('bSwap').title = s.single ? 'Chuyển sang màn chiếu (Tab)' : 'Đổi màn chiếu ↔ người trình bày';

    $('jump').textContent = s.digits ? 'Tới slide ' + s.digits + ' ↵' : '';
    $('jump').classList.toggle('on', !!s.digits);

    for (const box of [$('strip'), $('gridList')])
      box.querySelectorAll('[data-i]').forEach(t => t.classList.toggle('cur', +t.dataset.i === i));
    const th = $('strip').querySelector(`[data-i="${i}"]`);
    if (th) th.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    tick();
  }

  // ───── đồng hồ ─────
  const fmt = ms => { const t = Math.floor(ms / 1000); return `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
  function tick() {
    const t = state.timer;
    const ms = t.acc + (t.running ? Date.now() - t.startedAt : 0);
    $('elapsed').textContent = fmt(ms);
    $('elapsed').classList.toggle('paused', !t.running);
    $('tIcon').setAttribute('d', t.running ? 'M8 5h3v14H8zM13 5h3v14h-3z' : 'M8 5l11 7-11 7z');
    $('clock').textContent = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  }
  setInterval(tick, 500);

  // ───── màn hình ─────
  function renderDisplays() {
    const pop = $('displayPop');
    const auto = !prefs.audienceDisplayId || !displays.some(d => d.id === prefs.audienceDisplayId);
    let h = `<div class="h">Chiếu slide lên</div>`;
    h += displays.map(d => {
      const on = !auto && d.id === prefs.audienceDisplayId;
      return `<button class="it" data-d="${d.id}"><span class="chk">${on ? '✓' : ''}</span>${esc(d.label)}${d.primary ? ' (chính)' : ''}<small>${d.size}</small></button>`;
    }).join('');
    h += `<button class="it" data-d="auto"><span class="chk">${auto ? '✓' : ''}</span>Tự động (màn ngoài)</button>`;
    h += `<hr><button class="it" data-act="swap"><span class="chk">⇄</span>Đổi màn chiếu ↔ người trình bày</button>`;
    if (displays.length < 2) h += `<div class="tip">Chỉ thấy 1 màn hình. Nếu đã cắm máy chiếu, hãy tắt chế độ “Mirror”/“Phản chiếu” trong Cài đặt hệ thống → Màn hình. Bấm Tab để chuyển giữa màn chiếu và màn này.</div>`;
    pop.innerHTML = h;
  }
  $('bDisplay').onclick = e => { e.stopPropagation(); renderDisplays(); $('displayPop').classList.toggle('on'); };
  $('displayPop').onclick = e => {
    const b = e.target.closest('.it'); if (!b) return;
    if (b.dataset.act === 'swap') hp.cmd('swap');
    else hp.cmd('setAudienceDisplay', b.dataset.d === 'auto' ? null : Number(b.dataset.d));
    $('displayPop').classList.remove('on');
  };
  addEventListener('click', () => $('displayPop').classList.remove('on'));

  // ───── nút ─────
  const notesSize = () => { $('notes').style.fontSize = (prefs.notesSize || 22) + 'px'; };
  $('nPlus').onclick = () => hp.cmd('notesSize', (prefs.notesSize || 22) + 2);
  $('nMinus').onclick = () => hp.cmd('notesSize', (prefs.notesSize || 22) - 2);
  $('tPause').onclick = () => hp.cmd('timerToggle');
  $('tReset').onclick = () => hp.cmd('timerReset');
  $('bEnd').onclick = () => hp.cmd('end');
  $('bPrev').onclick = () => hp.cmd('prev');
  $('bNext').onclick = () => hp.cmd('next');
  $('bBlack').onclick = () => hp.cmd('black');
  $('bWhite').onclick = () => hp.cmd('white');
  $('bReplay').onclick = () => hp.cmd('replay');
  $('bSwap').onclick = () => hp.cmd('toggleView');
  $('cur').onclick = () => hp.cmd('next');
  $('bGrid').onclick = () => toggleGrid();
  $('gridClose').onclick = () => toggleGrid(false);
  $('strip').onclick = e => { const t = e.target.closest('[data-i]'); if (t) hp.cmd('goto', +t.dataset.i); };
  $('gridList').onclick = e => { const t = e.target.closest('[data-i]'); if (t) { hp.cmd('goto', +t.dataset.i); toggleGrid(false); } };
  $('strip').addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { $('strip').scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

  function toggleGrid(on) {
    const g = $('grid');
    on = on ?? !g.classList.contains('on');
    g.classList.toggle('on', on);
    hp.cmd('gridState', on);
    if (on) { const c = $('gridList').querySelector('.cell.cur'); if (c) c.scrollIntoView({ block: 'center' }); }
  }

  // ───── sự kiện từ main ─────
  hp.on('state', apply);
  hp.on('deck', d => { if (d) { thumbs = (d.thumbs || d.slides.map(() => null)).slice(); build(d); apply(state); } });
  hp.on('thumb', (i, url) => {
    thumbs[i] = url;
    document.querySelectorAll(`[data-i="${i}"]`).forEach(el => {
      const box = el.classList.contains('th') ? el : el.querySelector('.th');
      const ph = box.querySelector('.ph, img');
      if (ph) ph.outerHTML = `<img src="${url}" alt="">`;
    });
  });
  hp.on('replay', () => cur && cur.play());
  hp.on('grid', v => toggleGrid(v));
  hp.on('prefs', p => { prefs = p; notesSize(); });
  hp.on('displays', (d, p) => { displays = d; prefs = p; renderDisplays(); });

  notesSize();
  if (deck) { build(deck); apply(state); }
})();
