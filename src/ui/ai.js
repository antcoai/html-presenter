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
    <div class="aiChats" hidden><select id="aiChat" aria-label="Cuộc trò chuyện"></select><button type="button" class="ib" id="aiDel" title="Xoá cuộc trò chuyện này" aria-label="Xoá cuộc trò chuyện này"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button></div>
    <details class="aiMem" id="aiMem" hidden><summary title="Điều AI ghi nhớ về bộ slide này. Mọi AI (Claude, ChatGPT, Gemini) đều đọc.">AI đang nhớ <small id="aiMemN"></small></summary><div id="aiMemList"></div></details>
    <div class="aiLog" id="aiLog"></div>
    <form class="aiBox" id="aiBox">
      <div class="aiQueue" id="aiQueue" hidden></div>
      <div class="aiQuick" id="aiQuick"><span class="aiCtx" id="aiCtx"></span><button type="button" class="pin" id="aiPin"></button><button type="button" data-q="Làm đẹp lại slide này, giữ nguyên nội dung.">Làm đẹp</button><button type="button" data-q="Rút gọn chữ trên slide này cho dễ đọc khi chiếu, giữ đủ ý.">Rút gọn</button><button type="button" data-q="Viết ghi chú người nói cho slide này.">Viết ghi chú</button><button type="button" data-q="Thêm một slide mới ngay sau slide này, phát triển tiếp ý của nó.">Thêm slide tiếp</button></div>
      <div class="chips" id="aiChips"></div>
      <textarea id="aiText" rows="1" placeholder="Nhờ AI sửa trang này…"></textarea>
      <div class="aiBar">
        <button type="button" class="ib" id="aiClip" title="Đính kèm ảnh, PDF, Word, PowerPoint, Excel">${IC.clip}</button>
        <span class="dot" id="aiDot"></span><select id="aiAcc" title="Tài khoản AI (đổi giữa chừng vẫn giữ ngữ cảnh)"></select>
        <button type="button" class="ib" id="aiGear" title="Tài khoản AI">${IC.gear}</button>
        <button type="button" class="ib" id="aiFresh" title="Cuộc trò chuyện mới (cuộc cũ vẫn được giữ)">${IC.fresh}</button>
        <button class="ib go" id="aiGo" title="Gửi (Enter)">${IC.send}</button>
      </div>
      <input type="file" id="aiPick" multiple hidden accept="image/*,.pdf,.docx,.pptx,.xlsx,.txt,.md,.csv">
    </form>`;
  const log = $('aiLog'), ta = $('aiText');
  let msgs = [], key = null, running = false, queue = [], files = [], accounts = [], uploading = 0;
  let pins = [], auto = true;   // trang đính kèm: pins = file các slide đã ghim; auto = tự kèm trang đang mở

  const call = async (name, ...a) => { const r = await hp.ai(name, ...a); if (!r.ok) throw new Error(r.error); return r; };
  const toast = (m, e) => window.__editor && window.__editor.toast(m, e);
  const attempt = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

  const box = $('aiBox');
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(180, ta.scrollHeight) + 'px'; };

  // ───── cột phải: 2 tab. Ô chat nằm trong tab Trợ lý AI, hoặc dưới slide khi ở tab Thuộc tính ─────
  function tab(t) {
    document.querySelectorAll('[data-rtab]').forEach(b => b.classList.toggle('on', b.dataset.rtab === t));
    $('inspector').hidden = t !== 'props'; pane.hidden = t !== 'ai';
    localStorage.setItem('hp-rtab', t);
    if (t === 'ai') pane.append(box); else $('aiDock').append(box);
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
      : p.t === 'think' ? `<details class="think"><summary>Suy nghĩ</summary>${md(p.text)}</details>`
      : p.t !== 'tool' ? ''
      : `<div class="step ${p.ok === undefined ? 'run' : p.ok ? 'ok' : 'bad'}"${p.note ? ` title="${esc(p.note)}"` : ''}><i>${p.ok === undefined ? '●' : p.ok ? '✓' : '!'}</i><span>${esc(p.label)}</span></div>`).join('');
    const last = m.parts[m.parts.length - 1];
    const busy = m.state === 'run' && !(last && last.t === 'tool' && last.ok === undefined) ? '<div class="work-dots">Đang làm…</div>' : '';
    const end = [m.state === 'stop' ? 'Đã dừng' : '', m.undone ? 'Đã hoàn tác' : '', m.canUndo ? `<button data-undo="${m.id}">Hoàn tác lượt này</button>` : ''].filter(Boolean).map(x => x.startsWith('<') ? x : `<span>${x}</span>`).join('');
    return `<div class="who">${esc(m.account || 'Trợ lý')}</div>${parts}${busy}${m.error ? `<div class="err">${esc(m.error)}${/đăng nhập|chưa cài|khoá API|api key|log ?in|login|authenticat|unauthorized|\b401\b/i.test(m.error) ? '<button type="button" data-connect>Kết nối AI</button>' : ''}</div>` : ''}${end ? `<div class="end">${end}</div>` : ''}`;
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
    if (e.target.closest('[data-connect]')) return AiConnect.open();
    const u = e.target.closest('[data-undo]');
    if (u) { u.disabled = true; await window.__editor.settle(); await call('undo', u.dataset.undo); toast('Đã hoàn tác lượt của trợ lý'); return; }
    const s = e.target.closest('.aiSug button'); if (s) { ta.value = s.textContent; grow(); ta.focus(); }
  });
  // Như Claude Code: đang trả lời vẫn gõ và gửi được, tin xếp hàng chờ; ô trống thì nút là Dừng, có chữ thì là Gửi.
  const typed = () => !!(ta.value.trim() || files.length);
  function setRun(on) { running = on; goBtn(); }
  function goBtn() {
    const stop = running && !typed(), b = $('aiGo');
    if (b.dataset.k === String(stop)) return; b.dataset.k = stop;
    b.innerHTML = stop ? IC.stop : IC.send; b.title = stop ? 'Dừng (Esc)' : running ? 'Gửi tiếp: chờ trợ lý làm xong lượt này rồi gửi (Enter)' : 'Gửi (Enter)';
    ta.placeholder = running ? 'Gõ tiếp, trợ lý làm xong lượt này sẽ đọc…' : 'Nhờ AI sửa trang này…';
  }
  function drawQueue(list) {
    queue = list || [];
    const q = $('aiQueue'); q.hidden = !queue.length;
    q.replaceChildren(...queue.map(x => {
      const d = document.createElement('div'); d.className = 'qi'; d.dataset.q = x.id;
      const t = document.createElement('button'); t.type = 'button'; t.className = 'qt'; t.title = 'Sửa lại tin này'; t.textContent = x.text || x.files.map(f => f.name).join(', ');
      const k = document.createElement('span'); k.className = 'qs'; k.textContent = 'Đang chờ';
      const del = document.createElement('button'); del.type = 'button'; del.className = 'qx'; del.title = 'Bỏ tin này'; del.textContent = '×';
      d.append(t, k, del); return d;
    }));
  }
  // lấy tin về ô nhập để sửa (bấm vào tin) hoặc bỏ hẳn (×)
  $('aiQueue').onclick = attempt(async e => {
    const it = e.target.closest('.qi'); if (!it) return;
    const r = await call('unqueue', it.dataset.q);
    if (r.item && !e.target.closest('.qx')) restore([r.item]);
  });
  function restore(items) {
    const text = items.map(x => x.text).filter(Boolean).join('\n\n');
    ta.value = [text, ta.value.trim()].filter(Boolean).join('\n\n');
    for (const x of items) files.push(...(x.files || []).filter(f => !files.some(g => g.id === f.id)));
    drawFiles(); grow(); goBtn(); ta.focus();
  }
  // ───── điều AI ghi nhớ về bộ slide (dùng chung mọi AI); người dùng xoá được từng mục ─────
  const MEM_F = { goal: 'Mục tiêu', audience: 'Người nghe', tone: 'Giọng văn', style: 'Hình thức' };
  const MEM_K = { decision: 'Đã quyết', constraint: 'Ràng buộc', rejected: 'Không muốn', todo: 'Cần điền' };
  async function drawMem() {
    let b; try { b = (await call('brief')).brief; } catch { return; }
    const rows = [...Object.entries(MEM_F).filter(([k]) => b[k]).map(([k, l]) => [l, b[k], k]), ...b.items.map(x => [MEM_K[x.kind] || '', x.text, x.text])];
    $('aiMem').hidden = !rows.length; $('aiMemN').textContent = rows.length ? `(${rows.length})` : '';
    $('aiMemList').innerHTML = rows.map(([l, t, v]) => `<div class="mi"><span><b>${esc(l)}</b> ${esc(t)}</span><button type="button" data-rm="${esc(v)}" title="Bỏ mục này" aria-label="Bỏ: ${esc(t)}">×</button></div>`).join('');
  }
  $('aiMemList').onclick = attempt(async e => { const b = e.target.closest('[data-rm]'); if (b) { await call('briefRemove', b.dataset.rm); drawMem(); } });
  async function refresh() { drawMem(); const r = await call('state'); msgs = r.messages; key = r.key; setRun(r.running); drawQueue(r.queue); drawChats(r); drawAll(); log.scrollTop = log.scrollHeight; }
  // ───── các cuộc trò chuyện của bộ slide (app tự giữ, dùng chung cho mọi nhà cung cấp) ─────
  function drawChats(r) {
    $('aiChat').replaceChildren(...r.chats.map(c => new Option(c.title, c.id)));
    $('aiChat').value = r.chat;
    const d = $('aiDel'); d.hidden = !r.messages.length; delete d.dataset.sure; d.style.color = '';
  }
  $('aiChat').onchange = attempt(() => call('chatOpen', $('aiChat').value));
  $('aiDel').onclick = attempt(async () => {
    const d = $('aiDel');
    if (!d.dataset.sure) { d.dataset.sure = 1; d.style.color = '#b42318'; toast('Bấm lần nữa để xoá cuộc trò chuyện này'); setTimeout(() => { delete d.dataset.sure; d.style.color = ''; }, 4000); return; }
    await call('chatRemove', $('aiChat').value);
  });
  hp.on('ai', ev => {
    if (ev.type === 'msg') { if (ev.key !== key) return; const i = msgs.findIndex(m => m.id === ev.msg.id); if (i < 0) msgs.push(ev.msg); else msgs[i] = ev.msg; put(ev.msg); }
    if (ev.type === 'running') { setRun(ev.on); if (!ev.on || msgs.length < 3) call('state').then(drawChats, () => {}); }
    if (ev.type === 'reset') refresh();
    if (ev.type === 'brief') drawMem();
    if (ev.type === 'queue') { drawQueue(ev.queue); if (ev.restore && ev.restore.length) { restore(ev.restore); toast(ev.error || 'Đã dừng: tin đang chờ được đưa lại vào ô nhập'); } }
  });
  let deckRoot = null;
  hp.on('deck', d => { if (d && d.base !== deckRoot) { if (deckRoot) refresh(); deckRoot = d.base; } });

  // ───── ô nhập ─────
  ta.oninput = () => { grow(); goBtn(); };
  ta.onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (typed()) $('aiBox').requestSubmit(); }
    if (e.key === 'Escape' && running) { e.preventDefault(); e.stopPropagation(); call('stop'); }
  };
  $('aiBox').onsubmit = attempt(async e => {
    e.preventDefault();
    if (running && !typed()) return call('stop');
    if (uploading) return toast('Đang tải file lên, chờ một chút');
    const text = ta.value.trim(); if (!text && !files.length) return;
    if (await ask(text)) { ta.value = ''; grow(); goBtn(); }
  });
  async function ask(text, selection) {
    if (!await AiConnect.need()) return false;
    const E = window.__editor; if (E) await E.settle();
    await call('send', { text, accountId: $('aiAcc').value || localStorage.getItem('hp-ai-account'), files, pages: pages(), slide: E && auto ? E.idx : undefined, selection: !auto ? '' : selection ?? (E ? E.selHtml : '') });
    files = []; pins = []; auto = true; drawFiles(); showChat(); goBtn();
    return true;
  }
  $('aiQuick').onclick = attempt(async e => { const b = e.target.closest('[data-q]'); if (b) { auto = true; pins = []; await ask(b.dataset.q, ''); } });
  // cho biết trợ lý đang nhắm vào đâu: slide nào, khối nào đang chọn, hoặc đang làm bước nào
  setInterval(() => {
    const E = window.__editor, c = $('aiCtx'); if (!E || !c) return;
    let t = '';
    if (running) { const m = msgs[msgs.length - 1], p = m && m.parts && [...m.parts].reverse().find(x => x.t === 'tool'); t = p ? p.label + '…' : 'Đang làm…'; }
    if (c.textContent !== t) c.textContent = t;
    const key = JSON.stringify([E.idx, E.selName, pins, auto, E.slides.map(s => s.file + s.title)]);
    if (key !== chipKey) { chipKey = key; drawFiles(); }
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
    goBtn();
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
  $('aiFresh').onclick = attempt(async () => { await call('chatNew'); showChat(); });

  // ───── tài khoản ─────
  const acc = $('aiAcc');
  async function loadAccounts() {
    if (!accounts.length) showAccounts((await call('accounts', true)).list);
    showAccounts((await call('accounts')).list);
  }
  function showAccounts(list) {
    accounts = list;
    acc.replaceChildren(...accounts.map(a => new Option(a.label + (a.status.loggedIn || a.status.pending ? '' : ' · chưa kết nối'), a.id)));
    const want = localStorage.getItem('hp-ai-account');
    acc.value = (accounts.find(a => a.id === want) || accounts.find(a => a.status.loggedIn) || accounts[0]).id;
    dot();
  }
  function dot() { const a = accounts.find(x => x.id === acc.value); $('aiDot').classList.toggle('on', !!(a && a.status.loggedIn)); }
  acc.onchange = () => { localStorage.setItem('hp-ai-account', acc.value); dot(); };
  acc.addEventListener('change', () => { const a = accounts.find(x => x.id === acc.value); if (a && !a.status.loggedIn && !a.status.pending) AiConnect.open(); });
  $('aiGear').onclick = () => AiConnect.open();
  addEventListener('hp-ai-accounts', attempt(loadAccounts));

  tab(localStorage.getItem('hp-rtab') === 'ai' ? 'ai' : 'props');
  await attempt(refresh)();
  await attempt(loadAccounts)();
})();
