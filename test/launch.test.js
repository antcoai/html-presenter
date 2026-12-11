'use strict';
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { launch } = require('../src/ai/accounts');

test('chạy thẳng khi không phải .cmd', () => assert.deepEqual(launch('/usr/bin/claude', ['-p'], { A: 1 }), ['/usr/bin/claude', ['-p'], { A: 1 }]));
test('.cmd của npm: gọi đúng file js, không nhầm sang node.exe', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cmd-')), f = path.join(d, 'codex.cmd');
  fs.writeFileSync(f, '@ECHO off\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n');
  const [cmd, args, env] = launch(f, ['exec'], {});
  assert.equal(cmd, process.execPath); assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
  assert.deepEqual(args, [path.join(d, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'), 'exec']);
  fs.writeFileSync(f, '@ECHO off\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n');
  assert.deepEqual(launch(f, ['-p'], {})[0], path.join(d, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'));
  fs.rmSync(d, { recursive: true });
});
