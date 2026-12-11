// Phiên chỉnh sửa một bộ slide: áp thao tác lên file, hoàn tác/làm lại, sao lưu,
// quản lý danh sách slide (config.js hoặc deck.json), ảnh tải lên, thư viện component.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const { annotate, applyOp, outerOf, index, mergeStyle, hash, srcInfo } = require('./htmledit');
const { safeResolve } = require('./deck');
const BUILTIN = require('./components');

const EDIT_HEAD = `<style data-hpedit>
[data-a],[data-a] *,.bar-fill,.draw,.fill,.arc{transition:none!important}
[data-step]{opacity:1!important;transform:none!important}
.stage::before,.stage::after,.stage .pic img,.kb,.bob,.spin-slow,.pulse,.blob{animation-play-state:paused!important}
[contenteditable=true]{outline:none;cursor:text;caret-color:#d35230}
aside.notes{display:none!important}
</style>`;

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

class DeckEditor {
  /**
   * @param {object} o
   * @param {() => object} o.deck        bộ slide đang mở (loadDeck)
   * @param {() => void}   o.reload      đọc lại bộ slide sau khi đổi danh sách
   * @param {string}       o.componentsFile  file JSON lưu component của người dùng
   */
  constructor(o) {
    this.o = o;
    this.hist = new Map();       // file → {undo:[], redo:[]}
    this.backedUp = new Set();
    this.session = stamp();
  }
  get deck() { const d = this.o.deck(); if (!d) throw new Error('Chưa mở bộ slide'); return d; }
  abs(rel) {
    const p = safeResolve(this.deck.root, rel);
    if (!p) throw new Error('Đường dẫn nằm ngoài bộ slide: ' + rel);
    return p;
  }
  slideAbs(rel) {
    if (!this.deck.slides.some(s => s.file === rel)) throw new Error('Không phải slide của bộ này: ' + rel);
    return this.abs(rel);
  }

  // ───── đọc / ghi file ─────
  backup(abs) {
    if (this.backedUp.has(abs) || !fs.existsSync(abs)) return;
    const dst = path.join(this.deck.root, '.hp-backup', this.session, path.relative(this.deck.root, abs));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(abs, dst);
    this.backedUp.add(abs);
  }
  /** onTouch: trợ lý AI gắn vào trong lúc ghi, để biết file nào đổi (hoàn tác cả lượt). */
  touch(abs) { if (this.onTouch) this.onTouch(abs); }
  write(abs, text) { this.touch(abs); this.backup(abs); fs.writeFileSync(abs, text); }

  /** HTML slide cho trình sửa (có data-hp). */
  annotated(rel) { return annotate(fs.readFileSync(this.abs(rel), 'utf8'), EDIT_HEAD); }

  /**
   * Áp thao tác. v = mã phiên bản file lúc trình sửa tải slide (#hp-src.v): nếu file đã bị
   * đổi ở nơi khác (tab/cửa sổ khác, trình soạn thảo ngoài) thì từ chối, tránh sửa nhầm phần tử.
   */
  ops(rel, ops, v) {
    const abs = this.slideAbs(rel);
    const before = fs.readFileSync(abs, 'utf8');
    if (v && v !== hash(before)) { const e = new Error('Slide vừa được sửa ở nơi khác — đã tải lại bản mới nhất.'); e.code = 'STALE'; throw e; }
    let html = before, selectId = null;
    for (const op of ops) ({ html, selectId } = applyOp(html, op));
    if (html === before) return { selectId, changed: false, v: hash(html) };
    this.write(abs, html);
    const h = this.h(rel); h.undo.push(before); h.redo.length = 0; h.last = hash(html);
    if (h.undo.length > 200) h.undo.shift();
    const structural = ops.some(o => ['remove', 'duplicate', 'insert'].includes(o.op));
    // thông tin nguồn mới của các phần tử vừa sửa (class/style gốc, mã chữ)
    const src = {};
    if (!structural) { const { list } = index(html); for (const o of ops) if (list[o.id]) src[o.id] = srcInfo(list[o.id]); }
    return { selectId, changed: true, structural, v: hash(html), src };
  }
  h(rel) { if (!this.hist.has(rel)) this.hist.set(rel, { undo: [], redo: [] }); return this.hist.get(rel); }
  undo(rel) { return this.step(rel, 'undo', 'redo'); }
  redo(rel) { return this.step(rel, 'redo', 'undo'); }
  step(rel, from, to) {
    const h = this.h(rel), abs = this.slideAbs(rel);
    if (!h[from].length) return { changed: false };
    const cur = fs.readFileSync(abs, 'utf8');
    if (h.last && h.last !== hash(cur)) {
      // file đã bị sửa ngoài trình sửa: hoàn tác sẽ đè mất thay đổi đó → bỏ lịch sử
      h.undo.length = 0; h.redo.length = 0; h.last = null;
      throw new Error('Slide đã được sửa ở nơi khác nên không hoàn tác tiếp được (lịch sử đã xoá).');
    }
    h[to].push(cur);
    const next = h[from].pop();
    this.write(abs, next); h.last = hash(next);
    return { changed: true, structural: true };
  }
  canUndo(rel) { const h = this.h(rel); return { undo: h.undo.length, redo: h.redo.length }; }
  source(rel, id) { return outerOf(fs.readFileSync(this.slideAbs(rel), 'utf8'), id); }

  // ───── ảnh ─────
  upload(rel, name, buf) {
    const dir = this.abs('assets/img');
    fs.mkdirSync(dir, { recursive: true });
    const ext = (path.extname(name) || '.png').toLowerCase().replace(/[^.a-z0-9]/g, '');
    const base = path.basename(name, path.extname(name)).normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'anh';
    let f = base + ext, n = 1;
    while (fs.existsSync(path.join(dir, f))) f = `${base}-${++n}${ext}`;
    this.touch(path.join(dir, f));
    fs.writeFileSync(path.join(dir, f), buf);
    const slideDir = path.dirname(this.slideAbs(rel));
    return path.relative(slideDir, path.join(dir, f)).split(path.sep).join('/');
  }

  // ───── danh sách slide ─────
  readList() {
    const root = this.deck.root;
    if (this.deck.source === 'deck.json') {
      const j = JSON.parse(fs.readFileSync(path.join(root, 'deck.json'), 'utf8'));
      return { kind: 'json', j, items: j.slides.map(s => (typeof s === 'string' ? { file: s } : { ...s })), prefix: '' };
    }
    const file = path.join(root, 'assets', 'config.js');
    const code = fs.readFileSync(file, 'utf8');
    const box = { window: {} }; vm.runInNewContext(code, box, { timeout: 500 });
    return { kind: 'config', code, file, items: box.window.SLIDES.map(s => ({ ...s })), prefix: 'slides/' };
  }
  writeList(L) {
    const root = this.deck.root;
    if (L.kind === 'json') {
      L.j.slides = L.items;
      this.write(path.join(root, 'deck.json'), JSON.stringify(L.j, null, 2) + '\n');
      return;
    }
    const lit = v => JSON.stringify(v);
    const key = k => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : lit(k));
    const body = L.items.map(s => '  { ' + Object.entries(s).filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${key(k)}: ${lit(v)}`).join(', ') + ' }').join(',\n');
    const re = /window\.SLIDES\s*=\s*\[[\s\S]*?\n\s*\];?/;
    if (!re.test(L.code)) throw new Error('Không tìm thấy khối window.SLIDES = [...] trong assets/config.js');
    this.write(L.file, L.code.replace(re, () => `window.SLIDES = [\n${body}\n];`));
  }
  /** action: meta {i, title, notes, transition} | move {from, to} | delete {i} | duplicate {i} | add {after} */
  slides(action, a) {
    const L = this.readList();
    const items = L.items;
    const full = it => L.prefix + it.file;
    let select = null;
    switch (action) {
      case 'meta': {
        const it = items[a.i]; if (!it) throw new Error('Không có slide ' + a.i);
        for (const k of ['title', 'notes', 'transition', 'transitionDuration']) if (k in a) { if (a[k] === null || a[k] === '') delete it[k]; else it[k] = a[k]; }
        select = a.i; break;
      }
      case 'move': {
        const [it] = items.splice(a.from, 1); items.splice(a.to, 0, it); select = a.to; break;
      }
      case 'delete': {
        if (items.length <= 1) throw new Error('Bộ slide phải còn ít nhất 1 slide');
        const [it] = items.splice(a.i, 1);
        const abs = this.abs(full(it));
        const trash = path.join(this.deck.root, '.hp-backup', this.session, 'da-xoa', path.basename(abs));
        fs.mkdirSync(path.dirname(trash), { recursive: true });
        this.touch(abs);
        if (fs.existsSync(abs)) fs.renameSync(abs, trash);
        select = Math.min(a.i, items.length - 1); break;
      }
      case 'duplicate':
      case 'add': {
        const i = action === 'add' ? a.after : a.i;
        const src = items[i];
        const srcAbs = this.abs(full(src));
        const dir = path.dirname(srcAbs);
        const n = String(i + 2).padStart(2, '0');
        const stem = action === 'add' ? 'slide-moi' : path.basename(srcAbs, '.html').replace(/^\d+-/, '') + '-ban-sao';
        let f = `${n}-${stem}.html`, k = 1;
        while (fs.existsSync(path.join(dir, f))) f = `${n}-${stem}-${++k}.html`;
        let html = fs.readFileSync(srcAbs, 'utf8');
        if (action === 'add') html = blankFrom(html);
        this.touch(path.join(dir, f));
        fs.writeFileSync(path.join(dir, f), html);
        const rel = path.relative(this.deck.root, path.join(dir, f)).split(path.sep).join('/');
        const it = { file: L.prefix ? rel.slice(L.prefix.length) : rel, title: action === 'add' ? 'Slide mới' : (src.title || '') + ' (bản sao)' };
        if (action === 'duplicate' && src.notes) it.notes = src.notes;
        items.splice(i + 1, 0, it); select = i + 1; break;
      }
      default: throw new Error('Không hỗ trợ: ' + action);
    }
    this.writeList(L);
    this.o.reload();
    return { select };
  }

  /** Thêm nhiều slide một lần tại vị trí pos: [{rel, html, title, notes, transition}] */
  addSlides(pos, list) {
    const L = this.readList();
    for (const s of list) this.write(this.abs(s.rel), s.html);
    L.items.splice(pos, 0, ...list.map(s => ({
      file: L.prefix && s.rel.startsWith(L.prefix) ? s.rel.slice(L.prefix.length) : s.rel, title: s.title,
      ...(s.notes ? { notes: s.notes } : {}), ...(s.transition && s.transition !== 'fade' ? { transition: s.transition } : {}),
    })));
    this.writeList(L);
    this.o.reload();
  }

  /** Nén toàn bộ thư mục bộ slide (trừ bản sao lưu) thành .zip */
  exportZip(dest) {
    const root = path.resolve(this.deck.root);
    const absDest = path.resolve(dest);
    const files = [];
    const walk = (dir, prefix) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === '.DS_Store') continue;
        const rel = prefix ? `${prefix}/${e.name}` : e.name;
        if (rel === '.hp-backup') continue;
        const full = path.join(dir, e.name);
        if (path.resolve(full) === absDest) continue;
        if (e.isDirectory()) walk(full, rel);
        else if (e.isFile()) files.push({ full, rel });
      }
    };
    walk(root, '');

    fs.mkdirSync(path.dirname(absDest), { recursive: true });
    fs.rmSync(absDest, { force: true });
    const centralChunks = [];
    let offset = 0;
    const fd = fs.openSync(absDest, 'w');
    try {
      for (const { full, rel } of files) {
        const raw = fs.readFileSync(full);
        const stat = fs.statSync(full);
        const def = zlib.deflateRawSync(raw);
        const useDef = def.length < raw.length;
        const data = useDef ? def : raw;
        const method = useDef ? 8 : 0;
        const crc = crc32(raw);
        const nameBuf = Buffer.from(rel, 'utf8');
        const { dosTime, dosDate } = toDosDateTime(stat.mtime);

        const lfh = Buffer.allocUnsafe(30);
        lfh.writeUInt32LE(0x04034b50, 0);
        lfh.writeUInt16LE(20, 4);
        lfh.writeUInt16LE(0x0800, 6);
        lfh.writeUInt16LE(method, 8);
        lfh.writeUInt16LE(dosTime, 10);
        lfh.writeUInt16LE(dosDate, 12);
        lfh.writeUInt32LE(crc, 14);
        lfh.writeUInt32LE(data.length, 18);
        lfh.writeUInt32LE(raw.length, 22);
        lfh.writeUInt16LE(nameBuf.length, 26);
        lfh.writeUInt16LE(0, 28);
        fs.writeSync(fd, lfh);
        fs.writeSync(fd, nameBuf);
        fs.writeSync(fd, data);

        const cdh = Buffer.allocUnsafe(46);
        cdh.writeUInt32LE(0x02014b50, 0);
        cdh.writeUInt16LE(20, 4);
        cdh.writeUInt16LE(20, 6);
        cdh.writeUInt16LE(0x0800, 8);
        cdh.writeUInt16LE(method, 10);
        cdh.writeUInt16LE(dosTime, 12);
        cdh.writeUInt16LE(dosDate, 14);
        cdh.writeUInt32LE(crc, 16);
        cdh.writeUInt32LE(data.length, 20);
        cdh.writeUInt32LE(raw.length, 24);
        cdh.writeUInt16LE(nameBuf.length, 28);
        cdh.writeUInt16LE(0, 30);
        cdh.writeUInt16LE(0, 32);
        cdh.writeUInt16LE(0, 34);
        cdh.writeUInt16LE(0, 36);
        cdh.writeUInt32LE(0, 38);
        cdh.writeUInt32LE(offset, 42);
        centralChunks.push(cdh, nameBuf);

        offset += lfh.length + nameBuf.length + data.length;
      }

      const centralSize = centralChunks.reduce((s, b) => s + b.length, 0);
      const eocd = Buffer.allocUnsafe(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(0, 4);
      eocd.writeUInt16LE(0, 6);
      eocd.writeUInt16LE(files.length, 8);
      eocd.writeUInt16LE(files.length, 10);
      eocd.writeUInt32LE(centralSize, 12);
      eocd.writeUInt32LE(offset, 16);
      eocd.writeUInt16LE(0, 20);

      for (const c of centralChunks) fs.writeSync(fd, c);
      fs.writeSync(fd, eocd);
    } finally {
      fs.closeSync(fd);
    }
    return dest;
  }

  // ───── component ─────
  userComponents() { try { return JSON.parse(fs.readFileSync(this.o.componentsFile, 'utf8')); } catch { return []; } }
  components() { return [...BUILTIN, ...this.userComponents()]; }
  saveComponent({ rel, id, name, w, h, css }) {
    let html = this.source(rel, id);
    // bỏ định vị cũ: khối component tự định vị bằng lớp bọc khi chèn
    const { list } = index(`<body>${html}</body>`);
    const root = list[0];
    if (root) {
      const loc = root.sourceCodeLocation.startTag;
      const st = (root.attrs.find(a => a.name === 'style') || {}).value || '';
      const ns = mergeStyle(st, { position: 'relative', left: null, top: null, right: null, bottom: null, inset: null, translate: null, width: '100%', margin: '0' });
      const tag = html.slice(loc.startOffset - 6, loc.endOffset - 6); // <body> dài 6 ký tự
      const newTag = /\sstyle\s*=\s*("[^"]*"|'[^']*')/.test(tag)
        ? tag.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/, ` style="${ns.replace(/"/g, '&quot;')}"`)
        : tag.replace(/^<([^\s/>]+)/, `<$1 style="${ns.replace(/"/g, '&quot;')}"`);
      html = newTag + html.slice(tag.length);
    }
    const item = { id: 'u' + Date.now().toString(36), name: name || 'Component', group: 'Của tôi', w: Math.round(w) || 600, h: Math.round(h) || 0, css: css || '', html };
    const all = this.userComponents(); all.push(item);
    fs.mkdirSync(path.dirname(this.o.componentsFile), { recursive: true });
    fs.writeFileSync(this.o.componentsFile, JSON.stringify(all, null, 2));
    return item;
  }
  deleteComponent(cid) {
    fs.writeFileSync(this.o.componentsFile, JSON.stringify(this.userComponents().filter(c => c.id !== cid), null, 2));
  }
  /** Chèn component vào phần tử stageId của slide, tại (x,y) toạ độ slide. */
  insertComponent(rel, stageId, cid, x, y, v) {
    const c = this.components().find(k => k.id === cid);
    if (!c) throw new Error('Không có component ' + cid);
    const pos = `position:absolute;left:${Math.round(x)}px;top:${Math.round(y)}px;width:${c.w}px`;
    let html;
    if (c.builtin) html = c.html.replace(/^<([a-z0-9]+)/i, `<$1 style="${pos}"`).replace(/^(<[a-z0-9]+ style="[^"]*")([^>]*?)\sstyle="([^"]*)"/i, (m, a, b, s) => a.slice(0, -1) + ';' + s + '"' + b);
    else html = `<div class="hp-comp" data-comp="${c.id}" style="${pos}">${c.css ? `<style>${c.css}</style>` : ''}${c.html}</div>`;
    return this.ops(rel, [{ op: 'insert', id: stageId, html }], v);
  }
}

/** Slide trống cùng "khung" với slide nguồn: giữ <head>, làm rỗng .stage. */
function blankFrom(html) {
  const { list, head } = index(html);
  const stage = list.find(el => (el.attrs.find(a => a.name === 'class') || { value: '' }).value.split(/\s+/).includes('stage'));
  let out = html;
  if (stage && stage.sourceCodeLocation.endTag) {
    const s = stage.sourceCodeLocation.startTag.endOffset, e = stage.sourceCodeLocation.endTag.startOffset;
    out = out.slice(0, s) + `
  <div class="kicker" data-a="fade">Tên phần</div>
  <div class="head">
    <h2 class="h2" data-a="up">Tiêu đề slide mới</h2>
    <p class="lead" data-a="up" style="--d:1">Một câu dẫn ngắn.</p>
  </div>
` + out.slice(e);
  }
  // CSS riêng của slide nguồn không cần cho slide mới
  out = out.replace(/(<head[\s\S]*?)<style(?![^>]*data-keep)[^>]*>[\s\S]*?<\/style>/i, '$1<style></style>');
  out = out.replace(/<title>[\s\S]*?<\/title>/i, '<title>Slide mới</title>');
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date) {
  const y = Math.max(1980, date.getFullYear());
  const dosTime = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f);
  const dosDate = (((y - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

module.exports = { DeckEditor, EDIT_HEAD, blankFrom };
