// Trang cá nhân (Slides / Videos), hộp tạo video và trình xem video.
(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const time = s => { s = Math.round(s || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5l12 7-12 7z" class="fill"/></svg>';
  let vids = [], deck = null, draft = null, player = null;

  // ───── ba mục Trang chủ / Slides / Videos: mỗi lúc chỉ một mục sáng; Trang chủ và Slides dùng chung một trang ─────
  function tab(name) {
    document.querySelectorAll('[data-lib]').forEach(b => { const on = b.dataset.lib === name; b.classList.toggle('on', on); if (b.role === 'tab') b.setAttribute('aria-selected', String(on)); else on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
    document.querySelectorAll('.libPane').forEach(p => p.classList.toggle('on', p.id === 'lib-' + (name === 'home' ? 'slides' : name)));
    if (name === 'slides') $('recentBox').scrollIntoView({ block: 'start' }); else $('start').scrollTop = 0;
    sessionStorage.setItem('hp-lib', name);
  }
  document.querySelector('.rail').onclick = e => { const b = e.target.closest('[data-lib]'); if (b) tab(b.dataset.lib); };
  function goHome(name) { document.body.classList.remove('has'); dispatchEvent(new Event('hp-home')); if (name) tab(name); }
  document.querySelector('.brand').onclick = () => goHome('home');
  tab(['slides', 'videos'].includes(sessionStorage.getItem('hp-lib')) ? sessionStorage.getItem('hp-lib') : 'home');

  /** Nút xoá hai bước: bấm lần một hỏi lại, bấm lần hai mới làm. */
  function twoStep(b, ask, fn) {
    const old = b.textContent; let t;
    b.onclick = e => {
      e.stopPropagation();
      if (!b.classList.contains('red')) { b.classList.add('red'); b.textContent = ask; t = setTimeout(() => { b.classList.remove('red'); b.textContent = old; }, 3500); return; }
      clearTimeout(t); fn();
    };
  }

  // ───── danh sách video ─────
  function card(v) {
    const c = el('article', 'card'); c.dataset.id = v.id; c.dataset.s = v.status;
    const pic = el(v.status === 'done' ? 'button' : 'div', 'pic');
    if (v.hasPoster && v.status === 'done') { const i = el('img'); i.alt = ''; i.src = hp.mediaUrl(v.id, 'poster.jpg') + '?' + (v.doneAt || 0); pic.append(i); }
    if (v.status === 'done') { const g = el('span', 'go'); g.innerHTML = PLAY; pic.append(g, el('span', 'len', time(v.duration))); pic.setAttribute('aria-label', 'Xem ' + v.title); pic.onclick = () => play(v); }
    else { const m = el('div', 'msg'); pic.append(m); fillMsg(m, v); }
    const b = el('div', 'body'), ti = el('input', 'ttl'); ti.value = v.title; ti.title = 'Bấm để đổi tên'; ti.setAttribute('aria-label', 'Tên video');
    ti.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') ti.blur(); if (e.key === 'Escape') { ti.value = v.title; ti.blur(); } };
    ti.onchange = () => hp.video('rename', v.id, ti.value);
    const sub = el('div', 'sub2', `${new Date(v.createdAt).toLocaleDateString('vi-VN')} · ${v.count} slide${v.bytes ? ` · ${(v.bytes / 1048576).toFixed(1)} MB` : ''} · từ “${v.deckTitle}”`); sub.title = v.deckPath;
    const t = el('div', 'tools');
    const btn = (label, fn, cls = '') => { const x = el('button', 'b2 ' + cls, label); x.onclick = fn; t.append(x); return x; };
    if (v.status === 'done') { btn('Tải về', () => save(v)); btn('Sửa lời', () => editFrom(v)); }
    else if (v.status === 'error') { btn('Làm lại', () => act('retry', v.id)); btn('Sửa lời', () => editFrom(v)); }
    if (v.status === 'run' || v.status === 'wait') btn('Dừng', () => act('cancel', v.id), 'end');
    else twoStep(btn('Xoá', null, 'end'), 'Xoá hẳn?', async () => { await act('remove', v.id); });
    b.append(ti, sub, t); c.append(pic, b);
    return c;
  }
  function fillMsg(m, v) {
    m.replaceChildren();
    if (v.status === 'error') return m.append(el('span', '', v.error || 'Không làm được video'));
    m.append(el('span', '', v.status === 'wait' ? 'Đang chờ tới lượt…' : `${v.stage || 'Đang làm'} · ${Math.round(v.progress * 100)}%`));
    const bar = el('div', 'bar'), i = el('i'); i.style.width = v.progress * 100 + '%'; bar.append(i); m.append(bar);
  }
  function draw() {
    const n = vids.length; $('nVid').textContent = n;
    if (!n) { const e = el('div', 'vEmpty'); e.append(el('b', '', 'Chưa có video nào'), document.createTextNode('Mở một bộ slide rồi bấm “Tạo video” để có video kèm giọng đọc.')); $('videos').className = ''; return $('videos').replaceChildren(e); }
    $('videos').className = 'vGrid'; $('videos').replaceChildren(...vids.map(card));
  }
  async function load() { const r = await hp.video('list'); if (r.ok) { vids = r.list; draw(); } }
  async function act(name, ...a) { const r = await hp.video(name, ...a); if (!r.ok) note(r.error); return r; }
  function note(m) { const b = $('libErr'); b.textContent = m || ''; b.hidden = !m; if (m) { clearTimeout(note.t); note.t = setTimeout(() => note(''), 8000); } }
  async function save(v) { const r = await hp.saveVideo(v.id); if (r && r.ok === false) note(r.error); }
  hp.on('video', ev => {
    if (ev.type === 'video-gone') { vids = vids.filter(x => x.id !== ev.id); return draw(); }
    const v = ev.video, i = vids.findIndex(x => x.id === v.id), c = $('videos').querySelector(`[data-id="${v.id}"]`);
    if (i < 0) { vids.unshift(v); return draw(); }
    vids[i] = v;
    const m = c && c.dataset.s === v.status && c.querySelector('.msg');
    if (m) return fillMsg(m, v);                       // chỉ đổi tiến độ: không vẽ lại thẻ
    if (c && !c.contains(document.activeElement)) c.replaceWith(card(v));
    else if (c && c.dataset.s !== v.status) c.replaceWith(card(v));
  });

  // ───── xem video ─────
  function play(v) {
    $('vPlayT').textContent = v.title;
    const x = $('vVideo'); x.replaceChildren(); x.src = hp.mediaUrl(v.id, 'video.mp4') + '?' + (v.doneAt || 0);
    if (!v.subtitles) { const t = el('track'); t.kind = 'subtitles'; t.label = 'Tiếng Việt'; t.srclang = 'vi'; t.src = hp.mediaUrl(v.id, 'phu-de.vtt'); x.append(t); }
    $('vDown').onclick = () => save(v);
    $('vPlay').showModal(); x.play().catch(() => {});
  }
  $('vPlay').addEventListener('close', () => { $('vVideo').pause(); $('vVideo').removeAttribute('src'); $('vVideo').load(); });
  document.querySelectorAll('dialog .cls').forEach(b => { b.onclick = () => b.closest('dialog').close(); });

  // ───── hộp tạo video ─────
  const err = m => { $('vErr').textContent = m || ''; $('vErr').hidden = !m; $('vSum').hidden = !!m; };
  const rows = () => [...$('vList').querySelectorAll('.vRow')];
  const data = () => rows().filter(r => r.querySelector('[type=checkbox]').checked).map(r => ({ file: r.dataset.file, text: r.querySelector('textarea').value }));
  function sum() {
    const d = data(), sp = +$('vSpeed').value || 1;
    const sec = d.reduce((n, s) => n + Math.max(3.5, s.text.trim() ? s.text.trim().length / 15 / sp + 1.3 : 0), 0);
    const quiet = d.filter(s => !s.text.trim()).length;
    $('vSum').textContent = `${d.length} slide · khoảng ${time(sec)}${quiet ? ` · ${quiet} slide không có lời đọc` : ''}`;
    $('vGo').disabled = !d.length;
  }
  async function open(fromId) {
    const r = await hp.video('draft', ...(fromId ? [fromId] : []));
    if (!r.ok) return note(r.error);
    draft = r; draft.root = deck && deck.root; err('');
    $('vTitle').value = r.title; $('vSub').checked = r.subtitles; $('vSpeed').value = String(r.speed);
    if (!$('vSpeed').value) $('vSpeed').value = '1';
    const noFf = !r.hasFfmpeg;
    $('vKey').hidden = r.hasKey; $('vKeyForm').hidden = !r.canSetKey; $('vKeyText').textContent = r.canSetKey ? 'Nhập khoá Blaze TTS để có giọng đọc:' : 'Chưa có khoá Blaze TTS. Hãy nhờ quản trị viên nhập khoá.';
    $('vList').replaceChildren(...r.slides.map((s, i) => {
      const row = el('div', 'vRow'); row.dataset.file = s.file;
      const ck = el('input'); ck.type = 'checkbox'; ck.checked = true; ck.setAttribute('aria-label', `Đưa slide ${i + 1} vào video`);
      const t = el('div', 't', `${i + 1}. ${s.title}`);
      const ta = el('textarea'); ta.value = s.text; ta.maxLength = 6000; ta.placeholder = 'Để trống thì slide này không có lời đọc, hiện 3,5 giây.'; ta.setAttribute('aria-label', `Lời đọc slide ${i + 1}`);
      ck.onchange = () => { row.classList.toggle('off', !ck.checked); sum(); }; ta.oninput = sum;
      row.append(ck, t, ta); return row;
    }));
    sum();
    if (!$('vNew').open) $('vNew').showModal();
    $('vList').scrollTop = 0;
    if (noFf) err('Máy này chưa có ffmpeg nên chưa làm được video. Trên Mac: cài bằng lệnh “brew install ffmpeg”.');
    if (r.hasKey) voices(r.voice);
  }
  async function voices(want) {
    const r = await hp.video('voices'), sel = $('vVoice');
    if (!r.ok) return err(r.error);
    sel.replaceChildren();
    const groups = new Map();
    for (const v of r.list) { const g = v.lang === 'en' ? 'Tiếng Anh' : v.province || 'Khác'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(v); }
    const rank = g => ({ 'Hà Nội': 0, 'Hồ Chí Minh': 1, 'Sài Gòn': 1, 'Tiếng Anh': 9 })[g] ?? 5;
    for (const [g, l] of [...groups].sort((a, b) => rank(a[0]) - rank(b[0]))) { const o = el('optgroup'); o.label = g; l.forEach(v => o.append(new Option(`${v.name} (${v.gender.toLowerCase()})`, v.id))); sel.append(o); }
    sel.value = want; if (!sel.value) sel.value = r.def;
  }
  async function editFrom(v) {
    const d = await hp.openPath(v.deckPath); if (!d) return;
    deck = d; open(v.id);
  }
  $('bVideo').onclick = () => open();
  $('vSpeed').onchange = sum;
  $('vTry').onclick = async () => {
    if (player) { player.pause(); player = null; $('vTry').textContent = 'Nghe thử'; return; }
    $('vTry').disabled = true; $('vTry').textContent = 'Đang đọc…'; err('');
    const first = data().find(s => s.text.trim());
    const r = await hp.video('say', { text: first ? first.text : '', voice: $('vVoice').value, speed: +$('vSpeed').value });
    $('vTry').disabled = false; $('vTry').textContent = 'Nghe thử';
    if (!r.ok) return err(r.error);
    if (!$('vNew').open) return;
    player = new Audio(r.audio); $('vTry').textContent = 'Dừng';
    player.onended = () => { player = null; $('vTry').textContent = 'Nghe thử'; };
    player.play().catch(() => player && player.onended());
  };
  $('vNew').addEventListener('close', () => { if (player) { player.pause(); player = null; $('vTry').textContent = 'Nghe thử'; } });
  $('vNew').addEventListener('cancel', e => { if (!$('vAiGo').disabled) return; e.preventDefault(); }); // đang chờ AI: Esc không làm mất
  $('vAiGo').onclick = async () => {
    const files = draft.slides.map(s => s.file), was = new Map(rows().map(r => [r.dataset.file, r.querySelector('textarea').value]));
    if (!await AiConnect.need()) return;
    $('vAiGo').disabled = true; $('vAiGo').textContent = 'AI đang viết…'; err('');
    const r = await hp.video('narrate', localStorage.getItem('hp-ai-account') || '');
    $('vAiGo').disabled = false; $('vAiGo').textContent = 'Viết lời bằng AI';
    if (!r.ok) return err(r.error);
    if (files.join() !== draft.slides.map(s => s.file).join()) return;
    const map = new Map(r.slides.map(s => [s.file, s.text]));
    // ô người dùng vừa sửa trong lúc chờ thì giữ nguyên
    for (const row of rows()) { const ta = row.querySelector('textarea'), t = map.get(row.dataset.file); if (t && ta.value === was.get(row.dataset.file)) ta.value = t; }
    sum();
  };
  $('vKeyForm').onsubmit = async e => {
    e.preventDefault(); const r = await hp.video('setKey', $('vKeyIn').value); if (!r.ok) return err(r.error);
    $('vKeyIn').value = ''; $('vKey').hidden = true; err(''); voices(draft.voice);
  };
  $('vGo').onclick = async () => {
    $('vGo').disabled = true; err('');
    const r = await hp.video('create', { title: $('vTitle').value, slides: data(), voice: $('vVoice').value || draft.voice, speed: +$('vSpeed').value, subtitles: $('vSub').checked, root: draft.root });
    $('vGo').disabled = false;
    if (!r.ok) return err(r.error);
    $('vNew').close(); goHome('videos');
  };
  // gõ trong hộp thoại không được điều khiển slide phía sau
  document.querySelectorAll('dialog').forEach(d => d.addEventListener('keydown', e => e.stopPropagation()));

  hp.on('deck', d => { deck = d; $('bVideo').disabled = !d; });
  hp.init().then(i => { deck = i.deck; $('bVideo').disabled = !deck; });
  load();
  window.HPLib = { tab, goHome, twoStep };
})();
