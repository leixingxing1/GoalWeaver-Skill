/* ReachScope engine (browser port of reachscope/engine.py). Runs in a Web Worker or on the main thread. */
(function (root) {
  'use strict';
  const RS = root.RS || (root.RS = {});
  RS.ENGINE_VERSION = '1.0.0';

  // ---------------------------------------------------------------- rng
  class Mulberry32 {
    constructor(seed) { this.a = seed >>> 0; this.spare = null; }
    random() {
      const a = this.a = (this.a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    normal() {
      if (this.spare !== null) { const v = this.spare; this.spare = null; return v; }
      const u = Math.max(this.random(), 1e-12), v = this.random();
      const r = Math.sqrt(-2 * Math.log(u));
      this.spare = r * Math.sin(2 * Math.PI * v);
      return r * Math.cos(2 * Math.PI * v);
    }
    randint(n) { return Math.min(n - 1, Math.floor(this.random() * n)); }
    uniform(lo, hi) { return lo + (hi - lo) * this.random(); }
    shuffle(arr) { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(this.random() * (i + 1)); const t = arr[i]; arr[i] = arr[j]; arr[j] = t; } return arr; }
    choice(n, k) { // k distinct ints from [0, n)
      if (k >= n) { const a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = i; return a; }
      if (k > n / 3) { const a = new Int32Array(n); for (let i = 0; i < n; i++) a[i] = i; for (let i = 0; i < k; i++) { const j = i + Math.floor(this.random() * (n - i)); const t = a[i]; a[i] = a[j]; a[j] = t; } return a.slice(0, k); }
      const s = new Set(); while (s.size < k) s.add(Math.floor(this.random() * n)); return Int32Array.from(s);
    }
  }
  RS.Mulberry32 = Mulberry32;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  RS.clamp = clamp;

  // ---------------------------------------------------------------- demo datasets (same generators as demos.py)
  const MEDIUM = ['########', '#OO##OO#', '#OO#OOO#', '##OOO###', '#OO#OOO#', '#O#OO#O#', '#OOO#OO#', '########'];
  const TELEPORT = ['##########', '#OOOO#OOO#', '#O##B#O#O#', '#W#OOOO#O#', '#OOO##OBW#', '###O#OO#O#', '#P#OOO#OO#', '##########'];
  class Maze {
    constructor(layout) {
      this.layout = layout; this.H = layout.length; this.W = layout[0].length;
      this.free = layout.map(r => [...r].map(ch => ch !== '#'));
      this.cells = [];
      for (let r = 0; r < this.H; r++) for (let c = 0; c < this.W; c++) if (this.free[r][c]) this.cells.push([r, c]);
      const key = (r, c) => r * 100 + c; this.key = key;
      this.black = new Set(this.cells.filter(([r, c]) => layout[r][c] === 'B').map(([r, c]) => key(r, c)));
      this.white = this.cells.filter(([r, c]) => 'WP'.includes(layout[r][c]));
      this.pocket = new Set(this.cells.filter(([r, c]) => layout[r][c] === 'P').map(([r, c]) => key(r, c)));
      this.next = new Map(); this.dist = new Map();
      for (const g of this.cells) { const [nx, d] = this.bfs(g); this.next.set(key(g[0], g[1]), nx); this.dist.set(key(g[0], g[1]), d); }
    }
    center([r, c]) { return [c + 0.5, (this.H - 1 - r) + 0.5]; }
    cellOf(x, y) { return [this.H - 1 - Math.floor(y), Math.floor(x)]; }
    isFree(x, y, m = 0.15) {
      for (const dx of [-m, m]) for (const dy of [-m, m]) {
        const [r, c] = this.cellOf(x + dx, y + dy);
        if (r < 0 || r >= this.H || c < 0 || c >= this.W || !this.free[r][c]) return false;
      }
      return true;
    }
    bfs(goal) {
      const k = this.key; const dist = new Map([[k(goal[0], goal[1]), 0]]); const nxt = new Map([[k(goal[0], goal[1]), goal]]);
      const q = [goal]; let qi = 0;
      while (qi < q.length) {
        const [r, c] = q[qi++];
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const n = [r + dr, c + dc];
          if (n[0] >= 0 && n[0] < this.H && n[1] >= 0 && n[1] < this.W && this.free[n[0]][n[1]] && !dist.has(k(n[0], n[1]))) {
            dist.set(k(n[0], n[1]), dist.get(k(r, c)) + 1); nxt.set(k(n[0], n[1]), [r, c]); q.push(n);
          }
        }
      }
      return [nxt, dist];
    }
    step(x, y, ax, ay, speed = 0.1) {
      const nx = x + speed * ax; if (this.isFree(nx, y)) x = nx;
      const ny = y + speed * ay; if (this.isFree(x, ny)) y = ny;
      return [x, y];
    }
  }
  function expertAction(mz, x, y, goal, sigma, rng) {
    const cell = mz.cellOf(x, y);
    const nxt = mz.next.get(mz.key(goal[0], goal[1])).get(mz.key(cell[0], cell[1]));
    let t;
    if (nxt === undefined || (cell[0] === goal[0] && cell[1] === goal[1])) t = mz.center(goal); else t = mz.center(nxt);
    let dx = t[0] - x, dy = t[1] - y; const n = Math.hypot(dx, dy);
    if (n > 1e-9) { dx /= n; dy /= n; }
    return [clamp(dx + sigma * rng.normal(), -1, 1), clamp(dy + sigma * rng.normal(), -1, 1)];
  }
  function finish(obsRows, actRows, ends, name, meta) {
    const N = obsRows.length, D = obsRows[0].length, A = actRows[0].length;
    const obs = new Float32Array(N * D), act = new Float32Array(N * A);
    for (let i = 0; i < N; i++) { obs.set(obsRows[i], i * D); act.set(actRows[i], i * A); }
    const E = ends.length, starts = new Int32Array(E), endsA = new Int32Array(E);
    for (let e = 0; e < E; e++) { endsA[e] = ends[e]; starts[e] = e ? ends[e - 1] : 0; }
    return { name, obs, act, N, D, A, starts, ends: endsA, meta: Object.assign({ format: 'demo' }, meta) };
  }
  function mazeDataset(kind, seed, target) {
    const rng = new Mulberry32(seed); const mz = new Maze(kind === 'teleport' ? TELEPORT : MEDIUM);
    const obs = [], act = [], ends = [];
    const cells = mz.cells.filter(([r, c]) => !mz.pocket.has(mz.key(r, c)));
    const rollout = (sx, sy, length, policy) => {
      let x = sx, y = sy, vx = 0, vy = 0;
      for (let t = 0; t < length; t++) {
        const [ax, ay, stop] = policy(t, x, y);
        obs.push([x, y, vx, vy]); act.push([ax, ay]);
        if (stop) break;
        const px = x, py = y; [x, y] = mz.step(x, y, ax, ay);
        if (kind === 'teleport') { const [r, c] = mz.cellOf(x, y); if (mz.black.has(mz.key(r, c))) { const w = mz.center(mz.white[rng.randint(mz.white.length)]); x = w[0] + rng.uniform(-0.2, 0.2); y = w[1] + rng.uniform(-0.2, 0.2); } }
        vx = clamp((x - px) / 0.1, -3, 3); vy = clamp((y - py) / 0.1, -3, 3);
      }
      ends.push(obs.length);
    };
    if (kind === 'navigate' || kind === 'teleport') {
      while (obs.length < target) {
        const s = cells[rng.randint(cells.length)]; const [cx, cy] = mz.center(s); const st = { goal: cells[rng.randint(cells.length)] };
        rollout(cx + rng.uniform(-0.3, 0.3), cy + rng.uniform(-0.3, 0.3), 500, (t, x, y) => {
          const [r, c] = mz.cellOf(x, y);
          if (mz.pocket.has(mz.key(r, c))) return [rng.uniform(-1, 1), rng.uniform(-1, 1), false];
          const [gx, gy] = mz.center(st.goal);
          if (Math.hypot(gx - x, gy - y) < 0.25) st.goal = cells[rng.randint(cells.length)];
          const [ax, ay] = expertAction(mz, x, y, st.goal, 0.3, rng); return [ax, ay, false];
        });
      }
    } else if (kind === 'stitch') {
      while (obs.length < target) {
        const s = cells[rng.randint(cells.length)];
        const near = []; for (const [kk, d] of mz.dist.get(mz.key(s[0], s[1]))) if (d >= 1 && d <= 3) near.push([Math.floor(kk / 100), kk % 100]);
        const goal = near[rng.randint(near.length)]; const [cx, cy] = mz.center(s); const [gx, gy] = mz.center(goal);
        rollout(cx + rng.uniform(-0.3, 0.3), cy + rng.uniform(-0.3, 0.3), 60, (t, x, y) => {
          if (Math.hypot(gx - x, gy - y) < 0.2) return [0, 0, true];
          const [ax, ay] = expertAction(mz, x, y, goal, 0.3, rng); return [ax, ay, false];
        });
      }
    } else if (kind === 'explore') {
      while (obs.length < target) {
        const s = cells[rng.randint(cells.length)]; const [cx, cy] = mz.center(s); const st = { dx: 0, dy: 0 };
        rollout(cx + rng.uniform(-0.3, 0.3), cy + rng.uniform(-0.3, 0.3), 800, (t) => {
          if (t % 10 === 0) { const a = rng.uniform(0, 2 * Math.PI); st.dx = Math.cos(a); st.dy = Math.sin(a); }
          return [clamp(st.dx + rng.normal(), -1, 1), clamp(st.dy + rng.normal(), -1, 1), false];
        });
      }
    } else if (kind === 'narrow') {
      const byKey = (f) => cells.slice().sort(f)[0];
      const start = byKey((a, b) => (-a[0] - -b[0]) || (a[1] - b[1]));
      const goal = byKey((a, b) => (a[0] - b[0]) || (-a[1] - -b[1]));
      const [gx, gy] = mz.center(goal);
      while (obs.length < target) {
        const [cx, cy] = mz.center(start);
        rollout(cx + rng.uniform(-0.05, 0.05), cy + rng.uniform(-0.05, 0.05), 400, (t, x, y) => {
          if (Math.hypot(gx - x, gy - y) < 0.2) return [0, 0, true];
          const [ax, ay] = expertAction(mz, x, y, goal, 0, rng); return [ax, ay, false];
        });
      }
    }
    return finish(obs, act, ends, 'maze-' + kind, { layout: kind === 'teleport' ? 'teleport' : 'medium', state_dims: ['x', 'y', 'vx', 'vy'], map_dims: [0, 1], goal_dims: [0, 1], domain: 'navigation' });
  }
  function faultyDataset(seed = 7, nEps = 120, epLen = 400) {
    const rng = new Mulberry32(seed); const mz = new Maze(MEDIUM); const cells = mz.cells.slice();
    const homes = [cells[3], cells[12], cells[20]]; const episodes = [];
    for (let e = 0; e < nEps; e++) {
      const home = homes[rng.randint(3)]; const [cx, cy] = mz.center(home);
      let x = cx + rng.uniform(-0.1, 0.1), y = cy + rng.uniform(-0.1, 0.1); let goal = cells[rng.randint(cells.length)]; let vx = 0, vy = 0;
      const o = [], a = [];
      const head = rng.random() < 0.5 ? Math.floor(rng.uniform(20, 60)) : 0;
      const tail = rng.random() < 0.4 ? Math.floor(rng.uniform(20, 60)) : 0;
      for (let t = 0; t < head; t++) { o.push([x, y, 0, 0, 0]); a.push([0, 0]); }
      for (let t = 0; t < epLen - head - tail; t++) {
        const [gx, gy] = mz.center(goal); if (Math.hypot(gx - x, gy - y) < 0.25) goal = cells[rng.randint(cells.length)];
        const [ax, ay] = expertAction(mz, x, y, goal, 0.3, rng);
        o.push([x, y, vx, vy, 0]); a.push([ax, ay]);
        const px = x, py = y; [x, y] = mz.step(x, y, ax, ay); vx = (x - px) / 0.1; vy = (y - py) / 0.1;
      }
      for (let t = 0; t < tail; t++) { o.push([x, y, 0, 0, 0]); a.push([0, 0]); }
      episodes.push([o, a]);
    }
    for (const e of [5, 17, 33]) { if (e >= episodes.length) continue; const o = episodes[e][0]; const s0 = 150; for (let t = s0; t < s0 + 80; t++) o[t] = o[s0].slice(); }
    for (let i = 0; i < episodes.length; i++) { const a = episodes[i][1]; const lag = [a[0].slice()]; for (let t = 0; t < a.length - 1; t++) lag.push(a[t].slice()); episodes[i][1] = lag; }
    for (const src of [2, 9, 14, 40, 41, 77]) { if (src >= nEps) continue; const [o, a] = episodes[src]; episodes.push([o.map(r => r.slice()), a.map(r => r.slice())]); }
    const obs = [], act = []; let ends = []; const lens = [];
    for (const [o, a] of episodes) { for (let t = 0; t < o.length; t++) { obs.push(o[t].slice()); act.push(a[t].slice()); } lens.push(o.length); ends.push(obs.length); }
    const starts = [0].concat(ends.slice(0, -1));
    for (const e of [3, 21, 60]) { if (e >= starts.length) continue; const s = starts[e] + 200; for (let t = s; t < s + 5; t++) obs[t][0] = NaN; }
    for (let k = 0; k < 30; k++) { const e = 1 + rng.randint(lens.length - 2); const r = starts[e] + 50 + rng.randint(lens[e] - 100); obs[r][0] += 6.0; }
    const drop = new Set(); for (const e of [10, 25, 38, 52, 66, 80, 94, 108]) if (e < ends.length) drop.add(ends[e - 1]);
    ends = ends.filter(b => !drop.has(b));
    return finish(obs, act, ends, 'maze-faulty', { layout: 'medium', state_dims: ['x', 'y', 'vx', 'vy', 'aux'], map_dims: [0, 1], goal_dims: [0, 1], domain: 'navigation',
      injected: { nan_episodes: 3, spikes: 30, merged_boundaries: 8, duplicates: 6, frozen_segments: 3, dead_dims: 1, action_lag: 1 } });
  }
  function toggle(b, i, j) { for (const [di, dj] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const u = i + di, v = j + dj; if (u >= 0 && u < 3 && v >= 0 && v < 3) b[u * 3 + v] = 1 - b[u * 3 + v]; } }
  function puzzleDataset(style, seed = 3, nEps = 60, epLen = 1000) {
    const rng = new Mulberry32(seed + (style === 'play' ? 0 : 101)); const obs = [], act = [], ends = [];
    for (let e = 0; e < nEps; e++) {
      let x = rng.uniform(0.2, 2.8), y = rng.uniform(0.2, 2.8), z = 0.8;
      const b = []; for (let k = 0; k < 9; k++) b.push(rng.random() < 0.5 ? 1 : 0);
      const sig = rng.uniform(0.1, 0.6); let plan = []; const ou = [0, 0]; let target = null;
      for (let t = 0; t < epLen; t++) {
        let ax, ay, az;
        if (style === 'play') {
          if (!plan.length) {
            const i = rng.randint(3), j = rng.randint(3); const tx = i + 0.5 + rng.uniform(-0.1, 0.1), ty = j + 0.5 + rng.uniform(-0.1, 0.1);
            const dist = Math.hypot(tx - x, ty - y); const n = Math.max(1, Math.ceil(dist / 0.15)); const ux = (tx - x) / n / 0.15, uy = (ty - y) / n / 0.15;
            plan = []; for (let k = 0; k < n; k++) plan.push([ux, uy, 1]); for (let k = 0; k < 4; k++) plan.push([0, 0, -1]); for (let k = 0; k < 4; k++) plan.push([0, 0, 1]);
          }
          const [ux, uy, uz] = plan.shift();
          ou[0] += -0.2 * ou[0] + 0.25 * rng.normal(); ou[1] += -0.2 * ou[1] + 0.25 * rng.normal();
          ax = ux + ou[0]; ay = uy + ou[1]; az = uz;
        } else {
          if (target === null) { const i = rng.randint(3), j = rng.randint(3); target = [i + 0.5, j + 0.5]; }
          const [tx, ty] = target; const d = Math.hypot(tx - x, ty - y);
          ax = clamp((tx - x) / 0.15, -1, 1) + sig * rng.normal(); ay = clamp((ty - y) / 0.15, -1, 1) + sig * rng.normal();
          az = (d < 0.12 ? -1 : 1) + 0.3 * rng.normal();
        }
        ax = clamp(ax, -1, 1); ay = clamp(ay, -1, 1); az = clamp(az, -1, 1);
        obs.push([x, y, z].concat(b)); act.push([ax, ay, az]);
        const nz = Math.min(1, Math.max(0, z + 0.25 * az));
        x = Math.min(3, Math.max(0, x + 0.15 * ax)); y = Math.min(3, Math.max(0, y + 0.15 * ay));
        if (z >= 0.2 && 0.2 > nz) { let i = Math.floor(x), j = Math.floor(y); i = Math.min(2, Math.max(0, i)); j = Math.min(2, Math.max(0, j)); if (Math.hypot(x - (i + 0.5), y - (j + 0.5)) < 0.35) { toggle(b, i, j); target = null; } }
        z = nz;
      }
      ends.push(obs.length);
    }
    return finish(obs, act, ends, 'puzzle-' + style, { state_dims: ['x', 'y', 'z'].concat([0, 1, 2, 3, 4, 5, 6, 7, 8].map(k => 'b' + k)), map_dims: null, goal_dims: null, domain: 'manipulation' });
  }
  // LeRobot SO-100 style leader-follower pick-and-place (mirrors arm_teleop_dataset in demos.py)
  function armIK(x, y, z) {
    const l1 = 0.116, l2 = 0.135, h0 = 0.06, tool = 0.10;
    const pan = Math.atan2(y, x), r = Math.hypot(x, y), zz = z + tool - h0;
    const d = Math.min(l1 + l2 - 1e-3, Math.hypot(r, zz));
    const c2 = clamp((d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2), -1, 1); const elbow = Math.acos(c2);
    const lift = Math.atan2(zz, r) + Math.atan2(l2 * Math.sin(elbow), l1 + l2 * Math.cos(elbow));
    const wrist = -(lift - elbow) - Math.PI / 2; const deg = 180 / Math.PI;
    return [pan * deg, (Math.PI / 2 - lift) * deg, (elbow - Math.PI / 2) * deg, wrist * deg];
  }
  function armTeleopDataset(seed = 11, nEps = 60, returnHome = false) {
    const rng = new Mulberry32(seed); const home = [0, 0, 0, -10, 0, 1];
    const obs = [], act = [], ends = [], epRows = []; const freeze = new Set([13, 37]);
    const rd = (v) => Math.round(v * 1000) / 1000;
    for (let e = 0; e < nEps; e++) {
      const cx = rng.uniform(0.14, 0.26), cy = rng.uniform(-0.12, 0.12);
      const side = rng.random() < 0.5 ? 1 : -1; const bx = rng.uniform(0.03, 0.12), by = side * rng.uniform(0.15, 0.24);
      const roll = rng.uniform(-40, 40), pace = rng.uniform(0.8, 1.35);
      const pose = (x, y, z, g) => { const j = armIK(x, y, z); return [j[0], j[1], j[2], j[3], roll, g]; };
      const hover = pose(cx, cy, 0.09, 1), grasp = pose(cx, cy, 0.015, 1), lift = pose(cx, cy, 0.12, 0), closed = pose(cx, cy, 0.015, 0);
      const overBin = pose(bx, by, 0.14, 0), drop = pose(bx, by, 0.07, 0), opened = pose(bx, by, 0.07, 1);
      const I = Math.trunc;
      const plan = [[home, I(rng.uniform(10, 45))], [hover, I(55 * pace)], [grasp, I(24 * pace)], [closed, I(rng.uniform(10, 18))], [lift, I(24 * pace)]];
      if (rng.random() < 0.18) plan.push([grasp, I(22 * pace)], [closed, I(rng.uniform(10, 18))], [lift, I(24 * pace)]);
      const rest = pose(bx, by, 0.15, 1);
      plan.push([overBin, I(60 * pace)], [drop, I(18 * pace)], [opened, I(rng.uniform(8, 14))], [rest, I(18 * pace)]);
      if (returnHome) plan.push([home, I(55 * pace)]);
      plan.push([returnHome ? home : rest, I(rng.uniform(6, 40))]);
      const q = home.slice(), lead = home.slice(), ou = [0, 0, 0, 0, 0]; const ro = [], ra = []; const last = plan.length - 1;
      plan.forEach(([target, n0], pi) => {
        const n = Math.max(1, n0); const a0 = lead.slice(); const still = pi === 0 || pi === last;
        for (let k = 0; k < n; k++) {
          const s = (k + 1) / n; const mj = s * s * s * (10 - 15 * s + 6 * s * s);
          for (let j = 0; j < 6; j++) lead[j] = a0[j] + (target[j] - a0[j]) * mj;
          const cmd = lead.slice();
          for (let j = 0; j < 5; j++) { ou[j] += -0.08 * ou[j] + (still ? 0 : 0.35) * rng.normal(); if (still) ou[j] *= 0.5; cmd[j] += ou[j]; }
          cmd[5] = clamp(cmd[5], 0, 1);
          ro.push(q.map(rd)); ra.push(cmd.map(rd));
          for (let j = 0; j < 5; j++) q[j] += 0.45 * (cmd[j] - q[j]) + (still ? 0.004 : 0.05) * rng.normal();
          const g = q[5] + 0.5 * (cmd[5] - q[5]); q[5] = target[5] < 0.5 ? Math.max(0.32, g) : g;
        }
      });
      if (freeze.has(e)) { const a = Math.trunc(ro.length * 0.45); for (let t = a + 1; t < a + 25; t++) ro[t] = ro[a].slice(); }
      epRows.push([ro, ra]); for (const r of ro) obs.push(r); for (const r of ra) act.push(r); ends.push(obs.length);
    }
    const [dO, dA] = epRows[Math.min(21, epRows.length - 1)]; for (const r of dO) obs.push(r.slice()); for (const r of dA) act.push(r.slice()); ends.push(obs.length);
    return finish(obs, act, ends, returnHome ? 'arm-teleop-home' : 'arm-teleop', { state_dims: ['shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll', 'gripper'], map_dims: null, goal_dims: null, domain: 'manipulation', fps: 30 });
  }
  const sc = (n, s) => Math.max(1, Math.round(n * (s || 1)));
  RS.DEMOS = {
    'arm-teleop': (s) => armTeleopDataset(11, sc(60, s)),
    'arm-teleop-home': (s) => armTeleopDataset(11, sc(60, s), true),
    'maze-navigate': (s) => mazeDataset('navigate', 1, sc(80000, s)),
    'maze-stitch': (s) => mazeDataset('stitch', 2, sc(80000, s)),
    'maze-explore': (s) => mazeDataset('explore', 3, sc(80000, s)),
    'maze-narrow': (s) => mazeDataset('narrow', 4, sc(40000, s)),
    'maze-teleport': (s) => mazeDataset('teleport', 5, sc(80000, s)),
    'maze-faulty': (s) => faultyDataset(7, sc(120, s)),
    'puzzle-play': (s) => puzzleDataset('play', 3, sc(60, s)),
    'puzzle-noisy': (s) => puzzleDataset('noisy', 3, sc(60, s)),
  };
  RS.LAYOUTS = { medium: MEDIUM, teleport: TELEPORT };
  RS.Maze = Maze;

  // ---------------------------------------------------------------- small numeric helpers
  const r4 = (x, nd = 4) => {
    if (x === null || x === undefined || !Number.isFinite(x)) return null;
    if (x === 0) return 0;
    const mag = Math.floor(Math.log10(Math.abs(x)));
    const p = Math.pow(10, Math.max(0, nd - 1 - mag));
    return Math.round(x * p) / p;
  };
  RS.r4 = r4;
  function median(arr) { if (!arr.length) return 0; const a = Float64Array.from(arr).sort(); const m = a.length >> 1; return a.length % 2 ? a[m] : 0.5 * (a[m - 1] + a[m]); }
  function quantileSorted(a, q) { if (!a.length) return 0; const pos = (a.length - 1) * q; const lo = Math.floor(pos), hi = Math.ceil(pos); return a[lo] + (a[hi] - a[lo]) * (pos - lo); }
  function wquantiles(vals, wts, qs) {
    const n = vals.length; if (!n) return qs.map(() => null);
    const idx = new Int32Array(n); for (let i = 0; i < n; i++) idx[i] = i;
    idx.sort((a, b) => vals[a] - vals[b]);
    const cum = new Float64Array(n); let s = 0; for (let i = 0; i < n; i++) { s += wts[idx[i]]; cum[i] = s; }
    if (s <= 0) return qs.map(() => null);
    return qs.map(q => { const target = q * s; let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < target) lo = m + 1; else hi = m; } return vals[idx[lo]]; });
  }
  function jacobiEigen(Ain, n) { // symmetric eigen decomposition; returns {w, V} (columns) sorted desc
    const A = Float64Array.from(Ain); const V = new Float64Array(n * n); for (let i = 0; i < n; i++) V[i * n + i] = 1;
    for (let sweep = 0; sweep < 60; sweep++) {
      let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i * n + j] * A[i * n + j];
      if (off < 1e-20) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
        const apq = A[p * n + q]; if (Math.abs(apq) < 1e-15) continue;
        const app = A[p * n + p], aqq = A[q * n + q]; const theta = (aqq - app) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1)); const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const akp = A[k * n + p], akq = A[k * n + q]; A[k * n + p] = c * akp - s * akq; A[k * n + q] = s * akp + c * akq; }
        for (let k = 0; k < n; k++) { const apk = A[p * n + k], aqk = A[q * n + k]; A[p * n + k] = c * apk - s * aqk; A[q * n + k] = s * apk + c * aqk; }
        for (let k = 0; k < n; k++) { const vkp = V[k * n + p], vkq = V[k * n + q]; V[k * n + p] = c * vkp - s * vkq; V[k * n + q] = s * vkp + c * vkq; }
      }
    }
    const w = []; for (let i = 0; i < n; i++) w.push([A[i * n + i], i]);
    w.sort((a, b) => b[0] - a[0]);
    const W = new Float64Array(n), Vs = new Float64Array(n * n);
    w.forEach(([val, j], col) => { W[col] = Math.max(0, val); for (let k = 0; k < n; k++) Vs[k * n + col] = V[k * n + j]; });
    return { w: W, V: Vs };
  }
  function solveSPD(M, b, n, m) { // solve M X = b (M n x n, b n x m), Gaussian elimination with partial pivoting; returns X
    const A = Float64Array.from(M), B = Float64Array.from(b);
    for (let i = 0; i < n; i++) A[i * n + i] += 1e-8 * (1 + Math.abs(A[i * n + i]));
    for (let c = 0; c < n; c++) {
      let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[piv * n + c])) piv = r;
      if (piv !== c) { for (let k = 0; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[piv * n + k]; A[piv * n + k] = t; } for (let k = 0; k < m; k++) { const t = B[c * m + k]; B[c * m + k] = B[piv * m + k]; B[piv * m + k] = t; } }
      const d = A[c * n + c] || 1e-12;
      for (let r = c + 1; r < n; r++) { const f = A[r * n + c] / d; if (!f) continue; for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k]; for (let k = 0; k < m; k++) B[r * m + k] -= f * B[c * m + k]; }
    }
    const X = new Float64Array(n * m);
    for (let r = n - 1; r >= 0; r--) for (let k = 0; k < m; k++) { let s = B[r * m + k]; for (let c = r + 1; c < n; c++) s -= A[r * n + c] * X[c * m + k]; X[r * m + k] = s / (A[r * n + r] || 1e-12); }
    return X;
  }
  function lstsqR2(X, Y, n, p, q) { // residual sum of squares of least squares fit
    const XtX = new Float64Array(p * p), XtY = new Float64Array(p * q);
    for (let i = 0; i < n; i++) { const xo = i * p, yo = i * q; for (let a = 0; a < p; a++) { const xa = X[xo + a]; if (!xa) continue; for (let b = a; b < p; b++) XtX[a * p + b] += xa * X[xo + b]; for (let k = 0; k < q; k++) XtY[a * q + k] += xa * Y[yo + k]; } }
    for (let a = 0; a < p; a++) for (let b = 0; b < a; b++) XtX[a * p + b] = XtX[b * p + a];
    const B = solveSPD(XtX, XtY, p, q); let sse = 0;
    for (let i = 0; i < n; i++) for (let k = 0; k < q; k++) { let pred = 0; for (let a = 0; a < p; a++) pred += X[i * p + a] * B[a * q + k]; const r = Y[i * q + k] - pred; sse += r * r; }
    return sse;
  }
  function b64FromBits(bits) { // bits: Uint8Array of 0/1 -> packbits little -> base64
    const nb = Math.ceil(bits.length / 8); const out = new Uint8Array(nb);
    for (let i = 0; i < bits.length; i++) if (bits[i]) out[i >> 3] |= 1 << (i & 7);
    let s = ''; for (let i = 0; i < nb; i += 0x8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
    return (typeof btoa === 'function') ? btoa(s) : Buffer.from(s, 'binary').toString('base64');
  }
  RS.bitsFromB64 = function (b64, n) {
    const s = (typeof atob === 'function') ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
    const out = new Uint8Array(n); for (let i = 0; i < n; i++) out[i] = (s.charCodeAt(i >> 3) >> (i & 7)) & 1; return out;
  };
  const tick = () => new Promise(r => setTimeout(r, 0));

  // ---------------------------------------------------------------- kNN (brute force, excluding same-episode refs)
  function nnExcluding(Q, R, nq, nr, d, qep, rep) {
    const rr = new Float64Array(nr); for (let j = 0; j < nr; j++) { let s = 0; for (let k = 0; k < d; k++) s += R[j * d + k] * R[j * d + k]; rr[j] = s; }
    const out = new Int32Array(nq);
    for (let i = 0; i < nq; i++) {
      let best = Infinity, bj = 0; const qo = i * d; const e = qep[i];
      for (let j = 0; j < nr; j++) {
        if (rep[j] === e) continue;
        let dot = 0; const ro = j * d; for (let k = 0; k < d; k++) dot += Q[qo + k] * R[ro + k];
        const dist = rr[j] - 2 * dot; if (dist < best) { best = dist; bj = j; }
      }
      out[i] = bj;
    }
    return out;
  }

  // ---------------------------------------------------------------- main analysis
  // absolute position-target actions (mirrors _absolute_action_pairs in engine.py)
  function absolutePairs(obs, act, N, D, A, nanRows, asd, maxRows = 200000) {
    const live = []; for (let j = 0; j < A; j++) if (asd[j] > 1e-9) live.push(j);
    if (!live.length || A > D) return [];
    let okN = 0; for (let i = 0; i < N; i++) if (!nanRows[i]) okN++;
    const step = Math.max(1, Math.floor(okN / maxRows)); const rows = []; let c = 0;
    for (let i = 0; i < N; i++) { if (nanRows[i]) continue; if (c % step === 0) rows.push(i); c++; }
    const n = rows.length; const smu = new Float64Array(D), ssd = new Float64Array(D);
    for (const i of rows) for (let k = 0; k < D; k++) smu[k] += obs[i * D + k];
    for (let k = 0; k < D; k++) smu[k] /= n;
    for (const i of rows) for (let k = 0; k < D; k++) { const d = obs[i * D + k] - smu[k]; ssd[k] += d * d; }
    for (let k = 0; k < D; k++) ssd[k] = Math.sqrt(ssd[k] / n);
    const pairs = [], used = new Set();
    for (const j of live) {
      let am = 0; for (const i of rows) am += act[i * A + j]; am /= n;
      let as = 0; for (const i of rows) { const d = act[i * A + j] - am; as += d * d; } as = Math.sqrt(as / n);
      let best = 0, bc = -Infinity;
      for (let k = 0; k < D; k++) {
        let cv = -1;
        if (ssd[k] > 1e-9) { let q = 0; for (const i of rows) q += (act[i * A + j] - am) * (obs[i * D + k] - smu[k]); cv = q / n / (Math.max(as, 1e-12) * ssd[k]); }
        if (cv > bc) { bc = cv; best = k; }
      }
      const slope = bc * as / Math.max(ssd[best], 1e-12);
      if (bc >= 0.95 && slope >= 0.7 && slope <= 1.4 && !used.has(best)) { pairs.push([j, best]); used.add(best); }
    }
    return pairs.length >= Math.max(1, Math.ceil(0.8 * live.length)) ? pairs : [];
  }

  RS.analyze = async function analyze(data, options = {}, progress = () => {}) {
    const T0 = Date.now(); const timing = {}; let t0 = Date.now();
    const seed = options.seed || 0; const rng = new Mulberry32(1234567 + seed);
    const meta = Object.assign({}, data.meta || {});
    const N = data.N, D = data.D, A = data.act ? data.A : 0; const E = data.starts.length;
    const starts = data.starts, ends = data.ends;
    if (N < 20 || E < 1) throw new Error('数据太少：至少需要 20 个时间步');
    const obs = new Float32Array(data.obs); // working copy (NaN repaired)
    const act = data.act ? new Float32Array(data.act) : null;
    const lens = new Int32Array(E); for (let e = 0; e < E; e++) lens[e] = ends[e] - starts[e];
    const epId = new Int32Array(N); for (let e = 0; e < E; e++) epId.fill(e, starts[e], ends[e]);
    const isLast = new Uint8Array(N), isFirst = new Uint8Array(N);
    for (let e = 0; e < E; e++) { isLast[ends[e] - 1] = 1; isFirst[starts[e]] = 1; }
    const valid = new Uint8Array(N); for (let i = 0; i < N; i++) valid[i] = isLast[i] ? 0 : 1;
    progress(0.04, 'integrity', '检查数值完整性'); await tick();

    // integrity: non-finite values
    const nanRows = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const o = i * D; for (let k = 0; k < D; k++) if (!Number.isFinite(obs[o + k])) { nanRows[i] = 1; break; } if (!nanRows[i] && act) { const a = i * A; for (let k = 0; k < A; k++) if (!Number.isFinite(act[a + k])) { nanRows[i] = 1; break; } } }
    let nNan = 0; for (let i = 0; i < N; i++) nNan += nanRows[i];
    const mean = new Float64Array(D), std = new Float64Array(D), mn = new Float64Array(D).fill(Infinity), mx = new Float64Array(D).fill(-Infinity);
    { let cnt = 0; for (let i = 0; i < N; i++) { if (nanRows[i]) continue; cnt++; const o = i * D; for (let k = 0; k < D; k++) { const v = obs[o + k]; mean[k] += v; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; } }
      for (let k = 0; k < D; k++) mean[k] /= Math.max(cnt, 1);
      for (let i = 0; i < N; i++) { if (nanRows[i]) continue; const o = i * D; for (let k = 0; k < D; k++) { const d = obs[o + k] - mean[k]; std[k] += d * d; } }
      for (let k = 0; k < D; k++) std[k] = Math.sqrt(std[k] / Math.max(cnt, 1)); }
    if (nNan) { for (let i = 0; i < N; i++) { const o = i * D; for (let k = 0; k < D; k++) if (!Number.isFinite(obs[o + k])) obs[o + k] = mean[k]; if (act) { const a = i * A; for (let k = 0; k < A; k++) if (!Number.isFinite(act[a + k])) act[a + k] = 0; } } }
    const dead = new Uint8Array(D); const live = [];
    for (let k = 0; k < D; k++) { const rngk = mx[k] - mn[k]; dead[k] = (!(rngk > 1e-9 * Math.max(1, Math.abs(mean[k]))) || std[k] < 1e-9) ? 1 : 0; if (!dead[k]) live.push(k); }
    if (!live.length) throw new Error('所有观测维度都是常数，无法分析');
    const Dl = live.length; const Z = new Float32Array(N * Dl);
    for (let i = 0; i < N; i++) { const o = i * D, z = i * Dl; for (let j = 0; j < Dl; j++) { const k = live[j]; Z[z + j] = (obs[o + k] - mean[k]) / Math.max(std[k], 1e-6); } }

    // PCA
    const nsub = Math.min(N, 20000); const sub = rng.choice(N, nsub);
    const C = new Float64Array(Dl * Dl); const smu = new Float64Array(Dl);
    for (let s = 0; s < nsub; s++) { const z = sub[s] * Dl; for (let a = 0; a < Dl; a++) smu[a] += Z[z + a]; }
    for (let a = 0; a < Dl; a++) smu[a] /= nsub;
    for (let s = 0; s < nsub; s++) { const z = sub[s] * Dl; for (let a = 0; a < Dl; a++) { const xa = Z[z + a] - smu[a]; for (let b = a; b < Dl; b++) C[a * Dl + b] += xa * (Z[z + b] - smu[b]); } }
    for (let a = 0; a < Dl; a++) for (let b = a; b < Dl; b++) { C[a * Dl + b] /= Math.max(1, nsub - 1); C[b * Dl + a] = C[a * Dl + b]; }
    const eig = jacobiEigen(C, Dl); let wsum = 0; for (let i = 0; i < Dl; i++) wsum += eig.w[i];
    let cum = 0, kp = Dl; for (let i = 0; i < Dl; i++) { cum += eig.w[i]; if (cum / Math.max(wsum, 1e-12) >= 0.95) { kp = i + 1; break; } }
    kp = Math.max(Math.min(2, Dl), Math.min(kp, 16, Dl));
    let cumk = 0; for (let i = 0; i < kp; i++) cumk += eig.w[i];
    const F = new Float32Array(N * kp);
    for (let i = 0; i < N; i++) { const z = i * Dl, f = i * kp; for (let c = 0; c < kp; c++) { let s = 0; for (let a = 0; a < Dl; a++) s += Z[z + a] * eig.V[a * Dl + c]; F[f + c] = s; } }
    const pcaInfo = { k: kp, explained: r4(cumk / Math.max(wsum, 1e-12)), var_ratio: Array.from(eig.w.slice(0, kp), v => r4(v / Math.max(wsum, 1e-12))) };
    let goalDims = (options.goal_dims || meta.goal_dims || []).filter(g => g >= 0 && g < D && !dead[g]);
    let G, kg, goalSpace;
    if (goalDims.length) { kg = goalDims.length; G = new Float32Array(N * kg); for (let i = 0; i < N; i++) for (let j = 0; j < kg; j++) { const k = goalDims[j]; G[i * kg + j] = (obs[i * D + k] - mean[k]) / Math.max(std[k], 1e-6); } goalSpace = { type: 'dims', dims: goalDims }; }
    else { kg = Math.min(kp, 10); G = new Float32Array(N * kg); for (let i = 0; i < N; i++) for (let c = 0; c < kg; c++) G[i * kg + c] = F[i * kp + c]; goalSpace = { type: 'pca', k: kg }; }
    const mapDims = options.map_dims || meta.map_dims;
    const Mx = new Float32Array(N), My = new Float32Array(N); let mapSpace;
    if (mapDims && mapDims.length === 2 && mapDims.every(m => m >= 0 && m < D)) { for (let i = 0; i < N; i++) { Mx[i] = obs[i * D + mapDims[0]]; My[i] = obs[i * D + mapDims[1]]; } mapSpace = { type: 'dims', dims: mapDims.slice() }; }
    else { for (let i = 0; i < N; i++) { Mx[i] = F[i * kp]; My[i] = kp > 1 ? F[i * kp + 1] : 0; } mapSpace = { type: 'pca' }; }
    timing.prep = (Date.now() - t0) / 1000;
    progress(0.12, 'integrity', '检测空转、尖刺与跳变'); await tick(); t0 = Date.now();

    // steps, idle, jumps
    const sn = new Float32Array(N); const vi = []; for (let i = 0; i < N; i++) if (valid[i]) vi.push(i);
    const nz = [];
    for (const t of vi) { let s = 0; const a = t * kp, b = (t + 1) * kp; for (let c = 0; c < kp; c++) { const d = F[b + c] - F[a + c]; s += d * d; } sn[t] = Math.sqrt(s); if (sn[t] > 0) nz.push(sn[t]); }
    const medStep = median(nz); const idleEps = Math.max(0.02 * medStep, 1e-7);
    const idle = new Uint8Array(N); for (const t of vi) if (sn[t] < idleEps) idle[t] = 1;
    const thrD = new Float32Array(Dl);
    { const vs = vi.length <= 100000 ? vi : Array.from(rng.choice(vi.length, 100000), j => vi[j]);
      const col = new Float32Array(vs.length);
      for (let j = 0; j < Dl; j++) { const nzc = []; for (let s = 0; s < vs.length; s++) { const v = Math.abs(Z[(vs[s] + 1) * Dl + j] - Z[vs[s] * Dl + j]); col[s] = v; if (v > 0) nzc.push(v); }
        const sorted = Float32Array.from(col).sort(); const q99 = quantileSorted(sorted, 0.99); thrD[j] = Math.max(5 * q99, 25 * median(nzc), 1e-6); } }
    const jumpScore = (a, b) => { let m = 0; for (let j = 0; j < Dl; j++) { const v = Math.abs(Z[b * Dl + j] - Z[a * Dl + j]) / thrD[j]; if (v > m) m = v; } return m; };
    const spikeRows = []; const nonspike = []; const consumed = new Set();
    for (const t of vi) { if (jumpScore(t, t + 1) <= 1) continue; if (consumed.has(t)) continue;
      if (valid[t + 1] && jumpScore(t, t + 2) < 0.5) { spikeRows.push(t + 1); consumed.add(t + 1); } else nonspike.push(t); }
    const badRows = new Uint8Array(nanRows); for (const r of spikeRows) badRows[r] = 1;
    timing.steps = (Date.now() - t0) / 1000;
    progress(0.2, 'graph', '状态量化（k-means）'); await tick(); t0 = Date.now();

    // k-means on goal space
    const train = []; for (let i = 0; i < N; i++) if (!badRows[i]) train.push(i);
    const nEff = train.length;
    let K = options.k_clusters || Math.round(Math.sqrt(Math.max(nEff, 1)) / 1.5);
    K = Math.max(32, Math.min(400, K, Math.max(32, Math.floor(nEff / 5))));
    const ms = Math.min(nEff, 15000); const S = rng.choice(nEff, ms); const Sx = new Float64Array(ms * kg);
    for (let s = 0; s < ms; s++) for (let c = 0; c < kg; c++) Sx[s * kg + c] = G[train[S[s]] * kg + c];
    const Cg = new Float64Array(K * kg);
    { const d2 = new Float64Array(ms); const i0 = rng.randint(ms); for (let c = 0; c < kg; c++) Cg[c] = Sx[i0 * kg + c];
      for (let s = 0; s < ms; s++) { let d = 0; for (let c = 0; c < kg; c++) { const v = Sx[s * kg + c] - Cg[c]; d += v * v; } d2[s] = d; }
      for (let k = 1; k < K; k++) {
        let tot = 0; for (let s = 0; s < ms; s++) tot += d2[s];
        let pick = 0; if (tot > 1e-12) { let r = rng.random() * tot; for (pick = 0; pick < ms - 1; pick++) { r -= d2[pick]; if (r <= 0) break; } } else pick = rng.randint(ms);
        for (let c = 0; c < kg; c++) Cg[k * kg + c] = Sx[pick * kg + c];
        for (let s = 0; s < ms; s++) { let d = 0; for (let c = 0; c < kg; c++) { const v = Sx[s * kg + c] - Cg[k * kg + c]; d += v * v; } if (d < d2[s]) d2[s] = d; }
      }
      const lab = new Int32Array(ms); const dist = new Float64Array(ms); let prevChanged = Infinity;
      for (let it = 0; it < 20; it++) {
        let changed = 0;
        for (let s = 0; s < ms; s++) { let best = Infinity, bk = 0; const so = s * kg; for (let k = 0; k < K; k++) { let d = 0; const co = k * kg; for (let c = 0; c < kg; c++) { const v = Sx[so + c] - Cg[co + c]; d += v * v; } if (d < best) { best = d; bk = k; } } if (lab[s] !== bk) changed++; lab[s] = bk; dist[s] = best; }
        const cnt = new Float64Array(K); const sum = new Float64Array(K * kg);
        for (let s = 0; s < ms; s++) { cnt[lab[s]]++; for (let c = 0; c < kg; c++) sum[lab[s] * kg + c] += Sx[s * kg + c]; }
        let order = null; let oi = 0;
        for (let k = 0; k < K; k++) { if (cnt[k] === 0 && !order) order = Array.from(dist.keys()).sort((a, b) => dist[b] - dist[a]); if (cnt[k] > 0) for (let c = 0; c < kg; c++) Cg[k * kg + c] = sum[k * kg + c] / cnt[k]; else { const s = order[oi++]; for (let c = 0; c < kg; c++) Cg[k * kg + c] = Sx[s * kg + c]; } }
        if (it > 0 && changed / ms < 0.002) break; prevChanged = changed;
        if (it % 4 === 3) await tick();
      }
    }
    const lab = new Int32Array(N); const d2row = new Float32Array(N);
    for (let i = 0; i < N; i++) { let best = Infinity, bk = 0; const go = i * kg; for (let k = 0; k < K; k++) { let d = 0; const co = k * kg; for (let c = 0; c < kg; c++) { const v = G[go + c] - Cg[co + c]; d += v * v; } if (d < best) { best = d; bk = k; } } lab[i] = bk; d2row[i] = best; if ((i & 65535) === 65535) await tick(); }
    const counts = new Float64Array(K); for (let i = 0; i < N; i++) if (!badRows[i]) counts[lab[i]]++;
    let ctot = 0; for (let k = 0; k < K; k++) ctot += counts[k]; const p = new Float64Array(K); for (let k = 0; k < K; k++) p[k] = counts[k] / Math.max(ctot, 1);
    const repRow = new Int32Array(K).fill(-1); { const bestD = new Float64Array(K).fill(Infinity); for (let i = 0; i < N; i++) if (!badRows[i] && d2row[i] < bestD[lab[i]]) { bestD[lab[i]] = d2row[i]; repRow[lab[i]] = i; } for (let k = 0; k < K; k++) if (repRow[k] < 0) repRow[k] = 0; }
    timing.kmeans = (Date.now() - t0) / 1000;

    // classify non-spike jumps
    const startCnt = new Int32Array(K), endCnt = new Int32Array(K);
    for (let e = 0; e < E; e++) { startCnt[lab[starts[e]]]++; endCnt[lab[ends[e] - 1]]++; }
    const Mc = new Float64Array(K * 2); for (let i = 0; i < N; i++) if (!badRows[i]) { Mc[lab[i] * 2] += Mx[i]; Mc[lab[i] * 2 + 1] += My[i]; }
    for (let k = 0; k < K; k++) { Mc[k * 2] /= Math.max(counts[k], 1); Mc[k * 2 + 1] /= Math.max(counts[k], 1); }
    const bySrc = new Map(); for (const t of nonspike) { const s = lab[t]; if (!bySrc.has(s)) bySrc.set(s, []); bySrc.get(s).push([t, lab[t + 1]]); }
    const envJumps = [], breaks = [], isolated = [], stochSources = [];
    const baseDensity = E / Math.max(N, 1);
    let centNN = 1; if (bySrc.size) { const nn = new Float64Array(K).fill(Infinity); for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) if (a !== b) { let d = 0; for (let c = 0; c < kg; c++) { const v = Cg[a * kg + c] - Cg[b * kg + c]; d += v * v; } if (d < nn[a]) nn[a] = d; } centNN = Math.sqrt(median(Array.from(nn))); }
    const cdist = (a, b) => { let d = 0; for (let c = 0; c < kg; c++) { const v = Cg[a * kg + c] - Cg[b * kg + c]; d += v * v; } return Math.sqrt(d); };
    for (const [s, lst] of bySrc) {
      if (lst.length >= 3) {
        for (const [t] of lst) envJumps.push(t);
        const groups = []; for (const [, dd] of lst) { let g = groups.find(g => cdist(dd, g[0]) < 3 * centNN); if (g) g.push(dd); else groups.push([dd]); }
        const shares = groups.map(g => g.length / lst.length).sort((a, b) => b - a); const major = shares.filter(x => x >= 0.15).length;
        stochSources.push({ cluster: s, jumps: lst.length, destinations: groups.length, major_destinations: major, shares: shares.slice(0, 6).map(x => r4(x, 3)), stochastic: major >= 2, x: r4(Mc[s * 2]), y: r4(Mc[s * 2 + 1]), dest_xy: groups.slice(0, 6).map(g => [r4(Mc[g[0] * 2]), r4(Mc[g[0] * 2 + 1])]) });
      } else {
        for (const [t, dd] of lst) { const dens = startCnt[dd] / Math.max(counts[dd], 1); if (dens >= 3 * baseDensity && startCnt[dd] >= 2) breaks.push(t); else isolated.push(t); }
      }
    }
    breaks.sort((a, b) => a - b); isolated.sort((a, b) => a - b); envJumps.sort((a, b) => a - b);
    const cutAfter = new Uint8Array(N); for (const t of breaks) cutAfter[t] = 1; for (const t of isolated) cutAfter[t] = 1;
    const envSet = new Set(envJumps);
    progress(0.32, 'graph', '构建状态转移图'); await tick(); t0 = Date.now();

    // edges
    const edgeMap = new Map(); let nTr = 0, nChange = 0;
    for (const t of vi) {
      if (badRows[t] || badRows[t + 1] || cutAfter[t]) continue; nTr++;
      const a = lab[t], b = lab[t + 1]; if (a === b) continue; nChange++;
      const key = a * K + b; let e = edgeMap.get(key);
      if (!e) { e = { a, b, w: 0, eps: new Set(), env: false }; edgeMap.set(key, e); }
      e.w++; if (e.eps.size < 2) e.eps.add(epId[t]); if (envSet.has(t)) e.env = true;
    }
    const tau = nTr / Math.max(nChange, 1);
    const edges = Array.from(edgeMap.values()); const nEdges = edges.length;
    const adjStart = new Int32Array(K + 1), adjList = new Int32Array(nEdges); const outdeg = new Int32Array(K);
    for (const e of edges) outdeg[e.a]++;
    for (let k = 0; k < K; k++) adjStart[k + 1] = adjStart[k] + outdeg[k];
    { const fill = adjStart.slice(0, K); for (const e of edges) adjList[fill[e.a]++] = e.b; }
    const epUniqueEdges = new Int32Array(E); for (const e of edges) if (e.eps.size === 1) epUniqueEdges[[...e.eps][0]]++;
    progress(0.4, 'graph', '计算全对可达性'); await tick();
    const H = new Int16Array(K * K).fill(-1); const queue = new Int32Array(K);
    for (let s = 0; s < K; s++) { const ho = s * K; H[ho + s] = 0; let qh = 0, qt = 0; queue[qt++] = s; while (qh < qt) { const u = queue[qh++]; const du = H[ho + u]; for (let j = adjStart[u]; j < adjStart[u + 1]; j++) { const v = adjList[j]; if (H[ho + v] < 0) { H[ho + v] = du + 1; queue[qt++] = v; } } } }
    let reachW = 0, offW = 0, reachOff = 0;
    for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) { const w = p[i] * p[j]; if (H[i * K + j] >= 0) reachW += w; if (i !== j) { offW += w; if (H[i * K + j] >= 0) reachOff += w; } }
    reachOff /= Math.max(offW, 1e-12);
    const comp = new Int32Array(K).fill(-1); let nc = 0;
    for (let i = 0; i < K; i++) if (comp[i] < 0) { for (let j = 0; j < K; j++) if (H[i * K + j] >= 0 && H[j * K + i] >= 0) comp[j] = nc; nc++; }
    const compW = new Float64Array(nc); for (let k = 0; k < K; k++) compW[comp[k]] += p[k];
    let giant = 0; for (let c = 1; c < nc; c++) if (compW[c] > compW[giant]) giant = c;
    const hasOut = new Uint8Array(nc), hasIn = new Uint8Array(nc);
    for (const e of edges) if (comp[e.a] !== comp[e.b]) { hasOut[comp[e.a]] = 1; hasIn[comp[e.b]] = 1; }
    const traps = []; const corder = Array.from(compW.keys()).sort((a, b) => compW[b] - compW[a]);
    for (const c of corder) { if (nc < 2 || hasOut[c] || !hasIn[c] || compW[c] < 0.008 || (c === giant && compW[c] >= 0.9)) continue; let wx = 0, wy = 0, ws = 0, n = 0; for (let k = 0; k < K; k++) if (comp[k] === c) { wx += Mc[k * 2] * p[k]; wy += Mc[k * 2 + 1] * p[k]; ws += p[k]; n++; } traps.push({ weight: r4(compW[c]), clusters: n, x: r4(wx / Math.max(ws, 1e-12)), y: r4(wy / Math.max(ws, 1e-12)), is_largest: c === giant, comp: c }); if (traps.length >= 8) break; }
    let nSources = 0; for (let c = 0; c < nc; c++) if (!hasIn[c] && c !== giant && compW[c] >= 0.003) nSources++;
    timing.graph = (Date.now() - t0) / 1000;

    // horizon
    const hv = [], hw = []; const hopHist = new Float64Array(200); let hhTot = 0;
    for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) { if (i === j) continue; const h = H[i * K + j]; if (h < 0) continue; const w = p[i] * p[j]; if (w <= 0) continue; hv.push(h); hw.push(w); hopHist[Math.min(h, 199)] += w; hhTot += w; }
    const hq = wquantiles(hv, hw, [0.25, 0.5, 0.9, 1.0]);
    for (let i = 0; i < 200; i++) hopHist[i] /= Math.max(hhTot, 1e-12);
    progress(0.5, 'stitch', '计算拼接深度'); await tick(); t0 = Date.now();

    // single-trajectory reachability S and stitch depth
    const Sm = new Uint8Array(K * K); let nPseudo = 0;
    { const fo = new Int32Array(K).fill(-1), lo = new Int32Array(K).fill(-1); let seq = []; let prevSeg = -1;
      const flush = () => { if (seq.length >= 2) { const u = []; for (let i = 0; i < seq.length; i++) { const c = seq[i]; if (fo[c] < 0) { fo[c] = i; u.push(c); } lo[c] = i; } for (const a of u) for (const b of u) if (fo[a] < lo[b]) Sm[a * K + b] = 1; for (const c of u) { fo[c] = -1; lo[c] = -1; } } if (seq.length) nPseudo++; seq = []; };
      let seg = 0;
      for (let i = 0; i < N; i++) { if (isFirst[i]) seg++; if (i > 0 && cutAfter[i - 1]) seg++; if (seg !== prevSeg) { flush(); prevSeg = seg; } if (badRows[i]) continue; const c = lab[i]; if (!seq.length || seq[seq.length - 1] !== c) seq.push(c); }
      flush(); }
    for (let k = 0; k < K; k++) Sm[k * K + k] = 0;
    const depthW = new Float64Array(5); { const dist = new Int16Array(K); for (let s = 0; s < K; s++) { dist.fill(-1); dist[s] = 0; let qh = 0, qt = 0; queue[qt++] = s; while (qh < qt) { const u = queue[qh++]; const ro = u * K; for (let v = 0; v < K; v++) if (Sm[ro + v] && dist[v] < 0) { dist[v] = dist[u] + 1; queue[qt++] = v; } } for (let j = 0; j < K; j++) if (j !== s && dist[j] > 0) depthW[Math.min(dist[j], 4)] += p[s] * p[j]; if ((s & 31) === 31) await tick(); } }
    let reachPairsW = 0; for (let d = 1; d < 5; d++) reachPairsW += depthW[d];
    const necessity = reachPairsW > 0 ? 1 - depthW[1] / reachPairsW : 0;
    timing.stitch = (Date.now() - t0) / 1000;
    progress(0.58, 'behavior', '评估运动目的性'); await tick(); t0 = Date.now();

    // directedness
    const W = Math.round(Math.min(400, Math.max(8, Math.round(8 * tau))));
    const badCum = new Int32Array(N + 1); for (let i = 0; i < N; i++) badCum[i + 1] = badCum[i] + ((badRows[i] || cutAfter[i]) ? 1 : 0);
    let cand = []; for (let t = 0; t + W < N; t++) if (valid[t] && epId[t] === epId[t + W] && badCum[t + W + 1] - badCum[t] === 0) cand.push(t);
    if (cand.length > 30000) cand = Array.from(rng.choice(cand.length, 30000), j => cand[j]).sort((a, b) => a - b);
    const dirVals = []; const epDirList = new Map();
    for (const t of cand) { const h = H[lab[t] * K + lab[t + W]]; if (h < 0) continue; const v = clamp(h / (W / tau), 0, 1.5); dirVals.push(v); const e = epId[t]; if (!epDirList.has(e)) epDirList.set(e, []); epDirList.get(e).push(v); }
    const epDir = new Float64Array(E).fill(NaN); for (const [e, l] of epDirList) epDir[e] = median(l);
    const dirMedian = dirVals.length ? median(dirVals) : null;
    const dirHist = new Array(15).fill(0); for (const v of dirVals) dirHist[Math.min(14, Math.floor(v / 0.1))]++;
    timing.directedness = (Date.now() - t0) / 1000;
    progress(0.64, 'coverage', '评估覆盖度'); await tick(); t0 = Date.now();

    // coverage
    let ent = 0; for (let k = 0; k < K; k++) if (p[k] > 0) ent -= p[k] * Math.log(p[k]);
    const entropyNorm = K > 1 ? ent / Math.log(K) : 0; const effRegions = Math.exp(ent);
    let branching = 0; for (let k = 0; k < K; k++) branching += outdeg[k] * p[k];
    const entNorm = (cnts, nItems) => { let s = 0; for (const c of cnts) s += c; if (s <= 0 || Math.min(nItems, K) <= 1) return 0; let h = 0; for (const c of cnts) if (c > 0) { const q = c / s; h -= q * Math.log(q); } return h / Math.log(Math.min(nItems, K)); };
    const endDiv = entNorm(endCnt, E), startDiv = entNorm(startCnt, E);
    // robot recordings that return to a rest pose all "end" in one place: judge task diversity at each episode's farthest point
    let returnsToRest = false, taskEndDiv = null;
    if (E >= 10 && endDiv < 0.25) {
      const far = []; let back = 0;
      for (let e = 0; e < E; e++) {
        const a0 = starts[e], b0 = ends[e]; if (b0 - a0 < 2) continue; let bj = a0, bd = -1, last = 0;
        for (let t = a0; t < b0; t++) { let q = 0; for (let c = 0; c < kg; c++) { const dd = G[t * kg + c] - G[a0 * kg + c]; q += dd * dd; } const dd = Math.sqrt(q); if (dd > bd) { bd = dd; bj = t; } if (t === b0 - 1) last = dd; }
        far.push(bj); if (bd > 1e-6 && last < 0.25 * bd) back++;
      }
      if (far.length && back >= 0.6 * far.length) { returnsToRest = true; const fc = new Int32Array(K); for (const t of far) fc[lab[t]]++; taskEndDiv = entNorm(fc, E); }
    }
    const endDivEff = returnsToRest ? Math.max(endDiv, taskEndDiv) : endDiv;
    const order = rng.shuffle(Array.from({ length: E }, (_, i) => i)); const pos = new Int32Array(E); order.forEach((e, i) => { pos[e] = i; });
    const firstSeen = edges.map(e => { let m = E; for (const ep of e.eps) if (pos[ep] < m) m = pos[ep]; return m; });
    // eps sets are capped at 2 for memory; recompute first-seen exactly from transitions
    { const fsMap = new Map(); edges.forEach((e, i) => fsMap.set(e.a * K + e.b, i)); firstSeen.fill(E);
      for (const t of vi) { if (badRows[t] || badRows[t + 1] || cutAfter[t]) continue; const a = lab[t], b = lab[t + 1]; if (a === b) continue; const i = fsMap.get(a * K + b); const pp = pos[epId[t]]; if (pp < firstSeen[i]) firstSeen[i] = pp; } }
    const growth = []; for (let s = 1; s <= 10; s++) { const f = s / 10; const cut = Math.ceil(f * E); let c = 0; for (const v of firstSeen) if (v < cut) c++; growth.push([r4(f, 3), r4(nEdges ? c / nEdges : 0, 4)]); }
    const shareAt = (f) => { const cut = Math.ceil(f * E); let c = 0; for (const v of firstSeen) if (v < cut) c++; return nEdges ? c / nEdges : 1; };
    const half = shareAt(0.5), last10 = nEdges ? 1 - shareAt(0.9) : 0;
    timing.coverage = (Date.now() - t0) / 1000;
    progress(0.72, 'dynamics', '动作多样性与马尔可夫性检验'); await tick(); t0 = Date.now();

    // actions & dynamics
    let actInfo = null, markov = null, drr = null, align = null, smooth = null;
    if (act && A > 0) {
      const amin = new Float64Array(A).fill(Infinity), amax = new Float64Array(A).fill(-Infinity), amu = new Float64Array(A), asd = new Float64Array(A); let cnt = 0, normalized = true;
      for (let i = 0; i < N; i++) { if (nanRows[i]) continue; cnt++; for (let k = 0; k < A; k++) { const v = act[i * A + k]; if (v < amin[k]) amin[k] = v; if (v > amax[k]) amax[k] = v; amu[k] += v; if (Math.abs(v) > 1 + 1e-6) normalized = false; } }
      for (let k = 0; k < A; k++) amu[k] /= Math.max(cnt, 1);
      for (let i = 0; i < N; i++) { if (nanRows[i]) continue; for (let k = 0; k < A; k++) { const d = act[i * A + k] - amu[k]; asd[k] += d * d; } }
      for (let k = 0; k < A; k++) asd[k] = Math.sqrt(asd[k] / Math.max(cnt, 1));
      const atEdge = (v, k) => Math.abs(v - amin[k]) <= 1e-6 * Math.max(amax[k] - amin[k], 1e-9) || Math.abs(v - amax[k]) <= 1e-6 * Math.max(amax[k] - amin[k], 1e-9);
      const binary = new Uint8Array(A); // gripper-like open / close channels sit at their limits by design
      if (!normalized) { const ec = new Float64Array(A); for (let i = 0; i < N; i++) { if (nanRows[i]) continue; for (let k = 0; k < A; k++) if (atEdge(act[i * A + k], k)) ec[k]++; } for (let k = 0; k < A; k++) binary[k] = ec[k] / Math.max(cnt, 1) > 0.6 ? 1 : 0; }
      let satN = 0; for (let i = 0; i < N; i++) { if (nanRows[i]) continue; for (let k = 0; k < A; k++) { if (binary[k]) continue; const v = act[i * A + k]; if (normalized ? Math.abs(v) >= 0.999 : atEdge(v, k)) { satN++; break; } } }
      // absolute position targets (LeRobot leader-follower arms): dynamics tests run on the tracking command a_t - s_t
      const absPairs = absolutePairs(obs, act, N, D, A, nanRows, asd);
      let actD = act;
      if (absPairs.length) { actD = new Float32Array(act); for (let i = 0; i < N; i++) for (const [j, k] of absPairs) actD[i * A + j] = act[i * A + j] - obs[i * D + k]; }
      const dmu = new Float64Array(A), dsd = new Float64Array(A);
      for (let i = 0; i < N; i++) { if (nanRows[i]) continue; for (let k = 0; k < A; k++) dmu[k] += actD[i * A + k]; }
      for (let k = 0; k < A; k++) dmu[k] /= Math.max(cnt, 1);
      for (let i = 0; i < N; i++) { if (nanRows[i]) continue; for (let k = 0; k < A; k++) { const d = actD[i * A + k] - dmu[k]; dsd[k] += d * d; } }
      for (let k = 0; k < A; k++) dsd[k] = Math.sqrt(dsd[k] / Math.max(cnt, 1));
      const aliveA = []; for (let k = 0; k < A; k++) if (dsd[k] > 1e-9) aliveA.push(k);
      const Aa = aliveA.length; const As = new Float32Array(N * Math.max(Aa, 1));
      for (let i = 0; i < N; i++) for (let j = 0; j < Aa; j++) { const k = aliveA[j]; As[i * Aa + j] = (actD[i * A + k] - dmu[k]) / dsd[k]; }
      actInfo = { dims: A, live_dims: Aa, normalized_pm1: normalized, saturation: r4(satN / Math.max(cnt, 1)), min: Array.from(amin, r4), max: Array.from(amax, r4), mean: Array.from(amu, r4), std: Array.from(asd, r4), kind: absPairs.length ? 'absolute' : 'relative', absolute_pairs: absPairs, binary_dims: Array.from(binary.keys()).filter((k) => binary[k]) };
      if (Aa > 0) {
        let num = 0, den = 0, nv = 0; for (const t of vi) { if (badRows[t] || badRows[t + 1]) continue; let a2 = 0, d2 = 0; for (let j = 0; j < Aa; j++) { const x = As[t * Aa + j], y = As[(t + 1) * Aa + j]; d2 += (y - x) * (y - x); a2 += x * x; } num += d2; den += a2; nv++; }
        const hf = (num / Math.max(nv, 1)) / Math.max(2 * den / Math.max(nv, 1), 1e-12); smooth = { hf_ratio: r4(hf), smoothness: r4(Math.max(0, 1 - Math.min(1, hf))) };
        const h = options.markov_h || Math.min(10, Math.max(3, Math.round(tau)));
        const cutCum = new Int32Array(N + 1); for (let i = 0; i < N; i++) cutCum[i + 1] = cutCum[i] + cutAfter[i];
        const okr = (i) => !badRows[i] && !cutAfter[i];
        let cands = []; for (let t = 1; t + h < N; t++) { if (!valid[t] || isFirst[t] || idle[t]) continue; if (epId[t + h] !== epId[t]) continue; if (!(okr(t) && okr(t - 1) && okr(t + 1) && okr(t + h))) continue; if (cutCum[t + h] - cutCum[t - 1] !== 0) continue; cands.push(t); }
        if (cands.length >= 400) {
          rng.shuffle(cands); const nq = Math.min(1500, Math.floor(cands.length / 3)); const qi = cands.slice(0, nq), ri = cands.slice(nq, nq + 8000);
          const qe = Int32Array.from(qi, t => epId[t]), re = Int32Array.from(ri, t => epId[t]);
          if (new Set(re).size > 1) {
            const ks = Math.min(8, kp); const sF = 1 / Math.sqrt(ks), sA = 1 / Math.sqrt(Aa);
            const build = (rows, parts) => { let d = 0; for (const pt of parts) d += pt === 'ap' || pt === 'a' ? Aa : ks; const out = new Float32Array(rows.length * d); rows.forEach((t, i) => { let o = i * d; for (const pt of parts) { if (pt === 's' || pt === 'g') { const r = pt === 's' ? t : t + h; for (let c = 0; c < ks; c++) out[o++] = F[r * kp + c] * sF; } else { const r = pt === 'a' ? t : t - 1; for (let c = 0; c < Aa; c++) out[o++] = As[r * Aa + c] * sA; } } }); return [out, d]; };
            const errA = (nn) => { let s = 0; for (let i = 0; i < qi.length; i++) { const a = qi[i], b = ri[nn[i]]; for (let c = 0; c < Aa; c++) { const d = As[a * Aa + c] - As[b * Aa + c]; s += d * d; } } return s / qi.length; };
            const randJ = Int32Array.from(qi, () => rng.randint(ri.length));
            const knn = (parts) => { const [Q, d] = build(qi, parts); const [R] = build(ri, parts); return nnExcluding(Q, R, qi.length, ri.length, d, qe, re); };
            const nnS = knn(['s']); await tick();
            const eS = errA(nnS), eR = errA(randJ); const arr = Math.sqrt(eS / Math.max(eR, 1e-12)); actInfo.state_conditional_diversity = r4(arr);
            const nn1 = knn(['s', 'g']); await tick(); const nn2 = knn(['s', 'g', 'ap']); await tick();
            const e1 = errA(nn1), e2 = errA(nn2); markov = { gain: r4(1 - e2 / Math.max(e1, 1e-12)), err_sg: r4(e1), err_sga: r4(e2), goal_offset: h, queries: qi.length, applicable: arr >= 0.05 };
            const nn3 = knn(['s', 'a']); await tick();
            let ed = 0, er = 0; for (let i = 0; i < qi.length; i++) { const q = qi[i], n = ri[nn3[i]], r = ri[randJ[i]]; for (let c = 0; c < kp; c++) { const dq = F[(q + 1) * kp + c] - F[q * kp + c]; const dn = F[(n + 1) * kp + c] - F[n * kp + c]; const dr = F[(r + 1) * kp + c] - F[r * kp + c]; ed += (dq - dn) * (dq - dn); er += (dq - dr) * (dq - dr); } }
            drr = r4(Math.sqrt(ed / Math.max(er, 1e-12)));
          }
        }
        // effect lag (alignment)
        const okc = (i) => !badRows[i] && !cutAfter[i];
        let c2 = []; for (let t = 1; t + 4 < N; t++) { if (!valid[t] || isFirst[t]) continue; if (epId[t + 4] !== epId[t] || epId[t - 1] !== epId[t]) continue; let ok = true; for (let k = -1; k <= 4; k++) if (!okc(t + k)) { ok = false; break; } if (ok) c2.push(t); }
        if (c2.length >= 300) {
          if (c2.length > 12000) c2 = Array.from(rng.choice(c2.length, 12000), j => c2[j]);
          const n = c2.length, ks2 = Math.min(12, kp); const gains = [];
          for (let e = 0; e < 5; e++) {
            // controls: previous state AND previous action (smooth teleop actions would otherwise "explain" past changes)
            const pb = ks2 + Aa + 1, pf = Aa + ks2 + Aa + 1; const Xb = new Float64Array(n * pb), Xf = new Float64Array(n * pf), Y = new Float64Array(n * ks2); const ym = new Float64Array(ks2);
            c2.forEach((t, i) => { const a = t + e - 1, b = t + e; for (let c = 0; c < ks2; c++) { const y = F[b * kp + c] - F[a * kp + c]; Y[i * ks2 + c] = y; ym[c] += y; Xb[i * pb + c] = F[a * kp + c]; Xf[i * pf + Aa + c] = F[a * kp + c]; } for (let c = 0; c < Aa; c++) { const ap = As[(t - 1) * Aa + c]; Xb[i * pb + ks2 + c] = ap; Xf[i * pf + Aa + ks2 + c] = ap; Xf[i * pf + c] = As[t * Aa + c]; } Xb[i * pb + ks2 + Aa] = 1; Xf[i * pf + Aa + ks2 + Aa] = 1; });
            for (let c = 0; c < ks2; c++) ym[c] /= n; let sst = 0; for (let i = 0; i < n; i++) for (let c = 0; c < ks2; c++) { const d = Y[i * ks2 + c] - ym[c]; sst += d * d; }
            const r2b = 1 - lstsqR2(Xb, Y, n, pb, ks2) / Math.max(sst, 1e-12), r2f = 1 - lstsqR2(Xf, Y, n, pf, ks2) / Math.max(sst, 1e-12);
            gains.push(Math.max(0, r2f - r2b));
          }
          const srt = gains.slice().sort((a, b) => b - a); let best = 0; gains.forEach((g, i) => { if (g > gains[best]) best = i; });
          align = { effect_gain: gains.map(g => r4(g)), best_effect_step: best, margin: r4(srt[0] - srt[1]), explained: r4(srt[0]) };
        }
      }
    }
    timing.dynamics = (Date.now() - t0) / 1000;
    progress(0.84, 'episodes', '逐条 episode 体检'); await tick(); t0 = Date.now();

    // episodes
    const idleCnt = new Int32Array(E), nanCnt = new Int32Array(E), spikeCnt = new Int32Array(E), brCnt = new Int32Array(E), isoCnt = new Int32Array(E);
    for (let i = 0; i < N; i++) { if (idle[i]) idleCnt[epId[i]]++; if (nanRows[i]) nanCnt[epId[i]]++; }
    for (const r of spikeRows) spikeCnt[epId[r]]++; for (const t of breaks) brCnt[epId[t]]++; for (const t of isolated) isoCnt[epId[t]]++;
    const headIdle = new Int32Array(E), tailIdle = new Int32Array(E); const midRuns = [];
    const medLen = median(Array.from(lens)); const minMid = Math.max(15, Math.floor(0.05 * medLen));
    for (let e = 0; e < E; e++) { const a0 = starts[e], b0 = ends[e] - 1; if (b0 <= a0) continue; let t = a0; while (t < b0) { if (!idle[t]) { t++; continue; } let u = t; while (u < b0 && idle[u]) u++; const L = u - t; if (t === a0) headIdle[e] = L; else if (u === b0) tailIdle[e] = L; else if (L >= minMid) midRuns.push([e, t, L]); t = u; } }
    const uniqVis = new Int32Array(E); { const seen = new Int32Array(K).fill(-1); for (let e = 0; e < E; e++) { let c = 0; for (let i = starts[e]; i < ends[e]; i++) { if (badRows[i]) continue; if (seen[lab[i]] !== e) { seen[lab[i]] = e; c++; } } uniqVis[e] = c; } }
    const dupOf = new Int32Array(E).fill(-1); { const sig = new Map(); for (let e = 0; e < E; e++) { const L = lens[e]; if (L < 2) continue; const parts = [L]; const nsel = Math.min(L, 12); for (let s = 0; s < nsel; s++) { const r = starts[e] + Math.floor(s * (L - 1) / Math.max(nsel - 1, 1)); for (let k = 0; k < Math.min(D, 6); k++) parts.push(Math.round(data.obs[r * D + k] * 1e4)); } const key = parts.join(','); if (sig.has(key)) { const o = sig.get(key); let same = lens[o] === L; for (let i = 0; same && i < L * D; i++) { const x = data.obs[starts[e] * D + i], y = data.obs[starts[o] * D + i]; if (!(x === y || (x !== x && y !== y))) same = false; } if (same) { dupOf[e] = o; continue; } } sig.set(key, e); } }
    const finiteDir = Array.from(epDir).filter(Number.isFinite); const dirFill = finiteDir.length ? median(finiteDir) : 0;
    const feats = []; for (let e = 0; e < E; e++) feats.push([Math.log1p(lens[e]), idleCnt[e] / Math.max(lens[e] - 1, 1), Number.isFinite(epDir[e]) ? epDir[e] : dirFill, uniqVis[e] / Math.max(lens[e], 1)]);
    const anomaly = new Float64Array(E); { const nf = 4; const med = [], mad = []; for (let f = 0; f < nf; f++) { const col = feats.map(r => r[f]); const m = median(col); med.push(m); mad.push(median(col.map(v => Math.abs(v - m))) * 1.4826); } for (let e = 0; e < E; e++) { let z = 0; for (let f = 0; f < nf; f++) { const v = Math.abs(feats[e][f] - med[f]) / Math.max(mad[f], 1e-6 + 0.05 * Math.abs(med[f])); if (v > z) z = v; } anomaly[e] = z; } }
    const shortThr = Math.max(3, Math.round(0.1 * medLen)); const verdict = [];
    for (let e = 0; e < E; e++) { let v; if (dupOf[e] >= 0 || lens[e] < shortThr) v = 'drop'; else if (nanCnt[e] || spikeCnt[e] || brCnt[e] || isoCnt[e]) v = 'split'; else if (headIdle[e] >= 5 || tailIdle[e] >= 5) v = 'trim'; else if (anomaly[e] > 5 || idleCnt[e] / Math.max(lens[e] - 1, 1) > 0.5) v = 'review'; else v = 'keep'; verdict.push(v); }
    timing.episodes = (Date.now() - t0) / 1000;

    // scores
    let nanEps = 0, brEps = 0, dups = 0, nIdle = 0, anomN = 0; for (let e = 0; e < E; e++) { if (nanCnt[e]) nanEps++; if (brCnt[e] + isoCnt[e]) brEps++; if (dupOf[e] >= 0) dups++; if (anomaly[e] > 5) anomN++; } for (const t of vi) nIdle += idle[t];
    const fracNanEps = nanEps / E, spikeRate = 1000 * spikeRows.length / N, breakFrac = brEps / E, dupFrac = dups / E, idleFrac = vi.length ? nIdle / vi.length : 0;
    let deadN = 0; for (let k = 0; k < D; k++) deadN += dead[k];
    const pen = { nan: Math.min(0.6, 1.5 * fracNanEps), spikes: Math.min(0.3, 0.1 * spikeRate), breaks: Math.min(0.3, breakFrac), duplicates: Math.min(0.3, dupFrac * 2), dead_dims: Math.min(0.15, 0.03 * deadN), idle: Math.min(0.3, Math.max(0, idleFrac - 0.05)), misalignment: (align && align.best_effect_step === 0 && (align.margin || 0) > 0.02) ? 0.15 : 0 };
    let integrity = 100; for (const v of Object.values(pen)) integrity *= (1 - v);
    const arr = actInfo ? actInfo.state_conditional_diversity : null; const arrScore = (arr !== null && arr !== undefined) ? Math.min(1, arr / 0.5) : 0.5;
    const branchScore = Math.min(1, Math.max(0, (branching - 1) / 3));
    const coverage = 100 * (0.3 * branchScore + 0.25 * arrScore + 0.25 * endDivEff + 0.2 * entropyNorm);
    const sccShare = compW[giant]; const reachability = 100 * (0.6 * reachOff + 0.4 * sccShare);
    const dirF = dirMedian === null ? 1 : Math.min(1, Math.max(0.4, dirMedian / 0.5));
    const behavior = 100 * (1 - Math.min(0.4, idleFrac)) * dirF * (1 - Math.min(0.3, anomN / E));
    let overall = 0.25 * integrity + 0.3 * coverage + 0.3 * reachability + 0.15 * behavior;
    const narrow = (endDivEff < 0.25 && E >= 10) || branching < 1.4 || (arr !== null && arr !== undefined && arr < 0.08 && endDiv < 0.5);
    const domain = options.domain || meta.domain || 'other'; const caps = [];
    if (integrity < 60) caps.push(['integrity', 55]); else if (integrity < 70) caps.push(['integrity', 65]); else if (integrity < 80) caps.push(['integrity', 79]);
    if (fracNanEps > 0.05) caps.push(['nan', 70]); if (reachOff < 0.3) caps.push(['reach', 60]); if (narrow) caps.push(['narrow', 50]);
    if (domain === 'navigation' && dirMedian !== null && dirMedian < 0.35) caps.push(['undirected', 78]);
    const applied = caps.filter(c => overall > c[1]); for (const c of caps) overall = Math.min(overall, c[1]);
    const grade = overall >= 85 ? 'A' : overall >= 70 ? 'B' : overall >= 55 ? 'C' : 'D';
    const traits = { stitch_heavy: r4(necessity), directed: r4(dirMedian), narrow, stochastic: stochSources.some(s => s.stochastic), non_markov: (markov && markov.applicable) ? markov.gain : null, long_horizon: hq[2] !== null ? r4(hq[2] * tau) : null, faulty: integrity < 75, idle_heavy: idleFrac > 0.15, traps: traps.length > 0 };

    // evaluation goals
    const evalGoals = pickEvalGoals(H, Sm, p, repRow, tau, Mc, data.obs, D, K, rng);

    // map payload
    progress(0.93, 'report', '生成报告'); await tick();
    const xs = [], ys = []; for (let i = 0; i < N; i++) if (!badRows[i]) { xs.push(Mx[i]); ys.push(My[i]); }
    const sx = Float32Array.from(xs).sort(), sy = Float32Array.from(ys).sort();
    let x0 = quantileSorted(sx, 0.001), x1 = quantileSorted(sx, 0.999), y0 = quantileSorted(sy, 0.001), y1 = quantileSorted(sy, 0.999);
    if (x1 - x0 < 1e-9) x1 = x0 + 1; if (y1 - y0 < 1e-9) y1 = y0 + 1;
    const padx = 0.04 * (x1 - x0), pady = 0.04 * (y1 - y0); x0 -= padx; x1 += padx; y0 -= pady; y1 += pady;
    const GW = 72, GH = Math.round(Math.max(24, Math.min(96, Math.round(GW * (y1 - y0) / (x1 - x0)))));
    const heat = new Array(GW * GH).fill(0);
    for (let i = 0; i < xs.length; i++) { const hx = clamp(Math.floor((xs[i] - x0) / (x1 - x0) * GW), 0, GW - 1), hy = clamp(Math.floor((ys[i] - y0) / (y1 - y0) * GH), 0, GH - 1); heat[hy * GW + hx]++; }
    const polylines = []; const nPoly = Math.min(E, 240);
    const polyEps = new Set(); for (let s = 0; s < nPoly; s++) polyEps.add(nPoly > 1 ? Math.floor(s * (E - 1) / (nPoly - 1)) : 0);
    for (const e of polyEps) { const rr = []; for (let i = starts[e]; i < ends[e]; i++) if (!badRows[i]) rr.push(i); if (rr.length < 2) continue; const m = Math.min(rr.length, 64); const pts = []; for (let s = 0; s < m; s++) { const i = rr[Math.floor(s * (rr.length - 1) / Math.max(m - 1, 1))]; pts.push(r4(Mx[i]), r4(My[i])); } polylines.push([e, pts]); }
    const cloud = []; { const ce = Array.from(polyEps).slice(0, 70); for (const e of ce) { const rr = []; for (let i = starts[e]; i < ends[e]; i++) if (!badRows[i]) rr.push(i); if (rr.length < 3) continue; const m = Math.min(rr.length, 48); const pts = []; for (let s = 0; s < m; s++) { const i = rr[Math.floor(s * (rr.length - 1) / Math.max(m - 1, 1))]; pts.push(r4(F[i * kp]), r4(kp > 1 ? F[i * kp + 1] : 0), r4(kp > 2 ? F[i * kp + 2] : 0)); } cloud.push([e, pts]); } }
    const nodes = []; for (let k = 0; k < K; k++) nodes.push([r4(Mc[k * 2]), r4(Mc[k * 2 + 1]), counts[k], startCnt[k], endCnt[k], comp[k], outdeg[k]]);
    const edgeRows = edges.map(e => [e.a, e.b, e.w, e.eps.size > 1 ? 2 : 1, [...e.eps][0], e.env ? 1 : 0]);
    const epRows = []; for (let e = 0; e < E; e++) epRows.push([e, starts[e], lens[e], r4(idleCnt[e] / Math.max(lens[e] - 1, 1), 3), headIdle[e], tailIdle[e], nanCnt[e], spikeCnt[e], brCnt[e], isoCnt[e], r4(epDir[e], 3), uniqVis[e], epUniqueEdges[e], dupOf[e], r4(anomaly[e], 3), verdict[e]]);
    const lensSorted = Array.from(lens); let lmin = Infinity, lmax = -Infinity; for (const l of lensSorted) { if (l < lmin) lmin = l; if (l > lmax) lmax = l; }
    const lhist = new Array(20).fill(0); for (const l of lensSorted) lhist[Math.min(19, Math.floor((l - lmin) / Math.max(lmax - lmin, 1) * 20))]++;
    const nanList = []; for (let i = 0; i < N && nanList.length < 200000; i++) if (nanRows[i]) nanList.push(i);
    const report = {
      schema: 1, engine: { name: 'reachscope-js', version: RS.ENGINE_VERSION }, created: new Date().toISOString().replace('T', ' ').slice(0, 19),
      dataset: { name: data.name, format: meta.format || 'array', n_rows: N, n_episodes: E, obs_dim: D, act_dim: A, sampled: data.sampled || null, state_dims: meta.state_dims || null, domain: meta.domain || null, obs_type: meta.obs_type || 'state', length: { min: lmin, median: r4(medLen), max: lmax, hist: lhist, hist_range: [lmin, lmax] }, notes: meta.notes || [] },
      space: { pca: pcaInfo, goal: goalSpace, map: mapSpace, dead_dims: Array.from(dead.keys()).filter(k => dead[k]), live_dims: Dl,
        map_proj: mapSpace.type === 'pca' ? { live, mean: live.map(k => r4(mean[k], 6)), std: live.map(k => r4(Math.max(std[k], 1e-6), 6)), v1: Array.from({ length: Dl }, (_, a) => r4(eig.V[a * Dl], 6)), v2: Array.from({ length: Dl }, (_, a) => r4(Dl > 1 ? eig.V[a * Dl + 1] : 0, 6)) } : null },
      integrity: { nan_rows: nNan, nan_episodes: nanEps, spikes: spikeRows.length, breaks: breaks.length, isolated_jumps: isolated.length, env_jumps: envJumps.length, duplicates: dups, short_episodes: Array.from(lens).filter(l => l < shortThr).length, short_threshold: shortThr, idle_fraction: r4(idleFrac), idle_head_episodes: Array.from(headIdle).filter(v => v >= 5).length, idle_tail_episodes: Array.from(tailIdle).filter(v => v >= 5).length, idle_mid_runs: midRuns.length, median_step: r4(medStep), jump_threshold: 1, penalties: Object.fromEntries(Object.entries(pen).map(([k, v]) => [k, r4(v)])) },
      coverage: { k: K, entropy: r4(entropyNorm), effective_regions: r4(effRegions), branching: r4(branching), end_diversity: r4(endDiv), start_diversity: r4(startDiv), returns_to_rest: returnsToRest, task_end_diversity: taskEndDiv === null ? null : r4(taskEndDiv), growth, half_data_share: r4(half), last10_gain: r4(last10) },
      actions: actInfo,
      dynamics: { markov, predictability: drr, smooth, alignment: align, stochastic_sources: stochSources.slice(0, 12) },
      graph: { k: K, tau: r4(tau), edges: nEdges, reach: r4(reachOff), reach_w: r4(reachW), scc_count: nc, giant_share: r4(sccShare), traps, sources: nSources,
        horizon_hops: { p25: hq[0], p50: hq[1], p90: hq[2], max: hq[3] },
        horizon_steps: { p25: hq[0] !== null ? r4(hq[0] * tau) : null, p50: hq[1] !== null ? r4(hq[1] * tau) : null, p90: hq[2] !== null ? r4(hq[2] * tau) : null, max: hq[3] !== null ? r4(hq[3] * tau) : null },
        hop_hist: Array.from(hopHist.slice(0, 120), v => r4(v, 3)),
        stitch: { necessity: r4(necessity), depth: [1, 2, 3, 4].map(d => r4(depthW[d] / Math.max(offW, 1e-12))), unreachable: r4(1 - reachOff), pseudo_episodes: nPseudo },
        directedness: { median: r4(dirMedian), window: W, hist: dirHist } },
      scores: { integrity: r4(integrity, 3), coverage: r4(coverage, 3), reachability: r4(reachability, 3), behavior: r4(behavior, 3), overall: r4(overall, 3), grade, caps: applied.map(c => ({ reason: c[0], value: c[1] })), domain },
      traits, eval_goals: evalGoals,
      map: { bounds: [r4(x0), r4(x1), r4(y0), r4(y1)], grid: [GW, GH], heat, nodes, edges: edgeRows, polylines, cloud, single_reach_b64: b64FromBits(Sm), layout: meta.layout || null },
      episodes: { columns: ['id', 'start', 'len', 'idle', 'head_idle', 'tail_idle', 'nan', 'spikes', 'breaks', 'jumps', 'directed', 'regions', 'unique_edges', 'dup_of', 'anomaly', 'verdict'], rows: epRows },
      defects: { nan_rows: nanList, spike_rows: spikeRows, breaks, isolated, env_jumps: envJumps.slice(0, 5000), mid_idle: midRuns.slice(0, 5000) },
      timing: Object.fromEntries(Object.entries(timing).map(([k, v]) => [k, r4(v, 3)])),
    };
    report.timing.total = r4((Date.now() - T0) / 1000, 3);
    progress(1, 'done', '完成');
    return report;
  };

  function pickEvalGoals(H, Sm, p, repRow, tau, Mc, obs, D, K, rng) {
    const segDist = (s) => { const dist = new Int16Array(K).fill(-1); dist[s] = 0; const q = [s]; let qh = 0; while (qh < q.length) { const u = q[qh++]; for (let v = 0; v < K; v++) if (Sm[u * K + v] && dist[v] < 0) { dist[v] = dist[u] + 1; q.push(v); } } return dist; };
    const cand = []; const minP = 0.2 / K;
    for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) if (i !== j && H[i * K + j] >= 0 && p[i] > minP && p[j] > minP) cand.push([i, j, H[i * K + j]]);
    if (!cand.length) return [];
    const segCache = new Map(); const seg = (i, j) => { if (!segCache.has(i)) segCache.set(i, segDist(i)); return segCache.get(i)[j]; };
    const targets = [['短程', 0.25, 0], ['中程', 0.5, 0], ['长程', 0.9, 0], ['需拼接', 0.75, 2], ['最远可达', 1.0, 0]];
    const out = []; const used = new Set();
    for (const [name, q, minSeg] of targets) {
      let pool = cand;
      if (minSeg) { const sample = rng.shuffle(cand.slice()).slice(0, 4000); pool = sample.filter(([i, j]) => seg(i, j) >= minSeg); if (!pool.length) continue; }
      const hs = Float64Array.from(pool, c => c[2]).sort(); const tgt = quantileSorted(hs, q);
      const ranked = pool.map(c => [Math.abs(c[2] - tgt) + rng.random() * 0.01, c]).sort((a, b) => a[0] - b[0]);
      for (const [, [i, j, hh]] of ranked.slice(0, 50)) {
        const key = i * K + j; if (used.has(key)) continue; used.add(key);
        const s = repRow[i], g = repRow[j];
        out.push({ name, start_row: s, goal_row: g, start_cluster: i, goal_cluster: j, hops: hh, est_steps: r4(hh * tau), segments: seg(i, j), start_xy: [r4(Mc[i * 2]), r4(Mc[i * 2 + 1])], goal_xy: [r4(Mc[j * 2]), r4(Mc[j * 2 + 1])], start_state: Array.from(obs.subarray(s * D, s * D + D), v => r4(v, 5)), goal_state: Array.from(obs.subarray(g * D, g * D + D), v => r4(v, 5)) });
        break;
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- cleaning (mirrors clean_segments in engine.py)
  RS.buildCleanPlan = function (report, rules) {
    const cols = report.episodes.columns; const ci = {}; cols.forEach((c, i) => { ci[c] = i; });
    const d = report.defects; const remove = new Set(); const cuts = new Set();
    if (rules.drop_nan !== false) d.nan_rows.forEach(r => remove.add(r));
    if (rules.drop_spikes !== false) d.spike_rows.forEach(r => remove.add(r));
    if (rules.split_breaks !== false) d.breaks.forEach(t => cuts.add(t));
    if (rules.split_jumps !== false) d.isolated.forEach(t => cuts.add(t));
    const frozen = new Map(); if (rules.cut_frozen !== false) for (const [e, a, L] of d.mid_idle) { if (!frozen.has(e)) frozen.set(e, []); frozen.get(e).push([a, L]); }
    const minLen = rules.min_len || 10; const segs = []; const stats = { dropped_duplicates: 0, trimmed_rows: 0, removed_rows: 0, cuts: 0, dropped_short: 0 };
    for (const r of report.episodes.rows) {
      const e = r[ci.id], s0 = r[ci.start], L = r[ci.len];
      if (rules.drop_duplicates !== false && r[ci.dup_of] >= 0) { stats.dropped_duplicates++; continue; }
      let a = s0, b = s0 + L;
      if (rules.trim_idle !== false) { a += r[ci.head_idle]; b -= r[ci.tail_idle]; stats.trimmed_rows += r[ci.head_idle] + r[ci.tail_idle]; }
      const drop = new Set(); for (const [fa, fL] of (frozen.get(e) || [])) for (let t = fa + 1; t <= fa + fL; t++) drop.add(t);
      let cur = a;
      for (let t = a; t < b; t++) {
        if (remove.has(t) || drop.has(t)) { if (t > cur) segs.push([cur, t]); cur = t + 1; stats.removed_rows++; }
        else if (cuts.has(t) && t + 1 <= b) { segs.push([cur, t + 1]); cur = t + 1; stats.cuts++; }
      }
      if (b > cur) segs.push([cur, b]);
    }
    const kept = segs.filter(([a, b]) => b - a >= minLen); stats.dropped_short = segs.length - kept.length;
    let rows = 0; for (const [a, b] of kept) rows += b - a; stats.rows = rows; stats.episodes = kept.length;
    return { segments: kept, stats };
  };

  RS.sliceDataset = function (data, segments, name) {
    const D = data.D, A = data.act ? data.A : 0; let n = 0; for (const [a, b] of segments) n += b - a;
    const obs = new Float32Array(n * D), act = A ? new Float32Array(n * A) : null; const starts = new Int32Array(segments.length), ends = new Int32Array(segments.length);
    let o = 0; segments.forEach(([a, b], i) => { obs.set(data.obs.subarray(a * D, b * D), o * D); if (A) act.set(data.act.subarray(a * A, b * A), o * A); starts[i] = o; o += b - a; ends[i] = o; });
    const rawExtras = {}; for (const [k, v] of Object.entries(data.rawExtras || {})) { const rb = v.cols * v.item; const out = new Uint8Array(n * rb); let q = 0; for (const [a, b] of segments) { out.set(v.raw.subarray(a * rb, b * rb), q * rb); q += b - a; } rawExtras[k] = Object.assign({}, v, { raw: out }); }
    return { name: name || (data.name + '-cleaned'), obs, act, N: n, D, A, starts, ends, meta: Object.assign({}, data.meta, { format: 'cleaned' }), rawExtras, sampled: null };
  };

  RS.episodeDetail = function (data, report, e) {
    const s = data.starts[e], t = data.ends[e]; const D = data.D, A = data.act ? data.A : 0; const L = t - s;
    const step = Math.max(1, Math.ceil(L / 600)); const idx = []; for (let i = s; i < t; i += step) idx.push(i);
    const ms = report.space.map; const mx = [], my = [];
    const dims = ms.type === 'dims' ? ms.dims : null;
    const st = [], ac = [];
    const nd = Math.min(D, 6), na = Math.min(A, 6);
    const pj = report.space.map_proj;
    for (const i of idx) { if (dims) { mx.push(data.obs[i * D + dims[0]]); my.push(data.obs[i * D + dims[1]]); } else if (pj) { let a = 0, b = 0; for (let j = 0; j < pj.live.length; j++) { const z = (data.obs[i * D + pj.live[j]] - pj.mean[j]) / pj.std[j]; if (Number.isFinite(z)) { a += z * pj.v1[j]; b += z * pj.v2[j]; } } mx.push(a); my.push(b); } const row = []; for (let k = 0; k < nd; k++) row.push(data.obs[i * D + k]); st.push(row); if (A) { const ar = []; for (let k = 0; k < na; k++) ar.push(data.act[i * A + k]); ac.push(ar); } }
    return { id: e, start: s, len: L, step, xs: (dims || pj) ? mx : null, ys: (dims || pj) ? my : null, states: st, actions: A ? ac : null, state_names: (report.dataset.state_dims || []).slice(0, nd) };
  };
})(typeof self !== 'undefined' ? self : globalThis);
