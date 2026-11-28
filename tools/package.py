#!/usr/bin/env python3
"""Build the two deployment packages:

  dist/goalweaver-server.zip   GPU server: engine + web platform + CLI + deploy scripts
  dist/goalweaver-pages.zip    goalweaver/ folder for leixingxing1.github.io: the web platform (browser mode)

  python tools/package.py
"""
import os, shutil, zipfile, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
SKIP = {"__pycache__", ".goalweaver_cache", "goalweaver.env", "run", ".venv"}


def add_tree(z, src, arc):
    src = pathlib.Path(src)
    if src.is_file():
        z.write(src, arc); return
    for p in sorted(src.rglob("*")):
        if any(part in SKIP for part in p.relative_to(src).parts) or p.is_dir():
            continue
        z.write(p, f"{arc}/{p.relative_to(src).as_posix()}")


def server():
    out = DIST / "goalweaver-server.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        a = "goalweaver-server"
        add_tree(z, ROOT / "skills/goalweaver/scripts/reachscope", f"{a}/reachscope")
        z.write(ROOT / "skills/goalweaver/scripts/goalweaver.py", f"{a}/goalweaver.py")
        z.write(ROOT / "server/requirements.txt", f"{a}/requirements.txt")
        add_tree(z, ROOT / "server/deploy", f"{a}/deploy")
        z.write(ROOT / "server/README_zh-CN.md", f"{a}/README_zh-CN.md")
        z.write(ROOT / "DEPLOY_zh-CN.md", f"{a}/DEPLOY_zh-CN.md")
        z.writestr(f"{a}/Dockerfile", (ROOT / "server/Dockerfile").read_text(encoding="utf-8")
                   .replace("COPY skills/goalweaver/scripts/reachscope /app/reachscope", "COPY reachscope /app/reachscope")
                   .replace("# Build from the repository root:  docker build -f server/Dockerfile -t goalweaver .", "# docker build -t goalweaver ."))
        z.writestr(f"{a}/docker-compose.yml", (ROOT / "server/docker-compose.yml").read_text(encoding="utf-8")
                   .replace("    build:\n      context: ..\n      dockerfile: server/Dockerfile\n", "    build: .\n"))
    return out


def pages():
    """goalweaver/ folder for https://leixingxing1.github.io/goalweaver/ : index.html is the web platform."""
    out = DIST / "goalweaver-pages.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        a = "goalweaver"
        z.write(ROOT / "docs/app/index.html", f"{a}/index.html")
        z.write(ROOT / "docs/app/assets/README.txt", f"{a}/assets/README.txt")
        z.writestr(f"{a}/README.txt", "织径 GoalWeaver 网页平台（浏览器模式）\n\n把整个 goalweaver 文件夹上传到 leixingxing1.github.io 仓库根目录，\n即可通过 https://leixingxing1.github.io/goalweaver/ 访问。详见 DEPLOY_zh-CN.md 第 8 节。\n\n想换首页大图：把照片命名为 hero.jpg 放进 assets/。\n")
    return out

if __name__ == "__main__":
    DIST.mkdir(exist_ok=True)
    for f in (server(), pages()):
        print(f"wrote {f.relative_to(ROOT)} ({f.stat().st_size / 1e6:.1f} MB)")
