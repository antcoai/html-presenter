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
    e.preventDefault(); err(''); if (!await AiConnect.need()) return;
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
  }
  sel.onchange = () => localStorage.setItem('hp-ai-account', sel.value);
  addEventListener('hp-ai-accounts', accounts);
  await accounts();
})();
