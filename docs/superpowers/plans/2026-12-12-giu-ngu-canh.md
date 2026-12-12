# Giữ ngữ cảnh khi đổi AI (P2): kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Mục tiêu:** đổi giữa Claude, ChatGPT và Gemini không mất ngữ cảnh. Mỗi lượt gửi cùng một gói nhiều tầng, kèm bảng kê để biết chắc không sót. AI bị buộc hành động, phần suy luận được tách riêng.

**Kiến trúc:** module mới `src/ai/context.js` gồm các hàm thuần (dựng gói ngữ cảnh, bảng kê, tóm tắt hành động, tìm trong lịch sử, brief, nhận biết câu giao việc). `service.js` gọi các hàm này và lưu brief theo từng bộ slide, tóm tắt theo từng cuộc trò chuyện. `tools.js` thêm 3 công cụ: `update_brief`, `search_history`, `read_turn`.

**Công nghệ:** Node, `node:test`. Không thêm thư viện.

**Đặc tả:** `docs/2026-12-12-giu-ngu-canh-khi-doi-ai.md` (§3, §4, §5b, P2)

## Ràng buộc chung
- Lời hiện cho người dùng bằng tiếng Việt thường ngày. Lời gửi AI cũng bằng tiếng Việt.
- Brief tối đa ~2.000 ký tự; tóm tắt ≤ 1.500 ký tự; tầng nguyên văn 40.000 ký tự; dàn ý ≤ 1.500 ký tự.
- Brief, nhật ký hành động mới và yêu cầu hiện tại **không bao giờ bị bỏ**.
- Tóm tắt chạy ngầm sau lượt, lỗi thì bỏ qua. Không bao giờ chặn lượt chính.
- Nhắc "chỉ nói không làm" tối đa **1 lần** mỗi lượt.
- Suy luận (`think`) chỉ hiện trong giao diện, không đưa vào ngữ cảnh.
- Người dùng xem được brief và xoá được từng mục.

## Cần soi kỹ khi rà soát
1. Sổ cũ chưa có `brief` / `summary` → mở bình thường (đã có kiểm thử ở Task 2).
2. Câu hỏi thuần ("slide 3 nói gì?") → không bị nhắc làm (Task 1, `isTask`).
3. Tóm tắt lỗi hoặc hết lượt → lượt sau vẫn đủ ngữ cảnh nhờ dạng rút gọn và công cụ kéo (Task 3).
4. Tên công cụ lạ hoặc tham số hỏng → `actionSummary` không ném lỗi (Task 1).
5. Lượt bị hoàn tác → nhật ký ghi rõ để AI không làm lại (Task 1, kiểm thử `line`).

---

### Task 1: `src/ai/context.js` (hàm thuần) + kiểm thử
**Files:** tạo `src/ai/context.js`, `test/context.test.js`; sửa `src/ai/history.js` (`line()` dùng `p.sum`, `p.by`, bỏ `think`).
**Produces:**
- `actionSummary(name, input) → { slides: number[], sum: string }`
- `MUTATING: Set<string>`
- `isTask(text) → boolean`
- `emptyBrief()`, `applyBrief(brief, upd) → brief`, `briefText(brief) → string`
- `searchHistory(messages, query, limit=5) → [{ turn, text }]`, `turnOf(messages, n) → string`
- `buildContext({ messages, summary, brief, outline, provider, ask }) → { text, manifest }`; manifest = `{ summaryUpto, shortFrom, verbatimFrom, dropped, chars: {brief, summary, short, verbatim, outline}, covered }`

Kiểm thử: sổ 300 tin vẫn đủ brief và yêu cầu mới; `covered` đúng; có dòng bàn giao khi provider đổi; `isTask('Thêm slide về giá')` là true, `isTask('slide 3 nói gì?')` là false; `actionSummary('edit_slide', {slide:3, edits:[…]})` → slides [3].

### Task 2: service.js: lưu brief, tóm tắt, dựng gói, nhật ký, bàn giao, nhắc làm
**Files:** sửa `src/ai/history.js` (`openBook` giữ `brief`), `src/ai/service.js`, `src/ai/prompt.js` (thêm mục "Ghi nhớ" vào SYSTEM).
- Book có thêm `brief`; chat có thêm `summary: {text, upto}`; `store()` lưu cả hai.
- `turn()` dùng `buildContext`; tool-start lưu `p.sum`, `p.slides`, `p.by`.
- Sau lượt: nếu cần thì gọi `summarize(chat, account)` chạy ngầm qua `ask()`.
- Nhắc làm: lượt không lỗi, `isTask(text)`, và không có công cụ trong `MUTATING` chạy thành công → chạy lại một lần với lời nhắc.
- API mới: `brief` (lấy), `briefRemove(field|text)`. Phát sự kiện `{type:'brief'}`.

Kiểm thử (connect.test.js): đổi provider thì gói có brief + dòng bàn giao; AI giả chỉ nói chữ thì được nhắc đúng 1 lần; sổ cũ không có brief vẫn mở được.

### Task 3: công cụ `update_brief`, `search_history`, `read_turn`
**Files:** sửa `src/ai/tools.js` (ctx thêm `memory: { brief(), setBrief(upd), messages() }`).
Kiểm thử: gọi `update_brief` thì brief đổi và được lưu; `search_history('SAO-KIM')` tìm thấy tin cũ đã bị tóm tắt.

### Task 4: suy luận + giao diện
**Files:** `src/ai/run.js` (Codex `reasoning`, Claude `thinking` → `{type:'think'}`), `src/ai/gemini.js` (`thought` → think), `service.js` (gộp vào part `t:'think'`), `src/ui/ai.js` + `ai.css` (hiện think dạng thu gọn; mục "AI đang nhớ" có nút xoá từng mục).
Kiểm thử: các test trong `ai.test.js` cho `fromCodex` / `fromClaude` với sự kiện reasoning; e2e: mục nhớ hiện ra, xoá được.

### Task 5: chạy toàn bộ kiểm thử, build
`npm test`, `node test/e2e-connect.js`, `npm run dist:linux`.
