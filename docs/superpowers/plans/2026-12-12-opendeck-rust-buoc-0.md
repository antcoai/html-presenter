# OpenDeck Rust: bước 0 (làm thử) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chứng minh được ba việc rủi ro nhất trước khi viết thật:
- giao diện gốc (Iced và Slint) nhúng được webview hiện slide HTML;
- chiếu được toàn màn hình;
- code Rust→WASM chạy trong slide báo được về app.

Sau đó chọn Iced hay Slint.

**Architecture:** Một Cargo workspace `opendeck-rs/`, chia ba phần.
- `spike/iced-view` và `spike/slint-view`: hai chương trình. Mỗi chương trình có một cột bên trái vẽ gốc (danh sách slide, nút Chiếu, ô báo phần tử vừa bấm) và một webview con `wry` hiện slide 16:9 bên phải.
- `crates/bridge`: Rust biên dịch sang `wasm32-unknown-unknown` bằng `wasm-bindgen`. App tiêm nó vào slide; khi bấm một phần tử, bridge gửi `{tag, text, rect}` về app qua `window.ipc.postMessage`.
- `crates/deck-mini`: đọc `deck.json` và `assets/config.js` (`window.SLIDES`) để lấy danh sách slide. Là mầm của crate `deck` sau này.

Slide được phục vụ qua custom protocol `deck://` của wry, đọc file từ thư mục gói.

**Tech Stack:** Rust 1.97, wry, tao/winit, iced, slint, wasm-bindgen, web-sys, serde_json. Trên Linux build với PKG_CONFIG_PATH trỏ vào `~/.local/devroot`, vì chưa cài gói dev hệ thống.

**Spec:** `docs/superpowers/specs/2026-12-12-opendeck-rust-design.md` (mục 3, 4, 7 bước 0)

## Global Constraints
- Không còn JS do dự án tự viết. Đoạn JS duy nhất được phép là lời gọi `import()` tối thiểu để nạp gói wasm-bindgen; nếu nạp được thẳng thì không dùng cả đoạn đó.
- Không sửa gì ngoài `opendeck-rs/`. Bản Electron vẫn chạy như cũ.
- Bộ slide thử: `/tmp/claude-1000/s/369824198760/scratchpad/bc/demo` (22 slide, có tiếng Việt).

## Review Focus
- Slide có chữ tiếng Việt và phông nhúng (woff2) phải hiện đúng dấu trong webview → mở slide 1 và chụp màn hình kiểm tra.
- Kéo đổi cỡ cửa sổ thì webview phải bám đúng vùng bên phải, slide giữ tỉ lệ 16:9 → chụp màn hình ở hai cỡ.
- Đường dẫn trong `deck://` có `..` thì phải bị từ chối, không đọc được file ngoài gói → có test.
- `config.js` có ghi chú nhiều dòng, dấu nháy kép, dấu nháy ngược → đọc đúng (có test).
- Chuyển slide liên tiếp nhanh không làm treo webview.

---

### Task 1: deck-mini: đọc gói slide, phục vụ file an toàn
**Files:** Create `opendeck-rs/Cargo.toml`, `opendeck-rs/crates/deck-mini/{Cargo.toml,src/lib.rs}`, `opendeck-rs/crates/deck-mini/tests/load.rs`
**Interfaces (Produces):**
- `pub struct Slide { pub file: String, pub title: String, pub notes: String }`
- `pub struct Deck { pub root: PathBuf, pub title: String, pub size: (u32,u32), pub slides: Vec<Slide> }`
- `pub fn load(root: &Path) -> Result<Deck, DeckError>`
- `pub fn resolve(root: &Path, url_path: &str) -> Option<PathBuf>`: trả None nếu đường dẫn thoát ra ngoài root.
- `pub fn mime(path: &Path) -> &'static str`

- [ ] Test `loads_demo`: `load(demo)` cho 22 slide, `size == (1920,1080)`, `slides[0].file` kết thúc bằng `.html`.
- [ ] Test `resolve_blocks_traversal`: `resolve(root, "../etc/passwd")` là None; `resolve(root, "assets/deck.css")` là Some.
- [ ] Test `config_js_parse`: chuỗi `window.SLIDES = [{file:"a.html", title:"Bìa", notes:"dòng 1\ndòng \"2\""}]` đọc đúng tiêu đề và ghi chú.
- [ ] Viết code. Đọc `config.js` bằng cách cắt phần mảng sau `window.SLIDES =` rồi chuyển literal JS sang JSON: đặt nháy cho khoá, bỏ dấu phẩy thừa. Dùng `json5` nếu đủ.
- [ ] `cargo test -p deck-mini` đạt → commit.

### Task 2: bridge (WASM): báo phần tử được bấm
**Files:** Create `opendeck-rs/crates/bridge/{Cargo.toml,src/lib.rs}`, `opendeck-rs/scripts/build-bridge.sh`
**Interfaces (Produces):** `#[wasm_bindgen(start)] fn start()`: gắn listener `click` lên document. Khi có click, gửi `window.ipc.postMessage(JSON {"kind":"pick","tag","text"(tối đa 80 ký tự),"x","y","w","h"})` và tô viền phần tử vừa chọn. Script build ra `opendeck-rs/target/bridge/{bridge.js,bridge_bg.wasm}` (wasm-bindgen `--target web`).
- [ ] `rustup target add wasm32-unknown-unknown`; cài `wasm-bindgen-cli` cùng phiên bản với crate.
- [ ] Viết code; `scripts/build-bridge.sh` chạy ra hai file → commit.

### Task 3: iced-view
**Files:** Create `opendeck-rs/spike/iced-view/{Cargo.toml,src/main.rs}`
- [ ] Cửa sổ 1280×800. Cột trái rộng 280 px gồm:
  - tiêu đề bộ slide;
  - danh sách slide (bấm để chuyển);
  - nút "Chiếu";
  - ô "Vừa chọn: …".
- [ ] Webview con dùng `wry::WebViewBuilder::build_as_child(&window_handle)`. Bounds = phần còn lại, slide 16:9 căn giữa. Cập nhật bounds khi cửa sổ đổi cỡ.
- [ ] Phục vụ `deck://localhost/<path>` qua `resolve` + `mime`. Khi tải trang slide, tiêm `<script type=module>` nạp `bridge.js` từ `deck://localhost/__bridge/`.
- [ ] Nhận IPC `pick` → cập nhật ô "Vừa chọn".
- [ ] "Chiếu": mở cửa sổ thứ hai toàn màn hình (màn thứ hai nếu có) với webview chiếm hết. Phím ←/→ chuyển slide, Esc thoát.
- [ ] Chạy với demo, chụp `iced-1.png` (cỡ 1280×800) và `iced-2.png` (cỡ 1000×700) → commit.

### Task 4: slint-view
Giống Task 3 nhưng dùng Slint: `.slint` inline qua `slint::slint!`, lấy handle cửa sổ bằng `window().window_handle()`. Chụp `slint-1.png` và `slint-2.png` → commit.

### Task 5: Đánh giá và chọn
**Files:** Create `opendeck-rs/spike/KET-QUA.md`
- [ ] Bảng so sánh Iced và Slint theo các tiêu chí:
  - nhúng webview được không (X11; Wayland nếu thử được);
  - đổi cỡ có bám đúng không;
  - chữ tiếng Việt trong giao diện gốc;
  - chiếu toàn màn hình;
  - IPC từ bridge;
  - thời gian build;
  - dung lượng file chạy (bản release);
  - RAM lúc chạy.
- [ ] Kết luận chọn một bên, kèm lý do → commit.
