"""Label the research map's new papers and write the summaries of the site's own paper pages.

The map (/atlas/, figure 3) shows only papers labelled as AI x finance research, each with a
business stage and segment. `node scripts/site/atlas_map.mjs --add` lists the papers that have
no label yet in data/atlas/.cache/unlabelled.jsonl. Then:

  python3 -I scripts/atlas/labels.py export OUT_DIR
      writes OUT_DIR/batch.jsonl (i, title, venue, year, abstract) and OUT_DIR/keys.json;
      a language model labels batch.jsonl by scripts/atlas/label_rules.md into OUT_DIR/out.jsonl
  python3 -I scripts/atlas/labels.py import OUT_DIR
      checks out.jsonl against the vocabularies and adds it to data/atlas/.cache/labels.json

  python3 -I scripts/atlas/labels.py export-summaries OUT_DIR [--size N]
      writes OUT_DIR/batch-K.jsonl for every paper that gets a page of its own (venue and
      meeting papers not on the radar) and has no summary yet in data/papers/notes.json; a
      language model writes OUT_DIR/out-K.jsonl by scripts/atlas/summary_rules.md (meeting
      papers are labelled in the same pass, since their old keys were shared by a session)
  python3 -I scripts/atlas/labels.py import-summaries OUT_DIR
      checks every out-K.jsonl and adds it to data/papers/notes.json (and labels.json)

Abstracts stay in data/atlas/.cache/ and OUT_DIR (keep it outside the repository); the
summaries in data/papers/notes.json are the site's own text and are published.
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CACHE = os.path.join(ROOT, 'data', 'atlas', '.cache')
STAGES = {'research', 'signal', 'portfolio', 'trading', 'risk', 'compliance', 'base'}
SEGMENTS = {'securities', 'banking', 'insurance', 'regulation', 'cross'}
ASSETS = {'equity', 'bond', 'fx', 'commodity', 'derivative', 'crypto'}


NOTES = os.path.join(ROOT, 'data', 'papers', 'notes.json')


def abstract_of(row, works, extra):
    work = works.get('openalex:' + row['work']) if row.get('work') else None
    return (work or {}).get('ab') or extra.get(row['key']) or (row.get('e') if row['src'] == 'meeting' else '') or ''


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


def export_summaries(out_dir, size=80):
    rows = lines(os.path.join(CACHE, 'corpus.jsonl'))
    works = json.load(open(os.path.join(CACHE, 'openalex.json'), encoding='utf-8'))
    extra_file = os.path.join(CACHE, 'extra_abs.json')
    extra = json.load(open(extra_file, encoding='utf-8')) if os.path.exists(extra_file) else {}
    labels = json.load(open(os.path.join(CACHE, 'labels.json'), encoding='utf-8'))
    notes = json.load(open(NOTES, encoding='utf-8')) if os.path.exists(NOTES) else {}
    todo, skipped = [], 0
    for row in rows:
        if row['src'] == 'radar':
            continue
        need = []
        have = notes.get(row['key'], {})
        if row['src'] == 'venue' and not have.get('zh'):
            need += ['tz', 'zh']
        if not have.get('en'):
            need.append('en')
        if row['key'] not in labels:
            need.append('label')
        text = abstract_of(row, works, extra)
        if not text:
            need = [n for n in need if n == 'label']
            skipped += 1
        if need:
            todo.append((row, need, text))
    os.makedirs(out_dir, exist_ok=True)
    batches = [todo[k:k + size] for k in range(0, len(todo), size)]
    for b, part in enumerate(batches):
        with open(os.path.join(out_dir, f'batch-{b}.jsonl'), 'w', encoding='utf-8') as handle:
            for i, (row, need, text) in enumerate(part):
                handle.write(json.dumps({'i': i, 't': row['t'], 'v': row.get('venue') or '', 'y': row['year'], 'x': text[:2000], 'need': need}, ensure_ascii=False) + '\n')
        json.dump([row['key'] for row, _, _ in part], open(os.path.join(out_dir, f'keys-{b}.json'), 'w'))
    print(f'{len(todo)} papers in {len(batches)} batches; {skipped} have no abstract (labels only, no summary)')


def import_summaries(out_dir):
    import datetime
    import glob as globmod
    notes = json.load(open(NOTES, encoding='utf-8')) if os.path.exists(NOTES) else {}
    labels_path = os.path.join(CACHE, 'labels.json')
    labels = json.load(open(labels_path, encoding='utf-8'))
    today = datetime.date.today().isoformat()
    done = 0
    for keys_file in sorted(globmod.glob(os.path.join(out_dir, 'keys-*.json'))):
        b = keys_file.rsplit('-', 1)[1].split('.')[0]
        out = os.path.join(out_dir, f'out-{b}.jsonl')
        if not os.path.exists(out):
            print(f'batch {b}: no output yet')
            continue
        keys = json.load(open(keys_file))
        asked = lines(os.path.join(out_dir, f'batch-{b}.jsonl'))
        found = {item.get('i'): item for item in lines(out)}
        problems = []
        for i, key in enumerate(keys):
            item, need = found.get(i), asked[i]['need']
            if not item:
                problems.append((i, 'missing'))
                continue
            for field in ('tz', 'zh', 'en'):
                if field in need and not str(item.get(field) or '').strip():
                    problems.append((i, f'no {field}'))
            if 'label' in need and check(item):
                problems.append((i, check(item)))
        if problems:
            print(f'batch {b}: not imported, {problems[:6]}')
            continue
        for i, key in enumerate(keys):
            item, need = found[i], asked[i]['need']
            note = notes.setdefault(key, {})
            for field in ('tz', 'zh', 'en'):
                if field in need:
                    note[field] = ' '.join(str(item[field]).split())
            if any(f in need for f in ('tz', 'zh', 'en')):
                note['date'] = today
            if 'label' in need:
                labels[key] = {'fin': item['fin']} if item['fin'] == 0 else {
                    'fin': 1, 'stage': item['stage'], 'segment': item['segment'], 'assets': item.get('assets') or []}
            done += 1
    os.makedirs(os.path.dirname(NOTES), exist_ok=True)
    with open(NOTES, 'w', encoding='utf-8') as handle:
        json.dump(dict(sorted(notes.items())), handle, ensure_ascii=False, indent=0)
        handle.write('\n')
    json.dump(labels, open(labels_path, 'w', encoding='utf-8'), ensure_ascii=False)
    print(f'imported {done} papers; {len(notes)} summaries in data/papers/notes.json')


if __name__ == '__main__':
    commands = {'export': export, 'import': import_, 'export-summaries': export_summaries, 'import-summaries': import_summaries}
    if len(sys.argv) < 3 or sys.argv[1] not in commands:
        sys.exit(__doc__)
    if sys.argv[1] == 'export-summaries' and '--size' in sys.argv:
        export_summaries(sys.argv[2], int(sys.argv[sys.argv.index('--size') + 1]))
    else:
        commands[sys.argv[1]](sys.argv[2])
