# 织径 GoalWeaver：具身智能离线数据与目标学习平台（服务端）

> 本文件是织径服务端的完整中文手册。仓库结构变化后，服务端代码位于 `skills/goalweaver/scripts/reachscope/`，以下命令默认在 `skills/goalweaver/scripts/` 目录下执行；Docker 与 systemd 文件在本目录。英文概要见 `skills/goalweaver/references/server.md`。

类脑决策与具身智能实验室｜西安交通大学人工智能学院。完整图文手册见《织径 GoalWeaver 部署与使用手册》（在线文档，可导出 Word / PDF）；本文件是命令速查。

把离线轨迹数据当成一张“状态可达图”来体检，回答四个问题：

- 哪些目标到得了？
- 要拼接几段轨迹？
- 动作覆盖够不够？
- 记录有没有坏？

体检结果包括清洗方案（可导出清洗后的 `.npz` 并复查）、以 OGBench 结果为依据的算法处方与超参数起点，以及 5 组多目标评测的起点—目标对。

这个包包含两部分：

- **网页**：`skills/goalweaver/scripts/reachscope/web/index.html`，单文件，不依赖任何外部 CDN，国内网络可直接用。
- **服务端**：只依赖 Python 标准库和 numpy。它提供 HTTP API 和任务队列，每张 GPU 跑一个 worker 进程，还带一个命令行工具。

---

## 1. 三步启动

```bash
git clone https://github.com/leixingxing1/GoalWeaver-Skill.git
cd GoalWeaver-Skill/skills/goalweaver/scripts
pip install numpy                       # 必需
python3 -m reachscope serve --host 0.0.0.0 --port 8765 --gpus 0,1,2,3,4,5,6,7 --token 换成你的口令
```

浏览器打开 `http://服务器IP:8765`，第一次操作时输入口令。右上角显示“服务器模式，8 张 GPU”即为成功。

先跑一遍自检：

```bash
python3 -m reachscope selftest          # 约 10 秒，检查 7 项指标在示例数据上是否正常
python3 -m reachscope selftest --gpu    # 另外检查 PyTorch / CUDA 与 GPU 深度体检
```

## 2. 可选依赖（按需安装）

| 依赖 | 作用 |
|---|---|
| `torch` | GPU 深度体检：训练对比式时间距离模型，逐条检查 episode 是否在“朝终点前进” |
| `h5py` | 读取 D4RL / Minari 的 HDF5 |
| `pandas` + `pyarrow` | 读取 LeRobot 数据集（Parquet） |
| `huggingface_hub` | 在网页里直接填 Hugging Face 数据集 ID 拉取 |

```bash
# 国内建议使用镜像
pip install -i https://pypi.tuna.tsinghua.edu.cn/simple h5py pandas pyarrow huggingface_hub
# RTX 8000（Turing，sm_75）可用 CUDA 12.x 版 PyTorch
pip install torch --index-url https://download.pytorch.org/whl/cu121
# 拉取 Hugging Face 数据集较慢时
export HF_ENDPOINT=https://hf-mirror.com
```

服务启动时会打印哪些格式可用、深度体检是否可用。网页上的格式说明也会随之变化。


## 账号与登录（2.1 新增）

```bash
# 实验室内部使用：必须登录；用学校邮箱验证码注册；指定管理员
export GOALWEAVER_SMTP_PASS='发信邮箱的授权码'
python3 -m reachscope serve --host 127.0.0.1 --port 8765 --gpus all \
  --auth required --signup code --admin you@xjtu.edu.cn \
  --public-url https://goalweaver.你的域名 \
  --smtp-host smtp.exmail.qq.com --smtp-port 465 --smtp-user noreply@你的域名 --smtp-from noreply@你的域名 \
  --github-client-id 你的ClientID --github-client-secret 你的ClientSecret
```

| 参数 | 取值 | 说明 |
|---|---|---|
| `--auth` | `off` / `optional`（默认）/ `required` | `required` 时上传和服务器分析必须登录；浏览器内示例与训练场始终可用 |
| `--signup` | `auto` / `open` / `code` / `closed` | `auto`：配了发信邮箱用 `code`，否则 `open` |
| `--admin` | 逗号分隔的邮箱 | 管理员可查看全部任务、停用用户 |
| `--public-url` | `https://…` | 对外地址；GitHub 登录回调与 HTTPS Cookie 依赖它 |
| `--smtp-*` | 主机、端口、账号、发件人 | 用于邮箱验证码；密码放环境变量 `GOALWEAVER_SMTP_PASS` |
| `--github-client-id/secret` | GitHub OAuth App | 回调地址填 `<public-url>/api/auth/github/callback` |

用户、会话保存在 `<data-dir>/users.db`（SQLite）。密码用 PBKDF2-SHA256 加盐存储，会话令牌只存哈希。每个用户只能看到自己的上传和任务。

## 3. 两种运行方式

| | 浏览器本地模式 | 服务器模式 |
|---|---|---|
| 打开方式 | 直接打开 `index.html`，或使用已发布的网页 | `python3 -m reachscope serve` 后访问服务地址 |
| 数据去向 | 只在本机内存 | 上传到你的服务器 `--data-dir` |
| 格式 | .npz / .zip(npy) / .csv / .json | 另支持 HDF5、LeRobot、Hugging Face |
| 规模 | 默认按 episode 抽样到 40 万行 | 全量，千万行级别 |
| GPU 深度体检 | 无 | 有，8 张卡可以同时跑 8 个任务 |

网页打开时会请求 `api/health`。同源有 ReachScope 服务，就自动切换到服务器模式；否则留在浏览器本地模式。

## 4. 命令行

```bash
# 体检单个文件。--goal-dims 指定判定“到达”看哪些维度：迷宫类只看 x、y，对应 OGBench 的 oraclerep
python3 -m reachscope analyze antmaze-large-navigate-v0.npz --domain navigation --goal-dims 0,1 --map-dims 0,1 -o report.json
python3 -m reachscope analyze cube-double-play-v0.npz --domain manipulation --deep

# 批量体检一个目录（可以放进 cron 或 CI）
for f in /data/ogbench/*.npz; do python3 -m reachscope analyze "$f" --quiet -o "reports/$(basename "$f" .npz).json"; done

# 生成 8 份示例数据（OGBench 的 npz 格式），用来熟悉网页或测试服务
python3 -m reachscope demo-data ./demo_npz
```

把 `report.json` 拖进网页的“新建体检”页，可以查看完整报告。

## 5. 数据格式

- **OGBench / 通用 npz**：`observations`、`actions`、`terminals`。terminals 在每段最后一帧为 1，`np.savez` 和 `np.savez_compressed` 都支持。像素数据集会自动改用 `qpos` 作为状态代理。
- **D4RL**：`terminals` 或 `timeouts` 为 1 的位置视为 episode 结束。
- **其他边界写法**：`episode_index`（逐行编号）、`episode_ends`、`episode_lengths`、固定长度切分。
- **Minari HDF5**：每个 episode 的观测比动作多一帧，动作末尾补 0 对齐。
- **LeRobot**：数据集目录，或把 `meta/` 与 `data/` 打成 zip 上传；也可以直接填 Hugging Face 数据集 ID。只读低维状态与动作，不下载视频。时间戳不均匀（丢帧、重复帧）会写进报告。
- **CSV**：每列指定用途（状态 / 动作 / episode 编号 / 终止标记 / 忽略）。
- **JSON**：`{"observations": [...], "actions": [...], "terminals": [...]}`，或 episode 列表。

## 6. HTTP API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 服务信息、GPU、可用格式 |
| PUT | `/api/upload?name=文件名` | 请求体即文件内容，返回 `upload_id` |
| POST | `/api/inspect` | `{"source": {...}}`，识别数组 / 列及其用途 |
| POST | `/api/jobs` | `{"source": {...}, "spec": {...}, "options": {...}, "deep": true}`，返回 `job_id` |
| GET | `/api/jobs` / `/api/jobs/<id>` | 任务列表 / 进度 |
| GET | `/api/jobs/<id>/report` | 报告 JSON |
| GET | `/api/jobs/<id>/episode/<e>` | 单条 episode 的轨迹与时间序列 |
| POST | `/api/jobs/<id>/clean` | `{"segments": [[a, b), ...]}`，生成清洗后的 npz |
| GET | `/api/jobs/<id>/files/<文件名>` | 下载 |
| DELETE | `/api/jobs/<id>` | 删除任务 |

`source` 支持四种写法：

- `{"type": "upload", "upload_id": ...}`
- `{"type": "path", "path": ...}`：需要启动时加 `--allow-path 目录`
- `{"type": "hf", "repo_id": "lerobot/xxx"}`
- `{"type": "job_file", "job_id": ..., "file": "cleaned_1.npz"}`

设置了 `--token` 时，请求头需带 `X-RS-Token`。

```bash
curl -H "X-RS-Token: 口令" -X POST localhost:8765/api/jobs -H 'Content-Type: application/json' \
  -d '{"source":{"type":"path","path":"/data/ogbench/antmaze-large-stitch-v0.npz"},"options":{"domain":"navigation","goal_dims":[0,1],"map_dims":[0,1]},"deep":true}'
```

## 7. 部署

**Nginx 反向代理（可以挂在子路径下，页面使用相对路径）：**

```nginx
location /reachscope/ {
    proxy_pass http://127.0.0.1:8765/;
    client_max_body_size 20g;
    proxy_read_timeout 600s;
    proxy_request_buffering off;
}
```

**systemd**：见 `server/deploy/goalweaver.service`，修改路径与口令后执行：

```bash
sudo cp server/deploy/goalweaver.service /etc/systemd/system/
sudo systemctl enable --now goalweaver
```

**Docker（需要 nvidia-container-toolkit）**：

```bash
cd server && cp deploy/goalweaver.env.example deploy/goalweaver.env   # 填写后
docker compose up -d --build
```

## 8. 安全

- 默认只监听 `127.0.0.1`。对外开放时务必设置 `--token`，并在 Nginx 上配置 HTTPS。
- `--allow-path` 只允许读取指定目录及其子目录。上传文件名会被清洗，任务编号严格校验。
- 上传的数据和体检结果都在 `--data-dir` 下，按需定期清理。

## 9. 目录结构

```
reachscope/
  engine.py      体检引擎（numpy）：完整性、量化、可达图、拼接深度、目的性、覆盖、马尔可夫性、动作滞后、评分
  loaders.py     各种数据格式的识别、读取、清洗导出
  gpu.py         GPU 深度体检（PyTorch，可选）
  server.py      HTTP 服务与任务队列（标准库）
  demos.py       8 份示例数据的生成器（与网页内置的生成器一致）
  __main__.py    命令行
  web/index.html 网页（与已发布版本相同）
（仓库根目录）server/deploy/  systemd 单元与环境变量模板
（仓库根目录）tests/          测试：python3 tests/test_all.py
```

## 10. 已知限制

- **GPU 深度体检代码在开发环境里没有 GPU，未能实跑。** 请先在你的 RTX 8000 上运行 `python3 -m reachscope selftest --gpu` 验证。深度体检出错不会影响常规体检，报告会注明原因。
- **阈值基于 8 份合成数据校准。** 包括马尔可夫增益 0.2 / 0.42、目的性 0.35、各项扣分。在真实数据上建议先跑几份你熟悉的数据集，必要时调整 `engine.py` 中的阈值。
- **浏览器模式会抽样。** 结构性指标（可达、拼接、覆盖）对抽样稳定；记录故障的计数只覆盖抽到的 episode，完整清洗请用服务器模式。
- **算法处方只是排序依据。** 处方依据 OGBench 上形态相近数据集的平均成功率加经验调整，是“先试哪个”，不是成功率预测。
- **命令行参数名需核对。** 命令行参数按 OGBench 官方 impls 的写法给出，使用前请对照仓库 README。

## 修改网页后重新生成

```bash
python3 web_src/build.py   # 同时更新 skills/goalweaver/scripts/reachscope/web/ 与 docs/app/
```
