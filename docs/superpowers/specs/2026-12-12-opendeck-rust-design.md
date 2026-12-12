# OpenDeck viết lại bằng Rust: thiết kế

Ngày: 2026-12-12 · Trạng thái: chờ duyệt

## 1. Mục đích

Người dùng muốn **toàn bộ app viết bằng Rust**, kể cả giao diện, thay cho Electron + Node.js hiện nay (khoảng 11.000 dòng JS trong 59 file). Bản Rust phải có **đủ tính năng của bản hiện tại** trước khi thay thế nó. Không làm một bản rút gọn trước.

Người dùng đã chọn:
- **Giao diện gốc** (Iced hoặc Slint), không dùng HTML cho giao diện app.
- **Phạm vi:** làm đủ như bản hiện tại.

Lý do chuyển sang Rust (người dùng chọn cả bốn, ngang nhau):
- app nhẹ, mở nhanh;
- chạy nhanh, ổn định;
- bảo mật;
- cấu trúc gọn, dễ đóng góp.

Khi phải đánh đổi thì cân theo cả bốn. Không được hy sinh bảo mật để đổi lấy tốc độ.

## 2. Mục tiêu, không làm, phải tránh

**Mục tiêu**
- Mọi tính năng ở mục 5 chạy được trên Linux, Windows và macOS.
- **Định dạng gói slide giữ nguyên:** `deck.json`, `assets/config.js`, file HTML, `.zip`. Bộ slide làm bằng bản cũ mở được ở bản mới và ngược lại.
- Dữ liệu người dùng cũ dùng tiếp được: tài khoản AI, lịch sử trò chuyện, thư viện, video, khoá Blaze/Gamma.
- Cấu trúc Cargo workspace rõ ràng. Mỗi crate một trách nhiệm, có kiểm thử riêng.

**Không làm**
- Không đổi định dạng slide sang thứ khác ngoài HTML. Slide vẫn là trang HTML/CSS/JS do AI hoặc người viết.
- Không thêm tính năng mới trong lúc chuyển. Tính năng mới đợi bản Rust đủ tính năng rồi mới làm.
- **Bỏ bản web** (người dùng quyết). Không còn máy chủ web có đăng nhập thành viên và không gian riêng mỗi người. Trang khán giả mở qua QR vẫn giữ: đó là một phần của trình chiếu, không phải bản web.
- Slide không cần giống hệt Chrome. Chỉ cần hiện đúng trên webview của từng hệ điều hành (người dùng quyết). File xuất ra vẫn chụp bằng Chrome nên giống hệt bản cũ.

**Phải tránh**
- Bộ slide hiện ra khác bản cũ: sai phông tiếng Việt, mất dấu, hiệu ứng không chạy.
- Phá dữ liệu cũ của người dùng.
- Hai bản cùng sống quá lâu mà bản Rust mãi không đủ tính năng. Phải có mốc chốt: khi đủ thì bản Electron dừng nhận tính năng mới.

## 3. Ràng buộc kỹ thuật quan trọng

1. **Slide là HTML có JavaScript** (`deck.js`, hiệu ứng, biểu đồ). Muốn hiện slide thì cần một bộ máy dựng trang web. Không có bộ máy web nào viết thuần Rust mà đủ tốt:
   - Servo có phần JavaScript là SpiderMonkey (C++), và hỗ trợ CSS còn thiếu.
   - Vì vậy slide hiện trong **webview của hệ điều hành** qua crate `wry`: WebKitGTK trên Linux, WKWebView trên macOS, WebView2 trên Windows. Toàn bộ code của dự án là Rust, nhưng bộ máy dựng slide là của hệ điều hành.
2. **Trình sửa slide làm việc ngay trên slide:** chọn, kéo thả, căn chỉnh thông minh, sửa chữ tại chỗ. Bản hiện tại làm việc này bằng JS chạy trong khung slide (`src/ui/editor.js`, khoảng 1.200 dòng). Ở bản Rust, phần chạy trong webview viết bằng **Rust biên dịch ra WebAssembly** (crate `bridge`, dùng `web-sys`). Phần này nói chuyện với app qua IPC của `wry`. Không còn file JS nào do dự án tự viết.
3. **Chụp slide, xuất PDF/PPTX và xuất video** hiện dùng Chromium của Electron chạy ngầm. Webview hệ điều hành không chụp ngầm đáng tin được. Bản Rust điều khiển **Chrome ở chế độ không giao diện** qua giao thức DevTools (crate `chromiumoxide`). Nếu máy chưa có Chrome thì app tự tải `chrome-headless-shell` khi cần, giống cách tải `cloudflared` hiện nay. *(Quyết định của tôi: không còn Chromium đi kèm app thì đây là cách duy nhất chụp đúng như trình duyệt thật.)*
4. **Linux cần thư viện hệ thống** `libwebkit2gtk-4.1` và `gtk3` để chạy (bản dev để build). Máy hiện chưa có bản dev, cần `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev`. Máy có sẵn Rust 1.97, `ffmpeg`, `google-chrome`, còn trống khoảng 25 GB.
5. **Nhúng webview vào cửa sổ giao diện gốc** là chỗ rủi ro nhất. Trên Linux, `wry` nhúng làm cửa sổ con chỉ ổn trên X11; với Wayland phải đi qua GTK. Vì vậy có **giai đoạn 0: làm thử** trước khi chọn hẳn Iced hay Slint (mục 6).

## 4. Các hướng đã cân nhắc

| Hướng | Được | Mất | Kết luận |
|---|---|---|---|
| Tauri (giữ giao diện HTML, lõi Rust) | Nhanh nhất, giữ nguyên giao diện | Giao diện vẫn là HTML/JS | Người dùng không chọn |
| Dioxus (giao diện viết bằng Rust, hiện qua webview) | Giữ được CSS hiện có, nhúng slide dễ | Giao diện vẫn chạy trong webview | Người dùng không chọn |
| **Iced hoặc Slint, slide trong webview con** | Giao diện gốc đúng ý người dùng, app nhẹ | Phải thiết kế lại mọi màn; nhúng webview có rủi ro | **Đã chọn** |
| GPUI | Rất nhanh | Ít tài liệu, nhúng webview khó nhất | Loại |

**Iced hay Slint:** chọn ở giai đoạn 0 theo kết quả làm thử.
- Nghiêng về **Iced**: giấy phép MIT, thuần Rust, dựng chữ tiếng Việt tốt nhờ `cosmic-text`.
- Slint tốt hơn nếu cần trình thiết kế giao diện trực quan, nhưng giấy phép có điều kiện (GPLv3, hoặc bản miễn phí phải ghi công).

## 5. Tính năng phải có (đối chiếu bản hiện tại)

| Nhóm | Tính năng | Code JS hiện tại |
|---|---|---|
| Màn chính | Ô mô tả + đính kèm + nút chọn AI (bảng chọn) + Tạo slide; thư viện bộ slide và video; kéo thả `.zip`; thanh biểu tượng trái; xem trước slide với khay ghi chú; hướng dẫn lần đầu | `ui/home.*`, `ai-home.js`, `library.*`, `guide.*` |
| Trình sửa | Danh sách slide; chọn, kéo, đổi cỡ; căn chỉnh thông minh; sửa chữ tại chỗ; thuộc tính; nền, chuyển cảnh; khối dùng chung; hoàn tác/làm lại; khung lời đọc tự lưu; sửa HTML giữ nguyên định dạng | `ui/editor.*`, `lib/htmledit.js`, `deckedit.js`, `components.js` |
| Trợ lý AI | Claude/Codex CLI (đăng nhập, cài đặt), Gemini API; nhiều tài khoản; mô hình mặc định; lịch sử trò chuyện; công cụ sửa slide qua MCP; đính kèm PDF, Word, ảnh; kỹ năng; giữ ngữ cảnh khi đổi AI | `ai/*` |
| Gamma | Khoá, tuỳ chọn mặc định, tạo, theo dõi, tải PPTX/PDF | `gamma.js` |
| Trình chiếu | Hai màn hình, màn người trình bày (ghi chú, slide kế, giờ, đếm ngược), lưới slide, đen/trắng, phím tắt, hiện từng bước, laser/bút vẽ | `ui/presenter.*`, `audience.html`, `slideview.js`, `lib/keys.js`, `displays.js` |
| Khán giả | Máy chủ LAN, QR trên màn chiếu, trang xem, hỏi đáp, cảm xúc, bình chọn, đường hầm Cloudflare, xuất hỏi đáp | `lib/remote.js`, `tunnel.js`, `qrcode.js` |
| Xuất | PDF, PPTX (nền ảnh + ô chữ thật + ghi chú), HTML, `.zip` | `export/*` |
| Video | Lời đọc bằng AI, giọng Blaze, kế hoạch thời lượng/phụ đề, dựng theo đồng hồ ảo + ffmpeg, trình chỉnh video (đang làm ở phiên khác) | `video/*`, `ui/video.js`, `vedit.*` |
| Đóng gói | Bản cài cho macOS, Windows, Linux; tự build trên CI | `package.json`, CI |

**Bản web (`web/*`) bị bỏ.** Vì vậy cũng không làm crate `web` và không chuyển tài khoản bản web.

## 6. Cấu trúc dự án

Dự án nằm trong thư mục `opendeck-rs/` ở chính repo này, trên một nhánh riêng. Bản Electron vẫn chạy song song cho tới khi bản Rust đủ tính năng. *(Quyết định của tôi.)*

```
opendeck-rs/
  Cargo.toml                 # workspace
  crates/
    deck/        # mô hình bộ slide; đọc deck.json/config.js; sửa HTML giữ nguyên định dạng (html5ever thay parse5); thư viện, zip
    present/     # trạng thái trình chiếu, phím tắt, chọn màn hình, hiện từng bước
    remote/      # máy chủ khán giả (axum), QR, cloudflared, hỏi đáp/bình chọn
    ai/          # tài khoản, chạy Claude/Codex CLI, Gemini, MCP (rmcp), lịch sử, kỹ năng, đính kèm
    gamma/       # API Gamma
    capture/     # Chrome không giao diện: ảnh thu nhỏ, PDF, PPTX, khung hình video
    video/       # lời đọc, Blaze TTS, kế hoạch, ffmpeg
    bridge/      # Rust → WASM, chạy trong webview của slide: chọn/kéo/căn chỉnh/sửa chữ, báo về app
    app/         # giao diện gốc (Iced hoặc Slint): màn chính, trình sửa, người trình bày, cài đặt; nhúng webview (wry)
  assets/        # phông, biểu tượng, mẫu slide
  tests/         # kiểm thử tích hợp, bộ slide mẫu
```

Quy tắc phụ thuộc giữa các crate:
- `deck` không phụ thuộc crate nào khác.
- `app` chỉ ghép các crate khác lại, không chứa logic nghiệp vụ.
- Lỗi dùng `thiserror` trong thư viện, `anyhow` ở `app`.
- Chạy bất đồng bộ bằng `tokio`.

## 7. Thứ tự làm

Mỗi giai đoạn kết thúc bằng một bản chạy được và kiểm thử đạt.

0. **Làm thử (vứt đi được):**
   - một cửa sổ Iced và một cửa sổ Slint, mỗi cái nhúng một webview hiện slide mẫu;
   - đổi cỡ đúng; chữ tiếng Việt đúng; một cửa sổ toàn màn hình trên màn thứ hai;
   - `bridge` (WASM) báo được phần tử được bấm về app.

   Chạy trên Linux (X11 và Wayland), Windows, macOS. Người dùng có máy Windows và macOS để thử. Kết quả quyết định Iced hay Slint.

   **Nếu nhúng webview không ổn trên Wayland:** Linux tạm chạy qua X11/XWayland (người dùng chấp nhận). Chỉ khi cả Iced và Slint đều không nhúng được trên Windows hoặc macOS thì mới quay lại hỏi người dùng.
1. `deck` + `capture`: đọc, sửa, lưu bộ slide; ảnh thu nhỏ. Kiểm thử bằng chính bộ test hiện có (`test/lib.test.js` chuyển sang Rust).
2. `present` + `remote` + phần trình chiếu của `app`: màn chính tối giản, trình chiếu hai màn, màn người trình bày, QR khán giả.
3. Trình sửa (`app` + `bridge`).
4. `ai` + `gamma` + phần AI của màn chính và trình sửa.
5. Xuất (PDF, PPTX, HTML, zip) + `video`.
6. Đóng gói, CI, kiểm thử so sánh hình slide trên ba hệ điều hành.
7. **Chốt:** bản Rust thay bản Electron. Viết hướng dẫn chuyển dữ liệu.

## 8. Các quyết định tôi tự đặt (người dùng xem lại)

- **"Không còn JS tự viết" áp dụng chặt** cho mọi code do dự án viết, đúng ý "toàn bộ bằng Rust". Phần JS hiện có đều chuyển sang Rust → WASM trong crate `bridge`:
  - khung chiếu slide có chuyển cảnh (`slideview.js`);
  - đồng hồ ảo khi xuất video (`video/clock.js`);
  - trang khán giả mở trên điện thoại.

  Riêng `deck.js` và JS trong chính bộ slide là nội dung của người dùng, nên giữ nguyên.
- **Claude và Codex CLI không cần Node nữa:**
  - Claude Code đã có bản cài gốc, không cần npm.
  - Codex CLI vốn viết bằng Rust và có file chạy sẵn.

  App tải bản gốc cho từng hệ điều hành thay cho `npm install -g`. Không còn mẹo `ELECTRON_RUN_AS_NODE`.
- **Danh sách tính năng chốt** là bảng ở mục 5 tại thời điểm bắt đầu giai đoạn 0, cộng trình chỉnh video khi phiên kia làm xong. Tính năng mới sau đó được ghi vào hàng chờ, chỉ làm cho bản Rust sau khi chốt (bước 7).
- **Dữ liệu người dùng:** lần đầu chạy, bản Rust **chép** dữ liệu từ thư mục của Electron sang thư mục riêng của nó. Dữ liệu cũ giữ nguyên, không ghi chung một thư mục, nên hai bản chạy song song không giẫm lên nhau. Gói `.hpdeck` (đuôi file của bản do người đóng góp làm) được đọc như `.zip`.

## 9. Phần để người làm tự quyết

- Kiến trúc trạng thái trong `app` (kiểu Elm của Iced, hoặc model của Slint).
- Thư viện cụ thể cho QR, zip, docx/pdf khi đọc đính kèm.
- Cách tổ chức kiểm thử giao diện. Đề xuất: chụp màn hình so sánh, giống `selftest.js` hiện nay.

## 10. Câu hỏi còn mở

Không còn. Các câu đã được người dùng trả lời ngày 2026-12-12:
- bỏ bản web;
- lý do chuyển sang Rust: cả bốn;
- slide đúng trên webview là được;
- Linux chạy X11 nếu Wayland không ổn;
- có máy Windows/macOS để thử, việc ký ứng dụng tính sau.
