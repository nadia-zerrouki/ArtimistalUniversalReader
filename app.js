// Artimistal Universal Reader: the library, reading, listening, find, bookmarks, editing and syncing.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const S = window.Store, G = window.Google, I = window.Importer, A = window.BookAudio;
  const UNDO_MAX = 30, FOLDER = "Artimistal Universal Reader";

  // ---------- state ----------
  let notes = S.blank();        // shared between devices: {books: {id: {title, src, at, bm, file, dir, ...}}, current, rate, voice, board}
  let paras = null, textAt = 0; // the open book's text
  let sentences = [], sentEls = [], paraStart = [];
  let marks = [];               // the open book's bookmarks, with where each one is now
  let idx = 0, curRange = null, playing = false, editing = false, undoStack = [], touched = false;
  let plan = null;              // what the open book's audio should be

  const ls = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem("aur:" + k)); localStorage.setItem("aur:" + k, JSON.stringify(v)); } catch (e) {} return null; };
  const ss = (k, v) => { try { if (v === undefined) return sessionStorage.getItem("aur:" + k); v === null ? sessionStorage.removeItem("aur:" + k) : sessionStorage.setItem("aur:" + k, v); } catch (e) {} return null; };
  const bookOf = (id) => { const b = notes.books[id]; return b && !b.gone ? b : null; };
  const cur = () => bookOf(notes.current);
  const order = () => Object.keys(notes.books).filter(bookOf).sort((x, y) => (notes.books[x].added || 0) - (notes.books[y].added || 0));
  const put = (o, k, v) => { o[k] = v; o[k + "At"] = Date.now(); };
  const rate = () => Math.max(1, Math.min(4, notes.rate || 1));
  const voice = () => A.VOICES.find((v) => v.id === notes.voice) || A.VOICES[0];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const setStatus = (t) => { $("status").textContent = t || ""; };
  const showNotice = (t) => { $("notice").textContent = t || ""; $("notice").classList.toggle("on", !!t); };
  const brief = (t, n) => { const w = t.split(/\s+/); return w.slice(0, n).join(" ") + (w.length > n ? "…" : ""); };
  const detail = (e) => (e && (e.status || e.message) ? " (Details: " + [e.status, e.message].filter(Boolean).join(", ").slice(0, 200) + ")" : "");
  const count = (n, w) => n.toLocaleString() + " " + w + (n === 1 ? "" : "s");
  // A question with two answers. It has a box of its own, so an ordinary message can never replace it.
  function ask(text, yes, no, onYes, onNo) {
    const n = $("ask"); n.textContent = text; n.appendChild(document.createElement("br")); n.classList.add("on");
    [[yes, "primary", onYes], [no, "ghost", onNo]].forEach(([t, c, f]) => { const b = document.createElement("button"); b.className = c; b.textContent = t; b.addEventListener("click", () => { n.classList.remove("on"); n.textContent = ""; f(); }); n.appendChild(b); });
  }

  // ---------- saving ----------
  const timers = {};
  const later = (k, ms, f) => { clearTimeout(timers[k]); timers[k] = setTimeout(f, ms); };
  const flush = () => { clearTimeout(timers.save); return S.set("notes", notes).catch(() => showNotice("This device could not save. Its storage may be full.")); };
  // Beside "Sync" in the menu: when this device last synced, or that something here has not reached Google yet.
  let edits = 0;
  function renderSync() {
    const at = ls("synced") || 0, d = new Date(at), today = d.toDateString() === new Date().toDateString();
    $("syncTime").textContent = !at ? "Not synced yet" : ls("unsent") ? "Changes waiting"
      : "Synced " + (today ? "" : d.toLocaleDateString("en-AU", { day: "numeric", month: "short" }) + ", ") + d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" });
  }
  // "own" is a change that the sync itself made and is about to send.
  function save(own) { if (!own) { edits++; ls("unsent", true); renderSync(); } later("save", 400, flush); later("push", 8000, () => sync(true)); }
  const saveText = () => { textAt = Date.now(); plan = null; const id = notes.current, t = { at: textAt, paras: paras.slice() }; save(); return S.set("text:" + id, t).catch(() => showNotice("This device could not save the text. Its storage may be full.")); };
  const saveMarks = () => { put(cur(), "bm", marks.map((m) => ({ i: m.i, s: m.s, label: m.label }))); save(); };
  const savePlace = () => { const b = cur(), s = sentences[idx]; if (b && s) { put(b, "at", { i: idx, s: s.text }); save(); } };

  // ---------- showing the book ----------
  function renderBookList() {
    const sel = $("bookSel"), list = order(); sel.textContent = ""; sel.disabled = !list.length;
    if (!list.length) sel.add(new Option("Your library is empty"));
    list.forEach((id) => sel.add(new Option(notes.books[id].title || "Untitled", id, false, id === notes.current)));
  }
  function setEnabled() {
    const has = !!(cur() && sentences.length), any = order().length > 0;
    ["findBtn", "editBtn", "addBmBtn", "showBmBtn", "audioBtn", "playBtn", "sentBack", "sentFwd", "paraBack", "paraFwd"].forEach((k) => { $(k).disabled = !has; });
    $("libBtn").disabled = !any; if (!any) lib = false; $("board").classList.toggle("hidden", lib); $("addNoteBtn").disabled = lib;  // notes would cover the rows
    if (lib) ["findBtn", "editBtn", "addBmBtn", "showBmBtn"].forEach((k) => { $(k).disabled = true; });
    document.body.classList.toggle("front-only", !any); $("welcome").classList.toggle("hidden", any); $("bookView").classList.toggle("hidden", !any || lib); $("libView").classList.toggle("hidden", !lib); $("libBtn").classList.toggle("on", lib); $("libBtn").setAttribute("aria-expanded", String(lib));
  }

  // ---------- library ----------
  // One row per book. Pressing it opens the book; the three dots act on that book only.
  let lib = false, rowId = ""; const sizes = {};
  function showLib(on, back) {
    if (on === lib) return; if (on && editing) exitEdit(); lib = on;
    if (on) { ["bmPanel", "audioPanel"].forEach((p) => $(p).classList.contains("on") && panels(p)); closeFind(); history.pushState({ lib: 1 }, ""); }
    else if (!back && history.state && history.state.lib) history.back();
    setEnabled(); if (on) { renderLib(); window.scrollTo(0, 0); } else { renderBookList(); if (sentences.length) requestAnimationFrame(() => scrollTo(idx, true)); }
  }
  async function about(id) {
    const b = notes.books[id], t = await S.get("text:" + id); if (!t) return "Press sync to fetch the text"; await A.readList(id);
    const key = [t.at, voice().id].join();
    if (!sizes[id] || sizes[id].key !== key) { const list = S.sentences(t.paras); sizes[id] = { key, n: list.length, words: list.reduce((n, x) => n + (x.text ? x.text.split(" ").length : 0), 0), plan: A.plan(voice(), list) }; }
    const s = sizes[id], pc = b.at ? Math.floor(b.at.i / Math.max(1, s.n - 1) * 100) : 0, st = A.state(id, s.plan);
    return [pc >= 99 ? "Finished" : pc ? pc + "% read" : "Not started", listenTime(s.words).replace("about ", ""), !st.todo.length ? "Audio ready" : st.old.length ? "Audio out of date" : st.made ? st.made + " of " + s.plan.parts.length + " audio parts" : "No audio yet"].join(" · ");
  }
  function renderLib() {
    if (!lib) return;
    const list = $("libList"), had = new Map(Array.from(list.children).map((li) => [li.dataset.id, li.querySelector(".lib-meta").textContent]));
    $("libView").appendChild($("rowMenu")); $("rowMenu").classList.add("hidden"); list.textContent = "";
    // The open book first, then by title.
    const name = (id) => notes.books[id].title || "Untitled";
    order().sort((x, y) => (y === notes.current) - (x === notes.current) || name(x).localeCompare(name(y), undefined, { numeric: true })).forEach((id) => {
      const li = document.createElement("li"), go = document.createElement("button"), t = document.createElement("span"), m = document.createElement("span"), more = document.createElement("button");
      li.dataset.id = id; li.classList.toggle("now", id === notes.current); go.className = "lib-go"; t.className = "lib-title"; t.textContent = name(id); m.className = "lib-meta"; m.textContent = had.get(id) || "\u00a0";
      go.append(t, m); go.addEventListener("click", () => pickBook(id));
      more.className = "ibtn"; more.title = "Edit or delete"; more.setAttribute("aria-label", "Edit or delete " + name(id)); more.setAttribute("aria-haspopup", "menu");
      more.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
      more.addEventListener("click", (e) => { e.stopPropagation(); const same = rowId === id && !$("rowMenu").classList.contains("hidden"); shut(); rowId = id; li.appendChild($("rowMenu")); $("rowMenu").classList.toggle("hidden", same); });
      li.append(go, more); list.appendChild(li); about(id).then((x) => { m.textContent = x; }, () => {});
    });
  }
  async function pickBook(id) { touched = true; if (id !== notes.current || !paras) await openBook(id); showLib(false); }

  function inline(raw, state) {
    return raw.split("*").map((t, k) => { if (k) state.on = !state.on; return t ? (state.on ? "<em>" + esc(t) + "</em>" : esc(t)) : ""; }).join("");
  }
  function listenTime(words) {
    const min = Math.max(1, Math.round(words / 155)); if (min < 60) return "about " + count(min, "minute");
    const h = Math.round(min / 6) / 10; return "about " + h + (h === 1 ? " hour" : " hours");
  }
  function build(keepPara) {
    const b = cur(), reader = $("reader"); curRange = null; plain = null; plan = null;
    if (!b || !paras) {
      sentences = []; sentEls = []; paraStart = []; marks = []; reader.textContent = ""; $("progress").textContent = ""; $("audioTag").textContent = "";
      $("bookTitle").textContent = b ? b.title : ""; $("bookMeta").textContent = b ? "The text of this book is not on this device yet. Sync with Google to fetch it." : ""; setEnabled(); renderAudio(); return;
    }
    let top = null; if (keepPara != null) { const el = reader.querySelector('p[data-p="' + keepPara + '"]'); if (el) top = el.getBoundingClientRect().top; }
    sentences = S.sentences(paras); paraStart = [];
    const html = []; let it = null;
    sentences.forEach((s, i) => {
      if (paraStart.length <= s.p) { if (i) html.push("</p>"); html.push('<p data-p="' + s.p + '">'); paraStart.push(i); it = { on: false }; }
      html.push('<span class="s" data-i="' + i + '">' + (s.it ? inline(s.raw, it) : esc(s.raw)) + "</span>");
    });
    reader.innerHTML = html.join("") + (html.length ? "</p>" : ""); sentEls = Array.from(reader.querySelectorAll(".s"));
    const words = sentences.reduce((n, s) => n + (s.text ? s.text.split(" ").length : 0), 0);
    $("bookTitle").textContent = b.title || "Untitled";
    $("bookMeta").textContent = [b.kind, words.toLocaleString() + " words", listenTime(words) + " of listening at normal speed"].filter(Boolean).join(" · ");
    idx = b.at ? S.locate(sentences, b.at.i, b.at.s, Math.max(0, Math.min(b.at.i, sentences.length - 1))) : 0;
    // A bookmark whose sentence is gone stays on the list, marked, instead of vanishing.
    marks = (b.bm || []).map((m) => { const i = S.locate(sentences, m.i, m.s, -1); return { i: i < 0 ? Math.min(m.i, sentences.length - 1) : i, s: m.s, label: m.label, lost: i < 0 }; });
    paintMarks(); renderBmPanel(); refreshFind();
    if (top !== null) { const el = reader.querySelector('p[data-p="' + keepPara + '"]'); if (el) window.scrollBy(0, el.getBoundingClientRect().top - top); }
    mark(idx, false, true); setEnabled(); renderAudio(); readyAudio();
  }
  function paintMarks() { const on = new Set(marks.filter((m) => !m.lost).map((m) => m.i)); sentEls.forEach((el, i) => el.classList.toggle("bm", on.has(i))); }
  function renderBmPanel() {
    const panel = $("bmPanel"), list = marks.slice().sort((x, y) => x.i - y.i); panel.textContent = "";
    if (!list.length) { const e = document.createElement("div"); e.className = "empty"; e.textContent = "No bookmarks yet. Click a sentence, then press the bookmark button with the +."; panel.appendChild(e); }
    list.forEach((m) => {
      const row = document.createElement("div"), go = document.createElement("button"), x = document.createElement("button"); row.className = "bm-row"; go.className = "go"; x.className = "x";
      go.textContent = Math.round(m.i / Math.max(1, sentences.length - 1) * 100) + "%  " + m.label + (m.lost ? " (this line has changed)" : ""); go.addEventListener("click", () => { jump(m.i, false); scrollTo(m.i, true); });
      x.textContent = "×"; x.title = "Remove bookmark"; x.setAttribute("aria-label", "Remove bookmark"); x.addEventListener("click", () => { marks = marks.filter((y) => y !== m); saveMarks(); paintMarks(); renderBmPanel(); });
      row.append(go, x); panel.appendChild(row);
    });
    const on = panel.classList.contains("on"), t = (on ? "Hide bookmarks" : "Bookmarks") + (list.length ? " (" + list.length + ")" : "");
    $("showBmBtn").title = t; $("showBmBtn").setAttribute("aria-label", t); $("showBmBtn").classList.toggle("on", on);
  }

  const paraOf = (i) => (sentences[i] ? sentences[i].p : 0);
  function scrollTo(i, always) {
    const el = sentEls[i]; if (!el || lib) return;
    const barH = $("bar").offsetHeight, topH = document.querySelector(".topbar").offsetHeight, r = el.getBoundingClientRect();
    if (!always && r.top >= topH + 10 && r.bottom <= window.innerHeight - barH - 20) return;
    const off = () => { const q = el.getBoundingClientRect(); return q.top + q.height / 2 - (topH + (window.innerHeight - topH - barH) / 2); };
    if (Math.abs(r.top) < window.innerHeight * 2) { window.scrollBy({ top: off(), behavior: "smooth" }); return; }
    // A far jump: paragraphs off screen are not laid out yet, so it settles in a few steps.
    let n = 0, still = 0; const step = () => { const d = off(); if (Math.abs(d) > 4) { window.scrollBy(0, d); still = 0; } else still++; if (++n < 30 && still < 4) requestAnimationFrame(step); }; step();
  }
  function mark(i, scroll, quiet) {
    if (curRange !== null && sentEls[curRange]) sentEls[curRange].classList.remove("cur");
    if (!sentEls[i]) { $("progress").textContent = ""; return; }
    sentEls[i].classList.add("cur"); curRange = i; const moved = idx !== i; idx = i;
    if (scroll && !(findOpen && hits.length && playing)) scrollTo(i);
    if (moved && !quiet) savePlace();
    const pc = Math.floor(i / Math.max(1, sentences.length - 1) * 100);
    $("progress").textContent = pc + "% · ¶ " + (paraOf(i) + 1) + "/" + paraStart.length; $("progress").title = "Sentence " + (i + 1) + " of " + sentences.length;
  }

  // ---------- headphone and lock-screen controls ----------
  // Phones send headphone buttons to the page that is playing sound, so a silent loop plays while a device voice reads.
  const hush = (() => {
    const n = 80000, b = new Uint8Array(44 + n).fill(128), v = new DataView(b.buffer), s = (o, t) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
    s(0, "RIFF"); v.setUint32(4, 36 + n, true); s(8, "WAVE"); s(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); s(36, "data"); v.setUint32(40, n, true);
    return URL.createObjectURL(new Blob([b], { type: "audio/wav" }));
  })();
  const silent = new Audio(); silent.loop = true; silent.src = hush;
  function setIcon() {
    $("playIcon").innerHTML = playing ? '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>' : '<path d="M8 5v14l11-7z"/>';
    $("playBtn").setAttribute("aria-label", playing ? "Pause" : "Play");
    if (playing && mode === "web") { if (silent.paused) silent.play().catch(() => {}); } else if (!silent.paused) silent.pause();
    const ms = navigator.mediaSession; if (!ms) return;
    try { ms.playbackState = playing ? "playing" : "paused"; if (cur() && (!ms.metadata || ms.metadata.title !== cur().title)) ms.metadata = new MediaMetadata({ title: cur().title, artist: FOLDER, artwork: [{ src: "icon-512.png", sizes: "512x512", type: "image/png" }] }); } catch (e) {}
  }
  if (navigator.mediaSession) Object.entries({ play: () => playing || play(), pause: () => playing && pause(), stop: () => pause(), nexttrack: () => stepPara(1), previoustrack: () => stepPara(-1), seekforward: () => stepPara(1), seekbackward: () => stepPara(-1) })
    .forEach(([k, f]) => { try { navigator.mediaSession.setActionHandler(k, f); } catch (e) {} });

  // ---------- device voices ----------
  const synth = window.speechSynthesis || null; let webVoices = [], webMiss = 0, token = 0;
  function bestWeb() { for (const p of ["en-au", "en-gb", "en-us"]) { const m = webVoices.filter((v) => (v.lang || "").replace("_", "-").toLowerCase() === p); if (m.length) return m.find((v) => v.localService) || m[0]; } return webVoices[0] || null; }
  const webVoice = () => webVoices.find((v) => v.name === ls("deviceVoice")) || bestWeb();
  function renderVoices() {
    const sel = $("voiceSel"); sel.textContent = ""; sel.add(new Option("Book audio", "")); webVoices.forEach((v) => sel.add(new Option(v.name, v.name)));
    const v = webVoice(); sel.value = ls("useDevice") && v ? v.name : "";
  }
  function loadWebVoices() {
    if (!synth) return; const all = synth.getVoices() || []; if (!all.length) return;
    webVoices = all.slice().sort((a, b) => (/^en/i.test(a.lang) ? 0 : 1) - (/^en/i.test(b.lang) ? 0 : 1) || (a.lang + a.name).localeCompare(b.lang + b.name)); renderVoices();
  }
  // One sentence at a time. A watchdog moves on if the device never reports the end of a sentence, so reading cannot hang.
  function webSpeak(i) {
    if (!synth) { playing = false; setIcon(); setStatus("This browser has no built-in voices."); return; }
    mode = "web"; mark(i, true); setIcon(); const my = ++token; synth.cancel();
    let started = false, ended = false; const t0 = Date.now(), text = sentences[i].text;
    const next = () => {
      if (ended) return; ended = true; clearInterval(watch); if (my !== token || !playing) return;
      webMiss = started ? 0 : webMiss + 1;
      if (webMiss >= 3) { webMiss = 0; playing = false; setIcon(); setStatus("The device voice is not speaking. Press play to try again, or pick another voice."); return; }
      advance(idx + 1);
    };
    const longest = 4000 + text.length * 120 / rate();
    const watch = setInterval(() => { if (my !== token || ended) { clearInterval(watch); return; } if (synth.speaking) started = true; const t = Date.now() - t0; if (t > longest && !synth.speaking) next(); else if (t > longest * 3) { synth.cancel(); next(); } }, 1000);
    if (!/[\p{L}\p{N}]/u.test(text)) { started = true; setTimeout(next, 700); return; }   // a row of stars is a pause, not words
    const u = new SpeechSynthesisUtterance(text), v = webVoice(); u.rate = rate(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = "en-AU";
    u.onstart = () => { started = true; }; u.onend = next;
    u.onerror = (e) => { if (my !== token || e.error === "interrupted" || e.error === "canceled") return; ended = true; clearInterval(watch); playing = false; setIcon(); setStatus("The device voice stopped (" + (e.error || "unknown") + "). Press play to continue from the highlight."); };
    setTimeout(() => { if (my === token && playing) synth.speak(u); }, 60);
  }

  // ---------- book audio ----------
  // mode is "file" while the book's own audio plays and "web" while a device voice does.
  let mode = "web", held = -1, now = null; const bad = new Set();
  const player = new Audio(); player.preload = "auto"; player.preservesPitch = true; player.webkitPreservesPitch = true;
  const planNow = () => plan || (plan = A.plan(voice(), sentences));
  function pieceAt(i) { if (ls("useDevice") || !cur() || !A.parts(notes.current).length) return null; const x = A.find(notes.current, planNow(), i); return x && !bad.has(x.e.f + x.e.u) ? x : null; }
  const setRate = () => { player.defaultPlaybackRate = player.playbackRate = rate(); };
  function fileSpeak(i, piece) {
    const my = ++token, o = A.ready(piece.e); if (synth) synth.cancel(); mark(i, true); mode = "file"; held = -1;
    if (!o) {
      // Something has to start inside the tap itself, or a phone refuses the sound that comes after it.
      now = null; player.loop = true; player.src = hush; player.play().catch(() => {}); setIcon(); setStatus("Getting the audio…");
      A.load(piece.e).then(() => { if (my === token && playing) { setStatus(""); fileSpeak(idx, piece); } }, (e) => { if (my === token && playing) fallBack(piece, e.notHere ? "This part's audio is not on this device yet, so the device voice is reading." : "The audio could not be opened, so the device voice is reading." + detail(e), !e.notHere); });
      return;
    }
    player.loop = false; if (now !== o) { now = o; player.src = o.url; }
    const t = o.segs[piece.x].t + 0.01, go = () => { if (my === token) player.currentTime = t; };
    if (player.readyState > 0) go(); else player.addEventListener("loadedmetadata", go, { once: true });
    setRate(); setIcon();
    player.play().catch((e) => { if (my !== token || !playing || e.name === "AbortError") return; if (e.name === "NotAllowedError") { playing = false; setIcon(); setStatus("Press play to continue."); } else fallBack(piece, "The audio would not play, so the device voice is reading.", true); });
    const all = A.parts(notes.current), after = all[all.indexOf(piece.e) + 1]; if (after) A.load(after).catch(() => {}); A.release([piece.e, after]);
  }
  function fallBack(piece, why, lasting) { if (lasting && piece) bad.add(piece.e.f + piece.e.u); player.pause(); webMiss = 0; webSpeak(idx); setStatus(why); }
  // Moves the highlight along with the sound. Returns the sentence being read, if it is still on the page.
  function follow() {
    if (mode !== "file" || !playing || !now || player.seeking || !player.readyState) return;
    const segs = now.segs, t = player.currentTime + 0.02; let lo = 0, hi = segs.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (segs[m].t <= t) lo = m; else hi = m - 1; }
    const m = A.map(notes.current, planNow()), i = m.toPage[m.first[now.e.f] + lo];
    if (i !== undefined && i !== curRange) mark(i, !document.hidden);
  }
  player.addEventListener("timeupdate", follow); setInterval(() => { if (playing && !document.hidden) follow(); }, 80);
  player.addEventListener("ended", () => {
    if (mode !== "file" || !playing || !now) return;
    // The next sentence after the last one this file covers. Usually it is in the next file; if that is not made yet, the device voice takes over.
    const m = A.map(notes.current, planNow()), g = m.first[now.e.f]; let last = idx;
    for (let k = now.segs.length - 1; k >= 0; k--) if (m.toPage[g + k] !== undefined) { last = m.toPage[g + k]; break; }
    advance(last + 1);
  });
  player.addEventListener("error", () => { if (mode === "file" && playing && now) { const e = now.e; now = null; fallBack({ e }, "The audio stopped, so the device voice is reading.", true); } });
  // A phone call or another app can pause the sound; the buttons then show the truth.
  player.addEventListener("pause", () => { if (mode === "file" && playing && now && player.paused && !player.ended) { playing = false; held = idx; setIcon(); savePlace(); } });
  // Gets the audio at the reading place ready, so play starts at once.
  function readyAudio() { if (playing || !sentences.length) return; const p = pieceAt(idx); if (p && !A.ready(p.e) && (A.fresh(p.e) || (G.signedIn() && navigator.onLine))) A.load(p.e).then(renderAudio, () => {}); }

  // ---------- play, pause, move ----------
  function startAt(i) { const p = pieceAt(i); if (p) fileSpeak(i, p); else { if (!player.paused) player.pause(); webSpeak(i); } }
  function advance(i) { if (i < sentences.length) startAt(i); else { playing = false; quiet(); setIcon(); setStatus("The end."); applyWaiting(); } }
  function quiet() { token++; if (synth) synth.cancel(); if (!player.paused) player.pause(); }
  function play() {
    if (editing || !sentences.length) return; touched = true; setStatus("");
    const p = pieceAt(idx), o = p && A.ready(p.e); playing = true;
    if (held === idx && o && o === now) { token++; mode = "file"; held = -1; setRate(); setIcon(); player.play().catch(() => fileSpeak(idx, p)); return; }
    webMiss = 0; startAt(idx);
  }
  function pause() { const h = mode === "file" && now ? idx : -1; playing = false; quiet(); held = h; setIcon(); if (sentences.length) savePlace(); applyWaiting(); }
  const toggle = () => (playing ? pause() : play());
  function jump(i, start) { if (!sentences.length) return; touched = true; i = Math.max(0, Math.min(i, sentences.length - 1)); if (playing || start) { playing = true; quiet(); startAt(i); } else { held = -1; mark(i, true); readyAudio(); } }
  function stepPara(n) { const p = paraOf(idx); jump(n < 0 ? (idx > paraStart[p] ? paraStart[p] : paraStart[Math.max(p - 1, 0)]) : paraStart[Math.min(p + 1, paraStart.length - 1)], false); }

  // ---------- find in the whole book ----------
  // Matches are painted over the page, so the text itself is never changed.
  let findOpen = false, hits = [], hitAt = 0, plain = null;
  // Straight and curly quotes match each other; every swap keeps the length, so positions stay true.
  const flat = (s) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\u00a0/g, " ").replace(/[A-Z\u00c0-\u00de]/g, (c) => c.toLowerCase());
  const paraEl = (p) => (sentEls[paraStart[p]] ? sentEls[paraStart[p]].parentNode : null);
  function rangeOf(h) {
    if (h.r) return h.r; const el = paraEl(h.p); if (!el) return null;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange(); let n, at = 0, set = false;
    while ((n = w.nextNode())) { const e = at + n.length; if (!set && h.i < e) { r.setStart(n, h.i - at); set = true; } if (set && h.i + h.n <= e) { r.setEnd(n, h.i + h.n - at); return (h.r = r); } at = e; }
    return null;
  }
  function collect(q) {
    const out = []; if (!q) return out;
    if (!plain) plain = paraStart.map((s, p) => flat(paraEl(p).textContent));
    plain.forEach((t, p) => { for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) out.push({ p, i, n: q.length }); });
    return out;
  }
  function paintFind() {
    const n = hits.length, asked = findOpen && $("findInput").value.trim();
    $("findCount").textContent = !asked ? "" : n ? (hitAt + 1).toLocaleString() + " of " + n.toLocaleString() : "No matches";
    $("findPrev").disabled = $("findNext").disabled = !n;
    if (!window.CSS || !CSS.highlights || typeof Highlight === "undefined") return;
    CSS.highlights.delete("find-all"); CSS.highlights.delete("find-now"); if (!n) return;
    const near = hits.slice(Math.max(0, hitAt - 1000), hitAt + 1000).filter((h) => h !== hits[hitAt]).map(rangeOf).filter(Boolean), me = rangeOf(hits[hitAt]);
    CSS.highlights.set("find-all", new Highlight(...near)); if (me) { const x = new Highlight(me); x.priority = 1; CSS.highlights.set("find-now", x); }
  }
  function showHit() {
    paintFind(); if (!hits.length) return; const h = hits[hitAt], r = rangeOf(h); if (!r) return; let n = 0;
    const step = () => {
      const top = document.querySelector(".topbar").offsetHeight, bottom = (window.visualViewport ? window.visualViewport.height : window.innerHeight) - $("bar").offsetHeight, q = r.getBoundingClientRect();
      if (!q.height) paraEl(h.p).scrollIntoView({ block: "center" });
      else if (q.top < top + 10 || q.bottom > bottom - 20) window.scrollBy(0, q.top - (top + (bottom - top) / 3)); else return;
      if (++n < 8) requestAnimationFrame(step);
    }; step();
  }
  function refreshFind() { if (!findOpen) return; hits = collect(flat($("findInput").value.trim())); hitAt = Math.min(hitAt, Math.max(hits.length - 1, 0)); paintFind(); }
  function search() { hits = collect(flat($("findInput").value.trim())); const p = paraOf(idx); hitAt = Math.max(0, hits.findIndex((h) => h.p >= p)); showHit(); }
  const stepFind = (n) => { if (hits.length) { hitAt = (hitAt + n + hits.length) % hits.length; showHit(); } };
  function panels(open) {
    [["bmPanel", "showBmBtn"], ["audioPanel", "audioBtn"]].forEach(([p, b]) => { const on = p === open && !$(p).classList.contains("on"); $(p).classList.toggle("on", on); $(b).classList.toggle("on", on); $(b).setAttribute("aria-expanded", String(on)); });
    renderBmPanel(); if (open !== "find") closeFind(); renderAudio();
  }
  function openFind() { if (!sentences.length) return; panels("find"); findOpen = true; $("findBar").classList.remove("hidden"); $("findBtn").classList.add("on"); $("findBtn").setAttribute("aria-expanded", "true"); $("findInput").focus(); $("findInput").select(); if ($("findInput").value.trim()) refreshFind(); }
  function closeFind() { if (!findOpen) return; findOpen = false; hits = []; paintFind(); $("findBar").classList.add("hidden"); $("findBtn").classList.remove("on"); $("findBtn").setAttribute("aria-expanded", "false"); }

  // ---------- editing ----------
  let redoStack = [], editor = null;
  const refreshUndo = () => { $("undoBtn").disabled = !editor && !undoStack.length; $("redoBtn").disabled = !editor && !redoStack.length; };
  function replaceParas(p, n, fresh, keep) {
    const b = cur(); redoStack = []; undoStack.push({ paras: paras.slice(), at: b.at, bm: b.bm }); if (undoStack.length > UNDO_MAX) undoStack.shift(); refreshUndo();
    const a = p < paraStart.length ? paraStart[p] : sentences.length, z = p + n < paraStart.length ? paraStart[p + n] : sentences.length, made = fresh.length ? S.sentences(fresh) : [], d = made.length - (z - a);
    // Places after the edit move along with their sentence; places inside it stay as close as they can.
    const all = sentences.slice(0, a).concat(made, sentences.slice(z)), to = (i) => (i < a ? i : i >= z ? i + d : made.length ? a + Math.min(i - a, made.length - 1) : Math.min(a, all.length - 1));
    const move = (i) => { const k = to(i); return { i: k, s: all[k] ? all[k].text : "" }; };
    if (all.length) { put(b, "at", move(idx)); const seen = new Set(); put(b, "bm", marks.map((m) => (m.lost ? { i: m.i, s: m.s, label: m.label } : Object.assign(move(m.i), { label: m.label }))).filter((m) => !seen.has(m.i + m.s) && seen.add(m.i + m.s))); }
    paras.splice(p, n, ...fresh); saveText(); build(keep);
  }
  // Inside an open paragraph, undo and redo work on the typing in it; otherwise on whole edits.
  function step(from, to, word) {
    if (editor) { editor.el.querySelector("textarea").focus(); document.execCommand(word); return; }
    const s = from.pop(); if (!s) return; to.push({ paras: paras.slice(), at: cur().at, bm: cur().bm }); refreshUndo();
    let p = 0; while (p < s.paras.length && s.paras[p] === paras[p]) p++;
    paras = s.paras; put(cur(), "at", s.at || null); put(cur(), "bm", s.bm || []); saveText(); build(Math.min(p, paras.length - 1)); setStatus(word === "undo" ? "Undone." : "Redone.");
    const el = $("reader").querySelector('p[data-p="' + Math.min(p, paras.length - 1) + '"]'); if (el) el.scrollIntoView({ block: "center" });
  }
  const undo = () => step(undoStack, redoStack, "undo"), redo = () => step(redoStack, undoStack, "redo");
  const lockIcons = (on) => { ["syncNow", "showBmBtn", "addBmBtn", "addNoteBtn", "libBtn"].forEach((k) => { $(k).disabled = on; }); if (!on) setEnabled(); };
  function enterEdit() { if (!sentences.length) return; if (playing) pause(); panels(""); setStatus(""); editing = true; document.body.classList.add("editing"); $("editBar").classList.remove("hidden"); $("editBtn").classList.add("on"); lockIcons(true); refreshUndo(); }
  function exitEdit() { if (editor) editor.keep(); editing = false; document.body.classList.remove("editing"); $("editBar").classList.add("hidden"); $("editBtn").classList.remove("on"); lockIcons(false); applyWaiting(); }
  const clean = (t) => t.split(/\r?\n/).map((x) => x.replace(/[\u00a0\s]+/g, " ").trim()).filter(Boolean);
  function openEditor(p, insert) {
    // Moving to another paragraph keeps what was typed in this one.
    if (editor) { const q = editor.p, n = paras.length; editor.keep(); if (p > q) p += paras.length - n; if (!paras[p]) return; }
    const reader = $("reader"), anchor = reader.querySelector('p[data-p="' + p + '"]'), box = document.createElement("div"); box.className = "pedit";
    box.innerHTML = '<textarea aria-label="Paragraph text"></textarea><div class="row"><button class="primary" data-a="save">Save</button><button class="ghost" data-a="cancel">Cancel</button>' + (insert ? "" : '<button class="ghost" data-a="below">Add text below</button>') +
      '<span class="grow"></span>' + (insert ? "" : '<button class="ghost danger" data-a="del">Delete paragraph</button>') + '</div><p class="hint">A new line starts a new paragraph. *word* for italics. Ctrl+Enter saves, Esc cancels.</p>';
    const ta = box.querySelector("textarea");
    if (insert) { if (anchor) anchor.after(box); else reader.appendChild(box); ta.placeholder = "Type or paste the text to add"; } else { anchor.replaceWith(box); ta.value = paras[p]; }
    editor = { p, insert, el: box }; refreshUndo();
    const fit = () => { ta.style.height = "auto"; ta.style.height = Math.min(window.innerHeight * 0.6, ta.scrollHeight + 4) + "px"; }; ta.addEventListener("input", fit); fit(); ta.focus(); let sure = false;
    const keep = () => { const t = clean(ta.value); editor = null; if (insert) { if (t.length) { replaceParas(p + 1, 0, t, p); setStatus("Text added."); } else build(p); } else if (t.join("\n") === paras[p]) build(p); else { replaceParas(p, 1, t, p); setStatus(t.length ? "Saved." : "Paragraph deleted. Undo brings it back."); } };
    editor.keep = keep;
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button"), a = b && b.dataset.a; if (!a) return;
      if (a === "save") keep(); else if (a === "cancel") { editor = null; build(p); }
      else if (a === "below") { const n = clean(ta.value).length; keep(); openEditor(Math.min(p + Math.max(n, 1) - 1, paras.length - 1), true); }
      else if (!sure) { sure = true; b.textContent = "Press again to delete"; } else { editor = null; replaceParas(p, 1, [], p); setStatus("Paragraph deleted. Undo brings it back."); }
    });
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); keep(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); editor = null; build(p); } });
  }

  // ---------- library ----------
  async function openBook(id, top) {
    if (editing) exitEdit(); if (playing) pause(); held = -1; now = null; undoStack = []; redoStack = []; refreshUndo(); hits = []; hitAt = 0; paras = null;
    // Only a choice made by hand counts as "the last book opened"; a book shown by default never overrules another device.
    if (notes.current !== id) { if (id && touched) { put(notes, "current", id); save(); } else notes.current = id; }
    renderBookList(); if (!id) { build(); return; } renderLib();
    const t = await S.get("text:" + id), b = notes.books[id]; await A.readList(id); if (notes.current !== id) return;
    paras = t ? t.paras.slice() : null; textAt = t ? t.at : 0; build();
    if (top) showLib(false); if (lib) return;
    if (top || !b.at) window.scrollTo(0, 0); else scrollTo(idx, true);
  }
  function freeTitle(t, not) {
    const base = t.replace(/\s+/g, " ").trim() || "Untitled", used = new Set(order().filter((id) => id !== not).map((id) => fileTitle(notes.books[id].title).toLowerCase())); let n = 2, out = base;
    while (used.has(fileTitle(out).toLowerCase())) out = base + " " + n++; return out;
  }
  // Names in Drive use letters, numbers, spaces and hyphens only, so they survive downloading and moving.
  const fileTitle = (t) => (t || "").normalize("NFC").replace(/&/g, " and ").replace(/['’]/g, "").replace(/[–—]/g, "-").replace(/[^\p{L}\p{M}\p{N} -]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";
  async function addBook(title, list, kind, src) {
    const id = "b" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), b = { added: Date.now(), kind }; put(b, "title", freeTitle(title)); if (src) put(b, "src", src);
    touched = true; await S.set("text:" + id, { at: Date.now(), paras: list }); notes.books[id] = b; await flush(); save(); return id;
  }
  async function importFiles(list) {
    const files = Array.from(list || []), failed = []; let last = null; if (!files.length) return; showNotice(""); I.onStatus(setStatus);
    for (const f of files) {
      setStatus("Reading " + f.name + "…");
      try { const r = await I.parseFile(f); if (!r.paras.length) failed.push(f.name + (/pdf$/i.test(f.name) ? " (no text found: a scanned PDF holds only pictures of pages)" : " (no text found)")); else last = await addBook(r.title, r.paras, r.source); }
      catch (e) { failed.push(f.name + (e.message === "old-word" ? " (old .doc format: save it as .docx in Word first)" : e.message === "load" ? " (the reader for this format could not load: check your connection)" : e.name === "QuotaExceededError" ? " (this device's storage is full)" : " (this file could not be read)")); }
    }
    if (last) await openBook(last, true); showNotice(failed.length ? "Not added: " + failed.join("; ") + "." : "");
    const n = files.length - failed.length; setStatus(!last ? "" : n === 1 ? "Added to your library." : n + " files added to your library."); if (last) later("push", 500, () => sync(true));
  }
  // Files chosen on Google's page. A Google Doc stays linked, so later changes to it can be fetched. Other files are copied in.
  async function importDrive(ids) {
    let last = null; const failed = [], files = [];
    for (const id of ids) {
      setStatus("Opening your file from Google Drive…"); let name = "A file";
      try {
        const known = order().find((k) => notes.books[k].src && notes.books[k].src.id === id); if (known) { last = known; continue; }
        const i = await G.fileInfo(id); name = i.name;
        if (i.mimeType !== "application/vnd.google-apps.document") { files.push(new File([await G.download(id)], /\.[a-z0-9]{2,8}$/i.test(name) ? name : name + ({ "application/pdf": ".pdf", "application/epub+zip": ".epub", "text/html": ".html", "text/markdown": ".md" }[i.mimeType] || (/wordprocessingml/.test(i.mimeType) ? ".docx" : ".txt")))); continue; }
        const list = I.gdocToParas(await G.docText(id)); if (!list.length) { failed.push(name + " (no text found)"); continue; }
        last = await addBook(name.replace(/^Manuscript\s*-\s*/i, ""), list, "Google Doc", { id, mod: i.modifiedTime, h: S.hash(list.join("\n")) });
      } catch (e) { failed.push(name + detail(e)); }
    }
    if (last) await openBook(last); if (files.length) await importFiles(files); else setStatus(last ? "Ready to read." : "");
    if (failed.length) showNotice(($("notice").textContent + " Not added: " + failed.join("; ") + ".").trim());
  }
  function addFromDrive() {
    if (!G.ready()) { showNotice("The Google connection has not been set up yet. You can add files from this device."); return; }
    if (!navigator.onLine) { showNotice("You are offline. Connect to the internet to choose a file from Drive."); return; }
    if (!G.signedIn()) { ss("then", "pick"); G.signIn(false); return; } flush().then(() => G.choosePage());
  }
  let modalMode = "", modalId = "";
  function openModal(m) {
    modalMode = m; modalId = rowId; const add = m === "new", del = m === "delete"; $("modalTitle").textContent = add ? "Paste text" : del ? "Delete “" + notes.books[modalId].title + "”?" : "Edit title"; $("titleInput").value = add ? "" : notes.books[modalId].title; $("textInput").value = "";
    $("pasteArea").classList.toggle("hidden", !add); $("renameHint").classList.toggle("hidden", !del); $("deleteBtn").classList.toggle("hidden", !del); $("saveBtn").classList.toggle("hidden", del); $("titleInput").classList.toggle("hidden", del); $("modalBg").classList.add("on"); $(add ? "textInput" : del ? "cancelBtn" : "titleInput").focus(); if (!add && !del) $("titleInput").select();
  }
  const closeModal = () => { $("modalBg").classList.remove("on"); modalMode = ""; };
  $("titleInput").addEventListener("keydown", (e) => { if (e.key === "Enter" && modalMode !== "new") { e.preventDefault(); $("saveBtn").click(); } });
  $("saveBtn").addEventListener("click", async () => {
    const t = $("titleInput").value.trim();
    if (modalMode === "new") { const l = clean($("textInput").value); if (!l.length) { $("textInput").focus(); return; } closeModal(); await openBook(await addBook(t || "Pasted text", l, "Pasted"), true); showLib(false); }
    else { put(notes.books[modalId], "title", freeTitle(t, modalId)); save(); renderBookList(); renderLib(); $("bookTitle").textContent = cur().title; closeModal(); }
  });
  $("cancelBtn").addEventListener("click", closeModal); $("modalBg").addEventListener("click", (e) => { if (e.target === $("modalBg")) closeModal(); });
  $("deleteBtn").addEventListener("click", async () => {
    const id = modalId, open = id === notes.current; if (making && making.id === id) stopMaking(); closeModal(); put(notes.books[id], "gone", 1); await S.del("text:" + id); await A.forget(id).catch(() => {}); save(); if (open) await openBook(order()[0] || "", false); renderBookList(); setEnabled(); renderLib(); setStatus("Deleted.");
  });

  // ---------- syncing with Google ----------
  let busy = false, waiting = false, lastSync = 0;
  // New text never replaces a book while it is being read aloud or edited; it appears as soon as that stops.
  function applyWaiting() { if (waiting && !playing && !editing) { waiting = false; reopen(); } }
  async function reopen() {
    if (playing || editing) { waiting = true; return; } const id = notes.current; renderBookList(); renderBoard(); applyRate();
    if (!cur()) { await openBook(order()[0] || "", false); return; }
    const t = await S.get("text:" + id), y = window.scrollY; await A.readList(id); if (id !== notes.current) return; paras = t ? t.paras.slice() : null; textAt = t ? t.at : 0; build(); window.scrollTo(0, y); if (!touched) scrollTo(idx, true);
  }
  const dirWork = {};
  // Finds or makes a folder. Two askers at once get the same one.
  function folder(key, have, make) { return dirWork[key] || (dirWork[key] = (have ? G.fileAlive(have) : Promise.resolve(false)).then((ok) => (ok ? have : make())).finally(() => { delete dirWork[key]; })); }
  async function homeDir() { const d = notes.dirs || {}; const root = await folder("root", d.root, () => G.createFolder(FOLDER, null)); const lib = await folder("lib", d.root === root && d.lib, () => G.createFolder("Library", root)); if (root !== d.root || lib !== d.lib) put(notes, "dirs", { root, lib }); return lib; }
  async function bookDir(id) { const b = notes.books[id], had = b.dir && b.dir.id; const dir = await folder(id, had, async () => G.createFolder(fileTitle(b.title), await homeDir())); if (dir !== had) put(notes.books[id], "dir", { id: dir, name: fileTitle(b.title) }); return dir; }
  // The text of every book goes both ways; the newest version wins, and Drive keeps the one before it for a while.
  async function syncText(id) {
    const b = notes.books[id], t = await S.get("text:" + id), there = b.file ? b.file.at : 0, mine = t ? t.at : 0; if (mine === there) return false;
    if (mine > there) {
      const dir = await bookDir(id), name = fileTitle(b.title) + " - Text.txt", alive = b.file && await G.fileAlive(b.file.id);
      const f = await G.upload(alive ? b.file.id : null, name, dir, new Blob([t.paras.join("\n\n") + "\n"], { type: "text/plain" })); put(notes.books[id], "file", { id: f, at: mine }); return false;
    }
    const text = new TextDecoder().decode(await G.download(b.file.id)); await S.set("text:" + id, { at: there, paras: clean(text) }); return true;
  }
  // Renames a book's folder and files after its title changes.
  async function refile(id) { const b = notes.books[id], n = fileTitle(b.title); if (!b.dir || b.dir.name === n) return; await G.change(b.dir.id, { name: n }); if (b.file) await G.change(b.file.id, { name: n + " - Text.txt" }); put(notes.books[id], "dir", { id: b.dir.id, name: n }); }
  async function checkDoc(id) {
    const b = notes.books[id], s = b.src; if (!s) return ""; const i = await G.fileInfo(s.id); if (i.modifiedTime === s.mod) return "";
    const list = I.gdocToParas(await G.docText(s.id)), h = S.hash(list.join("\n")), t = await S.get("text:" + id); if (!list.length) return "";
    const seen = () => put(notes.books[id], "src", { id: s.id, mod: i.modifiedTime, h }), take = async () => { seen(); await S.set("text:" + id, { at: Date.now(), paras: list }); save(true); };
    if (h === s.h) { put(b, "src", { id: s.id, mod: i.modifiedTime, h }); return ""; }
    if (!t || S.hash(t.paras.join("\n")) === s.h) { await take(); return b.title; }
    ask("“" + b.title + "” has changed in Google Docs, and you have also edited it here. Which version do you want to read?", "The Google Doc", "Keep my edits", () => take().then(() => { save(); if (id === notes.current) reopen(); }), () => { seen(); save(); }); return "";
  }
  function explain(e) { return e && e.status === 401 ? "Your Google sign-in has run out. Press the sync button to sign in again." : !navigator.onLine ? "You are offline. Everything on this device still works." : "Google could not be reached. Everything on this device still works." + detail(e); }
  async function sync(quiet) {
    if (!G.ready()) { if (!quiet) showNotice("The Google connection has not been set up yet. Your library is kept on this device."); return; }
    if (busy) { later("push", 4000, () => sync(quiet)); return; } if (!navigator.onLine) { if (!quiet) showNotice(explain()); return; }
    if (!G.signedIn()) { if (!quiet) { await flush(); G.signIn(false); } return; }
    busy = true; clearTimeout(timers.push); const full = !quiet || Date.now() - lastSync > 60000, news = [], had = edits; let changed = false, trouble = false; if (!quiet) setStatus("Syncing with Google…");
    const before = () => JSON.stringify([notes.current, notes.rate, notes.voice, order().map((id) => { const b = notes.books[id]; return [id, b.title, b.at, b.bm]; })]), was = before();
    try {
      await G.rememberAccount(); const remote = await G.readNotes(), at = notes.currentAt || 0, open = notes.current, boardAt = notes.boardAt || 0; notes = S.merge(notes, remote); board = notes.board || [];
      if ((touched || playing) && bookOf(open)) notes.current = open; else if ((notes.currentAt || 0) > at) changed = true;
      if ((notes.boardAt || 0) > boardAt) renderBoard();
      for (const id of Object.keys(notes.books)) {
        const b = notes.books[id];
        if (b.gone) { if (b.gone === 1 && b.dir) await G.change(b.dir.id, { trashed: true }).catch((e) => { if (e.status !== 404) throw e; }); if (b.gone === 1) { await S.del("text:" + id); await A.readList(id); await A.forget(id); put(notes.books[id], "gone", 2); } continue; }
        if (full) try { const t = await checkDoc(id); if (t) { news.push(t); if (id === notes.current) changed = true; } } catch (e) { if (e.status === 401) throw e; trouble = true; if (!quiet) showNotice("“" + b.title + "” could not be checked in Google Docs." + detail(e)); }
        if (await syncText(id) && id === notes.current) changed = true; await refile(id);
        if (b.aud && ls("aud:" + id) !== b.aud) { await A.readList(id); await A.pull(id); ls("aud:" + id, b.aud); if (id === notes.current) { renderAudio(); readyAudio(); } }
      }
      const sent = JSON.stringify(notes); if (!remote || JSON.stringify(S.merge(S.blank(), remote)) !== sent) await G.writeNotes(JSON.parse(sent));
      await flush(); if (JSON.stringify(notes) !== sent) save(); if (full) lastSync = Date.now(); if (!trouble) ls("synced", Date.now()); if (edits === had) ls("unsent", false); renderSync();
      if (changed || before() !== was) await reopen(); if (!quiet || news.length) setStatus(news.length ? "Updated from Google Docs: " + news.join(", ") + "." : "Up to date."); later("ok", 4000, () => { if ($("status").textContent === "Up to date.") setStatus(""); });
    } catch (e) { flush(); if (!quiet) setStatus(""); if (!quiet || e.status !== 401) showNotice(explain(e)); }
    busy = false;
  }

  // ---------- making audio, on a computer ----------
  let making = null, keeping = false, lockOn = null; const phone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || matchMedia("(hover: none) and (pointer: coarse)").matches;
  const mb = (n) => (n > 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.max(1, Math.round(n / 1e6)) + " MB");
  const span = (min) => (min < 1.5 ? "about a minute" : min < 90 ? "about " + Math.round(min) + " minutes" : "about " + (min / 60).toFixed(1).replace(".0", "") + " hours");
  function renderAudio() {
    const id = notes.current; $("audioTag").textContent = ""; ["audioBtn", "logoBtn"].forEach((k) => $(k).classList.remove("due")); if (!cur() || !sentences.length) return;
    const st = A.state(id, planNow()), all = plan.parts.length, due = st.todo.length > 0 && st.old.length > 0, gone = A.missing(id);
    if (due) $("audioTag").textContent = "Audio out of date"; ["audioBtn", "logoBtn"].forEach((k) => $(k).classList.toggle("due", due)); $("logoBtn").title = due ? "Menu. This book’s audio is out of date" : "Menu";
    if (!$("audioPanel").classList.contains("on")) return;
    $("audioSum").textContent = !st.todo.length ? "This book has its audio, and it is up to date." : due ? count(st.todo.length, "part") + " of " + all + (st.todo.length === 1 ? " needs" : " need") + " updating." : st.made ? st.made + " of " + all + " parts are made. The device voice reads the rest." : "This book has no audio yet, so the device voice reads it. It will be saved in " + count(all, "part") + " of about half an hour, and play as one.";
    $("audioMake").hidden = phone; $("audioPhone").hidden = !phone; $("audioAll").hidden = !!making || !st.todo.length; $("audioAll").textContent = due ? "Update audio" : st.made ? "Carry on making audio" : "Make audio"; $("audioStop").hidden = !making;
    $("audioFirst").hidden = !!ls("voiceHere") || !!making; $("sampleBtn").hidden = $("narrator").hidden = phone; $("voiceName").hidden = !phone; $("voiceName").textContent = voice().name; $("sampleBtn").disabled = $("narrator").disabled = !!making; $("audioProg").hidden = !$("audioProgText").textContent;
    $("audioKeep").hidden = !gone.length || keeping; $("audioKeep").textContent = "Keep this book's audio on this device (" + mb(gone.reduce((n, e) => n + e.s, 0)) + ")";
    const sel = $("narrator"); if (!sel.options.length) A.VOICES.forEach((v) => { let g = sel.querySelector('optgroup[label="' + v.about.replace("man", "men") + '"]'); if (!g) { g = document.createElement("optgroup"); g.label = v.about.replace("man", "men"); sel.appendChild(g); } g.appendChild(new Option(v.name, v.id)); }); sel.value = trying || voice().id; renderAsk();
  }
  function progress(t, part) { $("audioProgText").textContent = t; $("audioBar").value = part || 0; $("audioProg").hidden = !t; }
  function wake(on) { if (on && !lockOn && navigator.wakeLock) navigator.wakeLock.request("screen").then((l) => { lockOn = l; l.addEventListener("release", () => { lockOn = null; }); }, () => {}); else if (!on && lockOn) lockOn.release(); }
  // The Google sign-in lasts an hour. Renewing it reloads the page, so that waits until nothing is being read or edited.
  const renew = () => new Promise(() => { const look = () => {
    if (!making) return; if (playing || editing) { progress("Pause for a moment so the app can renew its Google sign-in.", 0); setTimeout(look, 2000); return; } if (!navigator.onLine) { progress("Waiting for the internet to come back.", 0); setTimeout(look, 5000); return; }
    ss("making", making.id); flush().then(() => G.signIn(true)); }; look(); });
  const loadingNote = (m) => progress("Downloading the voice, once only: " + mb(m.done) + " of " + mb(m.total), m.done / m.total);
  async function makeAudio() {
    const id = notes.current; if (making || !cur()) return; if (!G.ready()) { progress("Audio is saved in your Google Drive, and the Google connection has not been set up yet."); return; }
    if (!navigator.onLine) { progress("Making audio needs the internet, because the files are saved in Drive."); return; } if (!G.signedIn()) { ss("making", id); await flush(); G.signIn(false); return; }
    const job = making = { id, stop: false }; let t0 = 0, done = 0, letters = 0; renderAudio(); wake(true); progress("Starting…");
    try {
      if (cur().aud) await A.pull(id);
      for (;;) {
        // The text is read again before every part, so an edit made meanwhile is included.
        const t = await S.get("text:" + id), b = bookOf(id); if (!t || !b) break; const list = S.sentences(t.paras), p = id === notes.current && plan && textAt === t.at ? plan : A.plan(voice(), list), st = A.state(id, p);
        if (!st.todo.length || job.stop) break; if (G.minutesLeft() < 5) await renew();
        const place = id === notes.current ? idx : b.at ? b.at.i : 0, part = st.todo.find((x) => x.b >= place) || st.todo[0], left = st.todo.reduce((n, x) => n + (x === part ? 0 : x.chars), 0); let said = 0, need = 1, whole = part.chars;
        const head = "part " + part.k + " of " + p.parts.length + (id === notes.current ? "" : " of " + b.title);
        const ok = await A.make(id, fileTitle(b.title), p, part, () => bookDir(id), (m) => {
          if (m.type === "loading") loadingNote(m); else if (m.type === "ready") { ls("voiceHere", true); t0 = t0 || Date.now(); progress("Making " + head, 0); }
          else if (m.type === "plan") { need = m.total || 1; whole = part.chars * m.total / m.all; }
          else if (m.type === "seg") { said += m.chars; letters += m.chars; const pace = (Date.now() - t0) / letters / 60000; progress("Making " + head + "." + (letters > 1500 ? " " + span((Math.max(0, whole - said) + left) * pace).replace(/^a/, "A") + " to go for the whole book." : ""), m.count / need); }
          else if (m.type === "saving") progress("Saving " + head + " in Drive", 1);
        }, () => (G.minutesLeft() < 1 ? renew() : null));
        if (!ok) break; done++; put(notes.books[id], "aud", Date.now().toString(36)); ls("aud:" + id, notes.books[id].aud); save(); if (!playing) held = -1; renderAudio();
      }
      const t = await S.get("text:" + id), b = bookOf(id); if (t && b && !job.stop && await A.tidy(id, fileTitle(b.title), A.plan(voice(), S.sentences(t.paras)))) { put(b, "aud", Date.now().toString(36)); ls("aud:" + id, b.aud); save(); }
      progress(job.stop ? "Stopped. What was made so far is kept." : done ? "Done. The audio is in Drive, in “" + FOLDER + "”." : "Nothing needed changing.", 1);
    } catch (e) { progress("The audio stopped: " + String((e && e.message) || e).slice(0, 200) + " What was made so far is kept. Press the button to carry on."); }
    making = null; wake(false); renderAudio(); readyAudio();
  }
  function stopMaking() { if (!making) return; making.stop = true; progress("Stopping…"); if (ls("voiceHere")) A.stop(); else A.halt(); }
  async function keepAll() {
    if (keeping) return; if (!navigator.onLine || !G.signedIn()) { sync(false); return; } keeping = true; const list = A.missing(notes.current); let k = 0; renderAudio();
    try { for (; k < list.length; k++) { progress("Downloading audio: " + (k + 1) + " of " + list.length, k / list.length); await A.load(list[k]); A.release([now && now.e]); } progress("This book's audio is on this device.", 1); } catch (e) { progress("The download stopped after " + count(k, "part") + ". Press the button to carry on." + detail(e)); }
    keeping = false; renderAudio();
  }
  const tester = new Audio();
  let trying = "";
  function renderAsk() {
    const v = trying && A.VOICES.find((x) => x.id === trying); $("voiceAsk").hidden = !v || phone; $("audioAll").disabled = !!v; if (!v) return;
    const made = order().filter((id) => notes.books[id].aud || A.parts(id).length).length, p = $("voiceAsk").querySelector("p"), b = document.createElement("b"); b.textContent = "Use " + v.name + " for your whole library?";
    p.replaceChildren(b, " " + (made ? (made === 1 ? "The book that has audio" : "The " + made + " books that have audio") + " will be out of date until you press Update audio." : "No audio has been made yet, so nothing has to be made again."));
    $("voiceUse").textContent = "Use " + v.name; $("voiceKeep").textContent = "Keep " + voice().name; $("voiceUse").disabled = !!making;
  }
  async function hearIt() {
    if (making) return; if (playing) pause(); const v = A.VOICES.find((x) => x.id === $("narrator").value); making = { id: "", stop: false }; renderAudio(); progress("Getting " + v.name + " ready…");
    try {
      const line = sentences.slice(idx).find((s) => s.text.length > 40 && s.text.length < 260), url = await A.sample(v, line ? line.text : "The morning light came slowly over the hill, and nobody spoke.", (m) => { if (m.type === "loading") loadingNote(m); else if (m.type === "ready") { ls("voiceHere", true); progress(v.name + " is preparing a line from your book…"); } });
      if (url) { tester.src = url; await tester.play(); progress(v.name + " is reading a line from your book."); } else progress("");
    } catch (e) { progress("The sample could not be made: " + e.message); } making = null; renderAudio();
  }

  // ---------- post-it board ----------
  const NOTE_COLOURS = ["#fff1a6", "#ffd9e6", "#d6ecff", "#d9f5df"];
  let board = [];
  function saveBoard(soon) {
    notes.board = board; notes.boardAt = Date.now();
    later("board", soon ? 1000 : 0, save);
  }
  function place(el, n) {
    const w = el.offsetWidth || 210, h = el.offsetHeight || 40;
    el.style.left = Math.max(0, Math.min(window.innerWidth - w, n.x * window.innerWidth)) + "px";
    el.style.top = Math.max(0, Math.min(window.innerHeight - Math.min(h, 60), n.y * window.innerHeight)) + "px";
  }
  function noteLabel(n) { const t = (n.text || "").trim().split(/\s+/).slice(0, 5).join(" "); return t || "Note"; }
  // On a phone notes start folded, so they never cover the page; opening one there does not change it elsewhere.
  const openHere = new Set(), narrow = () => window.innerWidth < 700, folded = (n) => (narrow() ? !openHere.has(n.id) : n.min);
  function renderBoard() {
    const root = $("board"); root.innerHTML = "";
    board.forEach((n, k) => {
      const el = document.createElement("div");
      el.className = "postit" + (folded(n) ? " min" : "");
      el.style.setProperty("--c", n.c || NOTE_COLOURS[0]);
      el.style.setProperty("--r", (k % 2 ? 0.8 : -1) + "deg");
      el.innerHTML = '<div class="grip" title="Drag to move"><span></span><button data-a="col" title="Change colour" aria-label="Change colour">●</button><button data-a="min" aria-label="Fold or open note">' + (folded(n) ? "+" : "–") + '</button><button data-a="del" title="Delete note" aria-label="Delete note">×</button></div><textarea placeholder="Write a note…" aria-label="Note"></textarea>';
      el.querySelector(".grip span").textContent = folded(n) ? noteLabel(n) : "";
      el.querySelector('[data-a="col"]').style.color = "color-mix(in srgb, " + NOTE_COLOURS[(NOTE_COLOURS.indexOf(n.c) + 1) % NOTE_COLOURS.length] + " 40%, #5c5232)";
      const ta = el.querySelector("textarea"); ta.value = n.text || "";
      if (n.h) ta.style.height = n.h + "px";
      ta.addEventListener("input", () => { n.text = ta.value; saveBoard(true); });
      ta.addEventListener("mouseup", () => { const h = ta.offsetHeight; if (Math.abs((n.h || 0) - h) > 4) { n.h = h; saveBoard(true); } });
      let armed = false;
      el.querySelector(".grip").addEventListener("click", (e) => {
        const a = e.target.dataset && e.target.dataset.a; if (!a) return;
        if (a === "min") { if (narrow()) { openHere.has(n.id) ? openHere.delete(n.id) : openHere.add(n.id); } else { n.min = !n.min; saveBoard(); } renderBoard(); }
        else if (a === "col") { n.c = NOTE_COLOURS[(NOTE_COLOURS.indexOf(n.c) + 1) % NOTE_COLOURS.length]; saveBoard(); renderBoard(); }
        else if (a === "del") {
          if ((n.text || "").trim() && !armed) { armed = true; e.target.textContent = "Delete?"; e.target.style.font = "600 10px Inter, sans-serif"; return; }
          board = board.filter((x) => x.id !== n.id); saveBoard(); renderBoard();
        }
      });
      const grip = el.querySelector(".grip");
      grip.addEventListener("pointerdown", (e) => {
        if (e.target.closest("button")) return;
        e.preventDefault();
        const sx = e.clientX, sy = e.clientY, ox = el.offsetLeft, oy = el.offsetTop;
        el.classList.add("drag"); root.appendChild(el); grip.setPointerCapture(e.pointerId);
        const move = (ev) => {
          el.style.left = Math.max(0, Math.min(window.innerWidth - el.offsetWidth, ox + ev.clientX - sx)) + "px";
          el.style.top = Math.max(0, Math.min(window.innerHeight - 30, oy + ev.clientY - sy)) + "px";
        };
        const up = () => {
          grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up);
          el.classList.remove("drag");
          n.x = el.offsetLeft / window.innerWidth; n.y = el.offsetTop / window.innerHeight;
          board = board.filter((x) => x.id !== n.id).concat([n]);  // last moved sits on top
          saveBoard();
        };
        grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
      });
      root.appendChild(el); place(el, n);
    });
  }
  function addBoardNote() {
    const k = board.length, w = window.innerWidth;
    const x = w > 1100 ? (w - 250 - (k % 3) * 18) / w : Math.max(0, (w - 230) / w);
    const n = { id: "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), text: "", x, y: 0.22 + (k % 6) * 0.06, c: NOTE_COLOURS[k % NOTE_COLOURS.length], min: false };
    board.push(n); openHere.add(n.id); saveBoard(); renderBoard();
    const tas = $("board").querySelectorAll("textarea"); if (tas.length) tas[tas.length - 1].focus();
  }
  let boardWide = window.innerWidth;
  window.addEventListener("resize", () => { if (window.innerWidth !== boardWide) { boardWide = window.innerWidth; later("place", 120, renderBoard); } });

  // ---------- sky ----------
  function drawSky() {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const W = 1600, H = 1000; let h = '<svg viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg"><g fill="var(--star)">';
    for (let k = 0; k < 170; k++) {
      const x = rnd() * W, y = rnd() * H, r = 0.5 + rnd() * rnd() * 1.6, o = 0.12 + rnd() * 0.3;
      const tw = k % 9 === 0 ? ' class="tw" style="animation-delay:' + (rnd() * 6).toFixed(1) + 's"' : "";
      h += '<circle cx="' + x.toFixed(0) + '" cy="' + y.toFixed(0) + '" r="' + r.toFixed(2) + '" opacity="' + o.toFixed(2) + '"' + tw + "/>";
    }
    for (let k = 0; k < 9; k++) {
      const x = rnd() * W, y = rnd() * H, s = 4 + rnd() * 5;
      h += '<path transform="translate(' + x.toFixed(0) + " " + y.toFixed(0) + ')" opacity="' + (0.18 + rnd() * 0.18).toFixed(2) + '" class="tw" style="animation-delay:' + (rnd() * 6).toFixed(1) + 's" d="M0 ' + -s + " Q0.8 -0.8 " + s + " 0 Q0.8 0.8 0 " + s + " Q-0.8 0.8 " + -s + " 0 Q-0.8 -0.8 0 " + -s + 'Z"/>';
    }
    h += "</g></svg>";
    [[8, 70, 34, 3], [48, 40, 41, 17], [22, 92, 47, 29], [66, 85, 38, 9]].forEach(([l, t, d, w]) => {
      h += '<div class="comet" style="left:' + l + "%;top:" + t + "%;--d:" + d + "s;--w:" + w + 's"></div>';
    });
    $("sky").innerHTML = h;
  }
  drawSky();

  // ---------- buttons ----------
  const on = (id, f, ev) => $(id).addEventListener(ev || "click", f);
  const menus = [["addBtn", "addMenu"], ["logoBtn", "logoMenu"]], shut = (not) => { $("rowMenu").classList.add("hidden"); menus.forEach(([b, m]) => { if (m !== not) { $(m).classList.add("hidden"); $(b).setAttribute("aria-expanded", "false"); } }); };
  menus.forEach(([b, m]) => { on(b, (e) => { e.stopPropagation(); shut(m); renderSync(); const h = $(m).classList.toggle("hidden"); $(b).setAttribute("aria-expanded", String(!h)); }); on(m, (e) => { if (e.target !== $("forgetBtn") || !sure) shut(); }); }); document.addEventListener("click", (e) => { if (!e.target.closest(".menu")) shut(); });
  on("bookSel", function () { pickBook(this.value); }, "change"); on("libBtn", () => showLib(!lib)); on("rowMenu", () => shut()); addEventListener("popstate", () => showLib(false, true)); on("addFileBtn", () => $("fileInput").click()); on("welcomeAdd", () => $("fileInput").click()); on("addDriveBtn", addFromDrive); on("welcomeDrive", addFromDrive); on("welcomeSign", () => sync(false));
  on("fileInput", (e) => { const l = Array.from(e.target.files); e.target.value = ""; importFiles(l); }, "change"); on("newBtn", () => openModal("new")); on("renameBtn", () => openModal("rename")); on("delBtn", () => openModal("delete")); ["syncBtn", "syncNow"].forEach((k) => on(k, () => { showNotice(""); sync(false); })); on("addNoteBtn", addBoardNote);
  let sure = false;
  on("forgetBtn", async () => {
    const b = $("forgetBtn"); if (!sure) { sure = true; b.textContent = G.signedIn() ? "Press again to clear" : "Not in Google. Clear anyway?"; setTimeout(() => { sure = false; b.textContent = "Clear device"; }, 5000); return; }
    if (playing) pause(); A.halt(); Object.values(timers).forEach(clearTimeout); if (G.signedIn() && navigator.onLine) await sync(true); await S.clear(); try { Object.keys(localStorage).filter((k) => k.startsWith("aur:")).forEach((k) => localStorage.removeItem(k)); } catch (e) {} G.forget(); location.reload();
  });
  on("findBtn", () => (findOpen ? closeFind() : openFind())); on("findClose", closeFind); on("findNext", () => stepFind(1)); on("findPrev", () => stepFind(-1)); on("findInput", () => later("find", 150, search), "input");
  on("findBar", (e) => { if (e.key === "Escape") { e.preventDefault(); closeFind(); } else if (e.key === "Enter" && e.target === $("findInput")) { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); } }, "keydown");
  on("editBtn", () => (editing ? exitEdit() : enterEdit())); on("doneEditBtn", exitEdit); on("undoBtn", undo); on("redoBtn", redo); ["undoBtn", "redoBtn"].forEach((k) => on(k, (e) => e.preventDefault(), "mousedown"));
  on("reader", (e) => {
    if (editing) { if (e.target.closest(".pedit")) return; const p = e.target.closest("p[data-p]"); if (p) openEditor(+p.dataset.p, false); return; }
    const s = e.target.closest(".s"); if (!s || String(getSelection()).trim()) return; jump(+s.dataset.i, playing);
  });
  on("playBtn", toggle); on("sentBack", () => jump(idx - 1, false)); on("sentFwd", () => jump(idx + 1, false)); on("paraBack", () => stepPara(-1)); on("paraFwd", () => stepPara(1));
  on("addBmBtn", () => { const s = sentences[idx]; if (!s) return; if (marks.some((m) => m.i === idx && !m.lost)) { setStatus("This sentence already has a bookmark."); return; } marks.push({ i: idx, s: s.text, label: brief(s.text, 9) }); saveMarks(); paintMarks(); renderBmPanel(); setStatus("Bookmark added."); });
  on("showBmBtn", () => panels("bmPanel")); on("audioBtn", () => panels("audioPanel")); on("audioClose", () => panels("audioPanel")); on("audioAll", makeAudio); on("audioStop", stopMaking); on("audioKeep", keepAll); on("sampleBtn", hearIt);
  // Picking a voice only tries it. It is used once the question is answered.
  on("narrator", function () { trying = this.value === voice().id ? "" : this.value; renderAsk(); }, "change");
  on("voiceKeep", () => { trying = ""; $("narrator").value = voice().id; renderAsk(); });
  on("voiceUse", () => { if (making || !trying) return; const was = playing; if (playing) pause(); put(notes, "voice", trying); trying = ""; plan = null; held = -1; now = null; save(); renderAudio(); setStatus("The voice is now " + voice().name + "."); if (was) play(); });
  function applyRate() { $("rate").value = rate(); $("rateLabel").textContent = rate().toFixed(2) + "×"; }
  on("rate", function () { notes.rate = +this.value; $("rateLabel").textContent = rate().toFixed(2) + "×"; if (mode === "file") setRate(); }, "input"); on("rate", () => { put(notes, "rate", notes.rate); save(); if (playing && mode === "web") webSpeak(idx); }, "change");
  on("voiceSel", function () { ls("useDevice", !!this.value); if (this.value) ls("deviceVoice", this.value); else bad.clear(); held = -1; if (playing) { quiet(); startAt(idx); } else readyAudio(); }, "change");
  document.addEventListener("keydown", (e) => {
    if ($("modalBg").classList.contains("on")) { if (e.key === "Escape") closeModal(); return; } if (e.key === "Escape") shut();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f" && sentences.length) { e.preventDefault(); openFind(); return; } if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key) && editing && !editor && e.target !== $("findInput")) { e.preventDefault(); if (e.shiftKey || /y/i.test(e.key)) redo(); else undo(); return; }
    if (editing) { if (e.key === "Escape" && !editor) exitEdit(); return; } const t = e.target; if (e.ctrlKey || e.metaKey || e.altKey || !sentences.length || /^(input|select|textarea)$/i.test(t.tagName) || (t.tagName === "BUTTON" && e.code === "Space")) return;
    if (e.code === "Space") { e.preventDefault(); toggle(); } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); const d = e.key === "ArrowLeft" ? -1 : 1; if (e.shiftKey) stepPara(d); else jump(idx + d, false); }
  });
  let drags = 0; const files = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
  addEventListener("dragenter", (e) => { if (files(e)) { drags++; $("drop").classList.add("on"); } }); addEventListener("dragleave", () => { drags = Math.max(0, drags - 1); if (!drags) $("drop").classList.remove("on"); }); addEventListener("dragover", (e) => { if (files(e)) e.preventDefault(); });
  addEventListener("drop", (e) => { if (!files(e)) return; e.preventDefault(); drags = 0; $("drop").classList.remove("on"); importFiles(e.dataTransfer.files); });
  let offer = null; addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); offer = e; $("installBtn").classList.remove("hidden"); }); addEventListener("appinstalled", () => $("installBtn").classList.add("hidden")); on("installBtn", () => { if (offer) offer.prompt(); });
  // Leaving saves the place at once; coming back looks for changes made elsewhere.
  document.addEventListener("visibilitychange", () => { if (document.hidden) { flush(); if (G.signedIn() && timers.push) sync(true); } else { if (making) wake(true); if (!playing && Date.now() - lastSync > 60000) sync(true); } });

  // ---------- start ----------
  try { history.scrollRestoration = "manual"; } catch (e) {}
  (async () => {
    drawSky(); loadWebVoices(); renderVoices(); if (synth) synth.onvoiceschanged = loadWebVoices; if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {}); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    const answer = G.takeAnswer();
    try { notes = S.merge(S.blank(), await S.get("notes")); await A.start(); } catch (e) { showNotice("This browser is blocking storage, so nothing can be kept on this device."); }
    board = notes.board || []; renderBoard(); applyRate(); await openBook(cur() ? notes.current : order()[0] || "");
    if (answer === "failed") showNotice("The Google sign-in did not finish. Please tick every box Google shows and try again."); if (answer === "not-picked") setStatus("No files were chosen.");
    if (!G.signedIn()) { if (answer === "picked") { G.signIn(false); return; } if (answer !== "failed" && G.canTrySilent()) { G.signIn(true); return; } if (ss("making")) { ss("making", null); showNotice("The audio paused because Google needs you to sign in again. Open Book audio and press the button to carry on."); } return; }
    if (ss("then") === "pick" && answer === "ok") { ss("then", null); G.choosePage(); return; } ss("then", null);
    const picked = G.takePicked(); if (picked.length) await importDrive(picked); await sync(!picked.length && answer !== "ok");
    const m = ss("making"); ss("making", null); if (m && bookOf(m)) { if (m !== notes.current) await openBook(m); if (!$("audioPanel").classList.contains("on")) panels("audioPanel"); makeAudio(); }
  })();
})();
