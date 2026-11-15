#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Read-only internal link/image checker.

Scans every index.html (plus the root 404.html) and checks that internal
href / src / poster / srcset / data-src targets (incl. images/) exist on disk.
A directory target counts as existing when it holds an index.html.
External (http/https/mailto/tel/data/javascript/#) links are skipped, as are
query strings and fragments. Root-absolute paths ("/x") resolve from the repo root.
Never modifies any file.

Usage:  python3 tools/qa/check_links.py [--all-html]
Exit 1 when broken references exist, 0 otherwise.
"""
import os, sys
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SKIP_DIRS = {'node_modules', '.git', '.claude', 'lighthouse-reports', 'tools'}
SKIP_SCHEMES = ('http:', 'https:', 'mailto:', 'tel:', 'data:', 'javascript:', 'sms:', 'blob:', '//')
ATTRS = {'href', 'src', 'poster', 'data-src', 'data-href', 'srcset', 'data-srcset'}


class P(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.refs = []

    def handle_starttag(self, tag, attrs):
        for k, v in attrs:
            if k in ATTRS and v:
                if k in ('srcset', 'data-srcset'):
                    for part in v.split(','):
                        u = part.strip().split(' ')[0]
                        if u:
                            self.refs.append((tag, k, u, self.getpos()[0]))
                else:
                    self.refs.append((tag, k, v.strip(), self.getpos()[0]))


def exists(path):
    if os.path.isfile(path):
        return True
    return os.path.isdir(path) and os.path.isfile(os.path.join(path, 'index.html'))


def resolve(page, ref):
    p = unquote(urlsplit(ref).path)
    if not p:
        return None  # pure ?query / #fragment
    if p.startswith('/'):
        return os.path.join(ROOT, p.lstrip('/'))
    return os.path.normpath(os.path.join(os.path.dirname(page), p))


def pages(all_html):
    for d, dirs, files in os.walk(ROOT):
        dirs[:] = sorted(x for x in dirs if x not in SKIP_DIRS)
        for f in sorted(files):
            if f in ('index.html', '404.html') or (all_html and f.endswith('.html')):
                yield os.path.join(d, f)


def main():
    all_html = '--all-html' in sys.argv
    n_pages = n_refs = 0
    broken = []
    for page in pages(all_html):
        n_pages += 1
        p = P()
        with open(page, encoding='utf-8', errors='replace') as fh:
            p.feed(fh.read())
        for tag, attr, ref, line in p.refs:
            if ref.startswith('#') or ref.lower().startswith(SKIP_SCHEMES) or '{{' in ref or '${' in ref:
                continue
            target = resolve(page, ref)
            if target is None:
                continue
            n_refs += 1
            if not exists(target):
                broken.append((os.path.relpath(page, ROOT), line, tag, attr, ref))
    print(f'Scanned {n_pages} pages, {n_refs} internal references.')
    if not broken:
        print('Broken references: none.')
        return 0
    print(f'Broken references: {len(broken)}')
    for page, line, tag, attr, ref in broken:
        print(f'  {page}:{line}  <{tag} {attr}="{ref}">')
    return 1


if __name__ == '__main__':
    sys.exit(main())
