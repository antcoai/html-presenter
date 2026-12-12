// Bộ tạo mã QR thuần Node.js (ISO/IEC 18004, Byte mode, ECC mức L, phiên bản 1–6).
'use strict';

// [version, size, totalDataCodewords, eccPerBlock, numBlocks, alignmentCenters]
const VERSIONS = [
  null,
  [1, 21, 19, 7, 1, []],
  [2, 25, 34, 10, 1, [6, 18]],
  [3, 29, 55, 15, 1, [6, 22]],
  [4, 33, 80, 20, 1, [6, 26]],
  [5, 37, 108, 26, 1, [6, 30]],
  [6, 41, 136, 18, 2, [6, 34]],
];

const FMT_L = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let v = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = v;
    LOG[v] = i;
    v <<= 1;
    if (v & 0x100) v ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
}

function rsGenPoly(deg) {
  let g = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      next[j] ^= g[j];
      next[j + 1] ^= gfMul(g[j], EXP[i]);
    }
    g = next;
  }
  return g;
}

function rsEncode(data, eccLen) {
  const gen = rsGenPoly(eccLen);
  const res = new Uint8Array(data.length + eccLen);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j++) {
      res[i + j] ^= gfMul(gen[j], factor);
    }
  }
  return res.slice(data.length);
}

function encodeCodewords(bytes) {
  const ver = VERSIONS.find((v, i) => i > 0 && bytes.length <= v[2] - 2);
  if (!ver) throw new Error('Chuỗi quá dài cho mã QR (tối đa 134 byte).');
  const [, size, totalData, eccPerBlock, blocks, align] = ver;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalData * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k];
    data.push(b);
  }
  const pads = [0xec, 0x11];
  for (let p = 0; data.length < totalData; p++) data.push(pads[p % 2]);

  const blkSize = totalData / blocks;
  const dataBlocks = [];
  const eccBlocks = [];
  for (let b = 0; b < blocks; b++) {
    const slice = Uint8Array.from(data.slice(b * blkSize, (b + 1) * blkSize));
    dataBlocks.push(slice);
    eccBlocks.push(rsEncode(slice, eccPerBlock));
  }

  const out = [];
  for (let i = 0; i < blkSize; i++) for (let b = 0; b < blocks; b++) out.push(dataBlocks[b][i]);
  for (let i = 0; i < eccPerBlock; i++) for (let b = 0; b < blocks; b++) out.push(eccBlocks[b][i]);
  return { ver: ver[0], size, align, codewords: out };
}

function buildBaseGrid(ver, size, align) {
  const grid = Array.from({ length: size }, () => new Int8Array(size)); // 0=unset, 1=light, 2=dark
  const fn = Array.from({ length: size }, () => new Uint8Array(size));
  const set = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    grid[r][c] = dark ? 2 : 1;
    fn[r][c] = 1;
  };

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const dark = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        set(r0 + dr, c0 + dc, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (const r0 of align) {
    for (const c0 of align) {
      if (fn[r0][c0]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          set(r0 + dr, c0 + dc, dark);
        }
      }
    }
  }

  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  set(4 * ver + 9, 8, true);

  // Reserve format info cells
  for (let i = 0; i <= 8; i++) {
    if (!fn[8][i]) fn[8][i] = 1;
    if (!fn[i][8]) fn[i][8] = 1;
  }
  for (let i = size - 8; i < size; i++) {
    if (!fn[8][i]) fn[8][i] = 1;
    if (i > size - 8 && !fn[i][8]) fn[i][8] = 1;
  }

  return { grid, fn };
}

function placeData(grid, fn, size, codewords) {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = up ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (fn[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        grid[r][c] = bit ? 2 : 1;
      }
    }
    up = !up;
  }
}

function maskCond(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
    case 6: return (((r * c) % 2 + (r * c) % 3) % 2) === 0;
    case 7: return (((r + c) % 2 + (r * c) % 3) % 2) === 0;
    default: return false;
  }
}

function writeFormat(mat, size, mask) {
  const fmt = FMT_L[mask];
  const bit = i => (fmt >>> i) & 1;
  const p1 = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  for (let i = 0; i < 15; i++) {
    const v = bit(14 - i);
    mat[p1[i][0]][p1[i][1]] = v;
  }
  for (let i = 0; i < 7; i++) mat[size - 1 - i][8] = bit(14 - i);
  for (let i = 0; i < 8; i++) mat[8][size - 8 + i] = bit(7 - i);
}

function penalty(mat, size) {
  let score = 0;
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (mat[r][c] === mat[r][c - 1]) run++;
      else { if (run >= 5) score += 3 + (run - 5); run = 1; }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (mat[r][c] === mat[r - 1][c]) run++;
      else { if (run >= 5) score += 3 + (run - 5); run = 1; }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = mat[r][c];
      if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3;
    }
  }
  return score;
}

function qrMatrix(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  const { ver, size, align, codewords } = encodeCodewords(bytes);
  const { grid, fn } = buildBaseGrid(ver, size, align);
  placeData(grid, fn, size, codewords);

  let bestMat = null, bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const mat = Array.from({ length: size }, (_, r) =>
      Uint8Array.from({ length: size }, (__, c) => {
        const dark = grid[r][c] === 2;
        return fn[r][c] ? (dark ? 1 : 0) : (maskCond(mask, r, c) ? (dark ? 0 : 1) : (dark ? 1 : 0));
      })
    );
    writeFormat(mat, size, mask);
    const sc = penalty(mat, size);
    if (sc < bestScore) { bestScore = sc; bestMat = mat; }
  }
  return bestMat;
}

function qrSvg(text, margin = 4) {
  const mat = qrMatrix(text);
  const n = mat.length;
  const total = n + margin * 2;
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) d += `M${c + margin},${r + margin}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" style="stroke:none;stroke-width:0;fill:none"><rect width="${total}" height="${total}" fill="#fff" style="fill:#fff;stroke:none"/><path d="${d}" fill="#000" style="fill:#000;stroke:none"/></svg>`;
}

module.exports = { qrMatrix, qrSvg };
