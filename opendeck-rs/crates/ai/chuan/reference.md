# Danh mục design system (`assets/deck.css`)

## Khung & khối cố định
| Class | Vị trí / dùng cho |
|---|---|
| `.stage` / `.stage.dark` | Khung 1920×1080, nền sáng `--paper` / nền tối `--navy` |
| `data-nofoot` (trên `.stage`) | Bỏ chân trang tự động (bìa, cảm ơn) |
| `.kicker` | Nhãn phần, `top:84px left:140px`, chữ hoa có chấm xanh |
| `.head` | Khối tiêu đề `top:124px`, chứa `.h2` (60px) + `.lead` (26px) |
| `.body` | Vùng nội dung `left/right:140px top:330px bottom:130px` |
| `.note` | Chú thích nguồn số liệu, `bottom:86px` |
| `.foot` | Tự chèn: `DECK.footer` (không có thì `DECK.title`) + `NN / tổng` |
| `data-shared="tên"` | Khối dùng chung (header, logo, chân trang riêng…): con trực tiếp của `.stage`, **giống hệt nhau** ở mọi slide có nó. Sửa một bản thì các bản khác tự đổi theo. Không đổi/xoá thuộc tính này; muốn khối khác riêng ở một slide thì bỏ `data-shared` ở slide đó. Số trang trong khối: `<b data-page></b> / <span data-pages></span>` |

## Chữ
`.h1` 72px · `.h2` 60px (`<em>` tô màu nhấn) · `.lead` 26px · `.b28` 28px đậm · `.t-xl` 30 · `.t-lg` 25 · `.t24` `.t22` `.t-md`(21) `.t20` `.t-sm`(18) `.t-xs`(15) · `.up` chữ hoa nhỏ · `.big-num` 96px số lớn + `<small>` đơn vị · `.lbl` nhãn dưới số · `.mark` gạch chân chạy.

## Bố cục
`.row` (flex, gap 28) · `.col` · `.grid.g2/.g3/.g4/.g5` · `.center` · `.between` · `.rule` (đường kẻ 1px).

## Thành phần
| Class | Ghi chú |
|---|---|
| `.card` (`.soft`, `.flat`), `.card .top-bar` | Thẻ trắng bo 22px; `.top-bar` thanh màu trên đỉnh (đặt `background`) |
| `.ico` (`.sm` `.lg`) + màu `.c-mint .c-clay .c-gold .c-sky .c-plum .c-navy` | Ô icon bo góc; bên trong `<i data-i="...">` |
| `.pill` (`.clay .gold .sky .navy .ghost`) | Nhãn bo tròn |
| `ul.ticks > li` | Danh sách có dấu tích |
| `.stat > .v + .k` | Số liệu nhỏ (60px) |
| `.bar-track > .bar-fill style="--w:87%;--d:4"` | Thanh tiến độ chạy |
| `.browser > .bar(i,i,i,span) + .scr > img` | Khung trình duyệt cho ảnh chụp web |
| `.phone > .scr > img` | Khung điện thoại 300px |
| `.shot > img + .cap` | Ảnh bo góc có nhãn |
| `.callout` | Chú thích nổi đè lên ảnh (đặt `left/top`) |
| `.bg-grid`, `.blob.b1/.b2` | Trang trí nền (đang tắt ở bản v2, bật bằng CSS riêng nếu cần) |

## Hiệu ứng (`data-a`)
`up down left right fade zoom pop blur rise wipe`, thứ tự bằng `style="--d:N"` (mỗi bước 90ms). Vẽ nét SVG: `class="draw" style="--len:1200"`. Chuyển động liên tục: `.kb` (Ken Burns ảnh nền), `.pulse`, `.bob`, `.spin-slow`. Parallax theo chuột: `data-par="15"`.

## Icon có sẵn (`<i data-i="…">`)
map store qr search route phone shield chart check users gov clipboard tag db layers cart truck globe spark wallet bell log lock msg cube arrow award zap link monitor usercheck flag file sync eye target clock edit home pin wifi grid x refresh star handshake video mic camera heart scan translate building. Thiếu icon thì thêm path SVG 24×24 (stroke) vào `ICONS` trong `assets/deck.js`.

## Mẫu bố cục: chọn slide gần nhất rồi copy
Khuôn mẫu (`template/slides/`): `01-bia` bìa tối · `02-noi-dung` mục lục 4 phần · `03-ba-y-chinh` 3 thẻ icon · `04-so-lieu` 4 số lớn + bảng tiến độ tối · `05-cam-on` cảm ơn + liên hệ.
