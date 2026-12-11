# OpenDeck

Làm slide đẹp bằng AI, sửa ngay bằng chuột, trình chiếu với màn riêng cho người nói. Chạy trên macOS và Windows.

![Sửa slide trong OpenDeck](docs/anh/sua-slide.png)

## Tải về

Vào **[trang tải](https://github.com/antcoai/html-presenter/releases/latest)**, chọn đúng file cho máy bạn:

| Máy của bạn | Tải file |
|---|---|
| Windows 10/11 | `OpenDeck-windows-x64.exe` |
| Mac chip M1 trở lên | `OpenDeck-mac-arm64.dmg` |
| Mac chip Intel | `OpenDeck-mac-x64.dmg` |

Không biết Mac chip gì: bấm biểu tượng quả táo → **Giới thiệu về máy Mac này**.

## Cài đặt

App chưa có chữ ký số của Apple và Microsoft, nên **lần đầu mở** máy sẽ cảnh báo. Chỉ phải làm một lần.

**Windows:** mở file `.exe`. Nếu hiện bảng xanh *Windows protected your PC*, bấm **More info** → **Run anyway**.

**Mac:**
1. Mở file `.dmg`, kéo **OpenDeck** vào **Applications**.
2. Mở OpenDeck. Khi máy báo không mở được, bấm **Done**.
3. Vào **Cài đặt hệ thống → Quyền riêng tư & Bảo mật**, kéo xuống dưới, bấm **Vẫn mở** (Open Anyway).

Nếu Mac báo *"bị hỏng"*, mở Terminal và chạy: `xattr -cr /Applications/OpenDeck.app`

## Tạo slide bằng AI

Ở trang chủ, gõ điều bạn muốn, ví dụ: *"Làm 8 slide giới thiệu quán cà phê, phong cách sang trọng"*. Có thể đính kèm ảnh, PDF, Word, PowerPoint, Excel.

AI dùng tài khoản Claude hoặc ChatGPT của bạn. Cài một trong hai công cụ sau (cần [Node.js](https://nodejs.org)), rồi bấm ⚙ trong app để đăng nhập:

```
npm install -g @anthropic-ai/claude-code     # Claude
npm install -g @openai/codex                 # ChatGPT
```

Nội dung slide và file đính kèm mà AI đọc sẽ được gửi tới Anthropic hoặc OpenAI. Không dùng AI thì vẫn mở, sửa và trình chiếu slide bình thường.

### Kỹ năng

Trợ lý có sẵn hơn 20 kỹ năng chuyên sâu và tự chọn cái hợp việc: dựng mạch bài, viết chữ, tìm số liệu có nguồn, nghiên cứu thị trường, vẽ biểu đồ và sơ đồ, làm đẹp bố cục, báo cáo, gọi vốn, đào tạo, rà soát…

- **Chỉ định kỹ năng:** gõ `/` trong ô chat.
- **Dùng kỹ năng của bạn:** bấm **Kỹ năng** → **Tự viết** hoặc **Nhập file** (`.md`, hoặc `.zip` kiểu skill của Claude).
- Skill Claude, Codex đã cài trên máy cũng hiện ở đó, bật cái nào thì dùng cái đó.

## Sửa slide

| Muốn | Làm |
|---|---|
| Sửa chữ | Nhấp vào chữ để chọn, nhấp lần nữa để gõ |
| Đổi cỡ, độ đậm, màu | Thanh nhỏ hiện cạnh khối đang chọn |
| Di chuyển | Kéo. Khối tự dính thẳng hàng (giữ Alt để tắt) |
| Đổi kích thước | Kéo các ô vuông ở cạnh, góc |
| Thêm ảnh | Dán (Ctrl/⌘ V) hoặc kéo ảnh thả vào trang |
| Chọn cả khối lớn | Giữ Ctrl/⌘ rồi nhấp |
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
| Tab | Đổi hai màn |
| Esc | Kết thúc |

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

Ảnh, phông chữ, video để trong thư mục và dùng đường dẫn tương đối. Muốn hiệu ứng chạy đúng lúc slide hiện ra:

```js
parent.postMessage({ deck: 'ready' }, '*');   // khi slide tải xong
addEventListener('message', e => { if (e.data?.deck === 'play') chayHieuUng(); });
```

## Giấy phép: miễn phí, không dùng cho thương mại

Mã nguồn công khai theo [PolyForm Noncommercial 1.0.0](LICENSE.md).

- **Được:** dùng, sửa, chia sẻ cho học tập, nghiên cứu, việc cá nhân, trường học, tổ chức từ thiện, cơ quan nhà nước.
- **Không được:** dùng hoặc bán lại cho mục đích thương mại nếu chưa được đồng ý bằng văn bản.

Cần dùng cho thương mại: [mở một yêu cầu](https://github.com/antcoai/html-presenter/issues). Phông chữ đi kèm theo giấy phép SIL OFL riêng; thư viện bên thứ ba theo giấy phép của chúng. Bản trong `LICENSE.md` là bản có hiệu lực.
