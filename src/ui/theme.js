// Hệ thống giao diện (Themes) cho Trang chủ và Trình sửa OpenDeck: 5 bảng màu sáng/tối đồng bộ tức thì giữa các cửa sổ.
(() => {
  const KEY = 'hp-ui-theme';
  const THEMES = [
    { id: 'paper', name: 'Sáng ấm', desc: 'Tinh tế · Cam san hô', dark: false, swatches: ['#fffaf7', '#c43e1c'] },
    { id: 'ocean', name: 'Biển xanh', desc: 'Trong trẻo · Xanh lam', dark: false, swatches: ['#f2f7ff', '#1e5fe0'] },
    { id: 'emerald', name: 'Rừng xanh', desc: 'Tươi mát · Ngọc lục bảo', dark: false, swatches: ['#f2faf6', '#0f7a5a'] },
    { id: 'midnight', name: 'Đêm sâu', desc: 'Tối hiện đại · Đêm mượt', dark: true, swatches: ['#121621', '#ff6b4a'] },
    { id: 'sunset', name: 'Hoàng hôn', desc: 'Tối trầm ấm · Tím hồng', dark: true, swatches: ['#161121', '#f05d7b'] },
  ];

  const find = id => THEMES.find(t => t.id === id) || THEMES[0];
  let current = 'paper';
  try {
    current = find(localStorage.getItem(KEY) || 'paper').id;
  } catch {}

  // Áp ngay lập tức lên <html> trước khi DOM vẽ xong để tránh chớp màu.
  document.documentElement.dataset.theme = current;

  function updateUi() {
    const t = find(current);
    const sw = document.getElementById('themeSwatch');
    if (sw) {
      sw.style.background = `linear-gradient(135deg, ${t.swatches[0]} 48%, ${t.swatches[1]} 52%)`;
    }
    const pop = document.getElementById('themePop');
    if (pop) {
      pop.querySelectorAll('.themeOpt').forEach(btn => {
        const on = btn.dataset.themeId === t.id;
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-checked', String(on));
        const chk = btn.querySelector('.thChk');
        if (chk) chk.textContent = on ? '✓' : '';
      });
    }
  }

  function apply(id, save = true) {
    const t = find(id);
    current = t.id;
    document.documentElement.dataset.theme = t.id;
    if (save) {
      try { localStorage.setItem(KEY, t.id); } catch {}
    }
    updateUi();
    return t;
  }

  function renderMenu() {
    const pop = document.getElementById('themePop');
    if (!pop) return;
    const cur = find(current);
    pop.innerHTML = `<div class="h">Giao diện (Themes)</div>` + THEMES.map(t => {
      const on = t.id === cur.id;
      return `<button type="button" class="it themeOpt${on ? ' on' : ''}" data-theme-id="${t.id}" role="menuitemradio" aria-checked="${on}">
        <span class="thSw" style="background:linear-gradient(135deg, ${t.swatches[0]} 48%, ${t.swatches[1]} 52%)"></span>
        <span class="thMeta"><b>${t.name}</b><small>${t.desc}</small></span>
        <span class="thChk">${on ? '✓' : ''}</span>
      </button>`;
    }).join('');
    pop.onclick = e => {
      const btn = e.target.closest('[data-theme-id]');
      if (!btn) return;
      apply(btn.dataset.themeId, true);
      pop.classList.remove('on');
      const trig = document.getElementById('bTheme');
      if (trig) trig.setAttribute('aria-expanded', 'false');
    };
    updateUi();
  }

  function init() {
    renderMenu();
    updateUi();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.addEventListener('storage', e => {
    if (e.key === KEY && e.newValue) apply(e.newValue, false);
  });

  window.HP_THEME = { THEMES, apply, renderMenu, current: () => current };
})();
