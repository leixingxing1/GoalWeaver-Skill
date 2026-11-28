"""ReachScope web + API server (Python standard library + numpy only).

One worker process per GPU (CUDA_VISIBLE_DEVICES is pinned before torch is imported),
or N CPU workers.  Jobs live on disk under <data-dir>/jobs/<id>/ so status survives restarts.
"""
from __future__ import annotations

import importlib.util
import json
import multiprocessing as mp
import os
import re
import shutil
import subprocess
import threading
import time
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlparse

import numpy as np

from . import engine, loaders
from .auth import Auth, AuthError
from http.cookies import SimpleCookie

VERSION = "2.0.0"
COOKIE = "gw_session"
HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web", "index.html")
JID = re.compile(r"^[a-f0-9]{12}$")
UPID = re.compile(r"^[a-f0-9]{16}$")
CLEAN_FILE = re.compile(r"^cleaned_\d+\.npz$")


def _atomic_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    os.replace(tmp, path)


def _safe_name(name):
    base = os.path.basename(name or "data")
    base = re.sub(r"[^\w.\-]+", "_", base)[:120]
    return base or "data"


class Store:
    def __init__(self, root):
        self.root = os.path.abspath(root)
        self.uploads = os.path.join(self.root, "uploads")
        self.jobs = os.path.join(self.root, "jobs")
        self.cache = os.path.join(self.root, "cache")
        for d in (self.uploads, self.jobs, self.cache):
            os.makedirs(d, exist_ok=True)
        self._lock = threading.Lock()

    def job_dir(self, jid):
        if not JID.match(jid or ""):
            raise KeyError("无效的任务编号")
        d = os.path.join(self.jobs, jid)
        if not os.path.isdir(d):
            raise KeyError("任务不存在")
        return d

    def status(self, jid):
        with open(os.path.join(self.job_dir(jid), "status.json"), encoding="utf-8") as f:
            return json.load(f)

    def set_status(self, jid, **kw):
        path = os.path.join(self.jobs, jid, "status.json")
        try:
            with open(path, encoding="utf-8") as f:
                st = json.load(f)
        except (OSError, ValueError):
            st = {}
        st.update(kw)
        st["updated"] = time.time()
        _atomic_json(path, st)

    def upload_path(self, upload_id):
        if not UPID.match(upload_id or ""):
            raise KeyError("无效的上传编号")
        for f in os.listdir(self.uploads):
            if f.startswith(upload_id + "__"):
                return os.path.join(self.uploads, f)
        raise KeyError("上传的文件不存在或已过期")


def resolve_source(store: Store, src: dict, allow_prefix: str | None, user=None, check=False) -> str:
    t = (src or {}).get("type")
    if t == "upload":
        p = store.upload_path(src.get("upload_id"))
        if check:
            own = p.split("__", 1)[0] + ".owner"
            owner = open(own).read().strip() if os.path.exists(own) else ""
            if owner and not (user and (str(user["id"]) == owner or user.get("role") == "admin")):
                raise PermissionError("这个文件属于其他用户")
        return p
    if t == "path":
        if not allow_prefix:
            raise PermissionError("服务器未开启路径访问（启动时加 --allow-path 目录）")
        p = os.path.realpath(src.get("path") or "")
        if not (p == allow_prefix or p.startswith(allow_prefix.rstrip(os.sep) + os.sep)):
            raise PermissionError("只允许访问 " + allow_prefix + " 下的文件")
        if not os.path.exists(p):
            raise FileNotFoundError("服务器上没有这个路径")
        return p
    if t == "hf":
        return loaders.fetch_hf(src.get("repo_id", "").strip(), os.path.join(store.cache, "hf"), src.get("revision"))
    if t == "job_file":
        d = store.job_dir(src.get("job_id"))
        if check:
            with open(os.path.join(d, "request.json"), encoding="utf-8") as f:
                owner = json.load(f).get("owner")
            if owner is not None and not (user and (user["id"] == owner or user.get("role") == "admin")):
                raise PermissionError("这个任务属于其他用户")
        f = src.get("file") or ""
        if not CLEAN_FILE.match(f) or not os.path.exists(os.path.join(d, f)):
            raise FileNotFoundError("找不到清洗后的文件")
        return os.path.join(d, f)
    raise ValueError("未知的数据来源")


# ----------------------------------------------------------------------------- worker processes

def run_job(store: Store, jid: str, gpu, allow_prefix):
    d = os.path.join(store.jobs, jid)
    with open(os.path.join(d, "request.json"), encoding="utf-8") as f:
        req = json.load(f)

    def prog(frac, stage, msg=""):
        store.set_status(jid, state="running", progress=round(float(frac), 4), stage=stage, message=msg, gpu=gpu)

    try:
        prog(0.01, "read", "定位数据")
        path = resolve_source(store, req.get("source"), allow_prefix)
        data = loaders.load(path, req.get("spec") or {}, progress=lambda f, s, m="": prog(0.02 + 0.12 * f, s, m), workdir=store.cache)
        data["name"] = re.sub(r"^[a-f0-9]{16}__", "", str(data.get("name", "dataset")))
        deep = bool(req.get("deep"))
        hi = 0.78 if deep else 0.97
        rep = engine.analyze(loaders.to_engine(data), req.get("options") or {},
                             progress=lambda f, s, m="": prog(0.15 + (hi - 0.15) * f, s, m))
        ds = rep["dataset"]
        ds["sampled"] = data.get("sampled")
        ds["format"] = data["meta"].get("format")
        ds["notes"] = list(data["meta"].get("notes") or []) + list(ds.get("notes") or [])
        if data["meta"].get("state_dims"):
            ds["state_dims"] = data["meta"]["state_dims"]
        if data["meta"].get("tasks"):
            ds["tasks"] = data["meta"]["tasks"]
        prog(hi, "report", "保存中间结果")
        np.save(os.path.join(d, "obs.npy"), data["observations"])
        if data.get("actions") is not None:
            np.save(os.path.join(d, "act.npy"), data["actions"])
        np.save(os.path.join(d, "starts.npy"), np.asarray(data["starts"]))
        np.save(os.path.join(d, "ends.npy"), np.asarray(data["ends"]))
        if data.get("extras"):
            np.savez(os.path.join(d, "extras.npz"), **data["extras"])
        if deep:
            try:
                from . import gpu as G
                if G.available() is None:
                    raise RuntimeError("服务器没有安装 PyTorch（pip install torch）")
                rep["deep"] = G.deep_check(data, progress=lambda f, s, m="": prog(hi + (0.99 - hi) * f, "deep", m))
            except Exception as e:  # deep check must never sink the whole job
                rep["deep"] = {"error": str(e)}
        _atomic_json(os.path.join(d, "report.json"), rep)
        store.set_status(jid, state="done", progress=1.0, stage="done", message="完成", finished=time.time())
    except Exception as e:
        store.set_status(jid, state="error", error=str(e), trace=traceback.format_exc()[-3000:])


def worker_main(slot, gpu, queue, root, allow_prefix):
    if gpu is not None:
        os.environ["CUDA_VISIBLE_DEVICES"] = str(gpu)
    store = Store(root)
    while True:
        jid = queue.get()
        if jid is None:
            return
        run_job(store, jid, gpu, allow_prefix)


# ----------------------------------------------------------------------------- environment info

def detect_gpus():
    exe = shutil.which("nvidia-smi")
    if not exe:
        return []
    try:
        out = subprocess.run([exe, "--query-gpu=index,name,memory.total", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=10).stdout
    except Exception:
        return []
    gpus = []
    for line in out.strip().splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) >= 3 and parts[0].isdigit():
            gpus.append({"id": int(parts[0]), "name": parts[1], "mem_gb": round(float(parts[2]) / 1024, 1)})
    return gpus


def has(mod):
    return importlib.util.find_spec(mod) is not None


# ----------------------------------------------------------------------------- HTTP

class App:
    def __init__(self, data_dir, gpus, workers, token, allow_prefix, max_upload_gb, verbose, accounts=None):
        self.store = Store(data_dir)
        acc = dict(accounts or {})
        self.auth_mode = acc.get("mode", "optional")
        self.auth = None if self.auth_mode == "off" else Auth(os.path.join(self.store.root, "users.db"), mode=self.auth_mode,
                                                             signup=acc.get("signup", "auto"), admins=acc.get("admins") or [],
                                                             public_url=acc.get("public_url"), github=acc.get("github"), smtp=acc.get("smtp"))
        self.public_url = (acc.get("public_url") or "").rstrip("/") or None
        self.token = token or None
        self.allow_prefix = os.path.realpath(allow_prefix) if allow_prefix else None
        self.max_upload = int(max_upload_gb * (1 << 30))
        self.verbose = verbose
        all_gpus = detect_gpus()
        if gpus == "all":
            self.gpus = all_gpus
        elif gpus:
            ids = [int(x) for x in str(gpus).split(",") if x.strip() != ""]
            known = {g["id"]: g for g in all_gpus}
            self.gpus = [known.get(i, {"id": i, "name": "GPU %d" % i, "mem_gb": None}) for i in ids]
        else:
            self.gpus = []
        self.n_workers = len(self.gpus) if self.gpus else max(1, int(workers))
        self.torch = has("torch")
        self.queue = mp.get_context("spawn").Queue()
        self.procs = []
        self._report_cache = {}
        self._mark_stale()

    def _mark_stale(self):
        for jid in os.listdir(self.store.jobs):
            try:
                st = self.store.status(jid)
            except Exception:
                continue
            if st.get("state") in ("queued", "running"):
                self.store.set_status(jid, state="error", error="服务重启，任务中断，请重新提交")

    def start_workers(self):
        ctx = mp.get_context("spawn")
        slots = [g["id"] for g in self.gpus] if self.gpus else [None] * self.n_workers
        for i, gpu in enumerate(slots):
            p = ctx.Process(target=worker_main, args=(i, gpu, self.queue, self.store.root, self.allow_prefix), daemon=True)
            p.start()
            self.procs.append(p)

    def stop_workers(self):
        for _ in self.procs:
            self.queue.put(None)
        for p in self.procs:
            p.join(timeout=3)

    def health(self):
        fm = ["npz", "zip(npy)", "csv", "json"]
        if has("h5py"):
            fm.append("hdf5")
        if has("pandas") and has("pyarrow"):
            fm.append("lerobot")
        if has("huggingface_hub"):
            fm.append("huggingface")
        return {"service": "reachscope", "version": VERSION, "engine": engine.ENGINE_VERSION, "gpus": self.gpus,
                "workers": self.n_workers, "torch": self.torch, "deep": bool(self.torch), "formats": fm,
                "allow_paths": bool(self.allow_prefix), "auth": bool(self.token), "token": bool(self.token),
                "accounts": None if not self.auth else {"mode": self.auth_mode, "methods": self.auth.methods()}}

    def submit(self, body, user=None):
        jid = uuid.uuid4().hex[:12]
        d = os.path.join(self.store.jobs, jid)
        os.makedirs(d)
        if not isinstance(body.get("source"), dict):
            raise ValueError("缺少数据来源")
        _atomic_json(os.path.join(d, "request.json"), {"source": body.get("source"), "spec": body.get("spec") or {},
                                                       "options": body.get("options") or {}, "deep": bool(body.get("deep")),
                                                       "owner": user["id"] if user else None})
        self.store.set_status(jid, state="queued", progress=0, stage="queued", message="排队中", created=time.time(),
                              source=body.get("source"), deep=bool(body.get("deep")), owner=user["id"] if user else None,
                              name=body.get("name") or "")
        self.queue.put(jid)
        return jid

    def report(self, jid):
        d = self.store.job_dir(jid)
        path = os.path.join(d, "report.json")
        mt = os.path.getmtime(path)
        hit = self._report_cache.get(jid)
        if hit and hit[0] == mt:
            return hit[1]
        with open(path, encoding="utf-8") as f:
            rep = json.load(f)
        self._report_cache[jid] = (mt, rep)
        if len(self._report_cache) > 16:
            self._report_cache.pop(next(iter(self._report_cache)))
        return rep

    def cached_data(self, jid, mmap=True):
        d = self.store.job_dir(jid)
        mode = "r" if mmap else None
        data = {"observations": np.load(os.path.join(d, "obs.npy"), mmap_mode=mode),
                "starts": np.load(os.path.join(d, "starts.npy")), "ends": np.load(os.path.join(d, "ends.npy")),
                "actions": np.load(os.path.join(d, "act.npy"), mmap_mode=mode) if os.path.exists(os.path.join(d, "act.npy")) else None}
        ex = os.path.join(d, "extras.npz")
        data["extras"] = dict(np.load(ex)) if (not mmap and os.path.exists(ex)) else {}
        return data

    def clean(self, jid, segments):
        d = self.store.job_dir(jid)
        data = self.cached_data(jid, mmap=False)
        n = len(data["observations"])
        segs = []
        for s in segments:
            a, b = int(s[0]), int(s[1])
            if not (0 <= a < b <= n):
                raise ValueError("清洗区间越界")
            segs.append((a, b))
        k = len([f for f in os.listdir(d) if CLEAN_FILE.match(f)]) + 1
        fname = "cleaned_%d.npz" % k
        stats = loaders.save_npz(os.path.join(d, fname), data, segs)
        return {"file": fname, "url": "api/jobs/%s/files/%s" % (jid, fname), "stats": stats}


def make_handler(app: App):
    class H(BaseHTTPRequestHandler):
        server_version = "ReachScope/" + VERSION
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *args):
            if app.verbose:
                super().log_message(fmt, *args)

        def _send(self, code, body: bytes, ctype="application/json; charset=utf-8", extra=None):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _json(self, code, obj):
            self._send(code, json.dumps(obj, ensure_ascii=False, allow_nan=False, default=_jdefault).encode("utf-8"))

        def _err(self, code, msg):
            self._json(code, {"error": msg})

        def _authed(self, q):
            if not app.token:
                return True
            tok = self.headers.get("X-RS-Token") or (q.get("token") or [None])[0]
            return tok == app.token

        def _sess(self):
            c = SimpleCookie(self.headers.get("Cookie") or "")
            return c[COOKIE].value if COOKIE in c else None

        def _user(self, q):
            if app.token and (self.headers.get("X-RS-Token") or (q.get("token") or [None])[0]) == app.token:
                return {"id": 0, "role": "admin", "name": "api", "email": None}
            return app.auth.user_for_token(self._sess()) if app.auth else None

        def _ip(self):
            return (self.headers.get("X-Forwarded-For") or self.client_address[0]).split(",")[0].strip()

        def _secure(self):
            return (app.public_url or "").startswith("https://") or self.headers.get("X-Forwarded-Proto") == "https"

        def _base(self):
            if app.public_url:
                return app.public_url
            proto = self.headers.get("X-Forwarded-Proto") or "http"
            return proto + "://" + (self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or "localhost")

        def _set_cookie(self, token, clear=False):
            v = "%s=%s; Path=/; HttpOnly; SameSite=Lax; Max-Age=%d" % (COOKIE, "" if clear else token, 0 if clear else 30 * 86400)
            return v + ("; Secure" if self._secure() else "")

        def _login_ok(self, user):
            tok = app.auth.create_session(user["id"])
            body = json.dumps({"user": user}, ensure_ascii=False).encode("utf-8")
            return self._send(200, body, extra={"Set-Cookie": self._set_cookie(tok)})

        def _auth_route(self, method, parts, q):
            if not app.auth:
                return self._err(404, "这台服务器没有开启账号功能")
            a = app.auth
            sub = "/".join(parts[1:])
            if sub == "me":
                return self._json(200, {"mode": app.auth_mode, "methods": a.methods(), "user": self._user(q)})
            if method == "GET" and sub == "github/login":
                nxt = (q.get("next") or ["#check"])[0]
                url = a.github_authorize_url(self._base() + "/api/auth/github/callback", nxt if nxt.startswith("#") else "#check")
                return self._send(302, b"", extra={"Location": url})
            if method == "GET" and sub == "github/callback":
                try:
                    user, nxt = a.github_callback((q.get("code") or [""])[0], (q.get("state") or [""])[0], self._base() + "/api/auth/github/callback")
                except AuthError as e:
                    return self._send(302, b"", extra={"Location": (app.public_url or "") + "/#login-error=" + quote(str(e))})
                tok = a.create_session(user["id"])
                return self._send(302, b"", extra={"Location": (app.public_url or "") + "/" + nxt, "Set-Cookie": self._set_cookie(tok)})
            if method != "POST":
                return self._err(405, "method not allowed")
            if not a.rate_ok(self._ip() + ":" + sub, limit=10, window=60):
                return self._err(429, "操作太频繁，请一分钟后再试")
            body = self._body(1 << 16)
            if sub == "register":
                return self._login_ok(a.register(body.get("email"), body.get("password"), body.get("name")))
            if sub == "login":
                return self._login_ok(a.login_password(body.get("email"), body.get("password")))
            if sub == "email/send":
                a.send_code(body.get("email"))
                return self._json(200, {"sent": True})
            if sub == "email/verify":
                return self._login_ok(a.verify_code(body.get("email"), body.get("code"), body.get("name")))
            if sub == "logout":
                a.logout(self._sess())
                return self._send(200, b'{"ok":true}', extra={"Set-Cookie": self._set_cookie("", clear=True)})
            if sub == "password":
                u = self._user(q)
                if not u or not u.get("id"):
                    return self._err(401, "请先登录")
                a.set_password(u["id"], body.get("password"))
                return self._json(200, {"ok": True})
            return self._err(404, "not found")

        def _owns(self, user, jid):
            with open(os.path.join(app.store.job_dir(jid), "request.json"), encoding="utf-8") as f:
                owner = json.load(f).get("owner")
            if owner is None or (user and (user.get("role") == "admin" or user["id"] == owner)):
                return True
            raise PermissionError("这个任务属于其他用户")

        def _body(self, limit=64 << 20):
            n = int(self.headers.get("Content-Length") or 0)
            if n > limit:
                raise ValueError("请求体太大")
            raw = self.rfile.read(n) if n else b""
            return json.loads(raw.decode("utf-8") or "{}")

        def _route(self, method):
            u = urlparse(self.path)
            path = u.path.rstrip("/") or "/"
            q = parse_qs(u.query)
            try:
                if method in ("GET", "HEAD") and path in ("/", "/index.html"):
                    with open(WEB, "rb") as f:
                        return self._send(200, f.read(), "text/html; charset=utf-8")
                if path == "/api/health":
                    return self._json(200, app.health())
                if not path.startswith("/api/"):
                    return self._err(404, "not found")
                parts = path.split("/")[2:]
                if parts and parts[0] == "auth":
                    return self._auth_route(method, parts, q)
                user = self._user(q)
                if app.auth_mode == "required" and not user:
                    return self._err(401, "请先登录")
                if app.auth_mode == "off" and not self._authed(q):
                    return self._err(401, "需要访问口令")
                if parts[:1] == ["admin"]:
                    if not user or user.get("role") != "admin":
                        return self._err(403, "需要管理员权限")
                    if parts == ["admin", "users"] and method == "GET":
                        return self._json(200, {"users": app.auth.list_users() if app.auth else []})
                    if parts == ["admin", "users"] and method == "POST":
                        b = self._body()
                        app.auth.admin_set(int(b.get("id")), b.get("disabled"), b.get("role"))
                        return self._json(200, {"ok": True})
                    return self._err(404, "not found")
                if method == "PUT" and parts == ["upload"]:
                    return self._upload(q, user)
                if method == "POST" and parts == ["inspect"]:
                    body = self._body()
                    src = body.get("source") or {"type": "upload", "upload_id": body.get("upload_id")}
                    p = resolve_source(app.store, src, app.allow_prefix, user, check=True)
                    out = loaders.inspect(p, workdir=app.store.cache)
                    out["name"] = re.sub(r"^[a-f0-9]{16}__", "", str(out.get("name", "")))
                    return self._json(200, out)
                if parts == ["jobs"]:
                    if method == "POST":
                        body = self._body()
                        resolve_source(app.store, body.get("source"), app.allow_prefix, user, check=True) if (body.get("source") or {}).get("type") in ("upload", "job_file") else None
                        return self._json(200, {"job_id": app.submit(body, user)})
                    if method == "GET":
                        jobs = []
                        if user:
                            for jid in sorted(os.listdir(app.store.jobs), key=lambda j: -os.path.getmtime(os.path.join(app.store.jobs, j)))[:300]:
                                try:
                                    st = app.store.status(jid)
                                except Exception:
                                    continue
                                if user.get("role") != "admin" and st.get("owner") != user["id"]:
                                    continue
                                jobs.append({"job_id": jid, "state": st.get("state"), "created": st.get("created"), "source": st.get("source"),
                                             "name": st.get("name"), "deep": st.get("deep")})
                                if len(jobs) >= 100:
                                    break
                        return self._json(200, {"jobs": jobs})
                if len(parts) >= 2 and parts[0] == "jobs":
                    jid = parts[1]
                    self._owns(user, jid)
                    if len(parts) == 2 and method == "GET":
                        st = app.store.status(jid)
                        st.pop("trace", None)
                        return self._json(200, st)
                    if len(parts) == 2 and method == "DELETE":
                        shutil.rmtree(app.store.job_dir(jid), ignore_errors=True)
                        return self._json(200, {"deleted": jid})
                    if parts[2:] == ["report"]:
                        return self._json(200, app.report(jid))
                    if len(parts) == 4 and parts[2] == "episode":
                        rep = app.report(jid)
                        data = app.cached_data(jid)
                        e = int(parts[3])
                        if not 0 <= e < len(data["starts"]):
                            return self._err(404, "没有这条 episode")
                        return self._json(200, loaders.episode_detail(data, rep, e))
                    if parts[2:] == ["clean"] and method == "POST":
                        body = self._body()
                        return self._json(200, app.clean(jid, body.get("segments") or []))
                    if len(parts) == 4 and parts[2] == "files":
                        f = parts[3]
                        if not CLEAN_FILE.match(f):
                            return self._err(404, "没有这个文件")
                        return self._file(os.path.join(app.store.job_dir(jid), f), f)
                return self._err(404, "not found")
            except KeyError as e:
                return self._err(404, str(e).strip("'\""))
            except PermissionError as e:
                return self._err(403, str(e))
            except AuthError as e:
                return self._err(e.code, str(e))
            except (ValueError, loaders.LoadError, FileNotFoundError) as e:
                return self._err(400, str(e))
            except Exception as e:  # pragma: no cover
                traceback.print_exc()
                return self._err(500, "服务器内部错误：" + str(e))

        def _upload(self, q, user=None):
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0:
                return self._err(411, "需要 Content-Length")
            if n > app.max_upload:
                return self._err(413, "文件超过上传上限 %.0f GB" % (app.max_upload / (1 << 30)))
            name = _safe_name((q.get("name") or ["data"])[0])
            uid = uuid.uuid4().hex[:16]
            path = os.path.join(app.store.uploads, uid + "__" + name)
            left = n
            with open(path, "wb") as f:
                while left > 0:
                    chunk = self.rfile.read(min(left, 4 << 20))
                    if not chunk:
                        break
                    f.write(chunk)
                    left -= len(chunk)
            if left:
                os.remove(path)
                return self._err(400, "上传不完整")
            if user and user.get("id"):
                with open(os.path.join(app.store.uploads, uid + ".owner"), "w") as f:
                    f.write(str(user["id"]))
            return self._json(200, {"upload_id": uid, "size": n, "name": name})

        def _file(self, path, name):
            size = os.path.getsize(path)
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + quote(name))
            self.end_headers()
            with open(path, "rb") as f:
                shutil.copyfileobj(f, self.wfile, 4 << 20)

        def do_GET(self):
            self._route("GET")

        def do_HEAD(self):
            self._route("HEAD")

        def do_POST(self):
            self._route("POST")

        def do_PUT(self):
            self._route("PUT")

        def do_DELETE(self):
            self._route("DELETE")

    return H


def _jdefault(o):
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating,)):
        return float(o) if np.isfinite(o) else None
    if isinstance(o, np.ndarray):
        return o.tolist()
    return str(o)


def serve(host="127.0.0.1", port=8765, data_dir="./reachscope_data", gpus=None, workers=2, token=None,
          allow_path=None, max_upload_gb=50.0, verbose=False, accounts=None):
    app = App(data_dir, gpus, workers, token, allow_path, max_upload_gb, verbose, accounts)
    app.start_workers()
    httpd = ThreadingHTTPServer((host, port), make_handler(app))
    httpd.daemon_threads = True
    h = app.health()
    print("织径 GoalWeaver %s 已启动：http://%s:%d" % (VERSION, host if host not in ("0.0.0.0", "") else "<服务器IP>", port))
    if app.auth:
        m = app.auth.methods()
        print("  账号：%s 模式；注册策略 %s；登录方式：邮箱密码%s%s；管理员 %s" % (app.auth_mode, m["signup"], "、邮箱验证码" if m["email_code"] else "",
              "、GitHub" if m["github"] else "", "、".join(sorted(app.auth.admins)) or "未设置"))
    else:
        print("  账号：已关闭（--auth off）")
    print("  数据目录：%s" % app.store.root)
    print("  并行任务：%d（%s）" % (app.n_workers, "GPU " + ",".join(str(g["id"]) for g in app.gpus) if app.gpus else "CPU"))
    print("  深度体检：%s；支持格式：%s" % ("可用（PyTorch）" if h["deep"] else "不可用（未安装 PyTorch）", "、".join(h["formats"])))
    if host not in ("127.0.0.1", "localhost") and (not app.auth or app.auth_mode == "optional") and not token:
        print("  提醒：服务对外开放，访客无需登录即可上传数据。若只给实验室成员使用，请加 --auth required。")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n正在停止……")
    finally:
        httpd.server_close()
        app.stop_workers()
