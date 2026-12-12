(async () => {
  const $ = id => document.getElementById(id);
  const init = await hp.init();
  if (init.platform === 'darwin') document.body.classList.add('mac');
  let deck = init.deck, state = init.state, thumbs = init.thumbs.slice(), prefs = init.prefs, displays = init.displays;
  let remoteInfo = init.remote || { running: false }, tunnelInfo = init.tunnel || { running: false };
  let remoteTab = 'audience', engageTab = 'qa', seenQa = new Set((state.qaList || []).map(q => q.id));
  let cur, next, inkCanvas = null, inkCtx = null, laserDot = null, drawDown = false, lastPt = null;
  if (init.platform === 'web') { $('remoteMenu').style.display = 'none'; $('engageMenu').style.display = 'none'; }
  if (window.HP_I18N) HP_I18N.applyI18n(prefs.lang || 'vi');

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
    if ($('engagePop').classList.contains('on')) renderEngage();
    if ($('timerPop').classList.contains('on')) renderTimerPop();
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
    // ô "slide tiếp theo": có ảnh sẵn thì dùng ảnh, đỡ phải chạy thêm một slide trong lúc chiếu
    const pic = hasNext && thumbs[i + 1];
    $('nextImg').hidden = !pic; if (pic) { $('nextImg').src = pic; next.clear(); }
    else if (hasNext) next.show(deck.slides[i + 1].file); else next.clear();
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
    updateBadges();
    const newQ = (state.qaList || []).find(q => !seenQa.has(q.id));
    (state.qaList || []).forEach(q => seenQa.add(q.id));
    if (newQ) showQaToast(newQ);
    if ($('remotePop').classList.contains('on')) renderRemote();
    if ($('engagePop').classList.contains('on')) renderEngage();
    tick();
  }

  function showQaToast(q) {
    const en = (prefs.lang || 'vi') === 'en';
    const el = $('pToast');
    if (!el) return;
    el.innerHTML = `<div style="flex:1;min-width:0"><b>💬 ${esc(q.author || (en ? 'Anonymous' : 'Ẩn danh'))}:</b> ${esc(q.text)}</div><button id="ptSpot">${en ? 'Spotlight' : 'Chiếu lên màn'}</button>`;
    el.classList.add('on');
    $('ptSpot').onclick = () => { hp.cmd('qaSpotlight', q.id); el.classList.remove('on'); };
    clearTimeout(showQaToast.t);
    showQaToast.t = setTimeout(() => el.classList.remove('on'), 6500);
  }

  function spawnPresenterReaction(r) {
    if (!state || state.reactionsOn === false) return;
    const layer = $('pReactLayer');
    if (!layer) return;
    if (layer.children.length > 16) layer.firstChild.remove();
    const b = document.createElement('div');
    b.className = 'pReactBubble';
    b.textContent = r.emoji;
    b.style.right = (20 + Math.round(Math.random() * 110)) + 'px';
    layer.appendChild(b);
    setTimeout(() => b.remove(), 2500);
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

  const eng = () => (deck && deck.engage) || null;

  function renderTimerPop() {
    const en = (prefs.lang || 'vi') === 'en';
    const curMin = state.timer.targetMs ? Math.round(state.timer.targetMs / 60000) : 0;
    const aiMin = eng() && eng().targetMinutes > 0 ? eng().targetMinutes : 0;
    const presets = [0, 5, 10, 15, 20, 30, 45];
    $('timerPop').innerHTML = `<div class="h">${en ? 'Timer Mode' : 'Chế độ đồng hồ'}</div>`
      + (aiMin ? `<button class="it aiRec" data-min="${aiMin}"><span class="chk">${curMin === aiMin ? '✓' : '✨'}</span>${en ? `AI Script (${aiMin} min)` : `Theo kịch bản AI (${aiMin} phút)`}</button><hr>` : '')
      + presets.map(m => `<button class="it" data-min="${m}"><span class="chk">${curMin === m ? '✓' : ''}</span>${m === 0 ? (en ? 'Count up (default)' : 'Đếm xuôi (mặc định)') : (en ? `Countdown ${m} min` : `Đếm ngược ${m} phút`)}</button>`).join('')
      + `<hr><div class="timerCustom"><input id="tCustomMin" type="number" min="1" max="300" placeholder="${en ? 'Other min…' : 'Phút khác…'}" value="${curMin && !presets.includes(curMin) ? curMin : ''}"><button id="tCustomOk">${en ? 'Set' : 'Đặt'}</button></div>`;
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

  // ───── điều khiển & khán giả (LAN / Internet QR) ─────
  function updateBadges() {
    const qaUnans = (state.qaList || []).filter(q => !q.answered).length;
    const qb = $('qaBadge');
    if (qb) { qb.hidden = qaUnans === 0; qb.textContent = String(qaUnans); }
    const rb = $('remoteBadge');
    if (rb) {
      rb.hidden = !remoteInfo.running;
      if (remoteInfo.running) rb.textContent = String((remoteInfo.audienceCount || 0) + (remoteInfo.clients || 0));
    }
  }

  function renderRemote() {
    updateBadges();
    const en = (prefs.lang || 'vi') === 'en';
    const pop = $('remotePop');
    const qrMode = state.audienceQr || 'hidden';
    const qrSeg = `<div class="h">${en ? 'Audience QR on Projector (Key Q)' : 'QR khán giả trên màn chiếu (Phím Q)'}</div>
      <div class="seg3" id="rQrSeg">
        <button data-qm="hidden" class="${qrMode === 'hidden' ? 'on' : ''}">${en ? 'Hidden' : 'Ẩn'}</button>
        <button data-qm="pill" class="${qrMode === 'pill' ? 'on' : ''}">${en ? 'Mini Pill' : 'Nút mờ'}</button>
        <button data-qm="card" class="${qrMode === 'card' ? 'on' : ''}">${en ? 'Show QR' : 'Mở QR'}</button>
      </div>`;

    let body = '';
    if (!remoteInfo.running) {
      body = `${qrSeg}
        <div class="tip">${en ? 'Start the local/LAN server to display separate QR codes for Audience (read-only + Q&A) and Presenter Remote.' : 'Bật máy chủ để tạo 2 mã QR riêng: Khán giả xem trực tiếp (không lộ ghi chú) và Điện thoại điều khiển cho diễn giả.'}</div>
        <div style="padding-top:4px"><button class="tb end" id="rToggle" style="width:100%;justify-content:center">${en ? 'Start QR Server' : 'Bật máy chủ QR'}</button></div>`;
    } else {
      const isAud = remoteTab === 'audience';
      const svg = isAud ? remoteInfo.audienceQrSvg : remoteInfo.qrSvg;
      const url = isAud ? remoteInfo.audienceUrl : remoteInfo.url;
      const tunBtn = tunnelInfo.downloading
        ? `<button class="tb" disabled style="width:100%;justify-content:center">${en ? 'Downloading cloudflared' : 'Đang tải cloudflared'} ${tunnelInfo.downloadPct || 0}%…</button>`
        : !tunnelInfo.installed
          ? `<button class="tb" id="rTunDl" style="width:100%;justify-content:center">${en ? 'Download Cloudflare Tunnel (~35 MB)' : 'Tải Cloudflare Tunnel (~35 MB, miễn phí)'}</button>`
          : `<button class="tb ${tunnelInfo.running && tunnelInfo.mode === 'cloudflared' ? 'end' : ''}" id="rTunTog" style="width:100%;justify-content:center">${tunnelInfo.starting ? (tunnelInfo.stage || (en ? 'Connecting…' : 'Đang mở tunnel…')) : (tunnelInfo.running && tunnelInfo.mode === 'cloudflared' ? (en ? 'Stop Internet Tunnel' : 'Tắt chia sẻ Internet') : (en ? 'Share via Internet (Cloudflare)' : 'Chia sẻ qua Internet (Cloudflare)'))}</button>`;

      body = `<div class="ptabs" id="rTabs">
          <button data-rt="audience" class="${isAud ? 'on' : ''}">${en ? 'Audience' : 'Khán giả'} (${remoteInfo.audienceCount || 0})</button>
          <button data-rt="presenter" class="${!isAud ? 'on' : ''}">${en ? 'Presenter' : 'Diễn giả'} (${remoteInfo.clients || 0})</button>
        </div>
        ${isAud ? qrSeg : ''}
        <div class="qrBox">${svg}</div>
        <div class="remoteUrl">${esc(url)}</div>
        <div class="tunBox">
          <div class="h" style="padding:0">${en ? 'Online / Hybrid Sharing' : 'Phát ra Internet (Họp Online)'}</div>
          ${tunBtn}
          <div class="tunRow">
            <input id="rCustomUrl" type="text" placeholder="${en ? 'Or custom URL (ngrok / Tailscale / VPS)…' : 'Hoặc URL tùy chỉnh (ngrok / Tailscale)…'}" value="${esc(tunnelInfo.customUrl || '')}">
            <button class="tb" id="rCustomOk">${en ? 'Apply' : 'Đặt'}</button>
          </div>
          ${tunnelInfo.error ? `<div class="tunErr">${esc(tunnelInfo.error)}</div>` : ''}
        </div>
        <div style="padding-top:8px"><button class="tb" id="rToggle" style="width:100%;justify-content:center">${en ? 'Stop QR Server' : 'Tắt máy chủ QR'}</button></div>`;
    }
    pop.innerHTML = body;

    const seg = $('rQrSeg');
    if (seg) seg.onclick = e => { const b = e.target.closest('[data-qm]'); if (b) hp.cmd('audienceQrMode', b.dataset.qm); };
    const tabs = $('rTabs');
    if (tabs) tabs.onclick = e => { const b = e.target.closest('[data-rt]'); if (b) { remoteTab = b.dataset.rt; renderRemote(); } };
    const bt = $('rToggle');
    if (bt) bt.onclick = async e => { e.stopPropagation(); remoteInfo = await hp.remoteToggle(); renderRemote(); };
    const bdl = $('rTunDl');
    if (bdl) bdl.onclick = async e => { e.stopPropagation(); tunnelInfo = await hp.tunnelDownload(); renderRemote(); };
    const btog = $('rTunTog');
    if (btog) btog.onclick = async e => { e.stopPropagation(); tunnelInfo = await hp.tunnelToggle(); renderRemote(); };
    const bcus = $('rCustomOk');
    if (bcus) bcus.onclick = async e => { e.stopPropagation(); tunnelInfo = await hp.tunnelCustom($('rCustomUrl').value); renderRemote(); };
  }

  $('bRemote').onclick = async e => {
    e.stopPropagation();
    $('displayPop').classList.remove('on'); $('timerPop').classList.remove('on'); $('engagePop').classList.remove('on');
    if (!remoteInfo.running && !$('remotePop').classList.contains('on')) {
      remoteInfo = await hp.remoteToggle();
    }
    renderRemote();
    $('remotePop').classList.toggle('on');
  };
  $('remotePop').onclick = e => e.stopPropagation();
  hp.on('remote', info => { remoteInfo = info; renderRemote(); });
  hp.on('tunnel', info => { tunnelInfo = info; if ($('remotePop').classList.contains('on')) renderRemote(); });

  // ───── tương tác khán giả (Q&A / Cảm xúc / Bình chọn) ─────
  function renderEngage() {
    updateBadges();
    const en = (prefs.lang || 'vi') === 'en';
    const pop = $('engagePop');
    const qa = state.qaList || [];
    const pending = qa.filter(q => !q.answered).length;
    let html = `<div class="ptabs" id="eTabs">
      <button data-et="qa" class="${engageTab === 'qa' ? 'on' : ''}">Q&amp;A (${pending})</button>
      <button data-et="poll" class="${engageTab === 'poll' ? 'on' : ''}">${en ? 'Live Poll' : 'Bình chọn'}</button>
    </div>`;

    if (engageTab === 'qa') {
      const qaPrep = (eng() && eng().qaPrep) || [];
      const curSlideNum = (state.index || 0) + 1;
      const hasCurPrep = qaPrep.some(item => item.slide === curSlideNum);
      const prepHtml = qaPrep.length ? `<details class="qaPrepBox"${hasCurPrep && !qa.length ? ' open' : ''}>
          <summary>💡 ${en ? 'Prepared Q&A Hints' : 'Gợi ý trả lời Q&A chuẩn bị trước'} (${qaPrep.length})</summary>
          <div class="qaPrepList">${qaPrep.map(item => `
            <div class="qaPrepItem${item.slide === curSlideNum ? ' cur' : ''}">
              ${item.slide ? `<span class="prepBadge">Slide ${item.slide}${item.slide === curSlideNum ? (en ? ' · Current' : ' · Hiện tại') : ''}</span>` : ''}
              <div class="qpQ">${esc(item.question)}</div>
              <div class="qpA">${esc(item.answer)}</div>
            </div>`).join('')}</div>
        </details>` : '';
      html += `<div class="seg2">
          <button id="eQaTog" class="${state.qaOpen !== false ? 'on' : ''}">${state.qaOpen !== false ? '✓ ' : ''}${en ? 'Allow Q&A' : 'Nhận câu hỏi'}</button>
          <button id="eReactTog" class="${state.reactionsOn !== false ? 'on' : ''}">${state.reactionsOn !== false ? '✓ ' : ''}${en ? 'Reactions' : 'Cảm xúc bay'}</button>
        </div>
        <button class="tb" id="eQaExp" style="width:100%;justify-content:center">${en ? 'Export Q&A (.md)' : 'Xuất danh sách Q&A (.md)'}</button>
        ${prepHtml}
        <div class="qaCards" id="eQaList">${qa.length ? qa.map(q => `
          <div class="qac ${q.answered ? 'ans' : ''} ${q.spotlight ? 'spot' : ''}" data-qid="${esc(q.id)}">
            <div class="qm"><span>${esc(q.author || (en ? 'Anonymous' : 'Ẩn danh'))}</span><span>${new Date(q.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>
            <div class="qt">${esc(q.text)}</div>
            <div class="qb">
              <button data-qa="spot" class="${q.spotlight ? 'on' : ''}">${q.spotlight ? (en ? 'Hide' : 'Bỏ chiếu') : (en ? 'Spotlight' : 'Chiếu lên màn')}</button>
              <button data-qa="ans" class="${q.answered ? 'on' : ''}">${en ? 'Done' : 'Đã trả lời'}</button>
              <button data-qa="del">✕</button>
            </div>
          </div>`).join('') : `<div class="tip" style="text-align:center">${en ? 'No questions yet.' : 'Chưa có câu hỏi nào.'}</div>`}
        </div>`;
    } else {
      const p = state.poll;
      const prepPolls = (eng() && eng().polls) || [];
      const curSlideNum = (state.index || 0) + 1;
      const prepPollsHtml = prepPolls.length ? `<div class="prepPolls">
          <div class="h" style="padding:4px 0 2px">${en ? 'Prepared Polls (1-Click)' : 'Bình chọn đã chuẩn bị sẵn (1 chạm)'}</div>
          ${prepPolls.map((item, idx) => `
            <div class="prepCard${item.slide === curSlideNum ? ' cur' : ''}">
              <div class="prepHead">
                <span class="prepBadge">${item.slide ? `Slide ${item.slide}${item.slide === curSlideNum ? (en ? ' · Current' : ' · Hiện tại') : ''}` : (en ? `Poll #${idx + 1}` : `Câu #${idx + 1}`)}</span>
                <button class="prepGo" data-launch-poll="${idx}">▶ ${en ? 'Launch' : 'Mở ngay'}</button>
              </div>
              <div class="prepQ">${esc(item.question)}</div>
              <div class="prepOpts">${item.options.map(o => `<span>${esc(o)}</span>`).join('')}</div>
            </div>`).join('')}
        </div>` : '';
      if (!p) {
        html += `${prepPollsHtml}${prepPolls.length ? '<hr>' : ''}<div class="pollForm">
          <input id="pQ" placeholder="${en ? 'Poll question…' : 'Câu hỏi bình chọn…'}">
          <input class="pOpt" placeholder="${en ? 'Option 1' : 'Lựa chọn 1'}">
          <input class="pOpt" placeholder="${en ? 'Option 2' : 'Lựa chọn 2'}">
          <input class="pOpt" placeholder="${en ? 'Option 3 (optional)' : 'Lựa chọn 3 (tuỳ chọn)'}">
          <input class="pOpt" placeholder="${en ? 'Option 4 (optional)' : 'Lựa chọn 4 (tuỳ chọn)'}">
          <button class="tb end" id="pCreate" style="width:100%;justify-content:center">${en ? 'Launch Poll' : 'Mở bình chọn'}</button>
        </div>`;
      } else {
        const tot = p.options.reduce((s, o) => s + o.votes, 0) || 0;
        html += `<div style="font-size:13.5px;font-weight:700;margin-bottom:6px">${esc(p.question)} <small style="color:var(--mut)">(${tot})</small></div>
          <div class="pRes">${p.options.map(o => {
            const pct = tot ? Math.round((o.votes / tot) * 100) : 0;
            return `<div><div class="row"><span>${esc(o.text)}</span><b>${pct}% (${o.votes})</b></div><div class="tr"><div class="fl" style="width:${pct}%"></div></div></div>`;
          }).join('')}</div>
          <div class="seg2" style="margin-top:10px">
            <button id="pShow" class="${p.showOnAudience ? 'on' : ''}">${p.showOnAudience ? (en ? 'On Screen' : 'Đang hiện màn chiếu') : (en ? 'Show on Screen' : 'Hiện màn chiếu')}</button>
            <button id="pClose" ${!p.open ? 'disabled' : ''}>${p.open ? (en ? 'Close Poll' : 'Đóng bình chọn') : (en ? 'Closed' : 'Đã đóng')}</button>
          </div>
          <button class="tb" id="pClear" style="width:100%;justify-content:center">${en ? 'New Poll' : 'Tạo bình chọn mới'}</button>${prepPolls.length ? `<hr>${prepPollsHtml}` : ''}`;
      }
    }
    pop.innerHTML = html;

    $('eTabs').onclick = e => { const b = e.target.closest('[data-et]'); if (b) { engageTab = b.dataset.et; renderEngage(); } };
    if (engageTab === 'qa') {
      $('eQaTog').onclick = () => hp.cmd('qaToggle');
      $('eReactTog').onclick = () => hp.cmd('reactionsToggle');
      $('eQaExp').onclick = () => hp.exportQa();
      $('eQaList').onclick = e => {
        const b = e.target.closest('[data-qa]'); if (!b) return;
        const id = b.closest('.qac').dataset.qid;
        if (b.dataset.qa === 'spot') hp.cmd('qaSpotlight', id);
        else if (b.dataset.qa === 'ans') hp.cmd('qaAnswer', id);
        else if (b.dataset.qa === 'del') hp.cmd('qaDelete', id);
      };
    } else {
      const prepPolls = (eng() && eng().polls) || [];
      pop.querySelectorAll('[data-launch-poll]').forEach(btn => {
        btn.onclick = () => {
          const item = prepPolls[Number(btn.dataset.launchPoll)];
          if (item) hp.cmd('pollCreate', { question: item.question, options: item.options });
        };
      });
      if (!state.poll) {
        $('pCreate').onclick = () => {
          const question = $('pQ').value.trim();
          const options = [...pop.querySelectorAll('.pOpt')].map(i => i.value.trim()).filter(Boolean);
          if (question && options.length >= 2) hp.cmd('pollCreate', { question, options });
        };
      } else {
        $('pShow').onclick = () => hp.cmd('pollToggleShow');
        $('pClose').onclick = () => hp.cmd('pollClose');
        $('pClear').onclick = () => hp.cmd('pollClear');
      }
    }
  }
  $('bEngage').onclick = e => {
    e.stopPropagation();
    $('displayPop').classList.remove('on'); $('timerPop').classList.remove('on'); $('remotePop').classList.remove('on');
    renderEngage();
    $('engagePop').classList.toggle('on');
  };
  $('engagePop').onclick = e => e.stopPropagation();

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
  $('bDisplay').onclick = e => { e.stopPropagation(); $('timerPop').classList.remove('on'); $('remotePop').classList.remove('on'); $('engagePop').classList.remove('on'); renderDisplays(); $('displayPop').classList.toggle('on'); };
  $('displayPop').onclick = e => {
    const b = e.target.closest('.it'); if (!b) return;
    if (b.dataset.act === 'swap') hp.cmd('swap');
    else hp.cmd('setAudienceDisplay', b.dataset.d === 'auto' ? null : Number(b.dataset.d));
    $('displayPop').classList.remove('on');
  };
  addEventListener('click', () => { $('displayPop').classList.remove('on'); $('timerPop').classList.remove('on'); $('remotePop').classList.remove('on'); $('engagePop').classList.remove('on'); });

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
  hp.on('prefs', p => { prefs = p; notesSize(); if (window.HP_I18N) HP_I18N.applyI18n(prefs.lang || 'vi'); });
  hp.on('displays', (d, p) => { displays = d; prefs = p; renderDisplays(); });
  hp.on('reaction', spawnPresenterReaction);

  notesSize();
  renderRemote();
  if (deck) { build(deck); apply(state); }
})();
