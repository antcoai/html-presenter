// Tải ffmpeg để kèm vào bản cài (chạy trước electron-builder): node scripts/fetch-ffmpeg.js mac-arm64 mac-x64 linux-x64
// Nguồn: github.com/eugeneware/ffmpeg-static (bản dựng GPL).
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const REL = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/';
const NAME = { 'mac-arm64': 'darwin-arm64', 'mac-x64': 'darwin-x64', 'linux-x64': 'linux-x64', 'win-x64': 'win32-x64' };
(async () => {
  for (const t of process.argv.slice(2)) {
    if (!NAME[t]) throw new Error('Không rõ nền tảng ' + t);
    const dir = path.join(__dirname, '..', 'vendor', 'ffmpeg', t), out = path.join(dir, t.startsWith('win') ? 'ffmpeg.exe' : 'ffmpeg');
    if (fs.existsSync(out)) continue;
    const r = await fetch(`${REL}ffmpeg-${NAME[t]}.gz`);
    if (!r.ok) throw new Error(`Không tải được ffmpeg ${t}: ${r.status}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(out + '.tmp', zlib.gunzipSync(Buffer.from(await r.arrayBuffer())), { mode: 0o755 });
    fs.renameSync(out + '.tmp', out);
    console.log('Đã tải', out);
  }
})().catch(e => { console.error(e.message); process.exit(1); });
