// Giọng đọc Blaze TTS: gửi câu → chờ xong → tải file wav. Kết quả được nhớ lại để làm lại video không tốn lượt đọc.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const API = process.env.HP_BLAZE_URL || 'https://api.blaze.vn/v1';
const DEFAULT_VOICE = 'HN-Nu-1-TM'; // BTV Hương Giang
const MAX_CHUNK = 900;
const wait = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(done, ms);
  function done() { signal && signal.removeEventListener('abort', stop); res(); }
  function stop() { clearTimeout(t); rej(new Error('Đã dừng')); }
  if (signal) { if (signal.aborted) return stop(); signal.addEventListener('abort', stop, { once: true }); }
});

/** Cắt lời đọc dài thành đoạn ≤ max ký tự, ưu tiên cuối câu. */
function chunks(text, max = MAX_CHUNK) {
  const out = []; let cur = '';
  const push = s => { if (cur && cur.length + s.length + 1 > max) { out.push(cur); cur = ''; } cur = cur ? cur + ' ' + s : s; };
  for (const s of sentences(text)) {
    if (s.length <= max) push(s);
    else { let part = ''; for (const w of s.split(/\s+/)) { if (part && part.length + w.length + 1 > max) { push(part); part = ''; } part = part ? part + ' ' + w : w; } if (part) push(part); }
  }
  if (cur) out.push(cur);
  return out;
}
/** Tách câu: sau . ! ? … ; xuống dòng cũng là hết câu. Không tách số kiểu 1.500 hay 3.5. */
function sentences(text) {
  return String(text || '').split(/\n+/).flatMap(l => l.trim().split(/(?<=[.!?…]["”’)]?)\s+/)).map(s => s.trim()).filter(s => /[\p{L}\p{N}]/u.test(s));
}

class Blaze {
  constructor(dataDir) {
    this.keyFile = path.join(dataDir, 'blaze-tts.key');
    this.cache = path.join(dataDir, 'tts');
  }
  key() {
    if (process.env.BLAZE_TTS_KEY) return process.env.BLAZE_TTS_KEY.trim();
    for (const f of [this.keyFile, path.join(os.homedir(), '.config', 'blaze-tts.key')]) try { const k = fs.readFileSync(f, 'utf8').trim(); if (k) return k; } catch {}
    return '';
  }
  setKey(k) {
    k = String(k || '').trim();
    if (!/^[\x21-\x7e]{8,300}$/.test(k)) throw new Error('Khoá Blaze không hợp lệ');
    fs.mkdirSync(path.dirname(this.keyFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.keyFile, k, { mode: 0o600 });
    this._voices = null;
  }
  async req(p, { body, raw, signal } = {}) {
    const k = this.key();
    if (!k) throw new Error('Chưa có khoá Blaze TTS');
    let r;
    const sig = AbortSignal.any([AbortSignal.timeout(120000), ...(signal ? [signal] : [])]);
    try {
      r = await fetch(API + p, { method: body ? 'POST' : 'GET', signal: sig, headers: { authorization: 'Bearer ' + k, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
      if (r.ok) return raw ? Buffer.from(await r.arrayBuffer()) : await r.json();
    } catch (e) { if (signal && signal.aborted) throw new Error('Đã dừng'); const x = new Error('Không kết nối được Blaze TTS'); x.retry = true; throw x; }
    const x = new Error(r.status === 401 || r.status === 403 ? 'Khoá Blaze TTS không đúng hoặc hết hạn' : r.status === 402 ? 'Tài khoản Blaze TTS đã hết lượt' : `Blaze TTS báo lỗi ${r.status}`);
    x.retry = r.status === 429 || r.status >= 500;
    throw x;
  }
  async voices() {
    if (this._voices && Date.now() - this._voices.at < 3600e3) return this._voices.list;
    const j = await this.req('/tts/list-speaker-ids');
    const list = (j.list_speakers || []).filter(v => v.category === 'blaze' && ['vi', 'en'].includes(v.language))
      .map(v => ({ id: v.id, name: v.name.trim(), gender: v.gender === 'Female' ? 'Nữ' : 'Nam', province: v.province || '', lang: v.language }));
    this._voices = { at: Date.now(), list };
    return list;
  }
  /** → đường dẫn file wav của một đoạn (≤ MAX_CHUNK ký tự) */
  async say(text, voice, speed, signal) {
    const body = { query: text, speaker_id: String(voice || DEFAULT_VOICE), audio_format: 'wav', normalization: 'basic', audio_speed: Math.min(1.5, Math.max(0.6, +speed || 1)), language: 'vi' };
    const out = path.join(this.cache, crypto.createHash('sha1').update(JSON.stringify(body)).digest('hex') + '.wav');
    if (fs.existsSync(out)) return out;
    fs.mkdirSync(this.cache, { recursive: true, mode: 0o700 });
    for (let n = 0; ; n++) {
      try {
        const { id } = await this.req('/tts', { body, signal });
        if (!id) throw new Error('Blaze TTS không nhận yêu cầu');
        const q = '/tts/' + encodeURIComponent(id), until = Date.now() + 180e3;
        for (;;) {
          const st = String((await this.req(q + '/info', { signal })).status || '').toLowerCase();
          if (['done', 'completed', 'success', 'finished', 'succeeded'].includes(st)) break;
          if (['failed', 'error'].includes(st)) throw Object.assign(new Error('Blaze TTS không đọc được đoạn: ' + text.slice(0, 60)), { retry: true });
          if (Date.now() > until) throw new Error('Blaze TTS trả lời quá lâu');
          await wait(700, signal);
        }
        const buf = await this.req(q + '/download', { raw: true, signal });
        const tmp = `${out}.${crypto.randomBytes(3).toString('hex')}`;
        fs.writeFileSync(tmp, buf); fs.renameSync(tmp, out);
        return out;
      } catch (e) {
        if (!e.retry || n >= 3 || (signal && signal.aborted)) throw e;
        await wait(3000 * (n + 1), signal);
      }
    }
  }
}
module.exports = { Blaze, chunks, sentences, DEFAULT_VOICE, MAX_CHUNK };
