// Chạy TRONG slide (trước mọi script của slide): thay đồng hồ của trang bằng đồng hồ do bộ quay điều khiển,
// nên mỗi khung hình đúng thời điểm của nó dù máy chậm. Gồm setTimeout/Interval, rAF, Date, hiệu ứng CSS/WAAPI, SVG, video.
(() => {
  if (self === top || window.__hp) return;
  let now = 0, seq = 1;
  const base = Date.now(), RealDate = Date, realTimeout = setTimeout.bind(window);
  const timers = new Map(), ours = new Map();
  let rafs = new Map();
  const add = (fn, ms, a, every) => { const id = seq++; timers.set(id, { at: now + Math.max(every ? 4 : 0, +ms || 0), every: every ? Math.max(4, +ms || 0) : 0, fn, a }); return id; };
  const call = (fn, ...a) => { try { typeof fn === 'function' ? fn.apply(window, a) : (0, eval)(String(fn)); } catch (e) { console.error(e); } };
  window.setTimeout = (fn, ms, ...a) => add(fn, ms, a);
  window.setInterval = (fn, ms, ...a) => add(fn, ms, a, true);
  window.clearTimeout = window.clearInterval = id => { timers.delete(id); };
  window.requestAnimationFrame = fn => { const id = seq++; rafs.set(id, fn); return id; };
  window.cancelAnimationFrame = id => { rafs.delete(id); };
  window.requestIdleCallback = fn => add(() => fn({ didTimeout: false, timeRemaining: () => 10 }), 1, []);
  window.cancelIdleCallback = window.clearTimeout;
  performance.now = () => now;
  window.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(base + now); }
    static now() { return Math.round(base + now); }
  };
  const endOf = a => { try { return +a.effect.getComputedTiming().endTime; } catch { return Infinity; } };
  function anims(dt) {
    let busy = false;
    for (const a of document.getAnimations()) {
      try {
        if (a.timeline && a.timeline !== document.timeline) continue;
        let o = ours.get(a);
        if (!o) {
          if (a.playState !== 'running') continue;
          o = { t: 0 }; ours.set(a, o);
          a.pause(); a.currentTime = 0;
        } else if (o.done) { if (a.playState === 'running') { o.done = false; o.t = 0; a.pause(); a.currentTime = 0; } else continue; }
        else {
          const cur = +a.currentTime;
          if (Number.isFinite(cur) && cur < o.t) o.t = cur; // slide tự tua lại
          o.t += dt * (a.playbackRate || 1);
          if (o.t >= endOf(a)) { o.done = true; a.finish(); continue; }
          a.currentTime = o.t;
        }
        busy = true;
      } catch {}
    }
    return busy;
  }
  function media(dt) {
    const waits = []; let busy = false;
    document.querySelectorAll('video').forEach(v => {
      if (v._hpT == null) { if (!v.autoplay && v.paused) return; v._hpT = 0; v.muted = true; v.pause(); } else { if (!v.paused) v.pause(); v._hpT += dt / 1000; }
      let t = v._hpT; const d = v.duration;
      if (d > 0) { if (v.loop) t %= d; else if (t >= d) { if (v._hpEnd) return; v._hpEnd = true; t = d - 0.01; } }
      busy = true;
      waits.push(new Promise(r => { v.addEventListener('seeked', r, { once: true }); realTimeout(r, 600); v.currentTime = t; }));
    });
    return waits.length ? Promise.all(waits).then(() => busy) : busy;
  }
  window.__hp = {
    async step(dt) {
      const target = now + dt;
      for (let n = 0; n < 5000; n++) {
        let best = null, id = 0;
        for (const [k, t] of timers) if (t.at <= target && (!best || t.at < best.at)) { best = t; id = k; }
        if (!best) break;
        now = Math.max(now, best.at);
        if (best.every) best.at = now + best.every; else timers.delete(id);
        call(best.fn, ...best.a);
      }
      now = target;
      const run = rafs; rafs = new Map();
      for (const fn of run.values()) call(fn, now);
      document.querySelectorAll('svg').forEach(s => { try { if (!s.ownerSVGElement) { s.pauseAnimations(); s.setCurrentTime(now / 1000); } } catch {} });
      const a = anims(dt), m = await media(dt);
      return a || !!m || rafs.size > 0 || timers.size > 0 || !!document.querySelector('animate,animateTransform,animateMotion');
    },
  };
})();
