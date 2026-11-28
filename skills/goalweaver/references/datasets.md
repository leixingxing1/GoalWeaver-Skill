# Loading recipes

`python scripts/goalweaver.py inspect <source>` shows the arrays / columns and the roles the loader
guesses (observation, action, episode boundary, extras). Override with `--obs` / `--act`.

## LeRobot (v2.x and v3 layouts)
A dataset directory with `meta/info.json` and `data/**/*.parquet`, a `.zip` of `meta/` + `data/`,
or a Hugging Face id. Needs `pandas` and `pyarrow` (`huggingface_hub` for ids).

```bash
python scripts/goalweaver.py analyze ~/.cache/huggingface/lerobot/lerobot/aloha_sim_transfer_cube_human --domain manipulation
python scripts/goalweaver.py analyze hf:lerobot/svla_so100_stacking --domain manipulation
```
`observation.state` and `action` are used by default; episodes come from `episode_index`.
Uneven timestamps (dropped or repeated frames, checked against `fps`) are reported as a note.
Videos are never downloaded. In mainland China set `HF_ENDPOINT=https://hf-mirror.com`.

## OGBench / generic npz
`observations`, `actions`, `terminals` (1 on the last row of each episode); `np.savez` and
`np.savez_compressed` both work. Pixel datasets: use `--obs qpos` (or another proxy) and
`--obs-type pixel`. Navigation: `--domain navigation --goal-dims 0,1 --map-dims 0,1`.

## D4RL-style HDF5 / npz
Episodes end where `terminals` or `timeouts` is 1. Needs `h5py` for HDF5.

## Minari
Point at the dataset's `main_data.hdf5` (e.g. under `~/.minari/datasets/D4RL/kitchen/mixed-v2/data/`).
Each `episode_*` group is read; observations have one more frame than actions, so the last action
is padded with zeros. Nested dict observations are not flattened; pass a flat key with `--obs`
or convert first.

## ALOHA raw recordings (one HDF5 file per episode)
Convert to one npz first (template; adjust keys to your recorder):

```python
import glob, h5py, numpy as np
obs, act, term = [], [], []
for f in sorted(glob.glob("episode_*.hdf5")):
    with h5py.File(f, "r") as h:
        q = h["observations/qpos"][()]
        a = h["action"][()]
    t = np.zeros(len(q), np.float32); t[-1] = 1
    obs.append(q); act.append(a); term.append(t)
np.savez_compressed("aloha.npz", observations=np.concatenate(obs), actions=np.concatenate(act), terminals=np.concatenate(term))
```

## CSV / TSV
One row per step. Columns are assigned automatically (episode id, state, action, done flag);
check with `inspect` and override with `--obs` / `--act` if needed.

## JSON
`{"observations": [...], "actions": [...], "terminals": [...]}` or a list of episodes.

## Other episode boundary styles
`episode_index` per row, `episode_ends`, `episode_lengths` / `path_lengths`, or fixed-length splits.

## Synthetic calibration data
`python scripts/goalweaver.py demo ./demo_npz` writes 10 datasets with known answers:
`arm-teleop` (LeRobot SO-100 style leader-follower pick-and-place with idle time, encoder
freezes and a merge duplicate), `maze-*` (OGBench navigate / stitch / explore / narrow /
teleport / faulty styles, teaching examples) and `puzzle-play` / `puzzle-noisy` (Lights-Out).
