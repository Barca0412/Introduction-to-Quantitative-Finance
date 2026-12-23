"""Collect the papers behind the atlas's research map, with abstracts and reference lists.

The map (/atlas/, figure 3) places the AI x finance papers the site already tracks, 2020 onwards:

  - venue library: papers at 18 computer-science and finance venues that its rules mark as both
    finance and AI (data/venue_library/*.parquet, kept in a GitHub Release, not in git);
  - the library's list of finance papers at computer-science conferences (会议论文 → 计算机会议,
    data/research/cs-conferences.json): the papers it marks as using AI, the papers it finds
    on the radar apart; and its workshop papers, which get a page on the site but are not
    placed on the map (rows with track = workshop).
    The list is read from the official accepted lists and marked paper by paper, so it holds
    papers the venue library's keyword rules miss;
  - finance annual meetings (AFA, EFA, CICF, CFAM, CFRC) marked as AI (data/conferences/site.json);
  - the paper radar's shown papers (docs/public/arxiv-data/).

For every paper with a DOI, an arXiv id or an OpenAlex id it asks OpenAlex for the abstract, the
works it cites and its citation count. Everything goes to data/atlas/.cache/ (ignored by git):
abstracts are for computing the map only and are never published.

  uv run --no-project -p 3.11 --with pyarrow python scripts/atlas/corpus.py \
      [--venue-library DIR] [--conferences FILE] [--radar-data DIR] [--cs-conferences FILE]

Then scripts/site/atlas_map.mjs turns the cache into data/atlas/map.json (--add for the weekly update).
"""
import argparse
import glob
import html
import re
import xml.etree.ElementTree as ET
import json
import os
import sys
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CACHE = os.path.join(ROOT, 'data', 'atlas', '.cache')
UA = 'FinPaperRadar-atlas/0.1 (+https://quant.hfthnu.com)'
FIELDS = 'id,doi,title,publication_year,abstract_inverted_index,referenced_works,cited_by_count,ids'


def radar_papers(base=None):
    base = base or os.path.join(ROOT, 'docs', 'public', 'arxiv-data')
    manifest = json.load(open(os.path.join(base, 'manifest.json')))
    papers = []
    for group in [manifest['recent']] + manifest['archive']:
        for part in group['papers']:
            papers += json.load(open(os.path.join(base, part['file'])))['papers']
    return papers


def cs_list_rows(path):
    """The computer-conference list's AI papers as venue rows (the same key as a venue-library
    row of the same paper, so its label and summary stay with it). Without the file the run
    stops: carrying on would take these papers, and their pages, off the site."""
    if not os.path.exists(path):
        sys.exit(f'The computer-conference list is not at {path}: copy the live one '
                 '(https://quant.hfthnu.com/library-data/cs-conferences.json) and pass it with --cs-conferences.')
    rows = []
    for x in json.load(open(path)).get('rows') or []:
        # A paper the list finds on the radar has its page there. A main-track paper waits for the
        # list's AI check; a workshop paper (they come from finance workshops) is left to the labels.
        workshop = x.get('track') == 'workshop'
        if x.get('radar') or x.get('ai') == 'no' or (x.get('ai') != 'yes' and not workshop):
            continue
        pid = str(x.get('id') or '')
        doi = pid[4:].lower() if pid.startswith('doi:') else None
        url = x.get('u') or ''
        rows.append({'key': 'v:' + (doi or title_key(x['t'])), 'src': 'venue', 'venue': x['venue'], 'year': int(x['year']),
                     't': x['t'], 'a': authors(x.get('a')), 'doi': doi, 'arxiv': None,
                     'oa': url.rsplit('/', 1)[-1] if 'openalex.org/W' in url else None,
                     'url': url if url and 'openalex.org' not in url else None, **({'track': 'workshop'} if workshop else {})})
    return rows


def collect(venue_dir, conferences, radar_dir=None, cs_list=None):
    import pyarrow.parquet as pq
    rows = []
    for file in sorted(glob.glob(os.path.join(venue_dir, '*.parquet'))):
        for r in pq.read_table(file).to_pylist():
            if str(r.get('fin_flag')) != 'True' or str(r.get('ai_flag')) != 'True':
                continue
            url = r.get('url') or ''
            rows.append({'key': 'v:' + (r.get('doi') or r.get('arxiv_id') or r.get('title_key')).lower(), 'src': 'venue',
                         'venue': r['venue_id'], 'year': int(r['year']), 't': r['title'], 'a': authors(r.get('authors')),
                         'doi': (r.get('doi') or '').lower() or None,
                         'arxiv': r.get('arxiv_id') or None, 'oa': url.rsplit('/', 1)[-1] if 'openalex.org/W' in url else None,
                         'url': url if url and 'openalex.org' not in url else None})
    # After the venue library, so a paper in both keeps the library's row.
    rows += cs_list_rows(cs_list)
    for x in json.load(open(conferences))['items']:
        if not x.get('ai'):
            continue
        # A session holds several papers, so the title is part of the key.
        rows.append({'key': 'm:' + x['s'] + ':' + str(x['si']) + ':' + str(x['y']) + ':' + title_key(x['t']), 'src': 'meeting',
                     'venue': x['s'], 'year': int(str(x['y'])[:4]), 'my': str(x['y']), 't': x['t'], 'tz': x.get('tz'), 'z': x.get('z'),
                     'a': [n.strip() for n in (x.get('a') or '').split(',') if n.strip()], 'se': x.get('se'), 'si': str(x.get('si') or ''),
                     'e': x.get('e'), 'url': x.get('u')})
    for p in radar_papers(radar_dir):
        pid = str(p['id'])
        doi = pid[4:].lower() if pid.startswith('doi:') else None
        arxiv = pid if str(p.get('ar')) == '1' else None
        rows.append({'key': 'r:' + pid, 'src': 'radar', 'venue': (p.get('v') or {}).get('n') or ('arXiv' if arxiv else ''),
                     'year': int(str(p['d'])[:4]), 'date': p['d'], 't': p['t'], 'e': p.get('te'), 'doi': doi, 'arxiv': arxiv, 'radar': pid,
                     # accepted at a top venue on the radar's official lists (v.o = 1: the site's "顶会录用" count)
                     'accepted': (p.get('v') or {}).get('s') == 'accepted' and (p.get('v') or {}).get('o') == 1})
    # The radar also lists venue papers; keep the radar copy, which has a page on the site.
    seen, out = set(), []
    for row in sorted(rows, key=lambda r: r['src'] != 'radar'):
        ids = {k for k in (row.get('doi') and 'doi:' + row['doi'], row.get('arxiv') and 'ax:' + row['arxiv'],
                           'title:' + ''.join(ch for ch in row['t'].lower() if ch.isalnum())) if k}
        if ids & seen:
            continue
        seen |= ids
        out.append(row)
    return out


def title_key(title):
    return re.sub(r'[\W_]+', '', (title or '').lower())


def authors(value):
    if isinstance(value, list):
        return value
    text = str(value or '').strip()
    if text.startswith('['):
        try:
            import ast
            return [str(a) for a in ast.literal_eval(text)]
        except (ValueError, SyntaxError):
            pass
    return [a.strip() for a in text.split(',') if a.strip()]


def extra_abstracts(rows):
    """Abstracts for venue papers OpenAlex has none for: the paper's ACL Anthology page or
    OpenReview for papers linked there, else the arXiv entry with exactly the same title.
    Cached by paper key; never published."""
    path = os.path.join(CACHE, 'extra_abs.json')
    done = json.load(open(path)) if os.path.exists(path) else {}
    ns = {'a': 'http://www.w3.org/2005/Atom'}
    arxiv_failures = 0
    for n, row in enumerate(r for r in rows if r['key'] not in done):
        text = ''
        if 'aclanthology.org/' in (row.get('url') or ''):
            text = anthology_abstract(get_text(row['url']))
            time.sleep(1)
        forum = re.search(r'openreview\.net/(?:forum|pdf)\?id=([\w-]+)', row.get('url') or '')
        if forum:
            for api in ('https://api2.openreview.net', 'https://api.openreview.net'):
                data = get(f'{api}/notes?' + urllib.parse.urlencode({'id': forum.group(1)}), tries=2)
                note = ((data or {}).get('notes') or [None])[0]
                value = ((note or {}).get('content') or {}).get('abstract')
                text = (value.get('value') if isinstance(value, dict) else value) or ''
                if text:
                    break
        if not text and arxiv_failures < 3:
            query = 'ti:"' + re.sub(r'[^\w\s-]', ' ', row['t']).strip() + '"'
            url = 'https://export.arxiv.org/api/query?' + urllib.parse.urlencode({'search_query': query, 'max_results': 5})
            try:
                req = urllib.request.Request(url, headers={'User-Agent': UA})
                with urllib.request.urlopen(req, timeout=90) as resp:
                    feed = ET.fromstring(resp.read())
                arxiv_failures = 0
                for entry in feed.findall('a:entry', ns):
                    if title_key(entry.findtext('a:title', '', ns)) == title_key(row['t']):
                        text = entry.findtext('a:summary', '', ns) or ''
                        break
            except Exception as error:  # noqa: BLE001 - wait, then leave it for the next run
                arxiv_failures += 1
                print(f'  arXiv failed ({arxiv_failures}):', error, file=sys.stderr)
                time.sleep(30 * arxiv_failures)
                continue
            time.sleep(3.5)
        elif not text:
            continue  # arXiv refused three times in a row: try again next run
        done[row['key']] = ' '.join(text.split())
        json.dump(done, open(path, 'w'))
        if n % 20 == 19:
            print(f'  abstracts {n + 1}', flush=True)
    json.dump(done, open(path, 'w'))
    return done


def anthology_abstract(page):
    """The abstract on an ACL Anthology paper page ('' when the page has none)."""
    found = re.search(r'acl-abstract[^>]*>\s*<h5[^>]*>Abstract</h5>(.*?)</div>\s*</div>', page or '', re.S)
    return ' '.join(html.unescape(re.sub(r'<[^>]+>', ' ', found.group(1))).split()) if found else ''


def get_text(url):
    try:
        req = urllib.request.Request(url, headers={'User-Agent': UA})
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.read().decode('utf-8', 'replace')
    except Exception as error:  # noqa: BLE001 - reported; the paper is tried again next run
        print('  failed:', url[:120], error, file=sys.stderr)
        return ''


def get(url, tries=3):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.load(resp)
        except Exception as error:  # noqa: BLE001 - retried, then reported
            if attempt == tries - 1:
                print('  failed:', url[:120], error, file=sys.stderr)
                return None
            time.sleep(2 + 3 * attempt)


def abstract(index):
    if not index:
        return ''
    words = sorted((pos, word) for word, positions in index.items() for pos in positions)
    return ' '.join(word for _, word in words)


def slim(work):
    ids = work.get('ids') or {}
    return {'oa': work['id'].rsplit('/', 1)[-1], 'doi': (work.get('doi') or '').replace('https://doi.org/', '').lower() or None,
            'title': work.get('title'), 'year': work.get('publication_year'), 'ab': abstract(work.get('abstract_inverted_index')),
            'refs': [r.rsplit('/', 1)[-1] for r in work.get('referenced_works') or []], 'cites': work.get('cited_by_count'),
            'arxiv_doi': (ids.get('doi') or '').lower()}


def fetch(keys, done):
    """keys: OpenAlex filter values ('openalex:W1' or 'doi:10.x'); returns {value: work}."""
    found = {}
    todo = [k for k in keys if k not in done]
    for kind in ('openalex', 'doi'):
        batch = [k.split(':', 1)[1] for k in todo if k.startswith(kind + ':')]
        for i in range(0, len(batch), 50):
            part = batch[i:i + 50]
            query = urllib.parse.urlencode({'filter': f'{kind}:' + '|'.join(part), 'per-page': 50, 'select': FIELDS})
            data = get('https://api.openalex.org/works?' + query)
            for work in (data or {}).get('results', []):
                w = slim(work)
                if kind == 'openalex':
                    found['openalex:' + w['oa']] = w
                else:
                    for value in part:
                        if value.lower() in (w['doi'], w['arxiv_doi'].replace('https://doi.org/', '')):
                            found['doi:' + value] = w
            print(f'  {kind} {i + len(part)}/{len(batch)}', flush=True)
            time.sleep(0.15)
    return found


def lookup_keys(row):
    keys = []
    if row.get('oa'):
        keys.append('openalex:' + row['oa'])
    if row.get('doi'):
        keys.append('doi:' + row['doi'])
    if row.get('arxiv'):
        keys.append('doi:10.48550/arxiv.' + row['arxiv'].lower())
    return keys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--venue-library', default=os.path.join(ROOT, 'data', 'venue_library'))
    parser.add_argument('--conferences', default=os.path.join(ROOT, 'data', 'conferences', 'site.json'))
    parser.add_argument('--radar-data', help='the radar\'s site data (manifest.json and papers); default docs/public/arxiv-data. '
                        'For the weekly update, a copy of the live site\'s /arxiv-data/.')
    parser.add_argument('--no-fetch-abstracts', action='store_true', help='skip the OpenReview and arXiv look-ups for missing abstracts')
    parser.add_argument('--extra', help='JSON list of extra lookup keys (the milestones), written by the map script')
    parser.add_argument('--cs-conferences', default=os.path.join(ROOT, 'data', 'research', 'cs-conferences.json'),
                        help='the computer-conference list (scripts/research/release.py), or a copy of the live '
                        'site\'s /library-data/cs-conferences.json')
    args = parser.parse_args()
    os.makedirs(CACHE, exist_ok=True)
    rows = collect(args.venue_library, args.conferences, args.radar_data, args.cs_conferences)
    print('papers:', len(rows), {s: sum(r['src'] == s for r in rows) for s in ('venue', 'meeting', 'radar')})
    works_file = os.path.join(CACHE, 'openalex.json')
    works = json.load(open(works_file)) if os.path.exists(works_file) else {}
    keys = [k for r in rows for k in lookup_keys(r)]
    if args.extra:
        keys += json.load(open(args.extra))
    works.update(fetch(sorted(set(keys)), works))
    # Index the cache by OpenAlex id as well, so the map script can look works up either way.
    for w in list(works.values()):
        works.setdefault('openalex:' + w['oa'], w)
    json.dump(works, open(works_file, 'w'))
    for row in rows:
        row['work'] = next((works[k]['oa'] for k in lookup_keys(row) if k in works), None)
    with open(os.path.join(CACHE, 'corpus.jsonl'), 'w') as out:
        for row in rows:
            out.write(json.dumps(row, ensure_ascii=False) + '\n')
    missing = [r for r in rows if r['src'] == 'venue' and not (r['work'] and works['openalex:' + r['work']].get('ab'))]
    if missing and not args.no_fetch_abstracts:
        found = extra_abstracts(missing)
        print(f'other abstracts (OpenReview, arXiv): {sum(bool(found.get(r["key"])) for r in missing)}/{len(missing)}')
    hit = sum(bool(r['work']) for r in rows)
    with_ab = sum(bool(r['work'] and works['openalex:' + r['work']]['ab']) for r in rows)
    print(f'OpenAlex matched {hit}/{len(rows)}, {with_ab} with an abstract')

if __name__ == '__main__':
    main()
