// Đọc assets/config.js (window.DECK = {...}; window.SLIDES = [...]) như DỮ LIỆU, không chạy mã:
// gói slide có thể do người khác gửi tới, mà vm của Node không phải hộp cát an toàn.
'use strict';

function parseLiteral(src, start) { return parseAt(src, start).value; }
/** → { value, end }: end = vị trí ngay sau giá trị. */
function parseAt(src, start) {
  let i = start;
  const fail = () => { throw new Error('chỉ nhận dữ liệu thuần (chữ, số, danh sách) ở vị trí ' + i); };
  const ws = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; }
      else if (src.startsWith('/*', i)) { const e = src.indexOf('*/', i); if (e < 0) fail(); i = e + 2; }
      else return;
    }
  };
  const str = () => {
    const q = src[i++]; let out = '';
    while (src[i] !== q) {
      if (i >= src.length || (q !== '`' && src[i] === '\n') || (q === '`' && src.startsWith('${', i))) fail();
      if (src[i] !== '\\') { out += src[i++]; continue; }
      const c = src[++i]; i++;
      if (c === 'u' || c === 'x') {
        const m = (c === 'x' ? /^[0-9a-f]{2}/i : /^(?:\{([0-9a-f]{1,6})\}|[0-9a-f]{4})/i).exec(src.slice(i, i + 9));
        if (!m) fail();
        out += String.fromCodePoint(parseInt(m[1] || m[0], 16)); i += m[0].length;
      } else out += ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0', '\n': '' })[c] ?? c;
    }
    i++;
    return out;
  };
  const key = () => { if (/["'`]/.test(src[i])) return str(); const m = /^[\w$]+/.exec(src.slice(i, i + 80)); if (!m) fail(); i += m[0].length; return m[0]; };
  const value = depth => {
    if (depth > 30) fail();
    ws();
    const c = src[i];
    if (c === '{' || c === '[') {
      i++; const arr = c === '[', end = arr ? ']' : '}', pairs = [], list = [];
      for (;;) {
        ws();
        if (src[i] === end) { i++; break; }
        if (arr) list.push(value(depth + 1));
        else { const k = key(); ws(); if (src[i++] !== ':') { i--; fail(); } pairs.push([k, value(depth + 1)]); }
        ws();
        if (src[i] === ',') i++; else if (src[i] !== end) fail();
      }
      return arr ? list : Object.fromEntries(pairs);
    }
    if (c === '"' || c === "'" || c === '`') {
      let s = str(), after = i;
      for (;;) { ws(); if (src[i] !== '+') { i = after; return s; } i++; ws(); if (!/["'`]/.test(src[i])) fail(); s += str(); after = i; }
    }
    const m = /^(?:true|false|null|undefined|-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?![\w$])/i.exec(src.slice(i, i + 40));
    if (!m) fail();
    i += m[0].length;
    return m[0] === 'undefined' ? undefined : JSON.parse(m[0].replace(/^(-?)\./, '$10.').replace(/\.$/, '').replace(/\.e/i, 'e'));
  };
  const v = value(0);
  return { value: v, end: i };
}

const assignRe = name => new RegExp(`(?:^|[;\\n\\r}])[ \\t]*(?:window\\.|self\\.)${name}\\s*=(?!=)`);

/** → { DECK, SLIDES } (thiếu thì undefined) */
function readConfig(code) {
  const out = {};
  for (const name of ['DECK', 'SLIDES']) {
    const m = assignRe(name).exec(code);
    if (m) out[name] = parseLiteral(code, m.index + m[0].length);
  }
  return out;
}

/**
 * Đặt DECK[key] = value (chữ) trong mã config.js, chỉ thay đúng giá trị đó: phần còn lại
 * (chú thích, căn lề, SLIDES) giữ nguyên. value null/'' → xoá khoá.
 */
function setDeckValue(code, key, value) {
  if (!/^[A-Za-z_$][\w$]*$/.test(key)) throw new Error('Tên khoá không hợp lệ: ' + key);
  const m = assignRe('DECK').exec(code);
  if (!m) throw new Error('assets/config.js không có window.DECK = {...}');
  let i = m.index + m[0].length;
  while (/\s/.test(code[i])) i++;
  if (code[i] !== '{') throw new Error('window.DECK phải là một đối tượng {...}');
  const open = i, end = parseAt(code, open).end;      // end: ngay sau dấu }
  // duyệt các cặp key: value ở cấp ngoài cùng
  const skip = j => {
    for (;;) {
      while (j < end && /\s/.test(code[j])) j++;
      if (code.startsWith('//', j)) { while (j < end && code[j] !== '\n') j++; }
      else if (code.startsWith('/*', j)) j = code.indexOf('*/', j) + 2;
      else return j;
    }
  };
  let hit = null, j = open + 1, lastVe = null;
  for (;;) {
    j = skip(j);
    if (j >= end - 1 || code[j] === '}') break;
    const from = j;
    let name;
    if (/["'`]/.test(code[j])) { const r = parseAt(code, j); name = r.value; j = r.end; }
    else { const km = /^[\w$]+/.exec(code.slice(j, j + 80)); name = km[0]; j += name.length; }
    j = skip(j); j++;                                   // dấu :
    const vs = skip(j), r = parseAt(code, vs);
    let ve = r.end; while (ve > vs && /\s/.test(code[ve - 1])) ve--;   // parseAt ăn cả khoảng trắng sau chuỗi
    if (name === key) { hit = { from, vs, ve }; break; }
    lastVe = ve;
    j = skip(r.end); if (code[j] === ',') j++;
  }
  const body = code.slice(open, end);
  const lit = JSON.stringify(String(value ?? ''));
  if (hit) {
    if (value == null || value === '') {
      // xoá cả "key: value," (và dấu phẩy theo sau nếu có)
      let e = hit.ve; const tail = /^\s*,/.exec(code.slice(e)); if (tail) e += tail[0].length;
      let s = hit.from; while (s > open + 1 && /[ \t]/.test(code[s - 1])) s--;
      if (code[s - 1] === '\n') s--;
      return code.slice(0, s) + code.slice(e);
    }
    return code.slice(0, hit.vs) + lit + code.slice(hit.ve);
  }
  if (value == null || value === '') return code;
  const inner = body.slice(1, -1);
  const indent = (/\n([ \t]+)\S/.exec(inner) || [, '  '])[1];
  if (lastVe == null) return code.slice(0, open + 1) + '\n' + indent + key + ': ' + lit + '\n' + code.slice(open + 1).replace(/^[ \t]*\n?/, '');
  let at = lastVe, sep = ',';
  const comma = /^\s*,/.exec(code.slice(at)); if (comma) { at += comma[0].length; sep = ''; }
  return code.slice(0, at) + sep + '\n' + indent + key + ': ' + lit + code.slice(at);
}
module.exports = { readConfig, setDeckValue };
