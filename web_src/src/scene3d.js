/* Scene3D: a small dependency-free 3-D renderer on canvas 2D (no WebGL, no CDN). */
(function () {
  'use strict';
  const REDUCED = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const spriteCache = new Map();
  function sprite(color, r) {
    const key = color + '|' + r; if (spriteCache.has(key)) return spriteCache.get(key);
    const c = document.createElement('canvas'); const s = r * 2; c.width = c.height = s; const g = c.getContext('2d');
    const grd = g.createRadialGradient(r, r, 0, r, r, r); grd.addColorStop(0, color); grd.addColorStop(0.35, color); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, s, s); spriteCache.set(key, c); return c;
  }
  class Scene3D {
    constructor(host, opts) {
      this.host = host; this.o = Object.assign({ yaw: -0.7, pitch: 0.62, dist: 3.1, autoRotate: true, glow: true, minH: 300, maxH: 620, aspect: 0.62 }, opts || {});
      this.yaw = this.o.yaw; this.pitch = this.o.pitch; this.dist = this.o.dist; this.auto = this.o.autoRotate && !REDUCED;
      this.points = []; this.lines = []; this.quads = []; this.comets = []; this.labels = []; this.center = [0, 0, 0]; this.scale = 1; this.proj = null; this.visible = true;
      this.canvas = document.createElement('canvas'); this.canvas.className = 'scene3d'; this.canvas.setAttribute('role', 'img'); this.canvas.setAttribute('aria-label', this.o.label || '三维可视化：拖动旋转，滚轮缩放');
      host.innerHTML = ''; host.appendChild(this.canvas);
      this.bind(); this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host);
      if ('IntersectionObserver' in window) { this.io = new IntersectionObserver((en) => { this.visible = en[0].isIntersecting; if (this.visible) this.kick(); }); this.io.observe(host); }
      this.resize(); this.kick();
    }
    destroy() { this.dead = true; this.ro.disconnect(); if (this.io) this.io.disconnect(); }
    bind() {
      let drag = null; const c = this.canvas;
      c.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: this.yaw, pitch: this.pitch, moved: false }; c.setPointerCapture(e.pointerId); this.autoWas = this.auto; this.auto = false; });
      c.addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true; this.yaw = drag.yaw - dx * 0.008; this.pitch = Math.max(0.05, Math.min(1.45, drag.pitch + dy * 0.006)); this.kick(); });
      c.addEventListener('pointerup', (e) => { if (drag && !drag.moved && this.o.onPick) { const rc = c.getBoundingClientRect(); const hit = this.pick(e.clientX - rc.left, e.clientY - rc.top); if (hit >= 0) this.o.onPick(hit); } drag = null; });
      c.addEventListener('wheel', (e) => { e.preventDefault(); this.dist = Math.max(1.4, Math.min(8, this.dist * (e.deltaY > 0 ? 1.08 : 0.93))); this.kick(); }, { passive: false });
      c.addEventListener('dblclick', () => this.resetView());
    }
    resetView() { this.yaw = this.o.yaw; this.pitch = this.o.pitch; this.dist = this.o.dist; this.kick(); }
    setAuto(v) { this.auto = v && !REDUCED; this.kick(); }
    resize() { const w = Math.max(240, this.host.clientWidth || 600); const h = Math.max(this.o.minH, Math.min(this.o.maxH, Math.round(w * this.o.aspect))); const dpr = Math.min(2, window.devicePixelRatio || 1); this.W = w; this.H = h; this.dpr = dpr; this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr); this.canvas.style.height = h + 'px'; this.kick(); }
    fit(bounds) { const [x0, x1, y0, y1, z0, z1] = bounds; this.center = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]; this.scale = 2 / Math.max(x1 - x0, y1 - y0, (z1 - z0) || 1e-9); }
    set(scene) { Object.assign(this, { points: scene.points || [], lines: scene.lines || [], quads: scene.quads || [], comets: scene.comets || [], labels: scene.labels || [] }); this.kick(); }
    kick() { if (this.raf || this.dead) return; this.raf = requestAnimationFrame((t) => { this.raf = null; this.frame(t); }); }
    frame(t) {
      const dt = this.lastT ? Math.min(0.05, (t - this.lastT) / 1000) : 0.016; this.lastT = t;
      if (this.auto) this.yaw += dt * 0.12;
      for (const cm of this.comets) cm.t = (cm.t + dt * (cm.speed || 0.12)) % 1;
      this.render();
      if (this.visible && !document.hidden && (this.auto || (this.comets.length && !REDUCED))) this.kick(); else this.lastT = 0;
    }
    xf(x, y, z) {
      const s = this.scale, X = (x - this.center[0]) * s, Y = (y - this.center[1]) * s, Z = (z - this.center[2]) * s;
      const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
      const x1 = X * cy - Y * sy, y1 = X * sy + Y * cy; const y2 = y1 * cp - Z * sp, z2 = y1 * sp + Z * cp;
      const depth = y2 + this.dist; const f = (Math.min(this.W, this.H * 1.5) * 0.62) / Math.max(depth, 0.05);
      return [this.W / 2 + x1 * f, this.H / 2 - z2 * f, depth, f];
    }
    render() {
      const c = this.canvas.getContext('2d'); c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.clearRect(0, 0, this.W, this.H);
      const fog = (d) => Math.max(0.18, Math.min(1, 1.35 - (d - this.dist + 1) * 0.32));
      // quads (walls, floor), painter's order
      const qs = this.quads.map((q) => { const p = []; let dsum = 0; for (let i = 0; i < 12; i += 3) { const r = this.xf(q.v[i], q.v[i + 1], q.v[i + 2]); p.push(r); dsum += r[2]; } return { q, p, d: dsum / 4 }; }).sort((a, b) => b.d - a.d);
      for (const { q, p } of qs) { c.beginPath(); c.moveTo(p[0][0], p[0][1]); for (let i = 1; i < 4; i++) c.lineTo(p[i][0], p[i][1]); c.closePath(); if (q.fill) { c.fillStyle = q.fill; c.fill(); } if (q.stroke) { c.strokeStyle = q.stroke; c.lineWidth = q.lw || 1; c.stroke(); } }
      c.globalCompositeOperation = this.o.glow ? 'lighter' : 'source-over';
      for (const L of this.lines) {
        c.strokeStyle = L.color; c.lineWidth = L.width || 1; c.globalAlpha = L.alpha === undefined ? 1 : L.alpha; c.beginPath(); const v = L.v;
        if (L.strip) { for (let i = 0; i < v.length; i += 3) { const r = this.xf(v[i], v[i + 1], v[i + 2]); if (i) c.lineTo(r[0], r[1]); else c.moveTo(r[0], r[1]); } }
        else { for (let i = 0; i < v.length; i += 6) { const a = this.xf(v[i], v[i + 1], v[i + 2]), b = this.xf(v[i + 3], v[i + 4], v[i + 5]); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); } }
        c.stroke();
      }
      c.globalAlpha = 1; const proj = [];
      for (const P of this.points) {
        const v = P.v; const n = v.length / 3; const pr = new Array(n);
        for (let i = 0; i < n; i++) { const r = this.xf(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]); pr[i] = r; const col = P.colors ? P.colors[i] : P.color; const sz = (P.sizes ? P.sizes[i] : P.size || 3) * Math.max(0.5, Math.min(2.2, r[3] / 180)); if (!col) continue; c.globalAlpha = fog(r[2]) * (P.alpha === undefined ? 1 : P.alpha); const sp = sprite(col, 16); c.drawImage(sp, r[0] - sz * 2, r[1] - sz * 2, sz * 4, sz * 4); }
        proj.push(pr);
      }
      this.proj = proj; c.globalAlpha = 1;
      for (const cm of this.comets) {
        const v = cm.v; const n = v.length / 3; if (n < 2) continue; const head = cm.t * (n - 1); const tail = cm.tail || 8;
        for (let k = 0; k < tail; k++) { const pos = head - k * 0.6; if (pos < 0) break; const i = Math.floor(pos), f = pos - i, j = Math.min(n - 1, i + 1); const x = v[i * 3] + (v[j * 3] - v[i * 3]) * f, y = v[i * 3 + 1] + (v[j * 3 + 1] - v[i * 3 + 1]) * f, z = v[i * 3 + 2] + (v[j * 3 + 2] - v[i * 3 + 2]) * f; const r = this.xf(x, y, z); const sz = (cm.size || 4) * (1 - k / tail) * Math.max(0.6, Math.min(2, r[3] / 180)); c.globalAlpha = (1 - k / tail) * fog(r[2]); c.drawImage(sprite(cm.color, 16), r[0] - sz * 2, r[1] - sz * 2, sz * 4, sz * 4); }
      }
      c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
      if (this.labels.length) { c.font = '600 12px ' + (getComputedStyle(document.body).fontFamily || 'sans-serif'); for (const lb of this.labels) { const r = this.xf(lb.x, lb.y, lb.z); c.fillStyle = lb.bg || 'rgba(8,12,28,0.82)'; const w = c.measureText(lb.text).width + 12; c.fillRect(r[0] + 8, r[1] - 20, w, 18); c.fillStyle = lb.color || '#fff'; c.fillText(lb.text, r[0] + 14, r[1] - 7); } }
    }
    pick(px, py) { if (!this.proj || !this.proj.length) return -1; const pr = this.proj[this.o.pickLayer || 0]; if (!pr) return -1; let best = -1, bd = 196; pr.forEach((r, i) => { if (!r) return; const d = (r[0] - px) ** 2 + (r[1] - py) ** 2; if (d < bd) { bd = d; best = i; } }); return best; }
  }
  window.Scene3D = Scene3D;
})();
