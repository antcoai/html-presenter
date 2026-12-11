// Ảnh bìa của các bài mở gần đây trên trang chủ.
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { loadDeck } = require('./deck');

const recentId = p => crypto.createHash('sha1').update(String(p)).digest('hex').slice(0, 16);
/** Thư mục của bài gần đây có mã id; null nếu không có, đã bị xoá hoặc là file .zip. */
function coverRoot(recent, id) {
  const r = (recent || []).find(x => recentId(x.path) === id);
  try { return r && fs.statSync(r.path).isDirectory() ? r.path : null; } catch { return null; }
}
/** Trang chuyển tới slide đầu tiên của bài. */
function coverPage(root) {
  try { return `<!doctype html><script>location.replace(${JSON.stringify(encodeURI(loadDeck(root).slides[0].file) + "?final").replace(/</g, '\\u003c')})</script>`; } catch { return '<!doctype html>'; }
}
module.exports = { recentId, coverRoot, coverPage };
