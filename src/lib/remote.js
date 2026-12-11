// Máy chủ HTTP/SSE điều khiển trình chiếu từ điện thoại qua mạng LAN (có mã QR).
'use strict';
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const { qrSvg } = require('./qrcode');

const ALLOWED_CMDS = new Set(['next', 'prev', 'first', 'last', 'goto', 'black', 'white', 'replay', 'timerToggle', 'timerReset', 'end']);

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

function remoteHtml(token) {
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>Điều khiển trình chiếu</title>
<style>
  :root{--bg:#141414;--card:#202020;--line:#323232;--txt:#f2f2f2;--mut:#9c9c9c;--acc:#d35230;--warn:#f5a623;--red:#ff453a}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  html,body{margin:0;height:100%;background:var(--bg);color:var(--txt);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
  body{display:flex;flex-direction:column;padding:14px;gap:12px;max-width:540px;margin:0 auto}
  .top{display:flex;align-items:center;justify-content:space-between;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 16px}
  .pos{font-size:18px;font-weight:700}
  .step{font-size:13px;color:var(--acc);font-weight:600;margin-left:6px}
  .tm{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums}
  .tm.warn{color:var(--warn)} .tm.over{color:var(--red)}
  .title{font-size:13px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 4px}
  .notes{flex:1;min-height:110px;overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;font-size:17px;line-height:1.55;white-space:pre-wrap}
  .notes.empty{color:var(--mut);font-style:italic}
  .nav{display:grid;grid-template-columns:1fr 1.35fr;gap:10px}
  button{border:0;border-radius:14px;font:inherit;color:var(--txt);background:var(--card);border:1px solid var(--line);cursor:pointer;touch-action:manipulation}
  button:active{transform:scale(.97);opacity:.9}
  .nav button{height:76px;font-size:20px;font-weight:700}
  .nav .next{background:var(--acc);border-color:var(--acc);color:#fff}
  .acts{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
  .acts button{height:48px;font-size:13px;font-weight:600;padding:0 6px}
  .acts button.on{background:var(--acc);border-color:var(--acc);color:#fff}
  .st{text-align:center;font-size:12px;color:var(--mut)}
</style>
</head>
<body>
  <div class="top">
    <div><span class="pos" id="pos">Slide - / -</span><span class="step" id="step"></span></div>
    <div class="tm" id="tm">0:00:00</div>
  </div>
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
  <div class="st" id="st">Đã kết nối LAN</div>
<script>
(() => {
  const token = ${JSON.stringify(token)};
  const $ = id => document.getElementById(id);
  let state = null, deck = null;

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
    const total = state.total || (deck && deck.slides.length) || 0;
    const i = state.index || 0;
    $('pos').textContent = 'Slide ' + (i + 1) + ' / ' + total;
    $('step').textContent = state.stepTotal > 0 ? '· Bước ' + state.step + '/' + state.stepTotal : '';
    const sl = deck && deck.slides[i];
    $('title').textContent = sl ? sl.title : (deck ? deck.title : '');
    const n = sl && sl.notes;
    $('notes').textContent = n || 'Slide này chưa có ghi chú.';
    $('notes').classList.toggle('empty', !n);
    $('bBlack').classList.toggle('on', state.screen === 'black');
    $('bWhite').classList.toggle('on', state.screen === 'white');
    tick();
  }

  $('bPrev').onclick = () => cmd('prev');
  $('bNext').onclick = () => cmd('next');
  $('bBlack').onclick = () => cmd('black');
  $('bWhite').onclick = () => cmd('white');
  $('bReplay').onclick = () => cmd('replay');
  $('bTimer').onclick = () => cmd('timerToggle');

  let sx = null;
  document.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  document.addEventListener('touchend', e => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx;
    sx = null;
    if (Math.abs(dx) > 65) cmd(dx < 0 ? 'next' : 'prev');
  }, { passive: true });

  const es = new EventSource('/events?t=' + encodeURIComponent(token));
  es.addEventListener('update', e => {
    const d = JSON.parse(e.data);
    state = d.state;
    if (d.deck) deck = d.deck;
    $('st').textContent = state && state.showing ? 'Đang trình chiếu' : 'Đang chờ trình chiếu';
    render();
  });
  es.onerror = () => { $('st').textContent = 'Mất kết nối, đang thử lại…'; };
})();
</script>
</body>
</html>`;
}

class RemoteServer {
  constructor({ getDeck, getState, onCmd, onClientsChange }) {
    this.getDeck = getDeck;
    this.getState = getState;
    this.onCmd = onCmd;
    this.onClientsChange = onClientsChange;
    this.server = null;
    this.clients = new Set();
    this.token = null;
    this.info = { running: false, url: '', ip: '', port: 0, token: '', qrSvg: '', clients: 0 };
  }

  payload() {
    const d = this.getDeck();
    return {
      state: this.getState(),
      deck: d ? { title: d.title, slides: d.slides.map(s => ({ title: s.title, notes: s.notes })) } : null,
    };
  }

  broadcast() {
    if (!this.clients.size) return;
    const msg = `event: update\ndata: ${JSON.stringify(this.payload())}\n\n`;
    for (const res of this.clients) {
      try { res.write(msg); } catch {}
    }
  }

  status() {
    return { ...this.info, clients: this.clients.size };
  }

  start() {
    if (this.server) return Promise.resolve(this.status());
    this.token = crypto.randomBytes(4).toString('hex');
    const ip = pickLanIp();

    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://localhost');
        if (u.searchParams.get('t') !== this.token) {
          res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
          return res.end('Token không hợp lệ.');
        }
        if (req.method === 'GET' && u.pathname === '/') {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
          return res.end(remoteHtml(this.token));
        }
        if (req.method === 'GET' && u.pathname === '/events') {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
            connection: 'keep-alive',
          });
          res.write(`event: update\ndata: ${JSON.stringify(this.payload())}\n\n`);
          this.clients.add(res);
          this.onClientsChange?.(this.status());
          req.on('close', () => {
            this.clients.delete(res);
            this.onClientsChange?.(this.status());
          });
          return;
        }
        if (req.method === 'POST' && u.pathname === '/cmd') {
          let body = '';
          req.on('data', c => { if (body.length < 4096) body += c; });
          req.on('end', () => {
            try {
              const j = JSON.parse(body || '{}');
              if (!ALLOWED_CMDS.has(j.type)) {
                res.writeHead(400, { 'content-type': 'application/json' });
                return res.end(JSON.stringify({ ok: false, error: 'Unsupported cmd' }));
              }
              this.onCmd(j.type, j.arg);
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ ok: true }));
            } catch {
              res.writeHead(400, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ ok: false }));
            }
          });
          return;
        }
        res.writeHead(404);
        res.end();
      });

      srv.on('error', reject);
      srv.listen(0, '0.0.0.0', () => {
        this.server = srv;
        const port = srv.address().port;
        const url = `http://${ip}:${port}/?t=${this.token}`;
        this.info = { running: true, url, ip, port, token: this.token, qrSvg: qrSvg(url), clients: 0 };
        resolve(this.status());
      });
    });
  }

  stop() {
    for (const res of this.clients) { try { res.end(); } catch {} }
    this.clients.clear();
    const srv = this.server;
    this.server = null;
    this.token = null;
    this.info = { running: false, url: '', ip: '', port: 0, token: '', qrSvg: '', clients: 0 };
    if (!srv) return Promise.resolve(this.status());
    return new Promise(resolve => srv.close(() => resolve(this.status())));
  }
}

module.exports = { RemoteServer, pickLanIp };
