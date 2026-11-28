/* GoalWeaver platform views: landing 3-D hero, 3-D explorer, offline GCRL arena, benchmark explorer. */
(function () {
  'use strict';
  const U = () => window.RSUI;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const ISO = ['#8FA6FF', '#5FA8FF', '#3FD0E0', '#5BE0A0', '#B9E26A', '#F3D35E', '#FF9F5A'];
  const isoAt = (t) => ISO[Math.max(0, Math.min(6, Math.floor(t * 6.999)))];
  const HUES = ['#7FA2FF', '#45D6E8', '#61E3A3', '#C3E26B', '#F7CD5D', '#FF9F6B', '#F07AC0', '#B58CFF'];
  const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (x) => (Number.isFinite(x) ? Math.round(x * 100) + '%' : '—');

  function bfs(rep, s) { const K = rep.map.nodes.length; const adj = Array.from({ length: K }, () => []); for (const e of rep.map.edges) adj[e[0]].push(e[1]); const h = new Array(K).fill(-1); h[s] = 0; const q = [s]; for (let i = 0; i < q.length; i++) { const u = q[i]; for (const v of adj[u]) if (h[v] < 0) { h[v] = h[u] + 1; q.push(v); } } return h; }
  function pickStart(rep) { const n = rep.map.nodes; const [x0, x1, y0, y1] = rep.map.bounds; const tot = n.reduce((a, x) => a + x[2], 0) || 1; let best = 0, bv = Infinity; n.forEach((x, k) => { if (x[2] / tot < 0.5 / n.length) return; const v = (x[0] - x0) / (x1 - x0) + (x[1] - y0) / (y1 - y0); if (v < bv) { bv = v; best = k; } }); return best; }
  function wallQuads(layout, h) {
    const L = window.RS.LAYOUTS[layout]; if (!L) return []; const H = L.length, W = L[0].length; const free = (r, c) => r >= 0 && r < H && c >= 0 && c < W && L[r][c] !== '#'; const q = [];
    const top = 'rgba(120,150,255,0.10)', side = 'rgba(70,95,190,0.20)', edge = 'rgba(150,175,255,0.32)';
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      if (L[r][c] !== '#') continue; const x0 = c, x1 = c + 1, y0 = H - 1 - r, y1 = H - r;
      q.push({ v: [x0, y0, h, x1, y0, h, x1, y1, h, x0, y1, h], fill: top, stroke: edge, lw: 0.7 });
      if (free(r + 1, c)) q.push({ v: [x0, y0, 0, x1, y0, 0, x1, y0, h, x0, y0, h], fill: side, stroke: edge, lw: 0.5 });
      if (free(r - 1, c)) q.push({ v: [x0, y1, 0, x1, y1, 0, x1, y1, h, x0, y1, h], fill: side, stroke: edge, lw: 0.5 });
      if (free(r, c - 1)) q.push({ v: [x0, y0, 0, x0, y1, 0, x0, y1, h, x0, y0, h], fill: side, stroke: edge, lw: 0.5 });
      if (free(r, c + 1)) q.push({ v: [x1, y0, 0, x1, y1, 0, x1, y1, h, x1, y0, h], fill: side, stroke: edge, lw: 0.5 });
    }
    return q;
  }
  function terrainScene(rep, start, opts) {
    opts = opts || {}; const m = rep.map; const hops = bfs(rep, start); let mh = 1; for (const h of hops) if (h > mh) mh = h;
    const [x0, x1, y0, y1] = m.bounds; const span = Math.max(x1 - x0, y1 - y0); const hz = (opts.height || 0.42) * span / mh;
    const tot = m.nodes.reduce((a, n) => a + n[2], 0) || 1; let mp = 0; for (const n of m.nodes) mp = Math.max(mp, n[2] / tot);
    const pv = [], pc = [], ps = [], stems = {}, uv = [];
    m.nodes.forEach((n, k) => { if (!n[2]) return; const h = hops[k]; const z = h >= 0 ? h * hz : 0; pv.push(n[0], n[1], z); const col = h >= 0 ? isoAt(h / mh) : 'rgba(150,160,190,0.55)'; pc.push(col); ps.push(2.2 + 4.2 * Math.sqrt(n[2] / tot / mp)); if (h >= 0 && opts.stems !== false) { (stems[col] = stems[col] || []).push(n[0], n[1], 0, n[0], n[1], z); } if (h < 0) uv.push(n[0], n[1], 0); });
    const lines = []; for (const [col, v] of Object.entries(stems)) lines.push({ v, color: col, width: 1, alpha: 0.22 });
    if (opts.edges !== false) { const ev = []; for (const e of m.edges) { const a = m.nodes[e[0]], b = m.nodes[e[1]], ha = hops[e[0]], hb = hops[e[1]]; if (ha < 0 || hb < 0 || e[5]) continue; ev.push(a[0], a[1], ha * hz, b[0], b[1], hb * hz); } lines.push({ v: ev, color: 'rgba(140,170,255,0.5)', width: 0.6, alpha: 0.35 }); }
    const comets = []; if (opts.comets !== false) (m.polylines || []).filter((_, i) => i % Math.max(1, Math.floor(m.polylines.length / 18)) === 0).slice(0, 18).forEach(([, pts], i) => { const v = []; for (let j = 0; j < pts.length; j += 2) v.push(pts[j], pts[j + 1], 0.04); comets.push({ v, color: i % 3 ? '#9FE8FF' : '#FFFFFF', speed: 0.05 + (i % 5) * 0.012, t: (i * 0.137) % 1, tail: 10, size: 3.2 }); });
    const quads = m.layout && rep.space.map.type === 'dims' && rep.space.map.dims[0] === 0 && rep.space.map.dims[1] === 1 && opts.walls !== false ? wallQuads(m.layout, 0.55) : [];
    const sn = m.nodes[start]; const labels = opts.label === false ? [] : [{ x: sn[0], y: sn[1], z: 0, text: '起点' }];
    return { scene: { points: [{ v: pv, colors: pc, sizes: ps }], lines, quads, comets, labels }, bounds: [x0, x1, y0, y1, 0, mh * hz], hops, maxHops: mh };
  }

  // ------------------------------------------------------------------ landing page
  let hero = null, heroRep = null;
  async function home() {
    if (hero || !$('#hero3d')) return;
    try {
      heroRep = heroRep || await U().S.core.call('hero', {});
      const isMaze = !!(heroRep.map && heroRep.map.layout); const start = pickStart(heroRep); const t = terrainScene(heroRep, start, { height: isMaze ? 0.42 : 0.7 });
      hero = new window.Scene3D($('#hero3d'), { yaw: -0.85, pitch: isMaze ? 0.78 : 0.66, dist: isMaze ? 3.0 : 2.05, aspect: 0.78, minH: 320, maxH: 600, label: '可达地形：离起点越远越高' });
      hero.fit(t.bounds); hero.set(t.scene);
      $('#hero-note').textContent = '一份机械臂遥操作数据（LeRobot SO-100 风格，' + heroRep.dataset.n_episodes.toLocaleString('zh-CN') + ' 条 episode）在主成分空间里的可达地形：离起点越远，柱子越高、颜色越暖。' + pct(heroRep.graph.stitch.necessity) + ' 的目标需要把多段轨迹拼起来才能到达。拖动旋转。';
    } catch (e) { $('#hero-note').textContent = '三维示意加载失败：' + e.message; }
  }

  // ------------------------------------------------------------------ 3-D explorer
  const SP = { rep: null, src: 'arm-teleop', mode: 'terrain', start: -1, scene: null, walls: true, edges: true };
  const SP_DEMOS = [['arm-teleop', '机械臂遥操作（LeRobot 风格）'], ['arm-teleop-home', '机械臂遥操作·回原位'], ['puzzle-play', '点灯谜题 play'], ['maze-stitch', '迷宫短轨迹（stitch）'], ['maze-navigate', '迷宫导航（navigate）'], ['maze-explore', '迷宫随机探索（explore）'], ['maze-teleport', '传送迷宫（teleport）'], ['puzzle-noisy', '点灯谜题 noisy']];
  const MODE_TEXT = {
    terrain: '<b>可达地形</b>：每根柱子是一片状态区域，高度是从起点出发要走的跳数。地形越“陡”说明目标越远；灰色贴地的点是从起点到不了的区域。点击任意一个亮点，把它设为新的起点。',
    spacetime: '<b>时空立方</b>：水平面是状态（迷宫里的 x、y），竖直方向是时间。一条曲线就是一条 episode，越长的 episode 升得越高。stitch 数据是一地低矮的短线头，navigate 数据是一根根高高的螺旋。',
    pca: '<b>主成分空间</b>：把原始状态投到前三个主成分上。每条曲线是一条 episode，颜色从冷到暖表示时间先后。能看出数据是否成簇、轨迹之间是否交汇（交汇处才可能拼接）。',
  };
  async function space() {
    const sel = $('#sp3-src'); if (!sel.dataset.ready) {
      sel.innerHTML = (U().S.report ? '<option value="current">当前报告：' + esc(U().S.report.dataset.name) + '</option>' : '') + SP_DEMOS.map(([v, t]) => '<option value="' + v + '">' + t + '</option>').join('');
      sel.dataset.ready = '1'; sel.onchange = () => { SP.src = sel.value; loadSpace(); };
      $$('#sp3-mode input').forEach((i) => { i.onchange = () => { SP.mode = i.value; drawSpace(); }; });
      $('#sp3-walls').onchange = (e) => { SP.walls = e.target.checked; drawSpace(); };
      $('#sp3-edges').onchange = (e) => { SP.edges = e.target.checked; drawSpace(); };
      $('#sp3-rot').onchange = (e) => { if (SP.scene) SP.scene.setAuto(e.target.checked); };
      $('#sp3-reset').onclick = () => { if (SP.scene) SP.scene.resetView(); };
    }
    const R = U().S.report;
    if (R && R !== SP.seen) {  // a new health-check report: show it by default
      SP.seen = R; const old = sel.querySelector('option[value="current"]'); if (old) old.remove();
      sel.insertAdjacentHTML('afterbegin', '<option value="current">当前报告：' + esc(R.dataset.name) + '</option>'); SP.src = 'current'; SP.rep = null;
    }
    sel.value = SP.src; if (!SP.rep || (SP.src === 'current' && SP.rep !== R)) await loadSpace();
  }
  async function loadSpace() {
    const box = $('#sp3-info'); box.innerHTML = '<p class="muted">正在准备数据……</p>';
    try { SP.rep = SP.src === 'current' ? U().S.report : await U().S.core.call('quick', { id: SP.src, scale: 0.4 }); SP.start = pickStart(SP.rep); drawSpace(); }
    catch (e) { box.innerHTML = '<p class="muted">加载失败：' + esc(e.message) + '</p>'; }
  }
  function drawSpace() {
    const r = SP.rep; if (!r) return; const host = $('#sp3-canvas');
    if (!SP.scene) SP.scene = new window.Scene3D(host, { aspect: 0.62, minH: 360, maxH: 640, onPick: (i) => { if (SP.mode === 'terrain' && SP.pickMap) { SP.start = SP.pickMap[i]; drawSpace(); } } });
    const sc = SP.scene; sc.o.glow = true; let info = MODE_TEXT[SP.mode];
    if (SP.mode === 'terrain') {
      const t = terrainScene(r, SP.start, { walls: SP.walls, edges: SP.edges, height: 0.5 }); sc.fit(t.bounds); sc.set(t.scene);
      SP.pickMap = []; r.map.nodes.forEach((n, k) => { if (n[2]) SP.pickMap.push(k); });
      let reach = 0, tot = 0; r.map.nodes.forEach((n, k) => { tot += n[2]; if (t.hops[k] >= 0) reach += n[2]; });
      info += '<div class="kvs"><div><span>起点区域</span><b>#' + SP.start + '</b></div><div><span>从这里可达</span><b>' + pct(reach / (tot || 1)) + '</b></div><div><span>最远</span><b>' + t.maxHops + ' 跳 ≈ ' + Math.round(t.maxHops * r.graph.tau) + ' 步</b></div><div><span>全局拼接必要度</span><b>' + pct(r.graph.stitch.necessity) + '</b></div></div>';
    } else if (SP.mode === 'spacetime') {
      const m = r.map; const lens = r.episodes.rows.map((x) => x[2]); const maxL = Math.max(500, Math.min(2000, Math.max(...lens, 1))); const [x0, x1, y0, y1] = m.bounds; const Hh = 0.75 * Math.max(x1 - x0, y1 - y0);
      const lines = [], comets = [];
      m.polylines.forEach(([e, pts], i) => { const n = pts.length / 2; const v = []; for (let j = 0; j < n; j++) v.push(pts[2 * j], pts[2 * j + 1], (j / Math.max(n - 1, 1)) * (lens[e] / maxL) * Hh); const col = HUES[i % HUES.length]; lines.push({ v, strip: true, color: col, width: 1.1, alpha: 0.55 }); if (i % 12 === 0) comets.push({ v, color: '#FFFFFF', speed: 0.08, t: (i * 0.21) % 1, tail: 9, size: 3 }); });
      const quads = SP.walls && m.layout && r.space.map.type === 'dims' ? wallQuads(m.layout, 0.12) : [];
      sc.fit([x0, x1, y0, y1, 0, Hh]); sc.set({ lines, comets, quads, points: [] });
      info += '<p class="small" style="margin-top:10px">竖直刻度固定为 ' + maxL + ' 步满高，不同数据之间可以直接比较高矮。</p><div class="kvs"><div><span>episode 数</span><b>' + r.dataset.n_episodes.toLocaleString('zh-CN') + '</b></div><div><span>中位长度</span><b>' + Math.round(r.dataset.length.median) + ' 步</b></div><div><span>显示</span><b>' + m.polylines.length + ' 条</b></div></div>';
    } else {
      const cl = r.map.cloud || []; if (!cl.length) { info += '<p class="muted">这份报告没有三维主成分数据（旧版报告），请重新体检。</p>'; }
      let b = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity]; for (const [, p] of cl) for (let j = 0; j < p.length; j += 3) { b[0] = Math.min(b[0], p[j]); b[1] = Math.max(b[1], p[j]); b[2] = Math.min(b[2], p[j + 1]); b[3] = Math.max(b[3], p[j + 1]); b[4] = Math.min(b[4], p[j + 2]); b[5] = Math.max(b[5], p[j + 2]); }
      const segs = {}; const pv = [], pc = []; const comets = [];
      cl.forEach(([, p], i) => { const n = p.length / 3; for (let j = 0; j < n - 1; j++) { const col = isoAt(j / Math.max(n - 2, 1)); (segs[col] = segs[col] || []).push(p[3 * j], p[3 * j + 1], p[3 * j + 2], p[3 * j + 3], p[3 * j + 4], p[3 * j + 5]); } pv.push(p[0], p[1], p[2]); pc.push('#FFFFFF'); if (i % 8 === 0) comets.push({ v: p.slice(), color: '#FFFFFF', speed: 0.07, t: (i * 0.3) % 1, tail: 8, size: 2.6 }); });
      const lines = Object.entries(segs).map(([col, v]) => ({ v, color: col, width: 1.1, alpha: 0.6 }));
      if (cl.length) sc.fit(b); sc.set({ lines, points: [{ v: pv, colors: pc, size: 1.6, alpha: 0.7 }], comets });
      const pc3 = r.space.pca.var_ratio || []; info += '<div class="kvs"><div><span>前三主成分解释方差</span><b>' + pct((pc3[0] || 0) + (pc3[1] || 0) + (pc3[2] || 0)) + '</b></div><div><span>状态维度</span><b>' + r.dataset.obs_dim + '</b></div><div><span>显示 episode</span><b>' + cl.length + '</b></div></div>';
    }
    $('#sp3-info').innerHTML = info + '<p class="small muted" style="margin-top:12px">拖动旋转，滚轮缩放，双击复位。白色光点沿轨迹流动，方向即时间方向。</p>';
    $('#sp3-walls').disabled = !(r.map.layout && r.space.map.type === 'dims');
  }

  // ------------------------------------------------------------------ offline GCRL arena
  const MN = { gcbc: 'GCBC', plan: '图规划 + 子目标策略', random: '随机策略' };
  const MC = { gcbc: '#F3B95E', plan: '#5FE3B2', random: '#8E9BB8' };
  const LAB = { res: null, task: 4, method: 'plan', scene: null };
  function lab() { if (!$('#lab-run').dataset.bound) { $('#lab-run').dataset.bound = '1'; $('#lab-run').onclick = runLab; } if (LAB.res) drawLab(); }
  async function runLab() {
    const ds = ($('#lab-form input[name=labds]:checked') || {}).value || 'stitch'; const methods = $$('#lab-form input[name=labm]:checked').map((i) => i.value); const R = +$('#lab-r').value;
    if (!methods.length) { U().toast('至少选一种方法'); return; }
    const P = U().Prog; P.open('离线训练与评测'); $('#lab-run').disabled = true;
    try { LAB.res = await U().S.core.call('lab', { dataset: ds, methods, rollouts: R }, (f, s, m) => P.set(f, s, m)); LAB.method = methods.includes('plan') ? 'plan' : methods[0]; LAB.task = 4; drawLab(); }
    catch (e) { U().toast('运行失败：' + e.message, 6000); } finally { P.close(); $('#lab-run').disabled = false; }
  }
  function insight(res) {
    const R = res.results; const far = (m) => R[m] ? (R[m][3].success + R[m][4].success) / 2 : null; const avg = (m) => R[m] ? R[m].reduce((a, x) => a + x.success, 0) / R[m].length : null; const out = [];
    const d = res.diag;
    if (R.plan && R.gcbc) {
      const gap = far('plan') - far('gcbc');
      if (avg('plan') < 0.1 && avg('gcbc') < 0.1) out.push('两种方法几乎都失败。体检显示这份数据' + (d.branching < 1.5 ? '几乎只有一条路线（平均分支 ' + d.branching.toFixed(1) + '）' : '覆盖不足') + '，评测目标大多不在数据走过的路上：算法换得再好也学不到没见过的行为，这正是 OGBench 强调“覆盖比最优性更重要”的原因。');
      else if (avg('gcbc') < 0.1 && avg('plan') >= 0.3) out.push('GCBC 全面失败，图规划仍有 ' + pct(avg('plan')) + '。数据接近随机游走（目的性 ' + (d.directed || 0).toFixed(2) + '），直接模仿学不到“朝目标走”；先从数据里建出可达图，再让局部策略只负责走到附近的子目标，就能把随机片段拼成有效路线。OGBench 的 explore 数据上，分层的 HIQL 同样明显优于 GCBC。');
      else if (gap >= 0.3) out.push('在最远的两个目标上，图规划比 GCBC 高 ' + Math.round(gap * 100) + ' 个百分点。数据里很少有同时经过起点和远处目标的单条轨迹（拼接必要度 ' + pct(d.necessity) + '），GCBC 只会模仿“走向附近目标”的动作；图规划把多段轨迹在共同经过的区域接起来，相当于做了轨迹拼接。');
      else out.push('两种方法在这份数据上差距不大，说明大多数目标在单条轨迹内就能到达（拼接必要度 ' + pct(d.necessity) + '）。');
    }
    if (R.random) out.push('随机策略的平均成功率是 ' + pct(avg('random')) + '，作为下限参考。');
    return out;
  }
  function drawLab() {
    const res = LAB.res; if (!res) return; const ms = Object.keys(res.results); const box = $('#lab-out'); const d = res.diag;
    let h = '<div class="lab-diag"><div><span>数据</span><b>' + esc(res.dataset) + '</b><em>' + res.n_rows.toLocaleString('zh-CN') + ' 行，' + res.n_episodes.toLocaleString('zh-CN') + ' 条 episode</em></div><div><span>体检等级</span><b>' + d.grade + ' ' + Math.round(d.overall) + '</b></div><div><span>拼接必要度</span><b>' + pct(d.necessity) + '</b></div><div><span>目的性</span><b>' + (d.directed === null ? '—' : d.directed.toFixed(2)) + '</b></div><div><span>平均分支</span><b>' + d.branching.toFixed(1) + '</b></div></div>';
    h += '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>方法</th>' + res.tasks.map((t, i) => '<th class="n"><button class="linkish' + (i === LAB.task ? ' on' : '') + '" data-task="' + i + '" type="button">' + t.name + '（' + t.cells + ' 格）</button></th>').join('') + '<th class="n">平均</th></tr></thead><tbody>'
      + ms.map((m) => '<tr><td><button class="linkish' + (m === LAB.method ? ' on' : '') + '" data-m="' + m + '" type="button"><i class="dot" style="background:' + MC[m] + '"></i>' + MN[m] + '</button></td>' + res.results[m].map((x) => '<td class="n"><span class="cellbar" style="--v:' + x.success + ';--c:' + MC[m] + '">' + pct(x.success) + '</span></td>').join('') + '<td class="n"><b>' + pct(res.results[m].reduce((a, x) => a + x.success, 0) / res.results[m].length) + '</b></td></tr>').join('') + '</tbody></table></div>';
    h += '<div class="lab-insight">' + insight(res).map((t) => '<p>' + esc(t) + '</p>').join('') + '</div>';
    h += '<div class="lab-vis"><div class="stage-panel"><div id="lab3d"></div></div><div class="lab-side"><h4>' + esc(MN[LAB.method]) + '：任务「' + esc(res.tasks[LAB.task].name) + '」</h4><p class="small">绿色方块是起点，金色方块是目标。亮线是成功的回合，暗红线是失败的回合；白色光点重放第一条轨迹。点表头切换任务，点方法名切换方法。</p><p class="small muted">每个任务 ' + res.rollouts + ' 个回合，起点随机抖动 ±0.15 格，最多走 30 × 距离 + 80 步，进入目标 0.3 格内算成功。' + (res.info.plan ? '图规划用了 ' + res.info.plan.clusters + ' 个状态区域和 ' + res.info.plan.pairs.toLocaleString('zh-CN') + ' 组子目标样本。' : '') + (res.info.gcbc ? 'GCBC 用了 ' + res.info.gcbc.toLocaleString('zh-CN') + ' 组后见目标样本。' : '') + '</p></div></div>';
    box.innerHTML = h;
    $$('[data-task]', box).forEach((b) => { b.onclick = () => { LAB.task = +b.dataset.task; drawLab(); }; });
    $$('[data-m]', box).forEach((b) => { b.onclick = () => { LAB.method = b.dataset.m; drawLab(); }; });
    if (LAB.scene) LAB.scene.destroy();
    LAB.scene = new window.Scene3D($('#lab3d'), { yaw: -0.5, pitch: 0.95, dist: 2.7, aspect: 0.7, minH: 300, maxH: 520, autoRotate: false, label: '训练场三维回放' });
    const task = res.tasks[LAB.task]; const tr = res.trails[LAB.method][LAB.task]; const lines = [], comets = [];
    tr.forEach((t, i) => { const v = []; for (let j = 0; j < t.pts.length; j += 2) v.push(t.pts[j], t.pts[j + 1], 0.06 + i * 0.015); lines.push({ v, strip: true, color: t.ok ? MC[LAB.method] : 'rgba(255,110,120,0.7)', width: t.ok ? 2 : 1.4, alpha: t.ok ? 0.9 : 0.55 }); if (i === 0) comets.push({ v, color: '#FFFFFF', speed: 0.18, t: 0, tail: 12, size: 3.6 }); });
    const mk = (x, y, col) => { const s = 0.16; return { v: [x - s, y - s, 0.02, x + s, y - s, 0.02, x + s, y + s, 0.02, x - s, y + s, 0.02], fill: col, stroke: col, lw: 1 }; };
    const quads = wallQuads('medium', 0.5).concat([mk(task.start[0], task.start[1], 'rgba(95,227,178,0.9)'), mk(task.goal[0], task.goal[1], 'rgba(243,211,94,0.95)')]);
    if (LAB.method === 'plan' && res.info.plan) { const pv = []; for (let k = 0; k < res.info.plan.clusters; k++) pv.push(res.info.plan.cx[k], res.info.plan.cy[k], 0.03); lines.push({ v: (() => { const ev = []; res.info.plan.out.forEach((o, a) => o.forEach((b) => ev.push(res.info.plan.cx[a], res.info.plan.cy[a], 0.03, res.info.plan.cx[b], res.info.plan.cy[b], 0.03))); return ev; })(), color: 'rgba(120,150,255,0.6)', width: 0.6, alpha: 0.35 }); LAB.scene.set({ quads, lines, comets, points: [{ v: pv, color: '#7F9BFF', size: 1.8, alpha: 0.8 }], labels: [{ x: task.start[0], y: task.start[1], z: 0.1, text: '起点' }, { x: task.goal[0], y: task.goal[1], z: 0.1, text: '目标' }] }); }
    else LAB.scene.set({ quads, lines, comets, labels: [{ x: task.start[0], y: task.start[1], z: 0.1, text: '起点' }, { x: task.goal[0], y: task.goal[1], z: 0.1, text: '目标' }] });
    LAB.scene.fit([0, 8, 0, 8, 0, 0.5]);
  }

  // ------------------------------------------------------------------ benchmark explorer
  const CATS = [['all', '全部', () => true], ['nav', '导航（状态）', (n) => /^(pointmaze|antmaze|humanoidmaze|antsoccer)/.test(n)], ['navpix', '导航（像素）', (n) => /^visual-(antmaze|humanoidmaze)/.test(n)], ['man', '操作（状态）', (n) => /^(cube|scene|puzzle)/.test(n)], ['manpix', '操作（像素）', (n) => /^visual-(cube|scene|puzzle)/.test(n)], ['stitch', '拼接', (n) => /-stitch-/.test(n)], ['explore', '探索数据', (n) => /-explore-/.test(n)], ['tele', '随机传送', (n) => /teleport/.test(n)], ['draw', '绘制', (n) => /^powderworld/.test(n)]];
  const AXES = [['导航', (n) => /^(antmaze|humanoidmaze|antsoccer)-.*navigate/.test(n)], ['操作', (n) => /^(cube|scene|puzzle)-.*play/.test(n)], ['拼接', (n) => /^(antmaze|humanoidmaze|antsoccer)-.*stitch/.test(n)], ['探索数据', (n) => /^antmaze-.*explore/.test(n)], ['随机', (n) => /^antmaze-teleport/.test(n)], ['像素', (n) => /^visual-/.test(n)]];
  const BC = ['#7FA2FF', '#45D6E8', '#61E3A3', '#C3E26B', '#F7CD5D', '#FF8F6B'];
  let benchCat = 'all';
  function bench() {
    const OGB = U().OGB, M = U().METHODS;
    $('#bench-chips').innerHTML = CATS.map(([k, t]) => '<button class="chip" type="button" data-c="' + k + '" aria-pressed="' + (k === benchCat) + '">' + t + '</button>').join('');
    $$('#bench-chips [data-c]').forEach((b) => { b.onclick = () => { benchCat = b.dataset.c; bench(); }; });
    const f = CATS.find((c) => c[0] === benchCat)[2]; const rows = OGB.filter((r) => f(r.name));
    $('#bench-table').innerHTML = '<thead><tr><th>数据集</th>' + M.map((m) => '<th class="n">' + m + '</th>').join('') + '</tr></thead><tbody>' + rows.map((r) => { const mx = Math.max(...r.v); return '<tr><td>' + r.name + '</td>' + r.v.map((v) => '<td class="n heat" style="--v:' + (v / 100) + '"' + (v === mx && mx > 0 ? ' data-best="1"' : '') + '>' + v + '</td>').join('') + '</tr>'; }).join('') + '</tbody>';
    // radar
    const vals = M.map((_, i) => AXES.map(([, fn]) => { const rs = OGB.filter((r) => fn(r.name)); return rs.length ? rs.reduce((a, r) => a + r.v[i], 0) / rs.length : 0; }));
    const W = 420, Hh = 380, cx = W / 2, cy = Hh / 2 + 6, R = 140; const ang = (k) => -Math.PI / 2 + k * 2 * Math.PI / AXES.length; const mx = 100;
    let s = '<svg viewBox="0 0 ' + W + ' ' + Hh + '" role="img" aria-label="各方法能力雷达图">';
    for (const g of [0.25, 0.5, 0.75, 1]) s += '<polygon points="' + AXES.map((_, k) => (cx + Math.cos(ang(k)) * R * g).toFixed(1) + ',' + (cy + Math.sin(ang(k)) * R * g).toFixed(1)).join(' ') + '" style="fill:none;stroke:var(--line)"/>';
    AXES.forEach(([t], k) => { const x = cx + Math.cos(ang(k)) * (R + 22), y = cy + Math.sin(ang(k)) * (R + 22); s += '<line x1="' + cx + '" y1="' + cy + '" x2="' + (cx + Math.cos(ang(k)) * R) + '" y2="' + (cy + Math.sin(ang(k)) * R) + '" style="stroke:var(--line)"/><text x="' + x.toFixed(1) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="middle" style="font-size:12.5px;fill:var(--ink-2)">' + t + '</text>'; });
    vals.forEach((v, i) => { s += '<polygon class="rd" data-i="' + i + '" points="' + v.map((x, k) => (cx + Math.cos(ang(k)) * R * x / mx).toFixed(1) + ',' + (cy + Math.sin(ang(k)) * R * x / mx).toFixed(1)).join(' ') + '" style="fill:' + BC[i] + ';fill-opacity:.08;stroke:' + BC[i] + ';stroke-width:2"/>'; });
    s += '</svg>';
    $('#bench-radar').innerHTML = s + '<div class="legend2">' + M.map((m, i) => '<button type="button" class="chip" data-hl="' + i + '"><i class="dot" style="background:' + BC[i] + '"></i>' + m + '</button>').join('') + '</div><p class="small muted">每个轴是该类 OGBench 数据集上的平均成功率（%），满刻度 100。点方法名单独高亮。</p>';
    $$('#bench-radar [data-hl]').forEach((b) => { b.onmouseenter = b.onfocus = () => $$('#bench-radar .rd').forEach((p) => { p.style.opacity = p.dataset.i === b.dataset.hl ? 1 : 0.12; }); b.onmouseleave = b.onblur = () => $$('#bench-radar .rd').forEach((p) => { p.style.opacity = 1; }); });
    $('#bench-count').textContent = rows.length + ' 个数据集';
  }

  window.RSViews = { home, space, lab, bench };
})();
