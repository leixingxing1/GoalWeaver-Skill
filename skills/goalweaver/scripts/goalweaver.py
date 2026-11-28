#!/usr/bin/env python3
"""GoalWeaver skill CLI: diagnose offline embodied-AI trajectory data before training.

    python goalweaver.py inspect   <source>                       # arrays / columns and their guessed roles
    python goalweaver.py analyze   <source> [--domain ...] [--lang en|zh] [-o OUT_DIR]
    python goalweaver.py summarize <report.json> [--lang en|zh]  # Markdown from an existing report
    python goalweaver.py clean     <source> -o cleaned.npz        # apply the cleaning plan and re-check
    python goalweaver.py demo      <dir>                          # write the synthetic calibration datasets
    python goalweaver.py selftest [--gpu]
    python goalweaver.py viewer                                   # path of the offline 3-D report viewer
    python goalweaver.py serve ...                                # web platform + HTTP API (see reachscope)

<source> is a file (.npz / .zip of .npy / .hdf5 / .h5 / .csv / .json), a LeRobot dataset directory, or a
Hugging Face dataset id written as hf:org/name (needs huggingface_hub + pandas + pyarrow).

Only numpy is required. The engine lives in ./reachscope (also usable as `python -m reachscope`).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import numpy as np  # noqa: E402

from reachscope import engine, loaders  # noqa: E402

# ----------------------------------------------------------------------------- OGBench reference table
# Park, Frans, Eysenbach, Levine. OGBench: Benchmarking Offline Goal-Conditioned RL. ICLR 2025, Tables 2 and 5.
METHODS = ["GCBC", "GCIVL", "GCIQL", "QRL", "CRL", "HIQL"]
_OGB = """pointmaze-medium-navigate 9 63 53 82 29 79|pointmaze-large-navigate 29 45 34 86 39 58|pointmaze-giant-navigate 1 0 0 68 27 46|pointmaze-teleport-navigate 25 45 24 4 24 18|pointmaze-medium-stitch 23 70 21 80 0 74|pointmaze-large-stitch 7 12 31 84 0 13|pointmaze-giant-stitch 0 0 0 50 0 0|pointmaze-teleport-stitch 31 44 25 9 4 34|antmaze-medium-navigate 29 72 71 88 95 96|antmaze-large-navigate 24 16 34 75 83 91|antmaze-giant-navigate 0 0 0 14 16 65|antmaze-teleport-navigate 26 39 35 35 53 42|antmaze-medium-stitch 45 44 29 59 53 94|antmaze-large-stitch 3 18 7 18 11 67|antmaze-giant-stitch 0 0 0 0 0 2|antmaze-teleport-stitch 31 39 17 24 31 36|antmaze-medium-explore 2 19 13 1 3 37|antmaze-large-explore 0 10 0 0 0 4|antmaze-teleport-explore 2 32 7 2 20 34|humanoidmaze-medium-navigate 8 24 27 21 60 89|humanoidmaze-large-navigate 1 2 2 5 24 49|humanoidmaze-giant-navigate 0 0 0 1 3 12|humanoidmaze-medium-stitch 29 12 12 18 36 88|humanoidmaze-large-stitch 6 1 0 3 4 28|humanoidmaze-giant-stitch 0 0 0 0 0 3|antsoccer-arena-navigate 5 47 50 8 23 58|antsoccer-medium-navigate 2 4 7 2 3 13|antsoccer-arena-stitch 24 21 2 1 1 15|antsoccer-medium-stitch 2 1 0 0 0 4|visual-antmaze-medium-navigate 11 22 11 0 94 93|visual-antmaze-large-navigate 4 5 4 0 84 53|visual-antmaze-giant-navigate 0 1 0 0 47 6|visual-antmaze-teleport-navigate 5 8 6 6 48 37|visual-antmaze-medium-stitch 67 6 2 0 69 87|visual-antmaze-large-stitch 24 1 0 1 11 28|visual-antmaze-giant-stitch 0 0 0 0 0 0|visual-antmaze-teleport-stitch 32 1 1 1 32 37|visual-antmaze-medium-explore 0 0 0 0 0 0|visual-antmaze-large-explore 0 0 0 0 0 0|visual-antmaze-teleport-explore 0 0 0 0 1 19|visual-humanoidmaze-medium-navigate 0 0 0 0 1 0|visual-humanoidmaze-large-navigate 0 0 0 0 0 0|visual-humanoidmaze-giant-navigate 0 0 0 0 0 0|visual-humanoidmaze-medium-stitch 1 0 0 0 1 0|visual-humanoidmaze-large-stitch 0 0 0 0 0 0|visual-humanoidmaze-giant-stitch 0 0 0 0 0 0|cube-single-play 6 53 68 5 19 15|cube-double-play 1 36 40 1 10 6|cube-triple-play 1 1 3 0 4 3|cube-quadruple-play 0 0 0 0 0 0|scene-play 5 42 51 5 19 38|puzzle-3x3-play 2 6 95 1 3 12|puzzle-4x4-play 0 13 26 0 0 7|puzzle-4x5-play 0 7 14 0 1 4|puzzle-4x6-play 0 10 12 0 4 3|visual-cube-single-play 5 60 30 41 31 89|visual-cube-double-play 1 10 1 5 2 39|visual-cube-triple-play 15 14 15 16 17 21|visual-cube-quadruple-play 8 0 7 5 4 14|visual-scene-play 12 25 12 10 11 49|visual-puzzle-3x3-play 0 21 1 1 0 73|visual-puzzle-4x4-play 10 60 16 0 10 60|visual-puzzle-4x5-play 5 17 7 0 6 13|visual-puzzle-4x6-play 2 15 2 0 3 9|powderworld-easy-play 0 99 93 12 22 33|powderworld-medium-play 1 50 16 3 1 22|powderworld-hard-play 0 4 0 0 0 1|cube-single-noisy 8 71 99 25 38 41|cube-double-noisy 1 14 23 3 2 2|cube-triple-noisy 1 9 2 1 3 2|cube-quadruple-noisy 0 0 0 0 0 0|scene-noisy 1 26 26 9 1 25|puzzle-3x3-noisy 1 42 94 0 30 51|puzzle-4x4-noisy 0 20 29 0 0 16|puzzle-4x5-noisy 0 19 19 0 3 5|puzzle-4x6-noisy 0 17 18 0 6 2|visual-cube-single-noisy 14 75 48 10 39 99|visual-cube-double-noisy 5 17 22 6 6 59|visual-cube-triple-noisy 16 18 12 9 16 23|visual-cube-quadruple-noisy 9 0 2 0 8 12|visual-scene-noisy 13 23 12 2 15 50|visual-puzzle-3x3-noisy 1 20 26 0 1 70|visual-puzzle-4x4-noisy 7 47 49 0 6 84|visual-puzzle-4x5-noisy 6 14 19 0 7 14|visual-puzzle-4x6-noisy 2 12 17 0 2 14"""
OGB = [(p.split()[0], [float(x) for x in p.split()[1:]]) for p in _OGB.split("|")]

# user-facing domains -> engine domain (the engine only treats navigation specially when scoring)
DOMAINS = {"manipulation": "manipulation", "navigation": "navigation", "locomotion": "other",
           "humanoid": "other", "drawing": "drawing", "other": "other"}


# ----------------------------------------------------------------------------- small helpers
def _num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def pct(x, d=0):
    return f"{x * 100:.{d}f}%" if _num(x) else "—"


def fx(x, d=2):
    return f"{x:.{d}f}" if _num(x) else "—"


def it(x):
    return f"{int(round(x)):,}" if _num(x) else "—"


class L:
    """Two-language text: L(lang)(english, chinese)."""

    def __init__(self, lang):
        self.zh = lang.startswith("zh")

    def __call__(self, en, zh):
        return zh if self.zh else en


SEV = {"bad": ("Critical", "严重"), "warn": ("Warning", "注意"), "info": ("Note", "提示"), "good": ("Good", "良好")}
CAPS = {"integrity": ("logging integrity is too low", "记录完整性不足"), "nan": ("over 5% of episodes contain NaN", "超过 5% 的 episode 含 NaN"),
        "reach": ("most state pairs are unreachable", "多数状态对之间不可达"), "narrow": ("behaviour is too narrow", "行为过于单一"),
        "undirected": ("navigation data lacks purposeful motion", "导航数据缺乏目的性")}


# ----------------------------------------------------------------------------- interpretation (port of the web UI)
def arche(r):
    t = r["traits"]
    d = t.get("directed")
    return {"stitch": (t.get("stitch_heavy") or 0) >= 0.5, "explore": _num(d) and d < 0.35, "narrow": bool(t.get("narrow")),
            "stochastic": bool(t.get("stochastic")), "nonMarkov": _num(t.get("non_markov")) and t["non_markov"] >= 0.42,
            "longH": _num(t.get("long_horizon")) and t["long_horizon"] >= 500, "faulty": bool(t.get("faulty"))}


def findings(r, lang="en", domain=None):
    T = L(lang)
    F = []

    def add(sev, title, detail):
        F.append((sev, title, detail))

    I, G, C, Dy, A, s = r["integrity"], r["graph"], r["coverage"], r["dynamics"], r.get("actions"), r["scores"]
    domain = domain or s.get("domain") or "other"
    grade = s["grade"]
    caps = s.get("caps") or []
    cap_txt = ""
    if caps:
        names = [T(*CAPS.get(c["reason"], (c["reason"], c["reason"]))) for c in caps]
        cap_txt = T("Score capped because " + ", ".join(names) + ". ", "总分被封顶，原因：" + "、".join(names) + "。")
    add({"A": "good", "B": "info", "C": "warn", "D": "bad"}[grade], T(f"Trainability {grade} ({round(s['overall'])}/100)", f"可训练度 {grade}（{round(s['overall'])} 分）"),
        cap_txt + T(f"Integrity {round(s['integrity'])}, coverage {round(s['coverage'])}, reachability {round(s['reachability'])}, behaviour {round(s['behavior'])}.",
                    f"完整性 {round(s['integrity'])}，覆盖 {round(s['coverage'])}，可达 {round(s['reachability'])}，行为 {round(s['behavior'])}。"))
    al = Dy.get("alignment")
    if A and A.get("kind") == "absolute":
        n = len(A.get("absolute_pairs") or [])
        lag = T(f" Actions act most strongly {al['best_effect_step']} steps later, consistent with the follower's tracking delay.",
                f"动作在第 {al['best_effect_step']} 步起效最明显，与从臂的跟踪延迟一致。") if al and al["best_effect_step"] >= 2 else ""
        add("info", T("Actions are absolute position targets", "动作是绝对位置目标"),
            T(f"{n} action dimensions mirror state dimensions one-to-one (as in LeRobot / ALOHA leader-follower recordings). The Markov and effect-lag tests use the tracking command a_t - s_t, so a target position is not mistaken for a motion.",
              f"{n} 个动作维度与状态维度一一对应（如 LeRobot、ALOHA 主从臂记录的主臂关节位置）。马尔可夫与起效步检验已改用跟踪指令 a_t − s_t，避免把“要去的位置”误当成“这一步的运动量”。") + lag)
    if C.get("returns_to_rest"):
        add("info", T("Most episodes return to a rest pose", "多数 episode 最后回到了静止位姿"),
            T(f"Every episode stops in the same place, so end-state diversity is only {fx(C['end_diversity'])}. That is normal for robot recordings and is not treated as narrow behaviour; task diversity measured at each episode's farthest point is {fx(C.get('task_end_diversity'))}.",
              f"所有 episode 都停在同一处，终点多样性只有 {fx(C['end_diversity'])}。这在机器人录制中很常见，不算行为单一；改用每条 episode 走得最远的位置衡量任务多样性：{fx(C.get('task_end_diversity'))}。"))
    if I["nan_episodes"]:
        add("bad", T(f"{I['nan_episodes']} episodes contain NaN / Inf ({it(I['nan_rows'])} frames)", f"{I['nan_episodes']} 条 episode 含 NaN / Inf（共 {it(I['nan_rows'])} 帧）"),
            T("TD targets of value functions will diverge. Cleaning drops these frames and splits the episode there.", "会让价值函数的 TD 目标发散。清洗时删除这些帧，并在此处把 episode 切开。"))
    if I["breaks"]:
        add("bad", T(f"{I['breaks']} likely missing episode boundaries", f"{I['breaks']} 处疑似漏标的 episode 边界"),
            T("The state jumps to a common start region and never comes back: two trajectories were glued together, and offline GCRL would learn a teleport. Split at the jump.",
              "状态突然跳到常见起点区域且不再回来，两条轨迹被连成了一条。离线 GCRL 会把这一步当真实转移，学到“瞬移”。建议在跳变处切分。"))
    if A and al and al["best_effect_step"] == 0 and (al.get("margin") or 0) > 0.02:
        add("bad", T("Action labels look one step late", "动作标签疑似晚记录了一步"),
            T(f"a_t explains the previous state change (ΔR² {fx(al['effect_gain'][0])}) better than the next one ({fx(al['effect_gain'][1])}). Behaviour cloning and policy extraction would learn delayed actions; check action / observation timestamps.",
              f"动作 a_t 对上一步状态变化的解释力（ΔR² {fx(al['effect_gain'][0])}）高于对下一步（{fx(al['effect_gain'][1])}）。行为克隆和策略提取都会学到滞后的动作，请检查动作与观测的时间戳对齐。"))
    if I["spikes"]:
        add("bad" if I["spikes"] * 1000 / r["dataset"]["n_rows"] > 1 else "warn", T(f"{I['spikes']} single-frame spikes", f"{I['spikes']} 个单帧尖刺"),
            T("The state jumps away and returns on the next frame: a sensor or logging glitch. Cleaning drops spike frames.", "状态突然跳走、下一帧又回来，是典型的传感器或记录毛刺。清洗时删除尖刺帧。"))
    if I["isolated_jumps"]:
        add("warn", T(f"{I['isolated_jumps']} isolated jumps", f"{I['isolated_jumps']} 处孤立跳变"),
            T("A jump that neither returns nor lands in a start region, typical of a frozen sensor catching up or dropped frames. Split there and review by hand.",
              "跳走后没有回来，也不是跳到起点区域。常见于传感器冻结后追帧或丢帧，建议在跳变处切分并人工复核。"))
    if I["duplicates"]:
        add("warn", T(f"{I['duplicates']} episode(s) duplicate other episodes exactly", f"{I['duplicates']} 条 episode 与其他 episode 完全相同"),
            T("Duplicates over-weight some behaviours; usually an export or merge error.", "重复数据会放大部分行为的权重，通常是导出或合并数据时出错。"))
    if I["idle_fraction"] > 0.05 or I["idle_head_episodes"] + I["idle_tail_episodes"] > 0:
        add("warn" if I["idle_fraction"] > 0.15 else "info", T(f"{pct(I['idle_fraction'], 1)} of transitions are idle", f"{pct(I['idle_fraction'], 1)} 的转移在原地空转"),
            T(f"{I['idle_head_episodes']} episodes start and {I['idle_tail_episodes']} end with a still segment" + (f", plus {I['idle_mid_runs']} frozen stretches mid-episode" if I["idle_mid_runs"] else "") + ". Idle frames dilute the data and inflate 'goal = current state' samples.",
              f"{I['idle_head_episodes']} 条 episode 开头、{I['idle_tail_episodes']} 条结尾有静止段" + (f"，另有 {I['idle_mid_runs']} 段中途冻结" if I["idle_mid_runs"] else "") + "。空转会稀释有效数据，也会让“当前状态即目标”的样本过多。"))
    dead = r["space"].get("dead_dims") or []
    if dead:
        add("info", T(f"{len(dead)} observation dimensions are constant", f"{len(dead)} 个观测维度恒为常数"),
            T(f"Dimensions {', '.join(map(str, dead[:12]))} never change: a dead sensor or a placeholder column.", f"维度 {'、'.join(map(str, dead[:12]))} 在整个数据集中没有变化，可能是坏掉的传感器或占位列。"))
    if A and (A.get("saturation") or 0) > 0.3:
        add("warn" if A["saturation"] > 0.6 else "info", T(f"{pct(A['saturation'])} of frames hit an action bound", f"{pct(A['saturation'])} 的帧有动作顶到边界"),
            T("Clipped 'expert + noise' actions saturate by design (OGBench collects data this way), but if most frames saturate the action scale is too small or the gain too high.",
              "“专家方向 + 噪声后截断”的数据（OGBench 也是这样采集的）本来就常饱和；但如果超过一半的帧都顶格，多半是动作缩放偏小或控制增益偏大。"))
    if r["traits"].get("narrow"):
        sc = A.get("state_conditional_diversity") if A else None
        add("bad", T("Behaviour is too narrow", "行为过于单一"),
            T(f"End diversity {fx(C['end_diversity'])}, mean branching {fx(C['branching'], 1)}" + (f", state-conditional action diversity {fx(sc)}" if _num(sc) else "") + ". OGBench shows expert data fails without coverage: noiseless cube-single drops GCIQL from 99% to 6%. A different algorithm will not fix this; collect more varied data.",
              f"终点多样性 {fx(C['end_diversity'])}，平均分支 {fx(C['branching'], 1)}" + (f"，同状态动作多样性 {fx(sc)}" if _num(sc) else "") + "。OGBench 发现覆盖不足时专家数据也会严重失败：cube-single 专家动作不加噪声，GCIQL 成功率从 99% 降到 6%。换算法救不了，需要补采数据。"))
    else:
        if C["end_diversity"] < 0.4 and not C.get("returns_to_rest"):
            add("warn", T("Episode end states cluster in a few regions", "episode 终点集中在少数区域"),
                T(f"End diversity is {fx(C['end_diversity'])}: the goal-conditioned policy sees few distinct goals.", f"终点多样性只有 {fx(C['end_diversity'])}，目标条件策略见到的“目标”种类有限。"))
        sc = A.get("state_conditional_diversity") if A else None
        if _num(sc) and sc < 0.15:
            add("warn", T("Almost one action per state", "同一状态下动作几乎唯一"),
                T(f"State-conditional action diversity {fx(sc)}: the data replays one route; coverage comes from start states, not behaviour.", f"同状态动作多样性 {fx(sc)}。数据像一条固定路线反复执行，状态覆盖靠的是起点差异而不是行为差异。"))
    if G["reach"] < 0.95:
        add("bad" if G["reach"] < 0.6 else "warn", T(f"Only {pct(G['reach'])} of state-goal pairs have a path in the data", f"只有 {pct(G['reach'])} 的状态—目标对在数据里有路可走"),
            T(f"For about {pct(1 - G['reach'])} of random (start, goal) pairs no chain of recorded transitions exists; no algorithm can learn those goals from this data.",
              f"随机抽一个起点和一个目标，约 {pct(1 - G['reach'])} 的组合在数据中找不到任何转移路径，这些目标无论用哪种算法都学不到。"))
    for t in (G.get("traps") or [])[:2]:
        add("bad" if t["weight"] > 0.2 else "warn", T(f"{pct(t['weight'])} of the data sits in an enter-only region", f"{pct(t['weight'])} 的数据落在一个“进得去、出不来”的区域"),
            T("The data only ever enters this region and never leaves it (in manipulation: e.g. episodes that end at the bin and never return). Collect leaving transitions, or exclude goals that start here.",
              "数据里只出现过进入这片区域的转移，从未离开（操作任务里常见于 episode 停在放置点、从不返回）。若要从这里出发去其他目标，需要补采离开它的数据，否则评测时排除这些起点。"))
    if G["giant_share"] < 0.3 and not r["traits"].get("narrow"):
        add("warn", T("The data is almost one-way", "数据几乎是单向的"),
            T(f"The largest mutually reachable region holds only {pct(G['giant_share'])}; most regions can be reached but not returned from.", f"最大的互通区域只占 {pct(G['giant_share'])}，多数区域之间只能单向到达，返回路径缺失。"))
    nec, dp = G["stitch"]["necessity"], G["stitch"]["depth"]
    rr = max(G["reach"], 1e-9)
    if nec >= 0.5:
        add("info", T(f"{pct(nec)} of reachable goals need several trajectories stitched", f"{pct(nec)} 的可达目标需要拼接多段轨迹"),
            T(f"1 segment {pct(dp[0] / rr)}, 2 segments {pct(dp[1] / rr)}, 3+ segments {pct((dp[2] + dp[3]) / rr)}. This is the OGBench 'stitch' shape: HIQL 94% vs CRL 53% on antmaze-medium-stitch. Prefer methods that fit the optimal value.",
              f"需要 1 段 {pct(dp[0] / rr)}、2 段 {pct(dp[1] / rr)}、3 段及以上 {pct((dp[2] + dp[3]) / rr)}。这正是 OGBench stitch 数据的形态：HIQL 在 antmaze-medium-stitch 上 94%，只拟合行为价值的 CRL 只有 53%。选拟合最优价值的方法。"))
    elif nec < 0.2 and G["reach"] > 0.9:
        add("good", T("Most goals are reachable within a single trajectory", "大多数目标在单条轨迹内就能到达"),
            T(f"Stitching necessity {pct(nec)}; sampling goals from the same trajectory's future is enough.", f"拼接必要度 {pct(nec)}。训练时从同一条轨迹的未来状态采样目标即可。"))
    d = G["directedness"]["median"]
    if _num(d) and d < 0.35:
        add("warn" if domain == "navigation" else "info", T(f"Motion is not very purposeful ({fx(d)})", f"运动缺乏目的性（{fx(d)}）"),
            T("Close to a random walk, like OGBench 'explore' data: good coverage, but even the best method reaches only 37% on antmaze-medium-explore (HIQL). " + ("Add purposeful trajectories for navigation." if domain == "navigation" else "Common for manipulation 'play' data."),
              "接近随机游走，类似 OGBench 的 explore 数据：覆盖好，但最好的方法在 antmaze-medium-explore 上也只有 37%（HIQL）。" + ("导航任务建议补充有目的的轨迹。" if domain == "navigation" else "对操作类 play 数据这很常见。")))
    elif _num(d) and d >= 0.6:
        add("good", T(f"Motion is purposeful ({fx(d)})", f"运动目的性强（{fx(d)}）"), T("Trajectories mostly head somewhere; policy extraction is comparatively easy.", "轨迹多是朝某处去的有效运动，策略提取相对容易。"))
    p90 = G["horizon_steps"].get("p90")
    if _num(p90) and p90 >= 500:
        add("info", T(f"Long horizon: the farthest 10% of goals need {it(p90)}+ steps", f"长视界：最远一成目标要走 {it(p90)} 步以上"),
            T("Use a hierarchical method (HIQL) and discount 0.995, as OGBench does for giant mazes and humanoid.", "建议分层方法（HIQL），折扣因子取 0.995。OGBench 在 giant 迷宫和 humanoid 上都用 0.995。"))
    st = [q for q in Dy.get("stochastic_sources") or [] if q.get("stochastic")]
    if st:
        k = max(q["major_destinations"] for q in st)
        add("warn", T(f"{len(st)} stochastic jump sources", f"{len(st)} 个随机跳转源"),
            T(f"From the same region the system lands in {k}+ different places. V-only methods (HIQL, QRL, GCIVL) are optimistic under stochasticity; CRL and GCIQL are safer.",
              f"从同一区域出发，会被送到 {k} 个以上不同位置。只拟合 V 的方法（HIQL、QRL、GCIVL）在随机环境中有乐观偏差，会冒险；CRL 和 GCIQL 更稳。"))
    mk = Dy.get("markov")
    if mk and mk.get("applicable") is not False and _num(mk.get("gain")) and not (al and al["best_effect_step"] == 0):
        if mk["gain"] >= 0.42:
            add("warn", T(f"Actions are strongly non-Markovian (gain {fx(mk['gain'])})", f"动作强非马尔可夫（增益 {fx(mk['gain'])}）"),
                T("Given the state and a hindsight goal, the previous action still predicts the current one: open-loop scripts, correlated noise and human teleoperation intent all do this. OGBench: GCIQL 68% on cube-single play vs 99% on noisy. Consider action chunking or diffusion / flow-matching policies (ACT, Diffusion Policy).",
                  "给定当前状态和后见目标后，上一步动作仍能显著预测当前动作。开环脚本、时间相关噪声、遥操作意图都会这样。OGBench 中 GCIQL 在 cube-single 的 play 数据上 68%，换成 noisy 数据是 99%。考虑 action chunking 或扩散 / 流匹配策略（ACT、Diffusion Policy）。"))
        elif mk["gain"] >= 0.2:
            add("info", T(f"Actions are somewhat time-correlated (gain {fx(mk['gain'])})", f"动作有一定时间相关性（增益 {fx(mk['gain'])}）"),
                T("Not severe, but correlated action noise lowers the fit of single-step policies.", "不算严重，但时间相关的动作噪声会降低单步策略的拟合精度。"))
    if C["last10_gain"] < 0.01 and r["dataset"]["n_episodes"] >= 20:
        add("info", T("More data of the same kind adds little", "再采同类数据，收益已经很小"),
            T(f"The last 10% of episodes add only {pct(C['last10_gain'], 1)} new transitions. Change start / goal distributions or noise instead of repeating collection.",
              f"最后 10% 的 episode 只带来 {pct(C['last10_gain'], 1)} 新的状态转移。想提升覆盖，应该换起点、换目标或加大动作噪声，而不是重复采集。"))
    elif C["last10_gain"] > 0.08:
        add("info", T("Coverage is still growing", "数据覆盖还在增长"),
            T(f"The last 10% of episodes still add {pct(C['last10_gain'])} new transitions; collecting more of the same still pays.", f"最后 10% 的 episode 仍带来 {pct(C['last10_gain'])} 新的转移，继续采集同类数据有收益。"))
    order = {"bad": 0, "warn": 1, "info": 2, "good": 3}
    return [F[0]] + sorted(F[1:], key=lambda f: order[f[0]])


def ref_set(domain, obs_type, a, lang="en"):
    T = L(lang)
    vis = obs_type == "pixel"
    keep = lambda n: n.startswith("visual-") if vis else not n.startswith("visual-")  # noqa: E731
    strip = lambda n: n[len("visual-"):] if n.startswith("visual-") else n  # noqa: E731
    cap = {}
    if domain == "navigation":
        if a["stochastic"]:
            rx, lab = r"^(antmaze|humanoidmaze)-teleport-(navigate|stitch)", T("teleport mazes (stochastic)", "teleport 迷宫（含随机传送）")
            cap["stochastic"] = 1
        elif a["explore"]:
            rx, lab = r"^antmaze-(medium|large|teleport)-explore", T("antmaze explore (random exploration)", "antmaze explore（随机探索数据）")
            cap["explore"] = 1
        elif a["stitch"]:
            rx, lab = r"^(antmaze|humanoidmaze)-(medium|large|giant)-stitch", "antmaze / humanoidmaze stitch"
            cap["stitch"] = 1
        else:
            rx, lab = r"^(antmaze|humanoidmaze)-(medium|large|giant)-navigate", "antmaze / humanoidmaze navigate"
    elif domain == "manipulation":
        if a["nonMarkov"]:
            rx, lab = r"^(cube|scene|puzzle)-.*play", T("cube / scene / puzzle 'play' data (open-loop, correlated noise)", "cube / scene / puzzle 的 play 数据（开环、时间相关噪声）")
            cap["nonMarkov"] = 1
        else:
            rx, lab = r"^(cube|scene|puzzle)-.*noisy", T("cube / scene / puzzle 'noisy' data (closed-loop, white noise)", "cube / scene / puzzle 的 noisy 数据（闭环、白噪声）")
    elif domain == "drawing":
        return [v for n, v in OGB if n.startswith("powderworld")], "powderworld", cap
    else:
        rx = r"^(antmaze-(large|giant)-navigate|humanoidmaze-medium-navigate|cube-(single|double)-play|scene-play|puzzle-3x3-play)"
        lab = T("OGBench's recommended starter datasets", "OGBench 建议的常规起步数据集")
    return [v for n, v in OGB if keep(n) and re.match(rx, strip(n))], lab, cap


def prescribe(r, domain, obs_type="state", lang="en"):
    T = L(lang)
    a = arche(r)
    rows, label, cap = ref_set(domain, obs_type, a, lang)
    base = [sum(v[i] for v in rows) / max(len(rows), 1) for i in range(len(METHODS))]
    out = {m: {"m": m, "base": base[i], "adj": []} for i, m in enumerate(METHODS)}

    def bump(m, v, en, zh):
        out[m]["adj"].append((v, T(en, zh)))

    if a["stochastic"] and not cap.get("stochastic"):
        bump("CRL", 8, "Monte-Carlo value, robust to stochastic jumps", "拟合 Monte Carlo 价值，对随机跳转更稳")
        bump("GCIQL", 4, "learns Q and V, no optimism bias", "同时学 Q 和 V，无乐观偏差")
        bump("HIQL", -6, "V-only, optimistic under stochasticity", "只拟合 V，随机环境中乐观偏差")
        bump("QRL", -8, "assumes deterministic temporal distance", "依赖确定性的时间距离")
        bump("GCIVL", -4, "V-only, optimistic", "只拟合 V，乐观偏差")
    if a["stitch"] and not cap.get("stitch"):
        bump("HIQL", 5, "fits Q*, good at stitching", "拟合 Q*，擅长拼接")
        bump("GCIVL", 2, "fits V*", "拟合 V*")
        bump("GCIQL", 2, "fits Q*", "拟合 Q*")
        bump("CRL", -6, "one-step method, weak stitching", "一步法，拼接能力弱")
        bump("GCBC", -8, "pure imitation cannot stitch", "纯模仿无法拼接")
    if a["longH"]:
        bump("HIQL", 6, "hierarchy eases long horizons", "分层策略缓解长视界")
    if a["nonMarkov"] and not cap.get("nonMarkov"):
        bump("GCIQL", -6, "clearly worse on play-style data", "play 风格数据上明显吃亏")
    for o in out.values():
        o["score"] = o["base"] + sum(v for v, _ in o["adj"])
    ranking = sorted(out.values(), key=lambda o: -o["score"])
    return {"label": label, "n_ref": len(rows), "ranking": ranking, "a": a}


def hyper(r, method, domain, a, obs_type="state"):
    hs = r["graph"]["horizon_steps"]
    p50, p90 = hs.get("p50") or 0, hs.get("p90") or 0
    human = p50 >= 400
    nav, man = domain == "navigation", domain == "manipulation"
    play = a["nonMarkov"]
    gamma = 0.995 if p90 >= 300 else 0.99
    pol = (0, 1) if a["explore"] else (0.5, 0.5) if a["stitch"] else (1, 0)
    alpha = {
        "GCIVL": 3 if domain == "drawing" else 10,
        "GCIQL": (0.01 if a["explore"] else 0.1 if human else 0.3) if nav else (1.0 if play else 0.03) if man else 0.3,
        "QRL": (0.001 if a["explore"] or human else 0.003) if nav else (0.3 if play else 0.03) if man else 0.003,
        "CRL": (0.003 if a["explore"] else 0.1) if nav else (3.0 if play else 0.1) if man else 0.1,
        "HIQL": 10 if a["explore"] else 3, "GCBC": None}[method]
    sub = (100 if human else 25) if nav else 10 if man else int(min(100, max(5, round(p50 / 10))))
    return {"gamma": gamma, "traj": pol[0], "rand": pol[1], "alpha": alpha, "subgoal": sub, "batch": 256 if obs_type == "pixel" else 1024}


def command(method, hp, lang="en"):
    f = ["python main.py", "--env_name=" + L(lang)("<your-dataset>", "<你的数据集>"), f"--agent=agents/{method.lower()}.py", f"--agent.discount={hp['gamma']}"]
    if method == "HIQL":
        f += [f"--agent.low_alpha={hp['alpha']}", f"--agent.high_alpha={hp['alpha']}", f"--agent.subgoal_steps={hp['subgoal']}"]
    elif hp["alpha"] is not None:
        f.append(f"--agent.alpha={hp['alpha']}")
    f += [f"--agent.actor_p_trajgoal={hp['traj']}", f"--agent.actor_p_randomgoal={hp['rand']}"]
    if hp["batch"] != 1024:
        f.append(f"--agent.batch_size={hp['batch']}")
    return " \\\n    ".join(f)


def advice(r, a, lang="en"):
    T = L(lang)
    out, C, G = [], r["coverage"], r["graph"]
    if a["narrow"]:
        out.append(T("Add noise to expert actions and randomise starts and goals. OGBench Fig. 3: cube-single reaches only 6% at sigma = 0 and about 99% at sigma 0.03-0.1.",
                     "给专家动作加噪声再采集，同时随机化起点和目标。OGBench 图 3：cube-single 上 σ = 0 时成功率只有 6%，σ 在 0.03–0.1 时接近 99%。"))
    if C["end_diversity"] < 0.4 and not a["narrow"] and not C.get("returns_to_rest"):
        out.append(T("Vary goals / end points: let each trajectory head somewhere different.", "增加不同的目标或终点：让每条轨迹走向不同的地方。"))
    if a["explore"] and r["scores"].get("domain") == "navigation":
        out.append(T("Add purposeful trajectories (e.g. a noisy expert) and mix them with the exploration data.", "补充有目的的轨迹（如带噪声的专家），与随机探索数据混合使用。"))
    if a["stitch"]:
        out.append(T("Short trajectories are fine, but evaluate on goals that need stitching (see evaluation goals), or results will be inflated.", "短轨迹本身不是问题，但评测时要包含需要拼接的目标（见“评测目标”），否则高估方法表现。"))
    if G.get("traps"):
        out.append(T("Record transitions that leave the enter-only regions, or exclude goals starting there from evaluation.", "为“进得去、出不来”的区域补采离开的数据；否则从这些区域出发的目标在评测中应当排除。"))
    if a["stochastic"]:
        out.append(T("Confirm the jumps are real environment stochasticity; if they come from localisation or sensor faults, fix and re-record.", "确认跳转确实是环境的真实随机性；如果是定位或传感器故障，应修复后重采。"))
    if a["nonMarkov"]:
        out.append(T("Record with a closed-loop controller and i.i.d. noise, or train with action chunking / a more expressive policy.", "录制时让控制器闭环、噪声独立同分布，或在训练中使用 action chunking / 表达力更强的策略。"))
    if C["last10_gain"] < 0.01:
        out.append(T("Collection has saturated: change the start distribution, goal distribution or noise level.", "当前采集方式已经饱和：再采同类数据收益很小，换起点分布、目标分布或噪声水平。"))
    if r["integrity"]["idle_fraction"] > 0.05:
        out.append(T("Trim waiting time at the start and end of recordings, or let the exporter cut still segments.", "录制时裁掉开始和结束的等待时间，或在导出时自动裁剪静止段。"))
    al = r["dynamics"].get("alignment")
    if al and al["best_effect_step"] == 0:
        out.append(T("Check timestamps: the action should be the command issued after observing s_t, not the one that led from s_{t-1} to s_t.", "检查动作与观测的时间戳：动作标签应是“看到 s_t 之后执行的动作”，而不是“从 s_{t-1} 到 s_t 的动作”。"))
    if not out:
        out.append(T("The data is healthy overall. Train directly and evaluate on the multi-goal pairs below.", "数据整体健康。可以直接训练，并用下方的评测目标做多目标评测。"))
    return out


GOAL_NAMES = {"短程": "short", "中程": "medium", "长程": "long", "需拼接": "needs stitching", "最远可达": "farthest reachable"}


def to_markdown(r, lang="en", domain=None, obs_type=None):
    T = L(lang)
    d, s, G, C, I, Dy, A = r["dataset"], r["scores"], r["graph"], r["coverage"], r["integrity"], r["dynamics"], r.get("actions")
    domain = domain or s.get("domain") or "other"
    obs_type = obs_type or d.get("obs_type") or "state"
    lines = [T(f"# GoalWeaver report: {d['name']}", f"# 织径 GoalWeaver 体检报告：{d['name']}"), ""]
    lines.append("> " + T(f"{it(d['n_rows'])} rows · {it(d['n_episodes'])} episodes · state {d['obs_dim']}-D · " + (f"action {d['act_dim']}-D" if d.get("act_dim") else "no actions") + f" · domain {domain} · engine {r['engine']['name']} {r['engine']['version']}",
                          f"{it(d['n_rows'])} 行 · {it(d['n_episodes'])} 条 episode · 状态 {d['obs_dim']} 维 · " + (f"动作 {d['act_dim']} 维" if d.get("act_dim") else "没有动作") + f" · 领域 {domain} · 引擎 {r['engine']['name']} {r['engine']['version']}"))
    sp = d.get("sampled")
    if sp:
        lines += ["", "> " + T(f"Sampled {it(sp['episodes_kept'])} / {it(sp['episodes_total'])} episodes ({it(sp['rows_kept'])} / {it(sp['rows_total'])} rows). Structural metrics are stable under sampling; fault counts cover the sample only.",
                                f"按 episode 抽样 {it(sp['episodes_kept'])} / {it(sp['episodes_total'])} 条（{it(sp['rows_kept'])} / {it(sp['rows_total'])} 行）。结构性指标对抽样稳定；故障计数只覆盖样本。")]
    for n in d.get("notes") or []:
        lines += ["", "> " + n]
    lines += ["", T("## Verdict", "## 结论"), "",
              T("| Grade | Overall | Integrity | Coverage | Reachability | Behaviour |", "| 等级 | 总分 | 完整性 | 覆盖 | 可达 | 行为 |"),
              "|:-:|:-:|:-:|:-:|:-:|:-:|",
              f"| **{s['grade']}** | {round(s['overall'])} | {round(s['integrity'])} | {round(s['coverage'])} | {round(s['reachability'])} | {round(s['behavior'])} |", "",
              T("## Key findings", "## 主要发现"), ""]
    for sev, title, detail in findings(r, lang, domain):
        lines.append(f"- **[{T(*SEV[sev])}] {title}{T('.', '。')}** {detail}")
    mk, al = Dy.get("markov"), Dy.get("alignment")
    lines += ["", T("## Data shape", "## 数据形态"), "", T("| Metric | Value | How to read it |", "| 指标 | 数值 | 怎么看 |"), "|---|---|---|",
              T(f"| Reachability | {pct(G['reach'])} | share of (start, goal) pairs with a path in the data |", f"| 可达率 | {pct(G['reach'])} | 随机起点—目标对在数据里有路的比例 |"),
              T(f"| Stitching necessity | {pct(G['stitch']['necessity'])} | reachable goals that need 2+ trajectories |", f"| 拼接必要度 | {pct(G['stitch']['necessity'])} | 可达目标中需要 2 段以上轨迹的比例 |"),
              T(f"| Directedness | {fx(G['directedness']['median'])} | 1 = purposeful, about 0.25 = random walk |", f"| 目的性 | {fx(G['directedness']['median'])} | 1 为有目的，约 0.25 为随机游走 |"),
              T(f"| Horizon (median / p90) | {it(G['horizon_steps'].get('p50'))} / {it(G['horizon_steps'].get('p90'))} steps | steps between reachable pairs |", f"| 视界（中位 / 90 分位） | {it(G['horizon_steps'].get('p50'))} / {it(G['horizon_steps'].get('p90'))} 步 | 可达状态对之间的步数 |"),
              T(f"| Branching / end diversity | {fx(C['branching'], 1)} / {fx(C['end_diversity'])} | behaviour variety |", f"| 分支度 / 终点多样性 | {fx(C['branching'], 1)} / {fx(C['end_diversity'])} | 行为多样性 |"),
              T(f"| Coverage gain of last 10% | {pct(C['last10_gain'], 1)} | new transitions from more of the same |", f"| 最后 10% 的覆盖增益 | {pct(C['last10_gain'], 1)} | 再采同类数据带来的新转移 |")]
    if A:
        lines.append(T(f"| Action type | {A.get('kind', 'relative')} | absolute = position targets (tests use a_t - s_t) |", f"| 动作类型 | {'绝对位置' if A.get('kind') == 'absolute' else '相对 / 力矩'} | 绝对位置时检验改用 a_t − s_t |"))
    if mk:
        lines.append(T(f"| Markov gain | {fx(mk['gain'])} | >= 0.42 strongly non-Markovian |", f"| 马尔可夫增益 | {fx(mk['gain'])} | ≥ 0.42 为强非马尔可夫 |"))
    if al:
        lines.append(T(f"| Action effect step | e = {al['best_effect_step']} | 1 normal, 0 labels late, >= 2 execution delay |", f"| 动作起效步 | e = {al['best_effect_step']} | 1 正常，0 标签晚一步，≥ 2 执行延迟 |"))
    if r.get("deep"):
        dp = r["deep"]
        lines.append(T("| GPU deep check | ", "| GPU 深度体检 | ") + (dp.get("error") or f"{dp.get('device')}, in-batch retrieval {pct(dp.get('val_acc'), 1)}, temporal consistency {fx(dp.get('time_spearman'))}") + " | |")
    rx = prescribe(r, domain, obs_type, lang)
    lines += ["", T("## Algorithm prescription", "## 算法处方"), "",
              T(f"Baseline = mean OGBench success rate on the closest reference set: **{rx['label']}** ({rx['n_ref']} datasets), adjusted for this data's traits. It ranks what to try first; it is not a success-rate forecast.",
                f"基线取 OGBench 上最相近的一组数据集的平均成功率：**{rx['label']}**（{rx['n_ref']} 个数据集），再按这份数据的特征加减分。它是“先试哪个”的排序，不是成功率预测。"), "",
              T("| Rank | Method | Score | OGBench base | Adjustments |", "| 排名 | 方法 | 得分 | OGBench 基线 | 调整 |"), "|:-:|---|:-:|:-:|---|"]
    for i, o in enumerate(rx["ranking"]):
        adj = "; ".join(f"{v:+d} {w}" for v, w in o["adj"]) or "—"
        lines.append(f"| {i + 1} | {o['m']} | {o['score']:.0f} | {o['base']:.0f} | {adj} |")
    for o in rx["ranking"][:2]:
        hp = hyper(r, o["m"], domain, rx["a"], obs_type)
        lines += ["", T(f"**{o['m']} starting point** (OGBench Tables 10-11; check flag names against the OGBench impls README):", f"**{o['m']} 超参数起点**（OGBench 表 10–11；参数名请对照 OGBench impls 的 README）："), "", "```bash", command(o["m"], hp, lang), "```"]
    lines += ["", T("## Data collection advice", "## 采集建议"), ""] + [f"- {x}" for x in advice(r, rx["a"], lang)]
    g = r.get("eval_goals") or []
    lines += ["", T("## Evaluation goals", "## 评测目标"), "",
              T("Five start-goal pairs from near to far, including ones that need stitching (OGBench Table 4: single-goal evaluation can flip method rankings). Rows are 0-based row indices of the analysed data.",
                "仿照 OGBench 每个任务 5 组起点—目标对，由近到远，包含需要拼接的组合（OGBench 表 4：单一目标评测可能颠倒方法排名）。行号从 0 开始，对应被分析的数据。"), ""]
    if g:
        lines += [T("| Type | ~Steps | Min. segments | Start row | Goal row |", "| 类型 | 约多少步 | 至少拼接 | 起点行 | 目标行 |"), "|---|:-:|:-:|:-:|:-:|"]
        for x in g:
            lines.append(f"| {T(GOAL_NAMES.get(x['name'], x['name']), x['name'])} | {it(x['est_steps'])} | {x['segments']} | {x['start_row']} | {x['goal_row']} |")
    else:
        lines.append(T("Not enough reachable pairs in the data.", "数据里找不到足够的可达目标对。"))
    n_fix = I["nan_episodes"] + I["spikes"] + I["breaks"] + I["isolated_jumps"] + I["duplicates"] + I["idle_mid_runs"] + I["idle_head_episodes"] + I["idle_tail_episodes"]
    lines += ["", T("## Cleaning plan", "## 清洗方案"), ""]
    if n_fix:
        lines.append(T("Default rules: drop NaN and spike frames, split at missing boundaries and isolated jumps, cut frozen stretches, trim idle heads / tails, drop duplicate episodes, drop pieces shorter than 10 frames. Apply and re-check with:",
                       "默认规则：删除 NaN 与尖刺帧，在漏标边界和孤立跳变处切分，剪掉中途冻结段，裁掉首尾空转，去掉重复 episode，丢弃短于 10 帧的片段。执行并复查："))
        lines += ["", "```bash", "python scripts/goalweaver.py clean <source> -o cleaned.npz", "```"]
    else:
        lines.append(T("No logging faults found; nothing to clean.", "没有发现记录故障，无需清洗。"))
    lines += ["", T("_Open the report JSON in the GoalWeaver web viewer (`python scripts/goalweaver.py viewer`) for the 3-D reachability map and per-episode plots._",
                    "_把报告 JSON 拖进织径网页（`python scripts/goalweaver.py viewer` 给出路径）可查看三维可达地图和逐条 episode 曲线。_")]
    return "\n".join(lines) + "\n"


# ----------------------------------------------------------------------------- commands
def resolve_source(src, cache_dir):
    if src.startswith("hf:"):
        repo = src[3:]
    elif not os.path.exists(src) and re.fullmatch(r"[\w.-]+/[\w.-]+", src):
        repo = src
    else:
        return src
    print(f"fetching Hugging Face dataset {repo} (meta/ and data/ only, no videos) ...", file=sys.stderr)
    return loaders.fetch_hf(repo, cache_dir)


def _dims(s):
    return [int(x) for x in s.split(",") if x.strip()] if s else None


def _load(a):
    src = resolve_source(a.source, a.cache_dir)
    spec = {"max_rows": a.max_rows}
    if a.obs:
        spec["obs"] = a.obs
    if a.act is not None:
        spec["act"] = a.act or None
    data = loaders.load(src, spec, workdir=a.cache_dir)
    return src, data


def _guess_domain(a, data):
    if a.domain and a.domain != "auto":
        return a.domain
    fmt = data.get("format") or (data.get("meta") or {}).get("format")
    if fmt == "lerobot":
        return "manipulation"
    return (data.get("meta") or {}).get("domain") or "other"


def _analyze(data, a, domain):
    opts = {"domain": DOMAINS.get(domain, "other")}
    if a.goal_dims:
        opts["goal_dims"] = _dims(a.goal_dims)
    if a.map_dims:
        opts["map_dims"] = _dims(a.map_dims)
    last = [0.0]

    def prog(f, _s, m=""):
        if not a.quiet and f - last[0] >= 0.1:
            last[0] = f
            print(f"  {f:4.0%} {m}", file=sys.stderr)

    rep = engine.analyze(loaders.to_engine(data), opts, progress=prog)
    rep["dataset"]["sampled"] = data.get("sampled")
    rep["dataset"]["notes"] = list((data.get("meta") or {}).get("notes") or [])
    rep["dataset"]["format"] = data.get("format") or rep["dataset"].get("format")
    return rep


def _safe(name):
    return re.sub(r"[^\w.-]+", "_", str(name))[:80] or "dataset"


def cmd_inspect(a):
    src = resolve_source(a.source, a.cache_dir)
    print(json.dumps(loaders.inspect(src, workdir=a.cache_dir), ensure_ascii=False, indent=2, default=str))


def cmd_analyze(a):
    t = time.time()
    _src, data = _load(a)
    domain = _guess_domain(a, data)
    rep = _analyze(data, a, domain)
    if a.deep:
        from reachscope import gpu
        try:
            rep["deep"] = gpu.deep_check(data, steps=a.deep_steps)
        except Exception as e:  # deep check is optional; never fail the main report
            rep["deep"] = {"error": str(e)}
    os.makedirs(a.out_dir, exist_ok=True)
    base = os.path.join(a.out_dir, _safe(rep["dataset"]["name"]) + "_goalweaver")
    with open(base + ".json", "w", encoding="utf-8") as f:
        json.dump(rep, f, ensure_ascii=False)
    md = to_markdown(rep, a.lang, domain, a.obs_type)
    with open(base + f".{a.lang}.md", "w", encoding="utf-8") as f:
        f.write(md)
    print(md)
    print(L(a.lang)(f"Report: {base}.json and {base}.{a.lang}.md ({time.time() - t:.1f}s)", f"报告：{base}.json 与 {base}.{a.lang}.md（{time.time() - t:.1f} 秒）"), file=sys.stderr)


def cmd_summarize(a):
    rep = json.load(open(a.report, encoding="utf-8"))
    print(to_markdown(rep, a.lang, None if a.domain == "auto" else a.domain, a.obs_type))


def cmd_clean(a):
    T = L(a.lang)
    _src, data = _load(a)
    domain = _guess_domain(a, data)
    rep = _analyze(data, a, domain)
    rules = {"drop_nan": True, "drop_spikes": True, "split_breaks": True, "split_jumps": True, "cut_frozen": True,
             "trim_idle": not a.keep_idle, "drop_duplicates": True, "min_len": a.min_len}
    segs = engine.clean_segments(rep, rules)
    st = loaders.save_npz(a.output, data, segs)
    clean = loaders.load(a.output, {})
    rep2 = _analyze(clean, a, domain)
    with open(os.path.splitext(a.output)[0] + "_goalweaver.json", "w", encoding="utf-8") as f:
        json.dump(rep2, f, ensure_ascii=False)
    rows = [("grade", rep["scores"]["grade"], rep2["scores"]["grade"]), ("overall", round(rep["scores"]["overall"]), round(rep2["scores"]["overall"])),
            ("rows", rep["dataset"]["n_rows"], rep2["dataset"]["n_rows"]), ("episodes", rep["dataset"]["n_episodes"], rep2["dataset"]["n_episodes"])]
    for k in ("nan_episodes", "spikes", "breaks", "isolated_jumps", "duplicates", "idle_mid_runs", "idle_head_episodes", "idle_tail_episodes"):
        rows.append((k, rep["integrity"][k], rep2["integrity"][k]))
    print(T(f"Wrote {a.output}: {st['rows']:,} rows in {st['episodes']:,} segments (OGBench npz: observations, actions, terminals).",
            f"已写入 {a.output}：{st['rows']:,} 行，{st['episodes']:,} 段（OGBench npz：observations、actions、terminals）。"))
    print("\n| " + T("Item | Before | After", "项目 | 清洗前 | 清洗后") + " |\n|---|:-:|:-:|")
    for k, b, c in rows:
        print(f"| {k} | {b} | {c} |")


def cmd_demo(a):
    from reachscope import demos
    os.makedirs(a.outdir, exist_ok=True)
    for name, d in demos.all_demos(small=a.small).items():
        p = os.path.join(a.outdir, name + ".npz")
        np.savez_compressed(p, observations=d["observations"], actions=d["actions"], terminals=d["terminals"])
        print(p, d["observations"].shape, d["meta"]["domain"], flush=True)


def cmd_viewer(_a):
    print(os.path.join(HERE, "reachscope", "web", "index.html"))


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv and argv[0] in ("serve", "selftest"):
        from reachscope.__main__ import main as rs_main
        return rs_main(argv)
    ap = argparse.ArgumentParser(prog="goalweaver.py", description="GoalWeaver: diagnose offline embodied-AI trajectory data before training.")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def common(p):
        p.add_argument("source", help="file, LeRobot directory, or hf:org/name")
        p.add_argument("--domain", default="auto", choices=["auto"] + list(DOMAINS), help="task family; auto = LeRobot -> manipulation, otherwise other")
        p.add_argument("--obs", help="observation array / column (default: auto, e.g. observation.state)")
        p.add_argument("--act", help="action array / column; empty string = no actions")
        p.add_argument("--goal-dims", help="state dims that define reaching a goal, e.g. 0,1 for x-y")
        p.add_argument("--map-dims", help="two state dims for the 2-D map, e.g. 0,1")
        p.add_argument("--max-rows", type=int, default=0, help="sample whole episodes up to this many rows (0 = all)")
        p.add_argument("--obs-type", default="state", choices=["state", "pixel"], help="pixel = image observations (state proxy analysed)")
        p.add_argument("--lang", default="en", choices=["en", "zh"])
        p.add_argument("--cache-dir", default=os.path.join(os.getcwd(), ".goalweaver_cache"))
        p.add_argument("--quiet", action="store_true")

    p = sub.add_parser("inspect", help="list arrays / columns and their guessed roles")
    p.add_argument("source")
    p.add_argument("--cache-dir", default=os.path.join(os.getcwd(), ".goalweaver_cache"))
    p.set_defaults(fn=cmd_inspect)
    p = sub.add_parser("analyze", help="full health check -> report JSON + Markdown")
    common(p)
    p.add_argument("-o", "--out-dir", default="goalweaver_reports")
    p.add_argument("--deep", action="store_true", help="GPU deep check (PyTorch)")
    p.add_argument("--deep-steps", type=int, default=None)
    p.set_defaults(fn=cmd_analyze)
    p = sub.add_parser("summarize", help="Markdown summary of an existing report JSON")
    p.add_argument("report")
    p.add_argument("--lang", default="en", choices=["en", "zh"])
    p.add_argument("--domain", default="auto", choices=["auto"] + list(DOMAINS))
    p.add_argument("--obs-type", default=None, choices=["state", "pixel"])
    p.set_defaults(fn=cmd_summarize)
    p = sub.add_parser("clean", help="apply the cleaning plan, write .npz and re-check")
    common(p)
    p.add_argument("-o", "--output", required=True)
    p.add_argument("--min-len", type=int, default=10)
    p.add_argument("--keep-idle", action="store_true", help="do not trim idle heads / tails")
    p.set_defaults(fn=cmd_clean)
    p = sub.add_parser("demo", help="write the synthetic calibration datasets as .npz")
    p.add_argument("outdir")
    p.add_argument("--small", action="store_true")
    p.set_defaults(fn=cmd_demo)
    p = sub.add_parser("viewer", help="print the path of the offline web viewer")
    p.set_defaults(fn=cmd_viewer)
    sub.add_parser("serve", help="web platform + HTTP API (python goalweaver.py serve --help)")
    sub.add_parser("selftest", help="check every metric on datasets whose answers are known")
    a = ap.parse_args(argv)
    a.fn(a)


if __name__ == "__main__":
    main()
