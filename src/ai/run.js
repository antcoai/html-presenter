// Chạy một lượt của Claude CLI / Codex CLI (giống cách OpenCut làm) hoặc Gemini API. Mỗi lượt độc lập: ngữ cảnh do app
// giữ và gửi kèm (history.js), CLI không lưu phiên. AI chỉ có bộ công cụ của app,
// không có shell, không đọc/ghi file máy. Sự kiện phát ra (think = suy luận, chỉ để hiện): session | text | think | tool-start | tool-end | error.
'use strict';
const { spawn } = require('child_process');
const { createInterface } = require('readline');
const { findBin, launch, PROVIDERS } = require('./accounts');
const { runGemini } = require('./gemini');

const CODEX_OFF = ['shell_tool', 'unified_exec', 'unified_exec_tty', 'apps', 'plugins', 'remote_plugin', 'computer_use', 'browser_use',
  'browser_use_external', 'browser_use_full_cdp_access', 'in_app_browser', 'in_app_local_automation', 'image_generation', 'multi_agent',
  'goals', 'hooks', 'skill_search', 'skill_mcp_dependency_install', 'tool_suggest', 'sleep_tool', 'view_image', 'workspace_dependencies'];

function claudeArgs({ account, mcpUrl, system }) {
  const mcp = { mcpServers: { slide: { type: 'http', url: mcpUrl, headers: { Authorization: 'Bearer ${HP_MCP_TOKEN}' } } } };
  const a = ['-p', '--no-session-persistence', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--tools', 'WebSearch,WebFetch', '--allowedTools', 'mcp__slide,WebSearch,WebFetch', '--permission-mode', 'dontAsk',
    '--setting-sources', '', '--strict-mcp-config', '--mcp-config', JSON.stringify(mcp),
    '--append-system-prompt', system];
  if (account.model) a.push('--model', account.model);
  return a;
}
function codexArgs({ account, mcpUrl, system }) {
  const q = JSON.stringify;
  const c = ['--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', ...CODEX_OFF.flatMap(f => ['--disable', f]),
    '-c', 'sandbox_mode="read-only"', '-c', 'web_search="live"', '-c', `developer_instructions=${q(system)}`,
    '-c', `mcp_servers.slide.url=${q(mcpUrl)}`, '-c', 'mcp_servers.slide.bearer_token_env_var="HP_MCP_TOKEN"',
    '-c', 'mcp_servers.slide.default_tools_approval_mode="approve"', '-c', 'mcp_servers.slide.tool_timeout_sec=180'];
  if (account.model) c.push('-m', account.model);
  return ['exec', ...c, '-'];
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
        if (b.type === 'thinking' && b.thinking) out.push({ type: 'think', text: b.thinking });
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
      else if (it.type === 'reasoning') { const t = it.text || (Array.isArray(it.summary) ? it.summary.map(x => (x && x.text) || x).join('\n') : ''); if (t) out.push({ type: 'think', text: t }); }
      else if (it.type === 'mcp_tool_call') {
        const bad = it.error || it.status !== 'completed' || (it.result && it.result.is_error);
        out.push({ type: 'tool-end', id: it.id, ok: !bad, note: (it.error && it.error.message) || textOf(it.result && it.result.content) });
      } else if (it.type === 'web_search') out.push({ type: 'tool-start', id: it.id, name: 'WebSearch', input: { query: it.query || '' } }, { type: 'tool-end', id: it.id, ok: true });
    } else if (m.type === 'turn.completed') out.push({ type: 'end' });
    else if (m.type === 'turn.failed') out.push({ type: 'end' }, { type: 'error', message: (m.error && m.error.message) || 'ChatGPT gặp lỗi' });
    return out;
  };
}

/** → Promise<null | chuỗi lỗi> */
function runAgent({ account, env, cwd, message, system, mcpUrl, token, tools, callTool, signal, onEvent }) {
  if (account.provider === 'gemini') return runGemini({ account, message, system, tools, callTool, signal, onEvent });
  const P = PROVIDERS[account.provider], bin = findBin(P.bin);
  if (!bin) return Promise.resolve(`Máy này chưa cài ${P.label} CLI. Mở ⚙ để xem cách cài.`);
  const o = { account, mcpUrl, system };
  const args = account.provider === 'claude' ? claudeArgs(o) : codexArgs(o);
  return new Promise(resolve => {
    let cmd, argv, envv;
    try { [cmd, argv, envv] = launch(bin, args, { ...env, HP_MCP_TOKEN: token, MCP_TOOL_TIMEOUT: '180000' }); } catch (e) { return resolve(e.message); }
    const child = spawn(cmd, argv, { cwd, env: envv, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const kill = () => { child.kill('SIGTERM'); const t = setTimeout(() => child.kill('SIGKILL'), 4000); t.unref && t.unref(); };
    if (signal.aborted) kill(); else signal.addEventListener('abort', kill, { once: true });
    child.stdin.on('error', () => {});
    child.stdin.end(message);
    let err = '', plain = '', failure = null, ended = false;
    child.stderr.on('data', d => { err = (err + d).slice(-4000); });
    const tr = account.provider === 'claude' ? fromClaude(new Map()) : fromCodex();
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

const isUnavailable = m => /hit your .*limit|usage limit|out of (usage )?credits|rate limit|quota|\b429\b|not logged in|chưa cài|please run .*login|authenticat|unauthorized|\b401\b|invalid api key|khoá api|chưa đăng nhập|hết lượt|session limit|weekly limit/i.test(m);

module.exports = { runAgent, isUnavailable, fromClaude, fromCodex };
