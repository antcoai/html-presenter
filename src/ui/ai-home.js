// Màn chính: gõ mô tả → tạo bộ slide mới và mở trình sửa với trợ lý đang làm.
(async () => {
  const $ = id => document.getElementById(id);
  let files = [], style = localStorage.getItem('hp-style') || '';
  const err = m => { $('aiErr').textContent = m || ''; $('aiErr').hidden = !m; };
  // trang chủ ↔ bài đang mở
  const bBack = $('bBackDeck'); let title = '';
  const sync = () => { bBack.hidden = !title || document.body.classList.contains('has'); bBack.querySelector('span').textContent = 'Quay lại: ' + title; };
  const home = on => { document.body.classList.toggle('has', !on); sync(); };
  $('bHome').onclick = $('bHome2').onclick = () => home(true);
  // trang sửa bấm "Trang chủ": bản web mở /#home, bản cài báo qua localStorage (cửa sổ khác)
  addEventListener('storage', e => { if (e.key === 'hp-home') home(true); });
  bBack.onclick = () => home(false);
  const opened = d => { if (d) { title = d.title; setTimeout(sync); } };
  hp.on('deck', opened);
  hp.init().then(i => { opened(i.deck); if (location.hash === '#home') { history.replaceState(null, '', '/'); setTimeout(() => home(true)); } });
  $('ideas').onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; const t = $('aiText'); t.value = b.dataset.t; grow(); t.focus(); t.setSelectionRange(t.value.length, t.value.length); };
const grow = () => { const t = $('aiText'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 260) + 'px'; $('aiGo').disabled = !t.value.trim(); };
  $('aiText').oninput = grow;
  $('aiText').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!$('aiGo').disabled) $('aiNew').requestSubmit(); } };
  grow();
  const draw = () => {
    $('aiFiles').replaceChildren(...files.map(f => { const s = document.createElement('button'); s.type = 'button'; s.className = 'chip'; s.textContent = f.name + '  ×'; s.onclick = () => { files = files.filter(x => x !== f); draw(); }; return s; }));
  };
  $('aiClip').onclick = () => { $('aiPick').value = ''; $('aiPick').click(); };
  $('aiPick').onchange = async () => {
    for (const f of $('aiPick').files) { const r = await hp.aiAttach(f.name, await f.arrayBuffer()); if (r.ok) files.push(r.file); else err(r.error); }
    draw();
  };
  $('aiNew').onsubmit = async e => {
    e.preventDefault(); err(''); $('aiGo').disabled = true; $('aiGo').classList.add('busy');
    const r = await hp.ai('newDeck', { text: $('aiText').value, accountId: $('aiAcc').value, files, style, skills: sk.ids() });
    $('aiGo').classList.remove('busy'); grow();
    if (!r.ok) return err(r.error);
    $('aiText').value = ''; grow(); files = []; draw(); sk.clear();
    hp.cmd('edit', 0);
  };
  const sk = Skills.attach({ ta: $('aiText'), button: $('aiSkill'), toast: (m, e) => err(e ? m : '') });
  // chọn phong cách: '' = tự động
  const pop = on => { $('aiStyles').hidden = !on; $('aiStyleBtn').setAttribute('aria-expanded', String(on)); };
  $('aiStyleBtn').textContent = 'Phong cách: Tự động';
  $('aiStyleBtn').onclick = e => { e.stopPropagation(); pop($('aiStyles').hidden); };
  addEventListener('click', e => { if (!e.target.closest('#aiStyles')) pop(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape') pop(false); });
  const st = await hp.ai('styles');
  if (st.ok) {
    if (!st.list.some(s => s.id === style)) style = '';
    const box = $('aiStyles');
    const item = (id, label, desc, img) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'sty'; b.dataset.id = id; b.title = desc; b.setAttribute('role', 'radio');
      const p = document.createElement(img ? 'img' : 'i'); if (img) { p.src = img; p.alt = ''; } else p.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/></svg>';
      const n = document.createElement('span'); n.textContent = label; b.append(p, n);
      b.onclick = () => { style = id; localStorage.setItem('hp-style', id); mark(); pop(false); $('aiText').focus(); };
      return b;
    };
    const mark = () => { box.querySelectorAll('.sty').forEach(b => b.setAttribute('aria-checked', String(b.dataset.id === style))); const c = box.querySelector('[aria-checked=true] span'); $('aiStyleBtn').textContent = 'Phong cách: ' + (c ? c.textContent : 'Tự động'); };
    box.replaceChildren(item('', 'Tự động', 'AI chọn phong cách hợp nội dung', ''), ...st.list.map(s => item(s.id, s.label, `${s.desc}. Hợp: ${s.use}`, `style-${s.id}.jpg`)));
    mark();
  }
  const r = await hp.ai('accounts');
  if (!r.ok) return;
  const sel = $('aiAcc');
  for (const a of r.list) { const o = new Option(a.label + (a.status.loggedIn ? '' : ' · chưa đăng nhập'), a.id); sel.add(o); }
  const want = localStorage.getItem('hp-ai-account');
  const pick = r.list.find(a => a.id === want) || r.list.find(a => a.status.loggedIn) || r.list[0];
  sel.value = pick.id;
  sel.onchange = () => localStorage.setItem('hp-ai-account', sel.value);
  if (!r.list.some(a => a.status.loggedIn)) err('Chưa đăng nhập Claude hoặc ChatGPT. Mở một bộ slide → Chỉnh sửa → Trợ lý AI → ⚙ để đăng nhập.');
})();
