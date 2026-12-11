# Nhật ký thay đổi (Changelog)

Mọi thay đổi đáng chú ý của **HTML Presenter** được ghi lại tại đây theo định dạng [Keep a Changelog](https://keepachangelog.com/vi/1.1.0/).

---

## [1.1.1] - 2026-12-11

### Sửa lỗi (Fixed)

- **Sửa lỗi mã QR điều khiển LAN bị trắng/mờ (`src/ui/presenter.css`, `src/lib/qrcode.js`):** quy tắc CSS toàn cục `svg { stroke: currentColor; stroke-width: 1.9 }` trong giao diện màn người trình bày đã vô tình vẽ viền xám đè lên từng ô vuông nhỏ 1×1 của mã QR. Đã đặt `stroke: none; stroke-width: 0` cả trên `.qrBox svg` lẫn inline trong `qrSvg()` và tăng vùng đệm (quiet zone) lên chuẩn 4 ô để điện thoại quét mượt ngay.
- **Sửa lỗi workflow GitHub Actions (`.github/workflows/build.yml`):** bổ sung `-- --publish never` cho `electron-builder` khi build theo tag `v*`, tránh lỗi thiếu `GH_TOKEN` trước bước upload Release.

---

## [1.1.0] - 2026-12-11

Phiên bản nâng cấp lớn bổ sung **hỗ trợ hoàn chỉnh cho Windows x64**, loạt tính năng trình chiếu chuyên nghiệp (Xuất PDF, Đếm ngược, Mở từng ý `data-step`, Bút Laser & Vẽ chú thích, Điều khiển điện thoại qua mạng LAN/QR), nâng cấp trình chỉnh sửa kiểu Canva và quy trình build tự động đa nền tảng.

### Tính năng mới (Added)

- **Hỗ trợ & đóng gói chính thức cho Windows x64 (`dist:win`)**
  - Cấu hình `electron-builder` xuất đồng thời **bộ cài đặt NSIS** (`HTML Presenter Setup 1.1.0.exe`, cho phép chọn thư mục cài đặt, tạo shortcut Desktop & Start Menu) và **bản Portable chạy ngay** (`HTML Presenter-1.1.0-portable.exe`).
  - Hỗ trợ gói slide đuôi `.hpdeck` (bản chất là file `.zip`): đăng ký `fileAssociations` với hệ điều hành để nhấp đúp file `.hpdeck` là mở thẳng ứng dụng, kèm khóa đơn thực thể (`requestSingleInstanceLock` + `second-instance`) để không mở trùng cửa sổ.
  - Tách riêng lệnh mở thư mục gói (`Ctrl+O`) và mở file `.zip` / `.hpdeck` / `deck.json` (`Ctrl+Shift+O` và liên kết trực tiếp ở màn hình chính) phù hợp hành vi hộp thoại Windows.

- **Xuất PDF trực tiếp từ ứng dụng (`src/lib/pdfexport.js`)**
  - Nút **Xuất PDF** trên màn hình chính và menu `Tệp → Xuất PDF… (Ctrl+Shift+P)`.
  - Tự động kết xuất từng slide qua cửa sổ ẩn (kích hoạt trạng thái cuối `body.go` và toàn bộ bước `data-step`), đóng gói chuẩn PDF 1.4 (`1920×1080` → `1440×810 pt`, giữ nguyên font/hiệu ứng/độ sắc nét, không phụ thuộc thư viện ngoài), hiển thị tiến độ theo từng slide.

- **Đồng hồ đếm ngược (Countdown) trên màn người trình bày**
  - Nút cài đặt đồng hồ trên thanh trên cùng của màn người trình bày cho phép chọn **Đếm xuôi (mặc định)**, các mốc đặt sẵn (5, 10, 15, 20, 30, 45 phút) hoặc nhập số phút tùy chỉnh.
  - Tự động đổi màu vàng cảnh báo khi còn ≤ 20% (hoặc ≤ 2 phút) và màu đỏ kèm dấu âm khi quá giờ.

- **Mở từng ý trong cùng 1 slide (`data-step`)**
  - Giao thức `SlideView` (`src/ui/slideview.js`) nhận tổng số bước qua `{ deck: 'ready', steps }` và đồng bộ `{ deck: 'step', step }` mỗi lần bấm Next/Prev.
  - Màn người trình bày hiển thị chỉ số `Bước X/Y` ngay cạnh số trang; trình sửa hỗ trợ đặt trực tiếp thuộc tính `Bước hiện (data-step)` và luôn hiện rõ các phần tử khi đang thiết kế.

- **Bút Laser & Vẽ chú thích trực tiếp trên màn chiếu**
  - Thêm lớp `<canvas>` phủ riêng và điểm laser đỏ đồng bộ thời gian thực giữa **màn người trình bày** và **màn chiếu** mà **không ghi sửa vào file HTML gốc của slide**.
  - Phím tắt nhanh: `L` (Bút laser), `D` (Bút vẽ với 3 màu Đỏ / Vàng / Xanh lá), `C` (Xoá toàn bộ nét vẽ), `Esc` (tắt chế độ bút trước khi thoát chiếu). Tự xoá nét vẽ khi chuyển sang slide khác.

- **Điều khiển trình chiếu từ điện thoại qua mạng LAN kèm mã QR (`src/lib/qrcode.js`, `src/lib/remote.js`)**
  - Bộ sinh mã QR thuần Node.js (ISO/IEC 18004, Byte mode, ECC-L) và máy chủ HTTP/SSE nội bộ bảo vệ bằng token ngẫu nhiên theo phiên.
  - Nút **Điện thoại** trên màn người trình bày bật/tắt điều khiển LAN, hiện mã QR và số thiết bị đang kết nối; giao diện di động hỗ trợ vuốt/chạm chuyển slide & bước, xem ghi chú, đồng hồ đếm ngược/đếm xuôi, bật màn đen/trắng và chạy lại hiệu ứng.

- **Nâng cấp trình chỉnh sửa kiểu Canva (`src/ui/editor.*`)**
  - **Căn gióng thông minh (Smart Guides):** tự hút cạnh/tâm với khung slide và các phần tử xung quanh trong bán kính `8px` kèm đường gióng trực quan (giữ `Alt` để kéo tự do không hút).
  - **Quản lý thứ tự lớp (Z-index):** thêm nút `▲ Lên` / `▼ Xuống` và ô nhập `z-index` trong bảng thuộc tính (tự bổ sung `position: relative` khi phần tử đang là `static`).
  - **Ô chỉnh `data-step`:** đặt thứ tự xuất hiện theo từng bước bấm cho mọi phần tử ngay trong bảng thuộc tính.

- **CI/CD GitHub Actions (`.github/workflows/build.yml`)**
  - Tự động chạy `npm test` trên `ubuntu-latest` và `windows-latest` cho mọi push/PR vào `main`.
  - Tự động build gói cài đặt đa nền tảng (`windows-latest`, `macos-latest`, `ubuntu-latest`) khi tạo tag `v*` hoặc kích hoạt thủ công (`workflow_dispatch`), đồng thời phát hành lên GitHub Releases.

### Cải thiện & Sửa lỗi (Changed & Fixed)

- **Xuất `.zip` đa nền tảng dạng streaming (`src/lib/deckedit.js`):** thay thế `execFileSync('zip', ...)` (vốn chỉ có trên macOS/Linux) bằng bộ ghi PKZIP thuần Node.js hỗ trợ tên tệp tiếng Việt UTF-8 (cờ `0x0800`), loại trừ `.hp-backup` và `.DS_Store`, ghi trực tiếp từng file ra đĩa (`fs.writeSync`) để không ngốn RAM với gói slide có video dung lượng lớn.
- **Sửa lỗi đa màn hình & phóng to cửa sổ trên Windows (`src/main.js`):** tự động `unmaximize()` trước khi `setBounds()` khi mở hoặc hoán đổi màn hình chiếu ↔ người trình bày; gọi `setBounds()` hai lần trên `win32` để khắc phục sai lệch tỉ lệ DPI giữa các màn hình khác nhau; ẩn hoàn toàn thanh menu trên cửa sổ màn chiếu (`autoHideMenuBar: true`, `setMenu(null)`).
- **Cập nhật thông báo & phím tắt theo hệ điều hành (`src/ui/home.js`, `src/ui/presenter.js`):** hiển thị `Ctrl+Shift+Enter / F5`, `Ctrl+Enter` và gợi ý `Win+P → Mở rộng (Extend)` trên Windows mà vẫn giữ nguyên `⌘` và hướng dẫn macOS khi chạy trên Mac.
- **Tương thích ngược macOS, Linux & bản Web:** mọi nhánh xử lý dành riêng cho Windows được tách theo `process.platform`; bổ sung fallback an toàn trong `web/hp-web.js` cho chế độ chạy trình duyệt (`npm run web`).

### Kiểm thử (Testing)

- Cập nhật `test/lib.test.js` dùng `path.resolve(...)` để chạy đúng cả dấu phân cách `\` trên Windows lẫn `/` trên macOS/Linux.
- Bổ sung kiểm thử `exportZip` tên tệp tiếng Việt UTF-8 và loại trừ `.hp-backup` trong `test/deckedit.test.js`.
- Thêm bộ test `test/features.test.js` kiểm tra: sinh PDF 1.4 (`buildPdfFromJpegs`), ma trận & SVG mã QR (`qrMatrix`, `qrSvg`), ánh xạ phím `L`/`D`/`C` (`keyAction`), và xác thực token + điều khiển HTTP/SSE của `RemoteServer`.
- Kiểm tra toàn bộ giao diện qua chế độ chụp ảnh offscreen `HP_SHOT` trên file `.exe` đã đóng gói.

---

## [1.0.0] - 2026-12-11

Phiên bản phát hành đầu tiên của **HTML Presenter**:
- Trình chiếu slide HTML `1920×1080` hai màn hình (Màn chiếu toàn màn hình & Màn người trình bày có slide hiện tại, slide kế tiếp, ghi chú, đồng hồ bấm giờ, dải ảnh nhỏ và lưới chọn slide).
- Đọc gói slide theo chuẩn `deck.json` và tương thích ngược `assets/config.js` (`window.SLIDES`).
- Trình chỉnh sửa slide trực quan kiểu Canva lưu trực tiếp vào HTML gốc (với `parse5`), hoàn tác/làm lại, sao lưu `.hp-backup/`, thư viện component và chế độ chạy web qua `localhost` (`web/server.js`).
