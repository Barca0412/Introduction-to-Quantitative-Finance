"""python3 -m unittest scripts.conferences.tests.test_conferences -v"""

import json
import unittest
from unittest import mock

from scripts.conferences import collect, describe, people, site_data, titles
from scripts.conferences.schools import display_zh, school

LIST_OLD = ('<article class="session-item" id="2033"> <span class="association-name">American Finance Association</span></article>'
            '<article class="session-item" id="9"> <span class="association-name">Econometric Society</span></article>')
LIST_NEW = "<article class='session-item' id=\"1767\"> <span class='association-name'>American Finance Association</span></article>"
SESSION_OLD = ('<h1>x</h1><h1 style="clear:both;">Asset Pricing: Factors</h1> <span class="date"> Friday, Jan. 5, 2018 </span>'
               '<article class="paper" id="14614"> <h3 class="paper-title"> An Anatomy of Arbitrageurs </h3>'
               '<section class="authors"> <div class="author"> <div class="name">Jie Li</div>, <div class="organization">INSEAD</div> </div>'
               '<div class="author"> <div class="name">Wei Xiong</div>, <div class="organization">Princeton University and NBER</div> </div></section>'
               '<a class="download-icon" href="/conference/2018/preliminary/paper/hnerD6Zi">Download Preview</a>'
               '<section class="abstract"> <h4 class="abstract-title">Abstract</h4> This paper studies<br> arbitrageurs. </section></article>')


class Program(unittest.TestCase):
    def test_sessions_on_old_and_new_list_pages(self):
        self.assertEqual(collect.aea_sessions(LIST_OLD, "American Finance Association"), ["2033"])
        self.assertEqual(collect.aea_sessions(LIST_NEW, "American Finance Association"), ["1767"])

    def test_session_page(self):
        [p] = collect.aea_session(SESSION_OLD, "https://www.aeaweb.org/conference/2018/preliminary/2033", "afa", 2018)
        self.assertEqual((p["id"], p["date"], p["session"], p["title"]), ("afa:2018:14614", "2018-01-05", "Asset Pricing: Factors", "An Anatomy of Arbitrageurs"))
        self.assertEqual(p["authors"], [{"name": "Jie Li", "org": "INSEAD"}, {"name": "Wei Xiong", "org": "Princeton University and NBER"}])
        self.assertEqual(p["abstract"], "This paper studies arbitrageurs.")
        self.assertEqual(p["url"], "https://www.aeaweb.org/conference/2018/preliminary/paper/hnerD6Zi")

    def test_conftool_session(self):
        page = ("<span class='font14'><b>AP 02: Machine Learning Methods</b></span>"
                "<div id='paperID490'> <p class=\"paper_title\">Machine Learning Mutual Fund Flows</p>"
                "<p class=\"paper_author\"> <u>J&uuml;rg Fausch</u><sup>1</sup>, Moreno Frigg<sup>2</sup></p>"
                "<p class=\"paper_organisation\">1:&nbsp;Lucerne University; 2:&nbsp;University of Neuch&acirc;tel</p>"
                "<p class=\"paper_abstract\">We predict fund flows.</p></div>")
        [p] = collect.conftool_session(page, "https://x/index.php?page=browseSessions&form_session=559", "efa", 2026, "2026-08-20")
        self.assertEqual((p["id"], p["session"], p["session_id"]), ("efa:2026:490", "AP 02: Machine Learning Methods", "559"))
        self.assertEqual(p["authors"], [{"name": "Jürg Fausch", "org": "Lucerne University"}, {"name": "Moreno Frigg", "org": "University of Neuchâtel"}])

    def test_finished_meetings_are_read_once(self):
        conf = {"id": "afa", "kind": "aea", "host": "AFA"}
        store = {"items": [{"id": "afa:2018:1", "src": "afa", "year": 2018, "date": "2018-01-05", "discussants": [], "chair": []},
                           {"id": "afa:2019:1", "src": "afa", "year": 2019, "date": "2019-01-05"}]}
        calls = []
        collect.FETCHERS["aea"], old = (lambda c, y, http=None: calls.append(y) or []), collect.FETCHERS["aea"]
        try:
            logs = collect.collect(conf, store, [2018, 2019, 2027], this_year=2026)
        finally:
            collect.FETCHERS["aea"] = old
        # 2018 is stored and complete; 2019 was stored before discussants and chairs were kept: read once more.
        self.assertEqual(calls, [2019, 2027])
        self.assertEqual(logs[0]["skipped"], 1)

    def test_aea_discussants(self):
        page = ("<h1>American Economic Association</h1><h1>Asset Pricing</h1>"
                "<h4 class='date-time'><span class='date'>Tuesday, Jan. 5, 2019 <span class='time'> <span class='icon-clock'></span> 1:00 PM - 3:00 PM (EST) </span></span></h4>"
                "<ul><li class='presiding'><span class='presiding-label'>Chair:</span><span class='name'>Howard Kung,</span>"
                "<span class='organization'> London Business School</span></li></ul>"
                "<article class='paper' id='7'><h3 class='paper-title'>A</h3><div class='name'>Ann Lee</div>,"
                "<div class='organization'>Yale University</div></article>"
                "<section class=\"discussants\"><h5>Discussant(s)</h5><div class=\"discussant\"><div class=\"name\">Wenxin Du</div>,"
                "<div class=\"organization\">Federal Reserve Board</div></div></section>")
        [p] = collect.aea_session(page, "https://www.aeaweb.org/conference/2019/preliminary/943", "afa", 2019)
        self.assertEqual(p["discussants"], [{"name": "Wenxin Du", "org": "Federal Reserve Board"}])
        # The last paper's authors stop at its </article>: the session's discussants are not its authors.
        self.assertEqual(p["authors"], [{"name": "Ann Lee", "org": "Yale University"}])
        self.assertEqual(p["discussant_level"], "session")
        self.assertEqual((p["chair"], p["time"]), ([{"name": "Howard Kung", "org": "London Business School"}], "1:00 PM–3:00 PM"))

    def test_editorialexpress(self):
        page = ("<h2>Detailed List of Sessions</h2><tr bgcolor=\"lightgrey\"><th align=left><a NAME=\"6\">Session 1: "
                "<a href=\"#ss_6\">AI and Financial Markets</a><br>June 27, 2026 8:00 to 9:45<br>Location: S228</a></th></tr>"
                "<tr><td align=left>Session Chair: <a href=\"mailto:x\">Lin Cong</a>, Cornell University</td></tr>"
                "<tr><td align=left>&nbsp;<p></td>"
                "<tr><td align=left><a href=\"https://editorialexpress.com/cgi-bin/conference/download.cgi?db_name=CICF2026&amp;paper_id=112\">"
                "Let Tables Talk</a></td><tr><td align=left>&nbsp;&nbsp;&nbsp;By Jianqing Fan; Princeton University<br>"
                "&nbsp;&nbsp;&nbsp;Qingfu Liu; Fudan University</td><tr><td align=left>&nbsp;&nbsp;&nbsp;Presented by: "
                "<a href=\"mailto:y\">rongkai pei</a>, Fudan University</td><tr><td align=left>&nbsp;&nbsp;&nbsp;Discussant: "
                "&nbsp;&nbsp;<a href=\"mailto:z\">Zhimin Chen</a>, Nanyang Technological University<br>")
        [p] = collect.ee_program(page, "cicf", 2026, "https://editorialexpress.com/x")
        self.assertEqual((p["id"], p["date"], p["session"]), ("cicf:2026:112", "2026-06-27", "AI and Financial Markets"))
        self.assertEqual(p["authors"][1], {"name": "Qingfu Liu", "org": "Fudan University"})
        self.assertEqual(p["presenter"], {"name": "rongkai pei", "org": "Fudan University"})
        self.assertEqual(p["discussants"], [{"name": "Zhimin Chen", "org": "Nanyang Technological University"}])
        self.assertIn("paper_id=112", p["url"])
        self.assertEqual((p["chair"], p["time"]), ([{"name": "Lin Cong", "org": "Cornell University"}], "8:00–9:45"))

    def test_cfrc_page(self):
        page = ("<p>Saturday, July 2, 2016, 12:00 pm - 1:30 pm</p><p>Conference Lunch - Cafeteria</p>"
                "<p>Saturday, July 2, 2016, 1:30 pm - 3:00 pm</p><p>Equity Market - Room 1-100, 1/F Building 1</p>"
                "<p>Xiaoyan Zhang, Purdue University</p>"
                "<p><a href=\"/__local/a.pdf?e=.pdf\">Leverage Networks and Market Crashes</a></p>"
                "<p>Jiangze Bian, University of International Business and Economics</p><p>Zhi Da, University of Notre Dame</p>"
                "<p>Evidence about Bubble Mechanisms</p><p>Neil Pearson, University of Illinois at Urbana-Champaign</p>"
                "<p>Discussants:</p><p>Grace Xing Hu, The University of Hong Kong</p><p>Pengjie Gao, HKUST</p>"
                "<p>消费金融- Room 1-200, 2/F Building 1</p><p>李 焰，中国人民大学</p>"
                "<p>声誉的价值——来自P2P网络借贷的证据</p><p>李 焰，中国人民大学</p><p>Discussants:</p><p>王 琳，中国人民大学</p>")
        papers = collect.cfrc_program(page, "cfrc", 2016, "https://cfrc.pbcsf.tsinghua.edu.cn/cn2016/hyrc.htm")
        self.assertEqual([p["title"] for p in papers], ["Leverage Networks and Market Crashes", "Evidence about Bubble Mechanisms", "声誉的价值——来自P2P网络借贷的证据"])
        self.assertEqual(papers[0]["session"], "Equity Market")
        self.assertEqual(papers[0]["url"], "https://cfrc.pbcsf.tsinghua.edu.cn/__local/a.pdf?e=.pdf")
        self.assertEqual([a["name"] for a in papers[0]["authors"]], ["Jiangze Bian", "Zhi Da"])
        self.assertEqual(papers[1]["discussants"], [{"name": "Pengjie Gao", "org": "HKUST"}])
        self.assertEqual((papers[2]["session"], papers[2]["authors"]), ("消费金融", [{"name": "李焰", "org": "中国人民大学"}]))
        self.assertEqual(papers[0]["chair"], [{"name": "Xiaoyan Zhang", "org": "Purdue University"}])
        self.assertEqual(papers[2]["chair"], [{"name": "李焰", "org": "中国人民大学"}])

    def test_a_finished_meeting_with_misread_sessions_is_read_again(self):
        stored = lambda session: {"id": "cfam:2024:2-1", "src": "cfam", "year": 2024, "session": session, "session_id": "2", "title": "t",
                                  "authors": [], "discussants": [], "chair": [], "zh": "本站的概括"}
        fetched = {k: v for k, v in stored("风险管理与保险1").items() if k != "zh"}
        conf = {"id": "cfam", "kind": "cfam_pdf", "editions": [{"year": 2024, "url": "u"}]}
        with mock.patch.dict(collect.FETCHERS, {"cfam_pdf": lambda *a: [dict(fetched)]}):
            for wrong in ("点评人：余俊彪 深圳北理莫斯科大学", "时间 11月9日（周六）下午"):
                store = {"items": [stored(wrong)]}
                self.assertEqual(collect.collect(conf, store, [2024], this_year=2026)[0]["found"], 1)
                self.assertEqual([(x["session"], x["zh"]) for x in store["items"]], [("风险管理与保险1", "本站的概括")])
            [log] = collect.collect(conf, store, [2024], this_year=2026)
        self.assertEqual(log["skipped"], 1)

    def test_cfam_books(self):
        y2025 = ("分会场日程\n分会场 1：实证资产定价\n时间：11 月 1 日下午 13:30-15:15\n地点：紫金厅\n"
                 "1、 Forecast by Parts: Improving Mean-Variance Portfolio Optimization\nand Sparse Covariance Estimation\n"
                 "Yanyan Lin; Chongfeng Wu\n报告人：吴冲锋 上海交通大学\n2、 Narrative Ambiguity Matters Even More\nXinbei Wei\n报告人：魏欣蓓 山东大学\n")
        a, b = collect.cfam_program(y2025, "cfam", 2025, "u", "2025-11-01")
        self.assertEqual(a["title"], "Forecast by Parts: Improving Mean-Variance Portfolio Optimization and Sparse Covariance Estimation")
        self.assertEqual((a["session"], a["date"], a["presenter"]), ("实证资产定价", "2025-11-01", {"name": "吴冲锋", "org": "上海交通大学"}))
        self.assertEqual([x["name"] for x in b["authors"]], ["Xinbei Wei"])
        wrapped = ("分会场 59：资产收益分解与预测\n2 、 Predicting the Predictable: Decomposing and Forecasting Stock Returns in a Data-rich\n"
                   "Environment\nTingting Cheng; Xuanbin Yang; Albert Bo Zhao\n报告人：赵博 南开大学\n")
        [w] = collect.cfam_program(wrapped, "cfam", 2025, "u", "2025-11-02")
        self.assertEqual(w["title"], "Predicting the Predictable: Decomposing and Forecasting Stock Returns in a Data-rich Environment")
        self.assertEqual([x["name"] for x in w["authors"]], ["Tingting Cheng", "Xuanbin Yang", "Albert Bo Zhao"])
        self.assertEqual((a["time"], b["chair"]), ("13:30–15:15", []))
        y2024 = ("        金融市场与系统性风险\n 分会场1\n        主持人：刘红忠 复旦大学\n        题 目：日内与隔夜收益率信息：基于中国A股的研究\n"
                 "        作 者：陈 蓉，胡 震，郑振龙\n        报告人：胡 震 厦门大学\n        点评人：王雅斐 上海交通大学\n"
                 "            题 目：夜班工作的信息价值：来自中国的证据\n11月9日下午\n            作 者：余俊彪\n13:30-15:00\n"
                 "            报告人：余俊彪 深圳北理莫斯科大学\n A4302教室\n            点评人：胡 震 厦门大学\n")
        a, b = collect.cfam_program(y2024, "cfam", 2024, "u", "2024-11-09")
        self.assertEqual((a["session"], [x["name"] for x in a["authors"]]), ("金融市场与系统性风险", ["陈蓉", "胡震", "郑振龙"]))
        self.assertEqual(a["discussants"], [{"name": "王雅斐", "org": "上海交通大学"}])
        self.assertEqual(b["chair"], [{"name": "刘红忠", "org": "复旦大学"}])
        self.assertEqual((b["title"], b["presenter"]["org"]), ("夜班工作的信息价值：来自中国的证据", "深圳北理莫斯科大学"))
        # A subject of eight characters or more is not a title of the session above, mid-page or after
        # a page's own time line; a short one and the papers around them read as before.
        paper = "题 目：{}\n作 者：陈 蓉，胡 震\n报告人：胡 震 厦门大学\n点评人：余俊彪 深圳北理莫斯科大学\n"
        y2024 = ("金融市场与系统性风险\n分会场1\n主持人：刘红忠 复旦大学\n" + paper.format("城投债担保网络与违约风险传染")
                 + "        风险管理与保险1\n 分会场2\n        主持人：潘 敏 武汉大学\n" + paper.format("碳价格风险是否被股票市场定价？")
                 + "\n                 中国·广州 / 13 /\n     华南理工大学经济学科建设40周年\n\n  时间         11月10日（周日）上午\n\n"
                 + "        锐思数据与行为金融专场\n 分会场3\n        主持人：冯 玲 福州大学\n" + paper.format("监管评级对中小银行风险防控的有效性研究")
                 + "        公司金融1\n 分会场4\n        主持人：汪冬华 华东理工大学\n" + paper.format("独董的独立性能提升企业ESG表现吗？"))
        got = collect.cfam_program(y2024, "cfam", 2024, "u", "2024-11-09")
        self.assertEqual([(x["id"], x["session"], x["date"], x["chair"][0]["name"]) for x in got],
                         [("cfam:2024:1-1", "金融市场与系统性风险", "2024-11-09", "刘红忠"), ("cfam:2024:2-1", "风险管理与保险1", "2024-11-09", "潘敏"),
                          ("cfam:2024:3-1", "锐思数据与行为金融专场", "2024-11-10", "冯玲"), ("cfam:2024:4-1", "公司金融1", "2024-11-10", "汪冬华")])
        self.assertEqual({(x["discussants"][0]["name"], len(x["discussants"])) for x in got}, {("余俊彪", 1)})
        y2026 = ("分会场 1： 高管薪酬与在职消费\n时间： 10 月 24 日 13:30—15:15 地点： 金融学院 105 主持人： 王 垒 中国海洋大学\n"
                 "Finfluencers and Stock Market Quality: Evidence from TikTok\n作者： J. Anthony Cookson; Qingfu Liu\n"
                 "报告人： 刘庆富 复旦大学\n点评人： 王可第 北京理工大学经济学院\n")
        [c] = collect.cfam_program(y2026, "cfam", 2026, "u", "2026-10-24")
        self.assertEqual((c["title"], c["date"], c["session"]), ("Finfluencers and Stock Market Quality: Evidence from TikTok", "2026-10-24", "高管薪酬与在职消费"))
        self.assertEqual(c["presenter"], {"name": "刘庆富", "org": "复旦大学"})
        self.assertEqual((c["chair"], c["time"]), ([{"name": "王垒", "org": "中国海洋大学"}], "13:30–15:15"))
        # Two columns can split a discussant around the institution, the label coming after them.
        split = ("分会场 25： 劳动变迁与家庭福利\n户籍地机器人应用对农民工回流的影响研究\n作者： 吕学梁；鲁泽志\n"
                 "报告人：                 鲁泽志                   青岛大学\n                          阿卜杜凯\n"
                 "                                                湖南大学金融与统计学院\n                          尤木赛麦提\n     点评人：\n"
                 "延迟退休的储蓄效应：基于养老模式的视角\n作者： 张琳琳；王芃骁\n报告人： 张琳琳 复旦大学\n")
        a, b = collect.cfam_program(split, "cfam", 2026, "u", "2026-10-24")
        self.assertEqual(a["discussants"], [{"name": "阿卜杜凯尤木赛麦提", "org": "湖南大学金融与统计学院"}])
        self.assertEqual(b["title"], "延迟退休的储蓄效应：基于养老模式的视角")

    def test_xueshuo_streams(self):
        # 2020/2021: no presenter; an author who discusses another paper of the session gives the institution.
        y2020 = {"planName": "年会分会场六十一：货币理论与政策7组", "planCode": "p61", "startTime": "2020-10-31 14:00:00",
                 "remark": "<p>议题：货币理论与政策7组</p><p>主持人：骆兴国（浙江大学）</p>"
                           "<p>金融周期、宏观经济波动与“双支柱”政策调控</p><p>郭娜 张骏</p><p>评论人：杨柳（华中师范大学）</p>"
                           "<p>Employee Sentiment and Stock Returns</p><p>Jian Chen Guohao Tang Jiaquan Yao Guofu Zhou</p>"
                           "<p>评论人：张骏（天津财经大学）</p><p>第十七届金融学年会直播专题页 https://x</p>"}
        # 2022: submission numbers, a date line, a discussant glued to the next title, a hidden BOM, English labels.
        y2022 = {"planName": "分会场 50：企业可持续发展", "planCode": "p50", "startTime": "2022-10-30 09:00:00",
                 "remark": "<p>主持人：王春峰 天津大学</p><p>10 月 30 日 </p><p>09:00-11:40</p>"
                           "<p>18 中国上市公司科技创新指标构建</p><p>俞红海 雷欣南</p><p>宣讲人：雷欣南 南京大学</p>"
                           "<p>点评人：胡金帅 厦门大学246“乘风而起”还是“化茧成蝶”</p><p>彭红枫 祝小全</p><p>宣讲人：祝小全 对外经济贸易大学</p>"
                           "<p>点评人：何枫 天津财经大学</p><p>1093 Biased News and Irrational Investors</p>"
                           "<p>Jiatao Liu宣讲人：Jiatao Liu, Xi&#39;an Jiaotong-Liverpool University </p>"
                           "<p><span>\ufeff</span>Discussant: Shen Zhao, The Chinese University of Hong Kong, Shenzhen</p>"}
        keynote = {"planName": "主会场：开幕式", "planCode": "k", "startTime": "2022-10-29 08:30:00", "remark": "<p>主持人：某某</p>"}
        a, b = collect.xueshuo_program([y2020], "cfam", 2020)
        self.assertEqual((a["id"], a["session"], a["date"], a["time"]), ("cfam:2020:61-1", "货币理论与政策7组", "2020-10-31", "14:00"))
        self.assertEqual(a["authors"], [{"name": "郭娜", "org": ""}, {"name": "张骏", "org": "天津财经大学"}])
        self.assertEqual(a["chair"], [{"name": "骆兴国", "org": "浙江大学"}])
        self.assertEqual([x["name"] for x in b["authors"]], ["Jian Chen", "Guohao Tang", "Jiaquan Yao", "Guofu Zhou"])
        self.assertEqual(b["url"], "https://www.51xueshuo.com/#/viewLive?planCode=p61")
        c, d, e = collect.xueshuo_program([keynote, y2022], "cfam", 2022)
        self.assertEqual((c["title"], c["time"], c["presenter"]), ("中国上市公司科技创新指标构建", "09:00–11:40", {"name": "雷欣南", "org": "南京大学"}))
        self.assertEqual((c["discussants"], d["title"]), ([{"name": "胡金帅", "org": "厦门大学"}], "“乘风而起”还是“化茧成蝶”"))
        self.assertEqual((e["title"], [x["name"] for x in e["authors"]]), ("Biased News and Irrational Investors", ["Jiatao Liu"]))
        self.assertEqual(e["presenter"], {"name": "Jiatao Liu", "org": "Xi'an Jiaotong-Liverpool University"})
        self.assertEqual(e["discussants"], [{"name": "Shen Zhao", "org": "The Chinese University of Hong Kong, Shenzhen"}])
        self.assertEqual(collect._cn_number("六十五"), 65)
        self.assertEqual(collect._xs_person("Hui Ding 中央财经大学"), {"name": "Hui Ding", "org": "中央财经大学"})


class Schools(unittest.TestCase):
    def test_chinese_names(self):
        self.assertEqual(school("南开大学金融学院"), ("Nankai University", True))
        self.assertEqual(school("清华大学五道口金融学院"), ("Tsinghua University", True))
        self.assertEqual(school("香港中文大学(深圳)"), ("CUHK-Shenzhen", True))
        self.assertEqual(school("湖北经济学院"), ("湖北经济学院", True))
        self.assertEqual(school("宾夕法尼亚大学"), ("宾夕法尼亚大学", False))
        self.assertEqual(school("City University of Hong Kong"), ("City University of Hong Kong", True))
        self.assertEqual(school("New York University Shanghai"), ("NYU Shanghai", True))
        self.assertEqual(display_zh("Tsinghua University"), "清华大学")
        self.assertEqual(display_zh("Yale University"), "")

    def test_names(self):
        self.assertEqual(school("University of Chicago Booth School of Business"), ("University of Chicago", False))
        self.assertEqual(school("Princeton University and NBER"), ("Princeton University", False))
        self.assertEqual(school("University of British Columbia"), ("University of British Columbia", False))
        self.assertEqual(school("Tsinghua University PBC School of Finance"), ("Tsinghua University", True))
        self.assertEqual(school("CUHK Business School"), ("Chinese University of Hong Kong", True))
        self.assertEqual(school("Southern University of Finance, Chengdu"), ("Southern University of Finance", True))
        self.assertEqual(school(""), ("", False))
        # Universities named after their province or city are in China; the US Northwestern is not.
        self.assertEqual(school("Sichuan University"), ("Sichuan University", True))
        self.assertEqual(school("ShanghaiTech University"), ("ShanghaiTech University", True))
        self.assertEqual(display_zh("Tongji University"), "同济大学")
        self.assertEqual(school("Northwestern University"), ("Northwestern University", False))
        # "and" inside one name is kept; "and" between two places still splits (12-28: 2015 program book).
        self.assertEqual(school("Jiangxi University of Finance and Economics"), ("Jiangxi University of Finance and Economics", True))
        self.assertEqual(school("Shandong University of Finance and Economics")[0], "Shandong University of Finance and Economics")
        self.assertEqual(school("Zhejiang University of Finance & Economics")[0], "Zhejiang University of Finance and Economics")
        self.assertEqual(school("Zhongnan University of Economics & Law"), ("Zhongnan University of Economics and Law", True))
        self.assertEqual(school("KU Leuven and DIW Berlin"), ("KU Leuven", False))
        self.assertEqual(school("Securities and Exchange Commission"), ("Securities and Exchange Commission", False))
        self.assertEqual(school("Lanzhou University"), ("Lanzhou University", True))
        self.assertEqual(school("电子科技大学经济与管理学院"), ("University of Electronic Science and Technology of China", True))
        self.assertEqual(display_zh("University of Electronic Science and Technology of China"), "电子科技大学")


class Describe(unittest.TestCase):
    ITEM = {"title": "Machine Learning Fund Flows", "abstract": "Flows rise 3%."}
    IDS = {"asset-pricing", "portfolio-risk", "general"}

    def test_valid_and_invalid(self):
        ok = describe.validate({"title_zh": "机器学习与基金流量", "zh": "流量上升 3%。", "en": "Flows rise 3%.",
                                "domains": ["portfolio-risk", "nope"], "methods": ["ml", "empirical", "magic"], "ai": True}, self.ITEM, self.IDS)
        self.assertEqual((ok["domains"], ok["methods"], ok["ai"]), (["portfolio-risk"], ["ml", "empirical"], True))
        with self.assertRaises(describe.DescribeError):
            describe.validate({"title_zh": "x", "zh": "y", "en": "z", "domains": [], "methods": ["ml"], "ai": True}, self.ITEM, self.IDS)
        with self.assertRaises(describe.DescribeError):
            describe.validate({"title_zh": "x", "zh": "增长 9%", "en": "z", "domains": ["general"], "methods": ["ml"], "ai": False}, self.ITEM, self.IDS)


    def test_a_chinese_title_needs_its_english(self):
        item = {"title": "一个表里没有的题目：来自 3 个城市的证据", "session": "从未见过的场次2组"}
        raw = {"title_zh": "一个表里没有的题目：来自 3 个城市的证据", "zh": "研究 3 个城市。", "en": "Studies 3 cities.",
               "title_en": "A Title Not in the Table: Evidence from 3 Cities.", "session_en": "New Session 2",
               "domains": ["general"], "methods": ["empirical"], "ai": False}
        ok = describe.validate(raw, item, self.IDS)
        self.assertEqual((ok["title_en"], ok["session_en"]), ("A Title Not in the Table: Evidence from 3 Cities", "New Session 2"))
        for wrong in ({"title_en": ""}, {"title_en": "证据"}, {"title_en": "Evidence from 4 Cities"}, {"session_en": ""}):
            with self.assertRaises(describe.DescribeError):
                describe.validate({**raw, **wrong}, item, self.IDS)
        # A numeral written out in the Chinese may be a figure in English; an English title asks for nothing.
        self.assertEqual(describe.english({"title_en": "Firms since the 18th Congress"}, {"title": "十八大以来的企业"}), {"title_en": "Firms since the 18th Congress"})
        self.assertNotIn("title_en", describe.validate({**raw, "zh": "流量。", "en": "Flows.", "title_zh": "流量"}, self.ITEM, self.IDS))


class ApiFailures(unittest.TestCase):
    def test_api_errors_do_not_use_up_tries(self):
        items = [{"id": "a", "tries": 2, "error": "FatalLLMError: API error 400: Arrearage"},
                 {"id": "b", "tries": 3, "error": "a line is too long"},
                 {"id": "c", "keep": True}]
        self.assertEqual(describe.forgive_api_failures(items), 1)
        self.assertNotIn("tries", items[0])
        self.assertEqual(items[1]["tries"], 3)


class AgentBatches(unittest.TestCase):
    def test_export_and_import(self):
        import tempfile
        from pathlib import Path
        areas = [{"id": "asset-pricing", "zh": "资产定价", "en": "Asset pricing"}]
        store = {"items": [{"id": "x:1", "src": "x", "year": 2026, "title": "Machine Learning in 2 Markets", "session": "S", "abstract": ""},
                           {"id": "x:2", "src": "x", "year": 2026, "title": "Banks", "session": "S", "abstract": ""}]}
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            self.assertEqual(describe.export_batches(store["items"], {"x": "X"}, areas, d, size=1), 2)
            batch = json.loads((d / "batch_001.json").read_text(encoding="utf-8"))
            self.assertEqual(batch["papers"][0]["id"], "x:1")
            self.assertIn("asset-pricing = Asset pricing", batch["answer_with"])
            good = {"id": "x:1", "title_zh": "两个市场中的机器学习", "zh": "研究两个市场里的机器学习。", "en": "Machine learning in 2 markets.",
                    "domains": ["asset-pricing"], "methods": ["ml"], "ai": True}
            bad = dict(good, id="x:2", zh="研究 7 家银行。")  # a number the title does not have
            (d / "answer_001.json").write_text(json.dumps({"answers": [good, bad, dict(good, id="nope")]}), encoding="utf-8")
            got = describe.import_answers(store, d, areas, "agent:haiku")
        self.assertEqual(got, {"kept": 1, "rejected": 1, "unknown": 1})
        self.assertEqual((store["items"][0]["keep"], store["items"][0]["by"], store["items"][0]["ai"]), (True, "agent:haiku", True))
        self.assertNotIn("keep", store["items"][1])


class CfamBook2015(unittest.TestCase):
    def test_two_columns(self):
        left = """ 分会场一
 公司金融
   10-31
 14:00-15:40
中天世纪大酒店
   博文厅

 分会场三十一
金融市场与金融机构 3
     11-1
  10:30-12:10
"""
        right = """主持人（Session Chairs）
1. 梁琪, 南开大学               2. Jieying Hong, ESSEC Business School
Venture Capital’s Political Connection and Resource Allocation Efficiency: Study on IPO Market of
GEM
 Presented by: Liyi Chen, Shanghai University of Finance and Economics
 Discussant: 王亚男, 复旦大学
                                  3
媒体监督能提高执法效率 吗？ —— 来自中国上市公司违规处罚的
经验证据
 Presented by: Feng He Tianjin University; Université Paris1 - Panthéon-Sorbonne
 Discussant: Shuo Kan, Renmin University of China
主持人（Session Chairs）
1. 万解秋, 苏州大学
卖空机制与盈余管理
 Presented by: Qi Gu, Shanghai University of Finance and Economics
 Discussant: Mingmao Deng, Shanghai University of Finance and Economics
"""
        got = collect.cfam_book_2015(left, right, "cfam", 2015, "u")
        self.assertEqual([(x["id"], x["session"], x["date"], x["time"]) for x in got],
                         [("cfam:2015:1-1", "公司金融", "2015-10-31", "14:00–15:40"), ("cfam:2015:1-2", "公司金融", "2015-10-31", "14:00–15:40"),
                          ("cfam:2015:31-1", "金融市场与金融机构 3", "2015-11-01", "10:30–12:10")])
        self.assertEqual(got[0]["title"], "Venture Capital’s Political Connection and Resource Allocation Efficiency: Study on IPO Market of GEM")
        self.assertEqual(got[1]["title"], "媒体监督能提高执法效率吗？——来自中国上市公司违规处罚的经验证据")
        self.assertEqual(got[0]["chair"], [{"name": "梁琪", "org": "南开大学"}, {"name": "Jieying Hong", "org": "ESSEC Business School"}])
        self.assertEqual(got[1]["presenter"], {"name": "Feng He", "org": "Tianjin University; Université Paris1 - Panthéon-Sorbonne"})
        self.assertEqual(got[0]["discussants"], [{"name": "王亚男", "org": "复旦大学"}])


class Dashboard(unittest.TestCase):
    def test_session_stream_link(self):
        live = "https://www.51xueshuo.com/#/viewLive?planCode=p1"
        book = "https://x.edu.cn/book.pdf"
        mk = lambda i, y, sid, u: {"id": i, "src": "cfam", "year": y, "date": f"{y}-10-30", "session": "s", "session_id": sid,
                                    "title": i, "authors": [], "url": u, "keep": True}
        store = {"items": [mk("a", 2022, "1", live), mk("b", 2022, "1", live), mk("c", 2022, "1", live),
                           *[mk(f"d{k}", 2024, "2", book) for k in range(4)]]}
        got = site_data.build_sessions(store, [{"id": "cfam", "name": "中国金融学年会", "name_en": "CFAM"}])["meetings"]
        s22 = got["cfam-2022"]["sessions"][0]
        self.assertEqual((s22.get("su"), [p.get("u") for p in s22["p"]], got["cfam-2022"]["shared"]), (live, [None] * 3, []))
        self.assertEqual((got["cfam-2024"]["shared"], "su" in got["cfam-2024"]["sessions"][0]), ([book], False))

    def test_sessions_sharing_a_name(self):
        rows = [{"id": "a", "session": "公司金融与治理", "session_id": "15"}, {"id": "b", "session": "公司金融与治理", "session_id": "21"},
                {"id": "c", "session": "公司金融与治理", "session_id": "21"}, {"id": "d", "session": "资产定价", "session_id": "3"},
                {"id": "e", "session": ""}]
        groups = site_data._by_session(rows)
        self.assertEqual(sorted(len(v) for v in groups.values()), [1, 1, 2])
        self.assertEqual(sorted(site_data._session_names(groups).values()),
                         ["公司金融与治理（分会场 15）", "公司金融与治理（分会场 21）", "资产定价"])

    def test_counts(self):
        def paper(pid, year, orgs, ai=False, doms=("asset-pricing",), keep=True, session="S1"):
            return {"id": pid, "src": "afa", "year": year, "date": f"{year}-01-05", "title": pid, "url": "u" + pid, "session": session,
                    "authors": [{"name": "A", "org": o} for o in orgs], **({"keep": True, "ai": ai, "domains": list(doms), "methods": ["empirical"]} if keep else {})}
        store = {"items": [
            paper("1", 2026, ["Harvard Business School", "Tsinghua University"], ai=True),
            paper("2", 2026, ["Harvard University and NBER"], doms=("corporate-finance",)),
            paper("3", 2026, ["Stanford University"], keep=False),
            paper("4", 2025, ["Stanford University"]),
        ]}
        dash = site_data.build_dashboard(store, {"id": "afa", "name": "AFA 年会", "name_en": "AFA"}, [{"id": "asset-pricing", "zh": "资产定价"}])
        b = dash["byYear"]["2026"]
        self.assertEqual((b["papers"], b["described"], b["ai"], b["sessions"]), (3, 2, 1, 1))
        self.assertEqual(b["top"][0], ["Harvard University", "", 2, False])
        self.assertIn(["Tsinghua University", "清华大学", 1, True], b["top"])
        self.assertEqual(b["chinaPapers"], 1)
        self.assertEqual([(g["s"], g["z"], [p["t"] for p in g["p"]]) for g in b["side"]], [("Tsinghua University", "清华大学", ["1"])])
        self.assertEqual(b["domains"], {"asset-pricing": 1, "corporate-finance": 1})
        self.assertEqual([p["t"] for p in b["aiList"]], ["1"])
        self.assertEqual(dash["years"], [2025, 2026])
        # Ten years at a glance: schools with a count per meeting, areas per meeting, authors.
        self.assertEqual(dash["topAll"][0], ["Harvard University", "", 2, False, [0, 2]])
        self.assertIn(["Stanford University", "", 2, False, [1, 1]], dash["topAll"])
        self.assertEqual(dash["sideAll"], [["Tsinghua University", "清华大学", 1, [0, 1]]])
        self.assertEqual(dash["sideKind"], "china")
        self.assertEqual(dash["areas"]["asset-pricing"], [1, 1])
        self.assertEqual(dash["authorsAll"][0][:2], ["A", 5])
        self.assertEqual(b["themes"][0]["k"], "d:asset-pricing")
        # A meeting held in China picks out the schools from outside China instead.
        home = site_data.build_dashboard(store, {"id": "afa", "name": "X", "name_en": "X", "in_china": True}, [])
        self.assertEqual(home["sideKind"], "abroad")
        self.assertEqual([g["s"] for g in home["byYear"]["2026"]["side"]], ["Harvard University", "Stanford University"])
        self.assertEqual(home["byYear"]["2026"]["sidePapers"], 3)
        self.assertNotIn("Tsinghua University", [r[0] for r in home["sideAll"]])

    def test_sessions(self):
        base = {"src": "cicf", "year": 2026, "date": "2026-06-27", "url": "u", "authors": [{"name": "A", "org": "Fudan University"}],
                "discussant_level": "paper", "chair": [{"name": "C", "org": "Yale"}]}
        items = [dict(base, id="1", title="Late", session="S2", session_id="7", time="1:30 PM–3:00 PM", keep=True, zh="中文"),
                 dict(base, id="2", title="Early", session="S1", session_id="12", time="8:00–9:45",
                      presenter={"name": "A", "org": "Fudan University"}, discussants=[{"name": "D", "org": "HKU"}]),
                 dict(base, id="3", title="Gone", session="S1", session_id="12", time="8:00–9:45", keep=False)]
        m = site_data.build_sessions({"items": items}, [{"id": "cicf", "name": "CICF", "name_en": "CICF"}])["meetings"]["cicf-2026"]
        self.assertEqual([(s["id"], s["n"], s["tm"]) for s in m["sessions"]], [("12", "S1", "8:00–9:45"), ("7", "S2", "1:30 PM–3:00 PM")])
        early = m["sessions"][0]
        self.assertEqual((early["ch"], [p["t"] for p in early["p"]]), ([["C", "Yale"]], ["Early"]))
        self.assertEqual((early["p"][0]["pr"], early["p"][0]["ds"]), (["A", "Fudan University"], [["D", "HKU"]]))
        self.assertEqual(m["sessions"][1]["p"][0]["z"], "中文")

    def test_keywords_and_discussants(self):
        items = [
            {"id": "a", "src": "x", "year": 2026, "date": "2026-01-05", "title": "Machine Learning and Climate Risk", "url": "u",
             "session": "S", "session_id": "9", "authors": [], "discussant_level": "session",
             "discussants": [{"name": "D", "org": "Yale University"}]},
            {"id": "b", "src": "x", "year": 2026, "date": "2026-01-05", "title": "大模型与中国股市", "url": "u", "session": "S",
             "session_id": "9", "authors": [], "discussant_level": "session", "discussants": [{"name": "D", "org": "Yale University"}],
             "presenter": {"name": "张三", "org": "南开大学金融学院"}},
        ]
        dash = site_data.build_dashboard({"items": items}, {"id": "x", "name": "X", "name_en": "X"}, [])
        self.assertEqual((dash["keywords"]["ml"], dash["keywords"]["climate"], dash["keywords"]["llm"], dash["keywords"]["china"]), ([1], [1], [1], [1]))
        # The AEA lists a session's discussants once for all its papers: counted once.
        self.assertEqual(dash["discussantsAll"], [["D", 1, "Yale University", ""]])
        # A program with author names only counts the presenter's school.
        self.assertEqual(dash["byYear"]["2026"]["top"], [["Nankai University", "南开大学", 1, True]])

    def test_people_in_english(self):
        def paper(i, names, **more):
            return {"id": i, "src": "x", "year": 2026, "date": "2026-01-05", "title": i, "url": "u" + i, "session": "S", "session_id": "9",
                    "authors": [{"name": n, "org": ""} for n in names], "keep": True, **more}
        items = [paper("a", ["熊熊", "刘扬"], presenter={"name": "熊熊", "org": "天津大学"}, chair=[{"name": "谢明华", "org": "国立政治大学"}]),
                 paper("b", ["Xiong Xiong", "Yang Liu"]), paper("c", ["刘玚", "熊熊", "冯绪", "张维", "李明"], discussants=[{"name": "吴有昌", "org": "俄勒冈大学"}])]
        conf = {"id": "x", "name": "X", "name_en": "X", "home": "h", "in_china": True}
        rows = {it["t"]: it for it in site_data.build_list({"items": items}, [conf])["items"]}
        self.assertEqual((rows["c"]["a"], rows["c"]["ae"]), ("刘玚, 熊熊, 冯绪, 张维 等", ["Yang Liu", "Xiong Xiong", "Xu Feng", "Wei Zhang"]))
        self.assertNotIn("ae", rows["b"])
        en = site_data.build_sessions({"items": items}, [conf])["meetings"]["x-2026"]["en"]
        self.assertEqual((en["谢明华"], en["国立政治大学"], en["天津大学"]), ("Ming-Hua Hsieh", "National Chengchi University", "Tianjin University"))
        dash = site_data.build_dashboard({"items": items}, conf, [])
        # One person printed both ways is one row in English; two people spelled alike stay two.
        self.assertEqual(dash["authorsEn"][0][:2], ["Xiong Xiong", 3])
        self.assertEqual([r[1] for r in dash["authorsEn"] if r[0] == "Yang Liu"], [1, 1, 1])
        self.assertEqual(dash["authorsAll"][0][:2], ["熊熊", 2])


    def test_titles_and_sessions_in_english(self):
        zh, own = "第一印象偏差", "一个表里没有的题目"
        def paper(i, title, session, sid, **more):
            return {"id": i, "src": "x", "year": 2026, "date": "2026-01-05", "title": title, "url": "u" + i, "session": session, "session_id": sid,
                    "authors": [], "keep": True, "ai": True, **more}
        items = [paper("a", zh, "公司金融14组", "9"), paper("b", own, "公司治理", "10", title_en="A Title of Its Own"),
                 paper("c", "Banks", "公司治理", "11"), paper("d", "Loans", "Credit", "12")]
        conf = {"id": "x", "name": "X", "name_en": "X", "home": "h"}
        rows = {it["t"]: it for it in site_data.build_list({"items": items}, [conf])["items"]}
        self.assertEqual((rows[zh]["te"], rows[zh]["see"]), (titles.title_en({"title": zh}), "Corporate Finance 14"))
        self.assertEqual(rows[own]["te"], "A Title of Its Own")
        self.assertFalse({"te", "see"} & set(rows["Loans"]))
        sessions = {s["id"]: s for s in site_data.build_sessions({"items": items}, [conf])["meetings"]["x-2026"]["sessions"]}
        self.assertEqual((sessions["9"]["ne"], sessions["9"]["p"][0]["te"]), ("Corporate Finance 14", rows[zh]["te"]))
        year = site_data.build_dashboard({"items": items}, conf, [])["byYear"]["2026"]
        self.assertEqual({s["n"]: s.get("ne") for s in year["sessionList"]},
                         {"公司金融14组": "Corporate Finance 14", "公司治理（分会场 10）": "Corporate Governance (Session 10)",
                          "公司治理（分会场 11）": "Corporate Governance (Session 11)", "Credit": None})
        self.assertEqual(next(p for p in year["aiList"] if p["t"] == own)["te"], "A Title of Its Own")


    def test_areas_go_by_their_names(self):
        # The taxonomy's `en` is written for the model ("ONLY when …"); the page shows the name.
        areas = {d["id"]: d["en"] for d in site_data.build_dashboards({"items": []}, [], describe.domains())["domains"]}
        self.assertEqual((areas["asset-pricing"], areas["fin-nlp"]), ("Asset Pricing & Factors", "Financial Text & Sentiment"))
        self.assertIn("ONLY when", describe.prompt({"title": "x", "year": 2026}, "X", describe.domains()))


class Titles(unittest.TestCase):
    def test_numbers_spaces_and_what_is_missing(self):
        for name, en in [("公司金融 14 组", "Corporate Finance 14"), ("公司金融", "Corporate Finance"), ("分会场 46   公司金融与治理", "Corporate Finance and Governance"),
                         ("Asset Pricing 2", ""), ("从未见过的场次", "")]:
            self.assertEqual(titles.session_en(name), en)
        known = next(iter(titles._tables()["titles"]))
        self.assertTrue(titles.title_en({"title": " — ".join([known[:3], known[3:]])}))
        self.assertEqual(titles.missing([{"title": "没有英文的题目", "session": "从未见过的场次"}, {"title": "Banks", "session": "S"}]),
                         {"titles": ["没有英文的题目"], "sessions": ["从未见过的场次"]})

    def test_the_table_is_clean(self):
        raw = json.loads(titles.FILE.read_text(encoding="utf-8"))
        for part in ("titles", "sessions"):
            for zh, en in raw[part].items():
                self.assertTrue(people.is_chinese(zh), zh)
                self.assertTrue(en and not people.is_chinese(en) and en == " ".join(en.split()) and not en.endswith("."), en)


class People(unittest.TestCase):
    def test_names_run_together(self):
        it = {"authors": [{"name": "李怡宗", "org": ""}, {"name": "刘", "org": ""}, {"name": "力", "org": ""}, {"name": "任小龙朱欢", "org": ""},
                          {"name": "张云淼南京大学工程管理学院", "org": ""}, {"name": "颖越 程", "org": "CUFE"}],
              "presenter": {"name": "李守伟/王靖源 东南大学", "org": ""}}
        got = people.tidy(it)
        self.assertEqual([p["name"] for p in got["authors"]], ["李怡宗", "刘力", "任小龙", "朱欢", "张云淼", "程颖越"])
        self.assertEqual([p["org"] for p in got["authors"]][-2:], ["南京大学工程管理学院", "CUFE"])
        self.assertEqual(got["presenter"], {"name": "李守伟、王靖源", "org": "东南大学"})
        self.assertEqual(it["authors"][1]["name"], "刘")

    def test_latin_names_run_together(self):
        it = {"authors": [{"name": "HouKewei", "org": ""}, {"name": "OliverLinton", "org": ""}, {"name": "DuckKi Cho", "org": "KAIST"}],
              "discussants": [{"name": "Yiling Ouyang", "org": "SUIBE"}, {"name": "This program was last updated on 2026-06-03 23:35:29 EDT", "org": ""},
                              {"name": "Jiangyuan", "org": "Li，Shanghai University of Finance and Economics"}]}
        got = people.tidy(it)
        self.assertEqual([p["name"] for p in got["authors"]], ["Kewei Hou", "Oliver Linton", "DuckKi Cho"])
        self.assertEqual(got["discussants"], [{"name": "Yiling Ouyang", "org": "SUIBE"}, {"name": "Jiangyuan Li", "org": "Shanghai University of Finance and Economics"}])
        # A new one is reported; names their owners spell with an inner capital are not.
        names = ["NewName", "WANGXiao Ming", "DuckKi Cho", "Ed deHaan", "John McConnell", "K.C. John Wei"]
        self.assertEqual(people.missing([{"authors": [{"name": n, "org": ""} for n in names]}])["names"], ["NewName", "WANGXiao Ming"])

    def test_names_in_english(self):
        for zh, en in [("许年行", "Nianhang Xu"), ("刘玚", "Yang Liu"), ("Yang Song（宋阳）", "Yang Song"), ("李守伟、王靖源", "Shouwei Li, Jingyuan Wang"),
                       ("董澍奇", "Shuh-Chyi Doong"), ("欧阳红兵", "Hongbing Ouyang"), ("Wei Xiong", "Wei Xiong")]:
            self.assertEqual(people.name_en(zh), en)

    def test_what_to_check_is_listed(self):
        got = people.missing([{"authors": [{"name": "王小明李小红", "org": "某某从未见过的机构"}, {"name": "阿卜杜凯尤木·赛麦提", "org": ""}], "presenter": {"name": "张三 南京大学", "org": ""}}])
        self.assertEqual(got, {"names": ["王小明李小红", "张三 南京大学"], "orgs": ["某某从未见过的机构"]})

    def test_the_table_leaves_no_chinese(self):
        for zh in people._tables()["names"]:
            self.assertFalse(people.is_chinese(people.name_en(zh)))
        for entries in people._tables()["printed"].values():
            for entry in entries:
                name, _, org = (x.strip() for x in entry.partition("|"))
                self.assertTrue(people.name_en(name) and not people.is_chinese(people.name_en(name)))
                self.assertFalse(org and not people.english([], [org]))


if __name__ == "__main__":
    unittest.main()
