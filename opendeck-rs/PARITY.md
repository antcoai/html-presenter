# Đối chiếu tính năng: bản Electron → bản Rust

Nguồn: `src/` của bản Electron (nhánh chính). Đánh dấu [x] khi bản Rust đã làm và đã thử. Mỗi mục ghi crate chịu trách nhiệm.
Ảnh mẫu của bản cũ (chụp trên màn ảo): home, thư viện, bộ slide đang mở, trình sửa, màn người trình bày.

## A. Khung app và trang chủ (crate `app`)
- [x] Thanh trên 36px `#fbfbfb`: logo chữ "OpenDeck", ẩn/hiện cột slide, ‹ ›, menu Tệp (Mở bộ slide…, Trang chủ, Hướng dẫn sử dụng), Chỉnh sửa, Tạo video, menu Xuất (PDF / PowerPoint / Một file HTML), + Mở thêm bộ slide (bộ có sẵn, Tải lên từ máy…), nút viền "Trình chiếu"
- [x] Rail trái 56px: Trang chủ, Slides, Videos, ? (hướng dẫn) ở đáy
- [x] Trang chủ: "Bạn muốn trình bày về điều gì?", ô AI (Đính kèm, chọn AI dạng menu, Tạo slide), kết quả Gamma, vùng kéo thả, "Bộ slide của tôi" (badge ZIP/HTML, Sửa lần cuối, số slide, × hai lần bấm → thùng rác/bỏ khỏi danh sách), "Chuẩn gói slide"
- [ ] Thư viện Slides, Videos ("Video của tôi": thẻ video Xem / Chỉnh sửa / Tải về / Xoá) _(còn: Chỉnh sửa video — làm cùng phần video)_
- [x] Bộ slide đang mở: cột ảnh thu nhỏ đánh số (bấm chọn, nhấp đúp chiếu), slide xem trước (nhấp đúp chiếu), khay "GHI CHÚ" xám, thanh trạng thái; phím ↑↓←→ PgUp PgDn Home End Enter
- [x] Ảnh thu nhỏ (crate `capture`), tự chụp lại sau khi sửa
- [x] Hướng dẫn 10 bước lần đầu (Bắt đầu / Tiếp / Quay lại / Bỏ qua / Xong)
- [x] Cửa sổ "Tài khoản AI" (Claude / ChatGPT / Gemini, mô hình mặc định, Gamma)
- [x] Menu ứng dụng / phím: Ctrl+O, mở gần đây, Ctrl+E, Ctrl+Shift+Enter, Ctrl+Enter, F5, Ctrl+Shift+S
- [x] Lưu prefs: recent (60), màn khán giả, swapped, notesSize, vị trí QR

## B. Trình chiếu (crate `present`, `app`, `bridge` stage)
- [x] Màn người trình bày tối `#1b1b1b`: thanh 52px (đồng hồ h:mm:ss, tạm dừng, đặt lại, đếm ngược 5–45 phút/Phút khác…, tên bài, giờ, Tương tác, Điện thoại / QR, Màn hình, Kết thúc trình chiếu)
- [x] Slide hiện tại (bấm = tiếp), lớp phủ "Màn chiếu đang đen/trắng", "Hết slide. Bấm tiếp để thoát.", "Tới slide N ↵"
- [x] Thanh công cụ: lưới (G), đen (B), trắng (W), chạy lại (R), đảo (Tab), laser (L), bút (D, 3 màu), xoá nét (C)
- [x] ‹ Slide n / N › + bước; cột phải "TIẾP THEO" + tên, "GHI CHÚ" A− A+; dải ảnh thu nhỏ dưới đáy; lưới "Tất cả slide"
- [x] Cửa sổ khán giả: chuyển cảnh fade/slide/zoom/push/wipe/iris, bước data-step, chuột trái/phải, ẩn con trỏ, laser/bút, cảm xúc bay, thẻ QR kéo được, Q&A, bình chọn
- [x] Hết slide → bấm tiếp lần nữa thì kết thúc và mở trình sửa ở slide đang chiếu
- [x] Chọn màn hình / đảo màn

## C. Điện thoại / QR (crate `remote`)
- [x] Máy chủ LAN + SSE, trang diễn giả `/?t=`, trang khán giả `/watch?k=`, cảm xúc, câu hỏi, bình chọn, xuất Q&A .md, mã QR, Cloudflare Tunnel (tải, bật/tắt, URL tuỳ chỉnh)

## D. Xuất (crate `capture`, `export`)
- [x] PDF (ảnh + lớp chữ ẩn), PPTX (nền ảnh + hộp chữ sửa được + ghi chú), một file HTML, lưu .zip; tiến độ, Dừng, Mở thư mục

## E. Trình sửa (crate `edit` + giao diện trong `app` + lớp chọn trong `bridge`)
- [ ] Tab Slide (nhân bản, xoá, kéo đổi thứ tự, Slide mới), tab Thành phần (Chữ, Ảnh, thư viện component) _(phía app xong; khung sửa trên slide đang ghép)_
- [ ] Khung sửa: chọn, chọn nhiều, kéo, đổi cỡ, sửa chữ tại chỗ, căn hít, đường gióng _(đang ghép từ nhánh rs-editor)_
- [ ] Thuộc tính: vị trí/kích thước, chữ, nền & viền, ảnh, component, nâng cao; chuyển động (xuất hiện, nhảy số, lặp); nhóm; khối dùng chung; thuộc tính slide (tiêu đề, chuyển cảnh, nền tối, chân trang, màu nền); tên bài _(đang ghép từ nhánh rs-editor)_
- [ ] Lời đọc · ghi chú tự lưu; hoàn tác/làm lại; phím tắt; Xem hiệu ứng (P) _(lời đọc tự lưu, hoàn tác/làm lại xong; Xem hiệu ứng nằm trong khung sửa đang ghép)_

## F. AI (crate `ai`, `gamma`)
- [x] Claude CLI / Codex CLI / Gemini API, cài CLI, đăng nhập mã thiết bị, khoá API, nhiều tài khoản, mô hình mặc định
- [x] Máy chủ MCP nội bộ + bộ công cụ slide, chặn script, hoàn tác cả lượt
- [x] Sổ ngữ cảnh theo bộ slide, nhiều cuộc trò chuyện, "AI đang nhớ", đính kèm (ảnh, pdf, docx, pptx, xlsx, txt…)
- [x] Ô Trợ lý AI trong trình sửa (nút nhanh, hàng đợi, Hoàn tác lượt này); Tạo slide mới từ trang chủ
- [x] Gamma: khoá, tuỳ chọn, tạo, theo dõi, tải về, mở

## G. Video (crate `video`) — làm sau cùng (bản Electron đang được sửa song song)
