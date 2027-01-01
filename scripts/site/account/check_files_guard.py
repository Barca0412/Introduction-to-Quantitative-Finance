#!/usr/bin/env python3
"""Is the sign-in guard on /files/ shut when the sign-in check cannot answer?

    python3 scripts/site/account/check_files_guard.py                       # the live site
    python3 scripts/site/account/check_files_guard.py --base https://host   # a test site, a CDN name

Run it after every change to the nginx guard (nginx-account.conf), to the sign-in check
(agent/http.mjs, /check) or to what stands in front of the site (a CDN). It asks for one byte of
each file (Range: bytes=0-0), signs in nowhere and changes nothing.

What it sends, and what must come back:
  no cookie, a guarded PDF                 302 to the sign-in page
  a Cookie header holding the byte 0x01    not the file (503): the check rejects the request as
                                           malformed, and nginx must refuse rather than serve
  request headers of about 21 KB           not the file: more than the check reads (Node: 16 KB)
  the files left open on purpose           200 or 206, as before

The standard library's HTTP clients refuse to send a control byte in a header, so the requests
are written to the socket by hand. Exit status 1 when anything is not as it must be.
"""
from __future__ import annotations

import argparse
import socket
import ssl
import sys
from urllib.parse import quote, urlsplit

GUARDED = "/files/资料/卖方金工研报/研报复现/择时/20120726-国信证券-时变夏普率的择时策略.pdf"
OPEN = (
    "/files/journals/index.json",
    "/files/arxiv/2201.07998.pdf",
    "/files/资料/研报复现代码/择时/成交量的奥秘_另类价量共振指标的择时/README.md",
)
UA = "iqf-files-guard-check/1"


def ask(base: str, path: str, extra: bytes = b"", timeout: float = 20.0) -> tuple:
    """(status, headers, first bytes of the body) of GET path with Range: bytes=0-0."""
    url = urlsplit(base)
    tls = url.scheme == "https"
    port = url.port or (443 if tls else 80)
    raw = socket.create_connection((url.hostname, port), timeout=timeout)
    sock = ssl.create_default_context().wrap_socket(raw, server_hostname=url.hostname) if tls else raw
    try:
        host = url.hostname if port in (80, 443) else f"{url.hostname}:{port}"
        head = (f"GET {quote(path)} HTTP/1.1\r\nHost: {host}\r\nUser-Agent: {UA}\r\n"
                "Accept: */*\r\nRange: bytes=0-0\r\nConnection: close\r\n").encode()
        sock.sendall(head + extra + b"\r\n")
        data = b""
        while len(data) < 65536:
            block = sock.recv(8192)
            if not block:
                break
            data += block
    finally:
        sock.close()
    top, _, body = data.partition(b"\r\n\r\n")
    lines = top.decode("latin-1").split("\r\n")
    status = int(lines[0].split()[1]) if lines and len(lines[0].split()) > 1 else 0
    headers = {k.strip().lower(): v.strip() for k, _, v in (line.partition(":") for line in lines[1:])}
    return status, headers, body[:8]


def handed_out(status: int, headers: dict, body: bytes) -> bool:
    """The file itself came back (whole or the one byte asked for)."""
    return status in (200, 206) and (body.startswith(b"%") or "pdf" in headers.get("content-type", ""))


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", default="https://quant.hfthnu.com")
    parser.add_argument("--guarded", default=GUARDED, help="a file that needs a sign-in")
    args = parser.parse_args(argv)
    failed = 0

    def report(name: str, ok: bool, status: int, note: str = "") -> None:
        nonlocal failed
        failed += not ok
        print(f"{'ok  ' if ok else 'FAIL'} {name}: {status}{' ' + note if note else ''}")

    status, headers, body = ask(args.base, args.guarded)
    report("no cookie", status == 302 and "files-login" in headers.get("location", ""), status, headers.get("location", "")[:60])

    status, headers, body = ask(args.base, args.guarded, b"Cookie: \x01\r\n")
    report("cookie with the byte 0x01", not handed_out(status, headers, body), status, headers.get("content-type", ""))

    pad = b"".join(b"X-Pad-%d: %s\r\n" % (i, b"a" * 7000) for i in range(3))
    status, headers, body = ask(args.base, args.guarded, pad)
    report("21 KB of request headers", not handed_out(status, headers, body), status, headers.get("content-type", ""))

    for path in OPEN:
        status, headers, body = ask(args.base, path)
        report("left open: " + path.rsplit("/", 1)[-1], status in (200, 206), status)

    print("all as it must be" if not failed else f"{failed} not as it must be")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
