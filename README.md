<p align="center"><b>English</b> · <a href="README_zh-CN.md">简体中文</a></p>

<p align="center"><img src="docs/assets/logo.svg" width="72" alt="GoalWeaver logo"></p>

<h1 align="center">GoalWeaver</h1>

<p align="center"><b>Diagnose robot data before you train.</b><br>
An agent skill for Claude and Codex, built on research in offline goal-conditioned RL and brain-inspired decision making.</p>

<p align="center">
<a href="https://leixingxing1.github.io/GoalWeaver-Skill/"><img src="https://img.shields.io/badge/Project%20Page-online-5C74FF?logo=googlechrome&logoColor=white" alt="project page"></a>
<img src="https://img.shields.io/badge/version-v2.2-blue" alt="version">
<img src="https://img.shields.io/badge/Claude-Skill-8A63D2" alt="Claude skill">
<img src="https://img.shields.io/badge/Codex-Skill-10A37F" alt="Codex skill">
<a href="https://github.com/leixingxing1/GoalWeaver-Skill/actions/workflows/ci.yml"><img src="https://github.com/leixingxing1/GoalWeaver-Skill/actions/workflows/ci.yml/badge.svg" alt="tests"></a>
<img src="https://img.shields.io/badge/python-3.9%2B-3776AB" alt="python">
<img src="https://img.shields.io/badge/license-MIT-lightgrey" alt="license">
</p>

<p align="center">🌐 <b>Don't want to install the skill?</b> Use GoalWeaver directly in your browser: <a href="https://leixingxing1.github.io/goalweaver/"><b>leixingxing1.github.io/goalweaver</b></a></p>

<p align="center"><img src="docs/assets/demo/real-arm-en.gif" width="96%" alt="A real SO-101 pick-and-place recording replayed next to GoalWeaver's diagnosis"></p>
<p align="center"><sub>Real recording: <a href="https://huggingface.co/datasets/lerobot/svla_so101_pickplace">lerobot/svla_so101_pickplace</a> (SO-101 arm, leader-follower teleoperation). Left: the robot's own camera. Right: what GoalWeaver finds in the data, frame by frame.</sub></p>

---

## ✨ Highlights: from our research to embodied data

Our lab studies how agents learn goal-directed behaviour from limited, imperfect experience. GoalWeaver turns each research idea into a check you can run on robot data in minutes, before spending GPU-days on training.

| Research idea | GoalWeaver check | What it tells a robot-learning team |
|---|---|---|
| **Goal reachability** | reachability graph, enter-only regions | which poses and object placements the data can teach at all |
| **Trajectory stitching** | stitching depth (1, 2, 3, 4+ segments) | whether short demos must be combined, and which methods can do it |
| **Hindsight relabelling** | hindsight-goal Markov test | teleoperation intent → action chunking / diffusion policies |
| **Purposeful vs exploratory behaviour** | directedness, coverage growth | play data vs expert data; whether more of the same is worth recording |
| **Temporal distance** | GPU contrastive check | demonstrations that wander, stall or fail |
| **Multi-goal evaluation** | five start-goal pairs, near to far | evaluation that one lucky task cannot decide |

What it adds for real robot data:

- 🦾 **Understands leader-follower teleoperation.** Detects absolute joint targets (LeRobot SO-100 / SO-101 / Koch / ALOHA), measures the follower's tracking delay, ignores gripper open / close channels, and accepts episodes that return to a rest pose.
- 🔍 **Finds recording faults episode by episode.** Frozen encoders, idle heads and tails, duplicate episodes, NaN, spikes, missing boundaries, late action labels, uneven timestamps. One command cleans them and re-checks.
- 📊 **Chooses algorithms with evidence.** Ranks GCBC, GCIVL, GCIQL, QRL, CRL and HIQL from OGBench results on the most similar of 85 datasets, with hyperparameters and commands.
- 📦 **Reads the datasets people use.** LeRobot (local or `hf:org/name`), OGBench, D4RL, Minari, npz / csv / json.
- ✅ **Verifiable.** Known-answer calibration data, a self-test, and CI that checks the Python and browser engines agree.

---

## 🎬 See it work

### On a real robot recording

<p align="center"><img src="docs/assets/demo/real-arm-en.gif" width="90%" alt="Real robot recording with GoalWeaver diagnosis"></p>

The animation at the top of this page: a real SO-101 arm picks up a Lego block. GoalWeaver reads the recording's joint states and actions and shows its findings next to the camera: trainability, action type and tracking delay, idle or still segments on the timeline, where the episode goes on the reachability map, and the method to try first. Make your own from any LeRobot dataset:

```bash
python tools/make_demo_gifs.py real --source hf:lerobot/svla_so101_pickplace
```

### Examples (synthetic data with known answers)

| Teleoperation faults | Reachability and stitching | 3-D reachability terrain |
|:-:|:-:|:-:|
| <img src="docs/assets/demo/example-teleop-en.gif" alt="teleoperation example"> | <img src="docs/assets/demo/example-reach-en.gif" alt="reachability example"> | <img src="docs/assets/demo/example-terrain-en.gif" alt="terrain example"> |
| An arm demo with an injected encoder freeze, idle time and a duplicate episode: each one is found. | Short demonstrations: the far goal needs at least four trajectories stitched, so a method that stitches is recommended. | Height and colour show how far each state is from the start; grey states are never reached. |

The examples use the calibration datasets that ship with the skill. The maze is a teaching example only; real embodied data goes through the same checks.

---

## 🤖 Supported robots and data

| Embodiment | Typical data | Run with |
|---|---|---|
| Robot arms, bimanual | LeRobot SO-100 / SO-101 / Koch / ALOHA, OGBench cube / scene / puzzle | `--domain manipulation` |
| Mobile bases, legged navigation | mobile-base logs, AntMaze / PointMaze style | `--domain navigation --goal-dims 0,1 --map-dims 0,1` |
| Humanoids, whole-body control | teleoperation and mocap retargeting | `--domain humanoid` |
| Locomotion | D4RL / Minari MuJoCo | `--domain locomotion` |

---

## 🚀 Install

> 🌐 **No installation needed:** if you just want to use GoalWeaver, open [leixingxing1.github.io/goalweaver](https://leixingxing1.github.io/goalweaver/) and upload your data. It runs in your browser, and your data never leaves your computer.

```bash
git clone https://github.com/leixingxing1/GoalWeaver-Skill.git
cd GoalWeaver-Skill
./install.sh claude     # Claude Code → ~/.claude/skills/goalweaver
./install.sh codex      # Codex       → ~/.agents/skills/goalweaver
./install.sh zip        # dist/goalweaver.zip for Claude.ai (Settings → Capabilities → Skills)
```

Python 3.9+ and numpy. Optional: `h5py` (HDF5), `pandas` + `pyarrow` (LeRobot), `huggingface_hub` (`hf:` ids), `torch` (GPU check).

## 💬 Use

Ask your agent in plain language:

> Use goalweaver to check `hf:lerobot/svla_so101_pickplace` before I train ACT. What should I fix first?

> Clean my teleoperation recordings in `data/pick_place.npz` and tell me what changed.

Or run the CLI:

```bash
cd skills/goalweaver
python scripts/goalweaver.py analyze hf:lerobot/svla_so101_pickplace --domain manipulation
python scripts/goalweaver.py clean my_teleop.npz --domain manipulation -o cleaned.npz
python scripts/goalweaver.py selftest
```

Each report gives a verdict and sub-scores, ranked findings, the data shape, a method ranking with OGBench baselines, hyperparameters and commands, collection advice, five evaluation pairs and a cleaning plan, as JSON plus Markdown.

For a whole lab, run the web platform on a GPU server (uploads, Hugging Face loading, multi-GPU checks, HTTP API). Step-by-step instructions are in [`DEPLOY_zh-CN.md`](DEPLOY_zh-CN.md) (Chinese) and [`skills/goalweaver/references/server.md`](skills/goalweaver/references/server.md).

---

## 🗂️ Repository layout

```
GoalWeaver-Skill/
├── skills/goalweaver/        # the skill: SKILL.md, references/, scripts/ (CLI + engine), evals/, agents/
├── tools/make_demo_gifs.py   # renders the animations in this README (examples and real recordings)
├── docs/                     # GitHub Pages: project page, assets/demo/, app/ (web platform, browser mode)
├── web_src/                  # web platform sources; python web_src/build.py
├── server/                   # Docker, systemd, deployment scripts, full server manual
├── tests/                    # python tests/test_all.py
└── install.sh · DEPLOY_zh-CN.md · CHANGELOG.md · LICENSE
```

## ⚠️ Limitations

- Thresholds are calibrated on synthetic datasets with known answers; check borderline values on data you know.
- Only low-dimensional states are analysed; image-only data needs a state proxy such as `qpos`.
- The method ranking says what to try first; it is not a success-rate forecast.
- A still segment in the middle of an episode can be a deliberate pause or a frozen sensor; GoalWeaver flags it for review.

## 📮 Contact

Brain-inspired Decision & Embodied Intelligence Lab, School of Artificial Intelligence, Xi'an Jiaotong University. Our work appears at AAAI, ICML and ICIP.

- 📧 Email: [leixing@stu.xjtu.edu.cn](mailto:leixing@stu.xjtu.edu.cn)
- 🐛 Issues and dataset requests: [GitHub Issues](https://github.com/leixingxing1/GoalWeaver-Skill/issues)
- 👤 GitHub: [@leixingxing1](https://github.com/leixingxing1)

Collaboration on embodied datasets, benchmarks and offline goal-conditioned learning is welcome. If GoalWeaver helps you, a ⭐ helps others find it.

## 📄 Citation

```bibtex
@software{goalweaver2026,
  title  = {GoalWeaver: Diagnosing Offline Embodied-AI Data Before Training},
  author = {{Brain-inspired Decision and Embodied Intelligence Lab, Xi'an Jiaotong University}},
  year   = {2026},
  url    = {https://github.com/leixingxing1/GoalWeaver-Skill}
}
```

## 🙏 Acknowledgements

Benchmark numbers and hyperparameter starting points come from [OGBench](https://github.com/seohongpark/ogbench) (Park et al., ICLR 2025). The real recording comes from [LeRobot](https://github.com/huggingface/lerobot) (`lerobot/svla_so101_pickplace`, Apache-2.0). Data formats follow LeRobot, [D4RL](https://github.com/Farama-Foundation/D4RL) and [Minari](https://github.com/Farama-Foundation/Minari). Code: [MIT License](LICENSE).
