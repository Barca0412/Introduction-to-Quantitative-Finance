"""Offline crawler for the actual built HTML, including clean URLs and anchors."""
import argparse
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.parse import parse_qs, unquote, urljoin, urlsplit

# The repository: /files/<path> links must name one of its files (library PDFs, scripts/site/library_files.mjs).
REPO_ROOT = Path(__file__).resolve().parents[2]

def _library_files():
    """Every library file: committed ones and those listed in data/library/external.json."""
    import json
    found = {p.relative_to(REPO_ROOT).as_posix() for top in ('资料', '论文') for p in (REPO_ROOT / top).rglob('*') if p.is_file()}
    external = REPO_ROOT / 'data' / 'library' / 'external.json'
    if external.is_file():
        found |= {e['path'] for e in json.loads(external.read_text())['files']}
    return found
LIBRARY_FILES = _library_files()

class Page(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.links = []
        self.ids = set()
        self.feed(text)
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if attrs.get('id'): self.ids.add(attrs['id'])
        if tag == 'a' and attrs.get('name'): self.ids.add(attrs['name'])
        if tag in ('a', 'link') and attrs.get('href'): self.links.append(attrs['href'])
        if tag in ('script', 'img', 'source', 'iframe') and attrs.get('src'): self.links.append(attrs['src'])

def check(root, base):
    pages = {p: Page(p.read_text()) for p in root.rglob('*.html')}
    errors = set()
    checked = 0
    for file, page in pages.items():
        current = 'https://local.invalid' + base + file.relative_to(root).as_posix()
        for link in page.links:
            url = urlsplit(urljoin(current, link))
            if url.netloc != 'local.invalid' or url.scheme not in ('http', 'https'): continue
            path = unquote(url.path)
            if not path.startswith(base):
                errors.add(f'{file.relative_to(root)}: path escapes base: {link}'); continue
            rel = path[len(base):]
            if re.fullmatch(r'(?:[a-z]{2}/)?library/read(?:\.html)?', rel) and url.query:
                # The PDF reader (/library/read?f=<repository path>) must name a file in the repository.
                target_file = parse_qs(url.query).get('f', [''])[0]
                if not target_file or '..' in target_file.split('/') or target_file not in LIBRARY_FILES:
                    errors.add(f'{file.relative_to(root)}: reader link to a missing library file {link}')
            if re.fullmatch(r'(?:[a-z]{2}/)?library/code(?:\.html)?', rel) and url.query:
                # The code page (/library/code?d=<folder>) must name a reproduction-code folder.
                folder = parse_qs(url.query).get('d', [''])[0].rstrip('/') + '/'
                if folder == '/' or '..' in folder.split('/') or not any(p.startswith(folder) for p in LIBRARY_FILES):
                    errors.add(f'{file.relative_to(root)}: code link to a missing folder {link}')
            if rel.startswith('files/'):
                # Library PDFs are synced to /files/ apart from the build (scripts/site/stage_files.mjs).
                if rel[len('files/'):] not in LIBRARY_FILES:
                    errors.add(f'{file.relative_to(root)}: missing library file {link}')
                else:
                    checked += 1
                continue
            path = root / rel
            candidates = [path, Path(str(path) + '.html'), path / 'index.html']
            target = next((p for p in candidates if p.is_file()), None)
            if target is None:
                errors.add(f'{file.relative_to(root)}: missing {link}'); continue
            checked += 1
            fragment = unquote(url.fragment)
            if fragment and target in pages and not fragment.startswith('paper=') and fragment not in pages[target].ids:
                # Redirect stubs preserve anchors for the destination page.
                if 'location.replace(' not in target.read_text(): errors.add(f'{file.relative_to(root)}: missing anchor {link}')
    return checked, sorted(errors)

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('directory')
    parser.add_argument('--base', default='/')
    args = parser.parse_args()
    count, errors = check(Path(args.directory).resolve(), args.base)
    print(f'Checked {count} internal links; {len(errors)} errors')
    for error in errors: print(error)
    raise SystemExit(bool(errors))
