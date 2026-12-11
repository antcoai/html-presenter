// Dịch vụ trợ lý AI: giữ cuộc chat theo từng bộ slide, chạy từng lượt, đẩy sự kiện ra giao diện.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Accounts, PROVIDERS, PRESETS } = require('./accounts');
const { Attachments } = require('./attach');
const { runAgent, usesNativeApi, isLost, isUnavailable } = require('./run');
const { startMcp } = require('./mcp');
const { makeTools, Turn } = require('./tools');
const { hash } = require('../lib/htmledit');
const skills = require('./skills');
const { Library } = require('./library');
const { SYSTEM, newDeckDir } = require('./prompt');
const { checkSlide, scan } = require('./guard');
const { renderDeckToDir, LAYOUTS } = require('./render16');
const { buildWebPrompt, parseWebResponse } = require('./webprompt');
const { buildOutlinePrompt, parseOutlineResponse, outlineToDeckSpec, outlineToAiPrompt } = require('./outline');
const { generateSlideImage } = require('./imagegen');

const rid = () => crypto.randomBytes(6).toString('hex');
const keyOf = d => (d ? d.zip || d.root : '');

class AiService {
  /**
   * host: { deck(), editor, send(event), open(dir) → Promise, changed(abs[]), shoot(files) → Promise<Buffer[]>, decksDir, dataDir }
   */
  constructor(host) {
    this.host = host;
    this.accounts = new Accounts(host.dataDir);
    this.attach = new Attachments(host.dataDir);
    this.library = new Library(host.dataDir);
    this.turns = new Map();  // id tin nhắn AI → Turn (hoàn tác cả lượt; mất khi tắt app)
    this.chat = null;
    this.run = null;         // {turn, abort, msg}
    this.tools = makeTools({
      deck: host.deck, editor: host.editor, attach: this.attach, library: this.library,
      turn: () => (this.run ? this.run.turn : null),
      files: () => this.filesOf((this.run && this.run.chat) || this.load()),
      changed: abs => host.changed(abs), shoot: host.shoot, measure: host.measure,
      newDeck: (title, style) => this.createDeck(title, style),
      generateImage: async ({ prompt, aspect }) => {
        await this.accounts.ensureReady();
        const d = host.deck();
        return generateSlideImage({
          prompt,
          aspect,
          style: d ? skills.of(d.root) : null,
          accounts: this.accounts.list(),
          signal: this.run && this.run.abort && this.run.abort.signal,
        });
      },
    });
  }
  async mcp() { return this._mcp || (this._mcp = await startMcp({ tools: this.tools.list, call: (n, a) => this.tools.call(n, a) })); }

  // ───── cuộc chat (lưu theo bộ slide) ─────
  chatFile(key) { return path.join(this.host.dataDir, 'chat', crypto.createHash('sha1').update(key).digest('hex').slice(0, 16) + '.json'); }
  load() {
    const key = keyOf(this.host.deck());
    if (this.run && this.run.chat.key === key) return (this.chat = this.run.chat);
    if (this.chat && this.chat.key === key) return this.chat;
    let c = null;
    try { c = JSON.parse(fs.readFileSync(this.chatFile(key), 'utf8')); } catch {}
    this.chat = c && Array.isArray(c.messages) ? { ...c, key } : { key, messages: [], sessions: {} };
    for (const m of this.chat.messages) if (m.state === 'run') m.state = 'stop';
    return this.chat;
  }
  store(c) {
    if (!c.key) return;
    try { const f = this.chatFile(c.key); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); fs.writeFileSync(f, JSON.stringify({ ...c, messages: c.messages.slice(-200) }), { mode: 0o600 }); } catch {}
  }
  filesOf(c) { return c.messages.flatMap(m => m.files || []).filter(f => f.kind !== 'page').map(({ id, name, kind }) => ({ id, name, kind })); }
  view(m) { const t = this.turns.get(m.id); return { ...m, canUndo: m.state !== 'run' && !m.undone && !!(t && t.changed.length) }; }
  msgKey() { return (this.run ? this.run.chat : this.load()).key; }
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
    await A.ensureReady();
    switch (name) {
      case 'state': { const c = this.load(); return { key: c.key, messages: c.messages.map(m => clean(this.view(m))), running: !!this.run }; }
      case 'accounts': return { list: await A.describe(!!args[0]) };
      case 'send': return this.send(args[0] || {});
      case 'stop': if (this.run) this.run.abort.abort(); return {};
      case 'undo': return this.undo(args[0]);
      case 'clear': { if (this.run) throw new Error('Trợ lý đang làm, bấm dừng trước.'); const c = this.load(); c.messages = []; c.sessions = {}; this.store(c); this.emit({ type: 'reset' }); return {}; }
      case 'styles': return { list: skills.list().map(({ id, label, desc, use }) => ({ id, label, desc, use })) };
      case 'skills': return { list: this.library.list() };
      case 'skillToggle': this.library.toggle(args[0], !!args[1]); return { list: this.library.list() };
      case 'skillRead': return { skill: this.library.read(args[0]) };
      case 'skillSave': { const id = this.library.save(args[0] || {}); return { id, list: this.library.list() }; }
      case 'skillRemove': this.library.remove(args[0]); return { list: this.library.list() };
      case 'skillImport': { const names = await this.library.import(args[0], Buffer.from(String(args[1] || ''), 'base64')); return { names, list: this.library.list() }; }
      case 'newDeck': return this.newDeckFrom(args[0] || {});
      case 'planOutline': return this.planOutline(args[0] || {});
      case 'buildOutlineFast': return this.buildOutlineFast(args[0] || {});
      case 'buildOutlineAi': return this.buildOutlineAi(args[0] || {});
      case 'auditDeck': return this.auditDeck();
      case 'createStyledTemplate': return this.createStyledTemplate(args[0] || {});
      case 'buildWebPrompt': return this.buildWebPrompt(args[0] || {});
      case 'previewWebDeck': return this.previewWebDeck(args[0] || {});
      case 'importWebDeck': return this.importWebDeck(args[0] || {});
      case 'layouts': return { list: LAYOUTS };
      case 'providers': return { providers: PROVIDERS, presets: PRESETS };
      case 'testAccount': return this.accounts.testConnection(args[0]);
      case 'listModels': return this.accounts.listModels(args[0]);
      case 'addAccount': return { id: await A.addAsync(args[0], args[1], args[2]) };
      case 'updateAccount': await A.updateAsync(args[0], args[1]); return {};
      case 'removeAccount': await A.removeAsync(args[0]); return {};
      case 'logout': await A.logout(args[0]); return {};
      case 'login': return { login: await A.login(args[0]) };
      case 'loginState': return { login: A.loginState(args[0]) };
      case 'loginCode': A.loginCode(args[0], args[1]); return {};
      case 'loginCancel': A.cancelLogin(args[0]); return {};
      default: throw new Error('Không hỗ trợ ' + name);
    }
  }

  // ───── một lượt ─────
  async send({ text, accountId, files, slide, selection, pages, skills: picked }, fresh) {
    await this.accounts.ensureReady();
    text = String(text || '').trim();
    if (!text && !(files && files.length)) throw new Error('Nhập yêu cầu đã');
    if (this.run) throw new Error('Trợ lý đang làm việc, chờ xong hoặc bấm dừng.');
    const deck = this.host.deck();
    if (!deck) throw new Error('Chưa mở bộ slide');
    const account = this.accounts.get(accountId) || this.accounts.list()[0];
    const chat = this.load();
    const att = (files || []).map(f => { const a = this.attach.get(f.id); return { id: a.id, name: a.name, kind: a.kind }; });
    const used = [...new Set(Array.isArray(picked) ? picked : [])].slice(0, 6).map(id => this.library.active(id));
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
    const user = { id: rid(), role: 'user', text, files: [...used.map(s => ({ name: 'Kỹ năng: ' + s.name, kind: 'page' })), ...pg.map(i => ({ name: `Slide ${i + 1} · ${deck.slides[i].title}`, kind: 'page' })), ...att], at: Date.now() };
    const msg = { id: rid(), role: 'ai', parts: [], account: account.label, state: 'run', at: Date.now() };
    const prior = chat.messages.length;
    chat.messages.push(user, msg);
    this.run = { chat, msg, turn, abort: new AbortController() };
    this.turns.set(msg.id, this.run.turn);
    this.store(chat);
    this.emit({ type: 'msg', key: chat.key, msg: user }); this.push(msg, true); this.emit({ type: 'running', on: true });
    const where = Number.isInteger(slide) ? `(Đang xem slide ${slide + 1}${selection ? `; khối đang chọn: ${String(selection).slice(0, 1500)}` : ''})` : '';
    const ask = [fresh ? '(Bộ slide này vừa tạo từ khuôn: 5 slide hiện có chỉ là mẫu, thay hết bằng nội dung thật và đặt lại tên bài. ' + (fresh.style ? `Người dùng đã chọn phong cách “${skills.get(fresh.style).label}”: giữ đúng phong cách này.` : 'Người dùng để phong cách Tự động: chọn phong cách hợp nội dung nhất bằng set_style trước khi viết.') + ')' : where, used.length ? `Người dùng chọn kỹ năng: ${used.map(s => `${s.name} (mã ${s.id})`).join(', ')}. Gọi use_skill đọc từng kỹ năng này trước rồi làm theo.` : '', att.length ? 'File đính kèm: ' + att.map(a => `${a.name} (mã ${a.id}, ${a.kind === 'image' ? 'ảnh' : 'tài liệu'})`).join(', ') : '', pg.length ? `Trang người dùng đính kèm (yêu cầu nói về ${pg.length > 1 ? 'các trang này' : 'trang này'}; mã hiện tại, sửa được ngay):\n\n${pageText.join('\n\n')}\n\nYêu cầu:` : '', text || 'Xem file đính kèm.'].filter(Boolean).join('\n\n');
    this.turn(account, chat, prior, ask).catch(e => { msg.error = e.message; }).finally(() => this.finish());
    return {};
  }
  finish() {
    const { chat, msg, abort } = this.run;
    msg.state = abort.signal.aborted ? 'stop' : msg.error ? 'error' : 'done';
    for (const p of msg.parts) if (p.t === 'tool' && p.ok === undefined) p.ok = false;
    this.store(chat);
    this.push(msg, true);
    this.run = null;
    this.emit({ type: 'running', on: false });
  }
  async turn(account, chat, prior, ask) {
    const { msg, abort } = this.run;
    const cwd = path.join(this.host.dataDir, 'sandbox');
    fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const transcript = from => chat.messages.slice(from, prior).map(m => (m.role === 'user' ? 'Người dùng: ' + m.text : 'Trợ lý: ' + m.parts.filter(p => p.t === 'text').map(p => p.text).join('\n'))).join('\n\n').slice(-12000);
    const withHistory = from => { const h = transcript(from); return h ? `Đoạn trò chuyện trước (bộ slide có thể đã đổi, gọi get_deck để xem hiện trạng):\n${h}\n\nYêu cầu mới:\n${ask}` : ask; };
    /** → lỗi (chuỗi) hoặc null; `moved` = đã làm được gì đó nên không thử lại bằng cách khác. */
    let moved = false;
    const attempt = async (acc, sessionId, message) => {
      const srv = usesNativeApi(acc) ? null : await this.mcp();
      return runAgent({
        account: acc, env: this.accounts.env(acc), cwd, message, system: SYSTEM + this.library.prompt(), sessionId,
        mcpUrl: srv && srv.url, token: srv && srv.token, tools: this.tools, signal: abort.signal,
        onEvent: ev => {
          const parts = msg.parts, last = parts[parts.length - 1];
          if (ev.type === 'session') { chat.sessions[acc.id] = { id: ev.id, seen: chat.messages.length }; return; }
          if (ev.type === 'text-end') { if (last && last.t === 'text') last.end = true; return; }
          if (ev.type === 'text') { if (last && last.t === 'text' && !last.end) last.text += ev.text; else parts.push({ t: 'text', text: ev.text }); }
          if (ev.type === 'tool-start') { moved = true; parts.push({ t: 'tool', id: ev.id, name: ev.name, label: ev.name === 'use_skill' ? 'Dùng kỹ năng: ' + this.skillName(ev.input) : label(ev.name, ev.input) }); }
          if (ev.type === 'tool-end') { const p = parts.find(x => x.id === ev.id); if (p) { p.ok = ev.ok; if (!ev.ok) p.note = ev.note; } }
          this.push(msg);
        },
      });
    };
    const go = async acc => {
      const s = chat.sessions[acc.id];
      let err = await attempt(acc, s && s.id, s ? withHistory(s.seen) : withHistory(0));
      if (err && s && isLost(err) && !moved) { delete chat.sessions[acc.id]; err = await attempt(acc, undefined, withHistory(0)); }
      return err;
    };
    let err = await go(account);
    // hết lượt / chưa đăng nhập: thử tài khoản khác đang đăng nhập
    if (err && isUnavailable(err) && !moved && !abort.signal.aborted) {
      const why = [`${account.label}: ${err}`];
      for (const acc of this.accounts.list().filter(a => a.id !== account.id)) {
        if (abort.signal.aborted) break;
        if (!(await this.accounts.status(acc)).loggedIn) continue;
        msg.parts = [{ t: 'note', text: `${account.label} không dùng được lúc này, chuyển sang ${acc.label}.` }];
        msg.account = acc.label; this.push(msg);
        err = await go(acc);
        if (!err) break;
        why.push(`${acc.label}: ${err}`);
        if (moved || !isUnavailable(err)) break;
      }
      if (err) err = why.join('\n');
    }
    if (err) msg.error = err;
  }

  skillName(i) { try { return this.library.find(i.id).name; } catch { return ''; } }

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
    this.store(chat); this.push(msg, true);
    return {};
  }

  // ───── tạo bộ slide ─────
  async createDeck(title, style) {
    const dir = newDeckDir(this.host.decksDir, title, style);
    const run = this.run, old = run && { turn: run.turn, chat: run.chat };
    // đặt sẵn để cuộc chat đang chạy đi theo bộ mới
    if (run) { run.turn = new Turn(dir); run.chat = { key: dir, sessions: { ...run.chat.sessions }, messages: run.chat.messages.slice(-2) }; this.turns.set(run.msg.id, run.turn); }
    try { await this.host.open(dir); }
    catch (e) { if (run) { Object.assign(run, old); this.turns.set(run.msg.id, old.turn); } throw e; }
    if (run) { this.chat = run.chat; this.store(run.chat); }
    if (run) await this.tools.call('set_deck_info', { title });
    this.emit({ type: 'reset' });
    return dir;
  }
  async newDeckFrom({ text, accountId, files, style, skills: picked }) {
    await this.accounts.ensureReady();
    if (style) skills.get(style);
    for (const id of picked || []) this.library.active(id);
    if (this.run) throw new Error('Trợ lý đang làm việc ở bộ slide khác, chờ xong đã.');
    if (!String(text || '').trim() && !(files || []).length) throw new Error('Mô tả bài trình bày bạn muốn làm');
    const chosen = this.accounts.get(accountId) || this.accounts.list()[0];
    if (!(await this.accounts.status(chosen)).loggedIn) {
      let anyReady = false;
      for (const acc of this.accounts.list()) {
        if ((await this.accounts.status(acc)).loggedIn) { anyReady = true; break; }
      }
      if (!anyReady) throw Object.assign(new Error('Chưa kết nối tài khoản AI nào. Hãy dán Gemini API Key (miễn phí) hoặc chọn Claude/ChatGPT/Ollama.'), { code: 'NO_AI_ACCOUNT' });
    }
    const d = new Date(), p = n => String(n).padStart(2, '0');
    await this.createDeck(`Bo slide ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`, style || undefined);
    await this.send({ text: `${String(text || '').trim() || 'Làm bài trình bày từ file đính kèm.'}`, accountId, files, skills: picked }, style ? { style } : {});
    return {};
  }
  async createStyledTemplate({ title, style }) {
    const chosen = style && skills.list().some(s => s.id === style) ? style : skills.DEFAULT;
    const label = skills.get(chosen).label;
    const deckTitle = String(title || '').trim() || `Mẫu ${label}`;
    const dir = newDeckDir(this.host.decksDir, deckTitle, chosen);
    const cfg = path.join(dir, 'assets', 'config.js');
    if (fs.existsSync(cfg)) {
      fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/(title:\s*)"[^"]*"/, `$1${JSON.stringify(deckTitle)}`), 'utf8');
    }
    await this.host.open(dir);
    return { dir, title: deckTitle, style: chosen };
  }
  buildWebPrompt({ text, style, skills: picked, files }) {
    const skillGuides = [...new Set(Array.isArray(picked) ? picked : [])].slice(0, 6).map(id => {
      const s = this.library.active(id);
      return { id: s.id, name: s.name, guide: this.library.guide(id) };
    });
    const attachments = (files || []).map(f => {
      const a = this.attach.get(f.id);
      return a.kind === 'image' ? { name: a.name, text: '(Ảnh đính kèm)' } : { name: a.name, text: a.text() };
    });
    return { prompt: buildWebPrompt({ text, style, skillGuides, attachments }) };
  }
  previewWebDeck({ raw }) {
    const { spec, format, slideCount, layoutsUsed } = parseWebResponse(raw);
    return { title: spec.title || 'Bài trình bày mới', slideCount, format, style: spec.style || '', layoutsUsed };
  }
  async importWebDeck({ raw, style }) {
    const { spec, format } = parseWebResponse(raw);
    const res = renderDeckToDir({ spec, parentDir: this.host.decksDir, style });
    await this.host.open(res.dir);
    return { ...res, format };
  }
  async planOutline({ text, accountId, files, style, skills: picked }) {
    await this.accounts.ensureReady();
    text = String(text || '').trim();
    if (!text && !(files && files.length)) throw new Error('Mô tả bài trình bày bạn muốn làm');
    let account = this.accounts.get(accountId) || this.accounts.list()[0];
    if (!(await this.accounts.status(account)).loggedIn) {
      let found = null;
      for (const acc of this.accounts.list()) {
        if ((await this.accounts.status(acc)).loggedIn) { found = acc; break; }
      }
      if (!found) throw Object.assign(new Error('Chưa kết nối tài khoản AI nào. Hãy dán Gemini API Key (miễn phí) hoặc chọn Claude/ChatGPT/Ollama.'), { code: 'NO_AI_ACCOUNT' });
      account = found;
    }
    const skillGuides = [...new Set(Array.isArray(picked) ? picked : [])].slice(0, 6).map(id => {
      const s = this.library.active(id);
      return { id: s.id, name: s.name, guide: this.library.guide(id) };
    });
    const attachments = (files || []).map(f => {
      const a = this.attach.get(f.id);
      return a.kind === 'image' ? { name: a.name, text: '(Ảnh đính kèm)' } : { name: a.name, text: a.text() };
    });
    const message = buildOutlinePrompt({ text, style, skillGuides, attachments });
    const cwd = path.join(this.host.dataDir, 'sandbox');
    fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const srv = usesNativeApi(account) ? null : await this.mcp();
    const ac = new AbortController();
    let rawOut = '';
    const err = await runAgent({
      account,
      env: this.accounts.env(account),
      cwd,
      message,
      system: 'Bạn là trợ lý lập dàn ý slide cho OpenDeck. Chỉ trả về JSON dàn ý theo đúng yêu cầu, không gọi công cụ.',
      mcpUrl: srv && srv.url,
      token: srv && srv.token,
      tools: { list: [], call: async () => [] },
      signal: ac.signal,
      onEvent: ev => { if (ev.type === 'text' && ev.text) rawOut += ev.text; },
    });
    if (err) throw new Error(err);
    const outline = parseOutlineResponse(rawOut, text.slice(0, 60) || 'Bài trình bày mới');
    return { outline, accountLabel: account.label };
  }
  async buildOutlineFast({ outline, style }) {
    const spec = outlineToDeckSpec(outline);
    const res = renderDeckToDir({ spec, parentDir: this.host.decksDir, style: style || spec.style });
    await this.host.open(res.dir);
    return res;
  }
  async buildOutlineAi({ outline, style, skills: picked, files, accountId }) {
    const chosenStyle = style || (outline && outline.recommendedStyle) || '';
    const text = outlineToAiPrompt(outline, chosenStyle);
    return this.newDeckFrom({ text, accountId, files, style: chosenStyle, skills: picked });
  }
  async auditDeck() {
    const deck = this.host.deck();
    if (!deck) throw new Error('Chưa mở bộ slide');
    const bySlide = deck.slides.map((s, i) => ({ slide: i + 1, title: s.title, messages: [] }));
    deck.slides.forEach((s, i) => {
      const html = fs.readFileSync(this.host.editor.abs(s.file), 'utf8');
      try {
        const w = checkSlide(html, html, { root: deck.root, rel: s.file });
        if (w.length) bySlide[i].messages.push(...w);
      } catch (e) {
        bySlide[i].messages.push(e.message);
      }
      if (scan(html).active.some(a => a.startsWith('tài nguyên ngoài'))) {
        bySlide[i].messages.push('dùng tài nguyên Internet, mất mạng sẽ hỏng');
      }
      if (!s.notes) bySlide[i].messages.push('chưa có ghi chú người nói');
    });
    if (this.host.measure) {
      try {
        const measured = await this.host.measure(deck.slides.map(s => s.file));
        measured.forEach((list, i) => {
          if (Array.isArray(list) && list.length && bySlide[i]) bySlide[i].messages.push(...list);
        });
      } catch {}
    }
    return { total: deck.slides.length, issues: bySlide.filter(x => x.messages.length) };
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
    case 'set_style': return 'Đổi phong cách cả bộ';
    case 'create_deck': return `Tạo bộ slide ${i.title ? `“${i.title}”` : 'mới'}`;
    case 'view_slides': return `Xem lại slide ${nums(i.slides) ?? ''}`;
    case 'check_deck': return 'Kiểm lỗi cả bộ';
    case 'read_attachment': return 'Đọc tài liệu đính kèm';
    case 'view_attachment': return 'Xem ảnh đính kèm';
    case 'use_skill': return 'Đọc kỹ năng';
    case 'read_skill_file': return 'Đọc tài liệu của kỹ năng';
    case 'use_image': return 'Đưa ảnh vào bộ slide';
    case 'generate_image': return 'Vẽ hình minh hoạ AI';
    case 'save_polls': return 'Chuẩn bị bình chọn (Live Poll)';
    case 'save_qa_prep': return 'Chuẩn bị hỏi đáp Q&A';
    case 'WebSearch': return `Tìm trên web${i.query ? `: ${String(i.query).slice(0, 60)}` : ''}`;
    case 'WebFetch': return 'Đọc trang web';
    default: return name;
  }
}
module.exports = { AiService };
