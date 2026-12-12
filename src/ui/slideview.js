// Khung hiển thị một slide HTML 1920×1080 (co giãn giữ tỉ lệ, chuyển slide không nháy).
// Hỗ trợ giao thức postMessage: slide → {deck:'ready'|'nav'}, app → {deck:'play'}.
//
// Hai iframe luân phiên: "front" đang hiện, "back" để tải slide kế tiếp TRƯỚC khi cần
// (prefetch) — bấm next là đổi ngay, không chờ tải/giải mã font/ảnh.
(function () {
  const views = new Set();
  /** Kiểu chuyển slide: [khung mới, khung cũ] */
  const MOVES = {
    slide: [[{ transform: 'translateX(100%)' }, { transform: 'none' }], [{ transform: 'none' }, { transform: 'translateX(-30%)', opacity: 0 }]],
    zoom: [[{ transform: 'scale(1.12)', opacity: 0 }, { transform: 'none', opacity: 1 }], [{ opacity: 1 }, { opacity: 0 }]],
    push: [[{ transform: 'translateY(100%)' }, { transform: 'none' }], [{ transform: 'none' }, { transform: 'translateY(-40%) scale(.94)', opacity: .4 }]],
    wipe: [[{ clipPath: 'polygon(0 0,0 0,-25% 100%,-25% 100%)' }, { clipPath: 'polygon(0 0,125% 0,100% 100%,-25% 100%)' }], [{ transform: 'none' }, { transform: 'scale(1.06)' }]],
    iris: [[{ clipPath: 'circle(0% at 50% 50%)' }, { clipPath: 'circle(75% at 50% 50%)' }], [{ transform: 'none' }, { transform: 'scale(.96)' }]],
  };
  const doc = f => { try { return f.contentDocument; } catch { return null; } };

  /** Dừng hẳn một slide (ảnh xem trước): hiệu ứng CSS, video, hẹn giờ, vòng lặp rAF. */
  function freezeFrame(f) {
    const d = doc(f), w = f.contentWindow;
    if (!d || !w || f._frozen) return;
    f._frozen = true;
    try {
      const st = d.createElement('style');
      st.textContent = '*,*::before,*::after{animation-play-state:paused!important}';
      (d.head || d.documentElement).appendChild(st);
      d.querySelectorAll('video,audio').forEach(m => { m.muted = true; m.pause(); });
      w.requestAnimationFrame = () => 0;
      const top = w.setTimeout(() => {}, 0);
      for (let i = 0; i <= top; i++) { w.clearTimeout(i); w.clearInterval(i); }
    } catch {}
  }
  /** Slide đang chờ (tải trước): tắt tiếng + dừng video tự phát, nhớ lại để bật khi hiện. */
  function holdMedia(f) {
    const d = doc(f); if (!d) return;
    d.querySelectorAll('video,audio').forEach(m => {
      if (m._hpHeld) return;
      m._hpHeld = { muted: m.muted, auto: m.autoplay || !m.paused };
      m.muted = true; m.pause();
    });
  }
  function releaseMedia(f) {
    const d = doc(f); if (!d) return;
    d.querySelectorAll('video,audio').forEach(m => {
      const h = m._hpHeld; if (!h) return;
      m._hpHeld = null; m.muted = h.muted;
      if (h.auto) { try { m.currentTime = 0; } catch {} const p = m.play(); if (p && p.catch) p.catch(() => {}); }
    });
  }

  /** Đổi trang trong khung mà không thêm mục vào lịch sử trình duyệt (kẻo nút Back lùi từng slide). */
  function navFrame(f, url) {
    f._url = url;
    if (f.contentWindow) f.contentWindow.location.replace(url || 'about:blank'); else if (url) f.src = url;
  }

  class SlideView {
    /**
     * @param {HTMLElement} host
     * @param {{W:number,H:number,base:string,mode?:'live'|'final',fade?:boolean,freeze?:boolean,onNav?:(d:number)=>void}} o
     *   freeze: đóng băng slide sau khi hiện (ô "slide tiếp theo" — đỡ tốn máy)
     */
    constructor(host, o) {
      this.o = Object.assign({ mode: 'live', fade: true, freeze: false }, o);
      this.host = host;
      host.classList.add('sv');
      this.stage = document.createElement('div');
      this.stage.className = 'sv-stage';
      this.stage.style.width = o.W + 'px';
      this.stage.style.height = o.H + 'px';
      this.a = this.frame(); this.b = this.frame();
      this.front = this.a; this.back = this.b;
      host.appendChild(this.stage);
      this.file = null; this.pending = null; this.want = null; this.busy = false;
      this._step = this.o.mode === 'final' ? 9999 : 0;
      this.ro = new ResizeObserver(() => this.fit());
      this.ro.observe(host);
      this.fit();
      views.add(this);
    }
    frame() {
      const f = document.createElement('iframe');
      f.className = 'sv-frame' + (this.o.fade ? ' fade' : '');
      f.setAttribute('tabindex', '-1');
      f.setAttribute('allow', 'autoplay; fullscreen');
      f._file = null; f._ready = false;
      f.addEventListener('load', () => {
        if (!f._url) return;
        if (f === this.back) holdMedia(f);
        // Slide không theo giao thức "ready": coi là sẵn sàng sau khi tải xong + chờ font.
        clearTimeout(f._lt);
        f._lt = setTimeout(() => this.isReady(f), 300);
      });
      this.stage.appendChild(f);
      return f;
    }
    load(f, file) {
      clearTimeout(f._lt);
      f._file = file; f._ready = false; f._frozen = false; f._steps = 0;
      const url = this.o.base + encodeURI(file);
      navFrame(f, url);
    }
    fit() {
      const { W, H } = this.o;
      const cw = this.host.clientWidth, ch = this.host.clientHeight;
      if (!cw || !ch) return;
      const s = Math.min(cw / W, ch / H);
      this.stage.style.transform = `translate(${(cw - W * s) / 2}px, ${(ch - H * s) / 2}px) scale(${s})`;
    }
    /** Hiện slide. transition: ''|'fade'|'slide'|'zoom'|'none'; dur: giây (tuỳ chọn). */
    show(file, transition, dur) {
      if (file === (this.pending ?? this.file)) return;
      if (this.done) this.done();
      this.pending = file; this.trans = transition || ''; this.dur = +dur || 0; this.t0 = performance.now();
      clearTimeout(this.timer);
      if (this.back._file === file && !this.busy) {
        if (this.back._ready) return this.swap();
      } else {
        this.busy = false;
        this.load(this.back, file);
      }
      this.timer = setTimeout(() => this.swap(), 3000);
    }
    /** Tải sẵn slide (thường là slide kế tiếp) vào khung chờ. */
    prefetch(file) {
      this.want = file || null;
      if (!file || this.busy || this.pending !== null) return;
      if (this.back._file !== file || this.back._frozen) this.load(this.back, file);
    }
    /** Gỡ hẳn (trước khi dựng khung khác): không để khung cũ chạy ngầm. */
    destroy() { clearTimeout(this.timer); this.ro.disconnect(); views.delete(this); this.stage.remove(); }
    clear() {
      this.pending = null; this.file = null; this.want = null;
      for (const f of [this.a, this.b]) { navFrame(f, ''); f._file = null; f._ready = false; f.classList.remove('on'); }
    }
    isReady(f) {
      if (f._ready || !f._url) return;
      f._ready = true;
      if (f === this.back && this.pending !== null && f._file === this.pending) {
        if (this.o.mode === 'final') this.post(f);
        this.swap();
      }
    }
    swap() {
      if (this.pending === null) return;
      clearTimeout(this.timer);
      this.file = this.pending; this.pending = null;
      (window.__svLog = window.__svLog || []).push({ file: this.file, ms: Math.round(performance.now() - this.t0) });
      const old = this.front, nu = this.back;
      const t = this.o.fade ? this.trans : 'none', ms = Math.round((this.dur || (MOVES[t] ? 0.7 : 0)) * 1000);
      releaseMedia(nu);
      holdMedia(old);
      this.busy = true;
      if (MOVES[t] && nu.animate) {
        nu.style.transition = old.style.transition = 'none';
        nu.classList.add('on');
        const E = { duration: ms, easing: 'cubic-bezier(.2,.7,.2,1)' };
        const K = MOVES[t];
        old.style.zIndex = 0; nu.style.zIndex = 1;
        nu.animate(K[0], E);
        old.animate(K[1], { ...E, fill: 'forwards' });
      } else if (t === 'none') {
        nu.style.transition = old.style.transition = 'none';
        nu.classList.add('on'); old.classList.remove('on');
      } else {
        // slide mới mờ dần hiện lên TRÊN slide cũ (cũ giữ nguyên tới khi bị che hết) — không bị tối đi giữa chừng
        if (ms) nu.style.transition = `opacity ${ms}ms ease`;
        old.style.zIndex = 0; nu.style.zIndex = 1;
        nu.classList.add('on');
      }
      // kết thúc chuyển cảnh: gọi khi hết giờ, hoặc ngay khi người dùng bấm tiếp giữa chừng
      const timer = setTimeout(() => this.done && this.done(), Math.max(ms, t === 'none' ? 0 : 500) + 40);
      this.done = () => {
        this.done = null; clearTimeout(timer);
        nu.style.transition = old.style.transition = 'none';
        for (const f of [nu, old]) if (f.getAnimations) f.getAnimations().forEach(a => a.cancel());
        nu.classList.add('on'); old.classList.remove('on');
        void nu.offsetWidth;
        nu.style.transition = old.style.transition = ''; nu.style.zIndex = old.style.zIndex = '';
      };
      [this.front, this.back] = [this.back, this.front];
      this._step = this.o.mode === 'final' ? 9999 : 0;
      if (this.o.onSteps) this.o.onSteps(nu._steps || 0);
      this.play();
      if (this.o.freeze) { const f = nu; setTimeout(() => { if (this.front === f) freezeFrame(f); }, 3500); }
      const wait = Math.max(ms, 450) + 250;
      setTimeout(() => {
        if (this.back !== old || this.pending !== null) return;
        this.busy = false;
        if (this.want && this.want !== this.file) this.prefetch(this.want);
        else if (this.want !== this.file) { old.removeAttribute('src'); old._file = null; old._ready = false; }
      }, wait);
    }
    post(f) {
      try {
        f.contentWindow.postMessage({ deck: 'play' }, '*');
        f.contentWindow.postMessage({ deck: 'step', step: this._step }, '*');
      } catch {}
    }
    play() { this.post(this.front); }
    setStep(step) {
      this._step = this.o.mode === 'final' ? 9999 : Math.max(0, Number(step) || 0);
      try { this.front.contentWindow.postMessage({ deck: 'step', step: this._step }, '*'); } catch {}
    }
    owns(src) { return src === this.a.contentWindow ? this.a : src === this.b.contentWindow ? this.b : null; }
    onMessage(e) {
      const f = this.owns(e.source);
      if (!f) return false;
      const d = e.data || {};
      if (d.deck === 'ready') {
        f._steps = Math.max(0, Number(d.steps) || 0);
        if (f === this.front && this.pending === null) {
          if (this.o.onSteps) this.o.onSteps(f._steps);
          this.play();
        } else this.isReady(f);
      } else if (d.deck === 'nav' && this.o.onNav && f === this.front) this.o.onNav(d.delta);
      return true;
    }
  }
  SlideView.freezeFrame = freezeFrame;

  // Ảnh thu nhỏ "sống" (bản web không chụp được ảnh): iframe co nhỏ, chỉ tải khi cuộn tới,
  // chạy hiệu ứng xong thì đóng băng hẳn (không tốn CPU khi đang trình chiếu).
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    const f = e.target.querySelector('iframe');
    if (f && !f._url) navFrame(f, f.dataset.src);
  }), { rootMargin: '300px' }) : null;
  SlideView.mini = function (box, src, W, H) {
    if (box.querySelector('img, iframe.mini')) return;
    const f = document.createElement('iframe');
    f.className = 'mini'; f.tabIndex = -1; f.dataset.src = src;
    f.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px;border:0;pointer-events:none;transform-origin:0 0;background:#fff`;
    f.addEventListener('load', () => {
      if (!f._url) return;   // khung trống ban đầu (about:blank)
      f._frozen = false;
      try {
        const d = f.contentDocument;
        d.querySelectorAll('video,audio').forEach(m => { m.muted = true; m.pause(); });
        f.contentWindow.postMessage({ deck: 'play' }, '*');
      } catch {}
      setTimeout(() => freezeFrame(f), 3500);
    });
    const ph = box.querySelector('.ph'); if (ph) ph.style.display = 'none';
    box.appendChild(f);
    const fit = () => { f.style.transform = `scale(${box.clientWidth / W})`; };
    new ResizeObserver(fit).observe(box); fit();
    if (io) io.observe(box); else navFrame(f, src);
  };

  addEventListener('message', e => { for (const v of views) if (v.onMessage(e)) break; });
  window.SlideView = SlideView;
})();
