// Màn chính: gõ mô tả → tạo bộ slide mới và mở trình sửa với trợ lý đang làm.
(async () => {
  const $ = id => document.getElementById(id);
  let files = [], style = localStorage.getItem('hp-style') || '', accList = [], stylesList = [], layoutsList = [];
  const err = (m, ok) => {
    $('aiErr').textContent = m || '';
    $('aiErr').hidden = !m;
    $('aiErr').className = ok ? 'aiErr ok' : 'aiErr';
  };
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

  function paintAccounts(list, preferId) {
    accList = list || [];
    const sel = $('aiAcc');
    sel.replaceChildren(...accList.map(a => new Option(a.label + (a.status && a.status.loggedIn ? '' : ' · chưa kết nối'), a.id)));
    const want = preferId || localStorage.getItem('hp-ai-account');
    const pick = accList.find(a => a.id === want) || accList.find(a => a.status && a.status.loggedIn) || accList[0];
    if (pick) sel.value = pick.id;
    const cur = accList.find(a => a.id === sel.value);
    if ($('aiDot')) $('aiDot').classList.toggle('on', !!(cur && cur.status && cur.status.loggedIn));
    const anyReady = accList.some(a => a.status && a.status.loggedIn);
    $('aiSetupBar').hidden = anyReady;
    if (anyReady) err('');
  }
  async function loadAccounts(preferId) {
    const r = await hp.ai('accounts');
    if (r.ok) paintAccounts(r.list, preferId);
  }

  const openSetup = (tab) => AiSettings.open({
    tab,
    onChange: (list, pickedId) => paintAccounts(list, pickedId),
    toast: (m, isErr) => { if (isErr) err(m); },
  });
  $('aiGear').onclick = () => openSetup();
  $('aiOpenSetup').onclick = () => openSetup('quick');
  const openWebAi = () => WebAiDialog.open({
    text: $('aiText').value,
    style,
    skills: sk.ids(),
    files,
    stylesList,
    onCreated: () => { $('aiText').value = ''; grow(); files = []; draw(); sk.clear(); hp.cmd('edit', 0); },
    toast: (m, isErr) => { if (isErr) err(m); },
  });
  $('aiOpenWebFromBar').onclick = openWebAi;
  $('aiWebFree').onclick = openWebAi;
  $('aiOfflineTpl').onclick = async () => {
    err('');
    const b = $('aiOfflineTpl'); b.disabled = true;
    try {
      const r = await hp.ai('createStyledTemplate', { title: $('aiText').value.trim().slice(0, 60), style });
      if (!r.ok) return err(r.error);
      hp.cmd('edit', 0);
    } finally { b.disabled = false; }
  };
  $('aiAcc').onchange = () => {
    localStorage.setItem('hp-ai-account', $('aiAcc').value);
    const cur = accList.find(a => a.id === $('aiAcc').value);
    if ($('aiDot')) $('aiDot').classList.toggle('on', !!(cur && cur.status && cur.status.loggedIn));
  };

  const outChk = $('aiOutlineMode');
  outChk.checked = localStorage.getItem('hp-outline-mode') !== '0';
  outChk.onchange = () => localStorage.setItem('hp-outline-mode', outChk.checked ? '1' : '0');

  $('aiNew').onsubmit = async e => {
    e.preventDefault(); err('');
    if (!accList.some(a => a.status && a.status.loggedIn)) {
      err('Bạn chưa kết nối AI nào — hãy dán Gemini API Key (miễn phí) hoặc chọn AI khác.');
      return openSetup('quick');
    }
    const text = $('aiText').value;
    const accId = $('aiAcc').value;
    const pickedSkills = sk.ids();

    if (outChk.checked) {
      $('aiGo').disabled = true; $('aiGo').classList.add('busy');
      err('Đang lập dàn ý để bạn duyệt trước…', true);
      const r = await hp.ai('planOutline', { text, accountId: accId, files, style, skills: pickedSkills });
      $('aiGo').classList.remove('busy'); grow();
      if (!r.ok) {
        err(r.error);
        if (r.code === 'NO_AI_ACCOUNT') openSetup('quick');
        return;
      }
      err('');
      OutlineDialog.open({
        outline: r.outline,
        style,
        stylesList,
        layoutsList,
        onFastBuild: async (editedOutline, chosenStyle) => {
          const b = await hp.ai('buildOutlineFast', { outline: editedOutline, style: chosenStyle });
          if (!b.ok) throw new Error(b.error);
          $('aiText').value = ''; grow(); files = []; draw(); sk.clear();
          hp.cmd('edit', 0);
        },
        onAiBuild: async (editedOutline, chosenStyle) => {
          const b = await hp.ai('buildOutlineAi', { outline: editedOutline, style: chosenStyle, skills: pickedSkills, files, accountId: accId });
          if (!b.ok) throw new Error(b.error);
          $('aiText').value = ''; grow(); files = []; draw(); sk.clear();
          hp.cmd('edit', 0);
        },
      });
      return;
    }

    $('aiGo').disabled = true; $('aiGo').classList.add('busy');
    const r = await hp.ai('newDeck', { text, accountId: accId, files, style, skills: pickedSkills });
    $('aiGo').classList.remove('busy'); grow();
    if (!r.ok) {
      err(r.error);
      if (r.code === 'NO_AI_ACCOUNT') openSetup('quick');
      return;
    }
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
  const [st, ly] = await Promise.all([hp.ai('styles'), hp.ai('layouts')]);
  if (ly.ok) layoutsList = ly.list || [];
  if (st.ok) {
    stylesList = st.list || [];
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
  await loadAccounts();
})();
