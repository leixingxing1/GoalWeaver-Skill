"""Assemble the single-file web app (no external requests apart from optional Google Fonts).

Writes the same file to:
  skills/goalweaver/scripts/reachscope/web/index.html   (served by `python -m reachscope serve`)
  docs/app/index.html                                    (GitHub Pages, browser mode)
"""
import pathlib, re, sys
here = pathlib.Path(__file__).parent
root = here.parent
src = here / "src"
tpl = (src / "template.html").read_text(encoding="utf-8")
css = (src / "styles.css").read_text(encoding="utf-8")
core = "\n".join((src / f).read_text(encoding="utf-8") for f in ("engine.js", "io.js", "lab.js", "core.js"))
ui = "\n".join((src / f).read_text(encoding="utf-8") for f in ("ui.js", "scene3d.js", "views2.js", "platform.js"))
for name, text in (("core", core), ("ui", ui), ("css", css)):
    if re.search(r"</(script|style)", text, re.I):
        sys.exit(f"refusing to inline {name}: contains a closing tag")
import json, os
cfg_path = pathlib.Path(os.environ.get("GW_CONFIG_FILE") or here / "config.json")
cfg = json.loads(cfg_path.read_text(encoding="utf-8")) if cfg_path.exists() else {}
cfg = {"servers": cfg.get("servers", [])}
cfg_js = json.dumps(cfg, ensure_ascii=False).replace("</", "<\\/")
html = tpl.replace("/*STYLES*/", css).replace("/*CORE*/", core).replace("/*UI*/", ui).replace("/*CONFIG*/{}", cfg_js)

# Images: {{asset:NAME}} -> data URI. An animation in assets/anim/NAME.(webp|gif) wins over assets/static/NAME.(jpg|png).
ALT = {
    "mod-check": ("数据体检报告中的可达性地图与最短路线", "动态示例：可达性地图上逐层展开的可达范围与需要拼接的最短路线"),
    "mod-space": ("三维可达地形", "动态示例：旋转的三维可达地形"),
    "mod-lab": ("离线训练场中策略从起点到目标的回放", "动态示例：迷宫教学示例中图规划沿子目标到达远处目标"),
    "mod-bench": ("OGBench 成功率热力图", "OGBench 成功率热力图"),
    "mod-calibrate": ("指标校准结果", "指标校准结果"),
    "mod-deploy": ("8 卡 GPU 服务器", "8 卡 GPU 服务器"),
    "scene-arm": ("协作机械臂抓取方块", "真实机械臂遥操作录制与织径体检结果的同步回放"),
    "scene-mobile": ("移动机器人沿规划路线导航", "真实移动机器人录制与织径体检结果"),
    "scene-humanoid": ("人形机器人", "真实人形机器人录制与织径体检结果"),
    "scene-sim": ("仿真环境中的四足机器人与迷宫", "仿真环境与织径体检结果"),
}
MIME = {".webp": "image/webp", ".gif": "image/gif", ".jpg": "image/jpeg", ".png": "image/png"}


def asset(name):
    import base64
    for sub, exts in (("anim", (".webp", ".gif")), ("static", (".jpg", ".png"))):
        for ext in exts:
            p = here / "assets" / sub / (name + ext)
            if p.exists():
                return "data:%s;base64,%s" % (MIME[ext], base64.b64encode(p.read_bytes()).decode()), sub == "anim"
    sys.exit("missing image for " + name)


used = {}
def _src(m):
    uri, anim = asset(m.group(1)); used[m.group(1)] = anim; return uri
html = re.sub(r"\{\{asset:([\w-]+)\}\}", _src, html)
html = re.sub(r"\{\{alt:([\w-]+)\}\}", lambda m: ALT[m.group(1)][1 if used.get(m.group(1)) else 0], html)
anim = sorted(k for k, v in used.items() if v)
print("animated images:", ", ".join(anim) if anim else "none (static images only)")
print("servers:", ", ".join((s["url"] if isinstance(s, dict) else s) for s in cfg["servers"]) or "none")
for out in (root / "skills/goalweaver/scripts/reachscope/web/index.html", root / "docs/app/index.html"):
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf-8")
    print(f"wrote {out.relative_to(root)} ({len(html) / 1024:.0f} KB)")
