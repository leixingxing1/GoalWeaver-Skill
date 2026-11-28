/* Offline GCRL arena: learn goal-reaching policies from a fixed maze dataset, then evaluate them by rollouts. */
(function (root) {
  'use strict';
  const RS = root.RS;
  const LAB_SETS = { navigate: 'maze-navigate', stitch: 'maze-stitch', explore: 'maze-explore', narrow: 'maze-narrow' };

  class Grid { // spatial hash over (x, y) for fast neighbour search
    constructor(xs, ys, cell) { this.c = cell; this.m = new Map(); for (let i = 0; i < xs.length; i++) { const k = this.key(Math.floor(xs[i] / cell), Math.floor(ys[i] / cell)); let a = this.m.get(k); if (!a) { a = []; this.m.set(k, a); } a.push(i); } }
    key(i, j) { return (i + 500) * 2000 + (j + 500); }
    near(x, y, r) { const out = []; const ci = Math.floor(x / this.c), cj = Math.floor(y / this.c); for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) { const a = this.m.get(this.key(ci + di, cj + dj)); if (a) for (const i of a) out.push(i); } return out; }
  }
  // goal-conditioned k-NN behaviour cloning on hindsight-relabelled pairs (s, g) -> a
  function knnBC(P, k, wg) {
    const grid = new Grid(P.sx, P.sy, 0.25);
    return (x, y, gx, gy) => {
      let cand = grid.near(x, y, 1); if (cand.length < k * 3) cand = grid.near(x, y, 3);
      const bi = [], bd = [];
      for (const i of cand) {
        const d = (P.sx[i] - x) ** 2 + (P.sy[i] - y) ** 2 + wg * ((P.gx[i] - gx) ** 2 + (P.gy[i] - gy) ** 2);
        if (bd.length < k) { bd.push(d); bi.push(i); } else { let w = 0; for (let j = 1; j < k; j++) if (bd[j] > bd[w]) w = j; if (d < bd[w]) { bd[w] = d; bi[w] = i; } }
      }
      let ax = 0, ay = 0, ws = 0; bi.forEach((i, j) => { const w = 1 / (bd[j] + 1e-3); ax += w * P.ax[i]; ay += w * P.ay[i]; ws += w; });
      ax /= ws || 1; ay /= ws || 1; const n = Math.hypot(ax, ay); return n > 1e-6 ? [ax / n, ay / n] : [0, 0];
    };
  }
  function makePairs(d, rng, perRow, kmin, kmax) {
    const N = d.N, sx = [], sy = [], gx = [], gy = [], ax = [], ay = [];
    for (let e = 0; e < d.starts.length; e++) {
      const s0 = d.starts[e], s1 = d.ends[e];
      for (let t = s0; t < s1 - 1; t++) for (let r = 0; r < perRow; r++) {
        const hi = kmax ? Math.min(s1 - 1, t + kmax) : s1 - 1; const lo = Math.min(hi, t + kmin); const u = lo + Math.floor(rng.random() * (hi - lo + 1));
        sx.push(d.obs[t * d.D]); sy.push(d.obs[t * d.D + 1]); gx.push(d.obs[u * d.D]); gy.push(d.obs[u * d.D + 1]); ax.push(d.act[t * d.A]); ay.push(d.act[t * d.A + 1]);
      }
    }
    return { sx: Float32Array.from(sx), sy: Float32Array.from(sy), gx: Float32Array.from(gx), gy: Float32Array.from(gy), ax: Float32Array.from(ax), ay: Float32Array.from(ay), n: sx.length, N };
  }
  function kmeans2(xs, ys, K, rng) {
    const n = xs.length; const cx = new Float64Array(K), cy = new Float64Array(K);
    for (let k = 0; k < K; k++) { const i = rng.randint(n); cx[k] = xs[i]; cy[k] = ys[i]; }
    const lab = new Int32Array(n);
    for (let it = 0; it < 25; it++) {
      const sx = new Float64Array(K), sy = new Float64Array(K), c = new Float64Array(K);
      for (let i = 0; i < n; i++) { let b = 0, bd = Infinity; for (let k = 0; k < K; k++) { const d = (xs[i] - cx[k]) ** 2 + (ys[i] - cy[k]) ** 2; if (d < bd) { bd = d; b = k; } } lab[i] = b; sx[b] += xs[i]; sy[b] += ys[i]; c[b]++; }
      for (let k = 0; k < K; k++) { if (c[k]) { cx[k] = sx[k] / c[k]; cy[k] = sy[k] / c[k]; } else { const i = rng.randint(n); cx[k] = xs[i]; cy[k] = ys[i]; } }
    }
    return { cx, cy, lab };
  }
  function planner(d, rng, low, look) {
    const N = d.N, xs = new Float32Array(N), ys = new Float32Array(N); for (let i = 0; i < N; i++) { xs[i] = d.obs[i * d.D]; ys[i] = d.obs[i * d.D + 1]; }
    const K = 90; const sub = []; for (let i = 0; i < N; i += 3) sub.push(i);
    const km = kmeans2(Float32Array.from(sub, (i) => xs[i]), Float32Array.from(sub, (i) => ys[i]), K, rng);
    const near = (x, y) => { let b = 0, bd = Infinity; for (let k = 0; k < K; k++) { const dd = (x - km.cx[k]) ** 2 + (y - km.cy[k]) ** 2; if (dd < bd) { bd = dd; b = k; } } return b; };
    const lab = new Int32Array(N); for (let i = 0; i < N; i++) lab[i] = near(xs[i], ys[i]);
    const out = Array.from({ length: K }, () => new Set()), inn = Array.from({ length: K }, () => new Set());
    for (let e = 0; e < d.starts.length; e++) for (let t = d.starts[e]; t < d.ends[e] - 1; t++) { const a = lab[t], b = lab[t + 1]; if (a !== b) { out[a].add(b); inn[b].add(a); } }
    const cache = new Map();
    const distTo = (g) => { if (cache.has(g)) return cache.get(g); const dist = new Int32Array(K).fill(-1); dist[g] = 0; const q = [g]; for (let i = 0; i < q.length; i++) { const u = q[i]; for (const v of inn[u]) if (dist[v] < 0) { dist[v] = dist[u] + 1; q.push(v); } } cache.set(g, dist); return dist; };
    const graph = { K, cx: km.cx, cy: km.cy, out: out.map((s) => Array.from(s)) };
    const policy = (x, y, gx, gy) => {
      const c = near(x, y), cg = near(gx, gy); const dg = distTo(cg);
      let sx = gx, sy = gy;
      if (c !== cg && Math.hypot(gx - x, gy - y) > 0.6 && dg[c] > 2) { let cur = c; for (let h = 0; h < (look || 2); h++) { let best = -1; for (const n of out[cur]) if (dg[n] >= 0 && dg[n] < dg[cur] && (best < 0 || dg[n] < dg[best])) best = n; if (best < 0) break; cur = best; } if (cur !== c) { sx = km.cx[cur]; sy = km.cy[cur]; } }
      return low(x, y, sx, sy);
    };
    return { policy, graph };
  }
  function pickTasks(mz, rng) {
    const cells = mz.cells; const pairs = [];
    for (const a of cells) for (const b of cells) { const dd = mz.dist.get(mz.key(b[0], b[1])).get(mz.key(a[0], a[1])); if (dd > 0) pairs.push([a, b, dd]); }
    const maxD = Math.max(...pairs.map((p) => p[2]));
    const targets = [2, Math.round(maxD * 0.35), Math.round(maxD * 0.55), Math.round(maxD * 0.78), maxD]; const names = ['近', '中近', '中', '远', '最远'];
    return targets.map((tg, i) => { let cand = pairs.filter((p) => p[2] === tg); if (!cand.length) cand = pairs.filter((p) => Math.abs(p[2] - tg) <= 1); const p = cand[rng.randint(cand.length)]; return { name: names[i], start: mz.center(p[0]), goal: mz.center(p[1]), cells: p[2] }; });
  }

  RS.runLab = async function (opts, prog) {
    prog = prog || (() => {}); const tick = () => new Promise((r) => setTimeout(r, 0));
    const which = opts.dataset || 'stitch'; const R = opts.rollouts || 10; const methods = opts.methods || ['gcbc', 'plan', 'random'];
    prog(0.02, 'read', '生成离线数据集'); const d = RS.DEMOS[LAB_SETS[which]](0.5); await tick();
    prog(0.08, 'integrity', '体检这份数据'); const rep = await RS.analyze(d, { domain: 'navigation' }, (f) => prog(0.08 + 0.3 * f, 'graph', '体检这份数据'));
    const rng = new RS.Mulberry32(2024); const mz = new RS.Maze(RS.LAYOUTS.medium); const tasks = pickTasks(mz, new RS.Mulberry32(7));
    const pol = {}; const info = {};
    if (methods.includes('gcbc')) { prog(0.42, 'stitch', '训练 GCBC：后见目标重标注 + 近邻行为克隆'); const P = makePairs(d, rng, 2, 1, 0); pol.gcbc = knnBC(P, 6, opts.wg || 0.08); info.gcbc = P.n; await tick(); }
    if (methods.includes('plan')) { prog(0.5, 'stitch', '训练图规划：量化状态、建转移图、训练子目标策略'); const P = makePairs(d, rng, 2, 3, 15); const low = knnBC(P, 6, 1.0); const pl = planner(d, rng, low, opts.look || 2); pol.plan = pl.policy; info.plan = { pairs: P.n, clusters: pl.graph.K, graph: pl.graph }; await tick(); }
    if (methods.includes('random')) { const rr = new RS.Mulberry32(99); pol.random = () => { const a = rr.uniform(0, 2 * Math.PI); return [Math.cos(a), Math.sin(a)]; }; }
    const results = {}; const trails = {}; const order = methods.filter((m) => pol[m]); let done = 0; const total = order.length * tasks.length * R;
    for (const m of order) {
      results[m] = []; trails[m] = [];
      for (const task of tasks) {
        let succ = 0, steps = 0; const tr = []; const maxT = 30 * task.cells + 80; const er = new RS.Mulberry32(31 + task.cells);
        for (let r = 0; r < R; r++) {
          let x = task.start[0] + er.uniform(-0.15, 0.15), y = task.start[1] + er.uniform(-0.15, 0.15); const path = [x, y]; let ok = false, t = 0;
          for (; t < maxT; t++) { if (Math.hypot(task.goal[0] - x, task.goal[1] - y) < 0.3) { ok = true; break; } const [ax, ay] = pol[m](x, y, task.goal[0], task.goal[1]); [x, y] = mz.step(x, y, ax, ay); if (t % 3 === 2) path.push(+x.toFixed(3), +y.toFixed(3)); }
          path.push(+x.toFixed(3), +y.toFixed(3)); if (ok) { succ++; steps += t; } if (r < 4) tr.push({ ok, pts: path });
          done++;
        }
        results[m].push({ success: succ / R, steps: succ ? steps / succ : null }); trails[m].push(tr);
        prog(0.55 + 0.43 * done / total, 'dynamics', '评测 ' + ({ gcbc: 'GCBC', plan: '图规划', random: '随机策略' })[m] + '：任务「' + task.name + '」');
        await tick();
      }
    }
    prog(1, 'done', '完成');
    return { dataset: which, n_rows: d.N, n_episodes: d.starts.length, tasks, results, trails, rollouts: R, info: { gcbc: info.gcbc, plan: info.plan ? { pairs: info.plan.pairs, clusters: info.plan.clusters, cx: Array.from(info.plan.graph.cx, (v) => +v.toFixed(3)), cy: Array.from(info.plan.graph.cy, (v) => +v.toFixed(3)), out: info.plan.graph.out } : null },
      diag: { grade: rep.scores.grade, overall: rep.scores.overall, necessity: rep.graph.stitch.necessity, directed: rep.graph.directedness.median, branching: rep.coverage.branching, end_div: rep.coverage.end_diversity, reach: rep.graph.reach, horizon_p90: rep.graph.horizon_steps.p90 } };
  };
})(typeof self !== 'undefined' ? self : globalThis);
