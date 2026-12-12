// Hỏi AI một câu, lấy chữ trả lời (không cho công cụ nào). Tài khoản hết lượt thì thử tài khoản khác đang đăng nhập.
'use strict';
const fs = require('fs');
const path = require('path');
const { runAgent, isUnavailable } = require('./run');
const { startMcp } = require('./mcp');

let mcp;
async function ask(ai, message, system, accountId) {
  const srv = await (mcp = mcp || startMcp({ tools: [], call: () => { throw new Error('Không có công cụ'); } }));
  const cwd = path.join(ai.host.dataDir, 'sandbox'); fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const all = ai.accounts.list(), first = all.find(a => a.id === accountId);
  let why = 'Chưa đăng nhập Claude, ChatGPT hoặc Gemini';
  for (const acc of [...(first ? [first] : []), ...all.filter(a => a !== first)]) {
    if (!(await ai.accounts.status(acc)).loggedIn) continue;
    let out = '';
    const err = await runAgent({ account: acc, env: ai.accounts.env(acc), cwd, message, system, mcpUrl: srv.url, token: srv.token, signal: AbortSignal.timeout(240e3), onEvent: ev => { if (ev.type === 'text') out += ev.text; } });
    if (!err && out.trim()) return out;
    why = err || 'AI không trả lời'; if (err && !isUnavailable(err)) break;
  }
  throw new Error(why);
}

/** Hỏi thử một câu rất ngắn để chắc tài khoản trả lời được thật (không chỉ "đã đăng nhập"). */
async function ping(ai, accountId) {
  const acc = ai.accounts.list().find(a => a.id === accountId);
  if (!acc) throw new Error('Không có tài khoản này');
  const st = await ai.accounts.status(acc);
  if (!st.loggedIn) throw new Error(st.missing ? st.detail : 'Chưa đăng nhập');
  const srv = await (mcp = mcp || startMcp({ tools: [], call: () => { throw new Error('Không có công cụ'); } }));
  const cwd = path.join(ai.host.dataDir, 'sandbox'); fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const t = Date.now(); let out = '';
  const err = await runAgent({ account: acc, env: ai.accounts.env(acc), cwd, message: 'Kiểm tra kết nối. Chỉ trả lời đúng một chữ: OK', system: 'Trả lời thật ngắn.', mcpUrl: srv.url, token: srv.token, signal: AbortSignal.timeout(90e3), onEvent: ev => { if (ev.type === 'text') out += ev.text; } });
  if (err) throw new Error(friendly(err));
  if (!out.trim()) throw new Error('AI không trả lời. Thử lại sau ít phút.');
  return { ms: Date.now() - t };
}
function friendly(m) {
  if (/hit your .*limit|usage limit|out of (usage )?credits|rate limit|quota|\b429\b|hết lượt|session limit|weekly limit/i.test(m)) return 'Tài khoản này đã hết lượt dùng. Đợi lượt mới hoặc dùng tài khoản khác.';
  if (/not logged in|please run .*login|authenticat|unauthorized|\b401\b|chưa đăng nhập|expired|hết hạn/i.test(m)) return 'Phiên đăng nhập đã hết hạn. Đăng xuất rồi kết nối lại.';
  if (/invalid api key|api key not valid|khoá api|\b403\b/i.test(m)) return 'Khoá API không còn dùng được. Dán khoá mới.';
  if (/model/i.test(m) && /not found|not exist|invalid|unknown|không có/i.test(m)) return 'Tên mô hình không đúng. Mở “Nâng cao”, để trống ô Mô hình rồi Lưu.';
  if (/aborted|timeout|timed out/i.test(m)) return 'AI trả lời quá lâu. Kiểm tra mạng rồi thử lại.';
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|network|fetch failed|không nối được/i.test(m)) return 'Không nối được tới máy chủ AI. Kiểm tra mạng rồi thử lại.';
  return String(m).trim().slice(0, 400);
}
module.exports = { ask, ping, friendly };
