// Hộp thoại "Dùng Web AI miễn phí (Copy Prompt → Dán kết quả)" cho người dùng chưa có API Key / CLI.
window.WebAiDialog = (() => {
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const call = async (n, ...a) => { const r = await hp.ai(n, ...a); if (!r.ok) throw new Error(r.error); return r; };

  let dlg = null;
  let state = { text: '', style: '', skills: [], files: [], stylesList: [], onCreated: null, toast: null };
  let promptCache = '';
  let previewTimer = null;

  async function rebuildPrompt() {
    if (!dlg) return;
    const topicEl = dlg.querySelector('#waiTopic');
    const styleEl = dlg.querySelector('#waiStyle');
    const preEl = dlg.querySelector('#waiPromptPre');
    const topic = topicEl ? topicEl.value.trim() : state.text;
    const st = styleEl ? styleEl.value : state.style;
    try {
      const r = await call('buildWebPrompt', {
        text: topic || 'Tạo bài trình bày chuyên nghiệp 8–10 slide',
        style: st,
        skills: state.skills,
        files: state.files,
      });
      promptCache = r.prompt || '';
      if (preEl) preEl.textContent = promptCache;
    } catch {}
  }

  async function updatePreview() {
    if (!dlg) return;
    const raw = dlg.querySelector('#waiPaste').value.trim();
    const pv = dlg.querySelector('#waiPreview');
    const btn = dlg.querySelector('#waiBuild');
    if (!raw) {
      pv.hidden = true; pv.textContent = '';
      btn.disabled = true;
      return;
    }
    try {
      const r = await call('previewWebDeck', { raw });
      pv.hidden = false;
      pv.className = 'waiPreview ok';
      const fmt = r.format === 'json' ? 'JSON chuẩn 16 bố cục' : 'Tự tách từ Markdown';
      pv.textContent = `✓ Nhận diện: “${r.title}” · ${r.slideCount} slide (${fmt})`;
      btn.disabled = false;
    } catch (e) {
      pv.hidden = false;
      pv.className = 'waiPreview err';
      pv.textContent = e.message;
      btn.disabled = true;
    }
  }

  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'aiDlg webAiDlg';
    dlg.setAttribute('aria-label', 'Dùng Web AI miễn phí');
    document.body.append(dlg);
    for (const ev of ['keydown', 'paste', 'dragover', 'drop']) dlg.addEventListener(ev, e => e.stopPropagation());

    dlg.addEventListener('click', async e => {
      if (e.target === dlg || e.target.closest('[data-close]')) { dlg.close(); return; }

      if (e.target.closest('#waiCopy')) {
        await rebuildPrompt();
        const b = e.target.closest('#waiCopy');
        try {
          await navigator.clipboard.writeText(promptCache);
          const old = b.textContent;
          b.textContent = '✓ Đã copy Prompt! Hãy dán sang Web AI';
          setTimeout(() => { if (b.isConnected) b.textContent = old; }, 2200);
        } catch {
          dlg.querySelector('#waiDetails').open = true;
        }
        return;
      }

      if (e.target.closest('#waiClipPaste')) {
        try {
          const txt = await navigator.clipboard.readText();
          if (txt) {
            const ta = dlg.querySelector('#waiPaste');
            ta.value = txt;
            updatePreview();
          }
        } catch {
          const pv = dlg.querySelector('#waiPreview');
          pv.hidden = false; pv.className = 'waiPreview err';
          pv.textContent = 'Không đọc được bộ nhớ tạm — hãy bấm Ctrl/⌘+V vào ô bên trên.';
        }
        return;
      }

      if (e.target.closest('#waiBuild')) {
        const b = e.target.closest('#waiBuild');
        const raw = dlg.querySelector('#waiPaste').value;
        const style = dlg.querySelector('#waiStyle').value;
        b.disabled = true;
        const old = b.textContent;
        b.textContent = 'Đang dựng bộ slide…';
        try {
          const res = await call('importWebDeck', { raw, style });
          dlg.close();
          if (state.onCreated) state.onCreated(res);
        } catch (err) {
          const pv = dlg.querySelector('#waiPreview');
          pv.hidden = false; pv.className = 'waiPreview err';
          pv.textContent = err.message;
        } finally {
          b.disabled = false;
          b.textContent = old;
        }
      }
    });

    dlg.addEventListener('input', e => {
      if (e.target.matches('#waiTopic')) {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(rebuildPrompt, 200);
      }
      if (e.target.matches('#waiPaste')) {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(updatePreview, 220);
      }
    });

    dlg.addEventListener('change', e => {
      if (e.target.matches('#waiStyle')) rebuildPrompt();
    });
  }

  function draw() {
    const styles = state.stylesList || [];
    const opts = `<option value="">Tự động (theo câu trả lời AI)</option>`
      + styles.map(s => `<option value="${esc(s.id)}" ${s.id === state.style ? 'selected' : ''}>${esc(s.label)} — ${esc(s.desc)}</option>`).join('');

    dlg.innerHTML = `
      <div class="aisHead">
        <div>
          <h3>✨ Dùng Web AI miễn phí (Không cần đăng nhập)</h3>
          <p>Dùng chính ChatGPT, Gemini hoặc Claude miễn phí trên trình duyệt để dựng slide chuẩn OpenDeck.</p>
        </div>
        <button type="button" class="ib" data-close aria-label="Đóng">✕</button>
      </div>
      <div class="aisBody">
        <div class="aiCard">
          <div class="aiCardHead"><div><b>Bước 1 · Copy Prompt chuẩn &amp; gửi cho Web AI</b><p>Chỉnh nhanh chủ đề nếu cần, bấm Copy rồi dán vào trang Web AI bên dưới.</p></div></div>
          <div class="aisGrid">
            <label style="grid-column:1/-1">Chủ đề bài trình bày
              <input id="waiTopic" value="${esc(state.text)}" placeholder="Vd: Làm 10 slide báo cáo kết quả kinh doanh quý 4…">
            </label>
            <label style="grid-column:1/-1">Phong cách hiển thị
              <select id="waiStyle" class="waiSelect">${opts}</select>
            </label>
          </div>
          <div class="waiLinks">
            <button type="button" class="btn acc" id="waiCopy">📋 Copy Prompt chuẩn</button>
            <a class="btn" href="https://gemini.google.com/app" target="_blank" rel="noopener">Mở Gemini Web ↗</a>
            <a class="btn" href="https://chatgpt.com" target="_blank" rel="noopener">Mở ChatGPT Web ↗</a>
            <a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener">Mở Claude Web ↗</a>
          </div>
          <details class="aisMore" id="waiDetails"><summary>Xem trước Prompt sẽ copy</summary><pre class="waiPre" id="waiPromptPre"></pre></details>
        </div>

        <div class="aiCard">
          <div class="aiCardHead">
            <div><b>Bước 2 · Dán kết quả Web AI trả về</b><p>Hỗ trợ khối JSON từ Prompt trên (hoặc văn bản Markdown thông thường).</p></div>
            <button type="button" class="btn" id="waiClipPaste">Dán nhanh</button>
          </div>
          <textarea id="waiPaste" class="waiPaste" rows="7" placeholder="Dán toàn bộ câu trả lời của Gemini / ChatGPT / Claude vào đây…"></textarea>
          <div id="waiPreview" class="waiPreview" hidden></div>
          <div class="aisEnd">
            <button type="button" class="btn acc" id="waiBuild" disabled>🚀 Dựng bộ slide ngay</button>
          </div>
        </div>
      </div>`;
  }

  async function open(opts = {}) {
    state = {
      text: String(opts.text || '').trim(),
      style: opts.style || '',
      skills: opts.skills || [],
      files: opts.files || [],
      stylesList: opts.stylesList || [],
      onCreated: opts.onCreated || null,
      toast: opts.toast || null,
    };
    if (!dlg) build();
    draw();
    await rebuildPrompt();
    if (!dlg.open) dlg.showModal();
  }

  return { open };
})();
