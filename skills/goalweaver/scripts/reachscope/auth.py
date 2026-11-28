"""Accounts for the GoalWeaver server (standard library only).

Sign-in methods: email + password, email one-time code (needs SMTP), GitHub OAuth (needs an OAuth app).
Users and sessions live in <data-dir>/users.db (SQLite).  Session tokens are random 32-byte values;
only their SHA-256 is stored.  Passwords use PBKDF2-HMAC-SHA256 with a per-user salt.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import smtplib
import sqlite3
import threading
import time
import urllib.parse
import urllib.request
from email.header import Header
from email.mime.text import MIMEText

EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,255}\.[A-Za-z]{2,}$")
PBKDF2_ROUNDS = 200_000


class AuthError(Exception):
    def __init__(self, msg, code=400):
        super().__init__(msg)
        self.code = code


def _sha(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


class Auth:
    def __init__(self, db_path, mode="optional", signup="auto", admins=(), public_url=None, github=None, smtp=None,
                 session_days=30):
        self.db_path = db_path
        self.mode = mode                      # off | optional | required
        self.admins = {a.strip().lower() for a in admins if a and a.strip()}
        self.public_url = public_url.rstrip("/") if public_url else None
        self.github = github if github and github.get("client_id") and github.get("client_secret") else None
        self.smtp = smtp if smtp and smtp.get("host") else None
        self.signup = signup if signup != "auto" else ("code" if self.smtp else "open")   # open | code | closed
        self.session_days = session_days
        self._lock = threading.Lock()
        self._hits = {}
        with self._db() as c:
            c.executescript("""
            CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE, name TEXT,
              pw_hash TEXT, pw_salt TEXT, github_id TEXT UNIQUE, github_login TEXT, avatar TEXT, role TEXT DEFAULT 'user',
              created REAL, last_login REAL, disabled INTEGER DEFAULT 0);
            CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER, created REAL, expires REAL);
            CREATE TABLE IF NOT EXISTS codes (email TEXT PRIMARY KEY, code_hash TEXT, expires REAL, tries INTEGER DEFAULT 0);
            CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, created REAL, next TEXT);
            """)

    # ------------------------------------------------------------------ helpers
    def _db(self):
        c = sqlite3.connect(self.db_path, timeout=15)
        c.row_factory = sqlite3.Row
        return c

    def methods(self):
        return {"password": True, "email_code": bool(self.smtp), "github": bool(self.github), "signup": self.signup}

    def rate_ok(self, key, limit=8, window=60):
        now = time.time()
        with self._lock:
            arr = [t for t in self._hits.get(key, []) if now - t < window]
            ok = len(arr) < limit
            if ok:
                arr.append(now)
            self._hits[key] = arr
        return ok

    def _role(self, email):
        return "admin" if email and email.lower() in self.admins else "user"

    @staticmethod
    def public(row):
        if row is None:
            return None
        return {"id": row["id"], "email": row["email"], "name": row["name"] or (row["email"] or "").split("@")[0] or row["github_login"],
                "avatar": row["avatar"], "role": row["role"], "github": row["github_login"]}

    @staticmethod
    def _check_email(email):
        email = (email or "").strip().lower()
        if not EMAIL_RE.match(email):
            raise AuthError("邮箱格式不正确")
        return email

    @staticmethod
    def _check_pw(pw):
        if not pw or len(pw) < 8:
            raise AuthError("密码至少 8 位")
        if len(pw) > 200:
            raise AuthError("密码太长")
        return pw

    @staticmethod
    def _hash_pw(pw, salt):
        return hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), PBKDF2_ROUNDS).hex()

    def _user_by_email(self, c, email):
        return c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()

    def _create_user(self, c, email=None, name=None, pw=None, github_id=None, github_login=None, avatar=None):
        salt = secrets.token_hex(16) if pw else None
        cur = c.execute("INSERT INTO users (email, name, pw_hash, pw_salt, github_id, github_login, avatar, role, created) VALUES (?,?,?,?,?,?,?,?,?)",
                        (email, (name or "").strip()[:60] or None, self._hash_pw(pw, salt) if pw else None, salt, github_id, github_login, avatar,
                         self._role(email), time.time()))
        return c.execute("SELECT * FROM users WHERE id=?", (cur.lastrowid,)).fetchone()

    # ------------------------------------------------------------------ email + password
    def register(self, email, password, name=None):
        email, password = self._check_email(email), self._check_pw(password)
        if self.signup == "closed":
            raise AuthError("本站暂不开放注册，请联系管理员开通账号", 403)
        if self.signup == "code":
            raise AuthError("本站要求先用邮箱验证码完成注册，注册后可在账户菜单设置密码", 403)
        with self._db() as c:
            if self._user_by_email(c, email):
                raise AuthError("这个邮箱已经注册，请直接登录")
            return self.public(self._create_user(c, email=email, name=name, pw=password))

    def login_password(self, email, password):
        email = self._check_email(email)
        with self._db() as c:
            row = self._user_by_email(c, email)
            if not row or not row["pw_hash"] or not hmac.compare_digest(row["pw_hash"], self._hash_pw(password or "", row["pw_salt"])):
                raise AuthError("邮箱或密码不正确", 401)
            if row["disabled"]:
                raise AuthError("账号已停用，请联系管理员", 403)
            return self.public(row)

    def set_password(self, user_id, password):
        password = self._check_pw(password)
        salt = secrets.token_hex(16)
        with self._db() as c:
            c.execute("UPDATE users SET pw_hash=?, pw_salt=? WHERE id=?", (self._hash_pw(password, salt), salt, user_id))

    # ------------------------------------------------------------------ email one-time codes
    def send_code(self, email):
        email = self._check_email(email)
        if not self.smtp:
            raise AuthError("服务器没有配置发信邮箱，暂不能用验证码登录", 400)
        with self._db() as c:
            if self.signup == "closed" and not self._user_by_email(c, email):
                raise AuthError("本站暂不开放注册，请联系管理员开通账号", 403)
            code = "%06d" % secrets.randbelow(1_000_000)
            c.execute("INSERT OR REPLACE INTO codes (email, code_hash, expires, tries) VALUES (?,?,?,0)", (email, _sha(email + ":" + code), time.time() + 600))
        body = (f"您好！\n\n您的织径 GoalWeaver 登录验证码是：{code}\n\n10 分钟内有效。如果这不是您本人的操作，请忽略本邮件。\n\n"
                f"类脑决策与具身智能实验室\n西安交通大学 人工智能学院")
        msg = MIMEText(body, "plain", "utf-8")
        msg["Subject"] = Header(f"【织径 GoalWeaver】登录验证码 {code}", "utf-8")
        msg["From"] = self.smtp.get("sender") or self.smtp.get("user")
        msg["To"] = email
        s = self.smtp
        try:
            if s.get("ssl", int(s.get("port", 465)) == 465):
                server = smtplib.SMTP_SSL(s["host"], int(s.get("port", 465)), timeout=20)
            else:
                server = smtplib.SMTP(s["host"], int(s.get("port", 587)), timeout=20)
                server.ehlo()
                if server.has_extn("starttls"):
                    server.starttls()
                    server.ehlo()
            if s.get("user"):
                server.login(s["user"], s.get("password", ""))
            server.sendmail(msg["From"], [email], msg.as_string())
            server.quit()
        except Exception as e:
            raise AuthError("验证码邮件发送失败：" + str(e)[:120], 502)

    def verify_code(self, email, code, name=None):
        email = self._check_email(email)
        with self._db() as c:
            row = c.execute("SELECT * FROM codes WHERE email=?", (email,)).fetchone()
            if not row or row["expires"] < time.time():
                raise AuthError("验证码已过期，请重新获取", 400)
            if row["tries"] >= 5:
                raise AuthError("尝试次数过多，请重新获取验证码", 429)
            if not hmac.compare_digest(row["code_hash"], _sha(email + ":" + str(code or "").strip())):
                c.execute("UPDATE codes SET tries=tries+1 WHERE email=?", (email,))
                raise AuthError("验证码不正确", 401)
            c.execute("DELETE FROM codes WHERE email=?", (email,))
            user = self._user_by_email(c, email)
            if not user:
                if self.signup == "closed":
                    raise AuthError("本站暂不开放注册，请联系管理员开通账号", 403)
                user = self._create_user(c, email=email, name=name)
            if user["disabled"]:
                raise AuthError("账号已停用，请联系管理员", 403)
            return self.public(user)

    # ------------------------------------------------------------------ GitHub OAuth
    def github_authorize_url(self, redirect_uri, next_path="/"):
        if not self.github:
            raise AuthError("服务器没有配置 GitHub 登录", 400)
        state = secrets.token_urlsafe(24)
        with self._db() as c:
            c.execute("DELETE FROM oauth_states WHERE created < ?", (time.time() - 900,))
            c.execute("INSERT INTO oauth_states (state, created, next) VALUES (?,?,?)", (state, time.time(), next_path[:200]))
        q = urllib.parse.urlencode({"client_id": self.github["client_id"], "redirect_uri": redirect_uri, "scope": "read:user user:email",
                                    "state": state, "allow_signup": "true"})
        return "https://github.com/login/oauth/authorize?" + q

    def github_callback(self, code, state, redirect_uri):
        if not self.github:
            raise AuthError("服务器没有配置 GitHub 登录", 400)
        with self._db() as c:
            st = c.execute("SELECT * FROM oauth_states WHERE state=?", (state or "",)).fetchone()
            c.execute("DELETE FROM oauth_states WHERE state=?", (state or "",))
        if not st or st["created"] < time.time() - 900:
            raise AuthError("登录请求已失效，请重新点击 GitHub 登录", 400)
        data = urllib.parse.urlencode({"client_id": self.github["client_id"], "client_secret": self.github["client_secret"],
                                       "code": code, "redirect_uri": redirect_uri}).encode()
        tok = self._http("https://github.com/login/oauth/access_token", data=data)
        access = tok.get("access_token")
        if not access:
            raise AuthError("GitHub 授权失败：" + str(tok.get("error_description") or tok.get("error") or "未知错误"), 400)
        gu = self._http("https://api.github.com/user", token=access)
        email = (gu.get("email") or "").lower() or None
        try:
            for e in self._http("https://api.github.com/user/emails", token=access) or []:
                if e.get("primary") and e.get("verified"):
                    email = e["email"].lower()
        except Exception:
            pass
        gid = str(gu.get("id"))
        with self._db() as c:
            user = c.execute("SELECT * FROM users WHERE github_id=?", (gid,)).fetchone()
            if not user and email:
                user = self._user_by_email(c, email)
                if user:
                    c.execute("UPDATE users SET github_id=?, github_login=?, avatar=COALESCE(avatar, ?) WHERE id=?", (gid, gu.get("login"), gu.get("avatar_url"), user["id"]))
                    user = c.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone()
            if not user:
                if self.signup == "closed":
                    raise AuthError("本站暂不开放注册，请联系管理员开通账号", 403)
                user = self._create_user(c, email=email, name=gu.get("name") or gu.get("login"), github_id=gid,
                                         github_login=gu.get("login"), avatar=gu.get("avatar_url"))
            if user["disabled"]:
                raise AuthError("账号已停用，请联系管理员", 403)
        return self.public(user), (st["next"] or "/")

    @staticmethod
    def _http(url, data=None, token=None):
        req = urllib.request.Request(url, data=data, headers={"Accept": "application/json", "User-Agent": "GoalWeaver"})
        if token:
            req.add_header("Authorization", "Bearer " + token)
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read().decode("utf-8") or "{}")

    # ------------------------------------------------------------------ sessions
    def create_session(self, user_id):
        token = secrets.token_urlsafe(32)
        now = time.time()
        with self._db() as c:
            c.execute("INSERT INTO sessions (token_hash, user_id, created, expires) VALUES (?,?,?,?)", (_sha(token), user_id, now, now + self.session_days * 86400))
            c.execute("UPDATE users SET last_login=? WHERE id=?", (now, user_id))
            c.execute("DELETE FROM sessions WHERE expires < ?", (now,))
        return token

    def user_for_token(self, token):
        if not token:
            return None
        with self._db() as c:
            row = c.execute("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>? AND u.disabled=0",
                            (_sha(token), time.time())).fetchone()
        return self.public(row)

    def logout(self, token):
        if token:
            with self._db() as c:
                c.execute("DELETE FROM sessions WHERE token_hash=?", (_sha(token),))

    def list_users(self):
        with self._db() as c:
            rows = c.execute("SELECT * FROM users ORDER BY created DESC LIMIT 500").fetchall()
        return [dict(self.public(r), created=r["created"], last_login=r["last_login"], disabled=bool(r["disabled"])) for r in rows]

    def admin_set(self, user_id, disabled=None, role=None):
        with self._db() as c:
            if disabled is not None:
                c.execute("UPDATE users SET disabled=? WHERE id=?", (1 if disabled else 0, user_id))
            if role in ("user", "admin"):
                c.execute("UPDATE users SET role=? WHERE id=?", (role, user_id))
