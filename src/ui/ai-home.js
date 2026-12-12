// Màn chính: gõ mô tả → tạo bộ slide mới và mở trình sửa với trợ lý đang làm.
(async () => {
  const $ = id => document.getElementById(id);
  let files = [];
  const err = m => { $('aiErr').textContent = m || ''; $('aiErr').hidden = !m; };
  const draw = () => {
    $('aiFiles').replaceChildren(...files.map(f => { const s = document.createElement('button'); s.type = 'button'; s.className = 'chip'; s.textContent = f.name + '  ×'; s.onclick = () => { files = files.filter(x => x !== f); draw(); }; return s; }));
  };
  $('aiClip').onclick = () => { $('aiPick').value = ''; $('aiPick').click(); };
  $('aiPick').onchange = async () => {
    for (const f of $('aiPick').files) { const r = await hp.aiAttach(f.name, await f.arrayBuffer()); if (r.ok) files.push(r.file); else err(r.error); }
    draw();
  };
  $('aiNew').onsubmit = async e => {
    e.preventDefault(); err('');
    if (sel.value === 'gamma') return gammaGo();
    if (!await AiConnect.need()) return;
    $('aiGo').disabled = true; $('aiGo').textContent = 'Đang tạo…';
    const r = await hp.ai('newDeck', { text: $('aiText').value, accountId: $('aiAcc').value, files });
    $('aiGo').disabled = false; $('aiGo').textContent = 'Tạo slide';
    if (!r.ok) return err(r.error);
    $('aiText').value = ''; files = []; draw();
    hp.cmd('edit', 0);
  };
  const sel = $('aiAcc');
  async function accounts() {
    const r = await hp.ai('accounts'); if (!r.ok) return;
    sel.replaceChildren(...r.list.map(a => new Option(a.label + (a.status.loggedIn || a.status.pending ? '' : ' · chưa kết nối'), a.id)));
    const want = localStorage.getItem('hp-ai-account');
    sel.value = (r.list.find(a => a.id === want) || r.list.find(a => a.status.loggedIn) || r.list[0]).id;
    if (hp.gamma) sel.append(new Option('Gamma (gamma.app)', 'gamma'));
    sel.append(new Option('Cài đặt AI, mô hình mặc định…', '__settings'));
    if (localStorage.getItem('hp-home-gen') === 'gamma') sel.value = 'gamma';
    prev = sel.value; mode();
    accList = r.list; gmKey = hp.gamma ? !!(await hp.gamma('state')).hasKey : false; paint();
  }
  // ───── Nút chọn AI + bảng chọn (thay cho ô select mặc định của trình duyệt) ─────
  let accList = [], gmKey = false;
  const PV = { claude: ['Claude', '#d97757'], codex: ['ChatGPT', '#10a37f'], gemini: ['Gemini', '#4285f4'], gamma: ['Gamma', '#7c3aed'] };
  const MODEL = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };
  const h = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const badge = p => { const b = h('span', 'amIc', (PV[p] || ['?'])[0][0]); b.style.background = (PV[p] || [0, '#888'])[1]; return b; };
  const pickBtn = h('button', 'amBtn'); pickBtn.type = 'button'; pickBtn.id = 'aiModel';
  pickBtn.setAttribute('aria-haspopup', 'menu'); pickBtn.setAttribute('aria-expanded', 'false'); pickBtn.title = 'Chọn AI làm slide';
  sel.hidden = true; sel.after(pickBtn);
  const menu = h('div', 'amMenu'); menu.setAttribute('role', 'menu'); menu.hidden = true; document.body.append(menu);
  function cur() { return sel.value === 'gamma' ? { id: 'gamma', provider: 'gamma', label: 'Gamma', on: gmKey } : (a => a && { ...a, on: a.status.loggedIn })(accList.find(a => a.id === sel.value)); }
  function paint() {
    const c = cur(); if (!c) return;
    const name = c.provider === 'gamma' ? 'Gamma' : (PV[c.provider] || [c.label])[0];
    const sub = c.provider === 'gamma' ? 'gamma.app' : c.model ? (MODEL[c.model] || c.model) : (/\((.*)\)/.exec(c.label) || [])[1] || '';
    const t = h('span', 'amTxt'); t.append(h('b', '', name)); if (sub) t.append(h('small', '', sub));
    const chev = h('span', 'amChev'); chev.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg>';
    pickBtn.replaceChildren(badge(c.provider), t, chev);
    pickBtn.classList.toggle('off', !c.on); pickBtn.title = name + (sub ? ' · ' + sub : '') + (c.on ? '' : ' · chưa kết nối') + ' — bấm để đổi AI';
  }
  function item(id, p, title, desc, state, chosen) {
    const b = h('button', 'amItem' + (chosen ? ' sel' : '')); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', chosen ? 'true' : 'false'); b.dataset.v = id;
    const t = h('span', 'amTxt'); t.append(h('b', '', title), h('small', '', desc));
    const st = h('span', 'amSt ' + state.cls, state.text);
    const ck = h('span', 'amCk'); ck.innerHTML = chosen ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : '';
    b.append(badge(p), t, st, ck); return b;
  }
  function build() {
    const v = sel.value, kids = [h('div', 'amHd', 'AI viết slide trong app')];
    for (const a of accList) {
      const on = a.status.loggedIn, who = (/\((.*)\)/.exec(a.label) || [])[1];
      const desc = [a.model ? 'Mô hình ' + (MODEL[a.model] || a.model) : 'Mô hình mặc định', who].filter(Boolean).join(' · ');
      kids.push(item(a.id, a.provider, (PV[a.provider] || [a.label])[0], desc, on ? { cls: 'ok', text: 'Sẵn sàng' } : a.status.pending ? { cls: '', text: 'Đang kiểm tra' } : { cls: 'no', text: 'Chưa kết nối' }, v === a.id));
    }
    if (hp.gamma) {
      kids.push(h('div', 'amHd', 'Tạo trên dịch vụ ngoài'));
      kids.push(item('gamma', 'gamma', 'Gamma', 'gamma.app · PowerPoint/PDF', gmKey ? { cls: 'ok', text: 'Sẵn sàng' } : { cls: 'no', text: 'Cần khoá API' }, v === 'gamma'));
    }
    const set = h('button', 'amSet'); set.type = 'button'; set.dataset.v = '__settings'; set.setAttribute('role', 'menuitem');
    set.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
    set.append(h('span', '', 'Cài đặt AI, mô hình mặc định…'));
    kids.push(h('hr'), set);
    menu.replaceChildren(...kids);
  }
  function place() {
    const r = pickBtn.getBoundingClientRect(), w = 360;
    menu.style.width = w + 'px';
    menu.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
    const below = innerHeight - r.bottom, hgt = menu.offsetHeight;
    menu.style.top = (below > hgt + 12 || r.top < hgt + 12 ? r.bottom + 6 : r.top - hgt - 6) + 'px';
  }
  function openMenu() { build(); menu.hidden = false; place(); pickBtn.setAttribute('aria-expanded', 'true'); (menu.querySelector('.amItem.sel') || menu.querySelector('button')).focus(); }
  function closeMenu(back) { if (menu.hidden) return; menu.hidden = true; pickBtn.setAttribute('aria-expanded', 'false'); if (back) pickBtn.focus(); }
  pickBtn.onclick = () => (menu.hidden ? openMenu() : closeMenu());
  menu.onclick = e => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    closeMenu(true);
    const v = b.dataset.v, a = accList.find(x => x.id === v);
    if (v !== '__settings' && v !== 'gamma' && a && !a.status.loggedIn && !a.status.pending) return AiConnect.open();
    if (v === 'gamma' && !gmKey) { sel.value = 'gamma'; sel.onchange(); return AiConnect.open('gamma'); }
    sel.value = v; sel.onchange();
  };
  menu.addEventListener('keydown', e => {
    const bs = [...menu.querySelectorAll('button')], i = bs.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length].focus(); }
    else if (e.key === 'Tab') closeMenu();
  });
  pickBtn.addEventListener('keydown', e => { if (e.key === 'ArrowDown' && menu.hidden) { e.preventDefault(); openMenu(); } });
  addEventListener('pointerdown', e => { if (!menu.hidden && !menu.contains(e.target) && !pickBtn.contains(e.target)) closeMenu(); }, true);
  addEventListener('resize', () => closeMenu()); addEventListener('scroll', () => closeMenu(), true);
  // Gamma chỉ dùng ở ô này, không ghi vào tài khoản AI của trợ lý trong trình sửa
  let prev = '';
  sel.onchange = () => {
    if (sel.value === '__settings') { sel.value = prev; return AiConnect.open(prev === 'gamma' ? 'gamma' : undefined); }
    prev = sel.value;
    if (sel.value === 'gamma') localStorage.setItem('hp-home-gen', 'gamma'); else { localStorage.removeItem('hp-home-gen'); localStorage.setItem('hp-ai-account', sel.value); } mode(); paint(); };
  function mode() { const g = sel.value === 'gamma'; $('aiClip').hidden = g; $('aiFiles').hidden = g; }

  // ───── Gamma ─────
  const gm = { job: null };
  const out = $('gmOut');
  const btn = (t, f, pri) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'b2' + (pri ? ' pri' : ''); b.textContent = t; b.onclick = f; return b; };
  function show(j) {
    gm.job = j; out.hidden = false; out.className = 'gmOut ' + j.status;
    const head = document.createElement('div'); head.className = 'gmH';
    const t = document.createElement('b'); t.textContent = j.title;
    const st = document.createElement('span');
    st.textContent = j.status === 'done' ? 'Xong' + (j.credits && j.credits.deducted ? ` · dùng ${j.credits.deducted} credit, còn ${j.credits.remaining}` : '')
      : j.status === 'failed' ? 'Không tạo được' : j.status === 'downloading' ? 'Đang tải file về…' : `Gamma đang tạo… ${j.secs}s (thường 1–3 phút)`;
    head.append(t, st);
    const row = document.createElement('div'); row.className = 'gmB';
    if (j.status === 'failed') { const m = document.createElement('p'); m.className = 'aiErr'; m.textContent = j.error; row.append(m); }
    if (j.gammaUrl) row.append(btn('Mở trên Gamma', () => hp.gamma('open', j.gammaUrl), true));
    if (j.file) row.append(btn('Mở ' + (j.file.endsWith('.pdf') ? 'PDF' : 'PowerPoint'), () => hp.gamma('openFile', j.file)), btn('Hiện trong thư mục', () => hp.gamma('show', j.file)));
    if (j.status === 'pending') row.append(btn('Huỷ theo dõi', () => hp.gamma('cancel', j.id)));
    out.replaceChildren(head, row);
  }
  hp.on('gamma', j => { if (gm.job && j.id === gm.job.id) { show(j); if (j.status === 'done' || j.status === 'failed') busy(false); } });
  const busy = on => { $('aiGo').disabled = on; $('aiGo').textContent = on ? 'Gamma đang tạo…' : 'Tạo slide'; };
  async function gammaGo() {
    const st = await hp.gamma('state');
    if (st.ok && !st.hasKey) { err('Chưa kết nối Gamma. Dán khoá API trong phần Gamma rồi bấm Tạo slide lại.'); return AiConnect.open('gamma'); }
    busy(true);
    // số trang, file tải về, ảnh… lấy theo mặc định trong Cài đặt → Tài khoản AI → Gamma
    const r = await hp.gamma('generate', { text: $('aiText').value });
    if (!r.ok) { busy(false); err(r.error); if (r.code === 'NO_KEY') AiConnect.open('gamma'); return; }
    show(r.job);
  }
  addEventListener('hp-ai-accounts', accounts);
  await accounts();
})();
