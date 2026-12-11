// Lưu và đọc dữ liệu tương tác chuẩn bị trước cho bộ slide: bình chọn (Live Poll), Q&A gợi ý và thời lượng mục tiêu.
'use strict';
const fs = require('fs');
const path = require('path');

const ENGAGE_FILE = 'engage.json';

/** Chuẩn hoá dữ liệu engage.json để đảm bảo an toàn và đồng nhất. */
function normalizeEngage(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawMin = Number(src.targetMinutes);
  const targetMinutes = Number.isFinite(rawMin) ? Math.max(0, Math.min(300, Math.round(rawMin))) : 0;

  const polls = [];
  if (Array.isArray(src.polls)) {
    for (let i = 0; i < src.polls.length && polls.length < 20; i++) {
      const p = src.polls[i];
      if (!p || typeof p !== 'object') continue;
      const question = String(p.question || '').trim().slice(0, 240);
      if (!question) continue;
      const options = (Array.isArray(p.options) ? p.options : [])
        .map(o => String(o ?? '').trim().slice(0, 120))
        .filter(Boolean)
        .slice(0, 4);
      if (options.length < 2) continue;
      const slideNum = Number(p.slide);
      const slide = Number.isInteger(slideNum) && slideNum >= 1 ? slideNum : null;
      const id = String(p.id || '').trim() || `p${polls.length + 1}`;
      polls.push({ id, slide, question, options });
    }
  }

  const qaPrep = [];
  if (Array.isArray(src.qaPrep)) {
    for (let i = 0; i < src.qaPrep.length && qaPrep.length < 30; i++) {
      const q = src.qaPrep[i];
      if (!q || typeof q !== 'object') continue;
      const question = String(q.question || '').trim().slice(0, 300);
      const answer = String(q.answer || '').trim().slice(0, 1000);
      if (!question || !answer) continue;
      const slideNum = Number(q.slide);
      const slide = Number.isInteger(slideNum) && slideNum >= 1 ? slideNum : null;
      qaPrep.push({ slide, question, answer });
    }
  }

  return { targetMinutes, polls, qaPrep };
}

/** Đọc engage.json tại thư mục gốc bộ slide. Trả về null nếu chưa có hoặc JSON lỗi. */
function loadEngage(root) {
  if (!root) return null;
  const file = path.join(root, ENGAGE_FILE);
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return normalizeEngage(parsed);
  } catch {
    return null;
  }
}

/** Gộp và ghi engage.json; hỗ trợ writer(abs, content) để dùng chung Turn/backup của DeckEditor. */
function saveEngage(root, patch, writer) {
  if (!root) throw new Error('Thiếu thư mục bộ slide.');
  const cur = loadEngage(root) || { targetMinutes: 0, polls: [], qaPrep: [] };
  const p = patch && typeof patch === 'object' ? patch : {};
  const merged = {
    targetMinutes: (p.targetMinutes !== undefined && p.targetMinutes !== null) ? p.targetMinutes : cur.targetMinutes,
    polls: Array.isArray(p.polls) ? p.polls : cur.polls,
    qaPrep: Array.isArray(p.qaPrep) ? p.qaPrep : cur.qaPrep,
  };
  const norm = normalizeEngage(merged);
  const abs = path.join(root, ENGAGE_FILE);
  const content = JSON.stringify(norm, null, 2) + '\n';
  if (typeof writer === 'function') writer(abs, content);
  else fs.writeFileSync(abs, content, 'utf8');
  return norm;
}

module.exports = { ENGAGE_FILE, normalizeEngage, loadEngage, saveEngage };
