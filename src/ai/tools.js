// Bộ công cụ AI dùng để làm slide. Mọi lần ghi đi qua DeckEditor (sao lưu, hoàn tác) và Turn (hoàn tác cả lượt).
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { hash } = require('../lib/htmledit');
const { saveEngage } = require('../lib/engage');
const { checkSlide, scan } = require('./guard');
const { standard, slug } = require('./prompt');
const skills = require('./skills');

/** Ghi nhận file bị đổi trong một lượt để hoàn tác cả lượt. */
class Turn {
  constructor(root) { this.root = root; this.files = new Map(); this.seen = new Map(); }
  static cur(abs) { try { return fs.readFileSync(abs); } catch { return null; } }
  touch(abs) {
    if (this.batch && this.batch.has(abs)) return; // đã ghi nhận trong thao tác này
    const c = Turn.cur(abs), f = this.files.get(abs);
    if (!f) this.files.set(abs, { before: c, after: c });
    else if (!same(c, f.after)) f.mixed = true; // người dùng sửa tay xen giữa
    (this.batch || (this.batch = new Set())).add(abs);
  }
  seal() { for (const abs of this.batch || []) this.files.get(abs).after = Turn.cur(abs); this.batch = null; }
  get changed() { return [...this.files].filter(([, f]) => !same(f.before, f.after)).map(([a]) => a); }
  undo() {
    const list = this.changed;
    for (const a of list) { const f = this.files.get(a); if (f.mixed || !same(Turn.cur(a), f.after)) throw new Error('Có slide đã được sửa thêm sau đó nên không hoàn tác cả lượt được. Dùng Ctrl/⌘Z trên từng slide.'); }
    for (const a of list) {
      const { before } = this.files.get(a);
      if (before === null) fs.rmSync(a, { force: true }); else { fs.mkdirSync(path.dirname(a), { recursive: true }); fs.writeFileSync(a, before); }
    }
    return list;
  }
}
const same = (a, b) => (a === null || b === null ? a === b : a.equals(b));

const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const S = d => ({ type: 'string', description: d }), N = d => ({ type: 'integer', description: d });
const SLIDE = obj({ name: S('tên ngắn không dấu cho file, vd "thi-truong"'), title: S('tiêu đề trong danh sách'), notes: S('ghi chú người nói'), html: S('toàn bộ HTML của slide'), transition: { type: 'string', enum: ['fade', 'slide', 'zoom', 'push', 'wipe', 'iris', 'none'] } }, ['name', 'title', 'html']);
const STYLES = 'Phong cách: ' + skills.list().map(s => `${s.id} (${s.label}: ${s.desc}; hợp ${s.use})`).join(' · ');
const TOOLS = [
  { name: 'get_deck', description: 'Trạng thái bộ slide đang mở: tên, danh sách slide (số, tiêu đề, ghi chú), bảng màu, ảnh sẵn có. Gọi đầu mỗi yêu cầu.', inputSchema: obj({}) },
  { name: 'get_standard', description: 'Chuẩn slide HTML: danh mục class, bố cục, icon, và mã nguồn slide mẫu. Đọc trước khi viết slide mới.', inputSchema: obj({}) },
  { name: 'read_slide', description: 'Mã HTML của một slide.', inputSchema: obj({ slide: N('số slide, từ 1') }, ['slide']) },
  { name: 'write_slide', description: 'Thay toàn bộ HTML một slide (phải read_slide trước).', inputSchema: obj({ slide: N('số slide'), html: S('HTML đầy đủ') }, ['slide', 'html']) },
  { name: 'edit_slide', description: 'Thay các đoạn trong một slide (phải read_slide trước). Mỗi old xuất hiện đúng một lần.', inputSchema: obj({ slide: N('số slide'), edits: { type: 'array', items: obj({ old: S('đoạn cũ, chép y nguyên'), new: S('đoạn mới') }, ['old', 'new']) } }, ['slide', 'edits']) },
  { name: 'add_slides', description: 'Thêm một hay nhiều slide sau slide số "after" (0 = đầu bài).', inputSchema: obj({ after: N('chèn sau slide này'), slides: { type: 'array', items: SLIDE } }, ['after', 'slides']) },
  { name: 'delete_slides', description: 'Xoá các slide (bản sao vẫn còn trong sao lưu).', inputSchema: obj({ slides: { type: 'array', items: { type: 'integer' } } }, ['slides']) },
  { name: 'move_slide', description: 'Chuyển slide "from" tới vị trí "to".', inputSchema: obj({ from: N('số slide'), to: N('vị trí mới') }, ['from', 'to']) },
  { name: 'set_slides_info', description: 'Đổi tiêu đề, ghi chú người nói, hiệu ứng chuyển của nhiều slide.', inputSchema: obj({ items: { type: 'array', items: obj({ slide: N('số slide'), title: S('tiêu đề'), notes: S('ghi chú'), transition: { type: 'string', enum: ['fade', 'slide', 'zoom', 'push', 'wipe', 'iris', 'none'] }, transitionDuration: { type: 'number', description: 'giây' } }, ['slide']) } }, ['items']) },
  { name: 'set_deck_info', description: 'Thông tin chung của bài (hiện ở bìa, chân trang, trang cảm ơn).', inputSchema: obj({ title: S('tên bài'), subtitle: S('dòng mô tả'), org: S('đơn vị'), date: S('ngày'), place: S('địa điểm'), contact: S('liên hệ') }) },
  { name: 'set_theme', description: 'Đổi màu cả bộ qua biến màu, vd {"--navy":"#10233f"}. Xem tên biến ở get_deck.', inputSchema: obj({ vars: { type: 'object', additionalProperties: { type: 'string' } } }, ['vars']) },
  { name: 'set_style', description: 'Đổi phong cách cả bộ (phông chữ, màu, diện mạo, chuyển động), nội dung giữ nguyên. Trả về hướng dẫn thiết kế của phong cách đó. ' + STYLES, inputSchema: obj({ style: { type: 'string', enum: skills.list().map(s => s.id) } }, ['style']) },
  { name: 'create_deck', description: 'Tạo bộ slide MỚI theo khuôn chuẩn (5 slide mẫu) rồi mở nó. Bộ đang mở giữ nguyên. ' + STYLES, inputSchema: obj({ title: S('tên bài'), style: { type: 'string', enum: skills.list().map(s => s.id) } }, ['title']) },
  { name: 'view_slides', description: 'Chụp ảnh slide để tự xem lại (tối đa 4).', inputSchema: obj({ slides: { type: 'array', items: { type: 'integer' } } }, ['slides']) },
  { name: 'check_deck', description: 'Kiểm lỗi cả bộ: thiếu file, chữ mẫu chưa thay, thiếu ghi chú, và ĐO thẩm mỹ trên slide thật (chữ tràn, chồng, quá nhỏ, khó đọc, quá nhiều chữ).', inputSchema: obj({}) },
  { name: 'read_attachment', description: 'Đọc chữ trong tài liệu người dùng đính kèm. Dài thì đọc tiếp bằng from.', inputSchema: obj({ id: S('mã file đính kèm'), from: N('vị trí bắt đầu, mặc định 0') }, ['id']) },
  { name: 'view_attachment', description: 'Xem ảnh người dùng đính kèm.', inputSchema: obj({ id: S('mã ảnh đính kèm') }, ['id']) },
  { name: 'use_skill', description: 'Đọc hướng dẫn của một kỹ năng chuyên sâu trong danh mục.', inputSchema: obj({ id: S('mã kỹ năng') }, ['id']) },
  { name: 'read_skill_file', description: 'Đọc tài liệu kèm theo của một kỹ năng.', inputSchema: obj({ id: S('mã kỹ năng'), file: S('tên tài liệu') }, ['id', 'file']) },
  { name: 'use_image', description: 'Đưa ảnh đính kèm vào bộ slide, trả về đường dẫn để đặt vào <img src>.', inputSchema: obj({ id: S('mã ảnh đính kèm') }, ['id']) },
  { name: 'generate_image', description: 'Vẽ hình minh hoạ AI lưu offline trong bộ slide và trả về đường dẫn <img src>. Tự dùng khoá Gemini/OpenAI đã lưu; nếu chưa có khoá vẽ ảnh sẽ báo để bạn vẽ SVG nội tuyến.', inputSchema: obj({ prompt: S('mô tả chi tiết hình minh hoạ cần vẽ, rõ bối cảnh, không chứa chữ thừa'), aspect: { type: 'string', enum: ['16:9', '4:3', '1:1', '3:4'] }, name: S('tên file ngắn không dấu, vd "minh-hoa-quy-trinh"') }, ['prompt']) },
  { name: 'save_polls', description: 'Lưu danh sách bình chọn (Live Poll) chuẩn bị sẵn vào bộ slide để diễn giả bật 1 chạm khi trình chiếu.', inputSchema: obj({ polls: { type: 'array', items: obj({ slide: N('số slide gợi ý, từ 1 (tuỳ chọn)'), question: S('câu hỏi bình chọn'), options: { type: 'array', items: { type: 'string' } } }, ['question', 'options']) } }, ['polls']) },
  { name: 'save_qa_prep', description: 'Lưu danh sách câu hỏi khán giả dự kiến kèm gợi ý trả lời ngắn gọn, và/hoặc thời lượng thuyết trình mục tiêu (phút).', inputSchema: obj({ items: { type: 'array', items: obj({ slide: N('số slide liên quan (tuỳ chọn)'), question: S('câu hỏi khán giả có thể đặt ra'), answer: S('gợi ý trả lời ngắn gọn, thuyết phục') }, ['question', 'answer']) }, targetMinutes: N('tổng thời lượng thuyết trình mục tiêu tính bằng phút (tuỳ chọn)') }) },
];

/**
 * ctx: { deck(), editor, turn(), attach, files() (đính kèm của cuộc chat), changed(abs[]), shoot(files) → Buffer[], newDeck(title) }
 */
function makeTools(ctx) {
  const text = t => [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) }];
  const deckNow = () => {
    const d = ctx.deck(), t = ctx.turn();
    if (!t) throw new Error('Lượt này đã dừng.');
    if (!d) throw new Error('Chưa mở bộ slide nào. Dùng create_deck để tạo.');
    if (d.root !== t.root) throw new Error('Người dùng đã chuyển sang bộ slide khác. Dừng lại và báo họ.');
    return d;
  };
  const at = n => { const d = deckNow(), s = d.slides[n - 1]; if (!Number.isInteger(n) || !s) throw new Error(`Không có slide ${n} (bộ có ${d.slides.length} slide).`); return s; };
  const abs = rel => ctx.editor.abs(rel);
  /** Chạy một thao tác ghi (đồng bộ), ghi nhận file đổi, báo giao diện. */
  const tx = fn => {
    const turn = ctx.turn(), e = ctx.editor;
    e.onTouch = a => turn.touch(a);
    let r;
    try { r = fn(); } finally {
      e.onTouch = null;
      const b = [...(turn.batch || [])]; turn.seal();
      if (b.length) ctx.changed(b);
    }
    return r;
  };
  const put = (n, html) => {
    const s = at(n), old = fs.readFileSync(abs(s.file), 'utf8'), turn = ctx.turn();
    const read = turn.seen.get(s.file);
    if (!read) throw new Error(`Hãy read_slide slide ${n} trước khi sửa.`);
    if (read !== hash(old)) { turn.seen.delete(s.file); throw new Error(`Người dùng vừa sửa slide ${n}. Đọc lại rồi sửa trên bản mới.`); }
    const warn = checkSlide(html, old, { root: ctx.deck().root, rel: s.file });
    const r = tx(() => ctx.editor.ops(s.file, [{ op: 'source', html }], hash(old)));
    turn.seen.set(s.file, r.v);
    return `Đã lưu slide ${n}.` + (warn.length ? ' Lưu ý: ' + warn.join(' · ') : '');
  };
  const cfgFile = () => path.join(deckNow().root, 'assets', 'config.js');

  const T = {
    get_deck() {
      const d = deckNow(), css = path.join(d.root, 'assets', 'deck.css'), img = path.join(d.root, 'assets', 'img');
      const root = fs.existsSync(css) ? (/:root\s*\{([\s\S]*?)\}/.exec(fs.readFileSync(css, 'utf8')) || [])[1] || '' : '';
      return text({
        title: d.title, standard: !!root, style: (skills.of(d.root) || {}).id || null, size: d.size,
        slides: d.slides.map((s, i) => ({ n: i + 1, title: s.title, notes: s.notes ? s.notes.slice(0, 160) : '', transition: s.transition })),
        colors: Object.fromEntries([...root.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-f]{3,8})/gi)].map(m => [m[1], m[2]])),
        images: fs.existsSync(img) ? fs.readdirSync(img).slice(0, 60).map(f => 'assets/img/' + f) : [],
        attachments: ctx.files(),
        engage: d.engage || null,
      });
    },
    get_standard: () => text(standard(skills.of(deckNow().root))),
    read_slide({ slide }) {
      const s = at(slide), html = fs.readFileSync(abs(s.file), 'utf8');
      ctx.turn().seen.set(s.file, hash(html));
      return text(html);
    },
    write_slide: ({ slide, html }) => text(put(slide, String(html))),
    edit_slide({ slide, edits }) {
      let html = fs.readFileSync(abs(at(slide).file), 'utf8');
      for (const { old, new: nw } of edits) {
        const n = old ? html.split(old).length - 1 : 0;
        if (n !== 1) throw new Error(`Đoạn cần thay xuất hiện ${n} lần (cần đúng 1): ${String(old).slice(0, 100)}`);
        html = html.replace(old, () => nw);
      }
      return text(put(slide, html));
    },
    add_slides({ after, slides }) {
      const d = deckNow(); if (!slides.length) throw new Error('Không có slide nào để thêm.');
      const style = skills.of(d.root);
      const pos = Math.max(0, Math.min(d.slides.length, after));
      const dir = path.posix.dirname(d.slides[0].file);
      // kiểm hết trước, đạt mới ghi
      const used = new Set(fs.readdirSync(abs(dir))), warns = [];
      const items = slides.map((s, i) => {
        const base = `${String(pos + i + 1).padStart(2, '0')}-${slug(s.name) || 'slide'}`;
        let f = base + '.html', k = 1; while (used.has(f)) f = `${base}-${++k}.html`; used.add(f);
        const rel = dir === '.' ? f : `${dir}/${f}`;
        let w; try { w = checkSlide(s.html, '', { root: d.root, rel }); } catch (e) { throw new Error(`Slide thứ ${i + 1} trong lô: ${e.message} (chưa thêm slide nào)`); }
        if (w.length) warns.push(`slide ${pos + i + 1}: ${w.join(' · ')}`);
        return { rel, s };
      });
      tx(() => ctx.editor.addSlides(pos, items.map(({ rel, s }) => ({ rel, html: s.html, title: s.title, notes: s.notes, transition: s.transition || (style && style.transition) || undefined }))));
      for (const { rel, s } of items) ctx.turn().seen.set(rel, hash(s.html));
      return text(`Đã thêm slide ${pos + 1}–${pos + items.length}. Bộ có ${ctx.deck().slides.length} slide.` + (warns.length ? ' Lưu ý: ' + warns.join('; ') : ''));
    },
    delete_slides({ slides }) {
      const d = deckNow(), ns = [...new Set(slides)].sort((a, b) => b - a);
      ns.forEach(at);
      if (ns.length >= d.slides.length) throw new Error('Bộ slide phải còn ít nhất 1 slide.');
      tx(() => ns.forEach(n => ctx.editor.slides('delete', { i: n - 1 })));
      return text(`Đã xoá ${ns.length} slide. Bộ còn ${ctx.deck().slides.length} slide.`);
    },
    move_slide({ from, to }) { at(from); at(to); tx(() => ctx.editor.slides('move', { from: from - 1, to: to - 1 })); return text('Đã chuyển.'); },
    set_slides_info({ items }) {
      items.forEach(i => at(i.slide));
      tx(() => items.forEach(({ slide, ...m }) => ctx.editor.slides('meta', { i: slide - 1, ...m, ...(m.transition === 'fade' ? { transition: null } : {}) })));
      return text('Đã cập nhật.');
    },
    set_deck_info(info) {
      const d = deckNow(), set = Object.fromEntries(Object.entries(info).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, v.trim()]));
      tx(() => {
        if (d.source === 'deck.json' && set.title) {
          const f = path.join(d.root, 'deck.json'), j = JSON.parse(fs.readFileSync(f, 'utf8'));
          j.title = set.title; ctx.editor.write(f, JSON.stringify(j, null, 2) + '\n');
        }
        const f = cfgFile();
        if (fs.existsSync(f)) {
          const code = fs.readFileSync(f, 'utf8'), box = { window: {} };
          vm.runInNewContext(code, box, { timeout: 500 });
          const next = { ...JSON.parse(JSON.stringify(box.window.DECK || {})), ...set };
          const re = /window\.DECK\s*=\s*\{[\s\S]*?\n\s*\};?/;
          if (!re.test(code)) throw new Error('Bộ slide này không có phần thông tin chung.');
          const lit = `window.DECK = {\n${Object.entries(next).map(([k, v]) => `  ${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n};`;
          ctx.editor.write(f, code.replace(re, () => lit));
        }
        ctx.editor.o.reload();
      });
      return text('Đã cập nhật thông tin bài.');
    },
    set_theme({ vars }) {
      const f = path.join(deckNow().root, 'assets', 'deck.css');
      if (!fs.existsSync(f)) throw new Error('Bộ slide này không có bảng màu chung.');
      let css = fs.readFileSync(f, 'utf8');
      const m = /:root\s*\{[\s\S]*?\}/.exec(css); let block = m[0];
      for (const [k, v] of Object.entries(vars)) {
        if (!/^--[\w-]+$/.test(k) || !/^(#[0-9a-f]{3,8}|rgba?\([\d.,%\s]+\)|hsla?\([\d.,%\sdeg]+\))$/i.test(v)) throw new Error(`Màu không hợp lệ: ${k}: ${v}`);
        const re = new RegExp(`(${k}\\s*:\\s*)[^;}]+`);
        if (!re.test(block)) throw new Error('Không có biến màu ' + k);
        block = block.replace(re, (_, a) => a + v);
      }
      tx(() => ctx.editor.write(f, css.slice(0, m.index) + block + css.slice(m.index + m[0].length)));
      return text('Đã đổi màu cả bộ.');
    },
    set_style({ style }) {
      const d = deckNow(), s = skills.get(style);
      if (!skills.of(d.root)) throw new Error('Bộ slide này có kiểu riêng, không đổi phong cách được. Muốn dùng phong cách mới thì tạo bộ mới bằng create_deck.');
      tx(() => { for (const [f, data] of skills.files(style)) { const p = path.join(d.root, 'assets', f); fs.mkdirSync(path.dirname(p), { recursive: true }); ctx.editor.write(p, data); } });
      return text(`Đã đổi sang phong cách ${s.label}. Hướng dẫn thiết kế:\n\n${s.guide}`);
    },
    async create_deck({ title, style }) { await ctx.newDeck(title, style); return text(`Đã tạo và mở bộ "${title}" với ${ctx.deck().slides.length} slide mẫu. Viết lại hoặc xoá các slide mẫu.`); },
    async view_slides({ slides }) {
      const ns = [...new Set(slides)].slice(0, 4), files = ns.map(n => at(n).file);
      const imgs = await ctx.shoot(files);
      return ns.flatMap((n, i) => [{ type: 'text', text: `Slide ${n}:` }, imgs[i] ? { type: 'image', data: imgs[i].toString('base64'), mimeType: imgs[i][0] === 0x89 ? 'image/png' : 'image/jpeg' } : { type: 'text', text: '(không chụp được)' }]);
    },
    async check_deck() {
      const d = deckNow(), out = [];
      d.slides.forEach((s, i) => {
        const html = fs.readFileSync(abs(s.file), 'utf8');
        try { const w = checkSlide(html, html, { root: d.root, rel: s.file }); if (w.length) out.push(`Slide ${i + 1}: ${w.join(' · ')}`); } catch (e) { out.push(`Slide ${i + 1}: ${e.message}`); }
        if (scan(html).active.some(a => a.startsWith('tài nguyên ngoài'))) out.push(`Slide ${i + 1}: dùng tài nguyên Internet, mất mạng sẽ hỏng`);
        if (!s.notes) out.push(`Slide ${i + 1}: chưa có ghi chú người nói`);
      });
      if (ctx.measure) {
        try { (await ctx.measure(d.slides.map(s => s.file))).forEach((l, i) => l && l.length && out.push(`Slide ${i + 1}: ${l.join(' · ')}`)); } catch (e) { out.push('(Chưa đo được thẩm mỹ: ' + e.message + '. Dùng view_slides để xem.)'); }
      }
      return text(out.length ? out.join('\n') : `Không có lỗi (${d.slides.length} slide).`);
    },
    read_attachment({ id, from = 0 }) {
      const a = ctx.attach.get(id); if (a.kind === 'image') throw new Error('Đây là ảnh, dùng view_attachment.');
      const t = a.text(), end = from + 30000;
      return text(`${a.name} (${t.length} ký tự, đoạn ${from}–${Math.min(end, t.length)})\n\n${t.slice(from, end)}${end < t.length ? `\n\n(còn tiếp, đọc từ ${end})` : ''}`);
    },
    view_attachment({ id }) {
      const a = ctx.attach.get(id); if (a.kind !== 'image') throw new Error('Đây là tài liệu, dùng read_attachment.');
      return [{ type: 'image', data: fs.readFileSync(a.path).toString('base64'), mimeType: a.mime }];
    },
    use_skill: ({ id }) => text(ctx.library.guide(id)),
    read_skill_file: ({ id, file }) => text(ctx.library.file(id, file)),
    use_image({ id }) {
      const a = ctx.attach.get(id), d = deckNow(); if (a.kind !== 'image') throw new Error('File này không phải ảnh.');
      const src = tx(() => ctx.editor.upload(d.slides[0].file, a.name, fs.readFileSync(a.path)));
      return text(`Dùng trong slide: <img src="${src}" alt="">`);
    },
    async generate_image({ prompt, aspect = '16:9', name }) {
      const d = deckNow();
      if (!ctx.generateImage) {
        return text('Chưa cấu hình dịch vụ vẽ ảnh. Hãy vẽ minh hoạ trực tiếp bằng SVG nội tuyến dùng biến màu của bộ slide.');
      }
      const res = await ctx.generateImage({ prompt: String(prompt || '').trim(), aspect });
      if (!res || !res.ok) {
        return text((res && res.reason) || 'Không vẽ được ảnh. Hãy vẽ minh hoạ trực tiếp bằng SVG nội tuyến.');
      }
      const base = slug(name || String(prompt || '').slice(0, 36)) || 'ai-img';
      const fname = `${base}.${res.ext || 'png'}`;
      const src = tx(() => ctx.editor.upload(d.slides[0].file, fname, res.buffer));
      return text(`Đã tạo và lưu ảnh offline (${res.provider}): <img src="${src}" alt="">`);
    },
    save_polls({ polls }) {
      const d = deckNow();
      if (!Array.isArray(polls) || !polls.length) throw new Error('Cần ít nhất 1 câu hỏi bình chọn.');
      const saved = tx(() => {
        const r = saveEngage(d.root, { polls }, (a, c) => ctx.editor.write(a, c));
        ctx.editor.o.reload();
        return r;
      });
      return text(`Đã lưu ${saved.polls.length} bình chọn chuẩn bị sẵn. Diễn giả bấm 1 chạm trong mục Tương tác → Bình chọn khi trình chiếu.`);
    },
    save_qa_prep({ items, targetMinutes }) {
      const d = deckNow();
      const patch = {};
      if (Array.isArray(items)) patch.qaPrep = items;
      if (typeof targetMinutes === 'number' && Number.isFinite(targetMinutes)) patch.targetMinutes = targetMinutes;
      const saved = tx(() => {
        const r = saveEngage(d.root, patch, (a, c) => ctx.editor.write(a, c));
        ctx.editor.o.reload();
        return r;
      });
      const parts = [`Đã lưu ${saved.qaPrep.length} gợi ý hỏi đáp Q&A`];
      if (saved.targetMinutes > 0) parts.push(`đặt thời lượng mục tiêu ${saved.targetMinutes} phút`);
      return text(parts.join(' và ') + '.');
    },
  };
  const call = async (name, args) => { const fn = Object.hasOwn(T, name) && T[name]; if (!fn) throw new Error('Không có công cụ ' + name); return fn(args || {}); };
  return { list: TOOLS, call };
}
module.exports = { makeTools, Turn, TOOLS };
