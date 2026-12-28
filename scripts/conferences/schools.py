"""Author affiliations as printed in conference programs -> one school name, and whether it is in China.

  "Stanford University and NBER" -> "Stanford University"
  "University of Chicago Booth School of Business" -> "University of Chicago"
  "Kiel Institute and CEPR" -> "Kiel Institute"
  "CUHK Business School" -> "Chinese University of Hong Kong" (China: yes)

Only rules and a short alias list, no outside lookup: names the rules miss stay as printed. Good
enough to count papers by school; the dashboard says the names are tidied by rules.
"""

from __future__ import annotations

import re
from typing import Tuple

# Research networks and secondary affiliations that follow the school: "X and NBER", "X, CEPR".
_NETWORKS = r"NBER|CEPR|ECGI|CESifo|IZA|SAFE|CFS|Federal Reserve Bank of [A-Z][a-z]+|CEBRA|ABFER|Swiss Finance Institute|CREATES"
_TAIL = re.compile(rf"\s*(?:,|&|\band\b|/|;)\s*(?:the\s+)?(?:{_NETWORKS})\b.*$", re.I)

# School of business / department -> the university.
ALIASES = [
    (r"\bWharton\b|University of Pennsylvania", "University of Pennsylvania"),
    (r"Booth School|University of Chicago", "University of Chicago"),
    (r"Sloan School|Massachusetts Institute of Technology|^MIT\b", "MIT"),
    (r"Kellogg School|Northwestern University", "Northwestern University"),
    (r"Stern School|New York University(?! Shanghai)|^NYU\b(?! Shanghai)", "New York University"),
    (r"Haas School|UC Berkeley|University of California[- ,]*Berkeley", "UC Berkeley"),
    (r"Anderson School|UCLA|University of California[- ,]*Los Angeles", "UCLA"),
    (r"University of California[- ,]*San Diego|UCSD|UC San Diego", "UC San Diego"),
    (r"University of California[- ,]*Irvine|UC Irvine", "UC Irvine"),
    (r"University of California[- ,]*Davis|UC Davis", "UC Davis"),
    (r"University of California[- ,]*Santa Barbara|UCSB", "UC Santa Barbara"),
    (r"University of California[- ,]*Riverside", "UC Riverside"),
    (r"Baruch College", "Baruch College"),
    (r"University of Texas at Dallas|UT Dallas", "UT Dallas"),
    (r"University of Maryland", "University of Maryland"),
    (r"National University of Singapore|^NUS\b", "National University of Singapore"),
    (r"Nanyang Technological|^NTU\b", "Nanyang Technological University"),
    (r"Singapore Management University|^SMU\b", "Singapore Management University"),
    (r"University of New South Wales|UNSW", "UNSW Sydney"),
    (r"Columbia (?:University|Business School)|^Columbia$", "Columbia University"),
    (r"Harvard", "Harvard University"),
    (r"Stanford", "Stanford University"),
    (r"\bYale\b", "Yale University"),
    (r"Princeton", "Princeton University"),
    (r"\bFuqua\b|Duke University", "Duke University"),
    (r"Ross School|University of Michigan", "University of Michigan"),
    (r"Tuck School|Dartmouth", "Dartmouth College"),
    (r"Johnson (?:Graduate )?School|Cornell", "Cornell University"),
    (r"\bMcCombs\b|University of Texas at Austin|UT Austin", "UT Austin"),
    (r"Olin Business School|Washington University[- ,]*(?:in )?St\.? ?Louis", "Washington University in St. Louis"),
    (r"\bTepper\b|Carnegie Mellon", "Carnegie Mellon University"),
    (r"\bKenan-Flagler\b|University of North Carolina", "University of North Carolina"),
    (r"\bGoizueta\b|Emory", "Emory University"),
    (r"\bMcDonough\b|Georgetown", "Georgetown University"),
    (r"\bFisher College\b|Ohio State", "Ohio State University"),
    (r"\bGies\b|University of Illinois", "University of Illinois"),
    (r"Foster School|University of Washington", "University of Washington"),
    (r"Marshall School|University of Southern California|^USC\b", "University of Southern California"),
    (r"Simon (?:Business )?School|University of Rochester", "University of Rochester"),
    (r"Carey Business School|Johns Hopkins", "Johns Hopkins University"),
    (r"Sa[iï]d Business School|University of Oxford|^Oxford$", "University of Oxford"),
    (r"Judge Business School|University of Cambridge|^Cambridge$", "University of Cambridge"),
    (r"London Business School|^LBS$", "London Business School"),
    (r"London School of Economics|^LSE$", "LSE"),
    (r"\bINSEAD\b", "INSEAD"),
    (r"HEC Paris", "HEC Paris"),
    (r"\bBocconi\b", "Bocconi University"),
    (r"Federal Reserve Board|Board of Governors of the Federal Reserve", "Federal Reserve Board"),
    # China (mainland, Hong Kong, Macau, Taiwan)
    (r"New York University Shanghai|NYU Shanghai", "NYU Shanghai"),
    (r"Peking University|Guanghua|PHBS|HSBC Business School|^PKU\b", "Peking University"),
    (r"Tsinghua|PBC School of Finance|^PBCSF", "Tsinghua University"),
    (r"Fudan", "Fudan University"),
    (r"Shanghai Jiao Tong|SJTU|Antai|Shanghai Advanced Institute of Finance|^SAIF\b", "Shanghai Jiao Tong University"),
    (r"Renmin University", "Renmin University of China"),
    (r"Zhejiang Univ\w* of Finance (?:and|&) Economics", "Zhejiang University of Finance and Economics"),
    (r"Zhejiang University(?! of)", "Zhejiang University"),
    (r"Shanghai Univ\w*\.? of Finance (?:and|&) Econom|SUFE", "Shanghai University of Finance and Economics"),
    (r"Central University of Finance (?:and|&) Econom|CUFE", "Central University of Finance and Economics"),
    (r"Southwestern University (?:of )?(?:Finance and Economics|Economics and Finance)|SWUFE", "Southwestern University of Finance and Economics"),
    (r"Wuhan University(?! of)", "Wuhan University"),
    (r"Xiamen University", "Xiamen University"),
    (r"Nankai", "Nankai University"),
    (r"Sun Yat-[Ss]en", "Sun Yat-sen University"),
    (r"Nanjing University(?! of)", "Nanjing University"),
    (r"China Europe International Business School|CEIBS", "CEIBS"),
    (r"Cheung Kong Graduate School|CKGSB", "CKGSB"),
    (r"Southern University of Science and Technology|SUSTech", "SUSTech"),
    (r"Hunan University(?! of)", "Hunan University"),
    (r"Chinese University of Hong Kong[, ()]*Shenzhen|CUHK[- ]?\(?Shenzhen", "CUHK-Shenzhen"),
    (r"Chinese University of Hong Kong|\bCUHK\b", "Chinese University of Hong Kong"),
    (r"Hong Kong University of Science and Technology[, ()]*Guangzhou|HKUST[- ]?\(?GZ|HKUST[- ]\(?Guangzhou", "HKUST (Guangzhou)"),
    (r"Hong Kong University of Science|\bHKUST\b", "HKUST"),
    (r"City University of Hong Kong", "City University of Hong Kong"),
    (r"Hong Kong Polytechnic|PolyU", "Hong Kong Polytechnic University"),
    (r"Hong Kong Baptist", "Hong Kong Baptist University"),
    (r"Lingnan University", "Lingnan University"),
    (r"University of Hong Kong|^HKU\b", "University of Hong Kong"),
    (r"University of International Business and Economics|UIBE", "University of International Business and Economics"),
    (r"Zhongnan University of Economics (?:and|&) Law", "Zhongnan University of Economics and Law"),
    (r"Tianjin University of Finance and Economics", "Tianjin University of Finance and Economics"),
    (r"Tianjin University", "Tianjin University"),
    (r"Dongbei University of Finance and Economics", "Dongbei University of Finance and Economics"),
    (r"Shandong University of Finance (?:and|&) Economics", "Shandong University of Finance and Economics"),
    (r"Shandong University(?! of)", "Shandong University"),
    (r"Jinan University(?! of)", "Jinan University"),
    (r"South China University of Technology", "South China University of Technology"),
    (r"Huazhong University of Science and Technology", "Huazhong University of Science and Technology"),
    (r"Capital University of Economics and Business", "Capital University of Economics and Business"),
    (r"Beihang University|Beijing University of Aeronautics", "Beihang University"),
    (r"Beijing Normal University", "Beijing Normal University"),
    (r"Chinese Academy of Sciences|University of Chinese Academy", "Chinese Academy of Sciences"),
    (r"Xi'?an Jiaotong[- ]Liverpool", "Xi'an Jiaotong-Liverpool University"),
    (r"Xi'?an Jiaotong", "Xi'an Jiaotong University"),
    (r"Southeast University", "Southeast University"),
    (r"Shanghai Univ(?:ersity|\.) of International Business (?:and|&) Economics", "Shanghai University of International Business and Economics"),
    (r"Shanghai Stock Exchange", "Shanghai Stock Exchange"),
    (r"Shenzhen Stock Exchange", "Shenzhen Stock Exchange"),
    (r"People'?s Bank of China", "People's Bank of China"),
    (r"ShanghaiTech", "ShanghaiTech University"),
    (r"Tongji University", "Tongji University"),
    (r"J[i]?angxi University of Finance (?:and|&) Economics", "Jiangxi University of Finance and Economics"),
    (r"University of Electronic Science and Technology of China|\bUESTC\b", "University of Electronic Science and Technology of China"),
    (r"East[- ]China University of Science and Technology", "East China University of Science and Technology"),
    (r"Minjiang Univ", "Minjiang University"),
    (r"^University of Science and Technology of China|\bUSTC\b", "University of Science and Technology of China"),
    (r"University of Science and Technology Beijing", "University of Science and Technology Beijing"),
    (r"Macau University of Science and Technology", "Macau University of Science and Technology"),
    (r"Guangdong University of Finance (?:and|&) Economics", "Guangdong University of Finance and Economics"),
    (r"Shanghai Li?n?xin University of Accounting and Finance", "Shanghai Lixin University of Accounting and Finance"),
    (r"Lanzhou University", "Lanzhou University"),
    (r"South[- ]Central University for Nationalities", "South-Central University for Nationalities"),
    (r"Southwest University for Nationalities", "Southwest University for Nationalities"),
    (r"Huaxia Bank", "Huaxia Bank"),
    # Taiwan: counted with China (含港澳台), as Chinese-language pages count it.
    (r"National Taiwan University|^NTU,? Taiwan", "National Taiwan University"),
    (r"National Tsing Hua", "National Tsing Hua University"),
    (r"National Chengchi", "National Chengchi University"),
    (r"National Yang Ming Chiao Tung|National Chiao Tung", "National Yang Ming Chiao Tung University"),
    (r"National Cheng Kung", "National Cheng Kung University"),
    (r"Academia Sinica", "Academia Sinica"),
    (r"Tamkang University", "Tamkang University"),
    (r"National Chung Hsing", "National Chung Hsing University"),
]
_ALIASES = [(re.compile(p, re.I), name) for p, name in ALIASES]
CHINA = {name for _, name in ALIASES[ALIASES.index((r"New York University Shanghai|NYU Shanghai", "NYU Shanghai")):]}
# Chinese names in Chinese programs (CFRC Chinese sessions, 中国金融学年会) -> the same school as above.
ZH = {
    "Peking University": "北京大学", "Tsinghua University": "清华大学", "Fudan University": "复旦大学",
    "Shanghai Jiao Tong University": "上海交通大学", "Renmin University of China": "中国人民大学",
    "Zhejiang University of Finance and Economics": "浙江财经大学", "Shandong University of Finance and Economics": "山东财经大学",
    "Jiangxi University of Finance and Economics": "江西财经大学", "University of Electronic Science and Technology of China": "电子科技大学",
    "East China University of Science and Technology": "华东理工大学", "Minjiang University": "闽江学院", "Lanzhou University": "兰州大学",
    "South-Central University for Nationalities": "中南民族大学", "Southwest University for Nationalities": "西南民族大学",
    "Huaxia Bank": "华夏银行", "University of Science and Technology of China": "中国科学技术大学",
    "University of Science and Technology Beijing": "北京科技大学", "Macau University of Science and Technology": "澳门科技大学",
    "Guangdong University of Finance and Economics": "广东财经大学", "Shanghai Lixin University of Accounting and Finance": "上海立信会计金融学院", "Tamkang University": "淡江大学", "National Chung Hsing University": "中兴大学",
    "Zhejiang University": "浙江大学", "Shanghai University of Finance and Economics": "上海财经大学",
    "Central University of Finance and Economics": "中央财经大学",
    "Southwestern University of Finance and Economics": "西南财经大学", "Wuhan University": "武汉大学",
    "Xiamen University": "厦门大学", "Nankai University": "南开大学", "Sun Yat-sen University": "中山大学",
    "Nanjing University": "南京大学", "CEIBS": "中欧国际工商学院", "CKGSB": "长江商学院",
    "SUSTech": "南方科技大学", "Hunan University": "湖南大学", "CUHK-Shenzhen": "香港中文大学（深圳）",
    "Chinese University of Hong Kong": "香港中文大学", "HKUST (Guangzhou)": "香港科技大学（广州）",
    "HKUST": "香港科技大学", "City University of Hong Kong": "香港城市大学",
    "Hong Kong Polytechnic University": "香港理工大学", "Hong Kong Baptist University": "香港浸会大学",
    "Lingnan University": "岭南大学", "University of Hong Kong": "香港大学",
    "National Taiwan University": "台湾大学", "National Tsing Hua University": "台湾清华大学",
    "National Chengchi University": "台湾政治大学", "National Yang Ming Chiao Tung University": "台湾阳明交通大学",
    "National Cheng Kung University": "台湾成功大学", "Academia Sinica": "台湾中研院",
    "University of International Business and Economics": "对外经济贸易大学",
    "Zhongnan University of Economics and Law": "中南财经政法大学",
    "Tianjin University of Finance and Economics": "天津财经大学", "Tianjin University": "天津大学",
    "Dongbei University of Finance and Economics": "东北财经大学", "Shandong University": "山东大学",
    "Jinan University": "暨南大学", "South China University of Technology": "华南理工大学",
    "Huazhong University of Science and Technology": "华中科技大学",
    "Capital University of Economics and Business": "首都经济贸易大学", "Beihang University": "北京航空航天大学",
    "Beijing Normal University": "北京师范大学", "Chinese Academy of Sciences": "中国科学院",
    "Xi'an Jiaotong-Liverpool University": "西交利物浦大学", "Xi'an Jiaotong University": "西安交通大学",
    "Southeast University": "东南大学", "Shanghai University of International Business and Economics": "上海对外经贸大学",
    "Shanghai Stock Exchange": "上海证券交易所", "Shenzhen Stock Exchange": "深圳证券交易所",
    "People's Bank of China": "中国人民银行", "NYU Shanghai": "上海纽约大学",
    "ShanghaiTech University": "上海科技大学", "Tongji University": "同济大学",
}
_FROM_ZH = {zh: en for en, zh in ZH.items()}
_FROM_ZH.update({"清华大学五道口金融学院": "Tsinghua University", "中国科学院大学": "Chinese Academy of Sciences",
                 "上海高级金融学院": "Shanghai Jiao Tong University", "光华管理学院": "Peking University",
                 "汇丰商学院": "Peking University", "岭南学院": "Sun Yat-sen University"})
# Chinese names of schools outside China (CFRC discussants, 中国金融学年会): not in China.
_ABROAD_ZH = re.compile(r"宾夕法尼亚|布里斯托|新加坡|南洋理工|伦敦|哥伦比亚|斯坦福|哈佛|芝加哥|多伦多|悉尼|墨尔本|莫纳什|加州|"
                        r"密歇根|纽约大学$|牛津|剑桥|美国|英国|澳大利亚|加拿大|日本|韩国|德国|法国|荷兰|瑞士|意大利|西班牙|"
                        r"新西兰|麻省|耶鲁|普林斯顿|杜克|康奈尔|伊利诺伊|华盛顿|德州|得克萨斯|马里兰|印第安纳|佛罗里达|"
                        r"乔治亚|波士顿|埃默里|圣路易斯|罗切斯特|明尼苏达|俄亥俄|威斯康星|爱丁堡|曼彻斯特|华威|帝国理工|"
                        r"阿姆斯特丹|蒂尔堡|鹿特丹|法兰克福|苏黎世|洛桑|欧洲|国际货币基金|世界银行")
_CJK = re.compile(r"[\u4e00-\u9fa5]")


def _school_zh(text: str) -> Tuple[str, bool]:
    """A Chinese name: the university, without its school or lab ("南开大学金融学院" -> 南开大学)."""
    text = re.split(r"[;；、]", text)[0].strip()
    text = text.replace("(", "（").replace(")", "）")
    for key, en in _FROM_ZH.items():
        if key in text and not key.endswith("大学"):
            return en, True
    m = re.match(r"^(.*?大学(?:（[^）]{1,6}）)?)", text) or re.match(r"^(.*?(?:学院|研究院|研究所|银行|交易所|公司))", text)
    name = (m.group(1) if m else text).strip()
    if name in _FROM_ZH:
        return _FROM_ZH[name], True
    return name, not _ABROAD_ZH.search(name)


def display_zh(name: str) -> str:
    """The Chinese name of a school in China, for the Chinese page ("" when there is none)."""
    return ZH.get(name, name if _CJK.search(name) else "")


# Other names that place a school in China (mainland, Hong Kong, Macau, Taiwan).
_CHINA_WORDS = re.compile(r"\b(China|Chinese|Beijing|Shanghai|Shenzhen|Guangzhou|Hangzhou|Wuhan|Chengdu|Xi'?an|Tianjin|"
                          r"Nanjing|Hong Kong|Macau|Macao|Taiwan|Taipei|Hsinchu|Tainan|Taichung|Kaohsiung|"
                          # provinces and cities of other universities (12-28: Sichuan University was counted abroad)
                          r"Sichuan|Guangdong|Guangxi|Hefei|Anhui|Jiangxi|Nanchang|Dalian|Liaoning|Zhejiang|Jiangsu|"
                          r"Shandong|Qingdao|Fujian|Fuzhou|Xiamen|Shantou|Chongqing|Jilin|Harbin|Ningbo|Wenzhou|Suzhou|"
                          r"Soochow|Hunan|Hubei|Henan|Hebei|Shanxi|Shaanxi|Yunnan|Guizhou|Hainan|Lingnan|Jiao ?tong)\b", re.I)


_AND = re.compile(r"\s+and\s+(?!(?:Economics?|Econom|Economy|Technology|Tech|Law|Finance|Business|Management|Mangement|Arts|"
                  r"Development|Research|Learning|Accounting|Administration|Mary|Investments|Exchange|Futures|"
                  r"Financial|Portfolio|Stock)\b)", re.I)


def school(org: str) -> Tuple[str, bool]:
    """(school name, in China). Empty input -> ("", False)."""
    text = re.sub(r"\s+", " ", (org or "").strip(" ,;"))
    if not text:
        return "", False
    text = re.sub(r"^The\s+", "", _TAIL.sub("", text).strip(" ,;"))
    if _CJK.search(text[:4]):
        return _school_zh(text)
    for pattern, name in _ALIASES:
        if pattern.search(text):
            return name, name in CHINA
    name = re.split(r"\s*[,;]\s*", text)[0].strip() or text
    # "KU Leuven and DIW Berlin" is two places; "University of Finance and Economics" is one name.
    name = _AND.split(name, maxsplit=1)[0].strip() or name
    return name, bool(_CHINA_WORDS.search(text))
