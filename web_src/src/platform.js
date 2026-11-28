/* GoalWeaver platform layer: accounts, user menu, "my jobs", brain-inspired background, fonts. */
(function () {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const U = () => window.RSUI;
  const REDUCED = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const GW = window.GW = { server: false, accounts: null, user: null };

  // ------------------------------------------------------------------ fonts: Google Fonts in the <head>; a China mirror when self-hosted
  if (!window.claude) {
    const l = document.createElement('link'); l.rel = 'stylesheet';
    l.href = 'https://fonts.loli.net/css2?family=Orbitron:wght@500;700;800&family=ZCOOL+QingKe+HuangYou&display=swap';
    document.head.appendChild(l);
  }
  // optional lab photo behind the hero: put assets/hero.jpg next to index.html when self-hosting
  if (!window.claude) { const im = new Image(); im.onload = () => { const st = $('.hero2'); if (st) { st.style.setProperty('--hero-photo', 'url(assets/hero.jpg)'); st.classList.add('has-photo'); } }; im.src = 'assets/hero.jpg'; }

  // ------------------------------------------------------------------ brain-inspired background: a slowly drifting spiking network
  function neural(canvas) {
    const ctx = canvas.getContext('2d'); let W = 0, H = 0, dpr = 1, nodes = [], spikes = [], raf = 0, visible = true, last = 0;
    const resize = () => { const r = canvas.getBoundingClientRect(); dpr = Math.min(2, window.devicePixelRatio || 1); W = r.width; H = r.height; canvas.width = W * dpr; canvas.height = H * dpr; const n = Math.round(Math.min(110, Math.max(40, W * H / 16000))); nodes = Array.from({ length: n }, () => ({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - 0.5) * 0.12, vy: (Math.random() - 0.5) * 0.12, r: 0.8 + Math.random() * 1.8, glow: 0 })); };
    const step = (t) => {
      raf = 0; const dt = last ? Math.min(50, t - last) : 16; last = t; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const L = Math.min(150, Math.max(90, W / 9));
      for (const n of nodes) { if (!REDUCED) { n.x += n.vx * dt * 0.06; n.y += n.vy * dt * 0.06; if (n.x < 0 || n.x > W) n.vx *= -1; if (n.y < 0 || n.y > H) n.vy *= -1; } n.glow *= 0.94; }
      ctx.lineWidth = 0.6;
      for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) { const a = nodes[i], b = nodes[j]; const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < L) { ctx.strokeStyle = 'rgba(120,150,255,' + (0.16 * (1 - d / L)).toFixed(3) + ')'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); } }
      if (!REDUCED && Math.random() < 0.08 && spikes.length < 26) { const a = nodes[Math.floor(Math.random() * nodes.length)]; const near = nodes.filter((b) => b !== a && Math.hypot(a.x - b.x, a.y - b.y) < L); if (near.length) spikes.push({ a, b: near[Math.floor(Math.random() * near.length)], t: 0 }); }
      ctx.globalCompositeOperation = 'lighter';
      spikes = spikes.filter((s) => { s.t += dt / 700; if (s.t >= 1) { s.b.glow = 1; return false; } const x = s.a.x + (s.b.x - s.a.x) * s.t, y = s.a.y + (s.b.y - s.a.y) * s.t; const g = ctx.createRadialGradient(x, y, 0, x, y, 7); g.addColorStop(0, 'rgba(150,230,255,0.9)'); g.addColorStop(1, 'rgba(150,230,255,0)'); ctx.fillStyle = g; ctx.fillRect(x - 7, y - 7, 14, 14); return true; });
      for (const n of nodes) { ctx.fillStyle = 'rgba(170,190,255,' + (0.35 + 0.65 * n.glow).toFixed(3) + ')'; ctx.beginPath(); ctx.arc(n.x, n.y, n.r + n.glow * 2.2, 0, 6.2832); ctx.fill(); }
      ctx.globalCompositeOperation = 'source-over';
      if (!REDUCED && visible && !document.hidden) raf = requestAnimationFrame(step);
    };
    resize(); new ResizeObserver(() => { resize(); if (!raf) raf = requestAnimationFrame(step); }).observe(canvas);
    if ('IntersectionObserver' in window) new IntersectionObserver((e) => { visible = e[0].isIntersecting; if (visible && !raf) { last = 0; raf = requestAnimationFrame(step); } }).observe(canvas);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !raf) { last = 0; raf = requestAnimationFrame(step); } });
    raf = requestAnimationFrame(step);
  }

  // ------------------------------------------------------------------ accounts
  async function api(method, path, body) {
    const r = await fetch('api/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    let j = {}; try { j = await r.json(); } catch (_) { /* empty */ }
    if (!r.ok) { const e = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e; } return j;
  }
  function renderAcct() {
    const box = $('#acct'); if (!box) return; const u = GW.user;
    if (!u) { box.innerHTML = '<button class="btn-acct" type="button" data-login>登录 / 注册</button>'; bindLoginButtons(); return; }
    const av = u.avatar ? '<img src="' + esc(u.avatar) + '" alt="" referrerpolicy="no-referrer">' : '<span>' + esc((u.name || u.email || '?').slice(0, 1).toUpperCase()) + '</span>';
    box.innerHTML = '<button class="acct-btn" type="button" id="acct-btn" aria-haspopup="menu" aria-expanded="false"><i class="avatar">' + av + '</i><b>' + esc(u.name || u.email) + '</b></button>'
      + '<div class="acct-menu" id="acct-menu" role="menu" hidden><div class="acct-who">' + esc(u.email || ('GitHub：' + (u.github || ''))) + (u.role === 'admin' ? '<em>管理员</em>' : '') + '</div>'
      + '<a role="menuitem" href="#check" id="m-jobs">我的任务</a><button role="menuitem" type="button" id="m-pw">设置密码</button>' + (u.role === 'admin' ? '<button role="menuitem" type="button" id="m-admin">用户管理</button>' : '') + '<button role="menuitem" type="button" id="m-out">退出登录</button></div>';
    const btn = $('#acct-btn'), menu = $('#acct-menu');
    btn.onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); };
    document.addEventListener('click', () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); });
    $('#m-out').onclick = async () => { try { await api('POST', 'auth/logout', {}); } catch (_) { /* ignore */ } GW.user = null; renderAcct(); renderMyJobs(); U().toast('已退出登录'); };
    $('#m-pw').onclick = async () => { const p = window.prompt('设置新密码（至少 8 位）'); if (!p) return; try { await api('POST', 'auth/password', { password: p }); U().toast('密码已更新'); } catch (e) { U().toast(e.message, 5000); } };
    if ($('#m-admin')) $('#m-admin').onclick = openAdmin;
  }
  function bindLoginButtons() { $$('[data-login]').forEach((b) => { if (!b.dataset.bound) { b.dataset.bound = '1'; b.addEventListener('click', () => openLogin()); } }); }
  function openLogin(tab) {
    const dlg = $('#login-dialog'), body = $('#login-body'); const A = GW.accounts;
    if (!GW.server || !A) {
      body.innerHTML = '<div class="login-local"><p class="lede-sm">你正在使用<b>在线体验版</b>：无需登录，数据体检、三维空间、离线训练场、基准选型等浏览器功能都可以直接使用，数据不会离开你的电脑。</p><p>部署到实验室服务器后，可以用<b>邮箱</b>或 <b>GitHub 账号</b>登录，获得个人任务空间、全量数据分析和 GPU 深度体检。</p><div class="btn-row"><button class="btn" type="button" data-close>继续体验</button><a class="btn-ghost" href="#deploy" data-close>查看部署方法</a></div></div>';
    } else {
      const m = A.methods; const tabs = [['pw', '邮箱密码']]; if (m.email_code) tabs.push(['code', '邮箱验证码']); if (m.signup === 'open') tabs.push(['reg', '注册']);
      const cur = tab && tabs.some((t) => t[0] === tab) ? tab : tabs[0][0];
      body.innerHTML = '<div class="login-tabs" role="tablist">' + tabs.map(([k, t]) => '<button role="tab" type="button" data-tab="' + k + '" aria-selected="' + (k === cur) + '">' + t + '</button>').join('') + '</div><form class="login-form" id="login-form" novalidate></form>'
        + (m.github ? '<div class="or"><span>或</span></div><a class="btn-gh" href="api/auth/github/login?next=' + encodeURIComponent(location.hash || '#check') + '"><svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.72 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.13 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.11.16 1.93.08 2.13.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>用 GitHub 账号登录</a>' : '')
        + '<p class="login-note">' + (m.signup === 'code' ? '首次使用请选择“邮箱验证码”，验证后自动创建账号。' : m.signup === 'closed' ? '本站仅向已开通账号的成员开放，如需账号请联系管理员。' : '首次使用可直接注册，或用邮箱验证码 / GitHub 登录自动创建账号。') + '</p>';
      $$('[data-tab]', body).forEach((b) => { b.onclick = () => openLogin(b.dataset.tab); });
      const f = $('#login-form');
      const field = (id, label, type, ph, auto) => '<label class="lf"><span>' + label + '</span><input id="' + id + '" type="' + type + '" placeholder="' + ph + '" autocomplete="' + auto + '" required></label>';
      if (cur === 'pw') { f.innerHTML = field('lg-email', '邮箱', 'email', 'name@example.com', 'email') + field('lg-pw', '密码', 'password', '至少 8 位', 'current-password') + '<button class="btn btn-block" type="submit">登录</button><p class="err" id="lg-err" role="alert"></p>'; f.onsubmit = (e) => { e.preventDefault(); doLogin('auth/login', { email: $('#lg-email').value, password: $('#lg-pw').value }); }; }
      if (cur === 'reg') { f.innerHTML = field('lg-name', '称呼', 'text', '你的名字或昵称', 'name') + field('lg-email', '邮箱', 'email', 'name@example.com', 'email') + field('lg-pw', '密码', 'password', '至少 8 位', 'new-password') + '<button class="btn btn-block" type="submit">注册并登录</button><p class="err" id="lg-err" role="alert"></p>'; f.onsubmit = (e) => { e.preventDefault(); doLogin('auth/register', { name: $('#lg-name').value, email: $('#lg-email').value, password: $('#lg-pw').value }); }; }
      if (cur === 'code') {
        f.innerHTML = field('lg-email', '邮箱', 'email', 'name@example.com', 'email') + '<label class="lf"><span>验证码</span><span class="code-row"><input id="lg-code" type="text" inputmode="numeric" maxlength="6" placeholder="6 位数字" autocomplete="one-time-code" required><button class="btn-ghost" type="button" id="lg-send">获取验证码</button></span></label><button class="btn btn-block" type="submit">登录</button><p class="err" id="lg-err" role="alert"></p>';
        $('#lg-send').onclick = async () => { const b = $('#lg-send'); b.disabled = true; try { await api('POST', 'auth/email/send', { email: $('#lg-email').value }); $('#lg-err').textContent = ''; let n = 60; const t = setInterval(() => { b.textContent = n-- + ' 秒后可重发'; if (n < 0) { clearInterval(t); b.textContent = '重新获取'; b.disabled = false; } }, 1000); U().toast('验证码已发送，请查收邮件'); } catch (e) { $('#lg-err').textContent = e.message; b.disabled = false; } };
        f.onsubmit = (e) => { e.preventDefault(); doLogin('auth/email/verify', { email: $('#lg-email').value, code: $('#lg-code').value }); };
      }
    }
    $$('[data-close]', body).forEach((b) => { b.addEventListener('click', () => dlg.close()); });
    if (!dlg.open) dlg.showModal();
  }
  async function doLogin(path, payload) {
    const err = $('#lg-err'); err.textContent = ''; const btn = $('#login-form button[type=submit]'); btn.disabled = true;
    try { const r = await api('POST', path, payload); GW.user = r.user; $('#login-dialog').close(); renderAcct(); renderMyJobs(); U().toast('欢迎，' + (r.user.name || r.user.email)); if (GW.pending) { const p = GW.pending; GW.pending = null; p(); } }
    catch (e) { err.textContent = e.message; } finally { btn.disabled = false; }
  }
  async function openAdmin() {
    const dlg = $('#login-dialog'), body = $('#login-body');
    body.innerHTML = '<p class="muted">正在读取用户列表……</p>'; if (!dlg.open) dlg.showModal();
    try {
      const { users } = await api('GET', 'admin/users'); const d = (t) => (t ? new Date(t * 1000).toLocaleString('zh-CN', { hour12: false }) : '—');
      body.innerHTML = '<h3 style="font-size:17px;margin-bottom:10px">用户管理（' + users.length + '）</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>用户</th><th>角色</th><th>注册</th><th>最近登录</th><th></th></tr></thead><tbody>' + users.map((u) => '<tr><td>' + esc(u.name || '') + '<div class="small muted">' + esc(u.email || ('GitHub ' + (u.github || ''))) + '</div></td><td>' + (u.role === 'admin' ? '管理员' : '成员') + '</td><td class="small">' + d(u.created) + '</td><td class="small">' + d(u.last_login) + '</td><td><button class="btn-ghost btn-sm" type="button" data-uid="' + u.id + '" data-dis="' + (u.disabled ? 0 : 1) + '">' + (u.disabled ? '恢复' : '停用') + '</button></td></tr>').join('') + '</tbody></table></div>';
      $$('[data-uid]', body).forEach((b) => { b.onclick = async () => { await api('POST', 'admin/users', { id: +b.dataset.uid, disabled: b.dataset.dis === '1' }); openAdmin(); }; });
    } catch (e) { body.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; }
  }
  async function renderMyJobs() {
    const box = $('#my-jobs'); if (!box) return;
    if (!GW.server || !GW.user) { box.hidden = true; return; }
    box.hidden = false; box.innerHTML = '<h2>我的任务</h2><p class="muted small">正在读取……</p>';
    try {
      const { jobs } = await api('GET', 'jobs'); const st = { done: ['good', '完成'], running: ['info', '运行中'], queued: ['info', '排队'], error: ['bad', '失败'] };
      box.innerHTML = '<h2>我的任务</h2>' + (jobs.length ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>数据</th><th>状态</th><th>提交时间</th><th></th></tr></thead><tbody>' + jobs.map((j) => { const s = st[j.state] || ['info', j.state]; const nm = j.name || (j.source && (j.source.repo_id || j.source.path || j.source.type)) || j.job_id; return '<tr><td>' + esc(String(nm).split('/').pop()) + (j.deep ? '<span class="tag">GPU</span>' : '') + '</td><td><span class="chip sev-' + s[0] + '"><i></i>' + s[1] + '</span></td><td class="small">' + (j.created ? new Date(j.created * 1000).toLocaleString('zh-CN', { hour12: false }) : '—') + '</td><td>' + (j.state === 'done' ? '<button class="btn-quiet btn-sm" type="button" data-job="' + j.job_id + '">打开报告</button>' : '') + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="muted">还没有任务。上传一份数据开始第一次体检。</p>');
      $$('[data-job]', box).forEach((b) => { b.onclick = async () => { try { const rep = await api('GET', 'jobs/' + b.dataset.job + '/report'); U().setReport(rep, { kind: 'server', jobId: b.dataset.job }); location.hash = '#report'; } catch (e) { U().toast(e.message, 5000); } }; });
    } catch (e) { box.innerHTML = '<h2>我的任务</h2><p class="err">' + esc(e.message) + '</p>'; }
  }
  GW.requireLogin = (then) => { GW.pending = then || null; openLogin(); };
  GW.onServer = async (health) => {
    GW.server = true; GW.accounts = health.accounts || null; if (!GW.accounts) { const a = $('#acct'); if (a) a.hidden = true; return; }
    try { const me = await api('GET', 'auth/me'); GW.user = me.user; GW.accounts = { mode: me.mode, methods: me.methods }; } catch (_) { /* ignore */ }
    renderAcct(); renderMyJobs();
    if (GW.accounts.mode === 'required' && !GW.user) { const b = $('#login-banner'); if (b) b.hidden = false; }
  };
  GW.myJobs = renderMyJobs;

  function init() {
    const c = $('#neural'); if (c) neural(c);
    $$('[data-copy]').forEach((b) => { b.addEventListener('click', async () => { const v = b.dataset.copy; let ok = false; try { await navigator.clipboard.writeText(v); ok = true; } catch (_) { const ta = document.createElement('textarea'); ta.value = v; document.body.appendChild(ta); ta.select(); try { ok = document.execCommand('copy'); } catch (__) { ok = false; } ta.remove(); } if (U()) U().toast(ok ? '已复制：' + v : '复制失败，请手动选择：' + v); }); });
    bindLoginButtons(); renderAcct();
    const m = /#login-error=(.*)$/.exec(location.hash); if (m) { setTimeout(() => { if (U()) U().toast('GitHub 登录失败：' + decodeURIComponent(m[1]), 7000); }, 600); history.replaceState(null, '', location.pathname + '#check'); }
    $('#login-dialog').addEventListener('click', (e) => { if (e.target === $('#login-dialog')) $('#login-dialog').close(); });
    $('#login-close').onclick = () => $('#login-dialog').close();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
