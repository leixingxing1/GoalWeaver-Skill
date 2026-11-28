"""Quick end-to-end checks: python3 tests/test_all.py (no pytest needed)."""
import json, os, socket, subprocess, sys, tempfile, time, urllib.request
import numpy as np
SCRIPTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "skills", "goalweaver", "scripts")
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, SCRIPTS)
from reachscope import demos, engine, loaders

def test_engine_archetypes():
    from reachscope.__main__ import EXPECT
    ds = demos.all_demos(small=True)
    for name, desc, check in EXPECT:
        d = ds[name]; ends = np.where(d["terminals"] > 0)[0] + 1
        rep = engine.analyze({"observations": d["observations"], "actions": d["actions"], "starts": np.r_[0, ends[:-1]], "ends": ends, "meta": d["meta"]}, {"domain": d["meta"]["domain"]})
        assert check(rep), name + ": " + desc
        json.dumps(rep, allow_nan=False)

def test_loaders_and_cleaning(tmp):
    d = demos.faulty_dataset(7)
    p = os.path.join(tmp, "f.npz"); np.savez_compressed(p, observations=d["observations"], actions=d["actions"], terminals=d["terminals"], qpos=d["observations"][:, :2])
    ins = loaders.inspect(p); assert ins["guess"]["obs"] == "observations" and "qpos" in ins["guess"]["extras"]
    data = loaders.load(p, {}); rep = engine.analyze(loaders.to_engine(data), {"goal_dims": [0, 1]})
    segs = engine.clean_segments(rep, {"min_len": 10}); out = os.path.join(tmp, "c.npz")
    st = loaders.save_npz(out, data, segs); z = np.load(out)
    assert int(z["terminals"].sum()) == st["episodes"] and z["qpos"].shape[0] == st["rows"]
    rep2 = engine.analyze(loaders.to_engine(loaders.load(out, {})), {"goal_dims": [0, 1]})
    assert rep2["integrity"]["spikes"] == 0 and rep2["integrity"]["nan_episodes"] == 0
    csvp = os.path.join(tmp, "t.csv")
    with open(csvp, "w") as f:
        f.write("episode,x,y,action_0\n" + "".join(f"{i // 50},{i % 50 * 0.1},{(i // 50) * 0.5},{0.1}\n" for i in range(500)))
    dc = loaders.load(csvp, {}); assert len(dc["starts"]) == 10 and dc["actions"].shape == (500, 1)

def test_server(tmp):
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    d = demos.maze_dataset("stitch", 2, 20000); p = os.path.join(tmp, "s.npz")
    np.savez(p, observations=d["observations"], actions=d["actions"], terminals=d["terminals"])
    proc = subprocess.Popen([sys.executable, "-m", "reachscope", "serve", "--port", str(port), "--data-dir", os.path.join(tmp, "data"), "--allow-path", tmp, "--workers", "1"],
                            cwd=SCRIPTS, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        base = f"http://127.0.0.1:{port}/api/"
        for _ in range(50):
            try: urllib.request.urlopen(base + "health", timeout=1); break
            except Exception: time.sleep(0.2)
        r = urllib.request.Request(base + "jobs", data=json.dumps({"source": {"type": "path", "path": p}, "options": {"goal_dims": [0, 1]}}).encode(), headers={"Content-Type": "application/json"}, method="POST")
        jid = json.load(urllib.request.urlopen(r))["job_id"]
        for _ in range(300):
            st = json.load(urllib.request.urlopen(base + "jobs/" + jid))
            if st["state"] in ("done", "error"): break
            time.sleep(0.3)
        assert st["state"] == "done", st
        rep = json.load(urllib.request.urlopen(base + f"jobs/{jid}/report"))
        assert rep["graph"]["stitch"]["necessity"] > 0.5
    finally:
        proc.terminate(); proc.wait(5)


def _run(d, domain="manipulation"):
    ends = np.where(d["terminals"] > 0)[0] + 1
    return engine.analyze({"observations": d["observations"], "actions": d["actions"], "starts": np.r_[0, ends[:-1]], "ends": ends, "meta": d["meta"]}, {"domain": domain})


def test_embodied_teleop():
    """LeRobot-style leader-follower data: absolute joint targets, smooth teleop actions, real-world faults."""
    rep = _run(demos.arm_teleop_dataset(11, 40))
    assert rep["actions"]["kind"] == "absolute" and len(rep["actions"]["absolute_pairs"]) >= 5
    al = rep["dynamics"]["alignment"]
    assert al["best_effect_step"] >= 1, al                      # no false "labels one step late"
    assert rep["integrity"]["penalties"]["misalignment"] == 0
    assert rep["actions"]["binary_dims"] == [5]                 # gripper open/close is not "saturation"
    assert rep["actions"]["saturation"] < 0.3
    I = rep["integrity"]
    assert I["duplicates"] >= 1 and I["idle_head_episodes"] > 0 and I["idle_mid_runs"] >= 2
    assert not rep["traits"]["narrow"]
    # the same actions logged one step late shift the effect step earlier
    d = demos.arm_teleop_dataset(11, 40); a = d["actions"].copy(); ends = np.where(d["terminals"] > 0)[0] + 1
    late = a.copy(); late[1:] = a[:-1]; late[np.r_[0, ends[:-1]]] = a[np.r_[0, ends[:-1]]]
    d["actions"] = late
    assert _run(d)["dynamics"]["alignment"]["best_effect_step"] < al["best_effect_step"]


def test_return_to_rest():
    """Episodes that all return to a rest pose must not be flagged as narrow behaviour."""
    rep = _run(demos.arm_teleop_dataset(11, 40, return_home=True))
    C = rep["coverage"]
    assert C["returns_to_rest"] and C["end_diversity"] < 0.25 and C["task_end_diversity"] > 0.4, C
    assert not rep["traits"]["narrow"] and rep["scores"]["grade"] in ("A", "B")
    narrow = _run(demos.maze_dataset("narrow", 4, 20000), "navigation")   # a genuinely narrow dataset stays narrow
    assert narrow["traits"]["narrow"] and not narrow["coverage"]["returns_to_rest"]


def test_skill_cli(tmp):
    """The agent-facing CLI: analyze -> JSON + Markdown (en / zh), summarize, clean -> re-check."""
    d = demos.arm_teleop_dataset(11, 30); p = os.path.join(tmp, "arm.npz")
    np.savez_compressed(p, observations=d["observations"], actions=d["actions"], terminals=d["terminals"])
    cli = [sys.executable, os.path.join(SCRIPTS, "goalweaver.py")]
    out = os.path.join(tmp, "rep")
    en = subprocess.run(cli + ["analyze", p, "--domain", "manipulation", "-o", out, "--quiet"], capture_output=True, text=True, check=True).stdout
    assert "## Algorithm prescription" in en and "absolute position targets" in en and "duplicate" in en
    js = os.path.join(out, "arm_goalweaver.json"); assert os.path.exists(js)
    zh = subprocess.run(cli + ["summarize", js, "--lang", "zh"], capture_output=True, text=True, check=True).stdout
    assert "## 算法处方" in zh and "绝对位置目标" in zh
    res = subprocess.run(cli + ["clean", p, "--domain", "manipulation", "-o", os.path.join(tmp, "arm_clean.npz"), "--quiet"], capture_output=True, text=True, check=True).stdout
    z = np.load(os.path.join(tmp, "arm_clean.npz"))
    assert z["terminals"].sum() > 0 and "| duplicates | 1 | 0 |" in res, res


def test_js_parity():
    """The browser engine (web_src/src/engine.js, run under Node) reaches the same verdicts as engine.py."""
    import shutil
    if not shutil.which("node"):
        print("    (skipped: node not installed)"); return
    pyd = demos.all_demos(small=True)
    pyd["arm-teleop-home"] = demos.arm_teleop_dataset(11, 40, return_home=True)
    for name, scale in [("arm-teleop", 40 / 60), ("arm-teleop-home", 40 / 60), ("maze-faulty", 1), ("puzzle-play", 40 / 60), ("maze-stitch", 0.5)]:
        js = json.loads(subprocess.run(["node", os.path.join(ROOT, "tests", "js_engine.cjs"), name, str(scale)], capture_output=True, text=True, check=True).stdout)
        d = pyd[name]
        py = _run(d, d["meta"]["domain"])
        assert js["kind"] == py["actions"]["kind"], (name, "kind")
        assert (js["best_effect_step"] == 0) == (py["dynamics"]["alignment"]["best_effect_step"] == 0), (name, "misalignment")
        assert js["narrow"] == py["traits"]["narrow"] and js["stochastic"] == py["traits"]["stochastic"], (name, "traits")
        assert js["returns_to_rest"] == py["coverage"]["returns_to_rest"], (name, "rest")
        assert js["duplicates"] == py["integrity"]["duplicates"] and js["nan_episodes"] == py["integrity"]["nan_episodes"], (name, "integrity")
        assert abs("ABCD".index(js["grade"]) - "ABCD".index(py["scores"]["grade"])) <= 1, (name, js["grade"], py["scores"]["grade"])


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        for name, fn in [("engine archetypes", test_engine_archetypes), ("embodied teleop data", test_embodied_teleop), ("return to rest pose", test_return_to_rest),
                         ("loaders + cleaning", lambda: test_loaders_and_cleaning(tmp)), ("skill CLI", lambda: test_skill_cli(tmp)),
                         ("JS / Python parity", test_js_parity), ("server", lambda: test_server(tmp))]:
            t = time.time(); fn(); print(f"ok  {name}  ({time.time() - t:.1f}s)")
    print("all tests passed")
