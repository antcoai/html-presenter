// Từ điển giao diện Việt / Anh dùng chung cho cả Node (menu) và trình duyệt (src/ui).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HP_I18N = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const STRINGS = {
    vi: {
      appName: 'OpenDeck',
      heroPrompt: 'Bạn muốn trình bày điều gì?',
      heroLead: 'Mô tả ý tưởng hoặc đính kèm tài liệu — dựng slide sắc nét, duyệt dàn ý và trình chiếu tương tác ngay.',
      openZipShort: 'Mở .zip / .hpdeck…',
      newDeck: 'Tạo mới',
      newDeckTitle: 'Tạo bộ slide mới từ mẫu chuẩn',
      openPack: 'Mở gói…',
      openDir: 'Mở thư mục…',
      openZip: 'chọn file .zip…',
      screenLabel: 'Màn chiếu',
      exportPdf: 'Xuất PDF',
      edit: 'Chỉnh sửa',
      presentStart: 'Trình chiếu từ đầu',
      presentCur: 'Từ slide này',
      heroTitle: 'Trình chiếu slide HTML',
      heroSub: 'Mở một gói slide, cắm máy chiếu, bấm <b>Trình chiếu</b>. Slide lên màn chiếu, còn màn này hiện ghi chú, đồng hồ và slide kế tiếp.',
      dropTitle: 'Kéo thả thư mục gói slide hoặc file .zip vào đây',
      orText: 'hoặc',
      chooseFolder: 'chọn thư mục…',
      chooseFromPc: 'chọn từ máy…',
      createSampleBtn: 'Tạo bộ slide mới từ mẫu chuẩn',
      recentTitle: 'Gần đây',
      specTitle: 'Chuẩn gói slide',
      notesTitle: 'Ghi chú',
      noDeckStatus: 'Chưa mở gói slide',
      langSwitch: 'EN',
      langTitle: 'Chuyển sang tiếng Anh (English)',
      // Presenter
      endShow: 'Kết thúc trình chiếu',
      displayBtn: 'Màn hình',
      phoneBtn: 'Điện thoại / QR',
      engageBtn: 'Tương tác',
      nextLabel: 'Tiếp theo',
      endLabel: 'Kết thúc trình chiếu',
      allSlidesTitle: 'Tất cả slide',
      closeEsc: 'Đóng (Esc)',
      // Editor
      editTitle: 'Chỉnh sửa',
      undo: 'Hoàn tác',
      redo: 'Làm lại',
      addText: 'Chữ',
      addImage: 'Ảnh',
      components: 'Thành phần',
      previewAnim: 'Xem hiệu ứng',
      saveZip: 'Lưu .zip',
      presentBtn: 'Trình chiếu',
      tabSlides: 'Slide',
      tabComps: 'Thành phần',
      addSlide: 'Slide mới',
      editorStatus: 'Nhấp để chọn · Nhấp tiếp để chọn khối bên trong · Nhấp đúp để sửa chữ · Kéo để di chuyển (Alt: bỏ hút) · Delete để xoá',
      // Menu
      menuFile: 'Tệp',
      menuOpenPack: 'Mở gói slide…',
      menuOpenDir: 'Mở thư mục gói slide…',
      menuOpenFile: 'Mở file .zip / .hpdeck / deck.json…',
      menuNewDeck: 'Tạo bộ slide mới…',
      menuRecent: 'Mở gần đây',
      menuEmpty: '(trống)',
      menuOpenFolder: 'Mở thư mục gói',
      menuReload: 'Tải lại gói',
      menuExportPdf: 'Xuất PDF…',
      menuQuit: 'Thoát',
      menuEdit: 'Sửa',
      menuCut: 'Cắt',
      menuCopy: 'Sao chép',
      menuPaste: 'Dán',
      menuSelectAll: 'Chọn tất cả',
      menuEditSlide: 'Chỉnh sửa slide…',
      menuShow: 'Trình chiếu',
      menuFromStart: 'Từ đầu',
      menuFromCur: 'Từ slide đang chọn',
      menuSwap: 'Đổi màn chiếu ↔ người trình bày',
      menuQrCycle: 'Hiện / ẩn mã QR khán giả',
      menuEndShow: 'Kết thúc trình chiếu',
      menuView: 'Hiển thị',
      menuDevTools: 'Công cụ phát triển',
      menuFullscreen: 'Toàn màn hình',
      menuWindow: 'Cửa sổ',
    },
    en: {
      appName: 'OpenDeck',
      heroPrompt: 'What would you like to present?',
      heroLead: 'Describe your idea or attach files — build sharp slides, review the outline, and present live.',
      openZipShort: 'Open .zip / .hpdeck…',
      newDeck: 'New Deck',
      newDeckTitle: 'Create a new slide deck from starter template',
      openPack: 'Open…',
      openDir: 'Open folder…',
      openZip: 'choose .zip file…',
      screenLabel: 'Display',
      exportPdf: 'Export PDF',
      edit: 'Edit',
      presentStart: 'Present from Start',
      presentCur: 'From Current',
      heroTitle: 'Present HTML Slides',
      heroSub: 'Open a slide deck, connect a projector, and click <b>Present</b>. Audience sees full-screen slides; you get notes, timer, and live interaction.',
      dropTitle: 'Drop a slide deck folder or .zip / .hpdeck file here',
      orText: 'or',
      chooseFolder: 'choose folder…',
      chooseFromPc: 'browse files…',
      createSampleBtn: 'Create New Deck from Starter Template',
      recentTitle: 'Recent',
      specTitle: 'Slide Deck Specification',
      notesTitle: 'Speaker Notes',
      noDeckStatus: 'No slide deck opened',
      langSwitch: 'VI',
      langTitle: 'Switch to Vietnamese (Tiếng Việt)',
      // Presenter
      endShow: 'End Show',
      displayBtn: 'Displays',
      phoneBtn: 'Remote / QR',
      engageBtn: 'Engage',
      nextLabel: 'Next Slide',
      endLabel: 'End of Presentation',
      allSlidesTitle: 'All Slides',
      closeEsc: 'Close (Esc)',
      // Editor
      editTitle: 'Editor',
      undo: 'Undo',
      redo: 'Redo',
      addText: 'Text',
      addImage: 'Image',
      components: 'Components',
      previewAnim: 'Preview',
      saveZip: 'Export .zip',
      presentBtn: 'Present',
      tabSlides: 'Slides',
      tabComps: 'Components',
      addSlide: 'New Slide',
      editorStatus: 'Click to select · Double-click text to edit · Drag to move (Alt: disable snap) · Delete to remove',
      // Menu
      menuFile: 'File',
      menuOpenPack: 'Open Slide Deck…',
      menuOpenDir: 'Open Deck Folder…',
      menuOpenFile: 'Open .zip / .hpdeck / deck.json…',
      menuNewDeck: 'New Slide Deck…',
      menuRecent: 'Open Recent',
      menuEmpty: '(empty)',
      menuOpenFolder: 'Open Deck Folder',
      menuReload: 'Reload Deck',
      menuExportPdf: 'Export PDF…',
      menuQuit: 'Quit',
      menuEdit: 'Edit',
      menuCut: 'Cut',
      menuCopy: 'Copy',
      menuPaste: 'Paste',
      menuSelectAll: 'Select All',
      menuEditSlide: 'Edit Slides…',
      menuShow: 'Slideshow',
      menuFromStart: 'From Beginning',
      menuFromCur: 'From Current Slide',
      menuSwap: 'Swap Presenter ↔ Audience',
      menuQrCycle: 'Toggle Audience QR',
      menuEndShow: 'End Show',
      menuView: 'View',
      menuDevTools: 'Developer Tools',
      menuFullscreen: 'Toggle Full Screen',
      menuWindow: 'Window',
    },
  };

  function t(lang, key, vars) {
    const dict = STRINGS[lang === 'en' ? 'en' : 'vi'] || STRINGS.vi;
    let s = dict[key] ?? STRINGS.vi[key] ?? key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
    }
    return s;
  }

  function applyI18n(lang, root) {
    const doc = root || (typeof document !== 'undefined' ? document : null);
    if (!doc) return;
    doc.querySelectorAll('[data-i18n]').forEach(el => {
      const k = el.getAttribute('data-i18n');
      if (el.hasAttribute('data-i18n-html')) el.innerHTML = t(lang, k);
      else el.textContent = t(lang, k);
    });
    doc.querySelectorAll('[data-i18n-title]').forEach(el => {
      el.title = t(lang, el.getAttribute('data-i18n-title'));
    });
    doc.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      el.placeholder = t(lang, el.getAttribute('data-i18n-placeholder'));
    });
  }

  return { STRINGS, t, applyI18n };
});
