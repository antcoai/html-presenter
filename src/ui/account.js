// Bản web: tên người đang đăng nhập, đổi mật khẩu, quản lý tài khoản, đăng xuất. (App trên máy không cần đăng nhập.)
(async () => {
  if (!hp.auth) return;
  const $ = id => document.getElementById(id);
  const st = await hp.auth('state');
  if (!st.user) return;
  const b = document.createElement('button'); b.className = 'avatar'; b.textContent = st.user.name.trim().split(/\s+/).slice(-2).map(w => [...w][0]).join('').toUpperCase(); b.title = st.user.name; b.setAttribute('aria-label', 'Tài khoản ' + st.user.name); b.id = 'bAcc';
  (document.querySelector('.acts') || document.querySelector('.hStrip')).append(b);
  const say = (m, ok) => { $('accMsg').textContent = m || ''; $('accMsg').hidden = !m; $('accMsg').style.cssText = ok ? 'background:#dff6dd;color:#0b5a08' : ''; };
  const send = async (name, data) => { const r = await hp.auth(name, data); if (!r.ok) say(r.error); return r; };
  async function users() {
    $('accAdmin').hidden = !st.user.admin;
    if (!st.user.admin) return;
    const r = await send('users', {}); if (!r.ok) return;
    $('accSignup').checked = r.signup;
    $('accUsers').replaceChildren(...r.list.map(u => {
      const d = document.createElement('div'); d.className = 'u';
      const s = document.createElement('span'); s.textContent = u.name + ' '; const sm = document.createElement('small'); sm.textContent = u.username + (u.admin ? ' · quản trị' : ''); s.append(sm); d.append(s);
      if (u.id !== st.user.id) {
        const p = document.createElement('button'); p.className = 'b2'; p.textContent = 'Đặt lại mật khẩu';
        p.onclick = async () => { const pw = Array.from(crypto.getRandomValues(new Uint8Array(12)), x => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join(''); if ((await send('reset', { id: u.id, password: pw })).ok) say(`Mật khẩu mới của ${u.username}: ${pw}`, true); };
        const x = document.createElement('button'); x.className = 'b2'; x.textContent = 'Xoá';
        HPLib.twoStep(x, 'Xoá tài khoản?', async () => { if ((await send('remove', { id: u.id })).ok) users(); });
        d.append(p, x);
      }
      return d;
    }));
  }
  b.onclick = () => { say(''); $('accT').textContent = st.user.name; users(); $('dAcc').showModal(); };
  $('accOut').onclick = async () => { await hp.auth('logout', {}); location.href = '/login.html'; };
  $('accPw').onsubmit = async e => { e.preventDefault(); const f = e.target; if ((await send('password', { old: f.old.value, password: f.password.value })).ok) { f.reset(); say('Đã đổi mật khẩu.', true); } };
  $('accAdd').onsubmit = async e => { e.preventDefault(); const f = e.target; if ((await send('add', { username: f.username.value, name: f.name.value, password: f.password.value })).ok) { f.reset(); say('Đã tạo tài khoản.', true); users(); } };
  $('accSignup').onchange = e => send('signup', { on: e.target.checked });
})();
