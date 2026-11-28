"""Dataset loaders for the server / CLI.

`inspect(path)` returns the same structure the browser inspector uses, and
`load(path, spec)` returns {"observations", "actions", "starts", "ends", "name", "meta", "extras"}.
Optional dependencies: h5py (HDF5), pandas + pyarrow (LeRobot parquet), huggingface_hub (HF datasets).
"""
from __future__ import annotations

import csv
import io
import json
import os
import zipfile

import numpy as np
from numpy.lib import format as npf

OBS_KEYS = ["observations", "obs", "observation", "states", "state"]
ACT_KEYS = ["actions", "action", "acts", "act"]
BOUNDARY_KEYS = {"terminals", "timeouts", "dones", "episode_ends", "episode_index", "episode_lengths", "path_lengths"}


class LoadError(Exception):
    pass


# ----------------------------------------------------------------------------- format detection

def detect(path: str) -> str:
    p = path.lower()
    if os.path.isdir(path):
        if os.path.exists(os.path.join(path, "meta", "info.json")):
            return "lerobot"
        raise LoadError("目录里没有 meta/info.json，不是 LeRobot 数据集")
    if p.endswith((".hdf5", ".h5")):
        return "hdf5"
    if p.endswith((".csv", ".tsv", ".txt")):
        return "csv"
    if p.endswith(".json"):
        return "json"
    if p.endswith((".npz", ".zip")):
        with zipfile.ZipFile(path) as z:
            names = z.namelist()
        if any(n.endswith("meta/info.json") for n in names):
            return "lerobot-zip"
        if any(n.endswith(".npy") for n in names):
            return "npz"
        raise LoadError("压缩包里既没有 .npy 数组，也不是 LeRobot 数据集")
    if p.endswith(".npy"):
        return "npy"
    raise LoadError("不支持的文件类型：" + os.path.basename(path))


# ----------------------------------------------------------------------------- npz

def _npz_headers(path):
    out = []
    with zipfile.ZipFile(path) as z:
        for info in z.infolist():
            if not info.filename.endswith(".npy"):
                continue
            with z.open(info) as f:
                ver = npf.read_magic(f)
                if ver == (1, 0):
                    shape, fortran, dtype = npf.read_array_header_1_0(f)
                else:
                    shape, fortran, dtype = npf.read_array_header_2_0(f)
            key = os.path.basename(info.filename)[:-4]
            out.append({"key": key, "shape": list(shape), "dtype": dtype.str, "bytes": int(info.file_size),
                        "compressed": info.compress_type == zipfile.ZIP_DEFLATED})
    return out


def guess_roles(arrays):
    keys = [a["key"] for a in arrays]
    by = {a["key"]: a for a in arrays}
    obs = next((k for k in OBS_KEYS if k in keys), None) or (keys[0] if keys else None)
    act = next((k for k in ACT_KEYS if k in keys), None)
    note = None
    if obs and len(by[obs]["shape"]) > 2:
        if "qpos" in keys:
            note = "观测是图像（" + "×".join(map(str, by[obs]["shape"])) + "），用 qpos 作为状态代理"
            obs = "qpos"
        else:
            note = "观测是图像；请提供低维状态（如 qpos），或在高级流程中先提取特征"
    n = by[obs]["shape"][0] if obs else 0
    if "terminals" in keys and "timeouts" in keys:
        boundary = {"type": "flags", "keys": ["terminals", "timeouts"]}
    elif "terminals" in keys:
        boundary = {"type": "flags", "keys": ["terminals"]}
    elif "dones" in keys:
        boundary = {"type": "flags", "keys": ["dones"]}
    elif "episode_ends" in keys:
        boundary = {"type": "ends", "key": "episode_ends"}
    elif "episode_index" in keys:
        boundary = {"type": "index", "key": "episode_index"}
    elif "episode_lengths" in keys or "path_lengths" in keys:
        boundary = {"type": "lengths", "key": "episode_lengths" if "episode_lengths" in keys else "path_lengths"}
    else:
        boundary = {"type": "single"}
    skip = {obs, act, "observations", "next_observations"} | BOUNDARY_KEYS
    extras = [a["key"] for a in arrays if a["key"] not in skip and a["shape"] and a["shape"][0] == n and len(a["shape"]) <= 2]
    return {"obs": obs, "act": act, "boundary": boundary, "extras": extras, "note": note, "n_rows": n,
            "ogbench_like": "terminals" in keys and "timeouts" not in keys and "observations" in keys,
            "d4rl_like": "timeouts" in keys}


def boundaries(n, boundary, arrays):
    b = boundary or {"type": "single"}
    t = b.get("type", "single")
    if t == "flags":
        flag = np.zeros(n, dtype=bool)
        for k in b["keys"]:
            flag |= np.asarray(arrays[k]).reshape(-1)[:n] > 0.5
        ends = np.where(flag)[0] + 1
    elif t == "ends":
        ends = np.asarray(arrays[b["key"]]).astype(np.int64).reshape(-1)
    elif t == "lengths":
        ends = np.cumsum(np.asarray(arrays[b["key"]]).astype(np.int64).reshape(-1))
    elif t == "index":
        a = np.asarray(arrays[b["key"]]).reshape(-1)
        ends = np.where(a[1:] != a[:-1])[0] + 1
    elif t == "fixed":
        L = max(2, int(b.get("length", 1000)))
        ends = np.arange(L, n, L)
    else:
        ends = np.array([], dtype=np.int64)
    ends = np.unique(ends[(ends > 0) & (ends <= n)])
    if len(ends) == 0 or ends[-1] != n:
        ends = np.r_[ends, n]
    starts = np.r_[0, ends[:-1]]
    return starts.astype(np.int64), ends.astype(np.int64)


def _sample(starts, ends, max_rows, seed=7):
    n = int(ends[-1])
    if not max_rows or n <= max_rows:
        return None
    rng = np.random.default_rng(seed)
    order = rng.permutation(len(starts))
    keep, tot = [], 0
    for e in order:
        if tot >= max_rows:
            break
        keep.append(int(e))
        tot += int(ends[e] - starts[e])
    return np.sort(np.array(keep))


def _finish(name, fmt, obs, act, starts, ends, extras, notes, max_rows, seed):
    keep = _sample(starts, ends, max_rows, seed)
    sampled = None
    if keep is not None:
        idx = np.concatenate([np.arange(starts[e], ends[e]) for e in keep])
        lens = (ends - starts)[keep]
        sampled = {"episodes_kept": int(len(keep)), "episodes_total": int(len(starts)), "rows_kept": int(len(idx)),
                   "rows_total": int(ends[-1]), "original_episode_ids": keep.tolist(),
                   "original_starts": starts[keep].tolist()}
        obs = obs[idx]
        act = act[idx] if act is not None else None
        extras = {k: v[idx] for k, v in extras.items()}
        ends = np.cumsum(lens)
        starts = ends - lens
    return {"name": name, "observations": obs, "actions": act, "starts": starts, "ends": ends, "extras": extras,
            "meta": {"format": fmt, "notes": notes}, "sampled": sampled}


def _load_npz(path, spec, progress):
    heads = {a["key"]: a for a in _npz_headers(path)}
    g = guess_roles(list(heads.values()))
    obs_key = spec.get("obs") or g["obs"]
    act_key = spec.get("act") if "act" in spec else g["act"]
    if not obs_key or obs_key not in heads:
        raise LoadError("找不到状态数组 " + str(obs_key))
    if len(heads[obs_key]["shape"]) > 2:
        raise LoadError("状态数组是图像。请选择 qpos 等低维状态数组")
    z = np.load(path, allow_pickle=False)
    progress(0.05, "read", "读取 " + obs_key)
    obs = np.asarray(z[obs_key])
    if obs.ndim == 1:
        obs = obs[:, None]
    n = len(obs)
    act = None
    if act_key:
        progress(0.1, "read", "读取 " + act_key)
        act = np.asarray(z[act_key])
        if act.ndim == 1:
            act = act[:, None]
        if len(act) != n:
            raise LoadError("动作与状态的行数不一致")
    b = spec.get("boundary") or g["boundary"]
    need = list(b.get("keys", [])) + ([b["key"]] if b.get("key") else [])
    arrays = {k: np.asarray(z[k]) for k in need}
    starts, ends = boundaries(n, b, arrays)
    extras = {}
    for k in spec.get("extras", g["extras"]) or []:
        if k in heads and heads[k]["shape"] and heads[k]["shape"][0] == n:
            extras[k] = np.asarray(z[k])
    notes = [g["note"]] if g["note"] and obs_key == "qpos" else []
    name = os.path.basename(path).rsplit(".", 1)[0]
    return _finish(name, "npz", obs, act, starts, ends, extras, notes, spec.get("max_rows"), spec.get("seed", 7))


# ----------------------------------------------------------------------------- hdf5

def _h5():
    try:
        import h5py  # noqa: F401
        return h5py
    except ImportError as e:
        raise LoadError("读取 HDF5 需要安装 h5py：pip install h5py") from e


def _inspect_hdf5(path):
    h5py = _h5()
    with h5py.File(path, "r") as f:
        eps = sorted([k for k in f.keys() if k.startswith("episode_")], key=lambda k: int(k.split("_")[-1]) if k.split("_")[-1].isdigit() else 0)
        if eps:  # Minari
            n_obs = sum(f[k]["observations"].shape[0] for k in eps if "observations" in f[k] and hasattr(f[k]["observations"], "shape"))
            o0 = f[eps[0]].get("observations")
            a0 = f[eps[0]].get("actions")
            arrays = [{"key": "observations", "shape": [n_obs] + list(o0.shape[1:]) if hasattr(o0, "shape") else [n_obs, 0], "dtype": str(getattr(o0, "dtype", "")), "bytes": 0, "compressed": False},
                      {"key": "actions", "shape": [n_obs] + list(a0.shape[1:]), "dtype": str(a0.dtype), "bytes": 0, "compressed": False},
                      {"key": "episode_index", "shape": [n_obs], "dtype": "<i8", "bytes": 0, "compressed": False}]
            g = {"obs": "observations", "act": "actions", "boundary": {"type": "index", "key": "episode_index"}, "extras": [], "note": "Minari 格式：每个 episode 的观测比动作多一帧，动作末尾补 0 对齐", "n_rows": n_obs, "ogbench_like": False, "d4rl_like": False}
            return {"kind": "npz", "format": "minari", "arrays": arrays, "guess": g}
        arrays = []
        for k, v in f.items():
            if hasattr(v, "shape") and len(v.shape) >= 1:
                arrays.append({"key": k, "shape": list(v.shape), "dtype": str(v.dtype), "bytes": int(v.size * v.dtype.itemsize), "compressed": False})
        return {"kind": "npz", "format": "hdf5", "arrays": arrays, "guess": guess_roles(arrays)}


def _load_hdf5(path, spec, progress):
    h5py = _h5()
    name = os.path.basename(path).rsplit(".", 1)[0]
    with h5py.File(path, "r") as f:
        eps = sorted([k for k in f.keys() if k.startswith("episode_")], key=lambda k: int(k.split("_")[-1]) if k.split("_")[-1].isdigit() else 0)
        if eps:
            obs_l, act_l, lens = [], [], []
            for i, k in enumerate(eps):
                o = np.asarray(f[k]["observations"])
                a = np.asarray(f[k]["actions"])
                o = o.reshape(len(o), -1)
                a = a.reshape(len(a), -1)
                if len(a) < len(o):
                    a = np.vstack([a, np.zeros((len(o) - len(a), a.shape[1]), a.dtype)])
                obs_l.append(o)
                act_l.append(a[:len(o)])
                lens.append(len(o))
                if i % 50 == 0:
                    progress(0.15 * i / len(eps), "read", f"读取 episode {i}/{len(eps)}")
            obs, act = np.concatenate(obs_l), np.concatenate(act_l)
            ends = np.cumsum(lens)
            return _finish(name, "minari", obs, act, ends - np.array(lens), ends, {}, [], spec.get("max_rows"), spec.get("seed", 7))
        keys = list(f.keys())
        arrays = [{"key": k, "shape": list(f[k].shape), "dtype": str(f[k].dtype)} for k in keys if hasattr(f[k], "shape")]
        g = guess_roles(arrays)
        obs_key = spec.get("obs") or g["obs"]
        act_key = spec.get("act") if "act" in spec else g["act"]
        obs = np.asarray(f[obs_key])
        obs = obs.reshape(len(obs), -1)
        act = np.asarray(f[act_key]).reshape(len(obs), -1) if act_key else None
        b = spec.get("boundary") or g["boundary"]
        need = list(b.get("keys", [])) + ([b["key"]] if b.get("key") else [])
        starts, ends = boundaries(len(obs), b, {k: np.asarray(f[k]) for k in need})
        extras = {k: np.asarray(f[k]) for k in (spec.get("extras") or g["extras"]) if k in f and f[k].shape and f[k].shape[0] == len(obs) and len(f[k].shape) <= 2}
    return _finish(name, "hdf5", obs, act, starts, ends, extras, [], spec.get("max_rows"), spec.get("seed", 7))


# ----------------------------------------------------------------------------- LeRobot

def _unzip_lerobot(path, workdir):
    out = os.path.join(workdir, "lerobot_" + os.path.basename(path).rsplit(".", 1)[0])
    if not os.path.exists(os.path.join(out, ".done")):
        with zipfile.ZipFile(path) as z:
            members = [m for m in z.namelist() if ("/meta/" in "/" + m or "/data/" in "/" + m) and not m.endswith("/")]
            for m in members:
                if ".." in m.split("/"):
                    continue
                z.extract(m, out)
        open(os.path.join(out, ".done"), "w").close()
    for root, _dirs, files in os.walk(out):
        if "info.json" in files and os.path.basename(root) == "meta":
            return os.path.dirname(root)
    raise LoadError("压缩包里没有 meta/info.json")


def _lerobot_features(root):
    info = json.load(open(os.path.join(root, "meta", "info.json"), encoding="utf-8"))
    feats = info.get("features", {})
    low = {k: v for k, v in feats.items() if v.get("dtype") not in ("video", "image") and not k.startswith("observation.image")}
    return info, low


def _inspect_lerobot(root):
    info, feats = _lerobot_features(root)
    n = int(info.get("total_frames", 0))
    arrays = []
    for k, v in feats.items():
        shp = v.get("shape", [1])
        arrays.append({"key": k, "shape": [n] + ([int(s) for s in shp] if shp and shp != [1] else []), "dtype": v.get("dtype", ""), "bytes": 0, "compressed": False})
    obs = "observation.state" if "observation.state" in feats else next((k for k in feats if k.startswith("observation.")), None)
    g = {"obs": obs, "act": "action" if "action" in feats else None, "boundary": {"type": "index", "key": "episode_index"},
         "extras": [], "note": f"LeRobot {info.get('codebase_version', '')}：{info.get('total_episodes', '?')} 条 episode，{info.get('fps', '?')} fps（视频不参与分析）",
         "n_rows": n, "ogbench_like": False, "d4rl_like": False}
    return {"kind": "npz", "format": "lerobot", "arrays": arrays, "guess": g}


def _load_lerobot(root, spec, progress):
    try:
        import pandas as pd
    except ImportError as e:
        raise LoadError("读取 LeRobot 需要 pandas 和 pyarrow：pip install pandas pyarrow") from e
    info, feats = _lerobot_features(root)
    files = []
    for r, _d, fs in os.walk(os.path.join(root, "data")):
        files += [os.path.join(r, f) for f in fs if f.endswith(".parquet")]
    if not files:
        raise LoadError("data/ 目录下没有 parquet 文件")
    obs_key = spec.get("obs") or ("observation.state" if "observation.state" in feats else None)
    act_key = spec.get("act") if "act" in spec else ("action" if "action" in feats else None)
    cols = [c for c in [obs_key, act_key, "episode_index", "frame_index", "timestamp"] if c]
    parts = []
    for i, fpath in enumerate(sorted(files)):
        try:
            parts.append(pd.read_parquet(fpath, columns=[c for c in cols]))
        except Exception as e:  # pyarrow missing or column mismatch
            raise LoadError(f"读取 {os.path.basename(fpath)} 失败：{e}（需要 pyarrow）") from e
        if i % 20 == 0:
            progress(0.15 * i / len(files), "read", f"读取 parquet {i + 1}/{len(files)}")
    df = pd.concat(parts, ignore_index=True)
    sort_cols = [c for c in ["episode_index", "frame_index"] if c in df.columns]
    if sort_cols:
        df = df.sort_values(sort_cols, kind="stable").reset_index(drop=True)

    def stack(col):
        v = df[col].to_numpy()
        if len(v) and isinstance(v[0], (list, tuple, np.ndarray)):
            return np.stack([np.asarray(x, dtype=np.float32) for x in v])
        return v.astype(np.float32)[:, None]

    obs = stack(obs_key)
    act = stack(act_key) if act_key else None
    epi = df["episode_index"].to_numpy() if "episode_index" in df.columns else np.zeros(len(df), np.int64)
    starts, ends = boundaries(len(df), {"type": "index", "key": "e"}, {"e": epi})
    notes = []
    if "timestamp" in df.columns and info.get("fps"):
        ts = df["timestamp"].to_numpy().astype(np.float64)
        dt = np.diff(ts)
        same = np.diff(epi) == 0
        dt = dt[same]
        if len(dt):
            exp = 1.0 / float(info["fps"])
            bad = float(np.mean(np.abs(dt - exp) > 0.5 * exp))
            if bad > 0.01:
                notes.append(f"时间戳不均匀：{bad:.1%} 的相邻帧间隔偏离 1/fps 超过一半，可能有丢帧或重复帧")
    name = info.get("repo_id") or os.path.basename(os.path.abspath(root))
    data = _finish(str(name), "lerobot", obs, act, starts, ends, {}, notes, spec.get("max_rows"), spec.get("seed", 7))
    tasks = os.path.join(root, "meta", "tasks.jsonl")
    if os.path.exists(tasks):
        data["meta"]["tasks"] = [json.loads(line).get("task") for line in open(tasks, encoding="utf-8") if line.strip()][:50]
    return data


def fetch_hf(repo_id: str, cache_dir: str, revision: str | None = None) -> str:
    try:
        from huggingface_hub import snapshot_download
    except ImportError as e:
        raise LoadError("从 Hugging Face 拉取需要 huggingface_hub：pip install huggingface_hub") from e
    if not repo_id or "/" not in repo_id or ".." in repo_id:
        raise LoadError("数据集 ID 格式应为 组织/名称")
    local = os.path.join(cache_dir, repo_id.replace("/", "__"))
    snapshot_download(repo_id=repo_id, repo_type="dataset", revision=revision, local_dir=local,
                      allow_patterns=["meta/*", "meta/**", "data/*", "data/**"])
    return local


# ----------------------------------------------------------------------------- csv / json

def _inspect_csv(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        head = f.readline()
    delim = max([",", "\t", ";"], key=lambda d: head.count(d))
    cols = [c.strip().strip('"') for c in head.strip().split(delim)]
    roles = {}
    for c in cols:
        lc = c.lower()
        if lc in ("episode", "episode_index", "episode_id", "ep", "traj", "trajectory", "traj_id"):
            roles[c] = "episode"
        elif lc in ("t", "step", "frame_index", "timestep", "time", "timestamp", "index"):
            roles[c] = "ignore"
        elif lc.startswith(("act", "action", "a_", "a[")):
            roles[c] = "action"
        elif lc in ("done", "terminal", "terminals", "dones"):
            roles[c] = "terminal"
        else:
            roles[c] = "state"
    return {"kind": "csv", "delim": delim, "columns": cols, "guess": {"roles": roles}}


def _load_csv(path, spec, progress):
    ins = _inspect_csv(path)
    roles = spec.get("roles") or ins["guess"]["roles"]
    cols = ins["columns"]
    s_idx = [i for i, c in enumerate(cols) if roles.get(c) == "state"]
    a_idx = [i for i, c in enumerate(cols) if roles.get(c) == "action"]
    e_idx = next((i for i, c in enumerate(cols) if roles.get(c) == "episode"), None)
    t_idx = next((i for i, c in enumerate(cols) if roles.get(c) == "terminal"), None)
    obs, act, ep, term = [], [], [], []
    with open(path, newline="", encoding="utf-8-sig") as f:
        rd = csv.reader(f, delimiter=ins["delim"])
        next(rd)
        for row in rd:
            if not row:
                continue
            obs.append([float(row[i]) if row[i] not in ("", "nan", "NaN") else np.nan for i in s_idx])
            if a_idx:
                act.append([float(row[i]) if row[i] not in ("", "nan", "NaN") else np.nan for i in a_idx])
            if e_idx is not None:
                ep.append(row[e_idx])
            if t_idx is not None:
                term.append(1.0 if row[t_idx].strip().lower() in ("1", "1.0", "true") else 0.0)
    obs = np.asarray(obs, np.float32)
    act = np.asarray(act, np.float32) if a_idx else None
    if e_idx is not None:
        codes = {v: i for i, v in enumerate(dict.fromkeys(ep))}
        starts, ends = boundaries(len(obs), {"type": "index", "key": "e"}, {"e": np.array([codes[v] for v in ep])})
    elif t_idx is not None:
        starts, ends = boundaries(len(obs), {"type": "flags", "keys": ["t"]}, {"t": np.array(term)})
    else:
        starts, ends = boundaries(len(obs), spec.get("boundary") or {"type": "single"}, {})
    data = _finish(os.path.basename(path).rsplit(".", 1)[0], "csv", obs, act, starts, ends, {}, [], spec.get("max_rows"), spec.get("seed", 7))
    data["meta"]["state_dims"] = [cols[i] for i in s_idx]
    return data


def _load_json(path, spec, progress):
    j = json.load(open(path, encoding="utf-8"))
    eps = j if isinstance(j, list) else j.get("episodes")
    obs, act, lens = [], [], []
    if eps:
        for e in eps:
            o = np.asarray(e.get("observations") or e.get("obs") or e.get("states"), np.float32)
            a = e.get("actions") or e.get("act")
            o = o.reshape(len(o), -1)
            obs.append(o)
            lens.append(len(o))
            if a is not None:
                a = np.asarray(a, np.float32).reshape(-1, np.asarray(a[0]).size)
                if len(a) < len(o):
                    a = np.vstack([a, np.repeat(a[-1:], len(o) - len(a), 0)])
                act.append(a[:len(o)])
        obs_a = np.concatenate(obs)
        act_a = np.concatenate(act) if len(act) == len(obs) else None
        ends = np.cumsum(lens)
        starts = ends - np.array(lens)
    else:
        obs_a = np.asarray(j.get("observations") or j.get("obs") or j.get("states"), np.float32)
        obs_a = obs_a.reshape(len(obs_a), -1)
        a = j.get("actions") or j.get("act")
        act_a = np.asarray(a, np.float32).reshape(len(obs_a), -1) if a is not None else None
        term = j.get("terminals") or j.get("dones")
        starts, ends = boundaries(len(obs_a), {"type": "flags", "keys": ["t"]} if term else {"type": "single"}, {"t": np.asarray(term or [], np.float32)})
    return _finish(os.path.basename(path).rsplit(".", 1)[0], "json", obs_a, act_a, starts, ends, {}, [], spec.get("max_rows"), spec.get("seed", 7))


# ----------------------------------------------------------------------------- public API

def inspect(path: str, workdir: str | None = None) -> dict:
    kind = detect(path)
    name = os.path.basename(os.path.abspath(path))
    if kind == "npz":
        arrays = _npz_headers(path)
        return {"kind": "npz", "format": "npz", "name": name, "arrays": arrays, "guess": guess_roles(arrays)}
    if kind == "hdf5":
        out = _inspect_hdf5(path)
    elif kind == "lerobot":
        out = _inspect_lerobot(path)
    elif kind == "lerobot-zip":
        out = _inspect_lerobot(_unzip_lerobot(path, workdir or os.path.dirname(path)))
    elif kind == "csv":
        out = _inspect_csv(path)
    elif kind == "json":
        out = {"kind": "json", "guess": {}}
    else:
        raise LoadError("单个 .npy 文件缺少 episode 信息，请用 np.savez 打包 observations / actions / terminals")
    out["name"] = name
    return out


def load(path: str, spec: dict | None = None, progress=None, workdir: str | None = None) -> dict:
    spec = dict(spec or {})
    progress = progress or (lambda *a: None)
    kind = detect(path)
    if kind == "npz":
        data = _load_npz(path, spec, progress)
    elif kind == "hdf5":
        data = _load_hdf5(path, spec, progress)
    elif kind == "lerobot":
        data = _load_lerobot(path, spec, progress)
    elif kind == "lerobot-zip":
        data = _load_lerobot(_unzip_lerobot(path, workdir or os.path.dirname(path)), spec, progress)
    elif kind == "csv":
        data = _load_csv(path, spec, progress)
    elif kind == "json":
        data = _load_json(path, spec, progress)
    else:
        raise LoadError("不支持的格式")
    obs = np.asarray(data["observations"])
    if obs.ndim != 2:
        raise LoadError(f"状态必须是二维数组，当前形状 {obs.shape}")
    if len(obs) < 20:
        raise LoadError("数据太少：至少需要 20 个时间步")
    data["observations"] = obs.astype(np.float32, copy=False)
    if data.get("actions") is not None:
        data["actions"] = np.asarray(data["actions"]).reshape(len(obs), -1).astype(np.float32, copy=False)
    return data


def save_npz(path: str, data: dict, segments) -> dict:
    """Write cleaned data (OGBench convention: terminals = 1 on the last row of every segment)."""
    segs = [(int(a), int(b)) for a, b in segments if int(b) > int(a)]
    if not segs:
        raise LoadError("清洗后没有剩下任何数据")
    idx = np.concatenate([np.arange(a, b) for a, b in segs])
    out = {"observations": data["observations"][idx]}
    if data.get("actions") is not None:
        out["actions"] = data["actions"][idx]
    for k, v in (data.get("extras") or {}).items():
        out[k] = np.asarray(v)[idx]
    term = np.zeros(len(idx), np.float32)
    term[np.cumsum([b - a for a, b in segs]) - 1] = 1.0
    out["terminals"] = term
    np.savez_compressed(path, **out)
    return {"rows": int(len(idx)), "episodes": len(segs)}


def to_engine(data: dict) -> dict:
    return {"observations": data["observations"], "actions": data.get("actions"), "starts": data["starts"],
            "ends": data["ends"], "name": data.get("name", "dataset"), "meta": data.get("meta", {})}


def episode_detail(data: dict, report: dict, e: int) -> dict:
    """Python port of RS.episodeDetail (browser)."""
    s, t = int(data["starts"][e]), int(data["ends"][e])
    L = t - s
    step = max(1, int(np.ceil(L / 600)))
    idx = np.arange(s, t, step)
    obs = data["observations"]
    act = data.get("actions")
    ms = report["space"]["map"]
    pj = report["space"].get("map_proj")
    xs = ys = None
    if ms["type"] == "dims":
        xs, ys = obs[idx, ms["dims"][0]], obs[idx, ms["dims"][1]]
    elif pj:
        live = np.array(pj["live"])
        z = (obs[np.ix_(idx, live)] - np.array(pj["mean"])) / np.array(pj["std"])
        z = np.nan_to_num(z)
        xs, ys = z @ np.array(pj["v1"]), z @ np.array(pj["v2"])
    nd = min(obs.shape[1], 6)
    out = {"id": int(e), "start": s, "len": L, "step": step,
           "xs": None if xs is None else np.round(xs.astype(float), 4).tolist(),
           "ys": None if ys is None else np.round(ys.astype(float), 4).tolist(),
           "states": np.round(np.nan_to_num(obs[idx, :nd].astype(float)), 5).tolist(),
           "actions": None if act is None else np.round(np.nan_to_num(act[idx, :min(act.shape[1], 6)].astype(float)), 5).tolist(),
           "state_names": (report["dataset"].get("state_dims") or [])[:nd]}
    return out


def read_bytes_member(path: str, member: str) -> bytes:  # small helper for tests
    with zipfile.ZipFile(path) as z:
        return z.read(member)


_ = io  # keep import (used by type checkers in some environments)
