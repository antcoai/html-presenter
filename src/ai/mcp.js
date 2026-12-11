// Máy chủ MCP (HTTP, chỉ 127.0.0.1) để Claude/Codex CLI gọi công cụ của app. Mỗi lần mở app một mã bí mật mới.
'use strict';
const http = require('http');
const crypto = require('crypto');

function startMcp({ tools, call }) {
  const token = crypto.randomBytes(24).toString('hex');
  const want = Buffer.from('Bearer ' + token);
  const server = http.createServer((req, res) => {
    const reply = (code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(v === undefined ? '' : JSON.stringify(v)); };
    const got = Buffer.from(String(req.headers.authorization || ''));
    if (req.headers.origin || got.length !== want.length || !crypto.timingSafeEqual(got, want)) return reply(401, { error: 'unauthorized' });
    if (req.method !== 'POST') return reply(405, { error: 'POST only' });
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > 8e6) req.destroy(); else chunks.push(c); });
    req.on('end', async () => {
      let m; try { m = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reply(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }); }
      const ok = result => reply(200, { jsonrpc: '2.0', id: m.id, result });
      if (m.id === undefined) return reply(202);
      switch (m.method) {
        case 'initialize': return ok({ protocolVersion: (m.params && m.params.protocolVersion) || '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'slide', version: '1.0.0' } });
        case 'ping': return ok({});
        case 'tools/list': return ok({ tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
        case 'tools/call':
          try { return ok({ content: await call(m.params.name, m.params.arguments || {}) }); }
          catch (e) { return ok({ content: [{ type: 'text', text: 'Lỗi: ' + e.message }], isError: true }); }
        default: return reply(200, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'method not found' } });
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.unref(); resolve({ url: `http://127.0.0.1:${server.address().port}/mcp`, token, close: () => server.close() }); });
  });
}
module.exports = { startMcp };
