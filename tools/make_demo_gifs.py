#!/usr/bin/env python3
"""Render the animations used in the README, the project page and the platform.

  # example animations from the built-in calibration data (no network needed)
  python tools/make_demo_gifs.py examples

  # real-scene animation: a real robot recording from the Hugging Face Hub, its camera
  # stream replayed next to GoalWeaver's diagnosis (needs network, see DEPLOY_zh-CN.md)
  python tools/make_demo_gifs.py real --source hf:lerobot/svla_so101_pickplace

Outputs (README / project page):  docs/assets/demo/*.gif
Outputs (platform cards):         web_src/assets/anim/*.webp  ->  python web_src/build.py

Requirements: numpy, matplotlib, pillow. For `real`: pandas, pyarrow, huggingface_hub and one video
decoder (PyAV `pip install av`, or the `ffmpeg` command, or opencv-python).
"""
from __future__ import annotations

import argparse
import io
import json
import math
import os
import shutil
import subprocess
import sys
from collections import deque

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "skills", "goalweaver", "scripts"))

import numpy as np  # noqa: E402
import matplotlib  # noqa: E402

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib import font_manager  # noqa: E402
from matplotlib.patches import FancyBboxPatch, Rectangle  # noqa: E402
from PIL import Image  # noqa: E402

import goalweaver as gw  # noqa: E402
from reachscope import demos, engine, loaders  # noqa: E402

DEMO_DIR = os.path.join(ROOT, "docs", "assets", "demo")
ANIM_DIR = os.path.join(ROOT, "web_src", "assets", "anim")

NIGHT, PANEL, LINE = "#070C1D", "#0E1634", "#24305A"
INK, MUTED, DIM = "#E6ECFF", "#AEB9DA", "#7F8DB5"
ACCENT, CYAN, PERI = "#5C74FF", "#6FE3E8", "#9FB1FF"
GOOD, WARN, BAD = "#5FD09C", "#F0B45A", "#FF7A92"
ISO = ["#8FA6FF", "#5FA8FF", "#3FD0E0", "#5BE0A0", "#B9E26A", "#F3D35E", "#FF9F5A"]
SEVC = {"bad": BAD, "warn": WARN, "info": CYAN, "good": GOOD}


# ----------------------------------------------------------------------------- fonts, text, output
def setup_fonts(lang):
    """Use a CJK font for Chinese labels; fall back to English when none is installed."""
    if lang != "zh":
        plt.rcParams["font.family"] = ["DejaVu Sans"]
        return "en"
    keys = ("notosanscjk", "sourcehansans", "wqy", "simhei", "msyh", "pingfang", "notosanssc", "droidsansfallback")
    for f in font_manager.findSystemFonts():
        low = os.path.basename(f).lower().replace("-", "").replace("_", "")
        if any(k in low for k in keys):
            try:
                font_manager.fontManager.addfont(f)
                name = font_manager.FontProperties(fname=f).get_name()
                plt.rcParams["font.family"] = [name, "DejaVu Sans"]
                plt.rcParams["axes.unicode_minus"] = False
                return "zh"
            except Exception:  # unreadable font file
                continue
    print("warning: no CJK font found (apt install fonts-noto-cjk); writing English labels instead", file=sys.stderr)
    plt.rcParams["font.family"] = ["DejaVu Sans"]
    return "en"


def tr(lang):
    return lambda en, zh: zh if lang == "zh" else en


def fig_image(fig):
    fig.canvas.draw()
    return Image.fromarray(np.asarray(fig.canvas.buffer_rgba())[..., :3].copy())


def save_gif(frames, path, fps, photo=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if photo:  # camera footage: a palette per frame keeps the colours
        pal = [f.convert("P", palette=Image.ADAPTIVE, colors=255, dither=Image.Dither.FLOYDSTEINBERG) for f in frames]
    else:  # rendered graphics: one shared palette, no dithering
        sample = Image.new("RGB", (frames[0].width, frames[0].height * 4))
        for i, k in enumerate(np.linspace(0, len(frames) - 1, 4).astype(int)):
            sample.paste(frames[k], (0, i * frames[0].height))
        ref = sample.quantize(colors=255, method=Image.Quantize.MEDIANCUT)
        pal = [f.quantize(palette=ref, dither=Image.Dither.NONE) for f in frames]
    pal[0].save(path, save_all=True, append_images=pal[1:], duration=int(1000 / fps), loop=0, optimize=False, disposal=1)
    print(f"wrote {os.path.relpath(path, ROOT)}  ({os.path.getsize(path) / 1e6:.1f} MB, {len(frames)} frames)")


def save_webp(frames, path, fps, quality=72):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    frames[0].save(path, format="WEBP", save_all=True, append_images=frames[1:], duration=int(1000 / fps), loop=0, quality=quality, method=4)
    print(f"wrote {os.path.relpath(path, ROOT)}  ({os.path.getsize(path) / 1e3:.0f} KB, {len(frames)} frames)")


def new_fig(w, h):
    fig = plt.figure(figsize=(w / 100, h / 100), dpi=100, facecolor=NIGHT)
    return fig


def chip(fig, x, y, text, color, alpha=1.0, size=10.5):
    fig.text(x, y, "  " + text + "  ", color=INK, fontsize=size, alpha=alpha, va="center", ha="left",
             bbox=dict(boxstyle="round,pad=0.35,rounding_size=0.6", fc=PANEL, ec=color, lw=1.3, alpha=alpha))


def brand(fig, lang, sub):
    t = fig.text(0.018, 0.955, "GoalWeaver", color=PERI, fontsize=13, fontweight="bold", va="center")
    bb = t.get_window_extent(renderer=fig.canvas.get_renderer())
    fig.text(bb.x1 / fig.bbox.width + 0.012, 0.955, sub, color=MUTED, fontsize=10.5, va="center")


# ----------------------------------------------------------------------------- report helpers
def run_engine(d, domain, opts=None):
    ends = np.where(d["terminals"] > 0)[0] + 1
    o = {"domain": domain}
    o.update(opts or {})
    data = {"observations": d["observations"], "actions": d["actions"], "starts": np.r_[0, ends[:-1]], "ends": ends, "meta": d["meta"], "name": d.get("name", "dataset")}
    return engine.analyze(data, o), data


def bfs(rep, s):
    K = len(rep["map"]["nodes"])
    adj = [[] for _ in range(K)]
    for e in rep["map"]["edges"]:
        adj[e[0]].append(e[1])
    hop, par = [-1] * K, [-1] * K
    hop[s] = 0
    q = deque([s])
    while q:
        u = q.popleft()
        for v in adj[u]:
            if hop[v] < 0:
                hop[v], par[v] = hop[u] + 1, u
                q.append(v)
    return hop, par


def path_to(par, g):
    p = [g]
    while par[p[-1]] >= 0:
        p.append(par[p[-1]])
    return p[::-1]


def map_xy(rep, obs):
    """Project raw states onto the report's 2-D map (same projection as the web viewer)."""
    sm = rep["space"]["map"]
    if sm.get("type") == "dims":
        return obs[:, sm["dims"]].astype(np.float64)
    mp = rep["space"]["map_proj"]
    live = np.asarray(mp["live"], int)
    mean, std = np.asarray(mp["mean"], float), np.maximum(np.asarray(mp["std"], float), 1e-6)
    z = (obs[:, live] - mean[live]) / std[live]
    return np.stack([z @ np.asarray(mp["v1"], float), z @ np.asarray(mp["v2"], float)], 1)


def pick_start(rep):
    n = np.asarray([x[:3] for x in rep["map"]["nodes"]], float)
    x0, x1, y0, y1 = rep["map"]["bounds"]
    share = n[:, 2] / max(n[:, 2].sum(), 1)
    v = (n[:, 0] - x0) / max(x1 - x0, 1e-9) + (n[:, 1] - y0) / max(y1 - y0, 1e-9)
    v[share < 0.5 / len(n)] = np.inf
    return int(np.argmin(v))


def episode_flags(rep, e, start):
    cols = rep["episodes"]["columns"]
    row = dict(zip(cols, rep["episodes"]["rows"][e]))
    frozen = [(a - start, L) for (ep, a, L) in rep["defects"]["mid_idle"] if ep == e]
    return row, frozen


def headline(rep, lang, domain, n_max=6):
    """Short, data-derived highlight labels for the overlay."""
    T = tr(lang)
    s, I, A, Dy, C = rep["scores"], rep["integrity"], rep.get("actions") or {}, rep["dynamics"], rep["coverage"]
    out = [("good" if s["grade"] in "AB" else "warn", T(f"Trainability {s['grade']} · {round(s['overall'])}/100", f"可训练度 {s['grade']} · {round(s['overall'])} 分"))]
    al = Dy.get("alignment")
    if A.get("kind") == "absolute":
        lag = f" · e={al['best_effect_step']}" if al else ""
        out.append(("info", T("Absolute joint targets" + lag.replace("e=", "delay e="), "识别主从臂绝对关节目标" + lag)))
    elif al and al["best_effect_step"] == 0:
        out.append(("bad", T("Action labels one step late", "动作标签晚记录一步")))
    if I["isolated_jumps"] or I["idle_mid_runs"]:
        out.append(("warn", T(f"{I['idle_mid_runs']} mid-episode stills · {I['isolated_jumps']} jumps", f"{I['idle_mid_runs']} 段中途静止 · {I['isolated_jumps']} 处跳变")))
    if I["duplicates"]:
        out.append(("warn", T(f"{I['duplicates']} duplicate episode(s)", f"{I['duplicates']} 条重复 episode")))
    if I["idle_head_episodes"] + I["idle_tail_episodes"]:
        out.append(("info", T(f"Idle head/tail: {I['idle_head_episodes']}/{I['idle_tail_episodes']} episodes", f"首尾空转：{I['idle_head_episodes']}/{I['idle_tail_episodes']} 条 episode")))
    mk = Dy.get("markov")
    if mk and mk.get("gain") is not None and mk["gain"] >= 0.42:
        out.append(("warn", T(f"Markov gain {mk['gain']:.2f} → action chunking", f"马尔可夫增益 {mk['gain']:.2f} → action chunking")))
    if C.get("returns_to_rest"):
        out.append(("info", T("Returns to rest pose (not narrow)", "回到静止位姿（不算行为单一）")))
    g = rep["graph"]
    out.append(("info", T(f"Reachability {g['reach']:.0%} · stitching {g['stitch']['necessity']:.0%}", f"可达率 {g['reach']:.0%} · 拼接必要度 {g['stitch']['necessity']:.0%}")))
    top = gw.prescribe(rep, domain, "state", lang)["ranking"][0]["m"]
    out.append(("good", T(f"Try first: {top}", f"先试：{top}")))
    return out[:n_max - 1] + [out[-1]]


# ----------------------------------------------------------------------------- example 1: reachability map + stitched path
def render_reach(lang, w=800, h=450, minimal=False, frames=64):
    lang = setup_fonts(lang)
    T = tr(lang)
    d = demos.maze_dataset("stitch", 2, 40000)
    rep, _ = run_engine(d, "navigation", {"goal_dims": [0, 1], "map_dims": [0, 1]})
    goals = rep["eval_goals"]
    g = max(goals, key=lambda x: (x["segments"], x["hops"]))
    s, t = g["start_cluster"], g["goal_cluster"]
    hop, par = bfs(rep, s)
    path = path_to(par, t)
    nodes = np.asarray([x[:3] for x in rep["map"]["nodes"]], float)
    mh = max(max(hop), 1)
    L = demos.MEDIUM
    H = len(L)
    top = gw.prescribe(rep, "navigation", "state", lang)["ranking"][0]["m"]
    imgs = []
    fig = new_fig(w, h)
    n1, n2 = int(frames * 0.38), int(frames * 0.82)
    for f in range(frames):
        fig.clf()
        ax = fig.add_axes([0.02, 0.04, 0.5 * h / w * 2 * 0.92, 0.84] if not minimal else [0.25, 0.0, 0.5, 1.0])
        ax.set_facecolor(NIGHT)
        for r_, row in enumerate(L):
            for c_, ch in enumerate(row):
                if ch == "#":
                    ax.add_patch(Rectangle((c_, H - 1 - r_), 1, 1, fc="#1A2347", ec="#2B3A70", lw=0.6))
        wave = mh * min(1.0, (f + 1) / max(n1, 1))
        for k, (x, y, c) in enumerate(nodes):
            if c <= 0:
                continue
            on = 0 <= hop[k] <= wave
            col = ISO[min(6, int(hop[k] / mh * 6.999))] if on else "#3A4466"
            ax.scatter(x, y, s=10 + 70 * math.sqrt(c / nodes[:, 2].max()), color=col, alpha=0.95 if on else 0.5, linewidths=0, zorder=3)
        if f >= n1:
            k = min(len(path), 1 + int((len(path) - 1) * (f - n1 + 1) / max(n2 - n1, 1)))
            px, py = nodes[path[:k], 0], nodes[path[:k], 1]
            ax.plot(px, py, color="#FFFFFF", lw=2.6, zorder=4, solid_capstyle="round")
            ax.scatter(px[-1:], py[-1:], s=90, color="#FFFFFF", zorder=5, edgecolors=CYAN, linewidths=2)
        ax.scatter(nodes[s, 0], nodes[s, 1], s=150, marker="o", color=CYAN, zorder=6, edgecolors="white", linewidths=1.5)
        ax.scatter(nodes[t, 0], nodes[t, 1], s=170, marker="*", color=WARN, zorder=6, edgecolors="white", linewidths=1)
        ax.set_xlim(0, len(L[0]))
        ax.set_ylim(0, H)
        ax.set_aspect("equal")
        ax.axis("off")
        if minimal:
            imgs.append(fig_image(fig))
            continue
        brand(fig, lang, T("Example · reachability & trajectory stitching", "示例 · 可达性与轨迹拼接"))
        x0 = 0.56
        fig.text(x0, 0.86, T("Which goals can the data reach?", "数据能把智能体带到哪里？"), color=INK, fontsize=13, fontweight="bold", va="top")
        fig.text(x0, 0.79, T("Colour = hops from the start region", "颜色 = 离起点区域的跳数"), color=MUTED, fontsize=10, va="top")
        items = [(0.0, T(f"Reachability  {rep['graph']['reach']:.0%}", f"可达率  {rep['graph']['reach']:.0%}"), CYAN),
                 (0.25, T(f"Stitching necessity  {rep['graph']['stitch']['necessity']:.0%}", f"拼接必要度  {rep['graph']['stitch']['necessity']:.0%}"), WARN),
                 (0.45, T(f"Far goal: {g['hops']} hops · ≥{g['segments']} trajectories stitched", f"远处目标：{g['hops']} 跳 · 至少拼接 {g['segments']} 段轨迹"), WARN),
                 (0.62, T(f"Try first: {top} (fits Q*, stitches)", f"先试：{top}（拟合 Q*，能拼接）"), GOOD)]
        for i, (at, txt, col) in enumerate(items):
            a = float(np.clip((f / frames - at) * 6, 0, 1))
            chip(fig, x0, 0.64 - i * 0.12, txt, col, alpha=a, size=11)
        fig.text(x0, 0.1, T("Short demos alone never reach the far goal;\nmethods that stitch them can.", "单条短轨迹到不了远处目标；\n能拼接的方法可以。"), color=DIM, fontsize=10, linespacing=1.6)
        imgs.append(fig_image(fig))
    plt.close(fig)
    return imgs


# ----------------------------------------------------------------------------- example 2: rotating 3-D reachability terrain
def render_terrain(lang, w=800, h=450, minimal=False, frames=60):
    lang = setup_fonts(lang)
    T = tr(lang)
    d = demos.arm_teleop_dataset(11, 60)
    rep, _ = run_engine(d, "manipulation")
    s = pick_start(rep)
    hop, _ = bfs(rep, s)
    nodes = np.asarray([x[:3] for x in rep["map"]["nodes"]], float)
    mh = max(max(hop), 1)
    lo, hi = np.percentile(nodes[:, :2], 3, axis=0), np.percentile(nodes[:, :2], 97, axis=0)
    keep = np.all((nodes[:, :2] >= lo) & (nodes[:, :2] <= hi), axis=1)
    span = float(max(hi - lo))
    hz = 0.6 * span / mh
    z = np.array([hp * hz if hp >= 0 else 0 for hp in hop])
    cols = [ISO[min(6, int(hp / mh * 6.999))] if hp >= 0 else "#4A5670" for hp in hop]
    sizes = 8 + 60 * np.sqrt(nodes[:, 2] / nodes[:, 2].max())
    edges = [(a, b) for a, b, *_ in rep["map"]["edges"] if hop[a] >= 0 and hop[b] >= 0]
    imgs = []
    fig = new_fig(w, h)
    for f in range(frames):
        fig.clf()
        ax = fig.add_axes([0.0, -0.06, 0.62 if not minimal else 1.0, 1.12], projection="3d")
        ax.set_facecolor(NIGHT)
        ax.view_init(elev=32, azim=-60 + 360 * f / frames)
        gx = np.linspace(lo[0], hi[0], 7)
        gy = np.linspace(lo[1], hi[1], 7)
        for v in gx:
            ax.plot([v, v], [lo[1], hi[1]], [0, 0], color="#2B3A70", lw=0.6)
        for v in gy:
            ax.plot([lo[0], hi[0]], [v, v], [0, 0], color="#2B3A70", lw=0.6)
        for a, b in edges:
            if keep[a] and keep[b] and abs(hop[a] - hop[b]) <= 1:
                ax.plot([nodes[a, 0], nodes[b, 0]], [nodes[a, 1], nodes[b, 1]], [z[a], z[b]], color=PERI, lw=0.35, alpha=0.18)
        for k in np.where(keep)[0]:
            ax.plot([nodes[k, 0]] * 2, [nodes[k, 1]] * 2, [0, z[k]], color=cols[k], lw=1.1, alpha=0.4)
        ax.scatter(nodes[keep, 0], nodes[keep, 1], z[keep], s=sizes[keep] * 1.4, c=[cols[k] for k in np.where(keep)[0]], depthshade=False, linewidths=0, alpha=0.95)
        ax.set_xlim(lo[0], hi[0]); ax.set_ylim(lo[1], hi[1]); ax.set_zlim(0, mh * hz)
        ax.scatter([nodes[s, 0]], [nodes[s, 1]], [0], s=120, c=CYAN, edgecolors="white", linewidths=1.2, depthshade=False)
        ax.set_axis_off()
        ax.set_box_aspect((1, 1, 0.55))
        if minimal:
            imgs.append(fig_image(fig))
            continue
        brand(fig, lang, T("Example · LeRobot-style arm teleoperation (synthetic)", "示例 · LeRobot 风格机械臂遥操作（合成数据）"))
        x0 = 0.62
        fig.text(x0, 0.87, T("3-D reachability terrain", "三维可达地形"), color=INK, fontsize=14, fontweight="bold", va="top")
        fig.text(x0, 0.79, T("Height, colour = steps from the start.\nGrey = never reached in the data.", "高度和颜色 = 离起始位姿的距离。\n灰色 = 数据里到不了的状态。"), color=MUTED, fontsize=10, linespacing=1.6, va="top")
        for i, (sev, txt) in enumerate(headline(rep, lang, "manipulation", 5)):
            a = float(np.clip((f / frames - 0.1 * i) * 5, 0, 1))
            chip(fig, x0, 0.56 - i * 0.105, txt, SEVC[sev], alpha=a, size=10.5)
        imgs.append(fig_image(fig))
    plt.close(fig)
    return imgs


# ----------------------------------------------------------------------------- example 3: maze teaching example rollout
def render_lab(lang, w=720, h=360, frames=60):
    lang = setup_fonts(lang)
    L = demos.MEDIUM
    H, W = len(L), len(L[0])
    free = [(r, c) for r in range(H) for c in range(W) if L[r][c] != "#"]

    def bfs_cells(a):
        dist, par = {a: 0}, {a: None}
        q = deque([a])
        while q:
            u = q.popleft()
            for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                v = (u[0] + dr, u[1] + dc)
                if v in set(free) and v not in dist:
                    dist[v], par[v] = dist[u] + 1, u
                    q.append(v)
        return dist, par

    best = None
    for a in free:
        dist, par = bfs_cells(a)
        b = max(dist, key=dist.get)
        if best is None or dist[b] > best[0]:
            best = (dist[b], a, b, par)
    _, a, b, par = best
    path = [b]
    while par[path[-1]] is not None:
        path.append(par[path[-1]])
    path = path[::-1]
    pts = np.array([(c + 0.5, H - 1 - r + 0.5) for r, c in path])
    seg = np.r_[0, np.cumsum(np.hypot(*np.diff(pts, axis=0).T))]
    sub = pts[::3]
    imgs = []
    fig = new_fig(w, h)
    for f in range(frames):
        fig.clf()
        ax = fig.add_axes([0.25, 0.03, 0.5, 0.94])
        ax.set_facecolor(NIGHT)
        for r_, row in enumerate(L):
            for c_, ch in enumerate(row):
                if ch == "#":
                    ax.add_patch(Rectangle((c_, H - 1 - r_), 1, 1, fc="#1A2347", ec="#2B3A70", lw=0.6))
        prog = min(1.0, (f + 1) / (frames * 0.85)) * seg[-1]
        k = int(np.searchsorted(seg, prog))
        k = min(max(k, 1), len(pts) - 1)
        wgt = (prog - seg[k - 1]) / max(seg[k] - seg[k - 1], 1e-9)
        cur = pts[k - 1] + (pts[k] - pts[k - 1]) * min(wgt, 1)
        trail = np.vstack([pts[:k], cur])
        ax.plot(trail[:, 0], trail[:, 1], color=GOOD, lw=3, solid_capstyle="round")
        ax.scatter(sub[:, 0], sub[:, 1], marker="D", s=26, color=PERI, alpha=0.7, zorder=3)
        ax.scatter(*pts[0], s=110, color=CYAN, edgecolors="white", zorder=4)
        ax.scatter(*pts[-1], s=150, marker="s", color=WARN, edgecolors="white", zorder=4)
        ax.scatter(*cur, s=120, color="white", edgecolors=GOOD, linewidths=2.5, zorder=5)
        ax.set_xlim(0, W)
        ax.set_ylim(0, H)
        ax.set_aspect("equal")
        ax.axis("off")
        imgs.append(fig_image(fig))
    plt.close(fig)
    return imgs


# ----------------------------------------------------------------------------- example 4: teleoperation diagnosis (highlight)
def arm_fk(q):
    """Side view of the demo arm (inverse of demos._arm_ik): returns points base -> shoulder -> elbow -> wrist -> tip."""
    l1, l2, h0, tool = 0.116, 0.135, 0.06, 0.10
    lift = math.pi / 2 - math.radians(q[1])
    elbow = math.radians(q[2]) + math.pi / 2
    a2 = lift - elbow
    a3 = a2 + math.radians(q[3])
    p0 = np.array([0.0, 0.0])
    p1 = np.array([0.0, h0])
    p2 = p1 + l1 * np.array([math.cos(lift), math.sin(lift)])
    p3 = p2 + l2 * np.array([math.cos(a2), math.sin(a2)])
    p4 = p3 + tool * np.array([math.cos(a3), math.sin(a3)])
    return np.array([p0, p1, p2, p3, p4]), a3


def timeline(ax, st, ac, k, head, tail, frozen, lang, label):
    T = tr(lang)
    n = len(st)
    t = np.arange(n)
    ax.set_facecolor(PANEL)
    lo, hi = min(st.min(), ac.min()), max(st.max(), ac.max())
    pad = 0.08 * (hi - lo + 1e-9)
    if head:
        ax.axvspan(0, head, color=WARN, alpha=0.16, lw=0)
    if tail:
        ax.axvspan(n - tail, n, color=WARN, alpha=0.16, lw=0)
    for a, ln in frozen:
        ax.axvspan(a, a + ln, color=BAD, alpha=0.28, lw=0)
    ax.plot(t, ac, color=PERI, lw=1.2, alpha=0.9, label=T("action (leader)", "动作（主臂）"))
    ax.plot(t, st, color=CYAN, lw=1.8, label=T("state (follower)", "状态（从臂）"))
    ax.axvline(k, color="white", lw=1.2)
    ax.set_xlim(0, n)
    ax.set_ylim(lo - pad, hi + pad)
    ax.tick_params(colors=DIM, labelsize=8, length=0)
    for sp in ax.spines.values():
        sp.set_color(LINE)
    ax.set_yticks([])
    ax.set_xticks([])
    ax.text(0.0, 1.05, label, transform=ax.transAxes, color=MUTED, fontsize=9.5, va="bottom")
    from matplotlib.patches import Patch
    handles, labels = ax.get_legend_handles_labels()
    if head or tail:
        handles.append(Patch(color=WARN, alpha=0.4)); labels.append(T("idle head / tail", "首尾空转"))
    if frozen:
        handles.append(Patch(color=BAD, alpha=0.5)); labels.append(T("still segment (possible freeze)", "中途静止（疑似冻结）"))
    lg = ax.legend(handles, labels, loc="upper center", fontsize=8, frameon=False, ncol=len(handles), bbox_to_anchor=(0.5, -0.06), handlelength=1.6, columnspacing=1.6)
    for txt in lg.get_texts():
        txt.set_color(MUTED)


def render_teleop(lang, w=900, h=506, frames=72, episode=13):
    lang = setup_fonts(lang)
    T = tr(lang)
    d = demos.arm_teleop_dataset(11, 60)
    rep, data = run_engine(d, "manipulation")
    a0, b0 = int(data["starts"][episode]), int(data["ends"][episode])
    obs, act = d["observations"][a0:b0], d["actions"][a0:b0]
    row, frozen = episode_flags(rep, episode, a0)
    j = 1  # shoulder_lift
    heads = headline(rep, lang, "manipulation", 6)
    idx = np.linspace(0, len(obs) - 1, frames).astype(int)
    tips = np.array([arm_fk(q)[0][-1] for q in obs])
    imgs = []
    fig = new_fig(w, h)
    for f, k in enumerate(idx):
        fig.clf()
        brand(fig, lang, T(f"Example · LeRobot-style leader-follower arm (synthetic) · episode {episode}", f"示例 · LeRobot 风格主从臂（合成数据）· 第 {episode} 条 episode"))
        ax = fig.add_axes([0.02, 0.36, 0.44, 0.54])
        ax.set_facecolor(PANEL)
        ax.add_patch(Rectangle((-0.05, -0.02), 0.42, 0.02, fc="#25305A", ec="none"))
        ax.plot(tips[: k + 1, 0], tips[: k + 1, 1], color=PERI, lw=1, alpha=0.6)
        pts, a3 = arm_fk(obs[k])
        ax.plot(pts[:, 0], pts[:, 1], color=INK, lw=6, solid_capstyle="round", zorder=3)
        ax.scatter(pts[1:4, 0], pts[1:4, 1], s=55, color=CYAN, zorder=4, edgecolors=NIGHT)
        g = float(np.clip(obs[k][5], 0, 1))
        nrm = np.array([-math.sin(a3), math.cos(a3)])
        tipd = np.array([math.cos(a3), math.sin(a3)])
        for sgn in (-1, 1):
            base = pts[-1] + sgn * nrm * (0.006 + 0.014 * g)
            ax.plot([base[0], base[0] + 0.025 * tipd[0]], [base[1], base[1] + 0.025 * tipd[1]], color=WARN, lw=3, solid_capstyle="round", zorder=4)
        in_freeze = any(a <= k < a + ln for a, ln in frozen)
        in_idle = k < row["head_idle"] or k >= len(obs) - row["tail_idle"]
        if in_freeze:
            ax.text(0.5, 0.92, T("still segment · possible freeze", "中途静止 · 疑似冻结"), transform=ax.transAxes, ha="center", color=BAD, fontsize=12, fontweight="bold")
        elif in_idle:
            ax.text(0.5, 0.92, T("idle (operator waiting)", "空转（操作员在等待）"), transform=ax.transAxes, ha="center", color=WARN, fontsize=11)
        ax.set_xlim(-0.06, 0.36)
        ax.set_ylim(-0.03, 0.31)
        ax.set_aspect("equal")
        ax.axis("off")
        tax = fig.add_axes([0.05, 0.11, 0.9, 0.18])
        timeline(tax, obs[:, j], act[:, j], k, row["head_idle"], row["tail_idle"], frozen, lang,
                 T("shoulder_lift: leader command vs follower state", "shoulder_lift：主臂指令与从臂状态"))
        x0 = 0.5
        fig.text(x0, 0.86, T("What GoalWeaver finds in this recording", "织径在这份录制里发现了什么"), color=INK, fontsize=13.5, fontweight="bold")
        for i, (sev, txt) in enumerate(heads):
            a = float(np.clip((f / frames - 0.08 * i) * 5, 0, 1))
            chip(fig, x0, 0.78 - i * 0.075, txt, SEVC[sev], alpha=a, size=10)
        imgs.append(fig_image(fig))
    plt.close(fig)
    return imgs


# ----------------------------------------------------------------------------- real scene: LeRobot recording + diagnosis
def resolve_lerobot(source, cache):
    """Return (local_dir, repo_id or None). hf:org/name downloads meta/ and data/ only (videos are fetched per episode)."""
    if source.startswith("hf:"):
        repo = source[3:]
        from huggingface_hub import snapshot_download
        local = os.path.join(cache, repo.replace("/", "__"))
        snapshot_download(repo_id=repo, repo_type="dataset", local_dir=local, allow_patterns=["meta/*", "meta/**", "data/*", "data/**"])
        return local, repo
    return source, None


def video_location(root, episode, camera=None):
    """(relative video path, start time in seconds, camera key) for one episode; LeRobot v2.x and v3 layouts."""
    info = json.load(open(os.path.join(root, "meta", "info.json"), encoding="utf-8"))
    keys = [k for k, v in info.get("features", {}).items() if v.get("dtype") == "video"]
    if not keys:
        raise RuntimeError("this dataset has no video streams")
    if camera:
        key = next((k for k in keys if k == camera or k.endswith("." + camera)), None)
        if key is None:
            raise RuntimeError(f"camera {camera!r} not found; available: {keys}")
    else:
        pref = ("front", "up", "top", "high", "main", "cam_high")
        key = next((k for p in pref for k in keys if k.endswith("." + p)), keys[0])
    tpl = info.get("video_path") or ""
    version = str(info.get("codebase_version", ""))
    if "{episode_index" in tpl:  # v2.x: one file per episode
        chunk = episode // int(info.get("chunks_size", 1000))
        return tpl.format(episode_chunk=chunk, video_key=key, episode_index=episode), 0.0, key
    import glob
    import pandas as pd  # v3: several episodes per file, offsets in meta/episodes/*.parquet
    files = sorted(glob.glob(os.path.join(root, "meta", "episodes", "**", "*.parquet"), recursive=True))
    if not files:
        raise RuntimeError(f"unknown LeRobot layout {version}: no meta/episodes parquet")
    for p in files:
        df = pd.read_parquet(p)
        hit = df[df["episode_index"] == episode]
        if len(hit):
            r = hit.iloc[0]
            chunk, fidx = int(r[f"videos/{key}/chunk_index"]), int(r[f"videos/{key}/file_index"])
            return tpl.format(video_key=key, chunk_index=chunk, file_index=fidx), float(r[f"videos/{key}/from_timestamp"]), key
    raise RuntimeError(f"episode {episode} not found in meta/episodes")


def decode_frames(path, t0, dur, fps_out, size):
    """Frames of [t0, t0 + dur) at fps_out, resized to fit size. Tries PyAV, the ffmpeg command, then OpenCV."""
    W, H = size
    errors = []
    try:
        import av
        out = []
        with av.open(path) as c:
            st = c.streams.video[0]
            nxt = t0
            for fr in c.decode(st):
                ts = float(fr.pts * st.time_base) if fr.pts is not None else None
                if ts is None or ts + 1e-6 < nxt:
                    continue
                if ts >= t0 + dur:
                    break
                out.append(fr.to_image())
                nxt += 1.0 / fps_out
        if out:
            return [im.convert("RGB") for im in out]
        errors.append("PyAV decoded no frames")
    except Exception as e:  # missing module or codec
        errors.append(f"PyAV: {e}")
    if shutil.which("ffmpeg"):
        try:
            cmd = ["ffmpeg", "-v", "error", "-ss", f"{t0:.3f}", "-i", path, "-t", f"{dur:.3f}", "-vf", f"fps={fps_out}", "-f", "image2pipe", "-vcodec", "png", "-"]
            raw = subprocess.run(cmd, capture_output=True, check=True).stdout
            out, i = [], 0
            sig = b"\x89PNG\r\n\x1a\n"
            starts = [k for k in range(len(raw)) if raw.startswith(sig, k)] if len(raw) < 5e8 else []
            for a, b in zip(starts, starts[1:] + [len(raw)]):
                out.append(Image.open(io.BytesIO(raw[a:b])).convert("RGB"))
            if out:
                return out
            errors.append("ffmpeg produced no frames")
        except Exception as e:
            errors.append(f"ffmpeg: {e}")
    try:
        import cv2
        cap = cv2.VideoCapture(path)
        cap.set(cv2.CAP_PROP_POS_MSEC, t0 * 1000)
        out, nxt = [], t0
        while True:
            ok, fr = cap.read()
            if not ok:
                break
            ts = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
            if ts >= t0 + dur:
                break
            if ts + 1e-6 >= nxt:
                out.append(Image.fromarray(cv2.cvtColor(fr, cv2.COLOR_BGR2RGB)))
                nxt += 1.0 / fps_out
        if out:
            return out
        errors.append("OpenCV decoded no frames (LeRobot videos are AV1; install `av` or ffmpeg with dav1d)")
    except Exception as e:
        errors.append(f"OpenCV: {e}")
    raise RuntimeError("; ".join(errors))


def fit(im, W, H):
    r = min(W / im.width, H / im.height)
    return im.resize((max(1, int(im.width * r)), max(1, int(im.height * r))), Image.LANCZOS)


def render_real(a, lang):
    lang = setup_fonts(lang)
    T = tr(lang)
    cache = a.cache_dir
    root, repo = (a.source, None) if a.data else resolve_lerobot(a.source, cache)
    data = loaders.load(a.data or root, {}, workdir=cache)
    rep = engine.analyze(loaders.to_engine(data), {"domain": a.domain})
    starts, ends = np.asarray(data["starts"]), np.asarray(data["ends"])
    E = len(starts)
    if a.episode is None:  # the episode with the most to show
        cols = rep["episodes"]["columns"]
        score = [r_[cols.index("head_idle")] + r_[cols.index("tail_idle")] + 40 * sum(1 for m in rep["defects"]["mid_idle"] if m[0] == r_[0]) for r_ in rep["episodes"]["rows"]]
        ep = int(np.argmax(score)) if max(score) > 0 else 0
    else:
        ep = int(a.episode)
    ep = min(max(ep, 0), E - 1)
    s0, s1 = int(starts[ep]), int(ends[ep])
    obs, act = data["observations"][s0:s1], data.get("actions")
    act = act[s0:s1] if act is not None else obs
    fps = float(a.fps or (json.load(open(os.path.join(root, "meta", "info.json"))).get("fps", 30) if not a.data else 30))
    n_frames = min(a.frames, len(obs))
    idx = np.linspace(0, len(obs) - 1, n_frames).astype(int)
    cam_w, cam_h = int(a.width * 0.5), int(a.width * 0.375)
    frames_cam, cam_key, cam_err = None, None, None
    try:
        if a.video:
            vpath, t0, cam_key = a.video, a.video_start, a.camera or "video"
        else:
            rel, t0, cam_key = video_location(root, ep, a.camera)
            vpath = os.path.join(root, rel)
            if not os.path.exists(vpath) and repo:
                from huggingface_hub import hf_hub_download
                hf_hub_download(repo_id=repo, repo_type="dataset", filename=rel, local_dir=root)
        dur = len(obs) / fps
        raw = decode_frames(vpath, t0, dur, fps, (cam_w, cam_h))
        frames_cam = [raw[min(len(raw) - 1, int(i * len(raw) / len(obs)))] for i in idx]
    except Exception as e:
        cam_err = str(e)
        print("warning: camera stream unavailable, rendering without it:", cam_err, file=sys.stderr)
    row, frozen = episode_flags(rep, ep, s0)
    j = int(np.argmax(obs.std(0))) if obs.shape[1] else 0
    names = (data.get("meta") or {}).get("state_names") or []
    try:  # LeRobot: joint names from meta/info.json
        nm = json.load(open(os.path.join(root, "meta", "info.json"), encoding="utf-8"))["features"]["observation.state"].get("names")
        names = (list(nm.values())[0] if isinstance(nm, dict) else nm) or names
    except Exception:
        pass
    jname = names[j] if j < len(names) else f"dim {j}"
    heads = headline(rep, lang, a.domain, 6)
    xy = map_xy(rep, data["observations"])
    nodes = np.asarray([x[:3] for x in rep["map"]["nodes"]], float)
    hop, _ = bfs(rep, int(np.argmin(((nodes[:, :2] - xy[s0]) ** 2).sum(1))))
    mh = max(max(hop), 1)
    task = ((data.get("meta") or {}).get("tasks") or [None])[0]
    title = T(f"Real recording · {repo or data.get('name')} · episode {ep}", f"真实录制 · {repo or data.get('name')} · 第 {ep} 条 episode")
    W, H = a.width, int(a.width * 0.5625)
    fig = new_fig(W, H)
    imgs = []
    for f, k in enumerate(idx):
        fig.clf()
        brand(fig, lang, title)
        cax = fig.add_axes([0.015, 0.33, 0.47, 0.57])
        cax.set_facecolor(PANEL)
        cax.axis("off")
        if frames_cam:
            cax.imshow(np.asarray(frames_cam[f]))
            cax.text(0.01, 0.02, f"{cam_key}  t={k / fps:4.1f}s", transform=cax.transAxes, color="white", fontsize=8.5, bbox=dict(fc="#000000", alpha=0.45, ec="none"))
        else:
            cax.text(0.5, 0.5, T("camera stream unavailable\n(install `av` or ffmpeg)", "相机画面不可用\n（安装 av 或 ffmpeg）"), ha="center", va="center", color=DIM, fontsize=11, transform=cax.transAxes)
        in_freeze = any(x <= k < x + ln for x, ln in frozen)
        in_idle = k < row["head_idle"] or k >= len(obs) - row["tail_idle"]
        if in_freeze or in_idle:
            cax.text(0.5, 0.93, T("still segment · possible freeze", "中途静止 · 疑似冻结") if in_freeze else T("idle segment detected", "检测到空转段"), transform=cax.transAxes, ha="center", color=BAD if in_freeze else WARN, fontsize=11, fontweight="bold", bbox=dict(fc=NIGHT, alpha=0.7, ec="none"))
        if task:
            fig.text(0.015, 0.305, (T("task: ", "任务：") + str(task))[:80], color=DIM, fontsize=9)
        max_ = fig.add_axes([0.51, 0.33, 0.2, 0.5])
        max_.set_facecolor(PANEL)
        for kk, (x, y, c) in enumerate(nodes):
            col = ISO[min(6, int(hop[kk] / mh * 6.999))] if hop[kk] >= 0 else "#3A4466"
            max_.scatter(x, y, s=4 + 30 * math.sqrt(c / nodes[:, 2].max()), color=col, linewidths=0, alpha=0.85)
        max_.plot(xy[s0:s0 + k + 1, 0], xy[s0:s0 + k + 1, 1], color="white", lw=1.2, alpha=0.9)
        max_.scatter(xy[s0 + k, 0], xy[s0 + k, 1], s=45, color="white", edgecolors=CYAN, linewidths=1.5, zorder=5)
        max_.set_xticks([])
        max_.set_yticks([])
        for sp in max_.spines.values():
            sp.set_color(LINE)
        max_.set_title(T("reachability map (this episode)", "可达性地图（本条轨迹）"), color=MUTED, fontsize=9, pad=4)
        x0 = 0.725
        fig.text(x0, 0.86, T("GoalWeaver diagnosis", "织径体检结论"), color=INK, fontsize=12.5, fontweight="bold")
        for i, (sev, txt) in enumerate(heads):
            al = float(np.clip((f / len(idx) - 0.07 * i) * 5, 0, 1))
            chip(fig, x0, 0.79 - i * 0.075, txt if len(txt) <= 38 else txt[:37] + "…", SEVC[sev], alpha=al, size=8.8)
        tax = fig.add_axes([0.05, 0.1, 0.9, 0.15])
        timeline(tax, obs[:, j], act[:, j], k, row["head_idle"], row["tail_idle"], frozen, lang, T(f"{jname}: action vs state", f"{jname}：动作与状态"))
        imgs.append(fig_image(fig))
    plt.close(fig)
    return imgs, ep, cam_err, rep


# ----------------------------------------------------------------------------- main
def cmd_examples(a):
    out = a.out or DEMO_DIR
    for lang in ("en", "zh"):
        save_gif(render_teleop(lang), os.path.join(out, f"example-teleop-{lang}.gif"), fps=12)
        save_gif(render_reach(lang), os.path.join(out, f"example-reach-{lang}.gif"), fps=12)
        save_gif(render_terrain(lang), os.path.join(out, f"example-terrain-{lang}.gif"), fps=12)
    if not a.no_web:  # platform module cards (2:1, no text)
        save_webp(render_reach("zh", 720, 360, minimal=True, frames=56), os.path.join(ANIM_DIR, "mod-check.webp"), fps=12)
        save_webp(render_terrain("zh", 720, 360, minimal=True, frames=56), os.path.join(ANIM_DIR, "mod-space.webp"), fps=12)
        save_webp(render_lab("zh", 720, 360, frames=56), os.path.join(ANIM_DIR, "mod-lab.webp"), fps=12)


def cmd_real(a):
    out = a.out or DEMO_DIR
    for lang in ("en", "zh"):
        imgs, ep, err, rep = render_real(a, lang)
        save_gif(imgs, os.path.join(out, f"real-{a.name}-{lang}.gif"), fps=a.gif_fps, photo=err is None)
        if lang == "zh" and not a.no_web:
            save_webp(imgs, os.path.join(ANIM_DIR, f"scene-{a.scene}.webp"), fps=a.gif_fps)
    print(f"episode {ep}; grade {rep['scores']['grade']} {round(rep['scores']['overall'])}" + (f"; camera: {err}" if err else ""))
    print("next: python web_src/build.py   (embeds the new animation into the platform), then commit docs/assets/demo/")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("examples", help="example animations from the built-in calibration data")
    p.add_argument("--out")
    p.add_argument("--no-web", action="store_true", help="skip the platform card animations")
    p.set_defaults(fn=cmd_examples)
    p = sub.add_parser("real", help="real-scene animation from a LeRobot recording")
    p.add_argument("--source", default="hf:lerobot/svla_so101_pickplace", help="hf:org/name or a local LeRobot directory")
    p.add_argument("--data", help="use this file (npz/hdf5/...) for the states instead of the LeRobot parquet (testing)")
    p.add_argument("--video", help="use this video file instead of the dataset's (testing)")
    p.add_argument("--video-start", type=float, default=0.0)
    p.add_argument("--episode", type=int, default=None, help="default: the episode with the most findings")
    p.add_argument("--camera", help="camera key, e.g. up / side / front")
    p.add_argument("--domain", default="manipulation", choices=list(gw.DOMAINS))
    p.add_argument("--fps", type=float, default=None, help="dataset fps (default: meta/info.json)")
    p.add_argument("--frames", type=int, default=70)
    p.add_argument("--gif-fps", type=int, default=10)
    p.add_argument("--width", type=int, default=960)
    p.add_argument("--name", default="arm", help="output name: docs/assets/demo/real-<name>-<lang>.gif")
    p.add_argument("--scene", default="arm", choices=["arm", "mobile", "humanoid", "sim"], help="platform scene card to replace")
    p.add_argument("--out")
    p.add_argument("--no-web", action="store_true")
    p.add_argument("--cache-dir", default=os.path.join(ROOT, ".goalweaver_cache"))
    p.set_defaults(fn=cmd_real)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
