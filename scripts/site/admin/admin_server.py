#!/usr/bin/env python3
"""The private admin dashboard of quant.hfthnu.com: one password, behind nginx at /admin/.

Serves the page (static/), and, after login, the snapshot that collect.py writes, and the readers'
answers from the account service in Singapore (passed on, not kept). It reads nothing else: no
database, no log, no docker. Listens on 127.0.0.1 only; nginx forwards
https://quant.hfthnu.com/admin/ to it (README.md).

    admin_server.py set-password        # asks for the password twice, stores a salted PBKDF2 hash
    admin_server.py serve               # what systemd runs

Login: one account. A session is a random token in an HttpOnly, Secure, SameSite=Strict cookie,
valid 7 days, kept in memory (a restart logs you out). Five wrong passwords from one address within
15 minutes lock that address out for 15 minutes; 30 wrong ones in an hour lock everybody out for
the rest of that hour. Lockouts are posted to the Feishu group of the subscription service.

Standard library only (the server has plain Python 3.12).
"""
from __future__ import annotations

import argparse
import base64
import getpass
import hashlib
import hmac
import json
import mimetypes
import os
import secrets
import sys
import threading
import time
import urllib.error
import urllib.request
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, List, Optional, Tuple

HERE = Path(__file__).resolve().parent
STATIC = HERE / "static"
HOME = Path.home()
PREFIX = "/admin"
COOKIE = "iqf_admin"
SESSION_SECONDS = 7 * 24 * 3600
FAIL_WINDOW = 15 * 60
FAIL_PER_ADDRESS = 5
FAIL_GLOBAL_WINDOW = 3600
FAIL_GLOBAL = 30
PBKDF2_ROUNDS = 600_000  # OWASP 2023 for PBKDF2-HMAC-SHA256
MAX_BODY = 4096

DEFAULTS = {
    "HOST": "127.0.0.1",
    "PORT": "8733",
    "DATA_DIR": str(HOME / "admin-dash" / "data"),
    "PASSWORD_HASH": "",
    "SECURE_COOKIE": "1",  # 0 only for a local preview over plain http
    # Lockout notices go to the subscription service's Feishu group: only these two keys are read.
    "FEISHU_FROM": str(HOME / "subscribe" / "config.env"),
    # The readers' answers and requests (the lower half of the 读者 tab) come from the account service in
    # Singapore, asked with the dashboard key on every look and passed on to the page; never written to disk here.
    "ACCOUNT_READERS_URL": "https://account.hfthnu.com/account/api/admin/readers",
    # A file holding only the key (mode 600), the same key as FPR_ACCOUNT_DASHBOARD_KEY on the account service.
    "DASHBOARD_KEY_FILE": str(HOME / "admin-dash" / "dashboard.key"),
    # Each account's downloads and reads of the sell-side reports and reproduction code today (12-31),
    # from the MCP service on this server (agent/file-quota.mjs); nginx does not forward this address.
    "FILES_QUOTA_URL": "http://127.0.0.1:8732/files-quota/today",
}


def read_env(path: Path) -> Dict[str, str]:
    out: Dict[str, str] = {}
    if not path.exists():
        return out
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        v = v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
            v = v[1:-1]
        out[k.strip()] = v
    return out


def load_config(path: str) -> Dict[str, str]:
    cfg = dict(DEFAULTS)
    cfg.update(read_env(Path(path)))
    return cfg


# ---------------------------------------------------------------- readers


def dashboard_key(cfg: Dict[str, str]) -> str:
    try:
        return Path(cfg.get("DASHBOARD_KEY_FILE", "")).read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def fetch_files_today(cfg: Dict[str, str]) -> Optional[dict]:
    """{"day", "accounts": {id: {"downloads", "reads"}}} from the MCP service, or None (older service, not running)."""
    url = cfg.get("FILES_QUOTA_URL", "")
    if not url:
        return None
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "iqf-admin"}), timeout=3) as r:
            data = json.loads(r.read(4 * 1024 * 1024))
        return data if isinstance(data, dict) and isinstance(data.get("accounts"), dict) else None
    except (OSError, ValueError):
        return None


def fetch_readers(cfg: Dict[str, str]) -> Tuple[int, bytes]:
    """The account service's reader summary, with today's downloads and reads of each account added
    as "files_today" when the MCP service on this server answers. (status, JSON body)."""
    status, body = fetch_account_readers(cfg)
    if status != 200:
        return status, body
    files = fetch_files_today(cfg)
    if files is None:
        return status, body
    try:
        data = json.loads(body)
    except ValueError:
        return status, body
    data["files_today"] = files
    return status, json.dumps(data, ensure_ascii=False).encode()


def fetch_account_readers(cfg: Dict[str, str]) -> Tuple[int, bytes]:
    """The account service's reader summary, as it answered. (status, JSON body)."""
    key = dashboard_key(cfg)
    if len(key) < 32:
        return 503, json.dumps({"error": "no_key"}).encode()
    req = urllib.request.Request(cfg["ACCOUNT_READERS_URL"], headers={"X-Dashboard-Key": key, "Accept": "application/json",
                                                                       "User-Agent": "iqf-admin"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, r.read(8 * 1024 * 1024)
    except urllib.error.HTTPError as e:
        try:
            error = json.loads(e.read(4096) or b"{}").get("error") or f"http_{e.code}"
        except ValueError:
            error = f"http_{e.code}"
        return 502, json.dumps({"error": error}).encode()
    except (OSError, ValueError):
        return 502, json.dumps({"error": "unreachable"}).encode()


# ---------------------------------------------------------------- password


def hash_password(password: str, salt: Optional[bytes] = None, rounds: int = PBKDF2_ROUNDS) -> str:
    """PBKDF2-HMAC-SHA256 (works on every Python build; hashlib.scrypt is missing where Python
    is linked against LibreSSL)."""
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, rounds)
    return f"pbkdf2_sha256${rounds}${base64.b64encode(salt).decode()}${base64.b64encode(digest).decode()}"


def check_password(password: str, stored: str) -> bool:
    try:
        kind, rounds, salt, digest = stored.split("$")
        if kind != "pbkdf2_sha256":
            return False
        got = hashlib.pbkdf2_hmac("sha256", password.encode(), base64.b64decode(salt), int(rounds))
        return hmac.compare_digest(got, base64.b64decode(digest))
    except (ValueError, TypeError):
        return False


def set_password(config_path: Path) -> int:
    first = getpass.getpass("新密码（至少 12 位）：")
    if len(first) < 12:
        print("太短了：至少 12 位。", file=sys.stderr)
        return 1
    if getpass.getpass("再输一次：") != first:
        print("两次不一样，没有保存。", file=sys.stderr)
        return 1
    lines = config_path.read_text(encoding="utf-8").splitlines() if config_path.exists() else []
    lines = [l for l in lines if not l.strip().startswith("PASSWORD_HASH=")]
    lines.append("PASSWORD_HASH=" + hash_password(first))
    config_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = config_path.with_suffix(".tmp")
    tmp.write_text("\n".join(lines) + "\n", encoding="utf-8")
    os.chmod(tmp, 0o600)
    os.replace(tmp, config_path)
    print(f"已保存到 {config_path}。重启服务后生效：sudo systemctl restart iqf-admin")
    return 0


# ---------------------------------------------------------------- sessions and lockouts


class Sessions:
    def __init__(self) -> None:
        self._tokens: Dict[str, float] = {}
        self._lock = threading.Lock()

    def new(self) -> str:
        token = secrets.token_urlsafe(32)
        with self._lock:
            now = time.time()
            self._tokens = {t: exp for t, exp in self._tokens.items() if exp > now}
            self._tokens[token] = now + SESSION_SECONDS
        return token

    def valid(self, token: Optional[str]) -> bool:
        if not token:
            return False
        with self._lock:
            exp = self._tokens.get(token)
            return bool(exp and exp > time.time())

    def drop(self, token: Optional[str]) -> None:
        with self._lock:
            self._tokens.pop(token or "", None)


class Lockout:
    def __init__(self) -> None:
        self._fails: Dict[str, List[float]] = {}
        self._all: List[float] = []
        self._lock = threading.Lock()

    def blocked(self, addr: str, now: Optional[float] = None) -> bool:
        now = now or time.time()
        with self._lock:
            mine = [t for t in self._fails.get(addr, []) if t > now - FAIL_WINDOW]
            everyone = [t for t in self._all if t > now - FAIL_GLOBAL_WINDOW]
            return len(mine) >= FAIL_PER_ADDRESS or len(everyone) >= FAIL_GLOBAL

    def fail(self, addr: str, now: Optional[float] = None) -> Tuple[int, int]:
        """Records a wrong password; returns (failures of this address, of everybody) in their windows."""
        now = now or time.time()
        with self._lock:
            mine = [t for t in self._fails.get(addr, []) if t > now - FAIL_WINDOW] + [now]
            self._fails[addr] = mine
            self._all = [t for t in self._all if t > now - FAIL_GLOBAL_WINDOW] + [now]
            return len(mine), len(self._all)

    def clear(self, addr: str) -> None:
        with self._lock:
            self._fails.pop(addr, None)


def feishu_notify(cfg: Dict[str, str], text: str) -> None:
    """Posts to the Feishu group of the subscription service, in the background; never raises."""
    keys = read_env(Path(cfg.get("FEISHU_FROM") or "/nonexistent"))
    url, secret = keys.get("FEISHU_WEBHOOK", "").strip(), keys.get("FEISHU_SECRET", "").strip()
    if not url:
        return

    def post() -> None:
        body: Dict = {"msg_type": "text", "content": {"text": text}}
        if secret:
            ts = int(time.time())
            sign = base64.b64encode(hmac.new(f"{ts}\n{secret}".encode(), digestmod=hashlib.sha256).digest()).decode()
            body.update(timestamp=str(ts), sign=sign)
        try:
            req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
            urllib.request.urlopen(req, timeout=10).read()
        except Exception as exc:
            sys.stderr.write(f"feishu post failed: {type(exc).__name__}\n")

    threading.Thread(target=post, daemon=True).start()


# ---------------------------------------------------------------- HTTP


SECURITY_HEADERS = {
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; "
                               "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
}


def make_handler(cfg: Dict[str, str], sessions: Sessions, lockout: Lockout):
    data_dir = Path(cfg["DATA_DIR"])
    secure = cfg.get("SECURE_COOKIE", "1") != "0"

    class Handler(BaseHTTPRequestHandler):
        server_version = "iqf-admin"
        sys_version = ""

        def log_message(self, fmt: str, *args) -> None:  # no addresses, no paths with queries in the log
            pass

        def _addr(self) -> str:
            # behind nginx on the same machine: the real address comes in X-Real-IP
            if self.client_address[0] in ("127.0.0.1", "::1"):
                return (self.headers.get("X-Real-IP") or self.headers.get("X-Forwarded-For", "").split(",")[0]
                        or self.client_address[0]).strip()
            return self.client_address[0]

        def _token(self) -> Optional[str]:
            for part in (self.headers.get("Cookie") or "").split(";"):
                k, _, v = part.strip().partition("=")
                if k == COOKIE:
                    return v
            return None

        def _authed(self) -> bool:
            return sessions.valid(self._token())

        def _send(self, status: int, body: bytes, ctype: str, extra: Optional[Dict[str, str]] = None) -> None:
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            for k, v in SECURITY_HEADERS.items():
                self.send_header(k, v)
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _json(self, status: int, data, extra: Optional[Dict[str, str]] = None) -> None:
            self._send(status, json.dumps(data, ensure_ascii=False).encode(), "application/json; charset=utf-8", extra)

        def _same_origin(self) -> bool:
            origin = self.headers.get("Origin")
            if not origin:
                return True  # SameSite=Strict already keeps the cookie off cross-site requests
            host = self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or ""
            return origin.split("://", 1)[-1] == host

        def _path(self) -> str:
            return self.path.split("?", 1)[0]

        # -- GET
        def do_HEAD(self) -> None:
            self.do_GET()

        def do_GET(self) -> None:
            path = self._path()
            if path in (PREFIX, ""):
                return self._send(301, b"", "text/plain", {"Location": PREFIX + "/"})
            if path == PREFIX + "/":
                return self._static("index.html")
            if path.startswith(PREFIX + "/static/"):
                return self._static(path[len(PREFIX + "/static/"):])
            if path == PREFIX + "/api/me":
                return self._json(200, {"authed": self._authed()})
            if path == PREFIX + "/api/snapshot":
                if not self._authed():
                    return self._json(401, {"error": "login"})
                snap = data_dir / "snapshot.json"
                try:
                    body = snap.read_bytes()
                except OSError:
                    return self._json(503, {"error": "no-snapshot",
                                            "message": "还没有数据：收集程序 collect.py 还没跑过，或者写不进 " + str(data_dir)})
                return self._send(200, body, "application/json; charset=utf-8")
            if path == PREFIX + "/api/readers":
                if not self._authed():
                    return self._json(401, {"error": "login"})
                status, body = fetch_readers(cfg)
                return self._send(status, body, "application/json; charset=utf-8")
            return self._json(404, {"error": "not-found"})

        def _static(self, name: str) -> None:
            target = (STATIC / name).resolve()
            if STATIC.resolve() not in target.parents or not target.is_file():
                return self._json(404, {"error": "not-found"})
            ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                ctype += "; charset=utf-8"
            self._send(200, target.read_bytes(), ctype)

        # -- POST
        def do_POST(self) -> None:
            path = self._path()
            if not self._same_origin():
                return self._json(403, {"error": "origin"})
            if path == PREFIX + "/api/login":
                return self._login()
            if path == PREFIX + "/api/logout":
                sessions.drop(self._token())
                return self._json(200, {"ok": True}, {"Set-Cookie": self._cookie("", 0)})
            return self._json(404, {"error": "not-found"})

        def _cookie(self, value: str, max_age: int) -> str:
            return (f"{COOKIE}={value}; Path={PREFIX}/; Max-Age={max_age}; HttpOnly; SameSite=Strict"
                    + ("; Secure" if secure else ""))

        def _login(self) -> None:
            addr = self._addr()
            if lockout.blocked(addr):
                return self._json(429, {"error": "locked", "message": "试错太多次，请 15 分钟后再试"})
            length = int(self.headers.get("Content-Length") or 0)
            if length > MAX_BODY:
                return self._json(413, {"error": "too-large"})
            try:
                body = json.loads(self.rfile.read(length) or b"{}")
                password = str(body.get("password") or "")
            except ValueError:
                return self._json(400, {"error": "bad-request"})
            stored = cfg.get("PASSWORD_HASH", "")
            if not stored:
                return self._json(503, {"error": "no-password", "message": "还没设密码：在服务器上运行 admin_server.py set-password"})
            if password and check_password(password, stored):
                lockout.clear(addr)
                token = sessions.new()
                return self._json(200, {"ok": True}, {"Set-Cookie": self._cookie(token, SESSION_SECONDS)})
            mine, everyone = lockout.fail(addr)
            if mine == FAIL_PER_ADDRESS:
                feishu_notify(cfg, f"后台看板：{addr} 连续输错密码 {mine} 次，已暂停这个地址登录 15 分钟")
            if everyone == FAIL_GLOBAL:
                feishu_notify(cfg, f"后台看板：一小时内密码错误 {everyone} 次，已暂停所有登录到这一小时结束")
            time.sleep(0.5)
            return self._json(401, {"error": "wrong", "message": "密码不对"})

    return Handler


def serve(cfg: Dict[str, str]) -> None:
    if not cfg.get("PASSWORD_HASH"):
        sys.stderr.write("PASSWORD_HASH is empty: run `admin_server.py set-password` first. Serving the login page anyway.\n")
    server = ThreadingHTTPServer((cfg["HOST"], int(cfg["PORT"])), make_handler(cfg, Sessions(), Lockout()))
    server.daemon_threads = True
    sys.stderr.write(f"admin dashboard on http://{cfg['HOST']}:{cfg['PORT']}{PREFIX}/\n")
    server.serve_forever()


def main(argv: Optional[List[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("command", choices=["serve", "set-password"])
    p.add_argument("--config", default=str(HOME / "admin-dash" / "config.env"))
    args = p.parse_args(argv)
    if args.command == "set-password":
        return set_password(Path(args.config))
    serve(load_config(args.config))
    return 0


if __name__ == "__main__":
    sys.exit(main())
