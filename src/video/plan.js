// Tính thời lượng từng slide, phụ đề, phần ghép tiếng. Thuần tính toán, không đụng file.
'use strict';
const { sentences } = require('./blaze');
const FPS = 30, LEAD = 0.6, TAIL = 0.7, MIN = 3.5, MAX_SUB = 84;

/** Câu dài → các dòng phụ đề ≤ MAX_SUB ký tự, cắt ở dấu phẩy hoặc khoảng trắng gần giữa. */
function subLines(text) {
  const split = s => {
    if (s.length <= MAX_SUB) return [s];
    const mid = s.length / 2; let best = -1, score = Infinity;
    for (let i = 1; i < s.length - 1; i++) if (s[i] === ' ') {
      const d = Math.abs(i - mid) - (/[,;:–—]/.test(s[i - 1]) ? 18 : 0);
      if (d < score) { score = d; best = i; }
    }
    return best < 0 ? [s] : [...split(s.slice(0, best).trim()), ...split(s.slice(best).trim())];
  };
  return sentences(text).flatMap(split);
}
/** slides: [{text, audio}] (audio: giây, 0 = không có lời) → [{start, dur, frames, voiceAt, cues:[{from,to,text}]}] (from/to tính từ đầu slide) */
function plan(slides) {
  let f = 0;
  return slides.map(s => {
    const audio = +s.audio || 0;
    const frames = Math.round(Math.max(MIN, audio ? LEAD + audio + TAIL : 0) * FPS);
    const lines = audio ? subLines(s.text) : [], total = lines.reduce((n, l) => n + l.length, 0) || 1;
    let t = LEAD;
    const cues = lines.map(l => { const from = t; t += audio * l.length / total; return { from, to: t, text: l }; });
    const r = { start: f / FPS, dur: frames / FPS, frames, voiceAt: LEAD, cues };
    f += frames;
    return r;
  });
}
const stamp = s => { const ms = Math.round(s * 1000), p = (n, k = 2) => String(n).padStart(k, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}`; };
function vtt(pl) {
  return 'WEBVTT\n\n' + pl.flatMap(p => p.cues.map(c => `${stamp(p.start + c.from)} --> ${stamp(p.start + c.to)}\n${c.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}\n`)).join('\n');
}
module.exports = { plan, vtt, subLines, FPS, LEAD, TAIL, MIN };
