---
name: goalweaver
description: Diagnose offline robot / embodied-AI trajectory datasets before training. Works on LeRobot (local or hf:org/name), ALOHA-style leader-follower teleoperation, OGBench, D4RL, Minari HDF5, and any npz/csv/json of observations + actions. Reports reachability, trajectory-stitching depth, coverage, action Markovianity and lag, and logging faults (encoder freezes, idle heads/tails, duplicate episodes, NaN, spikes, missing episode boundaries, off-by-one action labels); writes a cleaning plan, an OGBench-grounded ranking of offline goal-conditioned RL methods (GCBC, GCIVL, GCIQL, QRL, CRL, HIQL) with hyperparameter starting points, and multi-goal evaluation pairs. Use it whenever someone asks if a robot dataset is good enough to train on, why an imitation / offline-RL / goal-conditioned policy fails, which algorithm fits their offline data, or how to clean teleoperation recordings, even if they never say "diagnose". Also for 数据体检、具身数据质量、遥操作数据清洗、离线 GCRL 算法选型.
---

# GoalWeaver 织径: diagnose embodied data before you train

GoalWeaver comes from research on offline goal-conditioned RL and brain-inspired decision making
(Brain-inspired Decision & Embodied Intelligence Lab, Xi'an Jiaotong University). It treats an
offline dataset as a **state-reachability graph** and answers four questions a robot-learning team
usually discovers only after a failed training run:

1. Which goals can the data take the robot to at all?
2. How many recorded trajectories must be stitched to reach them?
3. Does the data cover enough behaviour, and are the actions Markovian?
4. Is the recording broken (freezes, idle time, duplicates, NaN, missing boundaries, late labels)?

Everything runs on numpy in a few seconds to minutes. Scripts live in `scripts/`; run them with
the skill directory as the working directory or use absolute paths.

## Workflow

### 1. Find the data and check what is in it

If the format or the observation / action keys are unclear, inspect first:

```bash
python scripts/goalweaver.py inspect <source>
```

`<source>` may be a file (`.npz`, `.zip` of `.npy`, `.hdf5`/`.h5`, `.csv`, `.json`), a LeRobot
dataset directory (has `meta/info.json`), or `hf:org/name` for a Hugging Face dataset (needs
network plus `pip install huggingface_hub pandas pyarrow`; only `meta/` and `data/` are fetched,
never videos). Read `references/datasets.md` for per-format recipes (ALOHA raw HDF5, Minari,
D4RL, OGBench pixel datasets, CSV column roles).

### 2. Pick the domain and, if needed, goal dimensions

| Data | `--domain` | Goal / map dims |
|---|---|---|
| Robot arms: LeRobot SO-100 / Koch / ALOHA, OGBench cube / scene / puzzle, Franka play data | `manipulation` | default (PCA of the state) |
| Mobile bases, AntMaze / PointMaze, quadruped navigation | `navigation` | `--goal-dims 0,1 --map-dims 0,1` when the first two state dims are x, y |
| Humanoid / whole-body control, mocap retargeting | `humanoid` | default, or the root x, y dims |
| MuJoCo locomotion (D4RL / Minari halfcheetah, hopper, walker) | `locomotion` | default |
| Anything else | `other` | default |

LeRobot data defaults to `manipulation` when `--domain` is omitted. Only state vectors are
analysed; for pixel-only datasets pass a low-dimensional proxy (`--obs qpos`) and `--obs-type pixel`.

### 3. Run the health check

```bash
python scripts/goalweaver.py analyze <source> --domain manipulation --lang en -o goalweaver_reports
```

Use `--lang zh` when the user writes in Chinese. The command prints a Markdown report and writes
`<name>_goalweaver.json` (full report) and `<name>_goalweaver.<lang>.md`. For very large data add
`--max-rows 2000000` (whole episodes are sampled; structural metrics stay stable, fault counts
cover the sample only). Add `--deep` on a machine with PyTorch + GPU for the contrastive
temporal-distance check.

### 4. Explain the result

Lead with the verdict, then the two or three things to fix first and why, then the method choice.
Point to the saved Markdown file instead of pasting all of it unless the user asks. Ground every
claim in the report's numbers; never invent results, success rates or dataset facts.

Reading guide (details and thresholds in `references/metrics.md`):

| Signal | Meaning for a robot-learning team | Typical action |
|---|---|---|
| Reachability < 95% / enter-only regions | some goals have no recorded path; e.g. episodes end at the bin and never come back | collect "leaving" transitions or exclude those goals from evaluation |
| Stitching necessity >= 50% | short demos must be composed | prefer value-based methods fitting Q* (HIQL, GCIQL); evaluate on stitched goals |
| Markov gain >= 0.42 | teleop intent / open-loop scripts: previous action predicts the next | action chunking or diffusion / flow policies (ACT, Diffusion Policy); GCIQL suffers |
| Actions are absolute position targets | leader-follower data; tests use a_t - s_t | effect step >= 2 is normal tracking delay, not a bug |
| Effect step e = 0 | action labels recorded one step late | fix timestamps before training anything |
| Idle / frozen stretches, duplicates, NaN, spikes, missing boundaries | recording faults | run the cleaning step |
| Narrow behaviour | one route replayed; algorithms cannot fix it | add noise, randomise starts and goals |
| Returns to rest pose | every episode ends at home | not a fault; task diversity is measured at the farthest point |

### 5. Clean and re-check when faults are found

```bash
python scripts/goalweaver.py clean <source> --domain manipulation -o cleaned.npz
```

It drops NaN / spike frames, splits at missing boundaries and isolated jumps, cuts frozen
stretches, trims idle heads and tails, removes duplicate episodes, writes an OGBench-style `.npz`
(`observations`, `actions`, `terminals`) and prints a before / after table. Use `--keep-idle` to
keep still segments (for instance when waiting is part of the task).

### 6. Hand off to training

The report ranks GCBC, GCIVL, GCIQL, QRL, CRL and HIQL from OGBench (Park et al., ICLR 2025)
results on the most similar datasets, adjusted for this data's traits, and prints OGBench-style
commands with hyperparameter starting points. Say clearly that this is an order to try methods
in, not a success-rate forecast, and that flag names should be checked against the OGBench
implementation in use. Recommend the five evaluation pairs in the report for multi-goal
evaluation. See `references/prescription.md`.

### 7. Visual report and large-scale use

- `python scripts/goalweaver.py viewer` prints the path of a single-file web app. The user can
  open it in a browser and drag the report JSON in for the 3-D reachability terrain, the
  reachability map, per-episode plots and the benchmark heat map.
- `python scripts/goalweaver.py serve --host 0.0.0.0 --port 8765 --gpus all --token <secret>`
  starts the full platform (uploads, HDF5 / LeRobot / Hugging Face loading, multi-GPU deep
  checks, HTTP API). See `references/server.md`.

## Ground rules

- The maze and Lights-Out datasets from `python scripts/goalweaver.py demo` are calibration
  examples with known answers, not real embodied data. Use them only to show what a metric means
  or to verify the install (`python scripts/goalweaver.py selftest`).
- Thresholds were calibrated on synthetic data; say so if a borderline value drives a decision.
- If loading fails, report the loader's message and the missing dependency instead of guessing
  data contents. Do not download videos or images.
- When the user wants their own data analysed, do not substitute a demo dataset for it.

## References

- `references/metrics.md`: every metric, formula, threshold and score cap.
- `references/datasets.md`: loading recipes for LeRobot, ALOHA, OGBench, D4RL, Minari, CSV, JSON.
- `references/prescription.md`: how the algorithm ranking and hyperparameters are derived.
- `references/report-schema.md`: fields of the report JSON for custom analysis.
- `references/server.md`: web platform, HTTP API and deployment.
