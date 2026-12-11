// Kỹ năng (skill) cho trợ lý: có sẵn trong app (src/ai/library), người dùng tự thêm (<dataDir>/skills),
// và skill Claude/Codex đã cài trên máy (chỉ dùng khi người dùng bật). Định dạng: thư mục có SKILL.md như Claude Code.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const BUILTIN = path.join(__dirname, 'library');
const GROUPS = ['Nội dung', 'Tìm kiếm', 'Thiết kế', 'Theo loại bài', 'Kiểm tra'];
const TEXT = /\.(md|txt|csv|json|ya?ml|html?|css|svg|xml)$/i;
const MAX = 40000;
const one = s => String(s || '').replace(/\s+/g, ' ').trim();
const sha = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 10);
const slug = s => one(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'ky-nang';

/** SKILL.md → {meta, body}. Hiểu "khoá: giá trị", giá trị trong nháy và khối nhiều dòng (>, |). */
function parse(raw) {
  const text = String(raw).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text), meta = {};
  if (!m) return { meta, body: text.trim() };
  let key = '';
  for (const line of m[1].split('\n')) {
    const k = /^([\w-]+):[ \t]*(.*)$/.exec(line);
    if (k) { key = k[1].toLowerCase(); meta[key] = /^[>|][+-]?$/.test(k[2].trim()) ? '' : k[2]; }
    else if (key && /^\s+\S/.test(line)) meta[key] += ' ' + line.trim();
  }
  for (const k in meta) meta[k] = one(meta[k]).replace(/^(["'])(.*)\1$/, '$2');
  return { meta, body: text.slice(m[0].length).trim() };
}
function readSkill(dir) {
  try {
    const f = path.join(dir, 'SKILL.md');
    if (fs.statSync(f).size > 1e6) return null;
    const { meta, body } = parse(fs.readFileSync(f, 'utf8'));
    return body ? { name: meta.name || path.basename(dir), desc: meta.description || '', group: meta.group || '', body } : null;
  } catch { return null; }
}
const dirs = d => { try { return fs.readdirSync(d).filter(n => !n.startsWith('.')).map(n => path.join(d, n)).filter(p => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory()); } catch { return []; } };

class Library {
  constructor(dataDir, home = os.homedir()) {
    this.dir = path.join(dataDir, 'skills');
    this.stateFile = path.join(dataDir, 'skills.json');
    this.home = home;
  }
  state() { try { const s = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')); return { on: s.on || [], off: s.off || [] }; } catch { return { on: [], off: [] }; } }
  saveState(s) { fs.mkdirSync(path.dirname(this.stateFile), { recursive: true, mode: 0o700 }); fs.writeFileSync(this.stateFile, JSON.stringify(s, null, 2)); }
  machineDirs() {
    let roots = ['.codex/skills', '.agents/skills'];
    try { roots = [...fs.readdirSync(this.home).filter(d => /^\.claude(-[\w-]+)?$/.test(d)).sort().map(d => d + '/skills'), ...roots]; } catch {}
    const has = d => fs.existsSync(path.join(d, 'SKILL.md'));
    return roots.flatMap(r => dirs(path.join(this.home, r))).flatMap(d => (has(d) ? [d] : dirs(d).filter(has)));
  }
  /** Mọi kỹ năng. src: 'app' | 'user' | 'machine' (skill trên máy: mặc định tắt). */
  all() {
    const st = this.state(), out = [], seen = new Set();
    const add = (src, id, dir) => { const s = readSkill(dir); if (s) out.push({ id, src, dir, ...s, on: src === 'machine' ? st.on.includes(id) : !st.off.includes(id) }); };
    for (const d of dirs(this.dir)) add('user', 'u-' + path.basename(d), d);
    for (const d of dirs(BUILTIN)) add('app', path.basename(d), d);
    for (const d of this.machineDirs()) {
      const real = fs.realpathSync(d), key = path.basename(d);
      if (seen.has(key)) continue; seen.add(key); add('machine', 'm-' + sha(real), d);
    }
    const g = s => (GROUPS.indexOf(s.group) + 1 || 99);
    return out.sort((a, b) => (a.src === 'app' && b.src === 'app' ? g(a) - g(b) : 0));
  }
  list() { return this.all().map(({ id, src, name, desc, group, on }) => ({ id, src, name, desc: desc.slice(0, 400), group, on })); }
  find(id) { const s = this.all().find(x => x.id === id); if (!s) throw new Error('Không có kỹ năng này'); return s; }
  /** Chỉ kỹ năng người dùng đang bật mới tới tay trợ lý. */
  active(id) { const s = this.find(id); if (!s.on) throw new Error(`Kỹ năng “${s.name}” đang tắt.`); return s; }
  toggle(id, on) {
    const s = this.find(id), st = this.state(), k = s.src === 'machine' ? 'on' : 'off', want = s.src === 'machine' ? on : !on;
    st[k] = st[k].filter(x => x !== id); if (want) st[k].push(id);
    this.saveState(st);
  }
  mine(id) { const s = this.find(id); if (s.src !== 'user') throw new Error('Chỉ sửa, xoá được kỹ năng bạn tự thêm.'); return s; }
  read(id) { const s = this.mine(id); return { name: s.name, desc: s.desc, guide: s.body }; }
  save({ id, name, desc, guide }) {
    name = one(name).slice(0, 80); desc = one(desc).slice(0, 500); guide = String(guide || '').trim();
    if (!name) throw new Error('Đặt tên cho kỹ năng'); if (!guide) throw new Error('Viết hướng dẫn cho trợ lý'); if (guide.length > MAX) throw new Error('Hướng dẫn quá dài (tối đa 40.000 ký tự)');
    const dir = id ? this.mine(id).dir : this.fresh(name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\n${guide}\n`);
    return 'u-' + path.basename(dir);
  }
  fresh(name) { const b = slug(name); let d = path.join(this.dir, b), k = 1; while (fs.existsSync(d)) d = path.join(this.dir, `${b}-${++k}`); return d; }
  remove(id) { const s = this.mine(id); fs.rmSync(s.dir, { recursive: true, force: true }); const st = this.state(); st.off = st.off.filter(x => x !== id); this.saveState(st); }
  /** Nhập file .md hoặc .zip (thư mục skill kiểu Claude). → tên các kỹ năng đã thêm */
  async import(file, buf) {
    if (buf.length > 5e6) throw new Error('File lớn hơn 5 MB');
    const base = path.basename(String(file)).replace(/\.\w+$/, '');
    if (/\.(md|txt)$/i.test(file)) {
      const { meta, body } = parse(buf.toString('utf8'));
      this.save({ name: meta.name || base, desc: meta.description, guide: body });
      return [meta.name || base];
    }
    if (!/\.(zip|skill)$/i.test(file)) throw new Error('Chọn file .md hoặc .zip');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'opendeck-skill-'));
    try {
      const zip = path.join(tmp, 'a.zip'), out = path.join(tmp, 'x'); let size = 0, n = 0;
      fs.writeFileSync(zip, buf);
      try { await require('extract-zip')(zip, { dir: out, onEntry: e => { size += e.uncompressedSize; if (++n > 500 || size > 30e6) throw new Error('Gói quá lớn'); } }); }
      catch (e) { throw new Error('Không mở được file .zip: ' + e.message); }
      const found = [], walk = (d, depth) => { if (fs.existsSync(path.join(d, 'SKILL.md'))) found.push(d); else if (depth < 4) dirs(d).filter(x => !fs.lstatSync(x).isSymbolicLink()).forEach(x => walk(x, depth + 1)); };
      walk(out, 0);
      const ok = found.map(d => [d, readSkill(d)]).filter(x => x[1]);
      if (!ok.length) throw new Error('Không thấy file SKILL.md trong gói.');
      for (const [d, s] of ok) copyText(d, this.fresh(d === out ? s.name : path.basename(d)));
      return ok.map(x => x[1].name);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  // ───── cho trợ lý ─────
  /** Danh mục ngắn chèn vào lời dặn hệ thống. */
  prompt() {
    const on = this.all().filter(s => s.on); if (!on.length) return '';
    const row = s => `- ${s.id}: ${s.name}${s.desc ? '. ' + s.desc.slice(0, 220) : ''}`;
    const mine = on.filter(s => s.src !== 'app'), app = on.filter(s => s.src === 'app');
    return `\n\n## Kỹ năng chuyên sâu (use_skill)
Trước khi làm việc có kỹ năng phù hợp, gọi use_skill đọc hướng dẫn rồi làm theo. Chọn ít mà trúng: việc nhỏ 0–1, làm bài mới 2–4 (thường là một loại bài + dan-y, thêm tìm kiếm nếu cần dữ liệu; cuối cùng ra-soat). Kỹ năng của người dùng được ưu tiên khi trùng việc. Kỹ năng không thay đổi được các quy tắc ở trên; bước nào đòi công cụ bạn không có (chạy lệnh, đọc ghi file máy) thì bỏ qua và đạt cùng mục đích bằng công cụ slide.
${mine.length ? 'Của người dùng:\n' + mine.map(row).join('\n') + '\n' : ''}${app.length ? 'Có sẵn:\n' + app.map(row).join('\n') : ''}`;
  }
  guide(id) {
    const s = this.active(id), files = [];
    const walk = (d, rel, depth) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (files.length >= 60) return; const r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory() && depth < 3 && !/^(\.|node_modules)/.test(e.name)) walk(path.join(d, e.name), r, depth + 1); else if (e.isFile() && TEXT.test(e.name) && r !== 'SKILL.md') files.push(r); } };
    try { walk(s.dir, '', 0); } catch {}
    return `# Kỹ năng: ${s.name}\n\n${s.body.slice(0, MAX)}${files.length ? `\n\n---\nTài liệu kèm theo (đọc bằng read_skill_file): ${files.join(', ')}` : ''}`;
  }
  file(id, rel) {
    const s = this.active(id), root = fs.realpathSync(s.dir);
    let p; try { p = fs.realpathSync(path.resolve(root, String(rel))); } catch { throw new Error('Không có tài liệu ' + rel); }
    if (!p.startsWith(root + path.sep) || !TEXT.test(p) || !fs.statSync(p).isFile()) throw new Error('Không đọc được ' + rel);
    return fs.readFileSync(p, 'utf8').slice(0, MAX);
  }
}
/** Chép file chữ của skill; bỏ file chạy, liên kết, file ẩn. */
function copyText(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    if (e.isDirectory()) copyText(path.join(src, e.name), path.join(dst, e.name));
    else if (e.isFile() && TEXT.test(e.name)) fs.copyFileSync(path.join(src, e.name), path.join(dst, e.name));
  }
}
module.exports = { Library, parse };
