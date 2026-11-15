#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Consistency check: site pages vs sitemap.xml vs search-index.js.

  1. every folder with an index.html (and the root) is listed in sitemap.xml
     (pages with <meta name="robots" content="noindex…"> are exempt);
  2. every <loc> in sitemap.xml exists on disk;
  3. every such page is also in search-index.js (and every search-index URL exists).

Usage: python3 tools/check_consistency.py   (exit 1 on any problem)
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = 'https://art.zrp.co.il/'
SKIP_DIRS = {'node_modules', 'tools', 'newsletter-backend', 'components', 'scripts', 'data', '.git', '.claude'}
NOINDEX = re.compile(r'<meta[^>]+name=["\']robots["\'][^>]*noindex', re.I)


def read(p):
    with open(os.path.join(ROOT, p), encoding='utf-8') as f:
        return f.read()


def pages():
    out, noidx = set(), set()
    for d, dirs, files in os.walk(ROOT):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS and not x.startswith('.')]
        if 'index.html' in files:
            rel = os.path.relpath(d, ROOT)
            url = '' if rel == '.' else rel.replace(os.sep, '/') + '/'
            out.add(url)
            if NOINDEX.search(read(os.path.join(rel, 'index.html'))):
                noidx.add(url)
    return out, noidx


def main():
    errs = []
    on_disk, noindex = pages()
    sm = set()
    for loc in re.findall(r'<loc>\s*([^<\s]+)\s*</loc>', read('sitemap.xml')):
        if not loc.startswith(BASE):
            errs.append('sitemap: URL outside %s: %s' % (BASE, loc)); continue
        sm.add(loc[len(BASE):])
    m = re.search(r'__SEARCH_INDEX__\s*=\s*(\[.*\])\s*;?\s*$', read('search-index.js'), re.S)
    if not m:
        print('search-index.js: cannot parse'); return 1
    si = {e['u'] for e in json.loads(m.group(1))}

    for u in sorted(on_disk - noindex - sm):
        errs.append('page missing from sitemap.xml: /%s' % u)
    for u in sorted(sm - on_disk):
        errs.append('sitemap.xml URL has no page on disk: /%s' % u)
    for u in sorted(on_disk - noindex - si):
        errs.append('page missing from search-index.js: /%s' % u)
    for u in sorted(u for u in si if u and not os.path.isfile(os.path.join(ROOT, u, 'index.html'))):
        errs.append('search-index.js URL has no page on disk: /%s' % u)

    for e in errs:
        print('ERROR', e)
    print('%d pages on disk, %d in sitemap, %d in search index: %s' %
          (len(on_disk), len(sm), len(si), 'FAIL (%d)' % len(errs) if errs else 'OK'))
    return 1 if errs else 0


if __name__ == '__main__':
    sys.exit(main())
