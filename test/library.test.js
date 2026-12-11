'use strict';
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { Library, parse } = require('../src/ai/library');
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-')); return [new Library(path.join(d, 'data'), path.join(d, 'home')), d]; };

test('đọc SKILL.md: xuống dòng Windows, khối nhiều dòng, dấu nháy', () => {
  const r = parse('---\r\nname: "Tên: A"\r\ndescription: >-\r\n  dòng 1\r\n  dòng 2\r\n---\r\nNội dung');
  assert.deepEqual(r, { meta: { name: 'Tên: A', description: 'dòng 1 dòng 2' }, body: 'Nội dung' });
});
test('kỹ năng có sẵn: đủ tên, mô tả, nhóm', () => {
  const [l] = mk(), a = l.list(); assert.ok(a.length >= 20);
  for (const s of a) assert.ok(s.name && s.desc && s.group && s.on, s.id);
});
test('tự viết, tắt, sửa, xoá', () => {
  const [l] = mk(), id = l.save({ name: 'Báo cáo tuần', desc: 'khi báo cáo', guide: 'Luôn 6 slide' });
  assert.match(l.prompt(), /u-bao-cao-tuan: Báo cáo tuần/); assert.match(l.guide(id), /Luôn 6 slide/);
  l.toggle(id, false); assert.doesNotMatch(l.prompt(), /u-bao-cao-tuan/); assert.throws(() => l.guide(id), /đang tắt/);
  l.save({ id, name: 'Báo cáo tuần 2', desc: '', guide: 'x' }); assert.equal(l.read(id).name, 'Báo cáo tuần 2');
  l.remove(id); assert.throws(() => l.read(id)); assert.throws(() => l.remove('dan-y'), /tự thêm/);
});
test('skill trên máy: mặc định tắt, không đọc được ra ngoài thư mục', () => {
  const [l, d] = mk(), s = path.join(d, 'home/.claude/skills/abc');
  fs.mkdirSync(s, { recursive: true }); fs.writeFileSync(path.join(s, 'SKILL.md'), '---\nname: abc\ndescription: thử\n---\nlàm thế này'); fs.writeFileSync(path.join(s, 'ref.md'), 'tham khảo'); fs.writeFileSync(path.join(d, 'home/mat.txt'), 'bí mật');
  const m = l.list().find(x => x.src === 'machine'); assert.equal(m.on, false); assert.doesNotMatch(l.prompt(), /thử/);
  l.toggle(m.id, true); assert.match(l.guide(m.id), /ref\.md/); assert.equal(l.file(m.id, 'ref.md'), 'tham khảo');
  assert.throws(() => l.file(m.id, '../../../mat.txt'), /Không đọc được/);
  if (process.platform !== 'win32') { fs.symlinkSync(path.join(d, 'home/mat.txt'), path.join(s, 'x.md')); assert.throws(() => l.file(m.id, 'x.md')); }
});
test('nhập file .md', async () => { const [l] = mk(); assert.deepEqual(await l.import('cua-toi.md', Buffer.from('Viết ngắn')), ['cua-toi']); await assert.rejects(l.import('a.exe', Buffer.from('x')), /\.md hoặc \.zip/); });
