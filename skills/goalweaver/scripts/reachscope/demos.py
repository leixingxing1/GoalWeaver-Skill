"""Synthetic datasets that mimic real embodied-data *styles* (not the datasets themselves).

``arm-teleop`` imitates a LeRobot SO-100 leader-follower pick-and-place recording;
the maze and puzzle sets imitate OGBench dataset styles.

They exist so the analysis engine can be calibrated on data whose character is
known in advance: navigate / stitch / explore / narrow expert / stochastic
teleport / faulty logs / Lights-Out "play" (open-loop, correlated noise) vs
"noisy" (closed-loop, white noise).  The JavaScript front end ships the same
generators so the web demo and the Python engine see the same kinds of data.
"""
from __future__ import annotations

import math
from collections import deque

import numpy as np


class Mulberry32:
    """Tiny deterministic PRNG (same algorithm as the front end)."""

    def __init__(self, seed: int):
        self.a = seed & 0xFFFFFFFF
        self._spare = None

    def random(self) -> float:
        self.a = (self.a + 0x6D2B79F5) & 0xFFFFFFFF
        t = self.a
        t = ((t ^ (t >> 15)) * (1 | t)) & 0xFFFFFFFF
        t = (((t + (((t ^ (t >> 7)) * (61 | t)) & 0xFFFFFFFF)) & 0xFFFFFFFF) ^ t)
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    def normal(self) -> float:
        if self._spare is not None:
            v, self._spare = self._spare, None
            return v
        u = max(self.random(), 1e-12)
        v = self.random()
        r = math.sqrt(-2.0 * math.log(u))
        self._spare = r * math.sin(2 * math.pi * v)
        return r * math.cos(2 * math.pi * v)

    def randint(self, n: int) -> int:
        return min(n - 1, int(self.random() * n))

    def uniform(self, lo: float, hi: float) -> float:
        return lo + (hi - lo) * self.random()


MEDIUM = [
    "########",
    "#OO##OO#",
    "#OO#OOO#",
    "##OOO###",
    "#OO#OOO#",
    "#O#OO#O#",
    "#OOO#OO#",
    "########",
]

# B = black hole (teleport source), W = white hole (destination), P = sealed pocket (also a destination)
TELEPORT = [
    "##########",
    "#OOOO#OOO#",
    "#O##B#O#O#",
    "#W#OOOO#O#",
    "#OOO##OBW#",
    "###O#OO#O#",
    "#P#OOO#OO#",
    "##########",
]


class Maze:
    def __init__(self, layout):
        self.layout = layout
        self.H = len(layout)
        self.W = len(layout[0])
        self.free = [[ch != "#" for ch in row] for row in layout]
        self.cells = [(r, c) for r in range(self.H) for c in range(self.W) if self.free[r][c]]
        self.black = [(r, c) for (r, c) in self.cells if layout[r][c] == "B"]
        self.white = [(r, c) for (r, c) in self.cells if layout[r][c] in "WP"]
        self.pocket = [(r, c) for (r, c) in self.cells if layout[r][c] == "P"]
        self._next = {}
        self._dist = {}
        for g in self.cells:
            nxt, dist = self._bfs(g)
            self._next[g] = nxt
            self._dist[g] = dist

    def center(self, cell):
        r, c = cell
        return c + 0.5, (self.H - 1 - r) + 0.5

    def cell_of(self, x, y):
        c = int(math.floor(x))
        r = self.H - 1 - int(math.floor(y))
        return r, c

    def is_free_point(self, x, y, m=0.15):
        for dx in (-m, m):
            for dy in (-m, m):
                r, c = self.cell_of(x + dx, y + dy)
                if r < 0 or r >= self.H or c < 0 or c >= self.W or not self.free[r][c]:
                    return False
        return True

    def _bfs(self, goal):
        dist = {goal: 0}
        nxt = {goal: goal}
        q = deque([goal])
        while q:
            r, c = q.popleft()
            for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                n = (r + dr, c + dc)
                if 0 <= n[0] < self.H and 0 <= n[1] < self.W and self.free[n[0]][n[1]] and n not in dist:
                    dist[n] = dist[(r, c)] + 1
                    nxt[n] = (r, c)
                    q.append(n)
        return nxt, dist

    def step(self, x, y, ax, ay, speed=0.1):
        nx = x + speed * ax
        if self.is_free_point(nx, y):
            x = nx
        ny = y + speed * ay
        if self.is_free_point(x, ny):
            y = ny
        return x, y


def _expert_action(mz, x, y, goal, sigma, rng):
    cell = mz.cell_of(x, y)
    nxt = mz._next[goal].get(cell)
    if nxt is None or cell == goal:
        tx, ty = mz.center(goal)
    else:
        tx, ty = mz.center(nxt)
    dx, dy = tx - x, ty - y
    n = math.hypot(dx, dy)
    if n > 1e-9:
        dx, dy = dx / n, dy / n
    ax = max(-1.0, min(1.0, dx + sigma * rng.normal()))
    ay = max(-1.0, min(1.0, dy + sigma * rng.normal()))
    return ax, ay


def _finish(obs, act, ends, name, meta):
    obs = np.asarray(obs, dtype=np.float32)
    act = np.asarray(act, dtype=np.float32)
    terminals = np.zeros(len(obs), dtype=np.float32)
    terminals[np.asarray(ends) - 1] = 1.0
    return {"observations": obs, "actions": act, "terminals": terminals, "name": name, "meta": meta}


def maze_dataset(kind: str, seed: int = 1, target: int = 80000):
    rng = Mulberry32(seed)
    mz = Maze(TELEPORT if kind == "teleport" else MEDIUM)
    obs, act, ends = [], [], []
    cells = [c for c in mz.cells if c not in mz.pocket]

    def rollout(start_xy, length, policy):
        x, y = start_xy
        vx = vy = 0.0
        for t in range(length):
            ax, ay, stop = policy(t, x, y)
            obs.append([x, y, vx, vy])
            act.append([ax, ay])
            if stop:
                break
            px, py = x, y
            x, y = mz.step(x, y, ax, ay)
            if kind == "teleport" and mz.cell_of(x, y) in mz.black:
                wx, wy = mz.center(mz.white[rng.randint(len(mz.white))])
                x, y = wx + rng.uniform(-0.2, 0.2), wy + rng.uniform(-0.2, 0.2)
            vx, vy = (x - px) / 0.1, (y - py) / 0.1
            vx = max(-3.0, min(3.0, vx))
            vy = max(-3.0, min(3.0, vy))
        ends.append(len(obs))

    if kind in ("navigate", "teleport"):
        while len(obs) < target:
            s = cells[rng.randint(len(cells))]
            cx, cy = mz.center(s)
            state = {"goal": cells[rng.randint(len(cells))]}

            def pol(t, x, y, state=state):
                cell = mz.cell_of(x, y)
                if cell in mz.pocket:
                    return rng.uniform(-1, 1), rng.uniform(-1, 1), False
                gx, gy = mz.center(state["goal"])
                if math.hypot(gx - x, gy - y) < 0.25:
                    state["goal"] = cells[rng.randint(len(cells))]
                ax, ay = _expert_action(mz, x, y, state["goal"], 0.3, rng)
                return ax, ay, False

            rollout((cx + rng.uniform(-0.3, 0.3), cy + rng.uniform(-0.3, 0.3)), 500, pol)
    elif kind == "stitch":
        while len(obs) < target:
            s = cells[rng.randint(len(cells))]
            near = [c for c, d in mz._dist[s].items() if 1 <= d <= 3]
            goal = near[rng.randint(len(near))]
            cx, cy = mz.center(s)
            gx, gy = mz.center(goal)

            def pol(t, x, y, goal=goal, gx=gx, gy=gy):
                if math.hypot(gx - x, gy - y) < 0.2:
                    return 0.0, 0.0, True
                ax, ay = _expert_action(mz, x, y, goal, 0.3, rng)
                return ax, ay, False

            rollout((cx + rng.uniform(-0.3, 0.3), cy + rng.uniform(-0.3, 0.3)), 60, pol)
    elif kind == "explore":
        while len(obs) < target:
            s = cells[rng.randint(len(cells))]
            cx, cy = mz.center(s)
            state = {"dx": 0.0, "dy": 0.0}

            def pol(t, x, y, state=state):
                if t % 10 == 0:
                    ang = rng.uniform(0, 2 * math.pi)
                    state["dx"], state["dy"] = math.cos(ang), math.sin(ang)
                ax = max(-1.0, min(1.0, state["dx"] + 1.0 * rng.normal()))
                ay = max(-1.0, min(1.0, state["dy"] + 1.0 * rng.normal()))
                return ax, ay, False

            rollout((cx + rng.uniform(-0.3, 0.3), cy + rng.uniform(-0.3, 0.3)), 800, pol)
    elif kind == "narrow":
        start = min(cells, key=lambda c: (-c[0], c[1]))  # bottom-left
        goal = min(cells, key=lambda c: (c[0], -c[1]))   # top-right
        gx, gy = mz.center(goal)
        while len(obs) < target:
            cx, cy = mz.center(start)

            def pol(t, x, y):
                if math.hypot(gx - x, gy - y) < 0.2:
                    return 0.0, 0.0, True
                ax, ay = _expert_action(mz, x, y, goal, 0.0, rng)
                return ax, ay, False

            rollout((cx + rng.uniform(-0.05, 0.05), cy + rng.uniform(-0.05, 0.05)), 400, pol)
    else:
        raise ValueError(kind)
    meta = {"layout": "teleport" if kind == "teleport" else "medium", "state_dims": ["x", "y", "vx", "vy"],
            "map_dims": [0, 1], "goal_dims": [0, 1], "domain": "navigation"}
    return _finish(obs, act, ends, f"maze-{kind}", meta)


def faulty_dataset(seed: int = 7, n_eps: int = 120, ep_len: int = 400):
    """Navigate-style logs with realistic recording faults injected."""
    rng = Mulberry32(seed)
    mz = Maze(MEDIUM)
    cells = list(mz.cells)
    homes = [cells[3], cells[12], cells[20]]
    episodes = []
    for e in range(n_eps):
        home = homes[rng.randint(3)]
        cx, cy = mz.center(home)
        x, y = cx + rng.uniform(-0.1, 0.1), cy + rng.uniform(-0.1, 0.1)
        goal = cells[rng.randint(len(cells))]
        vx = vy = 0.0
        o, a = [], []
        head = int(rng.uniform(20, 60)) if rng.random() < 0.5 else 0
        tail = int(rng.uniform(20, 60)) if rng.random() < 0.4 else 0
        for t in range(head):
            o.append([x, y, 0.0, 0.0, 0.0])
            a.append([0.0, 0.0])
        for t in range(ep_len - head - tail):
            gx, gy = mz.center(goal)
            if math.hypot(gx - x, gy - y) < 0.25:
                goal = cells[rng.randint(len(cells))]
            ax, ay = _expert_action(mz, x, y, goal, 0.3, rng)
            o.append([x, y, vx, vy, 0.0])
            a.append([ax, ay])
            px, py = x, y
            x, y = mz.step(x, y, ax, ay)
            vx, vy = (x - px) / 0.1, (y - py) / 0.1
        for t in range(tail):
            o.append([x, y, 0.0, 0.0, 0.0])
            a.append([0.0, 0.0])
        episodes.append((np.array(o, np.float32), np.array(a, np.float32)))

    # frozen sensor in the middle of 3 episodes: state stops updating while the robot keeps moving
    for e in (5, 17, 33):
        o, _ = episodes[e]
        s0 = 150
        o[s0:s0 + 80, :] = o[s0]
    # action labels recorded one step late (a_rec[t] = a_true[t-1]) for every episode
    for i, (o, a) in enumerate(episodes):
        lag = np.vstack([a[:1], a[:-1]])
        episodes[i] = (o, lag)
    # exact duplicates
    for src in (2, 9, 14, 40, 41, 77):
        o, a = episodes[src]
        episodes.append((o.copy(), a.copy()))

    obs = np.concatenate([o for o, _ in episodes])
    act = np.concatenate([a for _, a in episodes])
    lens = [len(o) for o, _ in episodes]
    ends = list(np.cumsum(lens))
    # NaN rows
    starts = [0] + ends[:-1]
    for e in (3, 21, 60):
        s = starts[e] + 200
        obs[s:s + 5, 0] = np.nan
    # single-step spikes
    for k in range(30):
        e = 1 + rng.randint(len(lens) - 2)
        r = starts[e] + 50 + rng.randint(lens[e] - 100)
        obs[r, 0] += 6.0
    # missing episode boundaries: merge 8 pairs
    drop = set()
    for e in (10, 25, 38, 52, 66, 80, 94, 108):
        drop.add(ends[e - 1])
    ends = [b for b in ends if b not in drop]
    meta = {"layout": "medium", "state_dims": ["x", "y", "vx", "vy", "aux"], "map_dims": [0, 1],
            "goal_dims": [0, 1], "domain": "navigation",
            "injected": {"nan_episodes": 3, "spikes": 30, "merged_boundaries": 8, "duplicates": 6,
                         "frozen_segments": 3, "dead_dims": 1, "action_lag": 1}}
    return _finish(obs, act, ends, "maze-faulty", meta)


def _lights_out_toggle(b, i, j):
    for di, dj in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)):
        u, v = i + di, j + dj
        if 0 <= u < 3 and 0 <= v < 3:
            b[u * 3 + v] = 1.0 - b[u * 3 + v]


def puzzle_dataset(style: str, seed: int = 3, n_eps: int = 60, ep_len: int = 1000):
    """3x3 Lights-Out pressed by a 3-D cursor (x, y, z) - a toy version of OGBench puzzle."""
    rng = Mulberry32(seed + (0 if style == "play" else 101))
    obs, act, ends = [], [], []
    for e in range(n_eps):
        x, y, z = rng.uniform(0.2, 2.8), rng.uniform(0.2, 2.8), 0.8
        b = [float(rng.random() < 0.5) for _ in range(9)]
        sig_ep = rng.uniform(0.1, 0.6)
        plan = []           # open-loop action queue for "play"
        ou = [0.0, 0.0]
        target = None
        for t in range(ep_len):
            if style == "play":
                if not plan:
                    i, j = rng.randint(3), rng.randint(3)
                    tx, ty = i + 0.5 + rng.uniform(-0.1, 0.1), j + 0.5 + rng.uniform(-0.1, 0.1)
                    dist = math.hypot(tx - x, ty - y)
                    n = max(1, int(math.ceil(dist / 0.15)))
                    ux, uy = (tx - x) / n / 0.15, (ty - y) / n / 0.15
                    plan = [(ux, uy, 1.0)] * n + [(0.0, 0.0, -1.0)] * 4 + [(0.0, 0.0, 1.0)] * 4
                ux, uy, uz = plan.pop(0)
                ou[0] += -0.2 * ou[0] + 0.25 * rng.normal()
                ou[1] += -0.2 * ou[1] + 0.25 * rng.normal()
                ax, ay, az = ux + ou[0], uy + ou[1], uz
            else:
                if target is None:
                    i, j = rng.randint(3), rng.randint(3)
                    target = (i + 0.5, j + 0.5)
                tx, ty = target
                d = math.hypot(tx - x, ty - y)
                ax = max(-1.0, min(1.0, (tx - x) / 0.15)) + sig_ep * rng.normal()
                ay = max(-1.0, min(1.0, (ty - y) / 0.15)) + sig_ep * rng.normal()
                az = (-1.0 if d < 0.12 else 1.0) + 0.3 * rng.normal()
            ax, ay, az = (max(-1.0, min(1.0, v)) for v in (ax, ay, az))
            obs.append([x, y, z] + b)
            act.append([ax, ay, az])
            nz = min(1.0, max(0.0, z + 0.25 * az))
            x = min(3.0, max(0.0, x + 0.15 * ax))
            y = min(3.0, max(0.0, y + 0.15 * ay))
            if z >= 0.2 > nz:
                i, j = int(math.floor(x)), int(math.floor(y))
                i, j = min(2, max(0, i)), min(2, max(0, j))
                if math.hypot(x - (i + 0.5), y - (j + 0.5)) < 0.35:
                    _lights_out_toggle(b, i, j)
                    target = None
            z = nz
        ends.append(len(obs))
    meta = {"state_dims": ["x", "y", "z"] + [f"b{k}" for k in range(9)], "map_dims": None,
            "goal_dims": None, "domain": "manipulation"}
    return _finish(obs, act, ends, f"puzzle-{style}", meta)



# ----------------------------------------------------------------------------- robot-arm teleoperation (LeRobot style)

ARM_JOINTS = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"]


def _arm_ik(x, y, z):
    """Joint angles (degrees) that put an SO-100-like 5-DoF arm's gripper at (x, y, z), pointing down."""
    l1, l2, h0, tool = 0.116, 0.135, 0.06, 0.10
    pan = math.atan2(y, x)
    r = math.hypot(x, y)
    zz = z + tool - h0
    d = min(l1 + l2 - 1e-3, math.hypot(r, zz))
    c2 = max(-1.0, min(1.0, (d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2)))
    elbow = math.acos(c2)
    lift = math.atan2(zz, r) + math.atan2(l2 * math.sin(elbow), l1 + l2 * math.cos(elbow))
    wrist = -(lift - elbow) - math.pi / 2
    deg = 180.0 / math.pi
    return [pan * deg, (math.pi / 2 - lift) * deg, (elbow - math.pi / 2) * deg, wrist * deg]


def arm_teleop_dataset(seed: int = 11, n_eps: int = 60, return_home: bool = False):
    """Pick-and-place by leader-follower teleoperation, in the shape of a LeRobot SO-100 dataset.

    observation = follower joint positions (5 joints + gripper, degrees / opening);
    action      = leader joint positions the operator is holding (absolute targets).
    The follower tracks the leader with a first-order lag, the operator's hand has
    a slow tremor, recordings start before and stop after the motion (idle head/tail),
    some grasps slip and are retried, two episodes contain a frozen encoder stretch
    and the last episode is an accidental duplicate from a dataset merge.
    """
    rng = Mulberry32(seed)
    home = [0.0, 0.0, 0.0, -10.0, 0.0, 1.0]
    obs, act, ends = [], [], []
    ep_rows = []
    freeze_eps = (13, 37)
    for e in range(n_eps):
        cx, cy = rng.uniform(0.14, 0.26), rng.uniform(-0.12, 0.12)
        side = 1.0 if rng.random() < 0.5 else -1.0
        bx, by = rng.uniform(0.03, 0.12), side * rng.uniform(0.15, 0.24)
        roll = rng.uniform(-40.0, 40.0)
        pace = rng.uniform(0.8, 1.35)

        def pose(x, y, z, g, roll=roll):
            j = _arm_ik(x, y, z)
            return [j[0], j[1], j[2], j[3], roll, g]

        hover, grasp, lift = pose(cx, cy, 0.09, 1.0), pose(cx, cy, 0.015, 1.0), pose(cx, cy, 0.12, 0.0)
        closed = pose(cx, cy, 0.015, 0.0)
        over_bin, drop = pose(bx, by, 0.14, 0.0), pose(bx, by, 0.07, 0.0)
        opened = pose(bx, by, 0.07, 1.0)
        plan = [(home, int(rng.uniform(10, 45))), (hover, int(55 * pace)), (grasp, int(24 * pace)), (closed, int(rng.uniform(10, 18))), (lift, int(24 * pace))]
        if rng.random() < 0.18:  # grasp slipped: go down and try again
            plan += [(grasp, int(22 * pace)), (closed, int(rng.uniform(10, 18))), (lift, int(24 * pace))]
        rest = pose(bx, by, 0.15, 1.0)
        plan += [(over_bin, int(60 * pace)), (drop, int(18 * pace)), (opened, int(rng.uniform(8, 14))), (rest, int(18 * pace))]
        if return_home:
            plan.append((home, int(55 * pace)))
        plan.append((home if return_home else rest, int(rng.uniform(6, 40))))
        q = list(home)
        lead = list(home)
        ou = [0.0] * 5
        rows_o, rows_a = [], []
        last = len(plan) - 1
        for pi, (target, n) in enumerate(plan):
            n = max(1, n)
            a0 = list(lead)
            still = pi == 0 or pi == last  # operator's hand is off the leader arm
            for k in range(n):
                s = (k + 1) / n
                mj = s * s * s * (10 - 15 * s + 6 * s * s)
                for j in range(6):
                    lead[j] = a0[j] + (target[j] - a0[j]) * mj
                cmd = list(lead)
                for j in range(5):
                    ou[j] += -0.08 * ou[j] + (0.0 if still else 0.35) * rng.normal()
                    if still:
                        ou[j] *= 0.5
                    cmd[j] += ou[j]
                cmd[5] = min(1.0, max(0.0, cmd[5]))
                rows_o.append([round(v, 3) for v in q])
                rows_a.append([round(v, 3) for v in cmd])
                for j in range(5):
                    q[j] += 0.45 * (cmd[j] - q[j]) + (0.004 if still else 0.05) * rng.normal()
                g = q[5] + 0.5 * (cmd[5] - q[5])
                q[5] = max(0.32, g) if target[5] < 0.5 else g  # a closed gripper stops on the cube
        if e in freeze_eps:  # encoder freeze: the same reading is logged for 24 frames
            a = int(len(rows_o) * 0.45)
            for t in range(a + 1, a + 25):
                rows_o[t] = list(rows_o[a])
        ep_rows.append((rows_o, rows_a))
        obs += rows_o
        act += rows_a
        ends.append(len(obs))
    dup_o, dup_a = ep_rows[min(21, len(ep_rows) - 1)]  # merged twice by mistake
    obs += [list(r) for r in dup_o]
    act += [list(r) for r in dup_a]
    ends.append(len(obs))
    meta = {"state_dims": list(ARM_JOINTS), "map_dims": None, "goal_dims": None, "domain": "manipulation", "fps": 30}
    return _finish(obs, act, ends, "arm-teleop-home" if return_home else "arm-teleop", meta)


def all_demos(small: bool = False):
    t = 40000 if small else 80000
    return {
        "arm-teleop": arm_teleop_dataset(11, 40 if small else 60),
        "maze-navigate": maze_dataset("navigate", 1, t),
        "maze-stitch": maze_dataset("stitch", 2, t),
        "maze-explore": maze_dataset("explore", 3, t),
        "maze-narrow": maze_dataset("narrow", 4, t // 2),
        "maze-teleport": maze_dataset("teleport", 5, t),
        "maze-faulty": faulty_dataset(7),
        "puzzle-play": puzzle_dataset("play", 3, 40 if small else 60),
        "puzzle-noisy": puzzle_dataset("noisy", 3, 40 if small else 60),
    }
