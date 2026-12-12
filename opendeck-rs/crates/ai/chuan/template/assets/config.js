/* =========================================================
   CẤU HÌNH CHUNG: sửa ở đây, mọi slide tự cập nhật.
   - DECK: thông tin hiển thị. Phần tử có data-cfg="org" sẽ lấy DECK.org.
   - SLIDES: thứ tự trình chiếu (file nằm trong slides/). Số trang tự đánh.
     "notes": ghi chú người nói, chỉ hiện trên màn người trình bày (HTML Presenter).
   ========================================================= */
window.DECK = {
  title:    "Tên bài trình bày",
  subtitle: "Dòng mô tả ngắn",
  org:      "[Tên đơn vị trình bày]",
  date:     "Tháng 12/2026",
  place:    "[Địa điểm]",
  contact:  "[Họ tên] · [Số điện thoại] · [Email]"
};

window.SLIDES = [
  { file: "01-bia.html",      title: "Trang bìa",
    notes: "Chào hỏi, giới thiệu bản thân và đơn vị. Nêu mục đích buổi trình bày trong 1 câu." },
  { file: "02-noi-dung.html", title: "Nội dung trình bày",
    notes: "Đi nhanh qua 4 phần, nói rõ thời lượng dự kiến." },
  { file: "03-ba-y-chinh.html", title: "Ba ý chính",
    notes: "Mỗi thẻ một ý, nói ví dụ cụ thể cho từng ý." },
  { file: "04-so-lieu.html",  title: "Số liệu nổi bật",
    notes: "Nhấn vào con số lớn nhất trước. Nêu nguồn và thời điểm số liệu." },
  { file: "05-cam-on.html",   title: "Cảm ơn",
    notes: "Cảm ơn, mời đặt câu hỏi." }
];
