// Màn chính: gõ mô tả → tạo bộ slide mới và mở trình sửa với trợ lý đang làm.
(async () => {
  const $ = id => document.getElementById(id);
  let files = [];
  const err = m => { $('aiErr').textContent = m || ''; $('aiErr').hidden = !m; };
  // đang mở bộ slide: nút trên thanh đưa về màn bắt đầu (có ô tạo bằng AI) và quay lại
  const bNew = $('bAiNew');
  const sync = () => { const start = !document.body.classList.contains('has'); bNew.querySelector('span').textContent = start ? 'Về bộ slide' : 'Tạo bằng AI'; };
  bNew.onclick = () => { document.body.classList.toggle('has'); sync(); if (!document.body.classList.contains('has')) $('aiText').focus(); };
  const showNew = d => { if (d) { bNew.hidden = false; sync(); } };
  hp.on('deck', showNew);
  hp.init().then(i => showNew(i.deck));
  const draw = () => {
    $('aiFiles').replaceChildren(...files.map(f => { const s = document.createElement('button'); s.type = 'button'; s.className = 'chip'; s.textContent = f.name + '  ×'; s.onclick = () => { files = files.filter(x => x !== f); draw(); }; return s; }));
  };
  $('aiClip').onclick = () => { $('aiPick').value = ''; $('aiPick').click(); };
  $('aiPick').onchange = async () => {
    for (const f of $('aiPick').files) { const r = await hp.aiAttach(f.name, await f.arrayBuffer()); if (r.ok) files.push(r.file); else err(r.error); }
    draw();
  };
  $('aiNew').onsubmit = async e => {
    e.preventDefault(); err(''); $('aiGo').disabled = true; $('aiGo').textContent = 'Đang tạo…';
    const r = await hp.ai('newDeck', { text: $('aiText').value, accountId: $('aiAcc').value, files });
    $('aiGo').disabled = false; $('aiGo').textContent = 'Tạo slide';
    if (!r.ok) return err(r.error);
    $('aiText').value = ''; files = []; draw();
    hp.cmd('edit', 0);
  };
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
