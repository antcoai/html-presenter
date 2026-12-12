'use strict';
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { AiService } = require('../src/ai/service');
const { loadDeck } = require('../src/lib/deck');
const { DeckEditor } = require('../src/lib/deckedit');
const { newDeckDir } = require('../src/ai/prompt');
const { openBook, transcript } = require('../src/ai/history');
const { runGemini } = require('../src/ai/gemini');
const skip = process.platform === 'win32';

/** Claude/Codex giả: ghi lại điều được hỏi, trả lời theo file "ra". */
function fakeCli(dir, name) {
  const f = path.join(dir, name);
  fs.writeFileSync(f, `#!${process.execPath}
const fs=require('fs'),D=${JSON.stringify(dir)},N=${JSON.stringify(name)},a=process.argv.slice(2);
const has=x=>fs.existsSync(D+'/'+N+'.'+x);
if(a[0]==='auth'||a[0]==='login'){ if(N==='claude')console.log(JSON.stringify({loggedIn:has('in')}));else console.log(has('in')?'Logged in using ChatGPT':'Not logged in'); process.exit(0); }
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{
 fs.appendFileSync(D+'/log',JSON.stringify({who:N,args:a,ask:s})+'\\n');
 const out=o=>console.log(JSON.stringify(o));
 if(has('het')){ if(N==='claude'){out({type:'system',subtype:'init',session_id:'s'});out({type:'result',is_error:true,result:"You've hit your usage limit"});} else out({type:'turn.failed',error:{message:'usage limit'}}); return; }
 const t=N+' trả lời '+(s.match(/Yêu cầu mới/)?'có nhớ':'mới');
 if(has('cham')){ setTimeout(()=>{if(N==='claude'){out({type:'assistant',message:{content:[{type:'text',text:t}]}});out({type:'result'});}},400); return; }
 if(N==='claude'){out({type:'assistant',message:{content:[{type:'text',text:t}]}});out({type:'result'});}
 else{out({type:'item.completed',item:{type:'agent_message',text:t}});out({type:'turn.completed'});}
});`, { mode: 0o755 });
  return f;
}
async function fakeGemini(reply) {
  const seen = [];
  const srv = http.createServer(async (q, r) => {
    let b = ''; for await (const c of q) b += c;
    if (q.headers['x-goog-api-key'] !== 'dung') { r.writeHead(400, { 'content-type': 'application/json' }); return r.end(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } })); }
    if (q.url.startsWith('/models?')) return r.end('{}');
    seen.push(JSON.parse(b)); const x = reply(seen.length, seen);
    if (x.status) { r.writeHead(x.status, { 'content-type': 'application/json' }); return r.end(JSON.stringify({ error: x.error })); }
    r.writeHead(200, { 'content-type': 'text/event-stream' });
    const raw = Buffer.from(x.parts.map(p => 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [p] } }] }) + '\r\n\r\n').join(''));
    for (let i = 0; i < raw.length; i += 7) r.write(raw.subarray(i, i + 7)); // cắt vụn, cắt cả giữa chữ tiếng Việt
    r.end();
  });
  await new Promise(k => srv.listen(0, '127.0.0.1', k));
  process.env.HP_GEMINI_URL = `http://127.0.0.1:${srv.address().port}`;
  return { seen, close: () => { srv.closeAllConnections(); srv.close(); delete process.env.HP_GEMINI_URL; } };
}
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-noi-'));
  for (const n of ['claude', 'codex']) process.env[`HP_${n.toUpperCase()}_BIN`] = fakeCli(dir, n);
  const s = { deck: loadDeck(newDeckDir(dir, 'Bộ A')), root: null, dir };
  const editor = new DeckEditor({ deck: () => s.deck, reload: () => { s.deck = loadDeck(s.deck.root); }, componentsFile: path.join(dir, 'c.json') });
  const boot = () => { s.ai = new AiService({ deck: () => s.deck, editor, dataDir: path.join(dir, 'ai'), decksDir: dir, send: () => {}, open: async d => { s.deck = loadDeck(d); }, changed: () => {}, shoot: async () => [] }); };
  boot();
  return Object.assign(s, {
    boot, on: (n, k) => fs.writeFileSync(path.join(dir, `${n}.${k}`), ''), off: (n, k) => fs.rmSync(path.join(dir, `${n}.${k}`)),
    log: () => fs.readFileSync(path.join(dir, 'log'), 'utf8').trim().split('\n').map(x => JSON.parse(x)),
    say: async (text, accountId) => { await s.ai.api('send', [{ text, accountId }]); while (s.ai.run) await new Promise(r => setTimeout(r, 15)); const m = (await s.ai.api('state')).messages; return m[m.length - 1]; },
    end: () => { s.ai.dispose(); fs.rmSync(dir, { recursive: true, force: true }); delete process.env.HP_CLAUDE_BIN; delete process.env.HP_CODEX_BIN; },
  });
}
const said = m => m.parts.filter(p => p.t === 'text').map(p => p.text).join('');

test('đổi Claude → ChatGPT → Gemini → Claude: ai cũng thấy đủ chuyện trước; tắt mở lại app vẫn còn', { skip }, async () => {
  const s = setup(), g = await fakeGemini(() => ({ parts: [{ text: 'Gemini chào, mã SAO-HOẢ' }] }));
  try {
    s.on('claude', 'in'); s.on('codex', 'in');
    await assert.rejects(s.ai.api('updateAccount', ['gemini', { apiKey: 'sai' }]), /Google không nhận/);
    await s.ai.api('updateAccount', ['gemini', { apiKey: 'dung' }]);
    assert.ok((await s.ai.api('accounts')).list.find(a => a.id === 'gemini').status.loggedIn);
    assert.equal(JSON.stringify(await s.ai.api('accounts')).includes('"dung"'), false, 'lộ khoá ra giao diện');
    await s.say('Mật khẩu là SAO-KIM', 'claude');
    assert.equal(said(await s.say('Ghi nhớ SAO-THUỶ', 'codex')), 'codex trả lời có nhớ');
    const L = s.log();
    assert.match(L[1].ask, /SAO-KIM[\s\S]*claude trả lời mới[\s\S]*Yêu cầu mới[\s\S]*SAO-THUỶ/);
    assert.equal(said(await s.say('Tới Gemini', 'gemini')), 'Gemini chào, mã SAO-HOẢ');
    assert.match(g.seen[0].contents[0].parts[0].text, /SAO-KIM[\s\S]*SAO-THUỶ[\s\S]*codex trả lời[\s\S]*Tới Gemini/);
    s.ai.dispose(); s.boot(); // tắt, mở lại app
    await s.say('Quay lại', 'claude');
    const last = s.log().pop();
    assert.match(last.ask, /SAO-KIM[\s\S]*SAO-THUỶ[\s\S]*SAO-HOẢ[\s\S]*Quay lại/);
    assert.equal(last.ask.split('Quay lại').length, 2, 'yêu cầu mới bị lặp');
    for (const x of s.log()) { assert.ok(!x.args.some(a => /^(--resume|resume)$/.test(a)), 'còn dựa vào phiên của CLI'); assert.ok(x.args.includes(x.who === 'claude' ? '--no-session-persistence' : '--ephemeral')); }
  } finally { g.close(); s.end(); }
});

test('hết lượt giữa chừng: tự sang tài khoản khác, rồi quay lại tài khoản cũ vẫn biết câu trả lời kia', { skip }, async () => {
  const s = setup();
  try {
    s.on('claude', 'in'); s.on('codex', 'in'); s.on('claude', 'het');
    const m = await s.say('Việc một', 'claude');
    assert.equal(m.state, 'done'); assert.match(m.account, /ChatGPT/); assert.match(m.parts[0].text, /chuyển sang ChatGPT/); assert.match(said(m), /codex trả lời/);
    s.off('claude', 'het'); await s.say('Việc hai', 'claude');
    assert.match(s.log().pop().ask, /Việc một[\s\S]*codex trả lời[\s\S]*Việc hai/);
    s.on('claude', 'het'); s.on('codex', 'het');
    const bad = await s.say('Việc ba', 'claude'); assert.equal(bad.state, 'error'); assert.match(bad.error, /Claude[\s\S]*ChatGPT/);
  } finally { s.end(); }
});

test('nhiều cuộc trò chuyện, nhiều bộ slide: không lẫn, không mất', { skip }, async () => {
  const s = setup(), st = () => s.ai.api('state');
  try {
    s.on('claude', 'in'); await s.say('Cuộc một', 'claude'); const one = (await st()).chat;
    await s.ai.api('chatNew'); assert.equal((await st()).messages.length, 0);
    await s.ai.api('chatNew'); // đang ở cuộc trống: không đẻ thêm
    await s.say('Cuộc hai', 'claude'); assert.doesNotMatch(s.log().pop().ask, /Cuộc một/);
    assert.deepEqual((await st()).chats.map(c => c.title), ['Cuộc hai', 'Cuộc một']);
    await s.ai.api('chatOpen', [one]); await s.say('Nối tiếp', 'claude'); assert.match(s.log().pop().ask, /Cuộc một[\s\S]*Nối tiếp/);
    const a = s.deck; s.deck = loadDeck(newDeckDir(s.dir, 'Bộ B'));
    assert.equal((await st()).messages.length, 0); await s.say('Ở bộ B', 'claude'); assert.doesNotMatch(s.log().pop().ask, /Cuộc một/);
    s.deck = a; s.ai.dispose(); s.boot();
    assert.equal((await st()).chat, one); assert.equal((await st()).messages.length, 4); assert.equal((await st()).chats.length, 2);
    // đổi sang cuộc khác khi trợ lý đang làm: câu trả lời vẫn về đúng cuộc
    await s.ai.api('send', [{ text: 'Đang chạy', accountId: 'claude' }]);
    await assert.rejects(s.ai.api('chatRemove', [one]), /đang làm/);
    await s.ai.api('chatNew'); while (s.ai.run) await new Promise(r => setTimeout(r, 15));
    assert.equal((await st()).messages.length, 0); await s.ai.api('chatOpen', [one]);
    const ms = (await st()).messages; assert.equal(ms.length, 6); assert.equal(ms[5].state, 'done');
    await s.ai.api('chatRemove', [one]); assert.ok(!(await st()).chats.some(c => c.id === one));
    await assert.rejects(s.ai.api('chatOpen', [one]), /Không còn/);
  } finally { s.end(); }
});

test('Gemini gọi công cụ sửa slide thật, gửi lại chữ ký suy nghĩ; hoàn tác được', { skip }, async () => {
  const s = setup();
  const g = await fakeGemini(n => ({ parts: n === 1 ? [{ text: 'nghĩ', thought: true }, { functionCall: { id: 'x1', name: 'set_slides_info', args: { items: [{ slide: 1, title: 'Tên Gemini đặt' }] } }, thoughtSignature: 'CHUKY' }, { functionCall: { name: 'khong_co', args: {} } }] : [{ text: 'Đã ' }, { text: 'xong' }] }));
  try {
    await s.ai.api('updateAccount', ['gemini', { apiKey: 'dung', model: 'gemini-x' }]);
    const m = await s.say('Đổi tên slide 1', 'gemini');
    assert.equal(said(m), 'Đã xong'); assert.equal(m.state, 'done'); assert.equal(s.deck.slides[0].title, 'Tên Gemini đặt');
    assert.deepEqual(m.parts.filter(p => p.t === 'tool').map(p => p.ok), [true, false]);
    assert.ok(m.parts.some(p => p.t === 'think' && p.text === 'nghĩ'), 'mất phần suy luận');
    const [, model, back] = g.seen[1].contents;
    assert.equal(model.parts[1].thoughtSignature, 'CHUKY');
    assert.equal(back.parts[0].functionResponse.id, 'x1'); assert.match(back.parts[1].functionResponse.response.error, /Không có công cụ/);
    assert.ok(g.seen[0].tools[0].functionDeclarations.length >= 15);
    assert.ok(m.canUndo); await s.ai.api('undo', [m.id]); assert.notEqual(s.deck.slides[0].title, 'Tên Gemini đặt');
    await s.say('Nữa', 'gemini'); assert.doesNotMatch(g.seen[2].contents[0].parts[0].text, /nghĩ/, 'suy luận lọt vào ngữ cảnh'); assert.match(g.seen[2].contents[0].parts[0].text, /Gemini đã làm:\n- đổi slide 1 \(tiêu đề “Tên Gemini đặt”\)[\s\S]*HOÀN TÁC lượt này/);
  } finally { g.close(); s.end(); }
});

test('Gemini: quá tải thì thử lại, hết lượt và khoá sai báo rõ, dừng được, trả lời rỗng không treo', async () => {
  let mode = 'ban';
  const g = await fakeGemini(n => mode === 'ban' ? (n < 2 ? { status: 503, error: { message: 'overloaded' } } : { parts: [{ text: 'ổn' }] }) : mode === 'het' ? { status: 429, error: { message: 'quota' } } : { parts: [] });
  const run = (key, ac = new AbortController()) => { const out = []; return runGemini({ account: { apiKey: key }, message: 'a', system: 'b', signal: ac.signal, onEvent: e => out.push(e) }).then(err => ({ err, out })); };
  try {
    const a = await run('dung'); assert.equal(a.err, null); assert.equal(a.out[0].text, 'ổn');
    mode = 'het'; assert.match((await run('dung')).err, /hết lượt/);
    mode = 'rong'; assert.match((await run('dung')).err, /không trả lời/);
    assert.match((await run('sai')).err, /Khoá API Gemini không dùng được/); assert.match((await run('')).err, /Chưa đăng nhập/);
    const ac = new AbortController(); ac.abort(); assert.equal((await run('dung', ac)).err, null);
  } finally { g.close(); }
});

test('sổ trò chuyện: hiểu kiểu cũ, chịu file hỏng; chuyện dài thì giữ phần mới nhất', () => {
  const b = openBook('k', { messages: [{ role: 'user', text: 'cũ' }, { role: 'ai', parts: [], state: 'run' }], sessions: { claude: { id: 'x' } } });
  assert.equal(b.chats.length, 1); assert.equal(b.active, b.chats[0].id); assert.equal(b.chats[0].messages[1].state, 'stop');
  for (const bad of [null, {}, { chats: [] }, { chats: 'x' }, { chats: [null] }]) assert.equal(openBook('k', bad).chats.length, 1);
  const t = transcript(Array.from({ length: 300 }, (_, i) => ({ role: 'user', text: `tin${i} ` + 'x'.repeat(900) })));
  assert.ok(t.length < 52000); assert.match(t, /tin299 /); assert.match(t, /^\(đã lược \d+ tin cũ hơn\)/);
});

test('Gửi tiếp lúc trợ lý đang trả lời: xếp hàng, xong lượt thì gộp gửi; dừng thì trả về ô nhập', { skip }, async () => {
  const s = setup(); const ev = []; s.ai.host.send = e => ev.push(e);
  const st = () => s.ai.api('state'), idle = async () => { while (s.ai.run || s.ai.queue.length) await new Promise(r => setTimeout(r, 15)); };
  try {
    s.on('claude', 'in'); s.on('claude', 'cham');
    await s.ai.api('send', [{ text: 'Việc một', accountId: 'claude' }]);
    assert.deepEqual(await s.ai.api('send', [{ text: 'Việc hai', accountId: 'claude' }]), { queued: true });
    await s.ai.api('send', [{ text: 'Việc ba', accountId: 'claude' }]);
    const q = (await st()).queue; assert.deepEqual(q.map(x => x.text), ['Việc hai', 'Việc ba']);
    assert.equal((await st()).messages.length, 2);
    await idle();
    const ms = (await st()).messages; assert.equal(ms.length, 4);
    assert.equal(ms[2].text, 'Việc hai\n\nViệc ba'); assert.equal(ms[3].state, 'done');
    assert.match(s.log().pop().ask, /Việc một[\s\S]*Yêu cầu mới[\s\S]*Việc hai\s+Việc ba/);
    assert.equal((await st()).queue.length, 0);
    // bỏ một tin đang chờ
    await s.ai.api('send', [{ text: 'Việc bốn', accountId: 'claude' }]);
    await s.ai.api('send', [{ text: 'Bỏ đi', accountId: 'claude' }]);
    const r = await s.ai.api('unqueue', [(await st()).queue[0].id]); assert.equal(r.item.text, 'Bỏ đi');
    await idle(); assert.equal((await st()).messages.length, 6);
    // dừng giữa chừng: tin đang chờ không tự gửi mà trả lại ô nhập
    await s.ai.api('send', [{ text: 'Việc năm', accountId: 'claude' }]);
    await s.ai.api('send', [{ text: 'Chờ mà bị dừng', accountId: 'claude' }]);
    await s.ai.api('stop'); await idle();
    assert.equal((await st()).messages.length, 8); assert.equal((await st()).messages[7].state, 'stop');
    const back = ev.filter(e => e.type === 'queue' && e.restore).pop(); assert.equal(back.restore[0].text, 'Chờ mà bị dừng');
    // tạo bộ slide mới thì vẫn không cho chen ngang
    await s.ai.api('send', [{ text: 'Việc sáu', accountId: 'claude' }]);
    await assert.rejects(s.ai.send({ text: 'x' }, true), /đang làm/);
    await idle();
  } finally { s.end(); }
});

test('giao việc mà AI chỉ trả lời chữ: nhắc đúng một lần; câu hỏi thì không nhắc', { skip }, async () => {
  const s = setup();
  try {
    s.on('codex', 'in');
    const m = await s.say('Thêm slide về bảng giá', 'codex');
    const L = s.log().filter(x => x.who === 'codex');
    assert.equal(L.length, 2, 'nhắc quá một lần hoặc không nhắc');
    assert.match(L[1].ask, /chỉ trả lời: “codex trả lời mới”[\s\S]*chưa thay đổi gì trên bộ slide/);
    assert.ok(m.parts.some(p => p.t === 'note' && /đã nhắc/.test(p.text)));
    await s.say('Slide 3 nói gì?', 'codex');
    assert.equal(s.log().filter(x => x.who === 'codex').length, 3);
  } finally { s.end(); }
});

test('ghi nhớ + bàn giao: AI mới thấy ghi nhớ và biết AI trước đã làm gì; tắt mở lại vẫn còn; xoá được', { skip }, async () => {
  const s = setup();
  try {
    s.on('claude', 'in'); s.on('codex', 'in');
    await s.say('Bài này cho ban giám đốc', 'codex');
    await s.ai.tools.call('update_brief', { audience: 'ban giám đốc', add: [{ kind: 'rejected', text: 'không dùng emoji' }] });
    s.ai.dispose(); s.boot();
    assert.match((await s.ai.api('brief')).text, /Người nghe: ban giám đốc[\s\S]*không dùng emoji/);
    await s.say('Tiếp tục nhé', 'claude');
    const ask = s.log().pop().ask;
    assert.match(ask, /<ghi-nho>\nNgười nghe: ban giám đốc[\s\S]*KHÔNG muốn:\n- không dùng emoji[\s\S]*\[Lượt 1\] Người dùng: Bài này[\s\S]*Lượt trước do ChatGPT làm\. Giờ bạn \(Claude\) tiếp quản[\s\S]*Yêu cầu mới:\nTiếp tục nhé$/);
    assert.match((await s.ai.tools.call('search_history', { query: 'ban giam doc' }))[0].text, /\[Lượt 1\][\s\S]*ban giám đốc/);
    assert.match((await s.ai.tools.call('read_turn', { turn: 2 }))[0].text, /Tiếp tục nhé[\s\S]*Trợ lý \(Claude\)/);
    await s.ai.api('briefRemove', ['emoji']);
    assert.doesNotMatch((await s.ai.api('brief')).text, /emoji/);
  } finally { s.end(); }
});

test('chuyện dài: tự tóm tắt ngầm, lượt sau gửi bản tóm tắt; bảng kê đủ', { skip }, async () => {
  const s = setup();
  try {
    s.on('claude', 'in');
    const msgs = s.ai.load().messages;
    for (let k = 0; k < 60; k++) msgs.push({ id: 'u' + k, role: 'user', text: `yêu cầu ${k} MÃ-${k} ` + 'x'.repeat(800), at: 1 }, { id: 'a' + k, role: 'ai', provider: 'claude', account: 'Claude (máy này)', parts: [{ t: 'text', text: 'ok ' + 'y'.repeat(800) }], state: 'done', at: 1 });
    await s.say('Xem lại giúp', 'claude');
    assert.ok(s.ai.lastContext.manifest.covered && s.ai.lastContext.manifest.needSummary && s.ai.lastContext.manifest.dropped > 0);
    for (let t = 0; t < 200 && !s.ai.load().summary; t++) await new Promise(r => setTimeout(r, 20));
    const sum = s.ai.load().summary; assert.ok(sum && sum.text, 'chưa tóm tắt');
    assert.match(s.log().find(x => /Viết lại MỘT bản tóm tắt/.test(x.ask)).ask, /MÃ-0 /);
    await s.say('Còn gì nữa', 'claude');
    assert.match(s.log().pop().ask, /<tom-tat-cac-luot-truoc>\n[\s\S]+<\/tom-tat-cac-luot-truoc>[\s\S]*Còn gì nữa$/);
    s.ai.dispose(); s.boot(); assert.equal(s.ai.load().summary.upto, sum.upto, 'mất tóm tắt khi mở lại');
  } finally { s.end(); }
});

