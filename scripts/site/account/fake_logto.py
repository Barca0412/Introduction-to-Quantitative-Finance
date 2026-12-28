#!/usr/bin/env python3
"""A stand-in for Logto on this machine, for trying the site's sign-in locally (README.md「本机试」).

Answers the Management API calls agent/account.mjs makes: codes are printed on stderr instead of mailed,
accounts are kept in memory. Never on the server.

  python3 scripts/site/account/fake_logto.py --port 8735
"""
from __future__ import annotations

import argparse
import json
import re
import secrets
import sys
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Dict, List
from urllib.parse import urlsplit


class FakeLogto:
    """Answers the few Management API calls agent/account.mjs makes. Codes go to `codes` (and stderr), never by mail."""

    def __init__(self, port: int = 0, quiet: bool = True):
        self.codes: Dict[str, str] = {}
        self.users: Dict[str, Dict] = {}
        self.passwords: Dict[str, str] = {}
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
                    if any((u.get("primaryEmail") or "").lower() == body["primaryEmail"].lower() for u in outer.users.values()):
                        return self._reply(422, {"code": "user.email_already_in_use"})
                    uid = "u" + secrets.token_hex(6)
                    outer.users[uid] = {"id": uid, "primaryEmail": body["primaryEmail"], "name": None,
                                        "customData": body.get("customData") or {}, "isSuspended": False}
                    return self._reply(200, outer.users[uid])
                if parts.path == "/api/sign-in-exp/default/check-password" and method == "POST":
                    pw = body.get("password") or ""
                    if len(pw) < 8 or pw.lower() in ("password", "12345678", "password1"):
                        return self._reply(400, {"result": False, "issues": [{"code": "password_rejected.too_short" if len(pw) < 8 else "password_rejected.pwned"}]})
                    return self._reply(200, {"result": True})
                m = re.fullmatch(r"/api/users/([^/]+)/(password/verify|has-password|password)", parts.path)
                if m and m.group(1) in outer.users:
                    uid, what = m.groups()
                    if what == "password/verify" and method == "POST":
                        ok = uid in outer.passwords and outer.passwords[uid] == body.get("password")
                        return self._reply(204 if ok else 422, None if ok else {"code": "user.password_mismatch"})
                    if what == "has-password" and method == "GET":
                        return self._reply(200, {"hasPassword": uid in outer.passwords})
                    if what == "password" and method == "PATCH":
                        outer.passwords[uid] = body["password"]
                        return self._reply(200, {**outer.users[uid], "hasPassword": True})
                m = re.fullmatch(r"/api/users/([^/]+)(/custom-data)?", parts.path)
                if m and m.group(1) in outer.users:
                    user = outer.users[m.group(1)]
                    if m.group(2) and method == "PATCH":  # Logto merges one level deep
                        user["customData"] = {**user["customData"], **body.get("customData", {})}
                        return self._reply(200, user["customData"])
                    if method == "PATCH":
                        user.update({k: v for k, v in body.items() if k in ("name",)})
                        return self._reply(200, user)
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


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--port", type=int, default=8735)
    args = parser.parse_args()
    logto = FakeLogto(args.port, quiet=False)
    uid = logto.add_user("reader@example.com", role="faculty", affiliation="示例研究院")
    logto.passwords[uid] = "reader-pass-2027"
    logto.add_user("nopass@example.com", role="student", affiliation="示例大学")
    sys.stderr.write(f"fake Logto on {logto.url}; codes are printed here, nothing is mailed; "
                     "reader@example.com (password reader-pass-2027) and nopass@example.com (no password) exist\n")
    try:
        logto.server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
