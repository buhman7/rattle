#!/usr/bin/env python3
"""Point the share-card tags at your real Pages URL.

    python3 tools/set_og_url.py            # derive from `git remote get-url origin`
    python3 tools/set_og_url.py https://me.github.io/rattle/

Rewrites the YOURNAME.github.io/YOURREPO placeholders in index.html.
Crawlers do not run JavaScript, so og:image has to be absolute in the HTML.
"""
import os, re, subprocess, sys
from urllib.parse import urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IDX = os.path.join(ROOT, 'index.html')
PLACEHOLDER = 'https://YOURNAME.github.io/YOURREPO/'


def from_remote():
    """Every shape `git remote` can be in, mapped to its Pages URL:
         git@github.com:me/repo.git        -> https://me.github.io/repo/
         https://github.com/me/repo        -> https://me.github.io/repo/
         git@github.com:me/me.github.io.git-> https://me.github.io/   (user page)"""
    out = subprocess.run(['git', 'remote', 'get-url', 'origin'],
                         cwd=ROOT, capture_output=True, text=True)
    if out.returncode != 0:
        sys.exit('no git remote "origin" found - pass the URL as an argument instead')
    url = re.sub(r'^git@github\.com:', 'https://github.com/', out.stdout.strip())
    p = urlparse(url)
    host = p.hostname or ''
    if host != 'github.com' and not host.endswith('.github.io'):
        sys.exit('%s is not github.com - pass the Pages URL as an argument instead' % url)
    parts = [x for x in p.path.split('/') if x]
    if parts and parts[-1].endswith('.git'):
        parts[-1] = parts[-1][:-4]
    if host.endswith('.github.io'):                 # a user page serves from /
        return 'https://%s/' % host
    if len(parts) < 2:
        sys.exit('cannot read a user/repo out of %r - pass the URL as an argument' % url)
    user, repo = parts[-2], parts[-1]
    if repo.endswith('.github.io'):                 # github.com/me/me.github.io
        return 'https://%s.github.io/' % user
    return 'https://%s.github.io/%s/' % (user, repo)


def main():
    base = (sys.argv[1] if len(sys.argv) > 1 else from_remote()).rstrip('/') + '/'
    html = open(IDX).read()
    if 'YOURNAME.github.io' not in html:
        print('placeholders already gone - index.html is set for real.')
        print('(re-run with the URL as an argument if you changed repos)')
        return
    n = html.count(PLACEHOLDER)
    open(IDX, 'w').write(html.replace(PLACEHOLDER, base))
    print('%s\n  -> %s   (%d tags updated)' % (PLACEHOLDER, base, n))
    print('commit index.html, then check the card at https://www.opengraph.xyz/')


if __name__ == '__main__':
    main()
