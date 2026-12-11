// Kỹ năng của trợ lý: hộp quản lý (bật/tắt, tự viết, nhập file) và chọn nhanh bằng "/" trong ô chat.
window.Skills = (() => {
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const flat = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
  const call = async (n, ...a) => { const r = await hp.ai(n, ...a); if (!r.ok) throw new Error(r.error); return r; };
  const ORDER = ['Nội dung', 'Tìm kiếm', 'Thiết kế', 'Theo loại bài', 'Kiểm tra'];
  let list = [], loaded = null;
  const load = () => (loaded = call('skills').then(r => (list = r.list)));

  // ───── hộp quản lý ─────
  let dlg, onUse, q = '';
  function build() {
    dlg = document.createElement('dialog'); dlg.className = 'skDlg'; dlg.setAttribute('aria-label', 'Kỹ năng của trợ lý');
    document.body.append(dlg);
    for (const t of ['keydown', 'paste', 'dragover', 'drop']) dlg.addEventListener(t, e => e.stopPropagation());
    const run = fn => async e => { try { await fn(e); } catch (x) { const m = dlg.querySelector('.skErr'); if (m) { m.textContent = x.message; m.hidden = false; } } };
    dlg.addEventListener('click', run(async e => {
      if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
      const row = e.target.closest('[data-id]'), id = row && row.dataset.id;
      if (e.target.closest('[data-new]')) return form();
      if (e.target.closest('[data-import]')) return dlg.querySelector('input[type=file]').click();
      if (e.target.closest('[data-back]')) return draw();
      if (e.target.closest('[data-del]')) { const b = e.target.closest('[data-del]'); if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Bấm lần nữa để xoá'; return; } list = (await call('skillRemove', id)).list; return draw(); }
      if (e.target.closest('[data-edit]')) return form(id, (await call('skillRead', id)).skill);
      if (e.target.closest('[data-use]')) { dlg.close(); return onUse(list.find(s => s.id === id)); }
    }));
    dlg.addEventListener('change', run(async e => {
      if (e.target.matches('[data-on]')) { list = (await call('skillToggle', e.target.closest('[data-id]').dataset.id, e.target.checked)).list; return body(); }
      if (e.target.matches('input[type=file]')) {
        const names = [];
        for (const f of e.target.files) {
          if (f.size > 5e6) throw new Error(f.name + ' lớn hơn 5 MB');
          const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
          const r = await call('skillImport', f.name, url.slice(url.indexOf(',') + 1)); list = r.list; names.push(...r.names);
        }
        draw('Đã thêm: ' + names.join(', '));
      }
    }));
    dlg.addEventListener('input', e => { if (e.target.matches('.skFind')) { q = e.target.value; body(); } });
    dlg.addEventListener('submit', run(async e => { e.preventDefault(); const f = new FormData(e.target); list = (await call('skillSave', { id: e.target.dataset.id || undefined, name: f.get('name'), desc: f.get('desc'), guide: f.get('guide') })).list; draw('Đã lưu kỹ năng'); }));
  }
  const row = s => `<div class="sk" data-id="${esc(s.id)}"><label class="sw2"><input type="checkbox" data-on ${s.on ? 'checked' : ''} aria-label="Bật ${esc(s.name)}"><i></i></label>
    <div class="t" title="${esc(s.desc)}"><b>${esc(s.name)}</b><small>${esc(s.desc)}</small></div>
    ${s.src === 'user' ? '<button class="btn" data-edit>Sửa</button>' : ''}${s.on ? '<button class="btn" data-use>Dùng</button>' : ''}</div>`;
  function body() {
    const hit = s => !q || flat(s.name + ' ' + s.desc).includes(flat(q));
    const sec = (t, a, tip) => (a.length ? `<h4>${t}${tip ? `<small>${tip}</small>` : ''}</h4>${a.map(row).join('')}` : '');
    const all = list.filter(hit), app = all.filter(s => s.src === 'app');
    dlg.querySelector('.skList').innerHTML = sec('Của bạn', all.filter(s => s.src === 'user')) + ORDER.map(g => sec(g, app.filter(s => s.group === g))).join('') + sec('Có trên máy này', all.filter(s => s.src === 'machine'), 'Skill của Claude, Codex. Bật cái nào hợp làm slide.') || '<p class="tip">Không tìm thấy kỹ năng nào.</p>';
  }
  function draw(ok) {
    q = '';
    dlg.innerHTML = `<div class="skHead"><h3>Kỹ năng của trợ lý</h3><button class="ib" data-close aria-label="Đóng">✕</button></div>
      <p class="skTip">Trợ lý tự chọn kỹ năng hợp việc. Muốn chỉ định, gõ <b>/</b> trong ô chat.</p>
      <div class="skBar"><input class="skFind" type="search" placeholder="Tìm kỹ năng" aria-label="Tìm kỹ năng"><button class="btn" data-import>Nhập file</button><button class="btn acc" data-new>Tự viết</button></div>
      <p class="skErr" hidden></p>${ok ? `<p class="skOk">${esc(ok)}</p>` : ''}<div class="skList"></div><input type="file" hidden multiple accept=".md,.zip,.skill">`;
    body();
  }
  function form(id, s = {}) {
    dlg.innerHTML = `<div class="skHead"><h3>${id ? 'Sửa kỹ năng' : 'Kỹ năng mới'}</h3><button class="ib" data-close aria-label="Đóng">✕</button></div><p class="skErr" hidden></p>
      <form data-id="${esc(id || '')}"><label>Tên<input name="name" required maxlength="80" value="${esc(s.name)}" placeholder="Vd: Báo cáo tuần của phòng tôi"></label>
      <label>Khi nào dùng<input name="desc" maxlength="500" value="${esc(s.desc)}" placeholder="Vd: khi làm báo cáo tuần"></label>
      <label>Hướng dẫn cho trợ lý<textarea name="guide" required maxlength="40000" rows="11" placeholder="Viết như dặn một đồng nghiệp:&#10;- Luôn có 6 slide: ...&#10;- Giọng văn: ...&#10;- Không được: ...">${esc(s.guide)}</textarea></label>
      <div class="skEnd">${id ? `<span data-id="${esc(id)}"><button type="button" class="btn danger" data-del>Xoá</button></span>` : ''}<button type="button" class="btn" data-back>Quay lại</button><button class="btn acc">Lưu</button></div></form>`;
    dlg.querySelector('[name=name]').focus();
  }
  async function open(use) { onUse = use; if (!dlg) build(); await load(); draw(); dlg.showModal(); }

  // ───── gắn vào một ô chat ─────
  function attach({ ta, button, toast }) {
    let picked = [], at = 0, hits = [];
    const chips = document.createElement('div'); chips.className = 'chips skChips'; ta.before(chips);
    const menu = document.createElement('div'); menu.className = 'skMenu'; menu.hidden = true; menu.setAttribute('role', 'listbox'); ta.before(menu);
    const show = () => chips.replaceChildren(...picked.map(s => { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip skChip'; b.textContent = 'Kỹ năng: ' + s.name + '  ×'; b.title = 'Bỏ kỹ năng này'; b.onclick = () => { picked = picked.filter(x => x !== s); show(); }; return b; }));
    const use = s => { if (s && !picked.some(x => x.id === s.id)) { if (picked.length >= 6) return; picked.push(s); show(); } ta.focus(); };
    button.onclick = () => open(use).catch(e => toast(e.message, true));
    const word = () => /(^|\s)\/([^\s/]*)$/.exec(ta.value.slice(0, ta.selectionStart));
    function paint() { menu.innerHTML = hits.map((s, i) => `<button type="button" role="option" aria-selected="${i === at}" data-i="${i}"><b>${esc(s.name)}</b><small>${esc(s.desc)}</small></button>`).join(''); const c = menu.querySelector('[aria-selected=true]'); if (c) c.scrollIntoView({ block: 'nearest' }); }
    async function suggest() {
      if (!word()) { menu.hidden = true; return; }
      try { await (loaded || load()); } catch { return; }
      const w = word(); if (!w) { menu.hidden = true; return; }
      const k = flat(w[2]).replace(/-/g, '');
      hits = list.filter(s => s.on && flat(s.name + ' ' + s.id).replace(/[\s-]/g, '').includes(k)).sort((a, b) => (a.src === 'app') - (b.src === 'app'));
      at = 0; menu.hidden = !hits.length;
      if (hits.length) { const room = ta.getBoundingClientRect().top; menu.classList.toggle('down', room < 300); paint(); }
    }
    function choose(i) {
      const w = word(), s = hits[i]; menu.hidden = true; if (!s) return;
      if (w) { const end = ta.selectionStart, from = end - w[2].length - 1; ta.value = ta.value.slice(0, from) + ta.value.slice(end); ta.setSelectionRange(from, from); ta.dispatchEvent(new Event('input')); }
      use(s);
    }
    ta.addEventListener('input', suggest);
    ta.addEventListener('blur', () => setTimeout(() => { menu.hidden = true; }, 150));
    menu.onmousedown = e => { e.preventDefault(); const b = e.target.closest('[data-i]'); if (b) choose(+b.dataset.i); };
    ta.addEventListener('keydown', e => {
      if (menu.hidden || e.isComposing) return;
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (d) { at = (at + d + hits.length) % hits.length; paint(); } else if (e.key === 'Enter' || e.key === 'Tab') choose(at); else if (e.key === 'Escape') menu.hidden = true; else return;
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
    return { ids: () => picked.map(s => s.id), text: () => (picked.length ? 'Dùng kỹ năng ' + picked.map(s => '“' + s.name + '”').join(', ') + ' cho bài này.' : ''), clear: () => { picked = []; show(); } };
  }
  return { attach, open };
})();
