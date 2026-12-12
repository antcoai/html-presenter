// Tạo bộ slide bằng Gamma (API chính thức, https://developers.gamma.app): gửi mô tả → chờ Gamma làm → link Gamma + file PPTX/PDF tải về.
// Khoá API của người dùng lưu trong <dataDir>/gamma.key (chỉ chủ máy đọc được), không gửi đi đâu ngoài public-api.gamma.app.
'use strict';
const fs = require('fs');
const path = require('path');

const API = 'https://public-api.gamma.app/v1.0';
const POLL = 5000, LIMIT = 8 * 60 * 1000;
const IMAGE_SOURCES = ['aiGenerated', 'webFreeToUseCommercially', 'pictographic', 'noImages'];
const IMAGE_MODELS = ['flux-2-pro', 'gpt-image-2', 'ideogram-v3', 'recraft-v4', 'dall-e-3'];
const DEFAULTS = { numCards: 8, exportAs: 'pptx', images: 'aiGenerated', imageModel: '', amount: 'medium' };
const wait = (ms, signal) => new Promise((r, j) => { const t = setTimeout(r, ms); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); j(new Error('Đã huỷ')); }, { once: true }); });
const safeName = s => String(s || 'Gamma').replace(/[\\/:*?"<>|\n\r]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Gamma';

class Gamma {
  constructor({ dataDir, outDir, fetch = globalThis.fetch, poll = POLL }) {
    this.poll = poll;
    this.keyFile = path.join(dataDir, 'gamma.key'); this.prefsFile = path.join(dataDir, 'gamma.json');
    this.outDir = outDir; this.fetch = fetch;
    this.jobs = new Map();   // id → { status, title, gammaUrl, file, error, started }
    this.made = new Set();   // link và file do chính app tạo: chỉ mở/hiện những thứ này
  }
  /** Mặc định khi tạo bằng Gamma (chỉnh trong Cài đặt → Tài khoản AI → Gamma). */
  prefs() { let p = {}; try { p = JSON.parse(fs.readFileSync(this.prefsFile, 'utf8')); } catch {} return { ...DEFAULTS, ...p }; }
  setPrefs(p = {}) {
    const cur = this.prefs(), ok = {
      numCards: v => [5, 8, 10, 15, 20].includes(+v) && +v, exportAs: v => ['pptx', 'pdf'].includes(v) && v,
      images: v => IMAGE_SOURCES.includes(v) && v, imageModel: v => (v === '' || IMAGE_MODELS.includes(v)) && v,
      amount: v => ['brief', 'medium', 'detailed', 'extensive'].includes(v) && v,
    };
    for (const k of Object.keys(ok)) if (k in p) { const v = ok[k](p[k]); if (v === false) throw new Error('Giá trị không hợp lệ: ' + k); cur[k] = v; }
    fs.mkdirSync(path.dirname(this.prefsFile), { recursive: true });
    fs.writeFileSync(this.prefsFile, JSON.stringify(cur, null, 2));
    return cur;
  }
  key() { try { return fs.readFileSync(this.keyFile, 'utf8').trim(); } catch { return ''; } }
  setKey(k) {
    k = String(k || '').trim();
    if (!k) { fs.rmSync(this.keyFile, { force: true }); return; }
    if (!/^[\w-]{10,200}$/.test(k)) throw new Error('Khoá Gamma không đúng dạng');
    fs.mkdirSync(path.dirname(this.keyFile), { recursive: true });
    fs.writeFileSync(this.keyFile, k, { mode: 0o600 });
  }
  async call(method, p, body) {
    const key = this.key(); if (!key) { const e = new Error('Chưa có khoá API Gamma'); e.code = 'NO_KEY'; throw e; }
    const r = await this.fetch(API + p, { method, headers: { 'X-API-KEY': key, 'content-type': 'application/json', accept: 'application/json' }, body: body && JSON.stringify(body) });
    const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch {}
    if (!r.ok) {
      const msg = (j && (j.message || (j.error && j.error.message))) || t.slice(0, 200);
      const e = new Error(r.status === 401 || r.status === 403 ? 'Khoá Gamma không hợp lệ hoặc đã bị tắt' : r.status === 402 ? 'Tài khoản Gamma hết credit' : r.status === 429 ? 'Gamma đang bận (quá giới hạn), thử lại sau ít phút' : `Gamma báo lỗi ${r.status}: ${msg}`);
      if (r.status === 401 || r.status === 403) e.code = 'NO_KEY';
      throw e;
    }
    return j;
  }
  async me() { return this.call('GET', '/me'); }
  async themes(query = '') { const j = await this.call('GET', '/themes?limit=50' + (query ? '&query=' + encodeURIComponent(query) : '')); return (j.data || []).map(t => ({ id: t.id, name: t.name, type: t.type })); }

  /** Bắt đầu tạo; trả id để theo dõi bằng status(id). */
  async generate(o = {}, onUpdate = () => {}) {
    const { text: t, numCards, themeId, exportAs, tone, audience, images, imageModel, amount } = { ...this.prefs(), ...o };
    const text = String(t || '').trim();
    if (text.length < 5) throw new Error('Hãy mô tả bài trình bày (ít nhất vài chữ)');
    const body = {
      inputText: text.slice(0, 100000), textMode: 'generate', format: 'presentation',
      numCards: Math.max(1, Math.min(60, +numCards || 8)), exportAs: exportAs === 'pdf' ? 'pdf' : 'pptx',
      textOptions: { amount, language: 'vi', ...(tone ? { tone: String(tone).slice(0, 500) } : {}), ...(audience ? { audience: String(audience).slice(0, 500) } : {}) },
      imageOptions: { source: images, ...(images === 'aiGenerated' && imageModel ? { model: imageModel } : {}) },
      cardOptions: { dimensions: '16x9' },
      ...(themeId ? { themeId } : {}),
    };
    const { generationId: id } = await this.call('POST', '/generations', body);
    if (!id) throw new Error('Gamma không trả mã công việc');
    const job = { id, status: 'pending', title: text.split('\n')[0].slice(0, 80), started: Date.now(), exportAs: body.exportAs };
    this.jobs.set(id, job);
    const ac = new AbortController(); job.ac = ac;
    this.follow(job, ac.signal, onUpdate).catch(e => { job.status = 'failed'; job.error = e.message; onUpdate(this.view(job)); });
    return this.view(job);
  }
  async follow(job, signal, onUpdate) {
    while (Date.now() - job.started < LIMIT) {
      await wait(this.poll, signal);
      const j = await this.call('GET', '/generations/' + encodeURIComponent(job.id));
      if (j.status === 'failed') throw new Error((j.error && j.error.message) || 'Gamma không tạo được bộ slide này');
      if (j.status === 'completed') {
        job.gammaUrl = j.gammaUrl; job.credits = j.credits; if (job.gammaUrl) this.made.add(job.gammaUrl);
        if (j.exportUrl) {
          job.status = 'downloading'; onUpdate(this.view(job));
          const r = await this.fetch(j.exportUrl); if (!r.ok) throw new Error('Không tải được file từ Gamma (' + r.status + ')');
          fs.mkdirSync(this.outDir, { recursive: true });
          let f = path.join(this.outDir, safeName(job.title) + '.' + job.exportAs);
          for (let n = 2; fs.existsSync(f); n++) f = path.join(this.outDir, `${safeName(job.title)} (${n}).${job.exportAs}`);
          fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
          job.file = f; this.made.add(f);
        }
        job.status = 'done'; onUpdate(this.view(job)); return;
      }
      onUpdate(this.view(job));
    }
    throw new Error('Gamma làm quá lâu (hơn 8 phút). Mở gamma.app để xem bộ slide có xong chưa.');
  }
  cancel(id) { const j = this.jobs.get(id); if (j && j.ac) j.ac.abort(); }
  view(j) { return { id: j.id, status: j.status, title: j.title, gammaUrl: j.gammaUrl || '', file: j.file || '', name: j.file ? path.basename(j.file) : '', error: j.error || '', secs: Math.round((Date.now() - j.started) / 1000), credits: j.credits || null }; }
  /** Chỉ cho mở link/file chính app vừa tạo. */
  owns(x) { return this.made.has(x); }
}
module.exports = { Gamma, API, IMAGE_MODELS, DEFAULTS };
