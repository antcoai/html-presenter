# OpenDeck

Làm slide đẹp bằng AI, sửa ngay bằng chuột, trình chiếu với màn riêng cho người nói và tương tác khán giả thời gian thực. Chạy trên **Windows**, **macOS** và **Linux**.

![Sửa slide trong OpenDeck](docs/anh/sua-slide.png)

## Tính năng nổi bật

- **Tạo slide bằng AI (6 phong cách & 23 kỹ năng):** Dựng bài trình bày từ mô tả hoặc đính kèm PDF, Word, PowerPoint, Excel, ảnh; hỗ trợ kiểm tra thẩm mỹ tự động và dùng thêm skill Claude/Codex riêng của bạn.
- **Trình sửa trực quan mượt mà:** Nhấp để sửa chữ, thanh công cụ nổi (`qbar`), tự động thu nhỏ ảnh lớn khi dán/thả, đường gióng căn lề thông minh (`Smart Guides`), chỉnh `z-index` và từng bước xuất hiện (`data-step`).
- **Màn người trình bày & tương tác khán giả:** Slide tiếp theo (dùng thumbnail cache nhanh), ghi chú, đồng hồ đếm xuôi/đếm ngược, bút laser, bút vẽ chú thích, **2 luồng QR tách biệt** (Khán giả `/watch` & Điều khiển diễn giả), **Q&A**, **Cảm xúc bay**, **Bình chọn trực tiếp (Live Poll)** và chia sẻ Internet qua **Cloudflare Quick Tunnel**.
- **Tiện ích cộng đồng:** **Tạo mới 1-nhấp** từ mẫu chuẩn, **Xuất PDF**, **Xuất Q&A (`.md`)**, gói `.hpdeck` (nhấp đúp mở ngay), và giao diện song ngữ **Việt / Anh (`VI / EN`)**.

## Tải về & Cài đặt

Vào trang **Releases** trên GitHub của repo, chọn đúng file cho máy bạn:

| Máy của bạn | File cài đặt / chạy ngay |
|---|---|
| Windows 10/11 (Bộ cài đặt) | `OpenDeck Setup 1.4.0.exe` (chọn thư mục cài, shortcut Desktop/Start Menu, liên kết `.hpdeck`) |
| Windows 10/11 (Portable) | `OpenDeck-1.4.0-portable.exe` (chạy ngay không cần cài) |
| Mac chip M1 trở lên | `OpenDeck-mac-arm64.dmg` |
| Mac chip Intel | `OpenDeck-mac-x64.dmg` |
| Linux | `OpenDeck-1.4.0.AppImage` |

Không biết Mac chip gì: bấm biểu tượng quả táo → **Giới thiệu về máy Mac này**.

App chưa có chữ ký số của Apple và Microsoft, nên **lần đầu mở** máy sẽ cảnh báo. Chỉ phải làm một lần.

**Windows:** mở file `.exe`. Nếu hiện bảng xanh *Windows protected your PC*, bấm **More info** → **Run anyway**.

**Mac:**
1. Mở file `.dmg`, kéo **OpenDeck** vào **Applications**.
2. Mở OpenDeck. Khi máy báo không mở được, bấm **Done**.
3. Vào **Cài đặt hệ thống → Quyền riêng tư & Bảo mật**, kéo xuống dưới, bấm **Vẫn mở** (Open Anyway).

Nếu Mac báo *"bị hỏng"*, mở Terminal và chạy: `xattr -cr /Applications/OpenDeck.app`

## Tạo slide bằng AI

Ở trang chủ, chọn phong cách, gõ điều bạn muốn, ví dụ: *"Làm 8 slide giới thiệu quán cà phê, phong cách sang trọng"*. Có thể đính kèm ảnh, PDF, Word, PowerPoint, Excel.

OpenDeck 1.4.0 hỗ trợ **4 cách dùng AI linh hoạt** (bấm **⚙ Cài đặt AI** ngay trong app để chọn chỉ trong 30 giây):

1. **API Key trực tiếp (khuyên dùng, dễ nhất):** Dán **Gemini API Key** (có gói miễn phí), OpenAI / ChatGPT, Claude, OpenRouter hoặc DeepSeek. Tự động hỗ trợ vẽ hình minh hoạ AI (`generate_image`).
2. **AI Offline miễn phí trên máy:** Kết nối 1 chạm tới **Ollama** hoặc **LM Studio** mà không cần Internet.
3. **Dùng Web AI miễn phí (0 đồng):** Bấm **Dùng Web AI miễn phí** ở trang chủ để copy câu lệnh chuẩn sang chat.openai.com / gemini.google.com / claude.ai rồi dán kết quả về dựng thành bộ slide hoàn chỉnh.
4. **CLI trên máy (tùy chọn cho lập trình viên):** Claude Code (`@anthropic-ai/claude-code`), Codex (`@openai/codex`) hoặc Gemini CLI (`@google/gemini-cli`).

Ngoài ra, bạn có thể bật **Duyệt dàn ý** trước khi dựng bài, bấm **Mở từng bước** (`data-step`), **Rà soát cả bài**, **Vẽ ảnh minh hoạ**, **Tạo Poll & Q&A** và **Canh giờ nói** để dùng trực tiếp chỉ với 1 chạm trên Màn người trình bày.

Nội dung slide và file đính kèm mà AI đọc chỉ gửi tới nhà cung cấp AI bạn đã chọn (hoặc ở hoàn toàn trên máy khi dùng Ollama / Mẫu offline). Không dùng AI thì vẫn mở, tạo mới mẫu theo phong cách, sửa và trình chiếu slide bình thường.

### Kỹ năng

Trợ lý có sẵn 23 kỹ năng chuyên sâu và tự chọn cái hợp việc: dựng mạch bài, viết chữ, tìm số liệu có nguồn, nghiên cứu thị trường, vẽ biểu đồ và sơ đồ, làm đẹp bố cục, báo cáo, gọi vốn, đào tạo, rà soát…

- **Chỉ định kỹ năng:** gõ `/` trong ô chat.
- **Dùng kỹ năng của bạn:** bấm **Kỹ năng** → **Tự viết** hoặc **Nhập file** (`.md`, hoặc `.zip` kiểu skill của Claude).
- Skill Claude, Codex đã cài trên máy cũng hiện ở đó, bật cái nào thì dùng cái đó.

## Sửa slide

| Muốn | Làm |
|---|---|
| Sửa chữ | Nhấp vào chữ để chọn, nhấp lần nữa để gõ |
| Đổi cỡ, độ đậm, màu | Thanh nổi hiện cạnh khối đang chọn |
| Di chuyển | Kéo. Khối tự dính thẳng hàng (giữ Alt để tắt) |
| Đổi kích thước | Kéo các ô vuông ở cạnh, góc |
| Thêm ảnh | Dán (Ctrl/⌘ V) hoặc kéo ảnh thả vào trang |
| Chọn cả khối lớn | Giữ Ctrl/⌘ rồi nhấp |
| Thứ tự lớp / mở từng bước | Chỉnh `z-index` (▲ Lên / ▼ Xuống) hoặc `data-step` trong bảng Thuộc tính |
| Nhờ AI sửa một khối | Chọn khối, bấm **AI**, gõ yêu cầu |
| Hoàn tác | Ctrl/⌘ Z |

Mọi thay đổi tự lưu. Bản gốc được giữ trong thư mục `.hp-backup` của bài.

## Trình chiếu

Cắm máy chiếu, để màn hình ở chế độ **Mở rộng**, rồi bấm **Trình chiếu**. Slide hiện trên máy chiếu; máy bạn hiện slide tiếp theo, ghi chú và đồng hồ.

| Phím | Việc |
|---|---|
| → hoặc Space | Slide sau |
| ← | Slide trước |
| Gõ số rồi Enter | Tới slide đó |
| B / W | Màn đen / màn trắng |
| G | Xem tất cả slide |
| Q | Đổi trạng thái nút QR khán giả trên màn chiếu (Ẩn / Nút mờ / Mở QR) |
| L | Bật/tắt bút laser trên màn chiếu |
| D | Bật/tắt bút vẽ chú thích trên màn chiếu |
| C | Xoá toàn bộ nét vẽ |
| Tab | Chỉ có 1 màn hình: đổi qua lại giữa màn chiếu và màn người trình bày. Có 2 màn: hoán đổi hai màn |
| Esc | Kết thúc trình chiếu |

Bút trình chiếu dùng được ngay.

---

## Dành cho lập trình viên

```
npm install
npm start            # chạy app (Ubuntu: npx electron . --no-sandbox)
npm run web          # chạy trên trình duyệt, http://localhost:4100
npm test
```

**Phát hành bản mới:** tăng `version` trong `package.json`, rồi đẩy tag (ví dụ `git tag v1.2.0 && git push origin v1.2.0`). GitHub tự đóng gói cho macOS và Windows, chạy thử, rồi đăng lên trang tải.

**Cấu trúc:** `src/main.js` (cửa sổ, màn hình), `src/ui/` (giao diện), `src/lib/` (đọc và sửa slide), `src/ai/` (trợ lý AI; phong cách ở `src/ai/skills/`, kỹ năng ở `src/ai/library/`), `web/` (bản trình duyệt).

### Chuẩn bộ slide

Một thư mục (hoặc `.zip`) có `deck.json`, mỗi slide là một file HTML 1920×1080. Xem ví dụ trong `examples/starter/`.

```json
{
  "title": "Tên bài",
  "size": [1920, 1080],
  "slides": [
    { "file": "slides/01-bia.html", "title": "Trang bìa", "notes": "Ghi chú người nói" },
    "slides/02-noi-dung.html"
  ]
}
```
- Mỗi slide là **một file HTML** có kích thước `size` (mặc định 1920×1080). App tự co giãn cho vừa màn và thêm viền đen nếu khác tỉ lệ.
- `title`, `notes` không bắt buộc. Nếu thiếu `title`, app lấy từ thẻ `<title>` của slide.
- Có thể viết ghi chú ngay trong slide: `<aside class="notes">…</aside>`. Phần này không hiện trên màn chiếu.
- Mọi file (ảnh, font, video) phải nằm trong thư mục gói và dùng đường dẫn tương đối. App chạy được khi không có mạng.
- **Tương thích:** gói không có `deck.json` nhưng có `assets/config.js` khai báo `window.SLIDES` vẫn mở được.
- **Mở từng ý (`data-step`):** gắn `data-step="1"`, `data-step="2"`… lên các phần tử cần xuất hiện theo từng lần bấm Next; trong Editor hỗ trợ chỉnh trực tiếp trường **Bước hiện (`data-step`)**, **Smart Guides** căn gióng và thứ tự lớp **Z-index**.
- Xem lịch sử thay đổi chi tiết tại [CHANGELOG.md](./CHANGELOG.md).

Ảnh, phông chữ, video để trong thư mục và dùng đường dẫn tương đối. Muốn hiệu ứng chạy đúng lúc slide hiện ra:

```js
// trong slide
parent.postMessage({ deck: 'ready', steps: 0 }, '*'); // khi đã tải xong (sau document.fonts.ready)
addEventListener('message', e => {
  if (e.data?.deck === 'play') chayHieuUng();
  if (e.data?.deck === 'step') hienBuoc(e.data.step);
});
parent.postMessage({ deck: 'nav', delta: 1 }, '*');    // (tuỳ chọn) slide tự yêu cầu sang trang
```

## Đóng gói & tự kiểm tra

```
npm run dist:win         # build bộ cài NSIS + Portable .exe cho Windows (x64)
npm run dist:mac         # build .dmg cho Mac (arm64 + x64)
npm run dist:linux       # build AppImage cho Linux
```

Tự kiểm tra không cần màn hình (vẽ ngoài màn hình, chụp ảnh các màn):
`HP_SHOT=/tmp/shots npx electron . --no-sandbox examples/starter`

## Giấy phép: miễn phí, không dùng cho thương mại

Mã nguồn công khai theo [PolyForm Noncommercial 1.0.0](LICENSE.md).

- **Được:** dùng, sửa, chia sẻ cho học tập, nghiên cứu, việc cá nhân, trường học, tổ chức từ thiện, cơ quan nhà nước.
- **Không được:** dùng hoặc bán lại cho mục đích thương mại nếu chưa được đồng ý bằng văn bản.

Cần dùng cho thương mại: [mở một yêu cầu](https://github.com/antcoai/html-presenter/issues). Phông chữ đi kèm theo giấy phép SIL OFL riêng; thư viện bên thứ ba theo giấy phép của chúng. Bản trong `LICENSE.md` là bản có hiệu lực.
