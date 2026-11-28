<p align="center"><a href="README.md">English</a> · <b>简体中文</b></p>

<p align="center"><img src="docs/assets/logo.svg" width="72" alt="织径 GoalWeaver"></p>

<h1 align="center">织径 GoalWeaver</h1>

<p align="center"><b>训练之前，先给机器人数据做体检。</b><br>
一个可装进 Claude 与 Codex 的 Skill，源自离线目标条件强化学习与类脑决策研究。</p>

<p align="center">
<a href="https://leixingxing1.github.io/GoalWeaver-Skill/"><img src="https://img.shields.io/badge/项目主页-online-5C74FF?logo=googlechrome&logoColor=white" alt="项目主页"></a>
<img src="https://img.shields.io/badge/version-v2.2-blue" alt="version">
<img src="https://img.shields.io/badge/Claude-Skill-8A63D2" alt="Claude">
<img src="https://img.shields.io/badge/Codex-Skill-10A37F" alt="Codex">
<a href="https://github.com/leixingxing1/GoalWeaver-Skill/actions/workflows/ci.yml"><img src="https://github.com/leixingxing1/GoalWeaver-Skill/actions/workflows/ci.yml/badge.svg" alt="tests"></a>
<img src="https://img.shields.io/badge/license-MIT-lightgrey" alt="license">
</p>

<p align="center">🌐 <b>不想安装 Skill？</b>直接打开网页使用：<a href="https://leixingxing1.github.io/goalweaver/"><b>leixingxing1.github.io/goalweaver</b></a></p>

<p align="center"><img src="docs/assets/demo/real-arm-zh.gif" width="96%" alt="真实 SO-101 机械臂抓取放置录制与织径体检结果同步回放"></p>
<p align="center"><sub>真实录制：<a href="https://huggingface.co/datasets/lerobot/svla_so101_pickplace">lerobot/svla_so101_pickplace</a>（SO-101 机械臂，主从臂遥操作）。左：机器人自带相机画面；右：织径逐帧给出的体检结论。</sub></p>

---

## ✨ 亮点：从我们的研究方向，延伸到具身数据

我们研究智能体如何从有限、不完美的经验中学会目标导向的行为。织径把每个研究思想变成一项检查，几分钟内就能在机器人数据上跑完，赶在花掉几十个 GPU 小时训练之前。

| 研究思想 | 织径的检查 | 对机器人学习团队意味着什么 |
|---|---|---|
| **目标可达性** | 可达性图谱、“进得去出不来”的区域 | 这份数据到底能教会哪些位姿和物体摆放 |
| **轨迹拼接** | 拼接深度（1、2、3、4+ 段） | 短示范是否必须拼起来用，哪些方法能拼 |
| **后见目标重标注** | 后见目标条件下的马尔可夫检验 | 识别遥操作意图 → action chunking / 扩散策略 |
| **有目的与探索性行为** | 目的性、覆盖增长 | 是 play 数据还是专家数据；再录同类数据值不值 |
| **时间距离** | GPU 对比式检查 | 找出徘徊、停滞、失败的示范 |
| **多目标评测** | 由近到远的 5 组起点—目标对 | 不会因为挑中一个任务就得出偏颇结论 |

面向真实机器人数据，它还能：

- 🦾 **看懂主从臂遥操作。** 识别绝对关节目标（LeRobot SO-100 / SO-101 / Koch / ALOHA），测出从臂跟踪延迟，跳过夹爪开合通道，接受回到静止位姿的 episode。
- 🔍 **逐条定位记录故障。** 编码器冻结、首尾空转、重复 episode、NaN、尖刺、漏标边界、动作标签晚一步、时间戳不均匀。一条命令清洗并复查。
- 📊 **有依据地选算法。** 参照 OGBench 85 个数据集中最相近的一组，对 GCBC、GCIVL、GCIQL、QRL、CRL、HIQL 排序，并给出超参数与命令。
- 📦 **读得进常用数据。** LeRobot（本地或 `hf:组织/名称`）、OGBench、D4RL、Minari、npz / csv / json。
- ✅ **结论可验证。** 答案已知的校准数据、一键自检，CI 检查 Python 与网页两套引擎结论一致。

---

## 🎬 实际效果

### 真实机器人录制

<p align="center"><img src="docs/assets/demo/real-arm-zh.gif" width="90%" alt="真实机器人录制与织径体检"></p>

页首动图：一台真实的 SO-101 机械臂抓起乐高积木放进盒子。织径读取录制中的关节状态与动作，在相机画面旁给出体检结论：可训练度、动作类型与跟踪延迟、时间轴上的空转与静止段、这条 episode 在可达性地图上的走向，以及应先试的方法。用任意 LeRobot 数据集都能生成同样的动图：

```bash
python tools/make_demo_gifs.py real --source hf:lerobot/svla_so101_pickplace
```

### 示例（答案已知的合成数据）

| 遥操作故障 | 可达性与拼接 | 三维可达地形 |
|:-:|:-:|:-:|
| <img src="docs/assets/demo/example-teleop-zh.gif" alt="遥操作示例"> | <img src="docs/assets/demo/example-reach-zh.gif" alt="可达性示例"> | <img src="docs/assets/demo/example-terrain-zh.gif" alt="三维地形示例"> |
| 注入了编码器冻结、空转和重复 episode 的机械臂示范：每一处都被找到。 | 短示范数据：远处目标至少需要拼接 4 段轨迹，因此推荐能拼接的方法。 | 高度和颜色表示离起点多远，灰色是数据里到不了的状态。 |

示例使用 Skill 自带的校准数据。迷宫只是教学示例；真实具身数据走的是同一套检查。

---

## 🤖 支持的机器人与数据

| 形态 | 典型数据 | 运行参数 |
|---|---|---|
| 机械臂、双臂 | LeRobot SO-100 / SO-101 / Koch / ALOHA，OGBench cube / scene / puzzle | `--domain manipulation` |
| 移动底盘、足式导航 | 移动底盘日志，AntMaze / PointMaze 风格 | `--domain navigation --goal-dims 0,1 --map-dims 0,1` |
| 人形、全身控制 | 遥操作与动捕重定向数据 | `--domain humanoid` |
| 运动控制 | D4RL / Minari MuJoCo | `--domain locomotion` |

---

## 🚀 安装

> 🌐 **不想安装？** 如果只想直接使用，打开 [leixingxing1.github.io/goalweaver](https://leixingxing1.github.io/goalweaver/) 上传数据即可。网页在浏览器里计算，数据不会离开你的电脑。

```bash
git clone https://github.com/leixingxing1/GoalWeaver-Skill.git
cd GoalWeaver-Skill
./install.sh claude     # Claude Code → ~/.claude/skills/goalweaver
./install.sh codex      # Codex       → ~/.agents/skills/goalweaver
./install.sh zip        # 生成 dist/goalweaver.zip，在 Claude.ai 设置 → Capabilities → Skills 上传
```

需要 Python 3.9+ 和 numpy。可选：`h5py`（HDF5）、`pandas` + `pyarrow`（LeRobot）、`huggingface_hub`（`hf:` 数据集）、`torch`（GPU 深度体检）。国内可用清华镜像 `-i https://pypi.tuna.tsinghua.edu.cn/simple`，Hugging Face 用 `HF_ENDPOINT=https://hf-mirror.com`。

## 💬 使用

直接对 agent 说：

> 训练 ACT 之前，用 goalweaver 体检 `hf:lerobot/svla_so101_pickplace`，告诉我先改什么。

> 清洗 `data/pick_place.npz` 里的遥操作数据，并告诉我改了什么。

或者用命令行：

```bash
cd skills/goalweaver
python scripts/goalweaver.py analyze hf:lerobot/svla_so101_pickplace --domain manipulation --lang zh
python scripts/goalweaver.py clean my_teleop.npz --domain manipulation -o cleaned.npz --lang zh
python scripts/goalweaver.py selftest
```

每份报告包含：结论与分项得分、按严重程度排序的发现、数据形态、带 OGBench 基线的方法排序、超参数与命令、采集建议、5 组评测目标和清洗方案，输出 JSON 与 Markdown。

全实验室共用时，把网页平台部署到 GPU 服务器上（上传、Hugging Face 拉取、多卡体检、HTTP API）。逐步操作见 [`DEPLOY_zh-CN.md`](DEPLOY_zh-CN.md)。

---

## 🗂️ 目录结构

```
GoalWeaver-Skill/
├── skills/goalweaver/        # Skill 本体：SKILL.md、references/、scripts/（命令行 + 引擎）、evals/、agents/
├── tools/make_demo_gifs.py   # 生成本页动图（示例与真实录制）
├── docs/                     # GitHub Pages：项目主页、assets/demo/、app/（网页平台，浏览器模式）
├── web_src/                  # 网页平台源码；python web_src/build.py
├── server/                   # Docker、systemd、部署脚本、完整服务端手册
├── tests/                    # python tests/test_all.py
└── install.sh · DEPLOY_zh-CN.md · CHANGELOG.md · LICENSE
```

## ⚠️ 已知限制

- 阈值在答案已知的合成数据上校准；临界值请在熟悉的数据集上核对。
- 只分析低维状态；纯图像数据需要提供 `qpos` 之类的状态代理。
- 方法排序回答“先试哪个”，不是成功率预测。
- episode 中途的静止段可能是有意停顿，也可能是传感器冻结；织径只负责标出，供人工复核。

## 📮 联系我们

西安交通大学人工智能学院 类脑决策与具身智能实验室。研究成果发表于 AAAI、ICML、ICIP。

- 📧 邮箱：[leixing@stu.xjtu.edu.cn](mailto:leixing@stu.xjtu.edu.cn)
- 🐛 问题反馈与数据集需求：[GitHub Issues](https://github.com/leixingxing1/GoalWeaver-Skill/issues)
- 👤 GitHub：[@leixingxing1](https://github.com/leixingxing1)

欢迎在具身数据集、基准评测与离线目标条件学习方向合作。如果织径对你有帮助，欢迎点一个 ⭐。

## 📄 引用

```bibtex
@software{goalweaver2026,
  title  = {GoalWeaver: Diagnosing Offline Embodied-AI Data Before Training},
  author = {{Brain-inspired Decision and Embodied Intelligence Lab, Xi'an Jiaotong University}},
  year   = {2026},
  url    = {https://github.com/leixingxing1/GoalWeaver-Skill}
}
```

## 🙏 致谢

基准成绩与超参数起点来自 [OGBench](https://github.com/seohongpark/ogbench)（Park 等，ICLR 2025）。真实录制来自 [LeRobot](https://github.com/huggingface/lerobot)（`lerobot/svla_so101_pickplace`，Apache-2.0）。数据格式遵循 LeRobot、[D4RL](https://github.com/Farama-Foundation/D4RL) 与 [Minari](https://github.com/Farama-Foundation/Minari)。代码以 [MIT 许可证](LICENSE) 发布。
