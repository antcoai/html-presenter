// Ảnh thu nhỏ của slide, lưu sẵn trên đĩa. Khoá đổi khi nội dung slide (hoặc css/js chung) đổi.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');

const DIR = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'opendeck', 'thumbs');
const stamp = f => { try { const s = fs.statSync(f); return s.mtimeMs + ':' + s.size; } catch { return '-'; } };

/** Dấu vết phần dùng chung của bộ slide (css, js, cấu hình). Tính một lần cho cả bộ. */
function shared(root) {
  const out = [stamp(path.join(root, 'deck.json'))], dir = path.join(root, 'assets');
  try { for (const f of fs.readdirSync(dir).sort()) if (/\.(css|js|json)$/i.test(f)) out.push(f + stamp(path.join(dir, f))); } catch {}
  return out.join('|');
}
const key = (root, file, sh = shared(root)) => crypto.createHash('sha1').update(['v2', root, file, stamp(path.join(root, file)), sh].join('\n')).digest('hex');
const file = k => path.join(DIR, k + '.jpg');
const has = k => fs.existsSync(file(k));
function save(k, buf) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = file(k) + '.' + process.pid;
  fs.writeFileSync(tmp, buf); fs.renameSync(tmp, file(k));
}
/** Giữ lại tối đa n ảnh mới nhất. */
function prune(n = 800) {
  try {
    const all = fs.readdirSync(DIR).map(f => path.join(DIR, f)).map(f => [f, fs.statSync(f).mtimeMs]).sort((a, b) => b[1] - a[1]);
    for (const [f] of all.slice(n)) fs.rmSync(f, { force: true });
  } catch {}
}
module.exports = { DIR, shared, key, file, has, save, prune };
