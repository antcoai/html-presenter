// Khung chat Trợ lý AI trong trình sửa.
(async () => {
  const $ = id => document.getElementById(id);
  const pane = $('aiPane');
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const IC = {
    clip: '<svg viewBox="0 0 24 24"><path d="M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7L9.2 17a1.7 1.7 0 0 1-2.4-2.4L14 7.5"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/></svg>',
    send: '<svg viewBox="0 0 24 24"><path d="M12 20V5M5 12l7-7 7 7"/></svg>',
    stop: '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.5" class="fill"/></svg>',
    fresh: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  };
  pane.innerHTML = `
    <div class="aiLog" id="aiLog"></div>
    <form class="aiBox" id="aiBox">
      <div class="aiQuick" id="aiQuick"><span class="aiCtx" id="aiCtx"></span><button type="button" class="pin" id="aiPin"></button><button type="button" data-q="Làm đẹp lại slide này, giữ nguyên nội dung.">Làm đẹp</button><button type="button" data-q="Rút gọn chữ trên slide này cho dễ đọc khi chiếu, giữ đủ ý.">Rút gọn</button><button type="button" data-q="Viết ghi chú người nói cho slide này.">Viết ghi chú</button><button type="button" data-q="Thêm một slide mới ngay sau slide này, phát triển tiếp ý của nó.">Thêm slide tiếp</button></div>
      <div class="chips" id="aiChips"></div>
      <textarea id="aiText" rows="1" placeholder="Nhờ AI sửa trang này…"></textarea>
      <div class="aiBar">
        <button type="button" class="ib" id="aiClip" title="Đính kèm ảnh, PDF, Word, PowerPoint, Excel">${IC.clip}</button>
        <button type="button" class="skBtn" id="aiSkill" title="Kỹ năng cho trợ lý (gõ / để chọn nhanh)">Kỹ năng</button>
        <span class="dot" id="aiDot"></span><select id="aiAcc" title="Tài khoản AI (đổi giữa chừng vẫn giữ ngữ cảnh)"></select>
        <button type="button" class="ib" id="aiGear" title="Tài khoản AI">${IC.gear}</button>
        <button type="button" class="ib" id="aiFresh" title="Trò chuyện mới">${IC.fresh}</button>
        <button class="ib go" id="aiGo" title="Gửi (Enter)">${IC.send}</button>
      </div>
      <input type="file" id="aiPick" multiple hidden accept="image/*,.pdf,.docx,.pptx,.xlsx,.txt,.md,.csv">
    </form>
    <div class="aiSet" id="aiSet" hidden></div>`;
  const log = $('aiLog'), ta = $('aiText');
  let msgs = [], key = null, running = false, files = [], accounts = [], uploading = 0;
  let pins = [], auto = true;   // trang đính kèm: pins = file các slide đã ghim; auto = tự kèm trang đang mở

  const call = async (name, ...a) => { const r = await hp.ai(name, ...a); if (!r.ok) throw new Error(r.error); return r; };
  const toast = (m, e) => window.__editor && window.__editor.toast(m, e);
  const attempt = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

  const box = $('aiBox'), set = $('aiSet');
  const sk = Skills.attach({ ta, button: $('aiSkill'), toast });
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(180, ta.scrollHeight) + 'px'; };

  // ───── cột phải: 2 tab. Ô chat nằm trong tab Trợ lý AI, hoặc dưới slide khi ở tab Thuộc tính ─────
  function tab(t) {
    document.querySelectorAll('[data-rtab]').forEach(b => b.classList.toggle('on', b.dataset.rtab === t));
    $('inspector').hidden = t !== 'props'; pane.hidden = t !== 'ai';
    localStorage.setItem('hp-rtab', t);
    if (t === 'ai') pane.insertBefore(box, set); else $('aiDock').append(box);
    grow();
  }
  document.querySelectorAll('[data-rtab]').forEach(b => { b.onclick = () => (b.dataset.rtab === 'ai' ? showChat() : tab('props')); });
  /** Đưa người dùng tới khung chat. */
  function showChat() { tab('ai'); log.scrollTop = log.scrollHeight; ta.focus(); }

  // ───── hiển thị hội thoại ─────
  function md(t) {
    const inl = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    let out = '', list = '';
    const close = () => { if (list) { out += `</${list}>`; list = ''; } };
    for (const line of String(t).split('\n')) {
      const m = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(line);
      if (m) { const k = m[1] ? 'ul' : 'ol'; if (list !== k) { close(); out += `<${k}>`; list = k; } out += `<li>${inl(m[3])}</li>`; continue; }
      if (!line.trim()) continue;
      close();
      const h = /^#+\s+(.*)$/.exec(line);
      out += h ? `<p><b>${inl(h[1])}</b></p>` : `<p>${inl(line)}</p>`;
    }
    close();
    return out;
  }
  function html(m) {
    const chips = (m.files || []).length ? `<div class="chips" style="margin-top:5px">${m.files.map(f => `<span class="chip">${esc(f.name)}</span>`).join('')}</div>` : '';
    if (m.role === 'user') return esc(m.text) + chips;
    const parts = m.parts.map(p => p.t === 'text' ? md(p.text) : p.t === 'note' ? `<div class="note">${esc(p.text)}</div>`
      : `<div class="step ${p.ok === undefined ? 'run' : p.ok ? 'ok' : 'bad'}"${p.note ? ` title="${esc(p.note)}"` : ''}><i>${p.ok === undefined ? '●' : p.ok ? '✓' : '!'}</i><span>${esc(p.label)}</span></div>`).join('');
    const last = m.parts[m.parts.length - 1];
    const busy = m.state === 'run' && !(last && last.t === 'tool' && last.ok === undefined) ? '<div class="work-dots">Đang làm…</div>' : '';
    const end = [m.state === 'stop' ? 'Đã dừng' : '', m.undone ? 'Đã hoàn tác' : '', m.canUndo ? `<button data-undo="${m.id}">Hoàn tác lượt này</button>` : ''].filter(Boolean).map(x => x.startsWith('<') ? x : `<span>${x}</span>`).join('');
    return `<div class="who">${esc(m.account || 'Trợ lý')}</div>${parts}${busy}${m.error ? `<div class="err">${esc(m.error)}</div>` : ''}${end ? `<div class="end">${end}</div>` : ''}`;
  }
  const atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  function put(m) {
    const stick = atEnd();
    let el = log.querySelector(`[data-m="${m.id}"]`);
    if (!el) { const e = log.querySelector('.aiEmpty'); if (e) e.remove(); el = document.createElement('div'); el.className = 'm ' + m.role; el.dataset.m = m.id; log.appendChild(el); }
    el.innerHTML = html(m);
    if (stick || m.role === 'user') log.scrollTop = log.scrollHeight;
  }
  const SUG = ['Làm bài trình bày 10 slide về: ', 'Làm đẹp lại slide này, giữ nguyên nội dung', 'Viết ghi chú người nói cho mọi slide', 'Rút gọn chữ ở các slide quá nhiều chữ'];
  function drawAll() {
    log.innerHTML = '';
    if (msgs.length) return msgs.forEach(put);
    log.innerHTML = `<div class="aiEmpty"><b>Bạn muốn làm gì với bộ slide?</b>Gõ yêu cầu ở ô bên dưới hoặc đính kèm tài liệu. Trợ lý sửa thẳng vào slide, và bạn hoàn tác được.<div class="aiSug">${SUG.map(s => `<button type="button">${esc(s)}</button>`).join('')}</div></div>`;
  }
  log.onclick = attempt(async e => {
    const u = e.target.closest('[data-undo]');
    if (u) { u.disabled = true; await window.__editor.settle(); await call('undo', u.dataset.undo); toast('Đã hoàn tác lượt của trợ lý'); return; }
    const s = e.target.closest('.aiSug button'); if (s) { ta.value = s.textContent; grow(); ta.focus(); }
  });
  function setRun(on) { running = on; const b = $('aiGo'); b.innerHTML = on ? IC.stop : IC.send; b.title = on ? 'Dừng' : 'Gửi (Enter)'; $('aiFresh').disabled = on; }
  async function refresh() { const r = await call('state'); msgs = r.messages; key = r.key; setRun(r.running); drawAll(); log.scrollTop = log.scrollHeight; }
  hp.on('ai', ev => {
    if (ev.type === 'msg') { if (ev.key !== key) return; const i = msgs.findIndex(m => m.id === ev.msg.id); if (i < 0) msgs.push(ev.msg); else msgs[i] = ev.msg; put(ev.msg); }
    if (ev.type === 'running') setRun(ev.on);
    if (ev.type === 'reset') refresh();
  });
  let deckRoot = null;
  hp.on('deck', d => { if (d && d.base !== deckRoot) { if (deckRoot) refresh(); deckRoot = d.base; } });

  // ───── ô nhập ─────
  ta.oninput = grow;
  ta.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!running) $('aiBox').requestSubmit(); } };
  $('aiBox').onsubmit = attempt(async e => {
    e.preventDefault();
    if (running) return call('stop');
    if (uploading) return toast('Đang tải file lên, chờ một chút');
    const text = ta.value.trim() || sk.text(); if (!text && !files.length) return;
    await ask(text);
    ta.value = ''; grow();
  });
  async function ask(text, selection) {
    const E = window.__editor; if (E) await E.settle();
    await call('send', { text, skills: sk.ids(), accountId: $('aiAcc').value || localStorage.getItem('hp-ai-account'), files, pages: pages(), slide: E && auto ? E.idx : undefined, selection: !auto ? '' : selection ?? (E ? E.selHtml : '') });
    files = []; pins = []; auto = true; sk.clear(); drawFiles(); showChat();
  }
  $('aiQuick').onclick = attempt(async e => { const b = e.target.closest('[data-q]'); if (b && !running) { auto = true; pins = []; await ask(b.dataset.q, ''); } });
  // cho biết trợ lý đang nhắm vào đâu: slide nào, khối nào đang chọn, hoặc đang làm bước nào
  setInterval(() => {
    const E = window.__editor, c = $('aiCtx'); if (!E || !c) return;
    let t = '';
    if (running) { const m = msgs[msgs.length - 1], p = m && m.parts && [...m.parts].reverse().find(x => x.t === 'tool'); t = p ? p.label + '…' : 'Đang làm…'; }
    if (c.textContent !== t) c.textContent = t;
    const key = JSON.stringify([E.idx, E.selName, pins, auto, E.slides.map(s => s.file + s.title)]);
    if (key !== chipKey) { chipKey = key; drawFiles(); }
    $('aiQuick').querySelectorAll('[data-q]').forEach(b => { b.disabled = running; });
  }, 300);
  // ───── trang đính kèm ─────
  let chipKey = '';
  const at = f => window.__editor.slides.findIndex(s => s.file === f);
  function pages() {
    const E = window.__editor; if (!E) return [];
    return [...new Set([...pins.map(at).filter(i => i >= 0), ...(auto ? [E.idx] : [])])].sort((a, b) => a - b);
  }
  function pin(i) { const s = window.__editor.slides[i]; if (s && !pins.includes(s.file)) pins.push(s.file); drawFiles(); }
  function pageChips() {
    const E = window.__editor; if (!E || !E.slides[E.idx]) return [];
    pins = pins.filter(f => at(f) >= 0);
    const chip = (cls, text, title, off, go) => {
      const c = document.createElement('span'); c.className = 'chip page ' + cls; c.title = title;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'nm'; b.textContent = text; if (go) b.onclick = go; c.append(b);
      const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.textContent = '×'; x.title = 'Bỏ ra'; x.onclick = () => { off(); drawFiles(); }; c.append(x);
      return c;
    };
    const cur = E.slides[E.idx].file, name = i => `Trang ${i + 1} · ${E.slides[i].title}`;
    const out = pins.map(f => at(f)).sort((a, b) => a - b).map(i => chip('pinned', name(i), 'Đã ghim: gửi kèm cho trợ lý', () => { const f = E.slides[i].file; pins = pins.filter(p => p !== f); if (f === cur) auto = false; }, () => E.loadSlide(i)));
    if (auto && !pins.includes(cur)) out.push(chip('', name(E.idx), 'Trang đang mở: tự gửi kèm cho trợ lý', () => { auto = false; }));
    if (auto && E.selName) out.push(chip('blk', 'Khối: ' + E.selName, 'Khối đang chọn trên slide', () => E.clearSel()));
    const p = $('aiPin'), pinned = pins.includes(cur);
    p.hidden = pinned;
    p.textContent = auto ? '+ Ghim trang này' : '+ Đính kèm trang này';
    p.title = auto ? 'Giữ trang này trong tin nhắn để chuyển sang trang khác và gửi kèm nhiều trang' : 'Gửi kèm trang đang mở cho trợ lý';
    return out;
  }
  $('aiPin').onclick = () => { if (auto) pin(window.__editor.idx); else { auto = true; drawFiles(); } ta.focus(); };
  function drawFiles() {
    $('aiChips').replaceChildren(...pageChips(), ...files.map(f => { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.title = 'Bỏ file này'; b.textContent = f.name + '  ×'; b.onclick = () => { files = files.filter(x => x !== f); drawFiles(); }; return b; }));
    if (uploading) { const s = document.createElement('span'); s.className = 'chip'; s.textContent = 'Đang đọc file…'; $('aiChips').append(s); }
  }
  async function addFiles(list) {
    for (const f of list) {
      uploading++; drawFiles();
      try { const r = await hp.aiAttach(f.name, await f.arrayBuffer()); if (!r.ok) throw new Error(r.error); files.push(r.file); } catch (e) { toast(e.message, true); }
      uploading--; drawFiles();
    }
  }
  $('aiClip').onclick = () => { $('aiPick').value = ''; $('aiPick').click(); };
  $('aiPick').onchange = () => addFiles([...$('aiPick').files]);
  ta.onpaste = e => { const fs = [...e.clipboardData.files]; if (fs.length) { e.preventDefault(); addFiles(fs); } };
  for (const z of [pane, $('aiDock')]) {
    z.ondragover = e => { e.preventDefault(); box.classList.add('drop'); };
    z.ondragleave = () => box.classList.remove('drop');
    z.ondrop = e => { e.preventDefault(); box.classList.remove('drop'); const i = e.dataTransfer.getData('text/x-hp-slide'); if (i !== '') pin(+i); else addFiles([...e.dataTransfer.files]); };
  }
  $('aiFresh').onclick = attempt(() => call('clear'));

  // ───── tài khoản ─────
  const acc = $('aiAcc');
  async function loadAccounts() {
    if (!accounts.length) showAccounts((await call('accounts', true)).list);
    showAccounts((await call('accounts')).list);
  }
  function showAccounts(list) {
    accounts = list;
    acc.replaceChildren(...accounts.map(a => new Option(a.label + (a.status.loggedIn || a.status.pending ? '' : ' · chưa đăng nhập'), a.id)));
    const want = localStorage.getItem('hp-ai-account');
    acc.value = (accounts.find(a => a.id === want) || accounts.find(a => a.status.loggedIn) || accounts[0]).id;
    dot();
  }
  function dot() { const a = accounts.find(x => x.id === acc.value); $('aiDot').classList.toggle('on', !!(a && a.status.loggedIn)); }
  acc.onchange = () => { localStorage.setItem('hp-ai-account', acc.value); dot(); };
  const logins = {};
  function drawSet() {
    set.innerHTML = `<h3>Tài khoản AI<button type="button" class="ib" data-x title="Đóng">✕</button></h3>` + accounts.map(a => {
      const s = a.status, L = logins[a.id];
      return `<div class="acc" data-a="${esc(a.id)}"><div class="t"><span class="dot ${s.loggedIn ? 'on' : ''}"></span><b>${esc(a.label)}</b>
        ${s.missing ? '' : s.loggedIn ? (a.hasKey || !a.removable ? '' : '<button class="btn" data-do="logout">Đăng xuất</button>') : L && L.running ? '<button class="btn" data-do="cancel">Huỷ</button>' : '<button class="btn" data-do="login">Đăng nhập</button>'}
        ${a.removable ? '<button class="btn danger" data-do="remove">Xoá</button>' : ''}</div>
        <div class="d">${esc(s.detail)}${s.install ? `<br>Mở Terminal và chạy: <code>${esc(s.install)}</code>` : ''}</div>
        ${L ? `<div class="login">${L.error && !L.running ? esc(L.error) : L.url ? `1. <a href="${esc(L.url)}" target="_blank" rel="noopener">Mở trang đăng nhập</a>${L.code ? `<br>2. Nhập mã: <span class="code">${esc(L.code)}</span>` : ''}${a.provider === 'claude' ? '<br>2. Nếu trang đưa mã xác nhận, dán vào đây:<div class="row"><input data-code placeholder="Mã xác nhận"><button class="btn" data-do="code">Gửi</button></div>' : ''}` : 'Đang lấy link đăng nhập…'}</div>` : ''}
        <details><summary>Khoá API, mô hình</summary>
          <div class="row"><input type="password" data-key autocomplete="off" placeholder="${a.hasKey ? 'Đang dùng khoá API' : 'Khoá API (trả tiền theo lượt)'}"><button class="btn" data-do="key">Lưu</button>${a.hasKey ? '<button class="btn" data-do="nokey">Bỏ</button>' : ''}</div>
          <div class="row"><input data-model placeholder="Mô hình (để trống = mặc định)" value="${esc(a.model)}"><button class="btn" data-do="model">Lưu</button></div></details></div>`;
    }).join('') + `<div class="btns"><button class="btn" data-add="claude">+ Claude khác</button><button class="btn" data-add="codex">+ ChatGPT khác</button></div>`;
  }
  async function watchLogin(id) {
    for (;;) {
      await new Promise(r => setTimeout(r, 1200));
      const L = (await call('loginState', id)).login;
      if (!L) { delete logins[id]; break; }
      const typing = set.contains(document.activeElement) && document.activeElement.matches('input');
      const changed = JSON.stringify(L) !== JSON.stringify(logins[id]);
      logins[id] = L;
      if (L.running) { if (changed && !typing) drawSet(); continue; }
      if (L.ok) { delete logins[id]; toast('Đã đăng nhập'); localStorage.setItem('hp-ai-account', id); }
      break;
    }
    await loadAccounts(); drawSet();
  }
  $('aiGear').onclick = attempt(async () => { showChat(); drawSet(); set.hidden = false; await loadAccounts(); drawSet(); });
  set.onclick = attempt(async e => {
    if (e.target.closest('[data-x]')) { set.hidden = true; return; }
    const add = e.target.closest('[data-add]');
    if (add) { const p = add.dataset.add; const n = accounts.filter(a => a.provider === p).length + 1; await call('addAccount', p, (p === 'claude' ? 'Claude ' : 'ChatGPT ') + n); await loadAccounts(); return drawSet(); }
    const b = e.target.closest('[data-do]'); if (!b) return;
    const box = b.closest('.acc'), id = box.dataset.a; b.disabled = true;
    try {
      switch (b.dataset.do) {
        case 'login': logins[id] = (await call('login', id)).login; drawSet(); watchLogin(id).catch(() => {}); return;
        case 'cancel': await call('loginCancel', id); delete logins[id]; break;
        case 'code': await call('loginCode', id, box.querySelector('[data-code]').value); toast('Đang kiểm tra mã…'); return;
        case 'logout': await call('logout', id); break;
        case 'remove': await call('removeAccount', id); break;
        case 'key': { const v = box.querySelector('[data-key]').value.trim(); if (!v) return; await call('updateAccount', id, { apiKey: v }); break; }
        case 'nokey': await call('updateAccount', id, { apiKey: '' }); break;
        case 'model': await call('updateAccount', id, { model: box.querySelector('[data-model]').value }); toast('Đã lưu'); break;
      }
      await loadAccounts(); drawSet();
    } finally { b.disabled = false; }
  });

  tab(localStorage.getItem('hp-rtab') === 'ai' ? 'ai' : 'props');
  await attempt(refresh)();
  await attempt(loadAccounts)();
})();
