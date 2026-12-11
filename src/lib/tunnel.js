// Quản lý Cloudflare Quick Tunnel (cloudflared) và URL public tùy chỉnh để chia sẻ ra Internet.
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawn, execFileSync } = require('child_process');

const BIN_NAME = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';

function downloadUrlForPlatform() {
  const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
  if (process.platform === 'win32') return `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-${arch}.exe`;
  if (process.platform === 'linux') return `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}`;
  return null;
}

class TunnelManager {
  constructor({ userDataDir, onStatus }) {
    this.binDir = path.join(userDataDir, 'bin');
    this.localBin = path.join(this.binDir, BIN_NAME);
    this.onStatus = onStatus;
    this.proc = null;
    this.state = {
      running: false,
      starting: false,
      downloading: false,
      downloadPct: 0,
      mode: null, // 'cloudflared' | 'custom' | null
      url: '',
      customUrl: '',
      error: '',
      installed: false,
    };
    this.refreshInstalled();
  }

  findBinary() {
    if (fs.existsSync(this.localBin)) return this.localBin;
    try {
      const cmd = process.platform === 'win32' ? 'where' : 'which';
      const out = execFileSync(cmd, [BIN_NAME], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      const first = out.split(/\r?\n/)[0];
      if (first && fs.existsSync(first)) return first;
    } catch {}
    return null;
  }

  refreshInstalled() {
    const bin = this.findBinary();
    this.state.installed = !!bin;
    return bin;
  }

  status() {
    this.refreshInstalled();
    return { ...this.state };
  }

  emit() {
    this.onStatus?.(this.status());
  }

  download() {
    if (this.state.downloading) return Promise.resolve(this.status());
    const existing = this.findBinary();
    if (existing) return Promise.resolve(this.status());

    const dlUrl = downloadUrlForPlatform();
    if (!dlUrl) {
      this.state.error = process.platform === 'darwin'
        ? 'Trên macOS hãy cài nhanh bằng Terminal: brew install cloudflared (hoặc dán URL ngrok/Tailscale bên dưới).'
        : 'Nền tảng chưa hỗ trợ tải tự động cloudflared.';
      this.emit();
      return Promise.resolve(this.status());
    }

    fs.mkdirSync(this.binDir, { recursive: true });
    const tmp = this.localBin + '.tmp';
    this.state.downloading = true;
    this.state.downloadPct = 0;
    this.state.error = '';
    this.emit();

    return new Promise(resolve => {
      const fetch = (url, redirects = 0) => {
        if (redirects > 6) return fail('Quá nhiều chuyển hướng khi tải cloudflared.');
        https.get(url, { headers: { 'user-agent': 'HTML-Presenter' } }, res => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            return fetch(res.headers.location, redirects + 1);
          }
          if (res.statusCode !== 200) {
            res.resume();
            return fail(`HTTP ${res.statusCode} khi tải cloudflared.`);
          }
          const total = Number(res.headers['content-length']) || 0;
          let got = 0;
          let lastPct = -1;
          const out = fs.createWriteStream(tmp);
          res.on('data', chunk => {
            got += chunk.length;
            if (total > 0) {
              const pct = Math.min(99, Math.round((got / total) * 100));
              if (pct !== lastPct && pct % 5 === 0) {
                lastPct = pct;
                this.state.downloadPct = pct;
                this.emit();
              }
            }
          });
          res.pipe(out);
          out.on('finish', () => {
            out.close(() => {
              try {
                fs.renameSync(tmp, this.localBin);
                if (process.platform !== 'win32') fs.chmodSync(this.localBin, 0o755);
                this.state.downloading = false;
                this.state.downloadPct = 100;
                this.state.installed = true;
                this.emit();
                resolve(this.status());
              } catch (e) {
                fail(e.message);
              }
            });
          });
          out.on('error', e => fail(e.message));
        }).on('error', e => fail(e.message));
      };

      const fail = msg => {
        try { fs.rmSync(tmp, { force: true }); } catch {}
        this.state.downloading = false;
        this.state.error = msg;
        this.emit();
        resolve(this.status());
      };

      fetch(dlUrl);
    });
  }

  start(localPort) {
    if (!localPort) {
      this.state.error = 'Cần bật máy chủ điều khiển trước khi chia sẻ Internet.';
      this.emit();
      return Promise.resolve(this.status());
    }
    if (this.proc) return Promise.resolve(this.status());
    const bin = this.findBinary();
    if (!bin) {
      this.state.error = 'Chưa có cloudflared trên máy.';
      this.emit();
      return Promise.resolve(this.status());
    }

    this.state.starting = true;
    this.state.running = false;
    this.state.mode = 'cloudflared';
    this.state.url = '';
    this.state.customUrl = '';
    this.state.error = '';
    this.emit();

    return new Promise(resolve => {
      let settled = false;
      const done = () => { if (!settled) { settled = true; resolve(this.status()); } };

      const proc = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${localPort}`], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      this.proc = proc;

      const timer = setTimeout(() => {
        if (this.state.starting && !this.state.url) {
          this.state.error = 'Quá thời gian chờ Cloudflare Quick Tunnel (25s).';
          this.stop();
          done();
        }
      }, 25000);

      const onData = buf => {
        const txt = buf.toString('utf8');
        const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(txt);
        if (m && !this.state.url) {
          clearTimeout(timer);
          this.state.starting = false;
          this.state.running = true;
          this.state.url = m[0];
          this.emit();
          done();
        }
      };

      proc.stdout.on('data', onData);
      proc.stderr.on('data', onData);
      proc.on('error', e => {
        clearTimeout(timer);
        this.proc = null;
        this.state.starting = false;
        this.state.running = false;
        this.state.mode = null;
        this.state.error = e.message;
        this.emit();
        done();
      });
      proc.on('close', () => {
        clearTimeout(timer);
        const hadUrl = !!this.state.url;
        this.proc = null;
        this.state.starting = false;
        if (this.state.mode === 'cloudflared') {
          this.state.running = false;
          this.state.mode = null;
          this.state.url = '';
          if (!hadUrl && !this.state.error) this.state.error = 'Cloudflare Tunnel đã đóng trước khi cấp URL.';
          this.emit();
        }
        done();
      });
    });
  }

  setCustomUrl(raw) {
    const clean = String(raw || '').trim().replace(/\/+$/, '');
    this.stopProcessOnly();
    if (!clean) {
      this.state.running = false;
      this.state.starting = false;
      this.state.mode = null;
      this.state.url = '';
      this.state.customUrl = '';
      this.state.error = '';
      this.emit();
      return this.status();
    }
    if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(clean)) {
      this.state.error = 'URL không hợp lệ (cần bắt đầu bằng https:// hoặc http://).';
      this.emit();
      return this.status();
    }
    this.state.running = true;
    this.state.starting = false;
    this.state.mode = 'custom';
    this.state.url = clean;
    this.state.customUrl = clean;
    this.state.error = '';
    this.emit();
    return this.status();
  }

  stopProcessOnly() {
    if (this.proc) {
      try { this.proc.kill(); } catch {}
      this.proc = null;
    }
  }

  stop() {
    this.stopProcessOnly();
    this.state.running = false;
    this.state.starting = false;
    this.state.mode = null;
    this.state.url = '';
    this.state.customUrl = '';
    this.state.error = '';
    this.emit();
    return this.status();
  }
}

module.exports = { TunnelManager, downloadUrlForPlatform };
