// Dựng slide HTML chuẩn 1920×1080 cho cả 16 bố cục dùng chung của OpenDeck từ JSON gọn (hoặc Markdown fallback).
// Dùng chung cho: Chế độ Web AI miễn phí (Copy Prompt ↔ Dán kết quả) và Dựng nhanh từ dàn ý.
'use strict';
const fs = require('fs');
const path = require('path');
const { loadDeck } = require('../lib/deck');
const { checkSlide } = require('./guard');
const { newDeckDir, slug } = require('./prompt');
const skills = require('./skills');

const LAYOUTS = [
  { id: 'bia', label: 'Trang bìa', desc: 'Mở đầu bài trình bày' },
  { id: 'muc-luc', label: 'Mục lục', desc: 'Tóm tắt 3–5 phần chính' },
  { id: 'chuyen-phan', label: 'Chuyển phần', desc: 'Ngắt chương lớn' },
  { id: 'ba-the', label: 'Các thẻ ý chính', desc: '2–4 thẻ có icon nổi bật' },
  { id: 'so-lieu', label: 'Số liệu nổi bật', desc: '2–4 con số lớn + nhận xét' },
  { id: 'so-sanh', label: 'So sánh 2 cột', desc: 'Hiện tại vs Đề xuất / A vs B' },
  { id: 'quy-trinh', label: 'Quy trình từng bước', desc: '3–5 bước thực hiện' },
  { id: 'lo-trinh', label: 'Lộ trình thời gian', desc: 'Các mốc thời gian & kết quả' },
  { id: 'bang', label: 'Bảng so sánh', desc: 'Bảng dữ liệu & phương án nổi bật' },
  { id: 'bieu-do-cot', label: 'Biểu đồ cột', desc: 'So sánh giá trị theo cột' },
  { id: 'bieu-do-duong', label: 'Biểu đồ đường', desc: 'Xu hướng tăng/giảm theo thời gian' },
  { id: 'bieu-do-tron', label: 'Biểu đồ tròn', desc: 'Tỉ trọng / cơ cấu phần trăm' },
  { id: 'anh-chu', label: 'Ảnh và chữ', desc: 'Khung ảnh bên trái + nội dung bên phải' },
  { id: 'trich-dan', label: 'Trích dẫn', desc: 'Câu nói đắt giá + tác giả' },
  { id: 'tuyen-bo', label: 'Tuyên bố ngắn', desc: 'Một thông điệp trọng tâm lớn' },
  { id: 'cam-on', label: 'Cảm ơn & Liên hệ', desc: 'Kết thúc bài trình bày' },
];

const ICONS = new Set(['target', 'zap', 'shield', 'spark', 'check', 'chart', 'users', 'clock', 'camera', 'award', 'rocket', 'layers', 'globe', 'heart', 'compass', 'star']);
const ICON_COLORS = ['c-mint', 'c-clay', 'c-sky', 'c-gold'];
const DEFAULT_ICONS = ['target', 'zap', 'shield', 'spark'];
const DONUT_COLORS = ['var(--em)', 'var(--gold)', 'var(--c3,var(--sky))', 'var(--clay,var(--em))'];

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const safeIcon = (ic, idx = 0) => {
  const c = String(ic || '').trim().toLowerCase();
  return ICONS.has(c) || /^[a-z][a-z0-9-]{1,20}$/.test(c) ? c : DEFAULT_ICONS[idx % DEFAULT_ICONS.length];
};
/** Escape toàn bộ HTML trước, rồi chỉ chuyển **từ** hoặc *từ* thành <em>từ</em>. */
const em = s => esc(s).replace(/\*\*([^*]+)\*\*/g, '<em>$1</em>').replace(/\*([^*]+)\*/g, '<em>$1</em>');
const numOf = v => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const m = String(v ?? '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 0;
};
const decOf = n => (Number.isInteger(n) ? 0 : Math.min(2, (String(n).split('.')[1] || '').length));

function wrapDoc(title, sectionHtml, { dark = false, nofoot = false } = {}) {
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title || 'Slide')}</title>
<link rel="stylesheet" href="../assets/deck.css">
<script src="../assets/config.js"></script><script src="../assets/deck.js"></script>
</head>
<body>
<div id="fit">${sectionHtml}</div>
</body>
</html>\n`;
}

function asArray(v) { return Array.isArray(v) ? v : []; }

function renderSection(spec = {}, index = 0) {
  let layout = String(spec.layout || spec.type || '').trim().toLowerCase();
  if (!LAYOUTS.some(l => l.id === layout)) {
    layout = asArray(spec.items || spec.bullets).length ? 'ba-the' : 'tuyen-bo';
  }
  const title = String(spec.title || spec.heading || `Slide ${index + 1}`).trim();
  const lead = String(spec.lead || spec.subtitle || spec.desc || '').trim();
  const kicker = String(spec.kicker || '').trim();

  if (layout === 'bia') {
    const pill = spec.kicker || spec.pill || 'Trình bày';
    return `<section class="stage dark l-bia" data-nofoot>
  <div class="wrap">
    <span class="pill" data-a="pop">${esc(pill)}</span>
    <h1 class="h1" data-a="words" style="--d:2">${em(title)}</h1>
    <p class="lead" data-a="up" style="--d:7"${lead ? '' : ' data-cfg="subtitle"'}>${esc(lead || 'Tóm tắt ngắn gọn chủ đề buổi trình bày')}</p>
  </div>
  <div class="meta" data-a="up" style="--d:9">
    <div class="t-sm">Đơn vị trình bày<b data-cfg="org">${esc(spec.org || '')}</b></div>
    <div class="t-sm">Thời gian<b data-cfg="date">${esc(spec.date || '')}</b></div>
    <div class="t-sm">Địa điểm<b data-cfg="place">${esc(spec.place || '')}</b></div>
  </div>
</section>`;
  }

  if (layout === 'cam-on') {
    const pill = spec.kicker || spec.pill || 'Trao đổi, góp ý';
    return `<section class="stage dark l-camon" data-nofoot>
  <div class="wrap">
    <span class="pill" data-a="pop">${esc(pill)}</span>
    <h2 class="h1" data-a="words" style="--d:2">${em(title || 'Trân trọng *cảm ơn!*')}</h2>
    <p class="lead" data-a="up" style="--d:6">${esc(lead || 'Rất mong nhận được câu hỏi và ý kiến đóng góp từ quý vị.')}</p>
  </div>
  <div class="meta" data-a="up" style="--d:8"><div class="t-sm">Liên hệ<b data-cfg="contact">${esc(spec.contact || '')}</b></div></div>
</section>`;
  }

  if (layout === 'chuyen-phan') {
    const no = spec.number || spec.no || String(index + 1).padStart(2, '0');
    return `<section class="stage dark l-phan">
  <div class="wrap">
    <div class="no" data-a="zoom">${esc(no)}</div>
    <h1 class="h1" data-a="words" style="--d:2">${em(title)}</h1>
    ${lead ? `<p class="lead" data-a="up" style="--d:6">${esc(lead)}</p>` : ''}
  </div>
</section>`;
  }

  if (layout === 'muc-luc') {
    const items = asArray(spec.items || spec.bullets).slice(0, 5);
    const list = (items.length ? items : [{ title: 'Phần thứ nhất', desc: 'Nội dung trọng tâm' }]).map((it, i) => {
      const o = typeof it === 'string' ? { title: it, desc: '' } : (it || {});
      return `<div class="ag" data-a="left" style="--d:${3 + i * 2}"><div class="n">${String(i + 1).padStart(2, '0')}</div><div><div class="t">${esc(o.title || o.name || `Phần ${i + 1}`)}</div>${o.desc || o.text ? `<div class="s">${esc(o.desc || o.text)}</div>` : ''}</div></div>`;
    }).join('\n    ');
    return `<section class="stage l-mucluc">
  <div class="side">
    <h2 class="h1" data-a="words">${em(title || 'Nội dung *trình bày*')}</h2>
    ${lead ? `<p class="lead" data-a="up" style="--d:4">${esc(lead)}</p>` : ''}
  </div>
  <div class="agenda">
    ${list}
  </div>
</section>`;
  }

  if (layout === 'ba-the') {
    const items = asArray(spec.items || spec.cards || spec.bullets).slice(0, 4);
    const arr = items.length ? items : [{ title: title, desc: lead || 'Nội dung chính của phần này.' }];
    const gClass = arr.length === 2 ? 'g2' : arr.length >= 4 ? 'g4' : 'g3';
    const cards = arr.map((it, i) => {
      const o = typeof it === 'string' ? { title: it, desc: '' } : (it || {});
      const ic = safeIcon(o.icon, i);
      const col = ICON_COLORS[i % ICON_COLORS.length];
      return `<div class="card" data-a="rise" style="--d:${4 + i * 2}"><div class="ico lg ${col}"><i data-i="${ic}"></i></div><div class="t-lg">${esc(o.title || o.name || `Ý ${i + 1}`)}</div>${o.desc || o.text ? `<p class="t-md">${esc(o.desc || o.text)}</p>` : ''}</div>`;
    }).join('\n    ');
    return `<section class="stage l-the">
  ${kicker ? `<div class="kicker" data-a="fade">${esc(kicker)}</div>` : ''}
  <div class="head">
    <h2 class="h2" data-a="words">${em(title)}</h2>
    ${lead ? `<p class="lead" data-a="up" style="--d:4">${esc(lead)}</p>` : ''}
  </div>
  <div class="cards grid ${gClass}">
    ${cards}
  </div>
</section>`;
  }

  if (layout === 'so-lieu') {
    const stats = asArray(spec.stats || spec.metrics || spec.items).slice(0, 4);
    const arr = stats.length ? stats : [{ value: 100, suffix: '%', label: lead || 'Chỉ số trọng tâm' }];
    const nums = arr.map((st, i) => {
      const o = typeof st === 'string' ? { value: numOf(st), suffix: '', label: st } : (st || {});
      const val = numOf(o.value ?? o.number ?? o.count);
      const dec = decOf(val);
      const pre = o.prefix ? ` data-prefix="${esc(o.prefix)}"` : '';
      const suf = o.suffix ? `<small>${esc(o.suffix)}</small>` : '';
      return `<div class="num" data-a="up" style="--d:${3 + i}"><div class="big-num"><span data-count="${val}"${dec ? ` data-dec="${dec}"` : ''}${pre} data-delay="${3 + i}"></span>${suf}</div><div class="lbl">${esc(o.label || o.title || '')}</div></div>`;
    }).join('\n    ');
    const ins = spec.insight || lead;
    return `<section class="stage l-solieu">
  ${kicker ? `<div class="kicker" data-a="fade">${esc(kicker)}</div>` : ''}
  <div class="head">
    <h2 class="h2" data-a="words">${em(title)}</h2>
  </div>
  <div class="nums" style="grid-template-columns:repeat(${arr.length},1fr)">
    ${nums}
  </div>
  ${ins ? `<div class="insight" data-a="mask" style="--d:9"><i data-i="spark"></i><span>${esc(ins)}</span></div>` : ''}
</section>`;
  }

  if (layout === 'so-sanh') {
    const left = spec.left || { title: 'Hiện tại', items: asArray(spec.leftItems) };
    const right = spec.right || { title: 'Đề xuất', items: asArray(spec.rightItems) };
    const ul = arr => (asArray(arr).length ? asArray(arr) : ['Điểm chính']).slice(0, 5).map(x => `<li><span>${esc(typeof x === 'string' ? x : (x.title || x.text || ''))}</span></li>`).join('');
    return `<section class="stage l-sosanh">
  ${kicker ? `<div class="kicker" data-a="fade">${esc(kicker)}</div>` : ''}
  <div class="head">
    <h2 class="h2" data-a="words">${em(title)}</h2>
  </div>
  <div class="vs">
    <div class="pane a" data-a="left" style="--d:3"><div class="t-xl">${esc(left.title || 'Hiện tại')}</div><ul class="ticks">${ul(left.items || left.points)}</ul></div>
    <div class="pane b" data-a="right" style="--d:5"><div class="t-xl">${esc(right.title || 'Đề xuất')}</div><ul class="ticks">${ul(right.items || right.points)}</ul></div>
  </div>
</section>`;
  }

  if (layout === 'quy-trinh') {
    const steps = asArray(spec.steps || spec.items).slice(0, 5);
    const arr = steps.length ? steps : [{ title: 'Bước 1', desc: lead || 'Thực hiện' }];
    const html = arr.map((st, i) => {
      const o = typeof st === 'string' ? { title: st, desc: '' } : (st || {});
      return `<div class="st" data-a="tilt" style="--d:${4 + i * 2}"><div class="n">${i + 1}</div><div class="t-lg">${esc(o.title || o.name || `Bước ${i + 1}`)}</div>${o.desc || o.text ? `<p class="t-md">${esc(o.desc || o.text)}</p>` : ''}</div>`;
    }).join('\n    ');
    return `<section class="stage l-quytrinh">
  ${kicker ? `<div class="kicker" data-a="fade">${esc(kicker)}</div>` : ''}
  <div class="head">
    <h2 class="h2" data-a="words">${em(title)}</h2>
    ${lead ? `<p class="lead" data-a="up" style="--d:4">${esc(lead)}</p>` : ''}
  </div>
  <div class="steps" style="grid-template-columns:repeat(${arr.length},1fr)">
    ${html}
  </div>
</section>`;
  }

  if (layout === 'lo-trinh') {
    const items = asArray(spec.milestones || spec.items || spec.steps).slice(0, 5);
    const arr = items.length ? items : [{ when: 'Giai đoạn 1', title: 'Khởi động', desc: lead || 'Triển khai kế hoạch' }];
    const html = arr.map((ms, i) => {
      const o = typeof ms === 'string' ? { when: `Mốc ${i + 1}`, title: ms, desc: '' } : (ms || {});
      return `<div class="ms" data-a="up" style="--d:${4 + i * 3}"><div class="when">${esc(o.when || o.time || `Mốc ${i + 1}`)}</div><div class="t-lg">${esc(o.title || o.name || '')}</div>${o.desc || o.text ? `<p class="t-md">${esc(o.desc || o.text)}</p>` : ''}</div>`;
    }).join('\n    ');
    return `<section class="stage l-lotrinh">
  ${kicker ? `<div class="kicker" data-a="fade">${esc(kicker)}</div>` : ''}
  <div class="head">
    <h2 class="h2" data-a="words">${em(title)}</h2>
    ${lead ? `<p class="lead" data-a="up" style="--d:4">${esc(lead)}</p>` : ''}
  </div>
  <div class="line" data-a="wipe" style="--d:3"></div>
  <div class="road" style="grid-template-columns:repeat(${arr.length},1fr)">
    ${html}
  </div>
</section>`;
  }

  if (layout === 'bang') {
    const headers = asArray(spec.headers).slice(0, 6);
    const rows = asArray(spec.rows).slice(0, 7);
    const hl = Number.isInteger(spec.highlightRow) ? spec.highlightRow : -1;
    const ths = (headers.length ? headers : ['Hạng mục', 'Mô tả']).map(h => `<th>${esc(h)}</th>`).join('');
    const trs = (rows.length ? rows : [['Phương án chính', lead || 'Đạt mục tiêu']]).map((row, rIdx) => {
      const cells = asArray(row).map(c => `<td>${esc(c)}</td>`).join('');
      return `<tr${rIdx === hl ? ' class="hot"' : ''}>${cells}</tr>`;
    }).join('\n      ');
    return `<section class="stage l-bang">
  ${kicker ? `<div class="kicker" data-a="fade">${esc(kicker)}</div>` : ''}
  <div class="head"><h2 class="h2" data-a="words">${em(title)}</h2></div>
  <div class="tblw" data-a="up" style="--d:3">
    <table class="tbl">
      <tr>${ths}</tr>
      ${trs}
    </table>
  </div>
</section>`;
  }

  if (layout === 'bieu-do-cot') {
    const bars = asArray(spec.bars || spec.items).slice(0, 7);
    const arr = bars.length ? bars : [{ label: 'Kỳ 1', value: 50 }, { label: 'Kỳ 2', value: 100, hot: true }];
    const vals = arr.map(b => Math.max(0, numOf(b.value ?? b.val)));
    const max = Math.max(...vals, 1);
    const maxIdx = vals.indexOf(Math.max(...vals));
    const hasHot = arr.some(b => b.hot);
    const cols = arr.map((b, i) => {
      const v = vals[i];
      const h = Math.max(8, Math.round((v / max) * 86));
      const hot = b.hot || (!hasHot && i === maxIdx);
      return `<div class="cbar${hot ? ' hot' : ''}" style="--h:${h}%;--d:${4 + i * 2}"><div class="track"><div class="fill"></div><b>${esc(b.display || b.value || v)}</b></div><span>${esc(b.label || b.name || '')}</span></div>`;
    }).join('\n      ');
    const sideNum = numOf(spec.highlightNumber ?? vals[maxIdx]);
    return `<section class="stage l-cot">
  ${kicker ? `<div class="kicker" data-a="fade">${esc(kicker)}</div>` : ''}
  <div class="head"><h2 class="h2" data-a="words">${em(title)}</h2></div>
  <div class="chart" data-a="fade" style="--d:2"><div class="cols">
      ${cols}
  </div></div>
  <div class="side-note" data-a="right" style="--d:10">
    <div class="big-num"><span data-count="${sideNum}"${decOf(sideNum) ? ` data-dec="${decOf(sideNum)}"` : ''} data-delay="10"></span>${spec.highlightSuffix ? `<small>${esc(spec.highlightSuffix)}</small>` : ''}</div>
    <p class="t24">${esc(spec.sideNote || lead || 'Điểm nhấn quan trọng nhất từ biểu đồ.')}</p>
  </div>
  ${spec.source ? `<p class="note">Nguồn: ${esc(spec.source)}</p>` : ''}
</section>`;
  }

  if (layout === 'bieu-do-duong') {
    const pts = asArray(spec.points || spec.items).slice(0, 12);
    const arr = pts.length >= 2 ? pts : [{ label: 'T1', value: 20 }, { label: 'T2', value: 45 }, { label: 'T3', value: 85 }];
    const vals = arr.map(p => numOf(p.value ?? p.val));
    const plans = arr.map(p => (p.plan !== undefined ? numOf(p.plan) : null));
    const allNums = [...vals, ...plans.filter(x => x !== null)];
    const min = Math.min(...allNums, 0), max = Math.max(...allNums, 1), span = Math.max(1, max - min);
    const xy = (i, v) => [
      Math.round((i / Math.max(1, arr.length - 1)) * 980),
      Math.round(390 - ((v - min) / span) * 350),
    ];
    const coords = vals.map((v, i) => xy(i, v));
    const dMain = coords.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
    const hasPlan = plans.every(x => x !== null);
    const dPlan = hasPlan ? plans.map((v, i) => xy(i, v)).map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('') : '';
    const last = coords[coords.length - 1];
    const xLabels = arr.map((p, i) => {
      const x = Math.round((i / Math.max(1, arr.length - 1)) * 980);
      const anc = i === 0 ? '' : i === arr.length - 1 ? ' text-anchor="end"' : ' text-anchor="middle"';
      return `<text x="${x}" y="446"${anc}>${esc(p.label || '')}</text>`;
    }).join('');
    const sideNum = numOf(spec.highlightNumber ?? vals[vals.length - 1]);
    return `<section class="stage l-duong">
  ${kicker ? `<div class="kicker" data-a="fade">${esc(kicker)}</div>` : ''}
  <div class="head"><h2 class="h2" data-a="words">${em(title)}</h2></div>
  <div class="chart" data-a="fade" style="--d:2">
    <svg class="plot" viewBox="0 0 980 460" preserveAspectRatio="none">
      <path class="gr" d="M0 400H980M0 270H980M0 140H980M0 10H980"/>
      ${dPlan ? `<path class="ln2" d="${dPlan}"/>` : ''}
      <path class="ln draw" style="--len:1400;--d:5" d="${dMain}"/>
      <circle class="pt" cx="${last[0]}" cy="${last[1]}" r="13"/>
      ${xLabels}
    </svg>
  </div>
  <div class="side-note" data-a="right" style="--d:10">
    <div class="big-num"><span data-count="${sideNum}"${decOf(sideNum) ? ` data-dec="${decOf(sideNum)}"` : ''} data-delay="10"></span>${spec.highlightSuffix ? `<small>${esc(spec.highlightSuffix)}</small>` : ''}</div>
    <p class="t24">${esc(spec.sideNote || lead || 'Xu hướng tăng trưởng qua các mốc thời gian.')}</p>
  </div>
  ${spec.source ? `<p class="note">Nguồn: ${esc(spec.source)}</p>` : ''}
</section>`;
  }

  if (layout === 'bieu-do-tron') {
    const slices = asArray(spec.slices || spec.items).slice(0, 4);
    const arr = slices.length ? slices : [{ label: 'Phần chính', value: 65 }, { label: 'Phần còn lại', value: 35 }];
    const rawVals = arr.map(s => Math.max(0, numOf(s.value ?? s.pct)));
    const total = rawVals.reduce((a, b) => a + b, 0) || 100;
    const pcts = rawVals.map(v => Math.round((v / total) * 100));
    // Điều chỉnh phần tử đầu để tổng luôn đúng 100
    const diff = 100 - pcts.reduce((a, b) => a + b, 0);
    pcts[0] = Math.max(0, pcts[0] + diff);
    let offset = 0;
    const arcs = pcts.map((v, i) => {
      const c = DONUT_COLORS[i % DONUT_COLORS.length];
      const tag = `<circle class="arc" cx="100" cy="100" r="86" pathLength="100" style="--c:${c};--v:${v};--o:${offset};--d:${3 + i * 3}"/>`;
      offset += v;
      return tag;
    }).join('\n      ');
    const legends = arr.map((s, i) => {
      const c = DONUT_COLORS[i % DONUT_COLORS.length];
      return `<div class="lgd" data-a="left" style="--c:${c};--d:${6 + i * 2}"><i></i><span>${esc(s.label || s.name || `Mục ${i + 1}`)}</span><b>${pcts[i]}%</b></div>`;
    }).join('\n    ');
    return `<section class="stage l-tron">
  ${kicker ? `<div class="kicker" data-a="fade">${esc(kicker)}</div>` : ''}
  <div class="head"><h2 class="h2" data-a="words">${em(title)}</h2></div>
  <svg class="donut" viewBox="0 0 200 200">
    <g transform="rotate(-90 100 100)">
      <circle class="bg" cx="100" cy="100" r="86" pathLength="100"/>
      ${arcs}
    </g>
  </svg>
  <div class="donut-mid" data-a="zoom" style="--d:5"><div class="big-num"><span data-count="${pcts[0]}" data-delay="5"></span><small>%</small></div><div class="lbl">${esc(arr[0].label || 'tỉ trọng lớn nhất')}</div></div>
  <div class="legend">
    ${legends}
  </div>
</section>`;
  }

  if (layout === 'anh-chu') {
    const items = asArray(spec.items || spec.bullets).slice(0, 4);
    const lis = items.map(x => `<li><span>${esc(typeof x === 'string' ? x : (x.title || x.text || ''))}</span></li>`).join('');
    return `<section class="stage l-anhchu">
  <div class="pic" data-a="wipe"><div class="ph"><i data-i="camera"></i></div></div>
  <div class="txt">
    ${kicker ? `<div class="kicker" data-a="fade">${esc(kicker)}</div>` : ''}
    <h2 class="h2" data-a="words" style="--d:2">${em(title)}</h2>
    ${lead ? `<p class="lead" data-a="up" style="--d:6">${esc(lead)}</p>` : ''}
    ${lis ? `<div data-a="up" style="--d:8"><ul class="ticks">${lis}</ul></div>` : ''}
  </div>
</section>`;
  }

  if (layout === 'trich-dan') {
    const quote = spec.quote || title;
    const author = spec.author || 'Tác giả';
    const role = spec.role || lead || '';
    return `<section class="stage dark l-trichdan">
  <div class="wrap">
    <div class="mk" data-a="zoom">“</div>
    <div class="q" data-a="words" style="--d:2">${esc(quote)}</div>
    <div class="who" data-a="up" style="--d:12"><b>${esc(author)}</b>${role ? `<span>${esc(role)}</span>` : ''}</div>
  </div>
</section>`;
  }

  // tuyen-bo (mặc định)
  return `<section class="stage l-tuyenbo">
  <div class="wrap">
    <div class="say" data-a="words">${em(title)}</div>
    ${lead ? `<p class="lead" data-a="up" style="--d:9">${esc(lead)}</p>` : ''}
  </div>
</section>`;
}

function renderSlide(spec = {}, index = 0) {
  const title = String(spec.title || spec.heading || `Slide ${index + 1}`).trim();
  return wrapDoc(title, renderSection(spec, index));
}

function renderDeckToDir({ spec, parentDir, style }) {
  if (!spec || !Array.isArray(spec.slides) || !spec.slides.length) {
    throw new Error('Nội dung chưa có slide nào.');
  }
  const allStyles = skills.list().map(s => s.id);
  const chosenStyle = allStyles.includes(style) ? style
    : allStyles.includes(spec.style) ? spec.style
    : skills.DEFAULT;
  const title = String(spec.title || 'Bo slide moi').trim();
  const dir = newDeckDir(parentDir, title, chosenStyle);

  // Xoá 5 slide mẫu mặc định để ghi các slide mới dựng
  const slidesDir = path.join(dir, 'slides');
  for (const f of fs.readdirSync(slidesDir)) fs.rmSync(path.join(slidesDir, f), { force: true });

  const usedNames = new Set();
  const tr = (skills.get(chosenStyle) || {}).transition || 'fade';
  const slideEntries = [];

  spec.slides.forEach((rawSlide, i) => {
    const s = rawSlide || {};
    const base = `${String(i + 1).padStart(2, '0')}-${slug(s.name || s.title || s.layout) || 'slide'}`;
    let file = base + '.html', k = 1;
    while (usedNames.has(file)) file = `${base}-${++k}.html`;
    usedNames.add(file);

    const html = renderSlide(s, i);
    checkSlide(html, '', { root: dir, rel: 'slides/' + file });
    fs.writeFileSync(path.join(slidesDir, file), html, 'utf8');

    const entry = {
      file,
      title: String(s.title || s.heading || `Slide ${i + 1}`).trim(),
    };
    if (s.notes) entry.notes = String(s.notes).trim();
    const slideTr = s.transition || (i > 0 && tr !== 'fade' ? tr : '');
    if (slideTr) entry.transition = slideTr;
    slideEntries.push(entry);
  });

  const deckMeta = {
    title,
    subtitle: String(spec.subtitle || '').trim(),
    org: String(spec.org || '').trim(),
    date: String(spec.date || '').trim(),
    place: String(spec.place || '').trim(),
    contact: String(spec.contact || '').trim(),
  };

  const cfgJs = `/* Cấu hình chung — tạo bởi OpenDeck */
window.DECK = ${JSON.stringify(deckMeta, null, 2)};

window.SLIDES = ${JSON.stringify(slideEntries, null, 2)};
`;
  fs.writeFileSync(path.join(dir, 'assets', 'config.js'), cfgJs, 'utf8');

  const loaded = loadDeck(dir);
  return { dir, count: loaded.slides.length, title: loaded.title, style: chosenStyle };
}

/** Fallback: chuyển văn bản Markdown (# Tiêu đề, --- phân trang, - gạch đầu dòng) thành deck spec. */
function markdownToDeckSpec(rawText, fallbackTitle = 'Bài trình bày mới') {
  const txt = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!txt) throw new Error('Chưa có nội dung để dựng slide.');

  let blocks = txt.split(/\n\s*---\s*\n/).map(b => b.trim()).filter(Boolean);
  if (blocks.length === 1) {
    // Tách theo tiêu đề cấp 1/2 nếu người dùng không dùng ---
    const split = txt.split(/(?=^#{1,2}\s+)/m).map(b => b.trim()).filter(Boolean);
    if (split.length > 1) blocks = split;
  }

  let deckTitle = fallbackTitle;
  const slides = blocks.map((blk, i) => {
    const lines = blk.split('\n').map(l => l.trim()).filter(Boolean);
    let title = `Slide ${i + 1}`;
    const bullets = [];
    const paras = [];
    let notes = '';
    for (const ln of lines) {
      if (/^#{1,3}\s+/.test(ln) && title === `Slide ${i + 1}`) {
        title = ln.replace(/^#{1,3}\s+/, '').trim();
      } else if (/^(?:note|ghi chú)\s*:/i.test(ln)) {
        notes = ln.replace(/^(?:note|ghi chú)\s*:/i, '').trim();
      } else if (/^(?:[-*•]|\d+[.)])\s+/.test(ln)) {
        bullets.push(ln.replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim());
      } else {
        paras.push(ln.replace(/^#+\s+/, '').trim());
      }
    }
    if (i === 0 && title !== `Slide ${i + 1}`) deckTitle = title.replace(/\*+/g, '');

    if (i === 0) {
      return { layout: 'bia', title, lead: paras[0] || bullets.join(' · '), notes };
    }
    if (i === blocks.length - 1 && /cảm ơn|thank|liên hệ|hỏi đáp/i.test(title)) {
      return { layout: 'cam-on', title, lead: paras[0] || bullets.join(' · '), notes };
    }
    if (bullets.length >= 2) {
      return {
        layout: 'ba-the',
        title,
        lead: paras[0] || '',
        items: bullets.slice(0, 4).map(b => {
          const idx = b.indexOf(':');
          return idx > 2 && idx < 45 ? { title: b.slice(0, idx).trim(), desc: b.slice(idx + 1).trim() } : { title: b, desc: '' };
        }),
        notes,
      };
    }
    return { layout: 'tuyen-bo', title, lead: paras[0] || bullets[0] || '', notes };
  });

  return { title: deckTitle, slides };
}

module.exports = { LAYOUTS, renderSlide, renderDeckToDir, markdownToDeckSpec };
