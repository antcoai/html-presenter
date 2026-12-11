// Tạo nhanh bộ slide mẫu chuẩn 1920x1080 tương thích HTML Presenter & Editor.
'use strict';
const fs = require('fs');
const path = require('path');

const DECK_CSS = `:root {
  --navy: #0a2629;
  --teal: #0f4c45;
  --teal-2: #18705f;
  --mint: #2bb68c;
  --mint-2: #7fdcc1;
  --mint-soft: #e4f5ef;
  --clay: #d35230;
  --gold: #e09f24;
  --sky: #2c7be5;
  --plum: #7b4bb7;
  --red: #d64545;
  --ink: #132224;
  --muted: #5a6d70;
  --paper: #f7f9f8;
}

* { box-sizing: border-box; }
html, body {
  margin: 0; width: 1920px; height: 1080px; overflow: hidden;
  font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
  color: var(--ink); background: var(--paper);
}
#fit { position: relative; width: 1920px; height: 1080px; }
.stage {
  position: relative; width: 1920px; height: 1080px; padding: 84px 110px 88px;
  background: var(--paper); color: var(--ink);
  display: flex; flex-direction: column; justify-content: flex-start; overflow: hidden;
}
.stage.dark {
  background: radial-gradient(circle at 85% 18%, rgba(43, 182, 140, 0.22), transparent 46%), var(--navy);
  color: #ffffff;
}
.stage.dark .lead, .stage.dark .t24, .stage.dark .t22, .stage.dark .t-md, .stage.dark .lbl { color: rgba(255, 255, 255, 0.78); }
.stage[data-nofoot] .foot { display: none; }
aside.notes { display: none !important; }

.kicker { font-size: 19px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: var(--teal-2); margin-bottom: 14px; }
.stage.dark .kicker { color: var(--mint-2); }
.up { font-size: 18px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; }
.head { margin-bottom: 38px; }
.h1 { margin: 0; font-size: 96px; line-height: 1.06; font-weight: 800; letter-spacing: -0.02em; }
.h2 { margin: 0; font-size: 62px; line-height: 1.12; font-weight: 800; letter-spacing: -0.015em; }
.h1 em, .h2 em { font-style: normal; color: var(--clay); }
.stage.dark .h1 em, .stage.dark .h2 em { color: var(--mint-2); }
.lead { margin: 18px 0 0; font-size: 30px; line-height: 1.42; color: var(--muted); max-width: 1320px; }
.t24 { margin: 0; font-size: 24px; line-height: 1.5; color: var(--ink); }
.t22 { margin: 0; font-size: 22px; line-height: 1.5; color: var(--muted); }
.t-lg { font-size: 28px; font-weight: 700; line-height: 1.3; }
.t-md { font-size: 22px; line-height: 1.48; color: var(--muted); margin: 0; }
.lbl { font-size: 22px; color: var(--muted); margin-top: 8px; }
.row { display: flex; align-items: center; gap: 16px; }
.between { justify-content: space-between; }
.grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 32px; }
.grid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 32px; }

.pill {
  display: inline-flex; align-items: center; gap: 10px; width: fit-content;
  padding: 10px 20px; border-radius: 999px; background: var(--mint-soft); color: var(--teal); font-size: 20px; font-weight: 700;
}
.stage.dark .pill { background: rgba(127, 220, 193, 0.16); color: var(--mint-2); }
.card {
  background: #ffffff; border: 1px solid rgba(19, 34, 36, 0.08);
  border-radius: 24px; padding: 36px; box-shadow: 0 12px 32px rgba(10, 38, 41, 0.06);
}
.stage.dark .card { background: rgba(255, 255, 255, 0.06); border-color: rgba(255, 255, 255, 0.12); box-shadow: none; }
.ico { width: 56px; height: 56px; border-radius: 16px; display: grid; place-items: center; background: var(--mint-soft); color: var(--teal); }
.ico.lg { width: 84px; height: 84px; border-radius: 22px; }
.ico.c-mint { background: var(--mint-soft); color: var(--teal-2); }
svg.ic, .ico svg { width: 26px; height: 26px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.ico.lg svg { width: 38px; height: 38px; }
.pill svg.ic { width: 20px; height: 20px; }

.ticks { list-style: none; padding: 0; margin: 0; display: grid; gap: 16px; font-size: 24px; line-height: 1.45; }
.ticks li { position: relative; padding-left: 38px; }
.ticks li::before { content: "✓"; position: absolute; left: 0; top: 0; color: var(--mint); font-weight: 800; }

.big-num { font-size: 76px; font-weight: 800; line-height: 1.05; color: var(--teal); font-variant-numeric: tabular-nums; }
.stage.dark .big-num { color: var(--mint-2); }
.big-num small { font-size: 40px; font-weight: 700; margin-left: 4px; }
.stat { background: #ffffff; border-radius: 20px; padding: 24px 28px; border: 1px solid rgba(19, 34, 36, 0.08); }
.stat .v { font-size: 46px; font-weight: 800; color: var(--teal); font-variant-numeric: tabular-nums; }
.stat .k { font-size: 20px; color: var(--muted); margin-top: 6px; }

.bar-track { width: 100%; height: 16px; border-radius: 999px; background: rgba(19, 34, 36, 0.1); overflow: hidden; }
.stage.dark .bar-track { background: rgba(255, 255, 255, 0.16); }
.bar-fill {
  height: 100%; width: 0; border-radius: 999px;
  background: linear-gradient(90deg, var(--teal-2), var(--mint));
  transition: width 1.6s cubic-bezier(0.2, 0.7, 0.2, 1); transition-delay: calc(var(--d, 0) * 90ms + 400ms);
}
body.go .bar-fill { width: var(--w, 75%); }

.draw {
  stroke-dasharray: 1000; stroke-dashoffset: 1000;
  transition: stroke-dashoffset 1.6s cubic-bezier(0.2, 0.7, 0.2, 1); transition-delay: calc(var(--d, 0) * 90ms + 400ms);
}
body.go .draw { stroke-dashoffset: 0; }
.rule { height: 3px; width: 100%; background: linear-gradient(90deg, var(--mint), transparent); }

.foot {
  position: absolute; left: 110px; right: 110px; bottom: 34px;
  display: flex; justify-content: space-between; font-size: 18px; color: var(--muted);
}
.stage.dark .foot { color: rgba(255, 255, 255, 0.55); }

[data-a] {
  opacity: 0;
  transition: opacity 0.8s cubic-bezier(0.2, 0.7, 0.2, 1), transform 0.8s cubic-bezier(0.2, 0.7, 0.2, 1),
              filter 0.8s cubic-bezier(0.2, 0.7, 0.2, 1), clip-path 0.8s cubic-bezier(0.2, 0.7, 0.2, 1);
  transition-delay: calc(var(--d, 0) * 90ms + 120ms);
}
[data-a="up"] { transform: translate3d(0, 36px, 0); }
[data-a="down"] { transform: translate3d(0, -36px, 0); }
[data-a="left"] { transform: translate3d(-44px, 0, 0); }
[data-a="right"] { transform: translate3d(44px, 0, 0); }
[data-a="fade"] { transform: none; }
[data-a="zoom"] { transform: scale(0.88); }
[data-a="pop"] { transform: scale(0.75); transition-timing-function: cubic-bezier(0.3, 1.5, 0.5, 1); }
[data-a="blur"] { filter: blur(12px); transform: translate3d(0, 12px, 0); }
[data-a="rise"] { transform: perspective(900px) rotateX(18deg) translate3d(0, 32px, 0); }
[data-a="wipe"] { opacity: 1; clip-path: inset(0 100% 0 0); }
body.go [data-a] { opacity: 1; transform: none; filter: none; clip-path: inset(0 0 0 0); }

@keyframes hp-kb { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.08); } }
@keyframes hp-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
@keyframes hp-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.78; transform: scale(1.03); } }
@keyframes hp-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
.kb { animation: hp-kb 18s ease-in-out infinite; }
.bob { animation: hp-bob 4s ease-in-out infinite; }
.pulse { animation: hp-pulse 3s ease-in-out infinite; }
.spin-slow { animation: hp-spin 16s linear infinite; }

[data-step] { transition: opacity 0.45s cubic-bezier(0.2, 0.7, 0.2, 1), transform 0.45s cubic-bezier(0.2, 0.7, 0.2, 1); }
[data-step]:not(.step-on) { opacity: 0 !important; transform: translate3d(0, 22px, 0); pointer-events: none; }
[data-step].step-on { opacity: 1; transform: none; }
`;

const DECK_JS = `(function () {
  window.DECK_RUNTIME = 2;

  const ICONS = {
    spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
    star: '<path d="M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 20.9l1.1-6.5L2.6 9.8l6.5-.9z"/>',
    check: '<path d="M20 6L9 17l-5-5"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    chart: '<path d="M4 19h16M7 16V9m5 7V5m5 11v-4"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    layers: '<path d="M12 2L2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  };

  function hydrateIcons() {
    document.querySelectorAll('i[data-i]').forEach(el => {
      const body = ICONS[el.getAttribute('data-i')] || ICONS.spark;
      el.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + body + '</svg>';
    });
  }

  let activeTimers = [];
  function cancelCounters() {
    activeTimers.forEach(id => { cancelAnimationFrame(id); clearTimeout(id); });
    activeTimers = [];
  }

  function formatNumber(val, dec, group) {
    const fixed = Number(val).toFixed(dec);
    if (!group) return fixed;
    const [intPart, fracPart] = fixed.split('.');
    const grouped = intPart.replace(/\\B(?=(\\d{3})+(?!\\d))/g, '.');
    return fracPart != null ? grouped + ',' + fracPart : grouped;
  }

  function runCounters() {
    cancelCounters();
    document.querySelectorAll('[data-count]').forEach(el => {
      const target = parseFloat(el.getAttribute('data-count')) || 0;
      const dec = Math.max(0, Math.min(4, parseInt(el.getAttribute('data-dec') || '0', 10) || 0));
      const dur = Math.max(0, (parseFloat(el.getAttribute('data-dur')) || 1.6) * 1000);
      const startSec = el.hasAttribute('data-start')
        ? parseFloat(el.getAttribute('data-start')) || 0
        : (((parseFloat(el.getAttribute('data-delay')) || 0) * 90 + 350) / 1000);
      const startMs = Math.max(0, startSec * 1000);
      const prefix = el.getAttribute('data-prefix') || '';
      const suffix = el.getAttribute('data-suffix') || '';
      const group = el.getAttribute('data-group') !== '0';
      const render = v => { el.textContent = prefix + formatNumber(v, dec, group) + suffix; };
      render(0);
      const tId = setTimeout(() => {
        if (dur <= 0) { render(target); return; }
        const t0 = performance.now();
        function step(now) {
          const p = Math.min(1, (now - t0) / dur);
          render(target * (1 - Math.pow(1 - p, 3)));
          if (p < 1) activeTimers.push(requestAnimationFrame(step));
          else render(target);
        }
        activeTimers.push(requestAnimationFrame(step));
      }, startMs);
      activeTimers.push(tId);
    });
  }

  const stepLevels = [...new Set(
    [...document.querySelectorAll('[data-step]')]
      .map(el => Number(el.getAttribute('data-step')))
      .filter(n => n > 0)
  )].sort((a, b) => a - b);

  function applyStep(step) {
    const threshold = step >= 9999
      ? Infinity
      : (step > 0 ? (stepLevels[Math.min(step, stepLevels.length) - 1] ?? Infinity) : 0);
    document.querySelectorAll('[data-step]').forEach(el => {
      const n = Number(el.getAttribute('data-step')) || 0;
      el.classList.toggle('step-on', n <= threshold);
    });
  }

  const inFrame = window.parent !== window;
  function play() {
    document.body.classList.remove('go');
    void document.body.offsetWidth;
    document.body.classList.add('go');
    applyStep(inFrame ? 0 : 9999);
    runCounters();
  }

  window.replay = play;
  hydrateIcons();

  window.addEventListener('message', e => {
    if (!e.data) return;
    if (e.data.deck === 'play') play();
    else if (e.data.deck === 'step') applyStep(Number(e.data.step) || 0);
  });

  document.fonts.ready.then(() => {
    if (inFrame) parent.postMessage({ deck: 'ready', steps: stepLevels.length }, '*');
    else play();
  });
})();
`;

function createStarterDeck(targetDir, opts = {}) {
  const dir = path.resolve(targetDir);
  const deckFile = path.join(dir, 'deck.json');
  if (fs.existsSync(deckFile)) {
    throw new Error('Thư mục đã có sẵn deck.json, vui lòng chọn thư mục trống.');
  }
  const en = opts.lang === 'en';
  const title = (opts.title || (en ? 'New Presentation' : 'Bài trình bày mới')).trim();

  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'slides'), { recursive: true });

  fs.writeFileSync(path.join(dir, 'assets', 'deck.css'), DECK_CSS, 'utf8');
  fs.writeFileSync(path.join(dir, 'assets', 'deck.js'), DECK_JS, 'utf8');

  const manifest = {
    title,
    size: [1920, 1080],
    slides: [
      {
        file: 'slides/01-bia.html',
        title: en ? 'Cover' : 'Trang bìa',
        notes: en ? 'Welcome the audience and introduce your topic.' : 'Chào hỏi và giới thiệu chủ đề chính của bài trình bày.',
      },
      {
        file: 'slides/02-noi-dung.html',
        title: en ? 'Key Highlights' : 'Tổng quan & Chỉ số',
        transition: 'slide',
        transitionDuration: 0.6,
        notes: en ? 'Use Next to reveal the 3 cards step-by-step.' : 'Bấm Next để mở dần từng thẻ theo thứ tự data-step.',
      },
    ],
  };
  fs.writeFileSync(deckFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  const slide1 = `<!doctype html>
<html lang="${en ? 'en' : 'vi'}">
<head>
<meta charset="utf-8">
<title>${en ? '01 · Cover' : '01 · Trang bìa'}</title>
<link rel="stylesheet" href="../assets/deck.css">
<style data-keep>
.cover { justify-content: center; gap: 28px; }
</style>
<script src="../assets/deck.js" defer></script>
</head>
<body>
<div id="fit">
  <section class="stage dark cover" data-nofoot>
    <span class="pill" data-a="fade"><i data-i="spark"></i>HTML Presenter</span>
    <h1 class="h1" data-a="up" style="--d:1">${en ? 'Your presentation title<br><em>clear &amp; memorable</em>' : 'Tiêu đề bài trình bày<br><em>ngắn gọn và rõ ý</em>'}</h1>
    <p class="lead" data-a="up" style="--d:2">${en ? 'Subtitle summarizing the core message, speaker name, and date.' : 'Phụ đề tóm tắt thông điệp chính, tên người trình bày hoặc thời gian.'}</p>
    <aside class="notes">${manifest.slides[0].notes}</aside>
  </section>
</div>
</body>
</html>
`;

  const slide2 = `<!doctype html>
<html lang="${en ? 'en' : 'vi'}">
<head>
<meta charset="utf-8">
<title>${en ? '02 · Key Highlights' : '02 · Tổng quan & Chỉ số'}</title>
<link rel="stylesheet" href="../assets/deck.css">
<style data-keep></style>
<script src="../assets/deck.js" defer></script>
</head>
<body>
<div id="fit">
  <section class="stage">
    <div class="kicker" data-a="fade">${en ? 'I. Overview' : 'I. Tổng quan'}</div>
    <div class="head">
      <h2 class="h2" data-a="up" style="--d:1">${en ? 'Key metrics <em>this quarter</em>' : 'Kết quả nổi bật <em>trong kỳ</em>'}</h2>
      <p class="lead" data-a="up" style="--d:2">${en ? 'Click Next to reveal each card step-by-step (data-step).' : 'Bấm Tiếp theo để mở dần từng ý nhờ thuộc tính data-step.'}</p>
    </div>

    <div class="grid3">
      <div class="card" data-step="1">
        <div class="ico c-mint"><i data-i="target"></i></div>
        <div class="big-num" style="margin-top:24px"><span data-count="128" data-dur="1.4" data-suffix="%">128%</span></div>
        <div class="lbl">${en ? 'Target completion rate' : 'Hoàn thành mục tiêu đề ra'}</div>
      </div>

      <div class="card" data-step="2">
        <div class="ico c-mint"><i data-i="users"></i></div>
        <div class="big-num" style="margin-top:24px"><span data-count="2450" data-dur="1.6" data-prefix="+">2.450</span></div>
        <div class="lbl">${en ? 'Active participants' : 'Người dùng tham gia hệ thống'}</div>
      </div>

      <div class="card" data-step="3">
        <div class="ico c-mint"><i data-i="chart"></i></div>
        <div class="t-lg" style="margin-top:24px">${en ? 'Rollout progress' : 'Tiến độ triển khai'}</div>
        <p class="t-md" style="margin-top:12px">${en ? 'Core milestones remain on schedule.' : 'Các hạng mục trọng tâm đang đúng kế hoạch.'}</p>
        <div style="margin-top:24px">
          <div class="row between" style="font-size:21px"><span>${en ? 'Completed' : 'Hoàn thiện'}</span><b>82%</b></div>
          <div class="bar-track" style="margin-top:10px"><div class="bar-fill" style="--w:82%"></div></div>
        </div>
      </div>
    </div>

    <footer class="foot">
      <span>${title.replace(/[<>&]/g, '')}</span>
      <span>02</span>
    </footer>
    <aside class="notes">${manifest.slides[1].notes}</aside>
  </section>
</div>
</body>
</html>
`;

  fs.writeFileSync(path.join(dir, 'slides', '01-bia.html'), slide1, 'utf8');
  fs.writeFileSync(path.join(dir, 'slides', '02-noi-dung.html'), slide2, 'utf8');
  return { dir, deckFile };
}

module.exports = { createStarterDeck };
