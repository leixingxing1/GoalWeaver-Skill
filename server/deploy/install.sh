#!/usr/bin/env bash
# Install the GoalWeaver server into ./.venv for the current user (no sudo needed).
# 在当前用户下安装织径服务端运行环境（不需要 sudo）。
#   bash deploy/install.sh
# Options (environment variables):
#   PYBIN=~/miniconda3/bin/python3   use another Python 3.9+
#   PIP_MIRROR=https://pypi.tuna.tsinghua.edu.cn/simple
#   TORCH_INDEX=https://download.pytorch.org/whl/cu118   PyTorch wheel index for older drivers
#   SKIP_TORCH=1                       skip PyTorch (no GPU deep check)
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="$DIR"; [ -d "$APP/reachscope" ] || APP="$DIR/../skills/goalweaver/scripts"
cd "$DIR"
PYBIN="${PYBIN:-python3}"
MIRROR="${PIP_MIRROR:-https://pypi.tuna.tsinghua.edu.cn/simple}"
"$PYBIN" -c 'import sys; assert sys.version_info >= (3, 9)' 2>/dev/null || { echo "需要 Python 3.9+（当前：$("$PYBIN" --version 2>&1)）。见 DEPLOY_zh-CN.md 的 Miniconda 方案。"; exit 1; }
if [ ! -x .venv/bin/python ]; then
  "$PYBIN" -m venv .venv || { echo "python3 -m venv 失败（缺少 python3-venv）。见 DEPLOY_zh-CN.md 的 Miniconda 方案。"; exit 1; }
fi
PY="$DIR/.venv/bin/python"
"$PY" -m pip install -q -U pip -i "$MIRROR"
echo "安装依赖（numpy、HDF5、LeRobot、Hugging Face、视频解码、绘图）……"
"$PY" -m pip install -q -i "$MIRROR" numpy h5py pandas pyarrow huggingface_hub av matplotlib pillow
if [ "${SKIP_TORCH:-0}" != "1" ]; then
  echo "安装 PyTorch（GPU 深度体检）……"
  if [ -n "${TORCH_INDEX:-}" ]; then "$PY" -m pip install -q torch --index-url "$TORCH_INDEX" || echo "警告：PyTorch 安装失败，GPU 深度体检不可用，其余功能正常。"
  else "$PY" -m pip install -q torch -i "$MIRROR" || echo "警告：PyTorch 安装失败，GPU 深度体检不可用，其余功能正常。"; fi
fi
[ -f deploy/goalweaver.env ] || { cp deploy/goalweaver.env.example deploy/goalweaver.env; echo "已生成 deploy/goalweaver.env，请按需修改。"; }
cd "$APP"
echo "== 自检（约 10 秒）=="
"$PY" -m reachscope selftest
if [ "${SKIP_TORCH:-0}" != "1" ]; then echo "== GPU 自检 =="; "$PY" -m reachscope selftest --gpu || echo "GPU 自检未通过：检查 nvidia-smi 的驱动版本（PyPI 版 torch 需要驱动 ≥ 525），或设置 TORCH_INDEX 后重装。"; fi
echo "安装完成。启动：bash deploy/goalweaver.sh start"
