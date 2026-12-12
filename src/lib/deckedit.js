// Phiên chỉnh sửa một bộ slide: áp thao tác lên file, hoàn tác/làm lại, sao lưu,
// quản lý danh sách slide (config.js hoặc deck.json), ảnh tải lên, thư viện component.
'use strict';
const fs = require('fs');
const path = require('path');
const { readConfig, setDeckValue } = require('./configjs');
const SH = require('./shared');
const { annotate, applyOp, outerOf, index, mergeStyle, hash, srcInfo } = require('./htmledit');
const { safeResolve } = require('./deck');
const BUILTIN = require('./components');

const EDIT_HEAD = `<style data-hpedit>
[data-a],[data-a] *,.bar-fill,.draw,[data-hp]{transition:none!important}
.kb,.bob,.spin-slow,.pulse,.blob{animation-play-state:paused!important}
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
    this.gseq = 0;               // mã nhóm: một lần sửa ghi nhiều file (khối dùng chung) → hoàn tác cùng lúc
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
    // khối dùng chung bị đổi → đổi theo ở các slide khác
    const { changes, skipped } = SH.propagate(before, html, this.otherSlides(rel));
    this.commit([{ file: rel, html }, ...changes]);
    const structural = ops.some(o => ['remove', 'duplicate', 'insert'].includes(o.op));
    // thông tin nguồn mới của các phần tử vừa sửa (class/style gốc, mã chữ)
    const src = {};
    if (!structural) { const { list } = index(html); for (const o of ops) if (list[o.id]) src[o.id] = srcInfo(list[o.id]); }
    return { selectId, changed: true, structural, v: hash(html), src, also: changes.map(c => c.file), skipped: skipped.map(x => x.file) };
  }
  /** [{file, html}] của mọi slide khác rel. */
  otherSlides(rel) {
    return this.deck.slides.filter(s => s.file !== rel).map(s => {
      try { return { file: s.file, html: fs.readFileSync(this.abs(s.file), 'utf8') }; } catch { return null; }
    }).filter(Boolean);
  }
  /** Ghi nhiều slide một lần; >1 file thì gộp thành một bước hoàn tác. [{file, html}] */
  commit(list) {
    const g = list.length > 1 ? ++this.gseq : null;
    for (const { file, html } of list) {
      const abs = this.slideAbs(file), before = fs.readFileSync(abs, 'utf8');
      if (before === html) continue;
      this.write(abs, html);
      const h = this.h(file); h.undo.push({ html: before, g }); h.redo.length = 0; h.last = hash(html);
      if (h.undo.length > 200) h.undo.shift();
    }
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
    const next = h[from].pop();
    h[to].push({ html: cur, g: next.g });
    this.write(abs, next.html); h.last = hash(next.html);
    // cùng nhóm (khối dùng chung): hoàn tác luôn các slide kia nếu bước trên cùng của chúng thuộc nhóm này
    const also = [];
    if (next.g) for (const [f, oh] of this.hist) {
      if (f === rel || !oh[from].length || oh[from][oh[from].length - 1].g !== next.g) continue;
      let a; try { a = this.slideAbs(f); } catch { continue; }
      const c = fs.readFileSync(a, 'utf8');
      if (oh.last && oh.last !== hash(c)) continue;      // slide kia đã đổi sau đó: để nguyên
      const e = oh[from].pop(); oh[to].push({ html: c, g: e.g });
      this.write(a, e.html); oh.last = hash(e.html); also.push(f);
    }
    return { changed: true, structural: true, also };
  }
  canUndo(rel) { const h = this.h(rel); return { undo: h.undo.length, redo: h.redo.length }; }
  // ───── khối dùng chung (data-shared) ─────
  /**
   * info {key}           → slide nào có khối, bản nào khác
   * share {id, key, css} → gắn khối id làm khối chung, chép sang mọi slide (bản khác thì ghi đè)
   * removeAll {key}      → xoá khối ở mọi slide
   * suggest              → các khối giống hệt nhau ở ≥2 slide, chưa liên kết
   * link {sig, key}      → liên kết các khối giống hệt nhau đó
   */
  shared(rel, action, a = {}) {
    const all = this.deck.slides.map(s => ({ file: s.file, html: fs.readFileSync(this.abs(s.file), 'utf8') }));
    const used = new Set(all.flatMap(s => [...SH.blocks(s.html).keys()]));
    switch (action) {
      case 'info': {
        const mine = all.find(s => s.file === rel), b = mine && SH.blocks(mine.html).get(a.key);
        return { key: a.key, slides: all.map(s => { const o = SH.blocks(s.html).get(a.key); return { file: s.file, state: !o ? 'none' : !b || o.sig === b.sig ? 'same' : 'diff' }; }) };
      }
      case 'share': {
        const mine = all.find(s => s.file === rel);
        if (!mine) throw new Error('Không phải slide của bộ này: ' + rel);
        if (a.v && a.v !== hash(mine.html)) { const e = new Error('Slide vừa được sửa ở nơi khác — đã tải lại bản mới nhất.'); e.code = 'STALE'; throw e; }
        const { list } = index(mine.html), el = list[a.id];
        if (!el) throw new Error('Không tìm thấy phần tử #' + a.id);
        if (el.parentNode !== SH.stageOf(list)) throw new Error('Chỉ dùng chung được khối nằm trực tiếp trên slide (chọn khối ngoài cùng, Esc để lên khối cha).');
        let key = el.attrs.find(x => x.name === 'data-shared');
        key = key ? key.value : SH.freeKey(a.key, used);
        let html = SH.setAttr(mine.html, el, 'data-shared', key);
        // CSS riêng của slide nguồn đi theo khối, để slide khác hiển thị giống hệt
        const css = String(a.css || '').trim();
        if (css && !/^<[^>]*>\s*<style\b/i.test(SH.blocks(html).get(key).text)) {
          const st = index(html).list[a.id].sourceCodeLocation.startTag.endOffset;
          html = html.slice(0, st) + `<style data-shared-css>${css.replace(/<\/style/gi, '<\\/style')}</style>` + html.slice(st);
        }
        const nb = SH.blocks(html).get(key), changes = [{ file: rel, html }];
        for (const s of all) {
          if (s.file === rel) continue;
          const o = SH.blocks(s.html).get(key);
          if (o && o.sig === nb.sig) continue;
          changes.push({ file: s.file, html: o ? SH.replaceBlock(s.html, o, nb.text) : SH.appendToStage(s.html, nb.text) });
        }
        this.commit(changes);
        return { key, changed: true, structural: true, selectId: a.id, v: hash(html), also: changes.slice(1).map(c => c.file) };
      }
      case 'removeAll': {
        const changes = [];
        for (const s of all) { const o = SH.blocks(s.html).get(a.key); if (o) changes.push({ file: s.file, html: SH.removeBlock(s.html, o) }); }
        this.commit(changes);
        return { changed: !!changes.length, structural: true, also: changes.map(c => c.file).filter(f => f !== rel) };
      }
      case 'suggest': {
        const groups = new Map();
        for (const s of all) for (const c of SH.stageChildren(s.html)) {
          if (c.el.attrs.some(x => x.name === 'data-shared')) continue;
          const g = groups.get(c.sig) || { sig: c.sig, files: new Set(), label: SH.label(c.el) };
          g.files.add(s.file); groups.set(c.sig, g);
        }
        return { list: [...groups.values()].filter(g => g.files.size >= 2).map(g => ({ sig: g.sig, label: g.label, files: [...g.files] })) };
      }
      case 'link': {
        const key = SH.freeKey(a.key, used), changes = [];
        for (const s of all) {
          const c = SH.stageChildren(s.html).find(x => x.sig === a.sig && !x.el.attrs.some(t => t.name === 'data-shared'));
          if (c) changes.push({ file: s.file, html: SH.setAttr(s.html, c.el, 'data-shared', key) });
        }
        if (changes.length < 2) throw new Error('Không còn đủ khối giống nhau để liên kết');
        this.commit(changes);
        return { key, changed: true, structural: true, also: changes.map(c => c.file).filter(f => f !== rel) };
      }
      default: throw new Error('Không hỗ trợ: ' + action);
    }
  }

  // ───── cấu hình chung DECK (assets/config.js) ─────
  setDeck(key, value) {
    if (this.deck.source !== 'assets/config.js') throw new Error('Bộ slide này không có assets/config.js');
    const file = path.join(this.deck.root, 'assets', 'config.js');
    const code = fs.readFileSync(file, 'utf8'), out = setDeckValue(code, key, value);
    readConfig(out);                                     // phải còn đọc được
    if (out !== code) this.write(file, out);
    this.o.reload();
    return { changed: out !== code };
  }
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
    return { kind: 'config', code, file, items: readConfig(code).SLIDES.map(s => ({ ...s })), prefix: 'slides/' };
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
    const { execFileSync } = require('child_process');
    fs.rmSync(dest, { force: true });
    if (process.platform === 'win32') { // Windows không có lệnh zip
      const { zip } = require('../export/zip'), files = [];
      const walk = rel => { for (const e of fs.readdirSync(path.join(this.deck.root, rel), { withFileTypes: true })) {
        const r = rel ? rel + '/' + e.name : e.name;
        if (r === '.hp-backup' || e.name === '.DS_Store') continue;
        if (e.isDirectory()) walk(r); else if (e.isFile() && path.join(this.deck.root, r) !== path.resolve(dest)) files.push([r, fs.readFileSync(path.join(this.deck.root, r))]);
      } };
      walk('');
      fs.writeFileSync(dest, zip(files));
      return dest;
    }
    execFileSync('zip', ['-qrX', dest, '.', '-x', '.hp-backup/*', '*.DS_Store'], { cwd: this.deck.root });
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

module.exports = { DeckEditor, EDIT_HEAD, blankFrom };
