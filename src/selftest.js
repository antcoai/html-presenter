// HP_SHOT=<thư mục> electron . <gói>  → chụp ảnh các màn để kiểm tra (không hiện cửa sổ).
'use strict';
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const wait = ms => new Promise(r => setTimeout(r, ms));

module.exports = async function selftest(h) {
  const out = process.env.HP_SHOT;
  fs.mkdirSync(out, { recursive: true });
  const shot = async (w, name) => {
    if (!w || w.isDestroyed()) { console.log('SHOT-MISSING', name); return; }
    const img = await w.webContents.capturePage();
    fs.writeFileSync(path.join(out, name + '.png'), img.toPNG());
    console.log('SHOT', name, img.getSize());
  };
  const key = (w, key) => h.onInput({ preventDefault() {} }, { type: 'keyDown', key });
  if (process.env.HP_PERF) { try { await perfTest(h); } catch (e) { console.log('SELFTEST-ERROR', e.stack); } app.exit(0); return; }
  if (process.env.HP_AITEST) { try { await aiTest(h, shot); } catch (e) { console.log('SELFTEST-ERROR', e.stack); } app.exit(0); return; }
  if (process.env.HP_EXPORTTEST) { try { await wait(2500); const { exportDeck } = require('./export/service'); for (const kind of ['pdf', 'pptx', 'html']) { const out = path.join(process.env.HP_SHOT, 'xuat.' + kind); await exportDeck({ kind, deck: h.deck(), openPage: h.recordPage, out, signal: new AbortController().signal, onProgress() {} }); console.log('EXPORT', kind, fs.statSync(out).size); } } catch (e) { console.log('SELFTEST-ERROR', e.stack); } app.exit(0); return; }
  if (process.env.HP_VIDEOTEST) { try { await videoTest(h, shot); } catch (e) { console.log('SELFTEST-ERROR', e.stack); } app.exit(0); return; }
  if (process.env.HP_EDITTEST2) { try { await editTest2(h, shot); } catch (e) { console.log('SELFTEST-ERROR', e.stack); } app.exit(0); return; }
  if (process.env.HP_QRTEST) { try { await qrTest(h, shot); } catch (e) { console.log('SELFTEST-ERROR', e.stack); } app.exit(0); return; }
  if (process.env.HP_EDITTEST) { try { await editTest(h, shot); } catch (e) { console.log('SELFTEST-ERROR', e.stack); } app.exit(0); return; }
  try {
    await wait(1500);
    if (!h.win.home) throw new Error('no home');
    h.win.home.setContentSize(1280, 820);
    await wait(500);
    await shot(h.win.home, '01-home');
    // chờ ảnh thu nhỏ
    for (let i = 0; i < 90 && h.thumbs.some(t => !t); i++) await wait(1000);
    console.log('THUMBS', h.thumbs.filter(Boolean).length, '/', h.thumbs.length);
    h.run('goto', Math.min(4, h.thumbs.length - 2));
    await wait(2500);
    await shot(h.win.home, '02-home-thumbs');
    h.run('start', Math.min(4, h.thumbs.length - 2));
    await wait(1500);
    h.win.presenter.setContentSize(1440, 860);
    await wait(2500);
    await shot(h.win.audience, '03-audience');
    await shot(h.win.presenter, '04-presenter');
    key(h.win.presenter, 'ArrowRight');
    await wait(3500);
    await shot(h.win.audience, '05-audience-next');
    await shot(h.win.presenter, '06-presenter-next');
    await wait(2000); await shot(h.win.presenter, '06b-presenter-later');
    key(h.win.presenter, 'b');
    await wait(800);
    await shot(h.win.presenter, '07-presenter-black');
    key(h.win.presenter, 'b');
    key(h.win.presenter, '2'); key(h.win.presenter, '5');
    await wait(400);
    await shot(h.win.audience, '08-audience-jump');
    key(h.win.presenter, 'Enter');
    await wait(3500);
    console.log('INDEX after 25↵', h.st.index);
    key(h.win.presenter, 'ArrowRight');
    await wait(600);
    console.log('SCREEN after last next', h.st.screen);
    await shot(h.win.presenter, '09-presenter-end');
    key(h.win.presenter, 'ArrowLeft');
    key(h.win.presenter, 'g');
    await wait(1200);
    await shot(h.win.presenter, '10-presenter-grid');
    key(h.win.presenter, 'Escape');
    await wait(300);
    console.log('SHOWING after Esc on grid', h.st.showing);
    key(h.win.presenter, 'Escape');
    await wait(800);
    console.log('SHOWING after Esc', h.st.showing);
  } catch (e) { console.log('SELFTEST-ERROR', e.stack); }
  app.exit(0);
};

// HP_EDITTEST=1: thử trình sửa slide trên một BẢN SAO của gói.
async function editTest(h, shot) {
  const js = (code) => h.win.editor.webContents.executeJavaScript(code);
  const log = (...a) => console.log('EDIT', ...a);
  await wait(1500);
  h.openEditor(1);
  await wait(500);
  h.win.editor.setContentSize(1440, 900);
  await wait(4000);
  await shot(h.win.editor, 'e01-editor');
  const file = await js('__editor.file');
  const abs = path.join(h.deck().root, file);
  const orig = fs.readFileSync(abs, 'utf8');
  // chọn tiêu đề và sửa chữ
  const id = await js(`(() => { const d = __editor.doc; const el = d.querySelector('.h1, h1, .h2, h2'); __editor.select(el); return el && el.getAttribute('data-hp'); })()`);
  log('selected', id);
  await wait(400);
  await shot(h.win.editor, 'e02-selected');
  await js(`(() => { const el = __editor.sel; __editor.startEdit(el); el.innerHTML = 'Tiêu đề <b>đã sửa</b> bằng trình sửa'; __editor.commitEdit(); })()`);
  await wait(2500);
  const t1 = fs.readFileSync(abs, 'utf8');
  log('text saved', t1.includes('Tiêu đề <b>đã sửa</b> bằng trình sửa'));
  // di chuyển + đổi màu
  await js(`(() => { const el = __editor.doc.querySelector('[data-hp="${id}"]'); __editor.select(el); __editor.liveStyle(el, { translate: '40px 20px', color: 'var(--clay)' }); __editor.flushStyle(); })()`);
  await wait(1500);
  const t2 = fs.readFileSync(abs, 'utf8');
  log('style saved', /translate:\s*40px 20px/.test(t2), /color:\s*var\(--clay\)/.test(t2));
  await shot(h.win.editor, 'e03-moved');
  // hoàn tác 2 lần → về bản gốc
  for (let i = 0; i < 2; i++) { h.editor.undo(file); }
  log('undo restores original', fs.readFileSync(abs, 'utf8') === orig);
  await js('__editor.loadSlide(1)'); await wait(2500);
  // chèn component
  const before = fs.readFileSync(abs, 'utf8').length;
  await js(`__editor.insertComp('card', 200, 600)`);
  await wait(2500);
  log('component inserted', fs.readFileSync(abs, 'utf8').length > before, 'sel=', await js('__editor.sel && __editor.sel.className'));
  await shot(h.win.editor, 'e04-component');
  // lưu thành component
  const sc = h.editor.saveComponent({ rel: file, id: Number(id), name: 'Tiêu đề thử', w: 900, h: 120, css: '' });
  log('saved component', sc.id, h.editor.components().filter(c => !c.builtin).length);
  // xoá phần tử
  const n0 = await js(`__editor.doc.querySelectorAll('[data-hp]').length`);
  await js(`(() => { __editor.select(__editor.doc.querySelector('.card[data-hp]:last-of-type') || __editor.sel); })()`);
  await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))`);
  await wait(2500);
  log('deleted', n0, '→', await js(`__editor.doc.querySelectorAll('[data-hp]').length`));
  // bảng cài đặt slide (không chọn gì)
  await js('__editor.select(null)'); await wait(500);
  await shot(h.win.editor, 'e05-slide-panel');
  // quản lý slide
  const n = h.deck().slides.length;
  log('dup', JSON.stringify(h.editor.slides('duplicate', { i: 1 }))); await wait(800);
  log('count', n, '→', h.deck().slides.length);
  log('move', JSON.stringify(h.editor.slides('move', { from: 2, to: 0 }))); await wait(800);
  log('first now', h.deck().slides[0].file);
  log('meta', JSON.stringify(h.editor.slides('meta', { i: 0, title: 'Bản sao thử', transition: 'zoom' }))); await wait(800);
  log('meta applied', h.deck().slides[0].title, h.deck().slides[0].transition);
  log('delete', JSON.stringify(h.editor.slides('delete', { i: 0 }))); await wait(800);
  log('count back', h.deck().slides.length);
  log('add', JSON.stringify(h.editor.slides('add', { after: 0 }))); await wait(1500);
  await js('__editor.loadSlide(1)'); await wait(3000);
  await shot(h.win.editor, 'e06-new-slide');
  await js(`document.querySelector('.tab[data-tab=comps]').click()`); await wait(3000);
  await shot(h.win.editor, 'e07-components');
}

// HP_PERF=1: đo thời gian từ lúc bấm next tới lúc màn chiếu đổi slide.
async function perfTest(h) {
  const round = async (label) => {
    h.run('start', 0); await wait(3000);
    await h.win.audience.webContents.executeJavaScript('window.__svLog = []');
    const steps = [];
    for (let i = 0; i < 8; i++) {
      h.run('next');
      const t0 = Date.now();
      let n = 0;
      while (Date.now() - t0 < 5000) { n = await h.win.audience.webContents.executeJavaScript('(window.__svLog||[]).length'); if (n > i) break; await wait(15); }
      steps.push(Date.now() - t0);
      await wait(+process.env.HP_PERF_GAP || 700);
    }
    const log = await h.win.audience.webContents.executeJavaScript('window.__svLog');
    console.log('PERF', label, 'wall', steps.join(' '), '| swap', log.map(x => x.ms).join(' '));
    h.run('end'); await wait(1500);
  };
  await wait(1200);
  await round('khi-dang-chup-thumb');
  for (let i = 0; i < 90 && h.thumbs.some(t => !t); i++) await wait(1000);
  await round('sau-khi-chup-xong');
  await round('lan-2');
}

// HP_EDITTEST2=1: chữ do script tạo, sửa ngoài, mục chuyển động, nhảy số.
async function editTest2(h, shot) {
  const js = c => h.win.editor.webContents.executeJavaScript(c);
  const log = (...a) => console.log('EDIT2', ...a);
  const rd = f => fs.readFileSync(path.join(h.deck().root, f), 'utf8');
  const tryOp = (f, ops, v) => { try { return h.editor.ops(f, ops, v); } catch (e) { return { error: e.message, code: e.code }; } };
  await wait(1500);
  h.openEditor(0); await wait(500); h.win.editor.setContentSize(1440, 900); await wait(5000);
  // 1) bìa: đoạn gõ chữ (#cIntro) do script tạo → khoá, server cũng từ chối
  const r1 = await js(`(() => { const p = __editor.doc.querySelector('p.intro'); __editor.select(p);
    return { live: p.textContent.length, editBtn: !!document.querySelector('[data-act=edit]'), tip: /script của slide/.test(document.getElementById('inspector').textContent), id: +p.getAttribute('data-hp') }; })()`);
  log('script text', JSON.stringify(r1));
  await wait(300); await shot(h.win.editor, 'f01-script-locked');
  const exp = await js(`__editor.srcExpect(__editor.sel)`);
  log('server refuses runtime text', JSON.stringify(tryOp('slides/01-trang-bia.html', [{ op: 'text', id: r1.id, html: 'Chợ kinh doanh', expect: 'khac' }])).slice(0, 120), 'expect=', exp);
  // 2) sửa ngoài trình sửa → thao tác cũ bị chặn, trình sửa tự tải lại
  const f = 'slides/02-noi-dung.html';
  await js(`__editor.loadSlide(1)`); await wait(3000);
  fs.appendFileSync(path.join(h.deck().root, f), '\n<!-- sửa bằng VS Code -->\n');
  await js(`(() => { const el = __editor.doc.querySelector('.h1, h1, .h2, h2'); __editor.select(el); __editor.liveStyle(el, { color: 'red' }); __editor.flushStyle(); })()`);
  await wait(2500);
  log('stale blocked', !/color:\s*red/.test(rd(f)), 'external kept', rd(f).includes('sửa bằng VS Code'), 'toast', await js(`document.getElementById('toast').textContent`));
  // sau khi tự tải lại thì sửa được bình thường
  await js(`(() => { const el = __editor.doc.querySelector('.h1, h1, .h2, h2'); __editor.select(el); __editor.liveStyle(el, { color: 'red' }); __editor.flushStyle(); })()`);
  await wait(2000);
  log('after reload edit ok', /color:\s*red/.test(rd(f)));
  // 3) mục Chuyển động trên một khối có data-a
  await js(`(() => { const el = [...__editor.doc.querySelectorAll('[data-a][data-hp]')].find(e => !e.matches('.stage')); __editor.select(el); })()`);
  await wait(500);
  const sel = await js(`__editor.sel.getAttribute('data-hp')`);
  await js(`(() => { const set = (k, v) => { const i = document.querySelector('[data-k="' + k + '"]'); i.value = v; i.dispatchEvent(new Event('input')); };
    set('transition-delay', '0.5'); set('transition-duration', '99'); const e = document.querySelector('[data-k="transition-timing-function"]'); e.value = 'linear'; e.dispatchEvent(new Event('input')); __editor.flushStyle(); })()`);
  await wait(2000);
  const tag = rd(f).match(new RegExp('<[^>]*style="[^"]*transition-delay[^"]*"[^>]*>'));
  log('motion saved', tag && tag[0].slice(0, 160));
  await js(`document.getElementById('inspector').scrollTop = 99999`); await wait(300);
  await shot(h.win.editor, 'f02-motion');
  // 4) nhảy số
  await js(`__editor.loadSlide(4)`); await wait(3500);
  const hasCnt = await js(`(() => { const c = __editor.doc.querySelector('[data-count][data-hp]'); if (!c) return false; __editor.select(c.closest('[data-hp]:not([data-count])') || c); return true; })()`);
  await wait(500);
  log('runtime', await js(`__editor.doc.defaultView.DECK_RUNTIME`), 'count found', hasCnt);
  await js(`(() => { const set = (k, v) => { const i = document.querySelector('[data-ca="' + k + '"]'); i.value = v; i.dispatchEvent(new Event('change')); };
    set('data-suffix', ' tỷ'); set('data-dur', '0.4'); set('data-start', '0'); })()`);
  await wait(3500);
  log('count text', await js(`__editor.doc.querySelector('[data-suffix]') && __editor.doc.querySelector('[data-suffix]').textContent`));
  const mc = await js(`(() => { const s = document.getElementById('inspector'); const sec = [...s.querySelectorAll('.sec')].find(x => /Nhảy số/.test(x.textContent)); if (sec) s.scrollTop = sec.offsetTop - 10; return !!sec; })()`);
  log('count panel', mc); await wait(300);
  await shot(h.win.editor, 'f03-count');
  // 5) bảng slide: thời lượng chuyển
  await js(`__editor.select(null)`); await wait(400);
  await js(`(() => { const t = document.getElementById('sTrans'); t.value = 'slide'; t.dispatchEvent(new Event('change')); const d = document.getElementById('sTransDur'); d.value = '0.9'; d.dispatchEvent(new Event('change')); })()`);
  await wait(1500);
  const s4 = h.deck().slides[4];
  log('slide transition', s4.transition, s4.transitionDuration);
  await shot(h.win.editor, 'f04-slide');
}

// HP_AITEST=<mã tài khoản>: chạy thật một lượt trợ lý AI trên một BẢN SAO của gói.
async function aiTest(h, shot) {
  await wait(2500);
  h.openEditor(0);
  await wait(4000);
  const w = h.win.editor;
  const ev = x => w.webContents.executeJavaScript(x);
  console.log('SEND', JSON.stringify(await ev(`hp.ai('send', ${JSON.stringify({ accountId: process.env.HP_AITEST, text: 'Đổi tiêu đề slide 3 thành "Thử trong app", xem lại ảnh slide 3 và cho biết có thấy đủ chữ không.' })})`)));
  for (let i = 0; i < 80; i++) { await wait(1500); if (!(await ev(`hp.ai('state')`)).running) break; }
  const s = await ev(`hp.ai('state')`);
  console.log('MSG', JSON.stringify(s.messages[s.messages.length - 1]));
  console.log('NEW', JSON.stringify(await ev(`hp.ai('newDeck', { text: '' })`)));
  await wait(800);
  await shot(w, 'ai-editor');
}

// HP_VIDEOTEST=1: làm thử video 2 slide đầu (không lời đọc) rồi xem lại trong trang cá nhân.
async function videoTest(h, shot) {
  await wait(2500);
  const w = h.win.home, ev = js => w.webContents.executeJavaScript(js, true);
  w.setContentSize(1280, 820);
  const d = (await ev(`hp.video('draft')`));
  const r = await ev(`hp.video('create', ${JSON.stringify({ title: 'Thử', slides: d.slides.slice(0, 2).map(s => ({ file: s.file, text: '' })) })})`);
  console.log('CREATE', JSON.stringify(r));
  let v; const t0 = Date.now();
  do { await wait(500); v = h.videos.list().find(x => x.id === r.id); } while (['wait', 'run'].includes(v.status) && Date.now() - t0 < 120000);
  console.log('VIDEO', v.status, v.error || '', v.duration, v.bytes, ((Date.now() - t0) / 1000).toFixed(1) + 's', h.videos.file(r.id, 'video.mp4'));
  await ev(`document.querySelector('.brand').click(); document.querySelector('[data-lib=videos]').click(); document.querySelector('[data-id="${r.id}"] .pic').click()`);
  await wait(1500);
  console.log('PLAY', await ev(`new Promise(r => { vVideo.currentTime = 4; setTimeout(() => r([vVideo.duration, vVideo.currentTime, vVideo.videoWidth, vVideo.error && vVideo.error.message].join()), 1200); })`));
  await shot(w, 'video-play');
  if (!process.env.HP_KEEP) await h.videos.api('remove', [r.id]);
}

// QR khán giả: bật thẻ QR trên màn chiếu, mở bảng "Điện thoại / QR" ở màn người trình bày
async function qrTest(h, shot) {
  await wait(2500);
  h.run('start', 1); await wait(2000);
  h.win.presenter.setContentSize(1440, 860);
  h.run('audienceQrMode', 'card'); await wait(2500);
  await shot(h.win.audience, 'qr-audience-card');
  await h.win.presenter.webContents.executeJavaScript("document.getElementById('bRemote').click()"); await wait(1500);
  await shot(h.win.presenter, 'qr-presenter-pop');
  h.run('audienceQrMode', 'pill'); await wait(1500);
  await shot(h.win.audience, 'qr-audience-pill');
  h.run('end');
}
