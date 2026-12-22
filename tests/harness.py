# A pretend Google (sign-in, Docs, Drive), so the app can be tested without any real account or text.
import functools, json, re, threading, http.server, os, pathlib
ROOT = str(pathlib.Path(__file__).resolve().parent.parent)
URL = 'http://127.0.0.1:8123/'
CORS = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*'}
MIME = {'js': 'text/javascript', 'mjs': 'text/javascript', 'wasm': 'application/wasm', 'json': 'application/json'}

class Quiet(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def log_message(s, *a): pass
class Files(http.server.SimpleHTTPRequestHandler):
    def log_message(s, *a): pass
    def end_headers(s): s.send_header('access-control-allow-origin', '*'); super().end_headers()
def serve_files(folder, port=8124):
    threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Files, directory=folder)).serve_forever, daemon=True).start()
def serve(): threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', 8123), Quiet).serve_forever, daemon=True).start()

def doc(title, chapters, rev='r1'):
    para = lambda t, s='NORMAL_TEXT': {'paragraph': {'paragraphStyle': {'namedStyleType': s}, 'elements': [{'textRun': {'content': t + '\n'}}]}}
    body = []
    for name, paras in chapters: body += [para(name, 'HEADING_1')] + [para(p) for p in paras]
    return {'title': title, 'revisionId': rev, 'tabs': [{'documentTab': {'body': {'content': body}}}]}

class Google:
    def __init__(s, docs, cdn=None, model=None):
        if model: serve_files(model)
        s.docs, s.cdn, s.model, s.app, s.files, s.log, s.life, s.n, s.stub, s.picks, s.mod = docs, cdn, model, {}, {}, [], 3600, 0, None, [], {}
    def route(s, r):
        u, m = r.request.url, r.request.method
        if u.startswith(URL):
            if 'config.js' in u: return r.fulfill(body='window.AUR_CONFIG={clientId:"c",apiKey:"k",projectNumber:"1"}', content_type='text/javascript')
            if 'voice-worker.js' in u and s.stub: return r.fulfill(body=s.stub, content_type='text/javascript')
            return r.continue_()
        if u.startswith('http://127.0.0.1:8124/'): return r.continue_()
        if m == 'OPTIONS': return r.fulfill(status=204, headers=CORS)
        j = lambda o, code=200, h={}: r.fulfill(status=code, json=o, headers={**CORS, **h})
        def disk(path):
            if not os.path.exists(path): s.log.append('missing ' + u); return r.fulfill(status=404, headers=CORS)
            r.fulfill(path=path, headers={**CORS, 'content-type': MIME.get(path.rsplit('.', 1)[-1], 'application/octet-stream')})
        if 'cdn.jsdelivr.net/npm/' in u and s.cdn: return disk(s.cdn + '/' + re.sub(r'(?<=\w)@[\d.a-z-]+', '', u.split('/npm/')[1].split('?')[0]))
        if 'huggingface.co' in u and s.model: s.log.append('model'); return r.fulfill(status=302, headers={**CORS, 'location': 'http://127.0.0.1:8124/' + u.split('/resolve/main/')[1].split('?')[0]})
        if 'accounts.google.com' in u:
            q = dict(re.findall(r'[?&]([^=&]+)=([^&]*)', u)); s.log.append('signin ' + q.get('prompt', ''))
            tail = '&access_token=T&expires_in=%d&scope=%s' % (s.life, q['scope']) + ('&picked_file_ids=' + ','.join(s.picks) if 'trigger_onepick' in q else '')
            return r.fulfill(status=302, headers={'location': URL + '#state=' + q['state'] + tail})
        if 'docs.googleapis' in u:
            return j(s.docs[re.search(r'documents/(\w+)', u)[1]])
        if 'about?' in u: return j({'user': {'emailAddress': 'x@y'}})
        if 'spaces=appData' in u:
            name = re.search(r'name%3D(?:%27|\')([\w.-]+)', u)[1]; return j({'files': [{'id': name}] if name in s.app else []})
        if '/put/' in u:
            f = u.split('/put/')[1]; s.files[f]['data'] = r.request.post_data_buffer; s.log.append('upload ' + f); return j({'id': f})
        if '/upload/' in u and 'resumable' in u:
            meta = json.loads(r.request.post_data); f = re.search(r'/files/([\w.]+)', u)
            if f: f = f[1]; s.files[f].update(meta)
            else: s.n += 1; f = 'f%d' % s.n; s.files[f] = meta
            return j({}, 200, {'Location': 'https://www.googleapis.com/put/' + f})
        if '/upload/' in u: s.app[re.search(r'/files/([\w.]+)', u)[1]] = json.loads(r.request.post_data); return j({})
        f = re.search(r'/drive/v3/files/([\w.]+)', u)
        if f and 'alt=media' in u:
            if f[1] in s.app: return j(s.app[f[1]])
            s.log.append('download ' + f[1]); return r.fulfill(body=s.files[f[1]]['data'], headers={**CORS, 'content-type': 'audio/mpeg'})
        if f and f[1] in s.docs: return j({'id': f[1], 'name': s.docs[f[1]]['title'], 'mimeType': 'application/vnd.google-apps.document', 'modifiedTime': s.docs[f[1]]['revisionId']})
        if f and m == 'PATCH': s.log.append('change ' + f[1] + ' ' + r.request.post_data); s.files[f[1]].update(json.loads(r.request.post_data)); return j({'id': f[1]})
        if f and f[1] in s.files and 'mimeType' in u: return j({'id': f[1], 'name': s.files[f[1]]['name'], 'mimeType': s.files[f[1]].get('mimeType', 'text/plain'), 'modifiedTime': 'x'})
        if f: return j({'id': f[1], 'trashed': s.files[f[1]].get('trashed', False)}) if f[1] in s.files else j({'error': {'message': 'gone'}}, 404)
        if m == 'POST':
            meta = json.loads(r.request.post_data)
            if 'appDataFolder' in meta.get('parents', []): return j({'id': meta['name']})
            s.n += 1; s.files['d%d' % s.n] = meta; return j({'id': 'd%d' % s.n})
        r.abort()
