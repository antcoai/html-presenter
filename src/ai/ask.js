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
module.exports = { ask };
