// Máy chủ HTTP/SSE phục vụ 2 vai trò tách biệt:
//  1) Diễn giả (/?t=<token>) — điều khiển slide, ghi chú, Q&A, cảm xúc, poll, QR khán giả
//  2) Khán giả (/watch?k=<code>) — chỉ đọc (đã lọc notes), lướt lại slide đã qua, gửi Q&A/cảm xúc/vote
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { qrSvg } = require('./qrcode');
const { safeResolve } = require('./deck');

const ALLOWED_CMDS = new Set([
  'next', 'prev', 'first', 'last', 'goto',
  'black', 'white', 'replay', 'timerToggle', 'timerReset', 'end',
  'audienceQrMode', 'audienceQrCycle',
  'qaToggle', 'reactionsToggle', 'qaAnswer', 'qaSpotlight', 'qaDelete',
  'pollToggleShow', 'pollClose',
]);

const REACTIONS = new Set(['👍', '👏', '❤️', '❤', '💡', '❓']);
const dbg = (...a) => {
  if (process.env.HP_DEBUG_REMOTE) console.log('[REMOTE]', ...a);
  if (process.env.HP_DEBUG_LOG) {
    try {
      fs.appendFileSync(
        process.env.HP_DEBUG_LOG,
        `[${new Date().toISOString()}] [REMOTE] ${a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`
      );
    } catch {}
  }
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function pickLanIp() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const info of list || []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      let score = 1;
      if (/^(192\.168\.|10\.)/.test(info.address)) score += 3;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(info.address)) score += 2;
      if (/(wi-?fi|wlan|ethernet|en0|eth0)/i.test(name)) score += 2;
      if (/(vethernet|virtual|vmware|vbox|docker|wsl|tailscale|hamachi)/i.test(name)) score -= 3;
      candidates.push({ ip: info.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] ? candidates[0].ip : '127.0.0.1';
}

const HIDE_NOTES_CSS = '<style data-hp>aside.notes{display:none!important}</style>';
function stripNotes(html) {
  const stripped = String(html).replace(/<aside\b[^>]*class\s*=\s*["'][^"']*\bnotes\b[^"']*["'][^>]*>[\s\S]*?<\/aside>/gi, '');
  return /<\/head>/i.test(stripped) ? stripped.replace(/<\/head>/i, HIDE_NOTES_CSS + '</head>') : HIDE_NOTES_CSS + stripped;
}

function exportQaMarkdown(qaList, deckTitle, lang = 'vi') {
  const en = lang === 'en';
  const list = Array.isArray(qaList) ? qaList : [];
  const answered = list.filter(q => q.answered).length;
  const now = new Date().toLocaleString(en ? 'en-US' : 'vi-VN');
  const lines = [
    `# ${en ? 'Audience Q&A' : 'Tổng hợp câu hỏi Q&A'} — ${deckTitle || 'HTML Presenter'}`,
    '',
    `- **${en ? 'Exported at' : 'Thời gian xuất'}:** ${now}`,
    `- **${en ? 'Total questions' : 'Tổng số câu hỏi'}:** ${list.length} (${answered} ${en ? 'answered' : 'đã trả lời'}, ${list.length - answered} ${en ? 'pending' : 'chưa trả lời'})`,
    '',
    '---',
    '',
  ];
  if (!list.length) {
    lines.push(en ? '_No questions were submitted during this session._' : '_Chưa có câu hỏi nào được gửi trong buổi trình bày._');
  } else {
    list.forEach((q, idx) => {
      const status = q.answered ? (en ? 'Answered' : 'Đã trả lời') : (en ? 'Pending' : 'Chưa trả lời');
      const time = new Date(q.at || Date.now()).toLocaleTimeString(en ? 'en-US' : 'vi-VN', { hour: '2-digit', minute: '2-digit' });
      const who = q.author || (en ? 'Anonymous' : 'Ẩn danh');
      lines.push(`### ${idx + 1}. [${q.answered ? 'x' : ' '}] ${q.text}`);
      lines.push(`- **${en ? 'From' : 'Người hỏi'}:** ${who} · **${en ? 'Time' : 'Lúc'}:** ${time} · **${en ? 'Status' : 'Trạng thái'}:** ${status}`);
      lines.push('');
    });
  }
  return lines.join('\n');
}

function safeJsonBody(req, limit = 8192) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => {
      body += c;
      if (body.length > limit) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
}

function presenterHtml(token) {
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>Điều khiển trình chiếu</title>
<style>
  :root{--bg:#141414;--card:#202020;--line:#323232;--txt:#f2f2f2;--mut:#9c9c9c;--acc:#d35230;--warn:#f5a623;--red:#ff453a;--ok:#4caf7d}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  html,body{margin:0;height:100%;background:var(--bg);color:var(--txt);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
  body{display:flex;flex-direction:column;padding:12px;gap:10px;max-width:560px;margin:0 auto}
  .top{display:flex;align-items:center;justify-content:space-between;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 14px}
  .pos{font-size:17px;font-weight:700}
  .step{font-size:13px;color:var(--acc);font-weight:600;margin-left:6px}
  .tm{font-size:21px;font-weight:700;font-variant-numeric:tabular-nums}
  .tm.warn{color:var(--warn)} .tm.over{color:var(--red)}
  .tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px}
  .tabs button{height:38px;border-radius:10px;font-size:13px;font-weight:600;background:var(--card);border:1px solid var(--line);color:var(--mut)}
  .tabs button.on{background:var(--acc);border-color:var(--acc);color:#fff}
  .pane{display:none;flex:1;min-height:0;flex-direction:column;gap:10px}
  .pane.on{display:flex}
  .title{font-size:13px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 4px}
  .notes{flex:1;min-height:110px;overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;font-size:16px;line-height:1.55;white-space:pre-wrap}
  .notes.empty{color:var(--mut);font-style:italic}
  .nav{display:grid;grid-template-columns:1fr 1.35fr;gap:10px}
  button{border:0;border-radius:12px;font:inherit;color:var(--txt);background:var(--card);border:1px solid var(--line);cursor:pointer;touch-action:manipulation}
  button:active{transform:scale(.97);opacity:.9}
  .nav button{height:72px;font-size:19px;font-weight:700}
  .nav .next{background:var(--acc);border-color:var(--acc);color:#fff}
  .acts{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
  .acts button{height:44px;font-size:12.5px;font-weight:600;padding:0 6px}
  .acts button.on{background:var(--acc);border-color:var(--acc);color:#fff}
  .sec{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:8px}
  .sec h4{margin:0;font-size:11.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--mut)}
  .seg3{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
  .seg3 button,.seg2 button{height:36px;font-size:12.5px;font-weight:600}
  .seg3 button.on,.seg2 button.on{background:var(--acc);border-color:var(--acc);color:#fff}
  .seg2{display:grid;grid-template-columns:1fr 1fr;gap:6px}
  .qalist{flex:1;overflow:auto;display:flex;flex-direction:column;gap:8px;min-height:120px}
  .qi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:6px}
  .qi.ans{opacity:.55}
  .qi.spot{border-color:var(--acc)}
  .qi .qmeta{display:flex;justify-content:space-between;font-size:11.5px;color:var(--mut)}
  .qi .qtxt{font-size:14.5px;line-height:1.4}
  .qi .qbtns{display:flex;gap:6px}
  .qi .qbtns button{flex:1;height:30px;font-size:12px;font-weight:600;border-radius:8px}
  .qi .qbtns button.on{background:var(--acc);border-color:var(--acc);color:#fff}
  .st{text-align:center;font-size:12px;color:var(--mut)}
</style>
</head>
<body>
  <div class="top">
    <div><span class="pos" id="pos">Slide - / -</span><span class="step" id="step"></span></div>
    <div class="tm" id="tm">0:00:00</div>
  </div>
  <div class="tabs">
    <button id="tabCtrl" class="on">Điều khiển</button>
    <button id="tabAud">Khán giả (<span id="qaBadge">0</span>)</button>
  </div>

  <div class="pane on" id="paneCtrl">
    <div class="title" id="title">Đang kết nối…</div>
    <div class="notes" id="notes">Chưa có ghi chú.</div>
    <div class="acts">
      <button id="bBlack">Màn đen</button>
      <button id="bWhite">Màn trắng</button>
      <button id="bReplay">Chạy lại</button>
      <button id="bTimer">Đồng hồ</button>
    </div>
    <div class="nav" id="swipeZone">
      <button id="bPrev">◀ Trước</button>
      <button class="next" id="bNext">Tiếp ▶</button>
    </div>
  </div>

  <div class="pane" id="paneAud">
    <div class="sec">
      <h4>Mã QR trên màn chiếu (<span id="audCnt">0</span> đang xem)</h4>
      <div class="seg3" id="qrModeSeg">
        <button data-m="hidden">Ẩn</button>
        <button data-m="pill">Nút mờ</button>
        <button data-m="card">Mở QR</button>
      </div>
      <div class="seg2">
        <button id="bQaToggle">Nhận Q&amp;A</button>
        <button id="bReactToggle">Cảm xúc bay</button>
      </div>
    </div>
    <div class="sec" id="pollBox" style="display:none">
      <h4 id="pollTitle">Bình chọn</h4>
      <div class="seg2">
        <button id="bPollShow">Hiện trên màn chiếu</button>
        <button id="bPollClose">Đóng bình chọn</button>
      </div>
    </div>
    <div class="qalist" id="qaList"></div>
  </div>

  <div class="st" id="st">Đã kết nối</div>
<script>
(() => {
  const token = ${JSON.stringify(token)};
  const $ = id => document.getElementById(id);
  const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cid = Math.random().toString(36).slice(2, 10);
  let state = null, deck = null, curRev = 0, polling = false;

  const cmd = (type, arg) => fetch('/cmd?t=' + encodeURIComponent(token), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type, arg }),
  }).catch(() => {});

  const fmt = ms => {
    const neg = ms < 0;
    const t = Math.floor(Math.abs(ms) / 1000);
    return (neg ? '-' : '') + Math.floor(t / 3600) + ':' + String(Math.floor(t / 60) % 60).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  };

  function tick() {
    if (!state || !state.timer) return;
    const t = state.timer;
    const elapsed = t.acc + (t.running ? Date.now() - t.startedAt : 0);
    const el = $('tm');
    if (t.targetMs > 0) {
      const rem = t.targetMs - elapsed;
      el.textContent = fmt(rem);
      el.className = 'tm' + (rem < 0 ? ' over' : rem <= Math.max(120000, t.targetMs * 0.2) ? ' warn' : '');
    } else {
      el.textContent = fmt(elapsed);
      el.className = 'tm';
    }
  }
  setInterval(tick, 500);

  function render() {
    if (!state) return;
    const en = state.lang === 'en';
    const total = state.total || (deck && deck.slides.length) || 0;
    const i = state.index || 0;
    $('pos').textContent = 'Slide ' + (i + 1) + ' / ' + total;
    $('step').textContent = state.stepTotal > 0 ? ' · ' + (en ? 'Step ' : 'Bước ') + state.step + '/' + state.stepTotal : '';
    const sl = deck && deck.slides[i];
    $('title').textContent = sl ? sl.title : (deck ? deck.title : '');
    const n = sl && sl.notes;
    $('notes').textContent = n || (en ? 'No speaker notes.' : 'Slide này chưa có ghi chú.');
    $('notes').classList.toggle('empty', !n);
    $('bBlack').classList.toggle('on', state.screen === 'black');
    $('bWhite').classList.toggle('on', state.screen === 'white');

    const qa = state.qaList || [];
    const pending = qa.filter(q => !q.answered).length;
    $('qaBadge').textContent = String(pending);
    $('audCnt').textContent = String(state.audienceCount || 0);
    $('qrModeSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === (state.audienceQr || 'hidden')));
    $('bQaToggle').classList.toggle('on', !!state.qaOpen);
    $('bQaToggle').textContent = (state.qaOpen ? '✓ ' : '') + (en ? 'Q&A Open' : 'Nhận Q&A');
    $('bReactToggle').classList.toggle('on', !!state.reactionsOn);
    $('bReactToggle').textContent = (state.reactionsOn ? '✓ ' : '') + (en ? 'Reactions' : 'Cảm xúc bay');

    if (state.poll) {
      $('pollBox').style.display = 'flex';
      $('pollTitle').textContent = (en ? 'Poll: ' : 'Bình chọn: ') + state.poll.question;
      $('bPollShow').classList.toggle('on', !!state.poll.showOnAudience);
      $('bPollClose').disabled = !state.poll.open;
    } else {
      $('pollBox').style.display = 'none';
    }

    $('qaList').innerHTML = qa.length ? qa.map(q =>
      '<div class="qi' + (q.answered ? ' ans' : '') + (q.spotlight ? ' spot' : '') + '" data-id="' + esc(q.id) + '">'
      + '<div class="qmeta"><span>' + esc(q.author || (en ? 'Anonymous' : 'Ẩn danh')) + '</span><span>' + (q.answered ? '✓' : '') + '</span></div>'
      + '<div class="qtxt">' + esc(q.text) + '</div>'
      + '<div class="qbtns">'
      + '<button data-qa="spot" class="' + (q.spotlight ? 'on' : '') + '">' + (q.spotlight ? (en ? 'Hide Screen' : 'Bỏ chiếu') : (en ? 'Spotlight' : 'Chiếu lên màn')) + '</button>'
      + '<button data-qa="ans" class="' + (q.answered ? 'on' : '') + '">' + (en ? 'Done' : 'Đã trả lời') + '</button>'
      + '<button data-qa="del">✕</button>'
      + '</div></div>'
    ).join('') : '<div class="st" style="padding:18px">' + (en ? 'No questions yet.' : 'Chưa có câu hỏi nào từ khán giả.') + '</div>';
    tick();
  }

  $('tabCtrl').onclick = () => { $('tabCtrl').classList.add('on'); $('tabAud').classList.remove('on'); $('paneCtrl').classList.add('on'); $('paneAud').classList.remove('on'); };
  $('tabAud').onclick = () => { $('tabAud').classList.add('on'); $('tabCtrl').classList.remove('on'); $('paneAud').classList.add('on'); $('paneCtrl').classList.remove('on'); };

  $('bPrev').onclick = () => cmd('prev');
  $('bNext').onclick = () => cmd('next');
  $('bBlack').onclick = () => cmd('black');
  $('bWhite').onclick = () => cmd('white');
  $('bReplay').onclick = () => cmd('replay');
  $('bTimer').onclick = () => cmd('timerToggle');
  $('qrModeSeg').onclick = e => { const b = e.target.closest('[data-m]'); if (b) cmd('audienceQrMode', b.dataset.m); };
  $('bQaToggle').onclick = () => cmd('qaToggle');
  $('bReactToggle').onclick = () => cmd('reactionsToggle');
  $('bPollShow').onclick = () => cmd('pollToggleShow');
  $('bPollClose').onclick = () => cmd('pollClose');
  $('qaList').onclick = e => {
    const b = e.target.closest('[data-qa]'); if (!b) return;
    const id = b.closest('.qi').dataset.id;
    if (b.dataset.qa === 'spot') cmd('qaSpotlight', id);
    else if (b.dataset.qa === 'ans') cmd('qaAnswer', id);
    else if (b.dataset.qa === 'del') cmd('qaDelete', id);
  };

  let sx = null;
  $('paneCtrl').addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  $('paneCtrl').addEventListener('touchend', e => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx;
    sx = null;
    if (Math.abs(dx) > 65) cmd(dx < 0 ? 'next' : 'prev');
  }, { passive: true });

  function applyPayload(d) {
    if (!d || !d.state) return;
    if (d.rev) curRev = Math.max(curRev, d.rev);
    state = d.state;
    if (d.deck) deck = d.deck;
    $('st').textContent = state && state.showing ? (state.lang === 'en' ? 'Live' : 'Đang trình chiếu') : (state.lang === 'en' ? 'Waiting' : 'Đang chờ trình chiếu');
    render();
  }

  function fetchState() {
    return fetch('/state?t=' + encodeURIComponent(token) + '&cid=' + cid, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d) applyPayload(d); })
      .catch(() => {});
  }

  function startPolling() {
    if (polling) return;
    polling = true;
    const pollOnce = () => {
      fetch('/poll?t=' + encodeURIComponent(token) + '&v=' + curRev + '&cid=' + cid, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
        .then(d => {
          if (d && d.rev) curRev = Math.max(curRev, d.rev);
          if (d && d.changed && d.state) applyPayload(d);
          setTimeout(pollOnce, 60);
        })
        .catch(() => {
          $('st').textContent = 'Đang đồng bộ lại…';
          setTimeout(pollOnce, 1500);
        });
    };
    pollOnce();
  }

  fetchState();

  if (/\\.trycloudflare\\.com$/i.test(location.hostname)) {
    startPolling();
  } else {
    const es = new EventSource('/events?t=' + encodeURIComponent(token));
    let sseLive = false;
    let lastSse = 0;
    const fallback = () => {
      if (polling) return;
      try { es.close(); } catch {}
      startPolling();
    };
    es.addEventListener('update', e => {
      sseLive = true;
      lastSse = Date.now();
      applyPayload(JSON.parse(e.data));
    });
    es.addEventListener('ping', () => { sseLive = true; lastSse = Date.now(); });
    es.onerror = () => {
      if (!sseLive || (lastSse && Date.now() - lastSse > 10000)) fallback();
      else $('st').textContent = 'Mất kết nối, đang thử lại…';
    };
    setTimeout(() => { if (!sseLive) fallback(); }, 1500);
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden) fetchState(); });
  window.addEventListener('online', fetchState);
})();
</script>
</body>
</html>`;
}

function watchHtml(code) {
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>HTML Presenter — Xem trực tiếp</title>
<style>
  :root{--bg:#0f1112;--card:#1a1d1f;--line:#2b3033;--txt:#f2f4f5;--mut:#9aa4a8;--acc:#d35230;--mint:#2bb68c}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  html,body{margin:0;height:100%;background:var(--bg);color:var(--txt);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;overflow:hidden}
  body{display:flex;flex-direction:column}
  header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;background:var(--card);border-bottom:1px solid var(--line);font-size:13px}
  .brand{display:flex;align-items:center;gap:8px;min-width:0}
  .live{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;background:rgba(43,182,140,.16);color:var(--mint);font-size:11px;font-weight:700}
  .live.back{background:rgba(211,82,48,.18);color:#ff8a6b;cursor:pointer}
  .ttl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--mut)}
  .nav{display:flex;align-items:center;gap:6px;flex:none}
  button{border:1px solid var(--line);background:var(--card);color:var(--txt);border-radius:10px;font:inherit;cursor:pointer;touch-action:manipulation}
  .nav button{height:30px;padding:0 10px;font-size:12.5px;font-weight:600}
  .nav button[disabled]{opacity:.35}
  .stageHost{position:relative;flex:1;min-height:0;background:#000;overflow:hidden}
  .stage{position:absolute;left:50%;top:50%;transform-origin:center center;background:#000;overflow:hidden}
  .stage iframe{position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff}
  .ink{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:5}
  .laser{position:absolute;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;background:radial-gradient(circle,#fff 0%,#ff3b30 45%,rgba(255,59,48,0) 75%);box-shadow:0 0 18px 6px rgba(255,59,48,.85);pointer-events:none;z-index:6;display:none}
  .cover{position:absolute;inset:0;z-index:8;display:none;align-items:center;justify-content:center;font-size:16px;color:#bbb;background:#000}
  .cover.white{background:#fff;color:#444} .cover.on{display:flex}
  .cardPop{margin:8px 12px 0;padding:10px 12px;border-radius:12px;background:var(--card);border:1px solid var(--line);display:none;flex-direction:column;gap:8px;max-height:34vh;overflow:auto}
  .cardPop.on{display:flex}
  .cardPop h4{margin:0;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--mint)}
  .pollOpts{display:grid;gap:6px}
  .pollOpt{position:relative;overflow:hidden;text-align:left;padding:9px 12px;border-radius:10px;display:flex;justify-content:space-between;font-size:13.5px}
  .pollOpt .fill{position:absolute;left:0;top:0;bottom:0;background:rgba(43,182,140,.22);z-index:0}
  .pollOpt span{position:relative;z-index:1}
  .pollOpt.picked{border-color:var(--mint)}
  .bar{display:flex;align-items:center;gap:6px;padding:8px 10px;background:var(--card);border-top:1px solid var(--line)}
  .reacts{display:flex;gap:5px;flex:1}
  .reacts button{flex:1;height:40px;font-size:18px;border-radius:10px}
  .qaBtn{height:40px;padding:0 12px;background:var(--acc);border-color:var(--acc);color:#fff;font-size:13px;font-weight:700;white-space:nowrap}
  .qaBtn[disabled]{opacity:.45}
  .modal{position:fixed;inset:0;z-index:30;background:rgba(0,0,0,.65);display:none;align-items:flex-end;justify-content:center}
  .modal.on{display:flex}
  .sheet{width:min(540px,100%);background:var(--card);border-top:1px solid var(--line);border-radius:18px 18px 0 0;padding:16px;display:flex;flex-direction:column;gap:10px}
  .sheet input,.sheet textarea{width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:#121415;color:var(--txt);font:inherit;font-size:14px}
  .sheet textarea{min-height:86px;resize:none}
  .sheet .row{display:flex;gap:8px;justify-content:flex-end}
  .sheet .send{background:var(--acc);border-color:var(--acc);color:#fff;padding:9px 16px;font-weight:700}
  .sheet .cancel{padding:9px 14px}
  .toast{position:fixed;left:50%;bottom:68px;transform:translateX(-50%);background:#25282b;color:#fff;padding:8px 14px;border-radius:999px;font-size:12.5px;display:none;z-index:40}
  .toast.on{display:block}
</style>
</head>
<body>
  <header>
    <div class="brand">
      <span class="live" id="liveTag">● LIVE</span>
      <span class="ttl" id="deckTitle">HTML Presenter</span>
    </div>
    <div class="nav">
      <button id="bPrev">◀</button>
      <span id="pos">-/-</span>
      <button id="bNext">▶</button>
    </div>
  </header>

  <div class="cardPop" id="spotBox">
    <h4 id="spotHead">Câu hỏi nổi bật</h4>
    <div id="spotText" style="font-size:14px;line-height:1.45"></div>
  </div>

  <div class="cardPop" id="pollBox">
    <h4 id="pollHead">Bình chọn trực tiếp</h4>
    <div id="pollQ" style="font-size:14px;font-weight:600"></div>
    <div class="pollOpts" id="pollOpts"></div>
  </div>

  <div class="stageHost" id="host">
    <div class="stage" id="stage">
      <iframe id="frame" title="slide"></iframe>
      <canvas class="ink" id="ink"></canvas>
      <div class="laser" id="laser"></div>
    </div>
    <div class="cover" id="cover"></div>
  </div>

  <div class="bar">
    <div class="reacts" id="reacts">
      <button data-r="👍">👍</button>
      <button data-r="👏">👏</button>
      <button data-r="❤️">❤️</button>
      <button data-r="💡">💡</button>
      <button data-r="❓">❓</button>
    </div>
    <button class="qaBtn" id="bAsk">Hỏi Q&amp;A</button>
  </div>

  <div class="modal" id="qaModal">
    <div class="sheet">
      <b id="qaHead">Gửi câu hỏi cho diễn giả</b>
      <input id="qaAuthor" maxlength="40" placeholder="Tên của bạn (bỏ trống để ẩn danh)">
      <textarea id="qaText" maxlength="300" placeholder="Nhập câu hỏi (tối đa 300 ký tự)…"></textarea>
      <div class="row">
        <button class="cancel" id="qaCancel">Đóng</button>
        <button class="send" id="qaSend">Gửi câu hỏi</button>
      </div>
    </div>
  </div>
  <div class="toast" id="toast"></div>
<script>
(() => {
  const k = ${JSON.stringify(code)};
  const $ = id => document.getElementById(id);
  const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const storeGet = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const storeSet = (key, val) => { try { localStorage.setItem(key, val); } catch {} };
  let voterId = storeGet('hp_voter');
  if (!voterId) { voterId = Math.random().toString(36).slice(2) + Date.now().toString(36); storeSet('hp_voter', voterId); }
  const pickedKey = id => 'hp_vote_' + id;

  const cid = Math.random().toString(36).slice(2, 10);
  let state = null, deck = null, reviewIdx = null, loadedKey = null, lastPt = null;
  let curRev = 0, curDrawSeq = 0, polling = false;

  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2400);
  }

  function fitStage() {
    if (!deck) return;
    const [W, H] = deck.size || [1920, 1080];
    const st = $('stage'), h = $('host');
    st.style.width = W + 'px'; st.style.height = H + 'px';
    const ink = $('ink');
    if (ink.width !== W || ink.height !== H) { ink.width = W; ink.height = H; }
    const s = Math.min(h.clientWidth / W, h.clientHeight / H) || 0.1;
    st.style.transform = 'translate(-50%,-50%) scale(' + s + ')';
  }
  new ResizeObserver(fitStage).observe($('host'));
  window.addEventListener('resize', fitStage);
  window.addEventListener('orientationchange', () => setTimeout(fitStage, 120));

  function syncFrameStep() {
    const fw = $('frame').contentWindow;
    if (!fw || !state) return;
    try {
      const fd = $('frame').contentDocument;
      if (fd && fd.body && !fd.body.classList.contains('go')) fd.body.classList.add('go');
      fw.postMessage({ deck: 'play' }, '*');
      fw.postMessage({ deck: 'step', step: reviewIdx == null ? (state.step || 0) : 9999 }, '*');
    } catch {}
  }

  $('frame').addEventListener('load', () => setTimeout(syncFrameStep, 80));
  window.addEventListener('message', e => {
    if (e.source === $('frame').contentWindow && e.data && e.data.deck === 'ready') syncFrameStep();
  });

  function render() {
    if (!state || !deck) return;
    const en = state.lang === 'en';
    $('deckTitle').textContent = deck.title;
    const liveIdx = state.index || 0;
    const maxR = Math.max(liveIdx, state.maxReached || 0);
    if (reviewIdx != null && (reviewIdx > maxR || reviewIdx === liveIdx)) reviewIdx = null;
    const showIdx = reviewIdx != null ? reviewIdx : liveIdx;

    $('pos').textContent = (showIdx + 1) + '/' + deck.slides.length;
    $('bPrev').disabled = showIdx <= 0;
    $('bNext').disabled = showIdx >= maxR;
    const lt = $('liveTag');
    if (reviewIdx != null) {
      lt.textContent = en ? '↺ Back to Live' : '↺ Về trực tiếp';
      lt.classList.add('back');
    } else {
      lt.textContent = state.showing ? '● LIVE' : (en ? 'WAITING' : 'CHỜ');
      lt.classList.remove('back');
    }

    const sl = deck.slides[showIdx];
    const nextKey = sl ? (deck.id + ':' + sl.file) : null;
    if (sl && nextKey !== loadedKey) {
      loadedKey = nextKey;
      $('ink').getContext('2d').clearRect(0, 0, $('ink').width, $('ink').height);
      $('laser').style.display = 'none';
      $('frame').src = '/watch/' + encodeURIComponent(k) + '/deck/' + encodeURIComponent(deck.id) + '/' + encodeURI(sl.file);
    } else {
      syncFrameStep();
    }

    const cv = $('cover');
    if (reviewIdx == null && state.screen) {
      cv.className = 'cover on ' + (state.screen === 'white' ? 'white' : '');
      cv.textContent = state.screen === 'end' ? (en ? 'Presentation ended.' : 'Kết thúc trình chiếu.') : '';
    } else {
      cv.className = 'cover';
    }

    const spot = (state.qaList || []).find(q => q.spotlight);
    $('spotBox').classList.toggle('on', !!spot);
    if (spot) {
      $('spotHead').textContent = en ? 'Spotlight Question' : 'Câu hỏi đang chiếu';
      $('spotText').textContent = (spot.author ? spot.author + ': ' : '') + spot.text;
    }

    const p = state.poll;
    $('pollBox').classList.toggle('on', !!p);
    if (p) {
      $('pollHead').textContent = (en ? 'Live Poll' : 'Bình chọn trực tiếp') + (p.open ? '' : (en ? ' (Closed)' : ' (Đã đóng)'));
      $('pollQ').textContent = p.question;
      const totalV = p.options.reduce((s, o) => s + o.votes, 0) || 0;
      const picked = storeGet(pickedKey(p.id));
      $('pollOpts').innerHTML = p.options.map((o, idx) => {
        const pct = totalV ? Math.round((o.votes / totalV) * 100) : 0;
        return '<button class="pollOpt' + (String(idx) === picked ? ' picked' : '') + '" data-vi="' + idx + '"' + (!p.open || picked != null ? ' disabled' : '') + '>'
          + '<div class="fill" style="width:' + pct + '%"></div>'
          + '<span>' + esc(o.text) + '</span><span>' + pct + '% (' + o.votes + ')</span></button>';
      }).join('');
    }

    $('bAsk').textContent = state.qaOpen ? (en ? 'Ask Q&A' : 'Hỏi Q&A') : (en ? 'Q&A Closed' : 'Q&A tạm đóng');
    $('bAsk').disabled = !state.qaOpen;
    $('qaHead').textContent = en ? 'Ask the speaker' : 'Gửi câu hỏi cho diễn giả';
    $('qaAuthor').placeholder = en ? 'Your name (optional)' : 'Tên của bạn (bỏ trống để ẩn danh)';
    $('qaText').placeholder = en ? 'Type your question (max 300 chars)…' : 'Nhập câu hỏi (tối đa 300 ký tự)…';
    $('qaSend').textContent = en ? 'Send' : 'Gửi câu hỏi';
    $('qaCancel').textContent = en ? 'Close' : 'Đóng';
  }

  $('liveTag').onclick = () => { if (reviewIdx != null) { reviewIdx = null; render(); } };
  $('bPrev').onclick = () => {
    if (!state) return;
    const cur = reviewIdx != null ? reviewIdx : (state.index || 0);
    if (cur > 0) { reviewIdx = cur - 1; render(); }
  };
  $('bNext').onclick = () => {
    if (!state) return;
    const liveIdx = state.index || 0;
    const maxR = Math.max(liveIdx, state.maxReached || 0);
    const cur = reviewIdx != null ? reviewIdx : liveIdx;
    if (cur < maxR) { reviewIdx = (cur + 1 === liveIdx) ? null : cur + 1; render(); }
  };

  $('reacts').onclick = async e => {
    const b = e.target.closest('[data-r]'); if (!b) return;
    const r = await fetch('/watch/react?k=' + encodeURIComponent(k), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ emoji: b.dataset.r }),
    }).then(x => x.json()).catch(() => ({}));
    if (r.ok) toast(b.dataset.r);
    else if (r.error) toast(r.error);
  };

  $('bAsk').onclick = () => { if (state && state.qaOpen) $('qaModal').classList.add('on'); };
  $('qaCancel').onclick = () => $('qaModal').classList.remove('on');
  $('qaSend').onclick = async () => {
    const text = $('qaText').value.trim();
    if (!text) return;
    const r = await fetch('/watch/qa?k=' + encodeURIComponent(k), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ author: $('qaAuthor').value.trim(), text }),
    }).then(x => x.json()).catch(() => ({}));
    if (r.ok) {
      $('qaText').value = '';
      $('qaModal').classList.remove('on');
      toast(state && state.lang === 'en' ? 'Question sent!' : 'Đã gửi câu hỏi!');
    } else toast(r.error || 'Lỗi gửi câu hỏi');
  };

  $('pollOpts').onclick = async e => {
    const b = e.target.closest('[data-vi]'); if (!b || !state || !state.poll) return;
    const idx = Number(b.dataset.vi);
    const pid = state.poll.id;
    const r = await fetch('/watch/vote?k=' + encodeURIComponent(k), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ option: idx, voterId }),
    }).then(x => x.json()).catch(() => ({}));
    if (r.ok) { storeSet(pickedKey(pid), String(idx)); toast('✓'); }
    else if (r.error) toast(r.error);
  };

  function onDraw(ev) {
    if (reviewIdx != null || !deck) return;
    const c = $('ink'), ctx = c.getContext('2d');
    const W = c.width, H = c.height;
    if (ev.type === 'clear') { ctx.clearRect(0, 0, W, H); lastPt = null; }
    else if (ev.type === 'start') {
      lastPt = { x: ev.x * W, y: ev.y * H, color: ev.color || '#ff3b30' };
      ctx.fillStyle = lastPt.color; ctx.beginPath(); ctx.arc(lastPt.x, lastPt.y, Math.max(3, W * 0.0022), 0, Math.PI * 2); ctx.fill();
    } else if (ev.type === 'move' && lastPt) {
      const nx = ev.x * W, ny = ev.y * H;
      ctx.strokeStyle = lastPt.color; ctx.lineWidth = Math.max(5, W * 0.0038); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(lastPt.x, lastPt.y); ctx.lineTo(nx, ny); ctx.stroke();
      lastPt = { ...lastPt, x: nx, y: ny };
    } else if (ev.type === 'end') lastPt = null;
    else if (ev.type === 'laser') {
      const ld = $('laser');
      if (!ev.on) ld.style.display = 'none';
      else { ld.style.display = 'block'; ld.style.left = (ev.x * 100) + '%'; ld.style.top = (ev.y * 100) + '%'; }
    }
  }

  function applyPayload(d) {
    if (!d || !d.state) return;
    if (d.rev) curRev = Math.max(curRev, d.rev);
    if (d.drawSeq != null) curDrawSeq = Math.max(curDrawSeq, d.drawSeq);
    state = d.state;
    if (d.deck) { deck = d.deck; fitStage(); }
    render();
  }

  function fetchState() {
    return fetch('/watch/state?k=' + encodeURIComponent(k) + '&cid=' + cid, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d) applyPayload(d); })
      .catch(() => {});
  }

  function startPolling() {
    if (polling) return;
    polling = true;
    const pollOnce = () => {
      fetch('/watch/poll?k=' + encodeURIComponent(k) + '&v=' + curRev + '&d=' + curDrawSeq + '&cid=' + cid, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
        .then(d => {
          if (d) {
            if (d.rev) curRev = Math.max(curRev, d.rev);
            if (d.drawSeq != null) curDrawSeq = Math.max(curDrawSeq, d.drawSeq);
            if (d.changed && d.state) applyPayload(d);
            if (Array.isArray(d.draws) && d.draws.length) d.draws.forEach(onDraw);
          }
          setTimeout(pollOnce, 60);
        })
        .catch(() => setTimeout(pollOnce, 1500));
    };
    pollOnce();
  }

  fetchState();

  if (/\\.trycloudflare\\.com$/i.test(location.hostname)) {
    startPolling();
  } else {
    const es = new EventSource('/watch/events?k=' + encodeURIComponent(k));
    let sseLive = false;
    let lastSse = 0;
    const fallback = () => {
      if (polling) return;
      try { es.close(); } catch {}
      startPolling();
    };
    es.addEventListener('update', e => {
      sseLive = true;
      lastSse = Date.now();
      applyPayload(JSON.parse(e.data));
    });
    es.addEventListener('draw', e => {
      sseLive = true;
      lastSse = Date.now();
      onDraw(JSON.parse(e.data));
    });
    es.addEventListener('ping', () => { sseLive = true; lastSse = Date.now(); });
    es.onerror = () => {
      if (!sseLive || (lastSse && Date.now() - lastSse > 10000)) fallback();
    };
    setTimeout(() => { if (!sseLive) fallback(); }, 1500);
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden) fetchState(); });
  window.addEventListener('online', fetchState);
})();
</script>
</body>
</html>`;
}

class RemoteServer {
  constructor({ getDeck, getState, onCmd, onReaction, onQaSubmit, onPollVote, onClientsChange }) {
    this.getDeck = getDeck;
    this.getState = getState;
    this.onCmd = onCmd;
    this.onReaction = onReaction;
    this.onQaSubmit = onQaSubmit;
    this.onPollVote = onPollVote;
    this.onClientsChange = onClientsChange;

    this.server = null;
    this.presenterClients = new Set();
    this.audienceClients = new Set();
    this.audienceWaiters = new Set();
    this.presenterWaiters = new Set();
    this.audiencePeers = new Map();
    this.presenterPeers = new Map();
    this._lastCounts = { clients: 0, audienceCount: 0 };
    this.rev = 1;
    this.drawSeq = 0;
    this.drawLog = [];
    this.lastReact = new Map();
    this.lastQa = new Map();

    this.token = null;
    this.audienceCode = null;
    this.ip = '';
    this.port = 0;
    this.lanBase = '';
    this.publicBase = null;
    this.info = this.emptyInfo();
  }

  emptyInfo() {
    return {
      running: false, url: '', audienceUrl: '', ip: '', port: 0,
      token: '', audienceCode: '', qrSvg: '', audienceQrSvg: '',
      lanUrl: '', lanAudienceUrl: '', publicBase: null,
      clients: 0, audienceCount: 0,
    };
  }

  prunePeers(map) {
    const cutoff = Date.now() - 35000;
    for (const [cid, ts] of map) {
      if (ts < cutoff) map.delete(cid);
    }
  }

  countClients() {
    this.prunePeers(this.presenterPeers);
    return Math.max(this.presenterClients.size, this.presenterPeers.size);
  }

  countAudience() {
    this.prunePeers(this.audiencePeers);
    return Math.max(this.audienceClients.size, this.audiencePeers.size);
  }

  notifyClientCounts() {
    const clients = this.countClients();
    const audienceCount = this.countAudience();
    if (clients !== this._lastCounts.clients || audienceCount !== this._lastCounts.audienceCount) {
      this._lastCounts = { clients, audienceCount };
      this.onClientsChange?.(this.status());
    }
  }

  touchPeer(map, cid) {
    if (!cid) return;
    map.set(cid, Date.now());
    this.notifyClientCounts();
  }

  rebuildUrls() {
    if (!this.server) return;
    const base = this.publicBase || this.lanBase;
    const url = `${base}/?t=${this.token}`;
    const audienceUrl = `${base}/watch?k=${this.audienceCode}`;
    this.info = {
      running: true,
      url,
      audienceUrl,
      lanUrl: `${this.lanBase}/?t=${this.token}`,
      lanAudienceUrl: `${this.lanBase}/watch?k=${this.audienceCode}`,
      publicBase: this.publicBase,
      ip: this.ip,
      port: this.port,
      token: this.token,
      audienceCode: this.audienceCode,
      qrSvg: qrSvg(url),
      audienceQrSvg: qrSvg(audienceUrl),
      clients: this.countClients(),
      audienceCount: this.countAudience(),
    };
  }

  setPublicBase(baseUrl) {
    this.publicBase = baseUrl ? String(baseUrl).trim().replace(/\/+$/, '') : null;
    this.rebuildUrls();
    return this.status();
  }

  presenterPayload() {
    const d = this.getDeck();
    return {
      rev: this.rev,
      drawSeq: this.drawSeq,
      state: { ...this.getState(), audienceCount: this.countAudience() },
      deck: d ? { title: d.title, slides: d.slides.map(s => ({ title: s.title, notes: s.notes })) } : null,
    };
  }

  audiencePayload() {
    const d = this.getDeck();
    const s = this.getState();
    return {
      rev: this.rev,
      drawSeq: this.drawSeq,
      state: {
        index: s.index,
        maxReached: s.maxReached ?? s.index,
        step: s.step || 0,
        stepTotal: s.stepTotal || 0,
        screen: s.screen || null,
        showing: !!s.showing,
        qaOpen: s.qaOpen !== false,
        reactionsOn: s.reactionsOn !== false,
        lang: s.lang || 'vi',
        qaList: (s.qaList || []).filter(q => q.spotlight).map(q => ({ id: q.id, author: q.author, text: q.text, spotlight: true })),
        poll: s.poll ? {
          id: s.poll.id,
          question: s.poll.question,
          open: !!s.poll.open,
          options: s.poll.options.map(o => ({ text: o.text, votes: o.votes })),
        } : null,
      },
      deck: d ? {
        id: d.id,
        title: d.title,
        size: d.size,
        slides: d.slides.map((sl, idx) => ({
          file: sl.file,
          title: idx <= (s.maxReached ?? s.index) ? sl.title : '',
        })),
      } : null,
    };
  }

  flushAudienceWaiters(stateChanged) {
    if (!this.audienceWaiters.size) return;
    const payload = stateChanged ? this.audiencePayload() : null;
    const items = Array.from(this.audienceWaiters);
    this.audienceWaiters.clear();
    for (const w of items) {
      clearTimeout(w.timer);
      const changed = stateChanged || this.rev > w.afterRev;
      const draws = this.drawLog.filter(x => x.seq > w.afterDraw).map(x => x.ev);
      const body = changed
        ? { ...(payload || this.audiencePayload()), rev: this.rev, drawSeq: this.drawSeq, changed: true, draws }
        : { rev: this.rev, drawSeq: this.drawSeq, changed: false, draws };
      try {
        if (!w.res.headersSent) w.res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        w.res.end(JSON.stringify(body));
      } catch {}
    }
  }

  flushPresenterWaiters() {
    if (!this.presenterWaiters.size) return;
    const body = JSON.stringify({ rev: this.rev, changed: true, ...this.presenterPayload() });
    const items = Array.from(this.presenterWaiters);
    this.presenterWaiters.clear();
    for (const w of items) {
      clearTimeout(w.timer);
      try {
        if (!w.res.headersSent) w.res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        w.res.end(body);
      } catch {}
    }
  }

  broadcast() {
    this.rev++;
    if (this.presenterClients.size) {
      const msg = `event: update\ndata: ${JSON.stringify(this.presenterPayload())}\n\n`;
      for (const res of this.presenterClients) { try { res.write(msg); } catch {} }
    }
    if (this.audienceClients.size) {
      const msg = `event: update\ndata: ${JSON.stringify(this.audiencePayload())}\n\n`;
      for (const res of this.audienceClients) { try { res.write(msg); } catch {} }
    }
    this.flushPresenterWaiters();
    this.flushAudienceWaiters(true);
    const s = this.getState();
    dbg('BROADCAST rev=', this.rev, 'idx=', s && s.index, 'sse=', this.audienceClients.size, 'peers=', this.audiencePeers.size);
  }

  broadcastDraw(ev) {
    this.drawSeq++;
    this.drawLog.push({ seq: this.drawSeq, ev });
    if (this.drawLog.length > 120) this.drawLog.splice(0, this.drawLog.length - 120);
    if (this.audienceClients.size) {
      const msg = `event: draw\ndata: ${JSON.stringify(ev)}\n\n`;
      for (const res of this.audienceClients) { try { res.write(msg); } catch {} }
    }
    this.flushAudienceWaiters(false);
  }

  status() {
    return {
      ...this.info,
      clients: this.countClients(),
      audienceCount: this.countAudience(),
    };
  }

  start() {
    if (this.server) return Promise.resolve(this.status());
    this.token = crypto.randomBytes(4).toString('hex');
    this.audienceCode = crypto.randomBytes(3).toString('hex');
    this.ip = pickLanIp();

    return new Promise((resolve, reject) => {
      const srv = http.createServer(async (req, res) => {
        try {
          const u = new URL(req.url, 'http://localhost');
          const p = u.pathname;

          if (req.method === 'GET' && p === '/health') {
            res.writeHead(200, { 'content-type': 'text/plain' });
            return res.end('ok');
          }

          // ───── Audience routes (/watch...) ─────
          if (p === '/watch' || p.startsWith('/watch/')) {
            const pathDeckMatch = /^\/watch\/([a-f0-9]+)\/deck\/([^/]+)\/(.+)$/i.exec(p);
            const suppliedCode = pathDeckMatch ? pathDeckMatch[1] : u.searchParams.get('k');
            if (suppliedCode !== this.audienceCode) {
              dbg('403', p, 'badCode=', suppliedCode);
              res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
              return res.end('Mã truy cập khán giả không hợp lệ.');
            }
            if (req.method === 'GET' && p === '/watch') {
              dbg('200 /watch from', clientIp(req));
              res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
              return res.end(watchHtml(this.audienceCode));
            }
            if (req.method === 'GET' && p === '/watch/state') {
              const cid = String(u.searchParams.get('cid') || '').slice(0, 64);
              if (cid) this.touchPeer(this.audiencePeers, cid);
              res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
              return res.end(JSON.stringify(this.audiencePayload()));
            }
            if (req.method === 'GET' && p === '/watch/poll') {
              const afterRev = Number(u.searchParams.get('v') || 0);
              const afterDraw = Number(u.searchParams.get('d') || 0);
              const cid = String(u.searchParams.get('cid') || clientIp(req)).slice(0, 64);
              this.touchPeer(this.audiencePeers, cid);
              const draws = this.drawLog.filter(x => x.seq > afterDraw).map(x => x.ev);
              if (this.rev > afterRev || draws.length > 0) {
                const changed = this.rev > afterRev;
                const body = changed
                  ? { ...this.audiencePayload(), rev: this.rev, drawSeq: this.drawSeq, changed: true, draws }
                  : { rev: this.rev, drawSeq: this.drawSeq, changed: false, draws };
                res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
                return res.end(JSON.stringify(body));
              }
              const waiter = { res, afterRev, afterDraw, timer: null };
              waiter.timer = setTimeout(() => {
                this.audienceWaiters.delete(waiter);
                try {
                  if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
                  res.end(JSON.stringify({ rev: this.rev, drawSeq: this.drawSeq, changed: false, draws: [] }));
                } catch {}
              }, 18000);
              this.audienceWaiters.add(waiter);
              req.on('close', () => {
                clearTimeout(waiter.timer);
                this.audienceWaiters.delete(waiter);
              });
              return;
            }
            if (req.method === 'GET' && p === '/watch/events') {
              req.socket?.setNoDelay?.(true);
              res.writeHead(200, {
                'content-type': 'text/event-stream; charset=utf-8',
                'cache-control': 'no-cache, no-transform',
                'x-accel-buffering': 'no',
                connection: 'keep-alive',
              });
              res.flushHeaders?.();
              res.write(`event: update\ndata: ${JSON.stringify(this.audiencePayload())}\n\n`);
              this.audienceClients.add(res);
              this.notifyClientCounts();
              const hb = setInterval(() => { try { res.write('event: ping\ndata: 1\n\n'); } catch {} }, 8000);
              res._hpHb = hb;
              req.on('close', () => {
                clearInterval(hb);
                this.audienceClients.delete(res);
                this.notifyClientCounts();
              });
              return;
            }
            if (req.method === 'GET' && (pathDeckMatch || p.startsWith('/watch/deck/'))) {
              let deckId, rel;
              if (pathDeckMatch) {
                deckId = decodeURIComponent(pathDeckMatch[2]);
                rel = decodeURIComponent(pathDeckMatch[3]);
              } else {
                const parts = decodeURIComponent(p).split('/');
                deckId = parts[3];
                rel = parts.slice(4).join('/');
              }
              const d = this.getDeck();
              const s = this.getState();
              if (!d || (d.id && deckId !== d.id)) {
                dbg('404 deck mismatch', deckId, d && d.id);
                res.writeHead(404); return res.end('Deck not found');
              }
              const normRel = rel.replace(/^\/+/, '');
              const slideIdx = d.slides.findIndex(sl => sl.file === normRel);
              const maxR = Math.max(s.index || 0, s.maxReached || 0);
              if (slideIdx > maxR) {
                dbg('403 future slide', normRel, slideIdx, '>', maxR);
                res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
                return res.end('Slide chưa được trình chiếu.');
              }
              const file = safeResolve(d.root, rel);
              if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
                dbg('404 file missing', rel);
                res.writeHead(404); return res.end('Not found');
              }
              const ext = path.extname(file).toLowerCase();
              if (ext === '.html' || ext === '.htm') {
                const html = stripNotes(fs.readFileSync(file, 'utf8'));
                dbg('200 slide html', normRel);
                res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
                return res.end(html);
              }
              dbg('200 asset', normRel);
              res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
              return fs.createReadStream(file).pipe(res);
            }
            if (req.method === 'POST' && p === '/watch/react') {
              const ip = clientIp(req);
              const now = Date.now();
              if (now - (this.lastReact.get(ip) || 0) < 900) {
                res.writeHead(429, { 'content-type': 'application/json' });
                return res.end(JSON.stringify({ ok: false, error: 'Thao tác hơi nhanh, vui lòng đợi chút.' }));
              }
              const j = await safeJsonBody(req);
              if (!REACTIONS.has(j.emoji)) {
                res.writeHead(400, { 'content-type': 'application/json' });
                return res.end(JSON.stringify({ ok: false, error: 'Cảm xúc không hợp lệ.' }));
              }
              this.lastReact.set(ip, now);
              dbg('REACT', j.emoji, 'from', ip);
              this.onReaction?.({ emoji: j.emoji, at: now });
              res.writeHead(200, { 'content-type': 'application/json' });
              return res.end(JSON.stringify({ ok: true }));
            }
            if (req.method === 'POST' && p === '/watch/qa') {
              const s = this.getState();
              if (s.qaOpen === false) {
                res.writeHead(403, { 'content-type': 'application/json' });
                return res.end(JSON.stringify({ ok: false, error: 'Diễn giả đang tạm khoá đặt câu hỏi.' }));
              }
              const ip = clientIp(req);
              const now = Date.now();
              if (now - (this.lastQa.get(ip) || 0) < 4000) {
                res.writeHead(429, { 'content-type': 'application/json' });
                return res.end(JSON.stringify({ ok: false, error: 'Vui lòng chờ vài giây trước khi gửi câu hỏi tiếp.' }));
              }
              const j = await safeJsonBody(req);
              const text = String(j.text || '').trim().slice(0, 300);
              const author = String(j.author || '').trim().slice(0, 40);
              if (!text) {
                res.writeHead(400, { 'content-type': 'application/json' });
                return res.end(JSON.stringify({ ok: false, error: 'Nội dung câu hỏi trống.' }));
              }
              this.lastQa.set(ip, now);
              dbg('QA', author || 'Anon', ':', text);
              this.onQaSubmit?.({ author, text });
              res.writeHead(200, { 'content-type': 'application/json' });
              return res.end(JSON.stringify({ ok: true }));
            }
            if (req.method === 'POST' && p === '/watch/vote') {
              const j = await safeJsonBody(req);
              const voterId = String(j.voterId || clientIp(req)).slice(0, 64);
              const ok = this.onPollVote ? this.onPollVote(Number(j.option), voterId) : false;
              dbg('VOTE opt=', j.option, 'ok=', ok);
              res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' });
              return res.end(JSON.stringify({ ok: !!ok, error: ok ? undefined : 'Không thể bình chọn.' }));
            }
            res.writeHead(404);
            return res.end();
          }

          // ───── Presenter routes (/?t=...) ─────
          if (u.searchParams.get('t') !== this.token) {
            res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
            return res.end('Token không hợp lệ.');
          }
          if (req.method === 'GET' && p === '/') {
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
            return res.end(presenterHtml(this.token));
          }
          if (req.method === 'GET' && p === '/state') {
            const cid = String(u.searchParams.get('cid') || '').slice(0, 64);
            if (cid) this.touchPeer(this.presenterPeers, cid);
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
            return res.end(JSON.stringify(this.presenterPayload()));
          }
          if (req.method === 'GET' && p === '/poll') {
            const afterRev = Number(u.searchParams.get('v') || 0);
            const cid = String(u.searchParams.get('cid') || clientIp(req)).slice(0, 64);
            this.touchPeer(this.presenterPeers, cid);
            if (this.rev > afterRev) {
              res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
              return res.end(JSON.stringify({ rev: this.rev, changed: true, ...this.presenterPayload() }));
            }
            const waiter = { res, afterRev, timer: null };
            waiter.timer = setTimeout(() => {
              this.presenterWaiters.delete(waiter);
              try {
                if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
                res.end(JSON.stringify({ rev: this.rev, changed: false }));
              } catch {}
            }, 18000);
            this.presenterWaiters.add(waiter);
            req.on('close', () => {
              clearTimeout(waiter.timer);
              this.presenterWaiters.delete(waiter);
            });
            return;
          }
          if (req.method === 'GET' && p === '/events') {
            req.socket?.setNoDelay?.(true);
            res.writeHead(200, {
              'content-type': 'text/event-stream; charset=utf-8',
              'cache-control': 'no-cache, no-transform',
              'x-accel-buffering': 'no',
              connection: 'keep-alive',
            });
            res.flushHeaders?.();
            res.write(`event: update\ndata: ${JSON.stringify(this.presenterPayload())}\n\n`);
            this.presenterClients.add(res);
            this.notifyClientCounts();
            const hb = setInterval(() => { try { res.write('event: ping\ndata: 1\n\n'); } catch {} }, 8000);
            res._hpHb = hb;
            req.on('close', () => {
              clearInterval(hb);
              this.presenterClients.delete(res);
              this.notifyClientCounts();
            });
            return;
          }
          if (req.method === 'POST' && p === '/cmd') {
            const j = await safeJsonBody(req);
            if (!ALLOWED_CMDS.has(j.type)) {
              res.writeHead(400, { 'content-type': 'application/json' });
              return res.end(JSON.stringify({ ok: false, error: 'Unsupported cmd' }));
            }
            this.onCmd(j.type, j.arg);
            res.writeHead(200, { 'content-type': 'application/json' });
            return res.end(JSON.stringify({ ok: true }));
          }
          res.writeHead(404);
          res.end();
        } catch {
          if (!res.headersSent) res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false }));
        }
      });

      srv.on('error', reject);
      srv.listen(0, '0.0.0.0', () => {
        this.server = srv;
        this.port = srv.address().port;
        this.lanBase = `http://${this.ip}:${this.port}`;
        this.rebuildUrls();
        resolve(this.status());
      });
    });
  }

  stop() {
    for (const w of this.audienceWaiters) {
      clearTimeout(w.timer);
      try {
        if (!w.res.headersSent) w.res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        w.res.end(JSON.stringify({ rev: this.rev, drawSeq: this.drawSeq, changed: false, draws: [] }));
      } catch {}
    }
    for (const w of this.presenterWaiters) {
      clearTimeout(w.timer);
      try {
        if (!w.res.headersSent) w.res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        w.res.end(JSON.stringify({ rev: this.rev, changed: false }));
      } catch {}
    }
    this.audienceWaiters.clear();
    this.presenterWaiters.clear();
    for (const res of this.presenterClients) { clearInterval(res._hpHb); try { res.end(); } catch {} }
    for (const res of this.audienceClients) { clearInterval(res._hpHb); try { res.end(); } catch {} }
    this.presenterClients.clear();
    this.audienceClients.clear();
    this.presenterPeers.clear();
    this.audiencePeers.clear();
    this._lastCounts = { clients: 0, audienceCount: 0 };
    const srv = this.server;
    this.server = null;
    this.token = null;
    this.audienceCode = null;
    this.lanBase = '';
    this.publicBase = null;
    this.info = this.emptyInfo();
    if (!srv) return Promise.resolve(this.status());
    return new Promise(resolve => srv.close(() => resolve(this.status())));
  }
}

module.exports = { RemoteServer, pickLanIp, exportQaMarkdown, stripNotes };
