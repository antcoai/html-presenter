// Nút mở bảng chọn gọn trên thanh đầu: <div class="menu"><button data-menu>…</button><div class="pop">…</div></div>
(() => {
  const close = except => document.querySelectorAll('[data-menu][aria-expanded=true]').forEach(b => { if (b !== except) { b.setAttribute('aria-expanded', 'false'); b.nextElementSibling.classList.remove('on'); } });
  document.querySelectorAll('[data-menu]').forEach(b => {
    b.setAttribute('aria-expanded', 'false');
    b.onclick = e => { e.stopPropagation(); close(b); const on = b.nextElementSibling.classList.toggle('on'); b.setAttribute('aria-expanded', String(on)); };
  });
  addEventListener('click', () => close());
  addEventListener('blur', () => close());           // nhấp vào slide (iframe)
  addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
})();
