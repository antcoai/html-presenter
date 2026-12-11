// Tài khoản AI: hỗ trợ cả Native REST API (Gemini, OpenAI-compatible/Ollama/OpenRouter/DeepSeek, Anthropic)
// lẫn CLI (Claude Code, Codex/ChatGPT, Gemini CLI).
// Khoá API được mã hoá bằng Electron safeStorage (khi có) và KHÔNG bao giờ gửi thô ra giao diện.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { encryptSecret, decryptSecret, encryptSecretAsync, decryptSecretAsync, isEncrypted, hasAsync } = require('./secret');

const HOME = os.homedir();
/** Nơi hay cài CLI: app mở từ Finder/Dock không có PATH của terminal. */
function binDirs() {
  const out = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  out.push(path.join(HOME, '.local/bin'), path.join(HOME, '.claude/local'), path.join(HOME, '.bun/bin'),
    path.join(HOME, '.npm-global/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin');
  if (process.platform === 'win32' && process.env.APPDATA) out.push(path.join(process.env.APPDATA, 'npm'));
  try {
    const nvm = path.join(HOME, '.nvm/versions/node');
    for (const v of fs.readdirSync(nvm).sort().reverse()) out.push(path.join(nvm, v, 'bin'));
  } catch {}
  return [...new Set(out)];
}
function findBin(name) {
  const forced = process.env[`HP_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_BIN`];
  if (forced) return forced;
  for (const d of binDirs()) {
    for (const ext of process.platform === 'win32' ? ['.exe', '.cmd'] : ['']) {
      const p = path.join(d, name + ext);
      try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p; } catch {}
    }
  }
  return null;
}
/** Lệnh thật để chạy CLI. Windows: file .cmd của npm không chạy thẳng được (và không an toàn với tham số lạ) → gọi đúng chương trình mà nó trỏ tới. */
function launch(bin, args, env) {
  if (!/\.cmd$/i.test(bin)) return [bin, args, env];
  const m = /%(?:~dp0|dp0%)\\(?!node\.exe)([^"%]+\.(?:js|cjs|mjs|exe))"/i.exec(fs.readFileSync(bin, 'utf8'));
  if (!m) throw new Error('Không chạy được ' + path.basename(bin));
  const target = path.join(path.dirname(bin), ...m[1].split('\\'));
  return /\.exe$/i.test(target) ? [target, args, env] : [process.execPath, [target, ...args], { ...env, ELECTRON_RUN_AS_NODE: '1' }];
}

const PROVIDERS = {
  'gemini-api': {
    label: 'Google Gemini (API Key)',
    mode: 'api',
    apiType: 'gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3.5-flash'],
    keyUrl: 'https://aistudio.google.com/apikey',
    needsKey: true,
  },
  'anthropic-api': {
    label: 'Claude (API Key)',
    mode: 'api',
    apiType: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-5',
    suggestedModels: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'],
    keyUrl: 'https://console.anthropic.com/settings/keys',
    needsKey: true,
  },
  'openai-compat': {
    label: 'OpenAI / Hãng khác / Ollama',
    mode: 'api',
    apiType: 'openai',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini',
    suggestedModels: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o'],
    keyUrl: 'https://platform.openai.com/api-keys',
    needsKey: false,
  },
  claude: {
    label: 'Claude CLI',
    mode: 'cli',
    bin: 'claude',
    install: 'npm install -g @anthropic-ai/claude-code',
    defaultModel: 'claude-sonnet-4-5',
    keyUrl: 'https://console.anthropic.com/settings/keys',
  },
  codex: {
    label: 'ChatGPT (Codex CLI)',
    mode: 'cli',
    bin: 'codex',
    install: 'npm install -g @openai/codex',
    defaultModel: 'gpt-4.1',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  'gemini-cli': {
    label: 'Gemini CLI',
    mode: 'cli',
    bin: 'gemini',
    install: 'npm install -g @google/gemini-cli',
    defaultModel: 'gemini-2.5-flash',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
};

const PRESETS = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    provider: 'openai-compat',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    needsKey: true,
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter (Đa hãng · có Free)',
    provider: 'openai-compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'google/gemini-2.5-flash',
    needsKey: true,
    keyUrl: 'https://openrouter.ai/keys',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    provider: 'openai-compat',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    needsKey: true,
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (Offline miễn phí)',
    provider: 'openai-compat',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:14b',
    needsKey: false,
    keyUrl: 'https://ollama.com',
  },
  lmstudio: {
    id: 'lmstudio',
    label: 'LM Studio (Offline)',
    provider: 'openai-compat',
    baseUrl: 'http://localhost:1234/v1',
    model: '',
    needsKey: false,
    keyUrl: 'https://lmstudio.ai',
  },
  custom: {
    id: 'custom',
    label: 'API Tùy chỉnh (OpenAI-compat)',
    provider: 'openai-compat',
    baseUrl: '',
    model: '',
    needsKey: false,
    keyUrl: '',
  },
};

const isLocalUrl = url => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(String(url || '').trim());

function runCli(bin, args, env) {
  return new Promise(resolve => {
    try { [bin, args, env] = launch(bin, args, env); } catch (e) { return resolve({ code: 1, out: e.message }); }
    execFile(bin, args, { env, windowsHide: true, timeout: 20000 }, (err, stdout, stderr) => resolve({ code: err ? 1 : 0, out: `${stdout}${stderr}` }));
  });
}

class Accounts {
  constructor(dataDir) {
    this.dir = dataDir;
    this.file = path.join(dataDir, 'accounts.json');
    this.logins = new Map();
    this._plain = new Map();
  }
  async ensureReady() {
    let saved = [];
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch {}
    for (const s of saved) {
      if (s && isEncrypted(s.apiKey) && !this._plain.has(s.apiKey)) {
        const dec = await decryptSecretAsync(s.apiKey);
        if (dec) this._plain.set(s.apiKey, dec);
      }
    }
  }
  builtins() {
    const list = [
      { id: 'gemini-api', provider: 'gemini-api', label: 'Gemini (API Key · Có miễn phí)' },
      { id: 'claude', provider: 'claude', label: 'Claude (máy này)' },
    ];
    // các thư mục Claude khác đã đăng nhập sẵn trên máy (~/.claude-2, ~/.claude-work…)
    try {
      for (const d of fs.readdirSync(HOME)) {
        if (!/^\.claude-[\w-]+$/.test(d)) continue;
        const home = path.join(HOME, d);
        if (fs.existsSync(path.join(home, '.credentials.json'))) list.push({ id: 'claude' + d.slice(7), provider: 'claude', label: `Claude (${d})`, home });
      }
    } catch {}
    list.push({ id: 'codex', provider: 'codex', label: 'ChatGPT (máy này)' });
    list.push({ id: 'gemini-cli', provider: 'gemini-cli', label: 'Gemini CLI (máy này)' });
    return list;
  }
  list() {
    let saved = [];
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch {}
    const reveal = k => {
      if (!k) return undefined;
      if (!isEncrypted(k)) return k;
      if (this._plain.has(k)) return this._plain.get(k);
      return hasAsync() ? '' : decryptSecret(k);
    };
    const hydrate = s => {
      const p = pick(s);
      if (p.apiKey) p.apiKey = reveal(p.apiKey);
      return p;
    };
    const base = this.builtins().map(b => ({ ...b, ...hydrate(saved.find(s => s.id === b.id)), builtin: true }));
    const custom = saved
      .filter(s => s && s.added && !base.some(b => b.id === s.id))
      .map(s => ({ ...s, apiKey: reveal(s.apiKey) }));
    return [...base, ...custom];
  }
  get(id) { return this.list().find(a => a.id === id); }
  save(list) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const out = list.map(({ builtin, ...a }) => {
      const copy = { ...a };
      if (copy.apiKey) copy.apiKey = encryptSecret(copy.apiKey);
      else delete copy.apiKey;
      return copy;
    });
    fs.writeFileSync(this.file, JSON.stringify(out, null, 2), { mode: 0o600 });
    try { fs.chmodSync(this.file, 0o600); } catch {}
  }
  async saveAsync(list) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const out = await Promise.all(list.map(async ({ builtin, ...a }) => {
      const copy = { ...a };
      if (copy.apiKey) {
        const plain = copy.apiKey;
        const enc = await encryptSecretAsync(plain);
        if (isEncrypted(enc)) this._plain.set(enc, plain);
        copy.apiKey = enc;
      } else {
        delete copy.apiKey;
      }
      return copy;
    }));
    fs.writeFileSync(this.file, JSON.stringify(out, null, 2), { mode: 0o600 });
    try { fs.chmodSync(this.file, 0o600); } catch {}
  }
  need(id) { const a = this.get(id); if (!a) throw new Error('Không có tài khoản này'); return a; }
  _buildAdd(provider, label, extra = {}) {
    const P = PROVIDERS[provider];
    if (!P) throw new Error('Chưa hỗ trợ ' + provider);
    const id = provider + '-' + Math.random().toString(36).slice(2, 8);
    const a = {
      id,
      provider,
      label: String(label || '').trim().slice(0, 60) || P.label,
      added: true,
    };
    if (P.mode === 'cli') {
      const home = path.join(this.dir, 'accounts', id);
      fs.mkdirSync(home, { recursive: true, mode: 0o700 });
      a.home = home;
    }
    if (extra && typeof extra === 'object') {
      for (const k of ['model', 'apiKey', 'baseUrl', 'preset', 'imageModel']) {
        const v = String(extra[k] || '').trim();
        if (v) a[k] = v;
      }
    }
    return a;
  }
  add(provider, label, extra = {}) {
    const a = this._buildAdd(provider, label, extra);
    this.save([...this.list(), a]);
    return a.id;
  }
  async addAsync(provider, label, extra = {}) {
    await this.ensureReady();
    const a = this._buildAdd(provider, label, extra);
    await this.saveAsync([...this.list(), a]);
    return a.id;
  }
  _applyUpdate(id, p) {
    const all = this.list(), a = all.find(x => x.id === id);
    if (!a) throw new Error('Không có tài khoản này');
    for (const k of ['label', 'model', 'apiKey', 'baseUrl', 'preset', 'imageModel']) {
      if (k in (p || {})) {
        const v = String(p[k] || '').trim();
        if (v) a[k] = v;
        else if (k !== 'label') delete a[k];
      }
    }
    return all;
  }
  update(id, p) { this.save(this._applyUpdate(id, p)); }
  async updateAsync(id, p) { await this.ensureReady(); await this.saveAsync(this._applyUpdate(id, p)); }
  remove(id) {
    const a = this.need(id);
    if (!a.added) throw new Error('Không xoá được tài khoản có sẵn của máy');
    this.cancelLogin(id);
    this.save(this.list().filter(x => x.id !== id));
    if (a.home && a.home.startsWith(path.join(this.dir, 'accounts') + path.sep)) fs.rmSync(a.home, { recursive: true, force: true });
  }
  async removeAsync(id) {
    await this.ensureReady();
    const a = this.need(id);
    if (!a.added) throw new Error('Không xoá được tài khoản có sẵn của máy');
    this.cancelLogin(id);
    await this.saveAsync(this.list().filter(x => x.id !== id));
    if (a.home && a.home.startsWith(path.join(this.dir, 'accounts') + path.sep)) fs.rmSync(a.home, { recursive: true, force: true });
  }
  env(a) {
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^(CLAUDE|ANTHROPIC_|CODEX_|OPENAI_|GEMINI_|GOOGLE_API_KEY)/.test(k)) delete env[k];
    delete env.ELECTRON_RUN_AS_NODE;
    env.PATH = binDirs().join(path.delimiter);
    if (a.provider === 'claude') {
      if (a.home) env.CLAUDE_CONFIG_DIR = a.home;
      if (a.apiKey) env.ANTHROPIC_API_KEY = a.apiKey;
    } else if (a.provider === 'codex') {
      if (a.home) env.CODEX_HOME = a.home;
      if (a.apiKey) env.CODEX_API_KEY = a.apiKey;
    } else if (a.provider === 'gemini-cli') {
      if (a.home) env.HOME = a.home;
      if (a.apiKey) env.GEMINI_API_KEY = a.apiKey;
    }
    return env;
  }
  async status(a) {
    await this.ensureReady();
    const P = PROVIDERS[a.provider];
    if (!P) return { loggedIn: false, detail: 'Nhà cung cấp không hợp lệ' };
    if (P.mode === 'api') {
      const m = a.model || P.defaultModel;
      if (a.provider === 'openai-compat') {
        const base = String(a.baseUrl || P.defaultBaseUrl || '').trim();
        if (!base) return { loggedIn: false, needsConfig: true, detail: 'Chưa nhập Base URL' };
        const local = a.preset === 'ollama' || a.preset === 'lmstudio' || isLocalUrl(base);
        if (local) return { loggedIn: true, detail: (a.preset === 'ollama' ? 'Ollama Offline' : a.preset === 'lmstudio' ? 'LM Studio' : 'API cục bộ') + (m ? ' · ' + m : '') };
        if (!a.apiKey) return { loggedIn: false, needsKey: true, detail: 'Chưa nhập API Key' };
        return { loggedIn: true, detail: 'Sẵn sàng (API Key)' + (m ? ' · ' + m : '') };
      }
      if (!a.apiKey) return { loggedIn: false, needsKey: true, detail: 'Chưa nhập API Key' };
      return { loggedIn: true, detail: 'Sẵn sàng (API Key)' + (m ? ' · ' + m : '') };
    }

    const bin = findBin(P.bin);
    // Nếu người dùng đã nhập API Key cho Claude / ChatGPT, cho phép chạy thẳng qua REST API mà không cần CLI.
    if (a.apiKey && (a.provider === 'claude' || a.provider === 'codex')) {
      return {
        loggedIn: true,
        viaApi: !bin,
        detail: bin ? 'Khoá API' : 'Sẵn sàng (API trực tiếp · không cần CLI)',
      };
    }
    if (!bin) return { loggedIn: false, missing: true, detail: `Chưa cài ${P.label}`, install: P.install };
    if (a.apiKey) return { loggedIn: true, detail: 'Khoá API' };
    if (a.provider === 'claude') {
      const { out } = await runCli(bin, ['auth', 'status'], this.env(a));
      try {
        const s = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
        if (!s.loggedIn) return { loggedIn: false, detail: 'Chưa đăng nhập' };
        return { loggedIn: true, detail: [s.subscriptionType ? 'Gói ' + s.subscriptionType : '', s.email].filter(Boolean).join(' · ') || 'Đã đăng nhập' };
      } catch { return { loggedIn: false, detail: 'Chưa đăng nhập' }; }
    }
    if (a.provider === 'gemini-cli') {
      const home = a.home || HOME;
      const creds = path.join(home, '.gemini', 'oauth_creds.json');
      const settings = path.join(home, '.gemini', 'settings.json');
      if (fs.existsSync(creds)) return { loggedIn: true, detail: 'Đã đăng nhập Google' };
      if (fs.existsSync(settings)) {
        try {
          const st = JSON.parse(fs.readFileSync(settings, 'utf8'));
          if (st && (st.selectedAuthType || (st.security && st.security.auth && st.security.auth.selectedType))) {
            return { loggedIn: true, detail: 'Đã cấu hình Gemini CLI' };
          }
        } catch {}
      }
      return { loggedIn: false, detail: 'Chưa đăng nhập Google' };
    }
    const { out } = await runCli(bin, ['login', 'status'], this.env(a));
    const ok = /^Logged in/im.test(out);
    return { loggedIn: ok, detail: ok ? (/API key/i.test(out) ? 'Khoá API' : 'Đã đăng nhập') : 'Chưa đăng nhập' };
  }

  /** Kiểm tra kết nối thật tới API hoặc CLI. */
  async testConnection(id) {
    await this.ensureReady();
    const a = this.need(id), P = PROVIDERS[a.provider];
    if (!P) return { ok: false, detail: 'Không hỗ trợ', models: [] };
    if (P.mode === 'cli' && !(a.apiKey && (a.provider === 'claude' || a.provider === 'codex'))) {
      const st = await this.status(a);
      return { ok: st.loggedIn, detail: st.detail, models: P.suggestedModels || [] };
    }
    return this.listModels(id, true);
  }

  /** Tải danh sách model từ API (Gemini / OpenAI-compat / Ollama / Anthropic). */
  async listModels(id, verifyOnly = false) {
    await this.ensureReady();
    const a = this.need(id), P = PROVIDERS[a.provider];
    const apiType = P.apiType || (a.provider === 'claude' ? 'anthropic' : a.provider === 'codex' ? 'openai' : 'gemini');
    const base = String(a.baseUrl || P.defaultBaseUrl || (apiType === 'anthropic' ? 'https://api.anthropic.com' : apiType === 'openai' ? 'https://api.openai.com/v1' : 'https://generativelanguage.googleapis.com')).replace(/\/+$/, '');
    const sig = AbortSignal.timeout(8000);
    try {
      if (apiType === 'gemini') {
        if (!a.apiKey) return { ok: false, detail: 'Chưa nhập Gemini API Key', models: P.suggestedModels || [] };
        const r = await fetch(`${base}/v1beta/models?key=${encodeURIComponent(a.apiKey)}`, { signal: sig });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return { ok: false, detail: (j.error && j.error.message) || `Lỗi HTTP ${r.status}`, models: [] };
        const models = (j.models || [])
          .filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
          .map(m => String(m.name || '').replace(/^models\//, ''))
          .filter(Boolean);
        return { ok: true, detail: `Kết nối thành công (${models.length} model)`, models };
      }
      if (apiType === 'anthropic') {
        if (!a.apiKey) return { ok: false, detail: 'Chưa nhập Claude API Key', models: P.suggestedModels || [] };
        const r = await fetch(`${base}/v1/models`, {
          headers: { 'x-api-key': a.apiKey, 'anthropic-version': '2023-06-01' },
          signal: sig,
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return { ok: false, detail: (j.error && j.error.message) || `Lỗi HTTP ${r.status}`, models: [] };
        const models = (j.data || []).map(m => m.id).filter(Boolean);
        return { ok: true, detail: `Kết nối thành công (${models.length} model)`, models };
      }
      // OpenAI-compatible (OpenAI, OpenRouter, DeepSeek, Ollama, LM Studio, Custom)
      if (!base) return { ok: false, detail: 'Chưa nhập Base URL', models: [] };
      const local = a.preset === 'ollama' || a.preset === 'lmstudio' || isLocalUrl(base);
      if (!local && !a.apiKey) return { ok: false, detail: 'Chưa nhập API Key', models: [] };
      const headers = a.apiKey ? { Authorization: 'Bearer ' + a.apiKey } : {};
      const r = await fetch(`${base}/models`, { headers, signal: sig });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (!verifyOnly) return { ok: false, detail: (j.error && j.error.message) || `Lỗi HTTP ${r.status}`, models: [] };
        return { ok: false, detail: (j.error && j.error.message) || `Lỗi HTTP ${r.status}`, models: [] };
      }
      const models = (j.data || j.models || []).map(m => m.id || m.name).filter(Boolean);
      return { ok: true, detail: models.length ? `Kết nối thành công (${models.length} model)` : 'Kết nối thành công', models };
    } catch (e) {
      const msg = e && e.name === 'TimeoutError' ? 'Hết thời gian chờ (8s)'
        : /ECONNREFUSED|fetch failed/i.test(String(e && e.message)) ? `Không kết nối được tới ${base}. Nếu dùng Ollama/LM Studio, hãy mở ứng dụng đó trước.`
        : (e && e.message) || 'Lỗi kết nối';
      return { ok: false, detail: msg, models: [] };
    }
  }

  /** quick: chỉ danh sách, chưa kiểm tra đăng nhập (để giao diện hiện ngay). CLI treo quá 8 giây thì thôi chờ. */
  async describe(quick) {
    await this.ensureReady();
    const st = a => (quick ? { loggedIn: false, pending: true, detail: 'Đang kiểm tra…' } : Promise.race([this.status(a), new Promise(r => setTimeout(r, 8000, { loggedIn: false, pending: true, detail: 'Chưa kiểm tra được, thử mở lại sau' }))]));
    return Promise.all(this.list().map(async a => {
      const P = PROVIDERS[a.provider] || {};
      return {
        id: a.id,
        provider: a.provider,
        mode: P.mode || 'cli',
        label: a.label,
        model: a.model || '',
        defaultModel: P.defaultModel || '',
        baseUrl: a.baseUrl || '',
        preset: a.preset || '',
        imageModel: a.imageModel || '',
        hasKey: !!a.apiKey,
        removable: !!a.added,
        keyUrl: P.keyUrl || '',
        install: P.install || '',
        status: await st(a),
      };
    }));
  }
  async logout(id) {
    await this.ensureReady();
    const a = this.need(id), P = PROVIDERS[a.provider], bin = P.bin && findBin(P.bin);
    if (!a.added) throw new Error('Tài khoản có sẵn của máy: hãy đăng xuất bằng Terminal nếu cần.');
    if (bin && P.mode === 'cli') {
      if (a.provider === 'gemini-cli') {
        try { fs.rmSync(path.join(a.home || HOME, '.gemini', 'oauth_creds.json'), { force: true }); } catch {}
      } else {
        await runCli(bin, a.provider === 'claude' ? ['auth', 'logout'] : ['logout'], this.env(a));
      }
    }
  }

  // ───── đăng nhập CLI ─────
  loginState(id) { const s = this.logins.get(id); return s ? { ...s.state } : null; }
  async login(id) {
    await this.ensureReady();
    const a = this.need(id), P = PROVIDERS[a.provider];
    if (P.mode !== 'cli') throw new Error('Tài khoản này dùng API Key hoặc Base URL, chỉ cần nhập khoá rồi bấm Lưu.');
    const cur = this.logins.get(id);
    if (cur && cur.state.running) return { ...cur.state };
    const st = await this.status(a);
    if (st.missing) throw new Error(`${st.detail}. Cài bằng lệnh: ${st.install}`);
    if (st.loggedIn) throw new Error('Tài khoản đang đăng nhập rồi. Đăng xuất trước nếu muốn đổi.');
    const again = this.logins.get(id); if (again && again.state.running) return { ...again.state };
    const env = this.env(a); env.BROWSER = 'true'; // không tự bật trình duyệt, giao diện hiện link
    const args = a.provider === 'claude' ? ['auth', 'login', '--claudeai']
      : a.provider === 'codex' ? ['login', '--device-auth']
      : ['-p', 'hi']; // gemini-cli phát link OAuth khi chạy lần đầu chưa đăng nhập
    const [cmd, argv, envv] = launch(findBin(P.bin), args, env);
    const child = spawn(cmd, argv, { env: envv, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const state = { running: true, needsCode: false };
    this.logins.set(id, { child, state });
    let out = '';
    const onData = d => {
      out = (out + String(d).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')).slice(-4000);
      const url = /(https:\/\/\S+)/.exec(out.slice(out.lastIndexOf('https://'))); if (url) state.url = url[1];
      if (a.provider === 'codex') { const c = /\b([A-Z0-9]{4}-[A-Z0-9]{4,5})\b/.exec(out); if (c) state.code = c[1]; }
      else if (/paste code|authorization code/i.test(out)) state.needsCode = true;
    };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.stdin.on('error', () => {});
    child.on('error', e => { state.running = false; state.error = e.message; });
    child.on('close', async code => { state.ok = code === 0 && (await this.status(a)).loggedIn; if (!state.ok && !state.error) state.error = 'Đăng nhập chưa thành công'; state.running = false; });
    const t = setTimeout(() => state.running && child.kill(), 15 * 60000); t.unref && t.unref();
    return { ...state };
  }
  loginCode(id, code) {
    const s = this.logins.get(id);
    if (!s || !s.state.running) throw new Error('Không có lượt đăng nhập nào đang chờ');
    s.child.stdin.write(String(code).trim() + '\n');
  }
  cancelLogin(id) { const s = this.logins.get(id); if (s && s.state.running) s.child.kill(); this.logins.delete(id); }
  killAll() { for (const id of [...this.logins.keys()]) this.cancelLogin(id); }
}
const pick = s => (s ? Object.fromEntries(['label', 'model', 'apiKey', 'baseUrl', 'preset', 'imageModel'].filter(k => s[k]).map(k => [k, s[k]])) : {});

module.exports = { Accounts, findBin, launch, PROVIDERS, PRESETS, isLocalUrl };
