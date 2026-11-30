# 织径 GoalWeaver 部署步骤（服务器版 + 网页版）

| 安装包 | 部署到哪里 | 作用 |
|---|---|---|
| `goalweaver-server.zip` | <主服务器IP>（主）与 <第二台服务器IP>（第二台） | 网页平台 + HTTP API + 多卡 GPU 深度体检 |
| `goalweaver-pages.zip` | https://leixingxing1.github.io/goalweaver/ ，或 <第二台服务器IP> 内网静态网页 | 网页平台的浏览器模式（数据不出本机） |
| `GoalWeaver-Skill.zip` | GitHub 仓库 | Skill 本体；在服务器上生成“真实场景动图” |

以下命令中，`<用户名>` 是服务器用户名。文档里不写密码。

> **先做一件事：** 登录密码曾在聊天中出现，第一次登录后请执行 `passwd` 修改。建议改用 SSH 密钥登录：在你自己电脑上执行 `ssh-keygen -t ed25519`，再执行 `ssh-copy-id <用户名>@<主服务器IP>` 和 `ssh-copy-id <用户名>@<第二台服务器IP>`。

---

## 1. 上传安装包（在你自己的电脑上）

Windows 用 PowerShell，macOS / Linux 用终端，在安装包所在目录执行：

```bash
scp goalweaver-server.zip GoalWeaver-Skill.zip <用户名>@<主服务器IP>:~/
scp goalweaver-server.zip goalweaver-pages.zip <用户名>@<第二台服务器IP>:~/        # pages 包只在做内网静态页时需要
```

也可以用 MobaXterm、WinSCP、FinalShell 拖拽上传到 `/home/<用户名>/`。

## 2. 安装服务端（两台服务器各做一次）

```bash
ssh <用户名>@<主服务器IP>                         # 第二台把 IP 换成 <第二台服务器IP>
nvidia-smi                          # 应看到 8 张 RTX A6000；记下驱动版本（Driver Version）
python3 --version                   # 需要 3.9 及以上
cd ~ && unzip -o goalweaver-server.zip && cd goalweaver-server
bash deploy/install.sh              # 约 3–10 分钟；装到 ~/goalweaver-server/.venv，结束时自动自检
```

`install.sh` 不需要 sudo。它会安装 numpy、h5py、pandas、pyarrow、huggingface_hub、av、matplotlib 和 PyTorch（默认走清华镜像），然后运行两项自检：

- `selftest`：10 份答案已知的数据，全部“通过”即正常。
- `selftest --gpu`：显示 `PyTorch …，CUDA 可用：['NVIDIA RTX A6000', …]` 即 GPU 深度体检可用。

可能遇到的情况：

| 现象 | 处理 |
|---|---|
| `python3 -m venv 失败` 或 Python 低于 3.9 | 在家目录装 Miniconda（不需要 sudo）：<br>`wget https://mirrors.tuna.tsinghua.edu.cn/anaconda/miniconda/Miniconda3-latest-Linux-x86_64.sh`<br>`bash Miniconda3-latest-Linux-x86_64.sh -b -p ~/miniconda3`<br>`PYBIN=~/miniconda3/bin/python3 bash deploy/install.sh` |
| GPU 自检显示 CUDA 不可用 | PyPI 版 PyTorch 需要驱动 ≥ 525。驱动较老时：`TORCH_INDEX=https://download.pytorch.org/whl/cu118 bash deploy/install.sh` |
| pip 下载慢或超时 | 换镜像：`PIP_MIRROR=https://mirrors.aliyun.com/pypi/simple bash deploy/install.sh` |

## 3. 修改配置

```bash
nano deploy/goalweaver.env          # 或 vim
```

默认值已经适合实验室内网，通常只需要确认这几项：

| 配置项 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8765` | 访问端口 |
| `GPUS` | `all` | 用哪些卡；只给织径用前 4 张就写 `0,1,2,3` |
| `AUTH` / `SIGNUP` | `required` / `open` | 必须登录；内网同学可直接注册 |
| `GOALWEAVER_ADMINS` | `leixing@stu.xjtu.edu.cn` | 用这个邮箱注册的账号是管理员 |
| `DATA_DIR` | `~/goalweaver-data` | 上传数据与报告存放处，注意磁盘空间 |
| `ALLOW_PATH` | 空 | 想在网页里直接分析服务器上的数据盘，就填目录，如 `/data` |
| `HF_ENDPOINT` | `https://hf-mirror.com` | 国内拉取 Hugging Face 数据集的镜像 |

## 4. 启动并检查

```bash
bash deploy/goalweaver.sh start     # 启动（后台运行，退出 SSH 也不会停）
bash deploy/goalweaver.sh status    # 运行状态 + /api/health
bash deploy/goalweaver.sh logs      # 实时日志，Ctrl+C 退出
bash deploy/goalweaver.sh restart   # 改完配置后重启
bash deploy/goalweaver.sh stop      # 停止
```

在实验室任意一台电脑的浏览器打开 **http://<主服务器IP>:8765**（第二台为 http://<第二台服务器IP>:8765）：

1. 右上角显示“服务器模式，8 张 GPU”即部署成功。
2. 用 `leixing@stu.xjtu.edu.cn` 注册账号，这个账号就是管理员。
3. 在“新建体检”页填 Hugging Face 数据集 ID（如 `lerobot/svla_so101_pickplace`），或上传数据文件，勾选 GPU 深度体检。

打不开时：

- 服务器防火墙没有放行端口：请有 sudo 权限的管理员执行 `sudo ufw allow 8765/tcp`（CentOS 用 `sudo firewall-cmd --add-port=8765/tcp --permanent && sudo firewall-cmd --reload`）。
- 临时办法，用 SSH 隧道：在你电脑上执行 `ssh -N -L 8765:127.0.0.1:8765 <用户名>@<主服务器IP>`，然后打开 http://127.0.0.1:8765 。

## 5. 开机自动启动

没有 sudo 时：

```bash
crontab -e
# 在最后加一行，保存退出
@reboot bash $HOME/goalweaver-server/deploy/goalweaver.sh start
```

有 sudo 时，用 systemd（崩溃后会自动重启）：

```bash
cd ~/goalweaver-server
bash deploy/goalweaver.sh stop
sed "s#__USER__#$USER#g; s#__HOME__#$HOME#g" deploy/goalweaver.service | sudo tee /etc/systemd/system/goalweaver.service
sudo systemctl daemon-reload && sudo systemctl enable --now goalweaver
sudo systemctl status goalweaver
```

## 6. 两台服务器的分工

- **<主服务器IP>：对全实验室开放的网页平台。** 上传、Hugging Face 拉取、GPU 深度体检都在这里，8 张卡最多同时跑 8 个深度体检任务。
- **<第二台服务器IP>：第二个实例。** 同样可以开网页（http://<第二台服务器IP>:8765），也适合跑大批量命令行体检，不和网页任务抢 GPU。例如批量体检一个目录下的 LeRobot 数据集：

```bash
cd ~/goalweaver-server && source .venv/bin/activate
mkdir -p ~/reports
for d in /data/lerobot/*/; do
  python goalweaver.py analyze "$d" --domain manipulation --lang zh -o ~/reports --quiet
done
```

每个数据集会生成 `*_goalweaver.json`（可拖进网页查看完整报告）和中文 Markdown 报告。

## 7. 生成“真实场景动图”（README 与平台“机械臂操作”卡片）

动图来自真实机器人录制：从 Hugging Face 下载 `lerobot/svla_so101_pickplace`（真实 SO-101 机械臂，约 86 MB），把机器人相机画面和织径的体检结论逐帧同步。需要能访问 Hugging Face 或其镜像，在 <主服务器IP> 上执行：

```bash
cd ~ && unzip -o GoalWeaver-Skill.zip && cd GoalWeaver-Skill
export HF_ENDPOINT=https://hf-mirror.com
~/goalweaver-server/.venv/bin/python tools/make_demo_gifs.py real --source hf:lerobot/svla_so101_pickplace
~/goalweaver-server/.venv/bin/python web_src/build.py
```

会生成：

- `docs/assets/demo/real-arm-en.gif`、`real-arm-zh.gif`：README 与项目主页的真实场景动图；
- `web_src/assets/anim/scene-arm.webp`，并重新打包进 `docs/app/index.html`：平台“机械臂操作”卡片变成真实录制的动态图。

注意事项：

- 中文动图需要服务器上有中文字体。如果输出提示 `no CJK font found`，把任意中文字体文件（如 NotoSansCJKsc-Regular.otf）放到 `~/.local/share/fonts/` 后重新运行。
- 默认自动挑选“问题最多”的那条 episode；想指定就加 `--episode 3`；想换相机就加 `--camera side`。
- 换别的真实数据集也可以，例如人形机器人数据：`--source hf:组织/数据集 --name humanoid --scene humanoid`。

把结果放回仓库并发布（任选其一）：

```bash
# 方式一：直接在服务器上推送（需要在服务器上配置好 GitHub 账号）
git init 2>/dev/null; git add -A && git commit -m "Add real-scene demo" && git push

# 方式二：打包后拷回自己电脑，再放进本地仓库推送
tar czf demo.tgz docs/assets/demo web_src/assets/anim docs/app/index.html skills/goalweaver/scripts/reachscope/web/index.html
# 在你自己电脑上：scp <用户名>@<主服务器IP>:~/GoalWeaver-Skill/demo.tgz . && tar xzf demo.tgz -C GoalWeaver-Skill/
```

服务器连不上外网时，用 GitHub 代为生成：仓库页面 → Actions → “Build real-scene demo” → Run workflow，完成后动图会自动提交到仓库。

生成后执行 `python tools/package.py`，`dist/goalweaver-pages.zip` 里的网页就带上了真实场景动图，按第 8 节重新上传即可。

同时更新正在运行的平台：

```bash
cp ~/GoalWeaver-Skill/docs/app/index.html ~/goalweaver-server/reachscope/web/index.html
bash ~/goalweaver-server/deploy/goalweaver.sh restart
```

## 8. 发布网页版到 https://leixingxing1.github.io/goalweaver/

`goalweaver-pages.zip` 解压后是一个 `goalweaver` 文件夹，其中 `index.html` 就是网页平台：和你原来的永久网址是同一个网站，另外加了动态功能卡片、机械臂遥操作示例和引擎修正。

**方式 A：在 GitHub 网页上传（不用命令行）**

只需要上传一个文件：`goalweaver-pages.zip` 解压后的 `goalweaver/index.html`（也可以直接用单独提供的 `index.html`）。

1. 打开 https://github.com/leixingxing1/leixingxing1.github.io 。如果还没有这个仓库，点右上角 + → New repository 新建，名字必须是 `leixingxing1.github.io`，选 Public。
2. 先建文件夹：点 Add file → Create new file，在文件名一栏输入 `goalweaver/README.txt`（输入 `/` 后前半段会自动变成文件夹），内容随便写一行，点 Commit changes。
3. 进入刚出现的 `goalweaver` 文件夹，点 Add file → Upload files，只拖入 `index.html` 这一个文件，点 Commit changes。
4. 打开仓库 Settings → Pages，Source 选 Deploy from a branch，分支选 `main`，目录选 `/ (root)`，点 Save。
5. 打开仓库的 Actions 页，等 “pages build and deployment” 出现绿色对勾（第一次可能要几分钟），再打开 https://leixingxing1.github.io/goalweaver/ 。

检查要点：仓库里的路径必须正好是 `goalweaver/index.html`（全小写）。不要上传 zip 本身，也不要多套一层 `goalweaver-pages/` 文件夹。

以后更新：进入 `goalweaver` 文件夹，再次 Upload files 上传新的 `index.html` 覆盖即可。

**方式 B：命令行**

```bash
git clone https://github.com/leixingxing1/leixingxing1.github.io.git
unzip -o goalweaver-pages.zip
rm -rf leixingxing1.github.io/goalweaver && cp -r goalweaver leixingxing1.github.io/
cd leixingxing1.github.io && git add goalweaver && git commit -m "Publish GoalWeaver" && git push
```

**得到同一个网址的另一种做法：** 新建一个名为 `goalweaver` 的公开仓库，把 `index.html` 放在仓库根目录，并在它的 Settings → Pages 里启用，也会得到 https://leixingxing1.github.io/goalweaver/ 。两种做法只选一种，不要同时用。

**和原来的永久网址有一处不同：** 报告页的“请 Claude 用大白话解读”按钮依赖原来那个 artifact 平台提供的 Claude 接口，在 GitHub Pages 上会自动隐藏。体检、三维空间、训练场、基准选型、导出报告等其余功能都在浏览器里运行，不受影响。

**原来的永久网址：** 那个地址由托管它的网站分配，本身不能改名。如果那个网站允许更新这个 artifact 的内容，把 `旧网址跳转页.html` 发布上去，访问旧网址的人会被带到新网址；如果那个网站不允许自动跳转，页面上也有可点击的链接。

**Skill 项目主页**随 GoalWeaver-Skill 仓库发布：仓库 Settings → Pages 选 `main`、`/docs`，地址是 https://leixingxing1.github.io/GoalWeaver-Skill/ 。

**实验室内网静态页（<第二台服务器IP>）**

```bash
ssh <用户名>@<第二台服务器IP>
cd ~ && unzip -o goalweaver-pages.zip
nohup python3 -m http.server 8080 --directory ~/goalweaver > ~/goalweaver-pages.log 2>&1 &
```

打开 http://<第二台服务器IP>:8080/ 。这是浏览器模式：数据只在访问者自己的浏览器里计算。需要上传大数据、用 GPU 时，请用 http://<主服务器IP>:8765 。

## 9. 升级到新版本

```bash
cd ~/goalweaver-server && bash deploy/goalweaver.sh stop
cd ~ && unzip -o goalweaver-server.zip        # 覆盖程序文件；不会覆盖 .venv、deploy/goalweaver.env 和数据目录
cd goalweaver-server && bash deploy/goalweaver.sh start
```

## 10. 日常维护

| 想做的事 | 命令 |
|---|---|
| 看 GPU 占用 | `nvidia-smi` 或 `watch -n 2 nvidia-smi` |
| 看磁盘占用 | `du -sh ~/goalweaver-data` |
| 清理旧任务 | 在网页“我的任务”里删除，或删除 `~/goalweaver-data/jobs/` 下对应目录 |
| 备份账号与报告 | `tar czf goalweaver-backup.tgz ~/goalweaver-data` |
| 用 Docker 部署（已装 nvidia-container-toolkit 时） | `cd ~/goalweaver-server && docker compose up -d --build` |

## 11. 让 GitHub 网址进入服务器模式

GitHub Pages 只能放静态网页，GPU 服务器的程序只能跑在 <主服务器IP> 上。“合并”的做法是：GitHub 上的网页发现服务器后，把访问者交给服务器。网页里要交给哪台服务器，写在仓库的 `web_src/config.json`，当前已填好 `http://<主服务器IP>:8765/`。

**现在的效果（服务器是内网 http 地址）**

- 打开 https://leixingxing1.github.io/goalweaver/ ，右上角“浏览器本地模式”旁会出现“切换到服务器模式 →”；“新建体检”页也有同样的入口。
- 在实验室网络里点击它，就进入 <主服务器IP> 的服务器模式（GPU、HDF5 / LeRobot / Hugging Face、大文件上传、账号）。
- 不能自动切换：浏览器禁止 https 网页（GitHub Pages）访问 http 服务器，也就探测不到内网服务器在不在；实验室外的人也访问不到 <主服务器IP>。

**真正合并：在任何地方打开 GitHub 网址都自动进入服务器模式**

需要给服务器一个公网 HTTPS 地址，然后把它写进 `web_src/config.json`。网页会先探测这个地址，能连上就自动打开服务器模式，连不上就留在浏览器模式。拿到 HTTPS 地址有两种办法：

1. **找学校网络中心（推荐）。** 申请一个域名（如 `goalweaver.xjtu.edu.cn`），由他们把 HTTPS 反向代理到 `<主服务器IP>:8765`。速度快、上传大小不受限，对外开放也合规。
2. **Cloudflare Tunnel。** 需要一个托管在 Cloudflare 的域名，不需要公网 IP 和 sudo。注意：免费版单次上传上限 100 MB（大数据请用 Hugging Face ID 或服务器目录），国内访问速度视网络而定。

```bash
# 在 <主服务器IP> 上执行，gw.你的域名 换成实际子域名
wget https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O ~/cloudflared && chmod +x ~/cloudflared
~/cloudflared tunnel login                     # 按提示在浏览器里授权你的域名
~/cloudflared tunnel create goalweaver         # 记下输出里的隧道 ID
~/cloudflared tunnel route dns goalweaver gw.你的域名
cat > ~/.cloudflared/config.yml << 'YML'
tunnel: goalweaver
credentials-file: /home/<用户名>/.cloudflared/<隧道 ID>.json
ingress:
  - hostname: gw.你的域名
    service: http://localhost:8765
  - service: http_status:404
YML
nohup ~/cloudflared tunnel run goalweaver > ~/cloudflared.log 2>&1 &
```

拿到 HTTPS 地址后：

1. 在 `deploy/goalweaver.env` 里加 `GOALWEAVER_PUBLIC_URL=https://gw.你的域名`，执行 `bash deploy/goalweaver.sh restart`。对公网开放后，建议把 `SIGNUP` 改为 `closed`（只允许已注册账号）或 `code`（邮箱验证码）。
2. 在仓库里编辑 `web_src/config.json`，把 HTTPS 地址加在最前面：

```json
"servers": [
  {"url": "https://gw.你的域名/", "label": "织径 GPU 服务器"},
  {"url": "http://<主服务器IP>:8765/", "label": "实验室内网 GPU 服务器（8 × RTX A6000）"}
]
```

3. 执行 `python web_src/build.py`，把新生成的 `docs/app/index.html` 按第 8 节上传为 `goalweaver/index.html`。

之后任何人打开 https://leixingxing1.github.io/goalweaver/ ，都会自动进入服务器模式，地址栏变成服务器的域名。想留在浏览器模式时，在网址后加 `?local`，如 `https://leixingxing1.github.io/goalweaver/?local`。
