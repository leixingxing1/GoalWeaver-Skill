/* ReachScope browser I/O: .npz/.zip (numpy), .csv, .json readers; .npz writer. No dependencies. */
(function (root) {
  'use strict';
  const RS = root.RS || (root.RS = {});
  const io = RS.io = {};

  const OBS_KEYS = ['observations', 'obs', 'observation', 'states', 'state'];
  const ACT_KEYS = ['actions', 'action', 'acts', 'act'];
  const ITEM = { f4: 4, f8: 8, f2: 2, u1: 1, i1: 1, b1: 1, i2: 2, u2: 2, i4: 4, u4: 4, i8: 8, u8: 8 };

  async function sliceBytes(file, a, b) { return new Uint8Array(await file.slice(a, b).arrayBuffer()); }
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 16777216;
  const u64 = (b, o) => u32(b, o) + u32(b, o + 4) * 4294967296;

  // ---------------------------------------------------------------- zip directory
  io.readZipDir = async function (file) {
    const size = file.size; const tailLen = Math.min(size, 65557 + 22 + 20);
    const tail = await sliceBytes(file, size - tailLen, size);
    let eo = -1; for (let i = tail.length - 22; i >= 0; i--) if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) { eo = i; break; }
    if (eo < 0) throw new Error('不是有效的 .npz/.zip 文件（找不到 ZIP 目录）');
    let nEntries = u16(tail, eo + 10), cdSize = u32(tail, eo + 12), cdOff = u32(tail, eo + 16);
    if (nEntries === 0xFFFF || cdSize === 0xFFFFFFFF || cdOff === 0xFFFFFFFF) {
      const lo = eo - 20; if (lo < 0 || u32(tail, lo) !== 0x07064b50) throw new Error('ZIP64 目录损坏');
      const z64off = u64(tail, lo + 8); const z = await sliceBytes(file, z64off, z64off + 56);
      if (u32(z, 0) !== 0x06064b50) throw new Error('ZIP64 目录损坏');
      nEntries = u64(z, 32); cdSize = u64(z, 40); cdOff = u64(z, 48);
    }
    const cd = await sliceBytes(file, cdOff, cdOff + cdSize); const entries = []; let o = 0;
    for (let n = 0; n < nEntries; n++) {
      if (u32(cd, o) !== 0x02014b50) throw new Error('ZIP 目录项损坏');
      const method = u16(cd, o + 10); let comp = u32(cd, o + 20), unc = u32(cd, o + 24);
      const nl = u16(cd, o + 28), xl = u16(cd, o + 30), cl = u16(cd, o + 32); let lho = u32(cd, o + 42);
      const name = new TextDecoder().decode(cd.subarray(o + 46, o + 46 + nl));
      let xo = o + 46 + nl; const xe = xo + xl;
      while (xo + 4 <= xe) { const id = u16(cd, xo), sz = u16(cd, xo + 2); if (id === 1) { let q = xo + 4; if (unc === 0xFFFFFFFF) { unc = u64(cd, q); q += 8; } if (comp === 0xFFFFFFFF) { comp = u64(cd, q); q += 8; } if (lho === 0xFFFFFFFF) { lho = u64(cd, q); q += 8; } } xo += 4 + sz; }
      entries.push({ name, method, comp, unc, lho });
      o += 46 + nl + xl + cl;
    }
    for (const e of entries) { const lh = await sliceBytes(file, e.lho, e.lho + 30); if (u32(lh, 0) !== 0x04034b50) throw new Error('ZIP 本地头损坏: ' + e.name); e.dataStart = e.lho + 30 + u16(lh, 26) + u16(lh, 28); }
    return entries;
  };

  function entryStream(file, e) {
    const raw = file.slice(e.dataStart, e.dataStart + e.comp).stream();
    if (e.method === 0) return raw;
    if (e.method === 8) { if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持 DecompressionStream，请使用新版 Chrome/Edge/Firefox/Safari，或用 np.savez（不压缩）保存'); return raw.pipeThrough(new DecompressionStream('deflate-raw')); }
    throw new Error('不支持的 ZIP 压缩方式: ' + e.method);
  }

  function parseNpyHeader(b) {
    if (!(b[0] === 0x93 && b[1] === 0x4e && b[2] === 0x55 && b[3] === 0x4d && b[4] === 0x50 && b[5] === 0x59)) throw new Error('不是 .npy 数组');
    const major = b[6]; const hl = major === 1 ? u16(b, 8) : u32(b, 8); const hs = major === 1 ? 10 : 12;
    if (b.length < hs + hl) return null;
    const txt = new TextDecoder('latin1').decode(b.subarray(hs, hs + hl));
    const descr = (txt.match(/'descr'\s*:\s*'([^']+)'/) || [])[1];
    const fortran = /'fortran_order'\s*:\s*True/.test(txt);
    const shapeTxt = (txt.match(/'shape'\s*:\s*\(([^)]*)\)/) || [])[1];
    if (!descr || shapeTxt === undefined) throw new Error('无法解析 .npy 头');
    const shape = shapeTxt.split(',').map(s => s.trim()).filter(Boolean).map(Number);
    const kind = descr.slice(1); const endian = descr[0];
    return { descr, kind, endian, fortran, shape, headerBytes: hs + hl, item: ITEM[kind] || 0 };
  }

  async function readHeader(file, e) {
    if (e.method === 0) { const b = await sliceBytes(file, e.dataStart, e.dataStart + Math.min(e.comp, 65536)); return parseNpyHeader(b); }
    const reader = entryStream(file, e).getReader(); let buf = new Uint8Array(0);
    try {
      while (true) { const { value, done } = await reader.read(); if (done) break; const nb = new Uint8Array(buf.length + value.length); nb.set(buf); nb.set(value, buf.length); buf = nb; if (buf.length >= 12) { const h = parseNpyHeader(buf); if (h) return h; } if (buf.length > 1 << 20) break; }
    } finally { try { await reader.cancel(); } catch (_) { /* ignore */ } }
    throw new Error('无法读取 .npy 头: ' + e.name);
  }

  // copy the bytes of the selected row ranges of one array
  async function readRows(file, e, h, ranges, onBytes) {
    const rowElems = h.shape.slice(1).reduce((a, b) => a * b, 1); const rowBytes = rowElems * h.item;
    const total = ranges.reduce((s, [a, b]) => s + (b - a), 0); const out = new Uint8Array(total * rowBytes);
    const outOff = []; let acc = 0; for (const [a, b] of ranges) { outOff.push(acc); acc += (b - a) * rowBytes; }
    if (e.method === 0) {
      for (let i = 0; i < ranges.length; i++) { const [a, b] = ranges[i]; const st = e.dataStart + h.headerBytes + a * rowBytes; out.set(await sliceBytes(file, st, st + (b - a) * rowBytes), outOff[i]); if (onBytes) onBytes((st - e.dataStart) / Math.max(e.comp, 1)); }
      return { bytes: out, rowElems, rows: total };
    }
    const reader = entryStream(file, e).getReader(); let pos = 0, ri = 0; const base = h.headerBytes;
    while (ri < ranges.length) {
      const { value, done } = await reader.read(); if (done) break;
      const cs = pos, ce = pos + value.length;
      while (ri < ranges.length) {
        const rs = base + ranges[ri][0] * rowBytes, re = base + ranges[ri][1] * rowBytes;
        if (re <= cs) { ri++; continue; }
        if (rs >= ce) break;
        const s = Math.max(rs, cs), t = Math.min(re, ce);
        out.set(value.subarray(s - cs, t - cs), outOff[ri] + (s - rs));
        if (t === re) ri++; else break;
      }
      pos = ce; if (onBytes) onBytes(pos / Math.max(e.unc, 1));
    }
    try { await reader.cancel(); } catch (_) { /* ignore */ }
    return { bytes: out, rowElems, rows: total };
  }

  function half2float(h) { const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff; if (e === 0) return s * Math.pow(2, -14) * (f / 1024); if (e === 31) return f ? NaN : s * Infinity; return s * Math.pow(2, e - 15) * (1 + f / 1024); }
  function toFloat32(bytes, h) {
    if (h.endian === '>') throw new Error('暂不支持大端序数组 (' + h.descr + ')');
    const buf = bytes.buffer, off = bytes.byteOffset, n = bytes.byteLength / h.item;
    switch (h.kind) {
      case 'f4': return new Float32Array(buf.slice(off, off + bytes.byteLength));
      case 'f8': return Float32Array.from(new Float64Array(buf.slice(off, off + bytes.byteLength)));
      case 'f2': { const u = new Uint16Array(buf.slice(off, off + bytes.byteLength)); const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = half2float(u[i]); return o; }
      case 'u1': case 'b1': return Float32Array.from(bytes);
      case 'i1': return Float32Array.from(new Int8Array(buf, off, n));
      case 'i2': return Float32Array.from(new Int16Array(buf.slice(off, off + bytes.byteLength)));
      case 'u2': return Float32Array.from(new Uint16Array(buf.slice(off, off + bytes.byteLength)));
      case 'i4': return Float32Array.from(new Int32Array(buf.slice(off, off + bytes.byteLength)));
      case 'u4': return Float32Array.from(new Uint32Array(buf.slice(off, off + bytes.byteLength)));
      case 'i8': { const v = new BigInt64Array(buf.slice(off, off + bytes.byteLength)); const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = Number(v[i]); return o; }
      case 'u8': { const v = new BigUint64Array(buf.slice(off, off + bytes.byteLength)); const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = Number(v[i]); return o; }
      default: throw new Error('不支持的数据类型: ' + h.descr);
    }
  }

  // ---------------------------------------------------------------- inspect
  io.inspect = async function (file) {
    const name = file.name || 'dataset'; const lower = name.toLowerCase();
    if (lower.endsWith('.npz') || lower.endsWith('.zip')) {
      const entries = (await io.readZipDir(file)).filter(e => e.name.endsWith('.npy'));
      if (!entries.length) throw new Error('压缩包里没有 .npy 数组');
      const arrays = [];
      for (const e of entries) { const h = await readHeader(file, e); arrays.push({ key: e.name.replace(/\.npy$/, '').replace(/^.*\//, ''), entry: e, header: h, shape: h.shape, dtype: h.descr, bytes: e.unc, compressed: e.method === 8 }); }
      return { kind: 'npz', name, arrays: arrays.map(a => ({ key: a.key, shape: a.shape, dtype: a.dtype, bytes: a.bytes, compressed: a.compressed })), guess: guessRoles(arrays), _arrays: arrays };
    }
    if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
      const head = await file.slice(0, 1 << 16).text(); const lines = head.split(/\r?\n/).filter(Boolean);
      const delim = [',', '\t', ';'].sort((a, b) => lines[0].split(b).length - lines[0].split(a).length)[0];
      const cols = lines[0].split(delim).map(s => s.trim().replace(/^"|"$/g, ''));
      return { kind: 'csv', name, delim, columns: cols, guess: guessCsv(cols) };
    }
    if (lower.endsWith('.json')) return { kind: 'json', name, guess: {} };
    throw new Error('暂不支持这种文件。浏览器模式支持 .npz / .zip(npy) / .csv / .json；HDF5、Parquet、LeRobot 请用服务器模式');
  };

  function guessRoles(arrays) {
    const keys = arrays.map(a => a.key); const pick = (cands) => cands.find(k => keys.includes(k)) || null;
    const N = (arrays.find(a => OBS_KEYS.includes(a.key)) || arrays[0]).shape[0];
    let obs = pick(OBS_KEYS); const act = pick(ACT_KEYS);
    let note = null; const obsA = arrays.find(a => a.key === obs);
    if (obsA && obsA.shape.length > 2) { if (keys.includes('qpos')) { note = '观测是图像（' + obsA.shape.join('×') + '），用 qpos 作为状态代理'; obs = 'qpos'; } else note = '观测是图像，浏览器模式无法分析；请提供低维状态（如 qpos）或使用服务器模式'; }
    let boundary = { type: 'single' };
    if (keys.includes('terminals') && keys.includes('timeouts')) boundary = { type: 'flags', keys: ['terminals', 'timeouts'] };
    else if (keys.includes('terminals')) boundary = { type: 'flags', keys: ['terminals'] };
    else if (keys.includes('dones')) boundary = { type: 'flags', keys: ['dones'] };
    else if (keys.includes('episode_ends')) boundary = { type: 'ends', key: 'episode_ends' };
    else if (keys.includes('episode_index')) boundary = { type: 'index', key: 'episode_index' };
    else if (keys.includes('episode_lengths') || keys.includes('path_lengths')) boundary = { type: 'lengths', key: keys.includes('episode_lengths') ? 'episode_lengths' : 'path_lengths' };
    const skip = new Set([obs, act, 'terminals', 'timeouts', 'dones', 'episode_ends', 'episode_index', 'episode_lengths', 'path_lengths', 'next_observations', 'observations']);
    const extras = arrays.filter(a => !skip.has(a.key) && a.shape[0] === N && a.shape.length <= 2 && a.header.item).map(a => a.key);
    const ogb = keys.includes('terminals') && !keys.includes('timeouts') && keys.includes('observations');
    return { obs, act, boundary, extras, note, n_rows: N, ogbench_like: ogb, d4rl_like: keys.includes('timeouts') };
  }
  function guessCsv(cols) {
    const lc = cols.map(c => c.toLowerCase()); const roles = {};
    cols.forEach((c, i) => { const l = lc[i];
      if (['episode', 'episode_index', 'episode_id', 'ep', 'traj', 'trajectory', 'traj_id'].includes(l)) roles[c] = 'episode';
      else if (['t', 'step', 'frame_index', 'timestep', 'time', 'timestamp', 'index'].includes(l)) roles[c] = 'ignore';
      else if (/^(act|action|a)[_.\[]?\d*/.test(l) && !/^(ang|acc)/.test(l)) roles[c] = 'action';
      else if (['done', 'terminal', 'terminals', 'dones'].includes(l)) roles[c] = 'terminal';
      else roles[c] = 'state'; });
    return { roles };
  }

  // ---------------------------------------------------------------- load
  io.load = async function (file, insp, spec, progress = () => {}) {
    if (insp.kind === 'npz') return loadNpz(file, insp, spec, progress);
    if (insp.kind === 'csv') return loadCsv(file, insp, spec, progress);
    if (insp.kind === 'json') return loadJson(file, spec, progress);
    throw new Error('未知格式');
  };

  function boundariesFrom(N, spec, arrs) {
    let ends = [];
    const b = spec.boundary || { type: 'single' };
    if (b.type === 'flags') { const f = new Uint8Array(N); for (const k of b.keys) { const a = arrs[k]; for (let i = 0; i < N; i++) if (a[i] > 0.5) f[i] = 1; } for (let i = 0; i < N; i++) if (f[i]) ends.push(i + 1); }
    else if (b.type === 'ends') { ends = Array.from(arrs[b.key], v => Math.round(v)).filter(v => v > 0 && v <= N); }
    else if (b.type === 'lengths') { let s = 0; for (const v of arrs[b.key]) { s += Math.round(v); if (s <= N) ends.push(s); } }
    else if (b.type === 'index') { const a = arrs[b.key]; for (let i = 1; i < N; i++) if (a[i] !== a[i - 1]) ends.push(i); }
    else if (b.type === 'fixed') { const L = Math.max(2, b.length | 0); for (let s = L; s < N; s += L) ends.push(s); }
    ends = Array.from(new Set(ends)).sort((a, c) => a - c);
    if (!ends.length || ends[ends.length - 1] !== N) ends.push(N);
    const starts = [0].concat(ends.slice(0, -1));
    return { starts, ends };
  }
  function sampleEpisodes(starts, ends, maxRows, seed) {
    const E = starts.length; let N = ends[E - 1]; if (!maxRows || N <= maxRows) return { ranges: [[0, N]], keep: null };
    const rng = new RS.Mulberry32(seed || 99); const order = rng.shuffle(Array.from({ length: E }, (_, i) => i)); const keep = []; let tot = 0;
    for (const e of order) { if (tot >= maxRows) break; keep.push(e); tot += ends[e] - starts[e]; }
    keep.sort((a, b) => a - b); const ranges = [];
    for (const e of keep) { const a = starts[e], b = ends[e]; if (ranges.length && ranges[ranges.length - 1][1] === a) ranges[ranges.length - 1][1] = b; else ranges.push([a, b]); }
    return { ranges, keep };
  }

  async function loadNpz(file, insp, spec, progress) {
    const byKey = Object.fromEntries(insp._arrays.map(a => [a.key, a]));
    const obsA = byKey[spec.obs]; if (!obsA) throw new Error('请选择观测（状态）数组');
    if (obsA.shape.length > 2) throw new Error('观测数组是图像，浏览器模式只分析低维状态。请改选 qpos 等状态数组，或使用服务器模式');
    const N = obsA.shape[0]; const smallKeys = [];
    const b = spec.boundary || { type: 'single' };
    if (b.type === 'flags') smallKeys.push(...b.keys); else if (b.key) smallKeys.push(b.key);
    const arrs = {};
    for (const k of smallKeys) { const a = byKey[k]; if (!a) throw new Error('找不到数组 ' + k); progress(0.02, '读取 ' + k); const r = await readRows(file, a.entry, a.header, [[0, a.shape[0]]]); arrs[k] = toFloat32(r.bytes, a.header); }
    const bd = boundariesFrom(N, spec, arrs);
    const samp = sampleEpisodes(bd.starts, bd.ends, spec.max_rows, spec.seed);
    const remap = () => { // starts/ends in the sampled coordinates
      if (!samp.keep) return { starts: Int32Array.from(bd.starts), ends: Int32Array.from(bd.ends) };
      const s = [], e = []; let o = 0; for (const k of samp.keep) { const L = bd.ends[k] - bd.starts[k]; s.push(o); o += L; e.push(o); } return { starts: Int32Array.from(s), ends: Int32Array.from(e) };
    };
    const { starts, ends } = remap();
    const want = [['obs', spec.obs]]; if (spec.act) want.push(['act', spec.act]);
    for (const k of (spec.extras || [])) want.push(['x:' + k, k]);
    const out = {}; let wi = 0;
    for (const [role, key] of want) {
      const a = byKey[key]; if (!a) continue; if (a.shape[0] !== N) { if (role === 'act') throw new Error('动作数组行数与观测不一致'); continue; }
      const r = await readRows(file, a.entry, a.header, samp.ranges, (f) => progress(0.05 + 0.9 * (wi + Math.min(1, f)) / want.length, '读取 ' + key));
      if (role.startsWith('x:')) out[role] = { bytes: r.bytes, header: a.header, cols: r.rowElems, key };
      else out[role] = { data: toFloat32(r.bytes, a.header), cols: r.rowElems };
      wi++;
    }
    const n = out.obs.data.length / out.obs.cols;
    const extras = {}; for (const [role, v] of Object.entries(out)) if (role.startsWith('x:')) extras[v.key] = { raw: v.bytes, descr: v.header.descr, shape: v.header.shape, cols: v.cols, item: v.header.item };
    const notes = []; if (insp.guess.note) notes.push(insp.guess.note);
    if (obsA.header.kind === 'f8') notes.push('观测为 float64，分析时转为 float32');
    return { name: file.name.replace(/\.(npz|zip)$/i, ''), obs: out.obs.data, N: n, D: out.obs.cols, act: out.act ? out.act.data : null, A: out.act ? out.act.cols : 0, starts, ends,
      meta: { format: 'npz', notes, source_rows: N, source_episodes: bd.starts.length, boundary: b.type },
      sampled: samp.keep ? { episodes_kept: samp.keep.length, episodes_total: bd.starts.length, rows_kept: n, rows_total: N, original_episode_ids: samp.keep.length <= 200000 ? samp.keep : null, original_starts: samp.keep.length <= 200000 ? samp.keep.map(k => bd.starts[k]) : null } : null,
      rawExtras: extras };
  }

  async function loadCsv(file, insp, spec, progress) {
    progress(0.05, '读取 CSV'); const text = await file.text(); const lines = text.split(/\r?\n/); const delim = insp.delim; const cols = insp.columns;
    const roles = spec.roles || insp.guess.roles; const sIdx = [], aIdx = []; let epIdx = -1, termIdx = -1;
    cols.forEach((c, i) => { const r = roles[c]; if (r === 'state') sIdx.push(i); else if (r === 'action') aIdx.push(i); else if (r === 'episode') epIdx = i; else if (r === 'terminal') termIdx = i; });
    if (!sIdx.length) throw new Error('至少需要一列状态');
    const rows = []; for (let i = 1; i < lines.length; i++) if (lines[i].trim()) rows.push(i);
    const N = rows.length, D = sIdx.length, A = aIdx.length; const obs = new Float32Array(N * D), act = A ? new Float32Array(N * A) : null; const ep = new Float64Array(N), term = new Float32Array(N);
    for (let n = 0; n < N; n++) { const f = lines[rows[n]].split(delim); for (let j = 0; j < D; j++) obs[n * D + j] = parseFloat(f[sIdx[j]]); for (let j = 0; j < A; j++) act[n * A + j] = parseFloat(f[aIdx[j]]); if (epIdx >= 0) { const v = f[epIdx]; ep[n] = isNaN(+v) ? hashStr(v) : +v; } if (termIdx >= 0) term[n] = parseFloat(f[termIdx]) > 0.5 || f[termIdx] === 'True' || f[termIdx] === 'true' ? 1 : 0; if ((n & 32767) === 0) progress(0.05 + 0.9 * n / N, '解析 CSV'); }
    const b = epIdx >= 0 ? { type: 'index', key: 'ep' } : termIdx >= 0 ? { type: 'flags', keys: ['t'] } : (spec.boundary && spec.boundary.type === 'fixed' ? spec.boundary : { type: 'single' });
    const bd = boundariesFrom(N, { boundary: b }, { ep, t: term });
    return { name: file.name.replace(/\.(csv|tsv|txt)$/i, ''), obs, N, D, act, A, starts: Int32Array.from(bd.starts), ends: Int32Array.from(bd.ends), meta: { format: 'csv', state_dims: sIdx.map(i => cols[i]), notes: [] }, sampled: null, rawExtras: {} };
  }
  function hashStr(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

  async function loadJson(file, spec, progress) {
    progress(0.1, '读取 JSON'); const j = JSON.parse(await file.text());
    let eps = null;
    if (Array.isArray(j)) eps = j; else if (j.episodes) eps = j.episodes;
    const obsRows = [], actRows = [], ends = [];
    if (eps) { for (const e of eps) { const o = e.observations || e.obs || e.states; const a = e.actions || e.act || null; if (!o) continue; for (let t = 0; t < o.length; t++) { obsRows.push([].concat(o[t])); if (a) actRows.push([].concat(a[t] !== undefined ? a[t] : a[a.length - 1])); } ends.push(obsRows.length); } }
    else { const o = j.observations || j.obs || j.states; const a = j.actions || j.act; if (!o) throw new Error('JSON 里没有 observations'); o.forEach(r => obsRows.push([].concat(r))); if (a) a.forEach(r => actRows.push([].concat(r))); const term = j.terminals || j.dones; if (term) term.forEach((v, i) => { if (v) ends.push(i + 1); }); if (!ends.length || ends[ends.length - 1] !== obsRows.length) ends.push(obsRows.length); }
    const N = obsRows.length, D = obsRows[0].length, A = actRows.length === N ? actRows[0].length : 0;
    const obs = new Float32Array(N * D); obsRows.forEach((r, i) => obs.set(r, i * D)); let act = null; if (A) { act = new Float32Array(N * A); actRows.forEach((r, i) => act.set(r, i * A)); }
    const starts = [0].concat(ends.slice(0, -1));
    return { name: file.name.replace(/\.json$/i, ''), obs, N, D, act, A, starts: Int32Array.from(starts), ends: Int32Array.from(ends), meta: { format: 'json', notes: [] }, sampled: null, rawExtras: {} };
  }

  // ---------------------------------------------------------------- writers
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(bytes, crc = 0) { let c = (crc ^ 0xFFFFFFFF) >>> 0; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  io.npyBytes = function (typed, shape, descr) {
    const dict = "{'descr': '" + descr + "', 'fortran_order': False, 'shape': (" + shape.join(', ') + (shape.length === 1 ? ',' : '') + "), }";
    let hl = dict.length + 1; const pad = (64 - ((10 + hl) % 64)) % 64; const header = dict + ' '.repeat(pad) + '\n'; hl = header.length;
    const out = new Uint8Array(10 + hl + typed.byteLength); out.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0, hl & 255, hl >> 8]);
    for (let i = 0; i < hl; i++) out[10 + i] = header.charCodeAt(i);
    out.set(new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength), 10 + hl); return out;
  };
  io.zipStore = function (files) { // files: [{name, bytes}] -> Blob (stored, no compression)
    const parts = [], cds = []; let off = 0; const enc = new TextEncoder();
    for (const f of files) {
      const nm = enc.encode(f.name); const crc = crc32(f.bytes); const sz = f.bytes.length;
      const lh = new Uint8Array(30 + nm.length); const dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(8, 0, true); dv.setUint32(14, crc, true); dv.setUint32(18, sz, true); dv.setUint32(22, sz, true); dv.setUint16(26, nm.length, true); lh.set(nm, 30);
      const cd = new Uint8Array(46 + nm.length); const cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint32(16, crc, true); cv.setUint32(20, sz, true); cv.setUint32(24, sz, true); cv.setUint16(28, nm.length, true); cv.setUint32(42, off, true); cd.set(nm, 46);
      parts.push(lh, f.bytes); cds.push(cd); off += lh.length + sz;
    }
    let cdSize = 0; for (const c of cds) cdSize += c.length;
    const eo = new Uint8Array(22); const ev = new DataView(eo.buffer); ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, cdSize, true); ev.setUint32(16, off, true);
    return new Blob(parts.concat(cds, [eo]), { type: 'application/zip' });
  };
  io.buildNpz = function (data, segments) { // cleaned dataset -> Blob (npz layout, stored)
    const D = data.D, A = data.act ? data.A : 0; let n = 0; for (const [a, b] of segments) n += b - a;
    const obs = new Float32Array(n * D), act = A ? new Float32Array(n * A) : null, term = new Float32Array(n); let o = 0;
    for (const [a, b] of segments) { obs.set(data.obs.subarray(a * D, b * D), o * D); if (A) act.set(data.act.subarray(a * A, b * A), o * A); o += b - a; term[o - 1] = 1; }
    const files = [{ name: 'observations.npy', bytes: io.npyBytes(obs, [n, D], '<f4') }, { name: 'terminals.npy', bytes: io.npyBytes(term, [n], '<f4') }];
    if (A) files.push({ name: 'actions.npy', bytes: io.npyBytes(act, [n, A], '<f4') });
    for (const [k, v] of Object.entries(data.rawExtras || {})) { const rb = v.cols * v.item; const buf = new Uint8Array(n * rb); let q = 0; for (const [a, b] of segments) { buf.set(v.raw.subarray(a * rb, b * rb), q * rb); q += b - a; } const shape = [n].concat(v.shape.slice(1)); files.push({ name: k + '.npy', bytes: io.npyBytes(buf, shape, v.descr) }); }
    return io.zipStore(files);
  };
})(typeof self !== 'undefined' ? self : globalThis);
