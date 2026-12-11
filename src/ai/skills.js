// Bộ phong cách (skill) làm slide. Mỗi thư mục trong skills/: SKILL.md (tên + hướng dẫn thiết kế cho AI),
// theme.css (biến + diện mạo), fonts/ (phông có đủ dấu tiếng Việt). _chung/: bố cục, chuyển động, slide mẫu.
'use strict';
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, 'skills');
const BASE = path.join(__dirname, 'chuan', 'template', 'assets', 'deck.css');
const DEFAULT = 'hien-dai';
const read = (...p) => fs.readFileSync(path.join(DIR, ...p), 'utf8').replace(/\r\n/g, '\n');

function get(id) {
  if (!/^[a-z][a-z0-9-]*$/.test(String(id)) || !fs.existsSync(path.join(DIR, id, 'SKILL.md'))) throw new Error(`Không có phong cách "${id}". Các phong cách: ${list().map(s => s.id).join(', ')}`);
  const [, fm, guide] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(read(id, 'SKILL.md'));
  const m = Object.fromEntries(fm.split('\n').map(l => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
  return { id, label: m.label, desc: m.desc, use: m.use, transition: m.transition, guide: guide.trim() };
}
const ORDER = ['hien-dai', 'sang-trong', 'cong-nghe', 'tao-bao', 'tap-chi', 'than-thien'];
function list() {
  const ids = fs.readdirSync(DIR).filter(d => !d.startsWith('_') && fs.existsSync(path.join(DIR, d, 'SKILL.md')));
  return ids.sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99)).map(get);
}

/** deck.css hoàn chỉnh của một phong cách: nền + bố cục + chuyển động + diện mạo, biến gộp vào một :root. */
function css(id) {
  const theme = read(id, 'theme.css'), root = /^:root\{([\s\S]*?)\}\n/.exec(theme);
  const vars = new Map([...root[1].matchAll(/(--[\w-]+):([^;]+);/g)].map(m => [m[1], m[2].trim()]));
  let base = fs.readFileSync(BASE, 'utf8')
    .replace(/color:var\(--navy\)/g, (m, i, s) => (/[-\w]/.test(s[i - 1]) ? m : 'color:var(--head)'))
    .replace('.stage.dark{background:var(--navy)', '.stage.dark{background:var(--dark)')
    .replace('.card{background:#fff', '.card{background:var(--card)');
  base = base.replace(/:root\{([\s\S]*?)\n\}/, (_, body) => {
    for (const [k, v] of vars) {
      const re = new RegExp(`(${k}\\s*:)[^;]+`);
      if (re.test(body)) body = body.replace(re, (m, a) => a + v); else body += `\n  ${k}:${v};`;
    }
    return `:root{${body}\n}`;
  });
  return base + read('_chung', 'layouts.css') + read('_chung', 'motion.css') + `\n/* ===== Phong cách: ${get(id).label} ===== */\n` + theme.slice(root[0].length);
}
/** Các file của phong cách trong thư mục assets/ của bộ slide. */
function files(id) {
  const out = [['style.json', JSON.stringify({ id }) + '\n'], ['deck.css', css(id)]];
  for (const f of fs.readdirSync(path.join(DIR, id, 'fonts'))) out.push(['fonts/' + f, fs.readFileSync(path.join(DIR, id, 'fonts', f))]);
  return out;
}
/** Phong cách của một bộ slide (null nếu bộ không dùng hệ phong cách). */
function of(root) {
  try { return get(JSON.parse(fs.readFileSync(path.join(root, 'assets', 'style.json'), 'utf8')).id); } catch { return null; }
}
const slides = () => fs.readdirSync(path.join(DIR, '_chung', 'slides')).filter(f => f.endsWith('.html')).map(f => [f.replace('.html', ''), read('_chung', 'slides', f)]);

module.exports = { list, get, css, files, of, slides, DEFAULT, DIR };
