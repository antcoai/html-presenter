// Hộp "Kết nối AI": dùng chung cho trang chính và trình sửa. Chưa nối nhà cung cấp nào thì tự hiện.
(() => {
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const WHO = {
    claude: { name: 'Claude', desc: 'Đăng nhập bằng tài khoản Claude (gói Pro hoặc Max)' },
    codex: { name: 'ChatGPT', desc: 'Đăng nhập bằng tài khoản ChatGPT' },
    gemini: { name: 'Gemini', desc: 'Dùng khoá Gemini API, lấy bằng tài khoản Google' },
  };
  const dlg = document.createElement('dialog');
  dlg.id = 'aiConnect'; dlg.setAttribute('aria-labelledby', 'acT');
  document.body.append(dlg);
  let list = [], canInstall = false, loaded = false;
  const logins = {}, installs = {}, keyOpen = {}, errs = {}, more = {}, checks = {};
  const call = async (n, ...a) => { const r = await hp.ai(n, ...a); if (!r.ok) throw new Error(r.error); return r; };
  // Dùng được = đã đăng nhập và lần thử hỏi gần nhất (nếu có) không lỗi.
  const usable = a => a.status.loggedIn && !(checks[a.id] && checks[a.id].error);
  const any = () => list.some(usable);
  const current = () => localStorage.getItem('hp-ai-account');
  async function refresh() { const r = await call('accounts'); list = r.list; canInstall = r.canInstall; loaded = true; }
  /** Báo cho các màn khác (trang chính, trình sửa) cập nhật danh sách tài khoản. */
  function changed() { localStorage.setItem('hp-ai-tick', Date.now()); dispatchEvent(new Event('hp-ai-accounts')); }
  addEventListener('storage', e => { if (e.key === 'hp-ai-tick' || e.key === 'hp-ai-account') dispatchEvent(new Event('hp-ai-accounts')); });
  function use(id) { localStorage.setItem('hp-ai-account', id); changed(); }

  function loginBox(a) {
    const L = logins[a.id]; if (!L) return '';
    if (L.error && !L.running) return `<p class="acErr">${esc(L.error)}</p>`;
    if (!L.url) return '<div class="acStep">Đang mở trang đăng nhập…</div>';
    return `<div class="acStep"><span>1. <a href="${esc(L.url)}" target="_blank" rel="noopener">Mở trang đăng nhập ${WHO[a.provider].name}</a></span>
      ${L.code ? `<span>2. Nhập mã này: <code class="acCode">${esc(L.code)}</code></span>` : ''}
      ${a.provider === 'claude' ? '<span>2. Trang đưa mã thì dán vào đây:</span><form class="acRow" data-f="code"><input data-code aria-label="Mã đăng nhập" autocomplete="off"><button class="acB">Gửi mã</button></form>' : ''}
      <span class="acWait">Đang chờ bạn đăng nhập… <button type="button" class="acLink" data-do="cancel">Huỷ</button></span></div>`;
  }
  function row(a) {
    const s = a.status, W = WHO[a.provider], L = logins[a.id], I = installs[a.provider], on = s.loggedIn, cur = on && a.id === current();
    const busy = L && L.running;
    let act = '';
    if (busy) act = '';
    else if (on) act = cur ? '<span class="acOn">Đang dùng</span>' : '<button type="button" class="acB" data-do="use">Dùng</button>';
    else if (a.keyOnly) act = keyOpen[a.id] ? '' : '<button type="button" class="acB pri" data-do="showkey">Kết nối</button>';
    else if (s.missing) act = I && I.running ? '<span class="acWait">Đang cài…</span>' : canInstall ? '<button type="button" class="acB pri" data-do="install">Cài đặt</button>' : '';
    else act = '<button type="button" class="acB pri" data-do="login">Kết nối</button>';
    const key = a.keyOnly && keyOpen[a.id] && !on ? `<div class="acStep"><span>1. <a href="${esc(a.keyUrl)}" target="_blank" rel="noopener">Mở Google AI Studio để lấy khoá</a></span><span>2. Dán khoá vào đây:</span>
      <form class="acRow" data-f="key"><input type="password" data-key aria-label="Khoá Gemini API" autocomplete="off"><button class="acB pri">Kết nối</button></form></div>` : '';
    const miss = s.missing && !(I && I.running) ? `<div class="acStep"><span>${canInstall ? `Cần cài thêm công cụ của ${W.name} (chỉ làm một lần). Hoặc tự cài bằng lệnh:` : `Máy chủ chưa có công cụ của ${W.name}. Nhờ chủ máy chạy lệnh:`} <code>${esc(s.install)}</code></span></div>` : '';
    const C = on && checks[a.id];
    const st = C && C.running ? 'Đang thử hỏi AI…' : C && C.ms ? `${s.detail} · trả lời sau ${Math.max(1, Math.round(C.ms / 1000))} giây` : on ? s.detail : s.pending ? s.detail : W.desc;
    const chk = on && !busy && !(C && C.running) ? `<button type="button" class="acLink" data-do="check">${C && C.error ? 'Thử lại' : 'Kiểm tra'}</button>` : '';
    const extra = `<details class="acMore" ${more[a.id] ? 'open' : ''}><summary>Nâng cao</summary>
      ${a.keyOnly && !on ? '' : `<form class="acRow" data-f="key"><input type="password" data-key aria-label="Khoá API" autocomplete="off" placeholder="${a.hasKey ? 'Đang dùng khoá API, dán khoá mới để đổi' : 'Dùng khoá API thay cho đăng nhập'}"><button class="acB">Lưu</button>${a.hasKey ? '<button type="button" class="acB" data-do="nokey">Bỏ khoá</button>' : ''}</form>`}
      <form class="acRow" data-f="model"><input data-model aria-label="Mô hình" placeholder="Mô hình (để trống là mặc định)" value="${esc(a.model)}"><button class="acB">Lưu</button></form>
      <div class="acRow"><button type="button" class="acLink" data-do="add">Thêm tài khoản ${W.name} khác</button>${a.removable && on && !a.hasKey ? '<button type="button" class="acLink" data-do="logout">Đăng xuất</button>' : ''}${a.removable ? '<button type="button" class="acLink red" data-do="remove">Xoá tài khoản này</button>' : ''}</div></details>`;
    return `<section class="acItem${on ? ' on' : ''}${C && C.error ? ' bad' : ''}" data-a="${esc(a.id)}" data-p="${a.provider}"><div class="acHead"><i class="acDot" aria-hidden="true"></i><div class="acName"><b>${esc(a.label)}</b><span>${esc(st)}</span></div>${chk}${act}</div>
      ${C && C.error ? `<p class="acErr" role="alert">${esc(C.error)}</p>` : ''}
      ${loginBox(a)}${key}${miss}${I && I.error && !I.running ? `<p class="acErr">${esc(I.error)}</p>` : ''}${errs[a.id] ? `<p class="acErr" role="alert">${esc(errs[a.id])}</p>` : ''}${extra}</section>`;
  }
  function draw() {
    const ok = any(), y = dlg.scrollTop;
    dlg.innerHTML = `<div class="acTop"><div><h2 id="acT">${ok ? 'Tài khoản AI' : 'Kết nối AI để bắt đầu'}</h2>
      <p>${ok ? 'Đổi qua lại lúc nào cũng được, cuộc trò chuyện vẫn giữ nguyên.' : 'Trợ lý cần ít nhất một trong ba: Claude, ChatGPT hoặc Gemini. Chọn cái bạn đang có.'}</p></div><button type="button" class="acX" data-do="close" aria-label="Đóng">×</button></div>
      ${loaded ? list.map(row).join('') : '<p class="acWait">Đang kiểm tra các tài khoản trên máy…</p>'}
      <div class="acFoot"><button type="button" class="${ok ? 'acB pri' : 'acLink'}" data-do="close">${ok ? 'Xong' : 'Để sau'}</button></div>`;
    dlg.scrollTop = y;
  }
  const typing = () => dlg.contains(document.activeElement) && document.activeElement.matches('input') && document.activeElement.value;
  const later = () => new Promise(r => setTimeout(r, 1200));
  async function connected(id) { if (!list.some(a => a.id === current() && usable(a))) localStorage.setItem('hp-ai-account', id); changed(); draw(); quiet(check(id)); }
  /** Hỏi thử AI một câu ngắn. Trả về true nếu trả lời được. */
  async function check(id) {
    checks[id] = { running: true }; if (dlg.open) draw();
    let ok = false;
    try { const r = await call('check', id); checks[id] = { ms: r.ms }; ok = true; try { localStorage.setItem('hp-ai-ok', JSON.stringify({ id, at: Date.now() })); } catch {} }
    catch (e) { checks[id] = { error: e.message }; }
    changed(); if (dlg.open && !typing()) draw();
    return ok;
  }
  async function watchLogin(id) {
    for (;;) {
      await later();
      const L = (await call('loginState', id)).login;
      if (!L) { delete logins[id]; break; }
      const diff = JSON.stringify(L) !== JSON.stringify(logins[id]);
      logins[id] = L;
      if (L.running) { if (diff && !typing()) draw(); continue; }
      if (L.ok) { delete logins[id]; await refresh(); localStorage.setItem('hp-ai-account', id); return connected(id); }
      break;
    }
    await refresh(); changed(); draw();
  }
  async function watchInstall(p) {
    for (;;) {
      await later();
      const I = (await call('installState', p)).install; installs[p] = I || undefined;
      if (I && I.running) continue;
      await refresh(); changed(); draw(); return;
    }
  }
  const quiet = pr => pr.catch(e => console.error(e));
  const guard = fn => async e => {
    const t = fn === submit ? e.target : e.target.closest('[data-do]');
    if (!t) return;
    const item = t.closest('.acItem'), id = item && item.dataset.a, b = t.matches('button') ? t : t.querySelector('button');
    if (fn === submit) e.preventDefault();
    if (id) delete errs[id];
    if (b) b.disabled = true;
    try { await fn(t, id, item); }
    catch (x) { if (id) errs[id] = x.message; draw(); }
    finally { if (b) b.disabled = false; }
  };
  async function click(b, id, item) {
    const p = item && item.dataset.p;
    switch (b.dataset.do) {
      case 'close': return dlg.close();
      case 'use': use(id); return draw();
      case 'check': await check(id); return;
      case 'showkey': keyOpen[id] = true; draw(); { const i = dlg.querySelector(`[data-a="${id}"] [data-key]`); if (i) i.focus(); } return;
      case 'login': logins[id] = { running: true }; draw(); try { logins[id] = (await call('login', id)).login; } catch (e) { delete logins[id]; throw e; } draw(); quiet(watchLogin(id)); return;
      case 'cancel': await call('loginCancel', id); delete logins[id]; return draw();
      case 'install': installs[p] = (await call('install', p)).install; draw(); quiet(watchInstall(p)); return;
      case 'nokey': await call('updateAccount', id, { apiKey: '' }); break;
      case 'logout': await call('logout', id); break;
      case 'remove': if (b.dataset.sure) { await call('removeAccount', id); break; } b.dataset.sure = 1; b.textContent = 'Bấm lần nữa để xoá'; return;
      case 'add': { const n = list.filter(a => a.provider === p).length + 1; const r = await call('addAccount', p, `${WHO[p].name} ${n}`); keyOpen[r.id] = true; break; }
    }
    delete checks[id];
    await refresh(); changed(); draw();
  }
  async function submit(f, id) {
    if (f.dataset.f === 'code') { const v = f.querySelector('[data-code]').value.trim(); if (v) { await call('loginCode', id, v); f.querySelector('[data-code]').value = ''; } return; }
    if (f.dataset.f === 'key') { const v = f.querySelector('[data-key]').value.trim(); if (!v) return; await call('updateAccount', id, { apiKey: v }); delete keyOpen[id]; await refresh(); return connected(id); }
    if (f.dataset.f === 'model') { await call('updateAccount', id, { model: f.querySelector('[data-model]').value }); await refresh(); changed(); draw(); }
  }
  dlg.addEventListener('click', guard(click));
  dlg.addEventListener('submit', guard(submit));
  dlg.addEventListener('toggle', e => { const i = e.target.closest && e.target.closest('.acItem'); if (i) more[i.dataset.a] = e.target.open; }, true);
  dlg.addEventListener('close', () => { if (!any()) try { sessionStorage.setItem('hp-ai-later', 1); } catch {} });
  addEventListener('hp-ai-accounts', () => { if (dlg.open && !typing()) draw(); });

  async function open() {
    draw(); if (!dlg.open) dlg.showModal();
    try { await refresh(); } catch (e) { dlg.querySelector('.acWait, .acTop p').textContent = e.message; return; }
    draw();
  }
  /** Có nhà cung cấp nào dùng được chưa? Chưa thì mở hộp kết nối. */
  async function need() {
    if (any()) return true;
    try { await refresh(); } catch { return true; }  // không hỏi được thì cứ để máy chủ trả lời
    if (any()) { changed(); return true; }
    if (list.some(a => a.status.pending)) return true; // CLI trả lời chậm: chưa biết, đừng chặn
    open(); return false;
  }
  /**
   * Lúc mở app: bảo đảm có ít nhất một tài khoản AI trả lời được thật.
   * Chưa đăng nhập gì, hoặc đăng nhập rồi mà hỏi thử không được, thì bật hộp kết nối.
   */
  async function boot() {
    for (let k = 0; ; k++) {
      try { await refresh(); } catch { return open(); }
      if (list.some(a => a.status.loggedIn) || !list.some(a => a.status.pending) || k >= 3) break;
      await new Promise(r => setTimeout(r, 3000)); // công cụ AI trả lời chậm lúc máy mới bật
    }
    changed();
    const on = list.filter(a => a.status.loggedIn);
    if (!on.length) return open();
    const cur = on.find(a => a.id === current()) || on[0];
    let last = null; try { last = JSON.parse(localStorage.getItem('hp-ai-ok')); } catch {}
    if (last && last.id === cur.id && Date.now() - last.at < 6 * 3600e3) return; // vừa thử được trong 6 giờ qua
    for (const a of [cur, ...on.filter(x => x !== cur)]) {
      if (await check(a.id)) { if (a !== cur) use(a.id); return; }
    }
    open(); // đăng nhập rồi mà không tài khoản nào trả lời được
  }
  window.AiConnect = { open, need, boot, check };
  // Mở app: chưa nối gì, hoặc nối rồi mà hỏi không được, thì hiện luôn (trình sửa chạy ngầm trong trang chính thì để trang chính lo). "Để sau" → thôi tới lần mở sau.
  if (window.parent === window) {
    let skip = false; try { skip = !!sessionStorage.getItem('hp-ai-later'); } catch {}
    // Lần đầu mở app: hướng dẫn (guide.js) đang hiện, nó sẽ gọi need() khi đóng.
    if (window.HpGuide && HpGuide.active) skip = true;
    if (!skip && !new URLSearchParams(location.search).has('noai')) quiet(boot());
  }
})();
