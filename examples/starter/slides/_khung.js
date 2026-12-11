// Giao thức tuỳ chọn: báo app khi slide sẵn sàng, chạy hiệu ứng khi app gửi "play".
(function () {
  const inFrame = window.parent !== window;
  function play() { document.body.classList.remove('go'); void document.body.offsetWidth; document.body.classList.add('go'); }
  addEventListener('message', e => { if (e.data && e.data.deck === 'play') play(); });
  document.fonts.ready.then(() => inFrame ? parent.postMessage({ deck: 'ready' }, '*') : play());
})();
