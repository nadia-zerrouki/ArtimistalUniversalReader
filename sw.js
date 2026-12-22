// Keeps the app's own files on the device so it opens without the internet. Book text is never stored here.
var CACHE = "artimistal-reader-12";
var FILES = ["./", "index.html", "style.css", "topbar.css", "config.js", "store.js", "google.js", "import.js", "voices.js", "audio.js", "voice-worker.js", "app.js", "manifest.webmanifest", "pages.css", "privacy.html", "terms.html", "contact.html", "icon-192.png", "icon-512.png",
  "vendor/mammoth.min.js", "vendor/jszip.min.js", "vendor/pdf.min.js", "vendor/pdf.worker.min.js"];
self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return /^artimistal-reader-/.test(k) && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
// The newest version when online, the saved one when offline or slow.
self.addEventListener("fetch", function (e) {
  var u = new URL(e.request.url), own = u.origin === location.origin, font = /^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
  if (e.request.method !== "GET" || !(own || font)) return;
  e.respondWith(caches.open(CACHE).then(function (c) {
    var key = own ? u.origin + u.pathname : e.request;
    return c.match(key).then(function (hit) {
      if (font && hit) return hit;
      var net = fetch(e.request).then(function (r) { if (r.ok || r.type === "opaque") c.put(key, r.clone()); return r; });
      if (!hit) return net;
      return Promise.race([net.catch(function () { return hit; }), new Promise(function (ok) { setTimeout(function () { ok(hit); }, 3000); })]);
    });
  }));
});
