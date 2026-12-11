// Tạo Prompt chuẩn cho Web AI miễn phí (ChatGPT / Gemini / Claude Web) và bóc kết quả dán ngược vào OpenDeck.
'use strict';
const { LAYOUTS, markdownToDeckSpec } = require('./render16');
const skills = require('./skills');

function buildWebPrompt({ text, style, skillGuides = [], attachments = [] }) {
  const styleList = skills.list();
  const chosenStyle = style && styleList.find(s => s.id === style);
  const styleDesc = chosenStyle
    ? `Phong cách đã chọn: "${chosenStyle.id}" (${chosenStyle.label} — ${chosenStyle.desc}).`
    : `Phong cách: hãy chọn 1 mã phù hợp nhất trong [${styleList.map(s => `"${s.id}" (${s.label})`).join(', ')}].`;

  const layoutLines = LAYOUTS.map(l => `- "${l.id}": ${l.desc}`).join('\n');
  const skillBlock = skillGuides.length
    ? `\n## Yêu cầu kỹ năng chuyên sâu\n${skillGuides.map(g => `### ${g.name}\n${g.guide.slice(0, 2500)}`).join('\n\n')}\n`
    : '';
  const attachBlock = attachments.length
    ? `\n## Tài liệu đính kèm (chỉ dùng số liệu thật từ đây, không bịa)\n${attachments.map(a => `### ${a.name}\n${String(a.text || '').slice(0, 6000)}`).join('\n\n')}\n`
    : '';

  return `Bạn là chuyên gia thiết kế bài trình bày cho phần mềm OpenDeck.
Hãy tạo nội dung bài trình bày theo yêu cầu bên dưới và TRẢ VỀ DUY NHẤT MỘT KHỐI MÃ JSON (\`\`\`json ... \`\`\`) đúng cấu trúc sau để phần mềm tự dựng thành slide HTML 1920×1080:

## Yêu cầu người dùng
${String(text || 'Tạo bài trình bày chuyên nghiệp 8–10 slide').trim()}

## Phong cách & Nguyên tắc nội dung
- ${styleDesc}
- Ngôn ngữ: tiếng Việt ngắn gọn, tự nhiên; mỗi slide CHỈ 1 thông điệp; tiêu đề nên nêu thẳng kết luận (có thể dùng *từ nhấn* để tô màu chữ nhấn).
- Chữ trên mỗi slide cô đọng (tối đa ~40 từ), không nhồi chữ; đa dạng bố cục giữa các slide liên tiếp.
- Mỗi slide phải có trường "notes" (2–4 câu lời thoại cho người trình bày).

## 16 mã bố cục hỗ trợ ("layout")
${layoutLines}

## Mẫu JSON chuẩn
\`\`\`json
{
  "title": "Tên bài trình bày",
  "subtitle": "Dòng mô tả ngắn",
  "org": "Đơn vị trình bày",
  "style": "${chosenStyle ? chosenStyle.id : 'hien-dai'}",
  "slides": [
    { "layout": "bia", "title": "Tiêu đề *ấn tượng*", "lead": "Mô tả 1 câu", "notes": "Lời chào mở đầu..." },
    { "layout": "muc-luc", "title": "Nội dung *trình bày*", "items": [{ "title": "Phần 1", "desc": "Tóm tắt ngắn" }], "notes": "..." },
    { "layout": "ba-the", "kicker": "I. Trọng tâm", "title": "Ba trụ cột *tăng trưởng*", "lead": "Câu dẫn ngắn", "items": [{ "icon": "target", "title": "Ý 1", "desc": "Giải thích 1–2 dòng" }], "notes": "..." },
    { "layout": "so-lieu", "title": "Kết quả *nổi bật*", "stats": [{ "value": 98.5, "suffix": "%", "label": "Hài lòng" }], "insight": "Nhận xét rút ra", "notes": "..." },
    { "layout": "so-sanh", "title": "Cách mới *nhanh hơn*", "left": { "title": "Hiện tại", "items": ["Điểm yếu 1"] }, "right": { "title": "Đề xuất", "items": ["Lợi ích 1"] }, "notes": "..." },
    { "layout": "bieu-do-cot", "title": "Tăng trưởng *4 quý*", "bars": [{ "label": "Q1", "value": 120 }, { "label": "Q4", "value": 360, "hot": true }], "highlightNumber": 3, "highlightSuffix": "lần", "sideNote": "Giải thích ngắn", "notes": "..." },
    { "layout": "lo-trinh", "title": "Lộ trình *triển khai*", "milestones": [{ "when": "Tháng 1", "title": "Thử nghiệm", "desc": "Kết quả đạt" }], "notes": "..." },
    { "layout": "bang", "title": "So sánh *phương án*", "headers": ["Phương án", "Chi phí", "Thời gian"], "rows": [["A", "Thấp", "6 tháng"], ["B", "Cân bằng", "3 tháng"]], "highlightRow": 1, "notes": "..." },
    { "layout": "cam-on", "title": "Trân trọng *cảm ơn!*", "lead": "Mời quý vị đặt câu hỏi", "notes": "..." }
  ]
}
\`\`\`${skillBlock}${attachBlock}
Hãy trả về DUY NHẤT khối \`\`\`json ... \`\`\` hoàn chỉnh.`;
}

function stripTrailingCommas(jsonText) {
  return jsonText.replace(/,\s*([}\]])/g, '$1');
}

function tryParseJson(candidate) {
  try { return JSON.parse(candidate); } catch {}
  try { return JSON.parse(stripTrailingCommas(candidate)); } catch {}
  return null;
}

function normalizeSlide(s) {
  if (!s || typeof s !== 'object') return { layout: 'tuyen-bo', title: String(s || '') };
  const out = { ...s };
  if (!out.layout && out.type) out.layout = out.type;
  if (!out.title && out.heading) out.title = out.heading;
  if (!out.items && Array.isArray(out.bullets)) out.items = out.bullets;
  if (!out.stats && Array.isArray(out.metrics)) out.stats = out.metrics;
  if (!out.stats && Array.isArray(out.numbers)) out.stats = out.numbers;
  if (!out.bars && Array.isArray(out.columns)) out.bars = out.columns;
  return out;
}

function parseWebResponse(rawText) {
  const txt = String(rawText || '').trim();
  if (!txt) throw new Error('Bạn chưa dán kết quả vào ô.');

  // 1. Tìm khối ```json ... ``` hoặc ``` ... ```
  const fences = [...txt.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (const cand of fences) {
    const j = tryParseJson(cand);
    if (j && Array.isArray(j.slides) && j.slides.length) {
      const slides = j.slides.map(normalizeSlide);
      return {
        spec: { ...j, slides },
        format: 'json',
        slideCount: slides.length,
        layoutsUsed: [...new Set(slides.map(s => s.layout || 'tuyen-bo'))],
      };
    }
  }

  // 2. Tìm đối tượng JSON { ... } trực tiếp nếu Web AI không bọc ```
  const first = txt.indexOf('{'), last = txt.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const j = tryParseJson(txt.slice(first, last + 1));
    if (j && Array.isArray(j.slides) && j.slides.length) {
      const slides = j.slides.map(normalizeSlide);
      return {
        spec: { ...j, slides },
        format: 'json',
        slideCount: slides.length,
        layoutsUsed: [...new Set(slides.map(s => s.layout || 'tuyen-bo'))],
      };
    }
  }

  // 3. Fallback Markdown
  const spec = markdownToDeckSpec(txt);
  return {
    spec,
    format: 'markdown',
    slideCount: spec.slides.length,
    layoutsUsed: [...new Set(spec.slides.map(s => s.layout || 'tuyen-bo'))],
  };
}

module.exports = { buildWebPrompt, parseWebResponse };
