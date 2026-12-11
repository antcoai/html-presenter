// Chụp nhiều trang bằng MỘT Chrome chạy ẩn (mở nhiều thẻ song song) — nhanh hơn hẳn mỗi trang một Chrome.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * @param {string} bin   đường dẫn Chrome
 * @param {{url:string}[]} jobs
 * @param {{W:number,H:number,width?:number,tabs?:number,settle?:number,stop?:()=>boolean,onShot:(job:object,jpg:Buffer)=>void}} o
 */
async function shots(bin, jobs, o) {
  if (typeof WebSocket === 'undefined') return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'opendeck-'));
  const c = spawn(bin, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${tmp}`, '--remote-debugging-port=0', 'about:blank'], { stdio: 'ignore' });
  let dead = false; c.on('error', () => { dead = true; }); c.on('exit', () => { dead = true; });
  try { os.setPriority(c.pid, 10); } catch {}
  let ws;
  try {
    let addr;
    for (let i = 0; i < 150 && !dead; i++) { try { addr = fs.readFileSync(path.join(tmp, 'DevToolsActivePort'), 'utf8').split('\n'); if (addr[1]) break; } catch {} await sleep(100); }
    if (dead || !addr || !addr[1]) return;
    ws = new WebSocket(`ws://127.0.0.1:${addr[0]}${addr[1]}`);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
    let n = 0; const wait = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data), w = wait.get(m.id); if (w) { wait.delete(m.id); w(m.result || {}); } };
    ws.onclose = () => { dead = true; for (const w of wait.values()) w({}); };
    const send = (method, params = {}, sessionId) => new Promise(r => { if (dead) return r({}); const id = ++n; const t = setTimeout(() => { wait.delete(id); r({}); }, 15000); wait.set(id, x => { clearTimeout(t); r(x); }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
    const queue = jobs.slice();
    const tab = async () => {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true }); // cửa sổ riêng: thẻ nền bị Chrome ngừng vẽ, ảnh ra trắng
      const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
      await send('Emulation.setDeviceMetricsOverride', { width: o.W, height: o.H, deviceScaleFactor: 1, mobile: false }, s);
      await send('Emulation.setFocusEmulationEnabled', { enabled: true }, s);
      for (let j; !dead && (j = queue.shift());) {
        while (o.stop && o.stop() === 'wait') await sleep(1000);
        if (o.stop && o.stop()) return;
        await send('Page.navigate', { url: j.url }, s);
        for (let i = 0; i < 60; i++) {   // chờ slide và phông tải xong (tối đa 6 giây)
          await sleep(100);
          const r = await send('Runtime.evaluate', { expression: `(()=>{const f=document.querySelector('iframe'),d=f&&f.contentDocument;return document.readyState==='complete'&&!!d&&d.URL!=='about:blank'&&d.readyState==='complete'&&d.fonts.status==='loaded'})()`, returnByValue: true }, s);
          if (r.result && r.result.value) break;
        }
        await sleep(o.settle || 2400);
        const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 80, clip: { x: 0, y: 0, width: o.W, height: o.H, scale: (o.width || 480) / o.W } }, s);
        if (r.data) o.onShot(j, Buffer.from(r.data, 'base64'));
      }
    };
    await Promise.all(Array.from({ length: Math.min(o.tabs || 3, jobs.length) }, tab));
  } finally {
    try { if (ws) ws.close(); } catch {}
    c.kill(); setTimeout(() => fs.rm(tmp, { recursive: true, force: true, maxRetries: 3 }, () => {}), 1500);
  }
}
module.exports = { shots };
