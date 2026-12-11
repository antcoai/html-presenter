// Ghi file .zip (đủ dùng cho .pptx), không cần thư viện ngoài.
'use strict';
const zlib = require('zlib');
/** files: [tên, Buffer|chuỗi, không nén?][] → Buffer */
function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, body, store] of files) {
    const n = Buffer.from(name), raw = Buffer.isBuffer(body) ? body : Buffer.from(body), data = store ? raw : zlib.deflateRawSync(raw);
    const h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(store ? 0 : 8, 4); h.writeUInt16LE(0, 6); h.writeUInt16LE(0x21, 8);
    h.writeUInt32LE(zlib.crc32(raw), 10); h.writeUInt32LE(data.length, 14); h.writeUInt32LE(raw.length, 18); h.writeUInt16LE(n.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), h, n, data);
    const t = Buffer.alloc(14); t.writeUInt32LE(at, 10);
    dir.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, t, n);
    at += 30 + n.length + data.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22);
  e.write('PK\x05\x06', 'latin1'); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}
module.exports = { zip };
