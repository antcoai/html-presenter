// Cầu nối cho bản web: thay preload của Electron bằng HTTP + Server-Sent Events.
// Cùng một giao diện (src/ui) chạy được cả trong app Mac lẫn trên trình duyệt.
(function () {
  const page = location.pathname.replace(/^\//, '') || 'home.html';
  const isPresenter = page === 'presenter.html', isAudience = page === 'audience.html', isHome = !isPresenter && !isAudience;
  const listeners = {};
  const emit = (ch, ...a) => (listeners[ch] || []).forEach(fn => { try { fn(...a); } catch (e) { console.error(e); } });
  const post = (url, data) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data || {}) }).then(r => r.json());

  let state = null, prefs = null, gridOpen = false, sd = null;

  // ───── sự kiện từ server ─────
  // WebSocket (không bị giới hạn 6 kết nối/máy chủ); mất kết nối thì tự nối lại.
  (function connect() {
    const ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/api/ws');
    ws.onmessage = e => onEvent(e.data);
    ws.onclose = () => setTimeout(connect, 1000);
  })();
  function onEvent(data) {
    const { ch, args } = JSON.parse(data);
    if (ch === 'state') state = args[0];
    if (ch === 'prefs') prefs = args[0];
    if (ch === 'ended') {
      if (isAudience) window.close();
      if (isPresenter) location.href = '/';
      return;
    }
    emit(ch, ...args);
  }

  // ───── nhiều màn hình (Window Management API của Chrome) ─────
  async function loadScreens(ask) {
    if (!('getScreenDetails' in window)) return null;
    try {
      if (!ask) {
        const p = await navigator.permissions.query({ name: 'window-management' });
        if (p.state !== 'granted') return null;
      }
      sd = await window.getScreenDetails();
      sd.addEventListener('screenschange', () => emit('displays', displays(), prefs));
      return sd;
    } catch { return null; }
  }
  function displays() {
    if (!sd) return [];
    return sd.screens.map((s, i) => ({
      id: i, primary: s.isPrimary, label: s.label || (s.isPrimary ? 'Màn hình chính' : `Màn hình ${i + 1}`),
      size: `${s.width}×${s.height}`,
    }));
  }
  function audienceScreen() {
    if (!sd || sd.screens.length < 2) return null;
    const want = prefs && prefs.audienceDisplayId;
    if (want != null && sd.screens[want]) return sd.screens[want];
    return sd.screens.find(s => s !== sd.currentScreen) || null;
  }
  function openAudience() {
    const s = audienceScreen();
    const feat = s
      ? `popup=yes,left=${s.availLeft},top=${s.availTop},width=${s.availWidth},height=${s.availHeight}`
      : `popup=yes,width=1280,height=760,left=${screenX + 60},top=${screenY + 60}`;
    // Nếu cửa sổ màn chiếu đã mở thì chỉ đưa lên trước, không tải lại.
    let w = window.open('', 'hp-audience', feat);
    if (!w) { toast('Trình duyệt đã chặn cửa sổ màn chiếu. Hãy cho phép cửa sổ bật lên (popup) cho localhost, rồi bấm nút ⇄ Đổi màn.'); return null; }
    try { if (w.location.href === 'about:blank') w.location.href = '/audience.html'; } catch {}
    w.focus();
    return w;
  }

  // ───── phím tắt (trang + bên trong slide) ─────
  const MAP = {
    ArrowRight: 'next', ArrowDown: 'next', PageDown: 'next', ' ': 'next', Enter: 'next', n: 'next', N: 'next',
    ArrowLeft: 'prev', ArrowUp: 'prev', PageUp: 'prev', Backspace: 'prev', p: 'prev', P: 'prev',
    Home: 'first', End: 'last', b: 'black', B: 'black', '.': 'black', w: 'white', W: 'white', ',': 'white',
    r: 'replay', R: 'replay', g: 'grid', G: 'grid', '-': 'grid', Tab: 'toggleView', Escape: 'end',
  };
  function onKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isAudience && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); toggleFull(); return; }
    let t = MAP[e.key];
    const digit = /^[0-9]$/.test(e.key);
    if (!t && !digit) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (digit) return hp.cmd('digit', Number(e.key));
    if (t === 'next' && e.key === 'Enter' && state && state.digits) return hp.cmd('enterDigits');
    if (t === 'end' && gridOpen) return emit('grid', false);
    hp.cmd(t);
  }
  if (isPresenter || isAudience) {
    addEventListener('keydown', onKey, true);
    document.addEventListener('load', e => {
      if (e.target.tagName !== 'IFRAME') return;
      try { e.target.contentWindow.addEventListener('keydown', onKey, true); } catch {}
      if (isPresenter) try { e.target.contentDocument.querySelectorAll('video,audio').forEach(m => (m.muted = true)); } catch {}
    }, true);
  }

  // ───── màn chiếu: bấm để toàn màn hình ─────
  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  }
  if (isAudience) addEventListener('DOMContentLoaded', () => {
    const o = document.createElement('div');
    o.style.cssText = 'position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.82);backdrop-filter:blur(6px);cursor:pointer;font-family:-apple-system,system-ui,sans-serif;color:#fff;text-align:center';
    o.innerHTML = '<div style="padding:36px 48px;border-radius:18px;background:#1f1f1f;border:1px solid #3a3a3a;box-shadow:0 20px 60px rgba(0,0,0,.5);max-width:620px">'
      + '<div style="width:72px;height:72px;margin:0 auto 16px;border-radius:50%;background:#d35230;display:flex;align-items:center;justify-content:center;font-size:34px">⛶</div>'
      + '<div style="font-size:26px;font-weight:600">Bấm để chiếu toàn màn hình</div>'
      + '<div style="margin-top:10px;font-size:15px;line-height:1.55;color:#bdbdbd">Nếu cửa sổ này chưa nằm trên máy chiếu, hãy kéo nó sang đó trước.<br>Phím F: bật hoặc tắt toàn màn hình.</div></div>';
    o.onclick = e => { e.stopPropagation(); toggleFull(); o.remove(); };
    document.body.appendChild(o);
  });

  // ───── thông báo & hộp chọn gói ─────
  function toast(msg) {
    const t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = 'position:fixed;left:50%;bottom:48px;transform:translateX(-50%);z-index:200;max-width:640px;padding:12px 18px;border-radius:10px;background:#252423;color:#fff;font:14px/1.45 -apple-system,system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.3)';
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 6000);
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function openDialog() {
    return new Promise(async resolve => {
      const bg = document.createElement('div');
      bg.style.cssText = 'position:fixed;inset:0;z-index:150;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font-family:-apple-system,system-ui,sans-serif';
      bg.innerHTML = `
        <div style="width:min(720px,92vw);max-height:80vh;display:flex;flex-direction:column;background:#fff;border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,.3);overflow:hidden;color:#252423">
          <div style="padding:20px 24px 6px;font-size:18px;font-weight:600">Mở gói slide</div>
          <div style="padding:0 24px;color:#605e5c;font-size:13px">Nhập đường dẫn thư mục / file .zip trên máy, hoặc chọn một gói tìm thấy bên dưới.</div>
          <form style="display:flex;gap:8px;padding:14px 24px">
            <input name="p" placeholder="/đường/dẫn/tới/goi-slide" style="flex:1;height:38px;padding:0 12px;border:1px solid #c8c6c4;border-radius:8px;font:14px ui-monospace,Menlo,monospace">
            <button style="height:38px;padding:0 18px;border:0;border-radius:8px;background:#c43e1c;color:#fff;font-weight:600;cursor:pointer">Mở</button>
          </form>
          <div class="err" style="display:none;margin:0 24px 8px;padding:10px 12px;border-radius:8px;background:#fde7e9;color:#a4262c;font-size:13px"></div>
          <div style="padding:4px 24px 6px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#8a8886" class="rootlbl">Đang tìm…</div>
          <div class="list" style="overflow:auto;padding:0 12px 12px"></div>
          <div style="padding:12px 24px;border-top:1px solid #edebe9;text-align:right"><button class="x" style="height:34px;padding:0 16px;border:1px solid #c8c6c4;border-radius:8px;background:#fff;cursor:pointer">Đóng</button></div>
        </div>`;
      document.body.appendChild(bg);
      const close = v => { bg.remove(); removeEventListener('keydown', k, true); resolve(v); };
      const k = e => { if (e.key === 'Escape') close(null); };
      addEventListener('keydown', k, true);
      bg.onclick = e => { if (e.target === bg || e.target.classList.contains('x')) close(null); };
      const err = bg.querySelector('.err');
      const tryOpen = async p => {
        const r = await post('/api/open', { path: p });
        if (r.error) { err.textContent = r.error; err.style.display = 'block'; return; }
        close(r.deck);
      };
      bg.querySelector('form').onsubmit = e => { e.preventDefault(); const p = e.target.p.value.trim(); if (p) tryOpen(p); };
      bg.querySelector('input').focus();
      const { root, decks } = await fetch('/api/decks').then(r => r.json());
      bg.querySelector('.rootlbl').textContent = `Gói tìm thấy trong ${root} (${decks.length})`;
      bg.querySelector('.list').innerHTML = decks.map(d => `
        <div data-p="${esc(d.path)}" style="display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:8px;cursor:pointer" onmouseover="this.style.background='#f3f2f1'" onmouseout="this.style.background=''">
          <div style="width:40px;height:28px;border-radius:4px;background:#fbe9e4;color:#c43e1c;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700">HTML</div>
          <div style="flex:1;min-width:0"><b style="font-size:14px;font-weight:600">${esc(d.title)}</b>
            <div style="font-size:12px;color:#8a8886;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(d.path)}</div></div>
          <small style="color:#8a8886">${d.count} slide</small>
        </div>`).join('') || '<div style="padding:12px;color:#8a8886;font-size:13px">Không tìm thấy gói nào có deck.json.</div>';
      bg.querySelector('.list').onclick = e => { const r = e.target.closest('[data-p]'); if (r) tryOpen(r.dataset.p); };
    });
  }

  const call = (fn, ...args) => post('/api/edit/' + fn, { args });
  // ───── API giống preload.js ─────
  window.hp = {
    edit: {
      ops: (file, ops, v) => call('ops', file, ops, v),
      undo: file => call('undo', file),
      redo: file => call('redo', file),
      history: file => call('history', file),
      slides: (action, args) => call('slides', action, args),
      upload: (file, name, buf) => fetch(`/api/edit/upload?file=${encodeURIComponent(file)}&name=${encodeURIComponent(name)}`, { method: 'POST', body: buf }).then(r => r.json()),
      components: () => call('components'),
      saveComponent: p => call('saveComponent', p),
      deleteComponent: id => call('deleteComponent', id),
      insertComponent: (...a) => call('insertComponent', ...a),
      exportZip: () => call('exportZip'),
    },
    async init() {
      const r = await fetch('/api/init').then(r => r.json());
      state = r.state; prefs = r.prefs;
      if (await loadScreens(false)) r.displays = displays();
      if (isPresenter && !r.state.showing) location.href = '/';
      return r;
    },
    ai: (name, ...args) => fetch('/api/ai/' + name, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hp': '1' }, body: JSON.stringify({ args }) }).then(r => r.json()),
    aiAttach: (name, buf) => fetch('/api/ai/attach?name=' + encodeURIComponent(name), { method: 'POST', headers: { 'x-hp': '1' }, body: buf }).then(r => r.json()),
    openDialog,
    openPath: async p => { const r = await post('/api/open', { path: p }); if (r.error) toast(r.error); return r.deck || null; },
    forgetRecent: p => post('/api/forget', { path: p }),
    newDeck: async () => ({ ok: false, error: 'Tạo bộ slide mới chỉ hỗ trợ trên ứng dụng desktop.' }),
    setLang: async () => ({ lang: 'vi' }),
    setQrPos: async () => ({}),
    exportPdf: async () => ({ ok: false, error: 'Chức năng Xuất PDF chỉ hỗ trợ trên ứng dụng desktop.' }),
    exportQa: async () => ({ ok: false, error: 'Chỉ hỗ trợ trên desktop.' }),
    remoteToggle: async () => ({ running: false }),
    remoteInfo: async () => ({ running: false }),
    tunnelInfo: async () => ({ running: false }),
    tunnelDownload: async () => ({ running: false }),
    tunnelToggle: async () => ({ running: false }),
    tunnelCustom: async () => ({ running: false }),
    drawEvent: ev => emit('draw-event', ev),
    pathForFile: () => { toast('Bản web không nhận kéo thả. Hãy dùng nút “Mở gói…”.'); return ''; },
    select: i => post('/api/select', { i }),
    cmd(type, arg) {
      if (type === 'gridState') { gridOpen = !!arg; return; }
      if (type === 'start') {
        openAudience();                      // phải mở ngay trong lúc bấm, nếu không trình duyệt chặn
        post('/api/cmd', { type, arg }).then(() => { location.href = '/presenter.html'; });
        return;
      }
      if (type === 'toggleView' || type === 'swap') { openAudience(); return; }
      if (type === 'edit') { (arg != null ? post('/api/select', { i: arg }) : Promise.resolve()).then(() => { location.href = '/editor.html'; }); return; }
      if (type === 'setAudienceDisplay') { prefs = { ...prefs, audienceDisplayId: arg }; }
      post('/api/cmd', { type, arg });
    },
    on(ch, fn) { (listeners[ch] = listeners[ch] || []).push(fn); return () => { listeners[ch] = listeners[ch].filter(f => f !== fn); }; },
  };

  // Nút "Màn chiếu"/"Màn hình": xin quyền đọc danh sách màn hình khi người dùng bấm.
  addEventListener('click', async e => {
    if (!e.target.closest('#bScreen, #bDisplay') || sd) return;
    if (await loadScreens(true)) emit('displays', displays(), prefs);
  }, true);
})();
