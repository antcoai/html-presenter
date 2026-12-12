# Bước 0: kết quả làm thử Iced và Slint (2026-12-12)

Máy thử: Ubuntu 24.04, phiên X11, một màn 2560×1440, Rust 1.97. Bộ slide mẫu 22 slide tiếng Việt.

Kịch bản tự chạy (`SPIKE_SELFTEST=1`, chạy bằng `scripts/shoot.sh`):
1. mở slide 1;
2. bấm vào tiêu đề trong slide; bridge WASM báo về app;
3. chuyển sang slide 4;
4. đổi cỡ cửa sổ 1280×800 → 1000×700;
5. bấm Trình chiếu (toàn màn hình);
6. thoát.

| Tiêu chí | Iced 0.14 | Slint 1.19 |
|---|---|---|
| Nhúng webview con (wry 0.58, X11) | Được | Được, nhưng phải đợi cửa sổ có handle mới gắn |
| Chữ tiếng Việt trong giao diện gốc | Đúng dấu | Đúng dấu |
| Slide trong webview (phông woff2, dấu) | Đúng | Đúng |
| Đổi cỡ: webview bám theo | Sạch | **Vẽ sót phần cũ** sau khi thu nhỏ, phải sửa thêm |
| Chiếu toàn màn hình | Được (2560×1440, không viền), phải bật sau khi cửa sổ mở xong | Được |
| IPC từ bridge (Rust → WASM trong slide) | Được: `<h1> Tên bài trình bày…` | Được |
| Build release (đã có cache phụ thuộc) | 38 s | 37 s |
| File chạy release, đã strip | **16,0 MB** | 20,3 MB |
| RAM tiến trình app (chưa tính tiến trình web của WebKit) | 285 MB | **198 MB** |
| Giấy phép | MIT | GPLv3, hoặc bản miễn phí phải ghi công |

So với Electron hiện tại: riêng file `electron` đã 224 MB, cả thư mục `dist` là 275 MB.

## Vấn đề gặp và cách xử lý
- **WebKitGTK dựng bằng DMA-BUF** gây lỗi X11 `GLXBadWindow`, bộ bắt lỗi của winit làm app dừng ngay. Gặp ở Slint. Xử lý: đặt `WEBKIT_DISABLE_DMABUF_RENDERER=1` trước khi khởi động GTK, đã cho vào cả hai bản.
- **Trên Linux, webview cần bơm vòng sự kiện GTK.** Gọi `gtk::main_iteration_do(false)` mỗi 16 ms.
- **WebView không chuyển được giữa các luồng (`!Send`).**
  - Ở Iced: giữ webview trong `thread_local` và gọi tới nó qua `window::run`.
  - Ở Slint: giữ trong `Rc<RefCell>`, vì vòng sự kiện chỉ chạy một luồng.
- **Không còn JS tự viết:** bridge viết bằng Rust, wasm-bindgen sinh ra `bridge.js` (≈15 KB) và `bridge_bg.wasm` (≈120 KB). Chỉ còn một dòng nối để nạp gói: `import(...).then(m => m.default())`.

## Chưa thử được
- **Wayland:** máy đang chạy X11. Theo thiết kế, Linux tạm chạy qua X11/XWayland nếu Wayland không ổn.
- **Windows và macOS:** cần máy của người dùng. Lệnh thử:

  ```
  cd opendeck-rs
  scripts/build-bridge.sh
  cargo run --release -p iced-view -- <gói slide>
  ```

- **Hai màn hình thật:** máy chỉ có một màn. Toàn màn hình đã thử trên màn chính.

## Kết luận: chọn **Iced**
- Đổi cỡ sạch ngay từ đầu. Đây là thao tác người dùng làm liên tục trong trình sửa và màn người trình bày.
- Giấy phép MIT, không ràng buộc phân phối, hợp với mục tiêu "dễ đóng góp".
- File chạy nhỏ hơn (16 MB).
- Slint dùng ít RAM hơn khoảng 90 MB, nhưng lỗi vẽ sót khi đổi cỡ phải tự sửa, và mô hình một luồng khó ghép với các tác vụ nền (AI, xuất video) hơn kiểu `Task` của Iced.
