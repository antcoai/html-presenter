// Mở một trang Chrome chạy ẩn và điều khiển qua DevTools Protocol. → { send(method, params), on(fn), close() }
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

let chromeBin;
function findChrome() {
  const list = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ...['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].flatMap(n => ['/usr/bin/', '/usr/local/bin/', '/snap/bin/'].map(d => d + n))];
  return (chromeBin = chromeBin || list.find(p => p && fs.existsSync(p)));
}
async function chromePage({ W, H }) {
  const bin = findChrome();
  if (!bin) throw new Error('Máy này không có Chrome/Edge để quay slide');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-chrome-'));
  const child = spawn(bin, ['--headless=new', '--remote-debugging-pipe', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--force-color-profile=srgb', '--force-device-scale-factor=1', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--user-data-dir=${dir}`, `--window-size=${W},${H}`, 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const [, , , wr, rd] = child.stdio;
  const pending = new Map(), subs = [];
  let n = 0, dead = null, session;
  const die = e => { if (dead) return; dead = e; for (const p of pending.values()) p.rej(e); pending.clear(); fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {}); };
  child.on('error', e => die(e)); child.on('exit', () => die(new Error('Trình duyệt quay slide đã dừng')));
  wr.on('error', () => {}); rd.on('error', () => {});
  let parts = [];
  rd.on('data', d => {
    let i;
    while ((i = d.indexOf(0)) >= 0) { parts.push(d.subarray(0, i)); d = d.subarray(i + 1); const m = JSON.parse(Buffer.concat(parts).toString('utf8')); parts = [];
      if (m.id) { const p = pending.get(m.id); pending.delete(m.id); if (p) m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
      else subs.forEach(f => f(m.method, m.params)); }
    if (d.length) parts.push(d);
  });
  const raw = (method, params, sessionId) => new Promise((res, rej) => {
    if (dead) return rej(dead);
    const id = ++n; pending.set(id, { res, rej });
    wr.write(JSON.stringify({ id, method, params: params || {}, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
  const close = () => { child.kill('SIGTERM'); const t = setTimeout(() => child.kill('SIGKILL'), 3000); t.unref(); };
  try {
    const { targetId } = await raw('Target.createTarget', { url: 'about:blank' });
    session = (await raw('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    const send = (m, p) => raw(m, p, session);
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    return { send, on: f => subs.push(f), close };
  } catch (e) { close(); throw e; }
}
module.exports = { chromePage, findChrome };
