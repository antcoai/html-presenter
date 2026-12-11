// Quay bộ slide thành video: phục vụ slide qua một máy chủ riêng chỉ chứa bộ đó, chụp từng khung hình, đưa thẳng vào ffmpeg.
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { safeResolve } = require('../lib/deck');
const { FPS } = require('./plan');

const MIME = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.webm': 'video/webm' };
const HIDE = '<style data-hp>aside.notes{display:none!important}</style>';

function findFfmpeg() {
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const dirs = [process.resourcesPath && path.join(process.resourcesPath, 'ffmpeg'), ...(process.env.PATH || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];
  return [process.env.HP_FFMPEG, ...dirs.filter(Boolean).map(d => path.join(d, exe))].find(p => p && fs.existsSync(p)) || null;
}

// Trang bọc: hai khung chồng nhau để chuyển slide, thêm phụ đề.
const stage = (W, H) => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#000;overflow:hidden}iframe{position:fixed;left:0;top:0;width:${W}px;height:${H}px;border:0;background:#fff}
#sub{position:fixed;left:8%;right:8%;bottom:${Math.round(H * 0.035)}px;z-index:9;text-align:center;pointer-events:none}
#sub span{display:inline-block;max-width:100%;padding:.28em .7em;border-radius:.35em;background:rgba(10,12,16,.82);color:#fff;font:600 ${Math.round(H * 0.03)}px/1.35 "Be Vietnam Pro","Inter","Noto Sans","Segoe UI",system-ui,sans-serif}</style>
<div id="sub"></div><script>
let cur=null,nu=null,waiting=null;const sleep=ms=>new Promise(r=>setTimeout(r,ms));
addEventListener('message',e=>{if(nu&&e.source===nu.contentWindow&&e.data&&e.data.deck==='ready')nu._ready=true});
const clock=f=>f&&f.contentWindow&&f.contentWindow.__hp;
async function hpLoad(url){nu=document.createElement('iframe');nu.style.opacity=0;nu.src=url;const f=nu;
  await new Promise(r=>{f.onload=r;setTimeout(r,15000);document.body.insertBefore(f,document.getElementById('sub'))});
  const t0=performance.now();
  while(!f._ready&&performance.now()-t0<2500){await sleep(16);if(!clock(f))break;if(performance.now()-t0>500){if(!f._own)try{f._own=/deck['"]?\\s*:\\s*['"]ready/.test(f.contentDocument.documentElement.innerHTML)||[...f.contentDocument.scripts].some(s=>s.src)}catch{}if(!f._own)break;await clock(f).step(16)}}
  try{await Promise.race([f.contentDocument.fonts.ready,sleep(3000)]);await Promise.race([Promise.all([...f.contentDocument.images].map(i=>i.decode().catch(()=>{}))),sleep(3000)])}catch{}
  try{f.contentWindow.postMessage({deck:'play'},'*')}catch{}
  await sleep(30);if(clock(f))await clock(f).step(0)}
async function hpFrame(dt,k,mode,sub){let busy=false;
  if(nu){const e=1-Math.pow(1-k,3);
    nu.style.opacity=mode==='slide'?1:k;nu.style.transform=mode==='slide'&&k<1?'translateX('+(1-e)*100+'%)':mode==='zoom'&&k<1?'scale('+(1.12-.12*e)+')':'';
    if(k>=1){if(cur)cur.remove();cur=nu;nu=null;cur.style.opacity=1;cur.style.transform=''}busy=true}
  const c=clock(nu||cur);if(c)busy=(await c.step(dt))||busy;
  const s=document.getElementById('sub');if((s._t||'')!==sub){s._t=sub;s.textContent='';if(sub){const x=document.createElement('span');x.textContent=sub;s.append(x)}busy=true}
  return busy}
</script>`;

/** Máy chủ tạm, chỉ phục vụ đúng thư mục bộ slide; đường dẫn có mã bí mật. */
function serve(root, [W, H]) {
  const token = crypto.randomBytes(16).toString('hex');
  const real = fs.realpathSync(root);
  const server = http.createServer((req, res) => {
    const bad = () => { res.writeHead(404); res.end(); };
    let p; try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return bad(); }
    if (p === `/${token}/`) { res.writeHead(200, { 'content-type': MIME['.html'] }); return res.end(stage(W, H)); }
    if (!p.startsWith(`/${token}/d/`)) return bad();
    const f = safeResolve(root, p.slice(token.length + 4).split('/').map(encodeURIComponent).join('/'));
    try { if (!f || !fs.statSync(f).isFile() || !(fs.realpathSync(f) + path.sep).startsWith(real + path.sep)) return bad(); } catch { return bad(); }
    const type = MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', size = fs.statSync(f).size;
    if (type.startsWith('text/html')) { const h = fs.readFileSync(f, 'utf8'); res.writeHead(200, { 'content-type': type }); return res.end(/<\/head>/i.test(h) ? h.replace(/<\/head>/i, () => HIDE + '</head>') : HIDE + h); }
    const r = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    if (r && +r[1] < size) { const a = +r[1], b = r[2] ? Math.min(+r[2], size - 1) : size - 1; res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': b - a + 1 }); return fs.createReadStream(f, { start: a, end: b }).pipe(res); }
    res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': size });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', () => { const origin = `http://127.0.0.1:${server.address().port}`; res({ origin, base: `${origin}/${token}/`, close: () => { server.closeAllConnections(); server.close(); } }); }); });
}

/** Mở trang quay; slide chỉ được tải file của chính bộ đó (không ra Internet, không vào mạng nội bộ). */
async function openStage(openPage, root, size) {
  const srv = await serve(root, size);
  let page;
  try {
    page = await openPage({ W: size[0], H: size[1] });
    page.on((m, p) => { if (m === 'Fetch.requestPaused') (p.request.url.startsWith(srv.base) ? page.send('Fetch.continueRequest', { requestId: p.requestId }) : page.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' })).catch(() => {}); });
    await page.send('Page.enable'); await page.send('Runtime.enable');
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  } catch (e) { if (page) page.close(); srv.close(); throw e; }
  return {
    page, base: srv.base, url: file => srv.base + 'd/' + file.split('/').map(encodeURIComponent).join('/'),
    async ev(expression) { const r = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text); return r.result.value; },
    async shot(quality = 92) { return Buffer.from((await page.send('Page.captureScreenshot', { format: 'jpeg', quality, clip: { x: 0, y: 0, width: size[0], height: size[1], scale: 1 } })).data, 'base64'); },
    close() { page.close(); srv.close(); },
  };
}

/** Ảnh tĩnh của slide (hiệu ứng ở trạng thái cuối) — dùng cho trợ lý AI xem lại. */
async function stills({ openPage, root, size, files }) {
  const st = await openStage(openPage, root, size), out = [];
  try {
    for (const f of files) { await st.page.send('Page.navigate', { url: st.url(f) + '?final' }); await new Promise(r => setTimeout(r, 1800)); out.push(await st.shot(80).catch(() => null)); }
  } finally { st.close(); }
  return out;
}

function ff(bin, args, { input, signal, onSpawn } = {}) {
  return new Promise((res, rej) => {
    const c = spawn(bin, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    let err = ''; const out = [];
    c.stdout.on('data', d => out.push(d)); c.stderr.on('data', d => { err = (err + d).slice(-2000); });
    const stop = () => c.kill('SIGKILL');
    if (signal) signal.aborted ? stop() : signal.addEventListener('abort', stop, { once: true });
    c.on('error', rej);
    c.on('close', code => { if (signal) signal.removeEventListener('abort', stop); code === 0 ? res(Buffer.concat(out)) : rej(new Error(signal && signal.aborted ? 'Đã dừng' : 'ffmpeg lỗi: ' + (err.trim().split('\n').pop() || code))); });
    if (onSpawn) onSpawn(c);
  });
}
const RATE = 48000;
/** File tiếng → PCM 16-bit mono 48 kHz */
const pcm = (bin, file, signal) => ff(bin, ['-i', file, '-f', 's16le', '-ac', '1', '-ar', String(RATE), '-'], { signal });

/**
 * o: { openPage, ffmpeg, root, size, slides:[{file, transition, transitionDuration, pcm:Buffer|null}], plan, subtitles, out, poster, signal, onProgress(0..1) }
 */
async function render(o) {
  const { signal, ffmpeg, plan: pl } = o;
  const stopIf = () => { if (signal.aborted) throw new Error('Đã dừng'); };
  const [W, H] = o.size, k = Math.min(1, 1920 / Math.max(W, H)), ow = Math.round(W * k / 2) * 2, oh = Math.round(H * k / 2) * 2;
  // tiếng: mỗi slide dài đúng số khung hình × 1600 mẫu nên không lệch dần
  const apath = o.out + '.pcm', fd = fs.openSync(apath, 'w');
  const total = pl.reduce((n, p) => n + p.frames, 0);
  let st, enc, encChild, done = 0;
  try {
    try {
      pl.forEach((p, i) => {
        const seg = Buffer.alloc(p.frames * (RATE / FPS) * 2), v = o.slides[i].pcm;
        if (v) v.copy(seg, Math.round(p.voiceAt * RATE) * 2, 0, Math.min(v.length, seg.length - Math.round(p.voiceAt * RATE) * 2));
        fs.writeSync(fd, seg);
      });
    } finally { fs.closeSync(fd); }
    st = await openStage(o.openPage, o.root, o.size);
    await st.page.send('Page.addScriptToEvaluateOnNewDocument', { source: fs.readFileSync(path.join(__dirname, 'clock.js'), 'utf8') });
    const loaded = new Promise(r => st.page.on(m => m === 'Page.loadEventFired' && r()));
    await st.page.send('Page.navigate', { url: st.base });
    await Promise.race([loaded, new Promise(r => setTimeout(r, 10000))]);
    const hasVoice = o.slides.some(s => s.pcm);
    enc = ff(ffmpeg, ['-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', apath,
      '-vf', `scale=${ow}:${oh}:flags=lanczos:in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p`, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', ...(hasVoice ? ['-af', 'loudnorm=I=-16:TP=-1.5:LRA=11'] : []), '-ar', String(RATE), '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-f', 'mp4', o.out],
    { input: true, signal, onSpawn: c => { encChild = c; c.stdin.on('error', () => {}); } });
    let failed = null; enc.catch(e => { failed = e; });
    const write = buf => new Promise((res, rej) => {
      if (failed || encChild.exitCode !== null) return rej(failed || new Error('ffmpeg dừng giữa chừng'));
      if (encChild.stdin.write(buf)) return res();
      const ok = () => { encChild.off('close', no); res(); }, no = () => { encChild.stdin.off('drain', ok); rej(failed || new Error('ffmpeg dừng giữa chừng')); };
      encChild.stdin.once('drain', ok); encChild.once('close', no);
    });
    let buf = null;
    for (let i = 0; i < pl.length; i++) {
      const p = pl[i], s = o.slides[i], mode = s.transition || 'fade';
      const tf = i === 0 || mode === 'none' ? 1 : Math.min(p.frames, Math.max(2, Math.round((s.transitionDuration || (mode === 'fade' ? 0.45 : 0.6)) * FPS)));
      stopIf();
      await st.ev(`hpLoad(${JSON.stringify(st.url(s.file))})`);
      for (let f = 0; f < p.frames; f++) {
        stopIf();
        const t = f / FPS, c = o.subtitles ? p.cues.find(x => t >= x.from && t < x.to) : null;
        const busy = await st.ev(`hpFrame(${f ? 1000 / FPS : 0},${Math.min(1, (f + 1) / tf)},${JSON.stringify(mode)},${JSON.stringify(c ? c.text : '')})`);
        if (busy || !buf || f < 4) buf = await st.shot();
        await write(buf);
        if (i === 0 && o.poster && f === Math.min(p.frames - 1, 80)) fs.writeFileSync(o.poster, buf);
        done++;
        if (done % 10 === 0) o.onProgress(done / total);
      }
    }
    encChild.stdin.end();
    await enc;
  } finally {
    if (st) st.close();
    if (encChild && encChild.exitCode === null) encChild.kill('SIGKILL');
    if (enc) enc.catch(() => {});
    fs.rmSync(apath, { force: true });
  }
}
module.exports = { render, stills, openStage, pcm, findFfmpeg, RATE };
