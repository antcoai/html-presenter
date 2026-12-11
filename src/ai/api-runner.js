// Chạy trợ lý AI trực tiếp qua REST API (không cần CLI):
// hỗ trợ Google Gemini API, OpenAI-compatible (OpenAI, OpenRouter, DeepSeek, Ollama, LM Studio), và Anthropic API.
// Gọi thẳng bộ công cụ trong bộ nhớ (tools.list / tools.call), giữ nguyên giao thức sự kiện giống run.js.
'use strict';
const { PROVIDERS, isLocalUrl } = require('./accounts');

const MAX_STEPS = 30;
const SHORT = t => String(t || '').slice(0, 400);

function sanitizeGeminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(sanitizeGeminiSchema);
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'additionalProperties' || k === '$schema') continue;
    if (k === 'properties' && v && typeof v === 'object') {
      const props = {};
      for (const [pk, pv] of Object.entries(v)) props[pk] = sanitizeGeminiSchema(pv);
      out.properties = props;
    } else if (k === 'items') {
      out.items = sanitizeGeminiSchema(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function summarizeParts(parts) {
  if (!Array.isArray(parts)) return String(parts || '');
  return parts.map(p => (p.type === 'text' ? p.text : p.type === 'image' ? '[ảnh]' : '')).filter(Boolean).join('\n');
}

function formatHttpError(status, bodyText, providerLabel, baseUrl) {
  let msg = '';
  try {
    const j = JSON.parse(bodyText);
    msg = (j && j.error && (j.error.message || j.error.status)) || j.message || '';
  } catch {}
  msg = msg || String(bodyText || '').slice(0, 240);
  if (status === 401 || status === 403) return `${providerLabel}: API Key không hợp lệ hoặc không có quyền (${status}). ${msg}`.trim();
  if (status === 429) return `${providerLabel}: Đã vượt hạn mức hoặc giới hạn tốc độ (429). ${msg}`.trim();
  if (status === 404) return `${providerLabel}: Không tìm thấy model hoặc endpoint (${baseUrl}). ${msg}`.trim();
  return `${providerLabel}: Lỗi HTTP ${status}${msg ? ' — ' + msg : ''}`;
}

function formatNetError(err, providerLabel, baseUrl) {
  const m = String((err && err.message) || err || '');
  if (/ECONNREFUSED|fetch failed/i.test(m)) {
    return `${providerLabel}: Không kết nối được tới ${baseUrl}. Kiểm tra mạng hoặc bật Ollama/LM Studio nếu dùng cục bộ.`;
  }
  return `${providerLabel}: ${m}`;
}

async function execTool(tools, name, args, onEvent, seq) {
  const id = `api-${seq}`;
  onEvent({ type: 'tool-start', id, name, input: args || {} });
  try {
    const res = await tools.call(name, args || {});
    const parts = Array.isArray(res) ? res : [{ type: 'text', text: String(res ?? '') }];
    onEvent({ type: 'tool-end', id, ok: true, note: SHORT(summarizeParts(parts)) });
    return { ok: true, parts };
  } catch (e) {
    const errText = 'Lỗi: ' + (e && e.message ? e.message : String(e));
    onEvent({ type: 'tool-end', id, ok: false, note: SHORT(errText) });
    return { ok: false, parts: [{ type: 'text', text: errText }] };
  }
}

async function runGeminiLoop({ baseUrl, apiKey, model, message, system, tools, signal, onEvent, maxSteps }) {
  const base = (baseUrl || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const toolList = (tools && Array.isArray(tools.list)) ? tools.list : [];
  const declarations = toolList.map(t => ({
    name: t.name,
    description: t.description,
    parameters: sanitizeGeminiSchema(t.inputSchema),
  }));
  const contents = [{ role: 'user', parts: [{ text: message }] }];
  let seq = 0;

  for (let step = 0; step < maxSteps; step++) {
    if (signal && signal.aborted) return null;
    let res;
    try {
      const payload = {
        systemInstruction: { parts: [{ text: system }] },
        contents,
      };
      if (declarations.length) payload.tools = [{ functionDeclarations: declarations }];
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (e) {
      if (signal && signal.aborted) return null;
      return formatNetError(e, 'Gemini', base);
    }

    const raw = await res.text();
    if (!res.ok) return formatHttpError(res.status, raw, 'Gemini', base);

    let data;
    try { data = JSON.parse(raw); } catch { return 'Gemini trả về dữ liệu không hợp lệ.'; }
    const cand = data.candidates && data.candidates[0];
    const parts = (cand && cand.content && cand.content.parts) || [];
    if (!parts.length) {
      const reason = cand && cand.finishReason ? ` (${cand.finishReason})` : '';
      return data.promptFeedback && data.promptFeedback.blockReason
        ? `Gemini từ chối xử lý: ${data.promptFeedback.blockReason}`
        : `Gemini không trả về nội dung${reason}.`;
    }

    let wroteText = false;
    const calls = [];
    for (const p of parts) {
      if (p.text && !p.thought) {
        onEvent({ type: 'text', text: p.text });
        wroteText = true;
      }
      if (p.functionCall) calls.push(p.functionCall);
    }
    if (wroteText) onEvent({ type: 'text-end' });

    // Giữ nguyên raw parts (bao gồm thoughtSignature nếu có) theo chuẩn Gemini.
    contents.push({ role: 'model', parts });
    if (!calls.length) return null;

    const replyParts = [];
    for (const fc of calls) {
      if (signal && signal.aborted) return null;
      const exec = await execTool(tools, fc.name, fc.args || {}, onEvent, ++seq);
      const txt = summarizeParts(exec.parts);
      replyParts.push({
        functionResponse: {
          name: fc.name,
          response: exec.ok ? { result: txt || 'ok' } : { error: txt },
        },
      });
      for (const p of exec.parts) {
        if (p.type === 'image' && p.data) {
          replyParts.push({ inlineData: { mimeType: p.mimeType || 'image/jpeg', data: p.data } });
        }
      }
    }
    contents.push({ role: 'user', parts: replyParts });
  }
  return 'Trợ lý đã chạy quá nhiều bước liên tiếp và tự dừng để tránh lặp.';
}

async function runOpenAiLoop({ baseUrl, apiKey, model, label, message, system, tools, signal, onEvent, maxSteps }) {
  const base = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const url = `${base}/chat/completions`;
  const headers = { 'content-type': 'application/json' };
  if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
  if (/openrouter\.ai/i.test(base)) { headers['HTTP-Referer'] = 'https://opendeck.local'; headers['X-Title'] = 'OpenDeck'; }

  const toolList = (tools && Array.isArray(tools.list)) ? tools.list : [];
  const oaiTools = toolList.map(t => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: message },
  ];
  let seq = 0;

  const post = async body => fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  const reqBody = () => (oaiTools.length ? { model, messages, tools: oaiTools } : { model, messages });

  for (let step = 0; step < maxSteps; step++) {
    if (signal && signal.aborted) return null;
    let res;
    try {
      res = await post(reqBody());
    } catch (e) {
      if (signal && signal.aborted) return null;
      return formatNetError(e, label, base);
    }

    // Nếu model local không hỗ trợ vision (trả 400 khi có image_url), bỏ khối ảnh ở user turn gần nhất và thử lại.
    if (res.status === 400 && messages.some(m => m.role === 'user' && Array.isArray(m.content))) {
      for (const m of messages) {
        if (m.role === 'user' && Array.isArray(m.content)) {
          m.content = m.content.map(c => (c.type === 'image_url' ? '[ảnh slide]' : c.text || '')).join('\n');
        }
      }
      try { res = await post(reqBody()); } catch (e) {
        if (signal && signal.aborted) return null;
        return formatNetError(e, label, base);
      }
    }

    const raw = await res.text();
    if (!res.ok) return formatHttpError(res.status, raw, label, base);

    let data;
    try { data = JSON.parse(raw); } catch { return `${label} trả về dữ liệu không hợp lệ.`; }
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    if (!msg) return `${label} không trả về nội dung.`;

    const contentText = typeof msg.content === 'string'
      ? msg.content
      : Array.isArray(msg.content) ? msg.content.map(c => c.text || '').join('') : '';
    if (contentText) {
      onEvent({ type: 'text', text: contentText });
      onEvent({ type: 'text-end' });
    }

    messages.push({ role: 'assistant', content: msg.content || '', ...(msg.tool_calls ? { tool_calls: msg.tool_calls } : {}) });
    const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (!calls.length) return null;

    const pendingImages = [];
    for (const tc of calls) {
      if (signal && signal.aborted) return null;
      const fn = tc.function || {};
      let args = {};
      if (typeof fn.arguments === 'string' && fn.arguments.trim()) {
        try { args = JSON.parse(fn.arguments); } catch { args = {}; }
      } else if (fn.arguments && typeof fn.arguments === 'object') {
        args = fn.arguments;
      }
      const exec = await execTool(tools, fn.name, args, onEvent, ++seq);
      messages.push({ role: 'tool', tool_call_id: tc.id, content: summarizeParts(exec.parts) || 'ok' });
      for (const p of exec.parts) {
        if (p.type === 'image' && p.data) {
          pendingImages.push({ type: 'image_url', image_url: { url: `data:${p.mimeType || 'image/jpeg'};base64,${p.data}` } });
        }
      }
    }
    if (pendingImages.length) {
      messages.push({ role: 'user', content: [{ type: 'text', text: 'Ảnh chụp slide từ công cụ vừa chạy:' }, ...pendingImages] });
    }
  }
  return 'Trợ lý đã chạy quá nhiều bước liên tiếp và tự dừng để tránh lặp.';
}

async function runAnthropicLoop({ baseUrl, apiKey, model, message, system, tools, signal, onEvent, maxSteps }) {
  const base = (baseUrl || 'https://api.anthropic.com').replace(/\/+$/, '');
  const url = `${base}/v1/messages`;
  const toolList = (tools && Array.isArray(tools.list)) ? tools.list : [];
  const antTools = toolList.map(t => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema,
  }));
  const messages = [{ role: 'user', content: message }];
  let seq = 0;

  for (let step = 0; step < maxSteps; step++) {
    if (signal && signal.aborted) return null;
    let res;
    try {
      const payload = { model, max_tokens: 8192, system, messages };
      if (antTools.length) payload.tools = antTools;
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (e) {
      if (signal && signal.aborted) return null;
      return formatNetError(e, 'Claude API', base);
    }

    const raw = await res.text();
    if (!res.ok) return formatHttpError(res.status, raw, 'Claude API', base);

    let data;
    try { data = JSON.parse(raw); } catch { return 'Claude API trả về dữ liệu không hợp lệ.'; }
    const content = Array.isArray(data.content) ? data.content : [];
    if (!content.length) return 'Claude API không trả về nội dung.';

    let wroteText = false;
    const uses = [];
    for (const b of content) {
      if (b.type === 'text' && b.text) {
        onEvent({ type: 'text', text: b.text });
        wroteText = true;
      } else if (b.type === 'tool_use') {
        uses.push(b);
      }
    }
    if (wroteText) onEvent({ type: 'text-end' });

    messages.push({ role: 'assistant', content });
    if (!uses.length) return null;

    const results = [];
    for (const u of uses) {
      if (signal && signal.aborted) return null;
      const exec = await execTool(tools, u.name, u.input || {}, onEvent, ++seq);
      const blocks = exec.parts.map(p => (p.type === 'image' && p.data
        ? { type: 'image', source: { type: 'base64', media_type: p.mimeType || 'image/jpeg', data: p.data } }
        : { type: 'text', text: p.text || '' }));
      results.push({ type: 'tool_result', tool_use_id: u.id, is_error: !exec.ok, content: blocks });
    }
    messages.push({ role: 'user', content: results });
  }
  return 'Trợ lý đã chạy quá nhiều bước liên tiếp và tự dừng để tránh lặp.';
}

/** Chạy 1 lượt qua REST API. Trả về null nếu thành công, hoặc chuỗi thông báo lỗi. */
async function runApiAgent({ account, message, system, tools, signal, onEvent, maxSteps = MAX_STEPS }) {
  const P = PROVIDERS[account.provider] || {};
  const apiType = P.apiType || (account.provider === 'claude' ? 'anthropic' : account.provider === 'codex' ? 'openai' : 'gemini');
  const model = account.model || P.defaultModel || (apiType === 'gemini' ? 'gemini-2.5-flash' : apiType === 'anthropic' ? 'claude-sonnet-4-5' : 'gpt-4.1-mini');
  const baseUrl = account.baseUrl || P.defaultBaseUrl || '';
  const apiKey = account.apiKey || '';

  if (apiType === 'gemini') {
    if (!apiKey) return 'Chưa nhập Gemini API Key. Mở ⚙ Tài khoản AI để dán khoá miễn phí.';
    return runGeminiLoop({ baseUrl, apiKey, model, message, system, tools, signal, onEvent, maxSteps });
  }
  if (apiType === 'anthropic') {
    if (!apiKey) return 'Chưa nhập Claude API Key. Mở ⚙ Tài khoản AI để dán khoá.';
    return runAnthropicLoop({ baseUrl, apiKey, model, message, system, tools, signal, onEvent, maxSteps });
  }
  if (!baseUrl) return 'Chưa nhập Base URL cho API.';
  if (!isLocalUrl(baseUrl) && account.preset !== 'ollama' && account.preset !== 'lmstudio' && !apiKey) {
    return `Chưa nhập API Key cho ${account.label}. Mở ⚙ Tài khoản AI để cấu hình.`;
  }
  return runOpenAiLoop({ baseUrl, apiKey, model, label: account.label || 'AI API', message, system, tools, signal, onEvent, maxSteps });
}

module.exports = { runApiAgent, sanitizeGeminiSchema };
