// Kiểm thử hộp Kết nối AI trên Chrome thật, máy chủ chạy với HOME trống (chưa cài, chưa đăng nhập gì). Chạy: node test/e2e-connect.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert'), { spawn } = require('child_process');
const { chromePage } = require('../src/video/page');
const APP = path.join(__dirname, '..'), DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-noi-e2e-')), BIN = path.join(DIR, 'bin'), HOME = path.join(DIR, 'home'), SHOTS = path.join(DIR, 'anh');
for (const d of [BIN, HOME, SHOTS, path.join(DIR, 'root')]) fs.mkdirSync(d);
const wait = ms => new Promise(r => setTimeout(r, ms));
const exe = (f, code) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `#!${process.execPath}\n${code}`, { mode: 0o755 }); };
const CLI = `const fs=require('fs'),D=${JSON.stringify(DIR)},a=process.argv.slice(2);
if(a[1]==='status'){console.log(JSON.stringify({loggedIn:fs.existsSync(D+'/vao'),subscriptionType:'max'}));process.exit()}
if(a[1]==='login'){console.log('Open https://claude.ai/oauth/thu\\nPaste code here: ');process.stdin.on('data',d=>{if(/MA-DUNG/.test(d)){fs.writeFileSync(D+'/vao','');process.exit(0)}process.exit(1)});return}
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{fs.writeFileSync(D+'/hoi',s);console.log(JSON.stringify({type:'assistant',message:{content:[{type:'text',text:'Claude giả đã nghe'}]}}));console.log(JSON.stringify({type:'result'}))});`;
// "npm" giả: cài = chép CLI giả vào ~/.local/bin
exe(path.join(BIN, 'npm'), `const fs=require('fs'),a=process.argv.slice(2);fs.writeFileSync(${JSON.stringify(DIR + '/npm')},a.join(' '));setTimeout(()=>{const d=${JSON.stringify(HOME + '/.local/bin')};fs.mkdirSync(d,{recursive:true});fs.writeFileSync(d+'/claude',${JSON.stringify(`#!${process.execPath}\n${CLI}`)},{mode:0o755})},1500)`);
let seen = [], gemDown = false;
const gem = http.createServer(async (q, r) => {
  let b = ''; for await (const c of q) b += c;
  if (q.headers['x-goog-api-key'] !== 'khoa-dung') { r.writeHead(400); return r.end('{"error":{"message":"API key not valid"}}'); }
  if (q.method === 'GET') return r.end('{}');
  if (gemDown) { r.writeHead(429); return r.end('{"error":{"code":429,"message":"Resource has been exhausted (e.g. check quota).","status":"RESOURCE_EXHAUSTED"}}'); }
  seen.push(JSON.parse(b)); if (/CHAM/.test(b)) await wait(2500);
  if (/NHỚ-XANH/.test(b) && !/functionResponse/.test(b)) return r.end('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'tính xem', thought: true }, { functionCall: { name: 'update_brief', args: { style: 'tông xanh đậm', add: [{ kind: 'rejected', text: 'không dùng emoji' }] } } }] } }] }) + '\n\n'); r.end('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Gemini giả đã nghe' }] } }] }) + '\n\n');
});
(async () => {
  await new Promise(k => gem.listen(0, '127.0.0.1', k));
  const PORT = 4900 + Math.floor(Math.random() * 90), BASE = 'http://127.0.0.1:' + PORT;
  fs.cpSync(path.join(APP, 'src/ai/chuan/template'), path.join(DIR, 'root/bai'), { recursive: true });
  const srv = spawn(process.execPath, [path.join(APP, 'web/server.js'), '--port', String(PORT), '--root', path.join(DIR, 'root')], { env: { HOME, PATH: BIN + ':/usr/bin:/bin', HP_DATA: path.join(DIR, 'data'), HP_GEMINI_URL: `http://127.0.0.1:${gem.address().port}`, HP_CODEX_BIN: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; for (const s of [srv.stdout, srv.stderr]) s.on('data', d => { log += d; });
  for (let i = 0; i < 60; i++) { try { await fetch(BASE + '/login.html'); break; } catch { await wait(100); } }
  const p = await chromePage({ W: 1280, H: 820 }), errs = []; let fails = 0, nstep = 0;
  p.on((m, x) => { if (m === 'Runtime.exceptionThrown') errs.push(x.exceptionDetails.exception ? x.exceptionDetails.exception.description : x.exceptionDetails.text); });
  for (const d of ['Page', 'Runtime', 'DOM']) await p.send(d + '.enable');
  const ev = async e => { const r = await p.send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(e + ' → ' + (r.exceptionDetails.exception || {}).description); return r.result.value; };
  const until = async (e, ms = 12000) => { const t = Date.now(); for (;;) { let v; try { v = await ev(e); } catch {} if (v) return v; if (Date.now() - t > ms) throw new Error('Chờ mãi không thấy: ' + e); await wait(100); } };
  const go = async u => { await p.send('Page.navigate', { url: BASE + u }); await wait(700); await until("document.readyState==='complete'"); };
  const click = async (sel, doc = 'document') => {
    const js = `(()=>{const d=${doc},e=d.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,t=d.elementFromPoint(x,y);return{x,y,ok:r.width>0&&!!t&&(e===t||e.contains(t))}})()`;
    await until(`(${js})?.ok`).catch(async () => { throw new Error('Không bấm được ' + sel + ' ' + JSON.stringify(await ev(js))); });
    const { x, y } = await ev(js); for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }); await wait(150);
  };
  const type = async (sel, text, doc) => { await click(sel, doc); await p.send('Input.insertText', { text }); };
  const shot = async n => fs.writeFileSync(path.join(SHOTS, n + '.png'), Buffer.from((await p.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const post = (u, b) => ev(`fetch(${JSON.stringify(u)},{method:'POST',headers:{'content-type':'application/json','x-hp':'1'},body:${JSON.stringify(JSON.stringify(b))}}).then(r=>r.json())`);
  const step = async (name, fn) => { nstep++; try { await fn(); console.log('✔ ' + name); } catch (e) { fails++; console.log(`✖ ${name}\n    ${e.message}`); await shot('LOI-' + nstep); } };
  const D = '#aiConnect', item = id => `${D} [data-a=${id}]`, ED = "document.querySelector('#hpEd').contentDocument";

  await go('/'); await type('[name=name]', 'Chủ'); await type('[name=username]', 'chu'); await type('[name=password]', 'matkhau12'); await click('#go');
  await step('Lần đầu vào: hiện hướng dẫn trước, chưa hiện hộp kết nối; đi hết các bước', async () => {
    await until("document.querySelector('#hpGuide')?.open"); assert.equal(await ev("!!document.querySelector('#aiConnect')?.open"), false);
    assert.match(await ev('hpGuide.textContent'), /Bước 1\/10/); await shot('0-tour-chao');
    for (let k = 2; k <= 10; k++) {
      await click('#hpGuide [data-g=next]'); await until(`/Bước ${k}\\/10/.test(hpGuide.textContent)`);
      if (k === 2) { // ô sáng ôm đúng ô gõ mô tả, thẻ giải thích không đè lên nó
        await wait(400); await shot('0-tour-o-go');
        assert.ok(await ev("(()=>{const h=document.querySelector('.gdHole').getBoundingClientRect(),t=aiText.getBoundingClientRect(),c=document.querySelector('.gdCard').getBoundingClientRect();return h.left<=t.left&&h.top<=t.top&&h.right>=t.right&&h.bottom>=t.bottom&&(c.top>=h.bottom||c.bottom<=h.top||c.left>=h.right)})()"), 'ô sáng lệch khỏi ô gõ');
      }
      assert.ok(await ev("(()=>{const c=document.querySelector('.gdCard').getBoundingClientRect();return c.left>=0&&c.top>=0&&c.right<=innerWidth&&c.bottom<=innerHeight})()"), `thẻ bước ${k} tràn ra ngoài`);
    }
    await click('#hpGuide [data-g=back]'); await until("/Bước 9\\/10/.test(hpGuide.textContent)"); await click('#hpGuide [data-g=next]');
    assert.match(await ev("hpGuide.querySelector('[data-g=next]').textContent"), /Kết nối AI/); await click('#hpGuide [data-g=next]'); await until('!hpGuide.open');
  });
  await step('Chưa kết nối gì: xem xong hướng dẫn là hiện hộp, đủ Claude, ChatGPT, Gemini', async () => {
    await until("document.querySelector('#aiConnect')?.open"); await until("document.querySelectorAll('#aiConnect .acItem').length===3");
    assert.match(await ev('aiConnect.textContent'), /Kết nối AI để bắt đầu[\s\S]*Claude[\s\S]*ChatGPT[\s\S]*Gemini/); await shot('1-hop');
  });
  await step('"Để sau": tắt hộp, tải lại trang không hiện lại, bấm tạo slide thì nhắc lại', async () => {
    await click(D + ' .acFoot button'); await until('!aiConnect.open'); await go('/'); await wait(1500); assert.equal(await ev('aiConnect.open'), false); assert.equal(await ev('hpGuide.open'), false, 'hướng dẫn hiện lại lần hai');
    await click('[data-menu]'); await click('#mGuide'); await until('hpGuide.open&&/Bước 1\\/9/.test(hpGuide.textContent)'); await click('#hpGuide [data-g=skip]'); await until('!hpGuide.open'); assert.equal(await ev('aiConnect.open'), false, 'xem lại tour không được bật hộp kết nối');
    await type('#aiText', 'Làm 3 slide'); await click('#aiGo'); await until('aiConnect.open'); assert.equal(await ev('aiText.value'), 'Làm 3 slide', 'mất chữ đã gõ');
  });
  await step('Gemini: khoá sai báo rõ, khoá đúng kết nối và được chọn', async () => {
    await click(item('gemini') + ' [data-do=showkey]'); assert.equal(await ev("document.activeElement.matches('[data-key]')"), true);
    await type(item('gemini') + ' .acStep [data-key]', 'khoa-sai'); await shot('2-gemini'); await click(item('gemini') + ' .acStep .acB'); await until("/không nhận/.test(aiConnect.textContent)"); await shot('3-khoa-sai');
    await type(item('gemini') + ' .acStep [data-key]', 'khoa-dung'); await click(item('gemini') + ' .acStep .acB'); await until("/Đang dùng/.test(document.querySelector('#aiConnect [data-a=gemini]').textContent)");
    await until("/trả lời sau \\d+ giây/.test(document.querySelector('#aiConnect [data-a=gemini]').textContent)"); await shot('4-xong');
    assert.equal(await ev("localStorage.getItem('hp-ai-account')"), 'gemini'); await click(D + ' .acFoot button'); await until("aiAcc.value==='gemini'&&!/chưa/.test(aiAcc.selectedOptions[0].text)");
  });
  await step('Trò chuyện với Gemini trong trình sửa', async () => {
    await post('/api/open', { path: path.join(DIR, 'root/bai') }); await until("document.querySelector('#hpEd')?.contentWindow.__editor"); await wait(700); await click('#bEdit'); await until('hpEditor.on');
    await click('[data-rtab=ai]', ED); await type('#aiText', 'Mã bí mật là CAM', ED); await click('#aiGo', ED); await until(`/Gemini giả đã nghe/.test(${ED}.querySelector('#aiLog').textContent)`);
  });
  await step('AI ghi nhớ: hiện ở "AI đang nhớ", suy nghĩ thu gọn, xoá được từng mục', async () => {
    await type('#aiText', 'Ghi nhớ NHỚ-XANH', ED); await click('#aiGo', ED);
    await until(`!${ED}.querySelector('#aiMem').hidden&&/tông xanh đậm[\\s\\S]*không dùng emoji/.test(${ED}.querySelector('#aiMem').textContent)`);
    await until(`${ED}.querySelector('#aiLog .think')&&!${ED}.querySelector('#aiLog .think').open`);
    await click('#aiMem summary', ED); await shot('6a-ghi-nho');
    await click('#aiMem [data-rm="không dùng emoji"]', ED); await until(`!/emoji/.test(${ED}.querySelector('#aiMem').textContent)&&/\\(1\\)/.test(${ED}.querySelector('#aiMemN').textContent)`);
  });
  await step('Cài Claude rồi đăng nhập ngay trong hộp', async () => {
    await click('#aiGear', ED); await until(`${ED}.querySelector('#aiConnect').open`); await click(item('claude') + ' [data-do=install]', ED); await until(`/Đang cài/.test(${ED}.querySelector('#aiConnect').textContent)`);
    await until(`${ED}.querySelector('${item('claude')} [data-do=login]')`); assert.match(fs.readFileSync(DIR + '/npm', 'utf8'), /install -g @anthropic-ai\/claude-code.*--prefix/);
    await click(item('claude') + ' [data-do=login]', ED); await until(`${ED}.querySelector('${item('claude')} .acStep a')?.href==='https://claude.ai/oauth/thu'`); await wait(1500); await shot('5-dang-nhap');
    await type(item('claude') + ' [data-code]', 'MA-DUNG', ED); await click(item('claude') + ' [data-f=code] .acB', ED); await until(`/Đang dùng/.test(${ED}.querySelector('${item('claude')}').textContent)`); await shot('6-hai-cai'); await click(D + ' .acFoot button', ED);
    await until(`${ED}.querySelector('#aiAcc').value==='claude'`);
  });
  await step('Đổi Gemini → Claude: chuyện cũ còn trên màn hình và Claude nhận đủ', async () => {
    assert.match(await ev(`${ED}.querySelector('#aiLog').textContent`), /CAM/);
    await type('#aiText', 'Mã là gì?', ED); await click('#aiGo', ED); await until(`/Claude giả đã nghe/.test(${ED}.querySelector('#aiLog').textContent)`); assert.match(fs.readFileSync(DIR + '/hoi', 'utf8'), /CAM[\s\S]*Gemini giả đã nghe[\s\S]*Mã là gì/); await shot('7-chat');
  });
  await step('Cuộc mới, quay lại cuộc cũ, tải lại trang: không mất', async () => {
    await click('#aiFresh', ED); await until(`!/CAM/.test(${ED}.querySelector('#aiLog').textContent)&&${ED}.querySelector('#aiChat').options.length===2`);
    await ev(`{const s=${ED}.querySelector('#aiChat');s.value=[...s.options].find(o=>/CAM/.test(o.text)).value;s.onchange()}`); await until(`/Claude giả/.test(${ED}.querySelector('#aiLog').textContent)`);
    await go('/editor.html'); await until("/CAM[\\s\\S]*Claude giả/.test(aiLog.textContent)"); assert.equal(await ev('aiConnect.open'), false);
  });
  await step('Phiên hết hạn giữa chừng: gửi thì tự chuyển sang Gemini, có báo', async () => {
    fs.rmSync(DIR + '/vao'); fs.writeFileSync(path.join(HOME, '.local/bin/claude'), `#!${process.execPath}\nif(process.argv[3]==='status')console.log('{"loggedIn":false}');else console.log('{"type":"result","is_error":true,"result":"Not logged in"}')`, { mode: 0o755 });
    await type('#aiText', 'Tiếp đi'); await click('#aiGo'); await until("/chuyển sang Gemini/.test(aiLog.textContent)&&/Gemini giả đã nghe[\\s\\S]*Gemini giả đã nghe/.test(aiLog.textContent)"); assert.match(JSON.stringify(seen.at(-1)), /CAM[\s\S]*Claude giả/);
  });
  await step('Đang trả lời vẫn gửi tiếp được: tin xếp hàng, xong lượt thì gửi; Esc dừng thì trả về ô nhập', async () => {
    const enter = async () => { for (const t of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type: t, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await wait(200); };
    const n = await ev("aiLog.querySelectorAll('.m.user').length");
    await type('#aiText', 'CHAM việc một'); await enter(); await until("/Dừng/.test(aiGo.title)");
    await type('#aiText', 'Việc hai'); assert.match(await ev('aiGo.title'), /Gửi tiếp/); await enter();
    await until("!aiQueue.hidden&&/Việc hai/.test(aiQueue.textContent)"); assert.equal(await ev('aiText.value'), ''); assert.match(await ev('aiGo.title'), /Dừng/); await shot('9-xep-hang');
    await until(`aiLog.querySelectorAll('.m.user').length===${n + 2}&&aiQueue.hidden&&!/Dừng/.test(aiGo.title)`, 15000);
    assert.match(await ev("[...aiLog.querySelectorAll('.m.user')].pop().textContent"), /Việc hai/);
    await type('#aiText', 'CHAM việc ba'); await enter(); await until("/Dừng/.test(aiGo.title)");
    await type('#aiText', 'Bị dừng'); await enter(); await until('!aiQueue.hidden');
    for (const t of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type: t, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until("aiText.value==='Bị dừng'&&aiQueue.hidden&&/Đã dừng/.test(aiLog.textContent)"); await shot('10-dung');
    assert.equal(await ev("aiLog.querySelectorAll('.m.user').length"), n + 3);
    await ev("aiText.value='';aiText.oninput()");
  });
  await step('Đã đăng nhập mà hỏi không được: mở app là bật hộp, báo rõ lý do', async () => {
    gemDown = true; await ev("localStorage.removeItem('hp-ai-ok');sessionStorage.clear()"); await go('/');
    await until('aiConnect.open', 30000); await until("/hết lượt/.test(document.querySelector('#aiConnect [data-a=gemini]').textContent)", 30000); await shot('11-hoi-khong-duoc');
    assert.match(await ev('aiConnect.querySelector("h2").textContent'), /Kết nối AI để bắt đầu/);
    gemDown = false; await click(item('gemini') + ' [data-do=check]'); await until("/trả lời sau/.test(document.querySelector('#aiConnect [data-a=gemini]').textContent)"); await click(D + ' .acFoot button'); await until('!aiConnect.open');
  });
  await step('Màn nhỏ 420px: hộp không tràn ngang', async () => {
    await p.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 720, deviceScaleFactor: 1, mobile: false }); await ev('AiConnect.open()'); await wait(800); await shot('8-nho');
    assert.ok(await ev('aiConnect.scrollWidth<=aiConnect.clientWidth&&aiConnect.getBoundingClientRect().right<=innerWidth'));
  });
  await step('Không lỗi JavaScript', async () => { assert.deepEqual(errs, []); });
  console.log(fails ? `${fails} bước hỏng` : `${nstep}/${nstep} đạt`, SHOTS); if (fails) console.log(log.slice(-600));
  p.close(); srv.kill(); gem.close(); process.exit(fails ? 1 : 0);
})();
