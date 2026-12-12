# OpenDeck (Rust)

Đây là codebase chính. Bản Electron ở `~/html-presenter/src` chỉ dùng để đối chiếu, không thêm tính năng ở đó.

## Cấu trúc

| Crate | Vai trò |
|---|---|
| `app` | Giao diện Iced, nhiều cửa sổ. Slide hiển thị trong webview wry. |
| `bridge` | WASM chạy trong trang slide, đặt ở `window.__od`. |
| `deck` | Đọc và ghi gói slide. |
| `present` | Logic trình chiếu. |
| `remote` | Máy chủ cho điện thoại và QR. Module `remote::relay` dùng để nối máy chủ phòng. |
| `relay` | Máy chủ phòng `opendeck-relay`. Xem `crates/relay/README.md`. |
| `edit` | Sửa slide. |
| `ai` | Trợ lý AI. |
| `gamma` | Tạo slide bằng Gamma. |
| `capture`, `export` | Chụp ảnh slide và xuất file. |

## Build và test

```bash
export PATH=$HOME/.cargo/bin:$PATH PKG_CONFIG_PATH=$HOME/.local/devroot/usr/lib/x86_64-linux-gnu/pkgconfig:$HOME/.local/devroot/usr/share/pkgconfig CARGO_INCREMENTAL=0
bash scripts/build-bridge.sh      # WASM của bridge
cargo build -p opendeck
cargo test -p opendeck -p bridge -p remote -p relay
```

Chạy tự kiểm tra trên một Xvfb riêng, không bao giờ dùng DISPLAY=:0 (màn hình thật của người dùng):

```bash
DISPLAY=:<xvfb> bash scripts/selftest-app.sh target/debug/opendeck <thư mục deck> <thư mục ảnh>
```

Lệnh này in các dòng `MARK <bước>` và chụp ảnh PNG từng bước vào thư mục ảnh.

## Quy ước

- Giao diện, chú thích code và commit viết bằng tiếng Việt.
- Chỉ dùng font của Google Fonts (giấy phép OFL).
- Commit thường xuyên. Chỉ push khi người dùng yêu cầu.
