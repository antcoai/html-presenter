// Chạy một lượt của trợ lý AI: tự định tuyến giữa Native REST API (Gemini, OpenAI-compatible/Ollama, Anthropic)
// và CLI + MCP (Claude CLI, Codex CLI, Gemini CLI). Sự kiện phát ra: session | text | text-end | tool-start | tool-end | error.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createInterface } = require('readline');
const { findBin, launch, PROVIDERS } = require('./accounts');
const { runApiAgent } = require('./api-runner');

const CODEX_OFF = ['shell_tool', 'unified_exec', 'unified_exec_tty', 'apps', 'plugins', 'remote_plugin', 'computer_use', 'browser_use',
  'browser_use_external', 'browser_use_full_cdp_access', 'in_app_browser', 'in_app_local_automation', 'image_generation', 'multi_agent',
  'goals', 'hooks', 'skill_search', 'skill_mcp_dependency_install', 'tool_suggest', 'sleep_tool', 'view_image', 'workspace_dependencies'];

function claudeArgs({ account, mcpUrl, system, sessionId }) {
  const mcp = { mcpServers: { slide: { type: 'http', url: mcpUrl, headers: { Authorization: 'Bearer ${HP_MCP_TOKEN}' } } } };
  const a = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--tools', 'WebSearch,WebFetch', '--allowedTools', 'mcp__slide,WebSearch,WebFetch', '--permission-mode', 'dontAsk',
    '--setting-sources', '', '--strict-mcp-config', '--mcp-config', JSON.stringify(mcp),
    '--append-system-prompt', system];
  if (account.model) a.push('--model', account.model);
  if (sessionId) a.push('--resume', sessionId);
  return a;
}
function codexArgs({ account, mcpUrl, system, sessionId }) {
  const q = JSON.stringify;
  const c = ['--json', '--skip-git-repo-check', '--ignore-user-config', ...CODEX_OFF.flatMap(f => ['--disable', f]),
    '-c', 'sandbox_mode="read-only"', '-c', 'web_search="live"', '-c', `developer_instructions=${q(system)}`,
    '-c', `mcp_servers.slide.url=${q(mcpUrl)}`, '-c', 'mcp_servers.slide.bearer_token_env_var="HP_MCP_TOKEN"',
    '-c', 'mcp_servers.slide.default_tools_approval_mode="approve"', '-c', 'mcp_servers.slide.tool_timeout_sec=180'];
  if (account.model) c.push('-m', account.model);
  return sessionId ? ['exec', 'resume', ...c, sessionId, '-'] : ['exec', ...c, '-'];
}
function geminiArgs({ account, sessionId }) {
  const a = ['--output-format', 'stream-json', '--approval-mode', 'yolo', '--allowed-mcp-server-names', 'slide'];
  if (account.model) a.push('--model', account.model);
  if (sessionId) a.push('--resume', sessionId);
  return a;
}

const textOf = content => (Array.isArray(content) ? content : [content]).map(p => (typeof p === 'string' ? p : p && p.type === 'text' ? p.text : p && p.type === 'image' ? '[ảnh]' : '')).join('\n').slice(0, 400);

function fromClaude(names) {
  let streamed = false;
  return m => {
    const out = [];
    if (m.type === 'system' && m.subtype === 'init') out.push({ type: 'session', id: m.session_id });
    else if (m.type === 'stream_event') {
      const ev = m.event || {}, d = ev.delta;
      if (ev.type === 'content_block_delta' && d && d.type === 'text_delta') { streamed = true; out.push({ type: 'text', text: d.text }); }
    } else if (m.type === 'assistant' && m.message && Array.isArray(m.message.content)) {
      for (const b of m.message.content) {
        if (b.type === 'text') { if (!streamed) out.push({ type: 'text', text: b.text }); streamed = false; out.push({ type: 'text-end' }); }
        if (b.type === 'tool_use') { const name = b.name.replace(/^mcp__slide__/, ''); names.set(b.id, name); out.push({ type: 'tool-start', id: b.id, name, input: b.input }); }
      }
    } else if (m.type === 'user' && m.message && Array.isArray(m.message.content)) {
      for (const b of m.message.content) if (b.type === 'tool_result') out.push({ type: 'tool-end', id: b.tool_use_id, ok: !b.is_error, note: textOf(b.content) });
    } else if (m.type === 'result') {
      out.push({ type: 'end' });
      if (m.is_error) out.push({ type: 'error', message: m.result || (m.errors || []).join('; ') || 'Claude gặp lỗi' });
    }
    return out;
  };
}
function fromCodex() {
  return m => {
    const it = m.item || {}, out = [];
    if (m.type === 'thread.started') out.push({ type: 'session', id: m.thread_id });
    else if (m.type === 'item.started' && it.type === 'mcp_tool_call') out.push({ type: 'tool-start', id: it.id, name: it.tool, input: it.arguments });
    else if (m.type === 'item.completed') {
      if (it.type === 'agent_message' && it.text) out.push({ type: 'text', text: it.text }, { type: 'text-end' });
      else if (it.type === 'mcp_tool_call') {
        const bad = it.error || it.status !== 'completed' || (it.result && it.result.is_error);
        out.push({ type: 'tool-end', id: it.id, ok: !bad, note: (it.error && it.error.message) || textOf(it.result && it.result.content) });
      } else if (it.type === 'web_search') out.push({ type: 'tool-start', id: it.id, name: 'WebSearch', input: { query: it.query || '' } }, { type: 'tool-end', id: it.id, ok: true });
    } else if (m.type === 'turn.completed') out.push({ type: 'end' });
    else if (m.type === 'turn.failed') out.push({ type: 'end' }, { type: 'error', message: (m.error && m.error.message) || 'ChatGPT gặp lỗi' });
    return out;
  };
}
function fromGemini() {
  let textOpen = false;
  return m => {
    const out = [];
    if (m.type === 'init' && m.session_id) out.push({ type: 'session', id: m.session_id });
    else if (m.type === 'message' && m.role === 'assistant') {
      const t = typeof m.content === 'string' ? m.content : textOf(m.content);
      if (t) { out.push({ type: 'text', text: t }); textOpen = true; }
      if (!m.delta && textOpen) { out.push({ type: 'text-end' }); textOpen = false; }
    } else if (m.type === 'tool_use') {
      if (textOpen) { out.push({ type: 'text-end' }); textOpen = false; }
      const name = String(m.tool_name || '').replace(/^slide__/, '').replace(/^mcp__slide__/, '');
      out.push({ type: 'tool-start', id: m.tool_id, name, input: m.parameters || {} });
    } else if (m.type === 'tool_result') {
      const ok = m.status ? m.status === 'success' : !m.is_error;
      out.push({ type: 'tool-end', id: m.tool_id, ok, note: SHORT_NOTE(m.output || (m.error && m.error.message) || '') });
    } else if (m.type === 'error') {
      if (textOpen) { out.push({ type: 'text-end' }); textOpen = false; }
      out.push({ type: 'error', message: m.message || 'Gemini CLI gặp lỗi' });
    } else if (m.type === 'result') {
      if (textOpen) { out.push({ type: 'text-end' }); textOpen = false; }
      out.push({ type: 'end' });
      if (m.status === 'error') out.push({ type: 'error', message: (m.error && m.error.message) || 'Gemini CLI gặp lỗi' });
    }
    return out;
  };
}
const SHORT_NOTE = v => String(v || '').slice(0, 400);

function usesNativeApi(account) {
  const P = PROVIDERS[account.provider];
  if (!P) return false;
  if (P.mode === 'api') return true;
  return (account.provider === 'claude' || account.provider === 'codex') && !!account.apiKey && !findBin(P.bin);
}

/** → Promise<null | chuỗi lỗi> */
function runAgent({ account, env, cwd, message, system, sessionId, mcpUrl, token, tools, signal, onEvent }) {
  if (usesNativeApi(account)) {
    return runApiAgent({ account, message, system, tools, signal, onEvent });
  }

  const P = PROVIDERS[account.provider], bin = findBin(P.bin);
  if (!bin) return Promise.resolve(`Máy này chưa cài ${P.label}. Mở ⚙ Tài khoản AI để dùng API Key hoặc xem cách cài.`);

  const o = { account, mcpUrl, system, sessionId };
  let args;
  let stdinText = message;
  if (account.provider === 'claude') args = claudeArgs(o);
  else if (account.provider === 'codex') args = codexArgs(o);
  else {
    // Gemini CLI đọc cấu hình MCP từ .gemini/settings.json trong cwd sandbox (không đụng tới ~/.gemini của người dùng).
    const gDir = path.join(cwd, '.gemini');
    fs.mkdirSync(gDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(gDir, 'settings.json'), JSON.stringify({
      mcpServers: { slide: { httpUrl: mcpUrl, headers: { Authorization: 'Bearer ' + token } } },
    }, null, 2), { mode: 0o600 });
    args = geminiArgs(o);
    stdinText = sessionId ? message : `<system_instructions>\n${system}\n</system_instructions>\n\n${message}`;
  }

  return new Promise(resolve => {
    let cmd, argv, envv;
    try { [cmd, argv, envv] = launch(bin, args, { ...env, HP_MCP_TOKEN: token, MCP_TOOL_TIMEOUT: '180000' }); } catch (e) { return resolve(e.message); }
    const child = spawn(cmd, argv, { cwd, env: envv, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const kill = () => { child.kill('SIGTERM'); const t = setTimeout(() => child.kill('SIGKILL'), 4000); t.unref && t.unref(); };
    if (signal.aborted) kill(); else signal.addEventListener('abort', kill, { once: true });
    child.stdin.on('error', () => {});
    child.stdin.end(stdinText);
    let err = '', plain = '', failure = null, ended = false;
    child.stderr.on('data', d => { err = (err + d).slice(-4000); });
    const tr = account.provider === 'claude' ? fromClaude(new Map()) : account.provider === 'codex' ? fromCodex() : fromGemini();
    const rl = createInterface({ input: child.stdout });
    rl.on('line', line => {
      let m; try { m = JSON.parse(line); } catch { if (line.trim()) plain = line.trim(); return; }
      for (const ev of tr(m)) {
        if (ev.type === 'error') failure = ev.message; else if (ev.type === 'end') ended = true; else onEvent(ev);
      }
    });
    let done = false;
    const finish = v => { if (done) return; done = true; signal.removeEventListener('abort', kill); resolve(signal.aborted ? null : v); };
    child.on('error', e => finish(`Không chạy được ${P.label}: ${e.message}`));
    child.on('close', code => finish(failure || (ended ? null : err.trim().split('\n').slice(-3).join('\n') || plain || `${P.label} dừng bất thường (mã ${code})`)));
  });
}

const isLost = m => /no rollout found|resume failed|no conversation found|session .* not found/i.test(m);
const isUnavailable = m => /hit your .*limit|usage limit|out of (usage )?credits|rate limit|quota|insufficient_quota|resource_exhausted|\b429\b|\b401\b|\b403\b|not logged in|chưa cài|chưa nhập .*api key|api key không hợp lệ|không kết nối được|please run .*login|authenticat|unauthorized|invalid api key|session limit|weekly limit/i.test(m);

module.exports = { runAgent, usesNativeApi, isLost, isUnavailable, fromClaude, fromCodex, fromGemini };
