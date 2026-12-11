// Tài khoản AI: mỗi tài khoản là một thư mục đăng nhập riêng của Claude CLI (CLAUDE_CONFIG_DIR)
// hoặc Codex CLI / ChatGPT (CODEX_HOME). Có thể dùng khoá API thay cho đăng nhập.
// Danh sách + khoá nằm ở <dataDir>/accounts.json (quyền 600); khoá không bao giờ gửi ra giao diện.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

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
  const forced = process.env[`HP_${name.toUpperCase()}_BIN`];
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
  claude: { label: 'Claude', bin: 'claude', install: 'npm install -g @anthropic-ai/claude-code' },
  codex: { label: 'ChatGPT', bin: 'codex', install: 'npm install -g @openai/codex' },
  gemini: { label: 'Gemini', keyOnly: true, keyUrl: 'https://aistudio.google.com/apikey' },
};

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
  }
  builtins() {
    const list = [{ id: 'claude', provider: 'claude', label: 'Claude (máy này)' }];
    // các thư mục Claude khác đã đăng nhập sẵn trên máy (~/.claude-2, ~/.claude-work…)
    try {
      for (const d of fs.readdirSync(HOME)) {
        if (!/^\.claude-[\w-]+$/.test(d)) continue;
        const home = path.join(HOME, d);
        if (fs.existsSync(path.join(home, '.credentials.json'))) list.push({ id: 'claude' + d.slice(7), provider: 'claude', label: `Claude (${d})`, home });
      }
    } catch {}
    list.push({ id: 'codex', provider: 'codex', label: 'ChatGPT (máy này)' }, { id: 'gemini', provider: 'gemini', label: 'Gemini' });
    return list;
  }
  list() {
    let saved = [];
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch {}
    const base = this.builtins().map(b => ({ ...b, ...pick(saved.find(s => s.id === b.id)), builtin: true }));
    return [...base, ...saved.filter(s => s.home && s.added && !base.some(b => b.id === s.id))];
  }
  get(id) { return this.list().find(a => a.id === id); }
  save(list) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.file, JSON.stringify(list.map(({ builtin, ...a }) => a), null, 2), { mode: 0o600 });
    fs.chmodSync(this.file, 0o600);
  }
  need(id) { const a = this.get(id); if (!a) throw new Error('Không có tài khoản này'); return a; }
  add(provider, label) {
    if (!PROVIDERS[provider]) throw new Error('Chưa hỗ trợ ' + provider);
    const id = provider + '-' + Math.random().toString(36).slice(2, 8);
    const home = path.join(this.dir, 'accounts', id);
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    const a = { id, provider, label: String(label || '').trim().slice(0, 60) || PROVIDERS[provider].label, home, added: true };
    this.save([...this.list(), a]);
    return id;
  }
  update(id, p) {
    const all = this.list(), a = all.find(x => x.id === id);
    if (!a) throw new Error('Không có tài khoản này');
    for (const k of ['label', 'model', 'apiKey']) if (k in (p || {})) { const v = String(p[k] || '').trim(); if (v) a[k] = v; else if (k !== 'label') delete a[k]; }
    this.save(all);
  }
  remove(id) {
    const a = this.need(id);
    if (!a.added) throw new Error('Không xoá được tài khoản có sẵn của máy');
    this.cancelLogin(id);
    this.save(this.list().filter(x => x.id !== id));
    if (a.home.startsWith(path.join(this.dir, 'accounts') + path.sep)) fs.rmSync(a.home, { recursive: true, force: true });
  }
  env(a) {
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^(CLAUDE|ANTHROPIC_|CODEX_|OPENAI_)/.test(k)) delete env[k];
    delete env.ELECTRON_RUN_AS_NODE;
    env.PATH = binDirs().join(path.delimiter);
    if (a.provider === 'claude') { if (a.home) env.CLAUDE_CONFIG_DIR = a.home; if (a.apiKey) env.ANTHROPIC_API_KEY = a.apiKey; }
    else { if (a.home) env.CODEX_HOME = a.home; if (a.apiKey) env.CODEX_API_KEY = a.apiKey; }
    return env;
  }
  async status(a) {
    const P = PROVIDERS[a.provider];
    if (P.keyOnly) return a.apiKey ? { loggedIn: true, detail: 'Khoá API' } : { loggedIn: false, detail: 'Chưa có khoá API' };
    const bin = findBin(P.bin);
    if (!bin) return { loggedIn: false, missing: true, detail: `Chưa cài ${P.label} CLI`, install: P.install };
    if (a.apiKey) return { loggedIn: true, detail: 'Khoá API' };
    if (a.provider === 'claude') {
      const { out } = await runCli(bin, ['auth', 'status'], this.env(a));
      try {
        const s = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
        if (!s.loggedIn) return { loggedIn: false, detail: 'Chưa đăng nhập' };
        return { loggedIn: true, detail: [s.subscriptionType ? 'Gói ' + s.subscriptionType : '', s.email].filter(Boolean).join(' · ') || 'Đã đăng nhập' };
      } catch { return { loggedIn: false, detail: 'Chưa đăng nhập' }; }
    }
    const { out } = await runCli(bin, ['login', 'status'], this.env(a));
    const ok = /^Logged in/im.test(out);
    return { loggedIn: ok, detail: ok ? (/API key/i.test(out) ? 'Khoá API' : 'Đã đăng nhập') : 'Chưa đăng nhập' };
  }
  /** quick: chỉ danh sách, chưa kiểm tra đăng nhập (để giao diện hiện ngay). CLI treo quá 8 giây thì thôi chờ. */
  async describe(quick) {
    const st = a => (quick ? { loggedIn: false, pending: true, detail: 'Đang kiểm tra…' } : Promise.race([this.status(a), new Promise(r => setTimeout(r, 8000, { loggedIn: false, pending: true, detail: 'Chưa kiểm tra được, thử mở lại sau' }))]));
    return Promise.all(this.list().map(async a => ({
      id: a.id, provider: a.provider, label: a.label, model: a.model || '', hasKey: !!a.apiKey, keyOnly: !!PROVIDERS[a.provider].keyOnly, keyUrl: PROVIDERS[a.provider].keyUrl, removable: !!a.added, status: await st(a),
    })));
  }
  async logout(id) {
    const a = this.need(id);
    if (PROVIDERS[a.provider].keyOnly) throw new Error('Tài khoản này dùng khoá API: bấm Bỏ khoá.');
    const bin = findBin(PROVIDERS[a.provider].bin);
    // đăng xuất tài khoản của máy sẽ làm mất đăng nhập Claude Code / Codex ngoài app
    if (!a.added) throw new Error('Tài khoản có sẵn của máy: hãy đăng xuất bằng Terminal nếu cần.');
    if (bin) await runCli(bin, a.provider === 'claude' ? ['auth', 'logout'] : ['logout'], this.env(a));
  }

  // ───── cài công cụ của nhà cung cấp (npm, vào thư mục người dùng, không cần quyền quản trị) ─────
  installState(provider) { const s = this.installs && this.installs.get(provider); return s ? { ...s } : null; }
  install(provider) {
    const P = PROVIDERS[provider];
    if (!P || !P.install) throw new Error('Không có gì để cài');
    if (findBin(P.bin)) throw new Error(`${P.label} đã cài rồi`);
    const cur = this.installState(provider); if (cur && cur.running) return cur;
    const npm = findBin('npm');
    if (!npm) throw new Error('Máy chưa có Node.js. Tải và cài ở nodejs.org, rồi bấm lại.');
    const args = [...P.install.split(' ').slice(1), '--no-fund', '--no-audit', ...(process.platform === 'win32' ? [] : ['--prefix', path.join(HOME, '.local')])];
    const env = { ...process.env, PATH: [path.dirname(npm), ...binDirs()].join(path.delimiter) };
    delete env.ELECTRON_RUN_AS_NODE;
    const state = { running: true };
    (this.installs || (this.installs = new Map())).set(provider, state);
    let out = '';
    const child = /\.cmd$/i.test(npm) ? spawn('cmd.exe', ['/d', '/c', 'npm', ...args], { env, windowsHide: true }) : spawn(npm, args, { env });
    this.installChild = child;
    for (const s of [child.stdout, child.stderr]) s.on('data', d => { out = (out + d).slice(-2000); });
    child.on('error', e => { state.running = false; state.error = e.message; });
    child.on('close', code => { state.running = false; state.ok = code === 0 && !!findBin(P.bin); if (!state.ok && !state.error) state.error = out.trim().split('\n').slice(-3).join('\n') || `Cài không xong (mã ${code})`; });
    return { ...state };
  }

  // ───── đăng nhập ─────
  loginState(id) { const s = this.logins.get(id); return s ? { ...s.state } : null; }
  async login(id) {
    const a = this.need(id), cur = this.logins.get(id);
    if (PROVIDERS[a.provider].keyOnly) throw new Error('Tài khoản này dùng khoá API.');
    if (cur && cur.state.running) return { ...cur.state };
    const st = await this.status(a);
    if (st.missing) throw new Error(`${st.detail}. Cài bằng lệnh: ${st.install}`);
    // lệnh login của CLI xoá thông tin cũ ngay khi bắt đầu → chỉ chạy khi chưa đăng nhập
    if (st.loggedIn) throw new Error('Tài khoản đang đăng nhập rồi. Đăng xuất trước nếu muốn đổi.');
    const again = this.logins.get(id); if (again && again.state.running) return { ...again.state };
    const env = this.env(a); env.BROWSER = 'true'; // không tự bật trình duyệt, giao diện hiện link
    const args = a.provider === 'claude' ? ['auth', 'login', '--claudeai'] : ['login', '--device-auth'];
    const [cmd, argv, envv] = launch(findBin(PROVIDERS[a.provider].bin), args, env);
    const child = spawn(cmd, argv, { env: envv, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const state = { running: true, needsCode: false };
    this.logins.set(id, { child, state });
    let out = '';
    const onData = d => {
      out = (out + String(d).replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')).slice(-4000);
      const url = /(https:\/\/\S+)/.exec(out.slice(out.lastIndexOf('https://'))); if (url) state.url = url[1];
      if (a.provider === 'codex') { const c = /\b([A-Z0-9]{4}-[A-Z0-9]{4,5})\b/.exec(out); if (c) state.code = c[1]; }
      else if (/paste code/i.test(out)) state.needsCode = true;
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
  killAll() { if (this.installChild) this.installChild.kill(); for (const id of [...this.logins.keys()]) this.cancelLogin(id); }
}
const pick = s => (s ? Object.fromEntries(['label', 'model', 'apiKey'].filter(k => s[k]).map(k => [k, s[k]])) : {});

module.exports = { Accounts, findBin, launch, PROVIDERS };
