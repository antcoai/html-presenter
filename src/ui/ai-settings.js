// Hộp thoại Thiết lập & Đăng nhập Trợ lý AI — dùng chung cho cả Trang chủ và Trình sửa.
// Tối ưu cho người mới: Tab 1 (API Key 1 phút, không cần cài CLI), Tab 2 (Offline Ollama / OpenRouter / DeepSeek), Tab 3 (CLI).
window.AiSettings = (() => {
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const call = async (n, ...a) => { const r = await hp.ai(n, ...a); if (!r.ok) throw new Error(r.error); return r; };

  let dlg = null;
  let tab = 'quick'; // 'quick' | 'custom' | 'cli'
  let accounts = [];
  let meta = { providers: {}, presets: {} };
  let activePreset = 'ollama';
  let modelChoices = {}; // id_or_preset -> string[]
  let logins = {};
  let banner = null; // { ok: bool, text: string }
  let cb = { onChange: null, toast: null };

  const notify = (msg, isErr) => {
    banner = { ok: !isErr, text: msg };
    if (cb.toast) cb.toast(msg, isErr);
    paintBanner();
  };

  function paintBanner() {
    if (!dlg) return;
    const el = dlg.querySelector('#aisMsg');
    if (!el) return;
    if (!banner || !banner.text) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.className = banner.ok ? 'aisMsg ok' : 'aisMsg err';
    el.textContent = banner.text;
  }

  async function refresh() {
    const [accRes, provRes] = await Promise.all([call('accounts'), call('providers').catch(() => ({ providers: {}, presets: {} }))]);
    accounts = accRes.list || [];
    meta = provRes;
    if (cb.onChange) cb.onChange(accounts);
  }

  function findAccountBy(pred) {
    return accounts.find(pred) || null;
  }

  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'aiDlg';
    dlg.setAttribute('aria-label', 'Cài đặt Trợ lý AI');
    document.body.append(dlg);
    for (const ev of ['keydown', 'paste', 'dragover', 'drop']) dlg.addEventListener(ev, e => e.stopPropagation());

    dlg.addEventListener('click', async e => {
      if (e.target === dlg || e.target.closest('[data-close]')) { dlg.close(); return; }

      const tBtn = e.target.closest('[data-tab]');
      if (tBtn) { tab = tBtn.dataset.tab; banner = null; draw(); return; }

      const pBtn = e.target.closest('[data-preset]');
      if (pBtn) {
        activePreset = pBtn.dataset.preset;
        banner = null;
        draw();
        return;
      }

      const mChip = e.target.closest('[data-pick-model]');
      if (mChip) {
        const target = dlg.querySelector(mChip.dataset.target || '#custModel');
        if (target) { target.value = mChip.dataset.pickModel; target.focus(); }
        return;
      }

      const eye = e.target.closest('[data-eye]');
      if (eye) {
        const inp = eye.closest('.aiKeyRow').querySelector('input');
        if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
        return;
      }

      const pasteBtn = e.target.closest('[data-paste]');
      if (pasteBtn) {
        try {
          const txt = await navigator.clipboard.readText();
          const inp = pasteBtn.closest('.aiKeyRow').querySelector('input');
          if (inp && txt) { inp.value = txt.trim(); inp.focus(); }
        } catch { notify('Không đọc được bộ nhớ tạm — hãy bấm Ctrl/⌘+V vào ô nhập.', true); }
        return;
      }

      const cpBtn = e.target.closest('[data-copy]');
      if (cpBtn) {
        try {
          await navigator.clipboard.writeText(cpBtn.dataset.copy);
          const old = cpBtn.textContent;
          cpBtn.textContent = '✓ Đã copy';
          setTimeout(() => { cpBtn.textContent = old; }, 1600);
        } catch {}
        return;
      }

      const act = e.target.closest('[data-act]');
      if (act) {
        await handleAction(act).catch(err => notify(err.message, true));
      }
    });
  }

  async function saveApiCard(card) {
    const provider = card.dataset.provider;
    let id = card.dataset.id;
    const keyInp = card.querySelector('[data-key]');
    const modelInp = card.querySelector('[data-model]');
    const key = keyInp ? keyInp.value.trim() : '';
    const model = modelInp ? modelInp.value.trim() : '';

    if (!id) {
      const label = provider === 'anthropic-api' ? 'Claude (API Key)' : provider === 'openai-compat' ? 'OpenAI (API Key)' : 'Gemini (API Key)';
      const extra = provider === 'openai-compat' ? { preset: 'openai', baseUrl: 'https://api.openai.com/v1', model: model || 'gpt-4.1-mini' } : { model };
      id = (await call('addAccount', provider, label, extra)).id;
      card.dataset.id = id;
    }
    const patch = {};
    if (key) patch.apiKey = key;
    if (modelInp) patch.model = model;
    if (Object.keys(patch).length) await call('updateAccount', id, patch);

    const test = await call('testAccount', id);
    await refresh();
    if (test.ok) {
      localStorage.setItem('hp-ai-account', id);
      if (cb.onChange) cb.onChange(accounts, id);
      if (Array.isArray(test.models) && test.models.length) modelChoices[id] = test.models;
      draw();
      notify('✓ ' + (test.detail || 'Đã kết nối thành công!'));
    } else {
      draw();
      notify(test.detail || 'Chưa kết nối được — hãy kiểm tra lại API Key.', true);
    }
  }

  async function handleAction(btn) {
    const what = btn.dataset.act;
    const card = btn.closest('[data-card]');
    const id = btn.dataset.id || (card && card.dataset.id) || '';

    btn.disabled = true;
    try {
      if (what === 'save-api') {
        await saveApiCard(card);
      } else if (what === 'clear-key') {
        await call('updateAccount', id, { apiKey: '' });
        await refresh();
        draw();
        notify('Đã xoá khoá API.');
      } else if (what === 'load-models') {
        if (!id) { notify('Hãy nhập API Key rồi bấm Lưu & Kiểm tra trước.', true); return; }
        const keyInp = card && card.querySelector('[data-key]');
        if (keyInp && keyInp.value.trim()) await call('updateAccount', id, { apiKey: keyInp.value.trim() });
        const r = await call('listModels', id);
        if (r.ok && r.models && r.models.length) {
          modelChoices[id] = r.models;
          draw();
          notify(`Đã tải ${r.models.length} model.`);
        } else {
          notify(r.detail || 'Không lấy được danh sách model.', true);
        }
      } else if (what === 'use-acc') {
        localStorage.setItem('hp-ai-account', id);
        if (cb.onChange) cb.onChange(accounts, id);
        draw();
        notify('Đã chọn làm tài khoản AI mặc định.');
      } else if (what === 'test-acc') {
        const r = await call('testAccount', id);
        await refresh();
        draw();
        notify(r.ok ? '✓ ' + r.detail : r.detail, !r.ok);
      } else if (what === 'remove-acc') {
        await call('removeAccount', id);
        delete modelChoices[id];
        await refresh();
        draw();
        notify('Đã xoá kết nối.');
      } else if (what === 'save-custom') {
        const label = dlg.querySelector('#custLabel').value.trim();
        const baseUrl = dlg.querySelector('#custUrl').value.trim();
        const apiKey = dlg.querySelector('#custKey').value.trim();
        const model = dlg.querySelector('#custModel').value.trim();
        if (!baseUrl) { notify('Hãy nhập Base URL (vd http://localhost:11434/v1).', true); return; }
        const preset = activePreset;
        const addRes = await call('addAccount', 'openai-compat', label || (meta.presets[preset] && meta.presets[preset].label) || 'AI Tùy chỉnh', {
          preset, baseUrl, apiKey, model,
        });
        const newId = addRes.id;
        const test = await call('testAccount', newId);
        await refresh();
        if (test.ok) {
          localStorage.setItem('hp-ai-account', newId);
          if (cb.onChange) cb.onChange(accounts, newId);
        }
        draw();
        notify(test.ok ? '✓ Đã thêm và kết nối thành công!' : `Đã lưu, nhưng kiểm tra báo: ${test.detail}`, !test.ok);
      } else if (what === 'probe-custom') {
        const baseUrl = dlg.querySelector('#custUrl').value.trim().replace(/\/+$/, '');
        const apiKey = dlg.querySelector('#custKey').value.trim();
        if (!baseUrl) { notify('Hãy nhập Base URL trước.', true); return; }
        const tmpId = (await call('addAccount', 'openai-compat', '_probe', { preset: activePreset, baseUrl, apiKey })).id;
        try {
          const r = await call('listModels', tmpId);
          if (r.ok && r.models && r.models.length) {
            modelChoices['preset:' + activePreset] = r.models;
            const inp = dlg.querySelector('#custModel');
            const picked = inp && inp.value.trim();
            draw();
            if (!picked && dlg.querySelector('#custModel')) dlg.querySelector('#custModel').value = r.models[0];
            notify(`Tìm thấy ${r.models.length} model từ ${baseUrl}.`);
          } else {
            notify(r.detail || 'Không lấy được danh sách model.', true);
          }
        } finally {
          await call('removeAccount', tmpId).catch(() => {});
        }
      } else if (what === 'recheck-cli') {
        await refresh();
        draw();
        notify('Đã kiểm tra lại trạng thái CLI trên máy.');
      } else if (what === 'add-cli') {
        const p = btn.dataset.provider;
        const n = accounts.filter(a => a.provider === p).length + 1;
        const nm = p === 'claude' ? 'Claude ' : p === 'codex' ? 'ChatGPT ' : 'Gemini CLI ';
        await call('addAccount', p, nm + n);
        await refresh();
        draw();
      } else if (what === 'cli-login') {
        logins[id] = (await call('login', id)).login;
        draw();
        watchLogin(id).catch(() => {});
      } else if (what === 'cli-cancel') {
        await call('loginCancel', id);
        delete logins[id];
        await refresh();
        draw();
      } else if (what === 'cli-code') {
        const code = card.querySelector('[data-code]').value;
        await call('loginCode', id, code);
        notify('Đang xác nhận mã đăng nhập…');
      } else if (what === 'cli-logout') {
        await call('logout', id);
        await refresh();
        draw();
      } else if (what === 'cli-save-model') {
        const m = card.querySelector('[data-model]').value.trim();
        await call('updateAccount', id, { model: m });
        await refresh();
        draw();
        notify('Đã lưu model.');
      }
    } finally {
      if (btn.isConnected) btn.disabled = false;
    }
  }

  async function watchLogin(id) {
    for (;;) {
      await new Promise(r => setTimeout(r, 1200));
      if (!dlg || !dlg.open) break;
      const L = (await call('loginState', id)).login;
      if (!L) { delete logins[id]; break; }
      const typing = dlg.contains(document.activeElement) && document.activeElement.matches('input');
      const changed = JSON.stringify(L) !== JSON.stringify(logins[id]);
      logins[id] = L;
      if (L.running) { if (changed && !typing) draw(); continue; }
      if (L.ok) {
        delete logins[id];
        localStorage.setItem('hp-ai-account', id);
        await refresh();
        draw();
        notify('✓ Đăng nhập thành công!');
      } else {
        draw();
        notify(L.error || 'Đăng nhập chưa thành công.', true);
      }
      return;
    }
    await refresh();
    if (dlg && dlg.open) draw();
  }

  function renderModelPills(list, targetSel) {
    if (!list || !list.length) return '';
    return `<div class="aisChips">${list.slice(0, 8).map(m => `<button type="button" class="chip" data-pick-model="${esc(m)}" data-target="${esc(targetSel)}">${esc(m)}</button>`).join('')}</div>`;
  }

  function renderQuickTab() {
    const curId = localStorage.getItem('hp-ai-account');
    const gem = findAccountBy(a => a.id === 'gemini-api') || findAccountBy(a => a.provider === 'gemini-api');
    const ant = findAccountBy(a => a.provider === 'anthropic-api');
    const oai = findAccountBy(a => a.provider === 'openai-compat' && a.preset === 'openai');

    const card = ({ acc, provider, badge, title, desc, keyUrl, keyPh, defModel, sugg }) => {
      const ok = !!(acc && acc.status && acc.status.loggedIn);
      const id = acc ? acc.id : '';
      const isCur = id && curId === id;
      const models = (id && modelChoices[id]) || sugg;
      const mId = 'm-' + provider;
      return `<div class="aiCard ${ok ? 'ready' : ''} ${provider === 'gemini-api' ? 'heroCard' : ''}" data-card data-provider="${provider}" data-id="${esc(id)}">
        <div class="aiCardHead">
          <div>
            <b>${esc(title)}</b>${badge ? `<span class="aisBadge">${esc(badge)}</span>` : ''}
            <p>${esc(desc)}</p>
          </div>
          <span class="aisState ${ok ? 'on' : ''}">${ok ? (isCur ? '✓ Đang dùng' : '✓ Sẵn sàng') : 'Chưa kết nối'}</span>
        </div>
        ${keyUrl ? `<div class="aisSteps">1. <a href="${esc(keyUrl)}" target="_blank" rel="noopener">Mở trang lấy API Key ↗</a> &nbsp;→&nbsp; 2. Dán khoá vào ô dưới &nbsp;→&nbsp; 3. Bấm <b>Lưu & Kiểm tra</b></div>` : ''}
        <div class="aiKeyRow">
          <input type="password" data-key autocomplete="off" placeholder="${acc && acc.hasKey ? 'Đã lưu khoá (nhập mới nếu muốn đổi)' : esc(keyPh)}">
          <button type="button" class="btn" data-paste title="Dán từ bộ nhớ tạm">Dán</button>
          <button type="button" class="btn" data-eye title="Hiện / ẩn khoá">👁</button>
        </div>
        <div class="aiModelRow">
          <input id="${mId}" data-model placeholder="Model (mặc định: ${esc(defModel)})" value="${esc((acc && acc.model) || '')}">
          <button type="button" class="btn" data-act="load-models" data-id="${esc(id)}" ${acc && acc.hasKey ? '' : 'title="Lưu key trước để tải danh sách model"'}>Tải model</button>
          ${acc && acc.hasKey ? `<button type="button" class="btn" data-act="clear-key" data-id="${esc(id)}">Xoá key</button>` : ''}
          ${ok && !isCur ? `<button type="button" class="btn" data-act="use-acc" data-id="${esc(id)}">Chọn dùng</button>` : ''}
          <button type="button" class="btn acc" data-act="save-api">Lưu & Kiểm tra</button>
        </div>
        ${renderModelPills(models, '#' + mId)}
      </div>`;
    };

    return [
      card({
        acc: gem, provider: 'gemini-api', badge: 'Khuyên dùng · Có miễn phí',
        title: 'Google Gemini',
        desc: 'Không cần cài đặt công cụ phụ, tốc độ rất nhanh và hỗ trợ xem lại ảnh slide.',
        keyUrl: 'https://aistudio.google.com/apikey',
        keyPh: 'Dán Gemini API Key (AIza...)',
        defModel: 'gemini-2.5-flash',
        sugg: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3.5-flash'],
      }),
      card({
        acc: ant, provider: 'anthropic-api',
        title: 'Claude (Anthropic API)',
        desc: 'Thiết kế bố cục đẹp và viết tiếng Việt tự nhiên bằng API Key trực tiếp.',
        keyUrl: 'https://console.anthropic.com/settings/keys',
        keyPh: 'Dán Claude API Key (sk-ant-...)',
        defModel: 'claude-sonnet-4-5',
        sugg: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'],
      }),
      card({
        acc: oai, provider: 'openai-compat',
        title: 'ChatGPT / OpenAI (API Key)',
        desc: 'Chạy trực tiếp qua OpenAI API mà không cần cài Codex CLI.',
        keyUrl: 'https://platform.openai.com/api-keys',
        keyPh: 'Dán OpenAI API Key (sk-...)',
        defModel: 'gpt-4.1-mini',
        sugg: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o'],
      }),
    ].join('');
  }

  function renderCustomTab() {
    const presets = Object.values(meta.presets || {});
    const p = (meta.presets && meta.presets[activePreset]) || { id: 'ollama', label: 'Ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:14b', needsKey: false };
    const curId = localStorage.getItem('hp-ai-account');
    const saved = accounts.filter(a => a.provider === 'openai-compat' && a.added);
    const tip = p.id === 'ollama' ? 'Chạy 100% trên máy bạn, không cần Internet hay API Key. Hãy mở Ollama và kéo sẵn model hỗ trợ tool-calling (vd: qwen2.5:14b, llama3.1).'
      : p.id === 'lmstudio' ? 'Mở LM Studio → bật Local Server (port 1234) → bấm Tải model để chọn.'
      : p.id === 'openrouter' ? 'Một API Key dùng được hàng chục model (Gemini, Claude, DeepSeek, Qwen…), có nhiều model miễn phí.'
      : p.keyUrl ? `Lấy API Key tại: ${p.keyUrl}` : 'Nhập Base URL chuẩn OpenAI (/v1/chat/completions).';

    return `
      <div class="aiCard">
        <div class="aiCardHead"><div><b>Thêm kết nối AI tương thích OpenAI / Offline</b><p>${esc(tip)}</p></div></div>
        <div class="aiPresets">
          ${presets.map(x => `<button type="button" class="btn ${x.id === activePreset ? 'acc' : ''}" data-preset="${esc(x.id)}">${esc(x.label)}</button>`).join('')}
        </div>
        <div class="aisGrid">
          <label>Tên gợi nhớ<input id="custLabel" value="${esc(p.label)}" placeholder="Vd: Ollama Qwen"></label>
          <label>Base URL<input id="custUrl" value="${esc(p.baseUrl)}" placeholder="https://.../v1"></label>
          <label>API Key ${p.needsKey ? '' : '(không bắt buộc nếu chạy offline)'}
            <div class="aiKeyRow"><input id="custKey" type="password" autocomplete="off" placeholder="${p.needsKey ? 'Nhập API Key…' : 'Để trống nếu chạy cục bộ'}"><button type="button" class="btn" data-eye>👁</button></div>
          </label>
          <label>Model
            <div class="aiKeyRow"><input id="custModel" value="${esc(p.model)}" placeholder="Tên model…"><button type="button" class="btn" data-act="probe-custom">Tải model</button></div>
          </label>
        </div>
        ${renderModelPills(modelChoices['preset:' + activePreset], '#custModel')}
        <div class="aisEnd"><button type="button" class="btn acc" data-act="save-custom">Lưu & Kết nối ngay</button></div>
      </div>
      ${saved.length ? `<div class="aisListTitle">Kết nối đã lưu</div>` + saved.map(a => {
        const ok = !!(a.status && a.status.loggedIn);
        const isCur = curId === a.id;
        return `<div class="aiCard compact" data-card data-id="${esc(a.id)}">
          <div class="aiCardHead">
            <div><span class="dot ${ok ? 'on' : ''}"></span><b>${esc(a.label)}</b><p>${esc(a.baseUrl || '')}${a.model ? ' · ' + esc(a.model) : ''}</p></div>
            <div class="aisBtns">
              <button type="button" class="btn" data-act="test-acc" data-id="${esc(a.id)}">Kiểm tra</button>
              ${ok && !isCur ? `<button type="button" class="btn" data-act="use-acc" data-id="${esc(a.id)}">Chọn dùng</button>` : ''}
              ${isCur ? `<span class="aisState on">Đang dùng</span>` : ''}
              <button type="button" class="btn danger" data-act="remove-acc" data-id="${esc(a.id)}">Xoá</button>
            </div>
          </div>
        </div>`;
      }).join('') : ''}`;
  }

  function renderCliTab() {
    const clis = accounts.filter(a => a.mode === 'cli');
    const curId = localStorage.getItem('hp-ai-account');
    return `<p class="aisTip">Dành cho người dùng đã đăng ký gói trả phí (Claude Pro, ChatGPT Plus) hoặc muốn dùng <b>Gemini CLI</b> qua tài khoản Google. Nếu không muốn cài dòng lệnh, hãy dùng tab <b>Bắt đầu nhanh</b>.</p>`
      + clis.map(a => {
        const s = a.status || {}, L = logins[a.id];
        const isCur = curId === a.id;
        return `<div class="aiCard" data-card data-id="${esc(a.id)}">
          <div class="aiCardHead">
            <div><span class="dot ${s.loggedIn ? 'on' : ''}"></span><b>${esc(a.label)}</b><p>${esc(s.detail || '')}</p></div>
            <div class="aisBtns">
              ${s.missing ? `<button type="button" class="btn" data-act="recheck-cli">Kiểm tra lại</button>` : s.loggedIn
                ? `${!isCur ? `<button type="button" class="btn" data-act="use-acc" data-id="${esc(a.id)}">Chọn dùng</button>` : '<span class="aisState on">Đang dùng</span>'}
                   ${a.removable && !a.hasKey ? `<button type="button" class="btn" data-act="cli-logout" data-id="${esc(a.id)}">Đăng xuất</button>` : ''}`
                : L && L.running ? `<button type="button" class="btn" data-act="cli-cancel" data-id="${esc(a.id)}">Huỷ</button>`
                : `<button type="button" class="btn acc" data-act="cli-login" data-id="${esc(a.id)}">Đăng nhập</button>`}
              ${a.removable ? `<button type="button" class="btn danger" data-act="remove-acc" data-id="${esc(a.id)}">Xoá</button>` : ''}
            </div>
          </div>
          ${s.install && s.missing ? `<div class="aisCmd"><span>Cài 1 lần trong Terminal (cần Node.js):</span><div><code>${esc(s.install)}</code><button type="button" class="btn" data-copy="${esc(s.install)}">Copy lệnh</button></div></div>` : ''}
          ${L ? `<div class="aisLogin">${L.error && !L.running ? esc(L.error) : L.url ? `1. <a href="${esc(L.url)}" target="_blank" rel="noopener">Mở trang đăng nhập ↗</a>${L.code ? `<br>2. Nhập mã: <span class="code">${esc(L.code)}</span> <button type="button" class="btn" data-copy="${esc(L.code)}">Copy mã</button>` : ''}${a.provider === 'claude' && L.needsCode ? '<div class="aiKeyRow" style="margin-top:8px"><input data-code placeholder="Dán mã xác nhận tại đây…"><button type="button" class="btn acc" data-act="cli-code">Gửi mã</button></div>' : ''}` : 'Đang tạo liên kết đăng nhập…'}</div>` : ''}
          <details class="aisMore"><summary>Tuỳ chọn nâng cao (Đổi model / API Key riêng)</summary>
            <div class="aiKeyRow" style="margin-top:8px"><input data-model placeholder="Model (để trống = mặc định)" value="${esc(a.model)}"><button type="button" class="btn" data-act="cli-save-model" data-id="${esc(a.id)}">Lưu model</button></div>
            <div class="aiKeyRow" style="margin-top:8px"><input type="password" data-key autocomplete="off" placeholder="${a.hasKey ? 'Đang dùng API Key' : 'Dán API Key để chạy không cần CLI'}"><button type="button" class="btn" data-act="save-api">Lưu Key</button>${a.hasKey ? `<button type="button" class="btn" data-act="clear-key" data-id="${esc(a.id)}">Xoá key</button>` : ''}</div>
          </details>
        </div>`;
      }).join('')
      + `<div class="aisAddCli">
        <button type="button" class="btn" data-act="add-cli" data-provider="claude">+ Thêm Claude CLI</button>
        <button type="button" class="btn" data-act="add-cli" data-provider="codex">+ Thêm ChatGPT CLI</button>
        <button type="button" class="btn" data-act="add-cli" data-provider="gemini-cli">+ Thêm Gemini CLI</button>
      </div>`;
  }

  function draw() {
    if (!dlg) return;
    const bodyHtml = tab === 'quick' ? renderQuickTab() : tab === 'custom' ? renderCustomTab() : renderCliTab();
    dlg.innerHTML = `
      <div class="aisHead">
        <div><h3>Cài đặt Trợ lý AI</h3><p>Chọn cách kết nối dễ nhất cho bạn — chỉ cần làm một lần.</p></div>
        <button type="button" class="ib" data-close aria-label="Đóng">✕</button>
      </div>
      <div class="aisTabs" role="tablist">
        <button type="button" role="tab" class="${tab === 'quick' ? 'on' : ''}" data-tab="quick">⚡ Bắt đầu nhanh (API Key)</button>
        <button type="button" role="tab" class="${tab === 'custom' ? 'on' : ''}" data-tab="custom">🌐 Offline &amp; Hãng khác</button>
        <button type="button" role="tab" class="${tab === 'cli' ? 'on' : ''}" data-tab="cli">💻 Gói thuê bao (CLI)</button>
      </div>
      <div id="aisMsg" class="aisMsg" hidden></div>
      <div class="aisBody">${bodyHtml}</div>`;
    paintBanner();
  }

  async function open(opts = {}) {
    cb = { onChange: opts.onChange || null, toast: opts.toast || null };
    if (opts.tab) tab = opts.tab;
    banner = null;
    if (!dlg) build();
    await refresh();
    draw();
    if (!dlg.open) dlg.showModal();
  }

  return { open };
})();
