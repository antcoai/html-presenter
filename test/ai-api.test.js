'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { encryptSecret, decryptSecret, encryptSecretAsync, decryptSecretAsync } = require('../src/ai/secret');
const { Accounts, PRESETS } = require('../src/ai/accounts');
const { runApiAgent, sanitizeGeminiSchema } = require('../src/ai/api-runner');
const { fromGemini, usesNativeApi, isUnavailable } = require('../src/ai/run');

function startMock(handler) {
  return new Promise(resolve => {
    const srv = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try { json = bodyStr ? JSON.parse(bodyStr) : null; } catch {}
      handler(req, json, res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${srv.address().port}`,
      close: () => new Promise(r => srv.close(r)),
    }));
  });
}

test('secret.js: giữ nguyên chuỗi khi chạy ngoài Electron và bỏ qua khoảng trắng', async () => {
  assert.equal(encryptSecret('  sk-test-123  '), 'sk-test-123');
  assert.equal(decryptSecret('sk-test-123'), 'sk-test-123');
  assert.equal(decryptSecret(''), '');
  assert.equal(await encryptSecretAsync('  sk-async-456  '), 'sk-async-456');
  assert.equal(await decryptSecretAsync('sk-async-456'), 'sk-async-456');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-sec-'));
  const acc = new Accounts(dir);
  const id = await acc.addAsync('gemini-api', 'Gem Async', { apiKey: 'AIza-async' });
  await acc.updateAsync(id, { model: 'gemini-2.5-pro' });
  await acc.ensureReady();
  assert.equal(acc.get(id).apiKey, 'AIza-async');
  assert.equal(acc.get(id).model, 'gemini-2.5-pro');
  await acc.removeAsync(id);
  assert.equal(acc.get(id), undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Accounts: hỗ trợ Gemini, OpenAI-compat/Ollama, Anthropic, không lộ key và cho phép dùng key không cần CLI', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-acc-'));
  const acc = new Accounts(dir);
  const initial = acc.list();
  assert.ok(initial.some(a => a.id === 'gemini-api'));
  assert.ok(initial.some(a => a.id === 'gemini-cli'));

  // Thêm key Gemini cho tài khoản mặc định
  acc.update('gemini-api', { apiKey: 'AIza-secret-demo', model: 'gemini-2.5-flash' });
  const gemStatus = await acc.status(acc.get('gemini-api'));
  assert.equal(gemStatus.loggedIn, true);

  // Thêm Ollama (không cần key) & OpenRouter (cần key)
  const ollamaId = acc.add('openai-compat', 'Ollama Cục Bộ', { preset: 'ollama', baseUrl: PRESETS.ollama.baseUrl, model: 'qwen2.5:14b' });
  const orId = acc.add('openai-compat', 'OpenRouter', { preset: 'openrouter', baseUrl: PRESETS.openrouter.baseUrl });
  assert.equal((await acc.status(acc.get(ollamaId))).loggedIn, true);
  assert.equal((await acc.status(acc.get(orId))).loggedIn, false);

  // Claude có API Key nhưng máy không cài CLI vẫn sẵn sàng qua Native API
  const origBin = process.env.HP_CLAUDE_BIN;
  process.env.HP_CLAUDE_BIN = '';
  acc.update('claude', { apiKey: 'sk-ant-secret' });
  const clSt = await acc.status(acc.get('claude'));
  assert.equal(clSt.loggedIn, true);

  // describe() không bao giờ lộ apiKey thô
  const desc = await acc.describe();
  const rawDesc = JSON.stringify(desc);
  assert.ok(!rawDesc.includes('AIza-secret-demo'));
  assert.ok(!rawDesc.includes('sk-ant-secret'));
  assert.equal(desc.find(x => x.id === 'gemini-api').hasKey, true);

  acc.remove(ollamaId);
  assert.equal(acc.get(ollamaId), undefined);
  if (origBin === undefined) delete process.env.HP_CLAUDE_BIN; else process.env.HP_CLAUDE_BIN = origBin;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Accounts: testConnection & listModels cho Gemini, OpenAI-compat và Anthropic qua mock server', async () => {
  const srv = await startMock((req, _body, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/v1beta/models')) {
      return res.end(JSON.stringify({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] }] }));
    }
    if (req.url === '/v1/models' && req.headers['x-api-key'] === 'sk-ant') {
      return res.end(JSON.stringify({ data: [{ id: 'claude-sonnet-4-5' }] }));
    }
    if (req.url === '/v1/models') {
      return res.end(JSON.stringify({ data: [{ id: 'qwen2.5:14b' }, { id: 'llama3.1' }] }));
    }
    res.statusCode = 404; res.end('{}');
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-testconn-'));
  const acc = new Accounts(dir);
  const gId = acc.add('gemini-api', 'Gemini Mock', { baseUrl: srv.url, apiKey: 'AIza-ok' });
  const oId = acc.add('openai-compat', 'Ollama Mock', { preset: 'ollama', baseUrl: srv.url + '/v1', model: 'qwen2.5:14b' });
  const aId = acc.add('anthropic-api', 'Claude Mock', { baseUrl: srv.url, apiKey: 'sk-ant' });

  const gRes = await acc.testConnection(gId);
  assert.equal(gRes.ok, true);
  assert.deepEqual(gRes.models, ['gemini-2.5-flash']);

  const oRes = await acc.listModels(oId);
  assert.equal(oRes.ok, true);
  assert.deepEqual(oRes.models, ['qwen2.5:14b', 'llama3.1']);

  const aRes = await acc.testConnection(aId);
  assert.equal(aRes.ok, true);
  assert.deepEqual(aRes.models, ['claude-sonnet-4-5']);

  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('api-runner: sanitizeGeminiSchema & vòng lặp Gemini API (tool calling + thoughtSignature + ảnh)', async () => {
  const cleaned = sanitizeGeminiSchema({
    type: 'object',
    additionalProperties: false,
    properties: { a: { type: 'string' }, list: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { x: { type: 'integer' } } } } },
  });
  assert.equal(cleaned.additionalProperties, undefined);
  assert.equal(cleaned.properties.list.items.additionalProperties, undefined);

  const seenRequests = [];
  const srv = await startMock((req, body, res) => {
    seenRequests.push({ headers: req.headers, body });
    res.setHeader('content-type', 'application/json');
    if (seenRequests.length === 1) {
      return res.end(JSON.stringify({
        candidates: [{
          content: {
            role: 'model',
            parts: [{ functionCall: { name: 'view_slides', args: { slides: [1] } }, thoughtSignature: 'sig-xyz' }],
          },
        }],
      }));
    }
    res.end(JSON.stringify({
      candidates: [{ content: { role: 'model', parts: [{ text: 'Đã xem slide xong.' }] } }],
    }));
  });

  const events = [];
  const tools = {
    list: [{ name: 'view_slides', description: 'Xem slide', inputSchema: { type: 'object', additionalProperties: false, properties: { slides: { type: 'array', items: { type: 'integer' } } } } }],
    call: async (name, args) => {
      assert.equal(name, 'view_slides');
      assert.deepEqual(args, { slides: [1] });
      return [{ type: 'text', text: 'Slide 1:' }, { type: 'image', data: 'AQID', mimeType: 'image/jpeg' }];
    },
  };

  const err = await runApiAgent({
    account: { provider: 'gemini-api', label: 'Gemini', baseUrl: srv.url, apiKey: 'key-123', model: 'gemini-2.5-flash' },
    message: 'Xem slide 1',
    system: 'Sys prompt',
    tools,
    signal: new AbortController().signal,
    onEvent: ev => events.push(ev),
  });

  assert.equal(err, null);
  assert.equal(seenRequests.length, 2);
  assert.equal(seenRequests[0].headers['x-goog-api-key'], 'key-123');
  // Vòng 2 phải giữ nguyên thoughtSignature trong model turn và đính kèm inlineData ảnh trong user turn
  assert.equal(seenRequests[1].body.contents[1].parts[0].thoughtSignature, 'sig-xyz');
  assert.equal(seenRequests[1].body.contents[2].parts[1].inlineData.data, 'AQID');
  assert.ok(events.some(e => e.type === 'tool-end' && e.ok));
  assert.ok(events.some(e => e.type === 'text' && e.text === 'Đã xem slide xong.'));
  await srv.close();
});

test('api-runner: OpenAI-compatible (Ollama không cần key + tự fallback khi không hỗ trợ ảnh) & Anthropic Direct', async () => {
  let oaiStep = 0;
  const oaiHeaders = [];
  const srv = await startMock((req, body, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/chat/completions') {
      oaiHeaders.push(req.headers);
      oaiStep++;
      if (oaiStep === 1) {
        return res.end(JSON.stringify({
          choices: [{ message: { role: 'assistant', tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'view_slides', arguments: '{"slides":[1]}' } }] } }],
        }));
      }
      if (oaiStep === 2 && body.messages.some(m => Array.isArray(m.content))) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: { message: 'image_url not supported' } }));
      }
      return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Hoàn tất Ollama' } }] }));
    }
    if (req.url === '/v1/messages') {
      if (body.messages.length === 1) {
        return res.end(JSON.stringify({
          content: [{ type: 'tool_use', id: 'tu1', name: 'get_deck', input: {} }],
        }));
      }
      return res.end(JSON.stringify({
        content: [{ type: 'text', text: 'Hoàn tất Anthropic' }],
      }));
    }
    res.statusCode = 404; res.end('{}');
  });

  const tools = {
    list: [
      { name: 'view_slides', description: 'Xem', inputSchema: { type: 'object', properties: {} } },
      { name: 'get_deck', description: 'Đọc', inputSchema: { type: 'object', properties: {} } },
    ],
    call: async name => (name === 'view_slides' ? [{ type: 'text', text: 'S1' }, { type: 'image', data: 'AA==', mimeType: 'image/png' }] : [{ type: 'text', text: 'deck' }]),
  };

  const ev1 = [];
  const err1 = await runApiAgent({
    account: { provider: 'openai-compat', preset: 'ollama', label: 'Ollama', baseUrl: srv.url + '/v1', model: 'qwen2.5:14b' },
    message: 'Kiểm tra',
    system: 'Sys',
    tools,
    signal: new AbortController().signal,
    onEvent: e => ev1.push(e),
  });
  assert.equal(err1, null);
  assert.equal(oaiHeaders[0].authorization, undefined);
  assert.ok(ev1.some(e => e.type === 'text' && e.text === 'Hoàn tất Ollama'));

  const ev2 = [];
  const err2 = await runApiAgent({
    account: { provider: 'anthropic-api', label: 'Claude', baseUrl: srv.url, apiKey: 'sk-ant-ok', model: 'claude-sonnet-4-5' },
    message: 'Đọc deck',
    system: 'Sys',
    tools,
    signal: new AbortController().signal,
    onEvent: e => ev2.push(e),
  });
  assert.equal(err2, null);
  assert.ok(ev2.some(e => e.type === 'text' && e.text === 'Hoàn tất Anthropic'));

  await srv.close();
});

test('run.js: phân tích sự kiện Gemini CLI (fromGemini), usesNativeApi và isUnavailable', () => {
  const g = fromGemini();
  assert.deepEqual(g({ type: 'init', session_id: 'g-1' }), [{ type: 'session', id: 'g-1' }]);
  assert.deepEqual(g({ type: 'message', role: 'assistant', content: 'Xin ', delta: true }), [{ type: 'text', text: 'Xin ' }]);
  assert.deepEqual(g({ type: 'tool_use', tool_id: 't1', tool_name: 'slide__get_deck', parameters: {} }), [{ type: 'text-end' }, { type: 'tool-start', id: 't1', name: 'get_deck', input: {} }]);
  assert.deepEqual(g({ type: 'tool_result', tool_id: 't1', status: 'success', output: 'ok' }), [{ type: 'tool-end', id: 't1', ok: true, note: 'ok' }]);
  assert.equal(g({ type: 'result', status: 'error', error: { message: 'quota' } })[1].message, 'quota');

  assert.equal(usesNativeApi({ provider: 'gemini-api' }), true);
  assert.equal(usesNativeApi({ provider: 'openai-compat' }), true);
  assert.equal(usesNativeApi({ provider: 'gemini-cli' }), false);
  assert.equal(isUnavailable('Gemini: Đã vượt hạn mức (429)'), true);
  assert.equal(isUnavailable('Chưa nhập Gemini API Key'), true);
});
