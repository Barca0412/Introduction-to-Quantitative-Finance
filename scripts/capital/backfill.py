"""资本栏目（/capital/）的数据整理工具：汇率表、种子公司名单、子代理批次的导出和导入、来源链接检查。

    python3 scripts/capital/backfill.py fx                       # 更新 data/capital/fx.json（欧洲央行参考汇率）
    python3 scripts/capital/backfill.py seeds DIR                # 合并 DIR/seeds/*.json，去重，写 DIR/seeds/merged.json
    python3 scripts/capital/backfill.py batch DIR --size 20      # 把待查公司切成批次 DIR/batches/batch-NN.json
    python3 scripts/capital/backfill.py import DIR [--only NN]   # 读 DIR/batches/answer-NN.json，校验后并入 data/capital/capital.json
    python3 scripts/capital/backfill.py links [--since DATE]     # 逐个打开交易的来源链接，报告打不开的

做法沿用会议论文和论文雷达回补：导出批次 → Haiku 子代理按 scripts/capital/rules.md 写答案 → 导入时用同一套规则检查。
子代理答案里的 quote（原文原话）和 note（核对备注）只存在 DIR/quotes.json 供核对，不进网站数据；网站上的 note 由核对的人另写。
导入后一定要跑 `node --test scripts/site/test/capital.test.mjs`：网站构建用的是 capital.mjs 里的校验，这里只做导入前的整理。
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import re
import subprocess
import sys
import unicodedata
import urllib.request
from collections import defaultdict
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data" / "capital" / "capital.json"
FX = ROOT / "data" / "capital" / "fx.json"
USER_AGENT = "FinPaperRadar-conferences/0.1 (+https://quant.hfthnu.com)"
ECB = "https://data-api.ecb.europa.eu/service/data/EXR/{freq}.{curs}.EUR.SP00.A?format=csvdata&startPeriod={start}"
ECB_CURRENCIES = ["USD", "CNY", "GBP", "HKD", "SGD", "JPY", "KRW", "INR", "AUD", "CAD", "CHF", "SEK", "ILS", "BRL", "MXN", "IDR", "ZAR", "NOK", "DKK", "PLN", "CZK", "TRY", "PHP", "NZD"]
AED_PER_USD = 3.6725  # 阿联酋央行公布的固定汇率

TASKS = {"research", "investment", "banking", "risk", "payment", "insurance"}
TYPES = {"equity", "acquisition", "ipo", "strategic", "fund", "debt"}
STAGES = {"announced", "signed", "closed"}
LEVELS = {"official", "media"}
REGIONS = set("US CN HK SG GB DE FR NL SE CH IE ES IT IL AE IN JP KR AU CA BR MX NG ID DK BE PL PH CO SA CZ KE KZ CL UZ AR ZA FI MN PR PT EE AT TR NO GH LT TN EG ZM GR UY OM BG MD TW VN MY TH PK PE NZ LU RO HU UA QA BH MA KY MO".split())  # 和 capital.mjs 的 regions 一致


def _get(url: str, timeout: int = 60) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _per_eur(freq: str, start: str) -> dict[str, dict[str, list[float]]]:
    """{期间: {币种: [每欧元多少该币种, ...]}}。月度每期一个值，日度每天一个值。"""
    text = _get(ECB.format(freq=freq, curs="+".join(ECB_CURRENCIES), start=start)).decode("utf-8")
    out: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))
    for row in csv.DictReader(io.StringIO(text)):
        if row["OBS_VALUE"]:
            out[row["TIME_PERIOD"][:7]][row["CURRENCY"]].append(float(row["OBS_VALUE"]))
    return out


def fx(start: str = "2024-01") -> None:
    """月平均汇率换成「一单位该币种值多少美元」。当月还没有月度值时，用当月到目前为止的日度值的平均（notes 里写明）。"""
    monthly = _per_eur("M", start)
    today = date.today()
    current = f"{today.year}-{today.month:02d}"
    partial = None
    if current not in monthly:
        daily = _per_eur("D", current)
        if current in daily:
            monthly[current] = daily[current]
            partial = current
    rates = {}
    for month in sorted(monthly):
        row = {cur: sum(v) / len(v) for cur, v in monthly[month].items()}
        if "USD" not in row:
            continue
        usd = row["USD"]
        out = {"EUR": round(usd, 6)}
        for cur in sorted(row):
            if cur != "USD":
                out[cur] = float(f"{usd / row[cur]:.6g}")
        out["AED"] = round(1 / AED_PER_USD, 6)
        rates[month] = out
    notes = ("欧洲央行参考汇率的月平均（EXR, M.*.EUR.SP00.A），换算成一单位该币种值多少美元；"
             f"AED 按阿联酋央行公布的固定汇率 1 USD = {AED_PER_USD} AED。")
    if partial:
        notes += f"{partial} 还没有月度值，用当月到 {today.isoformat()} 的日度参考汇率平均。"
    FX.write_text(json.dumps({"source": "https://data.ecb.europa.eu/data/datasets/EXR", "notes": notes, "rates": rates},
                             ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"fx: {len(rates)} months, {min(rates)} .. {max(rates)}" + (f" ({partial} from daily rates)" if partial else ""))


# ---- 种子名单 ---------------------------------------------------------------------------------------

def name_key(name: str) -> str:
    """比较用的公司名：去掉重音、大小写、标点和常见公司后缀。"""
    text = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()
    text = re.sub(r"\b(inc|ltd|llc|corp|corporation|co|limited|plc|gmbh|ag|sa|technologies|technology|ai)\b", " ", text)
    return re.sub(r"[^a-z0-9]+", "", text) or (name or "").strip()


def domain(url: str | None) -> str:
    host = urlparse(url or "").netloc.lower()
    return host[4:] if host.startswith("www.") else host


def seeds(workdir: Path) -> None:
    rows = []
    for path in sorted((workdir / "seeds").glob("*.json")):
        if path.name == "merged.json":
            continue
        for row in json.loads(path.read_text(encoding="utf-8")):
            row["file"] = path.stem
            rows.append(row)
    merged: list[dict] = []
    by_key: dict[str, dict] = {}
    for row in rows:
        keys = [k for k in (domain(row.get("site")), name_key(row.get("name_en") or ""), name_key(row.get("name", ""))) if k]
        hit = next((by_key[k] for k in keys if k in by_key), None)
        if hit:
            hit["lists"] = sorted(set(hit["lists"]) | set(row.get("lists") or []))
            hit["files"] = sorted(set(hit["files"]) | {row["file"]})
            if hit.get("scope") == "unsure" and row.get("scope") == "in":
                hit["scope"] = "in"
        else:
            hit = {**row, "lists": sorted(set(row.get("lists") or [])), "files": [row["file"]]}
            hit.pop("file", None)
            merged.append(hit)
        for k in keys:
            by_key.setdefault(k, hit)
    bad = [r for r in merged if r.get("task") not in TASKS]
    (workdir / "seeds" / "merged.json").write_text(json.dumps(merged, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    by_task = defaultdict(int)
    for r in merged:
        by_task[r.get("task")] += 1
    print(f"seeds: {len(rows)} rows -> {len(merged)} companies "
          f"({sum(r.get('scope') == 'in' for r in merged)} in, {sum(r.get('scope') == 'unsure' for r in merged)} unsure); "
          f"by task {dict(by_task)}; {len(bad)} with an unknown task")


def batch(workdir: Path, size: int, include_unsure: bool) -> None:
    merged = json.loads((workdir / "seeds" / "merged.json").read_text(encoding="utf-8"))
    todo = [r for r in merged if r.get("scope") == "in" or (include_unsure and r.get("scope") == "unsure")]
    out = workdir / "batches"
    out.mkdir(parents=True, exist_ok=True)
    existing = sorted(out.glob("batch-*.json"))
    done = {name_key(c["name"]) for p in existing for c in json.loads(p.read_text(encoding="utf-8"))}
    todo = [r for r in todo if name_key(r["name"]) not in done]
    start = len(existing) + 1
    for i in range(0, len(todo), size):
        n = start + i // size
        rows = [{k: r.get(k) for k in ("name", "name_en", "site", "region", "task", "why")} for r in todo[i:i + size]]
        (out / f"batch-{n:02d}.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"batch: {len(todo)} companies in {(len(todo) + size - 1) // size} new batches from batch-{start:02d}")


# ---- 导入 -------------------------------------------------------------------------------------------

def slug(text: str) -> str:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", text)).strip("-")


def _problems(c: dict, d: dict) -> list[str]:
    out = []
    if d.get("type") not in TYPES:
        out.append(f"type {d.get('type')}")
    if d.get("stage") not in STAGES:
        out.append(f"stage {d.get('stage')}")
    if d.get("level") not in LEVELS:
        out.append(f"level {d.get('level')}")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(d.get("date") or "")):
        out.append(f"date {d.get('date')}")
    if not str(d.get("source") or "").startswith("https://"):
        out.append("source not https")
    if not str(d.get("quote") or "").strip():
        out.append("no quote")
    for k in ("amount", "valuation"):
        v = d.get(k)
        if v is not None and not (isinstance(v, int) and v > 0):
            out.append(f"{k} {v!r}")
    if (d.get("amount") or d.get("valuation")) and not d.get("currency"):
        out.append("amount without currency")
    if c.get("task") not in TASKS:
        out.append(f"task {c.get('task')}")
    return out


def import_answers(workdir: Path, only: str | None, since: str, accept: set[str] = frozenset()) -> None:
    data = json.loads(DATA.read_text(encoding="utf-8"))
    companies = {c["id"]: c for c in data["companies"]}
    by_name = {name_key(c["name"][1]): c["id"] for c in data["companies"]}
    by_site = {domain(c.get("site")): c["id"] for c in data["companies"] if c.get("site")}
    deal_ids = {d["id"] for d in data["deals"]}
    seen = {(d["company"], d["source"], d["type"]) for d in data["deals"]}
    quotes_file = workdir / "quotes.json"
    quotes = json.loads(quotes_file.read_text(encoding="utf-8")) if quotes_file.exists() else {}
    report = {"added_companies": 0, "added_deals": 0, "held": [], "skipped": []}
    files = sorted((workdir / "batches").glob(f"answer-{only}.json" if only else "answer-*.json"))
    for path in files:
        for entry in json.loads(path.read_text(encoding="utf-8")):
            c = entry.get("company") or {}
            if c.get("scope") == "out":
                report["skipped"].append(f"{path.stem}: {c.get('name')} judged out of scope")
                continue
            if not entry.get("deals"):
                continue
            if c.get("scope") == "unsure" and name_key(c.get("name_en") or c.get("name", "")) not in accept:
                report["held"].append(f"{path.stem}: {c.get('name')} scope unsure ({c.get('why')}); decide, then import with --accept")
                continue
            if c.get("region") not in REGIONS or not (c.get("summary_zh") and c.get("summary_en")):
                report["held"].append(f"{path.stem}: {c.get('name')} region {c.get('region')!r} / summary missing; fix the answer file and import again")
                continue
            cid = by_site.get(domain(c.get("site"))) or by_name.get(name_key(c.get("name_en") or c.get("name", "")))
            if not cid:
                cid = slug(c.get("id") or c.get("name_en") or c.get("name", ""))
                if not cid or cid in companies:
                    report["skipped"].append(f"{path.stem}: company id {cid!r} unusable")
                    continue
                name_zh = c.get("name_zh") or c.get("name_en") or c.get("name")
                name_en = c.get("name_en") or c.get("name")
                row = {"id": cid, "name": [name_zh, name_en], "region": c.get("region"), "task": c.get("task"),
                       "summary": [c.get("summary_zh", ""), c.get("summary_en", "")]}
                if str(c.get("site") or "").startswith("https://"):
                    row["site"] = c["site"]
                companies[cid] = row
                data["companies"].append(row)
                by_name[name_key(name_en)] = cid
                if row.get("site"):
                    by_site[domain(row["site"])] = cid
                report["added_companies"] += 1
            for d in entry.get("deals") or []:
                bad = _problems(c, d)
                if bad:
                    report["skipped"].append(f"{path.stem}: {cid} {d.get('date')} {d.get('type')}: {', '.join(bad)}")
                    continue
                if d["date"] < since:
                    continue
                key = (cid, d["source"], d["type"])
                if key in seen:
                    continue
                seen.add(key)
                base = f"{cid}-{d['date'][:7]}-{slug(d.get('round') or '') or d['type']}"  # 中文轮次（种子轮、B轮）转不出英文时用交易类型
                did, n = base, 2
                while did in deal_ids:
                    did, n = f"{base}-{n}", n + 1
                deal_ids.add(did)
                row = {"id": did, "company": cid, "type": d["type"], "round": d.get("round") or None, "date": d["date"],
                       "stage": d["stage"], "amount": d.get("amount"), "valuation": d.get("valuation"),
                       "currency": d.get("currency") if (d.get("amount") or d.get("valuation")) else None,
                       "source": d["source"], "level": d["level"], "checked": date.today().isoformat()}
                if d["type"] == "acquisition":
                    row["acquirer"] = d.get("acquirer")
                if d["type"] in ("equity", "strategic", "debt"):
                    row["investors"] = list(dict.fromkeys(d.get("investors") or []))
                    row["lead"] = [x for x in (d.get("lead") or []) if x in row["investors"]]
                # 子代理写的 note 是给核对的人看的（日期取舍、待核对项），只进 quotes.json；网站上的 note 由核对的人另写
                data["deals"].append(row)
                quotes[did] = {"quote": d["quote"], "batch": path.stem, "check_note": d.get("note_zh"), "scope": c.get("scope"), "why": c.get("why")}
                report["added_deals"] += 1
    data["deals"].sort(key=lambda d: (d["date"], d["id"]), reverse=True)
    DATA.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    quotes_file.write_text(json.dumps(quotes, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=1))
    check = subprocess.run(["node", "--input-type=module", "-e",
                            "import fs from 'fs'; import { capital } from './docs/.vitepress/theme/components/capital/capital.mjs';"
                            "try { const r = capital(JSON.parse(fs.readFileSync('data/capital/capital.json', 'utf8')));"
                            " console.log('valid:', r.deals.length, 'deals,', r.companies.size, 'companies') }"
                            " catch (e) { console.log('INVALID:', e.message); process.exitCode = 1 }"],
                           cwd=ROOT, capture_output=True, text=True)
    print((check.stdout or check.stderr).strip())


def links(since: str) -> None:
    data = json.loads(DATA.read_text(encoding="utf-8"))
    browser = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36"
    bad = []
    rows = [d for d in data["deals"] if d["date"] >= since]
    for d in rows:
        code = subprocess.run(["curl", "-sL", "-o", "/dev/null", "-m", "30", "-A", browser, "-w", "%{http_code}", d["source"]],
                              capture_output=True, text=True).stdout.strip()
        if code != "200":
            bad.append((d["id"], code, d["source"]))
    print(f"links: {len(rows) - len(bad)}/{len(rows)} open")
    for row in bad:
        print("  ", *row)


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("fx")
    s = sub.add_parser("seeds")
    s.add_argument("dir", type=Path)
    b = sub.add_parser("batch")
    b.add_argument("dir", type=Path)
    b.add_argument("--size", type=int, default=20)
    b.add_argument("--include-unsure", action="store_true")
    i = sub.add_parser("import")
    i.add_argument("dir", type=Path)
    i.add_argument("--only")
    i.add_argument("--since", default="2024-01-01")
    i.add_argument("--accept", action="append", default=[], help="把这家判为 unsure 的公司当作收录（可写多次）")
    lk = sub.add_parser("links")
    lk.add_argument("--since", default="2024-01-01")
    a = p.parse_args(argv)
    if a.cmd == "fx":
        fx()
    elif a.cmd == "seeds":
        seeds(a.dir)
    elif a.cmd == "batch":
        batch(a.dir, a.size, a.include_unsure)
    elif a.cmd == "import":
        import_answers(a.dir, a.only, a.since, {name_key(n) for n in a.accept})
    else:
        links(a.since)


if __name__ == "__main__":
    sys.exit(main())
