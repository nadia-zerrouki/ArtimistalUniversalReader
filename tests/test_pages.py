# The public pages: what a visitor sees before signing in. Pass RELEASE=1 before publishing: it then also fails if the contact address or date is still missing.
import os, re, sys
from playwright.sync_api import sync_playwright
from harness import *
bad = []
def check(n, ok, info=''): print('ok  ' if ok else 'FAIL', n, info if not ok else ''); ok or bad.append(n)
serve(); G = Google({}); ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
pages = ['index.html', 'privacy.html', 'terms.html', 'contact.html']; text = {f: open(os.path.join(ROOT, f), encoding='utf-8').read() for f in pages}
worker = open(os.path.join(ROOT, 'sw.js')).read()
for f in pages + ['pages.css']: check(f + ' is in the offline list', '"' + f + '"' in worker)
for f in pages: check(f + ' can be read by Google', 'noindex' not in text[f]); check(f + ' has a description', '<meta name="description"' in text[f])
check('app has its own ID', re.search(r'"id": "/\w+/"', open(os.path.join(ROOT, 'manifest.webmanifest')).read()))
if os.environ.get('RELEASE'): check('contact address and date are filled in', not any('CONTACT_ADDRESS' in t or 'RELEASE_DATE' in t for t in text.values()))
with sync_playwright() as p:
    b = p.chromium.launch()
    for name, w, h in (('desktop', 1200, 850), ('phone', 360, 760)):
        for scheme in ('light', 'dark'):
            c = b.new_context(viewport={'width': w, 'height': h}, color_scheme=scheme, reduced_motion='reduce'); c.route('**/*', G.route); g = c.new_page(); g.on('pageerror', lambda e: check('no page errors', False, str(e)))
            for f in pages:
                g.goto(URL + ('' if f == 'index.html' else f)); g.wait_for_timeout(600)
                check('%s fits, %s %s' % (f, name, scheme), g.evaluate('document.documentElement.scrollWidth<=innerWidth')); g.screenshot(path='/tmp/p_%s_%s_%s_%s.png' % (os.environ.get('NAME', 'app'), f[:-5], name, scheme), full_page=True)
                if f == 'index.html':
                    body = g.inner_text('main:visible'); check('front page explains the app first', all(x in body for x in ('What it does', 'What it can and cannot see', 'Who makes it')) and g.locator('h1:visible').count() == 1)
                    check('nothing goes to Google by itself', not [x for x in G.log if 'signin' in x], G.log)
                for link in ('privacy', 'terms', 'contact'): check('%s links to %s' % (f, link), g.locator('a[href="%s.html"]:visible' % link).count() >= 1)
            c.close()
    b.close()
print('ALL PASSED' if not bad else 'FAILED: ' + ', '.join(bad)); sys.exit(bool(bad))
