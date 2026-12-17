"""Ask the site's URL interface a research question. Standard library only.

    python3 rest_example.py "LLM 挖掘因子有没有做样本外检验？" LLM "alpha mining" out-of-sample

The first argument is the question in your own words, the rest are search
terms. The service keeps the question and terms (see https://quant.hfthnu.com/agent/);
pass LOG=off in the environment to turn that off for a run.
"""
import json
import os
import sys
import urllib.request

BASE = os.environ.get("FINPAPERRADAR_API", "https://quant.hfthnu.com/api/v1")


def call(tool, **args):
    url = f"{BASE}/{tool}" + ("?log=off" if os.environ.get("LOG") == "off" else "")
    request = urllib.request.Request(
        url, data=json.dumps(args).encode(), method="POST",
        headers={"Content-Type": "application/json", "User-Agent": "finpaperradar-example/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        sys.exit(f"{error.code}: {json.load(error).get('error')}")


def main():
    question, keywords = sys.argv[1], sys.argv[2:]
    found = call("discover_papers", question=question, keywords=keywords, limit=5)
    print(f"{found['total']} papers, data as of {found['generated_at']}")
    for paper in found["items"]:
        code = " [code]" if paper["has_code"] else ""
        print(f"- {paper['date']} {paper['title']}{code}\n  {paper['url']}")
    if len(found["items"]) >= 2:
        ids = [paper["id"] for paper in found["items"][:3]]
        compared = call("compare_papers", ids=ids, task_id=found["task_id"])
        for paper in compared["papers"]:
            stated = "read from the paper" if paper["experiment"] else "not read yet"
            print(f"  {paper['id']}: markets {paper['markets'] or 'not stated'}, experiment conditions {stated}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main()
