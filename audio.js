// Book audio. A whole book is hours long, so it is stored as parts of about half an hour that play as one.
// Each part is an ordinary MP3 in Drive with its sentence list inside, so the app always knows which sentence is being read.
window.BookAudio = (() => {
  "use strict";
  const S = window.Store, G = window.Google;
  const FRAME = 0.024, BYTES = 192;          // one MP3 frame at 24 kHz, 64 kbps
  const MIN = 20000, MAX = 36000, ONE_IN = 24;  // letters in a part; how often a paragraph may end one
  const v = (id, name, about, british) => ({ id, name, about, sound: { [id]: 1 }, speech: { [id]: 1 }, speed: 1, british: !!british });
  // Within each group, the voices the makers rate highest come first.
  const VOICES = [
    v("af_heart", "Heart", "American woman"),
    v("af_bella", "Bella", "American woman"),
    v("af_nicole", "Nicole", "American woman"),
    v("af_aoede", "Aoede", "American woman"),
    v("af_kore", "Kore", "American woman"),
    v("af_sarah", "Sarah", "American woman"),
    v("af_nova", "Nova", "American woman"),
    v("af_sky", "Sky", "American woman"),
    v("af_alloy", "Alloy", "American woman"),
    v("af_jessica", "Jessica", "American woman"),
    v("af_river", "River", "American woman"),
    v("bf_emma", "Emma", "British woman", true),
    v("bf_isabella", "Isabella", "British woman", true),
    v("bf_alice", "Alice", "British woman", true),
    v("bf_lily", "Lily", "British woman", true),
    v("am_michael", "Michael", "American man"),
    v("am_fenrir", "Fenrir", "American man"),
    { id: "mix_michael_fenrir", name: "Michael and Fenrir", about: "American man", sound: { am_michael: 0.7, am_fenrir: 0.3 }, speech: { am_fenrir: 1 }, speed: 0.97 },
    v("am_puck", "Puck", "American man"),
    v("am_echo", "Echo", "American man"),
    v("am_eric", "Eric", "American man"),
    v("am_liam", "Liam", "American man"),
    v("am_onyx", "Onyx", "American man"),
    v("am_santa", "Santa", "American man"),
    v("am_adam", "Adam", "American man"),
    v("bm_george", "George", "British man", true),
    v("bm_fable", "Fable", "British man", true),
    v("bm_lewis", "Lewis", "British man", true),
    v("bm_daniel", "Daniel", "British man", true)
  ];
  const voice = (id) => VOICES.find((x) => x.id === id) || VOICES[0];

  // ---------- planning ----------
  // Where a part ends depends on the words around it, not on counting from the start.
  // So an edit in one place leaves the other parts alone, instead of shifting every part after it.
  function plan(vo, list) {
    const key = JSON.stringify([vo.sound, vo.speech, vo.speed, vo.british]);
    const segs = list.map((s, i) => { const last = !list[i + 1] || list[i + 1].p !== s.p; return { text: s.text, last, pause: last ? 0.45 : 0.12, h: S.hash([s.text, last, key].join("|")) }; });
    const parts = []; let a = 0, size = 0, para = "";
    const close = (b) => { parts.push({ k: parts.length + 1, a, b, chars: size, h: S.hash(segs.slice(a, b + 1).map((x) => x.h).join(",")) }); a = b + 1; size = 0; };
    segs.forEach((s, i) => {
      size += s.text.length + 1; para += s.text;
      if (!s.last) return;
      const end = parseInt(S.hash(para), 36) % ONE_IN === 0; para = "";
      if (size >= MAX || (size >= MIN && end)) close(i);
    });
    if (a < segs.length) {
      // A short tail joins the part before it.
      if (parts.length && size < 4000) { const p = parts.pop(); a = p.a; size += p.chars; }
      close(segs.length - 1);
    }
    return { segs, parts, voice: vo };
  }

  // ---------- the file ----------
  const join = (list) => { const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0)); let o = 0; list.forEach((b) => { out.set(b, o); o += b.length; }); return out; };
  function tag(id, s) {
    const b = new Uint8Array(13 + s.length * 2), n = b.length - 10;
    for (let i = 0; i < 4; i++) b[i] = id.charCodeAt(i);
    b[4] = n >>> 24; b[5] = n >>> 16 & 255; b[6] = n >>> 8 & 255; b[7] = n & 255; b[10] = 1; b[11] = 255; b[12] = 254;
    for (let i = 0; i < s.length; i++) { b[13 + i * 2] = s.charCodeAt(i) & 255; b[14 + i * 2] = s.charCodeAt(i) >> 8; }
    return b;
  }
  function pack(title, album, artist, k, segs) {
    const info = JSON.stringify({ v: 1, h: segs.map((s) => s.h), f: segs.map((s) => s.mp3.length / BYTES) });
    const tags = join([tag("TIT2", title), tag("TALB", album), tag("TPE1", artist), tag("TRCK", String(k)), tag("TXXX", "AUR\u0000\ufeff" + info)]), n = tags.length;
    return join([new Uint8Array([73, 68, 51, 3, 0, 0, n >>> 21 & 127, n >>> 14 & 127, n >>> 7 & 127, n & 127]), tags].concat(segs.map((s) => s.mp3)));
  }
  function unpack(buf) {
    const b = new Uint8Array(buf); if (b[0] !== 73 || b[1] !== 68 || b[2] !== 51) throw new Error("This audio file was not made by the app.");
    const end = 10 + (b[6] << 21 | b[7] << 14 | b[8] << 7 | b[9]); let at = 10, info = null;
    while (at + 10 < end) {
      const n = b[at + 4] << 24 | b[at + 5] << 16 | b[at + 6] << 8 | b[at + 7], id = String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]); if (n <= 0) break;
      if (id === "TXXX") { const t = new TextDecoder("utf-16le").decode(b.subarray(at + 13, at + 10 + n)); info = JSON.parse(t.slice(t.indexOf("{"))); }
      at += 10 + n;
    }
    if (!info) throw new Error("This audio file has no sentence list.");
    let t = 0, o = end;
    const segs = info.h.map((h, i) => { const s = { h, t, at: o, len: info.f[i] * BYTES }; t += info.f[i] * FRAME; o += s.len; return s; });
    if (o !== b.length) throw new Error("This audio file is incomplete.");
    return { segs, seconds: t, bytes: b };
  }

  // ---------- lists ----------
  // index[book] = [{f: Drive file, h: what it says, k: part number, n: file name, u: version, s: size, d: seconds, a: [sentence marks]}]
  const index = {}; let here = {};
  const open = {}, loading = {}, maps = {};
  const start = () => S.get("audioHere").then((x) => { here = x || {}; });
  const parts = (id) => index[id] || [];
  const listName = (id) => "audio_" + id + ".json";
  const readList = (id) => index[id] ? Promise.resolve() : S.get("audioList:" + id).then((x) => { index[id] = index[id] || (x && x.parts) || []; });
  function pull(id) { return G.readApp(listName(id)).then((o) => { if (o && o.parts) { index[id] = o.parts; delete maps[id]; return S.set("audioList:" + id, o); } }); }
  function push(id) { index[id].sort((x, y) => x.k - y.k); delete maps[id]; const o = { v: 1, parts: index[id] }; return S.set("audioList:" + id, o).then(() => G.writeApp(listName(id), o)); }
  // Which parts of the plan already have their audio, which do not, and which files no longer fit the text.
  function state(id, p) {
    const by = {}; parts(id).forEach((e) => { by[e.h] = e; });
    const used = new Set(), todo = [];
    p.parts.forEach((x) => { if (by[x.h]) used.add(by[x.h]); else todo.push(x); });
    return { todo, made: p.parts.length - todo.length, old: parts(id).filter((e) => !used.has(e)) };
  }
  // Pairs every sentence in the audio with a sentence on the page. Changed sentences have no pair.
  function map(id, p) {
    const m = maps[id]; if (m && m.p === p) return m;
    const at = {}, toPage = [], toFile = [], segs = []; let from = 0;
    p.segs.forEach((s, i) => { (at[s.h] = at[s.h] || []).push(i); });
    parts(id).forEach((e) => e.a.forEach((h, x) => segs.push({ e, x, h })));
    segs.forEach((s, g) => {
      const all = at[s.h]; if (!all) return;
      let i = all.find((k) => k >= from && k < from + 60);
      if (i === undefined && all.length === 1 && all[0] >= from) i = all[0];
      if (i !== undefined) { toPage[g] = i; toFile[i] = g; from = i + 1; }
    });
    // The first sentence of each file in this list, to turn "file and piece" back into a place in the list.
    const first = {}; segs.forEach((s, g) => { if (s.x === 0) first[s.e.f] = g; });
    return (maps[id] = { p, segs, toPage, toFile, first });
  }
  // The piece of audio to play for a sentence, or null when none covers it.
  function find(id, p, i) {
    const m = map(id, p); if (m.toFile[i] !== undefined) return m.segs[m.toFile[i]];
    let b = i, n = i; while (b >= 0 && m.toFile[b] === undefined) b--; while (n < p.segs.length && m.toFile[n] === undefined) n++;
    if (b < 0 || n >= p.segs.length) return null;
    const x = m.segs[m.toFile[b]], y = m.segs[m.toFile[n]]; if (y.e.k - x.e.k > 1) return null;   // a part in between is not made yet
    return m.segs[Math.min(m.toFile[b] + 1, m.toFile[n])];
  }

  // ---------- fetching ----------
  const fresh = (e) => here[e.f] === e.u;
  const keep = (e, buf) => S.set("audio:" + e.f, buf).then(() => { here[e.f] = e.u; return S.set("audioHere", here); });
  function bytes(e) {
    return (fresh(e) ? S.get("audio:" + e.f) : Promise.resolve(null)).then((buf) => {
      if (buf) return buf;
      if (!navigator.onLine || !G.signedIn()) { const x = new Error("not-here"); x.notHere = true; throw x; }
      return G.download(e.f).then((b) => { unpack(b); return keep(e, b).catch(() => {}).then(() => b); });
    });
  }
  function load(e) {
    if (open[e.f] && open[e.f].u === e.u) return Promise.resolve(open[e.f]);
    return loading[e.f] || (loading[e.f] = bytes(e).then((buf) => {
      const o = unpack(buf); if (open[e.f]) URL.revokeObjectURL(open[e.f].url);
      return (open[e.f] = { e, u: e.u, url: URL.createObjectURL(new Blob([buf], { type: "audio/mpeg" })), segs: o.segs, seconds: o.seconds });
    }).finally(() => { delete loading[e.f]; }));
  }
  const ready = (e) => (e && open[e.f] && open[e.f].u === e.u ? open[e.f] : null);
  function release(list) { const k = list.filter(Boolean).map((e) => e.f); Object.keys(open).forEach((f) => { if (!k.includes(f)) { URL.revokeObjectURL(open[f].url); delete open[f]; } }); }
  const missing = (id) => parts(id).filter((e) => !fresh(e));
  function drop(list) { return Promise.all(list.map((e) => { delete here[e.f]; if (open[e.f]) { URL.revokeObjectURL(open[e.f].url); delete open[e.f]; } return S.del("audio:" + e.f); })).then(() => S.set("audioHere", here)); }
  function forget(id) { const l = parts(id); delete index[id]; delete maps[id]; return drop(l).then(() => S.del("audioList:" + id)); }

  // ---------- making ----------
  let worker = null, stopNow = null, haltNow = null;
  function speak(job, onEvent) {
    if (!worker) worker = new Worker("voice-worker.js", { type: "module" });
    return new Promise((ok, no) => {
      const out = {}, end = () => { stopNow = haltNow = null; };
      const fail = (m) => { worker.terminate(); worker = null; end(); no(new Error(m)); };
      haltNow = () => { end(); ok(null); }; stopNow = () => worker.postMessage({ type: "stop" });
      worker.onerror = (e) => fail(e.message || "The voice could not start. Check your internet connection.");
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === "seg") { out[m.n] = m.mp3; onEvent(m); }
        else if (m.type === "done") { end(); ok(out); } else if (m.type === "stopped") { end(); ok(null); }
        else if (m.type === "error") fail(m.message); else onEvent(m);
      };
      worker.postMessage(job);
    });
  }
  const good = (m) => m && m.length && m.length % BYTES === 0 && m[0] === 255;
  // One short line in a voice, to hear it before choosing.
  function sample(vo, text, onEvent) { return speak({ type: "chapter", segs: [{ n: 0, text, pause: 0.3 }], narrator: vo, names: {} }, onEvent).then((o) => { if (!o || !good(o[0])) return null; return URL.createObjectURL(new Blob([o[0]], { type: "audio/mpeg" })); }); }
  const nameOf = (title, k) => title + " - Audio - Part " + String(k).padStart(2, "0") + ".mp3";
  // Makes one part. Sentences that have not changed are taken from the old files, so only new wording is spoken.
  async function make(id, title, p, part, dirOf, onEvent, before) {
    const st = state(id, p), mine = p.segs.slice(part.a, part.b + 1), need = new Set(mine.map((s) => s.h));
    const later = new Set(); st.todo.forEach((x) => { if (x !== part) p.segs.slice(x.a, x.b + 1).forEach((s) => later.add(s.h)); });
    const saved = await S.get("audioPart"), have = saved && saved.id === id ? saved.have : {};
    const share = (e) => e.a.reduce((n, h) => n + (need.has(h) ? 1 : 0), 0);
    const target = st.old.slice().sort((x, y) => share(y) - share(x))[0] || null;
    for (const e of st.old) if (e === target ? e.a.some((h) => need.has(h) || later.has(h)) : share(e)) {
      try { const o = unpack(await bytes(e)); o.segs.forEach((s) => { if (!have[s.h] && (need.has(s.h) || later.has(s.h))) have[s.h] = o.bytes.slice(s.at, s.at + s.len); }); } catch (x) { if (x.status === 401) throw x; }
    }
    const stash = () => S.set("audioPart", { id, have }).catch(() => {});
    const todo = [], asked = new Set(); mine.forEach((s, n) => { if (!have[s.h] && !asked.has(s.h)) { asked.add(s.h); todo.push({ n, text: s.text, pause: s.pause }); } });
    onEvent({ type: "plan", total: todo.length, all: mine.length });
    if (todo.length) {
      let made = null;
      try {
        made = await speak({ type: "chapter", segs: todo, narrator: p.voice, names: {} }, (m) => {
          if (m.type === "seg") { if (!good(m.mp3)) return; have[mine[m.n].h] = m.mp3; if (m.count % 40 === 0) stash(); m.chars = mine[m.n].text.length; }
          onEvent(m);
        });
      } finally { await stash(); }
      if (!made) return false;
    }
    if (mine.some((s) => !good(have[s.h]))) throw new Error("A piece of audio came out damaged.");
    const name = nameOf(title, part.k), buf = pack(title + " - Part " + part.k, title, p.voice.name, part.k, mine.map((s) => ({ h: s.h, mp3: have[s.h] }))).buffer, info = unpack(buf);
    onEvent({ type: "saving" });
    // Kept until it is safely in Drive, so a lost connection or an expired sign-in costs nothing.
    await stash(); await before();
    const dir = await dirOf(), alive = target && await G.fileAlive(target.f);
    const f = await G.upload(alive ? target.f : null, name, dir, new Blob([buf], { type: "audio/mpeg" }));
    const e = { f, h: part.h, k: part.k, n: name, u: Date.now().toString(36), s: buf.byteLength, d: Math.round(info.seconds), a: mine.map((s) => s.h) };
    index[id] = parts(id).filter((x) => x !== target).concat([e]);
    await keep(e, buf).catch(() => {});
    await push(id);
    Object.keys(have).forEach((h) => { if (!later.has(h)) delete have[h]; });
    await (Object.keys(have).length ? stash() : S.del("audioPart"));
    return true;
  }
  // Once every part is made: files nobody needs go to Drive's bin, and names and numbers are put right.
  async function tidy(id, title, p) {
    const st = state(id, p); if (st.todo.length) return false; let changed = false;
    for (const e of st.old) { await G.change(e.f, { trashed: true }).catch((x) => { if (x.status !== 404) throw x; }); changed = true; }
    if (st.old.length) { await drop(st.old); index[id] = parts(id).filter((e) => !st.old.includes(e)); }
    const by = {}; p.parts.forEach((x) => { by[x.h] = x.k; });
    for (const e of parts(id)) { const n = nameOf(title, by[e.h]); if (e.k !== by[e.h] || e.n !== n) { if (e.n !== n) await G.change(e.f, { name: n }); e.k = by[e.h]; e.n = n; changed = true; } }
    if (changed) await push(id);
    return changed;
  }
  const stop = () => { if (stopNow) stopNow(); };
  const halt = () => { if (worker) { worker.terminate(); worker = null; } if (haltNow) haltNow(); };
  return { VOICES, voice, plan, pack, unpack, start, parts, readList, pull, state, map, find, load, ready, release, fresh, missing, forget, sample, make, tidy, stop, halt };
})();
