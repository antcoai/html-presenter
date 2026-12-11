// Thư viện khối dựng sẵn (dùng class của design system deck.css, vẫn hiển thị được ở bộ slide khác).
'use strict';
const B = (id, name, group, w, html) => ({ id, name, group, w, html, builtin: true });

module.exports = [
  B('title', 'Tiêu đề', 'Chữ', 1640, '<h2 class="h2" data-a="up">Tiêu đề nêu <em>kết luận</em></h2>'),
  B('kicker', 'Nhãn phần', 'Chữ', 600, '<div class="up" style="color:var(--teal-2,#18705f);font-size:17px;letter-spacing:.14em" data-a="fade">I. Tên phần</div>'),
  B('para', 'Đoạn văn', 'Chữ', 800, '<p class="t24" data-a="up">Đoạn văn mới. Nhấp đúp để sửa nội dung.</p>'),
  B('lead', 'Câu dẫn', 'Chữ', 1200, '<p class="lead" data-a="up" style="margin:0">Một câu dẫn giải thích ý chính của slide.</p>'),
  B('ticks', 'Danh sách tích', 'Chữ', 760, '<ul class="ticks" data-a="up"><li><span><b>Ý thứ nhất</b>: giải thích ngắn</span></li><li><span><b>Ý thứ hai</b>: giải thích ngắn</span></li><li><span><b>Ý thứ ba</b>: giải thích ngắn</span></li></ul>'),
  B('pill', 'Nhãn bo tròn', 'Thành phần', 260, '<span class="pill" data-a="pop"><i data-i="spark"></i>Nhãn mới</span>'),
  B('card', 'Thẻ có icon', 'Thành phần', 480, '<div class="card" data-a="up"><div class="ico c-mint"><i data-i="target"></i></div><div class="t-lg" style="margin-top:24px">Tiêu đề thẻ</div><p class="t-md" style="margin-top:12px">Hai dòng mô tả ngắn cho thẻ này.</p></div>'),
  B('bignum', 'Số lớn', 'Số liệu', 360, '<div data-a="up"><div class="big-num"><span data-count="128"></span><small>%</small></div><div class="lbl">mô tả chỉ số</div></div>'),
  B('stat', 'Số liệu nhỏ', 'Số liệu', 280, '<div class="stat" data-a="up"><div class="v"><span data-count="2369"></span></div><div class="k">mô tả chỉ số</div></div>'),
  B('bar', 'Thanh tiến độ', 'Số liệu', 560, '<div data-a="up"><div class="row between" style="font-size:21px"><span>Hạng mục</span><b>75%</b></div><div class="bar-track" style="margin-top:12px"><div class="bar-fill" style="--w:75%"></div></div></div>'),
  B('box', 'Khối màu', 'Hình', 520, '<div data-a="fade" style="height:300px;border-radius:24px;background:var(--mint-soft,#e4f5ef)"></div>'),
  B('darkbox', 'Khối tối có chữ', 'Hình', 620, '<div data-a="right" style="padding:44px 46px;border-radius:28px;background:var(--navy,#0a2629);color:#fff"><div class="up" style="color:var(--mint-2,#7fdcc1)">Tiêu đề khối</div><p class="t22" style="color:rgba(255,255,255,.8);margin-top:16px">Nội dung trong khối tối.</p></div>'),
  B('line', 'Đường kẻ', 'Hình', 800, '<div class="rule" data-a="wipe"></div>'),
  B('icon', 'Icon', 'Hình', 84, '<div class="ico lg c-mint" data-a="pop"><i data-i="star"></i></div>'),
  B('browser', 'Khung trình duyệt', 'Ảnh', 900, '<div class="browser" data-a="up"><div class="bar"><i></i><i></i><i></i><span>example.com</span></div><div class="scr" style="height:480px;background:#eef2f1;display:grid;place-items:center;color:#9aa8aa;font-size:20px">Chọn khung này rồi bấm “Thay ảnh”</div></div>'),
];
