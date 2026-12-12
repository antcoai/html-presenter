// Phiên trò chuyện do app tự giữ, không dựa vào phiên của Claude/ChatGPT/Gemini: đổi nhà cung cấp lúc nào cũng còn nguyên ngữ cảnh.
// Mỗi bộ slide một "sổ": { key, active, brief (ghi nhớ chung), chats: [{ id, at, messages, summary?: { text, upto } }] }.
'use strict';
const crypto = require('crypto');
const { line, turnNumbers, fixBrief } = require('./context');
const rid = () => crypto.randomBytes(6).toString('hex');
const newChat = (messages = []) => ({ id: rid(), at: Date.now(), messages });

/** Đọc sổ đã lưu (hiểu cả kiểu cũ chỉ có một cuộc). */
function openBook(key, raw) {
  let chats = [];
  if (raw && Array.isArray(raw.chats)) chats = raw.chats.filter(c => c && c.id && Array.isArray(c.messages));
  else if (raw && Array.isArray(raw.messages)) chats = [newChat(raw.messages)];
  if (!chats.length) chats = [newChat()];
  for (const c of chats) for (const m of c.messages) if (m.state === 'run') m.state = 'stop'; // app tắt giữa chừng
  const active = chats.some(c => c.id === (raw && raw.active)) ? raw.active : chats[chats.length - 1].id;
  return { key, active, chats, brief: fixBrief(raw && raw.brief) };
}
const titleOf = c => { const m = c.messages.find(x => x.role === 'user'); return (m && (m.text || ((m.files || [])[0] || {}).name) || 'Cuộc trò chuyện mới').replace(/\s+/g, ' ').slice(0, 60); };

/** Hội thoại dạng chữ để gửi kèm mỗi lượt: gần đây giữ nguyên, xa thì rút ngắn, quá xa thì lược. */
function transcript(messages, full = 40000, short = 8000) {
  const out = []; let i = messages.length - 1; const T = turnNumbers(messages);
  for (let used = 0; i >= 0; i--) { const t = line(messages[i], T[i]).slice(0, 10000); if (used + t.length > full) break; used += t.length; out.unshift(t); }
  for (let used = 0; i >= 0; i--) { let t = line(messages[i], T[i]); if (t.length > 300) t = t.slice(0, 300) + '…'; if (used + t.length > short) break; used += t.length; out.unshift(t); }
  if (i >= 0) out.unshift(`(đã lược ${i + 1} tin cũ hơn)`);
  return out.join('\n\n');
}
module.exports = { openBook, newChat, titleOf, transcript, rid };
