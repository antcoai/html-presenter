// Tạo ảnh minh hoạ slide offline-ready qua Gemini / OpenAI API (tự mượn khoá cấu hình sẵn, hoặc gợi ý vẽ SVG nếu chưa có khoá).
'use strict';

const keyOf = a => (a && typeof a.apiKey === 'string' ? a.apiKey.trim() : '');

/** Tìm tài khoản có khả năng sinh ảnh bitmap: ưu tiên Gemini API, sau đó tới OpenAI. */
function findImageAccount(accountsList) {
  const list = Array.isArray(accountsList) ? accountsList : [];
  const gemini = list.find(a => a && a.type === 'gemini-api' && keyOf(a));
  if (gemini) return gemini;
  const openai = list.find(a => a && keyOf(a) && (
    a.type === 'codex'
    || (a.type === 'openai-compat' && (a.preset === 'openai' || /api\.openai\.com/i.test(a.baseUrl || '')))
  ));
  return openai || null;
}

/** Ghép gợi ý phong cách của bộ slide vào prompt vẽ ảnh. */
function buildArtPrompt(prompt, aspect = '16:9', style = null) {
  const ratioHint = aspect === '1:1' ? 'square 1:1 composition'
    : aspect === '3:4' ? 'vertical 3:4 portrait composition'
      : aspect === '4:3' ? '4:3 landscape composition'
        : 'wide 16:9 widescreen composition';
  const styleHint = style && style.label ? `Visual direction aligned with "${style.label}" presentation style.` : '';
  return [
    String(prompt || '').trim(),
    styleHint,
    `Clean, high-contrast presentation illustration in ${ratioHint}, modern editorial aesthetic, no garbled text, no watermarks.`,
  ].filter(Boolean).join(' ');
}

function openaiSize(aspect) {
  if (aspect === '1:1') return '1024x1024';
  if (aspect === '3:4') return '1024x1536';
  return '1536x1024';
}

function extOfMime(mime) {
  if (/jpe?g/i.test(mime)) return 'jpg';
  if (/webp/i.test(mime)) return 'webp';
  return 'png';
}

async function readHttpError(res) {
  try {
    const txt = await res.text();
    try {
      const j = JSON.parse(txt);
      return (j.error && (j.error.message || j.error.status)) || txt.slice(0, 160);
    } catch {
      return txt.slice(0, 160) || `HTTP ${res.status}`;
    }
  } catch {
    return `HTTP ${res.status}`;
  }
}

/**
 * Sinh ảnh minh hoạ trả về { ok: true, buffer, ext, mimeType, provider, model }
 * hoặc { ok: false, fallbackSvg: true, reason } để AI chuyển sang vẽ SVG nội tuyến mượt mà.
 */
async function generateSlideImage({ prompt, aspect = '16:9', style = null, accounts = [], signal, fetchImpl = fetch }) {
  const rawPrompt = String(prompt || '').trim();
  if (!rawPrompt) {
    return { ok: false, fallbackSvg: true, reason: 'Thiếu mô tả hình ảnh cần vẽ.' };
  }
  const acc = findImageAccount(accounts);
  if (!acc) {
    return {
      ok: false,
      fallbackSvg: true,
      reason: 'Chưa có khoá Gemini API hoặc OpenAI API để vẽ ảnh bitmap. Hãy vẽ minh hoạ/sơ đồ trực tiếp bằng SVG nội tuyến dùng biến màu của bộ slide (var(--navy), var(--em), var(--teal)…).',
    };
  }

  const fullPrompt = buildArtPrompt(rawPrompt, aspect, style);
  const apiKey = keyOf(acc);

  try {
    if (acc.type === 'gemini-api') {
      const base = (acc.baseUrl || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
      const model = acc.imageModel || 'gemini-2.5-flash-image';
      const res = await fetchImpl(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
          generationConfig: { responseModalities: ['IMAGE'] },
        }),
        signal,
      });
      if (!res.ok) throw new Error(await readHttpError(res));
      const data = await res.json();
      const parts = (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
      const imgPart = parts.find(p => p && p.inlineData && p.inlineData.data);
      if (!imgPart) throw new Error('API không trả về dữ liệu ảnh.');
      const mimeType = imgPart.inlineData.mimeType || 'image/png';
      const buffer = Buffer.from(imgPart.inlineData.data, 'base64');
      return { ok: true, buffer, ext: extOfMime(mimeType), mimeType, provider: 'gemini', model };
    }

    const base = (acc.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const model = acc.imageModel || 'gpt-image-1';
    const res = await fetchImpl(`${base}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, prompt: fullPrompt, size: openaiSize(aspect) }),
      signal,
    });
    if (!res.ok) throw new Error(await readHttpError(res));
    const data = await res.json();
    const item = data && data.data && data.data[0];
    if (!item) throw new Error('API không trả về dữ liệu ảnh.');
    let buffer;
    if (item.b64_json) {
      buffer = Buffer.from(item.b64_json, 'base64');
    } else if (item.url) {
      const imgRes = await fetchImpl(item.url, { signal });
      if (!imgRes.ok) throw new Error(`HTTP ${imgRes.status}`);
      buffer = Buffer.from(await imgRes.arrayBuffer());
    } else {
      throw new Error('Không tìm thấy dữ liệu ảnh trong phản hồi.');
    }
    return { ok: true, buffer, ext: 'png', mimeType: 'image/png', provider: 'openai', model };
  } catch (e) {
    return {
      ok: false,
      fallbackSvg: true,
      reason: `Không vẽ được ảnh qua ${acc.label || 'API'} (${e.message}). Hãy vẽ minh hoạ/sơ đồ trực tiếp bằng SVG nội tuyến dùng biến màu của bộ slide.`,
    };
  }
}

module.exports = { findImageAccount, buildArtPrompt, generateSlideImage };
