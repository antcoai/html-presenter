// Đọc assets/config.js (window.DECK = {...}; window.SLIDES = [...]) như DỮ LIỆU, không chạy mã:
// gói slide có thể do người khác gửi tới, mà vm của Node không phải hộp cát an toàn.
'use strict';

function parseLiteral(src, start) {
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
      let s = str();
      for (;;) { ws(); if (src[i] !== '+') return s; i++; ws(); if (!/["'`]/.test(src[i])) fail(); s += str(); }
    }
    const m = /^(?:true|false|null|undefined|-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?![\w$])/i.exec(src.slice(i, i + 40));
    if (!m) fail();
    i += m[0].length;
    return m[0] === 'undefined' ? undefined : JSON.parse(m[0].replace(/^(-?)\./, '$10.').replace(/\.$/, '').replace(/\.e/i, 'e'));
  };
  return value(0);
}

/** → { DECK, SLIDES } (thiếu thì undefined) */
function readConfig(code) {
  const out = {};
  for (const name of ['DECK', 'SLIDES']) {
    const m = new RegExp(`(?:^|[;\\n\\r}])[ \\t]*(?:window\\.|self\\.)${name}\\s*=(?!=)`).exec(code);
    if (m) out[name] = parseLiteral(code, m.index + m[0].length);
  }
  return out;
}
module.exports = { readConfig };
