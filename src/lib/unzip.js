// Giải nén gói slide người dùng tải lên: không nhận liên kết tắt, giới hạn dung lượng và số file.
'use strict';
const fs = require('fs');
const path = require('path');
const { findRoot } = require('./deck');
const { slug } = require('../ai/prompt');

async function importZip(zip, name, dir, max = 1024 * 1024 * 1024) {
  const extract = require('extract-zip');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(dir, '.nap-'));
  let size = 0, n = 0;
  try {
    await extract(zip, { dir: tmp, onEntry: e => {
      if (((e.externalFileAttributes >> 16) & 0o170000) === 0o120000) throw new Error('Gói có liên kết tắt, không nhận.');
      size += e.uncompressedSize;
      if (size > max || ++n > 8000) throw new Error('Gói quá lớn khi giải nén.');
    } });
    const root = findRoot(tmp);
    if (!root) throw new Error('Không tìm thấy deck.json trong file .zip.');
    const base = slug(name.replace(/\.zip$/i, '')) || 'bo-slide';
    let out = path.join(dir, base), k = 1;
    while (fs.existsSync(out)) out = path.join(dir, `${base}-${++k}`);
    fs.renameSync(root, out);
    return out;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
module.exports = { importZip };
