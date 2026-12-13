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
    (r"Stern School|New York University|^NYU\b", "New York University"),
    (r"Haas School|UC Berkeley|University of California[- ,]*Berkeley", "UC Berkeley"),
    (r"Anderson School|UCLA|University of California[- ,]*Los Angeles", "UCLA"),
    (r"University of California[- ,]*San Diego|UCSD|UC San Diego", "UC San Diego"),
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
    # China (mainland, Hong Kong, Macau)
    (r"Peking University|Guanghua|PHBS|HSBC Business School|^PKU\b", "Peking University"),
    (r"Tsinghua|PBC School of Finance|^PBCSF", "Tsinghua University"),
    (r"Fudan", "Fudan University"),
    (r"Shanghai Jiao Tong|SJTU|Antai|Shanghai Advanced Institute of Finance|^SAIF\b", "Shanghai Jiao Tong University"),
    (r"Renmin University", "Renmin University of China"),
    (r"Zhejiang University", "Zhejiang University"),
    (r"Shanghai University of Finance and Economics|SUFE", "Shanghai University of Finance and Economics"),
    (r"Central University of Finance and Economics|CUFE", "Central University of Finance and Economics"),
    (r"Southwestern University of Finance and Economics|SWUFE", "Southwestern University of Finance and Economics"),
    (r"Wuhan University", "Wuhan University"),
    (r"Xiamen University", "Xiamen University"),
    (r"Nankai", "Nankai University"),
    (r"Sun Yat-[Ss]en", "Sun Yat-sen University"),
    (r"Nanjing University", "Nanjing University"),
    (r"China Europe International Business School|CEIBS", "CEIBS"),
    (r"Cheung Kong Graduate School|CKGSB", "CKGSB"),
    (r"Southern University of Science and Technology|SUSTech", "SUSTech"),
    (r"Hunan University", "Hunan University"),
    (r"Chinese University of Hong Kong[, ]*Shenzhen|CUHK[- ]Shenzhen", "CUHK-Shenzhen"),
    (r"Chinese University of Hong Kong|\bCUHK\b", "Chinese University of Hong Kong"),
    (r"Hong Kong University of Science and Technology|\bHKUST\b", "HKUST"),
    (r"University of Hong Kong|^HKU\b", "University of Hong Kong"),
    (r"City University of Hong Kong", "City University of Hong Kong"),
    (r"Hong Kong Polytechnic|PolyU", "Hong Kong Polytechnic University"),
    (r"Hong Kong Baptist", "Hong Kong Baptist University"),
    (r"People'?s Bank of China", "People's Bank of China"),
]
_ALIASES = [(re.compile(p, re.I), name) for p, name in ALIASES]
CHINA = {name for _, name in ALIASES[ALIASES.index((r"Peking University|Guanghua|PHBS|HSBC Business School|^PKU\b", "Peking University")):]}
# Other names that place a school in China (mainland, Hong Kong, Macau).
_CHINA_WORDS = re.compile(r"\b(China|Chinese|Beijing|Shanghai|Shenzhen|Guangzhou|Hangzhou|Wuhan|Chengdu|Xi'?an|Tianjin|"
                          r"Nanjing|Hong Kong|Macau|Macao)\b", re.I)


def school(org: str) -> Tuple[str, bool]:
    """(school name, in China). Empty input -> ("", False)."""
    text = re.sub(r"\s+", " ", (org or "").strip(" ,;"))
    if not text:
        return "", False
    text = _TAIL.sub("", text).strip(" ,;")
    for pattern, name in _ALIASES:
        if pattern.search(text):
            return name, name in CHINA
    name = re.split(r"\s*(?:,|;|\band\b)\s*", text)[0].strip() or text
    return name, bool(_CHINA_WORDS.search(text))
