// File người dùng đính kèm vào khung chat: lưu bản sao, rút chữ (PDF, Word, PowerPoint, Excel, văn bản).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const TXT = new Set(['.txt', '.md', '.csv', '.tsv', '.json', '.html', '.htm', '.srt', '.vtt', '.xml']);
const MAX = 40 * 1024 * 1024;

const ent = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
const byNum = (a, b) => (+(/(\d+)\.xml$/.exec(a) || [])[1] || 0) - (+(/(\d+)\.xml$/.exec(b) || [])[1] || 0);

async function officeText(file, ext, dir) {
  const tmp = path.join(dir, 'x');
  await require('extract-zip')(file, { dir: tmp });
  const rd = f => fs.readFileSync(path.join(tmp, f), 'utf8');
  const ls = d => { try { return fs.readdirSync(path.join(tmp, d)).filter(f => f.endsWith('.xml')).sort(byNum); } catch { return []; } };
  try {
    if (ext === '.docx') return ent(rd('word/document.xml').replace(/<w:tab\/>/g, '\t').replace(/<\/w:tc>/g, ' | ').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, ''));
    if (ext === '.pptx') return ls('ppt/slides').map((f, i) => `--- Trang ${i + 1} ---\n` + ent(rd('ppt/slides/' + f).replace(/<\/a:p>/g, '\n').replace(/<[^>]+>/g, '')).replace(/\n{2,}/g, '\n').trim()).join('\n\n');
    let shared = [];
    try { shared = [...rd('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => ent(m[1].replace(/<[^>]+>/g, ''))); } catch {}
    return ls('xl/worksheets').map((f, i) => `--- Bảng ${i + 1} ---\n` + [...rd('xl/worksheets/' + f).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map(r =>
      [...r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(c => {
        const v = (/<v>([\s\S]*?)<\/v>/.exec(c[2] || '') || [])[1];
        if (/t="s"/.test(c[1])) return shared[+v] || '';
        return v !== undefined ? ent(v) : ent((c[2] || '').replace(/<[^>]+>/g, ''));
      }).join(' | ')).join('\n')).join('\n\n');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
async function pdfText(buf) {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(buf)), { mergePages: false });
  return text.map((t, i) => `--- Trang ${i + 1} ---\n${t}`).join('\n\n');
}

class Attachments {
  constructor(dataDir) { this.dir = path.join(dataDir, 'dinh-kem'); }
  async add(name, buf) {
    if (buf.length > MAX) throw new Error('File lớn hơn 40 MB');
    name = path.basename(String(name || 'file')).slice(0, 120);
    const ext = path.extname(name).toLowerCase();
    const kind = IMG[ext] ? 'image' : 'doc';
    if (kind === 'doc' && !TXT.has(ext) && !['.pdf', '.docx', '.pptx', '.xlsx'].includes(ext)) throw new Error(`Chưa đọc được loại file ${ext || name}. Hỗ trợ: ảnh, PDF, Word, PowerPoint, Excel, văn bản.`);
    const id = crypto.randomBytes(5).toString('hex'), dir = path.join(this.dir, id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, 'file' + ext);
    fs.writeFileSync(file, buf);
    const meta = { id, name, kind, file: 'file' + ext };
    if (kind === 'doc') {
      let text;
      try { text = ext === '.pdf' ? await pdfText(buf) : TXT.has(ext) ? buf.toString('utf8') : await officeText(file, ext, dir); }
      catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw new Error(`Không đọc được ${name}: ${e.message}`); }
      fs.writeFileSync(path.join(dir, 'text.txt'), text);
      meta.chars = text.length;
    }
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
    return { id, name, kind, chars: meta.chars };
  }
  get(id) {
    if (!/^[0-9a-f]{10}$/.test(String(id))) throw new Error('Không có file đính kèm ' + id);
    const dir = path.join(this.dir, id);
    let m; try { m = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')); } catch { throw new Error('Không có file đính kèm ' + id); }
    return { ...m, path: path.join(dir, m.file), mime: IMG[path.extname(m.file)], text: () => fs.readFileSync(path.join(dir, 'text.txt'), 'utf8') };
  }
}
module.exports = { Attachments };
