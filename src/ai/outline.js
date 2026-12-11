// Quy trình "Duyệt dàn ý trước khi vẽ" (Outline-first):
// 1. AI lập dàn ý JSON gọn (tiêu đề, bố cục đề xuất, các ý chính, gợi ý lời thoại).
// 2. Người dùng xem/sửa/đảo vị trí trong Modal.
// 3. Dựng nhanh (render16 trong 1 giây) HOẶC chuyển sang AI dựng chi tiết từng slide khớp 100% dàn ý.
'use strict';
const { LAYOUTS, markdownToDeckSpec } = require('./render16');
const skills = require('./skills');

const VALID_LAYOUTS = new Set(LAYOUTS.map(l => l.id));

function buildOutlinePrompt({ text, style, skillGuides = [], attachments = [] }) {
  const allStyles = skills.list();
  const chosenStyle = style && allStyles.find(s => s.id === style);
  const styleLine = chosenStyle
    ? `Phong cách đã chọn: "${chosenStyle.id}" (${chosenStyle.label}).`
    : `Phong cách gợi ý: chọn 1 mã phù hợp nhất trong [${allStyles.map(s => `"${s.id}" (${s.label}: ${s.desc})`).join('; ')}].`;

  const layoutList = LAYOUTS.map(l => `- "${l.id}": ${l.desc}`).join('\n');
  const skillBlock = skillGuides.length
    ? `\n## Kỹ năng người dùng chọn\n${skillGuides.map(g => `- ${g.name}: ${g.guide.slice(0, 1200)}`).join('\n')}\n`
    : '';
  const attachBlock = attachments.length
    ? `\n## Tài liệu đính kèm (lấy số liệu/ý từ đây, không bịa)\n${attachments.map(a => `### ${a.name}\n${String(a.text || '').slice(0, 5000)}`).join('\n\n')}\n`
    : '';

  return `Hãy lập DÀN Ý cho bài trình bày dựa trên yêu cầu dưới đây và CHỈ trả về DUY NHẤT một khối JSON (\`\`\`json ... \`\`\`), KHÔNG viết thêm code HTML:

## Yêu cầu
${String(text || 'Lập dàn ý 8 slide giới thiệu ngắn gọn').trim()}

## Nguyên tắc
- ${styleLine}
- Nếu người dùng không nêu số slide, đề xuất 7–10 slide mạch lạc, đa dạng bố cục (tránh lặp một bố cục quá 2 lần liền).
- Mỗi slide có tiêu đề nêu thẳng kết luận (có thể dùng *từ nhấn*), 2–4 ý chính ngắn gọn và 1 gợi ý lời thoại.

## 16 mã bố cục ("layout")
${layoutList}

## Định dạng JSON đầu ra
\`\`\`json
{
  "title": "Tên bài trình bày",
  "subtitle": "Dòng mô tả ngắn",
  "recommendedStyle": "${chosenStyle ? chosenStyle.id : 'hien-dai'}",
  "slides": [
    {
      "layout": "bia",
      "title": "Tiêu đề *ấn tượng*",
      "lead": "Câu dẫn ngắn 1 dòng",
      "keyPoints": ["Đơn vị / bối cảnh"],
      "notesHint": "Chào hỏi và nêu mục tiêu buổi nói."
    },
    {
      "layout": "ba-the",
      "title": "Ba kết quả *nổi bật*",
      "lead": "Tóm tắt ngắn",
      "keyPoints": ["Ý 1: chi tiết/số liệu", "Ý 2: chi tiết/số liệu", "Ý 3: chi tiết/số liệu"],
      "notesHint": "Nhấn mạnh ý số 1."
    }
  ]
}
\`\`\`${skillBlock}${attachBlock}`;
}

function tryJson(s) {
  try { return JSON.parse(s); } catch {}
  try { return JSON.parse(s.replace(/,\s*([}\]])/g, '$1')); } catch {}
  return null;
}

function normalizeSlide(s = {}, i = 0, total = 1) {
  let layout = String(s.layout || s.type || '').trim().toLowerCase();
  if (!VALID_LAYOUTS.has(layout)) {
    layout = i === 0 ? 'bia' : (i === total - 1 ? 'cam-on' : 'ba-the');
  }
  const kp = Array.isArray(s.keyPoints) ? s.keyPoints
    : Array.isArray(s.items) ? s.items
    : Array.isArray(s.bullets) ? s.bullets
    : [];
  const keyPoints = kp.map(x => {
    if (typeof x === 'string') return x.trim();
    if (x && typeof x === 'object') return [x.when || x.label || x.title || x.name, x.desc || x.text || x.value].filter(Boolean).join(': ');
    return '';
  }).filter(Boolean);

  return {
    layout,
    title: String(s.title || s.heading || `Slide ${i + 1}`).trim(),
    lead: String(s.lead || s.subtitle || '').trim(),
    keyPoints,
    notesHint: String(s.notesHint || s.notes || '').trim(),
  };
}

function parseOutlineResponse(rawText, fallbackTitle = 'Bài trình bày mới') {
  const txt = String(rawText || '').trim();
  if (!txt) throw new Error('AI chưa trả về nội dung dàn ý.');

  const allStyles = new Set(skills.list().map(s => s.id));
  const pickStyle = st => (allStyles.has(st) ? st : skills.DEFAULT);

  const fences = [...txt.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (const cand of fences) {
    const j = tryJson(cand);
    if (j && Array.isArray(j.slides) && j.slides.length) {
      return {
        title: String(j.title || fallbackTitle).trim(),
        subtitle: String(j.subtitle || '').trim(),
        recommendedStyle: pickStyle(j.recommendedStyle || j.style),
        slides: j.slides.map((s, i) => normalizeSlide(s, i, j.slides.length)),
      };
    }
  }

  const first = txt.indexOf('{'), last = txt.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const j = tryJson(txt.slice(first, last + 1));
    if (j && Array.isArray(j.slides) && j.slides.length) {
      return {
        title: String(j.title || fallbackTitle).trim(),
        subtitle: String(j.subtitle || '').trim(),
        recommendedStyle: pickStyle(j.recommendedStyle || j.style),
        slides: j.slides.map((s, i) => normalizeSlide(s, i, j.slides.length)),
      };
    }
  }

  // Fallback Markdown nếu model không trả JSON
  const md = markdownToDeckSpec(txt, fallbackTitle);
  return {
    title: md.title || fallbackTitle,
    subtitle: '',
    recommendedStyle: skills.DEFAULT,
    slides: md.slides.map((s, i) => ({
      layout: s.layout || 'ba-the',
      title: s.title || `Slide ${i + 1}`,
      lead: s.lead || '',
      keyPoints: Array.isArray(s.items) ? s.items.map(it => (typeof it === 'string' ? it : [it.title, it.desc].filter(Boolean).join(': '))) : [],
      notesHint: s.notes || '',
    })),
  };
}

/** Chuyển dàn ý đã duyệt thành spec cho render16 (Dựng nhanh trong 1 giây). */
function outlineToDeckSpec(outline = {}) {
  const slides = (outline.slides || []).map((s, i) => {
    const layout = VALID_LAYOUTS.has(s.layout) ? s.layout : 'ba-the';
    const kp = Array.isArray(s.keyPoints) ? s.keyPoints.filter(Boolean) : [];
    const splitPair = txt => {
      const idx = txt.indexOf(':');
      return idx > 1 && idx < 45 ? [txt.slice(0, idx).trim(), txt.slice(idx + 1).trim()] : [txt, ''];
    };
    const base = { layout, title: s.title || `Slide ${i + 1}`, lead: s.lead || '', notes: s.notesHint || '' };

    if (layout === 'so-lieu') {
      base.stats = (kp.length ? kp : ['100%: Đạt mục tiêu']).slice(0, 4).map(p => {
        const [a, b] = splitPair(p);
        const m = String(a).match(/(-?\d+(?:[.,]\d+)?)\s*([^\d\s]{0,6})/);
        if (m) return { value: Number(m[1].replace(',', '.')), suffix: m[2] || '', label: b || a };
        return { value: 100, suffix: '', label: p };
      });
      base.insight = s.lead || '';
    } else if (layout === 'so-sanh') {
      const mid = Math.ceil(kp.length / 2);
      base.left = { title: 'Hiện tại', items: kp.slice(0, mid) };
      base.right = { title: 'Đề xuất', items: kp.slice(mid).length ? kp.slice(mid) : kp.slice(0, mid) };
    } else if (layout === 'quy-trinh') {
      base.steps = (kp.length ? kp : [s.lead || 'Bước thực hiện']).slice(0, 5).map(p => {
        const [title, desc] = splitPair(p);
        return { title, desc };
      });
    } else if (layout === 'lo-trinh') {
      base.milestones = (kp.length ? kp : ['Giai đoạn 1: Khởi động']).slice(0, 5).map((p, k) => {
        const [when, rest] = splitPair(p);
        return rest ? { when, title: rest, desc: '' } : { when: `Mốc ${k + 1}`, title: when, desc: '' };
      });
    } else if (layout === 'bang') {
      base.headers = ['Hạng mục', 'Nội dung'];
      base.rows = (kp.length ? kp : ['Trọng tâm: Chi tiết']).slice(0, 6).map(p => splitPair(p));
    } else if (layout === 'bieu-do-cot') {
      base.bars = (kp.length ? kp : ['Mục 1: 40', 'Mục 2: 80']).slice(0, 6).map(p => {
        const [lbl, val] = splitPair(p);
        const num = Number(String(val || lbl).replace(/[^\d.-]/g, '')) || 50;
        return { label: lbl, value: num };
      });
      base.sideNote = s.lead || '';
    } else if (layout === 'bieu-do-duong') {
      base.points = (kp.length >= 2 ? kp : ['T1: 30', 'T2: 60', 'T3: 95']).slice(0, 10).map(p => {
        const [lbl, val] = splitPair(p);
        const num = Number(String(val || lbl).replace(/[^\d.-]/g, '')) || 50;
        return { label: lbl, value: num };
      });
      base.sideNote = s.lead || '';
    } else if (layout === 'bieu-do-tron') {
      base.slices = (kp.length ? kp : ['Phần chính: 60', 'Phần phụ: 40']).slice(0, 4).map(p => {
        const [lbl, val] = splitPair(p);
        const num = Number(String(val || lbl).replace(/[^\d.-]/g, '')) || 25;
        return { label: lbl, value: num };
      });
    } else if (layout === 'trich-dan') {
      base.quote = kp[0] || s.lead || s.title;
      base.author = kp[1] || 'Trích dẫn';
      base.role = kp[2] || '';
    } else if (layout === 'muc-luc' || layout === 'ba-the') {
      base.items = (kp.length ? kp : [s.lead || s.title]).slice(0, 5).map(p => {
        const [title, desc] = splitPair(p);
        return { title, desc };
      });
    } else {
      base.items = kp;
    }
    return base;
  });

  return {
    title: String(outline.title || 'Bài trình bày mới').trim(),
    subtitle: String(outline.subtitle || '').trim(),
    style: outline.recommendedStyle || skills.DEFAULT,
    slides,
  };
}

/** Chuyển dàn ý đã duyệt thành prompt chi tiết để AI dựng bộ slide khớp 100% cấu trúc. */
function outlineToAiPrompt(outline = {}, style) {
  const st = style || outline.recommendedStyle || '';
  const lines = (outline.slides || []).map((s, i) => {
    const pts = (s.keyPoints || []).map(p => `    + ${p}`).join('\n');
    return `${i + 1}. [${s.layout}] ${s.title}${s.lead ? ` — Dẫn: ${s.lead}` : ''}${pts ? '\n' + pts : ''}${s.notesHint ? `\n    + Ghi chú nói: ${s.notesHint}` : ''}`;
  }).join('\n');

  return `Hãy dựng bộ slide theo ĐÚNG dàn ý mà người dùng đã duyệt dưới đây:
- Tên bài: ${outline.title || 'Bài trình bày'}${outline.subtitle ? `\n- Mô tả: ${outline.subtitle}` : ''}${st ? `\n- Phong cách: ${st}` : ''}
- Tổng số slide: ${(outline.slides || []).length} (giữ đúng thứ tự, tiêu đề, bố cục l-… tương ứng và các ý chính bên dưới; viết đủ ghi chú người nói cho mỗi slide; xong nhớ chạy check_deck & view_slides).

Dàn ý chi tiết:
${lines}`;
}

module.exports = {
  buildOutlinePrompt,
  parseOutlineResponse,
  outlineToDeckSpec,
  outlineToAiPrompt,
};
