# HTML Presenter: trình chiếu slide HTML trên Mac kiểu PowerPoint

## Mục đích

Trình chiếu bộ slide HTML (như `cho-so/cho-so-mong-cai`) giống PowerPoint:
- **Màn chiếu** (máy chiếu / TV / màn thứ 2): chỉ hiện slide, toàn màn hình.
- **Màn cá nhân** (laptop): màn người trình bày, có slide hiện tại, slide kế tiếp, ghi chú, đồng hồ và danh sách slide.

Người dùng **nạp một gói slide** (thư mục hoặc .zip theo chuẩn bên dưới) rồi bấm Trình chiếu. Bút trình chiếu và phím mũi tên điều khiển cả hai màn cùng lúc.

## Mục tiêu / không làm / coi là hỏng

- **Mục tiêu**
  - Slide hiển thị giống hệt lúc xem trên Chrome: font, hiệu ứng, video.
  - Tự đưa slide sang màn thứ 2 khi có. Khi chỉ có 1 màn thì vẫn chiếu được và có phím đổi qua màn người trình bày.
  - Nạp `cho-so-mong-cai` chạy ngay, không phải sửa gì.
  - Bút trình chiếu thông dụng (gửi PageDown/PageUp, mũi tên, B, F5/Esc) dùng được.
- **Không làm (v1):** soạn hay sửa slide trong app, đồng bộ đám mây, điều khiển từ điện thoại, ghi âm, bút vẽ lên slide, ký số Apple.
- **Coi là hỏng dù vẫn chạy:**
  - Màn chiếu lộ thanh menu, con trỏ chuột, khung cửa sổ hoặc giao diện người trình bày.
  - Chuyển slide bị nháy trắng, hoặc chạy hiệu ứng lại hai lần.
  - Bấm phím ở màn chiếu thì bị lệch so với màn người trình bày.

## Ràng buộc

- Máy phát triển là Linux, không có Mac. Phải build ra bản Mac (Apple Silicon + Intel) ngay trên Linux, và người dùng tự kiểm tra trên Mac thật.
- Slide hiện có tự chạy hiệu ứng theo giao thức postMessage của `cho-so-mong-cai` (xem bên dưới). Phải giữ nguyên giao thức này.
- Gói slide phải chạy offline.

## Các phương án đã cân nhắc

| Phương án | Ưu | Nhược |
|---|---|---|
| **Electron (đã chọn)** | Dùng lõi Chromium, giống Chrome mà slide được làm và kiểm tra trên đó. API `screen` xử lý nhiều màn hình và việc cắm/rút màn. Build bản Mac từ Linux được. | App nặng khoảng 120 MB. Chưa ký số nên lần đầu mở phải xác nhận. |
| Tauri | Nhẹ khoảng 10 MB. | Trên Mac dùng WebKit (Safari) nên hiệu ứng, font, video có thể lệch. Build bản Mac phải có máy Mac. |
| App Swift + WKWebView | Chuẩn Mac nhất. | Cùng vấn đề lệch WebKit. Hoàn toàn không build được trên Linux. |

Người dùng giao phần chọn công nghệ cho Claude ("hãy nghiên cứu và đưa ra phương án"). **Electron là lựa chọn của Claude**, vì điều quan trọng nhất là slide hiển thị đúng như lúc làm.

## Chuẩn gói slide (định nghĩa mới)

Một gói là **một thư mục** (hoặc `.zip` chứa thư mục đó) có `deck.json` ở gốc:

```json
{
  "title": "Chợ số Móng Cái",
  "size": [1920, 1080],
  "slides": [
    { "file": "slides/01-trang-bia.html", "title": "Trang bìa",
      "notes": "Chào hỏi, giới thiệu đơn vị." }
  ]
}
```

- `size`: không bắt buộc, mặc định 1920×1080. Slide được co giãn giữ tỉ lệ, phần thừa là viền đen.
- `notes`: không bắt buộc, là văn bản thuần (xuống dòng giữ nguyên). Ngoài ra có thể ghi ghi chú ngay trong slide bằng `<aside class="notes">…</aside>`. App đọc phần này làm ghi chú và ẩn nó trên màn chiếu.
- **Tương thích ngược:** nếu không có `deck.json` mà có `assets/config.js` khai báo `window.SLIDES`, thì app chạy file đó trong môi trường cách ly để lấy danh sách (thư mục slide là `slides/`, tiêu đề lấy từ `window.DECK.title`). Nhờ đó nạp `cho-so-mong-cai` chạy ngay.
- Không khớp kiểu nào thì báo lỗi dễ hiểu: "Không tìm thấy deck.json".

### Giao thức slide (giữ nguyên của cho-so-mong-cai, không bắt buộc)

Slide nằm trong khung do app quản lý:
- slide → app: `{deck:'ready'}` khi đã tải xong. App chờ tin này rồi mới đổi slide, dự phòng tối đa 2,5 giây.
- app → slide: `{deck:'play'}` khi slide hiện ra (chạy hiệu ứng). Phím R gửi lại tin này.
- slide → app: `{deck:'nav', delta:±1}` và `{deck:'key', key}`, dùng khi người dùng bấm phím hoặc nhấp ngay trong slide.

Slide không theo giao thức vẫn chạy được, chỉ là app đổi slide ngay khi sự kiện `load` xảy ra.

## Thiết kế

### Cấu trúc

- **Tiến trình chính (main):** giữ trạng thái duy nhất `{deck, index, blackout, startedAt}`, quản lý cửa sổ và màn hình, phát trạng thái qua IPC tới mọi cửa sổ.
- **Giao thức `deck://`** (đăng ký privileged: standard, secure, stream, cho phép fetch) phục vụ file của gói đang mở. Tránh `file://` vì Chromium hạn chế fetch, module và video trên đó. Đường dẫn bị khoá trong thư mục gói, không đọc được ra ngoài. Gói `.zip` được giải nén vào thư mục tạm của app.
- **Cửa sổ chiếu (audience):** không viền, toàn màn hình (`setSimpleFullScreen` trên màn được chọn), nền đen, ẩn con trỏ sau 2 giây đứng yên. Bên trong có hai `iframe` thay phiên nhau (tải ngầm slide sau rồi crossfade) giống `index.html` hiện tại, nên không nháy trắng.
- **Cửa sổ người trình bày (presenter):** cửa sổ thường trên màn laptop.
- **Màn khởi động:** kéo thả thư mục/.zip hoặc bấm "Mở gói…". Có danh sách gói mở gần đây và nút **Trình chiếu**.

### Màn người trình bày

```
┌───────────────────────────────────────────────┬─────────────────────┐
│                                               │  Tiếp theo          │
│           SLIDE HIỆN TẠI (lớn)                │  [slide n+1]        │
│                                               │                     │
│                                               │  00:12:34  ⏸ ⟲      │
│                                               │  14:05 (giờ máy)    │
├───────────────────────────────────────────────┤  Slide 7 / 25       │
│  Ghi chú (cỡ chữ A− A+)                        │                     │
│  …                                             │                     │
├───────────────────────────────────────────────┴─────────────────────┤
│ [01][02][03]…  dải ảnh nhỏ, bấm để nhảy        ◀  ▶  ■ Đen  ⇄ Đổi màn │
└─────────────────────────────────────────────────────────────────────┘
```

- Slide hiện tại và slide kế tiếp là `iframe` thật, co nhỏ, tắt tiếng video. Slide kế tiếp hiện ở trạng thái cuối (gửi `play` ngay) để người trình bày thấy đủ nội dung.
- Dải ảnh nhỏ tải lười (lazy).

### Màn hình

- Khi bấm Trình chiếu:
  - **Có ≥ 2 màn:** slide lên màn ngoài (màn không phải màn chính, hoặc màn người dùng đã chọn), màn người trình bày ở màn chính.
  - **Chỉ 1 màn:** slide toàn màn hình. Phím `Tab`/nút Đổi màn chuyển qua màn người trình bày (giống "Use Presenter View" ở PowerPoint).
- Cắm hoặc rút màn khi đang chiếu: lắng nghe `display-added/removed` để tự đưa cửa sổ chiếu sang màn mới hoặc về màn chính, không mất slide đang đứng.
- Có menu chọn màn chiếu khi có nhiều hơn 2 màn, và nút **Đổi màn** để hoán đổi hai cửa sổ.
- Màn ngoài đang ở chế độ mirror: báo cho người dùng tắt mirror (System Settings → Displays), vì lúc này macOS chỉ báo có 1 màn.

### Phím tắt (cả hai cửa sổ, kể cả khi đang focus trong slide)

| Phím | Việc |
|---|---|
| → ↓ Space PageDown Enter, nhấp chuột trên slide | Slide sau |
| ← ↑ PageUp Backspace | Slide trước |
| Home / End, gõ số + Enter | Đầu / cuối / nhảy tới slide |
| B hoặc `.` / W hoặc `,` | Màn đen / màn trắng |
| R | Chạy lại hiệu ứng |
| Tab | Đổi màn (khi chỉ có 1 màn) |
| ⌘P hoặc F5 | Bắt đầu chiếu · Esc: thoát chiếu |

Bút trình chiếu thường gửi PageDown/PageUp, F5/Esc và `.` hoặc B, nên đều đã có trong bảng.

### Build & phát hành

- `electron` bản stable mới nhất, `electron-builder`, target `mac: zip` cho `arm64` và `x64`. Trên Linux không tạo được `.dmg`, nên phát hành bằng `.zip` chứa `HTML Presenter.app`.
- Không có Apple Developer ID. Ký ad-hoc bằng `rcodesign` (chạy trên Linux) để app không bị macOS báo "hỏng" trên Apple Silicon. Hướng dẫn trong README: lần đầu mở thì chuột phải → Open, hoặc chạy `xattr -cr "HTML Presenter.app"`.
- Mở file theo đuôi: đăng ký kiểu `.slidedeck`/.zip là tuỳ chọn, để sau.
- Chạy thử được trên Linux bằng `npm start` (Electron đa nền tảng), nên dev và kiểm tra hai màn hình ngay trên máy này.

### Kiểm thử

- Unit test (Node): đọc `deck.json`, fallback `config.js`, chống đường dẫn thoát khỏi thư mục gói, logic chọn màn hình (hàm thuần nhận danh sách display).
- Kiểm tra thủ công trên Linux với `cho-so-mong-cai`: chuyển slide, hiệu ứng chạy 1 lần, màn đen, ghi chú, giả lập 2 màn.
- Người dùng kiểm tra trên Mac thật: bút trình chiếu, máy chiếu, cắm/rút màn.

## Vị trí

`/home/manhp/Desktop/work/slide/html-presenter/` (thư mục riêng, cạnh các bộ slide).

## Claude tự quyết (người dùng có thể đổi)

- Chọn Electron, phát hành bằng .zip, ký ad-hoc.
- Đặt tên `deck.json`, ghi chú bằng `notes`/`<aside class="notes">`, kích thước mặc định 1920×1080.
- Giữ giao thức postMessage `ready/play/nav/key` của cho-so-mong-cai làm chuẩn.
- Bố cục màn người trình bày và bảng phím tắt như trên.
- Không làm bút vẽ, điều khiển từ điện thoại hay chế độ diễn tập ở v1.

## Để người build tự quyết

Kiểu giao diện màn khởi động, thời gian crossfade, lưu "gói gần đây" (electron-store hay file JSON), cách tổ chức file mã nguồn.
