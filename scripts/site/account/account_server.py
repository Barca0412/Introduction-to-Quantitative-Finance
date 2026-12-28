#!/usr/bin/env python3
"""Reader accounts for quant.hfthnu.com: sign in with an e-mailed code, without leaving the page.

A small HTTP service (standard library only) that listens on 127.0.0.1; nginx forwards
https://quant.hfthnu.com/api/account/ to it. See README.md in this folder.

Who keeps what:
  - The accounts themselves live in the login service (Logto, on the Singapore server, auth.hfthnu.com):
    e-mail, role, affiliation and the reader's choices on the personal page (custom data). The AI
    clients that sign in to the MCP endpoint get the same accounts, so one reader is one account.
    This service talks to Logto's Management API with a machine-to-machine app of its own.
  - The e-mailed code is sent and checked by Logto too (its verification-code API, with the "Generic"
    mail template), so the mail looks like every other mail of the login service.
  - The browser keeps the sign-in as a signed cookie (HttpOnly, 30 days). This server keeps no table
    of sessions and no copy of the accounts: the cookie is checked with the key in the config file.
  - The weekly digest's readers stay where they are, in the subscription service's database
    (scripts/site/subscribe). A reader who signs in with an address that is already there sees that
    subscription; nothing changes until the reader changes it (decided 2026-12-28): a pending one is
    confirmed with one click, since the sign-in already proved the address.

Endpoints:
  POST /api/account/code      {"email"}                     -> Logto mails a 6-digit code
  POST /api/account/verify    {"email", "code"}             -> signed in (cookie), or {"needs_profile", "ticket"}
  POST /api/account/register  {"ticket", "role", "org", "agree": true} -> a new account, signed in
  GET  /api/account/me                                      -> the reader, or {"user": null}
  POST /api/account/me        {fields to change}            -> the reader after the change
  POST /api/account/logout                                  -> cookie removed
  GET  /api/account/check                                   -> 204 signed in / 401 not: for nginx auth_request,
                                                               which guards the full PDFs and code files
  GET  /api/account/files-login?u=/files/…               -> where nginx sends a reader without a sign-in who asked
                                                               for a guarded file: its page on the site, which asks to sign in
  GET  /api/account/health

Commands besides `serve`:
  fake-logto --port 8734     a stand-in for Logto on this machine, for the local preview: codes are printed
                             here instead of mailed, accounts are kept in memory. Never on the server.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request
from collections import defaultdict, deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, quote, unquote, urlsplit

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}$")
CODE_RE = re.compile(r"^\d{6}$")
ID_RE = re.compile(r"^[A-Za-z0-9._:\-]{1,80}$")
ROLES = ("student", "faculty", "industry", "other")
LANGS = ("zh", "en")
COOKIE = "iqf_account"
SESSION_DAYS = 30
RENEW_AFTER = 7 * 86400  # a cookie older than this is given a fresh 30 days when the reader comes back
TICKET_MINUTES = 20  # between a right code and the filled-in profile of a new reader
MAX_BODY = 65536
MAX_TOPICS = 9
MAX_READING = 200
MAX_FOLLOWS = 100
MAX_LIST = 30
PROFILE_CACHE = 60  # seconds an account read from Logto is reused
LOGTO_TIMEOUT = 10
# How often, at most (count, seconds). Logto has its own limits; these keep this service from being a mail cannon.
LIMITS = {
    "code-ip": (10, 3600), "code-email": (5, 3600), "code-gap": (1, 50),
    "verify-email": (8, 600), "verify-ip": (30, 3600), "register-ip": (10, 3600),
}
PICK_RE = re.compile(r"^(?:d:(?P<d>[a-z0-9][a-z0-9\-]{0,40})(?:\|t:(?P<t>[a-z0-9][a-z0-9\-]{0,40}))?|t:(?P<t2>[a-z0-9][a-z0-9\-]{0,40}))$")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def load_config(path: Optional[str]) -> Dict[str, str]:
    """KEY=VALUE lines; # comments. Secrets (LOGTO_M2M_SECRET, SESSION_KEY) live only in this file on the server."""
    cfg = {
        "HOST": "127.0.0.1",
        "PORT": "8733",
        "SITE_URL": "https://quant.hfthnu.com",
        "ALLOWED_ORIGINS": "https://quant.hfthnu.com",
        "LOGTO_ENDPOINT": "https://auth.hfthnu.com",
        "LOGTO_M2M_ID": "",
        "LOGTO_M2M_SECRET": "",
        "LOGTO_RESOURCE": "https://default.logto.app/api",
        "SESSION_KEY": "",
        "COOKIE_SECURE": "1",
        # the weekly digest's database and the folder of subscribe_server.py (for its schema and helpers)
        "SUBSCRIBE_DB": str(Path.home() / "subscribe" / "subscribers.db"),
        "SUBSCRIBE_CODE": "",
        "DOMAINS": "",
        "FEISHU_WEBHOOK": "",
        "FEISHU_SECRET": "",
    }
    if path and Path(path).exists():
        for line in Path(path).read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                cfg[k.strip()] = v.strip()
    return cfg


def import_subscribe(cfg: Dict[str, str]):
    """subscribe_server.py: next to this folder in the repository, or where SUBSCRIBE_CODE says on the server."""
    for folder in filter(None, [cfg.get("SUBSCRIBE_CODE"), str(Path(__file__).resolve().parent.parent / "subscribe"),
                                str(Path.home() / "subscribe")]):
        if (Path(folder) / "subscribe_server.py").exists():
            if folder not in sys.path:
                sys.path.insert(0, folder)
            import subscribe_server  # noqa: E402
            return subscribe_server
    raise SystemExit("subscribe_server.py not found: set SUBSCRIBE_CODE")


# ---- the signed cookie and the short ticket of a new reader -------------------------------------------------

def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


class Signer:
    """HMAC-SHA256 over a small JSON object. `kind` keeps a ticket from passing for a session and back."""

    def __init__(self, key: str):
        if len(key) < 32:
            raise SystemExit("SESSION_KEY must be at least 32 characters (python3 -c 'import secrets; print(secrets.token_urlsafe(48))')")
        self.key = key.encode()

    def sign(self, kind: str, payload: Dict) -> str:
        body = _b64(json.dumps(payload, separators=(",", ":")).encode())
        mac = _b64(hmac.new(self.key, f"{kind}.{body}".encode(), hashlib.sha256).digest())
        return f"{body}.{mac}"

    def read(self, kind: str, token: str, now: Optional[float] = None) -> Optional[Dict]:
        try:
            body, mac = token.split(".")
            good = _b64(hmac.new(self.key, f"{kind}.{body}".encode(), hashlib.sha256).digest())
            if not hmac.compare_digest(mac, good):
                return None
            payload = json.loads(_unb64(body))
        except (ValueError, TypeError):
            return None
        if not isinstance(payload, dict) or payload.get("x", 0) < (now or time.time()):
            return None
        return payload


CODE_ROOT = "资料/研报复现代码/"  # scripts/site/library_files.mjs


def file_page(uri: str) -> str:
    """The page on the site for a guarded file under /files/ (a path, never another host)."""
    rel = unquote(urlsplit(uri).path)
    rel = rel[len("/files/"):] if rel.startswith("/files/") else ""
    parts = [x for x in rel.split("/") if x]
    if not parts or any(x in (".", "..") for x in parts):
        return "/library/"
    enc = lambda items: "/".join(quote(x, safe="") for x in items)
    if rel.startswith(CODE_ROOT) and len(parts) > 4:  # 资料/研报复现代码/<类别>/<策略>/<文件>
        return f"/library/code?d={enc(parts[:4])}&f={enc(parts[4:])}"
    if rel.lower().endswith(".pdf"):
        return f"/library/read?f={enc(parts)}"
    return "/library/"


# ---- Logto's Management API ---------------------------------------------------------------------------------

class LogtoError(Exception):
    def __init__(self, status: int, code: str = ""):
        super().__init__(f"logto {status} {code}")
        self.status, self.code = status, code


class Logto:
    def __init__(self, cfg: Dict[str, str]):
        self.endpoint = cfg["LOGTO_ENDPOINT"].rstrip("/")
        self.id, self.secret, self.resource = cfg["LOGTO_M2M_ID"], cfg["LOGTO_M2M_SECRET"], cfg["LOGTO_RESOURCE"]
        self.token: Optional[Tuple[str, float]] = None
        self.lock = threading.Lock()

    def _token(self) -> str:
        with self.lock:
            if self.token and self.token[1] > time.time() + 60:
                return self.token[0]
            auth = base64.b64encode(f"{self.id}:{self.secret}".encode()).decode()
            body = f"grant_type=client_credentials&resource={quote(self.resource, safe='')}&scope=all".encode()
            req = urllib.request.Request(self.endpoint + "/oidc/token", data=body, method="POST", headers={
                "Authorization": "Basic " + auth, "Content-Type": "application/x-www-form-urlencoded"})
            try:
                with urllib.request.urlopen(req, timeout=LOGTO_TIMEOUT) as r:
                    answer = json.loads(r.read())
            except urllib.error.HTTPError as exc:
                raise LogtoError(502, f"token {exc.code}") from None
            except (urllib.error.URLError, OSError, ValueError):
                raise LogtoError(503, "unreachable") from None
            self.token = (answer["access_token"], time.time() + int(answer.get("expires_in") or 600))
            return self.token[0]

    def call(self, method: str, path: str, body: Optional[Dict] = None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.endpoint + path, data=data, method=method, headers={
            "Authorization": "Bearer " + self._token(), "Content-Type": "application/json", "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=LOGTO_TIMEOUT) as r:
                raw = r.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as exc:
            try:
                code = json.loads(exc.read() or b"{}").get("code", "")
            except ValueError:
                code = ""
            if exc.code == 401:
                self.token = None
            raise LogtoError(exc.code, code) from None
        except (urllib.error.URLError, OSError, ValueError):
            raise LogtoError(503, "unreachable") from None

    def send_code(self, email: str) -> None:
        self.call("POST", "/api/verification-codes", {"email": email})

    def check_code(self, email: str, code: str) -> bool:
        try:
            self.call("POST", "/api/verification-codes/verify", {"email": email, "verificationCode": code})
            return True
        except LogtoError as exc:
            if 400 <= exc.status < 500:
                return False
            raise

    def find_by_email(self, email: str) -> Optional[Dict]:
        # "like" is case-insensitive in Logto; _ and % inside an address are wildcards there, so the exact
        # match is made here.
        users = self.call("GET", "/api/users?page_size=20&search.primaryEmail=" + quote(email, safe="")
                          + "&mode.primaryEmail=like") or []
        return next((u for u in users if (u.get("primaryEmail") or "").lower() == email), None)

    def user(self, account: str) -> Dict:
        return self.call("GET", "/api/users/" + quote(account, safe=""))

    def create(self, email: str, custom: Dict) -> Dict:
        return self.call("POST", "/api/users", {"primaryEmail": email, "customData": custom})

    def update_custom(self, account: str, custom: Dict) -> Dict:
        """Logto merges the top level of custom data: a key sent here replaces that key only."""
        return self.call("PATCH", "/api/users/" + quote(account, safe="") + "/custom-data", {"customData": custom})


# ---- what a reader may store, cleaned ----------------------------------------------------------------------

def clean_text(value, limit: int) -> Optional[str]:
    if not isinstance(value, str):
        return None
    value = re.sub(r"[\x00-\x1f\x7f]", "", value).strip()
    return value[:limit] or None


def clean_topics(raw) -> Optional[List[str]]:
    if not isinstance(raw, list) or len(raw) > MAX_TOPICS:
        return None
    out: List[str] = []
    for item in raw:
        if not isinstance(item, str) or not PICK_RE.match(item):
            return None
        if item not in out:
            out.append(item)
    return out


def clean_ids(raw, limit: int) -> Optional[List[str]]:
    if not isinstance(raw, list) or len(raw) > limit:
        return None
    out = [x for x in raw if isinstance(x, str) and ID_RE.match(x)]
    return list(dict.fromkeys(out)) if len(out) == len(raw) else None


def clean_reading(raw) -> Optional[List[Dict]]:
    """The reading list: pages on this site only (a path), with the title the page showed."""
    if not isinstance(raw, list):
        return None
    out = []
    for item in raw[:MAX_READING]:
        if not isinstance(item, dict):
            return None
        href = clean_text(item.get("href"), 300)
        if not href or not href.startswith("/") or href.startswith("//"):
            return None
        entry = {"href": href, "title": clean_text(item.get("title"), 300) or href}
        at = item.get("at")
        if isinstance(at, (int, float)):
            entry["at"] = int(at)
        out.append(entry)
    return out


def clean_follows(raw) -> Optional[Dict[str, List[str]]]:
    if not isinstance(raw, dict):
        return None
    out = {}
    for kind in ("journals", "events"):
        ids = clean_ids(raw.get(kind, []), MAX_FOLLOWS)
        if ids is None:
            return None
        out[kind] = ids
    return out


# What the personal page may change, each with its check. Stored under customData.site, except role and org.
PREFS: Dict[str, Callable] = {
    "topics": clean_topics,
    "follows": clean_follows,
    "reading": clean_reading,
    "feeds": lambda v: clean_ids(v, MAX_LIST),
    "skills": lambda v: clean_ids(v, MAX_LIST),
}


# ---- the weekly digest's table, through subscribe_server's own schema --------------------------------------

class Weekly:
    """The reader's row in subscribers.db, by the address the sign-in proved."""

    def __init__(self, ss, db_path: str, feishu=None):
        self.ss = ss
        self.store = ss.Store(db_path)  # creates and migrates the schema exactly as the subscription service does
        self.store.db.execute("PRAGMA busy_timeout=5000")  # two services write this file
        self.feishu = feishu

    def state(self, email: str) -> Optional[Dict]:
        row = self.store.db.execute("SELECT status, lang, domains FROM subscribers WHERE email=?", (email,)).fetchone()
        if not row:
            return None
        return {"status": row[0], "lang": row[1] if row[1] in LANGS else "zh", "topics": json.loads(row[2] or "[]")}

    def set_topics(self, email: str, topics: List[str]) -> None:
        with self.store.lock:
            self.store.db.execute("UPDATE subscribers SET domains=? WHERE email=?", (json.dumps(topics), email))

    def set_lang(self, email: str, lang: str) -> None:
        with self.store.lock:
            self.store.db.execute("UPDATE subscribers SET lang=? WHERE email=?", (lang, email))

    def subscribe(self, email: str, lang: str, topics: List[str], page_lang: Optional[str]) -> bool:
        """Subscribed now, without a confirm mail: the sign-in proved the address. True when it is new."""
        ts = now_iso()
        with self.store.lock:
            row = self.store.db.execute("SELECT status FROM subscribers WHERE email=?", (email,)).fetchone()
            if row and row[0] == "subscribed":
                self.store.db.execute("UPDATE subscribers SET lang=? WHERE email=?", (lang, email))
                return False
            if row:
                self.store.db.execute(
                    "UPDATE subscribers SET status='subscribed', confirmed_at=?, confirm_token=NULL, unsubscribed_at=NULL,"
                    " lang=?, domains=?, source=COALESCE(source, 'account') WHERE email=?",
                    (ts, lang, json.dumps(topics), email))
            else:
                self.store.db.execute(
                    "INSERT INTO subscribers (email, domains, status, unsub_token, created_at, confirmed_at, lang, page_lang,"
                    " source_page, source) VALUES (?, ?, 'subscribed', ?, ?, ?, ?, ?, '/account/', 'account')",
                    (email, json.dumps(topics), secrets.token_urlsafe(24), ts, ts, lang, page_lang))
        if self.feishu:
            was = {"pending": "（原来待确认）", "unsubscribed": "（曾退订）"}.get(row[0], "") if row else ""
            self.feishu.notify(f"新订阅（个人主页）：{email}{was}｜关心：{self.ss.domain_label(topics)}"
                               f"｜周报语言：{self.ss.LANG_NAMES[lang]}｜现有 {self.store.active_count()} 人")
        return True

    def unsubscribe(self, email: str) -> bool:
        row = self.store.db.execute("SELECT unsub_token FROM subscribers WHERE email=? AND status != 'unsubscribed'",
                                    (email,)).fetchone()
        gone = bool(row) and bool(self.store.unsubscribe(row[0]))  # the same as the link in the mails
        if gone and self.feishu:
            self.feishu.notify(f"退订（个人主页）：{email}｜现有 {self.store.active_count()} 人")
        return gone


class Limiter:
    def __init__(self, limits: Dict[str, Tuple[int, int]]):
        self.limits = limits
        self.hits: Dict[str, deque] = defaultdict(deque)
        self.lock = threading.Lock()

    def allow(self, kind: str, key: str) -> bool:
        limit, window = self.limits[kind]
        now = time.monotonic()
        with self.lock:
            q = self.hits[kind + ":" + key]
            while q and now - q[0] > window:
                q.popleft()
            if len(q) >= limit:
                return False
            q.append(now)
            return True


# ---- the service --------------------------------------------------------------------------------------------

class Accounts:
    """Everything a request needs, apart from HTTP: easy to test with a fake Logto."""

    def __init__(self, cfg: Dict[str, str], logto: Logto, weekly: Optional[Weekly], signer: Signer):
        self.cfg, self.logto, self.weekly, self.signer = cfg, logto, weekly, signer
        self.cache: Dict[str, Tuple[float, Dict]] = {}
        self.lock = threading.Lock()

    def account(self, sub: str, fresh: bool = False) -> Dict:
        hit = self.cache.get(sub)
        if hit and not fresh and hit[0] > time.time() - PROFILE_CACHE:
            return hit[1]
        user = self.logto.user(sub)
        self.cache[sub] = (time.time(), user)
        return user

    def view(self, user: Dict, email: str) -> Dict:
        """What the page gets: the account's fields and choices, and the weekly digest's state."""
        custom = user.get("customData") or {}
        site = custom.get("site") if isinstance(custom.get("site"), dict) else {}
        out = {
            "email": email,
            "name": user.get("name") or email.split("@")[0],
            "role": custom.get("role") or "",
            "org": custom.get("affiliation") or custom.get("organization") or "",
            "topics": site.get("topics") or [],
            "follows": site.get("follows") or {"journals": [], "events": []},
            "reading": site.get("reading") or [],
            "feeds": site.get("feeds") or [],
            "skills": site.get("skills") or [],
            "language": site.get("language") or "zh",
            "weekly": "none",
            "subscribed": False,
        }
        state = self.weekly.state(email) if self.weekly else None
        if state:
            out["weekly"], out["language"] = state["status"], state["lang"]
            out["subscribed"] = state["status"] == "subscribed"
            if state["topics"] and not site.get("topics"):
                out["topics"] = state["topics"]  # the topics the reader chose when subscribing, before having an account
        return out

    def session(self, sub: str, email: str, issued: Optional[float] = None) -> str:
        now = time.time()
        return self.signer.sign("session", {"s": sub, "e": email, "i": int(issued or now), "x": int(now + SESSION_DAYS * 86400)})

    def change(self, sub: str, email: str, body: Dict, page_lang: Optional[str]) -> Tuple[int, Dict]:
        user = self.account(sub)
        custom = user.get("customData") or {}
        site = dict(custom.get("site") or {})
        patch: Dict = {}
        if "role" in body:
            if body["role"] not in ROLES:
                return 400, {"ok": False, "error": "bad-role"}
            patch["role"] = body["role"]
        if "org" in body:
            org = clean_text(body["org"], 100)
            if not org:
                return 400, {"ok": False, "error": "bad-org"}
            patch["affiliation"] = org
        for key, check in PREFS.items():
            if key in body:
                value = check(body[key])
                if value is None:
                    return 400, {"ok": False, "error": "bad-" + key}
                site[key] = value
        lang = body.get("language")
        if lang is not None:
            if lang not in LANGS:
                return 400, {"ok": False, "error": "bad-language"}
            site["language"] = lang
        if site != (custom.get("site") or {}):
            patch["site"] = site
        if len(json.dumps(patch)) > MAX_BODY:
            return 413, {"ok": False, "error": "too-large"}
        if patch:
            self.logto.update_custom(sub, patch)  # answers with the custom data alone: read the account again
            user = self.account(sub, fresh=True)
        if self.weekly:
            topics = site.get("topics")
            state = self.weekly.state(email)
            if body.get("subscribed") is True:
                self.weekly.subscribe(email, site.get("language") or (state or {}).get("lang") or "zh",
                                      topics if topics is not None else (state or {}).get("topics") or [], page_lang)
            elif body.get("subscribed") is False and state:
                self.weekly.unsubscribe(email)
            elif state:
                if "topics" in body:
                    self.weekly.set_topics(email, topics)
                if lang:
                    self.weekly.set_lang(email, lang)
        return 200, {"ok": True, "user": self.view(user, email)}


def make_handler(accounts: Accounts, limiter: Limiter):
    cfg = accounts.cfg
    allowed = {o.strip() for o in cfg["ALLOWED_ORIGINS"].split(",") if o.strip()}
    secure = cfg.get("COOKIE_SECURE", "1") != "0"
    logto, signer = accounts.logto, accounts.signer

    class Handler(BaseHTTPRequestHandler):
        server_version = "account"
        sys_version = ""

        def log_message(self, fmt, *args):  # no addresses, no IPs
            path = urlsplit(self.path).path.rstrip("/")
            if path.endswith("/check"):
                return  # every guarded file asks: would only fill the log
            sys.stderr.write(f"{now_iso()} {self.command} {path} {args[1] if len(args) > 1 else ''}\n")

        def _ip(self) -> str:
            return self.headers.get("X-Real-IP") or self.client_address[0]

        def _cookie(self) -> Optional[str]:
            for part in (self.headers.get("Cookie") or "").split(";"):
                name, _, value = part.strip().partition("=")
                if name == COOKIE:
                    return value
            return None

        def _session(self) -> Optional[Dict]:
            token = self._cookie()
            return signer.read("session", token) if token else None

        def _set_cookie(self, value: str, max_age: int) -> str:
            return (f"{COOKIE}={value}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax"
                    + ("; Secure" if secure else ""))

        def _send(self, code: int, body: Optional[Dict] = None, cookie: Optional[str] = None):
            data = json.dumps(body, ensure_ascii=False).encode() if body is not None else b""
            self.send_response(code)
            origin = self.headers.get("Origin")
            if origin in allowed:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Credentials", "true")
                self.send_header("Vary", "Origin")
            self.send_header("Cache-Control", "no-store")
            if cookie:
                self.send_header("Set-Cookie", cookie)
            if body is not None:
                self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            if data and self.command != "HEAD":
                self.wfile.write(data)

        def _body(self) -> Optional[Dict]:
            if not (self.headers.get("Content-Type") or "").startswith("application/json"):
                return None  # a plain form from another site cannot post here: JSON needs a preflight
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY:
                return None
            try:
                data = json.loads(self.rfile.read(length))
            except (ValueError, UnicodeDecodeError):
                return None
            return data if isinstance(data, dict) else None

        def _same_site(self) -> bool:
            origin = self.headers.get("Origin")
            return origin is None or origin in allowed

        def do_OPTIONS(self):
            self.send_response(204)
            origin = self.headers.get("Origin")
            if origin in allowed:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Credentials", "true")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")
                self.send_header("Vary", "Origin")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):
            path = urlsplit(self.path).path.rstrip("/")
            if path == "/api/account/check":  # nginx auth_request: only the status counts
                return self._send(204 if self._session() else 401)
            if path == "/api/account/files-login":
                target = file_page((parse_qs(urlsplit(self.path).query).get("u") or [""])[0])
                self.send_response(302)
                self.send_header("Location", target)
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if path == "/api/account/health":
                return self._send(200, {"ok": True})
            if path == "/api/account/me":
                return self._me()
            self._send(404, {"ok": False})

        def _me(self):
            who = self._session()
            if not who:
                # a cookie that no longer checks out (expired, or the key changed) goes away
                return self._send(200, {"ok": True, "user": None}, self._set_cookie("", 0) if self._cookie() else None)
            try:
                user = accounts.account(who["s"])
            except LogtoError as exc:
                if exc.status == 404:  # the account was deleted in the login service
                    return self._send(200, {"ok": True, "user": None}, self._set_cookie("", 0))
                # the login service cannot be reached: still signed in, with what the cookie holds
                return self._send(200, {"ok": True, "degraded": True,
                                        "user": {"email": who["e"], "name": who["e"].split("@")[0], "weekly": "unknown"}})
            if user.get("isSuspended"):
                return self._send(200, {"ok": True, "user": None}, self._set_cookie("", 0))
            renew = None
            if time.time() - who.get("i", 0) > RENEW_AFTER:
                renew = self._set_cookie(accounts.session(who["s"], who["e"]), SESSION_DAYS * 86400)
            self._send(200, {"ok": True, "user": accounts.view(user, who["e"])}, renew)

        def do_POST(self):
            path = urlsplit(self.path).path.rstrip("/")
            if not self._same_site():
                return self._send(403, {"ok": False, "error": "origin"})
            if path == "/api/account/logout":
                return self._send(200, {"ok": True}, self._set_cookie("", 0))
            body = self._body()
            if body is None:
                return self._send(400, {"ok": False, "error": "bad-request"})
            try:
                if path == "/api/account/code":
                    return self._code(body)
                if path == "/api/account/verify":
                    return self._verify(body)
                if path == "/api/account/register":
                    return self._register(body)
                if path == "/api/account/me":
                    who = self._session()
                    if not who:
                        return self._send(401, {"ok": False, "error": "signed-out"})
                    page_lang = body.get("page") if body.get("page") in LANGS else None
                    code, answer = accounts.change(who["s"], who["e"], body, page_lang)
                    return self._send(code, answer)
            except LogtoError as exc:
                sys.stderr.write(f"{now_iso()} {path}: {exc}\n")
                return self._send(503 if exc.status >= 500 else 502, {"ok": False, "error": "login-service"})
            self._send(404, {"ok": False})

        def _email(self, body: Dict) -> Optional[str]:
            email = str(body.get("email") or "").strip().lower()
            return email if len(email) <= 254 and EMAIL_RE.match(email) else None

        def _code(self, body: Dict):
            email = self._email(body)
            if not email:
                return self._send(400, {"ok": False, "error": "bad-email"})
            key = hashlib.sha256(email.encode()).hexdigest()
            if not (limiter.allow("code-ip", self._ip()) and limiter.allow("code-gap", key) and limiter.allow("code-email", key)):
                return self._send(429, {"ok": False, "error": "too-many"})
            logto.send_code(email)
            self._send(200, {"ok": True})  # the same answer whether or not the address has an account

        def _verify(self, body: Dict):
            email, code = self._email(body), str(body.get("code") or "").strip()
            if not email or not CODE_RE.match(code):
                return self._send(400, {"ok": False, "error": "bad-code"})
            key = hashlib.sha256(email.encode()).hexdigest()
            if not (limiter.allow("verify-ip", self._ip()) and limiter.allow("verify-email", key)):
                return self._send(429, {"ok": False, "error": "too-many"})
            if not logto.check_code(email, code):
                return self._send(400, {"ok": False, "error": "wrong-code"})
            user = logto.find_by_email(email)
            if not user:
                ticket = signer.sign("ticket", {"e": email, "x": int(time.time() + TICKET_MINUTES * 60)})
                return self._send(200, {"ok": True, "needs_profile": True, "ticket": ticket, "email": email})
            if user.get("isSuspended"):
                return self._send(403, {"ok": False, "error": "suspended"})
            accounts.cache[user["id"]] = (time.time(), user)
            cookie = self._set_cookie(accounts.session(user["id"], email), SESSION_DAYS * 86400)
            self._send(200, {"ok": True, "user": accounts.view(user, email)}, cookie)

        def _register(self, body: Dict):
            if not limiter.allow("register-ip", self._ip()):
                return self._send(429, {"ok": False, "error": "too-many"})
            ticket = signer.read("ticket", str(body.get("ticket") or ""))
            if not ticket:
                return self._send(400, {"ok": False, "error": "expired"})
            role, org = body.get("role"), clean_text(body.get("org"), 100)
            if role not in ROLES or not org or body.get("agree") is not True:
                return self._send(400, {"ok": False, "error": "required"})
            email = ticket["e"]
            user = logto.find_by_email(email)  # two tabs, or a sign-in through an AI client in between
            if not user:
                user = logto.create(email, {"role": role, "affiliation": org, "terms_at": now_iso(), "joined_from": "site"})
            accounts.cache[user["id"]] = (time.time(), user)
            cookie = self._set_cookie(accounts.session(user["id"], email), SESSION_DAYS * 86400)
            self._send(200, {"ok": True, "user": accounts.view(user, email)}, cookie)

    return Handler


# ---- a stand-in for Logto, for the local preview and the tests ---------------------------------------------

class FakeLogto:
    """Answers the few Management API calls this service makes. Codes go to `codes` (and stderr), never by mail."""

    def __init__(self, port: int = 0, quiet: bool = True):
        self.codes: Dict[str, str] = {}
        self.users: Dict[str, Dict] = {}
        self.calls: List[str] = []
        self.down = False
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _reply(self, code: int, body=None):
                data = json.dumps(body).encode() if body is not None else b""
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _read(self):
                n = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(n) if n else b""
                return raw

            def _route(self, method):
                if outer.down:
                    self.close_connection = True
                    return self._reply(500, {"code": "down"})
                raw = self._read()
                parts = urlsplit(self.path)
                outer.calls.append(f"{method} {parts.path}")
                if parts.path == "/oidc/token":
                    return self._reply(200, {"access_token": "fake-" + secrets.token_hex(4), "expires_in": 3600})
                if not (self.headers.get("Authorization") or "").startswith("Bearer fake-"):
                    return self._reply(401, {"code": "auth.unauthorized"})
                body = json.loads(raw) if raw else {}
                if parts.path == "/api/verification-codes" and method == "POST":
                    code = f"{secrets.randbelow(10 ** 6):06d}"
                    outer.codes[body["email"]] = code
                    if not quiet:
                        sys.stderr.write(f"[fake-logto] code for {body['email']}: {code}\n")
                    return self._reply(204)
                if parts.path == "/api/verification-codes/verify" and method == "POST":
                    if outer.codes.get(body.get("email")) == body.get("verificationCode"):
                        outer.codes.pop(body["email"])
                        return self._reply(204)
                    return self._reply(400, {"code": "verification_code.code_mismatch"})
                if parts.path == "/api/users" and method == "GET":
                    q = dict(p.split("=", 1) for p in parts.query.split("&") if "=" in p)
                    needle = urllib.request.unquote(q.get("search.primaryEmail", "")).lower()
                    return self._reply(200, [u for u in outer.users.values() if (u.get("primaryEmail") or "").lower() == needle])
                if parts.path == "/api/users" and method == "POST":
                    uid = "u" + secrets.token_hex(6)
                    outer.users[uid] = {"id": uid, "primaryEmail": body["primaryEmail"], "name": None,
                                        "customData": body.get("customData") or {}, "isSuspended": False}
                    return self._reply(200, outer.users[uid])
                m = re.fullmatch(r"/api/users/([^/]+)(/custom-data)?", parts.path)
                if m and m.group(1) in outer.users:
                    user = outer.users[m.group(1)]
                    if m.group(2) and method == "PATCH":
                        user["customData"] = {**user["customData"], **body.get("customData", {})}
                        return self._reply(200, user["customData"])
                    if method == "GET":
                        return self._reply(200, user)
                return self._reply(404, {"code": "entity.not_found"})

            def do_GET(self):
                self._route("GET")

            def do_POST(self):
                self._route("POST")

            def do_PATCH(self):
                self._route("PATCH")

        self.server = ThreadingHTTPServer(("127.0.0.1", port), H)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"

    def start(self):
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def add_user(self, email: str, **custom) -> str:
        uid = "u" + secrets.token_hex(6)
        self.users[uid] = {"id": uid, "primaryEmail": email, "name": None, "customData": custom, "isSuspended": False}
        return uid


def build(cfg: Dict[str, str]) -> Accounts:
    ss = import_subscribe(cfg)
    weekly = Weekly(ss, cfg["SUBSCRIBE_DB"], ss.Feishu(cfg)) if cfg.get("SUBSCRIBE_DB") else None
    return Accounts(cfg, Logto(cfg), weekly, Signer(cfg["SESSION_KEY"]))


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--config", default=str(Path.home() / "account" / "config.env"))
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("serve")
    fake = sub.add_parser("fake-logto")
    fake.add_argument("--port", type=int, default=8734)
    args = parser.parse_args(argv)
    if args.cmd == "fake-logto":
        logto = FakeLogto(args.port, quiet=False)
        logto.add_user("reader@example.com", role="faculty", affiliation="示例研究院")
        sys.stderr.write(f"fake Logto on {logto.url}; codes are printed here, nothing is mailed\n")
        logto.server.serve_forever()
        return 0
    cfg = load_config(args.config)
    if not (cfg["LOGTO_M2M_ID"] and cfg["LOGTO_M2M_SECRET"]):
        raise SystemExit("LOGTO_M2M_ID and LOGTO_M2M_SECRET are required")
    accounts = build(cfg)
    server = ThreadingHTTPServer((cfg["HOST"], int(cfg["PORT"])), make_handler(accounts, Limiter(LIMITS)))
    sys.stderr.write(f"{now_iso()} account service on {cfg['HOST']}:{cfg['PORT']}\n")
    server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
