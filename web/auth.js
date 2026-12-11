// Tài khoản của bản web: mật khẩu băm scrypt, phiên đăng nhập bằng cookie HttpOnly. Lưu trong <dataDir>, chỉ chủ máy đọc được.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

const DAYS = 30, COOKIE = 'hp_sid';
const OPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const pub = u => ({ id: u.id, username: u.username, name: u.name, admin: !!u.admin });
class AuthError extends Error { constructor(m, code = 400) { super(m); this.status = code; } }

class Auth {
  constructor(dir, now = Date.now) {
    this.now = now;
    this.usersFile = path.join(dir, 'users.json'); this.sessFile = path.join(dir, 'sessions.json');
    this.data = { signup: false, users: [], ...read(this.usersFile) };
    this.sessions = read(this.sessFile) || {};
    this.fails = new Map();
  }
  saveUsers() { write(this.usersFile, this.data); }
  saveSessions() { write(this.sessFile, this.sessions); }
  get empty() { return !this.data.users.length; }
  get signup() { return !!this.data.signup; }
  list() { return this.data.users.map(pub); }
  byId(id) { const u = this.data.users.find(x => x.id === id); if (!u) throw new AuthError('Không có tài khoản này', 404); return u; }

  async hash(pw, salt) { return (await scrypt(String(pw), salt, 64, OPT)).toString('hex'); }
  checkPw(pw) { if (typeof pw !== 'string' || pw.length < 8 || pw.length > 200) throw new AuthError('Mật khẩu cần ít nhất 8 ký tự'); }
  async add({ username, name, password }, { admin = false, first = false } = {}) {
    username = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) throw new AuthError('Tên đăng nhập dài 3–32 ký tự: chữ không dấu, số, dấu chấm, gạch');
    this.checkPw(password);
    const salt = crypto.randomBytes(16).toString('hex'), hash = await this.hash(password, salt);
    // kiểm lại sau khi băm: hai yêu cầu cùng lúc không tạo trùng
    if (first && !this.empty) throw new AuthError('Đã có tài khoản quản trị', 403);
    if (this.data.users.some(u => u.username === username)) throw new AuthError('Tên đăng nhập đã có người dùng');
    const u = { id: crypto.randomBytes(8).toString('hex'), username, name: String(name || '').trim().slice(0, 60) || username, salt, hash, admin, createdAt: this.now() };
    this.data.users.push(u); this.saveUsers();
    return pub(u);
  }
  /** first: người đầu tiên thành quản trị viên */
  async setup(p) { if (!this.empty) throw new AuthError('Đã có tài khoản quản trị', 403); return this.add(p, { admin: true, first: true }); }
  async register(p) { if (this.empty || !this.signup) throw new AuthError('Máy chủ này không mở đăng ký. Hãy nhờ quản trị viên tạo tài khoản.', 403); return this.add(p); }

  async login(username, password, ip = '') {
    username = String(username || '').trim().toLowerCase();
    const keys = ['i:' + ip, 'u:' + username + '|' + ip], now = this.now();
    for (const [k, f] of this.fails) if (now - f.at > 15 * 60e3) this.fails.delete(k);
    for (const [i, k] of keys.entries()) if ((this.fails.get(k) || { n: 0 }).n >= (i ? 8 : 40)) throw new AuthError('Sai quá nhiều lần. Chờ 15 phút rồi thử lại.', 429);
    for (const k of keys) { const f = this.fails.get(k) || { n: 0 }; this.fails.set(k, { n: f.n + 1, at: now }); } // tính trước, thành công thì xoá
    const u = this.data.users.find(x => x.username === username);
    const h = await this.hash(String(password || '').slice(0, 200), u ? u.salt : '0'.repeat(32)); // luôn băm để không lộ tên nào có thật
    if (!u || !crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(u.hash, 'hex'))) throw new AuthError('Sai tên đăng nhập hoặc mật khẩu', 401);
    for (const k of keys) this.fails.delete(k);
    return pub(u);
  }
  open(userId) {
    const t = crypto.randomBytes(32).toString('base64url');
    for (const [k, s] of Object.entries(this.sessions)) if (s.exp < this.now()) delete this.sessions[k];
    this.sessions[sha(t)] = { user: userId, exp: this.now() + DAYS * 86400e3 };
    this.saveSessions();
    return t;
  }
  who(token) {
    const s = token && this.sessions[sha(token)];
    if (!s || s.exp < this.now()) return null;
    const u = this.data.users.find(x => x.id === s.user);
    return u ? pub(u) : null;
  }
  close(token) { if (token) { delete this.sessions[sha(token)]; this.saveSessions(); } }
  closeAll(userId, except) { for (const [k, s] of Object.entries(this.sessions)) if (s.user === userId && k !== (except && sha(except))) delete this.sessions[k]; this.saveSessions(); }

  async setPassword(id, pw, keepToken) {
    this.checkPw(pw);
    const u = this.byId(id), salt = crypto.randomBytes(16).toString('hex');
    Object.assign(u, { hash: await this.hash(pw, salt), salt }); this.saveUsers(); this.closeAll(id, keepToken);
  }
  remove(id) {
    const u = this.byId(id);
    if (u.admin && this.data.users.filter(x => x.admin).length < 2) throw new AuthError('Phải còn ít nhất một quản trị viên');
    this.data.users = this.data.users.filter(x => x.id !== id); this.saveUsers(); this.closeAll(id);
  }
  setSignup(on) { this.data.signup = !!on; this.saveUsers(); }
}
function read(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`Không đọc được ${f}: ${e.message}`); } }
function write(f, v) { fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 2), { mode: 0o600 }); fs.renameSync(f + '.tmp', f); }
const cookieOf = req => { const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie || ''); return m ? m[1] : null; };
const setCookie = (token, secure) => `${COOKIE}=${token || ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? DAYS * 86400 : 0}${secure ? '; Secure' : ''}`;

module.exports = { Auth, AuthError, cookieOf, setCookie };
