(async () => {
  const $ = id => document.getElementById(id);
  const init = await hp.init();
  if (init.platform === 'darwin') document.body.classList.add('mac');
  let deck = init.deck, state = init.state, thumbs = init.thumbs.slice(), prefs = init.prefs, displays = init.displays;
  let remoteInfo = init.remote || { running: false };
  let cur, next, inkCanvas = null, inkCtx = null, laserDot = null, drawDown = false, lastPt = null;
  if (init.platform === 'web') $('remoteMenu').style.display = 'none';

  // ───── dựng ─────
  function build(d) {
    deck = d;
    $('deckTitle').textContent = d.title;
    $('total').textContent = d.slides.length;
    for (const id of ['cur', 'next']) $(id).innerHTML = '';
    cur = new SlideView($('cur'), { W: d.size[0], H: d.size[1], base: d.base, onNav: dl => hp.cmd(dl > 0 ? 'next' : 'prev') });
    next = new SlideView($('next'), { W: d.size[0], H: d.size[1], base: d.base, mode: 'final', fade: false, freeze: true });
    // lớp phủ màn đen/trắng nằm trong khung slide
    const cv = $('curCover');
    cv.style.inset = '0'; cv.style.fontSize = Math.round(d.size[1] / 18) + 'px';
    cur.stage.appendChild(cv);
    inkCanvas = document.createElement('canvas');
    inkCanvas.className = 'ink-layer';
    inkCanvas.width = d.size[0]; inkCanvas.height = d.size[1];
    inkCtx = inkCanvas.getContext('2d');
    laserDot = document.createElement('div');
    laserDot.className = 'laser-dot';
    cur.stage.appendChild(inkCanvas);
    cur.stage.appendChild(laserDot);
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
    cur.setStep(s.step);
    cur.prefetch(deck.slides[i + 1] ? deck.slides[i + 1].file : null);
    const hasNext = i + 1 < n;
    $('nextEnd').classList.toggle('on', !hasNext);
    if (hasNext) next.show(deck.slides[i + 1].file); else next.clear();
    $('nextTitle').textContent = hasNext ? `${i + 2}. ${deck.slides[i + 1].title}` : '';
    $('pos').textContent = i + 1;
    $('stepPos').textContent = s.stepTotal > 0 ? ` · Bước ${s.step}/${s.stepTotal}` : '';

    const dm = s.draw && s.draw.mode;
    $('bLaser').classList.toggle('on', dm === 'laser');
    $('bPen').classList.toggle('on', dm === 'pen');
    $('drawColors').hidden = dm !== 'pen';
    $('drawColors').querySelectorAll('.cdot').forEach(b => b.classList.toggle('on', b.dataset.col === (s.draw && s.draw.color)));
    const cw = $('cur').parentElement;
    cw.classList.toggle('drawing', dm === 'pen');
    cw.classList.toggle('lasering', dm === 'laser');
    if (dm !== 'laser' && laserDot) laserDot.style.display = 'none';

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
  const fmt = ms => { const t = Math.floor(Math.abs(ms) / 1000); return `${ms < 0 ? '-' : ''}${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
  function tick() {
    const t = state.timer;
    const ms = t.acc + (t.running ? Date.now() - t.startedAt : 0);
    const box = $('timerBox');
    if (t.targetMs > 0) {
      const rem = t.targetMs - ms;
      $('elapsed').textContent = fmt(rem);
      box.classList.toggle('warn', rem >= 0 && rem <= Math.max(120000, t.targetMs * 0.2));
      box.classList.toggle('over', rem < 0);
    } else {
      $('elapsed').textContent = fmt(ms);
      box.classList.remove('warn', 'over');
    }
    $('elapsed').classList.toggle('paused', !t.running);
    $('tIcon').setAttribute('d', t.running ? 'M8 5h3v14H8zM13 5h3v14h-3z' : 'M8 5l11 7-11 7z');
    $('clock').textContent = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  }
  setInterval(tick, 500);

  function renderTimerPop() {
    const curMin = state.timer.targetMs ? Math.round(state.timer.targetMs / 60000) : 0;
    const presets = [0, 5, 10, 15, 20, 30, 45];
    $('timerPop').innerHTML = `<div class="h">Chế độ đồng hồ</div>`
      + presets.map(m => `<button class="it" data-min="${m}"><span class="chk">${curMin === m ? '✓' : ''}</span>${m === 0 ? 'Đếm xuôi (mặc định)' : `Đếm ngược ${m} phút`}</button>`).join('')
      + `<hr><div class="timerCustom"><input id="tCustomMin" type="number" min="1" max="300" placeholder="Phút khác…" value="${curMin && !presets.includes(curMin) ? curMin : ''}"><button id="tCustomOk">Đặt</button></div>`;
    $('tCustomOk').onclick = e => {
      e.stopPropagation();
      const m = Math.max(0, Number($('tCustomMin').value) || 0);
      hp.cmd('timerTarget', m * 60000);
      $('timerPop').classList.remove('on');
    };
    $('tCustomMin').onclick = e => e.stopPropagation();
  }
  $('bTimerCfg').onclick = e => { e.stopPropagation(); renderTimerPop(); $('timerPop').classList.toggle('on'); $('displayPop').classList.remove('on'); $('remotePop').classList.remove('on'); };
  $('timerPop').onclick = e => {
    const b = e.target.closest('[data-min]'); if (!b) return;
    hp.cmd('timerTarget', Number(b.dataset.min) * 60000);
    $('timerPop').classList.remove('on');
  };

  // ───── điều khiển từ điện thoại (LAN) ─────
  function renderRemote() {
    const badge = $('remoteBadge');
    badge.hidden = !remoteInfo.running;
    if (remoteInfo.running) badge.textContent = String(remoteInfo.clients || 0);
    const pop = $('remotePop');
    if (!remoteInfo.running) {
      pop.innerHTML = `<div class="h">Điều khiển bằng điện thoại</div>
        <div class="tip">Quét mã QR để chuyển slide, xem ghi chú và đồng hồ từ điện thoại cùng mạng Wi-Fi/LAN.</div>
        <div style="padding:6px 4px 2px"><button class="tb end" id="rToggle" style="width:100%;justify-content:center">Bật điều khiển LAN</button></div>`;
    } else {
      pop.innerHTML = `<div class="h">Đang bật (${remoteInfo.clients || 0} thiết bị)</div>
        <div class="qrBox">${remoteInfo.qrSvg}</div>
        <div class="remoteUrl">${esc(remoteInfo.url)}</div>
        <div class="tip" style="text-align:center">Mở camera điện thoại quét mã QR (cùng mạng Wi-Fi).</div>
        <div style="padding:4px 4px 0"><button class="tb" id="rToggle" style="width:100%;justify-content:center">Tắt điều khiển LAN</button></div>`;
    }
    const bt = $('rToggle');
    if (bt) bt.onclick = async e => { e.stopPropagation(); remoteInfo = await hp.remoteToggle(); renderRemote(); };
  }
  $('bRemote').onclick = async e => {
    e.stopPropagation();
    $('displayPop').classList.remove('on'); $('timerPop').classList.remove('on');
    if (!remoteInfo.running && !$('remotePop').classList.contains('on')) {
      remoteInfo = await hp.remoteToggle();
    }
    renderRemote();
    $('remotePop').classList.toggle('on');
  };
  $('remotePop').onclick = e => e.stopPropagation();
  hp.on('remote', info => { remoteInfo = info; renderRemote(); });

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
    if (displays.length < 2) h += `<div class="tip">${init.platform === 'win32'
      ? 'Chỉ thấy 1 màn hình. Nếu đã cắm máy chiếu, hãy bấm Win+P → Mở rộng (Extend). Bấm Tab để chuyển giữa màn chiếu và màn này.'
      : 'Chỉ thấy 1 màn hình. Nếu đã cắm máy chiếu, hãy tắt chế độ “Mirror”/“Phản chiếu” trong Cài đặt hệ thống → Màn hình. Bấm Tab để chuyển giữa màn chiếu và màn này.'}</div>`;
    pop.innerHTML = h;
  }
  $('bDisplay').onclick = e => { e.stopPropagation(); $('timerPop').classList.remove('on'); $('remotePop').classList.remove('on'); renderDisplays(); $('displayPop').classList.toggle('on'); };
  $('displayPop').onclick = e => {
    const b = e.target.closest('.it'); if (!b) return;
    if (b.dataset.act === 'swap') hp.cmd('swap');
    else hp.cmd('setAudienceDisplay', b.dataset.d === 'auto' ? null : Number(b.dataset.d));
    $('displayPop').classList.remove('on');
  };
  addEventListener('click', () => { $('displayPop').classList.remove('on'); $('timerPop').classList.remove('on'); $('remotePop').classList.remove('on'); });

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
  $('bLaser').onclick = () => hp.cmd('laser');
  $('bPen').onclick = () => hp.cmd('pen');
  $('bClearInk').onclick = () => hp.cmd('clearInk');
  $('drawColors').onclick = e => { const b = e.target.closest('.cdot'); if (b) hp.cmd('drawColor', b.dataset.col); };
  $('cur').onclick = () => { if (!(state.draw && state.draw.mode)) hp.cmd('next'); };

  // ───── bút laser & vẽ chú thích trên màn người trình bày ─────
  const normPt = e => {
    const r = cur.stage.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  $('cur').addEventListener('mousedown', e => {
    if (e.button !== 0 || !(state.draw && state.draw.mode === 'pen') || !cur) return;
    e.preventDefault();
    drawDown = true;
    const p = normPt(e);
    hp.drawEvent({ type: 'start', x: p.x, y: p.y, color: state.draw.color });
  });
  $('cur').addEventListener('mousemove', e => {
    const dm = state.draw && state.draw.mode;
    if (!dm || !cur) return;
    const p = normPt(e);
    if (dm === 'laser') hp.drawEvent({ type: 'laser', x: p.x, y: p.y, on: true });
    else if (dm === 'pen' && drawDown) hp.drawEvent({ type: 'move', x: p.x, y: p.y });
  });
  addEventListener('mouseup', () => {
    if (drawDown) { drawDown = false; hp.drawEvent({ type: 'end' }); }
  });
  $('cur').addEventListener('mouseleave', () => {
    if (state.draw && state.draw.mode === 'laser') hp.drawEvent({ type: 'laser', on: false });
  });

  function applyDrawEvent(ev) {
    if (!inkCtx || !deck) return;
    const [W, H] = deck.size;
    if (ev.type === 'clear') {
      inkCtx.clearRect(0, 0, W, H);
      lastPt = null;
    } else if (ev.type === 'start') {
      lastPt = { x: ev.x * W, y: ev.y * H, color: ev.color || '#ff3b30' };
      inkCtx.fillStyle = lastPt.color;
      inkCtx.beginPath();
      inkCtx.arc(lastPt.x, lastPt.y, Math.max(3, W * 0.0022), 0, Math.PI * 2);
      inkCtx.fill();
    } else if (ev.type === 'move' && lastPt) {
      const nx = ev.x * W, ny = ev.y * H;
      inkCtx.strokeStyle = lastPt.color;
      inkCtx.lineWidth = Math.max(5, W * 0.0038);
      inkCtx.lineCap = 'round';
      inkCtx.lineJoin = 'round';
      inkCtx.beginPath();
      inkCtx.moveTo(lastPt.x, lastPt.y);
      inkCtx.lineTo(nx, ny);
      inkCtx.stroke();
      lastPt = { ...lastPt, x: nx, y: ny };
    } else if (ev.type === 'end') {
      lastPt = null;
    } else if (ev.type === 'laser' && laserDot) {
      if (!ev.on) laserDot.style.display = 'none';
      else {
        laserDot.style.display = 'block';
        laserDot.style.left = (ev.x * 100) + '%';
        laserDot.style.top = (ev.y * 100) + '%';
      }
    }
  }
  hp.on('draw-event', applyDrawEvent);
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
  hp.on('deck', d => { if (d) { thumbs = new Array(d.slides.length).fill(null); build(d); apply(state); } });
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
  renderRemote();
  if (deck) { build(deck); apply(state); }
})();
