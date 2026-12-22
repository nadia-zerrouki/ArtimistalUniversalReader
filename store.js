// Storage on this device, splitting text into sentences, and merging changes made on different devices.
window.Store = (() => {
  "use strict";
  // The database has its own name because every app on this web address shares one storage area.
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((ok, no) => {
    const r = indexedDB.open("artimistal-universal-reader", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { dbp = null; no(r.error); };
  }));
  const run = (mode, fn) => db().then((d) => new Promise((ok, no) => {
    const t = d.transaction("kv", mode), q = fn(t.objectStore("kv"));
    t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error);
  }));
  const get = (k) => run("readonly", (s) => s.get(k)), set = (k, v) => run("readwrite", (s) => s.put(v, k));
  const del = (k) => run("readwrite", (s) => s.delete(k)), clear = () => run("readwrite", (s) => s.clear());

  function hash(s) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }

  // ---------- sentences ----------
  // Audio is stored sentence by sentence, so this must give the same answer on every device. Changing it makes audio out of date.
  const TITLES = /(?:^|[\s("“‘*])(?:Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr|Rev|Hon|Gen|Col|Capt|Lt|Sgt|Mt|vs|cf|approx|e\.g|i\.e|[A-HJ-Z])\.$/;
  const NUMBERED = /(?:^|[\s("“‘*])(?:No|Nos|Vol|Fig|Ch|Sec|pp?)\.$/i;
  function split(p) {
    const out = [], re = /[.!?…]+["”’')\]*]*\s+/g; let from = 0, m;
    while ((m = re.exec(p))) {
      const end = m.index + m[0].length, head = p.slice(from, end).trimEnd(), next = p.slice(end).replace(/^["“”‘’'(\[*—–-]+/, "");
      if (/^\p{Ll}/u.test(next)) continue;                                       // "No!" he said.
      if (TITLES.test(head) || (NUMBERED.test(head) && /^\d/.test(next)) || /^\d+\.$/.test(head)) continue;  // Mr. Pell, Fig. 3, 1. First
      out.push(p.slice(from, end)); from = end;
    }
    if (p.slice(from).trim()) out.push(p.slice(from));
    const res = [];
    out.forEach((s) => {
      while (s.length > 1800) { let cut = s.lastIndexOf(" ", 1800); if (cut < 200) cut = 1799; res.push(s.slice(0, cut + 1)); s = s.slice(cut + 1); }
      if (s.trim()) res.push(s);
    });
    return res.length ? res : [p];
  }
  const italics = (p) => /[\p{L}\p{N}]/u.test(p) && (p.split("*").length - 1) % 2 === 0;   // otherwise a * is just a *
  const words = (s, it) => (it ? s.replace(/\*/g, "") : s).replace(/\s+/g, " ").trim();
  function sentences(paras) {
    const out = [];
    paras.forEach((p, pi) => { const it = italics(p); split(p).forEach((raw) => out.push({ raw, it, text: words(raw, it), p: pi })); });
    return out;
  }
  // Finds a remembered sentence after the text has changed: same place, then same words, then same beginning.
  function locate(list, i, s, fallback) {
    if (!s) return i < list.length ? i : fallback;
    if (list[i] && list[i].text === s) return i;
    let best = -1; const near = (k) => { if (best < 0 || Math.abs(k - i) < Math.abs(best - i)) best = k; };
    list.forEach((x, k) => { if (x.text === s) near(k); });
    if (best < 0 && s.length > 9) { const h = s.slice(0, 30); list.forEach((x, k) => { if (x.text.startsWith(h)) near(k); }); }
    return best >= 0 ? best : fallback;
  }

  // ---------- what the devices share: the library list, places, bookmarks, notes ----------
  const TOP = [["current", "currentAt"], ["rate", "rateAt"], ["voice", "voiceAt"], ["board", "boardAt"], ["dirs", "dirsAt"]];
  const BOOK = [["title", "titleAt"], ["src", "srcAt"], ["at", "atAt"], ["bm", "bmAt"], ["file", "fileAt"], ["dir", "dirAt"], ["aud", "audAt"], ["gone", "goneAt"]];
  const blank = () => ({ v: 1, books: {} });
  // The most recent change wins, separately for each thing.
  function merge(a, b) {
    const o = JSON.parse(JSON.stringify(a || blank())), n = JSON.parse(JSON.stringify(b || blank()));
    const take = (x, y, pairs) => pairs.forEach(([k, at]) => { if ((y[at] || 0) > (x[at] || 0)) { x[k] = y[k]; x[at] = y[at]; } });
    take(o, n, TOP);
    Object.keys(n.books || {}).forEach((id) => { if (o.books[id]) take(o.books[id], n.books[id], BOOK); else o.books[id] = n.books[id]; });
    return o;
  }
  return { get, set, del, clear, hash, split, sentences, locate, blank, merge };
})();
