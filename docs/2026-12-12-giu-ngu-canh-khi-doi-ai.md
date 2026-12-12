# Giữ ngữ cảnh khi đổi qua lại Claude / ChatGPT / Gemini

Ngày: 2026-12-12 · Trạng thái: **đã làm P2** (kế hoạch: docs/superpowers/plans/2026-12-12-giu-ngu-canh.md)

## 1. Mục tiêu

Người dùng đổi AI giữa chừng (tự chọn, hoặc app tự chuyển khi hết lượt) mà AI mới vẫn:

- biết đã bàn gì, người dùng muốn gì (chủ đề, người nghe, giọng văn, màu, những điều đã từ chối);
- biết **đã làm gì** trên bộ slide, ở slide nào, kết quả ra sao;
- tiếp tục **bằng hành động** (gọi công cụ sửa slide), không chỉ trả lời bằng chữ;
- không phải đọc lại hết, không tốn lượt vô ích.

Không làm: đồng bộ "phiên" riêng của từng nhà cung cấp (mỗi nhà một kiểu, không chuyển qua nhau được).

## 2. Hiện trạng (mã trong `src/ai/`)

| Phần | Đang làm | Chỗ hở |
|---|---|---|
| Lưu lịch sử | App tự giữ (`history.js`), mỗi bộ slide một "sổ" nhiều cuộc trò chuyện. CLI chạy `--no-session-persistence` / `--ephemeral`. | Tốt, đây là nền đúng. |
| Gửi ngữ cảnh | Mỗi lượt dựng lại thành chữ (`transcript()`): 40.000 ký tự gần nhất giữ nguyên, 8.000 ký tự tiếp theo cắt còn 300 ký tự/tin, xa hơn thì **bỏ**. | Trò chuyện dài thì quên yêu cầu ban đầu ("tông xanh", "cho ban giám đốc"). Cắt theo ký tự nên có thể cắt giữa ý. |
| Hành động đã làm | Chỉ còn nhãn: `[đã làm: Sửa slide 3 · Thêm slide 4–6]`. | AI sau không biết đã sửa **gì**, vì sao, công cụ nào lỗi. |
| Hành động bắt buộc | Lời dặn hệ thống + bộ công cụ chung (MCP cho Claude/ChatGPT, function calling cho Gemini). | Không có gì kiểm tra lượt "chỉ nói mà không làm". |
| Suy luận (reasoning) | Claude: không bật. ChatGPT: bỏ qua mục `reasoning`. Gemini: lọc `thought`. | Người dùng không thấy AI đang nghĩ gì; nếu sau này hiện thì không được trộn vào ngữ cảnh. |
| Đổi AI | Tin trước ghi `provider`, nhưng ngữ cảnh gửi đi không nói "lượt trước do AI khác làm". | AI mới có thể nhận nhầm lời AI cũ là của mình nhưng không hiểu vì sao làm vậy. |

## 3. Kiến trúc đề xuất: "ngữ cảnh nhiều tầng", do app giữ

Mỗi lượt, bất kể AI nào, app dựng cùng một gói ngữ cảnh theo thứ tự cố định:

```
[Tầng 0] Lời dặn hệ thống (như nay)
[Tầng 1] Bản tóm tắt yêu cầu của bộ slide (deck brief) ← mới, bền, không bao giờ bị cắt
[Tầng 2] Tóm tắt các lượt cũ ← mới, thay cho việc cắt/bỏ
[Tầng 3] Các lượt gần đây nguyên văn + nhật ký hành động có cấu trúc ← nâng cấp
[Tầng 4] Hiện trạng bộ slide (dàn ý gọn) ← mới, đỡ một lần gọi get_deck
[Tầng 5] (tuỳ chọn) Đoạn tài liệu / tin cũ tìm lại theo nghĩa ← vector, xem §5
Yêu cầu mới + lời giao việc
```

### Tầng 1: bản tóm tắt yêu cầu (deck brief)
- Lưu trong sổ của bộ slide: `{ muc_tieu, nguoi_nghe, giong, mau_sac, rang_buoc[], da_quyet[], da_tu_choi[], can_dien[] }`.
- AI tự cập nhật qua công cụ mới `update_brief` (thêm hoặc sửa từng mục) mỗi khi người dùng nói điều có giá trị lâu dài. Lời dặn hệ thống thêm một dòng yêu cầu việc này.
- Người dùng xem và sửa được trong cột trợ lý ("AI đang nhớ: …"). Đây là chỗ minh bạch, kiểu "Memory" của ChatGPT.
- Gửi kèm **mọi** lượt, tối đa khoảng 2.000 ký tự.

### Tầng 2: tóm tắt lượt cũ
- Khi lịch sử vượt ngân sách (vd 30.000 ký tự), app nhờ chính AI đang dùng tóm tắt phần cũ thành ≤ 1.500 ký tự (dùng `ask()` đã có, không cho công cụ). Lưu tóm tắt vào sổ kèm mốc "đã tóm tới tin số N".
- Tóm tắt dồn dần: lần sau tóm "tóm tắt cũ + các tin mới bị đẩy ra", không tóm lại từ đầu.
- Tóm tắt lỗi hoặc hết lượt thì quay về cách cắt như hiện nay. Không bao giờ chặn lượt chính.

### Tầng 3: nhật ký hành động có cấu trúc
Mỗi lần gọi công cụ, lưu thêm (đã có `parts`, chỉ cần thêm trường):

```json
{ "t": "tool", "name": "edit_slide", "slides": [3], "summary": "đổi tiêu đề thành 'Doanh thu tăng 30%'", "ok": true, "by": "gemini" }
```

- `summary` lấy tự động từ tham số (tiêu đề mới, số slide thêm/xoá, biến màu đổi…), **không** lưu cả HTML.
- Khi dựng ngữ cảnh: `[Gemini đã làm: slide 3, đổi tiêu đề…; slide 5, thêm biểu đồ cột (lỗi: chữ tràn, đã sửa)]`.
- Lượt bị hoàn tác thì ghi rõ để AI không làm lại điều người dùng đã bỏ.

### Tầng 4: hiện trạng bộ slide
- Dàn ý gọn: số slide, tiêu đề, slide nào chưa có ghi chú, các slide vừa đổi kể từ lượt trước. Khoảng ≤ 1.500 ký tự.
- Lý do: lịch sử có thể lệch với bộ slide thật (người dùng sửa tay giữa chừng). Trạng thái thật luôn thắng lịch sử.

### Bàn giao khi đổi AI
Khi AI của lượt này khác lượt trước, thêm một dòng đầu gói:
`Lượt trước do Gemini làm. Bạn (Claude) tiếp quản: đọc bản tóm tắt yêu cầu và nhật ký hành động, đừng làm lại việc đã xong.`

## 4. Bắt AI trả về hành động, tách suy luận

- **Kiểm tra sau lượt.** Yêu cầu có dạng giao việc (có động từ sửa/thêm/đổi/làm…, hoặc kèm trang slide) mà lượt kết thúc **không có công cụ sửa nào chạy thành công** → tự nhắc lại một lần, cùng AI: "Bạn chưa thay đổi gì trên bộ slide. Hãy thực hiện bằng công cụ, hoặc nói rõ vì sao không làm được." Câu hỏi thuần (hỏi ý kiến, hỏi thông tin) thì không nhắc.
- **Lời dặn hệ thống** thêm: "Trả lời bằng hành động; chữ chỉ để tóm tắt việc đã làm hoặc hỏi lại khi thiếu thông tin."
- **Suy luận:** bắt sự kiện `reasoning` của ChatGPT, `thinking` của Claude, `thought` của Gemini thành loại `{ t: 'think' }`. Giao diện hiện dạng thu gọn "Đang nghĩ…". **Không** đưa vào ngữ cảnh lượt sau: mỗi nhà một định dạng, dài và tốn lượt.

## 5. Về "vector"

Dùng để tìm lại đúng đoạn cần trong tài liệu đính kèm dài, hoặc trong các cuộc trò chuyện cũ, thay vì gửi cả.

| Cách | Cần gì | Ưu | Nhược |
|---|---|---|---|
| A. Tìm theo từ khoá (BM25) | Không cần gì | Chạy offline, miễn phí, đủ tốt với tiếng Việt có dấu | Không bắt được từ đồng nghĩa |
| B. Vector bằng Gemini API (`gemini-embedding-001`) | Khoá Gemini | Chất lượng tốt, rẻ | Phải có khoá; gửi tài liệu ra ngoài |
| C. Vector bằng OpenAI API | Khoá OpenAI API | Chất lượng tốt | **Đăng nhập ChatGPT không dùng được**, phải có khoá API riêng, trả tiền |
| D. Vector chạy trên máy (mô hình đa ngôn ngữ nhỏ, ~100 MB) | Tải mô hình một lần | Offline, riêng tư, không tốn lượt | App nặng thêm; chậm hơn trên máy yếu |

Mức dùng hiện nay chưa cần vector: tài liệu đính kèm đã đọc theo từng đoạn bằng `read_attachment`, và lịch sử sẽ có tóm tắt ở Tầng 2. Đề xuất: **làm A trước**; bật B nếu người dùng có khoá Gemini; để D cho sau khi có số đo cho thấy cần.

## 5b. Trường hợp chỉ có ChatGPT (đăng nhập tài khoản, không có khoá API)

**Ràng buộc.** App gọi ChatGPT qua `codex exec` (Codex CLI 0.171 trên máy này). Chỉ có năm đường đưa thông tin vào:

| Đường | Dùng cho |
|---|---|
| Lời nhắn (stdin) | Gói ngữ cảnh các tầng 1–4 + yêu cầu mới |
| `developer_instructions` | Lời dặn hệ thống (tầng 0) |
| Công cụ MCP của app | AI **tự kéo** thêm thứ nó cần (slide, tài liệu, lịch sử cũ) |
| `-i <ảnh>` | Ảnh người dùng gửi kèm trong lượt này |
| `codex exec resume <id>` | Tiếp phiên cũ của chính ChatGPT (hiện tắt vì đang chạy `--ephemeral`) |

Không có khoá API thì **không tạo được vector** bằng OpenAI. Nếu cần tìm theo nghĩa thì dùng cách A hoặc D ở §5.

**Nguyên tắc: đẩy phần cốt lõi, để AI tự kéo phần còn lại.** Gửi tất cả mỗi lượt thì tốn và vẫn bị cắt. Chỉ gửi phần cốt lõi thì có thể sót. Nên làm cả hai:

1. **Đẩy (luôn gửi):** brief, tóm tắt lượt cũ, 3–6 lượt gần nhất nguyên văn, nhật ký hành động **kể từ lượt cuối ChatGPT làm**, dàn ý bộ slide, dòng bàn giao.
2. **Kéo (công cụ mới, AI gọi khi cần):**
   - `search_history(query)`: tìm theo từ khoá trong mọi tin cũ của bộ slide, kể cả phần đã bị tóm tắt;
   - `read_turn(n)`: đọc nguyên văn một lượt cũ, kèm nhật ký hành động của lượt đó;
   - `search_attachment(id, query)`: tìm đoạn trong tài liệu dài thay vì đọc tuần tự.

   Vì vậy không có thông tin nào **không với tới được**. Phần nào không nằm trong gói đẩy thì vẫn kéo được, và lời dặn hệ thống nói rõ điều này.

**Bảo đảm không sót: bảng kê ngữ cảnh (context manifest).** Trước mỗi lượt, app tự kiểm:

- mọi tin từ đầu cuộc trò chuyện hoặc nằm trong phần đã tóm tắt (có mốc), hoặc được gửi nguyên văn. Không có tin nào rơi vào khoảng giữa;
- mọi hành động từ sau lượt cuối của AI đang dùng đều có trong nhật ký gửi đi;
- brief được gửi đủ mọi mục;
- quá ngân sách thì rút gọn theo thứ tự cố định: lượt cũ nguyên văn → gộp vào tóm tắt. **Không bao giờ bỏ** brief, nhật ký hành động mới và yêu cầu hiện tại.

Bảng kê được lưu theo từng lượt (mã các tin đã gửi, mốc tóm tắt, số ký tự mỗi tầng). Khi có lỗi sẽ biết AI đã được gửi gì, và kiểm thử tự động kiểm được.

**Tiếp phiên của ChatGPT (`resume`): phương án tối ưu thêm, không làm nền.**

| | Không lưu phiên, gửi lại ngữ cảnh mỗi lượt (như nay) | Tiếp phiên + chỉ gửi phần mới |
|---|---|---|
| Đổi AI | Không vấn đề: app luôn là nguồn sự thật | Phải gửi phần đã thay đổi kể từ lần cuối ChatGPT nói (việc AI khác làm, người dùng sửa tay) |
| Chi tiết | Theo ngân sách | ChatGPT nhớ đủ chi tiết của chính nó |
| Rủi ro | Ít | Phiên trong `~/.codex` có thể mất hoặc bị nén; lưu nội dung ra đĩa ngoài sổ của app; lệch với bộ slide thật |

Đề xuất: giữ cách hiện nay làm nền. Nếu muốn, bật tiếp phiên cho ChatGPT như một lớp tăng tốc, kèm điều kiện: phiên lỗi hoặc không tìm thấy thì tự quay về gửi lại đầy đủ.

**Ép kết quả có cấu trúc.** `codex exec --output-schema` buộc câu trả lời cuối theo khuôn JSON, ví dụ `{ "tom_tat": "...", "can_nguoi_dung_dien": [...], "chua_lam_duoc": [...] }`. App dùng khuôn này để:
- biết chắc AI tự nhận chưa làm phần nào, và nhắc lại;
- cập nhật brief (`can_dien`) mà không phụ thuộc AI có nhớ gọi `update_brief` hay không.

Khuôn này chỉ áp cho ChatGPT. Claude và Gemini vẫn dùng chữ thường cộng công cụ.

**Cần thử trước khi làm:** công cụ MCP trả **ảnh** (`view_slides`, `view_attachment`) qua Codex có tới được mô hình không. Nếu không, ChatGPT không tự xem lại slide được, và phải chuyển sang gửi ảnh chụp slide bằng `-i` ở lượt nhắc kiểm tra.

## 6. Các phương án triển khai

| | Gồm | Công sức | Hiệu quả |
|---|---|---|---|
| **P1. Gọn** | Tầng 3 (nhật ký hành động) + bàn giao khi đổi AI + kiểm tra "chỉ nói không làm" | ~1–2 ngày | Giải quyết chuyện "AI mới không biết đã làm gì", hết cảnh chỉ trả lời chữ |
| **P2. Chuẩn (đề xuất)** | P1 + Tầng 1 (deck brief, người dùng xem/sửa được) + Tầng 2 (tóm tắt dồn dần) + Tầng 4 (hiện trạng) + công cụ kéo `search_history` / `read_turn` + bảng kê ngữ cảnh + hiện suy luận thu gọn | ~5–7 ngày | Trò chuyện dài, đổi AI nhiều lần vẫn nhớ yêu cầu gốc; ngữ cảnh gửi đi gọn và ổn định |
| **P3. Đầy đủ** | P2 + tìm lại theo nghĩa (§5 A+B, có thể D) trên tài liệu và trò chuyện cũ | thêm ~3–5 ngày | Cần khi tài liệu đính kèm rất dài hoặc làm nhiều bộ slide liên quan nhau |

Mình đề xuất **P2**: phần lớn lợi ích nằm ở brief + tóm tắt + nhật ký hành động. Vector chỉ đáng làm khi có số đo cho thấy cần.

## 7. Cách đo là đã giữ được ngữ cảnh

Thêm vào `test/e2e-connect.js` (AI giả, chạy được không cần mạng) và một bộ đánh giá thật chạy tay:

1. **Đổi AI giữa chừng:** lượt 1 Gemini đặt "tông xanh, cho ban giám đốc"; 25 lượt chen giữa; lượt 27 Claude làm slide mới → kiểm ngữ cảnh gửi đi vẫn có brief, và slide dùng đúng màu.
2. **Hoàn tác:** người dùng hoàn tác lượt đổi màu → AI sau không đổi lại.
3. **Hết lượt giữa chừng:** app tự chuyển AI → gói ngữ cảnh có dòng bàn giao.
4. **Chỉ nói không làm:** AI giả trả lời chữ cho yêu cầu sửa → app nhắc lại đúng một lần.
5. **Độ dài ngữ cảnh:** sau 100 lượt, gói gửi đi vẫn dưới ngân sách (vd 50.000 ký tự).
6. **Bộ đánh giá thật** (Claude / ChatGPT / Gemini thật, 10 kịch bản đổi AI): chấm "nhớ đúng yêu cầu gốc" và "có hành động" theo tỉ lệ, so trước và sau.

## 8. Việc cần chốt

1. Chọn P1 / P2 / P3.
2. Brief có cho người dùng **sửa tay** không, hay chỉ xem?
3. Vector: ý của bạn là tìm trong tài liệu / trò chuyện cũ (như §5), hay việc khác?
4. ChatGPT: có bật "tiếp phiên" (`resume`) làm lớp tăng tốc không, hay chỉ gửi lại ngữ cảnh mỗi lượt?
