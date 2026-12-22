// Turns files into plain paragraphs: text, Markdown, HTML, Word, ePub, PDF and Google Docs. Everything happens on this device.
window.Importer = (() => {
  "use strict";
  const LIBS = { mammoth: "vendor/mammoth.min.js", jszip: "vendor/jszip.min.js", pdf: "vendor/pdf.min.js", pdfWorker: "vendor/pdf.worker.min.js" };
  let say = () => {};
  const normPara = (s) => s.replace(/[\u00a0\s]+/g, " ").trim();
  // ---------- importing files ----------
  const scripts = {};
  function loadScript(src) {
    if (!scripts[src]) scripts[src] = new Promise((res, rej) => {
      const s = document.createElement("script"); s.src = src; s.onload = res;
      s.onerror = () => { delete scripts[src]; rej(new Error("load")); };
      document.head.appendChild(s);
    });
    return scripts[src];
  }
  function textToParas(text) {
    text = text.replace(/\r\n?/g, "\n").replace(/^﻿/, "");
    const blocks = /\n[ \t]*\n/.test(text) ? text.split(/\n[ \t]*\n+/) : text.split("\n");
    return blocks.map((x) => normPara(x.replace(/-\n(?=[a-z])/g, "").replace(/\n/g, " "))).filter(Boolean);
  }
  function mdToParas(text) {
    text = text.replace(/\r\n?/g, "\n").replace(/```[\s\S]*?```/g, "");
    const lines = text.split("\n").map((l) => {
      if (/^\s*(#{1,6})\s+/.test(l)) return "\n" + l.replace(/^\s*#{1,6}\s+/, "").replace(/\s+#+\s*$/, "") + "\n";
      if (/^\s*([-*_]\s*){3,}$/.test(l)) return "\n";
      if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) return "\n" + l.replace(/^\s*([-*+]|\d+[.)])\s+/, "") + "\n";
      return l.replace(/^\s*>\s?/, "");
    }).join("\n");
    const cleaned = lines.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1").replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, "$1*$2*")
      .replace(/`([^`]+)`/g, "$1").replace(/<[^>]+>/g, "");
    return textToParas(cleaned);
  }
  const BLOCK = new Set(["P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "BLOCKQUOTE", "PRE", "SECTION", "ARTICLE", "HEADER", "FOOTER", "ASIDE", "TR", "DD", "DT", "FIGCAPTION", "UL", "OL", "TABLE", "TBODY", "THEAD", "FIGURE", "MAIN", "NAV", "BODY", "HR", "ADDRESS", "CAPTION", "DL", "TD", "TH"]);
  const SKIP = new Set(["SCRIPT", "STYLE", "HEAD", "NOSCRIPT", "TEMPLATE", "SVG", "MATH", "IFRAME", "OBJECT", "BUTTON", "SELECT", "TEXTAREA", "INPUT"]);
  function htmlToParas(root) {
    const out = []; let buf = "";
    const flush = () => { const t = normPara(buf); if (t) out.push(t); buf = ""; };
    const walk = (node) => {
      if (node.nodeType === 3) { buf += node.nodeValue; return; }
      if (node.nodeType !== 1) return;
      const tag = node.tagName.toUpperCase();
      if (SKIP.has(tag)) return;
      if (tag === "BR") { buf += " "; return; }
      if (tag === "EM" || tag === "I" || tag === "CITE") {
        const inner = node.textContent.replace(/\*/g, "");
        if (inner.trim()) { const m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/); buf += m[1] + "*" + m[2] + "*" + m[3]; }
        return;
      }
      const block = BLOCK.has(tag);
      if (block) flush();
      node.childNodes.forEach(walk);
      if (block) flush();
    };
    walk(root); flush();
    return out;
  }
  const htmlStringToParas = (html) => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return htmlToParas(doc.body || doc.documentElement);
  };
  async function docxToParas(buf) {
    if (!window.mammoth) await loadScript(LIBS.mammoth);
    const r = await window.mammoth.convertToHtml({ arrayBuffer: buf });
    return htmlStringToParas(r.value);
  }
  async function epubToParas(buf) {
    if (!window.JSZip) await loadScript(LIBS.jszip);
    const zip = await window.JSZip.loadAsync(buf);
    const container = await zip.file("META-INF/container.xml").async("text");
    const opfPath = new DOMParser().parseFromString(container, "application/xml").querySelector("rootfile").getAttribute("full-path");
    const base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
    const opf = new DOMParser().parseFromString(await zip.file(opfPath).async("text"), "application/xml");
    const items = {};
    Array.from(opf.getElementsByTagNameNS("*", "item")).forEach((it) => { items[it.getAttribute("id")] = { href: it.getAttribute("href"), type: it.getAttribute("media-type") || "", props: it.getAttribute("properties") || "" }; });
    const titleEl = opf.getElementsByTagNameNS("*", "title")[0];
    const paras = [];
    const spine = Array.from(opf.getElementsByTagNameNS("*", "itemref"));
    for (let k = 0; k < spine.length; k++) {
      const it = items[spine[k].getAttribute("idref")];
      if (!it || /nav/.test(it.props) || !/html/.test(it.type)) continue;
      const path = decodeURIComponent((base + it.href).split("#")[0]);
      const f = zip.file(path); if (!f) continue;
      say("Reading part " + (k + 1) + " of " + spine.length + "…");
      const xhtml = await f.async("text");
      let doc = new DOMParser().parseFromString(xhtml, "application/xhtml+xml");
      if (doc.getElementsByTagName("parsererror").length || !doc.body) doc = new DOMParser().parseFromString(xhtml, "text/html");
      htmlToParas(doc.body || doc.documentElement).forEach((p) => paras.push(p));
    }
    return { paras, title: titleEl ? titleEl.textContent.trim() : "" };
  }
  async function pdfToParas(buf) {
    if (!window.pdfjsLib) { await loadScript(LIBS.pdf); await loadScript(LIBS.pdfWorker); }
    const pdfjs = window.pdfjsLib;
    pdfjs.GlobalWorkerOptions.workerSrc = LIBS.pdfWorker;
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
    const paras = []; let carry = "";
    for (let pn = 1; pn <= pdf.numPages; pn++) {
      say("Reading page " + pn + " of " + pdf.numPages + "…");
      const page = await pdf.getPage(pn);
      const tc = await page.getTextContent();
      const lines = [];
      tc.items.forEach((it) => {
        if (!it.str) return;
        const y = it.transform[5], x = it.transform[4], h = Math.abs(it.transform[3]) || it.height || 10;
        let ln = lines.find((l) => Math.abs(l.y - y) < h * 0.5);
        if (!ln) { ln = { y, h, parts: [] }; lines.push(ln); }
        ln.parts.push({ x, s: it.str });
      });
      lines.sort((a, b) => b.y - a.y);
      const texts = lines.map((l) => ({ y: l.y, h: l.h, t: l.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(" ").replace(/\s+/g, " ").trim() }))
        .filter((l) => l.t && !/^(page\s*)?\d{1,4}$/i.test(l.t));
      const gaps = [];
      for (let i = 1; i < texts.length; i++) gaps.push(texts[i - 1].y - texts[i].y);
      const sorted = gaps.slice().sort((a, b) => a - b), norm = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 14;
      let p = carry;
      texts.forEach((l, i) => {
        if (i > 0 && texts[i - 1].y - l.y > norm * 1.45) { if (normPara(p)) paras.push(normPara(p)); p = ""; }
        if (/[A-Za-z]-$/.test(p) && /^[a-z]/.test(l.t)) p = p.slice(0, -1) + l.t;
        else p += (p ? " " : "") + l.t;
      });
      carry = "";
      if (normPara(p)) { if (/[.!?…"”’)]$/.test(p.trim())) paras.push(normPara(p)); else carry = p; }
    }
    if (normPara(carry)) paras.push(normPara(carry));
    return paras;
  }
  async function parseFile(file) {
    const name = file.name, ext = (name.split(".").pop() || "").toLowerCase(), base = name.replace(/\.[^.]+$/, "");
    if (ext === "docx") return { title: base, paras: await docxToParas(await file.arrayBuffer()), source: "Word" };
    if (ext === "epub") { const r = await epubToParas(await file.arrayBuffer()); return { title: r.title || base, paras: r.paras, source: "ePub" }; }
    if (ext === "pdf") return { title: base, paras: await pdfToParas(await file.arrayBuffer()), source: "PDF" };
    if (ext === "doc") throw new Error("old-word");
    const text = await file.text();
    if (ext === "html" || ext === "htm" || ext === "xhtml") {
      const doc = new DOMParser().parseFromString(text, "text/html");
      const t = doc.querySelector("title");
      return { title: (t && t.textContent.trim()) || base, paras: htmlToParas(doc.body || doc.documentElement), source: "HTML" };
    }
    if (ext === "md" || ext === "markdown") return { title: base, paras: mdToParas(text), source: "Markdown" };
    if (/^\s*<(!doctype html|html)/i.test(text)) return { title: base, paras: htmlStringToParas(text), source: "HTML" };
    return { title: base, paras: textToParas(text), source: "Text" };
  }
  // A Google Doc, read through Google's Docs service. Words and italics only; suggestions still waiting are left out.
  function gdocToParas(doc) {
    const out = [];
    const walk = (list) => (list || []).forEach((c) => {
      if (c.table) { (c.table.tableRows || []).forEach((r) => (r.tableCells || []).forEach((x) => walk(x.content))); return; }
      if (!c.paragraph) return;
      let s = "";
      (c.paragraph.elements || []).forEach((e) => {
        const r = e.textRun; if (!r || !r.content) return;
        let x = r.content;
        if (r.textStyle && r.textStyle.italic && /[\p{L}\p{N}]/u.test(x)) x = x.replace(/^(\s*)([\s\S]*?)(\s*)$/, "$1*$2*$3");
        s += x;
      });
      s = normPara(s.replace(/\*\*/g, "").replace(/\u000b/g, " ")); if (!s) return;
      // "Chapter 3A – Name (3,427)": the letter and the word count are the writer's tracking marks.
      if (/^HEADING/.test((c.paragraph.paragraphStyle || {}).namedStyleType || "")) { s = s.replace(/\*/g, ""); if (/^chapter\s+\d+.*\(\d[\d,.]*\)$/i.test(s)) s = s.replace(/\s*\(\d[\d,.]*\)$/, "").replace(/^(chapter\s+\d+)[A-Z]\b/i, "$1"); }
      out.push(s);
    });
    const tabs = (list) => (list || []).forEach((t) => { walk((((t.documentTab || {}).body || {}).content)); tabs(t.childTabs); });
    tabs(doc.tabs); return out;
  }
  return { parseFile, gdocToParas, onStatus: (f) => { say = f; } };
})();
