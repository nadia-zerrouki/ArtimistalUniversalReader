// Turns sentences into speech on this computer, away from the page so it stays responsive.
// The voice is Kokoro (Apache 2.0). It is downloaded once and kept by the browser. No text leaves the computer.
import { KokoroTTS } from "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js";
import { phonemize } from "https://cdn.jsdelivr.net/npm/phonemizer@1.2.1/dist/phonemizer.js";
import { Mp3Encoder } from "https://cdn.jsdelivr.net/npm/@breezystack/lamejs@1.2.7/dist/lamejs.js";

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX", VOICES = "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/voices/";
const RATE = 24000, KBPS = 64;
let tts = null, device = "", stopped = false, accent = "en-us";
const voiceFiles = {}, gains = {}, spoken = {};

function load(kind) {
  const seen = {};
  return KokoroTTS.from_pretrained(MODEL, {
    device: kind, dtype: kind === "webgpu" ? "fp32" : "q8",
    progress_callback: (p) => {
      if (p.status !== "progress" || !p.total) return;
      seen[p.file] = [p.loaded, p.total];
      const all = Object.values(seen);
      postMessage({ type: "loading", done: all.reduce((a, x) => a + x[0], 0), total: all.reduce((a, x) => a + x[1], 0) });
    }
  }).then((t) => { tts = t; device = kind; });
}

// ---------- voices ----------
async function voiceFile(id) {
  if (!voiceFiles[id]) {
    const r = await fetch(VOICES + id + ".bin"); if (!r.ok) throw new Error("The voice could not be downloaded.");
    voiceFiles[id] = new Float32Array(await r.arrayBuffer());
  }
  return voiceFiles[id];
}
// A narrator mixes voices twice: once for the sound of the voice, once for the way it speaks.
async function styleFor(n, tokens) {
  const out = new Float32Array(256), at = Math.max(0, Math.min(tokens - 2, 509)) * 256;
  for (const [half, from] of [["sound", 0], ["speech", 128]])
    for (const id of Object.keys(n[half])) { const v = await voiceFile(id); for (let i = from; i < from + 128; i++) out[i] += v[at + i] * n[half][id]; }
  return out;
}

// ---------- pronunciation ----------
const tidy = (s) => s.replace(/oːɹ/g, "ɔːɹ").replace(/ʲ/g, "j").replace(/r/g, "ɹ").replace(/x/g, "k").replace(/ɬ/g, "l").replace(/ z(?=[;:,.!?—…"“” ]|$)/g, "z");
async function sounds(text) {
  // Commas and points inside numbers are part of the number.
  const parts = text.replace(/[‘’]/g, "'").split(/(\s*(?:[;!?—–…"“”()]|[,.:](?!\d))+\s*)/); let out = "";
  for (let i = 0; i < parts.length; i++) out += i % 2 ? parts[i].replace("–", "—") : parts[i].trim() ? (await phonemize(parts[i], accent)).join(" ") : "";
  return tidy(out).trim();
}
const bare = (s) => s.replace(/[ˈˌ]/g, "");
// Replaces the voice's guess at a name with the chosen pronunciation, also in plurals and possessives.
async function withNames(text, names) {
  let p = await sounds(text);
  const same = text.replace(/[‘’]/g, "'"), esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const w of Object.keys(names).sort((a, b) => b.length - a.length)) {
    const there = (same.match(new RegExp("(?<![\\p{L}'])" + esc(w) + "(?=s?(?:'s)?(?!\\p{L}))", "giu")) || []).length;
    if (!there) continue;
    let done = 0;
    const key = accent + w; if (!spoken[key]) spoken[key] = bare(await sounds(w));
    const loose = spoken[key].split("").map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[ˈˌ]?");
    p = p.replace(new RegExp("(^|[^\\p{L}ːˈˌ])[ˈˌ]?" + loose, "gu"), (m, a) => { done++; return a + names[w]; });
    if (done < there) return apart(same, names, esc);
  }
  return p;
}

// If a name hides inside its sentence's sounds, the sentence is taken apart around the names instead.
async function apart(text, names, esc) {
  const keys = Object.keys(names).sort((a, b) => b.length - a.length), low = {}; keys.forEach((k) => { low[k.toLowerCase()] = names[k]; });
  const parts = text.split(new RegExp("(?<![\\p{L}'])(" + keys.map(esc).join("|") + ")(?=s?(?:'s)?(?!\\p{L}))", "iu")); let out = "";
  for (let i = 0; i < parts.length; i++) {
    if (i % 2) { out += (out && !/[\s“"(—]$/.test(out) ? " " : "") + low[parts[i].toLowerCase()]; continue; }
    const m = i ? /^('s|s'|s)(?!\p{L})/iu.exec(parts[i]) : null, rest = m ? parts[i].slice(m[0].length) : parts[i];
    if (m) out += "z";
    if (rest.trim()) { const q = await sounds(rest); out += (/^\s/.test(rest) && out ? " " : "") + q + (/\s$/.test(rest) ? " " : ""); }
  }
  return out.replace(/ +/g, " ").trim();
}

// ---------- speech ----------
function trim(a) {
  const n = 240, floor = 0.004; let s = 0, e = a.length;
  const loud = (i) => { let m = 0; for (let k = i; k < Math.min(i + n, a.length); k++) m = Math.max(m, Math.abs(a[k])); return m > floor; };
  while (s < a.length && !loud(s)) s += n;
  while (e > s && !loud(Math.max(e - n, 0))) e -= n;
  return a.subarray(Math.max(0, s - n), Math.min(a.length, e + 2 * n));
}
async function run(phonemes, n) {
  const { input_ids } = tts.tokenizer(phonemes, { truncation: true }), T = input_ids.constructor;
  const { waveform } = await tts.model({ input_ids, style: new T("float32", await styleFor(n, input_ids.dims.at(-1)), [1, 256]), speed: new T("float32", [n.speed], [1]) });
  return trim(waveform.data);
}
// The voice takes about 500 sounds at a time, so a very long sentence is spoken in pieces.
function pieces(p) {
  const out = []; let rest = p;
  while (rest.length > 480) {
    let k = Math.max(rest.lastIndexOf(", ", 480), rest.lastIndexOf("; ", 480), rest.lastIndexOf("— ", 480)); if (k < 120) k = rest.lastIndexOf(" ", 480); if (k < 1) k = 480;
    out.push(rest.slice(0, k + 1).trim()); rest = rest.slice(k + 1).trim();
  }
  if (rest) out.push(rest); return out;
}
const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / Math.max(a.length, 1));
const sane = (a) => { let m = 0; for (const x of a) { if (!Number.isFinite(x)) return false; m = Math.max(m, Math.abs(x)); } return a.length > RATE * 0.8 && m > 0.02 && m < 4; };
// Every narrator is brought to the same loudness, measured once on a test sentence.
async function gainFor(key, n) {
  if (!gains[key]) {
    const a = await run(await sounds("The morning light came slowly over the hill, and nobody spoke."), n);
    if (!sane(a)) throw new Error("bad-sound");
    gains[key] = Math.min(3, 0.085 / rms(a));
  }
  return gains[key];
}
function encode(chunks, gain, pause) {
  const len = chunks.reduce((s, c) => s + c.length, 0) + Math.round(pause * RATE), pcm = new Int16Array(len); let at = 0;
  for (const c of chunks) for (const x of c) { const y = x * gain; pcm[at++] = Math.round(32767 * (Math.abs(y) < 0.8 ? y : Math.sign(y) * (0.8 + 0.19 * Math.tanh((Math.abs(y) - 0.8) / 0.19)))); }
  const enc = new Mp3Encoder(1, RATE, KBPS), out = [];
  for (let i = 0; i < len; i += 1152) { const b = enc.encodeBuffer(pcm.subarray(i, i + 1152)); if (b.length) out.push(new Uint8Array(b)); }
  const z = enc.flush(); if (z.length) out.push(new Uint8Array(z));
  const all = new Uint8Array(out.reduce((s, b) => s + b.length, 0)); let o = 0; for (const b of out) { all.set(b, o); o += b.length; }
  return all;
}

async function chapter(m) {
  if (!tts) {
    const gpu = m.device !== "wasm" && self.navigator.gpu && await self.navigator.gpu.requestAdapter().catch(() => null);
    try { await load(gpu ? "webgpu" : "wasm"); } catch (e) { if (!gpu) throw e; await load("wasm"); }
  }
  const key = JSON.stringify(m.narrator);
  accent = m.narrator.british ? "en" : "en-us";
  let gain;
  // Some graphics chips produce noise. Then the main processor does the work instead: slower, but right.
  try { gain = await gainFor(key, m.narrator); } catch (e) { if (device !== "webgpu") throw e; tts = null; await load("wasm"); gain = await gainFor(key, m.narrator); }
  postMessage({ type: "ready", device });
  for (let i = 0; i < m.segs.length; i++) {
    await new Promise((ok) => setTimeout(ok, 0)); // lets a Stop message in
    if (stopped) { postMessage({ type: "stopped" }); return; }
    const s = m.segs[i], p = await withNames(s.text, m.names), chunks = [];
    for (const x of pieces(p)) if (/\p{L}/u.test(x)) chunks.push(await run(x, m.narrator));
    const mp3 = encode(chunks, gain, chunks.length ? s.pause : 0.8);
    postMessage({ type: "seg", n: s.n, mp3, count: i + 1 }, [mp3.buffer]);
  }
  postMessage({ type: "done" });
}
onmessage = (e) => {
  if (e.data.type === "stop") { stopped = true; return; }
  if (e.data.type === "sounds") { withNames(e.data.text, e.data.names).then((p) => postMessage({ type: "sounds", p })); return; }
  stopped = false; chapter(e.data).catch((x) => postMessage({ type: "error", message: x && x.message === "bad-sound" ? "This computer produced a damaged sound." : String((x && x.message) || x).slice(0, 200) }));
};
