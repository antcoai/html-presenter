// Gemini qua API chính thức của Google: không cần cài gì, chỉ cần khoá API (aistudio.google.com/apikey).
// Cùng kiểu sự kiện với Claude/Codex (run.js); công cụ sửa slide chạy thẳng trong app.
'use strict';
const BASE = () => process.env.HP_GEMINI_URL || 'https://generativelanguage.googleapis.com/v1beta';
const MODEL = 'gemini-flash-latest';
const MAX_STEPS = 60;

const wait = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); no(new Error('abort')); }, { once: true });
});
async function problem(res, model) {
  let e = {}; try { e = (await res.json()).error || {}; } catch {}
  const msg = String(e.message || res.statusText || '').slice(0, 300);
  const badKey = res.status === 401 || res.status === 403 || /api key/i.test(msg);
  const delay = ((e.details || []).find(d => d.retryDelay) || {}).retryDelay;
  return { status: res.status, retry: delay ? parseFloat(delay) : 0,
    text: badKey ? `Khoá API Gemini không dùng được: ${msg}` : res.status === 429 ? `Gemini hết lượt (429): ${msg}` : res.status === 404 ? `Gemini không có mô hình "${model}". Đổi mô hình trong phần Nâng cao.` : `Gemini lỗi ${res.status}: ${msg}` };
}
/** Kiểm tra khoá; sai thì báo lỗi. */
async function checkKey(key) {
  let r;
  try { r = await fetch(BASE() + '/models?pageSize=1', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(15000) }); }
  catch { throw new Error('Không nối được tới Google. Kiểm tra mạng rồi thử lại.'); }
  if (!r.ok) throw new Error(r.status === 400 || r.status === 401 || r.status === 403 ? 'Khoá này Google không nhận. Chép lại đủ khoá rồi thử lại.' : (await problem(r)).text);
}

async function* sse(res) {
  const dec = new TextDecoder(); let buf = '';
  for await (const c of res.body) {
    buf += dec.decode(c, { stream: true });
    let m;
    while ((m = /\r?\n\r?\n/.exec(buf))) {
      const block = buf.slice(0, m.index); buf = buf.slice(m.index + m[0].length);
      const data = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
      if (data) yield JSON.parse(data);
    }
  }
  const data = buf.trim().replace(/^data:/, '').trim();
  if (data) yield JSON.parse(data);
}

/** → Promise<null | chuỗi lỗi> */
async function runGemini({ account, message, system, tools = [], callTool, signal, onEvent }) {
  if (!account.apiKey) return 'Chưa đăng nhập Gemini (chưa có khoá API).';
  const model = (account.model || MODEL).replace(/^models\//, '');
  const contents = [{ role: 'user', parts: [{ text: message }] }];
  let n = 0, hiccup = 0;
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const body = JSON.stringify({
        systemInstruction: { parts: [{ text: system }] }, contents,
        ...(tools.length ? { tools: [{ functionDeclarations: tools.map(t => ({ name: t.name, description: t.description, ...(Object.keys(t.inputSchema.properties || {}).length ? { parametersJsonSchema: t.inputSchema } : {}) })) }] } : {}),
      });
      let res;
      for (let tries = 0; ; tries++) {
        res = await fetch(`${BASE()}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': account.apiKey }, body, signal });
        if (res.ok) break;
        const p = await problem(res, model);
        // quá tải, hoặc chạm hạn mức theo phút của gói miễn phí: đợi một chút rồi thử lại
        const again = p.status >= 500 ? 2 * (tries + 1) : p.status === 429 && p.retry && p.retry <= 60 ? p.retry + 1 : 0;
        if (!again || tries >= 2) return p.text;
        await wait(again * 1000, signal);
      }
      const parts = []; let finish = '', block = '';
      for await (const m of sse(res)) {
        if (m.error) return `Gemini lỗi: ${m.error.message || ''}`;
        if (m.promptFeedback && m.promptFeedback.blockReason) block = m.promptFeedback.blockReason;
        const c = (m.candidates || [])[0]; if (!c) continue;
        if (c.finishReason) finish = c.finishReason;
        for (const p of (c.content && c.content.parts) || []) {
          parts.push(p); // giữ nguyên cả thoughtSignature, Gemini đòi gửi lại
          if (p.text && !p.thought) onEvent({ type: 'text', text: p.text });
          else if (p.text && p.thought) onEvent({ type: 'think', text: p.text });
        }
      }
      onEvent({ type: 'text-end' });
      const calls = parts.filter(p => p.functionCall);
      if (!calls.length) {
        if (parts.some(p => p.text && !p.thought)) return finish === 'MAX_TOKENS' ? 'Gemini trả lời quá dài nên bị cắt. Chia nhỏ yêu cầu rồi thử lại.' : null;
        if (!block && hiccup++ < 2) continue; // trả lời rỗng hoặc gọi công cụ hỏng: thử lại
        return block || finish ? `Gemini không trả lời (${block || finish}).` : 'Gemini không trả lời.';
      }
      contents.push({ role: 'model', parts });
      const back = [], pics = [];
      for (const { functionCall: f } of calls) {
        const id = `g${++n}`; let out, ok = true;
        onEvent({ type: 'tool-start', id, name: f.name, input: f.args || {} });
        try { if (signal.aborted) return null; out = await callTool(f.name, f.args || {}); }
        catch (e) { ok = false; out = [{ type: 'text', text: 'Lỗi: ' + e.message }]; }
        const text = out.filter(c => c.type === 'text').map(c => c.text).join('\n');
        onEvent({ type: 'tool-end', id, ok, note: ok ? '' : text.slice(0, 400) });
        back.push({ functionResponse: { ...(f.id ? { id: f.id } : {}), name: f.name, response: ok ? { result: text } : { error: text } } });
        for (const c of out) if (c.type === 'image') pics.push({ inlineData: { mimeType: c.mimeType, data: c.data } });
      }
      contents.push({ role: 'user', parts: [...back, ...pics] });
    }
    return 'Gemini làm quá nhiều bước mà chưa xong. Chia nhỏ yêu cầu rồi thử lại.';
  } catch (e) {
    return signal.aborted ? null : /fetch failed/i.test(e.message) ? 'Không nối được tới Gemini. Kiểm tra mạng rồi thử lại.' : `Gemini lỗi: ${e.message}`;
  }
}
/** Các mô hình Gemini khoá này dùng được (để chọn trong Cài đặt). */
async function listModels(key) {
  const out = [];
  let tok = '';
  for (let i = 0; i < 5; i++) {
    const r = await fetch(BASE() + '/models?pageSize=200' + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''), { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) break;
    const j = await r.json();
    for (const m of j.models || []) if ((m.supportedGenerationMethods || []).includes('generateContent') && /^models\/gemini/.test(m.name) && !/embedding|tts|image|audio|live/i.test(m.name)) out.push({ id: m.name.replace(/^models\//, ''), name: m.displayName || m.name });
    if (!(tok = j.nextPageToken)) break;
  }
  return out;
}
module.exports = { runGemini, checkKey, listModels, MODEL };
