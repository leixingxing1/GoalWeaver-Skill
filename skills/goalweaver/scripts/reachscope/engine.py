"""ReachScope analysis engine - reference implementation (numpy only).

Input  : observations (N, D), optional actions (N, A), episode starts/ends.
Output : a JSON-serialisable report (schema 1) that the web front end renders.

Design notes (see web "方法说明" page for the long version):
* Everything is computed on standardised states, reduced with PCA (<=16 dims),
  or on an explicit "goal space" (e.g. x-y, like OGBench's oraclerep variants).
* States are vector-quantised with k-means; the directed cluster-transition
  graph is the backbone for reachability, horizon, stitching and directedness.
* Single-trajectory reachability S(i, j) = some single episode visits i and
  later j.  Stitch depth = BFS over S, i.e. the minimum number of trajectory
  segments needed to get from i to j.  OGBench's "stitch" datasets are exactly
  the case where this depth is > 1 for most pairs.
"""
from __future__ import annotations

import base64
import math
import time

import numpy as np

ENGINE_VERSION = "1.0.0"
SCHEMA = 1


# ----------------------------------------------------------------------------- helpers

def _r(x, nd=4):
    """Round for compact JSON; maps NaN/inf to None."""
    if x is None:
        return None
    try:
        xf = float(x)
    except (TypeError, ValueError):
        return x
    if not math.isfinite(xf):
        return None
    if xf == 0:
        return 0.0
    mag = int(math.floor(math.log10(abs(xf))))
    return round(xf, max(0, nd - 1 - mag))


def _wquantile(values, weights, qs):
    if len(values) == 0:
        return [None for _ in qs]
    o = np.argsort(values, kind="stable")
    v = values[o]
    w = weights[o].astype(np.float64)
    c = np.cumsum(w)
    tot = c[-1]
    if tot <= 0:
        return [None for _ in qs]
    out = []
    for q in qs:
        k = int(np.searchsorted(c, q * tot, side="left"))
        out.append(float(v[min(k, len(v) - 1)]))
    return out


def _bfs_all(adj_f32: np.ndarray, max_levels: int = 30000) -> np.ndarray:
    """All-pairs BFS hop counts on a dense 0/1 adjacency matrix (K x K); -1 = unreachable."""
    K = adj_f32.shape[0]
    H = np.full((K, K), -1, dtype=np.int32)
    np.fill_diagonal(H, 0)
    reached = np.eye(K, dtype=bool)
    frontier = reached.copy()
    d = 0
    while frontier.any() and d < max_levels:
        d += 1
        nxt = (frontier.astype(np.float32) @ adj_f32) > 0
        nxt &= ~reached
        if not nxt.any():
            break
        H[nxt] = d
        reached |= nxt
        frontier = nxt
    return H


def _assign(X, C, chunk=65536):
    cc = (C * C).sum(1)
    lab = np.empty(len(X), dtype=np.int32)
    dmin = np.empty(len(X), dtype=np.float32)
    for s in range(0, len(X), chunk):
        x = X[s:s + chunk]
        d = cc[None, :] - 2.0 * (x @ C.T)
        j = d.argmin(1)
        lab[s:s + chunk] = j
        dmin[s:s + chunk] = d[np.arange(len(x)), j] + (x * x).sum(1)
    return lab, np.maximum(dmin, 0)


def _kmeans(X, K, rng, iters=25, sample=20000):
    n = len(X)
    S = X[rng.choice(n, min(n, sample), replace=False)].astype(np.float64)
    m = len(S)
    C = np.empty((K, X.shape[1]), dtype=np.float64)
    C[0] = S[rng.integers(m)]
    d2 = ((S - C[0]) ** 2).sum(1)
    for k in range(1, K):
        tot = d2.sum()
        i = rng.choice(m, p=d2 / tot) if tot > 1e-12 else rng.integers(m)
        C[k] = S[i]
        d2 = np.minimum(d2, ((S - C[k]) ** 2).sum(1))
    prev = None
    for _ in range(iters):
        lab, dist = _assign(S, C)
        cnt = np.bincount(lab, minlength=K).astype(np.float64)
        newC = np.zeros_like(C)
        for j in range(S.shape[1]):
            newC[:, j] = np.bincount(lab, weights=S[:, j], minlength=K)
        empty = cnt == 0
        newC[~empty] /= cnt[~empty, None]
        if empty.any():  # re-seed empty clusters at the worst-fit points
            far = np.argsort(-dist)[: int(empty.sum())]
            newC[empty] = S[far]
        C = newC
        if prev is not None and (lab != prev).mean() < 0.002:
            break
        prev = lab
    return C


def _bits_b64(mat_bool: np.ndarray) -> str:
    return base64.b64encode(np.packbits(mat_bool.astype(np.uint8).ravel(), bitorder="little").tobytes()).decode()


def _nn_excluding(Q, R, q_ep, r_ep, chunk=256):
    """Index (into R) of each query's nearest neighbour from a *different* episode."""
    rr = (R * R).sum(1)
    out = np.empty(len(Q), dtype=np.int64)
    for s in range(0, len(Q), chunk):
        q = Q[s:s + chunk]
        d = rr[None, :] - 2.0 * (q @ R.T)
        d[q_ep[s:s + chunk, None] == r_ep[None, :]] = np.inf
        out[s:s + chunk] = d.argmin(1)
    return out


# ----------------------------------------------------------------------------- main entry


def _absolute_action_pairs(obs, act, nan_rows, a_mu, a_sd, max_rows=200000):
    """Detect absolute position-target actions.

    Returns [(action_dim, state_dim), ...] when at least 80% of the live action dimensions track a
    state dimension one-to-one (correlation >= 0.95, slope 0.7-1.4), as in LeRobot / ALOHA leader-follower
    recordings where action = leader joint positions and observation.state = follower joint positions.
    Otherwise returns [].
    """
    N, D = obs.shape
    A = act.shape[1]
    live = [j for j in range(A) if a_sd[j] > 1e-9]
    if not live or A > D:
        return []
    ok = np.where(~nan_rows)[0]
    ok = ok[:: max(1, len(ok) // max_rows)]
    S = obs[ok].astype(np.float64)
    Ac = act[ok].astype(np.float64)
    s_mu, s_sd = S.mean(0), S.std(0)
    Sz = (S - s_mu) / np.maximum(s_sd, 1e-12)
    pairs, used = [], set()
    for j in live:
        az = (Ac[:, j] - Ac[:, j].mean()) / max(Ac[:, j].std(), 1e-12)
        c = (az[:, None] * Sz).mean(0)
        c[s_sd <= 1e-9] = -1.0
        i = int(np.argmax(c))
        slope = c[i] * Ac[:, j].std() / max(s_sd[i], 1e-12)
        if c[i] >= 0.95 and 0.7 <= slope <= 1.4 and i not in used:
            pairs.append((j, i))
            used.add(i)
    return pairs if len(pairs) >= max(1, math.ceil(0.8 * len(live))) else []


def analyze(data: dict, options: dict | None = None, progress=None) -> dict:
    """Run the full health check.

    data   : {"observations": (N,D), "actions": (N,A)|None, "starts": (E,), "ends": (E,),
              "name": str, "meta": {...}}
    options: map_dims, goal_dims, seed, k_clusters, max_rows (episode sampling cap)
    """
    t_start = time.time()
    opt = dict(options or {})
    prog = progress or (lambda f, s, m="": None)
    seed = int(opt.get("seed", 0))
    rng = np.random.default_rng(seed)
    timing = {}

    obs = np.asarray(data["observations"])
    if obs.ndim != 2:
        raise ValueError(f"observations 需要是二维 (N, D) 数组，当前形状 {obs.shape}")
    act = data.get("actions")
    act = None if act is None else np.asarray(act)
    if act is not None and act.ndim == 1:
        act = act[:, None]
    starts = np.asarray(data["starts"], dtype=np.int64)
    ends = np.asarray(data["ends"], dtype=np.int64)
    meta = dict(data.get("meta") or {})
    name = data.get("name", "dataset")

    N_total, E_total = len(obs), len(starts)
    sampled = None
    max_rows = int(opt.get("max_rows", 0) or 0)
    if max_rows and N_total > max_rows:
        lens0 = ends - starts
        order = rng.permutation(E_total)
        keep, tot = [], 0
        for e in order:
            if tot >= max_rows:
                break
            keep.append(e)
            tot += int(lens0[e])
        keep = np.sort(np.array(keep))
        idx = np.concatenate([np.arange(starts[e], ends[e]) for e in keep])
        obs = obs[idx]
        act = act[idx] if act is not None else None
        lens = lens0[keep]
        ends = np.cumsum(lens)
        starts = ends - lens
        sampled = {"episodes_kept": int(len(keep)), "episodes_total": int(E_total),
                   "rows_kept": int(len(idx)), "rows_total": int(N_total),
                   "original_episode_ids": keep.tolist() if len(keep) <= 200000 else None}
    else:
        keep = None

    obs = obs.astype(np.float32, copy=False)
    N, D = obs.shape
    E = len(starts)
    A = 0 if act is None else act.shape[1]
    if act is not None:
        act = act.astype(np.float32, copy=False)
    lens = (ends - starts).astype(np.int64)
    ep_id = np.repeat(np.arange(E), lens)
    is_last = np.zeros(N, dtype=bool)
    is_last[ends - 1] = True
    is_first = np.zeros(N, dtype=bool)
    is_first[starts] = True
    valid = ~is_last  # transition t -> t+1 stays inside the episode
    prog(0.04, "integrity", "检查数值完整性")

    # ------------------------------------------------------------------ integrity: finite values, dead dims
    t0 = time.time()
    obs_bad = ~np.isfinite(obs).all(1)
    act_bad = (~np.isfinite(act).all(1)) if act is not None else np.zeros(N, bool)
    nan_rows = obs_bad | act_bad
    if nan_rows.any():
        col_med = np.nanmedian(np.where(np.isfinite(obs), obs, np.nan), axis=0)
        col_med = np.where(np.isfinite(col_med), col_med, 0.0)
        obs = np.where(np.isfinite(obs), obs, col_med[None, :]).astype(np.float32)
        if act is not None:
            a_med = np.nanmedian(np.where(np.isfinite(act), act, np.nan), axis=0)
            a_med = np.where(np.isfinite(a_med), a_med, 0.0)
            act = np.where(np.isfinite(act), act, a_med[None, :]).astype(np.float32)
    good_rows = ~nan_rows
    mean = obs[good_rows].mean(0) if good_rows.any() else obs.mean(0)
    std = obs[good_rows].std(0) if good_rows.any() else obs.std(0)
    rngs = obs.max(0) - obs.min(0)
    dead = (rngs <= 1e-9 * np.maximum(1.0, np.abs(mean))) | (std < 1e-9)
    live = np.where(~dead)[0]
    if len(live) == 0:
        raise ValueError("所有观测维度都是常数，无法分析")
    Z = ((obs[:, live] - mean[live]) / np.maximum(std[live], 1e-6)).astype(np.float32)

    # ------------------------------------------------------------------ PCA features
    sub = Z[rng.choice(N, min(N, 50000), replace=False)].astype(np.float64)
    sub -= sub.mean(0)
    C = sub.T @ sub / max(1, len(sub) - 1)
    w, V = np.linalg.eigh(C)
    o = np.argsort(w)[::-1]
    w, V = np.clip(w[o], 0, None), V[:, o]
    cum = np.cumsum(w) / max(w.sum(), 1e-12)
    k_pca = int(np.searchsorted(cum, 0.95) + 1)
    k_pca = max(min(2, len(live)), min(k_pca, 16, len(live)))
    F = (Z @ V[:, :k_pca]).astype(np.float32)
    pca_info = {"k": k_pca, "explained": _r(cum[k_pca - 1]),
                "var_ratio": [_r(x) for x in (w[:k_pca] / max(w.sum(), 1e-12))]}

    goal_dims = opt.get("goal_dims") or meta.get("goal_dims")
    goal_dims = [int(g) for g in goal_dims if 0 <= int(g) < D and not dead[int(g)]] if goal_dims else []
    if goal_dims:
        G = ((obs[:, goal_dims] - mean[goal_dims]) / np.maximum(std[goal_dims], 1e-6)).astype(np.float32)
        goal_space = {"type": "dims", "dims": goal_dims}
    else:
        G = np.ascontiguousarray(F[:, :min(k_pca, 10)])
        goal_space = {"type": "pca", "k": int(G.shape[1])}
    map_dims = opt.get("map_dims") or meta.get("map_dims")
    if map_dims and len(map_dims) == 2 and all(0 <= int(m) < D for m in map_dims):
        M = obs[:, [int(map_dims[0]), int(map_dims[1])]].astype(np.float32)
        map_space = {"type": "dims", "dims": [int(map_dims[0]), int(map_dims[1])]}
    else:
        M = np.stack([F[:, 0], F[:, 1] if F.shape[1] > 1 else np.zeros(N, np.float32)], 1)
        map_space = {"type": "pca"}
    timing["prep"] = time.time() - t0

    # ------------------------------------------------------------------ steps, idle, jumps
    prog(0.12, "integrity", "检测空转、尖刺与跳变")
    t0 = time.time()
    sn = np.zeros(N, dtype=np.float32)
    vi = np.where(valid)[0]
    sn[vi] = np.linalg.norm(F[vi + 1] - F[vi], axis=1)
    svalid = sn[vi]
    nz = svalid[svalid > 0]
    med_step = float(np.median(nz)) if len(nz) else 0.0
    q99 = float(np.quantile(svalid, 0.99)) if len(svalid) else 0.0
    idle_eps = max(0.02 * med_step, 1e-7)
    idle = np.zeros(N, dtype=bool)
    idle[vi] = svalid < idle_eps
    # per-dimension jump thresholds: a smooth dimension (position) can reveal a teleport or a
    # glitch even when another dimension (noisy velocity) changes a lot every step
    Dl = Z.shape[1]
    vs = vi if len(vi) <= 200000 else np.sort(rng.choice(vi, 200000, replace=False))
    adz_s = np.abs(Z[vs + 1] - Z[vs]) if len(vs) else np.zeros((1, Dl), np.float32)
    q99d = np.quantile(adz_s, 0.99, axis=0)
    medd = np.array([float(np.median(c[c > 0])) if (c > 0).any() else 0.0 for c in adz_s.T])
    thr_d = np.maximum(np.maximum(5.0 * q99d, 25.0 * medd), 1e-6).astype(np.float32)
    js = np.zeros(N, dtype=np.float32)
    for s0 in range(0, len(vi), 262144):
        ch_ = vi[s0:s0 + 262144]
        js[ch_] = (np.abs(Z[ch_ + 1] - Z[ch_]) / thr_d).max(1)
    jump_thr = 1.0
    jump_t = vi[js[vi] > 1.0]

    spike_rows = []
    consumed = set()
    nonspike_jumps = []
    for t in jump_t:
        if t in consumed:
            continue
        if valid[t + 1] and float((np.abs(Z[t + 2] - Z[t]) / thr_d).max()) < 0.5:
            spike_rows.append(int(t + 1))
            consumed.add(int(t + 1))
        else:
            nonspike_jumps.append(int(t))
    spike_rows = np.array(spike_rows, dtype=np.int64)
    bad_rows = nan_rows.copy()
    bad_rows[spike_rows] = True
    timing["steps"] = time.time() - t0

    # ------------------------------------------------------------------ clustering
    prog(0.2, "graph", "状态量化（k-means）")
    t0 = time.time()
    train_rows = np.where(~bad_rows)[0]
    n_eff = len(train_rows)
    K = opt.get("k_clusters") or int(round(math.sqrt(max(n_eff, 1)) / 1.5))
    K = int(max(32, min(400, K, max(32, n_eff // 5))))
    Cg = _kmeans(G[train_rows], K, rng)
    lab, d2 = _assign(G, Cg.astype(np.float32))
    counts = np.bincount(lab[~bad_rows], minlength=K).astype(np.int64)
    p = counts / max(counts.sum(), 1)
    rep_row = np.full(K, -1, dtype=np.int64)
    order = np.lexsort((d2, lab))
    first = np.r_[True, lab[order][1:] != lab[order][:-1]]
    for r in order[first]:
        if not bad_rows[r] and rep_row[lab[r]] < 0:
            rep_row[lab[r]] = r
    for k in np.where(rep_row < 0)[0]:
        cand = np.where(lab == k)[0]
        rep_row[k] = cand[0] if len(cand) else 0
    timing["kmeans"] = time.time() - t0

    # ------------------------------------------------------------------ classify non-spike jumps
    start_cnt = np.bincount(lab[starts], minlength=K)
    end_cnt = np.bincount(lab[ends - 1], minlength=K)
    jumps = [(t, int(lab[t]), int(lab[t + 1])) for t in nonspike_jumps]
    src_counts = {}
    for t, s, dd in jumps:
        src_counts.setdefault(s, []).append((t, dd))
    env_jumps, breaks, isolated = [], [], []
    stochastic_sources = []
    start_density = start_cnt / np.maximum(counts, 1)
    base_density = E / max(N, 1)
    Mc = np.zeros((K, 2), dtype=np.float64)
    for j in range(2):
        Mc[:, j] = np.bincount(lab[~bad_rows], weights=M[~bad_rows, j], minlength=K) / np.maximum(counts, 1)
    if src_counts:
        cd = np.sqrt(np.maximum(((Cg[:, None, :] - Cg[None, :, :]) ** 2).sum(-1), 0))
        np.fill_diagonal(cd, np.inf)
        cent_nn = float(np.median(cd.min(1)))
        np.fill_diagonal(cd, 0)
    for s, lst in src_counts.items():
        if len(lst) >= 3:
            env_jumps.extend(t for t, _ in lst)
            dests = np.array([dd for _, dd in lst])
            groups = []  # greedy grouping of far-apart destination clusters
            for dd in dests:
                for g in groups:
                    if cd[dd, g[0]] < 3.0 * cent_nn:
                        g.append(dd)
                        break
                else:
                    groups.append([dd])
            shares = sorted([len(g) / len(dests) for g in groups], reverse=True)
            major = [sh for sh in shares if sh >= 0.15]
            stochastic_sources.append({
                "cluster": int(s), "jumps": len(lst), "destinations": len(groups),
                "major_destinations": len(major), "shares": [_r(x, 3) for x in shares[:6]],
                "stochastic": len(major) >= 2, "x": _r(Mc[s, 0]), "y": _r(Mc[s, 1]),
                "dest_xy": [[_r(Mc[g[0], 0]), _r(Mc[g[0], 1])] for g in groups[:6]],
            })
        else:
            for t, dd in lst:
                if start_density[dd] >= 3.0 * base_density and start_cnt[dd] >= 2:
                    breaks.append(t)
                else:
                    isolated.append(t)
    env_jump_set = set(env_jumps)
    cut_after = np.zeros(N, dtype=bool)          # split between t and t+1
    cut_after[np.array(breaks + isolated, dtype=np.int64)] = True

    # ------------------------------------------------------------------ graph edges
    prog(0.32, "graph", "构建状态转移图")
    t0 = time.time()
    near_bad = bad_rows.copy()
    tr = vi[(~bad_rows[vi]) & (~bad_rows[vi + 1]) & (~cut_after[vi])]
    ch = tr[lab[tr] != lab[tr + 1]]
    n_change = len(ch)
    tau = len(tr) / max(n_change, 1)
    keys = lab[ch].astype(np.int64) * K + lab[ch + 1]
    uk, inv, w_e = np.unique(keys, return_inverse=True, return_counts=True)
    pair = np.unique(np.stack([inv, ep_id[ch]], 1), axis=0)
    eps_per_edge = np.bincount(pair[:, 0], minlength=len(uk))
    rep_ep = np.zeros(len(uk), dtype=np.int64)
    rep_ep[pair[::-1, 0]] = pair[::-1, 1]
    env_edge = np.zeros(len(uk), dtype=bool)
    if env_jump_set:
        ej = np.array(sorted(env_jump_set), dtype=np.int64)
        ej = ej[(~bad_rows[ej]) & (~bad_rows[ej + 1])]
        ek = lab[ej].astype(np.int64) * K + lab[ej + 1]
        env_edge[np.isin(uk, ek)] = True
    esrc, edst = (uk // K).astype(np.int64), (uk % K).astype(np.int64)
    Adj = np.zeros((K, K), dtype=np.float32)
    Adj[esrc, edst] = 1.0
    outdeg = (Adj > 0).sum(1)
    uniq_owner = pair[np.isin(pair[:, 0], np.where(eps_per_edge == 1)[0])]
    ep_unique_edges = np.bincount(uniq_owner[:, 1], minlength=E)

    prog(0.4, "graph", "计算全对可达性")
    H = _bfs_all(Adj)
    R = H >= 0
    pp = np.outer(p, p)
    reach_w = float((pp * R).sum())
    off = ~np.eye(K, dtype=bool)
    reach_off = float((pp * (R & off)).sum()) / max(float((pp * off).sum()), 1e-12)
    mutual = R & R.T
    comp = -np.ones(K, dtype=np.int64)
    nc = 0
    for i in range(K):
        if comp[i] < 0:
            comp[mutual[i]] = nc
            nc += 1
    comp_w = np.bincount(comp, weights=p, minlength=nc)
    giant = int(comp_w.argmax())
    cross = comp[esrc] != comp[edst]
    has_out = np.zeros(nc, bool)
    has_in = np.zeros(nc, bool)
    has_out[comp[esrc[cross]]] = True
    has_in[comp[edst[cross]]] = True
    traps = []  # regions you can enter but never leave (sink components with incoming edges)
    for c in np.argsort(-comp_w):
        if nc < 2 or has_out[c] or not has_in[c] or comp_w[c] < 0.008 or (c == giant and comp_w[c] >= 0.9):
            continue
        mem = np.where(comp == c)[0]
        wx = float((Mc[mem, 0] * p[mem]).sum() / max(p[mem].sum(), 1e-12))
        wy = float((Mc[mem, 1] * p[mem]).sum() / max(p[mem].sum(), 1e-12))
        traps.append({"weight": _r(comp_w[c]), "clusters": int(len(mem)), "x": _r(wx), "y": _r(wy),
                      "is_largest": bool(c == giant), "comp": int(c)})
        if len(traps) >= 8:
            break
    sources = [int(c) for c in range(nc) if not has_in[c] and c != giant and comp_w[c] >= 0.003]
    timing["graph"] = time.time() - t0

    # ------------------------------------------------------------------ horizon
    ii, jj = np.where(R & off)
    hw = pp[ii, jj]
    hv = H[ii, jj].astype(np.float64)
    hq = _wquantile(hv, hw, [0.25, 0.5, 0.9, 1.0]) if len(hv) else [None] * 4
    hop_hist = np.bincount(np.minimum(H[R & off], 199), weights=pp[R & off], minlength=200)
    hop_hist = hop_hist / max(hop_hist.sum(), 1e-12)

    # ------------------------------------------------------------------ single-trajectory reach & stitch depth
    prog(0.5, "stitch", "计算拼接深度")
    t0 = time.time()
    S = np.zeros((K, K), dtype=bool)
    seg_id = np.cumsum(np.r_[0, cut_after[:-1].astype(np.int64)]) + ep_id * 0  # pseudo-episode id
    seg_id = seg_id + np.cumsum(is_first.astype(np.int64)) * (N + 1)
    keep_rows = ~bad_rows
    rows = np.where(keep_rows)[0]
    sid = seg_id[rows]
    bnd = np.r_[0, np.where(np.diff(sid) != 0)[0] + 1, len(rows)]
    labs_rows = lab[rows]
    n_pseudo = len(bnd) - 1
    seg_unique = []
    for a, b in zip(bnd[:-1], bnd[1:]):
        seq = labs_rows[a:b]
        if len(seq) < 2:
            continue
        keepm = np.r_[True, seq[1:] != seq[:-1]]
        seq = seq[keepm]
        u, fo = np.unique(seq, return_index=True)
        ur, lo_r = np.unique(seq[::-1], return_index=True)
        lo = len(seq) - 1 - lo_r
        S[np.ix_(u, u)] |= fo[:, None] < lo[None, :]
        seg_unique.append(len(u))
    np.fill_diagonal(S, False)
    Gd = _bfs_all(S.astype(np.float32), max_levels=64)
    Rs = Gd >= 0
    mask = Rs & off
    depth_w = np.zeros(5)
    if mask.any():
        dv = np.minimum(Gd[mask], 4)
        depth_w = np.bincount(dv, weights=pp[mask], minlength=5)
    tot_w = float((pp * off).sum())
    depth_frac = depth_w / max(tot_w, 1e-12)
    reach_pairs_w = float(depth_w.sum())
    necessity = 1.0 - (depth_w[1] / reach_pairs_w) if reach_pairs_w > 0 else 0.0
    timing["stitch"] = time.time() - t0

    # ------------------------------------------------------------------ directedness
    prog(0.58, "behavior", "评估运动目的性")
    t0 = time.time()
    W = int(min(400, max(8, round(8 * tau))))
    bad_cum = np.cumsum(np.r_[0, (bad_rows | cut_after).astype(np.int64)])
    cand = np.where(valid)[0]
    cand = cand[cand + W < N]
    cand = cand[(ep_id[cand] == ep_id[np.minimum(cand + W, N - 1)])]
    cand = cand[(bad_cum[cand + W + 1] - bad_cum[cand]) == 0]
    dir_vals = np.array([])
    ep_dir = np.full(E, np.nan)
    if len(cand):
        if len(cand) > 30000:
            cand = np.sort(rng.choice(cand, 30000, replace=False))
        hh = H[lab[cand], lab[cand + W]].astype(np.float64)
        ok = hh >= 0
        dir_vals = np.clip(hh[ok] / (W / tau), 0, 1.5)
        ce = ep_id[cand[ok]]
        if len(ce):
            o2 = np.argsort(ce, kind="stable")
            ce_s, dv_s = ce[o2], dir_vals[o2]
            b2 = np.r_[0, np.where(np.diff(ce_s) != 0)[0] + 1, len(ce_s)]
            for a, b in zip(b2[:-1], b2[1:]):
                ep_dir[ce_s[a]] = float(np.median(dv_s[a:b]))
    dir_median = float(np.median(dir_vals)) if len(dir_vals) else None
    dir_hist = np.histogram(dir_vals, bins=15, range=(0, 1.5))[0].tolist() if len(dir_vals) else [0] * 15
    timing["directedness"] = time.time() - t0

    # ------------------------------------------------------------------ coverage
    prog(0.64, "coverage", "评估覆盖度")
    t0 = time.time()
    pz = p[p > 0]
    entropy_norm = float(-(pz * np.log(pz)).sum() / math.log(K)) if K > 1 else 0.0
    eff_regions = float(np.exp(-(pz * np.log(pz)).sum()))
    branching = float((outdeg * p).sum())

    def _ent_norm(cnts, n_items):
        c = cnts[cnts > 0].astype(np.float64)
        if c.sum() <= 0 or min(n_items, K) <= 1:
            return 0.0
        q = c / c.sum()
        return float(-(q * np.log(q)).sum() / math.log(min(n_items, K)))

    end_div = _ent_norm(end_cnt, E)
    start_div = _ent_norm(start_cnt, E)
    # Many robot recordings return to a rest pose, so every episode "ends" in the same place. When most
    # episodes end near where they started, judge task diversity at each episode's farthest point instead.
    returns_to_rest, task_end_div = False, None
    if E >= 10 and end_div < 0.25:
        far_rows, back = [], 0
        for e in range(E):
            a0, b0 = int(starts[e]), int(ends[e])
            if b0 - a0 < 2:
                continue
            dd = np.sqrt(((G[a0:b0] - G[a0]) ** 2).sum(1))
            j = int(np.argmax(dd))
            far_rows.append(a0 + j)
            if dd[j] > 1e-6 and dd[-1] < 0.25 * dd[j]:
                back += 1
        if far_rows and back >= 0.6 * len(far_rows):
            returns_to_rest = True
            task_end_div = _ent_norm(np.bincount(lab[np.array(far_rows)], minlength=K), E)
    end_div_eff = max(end_div, task_end_div) if returns_to_rest else end_div
    # coverage growth over edges (random episode order)
    ep_of_pair = pair[:, 1]
    order_e = rng.permutation(E)
    pos = np.empty(E, dtype=np.int64)
    pos[order_e] = np.arange(E)
    first_seen = np.full(len(uk), E, dtype=np.int64)
    np.minimum.at(first_seen, pair[:, 0], pos[ep_of_pair])
    growth = []
    for f in np.linspace(0.1, 1.0, 10):
        cut = int(math.ceil(f * E))
        growth.append([_r(f, 3), _r(float((first_seen < cut).mean()) if len(uk) else 0.0, 4)])
    half = float((first_seen < int(math.ceil(0.5 * E))).mean()) if len(uk) else 1.0
    last10 = 1.0 - float((first_seen < int(math.ceil(0.9 * E))).mean()) if len(uk) else 0.0
    timing["coverage"] = time.time() - t0

    # ------------------------------------------------------------------ action / dynamics statistics (kNN)
    prog(0.72, "dynamics", "动作多样性与马尔可夫性检验")
    t0 = time.time()
    act_info = None
    markov = None
    drr = None
    align = None
    smooth = None
    if act is not None and A > 0:
        a_good = act[~nan_rows]
        amin, amax = a_good.min(0), a_good.max(0)
        normalized = bool(np.all(np.abs(a_good) <= 1.0 + 1e-6))
        binary_dims = []
        if normalized:
            sat = float((np.abs(a_good) >= 0.999).any(1).mean())
        else:
            span = np.maximum(amax - amin, 1e-9)
            at_edge = (np.abs(a_good - amin) <= 1e-6 * span) | (np.abs(a_good - amax) <= 1e-6 * span)
            binary = at_edge.mean(0) > 0.6  # gripper-like open / close channels sit at their limits by design
            binary_dims = [int(k) for k in np.where(binary)[0]]
            sat = float(at_edge[:, ~binary].any(1).mean()) if (~binary).any() else 0.0
        a_mu, a_sd = a_good.mean(0), a_good.std(0)
        # Absolute position targets (LeRobot leader-follower arms, joint-position control): the action
        # is "where to go", not "how to move", so the dynamics tests run on the tracking command a_t - s_t.
        abs_pairs = _absolute_action_pairs(obs, act, nan_rows, a_mu, a_sd)
        act_dyn = act
        if abs_pairs:
            act_dyn = act.astype(np.float32, copy=True)
            for j, i in abs_pairs:
                act_dyn[:, j] = act[:, j] - obs[:, i]
        d_good = act_dyn[~nan_rows]
        d_mu, d_sd = d_good.mean(0), d_good.std(0)
        alive_a = d_sd > 1e-9
        As = ((act_dyn[:, alive_a] - d_mu[alive_a]) / d_sd[alive_a]).astype(np.float32)
        Aa = As.shape[1]
        act_info = {"dims": A, "live_dims": int(Aa), "normalized_pm1": normalized, "saturation": _r(sat),
                    "min": [_r(x) for x in amin], "max": [_r(x) for x in amax],
                    "mean": [_r(x) for x in a_mu], "std": [_r(x) for x in a_sd],
                    "kind": "absolute" if abs_pairs else "relative", "binary_dims": binary_dims,
                    "absolute_pairs": [[int(j), int(i)] for j, i in abs_pairs] if abs_pairs else []}
        if Aa > 0:
            # smoothness
            vt = vi[(~bad_rows[vi]) & (~bad_rows[vi + 1])]
            da = As[vt + 1] - As[vt]
            hf = float((da * da).sum(1).mean() / max(2.0 * (As[vt] * As[vt]).sum(1).mean(), 1e-12))
            smooth = {"hf_ratio": _r(hf), "smoothness": _r(max(0.0, 1.0 - min(1.0, hf)))}
            # kNN statistics
            h = int(opt.get("markov_h") or min(10, max(3, round(tau))))
            okr = (~bad_rows) & (~cut_after)
            cand = np.where(valid & ~is_first)[0]
            cand = cand[cand + h < N]
            cand = cand[ep_id[cand + h] == ep_id[cand]]
            cand = cand[okr[cand] & okr[cand - 1] & okr[np.minimum(cand + 1, N - 1)] & okr[cand + h] & ~idle[cand]]
            cut_cum = np.cumsum(np.r_[0, cut_after.astype(np.int64)])
            cand = cand[(cut_cum[cand + h] - cut_cum[cand - 1]) == 0] if len(cand) else cand
            if len(cand) >= 400:
                perm = rng.permutation(cand)
                nq = min(2000, len(perm) // 3)
                qi, ri = perm[:nq], perm[nq:nq + 12000]
                ks = min(8, k_pca)
                sF = F[:, :ks] / math.sqrt(ks)
                aS = As / math.sqrt(Aa)
                qe, re_ = ep_id[qi], ep_id[ri]
                if len(np.unique(re_)) > 1:
                    def feat(rows_, parts):
                        return np.concatenate([pt(rows_) for pt in parts], 1).astype(np.float32)

                    P_s = lambda r: sF[r]
                    P_g = lambda r: sF[r + h]
                    P_ap = lambda r: aS[r - 1]
                    P_a = lambda r: aS[r]
                    rand_j = rng.integers(len(ri), size=len(qi))
                    # action diversity at a state
                    nn = _nn_excluding(feat(qi, [P_s]), feat(ri, [P_s]), qe, re_)
                    valid_nn = qe != re_[nn]
                    e_s = float(((As[qi] - As[ri[nn]]) ** 2).sum(1)[valid_nn].mean())
                    e_rand = float(((As[qi] - As[ri[rand_j]]) ** 2).sum(1).mean())
                    arr = math.sqrt(e_s / max(e_rand, 1e-12))
                    act_info["state_conditional_diversity"] = _r(arr)
                    # hindsight-goal-conditioned Markov test
                    nn1 = _nn_excluding(feat(qi, [P_s, P_g]), feat(ri, [P_s, P_g]), qe, re_)
                    nn2 = _nn_excluding(feat(qi, [P_s, P_g, P_ap]), feat(ri, [P_s, P_g, P_ap]), qe, re_)
                    e1 = float(((As[qi] - As[ri[nn1]]) ** 2).sum(1).mean())
                    e2 = float(((As[qi] - As[ri[nn2]]) ** 2).sum(1).mean())
                    gain = 1.0 - e2 / max(e1, 1e-12)
                    markov = {"gain": _r(gain), "err_sg": _r(e1), "err_sga": _r(e2), "goal_offset": h,
                              "queries": int(len(qi)), "applicable": bool(arr >= 0.05)}
                    # dynamics predictability
                    nn3 = _nn_excluding(feat(qi, [P_s, P_a]), feat(ri, [P_s, P_a]), qe, re_)
                    dsq = F[qi + 1] - F[qi]
                    dsn = F[ri[nn3] + 1] - F[ri[nn3]]
                    dsr = F[ri[rand_j] + 1] - F[ri[rand_j]]
                    ed = float(((dsq - dsn) ** 2).sum(1).mean())
                    er = float(((dsq - dsr) ** 2).sum(1).mean())
                    drr = _r(math.sqrt(ed / max(er, 1e-12)))
            # action -> state-change alignment (effect lag)
            cand2 = np.where(valid & ~is_first)[0]
            cand2 = cand2[cand2 + 4 < N]
            cand2 = cand2[ep_id[cand2 + 4] == ep_id[cand2]]
            cand2 = cand2[ep_id[cand2 - 1] == ep_id[cand2]]
            okc = ~(bad_rows | cut_after)
            cand2 = cand2[okc[cand2 - 1] & okc[cand2] & okc[cand2 + 1] & okc[cand2 + 2] & okc[cand2 + 3] & okc[cand2 + 4]]
            if len(cand2) >= 300:
                if len(cand2) > 20000:
                    cand2 = rng.choice(cand2, 20000, replace=False)
                at = As[cand2]
                a_prev = As[cand2 - 1]  # control: with smooth actions (teleoperation), a_t alone also "explains" past changes
                ks2 = min(12, k_pca)
                gains = []
                for e_ in range(0, 5):
                    # change from s_{t+e-1} to s_{t+e}
                    y = F[cand2 + e_, :ks2] - F[cand2 + e_ - 1, :ks2]
                    prev = F[cand2 + e_ - 1, :ks2]
                    Xb = np.concatenate([prev, a_prev, np.ones((len(cand2), 1), np.float32)], 1)
                    Xf = np.concatenate([at, Xb], 1)
                    yc = y - y.mean(0)
                    sst = float((yc * yc).sum())
                    rb = y - Xb @ np.linalg.lstsq(Xb, y, rcond=None)[0]
                    rf = y - Xf @ np.linalg.lstsq(Xf, y, rcond=None)[0]
                    r2b = 1 - float((rb * rb).sum()) / max(sst, 1e-12)
                    r2f = 1 - float((rf * rf).sum()) / max(sst, 1e-12)
                    gains.append(max(0.0, r2f - r2b))
                best = int(np.argmax(gains))
                srt = sorted(gains, reverse=True)
                align = {"effect_gain": [_r(g) for g in gains], "best_effect_step": best,
                         "margin": _r(srt[0] - srt[1]) if len(srt) > 1 else None,
                         "explained": _r(srt[0])}
    timing["dynamics"] = time.time() - t0

    # ------------------------------------------------------------------ episodes
    prog(0.84, "episodes", "逐条 episode 体检")
    t0 = time.time()
    idle_cnt = np.bincount(ep_id[idle], minlength=E)
    nan_cnt = np.bincount(ep_id[nan_rows], minlength=E)
    spike_cnt = np.bincount(ep_id[spike_rows], minlength=E) if len(spike_rows) else np.zeros(E, int)
    br_cnt = np.bincount(ep_id[np.array(breaks, dtype=np.int64)], minlength=E) if breaks else np.zeros(E, int)
    iso_cnt = np.bincount(ep_id[np.array(isolated, dtype=np.int64)], minlength=E) if isolated else np.zeros(E, int)
    head_idle = np.zeros(E, int)
    tail_idle = np.zeros(E, int)
    mid_runs = []
    med_len = float(np.median(lens))
    min_mid = int(max(15, 0.05 * med_len))
    idle_runs_total = 0
    for e in range(E):
        a0, b0 = starts[e], ends[e] - 1  # transitions a0 .. b0-1
        if b0 <= a0:
            continue
        fl = idle[a0:b0]
        if not fl.any():
            continue
        dfl = np.diff(np.r_[0, fl.astype(np.int8), 0])
        rs, re2 = np.where(dfl == 1)[0], np.where(dfl == -1)[0]
        for s_, t_ in zip(rs, re2):
            L = int(t_ - s_)
            if s_ == 0:
                head_idle[e] = L
            elif t_ == len(fl):
                tail_idle[e] = L
            elif L >= min_mid:
                mid_runs.append([int(e), int(a0 + s_), L])
            idle_runs_total += 1
    uniq_vis = np.zeros(E, int)
    lab_ok = np.where(~bad_rows, lab, -1)
    for e in range(E):
        u = np.unique(lab_ok[starts[e]:ends[e]])
        uniq_vis[e] = int((u >= 0).sum())
    # exact duplicates via a coarse signature + full compare
    dup_of = np.full(E, -1, dtype=np.int64)
    sig = {}
    for e in range(E):
        L = int(lens[e])
        if L < 2:
            continue
        sel = starts[e] + np.linspace(0, L - 1, num=min(L, 12)).astype(np.int64)
        key = (L,) + tuple(np.round(obs[sel, :min(D, 6)].ravel(), 4).tolist())
        if key in sig:
            o_ = sig[key]
            if np.array_equal(obs[starts[e]:ends[e]], obs[starts[o_]:ends[o_]]):
                dup_of[e] = o_
                continue
        sig[key] = e
    # anomaly score
    feats = np.stack([np.log1p(lens), idle_cnt / np.maximum(lens - 1, 1),
                      np.nan_to_num(ep_dir, nan=np.nanmedian(ep_dir) if np.isfinite(ep_dir).any() else 0),
                      uniq_vis / np.maximum(lens, 1)], 1)
    med = np.median(feats, 0)
    mad = np.median(np.abs(feats - med), 0) * 1.4826
    zf = np.abs(feats - med) / np.maximum(mad, 1e-6 + 0.05 * np.abs(med))
    anomaly = zf.max(1)
    short_thr = int(max(3, round(0.1 * med_len)))
    verdict = []
    for e in range(E):
        if dup_of[e] >= 0:
            v = "drop"
        elif lens[e] < short_thr:
            v = "drop"
        elif nan_cnt[e] > 0 or spike_cnt[e] > 0 or br_cnt[e] > 0 or iso_cnt[e] > 0:
            v = "split"
        elif head_idle[e] >= 5 or tail_idle[e] >= 5:
            v = "trim"
        elif anomaly[e] > 5 or idle_cnt[e] / max(lens[e] - 1, 1) > 0.5:
            v = "review"
        else:
            v = "keep"
        verdict.append(v)
    timing["episodes"] = time.time() - t0

    # ------------------------------------------------------------------ scores & traits
    frac_nan_eps = float((nan_cnt > 0).mean())
    spike_rate = 1000.0 * len(spike_rows) / max(N, 1)
    break_frac = float(((br_cnt + iso_cnt) > 0).mean())
    dup_frac = float((dup_of >= 0).mean())
    idle_frac = float(idle[vi].mean()) if len(vi) else 0.0
    pen = {
        "nan": min(0.6, 1.5 * frac_nan_eps),
        "spikes": min(0.3, 0.1 * spike_rate),
        "breaks": min(0.3, break_frac),
        "duplicates": min(0.3, dup_frac * 2),
        "dead_dims": min(0.15, 0.03 * int(dead.sum())),
        "idle": min(0.3, max(0.0, idle_frac - 0.05)),
        "misalignment": 0.15 if (align and align["best_effect_step"] == 0 and (align["margin"] or 0) > 0.02) else 0.0,
    }
    integrity = 100.0 * float(np.prod([1 - v for v in pen.values()]))
    arr = act_info.get("state_conditional_diversity") if act_info else None
    arr_score = min(1.0, (arr or 0) / 0.5) if arr is not None else 0.5
    branch_score = min(1.0, max(0.0, (branching - 1.0) / 3.0))
    coverage = 100.0 * (0.3 * branch_score + 0.25 * arr_score + 0.25 * end_div_eff + 0.2 * entropy_norm)
    scc_share = float(comp_w[giant])
    reachability = 100.0 * (0.6 * reach_off + 0.4 * scc_share)
    dir_f = 1.0 if dir_median is None else min(1.0, max(0.4, dir_median / 0.5))
    anom_frac = float((anomaly > 5).mean())
    behavior = 100.0 * (1 - min(0.4, idle_frac)) * dir_f * (1 - min(0.3, anom_frac))
    overall = 0.25 * integrity + 0.3 * coverage + 0.3 * reachability + 0.15 * behavior
    caps = []
    narrow = bool((end_div_eff < 0.25 and E >= 10) or branching < 1.4 or (arr is not None and arr < 0.08 and end_div_eff < 0.5))
    domain = opt.get("domain") or meta.get("domain") or "other"
    if integrity < 60:
        caps.append(("integrity", 55.0))
    elif integrity < 70:
        caps.append(("integrity", 65.0))
    elif integrity < 80:
        caps.append(("integrity", 79.0))
    if frac_nan_eps > 0.05:
        caps.append(("nan", 70.0))
    if reach_off < 0.3:
        caps.append(("reach", 60.0))
    if narrow:
        caps.append(("narrow", 50.0))
    if domain == "navigation" and dir_median is not None and dir_median < 0.35:
        caps.append(("undirected", 78.0))
    applied = [c for c in caps if overall > c[1]]
    for _, cv in caps:
        overall = min(overall, cv)
    grade = "A" if overall >= 85 else "B" if overall >= 70 else "C" if overall >= 55 else "D"

    stoch = [s for s in stochastic_sources if s["stochastic"]]
    traits = {
        "stitch_heavy": _r(necessity),
        "directed": _r(dir_median),
        "narrow": narrow,
        "stochastic": bool(len(stoch) > 0),
        "non_markov": _r(markov["gain"]) if (markov and markov.get("applicable")) else None,
        "long_horizon": _r(hq[2] * tau if hq[2] is not None else None),
        "faulty": bool(integrity < 75),
        "idle_heavy": bool(idle_frac > 0.15),
        "traps": bool(len(traps) > 0),
    }

    # ------------------------------------------------------------------ evaluation goals (OGBench-style 5 pairs)
    eval_goals = _pick_eval_goals(H, Gd, p, rep_row, tau, Mc, obs, rng)

    # ------------------------------------------------------------------ map payload
    prog(0.93, "report", "生成报告")
    xs, ys = M[~bad_rows, 0], M[~bad_rows, 1]
    x0, x1 = (float(np.quantile(xs, 0.001)), float(np.quantile(xs, 0.999))) if len(xs) else (0, 1)
    y0, y1 = (float(np.quantile(ys, 0.001)), float(np.quantile(ys, 0.999))) if len(ys) else (0, 1)
    if x1 - x0 < 1e-9:
        x1 = x0 + 1
    if y1 - y0 < 1e-9:
        y1 = y0 + 1
    padx, pady = 0.04 * (x1 - x0), 0.04 * (y1 - y0)
    x0, x1, y0, y1 = x0 - padx, x1 + padx, y0 - pady, y1 + pady
    GW = 72
    GH = int(max(24, min(96, round(GW * (y1 - y0) / (x1 - x0)))))
    hx = np.clip(((xs - x0) / (x1 - x0) * GW).astype(np.int64), 0, GW - 1)
    hy = np.clip(((ys - y0) / (y1 - y0) * GH).astype(np.int64), 0, GH - 1)
    heat = np.bincount(hy * GW + hx, minlength=GW * GH)
    n_poly = min(E, 240)
    poly_eps = np.unique(np.linspace(0, E - 1, n_poly).astype(np.int64)) if E else np.array([], int)
    polylines = []
    for e in poly_eps:
        rr_ = np.arange(starts[e], ends[e])
        rr_ = rr_[~bad_rows[rr_]]
        if len(rr_) < 2:
            continue
        sel = rr_[np.linspace(0, len(rr_) - 1, min(len(rr_), 64)).astype(np.int64)]
        polylines.append([int(e), [_r(v, 4) for v in M[sel].ravel()]])

    cloud = []
    for e in poly_eps[:70]:
        rr_ = np.arange(starts[e], ends[e])
        rr_ = rr_[~bad_rows[rr_]]
        if len(rr_) < 3:
            continue
        sel = rr_[np.linspace(0, len(rr_) - 1, min(len(rr_), 48)).astype(np.int64)]
        P3 = np.zeros((len(sel), 3), np.float32)
        P3[:, :min(3, F.shape[1])] = F[sel, :min(3, F.shape[1])]
        cloud.append([int(e), [_r(v, 4) for v in P3.ravel()]])
    nodes = [[_r(Mc[k, 0]), _r(Mc[k, 1]), int(counts[k]), int(start_cnt[k]), int(end_cnt[k]), int(comp[k]),
              int(outdeg[k])] for k in range(K)]
    edges = [[int(a), int(b), int(c), int(m), int(r_), int(ev)] for a, b, c, m, r_, ev in
             zip(esrc, edst, w_e, eps_per_edge, rep_ep, env_edge)]

    ep_rows = []
    for e in range(E):
        ep_rows.append([int(e), int(starts[e]), int(lens[e]), _r(idle_cnt[e] / max(lens[e] - 1, 1), 3),
                        int(head_idle[e]), int(tail_idle[e]), int(nan_cnt[e]), int(spike_cnt[e]),
                        int(br_cnt[e]), int(iso_cnt[e]), _r(ep_dir[e], 3), int(uniq_vis[e]),
                        int(ep_unique_edges[e]), int(dup_of[e]), _r(anomaly[e], 3), verdict[e]])

    report = {
        "schema": SCHEMA,
        "engine": {"name": "reachscope-py", "version": ENGINE_VERSION},
        "created": time.strftime("%Y-%m-%d %H:%M:%S"),
        "dataset": {
            "name": name, "format": meta.get("format", "array"), "n_rows": int(N), "n_episodes": int(E),
            "obs_dim": int(D), "act_dim": int(A), "sampled": sampled, "state_dims": meta.get("state_dims"),
            "domain": meta.get("domain"), "obs_type": meta.get("obs_type", "state"),
            "length": {"min": int(lens.min()), "median": _r(med_len), "max": int(lens.max()),
                       "hist": np.histogram(lens, bins=20)[0].tolist(),
                       "hist_range": [int(lens.min()), int(lens.max())]},
            "notes": meta.get("notes", []),
        },
        "space": {"pca": pca_info, "goal": goal_space, "map": map_space, "dead_dims": np.where(dead)[0].tolist(),
                  "live_dims": int(len(live)),
                  "map_proj": ({"live": live.tolist(), "mean": [_r(x, 6) for x in mean[live]],
                                "std": [_r(max(float(x), 1e-6), 6) for x in std[live]],
                                "v1": [_r(x, 6) for x in V[:, 0]],
                                "v2": [_r(x, 6) for x in (V[:, 1] if V.shape[1] > 1 else np.zeros(len(live)))]}
                               if map_space["type"] == "pca" else None)},
        "integrity": {
            "nan_rows": int(nan_rows.sum()), "nan_episodes": int((nan_cnt > 0).sum()),
            "spikes": int(len(spike_rows)), "breaks": len(breaks), "isolated_jumps": len(isolated),
            "env_jumps": len(env_jumps), "duplicates": int((dup_of >= 0).sum()),
            "short_episodes": int((lens < short_thr).sum()), "short_threshold": short_thr,
            "idle_fraction": _r(idle_frac), "idle_head_episodes": int((head_idle >= 5).sum()),
            "idle_tail_episodes": int((tail_idle >= 5).sum()), "idle_mid_runs": len(mid_runs),
            "median_step": _r(med_step), "jump_threshold": _r(jump_thr), "penalties": {k: _r(v) for k, v in pen.items()},
        },
        "coverage": {
            "k": K, "entropy": _r(entropy_norm), "effective_regions": _r(eff_regions), "branching": _r(branching),
            "end_diversity": _r(end_div), "start_diversity": _r(start_div), "growth": growth,
            "returns_to_rest": returns_to_rest, "task_end_diversity": _r(task_end_div),
            "half_data_share": _r(half), "last10_gain": _r(last10),
        },
        "actions": act_info,
        "dynamics": {"markov": markov, "predictability": drr, "smooth": smooth, "alignment": align,
                     "stochastic_sources": stochastic_sources[:12]},
        "graph": {
            "k": K, "tau": _r(tau), "edges": int(len(uk)), "reach": _r(reach_off), "reach_w": _r(reach_w),
            "scc_count": int(nc), "giant_share": _r(scc_share), "traps": traps, "sources": len(sources),
            "horizon_hops": {"p25": hq[0], "p50": hq[1], "p90": hq[2], "max": hq[3]},
            "horizon_steps": {"p25": _r(hq[0] * tau) if hq[0] is not None else None,
                              "p50": _r(hq[1] * tau) if hq[1] is not None else None,
                              "p90": _r(hq[2] * tau) if hq[2] is not None else None,
                              "max": _r(hq[3] * tau) if hq[3] is not None else None},
            "hop_hist": [_r(x, 3) for x in hop_hist[:120]],
            "stitch": {"necessity": _r(necessity), "depth": [_r(x) for x in depth_frac[1:]],
                       "unreachable": _r(1.0 - reach_off), "pseudo_episodes": int(n_pseudo)},
            "directedness": {"median": _r(dir_median), "window": W, "hist": dir_hist},
        },
        "scores": {"integrity": _r(integrity, 3), "coverage": _r(coverage, 3), "reachability": _r(reachability, 3),
                   "behavior": _r(behavior, 3), "overall": _r(overall, 3), "grade": grade,
                   "caps": [{"reason": c[0], "value": c[1]} for c in applied], "domain": domain},
        "traits": traits,
        "eval_goals": eval_goals,
        "map": {"bounds": [_r(x0), _r(x1), _r(y0), _r(y1)], "grid": [GW, GH], "heat": heat.tolist(),
                "nodes": nodes, "edges": edges, "polylines": polylines, "cloud": cloud,
                "single_reach_b64": _bits_b64(S), "layout": meta.get("layout")},
        "episodes": {
            "columns": ["id", "start", "len", "idle", "head_idle", "tail_idle", "nan", "spikes", "breaks",
                        "jumps", "directed", "regions", "unique_edges", "dup_of", "anomaly", "verdict"],
            "rows": ep_rows,
        },
        "defects": {
            "nan_rows": np.where(nan_rows)[0][:200000].tolist(),
            "spike_rows": spike_rows.tolist(),
            "breaks": [int(t) for t in breaks], "isolated": [int(t) for t in isolated],
            "env_jumps": [int(t) for t in sorted(env_jumps)][:5000],
            "mid_idle": mid_runs[:5000],
        },
        "timing": {k: _r(v, 3) for k, v in timing.items()},
    }
    report["timing"]["total"] = _r(time.time() - t_start, 3)
    prog(1.0, "done", "完成")
    return report


def _pick_eval_goals(H, Gd, p, rep_row, tau, Mc, obs, rng):
    K = len(p)
    off = ~np.eye(K, dtype=bool)
    R = (H >= 0) & off
    w = np.outer(p, p)
    ok = R & (w > 0) & (p[:, None] > 0.2 / K) & (p[None, :] > 0.2 / K)
    if not ok.any():
        ok = R & (w > 0)
    if not ok.any():
        return []
    ii, jj = np.where(ok)
    hv = H[ii, jj]
    gv = Gd[ii, jj]
    targets = [("短程", 0.25, None), ("中程", 0.5, None), ("长程", 0.9, None), ("需拼接", 0.75, 2), ("最远可达", 1.0, None)]
    out, used = [], set()
    for name, q, min_seg in targets:
        msk = np.ones(len(ii), bool)
        if min_seg is not None:
            msk &= gv >= min_seg
            if not msk.any():
                continue
        cand_h = hv[msk]
        tgt = np.quantile(cand_h, q)
        idx = np.where(msk)[0]
        dist = np.abs(cand_h - tgt).astype(np.float64)
        dist += rng.random(len(dist)) * 0.01
        for c in idx[np.argsort(dist)][:50]:
            if (ii[c], jj[c]) in used:
                continue
            used.add((ii[c], jj[c]))
            s, g = int(rep_row[ii[c]]), int(rep_row[jj[c]])
            out.append({"name": name, "start_row": s, "goal_row": g, "start_cluster": int(ii[c]),
                        "goal_cluster": int(jj[c]), "hops": int(hv[c]), "est_steps": _r(hv[c] * tau),
                        "segments": int(gv[c]), "start_xy": [_r(Mc[ii[c], 0]), _r(Mc[ii[c], 1])],
                        "goal_xy": [_r(Mc[jj[c], 0]), _r(Mc[jj[c], 1])],
                        "start_state": [_r(v, 5) for v in obs[s].tolist()],
                        "goal_state": [_r(v, 5) for v in obs[g].tolist()]})
            break
    return out


# ----------------------------------------------------------------------------- cleaning (shared semantics with the web UI)

def clean_segments(report: dict, rules: dict) -> list[tuple[int, int]]:
    """Turn a report + rule switches into kept row segments [(a, b), ...] (b exclusive).

    Mirrors buildCleanPlan() in the web front end.
    """
    cols = report["episodes"]["columns"]
    ci = {c: i for i, c in enumerate(cols)}
    rows = report["episodes"]["rows"]
    d = report["defects"]
    remove = set()
    if rules.get("drop_nan", True):
        remove.update(d["nan_rows"])
    if rules.get("drop_spikes", True):
        remove.update(d["spike_rows"])
    cuts = set()
    if rules.get("split_breaks", True):
        cuts.update(d["breaks"])
    if rules.get("split_jumps", True):
        cuts.update(d["isolated"])
    frozen = {}
    if rules.get("cut_frozen", True):
        for e, a, L in d["mid_idle"]:
            frozen.setdefault(e, []).append((a, L))
    min_len = int(rules.get("min_len", 10))
    segs = []
    for r in rows:
        e, s0, L = r[ci["id"]], r[ci["start"]], r[ci["len"]]
        if rules.get("drop_duplicates", True) and r[ci["dup_of"]] >= 0:
            continue
        a, b = s0, s0 + L
        if rules.get("trim_idle", True):
            a += r[ci["head_idle"]]
            b -= r[ci["tail_idle"]]
        drop_rows = set()
        for fa, fL in frozen.get(e, []):
            drop_rows.update(range(fa + 1, fa + fL + 1))
        cur = a
        for t in range(a, b):
            if t in remove or t in drop_rows:
                if t > cur:
                    segs.append((cur, t))
                cur = t + 1
            elif t in cuts and t + 1 <= b:
                segs.append((cur, t + 1))
                cur = t + 1
        if b > cur:
            segs.append((cur, b))
    return [(a, b) for a, b in segs if b - a >= min_len]
