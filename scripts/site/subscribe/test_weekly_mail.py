"""Tests: python3 -m unittest scripts/site/subscribe/test_weekly_mail.py (binds 127.0.0.1 for one test)."""
import email
import email.policy
import html
import io
import re
import json
import smtplib
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from contextlib import redirect_stderr, redirect_stdout
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
import subscribe_server as ss  # noqa: E402
import weekly_mail as wm  # noqa: E402

WEEK = "2026-w50"


def paper(n, field, task="forecasting", r=3, score=50):
    return {"id": f"p{n}", "title": f"Paper {n}", "summary": f"第 {n} 篇的概括。", "date": "2026-12-08", "url": f"/arxiv/paper/p{n}/",
            "orgs": ["北京大学"], "moreOrgs": False, "authors": [], "moreAuthors": False,
            "fd": [field] if isinstance(field, str) else field, "tt": [task], "r": r, "score": score}


def story(n, domains, score=10):
    return {"text": f"第 {n} 条要闻。", "en": f"Story {n}.", "day": "2026-12-09", "kind": "监管与央行", "domains": domains, "score": score,
            "links": [{"name": "彭博", "url": f"https://news.example/{n}"}]}


def issue(papers=None, others=None, current=False):
    """A week with one busy field (12 credit papers on top) and four quiet ones (3 papers each)."""
    if papers is None:
        papers = [paper(i, "credit-banking", "risk-assessment", score=90 - i) for i in range(12)]
        for k, field in enumerate(["trading", "asset-pricing", "derivatives", "macro-policy"]):
            papers += [paper(100 + 10 * k + i, field, ["forecasting", "pricing", "decision"][i], score=60 - 5 * k - i) for i in range(3)]
        papers.sort(key=lambda p: (-p["r"], -p["score"]))
    if others is None:
        others = [story(10 + i, ["market-structure"], score=30 - i) for i in range(8)] + [story(20 + i, ["trading"], score=5 - i) for i in range(5)]
    return {"version": 1, "id": WEEK, "weekNo": 50, "from": "2026-12-07", "to": "2026-12-13", "current": current, "today": "2026-12-11",
            "range": "2026 年 12 月 7 日至 12 月 13 日", "title": "AI × 金融周报 第 50 周",
            "stats": {"sources": 46, "collected": 2451, "relevant": 160, "events": 124, "papers": len(papers), "core": len(papers)},
            "links": {"issue": f"/news/{WEEK}/", "weekly": f"/weekly/{WEEK}/", "radar": "/arxiv/"},
            "top": [story(i, ["credit-banking"], score=50) for i in range(1, 6)], "others": others, "papers": papers}


def fields(papers):
    return Counter(p["fd"][0] for p in papers)


def e_url(url):
    """How a link address looks inside a mail's page that sends links through the site (quoted in the u= part)."""
    from urllib.parse import quote_plus
    return quote_plus(url)


class SelectTest(unittest.TestCase):
    def test_no_interests_spreads_papers_over_the_fields(self):
        view = wm.select(issue())
        self.assertEqual((view["picked"], view["focus"], len(view["rest"])), (False, [], 10))
        # 12 of the 24 papers and all the best scores are credit papers, yet every field gets two of the ten
        self.assertEqual(fields(view["rest"]), {"credit-banking": 2, "trading": 2, "asset-pricing": 2, "derivatives": 2, "macro-policy": 2})
        self.assertEqual([p["id"] for p in view["rest"]][:2], ["p0", "p1"])  # best first
        self.assertEqual(len(view["others"]), 6)
        self.assertEqual([s["text"] for s in view["others"]], [f"第 {10 + i} 条要闻。" for i in range(6)])  # by score

    def test_a_cell_needs_field_and_task_a_row_the_field_a_column_the_task(self):
        p = paper(1, ["trading", "crypto-defi"], "decision")
        hit = lambda *picks: wm.matches(p, wm.parse_picks(list(picks)))
        self.assertTrue(hit("d:trading|t:decision"))
        self.assertFalse(hit("d:trading|t:forecasting"))
        self.assertFalse(hit("d:derivatives|t:decision"))
        self.assertTrue(hit("d:crypto-defi"))
        self.assertTrue(hit("trading"))  # the older form: a bare field id
        self.assertTrue(hit("t:decision"))
        self.assertFalse(hit("t:pricing", "d:derivatives"))
        self.assertFalse(hit("nonsense"))

    def test_interests_come_first_but_never_fill_the_whole_mail(self):
        view = wm.select(issue(), ["d:credit-banking"])
        self.assertEqual(len(view["focus"]), 6)  # 12 would match
        self.assertEqual(fields(view["focus"]), {"credit-banking": 6})
        self.assertEqual(len(view["rest"]), 4)
        self.assertNotIn("credit-banking", fields(view["rest"]))  # the rest is from the other fields, one each
        self.assertEqual(set(fields(view["rest"]).values()), {1})
        self.assertEqual(view["names"], ["信用银行（全部任务）"])

    def test_few_matches_mean_more_from_the_other_fields_and_the_same_length(self):
        view = wm.select(issue(), ["d:trading|t:pricing", "d:derivatives|t:forecasting"])
        self.assertEqual(sorted(p["id"] for p in view["focus"]), ["p101", "p120"])
        self.assertEqual(len(view["rest"]), 8)
        self.assertFalse({p["id"] for p in view["focus"]} & {p["id"] for p in view["rest"]})

    def test_no_match_falls_back_to_the_even_spread(self):
        view = wm.select(issue(), ["d:fin-nlp|t:generation"])
        self.assertEqual((view["picked"], view["focus"], len(view["rest"])), (True, [], 10))
        mail = wm.Mail(issue(), view, "https://site.test")
        self.assertIn("本周您选择的方向暂无新论文", mail.note)
        self.assertEqual(mail.groups, [("", view["rest"])])  # one list, no group titles

    def test_a_week_with_few_papers_gives_everyone_what_there_is(self):
        data = issue(papers=[paper(i, "trading", score=9 - i) for i in range(4)])
        self.assertEqual(len(wm.select(data)["rest"]), 4)
        view = wm.select(data, ["d:trading"])
        self.assertEqual((len(view["focus"]), len(view["rest"])), (4, 0))

    def test_when_the_other_fields_run_out_the_readers_own_fill_the_mail(self):
        data = issue(papers=[paper(i, "trading", score=90 - i) for i in range(11)] + [paper(50, "derivatives", score=1)])
        view = wm.select(data, ["d:trading"])
        self.assertEqual((len(view["focus"]), len(view["rest"])), (9, 1))
        self.assertEqual([p["id"] for p in view["focus"]], [f"p{i}" for i in range(9)])

    def test_stories_from_the_readers_fields_move_up_at_most_three(self):
        view = wm.select(issue(), ["d:trading|t:forecasting", "t:pricing"])
        texts = [s["text"] for s in view["others"]]
        self.assertEqual(texts[:3], ["第 20 条要闻。", "第 21 条要闻。", "第 22 条要闻。"])
        self.assertEqual(texts[3:], ["第 10 条要闻。", "第 11 条要闻。", "第 12 条要闻。"])
        # a task alone says nothing about news (stories carry no task)
        self.assertEqual(wm.select(issue(), ["t:pricing"])["others"], wm.select(issue())["others"])

    def test_same_interests_same_mail_whatever_the_order(self):
        self.assertEqual(wm.variant_key(["d:trading", "t:pricing", "trading"]), wm.variant_key(["t:pricing", "d:trading"]))
        self.assertEqual(wm.variant_key(None), ())

    def test_names_match_the_sign_up_grid(self):
        self.assertEqual({k: v for k, v in wm.DOMAIN.items() if k != "general"}, ss.DOMAIN_SHORT)
        self.assertEqual(wm.TASK, ss.TASK_NAMES)
        self.assertEqual(wm.pick_names(["d:trading|t:forecasting", "t:pricing"]), ss.pick_names(["d:trading|t:forecasting", "t:pricing"]))


class RenderTest(unittest.TestCase):
    def test_a_mail_carries_the_content_and_the_readers_links(self):
        mail = wm.render(issue(), ["d:credit-banking", "d:trading|t:pricing"], "https://site.test/")
        self.assertEqual(mail["subject"], "AI × 金融周报 第 50 周｜第 1 条要闻")
        self.assertEqual((mail["focus"], mail["papers"]), (6, 10))
        page, text = mail["html"], mail["text"]
        for body in (page, text):
            self.assertIn("按您选择的方向排序：信用银行（全部任务）、交易执行 × 定价。", body)
            self.assertIn("您关注的方向 · 6 篇", body)
            self.assertIn("其他方向 · 4 篇", body)
            self.assertIn(wm.UNSUB, body)
            self.assertIn(wm.TOPICS, body)
            self.assertEqual(body.count(wm.FEEDBACK), 1)  # the button for suggestions, after the two site links
            self.assertEqual(body.count("utm_campaign=2026-w50"), 12)  # 10 papers and the two site links, nothing else
        self.assertEqual(page.count("/arxiv/paper/"), 10)
        self.assertNotIn("border-left", page)  # entries are parted by thin rules, not by coloured bars
        self.assertNotIn("utm_", "".join(s["links"][0]["url"] for s in issue()["top"]))
        self.assertRegex(page, r'更多论文</a></td></tr></table><table[^>]*><tr><td[^>]*><a href="\{\{FEEDBACK_URL\}\}"[^>]*>反馈与建议</a>')
        done = wm.personalize(mail, {"unsub": "https://site.test/api/subscribe/unsubscribe?t=tok&x=1",
                                     "topics": "https://site.test/subscribe/topics#t=tok", "feedback": "https://site.test/subscribe/feedback#t=tok"})
        self.assertNotIn("{{", done["html"] + done["text"])
        self.assertIn('<a href="https://site.test/subscribe/feedback#t=tok"', done["html"])
        self.assertIn("反馈与建议：https://site.test/subscribe/feedback#t=tok", done["text"])
        self.assertIn('href="https://site.test/api/subscribe/unsubscribe?t=tok&amp;x=1"', done["html"])
        self.assertIn("退订：https://site.test/api/subscribe/unsubscribe?t=tok&x=1", done["text"])

    def test_a_signed_mail_sends_its_links_through_the_site_and_says_so(self):
        plain = wm.render(issue(), ["d:credit-banking"], "https://site.test")
        self.assertNotIn("/api/subscribe/go", plain["html"])
        self.assertNotIn("记录您点击", plain["html"] + plain["text"])  # nothing is noted, so nothing is said
        mail = wm.render(issue(), ["d:credit-banking"], "https://site.test", sign=lambda week, url: f"sig{len(url)}")
        page = mail["html"]
        hrefs = [html.unescape(h) for h in re.findall(r'href="([^"]+)"', page)]
        through = [h for h in hrefs if h.startswith("https://site.test/api/subscribe/go?")]
        # 5 top stories and 6 more with one source each, 10 papers, the two site buttons
        self.assertEqual(len(through), 5 + 6 + 10 + 2)
        leads = []
        for h in through:
            q = parse_qs(urlsplit(h).query)
            self.assertEqual((q["w"], q["r"], q["s"]), ([WEEK], [wm.READER], [f"sig{len(q['u'][0])}"]))
            leads.append(q["u"][0])
        self.assertEqual(len(set(leads)), 23)
        self.assertIn("https://news.example/1", leads)
        self.assertEqual(sum("utm_campaign=2026-w50" in u for u in leads), 12)  # the site's own pages keep their mark
        # the reader's own links and the site's name in the sign-off stay as they are
        self.assertEqual([h for h in hrefs if not h.startswith("https://site.test/api/subscribe/go?")],
                         [wm.TOPICS, wm.FEEDBACK, "https://site.test/", wm.TOPICS, wm.UNSUB])
        self.assertIn("您收到此邮件，是因为订阅了 AI × 金融周报。为改进选题，本站会记录您点击了信中的哪些链接。", page)
        # the plain-text part keeps the addresses themselves, and says nothing about noting
        self.assertNotIn("/api/subscribe/go", mail["text"])
        self.assertNotIn("记录您点击", mail["text"])
        done = wm.personalize(mail, {"unsub": "u", "topics": "t", "feedback": "f", "reader": "Ab-_9"})
        self.assertEqual(done["html"].count("&amp;r=Ab-_9\""), 23 + 1)  # the links, and the picture that notes the mail was loaded
        self.assertIn('<img src="https://site.test/api/subscribe/open?w=2026-w50&amp;r=Ab-_9"', done["html"])
        self.assertNotIn("/api/subscribe/open", plain["html"])  # a mail that notes nothing has no picture either
        self.assertNotIn("{{", done["html"] + done["text"])
        # every address a mail can lead to has a name for the summary
        names = wm.link_names(issue(), "https://site.test")
        self.assertEqual({u for u in leads} - set(names), set())
        self.assertEqual(names["https://news.example/1"], ("要闻", "第 1 条要闻（彭博）"))
        self.assertEqual(names["https://site.test/arxiv/paper/p0/?utm_source=weekly-mail&utm_medium=email&utm_campaign=2026-w50"], ("论文", "Paper 0"))
        self.assertEqual(sorted(n for k, n in names.values() if k == "按钮"), ["更多论文", "更多论文（英文）", "看完整一期", "看完整一期（英文）"])

    def test_the_tagline_heads_every_mail(self):
        mail = wm.render(issue(), [], "https://site.test")
        self.assertIn(wm.TAGLINE.replace("\n", "<br>"), mail["html"])
        self.assertEqual(mail["text"].splitlines()[1:3], wm.TAGLINE.splitlines())

    def test_site_news_sits_between_the_summary_and_the_top_stories_and_is_noted_when_followed(self):
        site = [{"date": "2026-12-08", "title": f"新内容 {i}", "text": f"第 {i} 条说明。", "url": f"/page-{i}/"} for i in range(5)]
        plain = wm.render(issue(), [], "https://site.test")
        self.assertNotIn("本站新内容", plain["html"] + plain["text"])  # an issue without the list mails as before
        mail = wm.render({**issue(), "site": site}, ["d:credit-banking"], "https://site.test", sign=lambda week, url: "sig")
        page = mail["html"]
        self.assertLess(page.index("本站新内容"), page.index("新内容 0"))
        self.assertLess(page.index("新内容 3"), page.index("本周要闻&nbsp;"))  # the heading, not the preheader
        self.assertNotIn("新内容 4", page)  # four at most
        self.assertIn("第 0 条说明。", page)
        self.assertIn(e_url("https://site.test/page-0/?utm_source=weekly-mail&utm_medium=email&utm_campaign=2026-w50"), page)
        text = mail["text"]
        self.assertLess(text.index("【本站新内容】"), text.index("【本周要闻】"))
        self.assertIn("https://site.test/page-1/?utm_source=weekly-mail", text)
        names = wm.link_names({**issue(), "site": site}, "https://site.test")
        self.assertEqual(names["https://site.test/page-2/?utm_source=weekly-mail&utm_medium=email&utm_campaign=2026-w50"], ("本站新内容", "新内容 2"))

    def test_the_ending_signs_off_in_two_lines_and_shows_only_the_qr_codes_there_are(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            none = wm.render(issue(), [], "https://site.test", assets=folder)
            self.assertEqual(none["images"], {})
            self.assertNotIn("<img", none["html"])
            (folder / "site-qr.png").write_bytes(b"\x89PNG site")
            one = wm.render(issue(), [], "https://site.test", assets=folder)
            self.assertEqual(one["images"], {"site-qr": b"\x89PNG site"})
            self.assertEqual(re.findall(r'<img src="([^"]+)"', one["html"]), ["cid:site-qr"])
            (folder / "wechat-qr.png").write_bytes(b"\x89PNG wechat")
            two = wm.render(issue(), [], "https://site.test", assets=folder)
            # pictures travel inside the mail: nothing is fetched when it is opened, so opening cannot be tracked
            self.assertEqual(re.findall(r'<img src="([^"]+)"', two["html"]), ["cid:wechat-qr", "cid:site-qr"])
            self.assertIn("微信扫码关注", two["html"])
            self.assertNotIn("每周同步", two["html"])
            self.assertNotIn("cid:", wm.standalone(two))
            self.assertEqual(wm.standalone(two).count("data:image/png;base64,"), 2)
            # English mails show and carry the English site's code only
            (folder / "site-qr-en.png").write_bytes(b"\x89PNG site en")
            english = wm.render(issue(), [], "https://site.test", assets=folder, lang="en")
            self.assertEqual(english["images"], {"site-qr-en": b"\x89PNG site en"})
            self.assertEqual(re.findall(r'<img src="([^"]+)"', english["html"]), ["cid:site-qr-en"])
            self.assertNotIn("WeChat", english["html"] + english["text"])
        for mail in (none, two):
            self.assertRegex(mail["html"], r">AI\+金融开放平台</div>\s*<div[^>]*><a href=\"https://site.test/\"[^>]*>site.test</a>")
            self.assertIn("\nAI+金融开放平台\nhttps://site.test/\n", mail["text"])
            self.assertNotIn("协会", mail["text"])
            self.assertNotIn("Quant Group", mail["html"] + mail["text"])
        self.assertEqual(set(wm.load_images()), {"wechat-qr", "site-qr"})  # the pictures kept in mail-assets/
        self.assertEqual(set(wm.load_images(lang="en")), {"site-qr-en"})

    def test_no_interests_one_plain_list_without_a_line_about_it(self):
        mail = wm.render(issue(), [], "https://site.test")
        for body in (mail["html"], mail["text"]):
            self.assertNotIn("没有选方向", body)  # no line about it: the list simply starts
            self.assertNotIn("你", body)  # formal throughout: 您
            self.assertNotIn("均匀选", body)
            self.assertEqual(body.count(wm.TOPICS), 1)  # the footer's link for choosing topics is still there
        self.assertIn(">修改关注方向</a>", mail["html"])
        self.assertNotIn("您关注的方向", mail["html"])
        self.assertNotIn("其他方向", mail["html"])

    def test_the_subject_takes_whole_clauses_that_fit_a_phone(self):
        self.assertEqual(wm.headline("摩根大通建AI实验室训练基础模型，用海量市场数据预测价格走势，以应对新一代交易公司。"), "摩根大通建AI实验室训练基础模型")
        self.assertEqual(wm.headline("印度央行发布AI应用指引，规范银行使用AI。"), "印度央行发布AI应用指引，规范银行使用AI")
        self.assertEqual(wm.headline("第 1 条要闻。"), "第 1 条要闻")
        self.assertEqual(wm.headline(""), "")
        long = wm.headline("没" * 60)
        self.assertEqual((len(long), long[-1]), (36, "…"))
        data = issue()
        data["top"][0]["text"] = "摩根大通建AI实验室训练基础模型，用海量市场数据预测价格走势，以应对新一代交易公司。"
        mail = wm.render(data, [], "https://site.test")
        self.assertEqual(mail["subject"], "AI × 金融周报 第 50 周｜摩根大通建AI实验室训练基础模型")
        self.assertIn("用海量市场数据预测价格走势", mail["html"])  # the story itself stays whole

    def test_an_unfinished_week_says_so(self):
        self.assertIn("本周（截至 12/11）从 46 个信源", wm.render(issue(current=True), [], "https://site.test")["text"])
        self.assertIn("这一周从 46 个信源收集 2,451 条新闻", wm.render(issue(), [], "https://site.test")["text"])


class FlakyMailer(ss.Mailer):
    """Sends into the outbox, except to addresses listed in `errors`."""

    def __init__(self, cfg, errors=None):
        super().__init__(cfg)
        self.errors = errors or {}

    def send(self, to, *args, **kwargs):
        if to in self.errors:
            raise self.errors[to]
        return super().send(to, *args, **kwargs)


class SendTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        (d / "data").mkdir()
        (d / "data" / f"{WEEK}.json").write_text(json.dumps(issue()), encoding="utf-8")
        self.cfg = ss.load_config(None)
        self.cfg.update(DB_PATH=str(d / "s.db"), OUTBOX=str(d / "outbox.txt"), SITE_URL="https://site.test", SEND_PAUSE="0",
                        MAIL_MODE="outbox", MAIL_FROM="weekly@site.test", WEEKLY_DATA=str(d / "data"))
        self.store = ss.Store(self.cfg["DB_PATH"])
        self.feishu = ss.Feishu({})
        for address, picks in [("a@example.com", []), ("b@example.com", ["d:credit-banking"]), ("c@example.com", ["d:credit-banking"])]:
            self.join(address, picks)
        self.store.subscribe("pending@example.com", [], send=True)  # never confirmed: gets no weekly mail

    def tearDown(self):
        self.tmp.cleanup()

    def join(self, address, picks):
        self.assertTrue(self.store.confirm(self.store.subscribe(address, picks, send=True)["confirm_token"]))

    def run_send(self, mailer=None, **kwargs):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = ss.send_weekly(self.store, mailer or ss.Mailer(self.cfg), self.cfg, self.feishu, WEEK, **kwargs)
        return code, out.getvalue() + err.getvalue()

    def mails(self):
        files = sorted(Path(self.cfg["OUTBOX"] + ".d").glob("*.eml"))
        return [email.message_from_bytes(f.read_bytes(), policy=email.policy.default) for f in files]

    def test_every_confirmed_reader_gets_the_issue_once(self):
        code, said = self.run_send(dry_run=True)
        self.assertEqual(code, 0)
        self.assertIn("3 位已确认的读者", said)
        self.assertIn("这次要发 3 封（选了方向 2，没选 1；中文 3，英文 0）", said)
        self.assertEqual(self.mails(), [])  # a dry run mails nothing
        self.assertEqual(self.run_send()[0], 0)
        mails = self.mails()
        self.assertEqual(sorted(m["To"] for m in mails), ["a@example.com", "b@example.com", "c@example.com"])
        self.assertEqual(self.store.sends(WEEK), {"a@example.com": "sent", "b@example.com": "sent", "c@example.com": "sent"})
        tokens = {r["email"]: r["unsub_token"] for r in self.store.subscribed()}
        for m in mails:
            token = tokens[m["To"]]
            self.assertEqual(m["List-Unsubscribe"], f"<https://site.test/api/subscribe/unsubscribe?t={token}>")
            self.assertEqual(m["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click")
            page = m.get_body(("html",)).get_content()
            self.assertIn(f"https://site.test/subscribe/topics#t={token}", page)
            self.assertNotIn("{{", page)
            self.assertEqual("您关注的方向 · 6 篇" in page, m["To"] != "a@example.com")
            for other in set(tokens.values()) - {token}:
                self.assertNotIn(other, page)  # nobody gets somebody else's links
        # a second run reaches nobody again; a reader who joined in between gets the issue
        self.join("d@example.com", ["t:pricing"])
        code, said = self.run_send()
        self.assertIn("已发 3", said)
        self.assertIn("这次要发 1 封", said)
        self.assertEqual([m["To"] for m in self.mails()[3:]], ["d@example.com"])
        self.assertEqual(self.run_send()[0], 0)
        self.assertEqual(len(self.mails()), 4)

    def test_an_unfinished_or_missing_week_is_not_sent(self):
        Path(self.cfg["WEEKLY_DATA"], f"{WEEK}.json").write_text(json.dumps(issue(current=True)), encoding="utf-8")
        code, said = self.run_send()
        self.assertEqual(code, 1)
        self.assertIn("not over yet", said)
        self.assertEqual(self.mails(), [])
        self.assertEqual(self.run_send(force=True)[0], 0)
        self.assertEqual(len(self.mails()), 3)
        with self.assertRaises(ValueError):
            ss.load_week(self.cfg, "2026-w51", self.cfg["WEEKLY_DATA"] + "/nowhere")
        with self.assertRaises(ValueError):
            ss.load_week(self.cfg, "../etc/passwd")

    def test_a_refused_mail_can_be_retried_a_doubtful_one_is_never_resent(self):
        mailer = FlakyMailer(self.cfg, {"b@example.com": smtplib.SMTPRecipientsRefused({}), "c@example.com": TimeoutError()})
        code, said = self.run_send(mailer)
        self.assertEqual(code, 2)
        self.assertIn("sent 1, refused 1, in doubt 1, not tried 0", said)
        self.assertEqual(self.store.sends(WEEK), {"a@example.com": "sent", "b@example.com": "failed", "c@example.com": "unknown"})
        # an ordinary second run touches neither
        code, said = self.run_send()
        self.assertIn("这次要发 0 封", said)
        self.assertIn("被拒 1，不确定 1", said)
        self.assertEqual(len(self.mails()), 1)
        # asked to, it tries the refused one again; the doubtful one stays for a person to look at
        self.assertEqual(self.run_send(retry_failed=True)[0], 0)
        self.assertEqual([m["To"] for m in self.mails()], ["a@example.com", "b@example.com"])
        self.assertEqual(self.store.sends(WEEK)["c@example.com"], "unknown")

    def test_without_a_reachable_mail_service_the_batch_stops_and_can_start_again(self):
        mailer = FlakyMailer(self.cfg, {"a@example.com": smtplib.SMTPAuthenticationError(535, b"no")})
        code, said = self.run_send(mailer)
        self.assertEqual(code, 2)
        self.assertIn("not tried 3; stopped: mail service not reachable", said)
        self.assertEqual(self.store.sends(WEEK), {})
        self.assertEqual(self.run_send()[0], 0)
        self.assertEqual(len(self.mails()), 3)

    def test_three_refusals_in_a_row_stop_the_batch(self):
        for i in range(4):
            self.join(f"x{i}@example.com", [])
        refused = {f"x{i}@example.com": smtplib.SMTPDataError(554, b"limit") for i in range(4)}
        refused.update({r: smtplib.SMTPDataError(554, b"limit") for r in ("b@example.com", "c@example.com")})
        code, said = self.run_send(FlakyMailer(self.cfg, refused))
        self.assertEqual(code, 2)
        self.assertIn("refused 3", said)
        self.assertIn("stopped: three mails in a row were refused", said)

    def test_previews_hold_no_address_and_a_sample_mail_changes_nothing(self):
        out = Path(self.tmp.name) / "preview"
        with redirect_stdout(io.StringIO()) as said:
            self.assertEqual(ss.preview_weekly(self.store, ss.Mailer(self.cfg), self.cfg, WEEK, str(out)), 0)
        self.assertEqual(sorted(f.name for f in out.iterdir()),
                         [f"{WEEK}-0{n}.{ext}" for n in (0, 1) for ext in ("eml", "html")])
        everything = "".join(f.read_text(encoding="utf-8") for f in out.iterdir()) + said.getvalue()
        self.assertNotIn("@example.com", everything)
        self.assertIn("2 位读者  关心的方向 6 篇 / 共 10 篇  信用银行（全部任务）", said.getvalue())
        self.assertEqual(self.mails(), [])
        with redirect_stdout(io.StringIO()):
            self.assertEqual(ss.send_test(ss.Mailer(self.cfg), self.cfg, "t@example.com", week=WEEK, picks=["d:trading"]), 0)
        (mail,) = self.mails()
        # the QR code is a part of the mail itself, shown in place
        pictures = [part for part in mail.walk() if part.get_content_maintype() == "image"]  # both QR codes travel inside the mail
        self.assertEqual([(p["Content-ID"], p.get_content_disposition()) for p in pictures],
                         [("<wechat-qr>", "inline"), ("<site-qr>", "inline")])
        for cid in ("wechat-qr", "site-qr"):
            self.assertIn(f'src="cid:{cid}"', mail.get_body(("html",)).get_content())
        self.assertEqual(mail.get_body(("plain",)).get_content().count("AI+金融开放平台"), 2)  # under the date and in the sign-off
        self.assertEqual(mail["Subject"], "[测试] AI × 金融周报 第 50 周｜第 1 条要闻")
        self.assertIn("unsubscribe?t=sample-", mail["List-Unsubscribe"])
        self.assertEqual(self.store.sends(WEEK), {})
        self.assertEqual(self.store.counts(), {"subscribed": 3, "pending": 1})

    def test_a_sample_mail_from_the_command_line_never_opens_the_readers_database(self):
        d = Path(self.tmp.name) / "elsewhere"
        d.mkdir()
        config = d / "config.env"
        config.write_text(f"DB_PATH={d}/readers.db\nOUTBOX={d}/outbox.txt\nMAIL_MODE=outbox\nMAIL_FROM=weekly@site.test\n"
                          f"SITE_URL=https://site.test\nWEEKLY_DATA={self.cfg['WEEKLY_DATA']}\n", encoding="utf-8")
        with redirect_stdout(io.StringIO()):
            self.assertEqual(ss.main(["--config", str(config), "send-test", "--to", "t@example.com"]), 0)
            self.assertEqual(ss.main(["--config", str(config), "send-test", "--to", "t@example.com", "--week", WEEK]), 0)
        self.assertEqual(len(list((d / "outbox.txt.d").glob("*.eml"))), 2)
        self.assertFalse((d / "readers.db").exists())

    def serve(self):
        handler = ss.make_handler(self.store, ss.Mailer(self.cfg), self.cfg, ss.RateLimiter(3, 3600), self.feishu)
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_address[1]}"

    def follow(self, base, link, method="GET"):
        """(status, where it leads) of a link from a mail, asked of the local service."""
        class Stay(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *a, **k):
                return None
        req = urllib.request.Request(link.replace("https://site.test", base), method=method)
        try:
            with urllib.request.build_opener(Stay).open(req) as r:
                return r.status, None
        except urllib.error.HTTPError as answer:
            return answer.code, answer.headers.get("Location")

    def links_of(self, address):
        page = next(m for m in self.mails() if m["To"] == address).get_body(("html",)).get_content()
        return [html.unescape(h) for h in re.findall(r'href="([^"]+)"', page) if "/api/subscribe/go?" in h]

    def test_a_link_followed_is_noted_for_its_reader_and_leads_where_the_mail_said(self):
        base = self.serve()
        self.assertEqual(self.run_send()[0], 0)
        a, b = self.links_of("a@example.com"), self.links_of("b@example.com")
        self.assertEqual(len(a), 23)
        tokens = {r["email"]: r["unsub_token"] for r in self.store.subscribed()}
        for token in tokens.values():  # what stands for a reader in a link cannot unsubscribe anybody
            self.assertNotIn(token, "".join(a + b))
        story = next(h for h in a if "news.example%2F1&" in h)
        paper = next(h for h in a if "%2Farxiv%2Fpaper%2Fp0%2F" in h)
        self.assertEqual(self.follow(base, story), (302, "https://news.example/1"))
        self.assertEqual(self.follow(base, paper),
                         (302, "https://site.test/arxiv/paper/p0/?utm_source=weekly-mail&utm_medium=email&utm_campaign=2026-w50"))
        self.assertEqual(self.follow(base, story)[0], 302)  # a second time: still one row
        self.assertEqual(self.follow(base, next(h for h in b if "news.example%2F1&" in h))[0], 302)
        rows = {(r["email"], r["url"]): r["n"] for r in self.store.clicks(WEEK)}
        self.assertEqual(rows, {("a@example.com", "https://news.example/1"): 2, ("b@example.com", "https://news.example/1"): 1,
                                ("a@example.com", "https://site.test/arxiv/paper/p0/?utm_source=weekly-mail&utm_medium=email&utm_campaign=2026-w50"): 1})
        # a link checker's HEAD learns where the link leads and leaves no trace
        other = next(h for h in a if "news.example%2F2&" in h)
        self.assertEqual(self.follow(base, other, method="HEAD"), (302, "https://news.example/2"))
        # a link bent to lead elsewhere goes to the site's front page; so does one without a signature
        bent = story.replace("news.example%2F1&", "evil.example%2F1&")
        self.assertEqual(self.follow(base, bent), (303, "https://site.test/"))
        self.assertEqual(self.follow(base, re.sub(r"w=2026-w50", "w=2026-w49", story)), (303, "https://site.test/"))
        self.assertEqual(self.follow(base, "https://site.test/api/subscribe/go?u=https%3A%2F%2Fnews.example%2F1"), (303, "https://site.test/"))
        self.assertEqual(self.follow(base, "https://site.test/api/subscribe/go"), (303, "https://site.test/"))
        # the link works for anybody it was passed on to, and for a sample mail: nobody known, nothing noted
        self.assertEqual(self.follow(base, re.sub(r"r=[^&]+", "r=sample", other)), (302, "https://news.example/2"))
        self.assertEqual(self.follow(base, re.sub(r"&r=[^&]+", "", other)), (302, "https://news.example/2"))
        self.assertEqual(len(self.store.clicks(WEEK)), 3)
        # who unsubscribes takes the history along
        self.assertEqual(self.store.unsubscribe(tokens["a@example.com"]), "a@example.com")
        self.assertEqual([r["email"] for r in self.store.clicks(WEEK)], ["b@example.com"])
        self.assertEqual(self.follow(base, story)[0], 302)  # the old mail's links still lead somewhere
        self.assertEqual(len(self.store.clicks(WEEK)), 1)

    def load(self, base, src, ua="Mozilla/5.0 (Macintosh) AppleWebKit Thunderbird", ip="203.0.113.7", method="GET"):
        req = urllib.request.Request(src.replace("https://site.test", base), method=method, headers={"User-Agent": ua, "X-Real-IP": ip})
        with urllib.request.urlopen(req) as r:
            return r.status, r.headers.get("Content-Type"), r.read()

    def pixel_of(self, address):
        page = next(m for m in self.mails() if m["To"] == address).get_body(("html",)).get_content()
        return html.unescape(re.search(r'<img src="([^"]+/api/subscribe/open\?[^"]+)"', page).group(1))

    def test_a_mail_loaded_is_noted_with_where_it_came_from(self):
        base = self.serve()
        self.assertEqual(self.run_send()[0], 0)
        a, b = self.pixel_of("a@example.com"), self.pixel_of("b@example.com")
        status, kind, body = self.load(base, a)
        self.assertEqual((status, kind, body[:6]), (200, "image/gif", b"GIF89a"))
        self.load(base, a, ua="Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)", ip="66.249.0.1")
        self.load(base, b, ua="Mozilla/5.0", ip="17.0.0.9")
        self.load(base, b, method="HEAD")  # a checker: answered, nothing noted
        self.load(base, re.sub(r"r=[^&]+", "r=sample", a))  # a sample mail, or a forwarded one: nobody known
        self.load(base, a.replace(WEEK, "2026-w99x"))  # not an issue
        opens = {r["email"]: r["n"] for r in self.store.opens(WEEK)}
        self.assertEqual(opens, {"a@example.com": 2, "b@example.com": 1})
        hits = [(h["email"], h["ip"], h["proxy"]) for h in self.store.hits(WEEK, "open")]
        self.assertEqual(hits, [("a@example.com", "203.0.113.7", ""), ("a@example.com", "66.249.0.1", "gmail"),
                                ("b@example.com", "17.0.0.9", "apple")])
        self.assertIn("Thunderbird", self.store.hits(WEEK, "open")[0]["ua"])
        # a click keeps its IP and User-Agent too
        story = next(h for h in self.links_of("a@example.com") if "news.example%2F1&" in h)
        req = urllib.request.Request(story.replace("https://site.test", base), headers={"User-Agent": "Mobile Safari", "X-Real-IP": "198.51.100.4"})
        class Stay(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *a, **k):
                return None
        with self.assertRaises(urllib.error.HTTPError):
            urllib.request.build_opener(Stay).open(req)
        click = self.store.hits(WEEK, "click")
        self.assertEqual([(h["email"], h["url"], h["ip"], h["ua"]) for h in click],
                         [("a@example.com", "https://news.example/1", "198.51.100.4", "Mobile Safari")])
        # who unsubscribes takes opens and their details along
        token = next(r["unsub_token"] for r in self.store.subscribed() if r["email"] == "a@example.com")
        self.store.unsubscribe(token)
        self.assertEqual([r["email"] for r in self.store.opens(WEEK)], ["b@example.com"])
        self.assertEqual({h["email"] for h in self.store.hits(WEEK)}, {"b@example.com"})

    def test_details_stop_growing_but_the_count_goes_on(self):
        base = self.serve()
        self.run_send()
        a = self.pixel_of("a@example.com")
        for _ in range(ss.HITS_PER_READER + 5):
            self.load(base, a)
        self.assertEqual(self.store.opens(WEEK)[0]["n"], ss.HITS_PER_READER + 5)
        self.assertEqual(len(self.store.hits(WEEK, "open")), ss.HITS_PER_READER)

    def test_a_sample_mail_and_the_previews_use_the_same_kind_of_links_and_note_nothing(self):
        base = self.serve()  # the service made the key the links are signed with
        with redirect_stdout(io.StringIO()):
            self.assertEqual(ss.send_test(ss.Mailer(self.cfg), self.cfg, "t@example.com", week=WEEK), 0)
            self.assertEqual(ss.preview_weekly(self.store, ss.Mailer(self.cfg), self.cfg, WEEK, str(Path(self.tmp.name) / "p")), 0)
        links = self.links_of("t@example.com")
        self.assertEqual(len(links), 23)
        self.assertTrue(all(h.endswith("&r=sample") for h in links))
        self.assertEqual(self.follow(base, links[0]), (302, "https://news.example/1"))
        self.assertEqual(self.store.clicks(WEEK), [])
        self.assertEqual((Path(self.tmp.name) / "p" / f"{WEEK}-00.html").read_text(encoding="utf-8").count("&amp;r=sample\""), 23 + 1)

    def click(self, address, url, at, again=None):
        self.store.db.execute("INSERT INTO clicks (week, email, url, first_at, last_at, n) VALUES (?, ?, ?, ?, ?, ?)",
                              (WEEK, address, url, at, again or at, 2 if again else 1))

    def test_the_summary_says_who_followed_what_and_leaves_out_a_gateways_check(self):
        self.assertEqual(self.run_send()[0], 0)
        paper = "https://site.test/arxiv/paper/p0/?utm_source=weekly-mail&utm_medium=email&utm_campaign=2026-w50"
        self.click("a@example.com", "https://news.example/1", "2026-12-15T01:00:00+00:00")
        self.click("a@example.com", paper, "2026-12-15T01:02:00+00:00")
        self.click("b@example.com", paper, "2026-12-15T02:00:00+00:00")
        # c's mail gateway opened five links in two seconds; c came back to one of them an hour later
        for i in range(5):
            self.click("c@example.com", f"https://news.example/{i + 1}", "2026-12-15T03:00:0%d+00:00" % (i // 2),
                       again="2026-12-15T04:10:00+00:00" if i == 4 else None)
        full, short = ss.click_report(self.store, self.cfg, WEEK)
        self.assertEqual(short, "AI × 金融周报 第 50 周的点击：发到 3 人，3 人点过信里的链接（100%），共点开 4 条。\n点得最多的：\n"
                                "1. 论文　Paper 0（2 人）\n2. 要闻　第 1 条要闻（彭博）（1 人）\n3. 要闻　第 5 条要闻（彭博）（1 人）")
        self.assertNotIn("@", short)  # the group gets the totals; who followed what stays on the server
        self.assertIn("  a@example.com　2 条\n    12-15 09:00　要闻　第 1 条要闻（彭博）\n    12-15 09:02　论文　Paper 0\n", full)
        self.assertIn("  c@example.com　1 条\n    12-15 12:10　要闻　第 5 条要闻（彭博）\n", full)
        self.assertIn("没算进去的（3 秒内连点 4 条以上，多半是邮箱的安全检查在逐条打开链接）：\n  c@example.com　4 条\n", full)
        # nobody followed anything: the summary still says how many got the issue
        self.store.db.execute("DELETE FROM clicks")
        self.assertEqual(ss.click_report(self.store, self.cfg, WEEK)[1], "AI × 金融周报 第 50 周的点击：发到 3 人，0 人点过信里的链接。")

    def test_each_issue_is_summed_up_once_three_days_after_it_went_out(self):
        said = []

        class Group(ss.Feishu):
            def notify(self, text, wait=False):
                said.append(text)
        ago = lambda days: (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")
        self.assertEqual(ss.due_weeks(self.store), [])  # no key yet: no mail had links that note anything
        self.store.link_key()
        self.assertEqual(self.run_send()[0], 0)
        self.assertEqual(ss.due_weeks(self.store), [])  # sent just now
        # an issue that went out before the links noted anything is never summed up
        self.store.db.execute("INSERT INTO sends (week, email, status, at) VALUES ('2026-w49', 'a@example.com', 'sent', ?)", (ago(9),))
        self.store.db.execute("UPDATE meta SET at=? WHERE key='link-key'", (ago(6),))
        self.store.db.execute("UPDATE sends SET at=? WHERE week=?", (ago(4), WEEK))
        self.assertEqual(ss.due_weeks(self.store), [WEEK])
        with redirect_stdout(io.StringIO()) as out:
            self.assertEqual(ss.clicks_command(self.store, self.cfg, Group({}), None, due=True, notify=True), 0)
            self.assertEqual(ss.clicks_command(self.store, self.cfg, Group({}), None, due=True, notify=True), 0)  # the next day's run
        self.assertEqual(said, ["AI × 金融周报 第 50 周的点击：发到 3 人，0 人点过信里的链接。"])
        self.assertEqual(out.getvalue().count("第 50 周的点击"), 1)
        # asked for by name, an issue can be looked at any time, without posting
        with redirect_stdout(io.StringIO()) as out:
            self.assertEqual(ss.clicks_command(self.store, self.cfg, Group({}), WEEK), 0)
            self.assertEqual(ss.clicks_command(self.store, self.cfg, Group({}), None), 1)
        self.assertEqual(len(said), 1)

    def test_no_issue_goes_out_while_the_running_service_does_not_know_its_links(self):
        class Old(BaseHTTPRequestHandler):  # a service started before the links existed
            def log_message(self, *a):
                pass

            def do_GET(self):
                self.send_response(404)
                self.end_headers()
        old = ThreadingHTTPServer(("127.0.0.1", 0), Old)
        threading.Thread(target=old.serve_forever, daemon=True).start()
        self.addCleanup(old.server_close)
        self.addCleanup(old.shutdown)
        self.assertFalse(ss.service_follows_links({"HOST": "127.0.0.1", "PORT": str(old.server_address[1])}))
        port = self.serve().rsplit(":", 1)[1]
        self.assertTrue(ss.service_follows_links({"HOST": "127.0.0.1", "PORT": port}))
        config = Path(self.tmp.name) / "c.env"
        lines = "".join(f"{k}={self.cfg[k]}\n" for k in ("DB_PATH", "OUTBOX", "SITE_URL", "SEND_PAUSE", "MAIL_MODE", "MAIL_FROM", "WEEKLY_DATA"))
        config.write_text(lines + f"PORT={old.server_address[1]}\n", encoding="utf-8")
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()) as err:
            self.assertEqual(ss.main(["--config", str(config), "send-weekly", "--week", WEEK]), 1)
            self.assertEqual(ss.main(["--config", str(config), "send-weekly", "--week", WEEK, "--dry-run"]), 0)
        self.assertIn("restart it", err.getvalue())
        self.assertEqual(self.mails(), [])
        config.write_text(lines + f"PORT={port}\n", encoding="utf-8")
        with redirect_stdout(io.StringIO()):
            self.assertEqual(ss.main(["--config", str(config), "send-weekly", "--week", WEEK]), 0)
        self.assertEqual(len(self.mails()), 3)

    def test_the_topics_page_reads_only_a_confirmed_readers_topics(self):
        handler = ss.make_handler(self.store, ss.Mailer(self.cfg), self.cfg, ss.RateLimiter(3, 3600), self.feishu)
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_address[1]}/api/subscribe/domains"

        def get(token):
            try:
                with urllib.request.urlopen(f"{base}?t={token}") as r:
                    return r.status, json.loads(r.read())
            except urllib.error.HTTPError as err:
                return err.code, json.loads(err.read())
        try:
            token = next(r["unsub_token"] for r in self.store.subscribed() if r["email"] == "b@example.com")
            self.assertEqual(get(token), (200, {"ok": True, "domains": ["d:credit-banking"]}))
            self.assertEqual(get("nobody"), (404, {"ok": False, "domains": []}))
            pending = self.store.db.execute("SELECT unsub_token FROM subscribers WHERE status='pending'").fetchone()[0]
            self.assertEqual(get(pending)[0], 404)
        finally:
            server.shutdown()
            server.server_close()

    def test_a_confirmed_reader_can_send_suggestions_which_are_kept_and_passed_on(self):
        said = []

        class Group(ss.Feishu):  # stands in for the team's Feishu group
            def notify(self, text, wait=False):
                said.append(text)
        handler = ss.make_handler(self.store, ss.Mailer(self.cfg), self.cfg, ss.RateLimiter(3, 3600), Group({}))
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()

        def post(body):
            req = urllib.request.Request(f"http://127.0.0.1:{server.server_address[1]}/api/subscribe/feedback",
                                         data=json.dumps(body).encode(), method="POST", headers={"Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req) as r:
                    return r.status, json.loads(r.read())
            except urllib.error.HTTPError as err:
                return err.code, json.loads(err.read())
        try:
            token = next(r["unsub_token"] for r in self.store.subscribed() if r["email"] == "b@example.com")
            self.assertEqual(post({"t": token, "text": "  希望多一些信用风险的论文。\r\n\n\n\n另外想看实务案例\x00  "}), (200, {"ok": True}))
            (row,) = self.store.feedback()
            self.assertEqual((row["email"], row["text"]), ("b@example.com", "希望多一些信用风险的论文。\n\n另外想看实务案例"))
            self.assertEqual(said, ["读者建议：b@example.com\n希望多一些信用风险的论文。\n\n另外想看实务案例"])
            # nothing is kept from an unknown link, from a reader who has not confirmed, or without usable text
            pending = self.store.db.execute("SELECT unsub_token FROM subscribers WHERE status='pending'").fetchone()[0]
            self.assertEqual(post({"t": "nobody", "text": "x"})[0], 404)
            self.assertEqual(post({"t": pending, "text": "x"})[0], 404)
            for text in ("", "   \n ", "字" * (ss.FEEDBACK_MAX_CHARS + 1), 7, None):
                self.assertEqual(post({"t": token, "text": text})[0], 400)
            self.assertEqual(post({"text": "x"})[0], 400)
            self.assertEqual(len(self.store.feedback()), 1)
            # a reader can write a few times a day, not without end
            for _ in range(ss.FEEDBACK_PER_DAY - 1):
                self.assertEqual(post({"t": token, "text": "字" * ss.FEEDBACK_MAX_CHARS})[0], 200)
            self.assertEqual(post({"t": token, "text": "one more"}), (429, {"ok": False, "error": "too-many"}))
            self.assertEqual(len(self.store.feedback()), ss.FEEDBACK_PER_DAY)
            self.assertEqual(len(said), ss.FEEDBACK_PER_DAY)
            # yesterday's do not count
            self.store.db.execute("UPDATE feedback SET at='2026-01-01T00:00:00+00:00'")
            self.assertEqual(post({"t": token, "text": "tomorrow"})[0], 200)
            out = io.StringIO()
            config = Path(self.tmp.name) / "c.env"
            config.write_text(f"DB_PATH={self.cfg['DB_PATH']}\n", encoding="utf-8")
            with redirect_stdout(out):
                self.assertEqual(ss.main(["--config", str(config), "feedback"]), 0)
            self.assertIn("b@example.com\ntomorrow\n", out.getvalue())
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
