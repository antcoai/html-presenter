// Khối dùng chung giữa các slide (header, footer, logo…): <div data-shared="chan-trang">…</div>.
//
// Mỗi slide vẫn giữ bản HTML đầy đủ của khối (file slide mở riêng, xuất PDF/PPTX/video vẫn đúng).
// Khi một bản đổi, các bản ở slide khác GIỐNG HỆT bản cũ được thay bằng bản mới; bản đã bị sửa
// riêng (khác bản cũ) thì để nguyên và báo lại, không đè mất.
'use strict';
const { index, hash, attrValue, setAttr, srcText } = require('./htmledit');

/** Dấu vân tay của khối: bỏ khác biệt khoảng trắng/thụt lề. */
const sig = text => hash(String(text).replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim());

const classOf = el => (attrValue(el, 'class') || '').split(/\s+/);
/** Khung slide: .stage, không có thì phần tử đầu tiên trong <body>. */
function stageOf(list) { return list.find(el => classOf(el).includes('stage')) || list[0] || null; }

/** key → { el, id, start, end, text, sig } (bản đầu tiên nếu một slide có nhiều bản cùng tên) */
function blocks(html) {
  const { list } = index(html), out = new Map();
  list.forEach((el, id) => {
    const k = attrValue(el, 'data-shared');
    if (!k || out.has(k)) return;
    const l = el.sourceCodeLocation, text = html.slice(l.startOffset, l.endOffset);
    out.set(k, { el, id, start: l.startOffset, end: l.endOffset, text, sig: sig(text) });
  });
  return out;
}

const replaceBlock = (html, b, text) => html.slice(0, b.start) + text + html.slice(b.end);

/** Xoá khối (và khoảng trắng đầu dòng + xuống dòng ngay trước, như thao tác remove). */
function removeBlock(html, b) {
  let s = b.start, s2 = s;
  while (s2 > 0 && /[ \t]/.test(html[s2 - 1])) s2--;
  if (html[s2 - 1] === '\n') s = s2 - 1;
  return html.slice(0, s) + html.slice(b.end);
}

/** Chèn khối vào cuối khung slide, thụt lề như các con khác. */
function appendToStage(html, text) {
  const { list } = index(html), st = stageOf(list);
  if (!st || !st.sourceCodeLocation.endTag) throw new Error('Slide không có khung .stage để chèn khối chung');
  const close = st.sourceCodeLocation.endTag.startOffset;
  let ls = st.sourceCodeLocation.startOffset; while (ls > 0 && /[ \t]/.test(html[ls - 1])) ls--;
  const indent = html.slice(ls, st.sourceCodeLocation.startOffset) + '  ';
  let a = close; while (a > 0 && /[ \t]/.test(html[a - 1])) a--;
  if (html[a - 1] === '\n') return html.slice(0, a - 1) + '\n' + indent + text + html.slice(a - 1);
  return html.slice(0, close) + '\n' + indent + text + '\n' + html.slice(close);
}

/**
 * Sau khi một slide đổi từ `before` thành `after`: với mỗi khối chung bị đổi, tính bản mới cho
 * slide khác. others: [{file, html}] → { changes: [{file, html}], skipped: [{file, key}] }
 */
function propagate(before, after, others) {
  const bo = blocks(before), ba = blocks(after);
  const cur = new Map(others.map(o => [o.file, o.html]));
  const skipped = [], dirty = new Set();
  for (const [k, nb] of ba) {
    const ob = bo.get(k);
    if (!ob || ob.sig === nb.sig) continue;            // khối mới gắn hoặc không đổi
    for (const [f, h] of cur) {
      const b = blocks(h).get(k);
      if (!b || b.sig === nb.sig) continue;
      if (b.sig !== ob.sig) { skipped.push({ file: f, key: k }); continue; }
      cur.set(f, replaceBlock(h, b, nb.text)); dirty.add(f);
    }
  }
  return { changes: [...dirty].map(f => ({ file: f, html: cur.get(f) })), skipped };
}

/** Tên khối chưa dùng: base, base-2, … */
function freeKey(base, used) {
  base = String(base || 'khoi-chung').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'khoi-chung';
  let k = base, n = 1;
  while (used.has(k)) k = `${base}-${++n}`;
  return k;
}

/** Các con trực tiếp của khung slide, trừ ghi chú/script/style. */
function stageChildren(html) {
  const { list } = index(html), st = stageOf(list);
  if (!st) return [];
  return st.childNodes.filter(c => c.tagName && c.sourceCodeLocation && !['script', 'style', 'template', 'aside'].includes(c.tagName))
    .map(el => { const l = el.sourceCodeLocation, text = html.slice(l.startOffset, l.endOffset); return { el, text, sig: sig(text) }; });
}

/** Mô tả ngắn của khối để hiện cho người dùng. */
function label(el) {
  const t = srcText(el);
  if (t) return t.length > 48 ? t.slice(0, 47) + '…' : t;
  const c = classOf(el).filter(Boolean);
  return '<' + el.tagName + (c.length ? '.' + c.join('.') : '') + '>';
}

module.exports = { sig, blocks, replaceBlock, removeBlock, appendToStage, propagate, freeKey, stageOf, stageChildren, label, setAttr };
