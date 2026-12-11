// Header dùng chung: nút phụ bấm hộ nút chính, ẩn/hiện cột trái, qua lại giữa trang cá nhân và bộ slide.
(() => {
  const $ = id => document.getElementById(id), B = document.body, home = !B.classList.contains('ed');
  // Cửa sổ to (màn 2K, 4K, trình duyệt thu nhỏ trang) thì phóng cột và chữ theo, xem scale.css.
  const scale = () => document.documentElement.style.setProperty('--ui', Math.max(1, Math.min(2.4, innerWidth / 1440, innerHeight / 760)).toFixed(2));
  scale(); addEventListener('resize', scale);
  document.querySelectorAll('[data-for]').forEach(b => b.addEventListener('click', () => $(b.dataset.for).click()));
  if (localStorage.getItem('hp-noside')) B.classList.add('noside');
  $('bSide').addEventListener('click', () => localStorage.setItem('hp-noside', B.classList.toggle('noside') ? '1' : ''));
  hp.init().then(i => { B.classList.toggle('mac', i.platform === 'darwin'); if (home) sync(i.deck); });
  if (!home) return;
  let deck = null;
  function paint() {
    const on = B.classList.contains('has');
    B.classList.toggle('deck', !!deck);
    $('bAiNew').disabled = !on; $('bBackDeck').disabled = on || !deck; $('bSide').disabled = !on;
    $('bDeckTab').classList.toggle('on', on); document.querySelector('.tile').classList.toggle('on', !on);
    document.querySelectorAll('[data-export]').forEach(b => b.disabled = !deck);
  }
  const sync = d => { deck = d; paint(); };
  const go = on => B.classList.toggle('has', on);
  hp.on('deck', sync);
  new MutationObserver(paint).observe(B, { attributes: true, attributeFilter: ['class'] });
  $('bAiNew').onclick = $('mHome').onclick = () => go(false);
  $('bBackDeck').onclick = $('bDeckTab').onclick = () => deck && go(true);
  document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { go(false); document.querySelector(`[data-lib=${b.dataset.go}]`).click(); });
  paint();
})();
