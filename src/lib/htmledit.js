// Sửa file HTML slide "tại chỗ": mọi thay đổi là cắt-ghép chuỗi theo vị trí parse5 trả về,
// nên phần không sửa giữ nguyên từng ký tự (thụt lề, dấu nháy, chú thích...).
//
// Mỗi phần tử trong <body> có một id = thứ tự duyệt (pre-order). annotate() chèn data-hp="id"
// để trình sửa biết phần tử nào; applyOp() dùng cùng cách đánh số trên file gốc.
'use strict';
const { parse } = require('parse5');

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

function index(html) {
  const doc = parse(html, { sourceCodeLocationInfo: true });
  const htmlEl = doc.childNodes.find(n => n.nodeName === 'html');
  const body = htmlEl && htmlEl.childNodes.find(n => n.nodeName === 'body');
  const list = [];
  const walk = n => {
    for (const c of n.childNodes || []) {
      if (!c.tagName) continue;
      if (c.sourceCodeLocation && c.sourceCodeLocation.startTag) list.push(c);
      if (c.tagName !== 'script' && c.tagName !== 'style' && c.tagName !== 'template') walk(c);
    }
  };
  if (body) walk(body);
  const head = htmlEl && htmlEl.childNodes.find(n => n.nodeName === 'head');
  return { list, body, head };
}

const esc = v => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const nameEnd = (html, start) => { let i = start + 1; while (i < html.length && /[^\s/>]/.test(html[i])) i++; return i; };

// ───── dấu vân tay nội dung (dùng chung với trình sửa phía giao diện: editor.js) ─────
/** FNV-1a 32 bit trên từng mã UTF-16 → base36. */
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
const norm = t => t.replace(/\s+/g, ' ').trim();
/** Phần tử mà chữ do runtime điền: số đếm, chữ từ DECK, số trang. */
const RUNTIME_ATTRS = ['data-count', 'data-cfg', 'data-page', 'data-pages'];
const runtimeText = el => RUNTIME_ATTRS.some(a => attrValue(el, a) !== null);
/** Chữ nguồn của phần tử (bỏ icon <i data-i>, số đếm, chữ lấy từ DECK). */
function srcText(el) {
  let out = '';
  const walk = n => (n.childNodes || []).forEach(c => {
    if (c.nodeName === '#text') { out += c.value; return; }
    if (!c.tagName || c.tagName === 'script' || c.tagName === 'style' || c.tagName === 'template') return;
    if (c.tagName === 'i' && attrValue(c, 'data-i') !== null) return;
    if (runtimeText(c)) return;
    walk(c);
  });
  if (!runtimeText(el)) walk(el);
  return norm(out);
}
/** Thông tin nguồn của phần tử: [mã chữ, class gốc, style gốc]. */
const srcInfo = el => [hash(srcText(el)), attrValue(el, 'class') || '', attrValue(el, 'style') || ''];

/** HTML để hiển thị trong trình sửa: thêm data-hp, CSS/JS chế độ sửa, bản đồ nguồn (#hp-src). */
function annotate(html, extraHead = '') {
  const { list, head } = index(html);
  const ins = list.map((el, i) => ({ at: nameEnd(html, el.sourceCodeLocation.startTag.startOffset), s: ` data-hp="${i}"` }));
  const map = JSON.stringify({ v: hash(html), e: list.map(srcInfo) }).replace(/</g, '\\u003c');
  const hl = head && head.sourceCodeLocation;
  const at = hl && hl.endTag ? hl.endTag.startOffset : 0;
  ins.push({ at, s: (extraHead || '') + `<script type="application/json" id="hp-src">${map}</script>` });
  ins.sort((a, b) => b.at - a.at);
  let out = html;
  for (const x of ins) out = out.slice(0, x.at) + x.s + out.slice(x.at);
  return out;
}

// ───── style="" ─────
function parseStyle(s) {
  const out = [];
  let buf = '', depth = 0, q = null;
  for (const ch of String(s || '')) {
    if (q) { buf += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; buf += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ';' && depth === 0) { push(buf); buf = ''; continue; }
    buf += ch;
  }
  push(buf);
  function push(d) { const i = d.indexOf(':'); if (i > 0) out.push([d.slice(0, i).trim(), d.slice(i + 1).trim()]); }
  return out;
}
const styleToString = arr => arr.map(([k, v]) => `${k}:${v}`).join(';');
function mergeStyle(s, set) {
  const arr = parseStyle(s);
  for (const [k, v] of Object.entries(set)) {
    const i = arr.findIndex(([a]) => a === k);
    if (v === null || v === undefined || v === '') { if (i >= 0) arr.splice(i, 1); }
    else if (i >= 0) arr[i][1] = String(v); else arr.push([k, String(v)]);
  }
  return styleToString(arr);
}

// ───── thuộc tính ─────
function attrValue(el, name) { const a = el.attrs.find(x => x.name === name); return a ? a.value : null; }
function setAttr(html, el, name, value) {
  const loc = el.sourceCodeLocation.startTag;
  const al = loc.attrs && loc.attrs[name];
  if (al) {
    if (value === null) {
      let s = al.startOffset; while (s > 0 && /\s/.test(html[s - 1])) s--;
      return html.slice(0, s) + html.slice(al.endOffset);
    }
    return html.slice(0, al.startOffset) + `${name}="${esc(value)}"` + html.slice(al.endOffset);
  }
  if (value === null) return html;
  const at = nameEnd(html, loc.startOffset);
  return html.slice(0, at) + ` ${name}="${esc(value)}"` + html.slice(at);
}

function outerRange(el) { const l = el.sourceCodeLocation; return [l.startOffset, l.endOffset]; }
function innerRange(el) {
  const l = el.sourceCodeLocation;
  if (!l.endTag) return null;
  return [l.startTag.endOffset, l.endTag.startOffset];
}

/** Nguồn HTML (đúng như trong file) của phần tử id. */
function outerOf(html, id) {
  const el = index(html).list[id];
  if (!el) throw new Error('Không tìm thấy phần tử #' + id);
  const [s, e] = outerRange(el);
  return html.slice(s, e);
}

/** Vị trí bắt đầu → id (sau khi sửa). */
function idAt(html, offset) {
  const { list } = index(html);
  const i = list.findIndex(el => el.sourceCodeLocation.startOffset === offset);
  return i >= 0 ? i : null;
}

/**
 * Áp một thao tác. Trả về { html, selectId }.
 *  {op:'text', id, html}          thay nội dung bên trong (giữ icon <i data-i> qua thẻ <hp-icon>)
 *  {op:'style', id, set:{prop:v}} đặt/xoá thuộc tính CSS inline (v=null để xoá)
 *  {op:'attr', id, name, value}   đặt/xoá thuộc tính (value=null để xoá)
 *  {op:'class', id, add:[], remove:[]}
 *  {op:'remove', id}
 *  {op:'duplicate', id}
 *  {op:'insert', id, html}         chèn vào cuối phần tử id (thường là .stage)
 *  {op:'source', html}             thay toàn bộ file (hoàn tác)
 */
function applyOp(html, op) {
  if (op.op === 'source') return { html: op.html, selectId: null };
  const { list } = index(html);
  const el = list[op.id];
  if (!el) throw new Error('Không tìm thấy phần tử #' + op.id + ' (slide đã đổi? hãy tải lại)');
  const start = el.sourceCodeLocation.startOffset;

  switch (op.op) {
    case 'text': {
      const r = innerRange(el);
      if (!r || VOID.has(el.tagName)) throw new Error('Phần tử này không chứa chữ');
      if (op.expect != null && op.expect !== hash(srcText(el)))
        throw new Error('Chữ của khối này do script của slide tạo ra khi chạy, không lưu thẳng vào file được.');
      // icon gốc trong phần tử, theo thứ tự
      const icons = [];
      const walk = n => (n.childNodes || []).forEach(c => {
        if (c.tagName === 'i' && attrValue(c, 'data-i') !== null && c.sourceCodeLocation) {
          const [s, e] = outerRange(c); icons.push(html.slice(s, e));
        } else if (c.tagName) walk(c);
      });
      walk(el);
      let k = 0;
      const inner = String(op.html).replace(/<hp-icon[^>]*>\s*<\/hp-icon>/gi, () => icons[k++] || '');
      return { html: html.slice(0, r[0]) + inner + html.slice(r[1]), selectId: op.id };
    }
    case 'style': {
      const v = mergeStyle(attrValue(el, 'style'), op.set || {});
      return { html: setAttr(html, el, 'style', v || null), selectId: op.id };
    }
    case 'attr':
      return { html: setAttr(html, el, op.name, op.value === undefined ? null : op.value), selectId: op.id };
    case 'class': {
      const cls = new Set((attrValue(el, 'class') || '').split(/\s+/).filter(Boolean));
      (op.add || []).forEach(c => cls.add(c));
      (op.remove || []).forEach(c => cls.delete(c));
      return { html: setAttr(html, el, 'class', cls.size ? [...cls].join(' ') : null), selectId: op.id };
    }
    case 'remove': {
      let [s, e] = outerRange(el);
      // bỏ luôn khoảng trắng/xuống dòng ngay trước để không để lại dòng trống
      let s2 = s; while (s2 > 0 && /[ \t]/.test(html[s2 - 1])) s2--;
      if (html[s2 - 1] === '\n') s = s2 - 1;
      return { html: html.slice(0, s) + html.slice(e), selectId: null };
    }
    case 'duplicate': {
      const [s, e] = outerRange(el);
      let ls = s; while (ls > 0 && /[ \t]/.test(html[ls - 1])) ls--;
      const indent = html.slice(ls, s);
      let tag = html.slice(s, el.sourceCodeLocation.startTag.endOffset);
      // bản sao của khối dùng chung là khối riêng của slide này
      tag = tag.replace(/\s+data-shared\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, '');
      const copy = '\n' + indent + tag + html.slice(el.sourceCodeLocation.startTag.endOffset, e);
      const out = html.slice(0, e) + copy + html.slice(e);
      return { html: out, selectId: idAt(out, e + 1 + indent.length) };
    }
    case 'insert': {
      const r = innerRange(el);
      if (!r) throw new Error('Không chèn được vào phần tử này');
      let ls = start; while (ls > 0 && /[ \t]/.test(html[ls - 1])) ls--;
      const indent = html.slice(ls, start) + '  ';
      const at = r[1];
      const chunk = '\n' + indent + String(op.html).trim() + '\n' + html.slice(ls, start);
      // nếu trước thẻ đóng đã có xuống dòng + thụt lề thì chèn trước phần thụt lề đó
      let a = at; while (a > r[0] && /[ \t]/.test(html[a - 1])) a--;
      if (html[a - 1] === '\n') a--; else a = at;
      const out = html.slice(0, a) + chunk.replace(/\n[ \t]*$/, '') + html.slice(a);
      return { html: out, selectId: idAt(out, a + 1 + indent.length) };
    }
    default: throw new Error('Thao tác không hỗ trợ: ' + op.op);
  }
}

module.exports = { annotate, applyOp, outerOf, parseStyle, mergeStyle, index, hash, srcInfo, srcText, attrValue, setAttr, RUNTIME_ATTRS };
