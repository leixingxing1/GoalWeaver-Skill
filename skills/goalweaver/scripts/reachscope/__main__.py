"""python -m reachscope {serve, analyze, selftest, demo-data}"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time

import numpy as np


def _dims(s):
    return [int(x) for x in s.split(",") if x.strip()] if s else None


def cmd_serve(a):
    from .server import serve
    smtp = None
    if a.smtp_host:
        smtp = {"host": a.smtp_host, "port": a.smtp_port, "user": a.smtp_user, "password": a.smtp_pass or os.environ.get("GOALWEAVER_SMTP_PASS", ""),
                "sender": a.smtp_from or a.smtp_user, "ssl": a.smtp_port == 465}
    github = None
    gid, gsec = a.github_client_id or os.environ.get("GOALWEAVER_GITHUB_ID"), a.github_client_secret or os.environ.get("GOALWEAVER_GITHUB_SECRET")
    if gid and gsec:
        github = {"client_id": gid, "client_secret": gsec}
    accounts = {"mode": a.auth, "signup": a.signup, "admins": (a.admin or "").split(","), "public_url": a.public_url,
                "github": github, "smtp": smtp}
    serve(a.host, a.port, a.data_dir, a.gpus, a.workers, a.token, a.allow_path, a.max_upload_gb, a.verbose, accounts)


def _summary(rep):
    s, g, i = rep["scores"], rep["graph"], rep["integrity"]
    lines = [
        f"数据集      {rep['dataset']['name']}  ({rep['dataset']['n_rows']} 行, {rep['dataset']['n_episodes']} 条 episode)",
        f"可训练度    {s['grade']}  {s['overall']:.0f}   完整性 {s['integrity']:.0f}  覆盖 {s['coverage']:.0f}  可达 {s['reachability']:.0f}  行为 {s['behavior']:.0f}",
        f"可达率      {g['reach']:.1%}   拼接必要度 {g['stitch']['necessity']:.1%}   目的性 {g['directedness']['median']}",
        f"视界        中位 {g['horizon_steps']['p50']} 步，90% 在 {g['horizon_steps']['p90']} 步内",
        f"记录故障    NaN episode {i['nan_episodes']}  尖刺 {i['spikes']}  漏标边界 {i['breaks']}  孤立跳变 {i['isolated_jumps']}  重复 {i['duplicates']}  空转 {i['idle_fraction']:.1%}",
    ]
    mk = rep["dynamics"].get("markov")
    if mk:
        lines.append(f"马尔可夫增益 {mk['gain']}（≥0.42 为强非马尔可夫）")
    al = rep["dynamics"].get("alignment")
    if al:
        lines.append(f"动作起效步  e={al['best_effect_step']}（正常为 1；0 表示动作标签晚记录一步）")
    st = [x for x in rep["dynamics"]["stochastic_sources"] if x["stochastic"]]
    if st or g["traps"]:
        lines.append(f"随机跳转源 {len(st)} 个；陷阱区 {len(g['traps'])} 个")
    if rep.get("deep"):
        d = rep["deep"]
        lines.append("深度体检    " + (d.get("error") or f"{d['device']}  批内检索 {d['val_acc']:.1%}  时间一致性 {d['time_spearman']}  进度一致性中位 {d['progress_median']}"))
    return "\n".join(lines)


def cmd_analyze(a):
    from . import engine, loaders
    spec = {"max_rows": a.max_rows}
    if a.obs:
        spec["obs"] = a.obs
    if a.act is not None:
        spec["act"] = a.act or None
    t = time.time()
    data = loaders.load(a.file, spec, workdir=os.path.dirname(os.path.abspath(a.file)))
    opts = {"domain": a.domain}
    if a.goal_dims:
        opts["goal_dims"] = _dims(a.goal_dims)
    if a.map_dims:
        opts["map_dims"] = _dims(a.map_dims)
    last = [0.0]

    def prog(f, s, m=""):
        if not a.quiet and f - last[0] >= 0.1:
            last[0] = f
            print(f"  {f:4.0%} {m}", file=sys.stderr)

    rep = engine.analyze(loaders.to_engine(data), opts, progress=prog)
    rep["dataset"]["sampled"] = data.get("sampled")
    rep["dataset"]["notes"] = list(data["meta"].get("notes") or [])
    if a.deep:
        from . import gpu
        try:
            rep["deep"] = gpu.deep_check(data, steps=a.deep_steps, progress=prog)
        except Exception as e:
            rep["deep"] = {"error": str(e)}
    out = a.output or (os.path.splitext(os.path.basename(a.file))[0] + "_reachscope_report.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(rep, f, ensure_ascii=False)
    print(_summary(rep))
    print(f"报告已写入 {out}（{time.time() - t:.1f} 秒）。把这个 JSON 拖进网页的“新建体检”页即可查看完整报告。")


EXPECT = [
    ("arm-teleop", "识别绝对位置动作；不误报动作错位；发现重复与冻结", lambda r: r["actions"]["kind"] == "absolute" and r["dynamics"]["alignment"]["best_effect_step"] >= 1 and r["integrity"]["duplicates"] >= 1 and r["integrity"]["idle_mid_runs"] >= 2 and not r["traits"]["narrow"]),
    ("maze-navigate", "拼接必要度低、目的性强", lambda r: r["graph"]["stitch"]["necessity"] < 0.2 and r["graph"]["directedness"]["median"] > 0.6),
    ("maze-stitch", "拼接必要度 > 0.5", lambda r: r["graph"]["stitch"]["necessity"] > 0.5),
    ("maze-explore", "目的性 < 0.35", lambda r: r["graph"]["directedness"]["median"] < 0.35),
    ("maze-narrow", "判为行为单一，D 级", lambda r: r["traits"]["narrow"] and r["scores"]["grade"] == "D"),
    ("maze-teleport", "随机跳转源 + 陷阱区", lambda r: r["traits"]["stochastic"] and len(r["graph"]["traps"]) > 0),
    ("maze-faulty", "NaN、尖刺、漏标边界、动作错位都被发现", lambda r: r["integrity"]["nan_episodes"] == 3 and r["integrity"]["spikes"] >= 20 and r["integrity"]["breaks"] + r["integrity"]["isolated_jumps"] >= 5 and r["dynamics"]["alignment"]["best_effect_step"] == 0),
]


def cmd_selftest(a):
    from . import demos, engine
    print("生成示例数据……")
    ds = demos.all_demos(small=True)
    ok_all = True
    reps = {}
    for name, d in ds.items():
        term = d["terminals"]
        ends = np.where(term > 0)[0] + 1
        data = {"observations": d["observations"], "actions": d["actions"], "starts": np.r_[0, ends[:-1]], "ends": ends, "name": name, "meta": d["meta"]}
        t = time.time()
        reps[name] = engine.analyze(data, {"domain": d["meta"]["domain"]})
        reps[name]["_t"] = time.time() - t
    for name, desc, check in EXPECT:
        ok = bool(check(reps[name]))
        ok_all &= ok
        print(f"  {'通过' if ok else '失败'}  {name:<14} {desc}  ({reps[name]['_t']:.1f}s)")
    mp, mn = reps["puzzle-play"]["dynamics"]["markov"]["gain"], reps["puzzle-noisy"]["dynamics"]["markov"]["gain"]
    ok = mp > mn + 0.15
    ok_all &= ok
    print(f"  {'通过' if ok else '失败'}  {'puzzle':<14} play 马尔可夫增益 {mp:.2f} 明显高于 noisy {mn:.2f}")
    if a.gpu:
        from . import gpu
        info = gpu.available()
        if not info:
            print("  失败  GPU          没有安装 PyTorch")
            ok_all = False
        else:
            print(f"  PyTorch {info['torch']}，CUDA {'可用' if info['cuda'] else '不可用'}：{[d['name'] for d in info['devices']]}")
            d = ds["maze-navigate"]
            term = d["terminals"]
            ends = np.where(term > 0)[0] + 1
            data = {"observations": d["observations"], "starts": np.r_[0, ends[:-1]], "ends": ends}
            res = gpu.deep_check(data, steps=400 if info["cuda"] else 150)
            ok = res["time_spearman"] is not None and res["time_spearman"] > 0.3
            ok_all &= ok
            print(f"  {'通过' if ok else '失败'}  深度体检      {res['device']}：{res['steps']} 步 {res['seconds']}s，批内检索 {res['val_acc']:.1%}，时间一致性 {res['time_spearman']}")
    print("全部通过" if ok_all else "有检查未通过")
    sys.exit(0 if ok_all else 1)


def cmd_demo(a):
    from . import demos
    os.makedirs(a.outdir, exist_ok=True)
    for name, d in demos.all_demos(small=a.small).items():
        p = os.path.join(a.outdir, name + ".npz")
        np.savez_compressed(p, observations=d["observations"], actions=d["actions"], terminals=d["terminals"])
        print("写入", p, d["observations"].shape)


def main(argv=None):
    ap = argparse.ArgumentParser(prog="python -m reachscope", description="织径 GoalWeaver：具身智能离线数据与目标学习平台")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("serve", help="启动网页与 API 服务")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8765)
    s.add_argument("--data-dir", default="./reachscope_data")
    s.add_argument("--gpus", default=None, help="GPU 编号，如 0,1,2,3；all 表示全部；不填则只用 CPU")
    s.add_argument("--workers", type=int, default=2, help="没有 GPU 时的并行任务数")
    s.add_argument("--token", default=os.environ.get("REACHSCOPE_TOKEN"), help="访问口令（对外开放时务必设置）")
    s.add_argument("--allow-path", default=None, help="允许网页直接分析服务器上这个目录下的文件")
    s.add_argument("--max-upload-gb", type=float, default=50.0)
    s.add_argument("--verbose", action="store_true")
    s.add_argument("--auth", default="optional", choices=["off", "optional", "required"], help="账号模式：off 关闭；optional 游客也能用；required 必须登录")
    s.add_argument("--signup", default="auto", choices=["auto", "open", "code", "closed"], help="注册策略：open 直接注册；code 必须邮箱验证；closed 只允许已有账号")
    s.add_argument("--admin", default=os.environ.get("GOALWEAVER_ADMINS", ""), help="管理员邮箱，逗号分隔")
    s.add_argument("--public-url", default=os.environ.get("GOALWEAVER_PUBLIC_URL"), help="对外访问地址，如 https://goalweaver.example.edu.cn（GitHub 登录回调用）")
    s.add_argument("--github-client-id", default=None)
    s.add_argument("--github-client-secret", default=None, help="也可用环境变量 GOALWEAVER_GITHUB_SECRET")
    s.add_argument("--smtp-host", default=os.environ.get("GOALWEAVER_SMTP_HOST"))
    s.add_argument("--smtp-port", type=int, default=int(os.environ.get("GOALWEAVER_SMTP_PORT", "465")))
    s.add_argument("--smtp-user", default=os.environ.get("GOALWEAVER_SMTP_USER"))
    s.add_argument("--smtp-pass", default=None, help="建议用环境变量 GOALWEAVER_SMTP_PASS")
    s.add_argument("--smtp-from", default=os.environ.get("GOALWEAVER_SMTP_FROM"))
    s.set_defaults(fn=cmd_serve)
    a = sub.add_parser("analyze", help="命令行体检一个数据文件")
    a.add_argument("file")
    a.add_argument("-o", "--output")
    a.add_argument("--obs", help="状态数组名，默认自动识别")
    a.add_argument("--act", help="动作数组名；传空字符串表示没有动作")
    a.add_argument("--goal-dims", help="目标空间维度，如 0,1")
    a.add_argument("--map-dims", help="地图坐标维度，如 0,1")
    a.add_argument("--domain", default="other", choices=["navigation", "manipulation", "drawing", "other"])
    a.add_argument("--max-rows", type=int, default=0, help="按 episode 抽样的行数上限，0 表示全部")
    a.add_argument("--deep", action="store_true", help="同时做 GPU 深度体检（需要 PyTorch）")
    a.add_argument("--deep-steps", type=int, default=None)
    a.add_argument("--quiet", action="store_true")
    a.set_defaults(fn=cmd_analyze)
    t = sub.add_parser("selftest", help="用示例数据检查各项指标是否正常")
    t.add_argument("--gpu", action="store_true", help="同时检查 PyTorch / CUDA 与深度体检")
    t.set_defaults(fn=cmd_selftest)
    d = sub.add_parser("demo-data", help="把 8 份示例数据写成 OGBench 格式的 .npz")
    d.add_argument("outdir")
    d.add_argument("--small", action="store_true")
    d.set_defaults(fn=cmd_demo)
    args = ap.parse_args(argv)
    args.fn(args)


if __name__ == "__main__":
    main()
