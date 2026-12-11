# HTML Presenter

App trình chiếu slide HTML đa nền tảng (Windows, macOS, Linux), có **màn người trình bày** giống PowerPoint:
- **Màn chiếu** (máy chiếu/TV): chỉ hiện slide, toàn màn hình, ẩn con trỏ, hỗ trợ bút laser, vẽ chú thích trực tiếp, **nút QR nổi kéo thả** và hiển thị câu hỏi Q&A / biểu đồ bình chọn / cảm xúc bay.
- **Màn laptop**: slide hiện tại, slide kế tiếp, ghi chú, đồng hồ đếm xuôi/đếm ngược, giờ hiện tại, dải ảnh nhỏ của mọi slide, điều khiển từ điện thoại (LAN / Internet qua Cloudflare Tunnel) và quản lý Q&A / Live Poll.
- **Thân thiện cộng đồng:** **Tạo bộ slide mới 1-nhấp** từ mẫu chuẩn, **Xuất PDF**, **Xuất Q&A (.md)**, gói `.hpdeck` (nhấp đúp mở ngay), và chuyển đổi ngôn ngữ **VI / EN**.

## Cài trên Windows
1. Lấy file trong `dist/` (hoặc từ trang **Releases** trên GitHub):
   - Bộ cài đặt: `HTML Presenter Setup 1.2.0.exe` (chọn thư mục cài, tạo shortcut Desktop/Start Menu, liên kết mở file `.hpdeck`).
   - Bản chạy ngay không cần cài: `HTML Presenter-1.2.0-portable.exe`.
2. Nếu Windows SmartScreen hiện cảnh báo vì app chưa ký số: bấm **More info → Run anyway**.
3. Khi cắm máy chiếu, bấm `Win + P` chọn **Extend (Mở rộng)**.

## Cài trên Mac
1. Lấy file trong `dist/`:
   - Mac chip Apple (M1/M2/M3/M4): `HTML Presenter-1.2.0-arm64-mac.zip`
   - Mac chip Intel: `HTML Presenter-1.2.0-mac.zip`
2. Giải nén, kéo **HTML Presenter.app** vào **Applications**.
3. App chưa ký số Apple, nên lần đầu mở: **chuột phải → Open → Open**.
   Nếu macOS báo *"bị hỏng, không thể mở"*, chạy trong Terminal:
   ```
   xattr -cr "/Applications/HTML Presenter.app"
   ```
   Vẫn không mở được thì ký tạm (ad-hoc) trên máy đó:
   ```
   codesign --force --deep --sign - "/Applications/HTML Presenter.app"
   ```

## Trình chiếu
1. **Mở gói** (⌘O) hoặc kéo thả thư mục / file .zip vào cửa sổ.
2. Cắm máy chiếu. Trong *Cài đặt hệ thống → Màn hình*, chọn **Mở rộng** (không chọn *Phản chiếu/Mirror*).
3. Bấm **Trình chiếu từ đầu** (⌘⇧↵ hoặc F5), hoặc **Từ slide này** (⌘↵, nhấp đúp vào slide).
   Slide tự lên màn ngoài, màn người trình bày nằm ở laptop. Muốn chọn màn khác thì bấm **Màn chiếu ▾**.

| Phím | Việc |
|---|---|
| → ↓ Space PageDown Enter N, nhấp chuột | Slide sau |
| ← ↑ PageUp Backspace P, nhấp chuột phải | Slide trước |
| Gõ số + Enter | Tới slide đó |
| Home / End | Slide đầu / cuối |
| B hoặc `.` | Màn đen (bấm lại để tiếp tục) |
| W hoặc `,` | Màn trắng |
| R | Chạy lại hiệu ứng slide |
| G | Xem tất cả slide |
| Q | Đổi trạng thái nút QR khán giả trên màn chiếu (Ẩn / Nút mờ / Mở QR) |
| L | Bật/tắt bút laser trên màn chiếu |
| D | Bật/tắt bút vẽ chú thích trên màn chiếu |
| C | Xoá toàn bộ nét vẽ |
| Tab | Chỉ có 1 màn hình: đổi qua lại giữa màn chiếu và màn người trình bày. Có 2 màn: hoán đổi hai màn |
| Esc | Kết thúc trình chiếu |

Bút trình chiếu (Logitech, Kensington…) gửi PageDown/PageUp/B/Esc nên dùng được ngay.
Âm thanh/video chỉ phát ở màn chiếu, màn người trình bày tắt tiếng.
Cắm hay rút máy chiếu khi đang chiếu: app tự chuyển màn, giữ nguyên slide đang chiếu.

## Chỉnh sửa slide (kiểu Canva)

Mở gói → bấm **Chỉnh sửa** (hoặc ⌘E). Mọi thay đổi ghi thẳng vào file HTML của slide (chỉ sửa đúng đoạn bị đổi), bản gốc được sao lưu trong `.hp-backup/`.

| Thao tác | Cách làm |
|---|---|
| Chọn khối | Nhấp; nhấp tiếp để vào khối bên trong; ⌘/Ctrl+nhấp chọn thẳng phần tử sâu nhất; Esc lên khối cha |
| Sửa chữ | Nhấp đúp (hoặc Enter); Enter xuống dòng; Esc/nhấp ra ngoài để xong |
| Di chuyển / đổi cỡ | Kéo khối (Shift: đi thẳng hàng), mũi tên dịch 1px (Shift 10px); kéo tay nắm ở góc/cạnh |
| Xoá / nhân bản | Delete · ⌘/Ctrl+D |
| Hoàn tác / làm lại | ⌘/Ctrl+Z · ⌘/Ctrl+⇧Z |
| Thuộc tính | Bảng bên phải: vị trí, cỡ, chữ, màu theo bảng màu của bộ slide, nền, bo góc, độ mờ, ảnh, số đếm |
| Xuất hiện | Kiểu (`data-a`), thứ tự (`--d`), bắt đầu sau (giây), thời lượng, kiểu chuyển động (mượt, đều, nảy, lò xo…), nút **Xem thử**. Thanh tiến độ (`.bar-fill`) và nét vẽ (`.draw`) chỉnh được thời gian như vậy |
| Nhảy số | Giá trị, số lẻ, thời gian chạy, bắt đầu sau, chữ đứng trước/sau, dấu ngăn hàng nghìn (cần `deck.js` mới — xem dưới) |
| Chuyển động lặp | Phóng chậm, nhấp nhô, nhịp sáng, xoay chậm (chỉ hiện các kiểu bộ slide có) + thời gian một vòng |
| Chuyển slide | Không chọn khối → bảng Slide: tiêu đề, ghi chú, hiệu ứng chuyển (mờ dần / trượt / phóng to / không) và thời lượng, nền tối, chân trang |
| Component | Tab **Thành phần**: chèn khối có sẵn; chọn một khối → **Lưu khối này thành component** để dùng lại ở slide/bộ khác |
| Quản lý slide | Cột trái: thêm, nhân bản, xoá, kéo thả đổi thứ tự (ghi vào `deck.json` hoặc `assets/config.js`) |

**An toàn khi sửa:**
- Chữ do script của slide tạo ra lúc chạy (gõ chữ, chữ đổi theo ảnh…) bị khoá, không ghi đè vào file.
- Nếu file slide bị sửa ở nơi khác (tab/cửa sổ khác, VS Code), thao tác cũ bị từ chối và trình sửa tự tải lại; hoàn tác cũng không đè lên thay đổi bên ngoài.
- Ô "Class"/"CSS inline" hiện giá trị trong file, không phải giá trị script đã đổi khi chạy.

**deck.js đời 2** (`window.DECK_RUNTIME = 2`): nhảy số hiểu thêm `data-dur`, `data-start` (giây), `data-prefix`, `data-suffix`, `data-group="0"`. Bộ slide cũ vẫn chạy; chép `assets/deck.js` từ mẫu trong skill để dùng các cài đặt này.

**Trình chiếu mượt:** slide kế tiếp được tải sẵn nên bấm next hiện ngay; ô "slide tiếp theo" và ảnh nhỏ (bản web) tự đóng băng sau khi hiện; app Mac tạm dừng chụp ảnh thu nhỏ trong lúc trình chiếu. Trường `transitionDuration` (giây) trong `deck.json`/`SLIDES` đặt thời lượng chuyển slide.

Gói mở từ `.zip` được sửa trên bản giải nén tạm: bấm **Lưu .zip** để giữ lại. Bản localhost cũng có trình sửa (nút **Chỉnh sửa** ở trang chính); **Lưu .zip** ở đó ghi `<tên>.zip` cạnh thư mục gói.

## Trợ lý AI (Claude, ChatGPT)

Trong trình sửa, khung **Trợ lý AI** nằm ở cột phải (tab cạnh **Thuộc tính**), kèm thanh chat dưới slide: gõ yêu cầu ở đó, trang đang mở tự đính kèm. Ở màn chính có ô **Tạo bài trình bày bằng AI**. Trợ lý tạo slide theo chuẩn trong `src/ai/chuan/`, tự chụp ảnh xem lại, và sửa thẳng vào bộ slide.

- **Kết nối:** cần cài Claude CLI (`npm install -g @anthropic-ai/claude-code`) hoặc Codex CLI cho ChatGPT (`npm install -g @openai/codex`). Bấm ⚙ để đăng nhập bằng gói Claude/ChatGPT, thêm nhiều tài khoản, hoặc nhập khoá API. Tài khoản hết lượt thì tự chuyển sang tài khoản khác đang đăng nhập.
- **Đính kèm:** ảnh, PDF, Word, PowerPoint, Excel, văn bản (tối đa 40 MB). PDF dạng ảnh quét không đọc được chữ.
- **Hoàn tác lượt này:** trả mọi slide về trước lượt đó (dùng được tới khi tắt app). Ctrl/⌘Z vẫn hoàn tác từng slide.
- **An toàn:** trợ lý chỉ có bộ công cụ làm slide và tìm web, không chạy lệnh, không đọc file máy; không thêm được script, iframe hay tài nguyên Internet vào slide; không đè lên chỗ người dùng vừa sửa tay. Nội dung slide và file đính kèm mà trợ lý đọc được gửi tới Anthropic/OpenAI.
- Bộ mới nằm ở `Documents/HTML Presenter/` (app) hoặc `<thư mục gốc>/bo-slide-ai/` (bản web). Trò chuyện và khoá API lưu trên máy, quyền chỉ chủ máy đọc.

Mã nguồn: `src/ai/` (`service.js` điều phối, `tools.js` bộ công cụ, `run.js` chạy CLI, `guard.js` kiểm nội dung), giao diện `src/ui/ai.js`.

## Bản chạy trên trình duyệt (localhost)
Không cần cài app, chạy được trên Linux, Mac và Windows (cần Node.js):
```
npm install
npm run web -- ../cho-so/cho-so-mong-cai      # hoặc: node web/server.js <gói> --port 4100 --root <thư mục tìm gói>
```
Mở **http://localhost:4100** bằng **Chrome hoặc Edge**. Bấm **Trình chiếu**: tab hiện tại chuyển thành màn người trình bày, đồng thời một cửa sổ màn chiếu bật lên.
- Cho phép **cửa sổ bật lên (popup)** với localhost.
- Bấm **Màn chiếu ▾** để Chrome xin quyền *quản lý cửa sổ trên nhiều màn hình*. Khi được cấp quyền, cửa sổ màn chiếu tự mở trên máy chiếu. Nếu không, hãy kéo cửa sổ sang máy chiếu.
- Trong cửa sổ màn chiếu, bấm một lần (hoặc phím **F**) để chiếu toàn màn hình.
- Nút ⇄ / phím Tab trên màn người trình bày mở lại cửa sổ màn chiếu nếu lỡ đóng.
- **Mở gói…**: gõ đường dẫn, hoặc chọn từ danh sách gói tìm thấy trong thư mục `--root` (mặc định là thư mục cha của `html-presenter`).

## Chuẩn gói slide
Một **thư mục** (hoặc **.zip** của thư mục đó) có `deck.json` ở gốc. Xem ví dụ trong `goi-mau/`.

```json
{
  "title": "Tên bài trình bày",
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
- **Tương thích:** gói không có `deck.json` nhưng có `assets/config.js` khai báo `window.SLIDES` (kiểu `cho-so-mong-cai`) vẫn mở được.
- **Mở từng ý (`data-step`):** gắn `data-step="1"`, `data-step="2"`… lên các phần tử cần xuất hiện theo từng lần bấm Next; trong Editor hỗ trợ chỉnh trực tiếp trường **Bước hiện (`data-step`)**, **Smart Guides** căn gióng và thứ tự lớp **Z-index**.
- Xem lịch sử thay đổi chi tiết tại [CHANGELOG.md](./CHANGELOG.md).

**Hiệu ứng vào slide (tuỳ chọn).** App tải ngầm slide kế tiếp rồi chuyển mờ dần, nên không bị nháy trắng. Muốn hiệu ứng chạy đúng lúc slide hiện ra:
```js
// trong slide
parent.postMessage({ deck: 'ready', steps: 0 }, '*'); // khi đã tải xong (sau document.fonts.ready)
addEventListener('message', e => {
  if (e.data?.deck === 'play') chayHieuUng();
  if (e.data?.deck === 'step') hienBuoc(e.data.step);
});
parent.postMessage({ deck: 'nav', delta: 1 }, '*');    // (tuỳ chọn) slide tự yêu cầu sang trang
```
Slide không làm theo giao thức này vẫn chiếu bình thường.

## Phát triển
```
npm install
npm start                # trên Linux (Ubuntu) dùng: npx electron . --no-sandbox
npm test                 # test phần đọc gói, chọn màn hình, phím tắt
npm run dist:win         # build bộ cài NSIS + Portable .exe cho Windows (x64)
npm run dist:mac         # build .zip cho Mac (arm64 + x64), chạy được trên Linux
```
Tự kiểm tra không cần màn hình (vẽ ngoài màn hình, chụp ảnh các màn):
`HP_SHOT=/tmp/shots npx electron . --no-sandbox ../cho-so/cho-so-mong-cai`

Mã nguồn: `src/main.js` (cửa sổ, màn hình, phím, giao thức `deck://`), `src/lib/` (đọc gói, chọn màn, phím), `src/ui/` (home, audience, presenter).
