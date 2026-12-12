// Dịch vụ trợ lý AI: giữ cuộc chat theo từng bộ slide, chạy từng lượt, đẩy sự kiện ra giao diện.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Accounts } = require('./accounts');
const { Attachments } = require('./attach');
const { runAgent, isUnavailable } = require('./run');
const { checkKey } = require('./gemini');
const { openBook, newChat, titleOf, rid } = require('./history');
const C = require('./context');
const { ask } = require('./ask');
const { startMcp } = require('./mcp');
const { makeTools, Turn } = require('./tools');
const { hash } = require('../lib/htmledit');
const { SYSTEM, newDeckDir } = require('./prompt');
// Mô hình chọn được trong Cài đặt. Claude dùng tên tắt của Claude Code (luôn trỏ bản mới nhất); Gemini hỏi thẳng Google.
async function models(a) {
  if (a.provider === 'claude') return [{ id: 'opus', name: 'Opus · mạnh nhất' }, { id: 'sonnet', name: 'Sonnet · nhanh, cân bằng' }, { id: 'haiku', name: 'Haiku · nhanh nhất' }];
  if (a.provider === 'gemini' && a.apiKey) { try { return await require('./gemini').listModels(a.apiKey); } catch { return []; } }
  return [];
}

const keyOf = d => (d ? d.zip || d.root : '');

class AiService {
  /**
   * host: { deck(), editor, send(event), open(dir) → Promise, changed(abs[]), shoot(files) → Promise<Buffer[]>, decksDir, dataDir, canInstall }
   */
  constructor(host) {
    this.host = host;
    this.accounts = new Accounts(host.dataDir);
    this.attach = new Attachments(host.dataDir);
    this.turns = new Map();  // id tin nhắn AI → Turn (hoàn tác cả lượt; mất khi tắt app)
    this.books = new Map();  // bộ slide → các cuộc trò chuyện (history.js)
    this.run = null;         // {turn, abort, msg, key, chat}
    this.queue = [];         // tin gửi lúc trợ lý đang làm: chờ lượt này xong rồi gửi (như Claude Code)
    this.tools = makeTools({
      deck: host.deck, editor: host.editor, attach: this.attach,
      turn: () => (this.run ? this.run.turn : null),
      files: () => this.filesOf((this.run && this.run.chat) || this.load()),
      changed: abs => host.changed(abs), shoot: host.shoot,
      newDeck: title => this.createDeck(title),
      memory: {
        brief: () => this.memBook().brief,
        setBrief: upd => { const b = this.memBook(); b.brief = C.applyBrief(b.brief, upd); this.store(b.key); this.emit({ type: 'brief', key: b.key }); return b.brief; },
        messages: () => this.memChat().messages.filter(m => !(this.run && m === this.run.msg)),
      },
    });
  }
  async mcp() { return this._mcp || (this._mcp = await startMcp({ tools: this.tools.list, call: (n, a) => this.tools.call(n, a) })); }

  // ───── cuộc chat (lưu theo bộ slide) ─────
  chatFile(key) { return path.join(this.host.dataDir, 'chat', crypto.createHash('sha1').update(key).digest('hex').slice(0, 16) + '.json'); }
  book(key) {
    if (!this.books.has(key)) {
      let raw = null;
      try { raw = JSON.parse(fs.readFileSync(this.chatFile(key), 'utf8')); } catch {}
      this.books.set(key, openBook(key, raw));
    }
    return this.books.get(key);
  }
  now() { return this.book(keyOf(this.host.deck())); }
  /** Sổ và cuộc trò chuyện mà công cụ ghi nhớ đang nói tới: của lượt đang chạy, không thì của bộ slide đang mở. */
  memBook() { return this.book(this.run ? this.run.key : keyOf(this.host.deck())); }
  memChat() { return (this.run && this.run.chat) || this.load(); }
  load() { const b = this.now(); return b.chats.find(c => c.id === b.active); }
  store(key) {
    if (!key) return;
    const b = this.book(key), busy = this.run && this.run.chat.id;
    while (b.chats.length > 30) { const i = b.chats.findIndex(c => c.id !== b.active && c.id !== busy); b.chats.splice(i, 1); }
    const data = { key, active: b.active, brief: b.brief, chats: b.chats.map(c => ({ ...c, messages: c.messages.slice(-200) })) };
    // ghi ra file tạm rồi đổi tên: tắt máy giữa chừng không hỏng cuộc trò chuyện
    try { const f = this.chatFile(key); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(f + '.tmp', JSON.stringify(data), { mode: 0o600 }); fs.renameSync(f + '.tmp', f); } catch (e) { console.error('Không lưu được cuộc trò chuyện:', e.message); }
  }
  filesOf(c) { return c.messages.flatMap(m => m.files || []).filter(f => f.kind !== 'page').map(({ id, name, kind }) => ({ id, name, kind })); }
  view(m) { const t = this.turns.get(m.id); return { ...m, canUndo: m.state !== 'run' && !m.undone && !!(t && t.changed.length) }; }
  msgKey() { return this.run ? this.run.key + '#' + this.run.chat.id : this.now().key + '#' + this.load().id; }
  emit(ev) { this.host.send(ev); }
  push(m, now) {
    if (now) { clearTimeout(m._t); delete m._t; return this.emit({ type: 'msg', key: this.msgKey(), msg: clean(this.view(m)) }); }
    if (m._t) return;
    const t = setTimeout(() => { delete m._t; this.emit({ type: 'msg', key: this.msgKey(), msg: clean(this.view(m)) }); }, 120);
    Object.defineProperty(m, '_t', { value: t, configurable: true, enumerable: false, writable: true });
  }

  // ───── lệnh từ giao diện: api(tên, ...tham số) ─────
  async api(name, args = []) {
    const A = this.accounts;
    switch (name) {
      case 'state': { const b = this.now(), c = this.load(); return { key: b.key + '#' + c.id, chat: c.id, chats: b.chats.filter(x => x.messages.length || x === c).map(x => ({ id: x.id, title: titleOf(x), at: (x.messages[x.messages.length - 1] || x).at })).reverse(), messages: c.messages.map(m => clean(this.view(m))), running: !!this.run, queue: this.queueView() }; }
      case 'accounts': return { list: await A.describe(!!args[0]), canInstall: !!this.host.canInstall };
      case 'send': return this.send(args[0] || {});
      case 'stop': if (this.run) this.run.abort.abort(); return {};
      case 'unqueue': { const q = this.queue.find(x => x.id === args[0]); this.queue = this.queue.filter(x => x !== q); this.emitQueue(); return { item: q ? q.args : null }; }
      case 'undo': return this.undo(args[0]);
      case 'clear':
      case 'chatNew': { const b = this.now(); if (this.load().messages.length) { const c = newChat(); b.chats.push(c); b.active = c.id; this.store(b.key); } this.emit({ type: 'reset' }); return {}; }
      case 'chatOpen': { const b = this.now(); if (!b.chats.some(c => c.id === args[0])) throw new Error('Không còn cuộc trò chuyện này'); b.active = args[0]; this.store(b.key); this.emit({ type: 'reset' }); return {}; }
      case 'chatRemove': {
        const b = this.now();
        if (this.run && this.run.chat.id === args[0]) throw new Error('Trợ lý đang làm ở cuộc này, bấm dừng trước.');
        b.chats = b.chats.filter(c => c.id !== args[0]);
        if (!b.chats.length) b.chats.push(newChat());
        if (!b.chats.some(c => c.id === b.active)) b.active = b.chats[b.chats.length - 1].id;
        this.store(b.key); this.emit({ type: 'reset' }); return {};
      }
      case 'newDeck': return this.newDeckFrom(args[0] || {});
      case 'addAccount': return { id: A.add(args[0], args[1]) };
      case 'updateAccount': { const k = args[1] && String(args[1].apiKey || '').trim(); if (k && A.need(args[0]).provider === 'gemini') await checkKey(k); }
        A.update(args[0], args[1]); return {};
      case 'removeAccount': A.remove(args[0]); return {};
      case 'logout': await A.logout(args[0]); return {};
      case 'install': if (!this.host.canInstall) throw new Error('Chỉ chủ máy mới cài được.'); return { install: A.install(args[0]) };
      case 'installState': return { install: A.installState(args[0]) };
      case 'check': return require('./ask').ping(this, args[0]);
      case 'models': return { list: await models(A.need(args[0])) };
      case 'brief': { const b = this.now(); return { brief: b.brief, text: C.briefText(b.brief) }; }
      case 'briefRemove': { const b = this.now(); b.brief = C.applyBrief(b.brief, { remove: [String(args[0] || '')] }); this.store(b.key); this.emit({ type: 'brief', key: b.key }); return { brief: b.brief }; }
      case 'login': return { login: await A.login(args[0]) };
      case 'loginState': return { login: A.loginState(args[0]) };
      case 'loginCode': A.loginCode(args[0], args[1]); return {};
      case 'loginCancel': A.cancelLogin(args[0]); return {};
      default: throw new Error('Không hỗ trợ ' + name);
    }
  }

  // ───── một lượt ─────
  async send({ text, accountId, files, slide, selection, pages }, fresh) {
    text = String(text || '').trim();
    if (!text && !(files && files.length)) throw new Error('Nhập yêu cầu đã');
    if (this.run) {
      if (fresh) throw new Error('Trợ lý đang làm việc, chờ xong hoặc bấm dừng.');
      if (this.queue.length >= 20) throw new Error('Đã có nhiều tin đang chờ, đợi trợ lý làm xong đã.');
      this.queue.push({ id: rid(), key: this.run.key, chat: this.run.chat.id, args: { text, accountId, files: files || [], slide, selection, pages } });
      this.emitQueue();
      return { queued: true };
    }
    const deck = this.host.deck();
    if (!deck) throw new Error('Chưa mở bộ slide');
    const account = this.accounts.get(accountId) || this.accounts.list()[0];
    const key = keyOf(deck), chat = this.load();
    const att = (files || []).map(f => { const a = this.attach.get(f.id); return { id: a.id, name: a.name, kind: a.kind }; });
    // trang người dùng đính kèm: gửi kèm luôn mã HTML để trợ lý sửa ngay, khỏi đọc lại
    const turn = new Turn(deck.root);
    const pg = [...new Set((Array.isArray(pages) ? pages : []).filter(i => Number.isInteger(i) && deck.slides[i]))].slice(0, 12);
    let room = 60000;
    const pageText = pg.map(i => {
      const s = deck.slides[i], html = fs.readFileSync(this.host.editor.abs(s.file), 'utf8');
      const head = `Slide ${i + 1} “${s.title}”${s.notes ? `\nGhi chú người nói: ${s.notes}` : ''}`;
      if (html.length > room) return head + '\n(dài, dùng read_slide để đọc)';
      room -= html.length; turn.seen.set(s.file, hash(html));
      return `${head}\n<trang-${i + 1}>\n${html}\n</trang-${i + 1}>`;
    });
    const user = { id: rid(), role: 'user', text, files: [...pg.map(i => ({ name: `Slide ${i + 1} · ${deck.slides[i].title}`, kind: 'page' })), ...att], at: Date.now() };
    const msg = { id: rid(), role: 'ai', parts: [], account: account.label, provider: account.provider, state: 'run', at: Date.now() };
    const prior = chat.messages.length;
    chat.messages.push(user, msg);
    this.run = { key, keys: new Set([key]), chat, msg, turn, text, abort: new AbortController() };
    this.turns.set(msg.id, this.run.turn);
    this.store(key);
    this.emit({ type: 'msg', key: this.msgKey(), msg: user }); this.push(msg, true); this.emit({ type: 'running', on: true });
    const where = Number.isInteger(slide) ? `(Đang xem slide ${slide + 1}${selection ? `; khối đang chọn: ${String(selection).slice(0, 1500)}` : ''})` : '';
    const ask = [fresh ? '(Bộ slide này vừa tạo từ khuôn: 5 slide hiện có chỉ là mẫu, thay hết bằng nội dung thật và đặt lại tên bài.)' : where, att.length ? 'File đính kèm: ' + att.map(a => `${a.name} (mã ${a.id}, ${a.kind === 'image' ? 'ảnh' : 'tài liệu'})`).join(', ') : '', pg.length ? `Trang người dùng đính kèm (yêu cầu nói về ${pg.length > 1 ? 'các trang này' : 'trang này'}; mã hiện tại, sửa được ngay):\n\n${pageText.join('\n\n')}\n\nYêu cầu:` : '', text || 'Xem file đính kèm.'].filter(Boolean).join('\n\n');
    this.turn(account, chat, prior, ask).catch(e => { msg.error = e.message; }).finally(() => this.finish());
    return {};
  }
  finish() {
    const { keys, msg, abort } = this.run;
    msg.state = abort.signal.aborted ? 'stop' : msg.error ? 'error' : 'done';
    for (const p of msg.parts) if (p.t === 'tool' && p.ok === undefined) p.ok = false;
    this.push(msg, true);
    for (const k of keys) this.store(k);
    const stopped = abort.signal.aborted;
    const { chat, key } = this.run, acc = this.accounts.list().find(a => a.label === msg.account);
    if (msg.ctx && msg.ctx.needSummary && !stopped && !this.noSummary) this.summarize(key, chat, acc && acc.id).catch(() => {});
    this.run = null;
    this.emit({ type: 'running', on: false });
    this.drain(stopped);
  }
  queueView() { return this.queue.map(q => ({ id: q.id, text: q.args.text, files: (q.args.files || []).map(f => ({ name: f.name })) })); }
  emitQueue() { this.emit({ type: 'queue', queue: this.queueView() }); }
  /** Lượt xong: gộp các tin đang chờ thành một lượt mới. Bị dừng, hoặc đã đổi bộ slide/cuộc trò chuyện: trả tin về ô nhập. */
  drain(stopped) {
    if (!this.queue.length) return;
    const q = this.queue; this.queue = [];
    const deck = this.host.deck(), here = deck && this.now().key, chat = deck && this.load().id;
    const back = () => this.emit({ type: 'queue', queue: [], restore: q.map(x => x.args) });
    if (stopped || q.some(x => x.key !== here || x.chat !== chat)) return back();
    const last = q[q.length - 1].args;
    const merged = { ...last, text: q.map(x => x.args.text).filter(Boolean).join('\n\n'), files: q.flatMap(x => x.args.files || []), pages: [...new Set(q.flatMap(x => x.args.pages || []))] };
    this.emitQueue();
    this.send(merged).catch(e => { this.emit({ type: 'queue', queue: [], restore: q.map(x => x.args), error: e.message }); });
  }
  async turn(account, chat, prior, ask) {
    const { msg, abort } = this.run;
    const srv = await this.mcp();
    const cwd = path.join(this.host.dataDir, 'sandbox');
    fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const book = this.book(this.run.key);
    const built = C.buildContext({ messages: chat.messages.slice(0, prior), summary: chat.summary, brief: book.brief, outline: C.outlineOf(this.host.deck()), provider: account.provider, ask });
    // bảng kê: tin nào gửi theo cách nào (để kiểm và gỡ lỗi), không hiện ra giao diện
    Object.defineProperty(msg, 'ctx', { value: built.manifest, configurable: true, enumerable: false, writable: true });
    this.lastContext = built;
    const message = built.text;
    /** → lỗi (chuỗi) hoặc null; `moved` = đã làm được gì đó nên không thử lại bằng cách khác. */
    let moved = false;
    let cur = account;
    const go = (acc, text = message) => (cur = acc, runAgent({
      account: acc, env: this.accounts.env(acc), cwd, message: text, system: SYSTEM, mcpUrl: srv.url, token: srv.token, tools: this.tools.list, callTool: (n, a) => this.tools.call(n, a), signal: abort.signal,
      onEvent: ev => {
        const parts = msg.parts, last = parts[parts.length - 1];
        if (ev.type === 'session') return;
        if (ev.type === 'text-end') { if (last && last.t === 'text') last.end = true; return; }
        if (ev.type === 'text') { if (last && last.t === 'text' && !last.end) last.text += ev.text; else parts.push({ t: 'text', text: ev.text }); }
        if (ev.type === 'think') { if (last && last.t === 'think') last.text += ev.text; else parts.push({ t: 'think', text: ev.text }); }
        if (ev.type === 'tool-start') { moved = true; const a = C.actionSummary(ev.name, ev.input); parts.push({ t: 'tool', id: ev.id, name: ev.name, label: label(ev.name, ev.input), ...(a.sum ? { sum: a.sum, slides: a.slides } : {}), by: acc.provider }); }
        if (ev.type === 'tool-end') { const p = parts.find(x => x.id === ev.id); if (p) { p.ok = ev.ok; if (!ev.ok) p.note = ev.note; } }
        this.push(msg);
      },
    }));
    let err = await go(account);
    // hết lượt / chưa đăng nhập: thử tài khoản khác đang đăng nhập
    if (err && isUnavailable(err) && !moved && !abort.signal.aborted) {
      const why = [`${account.label}: ${err}`];
      for (const acc of this.accounts.list().filter(a => a.id !== account.id)) {
        if (abort.signal.aborted) break;
        if (!(await this.accounts.status(acc)).loggedIn) continue;
        msg.parts = [{ t: 'note', text: `${account.label} không dùng được lúc này, chuyển sang ${acc.label}.` }];
        msg.account = acc.label; msg.provider = acc.provider; this.push(msg);
        err = await go(acc);
        if (!err) break;
        why.push(`${acc.label}: ${err}`);
        if (moved || !isUnavailable(err)) break;
      }
      if (err) err = why.join('\n');
    }
    // Giao việc mà chưa đổi gì trên bộ slide: nhắc đúng một lần (thường gặp ở ChatGPT: chỉ trả lời bằng chữ).
    const did = () => msg.parts.some(p => p.t === 'tool' && p.ok && C.MUTATING.has(p.name));
    if (!err && !abort.signal.aborted && C.isTask(this.run.text) && !did()) {
      const said = msg.parts.filter(p => p.t === 'text').map(p => p.text).join('\n').trim();
      msg.parts.push({ t: 'note', text: 'Trợ lý chưa thay đổi gì trên bộ slide, đã nhắc làm tiếp.' }); this.push(msg);
      err = await go(cur, `${message}\n\n(Lần trước bạn chỉ trả lời: “${said.slice(0, 1500)}” mà chưa thay đổi gì trên bộ slide. Nếu yêu cầu cần sửa slide, hãy làm ngay bằng công cụ. Nếu thật sự thiếu thông tin thì chỉ hỏi lại một câu ngắn.)`);
    }
    if (err) msg.error = err;
  }

  /** Tóm tắt dồn các lượt cũ (chạy ngầm sau lượt, lỗi thì thôi): lượt sau gửi bản tóm tắt thay vì cắt bỏ. */
  async summarize(key, chat, accountId) {
    if (!chat || (this._sum || (this._sum = new Set())).has(chat.id)) return;
    const from = chat.summary && chat.summary.upto ? Math.max(0, chat.messages.findIndex(m => m.id === chat.summary.upto)) : 0;
    const cut = C.summaryCut(chat.messages, from);
    if (cut < 0) return;
    this._sum.add(chat.id);
    try {
      const T = C.turnNumbers(chat.messages);
      // chia đều 60.000 ký tự cho mọi tin, để tin đầu tiên cũng có mặt (không cắt mất phần đầu)
      const each = Math.max(300, Math.min(4000, Math.floor(60000 / Math.max(1, cut - from))));
      const part = chat.messages.slice(from, cut).map((m, i) => { const t = C.line(m, T[from + i]); return t.length > each ? t.slice(0, each) + '…' : t; }).join('\n\n');
      const prev = chat.summary && chat.summary.text ? `Tóm tắt trước đó:\n${chat.summary.text}\n\n` : '';
      const out = await ask(this, `${prev}Các lượt tiếp theo:\n${part}\n\nViết lại MỘT bản tóm tắt gộp (tối đa 1200 ký tự, gạch đầu dòng) cho một AI khác đọc để làm tiếp bộ slide này. Giữ: yêu cầu và mong muốn của người dùng, quyết định đã chốt, điều người dùng không muốn, việc đã làm ở slide nào, việc còn dở. Giữ nguyên văn tên riêng, số liệu, mã. Không bịa.`,
        'Bạn tóm tắt hội thoại làm slide. Chỉ trả về bản tóm tắt, không lời dẫn.', accountId);
      chat.summary = { text: String(out).trim().slice(0, 1500), upto: chat.messages[cut].id, at: Date.now() };
      this.store(key);
    } catch (e) { console.error('Không tóm tắt được:', e.message); }
    finally { this._sum.delete(chat.id); }
  }

  undo(id) {
    if (this.run) throw new Error('Trợ lý đang làm, bấm dừng trước.');
    const chat = this.load(), msg = chat.messages.find(m => m.id === id), t = this.turns.get(id);
    if (!msg || !t) throw new Error('Không hoàn tác lượt này được nữa (app đã khởi động lại).');
    const deck = this.host.deck();
    if (!deck || deck.root !== t.root) throw new Error('Lượt này thuộc bộ slide khác.');
    const files = t.undo();
    msg.undone = true;
    this.host.editor.o.reload();
    this.host.changed(files);
    this.store(this.now().key); this.push(msg, true);
    return {};
  }

  // ───── tạo bộ slide ─────
  async createDeck(title) {
    const dir = newDeckDir(this.host.decksDir, title);
    const run = this.run, old = run && { turn: run.turn, key: run.key, chat: run.chat };
    // đặt sẵn để cuộc trò chuyện đang chạy đi theo bộ mới
    if (run) {
      const chat = newChat(run.chat.messages.slice(-2)), brief = this.book(run.key).brief;
      Object.assign(run, { turn: new Turn(dir), key: dir, chat });
      this.books.set(dir, { key: dir, active: chat.id, chats: [chat], brief });
      this.turns.set(run.msg.id, run.turn);
    }
    try { await this.host.open(dir); }
    catch (e) { if (run) { this.books.delete(dir); Object.assign(run, old); this.turns.set(run.msg.id, old.turn); } throw e; }
    if (run) { run.keys.add(dir); this.store(dir); }
    if (run) await this.tools.call('set_deck_info', { title });
    this.emit({ type: 'reset' });
    return dir;
  }
  async newDeckFrom({ text, accountId, files }) {
    if (this.run) throw new Error('Trợ lý đang làm việc ở bộ slide khác, chờ xong đã.');
    if (!String(text || '').trim() && !(files || []).length) throw new Error('Mô tả bài trình bày bạn muốn làm');
    const d = new Date(), p = n => String(n).padStart(2, '0');
    await this.createDeck(`Bo slide ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`);
    await this.send({ text: `${String(text || '').trim() || 'Làm bài trình bày từ file đính kèm.'}`, accountId, files }, true);
    return {};
  }
  dispose() { if (this.run) this.run.abort.abort(); this.accounts.killAll(); if (this._mcp) this._mcp.close(); }
}

const clean = m => JSON.parse(JSON.stringify(m));
const nums = a => (Array.isArray(a) ? a.join(', ') : a);
function label(name, i = {}) {
  i = i || {};
  switch (name) {
    case 'get_deck': return 'Xem bộ slide';
    case 'get_standard': return 'Đọc chuẩn slide';
    case 'read_slide': return `Đọc slide ${i.slide ?? ''}`;
    case 'write_slide': return `Làm lại slide ${i.slide ?? ''}`;
    case 'edit_slide': return `Sửa slide ${i.slide ?? ''}`;
    case 'add_slides': { const n = (i.slides || []).length, a = (i.after || 0) + 1; return n ? `Thêm slide ${a}${n > 1 ? '–' + (a + n - 1) : ''}` : 'Thêm slide'; }
    case 'delete_slides': return `Xoá slide ${nums(i.slides) ?? ''}`;
    case 'move_slide': return `Chuyển slide ${i.from ?? ''} → ${i.to ?? ''}`;
    case 'set_slides_info': return 'Viết ghi chú, tiêu đề';
    case 'set_deck_info': return 'Đặt thông tin bài';
    case 'set_theme': return 'Đổi màu cả bộ';
    case 'create_deck': return `Tạo bộ slide ${i.title ? `“${i.title}”` : 'mới'}`;
    case 'view_slides': return `Xem lại slide ${nums(i.slides) ?? ''}`;
    case 'check_deck': return 'Kiểm lỗi cả bộ';
    case 'read_attachment': return 'Đọc tài liệu đính kèm';
    case 'view_attachment': return 'Xem ảnh đính kèm';
    case 'use_image': return 'Đưa ảnh vào bộ slide';
    case 'update_brief': return 'Ghi nhớ yêu cầu';
    case 'search_history': return `Tìm lại trong trò chuyện${i.query ? `: ${String(i.query).slice(0, 40)}` : ''}`;
    case 'read_turn': return `Đọc lại lượt ${i.turn ?? ''}`;
    case 'WebSearch': return `Tìm trên web${i.query ? `: ${String(i.query).slice(0, 60)}` : ''}`;
    case 'WebFetch': return 'Đọc trang web';
    default: return name;
  }
}
module.exports = { AiService };
