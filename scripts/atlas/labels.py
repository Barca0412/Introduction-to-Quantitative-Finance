"""Label the research map's new papers: export them for labelling, then import the labels.

The map (/atlas/, figure 3) shows only papers labelled as AI x finance research, each with a
business stage and segment. `node scripts/site/atlas_map.mjs --add` lists the papers that have
no label yet in data/atlas/.cache/unlabelled.jsonl. Then:

  python3 -I scripts/atlas/labels.py export OUT_DIR
      writes OUT_DIR/batch.jsonl (i, title, venue, year, abstract) and OUT_DIR/keys.json;
      a language model labels batch.jsonl by scripts/atlas/label_rules.md into OUT_DIR/out.jsonl
  python3 -I scripts/atlas/labels.py import OUT_DIR
      checks out.jsonl against the vocabularies and adds it to data/atlas/.cache/labels.json

Abstracts stay in data/atlas/.cache/ and OUT_DIR (keep it outside the repository).
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CACHE = os.path.join(ROOT, 'data', 'atlas', '.cache')
STAGES = {'research', 'signal', 'portfolio', 'trading', 'risk', 'compliance', 'base'}
SEGMENTS = {'securities', 'banking', 'insurance', 'regulation', 'cross'}
ASSETS = {'equity', 'bond', 'fx', 'commodity', 'derivative', 'crypto'}


def lines(path):
    with open(path, encoding='utf-8') as handle:
        return [json.loads(line) for line in handle if line.strip()]


def export(out_dir):
    keys = [row['key'] for row in lines(os.path.join(CACHE, 'unlabelled.jsonl'))]
    rows = {row['key']: row for row in lines(os.path.join(CACHE, 'corpus.jsonl'))}
    works = json.load(open(os.path.join(CACHE, 'openalex.json'), encoding='utf-8'))
    batch = []
    for i, key in enumerate(keys):
        row = rows[key]
        work = works.get('openalex:' + row['work']) if row.get('work') else None
        text = (work or {}).get('ab') or row.get('e') or ''
        batch.append({'i': i, 't': row['t'], 'v': row.get('venue') or '', 'y': row['year'], 'x': text[:1500]})
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, 'batch.jsonl'), 'w', encoding='utf-8') as handle:
        handle.write(''.join(json.dumps(item, ensure_ascii=False) + '\n' for item in batch))
    json.dump(keys, open(os.path.join(out_dir, 'keys.json'), 'w'))
    print(f'{len(batch)} papers to label: {out_dir}/batch.jsonl')


def check(item):
    if item.get('fin') not in (0, 1):
        return 'fin must be 0 or 1'
    if item['fin'] == 0:
        return None
    if item.get('stage') not in STAGES:
        return f"unknown stage {item.get('stage')!r}"
    if item.get('segment') not in SEGMENTS:
        return f"unknown segment {item.get('segment')!r}"
    if not set(item.get('assets') or []) <= ASSETS:
        return f"unknown assets {item.get('assets')!r}"
    return None


def import_(out_dir):
    keys = json.load(open(os.path.join(out_dir, 'keys.json')))
    found = lines(os.path.join(out_dir, 'out.jsonl'))
    if len(found) != len(keys):
        sys.exit(f'out.jsonl has {len(found)} lines for {len(keys)} papers')
    problems = [(item.get('i'), check(item)) for item in found if check(item)]
    if problems or sorted(item.get('i') for item in found) != list(range(len(keys))):
        sys.exit(f'not imported: {problems or "the i numbers do not match"}')
    path = os.path.join(CACHE, 'labels.json')
    labels = json.load(open(path, encoding='utf-8'))
    for item in found:
        labels[keys[item['i']]] = {'fin': item['fin']} if item['fin'] == 0 else {
            'fin': 1, 'stage': item['stage'], 'segment': item['segment'], 'assets': item.get('assets') or []}
    json.dump(labels, open(path, 'w', encoding='utf-8'), ensure_ascii=False)
    print(f"imported {len(found)} labels, {sum(item['fin'] == 1 for item in found)} AI x finance")


if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1] not in ('export', 'import'):
        sys.exit(__doc__)
    (export if sys.argv[1] == 'export' else import_)(sys.argv[2])
