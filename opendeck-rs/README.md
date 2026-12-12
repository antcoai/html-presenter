# OpenDeck (bản Rust)

Mở bộ slide HTML (thư mục có `deck.json` hoặc `assets/config.js`, hoặc file `.zip` / `.hpdeck`), xem ghi chú và trình chiếu hai màn hình.
- Giao diện gốc dùng Iced.
- Slide hiển thị trong webview của hệ điều hành (wry; WebKitGTK trên Linux).
- Phần chạy trong slide là Rust biên dịch ra WebAssembly (`crates/bridge`).

## Cấu trúc

| Crate | Việc |
|---|---|
| `crates/deck` | Đọc gói slide, giải nén zip an toàn, danh sách mở gần đây |
| `crates/present` | Trạng thái buổi chiếu: chuyển slide, màn đen/trắng, đồng hồ, phím tắt |
| `crates/bridge` | Rust → WASM chạy trong slide: chuyển phím và bấm chuột về app |
| `crates/app` | App `opendeck`: giao diện Iced, webview, cửa sổ chiếu |
| `spike/` | Bản thử Iced và Slint, cùng kết quả so sánh (`spike/KET-QUA.md`) |

## Dựng trên Linux

Cần các gói dev: `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev`. Cần Rust bản ổn định, target `wasm32-unknown-unknown` và `wasm-bindgen-cli` cùng phiên bản với `wasm-bindgen` trong `Cargo.lock`.

```
scripts/build-bridge.sh                 # dựng WASM, được nhúng vào file chạy
cargo run --release -p opendeck -- <thư mục gói | file.zip>
cargo deb -p opendeck                   # tạo target/debian/opendeck_*.deb (cần cargo-deb)
cargo test --workspace
```

Tự kiểm tra có chụp màn hình: `scripts/selftest-app.sh target/release/opendeck <gói> <thư mục ảnh>`. Nên chạy trên màn hình ảo (Xvfb) để không đè lên màn hình thật.

## Phím khi trình chiếu

| Phím | Việc |
|---|---|
| → ↓ PageDown Space Enter N | Slide sau |
| ← ↑ PageUp Backspace P | Slide trước |
| Home / End | Slide đầu / cuối |
| Số rồi Enter | Nhảy tới slide |
| B . / W , | Màn đen / màn trắng |
| R | Chạy lại hiệu ứng |
| T | Dừng / chạy đồng hồ |
| S | Đảo màn chiếu sang màn kia (khi có 2 màn) |
| Esc | Kết thúc |

Khi không chiếu: ↑/↓ chọn slide, F5 bắt đầu chiếu.
