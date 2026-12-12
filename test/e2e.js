// Kiểm thử từ đầu đến cuối bản web: Chrome thật, chuột và bàn phím thật, ffmpeg thật.
//   npm run test:e2e              giọng đọc giả (nhanh, không tốn lượt Blaze)
//   HP_E2E_REAL=1 npm run test:e2e   giọng Blaze thật (cần khoá)
// Ảnh chụp từng bước nằm trong thư mục in ra ở cuối. Không đụng dữ liệu thật.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert');
const { spawn, execFileSync } = require('child_process');
const { chromePage } = require('../src/video/page');
const APP = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-e2e-')), ROOT = path.join(DIR, 'root'), DATA = path.join(DIR, 'data'), SHOTS = path.join(DIR, 'anh');
for (const d of [ROOT, DATA, SHOTS]) fs.mkdirSync(d);
const wait = ms => new Promise(r => setTimeout(r, ms));
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { maxBuffer: 1e8 });
const probe = f => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_streams', '-show_format', f]).toString());
const PORT = 4300 + Math.floor(Math.random() * 500), BASE = `http://127.0.0.1:${PORT}`;
let srv, tts, log = '', steps = 0, failures = 0;
const said = [];

/** Blaze giả: cùng kiểu API; đọc dài ~ theo số chữ. Câu có “LỖI MỘT LẦN” hỏng lần đầu để thử làm lại. */
async function fakeBlaze() {
  const jobs = new Map(); let n = 0, flaky = true;
  tts = http.createServer(async (q, r) => {
    const js = (v, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(v)); };
    if (q.headers.authorization !== 'Bearer khoa-thu-nghiem') return js({}, 401);
    if (q.url === '/v1/tts/list-speaker-ids') return js({ list_speakers: [['HN-Nu-1-TM', 'BTV Hương Giang', 'Female', 'Hà Nội'], ['HN-Nam-1-TM', 'BTV Minh Tùng', 'Male', 'Hà Nội']].map(([id, name, gender, province]) => ({ id, name, gender, province, language: 'vi', category: 'blaze' })) });
    if (q.method === 'POST') { let b = ''; for await (const c of q) b += c; b = JSON.parse(b); if (/LỖI MỘT LẦN/.test(b.query) && flaky) { flaky = false; return js({}, 503); } said.push(b); jobs.set(String(++n), b); return js({ id: String(n) }, 202); }
    const m = /^\/v1\/tts\/(\d+)\/(info|download)$/.exec(q.url); if (!m) return js({}, 404);
    if (m[2] === 'info') { const b = jobs.get(m[1]); b.polls = (b.polls || 0) + 1; return js({ status: b.polls > 1 ? 'completed' : 'processing' }); }
    r.writeHead(200); r.end(ff('-f', 'lavfi', '-i', `sine=frequency=440:duration=${Math.max(0.8, jobs.get(m[1]).query.length / 15)}`, '-ar', '24000', '-f', 'wav', '-'));
  });
  await new Promise(r => tts.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${tts.address().port}/v1`;
}
let env;
async function startServer() {
  srv = spawn(process.execPath, [path.join(APP, 'web/server.js'), '--port', String(PORT), '--root', ROOT], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/login.html'); return; } catch { await wait(100); } }
  throw new Error('Máy chủ không chạy: ' + log);
}
const stopServer = () => new Promise(r => { srv.once('exit', r); srv.kill('SIGTERM'); });

async function browser() {
  const p = await chromePage({ W: 1280, H: 820 }), errs = [];
  p.on((m, x) => { if (m === 'Runtime.exceptionThrown') errs.push(x.exceptionDetails.exception ? x.exceptionDetails.exception.description : x.exceptionDetails.text); });
  await p.send('Page.enable'); await p.send('Runtime.enable'); await p.send('DOM.enable');
  // Bộ này thử các tính năng khác: bỏ tour người mới và hộp kết nối AI (đã có test/e2e-connect.js lo).
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('hp-guide-done','1');sessionStorage.setItem('hp-ai-later','1')}catch{}" });
  const b = {
    p, errs,
    async ev(e) { const r = await p.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(e + ' → ' + (r.exceptionDetails.exception || {}).description); return r.result.value; },
    async until(e, ms = 15000) { const t = Date.now(); for (;;) { let v; try { v = await b.ev(e); } catch {} if (v) return v; if (Date.now() - t > ms) throw new Error('Chờ mãi không thấy: ' + e); await wait(120); } },
    async go(u) { await p.send('Page.navigate', { url: BASE + u }); await wait(600); await b.until("document.readyState==='complete'"); await wait(500); },
    /** Bấm chuột thật; báo lỗi nếu phần tử bị che. */
    async click(sel) {
      const js = `(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();if(!r.width||!r.height)return null;const x=r.x+r.width/2,y=r.y+r.height/2,t=document.elementFromPoint(x,y);return {x,y,ok:!!t&&(e===t||e.contains(t)||t.contains(e)),t:t&&t.outerHTML.slice(0,80)}})()`;
      await b.until(`(${js})?.ok`, 6000).catch(async () => { throw new Error(`Không bấm được ${sel}: ${JSON.stringify(await b.ev(js))}`); });
      const { x, y } = await b.ev(js);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
      await wait(200);
    },
    async type(sel, text) { await b.click(sel); await b.ev(`document.querySelector(${JSON.stringify(sel)}).select()`); await p.send('Input.insertText', { text }); },
    async key(key, code, vk) { for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key, code: code || key, windowsVirtualKeyCode: vk, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); await wait(250); },
    async file(sel, f) { const { root } = await p.send('DOM.getDocument'); const { nodeId } = await p.send('DOM.querySelector', { nodeId: root.nodeId, selector: sel }); await p.send('DOM.setFileInputFiles', { nodeId, files: [f] }); },
    async shot(n) { fs.writeFileSync(path.join(SHOTS, n + '.png'), Buffer.from((await p.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); },
    call: (u, body, x = {}) => b.ev(`fetch(${JSON.stringify(u)},${JSON.stringify(body === undefined ? x : { method: 'POST', headers: { 'content-type': 'application/json', 'x-hp': '1' }, body: JSON.stringify(body), ...x })}).then(async r=>({status:r.status,text:(await r.text()).slice(0,4000)}))`),
  };
  return b;
}
async function step(name, fn, b) {
  const t = Date.now(); steps++;
  try { await fn(); console.log(`✔ ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`); }
  catch (e) { failures++; console.log(`✖ ${name}\n    ${e.message}`); if (b) await b.shot('LOI-' + steps).catch(() => {}); }
}

(async () => {
  const real = !!process.env.HP_E2E_REAL;
  env = { ...process.env, HP_DATA: DATA, ...(real ? {} : { HP_BLAZE_URL: await fakeBlaze(), BLAZE_TTS_KEY: 'khoa-thu-nghiem' }) };
  fs.cpSync(path.join(APP, 'src/ai/chuan/template'), path.join(ROOT, 'bai-mau'), { recursive: true });
  execFileSync('zip', ['-qr', path.join(DIR, 'bai-cua-lan.zip'), '.'], { cwd: path.join(ROOT, 'bai-mau') });
  await startServer();
  const a = await browser(), l = await browser();
  const videosOf = async b => JSON.parse((await b.call('/api/video/list', { args: [] })).text).list;
  let vid;

  await step('Chưa đăng nhập: mọi trang đều dẫn về trang đăng nhập', async () => {
    for (const u of ['/', '/editor.html', '/presenter.html']) { await a.go(u); assert.equal(await a.ev('location.pathname'), '/login.html'); }
    await a.until("h.textContent==='Tạo tài khoản quản trị'");
  }, a);
  await step('Tạo tài khoản quản trị (mật khẩu ngắn bị từ chối)', async () => {
    await a.type('[name=name]', 'Chủ Máy'); await a.type('[name=username]', 'chu'); await a.type('[name=password]', 'ngan'); await a.click('#go');
    await a.until("/8 ký tự/.test(err.textContent)");
    await a.type('[name=password]', 'matkhau12'); await a.key('Enter', 'Enter', 13);
    await a.until("location.pathname==='/'&&document.querySelector('#bAcc')");
  }, a);
  await step('Quản trị viên thêm thành viên', async () => {
    await a.click('#bAcc'); await a.type('#accAdd [name=username]', 'lan'); await a.type('#accAdd [name=name]', 'Lan'); await a.type('#accAdd [name=password]', 'matkhau99'); await a.click('#accAdd button');
    await a.until("/Lan/.test(accUsers.textContent)"); await a.shot('01-tai-khoan'); await a.click('#dAcc .cls');
  }, a);
  await step('Quản trị viên mở gói slide có sẵn trên máy', async () => {
    await a.call('/api/open', { path: path.join(ROOT, 'bai-mau') }); await a.until("document.body.classList.contains('has')&&bVideo.disabled===false");
  }, a);
  await step('Thành viên đăng nhập (sai mật khẩu bị từ chối)', async () => {
    await l.go('/'); await l.until("h.textContent==='Đăng nhập'&&sw.hidden");
    await l.type('[name=username]', 'lan'); await l.type('[name=password]', 'saimatkhau'); await l.click('#go'); await l.until("/Sai tên/.test(err.textContent)");
    await l.type('[name=password]', 'matkhau99'); await l.click('#go'); await l.until("location.pathname==='/'&&document.querySelector('#bAcc')");
    assert.equal(await l.ev("document.body.classList.contains('has')"), false, 'thấy slide đang mở của người khác');
    assert.equal(await l.ev("nDeck.textContent+nVid.textContent"), '00');
  }, l);
  await step('Thành viên tải gói .zip lên', async () => {
    await l.file('#zipPick', path.join(DIR, 'bai-cua-lan.zip')); await l.until("document.body.classList.contains('has')&&!bVideo.disabled"); await l.shot('02-da-mo');
    assert.equal(await l.ev("document.querySelectorAll('#list .it2').length"), 5);
  }, l);
  await step('Thành viên sửa slide: thêm ghi chú, hoàn tất lưu', async () => {
    await l.until("document.querySelector('#hpEd')?.contentWindow.__editor"); await wait(800);
    await l.ev("window.__mark=1"); await l.click('#list [data-i="1"]'); await wait(1000);
    const t0 = Date.now(); await l.click('#bEdit'); await l.until("location.pathname==='/editor.html'&&hpEditor.on"); console.log(`    mở trình sửa: ${Date.now() - t0}ms`);
    assert.equal(await l.ev("window.__mark"), 1, 'trang bị tải lại'); assert.equal(await l.ev("hpEd.contentWindow.__editor.idx"), 1);
    assert.ok(await l.ev("hpEd.contentDocument.querySelectorAll('#slideList > *').length>=5&&getComputedStyle(hpEd).visibility==='visible'"));
    await l.ev("hpEd.contentWindow.__editor.loadSlide(2)"); await wait(600); await l.ev('history.back()'); await l.until("location.pathname==='/'&&!hpEditor.on&&hpEd.style.visibility==='hidden'"); await l.until("document.querySelector('#list .cur').dataset.i==='2'");
    await l.ev('history.forward()'); await l.until("location.pathname==='/editor.html'&&hpEditor.on");
    const r = await l.call('/api/edit/slides', { args: ['meta', { i: 1, notes: 'Ghi chú mới của Lan.' }] }); assert.ok(JSON.parse(r.text).ok);
    await l.shot('03-trinh-sua'); await l.ev("{const w=hpEd.contentWindow.__editor,e=w.doc.querySelector('.stage [data-hp]');w.op([{op:'attr',id:+e.getAttribute('data-hp'),name:'title',value:'da-sua'}])}"); await wait(800);
    await l.ev("hpEd.contentDocument.querySelector('#bBack').click()"); await l.until("location.pathname==='/'&&!hpEditor.on&&hpEd.style.visibility==='hidden'&&document.body.classList.contains('has')");
    await l.until("[...document.querySelectorAll('#preview iframe')].some(f=>f.contentDocument?.querySelector('[title=da-sua]'))"); assert.equal(await l.ev("window.__mark"), 1);
  }, l);
  await step('Trình chiếu rồi kết thúc', async () => {
    await l.call('/api/cmd', { type: 'start', arg: 0 }); await l.go('/presenter.html'); await l.until("location.pathname==='/presenter.html'&&document.querySelectorAll('iframe').length"); await l.shot('04-trinh-chieu');
    await l.call('/api/cmd', { type: 'next' }); assert.equal(JSON.parse((await l.call('/api/init')).text).state.index, 1);
    assert.equal(JSON.parse((await a.call('/api/init')).text).state.showing, false, 'trình chiếu của người này lan sang người khác');
    await l.call('/api/cmd', { type: 'end' }).catch(() => {}); await l.until("location.pathname==='/'&&document.body.classList.contains('has')");
  }, l);
  for (const [kind, magic] of [['pdf', '%PDF-'], ['pptx', 'PK'], ['html', '<!doc']]) await step(`Xuất ra ${kind}: bấm nút, đợi xong, file tải về đúng`, async () => {
    await l.click('#mXuat [data-menu]'); await l.click(`#mXuat [data-export=${kind}]`); await l.until("/Đã xuất xong/.test(document.querySelector('.xt').textContent)", 60000);
    if (kind === 'pdf') await l.shot('03b-xuat-xong');
    await l.ev("document.querySelector('.xa button').click()");
    const r = await l.ev(`(async()=>{const r=await (await fetch('/api/export/${kind}',{method:'POST'})).json();const f=await fetch('/api/export/tai/'+r.id);const b=new Uint8Array(await f.arrayBuffer());return{r,name:f.headers.get('content-disposition'),type:f.headers.get('content-type'),n:b.length,head:String.fromCharCode(...b.slice(0,5)),txt:${kind !== 'html'}?'':new TextDecoder().decode(b)}})()`);
    assert.ok(r.r.ok && r.head.startsWith(magic), JSON.stringify(r).slice(0, 300)); assert.match(r.name, new RegExp(`attachment.*\\.${kind}`));
    if (kind === 'html') {
      const f = path.join(DIR, 'xuat.html'); fs.writeFileSync(f, r.txt);
      const x = await browser(); await x.p.send('Page.navigate', { url: 'file://' + f }); await x.until("document.querySelector('#st iframe.on')"); await wait(600);
      await x.key('ArrowRight', 'ArrowRight', 39); await x.until("no.textContent==='2 / 5'"); assert.deepEqual(x.errs, []); x.p.close();
    }
    assert.equal((await a.call('/api/export/tai/' + r.r.id)).status, 404, 'người khác tải được file của Lan');
  }, l);
  await step('Hộp tạo video: lời đọc lấy từ ghi chú, chọn giọng, nghe thử', async () => {
    await l.click('#bVideo'); await l.until("vNew.open&&vVoice.value==='HN-Nu-1-TM'");
    assert.equal(await l.ev("document.querySelectorAll('.vRow textarea')[1].value"), 'Ghi chú mới của Lan.');
    await l.click('#vTry'); await l.until("vTry.textContent==='Dừng'", 60000); await l.click('#vTry'); assert.equal(await l.ev('vTry.textContent'), 'Nghe thử');
    await l.shot('05-hop-video');
  }, l);
  await step('Gõ phím trong hộp không làm nhảy slide phía sau', async () => {
    await l.type('.vRow:nth-child(1) textarea', 'Xin chào các bạn. Đây là lời đọc tự sửa, doanh thu tăng 1.500 đồng.');
    await l.key('ArrowDown', 'ArrowDown', 40); await l.key('Enter', 'Enter', 13); await l.key('Backspace', 'Backspace', 8);
    const s = JSON.parse((await l.call('/api/init')).text).state; assert.equal(s.showing, false); assert.equal(s.index, 1);
  }, l);
  await step('Bỏ bớt slide rồi bấm Tạo video → chuyển sang mục Videos, có tiến độ', async () => {
    await l.type('.vRow:nth-child(2) textarea', real ? 'Đây là phần hai của video.' : 'Câu này LỖI MỘT LẦN rồi đọc được.');
    for (const i of [4, 5]) await l.click(`.vRow:nth-child(${i}) [type=checkbox]`);
    await l.ev("{const t=document.querySelectorAll('.vRow textarea')[2];t.value='';t.oninput()}");
    assert.match(await l.ev('vSum.textContent'), /^3 slide .*1 slide không có lời đọc/);
    await l.type('#vTitle', 'Video của Lan'); await l.click('#vGo');
    await l.until("!vNew.open&&document.querySelector('#lib-videos.on .card .bar')"); await l.shot('06-dang-lam');
  }, l);
  await step('Sửa slide trong lúc quay không làm hỏng video; video xong', async () => {
    await l.call('/api/edit/slides', { args: ['delete', { i: 4 }] });
    await l.until("document.querySelector('.card[data-s=done],.card[data-s=error]')", 150000);
    vid = (await videosOf(l))[0]; assert.equal(vid.status, 'done', vid.error); assert.equal(vid.count, 3); await wait(500); await l.shot('07-videos');
  }, l);
  const home = () => { const d = path.join(ROOT, 'nguoi-dung'); return path.join(d, fs.readdirSync(d)[0]); };
  await step('File video đúng: 1080p, 30 hình/giây, hình và tiếng khớp, lời đọc đúng chỗ', async () => {
    const f = path.join(home(), 'videos', vid.id, 'video.mp4'), j = probe(f), v = j.streams.find(s => s.codec_type === 'video'), s = j.streams.find(x => x.codec_type === 'audio');
    assert.deepEqual([v.codec_name, v.width, v.height, v.r_frame_rate, v.pix_fmt, s.codec_name], ['h264', 1920, 1080, '30/1', 'yuv420p', 'aac']);
    assert.ok(Math.abs(v.duration - s.duration) < 0.15, `lệch ${v.duration} / ${s.duration}`); assert.ok(Math.abs(v.duration - vid.duration) < 0.05);
    const lvl = (t, d) => { const b = ff('-ss', String(t), '-t', String(d), '-i', f, '-f', 's16le', '-ac', '1', '-ar', '8000', '-'); let m = 0; for (let i = 0; i + 1 < b.length; i += 2) m = Math.max(m, Math.abs(b.readInt16LE(i))); return m; };
    assert.ok(lvl(0.9, 1.2) > 1500, 'slide 1 không có tiếng'); assert.ok(lvl(vid.duration - 2.6, 2.2) < 200, 'slide không lời mà có tiếng');
    const vtt = fs.readFileSync(path.join(home(), 'videos', vid.id, 'phu-de.vtt'), 'utf8'); assert.match(vtt, /doanh thu tăng 1\.500 đồng/);
    // ba slide phải khác nhau, không đen
    const px = t => ff('-ss', String(t), '-i', f, '-frames:v', '1', '-vf', 'scale=32:18', '-f', 'rawvideo', '-pix_fmt', 'gray', '-');
    const p1 = px(3), p3 = px(vid.duration - 0.4); assert.ok(Math.max(...p1) > 60); assert.ok(p1.reduce((n, x, i) => n + Math.abs(x - p3[i]), 0) / p1.length > 20, 'hình không đổi slide');
    if (!real) { assert.ok(said.some(x => /LỖI MỘT LẦN/.test(x.query)), 'không thử lại khi Blaze lỗi'); assert.ok(said.every(x => x.speaker_id === 'HN-Nu-1-TM')); }
  });
  await step('Xem video trong trang, tua được', async () => {
    await l.click('.card .pic'); await l.until('vPlay.open&&vVideo.readyState>=2'); await l.ev(`vVideo.currentTime=${vid.duration - 2}`); await l.until(`vVideo.currentTime>${vid.duration - 1.8}&&!vVideo.error`); await l.shot('08-xem'); await l.key('Escape', 'Escape', 27);
    assert.equal(await l.ev('vPlay.open'), false);
  }, l);
  await step('Đổi tên, tải về đúng tên', async () => {
    await l.type('.card .ttl', 'Báo cáo quý 4: “bản chốt”'); await l.key('Enter', 'Enter', 13); await wait(400); assert.equal((await videosOf(l))[0].title, 'Báo cáo quý 4: “bản chốt”');
    const cd = await l.ev(`fetch('/media/${vid.id}/video.mp4?tai').then(async r=>r.headers.get('content-disposition')+'|'+(await r.arrayBuffer()).byteLength)`);
    const [h, n] = cd.split('|'); assert.equal(decodeURIComponent(/UTF-8''(.+)$/.exec(h)[1]), 'Báo cáo quý 4- “bản chốt”.mp4'); assert.equal(+n, vid.bytes);
  }, l);
  await step('Sửa lời: mở lại đúng lời cũ, làm video mới', async () => {
    const before = said.length;
    await l.click('.card .tools .b2:nth-child(2)'); await l.until("vNew.open"); assert.match(await l.ev("document.querySelector('.vRow textarea').value"), /lời đọc tự sửa/);
    assert.equal(await l.ev("document.querySelectorAll('.vRow').length"), 4, 'slide đã xoá vẫn hiện');
    await l.click('#vGo'); await l.until("!vNew.open&&document.querySelectorAll('.card').length===2");
    await l.until("document.querySelectorAll('.card[data-s=done]').length===2", 150000);
    if (!real) assert.ok(said.slice(before).every(x => !/tự sửa/.test(x.query)), 'đọc lại câu đã có sẵn');
  }, l);
  await step('Dừng giữa chừng rồi Làm lại', async () => {
    const r = JSON.parse((await l.call('/api/video/create', { args: [{ title: 'Dừng', slides: [{ file: 'slides/01-bia.html', text: '' }] }] })).text);
    await l.until(`document.querySelector('[data-id="${r.id}"] .msg')`); await l.click(`[data-id="${r.id}"] .tools .end`); await l.until(`document.querySelector('[data-id="${r.id}"][data-s=error]')`); await l.shot('09-da-dung');
    await l.click(`[data-id="${r.id}"] .tools .b2`); await l.until(`document.querySelector('[data-id="${r.id}"][data-s=done]')`, 60000);
  }, l);
  await step('Tách bạch giữa hai người: không xem, mở, xoá được của nhau', async () => {
    assert.equal((await videosOf(a)).length, 0); assert.equal((await a.call(`/media/${vid.id}/video.mp4`)).status, 404);
    assert.ok(!JSON.parse((await a.call('/api/video/remove', { args: [vid.id] })).text).list); assert.equal((await videosOf(l)).length, 3);
    for (const p of [path.join(ROOT, 'bai-mau'), '/etc', home(), path.join(home(), 'slides', '..', '..', '..', 'bai-mau')]) assert.match((await l.call('/api/open', { path: p })).text, /chỉ mở được|Không tìm thấy/);
    for (const n of ['users', 'add', 'reset', 'remove', 'signup']) assert.equal((await l.call('/api/auth/' + n, {})).status, 403);
    assert.equal((await fetch(`${BASE}/media/${vid.id}/video.mp4`)).status, 401);
    assert.equal((await fetch(`${BASE}/api/auth/setup`, { method: 'POST', headers: { origin: 'http://evil.test' }, body: '{}' })).status, 403);
  });
  await step('Máy chủ tắt đột ngột khi đang quay: bật lại vẫn đăng nhập, video báo lỗi rõ, không sót trình duyệt ẩn', async () => {
    const r = JSON.parse((await l.call('/api/video/create', { args: [{ title: 'Tắt ngang', slides: [1, 2, 3].map(i => ({ file: ['slides/01-bia.html', 'slides/02-noi-dung.html', 'slides/03-ba-y-chinh.html'][i - 1], text: '' })) }] })).text);
    await wait(2500); await stopServer(); await startServer(); await l.go('/');
    assert.equal(await l.ev('location.pathname'), '/'); const v = (await videosOf(l)).find(x => x.id === r.id); assert.equal(v.status, 'error'); assert.match(v.error, /tắt/);
    await wait(1500);
    const left = execFileSync('ps', ['-eo', 'pid,ppid,args']).toString().split('\n').filter(x => /ffmpeg.*image2pipe/.test(x) && x.includes('hp-video-')); assert.equal(left.length, 0, 'còn ffmpeg chạy sót');
  }, l);
  await step('Xoá video (hỏi lại trước) và bỏ bộ slide vào thùng rác', async () => {
    await l.ev("document.querySelector('.brand').click()"); await l.click('[data-lib=videos]'); await l.until("document.querySelectorAll('.card').length===4");
    await l.click('.card .tools .end'); assert.equal((await videosOf(l)).length, 4, 'xoá ngay không hỏi'); await l.click('.card .tools .end'); await l.until("document.querySelectorAll('.card').length===3");
    await l.click('[data-lib=slides]'); await l.ev("document.querySelector('.recent .x').style.visibility='visible'"); await l.click('.recent .x'); await l.click('.recent .x'); await l.until("nDeck.textContent==='0'");
    assert.equal(fs.readdirSync(path.join(home(), 'slides', '.thung-rac')).length, 1);
  }, l);
  await step('Đổi mật khẩu, đăng xuất, đăng nhập lại', async () => {
    await l.click('#bAcc'); await l.type('#accPw [name=old]', 'matkhau99'); await l.type('#accPw [name=password]', 'matkhaumoi1'); await l.click('#accPw button'); await l.until("/Đã đổi/.test(accMsg.textContent)");
    await l.click('#accOut'); await l.until("location.pathname==='/login.html'"); await l.type('[name=username]', 'lan'); await l.type('[name=password]', 'matkhaumoi1'); await l.click('#go'); await l.until("document.querySelector('#bAcc')");
  }, l);
  await step('Xoá thành viên: phiên của người đó mất hiệu lực', async () => {
    await a.go('/'); await a.click('#bAcc'); await a.until("document.querySelectorAll('#accUsers .u').length===2"); await a.click('#accUsers .u:nth-child(2) .b2:last-child'); await a.click('#accUsers .u:nth-child(2) .b2:last-child'); await a.until("document.querySelectorAll('#accUsers .u').length===1");
    await l.go('/'); assert.equal(await l.ev('location.pathname'), '/login.html');
  }, a);
  await step('Không có lỗi JavaScript hay lỗi máy chủ', async () => { assert.deepEqual([...a.errs, ...l.errs], []); assert.ok(!/Error|lỗi:/i.test(log), log.slice(-1500)); });

  a.p.close(); l.p.close(); await stopServer(); if (tts) tts.close();
  console.log(`\n${steps - failures}/${steps} bước đạt · ảnh: ${SHOTS}`);
  setTimeout(() => process.exit(failures ? 1 : 0), 500);
})().catch(e => { console.error(e, log); if (srv) srv.kill(); process.exit(1); });
