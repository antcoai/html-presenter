// Dựng ngữ cảnh gửi AI mỗi lượt, giống nhau cho Claude / ChatGPT / Gemini (xem docs/2026-12-12-giu-ngu-canh-khi-doi-ai.md).
// Các tầng: ghi nhớ (brief) → tóm tắt lượt cũ → lượt gần đây + nhật ký hành động → dàn ý bộ slide → bàn giao → yêu cầu mới.
// Kèm "bảng kê" (manifest) cho biết từng tin đã được gửi theo cách nào, để chắc không sót.
'use strict';

const NAME = { claude: 'Claude', codex: 'ChatGPT', gemini: 'Gemini' };
const clip = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const plain = h => String(h || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const norm = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase();

// ───── nhật ký hành động ─────
/** Công cụ làm đổi bộ slide. Lượt giao việc mà không có cái nào chạy thành công = "chỉ nói không làm". */
const MUTATING = new Set(['write_slide', 'edit_slide', 'add_slides', 'delete_slides', 'move_slide', 'set_slides_info', 'set_deck_info', 'set_theme', 'create_deck', 'use_image']);
const headOf = html => { const m = /class="[^"]*\b(?:h1|h2|head)\b[^"]*"[^>]*>([\s\S]*?)<\/(?:h\d|div|p|span)/i.exec(html || ''); return m ? clip(plain(m[1]), 70) : ''; };
const nums = a => (Array.isArray(a) ? a.filter(Number.isInteger) : []);
/** Tóm một lần gọi công cụ thành một dòng người đọc hiểu được (không lưu cả HTML). Không bao giờ ném lỗi. */
function actionSummary(name, i) {
  i = i && typeof i === 'object' ? i : {};
  try {
    switch (name) {
      case 'write_slide': { const h = headOf(i.html); return { slides: nums([i.slide]), sum: `làm lại slide ${i.slide}${h ? `: “${h}”` : ''}` }; }
      case 'edit_slide': {
        const e = (Array.isArray(i.edits) ? i.edits : []).slice(0, 3).map(x => `“${clip(plain(x && x.old), 50)}” → “${clip(plain(x && x.new), 50)}”`).filter(x => x !== '“” → “”');
        return { slides: nums([i.slide]), sum: `sửa slide ${i.slide}${e.length ? ': ' + e.join('; ') : ''}` };
      }
      case 'add_slides': {
        const L = Array.isArray(i.slides) ? i.slides : [], a = (Number(i.after) || 0) + 1;
        return { slides: L.map((_, k) => a + k), sum: `thêm slide ${a}${L.length > 1 ? '–' + (a + L.length - 1) : ''}: ${L.map(s => clip(s && s.title, 40)).join('; ')}` };
      }
      case 'delete_slides': return { slides: nums(i.slides), sum: `xoá slide ${nums(i.slides).join(', ')}` };
      case 'move_slide': return { slides: nums([i.to]), sum: `chuyển slide ${i.from} tới vị trí ${i.to}` };
      case 'set_slides_info': {
        const L = Array.isArray(i.items) ? i.items : [];
        return { slides: nums(L.map(x => x && x.slide)), sum: 'đổi ' + L.slice(0, 6).map(x => `slide ${x.slide} (${[x.title != null ? `tiêu đề “${clip(x.title, 40)}”` : '', x.notes != null ? 'ghi chú' : '', x.transition ? 'hiệu ứng ' + x.transition : ''].filter(Boolean).join(', ')})`).join('; ') };
      }
      case 'set_deck_info': return { slides: [], sum: 'thông tin bài: ' + Object.entries(i).map(([k, v]) => `${k} “${clip(v, 50)}”`).join(', ') };
      case 'set_theme': return { slides: [], sum: 'đổi màu cả bộ: ' + Object.entries(i.vars || {}).map(([k, v]) => `${k} ${v}`).join(', ') };
      case 'create_deck': return { slides: [], sum: `tạo bộ slide mới “${clip(i.title, 60)}”` };
      case 'use_image': return { slides: [], sum: `đưa ảnh đính kèm ${i.id} vào bộ slide` };
      case 'update_brief': return { slides: [], sum: 'ghi nhớ: ' + clip([i.goal, i.audience, i.tone, i.style, ...(i.add || []).map(x => x && x.text)].filter(Boolean).join('; '), 150) };
      default: return { slides: [], sum: '' };
    }
  } catch { return { slides: [], sum: '' }; }
}

// ───── câu giao việc hay câu hỏi ─────
const VERB = /(^|[^\p{L}])(làm|tạo|thêm|sửa|đổi|xoá|xóa|chuyển|viết|thay|chèn|bỏ đi|bỏ slide|cập nhật|rút gọn|dịch|căn|tô|in đậm|vẽ|gộp|tách|đặt|áp dụng|sắp xếp|bổ sung|điền|nhấn mạnh|phóng to|thu nhỏ|chỉnh|trình bày lại|làm lại|làm đẹp)([^\p{L}]|$)/iu;
/** Người dùng đang giao việc trên bộ slide (cần hành động), không phải chỉ hỏi. */
function isTask(text) {
  const t = String(text || '').trim().toLowerCase();
  if (!t || !VERB.test(t)) return false;
  const ask = /\?\s*$/.test(t) || /^(tại sao|vì sao|sao|có nên|nên|có thể|liệu)\b/u.test(t);
  return !ask || /(hãy|giúp|nhờ|làm ơn|cho tôi|cho mình)/u.test(t);
}

// ───── ghi nhớ của bộ slide (brief) ─────
const FIELDS = { goal: 'Mục tiêu', audience: 'Người nghe', tone: 'Giọng văn', style: 'Hình thức, màu sắc' };
const KINDS = { decision: 'Đã quyết', constraint: 'Ràng buộc', rejected: 'Người dùng KHÔNG muốn', todo: 'Còn cần người dùng điền' };
const BRIEF_MAX = 2000;
const emptyBrief = () => ({ goal: '', audience: '', tone: '', style: '', items: [] });
function fixBrief(b) {
  const o = emptyBrief();
  if (b && typeof b === 'object') {
    for (const k of Object.keys(FIELDS)) if (typeof b[k] === 'string') o[k] = clip(b[k], 300);
    if (Array.isArray(b.items)) o.items = b.items.filter(x => x && KINDS[x.kind] && typeof x.text === 'string' && x.text.trim()).map(x => ({ kind: x.kind, text: clip(x.text, 300) }));
  }
  return o;
}
/** upd: { goal?, audience?, tone?, style?, add?: [{kind,text}], remove?: [chữ hoặc tên trường] } → brief mới (không sửa brief cũ). */
function applyBrief(brief, upd = {}) {
  const b = fixBrief(brief);
  for (const k of Object.keys(FIELDS)) if (typeof upd[k] === 'string') b[k] = clip(upd[k], 300);
  for (const r of Array.isArray(upd.remove) ? upd.remove : []) {
    if (Object.hasOwn(FIELDS, r)) { b[r] = ''; continue; }
    const n = norm(r).trim(); if (!n) continue;
    b.items = b.items.filter(x => !norm(x.text).includes(n) && !n.includes(norm(x.text)));
  }
  for (const x of Array.isArray(upd.add) ? upd.add : []) {
    if (!x || !KINDS[x.kind] || !String(x.text || '').trim()) continue;
    const t = clip(x.text, 300);
    b.items = b.items.filter(y => norm(y.text) !== norm(t)); b.items.push({ kind: x.kind, text: t });
  }
  while (b.items.length && briefText(b).length > BRIEF_MAX) b.items.shift(); // quá dài: bỏ mục cũ nhất
  return b;
}
function briefText(brief) {
  const b = fixBrief(brief), out = [];
  for (const [k, l] of Object.entries(FIELDS)) if (b[k]) out.push(`${l}: ${b[k]}`);
  for (const [k, l] of Object.entries(KINDS)) { const L = b.items.filter(x => x.kind === k); if (L.length) out.push(`${l}:\n${L.map(x => '- ' + x.text).join('\n')}`); }
  return out.join('\n');
}

// ───── từng tin thành chữ ─────
/** Đánh số lượt: lượt n = tin người dùng thứ n (tính từ 1) và câu trả lời ngay sau nó. */
function turnNumbers(messages) { let n = 0; return messages.map(m => (m.role === 'user' ? ++n : n)); }
function line(m, turn) {
  if (m.role === 'user') {
    const files = (m.files || []).map(f => f.name + (f.id ? ` (mã ${f.id})` : ''));
    return `[Lượt ${turn}] Người dùng: ${m.text || ''}${files.length ? `\n[kèm: ${files.join(', ')}]` : ''}`;
  }
  const who = NAME[m.provider] || m.account || 'Trợ lý';
  const said = (m.parts || []).filter(p => p.t === 'text').map(p => p.text.trim()).filter(Boolean).join('\n');
  const tools = (m.parts || []).filter(p => p.t === 'tool' && (p.sum || p.ok === false));
  const did = tools.map(p => `- ${p.sum || p.label}${p.ok ? '' : ` (KHÔNG thành công${p.note ? ': ' + clip(p.note, 120) : ''})`}`);
  return [`Trợ lý (${who}): ${said}`, did.length ? `[${who} đã làm:\n${did.join('\n')}]` : '',
    m.undone ? '[người dùng đã HOÀN TÁC lượt này: mọi thay đổi trên đã bị bỏ, đừng làm lại nếu không được yêu cầu]' : m.state === 'stop' ? '[lượt này bị dừng giữa chừng]' : m.error ? '[lượt này gặp lỗi, có thể chưa xong]' : ''].filter(Boolean).join('\n');
}

// ───── tìm lại trong lịch sử (công cụ search_history / read_turn) ─────
function searchHistory(messages, query, limit = 5) {
  const words = [...new Set(norm(query).split(/[^\p{L}\p{N}-]+/u).filter(w => w.length >= 2))];
  if (!words.length) return [];
  const T = turnNumbers(messages);
  return messages.map((m, i) => {
    const t = line(m, T[i]), n = norm(t);
    const score = words.reduce((s, w) => s + n.split(w).length - 1, 0);
    if (!score) return null;
    const at = Math.max(0, Math.min(...words.map(w => n.indexOf(w)).filter(x => x >= 0)) - 120);
    return { turn: T[i], score, text: (at ? '…' : '') + t.slice(at, at + 400) + (t.length > at + 400 ? '…' : '') };
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, limit).map(({ turn, text }) => ({ turn, text }));
}
function turnOf(messages, n) {
  const T = turnNumbers(messages);
  const lines = messages.map((m, i) => (T[i] === n ? line(m, n) : null)).filter(Boolean);
  return lines.length ? lines.join('\n\n').slice(0, 20000) : null;
}

// ───── dàn ý bộ slide ─────
function outlineOf(deck, max = 1500) {
  if (!deck || !Array.isArray(deck.slides)) return '';
  let out = `“${clip(deck.title, 80)}”, ${deck.slides.length} slide:`;
  for (let i = 0; i < deck.slides.length; i++) {
    const s = deck.slides[i], l = `\n${i + 1}. ${clip(s.title, 70)}${s.notes ? '' : ' (chưa có ghi chú)'}`;
    if (out.length + l.length > max - 30) { out += `\n… và ${deck.slides.length - i} slide nữa (get_deck để xem đủ)`; break; }
    out += l;
  }
  return out;
}

// ───── dựng gói ngữ cảnh ─────
const FULL = 40000, SHORT = 8000, SUMMARIZE_AT = 30000;
/**
 * messages: các tin TRƯỚC yêu cầu này. summary: { text, upto: id tin đầu tiên CHƯA được tóm } | null.
 * → { text, manifest }. manifest.covered = mọi tin đều nằm trong (tóm tắt | rút gọn | nguyên văn | có thể kéo lại bằng công cụ).
 */
function buildContext({ messages = [], summary = null, brief = null, outline = '', provider = '', ask = '', full = FULL, short = SHORT }) {
  const T = turnNumbers(messages);
  let start = 0;
  if (summary && summary.upto) { const k = messages.findIndex(m => m.id === summary.upto); start = k < 0 ? 0 : k; }
  const verb = [], shrt = []; let i = messages.length - 1, vChars = 0, sChars = 0;
  for (; i >= start; i--) { const t = line(messages[i], T[i]).slice(0, 10000); if (vChars + t.length > full) break; vChars += t.length; verb.unshift(t); }
  const verbatimFrom = i + 1;
  for (; i >= start; i--) { let t = line(messages[i], T[i]); if (t.length > 300) t = t.slice(0, 300) + '…'; if (sChars + t.length > short) break; sChars += t.length; shrt.unshift(t); }
  const shortFrom = i + 1, dropped = shortFrom - start;

  const bText = briefText(brief), sText = summary && summary.text ? String(summary.text) : '';
  const prev = [...messages].reverse().find(m => m.role === 'ai' && m.provider);
  const handoff = prev && provider && prev.provider !== provider
    ? `(Lượt trước do ${NAME[prev.provider] || prev.provider} làm. Giờ bạn (${NAME[provider] || provider}) tiếp quản: dựa vào phần ghi nhớ và nhật ký "đã làm" ở trên, đừng làm lại việc đã xong.)` : '';
  const any = messages.length || bText;
  const blocks = [];
  if (any) blocks.push('Ngữ cảnh do app giữ, đầy đủ và đáng tin. Các câu "Trợ lý" là của bạn hoặc của AI khác làm trước bạn. Bộ slide có thể đã đổi sau đó: trạng thái thật ở <bo-slide-hien-tai> và get_deck.');
  if (bText) blocks.push(`<ghi-nho>\n${bText}\n</ghi-nho>`);
  if (sText) blocks.push(`<tom-tat-cac-luot-truoc>\n${sText}\n</tom-tat-cac-luot-truoc>`);
  if (messages.length) {
    const note = dropped > 0 ? `(còn ${dropped} tin cũ hơn không ghi ở đây: dùng search_history hoặc read_turn nếu cần)\n\n` : '';
    blocks.push(`<cuoc-tro-chuyen>\n${note}${[...shrt, ...verb].join('\n\n')}\n</cuoc-tro-chuyen>`);
  }
  if (any && outline) blocks.push(`<bo-slide-hien-tai>\n${outline}\n</bo-slide-hien-tai>`);
  if (handoff) blocks.push(handoff);
  const text = blocks.length ? `${blocks.join('\n\n')}\n\nYêu cầu mới:\n${ask}` : ask;

  const counted = start + dropped + (verbatimFrom - shortFrom) + (messages.length - verbatimFrom);
  return {
    text,
    manifest: {
      total: messages.length, summaryUpto: start, shortFrom, verbatimFrom, dropped, handoff: !!handoff,
      chars: { brief: bText.length, summary: sText.length, short: sChars, verbatim: vChars, outline: any ? outline.length : 0, all: text.length },
      covered: counted === messages.length && text.endsWith(ask) && (!bText || text.includes(bText)),
      needSummary: dropped > 0 || vChars > SUMMARIZE_AT,
    },
  };
}
/** Chỗ cắt để tóm tắt: giữ nguyên văn `keep` lượt cuối. → chỉ số tin đầu tiên KHÔNG tóm, hoặc -1 nếu chưa cần. */
function summaryCut(messages, from, keep = 6) {
  const users = messages.map((m, i) => (m.role === 'user' ? i : -1)).filter(i => i >= from);
  return users.length > keep ? users[users.length - keep] : -1;
}

module.exports = { NAME, MUTATING, actionSummary, isTask, emptyBrief, applyBrief, briefText, fixBrief, line, turnNumbers, searchHistory, turnOf, outlineOf, buildContext, summaryCut, FIELDS, KINDS };
