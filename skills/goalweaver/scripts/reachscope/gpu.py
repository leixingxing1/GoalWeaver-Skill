"""GPU deep check (optional, needs PyTorch).

Trains a contrastive temporal-distance model f(s, g) = phi(s)^T psi(g) / sqrt(z) with InfoNCE on
(s_t, s_{t+k}) pairs, k ~ Geometric(1 - gamma) truncated at the episode end (the CRL recipe,
Eysenbach et al. 2022).  The learned similarity is then used to check, for every episode,
whether its states move monotonically towards its own final state ("progress consistency").
Failed, wandering or mislabelled demonstrations show up with low or negative consistency.
"""
from __future__ import annotations

import math
import time

import numpy as np


def available() -> dict | None:
    try:
        import torch
    except Exception:
        return None
    info = {"torch": torch.__version__, "cuda": bool(torch.cuda.is_available()), "devices": []}
    if info["cuda"]:
        for i in range(torch.cuda.device_count()):
            p = torch.cuda.get_device_properties(i)
            info["devices"].append({"id": i, "name": p.name, "mem_gb": round(p.total_memory / 2**30, 1)})
    return info


def spearman(a, b) -> float:
    a = np.asarray(a, dtype=np.float64)
    b = np.asarray(b, dtype=np.float64)
    if len(a) < 3:
        return float("nan")
    ra = np.argsort(np.argsort(a, kind="stable"), kind="stable").astype(np.float64)
    rb = np.argsort(np.argsort(b, kind="stable"), kind="stable").astype(np.float64)
    ra -= ra.mean()
    rb -= rb.mean()
    den = math.sqrt(float((ra * ra).sum() * (rb * rb).sum()))
    return float((ra * rb).sum() / den) if den > 0 else float("nan")


def deep_check(data: dict, device: str | None = None, steps: int | None = None, progress=None, seed: int = 0) -> dict:
    import torch
    import torch.nn as nn
    import torch.nn.functional as F

    prog = progress or (lambda f, s, m="": None)
    t0 = time.time()
    dev = torch.device(device or ("cuda" if torch.cuda.is_available() else "cpu"))
    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)

    obs = np.asarray(data["observations"], dtype=np.float32)
    starts = np.asarray(data["starts"], dtype=np.int64)
    ends = np.asarray(data["ends"], dtype=np.int64)
    finite = np.isfinite(obs).all(1)
    mu = obs[finite].mean(0)
    sd = obs[finite].std(0)
    live = sd > 1e-6
    X = (obs[:, live] - mu[live]) / sd[live]
    X = np.clip(np.nan_to_num(X, nan=0.0, posinf=0.0, neginf=0.0), -10, 10).astype(np.float32)
    N, D = X.shape
    E = len(starts)
    lens = ends - starts
    ep_id = np.repeat(np.arange(E), lens)
    last = (ends[ep_id] - 1).astype(np.int64)
    anchor_ok = (np.arange(N) < last) & finite

    perm = rng.permutation(E)
    n_val = int(0.1 * E) if E >= 10 else 0
    is_val = np.isin(ep_id, perm[:n_val]) if n_val else np.zeros(N, dtype=bool)
    train_idx = np.where(anchor_ok & ~is_val)[0]
    val_idx = np.where(anchor_ok & is_val)[0]
    if len(train_idx) < 512:
        raise RuntimeError("可用于训练的时间步太少（< 512）")

    Z = 64
    B = 1024 if dev.type == "cuda" else 256
    steps = int(steps or (4000 if dev.type == "cuda" else 600))
    gamma = 0.99

    class Enc(nn.Module):
        def __init__(self, d, h=512, z=Z):
            super().__init__()
            self.net = nn.Sequential(nn.Linear(d, h), nn.LayerNorm(h), nn.GELU(),
                                     nn.Linear(h, h), nn.LayerNorm(h), nn.GELU(), nn.Linear(h, z))

        def forward(self, x):
            return self.net(x)

    Xt = torch.from_numpy(X).to(dev)
    last_t = torch.from_numpy(last).to(dev)
    tr = torch.from_numpy(train_idx).to(dev)
    va = torch.from_numpy(val_idx).to(dev) if len(val_idx) >= B else None
    phi, psi = Enc(D).to(dev), Enc(D).to(dev)
    opt = torch.optim.Adam(list(phi.parameters()) + list(psi.parameters()), lr=3e-4)
    geo = torch.distributions.Geometric(probs=torch.tensor(1.0 - gamma, device=dev))
    labels = torch.arange(B, device=dev)

    def batch(pool):
        i = pool[torch.randint(len(pool), (B,), device=dev)]
        k = geo.sample((B,)).long() + 1
        j = torch.minimum(i + k, last_t[i])
        return Xt[i], Xt[j]

    def logits(s, g):
        return phi(s) @ psi(g).T / math.sqrt(Z)

    losses = []
    for it in range(steps):
        s, g = batch(tr)
        lg = logits(s, g)
        loss = 0.5 * (F.cross_entropy(lg, labels) + F.cross_entropy(lg.T, labels))
        opt.zero_grad(set_to_none=True)
        loss.backward()
        opt.step()
        if it % 100 == 0 or it == steps - 1:
            losses.append([it, round(float(loss.item()), 4)])
            prog(0.05 + 0.7 * it / steps, "deep", f"训练时间距离模型 {it}/{steps}，loss {loss.item():.3f}")

    phi.eval()
    psi.eval()

    def emb(net, rows):
        out = []
        with torch.no_grad():
            for a in range(0, len(rows), 65536):
                r = torch.from_numpy(np.asarray(rows[a:a + 65536], dtype=np.int64)).to(dev)
                out.append(net(Xt[r]).float().cpu().numpy())
        return np.concatenate(out) if out else np.zeros((0, Z), np.float32)

    with torch.no_grad():
        accs = []
        pool = va if va is not None else tr
        for _ in range(20):
            s, g = batch(pool)
            accs.append(float((logits(s, g).argmax(1) == labels).float().mean().item()))
    val_acc = float(np.mean(accs))

    # progress consistency: does similarity to the episode's own final state grow over time?
    prog(0.78, "deep", "逐条检查进度一致性")
    psi_end = emb(psi, ends - 1)
    rows_all, ep_all, pos_all = [], [], []
    for e in range(E):
        L = int(lens[e])
        if L < 5:
            continue
        loc = np.unique(np.linspace(0, L - 1, min(L, 200)).astype(np.int64))
        rows_all.append(starts[e] + loc)
        ep_all.append(np.full(len(loc), e))
        pos_all.append(loc)
    corr = np.full(E, np.nan)
    if rows_all:
        rows_all = np.concatenate(rows_all)
        ep_all = np.concatenate(ep_all)
        pos_all = np.concatenate(pos_all)
        f = (emb(phi, rows_all) * psi_end[ep_all]).sum(1) / math.sqrt(Z)
        bnd = np.r_[0, np.where(np.diff(ep_all) != 0)[0] + 1, len(ep_all)]
        for a, b in zip(bnd[:-1], bnd[1:]):
            corr[ep_all[a]] = spearman(pos_all[a:b], f[a:b])

    # time consistency: learned similarity should fall as the true time gap grows
    prog(0.9, "deep", "检查学到的时间距离")
    cand = np.where(anchor_ok)[0]
    n_pairs = int(min(20000, len(cand)))
    i = rng.choice(cand, n_pairs, replace=len(cand) < n_pairs)
    maxd = last[i] - i
    dlt = np.minimum((rng.random(n_pairs) * np.minimum(maxd, 400)).astype(np.int64) + 1, maxd)
    sim = (emb(phi, i) * emb(psi, i + dlt)).sum(1) / math.sqrt(Z)
    time_rho = spearman(-sim, dlt)

    # unusual endings: episodes whose final state embedding is far from other endings
    end_out = []
    if E >= 8:
        sel = np.arange(E) if E <= 5000 else rng.choice(E, 5000, replace=False)
        P = psi_end[sel]
        d2 = (P * P).sum(1)[:, None] - 2 * P @ P.T + (P * P).sum(1)[None, :]
        np.fill_diagonal(d2, np.inf)
        k = min(5, len(sel) - 1)
        score = np.sqrt(np.maximum(np.sort(d2, axis=1)[:, :k], 0)).mean(1)
        z = (score - np.median(score)) / (1.4826 * np.median(np.abs(score - np.median(score))) + 1e-9)
        top = np.argsort(-z)[:12]
        end_out = [[int(sel[t]), round(float(z[t]), 2)] for t in top if z[t] > 3]

    fin = corr[np.isfinite(corr)]
    hist = np.histogram(fin, bins=20, range=(-1, 1))[0].tolist() if len(fin) else [0] * 20
    prog(0.99, "deep", "深度体检完成")
    return {
        "device": (torch.cuda.get_device_name(dev) if dev.type == "cuda" else "CPU"),
        "steps": steps, "batch": B, "seconds": round(time.time() - t0, 1), "loss_curve": losses,
        "val_acc": round(val_acc, 4), "time_spearman": round(time_rho, 4) if math.isfinite(time_rho) else None,
        "progress_median": round(float(np.median(fin)), 4) if len(fin) else None,
        "progress_hist": hist,
        "episodes": [[int(e), round(float(c), 3)] for e, c in enumerate(corr) if np.isfinite(c)],
        "end_outliers": end_out,
    }
