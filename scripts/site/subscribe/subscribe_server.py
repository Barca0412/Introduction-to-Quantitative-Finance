#!/usr/bin/env python3
"""Weekly digest subscriptions for quant.hfthnu.com: subscribe, confirm, unsubscribe.

A tiny HTTP service (standard library + SQLite) that listens on 127.0.0.1 only; nginx forwards
https://quant.hfthnu.com/api/subscribe/ to it. See README.md in this folder.

What it stores, and nothing else: email, chosen finance domains (up to 3), status
(pending / subscribed / unsubscribed), two random tokens (confirm, unsubscribe) and timestamps,
the language of the mails and the page the sign-up came from; what a reader wrote as a suggestion
or as the reason for leaving; and, for each weekly mail, when a reader's mail program loaded it
and which links the reader followed, each with the IP address and User-Agent it came with.
A reader who unsubscribes takes the opens and clicks along.

Flow (double opt-in):
  POST /api/subscribe/              {"email", "domains": [...], "website": ""}  -> sends a confirm email
  GET  /api/subscribe/confirm?t=…    -> subscribed, redirects to /subscribe/confirmed
  GET  /api/subscribe/unsubscribe?t=… -> unsubscribed, redirects to /subscribe/unsubscribed
  POST /api/subscribe/unsubscribe?t=… -> same, for mail clients' one-click unsubscribe (RFC 8058)
  POST /api/subscribe/domains        {"t", "domains"} -> change topics (from the link in each digest)
  GET  /api/subscribe/domains?t=…    -> the reader's current topics, for the page that changes them
  POST /api/subscribe/feedback       {"t", "text"} -> a reader's suggestion (from the button in each digest)
  GET  /api/subscribe/status?w=…     -> {"confirmed": true|false}: lets the page that took the sign-up change by
                                        itself once the link in the mail was clicked, often on another device
  GET  /api/subscribe/go?w=…&u=…&s=…&r=… -> a link in a weekly mail: notes that reader r followed it,
                                        then sends the reader on to u. s signs w and u, so the service
                                        forwards only to addresses a mail really held
  GET  /api/subscribe/open?w=…&r=…   -> the 1×1 picture at the end of a weekly mail: notes that the mail of
                                        reader r was loaded (by the reader, or by a mail service's picture proxy)
  POST /api/subscribe/leaving        {"t", "reason", "text"} -> why a reader unsubscribed (the page after it asks)
  GET  /api/subscribe/account        -> the signed-in reader's weekly digest, for the personal page (/account/)
  POST /api/subscribe/account        {"subscribed"?, "topics"?, "language"?, "page"?} -> change it
                                      {"launch_notify": true|false, "page"?} -> ask for (or cancel) one mail when the
                                      new Agent connection opens (the "待上线" countdown, SkillsSoon.vue); `launch_notify`
                                      in both answers says whether the reader asked
                                      Both only when ACCOUNT_ENDPOINT=1: the reader is the one nginx names in
                                      X-Account-Email after checking the sign-in cookie (auth_request). The
                                      address was proved by the sign-in, so subscribing here needs no confirm mail.
  GET  /api/subscribe/files-login?u=… -> where nginx sends a reader who opened a guarded file under /files/ without
                                      signing in: on to that file's page on the site (reader or code page), which
                                      asks them to sign in. Here only because this is the Python service next to nginx.
The POST answer never says whether an address was already known, and neither does the status answer.

Mail modes (MAIL_MODE, or picked automatically):
  smtp   - SMTP is configured: the confirm mail goes out right away.
  queue  - no mail service yet (default without SMTP): the address is stored as pending and the
           reader is told a confirm mail will come before the first issue. Once SMTP is set up,
           `subscribe_server.py send-confirms` mails all of them.
  outbox - for tests and previews: mails are appended to the OUTBOX file and saved as .eml files
           in the folder next to it (<OUTBOX>.d/) instead of being sent.

Commands besides `serve`:
  count                      how many addresses per status
  send-confirms [--dry-run]  mail a confirm link to everyone who signed up before there was a mail service
  send-confirms --remind     one reminder to those who got a confirm mail 3+ days ago and did not click
  send-test --to ADDRESS     one sample confirm mail (--kind confirm | queued | remind | invite); its link confirms nobody
  send-test --to ADDRESS --week 2026-w50 [--picks …]   one sample weekly mail
  send-test … --lang en      the same in English (readers choose Chinese or English when signing up)
  preview-weekly --week 2026-w50 --out DIR   write the week's mails as files, one per set of interests; sends nothing
  send-weekly --week 2026-w50 [--dry-run]    the weekly mail to every confirmed reader, once (see weekly_mail.py)
  clicks --week 2026-w50 [--notify]          which links of that issue readers followed; --notify posts the short
                                             form to the Feishu group
  clicks --due --notify                      the same for every issue sent 3+ days ago and not yet posted (for cron)
  send-launch [--send]                       the one mail "the new Agent connection is open" to every reader who
                                             asked for it on the countdown; without --send it only lists them.
                                             Nobody gets it twice, a cancelled request gets nothing
  send-invite [--send]                       the one mail "the new site is open, sign in to confirm" to every reader
                                             still pending; without --send it only lists them. Nobody gets it twice

Feishu: if FEISHU_WEBHOOK (a custom group bot) is set, each new subscription and each
unsubscription is posted to that internal group. FEISHU_SECRET is needed only when the bot has
signature checking on. A failed post never fails the subscription.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import html
import json
import re
import secrets
import smtplib
import socket
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.request
from collections import Counter, defaultdict, deque
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from urllib.parse import parse_qs, quote, unquote, urlencode, urlsplit

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}$")
ID_RE = r"[a-z0-9][a-z0-9\-]{0,40}"
# an interest is a whole row (d:<domain>), a whole column (t:<task>) or one cell (d:<domain>|t:<task>)
PICK_RE = re.compile(rf"^(?:d:(?P<d>{ID_RE})(?:\|t:(?P<t>{ID_RE}))?|t:(?P<t2>{ID_RE}))$")
MAX_DOMAINS = 9
MAX_BODY = 16384  # room for a suggestion of FEEDBACK_MAX_CHARS characters, however the sender's JSON writes them
RATE_LIMIT = (60, 3600)  # subscribe requests per IP per hour; SUBSCRIBE_PER_IP_HOUR changes the 60 (a room on one Wi-Fi shares an IP)
CONFIRM_TTL_DAYS = 7
FEEDBACK_MAX_CHARS = 1000
FEEDBACK_PER_DAY = 5  # per reader, so that one link cannot flood the team's group
REMIND_AFTER_DAYS = 3  # one reminder, this long after the confirm mail, then nothing more
WATCH_TTL = 3600  # seconds for which the page that took a sign-up may ask whether the link was clicked
WATCH_MAX = 5000  # sign-ups being watched at one time; beyond that the oldest are forgotten
MAX_LINK = 2000  # characters of an address a weekly mail's link may lead to
MAX_UA = 400  # characters of a User-Agent kept
HITS_PER_READER = 30  # rows of detail kept per reader, issue and kind (opens, clicks); the counts go on
LEAVING_REASONS = ("too-often", "not-relevant", "language", "other")  # the choices on the page after unsubscribing
LEAVING_REASON_NAMES = {"too-often": "太频繁", "not-relevant": "内容不相关", "language": "语言不合适", "other": "其他"}
LEAVING_MAX_CHARS = 300
SOURCE_MAX = 200  # characters of the sign-up page's path kept
# The picture at the end of a weekly mail: a transparent GIF of one pixel.
PIXEL = base64.b64decode("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")
REPORT_AFTER_DAYS = 3  # `clicks --due`: an issue's clicks are summed up this long after it went out
# A mail gateway that checks links opens all of them at once; nobody reads that fast. This many links
# within this many seconds are not counted (a link the reader follows again later is).
SCAN_LINKS, SCAN_SECONDS = 4, 3
BEIJING = timezone(timedelta(hours=8))
# The site's colours (docs/.vitepress/theme/tokens.css), written out: mail clients know no CSS variables.
MAIL_BG, MAIL_PAPER, MAIL_INK, MAIL_MUTED, MAIL_ACCENT, MAIL_RULE = "#f7f7f7", "#ffffff", "#0d2a1c", "#5f6b64", "#f6e016", "#dfdfdf"
MAIL_SANS = "-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei','Helvetica Neue',Arial,sans-serif"
SITE_NAME = "AI+金融开放平台"
DOMAIN_NAMES = {
    "asset-pricing": "资产定价与因子", "trading": "交易与执行", "portfolio-risk": "组合与风险",
    "derivatives": "衍生品", "credit-banking": "信用、银行与支付", "corporate-finance": "公司金融与会计",
    "fin-nlp": "金融文本与舆情", "crypto-defi": "加密资产", "macro-policy": "宏观与政策",
    "insurance-household": "保险与个人金融", "market-structure": "市场结构与行为",
}
# The short names of the sign-up grid (docs/.vitepress/theme/i18n/messages/subscribe.mjs): mails show a
# reader's picks the way the reader saw them when choosing.
DOMAIN_SHORT = {
    "asset-pricing": "资产定价", "trading": "交易执行", "portfolio-risk": "组合风险", "derivatives": "衍生品",
    "credit-banking": "信用银行", "corporate-finance": "公司金融", "fin-nlp": "文本舆情", "crypto-defi": "加密资产",
    "macro-policy": "宏观政策", "insurance-household": "保险个人", "market-structure": "市场结构",
}
TASK_NAMES = {
    "forecasting": "预测", "pricing": "定价", "decision": "交易决策", "signal-mining": "因子挖掘",
    "understanding": "理解问答", "risk-assessment": "风险评估", "generation": "生成", "simulation": "市场模拟",
    "multi-task": "多任务",
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS subscribers (
  email          TEXT PRIMARY KEY,
  domains        TEXT NOT NULL DEFAULT '[]',
  status         TEXT NOT NULL CHECK (status IN ('pending', 'subscribed', 'unsubscribed')),
  confirm_token  TEXT UNIQUE,
  unsub_token    TEXT NOT NULL UNIQUE,
  created_at     TEXT NOT NULL,
  confirm_sent_at TEXT,
  confirmed_at   TEXT,
  unsubscribed_at TEXT,
  reminded_at    TEXT,
  lang           TEXT NOT NULL DEFAULT 'zh',  -- the language of the reader's mails: zh | en (chosen when signing up)
  page_lang      TEXT,                        -- the language of the page the reader signed up on; NULL before 2026-12-22
  source_page    TEXT,                        -- the path of the page whose subscribe box took the sign-up; NULL before 2026-12-23
  source         TEXT,                        -- which button opened the box (header, menu, auto, weekly, …)
  invited_at     TEXT                         -- when the one "the new site is open, sign in" mail went out (send-invite)
);
-- one row per weekly mail and reader, so that no issue reaches anybody twice
CREATE TABLE IF NOT EXISTS sends (
  week    TEXT NOT NULL,
  email   TEXT NOT NULL,
  status  TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'unknown')),
  at      TEXT NOT NULL,
  PRIMARY KEY (week, email)
);
-- what readers wrote on the page behind the digest's "反馈与建议" button
CREATE TABLE IF NOT EXISTS feedback (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  email   TEXT NOT NULL,
  text    TEXT NOT NULL,
  at      TEXT NOT NULL
);
-- which links of a weekly mail a reader followed: one row per issue, reader and link, however often
CREATE TABLE IF NOT EXISTS clicks (
  week     TEXT NOT NULL,
  email    TEXT NOT NULL,
  url      TEXT NOT NULL,
  first_at TEXT NOT NULL,
  last_at  TEXT NOT NULL,
  n        INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (week, email, url)
);
-- when a reader's weekly mail was loaded (the picture at its end): one row per issue and reader
CREATE TABLE IF NOT EXISTS opens (
  week     TEXT NOT NULL,
  email    TEXT NOT NULL,
  first_at TEXT NOT NULL,
  last_at  TEXT NOT NULL,
  n        INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (week, email)
);
-- every open and click, with where it came from; at most HITS_PER_READER rows per kind, issue and reader
CREATE TABLE IF NOT EXISTS hits (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  kind   TEXT NOT NULL CHECK (kind IN ('open', 'click')),
  week   TEXT NOT NULL,
  email  TEXT NOT NULL,
  url    TEXT,
  at     TEXT NOT NULL,
  ip     TEXT,
  ua     TEXT,
  proxy  TEXT              -- a mail service that fetched the picture for the reader: gmail, apple, yahoo, … ('' when none is known)
);
CREATE INDEX IF NOT EXISTS hits_reader ON hits (email, week, kind);
-- why readers left: what they ticked on the page after unsubscribing (one answer per address, the last one)
CREATE TABLE IF NOT EXISTS leaving (
  email   TEXT PRIMARY KEY,
  reason  TEXT NOT NULL,
  text    TEXT NOT NULL DEFAULT '',
  at      TEXT NOT NULL
);
-- readers who asked, on the "待上线" countdown, for one mail when the new Agent connection opens
CREATE TABLE IF NOT EXISTS launch_notify (
  email        TEXT PRIMARY KEY,
  lang         TEXT NOT NULL DEFAULT 'zh',  -- the language of the page they asked on, and so of the mail
  page         TEXT,                        -- the path of that page (/agent/, /account/, …)
  created_at   TEXT NOT NULL,
  notified_at  TEXT,                        -- when the mail went out; NULL until then
  cancelled_at TEXT                         -- when they took the request back; NULL while it stands
);
-- the service's own notes: the key that signs the links of the weekly mails, which issues' clicks were posted
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  at    TEXT NOT NULL
);
"""
WEEK_RE = re.compile(r"^\d{4}-w\d{2}$")
LANGS = ("zh", "en")  # the languages a reader can get the mails in
LANG_NAMES = {"zh": "中文", "en": "英文"}
# The sender's name on every mail, Chinese and English: the same as the mailbox's own name in Feishu, which the
# sign-in mails show. MAIL_FROM_NAME / MAIL_FROM_NAME_EN in config.env override it.
FROM_NAME = "AI + Finance Open Platform"
# Errors that say the mail server took nothing: safe to try again later.
NOT_SENT = (smtplib.SMTPRecipientsRefused, smtplib.SMTPSenderRefused, smtplib.SMTPDataError)
# Errors that say no mail of this run can go out: stop the batch.
NO_SERVICE = (smtplib.SMTPAuthenticationError, smtplib.SMTPConnectError, smtplib.SMTPHeloError,
              smtplib.SMTPNotSupportedError, ConnectionRefusedError, socket.gaierror)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def subscribe_limit(cfg: Dict[str, str]) -> int:
    """Subscribe requests one IP may make in an hour: SUBSCRIBE_PER_IP_HOUR, or RATE_LIMIT's default."""
    try:
        n = int(str(cfg.get("SUBSCRIBE_PER_IP_HOUR") or "").strip())
    except ValueError:
        return RATE_LIMIT[0]
    return n if n > 0 else RATE_LIMIT[0]


def load_config(path: Optional[str]) -> Dict[str, str]:
    """KEY=VALUE lines; # comments. Secrets (SMTP_PASS) live only in this file on the server."""
    cfg = {
        "HOST": "127.0.0.1",
        "PORT": "8731",
        "DB_PATH": str(Path.home() / "subscribe" / "subscribers.db"),
        "OUTBOX": str(Path.home() / "subscribe" / "outbox.txt"),
        "SITE_URL": "https://quant.hfthnu.com",
        "ALLOWED_ORIGINS": "https://quant.hfthnu.com,https://barca0412.github.io",
        "MAIL_FROM": "",
        "MAIL_FROM_NAME": FROM_NAME,
        "REPLY_TO": "",
        "SMTP_HOST": "",
        "SMTP_PORT": "465",
        "SMTP_USER": "",
        "SMTP_PASS": "",
        "SUBSCRIBE_PER_IP_HOUR": "",  # empty = RATE_LIMIT's 60
        "SEND_PAUSE": "2",  # seconds between two mails of a batch (send-confirms, send-weekly)
        # one <week>.json per issue, written by the site build (scripts/site/weekly_mail.mjs): a folder or a URL
        "WEEKLY_DATA": "/var/www/quant/weekly-mail",
        "DOMAINS": "",  # comma-separated allowed finance-domain ids; empty = accept any well-formed id
        "MAIL_MODE": "",  # smtp | queue | outbox; empty = smtp if SMTP is configured, else queue
        "FEISHU_WEBHOOK": "",
        "FEISHU_SECRET": "",
        # 1 only once nginx sets X-Account-Id / X-Account-Email itself on /api/subscribe/account (after checking the
        # sign-in) and clears them on every other /api/subscribe/ request; until then a client could send them.
        "ACCOUNT_ENDPOINT": "0",
    }
    if path and Path(path).exists():
        for line in Path(path).read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                cfg[k.strip()] = v.strip()
    return cfg


class Store:
    def __init__(self, db_path: str):
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(db_path, check_same_thread=False, isolation_level=None)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript(SCHEMA)
        columns = {row[1] for row in self.db.execute("PRAGMA table_info(subscribers)")}
        if "reminded_at" not in columns:
            self.db.execute("ALTER TABLE subscribers ADD COLUMN reminded_at TEXT")  # databases made before reminders
        if "lang" not in columns:  # databases made before readers chose a language: everyone so far reads Chinese
            self.db.execute("ALTER TABLE subscribers ADD COLUMN lang TEXT NOT NULL DEFAULT 'zh'")
        if "page_lang" not in columns:
            self.db.execute("ALTER TABLE subscribers ADD COLUMN page_lang TEXT")
        for column in ("source_page", "source", "invited_at"):  # databases made before these were noted
            if column not in columns:
                self.db.execute(f"ALTER TABLE subscribers ADD COLUMN {column} TEXT")
        self.lock = threading.Lock()

    def subscribe(self, email: str, domains: List[str], send: bool = True, lang: str = "zh",
                  page_lang: Optional[str] = None, source_page: Optional[str] = None,
                  source: Optional[str] = None) -> Optional[Dict]:
        """Store or refresh a subscription. Returns {"email", "confirm_token"} when this is a new or
        renewed sign-up (send a confirm mail if `send`, and notify), or None when nothing changed
        that needs a mail or a notification.

        send=False (queue mode): the address is stored as pending with confirm_sent_at empty;
        `pending_unsent()` + `mark_sent()` mail it later.

        lang: the language the reader chose for the mails (a new choice replaces the old one);
        page_lang: the language of the page the form was on, kept to see where readers come from;
        source_page and source: the page whose subscribe box it was and the button that opened the box.
        """
        with self.lock:
            row = self.db.execute("SELECT status, confirm_sent_at, domains FROM subscribers WHERE email=?", (email,)).fetchone()
            if row and not domains:
                # the small sign-up card has no topic grid: signing up there again must not wipe earlier picks
                domains = json.loads(row[2])
            token = secrets.token_urlsafe(24)
            ts = now_iso()
            sent_at = ts if send else None
            if row is None:
                self.db.execute(
                    "INSERT INTO subscribers (email, domains, status, confirm_token, unsub_token, created_at, confirm_sent_at, lang,"
                    " page_lang, source_page, source) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)",
                    (email, json.dumps(domains), token, secrets.token_urlsafe(24), ts, sent_at, lang, page_lang, source_page, source),
                )
            elif row[0] == "subscribed" or (row[0] == "pending" and not send and row[1] is None):
                # already in, or already queued: just update topics and language, no mail, no notification
                self.db.execute("UPDATE subscribers SET domains=?, lang=?, page_lang=COALESCE(?, page_lang) WHERE email=?",
                                (json.dumps(domains), lang, page_lang, email))
                return None
            else:
                # pending or unsubscribed: (re)start double opt-in, at most one mail per 10 minutes
                last = row[1]
                if send and last and time.time() - datetime.fromisoformat(last).timestamp() < 600:
                    return None
                self.db.execute(
                    "UPDATE subscribers SET domains=?, status='pending', confirm_token=?, confirm_sent_at=?, lang=?,"
                    " page_lang=COALESCE(?, page_lang), source_page=COALESCE(?, source_page), source=COALESCE(?, source) WHERE email=?",
                    (json.dumps(domains), token, sent_at, lang, page_lang, source_page, source, email),
                )
            return {"email": email, "confirm_token": token}

    def pending_unsent(self) -> List[Dict]:
        """Addresses that signed up while there was no mail service: no confirm mail went out yet."""
        rows = self.db.execute("SELECT email, domains, created_at, lang FROM subscribers"
                               " WHERE status='pending' AND confirm_sent_at IS NULL ORDER BY created_at")
        return [{"email": e, "domains": json.loads(d), "created_at": c, "lang": lang} for e, d, c, lang in rows]

    def pending_to_remind(self, days: int = REMIND_AFTER_DAYS) -> List[Dict]:
        """Addresses whose confirm mail went out `days` or more ago, not confirmed, never reminded."""
        before = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")
        rows = self.db.execute(
            "SELECT email, domains, confirm_token, lang FROM subscribers WHERE status='pending' AND confirm_token IS NOT NULL"
            " AND confirm_sent_at IS NOT NULL AND confirm_sent_at <= ? AND reminded_at IS NULL ORDER BY confirm_sent_at", (before,))
        return [{"email": e, "domains": json.loads(d), "confirm_token": t, "lang": lang} for e, d, t, lang in rows]

    def mark_reminded(self, email: str) -> None:
        """The reminder carries the same link as the first mail; its 7 days start again now."""
        ts = now_iso()
        with self.lock:
            self.db.execute("UPDATE subscribers SET reminded_at=?, confirm_sent_at=? WHERE email=? AND status='pending'", (ts, ts, email))

    def renew_token(self, email: str) -> str:
        """A fresh confirm token for a queued address, stamped as sent now (the 7-day clock starts)."""
        token = secrets.token_urlsafe(24)
        with self.lock:
            self.db.execute("UPDATE subscribers SET confirm_token=?, confirm_sent_at=? WHERE email=? AND status='pending'",
                            (token, now_iso(), email))
        return token

    def unmark_sent(self, email: str) -> None:
        with self.lock:
            self.db.execute("UPDATE subscribers SET confirm_sent_at=NULL WHERE email=? AND status='pending'", (email,))

    def active_count(self) -> int:
        return self.db.execute("SELECT count(*) FROM subscribers WHERE status IN ('pending', 'subscribed')").fetchone()[0]

    def domains_of(self, email: str) -> List[str]:
        row = self.db.execute("SELECT domains FROM subscribers WHERE email=?", (email,)).fetchone()
        return json.loads(row[0]) if row else []

    def lang_by_token(self, token: str) -> Optional[str]:
        """The mail language of the reader a confirm or unsubscribe link belongs to; None for an unknown token."""
        row = self.db.execute("SELECT lang FROM subscribers WHERE confirm_token=? OR unsub_token=?", (token, token)).fetchone()
        return row[0] if row else None

    def confirm(self, token: str) -> bool:
        with self.lock:
            row = self.db.execute(
                "SELECT email, confirm_sent_at FROM subscribers WHERE confirm_token=? AND status='pending'", (token,)
            ).fetchone()
            if not row:
                return False
            sent = datetime.fromisoformat(row[1]).timestamp() if row[1] else 0
            if time.time() - sent > CONFIRM_TTL_DAYS * 86400:
                return False
            self.db.execute(
                "UPDATE subscribers SET status='subscribed', confirmed_at=?, confirm_token=NULL WHERE email=?",
                (now_iso(), row[0]),
            )
            return True

    def confirmed_since(self, email: str, since: str) -> bool:
        """Whether `email` clicked its confirm link at or after `since` (a now_iso() time)."""
        row = self.db.execute("SELECT 1 FROM subscribers WHERE email=? AND status='subscribed' AND confirmed_at >= ?",
                              (email, since)).fetchone()
        return row is not None

    def unsubscribe(self, token: str) -> Optional[str]:
        """The email that was unsubscribed now, or None (unknown token or already unsubscribed)."""
        with self.lock:
            row = self.db.execute("SELECT email FROM subscribers WHERE unsub_token=? AND status != 'unsubscribed'", (token,)).fetchone()
            if not row:
                return None
            self.db.execute(
                "UPDATE subscribers SET status='unsubscribed', unsubscribed_at=?, confirm_token=NULL WHERE email=?",
                (now_iso(), row[0]),
            )
            for table in ("clicks", "opens", "hits"):  # who leaves takes the reading history along
                self.db.execute(f"DELETE FROM {table} WHERE email=?", (row[0],))
            return row[0]

    def set_domains(self, token: str, domains: List[str]) -> bool:
        with self.lock:
            cur = self.db.execute(
                "UPDATE subscribers SET domains=? WHERE unsub_token=? AND status='subscribed'", (json.dumps(domains), token)
            )
            return cur.rowcount > 0

    # ---- the signed-in reader's row, by the address the sign-in proved (the personal page) ----

    def account_state(self, email: str) -> Dict:
        row = self.db.execute("SELECT status, lang, domains FROM subscribers WHERE email=?", (email,)).fetchone()
        launch = {"launch_notify": self.launch_asked(email)}
        if not row:
            return {"weekly": "none", "subscribed": False, "lang": None, "topics": [], **launch}
        return {"weekly": row[0], "subscribed": row[0] == "subscribed", "lang": row[1] if row[1] in LANGS else "zh",
                "topics": json.loads(row[2] or "[]"), **launch}

    def launch_asked(self, email: str) -> bool:
        row = self.db.execute("SELECT cancelled_at FROM launch_notify WHERE email=?", (email,)).fetchone()
        return bool(row) and row[0] is None

    def launch_set(self, email: str, on: bool, lang: str = "zh", page: Optional[str] = None) -> bool:
        """Ask for the launch mail (on) or take it back. True when this changed something."""
        ts = now_iso()
        with self.lock:
            row = self.db.execute("SELECT cancelled_at FROM launch_notify WHERE email=?", (email,)).fetchone()
            if on:
                if row and row[0] is None:
                    return False
                if row:
                    self.db.execute("UPDATE launch_notify SET cancelled_at=NULL, lang=?, page=?, created_at=? WHERE email=?",
                                    (lang, page, ts, email))
                else:
                    self.db.execute("INSERT INTO launch_notify (email, lang, page, created_at) VALUES (?, ?, ?, ?)",
                                    (email, lang, page, ts))
                return True
            if not row or row[0] is not None:
                return False
            self.db.execute("UPDATE launch_notify SET cancelled_at=? WHERE email=?", (ts, email))
            return True

    def launch_count(self) -> int:
        return self.db.execute("SELECT COUNT(*) FROM launch_notify WHERE cancelled_at IS NULL").fetchone()[0]

    def launch_todo(self) -> List[Dict]:
        rows = self.db.execute("SELECT email, lang FROM launch_notify WHERE cancelled_at IS NULL AND notified_at IS NULL"
                               " ORDER BY created_at").fetchall()
        return [{"email": r[0], "lang": r[1] if r[1] in LANGS else "zh"} for r in rows]

    def launch_mark(self, email: str) -> None:
        with self.lock:
            self.db.execute("UPDATE launch_notify SET notified_at=? WHERE email=?", (now_iso(), email))

    def invite_todo(self) -> List[Dict]:
        """Addresses still pending (never confirmed) that have not had the sign-in invitation."""
        rows = self.db.execute("SELECT email, lang FROM subscribers WHERE status='pending' AND invited_at IS NULL"
                               " ORDER BY created_at").fetchall()
        return [{"email": r[0], "lang": r[1] if r[1] in LANGS else "zh"} for r in rows]

    def invite_mark(self, email: str) -> None:
        with self.lock:
            self.db.execute("UPDATE subscribers SET invited_at=? WHERE email=?", (now_iso(), email))

    def account_subscribe(self, email: str, lang: str, topics: List[str], page_lang: Optional[str]) -> Optional[str]:
        """Subscribed now, without a confirm mail. Returns what the row was before ('new', 'pending', 'unsubscribed'),
        or None when it was subscribed already."""
        ts = now_iso()
        with self.lock:
            row = self.db.execute("SELECT status FROM subscribers WHERE email=?", (email,)).fetchone()
            if row and row[0] == "subscribed":
                self.db.execute("UPDATE subscribers SET lang=?, domains=? WHERE email=?", (lang, json.dumps(topics), email))
                return None
            if row:
                self.db.execute(
                    "UPDATE subscribers SET status='subscribed', confirmed_at=?, confirm_token=NULL, unsubscribed_at=NULL,"
                    " lang=?, domains=?, source=COALESCE(source, 'account') WHERE email=?", (ts, lang, json.dumps(topics), email))
                return row[0]
            self.db.execute(
                "INSERT INTO subscribers (email, domains, status, unsub_token, created_at, confirmed_at, lang, page_lang,"
                " source_page, source) VALUES (?, ?, 'subscribed', ?, ?, ?, ?, ?, '/account/', 'account')",
                (email, json.dumps(topics), secrets.token_urlsafe(24), ts, ts, lang, page_lang))
            return "new"

    def account_unsubscribe(self, email: str) -> bool:
        row = self.db.execute("SELECT unsub_token FROM subscribers WHERE email=? AND status != 'unsubscribed'", (email,)).fetchone()
        return bool(row) and bool(self.unsubscribe(row[0]))  # the same as the link in the mails

    def account_update(self, email: str, topics: Optional[List[str]], lang: Optional[str]) -> None:
        """A reader who has a row (any status) changes topics or language from the personal page."""
        with self.lock:
            if topics is not None:
                self.db.execute("UPDATE subscribers SET domains=? WHERE email=?", (json.dumps(topics), email))
            if lang:
                self.db.execute("UPDATE subscribers SET lang=? WHERE email=?", (lang, email))

    def domains_by_token(self, token: str) -> Optional[List[str]]:
        """A confirmed reader's topics, found by the token in the reader's mails; None for an unknown token."""
        row = self.db.execute("SELECT domains FROM subscribers WHERE unsub_token=? AND status='subscribed'", (token,)).fetchone()
        return json.loads(row[0]) if row else None

    def add_feedback(self, token: str, text: str) -> Optional[str]:
        """Keep what a confirmed reader wrote. Returns the reader's address, "" when the reader has
        written FEEDBACK_PER_DAY times in the last 24 hours, None for an unknown token."""
        since = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat(timespec="seconds")
        with self.lock:
            row = self.db.execute("SELECT email FROM subscribers WHERE unsub_token=? AND status='subscribed'", (token,)).fetchone()
            if not row:
                return None
            (recent,) = self.db.execute("SELECT COUNT(*) FROM feedback WHERE email=? AND at>?", (row[0], since)).fetchone()
            if recent >= FEEDBACK_PER_DAY:
                return ""
            self.db.execute("INSERT INTO feedback (email, text, at) VALUES (?, ?, ?)", (row[0], text, now_iso()))
            return row[0]

    def feedback(self, limit: int = 50) -> List[Dict]:
        """The newest suggestions first."""
        rows = self.db.execute("SELECT at, email, text FROM feedback ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [{"at": at, "email": address, "text": text} for at, address, text in rows]

    def all_picks(self) -> List[Tuple[str, List[str]]]:
        """(language, topics) of everyone who is in or still has to confirm, without the addresses (for previews)."""
        return [(lang if lang in LANGS else "zh", json.loads(d))
                for d, lang in self.db.execute("SELECT domains, lang FROM subscribers WHERE status IN ('pending', 'subscribed')")]

    def sends(self, week: str) -> Dict[str, str]:
        return dict(self.db.execute("SELECT email, status FROM sends WHERE week=?", (week,)).fetchall())

    def mark_send(self, week: str, email: str, status: Optional[str]) -> None:
        """Record what happened to one reader's copy of an issue; None forgets the row (nothing went out)."""
        with self.lock:
            if status is None:
                self.db.execute("DELETE FROM sends WHERE week=? AND email=?", (week, email))
            else:
                self.db.execute("INSERT OR REPLACE INTO sends (week, email, status, at) VALUES (?, ?, ?, ?)", (week, email, status, now_iso()))

    def subscribed(self) -> List[Dict]:
        rows = self.db.execute("SELECT email, domains, unsub_token, lang FROM subscribers WHERE status='subscribed' ORDER BY email")
        return [{"email": e, "domains": json.loads(d), "unsub_token": t, "lang": lang if lang in LANGS else "zh"} for e, d, t, lang in rows]

    def note(self, key: str) -> Optional[Tuple[str, str]]:
        """(value, when it was written) of one of the service's own notes."""
        return self.db.execute("SELECT value, at FROM meta WHERE key=?", (key,)).fetchone()

    def set_note(self, key: str, value: str) -> None:
        with self.lock:
            self.db.execute("INSERT OR REPLACE INTO meta (key, value, at) VALUES (?, ?, ?)", (key, value, now_iso()))

    def link_key(self) -> bytes:
        """The key that signs the links of the weekly mails; made the first time it is needed. Whoever
        opens the database first makes it (the service or a command): both then read the same one."""
        with self.lock:
            self.db.execute("INSERT OR IGNORE INTO meta (key, value, at) VALUES ('link-key', ?, ?)", (secrets.token_hex(32), now_iso()))
        return bytes.fromhex(self.note("link-key")[0])

    def _reader(self, links: "Links", reader: str) -> Optional[str]:
        """The confirmed reader's address that a mark in a weekly mail stands for."""
        return next((e for (e,) in self.db.execute("SELECT email FROM subscribers WHERE status='subscribed'")
                     if hmac.compare_digest(links.reader(e).encode(), reader.encode())), None)

    def _hit(self, kind: str, week: str, email: str, url: Optional[str], now: str, ip: str, ua: str) -> None:
        """One row of detail, while the reader has fewer than HITS_PER_READER of this kind in this issue."""
        (n,) = self.db.execute("SELECT count(*) FROM hits WHERE email=? AND week=? AND kind=?", (email, week, kind)).fetchone()
        if n < HITS_PER_READER:
            self.db.execute("INSERT INTO hits (kind, week, email, url, at, ip, ua, proxy) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                            (kind, week, email, url, now, (ip or "")[:64], (ua or "")[:MAX_UA], mail_proxy(ua, ip)))

    def add_click(self, links: "Links", reader: str, week: str, url: str, ip: str = "", ua: str = "") -> bool:
        """Note that the confirmed reader whom `reader` stands for followed a link of an issue."""
        with self.lock:
            email = self._reader(links, reader)
            if not email:
                return False
            now = now_iso()
            again = self.db.execute("UPDATE clicks SET last_at=?, n=n+1 WHERE week=? AND email=? AND url=?", (now, week, email, url))
            if not again.rowcount:
                self.db.execute("INSERT INTO clicks (week, email, url, first_at, last_at, n) VALUES (?, ?, ?, ?, ?, 1)",
                                (week, email, url, now, now))
            self._hit("click", week, email, url, now, ip, ua)
            return True

    def add_open(self, links: "Links", reader: str, week: str, ip: str = "", ua: str = "") -> bool:
        """Note that the weekly mail of the confirmed reader whom `reader` stands for was loaded."""
        with self.lock:
            email = self._reader(links, reader)
            if not email:
                return False
            now = now_iso()
            again = self.db.execute("UPDATE opens SET last_at=?, n=n+1 WHERE week=? AND email=?", (now, week, email))
            if not again.rowcount:
                self.db.execute("INSERT INTO opens (week, email, first_at, last_at, n) VALUES (?, ?, ?, ?, 1)", (week, email, now, now))
            self._hit("open", week, email, None, now, ip, ua)
            return True

    def opens(self, week: str) -> List[Dict]:
        rows = self.db.execute("SELECT email, first_at, last_at, n FROM opens WHERE week=? ORDER BY first_at", (week,))
        return [{"email": e, "first_at": a, "last_at": b, "n": n} for e, a, b, n in rows]

    def hits(self, week: str, kind: Optional[str] = None) -> List[Dict]:
        rows = self.db.execute("SELECT kind, email, url, at, ip, ua, proxy FROM hits WHERE week=? AND (? IS NULL OR kind=?) ORDER BY at",
                               (week, kind, kind))
        return [dict(zip(("kind", "email", "url", "at", "ip", "ua", "proxy"), r)) for r in rows]

    def add_leaving(self, token: str, reason: str, text: str) -> Optional[str]:
        """Why a reader who has unsubscribed left; the address, or None for a token of nobody who left."""
        with self.lock:
            row = self.db.execute("SELECT email FROM subscribers WHERE unsub_token=? AND status='unsubscribed'", (token,)).fetchone()
            if not row:
                return None
            self.db.execute("INSERT OR REPLACE INTO leaving (email, reason, text, at) VALUES (?, ?, ?, ?)", (row[0], reason, text, now_iso()))
            return row[0]

    def clicks(self, week: str) -> List[Dict]:
        rows = self.db.execute("SELECT email, url, first_at, last_at, n FROM clicks WHERE week=? ORDER BY email, first_at, url", (week,))
        return [{"email": e, "url": u, "first_at": a, "last_at": b, "n": n} for e, u, a, b, n in rows]

    def first_sends(self) -> Dict[str, str]:
        """{issue: when its first mail went out}."""
        return dict(self.db.execute("SELECT week, MIN(at) FROM sends WHERE status='sent' GROUP BY week").fetchall())

    def counts(self) -> Dict[str, int]:
        return dict(self.db.execute("SELECT status, count(*) FROM subscribers GROUP BY status").fetchall())


class Mailer:
    def __init__(self, cfg: Dict[str, str]):
        self.cfg = cfg
        mode = (cfg.get("MAIL_MODE") or "").strip().lower()
        if mode not in ("smtp", "queue", "outbox"):
            mode = "smtp" if (cfg["SMTP_HOST"] and cfg["MAIL_FROM"]) else "queue"
        self.mode = mode

    @property
    def sends_now(self) -> bool:
        return self.mode in ("smtp", "outbox")

    def message(self, to: str, subject: str, text: str, html: Optional[str] = None, headers: Optional[Dict[str, str]] = None,
                images: Optional[Dict[str, bytes]] = None, lang: str = "zh") -> EmailMessage:
        """`images` ({content id: PNG bytes}) travel inside the mail and show where the page says "cid:<id>"."""
        cfg = self.cfg
        msg = EmailMessage()
        msg["Subject"] = subject
        name = (cfg.get("MAIL_FROM_NAME_EN") or FROM_NAME) if lang == "en" else cfg["MAIL_FROM_NAME"]
        msg["From"] = formataddr((name, cfg["MAIL_FROM"] or "noreply@localhost"))
        msg["To"] = to
        msg["Date"] = formatdate(localtime=True)
        msg["Message-ID"] = make_msgid(domain=(cfg["MAIL_FROM"].split("@")[-1] or "localhost"))
        if cfg.get("REPLY_TO"):
            msg["Reply-To"] = cfg["REPLY_TO"]
        for k, v in (headers or {}).items():
            msg[k] = v
        msg.set_content(text)
        if html:
            msg.add_alternative(html, subtype="html")
            page = msg.get_payload()[-1]
            for cid, data in (images or {}).items():
                page.add_related(data, maintype="image", subtype="png", cid=f"<{cid}>", filename=f"{cid}.png", disposition="inline")
        return msg

    def send(self, to: str, subject: str, text: str, html: str, headers: Optional[Dict[str, str]] = None,
             images: Optional[Dict[str, bytes]] = None, lang: str = "zh") -> None:
        """Every mail to a reader has a designed page (`html`); `text` is only its fallback for programs that show none."""
        if not html:
            raise ValueError("a mail needs its HTML page")
        cfg = self.cfg
        msg = self.message(to, subject, text, html, headers, images, lang)
        if self.mode == "queue":
            raise RuntimeError("no mail service configured (MAIL_MODE=queue)")
        if self.mode == "outbox":
            Path(cfg["OUTBOX"]).parent.mkdir(parents=True, exist_ok=True)
            with open(cfg["OUTBOX"], "a", encoding="utf-8") as fh:
                fh.write(f"===== {now_iso()} To: {to}\nSubject: {subject}\n{text}\n\n")
            folder = Path(cfg["OUTBOX"] + ".d")  # the same mails as files a mail program or a browser can open
            folder.mkdir(parents=True, exist_ok=True)
            (folder / f"{len(list(folder.glob('*.eml'))) + 1:03d}.eml").write_bytes(bytes(msg))
            return
        port = int(cfg["SMTP_PORT"])
        if port == 465:
            with smtplib.SMTP_SSL(cfg["SMTP_HOST"], port, timeout=30) as s:
                s.login(cfg["SMTP_USER"], cfg["SMTP_PASS"])
                s.send_message(msg)
        else:
            with smtplib.SMTP(cfg["SMTP_HOST"], port, timeout=30) as s:
                s.starttls()
                s.login(cfg["SMTP_USER"], cfg["SMTP_PASS"])
                s.send_message(msg)


def pick_names(picks: List[str]) -> List[str]:
    """The reader's interests as they read in a mail: '交易执行 × 预测', '衍生品（全部任务）', '预测（全部领域）'."""
    out = []
    for key in picks:
        m = PICK_RE.match(key if ":" in key else f"d:{key}")
        if not m:
            continue
        d, t = m.group("d"), m.group("t") or m.group("t2")
        dn, tn = DOMAIN_SHORT.get(d or "", d), TASK_NAMES.get(t or "", t)
        out.append(f"{dn} × {tn}" if d and t else (f"{dn}（全部任务）" if d else f"{tn}（全部领域）"))
    return out


def beijing_day(iso: str) -> str:
    """'12 月 3 日' for a stored UTC timestamp, in Beijing time; '' when it cannot be read."""
    try:
        day = datetime.fromisoformat(iso).astimezone(BEIJING)
    except (TypeError, ValueError):
        return ""
    return f"{day.month} 月 {day.day} 日"


def english_day(iso: str) -> str:
    """'December 3' for a stored UTC timestamp, in Beijing time; '' when it cannot be read."""
    try:
        day = datetime.fromisoformat(iso).astimezone(BEIJING)
    except (TypeError, ValueError):
        return ""
    return f"{day.strftime('%B')} {day.day}"


def confirm_words(lang: str, host: str, names: List[str], day: str, reminder: bool) -> Dict[str, str]:
    """Everything the confirm mail says, in the reader's language (Chinese: formal, "您")."""
    if lang == "en":
        return {
            "html": "en", "greeting": "Hi there!", "h1": "Confirm your subscription to AI × Finance Weekly",
            "subject": ("Reminder: please confirm your subscription to AI × Finance Weekly" if reminder
                        else "Please confirm your subscription: AI × Finance Weekly"),
            "lead": (f"You recently subscribed to AI × Finance Weekly at {host} but have not yet confirmed your email address. "
                     "Please click the button below to complete your subscription. If you no longer wish to subscribe, simply ignore "
                     "this email; we will not remind you again." if reminder else
                     "Thank you for subscribing to AI × Finance Weekly. Please click the button below to confirm your email. "
                     "Once confirmed, you will receive a new issue every week."),
            "late": (f"When you subscribed on {day}, our mailing service was not yet set up, so this confirmation comes late. "
                     "We apologise for the delay.") if day else "",
            "button": "Confirm subscription", "link_word": "link",
            "topics_head": "Your topics",
            "topics": ("You chose: " + ", ".join(names) + "." if names
                       else "You did not choose any topics, so each issue's papers are spread evenly across all topics."),
            "topics_more": ("Each issue picks papers from these topics first and fills the rest from other topics. " if names else "")
                           + "You can change your topics at any time from the link at the bottom of each issue.",
            "issue_head": "What you will get",
            "issue": ("The week's 5 biggest AI × finance stories, a handful of other news worth reading and about 10 new "
                      "papers, each with a short summary and a link to the original source."),
            "sample_text": "Read the latest issue",
            "valid": (f"This link is valid for {CONFIRM_TTL_DAYS} days. If you did not sign up, please ignore this email; we will "
                      "not email this address again."),
            "fallback": "If the button does not work, copy this link into your browser:",
            "preheader": "Once confirmed, you will receive global AI × finance news and new papers every week.",
            "site_name": "AI + Finance Open Platform", "colon": ": ",
        }
    return {
        "html": "zh-CN", "greeting": "您好：", "h1": "确认订阅 AI × 金融周报",
        "subject": "提醒：请确认订阅 AI × 金融周报" if reminder else "请确认订阅：AI × 金融周报",
        "lead": ("您此前在 " + host + " 订阅了「AI × 金融周报」，目前尚未完成邮箱确认。"
                 "请点击下方按钮完成订阅。如无需订阅，请忽略本邮件，我们不会再次提醒。" if reminder else
                 "感谢您订阅「AI × 金融周报」。为确认该邮箱由您本人使用，请点击下方按钮完成确认。"
                 "确认后，您将每周收到最新一期周报。"),
        "late": f"您于 {day}提交订阅时，我们的发信邮箱尚未开通，确认邮件因此延迟至今，敬请谅解。" if day else "",
        "button": "确认订阅", "link_word": "链接",
        "topics_head": "关注方向",
        "topics": ("您选择的方向：" + "、".join(names) + "。" if names
                   else "您未选择关注方向，每期论文将在各方向中均衡选取。"),
        "topics_more": ("每期论文将优先从上述方向中选取，其余由其他方向补充。" if names else "") + "您可随时通过周报邮件底部的链接调整。",
        "issue_head": "周报内容",
        "issue": "每期周报汇总本周 5 条头条、数条其他要闻，以及约 10 篇 AI × 金融领域的新论文，均附中文摘要与原文链接。",
        "sample_text": "查看最近一期",
        "valid": f"本确认链接 {CONFIRM_TTL_DAYS} 天内有效。如非本人操作，请忽略本邮件，我们不会再向该地址发送邮件。",
        "fallback": "如按钮无法点击，请将以下链接复制到浏览器中打开：",
        "preheader": "确认后，您将每周收到全球 AI × 金融要闻与最新论文。",
        "site_name": SITE_NAME, "colon": "：",
    }


def confirm_mail(cfg: Dict[str, str], token: str, picks: Optional[List[str]] = None,
                 queued_since: Optional[str] = None, reminder: bool = False, lang: str = "zh") -> Dict[str, str]:
    """The confirm mail as {"subject", "text", "html"}, in the language the reader chose.

    queued_since: the sign-up time of an address that waited for the mail service (`send-confirms`);
    the mail then says why it comes late. reminder: the one follow-up to an address that did not click.
    """
    lang = lang if lang in LANGS else "zh"
    site = cfg["SITE_URL"].rstrip("/")
    # the language travels in the link, so that even an expired link lands on a page in the reader's language
    link = f"{site}/api/subscribe/confirm?{urlencode({'t': token, **({'l': 'en'} if lang == 'en' else {})})}"
    sample = f"{site}/en/news/" if lang == "en" else f"{site}/weekly/"
    host = urlsplit(site).netloc or site
    home = f"{site}/en/" if lang == "en" else site
    host_shown = f"{host}/en" if lang == "en" else host
    if lang == "en":
        import weekly_mail as wm
        names = wm.pick_names(picks or [], "en")
        day = english_day(queued_since) if queued_since else ""
    else:
        names = pick_names(picks or [])
        day = beijing_day(queued_since) if queued_since else ""
    w = confirm_words(lang, host, names, day, reminder)
    subject, lead, late, topics, topics_more, issue, valid, fallback = (
        w["subject"], w["lead"], w["late"], w["topics"], w["topics_more"], w["issue"], w["valid"], w["fallback"])
    lead_text = lead.replace("下方按钮", "下方链接").replace("the button below", "the link below")

    text = "\n".join([
        w["greeting"], "", lead_text, *([late] if late else []), "", f"{w['button']}{w['colon']}{link}", "",
        f"{w['topics_head']}{w['colon']}{topics}", topics_more, "",
        f"{w['issue_head']}{w['colon']}{issue.strip()}", f"{w['sample_text']}{w['colon']}{sample}", "", valid, "",
        w["site_name"], home,
    ]) + "\n"

    e = html.escape
    p = f"margin:0 0 14px;font-size:16px;line-height:27px;color:{MAIL_INK};"
    small = f"margin:0;font-size:13px;line-height:21px;color:{MAIL_MUTED};"
    head = f"margin:0 0 4px;font-size:15px;line-height:24px;font-weight:700;color:{MAIL_INK};"
    para = f"margin:0 0 16px;font-size:15px;line-height:25px;color:{MAIL_INK};"
    rule = f'<tr><td style="padding:8px 32px 0;" class="px"><div style="border-top:1px solid {MAIL_RULE};font-size:0;line-height:0;">&nbsp;</div></td></tr>'
    body = f"""<!doctype html>
<html lang="{w['html']}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>{e(subject)}</title>
<style>
  body {{ margin:0; padding:0; }}
  @media only screen and (max-width: 620px) {{
    .wrap {{ width:100% !important; }}
    .px {{ padding-left:20px !important; padding-right:20px !important; }}
    .h1 {{ font-size:21px !important; line-height:30px !important; }}
  }}
</style></head>
<body style="margin:0;padding:0;background:{MAIL_BG};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:{MAIL_BG};">{e(w['preheader'])}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{MAIL_BG};font-family:{MAIL_SANS};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" class="wrap" width="560" cellpadding="0" cellspacing="0" border="0" style="width:560px;max-width:560px;background:{MAIL_PAPER};border:1px solid {MAIL_RULE};border-radius:16px;">
<tr><td class="px" style="padding:32px 32px 0;">
  <h1 class="h1" style="margin:0 0 18px;font-size:24px;line-height:34px;font-weight:700;color:{MAIL_INK};">{e(w['h1'])}</h1>
  <p style="{p}">{e(w['greeting'])}</p>
  <p style="{p}">{e(lead)}</p>
  {f'<p style="{p}">{e(late)}</p>' if late else ''}
</td></tr>
<tr><td class="px" align="center" style="padding:10px 32px 0;text-align:center;">
  <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;"><tr>
    <td align="center" bgcolor="{MAIL_ACCENT}" style="background:{MAIL_ACCENT};border-radius:999px;">
      <a href="{e(link)}" style="display:inline-block;padding:13px 44px;font-size:16px;line-height:22px;font-weight:700;color:{MAIL_INK};text-decoration:none;font-family:{MAIL_SANS};">{e(w['button'])}</a>
    </td></tr></table>
  <p style="{small}padding-top:16px;text-align:center;">{e(fallback)}<br><a href="{e(link)}" style="color:{MAIL_MUTED};word-break:break-all;">{e(link)}</a></p>
</td></tr>
<tr><td style="font-size:0;line-height:0;height:22px;">&nbsp;</td></tr>
{rule}
<tr><td class="px" style="padding:20px 32px 0;">
  <p style="{head}">{e(w['topics_head'])}</p>
  <p style="{para}margin-bottom:8px;">{e(topics)}</p>
  <p style="{para}">{e(topics_more)}</p>
  <p style="{head}">{e(w['issue_head'])}</p>
  <p style="{para}margin-bottom:10px;">{e(issue)}</p>
  <p style="margin:0 0 22px;font-size:15px;line-height:25px;"><a href="{e(sample)}" style="color:{MAIL_INK};font-weight:700;white-space:nowrap;">{e(w['sample_text'])} →</a></p>
  <p style="{small}">{e(valid)}</p>
</td></tr>
<tr><td class="px" align="right" style="padding:26px 32px 30px;text-align:right;">
  <p style="margin:0;font-size:14.5px;line-height:23px;font-weight:700;color:{MAIL_INK};">{e(w['site_name'])}</p>
  <p style="margin:0;font-size:13.5px;line-height:22px;"><a href="{e(home)}" style="color:{MAIL_INK};">{e(host_shown)}</a></p>
</td></tr>
</table>
</td></tr></table>
</body></html>
"""
    return {"subject": subject, "text": text, "html": body}


def send_confirm(mailer: Mailer, cfg: Dict[str, str], to: str, token: str, picks: Optional[List[str]] = None,
                 queued_since: Optional[str] = None, reminder: bool = False, subject_prefix: str = "", lang: str = "zh") -> None:
    mail = confirm_mail(cfg, token, picks, queued_since=queued_since, reminder=reminder, lang=lang)
    # no auto-replies ("out of office") back to the sending mailbox
    mailer.send(to, subject_prefix + mail["subject"], mail["text"], html=mail["html"],
                headers={"Auto-Submitted": "auto-generated", "X-Auto-Response-Suppress": "All"}, lang=lang)


class Feishu:
    """Posts short text messages to an internal Feishu group through a custom bot. Never raises."""

    def __init__(self, cfg: Dict[str, str]):
        self.url = cfg.get("FEISHU_WEBHOOK", "").strip()
        self.secret = cfg.get("FEISHU_SECRET", "").strip()

    def payload(self, text: str, ts: Optional[int] = None) -> Dict:
        body: Dict = {"msg_type": "text", "content": {"text": text}}
        if self.secret:
            ts = ts or int(time.time())
            string_to_sign = f"{ts}\n{self.secret}"
            sign = base64.b64encode(hmac.new(string_to_sign.encode(), digestmod=hashlib.sha256).digest()).decode()
            body.update(timestamp=str(ts), sign=sign)
        return body

    def _post(self, text: str) -> None:
        try:
            req = urllib.request.Request(self.url, data=json.dumps(self.payload(text)).encode(),
                                         headers={"Content-Type": "application/json"}, method="POST")
            with urllib.request.urlopen(req, timeout=10) as r:
                answer = json.loads(r.read() or b"{}")
            if answer.get("code", 0) not in (0, None):
                sys.stderr.write(f"{now_iso()} feishu rejected: code {answer.get('code')}\n")
        except Exception as exc:
            sys.stderr.write(f"{now_iso()} feishu post failed: {type(exc).__name__}\n")

    def notify(self, text: str, wait: bool = False) -> None:
        if not self.url:
            return
        t = threading.Thread(target=self._post, args=(text,), daemon=True)
        t.start()
        if wait:
            t.join()


def domain_label(picks: List[str]) -> str:
    def one(key: str) -> str:
        m = PICK_RE.match(key if ":" in key else f"d:{key}")
        if not m:
            return key
        d, t = m.group("d"), m.group("t") or m.group("t2")
        dn, tn = DOMAIN_NAMES.get(d or "", d), TASK_NAMES.get(t or "", t)
        return f"{dn}×{tn}" if d and t else (f"{dn}（整行）" if d else f"{tn}（整列）")
    return "、".join(one(k) for k in picks) or "全部"


class RateLimiter:
    def __init__(self, limit: int, window: int):
        self.limit, self.window = limit, window
        self.hits: Dict[str, deque] = defaultdict(deque)
        self.lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self.lock:
            q = self.hits[key]
            while q and now - q[0] > self.window:
                q.popleft()
            if len(q) >= self.limit:
                return False
            q.append(now)
            return True


CODE_ROOT = "资料/研报复现代码/"  # scripts/site/library_files.mjs


LIMIT_RE = re.compile(r"limit=(confirm|no_points|download_cap|read_cap)&")


def file_page(uri: str, limit: str = "") -> str:
    """The page on the site for a guarded file under /files/ (a path on this site, never another host).
    With `limit` (why the file was not handed out today) the page says so."""
    page = _file_page(uri)
    return page + ("&" if "?" in page else "?") + "limit=" + limit if limit else page


def _file_page(uri: str) -> str:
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


def clean_domains(raw, allowed: List[str], tasks: Optional[List[str]] = None) -> Optional[List[str]]:
    """Normalise the reader's interests: up to 9 of 'd:<domain>', 't:<task>', 'd:<domain>|t:<task>'.
    A bare domain id (older form) is read as 'd:<id>'. Returns None for anything invalid."""
    tasks = list(TASK_NAMES) if tasks is None else tasks
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > MAX_DOMAINS:
        return None
    out = []
    for item in raw:
        if not isinstance(item, str):
            return None
        key = item if ":" in item else f"d:{item}"
        m = PICK_RE.match(key)
        if not m:
            return None
        d, t = m.group("d"), m.group("t") or m.group("t2")
        if (d and allowed and d not in allowed) or (t and t not in tasks):
            return None
        if key not in out:
            out.append(key)
    return out


def clean_feedback(raw) -> Optional[str]:
    """What a reader wrote, as plain text: no control characters, at most two blank lines in a row.
    None when it is empty, too long or not text."""
    if not isinstance(raw, str):
        return None
    text = "".join(ch for ch in raw.replace("\r\n", "\n").replace("\r", "\n") if ch in "\n\t" or ch.isprintable())
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text if 0 < len(text) <= FEEDBACK_MAX_CHARS else None


def mail_proxy(ua: str, ip: str = "") -> str:
    """The mail service that fetched a weekly mail's picture on the reader's behalf, from the User-Agent;
    '' when it looks like the reader's own mail program. Such fetches say that the mail arrived and was
    (or may soon be) shown, not who read it, and their IP address is the service's, not the reader's:
      gmail   Gmail loads pictures through its proxy (GoogleImageProxy) when the mail is opened;
      apple   Apple Mail's privacy protection loads every picture of a mail in advance, opened or not,
              and says only "Mozilla/5.0";
      yahoo, outlook, qq, netease, feishu: the same for these services' proxies, where they name themselves."""
    ua = ua or ""
    low = ua.lower()
    for needle, name in (("googleimageproxy", "gmail"), ("ggpht.com", "gmail"), ("yahoomailproxy", "yahoo"),
                         ("outlook", "outlook"), ("ms-office", "outlook"), ("qqmail", "qq"), ("netease", "netease"),
                         ("mail.163", "netease"), ("feishu", "feishu"), ("lark", "feishu")):
        if needle in low:
            return name
    if ua.strip() == "Mozilla/5.0":
        return "apple"
    return ""


class Links:
    """Signs what the links of a weekly mail lead to, and makes the mark that stands for a reader in them.

    A mark only says who followed a link. It is not the reader's token: a reader who passes a link
    from the mail on gives nobody the means to unsubscribe them or to change their topics."""

    def __init__(self, key: bytes):
        self.key = key

    def _mac(self, *parts: str) -> str:
        return base64.urlsafe_b64encode(hmac.new(self.key, "\n".join(parts).encode(), hashlib.sha256).digest())[:16].decode()

    def sign(self, week: str, url: str) -> str:
        return self._mac("link", week, url)

    def reader(self, email: str) -> str:
        return self._mac("reader", email)

    def signed(self, week: str, url: str, signature: str) -> bool:
        return hmac.compare_digest(self.sign(week, url).encode(), signature.encode())


def stored_links(db_path: str) -> Optional[Links]:
    """The signer, read without opening the database for writing; None where no key was made yet."""
    db = None
    try:
        db = sqlite3.connect(f"file:{quote(str(db_path))}?mode=ro", uri=True)
        row = db.execute("SELECT value FROM meta WHERE key='link-key'").fetchone()
        return Links(bytes.fromhex(row[0])) if row else None
    except (sqlite3.Error, ValueError):
        return None
    finally:
        if db is not None:
            db.close()


class Watchers:
    """Lets the page that took a sign-up learn that the link in the mail was clicked.

    Each sign-up request gets a random key, kept in memory only, never on disk: key -> (email, when).
    The page asks with that key. The answer is "confirmed" only for a click after `when`, so a key
    never tells whether its address was subscribed before, and every request gets one, known address or not.
    """

    def __init__(self, ttl: int = WATCH_TTL, limit: int = WATCH_MAX):
        self.ttl, self.limit = ttl, limit
        self.items: Dict[str, Tuple[str, str, float]] = {}  # insertion order = age
        self.lock = threading.Lock()

    def add(self, email: str) -> str:
        key = secrets.token_urlsafe(18)
        with self.lock:
            now = time.monotonic()
            for old in [k for k, v in self.items.items() if now - v[2] > self.ttl]:
                del self.items[old]
            while len(self.items) >= self.limit:
                del self.items[next(iter(self.items))]
            self.items[key] = (email, now_iso(), now)
        return key

    def get(self, key: str) -> Optional[Tuple[str, str]]:
        """(email, since) for a key that is still watched, else None."""
        with self.lock:
            item = self.items.get(key)
            if item and time.monotonic() - item[2] > self.ttl:
                del self.items[key]
                item = None
        return (item[0], item[1]) if item else None


def make_handler(store: Store, mailer: Mailer, cfg: Dict[str, str], limiter: RateLimiter, feishu: Optional[Feishu] = None,
                 watchers: Optional[Watchers] = None):
    feishu = feishu or Feishu({})
    watchers = watchers or Watchers()
    allowed_origins = {o.strip() for o in cfg["ALLOWED_ORIGINS"].split(",") if o.strip()}
    allowed_domains = [d.strip() for d in cfg["DOMAINS"].split(",") if d.strip()]
    site = cfg["SITE_URL"].rstrip("/")
    links = Links(store.link_key())

    class Handler(BaseHTTPRequestHandler):
        server_version = "subscribe"
        sys_version = ""

        def log_message(self, fmt, *args):  # no IPs or emails in logs
            if urlsplit(self.path).path.rstrip("/") == "/api/subscribe/status":
                return  # asked every few seconds by each waiting page: would only fill the log
            sys.stderr.write(f"{now_iso()} {self.command} {urlsplit(self.path).path} {args[1] if len(args) > 1 else ''}\n")

        def _ip(self) -> str:
            return self.headers.get("X-Real-IP") or self.client_address[0]

        def _cors(self):
            origin = self.headers.get("Origin")
            if origin in allowed_origins:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def _json(self, code: int, body: Dict):
            data = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(code)
            self._cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _redirect(self, path: str):
            self.send_response(303)
            self.send_header("Location", site + path)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()

        def _go(self, note: bool):
            """A link in a weekly mail: on to the address it stands for. Only an address this service signed
            is followed, so the link cannot be bent to lead anywhere else; anything else lands on the site."""
            q = parse_qs(urlsplit(self.path).query)
            week, url, signature, reader = ((q.get(k) or [""])[0] for k in ("w", "u", "s", "r"))
            if not (WEEK_RE.match(week) and url.startswith(("https://", "http://")) and len(url) <= MAX_LINK
                    and not re.search(r"[\x00-\x20\x7f]", url) and links.signed(week, url, signature)):
                return self._redirect("/")
            if note and reader:
                store.add_click(links, reader, week, url, self._ip(), self.headers.get("User-Agent") or "")
            self.send_response(302)
            self.send_header("Location", quote(url, safe=":/?#[]@!$&'()*+,;=%~-._"))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()

        def _pixel(self, note: bool):
            """The picture at the end of a weekly mail; on GET it notes that the reader's mail was loaded."""
            q = parse_qs(urlsplit(self.path).query)
            week, reader = ((q.get(k) or [""])[0] for k in ("w", "r"))
            if note and reader and WEEK_RE.match(week) and len(reader) <= 64:
                store.add_open(links, reader, week, self._ip(), self.headers.get("User-Agent") or "")
            self.send_response(200)
            self.send_header("Content-Type", "image/gif")
            self.send_header("Content-Length", str(len(PIXEL)))
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, private")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(PIXEL)

        def do_HEAD(self):  # link checkers: where the link leads, and nothing is noted
            if self._route()[0] == "/api/subscribe/go":
                return self._go(note=False)
            if self._route()[0] == "/api/subscribe/open":
                return self._pixel(note=False)
            self.send_response(405)
            self.end_headers()

        def _english(self, token: str) -> bool:
            """Whether the page after a confirm or unsubscribe link should be the English one: the reader's
            language, or, for a link that no longer works, the "l=en" English mails put in it."""
            lang = store.lang_by_token(token) if token else None
            return (lang or (parse_qs(urlsplit(self.path).query).get("l") or [""])[0]) == "en"

        def _route(self):
            parts = urlsplit(self.path)
            path = parts.path.rstrip("/")
            token = (parse_qs(parts.query).get("t") or [""])[0]
            return path, token

        def _body(self, limit: int = MAX_BODY) -> Optional[Dict]:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > limit:
                return None
            try:
                data = json.loads(self.rfile.read(length))
            except (ValueError, UnicodeDecodeError):
                return None
            return data if isinstance(data, dict) else None

        def _account(self) -> Optional[str]:
            """The signed-in reader's address as nginx names it, or None (endpoint off, or not signed in)."""
            if cfg.get("ACCOUNT_ENDPOINT") != "1":
                return None
            email = (self.headers.get("X-Account-Email") or "").strip().lower()
            if not self.headers.get("X-Account-Id") or len(email) > 254 or not EMAIL_RE.match(email):
                return None
            return email

        def _account_post(self, email: str):
            # A page of another site may not act for the reader: browsers name the page's origin on a POST.
            origin = self.headers.get("Origin")
            if origin and origin not in allowed_origins and origin != site:
                return self._json(403, {"ok": False, "error": "origin-refused"})
            if not (self.headers.get("Content-Type") or "").startswith("application/json"):
                return self._json(400, {"ok": False, "error": "bad-request"})
            body = self._body()
            if body is None:
                return self._json(400, {"ok": False, "error": "bad-request"})
            topics = clean_domains(body["topics"], allowed_domains) if "topics" in body else None
            if "topics" in body and topics is None:
                return self._json(400, {"ok": False, "error": "bad-domains"})
            lang = body.get("language")
            if lang is not None and lang not in LANGS:
                return self._json(400, {"ok": False, "error": "bad-language"})
            page_lang = body.get("page") if body.get("page") in LANGS else None
            if "launch_notify" in body:
                if not isinstance(body["launch_notify"], bool):
                    return self._json(400, {"ok": False, "error": "bad-request"})
                path = body.get("path") if isinstance(body.get("path"), str) and body["path"].startswith("/") else None
                # Kept here for the opening mail; the account service tells the feedback group (POST /account/api/wish).
                store.launch_set(email, body["launch_notify"], page_lang or "zh", (path or "")[:120] or None)
            state = store.account_state(email)
            if body.get("subscribed") is True:
                was = store.account_subscribe(email, lang or state["lang"] or page_lang or "zh",
                                              topics if topics is not None else state["topics"], page_lang)
                # From the onboarding after sign-up the account service tells the group, with the rest of the answers.
                if was and body.get("onboarding") is not True:
                    note = {"pending": "（原来待确认）", "unsubscribed": "（曾退订）"}.get(was, "")
                    now = store.account_state(email)
                    feishu.notify(f"新订阅（个人主页）：{email}{note}｜关心：{domain_label(now['topics'])}"
                                  f"｜周报语言：{LANG_NAMES[now['lang']]}｜现有 {store.active_count()} 人")
            elif body.get("subscribed") is False:
                if store.account_unsubscribe(email):
                    feishu.notify(f"退订（个人主页）：{email}｜现有 {store.active_count()} 人")
            elif state["weekly"] != "none":
                store.account_update(email, topics, lang)
            return self._json(200, {"ok": True, **store.account_state(email)})

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.end_headers()

        def do_GET(self):
            path, token = self._route()
            if path == "/api/subscribe/go":
                return self._go(note=True)
            if path == "/api/subscribe/open":
                return self._pixel(note=True)
            if path == "/api/subscribe/confirm":
                en = self._english(token)
                ok = bool(token) and store.confirm(token)
                return self._redirect(("/en" if en else "") + ("/subscribe/confirmed" if ok else "/subscribe/invalid"))
            if path == "/api/subscribe/unsubscribe":
                en = self._english(token)
                gone = store.unsubscribe(token) if token else None
                if gone:
                    feishu.notify(f"退订：{gone}｜现有 {store.active_count()} 人")
                # the page after it asks why, and sends the answer with the token it finds after the #
                return self._redirect(("/en" if en else "") + (f"/subscribe/unsubscribed#{urlencode({'t': token})}" if gone
                                                                else "/subscribe/invalid"))
            if path == "/api/subscribe/domains":  # the page that changes topics shows the current ones first
                domains = store.domains_by_token(token) if token else None
                return self._json(200 if domains is not None else 404, {"ok": domains is not None, "domains": domains or []})
            if path == "/api/subscribe/status":  # asked every few seconds by the page that took the sign-up
                key = (parse_qs(urlsplit(self.path).query).get("w") or [""])[0]
                watched = watchers.get(key) if key else None
                if not watched:
                    return self._json(404, {"ok": False})
                return self._json(200, {"ok": True, "confirmed": store.confirmed_since(*watched)})
            if path == "/api/subscribe/health":
                return self._json(200, {"ok": True})
            if path == "/api/subscribe/account":
                email = self._account()
                if not email:
                    return self._json(401, {"ok": False, "error": "signed-out"})
                return self._json(200, {"ok": True, **store.account_state(email)})
            if path == "/api/subscribe/files-login":
                # nginx puts the file's address after u= as it came (it may hold & of its own): take all of it.
                # A reader past today's limit (12-31, file-quota.mjs) comes with limit=<reason>& in front.
                query = urlsplit(self.path).query
                limit = ""
                m = LIMIT_RE.match(query)
                if m:
                    limit, query = m.group(1), query[m.end():]
                return self._redirect(file_page(query[2:] if query.startswith("u=") else "", limit))
            self._json(404, {"ok": False})

        def do_POST(self):
            path, token = self._route()
            if path == "/api/subscribe/account":
                email = self._account()
                if not email:
                    return self._json(401, {"ok": False, "error": "signed-out"})
                return self._account_post(email)
            if path == "/api/subscribe/unsubscribe":  # RFC 8058 one-click
                gone = store.unsubscribe(token) if token else None
                if gone:
                    feishu.notify(f"退订：{gone}｜现有 {store.active_count()} 人")
                return self._json(200 if gone else 404, {"ok": bool(gone)})
            if path == "/api/subscribe/domains":
                body = self._body() or {}
                domains = clean_domains(body.get("domains"), allowed_domains)
                if domains is None or not isinstance(body.get("t"), str):
                    return self._json(400, {"ok": False, "error": "bad-request"})
                return self._json(200, {"ok": store.set_domains(body["t"], domains)})
            if path == "/api/subscribe/leaving":
                body = self._body() or {}
                reason, text = body.get("reason"), body.get("text") or ""
                if reason not in LEAVING_REASONS or not isinstance(body.get("t"), str) or not isinstance(text, str):
                    return self._json(400, {"ok": False, "error": "bad-request"})
                text = re.sub(r"\s+", " ", text).strip()[:LEAVING_MAX_CHARS] if reason == "other" else ""
                who = store.add_leaving(body["t"], reason, text)
                if not who:
                    return self._json(404, {"ok": False, "error": "unknown-reader"})
                feishu.notify(f"退订原因：{who}｜{LEAVING_REASON_NAMES[reason]}" + (f"｜{text}" if text else ""))
                return self._json(200, {"ok": True})
            if path == "/api/subscribe/feedback":
                body = self._body() or {}
                text = clean_feedback(body.get("text"))
                if text is None or not isinstance(body.get("t"), str):
                    return self._json(400, {"ok": False, "error": "bad-request"})
                reader = store.add_feedback(body["t"], text)
                if reader is None:
                    return self._json(404, {"ok": False, "error": "unknown-reader"})
                if not reader:
                    return self._json(429, {"ok": False, "error": "too-many"})
                feishu.notify(f"读者建议：{reader}\n{text}")
                return self._json(200, {"ok": True})
            if path != "/api/subscribe":
                return self._json(404, {"ok": False})
            if not limiter.allow(self._ip()):
                return self._json(429, {"ok": False, "error": "too-many"})
            body = self._body()
            if body is None:
                return self._json(400, {"ok": False, "error": "bad-request"})
            if body.get("website"):  # honeypot: humans never fill this hidden field
                return self._json(200, {"ok": True, "watch": secrets.token_urlsafe(18)})
            email = str(body.get("email") or "").strip().lower()
            if len(email) > 254 or not EMAIL_RE.match(email):
                return self._json(400, {"ok": False, "error": "bad-email"})
            domains = clean_domains(body.get("domains"), allowed_domains)
            if domains is None:
                return self._json(400, {"ok": False, "error": "bad-domains"})
            # the language the reader chose for the mails, and that of the page the form was on
            page_lang = body.get("page") if body.get("page") in LANGS else None
            lang = body.get("lang") if body.get("lang") in LANGS else (page_lang or "zh")
            # the page whose subscribe box it was (a path on the site), and the button that opened the box
            source_page = body.get("from") if isinstance(body.get("from"), str) and body["from"].startswith("/") else None
            source_page = re.sub(r"[\x00-\x20\x7f]", "", source_page)[:SOURCE_MAX] if source_page else None
            source = body.get("source") if isinstance(body.get("source"), str) and re.fullmatch(r"[a-z-]{1,20}", body["source"]) else None
            watch = watchers.add(email)  # before the mail goes out: a click can come at any time after it
            pending = store.subscribe(email, domains, send=mailer.sends_now, lang=lang, page_lang=page_lang,
                                      source_page=source_page, source=source)
            if pending:
                if mailer.sends_now:
                    try:
                        send_confirm(mailer, cfg, email, pending["confirm_token"], domains, lang=lang)
                    except Exception as exc:  # stored; `send-confirms` can mail it later
                        store.unmark_sent(email)
                        sys.stderr.write(f"{now_iso()} confirm mail failed: {type(exc).__name__}\n")
                        # the mail server would not take this address (12-30): the reader is told to check it,
                        # not that we failed
                        if isinstance(exc, smtplib.SMTPRecipientsRefused):
                            return self._json(400, {"ok": False, "error": "mail-rejected"})
                        return self._json(502, {"ok": False, "error": "mail-failed"})
                where = f"（在{'英文站' if page_lang == 'en' else '中文站'}订阅）" if page_lang else ""
                where += f"｜来自 {source_page}" if source_page else ""
                feishu.notify(f"新订阅：{email}｜关心：{domain_label(domains)}｜周报语言：{LANG_NAMES[lang]}{where}"
                              f"｜现有 {store.active_count()} 人"
                              + ("" if mailer.sends_now else "（确认信待发）"))
            # queued: the same answer whether or not the address was known before
            return self._json(200, {"ok": True, "watch": watch, **({} if mailer.sends_now else {"queued": True})})

    return Handler


def send_confirms(store: Store, mailer: Mailer, cfg: Dict[str, str], feishu: Feishu, dry_run: bool = False,
                  remind: bool = False) -> int:
    """Mail a confirm link to every address that signed up while there was no mail service.

    remind=True instead mails one reminder to every address that got a confirm mail REMIND_AFTER_DAYS
    or more ago and did not click. Nobody is reminded twice.
    """
    todo = store.pending_to_remind() if remind else store.pending_unsent()
    what = "reminders" if remind else "confirm mails"
    if dry_run:
        print(f"{len(todo)} {what} would be sent")
        return 0
    if not mailer.sends_now:
        print("No mail service configured (set SMTP_* in config.env first).", file=sys.stderr)
        return 1
    pause = float(cfg.get("SEND_PAUSE") or 0)
    sent = failed = 0
    for i, row in enumerate(todo):
        if i and pause:
            time.sleep(pause)  # stay well under the mailbox's sending limits
        try:
            if remind:
                send_confirm(mailer, cfg, row["email"], row["confirm_token"], row["domains"], reminder=True, lang=row["lang"])
                store.mark_reminded(row["email"])
            else:
                token = store.renew_token(row["email"])
                send_confirm(mailer, cfg, row["email"], token, row["domains"], queued_since=row["created_at"], lang=row["lang"])
            sent += 1
        except Exception as exc:
            if not remind:
                store.unmark_sent(row["email"])
            failed += 1
            sys.stderr.write(f"{now_iso()} {'reminder' if remind else 'confirm mail'} failed: {type(exc).__name__}\n")
    print(f"sent {sent}, failed {failed}")
    feishu.notify(f"已{'发确认提醒' if remind else '补发确认信'} {sent} 封，失败 {failed} 封", wait=True)
    return 0 if failed == 0 else 2


def letter_mail(lang: str, site: str, subject: str, title: str, opening: List[str], button: Tuple[str, str], hint: str = "",
                items_head: str = "", items: Optional[List[Tuple[str, str, str, str]]] = None, more_head: str = "",
                more: str = "", closing: str = "") -> Dict[str, str]:
    """A letter to readers as {"subject", "text", "html"}, in the look of the sign-in code mails: the site's name
    with its yellow dot on top, one white card, a near-black button where those have the code.

    button: (words, address). items: (name, figure, its unit, description), one under the other between thin lines.
    The plain-text part, for mail programs that show no HTML, is made from the same words."""
    en = lang == "en"

    def e(words: str) -> str:  # "AI × 金融" stays on one line
        return html.escape(words).replace(" × ", "&nbsp;×&nbsp;")

    home, host = (f"{site}/en/", (urlsplit(site).netloc or site) + "/en") if en else (site, urlsplit(site).netloc or site)
    name = "AI + Finance Open Platform" if en else SITE_NAME
    items = items or []

    lines = ["Hello," if en else "您好！", ""]
    for para in opening:
        lines += [para, ""]
    lines += [f"{button[0]}{': ' if en else '：'}{button[1]}"] + ([hint] if hint else []) + [""]
    if items:
        lines += [items_head, ""]
        for i, (head, figure, unit, about) in enumerate(items, 1):
            shown = " ".join(x for x in (figure, unit) if x)
            lines += [f"{i}. {head}" + ((f" ({shown})" if en else f"（{shown}）") if shown else ""), about, ""]
    if more:
        lines += [more_head, more, ""]
    if closing:
        lines += [closing, ""]
    text = "\n".join(lines + [name, home]) + "\n"

    ink, body, quiet = "#16181d", "#4a4f59", "#80858f"
    font = f"font-family:{MAIL_SANS};"
    para_style = f"margin:0 0 14px;{font}font-size:15px;line-height:25px;color:{body};"
    head_style = f"margin:0 0 10px;{font}font-size:13px;line-height:20px;color:{quiet};"
    line = "border-top:1px solid #ecebe6;"
    rows = "".join(
        f'''<tr><td style="{line}padding:16px 0 17px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          <td valign="bottom" style="{font}font-size:16px;line-height:24px;font-weight:600;color:{ink};">{e(head)}</td>
          <td valign="bottom" align="right" style="{font}padding-left:12px;font-size:13px;line-height:24px;color:{quiet};white-space:nowrap;">{f'<span style="font-size:18px;font-weight:600;color:{ink};">{e(figure)}</span> ' if figure else ''}{e(unit)}</td>
        </tr></table>
        <p style="margin:5px 0 0;{font}font-size:14px;line-height:23px;color:{body};">{e(about)}</p>
      </td></tr>''' for head, figure, unit, about in items)
    listed = (f'''<p style="{head_style}padding-top:34px;">{e(items_head)}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">{rows}</table>''' if items else "")
    later = (f'''<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="{line}padding-top:20px;">
        <p style="{head_style}">{e(more_head)}</p>
        <p style="{para_style}">{e(more)}</p>
      </td></tr></table>''' if more else "")
    page = f"""<!doctype html>
<html lang="{'en' if en else 'zh-CN'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>{e(subject)}</title>
<style>
  @media only screen and (max-width: 620px) {{
    .out {{ padding:28px 12px !important; }}
    .card {{ padding:30px 22px !important; }}
    .other {{ display:none !important; }}
  }}
</style></head>
<body style="margin:0;padding:0;background-color:#f4f4f1;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">{e(opening[0])}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f1;">
<tr><td class="out" align="center" style="padding:44px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
    <tr><td style="padding:0 4px 22px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td width="16" height="16" valign="middle" style="width:16px;height:16px;font-size:0;line-height:0;"><span style="display:inline-block;width:16px;height:16px;box-sizing:border-box;border-radius:8px;background-color:{MAIL_ACCENT};border:1.5px solid {MAIL_INK};">&nbsp;</span></td>
        <td style="padding-left:9px;{font}font-size:16px;font-weight:600;letter-spacing:-0.2px;color:{ink};white-space:nowrap;">{e(name)}</td>
        <td class="other" align="right" style="{font}font-size:12px;color:#9a9ea6;white-space:nowrap;">{'' if en else 'AI + Finance Open Platform'}</td>
      </tr></table>
    </td></tr>
    <tr><td class="card" align="left" style="background-color:#ffffff;border:1px solid #e6e4de;border-radius:12px;padding:40px 36px;text-align:left;">
      <h1 style="margin:0 0 18px;{font}font-size:22px;font-weight:600;line-height:31px;color:{ink};">{e(title)}</h1>
      <p style="{para_style}">{e(lines[0])}</p>
      {"".join(f'<p style="{para_style}">{e(x)}</p>' for x in opening)}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px;"><tr>
        <td align="center" bgcolor="{ink}" style="background-color:{ink};border-radius:8px;"><a href="{e(button[1])}" style="display:block;padding:16px 12px;{font}font-size:16px;line-height:24px;font-weight:600;color:#ffffff;text-decoration:none;">{e(button[0])}</a></td>
      </tr></table>
      {f'<p style="margin:12px 0 0;{font}font-size:13px;line-height:21px;color:{quiet};text-align:center;">{e(hint)}</p>' if hint else ''}
      {listed}
      {later}
      {f'<p style="{para_style}margin:{"18px" if more else "26px"} 0 0;">{e(closing)}</p>' if closing else ''}
    </td></tr>
    <tr><td style="padding:22px 4px 0;{font}font-size:12px;line-height:20px;color:#9a9ea6;"><a href="{e(home)}" style="color:#9a9ea6;text-decoration:underline;">{e(host)}</a></td></tr>
  </table>
</td></tr></table>
</body></html>
"""
    return {"subject": subject, "text": text, "html": page}


def launch_mail(lang: str, site: str) -> Dict[str, str]:
    """The one mail to readers who asked to hear when the new Agent connection opens."""
    if lang == "en":
        return letter_mail(
            lang, site, "The new Agent connection is open", "Agent connection is now open",
            ["You asked to be told when the new Agent connection of AI + Finance Open Platform opens. It is open now: once "
             "signed in, you can use the platform's papers, reports, news and data directly in AI tools such as Claude, "
             "ChatGPT and Cursor."],
            ("Connect my AI client", f"{site}/en/agent/"), "The page has the steps for each AI client.",
            closing="If you have any thoughts or need anything, just reply to this email.")
    return letter_mail(
        lang, site, "新版 Agent 接入已经开通", "新版 Agent 接入已经开通",
        ["您在 AI+金融开放平台登记过，希望新版 Agent 接入开通时收到通知。现在已经开通，登录后就能在 Claude、ChatGPT、"
         "Cursor 等 AI 工具里直接使用平台的论文、报告、资讯和数据。"],
        ("接入我的 AI 客户端", f"{site}/agent/"), "页面里有各个 AI 客户端的接入步骤。",
        closing="使用中有任何想法或需要的内容，欢迎直接回复这封邮件告诉我们。")


def send_launch(store: Store, mailer: Mailer, cfg: Dict[str, str], feishu: Feishu, send: bool = False) -> int:
    """The launch mail to everyone who asked and has not had it. Without send it only lists them."""
    todo = store.launch_todo()
    site = cfg["SITE_URL"].rstrip("/")
    if not send:
        for row in todo:
            print(f"{row['email']}  {row['lang']}  {launch_mail(row['lang'], site)['subject']}")
        print(f"{len(todo)} launch mails would be sent (add --send to send them)")
        return 0
    if not mailer.sends_now:
        print("No mail service configured (set SMTP_* in config.env first).", file=sys.stderr)
        return 1
    pause = float(cfg.get("SEND_PAUSE") or 0)
    sent = failed = 0
    for i, row in enumerate(todo):
        if i and pause:
            time.sleep(pause)
        mail = launch_mail(row["lang"], site)
        try:
            mailer.send(row["email"], mail["subject"], mail["text"], mail["html"], lang=row["lang"])
            store.launch_mark(row["email"])
            sent += 1
        except Exception as exc:
            failed += 1
            sys.stderr.write(f"{now_iso()} launch mail failed: {type(exc).__name__}\n")
    print(f"sent {sent}, failed {failed}")
    feishu.notify(f"已发上线通知 {sent} 封，失败 {failed} 封", wait=True)
    return 0 if failed == 0 else 2


def invite_mail(lang: str, site: str) -> Dict[str, str]:
    """The one mail to readers who signed up for the weekly mail but never confirmed: the new site with
    accounts is open, and signing in with the same address confirms the subscription (AccountHome.vue)."""
    if lang == "en":
        return letter_mail(
            lang, site, "The new AI + Finance Open Platform is live: you're welcome to sign in",
            "The new platform is live. Welcome!",
            ["Thank you for your interest in AI + Finance Open Platform. You left this address to receive our weekly digest, "
             "but the confirmation email may not have reached you or was not clicked, so the digest has not been coming to "
             "you. We are sorry about that.",
             "The new version of the platform now has accounts, and confirming is simpler: sign in with this address, then "
             "choose Subscribe on your account page. The next issue will reach you on time."],
            ("Open the platform and sign in", f"{site}/en/"), "Sign in is at the top right of the page.",
            "In the new version, all open to you once signed in",
            [("AI × Finance Paper Radar", "1,963", "papers",
              "AI × finance papers from arXiv, NBER working papers and the accepted papers of top conferences such as KDD, ACL, "
              "EMNLP, AAAI, WWW, NeurIPS, ICLR and ICML, searchable by finance domain, task and method."),
             ("News", "54", "regulatory documents",
              "Daily AI × finance news and a weekly digest, covering regulators and central banks, financial institutions, AI "
              "companies, and funding and capital markets; financial AI regulatory documents from 10 jurisdictions and "
              "international bodies; and 1,365 funding, M&A and listing deals of 1,142 AI × finance companies."),
             ("Atlas", "5", "research lines",
              "How five research lines in AI × finance developed, where AI research sits across the functions of finance, a map "
              "of papers and landmark work since 2020, and engineering attention against academic impact."),
             ("Finance and economics journals", "2,583", "new papers",
              "From 24 finance and economics journals, nearly 1,000 of them read in full: research question, theory and "
              "hypotheses, method, data and variables, and the paper's funding, the conferences it was presented at and its "
              "awards. The data and code the journals publish can be downloaded."),
             ("Sell-side and institutional research", "946", "reports",
              "Financial engineering and quantitative reports from 52 brokers in full, 68 of them with replication code; and 657 "
              "quantitative studies from 9 institutions such as AQR and Man Group."),
             ("Conferences and scholars", "8,186", "conference papers",
              "Papers from finance conferences such as AFA and CICF since 2016, a directory of 497 scholars, and the submission "
              "deadlines of finance and computer science conferences.")],
            "Coming next",
            "The new Agent connection, to use the platform's papers, reports, news and data directly in AI tools such as "
            "Claude, ChatGPT and Cursor, with skills for common research tasks; and more data ready for research.",
            "We look forward to your visit. If you have any thoughts or need anything, just reply to this email.")
    return letter_mail(
        lang, site, "AI+金融开放平台新版上线，欢迎您登录使用", "新版上线，欢迎您登录使用",
        ["感谢您关注 AI+金融开放平台。您之前留下邮箱订阅周报，当时的确认信可能没有收到或没来得及点，所以周报一直没能发到"
         "您这里，很抱歉。",
         "平台新版已经上线账号登录，确认订阅也简单了：用这个邮箱登录，进入个人主页点「确认订阅」，下一期周报就会准时发给您。"],
        ("打开平台，登录后确认订阅", site), "登录按钮在网页右上角",
        "新版里有很多新内容，登录后都可以完整使用",
        [("AI × 金融论文雷达", "1,963", "篇论文",
          "涵盖 arXiv、NBER 工作论文，以及 KDD、ACL、EMNLP、AAAI、WWW、NeurIPS、ICLR、ICML 等顶会的录用论文，可按领域、"
          "任务和方法查找。"),
         ("资讯", "54", "份监管文件",
          "AI × 金融的每日新闻和每周周报，涉及监管与央行、金融机构、AI 公司、融资与资本市场；10 个司法辖区及国际组织的金融业 "
          "AI 监管文件；1,142 家 AI × 金融公司的 1,365 笔融资、并购和上市交易。"),
         ("全景图", "5", "条研究路线",
          "AI × 金融五条研究路线的演进、AI 在金融各业务环节的研究分布、2020 年以来论文与代表性工作的研究关系图，以及工程关注度"
          "与学术影响力。"),
         ("金融经济期刊", "2,583", "篇新论文",
          "来自 24 本金融学与经济学期刊，其中近 1,000 篇有全文精读，包括研究问题、理论与假设、研究方法、数据与变量，以及论文的"
          "基金资助、报告过的学术会议和获奖情况；期刊公开的数据与代码附件可以下载。"),
         ("卖方投研报告与海外机构研究", "946", "份报告",
          "52 家券商的金融工程与量化报告全文，其中 68 份附复现代码；另有 AQR、Man Group 等 9 家海外机构的 657 篇量化研究。"),
         ("学术会议与学者", "8,186", "篇会议论文",
          "AFA、CICF 等金融学会议 2016 年以来的论文，497 位学者的名录，以及金融学和计算机方向会议的截稿日程。")],
        "接下来还会上线",
        "新版 Agent 接入，在 Claude、ChatGPT、Cursor 等 AI 工具里直接使用平台的论文、报告、资讯和数据，并提供常用研究任务的"
        "技能；以及更多可直接用于研究的数据。",
        "期待您来看看。使用中有任何想法或需要的内容，欢迎直接回复这封邮件告诉我们。")


def send_invite(store: Store, mailer: Mailer, cfg: Dict[str, str], feishu: Feishu, send: bool = False) -> int:
    """The sign-in invitation to every pending reader who has not had it. Without send it only lists them."""
    todo = store.invite_todo()
    site = cfg["SITE_URL"].rstrip("/")
    if not send:
        for row in todo:
            print(f"{row['email']}  {row['lang']}")
        print(f"{len(todo)} invitation mails would be sent (add --send to send them)")
        return 0
    if not mailer.sends_now:
        print("No mail service configured (set SMTP_* in config.env first).", file=sys.stderr)
        return 1
    pause = float(cfg.get("SEND_PAUSE") or 0)
    sent = failed = 0
    for i, row in enumerate(todo):
        if i and pause:
            time.sleep(pause)
        mail = invite_mail(row["lang"], site)
        try:
            mailer.send(row["email"], mail["subject"], mail["text"], mail["html"], lang=row["lang"])
            store.invite_mark(row["email"])
            sent += 1
        except Exception as exc:
            failed += 1
            sys.stderr.write(f"{now_iso()} invitation mail failed: {type(exc).__name__}\n")
    print(f"sent {sent}, failed {failed}")
    feishu.notify(f"已发登录邀请信 {sent} 封，失败 {failed} 封", wait=True)
    return 0 if failed == 0 else 2


def load_week(cfg: Dict[str, str], week: str, source: Optional[str] = None) -> Dict:
    """One issue's data (scripts/site/weekly_mail.mjs). `source`: a file, a folder or a URL; by default the
    folder WEEKLY_DATA on this machine, or the site itself when the file is not there."""
    if not WEEK_RE.match(week or ""):
        raise ValueError("--week must look like 2026-w50")
    source = source or cfg.get("WEEKLY_DATA") or ""
    if not source.startswith(("http://", "https://")):
        path = Path(source)
        path = path / f"{week}.json" if path.is_dir() or not source.endswith(".json") else path
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
        elif source != cfg.get("WEEKLY_DATA"):
            raise ValueError(f"no data for {week} at {path}")
        else:
            source = cfg["SITE_URL"].rstrip("/") + "/weekly-mail"
    if source.startswith(("http://", "https://")):
        url = source if source.endswith(".json") else f"{source.rstrip('/')}/{week}.json"
        req = urllib.request.Request(url, headers={"User-Agent": f"iqf-subscribe/1 (+{cfg['SITE_URL']})"})
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.loads(r.read())
    if data.get("id") != week:
        raise ValueError(f"the data is for {data.get('id')}, not {week}")
    return data


def reader_links(cfg: Dict[str, str], token: str, mark: str = "sample", lang: str = "zh") -> Dict[str, str]:
    """A reader's own links: one click to unsubscribe, the page that changes the topics and the page
    for suggestions. A page's token sits after '#': a browser does not send that part when it asks for
    the page, and the page takes it out of the address at once, so it never reaches the visit statistics.
    `mark` stands for the reader in the links that note a click (Links.reader); "sample" is nobody."""
    site, t = cfg["SITE_URL"].rstrip("/"), urlencode({"t": token})
    en = "/en" if lang == "en" else ""
    return {"unsub": f"{site}/api/subscribe/unsubscribe?{t}{'&l=en' if en else ''}", "topics": f"{site}{en}/subscribe/topics#{t}",
            "feedback": f"{site}{en}/subscribe/feedback#{t}", "reader": mark}


def weekly_headers(cfg: Dict[str, str], unsub: str) -> Dict[str, str]:
    """What lets a mail program show its own "unsubscribe" button (RFC 8058) and keeps auto-replies away."""
    return {"List-Unsubscribe": f"<{unsub}>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            "List-Id": f"<weekly.{cfg['MAIL_FROM'].split('@')[-1] or 'localhost'}>", "Precedence": "bulk",
            "X-Auto-Response-Suppress": "All"}


def picks_label(key) -> str:
    import weekly_mail as wm
    names = wm.pick_names(list(key))
    return "、".join(names) if names else "没选方向"


def preview_weekly(store: Store, mailer: Mailer, cfg: Dict[str, str], week: str, out: str, source: Optional[str] = None) -> int:
    """Write the week's mails as .html and .eml files: one per set of interests among the readers
    (no addresses). Nothing is sent; the links in the files belong to no reader."""
    import weekly_mail as wm
    data = load_week(cfg, week, source)
    groups: Counter = Counter()
    order: Dict = {("zh", ()): []}
    for lang, picks in store.all_picks():
        key = (lang, wm.variant_key(picks))
        groups[key] += 1
        order.setdefault(key, picks)  # shown in the order the first such reader chose them
    groups.setdefault(("zh", ()), 0)
    folder = Path(out)
    folder.mkdir(parents=True, exist_ok=True)
    token = "sample-" + secrets.token_urlsafe(12)
    sign = Links(store.link_key()).sign
    print(f"{week}: {len(data.get('top') or [])} 条头条, {len(data.get('papers') or [])} 篇论文候选{'（本周还没结束）' if data.get('current') else ''}")
    for n, (key, readers) in enumerate(sorted(groups.items(), key=lambda kv: (kv[0][0] != "zh", bool(kv[0][1]), -kv[1], kv[0]))):
        lang = key[0]
        links = reader_links(cfg, token, lang=lang)
        mail = wm.personalize(wm.render(data, order[key], cfg["SITE_URL"], sign=sign, lang=lang), links)
        name = f"{week}-{n:02d}" if lang == "zh" else f"{week}-en-{n:02d}"
        (folder / f"{name}.html").write_text(wm.standalone(mail), encoding="utf-8")
        (folder / f"{name}.eml").write_bytes(bytes(mailer.message("reader@example.invalid", mail["subject"], mail["text"], mail["html"],
                                                                  weekly_headers(cfg, links["unsub"]), mail["images"], lang)))
        print(f"  {n:02d}  {LANG_NAMES[lang]}  {readers} 位读者  关心的方向 {mail['focus']} 篇 / 共 {mail['papers']} 篇  {picks_label(order[key])}")
    print(f"written to {folder}")
    return 0


def send_weekly(store: Store, mailer: Mailer, cfg: Dict[str, str], feishu: Feishu, week: str,
                dry_run: bool = False, retry_failed: bool = False, force: bool = False, source: Optional[str] = None) -> int:
    """The week's mail to every confirmed reader who has not had it yet.

    Each reader's copy is recorded in `sends` before it goes out, so a second run skips everyone the
    first run reached. A copy whose fate is unknown (the connection broke while sending) is listed
    and never sent again by itself. --retry-failed sends again to those the mail server refused.
    """
    import weekly_mail as wm
    data = load_week(cfg, week, source)
    done = store.sends(week)
    readers = store.subscribed()
    todo = [r for r in readers if r["email"] not in done or (retry_failed and done[r["email"]] == "failed")]
    stuck = sum(1 for r in readers if done.get(r["email"]) in ("sending", "unknown"))
    with_picks = sum(1 for r in todo if wm.variant_key(r["domains"]))
    english = sum(1 for r in todo if r["lang"] == "en")
    print(f"{week}: {len(readers)} 位已确认的读者；已发 {sum(1 for st in done.values() if st == 'sent')}，"
          f"被拒 {sum(1 for st in done.values() if st == 'failed')}，不确定 {stuck}；这次要发 {len(todo)} 封"
          f"（选了方向 {with_picks}，没选 {len(todo) - with_picks}；中文 {len(todo) - english}，英文 {english}）")
    if dry_run:
        return 0
    if data.get("current") and not force:
        print("This week is not over yet: its news and papers are still coming in. Send after Sunday, or pass --force.", file=sys.stderr)
        return 1
    if not (data.get("top") or data.get("papers")):
        print("The issue has no stories and no papers: nothing to send.", file=sys.stderr)
        return 1
    if not mailer.sends_now:
        print("No mail service configured (set SMTP_* in config.env first).", file=sys.stderr)
        return 1
    pause = float(cfg.get("SEND_PAUSE") or 0)
    signer = Links(store.link_key())
    rendered: Dict = {}
    sent = failed = unknown = in_a_row = 0
    stopped = ""
    for i, reader in enumerate(todo):
        if i and pause:
            time.sleep(pause)
        lang = reader["lang"]
        key = (lang, wm.variant_key(reader["domains"]))
        if key not in rendered:
            rendered[key] = wm.render(data, reader["domains"], cfg["SITE_URL"], sign=signer.sign, lang=lang)
        links = reader_links(cfg, reader["unsub_token"], signer.reader(reader["email"]), lang)
        mail = wm.personalize(rendered[key], links)
        store.mark_send(week, reader["email"], "sending")
        try:
            mailer.send(reader["email"], mail["subject"], mail["text"], html=mail["html"], headers=weekly_headers(cfg, links["unsub"]),
                        images=mail["images"], lang=lang)
        except NO_SERVICE as exc:
            store.mark_send(week, reader["email"], None)  # nothing left this machine
            stopped = f"mail service not reachable ({type(exc).__name__})"
            break
        except NOT_SENT as exc:
            store.mark_send(week, reader["email"], "failed")
            failed += 1
            in_a_row += 1
            sys.stderr.write(f"{now_iso()} weekly mail refused: {type(exc).__name__}\n")
            if in_a_row >= 3:  # three refusals in a row look like a sending limit, not like three bad addresses
                stopped = "three mails in a row were refused"
                break
        except Exception as exc:  # the mail may or may not have gone out: never resend by itself
            store.mark_send(week, reader["email"], "unknown")
            unknown += 1
            sys.stderr.write(f"{now_iso()} weekly mail in doubt: {type(exc).__name__}\n")
        else:
            store.mark_send(week, reader["email"], "sent")
            sent += 1
            in_a_row = 0
    left = len(todo) - sent - failed - unknown
    print(f"sent {sent}, refused {failed}, in doubt {unknown}, not tried {left}" + (f"; stopped: {stopped}" if stopped else ""))
    feishu.notify(f"{data.get('title') or week}已发 {sent} 封，被拒 {failed} 封，不确定 {unknown} 封" + (f"，还有 {left} 封没发" if left else ""), wait=True)
    return 0 if not (failed or unknown or stopped) else 2


def service_follows_links(cfg: Dict[str, str]) -> bool:
    """Whether the running service knows the links of the weekly mails. A service started before that
    code was put in place would answer every link in a mail with "not found"."""
    class Stay(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):
            return None
    try:
        urllib.request.build_opener(Stay).open(f"http://{cfg['HOST']}:{cfg['PORT']}/api/subscribe/go", timeout=5)
    except urllib.error.HTTPError as answer:
        return answer.code == 303  # an unsigned link is sent to the site's front page
    except OSError:
        return False
    return False


def beijing_minute(iso: str) -> str:
    return datetime.fromisoformat(iso).astimezone(BEIJING).strftime("%m-%d %H:%M")


def read_clicks(rows: List[Dict]) -> Tuple[Dict[str, List[Tuple[str, str]]], Dict[str, int]]:
    """({reader: [(when, address)] in the order followed}, {reader: links left out as a gateway's check}).

    SCAN_LINKS links within SCAN_SECONDS are a machine's doing. Such a link counts only if it was
    followed again later: that was the reader."""
    by_reader: Dict[str, List[Dict]] = defaultdict(list)
    for row in rows:
        by_reader[row["email"]].append(row)
    read: Dict[str, List[Tuple[str, str]]] = {}
    checked: Dict[str, int] = {}
    for reader, own in by_reader.items():
        own.sort(key=lambda r: r["first_at"])
        at = [datetime.fromisoformat(r["first_at"]) for r in own]
        burst = set()
        for i in range(len(own)):
            j = i
            while j + 1 < len(own) and (at[j + 1] - at[i]).total_seconds() <= SCAN_SECONDS:
                j += 1
            if j - i + 1 >= SCAN_LINKS:
                burst.update(range(i, j + 1))
        kept = []
        for i, row in enumerate(own):
            if i not in burst:
                kept.append((row["first_at"], row["url"]))
            elif (datetime.fromisoformat(row["last_at"]) - at[i]).total_seconds() > SCAN_SECONDS:
                kept.append((row["last_at"], row["url"]))
        if kept:
            read[reader] = sorted(kept)
        if len(kept) < len(own):
            checked[reader] = len(own) - len(kept)
    return read, checked


def click_report(store: Store, cfg: Dict[str, str], week: str, source: Optional[str] = None) -> Tuple[str, str]:
    """(the full account for the terminal, the short one for the Feishu group) of which links of an
    issue's mails were followed."""
    import weekly_mail as wm
    try:
        data = load_week(cfg, week, source)
        names, title = wm.link_names(data, cfg["SITE_URL"]), data.get("title") or week
    except (OSError, ValueError):  # the issue's file is gone: the addresses themselves still say something
        names, title = {}, week

    def name(url: str) -> str:
        kind, text = names.get(url, ("链接", url))
        return f"{kind}　{text}"

    got = sum(1 for status in store.sends(week).values() if status == "sent")
    read, checked = read_clicks(store.clicks(week))
    readers = Counter(url for own in read.values() for _, url in own)
    total = sum(readers.values())
    head = (f"{title}的点击：发到 {got} 人，{len(read)} 人点过信里的链接"
            + (f"（{round(100 * len(read) / got)}%）" if got and read else "") + (f"，共点开 {total} 条" if total else "") + "。")
    top = sorted(readers.items(), key=lambda kv: (-kv[1], name(kv[0])))
    short = [head] + ([f"点得最多的："] + [f"{i}. {name(url)}（{n} 人）" for i, (url, n) in enumerate(top[:5], 1)] if top else [])
    full = [head]
    if top:
        full += ["", "每条链接有几位读者点过："] + [f"  {n} 人　{name(url)}" for url, n in top]
        full += ["", "每位读者点了什么（按时间）："]
        for reader in sorted(read, key=lambda r: read[r][0]):
            full.append(f"  {reader}　{len(read[reader])} 条")
            full += [f"    {beijing_minute(at)}　{name(url)}" for at, url in read[reader]]
    if checked:
        full += ["", f"没算进去的（{SCAN_SECONDS} 秒内连点 {SCAN_LINKS} 条以上，多半是邮箱的安全检查在逐条打开链接）："]
        full += [f"  {reader}　{n} 条" for reader, n in sorted(checked.items())]
    return "\n".join(full) + "\n", "\n".join(short)


def due_weeks(store: Store) -> List[str]:
    """Issues whose clicks are to be posted now: first sent REPORT_AFTER_DAYS or more ago, with links
    that note clicks (sent after the key for them was made), and not posted yet."""
    key = store.note("link-key")
    if not key:
        return []
    before = (datetime.now(timezone.utc) - timedelta(days=REPORT_AFTER_DAYS)).isoformat(timespec="seconds")
    return sorted(week for week, at in store.first_sends().items()
                  if key[1] <= at <= before and not store.note(f"clicks-posted:{week}"))


def clicks_command(store: Store, cfg: Dict[str, str], feishu: Feishu, week: Optional[str], due: bool = False,
                   notify: bool = False, source: Optional[str] = None) -> int:
    if not due and not WEEK_RE.match(week or ""):
        print("clicks needs --week 2026-w50, or --due", file=sys.stderr)
        return 1
    for one in (due_weeks(store) if due else [week]):
        full, short = click_report(store, cfg, one, source)
        print(full)
        if notify:
            feishu.notify(short, wait=True)
            store.set_note(f"clicks-posted:{one}", "1")
    return 0


def send_test(mailer: Mailer, cfg: Dict[str, str], to: str, kind: str = "confirm", picks: Optional[List[str]] = None,
              week: Optional[str] = None, source: Optional[str] = None, lang: str = "zh") -> int:
    """One sample mail to `to`, in `lang` ("zh" or "en"), to look at in a real mailbox: a confirm mail, or with `week` that
    week's mail for the given interests. Its links belong to no subscriber: clicking them confirms,
    changes or unsubscribes nobody, and nothing is noted. The weekly mail's links go through the site
    as in a real one where the readers' database already has the key for that; it is only read."""
    if not EMAIL_RE.match(to or ""):
        print("send-test needs --to <address>", file=sys.stderr)
        return 1
    if not mailer.sends_now:
        print("No mail service configured (set SMTP_* in config.env first).", file=sys.stderr)
        return 1
    token = "sample-" + secrets.token_urlsafe(12)
    try:
        if week:
            import weekly_mail as wm
            links = reader_links(cfg, token, lang=lang)
            signer = stored_links(cfg["DB_PATH"])
            mail = wm.personalize(wm.render(load_week(cfg, week, source), picks or [], cfg["SITE_URL"],
                                            sign=signer.sign if signer else None, lang=lang), links)
            mailer.send(to, ("[Test] " if lang == "en" else "[测试] ") + mail["subject"], mail["text"], html=mail["html"],
                        headers=weekly_headers(cfg, links["unsub"]), images=mail["images"], lang=lang)
            kind = f"weekly {week}"
        elif kind in ("invite", "launch"):
            mail = (invite_mail if kind == "invite" else launch_mail)(lang, cfg["SITE_URL"].rstrip("/"))
            mailer.send(to, ("[Test] " if lang == "en" else "[测试] ") + mail["subject"], mail["text"], mail["html"], lang=lang)
        else:
            send_confirm(mailer, cfg, to, token, picks or [], queued_since=now_iso() if kind == "queued" else None,
                         reminder=kind == "remind", subject_prefix="[Test] " if lang == "en" else "[测试] ", lang=lang)
    except Exception as exc:
        print(f"test mail failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2
    print(f"sent 1 test mail ({kind}, {lang})")
    return 0


def main(argv: Optional[List[str]] = None) -> int:
    p = argparse.ArgumentParser(description="Weekly digest subscription service")
    p.add_argument("--config", default=str(Path.home() / "subscribe" / "config.env"))
    p.add_argument("command", nargs="?", default="serve",
                   choices=["serve", "count", "send-confirms", "send-test", "preview-weekly", "send-weekly", "feedback", "clicks", "send-launch", "send-invite"])
    p.add_argument("--dry-run", action="store_true", help="send-confirms: only say how many mails would go out")
    p.add_argument("--remind", action="store_true", help="send-confirms: one reminder to those who have not clicked after 3 days")
    p.add_argument("--to", help="send-test: the address that gets the sample mail")
    p.add_argument("--kind", default="confirm", choices=["confirm", "queued", "remind", "invite", "launch"], help="send-test: which mail")
    p.add_argument("--picks", default="", help="send-test: sample interests, comma-separated, e.g. 'd:trading|t:forecasting,d:derivatives'")
    p.add_argument("--week", help="weekly mail: the issue, e.g. 2026-w50")
    p.add_argument("--lang", default="zh", choices=list(LANGS), help="send-test: the language of the sample mail")
    p.add_argument("--data", help="weekly mail: where the issue's data is (a file, a folder or a URL) instead of WEEKLY_DATA")
    p.add_argument("--out", help="preview-weekly: the folder for the files")
    p.add_argument("--retry-failed", action="store_true", help="send-weekly: also send again to readers the mail server refused")
    p.add_argument("--force", action="store_true", help="send-weekly: send although the week is not over")
    p.add_argument("--due", action="store_true", help="clicks: every issue sent 3+ days ago whose clicks were not posted yet")
    p.add_argument("--send", action="store_true", help="send-launch, send-invite: really send (without it the readers are only listed)")
    p.add_argument("--notify", action="store_true", help="clicks: also post the short form to the Feishu group")
    args = p.parse_args(argv)
    cfg = load_config(args.config)
    # a sample mail needs no reader: it runs before the database is opened, so it cannot change it
    if args.command == "send-test":
        picks = clean_domains([k.strip() for k in args.picks.split(",") if k.strip()], []) if args.picks else []
        if picks is None:
            print("--picks: not a valid list of interests", file=sys.stderr)
            return 1
        return send_test(Mailer(cfg), cfg, args.to or "", kind=args.kind, picks=picks, week=args.week, source=args.data, lang=args.lang)
    store = Store(cfg["DB_PATH"])
    if args.command == "count":
        print(json.dumps(store.counts()))
        return 0
    if args.command == "feedback":  # what readers wrote, newest first
        for row in store.feedback():
            print(f"{row['at']}  {row['email']}\n{row['text']}\n")
        return 0
    if args.command == "clicks":
        return clicks_command(store, cfg, Feishu(cfg), args.week, due=args.due, notify=args.notify, source=args.data)
    if args.command == "send-invite":
        return send_invite(store, Mailer(cfg), cfg, Feishu(cfg), send=args.send)
    if args.command == "send-launch":
        return send_launch(store, Mailer(cfg), cfg, Feishu(cfg), send=args.send)
    if args.command == "send-confirms":
        return send_confirms(store, Mailer(cfg), cfg, Feishu(cfg), dry_run=args.dry_run, remind=args.remind)
    if args.command in ("preview-weekly", "send-weekly"):
        try:
            if args.command == "preview-weekly":
                if not args.out:
                    print("preview-weekly needs --out <folder>", file=sys.stderr)
                    return 1
                return preview_weekly(store, Mailer(cfg), cfg, args.week or "", args.out, args.data)
            if not args.dry_run and not service_follows_links(cfg):
                print("The running service does not answer the links of the weekly mails: restart it "
                      "(sudo systemctl restart iqf-subscribe), then send.", file=sys.stderr)
                return 1
            return send_weekly(store, Mailer(cfg), cfg, Feishu(cfg), args.week or "",
                               dry_run=args.dry_run, retry_failed=args.retry_failed, force=args.force, source=args.data)
        except (ValueError, OSError) as exc:
            print(f"{args.command}: {exc}", file=sys.stderr)
            return 1
    server = ThreadingHTTPServer((cfg["HOST"], int(cfg["PORT"])),
                                 make_handler(store, Mailer(cfg), cfg, RateLimiter(subscribe_limit(cfg), RATE_LIMIT[1]), Feishu(cfg)))
    sys.stderr.write(f"{now_iso()} listening on {cfg['HOST']}:{cfg['PORT']}\n")
    server.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
