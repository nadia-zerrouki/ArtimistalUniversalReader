# Runs the whole app against a pretend Google, with made-up text and a stand-in voice that hums.
# Needs: pip install playwright; TEST_FILES, a folder with sample files (see README).
import base64, os, re, sys
from playwright.sync_api import sync_playwright
from harness import *
D = os.environ['TEST_FILES'] + '/'
tone = base64.b64encode(open(D + 'tone.mp3', 'rb').read()).decode()
STUB = '''const T=Uint8Array.from(atob("%s"),c=>c.charCodeAt(0));let stop=false,made=0;onmessage=async e=>{const m=e.data;if(m.type==="stop"){stop=true;return}stop=false;postMessage({type:"ready",device:"stub"});
for(let i=0;i<m.segs.length;i++){if(i%%20===0)await new Promise(r=>setTimeout(r,m.slow||5));if(stop){postMessage({type:"stopped"});return}const n=Math.max(12,Math.round(m.segs[i].text.length*0.5));postMessage({type:"seg",n:m.segs[i].n,mp3:T.slice(192*4,192*(4+n)),count:i+1})}postMessage({type:"done"})}''' % tone
DOC = [('Chapter 1A – Start (12)', ['The lamp was lit. “No!” he said. Mr. Pell went home.', 'Rain came. It stayed for 3.5 days.', 'The end of it.'])]
G = Google({'g1': doc('Manuscript - Book 1 - Test', DOC)}); G.stub = STUB; G.picks = ['g1']
bad = []
def check(n, ok, info=''): print('ok  ' if ok else 'FAIL', n, info if not ok or info else ''); ok or bad.append(n)
serve()
with sync_playwright() as p:
    b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
    def device(phone=False):
        c = b.new_context(viewport={'width': 360 if phone else 1200, 'height': 760}, has_touch=phone, is_mobile=phone); c.route('**/*', G.route); g = c.new_page()
        g.on('pageerror', lambda e: check('no page errors', False, str(e))); g.on('console', lambda m: m.type == 'error' and print('   console:', m.text[:200])); return c, g
    wait = lambda g, what, ms=30000: g.wait_for_function(what, timeout=ms)
    cur = lambda g: g.evaluate("(document.querySelector('.s.cur')||{textContent:''}).textContent.trim()")
    c, g = device(); g.goto(URL); g.wait_for_timeout(500); g.screenshot(path='/tmp/s_welcome.png')
    # every format, from the device
    for f, words in [('word.docx', 'It was truly odd ended it.'), ('e.epub', 'More of them.'), ('h.html', 'One soft word.'), ('m.md', 'Some bold and soft text.'), ('p.pdf', 'One soft word.')]:
        n = g.evaluate("bookSel.disabled?0:bookSel.options.length"); g.set_input_files('#fileInput', D + f); wait(g, "bookSel.options.length===%d&&!bookSel.disabled" % (n + 1)); g.wait_for_timeout(300); check('opens ' + f, words in g.inner_text('#reader'), g.inner_text('#reader')[:80])
    check('italics kept', g.evaluate("bookSel.selectedIndex=0,bookSel.dispatchEvent(new Event('change')),new Promise(r=>setTimeout(()=>r(document.querySelector('#reader em').textContent),400))") == 'truly odd')
    # a whole long book
    import time; t = time.time(); g.set_input_files('#fileInput', D + 'Big & Long.txt'); wait(g, "bookTitle.textContent==='Big & Long'"); check('big book opens', g.evaluate("document.querySelectorAll('#reader p').length") == 2600, '%s, %.1fs' % (g.inner_text('#bookMeta'), time.time() - t))
    g.click('#findBtn'); g.fill('#findInput', "\"zebra's\""); wait(g, "/1 of 1/.test(findCount.textContent)"); g.wait_for_timeout(500)
    check('find reaches the match', g.evaluate("(()=>{const r=[...CSS.highlights.get('find-now')][0].getBoundingClientRect();return r.top>60&&r.bottom<innerHeight-40})()")); g.screenshot(path='/tmp/s_find.png')
    g.fill('#findInput', 'lantern'); wait(g, "/of [\\d,]{4,}/.test(findCount.textContent)"); g.press('#findInput', 'Enter'); check('counts every match', True, g.inner_text('#findCount')); g.click('#findClose')
    # place and bookmarks survive a reload, editing and undo
    g.evaluate("document.querySelectorAll('.s')[3000].scrollIntoView()"); g.click('.s >> nth=3000'); g.click('#addBmBtn'); at = cur(g); g.wait_for_timeout(700); g.reload(); wait(g, "document.querySelector('.s.cur')"); g.wait_for_timeout(400); check('place kept', cur(g) == at)
    check('page opens at the place', g.evaluate("(()=>{const r=document.querySelector('.s.cur').getBoundingClientRect();return r.top>0&&r.bottom<innerHeight})()"))
    g.click('#editBtn'); g.evaluate("scrollTo(0,0)"); g.click('#reader p >> nth=2'); g.fill('.pedit textarea', 'A new line. And another.\nThen a third.'); g.click('.pedit [data-a=save]'); check('edit saved', g.inner_text('#reader p >> nth=3') == 'Then a third.'); check('place moves with its sentence', cur(g) == at)
    g.click('#undoBtn'); check('undo', g.evaluate("document.querySelectorAll('#reader p').length") == 2600 and cur(g) == at); g.click('#reader p >> nth=0'); g.fill('.pedit textarea', 'Opening words. Mr. Pell paid 3.5 coins.'); g.click('.pedit [data-a=save]'); g.click('#doneEditBtn'); check('sentences split well', g.evaluate("document.querySelectorAll('#reader p:first-child .s').length") == 2)
    g.click('#showBmBtn'); check('bookmark listed once', g.locator('.bm-row').count() == 1 and 'changed' not in g.inner_text('#bmPanel'), g.inner_text('#bmPanel')); g.click('#showBmBtn')
    g.click('#addNoteBtn'); g.fill('.postit textarea', 'Remember this'); g.wait_for_timeout(1700); g.reload(); g.wait_for_selector('.postit'); check('note kept', g.input_value('.postit textarea') == 'Remember this')
    # Google: sign in, pick a document, everything backed up
    g.click('#addBtn'); g.screenshot(path='/tmp/s_menu.png'); g.click('#addDriveBtn'); wait(g, "window.bookTitle&&bookTitle.textContent==='Book 1 - Test'"); wait(g, "/Up to date/.test(document.getElementById('status').textContent)"); txt = g.inner_text('#reader'); check('Google Doc read', 'Chapter 1 – Start' in txt and '(12)' not in txt, txt[:90])
    names = sorted(f['name'] for f in G.files.values()); check('folders and names', 'Artimistal Universal Reader' in names and 'Library' in names and 'Big and Long - Text.txt' in names and 'Book 1 - Test' in names, names)
    # the document changes in Google Docs
    DOC[0][1][1] = 'Snow came. It stayed for 3.5 days.'; G.docs['g1'] = doc('Manuscript - Book 1 - Test', DOC, 'r2'); g.click('#syncNow'); wait(g, "/Snow came/.test(reader.textContent)"); check('changed Google Doc fetched', True)
    g.click('#editBtn'); g.click('#reader p >> nth=3'); g.fill('.pedit textarea', 'My own ending.'); g.click('.pedit [data-a=save]'); g.click('#doneEditBtn'); DOC[0][1][0] = 'The lamp was out.'; G.docs['g1'] = doc('Manuscript - Book 1 - Test', DOC, 'r3'); g.click('#logoBtn'); g.click('#syncBtn'); g.wait_for_selector('#ask .ghost'); g.screenshot(path='/tmp/s_ask.png'); g.click('#ask .ghost'); g.wait_for_timeout(300); check('own edits kept when asked', 'My own ending' in g.inner_text('#reader') and 'lit' in g.inner_text('#reader'))
    # audio for the long book, in parts
    g.select_option('#bookSel', label='Big & Long'); wait(g, "bookTitle.textContent==='Big & Long'"); g.wait_for_timeout(300); g.evaluate('audioBtn.click()'); print('    ', g.inner_text('#audioSum')); g.screenshot(path='/tmp/s_audio.png'); g.click('#audioAll'); wait(g, "/parts are made/.test(audioSum.textContent)", 60000); g.click('#audioStop'); wait(g, "/Stopped/.test(audioProgText.textContent)")
    print('    ', g.inner_text('#audioSum'), '|', g.inner_text('#audioProgText')); aud = lambda: {k: f for k, f in G.files.items() if 'Audio - Part' in f['name'] and 'Big' in f['name'] and not f.get('trashed')}
    g.click('#audioAll'); wait(g, "/^Done/.test(audioProgText.textContent)", 200000); n = len(aud()); first = {k: f['data'] for k, f in aud().items()}; check('all parts made', 'up to date' in g.inner_text('#audioSum'), '%d parts, %.0f MB, %s' % (n, sum(map(len, first.values())) / 1e6, sorted(f['name'] for f in aud().values())[:2]))
    # playing: highlight in order, and straight on from one part to the next
    def follow(g, sec): return g.evaluate("""async sec=>{const seen=[];const end=Date.now()+sec*1000;while(Date.now()<end){const c=document.querySelector('.s.cur');if(c&&seen.at(-1)!==+c.dataset.i)seen.push(+c.dataset.i);await new Promise(r=>setTimeout(r,30))}return seen}""", sec)
    ends = g.evaluate("BookAudio.plan(BookAudio.VOICES[0],Store.sentences([...document.querySelectorAll('#reader p')].map(p=>p.textContent))).parts.map(p=>p.b)"); e = ends[2]; g.evaluate("i=>document.querySelectorAll('.s')[i].scrollIntoView({block:'center'})", e - 1); g.click('.s >> nth=%d' % (e - 1)); g.wait_for_timeout(800); g.evaluate("rate.value=3;rate.dispatchEvent(new Event('input'));rate.dispatchEvent(new Event('change'))"); g.click('#playBtn'); s = follow(g, 7); check('plays on into the next part', s == list(range(e - 1, e - 1 + len(s))) and len(s) > 4, s); g.click('#playBtn'); a = cur(g); g.wait_for_timeout(500); check('pause holds', cur(g) == a and not g.inner_text('#status')); g.click('#playBtn'); s = follow(g, 2); check('carries on', len(s) > 1, s); g.click('#playBtn')
    # one edit near the start: only that part is replaced, and only the new sentence is spoken
    G.log.clear(); g.evaluate("scrollTo(0,0)"); g.evaluate('audioBtn.click()'); g.click('#editBtn'); g.click('#reader p >> nth=4'); g.keyboard.press('Control+Home'); g.keyboard.type('Extra words here. '); g.click('.pedit [data-a=save]'); g.click('#doneEditBtn'); check('marked out of date', g.inner_text('#audioTag') == 'Audio out of date' and g.evaluate("logoBtn.classList.contains('due')")); g.click('#logoBtn'); g.screenshot(path='/tmp/s_due.png'); g.click('#audioBtn'); check('menu opens book audio', g.is_visible('#audioPanel') and not g.is_visible('#logoMenu')); g.click('#audioClose'); check('panel closes', not g.is_visible('#audioPanel')); g.evaluate('audioBtn.click()'); print('    ', g.inner_text('#audioSum'))
    g.click('#audioAll'); wait(g, "/^Done/.test(audioProgText.textContent)&&!audioAll.hidden===false", 60000); same = sum(first.get(k) == f['data'] for k, f in aud().items()); check('one part replaced, no copies', len(aud()) == n and same == n - 1, '%d of %d untouched; %s' % (same, n, [x for x in G.log if 'upload' in x or 'change' in x]))
    # rename
    g.click('#logoBtn'); g.click('#renameBtn'); g.fill('#titleInput', 'Long: Book'); g.click('#saveBtn'); g.click('#logoBtn'); g.click('#syncBtn'); wait(g, "/Up to date/.test(document.getElementById('status').textContent)"); g.evaluate('audioBtn.click()'); g.evaluate('audioBtn.click()')
    check('folder renamed', any(f['name'] == 'Long Book' for f in G.files.values()) and any(f['name'] == 'Long Book - Text.txt' for f in G.files.values()))
    # a phone: gets the library, the place, the notes and the audio, then works offline
    cp, h = device(True); h.goto(URL); h.wait_for_timeout(400); h.screenshot(path='/tmp/s_phone0.png'); h.click('#welcomeSign'); wait(h, "window.bookTitle&&bookTitle.textContent==='Long: Book'&&document.querySelector('.s.cur')"); h.wait_for_timeout(1500); check('phone opens at the same place', cur(h) == cur(g), cur(h)[:40]); check('phone fits', h.evaluate("document.documentElement.scrollWidth") <= 360); h.evaluate('audioBtn.click()'); h.screenshot(path='/tmp/s_phone.png'); check('phone does not make audio', not h.is_visible('#audioAll'))
    h.click('#audioKeep'); wait(h, "/is on this device/.test(audioProgText.textContent)", 60000); h.evaluate('audioBtn.click()'); h.wait_for_timeout(500); cp.set_offline(True); cp.unroute('**/*'); h.reload(); wait(h, "document.querySelector('.s.cur')"); h.wait_for_timeout(500); h.click('#playBtn'); s = follow(h, 3); check('phone plays offline', len(s) > 1 and not h.inner_text('#status'), s); h.click('#playBtn'); h.screenshot(path='/tmp/s_phone2.png'); cp.set_offline(False); cp.route('**/*', G.route)
    # sign-in runs out while making audio
    g.select_option('#narrator', 'bf_emma'); g.wait_for_timeout(800); wait(g, "!audioAll.hidden", 20000); g.evaluate("sessionStorage.setItem('aur:expires',String(Date.now()+320000))"); g.reload(); wait(g, "document.querySelector('.s.cur')"); g.wait_for_timeout(1500); g.evaluate("document.querySelector('#audioPanel').classList.contains('on')||audioBtn.click()"); G.log.clear(); g.evaluate("const d=Date.now;Date.now=()=>d()+25000"); g.click('#audioAll'); wait(g, "window.audioProgText&&/^Done/.test(audioProgText.textContent)", 200000); check('sign-in renewed by itself', any('signin none' in x for x in G.log)); check('new voice replaces the old files', len(aud()) == 0 and sum('Long Book - Audio' in f['name'] and not f.get('trashed') for f in G.files.values()) == n)
    # deleting
    g.click('#logoBtn'); g.click('#delBtn'); check('delete asks first', 'Delete “Long: Book”?' in g.inner_text('#modalTitle') and g.is_visible('#renameHint') and not g.is_visible('#titleInput')); g.click('#cancelBtn'); check('cancel keeps it', g.evaluate("[...bookSel.options].some(o=>o.text==='Long: Book')")); g.click('#logoBtn'); g.click('#delBtn'); g.click('#deleteBtn'); g.wait_for_timeout(500); g.click('#logoBtn'); g.click('#syncBtn'); wait(g, "/Up to date/.test(document.getElementById('status').textContent)"); check('deleted book goes to the bin', any(f['name'] == 'Long Book' and f.get('trashed') for f in G.files.values()))
    h.click('#logoBtn'); h.click('#syncBtn'); h.wait_for_timeout(3000); wait(h, "window.bookSel&&[...bookSel.options].every(o=>o.text!=='Long: Book')"); check('and leaves the phone', True)
    d = device()[1]; d.goto(URL); d.wait_for_timeout(500); d.click('#logoBtn'); check('menu order', d.evaluate("[...logoMenu.children].filter(e=>e.textContent&&e.offsetHeight).map(e=>e.textContent).join()") == 'Sync,Book audio,Edit title,Delete title,Clear device,Privacy,Terms')
    for name in ('Privacy', 'Terms'):
        with d.context.expect_page() as new: d.click('#logoMenu >> text=' + name)
        q = new.value; q.wait_for_load_state(); check(name + ' opens', name.lower() in q.url and 'Artimistal' in q.inner_text('h1'), q.url); q.close(); d.click('#logoBtn')
print('FAILED: ' + ', '.join(bad) if bad else 'all passed'); sys.exit(bool(bad))
