/* ReachScope UI */
(function () {
  'use strict';
  const RS = window.RS;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
  const pct = (x, d = 0) => (isNum(x) ? (x * 100).toFixed(d) + '%' : '—');
  const fx = (x, d = 2) => (isNum(x) ? x.toFixed(d) : '—');
  const int = (x) => (isNum(x) ? Math.round(x).toLocaleString('zh-CN') : '—');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const avg = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const REDUCED = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const bytes = (b) => (b > 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : (b / 1e3).toFixed(0) + ' KB');

  let toastTimer = null;
  function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms || 3600); }

  // ------------------------------------------------------------------ platform capabilities
  const CAP = { inClaude: !!(window.claude && typeof window.claude.use === 'function'), downloads: null, sample: null };
  if (CAP.inClaude) {
    window.claude.use('downloads').then((d) => { CAP.downloads = d; }).catch(() => {});
    window.claude.use('sample').then((s) => { CAP.sample = s; const b = $('#ai-btn'); if (b && s) b.hidden = false; }).catch(() => {});
  }
  async function saveFile(filename, data, mime) {
    if (CAP.inClaude) {
      if (!CAP.downloads) { toast('这个视图里不能下载文件。可以把页面部署到你的服务器上使用下载功能。', 5000); return false; }
      try { await CAP.downloads.save({ filename, data }); toast('已保存 ' + filename); return true; }
      catch (e) { if (e && e.code === 'declined') return false; if (e && e.code === 'too_large') { toast('文件太大，无法在这里保存。请用服务器模式导出。', 5000); return false; } toast('保存失败：' + ((e && (e.message || e.code)) || '未知原因'), 5000); return false; }
    }
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); return true;
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('已复制到剪贴板'); return; } catch (_) { /* fall back */ }
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('已复制到剪贴板'); } catch (_) { toast('复制失败，请手动选择文本'); } ta.remove();
  }

  // ------------------------------------------------------------------ OGBench reference results (Park et al., ICLR 2025, Tables 2 and 5)
  const METHODS = ['GCBC', 'GCIVL', 'GCIQL', 'QRL', 'CRL', 'HIQL'];
  const OGB = `pointmaze-medium-navigate 9 63 53 82 29 79|pointmaze-large-navigate 29 45 34 86 39 58|pointmaze-giant-navigate 1 0 0 68 27 46|pointmaze-teleport-navigate 25 45 24 4 24 18|pointmaze-medium-stitch 23 70 21 80 0 74|pointmaze-large-stitch 7 12 31 84 0 13|pointmaze-giant-stitch 0 0 0 50 0 0|pointmaze-teleport-stitch 31 44 25 9 4 34|antmaze-medium-navigate 29 72 71 88 95 96|antmaze-large-navigate 24 16 34 75 83 91|antmaze-giant-navigate 0 0 0 14 16 65|antmaze-teleport-navigate 26 39 35 35 53 42|antmaze-medium-stitch 45 44 29 59 53 94|antmaze-large-stitch 3 18 7 18 11 67|antmaze-giant-stitch 0 0 0 0 0 2|antmaze-teleport-stitch 31 39 17 24 31 36|antmaze-medium-explore 2 19 13 1 3 37|antmaze-large-explore 0 10 0 0 0 4|antmaze-teleport-explore 2 32 7 2 20 34|humanoidmaze-medium-navigate 8 24 27 21 60 89|humanoidmaze-large-navigate 1 2 2 5 24 49|humanoidmaze-giant-navigate 0 0 0 1 3 12|humanoidmaze-medium-stitch 29 12 12 18 36 88|humanoidmaze-large-stitch 6 1 0 3 4 28|humanoidmaze-giant-stitch 0 0 0 0 0 3|antsoccer-arena-navigate 5 47 50 8 23 58|antsoccer-medium-navigate 2 4 7 2 3 13|antsoccer-arena-stitch 24 21 2 1 1 15|antsoccer-medium-stitch 2 1 0 0 0 4|visual-antmaze-medium-navigate 11 22 11 0 94 93|visual-antmaze-large-navigate 4 5 4 0 84 53|visual-antmaze-giant-navigate 0 1 0 0 47 6|visual-antmaze-teleport-navigate 5 8 6 6 48 37|visual-antmaze-medium-stitch 67 6 2 0 69 87|visual-antmaze-large-stitch 24 1 0 1 11 28|visual-antmaze-giant-stitch 0 0 0 0 0 0|visual-antmaze-teleport-stitch 32 1 1 1 32 37|visual-antmaze-medium-explore 0 0 0 0 0 0|visual-antmaze-large-explore 0 0 0 0 0 0|visual-antmaze-teleport-explore 0 0 0 0 1 19|visual-humanoidmaze-medium-navigate 0 0 0 0 1 0|visual-humanoidmaze-large-navigate 0 0 0 0 0 0|visual-humanoidmaze-giant-navigate 0 0 0 0 0 0|visual-humanoidmaze-medium-stitch 1 0 0 0 1 0|visual-humanoidmaze-large-stitch 0 0 0 0 0 0|visual-humanoidmaze-giant-stitch 0 0 0 0 0 0|cube-single-play 6 53 68 5 19 15|cube-double-play 1 36 40 1 10 6|cube-triple-play 1 1 3 0 4 3|cube-quadruple-play 0 0 0 0 0 0|scene-play 5 42 51 5 19 38|puzzle-3x3-play 2 6 95 1 3 12|puzzle-4x4-play 0 13 26 0 0 7|puzzle-4x5-play 0 7 14 0 1 4|puzzle-4x6-play 0 10 12 0 4 3|visual-cube-single-play 5 60 30 41 31 89|visual-cube-double-play 1 10 1 5 2 39|visual-cube-triple-play 15 14 15 16 17 21|visual-cube-quadruple-play 8 0 7 5 4 14|visual-scene-play 12 25 12 10 11 49|visual-puzzle-3x3-play 0 21 1 1 0 73|visual-puzzle-4x4-play 10 60 16 0 10 60|visual-puzzle-4x5-play 5 17 7 0 6 13|visual-puzzle-4x6-play 2 15 2 0 3 9|powderworld-easy-play 0 99 93 12 22 33|powderworld-medium-play 1 50 16 3 1 22|powderworld-hard-play 0 4 0 0 0 1|cube-single-noisy 8 71 99 25 38 41|cube-double-noisy 1 14 23 3 2 2|cube-triple-noisy 1 9 2 1 3 2|cube-quadruple-noisy 0 0 0 0 0 0|scene-noisy 1 26 26 9 1 25|puzzle-3x3-noisy 1 42 94 0 30 51|puzzle-4x4-noisy 0 20 29 0 0 16|puzzle-4x5-noisy 0 19 19 0 3 5|puzzle-4x6-noisy 0 17 18 0 6 2|visual-cube-single-noisy 14 75 48 10 39 99|visual-cube-double-noisy 5 17 22 6 6 59|visual-cube-triple-noisy 16 18 12 9 16 23|visual-cube-quadruple-noisy 9 0 2 0 8 12|visual-scene-noisy 13 23 12 2 15 50|visual-puzzle-3x3-noisy 1 20 26 0 1 70|visual-puzzle-4x4-noisy 7 47 49 0 6 84|visual-puzzle-4x5-noisy 6 14 19 0 7 14|visual-puzzle-4x6-noisy 2 12 17 0 2 14`
    .split('|').map((l) => { const p = l.split(' '); return { name: p[0] + '-v0', v: p.slice(1).map(Number) }; });

  // ------------------------------------------------------------------ compute backends
  const WORKER_GLUE = '\nconst __H = RS.makeHandlers();\nself.onmessage = async (ev) => { const m = ev.data || {}; const prog = (f, s, msg) => self.postMessage({ id: m.id, progress: [f, s, msg] });\n  try { const result = await __H[m.cmd](m.args || {}, prog); self.postMessage({ id: m.id, ok: true, result }); }\n  catch (e) { self.postMessage({ id: m.id, ok: false, error: (e && e.message) || String(e) }); } };\n';
  function makeLocalCore() {
    const pending = new Map(); let seq = 0; let worker = null; let mode = 'main'; const H = RS.makeHandlers();
    try {
      const src = $('#rs-core').textContent + WORKER_GLUE;
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      worker.onmessage = (ev) => { const m = ev.data; const p = pending.get(m.id); if (!p) return; if (m.progress) { if (p.onp) p.onp(m.progress[0], m.progress[1], m.progress[2]); return; } pending.delete(m.id); if (m.ok) p.res(m.result); else p.rej(new Error(m.error)); };
      worker.onerror = (ev) => { if (ev.preventDefault) ev.preventDefault(); for (const p of pending.values()) p.rej(new Error('后台计算线程出错' + (ev.message ? '：' + ev.message : ''))); pending.clear(); };
    } catch (e) { worker = null; }
    const viaWorker = (cmd, args, onp) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej, onp }); worker.postMessage({ id, cmd, args }); });
    const ready = (async () => {
      if (!worker) return 'main';
      try { await Promise.race([viaWorker('ping', {}), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))]); mode = 'worker'; }
      catch (e) { try { worker.terminate(); } catch (_) { /* ignore */ } worker = null; mode = 'main'; }
      return mode;
    })();
    return {
      ready,
      get mode() { return mode; },
      async call(cmd, args, onp) { await ready; if (worker) return viaWorker(cmd, args || {}, onp); return H[cmd](args || {}, (f, s, m) => { if (onp) onp(f, s, m); }); },
    };
  }
  async function detectServer() {
    if (CAP.inClaude) return null;
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 1500);
      const r = await fetch('api/health', { signal: ctl.signal, cache: 'no-store' }); clearTimeout(t);
      if (!r.ok) return null; const j = await r.json(); return j && j.service === 'reachscope' ? j : null;
    } catch (_) { return null; }
  }
  function makeServer(health) {
    let token = ''; try { token = localStorage.getItem('reachscope-token') || ''; } catch (_) { /* ignore */ }
    const hdr = () => (token ? { 'X-RS-Token': token } : {});
    const ensureToken = () => { if (health.token && !token) { const t = window.prompt('服务器需要访问口令（启动时的 --token）'); if (t) { token = t.trim(); try { localStorage.setItem('reachscope-token', token); } catch (_) { /* ignore */ } } } };
    async function j(method, path, body) {
      ensureToken();
      const r = await fetch('api/' + path, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, hdr()), body: body ? JSON.stringify(body) : undefined });
      if (r.status === 401 && window.GW && window.GW.accounts) { window.GW.requireLogin(); throw new Error('请先登录'); }
      if (r.status === 401) { const t = window.prompt('服务器需要访问口令（启动时的 --token）'); if (t) { token = t; try { localStorage.setItem('reachscope-token', t); } catch (_) { /* ignore */ } return j(method, path, body); } throw new Error('未授权'); }
      const txt = await r.text(); let data; try { data = JSON.parse(txt); } catch (_) { data = { error: txt.slice(0, 300) }; }
      if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status)); return data;
    }
    function upload(file, onp) {
      ensureToken();
      return new Promise((res, rej) => {
        const x = new XMLHttpRequest(); x.open('PUT', 'api/upload?name=' + encodeURIComponent(file.name));
        for (const [k, v] of Object.entries(hdr())) x.setRequestHeader(k, v);
        x.upload.onprogress = (e) => { if (e.lengthComputable) onp(e.loaded / e.total); };
        x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch (_) { /* ignore */ } if (x.status === 401 && window.GW && window.GW.accounts) { window.GW.requireLogin(); rej(new Error('请先登录后再上传')); return; }
        if (x.status === 401) { token = ''; try { localStorage.removeItem('reachscope-token'); } catch (_) { /* ignore */ } rej(new Error('口令不对，请重新选择文件，按提示输入正确口令')); } else if (x.status < 300) res(d); else rej(new Error(d.error || ('HTTP ' + x.status))); };
        x.onerror = () => rej(new Error('上传中断')); x.send(file);
      });
    }
    async function runJob(body, onp) {
      const { job_id } = await j('POST', 'jobs', body);
      for (;;) {
        await sleep(700); const st = await j('GET', 'jobs/' + job_id);
        if (onp) onp(st.progress || 0, st.stage || '', st.message || (st.state === 'queued' ? '排队中，等待空闲 GPU / CPU' : ''));
        if (st.state === 'done') break; if (st.state === 'error') throw new Error(st.error || '任务失败');
      }
      const rep = await j('GET', 'jobs/' + job_id + '/report'); rep._job = job_id; return rep;
    }
    return { health, j, upload, runJob };
  }

  // ------------------------------------------------------------------ state & routing
  const S = { core: null, server: null, report: null, base: null, cleaned: null, viewingCleaned: false, src: null, insp: null, file: null, uploadId: null, lastRun: null, domain: 'other', obsType: 'state', map: null, hero: null, ep: { filter: 'all', sort: 'id', page: 0 }, rules: null, plan: null, compare: null };
  const VIEWS = ['home', 'check', 'report', 'calibrate', 'space', 'lab', 'bench', 'method', 'deploy'];
  function route() {
    const h = (location.hash || '#home').slice(1) || 'home'; const v = VIEWS.includes(h) ? h : 'home';
    for (const x of VIEWS) $('#view-' + x).hidden = x !== v;
    $$('.nav a').forEach((a) => a.setAttribute('aria-current', a.getAttribute('href') === '#' + v ? 'page' : 'false'));
    if (v === 'report' && !S.report) renderReportEmpty();
    if (v === 'check') { renderRecent(); if (window.GW && window.GW.myJobs) window.GW.myJobs(); }
    if (v === 'deploy') renderDeployStatus();
    if (window.RSViews && window.RSViews[v]) { try { window.RSViews[v](); } catch (e) { console.error(e); } }
    window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------------ progress overlay
  const STEPS = ['读取数据', '完整性检查', '状态量化', '可达图', '拼接深度', '行为与覆盖', '动作与动力学', '逐条 episode', '生成报告'];
  function stepOf(stage, msg) {
    if (stage === 'read' || stage === 'upload' || stage === 'load') return 0; if (stage === 'integrity') return 1;
    if (stage === 'graph') return String(msg || '').includes('k-means') ? 2 : 3; if (stage === 'stitch') return 4;
    if (stage === 'behavior' || stage === 'coverage') return 5; if (stage === 'dynamics' || stage === 'deep') return 6;
    if (stage === 'episodes') return 7; if (stage === 'report' || stage === 'done') return 8; return -1;
  }
  const Prog = {
    cur: 0,
    open(title) { $('#prog-title').textContent = title; $('#prog-steps').innerHTML = STEPS.map((s) => '<li>' + esc(s) + '</li>').join(''); this.cur = 0; this.set(0, 'read', '准备中'); $('#progress').hidden = false; },
    set(f, stage, msg) {
      const k = stepOf(stage, msg); if (k >= 0) this.cur = Math.max(this.cur, k);
      $$('#prog-steps li').forEach((li, i) => { li.className = i < this.cur ? 'done' : i === this.cur ? 'now' : ''; });
      $('#prog-bar').style.width = clamp(f * 100, 0, 100).toFixed(1) + '%'; if (msg) $('#prog-msg').textContent = msg;
    },
    close() { $('#progress').hidden = true; },
  };

  // ------------------------------------------------------------------ SVG charts
  const PAD = { l: 36, r: 10, t: 10, b: 26 };
  function axisY(w, h, mx, fmt) { let s = ''; for (const f of [0, 0.5, 1]) { const y = PAD.t + (1 - f) * (h - PAD.t - PAD.b); s += `<line x1="${PAD.l}" x2="${w - PAD.r}" y1="${y}" y2="${y}" style="stroke:var(--line-2)"/><text x="${PAD.l - 6}" y="${y + 4}" text-anchor="end">${esc(fmt(f * mx))}</text>`; } return s; }
  function svgBars(vals, o) {
    o = o || {}; const w = o.w || 380, h = o.h || 150, n = vals.length; const mx = o.max || Math.max(1e-9, ...vals.map((v) => v || 0)); const bw = (w - PAD.l - PAD.r) / Math.max(n, 1);
    let s = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(o.aria || '')}">` + axisY(w, h, mx, o.yfmt || ((v) => v.toFixed(2)));
    vals.forEach((v, i) => { const bh = (h - PAD.t - PAD.b) * clamp((v || 0) / mx, 0, 1); const x = PAD.l + i * bw + bw * 0.14; const col = o.color ? o.color(i, v) : 'var(--ink-2)'; s += `<rect x="${x.toFixed(1)}" y="${(h - PAD.b - bh).toFixed(1)}" width="${Math.max(1, bw * 0.72).toFixed(1)}" height="${bh.toFixed(1)}" rx="1.5" style="fill:${col}"><title>${esc(o.tip ? o.tip(i, v) : String(v))}</title></rect>`; });
    if (o.labels) o.labels.forEach((lb, i) => { if (lb === '' || lb === null || lb === undefined) return; s += `<text x="${(PAD.l + (i + 0.5) * bw).toFixed(1)}" y="${h - 8}" text-anchor="middle">${esc(lb)}</text>`; });
    if (isNum(o.vline)) { const x = PAD.l + o.vline * (w - PAD.l - PAD.r); s += `<line x1="${x}" x2="${x}" y1="${PAD.t}" y2="${h - PAD.b}" style="stroke:var(--ink);stroke-dasharray:3 3"/>`; }
    return s + '</svg>';
  }
  function svgLine(pts, o) {
    o = o || {}; const w = o.w || 380, h = o.h || 150; const X = (x) => PAD.l + x * (w - PAD.l - PAD.r), Y = (y) => PAD.t + (1 - y) * (h - PAD.t - PAD.b);
    let s = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(o.aria || '')}">` + axisY(w, h, 1, (v) => Math.round(v * 100) + '%');
    s += `<polyline points="${pts.map((p) => X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join(' ')}" style="fill:none;stroke:var(--accent);stroke-width:2"/>`;
    pts.forEach((p) => { s += `<circle cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="2.6" style="fill:var(--accent)"><title>${Math.round(p[0] * 100)}% 的 episode → 覆盖 ${(p[1] * 100).toFixed(1)}% 的转移</title></circle>`; });
    for (const f of [0.1, 0.5, 1]) s += `<text x="${X(f)}" y="${h - 8}" text-anchor="middle">${Math.round(f * 100)}%</text>`;
    return s + '</svg>';
  }
  function svgStack(parts, o) {
    o = o || {}; const w = o.w || 380, h = 54; let x = 0; const tot = parts.reduce((a, p) => a + (p.v || 0), 0) || 1; let s = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(o.aria || '')}">`;
    parts.forEach((p) => { const pw = (p.v || 0) / tot * w; if (pw <= 0) return; s += `<rect x="${x.toFixed(1)}" y="4" width="${pw.toFixed(1)}" height="22" style="fill:${p.color}"><title>${esc(p.label)} ${pct(p.v, 1)}</title></rect>`; if (pw > 46) s += `<text x="${(x + pw / 2).toFixed(1)}" y="44" text-anchor="middle">${esc(p.label)} ${pct(p.v, 0)}</text>`; x += pw; });
    return s + '</svg>';
  }
  function svgBand(v, zones, o) {
    o = o || {}; const w = o.w || 380, h = 56, lo = o.lo || 0, hi = o.hi || 1; const X = (u) => 8 + (clamp(u, lo, hi) - lo) / (hi - lo) * (w - 16);
    let s = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(o.aria || '')}">`;
    zones.forEach((z) => { s += `<rect x="${X(z[0]).toFixed(1)}" y="18" width="${(X(z[1]) - X(z[0])).toFixed(1)}" height="10" style="fill:${z[2]}"/><text x="${((X(z[0]) + X(z[1])) / 2).toFixed(1)}" y="48" text-anchor="middle">${esc(z[3])}</text>`; });
    if (isNum(v)) s += `<path d="M${X(v)} 30 l-6 -14 h12 z" style="fill:var(--ink)"/><text x="${X(v)}" y="11" text-anchor="middle" style="fill:var(--ink)">${fx(v, 2)}</text>`;
    return s + '</svg>';
  }
  function spark(vals, marks, o) {
    o = o || {}; const w = 600, h = 38; const n = vals.length; let mn = Infinity, mx = -Infinity; for (const v of vals) if (isNum(v)) { if (v < mn) mn = v; if (v > mx) mx = v; }
    if (!isNum(mn)) { mn = 0; mx = 1; } if (mx - mn < 1e-12) { mx = mn + 1; } const X = (i) => (i / Math.max(n - 1, 1)) * w, Y = (v) => 3 + (1 - (v - mn) / (mx - mn)) * (h - 6);
    let s = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">`;
    for (const [a, b] of (marks.idle || [])) s += `<rect x="${X(a)}" y="0" width="${Math.max(1, X(b) - X(a))}" height="${h}" style="fill:var(--warn-soft)"/>`;
    for (const i of (marks.cuts || [])) s += `<line x1="${X(i)}" x2="${X(i)}" y1="0" y2="${h}" style="stroke:var(--bad);stroke-dasharray:2 2"/>`;
    let d = ''; vals.forEach((v, i) => { if (isNum(v)) d += (d ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); });
    s += `<path d="${d}" style="fill:none;stroke:var(--ink-2);stroke-width:1.2" vector-effect="non-scaling-stroke"/>`;
    for (const i of (marks.spikes || [])) s += `<circle cx="${X(i)}" cy="4" r="3" style="fill:var(--bad)"/>`;
    return s + '</svg>';
  }

  // ------------------------------------------------------------------ isochrone map
  class MapView {
    constructor(host, rep, opts) {
      this.host = host; this.r = rep; this.o = opts || {}; const m = rep.map; this.nodes = m.nodes; this.K = m.nodes.length;
      this.adj = Array.from({ length: this.K }, () => []); this.edgeRep = new Map();
      for (const e of m.edges) { this.adj[e[0]].push(e[1]); this.edgeRep.set(e[0] * this.K + e[1], e[4]); }
      const tot = this.nodes.reduce((a, n) => a + n[2], 0) || 1; this.p = this.nodes.map((n) => n[2] / tot); this.maxP = Math.max(...this.p, 1e-9);
      this.layers = Object.assign({ heat: true, nodes: true, edges: false, paths: false, marks: true }, this.o.layers || {});
      this.start = -1; this.goal = -1; this.hops = null; this.path = null; this.anim = 1; this.Sbits = null; this.epTrace = null;
      host.innerHTML = '';
      this.canvas = document.createElement('canvas'); this.canvas.setAttribute('role', 'img'); this.canvas.setAttribute('aria-label', '状态可达性地图：点击选择起点，再次点击选择目标');
      this.tip = document.createElement('div'); this.tip.className = 'map-tip'; this.tip.hidden = true; this.tip.style.whiteSpace = 'pre';
      host.append(this.canvas, this.tip);
      this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host);
      this.canvas.addEventListener('mousemove', (e) => this.onMove(e));
      this.canvas.addEventListener('mouseleave', () => { this.tip.hidden = true; });
      this.canvas.addEventListener('click', (e) => this.onClick(e));
      this.resize();
    }
    destroy() { this.ro.disconnect(); }
    resize() {
      const w = Math.max(200, this.host.clientWidth || 600); const [x0, x1, y0, y1] = this.r.map.bounds;
      const h = clamp(w * (y1 - y0) / (x1 - x0), this.o.minH || 260, this.o.maxH || 600);
      const dpr = window.devicePixelRatio || 1; this.W = w; this.H = h; this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr); this.canvas.style.height = h + 'px';
      const pad = 12; this.s = Math.min((w - 2 * pad) / (x1 - x0), (h - 2 * pad) / (y1 - y0));
      this.ox = pad + ((w - 2 * pad) - this.s * (x1 - x0)) / 2; this.oy = pad + ((h - 2 * pad) - this.s * (y1 - y0)) / 2; this.draw();
    }
    X(x) { return this.ox + (x - this.r.map.bounds[0]) * this.s; }
    Y(y) { return this.H - (this.oy + (y - this.r.map.bounds[2]) * this.s); }
    colors() { return { heat: cssVar('--heat'), node: cssVar('--node'), wall: cssVar('--wall'), unreach: cssVar('--unreach'), ink: cssVar('--ink'), bad: cssVar('--bad'), warn: cssVar('--warn'), accent: cssVar('--accent'), surface: cssVar('--surface'), iso: [0, 1, 2, 3, 4, 5, 6].map((i) => cssVar('--iso-' + i)) }; }
    draw() {
      const c = this.canvas.getContext('2d'); c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.clearRect(0, 0, this.W, this.H);
      const col = this.colors(); const m = this.r.map; const [x0, x1, y0, y1] = m.bounds; const ms = this.r.space.map;
      const L = m.layout && RS.LAYOUTS[m.layout];
      if (L && ms.type === 'dims' && ms.dims[0] === 0 && ms.dims[1] === 1) {
        c.fillStyle = col.wall; const Hh = L.length;
        for (let r = 0; r < Hh; r++) for (let q = 0; q < L[r].length; q++) if (L[r][q] === '#') { const xa = this.X(q), xb = this.X(q + 1), ya = this.Y(Hh - r), yb = this.Y(Hh - 1 - r); c.fillRect(xa, ya, xb - xa + 0.5, yb - ya + 0.5); }
      }
      if (this.layers.heat) {
        const [GW, GH] = m.grid; let mx = 0; for (const v of m.heat) if (v > mx) mx = v; const lm = Math.log1p(mx || 1); const cw = (x1 - x0) / GW, ch = (y1 - y0) / GH;
        for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) { const v = m.heat[gy * GW + gx]; if (!v) continue; const a = 0.05 + (this.hops ? 0.22 : 0.5) * Math.log1p(v) / lm; c.fillStyle = 'rgba(' + col.heat + ',' + a.toFixed(3) + ')'; c.fillRect(this.X(x0 + gx * cw), this.Y(y0 + (gy + 1) * ch), cw * this.s + 0.6, ch * this.s + 0.6); }
      }
      if (this.layers.paths) { c.lineWidth = 1; c.strokeStyle = 'rgba(' + col.node + ',0.16)'; for (const [, pts] of m.polylines) { c.beginPath(); for (let i = 0; i < pts.length; i += 2) { const X = this.X(pts[i]), Y = this.Y(pts[i + 1]); if (i) c.lineTo(X, Y); else c.moveTo(X, Y); } c.stroke(); } }
      if (this.layers.edges) { c.lineWidth = 0.8; c.strokeStyle = 'rgba(' + col.node + ',0.14)'; c.beginPath(); for (const e of m.edges) { if (e[5]) continue; const a = this.nodes[e[0]], b = this.nodes[e[1]]; c.moveTo(this.X(a[0]), this.Y(a[1])); c.lineTo(this.X(b[0]), this.Y(b[1])); } c.stroke(); }
      const flood = this.start >= 0 && this.hops; let maxH = 1; if (flood) for (const hh of this.hops) if (hh > maxH) maxH = hh;
      for (let k = 0; k < this.K; k++) {
        const n = this.nodes[k]; if (!n[2]) continue; const rad = 1.7 + 5.4 * Math.sqrt(this.p[k] / this.maxP); const X = this.X(n[0]), Y = this.Y(n[1]);
        if (flood) {
          const hh = this.hops[k];
          if (hh < 0) { c.strokeStyle = col.unreach; c.lineWidth = 1.2; c.beginPath(); c.arc(X, Y, rad, 0, 6.2832); c.stroke(); continue; }
          if (hh > this.anim * maxH + 1e-6) continue; c.fillStyle = col.iso[Math.min(6, Math.floor((hh / maxH) * 6.999))];
        } else { if (!this.layers.nodes) continue; c.fillStyle = 'rgba(' + col.node + ',0.5)'; }
        c.beginPath(); c.arc(X, Y, rad, 0, 6.2832); c.fill();
      }
      if (this.epTrace) { const t = this.epTrace; c.lineWidth = 2; c.strokeStyle = col.accent; c.beginPath(); t.xs.forEach((x, i) => { const X = this.X(x), Y = this.Y(t.ys[i]); if (i) c.lineTo(X, Y); else c.moveTo(X, Y); }); c.stroke();
        const n = t.xs.length - 1; c.lineWidth = 2; c.fillStyle = col.surface; c.beginPath(); c.arc(this.X(t.xs[0]), this.Y(t.ys[0]), 5, 0, 6.2832); c.fill(); c.stroke(); c.fillStyle = col.accent; c.beginPath(); c.arc(this.X(t.xs[n]), this.Y(t.ys[n]), 5, 0, 6.2832); c.fill(); }
      if (this.path && this.path.length > 1) { c.lineWidth = 3; c.lineJoin = 'round'; c.strokeStyle = col.ink; c.beginPath(); this.path.forEach((k, i) => { const n = this.nodes[k]; if (i) c.lineTo(this.X(n[0]), this.Y(n[1])); else c.moveTo(this.X(n[0]), this.Y(n[1])); }); c.stroke(); }
      if (this.layers.marks) {
        c.font = '600 11px ' + cssVar('--font');
        const groups = []; // merge jump sources (and destinations) that overlap on screen
        for (const s of (this.r.dynamics.stochastic_sources || []).filter((q) => q.stochastic)) {
          const X = this.X(s.x), Y = this.Y(s.y); let g = groups.find((q) => Math.hypot(q.X - X, q.Y - Y) < 34);
          if (!g) { g = { X, Y, d: [] }; groups.push(g); }
          for (const d of s.dest_xy) { const dx = this.X(d[0]), dy = this.Y(d[1]); if (!g.d.some((q) => Math.hypot(q[0] - dx, q[1] - dy) < 34)) g.d.push([dx, dy]); }
        }
        for (const g of groups.slice(0, 6)) {
          c.strokeStyle = col.warn; c.lineWidth = 1.5; c.setLineDash([5, 4]);
          for (const d of g.d) { c.beginPath(); c.moveTo(g.X, g.Y); c.lineTo(d[0], d[1]); c.stroke(); c.setLineDash([]); c.beginPath(); c.arc(d[0], d[1], 4, 0, 6.2832); c.stroke(); c.setLineDash([5, 4]); }
          c.setLineDash([]); c.fillStyle = col.warn; c.beginPath(); c.moveTo(g.X, g.Y - 8); c.lineTo(g.X + 8, g.Y); c.lineTo(g.X, g.Y + 8); c.lineTo(g.X - 8, g.Y); c.closePath(); c.fill();
        }
        for (const t of (this.r.graph.traps || []).slice(0, 4)) {
          const X = this.X(t.x), Y = this.Y(t.y); const rad = 14 + 40 * Math.sqrt(t.weight);
          c.strokeStyle = col.bad; c.lineWidth = 1.6; c.setLineDash([5, 4]); c.beginPath(); c.arc(X, Y, rad, 0, 6.2832); c.stroke(); c.setLineDash([]);
          c.fillStyle = col.bad; c.fillText('陷阱区 ' + pct(t.weight), X + rad * 0.72, Y - rad * 0.72);
        }
      }
      if (this.start >= 0) this.marker(c, this.start, '起点', col);
      if (this.goal >= 0) this.marker(c, this.goal, '目标', col);
    }
    marker(c, k, label, col) {
      const n = this.nodes[k]; const X = this.X(n[0]), Y = this.Y(n[1]);
      c.lineWidth = 2.5; c.strokeStyle = col.surface; c.beginPath(); c.arc(X, Y, 9, 0, 6.2832); c.stroke();
      c.lineWidth = 2; c.strokeStyle = col.ink; c.beginPath(); c.arc(X, Y, 9, 0, 6.2832); c.stroke();
      c.font = '700 12px ' + cssVar('--font'); const tw = c.measureText(label).width; c.fillStyle = col.ink; c.fillRect(X + 11, Y - 22, tw + 10, 18); c.fillStyle = col.surface; c.fillText(label, X + 16, Y - 9);
    }
    nearest(px, py) { let best = -1, bd = Infinity; for (let k = 0; k < this.K; k++) { const n = this.nodes[k]; if (!n[2]) continue; const dx = this.X(n[0]) - px, dy = this.Y(n[1]) - py, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = k; } } return [best, Math.sqrt(bd)]; }
    evPos(e) { const rc = this.canvas.getBoundingClientRect(); return [e.clientX - rc.left, e.clientY - rc.top]; }
    onMove(e) {
      const [px, py] = this.evPos(e); const [k, d] = this.nearest(px, py); if (k < 0 || d > 28) { this.tip.hidden = true; return; }
      const n = this.nodes[k]; let t = '区域 #' + k + '：占数据 ' + pct(this.p[k], 1) + '，' + n[6] + ' 个去向'; if (n[3]) t += '\n' + n[3] + ' 条 episode 从这里开始';
      if (this.hops && this.start >= 0) { const hh = this.hops[k]; t += hh >= 0 ? '\n距起点 ' + hh + ' 跳，约 ' + Math.round(hh * this.r.graph.tau) + ' 步' : '\n从起点出发到不了这里'; }
      this.tip.textContent = t; this.tip.hidden = false; this.tip.style.left = px + 'px'; this.tip.style.top = py + 'px';
      if (px > this.W - 220) this.tip.style.transform = 'translate(calc(-100% - 12px), -50%)'; else this.tip.style.transform = '';
    }
    onClick(e) { const [px, py] = this.evPos(e); const [k] = this.nearest(px, py); if (k < 0) return; if (this.start < 0 || this.goal >= 0 || k === this.start) this.setStart(k, true); else this.setGoal(k); }
    bfs(s) { const h = new Array(this.K).fill(-1); this.parent = new Array(this.K).fill(-1); h[s] = 0; const q = [s]; for (let i = 0; i < q.length; i++) { const u = q[i]; for (const v of this.adj[u]) if (h[v] < 0) { h[v] = h[u] + 1; this.parent[v] = u; q.push(v); } } return h; }
    setStart(k, animate) {
      this.start = k; this.goal = -1; this.path = null; this.hops = this.bfs(k);
      if (animate && !REDUCED) { const t0 = performance.now(), dur = this.o.hero ? 1400 : 700; this.anim = 0; const step = (t) => { this.anim = Math.min(1, (t - t0) / dur); this.draw(); if (this.anim < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); }
      else { this.anim = 1; this.draw(); }
      this.emit();
    }
    setGoal(k) { this.goal = k; this.path = null; if (this.hops && this.hops[k] >= 0) { const p = [k]; while (p[p.length - 1] !== this.start) p.push(this.parent[p[p.length - 1]]); this.path = p.reverse(); } this.draw(); this.emit(); }
    setPair(a, b) { this.setStart(a, false); this.setGoal(b); }
    clear() { this.start = -1; this.goal = -1; this.hops = null; this.path = null; this.epTrace = null; this.draw(); this.emit(); }
    segments(a, b) { if (!this.Sbits) this.Sbits = RS.bitsFromB64(this.r.map.single_reach_b64, this.K * this.K); const K = this.K, S = this.Sbits; const d = new Int16Array(K).fill(-1); d[a] = 0; const q = [a]; for (let i = 0; i < q.length; i++) { const u = q[i]; if (u === b) break; const o = u * K; for (let v = 0; v < K; v++) if (S[o + v] && d[v] < 0) { d[v] = d[u] + 1; q.push(v); } } return d[b]; }
    pathEpisodes() { const eps = []; if (!this.path) return eps; for (let i = 1; i < this.path.length; i++) { const ep = this.edgeRep.get(this.path[i - 1] * this.K + this.path[i]); if (ep !== undefined && !eps.includes(ep)) eps.push(ep); } return eps; }
    reachShare() { if (!this.hops) return null; let s = 0; for (let k = 0; k < this.K; k++) if (this.hops[k] >= 0) s += this.p[k]; return s; }
    emit() { if (this.o.onChange) this.o.onChange(this); }
    autoStart() { const [x0, x1, y0, y1] = this.r.map.bounds; let best = -1, bv = Infinity; for (let k = 0; k < this.K; k++) { const n = this.nodes[k]; if (this.p[k] < 0.5 / this.K) continue; const v = (n[0] - x0) / (x1 - x0) + (n[1] - y0) / (y1 - y0); if (v < bv) { bv = v; best = k; } } if (best >= 0) this.setStart(best, true); }
  }

  // ------------------------------------------------------------------ interpretation: traits, findings
  function arche(r) {
    const t = r.traits; const dir = t.directed;
    return { stitch: (t.stitch_heavy || 0) >= 0.5, explore: isNum(dir) && dir < 0.35, narrow: !!t.narrow, stochastic: !!t.stochastic, nonMarkov: isNum(t.non_markov) && t.non_markov >= 0.42, longH: isNum(t.long_horizon) && t.long_horizon >= 500, faulty: !!t.faulty };
  }
  function traitChips(r) {
    const t = r.traits; const out = [];
    if ((t.stitch_heavy || 0) >= 0.5) out.push(['info', '需要拼接']);
    if (isNum(t.directed)) { if (t.directed < 0.35) out.push(['warn', '目的性低']); else if (t.directed >= 0.6) out.push(['good', '目的性强']); }
    if (t.narrow) out.push(['bad', '行为单一']);
    if (t.stochastic) out.push(['warn', '随机跳转']);
    if (isNum(t.non_markov)) { if (t.non_markov >= 0.42) out.push(['warn', '非马尔可夫']); else if (t.non_markov >= 0.2) out.push(['info', '时间相关']); }
    if (isNum(t.long_horizon) && t.long_horizon >= 500) out.push(['info', '长视界']);
    if (t.faulty) out.push(['bad', '记录有故障']);
    if (t.idle_heavy) out.push(['warn', '空转多']);
    if (t.traps) out.push(['warn', '陷阱区']);
    if (!out.length) out.push(['good', '无明显问题']);
    return out;
  }
  const CAPS = { integrity: '记录完整性不足', nan: '超过 5% 的 episode 含 NaN', reach: '多数状态对之间不可达', narrow: '行为过于单一', undirected: '导航数据缺乏目的性' };
  function findings(r) {
    const F = []; const I = r.integrity, G = r.graph, C = r.coverage, Dy = r.dynamics, A = r.actions, s = r.scores; const add = (sev, title, detail, to) => F.push({ sev, title, detail, to });
    const gsev = { A: 'good', B: 'info', C: 'warn', D: 'bad' }[s.grade];
    add(gsev, '可训练度 ' + s.grade + '（' + Math.round(s.overall) + ' 分）', (s.caps && s.caps.length ? '总分被封顶，原因：' + s.caps.map((c) => CAPS[c.reason] || c.reason).join('、') + '。' : '') + '完整性 ' + Math.round(s.integrity) + '，覆盖 ' + Math.round(s.coverage) + '，可达 ' + Math.round(s.reachability) + '，行为 ' + Math.round(s.behavior) + '。', null);
    if (A && A.kind === 'absolute') add('info', '动作是绝对位置目标', (A.absolute_pairs || []).length + ' 个动作维度与状态维度一一对应（如 LeRobot、ALOHA 主从臂记录的主臂关节位置）。马尔可夫与起效步检验已改用跟踪指令 a_t − s_t，避免把“要去的位置”误当成“这一步的运动量”。' + (r.dynamics.alignment && r.dynamics.alignment.best_effect_step >= 2 ? '动作在第 ' + r.dynamics.alignment.best_effect_step + ' 步起效最明显，与从臂的跟踪延迟一致。' : ''), 'r-dyn');
    if (C.returns_to_rest) add('info', '多数 episode 最后回到了静止位姿', '所有 episode 都停在同一处，终点多样性只有 ' + fx(C.end_diversity) + '。这在机器人录制中很常见，不算行为单一；改用每条 episode 走得最远的位置衡量任务多样性：' + fx(C.task_end_diversity) + '。', 'r-coverage');
    if (I.nan_episodes) add('bad', I.nan_episodes + ' 条 episode 含 NaN / Inf（共 ' + int(I.nan_rows) + ' 帧）', '会让价值函数的 TD 目标发散。清洗时删除这些帧，并在此处把 episode 切开。', 'r-integrity');
    if (I.breaks) add('bad', I.breaks + ' 处疑似漏标的 episode 边界', '状态突然跳到常见起点区域且不再回来，两条轨迹被连成了一条。离线 GCRL 会把这一步当真实转移，学到“瞬移”。建议在跳变处切分。', 'r-integrity');
    if (A && r.dynamics.alignment && r.dynamics.alignment.best_effect_step === 0 && (r.dynamics.alignment.margin || 0) > 0.02) add('bad', '动作标签疑似晚记录了一步', '动作 a_t 对上一步状态变化的解释力（ΔR² ' + fx(r.dynamics.alignment.effect_gain[0]) + '）远高于对下一步（' + fx(r.dynamics.alignment.effect_gain[1]) + '）。行为克隆和策略提取都会学到滞后的动作，请检查动作与观测的时间戳对齐。', 'r-dyn');
    if (I.spikes) add(I.spikes * 1000 / r.dataset.n_rows > 1 ? 'bad' : 'warn', I.spikes + ' 个单帧尖刺', '状态突然跳走、下一帧又回来，是典型的传感器或记录毛刺。清洗时删除尖刺帧。', 'r-integrity');
    if (I.isolated_jumps) add('warn', I.isolated_jumps + ' 处孤立跳变', '跳走后没有回来，也不是跳到起点区域。常见于传感器冻结后追帧或丢帧，建议在跳变处切分并人工复核。', 'r-integrity');
    if (I.duplicates) add('warn', I.duplicates + ' 条 episode 与其他 episode 完全相同', '重复数据会放大部分行为的权重，通常是导出或合并数据时出错。', 'r-integrity');
    if (I.idle_fraction > 0.05 || I.idle_head_episodes + I.idle_tail_episodes > 0) add(I.idle_fraction > 0.15 ? 'warn' : 'info', pct(I.idle_fraction, 1) + ' 的转移在原地空转', I.idle_head_episodes + ' 条 episode 开头、' + I.idle_tail_episodes + ' 条结尾有静止段' + (I.idle_mid_runs ? '，另有 ' + I.idle_mid_runs + ' 段中途冻结' : '') + '。空转会稀释有效数据，也会让“当前状态即目标”的样本过多。', 'r-integrity');
    if (r.space.dead_dims && r.space.dead_dims.length) add('info', r.space.dead_dims.length + ' 个观测维度恒为常数', '维度 ' + r.space.dead_dims.slice(0, 12).join('、') + ' 在整个数据集中没有变化，可能是坏掉的传感器或占位列。', 'r-integrity');
    if (A && A.saturation > 0.3) add(A.saturation > 0.6 ? 'warn' : 'info', pct(A.saturation) + ' 的帧有动作顶到边界', '“专家方向 + 噪声后截断”的数据（OGBench 也是这样采集的）本来就常饱和，不算错误；但如果超过一半的帧都顶格，多半是动作缩放偏小或控制增益偏大，策略学不到精细动作。', 'r-dyn');
    if (r.traits.narrow) add('bad', '行为过于单一', '终点多样性 ' + fx(C.end_diversity) + '，平均分支 ' + fx(C.branching, 1) + (A && isNum(A.state_conditional_diversity) ? '，同状态动作多样性 ' + fx(A.state_conditional_diversity) : '') + '。OGBench 发现覆盖不足时专家数据也会严重失败：cube-single 专家动作不加噪声，GCIQL 成功率从 99% 降到 6%。换算法救不了，需要补采数据。', 'r-coverage');
    else {
      if (C.end_diversity < 0.4 && !C.returns_to_rest) add('warn', 'episode 终点集中在少数区域', '终点多样性只有 ' + fx(C.end_diversity) + '，目标条件策略见到的“目标”种类有限。', 'r-coverage');
      if (A && isNum(A.state_conditional_diversity) && A.state_conditional_diversity < 0.15) add('warn', '同一状态下动作几乎唯一', '同状态动作多样性 ' + fx(A.state_conditional_diversity) + '。数据像一条固定路线反复执行，状态覆盖靠的是起点差异而不是行为差异。', 'r-coverage');
    }
    if (G.reach < 0.95) add(G.reach < 0.6 ? 'bad' : 'warn', '只有 ' + pct(G.reach) + ' 的状态—目标对在数据里有路可走', '随机抽一个起点和一个目标，约 ' + pct(1 - G.reach) + ' 的组合在数据中找不到任何转移路径，这些目标无论用哪种算法都学不到。', 'r-map');
    for (const t of (G.traps || []).slice(0, 2)) add(t.weight > 0.2 ? 'bad' : 'warn', pct(t.weight) + ' 的数据落在一个“进得去、出不来”的区域', '数据里只出现过进入这片区域的转移，从未离开。OGBench teleport 迷宫通向死角的白洞就是这种结构。若要求从这里出发去其他目标，需要补采离开它的数据。', 'r-map');
    if (G.giant_share < 0.3 && !r.traits.narrow) add('warn', '数据几乎是单向的', '最大的互通区域只占 ' + pct(G.giant_share) + '，多数区域之间只能单向到达，返回路径缺失。', 'r-map');
    const nec = G.stitch.necessity; const dp = G.stitch.depth;
    if (nec >= 0.5) add('info', pct(nec) + ' 的可达目标需要拼接多段轨迹', '需要 1 段 ' + pct(dp[0] / Math.max(G.reach, 1e-9)) + '、2 段 ' + pct(dp[1] / Math.max(G.reach, 1e-9)) + '、3 段及以上 ' + pct((dp[2] + dp[3]) / Math.max(G.reach, 1e-9)) + '。这正是 OGBench stitch 数据的形态：HIQL 在 antmaze-medium-stitch 上 94%，只拟合行为价值的 CRL 只有 53%。选拟合最优价值的方法。', 'r-stitch');
    else if (nec < 0.2 && G.reach > 0.9) add('good', '大多数目标在单条轨迹内就能到达', '拼接必要度 ' + pct(nec) + '。训练时从同一条轨迹的未来状态采样目标即可。', 'r-stitch');
    const dir = G.directedness.median;
    if (isNum(dir) && dir < 0.35) add(s.domain === 'navigation' ? 'warn' : 'info', '运动缺乏目的性（' + fx(dir) + '）', '接近随机游走，类似 OGBench 的 explore 数据：覆盖好，但最好的方法在 antmaze-medium-explore 上也只有 37%（HIQL）。' + (s.domain === 'navigation' ? '导航任务建议补充有目的的轨迹。' : '对操作类 play 数据这很常见。'), 'r-stitch');
    else if (isNum(dir) && dir >= 0.6) add('good', '运动目的性强（' + fx(dir) + '）', '轨迹多是朝某处去的有效运动，策略提取相对容易。', 'r-stitch');
    if (isNum(G.horizon_steps.p90) && G.horizon_steps.p90 >= 500) add('info', '长视界：最远一成目标要走 ' + int(G.horizon_steps.p90) + ' 步以上', '建议分层方法（HIQL），折扣因子取 0.995。OGBench 在 giant 迷宫和 humanoid 上都用 0.995。', 'r-stitch');
    const st = (Dy.stochastic_sources || []).filter((q) => q.stochastic);
    if (st.length) add('warn', st.length + ' 个随机跳转源', '从同一区域出发，会被送到 ' + Math.max(...st.map((q) => q.major_destinations)) + ' 个以上不同位置。只拟合 V 的方法（HIQL、QRL、GCIVL）在随机环境中有乐观偏差，会冒险；CRL 和 GCIQL 更稳。', 'r-dyn');
    const mk = Dy.markov;
    if (mk && mk.applicable !== false && isNum(mk.gain) && !(Dy.alignment && Dy.alignment.best_effect_step === 0)) {
      if (mk.gain >= 0.42) add('warn', '动作强非马尔可夫（增益 ' + fx(mk.gain) + '）', '给定当前状态和后见目标后，上一步动作仍能显著预测当前动作。开环脚本、时间相关噪声、遥操作意图都会这样。OGBench 中 GCIQL 在 cube-single 的 play 数据上 68%，换成 noisy 数据是 99%。考虑扩散或流匹配策略、action chunking。', 'r-dyn');
      else if (mk.gain >= 0.2) add('info', '动作有一定时间相关性（增益 ' + fx(mk.gain) + '）', '不算严重，但时间相关的动作噪声会降低单步策略的拟合精度。', 'r-dyn');
    }
    if (C.last10_gain < 0.01 && r.dataset.n_episodes >= 20) add('info', '再采同类数据，收益已经很小', '最后 10% 的 episode 只带来 ' + pct(C.last10_gain, 1) + ' 新的状态转移。想提升覆盖，应该换起点、换目标或加大动作噪声，而不是重复采集。', 'r-coverage');
    else if (C.last10_gain > 0.08) add('info', '数据覆盖还在增长', '最后 10% 的 episode 仍带来 ' + pct(C.last10_gain) + ' 新的转移，继续采集同类数据有收益。', 'r-coverage');
    const order = { bad: 0, warn: 1, info: 2, good: 3 };
    return [F[0]].concat(F.slice(1).sort((a, b) => order[a.sev] - order[b.sev]));
  }

  // ------------------------------------------------------------------ prescription (OGBench-grounded)
  function refSet(domain, obs, a) {
    const vis = obs === 'pixel'; const strip = (n) => n.replace(/^visual-/, ''); const keep = (n) => (vis ? n.startsWith('visual-') : !n.startsWith('visual-'));
    let re, label, captured = {};
    if (domain === 'navigation') {
      if (a.stochastic) { re = /^(antmaze|humanoidmaze)-teleport-(navigate|stitch)/; label = 'teleport 迷宫（含随机传送）'; captured.stochastic = 1; }
      else if (a.explore) { re = /^antmaze-(medium|large|teleport)-explore/; label = 'antmaze explore（随机探索数据）'; captured.explore = 1; }
      else if (a.stitch) { re = /^(antmaze|humanoidmaze)-(medium|large|giant)-stitch/; label = 'antmaze / humanoidmaze stitch'; captured.stitch = 1; }
      else { re = /^(antmaze|humanoidmaze)-(medium|large|giant)-navigate/; label = 'antmaze / humanoidmaze navigate'; }
    } else if (domain === 'manipulation') {
      if (a.nonMarkov) { re = /^(cube|scene|puzzle)-.*play/; label = 'cube / scene / puzzle 的 play 数据（开环、时间相关噪声）'; captured.nonMarkov = 1; }
      else { re = /^(cube|scene|puzzle)-.*noisy/; label = 'cube / scene / puzzle 的 noisy 数据（闭环、白噪声）'; }
    } else if (domain === 'drawing') { return { rows: OGB.filter((r) => /^powderworld/.test(r.name)), label: 'powderworld', captured }; }
    else { re = /^(antmaze-(large|giant)-navigate|humanoidmaze-medium-navigate|cube-(single|double)-play|scene-play|puzzle-3x3-play)/; label = 'OGBench 建议的常规起步数据集'; }
    return { rows: OGB.filter((r) => keep(r.name) && re.test(strip(r.name))), label, captured };
  }
  function prescribe(r, domain, obs) {
    const a = arche(r); const ref = refSet(domain, obs, a); const cap = ref.captured;
    const base = METHODS.map((_, i) => avg(ref.rows.map((x) => x.v[i])));
    const out = METHODS.map((m, i) => ({ m, base: base[i], adj: [] }));
    const bump = (m, v, why) => { const o = out.find((x) => x.m === m); o.adj.push([v, why]); };
    if (a.stochastic && !cap.stochastic) { bump('CRL', 8, '拟合 Monte Carlo 价值，对随机跳转更稳'); bump('GCIQL', 4, '同时学 Q 和 V，无乐观偏差'); bump('HIQL', -6, '只拟合 V，随机环境中乐观偏差'); bump('QRL', -8, '依赖确定性的时间距离'); bump('GCIVL', -4, '只拟合 V，乐观偏差'); }
    if (a.stitch && !cap.stitch) { bump('HIQL', 5, '拟合 Q*，擅长拼接'); bump('GCIVL', 2, '拟合 V*'); bump('GCIQL', 2, '拟合 Q*'); bump('CRL', -6, '一步法，拼接能力弱'); bump('GCBC', -8, '纯模仿无法拼接'); }
    if (a.longH) bump('HIQL', 6, '分层策略缓解长视界');
    if (a.nonMarkov && !cap.nonMarkov) bump('GCIQL', -6, 'play 风格数据上明显吃亏');
    out.forEach((o) => { o.score = o.base + o.adj.reduce((s, x) => s + x[0], 0); });
    out.sort((x, y) => y.score - x.score);
    return { ref, ranking: out, a };
  }
  function hyper(r, method, domain, a, obs) {
    const hs = r.graph.horizon_steps; const p50 = hs.p50 || 0, p90 = hs.p90 || 0; const human = p50 >= 400; const nav = domain === 'navigation', man = domain === 'manipulation';
    const gamma = p90 >= 300 ? 0.995 : 0.99;
    const pol = a.explore ? { traj: 0, rand: 1 } : a.stitch ? { traj: 0.5, rand: 0.5 } : { traj: 1, rand: 0 };
    const playish = a.nonMarkov;
    const alpha = {
      GCIVL: domain === 'drawing' ? 3 : 10,
      GCIQL: nav ? (a.explore ? 0.01 : human ? 0.1 : 0.3) : man ? (playish ? 1.0 : 0.03) : 0.3,
      QRL: nav ? (a.explore ? 0.001 : human ? 0.001 : 0.003) : man ? (playish ? 0.3 : 0.03) : 0.003,
      CRL: nav ? (a.explore ? 0.003 : 0.1) : man ? (playish ? 3.0 : 0.1) : 0.1,
      HIQL: a.explore ? 10 : 3, GCBC: null,
    }[method];
    const sub = nav ? (human ? 100 : 25) : man ? 10 : clamp(Math.round(p50 / 10), 5, 100);
    return { gamma, pol, alpha, sub, batch: obs === 'pixel' ? 256 : 1024 };
  }
  function command(method, hp) {
    const f = ['python main.py', '--env_name=<你的数据集>', '--agent=agents/' + method.toLowerCase() + '.py', '--agent.discount=' + hp.gamma];
    if (method === 'HIQL') f.push('--agent.low_alpha=' + hp.alpha, '--agent.high_alpha=' + hp.alpha, '--agent.subgoal_steps=' + hp.sub);
    else if (hp.alpha !== null && hp.alpha !== undefined) f.push('--agent.alpha=' + hp.alpha);
    f.push('--agent.actor_p_trajgoal=' + hp.pol.traj, '--agent.actor_p_randomgoal=' + hp.pol.rand);
    if (hp.batch !== 1024) f.push('--agent.batch_size=' + hp.batch);
    return f.join(' \\\n    ');
  }
  function advice(r, a) {
    const out = []; const C = r.coverage, G = r.graph;
    if (a.narrow) out.push('给专家动作加噪声再采集。OGBench 图 3：cube-single 上 σ = 0 时成功率只有 6%，σ 在 0.03–0.1 时接近 99%。同时随机化起点和目标。');
    if (C.end_diversity < 0.4 && !a.narrow && !C.returns_to_rest) out.push('增加不同的目标或终点：让每条轨迹走向不同的地方。');
    if (a.explore && r.scores.domain === 'navigation') out.push('补充有目的的轨迹（如带噪声的专家），与随机探索数据混合使用。');
    if (a.stitch) out.push('短轨迹本身不是问题，但评测时要包含需要拼接的目标（见“评测目标”），否则高估方法表现。');
    if ((G.traps || []).length) out.push('为陷阱区补采“离开”的数据；否则从这些区域出发的目标在评测中应当排除。');
    if (a.stochastic) out.push('确认跳转确实是环境的真实随机性；如果是定位或传感器故障，应修复后重采。');
    if (a.nonMarkov) out.push('录制时让控制器闭环、噪声独立同分布，或在训练中使用 action chunking / 表达力更强的策略。');
    if (C.last10_gain < 0.01) out.push('当前采集方式已经饱和：再采同类数据收益很小，换起点分布、目标分布或噪声水平。');
    if (r.integrity.idle_fraction > 0.05) out.push('录制时裁掉开始和结束的等待时间，或在导出时自动裁剪静止段。');
    if (r.dynamics.alignment && r.dynamics.alignment.best_effect_step === 0) out.push('检查动作与观测的时间戳：动作标签应是“看到 s_t 之后执行的动作”，而不是“从 s_{t-1} 到 s_t 的动作”。');
    if (!out.length) out.push('数据整体健康。可以直接训练，并用下方的评测目标做多目标评测。');
    return out;
  }

  // ------------------------------------------------------------------ report rendering
  const SECS = [['r-summary', '结论'], ['r-map', '可达性地图'], ['r-stitch', '拼接与视界'], ['r-coverage', '覆盖与行为'], ['r-dyn', '动作与动力学'], ['r-integrity', '记录完整性'], ['r-episodes', '逐条 Episode'], ['r-rx', '算法处方'], ['r-goals', '评测目标'], ['r-clean', '清洗与复查']];
  function renderReportEmpty() { $('#report-root').innerHTML = '<div class="empty"><h2>还没有报告</h2><p>先体检一份数据，或用示例数据看看报告长什么样。</p><div class="btn-row" style="justify-content:center"><a class="btn" href="#check">新建体检</a></div></div>'; }
  function stat(label, value, sub) { return '<div class="stat"><div class="kv-label">' + esc(label) + '</div><div class="kv-value">' + value + '</div>' + (sub ? '<div class="kv-sub">' + sub + '</div>' : '') + '</div>'; }
  function renderReport() {
    const r = S.report; if (!r) return renderReportEmpty();
    if (S.map) { S.map.destroy(); S.map = null; }
    const secs = SECS.slice(); if (r.deep) secs.splice(7, 0, ['r-deep', 'GPU 深度体检']);
    const s = r.scores, d = r.dataset;
    const rail = '<aside class="rail" aria-label="数据体征">'
      + '<div class="ds">' + esc(d.name) + '</div><div class="ds-meta">' + int(d.n_rows) + ' 行，' + int(d.n_episodes) + ' 条 episode，状态 ' + d.obs_dim + ' 维' + (d.act_dim ? '，动作 ' + d.act_dim + ' 维' : '，没有动作') + '</div>'
      + '<div class="grade"><div class="letter g-' + s.grade + '">' + s.grade + '</div><div class="score num">' + Math.round(s.overall) + '</div><div class="lbl">可训练度，满分 100</div></div>'
      + '<div class="subs">' + [['完整性', s.integrity], ['覆盖', s.coverage], ['可达', s.reachability], ['行为', s.behavior]].map(([n, v]) => '<div class="sub"><span>' + n + '</span><span class="bar"><b class="b-' + (v >= 85 ? 'good' : v >= 70 ? 'info' : v >= 55 ? 'warn' : 'bad') + '" style="width:' + clamp(v || 0, 0, 100) + '%"></b></span><span class="v">' + Math.round(v || 0) + '</span></div>').join('') + '</div>'
      + '<div class="traits">' + traitChips(r).map((c) => '<span class="chip sev-' + c[0] + '"><i></i>' + esc(c[1]) + '</span>').join('') + '</div>'
      + '<nav>' + secs.map((x) => '<a href="#report" data-jump="' + x[0] + '">' + esc(x[1]) + '</a>').join('') + '</nav>'
      + '<div class="acts"><button class="btn-ghost btn-sm" id="exp-json" type="button">导出报告 JSON</button><button class="btn-ghost btn-sm" id="copy-md" type="button">复制文字摘要</button></div></aside>';
    const body = '<div>' + secSummary(r) + secMap(r) + secStitch(r) + secCoverage(r) + secDyn(r) + secIntegrity(r) + secEpisodes(r) + (r.deep ? secDeep(r) : '') + secRx(r) + secGoals(r) + secClean(r) + '</div>';
    $('#report-root').innerHTML = '<div class="report">' + rail + body + '</div>';
    $$('[data-jump]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); const t = document.getElementById(a.dataset.jump); if (t) t.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth' }); }));
    $('#exp-json').onclick = () => saveFile(safeName(d.name) + '_reachscope_report.json', JSON.stringify(r), 'application/json');
    $('#copy-md').onclick = () => copyText(summaryText(r));
    bindSummary(r); bindMap(r); bindEpisodes(r); bindRx(r); bindGoals(r); bindClean(r);
    $$('#r-deep [data-ep]').forEach((b) => { b.onclick = () => openEpisode(+b.dataset.ep); });
  }
  const safeName = (s) => String(s || 'dataset').replace(/[^\w\u4e00-\u9fa5.-]+/g, '_').slice(0, 80);

  function secSummary(r) {
    let h = '<section class="sec" id="r-summary"><h2>结论</h2>';
    if (S.viewingCleaned) h += '<div class="banner sev-info">这是清洗后数据的复查报告。<button class="btn-quiet" id="back-orig" type="button">回到原始报告</button></div>';
    if (S.src && S.src.kind === 'history') h += '<div class="banner sev-info">这是本机保存的历史报告。逐条 episode 详情和清洗需要重新加载原始数据。</div>';
    if (r.dataset.sampled) { const sp = r.dataset.sampled; h += '<div class="banner sev-warn">为控制浏览器内存，随机抽取了 ' + int(sp.episodes_kept) + ' / ' + int(sp.episodes_total) + ' 条 episode（' + int(sp.rows_kept) + ' / ' + int(sp.rows_total) + ' 行）分析。结构性结论通常稳定；记录故障的计数只覆盖抽到的部分。完整体检请在新建体检时调高上限，或用服务器模式。</div>'; }
    for (const n of (r.dataset.notes || [])) h += '<div class="banner sev-info">' + esc(n) + '</div>';
    h += '<div class="findings">' + findings(r).map((f) => '<div class="finding"><span class="chip sev-' + f.sev + '"><i></i>' + { bad: '严重', warn: '注意', info: '提示', good: '良好' }[f.sev] + '</span><div><h4>' + esc(f.title) + '</h4><p>' + esc(f.detail) + '</p>' + (f.to ? '<button class="btn-quiet btn-sm" data-jump="' + f.to + '" type="button">查看详情</button>' : '') + '</div></div>').join('') + '</div>';
    h += '<div class="btn-row"><button class="btn-ghost" id="ai-btn" type="button"' + (CAP.sample ? '' : ' hidden') + '>请 Claude 用大白话解读</button></div><div id="ai-out"></div></section>';
    return h;
  }
  function bindSummary(r) {
    const back = $('#back-orig'); if (back) back.onclick = () => { S.report = S.base; S.viewingCleaned = false; S.src = S.baseSrc; renderReport(); window.scrollTo(0, 0); };
    const b = $('#ai-btn'); if (!b) return;
    b.onclick = async () => {
      if (!CAP.sample) return; const out = $('#ai-out'); out.innerHTML = '<div class="ai-out" id="ai-text">正在思考……</div><div class="btn-row"><button class="btn-quiet btn-sm" id="ai-stop" type="button">停止</button></div>';
      const ctl = new AbortController(); $('#ai-stop').onclick = () => ctl.abort(); b.disabled = true;
      const brief = { dataset: { rows: r.dataset.n_rows, episodes: r.dataset.n_episodes, obs_dim: r.dataset.obs_dim, act_dim: r.dataset.act_dim, domain: r.scores.domain }, scores: r.scores, traits: r.traits, findings: findings(r).map((f) => f.title + '：' + f.detail), top_algorithms: prescribe(r, S.domain, S.obsType).ranking.slice(0, 3).map((x) => x.m + ' ' + x.score.toFixed(0)) };
      const prompt = '你是离线目标条件强化学习（offline GCRL）方向的资深研究员。下面是一份离线轨迹数据集的体检结果（JSON，只含统计指标，不含原始数据）。请用中文、面向同行、像当面讲解一样解读：先一句话总评，再说最该先处理的 2–3 件事及原因，最后说训练时选什么方法、要注意什么。不要使用 Markdown 标题和表格，不超过 350 字。\n\n' + JSON.stringify(brief);
      try { await CAP.sample(prompt, { signal: ctl.signal, onText: ({ text }) => { $('#ai-text').textContent = text; } }); }
      catch (e) { const t = $('#ai-text'); if (e && e.code === 'not_granted') { b.hidden = true; out.innerHTML = ''; } else if (e && e.code !== 'cancelled') t.textContent = (e.text || '') + (e.text ? '\n\n' : '') + '（解读中断：' + (e.code === 'rate_limited' ? '调用太频繁，请稍后再试' : '请稍后重试') + '）'; }
      finally { b.disabled = false; const st = $('#ai-stop'); if (st) st.remove(); }
    };
  }
  function summaryText(r) {
    const s = r.scores; const lines = ['# ReachScope 体检摘要：' + r.dataset.name, '', '- 可训练度：' + s.grade + '（' + Math.round(s.overall) + '）；完整性 ' + Math.round(s.integrity) + '，覆盖 ' + Math.round(s.coverage) + '，可达 ' + Math.round(s.reachability) + '，行为 ' + Math.round(s.behavior), '- 规模：' + r.dataset.n_rows + ' 行，' + r.dataset.n_episodes + ' 条 episode', '', '## 主要发现'];
    for (const f of findings(r)) lines.push('- [' + { bad: '严重', warn: '注意', info: '提示', good: '良好' }[f.sev] + '] ' + f.title + '：' + f.detail);
    const rx = prescribe(r, S.domain, S.obsType); lines.push('', '## 算法建议（参照 ' + rx.ref.label + '）'); rx.ranking.slice(0, 3).forEach((x, i) => lines.push((i + 1) + '. ' + x.m + '（' + x.score.toFixed(0) + '）'));
    return lines.join('\n');
  }

  function secMap(r) {
    const ms = r.space.map; const mapDesc = ms.type === 'dims' ? '横纵轴是状态维度 ' + ms.dims.join(' 和 ') : '横纵轴是状态的前两个主成分';
    return '<section class="sec" id="r-map"><h2>可达性地图</h2><p class="lead">每个圆点是一片状态区域，大小表示数据占比；' + esc(mapDesc) + '。点一下设为起点，颜色越深表示越近，空心圈表示数据里到不了。再点一下设为目标，会画出最短路线，并算出至少要拼接几段轨迹。</p>'
      + '<div class="map-panel"><div class="map-host" id="rmap"></div><div class="map-bar">'
      + [['heat', '数据密度'], ['nodes', '区域'], ['edges', '转移边'], ['paths', '部分轨迹'], ['marks', '陷阱与跳转']].map(([k, t]) => '<label><input type="checkbox" data-layer="' + k + '"' + ((k === 'heat' || k === 'nodes' || k === 'marks') ? ' checked' : '') + '> ' + t + '</label>').join('')
      + '<button class="btn-quiet btn-sm" id="map-clear" type="button">清除选择</button><span class="legend"><span>近</span><span class="ramp"></span><span>远</span></span></div>'
      + '<div class="map-info" id="map-info"></div></div></section>';
  }
  function bindMap(r) {
    const info = $('#map-info');
    const upd = (mv) => {
      if (mv.start < 0) { info.innerHTML = '<div><div class="kv-label">起点</div><div class="kv-sub">在地图上点一个区域</div></div><div><div class="kv-label">全局可达率</div><div class="kv-value">' + pct(r.graph.reach) + '</div><div class="kv-sub">随机状态对之间有路的比例</div></div><div><div class="kv-label">拼接必要度</div><div class="kv-value">' + pct(r.graph.stitch.necessity) + '</div><div class="kv-sub">可达目标中需要 2 段以上轨迹的比例</div></div>'; return; }
      const n = mv.nodes[mv.start]; let h = '<div><div class="kv-label">起点区域 #' + mv.start + '</div><div class="kv-value">' + pct(mv.p[mv.start], 1) + '</div><div class="kv-sub">占数据，' + n[6] + ' 个去向</div></div>';
      h += '<div><div class="kv-label">从这里可达</div><div class="kv-value">' + pct(mv.reachShare()) + '</div><div class="kv-sub">按数据占比计</div></div>';
      if (mv.goal >= 0) {
        const hh = mv.hops[mv.goal];
        if (hh < 0) h += '<div><div class="kv-label">到目标 #' + mv.goal + '</div><div class="kv-value" style="color:var(--bad)">不可达</div><div class="kv-sub">数据里没有任何路径</div></div>';
        else {
          const seg = mv.segments(mv.start, mv.goal); const eps = mv.pathEpisodes();
          h += '<div><div class="kv-label">到目标 #' + mv.goal + '</div><div class="kv-value">' + hh + ' 跳</div><div class="kv-sub">约 ' + int(hh * r.graph.tau) + ' 步</div></div>';
          h += '<div><div class="kv-label">至少拼接</div><div class="kv-value">' + (seg > 0 ? seg + ' 段' : '—') + '</div><div class="kv-sub">' + (seg === 1 ? '单条轨迹就能走到' : '需要跨轨迹拼接') + '</div></div>';
          if (eps.length && S.src && S.src.kind !== 'history') h += '<div style="grid-column:1/-1"><div class="kv-label">最短路线上的每一步转移，分别取自这些 episode（点开查看）</div><div class="row" style="margin-top:4px">' + eps.slice(0, 12).map((e) => '<button class="btn-ghost btn-sm" data-ep="' + e + '" type="button">#' + e + '</button>').join('') + (eps.length > 12 ? '<span class="faint small">等 ' + eps.length + ' 条</span>' : '') + '</div></div>';
        }
      } else h += '<div><div class="kv-label">目标</div><div class="kv-sub">再点一个区域</div></div>';
      info.innerHTML = h; $$('[data-ep]', info).forEach((b) => { b.onclick = () => openEpisode(+b.dataset.ep); });
    };
    S.map = new MapView($('#rmap'), r, { onChange: upd, maxH: 620 }); upd(S.map);
    $$('[data-layer]').forEach((cb) => { cb.onchange = () => { S.map.layers[cb.dataset.layer] = cb.checked; S.map.draw(); }; });
    $('#map-clear').onclick = () => S.map.clear();
  }

  function secStitch(r) {
    const G = r.graph, dp = G.stitch.depth, reach = Math.max(G.reach, 1e-9); const hs = G.horizon_steps;
    const parts = [{ v: dp[0], label: '1 段', color: 'var(--iso-1)' }, { v: dp[1], label: '2 段', color: 'var(--iso-3)' }, { v: dp[2], label: '3 段', color: 'var(--iso-4)' }, { v: dp[3], label: '4 段+', color: 'var(--iso-5)' }, { v: 1 - G.reach, label: '不可达', color: 'var(--unreach)' }];
    let last = 0; G.hop_hist.forEach((v, i) => { if (v > 0.001) last = i; }); const hh = G.hop_hist.slice(0, Math.max(8, last + 2)); const dh = G.directedness.hist;
    return '<section class="sec" id="r-stitch"><h2>拼接与视界</h2><p class="lead">目标离起点有多远，要把几段轨迹接起来才能到。这两点直接决定该用哪类算法、折扣因子取多大。</p>'
      + '<div class="stats">' + stat('拼接必要度', pct(G.stitch.necessity), '可达目标中需 ≥2 段的比例') + stat('中位目标距离', int(hs.p50) + ' 步', int(G.horizon_hops.p50) + ' 跳，每跳约 ' + fx(G.tau, 1) + ' 步') + stat('90% 目标在', int(hs.p90) + ' 步内', '最远 ' + int(hs.max) + ' 步') + stat('运动目的性', fx(G.directedness.median), '随机游走约 0.25，专家约 0.85') + '</div>'
      + '<div class="charts"><div class="chart"><h3>到达目标至少需要几段轨迹</h3><p>按数据占比加权的全部状态—目标对</p>' + svgStack(parts, { aria: '拼接深度分布' }) + '<p class="small" style="margin-top:8px">只看可达的目标：1 段 ' + pct(dp[0] / reach) + '，2 段 ' + pct(dp[1] / reach) + '，3 段及以上 ' + pct((dp[2] + dp[3]) / reach) + '。</p></div>'
      + '<div class="chart"><h3>目标距离分布（跳数）</h3><p>每跳约 ' + fx(G.tau, 1) + ' 步</p>' + svgBars(hh, { yfmt: (v) => pct(v, 0), labels: hh.map((_, i) => (i % 10 === 0 ? String(i) : '')), color: (i) => 'var(--iso-' + Math.min(6, Math.floor(i / Math.max(1, hh.length / 7))) + ')', tip: (i, v) => i + ' 跳：' + pct(v, 1), aria: '目标距离分布' }) + '</div>'
      + '<div class="chart"><h3>运动目的性分布</h3><p>窗口 ' + G.directedness.window + ' 步；越靠右越像在“朝某处走”</p>' + svgBars(dh, { yfmt: (v) => int(v), labels: dh.map((_, i) => (i % 5 === 0 ? (i / 10).toFixed(1) : '')), color: (i) => (i < 4 ? 'var(--warn)' : 'var(--ink-2)'), tip: (i, v) => (i / 10).toFixed(1) + '–' + ((i + 1) / 10).toFixed(1) + '：' + v, aria: '目的性分布' }) + '</div></div></section>';
  }
  function secCoverage(r) {
    const C = r.coverage, A = r.actions; const g = C.growth.map((p) => [p[0], p[1]]);
    return '<section class="sec" id="r-coverage"><h2>覆盖与行为</h2><p class="lead">离线 GCRL 更怕“没见过”，不怕“走得不够好”。OGBench 的结论是覆盖比最优性更重要，这一节看数据见过多少种行为。</p>'
      + '<div class="stats">' + stat('平均分支', fx(C.branching, 1), '每个区域有几个不同去向') + stat('同状态动作多样性', A && isNum(A.state_conditional_diversity) ? fx(A.state_conditional_diversity) : '—', '0 表示同一状态动作唯一') + stat('终点多样性', fx(C.end_diversity), '起点多样性 ' + fx(C.start_diversity)) + stat('有效区域数', int(C.effective_regions), '共 ' + C.k + ' 个区域') + '</div>'
      + '<div class="charts"><div class="chart"><h3>覆盖增长曲线</h3><p>随机打乱 episode 后，已覆盖的状态转移占全部转移的比例</p>' + svgLine(g, { aria: '覆盖增长曲线' }) + '<p class="small" style="margin-top:6px">一半的数据已覆盖 ' + pct(C.half_data_share) + '；最后 10% 的 episode 新增 ' + pct(C.last10_gain, 1) + '。</p></div>'
      + '<div class="chart"><h3>episode 长度分布</h3><p>' + int(r.dataset.length.min) + ' 到 ' + int(r.dataset.length.max) + ' 步，中位数 ' + int(r.dataset.length.median) + '</p>' + svgBars(r.dataset.length.hist, { yfmt: (v) => int(v), labels: r.dataset.length.hist.map((_, i) => (i === 0 ? String(r.dataset.length.hist_range[0]) : i === 19 ? String(r.dataset.length.hist_range[1]) : '')), aria: 'episode 长度分布' }) + '</div></div></section>';
  }
  function secDyn(r) {
    const Dy = r.dynamics, A = r.actions; const al = Dy.alignment; const mk = Dy.markov;
    let h = '<section class="sec" id="r-dyn"><h2>动作与动力学</h2>';
    if (!A) return h + '<p class="lead">数据里没有动作，这一节跳过。没有动作的数据仍可用于目标条件价值或表征的预训练。</p></section>';
    h += '<p class="lead">动作标签和状态变化是否对得上，动作是否只依赖当前状态，环境是否有随机跳转。</p>';
    h += '<div class="stats">' + stat('动作维度', String(A.dims), A.normalized_pm1 ? '已归一化到 [-1, 1]' : '未归一化') + stat('顶到边界', pct(A.saturation, 1), '任一维达到边界的帧') + stat('动作平滑度', Dy.smooth ? fx(Dy.smooth.smoothness) : '—', '1 表示变化平缓') + stat('动力学可预测性', isNum(Dy.predictability) ? fx(1 - Dy.predictability) : '—', '由 (s, a) 预测状态变化') + '</div>';
    h += '<div class="charts">';
    if (mk) h += '<div class="chart"><h3>后见目标条件下的马尔可夫性</h3><p>上一步动作还能多大程度上预测当前动作（' + (mk.applicable === false ? '动作几乎确定，检验不适用' : '目标偏移 ' + mk.goal_offset + ' 步') + '）</p>' + svgBand(mk.gain, [[-0.2, 0.2, 'var(--good-soft)', '近似马尔可夫'], [0.2, 0.42, 'var(--info-soft)', '有时间相关'], [0.42, 0.8, 'var(--warn-soft)', '强非马尔可夫']], { lo: -0.2, hi: 0.8, aria: '马尔可夫性' }) + '<p class="small">示例：闭环导航专家约 0，play 风格约 0.53。</p></div>';
    if (al) h += '<div class="chart"><h3>动作在第几步起作用</h3><p>a<sub>t</sub> 对第 e 步状态变化的增量解释力；正常在 e = 1 最大</p>' + svgBars(al.effect_gain, { yfmt: (v) => v.toFixed(2), labels: ['e=0', 'e=1', 'e=2', 'e=3', 'e=4'], color: (i) => (i === al.best_effect_step ? (i === 0 ? 'var(--bad)' : 'var(--accent)') : 'var(--line)'), tip: (i, v) => 'e=' + i + '：ΔR² ' + fx(v, 3), aria: '动作效果滞后' }) + '<p class="small">' + (al.best_effect_step === 0 ? '最大值在 e = 0：动作描述的是已经发生的变化，标签很可能晚记录了一步。' : al.best_effect_step === 1 ? '最大值在 e = 1，对齐正常。' : '最大值在 e = ' + al.best_effect_step + '：存在约 ' + (al.best_effect_step - 1) + ' 步执行延迟，真实机械臂常见。') + '</p></div>';
    h += '</div>';
    const st = (Dy.stochastic_sources || []);
    if (st.length) h += '<h3 style="margin-top:24px;font-size:16px">反复出现跳变的区域</h3><p class="small muted">同一来源反复跳变，说明是环境本身的特性（如传送门），不是记录故障；去向分散到 2 处以上判为随机。</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>来源位置</th><th class="n">跳变次数</th><th class="n">去向数</th><th>去向占比</th><th>判定</th></tr></thead><tbody>' + st.map((q) => '<tr><td class="tabnum">(' + fx(q.x, 2) + ', ' + fx(q.y, 2) + ')</td><td class="n">' + q.jumps + '</td><td class="n">' + q.destinations + '</td><td class="tabnum">' + q.shares.map((x) => pct(x)).join(' / ') + '</td><td>' + (q.stochastic ? '<span class="chip sev-warn"><i></i>随机</span>' : '<span class="chip"><i></i>确定</span>') + '</td></tr>').join('') + '</tbody></table></div>';
    return h + '</section>';
  }
  function secIntegrity(r) {
    const I = r.integrity, P = I.penalties || {};
    const rows = [['NaN / Inf', int(I.nan_rows) + ' 帧，' + I.nan_episodes + ' 条 episode', P.nan, '会让 TD 目标发散'], ['单帧尖刺', String(I.spikes), P.spikes, '跳走又立刻回来'], ['疑似漏标边界', String(I.breaks), P.breaks, '跳到起点区域，不再回来'], ['孤立跳变', String(I.isolated_jumps), null, '跳走后不回来，原因待查'], ['环境跳变', String(I.env_jumps), null, '同一来源反复出现，视为真实动力学'], ['重复 episode', String(I.duplicates), P.duplicates, '与其他 episode 完全相同'], ['过短 episode', String(I.short_episodes), null, '短于 ' + I.short_threshold + ' 步'], ['空转比例', pct(I.idle_fraction, 1), P.idle, '状态几乎不变的转移'], ['首 / 尾空转', I.idle_head_episodes + ' / ' + I.idle_tail_episodes + ' 条', null, '开头或结尾的静止段'], ['中途冻结', String(I.idle_mid_runs), null, '中间长时间不变的片段'], ['常数维度', String((r.space.dead_dims || []).length), P.dead_dims, '整个数据集没有变化'], ['动作标签错位', P.misalignment ? '是' : '否', P.misalignment, '动作描述的是上一步的变化']];
    return '<section class="sec" id="r-integrity"><h2>记录完整性</h2><p class="lead">记录层面的硬伤。它们不是数据“质量差”，而是数据“错了”，清洗时优先处理。</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>检查项</th><th>结果</th><th class="n">扣分</th><th>说明</th></tr></thead><tbody>'
      + rows.map(([a, b, p, c]) => '<tr><td>' + a + '</td><td class="tabnum">' + esc(b) + '</td><td class="n">' + (isNum(p) && p > 0 ? '−' + Math.round(p * 100) + '%' : '—') + '</td><td class="muted">' + c + '</td></tr>').join('') + '</tbody></table></div></section>';
  }

  // ------------------------------------------------------------------ episodes
  const VERDICT = { keep: '保留', trim: '裁剪', split: '切分', drop: '删除', review: '复核' };
  function secEpisodes(r) {
    const rows = r.episodes.rows; const cnt = { all: rows.length, fix: 0, keep: 0, review: 0 }; for (const x of rows) { const v = x[15]; if (v === 'keep') cnt.keep++; else if (v === 'review') cnt.review++; else cnt.fix++; }
    return '<section class="sec" id="r-episodes"><h2>逐条 Episode</h2><p class="lead">每条 episode 的问题和处理建议。点一行查看它的轨迹和时间序列。</p><div class="filters" id="ep-filters">'
      + [['all', '全部', cnt.all], ['fix', '需要处理', cnt.fix], ['review', '建议复核', cnt.review], ['keep', '保留', cnt.keep]].map(([k, t, c]) => '<button class="chip" type="button" data-f="' + k + '" aria-pressed="' + (S.ep.filter === k) + '">' + t + ' ' + c + '</button>').join('')
      + '<span class="faint small" style="margin-left:auto">排序</span><select class="inline-input" id="ep-sort"><option value="id">编号</option><option value="anomaly">异常分</option><option value="len">长度</option><option value="unique">独有转移</option><option value="directed">目的性</option></select></div><div class="tbl-wrap"><table class="tbl" id="ep-table"></table></div><div class="pager" id="ep-pager"></div></section>';
  }
  function bindEpisodes(r) {
    $('#ep-sort').value = S.ep.sort;
    const draw = () => {
      const rows = r.episodes.rows.filter((x) => { const v = x[15]; return S.ep.filter === 'all' || (S.ep.filter === 'fix' ? (v === 'trim' || v === 'split' || v === 'drop') : v === S.ep.filter); });
      const key = { id: (x) => x[0], anomaly: (x) => -x[14], len: (x) => -x[2], unique: (x) => -x[12], directed: (x) => (isNum(x[10]) ? x[10] : 9) }[S.ep.sort];
      rows.sort((a, b) => key(a) - key(b)); const per = 50; const pages = Math.max(1, Math.ceil(rows.length / per)); S.ep.page = clamp(S.ep.page, 0, pages - 1);
      const slice = rows.slice(S.ep.page * per, S.ep.page * per + per);
      const issues = (x) => { const o = []; if (x[6]) o.push('NaN×' + x[6]); if (x[7]) o.push('尖刺×' + x[7]); if (x[8]) o.push('漏标边界×' + x[8]); if (x[9]) o.push('跳变×' + x[9]); if (x[4] >= 5) o.push('开头空转 ' + x[4]); if (x[5] >= 5) o.push('结尾空转 ' + x[5]); if (x[13] >= 0) o.push('与 #' + x[13] + ' 重复'); if (x[3] > 0.3) o.push('空转 ' + pct(x[3])); return o.join('，') || '—'; };
      $('#ep-table').innerHTML = '<thead><tr><th class="n">#</th><th class="n">长度</th><th>建议</th><th>问题</th><th class="n">目的性</th><th class="n">独有转移</th><th class="n">异常分</th></tr></thead><tbody>' + slice.map((x) => '<tr class="click" data-ep="' + x[0] + '" tabindex="0"><td class="n">' + x[0] + '</td><td class="n">' + int(x[2]) + '</td><td class="v-' + x[15] + '">' + VERDICT[x[15]] + '</td><td>' + esc(issues(x)) + '</td><td class="n">' + fx(x[10]) + '</td><td class="n">' + x[12] + '</td><td class="n">' + fx(x[14], 1) + '</td></tr>').join('') + '</tbody>';
      $('#ep-pager').innerHTML = rows.length > per ? '<button class="btn-ghost btn-sm" id="pg-prev" type="button"' + (S.ep.page ? '' : ' disabled') + '>上一页</button><span class="tabnum">' + (S.ep.page + 1) + ' / ' + pages + '</span><button class="btn-ghost btn-sm" id="pg-next" type="button"' + (S.ep.page < pages - 1 ? '' : ' disabled') + '>下一页</button>' : '';
      if ($('#pg-prev')) { $('#pg-prev').onclick = () => { S.ep.page--; draw(); }; $('#pg-next').onclick = () => { S.ep.page++; draw(); }; }
      $$('#ep-table tr[data-ep]').forEach((tr) => { tr.onclick = () => openEpisode(+tr.dataset.ep); tr.onkeydown = (e) => { if (e.key === 'Enter') openEpisode(+tr.dataset.ep); }; });
    };
    $$('#ep-filters [data-f]').forEach((b) => { b.onclick = () => { S.ep.filter = b.dataset.f; S.ep.page = 0; $$('#ep-filters [data-f]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); draw(); }; });
    $('#ep-sort').onchange = (e) => { S.ep.sort = e.target.value; S.ep.page = 0; draw(); };
    draw();
  }
  function lowerBound(arr, v) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < v) lo = m + 1; else hi = m; } return lo; }
  function inRange(arr, a, b) { const out = []; for (let i = lowerBound(arr, a); i < arr.length && arr[i] < b; i++) out.push(arr[i]); return out; }
  async function openEpisode(e) {
    const r = S.report; const dlg = $('#ep-dialog'); const row = r.episodes.rows[e]; if (!row) return;
    $('#ep-title').textContent = 'Episode #' + e + '：' + int(row[2]) + ' 步，建议' + VERDICT[row[15]];
    $('#ep-body').innerHTML = '<p class="muted">正在读取……</p>'; if (!dlg.open) dlg.showModal();
    let det = null;
    try {
      if (S.src && S.src.kind === 'server') det = await S.server.j('GET', 'jobs/' + S.src.jobId + '/episode/' + e);
      else if (S.src && S.src.kind === 'local') det = await S.core.call('episode', { e, which: S.viewingCleaned ? 'cleaned' : 'base' });
    } catch (err) { det = null; }
    const D = r.defects; const a = row[1], b = row[1] + row[2];
    let h = '<div class="stats">' + stat('长度', int(row[2]), '起始行 ' + int(row[1])) + stat('目的性', fx(row[10]), '') + stat('独有转移', String(row[12]), '只有这条 episode 有的状态转移') + stat('异常分', fx(row[14], 1), '大于 5 建议复核') + '</div>';
    if (!det) { $('#ep-body').innerHTML = h + '<p class="muted">原始数据不在内存中（历史报告），只能显示统计信息。</p>'; return; }
    const step = det.step || 1; const toIdx = (row_) => (row_ - det.start) / step;
    const marks = { spikes: inRange(D.spike_rows, a, b).map(toIdx), cuts: inRange(D.breaks.concat(D.isolated).sort((x, y) => x - y), a, b).map(toIdx), idle: [] };
    if (row[4] >= 5) marks.idle.push([0, row[4] / step]); if (row[5] >= 5) marks.idle.push([(row[2] - row[5]) / step, row[2] / step]);
    for (const m of D.mid_idle) if (m[0] === e) marks.idle.push([toIdx(m[1]), toIdx(m[1] + m[2])]);
    h += '<div class="two"><div>' + (det.xs ? '<div class="map-panel"><div class="map-host" id="ep-map"></div></div><p class="small muted" style="margin-top:6px">蓝线是这条 episode 的轨迹（空心圈为起点，实心为终点），叠加在全体数据的密度图上。</p>' : '<p class="muted">这份数据没有可用的二维坐标。</p>') + '</div><div>';
    const names = det.state_names && det.state_names.length ? det.state_names : null;
    det.states[0] && det.states[0].forEach((_, k) => { h += '<div class="spark"><span>状态 ' + esc(names ? names[k] : 'dim ' + k) + '</span>' + spark(det.states.map((s) => s[k]), marks) + '</div>'; });
    if (det.actions) det.actions[0].forEach((_, k) => { h += '<div class="spark"><span>动作 ' + k + '</span>' + spark(det.actions.map((s) => s[k]), marks) + '</div>'; });
    h += '<p class="small muted" style="margin-top:8px">黄色底：空转或冻结；红点：尖刺；红色虚线：建议切分处。' + (step > 1 ? '为便于显示，每 ' + step + ' 步取 1 个点。' : '') + '</p></div></div>';
    $('#ep-body').innerHTML = h;
    if (det.xs) { const mv = new MapView($('#ep-map'), r, { maxH: 360, minH: 220, layers: { nodes: false, marks: false } }); mv.epTrace = { xs: det.xs, ys: det.ys }; mv.draw(); dlg.addEventListener('close', () => mv.destroy(), { once: true }); }
  }

  // ------------------------------------------------------------------ prescription / goals sections
  function secRx() { return '<section class="sec" id="r-rx"><h2>算法处方</h2><p class="lead">以 OGBench 中形态最接近的数据集上各方法的平均成功率为基线，再按你的数据特征调整。任务类型会影响参照组，请确认选得对。</p><div class="row" style="margin-bottom:14px"><span class="seg" id="rx-domain">' + [['navigation', '导航 / 移动'], ['manipulation', '操作'], ['drawing', '绘制'], ['other', '其他']].map(([v, t]) => '<label><input type="radio" name="rxd" value="' + v + '"><span>' + t + '</span></label>').join('') + '</span><span class="seg" id="rx-obs">' + [['state', '低维状态'], ['pixel', '图像观测']].map(([v, t]) => '<label><input type="radio" name="rxo" value="' + v + '"><span>' + t + '</span></label>').join('') + '</span></div><div id="rx-out"></div></section>'; }
  function bindRx(r) {
    $$('#rx-domain input').forEach((i) => { i.checked = i.value === S.domain; i.onchange = () => { S.domain = i.value; drawRx(r); }; });
    $$('#rx-obs input').forEach((i) => { i.checked = i.value === S.obsType; i.onchange = () => { S.obsType = i.value; drawRx(r); }; });
    drawRx(r);
  }
  function drawRx(r) {
    const rx = prescribe(r, S.domain, S.obsType); const a = rx.a; const top = rx.ranking;
    let h = a.narrow ? '<div class="banner sev-bad">数据覆盖不足。下面的排序只能说明“相对哪个不那么差”，任何算法都弥补不了没见过的行为，先看下方的采集建议。</div>' : '';
    h += '<p class="small muted">参照组：' + esc(rx.ref.label) + '（' + rx.ref.rows.length + ' 个 OGBench 数据集）。</p><div class="rx-list">' + top.map((x, i) => '<div class="rx"><span class="rank">' + (i + 1) + '</span><span class="m">' + x.m + '</span><ul><li>参照组平均成功率 ' + x.base.toFixed(1) + '%</li>' + x.adj.map(([v, why]) => '<li>' + (v > 0 ? '+' : '−') + Math.abs(v) + '：' + esc(why) + '</li>').join('') + '</ul><span class="sc">' + x.score.toFixed(0) + '</span></div>').join('') + '</div>';
    const best = top[0].m; const hp = hyper(r, best, S.domain, a, S.obsType); const hp2 = hyper(r, top[1].m, S.domain, a, S.obsType);
    h += '<h3 style="margin-top:26px;font-size:16px">起步参数（' + best + '）</h3><p class="small muted">按 OGBench 官方 impls 的命令行写法给出；使用前请对照仓库 README 核对参数名，并把数据加载换成你的数据集。</p>';
    h += '<pre class="code" id="rx-cmd">' + esc(command(best, hp) + '\n\n# 第二选择\n' + command(top[1].m, hp2)) + '</pre>';
    const yaml = ['# OGBench 表 10 的通用设置 + 按体检结果调整的项', 'learning_rate: 3.0e-4', 'batch_size: ' + hp.batch, 'mlp_dims: [512, 512, 512]', 'activation: gelu', 'layer_norm_value: true', 'discount: ' + hp.gamma + '      # 90% 目标在 ' + int(r.graph.horizon_steps.p90) + ' 步内', 'expectile: ' + (best === 'HIQL' ? 0.7 : 0.9), 'value_goal_mix: {cur: 0.2, traj: 0.0, geom: 0.5, rand: 0.3}', 'policy_goal_mix: {cur: 0.0, traj: ' + hp.pol.traj + ', geom: 0.0, rand: ' + hp.pol.rand + '}   # ' + (a.explore ? '探索型数据：全部随机目标' : a.stitch ? '拼接型数据：一半随机目标' : '常规：轨迹内未来状态'), best === 'HIQL' ? 'subgoal_steps: ' + hp.sub : null, 'gradient_steps: ' + (S.obsType === 'pixel' ? '500000' : '1000000')].filter(Boolean).join('\n');
    h += '<pre class="code" id="rx-yaml">' + esc(yaml) + '</pre><div class="btn-row"><button class="btn-ghost btn-sm" id="rx-copy" type="button">复制命令</button><button class="btn-ghost btn-sm" id="rx-copy2" type="button">复制 YAML</button></div>';
    h += '<h3 style="margin-top:26px;font-size:16px">数据采集建议</h3><ul class="muted" style="max-width:78ch">' + advice(r, a).map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>';
    h += '<details style="margin-top:18px"><summary class="small">展开参照组在 OGBench 上的原始成功率（%）</summary><div class="tbl-wrap" style="margin-top:10px"><table class="tbl"><thead><tr><th>数据集</th>' + METHODS.map((m) => '<th class="n">' + m + '</th>').join('') + '</tr></thead><tbody>' + rx.ref.rows.map((x) => { const mx = Math.max(...x.v); return '<tr><td>' + x.name + '</td>' + x.v.map((v) => '<td class="n"' + (v === mx && mx > 0 ? ' style="font-weight:700;color:var(--ink)"' : '') + '>' + v + '</td>').join('') + '</tr>'; }).join('') + '</tbody></table></div></details>';
    $('#rx-out').innerHTML = h;
    $('#rx-copy').onclick = () => copyText($('#rx-cmd').textContent); $('#rx-copy2').onclick = () => copyText($('#rx-yaml').textContent);
  }
  function secGoals(r) {
    const g = r.eval_goals || [];
    return '<section class="sec" id="r-goals"><h2>评测目标</h2><p class="lead">仿照 OGBench 每个任务 5 组起点—目标对的做法，从数据里挑出由近到远、包含需要拼接的组合。OGBench 表 4 显示只用单一目标评测会颠倒方法排名，建议用这 5 组做多目标评测。</p>'
      + (g.length ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>类型</th><th class="n">约多少步</th><th class="n">至少拼接</th><th>起点</th><th>目标</th><th></th></tr></thead><tbody>' + g.map((x, i) => '<tr><td>' + esc(x.name) + '</td><td class="n">' + int(x.est_steps) + '</td><td class="n">' + x.segments + ' 段</td><td class="tabnum">行 ' + int(x.start_row) + '</td><td class="tabnum">行 ' + int(x.goal_row) + '</td><td><button class="btn-quiet btn-sm" data-goal="' + i + '" type="button">在地图上看</button></td></tr>').join('') + '</tbody></table></div><div class="btn-row"><button class="btn-ghost btn-sm" id="goals-exp" type="button">导出评测目标 JSON</button></div>' : '<p class="muted">数据里找不到足够的可达目标对。</p>') + '</section>';
  }
  function bindGoals(r) {
    $$('[data-goal]').forEach((b) => { b.onclick = () => { const x = r.eval_goals[+b.dataset.goal]; S.map.setPair(x.start_cluster, x.goal_cluster); $('#r-map').scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth' }); }; });
    const ex = $('#goals-exp'); if (ex) ex.onclick = () => { const sp = r.dataset.sampled; const out = { dataset: r.dataset.name, created: r.created, note: sp ? 'start_row / goal_row 是抽样后数据中的行号；original_* 为原始文件中的行号' : 'start_row / goal_row 为数据文件中的行号（从 0 开始）', eval_goals: r.eval_goals.map((x) => Object.assign({ original_start_row: mapRow(r, x.start_row), original_goal_row: mapRow(r, x.goal_row) }, x)) }; saveFile(safeName(r.dataset.name) + '_eval_goals.json', JSON.stringify(out, null, 2), 'application/json'); };
  }
  function mapRow(r, row) { const sp = r.dataset.sampled; if (!sp || !sp.original_starts) return row; const rows = r.episodes.rows; let lo = 0, hi = rows.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (rows[m][1] <= row) lo = m; else hi = m - 1; } return sp.original_starts[lo] + (row - rows[lo][1]); }

  // ------------------------------------------------------------------ deep (server GPU) section
  function secDeep(r) {
    const d = r.deep; if (!d) return '';
    if (d.error) return '<section class="sec" id="r-deep"><h2>GPU 深度体检</h2><div class="banner sev-warn">深度体检没有完成：' + esc(d.error) + '</div></section>';
    const worst = (d.episodes || []).slice().sort((a, b) => a[1] - b[1]).slice(0, 12);
    return '<section class="sec" id="r-deep"><h2>GPU 深度体检</h2><p class="lead">在 ' + esc(d.device || 'GPU') + ' 上训练了一个对比式时间距离模型（CRL 风格的 φ(s)ᵀψ(g)），用它检查每条 episode 是否在“朝自己的终点前进”。</p>'
      + '<div class="stats">' + stat('训练步数', int(d.steps), '用时 ' + fx(d.seconds, 0) + ' 秒') + stat('批内检索准确率', pct(d.val_acc, 1), '验证集，越高说明时间结构越可学') + stat('时间一致性', fx(d.time_spearman), 'Spearman：学到的距离 vs 实际间隔步数') + stat('进度一致性中位数', fx(d.progress_median), '1 表示一直在接近终点') + '</div>'
      + '<div class="charts"><div class="chart"><h3>进度一致性分布</h3><p>每条 episode：时间步与“到终点的相似度”的秩相关</p>' + svgBars(d.progress_hist || [], { yfmt: (v) => int(v), labels: (d.progress_hist || []).map((_, i) => (i % 5 === 0 ? (-1 + i * 0.1).toFixed(1) : '')), color: (i) => (i < 12 ? 'var(--warn)' : 'var(--ink-2)'), aria: '进度一致性分布' }) + '</div>'
      + '<div class="chart"><h3>最可疑的 episode</h3><p>进度一致性最低，往往是失败、徘徊或标注错误的演示</p><div class="row">' + worst.map((w) => '<button class="btn-ghost btn-sm" data-ep="' + w[0] + '" type="button">#' + w[0] + '（' + fx(w[1]) + '）</button>').join('') + '</div></div></div></section>';
  }

  // ------------------------------------------------------------------ cleaning
  function defaultRules(r) { const ml = Math.max(3, Math.min(10, Math.round(0.2 * (r.dataset.length.median || 10)))); return { drop_nan: true, drop_spikes: true, split_breaks: true, split_jumps: true, trim_idle: true, cut_frozen: true, drop_duplicates: true, min_len: ml }; }
  function secClean(r) {
    const I = r.integrity; const rows = r.episodes.rows; let idleRows = 0; for (const x of rows) idleRows += x[4] + x[5];
    const R = [['drop_nan', '删除含 NaN / Inf 的帧', '并在删除处把 episode 切开', int(I.nan_rows) + ' 帧'], ['drop_spikes', '删除单帧尖刺', '跳走又回来的那一帧', I.spikes + ' 帧'], ['split_breaks', '在疑似漏标的边界处切分', '把被连在一起的两条轨迹分开', I.breaks + ' 处'], ['split_jumps', '在孤立跳变处切分', '避免把跳变学成真实转移', I.isolated_jumps + ' 处'], ['trim_idle', '裁掉首尾空转', '保留开始运动前和结束后的最后一帧', int(idleRows) + ' 帧'], ['cut_frozen', '剪掉中途冻结的片段', '只保留冻结前的一帧，并在冻结后切开', I.idle_mid_runs + ' 段'], ['drop_duplicates', '去掉完全重复的 episode', '每组只留第一条', I.duplicates + ' 条']];
    const canData = S.src && S.src.kind !== 'history' && !S.viewingCleaned;
    return '<section class="sec" id="r-clean"><h2>清洗与复查</h2><p class="lead">只修“记录错了”的部分，不删“走得不好”的轨迹：OGBench 的结论是覆盖比最优性更重要，次优但多样的数据对离线 GCRL 有价值。</p>'
      + '<div class="rules" id="rules">' + R.map(([k, t, d, c]) => '<label class="rule"><input type="checkbox" data-rule="' + k + '"><div><b>' + t + '</b><p>' + d + '</p></div><span class="cnt">' + c + '</span></label>').join('')
      + '<div class="rule"><span></span><div><b>最短片段长度</b><p>切分后短于这个长度的片段丢弃</p></div><input class="inline-input" style="width:80px" type="number" min="2" max="1000" id="min-len"></div></div>'
      + '<div class="impact" id="impact"' + (S.viewingCleaned ? ' hidden' : '') + '></div>'
      + (S.viewingCleaned ? '<p class="muted">这是清洗后的复查报告。要调整清洗规则，请回到原始报告。</p>' : '') + (canData ? '<div class="btn-row"><button class="btn" id="clean-recheck" type="button">清洗并复查</button><button class="btn-ghost" id="clean-export" type="button">下载清洗后的数据</button><button class="btn-ghost" id="clean-manifest" type="button">下载清洗清单 JSON</button><button class="btn-quiet" id="clean-py" type="button">复制 Python 应用脚本</button></div><div id="compare"></div>' : (S.viewingCleaned ? '' : '<p class="muted">这是历史报告，原始数据不在内存中。重新体检后可以执行清洗。</p>'))
      + '</section>';
  }
  function bindClean(r) {
    S.rules = S.rules && S.rules.__for === r ? S.rules : Object.assign(defaultRules(r), { __for: r });
    $$('[data-rule]').forEach((cb) => { cb.checked = S.rules[cb.dataset.rule] !== false; cb.onchange = () => { S.rules[cb.dataset.rule] = cb.checked; refreshPlan(r); }; });
    const ml = $('#min-len'); ml.value = S.rules.min_len; ml.onchange = () => { S.rules.min_len = clamp(parseInt(ml.value, 10) || 10, 2, 1000); refreshPlan(r); };
    refreshPlan(r);
    if (!$('#clean-recheck')) return;
    $('#clean-recheck').onclick = () => recheck(r);
    $('#clean-export').onclick = () => exportCleaned(r);
    $('#clean-manifest').onclick = () => { const plan = RS.buildCleanPlan(r, rulesFor(r)); saveFile(safeName(r.dataset.name) + '_clean_manifest.json', JSON.stringify(manifest(r, plan), null, 1), 'application/json'); };
    $('#clean-py').onclick = () => copyText(PY_APPLY.replace('{NAME}', safeName(r.dataset.name)));
    if (S.compare) drawCompare();
  }
  const rulesFor = () => { const o = Object.assign({}, S.rules); delete o.__for; return o; };
  function refreshPlan(r) {
    const plan = RS.buildCleanPlan(r, rulesFor(r)); const st = plan.stats; S.plan = plan;
    $('#impact').innerHTML = stat('episode', int(r.dataset.n_episodes) + ' → ' + int(st.episodes), '切分 ' + st.cuts + ' 处，丢弃过短 ' + st.dropped_short + ' 段') + stat('行数', int(r.dataset.n_rows) + ' → ' + int(st.rows), '保留 ' + pct(st.rows / r.dataset.n_rows, 1)) + stat('删除的帧', int(st.removed_rows), '另裁掉空转 ' + int(st.trimmed_rows) + ' 帧') + stat('去重', st.dropped_duplicates + ' 条', '');
  }
  function manifest(r, plan) {
    const sp = r.dataset.sampled; const segs = plan.segments.map(([a, b]) => { if (!sp || !sp.original_starts) return [a, b]; const o = mapRow(r, a); return [o, o + (b - a)]; });
    return { tool: 'ReachScope', dataset: r.dataset.name, created: new Date().toISOString(), rules: rulesFor(r), stats: plan.stats, sampled: !!sp, note: sp ? '数据是抽样分析的：清单只覆盖抽到的 episode，行号已换算到原始文件' : '行号对应原始文件（从 0 开始），区间左闭右开', segments: segs };
  }
  const PY_APPLY = 'import json, numpy as np\nsrc = np.load("{NAME}.npz")\nman = json.load(open("{NAME}_clean_manifest.json"))\nsegs = man["segments"]                      # [[start, end), ...]，原始文件行号\nidx = np.concatenate([np.arange(a, b) for a, b in segs])\nN = src["observations"].shape[0]\nout = {k: src[k][idx] for k in src.files if src[k].shape[:1] == (N,) and k not in ("terminals", "timeouts", "dones")}\nterm = np.zeros(len(idx), np.float32)\nterm[np.cumsum([b - a for a, b in segs]) - 1] = 1.0   # OGBench 约定：每段最后一帧 terminals=1\nout["terminals"] = term\nnp.savez_compressed("{NAME}_cleaned.npz", **out)\nprint(len(segs), "segments,", len(idx), "rows")\n';
  async function exportCleaned(r) {
    const plan = RS.buildCleanPlan(r, rulesFor(r));
    if (S.src.kind === 'server') { try { const res = await S.server.j('POST', 'jobs/' + S.src.jobId + '/clean', { segments: plan.segments }); const a = document.createElement('a'); a.href = res.url; a.download = res.file; document.body.appendChild(a); a.click(); a.remove(); } catch (e) { toast('导出失败：' + e.message, 5000); } return; }
    if (r.dataset.sampled) { toast('数据是抽样加载的，只能导出清洗清单。完整数据请调高分析上限后重新体检，或用服务器模式。', 6000); return; }
    try { await S.core.call('plan', { rules: rulesFor(r) }); const blob = await S.core.call('exportNpz', {}); await saveFile(safeName(r.dataset.name) + '_cleaned.zip', blob, 'application/zip'); toast('已生成 .zip（npz 格式，np.load 可直接读取，也可以改名为 .npz）', 6000); }
    catch (e) { toast('导出失败：' + e.message, 5000); }
  }
  async function recheck(r) {
    const plan = RS.buildCleanPlan(r, rulesFor(r)); Prog.open('复查清洗后的数据');
    try {
      let rep2;
      if (S.src.kind === 'server') { const res = await S.server.j('POST', 'jobs/' + S.src.jobId + '/clean', { segments: plan.segments }); rep2 = await S.server.runJob({ source: { type: 'job_file', job_id: S.src.jobId, file: res.file }, spec: (S.lastRun && S.lastRun.spec) || {}, options: (S.lastRun && S.lastRun.options) || {} }, (f, s, m) => Prog.set(f, s, m)); S.cleanedSrc = { kind: 'server', jobId: rep2._job }; }
      else { await S.core.call('plan', { rules: rulesFor(r) }); rep2 = await S.core.call('recheck', { options: S.lastRun ? S.lastRun.options : {} }, (f, s, m) => Prog.set(f, s, m)); S.cleanedSrc = { kind: 'local' }; }
      rep2.dataset.name = r.dataset.name + '（清洗后）'; S.cleaned = rep2; S.compare = { before: r, after: rep2 }; drawCompare();
    } catch (e) { toast('复查失败：' + e.message, 6000); } finally { Prog.close(); }
  }
  function drawCompare() {
    const box = $('#compare'); if (!box || !S.compare) return; const { before: a, after: b } = S.compare;
    const M = [['可训练度', (x) => x.scores.overall, 0, 1], ['完整性', (x) => x.scores.integrity, 0, 1], ['覆盖', (x) => x.scores.coverage, 0, 1], ['可达', (x) => x.scores.reachability, 0, 1], ['行为', (x) => x.scores.behavior, 0, 1], ['NaN episode', (x) => x.integrity.nan_episodes, 0, -1], ['尖刺', (x) => x.integrity.spikes, 0, -1], ['漏标边界 + 跳变', (x) => x.integrity.breaks + x.integrity.isolated_jumps, 0, -1], ['重复 episode', (x) => x.integrity.duplicates, 0, -1], ['空转比例', (x) => x.integrity.idle_fraction, 3, -1], ['拼接必要度', (x) => x.graph.stitch.necessity, 3, 0], ['可达率', (x) => x.graph.reach, 3, 1]];
    box.innerHTML = '<h3 style="margin:24px 0 10px;font-size:16px">复查结果：' + a.scores.grade + ' → ' + b.scores.grade + '</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>指标</th><th class="n">清洗前</th><th class="n">清洗后</th><th class="n">变化</th></tr></thead><tbody>' + M.map(([n, f, d, good]) => { const va = f(a), vb = f(b); const dv = vb - va; const show = (v) => (d ? fx(v, d) : int(v)); const shown = d ? fx(dv, d) : int(dv); const zero = Number(String(shown).replace(/,/g, '')) === 0; const cls = zero || !good ? '' : (dv * good > 0 ? 'delta-up' : 'delta-down'); return '<tr><td>' + n + '</td><td class="n">' + show(va) + '</td><td class="n">' + show(vb) + '</td><td class="n ' + cls + '">' + (zero ? '0' : (dv > 0 ? '+' : '') + shown) + '</td></tr>'; }).join('') + '</tbody></table></div><div class="btn-row"><button class="btn-ghost btn-sm" id="view-cleaned" type="button">查看复查报告全文</button></div>';
    $('#view-cleaned').onclick = () => { S.report = S.cleaned; S.viewingCleaned = true; S.src = S.cleanedSrc || S.baseSrc; renderReport(); window.scrollTo(0, 0); };
  }

  // ------------------------------------------------------------------ history (local only)
  const HKEY = 'reachscope-history-v1';
  function loadHistory() { try { return JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch (_) { return []; } }
  function pushHistory(r) {
    try {
      const h = loadHistory().filter((x) => !(x.name === r.dataset.name && x.rows === r.dataset.n_rows)); const json = JSON.stringify(r);
      h.unshift({ id: Date.now(), name: r.dataset.name, created: r.created, grade: r.scores.grade, overall: r.scores.overall, rows: r.dataset.n_rows, eps: r.dataset.n_episodes, report: json.length < 900000 ? r : null });
      while (h.length > 6) h.pop();
      for (;;) { try { localStorage.setItem(HKEY, JSON.stringify(h)); break; } catch (e) { const i = h.findIndex((x) => x.report); if (h.length <= 1 || i < 0) break; if (h.length > 2) h.pop(); else h[i].report = null; } }
    } catch (_) { /* storage unavailable */ }
  }
  function renderRecent() {
    const h = loadHistory(); const box = $('#recent'); if (!box) return; if (!h.length) { box.hidden = true; return; } box.hidden = false;
    $('#recent-list').innerHTML = h.map((x) => '<div class="recent-item"><span class="g g-' + x.grade + '">' + x.grade + '</span><div><b>' + esc(x.name) + '</b><div class="small muted">' + int(x.rows) + ' 行，' + int(x.eps) + ' 条 episode，' + Math.round(x.overall) + ' 分</div></div><span class="small faint when">' + esc(x.created || '') + '</span>' + (x.report ? '<button class="btn-ghost btn-sm" data-hist="' + x.id + '" type="button">打开</button>' : '<span class="small faint">未保存全文</span>') + '</div>').join('');
    $$('[data-hist]').forEach((b) => { b.onclick = () => { const x = loadHistory().find((y) => String(y.id) === b.dataset.hist); if (x && x.report) { setReport(x.report, { kind: 'history' }, true); location.hash = '#report'; } }; });
  }

  // ------------------------------------------------------------------ check page
  const DEMOS = [
    ['arm-teleop', '机械臂遥操作（LeRobot 风格）', 'teleop', 'SO-100 式主从臂抓取放置：动作是主臂关节的绝对位置，录制前后有等待，含两段编码器冻结和一条合并时重复的 episode。'],
    ['arm-teleop-home', '机械臂遥操作·回原位', 'teleop', '同一批示范，但每条 episode 都回到初始静止位姿。终点都一样，任务多样性要看每条走得最远的位置。'],
    ['puzzle-play', '点灯谜题 play', 'play', '机械臂光标去按 3×3 点灯谜题的按钮，动作是开环序列加时间相关噪声（仿 OGBench puzzle）。'],
    ['puzzle-noisy', '点灯谜题 noisy', 'noisy', '同一任务，改成闭环控制加白噪声。'],
    ['maze-navigate', '迷宫导航', 'navigate', '带噪声的专家在迷宫里反复走向随机目标，轨迹长。可达性完整，几乎不用拼接。'],
    ['maze-stitch', '迷宫短轨迹', 'stitch', '每条轨迹只走 1 到 3 格。远处的目标必须把多段轨迹拼起来。'],
    ['maze-explore', '迷宫随机探索', 'explore', '每 10 步换一个随机方向，动作噪声很大。覆盖好，目的性差。'],
    ['maze-narrow', '无噪声专家', '窄分布', '固定起点到固定终点，动作没有噪声，数据高度重复。'],
    ['maze-teleport', '传送迷宫', 'teleport', '踩到黑洞会被随机送往三个白洞之一，其中一个是封闭的死角。'],
    ['maze-faulty', '带故障的记录', '故障', '注入了 NaN、尖刺、漏标边界、传感器冻结、首尾空转、重复 episode 和动作标签错位。'],
  ];
  function renderDemos() {
    $('#demo-list').innerHTML = DEMOS.map(([id, n, tag, d]) => '<div class="demo"><h4>' + n + '<span class="tag">' + tag + '</span></h4><p>' + d + '</p><button class="btn-ghost btn-sm" data-demo="' + id + '" type="button">体检这份</button></div>').join('');
    $$('[data-demo]').forEach((b) => { b.onclick = () => runDemo(b.dataset.demo); });
  }
  function setReport(rep, src, fromHistory) {
    S.report = rep; S.base = rep; S.cleaned = null; S.compare = null; S.viewingCleaned = false; S.src = src; S.baseSrc = src; S.cleanedSrc = null; S.rules = null; S.ep = { filter: 'all', sort: 'id', page: 0 };
    S.domain = rep.scores.domain || rep.dataset.domain || 'other'; if (!['navigation', 'manipulation', 'drawing', 'other'].includes(S.domain)) S.domain = 'other';
    S.obsType = rep.dataset.obs_type === 'pixel' ? 'pixel' : 'state';
    if (!fromHistory) pushHistory(rep); renderReport();
  }
  async function runDemo(id) {
    const name = (DEMOS.find((x) => x[0] === id) || [id, id])[1]; Prog.open('体检示例：' + name);
    try { await S.core.call('demo', { id }); Prog.set(0.03, 'read', '已生成数据'); S.lastRun = { spec: {}, options: {} }; const rep = await S.core.call('analyze', { options: {} }, (f, s, m) => Prog.set(f, s, m)); setReport(rep, { kind: 'local' }); location.hash = '#report'; }
    catch (e) { toast('体检失败：' + e.message, 6000); } finally { Prog.close(); }
  }
  function parseDims(s) { const v = String(s || '').split(/[,\s，]+/).map((x) => parseInt(x, 10)).filter((x) => Number.isInteger(x) && x >= 0); return v.length ? v : null; }
  async function handleFile(file) {
    if (!file) return; S.file = file; $('#inspector').innerHTML = '';
    if (/\.json$/i.test(file.name) && file.size < 60e6) { try { const j = JSON.parse(await file.text()); if (j && j.schema === 1 && j.scores && j.map && j.episodes) { setReport(j, { kind: 'history' }); location.hash = '#report'; toast('已打开报告文件（原始数据不在内存中，逐条详情与清洗不可用）', 5000); return; } } catch (_) { /* not a report */ } }
    const useServer = S.server && $('#use-server').checked;
    if (useServer) {
      Prog.open('上传到服务器：' + file.name);
      try { const up = await S.server.upload(file, (f) => Prog.set(f * 0.95, 'upload', '已上传 ' + pct(f) + '（' + bytes(file.size) + '）')); S.uploadId = up.upload_id; const insp = await S.server.j('POST', 'inspect', { source: { type: 'upload', upload_id: up.upload_id } }); renderInspector(insp, { type: 'upload', upload_id: up.upload_id }); }
      catch (e) { toast('上传失败：' + e.message, 6000); } finally { Prog.close(); }
      return;
    }
    try { const insp = await S.core.call('inspect', { file }); renderInspector(insp, null); }
    catch (e) { $('#inspector').innerHTML = '<div class="inspector"><h3>无法读取这个文件</h3><p class="muted">' + esc(e.message) + '</p></div>'; }
  }
  function renderInspector(insp, serverSource) {
    const kind = insp.kind; const g = insp.guess || {}; const arrays = insp.arrays || []; const N = g.n_rows || (arrays[0] && arrays[0].shape[0]) || 0;
    let h = '<div class="inspector"><h3>' + esc(insp.name || (S.file && S.file.name) || '数据') + '</h3><p class="small muted">' + (kind === 'npz' ? arrays.length + ' 个数组' + (g.ogbench_like ? '，看起来是 OGBench 格式' : g.d4rl_like ? '，看起来是 D4RL 格式' : '') : kind === 'csv' ? insp.columns.length + ' 列' : kind === 'json' ? 'JSON' : esc(kind)) + (S.file ? '，' + bytes(S.file.size) : '') + '</p>';
    if (g.note) h += '<div class="banner sev-info" style="margin-top:10px">' + esc(g.note) + '</div>';
    if (arrays.length) h += '<div class="tbl-wrap" style="margin-top:12px"><table class="tbl"><thead><tr><th>数组</th><th>形状</th><th>类型</th><th class="n">大小</th></tr></thead><tbody>' + arrays.map((a) => '<tr><td>' + esc(a.key) + '</td><td class="tabnum">' + esc(a.shape.join(' × ')) + '</td><td>' + esc(a.dtype) + '</td><td class="n">' + (a.bytes ? bytes(a.bytes) : '—') + '</td></tr>').join('') + '</tbody></table></div>';
    h += '<div class="form-grid">';
    if (kind === 'npz' || kind === 'server-arrays') {
      const opt = (sel, list, none) => (none ? '<option value="">' + none + '</option>' : '') + list.map((k) => '<option value="' + esc(k) + '"' + (k === sel ? ' selected' : '') + '>' + esc(k) + '</option>').join('');
      const keys = arrays.map((a) => a.key); const two = arrays.filter((a) => a.shape.length <= 2).map((a) => a.key);
      h += '<label class="field"><span>状态（观测）数组</span><select id="sp-obs">' + opt(g.obs, two) + '</select></label>';
      h += '<label class="field"><span>动作数组</span><select id="sp-act">' + opt(g.act, two, '没有动作') + '</select></label>';
      const bopts = []; const b = g.boundary || { type: 'single' }; const has = (k) => keys.includes(k);
      if (has('terminals')) bopts.push(['flags:terminals', 'terminals（OGBench：每段最后一帧为 1）']); if (has('terminals') && has('timeouts')) bopts.push(['flags:terminals,timeouts', 'terminals 或 timeouts（D4RL）']); if (has('dones')) bopts.push(['flags:dones', 'dones']);
      if (has('episode_ends')) bopts.push(['ends:episode_ends', 'episode_ends（结束行号）']); if (has('episode_index')) bopts.push(['index:episode_index', 'episode_index（逐行编号）']); if (has('episode_lengths')) bopts.push(['lengths:episode_lengths', 'episode_lengths']); if (has('path_lengths')) bopts.push(['lengths:path_lengths', 'path_lengths']);
      bopts.push(['fixed', '固定长度切分'], ['single', '整份数据是一条轨迹']);
      const cur = b.type === 'flags' ? 'flags:' + b.keys.join(',') : b.key ? b.type + ':' + b.key : b.type;
      h += '<label class="field"><span>episode 边界</span><select id="sp-bound">' + bopts.map(([v, t]) => '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label><label class="field" id="fixed-wrap" hidden><span>每条 episode 的长度</span><input type="number" id="sp-fixed" min="2" value="1000"></label>';
      if (g.extras && g.extras.length) h += '<div class="field" style="grid-column:1/-1"><span>清洗导出时一并保留的数组</span><div class="row">' + g.extras.map((k) => '<label class="small"><input type="checkbox" data-extra="' + esc(k) + '" checked> ' + esc(k) + '</label>').join('') + '</div></div>';
    } else if (kind === 'csv') {
      const roles = g.roles || {}; const R = [['state', '状态'], ['action', '动作'], ['episode', 'episode 编号'], ['terminal', '终止标记'], ['ignore', '忽略']];
      h += '<div class="field" style="grid-column:1/-1"><span>每一列的用途</span><div class="tbl-wrap" style="max-height:280px;overflow:auto"><table class="tbl"><tbody>' + insp.columns.map((c, i) => '<tr><td>' + esc(c) + '</td><td><select data-col="' + i + '">' + R.map(([v, t]) => '<option value="' + v + '"' + (roles[c] === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></td></tr>').join('') + '</tbody></table></div></div>';
    }
    h += '<div class="field" style="grid-column:1/-1"><span>任务类型（影响解读和算法处方）</span><span class="seg" id="sp-domain">' + [['navigation', '导航 / 移动'], ['manipulation', '操作'], ['drawing', '绘制'], ['other', '其他']].map(([v, t], i) => '<label><input type="radio" name="spd" value="' + v + '"' + (i === 3 ? ' checked' : '') + '><span>' + t + '</span></label>').join('') + '</span></div>';
    h += '<label class="field"><span>目标空间（判定“到达”看哪些维度）</span><input type="text" id="sp-goal" placeholder="留空 = 全状态；如 0,1 表示只看 x、y"></label>';
    h += '<label class="field"><span>地图横纵轴</span><input type="text" id="sp-map" placeholder="留空 = 前两个主成分；如 0,1"></label>';
    if (!serverSource) h += '<label class="field"><span>浏览器里最多分析</span><select id="sp-max"><option value="200000">20 万行（最快）</option><option value="400000" selected>40 万行</option><option value="800000">80 万行（需要较多内存）</option><option value="0">全部</option></select></label>';
    h += '<label class="field"><span>观测类型</span><select id="sp-obstype"><option value="state">低维状态</option><option value="pixel">图像（以 qpos 等状态代理分析）</option></select></label>';
    if (serverSource && S.server && S.server.health.deep) h += '<label class="row small" style="grid-column:1/-1"><input type="checkbox" id="sp-deep" checked> 同时做 GPU 深度体检（训练时间距离模型，约 1–3 分钟）</label>';
    h += '</div><div class="presets"><span class="small muted" style="align-self:center">OGBench 预设：</span><button class="btn-ghost btn-sm" type="button" data-preset="maze">迷宫类（antmaze、humanoidmaze、pointmaze、antsoccer）</button><button class="btn-ghost btn-sm" type="button" data-preset="manip">操作类（cube、scene、puzzle）</button></div>';
    h += '<div class="btn-row" style="margin-top:18px"><button class="btn" id="sp-run" type="button">开始体检</button></div></div>';
    $('#inspector').innerHTML = h;
    if (insp.arrays && insp.arrays.length && (insp.guess || {}).obs === undefined && kind !== 'npz') { /* server csv etc. */ }
    const bsel = $('#sp-bound'); if (bsel) { const f = () => { $('#fixed-wrap').hidden = bsel.value !== 'fixed'; }; bsel.onchange = f; f(); }
    $$('[data-preset]').forEach((b) => { b.onclick = () => { const maze = b.dataset.preset === 'maze'; $$('#sp-domain input').forEach((i) => { i.checked = i.value === (maze ? 'navigation' : 'manipulation'); }); $('#sp-goal').value = maze ? '0,1' : ''; $('#sp-map').value = maze ? '0,1' : ''; toast(maze ? '已设置：导航类，目标空间与地图都用 x、y（第 0、1 维）' : '已设置：操作类，目标空间用全状态'); }; });
    $('#sp-run').onclick = () => {
      const spec = {}; const domain = ($('#sp-domain input:checked') || {}).value || 'other';
      if (kind === 'npz' || kind === 'server-arrays') {
        spec.obs = $('#sp-obs').value; spec.act = $('#sp-act').value || null; const bv = $('#sp-bound').value;
        if (bv === 'fixed') spec.boundary = { type: 'fixed', length: parseInt($('#sp-fixed').value, 10) || 1000 };
        else if (bv === 'single') spec.boundary = { type: 'single' };
        else { const [t, k] = bv.split(':'); spec.boundary = t === 'flags' ? { type: 'flags', keys: k.split(',') } : { type: t, key: k }; }
        spec.extras = $$('[data-extra]').filter((c) => c.checked).map((c) => c.dataset.extra);
      } else if (kind === 'csv') { spec.roles = {}; $$('[data-col]').forEach((s) => { spec.roles[insp.columns[+s.dataset.col]] = s.value; }); }
      spec.max_rows = $('#sp-max') ? parseInt($('#sp-max').value, 10) : 0; spec.seed = 7;
      const options = { domain }; const gd = parseDims($('#sp-goal').value), md = parseDims($('#sp-map').value); if (gd) options.goal_dims = gd; if (md && md.length === 2) options.map_dims = md;
      const obsType = $('#sp-obstype').value;
      if (serverSource) { const deep = !!($('#sp-deep') && $('#sp-deep').checked); runServer(serverSource, spec, options, deep, obsType); }
      else runLocal(spec, options, obsType);
    };
  }
  async function runLocal(spec, options, obsType) {
    Prog.open('体检 ' + S.file.name); S.lastRun = { spec, options };
    try {
      await S.core.call('load', { spec }, (f, s, m) => Prog.set(f * 0.2, 'read', m));
      const rep = await S.core.call('analyze', { options }, (f, s, m) => Prog.set(0.2 + 0.8 * f, s, m));
      if (obsType === 'pixel') rep.dataset.obs_type = 'pixel'; setReport(rep, { kind: 'local' }); location.hash = '#report';
    } catch (e) { toast('体检失败：' + e.message, 8000); } finally { Prog.close(); }
  }
  async function runServer(source, spec, options, deep, obsType) {
    Prog.open('服务器体检'); S.lastRun = { spec, options };
    try { const rep = await S.server.runJob({ source, spec, options, deep }, (f, s, m) => Prog.set(f, s, m)); if (obsType === 'pixel') rep.dataset.obs_type = 'pixel'; setReport(rep, { kind: 'server', jobId: rep._job }); location.hash = '#report'; }
    catch (e) { toast('体检失败：' + e.message, 8000); } finally { Prog.close(); }
  }
  async function serverSource(source) {
    Prog.open('读取服务器数据'); try { const insp = await S.server.j('POST', 'inspect', { source }); renderInspector(insp, source); } catch (e) { toast(e.message, 7000); } finally { Prog.close(); }
  }

  // ------------------------------------------------------------------ calibration
  const EXPECT = { 'arm-teleop': '绝对位置动作、执行延迟、重复与冻结（不应判动作错位）', 'arm-teleop-home': '回到静止位姿，但不应判行为单一', 'maze-navigate': '基线：完整、低拼接、目的性强', 'maze-stitch': '拼接必要度高', 'maze-explore': '目的性低', 'maze-narrow': '行为单一、单向', 'maze-teleport': '随机跳转与陷阱区（困在死角里的随机运动也会拉低目的性）', 'maze-faulty': '完整性低、动作错位', 'puzzle-play': '强非马尔可夫', 'puzzle-noisy': '马尔可夫性接近 0' };
  async function runCalibration() {
    const btn = $('#calib-run'); btn.disabled = true; Prog.open('校准 8 份示例数据'); const ids = DEMOS.map((d) => d[0]);
    try {
      const rows = await S.core.call('calibrate', { ids }, (f, s, m) => { Prog.set(f, 'report', '正在体检：' + ((DEMOS.find((d) => d[0] === m) || [0, m])[1])); });
      const hi = (cond) => (cond ? ' style="font-weight:700;color:var(--ink);background:var(--accent-soft)"' : '');
      $('#calib-out').innerHTML = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>示例</th><th>预期</th><th>等级</th><th class="n">拼接必要度</th><th class="n">目的性</th><th class="n">分支</th><th class="n">终点多样性</th><th class="n">马尔可夫增益</th><th class="n">随机源</th><th class="n">陷阱区</th><th class="n">尖刺 / 跳变</th><th class="n">动作滞后</th></tr></thead><tbody>'
        + rows.map((x) => '<tr><td>' + esc((DEMOS.find((d) => d[0] === x.id) || [0, x.id])[1]) + '</td><td class="muted">' + esc(EXPECT[x.id]) + '</td><td class="g-' + x.grade + '" style="font-weight:700">' + x.grade + ' ' + Math.round(x.overall) + '</td><td class="n"' + hi(x.necessity >= 0.5) + '>' + fx(x.necessity) + '</td><td class="n"' + hi(x.domain === 'navigation' && isNum(x.directed) && x.directed < 0.35) + '>' + fx(x.directed) + '</td><td class="n"' + hi(x.branching < 1.4) + '>' + fx(x.branching, 1) + '</td><td class="n"' + hi(x.end_div < 0.25) + '>' + fx(x.end_div) + '</td><td class="n"' + hi(isNum(x.markov) && x.markov >= 0.42) + '>' + fx(x.markov) + '</td><td class="n"' + hi(x.stoch > 0) + '>' + x.stoch + '</td><td class="n"' + hi(x.traps > 0) + '>' + x.traps + '</td><td class="n"' + hi(x.spikes + x.breaks > 0) + '>' + x.spikes + ' / ' + x.breaks + '</td><td class="n"' + hi(x.lag === 0) + '>' + (x.lag === null ? '—' : x.lag === 0 ? '错位' : x.lag === 1 ? '正常' : x.lag - 1 + ' 步') + '</td></tr>').join('') + '</tbody></table></div><p class="note">高亮表示该项被判为“异常”。理想情况下，每份数据只在“预期”所说的那几项上高亮。目的性只对导航类数据判异常：操作类的 play 数据本来就是随机交互。数据按 0.6 倍规模生成，与“新建体检”里的示例数值略有差别。</p>';
      $('#calib-note').textContent = '完成，' + rows.reduce((s, x) => s + (x.secs || 0), 0).toFixed(1) + ' 秒';
    } catch (e) { toast('校准失败：' + e.message, 6000); } finally { Prog.close(); btn.disabled = false; }
  }

  function renderDeployStatus() {
    const box = $('#deploy-status'); if (!S.server) { box.hidden = true; return; } const h = S.server.health;
    box.hidden = false; box.textContent = '已连接服务器：ReachScope ' + (h.version || '') + '，' + (h.gpus && h.gpus.length ? h.gpus.length + ' 张 GPU（' + h.gpus.map((g) => g.name).filter((v, i, a) => a.indexOf(v) === i).join('、') + '）' : '无 GPU，仅 CPU 体检') + '，' + (h.workers || 1) + ' 个并行任务槽。';
  }

  // ------------------------------------------------------------------ init
  async function init() {
    S.core = makeLocalCore();
    window.RSUI = { S, Prog, toast, saveFile, METHODS, OGB, setReport, renderReport, runDemo };
    renderDemos();
    window.addEventListener('hashchange', route); route();
    $('#ep-close').onclick = () => $('#ep-dialog').close();
    $('#ep-dialog').addEventListener('click', (e) => { if (e.target === $('#ep-dialog')) $('#ep-dialog').close(); });
    const fileIn = $('#file'); fileIn.onchange = () => { handleFile(fileIn.files[0]); fileIn.value = ''; };
    const drop = $('#drop');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => { const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) handleFile(f); });
    if ($('#hero-demo')) $('#hero-demo').onclick = () => runDemo('arm-teleop');
    $('#calib-run').onclick = runCalibration;
    if ($('#hero-map')) (async () => {
      const cap = $('#hero-cap');
      try {
        const rep = await S.core.call('hero', {});
        S.hero = new MapView($('#hero-map'), rep, { hero: true, maxH: 520, minH: 280, layers: { marks: false }, onChange: (mv) => {
          if (mv.start < 0) { cap.textContent = '点地图上任意位置，看从那里出发能到达哪些状态。'; return; }
          if (mv.goal < 0) { cap.textContent = '从这里出发，数据能把智能体带到 ' + pct(mv.reachShare()) + ' 的状态，颜色越深越近。再点一个位置作为目标。'; return; }
          const hh = mv.hops[mv.goal]; if (hh < 0) { cap.textContent = '数据里没有通往这个目标的路径。'; return; }
          const seg = mv.segments(mv.start, mv.goal); cap.textContent = '到这个目标最少 ' + hh + ' 跳（约 ' + Math.round(hh * rep.graph.tau) + ' 步），要把 ' + seg + ' 段不同的轨迹拼起来。这份短轨迹数据里，' + pct(rep.graph.stitch.necessity) + ' 的目标都需要拼接。';
        } });
        S.hero.autoStart();
      } catch (e) { cap.textContent = '示例地图没有生成：' + e.message; }
    })();
    const health = await detectServer();
    if (health) {
      S.server = makeServer(health); if (window.GW && window.GW.onServer) window.GW.onServer(health); const m = $('#mode'); m.classList.add('server'); m.querySelector('span').textContent = '服务器模式' + (health.gpus && health.gpus.length ? '，' + health.gpus.length + ' 张 GPU' : '');
      $('#server-sources').hidden = false; const fm = health.formats || []; $('#drop-formats').textContent = '服务器支持：.npz、.zip、.csv、.json' + (fm.includes('hdf5') ? '、HDF5（D4RL / Minari）' : '') + (fm.includes('lerobot') ? '、LeRobot 数据集（目录打包的 .zip）' : '') + '；也可以拖入命令行生成的报告 JSON'; if (!fm.includes('huggingface')) { $('#hf-repo').placeholder = '服务器未安装 huggingface_hub，暂不能直接拉取'; $('#hf-go').disabled = true; }
      if (health.allow_paths) $('#path-row').hidden = false;
      $('#hf-go').onclick = () => { const v = $('#hf-repo').value.trim(); if (v) serverSource({ type: 'hf', repo_id: v }); };
      $('#path-go').onclick = () => { const v = $('#srv-path').value.trim(); if (v) serverSource({ type: 'path', path: v }); };
      renderDeployStatus();
    } else linkServers();
  }
  // A static copy (GitHub Pages) hands visitors over to the lab's GoalWeaver server (web_src/config.json):
  // a reachable server is opened automatically; an http server seen from an https page gets a switch link,
  // because the browser will not let an https page talk to an http server. Add ?local to stay in browser mode.
  async function linkServers() {
    if (CAP.inClaude || new URLSearchParams(location.search).has('local')) return;
    const list = ((window.GW_CONFIG || {}).servers || []).map((s) => (typeof s === 'string' ? { url: s } : s)).filter((s) => s && /^https?:\/\//.test(s.url || ''));
    const base = (u) => u.replace(/\/?$/, '/');
    let manual = null;
    for (const s of list) {
      const u = base(s.url);
      if (u.indexOf(location.origin + '/') === 0) continue;
      if (location.protocol === 'https:' && u.indexOf('http:') === 0) { manual = manual || s; continue; }
      try {
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 2500);
        await fetch(u + 'api/health', { mode: 'no-cors', cache: 'no-store', signal: ctl.signal }); clearTimeout(t);
        location.replace(u + location.hash); return;
      } catch (_) { manual = manual || s; }
    }
    if (!manual) return;
    const a = $('#mode-switch'); a.href = base(manual.url) + location.hash; a.textContent = '切换到服务器模式 →';
    a.title = (manual.label || '织径服务器') + '：' + manual.url + (location.protocol === 'https:' && manual.url.indexOf('http:') === 0 ? '（在能访问这台服务器的网络里点击）' : '');
    a.hidden = false;
    a.addEventListener('click', () => { a.href = base(manual.url) + location.hash; });
    const hint = $('#server-hint');
    if (hint) { hint.innerHTML = '需要 GPU 深度体检、HDF5 / LeRobot / Hugging Face 数据或大文件？<a href="' + base(manual.url) + '#check">切换到服务器模式</a>（' + (manual.label || manual.url) + '）。'; hint.hidden = false; }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
