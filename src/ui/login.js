(async () => {
  const $ = id => document.getElementById(id), f = $('f');
  const T = {
    login: ['Đăng nhập', 'Vào trang cá nhân để quản lý slide và video.', 'Đăng nhập', 'Chưa có tài khoản? Đăng ký'],
    register: ['Đăng ký', 'Tạo tài khoản để có trang slide và video của riêng bạn.', 'Tạo tài khoản', 'Đã có tài khoản? Đăng nhập'],
    setup: ['Tạo tài khoản quản trị', 'Lần đầu sử dụng: tạo tài khoản cho chủ máy. Mật khẩu ít nhất 8 ký tự.', 'Tạo và vào trang cá nhân', ''],
  };
  let mode = 'login', st = {};
  const err = m => { $('err').textContent = m || ''; $('err').hidden = !m; };
  function show(m) {
    mode = m; [$('h').textContent, $('sub').textContent, $('go').textContent, $('sw').textContent] = T[m];
    $('lName').hidden = m === 'login'; $('sw').hidden = m === 'setup' || !st.signup;
    f.password.autocomplete = m === 'login' ? 'current-password' : 'new-password'; err('');
  }
  const call = (n, d) => fetch('/api/auth/' + n, d ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) } : {}).then(r => r.json());
  $('sw').onclick = () => show(mode === 'login' ? 'register' : 'login');
  f.onsubmit = async e => {
    e.preventDefault(); err(''); $('go').disabled = true;
    try {
      const r = await call(mode, { username: f.username.value, password: f.password.value, name: f.name.value });
      if (r.ok) { location.href = '/'; return; }
      err(r.error);
    } catch { err('Không kết nối được máy chủ.'); }
    $('go').disabled = false;
  };
  st = await call('state');
  if (st.user) { location.href = '/'; return; }
  show(st.canSetup ? 'setup' : 'login');
  if (st.empty && !st.canSetup) err('Máy chủ chưa có tài khoản. Hãy mở app ngay trên máy chủ (localhost) để tạo tài khoản quản trị.');
})();
